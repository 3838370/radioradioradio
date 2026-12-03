// @ts-check
/**
 * Score: a layer's music as a grid, the thing the radio plays (grid v2, PLANO-v5 §4.1).
 *
 * The layer's code runs once ahead of time (LiveCoder.capture), writing calls instead of
 * sounds; build() lays those calls out as a grid:
 *
 *   track      one per sound (a sample 'folder:n', an instrument, the code's fx() moves, pads)
 *   res        steps a beat (4 = sixteenths; 3, 6, 12, 24 for triplets; 8, 16 for finer),
 *              the coarsest that holds every hit of the track exactly; a hit off the grid
 *              keeps its distance from the step (off, in beats)
 *   variant    one bar of cells (A, B, C...): bars that are the same are one variant
 *   form       the variant of each bar, in order (A A B A ...): the score's length in bars
 *   cell       the hits in a step: each the call it plays (plain data), what the sequencer
 *              shows for it (meta) and its symbol for the GRELHA view
 *
 * Variables a cell's hit can carry (added by the mutations, played by resolve()):
 *   p     chance (0..1), drawn with a fixed seed: the same pass plays the same way
 *   alt   a list of hits (null = rest) taken in turn, one per pass of the form: <a b>
 *
 * The score loops: after its last bar the form starts again (its length is chosen so every
 * loop of the code comes back in phase). Nothing runs the code while it plays.
 *
 * Units: beats for time (start, off, at, len), steps within a bar for cells.
 */

/** Steps a beat tried, coarsest first. */
export const RESOLUTIONS = [4, 3, 8, 6, 12, 16, 24];

/**
 * @typedef {{ t: string, [key: string]: any }} Call   what to play (see LanguageApi.perform)
 * @typedef {{ off: number, loop: string, meta: any, call: Call | null, sym: string,
 *   p?: number, alt?: Array<Hit | null>, mut?: string }} Hit
 * @typedef {Hit[]} Cell
 * @typedef {{ key: string, label: string, kind: string, res: number,
 *   variants: Record<string, Cell[]>, form: string[],
 *   base: { variants: Record<string, Cell[]>, form: string[] }, octave?: number }} Track
 * @typedef {{ loop: string, at: number, len: number, i: number }} Iter   a loop turn (at: beats from the start)
 * @typedef {{ start: number, bars: number, seed: number, tracks: Track[], iters: Iter[],
 *   byBar: Iter[][], mutated: number }} Score
 * @typedef {{ beat: number, loop: string, meta: any, call: Call | null }} Rec   a captured call
 */

/** Rounds the numbers in a value for comparing (1e-6). */
const round = (/** @type {string} */ _k, /** @type {any} */ v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v);

/** A hit as text, for telling bars apart. @param {Hit} h */
export function hitKey(h) {
  return JSON.stringify([h.off, h.loop, h.call, h.meta, h.p, h.alt ? h.alt.map((a) => (a ? hitKey(a) : null)) : null], round);
}

/** The name of the k-th variant: A..Z, then A1..Z1, ... @param {number} k */
export function variantName(k) {
  return String.fromCharCode(65 + (k % 26)) + (k >= 26 ? String(Math.floor(k / 26)) : '');
}

/** A fixed draw in [0, 1) from whole numbers (as Grid.draw). @param {...number} xs */
export function draw(...xs) {
  let h = 0x9e3779b9;
  for (const x of xs) {
    h = Math.imul(h ^ (Math.floor(x) | 0), 0x85ebca6b) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
  }
  return h / 4294967296;
}

/** A call's level (null if it gives none). @param {Call | null} c */
export function ampOf(c) {
  return c && c.opts && typeof c.opts.amp === 'number' ? c.opts.amp : null;
}

/** The track a captured call belongs to. @param {Rec} r */
export function trackKey(r) {
  if (r.meta && r.meta.key) return String(r.meta.key);
  return r.call ? r.call.t : '?';
}

