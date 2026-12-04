import { App } from '../App.js';
import { Arc } from '../music/Arc.js';
import { Genres } from '../music/Genres.js';
import { PatternBank } from '../music/PatternBank.js';
import { Theme } from './Theme.js';

// PhoneView: the stage on a phone (App.phone, see PhoneView.QUERY). The radio plays the same;
// the stage shows only what a finger can use: play / pause, the genres (a tap turns one on or
// off), where the set is, the layers playing, the XY pad (filter ←→, space ↕), the EQ and the
// spectrum, and a note that
// the code, the grids and the panels are on the computer. The strip above keeps variação,
// densidade and volume; the effect pads stay below (styles.css, body.phone).
export class PhoneView {
  // a touch screen this small (portrait or landscape); styles.css has the same media query
  static QUERY = '(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (max-height: 500px)';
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
    App.tracked(p, App.NAME, 40, 28, 0.15, 'left');
    p.textSize(T.size.small);
    p.fill(T.dim);
    p.textAlign(p.RIGHT);
    p.text('[↻]', w - 14, 28);
    p.textAlign(p.LEFT);
    this.hits.push({ type: 'refresh', x: w - 48, y: 4, w: 44, h: 38 });

    // the genres: four buttons in a row, each with its meter (struck through: off)
    const weights = app.drift.weights();
    const allowed = app.drift.allowed;
    const gy = 50, gh = 46, gw = (w - 24) / Genres.LIST.length;
    Genres.LIST.forEach((g, i) => {
      const x = 12 + i * gw;
      const on = allowed.includes(g);
      const label = Genres.label(g).toUpperCase();
      p.fill(T.faint);
      p.rect(x + 2, gy, gw - 4, 1);
      p.rect(x + 2, gy + gh - 1, gw - 4, 1);
      p.textAlign(p.CENTER);
      p.fill(!on ? T.faint : weights[g] > 0.5 ? T.bright : T.dim);
      p.text(label, x + gw / 2, gy + 19);
      if (!on) p.rect(x + gw / 2 - p.textWidth(label) / 2 - 1, gy + 15, p.textWidth(label) + 2, 1);
      p.textAlign(p.LEFT);
      this.meter(p, x + gw / 2 - 15, gy + 28, on ? weights[g] : 0, 5);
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

    // the layers playing; each lights up as its code plays
    y += 24;
    const layers = [...app.composer.layers.values()];
    const cols = 3, lw = (w - 24) / cols;
    layers.forEach((l, i) => {
      const x = 12 + (i % cols) * lw, ly = y + Math.floor(i / cols) * 18;
      const card = app.grid.cards.get(l.id);
      const lit = card && card.flashAt && now - card.flashAt < 160;
      p.fill(l.muted ? T.faint : lit ? T.bright : T.dim);
      p.rect(x + 2, ly - 7, 5, 5);
      p.text(PatternBank.roleLabel(l.role).toUpperCase(), x + 12, ly);
    });
    y += Math.max(1, Math.ceil(layers.length / cols)) * 18 + 4;

    // the note at the foot; above it the EQ (dragged) and the spectrum, as on the computer;
    // the XY pad in the space left
    const noteY = h - 30;
    const eqH = 86, eqY = noteY - 24 - eqH;
    const size = Math.max(60, Math.min(w - 28, eqY - 26 - y - 8));
    const px = (w - size) / 2 + 6;
    app.xy.draw(p, px, y, size, size);
    app.meter.draw(p, px - 14, y, 5, size, app.audio && app.audio.mixer ? app.audio.mixer.level() : null);
    p.noStroke();
    p.fill(T.dim);
    p.text('FILTRO ←→ · ESPAÇO ↕', px, y + size + 14);
    if (app.eqCurve && app.spectrum) {
      const eqW = Math.round((w - 24) * 0.42);
      app.eqCurve.draw(p, 12, eqY, eqW, eqH);
      app.spectrum.draw(p, 12 + eqW + 12, eqY + 13, w - 24 - eqW - 12, eqH - 14);
      p.noStroke();
    }

    p.fill(T.faint);
    p.rect(12, noteY - 16, w - 24, 1);
    p.textAlign(p.CENTER);
    p.fill(T.text);
    p.text(PhoneView.NOTE.join(' '), w / 2, noteY);
    p.fill(T.dim);
    p.text('CÓDIGO · GRELHAS · PAINÉIS', w / 2, noteY + 16);
    p.textAlign(p.LEFT);
  }
};
