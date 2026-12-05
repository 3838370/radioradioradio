import { PatternBank } from './PatternBank.js';
import { CodeTools } from '../lang/CodeTools.js';
import { Layer } from '../lang/Layer.js';
import { Memory } from './Memory.js';
import { Variation } from './Variation.js';
import { GridMaker } from './GridMaker.js';
import { Melody } from './Melody.js';
import { GridGen } from './GridGen.js';
import { Bus } from '../audio/Bus.js';
import { MathUtil } from '../core/MathUtil.js';

// Layers: the layers playing (one per role) and everything about their life: coming in as a
// fresh version of their pattern, fading out, being swapped, getting new params, being muted,
// locked or edited by the listener. The Composer decides; this class carries it out.
// `c` is the Composer (its clock, coder, audio, settings, genre...). `map`: role -> Layer.
export class Layers {
  constructor(c) {
    this.c = c;
    this.map = new Map();
    this.serial = 0;
    this.recent = [];              // last pattern ids heard, avoided when choosing
    this.solos = new Set();        // roles on solo [S]: when any is on, only they are heard
    this.volumes = new Map();      // role -> the listener's volume (sequencer slider; 1 as composed)
    this.marks = new Set();        // bars where a layer comes in or goes out (no grid changes then)
    this.memory = new Memory(); // everything heard this session (fatigue, versions)
    this.variation = new Variation({
      rng: c.rng,
      synthExists: (n) => (c.instruments ? c.instruments.has(n) : true),
      sampleCount: (f) => c.samples.count(f),
    });
  }

  get size() { return this.map.size; }
  get(role) { return this.map.get(role); }
  has(role) { return this.map.has(role); }
  values() { return this.map.values(); }
  // the layers the composer may swap or drop: not locked, not added by hand (+)
  free() { return [...this.map.values()].filter((l) => !l.locked && !l.keep); }
  find(id) { return [...this.map.values()].find((l) => l.id === id) || null; }

  // A layer's code carries everything that makes its sound: the inst(...) definitions of
  // the instruments it plays, then the pattern.
  fullCode(code) {
    return this.c.instruments ? CodeTools.withInstruments(code, this.c.instruments) : code;
  }

  // A new version of a pattern: some of its params (instruments, kits) swapped for others
  // of their family that the genre allows. Tries a few times for a version not heard this
  // session. Returns { code, changes, sig }.
  roll(pattern) {
    const params = CodeTools.paramsOf(pattern.code);
    const strength = 0.3 + 0.7 * this.c.variation();
    let r = null;
    for (let k = 0; k < 4; k++) {
      r = this.variation.version(params, this.c.genre, strength);
      if (!this.memory.heard(pattern.id + r.sig)) break;
    }
    const code = r.changes.length ? CodeTools.setParams(pattern.code, r.params) : pattern.code;
    return { code, changes: r.changes, sig: pattern.id + r.sig };
  }

  // Loads new params into a layer (its code with the params line rewritten).
  loadParams(layer, params, desc, bar) {
    const { coder, samples, emitter, logger } = this.c;
    const code = CodeTools.setParams(layer.code, params);
    const probe = coder.probe(code);
    if (!probe.ok) return false;
    samples.preload(probe.samples);
    if (!coder.load(layer, this.fullCode(code)).ok) return false;
    emitter.emit('layer:change', { layer, desc });
    logger.add(`compasso ${bar}: ~ ${PatternBank.roleLabel(layer.role)}: ${desc}`);
    return true;
  }

  // A bar where a layer comes in or goes out: that is the bar's change (App.gridTick).
  mark(bar) {
    this.marks.add(bar);
    if (this.marks.size > 64) this.marks.delete(Math.min(...this.marks));
  }

  remember(id) {
    this.recent.push(id);
    if (this.recent.length > 12) this.recent.shift();
  }

