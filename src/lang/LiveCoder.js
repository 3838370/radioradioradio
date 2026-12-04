import { CodeTools } from './CodeTools.js';
import { Iteration } from './Iteration.js';
import { Loop } from './Loop.js';

// LiveCoder: compiles layer code, runs loop iterations ahead of time, hot-swaps and rolls
// back broken code. The code is plain JS evaluated inside `with (env)`, where env is the
// LanguageApi, so names like loop/scale shadow p5's own functions.
export class LiveCoder {
  constructor({ scheduler, audio, emitter, logger }) {
    this.scheduler = scheduler;
    this.audio = audio;
    this.emitter = emitter;
    this.logger = logger;
    this.layers = new Map();
    this.env = null;       // set by attach(api)
    this.cur = null;       // the Iteration currently running
    this.compiling = null; // { defined, fx } while top-level code runs
    this.probing = null;   // Set of sample keys while probing
    this.globalCounters = {};
    this.inProbe = false;
  }

  attach(api) { this.env = api.env; }

  compile(code) { return new Function('__env', 'with (__env) {\n' + code + '\n}'); }

  bar() {
    const b = this.cur ? this.cur.start : this.scheduler.clock.beat;
    return Math.floor(b / 4 + 1e-6);
  }

  counters() { return this.cur ? this.cur.loop.counters : this.globalCounters; }

  // Compiles code for a layer and (re)defines its loops; new loops start at startBeat.
  load(layer, code, startBeat) {
    const defined = {};
    this.compiling = { defined, fx: null, params: null };
    try {
      this.compile(code)(this.env);
    } catch (e) {
      this.compiling = null;
      return { ok: false, error: e.message };
    }
    const { fx, mute, params, grids } = this.compiling;
    this.compiling = null;
    if (!Object.keys(defined).length) return { ok: false, error: 'no loop() defined' };

    const start = startBeat != null ? startBeat : Math.ceil(this.scheduler.clock.beat / 4) * 4;
    layer.define(defined, start);
    layer.params = params || {};
    layer.grids = grids || {}; // its grid()s, read: name -> Grid.parse(...)
    layer.mutes = new Set(mute || []);
    layer.hand = new Set(CodeTools.hitsKeys(code));
    layer.prevGood = layer.code || null;
    layer.code = code;
    this.layers.set(layer.id, layer);
    const bus = this.audio.bus(layer.id) || this.audio.createBus(layer.id);
    if (fx) bus.setFx(fx);
    return { ok: true };
  }

  // Makes the layer's current code take over at `beat` instead of when each loop's
  // iteration ends: drops what's already queued from there on and restarts every loop.
  restartAt(layer, beat) {
    this.scheduler.cancel(layer.id, beat);
    for (const loop of layer.loops.values()) loop.nextBeat = beat;
  }

  remove(layer) {
    layer.stop();
    this.layers.delete(layer.id);
  }

  // Scheduler hook: run every iteration that starts before `to`.
  pump(from, to) {
    for (const layer of this.layers.values()) {
      for (const loop of layer.loops.values()) {
        let guard = 0;
        while (!loop.stopped && loop.nextBeat < to && guard++ < 16) this.iterate(layer, loop);
      }
    }
  }

  iterate(layer, loop) {
    const it = new Iteration(layer, loop, loop.nextBeat);
    this.cur = it;
    let err = null;
    try { loop.fn(loop.i); } catch (e) { err = e; }
    this.cur = null;
    if (err) {
      loop.nextBeat = it.start + 4;
      this.rollback(layer, err);
      return;
    }
    let len = it.cursor;
    if (len <= 0) {
      this.logger.add(`${layer.id}/${loop.name}: o loop não fez sleep`, 'err');
      len = 4;
    }
    loop.i++;
    loop.nextBeat = it.start + len;
    if (layer.noteIteration) layer.noteIteration(loop.name, it.start, len);
    for (const ev of it.events) {
      this.scheduler.at(it.start + ev.offset, ev.fn, layer.id);
      if (ev.meta && layer.record) layer.record(Object.assign({ beat: it.start + ev.offset, loop: loop.name }, ev.meta));
    }
  }

