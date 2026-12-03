import { PatternBank } from '../music/PatternBank.js';
import { GridGen } from '../music/GridGen.js';
import { Rng } from '../core/Rng.js';
import { Theme } from './Theme.js';
import * as Board from '../../lib/grid/board.js';

// GridView: the GRELHA view. Every layer is a box with a small grid, like a little 2D
// program (a Befunge-ish circuit): what each cell plays, the cursor is the lit cell.
//
//   [2] TECLAS (C)                     [≈] [S] [M] [L] [↻]
//   ┌─────┬─────┬─────┬─────┐
//   │ D4  │  .  │ F4  │  .  │     D4 F#3  a note    Dm7  a chord    K S H  drums (upper
//   │  .  │ A4  │  .  │ C5  │     case: accented)   .  rest
//   │ D4  │  .  │  ?  │ >Dm │     > < ^ v  turn   ?  any way   #  jump the next cell
//   │ G3  │  .  │  .  │  <  │     (a sign on a cell with a note: small, in its corner)
//   └─────┴─────┴─────┴─────┘
//   B' · 3/8 · muda daqui a 3 compassos                [4×4]
//
// A layer playing its grid (lib/grid/board.js) shows its board: the bar being heard, 4×4
// sixteenths (3×4 in triplets), every sound of the layer; the cursor reads it like text and
// the signs turn it. Click a cell: its sign goes round (none > v < ^ ? #). The footer: the
// page and where it is in the sequence. A layer written with grid() shows its own grid
// (click a cell to edit it). (With "a grelha toca" off, a layer in code shows a 4×4 idea of
// a grid made from its sounds, and [pôr em grelha].) Each box is drawn once into a picture
// and redrawn only when its cells change; each frame draws only the cursor.
export class GridView {
  static RULER = ['.', '>', '<', '^', 'v', '?', '#', '=', '~', '*', '%'];
  static HEADER = 26;
  static FOOTER = 34;
  static RULER_H = 44;

  constructor() {
    this.scroll = 0;
    this.area = null;
    this.contentH = 0;
    this.boxes = [];
    this.hits = [];
    this.pictures = new Map();  // layer id -> { key, canvas, d }
    this.derived = new Map();   // layer id -> { bar, grid } (a layer's last bar as a 4×4 grid)
    this.sel = null;            // the selected cell: { layerId, name, x, y, draft, error }
    this.freezer = null;        // GridFreeze (set by the App)
  }

  static gridsOf(layer) {
    return Object.entries(layer.grids || {}).map(([name, g]) => ({ name, g }));
  }

  // Where a grid's cursors are at `beat`: { positions: [[x, y]] } or null.
  static cursorsAt(layer, name, beat) {
    const st = layer.vars && layer.vars.get('grid:' + name);
    if (!st || !st.trace || !st.trace.length) return null;
    for (let i = st.trace.length - 1; i >= 0; i--) {
      const t = st.trace[i];
      if (beat + 1e-6 >= t.start) {
        const k = Math.min(t.path.length - 1, Math.floor((beat - t.start) / t.passo + 1e-6));
        return { positions: t.path[k] };
      }
    }
    return null;
  }

