import { CodeTools } from './CodeTools.js';
import { Iteration } from './Iteration.js';
import { Loop } from './Loop.js';
import * as Score from '../../lib/grid/score.js';
import * as Board from '../../lib/grid/board.js';

// LiveCoder: compiles layer code, runs it, hot-swaps and rolls back broken code. The code is
// plain JS evaluated inside `with (env)`, where env is the LanguageApi.
//
// The grid is the maestro (PLANO-v5 §2). A layer's code doesn't make sound as it runs: it is
// run ahead of time once (capture), writing calls, and those calls are laid out as the
// layer's grid (lib/grid/score.js: tracks, steps, variants, form). That grid goes on a board
// (lib/grid/board.js: 4×4 cells a bar, a cursor that walks it, signs that turn it, a
// sequence of pages), and only the board plays, a bar at a time (playBar). Nothing runs the
// code until it changes: an edit, new params from the composer, a new chord progression.
// The board's signs, pages and sequence keep changing meanwhile (App.mutateBoard) and stay
// when the grid is made again on new chords; only new code (not just new params) gives a
// fresh board, which plays exactly the code. Layers made only of grid() (the Befunge-like
// grids, maestro and effects grids) are grids already and play as they are (iterate).
//
// scoreOpts (set by the App): enabled() (the "a grelha toca" parameter), bars (how far the
// code is run ahead), maxBars, and kindOf / pitchOf / labelOf for the grid's tracks and cells.
export class LiveCoder {
  constructor({ scheduler, audio, emitter, logger }) {
    this.scheduler = scheduler;
    this.audio = audio;
    this.emitter = emitter;
    this.logger = logger;
    this.layers = new Map();
    this.env = null;       // set by attach(api)
    this.api = null;
    this.cur = null;       // the Iteration currently running
    this.compiling = null; // { defined, fx } while top-level code runs
    this.probing = null;   // Set of sample keys while probing
    this.globalCounters = {};
    this.inProbe = false;
    this.scoreOpts = { enabled: () => true, bars: 32, maxBars: 128 };
    this.captureMs = 0;    // how long the last capture took (for the HUD and the tests)
  }

  attach(api) { this.env = api.env; this.api = api; }

  compile(code) { return new Function('__env', 'with (__env) {\n' + code + '\n}'); }

  bar() {
    const b = this.cur ? this.cur.start : this.scheduler.clock.beat;
    return Math.floor(b / 4 + 1e-6);
  }

  counters() { return this.cur ? this.cur.loop.counters : this.globalCounters; }

