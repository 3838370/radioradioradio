// @ts-check
/**
 * Board: the GRELHA a layer plays. Its score (lib/grid/score.js) is laid out a bar at a time
 * on a small Befunge-like board, and a lit cursor walks it, playing what it reads.
 *
 *   cells     4×4 sixteenths (3×4 for a layer in triplets): one bar, every sound of the
 *             layer; each hit keeps its distance from the cell's start (off), so a triplet
 *             or a ratchet on a sixteenths board plays where it was written
 *   cursor    starts each bar at the top left going right and reads like text (off the
 *             right edge into the next row; up and down wrap round the column)
 *   ops       signs on the board's cells, the same for every page; the cursor plays the
 *             cell, then:  > < ^ v  turns   ?  goes any way (a fixed draw)   #  jumps the next
 *   page      what the board holds in one bar: a bar of the score, maybe changed
 *             (rot: moved by steps, rev: backwards, mix: its second half from another bar,
 *             swap: two cells traded, oct: a note an octave away)
 *   seq       the sequence: the page of each bar, in order, looping. At first the score's
 *             bars in order (so an untouched board plays exactly the code); then it grows
 *             new pages and new orders, and now and then a new piece ("música nova").
 *
 * The code's fx() moves and pads (ctl tracks) are not on the board: they keep their time.
 * Units: beats for time, cells within a bar (0..n-1) for places.
 */
import * as Score from './score.js';

/**
 * @typedef {import('./score.js').Score} ScoreT
 * @typedef {import('./score.js').Hit} Hit
 * @typedef {{ off: number, hit: Hit, ti: number }} Slot   a hit on a cell
 * @typedef {{ src: number, label: string, rot?: number, rev?: boolean,
 *   mix?: { src: number, from: number }, swap?: number[][], oct?: Record<number, number> }} Entry
 * @typedef {{ start: number, path: number[], idx: number, pass: number, label: string }} Trace
 * @typedef {{ w: number, h: number, n: number, start: number, seed: number, seq: Entry[],
 *   ops: Array<string | null>, names: string[], evolved: number, trace: Trace[] }} Board
 */

/** The signs a cell can carry. */
export const OPS = ['>', '<', '^', 'v', '?', '#'];

/** @param {number} a @param {number} m */
const mod = (a, m) => ((a % m) + m) % m;

/**
 * How many cells a bar has on this score's board: 12 if its main sound is in triplets, else 16.
 * @param {ScoreT} s
 */
export function cellsFor(s) {
  let best = null, most = -1;
  for (const t of s.tracks) {
    if (t.kind === 'ctl') continue;
    let n = 0;
    for (const name of t.form) for (const c of t.variants[name]) n += c.length;
    if (n > most) { most = n; best = t; }
  }
  return best && best.res % 3 === 0 && best.res % 4 !== 0 ? 12 : 16;
}

/**
 * A fresh board for a score: its bars in order, no signs (it plays exactly the code).
 * @param {ScoreT} s @param {number} [seed]
 * @returns {Board}
 */
export function make(s, seed = s.seed) {
  const n = cellsFor(s);
  // a page's name: bars with the same variants in every track are the same page (A, B...)
  /** @type {Map<string, string>} */
  const seen = new Map();
  const names = Array.from({ length: s.bars }, (_, b) => {
    const sig = s.tracks.map((t) => t.form[b % t.form.length]).join(',');
    if (!seen.has(sig)) seen.set(sig, Score.variantName(seen.size));
    return /** @type {string} */ (seen.get(sig));
  });
  return {
    w: n / 4, h: 4, n, start: s.start, seed: seed || 1,
    seq: names.map((label, src) => ({ src, label })),
    ops: new Array(n).fill(null), names, evolved: 0, trace: [],
  };
}

/** Whether the board still plays exactly its code. @param {Board} b */
export function untouched(b) { return b.evolved === 0; }

/**
 * Where bar `beat` falls in the sequence: { idx, pass, entry }.
 * @param {Board} b @param {number} beat
 */
export function at(b, beat) {
  const k = Math.floor((beat - b.start) / 4 + 1e-9);
  const L = b.seq.length;
  return { idx: mod(k, L), pass: Math.floor(k / L), entry: b.seq[mod(k, L)] };
}