  // A pattern comes in as a fresh version of itself (roll()); if that version doesn't run,
  // as written. It fades in as Transitions says for its role.
  // asIs: exactly the pattern's code, no new version (a pasted program).
  enter(role, pattern, startBar, { asIs = false, swap = false } = {}) {
    const { coder, samples, audio, clock, logger, emitter } = this.c;
    const r = asIs ? { code: pattern.code, changes: [], sig: pattern.id } : this.roll(pattern);
    let base = r.code;
    let code = asIs ? base : this.fullCode(base); // a pasted program keeps its own inst(...) lines
    let probe = coder.probe(code);
    if (!probe.ok && base !== pattern.code) {
      base = pattern.code;
      code = this.fullCode(base);
      probe = coder.probe(code);
    }
    if (!probe.ok) { logger.add(`saltei ${pattern.id}: ${probe.error}`, 'err'); return null; }
    const startBeat = startBar * 4;
    let made = null;
    // a pattern is a grid: with its phrases (// frases:) it comes in as another arrangement of
    // them; without them (one of yours, a pasted program), as written
    let talk = null;
    if (pattern.material && !asIs) {
      const mo = { role, genre: this.c.drift.dominant(), energy: this.c.energy, section: this.c.arc && this.c.arc.section, seed: this.c.rng.int(1, 999999) };
      // (M4) now and then from the phrases of a layer already playing: an answer, a
      // counter-line, the bass with the lead's motif, two voices phasing
      talk = this.converse(role, pattern.material, probe.grids, mo);
      if (talk) {
        made = GridMaker.recompose(base, talk.cells, probe.grids, Object.assign({}, mo, { W: talk.W, H: talk.H }));
        if (!made || !made.shape) talk = null;
      }
      if (!talk) made = GridMaker.recompose(base, pattern.material, probe.grids, mo);
      if (made && made.code !== base) {
        code = this.fullCode(made.code);
        probe = coder.probe(code);
        if (!probe.ok) { logger.add(`saltei ${pattern.id}: a grelha não corre (${probe.error})`, 'err'); return null; }
      }
    }
    // (M4, Reich) now and then a line comes in note by note (App.additiveStep carries it on)
    let additive = null;
    if (made && made.shape && Melody.additive(this.c.drift.dominant(), role, this.c.rng)) {
      const name = Object.keys(probe.grids || {})[0];
      const full = name && CodeTools.gridCells(made.code, name);
      if (full) {
        const first = this.fullCode(CodeTools.setGridCells(made.code, name, Melody.additiveCells(full, 1)));
        const p2 = coder.probe(first);
        if (p2.ok) { code = first; probe = p2; additive = { name, full, step: 1, next: startBar + 2 }; }
      }
    }
    samples.preload(probe.samples);
    const layer = new Layer({ id: `${role}-${++this.serial}`, role, pattern });
    const res = coder.load(layer, code, startBeat);
    if (!res.ok) { logger.add(`saltei ${pattern.id}: ${res.error}`, 'err'); return null; }
    layer.enteredBar = startBar;
    this.mark(startBar);
    if (made) { layer.gridSource = made.material; layer.gridShape = made.shape || null; } // (what a new piece of its grid is made of, and its shape)
    layer.changes = base === r.code ? r.changes : [];
    if (additive) {
      layer.additive = additive;
      logger.add(`compasso ${startBar}: ${PatternBank.roleLabel(role)} entra nota a nota (processo aditivo)`);
    }
    if (talk) {
      layer.talk = { kind: talk.kind, with: talk.other.id };
      const what = talk.kind === 'phase' ? `phasing ${talk.W - 1} contra ${talk.W}` : Melody.TALK_NAMES[talk.kind];
      logger.add(`compasso ${startBar}: ${PatternBank.roleLabel(role)} conversa com ${PatternBank.roleLabel(talk.other.role)}: ${what}`);
      // two voices phasing: one each side
      const mine = audio.bus(layer.id), theirs = audio.bus(talk.other.id);
      if (talk.kind === 'phase' && mine && theirs) mine.pan.pan.value = theirs.pan.pan.value >= 0 ? -0.45 : 0.45;
    }
    this.memory.note(pattern.id, base === r.code ? r.sig : null, startBar);
    const at = Math.max(audio.ac.currentTime, clock.timeOf(startBeat));
    layer.transIn = this.c.transitions.entry(role, startBar, { swap });
    this.playEntry(audio.bus(layer.id), layer.transIn, role, at);
    this.applySilence(layer); // quiet if another role is on solo
    this.map.set(role, layer);
    this.remember(pattern.id);
    emitter.emit('layer:add', { layer });
    return layer;
  }

