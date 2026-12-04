import { Grid } from '../lang/Grid.js';

// GridComposer: writes a layer's grid from what its code played, as sequences.
//   rows      horizontal phrases, each one the code's own material, W cells long:
//               0 groove     what it played most
//               1 variation  the phrase that followed the groove in the code (its bar's
//                            second half), another of its phrases, or the groove changed
//               2 break      the groove thinned to its strong steps
//               3 fill       its busiest phrase, or the groove with rolls
//   columns   vertical phrases: at its junction a row sometimes turns down (v%%: a quarter
//             of its passes) and the cursor plays down that column (the other rows' cells
//             at that place: a roll, a stutter) until an exit turns it right into another
//             row (>% half the time on the next row, > on the one after)
// So each phrase loops while its junction doesn't turn (four times on average; the fill
// twice), and the phrases follow one another by chance. The rows of each role
// have their own length (drums and bass 8, lead 7, perc and keys 6, texture 5; or the
// code's own cycle when it is an odd one), so the layers phase against each other.
// Each try is walked 512 steps exactly as it will play (the same seed) and checked: every
// row heard, every sound heard, the groove at least a fifth of the time, each phrase heard
// whole on average (the groove twice), no silence longer than the code's own, the code's
// density. The best try that passes is kept.
//
// The material: { cells: [[token]] (one list per step: 'K', 'h', 'a3', "c5'", '*', '%'),
// passo (beats a step) } (a pattern's "// frases:", PatternLoader.cells).
export class GridComposer {
  static WIDTH = { drums: 8, perc: 6, bass: 8, lead: 7, keys: 6, texture: 5 };
  // how often each row's junction turns down: a quarter of its passes, the fill's half
  static TURN = ['%%', '%%', '%%', '%'];
  static STEPS = 512;

  constructor(rng) { this.rng = rng; }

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
    const order = [3, 1, 2, 0].filter((r) => r < rows.length);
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

  // ───── the grid ─────

  // The grid's text rows: the phrases, the junctions and exits, the start, maybe a ?.
  build(rows, chaos) {
    const h = rows.length, w = rows[0].length;
    const pre = rows.map((r) => r.map(() => ''));
    // junction columns: the groove's at its end (a turnaround); the others' where the
    // cells below them sound (the column is heard as a phrase)
    const col = [w - 1];
    for (let r = 1; r < h; r++) {
      let best = null;
      for (let x = 0; x < w; x++) {
        if (col.includes(x)) continue;
        let s = this.rng.float(0, 1.5);
        for (let d = 1; d <= 2; d++) if (GridComposer.sounds(rows[(r + d) % h][x]).length) s += 1;
        if (!best || s > best.s) best = { x, s };
      }
      col.push(best ? best.x : (col[r - 1] + 1) % w);
    }
    const turns = h >= 4 ? GridComposer.TURN : h === 3 ? ['%%', '%%', '%'] : ['%%', '%'];
    for (let r = 0; r < h; r++) {
      pre[r][col[r]] = 'v' + turns[r];
      const a = (r + 1) % h, b = (r + 2) % h;
      if (h >= 3) { pre[a][col[r]] = '>%'; pre[b][col[r]] = '>'; } else pre[a][col[r]] = '>';
    }
    pre[0][0] = '@>';
    // a ? in the fill now and then (it may play it backwards, or up or down a column)
    if (chaos && h >= 3) {
      const r = h - 1;
      const spots = [...Array(w).keys()].filter((x) => !pre[r][x] && !col.includes(x));
      if (spots.length) pre[r][this.rng.pick(spots)] = '?';
    }
    return rows.map((row, y) => row.map((c, x) => (pre[y][x] + GridComposer.text(c)) || '.').join(' '));
  }