/**
 * A page: what each cell plays in this bar (the entry's changes applied), and the ctl hits
 * (fx moves, pads) at their own times.
 * @param {Board} b @param {ScoreT} s @param {Entry} e @param {number} pass
 * @returns {{ cells: Slot[][], ctl: Array<[number, Hit]> }}
 */
export function page(b, s, e, pass) {
  const raw = (/** @type {number} */ src) => {
    const sb = mod(src, s.bars);
    /** @type {Slot[][]} */
    const cells = Array.from({ length: b.n }, () => []);
    /** @type {Array<[number, Hit]>} */
    const ctl = [];
    s.tracks.forEach((t, ti) => {
      Score.cellsAt(t, sb).forEach((cell, step) => {
        if (!cell.length) return;
        for (const h of Score.resolve(s, ti, cell, pass, sb, step)) {
          const when = step / t.res + h.off;
          if (t.kind === 'ctl') { ctl.push([when, h]); continue; }
          const c = Math.min(b.n - 1, Math.floor(when * b.n / 4 + 1e-6));
          cells[c].push({ off: when - c * 4 / b.n, hit: h, ti });
        }
      });
    });
    return { cells, ctl };
  };
  const base = raw(e.src);
  let cells = base.cells;
  if (e.mix) { const other = raw(e.mix.src).cells; cells = cells.map((c, k) => (k >= e.mix.from ? other[k] : c)); }
  if (e.rev) cells = cells.slice().reverse();
  if (e.rot) cells = cells.map((_, k) => cells[mod(k - /** @type {number} */ (e.rot), b.n)]);
  if (e.swap) {
    cells = cells.slice();
    for (const [x, y] of e.swap) { const t = cells[x]; cells[x] = cells[y]; cells[y] = t; }
  }
  if (e.oct) {
    cells = cells.map((c, k) => {
      const semis = e.oct && e.oct[k];
      // (only the notes: a drum made with an instrument, a kick_synth on the same cell, keeps its pitch)
      const tonal = (/** @type {Slot} */ x) => x.hit.call && x.hit.call.notes && s.tracks[x.ti] && s.tracks[x.ti].kind === 'note';
      return semis ? c.map((x) => (tonal(x) ? Object.assign({}, x, { hit: Score.transpose(x.hit, semis) }) : x)) : c;
    });
  }
  return { cells, ctl: base.ctl };
}

/**
 * The cells the cursor reads in a bar, one a step, from the top left going right.
 * @param {Board} b @param {number} bar the bar's number (for ? draws)
 * @returns {number[]}
 */
export function walk(b, bar) {
  const path = [];
  let x = 0, y = 0, dir = '>';
  const step = () => {
    if (dir === '>') { x++; if (x >= b.w) { x = 0; y = mod(y + 1, b.h); } }
    else if (dir === '<') { x--; if (x < 0) { x = b.w - 1; y = mod(y - 1, b.h); } }
    else if (dir === 'v') y = mod(y + 1, b.h);
    else y = mod(y - 1, b.h);
  };
  for (let j = 0; j < b.n; j++) {
    const c = y * b.w + x;
    path.push(c);
    const op = b.ops[c];
    if (op === '?') dir = '><^v'[Math.floor(Score.draw(b.seed, bar, j, 3) * 4)];
    else if (op && op !== '#') dir = op;
    step();
    if (op === '#') step();
  }
  return path;
}

/**
 * What a bar plays: [at (beats into the bar), hit] in time order, and how the cursor went.
 * @param {Board} b @param {ScoreT} s @param {number} beat the bar's first beat
 */
export function events(b, s, beat) {
  const { idx, pass, entry } = at(b, beat);
  const pg = page(b, s, entry, pass);
  const path = walk(b, Math.floor(beat / 4 + 1e-9));
  const cw = 4 / b.n;
  /** @type {Array<[number, Hit]>} */
  const out = [];
  path.forEach((c, j) => { for (const x of pg.cells[c]) out.push([j * cw + x.off, x.hit]); });
  for (const x of pg.ctl) out.push(x);
  out.sort((p, q) => p[0] - q[0]);
  return { out, path, idx, pass, entry, src: mod(entry.src, s.bars) };
}

// ───── what a cell shows ─────

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** A MIDI note's name: 62 -> D4. @param {number} m */
export function noteName(m) {
  const r = Math.round(m);
  return NAMES[mod(r, 12)] + (Math.floor(r / 12) - 1);
}

