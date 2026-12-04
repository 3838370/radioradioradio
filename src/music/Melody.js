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
    acid: { leap: 3, ornament: 2, invert: 2, answer: 2, rotate: 1, retro: 0.5, fragment: 0.5 },
    dub: { answer: 3, fragment: 2, invert: 0.5 },
    space: { fragment: 3, answer: 3, leap: 1, invert: 1, ornament: 0.5 },
    idm: { rotate: 3, invert: 2, retro: 2, leap: 2, ornament: 1.5, fragment: 0.5, answer: 0.5 },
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
      answer: () => Melody.answer(row),
    }[name];
    return { name, row: f() };
  }

  // Whether a grid's line reads its degrees from the key (drawn per grid, fixed by its name
  // and seed, so the loop stays the loop).
  static readsKey(genre, role, key) {
    if (!Melody.ON || !['lead', 'keys', 'texture'].includes(role)) return false;
    return Melody.hash(key) < (Melody.KEY_READ[genre] != null ? Melody.KEY_READ[genre] : 0.4);
  }

  static hash(key) {
    let h = 2166136261;
    const s = String(key);
    for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 100000) / 100000;
  }
};
