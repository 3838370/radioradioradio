import { Grid } from '../lang/Grid.js';
import { Melody } from './Melody.js';

// GridComposer: writes a layer's grid from what its code played: a musical crossword.
//   the box     its size comes from its sequences: rows of W cells (the horizontal sequence's
//               length: 16 a bar of drums; 2-4 an ostinato; 3, 6, 12 in threes; 5, 7, 11, 13
//               odd meters in tension; 8 or 16 at the peak) and columns of H cells (how many
//               variations, and the vertical sequence's length). Small sequences, small boxes
//               (2×2, 3×3, 4×4); long ones, big boxes (8×8, 16×8, 16×16). shape() chooses it by
//               role, section and the set's energy; the code's own odd cycle stays its own.
//   the rows    horizontal sequences, every one a variation of the code's own phrases: the
//               groove, its variation, the groove a little changed, a motif (moved up or down
//               the mode, as a melody moves in SAW or Analord), ..., the break, the fill.
//   the columns some of them are vertical sequences of their own (vertical()): a phrase of
//               the code H cells long written down the column, crossing the rows (where they
//               cross, the column's cell is in both: the rows change there, so they differ).
//   the moves   as in Befunge and the good code: the cursor starts at @ going right and loops
//               its row until an arrow or a ? turns it. An arrow is always obeyed. The turns
//               sit on the crossings: a v or ^ (or a ?, which picks a way by chance: on along
//               the row, back, down or up the column) sends it into a vertical sequence, a >
//               or < further down that column sends it out into another row. Where they go is
//               drawn anew for every grid, so no two are alike.
// Each try is walked as it will play (512 steps, its own seed) and scored: every sound heard,
// rows and columns heard whole, most of the grid visited, the cursor never shut in one row,
// no silence longer than the code's own, about the code's density. The best try is kept.
//
// The material: { cells: [[token]] (one list per step: 'K', 'h', 'a3', "c5'", '*', '%'),
// passo (beats a step) } (a pattern's "// frases:", PatternLoader.cells).
export class GridComposer {
  static WIDTH = { drums: 8, perc: 6, bass: 8, lead: 7, keys: 6, texture: 5 };
  static STEPS = 512;
  // sections where odd meters come in, and where everything lines up again
  static ODD = ['tension', 'dread', 'surge'];
  static ALIGN = ['peak'];
  static CALM = ['sparse', 'drift', 'suspense', 'release', 'collapse'];
  // how often a turn into a column is a ? (chance) rather than an arrow, by genre
  static CHANCE = { idm: 0.75, acid: 0.55, dub: 0.45, space: 0.5 };

  constructor(rng) { this.rng = rng; }

  // ───── the shape ─────

  // The box: { W (a row's cells: the horizontal sequence), H (a column's cells: how many
  // rows, the vertical sequence), odd (an odd meter chosen here, to line up at the peak) }.
  // o: { role, genre, energy (0..1), section, W, H (given: kept) }. own: the code's own odd
  // cycle (kept); slow: steps of a beat or more.
  shape(cells, o = {}, own = null, slow = false) {
    const r = this.rng;
    const e = o.energy != null ? o.energy : 0.5;
    const sec = o.section || '';
    const odd = GridComposer.ODD.includes(sec) || (o.genre === 'idm' && e > 0.45 && !GridComposer.ALIGN.includes(sec) && r.chance(0.3));
    const align = GridComposer.ALIGN.includes(sec);
    const calm = GridComposer.CALM.includes(sec) || e < 0.3;
    let W;
    if (o.W) W = o.W;
    else if (own) W = own;
    else if (slow) W = calm && r.chance(0.6) ? 2 : 4;
    else {
      const pick = (a) => r.pick(a);
      switch (o.role) {
        case 'drums': W = e < 0.25 && r.chance(0.5) ? 8 : r.chance(0.7) ? 16 : 8; break;
        case 'bass': W = odd && r.chance(0.4) ? pick([7, 12]) : align ? pick([8, 16]) : pick([4, 8, 8, 16]); break;
        case 'perc': W = odd ? pick([5, 7, 11]) : align ? pick([8, 16]) : pick([3, 4, 6, 8, 12]); break;
        case 'lead': W = odd ? pick([5, 7, 11, 13]) : align ? pick([8, 16]) : pick([4, 6, 8, 16]); break;
        case 'keys': W = calm ? pick([2, 3, 4]) : odd ? pick([5, 7]) : align ? 8 : pick([4, 6, 8]); break;
        case 'texture': W = calm ? pick([2, 3, 4]) : odd ? 5 : pick([4, 8]); break;
        default: W = GridComposer.WIDTH[o.role] || 8;
      }
    }
    // never longer than the material (a sequence must be the code's own)
    while (W > 2 && W > cells.length) W = W % 2 ? W - 1 : W / 2;
    // the columns: a small box for a small sequence, a big one for a long one; more rows
    // (variations) as the energy rises
    let H;
    if (o.H) H = o.H;
    else if (W <= 4) H = r.chance(0.6) ? W : 4;
    else if (W <= 8) H = calm ? r.pick([4, W]) : r.pick([4, 6, W, W]);
    else H = calm ? r.pick([4, 8]) : e > 0.65 ? r.pick([8, 8, W]) : r.pick([4, 8]);
    if (!o.H && calm && o.genre === 'space' && ['lead', 'texture'].includes(o.role) && W >= 8 && r.chance(0.3)) H = W; // a long score
    // room for every sound of the code (a kit of 20 doesn't fit in 2 × 2)
    const kinds = new Set(cells.flatMap((c) => GridComposer.sounds(c).map(GridComposer.letter))).size;
    if (!o.H) while (W * H < kinds * 1.5 && H < 16) H++;
    H = Math.max(2, Math.min(16, H, cells.length));
    return { W, H, odd: odd && !own && W % 2 === 1 };
  }

