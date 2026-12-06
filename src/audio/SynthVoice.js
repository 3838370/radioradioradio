import { MathUtil } from '../core/MathUtil.js';

// SynthVoice: one note, built from native Web Audio nodes.
//   oscillators (+unison, FM, vibrato, drift, pitch envelope) -> drive -> filter (+envelope,
//   LFO) -> tremolo -> amp envelope -> pan -> destination
//
// Every field below is described (label, range, what happens when it's missing) in
// SoundFields.js; the INSTRUMENTOS panel is built from there.
// Preset fields (all optional except osc, gain):
//   osc: [{ type: sine|triangle|sawtooth|square|noise, octave, detune, level, fm, unison }]
//     fm: { ratio, index, decay }       unison: { voices, spread (cents) }
//   attack, dur, release (s), gain, drift (cents)
//   cutoff, res, ftype (lowpass|bandpass|highpass), fenv (start multiplier), fdecay (s)
//   hpf (Hz)                            an extra 12 dB/oct high-pass after the filter
//   flfo: { rate, depth (cents) }       filter wobble
//   trem: { rate, depth (0..1) }        amplitude wobble
//   vibrato: { rate, depth (cents), delay }
//   pitch: { from (semitones), time (s) }   pitch envelope: + drops into the note (kicks,
//                                           lasers), - rises into it (hoover)
//   drive: 0..1                         saturation before the filter: fat, loud synths
//                                       (oversampled from 0.25 up: no digital fizz on high notes)
//   lofi: { bits, tone }               an old sampler inside the sound (EPS, FZ-1): the level
//                                       stepped to 2^bits (4..16) and a gentle low-pass at
//                                       tone Hz, as a 12-bit sampler sounds (Autechre, u-Ziq)
//   glide: { cents, pan, time }        the note travels: its pitch falls by cents and it
//                                       crosses the stereo field by pan over time s (a
//                                       passing train whistle, Doppler)
//   micro: cents                       a tuning of its own: each pitch class sits up to this
//                                       many cents off equal temperament, always the same way
//                                       (a non-western scale, like a sitar patch)
//   width: 0..1                         stereo: unison voices fan out from left to right, and
//                                       with 2+ oscillators the odd ones lean left and the
//                                       even ones right (0 or missing: mono, as before)
//   decay (s), sustain (0..1)           amp falls from the peak to sustain*peak while held
//                                       (sustain 0 + long decay = a struck string)
//   veltrack: 0..1                      opts.vel opens the filter (soft notes are darker)
//   keytrack: 0..1                      the filter follows the pitch (1 = fully)
//   per osc: ratio (frequency multiple, inharmonic partials), decay (s) the partial fades
//   sub: { level, type (sine|triangle), lpf (Hz), octave, hpf (Hz) }   a bass's floor: one
//                                       oscillator at the fundamental that skips the drive and
//                                       the filter (no resonance, no saturation: a steady low
//                                       end), through its own low-pass (lpf, 100 Hz); the rest
//                                       of the sound (the body) then gets a high-pass at hpf
//                                       (100 Hz) so the two don't fight. It follows the pitch
//                                       envelope and the slide. Missing: as before.
// Note options: amp, vel (0..1, also scales amp), dur, attack, release, cutoff, res, pan,
//   slide: { from (midi), time (s) }   a 303's slide: the pitch glides in from the note
//                                      before, and the filter isn't plucked again (legato)
//   bend: { cents, at: 'end'|'start' } end: the held note sags at its end (BoC's tape);
//                                      start: it comes in from below (Aphex)
//   swell: { rate, depth (cents) }     a vibrato that grows over a long note
export class SynthVoice {
  static noiseBuffers = new WeakMap();
  static driveCurves = new Map();
  static bitCurves = new Map();
  // light mode (phones, App.setup): fewer unison voices, drive without oversampling
  static maxUnison = 9;
  static oversample = true;
  // Scales every note's random drift and its own detune (Settings: detune; 0 = in tune).
  static detuneScale = 1;
  // Web Audio nodes of every note still sounding (AudioMonitor: the audio thread's work)
  static live = 0;

  static noise(ac) {
    let b = SynthVoice.noiseBuffers.get(ac);
    if (!b) {
      b = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const d = b.getChannelData(0);
      for (let k = 0; k < d.length; k++) d[k] = Math.random() * 2 - 1;
      SynthVoice.noiseBuffers.set(ac, b);
    }
    return b;
  }

