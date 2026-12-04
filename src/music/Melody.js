import { MathUtil } from '../core/MathUtil.js';

// Melody: how the melodies are shaped, by genre and by the part of the music (Entregas\
// plano-melodias.md, M1 and M2). Nothing here comes back later: every grid draws its own
// (no theme per set: the radio is always something new).
//
//   complexity  0..1 from the genre (dub 0.15 ... idm 0.85) × the section (calm parts lower,
//               tension / surge / peak higher) × the energy
//   transforms  a phrase (a row of grid cells) changed as a whole, keeping its rhythm:
//     invert    the intervals upside down around its first note (Aphex's counter-lines)
//     retro     its notes backwards
//     rotate    its notes moved round by 1-2 places over the same rhythm (Autechre)
//     leap      one or two notes an octave or a fifth up (Aphex, Analord)
//     ornament  a quick neighbour note, softly, on the empty step before a note
//     fragment  only its first 2-3 notes, then breath (BoC)
//     answer    its last note comes home (the chord's root); question: it stops away (5th, 2nd)
//   and (M3) the ones that change its rhythm or its order:
//     augment   its first half stretched over the whole row (twice as slow: BoC, dub)
//     diminish  its notes twice as fast, the phrase twice in the row
//     displace  the whole phrase 1-2 steps later, round the row (dub's off-beat, Efdemin)
//     extend    one more note after its last, going on the way it went
//     permute   two of its notes swap places (Autechre)
//     euclid    its notes spread evenly over the row (a euclidean rhythm, Autechre)
//     group     its first 3 or 5 notes over and over, across the row's pulse (Drukqs)
//   develop     a grid's motif rows are a chain: each one the one before, transformed (a
//               motif that grows through the grid), and now and then the motif comes back.
//   reading     a lead or keys line reads its degrees from the chord (it moves with every
//               chord change, as written) or from the key, with its strong beats drawn to the
//               chord (it stays where it is and the harmony moves under it: voice leading).
//               Drawn per grid, more often from the key where the chords move (space, idm).
// Each genre has the transforms it likes (Aphex: leaps, ornaments, inversions; BoC:
// fragments, answers; Autechre: rotations, retrogrades, inversions; dub: almost nothing).
export class Melody {
  static ON = true; // off: the grids as before (for A/B measurements)

  static GENRE = { acid: 0.55, dub: 0.15, space: 0.3, idm: 0.85 };
  static SECTION = { sparse: 0.6, drift: 0.7, suspense: 0.7, release: 0.75, collapse: 0.6, build: 1, dread: 1, tension: 1.25, surge: 1.3, peak: 1.2 };

  static LIKES = {
    acid: { leap: 3, ornament: 2, invert: 2, answer: 2, extend: 1.5, displace: 1, rotate: 1, permute: 0.5, retro: 0.5, fragment: 0.5 },
    dub: { answer: 3, fragment: 2, displace: 1.5, augment: 1, invert: 0.5 },
    space: { fragment: 3, answer: 3, augment: 2, extend: 1, leap: 1, invert: 1, displace: 0.5, ornament: 0.5 },
    idm: { rotate: 3, permute: 2, euclid: 2, group: 2, invert: 2, retro: 2, leap: 2, displace: 1.5, ornament: 1.5, diminish: 1, extend: 0.5, fragment: 0.5, answer: 0.5 },
  };

  // The names heard in the radio's log.
  static NAMES = {
    invert: 'inversão', retro: 'retrógrado', rotate: 'rotação', leap: 'salto', ornament: 'ornamento', fragment: 'fragmento',
    answer: 'resposta', augment: 'aumentação', diminish: 'diminuição', displace: 'deslocamento', extend: 'extensão',
    permute: 'permutação', euclid: 'euclidiano', group: 'agrupamento', back: 'o motivo volta',
  };

  // How often a lead / keys line reads its degrees from the key (voice leading).
  static KEY_READ = { acid: 0.25, dub: 0.4, space: 0.55, idm: 0.5 };

  static complexity(genre, section, energy = 0.5) {
    const g = Melody.GENRE[genre] != null ? Melody.GENRE[genre] : 0.5;
    const s = Melody.SECTION[section] || 1;
    const e = MathUtil.clamp(energy == null ? 0.5 : energy, 0, 1);
    return MathUtil.clamp(g * s * (0.8 + 0.4 * e), 0, 1);
  }

  // ───── tokens ─────

