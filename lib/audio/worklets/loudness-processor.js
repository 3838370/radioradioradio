// loudness-processor: the end of the chain, on the audio thread.
//   1. loudness meter: K-weighting (ITU-R BS.1770), short-term mean square (~3 s)
//   2. automatic gain: slowly pulls the loudness toward the target (default -14 LUFS),
//      within -12..+6 dB, and only while there is signal (gate)
//   3. look-ahead limiter: 5 ms ahead, gain glides down in time for every peak, releases
//      in ~80 ms; a hard clamp at the ceiling guarantees nothing ever goes over
// Messages in:  { target, ceiling, agc }   Messages out (~10/s): { lufs, agc, gr, peak }

class Biquad {
  constructor(b0, b1, b2, a1, a2) {
    Object.assign(this, { b0, b1, b2, a1, a2 });
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }

  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

// K-weighting for any sample rate (the formulas behind the BS.1770 tables)
function kWeighting(fs) {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan(Math.PI * f0 / fs);
  const Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0,
    2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan(Math.PI * f0 / fs);
  a0 = 1 + K / Q + K * K;
  const hp = [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  return () => [new Biquad(...shelf), new Biquad(...hp)];
}

class MasterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const fs = sampleRate;
    const make = kWeighting(fs);
    this.kL = make();
    this.kR = make();
    this.ms = 0;                                   // K-weighted mean square, L+R
    this.msAlpha = 1 - Math.exp(-1 / (3 * fs));    // ~3 s
    this.target = -14;
    this.ceiling = 10 ** (-1.2 / 20);
    this.agcOn = true;
    this.agcDb = 0;
    this.look = Math.max(1, Math.round(0.005 * fs));
    this.size = this.look + 1;
    this.bufL = new Float32Array(this.size);
    this.bufR = new Float32Array(this.size);
    this.reqs = new Float32Array(this.size);       // required gain of each sample in the window
    this.dq = new Int32Array(this.size + 1);       // monotonic deque of absolute indices
    this.dqHead = 0; this.dqLen = 0;
    this.i = 0;                                    // absolute sample index
    this.g = 1;
    this.rel = 1 - Math.exp(-1 / (0.08 * fs));
    this.report = Math.round(fs / 10);
    this.count = 0;
    this.minG = 1; this.peak = 0;
    this.port.onmessage = (e) => {
      const d = e.data || {};
      if (typeof d.target === 'number') this.target = d.target;
      if (typeof d.ceiling === 'number') this.ceiling = 10 ** (d.ceiling / 20);
      if (typeof d.agc === 'boolean') this.agcOn = d.agc;
    };
  }

  dqPush(idx, req) {
    // drop from the back every index whose requirement is not lower than this one
    while (this.dqLen && this.reqs[this.dq[(this.dqHead + this.dqLen - 1) % this.dq.length] % this.size] >= req) this.dqLen--;
    this.dq[(this.dqHead + this.dqLen) % this.dq.length] = idx;
    this.dqLen++;
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const oL = out[0], oR = out[1] || out[0];
    const input = inputs[0];
    const n = oL.length;
    const iL = input && input[0] ? input[0] : null;
    const iR = input && input[1] ? input[1] : iL;

    // loudness of this block (before the automatic gain) and the gain to aim for
    let ms = this.ms;
    const a = this.msAlpha;
    for (let k = 0; k < n; k++) {
      const l = iL ? iL[k] : 0, r = iR ? iR[k] : 0;
      const wl = this.kL[1].run(this.kL[0].run(l));
      const wr = this.kR[1].run(this.kR[0].run(r));
      ms += (wl * wl + wr * wr - ms) * a;
    }
    this.ms = ms;
    const lufs = -0.691 + 10 * Math.log10(ms + 1e-12);
    const from = this.agcDb;
    if (this.agcOn && lufs > -45) {
      const want = Math.min(6, Math.max(-12, this.target - lufs));
      const tau = want < this.agcDb ? 2 : 6;               // down faster than up
      this.agcDb += (want - this.agcDb) * (1 - Math.exp(-n / (tau * sampleRate)));
    } else if (!this.agcOn) {
      this.agcDb += (0 - this.agcDb) * 0.01;
    }
    const g0 = 10 ** (from / 20), g1 = 10 ** (this.agcDb / 20);

    const ceil = this.ceiling;
    for (let k = 0; k < n; k++) {
      const pre = g0 + (g1 - g0) * (k / n);
      const l = (iL ? iL[k] : 0) * pre, r = (iR ? iR[k] : 0) * pre;
      const idx = this.i;
      const slot = idx % this.size;
      this.bufL[slot] = l; this.bufR[slot] = r;
      const pk = Math.max(Math.abs(l), Math.abs(r));
      const req = pk > ceil ? ceil / pk : 1;
      this.reqs[slot] = req;
      this.dqPush(idx, req);
      // forget indices that left the window
      while (this.dqLen && this.dq[this.dqHead] <= idx - this.size) { this.dqHead = (this.dqHead + 1) % this.dq.length; this.dqLen--; }
      const m = this.dq[this.dqHead];
      const minReq = this.reqs[m % this.size];
      if (minReq < this.g) {
        const left = Math.max(1, m + this.look - idx);    // samples until that peak plays
        this.g -= (this.g - minReq) / left;
      } else {
        this.g += (minReq - this.g) * this.rel;
      }
      // the sample leaving the delay line now
      const outSlot = (idx - this.look + this.size) % this.size;
      let yl = idx >= this.look ? this.bufL[outSlot] * this.g : 0;
      let yr = idx >= this.look ? this.bufR[outSlot] * this.g : 0;
      if (yl > ceil) yl = ceil; else if (yl < -ceil) yl = -ceil;
      if (yr > ceil) yr = ceil; else if (yr < -ceil) yr = -ceil;
      oL[k] = yl;
      if (oR !== oL) oR[k] = yr;
      if (this.g < this.minG) this.minG = this.g;
      const ap = Math.max(Math.abs(yl), Math.abs(yr));
      if (ap > this.peak) this.peak = ap;
      this.i++;
    }

    this.count += n;
    if (this.count >= this.report) {
      this.port.postMessage({
        lufs: lufs + this.agcDb,
        agc: this.agcDb,
        gr: -20 * Math.log10(this.minG),
        peak: 20 * Math.log10(this.peak + 1e-9),
      });
      this.count = 0; this.minG = 1; this.peak = 0;
    }
    return true;
  }
}

registerProcessor('loudness-processor', MasterProcessor);