  // tanh drive, normalised so a full-scale input stays full scale.
  static driveCurve(amount) {
    const key = Math.round(amount * 20);
    let c = SynthVoice.driveCurves.get(key);
    if (!c) {
      const k = 1 + key * 1.2, n = 1024;
      c = new Float32Array(n);
      for (let i = 0; i < n; i++) c[i] = Math.tanh(k * ((i / (n - 1)) * 2 - 1)) / Math.tanh(k);
      SynthVoice.driveCurves.set(key, c);
    }
    return c;
  }

  // A staircase: the level rounded to 2^bits steps (a sampler's resolution).
  static bitCurve(bits) {
    const key = Math.round(MathUtil.clamp(bits, 2, 16));
    let c = SynthVoice.bitCurves.get(key);
    if (!c) {
      const steps = Math.pow(2, key - 1), n = 8192;
      c = new Float32Array(n);
      for (let i = 0; i < n; i++) c[i] = Math.round(((i / (n - 1)) * 2 - 1) * steps) / steps;
      SynthVoice.bitCurves.set(key, c);
    }
    return c;
  }

  // micro: the cents this pitch class sits off equal temperament (a fixed, odd tuning)
  static microOffset(midi, cents) {
    const pc = ((Math.round(midi) % 12) + 12) % 12;
    return ([0, 0.6, -0.4, 0.9, -0.7, 0.3, -1, 0.5, -0.2, 0.8, -0.6, 0.2][pc]) * cents;
  }

  constructor(ac, preset, midi, opts = {}) {
    this.ac = ac;
    this.P = preset;
    this.midi = midi;
    this.o = opts;
    this.nodes = [];
  }