const CHORDS = [
  [[0, 4, 7, 11], 'M7'], [[0, 3, 7, 10], 'm7'], [[0, 4, 7, 10], '7'], [[0, 3, 6, 10], 'ø'],
  [[0, 4, 7], ''], [[0, 3, 7], 'm'], [[0, 3, 6], '°'], [[0, 2, 7], 's2'], [[0, 5, 7], 's4'],
  [[0, 7], '5'],
];

/** A chord's name (Dm7, F, A5), or its lowest note and how many more (D4+3). @param {number[]} notes */
export function chordName(notes) {
  const ns = [...new Set(notes.map((n) => Math.round(n)))].sort((a, b) => a - b);
  if (ns.length === 1) return noteName(ns[0]);
  const pcs = [...new Set(ns.map((n) => mod(n, 12)))];
  for (const root of [mod(ns[0], 12), ...pcs]) {
    const set = pcs.map((p) => mod(p - root, 12)).sort((a, b) => a - b).join(',');
    const hit = CHORDS.find(([iv]) => /** @type {number[]} */ (iv).join(',') === set);
    if (hit) return NAMES[root] + hit[1];
  }
  return noteName(ns[0]) + '+' + (ns.length - 1);
}

/**
 * A cell's text: its notes (a name, or a chord's), else its drums' letters (at most 3, in
 * upper case as a grid()'s symbols show), else '.'.
 * @param {Slot[]} cell @param {ScoreT} s
 */
export function cellText(cell, s) {
  if (!cell.length) return '.';
  const notes = [];
  for (const x of cell) if (x.hit.call && x.hit.call.notes && s.tracks[x.ti] && s.tracks[x.ti].kind === 'note') notes.push(...x.hit.call.notes);
  if (notes.length) return chordName(notes);
  let t = '';
  for (const x of cell) {
    const l = (x.hit.sym || (s.tracks[x.ti] && s.tracks[x.ti].label) || 'x')[0];
    if (!t.toLowerCase().includes(l.toLowerCase())) t += l;
  }
  return t.slice(0, 3).toUpperCase() || 'X';
}

/**
 * The board as it shows in bar `beat`: h rows of w cells, each 'op|text' ('' when no sign).
 * @param {Board} b @param {ScoreT} s @param {number} beat
 */
export function rows(b, s, beat) {
  const { entry, pass } = at(b, beat);
  const pg = page(b, s, entry, pass);
  return Array.from({ length: b.h }, (_, y) => Array.from({ length: b.w }, (_, x) => {
    const c = y * b.w + x;
    return (b.ops[c] || '') + '|' + cellText(pg.cells[c], s);
  }));
}

// ───── changes: signs, pages, the sequence, new pieces ─────

/** What each change is called in the log. */
export const LABELS = {
  eco: 'eco (vai e volta)', salto: 'salto', desvio: 'desvio', acaso: 'acaso ?', limpa: 'tira o sinal',
  roda: 'desloca o compasso', inverte: 'compasso ao contrário', cruza: 'cruza dois compassos', troca: 'troca duas notas',
  oitava: 'nota à oitava', repete: 'repete um compasso', ordem: 'nova ordem', nova: 'página nova', musica: 'música nova',
};

/** The small changes, and the changes to the sequence. */
export const SMALL = ['eco', 'salto', 'desvio', 'acaso', 'limpa', 'roda', 'inverte', 'cruza', 'troca', 'oitava'];
export const SEQ = ['repete', 'ordem', 'nova'];

/** Forms for a new piece: letters are pages, ' a changed copy of the page before. */
export const FORMS = ['AABA', 'ABAB', 'AAAB', 'ABAC', 'AABB', "AA'AB", "ABA'B", "AAA'A", 'ABCA', "AB'AB", 'AAAAAAAB', "AAAA'AAAB"];

/**
 * A changed copy of an entry (one of rot, rev, mix, swap, oct), with "'" on its name.
 * @param {Board} b @param {ScoreT} s @param {Entry} e @param {() => number} rand
 * @param {string} [kind]
 * @returns {Entry | null}
 */
