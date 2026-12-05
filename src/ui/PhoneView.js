import { App } from '../App.js';
import { Arc } from '../music/Arc.js';
import { Genres } from '../music/Genres.js';
import { Theme } from './Theme.js';

// PhoneView: the stage on a phone (App.phone, see PhoneView.QUERY). The radio plays the same;
// the stage shows only what a finger can use: play / pause, the genres (a tap turns one on or
// off), where the set is, the full code (live, to read and copy), a row with the EQ, the
// spectrum and the XY pad (filter ←→, space ↕), and, in grey beside the name, a note that
// the full version is on a computer. Under the code, the strip's mudanças, densidade and
// tempo; then the effect pads and, at the very bottom, the EQ row (styles.css lays #top and #fxbar over the
// stage at --phone-top and --phone-pads-top).
export class PhoneView {
  // a narrow window (a phone upright, or a computer window made narrow), or a touch screen
  // lying down; styles.css has the same media query. The audio's lite mode is apart
  // (App.lite: touch or few cores), so a narrow window on a computer plays in full.
  static QUERY = '(max-width: 600px), (pointer: coarse) and (max-height: 500px)';
  // An HTML strip laid over the stage (styles.css): its top, written only when it moves.
  static place(name, px) {
    const v = Math.round(px) + 'px';
    if (document.documentElement.style.getPropertyValue(name) !== v) document.documentElement.style.setProperty(name, v);
  }

  static NOTE = ['PARA A VERSÃO COMPLETA', 'USA UM COMPUTADOR'];

  constructor() {
    this.hits = []; // { type: 'play' | 'refresh' | 'genre', g?, x, y, w, h }
  }

  hit(mx, my) {
    return this.hits.find((h) => mx >= h.x && mx <= h.x + h.w && my >= h.y && my <= h.y + h.h) || null;
  }

  // A press on the stage: the buttons, or the XY pad (dragged as on the computer, Input.dragMove).
  press(app, mx, my) {
    const h = this.hit(mx, my);
    if (h) {
      if (h.type === 'play') app.togglePause();
      else if (h.type === 'refresh') app.composer.refreshAll();
      else app.toggleGenre(h.g);
      return;
    }
    if (app.xy.contains(mx, my)) {
      app.drag = { type: 'xy' };
      app.xy.set(mx, my);
    } else if (app.eqCurve && app.eqCurve.contains(mx, my)) {
      app.drag = { type: 'eq' };
      app.eqCurve.press(mx, my);
    } else if (app.fullCode.contains(mx, my)) {
      const b = app.fullCode.hit(mx, my);
      if (b && b.type === 'copy') app.copyFullCode();
      else app.drag = { type: 'codeswipe', y: my }; // a finger scrolls the code (Input.dragMove)
    }
  }

  meter(p, x, y, value, cells, cw = 6) {
    for (let k = 0; k < cells; k++) {
      p.fill(k < Math.round(value * cells) ? Theme.text : Theme.faint);
      p.rect(x + k * cw, y, cw - 2, 8);
    }
  }

