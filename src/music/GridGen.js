import { Grid } from '../lang/Grid.js';

// GridGen: writes a small Befunge-like program (4×4 by default, one symbol per cell) for a
// layer's sounds. The cursor starts top left going right and keeps to its row or column,
// wrapping around it, until an arrow or ? turns it; the rhythm is the path. Each try is
// walked for two bars and the one whose density suits the role (and that visits more than a
// few cells) is kept.
// Each cell of a tonal sound carries its note (withNotes): a3 is sound a on degree 3 of the
// chord playing, ' and , an octave up or down; the GRELHA view shows it as a note (E3, Dm).
export class GridGen {
  // how much of the time each role plays, and how its letters weigh
  static ROLES = {
    drums: { density: 0.55, letters: { k: 3, s: 2, h: 4, p: 1 } },
    perc: { density: 0.4, letters: { p: 3, h: 2, k: 1, s: 1 } },
    bass: { density: 0.45, letters: { a: 1 } },
    lead: { density: 0.4, letters: { a: 1, c: 0.3 } },
    keys: { density: 0.2, letters: { c: 2, a: 1 } },
    texture: { density: 0.15, letters: { c: 1, a: 1 } },
  };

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

  // The notes of each tonal sound (one that kept its notes: seq), as the end of a cell's
  // token: its degree over the chord, and ' or , for the octave away from the sound's own
  // (oitava; when it has none, the octave most of its notes sit in, set on it).
  // -> { letter: ['3', "5'", '1,', ...] } in the order the sound played them
  static noteTokens(sounds) {
    const out = {};
    for (const [l, s] of Object.entries(sounds || {})) {
      if (!s || typeof s !== 'object' || !s.seq || !s.seq.length) continue;
      if (s.oitava == null) {
        const n = {};
        for (const q of s.seq) n[q[1]] = (n[q[1]] || 0) + 1;
        s.oitava = +Object.entries(n).sort((a, b) => b[1] - a[1])[0][0];
      }
      out[l] = s.seq.map(([d, oc]) => {
        const o = Math.max(-2, Math.min(2, oc - s.oitava));
        return String(d + 1) + (o > 0 ? "'".repeat(o) : ','.repeat(-o));
      });
    }
    return out;
  }

  // The program with a note on each cell of a tonal sound: walked from its start, the cells
  // get the sound's notes in the order it played them (so it starts on its own melody, on
  // the grid's rhythm); the cells it doesn't reach soon, the notes after. -> rows
  static withNotes(rows, sounds) {
    const notes = GridGen.noteTokens(sounds);
    if (!Object.keys(notes).length) return rows;
    const cells = rows.map((r) => r.trim().split(/\s+/));
    const order = [];
    try {
      const plain = {};
      for (const l of Object.keys(sounds)) plain[l] = l;
      const g = Grid.parse('grelha', rows, plain);
      for (const at of Grid.walk(g, Grid.init(g), 64).path) for (const xy of at) order.push(xy);
    } catch (e) { /* in reading order */ }
    cells.forEach((r, y) => r.forEach((_, x) => order.push([x, y])));
    const next = {}, done = new Set();
    for (const [x, y] of order) {
      if (done.has(x + ',' + y)) continue;
      done.add(x + ',' + y);
      const m = GridGen.NOTE.exec(cells[y][x]);
      const l = m && m[2].toLowerCase();
      if (!m || m[3] || !notes[l]) continue;
      const k = next[l] || 0;
      next[l] = k + 1;
      cells[y][x] = m[1] + m[2] + notes[l][k % notes[l].length] + m[4];
    }
    return cells.map((r) => r.join(' '));
  }

  // How a program plays (128 steps from its start), as a target for make(): a new program
  // as busy as this one, each sound about as often. -> { density, weights, rates }
  static profile(rows, letters) {
    const sounds = {};
    for (const l of letters) sounds[l] = l;
    const g = Grid.parse('grelha', rows, sounds);
    const N = 128;
    const { hits } = Grid.walk(g, Grid.init(g), N);
    const counts = {};
    for (const h of hits) for (const x of h.cell.hits) if (x.letter) counts[x.letter] = (counts[x.letter] || 0) + 1;
    return {
      density: new Set(hits.map((h) => h.k)).size / N,
      weights: Object.fromEntries(letters.map((l) => [l, counts[l] || 1])),
      rates: Object.fromEntries(letters.map((l) => [l, (counts[l] || 0) / N])),
    };
  }

