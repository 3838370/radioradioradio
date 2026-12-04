// @ts-check
import * as dom from '../ui/element.js';

/**
 * Sketch: a canvas with a draw loop, the mouse and the keys, and the small drawing API the
 * radio's views were written against. It replaces p5.js (and does what p5 did, the same way,
 * so every view draws exactly as before):
 *   - setup() once the page has loaded, then draw() on each animation frame, at most ~60 a
 *     second (frameRate(n) lowers it); the transform is reset (to the pixel density) before
 *     each draw;
 *   - styles persist between frames: fill / stroke / noFill / noStroke / strokeWeight,
 *     textSize / textFont / textAlign (p5's defaults: white fill, black stroke, round caps,
 *     12px sans-serif);
 *   - rect, line, text (outlined too once stroke() was called, unless noStroke), textWidth
 *     (tabs count as two spaces), beginShape / vertex / endShape, push / pop, translate,
 *     rotate, background, cursor;
 *   - mouseX / mouseY relative to the canvas; mousePressed / mouseDragged / mouseReleased /
 *     doubleClicked / mouseWheel (event.delta = deltaY) / keyPressed (not repeated while the
 *     key is held) / keyReleased / windowResized, from window events. A finger on the
 *     canvas presses, drags and releases as the mouse does (and counts once).
 *     A handler that returns false cancels the browser's default.
 *   - the DOM helpers (createDiv, createButton, createSlider...) from lib/ui/element.js.
 */
export class Sketch {
  LEFT = 'left';
  RIGHT = 'right';
  CENTER = 'center';
  TOP = 'top';
  BOTTOM = 'bottom';
  BASELINE = 'alphabetic';
  CLOSE = 'close';

  /** @param {(s: Sketch) => void} define sets setup, draw and the event handlers */
  constructor(define) {
    /** @type {HTMLCanvasElement | null} */
    this.canvas = null;
    /** @type {CanvasRenderingContext2D} */
    this.drawingContext = /** @type {any} */ (null);
    this.width = 100;
    this.height = 100;
    // whole canvas pixels per CSS pixel, rounded up (as p5 did: 1.25 → 2, sharp text)
    this._density = Math.ceil(window.devicePixelRatio) || 1;
    this.mouseX = 0;
    this.mouseY = 0;
    this.mouseIsPressed = false;
    this.key = '';
    this.keyCode = 0;
    this.deltaTime = 0;
    this.frameCount = 0;
    /** @type {Record<number, boolean>} */
    this._downKeys = {};
    this._style = {
      doFill: true, fillSet: false, doStroke: true, strokeSet: false,
      textSize: 12, textLeading: 15, leadingSet: false, textFont: 'sans-serif', textStyle: 'normal',
      textAlign: 'left', textBaseline: 'alphabetic',
    };
    /** @type {typeof this._style[]} */
    this._stack = [];
    /** @type {number[][]} */
    this._vertices = [];
    this._cursor = '';
    this._fps = 60;
    /** @type {any} */
    const self = this;
    self.setup = null;
    self.draw = null;
    define(this);
    this._listen();
    const start = () => this._start();
    if (document.readyState === 'complete') setTimeout(start, 0);
    else window.addEventListener('load', start, false);
  }

  // ───── the loop ─────

  _start() {
    /** @type {any} */
    const self = this;
    if (typeof self.setup === 'function') self.setup();
    this._lastFrame = performance.now();
    this._setupDone = true;
    const frame = () => {
      requestAnimationFrame(frame);
      const now = performance.now();
      const since = now - this._lastFrame;
      if (since < 1000 / this._fps - 5) return;
      this._redraw();
      this.deltaTime = now - this._lastFrame;
      this._lastFrame = now;
    };
    requestAnimationFrame(frame);
  }

  _redraw() {
    /** @type {any} */
    const self = this;
    if (!this._setupDone || typeof self.draw !== 'function' || !this.drawingContext || this._inDraw) return;
    this.resetMatrix();
    this.frameCount++;
    this._inDraw = true;
    try { self.draw(); } finally { this._inDraw = false; }
  }

  // ───── the canvas ─────

  /** Creates the canvas (CSS pixels), at the screen's pixel density. @param {number} w @param {number} h */
  createCanvas(w, h) {
    const c = document.createElement('canvas');
    c.id = 'defaultCanvas0';
    c.classList.add('p5Canvas');
    document.body.appendChild(c);
    this.canvas = c;
    this.drawingContext = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
    this._size(w, h);
    const ctx = this.drawingContext;
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#000000';
    ctx.lineCap = 'round';
    this._applyText();
    return new dom.Element(c);
  }

