// @ts-check
/**
 * Native Web Audio building blocks that replace the p5.sound objects the radio used, wired
 * exactly as p5.sound wired them, so the sound is the same:
 *   Effect      input -> (the effect) -> wet -> output   (p5's dry/wet at 1: fully wet)
 *   Filter      a BiquadFilter in an Effect (lowpass by default)
 *   Compressor  a DynamicsCompressor in an Effect; set(attack, knee, ratio, threshold, release)
 *   StereoDelay p5.Delay: split L/R -> delay -> feedback gain -> lowpass (1200 Hz, Q 0.3)
 *               -> highpass (150 Hz; highpass(f)) -> back into the delay and out to the
 *               merger. The echo level equals the feedback (as in p5). The highpass makes
 *               every echo a little thinner than the one before, as a dub delay does, so
 *               the repeats never pile up in the bass. pingpong(x): a share x of each
 *               echo crosses to the other side, so the echoes bounce from side to side.
 *   Analyser    p5.FFT: an AnalyserNode with analyze() (bytes, 0..255) and smoothing
 *   SoundOut    the end of the chain: input -> limiter (-3 dB, 20:1, knee 1, 3 ms, 250 ms)
 *               -> output (the volume) -> speakers, plus a tap for the analyser
 * Every block is created on a given AudioContext; nothing global.
 */

export class Effect {
  /** @param {AudioContext} ac */
  constructor(ac) {
    this.ac = ac;
    this.input = ac.createGain();
    this.output = ac.createGain();
    this.wet = ac.createGain();
    this.wet.connect(this.output);
  }

  /** @param {AudioNode | { input: AudioNode }} unit */
  connect(unit) {
    const u = /** @type {any} */ (unit);
    this.output.connect(u.input ? u.input : u);
  }

  disconnect() { this.output.disconnect(); }
}

export class Filter extends Effect {
  /** @param {AudioContext} ac @param {BiquadFilterType} [type] */
  constructor(ac, type) {
    super(ac);
    this.biquad = ac.createBiquadFilter();
    this.input.connect(this.biquad);
    this.biquad.connect(this.wet);
    if (type) this.biquad.type = type;
  }

  /** Glides the frequency there in 20 ms (exponential). @param {number} f Hz @param {number} [delay] s */
  freq(f, delay = 0) {
    const t = this.ac.currentTime;
    const v = f <= 0 ? 1 : f;
    this.biquad.frequency.cancelScheduledValues(t + 0.01 + delay);
    this.biquad.frequency.exponentialRampToValueAtTime(v, t + 0.02 + delay);
    return this.biquad.frequency.value;
  }

  /** @param {number} q @param {number} [delay] s */
  res(q, delay = 0) {
    const t = this.ac.currentTime;
    this.biquad.Q.value = q;
    this.biquad.Q.cancelScheduledValues(t + 0.01 + delay);
    this.biquad.Q.linearRampToValueAtTime(q, t + 0.02 + delay);
    return this.biquad.Q.value;
  }

  /** @param {number} [f] Hz @param {number} [q] @param {number} [delay] s */
  set(f, q, delay) {
    if (f) this.freq(f, delay);
    if (q) this.res(q, delay);
  }

  /** @param {BiquadFilterType} type */
  setType(type) { this.biquad.type = type; }
}

export class Compressor extends Effect {
  /** @param {AudioContext} ac */
  constructor(ac) {
    super(ac);
    this.compressor = ac.createDynamicsCompressor();
    this.input.connect(this.compressor);
    this.compressor.connect(this.wet);
  }

  /**
   * @param {number} [attack] s @param {number} [knee] dB @param {number} [ratio]
   * @param {number} [threshold] dB @param {number} [release] s
   */
  set(attack, knee, ratio, threshold, release) {
    const c = this.compressor, t = this.ac.currentTime;
    if (attack !== undefined) c.attack.setValueAtTime(attack, t);
    if (knee !== undefined) c.knee.setValueAtTime(knee, t);
    if (ratio !== undefined) c.ratio.setValueAtTime(ratio, t);
    if (threshold !== undefined) c.threshold.setValueAtTime(threshold, t);
    if (release !== undefined) c.release.setValueAtTime(release, t);
  }
}

export class StereoDelay extends Effect {
  /** @param {AudioContext} ac */
  constructor(ac) {
    super(ac);
    const t = ac.currentTime;
    this._split = ac.createChannelSplitter(2);
    this._merge = ac.createChannelMerger(2);
    this._leftGain = ac.createGain();
    this._rightGain = ac.createGain();
    this.leftDelay = ac.createDelay();
    this.rightDelay = ac.createDelay();
    this._leftFilter = new Filter(ac);
    this._rightFilter = new Filter(ac);
    for (const f of [this._leftFilter, this._rightFilter]) {
      f.biquad.frequency.setValueAtTime(1200, t);
      f.biquad.Q.setValueAtTime(0.3, t);
      f.biquad.gain.setValueAtTime(1, t);
    }
    this.input.connect(this._split);
    this.leftDelay.connect(this._leftGain);
    this.rightDelay.connect(this._rightGain);
    this._leftGain.connect(this._leftFilter.input);
    this._rightGain.connect(this._rightFilter.input);
    this._merge.connect(this.wet);
    this._split.connect(this.leftDelay, 0);
    this._split.connect(this.rightDelay, 1);
    this._leftHp = ac.createBiquadFilter();
    this._rightHp = ac.createBiquadFilter();
    for (const h of [this._leftHp, this._rightHp]) { h.type = 'highpass'; h.frequency.value = 150; h.Q.value = 0.5; }
    this._leftFilter.output.connect(this._leftHp);
    this._rightFilter.output.connect(this._rightHp);
    this._leftHp.connect(this._merge, 0, 0);
    this._rightHp.connect(this._merge, 0, 1);
    // the loop back: straight (1 - x) and across (x, ping-pong)
    this._lStraight = ac.createGain();
    this._rStraight = ac.createGain();
    this._lCross = ac.createGain();
    this._rCross = ac.createGain();
    this._leftHp.connect(this._lStraight).connect(this.leftDelay);
    this._rightHp.connect(this._rStraight).connect(this.rightDelay);
    this._leftHp.connect(this._lCross).connect(this.rightDelay);
    this._rightHp.connect(this._rCross).connect(this.leftDelay);
    this.pingpong(0);
    this._maxDelay = this.leftDelay.delayTime.maxValue;
    this.feedback(0.5);
  }

