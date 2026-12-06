import { Bus } from './Bus.js';
import { Equalizer } from './Equalizer.js';
import { Reverb } from './Reverb.js';
import { SampleVoice } from './SampleVoice.js';
import { SynthVoice } from './SynthVoice.js';
import { SoundFields } from './SoundFields.js';
import { Mixer, TapeMotion } from './Mixer.js';
import { MathUtil } from '../core/MathUtil.js';
import { Analyser, Compressor, Filter, StereoDelay } from '../../lib/audio/effects.js';

// AudioEngine: the master chain and the voice pool.
//   layer buses -> Mixer groups (drums | bass | music: low cut, kick sidechain) -> mix
//   mix -> duck -> tape motion -> master lowpass -> EQ -> glue compressor
//       -> Mixer end (low cut 30 Hz, limiter, ceiling -1 dB, meter) -> output
//   reverb / delay returns -> wet -> tape motion       (so ducking the dry keeps the echoes)
//   mix -> throwSend -> delay, mix -> washSend -> reverb  (whole-mix sends for the FX pads)
// No tape hiss: the old TapeFx left with the clean mix; its movement (wow, vibrato, tape
// stop) stays as TapeMotion.
// The FxRack drives the sends, returns, delay and master filter. A 'preview' bus plays
// auditions from the side panel. Everything is native Web Audio (lib/audio/effects.js has
// the compressor, filter, delay and analyser, wired as p5.sound wired them before).
export class AudioEngine {
  constructor(ac, samples, instruments, out = null, loudness = null) {
    this.ac = ac;
    this.samples = samples;
    this.instruments = instruments;
    this.buses = new Map();
    this.voices = 0;
    this.maxVoices = 80;
    // the audio thread's budget, in Web Audio nodes alive (admit): a layered drum hit is 30 to
    // 130 of them, a pad note 10 to 40. Past it only drums and bass still come in (the groove
    // keeps going); AudioGovernor also turns shedQuiet on (the quietest notes skipped from 70 %).
    this.maxNodes = 3000;
    this.shedQuiet = false;
    this.stats = { samples: 0, notes: 0, dropped: 0, missing: 0 };
    this.resetPerf();

    // the end of the chain goes to the SoundOut (its limiter and the volume), or straight out
    this.mixer = new Mixer(ac, out ? out.input : ac.destination, loudness);
    this.comp = new Compressor(ac);
    this.comp.set(0.01, 12, 2.5, -10, 0.3); // gentle glue, not squashing
    this.comp.disconnect();
    this.comp.connect(this.mixer.input);
    this.master = new Filter(ac, 'lowpass');
    this.master.biquad.frequency.value = 20000;
    this.master.biquad.Q.value = 0.7;
    this.eq = new Equalizer(ac);
    this.master.disconnect();
    // the mix's width (mid/side): M = (L+R)/2, S = (L-R)/2 high-passed at 120 Hz (the lows
    // stay in the middle, however wide the rest), L' = M + w·S, R' = M - w·S
    this.widthIn = ac.createChannelSplitter(2);
    this.widthOut = ac.createChannelMerger(2);
    const gain = (v) => { const n = ac.createGain(); n.gain.value = v; return n; };
    this.master.connect(this.widthIn);
    this.mid = gain(1);
    const sideIn = gain(1);
    const sl = gain(0.5), sr = gain(-0.5), ml = gain(0.5), mr = gain(0.5);
    this.widthIn.connect(ml, 0); this.widthIn.connect(mr, 1); ml.connect(this.mid); mr.connect(this.mid);
    this.widthIn.connect(sl, 0); this.widthIn.connect(sr, 1); sl.connect(sideIn); sr.connect(sideIn);
    this.sideHp = ac.createBiquadFilter();
    this.sideHp.type = 'highpass';
    this.sideHp.frequency.value = 120;
    this.sideHp.Q.value = 0.7;
    sideIn.connect(this.sideHp);
    this.sideGain = gain(1);
    const flip = gain(-1);
    this.sideHp.connect(this.sideGain);
    this.mid.connect(this.widthOut, 0, 0); this.mid.connect(this.widthOut, 0, 1);
    this.sideGain.connect(this.widthOut, 0, 0); this.sideGain.connect(flip); flip.connect(this.widthOut, 0, 1);
    this.widthOut.connect(this.eq.input);
    // the mix's mid and side as played (before the width), measured by autoWidth()
    this.midA = ac.createAnalyser();
    this.sideA = ac.createAnalyser();
    this.midA.fftSize = this.sideA.fftSize = 16384;
    // the mid is measured above 120 Hz, like the side: the bass and kick are always in the
    // middle, and a width measured with them says how loud the bass is, not how wide the rest
    this.midHp = ac.createBiquadFilter();
    this.midHp.type = 'highpass';
    this.midHp.frequency.value = 120;
    this.midHp.Q.value = 0.7;
    this.mid.connect(this.midHp);
    this.midHp.connect(this.midA);
    this.sideHp.connect(this.sideA);
    const hush = gain(0);
    this.midA.connect(hush); this.sideA.connect(hush); hush.connect(ac.destination);
    this.stereo = { autopan: 0, pingpong: 0, width: 1, target: 0 };
    this.setWidth(1);
    this.eq.output.connect(this.comp.input);

    this.tape = new TapeMotion(ac);
    this.tape.connect(this.master);
    // 0.6 = headroom: several layers at once shouldn't drive the limiter hard
    this.mix = this.mixer.sum;
    this.mix.gain.value = 0.6;
    this.duck = ac.createGain();
    this.mix.connect(this.duck);
    this.duck.connect(this.tape.input);
    this.wet = ac.createGain();
    this.wet.gain.value = 0.6;
    this.wet.connect(this.tape.input);

    this.revReturn = ac.createGain();
    this.revReturn.connect(this.wet);
    this.reverb = new Reverb(ac);
    this.reverb.output.connect(this.revReturn);

    this.delReturn = ac.createGain();
    this.delReturn.connect(this.wet);
    this.delayIn = ac.createGain();
    this.delay = new StereoDelay(ac);
    this.delay.process(this.delayIn, 0.4, 0.42, 2200);
    this.delay.drywet(1);
    this.delay.disconnect();
    this.delay.connect(this.delReturn);

    this.throwSend = ac.createGain();
    this.throwSend.gain.value = 0;
    this.mix.connect(this.throwSend);
    this.throwSend.connect(this.delayIn);
    this.washSend = ac.createGain();
    this.washSend.gain.value = 0;
    this.mix.connect(this.washSend);
    this.washSend.connect(this.reverb.input);

    this.fft = new Analyser(ac, 0.85, 256);
    if (out) out.tap.connect(this.fft.input); // the spectrum hears the output, after the volume
    this.createBus('preview').fade(1, 0.01);
  }