  // What a box shows: { name, g (grid), own (a grid() of the layer) } or a derived 4×4 grid.
  shown(layer, beat) {
    const own = GridView.gridsOf(layer).find((x) => x.g.opts.tipo === 'instrumento') || GridView.gridsOf(layer)[0];
    if (own) {
      const rows = own.g.rows.map((r) => r.map((c) => c.raw));
      this.noteChanges(layer.id, rows);
      return { name: own.name, rows, g: own.g, own: true, legend: GridView.legendOf(own.g) };
    }
    if (layer.scored && layer.score && layer.board) return this.boardView(layer, beat);
    // any other layer: the program it would get with its own sounds (a preview; [pôr em
    // grelha] installs exactly this), made again only when its sounds change
    const bar = Math.floor(beat / 4);
    const d = this.derived.get(layer.id);
    if (d && d.bar === bar) return d.view;
    // (the last 4 bars, or since it came in: a layer that has played one bar isn't half as dense)
    const from = Math.min(beat - 1, Math.max(beat - 16, (layer.enteredBar || 0) * 4));
    const prof = this.freezer ? this.freezer.profileOf(layer.played || [], from, beat) : { sounds: {}, counts: {}, steps: 64 };
    const sounds = prof.sounds;
    // how often it played (hits per step, with chords and kicks counted once a step) and how
    // much each sound: the grid keeps both
    // A slow tonal layer (a drone, a pad: a sound a bar or less) gets longer steps (1, 2 or 4
    // beats a cell), or a 4×4 of sixteenths would play it far more often than it did; drums
    // and percussion keep their sixteenths.
    const onsets = prof.onsets || 0;
    const perBar = onsets * 16 / Math.max(1, prof.steps);
    const slow = onsets > 0 && perBar <= 1 && !['drums', 'perc'].includes(layer.role);
    const passo = slow ? (perBar >= 0.5 ? 1 : perBar >= 0.25 ? 2 : 4) : 0.25;
    // and each sound as often as it played (hits a grid step)
    const rates = Object.fromEntries(Object.entries(prof.counts).map(([l, n]) => [l, n * 16 / Math.max(1, prof.steps) * passo / 4]));
    const target = { density: perBar * passo / 4, weights: prof.counts, rates };
    const [w, h] = this.sizeOf(layer.id);
    // (made again when its sounds, the size or how dense it plays change)
    const key = `${w}x${h}|${passo}|${Math.round(target.density * 10)}|` + Object.entries(sounds).map(([l, s]) => l + (s.som || `${s.s}:${s.n}`)).sort().join('|');
    if (d && d.key === key) { d.bar = bar; return d.view; }
    const letters = Object.keys(sounds);
    let seed = 7;
    for (const c of layer.id) seed = (seed * 31 + c.charCodeAt(0)) >>> 0;
    const rows = letters.length ? new GridGen(new Rng(seed)).make(letters, layer.role, this.genre, w, h, target) : Array.from({ length: h }, () => new Array(w).fill('.').join(' '));
    const view = { name: null, rows: rows.map((r) => r.split(' ')), own: false, legend: GridView.legendOf({ sounds }), empty: !letters.length, sounds, passo, preview: true };
    this.derived.set(layer.id, { bar, key, view });
    return view;
  }

  // The board a layer plays: the bar being heard (the one its cursor walks now), each cell
  // 'sign|text'. The rows are made again only when the bar or the board changes.
  boardView(layer, beat) {
    const b = layer.board, s = layer.score;
    // the bar the cursor walks now (as queued), or where the sequence is
    const tr = [...b.trace].reverse().find((t) => beat + 1e-6 >= t.start && beat < t.start + 4) || null;
    const barStart = tr ? tr.start : Math.floor(beat / 4) * 4;
    const { idx, entry } = Board.at(b, barStart);
    const key = `${barStart}|${b.evolved}|${b.seq.length}|${s.seed}`;
    const d = this.derived.get(layer.id);
    let rows = d && d.boardKey === key ? d.rows : null;
    if (!rows) {
      rows = Board.rows(b, s, barStart);
      this.derived.set(layer.id, { boardKey: key, rows });
    }
    // (a cell is typed in when the same page changes: a sign, a mutation; not the next page)
    this.noteChanges(layer.id, rows, layer.id + '|' + idx + '|' + entry.label);
    const ls = s.tracks.filter((t) => t.kind !== 'ctl').map((t) => t.label.toUpperCase());
    const legend = ls.length > 1 ? ls[0] + ' + ' + ls.slice(1).join('/') : ls.join('');
    return { name: null, rows, own: false, board: true, b, tr, legend, empty: !ls.length, label: entry.label, idx, L: b.seq.length };
  }

  // A board cell's text: [sign, what it plays] ('' / '.' when none).
  static boardCell(raw) {
    const k = raw.indexOf('|');
    return k < 0 ? ['', raw] : [raw.slice(0, k), raw.slice(k + 1)];
  }

  // What a board cell shows big (the note, or the sign alone on a rest) and small, in the
  // corner (the sign on a note).
  static boardShow(raw) {
    const [op, t] = GridView.boardCell(raw);
    if (t === '.' && op) return { big: op, small: '' };
    return { big: t, small: op };
  }

