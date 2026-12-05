import { Iteration } from './Iteration.js';
import { Loop } from './Loop.js';

// LiveCoder: compiles layer code (its grid()s and their setup, see LanguageApi), runs each
// grid's turns ahead of time, hot-swaps and rolls back broken code. The code is plain JS
// evaluated inside `with (env)`, where env is the LanguageApi.
export class LiveCoder {
  static NO_GRID = 'sem grid(): uma camada é uma grelha';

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
    this.inProbe = false;
  }

  attach(api) { this.env = api.env; }

  compile(code) { return new Function('__env', 'with (__env) {\n' + code + '\n}'); }

  bar() {
    const b = this.cur ? this.cur.start : this.scheduler.clock.beat;
    return Math.floor(b / 4 + 1e-6);
  }

  // Compiles code for a layer and (re)defines its grids' loops; new ones start at startBeat.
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
    if (!Object.keys(defined).length) return { ok: false, error: LiveCoder.NO_GRID };

    const start = startBeat != null ? startBeat : Math.ceil(this.scheduler.clock.beat / 4) * 4;
    const playing = [...layer.loops.keys()].filter((name) => name in defined);
    layer.define(defined, start);
    layer.params = params || {};
    layer.grids = grids || {}; // its grid()s, read: name -> Grid.parse(...)
    layer.mutes = new Set(mute || []);
    layer.prevGood = layer.code || null;
    layer.code = code;
    this.layers.set(layer.id, layer);
    const bus = this.audio.bus(layer.id) || this.audio.createBus(layer.id);
    if (fx) bus.setFx(fx);
    // the grids that were already playing hear the new code from their next step (what the
    // GRELHA shows is what plays), not from their next turn (up to 4 bars later)
    this.retake(layer, playing);
    return { ok: true };
  }

  // The new code takes over at each grid's next step: the notes queued from there are
  // dropped, the cursors go back to where they are at that step (the turn's snapshot), and
  // the loop walks again from there with the new grid.
  retake(layer, names) {
    const now = this.scheduler.clock.beat;
    for (const name of names) {
      const loop = layer.loops.get(name);
      const st = layer.vars && layer.vars.get('grid:' + name);
      const t = st && st.trace && st.trace[st.trace.length - 1];
      if (!loop || loop.stopped || !t || loop.nextBeat <= now) continue;
      const k = Math.max(0, Math.ceil((now - t.start) / t.passo - 1e-6));
      if (k >= t.path.length) continue;
      const at = t.start + k * t.passo;
      if (t.snap) st.cursors = t.snap[k].map((c) => ({ x: c.x, y: c.y, dir: c.dir }));
      st.step = t.step0 + k;
      st.curves = null; // an effects grid sends its values again
      if (k === 0) st.trace.pop(); else { t.path.length = k; t.snap && (t.snap.length = k); }
      this.scheduler.cancel(layer.id, at, name);
      layer.played = layer.played.filter((e) => e.loop !== name || e.beat < at);
      const its = layer.iterations.get(name);
      const last = its && its[its.length - 1];
      if (last && last.start < at) last.len = at - last.start; else if (last) its.pop();
      loop.nextBeat = at;
    }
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
      this.logger.add(`${layer.id}/${loop.name}: a grelha não andou`, 'err');
      len = 4;
    }
    loop.i++;
    loop.nextBeat = it.start + len;
    if (layer.noteIteration) layer.noteIteration(loop.name, it.start, len);
    for (const ev of it.events) {
      this.scheduler.at(it.start + ev.offset, ev.fn, layer.id, loop.name);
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

  // Runs code in isolation without sound: validates it, reads its grids and params and lists
  // the samples it needs.
  probe(code, iterations = 8) {
    const defined = {};
    const found = new Set();
    const saved = { compiling: this.compiling, cur: this.cur, probing: this.probing, inProbe: this.inProbe };
    this.inProbe = true; // side effects such as inst() are skipped while probing
    let error = null;
    this.compiling = { defined, fx: null, params: null };
    let params = {}, grids = {};
    try {
      this.compile(code)(this.env);
      if (!Object.keys(defined).length) throw new Error(LiveCoder.NO_GRID);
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
        }
      }
    } catch (e) {
      error = e.message;
    }
    Object.assign(this, saved);
    return { ok: !error, error, samples: [...found].map((k) => JSON.parse(k)), params, grids };
  }

  noteSample(name, n) {
    if (this.probing) this.probing.add(JSON.stringify([name, n || 0]));
  }
};
