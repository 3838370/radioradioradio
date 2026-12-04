import { CodeTools } from '../lang/CodeTools.js';
import { MathUtil } from '../core/MathUtil.js';

// GridFreeze: what a layer's code played (LiveCoder.capture), as a grid's ingredients:
//   profileOf   its sounds, one letter each (k bombo, s tarola, h hi-hat, p other percussion,
//               a a note line, c chords; the next free letter when two share one), with the
//               way it played them (level, length, octave, its notes in order)
//   cellsOf     what it played step by step, as grid tokens: a drum's letter (upper case when
//               played harder than its usual), a tonal sound's letter and degree over the
//               chord then (' , for the octave)
//   gridCode    the grid() code of rows and sounds
// A sample with no sound rebuilt in code is played as a sample (s()); a note out of the mode
// becomes the nearest note of the mode.
export class GridFreeze {
  // ctx: { harmony, instruments, sampleCount(folder) }
  constructor(ctx) {
    this.h = ctx.harmony;
    this.lib = ctx.instruments;
    this.count = ctx.sampleCount || (() => 1);
  }

  // The instrument a recorded sound plays: a synth's name, or the sound rebuilt in code that
  // replaces a sample ('808bd:5' -> 'bombo_808bd_05'); null if there is none.
  instrumentOf(ev) {
    if (ev.kind === 'synth') return this.lib.has(ev.key) ? ev.key : null;
    const n = MathUtil.mod(Math.floor(ev.n) || 0, Math.max(1, this.count(ev.name)));
    return this.lib.replacing(`${ev.name}:${n}`) || null;
  }

  isDrum(name) {
    const m = this.lib.info(name);
    return !!m && (m.role === 'bateria' || m.role === 'percussao' || !!m.replaces);
  }

  // The degree (1-7) and octave a midi note has over the chord of `bar` in the grid's terms
  // (graus: 'acorde'): degree(root + d - 1, octave) === note. Out of the mode: the nearest
  // note of the mode (exact: false).
  degreeOf(note, bar) {
    const root = this.h.degreeAt(bar);
    let best = null;
    for (let oct = -3; oct <= 6; oct++) {
      for (let d = 1; d <= 7; d++) {
        const n = this.h.degree(root + d - 1, oct);
        const dist = Math.abs(n - note);
        if (!best || dist < best.dist) best = { d, oct, dist };
      }
    }
    return { degree: best.d, octave: best.oct, exact: best.dist === 0 };
  }

  // The class (and letter) of a sound in a 4×4 grid: K kick, S snare / clap, H hat / cymbal,
  // P other percussion, C chord, A a note line.
  classOf(inst, notes) {
    const m = this.lib.info(inst) || {};
    if (this.isDrum(inst)) return { bombos: 'k', tarolas: 's', claps: 's', hihats: 'h', pratos: 'h' }[m.group] || 'p';
    return notes && notes.length >= 3 ? 'c' : 'a';
  }

  // The sounds a layer played between two beats, one per letter, with the way it played
  // them, so a grid made from them sounds as before:
  //   a sample      { s: folder, n, amp, rate }            (played with s(), as it was)
  //   an instrument { som, amp, dur, oitava, opts }        (level, length, octave, cutoff…)
  // The sound an event plays, one letter each in a grid: a sample 's:folder:n', or the
  // instrument's name; null when it is neither.
  idOf(e) {
    if (e.kind === 's') return `s:${e.name}:${e.n || 0}`;
    return this.lib.has(e.key) ? e.key : null;
  }

  // What a layer played between two beats: { sounds (one letter per sound: its family's
  // letter, or the next free one; none is left out), counts (hits per letter), onsets
  // (steps with a sound), steps, letterOf (sound id -> letter) }.
  // A note sound also keeps its notes in order (seq: [degree over the chord - 1, octave,
  // amp]), so a grid plays the same notes, only on its own rhythm.
  profileOf(events, from, to) {
    const by = {}, letterOf = {}, used = new Set(['v']);
    const spare = 'bdefgijlmnoqrtuwxyz'.split('');
    for (const e of events) {
      if (e.silent || e.beat < from || e.beat >= to) continue;
      const id = this.idOf(e);
      if (!id) continue;
      let cls;
      if (e.kind === 's') {
        const inst = this.instrumentOf(e);
        cls = inst ? this.classOf(inst, null) : 'p';
      } else {
        cls = this.classOf(e.key, e.notes);
      }
      if (!letterOf[id]) {
        const l = !used.has(cls) ? cls : spare.find((c) => !used.has(c));
        if (!l) continue;
        used.add(l);
        letterOf[id] = l;
        by[l] = { id, evs: [] };
      }
      by[letterOf[id]].evs.push(e);
    }
    const counts = {}, onsets = new Set();
    for (const [l, { evs }] of Object.entries(by)) {
      counts[l] = evs.length;
      for (const e of evs) onsets.add(Math.round((e.beat - from) * 4));
    }
    return { sounds: this.specs(by), counts, onsets: onsets.size, steps: Math.round((to - from) * 4), letterOf };
  }