  // A cell that changed (a mutation, an edit) is typed in like the cards' code: for
  // CHANGE_MS the old symbol is erased and the new one typed under a blinking cursor.
  static CHANGE_MS = 1500;

  noteChanges(layerId, rows, key = layerId) {
    if (!this.lastRows) { this.lastRows = new Map(); this.changes = new Map(); }
    const old = this.lastRows.get(key);
    this.lastRows.set(key, rows);
    if (this.lastRows.size > 256) this.lastRows.delete(this.lastRows.keys().next().value);
    if (!old || old.length !== rows.length || old.some((r, y) => r.length !== rows[y].length)) return;
    const now = performance.now();
    const list = (this.changes.get(layerId) || []).filter((c) => now - c.at < GridView.CHANGE_MS);
    rows.forEach((r, y) => r.forEach((raw, x) => { if (old[y][x] !== raw) list.push({ x, y, from: old[y][x], to: raw, at: now }); }));
    this.changes.set(layerId, list);
  }

  // The grid sizes a box goes through, clicking its size in the footer.
  static SIZES = [[2, 2], [3, 3], [4, 4], [6, 4], [8, 4], [8, 8]];

  sizeOf(layerId) { return (this.sizes && this.sizes.get(layerId)) || [4, 4]; }

  // The next size after [w, h].
  static nextSize(w, h) {
    const k = GridView.SIZES.findIndex(([a, b]) => a === w && b === h);
    return GridView.SIZES[(k + 1) % GridView.SIZES.length];
  }

  // "K + S/H" from a grid's sounds
  static legendOf(g) {
    const ls = Object.keys(g.sounds).map((l) => l.toUpperCase());
    return ls.length > 1 ? ls[0] + ' + ' + ls.slice(1).join('/') : ls.join('');
  }