  // ───── cells and rows ─────
  // A cell: a list of tokens (sounds, and the marks * roll, % half the time).

  static isMark(t) { return t === '*' || t === '%'; }
  static sounds(c) { return c.filter((t) => !GridComposer.isMark(t)); }
  static letter(t) { return t[0].toLowerCase(); }
  static tonal(t) { return /[1-7]/.test(t); }
  // the cell as it is written in the grid ('.' when it is silent)
  static text(c) {
    const s = GridComposer.sounds(c);
    if (!s.length) return '';
    return s.join('') + c.filter(GridComposer.isMark).join('');
  }
  static key(row) { return row.map((c) => GridComposer.text(c) || '.').join(' '); }
  static busy(row) { return row.filter((c) => GridComposer.sounds(c).length).length; }
  static copy(row) { return row.map((c) => c.slice()); }
  static diff(a, b) { return a.reduce((n, c, k) => n + (GridComposer.text(c) !== GridComposer.text(b[k]) ? 1 : 0), 0); }

  // The code's own cycle in steps (3-8), when its rhythm repeats that often; else null.
  static period(cells) {
    const sk = cells.map((c) => GridComposer.sounds(c).map(GridComposer.letter).sort().join(''));
    for (let p = 3; p <= 8 && cells.length >= 2 * p; p++) {
      let same = 0, all = 0;
      for (let i = 0; i + p < sk.length; i++) {
        if (!sk[i] && !sk[i + p]) continue;
        all++;
        if (sk[i] === sk[i + p]) same++;
      }
      if (all >= 4 && same / all >= 0.9) return p;
    }
    return null;
  }

  // The longest run of silent steps, going round (the code's own breath).
  static longestRest(cells) {
    const n = cells.length;
    if (!cells.some((c) => GridComposer.sounds(c).length)) return n;
    let best = 0, run = 0;
    for (let k = 0; k < 2 * n; k++) {
      if (GridComposer.sounds(cells[k % n]).length) run = 0; else best = Math.max(best, ++run);
    }
    return Math.min(n, best);
  }

  // The phrases of `w` cells in the material, the most heard first: the cuts at whole
  // phrases (0, w, 2w...) count 1 each, the ones starting on other beats a quarter.
  // -> [{ row, n, at }]
  static windows(cells, w, beat) {
    const out = new Map();
    const add = (at, weight) => {
      const row = [];
      for (let k = 0; k < w; k++) row.push(cells[(at + k) % cells.length].slice());
      if (!GridComposer.busy(row)) return;
      const key = GridComposer.key(row);
      const e = out.get(key);
      if (e) e.n += weight; else out.set(key, { row, n: weight, at });
    };
    for (let at = 0; at + w <= cells.length; at += w) add(at, 1);
    for (let at = 0; at + w <= cells.length; at += beat) if (at % w) add(at, 0.25);
    return [...out.values()].sort((a, b) => b.n - a.n || a.at - b.at);
  }