  // Whether a melodic layer coming in talks to one already playing (Melody.converse): the
  // other must be a grid of phrases, in the same step. -> { kind, cells, W, H, other } or null
  converse(role, own, grids, mo) {
    const g = Object.values(grids || {})[0];
    if (!g || !Melody.ON) return null;
    const others = [...this.map.values()].filter((l) => l.role !== role && l.gridSource && l.gridSource.passo === g.opts.passo && Melody.notes(l.gridSource.cells).length);
    if (!others.length) return null;
    const other = this.c.rng.pick(others);
    const calm = ['sparse', 'drift', 'suspense', 'release', 'collapse'].includes(mo.section) || (mo.energy != null && mo.energy < 0.3);
    const t = Melody.converse(role, own, other.gridSource.cells, { genre: mo.genre, section: mo.section, calm, otherRole: other.role, otherW: other.gridShape && other.gridShape.W }, this.c.rng);
    return t ? Object.assign(t, { other }) : null;
  }

  // Takes a layer out from `startBar` in the style Transitions chooses (or `plan`) and
  // removes it once it is over.
  exit(layer, startBar, plan = null) {
    const { audio, clock, scheduler, coder, emitter } = this.c;
    if (this.map.get(layer.role) === layer) this.map.delete(layer.role);
    const startBeat = startBar * 4;
    this.mark(startBar);
    if (!plan) plan = this.c.transitions.exit(layer.role, startBar, { left: this.map.size });
    if (plan.style === 'esvaziar' && !this.gridName(layer)) plan = this.c.transitions.plan('filtro', plan.bars);
    layer.transOut = plan;
    const bus = audio.bus(layer.id);
    if (bus) this.playExit(bus, plan, layer, startBar, Math.max(audio.ac.currentTime, clock.timeOf(startBeat)));
    scheduler.at(startBeat + plan.beats + 2, () => {
      coder.remove(layer);
      audio.dropBus(layer.id);
      // a role on solo that left for good: its solo goes, or everything would stay quiet
      if (this.solos.has(layer.role) && !this.map.has(layer.role)) {
        this.solos.delete(layer.role);
        for (const l of this.map.values()) { this.applySilence(l); emitter.emit('layer:state', { layer: l }); }
      }
    });
    emitter.emit('layer:remove', { layer });
  }

  // Another pattern in this layer's role, keeping its lock, mute and automation switch.
  // Drums and bass swap (Transitions "troca"): the old one plays on for the swap's bars; the
  // new drums come in over it with their tops, the new bass only on the "1" after it.
  replace(layer, pattern, startBar) {
    const { locked, muted, fxAuto } = layer;
    const plan = this.c.transitions.exit(layer.role, startBar, { replaced: true, left: this.map.size - 1 });
    this.exit(layer, startBar, plan);
    const at = plan.style === 'troca' && layer.role === 'bass' ? startBar + plan.bars : startBar;
    const fresh = this.enter(layer.role, pattern, at, { swap: true });
    if (fresh) {
      if (muted) this.setMuted(fresh, true);
      fresh.locked = locked;
      fresh.fxAuto = fxAuto;
    }
    return fresh;
  }

  // ───── transitions on the layer's Bus (Transitions.entry / exit say which) ─────

  playEntry(bus, plan, role, at) {
    if (!bus) return;
    bus.setLevel(this.volume(role)); // the role's volume, set by the listener, carries over
    const spb = this.c.clock.spb(), T = plan.seconds;
    switch (plan.style) {
      case 'fade': bus.fade(1, T, at); break;
      case 'filtro':
        bus.sweep('lo', role === 'bass' ? 160 : 350, Bus.OPEN_LO, T, at);
        bus.fade(1, Math.max(spb, T / 2), at);
        break;
      case 'graves': case 'troca':
        if (T > 0) bus.sweep('hi', 450, Bus.OPEN_HI, T, at, true); // the kick on the "1"
        bus.fade(1, T > 0 ? spb : 0.03, at);
        break;
      default: bus.fade(1, 0.03, at);
    }
  }

