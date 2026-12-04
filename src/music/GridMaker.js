import { GridComposer } from './GridComposer.js';
import { Rng } from '../core/Rng.js';
import { CodeTools } from '../lang/CodeTools.js';

// GridMaker: only grids are heard. Each pattern is a grid with the phrases it was made from
// (.rad "// frases:", a cell per step: its rhythms, accents and notes); each time it comes
// in, its grid is composed again from them (GridComposer): the same phrases, another
// arrangement.
export class GridMaker {
  // what a composed grid may miss and still come in (GridComposer.check)
  static SOFT = ['densidade', 'silêncio', 'colunas', 'pouco'];

  // A grid pattern made again from its phrases. Its sounds, step and seed stay as written.
  // grids: what probe() read of its grid()s. -> { code, material: { cells, passo } }; the
  // code as written when no new grid fits its sounds; null when it has no grid.
  static recompose(code, cells, grids, o = {}) {
    const [name, g] = Object.entries(grids || {})[0] || [];
    if (!g) return null;
    const material = { cells, passo: g.opts.passo };
    const made = new GridComposer(new Rng(o.seed || 1)).compose(material, { role: o.role, genre: o.genre, energy: o.energy, section: o.section, semente: g.opts.semente, W: o.W, H: o.H });
    // (a grid a little denser or sparser than its phrases, or with a longer rest, still will
    // do: it moves freely, where the old one written in the file may not)
    const hard = made ? made.fails.filter((f) => !GridMaker.SOFT.includes(f)) : [];
    if (!made || hard.length || !made.letters.every((l) => g.sounds[l])) return { code, material };
    const rows = made.rows.map((r) => r.trim().split(/\s+/));
    const w = Math.max(...rows.map((r) => r.length));
    const sized = w !== g.w || rows.length !== g.h ? CodeTools.resizeGrid(code, name, w, rows.length) : code;
    return { code: CodeTools.setGridCells(sized, name, rows), material, shape: made.shape };
  }

  // A grid's own cells as phrases (for a grid without "// frases:"): each cell's sounds and
  // its roll (*), row after row.
  static cellsOf(rows) {
    const out = [];
    for (const r of rows) for (const c of r.trim().split(/\s+/)) {
      const body = c.replace(/^@?(?:[><^v?]%*)?/, '').replace(/%+$/, '');
      const t = body === '.' || !body ? [] : body.match(/[a-zA-Z][1-7]?['’,]*|\*/g) || [];
      out.push(t.some((x) => x !== '*') ? t : []);
    }
    return out;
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