  // Plays a sample now on the preview bus, loading it first if needed.
  async audition(name, n, opts = {}) {
    const buffer = await this.samples.ensure(name, n);
    if (!buffer) return false;
    return this.playSample('preview', name, Object.assign({ n }, opts), this.ac.currentTime + 0.03);
  }

  auditionSynth(presetName, notes, opts = {}) {
    const t = this.ac.currentTime + 0.03;
    for (const n of notes) this.playSynth('preview', presetName, n, opts, t);
  }

  createBus(id) {
    const bus = new Bus(this.ac, id, { dry: this.mixer.inputFor(id), reverb: this.reverb.input, delay: this.delayIn });
    bus.pan.pan.value = Mixer.panFor(id);
    const ap = Mixer.autoPanFor(id);
    bus.autoPan(ap.depth * this.stereo.autopan, ap.rate);
    if (bus.widen) bus.widen.wet.gain.value = Bus.WIDE * (this.widenBoost || 1);
    this.buses.set(id, bus);
    return bus;
  }

  bus(id) { return this.buses.get(id) || null; }

  // The mix's width: 1 as played (but its lows, always in the middle), 0 mono, up to 1.8 wider.
  setWidth(w, time = this.ac.currentTime) {
    this.sideGain.gain.setTargetAtTime(MathUtil.clamp(w, 0, 1.8), time, 0.5);
  }

  // The genre's and section's stereo (Composer, every bar): { autopan, pingpong, width }.
  setStereo(s, time = this.ac.currentTime) {
    const changed = ['autopan', 'pingpong', 'width', 'target'].some((k) => Math.abs((s[k] || 0) - (this.stereo[k] || 0)) > 0.01);
    if (!changed) return;
    Object.assign(this.stereo, s);
    if (!this.stereo.target) this.setWidth(this.stereo.width, time); // with a target, autoWidth() sets it
    if (this.delay.pingpong) this.delay.pingpong(this.stereo.pingpong);
    for (const [id, bus] of this.buses) bus.autoPan(Mixer.autoPanFor(id).depth * this.stereo.autopan, null, time);
  }

