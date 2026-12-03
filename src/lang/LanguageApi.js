import { MathUtil } from '../core/MathUtil.js';
import { Rng } from '../core/Rng.js';
import { Grid } from './Grid.js';
import { Ring } from './Ring.js';
import { Theory } from './Theory.js';
import { BeatGen } from '../music/BeatGen.js';
import { Families } from '../music/Families.js';
import { BassGen } from '../music/Generators.js';
import { ChordGen } from '../music/Generators.js';
import { CollageGen } from '../music/Generators.js';
import { DroneGen } from '../music/Generators.js';
import { MotifGen } from '../music/Generators.js';
import { CellsGen } from '../music/Melodies.js';
import { DriftGen } from '../music/Melodies.js';
import { OstinatoGen } from '../music/Melodies.js';
import { ProbabilityGen } from '../music/Melodies.js';
import { MelodyGen } from '../music/MelodyGen.js';
import { Phrase } from '../music/Phrase.js';

// LanguageApi: everything pattern code can see.
//
//   loop(name, (i) => {...})  sleep(beats)
//   s(folder, { n, amp, rate, pan, cut, begin, attack, release })          times in beats
//   synth(preset, note | [notes], { dur, amp, cutoff, res, attack, release, pan })
//   fx({ lpf, res, rev, delay, amp, wobble, crush })
//   mute('folder:n', 'synth')  hits('folder:n' | 'synth', 'x...x...', opts)   (the sequencer's)
//   ring tick look spread rrand rrand_i choose one_in dice
//   note pitch key_rate chord scale harm degree modal
//   vary(name, options, bars)  walk(name, lo, hi, speed)  phrase(name, opts)  pad(id, beats)
//   beat(name, { style, density })  swing(step, k, amount)
//   chords(name, opts)  bassline(name, opts)  collage(name, opts)  drone(name, opts)  motif(name, opts)  tape(name)
//   melody(name, { style: 'ostinato' | 'drift' | 'probability' | 'cells', octave, beats })
//   grid(name, ['@>K . h .', ...], { k: 'bombo_808bd_05', h: ... }, { passo, ciclo, tom, ... })
//   KEY ROOT QUAL MODE ENERGY BAR BPM
//
// vary / walk / phrase keep their state per layer, so code can stay short and still never
// play the same bar twice in a row.
export class LanguageApi {
  constructor({ coder, audio, harmony, clock, energy, section = null, genres = null, fx = null, instruments = null, settings = null, rng = new Rng(), onSetup = null, arc = null }) {
    this.arc = arc;         // the Arc, for maestro grids (sections)
    this.onSetup = onSetup; // setup({ bpm, key, mode, progression, chordBars }): the App applies it
    this.settings = settings; // the feel parameters (humanTime, humanVel)
    this.genres = genres;   // () => the genre weights, for collage()'s default pool
    this.instruments = instruments; // InstrumentLibrary, for inst()
    this.coder = coder;
    this.audio = audio;
    this.harmony = harmony;
    this.clock = clock;
    this.energy = energy; // () => 0..1
    this.section = section; // () => the arc section name, for SECTION
    this.fx = fx;         // FxRack, for pad()
    this.rng = rng;
    this.melody = new MelodyGen(rng);
    this.globalVars = new Map();
    this.env = this.buildEnv();
  }

  // A feel parameter from Settings (1 without settings, as in the tests).
  param(id) { return this.settings ? this.settings.get(id) : 1; }

  // A melody note's velocity with its variation scaled by humanVel (around 0.8).
  human(vel) { return MathUtil.clamp(0.8 + (vel - 0.8) * this.param('humanVel'), 0.1, 1.1); }

  // Per-layer variable store (layers keep it across iterations and hot-swaps).
  vars() {
    const layer = this.coder.cur && this.coder.cur.layer;
    if (!layer) return this.globalVars;
    return layer.vars || (layer.vars = new Map());
  }

  // A generator kept in the layer's store under `key`, made again when `fits` says the
  // stored one no longer matches the options.
  generator(key, fits, make) {
    const store = this.vars();
    let g = store.get(key);
    if (!g || !fits(g)) { g = make(); store.set(key, g); }
    return g;
  }