  draw(p, app, now) {
    const T = Theme;
    const w = p.width, h = p.height;
    this.hits = [];
    p.noStroke();
    p.textFont(T.font);

    // play / pause and the name; ↻ on the right
    p.fill(T.text);
    if (app.paused) { p.rect(16, 16, 4, 14); p.rect(24, 16, 4, 14); }
    else p.triangle(16, 16, 16, 30, 28, 23);
    this.hits.push({ type: 'play', x: 4, y: 4, w: 40, h: 38 });
    p.textSize(T.size.title);
    p.fill(T.bright);
    const nameEnd = 40 + App.tracked(p, App.NAME, 40, 28, 0.15, 'left');
    p.textSize(T.size.small);
    p.fill(T.dim);
    p.textAlign(p.RIGHT);
    p.text('[↻]', w - 14, 28);
    // the note, in grey, between the name and ↻: one line if it fits, else two, the type made
    // smaller until it fits
    const noteRight = w - 14 - p.textWidth('[↻]') - 10, room = noteRight - nameEnd - 12;
    const one = PhoneView.NOTE.join(' ');
    const lines = p.textWidth(one) <= room ? [one] : PhoneView.NOTE;
    const widest = Math.max(...lines.map((l) => p.textWidth(l)));
    p.textSize(Math.max(6, T.size.small * Math.min(1, room / widest)));
    p.fill(T.dim);
    if (lines.length === 1) p.text(lines[0], noteRight, 27);
    else { p.text(lines[0], noteRight, 22); p.text(lines[1], noteRight, 33); }
    p.textSize(T.size.small);
    p.textAlign(p.LEFT);
    this.hits.push({ type: 'refresh', x: w - 48, y: 4, w: 44, h: 38 });

    // From the foot up: the EQ row at the very bottom, the effect pads (HTML, over the stage at
    // --phone-pads-top) above it, the sliders (HTML, at --phone-top) above the pads; the code
    // fills what's left between the set's lines and the sliders.
    const rowH = 65, rowY = h - 12 - rowH;
    const pads = document.getElementById('fxbar');
    const padsTop = rowY - 10 - (pads ? pads.offsetHeight : 0);
    PhoneView.place('--phone-pads-top', padsTop);
    const top = document.getElementById('top');
    const slidersTop = padsTop - 8 - (top ? top.offsetHeight : 0);
    PhoneView.place('--phone-top', slidersTop);

    // the genres: four buttons in a row, each its name and meter side by side on one line
    // (struck through: off)
    const weights = app.drift.weights();
    const allowed = app.drift.allowed;
    const gy = 50, gh = 30, gw = (w - 24) / Genres.LIST.length, cw = 5, meterW = 5 * cw - 2;
    Genres.LIST.forEach((g, i) => {
      const x = 12 + i * gw;
      const on = allowed.includes(g);
      const label = Genres.label(g).toUpperCase();
      p.fill(T.faint);
      p.rect(x + 2, gy, gw - 4, 1);
      p.rect(x + 2, gy + gh - 1, gw - 4, 1);
      const tw = p.textWidth(label), lx = x + gw / 2 - (tw + 6 + meterW) / 2;
      p.fill(!on ? T.faint : weights[g] > 0.5 ? T.bright : T.dim);
      p.text(label, lx, gy + 19);
      if (!on) p.rect(lx - 1, gy + 15, tw + 2, 1);
      this.meter(p, lx + tw + 6, gy + 11, on ? weights[g] : 0, 5, cw);
      this.hits.push({ type: 'genre', g, x: x + 2, y: gy, w: gw - 4, h: gh });
    });

    // where the set is
    let y = gy + gh + 22;
    p.fill(T.text);
    const sec = Arc.label(app.arc.section).toUpperCase() + (app.arc.held ? ' · MANUAL' : '');
    p.text(sec, 14, y);
    p.fill(T.dim);
    p.textAlign(p.RIGHT);
    p.text(`${app.harmony.keyName().toUpperCase()} · ${app.harmony.chordName(app.composer.bar)} · ${app.clock.bpm.toFixed(0)} BPM`, w - 14, y);
    p.textAlign(p.LEFT);
    y += 18;
    p.text('ENERGIA', 14, y);
    this.meter(p, 14 + p.textWidth('ENERGIA') + 8, y - 8, app.composer.energy, 10);
    p.textAlign(p.RIGHT);
    p.text(`COMPASSO ${app.composer.bar}`, w - 14, y);
    p.textAlign(p.LEFT);

    // the bottom row: the EQ (dragged), the spectrum, the level and the XY pad (filter ←→,
    // space ↕), as on the computer (a low row: 3/4 of the computer's; the XY pad keeps its width)
    const xyW = 86;
    const xyX = w - 12 - xyW;
    app.xy.draw(p, xyX, rowY, xyW, rowH);
    app.meter.draw(p, xyX - 14, rowY, 5, rowH, app.audio && app.audio.mixer ? app.audio.mixer.level() : null);
    if (app.eqCurve && app.spectrum) {
      const room = xyX - 22 - 12;
      const eqW = Math.round(room * 0.5);
      app.eqCurve.draw(p, 12, rowY, eqW, rowH);
      app.spectrum.draw(p, 12 + eqW + 10, rowY + 13, room - eqW - 10, rowH - 14);
    }
    p.noStroke();

    // the full code, live, in the space between (a finger scrolls it; [COPIAR] copies it)
    y += 14;
    const layers = [...app.composer.layers.values()];
    const m = app.grid.metrics(p, w - 24);
    const flashes = layers.map((l) => (app.grid.cards.get(l.id) || {}).flashAt || 0);
    app.fullCode.draw(p, 12, y, w - 24, Math.max(40, slidersTop - 8 - y), m, app.fullCodeText(), flashes, now, ['copy']);
    p.noStroke();
  }
};
