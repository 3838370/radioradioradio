import { MathUtil } from '../core/MathUtil.js';

// Bus: one per layer. input (level) -> crush -> wobble -> lowpass -> transition lowpass and
// highpass -> pan (the layer's place in the stereo field, Mixer.panFor) -> mute -> out
// (fades) -> dry, plus reverb and delay sends; and a throw send from before the fade to the
// delay (dub exits).
export class Bus {
  static CRUSH_RANGE = 4;

  constructor(ac, id, { dry, reverb, delay }) {
    this.ac = ac;
    this.id = id;
    this.crushAmount = 0;
    this.level = 1; // the listener's volume (setLevel)
    this.code = { lpf: 20000, res: 0.7, rev: 0, delay: 0, amp: 1, wobble: 0, crush: 0 };
    this.mod = Object.assign({}, Bus.NEUTRAL);
    this.pinned = new Set();

    this.input = ac.createGain();
    // The crusher works on the signal scaled down by CRUSH_RANGE (and back up after), so
    // loud hits never reach the edge of the waveshaper curve and clip.
    this.crushIn = ac.createGain();
    this.crushIn.gain.value = 1 / Bus.CRUSH_RANGE;
    this.crusher = ac.createWaveShaper();
    this.crushOut = ac.createGain();
    this.crushOut.gain.value = Bus.CRUSH_RANGE;
    this.wobbleDelay = ac.createDelay(0.05);
    this.wobbleDelay.delayTime.value = 0.01;
    this.wobbleLfo = ac.createOscillator();
    this.wobbleLfo.frequency.value = 0.18 + Math.random() * 0.2;
    this.wobbleDepth = ac.createGain();
    this.wobbleDepth.gain.value = 0;
    this.wobbleLfo.connect(this.wobbleDepth);
    // (the LFOs reach their parameter only while their depth isn't 0: a modulated delay time or
    // pan is computed sample by sample, about half of an idle bus's cost; see link())
    this.links = {};
    this.wobbleLfo.start();
    this.lpf = ac.createBiquadFilter();
    this.lpf.type = 'lowpass';
    this.lpf.frequency.value = 20000;
    this.lpf.Q.value = 0.7;
    // the transition stage (Transitions: how a layer comes in and goes out): a lowpass and a
    // highpass of its own, open unless a transition moves them, so they never fight the code's
    // filter or the automation; and a throw send that feeds the delay before the fade, so an
    // echo can ring on after the layer has gone
    this.xlo = ac.createBiquadFilter();
    this.xlo.type = 'lowpass';
    this.xlo.frequency.value = Bus.OPEN_LO;
    this.xlo.Q.value = 0.9;
    this.xhi = ac.createBiquadFilter();
    this.xhi.type = 'highpass';
    this.xhi.frequency.value = Bus.OPEN_HI;
    this.xhi.Q.value = 0.7;
    this.pan = ac.createStereoPanner();
    this.pan.pan.value = 0;
    // the auto-pan: a slow LFO around the layer's place (depth 0: still)
    this.panLfo = ac.createOscillator();
    this.panLfo.frequency.value = 0.05;
    this.panDepth = ac.createGain();
    this.panDepth.gain.value = 0;
    this.panLfo.connect(this.panDepth);
    this.panLfo.start();
    this.thr = ac.createGain();
    this.thr.gain.value = 0;
    this.mute = ac.createGain();
    this.out = ac.createGain();
    this.out.gain.value = 0;
    this.rev = ac.createGain();
    this.rev.gain.value = 0;
    this.del = ac.createGain();
    this.del.gain.value = 0;

    this.input.connect(this.crushIn);
    this.crushIn.connect(this.crusher);
    this.crusher.connect(this.crushOut);
    this.crushOut.connect(this.wobbleDelay);
    this.wobbleDelay.connect(this.lpf);
    this.lpf.connect(this.xlo);
    this.xlo.connect(this.xhi);
    this.widen = Bus.WIDE_ROLES.has(String(id).split('-')[0]) ? this.makeWidener(Bus.WIDE) : null;
    if (this.widen) {
      this.xhi.connect(this.widen.sum);
      this.widen.sum.connect(this.pan);
    } else this.xhi.connect(this.pan);
    this.pan.connect(this.mute);
    this.mute.connect(this.out);
    this.mute.connect(this.thr);
    this.thr.connect(delay);
    this.out.connect(dry);
    this.out.connect(this.rev);
    this.out.connect(this.del);
    this.rev.connect(reverb);
    this.del.connect(delay);
  }

