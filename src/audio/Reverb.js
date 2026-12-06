import { MathUtil } from '../core/MathUtil.js';

// Reverb: an algorithmic (Freeverb-style) stereo reverb built from native nodes:
// 8 damped feedback combs in parallel, then 4 allpass diffusers, per channel (the right
// channel's delays are slightly longer for width). Before them a low cut (no bass or kick
// mud in the tail, as on a mixing desk's reverb send) and a short pre-delay (the note
// stays clear, the room comes after it).
//
// It replaced a 6-second ConvolverNode reverb, which caused ~20% audio underruns
// (crackling) in real time: Chrome computes long convolution tails on a background thread
// that couldn't keep up here. This runs entirely on the audio thread with a ~3 s tail.
// The combs and allpasses run in an AudioWorklet (reverb-processor) when Reverb.load(ac) has
// run: the same network at about a third of the cost (offline render, 2026-12); the native
// nodes stay as the fallback.
export class Reverb {
  static COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]; // samples at 44.1 kHz
  static ALLPASS = [556, 441, 341, 225];
  static SPREAD = 23;
  static SCALE = 1.6;   // longer than classic Freeverb, for ambient tails
  static ALLPASS_GAIN = 0.5;
  static LEVEL = 0.37;  // matches the loudness of the old 6 s convolution reverb, measured
  static LOW_CUT = 220; // Hz
  static PRE_DELAY = 0.022; // s

  // The combs and allpasses as one AudioWorklet (lib/audio/worklets/reverb-processor.js): the
  // same network for about a sixth of the audio thread's time. Reverb.load(ac) before making
  // the engine; without it (no AudioWorklet, the tests' offline contexts) the native nodes.
  static WORKLET = new URL('../../lib/audio/worklets/reverb-processor.js', import.meta.url).href;
  static ready = new WeakSet();

  static async load(ac) {
    try {
      await ac.audioWorklet.addModule(Reverb.WORKLET);
      Reverb.ready.add(ac);
      return true;
    } catch (e) {
      return false;
    }
  }

  constructor(ac, { size = 0.9, damp = 3200, native = false } = {}) {
    this.ac = ac;
    this.input = ac.createGain();
    this.output = ac.createGain();
    this.output.gain.value = Reverb.LEVEL;
    this.lowCut = ac.createBiquadFilter();
    this.lowCut.type = 'highpass';
    this.lowCut.frequency.value = Reverb.LOW_CUT;
    this.lowCut.Q.value = 0.6;
    this.pre = ac.createDelay(0.2);
    this.pre.delayTime.value = Reverb.PRE_DELAY;
    this.input.connect(this.lowCut);
    this.lowCut.connect(this.pre);
    this.feedbacks = [];
    this.dampers = [];
    this.node = !native && Reverb.ready.has(ac) ? this.worklet() : null;
    if (this.node) {
      this.pre.connect(this.node);
      this.node.connect(this.output);
    } else {
      const merger = ac.createChannelMerger(2);
      for (let side = 0; side < 2; side++) this.channel(side).connect(merger, 0, side);
      merger.connect(this.output);
    }
    this.setSize(size);
    this.setDamp(damp);
  }

  worklet() {
    try {
      const side = (s) => ({ combs: Reverb.COMBS.map((c) => this.seconds(c, s)), allpass: Reverb.ALLPASS.map((a) => this.seconds(a, s)) });
      return new AudioWorkletNode(this.ac, 'reverb-processor', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        processorOptions: { left: side(0), right: side(1), allpassGain: Reverb.ALLPASS_GAIN },
      });
    } catch (e) {
      return null;
    }
  }

  seconds(samples, side) {
    return ((samples + side * Reverb.SPREAD) / 44100) * Reverb.SCALE;
  }

  // One channel: parallel combs summed, then the allpass chain. Returns its output node.
  channel(side) {
    const ac = this.ac;
    const sum = ac.createGain();
    sum.gain.value = 1 / Reverb.COMBS.length;
    for (const c of Reverb.COMBS) {
      const delay = ac.createDelay(1);
      delay.delayTime.value = this.seconds(c, side);
      const damp = ac.createBiquadFilter();
      damp.type = 'lowpass';
      // Q is in dB for lowpass; anything near 0 dB peaks above unity gain and, inside a
      // 0.9 feedback loop, makes the comb grow instead of decay. -6 dB has no peak.
      damp.Q.value = -6;
      const fb = ac.createGain();
      this.pre.connect(delay);
      delay.connect(damp);
      damp.connect(fb);
      fb.connect(delay);
      delay.connect(sum);
      this.feedbacks.push(fb);
      this.dampers.push(damp);
    }
    let node = sum;
    for (const a of Reverb.ALLPASS) node = this.allpass(node, this.seconds(a, side));
    return node;
  }

  // Schroeder allpass: y = -g*x + d,  d = delay(x + g*y)
  allpass(source, seconds) {
    const ac = this.ac, g = Reverb.ALLPASS_GAIN;
    const into = ac.createGain();
    const delay = ac.createDelay(1);
    delay.delayTime.value = seconds;
    const out = ac.createGain();
    const direct = ac.createGain();
    direct.gain.value = -g;
    const back = ac.createGain();
    back.gain.value = g;
    source.connect(into);
    source.connect(direct);
    into.connect(delay);
    delay.connect(out);
    direct.connect(out);
    out.connect(back);
    back.connect(into);
    return out;
  }

  // 0..0.97: tail length (comb feedback).
  setSize(size, time = this.ac.currentTime) {
    const g = MathUtil.clamp(size, 0, 0.97);
    if (this.node) this.node.parameters.get('size').setTargetAtTime(g, time, 0.1);
    for (const fb of this.feedbacks) fb.gain.setTargetAtTime(g, time, 0.1);
  }

  // Lowpass inside the loop: lower = darker tail.
  setDamp(freq, time = this.ac.currentTime) {
    if (this.node) this.node.parameters.get('damp').setTargetAtTime(freq, time, 0.1);
    for (const d of this.dampers) d.frequency.setTargetAtTime(freq, time, 0.1);
  }
};