export function vary(b, s, e, rand, kind) {
  const k = kind || ['roda', 'inverte', 'cruza', 'troca', 'oitava'][Math.floor(rand() * 5)];
  const pg = page(b, s, e, 0).cells;
  const full = pg.map((c, i) => (c.length ? i : -1)).filter((i) => i >= 0);
  /** @type {Entry} */
  const x = Object.assign({}, e, { label: e.label.endsWith("'") ? e.label : e.label + "'" });
  if (k === 'roda') x.rot = mod((e.rot || 0) + [1, 2, 3, 4, 6, 8][Math.floor(rand() * 6)], b.n);
  else if (k === 'inverte') x.rev = !e.rev;
  else if (k === 'cruza') {
    const other = Math.floor(rand() * s.bars);
    if (b.names[other] === b.names[mod(e.src, s.bars)]) return null;
    x.mix = { src: other, from: b.n / 2 };
  } else if (k === 'troca') {
    if (full.length < 2) return null;
    const a = full[Math.floor(rand() * full.length)];
    const c = full.filter((i) => i !== a)[Math.floor(rand() * (full.length - 1))];
    x.swap = (e.swap || []).concat([[a, c]]);
  } else if (k === 'oitava') {
    const notes = full.filter((i) => pg[i].some((sl) => sl.hit.call && sl.hit.call.notes && s.tracks[sl.ti].kind === 'note'));
    if (!notes.length) return null;
    const i = notes[Math.floor(rand() * notes.length)];
    const top = Math.max(...pg[i].flatMap((sl) => (sl.hit.call && sl.hit.call.notes) || [0]));
    x.oct = Object.assign({}, e.oct, { [i]: top < 72 ? 12 : -12 });
  } else return null;
  return x;
}

/**
 * One change to the board, for the bar `bar` on (the sequence's entry there, or the
 * board's signs, or the whole sequence). The board keeps its sounds; there is no way back:
 * only what plays.
 * @param {Board} b @param {ScoreT} s @param {() => number} rand
 * @param {{ kind: string, bar: number }} o
 * @returns {{ kind: string, desc: string } | null}
 */
export function mutate(b, s, rand, o) {
  const pick = (/** @type {any[]} */ xs) => xs[Math.floor(rand() * xs.length)];
  const kind = o.kind;
  const { idx, entry } = at(b, o.bar * 4);
  const signs = b.ops.map((op, c) => (op ? c : -1)).filter((c) => c >= 0);
  const { cells } = page(b, s, entry, 0);
  const empty = cells.map((c, i) => (c.length || b.ops[i] ? -1 : i)).filter((i) => i >= 0);
  const done = (/** @type {string} */ desc) => { b.evolved++; return { kind, desc }; };
  const where = (/** @type {number} */ c) => `(${(c % b.w) + 1},${Math.floor(c / b.w) + 1})`;
  // at most a quarter of the board in signs: past that, a sign goes
  if (['eco', 'salto', 'desvio', 'acaso'].includes(kind) && signs.length >= b.n / 4) return mutate(b, s, rand, { kind: 'limpa', bar: o.bar });
  if (kind === 'limpa') {
    if (!signs.length) return null;
    const c = pick(signs);
    const was = b.ops[c];
    b.ops[c] = null;
    return done(`${was} ${where(c)}`);
  }
  if (kind === 'eco') {
    // < at a cell, > a few cells before it on the same row: that stretch plays back and forth
    // to the end of the bar (in its second half: the start of the bar stays); 3 cells at
    // least, or a kick would fire every sixteenth like a machine gun
    const x = 2 + Math.floor(rand() * (b.w - 2)), y = b.h / 2 + Math.floor(rand() * (b.h / 2));
    const a = y * b.w + x, back = y * b.w + Math.floor(rand() * (x - 1));
    if (b.ops[a] || b.ops[back]) return null;
    b.ops[a] = '<'; b.ops[back] = '>';
    return done(`${where(back)}–${where(a)}`);
  }
  if (kind === 'salto') {
    if (!empty.length) return null;
    const c = pick(empty);
    b.ops[c] = '#';
    return done(`# ${where(c)}`);
  }
  if (kind === 'desvio') {
    // v down a row, then > again: the rest of a row is skipped, and a later stretch comes early
    const x = Math.floor(rand() * b.w), y = Math.floor(rand() * b.h);
    const a = y * b.w + x, d = mod(y + 1, b.h) * b.w + x;
    if (b.ops[a] || b.ops[d]) return null;
    b.ops[a] = 'v'; b.ops[d] = '>';
    return done(where(a));
  }
  if (kind === 'acaso') {
    // ? on a rest late in the bar (the groove's start stays)
    const late = empty.filter((i) => i >= b.n / 2);
    if (!late.length) return null;
    const c = pick(late);
    b.ops[c] = '?';
    return done(where(c));
  }
  if (['roda', 'inverte', 'cruza', 'troca', 'oitava'].includes(kind)) {
    const x = vary(b, s, entry, rand, kind);
    if (!x) return null;
    b.seq = b.seq.slice();
    b.seq[idx] = x;
    return done(x.label);
  }
  const L = b.seq.length;
  if (kind === 'repete') {
    if (L < 2) return null;
    b.seq = b.seq.slice();
    b.seq[mod(idx + 1, L)] = entry;
    return done(entry.label);
  }
  if (kind === 'ordem') {
    if (L < 2) return null;
    const j = mod(idx + 1 + Math.floor(rand() * (L - 1)), L);
    if (b.seq[j] === b.seq[idx]) return null;
    b.seq = b.seq.slice();
    const t = b.seq[idx]; b.seq[idx] = b.seq[j]; b.seq[j] = t;
    return done(`${b.seq[idx].label} ↔ ${b.seq[j].label}`);
  }
  if (kind === 'nova') {
    // a page grown from another bar of the score, in this bar's place
    const src = pick(b.seq);
    const x = vary(b, s, src, rand);
    if (!x) return null;
    b.seq = b.seq.slice();
    b.seq[idx] = x;
    return done(x.label);
  }
  if (kind === 'musica') return compose(b, s, rand, o.bar);
  return null;
}