  // Hits at beat positions -> events in order with `dur` (beats to the next one), starting
  // with a rest if the first hit isn't on the downbeat. `len` defaults to the gap.
  timeline(hits, beats, rest) {
    const out = [];
    const sorted = hits.filter((h) => h.at < beats).sort((a, b) => a.at - b.at);
    let pos = 0;
    sorted.forEach((h, k) => {
      if (h.at > pos + 1e-9) out.push(Object.assign({}, rest, { dur: h.at - pos }));
      const end = k + 1 < sorted.length ? sorted[k + 1].at : beats;
      const e = Object.assign({}, h, { dur: end - h.at });
      delete e.at;
      if (e.len == null) e.len = e.dur;
      out.push(e);
      pos = end;
    });
    if (!sorted.length) out.push(Object.assign({}, rest, { dur: beats }));
    return out.filter((e) => e.dur > 1e-9);
  }

  // Whether a sound stays quiet: 'mute' (the mute line), 'hand' (it has hits() rows and
  // this isn't one of them), or false.
  silenced(layer, key) {
    if (layer.mutes && layer.mutes.has(key)) return 'mute';
    if (!this.inHits && layer.hand && layer.hand.has(key)) return 'hand';
    return false;
  }

  // Events [{ note, dur, vel }] for one chunk of a named, evolving melody.
  phrase(name, { beats = 4, density = 0.5, octave = 2, rest = 0.15, evolve = 2 } = {}) {
    const store = this.vars();
    const key = 'phrase:' + name;
    let ph = store.get(key);
    if (!ph || ph.opts.beats !== beats) {
      ph = new Phrase(this.melody, { beats, density, rest, evolve });
      store.set(key, ph);
    }
    ph.opts.density = density;
    const motif = ph.next();
    const bar = this.coder.bar();
    const rng = this.rng;
    let pos = 0;
    // Each event: note (midi or null), dur, vel, nudge (a little late, more at the ends of
    // the phrase: rubato), grace (a neighbour note to flick into first, or null) and
    // last (the phrase's final note, for longer releases).
    return motif.notes.map((n, k, all) => {
      const strong = pos % 1 === 0 && n.dur >= 1;
      const step = strong ? this.harmony.snapToChord(n.step, bar + Math.floor(pos / 4)) : n.step;
      const edge = k === 0 || k === all.length - 1 ? 2 : 1;
      pos += n.dur;
      const note = n.rest ? null : this.harmony.degree(step, octave);
      return {
        note,
        dur: n.dur,
        vel: MathUtil.clamp(n.vel * (0.99 + (rng.float(0.9, 1.08) - 0.99) * this.param('humanVel')), 0.2, 1.1),
        nudge: rng.float(0, 0.03) * edge * this.param('humanTime'),
        grace: note != null && n.grace ? this.harmony.degree(step + n.grace, octave) : null,
        last: k === all.length - 1,
      };
    });
  }

  // ───── grid() ─────

  // A drum or percussion sound (it plays at its own pitch, degrees don't move it).
  isDrum(name) {
    const m = this.instruments && this.instruments.info(name);
    return !!m && (m.role === 'bateria' || m.role === 'percussao' || !!m.replaces);
  }

  // The scale step a grid degree (1-7) plays at `bar`: from the chord's root, or from the
  // key's tonic with graus: 'tom'; on strong beats near a chord tone with fixo: true.
  gridStep(g, degree, bar, beatInBar) {
    const o = g.opts;
    let step = (o.graus === 'tom' ? 0 : this.harmony.degreeAt(bar)) + degree - 1;
    if (o.fixo && Math.abs(beatInBar - Math.round(beatInBar)) < 1e-6) step = this.harmony.snapToChord(step, bar);
    return step;
  }

