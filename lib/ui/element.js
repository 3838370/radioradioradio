// @ts-check
/**
 * Element: a thin wrapper over an HTML element, with the small API the radio's panels were
 * written against (it replaces p5's DOM helpers, which the radio used before; the behaviour
 * is the same on purpose, so the panels look and act exactly as they did):
 *   parent, addClass, removeClass, hasClass, html, attribute, style, position, size,
 *   show (display: block), hide, value, checked, option, selected, id, remove,
 *   and one listener per event: mousePressed (mousedown), mouseReleased, doubleClicked,
 *   mouseWheel, changed (change), input.
 * New elements go into document.body until parent() moves them, as before.
 */
export class Element {
  /** @param {HTMLElement} elt */
  constructor(elt) {
    this.elt = elt;
    /** @type {Record<string, EventListener>} one listener per event type, as before */
    this._events = {};
  }

  /**
   * Moves this element into another (an Element, an HTMLElement or an id, with or
   * without '#'); with no argument, returns the parent node.
   * @param {Element | HTMLElement | string} [p]
   */
  parent(p) {
    if (p === undefined) return this.elt.parentNode;
    let node = null;
    if (typeof p === 'string') node = document.getElementById(p.replace(/^#/, ''));
    else if (p instanceof Element) node = p.elt;
    else node = p;
    if (node) node.appendChild(this.elt);
    return this;
  }

  /** @param {string} c */
  addClass(c) {
    if (this.elt.className) {
      if (!this.hasClass(c)) this.elt.className = this.elt.className + ' ' + c;
    } else {
      this.elt.className = c;
    }
    return this;
  }

  /** @param {string} c */
  removeClass(c) { this.elt.classList.remove(c); return this; }

  /** @param {string} c */
  hasClass(c) { return this.elt.classList.contains(c); }

  /**
   * Sets (or appends to) the inner HTML; with no argument, returns it.
   * @param {string} [html] @param {boolean} [append]
   */
  html(html, append) {
    if (html === undefined) return this.elt.innerHTML;
    if (append) this.elt.innerHTML += html;
    else this.elt.innerHTML = html;
    return this;
  }

  /** @param {string} name @param {any} [value] */
  attribute(name, value) {
    if (value === undefined) return this.elt.getAttribute(name);
    this.elt.setAttribute(name, value);
    return this;
  }

  /** @param {string} name */
  removeAttribute(name) { this.elt.removeAttribute(name); return this; }

  /** @param {string} prop @param {any} [value] */
  style(prop, value) {
    const s = /** @type {any} */ (this.elt.style);
    if (value === undefined) {
      if (prop.indexOf(':') === -1) return getComputedStyle(this.elt).getPropertyValue(prop);
      for (const decl of prop.split(';')) {
        const [k, v] = decl.split(':');
        if (k && v) s[k.trim()] = v.trim();
      }
      return this;
    }
    s[prop] = value;
    return this;
  }

  /** Absolute position in px (or the current offset with no arguments). @param {number} [x] @param {number} [y] */
  position(x, y) {
    if (x === undefined) return { x: this.elt.offsetLeft, y: this.elt.offsetTop };
    this.elt.style.position = 'absolute';
    this.elt.style.left = x + 'px';
    this.elt.style.top = y + 'px';
    return this;
  }

  /** Size in px (or the current size with no arguments). @param {number} [w] @param {number} [h] */
  size(w, h) {
    if (w === undefined) return { width: this.elt.offsetWidth, height: this.elt.offsetHeight };
    this.elt.style.width = w + 'px';
    if (h !== undefined) this.elt.style.height = h + 'px';
    return this;
  }

  show() { this.elt.style.display = 'block'; return this; }

  hide() { this.elt.style.display = 'none'; return this; }

  /**
   * Sets the value, or returns it (a number for a range input, else the text).
   * @param {any} [v]
   */
  value(v) {
    const e = /** @type {any} */ (this.elt);
    if (v !== undefined) { e.value = v; return this; }
    return e.type === 'range' ? parseFloat(e.value) : e.value;
  }

  /** @param {string} [v] */
  id(v) {
    if (v === undefined) return this.elt.id;
    this.elt.id = v;
    return this;
  }

  remove() {
    for (const [type, f] of Object.entries(this._events)) this.elt.removeEventListener(type, f, false);
    this._events = {};
    if (this.elt.parentNode) this.elt.parentNode.removeChild(this.elt);
  }

  /**
   * One listener per event type: a new one replaces the old; false removes it.
   * @param {string} type @param {((e: any) => any) | false} fn
   */
  _listen(type, fn) {
    const old = this._events[type];
    if (old) { this.elt.removeEventListener(type, old, false); delete this._events[type]; }
    if (fn === false || fn == null) return this;
    const f = (/** @type {Event} */ e) => fn.call(this, e);
    this.elt.addEventListener(type, f, false);
    this._events[type] = f;
    return this;
  }

  /** @param {((e: any) => any) | false} fn */
  mousePressed(fn) { return this._listen('mousedown', fn); }
  /** @param {((e: any) => any) | false} fn */
  mouseReleased(fn) { return this._listen('mouseup', fn); }
  /** @param {((e: any) => any) | false} fn */
  doubleClicked(fn) { return this._listen('dblclick', fn); }
  /** @param {((e: any) => any) | false} fn */
  mouseWheel(fn) { return this._listen('wheel', fn); }
  /** @param {((e: any) => any) | false} fn */
  changed(fn) { return this._listen('change', fn); }
  /** @param {((e: any) => any) | false} fn */
  input(fn) { return this._listen('input', fn); }
}

/** A <select>: option(name, value), selected(value). */
export class SelectElement extends Element {
  /**
   * Adds an option (or gives an existing one with that text a new value).
   * @param {string} name @param {string | number} [value]
   */
  option(name, value) {
    if (name === undefined) return this;
    const sel = /** @type {HTMLSelectElement} */ (this.elt);
    let opt = null;
    for (const o of sel.options) if (o.textContent === String(name)) { opt = o; break; }
    if (value === undefined) value = name;
    if (opt) { opt.value = String(value); return this; }
    opt = document.createElement('option');
    opt.textContent = String(name);
    opt.value = String(value);
    sel.appendChild(opt);
    return this;
  }

  /** Selects the option with this value, or returns the selected value. @param {string | number} [value] */
  selected(value) {
    const sel = /** @type {HTMLSelectElement} */ (this.elt);
    if (value === undefined) return sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex].value : '';
    for (const o of sel.options) if (o.value === String(value)) { o.selected = true; break; }
    return this;
  }

  /** @param {string} name */
  disable(name) {
    const sel = /** @type {HTMLSelectElement} */ (this.elt);
    if (name === undefined) { sel.disabled = true; return this; }
    for (const o of sel.options) if (o.value === name) o.disabled = true;
    return this;
  }

  enable() { /** @type {HTMLSelectElement} */ (this.elt).disabled = false; return this; }
}

/** A checkbox: a div holding a label with the input and the text, as before. */
export class CheckboxElement extends Element {
  /** @param {boolean} [on] */
  checked(on) {
    const cb = /** @type {HTMLInputElement | null} */ (this.elt.querySelector('input'));
    if (!cb) return this;
    if (on === undefined) return cb.checked;
    cb.checked = !!on;
    return this;
  }
}

/**
 * What a file input hands its callback: the File, its name and type (the radio uses .file).
 * @typedef {{ file: File, name: string, type: string, subtype: string, size: number }} PickedFile
 */

/** @param {HTMLElement} elt */
function add(elt) {
  document.body.appendChild(elt);
  return elt;
}

/** @param {string} tag @param {string} [html] */
export function createElement(tag, html) {
  const elt = document.createElement(tag);
  if (html !== undefined) elt.innerHTML = html;
  return new Element(add(elt));
}

/** @param {string} [html] */
export const createDiv = (html = '') => createElement('div', html);
/** @param {string} [html] */
export const createSpan = (html = '') => createElement('span', html);
/** @param {string} [html] */
export const createP = (html = '') => createElement('p', html);

/** @param {string} label @param {string} [value] */
export function createButton(label, value) {
  const elt = document.createElement('button');
  elt.innerHTML = label;
  if (value) elt.value = value;
  return new Element(add(elt));
}

/**
 * @param {number} min @param {number} max @param {number} [value] @param {number} [step]
 * (step 0 means any value)
 */
export function createSlider(min, max, value, step) {
  const elt = document.createElement('input');
  elt.type = 'range';
  elt.min = String(min);
  elt.max = String(max);
  if (step === 0) elt.step = '0.000000000000000001';
  else if (step) elt.step = String(step);
  if (typeof value === 'number') elt.value = String(value);
  return new Element(add(elt));
}

/** @param {boolean} [multiple] */
export function createSelect(multiple) {
  const elt = document.createElement('select');
  if (multiple) elt.setAttribute('multiple', 'true');
  return new SelectElement(add(elt));
}

/** @param {string} [label] @param {boolean} [checked] */
export function createCheckbox(label, checked) {
  const elt = document.createElement('div');
  const box = document.createElement('input');
  box.type = 'checkbox';
  const lab = document.createElement('label');
  lab.appendChild(box);
  elt.appendChild(lab);
  if (label) {
    const span = document.createElement('span');
    span.innerHTML = label;
    lab.appendChild(span);
  }
  if (checked) box.checked = true;
  return new CheckboxElement(add(elt));
}

/** @param {string} [value] @param {string} [type] */
export function createInput(value = '', type = 'text') {
  const elt = document.createElement('input');
  elt.type = type;
  elt.value = value;
  return new Element(add(elt));
}

/**
 * A file picker: the callback gets each picked file as { file, name, type, subtype, size }.
 * @param {(f: PickedFile) => void} callback @param {boolean} [multiple]
 */
export function createFileInput(callback, multiple = false) {
  const elt = document.createElement('input');
  elt.type = 'file';
  if (multiple) elt.multiple = true;
  elt.addEventListener('change', () => {
    for (const file of elt.files || []) {
      const [type, subtype] = (file.type || '').split('/');
      callback({ file, name: file.name, type: type || '', subtype: subtype || '', size: file.size });
    }
  }, false);
  return new Element(add(elt));
}

/** The first element matching a selector, wrapped (or null). @param {string} selector */
export function select(selector) {
  const elt = /** @type {HTMLElement | null} */ (document.querySelector(selector));
  return elt ? new Element(elt) : null;
}
