import { PatternBank } from './PatternBank.js';
import { loadTexts } from '../../lib/util/bundle.js';

// PatternLoader: the pattern bank lives in patterns/<genre>/<id>.rad, one file per pattern,
// listed in patterns/index.txt (static hosts can't list folders) and gathered in
// patterns/bundle.json (one request; serve.py writes both from the files). A .rad file is the layer's code as it shows on its card, under a short header:
//   // role: lead
//   // genres: saw 1, space 0.6
//   // energy: 0-1
//   // odd: true             (patterns with odd-meter loops)
//   // fora: edm             (out of the radio: kept on disk, never chosen; "idm sim, edm não")
//   params({ bell: 'dx_bell' })
//   loop('dx', (i) => { ... })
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
    if (!p.role || !PatternBank.ROLES.includes(p.role)) throw new Error(`${file || id}: no valid "// role:" line`);
    return p;
  }

  // A pattern -> .rad text (your patterns keep their id in the header).
  static format(p) {
    const num = (v) => String(Math.round(v * 100) / 100);
    const head = [`// role: ${p.role}`, `// genres: ${Object.entries(p.genres || {}).map(([g, v]) => `${g} ${num(v)}`).join(', ')}`, `// energy: ${num(p.energy[0])}-${num(p.energy[1])}`];
    if (p.odd) head.push('// odd: true');
    if (p.off) head.unshift(`// fora: ${p.off}`);
    if (p.user) head.unshift(`// id: ${p.id}`);
    return head.join('\n') + '\n' + p.code.trim() + '\n';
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