  // One turn of a grid's loop: walks its cursors through `ciclo` steps (from where they
  // stopped last time, kept in the layer's store) and plays what they land on through
  // synth(), so the sequencer, the card's lights, mute() and solo see it as any other sound.
  playGrid(g) {
    const it = this.coder.cur;
    if (!it) return;
    const o = g.opts;
    const len = o.ciclo * o.passo;
    const store = this.vars();
    const key = 'grid:' + g.name;
    const state = Grid.keep(g, store.get(key));
    store.set(key, state);
    if (o.tipo === 'maestro') return this.playMaestro(g, state, it, len);
    if (o.tipo === 'efeitos') return this.playEffects(g, state, it, len);
    const step0 = state.step;
    const { hits, path } = Grid.walk(g, state, o.ciclo);
    // where the cursors were, step by step, for the GRELHA view (a few turns back)
    state.trace.push({ start: it.start + it.cursor, passo: o.passo, step0, path });
    if (state.trace.length > 4) state.trace.shift();
    const base = it.cursor;
    try {
      for (const h of hits) {
        const at = base + h.k * o.passo;
        const beat = it.start + at;
        const bar = Math.floor(beat / 4 + 1e-6);
        for (const hit of h.cell.hits) {
          const snd = g.sounds[hit.letter || o.tom];
          if (!snd) continue;
          const acc = hit.accent ? 1.3 : 1;
          let notes, opts;
          if (snd.s) {
            // a sample, played as the pattern played it (its n, level, rate)
            const n = h.cell.ratchet;
            for (let r = 0; r < n; r++) {
              it.cursor = at + (r * o.passo) / n;
              this.env.s(snd.s, { n: snd.n || 0, amp: (snd.amp != null ? snd.amp : 0.8) * o.vol * acc, rate: snd.rate });
            }
            continue;
          }
          if (snd.seq || snd.amp != null || snd.dur != null || snd.oitava != null || snd.opts) {
            // a sound with the way it was played (a grid made from a layer): its notes in
            // order (seq: degree over the chord, octave, level), its level, length, options
            const drum = this.isDrum(snd.som);
            let amp = snd.amp != null ? snd.amp : drum ? 0.4 : 0.3;
            let noteLen = snd.dur; // each note's own length when the sequence has it
            if (drum) notes = [60];
            else {
              let step, octave;
              if (snd.seq && snd.seq.length && hit.degree == null) {
                const at2 = state.seqAt || (state.seqAt = {});
                const k = at2[hit.letter] = ((at2[hit.letter] == null ? -1 : at2[hit.letter]) + 1) % snd.seq.length;
                const [d, oc, a, len] = snd.seq[k];
                step = this.harmony.degreeAt(bar) + d;
                octave = oc + hit.octave;
                if (a != null) amp = a;
                if (len != null) noteLen = len;
              } else {
                step = this.gridStep(g, hit.degree || 1, bar, beat - bar * 4);
                octave = (snd.oitava != null ? snd.oitava : o.oitava) + hit.octave;
              }
              notes = [this.harmony.degree(step, octave)];
              const size = snd.acorde || (o.acorde >= 4 ? 4 : o.acorde ? 3 : 1);
              for (let k = 1; k < size; k++) notes.push(this.harmony.degree(step + 2 * k, octave));
            }
            opts = Object.assign({}, snd.opts || {}, { amp: amp * o.vol * acc });
            // the length it had (none given: the instrument's own), longer when held (~)
            if (!drum && (noteLen != null || h.hold)) opts.dur = (noteLen != null ? noteLen : o.passo) + h.hold * o.passo;
          } else if (this.isDrum(snd.som)) {
            notes = [60];
            opts = { amp: 0.4 * o.vol * snd.vol * acc };
          } else {
            // a letter alone (A, C) walks an arpeggio of the chord: root, 3rd, 5th, octave
            const arp = hit.degree == null && !o.acorde ? [0, 2, 4, 7][(state.arp = (state.arp || 0) + 1) % 4] : 0;
            const step = this.gridStep(g, hit.degree || 1, bar, beat - bar * 4) + arp;
            const octave = o.oitava + hit.octave;
            const size = o.acorde >= 4 ? 4 : o.acorde ? 3 : 1;
            notes = [];
            for (let k = 0; k < size; k++) notes.push(this.harmony.degree(step + 2 * k, octave));
            opts = { amp: 0.3 * o.vol * snd.vol * acc, dur: (o.dur + h.hold) * o.passo };
          }
          const n = h.cell.ratchet;
          for (let r = 0; r < n; r++) {
            it.cursor = at + (r * o.passo) / n;
            this.env.synth(snd.som, notes, n > 1 && opts.dur ? Object.assign({}, opts, { dur: opts.dur / n }) : opts);
          }
        }
      }
    } finally {
      it.cursor = base;
    }
    it.sleep(len);
  }