  // The value of each parameter is the code's value (top-level fx line or fx() inside a
  // loop) combined with a modulation from the Automation (auto mode and effect pads):
  //   lpf * lpfMul, amp * ampMul, res + resAdd, rev + revAdd, delay + delayAdd, ...
  // The widener (melodic layers only): a side-only signal from two short, slowly moving
  // delays of the same line, wet = a * (x(t - 7 ms) - x(t - 11 ms)), added to the left and
  // taken from the right. L + R stays 2x, so in mono it cancels out entirely (no comb).
  static WIDE_ROLES = new Set(['lead', 'keys', 'texture']);
  static WIDE = 0.35;

  makeWidener(amount) {
    const ac = this.ac;
    const w = { sum: ac.createGain(), wet: ac.createGain(), inv: ac.createGain(), neg: ac.createGain(),
      merger: ac.createChannelMerger(2), delays: [], lfos: [], depths: [] };
    w.sum.gain.value = Math.SQRT1_2; // a mono line upmixes to L = R = x; the panner gave 0.707 x
    w.wet.gain.value = amount;
    w.inv.gain.value = -1;
    w.neg.gain.value = -1;
    [[0.007, 0.2], [0.011, 0.27]].forEach(([time, rate], i) => {
      const d = ac.createDelay(0.05);
      d.delayTime.value = time;
      const lfo = ac.createOscillator();
      lfo.frequency.value = rate * (0.9 + Math.random() * 0.2);
      const depth = ac.createGain();
      depth.gain.value = 0.0003;
      lfo.connect(depth);
      depth.connect(d.delayTime);
      lfo.start();
      this.xhi.connect(d);
      d.connect(i === 0 ? w.wet : w.inv);
      w.delays.push(d); w.lfos.push(lfo); w.depths.push(depth);
    });
    w.inv.connect(w.wet);
    w.wet.connect(w.merger, 0, 0);
    w.wet.connect(w.neg);
    w.neg.connect(w.merger, 0, 1);
    w.merger.connect(w.sum);
    return w;
  }

  setWiden(amount, time = this.ac.currentTime) {
    if (this.widen) this.widen.wet.gain.setTargetAtTime(MathUtil.clamp(amount, 0, 1), time, 1);
  }

  static NEUTRAL = { lpfMul: 1, ampMul: 1, resAdd: 0, revAdd: 0, delayAdd: 0, wobbleAdd: 0, crushAdd: 0 };

  // fx: { lpf, res, rev, delay, amp, wobble (0..1 pitch drift), crush (0..1 bit reduction) }
  setFx(fx, time = this.ac.currentTime) {
    for (const k of Object.keys(this.code)) if (fx[k] != null && !this.pinned.has(k)) this.code[k] = +fx[k];
    this.apply(time);
  }

  // A value set by hand on the sound panel: from now on the code's own fx() calls (e.g. a
  // filter sweep inside a loop) no longer move this parameter.
  pin(key, value, time = this.ac.currentTime) {
    this.pinned.add(key);
    this.code[key] = +value;
    this.apply(time);
  }

  setMod(mod, time = this.ac.currentTime) {
    Object.assign(this.mod, mod);
    this.apply(time);
  }

  // What is actually playing (shown by the sound panel's sliders).
  effective() {
    const clamp = MathUtil.clamp, c = this.code, m = this.mod;
    return {
      lpf: clamp(c.lpf * m.lpfMul, 40, 20000),
      res: clamp(c.res + m.resAdd, 0.1, 20),
      rev: clamp(c.rev + m.revAdd, 0, 1),
      delay: clamp(c.delay + m.delayAdd, 0, 0.9),
      amp: clamp(c.amp * m.ampMul, 0, 2),
      wobble: clamp(c.wobble + m.wobbleAdd, 0, 1),
      crush: clamp(c.crush + m.crushAdd, 0, 1),
    };
  }

  apply(time) {
    const e = this.effective();
    this.lpf.frequency.setTargetAtTime(e.lpf, time, 0.05);
    this.lpf.Q.setTargetAtTime(e.res, time, 0.05);
    this.rev.gain.setTargetAtTime(e.rev, time, 0.1);
    this.del.gain.setTargetAtTime(e.delay, time, 0.1);
    this.input.gain.setTargetAtTime(e.amp, time, 0.1);
    this.wobbleDepth.gain.setTargetAtTime(e.wobble * 0.0045, time, 0.2);
    this.link('wobble', e.wobble > 0, 0.2);
    this.setCrush(e.crush);
  }

  // An LFO's depth gain is connected to its parameter while the depth is above 0; when it
  // goes to 0 it lets go once the glide down has died away (8 time constants: the leftover
  // swing is under a thousandth of the depth, nothing to hear).
  link(which, on, tc) {
    const l = this.links[which] || (this.links[which] = { on: false, timer: null });
    const [depth, param] = which === 'wobble' ? [this.wobbleDepth, this.wobbleDelay.delayTime] : [this.panDepth, this.pan.pan];
    clearTimeout(l.timer);
    l.timer = null;
    if (on && !l.on) { depth.connect(param); l.on = true; }
    else if (!on && l.on) l.timer = setTimeout(() => { depth.disconnect(param); l.on = false; l.timer = null; }, tc * 8000);
  }