  rollback(layer, err) {
    this.logger.add(`erro em ${layer.id}: ${err.message}, volto ao código anterior`, 'err');
    const good = layer.prevGood;
    if (good && good !== layer.code) {
      this.load(layer, good);
      layer.prevGood = null;
      this.emitter.emit('layer:change', { layer, desc: 'código anterior' });
    } else {
      layer.stop();
    }
  }

  // Schedules fn(time, spb) at the cursor of the running iteration (and flashes the card).
  // meta describes the sound for the sequencer; with meta.silent it is only recorded.
  emit(fn, meta = null) {
    const it = this.cur;
    if (!it || this.probing) return;
    const layerId = it.layer.id;
    if (meta && meta.silent) { it.emit(() => {}, meta); return; }
    it.emit((t, spb) => {
      fn(t, spb);
      this.emitter.emit('sound', { layerId, time: t });
    }, meta);
  }

  // Runs code in isolation without sound: validates it and lists the samples it needs.
  probe(code, iterations = 8) {
    const defined = {};
    const found = new Set();
    const lengths = {}; // loop name -> each iteration's length in beats
    const saved = { compiling: this.compiling, cur: this.cur, probing: this.probing, inProbe: this.inProbe };
    this.inProbe = true; // side effects such as inst() are skipped while probing
    let error = null;
    this.compiling = { defined, fx: null, params: null };
    let params = {}, grids = {};
    try {
      this.compile(code)(this.env);
      if (!Object.keys(defined).length) throw new Error('no loop() defined');
      params = this.compiling.params || {};
      grids = this.compiling.grids || {};
      this.compiling = null;
      this.probing = found;
      const layer = { id: 'probe', vars: new Map(), params };
      for (const [name, fn] of Object.entries(defined)) {
        const loop = new Loop(name, fn, 0);
        for (let k = 0; k < iterations; k++) {
          this.cur = new Iteration(layer, loop, k * 4);
          fn(k);
          if (this.cur.cursor <= 0) throw new Error(`loop '${name}' did not sleep`);
          (lengths[name] = lengths[name] || []).push(this.cur.cursor);
        }
      }
    } catch (e) {
      error = e.message;
    }
    Object.assign(this, saved);
    return { ok: !error, error, samples: [...found].map((k) => JSON.parse(k)), lengths, params, grids };
  }

  // Runs code ahead without sound and returns what it would play from `start` for `beats`
  // beats, in time order: [{ beat, loop, kind, key, name, n, notes, amp, dur, rate, opts }].
  // A pattern's code is only ever heard through the grid made from this (GridMaker).
  // null when the code doesn't run.
  capture(code, start = 0, beats = 16) {
    const defined = {};
    const saved = { compiling: this.compiling, cur: this.cur, probing: this.probing, inProbe: this.inProbe };
    this.inProbe = true; // side effects such as inst() are skipped
    this.compiling = { defined, fx: null, params: null };
    const out = [];
    let ok = true;
    try {
      this.compile(code)(this.env);
      if (!Object.keys(defined).length) throw new Error('no loop() defined');
      const params = this.compiling.params || {};
      const mutes = new Set(this.compiling.mute || []);
      this.compiling = null;
      this.probing = null;
      const layer = { id: 'capture', vars: new Map(), params, mutes };
      for (const [name, fn] of Object.entries(defined)) {
        const loop = new Loop(name, fn, start);
        let at = start;
        for (let k = 0; at < start + beats - 1e-9 && k < 1024; k++) {
          this.cur = new Iteration(layer, loop, at);
          fn(k);
          if (this.cur.cursor <= 0) throw new Error(`loop '${name}' did not sleep`);
          for (const ev of this.cur.events) if (ev.meta) out.push(Object.assign({ beat: at + ev.offset, loop: name }, ev.meta));
          at += this.cur.cursor;
        }
      }
    } catch (e) {
      ok = false;
    }
    Object.assign(this, saved);
    return ok ? out.filter((e) => e.beat < start + beats - 1e-9).sort((a, b) => a.beat - b.beat) : null;
  }

  noteSample(name, n) {
    if (this.probing) this.probing.add(JSON.stringify([name, n || 0]));
  }
};