  start(time, destination, onEnd) {
    const { ac, P, o } = this;
    const clamp = MathUtil.clamp;
    const drift = (Math.random() * 2 - 1) * (P.drift || 0) * SynthVoice.detuneScale
      + (P.micro ? SynthVoice.microOffset(this.midi, P.micro) : 0);
    const freq = 440 * Math.pow(2, (this.midi - 69) / 12);
    const vel = o.vel == null ? 1 : clamp(+o.vel, 0, 1.5);
    const amp = clamp(o.amp == null ? 0.5 : +o.amp, 0, 2) * P.gain * vel;
    const atk = Math.max(0.001, o.attack == null ? P.attack : o.attack);
    const rel = Math.max(0.01, o.release == null ? P.release : o.release);
    const hold = Math.max(0, o.dur == null ? (P.dur == null ? 0.2 : P.dur) : o.dur);
    const releaseAt = time + atk + hold;
    const end = releaseAt + rel * 1.5;
    // a struck sound (sustain 0) is gone long before its dur: 3.5 decays after the peak it is
    // 90 dB down (e^-10.5), so its nodes stop there instead of running on in silence (a hat
    // of 13 layers with dur 1.42 and decays of 0.006-0.4 s was 13 voices for 1.45 s). `end`
    // still shapes the note (glide, bend); `off` is when its sources stop (stopAt).
    this.off = P.decay && !(P.sustain > 0) ? Math.min(end, time + atk + P.decay * 3.5) : end;
    this.stops = [];

    const env = this.node(ac.createGain());
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(amp, time + atk);
    let held = amp;
    if (P.decay) {
      const sus = amp * clamp(P.sustain == null ? 0 : P.sustain, 0, 1);
      env.gain.setTargetAtTime(sus, time + atk, P.decay / 3);
      held = sus + (amp - sus) * Math.exp(-hold / (P.decay / 3));
    }
    env.gain.setValueAtTime(held, releaseAt);
    env.gain.setTargetAtTime(0, releaseAt, rel / 4);

    const filt = this.node(ac.createBiquadFilter());
    filt.type = P.ftype || 'lowpass';
    filt.Q.value = o.res == null ? P.res : clamp(+o.res, 0.1, 25);
    let cutoff = o.cutoff == null ? P.cutoff : +o.cutoff;
    if (P.veltrack) cutoff *= Math.pow(2, P.veltrack * 2.5 * (vel - 0.8));
    if (P.keytrack) cutoff *= Math.pow(2, P.keytrack * (this.midi - 60) / 12);
    cutoff = clamp(cutoff, 40, 18000);
    if (P.fenv && !o.slide) {
      filt.frequency.setValueAtTime(clamp(cutoff * P.fenv, 40, 18000), time);
      filt.frequency.setTargetAtTime(cutoff, time + 0.002, (P.fdecay || 0.2) / 3);
    } else {
      filt.frequency.value = cutoff;
    }
    if (P.flfo) this.lfo(P.flfo.rate, P.flfo.depth, time, end).connect(filt.detune);

    let post = filt;
    // hpf: an extra high-pass after the filter (12 dB/oct), for steep, bright noise (hats);
    // with a sub, the body's own high-pass (the sub holds the low end)
    const sub = P.sub && +P.sub.level > 0 ? P.sub : null;
    const hpf = P.hpf || (sub ? (P.sub.hpf == null ? 100 : +P.sub.hpf) : 0);
    if (hpf) {
      const hp = this.node(ac.createBiquadFilter());
      hp.type = 'highpass';
      hp.frequency.value = clamp(+hpf, 20, 18000);
      hp.Q.value = 0.7;
      filt.connect(hp);
      post = hp;
    }
    if (P.lofi) {
      // the level in steps, then the sampler's own dull top
      const crush = this.node(ac.createWaveShaper());
      crush.curve = SynthVoice.bitCurve(P.lofi.bits == null ? 12 : P.lofi.bits);
      const tone = this.node(ac.createBiquadFilter());
      tone.type = 'lowpass';
      tone.frequency.value = clamp(P.lofi.tone == null ? 9000 : +P.lofi.tone, 500, 18000);
      tone.Q.value = 0.5;
      post.connect(crush);
      crush.connect(tone);
      post = tone;
    }
    if (P.trem) {
      const trem = this.node(ac.createGain());
      trem.gain.value = 1 - P.trem.depth / 2;
      this.lfo(P.trem.rate, P.trem.depth / 2, time, end).connect(trem.gain);
      post.connect(trem);
      post = trem;
    }
    const pan = this.node(ac.createStereoPanner());
    pan.pan.value = clamp(+o.pan || 0, -1, 1);
    if (P.glide) {
      // crosses the room one way or the other, as it passes
      const side = Math.random() < 0.5 ? -1 : 1, across = clamp(+P.glide.pan || 0, 0, 1) * side;
      const len = Math.max(0.05, +P.glide.time || (end - time));
      pan.pan.setValueAtTime(clamp((+o.pan || 0) - across, -1, 1), time);
      pan.pan.linearRampToValueAtTime(clamp((+o.pan || 0) + across, -1, 1), time + len);
    }
    post.connect(env);
    env.connect(pan);
    pan.connect(destination);
    this.env = env;
    this.releaseEnd = this.off;

    let input = filt;
    if (P.drive) {
      const shaper = this.node(ac.createWaveShaper());
      shaper.curve = SynthVoice.driveCurve(P.drive);
      if (P.drive >= 0.25 && SynthVoice.oversample) shaper.oversample = '2x';
      shaper.connect(filt);
      input = shaper;
    }

    const vib = [P.vibrato ? this.vibrato(P.vibrato, time, end) : null,
      P.glide && +P.glide.cents ? this.fall(P.glide.cents, P.glide.time, time, end) : null,
      o.bend && +o.bend.cents ? this.bend(o.bend, time, releaseAt, end) : null,
      o.swell && +o.swell.depth ? this.swell(o.swell, time, releaseAt, end) : null].filter(Boolean);
    // Partials that fade (spec.decay) stop once inaudible; cleanup waits for the last one.
    let last = null;
    const width = clamp(+P.width || 0, 0, 1);
    let tonal = 0;
    for (const s of P.osc) if (s.type !== 'noise') tonal++;
    let index = 0;
    for (const spec of P.osc) {
      const stop = Math.min(this.off, spec.decay ? Math.min(end, time + spec.decay * 2.5) : end);
      const srcs = this.sources(spec, freq, drift, vib, time, stop);
      const lean = width && tonal > 1 && spec.type !== 'noise' && srcs.length === 1 ? (index++ % 2 ? 0.5 : -0.5) * width : 0;
      srcs.forEach((src, v) => {
        // width: each unison voice (or each oscillator) at its own place in the stereo field
        const at = srcs.length > 1 && width ? (v / (srcs.length - 1) * 2 - 1) * width : lean;
        if (at) {
          const p = this.node(ac.createStereoPanner());
          p.pan.value = at;
          src.connect(p);
          p.connect(input);
        } else {
          src.connect(input);
        }
        if (!last || stop > last.stop) last = { node: src.node, stop };
      });
    }
    if (sub) {
      // the floor: straight to the amp envelope, clean, under its own low-pass
      const lp = this.node(ac.createBiquadFilter());
      lp.type = 'lowpass';
      // (never under an octave over its own note: a higher note keeps its floor)
      const subFreq = freq * Math.pow(2, P.sub.octave || 0);
      lp.frequency.value = clamp(Math.max(P.sub.lpf == null ? 100 : +P.sub.lpf, subFreq * 2), 30, 1000);
      lp.Q.value = 0.7;
      lp.connect(env);
      const [src] = this.sources({ type: P.sub.type || 'sine', octave: P.sub.octave || 0, level: clamp(+P.sub.level, 0, 2) }, freq, drift, vib, time, this.off);
      src.connect(lp);
      if (!last || this.off > last.stop) last = { node: src.node, stop: this.off };
    }
    SynthVoice.live += this.nodes.length;
    last.node.onended = () => {
      SynthVoice.live -= this.nodes.length;
      for (const n of this.nodes) n.disconnect();
      onEnd();
    };
  }