  // Whether a layer plays from a captured grid: everything but layers made only of grid().
  scoreFor(layer) {
    if (!this.scoreOpts.enabled()) return false;
    const names = [...layer.loops.keys()];
    return !(names.length && names.every((n) => layer.grids && layer.grids[n]));
  }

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
    // new music (not only new params or instruments): the board starts again from the code
    if (layer.code && LiveCoder.music(layer.code) !== LiveCoder.music(code)) layer.boardReset = true;
    layer.prevGood = layer.code || null;
    layer.code = code;
    this.layers.set(layer.id, layer);
    const bus = this.audio.bus(layer.id) || this.audio.createBus(layer.id);
    if (fx) bus.setFx(fx);
    const scored = this.scoreFor(layer);
    if (scored && !layer.scored) this.toScore(layer, start);
    else if (!scored && layer.scored) this.toLive(layer);
    // the new code is heard from the grid's next bar: it is run ahead again then
    if (scored) layer.scoreDirty = Object.assign({ restart: false }, layer.scoreDirty);
    return { ok: true };
  }

  // A layer's code without its params({...}) and inst(...) lines: what it plays, not with what.
  static music(code) {
    return String(code).split('\n').filter((l) => !CodeTools.isInstLine(l) && !/^\s*params\(/.test(l)).join('\n').trim();
  }

  // A layer starts playing from a grid at the bar `beat` (what its loops already queued
  // from there on is dropped: the grid plays it).
  toScore(layer, beat) {
    const at = Math.ceil(beat / 4 - 1e-9) * 4;
    if (layer.scored == null) layer.play = { next: at }; // a new layer: its first bar
    else { if (this.scheduler.cancel) this.scheduler.cancel(layer.id, at); layer.play = { next: at }; }
    layer.scored = true;
    layer.scoreDirty = { restart: true };
  }

  // A layer goes back to running its code as it plays (the "a grelha toca" parameter off).
  toLive(layer) {
    const at = layer.play ? layer.play.next : Math.ceil(this.scheduler.clock.beat / 4) * 4;
    for (const loop of layer.loops.values()) loop.nextBeat = at;
    layer.scored = false;
    layer.score = null;
    layer.board = null;
    layer.scoreDirty = null;
  }

  // The "a grelha toca" parameter changed: every layer follows it from its next bar.
  setScoreMode() {
    for (const layer of this.layers.values()) {
      const scored = this.scoreFor(layer);
      // (from the next bar: what the code had queued from there on is dropped)
      if (scored && !layer.scored) this.toScore(layer, Math.ceil(this.scheduler.clock.beat / 4 + 1e-9) * 4);
      else if (!scored && layer.scored) this.toLive(layer);
    }
  }

  // The grids are made again from the code at their next bar (a new chord progression, a
  // new section for code that reads ENERGY or SECTION). filter(layer) picks the layers.
  invalidate(filter = () => true) {
    for (const layer of this.layers.values()) if (layer.scored && filter(layer)) layer.scoreDirty = Object.assign({ restart: false }, layer.scoreDirty);
  }

  // Makes the layer's current code take over at `beat` instead of when each loop's
  // iteration ends: drops what's already queued from there on and restarts every loop.
  restartAt(layer, beat) {
    if (layer.scored && layer.play && layer.play.queued != null && layer.play.queued >= beat - 1e-9) this.unqueue(layer, layer.play.queued);
    this.scheduler.cancel(layer.id, beat);
    for (const loop of layer.loops.values()) loop.nextBeat = beat;
    if (layer.scored) {
      layer.play = { next: beat };
      layer.scoreDirty = { restart: true };
    }
  }

  remove(layer) {
    layer.stop();
    this.layers.delete(layer.id);
  }

  // Scheduler hook: queue every bar (grids) or loop turn (code) that starts before `to`.
  pump(from, to) {
    for (const layer of this.layers.values()) {
      if (layer.scored) { this.pumpScore(layer, to); continue; }
      for (const loop of layer.loops.values()) {
        let guard = 0;
        while (!loop.stopped && loop.nextBeat < to && guard++ < 16) this.iterate(layer, loop);
      }
    }
  }

  // A grid is queued a bar ahead (so the sequencer shows whole cycles, as when the code ran
  // a turn at a time). When the code changes, the bar queued ahead is taken back if it
  // hasn't started, so an edit is still heard from the next bar.
  static LOOKAHEAD = 4;

  pumpScore(layer, to) {
    const P = layer.play;
    if (layer.scoreDirty && P.queued != null && P.queued > this.scheduler.clock.beat + 1e-6) this.unqueue(layer, P.queued);
    let guard = 0;
    while (P.next < to + LiveCoder.LOOKAHEAD && guard++ < 8) {
      if (layer.scoreDirty || !layer.score) {
        if (!this.rescore(layer, P.next)) return;
        if (!layer.scored) return; // rolled back to code that isn't scored
      }
      this.playBar(layer, P.next);
      P.queued = P.next;
      P.next += 4;
    }
  }

  // Takes back the bar queued from `beat`: its sounds, what the sequencer saw, its turns.
  unqueue(layer, beat) {
    if (this.scheduler.cancel) this.scheduler.cancel(layer.id, beat);
    layer.played = layer.played.filter((e) => e.beat < beat - 1e-9);
    for (const [k, list] of layer.iterations) layer.iterations.set(k, list.filter((x) => x.start < beat - 1e-9));
    if (layer.phaseBefore) layer.phase = layer.phaseBefore;
    layer.play.next = beat;
    layer.play.queued = null;
  }

  // ───── the grid: capture (code → calls → grid) and the bar player ─────

  // Runs the layer's code ahead from the bar `from` and makes its grid. A loop that was in
  // the middle of a turn at `from` runs that turn again with the new code (only what falls
  // from `from` on is kept), so a long pad isn't cut or doubled. The run goes on, 4 bars at
  // a time, until every loop is back in the phase it started in (so the grid loops without
  // a seam), at most maxBars. false if the code failed (it is rolled back).
  rescore(layer, from) {
    const t0 = performance.now();
    const restart = !!(layer.scoreDirty && layer.scoreDirty.restart);
    layer.scoreDirty = null;
    const phase = layer.phase || new Map();
    for (const loop of layer.loops.values()) {
      const ph = !restart && phase.get(loop.name);
      if (ph && ph.start < from - 1e-9 && ph.start + ph.len > from + 1e-9) { loop.nextBeat = ph.start; loop.i = ph.i; }
      else loop.nextBeat = from;
    }
    const records = [], iters = [], first = new Map();
    const opts = this.scoreOpts;
    let bars = Math.max(4, opts.bars || 32);
    const run = (end) => {
      for (const loop of layer.loops.values()) {
        let guard = 0;
        while (!loop.stopped && loop.nextBeat < end - 1e-9 && guard++ < 4096) {
          const it = this.captureTurn(layer, loop);
          if (!first.has(loop.name)) first.set(loop.name, it.start);
          iters.push({ loop: loop.name, start: it.start, len: it.len, i: it.i });
          for (const ev of it.events) {
            const beat = it.start + ev.offset;
            records.push({ beat, loop: loop.name, meta: ev.meta, call: ev.call });
          }
        }
      }
    };
    const inPhase = (end) => [...layer.loops.values()].every((l) => l.stopped || !first.has(l.name) || Math.abs((l.nextBeat - end) - (first.get(l.name) - from)) < 1e-6);
    try {
      run(from + bars * 4);
      while (bars < (opts.maxBars || 128) && !inPhase(from + bars * 4)) { bars += 4; run(from + bars * 4); }
    } catch (e) {
      this.cur = null;
      this.rollback(layer, e);
      return false;
    }
    const end = from + bars * 4;
    const kept = records.filter((r) => r.beat >= from - 1e-9 && r.beat < end - 1e-9);
    layer.score = Score.build(kept, iters.filter((i) => i.start < end - 1e-9), {
      start: from, bars, seed: (layer.serialSeed = (layer.serialSeed || 0) + 1),
      kindOf: opts.kindOf, pitchOf: opts.pitchOf, labelOf: opts.labelOf,
    });
    // the board: a fresh one (it plays exactly the code), or the one that has grown, kept on
    // the new grid (new chords, a new section) as long as its size still fits
    const old = layer.board;
    const fresh = Board.make(layer.score);
    if (!old || layer.boardReset || Board.untouched(old) || old.n !== fresh.n) layer.board = fresh;
    else { old.names = fresh.names; old.trace = old.trace || []; }
    layer.boardReset = false;
    this.captureMs = performance.now() - t0;
    if (opts.onScore) opts.onScore(layer);
    return true;
  }

  // One turn of a loop, run without sound: its calls, where it starts, how long it is.
  captureTurn(layer, loop) {
    const it = new Iteration(layer, loop, loop.nextBeat);
    this.cur = it;
    try { loop.fn(loop.i); } finally { this.cur = null; }
    let len = it.cursor;
    if (len <= 0) {
      this.logger.add(`${layer.id}/${loop.name}: o loop não fez sleep`, 'err');
      len = 4;
    }
    const i = loop.i++;
    loop.nextBeat = it.start + len;
    return { start: it.start, len, i, events: it.events };
  }

  // Queues the bar that starts at `beat` from the layer's board: what the cursor reads, cell
  // by cell (each hit's variables drawn), each loop turn of the bar's page (for the
  // sequencer's window), and during a morph the old board's hits in the places not changed yet.
  playBar(layer, beat) {
    const s = layer.score;
    if (!s) return;
    if (!layer.board) layer.board = Board.make(s);
    const ev = Board.events(layer.board, s, beat);
    const bar = layer.board.trace;
    bar.push({ start: beat, path: ev.path, idx: ev.idx, pass: ev.pass, label: ev.entry.label });
    if (bar.length > 4) bar.shift();
    if (!layer.phase) layer.phase = new Map();
    layer.phaseBefore = new Map(layer.phase);
    for (const it of s.byBar[ev.src] || []) {
      const start = beat + it.at - ev.src * 4;
      if (layer.noteIteration) layer.noteIteration(it.loop, start, it.len);
      layer.phase.set(it.loop, { start, len: it.len, i: it.i });
    }
    const m = layer.morph && beat < layer.morph.end ? layer.morph : null;
    if (layer.morph && !m) layer.morph = null;
    const k = m ? Math.round((beat - m.start) / 4) : 0;
    const kept = (at) => !m || Score.morphed(Score.weight(at), k, m.bars);
    const out = ev.out.filter(([at]) => kept(at)); // [at, hit], in time order
    if (m) {
      const old = Board.events(m.board || Board.make(m.score), m.score, beat).out.filter(([at]) => !kept(at));
      out.push(...old);
      out.sort((a, b) => a[0] - b[0]);
    }
    for (const [at, h] of out) this.schedule(layer, beat + at, h);
  }

  // One hit: recorded for the sequencer, queued to sound (unless silenced) and to flash.
  schedule(layer, beat, h) {
    if (h.meta && layer.record) layer.record(Object.assign({ beat, loop: h.loop }, h.meta));
    if (!h.call || (h.meta && h.meta.silent)) return;
    const id = layer.id, call = h.call, api = this.api, emitter = this.emitter;
    this.scheduler.at(beat, (t, spb) => {
      api.perform(id, call, t, spb);
      emitter.emit('sound', { layerId: id, time: t });
    }, id);
  }

  // A layer of grid() only: one turn of a loop, played as it runs.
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
    for (const ev of it.events) this.schedule(layer, it.start + ev.offset, { loop: loop.name, meta: ev.meta, call: ev.call });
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
      layer.score = null;
      layer.scoreDirty = null;
    }
  }

  // Writes a call (see LanguageApi.perform) at the cursor of the running iteration.
  // meta describes the sound for the sequencer; with meta.silent it is only recorded.
  emit(call, meta = null) {
    const it = this.cur;
    if (!it || this.probing) return;
    it.emit(call, meta);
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

  noteSample(name, n) {
    if (this.probing) this.probing.add(JSON.stringify([name, n || 0]));
  }
};