/**
 * The coarsest resolution that puts every time on a step (null: none does).
 * @param {number[]} times beats from the start of their bar
 */
export function resolutionOf(times) {
  for (const r of RESOLUTIONS) {
    if (times.every((t) => Math.abs(t * r - Math.round(t * r)) < 1e-6)) return r;
  }
  return null;
}

/**
 * Lays captured calls out as a score.
 * @param {Rec[]} records  calls with beat in [start, start + bars * 4)
 * @param {Array<{ loop: string, start: number, len: number, i?: number }>} iters  each loop turn (beats)
 * @param {{ start: number, bars: number, seed?: number,
 *   kindOf?: (r: Rec) => string,
 *   pitchOf?: (r: Rec, bar: number) => ({ degree: number, octave: number } | null),
 *   labelOf?: (key: string, kind: string, recs: Rec[], used: Set<string>) => string }} o
 *   kindOf: 'drum' | 'note' | 'ctl' (default from the call); pitchOf: a note's degree over
 *   the chord of its bar and its octave; labelOf: the track's letter (a-z, not v, unused)
 * @returns {Score}
 */
export function build(records, iters, o) {
  const { start, bars } = o;
  const kindOf = o.kindOf || ((r) => (!r.call ? 'drum' : r.call.t === 's' ? 'drum' : r.call.t === 'synth' ? 'note' : 'ctl'));
  /** @type {Map<string, Rec[]>} */
  const groups = new Map();
  for (const r of records) {
    const k = trackKey(r);
    if (!groups.has(k)) groups.set(k, []);
    /** @type {Rec[]} */ (groups.get(k)).push(r);
  }
  const used = new Set(['v']);
  /** @type {Track[]} */
  const tracks = [];
  for (const [key, recs] of groups) {
    const kind = kindOf(recs[0]);
    const label = o.labelOf ? o.labelOf(key, kind, recs, used) : key.replace(/[^a-uw-z]/g, '')[0] || 'x';
    used.add(label);
    const inBar = recs.map((r) => (r.beat - start) - 4 * Math.floor((r.beat - start) / 4 + 1e-9));
    const res = resolutionOf(inBar) || 4;
    const steps = 4 * res;
    // accents: the loudest quarter of the track, in upper case (as GridFreeze)
    const amps = recs.map((r) => ampOf(r.call)).filter((a) => a != null).sort((a, b) => a - b);
    const loud = amps.length > 3 && amps[amps.length - 1] > amps[0] * 1.15 ? amps[Math.floor(amps.length * 0.75)] : Infinity;
    // notes: the octave most of them sit in is the track's own; the others get ' or ,
    const pitches = recs.map((r) => (kind === 'note' && o.pitchOf ? o.pitchOf(r, Math.floor(r.beat / 4 + 1e-9)) : null));
    const octs = /** @type {Record<number, number>} */ ({});
    for (const p of pitches) if (p) octs[p.octave] = (octs[p.octave] || 0) + 1;
    const base = Object.keys(octs).length ? +Object.entries(octs).sort((a, b) => b[1] - a[1])[0][0] : 0;
    /** @type {Cell[][]} */
    const barsCells = Array.from({ length: bars }, () => Array.from({ length: steps }, () => /** @type {Cell} */ ([])));
    recs.forEach((r, k) => {
      const bar = Math.min(bars - 1, Math.max(0, Math.floor((r.beat - start) / 4 + 1e-9)));
      const step = Math.min(steps - 1, Math.floor(inBar[k] * res + 1e-6));
      const a = ampOf(r.call);
      const letter = kind === 'ctl' ? (r.call && r.call.t === 'pad' ? 'P' : 'ƒ') : a != null && a >= loud ? label.toUpperCase() : label;
      const p = pitches[k];
      const sym = letter + (p ? p.degree + (p.octave > base ? "'".repeat(p.octave - base) : ','.repeat(base - p.octave)) : '');
      barsCells[bar][step].push({ off: Math.round((inBar[k] - step / res) * 1e9) / 1e9, loop: r.loop, meta: r.meta, call: r.call, sym });
    });
    /** @type {Record<string, Cell[]>} */
    const variants = {};
    /** @type {Map<string, string>} */
    const seen = new Map();
    const form = barsCells.map((cells) => {
      const sig = cells.map((c) => c.map(hitKey).join('+')).join('|');
      let name = seen.get(sig);
      if (!name) {
        name = variantName(seen.size);
        seen.set(sig, name);
        variants[name] = cells;
      }
      return name;
    });
    tracks.push({ key, label, kind, res, variants, form, base: { variants, form }, octave: base });
  }
  // the tracks in a steady order: drums, notes, the rest; each by first sound
  const order = { drum: 0, note: 1, ctl: 2 };
  tracks.sort((a, b) => (/** @type {any} */ (order)[a.kind] ?? 3) - (/** @type {any} */ (order)[b.kind] ?? 3));
  const its = iters.map((i) => ({ loop: i.loop, at: i.start - start, len: i.len, i: i.i || 0 }));
  /** @type {Iter[][]} */
  const byBar = Array.from({ length: bars }, () => []);
  for (const i of its) byBar[Math.min(bars - 1, Math.max(0, Math.floor(i.at / 4 + 1e-9)))].push(i);
  return { start, bars, seed: o.seed || 1, tracks, iters: its, byBar, mutated: 0 };
}

