import { PatternBank } from './PatternBank.js';
import { loadTexts } from '../../lib/util/bundle.js';

// PatternLoader: the pattern bank lives in patterns/<genre>/<id>.rad, one file per pattern,
// listed in patterns/index.txt (static hosts can't list folders) and gathered in
// patterns/bundle.json (one request; serve.py writes both from the files). A .rad file is a
// grid: its params (the instruments, which the radio swaps for others of their family), its
// fx line and its grid(), under a short header:
//   // role: lead
//   // genres: saw 1, space 0.6
//   // energy: 0-1
//   // odd: true             (patterns with odd-meter loops)
//   // fora: edm             (out of the radio: kept on disk, never chosen; "idm sim, edm não")
//   // frases: 4x A1 a1 . a6+* . ...   (its phrases: what its code played, a cell per step)
//   params({ bell: 'dx_bell' })
//   fx({ delay: 0.25 })
//   grid('grelha', [ ... ], { a: { som: P.bell } }, { passo: 1/4, tom: 'a', semente: 4120 })
// The phrases are what its grid is composed again from each time it comes in (GridMaker.
// recompose: the same phrases, another arrangement).
// The same format exports and imports your own patterns (SavePanel).
export class PatternLoader {
  // A .rad text -> { id, role, genres, energy, odd?, code }. `id` comes from the file name.
  static parse(text, file = '') {
    const lines = text.replace(/\r/g, '').split('\n');
    const head = {};
    let k = 0;
    for (; k < lines.length; k++) {
      const m = /^\/\/\s*(\w+):\s*(.*)$/.exec(lines[k]);
      if (!m) break;
      head[m[1]] = m[2].trim();
    }
    const id = head.id || file.split('/').pop().replace(/\.rad$/, '');
    const genres = {};
    for (const [, g, v] of (head.genres || '').matchAll(/(\w+)\s+([0-9.]+)/g)) genres[g] = +v;
    const [lo, hi] = (head.energy || '0-1').split('-').map(Number);
    const p = { id, role: head.role, genres, energy: [lo, hi], code: lines.slice(k).join('\n').trim() };
    if (head.odd === 'true') p.odd = true;
    if (head.fora) p.off = head.fora;
    if (head.frases) p.material = PatternLoader.cells(head.frases);
    if (!p.role || !PatternBank.ROLES.includes(p.role)) throw new Error(`${file || id}: no valid "// role:" line`);
    return p;
  }

  // A pattern -> .rad text (your patterns keep their id in the header).
  static format(p) {
    const num = (v) => String(Math.round(v * 100) / 100);
    const head = [`// role: ${p.role}`, `// genres: ${Object.entries(p.genres || {}).map(([g, v]) => `${g} ${num(v)}`).join(', ')}`, `// energy: ${num(p.energy[0])}-${num(p.energy[1])}`];
    if (p.odd) head.push('// odd: true');
    if (p.material && p.material.length) head.push(`// frases: ${PatternLoader.frases(p.material)}`);
    if (p.off) head.unshift(`// fora: ${p.off}`);
    if (p.user) head.unshift(`// id: ${p.id}`);
    return head.join('\n') + '\n' + p.code.trim() + '\n';
  }

  // A grid's phrases as the header writes them: a cell per step, '.' a silent one, '+' between
  // its sounds; what repeats, once with the times in front, in parts split by '|':
  // '7x A1 . a5 . | A1 . a5, .' (8 cells or more repeated at least twice make a part).
  static frases(cells) {
    const t = cells.map((c) => (c.length ? c.join('+') : '.'));
    const parts = [];
    let lone = [];
    for (let i = 0; i < t.length;) {
      let best = null;
      for (let p = 1; p <= 32 && i + 2 * p <= t.length; p++) {
        let k = 1;
        while (i + (k + 1) * p <= t.length && t.slice(i + k * p, i + (k + 1) * p).every((x, j) => x === t[i + j])) k++;
        if (k >= 2 && (!best || k * p > best.k * best.p)) best = { p, k };
      }
      if (best && best.k * best.p >= 8) {
        if (lone.length) parts.push(lone.join(' '));
        lone = [];
        parts.push(`${best.k}x ` + t.slice(i, i + best.p).join(' '));
        i += best.k * best.p;
      } else lone.push(t[i++]);
    }
    if (lone.length) parts.push(lone.join(' '));
    return parts.join(' | ');
  }

  // The header's phrases -> cells (the tokens of each step).
  static cells(text) {
    const out = [];
    for (const part of text.split('|')) {
      const m = /^(\d+)x\s+(.*)$/.exec(part.trim());
      const one = (m ? m[2] : part).trim().split(/\s+/).filter(Boolean).map((x) => (x === '.' ? [] : x.split('+')));
      for (let k = 0; k < (m ? +m[1] : 1); k++) for (const c of one) out.push(c.slice());
    }
    return out;
  }

  // Loads every pattern (the bundle, or the index's files one by one). onProgress(loaded,
  // total). Returns the list. A file that fails is skipped and reported.
  static async load({ base = 'patterns/', onProgress = null, logger = null } = {}) {
    const out = [];
    for (const { file, text } of await loadTexts(base, { onProgress })) {
      try {
        if (text == null) throw new Error('não carregou');
        out.push(PatternLoader.parse(text, file));
      } catch (e) {
        if (logger) logger.add(`padrão ${file}: ${e.message}`, 'err'); else console.warn(file, e);
      }
    }
    return out;
  }
};