  /** @param {number} w @param {number} h */
  _size(w, h) {
    const c = /** @type {HTMLCanvasElement} */ (this.canvas);
    this.width = w;
    this.height = h;
    c.width = Math.floor(w * this._density);
    c.height = Math.floor(h * this._density);
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    this.drawingContext.scale(this._density, this._density);
  }

  /** Resizes the canvas, keeping the drawing state, and draws once. @param {number} w @param {number} h */
  resizeCanvas(w, h) {
    const ctx = /** @type {any} */ (this.drawingContext);
    /** @type {Record<string, any>} */
    const keep = {};
    for (const k in ctx) {
      const v = ctx[k];
      if (typeof v !== 'object' && typeof v !== 'function') keep[k] = v;
    }
    this._size(w, h);
    for (const k in keep) { try { ctx[k] = keep[k]; } catch (e) { /* read-only */ } }
    this._redraw();
  }

  /** Draws at most this many frames a second (60 by default). @param {number} fps */
  frameRate(fps) { this._fps = Math.max(1, Math.min(60, fps)); return this; }

  /**
   * The pixel density (canvas pixels per CSS pixel); with n, sets it (before createCanvas).
   * @param {number} [n]
   */
  pixelDensity(n) { if (n) this._density = n; return this._density; }

  resetMatrix() {
    this.drawingContext.setTransform(1, 0, 0, 1, 0, 0);
    this.drawingContext.scale(this._density, this._density);
    return this;
  }

  /** @param {string} type a CSS cursor */
  cursor(type) {
    if (type === this._cursor || !this.canvas) return;
    this._cursor = type;
    this.canvas.style.cursor = type;
  }

  // ───── colour and style ─────