  // A maestro grid's turn: one column per step (a bar by default). Row 1 sets the chord (a
  // degree 1-7; '.' keeps the last), row 2 the arc's section (letters, Grid.SECTIONS). Each
  // column is set for its own bar and again a bar ahead, so every other layer's turn for
  // that bar already finds it (turns of the same bar run in any order).
  playMaestro(g, state, it, len) {
    const o = g.opts;
    const path = [];
    const live = !this.coder.inProbe; // a probe (code checked without sound) conducts nothing
    const set = (col, bar) => {
      const chord = g.rows[0][col].raw;
      if (/^[1-7]$/.test(chord)) state.chord = +chord - 1;
      if (live && state.chord != null) this.harmony.conduct(bar, state.chord);
      const sec = g.rows[1] && Grid.SECTIONS[g.rows[1][col].raw];
      if (live && sec && this.arc) this.arc.conduct(bar, sec);
    };
    for (let k = 0; k < o.ciclo; k++) {
      const col = state.step % g.w;
      const beat = it.start + it.cursor + k * o.passo;
      const bar = Math.floor(beat / 4 + 1e-6);
      set(col, bar);
      // a bar ahead: the next column when a step is a bar or more, else this one again
      const next = o.passo >= 4 ? (col + 1) % g.w : col;
      set(next, Math.floor((beat + Math.max(4, o.passo)) / 4 + 1e-6));
      path.push(g.rows.map((_, y) => [col, y]));
      state.step++;
    }
    state.trace.push({ start: it.start + it.cursor, passo: o.passo, step0: state.step - o.ciclo, path });
    if (state.trace.length > 4) state.trace.shift();
    it.sleep(len);
  }

  // An effects grid's turn: one column per step (a sixteenth by default), all rows at once.
  // A curve row (filtro, reverb, crush, volume, delay, wobble) moves the layer's own setting
  // to 0-9 of its range ('.' leaves it); a pads row fires pad 1-8 on the whole mix, held one
  // step more for each ~ after it.
  playEffects(g, state, it, len) {
    const o = g.opts;
    const base = it.cursor;
    const path = [];
    try {
      for (let k = 0; k < o.ciclo; k++) {
        const col = state.step % g.w;
        it.cursor = base + k * o.passo;
        const fx = {};
        o.linhas.forEach((name, y) => {
          const raw = g.rows[y][col].raw;
          if (name === 'pads') {
            if (!/^[1-8]$/.test(raw)) return;
            let held = 1;
            for (let j = 1; j < g.w && g.rows[y][(col + j) % g.w].raw === '~'; j++) held++;
            const pad = (this.fx && this.fx.constructor.PADS || [])[+raw - 1];
            if (pad) this.env.pad(pad.id, held * o.passo);
            return;
          }
          if (!/^\d$/.test(raw)) return;
          const c = Grid.CURVES[name];
          const v = Grid.curveValue(c, +raw);
          if (state.curves && state.curves[name] === v) return; // already there: nothing to send
          (state.curves = state.curves || {})[name] = v;
          fx[c.key] = Math.round(v * 1000) / 1000;
        });
        if (Object.keys(fx).length) this.env.fx(fx);
        path.push(g.rows.map((_, y) => [col, y]));
        state.step++;
      }
    } finally {
      it.cursor = base;
    }
    state.trace.push({ start: it.start + base, passo: o.passo, step0: state.step - o.ciclo, path });
    if (state.trace.length > 4) state.trace.shift();
    it.sleep(len);
  }

  // Plays one call written by s(), synth(), fx() or pad() (see buildEnv) for layer `id` at
  // audio time t (spb: seconds a beat). Times in the call are in beats.
  //   { t: 's', name, opts }   { t: 'synth', preset, notes, opts }   { t: 'fx', params }
  //   { t: 'pad', id, beats }
  perform(id, c, t, spb) {
    const audio = this.audio;
    const timed = (o, keys) => { for (const k of keys) if (o[k] != null) o[k] *= spb; return o; };
    if (c.t === 's') {
      audio.playSample(id, c.name, timed(Object.assign({}, c.opts), ['cut', 'attack', 'release']), t + Math.max(0, c.opts.nudge || 0) * spb);
    } else if (c.t === 'synth') {
      // nudge: play late by this many beats (feel, rubato); strum: spread a chord's notes
      const o = timed(Object.assign({}, c.opts), ['dur', 'attack', 'release']);
      const t0 = t + Math.max(0, c.opts.nudge || 0) * spb;
      const strum = (c.opts.strum || 0) * spb;
      const list = c.notes;
      list.forEach((n, k) => audio.playSynth(id, c.preset, n, o, t0 + Math.abs(strum) * (strum < 0 ? list.length - 1 - k : k)));
    } else if (c.t === 'fx') {
      const bus = audio.bus(id);
      if (bus) bus.setFx(Object.assign({}, c.params), t);
    } else if (c.t === 'pad') {
      if (this.fx) this.fx.pulse(c.id, c.beats * spb);
    }
  }