/**
 * Where `beat` falls in the score: which pass of the form, which bar of it, and the beat
 * that bar starts on. @param {Score} s @param {number} beat
 */
export function position(s, beat) {
  const rel = beat - s.start;
  const len = s.bars * 4;
  const pass = Math.floor(rel / len + 1e-9);
  const bar = Math.floor((rel - pass * len) / 4 + 1e-9);
  return { pass, bar, barStart: s.start + pass * len + bar * 4 };
}

/** The cells a track plays in bar `bar` of the form. @param {Track} t @param {number} bar */
export function cellsAt(t, bar) {
  return t.variants[t.form[((bar % t.form.length) + t.form.length) % t.form.length]];
}

/**
 * The hits a cell plays this time, with its variables applied (p: chance, alt: in turn).
 * @param {Score} s @param {number} ti track index @param {Cell} cell
 * @param {number} pass @param {number} bar @param {number} step
 * @returns {Hit[]}
 */
export function resolve(s, ti, cell, pass, bar, step) {
  /** @type {Hit[]} */
  const out = [];
  cell.forEach((h, k) => {
    /** @type {Hit | null} */
    let x = h;
    if (h.alt && h.alt.length) x = h.alt[((pass % h.alt.length) + h.alt.length) % h.alt.length];
    if (!x) return;
    if (x.p != null && x.p < 1 && draw(s.seed, pass, bar, step, ti, k) >= x.p) return;
    out.push(x);
  });
  return out;
}

/**
 * How strong a place in the bar is: 0 the downbeat, 1 beat 3, 2 beats 2 and 4, 3 the
 * eighths, 4 the sixteenths, 5 anything finer. @param {number} pos beats from the bar's start
 */
export function weight(pos) {
  const near = (/** @type {number} */ x) => Math.abs(pos - Math.round(pos / x) * x) < 1e-6;
  if (Math.abs(pos) < 1e-6) return 0;
  if (near(2)) return 1;
  if (near(1)) return 2;
  if (near(0.5)) return 3;
  if (near(0.25)) return 4;
  return 5;
}

/**
 * Morph: in bar k of n (0-based), whether a place of this weight already plays the new
 * grid. The weak places change first, the downbeat last. @param {number} w weight()
 * @param {number} k @param {number} n
 */
export function morphed(w, k, n) {
  const f = (k + 1) / (n + 1);
  return w >= 5 - Math.floor(f * 6);
}