  /**
   * A CSS colour from p5-style arguments: [r, g, b(, a)], (gray), (gray, alpha), (r, g, b),
   * (r, g, b, a) on 0..255, or a CSS string.
   * @param {any[]} args
   */
  static color(args) {
    let a = args;
    if (Array.isArray(a[0])) a = a[0];
    if (typeof a[0] === 'string') return a[0];
    const clamp = (/** @type {number} */ v) => Math.min(255, Math.max(0, Number(v)));
    let r, g, b, al = 255;
    if (a.length <= 2) { r = g = b = clamp(a[0]); if (a.length === 2) al = clamp(a[1]); }
    else { r = clamp(a[0]); g = clamp(a[1]); b = clamp(a[2]); if (a.length > 3 && a[3] != null) al = clamp(a[3]); }
    return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${al / 255})`;
  }

  /** @param {...any} args */
  fill(...args) {
    this._style.fillSet = true;
    this._style.doFill = true;
    this.drawingContext.fillStyle = Sketch.color(args);
    return this;
  }

  /** @param {...any} args */
  stroke(...args) {
    this._style.strokeSet = true;
    this._style.doStroke = true;
    this.drawingContext.strokeStyle = Sketch.color(args);
    return this;
  }

  noFill() { this._style.doFill = false; return this; }

  noStroke() { this._style.doStroke = false; return this; }

  /** @param {number} w */
  strokeWeight(w) { this.drawingContext.lineWidth = w === undefined || w === 0 ? 0.0001 : w; return this; }

  /** Fills the whole canvas, whatever the transform. @param {...any} args */
  background(...args) {
    const ctx = this.drawingContext;
    ctx.save();
    this.resetMatrix();
    ctx.fillStyle = Sketch.color(args);
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.restore();
    return this;
  }

  push() {
    this.drawingContext.save();
    this._stack.push(Object.assign({}, this._style));
    return this;
  }

  pop() {
    this.drawingContext.restore();
    const s = this._stack.pop();
    if (s) this._style = s;
    return this;
  }

  /** @param {number} x @param {number} y */
  translate(x, y) { this.drawingContext.translate(x, y); return this; }

  /** @param {number} a radians */
  rotate(a) { this.drawingContext.rotate(a); return this; }

  // ───── shapes ─────

  /** @param {number} x @param {number} y @param {number} w @param {number} h */
  rect(x, y, w, h) {
    const s = this._style;
    if (!s.doFill && !s.doStroke) return this;
    const ctx = this.drawingContext;
    ctx.beginPath();
    ctx.rect(x, y, w, h === undefined ? w : h);
    if (s.doFill) ctx.fill();
    if (s.doStroke) ctx.stroke();
    return this;
  }

  /** @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 */
  line(x1, y1, x2, y2) {
    if (!this._style.doStroke) return this;
    const ctx = this.drawingContext;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    return this;
  }

  /** @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 @param {number} x3 @param {number} y3 */
  triangle(x1, y1, x2, y2, x3, y3) {
    return this.beginShape().vertex(x1, y1).vertex(x2, y2).vertex(x3, y3).endShape(this.CLOSE);
  }

  beginShape() { this._vertices = []; return this; }

  /** @param {number} x @param {number} y */
  vertex(x, y) { this._vertices.push([x, y]); return this; }

  /** @param {string} [mode] CLOSE to close the shape */
  endShape(mode) {
    const v = this._vertices;
    const s = this._style;
    if (!v.length || (!s.doFill && !s.doStroke)) return this;
    const ctx = this.drawingContext;
    ctx.beginPath();
    v.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    if (mode === this.CLOSE) ctx.closePath();
    if (s.doFill) ctx.fill();
    if (s.doStroke) ctx.stroke();
    this._vertices = [];
    return this;
  }

  // ───── text ─────

  _applyText() {
    const s = this._style;
    let font = s.textFont || 'sans-serif';
    if (/\s/.test(font)) font = `"${font}"`;
    const ctx = this.drawingContext;
    if (!ctx) return;
    ctx.font = `${s.textStyle || 'normal'} ${s.textSize || 12}px ${font}`;
    ctx.textAlign = /** @type {CanvasTextAlign} */ (s.textAlign);
    ctx.textBaseline = /** @type {CanvasTextBaseline} */ (s.textBaseline === 'center' ? 'middle' : s.textBaseline);
  }

  /** Sets the text size (and the leading, 1.25×, unless set), or returns it. @param {number} [size] */
  textSize(size) {
    if (typeof size !== 'number') return this._style.textSize;
    this._style.textSize = size;
    if (!this._style.leadingSet) this._style.textLeading = size * 1.25;
    this._applyText();
    return this;
  }

  /** @param {string} [font] @param {number} [size] */
  textFont(font, size) {
    if (font === undefined) return this._style.textFont;
    this._style.textFont = font;
    if (size) this.textSize(size); else this._applyText();
    return this;
  }

  /** @param {string} [h] @param {string} [v] */
  textAlign(h, v) {
    if (h === undefined) return { horizontal: this._style.textAlign, vertical: this._style.textBaseline };
    this._style.textAlign = h;
    if (v !== undefined) this._style.textBaseline = v;
    this._applyText();
    return this;
  }

  /** @param {number} [n] */
  textLeading(n) {
    if (typeof n !== 'number') return this._style.textLeading;
    this._style.leadingSet = true;
    this._style.textLeading = n;
    return this;
  }

  /**
   * Draws text (tabs as two spaces; one line per \n). Outlined too when a stroke was set
   * and is on, as before.
   * @param {any} str @param {number} x @param {number} y
   */
  text(str, x, y) {
    const s = this._style;
    if (str === undefined || str === null || (!s.doFill && !s.doStroke)) return this;
    const lines = String(str).replace(/\t/g, '  ').split('\n');
    const ctx = this.drawingContext;
    let y0 = y;
    if (s.textBaseline === 'bottom') y0 -= (lines.length - 1) * s.textLeading;
    else if (s.textBaseline === 'center') y0 -= ((lines.length - 1) * s.textLeading) / 2;
    lines.forEach((line, i) => {
      const ly = y0 + i * s.textLeading;
      if (s.doStroke && s.strokeSet) ctx.strokeText(line, x, ly);
      if (s.doFill) {
        if (!s.fillSet) ctx.fillStyle = '#000000';
        ctx.fillText(line, x, ly);
      }
    });
    return this;
  }

  /** The widest line's width at the current font (tabs as two spaces). @param {any} str */
  textWidth(str) {
    const t = String(str);
    if (!t.length) return 0;
    let w = 0;
    for (const line of t.replace(/\t/g, '  ').split(/\r?\n|\r|\n/g)) w = Math.max(w, this.drawingContext.measureText(line).width);
    return w;
  }

  // ───── the DOM helpers ─────

  /** @param {string} [html] */
  createDiv(html) { return dom.createDiv(html); }
  /** @param {string} [html] */
  createSpan(html) { return dom.createSpan(html); }
  /** @param {string} [html] */
  createP(html) { return dom.createP(html); }
  /** @param {string} tag @param {string} [html] */
  createElement(tag, html) { return dom.createElement(tag, html); }
  /** @param {string} label @param {string} [value] */
  createButton(label, value) { return dom.createButton(label, value); }
  /** @param {number} min @param {number} max @param {number} [value] @param {number} [step] */
  createSlider(min, max, value, step) { return dom.createSlider(min, max, value, step); }
  /** @param {boolean} [multiple] */
  createSelect(multiple) { return dom.createSelect(multiple); }
  /** @param {string} [label] @param {boolean} [checked] */
  createCheckbox(label, checked) { return dom.createCheckbox(label, checked); }
  /** @param {string} [value] @param {string} [type] */
  createInput(value, type) { return dom.createInput(value, type); }
  /** @param {(f: dom.PickedFile) => void} cb @param {boolean} [multiple] */
  createFileInput(cb, multiple) { return dom.createFileInput(cb, multiple); }
  /** @param {string} selector */
  select(selector) { return dom.select(selector); }

  // ───── the mouse and the keys ─────

  /** @param {any} e */
  _mouseAt(e) {
    if (!this.canvas || (e.touches && e.touches.length === 0)) return;
    let n = e;
    if (n && !n.clientX) n = n.touches ? n.touches[0] : n.changedTouches ? n.changedTouches[0] : n;
    if (!n) return;
    const r = this.canvas.getBoundingClientRect();
    const sx = this.canvas.scrollWidth / this.width || 1;
    const sy = this.canvas.scrollHeight / this.height || 1;
    this.mouseX = (n.clientX - r.left) / sx;
    this.mouseY = (n.clientY - r.top) / sy;
  }

  /**
   * Calls a handler, cancelling the default when it returns false.
   * @param {string} name @param {Event} e
   */
  _call(name, e) {
    /** @type {any} */
    const self = this;
    if (typeof self[name] !== 'function') return;
    if (self[name](e) === false) e.preventDefault();
  }

  _listen() {
    const opts = { passive: false };
    window.addEventListener('mousedown', (e) => { this.mouseIsPressed = true; this._mouseAt(e); this._call('mousePressed', e); }, opts);
    window.addEventListener('mousemove', (e) => {
      this._mouseAt(e);
      this._call(this.mouseIsPressed ? 'mouseDragged' : 'mouseMoved', e);
    }, opts);
    window.addEventListener('mouseup', (e) => { this.mouseIsPressed = false; this._call('mouseReleased', e); }, opts);
    // A finger on the canvas presses, drags and releases like the mouse (so the XY pad and
    // the numbers can be dragged); the browser's own mouse events for it are cancelled, so a
    // tap counts once. Elsewhere (buttons, sliders) the browser handles the touch.
    let touching = false;
    window.addEventListener('touchstart', (e) => {
      this.mouseIsPressed = true;
      this._mouseAt(e);
      if (e.target !== this.canvas || e.touches.length !== 1) return;
      touching = true;
      e.preventDefault();
      this._call('mousePressed', e);
    }, opts);
    window.addEventListener('touchmove', (e) => {
      this._mouseAt(e);
      if (touching) e.preventDefault();
      this._call('mouseDragged', e);
    }, opts);
    const touchEnd = (/** @type {TouchEvent} */ e) => {
      this.mouseIsPressed = false;
      this._mouseAt(e);
      if (!touching) return;
      touching = false;
      if (e.cancelable) e.preventDefault();
      this._call('mouseReleased', e);
    };
    window.addEventListener('touchend', touchEnd, opts);
    window.addEventListener('touchcancel', touchEnd, opts);
    window.addEventListener('dblclick', (e) => this._call('doubleClicked', e), opts);
    window.addEventListener('wheel', (e) => {
      /** @type {any} */ (e).delta = e.deltaY;
      this._call('mouseWheel', e);
    }, opts);
    window.addEventListener('keydown', (e) => {
      if (this._downKeys[e.which]) return; // held: no repeats
      this._downKeys[e.which] = true;
      this.keyCode = e.which;
      this.key = e.key || String.fromCharCode(e.which);
      this._call('keyPressed', e);
    }, opts);
    window.addEventListener('keyup', (e) => {
      this._downKeys[e.which] = false;
      this.key = e.key || String.fromCharCode(e.which);
      this.keyCode = e.which;
      this._call('keyReleased', e);
    }, opts);
    window.addEventListener('blur', () => { this._downKeys = {}; });
    window.addEventListener('resize', (e) => this._call('windowResized', e));
  }
}
