import { Grid } from './Grid.js';
import { Rng } from '../core/Rng.js';
import { Groove } from '../music/Groove.js';
import { Melody } from '../music/Melody.js';

// LanguageApi: everything a layer's code can say. A layer is a grid: the code only sets it up,
// at the top level, and the grid plays.
//
//   grid(name, ['@>K . h .', ...], { k: { s: 'bd', n: 3, amp: 0.8 }, a: { som: P.lead } }, { passo, ciclo, tom, ... })
//   params({ lead: 'tb303_saw' })   read as P.lead; the composer swaps the instruments
//   fx({ lpf, res, rev, delay, amp, wobble, crush })   the layer's sound
//   mute('folder:n', 'synth')       those sounds stay quiet (the sequencer writes this line)
//   inst('name', { osc: [...], ... }, { substitui: 'folder:n' })   a sound defined in code
//   setup({ bpm, key, mode, progression, chordBars })   the full code's tempo and harmony
//
// The grid's symbols are in Grid.js (and Entregas\grelha-especificacao.md).
export class LanguageApi {
  constructor({ coder, audio, harmony, fx = null, instruments = null, rng = new Rng(), onSetup = null, arc = null, feel = null }) {
    this.feel = feel;       // () => { genre, energy, bpm }: how the grids are played (Groove)
    this.arc = arc;         // the Arc, for maestro grids (sections)
    this.onSetup = onSetup; // setup({ bpm, key, mode, progression, chordBars }): the App applies it
    this.instruments = instruments; // InstrumentLibrary, for inst() and the drums' pitch
    this.coder = coder;
    this.audio = audio;
    this.harmony = harmony;
    this.fx = fx;         // FxRack, for an effects grid's pads
    this.rng = rng;
    this.globalVars = new Map();
    this.env = this.buildEnv();
  }

  // Per-layer variable store (layers keep it across iterations and hot-swaps): the grids'
  // cursors.
  vars() {
    const layer = this.coder.cur && this.coder.cur.layer;
    if (!layer) return this.globalVars;
    return layer.vars || (layer.vars = new Map());
  }

  // ───── sounds ─────

  // A sample from the cursor: name (folder), { n, amp, rate, pan, cut, begin, reverse }
  // (cut in beats).
  sample(name, opts = {}) {
    const { coder, audio } = this;
    coder.noteSample(name, opts.n);
    const it = coder.cur;
    if (!it) return;
    const id = it.layer.id;
    const key = `${name}:${opts.n || 0}`;
    const meta = { kind: 's', key, name, n: opts.n || 0, amp: opts.amp, rate: opts.rate, silent: this.silenced(it.layer, key) };
    coder.emit((t, spb) => audio.playSample(id, name, Object.assign({}, opts, opts.cut != null ? { cut: opts.cut * spb } : {}), t), meta);
  }

  // A bass is low: its line an octave under the key (the key's root sits at 82-155 Hz, E2-Eb3),
  // and kept between E1 (41 Hz, the sub felt more than heard) and G3 (196 Hz): a note above
  // goes down an octave, one below up (an accent an octave up still fits; a riff never climbs
  // out of the bass).
  // What is kept in place is the pitch heard: oct is the instrument's own octave (its lowest
  // strong oscillator: fm_bass plays two octaves under its note, sh_bass one).
  static BASS = [28, 55];
  static bassNote(n, oct = 0) {
    if (typeof n !== 'number') return n;
    const [lo, hi] = LanguageApi.BASS;
    let m = n + 12 * oct - 12;
    while (m > hi) m -= 12;
    while (m < lo) m += 12;
    return m - 12 * oct;
  }

  // An instrument's own octave: the lowest of its oscillators at half level or more (a faint
  // harmonic above doesn't count).
  static octaveOf(spec) {
    const strong = ((spec && spec.osc) || []).filter((o) => (o.level != null ? o.level : 1) >= 0.5);
    return strong.length ? Math.min(...strong.map((o) => o.octave || 0)) : 0;
  }