  playExit(bus, plan, layer, startBar, at) {
    const { clock, scheduler, fx } = this.c;
    const spb = clock.spb(), T = plan.seconds, role = layer.role;
    switch (plan.style) {
      case 'filtro':
        if (role === 'drums' || role === 'perc') bus.sweep('hi', Bus.OPEN_HI, 900, T, at);
        else bus.sweep('lo', Bus.OPEN_LO, role === 'bass' ? 140 : 300, T, at);
        bus.fade(0, T, at);
        break;
      case 'eco':
        bus.throwEcho(0.8, 2 * spb, at);
        bus.fade(0, 2 * spb, at);
        break;
      case 'esvaziar':
        this.empty(layer, startBar, plan.bars);
        bus.fade(0, Math.min(T, 4 * spb), at + Math.max(0, T - 4 * spb));
        break;
      case 'troca':
        if (role === 'bass') bus.sweep('lo', Bus.OPEN_LO, 250, T, at);
        bus.fade(0, 0.25 * spb, at + T);
        break;
      case 'fita':
        scheduler.at(startBar * 4, () => { if (fx) fx.pulse('tapestop', 4 * spb); }, null);
        bus.fade(0, T, at);
        break;
      default: bus.fade(0, 0.03, at);
    }
  }

  // The layer's instrument grid (the one that can be emptied), or null.
  gridName(layer) {
    const name = Object.keys(layer.grids || {})[0];
    const g = name && layer.grids[name];
    return g && g.opts.tipo === 'instrumento' && CodeTools.gridCells(layer.code, name) ? name : null;
  }

  // "esvaziar": from startBar, bar by bar, part of the grid's sounds fall silent (its arrows
  // stay, so the cursors walk as before) until little is left; the last bar fades.
  empty(layer, startBar, bars) {
    const { scheduler, coder, rng } = this.c;
    for (let k = 0; k < bars; k++) {
      scheduler.at((startBar + k) * 4, () => {
        const name = this.gridName(layer);
        const cells = name && CodeTools.gridCells(layer.code, name);
        if (!cells) return;
        const sounding = [];
        cells.forEach((r, y) => r.forEach((c, x) => { if (GridGen.split(c).body) sounding.push([x, y]); }));
        const n = Math.ceil(sounding.length / (bars - k + 1));
        for (const [x, y] of rng.shuffle(sounding).slice(0, n)) cells[y][x] = GridGen.join(GridGen.split(cells[y][x]).pre, '');
        coder.load(layer, CodeTools.setGridCells(layer.code, name, cells));
      }, null);
    }
  }

  // ───── the listener's actions ─────

  setMuted(layer, muted) {
    layer.muted = muted;
    this.applySilence(layer);
    this.c.emitter.emit('layer:state', { layer });
  }

  // Heard or not: muted [M], or another role is on solo [S] and this one isn't.
  applySilence(layer) {
    layer.soloed = this.solos.has(layer.role);
    layer.silenced = layer.muted || (this.solos.size > 0 && !layer.soloed);
    const bus = this.c.audio.bus(layer.id);
    if (bus) bus.setMuted(layer.silenced);
  }

  // Solo follows the role (a new pattern in that role stays on solo); several can be on.
  toggleSolo(id) {
    const layer = this.find(id);
    if (!layer) return;
    if (this.solos.has(layer.role)) this.solos.delete(layer.role); else this.solos.add(layer.role);
    for (const l of this.map.values()) {
      this.applySilence(l);
      this.c.emitter.emit('layer:state', { layer: l });
    }
    const names = [...this.solos].map((r) => PatternBank.roleLabel(r)).join(', ');
    this.c.logger.add(names ? `solo: ${names}` : 'solo desligado');
  }

  // A pattern heard before it's added (the + menu's ▶): its code as written, on a bus of its
  // own (centred), from the next beat for `bars` bars, over what's playing. It isn't a layer
  // of the radio (not in the map: the composer, the views and the automation don't see it).
  // One at a time; another ▶, or adding it, stops it.
  preview(pattern, bars = 2) {
    this.stopPreview();
    const { coder, samples, audio, clock, scheduler, logger } = this.c;
    const code = this.fullCode(pattern.code);
    const probe = coder.probe(code);
    if (!probe.ok) { logger.add(`não consigo ouvir ${pattern.id}: ${probe.error}`, 'err'); return null; }
    samples.preload(probe.samples);
    const layer = new Layer({ id: `${pattern.role}-ouvir${++this.serial}`, role: pattern.role, pattern });
    const beat = Math.ceil(clock.beatAt(audio.ac.currentTime) + 0.25);
    const res = coder.load(layer, code, beat);
    if (!res.ok) { logger.add(`não consigo ouvir ${pattern.id}: ${res.error}`, 'err'); return null; }
    const bus = audio.bus(layer.id);
    if (bus) {
      bus.pan.pan.value = 0;
      bus.setLevel(this.volume(pattern.role));
      bus.fade(1, 0.03, Math.max(audio.ac.currentTime, clock.timeOf(beat)));
    }
    this.previewing = { layer, patternId: pattern.id };
    scheduler.at(beat + bars * 4, () => { if (this.previewing && this.previewing.layer === layer) this.stopPreview(); }, null);
    return layer;
  }