  // letters: the sound letters there are (k s h p a c); genre: 'ae' gets more ?
  // -> rows ['> K S H', ...]
  // target (optional): { density, weights: { letter: hits }, rates: { letter: hits a step } }
  // from what the layer played, so the grid plays each sound about as often as it did
  make(letters, role, genre = null, w = 4, h = w, target = null) {
    const R = target ? { density: Math.max(0.05, Math.min(0.85, target.density)), letters: target.weights } : GridGen.ROLES[role] || GridGen.ROLES.lead;
    const weights = Object.entries(R.letters).filter(([l]) => letters.includes(l));
    if (!weights.length) for (const l of letters) weights.push([l, 1]);
    // how often each sound should play, hits per step
    const tw = weights.reduce((s, [, x]) => s + x, 0) || 1;
    const rates = (target && target.rates) || Object.fromEntries(weights.map(([l, x]) => [l, R.density * x / tw]));
    const chance = genre === 'ae' ? 0.1 : 0.04;
    const pick = () => {
      let t = this.rng.float(0, tw);
      for (const [l, x] of weights) if ((t -= x) <= 0) return l;
      return weights[0][0];
    };
    let best = null;
    for (let tries = 0; tries < 200; tries++) {
      // (how full of sounds the cells are varies from try to try: the path decides the rest)
      const fill = Math.max(0.05, Math.min(0.85, R.density * this.rng.float(0.6, 1.8)));
      const cells = [];
      for (let y = 0; y < h; y++) {
        const row = [];
        for (let x = 0; x < w; x++) {
          const r = this.rng.float(0, 1);
          if (r < 0.1) row.push(this.rng.pick(['>', '<', '^', 'v']));
          else if (r < 0.1 + chance) row.push('?');
          else if (r < 0.1 + chance + fill) row.push(pick());
          else row.push('.');
        }
        cells.push(row);
      }
      cells[0][0] = '>';
      const rows = cells.map((r) => r.join(' '));
      const score = this.score(rows, letters, rates);
      if (!best || score > best.score) best = { rows, score };
    }
    return best.rows;
  }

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

  // Two cells swap what they play (their arrows stay where they are): the same sounds, as
  // often, in another order; what a build-up does, a few times a bar.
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
  // A sound coming into a cell gets one of its notes (notes: noteTokens()).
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

  // Walks a program 8 bars exactly as the radio will play it (the same name, so the same
  // draws for ?, from the same start) and compares, sound by sound, how often each plays
  // with `rates` (hits a step). Every sound must play (one left out costs more than any
  // other error); a path of more than a few cells is a little better.
  score(rows, letters, rates) {
    const sounds = {};
    for (const l of letters) sounds[l] = l;
    let g;
    try { g = Grid.parse('grelha', rows, sounds); } catch (e) { return -99; }
    // (counted in 4 blocks of 2 bars: a grid that plays it all at once and then falls quiet
    // for bars — a ? that only sometimes finds the sounds — scores badly even if the total fits)
    const N = 128, B = 4, per = N / B;
    const { hits, path } = Grid.walk(g, Grid.init(g), N);
    const cells = new Set(path.map((p) => p[0].join(','))).size;
    const count = {}, blocks = Array.from({ length: B }, () => ({}));
    for (const h of hits) for (const x of h.cell.hits) {
      count[x.letter] = (count[x.letter] || 0) + 1;
      const b = blocks[Math.min(B - 1, Math.floor(h.k / per))];
      b[x.letter] = (b[x.letter] || 0) + 1;
    }
    const missing = letters.filter((l) => !count[l]).length;
    const total = letters.reduce((s, l) => s + (rates[l] || 0), 0);
    let err = 0;
    for (const b of blocks) for (const l of letters) err += Math.abs((b[l] || 0) / per - (rates[l] || 0)) / B;
    return -missing * 20 - err / Math.max(total, 0.02) * 10 + Math.min(cells, 8) * 0.1;
  }
};