  /**
   * Feeds a source in and sets time, feedback and the loop's lowpass.
   * @param {AudioNode} src @param {number} delayTime s @param {number} feedback 0..<1 @param {number} [lowPass] Hz
   */
  process(src, delayTime, feedback, lowPass) {
    const fb = feedback || 0, dt = delayTime || 0, t = this.ac.currentTime;
    if (fb >= 1) throw new Error('Feedback value will force a positive feedback loop.');
    if (dt >= this._maxDelay) throw new Error('Delay Time exceeds maximum delay time of ' + this._maxDelay + ' second.');
    src.connect(this.input);
    this.leftDelay.delayTime.setValueAtTime(dt, t);
    this.rightDelay.delayTime.setValueAtTime(dt, t);
    this._leftGain.gain.value = fb;
    this._rightGain.gain.value = fb;
    if (lowPass) { this._leftFilter.freq(lowPass); this._rightFilter.freq(lowPass); }
  }

  /** @param {number} fb 0..<1 */
  feedback(fb) {
    if (fb >= 1) throw new Error('Feedback value will force a positive feedback loop.');
    this._leftGain.gain.value = fb;
    this._rightGain.gain.value = fb;
    return this._leftGain.gain.value;
  }

  /** @param {number} dt s */
  delayTime(dt) {
    const t = this.ac.currentTime;
    for (const d of [this.leftDelay, this.rightDelay]) {
      d.delayTime.cancelScheduledValues(t);
      d.delayTime.linearRampToValueAtTime(dt, t);
    }
  }

  /** @param {number} f Hz @param {number} [q] */
  filter(f, q) { this._leftFilter.set(f, q); this._rightFilter.set(f, q); }

  /** The share of each echo that crosses to the other side (0..1). @param {number} x @param {number} [tc] s */
  pingpong(x, tc = 0.3) {
    const v = Math.max(0, Math.min(1, x)), t = this.ac.currentTime;
    for (const g of [this._lStraight, this._rStraight]) g.gain.setTargetAtTime(1 - v, t, tc);
    for (const g of [this._lCross, this._rCross]) g.gain.setTargetAtTime(v, t, tc);
  }

  /** The loop's highpass (Hz), gliding there. @param {number} f @param {number} [tc] s */
  highpass(f, tc = 0.2) {
    const t = this.ac.currentTime;
    for (const h of [this._leftHp, this._rightHp]) h.frequency.setTargetAtTime(f, t, tc);
  }

  /** Kept for compatibility: the delay is always fully wet. @param {number} [v] */
  drywet(v) { return v === undefined ? 1 : v; }
}

export class Analyser {
  /** @param {AudioContext} ac @param {number} [smoothing] @param {number} [bins] */
  constructor(ac, smoothing = 0.8, bins = 1024) {
    this.analyser = ac.createAnalyser();
    this.input = this.analyser;
    this.analyser.smoothingTimeConstant = smoothing;
    this.analyser.fftSize = bins * 2;
    this.freqDomain = new Uint8Array(this.analyser.frequencyBinCount);
  }

  get bins() { return this.analyser.fftSize / 2; }

  /** The spectrum, one byte (0..255) per bin, as an array. */
  analyze() {
    if (this.freqDomain.length !== this.analyser.frequencyBinCount) this.freqDomain = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(this.freqDomain);
    return Array.from(this.freqDomain);
  }
}

export class SoundOut {
  /** @param {AudioContext} ac */
  constructor(ac) {
    this.ac = ac;
    this.input = ac.createGain();
    this.limiter = ac.createDynamicsCompressor();
    const t = ac.currentTime;
    this.limiter.threshold.setValueAtTime(-3, t);
    this.limiter.ratio.setValueAtTime(20, t);
    this.limiter.knee.setValueAtTime(1, t);
    this.limiter.attack.setValueAtTime(0.003, t);
    this.limiter.release.setValueAtTime(0.25, t);
    this.output = ac.createGain();
    this.tap = ac.createGain(); // what the analyser hears (after the volume, as before)
    this.input.connect(this.limiter);
    this.limiter.connect(this.output);
    this.output.connect(this.tap);
    this.output.connect(ac.destination);
  }

  /**
   * The volume (0..1), reached in `ramp` seconds from `delay` seconds from now.
   * @param {number} v @param {number} [ramp] @param {number} [delay]
   */
  volume(v, ramp = 0, delay = 0) {
    const g = this.output.gain, t = this.ac.currentTime;
    const now = g.value;
    g.cancelScheduledValues(t + delay);
    g.linearRampToValueAtTime(now, t + delay);
    g.linearRampToValueAtTime(v, t + delay + ramp);
  }
}

/**
 * Fetches and decodes an audio file. Resolves with the AudioBuffer, rejects on failure.
 * @param {BaseAudioContext} ac @param {string} url
 */
export async function loadBuffer(ac, url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const bytes = await res.arrayBuffer();
  return await ac.decodeAudioData(bytes);
}