  // The width that brings the mix to its target (stereo.target: side / mid energy above
  // 120 Hz as heard, 0 mono; the width scales the side, so its energy by width²), from the
  // mix as it is now; called every bar. The energies are summed over the last bars (about 8:
  // a loud moment or a quiet mid doesn't swing it), but a mix that suddenly gets wider (the
  // drums go out and a pad is left) is heard at once and narrowed fast. When even the widest
  // setting (1.8) isn't enough (melodic layers under loud mono drums and bass), the melodic
  // layers' own widener (Bus.WIDE) opens up, up to 2.2 times.
  // -> { heard (side / mid energy before), width, boost } or null (silence, no target)
  autoWidth() {
    const t = this.stereo.target;
    if (!t) return null;
    const buf = this.widthBuf || (this.widthBuf = new Float32Array(this.midA.fftSize));
    const energy = (a) => { a.getFloatTimeDomainData(buf); let s = 0; for (let k = 0; k < buf.length; k++) s += buf[k] * buf[k]; return s / buf.length; };
    const eM = energy(this.midA), eS = energy(this.sideA);
    const before = this.accM > 1e-5 ? this.accS / this.accM : 0;
    const keep = eM > 1e-6 && eS / eM > Math.max(1.5 * before, t) ? 0.5 : 0.88;
    this.accM = keep * (this.accM || 0) + eM;
    this.accS = keep * (this.accS || 0) + eS;
    if (this.accM < 1e-5) return null;
    const heard = this.accS / this.accM;
    const need = Math.sqrt(t / Math.max(heard, 1e-4));
    const want = MathUtil.clamp(need, 0.4, 1.8);
    this.autoW = this.autoW == null ? want : this.autoW + (want < this.autoW ? 0.7 : 0.35) * (want - this.autoW);
    this.setWidth(this.autoW);
    const boost = MathUtil.clamp(need / 1.8, 1, 2.2);
    this.widenBoost = (this.widenBoost || 1) + (boost < (this.widenBoost || 1) ? 0.6 : 0.3) * (boost - (this.widenBoost || 1));
    for (const bus of this.buses.values()) bus.setWiden(Bus.WIDE * this.widenBoost);
    return { heard, width: this.autoW, boost: this.widenBoost };
  }

  dropBus(id) {
    const bus = this.buses.get(id);
    if (!bus) return;
    bus.dispose();
    this.buses.delete(id);
  }

  // Late events of a removed layer find no bus and are ignored.
  playSample(busId, name, opts, time) {
    const bus = this.bus(busId);
    if (!bus) return false;
    if (!this.admit(busId, opts)) return false;
    if (Mixer.KICK_FOLDERS.has(name)) this.kick(bus, time);
    // A sample rebuilt in code (a sound that says "substitui: folder:n") always plays as code;
    // its file is never loaded. Only the INSTRUMENTOS panel's ▶ original / A/B ask for the
    // file (original: true), to compare. Samples with no sound in code play their file.
    if (!opts.original) {
      const coded = this.codedFor(name, opts.n);
      if (coded) return this.playCoded(bus, coded, opts, time);
    }
    const loaded = this.samples.get(name, opts.n || 0);
    if (!loaded) { this.stats.missing++; return false; }
    if (!this.claimVoice()) return false;
    const buffer = opts.reverse ? this.samples.reversed(loaded) : loaded;
    new SampleVoice(this.ac, buffer, opts).start(time, bus.input, () => this.voices--);
    this.perf.nodesMade += 3;
    this.stats.samples++;
    return true;
  }

  playSynth(busId, presetName, midi, opts, time) {
    const bus = this.bus(busId);
    if (!bus) return false;
    const preset = this.instruments.get(presetName) || this.instruments.get('keys');
    if (!this.admit(busId, opts)) return false;
    if (!this.claimVoice()) return false;
    const info = this.instruments.info && this.instruments.info(presetName);
    if (info && info.group === 'bombos') this.kick(bus, time);
    const voices = this.startPreset(preset, midi, opts, time, bus.input);
    if (opts && opts.mono) this.mono(busId, voices, time);
    this.stats.notes++;
    return true;
  }

  // A bass is monophonic (opts.mono): a new note closes the one before on its bus (notes
  // struck together, a chord, stay together).
  mono(busId, voices, time) {
    this.monoVoices = this.monoVoices || new Map();
    const prev = this.monoVoices.get(busId);
    if (prev && Math.abs(prev.time - time) < 1e-4) { prev.voices.push(...voices); return; }
    if (prev && prev.time < time) for (const v of prev.voices) v.cut(time);
    this.monoVoices.set(busId, { time, voices });
  }

