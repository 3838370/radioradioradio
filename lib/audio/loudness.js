// @ts-check
/**
 * Loudness: the pre-mix's last word on level, on the audio thread (worklets/loudness-processor).
 *   - measures the loudness as the streaming platforms do (LUFS, K-weighted, ~3 s);
 *   - slowly pulls it toward the target (default -14 LUFS), within -12..+6 dB, and only while
 *     something plays: down in ~2 s, up in ~6 s, so the music keeps its own dynamics;
 *   - limits with a 5 ms look-ahead: no peak ever passes the ceiling (default -1 dBFS).
 * Without AudioWorklet (very old browsers) a plain gain stands in: the chain still works and
 * the limiters after it still catch the peaks.
 *
 *   const loud = await Loudness.create(ac);
 *   source.connect(loud.input); loud.output.connect(next);
 *   loud.set({ target: -14, ceiling: -1, agc: true });   loud.meter -> { lufs, agc, gr, peak }
 */
export class Loudness {
  static WORKLET = new URL('./worklets/loudness-processor.js', import.meta.url).href;

  /** @param {AudioContext} ac @param {AudioNode} node */
  constructor(ac, node) {
    this.ac = ac;
    this.node = node;
    this.input = node;
    this.output = node;
    /** the latest reading: lufs (after the gain), agc (dB of automatic gain), gr (dB of limiting), peak (dBFS) */
    this.meter = { lufs: -70, agc: 0, gr: 0, peak: -70 };
    this.worklet = typeof AudioWorkletNode !== 'undefined' && node instanceof AudioWorkletNode;
    if (this.worklet) /** @type {AudioWorkletNode} */ (node).port.onmessage = (e) => { this.meter = e.data; };
  }

  /** Loads the worklet and makes the node (or the plain stand-in). @param {AudioContext} ac */
  static async create(ac) {
    try {
      await ac.audioWorklet.addModule(Loudness.WORKLET);
      const node = new AudioWorkletNode(ac, 'loudness-processor', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      });
      return new Loudness(ac, node);
    } catch (e) {
      console.warn('loudness: no AudioWorklet, the limiters after it do the work', e);
      return new Loudness(ac, ac.createGain());
    }
  }

  /** @param {{ target?: number, ceiling?: number, agc?: boolean }} opts target LUFS, ceiling dBFS */
  set(opts) {
    if (this.worklet) /** @type {AudioWorkletNode} */ (this.node).port.postMessage(opts);
  }
}