/**
 * A new piece from the board's pages, from the bar `bar`: a form (AABA, ABAC...) whose
 * letters are pages of the score (or changed copies), each one or two bars long, and a sign
 * or two on the board. The sequence starts again there.
 * @param {Board} b @param {ScoreT} s @param {() => number} rand @param {number} bar
 */
export function compose(b, s, rand, bar) {
  const pick = (/** @type {any[]} */ xs) => xs[Math.floor(rand() * xs.length)];
  const form = pick(FORMS);
  // the distinct pages, with the bar each first appears in
  /** @type {Map<string, number>} */
  const firsts = new Map();
  b.names.forEach((nm, i) => { if (!firsts.has(nm)) firsts.set(nm, i); });
  const pool = [...firsts.values()];
  const span = rand() < 0.35 ? 2 : 1;
  /** @type {Record<string, Entry>} */
  const letters = {};
  /** @type {Entry[]} */
  const seq = [];
  for (const ch of form.match(/[A-Z]'?/g) || []) {
    const L = ch[0];
    if (!letters[L]) {
      const src = pool.length > 1 && L !== 'A' ? pick(pool) : (letters.A ? letters.A.src : pick(pool));
      /** @type {Entry} */
      let e = { src, label: L };
      if (L !== 'A' && letters.A && src === letters.A.src) e = vary(b, s, Object.assign({}, letters.A, { label: L }), rand) || e;
      letters[L] = Object.assign({}, e, { label: L });
    }
    let e = letters[L];
    if (ch.endsWith("'")) e = vary(b, s, e, rand) || e;
    for (let k = 0; k < span; k++) seq.push(span > 1 ? Object.assign({}, e, { src: e.src + k }) : e);
  }
  b.seq = seq;
  b.start = bar * 4;
  b.ops = new Array(b.n).fill(null);
  b.evolved++;
  // a sign or two on the new board
  const signs = Math.floor(rand() * 3);
  for (let k = 0; k < signs; k++) mutate(b, s, rand, { kind: pick(['eco', 'salto', 'desvio', 'acaso']), bar });
  return { kind: 'musica', desc: (form.match(/[A-Z]'?/g) || []).join(' ') + (span > 1 ? ' (×2)' : '') };
}

/**
 * The board as text (for the tests and the log), the page of bar `beat`.
 * @param {Board} b @param {ScoreT} s @param {number} beat
 */
export function toText(b, s, beat) {
  return rows(b, s, beat).map((r) => r.map((c) => { const [op, t] = c.split('|'); return (op || ' ') + t.padEnd(4); }).join(' ')).join('\n');
}