  // ───── the variations of a phrase ─────

  // The groove changed a little: a note moved along the melody or a step of the mode, a
  // hit moved to the next step, a ghost hit (half the time), an accent moved.
  vary(row, material) {
    const out = GridComposer.copy(row);
    const notes = this.notesOf(material);
    const spots = out.map((c, k) => k).filter((k) => GridComposer.sounds(out[k]).length);
    const empty = out.map((c, k) => k).filter((k) => !GridComposer.sounds(out[k]).length);
    const tonal = spots.filter((k) => out[k].some(GridComposer.tonal));
    for (let tries = 0; tries < 8 && GridComposer.diff(out, row) === 0; tries++) {
      const r = this.rng.float(0, 1);
      if (tonal.length && r < 0.5) {
        // a note: the next one of the sound's melody, or a step up or down the mode
        const k = this.rng.pick(tonal);
        out[k] = out[k].map((t) => (GridComposer.tonal(t) ? this.otherNote(t, notes) : t));
      } else if (r < 0.7 && spots.length > 1 && empty.length) {
        // a hit (not the first) moves to a step next to it
        const k = this.rng.pick(spots.slice(1));
        const to = [k - 1, k + 1].filter((x) => x > 0 && x < out.length && !GridComposer.sounds(out[x]).length);
        if (to.length) { const x = this.rng.pick(to); out[x] = out[k]; out[k] = []; }
      } else if (r < 0.9 && empty.length) {
        // a ghost: the lightest sound, softly, half the time
        const light = this.lightest(row);
        if (light) out[this.rng.pick(empty)] = [light, '%'];
      } else if (spots.length) {
        // an accent comes or goes
        const k = this.rng.pick(spots);
        out[k] = out[k].map((t, i) => (i === 0 && !GridComposer.isMark(t) ? (t[0] === t[0].toUpperCase() ? t[0].toLowerCase() : t[0].toUpperCase()) + t.slice(1) : t));
      }
    }
    return out;
  }

  // The break: the groove on its strong steps (the first and the middle, and the accents),
  // the kick, snare and the notes; hats and the rest out (unless there is nothing else).
  thin(row) {
    const w = row.length, mid = Math.floor(w / 2);
    const out = row.map(() => []);
    row.forEach((c, k) => {
      const s = GridComposer.sounds(c);
      if (!s.length) return;
      const strong = k === 0 || k === mid || s.some((t) => t[0] !== t[0].toLowerCase());
      if (!strong) return;
      const keep = s.filter((t) => 'ksca'.includes(GridComposer.letter(t)) || GridComposer.tonal(t));
      out[k] = keep.length ? keep : [];
    });
    if (!GridComposer.busy(out)) {
      const k = row.findIndex((c) => GridComposer.sounds(c).length);
      if (k >= 0) out[k] = GridComposer.sounds(row[k]).slice(0, 1);
    }
    return out;
  }

  // The fill: the groove, busier at its end: rolls (*) on the hits there, the snare (or
  // the sound heard most) in the empty steps of its last quarter; a melody climbs there.
  // real: a busier phrase of the code's own, which only gets a roll on its last hit.
  // Either way a fill ends in a roll.
  fill(row, material, real = false) {
    const w = row.length;
    const out = GridComposer.copy(row);
    const from = Math.floor(w / 2), last = Math.max(from, w - Math.ceil(w / 4));
    const notes = this.notesOf(material);
    const tonalTok = GridComposer.sounds(row.flat()).find(GridComposer.tonal);
    const drum = this.fillSound(row);
    let rolls = 0;
    for (let k = from; k < w && !real; k++) {
      const s = GridComposer.sounds(out[k]);
      if (s.length && !out[k].includes('*') && this.rng.chance(0.5)) { out[k].push('*'); rolls++; }
      else if (!s.length && k >= last) {
        if (tonalTok) out[k] = [this.otherNote(tonalTok, notes, 2)];
        else if (drum) out[k] = [drum];
      }
    }
    if (!rolls) {
      const k = [...Array(w).keys()].reverse().find((x) => GridComposer.sounds(out[x]).length);
      if (k != null && !out[k].includes('*')) out[k].push('*');
    }
    return out;
  }

