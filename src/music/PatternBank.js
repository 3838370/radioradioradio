import { Genres } from './Genres.js';

// PatternBank: the AI-written patterns, with lookup by role and fit to the current genres.
// Pattern: { id, role, genres: { saw?, boc?, ae? ... (see Genres) }, energy: [min, max], code }
export class PatternBank {
  static ROLES = ['drums', 'perc', 'bass', 'keys', 'lead', 'texture'];
  // what each role is called on screen
  static ROLE_LABELS = { drums: 'bateria', perc: 'percussão', bass: 'baixo', keys: 'teclas', lead: 'melodia', texture: 'textura' };

  static roleLabel(role) { return PatternBank.ROLE_LABELS[role] || role; }

  // A pattern as the bank keeps it: trimmed code, and its genre weights in today's genres
  // (older patterns call them `flavours` and may use older genre names).
  static normalize(p) {
    const out = Object.assign({}, p, { code: p.code.trim(), genres: Genres.migrateWeights(p.genres || p.flavours) });
    delete out.flavours;
    // a saved pattern that is a grid from the abandoned "grelha maestro" (v5, 2026-12-03:
    // one long row per sound, each starting with its cursor @>) is out of the radio; it stays
    // saved (SAVE panel), never chosen
    if (out.user && !out.off && PatternBank.oldGrid(out.code)) out.off = 'grelha antiga errada';
    return out;
  }

  // Whether code is a grid() written by that version: a long row (9 cells or more) that
  // starts with @> (one per sound). The grids the radio makes now have rows of 4 to 8 cells.
  static oldGrid(code) {
    if (!/\bgrid\(/.test(code)) return false;
    return code.split('\n').some((l) => {
      const m = /^\s*(['"])(@>.*)\1,?\s*$/.exec(l);
      return m && m[2].trim().split(/\s+/).length >= 9;
    });
  }

  constructor(patterns) {
    this.patterns = patterns.map(PatternBank.normalize);
  }

  get(id) { return this.patterns.find((p) => p.id === id) || null; }

  // Adds or replaces a pattern (the listener's edits are saved as 'user_' patterns).
  upsert(pattern) {
    const p = PatternBank.normalize(pattern);
    const i = this.patterns.findIndex((x) => x.id === p.id);
    if (i >= 0) this.patterns[i] = p; else this.patterns.push(p);
  }

  remove(id) { this.patterns = this.patterns.filter((p) => p.id !== id); }

  userPatterns() { return this.patterns.filter((p) => p.user); }

  // (patterns marked "// fora: ..." are out of the radio: never chosen; "idm sim, edm não")
  byRole(role) { return this.patterns.filter((p) => p.role === role && !p.off); }

  // 0..1: how well a pattern matches the genre weights.
  fit(pattern, weights) {
    const g = pattern.genres || {};
    let s = 0;
    for (const f of Object.keys(weights)) s += (g[f] || 0) * weights[f];
    return s;
  }

  energyFit(pattern, intensity) {
    const [lo, hi] = pattern.energy;
    if (intensity < lo) return Math.max(0.1, 1 - (lo - intensity) * 3);
    if (intensity > hi) return Math.max(0.1, 1 - (intensity - hi) * 3);
    return 1;
  }

  // ───── meter: the loops' cycle lengths in 16th steps ─────

  static STRAIGHT = [4, 8, 16, 32]; // these all line up with a bar of 16

  // The short cycles (2-32 steps) of a pattern's loops, measured with `probe` (code ->
  // { lengths: { loop: [beats...] } }), a few times since some patterns pick their meter
  // at random (vary('meter', ...)). Longer loops (pads, drones) set no meter.
  // A grid's cycle is its rows' length (a row is a phrase; rows of 5, 6, 7 against 8 are the
  // radio's polymeter): its width in 16th steps.
  cycles(p, probe) {
    this.cycleCache = this.cycleCache || new Map();
    if (this.cycleCache.size > 400) this.cycleCache.clear(); // live code keeps changing
    if (!this.cycleCache.has(p.code)) {
      const set = new Set();
      for (let run = 0; run < 8; run++) {
        const r = probe(p.code);
        const grids = Object.values((r && r.grids) || {});
        if (grids.length) {
          for (const g of grids) {
            const n = Math.round(g.w * g.opts.passo * 4);
            if (n >= 2 && n <= 32) set.add(n);
          }
          break; // (a grid is the same each time)
        }
        for (const ls of Object.values((r && r.lengths) || {})) for (const l of ls) {
          const n = Math.round(l * 4);
          if (n >= 2 && n <= 32) set.add(n);
        }
      }
      this.cycleCache.set(p.code, [...set].sort((a, b) => a - b));
    }
    return this.cycleCache.get(p.code);
  }

  // Whether cycles suit a chosen step count. Straight (4/8/16/32): only straight cycles, the
  // longest being that count (so 4 = loops that repeat every beat, 16 = a bar). Odd (12,
  // 20...): one of its loops has that length. No short loops (pads, drones): fits any.
  static fits(cycles, steps) {
    if (!cycles.length) return true;
    const S = PatternBank.STRAIGHT;
    if (S.includes(steps)) return cycles.every((c) => S.includes(c)) && Math.max(...cycles) === steps;
    return cycles.includes(steps);
  }

  // Weighted pick among the best six, so good fits are likelier but it's rarely predictable.
  // Each score gets a little jitter (±5%) before the six are chosen, so ties and near-ties
  // aren't always settled by the order of the files.
  // meter ({ steps, probe }): the listener chose a step count; only patterns that fit it,
  // from any genre (the genre still weighs in). null when none fit.
  // weightOf(p): an extra factor per pattern (the session memory's fatigue).
  pick(role, weights, intensity, rng, exclude = [], meter = null, weightOf = null) {
    const extra = (p) => (weightOf ? weightOf(p) : 1);
    const best = (list) => list
      .map(([p, s]) => [p, s, s * rng.float(0.95, 1.05)])
      .sort((a, b) => b[2] - a[2])
      .slice(0, 6)
      .map(([p, s]) => [p, s]);
    if (meter) {
      const fitting = best(this.byRole(role)
        .filter((p) => !exclude.includes(p.id) && PatternBank.fits(this.cycles(p, meter.probe), meter.steps))
        .map((p) => [p, (this.fit(p, weights) + 0.15) * this.energyFit(p, intensity) * extra(p)]));
      return fitting.length ? rng.weighted(fitting) : null;
    }
    const scored = best(this.byRole(role)
      .filter((p) => !exclude.includes(p.id))
      .filter((p) => this.fit(p, weights) * this.energyFit(p, intensity) > 0.05)
      .map((p) => [p, this.fit(p, weights) * this.energyFit(p, intensity) * extra(p)]));
    if (!scored.length) return null;
    return rng.weighted(scored);
  }
};
