import { Arc } from '../music/Arc.js';
import { App } from '../App.js';
import { Genres } from '../music/Genres.js';
import { Theme } from './Theme.js';

// Hud: two small terminal lines. Play/pause (▶ while playing, ❚❚ while paused), the name, the
// genre drift (one meter per genre) and [↻ REFRESH] on top; key, chord, tempo, bar, next change and energy below. Clicking a
// genre's name turns it on or off (struck-through genres never play).
export class Hud {
  static HEIGHT = 50;

  constructor() {
    this.hits = []; // { type: 'genre', g } | { type: 'refresh' } | { type: 'play' }, with x, y, w, h
  }

  hit(mx, my) {
    return this.hits.find((h) => mx >= h.x && mx <= h.x + h.w && my >= h.y && my <= h.y + h.h) || null;
  }

  meter(p, x, y, value, cells = 8) {
    const T = Theme;
    for (let k = 0; k < cells; k++) {
      const on = k < Math.round(value * cells);
      p.fill(on ? T.text : T.faint);
      p.rect(x + k * 6, y, 4, 8);
    }
    return x + cells * 6;
  }

  draw(p, w, s) {
    const T = Theme;
    p.noStroke();
    p.fill(T.panel);
    p.rect(0, 0, w, Hud.HEIGHT);
    p.fill(T.faint);
    p.rect(0, Hud.HEIGHT - 1, w, 1);
    this.hits = [];
    // play / pause, left of the name: the symbol is the state now (▶ playing, ❚❚ paused)
    p.fill(s.hover === 'play' ? T.bright : T.text);
    if (s.paused) { p.rect(14, 12, 3, 11); p.rect(20, 12, 3, 11); }
    else p.triangle(14, 12, 14, 23, 23, 17.5);
    this.hits.push({ type: 'play', x: 8, y: 6, w: 22, h: 22 });

    p.textFont(T.font);
    p.textSize(T.size.title);
    p.fill(T.bright);
    const titleW = App.tracked(p, App.NAME, 32, 21, 0.2, 'left');

    p.textSize(T.size.small);
    let x = 32 + titleW + 18;
    for (const g of Genres.LIST) {
      const wgt = s.weights[g];
      const on = s.genres.includes(g);
      const label = Genres.label(g).toUpperCase();
      const lw = p.textWidth(label);
      p.fill(!on ? T.faint : wgt > 0.5 ? T.bright : T.dim);
      p.text(label, x, 21);
      if (!on) p.rect(x - 1, 17, lw + 2, 1); // struck through: this genre won't play
      this.hits.push({ type: 'genre', g, x: x - 3, y: 6, w: lw + 6 + 30, h: 22 });
      x = this.meter(p, x + lw + 6, 13, on ? wgt : 0, 5) + 14;
    }
    // The arc section; MANUAL while the listener steers it (layers or tempo on manual).
    const sec = `· ${Arc.label(s.section).toUpperCase()}`;
    p.fill(T.text);
    p.text(sec, x, 21);
    let sectionEnd = x + p.textWidth(sec);
    if (s.steered) {
      p.fill(T.dim);
      p.text(' MANUAL', sectionEnd, 21);
      sectionEnd += p.textWidth(' MANUAL');
    }

    const refresh = '[↻ RENOVAR]';
    const rw = p.textWidth(refresh);
    if (w - 14 - rw > sectionEnd + 18) {
      p.fill(s.hover === 'refresh' ? T.bright : T.dim);
      p.text(refresh, w - 14 - rw, 21);
      this.hits.push({ type: 'refresh', x: w - 14 - rw - 3, y: 6, w: rw + 6, h: 22 });
    }

    const parts = [
      `${s.keyName.toUpperCase()} · ${s.chord}`,
      `${s.bpm.toFixed(1)} BPM`,
      // the cycle lengths playing, in 16th steps: 16 = a bar; 12 · 16 · 20 = polyrhythm
      ...(s.steps && s.steps.length ? [`${s.steps.join(' · ')} PASSOS`] : []),
      `COMPASSO ${s.bar}`,
      // LOCK (the freeze setting) holds the code; the layer count still follows a manual density
      s.freeze ? 'CÓDIGO BLOQUEADO' : `PRÓXIMA ${s.nextMove}`,
    ];
    x = 14;
    for (const part of parts) {
      p.fill(T.dim);
      p.text(part, x, 41);
      x += p.textWidth(part) + 18;
    }
    p.text('ENERGIA', x, 41);
    const end = this.meter(p, x + p.textWidth('ENERGIA') + 6, 33, s.energy, 10);
    if (w - 14 - p.textWidth(s.stats) > end + 18) {
      p.fill(T.dim);
      p.textAlign(p.RIGHT);
      p.text(s.stats, w - 14, 41);
      p.textAlign(p.LEFT);
    }
  }
};