  // An instrument from the cursor: notes (midi), { dur, amp, cutoff, res, attack, release }
  // (times in beats).
  synth(preset, notes, opts = {}) {
    const { coder, audio } = this;
    const it = coder.cur;
    if (!it) return;
    const id = it.layer.id;
    let list = Array.isArray(notes) ? notes : [notes];
    // a bass: in its register (the slide comes from the note before as heard), and one note
    // at a time (the octave doubling rides along)
    const bass = it.layer.role === 'bass';
    if (bass) {
      const oct = LanguageApi.octaveOf(this.instruments && this.instruments.get(preset));
      list = list.map((n) => LanguageApi.bassNote(n, oct));
      opts = Object.assign({}, opts, { mono: !opts.double });
      if (opts.slide && typeof opts.slide.from === 'number') opts.slide = Object.assign({}, opts.slide, { from: LanguageApi.bassNote(opts.slide.from, oct) });
    }
    const sound = {};
    for (const k of ['cutoff', 'res', 'attack', 'release', 'vel']) if (typeof opts[k] === 'number') sound[k] = opts[k];
    const meta = { kind: 'synth', key: preset, notes: list, dur: opts.dur, amp: opts.amp, opts: sound, silent: this.silenced(it.layer, preset) };
    coder.emit((t, spb) => {
      const o = Object.assign({}, opts);
      for (const k of ['dur', 'attack', 'release']) if (o[k] != null) o[k] *= spb;
      for (const n of list) audio.playSynth(id, preset, n, o, t);
    }, meta);
  }

  // The layer's own fx, from the cursor (an effects grid's curves).
  layerFx(params) {
    const it = this.coder.cur;
    if (!it) return;
    const id = it.layer.id;
    const p = Object.assign({}, params);
    this.coder.emit((t) => { const bus = this.audio.bus(id); if (bus) bus.setFx(p, t); });
  }

  // An effect pad (see FxRack.PADS) for `beats` beats, from the cursor.
  pad(id, beats = 4) {
    if (!this.coder.cur || !this.fx) return;
    this.coder.emit((t, spb) => this.fx.pulse(id, beats * spb));
  }

  // Whether a sound stays quiet (the layer's mute line): 'mute', or false.
  silenced(layer, key) { return layer.mutes && layer.mutes.has(key) ? 'mute' : false; }

  // ───── grid() ─────

  // A drum or percussion sound (it plays at its own pitch, degrees don't move it).
  isDrum(name) {
    const m = this.instruments && this.instruments.info(name);
    return !!m && (m.role === 'bateria' || m.role === 'percussao' || !!m.replaces);
  }

  // The scale step a grid degree (1-7) plays at `bar`: from the chord's root, or from the
  // key's tonic with graus: 'tom'; on strong beats near a chord tone with fixo: true.
  // keyRead (Melody: voice leading): the degrees from the key, the strong beats drawn to the
  // chord: the line stays where it is and the harmony moves under it.
  gridStep(g, degree, bar, beatInBar, keyRead = false) {
    const o = g.opts;
    let step = (o.graus === 'tom' || keyRead ? 0 : this.harmony.degreeAt(bar)) + degree - 1;
    if ((o.fixo || keyRead) && Math.abs(beatInBar - Math.round(beatInBar)) < 1e-6) step = this.harmony.snapToChord(step, bar);
    return step;
  }

