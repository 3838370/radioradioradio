// @ts-check
/**
 * Ticker: calls `fn` every `ms` milliseconds from a timer that runs in a Worker, so it keeps
 * its pace when the page is busy drawing or the tab is in the background (browsers slow the
 * page's own timers down to once a second there; a worker's timer is left alone).
 * Falls back to setInterval where workers can't be made.
 *
 *   const t = new Ticker(() => scheduler.tick(), 25); t.start(); ... t.stop();
 */
export class Ticker {
  /** @param {() => void} fn @param {number} ms */
  constructor(fn, ms) {
    this.fn = fn;
    this.ms = ms;
    /** @type {Worker | null} */
    this.worker = null;
    /** @type {any} */
    this.interval = null;
  }

  start() {
    this.stop();
    try {
      const src = 'let id = null; onmessage = (e) => { clearInterval(id); if (e.data > 0) id = setInterval(() => postMessage(0), e.data); };';
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);
      this.worker.onmessage = () => this.fn();
      this.worker.postMessage(this.ms);
    } catch (e) {
      this.worker = null;
      this.interval = setInterval(this.fn, this.ms);
    }
  }

  stop() {
    if (this.worker) { this.worker.postMessage(0); this.worker.terminate(); this.worker = null; }
    if (this.interval) { clearInterval(this.interval); this.interval = null; }
  }
}