  // status: { bpm, bar, nextMove, interval }
  draw(p, x0, y0, w, h, m, layers, beat, now, status = {}) {
    const T = Theme;
    this.m = m;
    // the status line: BPM · BAR · GRELHAS n/total
    const own = layers.filter((l) => GridView.gridsOf(l).length || (l.scored && l.score)).length;
    p.noStroke();
    p.textSize(m.small);
    p.fill(T.dim);
    const line = `BPM ${Math.round(status.bpm || 0)}   |   COMPASSO ${status.bar || 0}   |   GRELHAS ${own}/${layers.length}`;
    p.text(line, x0 + w - p.textWidth(line), y0 + 11);
    const top = y0 + 20;
    const vh = h - 20;
    this.area = { x: x0, y: top, w, h: vh };
    // the boxes always fill the space: 1-3 side by side, 4 as 2×2, 5-6 as 3×2 (more: 3 a row)
    const n = Math.max(1, layers.length);
    const cols = w < 560 ? 1 : n <= 3 ? n : n === 4 ? 2 : 3;
    const rowsN = Math.ceil(n / cols);
    const gap = 12;
    const bw = (w - gap * (cols - 1)) / cols;
    const bh = Math.max(GridView.HEADER + GridView.FOOTER + 80, (vh - gap * (rowsN - 1)) / Math.min(rowsN, 2));
    const views = layers.map((l) => this.shown(l, beat));
    const place = [];
    layers.forEach((l, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      place.push({ layer: l, v: views[i], i, col, row, x: x0 + col * (bw + gap), w: bw, h: bh });
    });
    const rowTop = Array.from({ length: rowsN }, (_, r) => r * (bh + gap));
    const rowH = rowTop.map(() => bh);
    this.contentH = rowsN * bh + (rowsN - 1) * gap;
    this.scroll = Math.max(0, Math.min(this.scroll, this.contentH - vh));
    const ctx = p.drawingContext;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0 - 2, top, w + 4, vh);
    ctx.clip();
    this.boxes = [];
    this.hits = [];
    const live = new Set();
    for (const b of place) {
      live.add(b.layer.id);
      b.y = top + rowTop[b.row] - this.scroll;
      b.h = rowH[b.row];
      if (b.y > top + vh || b.y + b.h < top) continue;
      const pic = this.picture(p, b, m);
      ctx.globalAlpha = b.layer.muted || b.layer.silenced ? 0.45 : b.v.own ? 1 : 0.55; // a preview is dimmer
      ctx.drawImage(pic.canvas, b.x, b.y, pic.canvas.width / pic.d, pic.canvas.height / pic.d);
      ctx.globalAlpha = 1;
      this.overlay(p, b, pic, beat, status);
      this.boxes.push({ layer: b.layer, x: b.x, y: b.y, w: b.w, h: b.h, part: pic.part, v: b.v });
    }
    ctx.restore();
    for (const id of this.pictures.keys()) if (!live.has(id)) { this.pictures.delete(id); this.derived.delete(id); }
    if (this.sel && !live.has(this.sel.layerId)) this.sel = null;
    if (!layers.length) { p.fill(T.dim); p.text('ainda nada a tocar', x0 + m.pad, top + 24); }
  }

  // The fixed part of a box: frame, header, the cells and their symbols.
  picture(p, b, m) {
    const T = Theme;
    const { layer, v } = b;
    const d = p.pixelDensity();
    const label = `[${b.i + 1}] ${PatternBank.roleLabel(layer.role).toUpperCase()}${v.legend ? ` (${v.legend})` : ''}`;
    const key = `${b.w}|${b.h}|${d}|${label}|${v.own}|${v.rows.map((r) => r.join(' ')).join('/')}`;
    const old = this.pictures.get(layer.id);
    if (old && old.key === key) return old;
    const canvas = (old && old.canvas) || document.createElement('canvas');
    canvas.width = Math.ceil(b.w * d);
    canvas.height = Math.ceil(b.h * d);
    const g = canvas.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, b.w, b.h);
    const col = (c, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
    // no fills: thin white lines on black, white letters
    g.strokeStyle = col(T.text, 0.8);
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, b.w - 1, b.h - 1);
    g.font = `${m.small}px ${Theme.font}`;
    g.fillStyle = col(T.bright);
    g.textBaseline = 'alphabetic';
    let t = label;
    while (t.length > 4 && g.measureText(t).width > b.w - 2 * m.pad - 170) t = t.slice(0, -1); // room for [≈] [S] [M] [L] [↻]
    g.fillText(t, m.pad, 17);
    // the cells stretch to fill the box (they needn't be square)
    const wcells = Math.max(1, ...v.rows.map((r) => r.length));
    const cw = (b.w - 2 * m.pad) / wcells;
    const ch = (b.h - GridView.HEADER - GridView.FOOTER) / Math.max(1, v.rows.length);
    const cws = v.rows.map(() => cw);
    const part = { x: m.pad, y: GridView.HEADER, cw, cws, ch, w: wcells, h: v.rows.length };
    // (a board's cells hold a note name or a chord, up to 4 characters)
    const fs = Math.max(9, Math.min(v.board ? 22 : 16, Math.min(cw * (v.board ? 0.3 : 0.22), ch * (v.board ? 0.42 : 0.22))));
    part.fs = fs;
    part.fsSmall = Math.max(8, Math.round(fs * 0.62));
    g.strokeStyle = col(T.text, 0.45);
    v.rows.forEach((row, yy) => row.forEach((raw, xx) => {
      const rw = cws[yy];
      const px = part.x + xx * rw, py = part.y + yy * ch;
      g.strokeRect(px + 0.5, py + 0.5, rw, ch);
      const sh = v.board ? GridView.boardShow(raw) : { big: GridView.symbol(raw), small: '' };
      g.font = `${fs}px ${Theme.font}`;
      g.fillStyle = col(T.bright, sh.big === '.' ? 0.45 : 1);
      g.fillText(sh.big, px + (rw - g.measureText(sh.big).width) / 2, py + ch / 2 + fs * 0.35);
      if (sh.small) {
        g.font = `${part.fsSmall}px ${Theme.font}`;
        g.fillStyle = col(T.bright, 0.85);
        g.fillText(sh.small, px + 4, py + part.fsSmall + 2);
      }
    }));
    const pic = { key, canvas, d, part };
    this.pictures.set(layer.id, pic);
    return pic;
  }

  // A cell's text as shown: upper case, at most 3 characters (v stays the down arrow).
  static symbol(raw) {
    const s = raw === '.' ? '.' : raw.length > 3 ? raw.slice(0, 3) : raw;
    return s === 'v' ? 'v' : s.toUpperCase();
  }

  // What moves: the cursor (a lit cell), ON/OFF, the footer's bar, buttons, the selection.
  overlay(p, b, pic, beat, status) {
    const T = Theme, m = this.m;
    const { layer, v } = b;
    const part = pic.part;
    // the cursor(s)
    let positions = null;
    if (v.own) { const at = GridView.cursorsAt(layer, v.name, beat); positions = at && at.positions; }
    if (v.board && v.tr) {
      // the cell the cursor reads now, from the path it was queued with
      const j = Math.floor((beat - v.tr.start) * v.b.n / 4 + 1e-6);
      const c = j >= 0 && j < v.tr.path.length ? v.tr.path[j] : null;
      if (c != null) positions = [[c % v.b.w, Math.floor(c / v.b.w)]];
    }
    const cwAt = (y) => (part.cws && part.cws[y]) || part.cw;
    const show = (raw) => (v.board ? GridView.boardShow(raw) : { big: GridView.symbol(raw), small: '' });
    // the cell playing, inverted: white square, black letter
    for (const [cx, cy] of positions || []) {
      const rw = cwAt(cy);
      const px = b.x + part.x + cx * rw, py = b.y + part.y + cy * part.ch;
      p.noStroke();
      p.fill(T.bright);
      p.rect(px + 1, py + 1, rw - 1, part.ch - 1);
      const sh = show((v.rows[cy] || [])[cx] || '.');
      p.fill(T.bg);
      p.textSize(part.fs);
      p.text(sh.big, px + (rw - p.textWidth(sh.big)) / 2, py + part.ch / 2 + part.fs * 0.35);
      if (sh.small) { p.textSize(part.fsSmall); p.text(sh.small, px + 4, py + part.fsSmall + 2); }
    }
    p.noStroke();
    // the frame pulses each time the layer sounds (as the cards' border)
    const now = performance.now();
    const flashAt = status.flashAt ? status.flashAt(layer.id) : 0;
    const f = Math.exp(-(now - (flashAt || 0)) / 160);
    if (f > 0.02) {
      p.noFill();
      p.stroke(T.bright[0], T.bright[1], T.bright[2], 255 * f);
      p.strokeWeight(1 + 2 * f);
      p.rect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
      p.strokeWeight(1);
      p.noStroke();
    }
    // cells that just changed: erased, then typed in under a blinking cursor (as the cards)
    for (const c of (this.changes && this.changes.get(layer.id)) || []) {
      const t = now - c.at;
      if (t > GridView.CHANGE_MS || c.y >= part.h || c.x >= part.w) continue;
      const rw = cwAt(c.y);
      const px = b.x + part.x + c.x * rw, py = b.y + part.y + c.y * part.ch;
      const playing = (positions || []).some(([x, y]) => x === c.x && y === c.y);
      if (!playing) {
        p.noStroke();
        p.fill(T.bg);
        p.rect(px + 1, py + 1, rw - 1, part.ch - 1);
        // the old symbol going (first third), then the new one typed in
        const from = show(c.from).big, to = show(c.to).big;
        const shown = t < 500 ? from.slice(0, Math.max(0, from.length - Math.floor(t / (500 / from.length)))) : to.slice(0, Math.min(to.length, 1 + Math.floor((t - 500) / 150)));
        p.textSize(part.fs);
        p.fill(T.bright);
        const tw = p.textWidth(shown);
        const tx = px + (rw - tw) / 2, ty = py + part.ch / 2 + part.fs * 0.35;
        p.text(shown, tx, ty);
        if ((now >> 8) % 2 === 0) { p.fill(T.accent); p.rect(tx + tw + 1, ty - part.fs * 0.8, part.fs * 0.55, part.fs); }
      }
      // a frame fading out, like the card's highlighted line
      p.noFill();
      p.stroke(T.bright[0], T.bright[1], T.bright[2], 255 * (1 - t / GridView.CHANGE_MS));
      p.rect(px + 1.5, py + 1.5, rw - 2, part.ch - 2);
      p.noStroke();
    }
    // the card's buttons, top right: [≈] sound panel, [S] solo, [M] mute, [L] lock, [↻] another pattern
    p.textSize(m.small);
    let hx = b.x + b.w - m.pad;
    for (const [type, label, on] of [['regen', '[↻]', false], ['layer-lock', '[L]', layer.locked], ['layer-mute', '[M]', layer.muted], ['layer-solo', '[S]', layer.soloed], ['sound', '[≈]', false]]) {
      const bw = p.textWidth(label);
      hx -= bw;
      if (on) { p.fill(T.bright); p.rect(hx - 1, b.y + 17 - m.small - 1, bw + 2, m.small + 5); p.fill(T.bg); } else p.fill(T.dim);
      p.text(label, hx, b.y + 17);
      this.hits.push({ type, layerId: layer.id, x: hx - 2, y: b.y + 2, w: bw + 4, h: 20 });
      hx -= 6;
    }
    // the footer: when the grid changes next (they change at the start of each 4-bar
    // phrase, one cell at a time), with a bar filling up to it
    const fy = b.y + b.h - GridView.FOOTER + 6;
    const bar = status.bar || 0;
    const left = 4 - (bar % 4);
    const still = layer.locked || status.freeze;
    p.fill(T.dim);
    p.textSize(m.small - 1);
    const changes = `muda daqui a ${left} compasso${left > 1 ? 's' : ''}`;
    p.text(v.board ? `${v.label} · ${v.idx + 1}/${v.L}` + (still ? (layer.locked ? ' · bloqueada' : ' · BLOQUEAR') : status.mutate ? ` · ${changes}` : '')
      : !v.own ? 'ainda é código: esta grelha é só uma ideia'
      : still ? (layer.locked ? 'bloqueada: não muda' : 'BLOQUEAR ligado: não muda')
      : changes, b.x + m.pad, fy + 8);
    const act = !v.own && !v.empty && !v.board ? ['freeze', '[pôr em grelha]'] : null;
    let ax = b.x + b.w - m.pad;
    if (act) {
      const aw = p.textWidth(act[1]);
      ax -= aw;
      p.fill(T.text);
      p.text(act[1], ax, fy + 8);
      this.hits.push({ type: act[0], layerId: layer.id, x: ax - 3, y: fy - 4, w: aw + 6, h: 16 });
      ax -= 12;
    }
    // the grid's size: click for the next one (2×2 … 8×8); a grid from code has its own, and
    // a board its bar's (4×4 sixteenths, 3×4 triplets)
    if (v.board) {
      const size = `[${v.b.w}×${v.b.h}]`;
      ax -= p.textWidth(size);
      p.fill(T.dim);
      p.text(size, ax, fy + 8);
    } else {
      const size = `[${v.own ? `${v.g.w}×${v.g.h}` : this.sizeOf(layer.id).join('×')}]`;
      const sw = p.textWidth(size);
      ax -= sw;
      p.fill(T.bright);
      p.text(size, ax, fy + 8);
      this.hits.push({ type: 'size', layerId: layer.id, x: ax - 3, y: fy - 4, w: sw + 6, h: 16 });
    }
    if ((v.own || (v.board && status.mutate)) && !still) {
      const bwid = b.w - 2 * m.pad;
      p.fill(T.faint);
      p.rect(b.x + m.pad, fy + 14, bwid, 4);
      p.fill(T.bright);
      p.rect(b.x + m.pad, fy + 14, bwid * ((bar % 4) / 4), 4);
    }
    const s = this.sel;
    if (s && s.layerId === layer.id && v.own) this.drawSelection(p, b, part);
  }

  drawSelection(p, b, part) {
    const T = Theme, m = this.m, s = this.sel;
    const px = b.x + part.x + s.x * part.cw, py = b.y + part.y + s.y * part.ch;
    p.noFill();
    p.stroke(T.accent);
    p.strokeWeight(3);
    p.rect(px + 1, py + 1, part.cw - 2, part.ch - 2);
    p.strokeWeight(1);
    p.noStroke();
    if (s.draft != null) {
      p.fill(T.bg);
      p.rect(px + 4, py + 4, part.cw - 8, part.ch - 8);
      p.fill(T.accent);
      const fs = Math.max(10, Math.min(30, part.cw * 0.36));
      p.textSize(fs);
      const t = (s.draft || '·').toUpperCase();
      p.text(t, px + (part.cw - p.textWidth(t)) / 2, py + part.ch / 2 + fs * 0.35);
    }
    const g = b.layer.grids[s.name];
    const keys = GridView.RULER.concat(Object.keys(g.sounds).map((k) => k.toUpperCase()), ['⌫', 'OK', '×']);
    const ry = b.y + b.h - GridView.FOOTER - GridView.RULER_H;
    p.noStroke();
    p.fill(T.bg);
    p.rect(b.x + 1, ry - 4, b.w - 2, GridView.RULER_H + 2);
    p.textSize(m.small);
    let rx = b.x + m.pad, row = 0;
    for (const k of keys) {
      const bw = Math.max(20, p.textWidth(k) + 10);
      if (rx + bw > b.x + b.w - m.pad) { rx = b.x + m.pad; row++; }
      const by = ry + row * 21;
      p.noFill();
      p.stroke(T.faint);
      p.rect(rx + 0.5, by + 0.5, bw - 1, 18);
      p.noStroke();
      p.fill(k === 'OK' ? T.bright : T.text);
      p.text(k, rx + (bw - p.textWidth(k)) / 2, by + 14);
      this.hits.push({ type: 'ruler', key: k === k.toUpperCase() && /^[A-Z]$/.test(k) ? k.toLowerCase() : k, x: rx, y: by, w: bw, h: 19 });
      rx += bw + 3;
    }
    if (s.error) { p.fill(T.err); p.textSize(m.small - 1); p.text(s.error.slice(0, 80), b.x + m.pad, b.y + b.h + 12); }
  }

  hit(mx, my) {
    if (!this.contains(mx, my)) return null;
    return this.hits.find((h) => mx >= h.x && mx <= h.x + h.w && my >= h.y && my <= h.y + h.h) || null;
  }

  // The cell under the mouse of a layer's own grid(): { layer, name, g, x, y, cell }.
  cellAt(mx, my) {
    if (!this.contains(mx, my)) return null;
    for (const b of this.boxes) {
      if (mx < b.x || mx > b.x + b.w || my < b.y || my > b.y + b.h) continue;
      const part = b.part;
      const cx = Math.floor((mx - b.x - part.x) / part.cw), cy = Math.floor((my - b.y - part.y) / part.ch);
      // a board's cell: { layer, board: its number }
      if (b.v.board) return cx >= 0 && cy >= 0 && cx < b.v.b.w && cy < b.v.b.h ? { layer: b.layer, name: null, board: cy * b.v.b.w + cx } : { layer: b.layer, name: null };
      if (!b.v.own) return { layer: b.layer, name: null };
      if (cx >= 0 && cy >= 0 && cx < b.v.g.w && cy < b.v.g.h) return { layer: b.layer, name: b.v.name, g: b.v.g, x: cx, y: cy, cell: b.v.g.rows[cy][cx] };
      return { layer: b.layer, name: null };
    }
    return null;
  }

  // ───── editing (a cell's text, written into the grid() in the layer's code) ─────

  select(layerId, name, x, y) { this.sel = { layerId, name, x, y, draft: null, error: null }; }

  static cellText(layer, name, x, y) {
    const g = layer.grids && layer.grids[name];
    const c = g && g.rows[y] && g.rows[y][x];
    return c ? c.raw : '.';
  }

  type(ch) {
    if (!this.sel) return;
    this.sel.draft = (this.sel.draft == null ? '' : this.sel.draft) + ch;
    this.sel.error = null;
  }

  backspace(layer) {
    if (!this.sel) return;
    const cur = this.sel.draft != null ? this.sel.draft : GridView.cellText(layer, this.sel.name, this.sel.x, this.sel.y);
    this.sel.draft = cur.slice(0, -1);
  }

  move(layer, dx, dy) {
    const s = this.sel;
    const g = s && layer && layer.grids && layer.grids[s.name];
    if (!g) return;
    s.x = (s.x + dx + g.w) % g.w;
    s.y = (s.y + dy + g.h) % g.h;
    s.draft = null;
    s.error = null;
  }

  contains(mx, my) {
    const a = this.area;
    return !!a && mx >= a.x && mx <= a.x + a.w + 8 && my >= a.y && my <= a.y + a.h;
  }

  wheel(delta) { this.scroll = Math.max(0, this.scroll + delta); }
};