  // A bass plays one note at a time: the next note closes this one at `time` (a 5 ms fade,
  // no click). Nothing happens if it has already died away.
  cut(time) {
    const g = this.env && this.env.gain;
    if (!g || time >= this.releaseEnd) return;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(time);
    else { g.cancelScheduledValues(time); g.setValueAtTime(g.value, time); }
    g.linearRampToValueAtTime(0, time + 0.005);
    // and its oscillators stop just after the fade (the note was silent until its old end:
    // a long bass note cut short kept every node running)
    const stop = time + 0.01;
    if (stop < this.releaseEnd) {
      this.releaseEnd = stop;
      for (const s of this.stops) if (stop < s.at) { s.at = stop; s.node.stop(stop); }
    }
  }

  // Every source stops through here: at t, or when the note has died away (this.off),
  // whichever is first; cut() can bring it forward, never later.
  stopAt(node, t) {
    const at = Math.min(t, this.off);
    node.stop(at);
    this.stops.push({ node, at });
  }

  // One oscillator spec -> one or more running sources (unison), each behind a level gain
  // (none when the level is a steady 1).
  sources(spec, freq, drift, vib, time, end) {
    const { ac, P } = this;
    const out = [];
    const level = spec.level == null ? 1 : spec.level;
    if (spec.type === 'noise') {
      const src = this.node(ac.createBufferSource());
      src.buffer = SynthVoice.noise(ac);
      src.loop = true;
      const g = this.node(ac.createGain());
      this.level(g, level, spec, time);
      src.connect(g);
      src.start(time, Math.random() * 1.5);
      this.stopAt(src, end);
      return [{ node: src, connect: (n) => g.connect(n) }];
    }
    const voices = Math.min(spec.unison ? spec.unison.voices : 1, SynthVoice.maxUnison);
    const spread = spec.unison ? spec.unison.spread : 0;
    for (let v = 0; v < voices; v++) {
      const osc = this.node(ac.createOscillator());
      osc.type = spec.type;
      const f = freq * Math.pow(2, spec.octave || 0) * (spec.ratio || 1);
      const sl = this.o.slide;
      if (sl && sl.from != null && sl.from !== this.midi) {
        // glides in from the note before (exponential, like the 303's)
        osc.frequency.setValueAtTime(f * Math.pow(2, (sl.from - this.midi) / 12), time);
        osc.frequency.exponentialRampToValueAtTime(f, time + Math.max(0.01, +sl.time || 0.06));
      } else {
        osc.frequency.value = f;
      }
      const offset = voices > 1 ? (v / (voices - 1) - 0.5) * 2 * spread : 0;
      // o.detune: this note's own detune in cents
      const base = (spec.detune || 0) + drift + offset + (+this.o.detune || 0) * SynthVoice.detuneScale;
      if (P.pitch) {
        osc.detune.setValueAtTime(base + P.pitch.from * 100, time);
        osc.detune.setTargetAtTime(base, time, P.pitch.time / 3);
      } else {
        osc.detune.value = base;
      }
      for (const m of vib) m.connect(osc.detune);
      // (a level of exactly 1 that never moves needs no gain node: one node less a voice)
      const g = level / Math.sqrt(voices) === 1 && !spec.decay ? osc : this.node(ac.createGain());
      if (g !== osc) { this.level(g, level / Math.sqrt(voices), spec, time); osc.connect(g); }
      if (spec.fm) this.fm(spec.fm, freq, osc, time, end);
      osc.start(time);
      this.stopAt(osc, end);
      out.push({ node: osc, connect: (n) => g.connect(n) });
    }
    return out;
  }