// ───── mutations ─────

/** A hit with its level times f (amp in its call and its meta). @param {Hit} h @param {number} f @param {number} def the level when the call gives none */
export function gain(h, f, def) {
  const call = h.call ? Object.assign({}, h.call, { opts: Object.assign({}, h.call.opts) }) : null;
  if (call && call.opts) call.opts.amp = Math.round((call.opts.amp != null ? call.opts.amp : def) * f * 1000) / 1000;
  const meta = h.meta ? Object.assign({}, h.meta, { amp: call && call.opts ? call.opts.amp : h.meta.amp }) : h.meta;
  return Object.assign({}, h, { call, meta });
}

/** A note hit moved by `semis` semitones (its call's and its meta's notes). @param {Hit} h @param {number} semis */
export function transpose(h, semis) {
  const call = h.call && h.call.notes ? Object.assign({}, h.call, { notes: h.call.notes.map((/** @type {number} */ n) => n + semis) }) : h.call;
  const meta = h.meta && h.meta.notes ? Object.assign({}, h.meta, { notes: h.meta.notes.map((/** @type {number} */ n) => n + semis) }) : h.meta;
  return Object.assign({}, h, { call, meta });
}

/** The kinds of change each kind of track can take. */
export const MUTATIONS = {
  drum: ['ghost', 'ratchet', 'chance', 'alt', 'shift'],
  note: ['octave', 'ratchet', 'alt', 'chance'],
  ctl: [],
};

/** What a mutation is called in the log. */
export const MUTATION_LABELS = { ghost: 'fantasma', ratchet: 'ratchet', chance: 'acaso', alt: 'alterna', shift: 'desloca', octave: 'oitava', revert: 'original' };

/**
 * One small change to the variant track `ti` plays in bar `bar` of the form (the score's
 * original stays in track.base). The track keeps its sounds and about its density.
 * @param {Score} s
 * @param {() => number} rand  a draw in [0, 1)
 * @param {{ ti: number, bar: number, kind?: string, defAmp?: (h: Hit) => number }} o
 * @returns {{ kind: string, step: number, desc: string } | null}
 */
