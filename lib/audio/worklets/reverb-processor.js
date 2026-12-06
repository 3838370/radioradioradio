// reverb-processor: the radio's Freeverb (src/audio/Reverb.js) in one tight loop on the audio
// thread, instead of 32 delay, filter and gain nodes in feedback cycles (which cost ~6x more).
// The same network, sample for sample in structure:
//   per channel: 8 combs in parallel (delay -> lowpass biquad, Q -6 dB -> feedback gain back
//   into the delay; the comb's output is the delay's), summed x 1/8, then 4 Schroeder allpasses
//   (y = -g x + d, d = delay(x + g y)); the left and right channels with their own delays.
// The input is the mono sum (L + R) / 2 (the native graph's channel merger hears it so too).
// Delays read with linear interpolation, as the DelayNode does. Nothing is allocated while
// processing; a silent input with the tail died away costs nothing (the output is zeros).
// Params (k-rate): size (comb feedback), damp (Hz, the loop's lowpass).
// Options: { combs: [s], allpass: [s] } per channel: processorOptions.left / .right (seconds).

class Line {
  constructor(seconds, rate) {
    this.d = seconds * rate;                       // the delay in samples (fractional)
    this.size = Math.ceil(this.d) + 2;
    this.buf = new Float32Array(this.size);
    this.w = 0;
    this.i0 = 0;
    this.frac = 0;
    this.setDelay(this.d);
  }

  setDelay(d) {
    const whole = Math.floor(d);
    this.frac = d - whole;
    this.i0 = whole;
  }

  // the sample written `d` samples ago (linear interpolation)
  read() {
    const n = this.size;
    let a = this.w - this.i0; if (a < 0) a += n;
    let b = a - 1; if (b < 0) b += n;
    return this.buf[a] + (this.buf[b] - this.buf[a]) * this.frac;
  }

  write(x) {
    this.buf[this.w] = (x > 1e-20 || x < -1e-20) ? x : 0;
    this.w = this.w + 1 === this.size ? 0 : this.w + 1;
  }
}

// In a native graph a cycle is heard one render quantum (128 samples) late each time round:
// what feeds back into a comb or an allpass comes from the block before. The radio's reverb
// was tuned (and is heard) that way, so each loop's feedback waits 128 samples here too.
const LAG = 128;

class Channel {
  constructor(combs, allpass, rate) {
    this.combs = combs.map((s) => new Line(s, rate));
    this.aps = allpass.map((s) => new Line(s, rate));
    // each comb's biquad state
    const n = combs.length;
    this.x1 = new Float64Array(n); this.x2 = new Float64Array(n);
    this.y1 = new Float64Array(n); this.y2 = new Float64Array(n);
    // the feedback of each comb and allpass, LAG samples back (a ring per loop)
    this.combFb = combs.map(() => new Float32Array(LAG));
    this.apFb = allpass.map(() => new Float32Array(LAG));
    this.r = 0;
  }
}

class ReverbProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'size', defaultValue: 0.9, minValue: 0, maxValue: 0.97, automationRate: 'k-rate' },
      { name: 'damp', defaultValue: 3200, minValue: 20, maxValue: 20000, automationRate: 'k-rate' },
    ];
  }

  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.ch = [new Channel(o.left.combs, o.left.allpass, sampleRate), new Channel(o.right.combs, o.right.allpass, sampleRate)];
    this.combGain = 1 / o.left.combs.length;
    this.apGain = o.allpassGain == null ? 0.5 : o.allpassGain;
    this.damp = -1;
    this.b0 = 0; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.quiet = 0;          // blocks in a row with no input and a dead tail
    this.port.onmessage = () => {};
  }

  // The lowpass biquad as the BiquadFilterNode computes it (Q in dB: -6 dB, no peak).
  coefficients(f) {
    const w0 = 2 * Math.PI * Math.min(f, sampleRate / 2 - 1) / sampleRate;
    const alpha = Math.sin(w0) / (2 * Math.pow(10, -6 / 20));
    const c = Math.cos(w0), a0 = 1 + alpha;
    this.b0 = (1 - c) / 2 / a0; this.b1 = (1 - c) / a0; this.b2 = this.b0;
    this.a1 = -2 * c / a0; this.a2 = (1 - alpha) / a0;
    this.damp = f;
  }

  process(inputs, outputs, params) {
    const out = outputs[0];
    const oL = out[0], oR = out[1] || out[0];
    const n = oL.length;
    const input = inputs[0];
    const iL = input && input[0] ? input[0] : null;
    const iR = input && input[1] ? input[1] : iL;
    let loud = 0;
    if (iL) for (let k = 0; k < n; k++) { const v = iL[k] + iR[k]; if (v > loud) loud = v; else if (-v > loud) loud = -v; }
    // nothing coming in and the tail gone (~4 s at -120 dB): silence, for free
    if (loud === 0 && this.quiet > 1500) { oL.fill(0); if (oR !== oL) oR.fill(0); return true; }
    const g = params.size[0];
    const f = params.damp[0];
    if (f !== this.damp) this.coefficients(f);
    const { b0, b1, b2, a1, a2 } = this;
    const cg = this.combGain, ag = this.apGain;
    let peak = 0;
    for (let side = 0; side < 2; side++) {
      const C = this.ch[side];
      const o = side === 0 ? oL : oR;
      if (side === 1 && oR === oL) break;
      const combs = C.combs, aps = C.aps, x1 = C.x1, x2 = C.x2, y1 = C.y1, y2 = C.y2;
      const cf = C.combFb, af = C.apFb;
      const nc = combs.length, na = aps.length;
      let r = C.r;
      for (let k = 0; k < n; k++) {
        const x = iL ? (iL[k] + iR[k]) * 0.5 : 0;
        let sum = 0;
        for (let c = 0; c < nc; c++) {
          const line = combs[c];
          const d = line.read();
          sum += d;
          const y = b0 * d + b1 * x1[c] + b2 * x2[c] - a1 * y1[c] - a2 * y2[c];
          x2[c] = x1[c]; x1[c] = d;
          y2[c] = y1[c]; y1[c] = (y > 1e-20 || y < -1e-20) ? y : 0;
          const ring = cf[c];
          line.write(x + ring[r]);     // the feedback from LAG samples ago
          ring[r] = g * y;
        }
        let s = sum * cg;
        for (let a = 0; a < na; a++) {
          const line = aps[a];
          const d = line.read();
          const yo = d - ag * s;
          const ring = af[a];
          line.write(s + ring[r]);
          ring[r] = ag * yo;
          s = yo;
        }
        r = r + 1 === LAG ? 0 : r + 1;
        o[k] = s;
        if (s > peak) peak = s; else if (-s > peak) peak = -s;
      }
      C.r = r;
    }
    this.quiet = loud === 0 && peak < 1e-6 ? this.quiet + 1 : 0;
    return true;
  }
}

registerProcessor('reverb-processor', ReverbProcessor);
