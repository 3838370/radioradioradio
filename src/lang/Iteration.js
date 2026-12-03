// Iteration: one run of a loop body in virtual time. sleep() moves the cursor; the calls the
// body writes (s(), synth()...: see LanguageApi.perform) are collected at the cursor.
export class Iteration {
  constructor(layer, loop, start) {
    this.layer = layer;
    this.loop = loop;
    this.start = start;
    this.cursor = 0;
    this.events = []; // { offset, call, meta }
  }

  sleep(beats) { this.cursor += Math.max(0, +beats || 0); }

  // call: what to play (plain data); meta describes the sound ({ key, kind, ... }) for the
  // sequencer view.
  emit(call, meta = null) { this.events.push({ offset: this.cursor, call, meta }); }
};
