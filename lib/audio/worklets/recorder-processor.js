// recorder-processor: copies what comes in (stereo) to the main thread, in blocks of about
// half a second, while it is on. Messages in: { on: true | false }. Out: { l, r } (Float32Array).
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.size = 16384;
    this.reset();
    this.port.onmessage = (e) => {
      if (e.data.on != null) {
        if (!e.data.on) this.flush();
        this.on = e.data.on;
      }
    };
  }

  reset() {
    this.l = new Float32Array(this.size);
    this.r = new Float32Array(this.size);
    this.n = 0;
  }

  flush() {
    if (!this.n) return;
    this.port.postMessage({ l: this.l.slice(0, this.n), r: this.r.slice(0, this.n) });
    this.reset();
  }

  process(inputs) {
    const input = inputs[0];
    if (!this.on || !input || !input.length) return true;
    const a = input[0], b = input[1] || input[0];
    for (let k = 0; k < a.length; k++) {
      this.l[this.n] = a[k];
      this.r[this.n] = b[k];
      if (++this.n === this.size) this.flush();
    }
    return true;
  }
}

registerProcessor('recorder-processor', RecorderProcessor);