  // One turn of a grid: walks its cursors through `ciclo` steps (from where they stopped
  // last time, kept in the layer's store) and plays what they land on, so the sequencer, the
  // card's lights, mute() and solo see it.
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
    const { hits, path, snap } = Grid.walk(g, state, o.ciclo);
    // where the cursors were, step by step, for the GRELHA view (a few turns back)
    state.trace.push({ start: it.start + it.cursor, passo: o.passo, step0, path, snap });
    if (state.trace.length > 4) state.trace.shift();
    const base = it.cursor;
    // the genre's hand (Groove): swing, ghost notes, a late backbeat, the 303's slides
    const feel = this.feel && this.feel();
    const gr = Groove.of(feel && feel.genre);
    const role = it.layer && it.layer.role;
    const drums = role === 'drums' || role === 'perc';
    const beatsPerMs = feel && feel.bpm ? feel.bpm / 60000 : 0;
    // swing: the odd sixteenths of the bar a little late (a fraction of a 16th), the same
    // places in every layer whatever its step, so a grid of 8ths and one of 16ths swing
    // together; the grid's own, or the genre's
    const sw = +o.swing || Groove.swing(gr, Math.floor((it.start + base) / 4));
    const swing = Math.max(0, Math.min(0.5, sw)) * 0.25;
    const offSixteenth = (beat) => { const q = Math.round(beat * 4); return Math.abs(beat * 4 - q) < 1e-3 && Math.abs(q % 2) === 1; };
    const pos0 = Math.round((it.start + base) / o.passo);
    const last = state.last || (state.last = {}); // letter -> { step, midi }: for the slides
    // how this grid's line reads its degrees (Melody: from the chord, or from the key with
    // voice leading), drawn once per grid; chords (acorde) always follow the chord
    if (state.keyRead == null) state.keyRead = o.graus == null && !o.acorde && Melody.readsKey(feel && feel.genre, role, `${g.name}:${o.semente}`);
    const keyRead = state.keyRead;
    // (M5) the grid's arpeggio and whether the lead doubles an octave up, drawn per grid
    const gkey = `${g.name}:${o.semente}`;
    if (!state.arpSeq) state.arpSeq = Melody.arp(feel && feel.genre, gkey);
    const arpSeq = state.arpSeq;
    const doubled = Melody.doubles(feel && feel.genre, role, this.arc && this.arc.section, gkey);
    try {
      for (const h of hits) {
        let at = base + h.k * o.passo;
        if (swing && offSixteenth(it.start + at)) at += swing;
        const beat0 = it.start + at;
        const inBar = beat0 - Math.floor(beat0 / 4 + 1e-6) * 4;
        let level = 1;
        if (drums) {
          level = Groove.vel(gr, inBar, feel ? feel.energy : 0.5);
          if (beatsPerMs) at = Math.max(base, at + Groove.offsetMs(gr, inBar, `${g.name}:${pos0 + h.k}`) * beatsPerMs);
        }
        const bar = Math.floor(beat0 / 4 + 1e-6);
        for (const hit of h.cell.hits) {
          const snd = g.sounds[hit.letter || o.tom];
          if (!snd) continue;
          const acc = (hit.accent ? 1.3 : 1) * level;
          const n = h.cell.ratchet;
          if (snd.s) {
            // a sample: its n, level, rate (and start, length, pan, reverse when given)
            const so = { n: snd.n || 0, amp: (snd.amp != null ? snd.amp : 0.8) * o.vol * acc };
            // hats and percussion scattered over the stereo field (a sound's own pan wins)
            if (drums) so.pan = Groove.pan(gr, hit.letter || o.tom, `${g.name}:${h.x},${h.y}`);
            for (const k of ['rate', 'pan', 'begin', 'cut', 'reverse']) if (snd[k] != null) so[k] = snd[k];
            for (let r = 0; r < n; r++) {
              it.cursor = at + (r * o.passo) / n;
              this.sample(snd.s, so);
            }
            continue;
          }
          let notes, opts;
          if (snd.amp != null || snd.dur != null || snd.oitava != null || snd.opts) {
            // a sound with the way it plays: its level, length, octave, options
            const drum = this.isDrum(snd.som);
            const amp = snd.amp != null ? snd.amp : drum ? 0.4 : 0.3;
            if (drum) notes = [60];
            else {
              const step = this.gridStep(g, hit.degree || 1, bar, inBar, keyRead && !snd.acorde);
              const octave = (snd.oitava != null ? snd.oitava : o.oitava) + hit.octave;
              notes = [this.harmony.degree(step, octave)];
              const size = snd.acorde || (o.acorde >= 4 ? 4 : o.acorde ? 3 : 1);
              for (let k = 1; k < size; k++) notes.push(this.harmony.degree(step + 2 * k, octave));
            }
            // (an instrument's accent is its velocity: as loud as before, and a 303's filter
            // (veltrack) opens on it)
            opts = Object.assign({}, snd.opts || {}, drum ? { amp: amp * o.vol * acc } : { amp: amp * o.vol, vel: acc });
            // the length it had (none given: the instrument's own), longer when held (~)
            if (!drum && (snd.dur != null || h.hold)) opts.dur = (snd.dur != null ? snd.dur : o.passo) + h.hold * o.passo;
          } else if (this.isDrum(snd.som)) {
            notes = [60];
            opts = { amp: 0.4 * o.vol * snd.vol * acc };
          } else {
            // a letter alone (A, C) walks an arpeggio of the chord: root, 3rd, 5th, octave
            const arp = hit.degree == null && !o.acorde ? arpSeq[(state.arp = (state.arp || 0) + 1) % arpSeq.length] : 0;
            const step = this.gridStep(g, hit.degree || 1, bar, inBar, keyRead && hit.degree != null) + arp;
            const octave = o.oitava + hit.octave;
            const size = o.acorde >= 4 ? 4 : o.acorde ? 3 : 1;
            notes = [];
            for (let k = 0; k < size; k++) notes.push(this.harmony.degree(step + 2 * k, octave));
            opts = { amp: 0.3 * o.vol * snd.vol, vel: acc, dur: (o.dur + h.hold) * o.passo };
          }
          // the 303's slide: a note right after another of the same sound glides from it (on
          // the cells drawn for it, so the line slides in the same places every time round)
          if (notes.length === 1 && !this.isDrum(snd.som)) {
            const key = hit.letter || o.tom, now = pos0 + h.k, prev = last[key];
            if (gr.slide && !hit.accent && prev && prev.step === now - 1 && prev.midi !== notes[0] && Groove.slides(snd.som)
              && Groove.hash(`${g.name}:${h.x},${h.y}:${key}`) < gr.slide && beatsPerMs) {
              opts = Object.assign({}, opts, { slide: { from: prev.midi, time: Math.min(0.09, (o.passo / beatsPerMs) / 1000 * 0.6) } });
            }
            last[key] = { step: now, midi: notes[0] };
          }
          if (drums && opts.pan == null) {
            const p = Groove.pan(gr, hit.letter || o.tom, `${g.name}:${h.x},${h.y}`);
            if (p) opts = Object.assign({}, opts, { pan: p });
          }
          // (M5) expression: bends and a growing vibrato on a line's notes, fixed per cell
          if (!drums && !opts.slide && notes.length === 1 && !this.isDrum(snd.som) && n === 1) {
            const secs = opts.dur != null && beatsPerMs ? opts.dur / beatsPerMs / 1000 : null;
            const ex = Melody.expression(feel && feel.genre, role, `${g.name}:${h.x},${h.y}:${hit.letter || o.tom}`, secs);
            if (ex) opts = Object.assign({}, opts, ex);
          }
          for (let r = 0; r < n; r++) {
            it.cursor = at + (r * o.passo) / n;
            this.synth(snd.som, notes, n > 1 && opts.dur ? Object.assign({}, opts, { dur: opts.dur / n }) : opts);
            if (doubled && notes.length === 1 && !this.isDrum(snd.som)) this.synth(snd.som, [notes[0] + 12], Object.assign({}, opts, { amp: (opts.amp != null ? opts.amp : 0.3) * 0.4, bend: null, swell: null, double: true }));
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
            if (pad) this.pad(pad.id, held * o.passo);
            return;
          }
          if (!/^\d$/.test(raw)) return;
          const c = Grid.CURVES[name];
          const v = Grid.curveValue(c, +raw);
          if (state.curves && state.curves[name] === v) return; // already there: nothing to send
          (state.curves = state.curves || {})[name] = v;
          fx[c.key] = Math.round(v * 1000) / 1000;
        });
        if (Object.keys(fx).length) this.layerFx(fx);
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

  // ───── the language ─────

  buildEnv() {
    const { coder } = this;
    const self = this;
    return {
      // grid('bat', ['@>K . h . S . h .'], { k: { s: 'bd', n: 3 }, s: ..., h: ... }, { passo: 1/4 }):
      // each turn its cursors walk `ciclo` steps of the grid, playing what they land on, and
      // the next turn carries on from there. Top level only.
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
      // (always: the sample's file is never loaded). Top level only. The change is heard at
      // once and is "por guardar".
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

      // params({ pad: 'boc_pad', kick: '808bd' }): top level, the instruments and kits this
      // layer's grid plays, read as P.pad, P.kick. The composer swaps them for others of their
      // family and never touches the grid.
      params(values) {
        if (coder.compiling) coder.compiling.params = Object.assign({}, coder.compiling.params, values);
      },

      // The params of the layer being compiled.
      get P() { return (coder.compiling && coder.compiling.params) || {}; },

      // mute('drumtraks:6', 'sub'): top level, silences those sounds in this layer
      // (samples as 'folder:n', synths by instrument name). The sequencer writes this line.
      mute(...keys) {
        if (coder.compiling) coder.compiling.mute = keys.map(String);
      },

      // fx({ lpf: 900, rev: 0.3 }): top level, the layer's sound.
      fx(params) {
        if (coder.compiling) coder.compiling.fx = Object.assign(coder.compiling.fx || {}, params);
      },
    };
  }
};
