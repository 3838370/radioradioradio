import { GridGen } from './GridGen.js';
import { GridFreeze } from './GridFreeze.js';
import { GridComposer } from './GridComposer.js';
import { Rng } from '../core/Rng.js';
import { CodeTools } from '../lang/CodeTools.js';

// GridMaker: only grids are heard. The patterns are grids, each with the phrases it was made
// from (.rad "// frases:"): recompose() arranges them again each time it comes in. Code (a
// program the listener pastes) becomes a grid: it runs ahead without sound for 8 bars
// (LiveCoder.capture), and what it played (its sounds, step by step: its rhythms, accents
// and notes) is the material the grid's phrases are made of (GridComposer), from the
// layer's very first bar.
//   ctx: { coder (LiveCoder), freezer (GridFreeze) }
export class GridMaker {
  static BARS = 8;

  constructor(ctx) {
    this.coder = ctx.coder;
    this.freezer = ctx.freezer;
  }

  // What the code plays, as a grid's material: { sounds, cells, passo, swing } or null (it plays
  // nothing a grid can hold). start: the beat it would start on (the chords there).
  // A cell is a sixteenth; a sparse layer's is longer (an eighth, 1, 2 or 4 beats: the
  // shortest in which it sounds in 15% of the cells or more), or a grid of its phrases
  // would play it far more often than it did. Drums keep their sixteenths; percussion
  // goes to eighths at most. A code that plays nothing for 8 bars (a sound now and then)
  // is heard for longer, up to 32 bars.
  material(code, role, start = 0) {
    for (let bars = GridMaker.BARS; bars <= 32; bars *= 2) {
      const beats = bars * 4;
      const events = this.coder.capture(code, start, beats);
      if (!events) return null;
      const prof = this.freezer.profileOf(events, start, start + beats);
      if (!Object.keys(prof.sounds).length) continue;
      GridGen.noteTokens(prof.sounds); // (sets each tonal sound's own octave: oitava)
      const steps = role === 'drums' ? [0.25] : role === 'perc' ? [0.25, 0.5] : [0.25, 0.5, 1, 2, 4];
      let cells = null, passo = 0.25;
      for (passo of steps) {
        cells = this.freezer.cellsOf(events, start, start + beats, passo, prof);
        if (cells.filter((c) => c.length).length >= cells.length * 0.15) break;
      }
      const swing = passo <= 0.5 ? GridMaker.swingOf(events, start, start + beats, passo) : 0;
      return { sounds: prof.sounds, cells, passo, swing };
    }
    return null;
  }

  // How late the code played its odd steps (swing), as a fraction of a step: the mean of
  // how far they were from their place, in 0.05s (0 under 0.05; 0.45 at most).
  static swingOf(events, from, to, passo) {
    const offs = [];
    for (const e of events) {
      if (e.silent || e.beat < from - 1e-6 || e.beat >= to - 1e-6) continue;
      const x = (e.beat - from) / passo;
      const k = Math.round(x);
      if (k % 2 === 1) offs.push(x - k);
    }
    if (offs.length < 4) return 0;
    const mean = offs.reduce((a, b) => a + b, 0) / offs.length;
    return mean >= 0.05 ? Math.min(0.45, Math.round(mean * 20) / 20) : 0;
  }

  // The grid() code for a pattern's code: { code, rows, sounds, passo, material } or null.
  //   o: { role, genre, start (beat), seed }
  make(code, o = {}) {
    const m = this.material(code, o.role, o.start || 0);
    if (!m) return null;
    const made = new GridComposer(new Rng(o.seed || 1)).compose(m, { role: o.role, genre: o.genre });
    if (!made) return null;
    // (only the sounds its rows play: a grid's sound that never plays reads as a stuck grid)
    const sounds = Object.fromEntries(made.letters.sort().map((l) => [l, m.sounds[l]]));
    return {
      code: GridFreeze.gridCode(made.rows, sounds, GridFreeze.fxLine(code), 'grelha', m.passo, { semente: made.semente, swing: m.swing }),
      rows: made.rows, sounds, passo: m.passo, material: m, fails: made.fails,
    };
  }

  // A grid pattern made again from its phrases (its .rad "// frases:", the cells of the code
  // it was made from): the same phrases, another arrangement, each time it comes in. Its
  // sounds, step and seed stay as written. grids: what probe() read of its grid()s.
  // -> { code, material }; the code as written when no new grid fits its sounds.
  recompose(code, cells, grids, o = {}) {
    const [name, g] = Object.entries(grids || {})[0] || [];
    if (!g) return null;
    const material = { cells, passo: g.opts.passo };
    const made = new GridComposer(new Rng(o.seed || 1)).compose(material, { role: o.role, genre: o.genre, semente: g.opts.semente });
    if (!made || made.fails.length || !made.letters.every((l) => g.sounds[l])) return { code, material };
    const rows = made.rows.map((r) => r.trim().split(/\s+/));
    const w = Math.max(...rows.map((r) => r.length));
    const sized = w !== g.w || rows.length !== g.h ? CodeTools.resizeGrid(code, name, w, rows.length) : code;
    return { code: CodeTools.setGridCells(sized, name, rows), material };
  }

  // Each tonal sound's notes in the phrases, as cell endings ('1', "5'"), in the order played:
  // { letter: [...] } (what GridGen.nota picks another note from).
  static notesOf(cells) {
    const out = {};
    for (const c of cells || []) for (const t of c) {
      const m = /^([a-zA-Z])([1-7]['’,]*)$/.exec(t);
      if (m) (out[m[1].toLowerCase()] = out[m[1].toLowerCase()] || []).push(m[2]);
    }
    return out;
  }
};