  // A motif: the phrase moved along the mode, every note by the same step (up 2, 3 or 4
  // degrees, or down 1: the melody changes key-degree, as in SAW or Analord); a phrase with
  // no notes gets its accents moved and a ghost instead.
  motif(row, material, step = null) {
    if (!row.some((c) => c.some(GridComposer.tonal))) return this.vary(this.vary(row, material), material);
    const s = step != null ? step : this.rng.pick([2, 3, 4, -1]);
    return row.map((c) => c.map((t) => (GridComposer.tonal(t) ? this.otherNote(t, {}, s) : t)));
  }

  // The phrases in the order heard, n of them: groove, variation, then (n > 4) the groove
  // changed a little, a motif, the variation changed...; the break and the fill last (n = 2:
  // groove and, calm, its variation, or the fill).
  // A melody (o: role, genre, section, energy) is also shaped (Melody): the motifs become,
  // as often as the genre and the part of the music are complex, one of the genre's
  // transforms (an inversion, a rotation, a leap, a fragment...), and the rows pair up as
  // question and answer (the first of a pair stops away from home, the second comes home).
  phrases(groove, variation, fill, n, material, calm, o = {}) {
    const C = GridComposer;
    const melodic = Melody.ON && ['lead', 'keys', 'texture', 'bass'].includes(o.role) && groove.some((c) => c.some(C.tonal));
    const cx = melodic ? Melody.complexity(o.genre, o.section, o.energy) : 0;
    const free = melodic && o.role !== 'bass'; // the bass is only given its cadences
    this.transforms = [];
    const shaped = (row, chance) => {
      if (!free || !this.rng.chance(chance)) return row;
      const t = Melody.transform(row, o.genre, this.rng);
      if (C.key(t.row) === C.key(row)) return row;
      this.transforms.push(t.name);
      return t.row;
    };
    if (n <= 2) return [C.copy(groove), calm ? C.copy(variation) : C.copy(fill)];
    const middle = [C.copy(groove), C.copy(variation)];
    const step = this.rng.pick([2, 3, 4, -1]);
    // the motif rows develop (M3): each one is the one before, transformed, so the motif
    // grows through the grid (the first is the groove moved along the mode, as before)
    let dev = null, first = null;
    const develop = (base) => {
      const from = dev || this.motif(base, material, step);
      const row = dev ? shaped(from, Math.min(1, cx * 1.3)) : shaped(from, cx);
      if (!first) first = row;
      dev = row;
      return row;
    };
    for (let k = 2; middle.length < n - 2; k++) {
      const m = k % 4;
      if (m === 2) middle.push(shaped(this.vary(groove, material), cx * 0.5));
      else if (m === 3) middle.push(develop(groove));
      else if (m === 0) middle.push(shaped(this.vary(variation, material), cx * 0.5));
      else middle.push(develop(variation));
    }
    // and now and then the motif comes back, as it was, at the end of the middle
    if (free && first && dev !== first && middle.length >= 6 && this.rng.chance(0.3 + 0.3 * cx)) {
      middle[middle.length - 1] = C.copy(first);
      this.transforms.push('back');
    }
    // a small box (4 rows) has no motif rows: its variation is the one that changes
    if (middle.length <= 2) middle[1] = shaped(middle[1], cx * 0.8);
    // question and answer: simpler music shapes its phrases more (BoC, dub), complex music
    // leaves them open more often (Autechre)
    if (melodic) {
      const pairs = 0.85 - 0.5 * cx;
      for (let y = 1; y < middle.length; y++) {
        if (!this.rng.chance(pairs)) continue;
        middle[y] = y % 2 ? Melody.cadence(middle[y], false) : Melody.cadence(middle[y], true, this.rng);
      }
    }
    return middle.concat([this.thin(groove), C.copy(fill)]).slice(0, n);
  }

  // The lightest sound of a phrase (a hat, a perc), or its least heard one.
  lightest(row) {
    const s = GridComposer.sounds(row.flat()).filter((t) => !GridComposer.tonal(t)).map(GridComposer.letter);
    if (!s.length) return null;
    return ['h', 'p'].find((l) => s.includes(l)) || s.sort((a, b) => s.filter((x) => x === a).length - s.filter((x) => x === b).length)[0];
  }

  // The sound a drum fill rolls on: the snare, else the most heard sound but the kick.
  fillSound(row) {
    const s = GridComposer.sounds(row.flat()).filter((t) => !GridComposer.tonal(t)).map(GridComposer.letter);
    if (s.includes('s')) return 's';
    const n = {};
    for (const l of s) if (l !== 'k') n[l] = (n[l] || 0) + 1;
    const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : s[0] || null;
  }