  static tonal(t) { return /^[a-zA-Z][1-7]/.test(t); }

  // 'a5'' -> { head: 'a', deg: 4 (0-based, octaves added), rest: '' }
  static parse(t) {
    const m = /^([a-zA-Z])([1-7])(['’,]*)(.*)$/.exec(t);
    if (!m) return null;
    const oct = (m[3].match(/['’]/g) || []).length - (m[3].match(/,/g) || []).length;
    return { head: m[1], deg: +m[2] - 1 + 7 * oct, rest: m[4] };
  }

  static format(p) {
    const d = MathUtil.clamp(p.deg, -14, 20);
    const o = Math.floor(d / 7);
    return p.head + String(MathUtil.mod(d, 7) + 1) + (o > 0 ? "'".repeat(o) : ','.repeat(-o)) + p.rest;
  }

  // The tonal tokens of a row: [{ k (step), i (index in the cell), p (parsed) }]
  static notes(row) {
    const out = [];
    row.forEach((c, k) => c.forEach((t, i) => { if (Melody.tonal(t)) { const p = Melody.parse(t); if (p) out.push({ k, i, p }); } }));
    return out;
  }

  static copy(row) { return row.map((c) => c.slice()); }

  static put(row, n, p) { row[n.k][n.i] = Melody.format(p); }

  // ───── the transforms (each returns a new row, the rhythm kept) ─────

  static invert(row) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    if (ns.length < 2) return out;
    const d0 = ns[0].p.deg;
    for (const n of ns) Melody.put(out, n, Object.assign({}, n.p, { deg: 2 * d0 - n.p.deg }));
    return out;
  }

  static retro(row) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    ns.forEach((n, j) => Melody.put(out, n, Object.assign({}, n.p, { deg: ns[ns.length - 1 - j].p.deg })));
    return out;
  }

  static rotate(row, by = 1) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    if (ns.length < 2) return out;
    ns.forEach((n, j) => Melody.put(out, n, Object.assign({}, n.p, { deg: ns[MathUtil.mod(j + by, ns.length)].p.deg })));
    return out;
  }

  static leap(row, rng) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    if (!ns.length) return out;
    const count = ns.length > 3 && rng.chance(0.5) ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const n = rng.pick(ns.slice(1).length ? ns.slice(1) : ns);
      Melody.put(out, n, Object.assign({}, n.p, { deg: n.p.deg + (rng.chance(0.6) ? 7 : 4) }));
    }
    return out;
  }