  // A subtle grit: crush 1 is 8-bit, 0.3 about 13.6-bit. (It used to go down to 4-bit.)
  setCrush(amount) {
    if (Math.abs(amount - this.crushAmount) < 0.02 && (amount > 0) === (this.crushAmount > 0)) return;
    this.crushAmount = amount;
    if (amount <= 0) { this.crusher.curve = null; return; }
    // one curve per hundredth of crush, made once and shared (the automation moves crush
    // often: a new 32 KB curve each time was garbage on the main thread)
    const key = Math.round(amount * 100);
    let curve = Bus.crushCurves.get(key);
    if (!curve) {
      const levels = Math.pow(2, 16 - (key / 100) * 8);
      curve = new Float32Array(8192);
      for (let k = 0; k < curve.length; k++) {
        const v = ((k / (curve.length - 1)) * 2 - 1) * Bus.CRUSH_RANGE;
        curve[k] = Math.round(v * levels) / levels / Bus.CRUSH_RANGE;
      }
      Bus.crushCurves.set(key, curve);
    }
    this.crusher.curve = curve;
  }

  static crushCurves = new Map();

  fade(to, seconds, time = this.ac.currentTime) {
    const g = this.out.gain;
    g.cancelScheduledValues(time);
    g.setValueAtTime(g.value, time);
    g.linearRampToValueAtTime(to, time + Math.max(0.01, seconds));
  }

  // The transition stage's filters (Hz), open.
  static OPEN_LO = 20000;
  static OPEN_HI = 10;

  // A transition filter ('lo' or 'hi') moves from `from` to `to` over `seconds` from `time`,
  // exponentially (as a hand on a knob is heard). step: it holds `from` and jumps to `to` at
  // the end (the lows coming in on the "1").
  sweep(which, from, to, seconds, time = this.ac.currentTime, step = false) {
    const f = (which === 'hi' ? this.xhi : this.xlo).frequency;
    f.cancelScheduledValues(time);
    f.setValueAtTime(from, time);
    if (seconds <= 0) f.setValueAtTime(to, time);
    else if (step) f.setValueAtTime(to, time + seconds);
    else f.exponentialRampToValueAtTime(to, time + seconds);
  }

  // A dub throw: the delay is fed hard for `seconds` from `time`, then closed. The echoes
  // carry on in the delay after the layer has faded.
  throwEcho(amount, seconds, time = this.ac.currentTime) {
    const g = this.thr.gain;
    g.cancelScheduledValues(time);
    g.setValueAtTime(0, time);
    g.linearRampToValueAtTime(amount, time + 0.02);
    g.setValueAtTime(amount, time + seconds);
    g.linearRampToValueAtTime(0, time + seconds + 0.05);
  }

  // The layer drifts from side to side around its place: depth (0..1) at rate (Hz).
  autoPan(depth, rate = null, time = this.ac.currentTime) {
    this.panDepth.gain.setTargetAtTime(MathUtil.clamp(depth, 0, 1), time, 0.5);
    this.link('pan', depth > 0, 0.5);
    if (rate) this.panLfo.frequency.setTargetAtTime(rate, time, 0.5);
  }

  setMuted(muted, time = this.ac.currentTime) {
    this.muted = !!muted; // (a muted kick doesn't duck the mix)
    this.mute.gain.setTargetAtTime(muted ? 0 : this.level, time, 0.15);
  }

  // The listener's volume for this layer (the sequencer's slider): 1 as composed, 0..1.5.
  setLevel(v, time = this.ac.currentTime) {
    this.level = MathUtil.clamp(v, 0, 1.5);
    if (!this.muted) this.mute.gain.setTargetAtTime(this.level, time, 0.05);
  }

  dispose() {
    for (const l of Object.values(this.links)) clearTimeout(l.timer);
    this.wobbleLfo.stop();
    this.panLfo.stop();
    if (this.widen) {
      const w = this.widen;
      for (const l of w.lfos) l.stop();
      for (const n of [w.sum, w.wet, w.inv, w.neg, w.merger, ...w.delays, ...w.lfos, ...w.depths]) n.disconnect();
    }
    for (const n of [this.input, this.crushIn, this.crusher, this.crushOut, this.wobbleDelay, this.wobbleLfo, this.wobbleDepth, this.lpf, this.xlo, this.xhi, this.pan, this.panLfo, this.panDepth, this.thr, this.mute, this.out, this.rev, this.del]) n.disconnect();
  }
};