  // How a grid plays from its start (STEPS steps, as heard): -> { ok, fails, score }
  check(text, material, semente, letters) {
    const sounds = {};
    for (const l of letters) sounds[l] = l;
    let g;
    try { g = Grid.parse('grelha', text, sounds, { semente }); } catch (e) { return { ok: false, fails: ['parse: ' + e.message], score: -1e9 }; }
    const N = GridComposer.STEPS;
    const { hits, path } = Grid.walk(g, Grid.init(g), N);
    const fails = [];
    // every sound heard
    const heard = new Set();
    for (const hit of hits) for (const x of hit.cell.hits) heard.add(x.letter);
    const missing = letters.filter((l) => !heard.has(l));
    if (missing.length) fails.push('sem ' + missing.join(''));
    // every row heard; the groove a fifth of the time or more; each phrase whole on average
    const share = new Array(g.h).fill(0);
    const stays = Array.from({ length: g.h }, () => []);
    let run = 0;
    for (let k = 0; k < N; k++) {
      const y = path[k][0][1];
      share[y]++;
      run++;
      if (k === N - 1 || path[k + 1][0][1] !== y) { if (run >= 2) stays[y].push(run); run = 0; }
    }
    for (let y = 0; y < g.h; y++) {
      if (!share[y]) { fails.push(`linha ${y + 1} nunca`); continue; }
      const mean = stays[y].length ? stays[y].reduce((a, b) => a + b, 0) / stays[y].length : 0;
      if (mean < g.w * (y === 0 ? 2 : 1)) fails.push(`linha ${y + 1} curta`);
    }
    if (share[0] / N < 0.2) fails.push('groove pouco');
    // density and silence as the code's
    const on = new Set(hits.map((x) => x.k));
    const dens = on.size / N;
    const want = material.cells.filter((c) => GridComposer.sounds(c).length).length / material.cells.length;
    if (dens < want * 0.5 || dens > Math.max(0.12, want * 2)) fails.push('densidade');
    let gap = 0, longest = 0;
    for (let k = 0; k < N; k++) { if (on.has(k)) gap = 0; else longest = Math.max(longest, ++gap); }
    if (longest > Math.max(GridComposer.longestRest(material.cells), g.w) + 2) fails.push('silêncio');
    const score = -fails.length * 10 - Math.abs(share[0] / N - 0.4) * 4 - Math.abs(dens - want) / Math.max(want, 0.05);
    return { ok: !fails.length, fails, score };
  }

  // A grid from the material. o: { role, genre, fresh (another of its phrases may lead),
  // semente (the seed the grid will play with; else one is chosen), tries }
  // -> { rows (text), w, h, semente, letters (the sounds it plays), fails } or null (the
  // material plays nothing)
  compose(material, o = {}) {
    const cells = material.cells;
    if (!cells.some((c) => GridComposer.sounds(c).length)) return null;
    const slow = material.passo >= 1;
    // the row's length: the role's, or the code's own cycle when it is an odd one (twice a
    // short one: 3 -> 6; a row never shorter than the grid is high)
    const p = GridComposer.period(cells);
    const w = slow ? 4 : p && p >= 5 && p <= 7 ? p : p === 3 ? 6 : GridComposer.WIDTH[o.role] || 6;
    const h = slow ? 3 : 4;
    const win = GridComposer.windows(cells, w, slow ? 1 : 4);
    if (!win.length) return null;
    const chaos = ['ae', 'idm', 'glitch'].includes(o.genre) ? 0.6 : 0.3;
    let best = null;
    const tries = o.tries || 24;
    for (let t = 0; t < tries; t++) {
      // the phrases: the groove (on a new piece, now and then another of the code's own),
      // the variation (the next most heard, or the groove varied), the break, the fill
      const gi = o.fresh && win.length > 1 && this.rng.chance(0.5) ? this.rng.int(1, Math.min(2, win.length - 1)) : 0;
      const groove = win[gi].row;
      const others = win.filter((x, i) => i !== gi);
      const after = [];
      for (let k = 0; k < w; k++) after.push(cells[(win[gi].at + w + k) % cells.length].slice());
      const next = GridComposer.busy(after) && GridComposer.key(after) !== GridComposer.key(groove) ? after : null;
      const r = this.rng.float(0, o.fresh ? 1.4 : 1);
      const variation = next && r < 0.7 ? next : others.length && r < 0.9 ? others[0].row : this.vary(groove, material);
      const busier = others.slice(1).filter((x) => GridComposer.busy(x.row) > GridComposer.busy(groove)).sort((a, b) => GridComposer.busy(b.row) - GridComposer.busy(a.row))[0];
      const fill = busier && this.rng.chance(0.6) ? this.fill(busier.row, material, true) : this.fill(groove, material);
      const rows = [GridComposer.copy(groove), GridComposer.copy(variation), this.thin(groove), GridComposer.copy(fill)].slice(0, h);
      // no two rows the same
      for (let r = 1; r < h; r++) {
        for (let k = 0; k < 6 && rows.slice(0, r).some((x) => GridComposer.key(x) === GridComposer.key(rows[r])); k++) rows[r] = this.vary(rows[r], material);
      }
      const letters = this.cover(rows, material);
      const text = this.build(rows, this.rng.chance(chaos));
      const semente = o.semente != null ? o.semente : this.rng.int(1, 99999);
      const c = this.check(text, material, semente, letters);
      if (!best || c.score > best.score) best = { rows: text, w, h, semente, letters, fails: c.fails, score: c.score };
      if (c.ok && t >= 3) break;
    }
    return best;
  }
};