  // What a layer played, cell by cell (`passo` beats a cell, from `from` to `to`), as grid
  // tokens (prof: profileOf() of the same events, its tonal sounds with oitava set):
  //   a drum, a sample     its letter, upper case when played harder than its usual
  //   a tonal sound        its letter and its degree over the chord of its bar, ' or , for
  //                        each octave away from the sound's own (oitava; ±2 at most)
  // At most two sounds a cell (the kick, snare and chords first). -> [[token]]
  cellsOf(events, from, to, passo, prof) {
    const n = Math.max(1, Math.round((to - from) / passo));
    const cells = Array.from({ length: n }, () => []);
    const inWin = events.filter((e) => !e.silent && e.beat >= from - 1e-6 && e.beat < to - 1e-6 && prof.letterOf[this.idOf(e)]);
    // loud: above the sound's usual level (its median) by 15% or more
    const amps = {};
    for (const e of inWin) if (e.amp != null) (amps[prof.letterOf[this.idOf(e)]] = amps[prof.letterOf[this.idOf(e)]] || []).push(e.amp);
    const loud = {};
    for (const [l, a] of Object.entries(amps)) {
      const s = a.slice().sort((x, y) => x - y);
      const med = s[s.length >> 1];
      loud[l] = s.length >= 4 && s[s.length - 1] >= med * 1.15 ? med * 1.15 : Infinity;
    }
    const order = 'kscaphbdefgijlmnoqrtuwxyz';
    for (const e of inWin) {
      const l = prof.letterOf[this.idOf(e)];
      const at = (e.beat - from) / passo;
      const k = Math.min(n - 1, passo >= 1 ? Math.floor(at + 1e-6) : Math.round(at));
      if (cells[k].some((t) => t[0].toLowerCase() === l)) continue;
      let t = e.amp != null && e.amp >= loud[l] ? l.toUpperCase() : l;
      const spec = prof.sounds[l];
      if (spec && spec.seq && (e.notes || []).length) {
        const r = this.degreeOf(e.notes[0], Math.floor(e.beat / 4 + 1e-6));
        const o = Math.max(-2, Math.min(2, r.octave - (spec.oitava != null ? spec.oitava : r.octave)));
        t += r.degree + (o > 0 ? "'".repeat(o) : ','.repeat(-o));
      }
      cells[k].push(t);
    }
    for (const c of cells) {
      c.sort((x, y) => order.indexOf(x[0].toLowerCase()) - order.indexOf(y[0].toLowerCase()));
      c.splice(2);
    }
    return cells;
  }

  specs(by) {
    const med = (xs) => { const a = xs.filter((x) => typeof x === 'number').sort((p, q) => p - q); return a.length ? Math.round(a[a.length >> 1] * 1000) / 1000 : null; };
    const out = {};
    for (const [cls, { id, evs }] of Object.entries(by)) {
      if (id.startsWith('s:')) {
        const e = evs[evs.length - 1];
        const spec = { s: e.name, n: e.n || 0 };
        const amp = med(evs.map((x) => x.amp));
        if (amp != null) spec.amp = amp;
        const rate = med(evs.map((x) => x.rate));
        if (rate != null && rate !== 1) spec.rate = rate;
        out[cls] = spec;
      } else {
        const spec = { som: id };
        const amp = med(evs.map((x) => x.amp)), dur = med(evs.map((x) => x.dur));
        if (amp != null) spec.amp = amp;
        if (dur != null) spec.dur = dur;
        if (!this.isDrum(id)) {
          // its notes in order, as degrees over the chord of their bar (and octave, level)
          spec.seq = evs.filter((x) => (x.notes || []).length).slice(-16).map((x) => {
            const r = this.degreeOf(x.notes[0], Math.floor(x.beat / 4 + 1e-6));
            const round = (v) => (v != null ? Math.round(v * 1000) / 1000 : null);
            return x.dur != null ? [r.degree - 1, r.octave, round(x.amp), round(x.dur)] : [r.degree - 1, r.octave, round(x.amp)];
          });
          if (!spec.seq.length) delete spec.seq;
          const size = med(evs.map((x) => (x.notes || []).length));
          if (size >= 3) spec.acorde = Math.min(4, size); // chords stay chords
        }
        // each note option at its middle value (a filter that wanders keeps where it sits)
        const keys = new Set(evs.flatMap((x) => Object.keys(x.opts || {})));
        if (keys.size) spec.opts = Object.fromEntries([...keys].map((k) => [k, med(evs.map((x) => (x.opts || {})[k]))]));
        out[cls] = spec;
      }
    }
    return out;
  }

  // The code of a grid() with these rows and sounds. passo: beats a cell (1/4 a sixteenth;
  // a slow layer's longer); a turn of the loop stays a bar.
  //   more: { semente (the seed of its chances), swing (the odd steps late, 0-0.5 of a step) }
  static gridCode(rows, sounds, fxLine = '', name = 'grelha', passo = 0.25, more = {}) {
    const tom = sounds.c ? 'c' : sounds.a ? 'a' : null;
    const opts = [passo === 0.25 ? 'passo: 1/4' : passo === 0.5 ? 'passo: 1/2, ciclo: 8' : `passo: ${passo}, ciclo: ${Math.max(1, 4 / passo)}`];
    if (tom) opts.push(`tom: '${tom}'`);
    if (more.semente != null) opts.push(`semente: ${more.semente}`);
    if (more.swing) opts.push(`swing: ${more.swing}`);
    const list = Object.entries(sounds).map(([l, s]) => `${l}: ${typeof s === 'string' ? `'${s}'` : CodeTools.toCode(s)}`).join(', ');
    // (a row with ' for an octave goes in double quotes)
    return (fxLine ? fxLine + '\n' : '') + `grid('${name}', [\n${rows.map((r) => (r.includes("'") ? `  "${r}",` : `  '${r}',`)).join('\n')}\n], { ${list} }, { ${opts.join(', ')} })`;
  }

  // The fx(...) line at the head of a layer's code, to keep the sound's colour.
  static fxLine(code) {
    const m = /^fx\(\{[^\n]*\}\)\s*$/m.exec(CodeTools.withoutCoded(code));
    return m ? m[0].trim() : '';
  }
};