  // Every tonal token of the material, by sound: { letter: ['a3', "a5'", ...] }.
  notesOf(material) {
    const out = {};
    for (const c of material.cells) for (const t of GridComposer.sounds(c)) {
      if (!GridComposer.tonal(t)) continue;
      const l = GridComposer.letter(t);
      (out[l] = out[l] || []).push(t);
    }
    return out;
  }

  // Another note for a tonal token: one the sound played (more often the one after it in
  // its melody), or `step` degrees up or down the mode. The accent stays.
  otherNote(t, notes, step = null) {
    const l = GridComposer.letter(t);
    const own = (notes[l] || []).map((x) => x.slice(1));
    const body = t.slice(1);
    const others = [...new Set(own)].filter((x) => x !== body);
    let next;
    if (step == null && others.length && this.rng.chance(0.65)) {
      const at = own.indexOf(body);
      next = at >= 0 && own[at + 1] && own[at + 1] !== body ? own[at + 1] : this.rng.pick(others);
    } else {
      const m = /^([1-7])(['’,]*)$/.exec(body);
      if (!m) return t;
      const oct = (m[2].match(/['’]/g) || []).length - (m[2].match(/,/g) || []).length;
      const d = +m[1] - 1 + (step != null ? step : this.rng.pick([-2, -1, 1, 2]));
      const o = Math.max(-2, Math.min(2, oct + Math.floor(d / 7)));
      next = String((((d % 7) + 7) % 7) + 1) + (o > 0 ? "'".repeat(o) : ','.repeat(-o));
    }
    return t[0] + next;
  }

  // Each sound of the material in the rows: one that none of them plays goes on a silent
  // step (of the fill first, then the variation, the break, the groove), else next to a
  // sound alone in its step. One that finds no room stays out of the grid. -> letters used
  cover(rows, material) {
    const has = new Set(rows.flatMap((r) => GridComposer.sounds(r.flat()).map(GridComposer.letter)));
    const first = {};
    for (const c of material.cells) for (const t of GridComposer.sounds(c)) if (!first[GridComposer.letter(t)]) first[GridComposer.letter(t)] = t;
    const last = rows.length - 1;
    const order = [last, ...rows.keys()].filter((r, i, a) => a.indexOf(r) === i && (r > 0 || rows.length === 1)).concat(rows.length > 1 ? [0] : []);
    const room = [];
    for (const n of [0, 1]) for (const r of order) rows[r].forEach((c, k) => { if (k > 0 && GridComposer.sounds(c).length === n) room.push([r, k]); });
    for (const [l, t] of Object.entries(first)) {
      if (has.has(l) || !room.length) continue;
      const [r, k] = room.shift();
      rows[r][k] = GridComposer.sounds(rows[r][k]).concat([t]);
      has.add(l);
    }
    return [...has];
  }

  // ───── the crossword ─────

  // A vertical sequence, H cells: a phrase of the code that long (one of the most heard, now
  // and then another), sometimes moved along the mode or changed a little; for drums now and
  // then a fill going down the column.
  vertical(material, H, role) {
    const C = GridComposer;
    const win = C.windows(material.cells, H, 1);
    if (!win.length) return null;
    const top = win.slice(0, 5);
    let col = C.copy(this.rng.weighted(top.map((x) => [x.row, x.n + 0.5])));
    const r = this.rng.float(0, 1);
    if (r < 0.25) col = this.motif(col, material);
    else if (r < 0.45) col = this.vary(col, material);
    else if (r < 0.6 && (role === 'drums' || role === 'perc')) col = this.fill(col, material);
    return col;
  }

  // Which columns are vertical sequences: 1 to 3 of them (about one in four), never the first
  // of a drum or bass box (its downbeat stays the groove's).
  columns(W, role) {
    const keepFirst = (role === 'drums' || role === 'bass') && W > 2;
    const spots = [...Array(W).keys()].filter((x) => !(keepFirst && x === 0));
    const k = Math.max(1, Math.min(3, spots.length, this.rng.int(1, Math.max(1, Math.floor(W / 4)))));
    return this.rng.shuffle(spots).slice(0, k).sort((a, b) => a - b);
  }

  // The moves, drawn anew: @> at the top left (now and then @v, when the first column is a
  // vertical sequence). Every row gets a way into a column, on one of its crossings: a ? (on
  // along the row, back, down or up the column, by chance) or a v / ^. Every column gets a way
  // out into a row (a ?, or a > / <), and now and then one more. So the cursor is never shut
  // in a row or a column; where the turns are is new for every grid.
  // -> pre[y][x] ('' where the cursor goes straight on)
  moves(W, H, cols, genre) {
    const pre = Array.from({ length: H }, () => new Array(W).fill(''));
    pre[0][0] = cols[0] === 0 && this.rng.chance(0.3) ? '@v' : '@>';
    const chance = GridComposer.CHANCE[genre] != null ? GridComposer.CHANCE[genre] : 0.55;
    const freeIn = (c) => [...Array(H).keys()].filter((y) => !pre[y][c]);
    const out = () => (this.rng.chance(0.7) ? '>' : '<');
    // a way into a column on every row (with one column only, a ?: it is a way out too)
    for (let y = 0; y < H; y++) {
      const opts = cols.filter((c) => !pre[y][c]);
      if (!opts.length) continue;
      pre[y][this.rng.pick(opts)] = cols.length === 1 || this.rng.chance(chance) ? '?' : this.rng.pick(['v', '^']);
    }
    // a way out of every column, and now and then one more
    for (const c of cols) {
      const ways = [...Array(H).keys()].filter((y) => /^[?<>]/.test(pre[y][c]));
      if (!ways.length) {
        const f = freeIn(c);
        if (f.length) pre[this.rng.pick(f)][c] = out();
        else { const vs = [...Array(H).keys()].filter((k) => /^[v^]$/.test(pre[k][c])); if (vs.length) pre[this.rng.pick(vs)][c] = '?'; }
      }
      if (H >= 4 && this.rng.chance(0.5)) { const f = freeIn(c); if (f.length) pre[this.rng.pick(f)][c] = out(); }
    }
    return pre;
  }

  // How a grid plays from its start (512 steps, as heard, with its seed):
  // -> { ok, fails, score, rows (rows heard whole), cols (vertical sequences heard whole), cover }
  // W, H: its box; cols: its vertical sequences.
  check(text, material, semente, letters, W = null, H = null, cols = []) {
    const sounds = {};
    for (const l of letters) sounds[l] = l;
    let g;
    try { g = Grid.parse('grelha', text, sounds, { semente }); } catch (e) { return { ok: false, fails: ['parse: ' + e.message], score: -1e9 }; }
    W = W || g.w; H = H || g.h;
    const N = GridComposer.STEPS;
    const { hits, path } = Grid.walk(g, Grid.init(g), N);
    const fails = [];
    // every sound heard in the first 256 steps (as GridGen.health, live, will ask)
    const heard = new Set();
    for (const hit of hits) if (hit.k < 256) for (const x of hit.cell.hits) heard.add(x.letter);
    const missing = letters.filter((l) => !heard.has(l));
    if (missing.length) fails.push('sem ' + missing.join(''));
    // rows and columns heard whole (a stay of a row's length in a row, of a column's down
    // or up a column), how much of the grid is visited, never shut in one row
    const pos = path.map((q) => q[0]);
    const rowWhole = new Set(), colWhole = new Set(), seen = new Set(), late = new Set();
    let inRow = 0, inCol = 0;
    for (let k = 0; k < N; k++) {
      const [x, y] = pos[k];
      seen.add(x + ',' + y);
      if (k >= N / 2) late.add(y);
      const prev = k ? pos[k - 1] : null;
      inRow = prev && prev[1] === y && prev[0] !== x ? inRow + 1 : 1;
      inCol = prev && prev[0] === x && prev[1] !== y ? inCol + 1 : 1;
      if (inRow >= W) rowWhole.add(y);
      if (inCol >= H && cols.includes(x)) colWhole.add(x);
    }
    const cover = seen.size / (g.w * g.h);
    if (rowWhole.size < Math.min(H, 2)) fails.push('linhas');
    if (cols.length && !colWhole.size) fails.push('colunas');
    if (H > 1 && late.size < 2) fails.push('preso');
    if (cover < 0.5) fails.push('pouco');
    // density and silence as the code's
    const on = new Set(hits.map((x) => x.k));
    const dens = on.size / N;
    const want = material.cells.filter((c) => GridComposer.sounds(c).length).length / material.cells.length;
    if (dens < want * 0.5 || dens > Math.max(0.12, want * 2)) fails.push('densidade');
    let gap = 0, longest = 0;
    for (let k = 0; k < N; k++) { if (on.has(k)) gap = 0; else longest = Math.max(longest, ++gap); }
    if (longest > Math.max(GridComposer.longestRest(material.cells), W) + 2) fails.push('silêncio');
    const score = -fails.length * 10 + 3 * rowWhole.size / H + 2 * colWhole.size / Math.max(1, cols.length) + 2 * cover - Math.abs(dens - want) / Math.max(want, 0.05);
    return { ok: !fails.length, fails, score, rows: rowWhole.size, cols: colWhole.size, cover };
  }

  // A grid from the material. o: { role, genre, energy, section, W, H (a given box), fresh
  // (another of its phrases may lead), semente (the seed the grid will play with; else one is
  // chosen), tries }
  // -> { rows (text), w, h, semente, letters (the sounds it plays), fails, shape } or null
  // (the material plays nothing)
  compose(material, o = {}) {
    const C = GridComposer;
    const cells = material.cells;
    if (!cells.some((c) => C.sounds(c).length)) return null;
    const slow = material.passo >= 1;
    // the code's own cycle, when it is an odd one, stays its own (3 -> 6)
    const p = C.period(cells);
    const own = slow ? null : p && p >= 5 && p <= 7 ? p : p === 3 ? 6 : null;
    const calm = C.CALM.includes(o.section) || (o.energy != null && o.energy < 0.3);
    const sh = this.shape(cells, o, own, slow);
    let win = C.windows(cells, sh.W, slow ? 1 : 4);
    while (!win.length && sh.W > 2 && !o.W) { sh.W = Math.max(2, Math.floor(sh.W / 2)); win = C.windows(cells, sh.W, slow ? 1 : 4); }
    if (!win.length) return null;
    const { W, H } = sh;
    let best = null;
    const tries = o.tries || 40;
    for (let t = 0; t < tries; t++) {
      // the horizontal sequences: the groove (on a new piece, now and then another of the
      // code's own), the variation (what followed it, the next most heard, or the groove
      // changed), the fill; the rows are their variations, H of them
      const gi = o.fresh && win.length > 1 && this.rng.chance(0.5) ? this.rng.int(1, Math.min(2, win.length - 1)) : 0;
      const groove = win[gi].row;
      const others = win.filter((x, i) => i !== gi);
      const after = [];
      for (let k = 0; k < W; k++) after.push(cells[(win[gi].at + W + k) % cells.length].slice());
      const next = C.busy(after) && C.key(after) !== C.key(groove) ? after : null;
      const r = this.rng.float(0, o.fresh ? 1.4 : 1);
      const variation = next && r < 0.7 ? next : others.length && r < 0.9 ? others[0].row : this.vary(groove, material);
      const busier = others.slice(1).filter((x) => C.busy(x.row) > C.busy(groove)).sort((a, b) => C.busy(b.row) - C.busy(a.row))[0];
      const fill = busier && this.rng.chance(0.6) ? this.fill(busier.row, material, true) : this.fill(groove, material);
      const rows = this.phrases(groove, variation, fill, H, material, calm, o);
      // the vertical sequences, written down their columns across the rows
      const cols = this.columns(W, o.role);
      for (const c of cols) {
        const v = this.vertical(material, H, o.role);
        if (v) for (let y = 0; y < H; y++) rows[y][c] = v[y].slice();
      }
      // no two rows the same
      for (let y = 1; y < rows.length; y++) {
        for (let k = 0; k < 6 && rows.slice(0, y).some((x) => C.key(x) === C.key(rows[y])); k++) rows[y] = this.vary(rows[y], material);
      }
      const letters = this.cover(rows, material);
      const pre = this.moves(W, H, cols, o.genre);
      const text = rows.map((row, y) => row.map((c, x) => (pre[y][x] + C.text(c)) || '.').join(' '));
      const semente = o.semente != null ? o.semente : this.rng.int(1, 99999);
      const c = this.check(text, material, semente, letters, W, H, cols);
      if (!best || c.score > best.score) best = { rows: text, w: W, h: H, semente, letters, fails: c.fails, score: c.score, heard: { rows: c.rows, cols: c.cols, cover: c.cover }, shape: { W, H, odd: sh.odd, cols }, transforms: this.transforms.slice() };
      if (c.ok && t >= 8) break;
    }
    return best;
  }
};