  static ornament(row, rng) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    const spots = ns.filter((n) => n.k > 0 && !row[n.k - 1].some((t) => t !== '%' && t !== '*'));
    if (!spots.length) return out;
    const n = rng.pick(spots);
    out[n.k - 1] = [Melody.format(Object.assign({}, n.p, { head: n.p.head.toLowerCase(), deg: n.p.deg + (rng.chance(0.6) ? 1 : -1), rest: '' })), '%'];
    return out;
  }

  static fragment(row, rng) {
    const ns = Melody.notes(row);
    if (ns.length < 4) return Melody.copy(row);
    const keep = rng.int(2, 3), cut = ns[keep].k;
    return row.map((c, k) => (k >= cut ? c.filter((t) => !Melody.tonal(t)) : c.slice()));
  }

  // The last note home (question = false) or away from it (question = true).
  static cadence(row, question = false, rng = null) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    if (!ns.length) return out;
    const last = ns[ns.length - 1], o = Math.floor(last.p.deg / 7);
    const to = question ? (rng && rng.chance(0.5) ? 1 : 4) : 0;
    Melody.put(out, last, Object.assign({}, last.p, { deg: 7 * o + to }));
    return out;
  }

  static answer(row) { return Melody.cadence(row, false); }

  // ───── rhythm and order (M3) ─────

  static busy(c) { return c.some((t) => t !== '%' && t !== '*'); }

  static augment(row) {
    const w = row.length, half = Math.ceil(w / 2);
    if (row.slice(0, half).filter(Melody.busy).length < 2) return Melody.copy(row);
    const out = row.map(() => []);
    for (let k = 0; k < half; k++) if (2 * k < w) out[2 * k] = row[k].slice();
    return out;
  }

  static diminish(row) {
    const w = row.length, half = Math.floor(w / 2);
    if (w < 4) return Melody.copy(row);
    const out = row.map(() => []);
    for (let k = 0; k < half; k++) out[k] = row[2 * k].slice();
    for (let k = half; k < w; k++) out[k] = out[k - half].slice();
    return out;
  }

  static displace(row, by = 1) {
    const w = row.length, out = row.map(() => []);
    row.forEach((c, k) => { out[MathUtil.mod(k + by, w)] = c.slice(); });
    return out;
  }

  static extend(row) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    if (ns.length < 2) return out;
    const a = ns[ns.length - 2].p, b = ns[ns.length - 1].p;
    const step = MathUtil.clamp(b.deg - a.deg, -2, 2) || 1;
    const empty = row.map((c, k) => k).filter((k) => k > ns[ns.length - 1].k && !Melody.busy(row[k]));
    if (!empty.length) return out;
    out[empty[0]] = [Melody.format({ head: b.head.toLowerCase(), deg: b.deg + step, rest: '' })];
    return out;
  }

  static permute(row, rng) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    const kinds = new Set(ns.map((n) => n.p.deg));
    if (kinds.size < 2) return out;
    for (let tries = 0; tries < 8; tries++) {
      const i = rng.int(0, ns.length - 1), j = rng.int(0, ns.length - 1);
      if (ns[i].p.deg === ns[j].p.deg) continue;
      Melody.put(out, ns[i], Object.assign({}, ns[i].p, { deg: ns[j].p.deg }));
      Melody.put(out, ns[j], Object.assign({}, ns[j].p, { deg: ns[i].p.deg }));
      return out;
    }
    return out;
  }

  // The k of n steps of an even (Bjorklund) rhythm, starting on the first.
  static euclidSteps(k, n) {
    const out = [];
    for (let i = 0; i < n; i++) if (Math.floor((i * k) / n) !== Math.floor(((i - 1) * k) / n) || i === 0) out.push(i);
    return out.slice(0, k);
  }

  static euclid(row) {
    const w = row.length;
    const cells = row.filter(Melody.busy);
    if (cells.length < 2 || cells.length >= w) return Melody.copy(row);
    const out = row.map(() => []);
    Melody.euclidSteps(cells.length, w).forEach((k, j) => { out[k] = cells[j].slice(); });
    return out;
  }

  static group(row, rng) {
    const out = Melody.copy(row), ns = Melody.notes(row);
    if (ns.length < 4) return out;
    const g = ns.length > 5 && rng.chance(0.5) ? 5 : 3;
    ns.forEach((n, j) => Melody.put(out, n, Object.assign({}, n.p, { deg: ns[j % g].p.deg })));
    return out;
  }

  // One of the genre's transforms, drawn by its likes. -> { name, row }
  static transform(row, genre, rng) {
    const likes = Melody.LIKES[genre] || Melody.LIKES.idm;
    const names = Object.keys(likes);
    const total = names.reduce((s, n) => s + likes[n], 0);
    let x = rng.float(0, total), name = names[0];
    for (const n of names) { x -= likes[n]; if (x <= 0) { name = n; break; } }
    const f = {
      invert: () => Melody.invert(row), retro: () => Melody.retro(row), rotate: () => Melody.rotate(row, rng.pick([1, 2, -1])),
      leap: () => Melody.leap(row, rng), ornament: () => Melody.ornament(row, rng), fragment: () => Melody.fragment(row, rng),
      answer: () => Melody.answer(row), augment: () => Melody.augment(row), diminish: () => Melody.diminish(row),
      displace: () => Melody.displace(row, rng.pick([1, 2, -1])), extend: () => Melody.extend(row), permute: () => Melody.permute(row, rng),
      euclid: () => Melody.euclid(row), group: () => Melody.group(row, rng),
    }[name];
    return { name, row: f() };
  }

  // Whether a grid's line reads its degrees from the key (drawn per grid, fixed by its name
  // and seed, so the loop stays the loop).
  static readsKey(genre, role, key) {
    if (!Melody.ON || !['lead', 'keys', 'texture'].includes(role)) return false;
    return Melody.hash(key) < (Melody.KEY_READ[genre] != null ? Melody.KEY_READ[genre] : 0.4);
  }

  // ───── layers that talk (M4) ─────
  // A melodic layer coming in while another plays may make its grid from the other's
  // phrases, in its own sound and register:
  //   answer   the other's phrase transformed (the genre's way), half a cycle later (in its
  //            gaps) and coming home: question and answer between two layers
  //   counter  the other's phrase upside down, two degrees under it (Aphex's counter-lines)
  //   bass     the bass plays the other's motif twice as slow, in its own register
  //   phase    the same phrase one step longer (12 against 13: Reich), the two on opposite
  //            sides; space and idm, in the calm parts
  static TALK = { acid: 0.35, dub: 0.25, space: 0.4, idm: 0.45 };
  static TALKERS = ['lead', 'keys', 'texture'];
  static TALK_NAMES = { answer: 'responde', counter: 'contramelodia', bass: 'o motivo aumentado no baixo', phase: 'phasing' };

  // The sound letter heard most in the notes of some cells (lower case), or null.
  static mainLetter(cells) {
    const n = {};
    for (const c of cells) for (const t of c) if (Melody.tonal(t)) n[t[0].toLowerCase()] = (n[t[0].toLowerCase()] || 0) + 1;
    const best = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : null;
  }

  // The mean octave of the notes of some cells.
  static register(cells) {
    const ns = Melody.notes(cells);
    return ns.length ? ns.reduce((s, x) => s + Math.floor(x.p.deg / 7), 0) / ns.length : 0;
  }

  // The cells' notes in another sound (its letter; the accents kept), moved by `shift`
  // degrees; other tokens (drums, marks) stay.
  static recast(cells, head, shift = 0) {
    const out = Melody.copy(cells);
    for (const n of Melody.notes(cells)) {
      const h = n.p.head === n.p.head.toUpperCase() ? head.toUpperCase() : head.toLowerCase();
      Melody.put(out, n, Object.assign({}, n.p, { head: h, deg: n.p.deg + shift }));
    }
    return out;
  }

  // Whether and how a layer talks to one already playing. own, other: their phrases (cells);
  // o: { genre, section, calm, otherRole, otherW (the other's grid row) }.
  // -> { kind, cells, W (a given grid width), H } or null
  static converse(role, own, other, o, rng) {
    if (!Melody.ON) return null;
    const head = Melody.mainLetter(own);
    if (!head || !Melody.notes(other).length) return null;
    const bass = role === 'bass' && ['lead', 'keys'].includes(o.otherRole);
    if (!bass && !(Melody.TALKERS.includes(role) && Melody.TALKERS.includes(o.otherRole))) return null;
    const chance = (Melody.TALK[o.genre] != null ? Melody.TALK[o.genre] : 0.3) * (o.calm ? 0.8 : 1.2);
    if (!rng.chance(chance)) return null;
    const shift = 7 * Math.round(Melody.register(own) - Melody.register(other));
    if (bass) return { kind: 'bass', cells: Melody.recast(Melody.augment(other), head, shift) };
    const phaseOk = o.calm && ['space', 'idm'].includes(o.genre) && o.otherW >= 3 && o.otherW <= 12 && other.length >= o.otherW;
    const kind = rng.weighted([['answer', 3], ['counter', ['acid', 'idm'].includes(o.genre) ? 2.5 : 1], ['phase', phaseOk ? 4 : 0]].filter((x) => x[1] > 0));
    if (kind === 'phase') {
      const cells = Melody.recast(other.slice(0, o.otherW), head, shift).concat([[]]);
      return { kind, cells, W: o.otherW + 1, H: 2 };
    }
    if (kind === 'counter') return { kind, cells: Melody.recast(Melody.invert(other), head, shift - 2) };
    const t = Melody.transform(other, o.genre, rng).row;
    const cells = Melody.cadence(Melody.displace(t, Math.floor(t.length / 2)), false);
    return { kind, cells: Melody.recast(cells, head, shift) };
  }

  // ───── expression (M5) ─────
  // Fixed per cell (by its key), so the loop plays the same way every time round.
  //   droop   a long note sags 20-40 cents at its end (BoC's tape)
  //   scoop   a note comes in from below (Aphex's bends into the note)
  //   swell   a long note's vibrato grows
  //   double  at the peak the lead is doubled an octave up, softly
  //   arps    the arpeggio a grid walks: root-3rd-5th-octave, or in 5s and 7s across the
  //           pulse (Drukqs), from an inversion, or with the 9th and 11th
  static EXPRESS = {
    acid: { droop: 0.1, scoop: 0.25, swell: 0.2, double: 0.5 },
    dub: { droop: 0.35, scoop: 0.05, swell: 0.3, double: 0.2 },
    space: { droop: 0.6, scoop: 0.05, swell: 0.5, double: 0.5 },
    idm: { droop: 0.2, scoop: 0.2, swell: 0.2, double: 0.4 },
  };
  static ARPS = {
    plain: [0, 2, 4, 7], five: [0, 2, 4, 7, 4], seven: [0, 2, 4, 6, 7, 4, 2], up: [2, 4, 7, 9], high: [4, 7, 9, 11],
    nine: [0, 4, 7, 8], eleven: [0, 2, 4, 8, 10, 8],
  };
  static ARP_LIKES = {
    acid: { plain: 3, five: 2, up: 1, nine: 0.5 },
    dub: { plain: 4, up: 1, nine: 1 },
    space: { plain: 2, nine: 3, eleven: 2, high: 1, five: 0.5 },
    idm: { five: 3, seven: 3, plain: 1, up: 1, high: 1, eleven: 1 },
  };
  static LINES = ['lead', 'keys', 'texture'];

  // A note's expression: { bend, swell } (SynthVoice note options) or null.
  // secs: how long the note is held (null: not known).
  static expression(genre, role, key, secs) {
    if (!Melody.ON || !Melody.LINES.includes(role)) return null;
    const e = Melody.EXPRESS[genre] || Melody.EXPRESS.idm;
    const h = (what) => Melody.hash(`${what}:${key}`);
    const out = {};
    const long = secs != null && secs >= 0.4;
    if (long && h('droop') < e.droop) out.bend = { cents: 20 + 20 * h('droop-c'), at: 'end' };
    else if (h('scoop') < e.scoop * 0.5) out.bend = { cents: 30 + 40 * h('scoop-c'), at: 'start' };
    if (secs != null && secs >= 0.6 && h('swell') < e.swell) out.swell = { rate: 4.5 + 1.5 * h('swell-r'), depth: 8 + 10 * h('swell-d') };
    return out.bend || out.swell ? out : null;
  }

  // Whether a grid's line is doubled an octave up (the lead, at the peak), drawn per grid.
  static doubles(genre, role, section, key) {
    if (!Melody.ON || role !== 'lead' || !['peak', 'surge'].includes(section)) return false;
    return Melody.hash('double:' + key) < (Melody.EXPRESS[genre] || Melody.EXPRESS.idm).double;
  }

  // The arpeggio a grid walks (steps over the chord's root), drawn per grid.
  static arp(genre, key) {
    if (!Melody.ON) return Melody.ARPS.plain;
    const likes = Melody.ARP_LIKES[genre] || Melody.ARP_LIKES.idm;
    const names = Object.keys(likes);
    let x = Melody.hash('arp:' + key) * names.reduce((s, n) => s + likes[n], 0);
    for (const n of names) { x -= likes[n]; if (x <= 0) return Melody.ARPS[n]; }
    return Melody.ARPS[names[0]];
  }

  // ───── the additive process (M4, Reich) ─────
  // A line coming in now and then builds up note by note: each row of its grid starts with its
  // first note only and gains notes every 2 bars, the whole phrase in 4 steps (8 bars). The
  // arrows (the cursor's way) stay as they are.
  static ADDITIVE = { space: 0.35, idm: 0.3, dub: 0.2, acid: 0.15 };
  static ADD_STEPS = 4;

  static cellPrefix(cell) { return /^@?(?:[><^v?]%*)?/.exec(cell)[0]; }
  static cellSounds(cell) { const b = cell.slice(Melody.cellPrefix(cell).length).replace(/[%*]+$/, ''); return b && b !== '.'; }

  // Whether a line comes in this way.
  static additive(genre, role, rng) {
    return Melody.ON && Melody.LINES.includes(role) && rng.chance(Melody.ADDITIVE[genre] != null ? Melody.ADDITIVE[genre] : 0.2);
  }

  // The grid's cells (rows of cell texts) at step `k` of `n`: in each row, its first
  // ceil(notes * k / n) cells with sounds kept (at least one), the rest silent (their arrows
  // kept).
  static additiveCells(cells, k, n = Melody.ADD_STEPS) {
    return cells.map((row) => {
      const on = row.map((c, x) => x).filter((x) => Melody.cellSounds(row[x]));
      const keep = new Set(on.slice(0, Math.max(1, Math.ceil((on.length * k) / n))));
      return row.map((c, x) => (keep.has(x) || !on.includes(x) ? c : Melody.cellPrefix(c) || '.'));
    });
  }

  static hash(key) {
    let h = 2166136261;
    const s = String(key);
    for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 100000) / 100000;
  }
};