  buildEnv() {
    const { coder, harmony, clock } = this;
    const self = this;
    const T = Theory;
    const mod = MathUtil.mod;

    return {
      loop(name, fn) {
        if (typeof name === 'function') { fn = name; name = 'main'; }
        if (!coder.compiling) throw new Error('loop() can only be defined at the top level');
        coder.compiling.defined[name] = fn;
      },

      sleep(beats) { if (coder.cur) coder.cur.sleep(beats); },

      // grid('bat', ['@>K . h . S . h .'], { k: 'bombo_808bd_05', s: ..., h: ... }, { passo: 1/4 }):
      // a loop with memory. Each turn its cursors walk `ciclo` steps of the grid, playing what
      // they land on, and the next turn carries on from there. Top level only. The symbols are
      // in Grid.js (and Entregas\grelha-especificacao.md).
      grid(name, rows, sounds = {}, opts = {}) {
        if (!coder.compiling) throw new Error('grid() só pode estar no nível de cima do código');
        const g = Grid.parse(name, rows, sounds, opts);
        if (self.instruments && self.instruments.names().length) {
          for (const s of Object.values(g.sounds)) {
            if (s.som && !self.instruments.has(s.som)) throw new Error(`grid('${name}'): o som '${s.som}' não existe no painel INSTRUMENTOS`);
          }
        }
        (coder.compiling.grids = coder.compiling.grids || {})[name] = g;
        coder.compiling.defined[name] = () => self.playGrid(g);
      },

      // inst('name', { osc: [...], attack, release, cutoff, ... }): defines or changes a sound
      // (the same recipe the INSTRUMENTOS panel edits; { layers: [...] } for a sound made of
      // parts). A third argument { substitui: '808bd:5' } makes it play instead of that sample
      // (always: the sample's file is never loaded). Top level only. The change is heard at once and is "por guardar".
      inst(name, spec, meta = null) {
        if (!coder.compiling || coder.inProbe || !self.instruments) return;
        const ok = spec && (Array.isArray(spec.layers) ? spec.layers.length && spec.layers.every((l) => Array.isArray(l.osc) && l.osc.length) : Array.isArray(spec.osc) && spec.osc.length);
        if (!ok) throw new Error(`inst('${name}'): needs osc: [...] (or layers: [...])`);
        const cur = self.instruments.get(name);
        if (!cur || JSON.stringify(cur) !== JSON.stringify(spec)) self.instruments.set(name, spec, meta);
        else if (meta && !self.instruments.info(name)) self.instruments.set(name, spec, meta);
      },

      // setup({ bpm: 110, key: 'D#', mode: 'dorian', progression: [1, 4], chordBars: 4 }): the
      // tempo and harmony a whole program (the full code) was written in. Top level only.
      setup(cfg) {
        if (!coder.compiling || coder.inProbe) return;
        if (self.onSetup) self.onSetup(cfg || {});
      },

      // s() and synth() (and fx() and pad() inside a loop) don't make sound themselves: they
      // write a call (plain data: what, with which options) at the cursor. The LiveCoder
      // turns the calls into the layer's grid (lib/grid/score.js) and the grid plays them
      // with perform(), exactly as written.
      s(name, opts = {}) {
        coder.noteSample(name, opts.n);
        const it = coder.cur;
        if (!it) return;
        const key = `${name}:${opts.n || 0}`;
        const meta = { kind: 's', key, name, n: opts.n || 0, amp: opts.amp, rate: opts.rate, silent: self.silenced(it.layer, key) };
        coder.emit({ t: 's', name, opts: Object.assign({}, opts) }, meta);
      },

      synth(preset, notes, opts = {}) {
        const it = coder.cur;
        if (!it) return;
        const list = (Array.isArray(notes) ? notes : [notes]).map((n) => T.note(n));
        // (the note's own sound options too, so a grid made from what played sounds the same)
        const sound = {};
        for (const k of ['cutoff', 'res', 'attack', 'release', 'vel']) if (typeof opts[k] === 'number') sound[k] = opts[k];
        const meta = { kind: 'synth', key: preset, notes: list, dur: opts.dur, amp: opts.amp, opts: sound, silent: self.silenced(it.layer, preset) };
        coder.emit({ t: 'synth', preset, notes: list.slice(), opts: Object.assign({}, opts) }, meta);
      },

      // params({ pad: 'boc_pad', kick: '808bd', odds: 4 }): top level, what may vary in this
      // layer; the code reads them as P.pad, P.kick, P.odds. The composer changes the values
      // (other instruments of the family, kits, numbers near these) and never the code.
      params(values) {
        if (coder.compiling) coder.compiling.params = Object.assign({}, coder.compiling.params, values);
      },

      // The params of the layer running now (or being compiled).
      get P() {
        if (coder.compiling) return coder.compiling.params || {};
        return (coder.cur && coder.cur.layer.params) || {};
      },

      // mute('drumtraks:6', 'sub'): top level, silences those sounds in this layer
      // (samples as 'folder:n', synths by instrument name). The sequencer writes this line.
      mute(...keys) {
        if (coder.compiling) coder.compiling.mute = keys.map(String);
      },

      // hits('drumtraks:6', 'x...x...', { amp }) plays a sound on 16th steps from the cursor
      // without moving it ('X' = accent, anything else = rest). A synth row is
      // hits('sub', 'x.......', { note: 36, dur: 1 }). The sound then plays only from its
      // hits() lines: the rest of the code's uses of it go quiet. The sequencer writes these.
      hits(key, pattern, opts = {}) {
        const it = coder.cur;
        if (!it) return;
        const k = String(key);
        const colon = k.lastIndexOf(':');
        const sample = colon > 0;
        const base = it.cursor;
        self.inHits = true;
        try {
          [...String(pattern)].forEach((c, step) => {
            if (c !== 'x' && c !== 'X') return;
            it.cursor = base + step / 4;
            const amp = (opts.amp != null ? opts.amp : sample ? 0.5 : 0.3) * (c === 'X' ? 1.3 : 1);
            if (sample) self.env.s(k.slice(0, colon), Object.assign({}, opts, { n: +k.slice(colon + 1) || 0, amp }));
            else self.env.synth(k, opts.note != null ? opts.note : harmony.root(coder.bar()), Object.assign({}, opts, { amp }));
          });
        } finally {
          it.cursor = base;
          self.inHits = false;
        }
      },

      fx(params) {
        if (coder.compiling) { coder.compiling.fx = Object.assign(coder.compiling.fx || {}, params); return; }
        if (!coder.cur) return;
        coder.emit({ t: 'fx', params: Object.assign({}, params) });
      },

      ring(...xs) { return Ring.from(xs.length === 1 && Array.isArray(xs[0]) ? xs[0] : xs, coder.counters()); },
      tick(key = '_') { const c = coder.counters(); c[key] = (c[key] == null ? -1 : c[key]) + 1; return c[key]; },
      look(key = '_') { return coder.counters()[key] || 0; },

      // Euclidean rhythm: spread(3, 8) -> x . . x . . x .
      spread(hits, steps, rot = 0) {
        const base = [];
        for (let k = 0; k < steps; k++) base.push(((k * hits) % steps) < hits);
        return Ring.from(base.map((_, k) => base[mod(k + rot, steps)]), coder.counters());
      },

      rrand: (a, b) => a + Math.random() * (b - a),
      rrand_i: (a, b) => Math.floor(a + Math.random() * (b - a + 1)),
      choose: (arr) => arr[Math.floor(Math.random() * arr.length)],
      one_in: (n) => Math.random() * n < 1,
      dice: (n) => 1 + Math.floor(Math.random() * n),

      note: (n) => T.note(n),
      pitch: (semitones) => Math.pow(2, semitones / 12),
      key_rate: (from, to) => T.keyRate(from, to == null ? harmony.key : to),
      chord: (root, type) => T.chord(root, type),
      scale: (root, name, octaves) => T.scale(root, name, octaves),

      // The radio's current chord, stacked in thirds from the mode: '' triad, '7', '9'
      harm: (octave = 1, ext = '7') => harmony.chordNotes(coder.bar(), octave, ext),
      // A note of the current mode: degree(0, 1) is the key's root one octave up
      degree: (d, octave = 1) => harmony.degree(d, octave),
      // The current mode's notes from KEY
      modal: (octave = 1, octaves = 1) => harmony.modeNotes(octave, octaves),

      // A value picked from `options` and held for about `bars` bars, then re-picked.
      vary(name, options, bars = 4) {
        const store = self.vars();
        const key = 'vary:' + name;
        const bar = coder.bar();
        let st = store.get(key);
        if (!st || bar >= st.until || bar < st.since) {
          const others = st && options.length > 1 ? options.filter((o) => o !== st.value) : options;
          st = { value: self.rng.pick(others), since: bar, until: bar + Math.max(1, Math.round(bars * self.rng.float(0.5, 1.5))) };
          store.set(key, st);
        }
        return st.value;
      },

      // A value that wanders smoothly between lo and hi (each call moves it a little).
      walk(name, lo, hi, speed = 0.1) {
        const store = self.vars();
        const key = 'walk:' + name;
        let st = store.get(key);
        if (!st) { st = { v: self.rng.float(lo, hi), vel: 0 }; store.set(key, st); }
        st.vel = st.vel * 0.8 + self.rng.float(-1, 1) * speed * (hi - lo) * 0.5;
        st.v += st.vel;
        if (st.v < lo || st.v > hi) { st.v = MathUtil.clamp(st.v, lo, hi); st.vel = -st.vel; }
        return st.v;
      },

      phrase: (name, opts) => self.phrase(name, opts),

      // Generators (see Generators.js). Each returns one bar of events to play in order,
      // waiting sleep(e.dur) after each; rests have nothing to play (notes/note/s null).

      // chords('c', { voicing, octave, rhythm, density }) -> [{ notes, len, vel, dur }]
      //   voicing: triad m7 add9 sus2 sus4 dub cluster wide quartal fifths
      //   rhythm: stab (offbeat dub techno hits) offbeat push long
      chords(name, { voicing = 'm7', octave = 1, rhythm = 'stab', density = 0.5 } = {}) {
        const g = self.generator('chords:' + name, (x) => x.rhythm === rhythm, () => new ChordGen(self.rng, rhythm));
        const notes = ChordGen.voice(harmony, coder.bar(), voicing, octave);
        const hits = g.next(density).map((at) => ({ at, notes, vel: self.rng.float(0.75, 1), len: rhythm === 'long' ? null : 0.25 }));
        return self.timeline(hits, 4, { notes: null, vel: 0, len: 0 });
      },

      // bassline('b', { style, octave }) -> [{ note, len, vel, accent, slide, dur }]
      //   style: dub sub 808 acid walk pedal
      bassline(name, { style = 'dub', octave = 0 } = {}) {
        const g = self.generator('bass:' + name, (x) => x.style === style, () => new BassGen(self.rng, style));
        const root = harmony.degreeAt(coder.bar());
        const hits = g.next().map(([at, step, len, accent, slide]) => ({ at, note: harmony.degree(root + step, octave), len, accent: !!accent, slide: !!slide, vel: accent ? 1 : 0.8 }));
        return self.timeline(hits, 4, { note: null, len: 0, vel: 0 });
      },

      // collage('c', { pool, rate, beats }) -> [{ s, n, rate, begin, pan, amp, dur }]
      //   pool: sample folders (default: the genre's: voices, radio, field recordings)
      collage(name, { pool = null, rate = 0.5, beats = 4 } = {}) {
        const list = pool || Families.collagePool(self.genres ? self.genres() : null);
        const g = self.generator('collage:' + name, (x) => !pool || x.pool.join() === pool.join(), () => new CollageGen(self.rng, list));
        const hits = g.next(beats, rate).map(({ at, sound }) => Object.assign({ at, amp: self.rng.float(0.25, 0.5) }, sound));
        return self.timeline(hits, beats, { s: null, amp: 0 });
      },

      // drone('d', { voices, octave }) -> { notes, changed }: chord tones that drift slowly
      drone(name, { voices = 3, octave = 1 } = {}) {
        const g = self.generator('drone:' + name, (x) => x.steps.length === voices, () => new DroneGen(self.rng, voices));
        const root = harmony.degreeAt(coder.bar());
        const { steps, changed } = g.next();
        return { notes: steps.map((k) => harmony.degree(root + k, octave)), changed };
      },

      // tape('t') -> { level, wow, crackles: [{ amp, dur }] }: an old tape and record under
      // the music. level (hiss, 0.3..1) drifts; wow is a flutter episode now and then (fades);
      // crackles are a few clicks scattered over the bar (play them with sleep(c.dur)).
      tape(name) {
        const g = self.generator('tape:' + name, () => true, () => ({ level: self.rng.float(0.5, 1), wow: 0 }));
        g.level = MathUtil.clamp(g.level + self.rng.float(-0.08, 0.08), 0.3, 1);
        g.wow = self.rng.chance(0.08) ? self.rng.float(0.2, 0.6) : g.wow * 0.7;
        const hits = [];
        for (let at = 0; at < 4; at += 0.25) if (self.rng.chance(0.08)) hits.push({ at, amp: self.rng.float(0.2, 0.6) });
        return { level: g.level, wow: g.wow, crackles: self.timeline(hits, 4, { amp: 0 }) };
      },

      // melody('m', { style, octave, beats, chord }) -> [{ note, notes, len, vel, detune, ratchet, dur }]
      //   style: ostinato (Aphex: a cell that repeats and turns), drift (Boards of Canada:
      //   long notes, out of tune), probability (Autechre: odd step sequence, notes leave the
      //   mode), cells (Efdemin: little bell figures in different cycle lengths). See
      //   Melodies.js. `note` is null on rests; cells may sound several `notes` at once.
      //   chord (ostinato): follow the chord's root (true) or stay on the key (false).
      melody(name, { style = 'ostinato', octave = 2, beats = 4, chord = true } = {}) {
        const makers = { ostinato: () => new OstinatoGen(self.rng), drift: () => new DriftGen(self.rng), probability: () => new ProbabilityGen(self.rng), cells: () => new CellsGen(self.rng) };
        const make = makers[style] || makers.ostinato;
        const g = self.generator('melody:' + name, (x) => x.style === style, () => Object.assign(make(), { style }));
        const bar = coder.bar();
        const root = style === 'ostinato' && chord ? harmony.degreeAt(bar) : 0;
        return g.next(beats).map((e) => {
          let notes = [];
          if (e.steps) notes = e.steps.map((s) => harmony.degree(s, octave));
          else if (e.semi != null) notes = [harmony.key + 12 * octave + e.semi];
          else if (e.step != null) notes = [harmony.degree(root + e.step, octave)];
          return { note: notes[0] == null ? null : notes[0], notes, len: e.len || e.dur, vel: self.human(e.vel), detune: e.detune || 0, ratchet: !!e.ratchet, dur: e.dur };
        });
      },

      // motif('m', { beats, density, octave }) -> [{ note, dur, vel }]: a short melody that
      // repeats and changes one detail at a time
      motif(name, { beats = 4, density = 0.4, octave = 2 } = {}) {
        const g = self.generator('motif:' + name, (x) => x.opts.beats === beats, () => new MotifGen(self.rng, self.melody, { beats, density }));
        const bar = coder.bar();
        let pos = 0;
        return g.next().map((n) => {
          const strong = pos % 1 === 0 && n.dur >= 1;
          pos += n.dur;
          const step = strong ? harmony.snapToChord(n.step, bar) : n.step;
          return { note: n.rest ? null : harmony.degree(step, octave), dur: n.dur, vel: n.vel };
        });
      },

      // An evolving drum beat: 16 steps [{ k, s, h, p, v }] for this bar.
      // styles: four, break, halftime, dnb, broken, ae
      beat(name, { style = 'broken', density = 0.5 } = {}) {
        const store = self.vars();
        const key = 'beat:' + name;
        let b = store.get(key);
        if (!b || b.style !== style) { b = new BeatGen(self.rng, style, density); store.set(key, b); }
        return b.next(density);
      },

      // Swung step length: longer on even steps, shorter on odd ones (pairs keep the bar).
      swing: (step, k, amount = 0.12) => step * (k % 2 === 0 ? 1 + amount : 1 - amount),

      // Fires an effect pad (see FxRack.PADS) for `beats` beats, from the cursor.
      pad(id, beats = 4) {
        if (!coder.cur || !self.fx) return;
        coder.emit({ t: 'pad', id, beats });
      },

      get KEY() { return harmony.key; },
      get ROOT() { return harmony.root(coder.bar()); },
      get QUAL() { return harmony.quality(coder.bar()); },
      get MODE() { return harmony.mode; },
      get ENERGY() { return self.energy(); },
      get SECTION() { return self.section ? self.section() : 'build'; },
      get BAR() { return coder.bar(); },
      get BPM() { return clock.bpm; },
    };
  }
};