  stopPreview() {
    const pv = this.previewing;
    if (!pv) return;
    this.previewing = null;
    const { coder, audio } = this.c;
    const bus = audio.bus(pv.layer.id);
    if (bus) bus.fade(0, 0.08);
    coder.remove(pv.layer);
    setTimeout(() => audio.dropBus(pv.layer.id), 400);
  }

  // Volume follows the role, like solo: a new pattern in that role plays at the same volume.
  volume(role) { return this.volumes.has(role) ? this.volumes.get(role) : 1; }

  setVolume(id, v) {
    const layer = this.find(id);
    if (!layer) return;
    this.volumes.set(layer.role, MathUtil.clamp(v, 0, 1.5));
    const bus = this.c.audio.bus(layer.id);
    if (bus) bus.setLevel(this.volume(layer.role));
  }

  toggleMute(id) {
    const layer = this.find(id);
    if (layer) this.setMuted(layer, !layer.muted);
  }

  toggleLock(id) {
    const layer = this.find(id);
    if (!layer) return;
    layer.locked = !layer.locked;
    this.c.logger.add(`${PatternBank.roleLabel(layer.role)} ${layer.locked ? 'bloqueada' : 'desbloqueada'}`);
    this.c.emitter.emit('layer:state', { layer });
  }

  // While its editor is open a layer is held (locked) so the composer can't change or
  // remove it under the listener's hands; closing without running restores the old lock.
  setEditing(id, editing) {
    const layer = this.find(id);
    if (!layer) return;
    layer.editing = editing;
    if (editing) {
      layer.lockedBeforeEdit = layer.locked;
      layer.locked = true;
    } else if (!layer.pattern.edited && layer.lockedBeforeEdit != null) {
      layer.locked = layer.lockedBeforeEdit;
    }
    this.c.emitter.emit('layer:state', { layer });
  }

  // Code typed in the editor: heard from the next bar.
  applyCode(id, code) {
    return this.liveEdit(id, code, { desc: 'editado por ti', final: true, restart: true });
  }

  // Code changed by the listener (editor, dragged numbers, sound panel). The layer is
  // locked, its code becomes a "user_" pattern the composer can reuse later, and that
  // code is its pattern from then on.
  //   final:   the gesture ended (log it, save the pattern, make long loops pick it up soon)
  //   restart: restart the loops at the next bar even if they're short
  liveEdit(id, code, { desc = 'editado por ti', final = false, restart = false } = {}) {
    const { coder, samples, clock, emitter, logger } = this.c;
    const layer = this.find(id);
    if (!layer) return { ok: false, error: 'esta camada já saiu' };
    const probe = coder.probe(code, final ? 8 : 2);
    if (!probe.ok) return probe;
    samples.preload(probe.samples);
    const res = coder.load(layer, code);
    if (!res.ok) return res;
    const longLoop = [...layer.loops.values()].some((l) => l.nextBeat > clock.beat + 4);
    if (restart || (final && longLoop)) coder.restartAt(layer, Math.floor(clock.beat / 4 + 1) * 4);

    const baseId = layer.pattern.id.replace(/^user_/, '');
    layer.pattern = Object.assign({}, layer.pattern, { id: 'user_' + baseId, code, edited: true, user: true });
    if (!layer.locked) layer.locked = true;
    layer.lockedBeforeEdit = null; // an edited layer stays locked when its editor closes
    emitter.emit('layer:change', { layer, desc, instant: true });
    emitter.emit('layer:state', { layer });
    if (final) {
      emitter.emit('pattern:user', { pattern: layer.pattern });
      logger.add(`compasso ${this.c.bar}: ${PatternBank.roleLabel(layer.role)}: ${desc} (por ti, bloqueada)`);
    }
    return { ok: true };
  }
};