  // A kick that is heard (not muted, not on the preview bus) ducks the music and the bass.
  kick(bus, time) {
    if (bus.id !== 'preview' && !bus.muted) this.mixer.kick(time);
  }

  // A preset may be one voice or layers of voices (drums: a body, noise bands...), each
  // layer at its own `transpose` and starting `at` seconds in. One pool voice for the whole.
  startPreset(preset, midi, opts, time, destination) {
    const layers = preset.layers || [preset];
    let left = layers.length;
    const done = () => { if (--left === 0) this.voices--; };
    const voices = [];
    for (const l of layers) {
      const v = new SynthVoice(this.ac, l, midi + (l.transpose || 0), opts);
      v.start(time + (l.at || 0), destination, done);
      this.perf.nodesMade += v.nodes.length;
      voices.push(v);
    }
    const live = this.liveNodes();
    if (live > this.perf.nodePeak) this.perf.nodePeak = live;
    return voices;
  }

  // Web Audio nodes of the notes and hits still sounding (the audio thread's load follows it).
  liveNodes() { return SynthVoice.live + SampleVoice.live; }

  // AudioMonitor's counters: the peaks since the last reading and the nodes made.
  resetPerf() { this.perf = { voicePeak: 0, nodePeak: 0, nodesMade: 0 }; }

  // The sound (its recipe) that plays instead of sample folder:n, or null. A sound says
  // which sample it rebuilds in its file ("// substitui: 808bd:5").
  codedFor(name, n) {
    const k = MathUtil.mod(Math.floor(n) || 0, Math.max(1, this.samples.count(name)));
    const sound = this.instruments.replacing(`${name}:${k}`);
    return sound ? this.instruments.get(sound) : null;
  }

  // A coded sample with the sample's options, played as the file would be:
  //   rate     faster and higher together (SoundFields.atRate: times shorter, filters and
  //            noise bands up, the notes up 12·log2(rate) semitones)
  //   amp/pan  as given; the recipes carry the original's loudness (played at amp 0.5 they
  //            peak as the file does)
  //   cut      stops it there; attack / release: the fade in and out, as on the file
  playCoded(bus, recipe, o, time) {
    if (!this.claimVoice()) return false;
    const { preset, midi, opts } = AudioEngine.codedNote(recipe, o);
    this.startPreset(preset, midi, opts, time, bus.input);
    this.stats.samples++;
    return true;
  }

  // What playCoded plays: { preset, midi, opts } (also used by the sound review in Scripts).
  static codedNote(recipe, o = {}) {
    const rate = Math.abs(o.rate == null ? 1 : +o.rate) || 1;
    const opts = { amp: 0.5 * (o.amp == null ? 1 : +o.amp), pan: o.pan };
    if (o.attack) opts.attack = +o.attack;
    if (o.cut) Object.assign(opts, { dur: Math.max(0.005, +o.cut - 0.02), release: Math.min(o.release == null ? 0.02 : +o.release, +o.cut / 2) });
    const cache = AudioEngine.rated.get(recipe) || new Map();
    AudioEngine.rated.set(recipe, cache);
    if (!cache.has(rate)) cache.set(rate, SoundFields.atRate(recipe, rate));
    return { preset: cache.get(rate), midi: 60 + 12 * Math.log2(rate), opts };
  }

  static rated = new WeakMap(); // recipe -> rate -> the recipe at that rate

  // Whether a note may start, by the node budget (maxNodes): under 70 % always; over it the
  // quietest notes are skipped when shedQuiet is on (AudioGovernor), and over the whole budget
  // everything but drums and bass. Skipped notes are counted in stats.shed.
  admit(busId, opts) {
    const live = this.liveNodes();
    if (live < this.maxNodes * 0.7) return true;
    const role = String(busId).split('-')[0];
    const amp = (opts && opts.amp != null ? +opts.amp : 0.5) * (opts && opts.vel != null ? +opts.vel : 1);
    if ((live >= this.maxNodes && role !== 'drums' && role !== 'bass') || (this.shedQuiet && amp < 0.25)) {
      this.stats.shed = (this.stats.shed || 0) + 1;
      return false;
    }
    return true;
  }

  claimVoice() {
    if (this.voices >= this.maxVoices) { this.stats.dropped++; return false; }
    this.voices++;
    if (this.voices > this.perf.voicePeak) this.perf.voicePeak = this.voices;
    return true;
  }
};
