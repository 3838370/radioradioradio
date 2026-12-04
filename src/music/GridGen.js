import { Grid } from '../lang/Grid.js';

// GridGen: changes a grid while it plays, a cell at a time (GridComposer writes it). The
// cursor starts top left going right and keeps to its row or column, wrapping around it,
// until an arrow or ? turns it; the rhythm is the path. Each cell of a tonal sound carries its
// note: a3 is sound a on degree 3 of the chord playing, ' and , an octave up or down; the
// GRELHA view shows it as a note (E3, Dm). Every change is tried first (safe): it must keep
// every sound playing, reach as many rows, and not trap the cursors where they are now.
export class GridGen {
  constructor(rng) { this.rng = rng; }

  // A cell that is a sound with a note: [whole, arrow (or @ and arrow, and its %), letter,
  // note ('3', "5'"), marks (* %)]
  static NOTE = /^(@?(?:[><^v?]%*)?)([a-uw-zA-UW-Z])([1-7]['’,]*)?([*%]*)$/;

  // A cell's parts: { pre (@, arrow and its %), body (its sounds; '' for a rest), mods (* %) }
  static split(cell) {
    const m = /^(@?(?:[><^v?]%*)?)(.*?)([*%]*)$/.exec(cell);
    const body = m[2] === '.' ? '' : m[2];
    return { pre: m[1], body, mods: body ? m[3] : '' };
  }
  static join(pre, body, mods = '') { return pre + (body ? body + mods : '') || '.'; }

  // How a program plays for 16 bars (256 steps), from its start and, when given, from where
  // its cursors are now (`cursors`, the live state: a change mustn't trap them):
  // -> { ok, density, missing, rows } — ok: every sound plays and something plays from
  // both; rows: how many rows the cursor reaches from the start.
  health(rows, letters, cursors = null, semente = null) {
    const sounds = {};
    for (const l of letters) sounds[l] = l;
    let g;
    try { g = Grid.parse('grelha', rows, sounds, { semente }); } catch (e) { return { ok: false, density: 0, missing: letters.length, rows: 0 }; }
    const run = (state) => {
      const { hits, path } = Grid.walk(g, state, 256);
      const seen = new Set();
      for (const h of hits) for (const x of h.cell.hits) seen.add(x.letter);
      return { density: new Set(hits.map((h) => h.k)).size / 256, missing: letters.filter((l) => !seen.has(l)).length, rows: new Set(path.map((p) => p[0][1])).size };
    };
    const a = run(Grid.init(g));
    let ok = a.missing === 0 && a.density > 0;
    if (ok && cursors) {
      const b = run({ sig: g.sig, step: 0, trace: [], cursors: cursors.map((c) => ({ x: Math.min(c.x, g.w - 1), y: Math.min(c.y, g.h - 1), dir: c.dir })) });
      ok = b.density > 0 && b.missing < letters.length;
    }
    return { ok, density: a.density, missing: a.missing, rows: a.rows };
  }

  // A change that keeps the program alive: tries `change` up to 40 times and keeps the
  // first whose result still plays every sound, at about the same density (×0.5…×1.8),
  // reaches as many rows (a phrase mustn't be cut off), and doesn't trap the cursors in a
  // silent loop (an arrow facing another, a row of dots). semente: the grid's seed.
  // From a program that is already stuck the first change that plays more of its sounds
  // will do (the next bars carry on until it's healthy). -> change, or null.
  safe(rows, letters, change, cursors = null, semente = null) {
    const now = this.health(rows, letters, cursors, semente);
    let better = null;
    for (let t = 0; t < 60; t++) {
      const mu = change();
      if (!mu || mu.to === mu.from) continue;
      const next = mu.rows || rows.map((r, y) => r.trim().split(/\s+/).map((c, x) => (x === mu.x && y === mu.y ? mu.to : c)).join(' '));
      const h = this.health(next, letters, cursors, semente);
      if (!now.ok && !h.ok) {
        if (!better && h.density > 0 && (h.missing < now.missing || now.density === 0)) better = Object.assign(mu, { rows: next });
        continue;
      }
      if (!h.ok || h.rows < now.rows) continue;
      if (now.ok && (h.density < now.density * 0.5 || h.density > Math.max(0.1, now.density * 1.8))) continue;
      return Object.assign(mu, { rows: next });
    }
    return better;
  }

  // How much a cell plays: its sounds (a note is one), a roll half more, an accent a quarter;
  // half that when it plays half the time (%).
  static weight(cell) {
    const c = GridGen.split(cell);
    if (!c.body) return 0;
    const n = c.body.replace(/[1-7]['’,]*/g, '').length || 1;
    return (n + (c.mods.includes('*') ? 0.5 : 0) + (/[A-Z]/.test(c.body) ? 0.25 : 0)) * (c.mods.includes('%') ? 0.5 : 1);
  }

  // A change with a direction (what the section asks for, App.gridTick):
  //   grow    it plays more: a sound comes into a silent cell, a roll, an accent, a second sound
  //   shrink  it plays less: a sound falls silent, a roll or an accent goes
  //   shift   what plays moves: two cells swap (the same sounds, as often, another order)
  //   note    a note changes (another of the sound's notes, or a step or two of the mode)
  // -> { x, y, from, to } (shift: and x2, y2, to2, rows), or null
  directed(rows, letters, notes, dir) {
    if (dir === 'shift') return this.swap(rows);
    if (dir === 'note') return this.nota(rows, notes) || this.directed(rows, letters, notes, 'shift');
    for (let t = 0; t < 16; t++) {
      const mu = this.mutate(rows, letters, notes);
      const d = GridGen.weight(mu.to) - GridGen.weight(mu.from);
      if (dir === 'grow' ? d > 0 : d < 0) return mu;
    }
    return null;
  }

  // Two cells swap what they play (their arrows stay where they are): the same sounds, as
  // often, in another order.
  // -> { x, y, from, to, x2, y2, to2, rows }
  swap(rows) {
    const cells = rows.map((r) => r.trim().split(/\s+/));
    const parts = cells.map((r) => r.map(GridGen.split));
    const spots = [];
    cells.forEach((r, y) => r.forEach((c, x) => spots.push([x, y])));
    const [x, y] = this.rng.pick(spots);
    const a = parts[y][x];
    const others = spots.filter(([i, j]) => parts[j][i].body + parts[j][i].mods !== a.body + a.mods);
    if (!others.length) return null;
    const [x2, y2] = this.rng.pick(others);
    const b = parts[y2][x2];
    const from = cells[y][x], from2 = cells[y2][x2];
    cells[y][x] = GridGen.join(a.pre, b.body, b.mods);
    cells[y2][x2] = GridGen.join(b.pre, a.body, a.mods);
    return { x, y, from, to: cells[y][x], x2, y2, from2, to2: cells[y2][x2], rows: cells.map((r) => r.join(' ')) };
  }

  // One change to a program, the way it grows while it plays, its arrows kept where they
  // are (they are its phrases' junctions and exits):
  //   an arrow (not the start's) turns more or less often (a % more or less)
  //   a silent cell starts to sound (now and then softly: half the time)
  //   a sound falls silent, becomes another sound, gets a roll (*) or loses it, or its
  //   accent comes or goes
  // A sound coming into a cell gets one of its notes (notes: GridMaker.notesOf, from its phrases).
  // -> { x, y, from, to }
  mutate(rows, letters, notes = {}) {
    const cells = rows.map((r) => r.trim().split(/\s+/));
    const spots = [];
    cells.forEach((r, y) => r.forEach((c, x) => spots.push([x, y])));
    const [x, y] = this.rng.pick(spots);
    const from = cells[y][x];
    const c = GridGen.split(from);
    const sound = (l) => (notes[l] ? l + this.rng.pick(notes[l]) : l);
    const r = this.rng.float(0, 1);
    let to;
    if (c.pre && c.pre[0] !== '@' && r < 0.3) {
      // how often it turns: a junction (v) at least half the time, another arrow ever
      const dir = c.pre[0];
      const n = (c.pre.match(/%/g) || []).length;
      const n2 = Math.max(dir === 'v' ? 1 : 0, Math.min(3, n + this.rng.pick([-1, 1])));
      to = GridGen.join(dir + '%'.repeat(n2), c.body, c.mods);
    } else if (!c.body) {
      to = GridGen.join(c.pre, sound(this.rng.pick(letters)), this.rng.chance(0.3) ? '%' : '');
    } else {
      const m = GridGen.NOTE.exec(from);
      const own = m ? m[2].toLowerCase() : c.body[0].toLowerCase();
      const others = letters.filter((l) => l !== own);
      const k = this.rng.float(0, 1);
      if (k < 0.35) to = GridGen.join(c.pre, '');
      else if (k < 0.6 && others.length) to = GridGen.join(c.pre, sound(this.rng.pick(others)), c.mods);
      else if (k < 0.8) to = GridGen.join(c.pre, c.body, c.mods.includes('*') ? c.mods.replace('*', '') : c.mods + '*');
      else {
        const f = c.body[0];
        to = GridGen.join(c.pre, (f === f.toUpperCase() ? f.toLowerCase() : f.toUpperCase()) + c.body.slice(1), c.mods);
      }
    }
    return { x, y, from, to };
  }

  // A note changes: a cell of a tonal sound gets another of the sound's notes, or a step or
  // two up or down the mode. -> { x, y, from, to } or null (no notes on the grid)
  nota(rows, notes) {
    const spots = [];
    rows.forEach((r, y) => r.trim().split(/\s+/).forEach((c, x) => {
      const m = GridGen.NOTE.exec(c);
      if (m && m[3] && notes[m[2].toLowerCase()]) spots.push([x, y, m]);
    }));
    if (!spots.length) return null;
    const [x, y, m] = this.rng.pick(spots);
    const others = [...new Set(notes[m[2].toLowerCase()])].filter((t) => t !== m[3]);
    let t;
    if (others.length && this.rng.chance(0.6)) t = this.rng.pick(others);
    else {
      const d = +m[3][0] - 1 + this.rng.pick([-2, -1, 1, 2]);
      const oct = Math.max(-2, Math.min(2, (m[3].match(/['’]/g) || []).length - (m[3].match(/,/g) || []).length + Math.floor(d / 7)));
      t = String((((d % 7) + 7) % 7) + 1) + (oct > 0 ? "'".repeat(oct) : ','.repeat(-oct));
    }
    return { x, y, from: m[0], to: m[1] + m[2] + t + m[4] };
  }
};