  // A partial's level, fading out over spec.decay when given (hammer noise, bright overtones).
  level(g, value, spec, time) {
    if (!spec.decay) { g.gain.value = value; return; }
    g.gain.setValueAtTime(value, time);
    g.gain.setTargetAtTime(0, time, spec.decay / 3);
  }

  node(n) {
    this.nodes.push(n);
    return n;
  }

  lfo(rate, depth, time, end) {
    const osc = this.node(this.ac.createOscillator());
    osc.frequency.value = rate * (0.9 + Math.random() * 0.2);
    const gain = this.node(this.ac.createGain());
    gain.gain.value = depth;
    osc.connect(gain);
    osc.start(time);
    this.stopAt(osc, end);
    return gain;
  }

  // A note's bend (cents, into osc.detune): sagging at its end, or coming in from below.
  bend({ cents, at = 'end' }, time, releaseAt, end) {
    const c = this.node(this.ac.createConstantSource());
    const len = Math.max(0.02, releaseAt - time);
    if (at === 'start') {
      c.offset.setValueAtTime(-cents, time);
      c.offset.linearRampToValueAtTime(0, time + Math.min(0.09, len * 0.3));
    } else {
      c.offset.setValueAtTime(0, time);
      c.offset.setValueAtTime(0, time + len * 0.5);
      c.offset.linearRampToValueAtTime(-cents, releaseAt + (end - releaseAt) * 0.4);
    }
    c.start(time);
    this.stopAt(c, end);
    return c;
  }

  // glide: the pitch falls by cents over len s (a Doppler pass), into osc.detune.
  fall(cents, len, time, end) {
    const c = this.node(this.ac.createConstantSource());
    c.offset.setValueAtTime(0, time);
    c.offset.linearRampToValueAtTime(-cents, time + Math.max(0.05, +len || (end - time)));
    c.start(time);
    this.stopAt(c, end);
    return c;
  }

  // A vibrato still at first that grows to its depth as the note is held.
  swell({ rate, depth }, time, releaseAt, end) {
    const lfo = this.node(this.ac.createOscillator());
    lfo.frequency.value = rate * (0.9 + Math.random() * 0.2);
    const gain = this.node(this.ac.createGain());
    const len = Math.max(0.02, releaseAt - time);
    gain.gain.setValueAtTime(0, time);
    gain.gain.setValueAtTime(0, time + len * 0.3);
    gain.gain.linearRampToValueAtTime(depth, releaseAt + 0.01);
    lfo.connect(gain);
    lfo.start(time);
    this.stopAt(lfo, end);
    return gain;
  }

  vibrato({ rate, depth, delay = 0 }, time, end) {
    const lfo = this.node(this.ac.createOscillator());
    lfo.frequency.value = rate * (0.9 + Math.random() * 0.2);
    const gain = this.node(this.ac.createGain());
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(depth, time + delay + 0.01);
    lfo.connect(gain);
    lfo.start(time);
    this.stopAt(lfo, end);
    return gain;
  }

  fm({ ratio, index, decay }, freq, carrier, time, end) {
    const mod = this.node(this.ac.createOscillator());
    mod.frequency.value = freq * ratio;
    const depth = this.node(this.ac.createGain());
    depth.gain.setValueAtTime(freq * index, time);
    // with a decay the brightness fades to a tenth; without, it stays (FM pads, drones)
    if (decay) depth.gain.setTargetAtTime(freq * index * 0.1, time, decay / 3);
    mod.connect(depth);
    depth.connect(carrier.frequency);
    mod.start(time);
    this.stopAt(mod, end);
  }
};