export function mutate(s, rand, o) {
  const t = s.tracks[o.ti];
  if (!t) return null;
  const kinds = /** @type {any} */ (MUTATIONS)[t.kind] || [];
  const kind = o.kind || kinds[Math.floor(rand() * kinds.length)];
  if (!kind) return null;
  if (kind === 'revert') {
    if (t.variants === t.base.variants) return null;
    t.variants = t.base.variants;
    t.form = t.base.form;
    return { kind, step: -1, desc: 'volta ao original' };
  }
  const name = t.form[((o.bar % t.form.length) + t.form.length) % t.form.length];
  const cells = t.variants[name];
  const steps = cells.length;
  const def = o.defAmp || (() => 0.5);
  const full = cells.map((c, k) => (c.length ? k : -1)).filter((k) => k >= 0);
  const empty = cells.map((c, k) => (c.length ? -1 : k)).filter((k) => k >= 0);
  if (!full.length) return null;
  const pick = (/** @type {number[]} */ xs) => xs[Math.floor(rand() * xs.length)];
  const posOf = (/** @type {number} */ k) => k / t.res;
  // the weaker places only: the downbeat and the beats keep the groove
  const weak = full.filter((k) => weight(posOf(k)) >= 3);
  /** @type {Cell[]} */
  const next = cells.slice();
  let step = -1;
  let desc = '';
  const mark = (/** @type {Hit} */ h, /** @type {string} */ m, /** @type {string} */ sym) => Object.assign({}, h, { mut: m, sym });
  if (kind === 'ghost') {
    // a soft copy of a hit on an empty step next to it
    const cand = empty.filter((k) => cells[(k + steps - 1) % steps].length || cells[(k + 1) % steps].length);
    if (!cand.length) return null;
    step = pick(cand);
    const src = (cells[(step + steps - 1) % steps].length ? cells[(step + steps - 1) % steps] : cells[(step + 1) % steps])[0];
    const g = gain(Object.assign({}, src, { off: 0, alt: undefined, p: 0.8 }), 0.45, def(src));
    next[step] = [mark(g, 'ghost', src.sym.toLowerCase() + '%')];
    desc = 'fantasma';
  } else if (kind === 'ratchet') {
    // a hit played twice in its step
    const cand = full.filter((k) => cells[k].length === 1 && !cells[k][0].alt);
    if (!cand.length) return null;
    step = pick(cand);
    const h = cells[step][0];
    const second = gain(Object.assign({}, h, { off: h.off + 0.5 / t.res }), 0.75, def(h));
    const halve = (/** @type {Hit} */ x) => (x.call && x.call.opts && x.call.opts.dur != null ? Object.assign({}, x, { call: Object.assign({}, x.call, { opts: Object.assign({}, x.call.opts, { dur: x.call.opts.dur / 2 }) }) }) : x);
    next[step] = [mark(halve(h), 'ratchet', h.sym + '*'), mark(halve(second), 'ratchet', '')];
    desc = 'ratchet';
  } else if (kind === 'chance') {
    // a weak hit plays half the time
    if (!weak.length) return null;
    step = pick(weak);
    next[step] = cells[step].map((h) => mark(Object.assign({}, h, { p: 0.5 }), 'chance', h.sym + '%'));
    desc = 'acaso 50%';
  } else if (kind === 'alt') {
    // a weak hit plays every other pass: <x .>
    if (!weak.length) return null;
    step = pick(weak);
    next[step] = cells[step].map((h) => mark(Object.assign({}, h, { alt: [h, null] }), 'alt', '<' + h.sym));
    desc = 'alterna';
  } else if (kind === 'shift') {
    // a weak hit moves to an empty neighbour
    const cand = weak.filter((k) => !cells[(k + 1) % steps].length || !cells[(k + steps - 1) % steps].length);
    if (!cand.length) return null;
    const from = pick(cand);
    step = !cells[(from + 1) % steps].length ? (from + 1) % steps : (from + steps - 1) % steps;
    next[step] = cells[from].map((h) => mark(h, 'shift', h.sym));
    next[from] = [];
    desc = 'desloca';
  } else if (kind === 'octave') {
    // a note alternates with itself an octave up (or down, if high): <n n'>
    const cand = full.filter((k) => cells[k].some((h) => h.call && h.call.notes));
    if (!cand.length) return null;
    step = pick(cand);
    next[step] = cells[step].map((h) => {
      if (!h.call || !h.call.notes) return h;
      const up = Math.max(...h.call.notes) < 72;
      const o2 = transpose(h, up ? 12 : -12);
      return mark(Object.assign({}, h, { alt: [h, Object.assign({}, o2, { sym: h.sym + (up ? "'" : ',') })] }), 'octave', '<' + h.sym);
    });
    desc = 'oitava alterna';
  } else return null;
  // copy on write: the original variants stay in base
  if (t.variants === t.base.variants) t.variants = Object.assign({}, t.base.variants);
  t.variants[name] = next;
  s.mutated++;
  return { kind, step, desc };
}

/**
 * The score as text, one line per track with the cells of the variant playing in `bar`:
 *   k  808bd:3   | K . . . K . . . K . . . K . k% .     A A B A
 * @param {Score} s @param {number} [bar]
 */
export function toText(s, bar = 0) {
  return s.tracks.map((t) => {
    const cells = cellsAt(t, bar);
    const syms = cells.map((c) => (c.length ? c.map((h) => h.sym || 'x').filter(Boolean)[0] || 'x' : '.'));
    return `${t.label}  ${t.key.padEnd(18)} | ${syms.join(' ')}   ${t.form.join(' ')}`;
  }).join('\n');
}
