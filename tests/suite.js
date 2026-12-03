// suite.js: checks for the pure classes and for every pattern in the bank.
(() => {
  const { assert, equal } = RA.TestRunner;
  const runner = new RA.TestRunner();

  // A LiveCoder with no audio: enough to compile and probe pattern code.
  function makeCoder(harmony = new RA.Harmony()) {
    const clock = new RA.Clock(90);
    const coder = new RA.LiveCoder({
      scheduler: { clock, at() {} },
      audio: { bus: () => null, createBus: () => ({ setFx() {} }) },
      emitter: new RA.Emitter(),
      logger: new RA.Logger(),
    });
    coder.attach(new RA.LanguageApi({ coder, audio: null, harmony, clock, energy: () => 0.5 }));
    return coder;
  }

  runner.test('Pattern files: every .rad in the index loads, and the format round-trips', () => {
    const P = RA.PatternLoader;
    assert(RA.PATTERNS.length >= 200, 'loaded: ' + RA.PATTERNS.length);
    for (const p of RA.PATTERNS) {
      const back = P.parse(P.format(p), p.id + '.rad');
      equal([back.id, back.role, back.genres, back.energy, !!back.odd, back.code], [p.id, p.role, p.genres, p.energy, !!p.odd, p.code], p.id);
    }
    const mine = P.parse(P.format({ id: 'user_x', user: true, role: 'lead', genres: { dub: 0.5 }, energy: [0, 1], code: "loop('a', () => sleep(4))" }), 'whatever.rad');
    equal(mine.id, 'user_x', 'your patterns keep their id');
    let bad = null;
    try { P.parse('// role: nope\nloop()', 'x.rad'); } catch (e) { bad = e.message; }
    assert(bad && /role/.test(bad), 'a file without a valid role is refused');
  });

  runner.test('Genres: one table, every genre complete and consistent', () => {
    const G = RA.Genres;
    const sections = Object.keys(RA.Arc.SECTIONS);
    for (const g of G.LIST) {
      const t = G.of(g);
      assert(t.label && t.tempo > 50 && t.tempo < 200 && t.intensity > 0 && t.intensity <= 1, g + ' basics');
      assert(Object.keys(t.tends).every((x) => G.LIST.includes(x) && x !== g), g + ' tends');
      assert([...t.sections.prefer, ...t.sections.avoid].every((s) => sections.includes(s)) && t.sections.cap >= 1 && t.sections.cap <= 6, g + ' sections');
      assert(t.modes.length && t.modes.every((m) => RA.Harmony.MODES.includes(m)), g + ' modes');
      assert(t.progressions.every((p) => p.length && p.every((d) => d >= 0 && d < 7)), g + ' progressions');
      equal([...t.roleOrder].sort(), [...RA.PatternBank.ROLES].sort(), g + ' roleOrder');
      assert(t.collage.length >= 3, g + ' collage');
    }
    equal(G.migrate(['fog', 'rave', 'nope', 'dub']).sort(), ['acid', 'dub']);
    // styles → genres; saved settings from before the grid mode take its four genres, once
    // (genresV 2); after that, the listener's choice stays
    equal(RA.Settings.migrate({ styles: ['acid'], bpm: 100, genresV: 2 }), { bpm: 100, genresV: 2, genres: ['acid'] });
    equal(RA.Settings.migrate({ genres: null, bpm: 100 }), { genres: ['acid', 'ae', 'dub', 'space'], bpm: 100, genresV: 2 });
    equal(new RA.Settings().get('genres'), ['acid', 'ae', 'dub', 'space']);
  });

  runner.test('Settings: one schema; PARAMS defaults within their ranges', () => {
    const S = RA.Settings;
    const ids = S.SCHEMA.map((s) => s.id);
    equal(ids.length, new Set(ids).size, 'unique ids');
    for (const s of S.SCHEMA.filter((x) => x.ui === 'params')) {
      assert(s.group && s.label && s.hint, s.id);
      if (s.kind === 'bool') assert(typeof s.def === 'boolean', s.id);
      else assert(s.min <= s.def && s.def <= s.max && s.step > 0, s.id);
    }
    // the knobs that existed before keep their defaults
    const d = S.DEFAULTS;
    equal([d.pace, d.variation, d.density, d.delayBeats, d.feedback, d.fxAuto, d.bpm, d.volume], [32, 0.3, 5, 0.75, 0.42, 0.4, 116, 0.8]);
    // the transitions as before; notes half as far out of tune; keys and genres change calmly
    equal([d.modulate, d.legMin, d.legMax, d.fadeIn, d.fadeOut, d.tempoGlide, d.sectionLength, d.detune, d.modulateCalm, d.handoffCalm], [0.3, 8, 20, 1, 2, 8, 1, 0.5, true, true]);
    for (const g of S.GENRE_SCHEMA) assert(g.path && g.label && g.hint && RA.Genres.base('dub', g.path) != null, g.id);
  });

  // The INSTRUMENTOS panel is built from SoundFields: it must list exactly what the engine
  // reads (SynthVoice for a voice and its oscillators, AudioEngine for the parts).
  runner.test('SoundFields: the panel\'s fields are exactly the ones the engine reads', async () => {
    const F = RA.SoundFields;
    const voice = await (await fetch('src/audio/SynthVoice.js')).text();
    const engine = await (await fetch('src/audio/AudioEngine.js')).text();
    const names = (re, text) => new Set([...text.matchAll(re)].map((m) => m[1]));
    const top = (list) => new Set(list.map((f) => (f.module || f.path).split('.')[0]));
    const readV = names(/\bP\.(\w+)/g, voice);
    readV.delete('osc');
    const readO = names(/\bspec\.(\w+)/g, voice);
    const readL = names(/\bl\.(\w+)/g, engine);
    equal([...readV].sort(), [...top(F.voice)].sort(), 'voice fields');
    equal([...readO].sort(), [...top(F.osc)].sort(), 'oscillator fields');
    equal([...readL].sort(), [...top(F.part)].sort(), 'part fields');
    // inside the modules: P.pitch.from, spec.unison.voices, and the destructured vibrato/fm
    const sub = [...voice.matchAll(/\b(?:P|spec)\.(\w+)\.(\w+)/g)].map((m) => m[1] + '.' + m[2]);
    for (const fn of ['vibrato', 'fm']) {
      const m = new RegExp(`\\n  ${fn}\\(\\{([^}]*)\\}`).exec(voice);
      for (const k of m[1].split(',')) sub.push(fn + '.' + k.split('=')[0].trim());
    }
    const listed = new Set([...F.flat(F.voice), ...F.flat(F.osc)].map((f) => f.path));
    for (const s of new Set(sub)) assert(listed.has(s), 'read but not in SoundFields: ' + s);
    for (const f of [...F.flat(F.voice), ...F.flat(F.osc)].filter((x) => x.path.includes('.'))) assert(sub.includes(f.path), 'in SoundFields but never read: ' + f.path);
  });

  // A coded sample played with rate (s('808', { rate: 2 })) must change as the file would:
  // shorter and higher, filters and noise bands up with it.
  runner.test('Coded samples: rate makes the sound faster and higher, like the file', () => {
    const F = RA.SoundFields;
    const r = { layers: [
      { osc: [{ type: 'sine', decay: 0.4, level: 0.5 }], attack: 0.002, dur: 0.6, decay: 0.3, release: 0.1, cutoff: 1000, res: 1, gain: 1, pitch: { from: 12, time: 0.04 } },
      { osc: [{ type: 'noise' }], attack: 0.001, decay: 0.05, release: 0.02, cutoff: 6000, res: 2, hpf: 3000, gain: 0.2, at: 0.01 },
    ] };
    const f = F.atRate(r, 2);
    const [a, b] = f.layers;
    equal([a.attack, a.dur, a.decay, a.release, a.pitch.time, a.osc[0].decay, b.at], [0.001, 0.3, 0.15, 0.05, 0.02, 0.2, 0.005]);
    equal([a.cutoff, b.cutoff, b.hpf], [2000, 12000, 6000]);
    equal([a.osc[0].level, a.gain, a.res, a.pitch.from, b.gain], [0.5, 1, 1, 12, 0.2], 'levels and semitones stay');
    equal(r.layers[0].dur, 0.6, 'the recipe itself is not changed');
    assert(F.atRate(r, 1) === r, 'rate 1: the same recipe');
    const n = RA.AudioEngine.codedNote(r, { rate: 0.5, amp: 0.8, cut: 0.3 });
    equal([n.midi, n.opts.amp, n.preset.layers[0].dur], [48, 0.4, 1.2]);
  });

  // A card carries its drums rebuilt in code; a panel edit rewrites the line in place
  runner.test('Coded drum lines: an edit keeps which sample the sound replaces', () => {
    const CT = RA.CodeTools;
    const spec = { layers: [{ osc: [{ type: 'sine' }], attack: 0.001, release: 0.05, cutoff: 900, res: 1, gain: 0.5 }] };
    const line = CT.instLine('bombo_x', spec, { substitui: '808bd:5' });
    equal(line.endsWith(", { substitui: '808bd:5' })"), true);
    assert(CT.isCodedLine(line) && !CT.isCodedLine(CT.instLine('pad', spec)), 'isCodedLine');
    const code = line + "\nloop('k', (i) => { s('808bd', { n: 5 }); sleep(1) })";
    const edited = CT.updateInstrument(code, 'bombo_x', { layers: [Object.assign({}, spec.layers[0], { gain: 0.25 })] });
    assert(edited.includes('gain: 0.25') && edited.includes("{ substitui: '808bd:5' })"), edited);
    equal(CT.withoutCoded(edited), "loop('k', (i) => { s('808bd', { n: 5 }); sleep(1) })");
  });

  runner.test('SoundFields: every value of every sound fits its slider', () => {
    const F = RA.SoundFields;
    const check = (list, obj, where, extra = []) => {
      const known = new Map(F.flat(list).map((f) => [f.path, f]));
      for (const [k, v] of Object.entries(obj)) {
        if (extra.includes(k)) continue;
        const paths = v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).map((s) => k + '.' + s) : [k];
        for (const path of paths) {
          const f = known.get(path);
          assert(f, `${where}: unknown field ${path}`);
          const x = F.get(obj, path);
          if (f.options) assert(F[f.options].includes(x), `${where}: ${path} = ${x}`);
          else assert(typeof x === 'number' && x >= f.min && x <= f.max, `${where}: ${path} = ${x} (slider ${f.min}..${f.max})`);
        }
      }
      for (const f of F.flat(list)) if (f.required) assert(F.get(obj, f.path) != null, `${where}: missing ${f.path}`);
    };
    const voices = [];
    for (const [n, p] of Object.entries(RA.SOUNDS)) {
      if (p.layers) p.layers.forEach((l, i) => voices.push([`${n} parte ${i + 1}`, l])); else voices.push([n, p]);
    }
    for (const [where, v] of voices) {
      check(F.voice, v, where, ['osc', ...F.part.map((f) => f.path)]);
      check(F.part, Object.fromEntries(F.part.map((f) => [f.path, v[f.path]]).filter(([, x]) => x != null)), where);
      v.osc.forEach((o, i) => check(F.osc, o, `${where} osc ${i + 1}`));
    }
    assert(voices.length > 700, 'sounds checked: ' + voices.length);
  });

  // A stand-in Composer for the transition tests.
  function fakeComposer(over = {}) {
    const vals = Object.assign({}, RA.Settings.DEFAULTS, over.settings || {});
    const c = {
      settings: { get: (k) => vals[k] }, clock: { spb: () => 0.5 }, rng: new RA.Rng(3),
      arc: over.arc || new RA.Arc(new RA.Rng(1)), deck: { size: over.layers == null ? 5 : over.layers },
      harmony: new RA.Harmony(), logger: new RA.Logger(), fast: false, nextMove: 99, genre: 'saw',
      drift: { dominant: () => over.genre || 'acid' },
    };
    c.transitions = new RA.Transitions(c);
    return c;
  }

  runner.test('Transitions: swapped drums and bass stop at once; pads crossfade', () => {
    const t = fakeComposer().transitions; // 0.5 s per beat
    equal([t.fadeOut('drums', true), t.fadeOut('bass', true)], [0.125, 0.125]);
    equal([t.fadeOut('drums'), t.fadeOut('keys', true), t.fadeIn('keys', 8), t.fadeIn('drums', 8)], [4, 4, 2, 0.03]);
  });

  runner.test('Transitions: key changes wait for a calm moment; the listener\'s key does not', () => {
    const arc = new RA.Arc(new RA.Rng(1));
    arc.enter('peak', 0);
    equal(fakeComposer({ arc }).transitions.keyChangeAllowed(), false, 'peak with 5 layers');
    equal(fakeComposer({ arc, layers: 2 }).transitions.keyChangeAllowed(), true, 'two layers');
    equal(fakeComposer({ arc, settings: { modulateCalm: false } }).transitions.keyChangeAllowed(), true, 'switch off');
    arc.enter('release', 0);
    equal(fakeComposer({ arc }).transitions.keyChangeAllowed(), true, 'release');
    const h = new RA.Harmony();
    h.key = 45;
    h.request({ key: 50, prog: [0, 5] });
    h.applyPending(false);
    equal([h.key, h.prog, h.keyPending], [45, [0, 5], true], 'the progression moves, the key waits');
    h.applyPending(true);
    equal([h.key, h.keyPending], [50, false]);
  });

  runner.test('Transitions: a new genre comes in through a quiet section; chords last as the genre says', () => {
    const arc = new RA.Arc(new RA.Rng(1));
    arc.enter('peak', 0);
    const c = fakeComposer({ arc, genre: 'dub' });
    c.transitions.followGenre(8);
    assert(RA.Transitions.QUIET.includes(arc.section) && c.genre === 'dub', 'quiet: ' + arc.section);
    c.harmony.applyPending(true);
    assert(RA.Genres.of('dub').chordBars.includes(c.harmony.barsPerChord), 'bars ' + c.harmony.barsPerChord);
    const off = new RA.Arc(new RA.Rng(1));
    off.enter('peak', 0);
    fakeComposer({ arc: off, genre: 'dub', settings: { handoffCalm: false } }).transitions.followGenre(8);
    equal(off.section, 'peak', 'switch off');
    for (const g of RA.Genres.LIST) {
      const h = new RA.Harmony();
      for (let k = 0; k < 20; k++) assert(RA.Genres.of(g).chordBars.includes(h.planFor(g, new RA.Rng(k)).bars), g);
    }
  });

  runner.test('Settings: a genre\'s own parameters lay over the Genres table, reset and export', () => {
    const s = new RA.Settings();
    equal(s.genre('space', 'tempo'), 84);
    s.setGenre('space', 'tempo', 99);
    s.setGenre('dub', 'cap', 3);
    equal([RA.Genres.of('space').tempo, RA.Genres.get('dub', 'sections.cap'), RA.Genres.base('space', 'tempo')], [99, 3, 84]);
    equal(RA.Arc.cap(Object.assign(RA.Genres.zeroWeights(), { dub: 1 })), 3);
    const d = new RA.GenreDrift(new RA.Rng(1), { allowed: ['space'] });
    assert(Math.abs(d.tempo() - 99) <= 7, 'the drift follows the tuned tempo: ' + d.tempo());
    s.setGenre('space', 'modes', []); // refused: a genre keeps a mode
    assert(RA.Genres.of('space').modes.length > 0, 'modes kept');
    s.set('wSwap', 2);
    const snap = s.paramsSnapshot();
    const t = new RA.Settings();
    equal(RA.Genres.of('space').tempo, 84, 'a fresh Settings starts from the table');
    t.loadParams(snap);
    equal([t.get('wSwap'), RA.Genres.of('space').tempo, t.isGenreDefault('space', 'tempo'), t.isGenreDefault('acid', 'tempo')], [2, 99, false, true]);
    t.resetGenre('space', 'tempo');
    equal(RA.Genres.of('space').tempo, 84);
    t.resetParams();
    equal([t.get('wSwap'), RA.Genres.get('dub', 'sections.cap'), t.get('genreTune')], [1, 5, {}]);
  });

  runner.test('Harmony: the modulate parameter sets how often a reharmonisation changes key', () => {
    const h = new RA.Harmony();
    const rng = new RA.Rng(9);
    let never = 0, always = 0;
    for (let k = 0; k < 100; k++) {
      if (h.reharm('space', rng, 0).key != null) never++;
      if (h.reharm('space', rng, 1).key != null) always++;
    }
    equal([never, always], [0, 100]);
  });

  runner.test('Theory.note parses names', () => {
    equal(RA.Theory.note('a2'), 45);
    equal(RA.Theory.note('c4'), 60);
    equal(RA.Theory.note('fs3'), 54);
    equal(RA.Theory.note('eb4'), 63);
  });

  runner.test('Theory.chord and scale', () => {
    equal(RA.Theory.chord('a2', 'm7'), [45, 48, 52, 55]);
    equal(RA.Theory.scale(60, 'minor_pentatonic'), [60, 63, 65, 67, 70, 72]);
  });

  runner.test('Theory.keyRate picks the nearest octave', () => {
    equal(RA.Theory.keyRate('c', 60), 1);
    assert(Math.abs(RA.Theory.keyRate('c', 62) - Math.pow(2, 2 / 12)) < 1e-9, 'up a tone');
    assert(Math.abs(RA.Theory.keyRate('c', 59) - Math.pow(2, -1 / 12)) < 1e-9, 'down a semitone');
  });

  runner.test('Ring ticks persist in its counters', () => {
    const counters = {};
    const r = RA.Ring.from([1, 2, 3], counters);
    equal([r.tick(), r.tick(), r.tick(), r.tick()], [1, 2, 3, 1]);
    equal(RA.Ring.from([1, 2, 3], counters).look(), 1);
    assert(!(r.map((x) => x) instanceof RA.Ring), 'map returns a plain array');
  });

  runner.test('Harmony builds diatonic chords', () => {
    const h = new RA.Harmony();
    h.key = 45; h.mode = 'aeolian'; h.prog = [0, 5];
    equal(h.chordNotes(0, 1, '7'), [57, 60, 64, 67]);  // Am7
    equal(h.quality(0), 'minor');
    equal(h.chordNotes(4, 1, ''), [65, 69, 72]);       // F major, 4 bars later
    equal(h.quality(4), 'major');
    h.mode = 'phrygian'; h.prog = [0];
    assert(h.chordNotes(0, 1, '9').length === 4, 'flat ninth is dropped');
  });

  runner.test('Harmony applies requests on demand', () => {
    const h = new RA.Harmony();
    h.request({ key: 2, mode: 'lydian' });
    assert(h.mode !== 'lydian', 'not applied yet');
    h.applyPending();
    equal([h.key, h.mode], [50, 'lydian']);
  });

  runner.test('Genre drift: weights sum to 1 and drift', () => {
    const m = new RA.GenreDrift(new RA.Rng(1), { legMinutes: [1, 1] });
    const start = m.dominant();
    let changed = false;
    for (let b = 0; b < 200; b++) {
      m.advanceBar(90);
      const w = m.weights();
      const sum = Object.values(w).reduce((a, b) => a + b, 0);
      assert(Math.abs(sum - 1) < 1e-9, 'weights sum to 1');
      if (m.dominant() !== start) changed = true;
    }
    assert(changed, 'dominant genre changes');
  });

  runner.test('Bank: every role has patterns for every genre', () => {
    const bank = new RA.PatternBank(RA.PATTERNS);
    const gaps = [];
    for (const role of RA.PatternBank.ROLES) {
      for (const f of RA.Genres.LIST) {
        const w = Object.assign(RA.Genres.zeroWeights(), { [f]: 1 });
        if (!bank.pick(role, w, 0.5, new RA.Rng(1))) gaps.push(`${role}/${f}`);
      }
    }
    assert(!gaps.length, 'missing: ' + gaps.join(', '));
    return `${bank.patterns.length} patterns`;
  });

  runner.test('Bank: at least 6 patterns of its own for every genre and role', () => {
    const thin = [];
    const bank = new RA.PatternBank(RA.PATTERNS);
    for (const m of RA.Genres.LIST) for (const r of RA.PatternBank.ROLES) {
      const n = bank.patterns.filter((p) => p.role === r && (p.genres[m] || 0) >= 0.5).length;
      if (n < 6) thin.push(`${m}/${r}: ${n}`);
    }
    equal(thin, []);
  });

  runner.test('Bank: ids unique, metadata valid', () => {
    const ids = new Set();
    for (const p of RA.PATTERNS) {
      assert(!ids.has(p.id), 'duplicate id ' + p.id);
      ids.add(p.id);
      assert(RA.PatternBank.ROLES.includes(p.role), p.id + ' bad role');
      assert(Object.keys(p.genres || p.flavours).every((f) => RA.Genres.LIST.includes(f)), p.id + ' bad genre');
      assert(p.energy[0] <= p.energy[1], p.id + ' bad energy');
    }
  });

  runner.test('Bank: every pattern compiles, sleeps, and stays on the bar grid', () => {
    const coder = makeCoder();
    const bad = [];
    for (const p of RA.PATTERNS) {
      const r = coder.probe(p.code, 8);
      if (!r.ok) { bad.push(`${p.id}: ${r.error}`); continue; }
      // measure each loop's iteration length
      const defined = {};
      coder.compiling = { defined, fx: null };
      coder.compile(p.code)(coder.env);
      coder.compiling = null;
      coder.probing = new Set();
      for (const [name, fn] of Object.entries(defined)) {
        const loop = new RA.Loop(name, fn, 0);
        for (let k = 0; k < 6; k++) {
          coder.cur = new RA.Iteration({ id: 'x' }, loop, k * 4);
          fn(k);
          const len = Math.round(coder.cur.cursor * 1000) / 1000;
          if (p.odd ? !(len > 0 && len <= 16) : ![1, 2, 3, 4, 5, 6, 7, 8, 16].includes(len)) bad.push(`${p.id}/${name}: iteration ${k} lasts ${len} beats`);
        }
      }
      coder.cur = null;
      coder.probing = null;
    }
    assert(!bad.length, bad.slice(0, 5).join('; '));
  });

  runner.test('Bank: every sample exists in Dirt-Samples', async () => {
    const lib = new RA.SampleLibrary(() => {}, new RA.Logger());
    await lib.loadIndex();
    assert(lib.index !== RA.SampleLibrary.FALLBACK, 'index downloaded');
    const coder = makeCoder();
    const missing = new Set();
    let count = 0;
    for (const p of RA.PATTERNS) {
      for (const [name] of coder.probe(p.code, 8).samples) {
        count++;
        if (!lib.count(name)) missing.add(`${p.id}: ${name}`);
      }
    }
    for (const name of Object.keys(RA.SampleLibrary.FALLBACK)) if (!lib.count(name)) missing.add('fallback: ' + name);
    assert(!missing.size, [...missing].join(', '));
    return `${count} sample uses checked`;
  });

  runner.test('params(): captured at compile time, read as P, kept per layer', () => {
    const coder = makeCoder();
    const code = "params({ pad: 'dx_pad', odds: 3 })\nloop('a', (i) => { if (one_in(P.odds)) synth(P.pad, 60); sleep(4) })";
    const probe = coder.probe(code, 4);
    assert(probe.ok, probe.error);
    equal(probe.params, { pad: 'dx_pad', odds: 3 });
    const layer = new RA.Layer({ id: 'L', role: 'keys', pattern: { id: 'x', code } });
    assert(coder.load(layer, code, 0).ok, 'loads');
    equal(layer.params, { pad: 'dx_pad', odds: 3 });
    equal(RA.CodeTools.paramsOf(code), { pad: 'dx_pad', odds: 3 });
    const next = RA.CodeTools.setParams(code, { pad: 'haze', odds: 4 });
    equal(next.split('\n')[1], code.split('\n')[1], 'the body is untouched');
    equal(RA.CodeTools.paramsOf(next), { pad: 'haze', odds: 4 });
    assert(RA.CodeTools.synthsUsed(next).includes('haze'), 'instruments in params count as used');
    // a pattern without params gets the line after its inst lines
    equal(RA.CodeTools.setParams("inst('a', { osc: [] })\nloop('a', () => sleep(4))", { k: 1 }).split('\n')[1], 'params({ k: 1 })');
  });

  runner.test('Variation: instruments and kits only swap within their family and the genre playing', () => {
    const v = new RA.Variation({ rng: new RA.Rng(4), sampleCount: () => 5 });
    for (const g of RA.Genres.LIST) {
      const G = RA.Genres.of(g);
      for (const [fam, list] of Object.entries(G.palette)) {
        assert(list.every((n) => RA.Families.SYNTHS[fam] && RA.Families.SYNTHS[fam].includes(n) && RA.SOUNDS[n]), `${g} palette ${fam}`);
        // (an instrument in two families swaps within the first, Families.synthFamily)
        for (const n of list) assert(v.options(n, g).every((x) => G.palette[RA.Families.synthFamily(n)].includes(x) && x !== n), `${g}/${n}`);
      }
      for (const [fam, list] of Object.entries(G.kits)) {
        assert(list.every((f) => RA.Families.KITS[fam] && RA.Families.KITS[fam].includes(f)), `${g} kits ${fam}`);
      }
    }
    // a dub bell never turns into a Boards of Canada sound, and ae has no such pads
    assert(!v.options('efd_bell', 'dub').some((n) => /^boc_/.test(n)), 'dub bells');
    equal(v.options('boc_pad', 'ae'), [], 'ae has no boc pads');
    let changed = 0;
    for (let k = 0; k < 200; k++) {
      const r = v.version({ pad: 'strings', kick: 'bd', odds: 3 }, 'dub', 1);
      equal(r.params.odds, 3, 'versions leave numbers alone');
      assert(RA.Genres.of('dub').palette.pad.includes(r.params.pad) && RA.Genres.of('dub').kits.kick.includes(r.params.kick), JSON.stringify(r.params));
      if (r.changes.length) changed++;
    }
    assert(changed > 100, 'versions change something: ' + changed);
    const t = v.timbre({ pad: 'dx_pad', kick: 'bd' }, 'space');
    assert(t && t.params.kick === 'bd' && RA.Genres.of('space').palette.pad.includes(t.params.pad), 'timbre: one instrument');
  });

  runner.test('Variation: tweaks keep numbers near the pattern\'s own value', () => {
    const v = new RA.Variation({ rng: new RA.Rng(8) });
    let p = { odds: 4, amp: 0.3, pad: 'haze' };
    for (let k = 0; k < 500; k++) { const r = v.tweak(p, { odds: 4, amp: 0.3 }, 1); if (r) p = r.params; }
    assert(p.odds >= 2 && p.odds <= 7 && Number.isInteger(p.odds), 'odds ' + p.odds);
    assert(p.amp >= 0.3 * 0.4 - 1e-9 && p.amp <= 0.3 * 2 + 1e-9, 'amp ' + p.amp);
    equal(p.pad, 'haze');
    equal(v.tweak({ pad: 'haze' }, {}, 1), null);
  });


  runner.test('LiveCoder hot-swaps loops and keeps their state', () => {
    const coder = makeCoder();
    const layer = new RA.Layer({ id: 'L', role: 'keys', pattern: { id: 'x', code: '' } });
    coder.load(layer, "loop('a', (i) => { sleep(1) })", 0);
    const loop = layer.loops.get('a');
    loop.i = 5;
    coder.load(layer, "loop('a', (i) => { sleep(2) })");
    assert(layer.loops.get('a') === loop && loop.i === 5, 'same loop object, counter kept');
    coder.load(layer, "loop('b', (i) => { sleep(1) })");
    assert(!layer.loops.has('a') && loop.stopped, 'removed loop stops');
  });

  // ───── grid() ─────

  runner.test('GridGen: a stuck grid is seen, changes never trap it, a build-up swap keeps the sounds', () => {
    const gen = new RA.GridGen(new RA.Rng(4));
    // > then < face each other: the cursor bounces between them and nothing plays
    equal(gen.health(['> < K .', '. . . .', 'S . . .', '. . . .'], ['k', 's']).ok, false);
    const good = ['> K . S', '. . . .', 'v . . .', '. . . .'];
    assert(gen.health(good, ['k', 's']).ok, 'a healthy grid');
    // a live cursor in a row of dots (the column turned away) is stuck too
    equal(gen.health(['> K S .', '. . . .'], ['k', 's'], [{ x: 0, y: 1, dir: '>' }]).ok, false);
    for (let k = 0; k < 60; k++) {
      const rows = gen.make(['k', 's', 'h'], 'drums', 'acid');
      const mu = gen.safe(rows, ['k', 's', 'h'], () => gen.mutate(rows, ['k', 's', 'h']));
      if (mu) assert(gen.health(mu.rows, ['k', 's', 'h']).ok, 'a change stays healthy: ' + mu.rows.join('|'));
      const sw = gen.safe(rows, ['k', 's', 'h'], () => gen.swap(rows));
      if (sw) {
        const count = (rs) => rs.join(' ').split(/\s+/).sort().join('');
        equal(count(sw.rows), count(rows));
        assert(gen.health(sw.rows, ['k', 's', 'h']).ok, 'a swap stays healthy');
      }
    }
    // a grid stuck from the start: any healthy change unsticks it
    const stuck = ['> < K .', '. . . .', 'S . . .', '. . . .'];
    // a grid stuck from the start: change after change (one a bar), it plays all again
    let rs = stuck;
    for (let k = 0; k < 8 && !gen.health(rs, ['k', 's']).ok; k++) {
      const fix = gen.safe(rs, ['k', 's'], () => gen.mutate(rs, ['k', 's']));
      if (fix) rs = fix.rows;
    }
    assert(gen.health(rs, ['k', 's']).ok, 'unstuck: ' + rs.join('|'));
    // a slow layer's grid: longer steps, a turn still a bar
    assert(/passo: 4, ciclo: 1/.test(RA.GridFreeze.gridCode(['> A . .'], { a: 'sub' }, '', 'g', 4)), 'slow passo');
    assert(/passo: 1\/4 *[,}]/.test(RA.GridFreeze.gridCode(['> A . .'], { a: 'sub' })), 'default passo');
  });

  runner.test('Grid: cells, cursors and paths (arrows, #, =, ?, wrap)', () => {
    const G = RA.Grid;
    const c = G.cell("@>K*%", 'x');
    equal([c.start, c.dir, c.kind, c.hits[0].letter, c.hits[0].accent, c.ratchet, c.chance], [true, '>', 'play', 'k', true, 2, 0.5]);
    equal(G.cell("b3'", 'x').hits, [{ letter: 'b', accent: false, degree: 3, octave: 1 }]);
    equal(G.cell('5,,', 'x').hits[0].octave, -2);
    equal(G.cell('kh', 'x').hits.map((h) => h.letter), ['k', 'h']);
    equal(['.', '#', '=', '~', 'v'].map((t) => G.cell(t, 'x').kind), ['rest', 'skip', 'wait', 'hold', 'rest']);
    equal(G.cell('vh', 'x').dir, 'v');
    const err = (f) => { try { f(); } catch (e) { return e.message; } return ''; };
    assert(/máximo 4/.test(err(() => G.parse('t', ['@a @a @a @a @a'], { a: 'x' }))), 'at most 4 cursors');
    assert(/não está nos sons/.test(err(() => G.parse('t', ['@>z'], { a: 'x' }))), 'unknown letter');
    // with no @, a cursor starts at the top left; it reads like text (4×4 = 16 steps)
    equal(G.parse('t', ['a .'], { a: 'x' }).starts, [{ x: 0, y: 0, dir: '>' }]);
    const four = G.parse('t', ['> K S H', 'K ? . S', 'H K . v', '. S H H'], { k: 'x', s: 'y', h: 'z' });
    // as in Befunge: it keeps to its row (wrapping around it) until an arrow turns it
    equal(G.walk(four, G.init(four), 6).path.map((p) => p[0].join(',')).join(' '), '0,0 1,0 2,0 3,0 0,0 1,0');
    const loop = G.parse('t', ['> a v', '. . b', '^ . <'], { a: 'x', b: 'y' });
    equal(G.walk(loop, G.init(loop), 9).path.map((p) => p[0].join(',')).join(' '), '0,0 1,0 2,0 2,1 2,2 1,2 0,2 0,1 0,0', 'arrows turn it round the grid');
    assert(/não serve/.test(err(() => G.parse('t', ['@>a'], { v: 'x' }))), 'v is the down arrow, not a sound');
    const steps = (rows, n, opts = {}) => {
      const g = G.parse('t', rows, { a: 'x', b: 'y' }, opts);
      return G.walk(g, G.init(g), n).hits.map((h) => `${h.step}:${h.cell.raw}`).join(' ');
    };
    equal(steps(['@>a . b'], 4), '0:@>a 2:b 3:@>a', 'right, and around the edge');
    equal(steps(['@>a vb', ' .  . '], 4), '0:@>a 1:vb 3:vb', 'a turn down, around the bottom edge');
    equal(steps(['@>a # b a'], 3), '0:@>a 1:a 2:@>a', '# jumps over the next cell (Befunge bridge)');
    equal(steps(['@>a . ='], 18), '0:@>a 16:@>a', '= waits for the next bar');
    // chance: the same seed walks the same way, another seed another way
    const walk = (seed) => steps(['@>a ?b . a', '. a ?b .', 'b . . ?a'], 64, { semente: seed });
    equal(walk(3), walk(3));
    assert(walk(3) !== walk(4), 'another seed, another path');
  });

  runner.test('Grid in the language: degrees follow the chord, cursors carry on, the same code plays the same', () => {
    const harmony = new RA.Harmony(); // key 45, dorian, chords [0, 3], 4 bars each
    const run = (code, beats = 32) => {
      const coder = makeCoder(harmony);
      const layer = new RA.Layer({ id: 'G', role: 'lead', pattern: { id: 'g', code } });
      const r = coder.load(layer, code, 0);
      if (!r.ok) throw new Error(r.error);
      coder.pump(0, beats);
      return { layer, played: layer.played.filter((e) => e.kind === 'synth') };
    };
    const code = "grid('g', [\"@>a1 a3 a5\"], { a: 'pluck' }, { oitava: 1 })";
    const { layer, played } = run(code);
    assert(layer.grids.g && layer.grids.g.w === 3, 'the layer keeps its grids');
    equal(played.slice(0, 3).map((e) => e.notes[0]), [57, 60, 64], 'degrees 1 3 5 of the first chord (D dorian on A: A C E)');
    // a turn of 16 steps on 3 cells: the next turn starts on the second cell (it carries on)
    equal(played.find((e) => e.beat === 4).notes[0], 60);
    // bar 4 is the next chord (degree 3 of the progression): its root
    equal(played.find((e) => e.beat === 16).notes[0], harmony.degree(3 + ((16 * 4) % 3 === 0 ? 0 : (16 * 4) % 3 === 1 ? 2 : 4), 1));
    const steps = RA.Theory.SCALES.dorian;
    assert(played.every((e) => steps.includes(RA.MathUtil.mod(e.notes[0] - harmony.key, 12))), 'never out of the mode');
    // the same code, twice, from scratch: the same notes at the same times (chance included)
    const busy = "grid('g', ['@>a1 ?a3 . a5%', '. ?a2 a4* .', '@<a6 . ?a1 ~'], { a: 'pluck' }, { semente: 9 })";
    const sig = (p) => p.map((e) => `${e.beat}:${e.notes[0]}:${e.dur}`).join(' ');
    equal(sig(run(busy).played), sig(run(busy).played), 'copy and paste plays the same');
    assert(makeCoder(harmony).probe(busy).ok && makeCoder(harmony).probe(busy).grids.g, 'the probe runs it');
    // a held note (~) lasts its steps; a ratchet plays twice in its step
    const tie = run("grid('g', ['@>a1 ~ ~ a3 a5* . . . . . . . . . . .'], { a: 'pluck' })", 4).played;
    equal([tie[0].dur, tie[1].beat, tie[2].beat, tie[3].beat], [0.75, 0.75, 1, 1.125]);
    // mute() silences the grid's sound like any other; errors come back as errors
    const muted = run("mute('pluck')\ngrid('g', ['@>a1 a3'], { a: 'pluck' })", 4).played;
    assert(muted.length && muted.every((e) => e.silent === 'mute'), 'muted');
    const bad = makeCoder(harmony).probe("grid('g', ['@>a1 b3'], { a: 'pluck' })");
    assert(!bad.ok && /não está nos sons/.test(bad.error), bad.error);
  });

  runner.test('Grid cells in the code: an edit rewrites one cell, columns lined up, the rest untouched', () => {
    const CT = RA.CodeTools;
    const code = "fx({ rev: 0.2 })\ngrid('303', [\n  \"@>B1 . 1' .\",\n  '. a3 . .',\n], { b: 'acid_303', a: 'pluck' }, { tom: 'b' })\nloop('x', (i) => { sleep(4) })";
    equal(CT.gridCells(code, '303'), [['@>B1', '.', "1'", '.'], ['.', 'a3', '.', '.']]);
    equal(CT.gridCells(code, 'nope'), null);
    const edited = CT.setGridCell(code, '303', 2, 1, 'B5,');
    equal(CT.gridCells(edited, '303'), [['@>B1', '.', "1'", '.'], ['.', 'a3', 'B5,', '.']]);
    assert(edited.startsWith("fx({ rev: 0.2 })\ngrid('303', [") && edited.endsWith("{ tom: 'b' })\nloop('x', (i) => { sleep(4) })"), 'the rest of the code stays');
    // the columns line up (each column starts at the same place in every row), a row with '
    // in double quotes
    const rows = CT.gridRows(edited, '303').map((r) => r.text);
    const starts = (t) => [...t.matchAll(/\S+/g)].map((m) => m.index);
    equal(starts(rows[0]), starts(rows[1]), 'aligned: ' + JSON.stringify(rows));
    assert(/"@>B1/.test(edited) && /'\. +a3 +B5, +\.'/.test(edited), edited);
    // a cell past the edge grows the row; the result still parses and runs
    const grown = CT.setGridCell(code, '303', 5, 0, 'b2');
    equal(CT.gridCells(grown, '303')[0], ['@>B1', '.', "1'", '.', '.', 'b2']);
    assert(makeCoder().probe(grown).ok, 'still valid');
  });

  runner.test('Maestro and effects grids: chords and sections bar by bar; curves and pads', () => {
    const harmony = new RA.Harmony();
    const arc = new RA.Arc(new RA.Rng(1));
    const events = [], fxCalls = [], pads = [];
    class FakeFx { static PADS = RA.FxRack.PADS; pulse(id, secs) { pads.push([id, secs]); } }
    const clock = new RA.Clock(120);
    const coder = new RA.LiveCoder({ scheduler: { clock, at: (beat, fn) => events.push([beat, fn]) }, audio: { bus: () => ({ setFx: (p) => fxCalls.push(p) }), createBus: () => ({ setFx() {} }) }, emitter: new RA.Emitter(), logger: new RA.Logger() });
    coder.attach(new RA.LanguageApi({ coder, audio: { bus: () => ({ setFx: (p) => fxCalls.push(p) }), playSynth() {} }, harmony, clock, energy: () => 0.5, arc, fx: new FakeFx() }));
    const maestro = new RA.Layer({ id: 'M', role: 'texture', pattern: { id: 'm', code: '' } });
    const r = coder.load(maestro, "grid('m', ['1 . 4 5', 'b . p .'], {}, { tipo: 'maestro' })", 0);
    assert(r.ok, r.error);
    const lead = new RA.Layer({ id: 'L', role: 'lead', pattern: { id: 'l', code: '' } });
    coder.load(lead, "grid('l', ['@>a1 . . .'], { a: 'pluck' })", 0);
    coder.pump(0, 16);
    equal([0, 1, 2, 3].map((b) => harmony.degreeAt(b)), [0, 0, 3, 4], 'the chords follow the maestro (. keeps the last)');
    equal([arc.conductedAt(0), arc.conductedAt(1), arc.conductedAt(2)], ['build', 'build', 'peak']);
    arc.advanceBar(2);
    equal(arc.section, 'peak', 'the arc goes where the maestro says');
    const atBar2 = lead.played.find((e) => e.beat === 8);
    equal(atBar2.notes[0], harmony.degree(3, 1), 'another layer plays on the maestro\'s chord');
    // when the maestro stops, the progression comes back; checking its code conducts nothing
    equal(harmony.conducting(40), false);
    const h2 = new RA.Harmony();
    const c2 = makeCoder(h2);
    assert(c2.probe("grid('m', ['3 4'], {}, { tipo: 'maestro' })").ok && !h2.conducting(0), 'the probe leaves the harmony alone');
    // effects: filter and reverb curves (the CAMADA ranges), a pad held for 3 steps
    events.length = 0;
    const fxl = new RA.Layer({ id: 'X', role: 'texture', pattern: { id: 'x', code: '' } });
    const rx = coder.load(fxl, "grid('fx', ['9 . . . 0 . . . . . . . . . . .', '. . 4 . . . . . . . . . . . . .', '. 2 ~ ~ . . . . . . . . . . . .'], {}, { tipo: 'efeitos', linhas: ['filtro', 'reverb', 'pads'] })", 16);
    assert(rx.ok, rx.error);
    coder.pump(16, 20);
    for (const [beat, fn] of events) fn(beat * 0.5, 0.5);
    equal(fxCalls.map((p) => JSON.stringify(p)), ['{"lpf":16000}', '{"rev":0.356}', '{"lpf":100}']);
    equal(pads, [['dub', 0.75 * 0.5]], 'pad 2 (DUB ECHO) for 3 steps');
    const bad = makeCoder().probe("grid('fx', ['1 2'], {}, { tipo: 'efeitos', linhas: ['brilho'] })");
    assert(!bad.ok && /brilho/.test(bad.error), bad.error);
  });

  runner.test('A layer put in a grid sounds as before: level, length, octave, cutoff, sample rate', () => {
    const lib = new RA.InstrumentLibrary(RA.SOUND_FILES);
    const harmony = new RA.Harmony();
    const run = (code) => {
      const clock = new RA.Clock(120);
      const coder = new RA.LiveCoder({ scheduler: { clock, at() {} }, audio: { bus: () => null, createBus: () => ({ setFx() {} }) }, emitter: new RA.Emitter(), logger: new RA.Logger() });
      coder.attach(new RA.LanguageApi({ coder, audio: null, harmony, clock, energy: () => 0.5, instruments: lib }));
      const layer = new RA.Layer({ id: 'S', role: 'bass', pattern: { id: 's', code } });
      const r = coder.load(layer, code, 0);
      if (!r.ok) throw new Error(r.error);
      coder.pump(0, 8);
      return layer.played;
    };
    const before = run("loop('b', (i) => { synth('acid_303', harmony_note = 45, { dur: 0.5, amp: 0.21, cutoff: 600 }); sleep(1); s('drumtraks', { n: 6, amp: 0.7, rate: 1.5 }); sleep(1) })".replace('harmony_note = 45', '45'));
    const f = new RA.GridFreeze({ harmony, instruments: lib, sampleCount: () => 16 });
    const sounds = f.soundsOf(before, 0, 8);
    const a = Object.values(sounds).find((s) => s.som === 'acid_303');
    const p = Object.values(sounds).find((s) => s.s === 'drumtraks');
    equal([a.amp, a.dur, a.opts.cutoff, a.seq.length], [0.21, 0.5, 600, 4], 'the instrument: level, length, cutoff, its notes in order');
    equal([p.n, p.amp, p.rate], [6, 0.7, 1.5], 'the sample: n, level, rate');
    const after = run(RA.GridFreeze.gridCode(['> ' + Object.keys(sounds).join(' . ')], sounds));
    const note = after.find((e) => e.kind === 'synth'), hit = after.find((e) => e.kind === 's');
    equal([note.amp, note.opts.cutoff, note.notes[0]], [0.21, 600, 45], 'the grid plays it the same (the same note)');
    equal([hit.key, hit.amp, hit.rate], ['drumtraks:6', 0.7, 1.5]);
  });

  runner.test('Freeze into a grid: what a layer played comes back the same from the grid', () => {
    const lib = new RA.InstrumentLibrary(RA.SOUND_FILES);
    const harmony = new RA.Harmony();
    const coderWith = () => {
      const clock = new RA.Clock(120);
      const coder = new RA.LiveCoder({ scheduler: { clock, at() {} }, audio: { bus: () => null, createBus: () => ({ setFx() {} }) }, emitter: new RA.Emitter(), logger: new RA.Logger() });
      coder.attach(new RA.LanguageApi({ coder, audio: null, harmony, clock, energy: () => 0.5, instruments: lib }));
      return coder;
    };
    const play = (code) => {
      const coder = coderWith();
      const layer = new RA.Layer({ id: 'F', role: 'bass', pattern: { id: 'f', code } });
      const r = coder.load(layer, code, 0);
      if (!r.ok) throw new Error(r.error);
      coder.pump(0, 4);
      return layer.played.filter((e) => e.beat < 4);
    };
    // a bar with drums, notes in two octaves, a held note and an accent
    const original = play("fx({ lpf: 900 })\ngrid('o', [\"@>K . h . s . h b1 ~ ~ b3 . b5' . k b7,\"], { k: 'bombo_808bd_05', s: 'tarola_808sd_12', h: 'hihat_808_01', b: 'acid_303' }, { tom: 'b' })");
    const f = new RA.GridFreeze({ harmony, instruments: lib });
    const r = f.freeze(original.concat([{ kind: 's', key: 'amencutup:3', name: 'amencutup', n: 3, beat: 1 }]), 0, 16, RA.GridFreeze.fxLine("fx({ lpf: 900 })\nloop('x', () => sleep(4))"));
    assert(r.code.startsWith('fx({ lpf: 900 })\ngrid('), r.code);
    equal(r.left, ['amencutup:3'], 'a sample with no sound in code is left out');
    equal(r.offKey, 0);
    const again = play(r.code);
    const sig = (evs) => evs.map((e) => `${e.beat}:${e.key}:${(e.notes || []).join(',')}`).sort().join(' ');
    equal(sig(again), sig(original), 'the same sounds and notes at the same times');
    // the held note keeps its length (the ~ came back)
    const held = (evs) => evs.find((e) => e.key === 'acid_303' && e.beat === 1.75);
    equal(held(again).dur, held(original).dur);
  });

  runner.test('Sequencer lines: mute() and hits() rows round-trip in the code', () => {
    const CT = RA.CodeTools;
    const base = "fx({ amp: 0.8 })\nloop('kit', (i) => {\n  s('bd', { n: 1 })\n  sleep(1)\n})";
    let code = CT.setMutes(base, ['sn:0', 'sub']);
    equal(CT.muteKeys(code), ['sn:0', 'sub']);
    assert(CT.split(code).head.endsWith("mute('sn:0', 'sub')"), 'the mute line is part of the head');
    code = CT.setHits(code, 'bd:1', 'x...x...x...x...', { amp: 0.7 });
    code = CT.setHits(code, 'sub', 'x...............', { note: 36, dur: 1 });
    equal(CT.hitsRows(code).map((r) => r.key), ['bd:1', 'sub']);
    code = CT.setHits(code, 'bd:1', 'x.x.............');
    equal(CT.hitsRows(code)[0], { key: 'bd:1', pattern: 'x.x.............', opts: '{ amp: 0.7 }', loop: 'hand' });
    // another cycle length gets its own loop: 12 steps = 3 beats
    code = CT.setHits(code, 'hh:0', 'x.x.x.x.x.x.');
    assert(/loop\('hand_12', \(i\) => \{\n  hits\('hh:0', 'x\.x\.x\.x\.x\.x\.'\)\n  sleep\(3\)\n\}\)/.test(code), 'hand_12 loop');
    equal(CT.hitsRows(code).map((r) => r.loop), ['hand', 'hand', 'hand_12']);
    assert(makeCoder().probe(code).ok, 'still valid code');
    code = CT.setHits(code, 'hh:0', null);
    code = CT.setHits(CT.setHits(code, 'bd:1', null), 'sub', null);
    code = CT.setMutes(code, []);
    equal(code, base);
  });

  runner.test('Sequencer runtime: hits() rows replace the sound, mute() silences, all is recorded', () => {
    const coder = makeCoder();
    const layer = new RA.Layer({ id: 'L', role: 'drums', pattern: { id: 'x', code: '' } });
    let code = "loop('kit', (i) => {\n  s('bd', { n: 1 })\n  s('sn', { amp: 0.5 })\n  sleep(1)\n})";
    code = RA.CodeTools.setHits(RA.CodeTools.setMutes(code, ['sn:0']), 'bd:1', 'x.......X.......', { amp: 0.6 });
    assert(coder.load(layer, code, 0).ok, 'loads');
    coder.pump(0, 4);
    // (the grid queues a bar ahead: look at the first bar)
    const at = (key, silent) => layer.played.filter((e) => e.key === key && e.silent === silent && e.beat < 4).map((e) => e.beat);
    equal(at('bd:1', 'hand'), [0, 1, 2, 3]);      // the generated kicks go quiet
    equal(at('bd:1', false), [0, 2]);             // the hits row plays
    equal(at('sn:0', 'mute'), [0, 1, 2, 3]);
    const accent = layer.played.find((e) => e.key === 'bd:1' && e.beat === 2 && !e.silent);
    assert(Math.abs(accent.amp - 0.78) < 1e-9, 'X is an accent');
    const rows = RA.SequencerView.rows(layer, 0.5);
    const bd = rows.find((r) => r.key === 'bd:1'), sn = rows.find((r) => r.key === 'sn:0');
    assert(bd.hand && bd.steps === 16 && bd.cells[0] > 0 && bd.cells[8] > 0 && bd.cells[4] === 0 && bd.head === 2, 'the hand row shows its pattern');
    // the 'kit' loop is 1 beat long: its rows have 4 steps
    assert(sn.muted && sn.steps === 4 && sn.cells[0] > 0 && sn.head === 2, 'a muted row still shows when it would play');
    equal(RA.SequencerView.cycles([layer], 0.5), [16]);
    const odd = new RA.Layer({ id: 'O', role: 'perc', pattern: { id: 'o', code: '' } });
    assert(coder.load(odd, "loop('m', (i) => {\n  for (let k = 0; k < 12; k++) { s('hh', { n: 0 }); sleep(0.25) }\n})", 0).ok, 'loads');
    coder.pump(0, 4);
    const hh = RA.SequencerView.rows(odd, 3.5).find((r) => r.key === 'hh:0');
    assert(hh.steps === 12 && hh.cells.every((v) => v > 0) && hh.head === 2, `a 12-step loop: ${hh.steps} steps, head ${hh.head}`);
    equal(RA.SequencerView.cycles([layer, odd], 3.5), [12, 16]);
    const text = RA.FullCodeView.text([layer], { genre: 'SAW', section: 'SPARSE', bpm: 90, key: 'A minor' });
    assert(text.includes('// ── BATERIA · x') && text.includes("hits('bd:1'") && text.includes("mute('sn:0')"), 'the full code has it all');
  });

  runner.test('STEPS: patterns are measured by cycle, and a chosen count picks fitting ones', () => {
    const coder = makeCoder();
    const bank = new RA.PatternBank(RA.PATTERNS);
    const probe = (code) => coder.probe(code, 8);
    const metal = bank.cycles(bank.get('pl_fm_metal_hits'), probe); // 12, 16 or 20, picked at random
    assert(metal.length && metal.every((c) => [12, 16, 20].includes(c)), 'pl_fm_metal_hits: ' + metal);
    equal(bank.cycles(bank.get('fog_kick'), probe), [4]);
    const seven = bank.cycles(bank.get('pl_seven'), probe); // it picks its meter at random (14, 20, 22)
    assert(seven.length >= 2 && seven.every((c) => [14, 20, 22].includes(c)), 'pl_seven: ' + seven);
    const fits = RA.PatternBank.fits;
    assert(fits([4, 16], 16) && !fits([4], 16) && fits([4], 4) && fits([], 12) && !fits([12], 16) && fits([12, 20], 20) && !fits([16], 12), 'fits');
    const w = Object.assign(RA.Genres.zeroWeights(), { ae: 1 });
    // (roles with no pattern of that cycle fall back to the usual pick)
    for (const [role, steps] of [['perc', 12], ['perc', 16], ['drums', 20]]) {
      const meter = { steps, probe };
      for (let k = 0; k < 10; k++) {
        const p = bank.pick(role, w, 0.5, new RA.Rng(k), [], meter);
        assert(p && fits(bank.cycles(p, probe), steps), `${role} for ${steps}: ${p && p.id}`);
      }
    }
  });

  runner.test('Families: every synth and sample folder named exists', async () => {
    const missing = Object.values(RA.Families.SYNTHS).flat().filter((n) => !RA.SOUNDS[n]);
    equal(missing, []);
    const lib = new RA.SampleLibrary(() => {}, new RA.Logger());
    await lib.loadIndex();
    const folders = [...Object.values(RA.Families.KITS).flat(), ...RA.Genres.LIST.flatMap((g) => RA.Genres.of(g).collage)];
    equal([...new Set(folders.filter((f) => !lib.count(f)))], []);
    equal(RA.Families.synthFamily('rhodes'), 'keys');
    equal(RA.Families.kitFamily('808bd'), 'kick');
  });

  runner.test('Versions: every pattern\'s versions in every genre still run, and only the params line changes', async () => {
    const lib = new RA.SampleLibrary(() => {}, new RA.Logger());
    await lib.loadIndex();
    const coder = makeCoder();
    const v = new RA.Variation({ rng: new RA.Rng(5), sampleCount: (f) => lib.count(f) });
    const bad = [];
    let changed = 0, n = 0;
    const body = (c) => c.split('\n').filter((l) => !RA.CodeTools.PARAMS_LINE.test(l)).join('\n');
    for (const p of RA.PATTERNS) {
      const params = RA.CodeTools.paramsOf(p.code);
      for (const g of Object.keys(p.genres || p.flavours)) {
        if (!RA.Genres.of(g)) continue;
        const r = v.version(params, g, 1);
        n++;
        if (!r.changes.length) continue;
        changed++;
        const code = RA.CodeTools.setParams(p.code, r.params);
        if (body(code) !== body(p.code)) bad.push(p.id + ': body changed');
        const probe = coder.probe(code, 4);
        if (!probe.ok) bad.push(`${p.id}: ${probe.error} (${r.changes.join(', ')})`);
      }
    }
    equal(bad, []);
    // fewer than before v4 on purpose: only the genre's own instruments and kits swap in
    assert(changed > n * 0.3, `versions with changes: ${changed} of ${n}`);
    return `${changed} of ${n} versions change something`;
  });

  runner.test('Memory: patterns heard lately weigh less and recover; versions are remembered', () => {
    const m = new RA.Memory();
    equal(m.weight('a', 0), 1);
    m.note('a', 'a|x', 100);
    assert(m.weight('a', 100) <= 0.05 + 1e-9, 'just heard');
    assert(Math.abs(m.weight('a', 100 + RA.Memory.HALF_LIFE) - 0.5) < 0.01, 'half back after HALF_LIFE');
    assert(m.weight('a', 1100) > 0.95, 'back after a long while');
    assert(m.heard('a|x') && !m.heard('a|y'), 'versions');
  });

  runner.test('Generators: chords, bassline, collage and motif fill the bar; drone drifts a step at a time', () => {
    const h = new RA.Harmony();
    h.key = 45; h.mode = 'dorian'; h.prog = [0, 3];
    const coder = makeCoder(h);
    const code = (body) => `loop('g', (i) => {\n  for (const e of ${body}) sleep(e.dur)\n})`;
    for (const body of ["chords('c', { rhythm: 'stab' })", "chords('c', { rhythm: 'long', voicing: 'quartal' })", "chords('c', { rhythm: 'offbeat', voicing: 'dub' })",
      "bassline('b', { style: 'dub' })", "bassline('b', { style: 'acid' })", "bassline('b', { style: '808' })", "bassline('b', { style: 'walk' })",
      "collage('c', { pool: ['speech'], rate: 0.8 })", "motif('m', { beats: 4 })", "motif('m', { beats: 8 })"]) {
      const r = coder.probe(code(body), 24);
      assert(r.ok, body + ': ' + r.error);
      const lens = [...new Set(r.lengths.g.map((l) => Math.round(l * 1000) / 1000))];
      assert(lens.length === 1 && (lens[0] === 4 || lens[0] === 8), `${body}: bar lengths ${lens}`);
    }
    // chords follow the harmony: notes of the chord, in the mode
    equal(RA.ChordGen.voice(h, 0, 'triad', 1), [57, 60, 64]);
    equal(RA.ChordGen.voice(h, 0, 'fifths', 1), [57, 64, 69]);
    const rng = new RA.Rng(3);
    const d = new RA.DroneGen(rng, 3);
    let prev = d.next().steps, moves = 0;
    for (let k = 0; k < 60; k++) {
      const { steps, changed } = d.next();
      if (changed) {
        moves++;
        const diff = steps.reduce((s, x, j) => s + Math.abs(x - prev[j]), 0);
        assert(diff <= 2, 'one voice, one step: ' + prev + ' → ' + steps);
      }
      prev = steps;
    }
    assert(moves >= 5 && moves <= 30, 'drifts now and then: ' + moves);
    const g = new RA.ChordGen(rng, 'stab');
    let same = 0, last = '';
    for (let k = 0; k < 40; k++) { const s = g.next(1).join(); if (s === last) same++; last = s; }
    assert(same > 20 && same < 39, 'holds an idea for a few bars, then varies: ' + same);
  });

  runner.test('Harmony: reharm() always moves to another progression of the genre', () => {
    const h = new RA.Harmony();
    const rng = new RA.Rng(2);
    for (const f of RA.Genres.LIST) {
      assert(RA.Genres.of(f).progressions.length >= 8, f + ' has 8+ progressions');
      h.prog = RA.Genres.of(f).progressions[0];
      for (let k = 0; k < 20; k++) assert(h.reharm(f, rng).prog.join() !== h.prog.join(), f);
    }
    let keys = 0;
    for (let k = 0; k < 200; k++) if (h.reharm('dub', rng, true).key != null) keys++;
    assert(keys > 30 && keys < 100, 'sometimes modulates: ' + keys);
    for (let k = 0; k < 50; k++) assert(h.reharm('dub', rng, false).key == null, 'not with a fixed key');
  });

  runner.test('Pace on auto: short periods in busy sections, long ones in calm sections, never the same twice', () => {
    const fake = (section) => ({ arc: { section }, rng: new RA.Rng(7), autoPace: 32, paceUntil: 0, nextMove: 999, pace() { return this.autoPace; }, logger: { add() {} } });
    const avg = (section) => {
      const f = fake(section);
      let sum = 0, last = f.autoPace;
      for (let k = 0; k < 200; k++) {
        RA.Composer.prototype.rollPace.call(f, k * 64);
        assert(f.autoPace !== last && [4, 8, 16, 32, 48, 64].includes(f.autoPace), `${section}: ${last} → ${f.autoPace}`);
        assert(f.paceUntil >= k * 64 + 32 && f.paceUntil <= k * 64 + 96, 'a period of 32-96 bars');
        last = f.autoPace;
        sum += f.autoPace;
      }
      return sum / 200;
    };
    const busy = avg('surge'), calm = avg('drift'), dread = avg('dread');
    assert(busy < 16 && calm > 30 && dread > busy && dread < calm, `average pace: surge ${busy}, dread ${dread}, drift ${calm}`);
  });

  runner.test('Melodies: every style fills the bar; ostinato repeats then turns, drift detunes, probability leaves the mode, cells overlap', () => {
    const h = new RA.Harmony();
    h.key = 45; h.mode = 'aeolian'; h.prog = [0, 3];
    const coder = makeCoder(h);
    for (const style of ['ostinato', 'drift', 'probability', 'cells']) {
      const r = coder.probe(`loop('m', (i) => {\n  for (const n of melody('m', { style: '${style}' })) sleep(n.dur)\n})`, 32);
      assert(r.ok, style + ': ' + r.error);
      assert(r.lengths.m.every((l) => Math.abs(l - 4) < 1e-9), `${style}: bars of ${[...new Set(r.lengths.m)]}`);
    }
    const rng = new RA.Rng(8);
    const o = new RA.OstinatoGen(rng, [[0, 0.5], [2, 0.5], [4, 0.5]]);
    const bars = Array.from({ length: 24 }, () => o.next(4).map((e) => e.step).join());
    assert(bars[0] !== bars[1] && new Set(bars).size < 20, 'a 1.5-beat cell runs across the bar and repeats');
    assert(new Set(bars).size > 3, 'and changes over time');
    const d = new RA.DriftGen(rng).next(16);
    assert(d.some((e) => Math.abs(e.detune) > 3) && d.some((e) => e.step == null), 'drift: detuned notes and rests');
    const p = new RA.ProbabilityGen(rng);
    const semis = new Set();
    for (let k = 0; k < 40; k++) for (const e of p.next(4)) if (e.semi != null) semis.add(((e.semi % 12) + 12) % 12);
    assert([...semis].some((s) => ![0, 2, 3, 5, 7, 8, 10].includes(s)), 'probability: notes outside the minor mode: ' + [...semis]);
    const c = new RA.CellsGen(rng);
    assert(new Set(c.voices.map((v) => v.cell.length)).size === c.voices.length, 'cells: each voice its own cycle length');
    assert(RA.MelodyBank.ostinato.length >= 20 && RA.MelodyBank.drift.length >= 14 && RA.MelodyBank.cells.length >= 12, 'a big bank of cells');
  });

  runner.test('Decision scheme: section intents shape the moves', () => {
    const I = RA.Composer.intent;
    assert(I('dropout', 'drift') > I('dropout', 'sparse'), 'dub drops in a drift, not in sparse');
    assert(I('collage', 'suspense') > I('collage', 'peak') * 3, 'collage in suspense');
    equal([I('tempo', 'surge'), I('tempo', 'drift')], [1, 0]);
    assert(I('reharm', 'release') > I('reharm', 'surge'), 'reharmonise when it calms down');
  });

  runner.test('LiveCoder rejects code without loops or sleeps', () => {
    const coder = makeCoder();
    assert(!coder.probe("s('bd')").ok, 'no loop');
    assert(!coder.probe("loop('a', () => { s('bd') })").ok, 'no sleep');
    assert(!coder.probe('this is not js').ok, 'syntax error');
  });

  runner.test('CodeTools reads and writes the fx line', () => {
    const code = "fx({ lpf: 1800, rev: 0.45 })\nloop('a', (i) => {\n  fx({ lpf: 400 })\n  sleep(1)\n})";
    equal(RA.CodeTools.fxParams(code), { lpf: 1800, rev: 0.45 });
    const c2 = RA.CodeTools.setFxParam(code, 'lpf', 2500);
    assert(c2.startsWith('fx({ lpf: 2500, rev: 0.45 })'), c2.split('\n')[0]);
    assert(c2.includes('fx({ lpf: 400 })'), 'inner fx untouched');
    const c3 = RA.CodeTools.setFxParam(code, 'crush', 0.3);
    assert(c3.startsWith('fx({ lpf: 1800, rev: 0.45, crush: 0.3 })'), c3.split('\n')[0]);
    const c4 = RA.CodeTools.setFxParam("loop('a', (i) => { sleep(1) })", 'wobble', 0.5);
    assert(c4.startsWith('fx({ wobble: 0.5 })\n'), c4);
    assert(makeCoder().probe(c3).ok && makeCoder().probe(c4).ok, 'edited code still runs');
  });

  runner.test('CodeTools.scrub keeps the number format', () => {
    equal(RA.CodeTools.scrub('0.35', 10), '0.45');
    equal(RA.CodeTools.scrub('0.35', -100), '0.00');
    equal(RA.CodeTools.scrub('4', 16), '6');
    equal(RA.CodeTools.scrub('900', 80), '1800');
    equal(RA.CodeTools.scrub('1.5', 25), '2.0');
  });

  runner.test('InstrumentLibrary: edits are "por guardar" until saved to the file; undo, save as, delete', () => {
    const lib = new RA.InstrumentLibrary(RA.SOUND_FILES);
    let changes = 0;
    lib.on('change', () => changes++);
    const haze = RA.InstrumentLibrary.clone(lib.get('haze'));
    haze.cutoff = 400;
    lib.set('haze', haze);
    assert(lib.get('haze').cutoff === 400 && lib.isDirty('haze'), 'edit heard at once, por guardar');
    assert(RA.SOUNDS.haze.cutoff !== 400, 'the file data untouched');
    lib.discard('haze');
    assert(lib.get('haze').cutoff === RA.SOUNDS.haze.cutoff && !lib.isDirty('haze'), 'undo: back to the file');
    lib.set('haze', haze);
    lib.markSaved('haze', haze, {});
    assert(lib.get('haze').cutoff === 400 && !lib.isDirty('haze'), 'saved');
    lib.set('my_pad', haze);
    assert(lib.names().includes('my_pad') && !lib.isFile('my_pad') && lib.tree().novos.por_guardar.includes('my_pad'), 'a new sound waits for a file');
    const lib2 = new RA.InstrumentLibrary(RA.SOUND_FILES);
    lib2.load(lib.serialize());
    assert(lib2.get('my_pad').cutoff === 400, 'unsaved changes survive a reload');
    lib.remove('haze');
    assert(!lib.has('haze'), 'deleted');
    // the tree is the folders: instrument -> group -> sounds
    const t = lib2.tree();
    assert(t.bateria.bombos.includes('bombo_808bd_05') && t.baixo.fm.includes('fm_bass'), 'tree');
    equal(lib2.replacing('808bd:5'), 'bombo_808bd_05');
    equal(changes, 6); // set, undo, set, save, new sound, delete
  });

  runner.test('Sound files: each .inst parses, round-trips, and is filed as instrument/group/sound', () => {
    const L = RA.InstrumentLoader;
    assert(RA.SOUND_FILES.length >= 240, 'sounds: ' + RA.SOUND_FILES.length);
    const names = RA.SOUND_FILES.map((s) => s.name);
    equal(names.length, new Set(names).size, 'every name once');
    for (const s of RA.SOUND_FILES) {
      assert(L.ROLES.includes(s.meta.role) && s.meta.group && s.meta.file === `${s.meta.role}/${s.meta.group}/${s.name}.inst`, s.name + ' filed');
      const back = L.parse(L.format(s.recipe, s.meta), s.meta.file);
      equal([back.name, back.recipe, back.meta.replaces || null], [s.name, s.recipe, s.meta.replaces || null], s.name + ' round-trip');
    }
    const replaced = RA.SOUND_FILES.filter((s) => s.meta.replaces).map((s) => s.meta.replaces);
    equal(replaced.length, new Set(replaced).size, 'one sound per sample');
  });

  runner.test('SampleLibrary keeps your sounds in "my"', async () => {
    const lib = new RA.SampleLibrary(() => {}, new RA.Logger());
    const buf = new AudioBuffer({ length: 4, numberOfChannels: 1, sampleRate: 44100 });
    buf.copyToChannel(new Float32Array([1, 2, 3, 4]), 0);
    equal(lib.addLocal('kick.wav', buf), 0);
    await lib.loadIndex();
    equal(lib.files('my'), ['my/kick.wav']);
    assert(lib.get('my', 0) === buf, 'buffer available');
    equal([...lib.reversed(buf).getChannelData(0)], [4, 3, 2, 1]);
    lib.removeLocal('kick.wav');
    equal(lib.files('my'), []);
  });

  runner.test('MelodyGen: motifs fill their length and vary', () => {
    const gen = new RA.MelodyGen(new RA.Rng(11));
    for (let k = 0; k < 50; k++) {
      const m = gen.create({ beats: 8, density: k / 50 });
      const total = m.notes.reduce((s, n) => s + n.dur, 0);
      assert(Math.abs(total - 8) < 1e-9, 'motif lasts 8 beats: ' + total);
      const v = gen.vary(m, 1);
      assert(Math.abs(v.notes.reduce((s, n) => s + n.dur, 0) - 8) < 1e-9, 'variation keeps the length');
    }
  });

  runner.test('Phrase: 64 bars of melody never repeat a 4-bar stretch exactly', () => {
    const gen = new RA.MelodyGen(new RA.Rng(5));
    const ph = new RA.Phrase(gen, { beats: 4, density: 0.5, rest: 0.15, evolve: 2 });
    const bars = [];
    for (let k = 0; k < 64; k++) bars.push(JSON.stringify(ph.next().notes.map((n) => [n.step, n.dur, n.rest])));
    const chunks = new Set();
    let repeats = 0;
    for (let k = 0; k + 4 <= bars.length; k += 4) {
      const c = bars.slice(k, k + 4).join('|');
      if (chunks.has(c)) repeats++;
      chunks.add(c);
    }
    assert(repeats <= 1, `${repeats} repeated 4-bar chunks`);
    return `${chunks.size} different 4-bar chunks out of 16`;
  });

  runner.test('phrase() gives in-mode notes, strong beats on chord tones', () => {
    const h = new RA.Harmony();
    h.key = 45; h.mode = 'aeolian'; h.prog = [0];
    const coder = makeCoder(h);
    const layer = { id: 'L', vars: new Map() };
    const loop = new RA.Loop('a', () => {}, 0);
    const api = new RA.LanguageApi({ coder, audio: null, harmony: h, clock: new RA.Clock(90), energy: () => 0.5, rng: new RA.Rng(2) });
    const inMode = new Set([0, 2, 3, 5, 7, 8, 10]); // A aeolian, relative to A
    const chord = new Set([0, 3, 7, 10]);           // Am7
    for (let k = 0; k < 40; k++) {
      coder.cur = new RA.Iteration(layer, loop, k * 4);
      let pos = 0;
      for (const n of api.phrase('m', { beats: 4, density: 0.6 })) {
        if (n.note != null) {
          const pc = RA.MathUtil.mod(n.note - 45, 12);
          assert(inMode.has(pc), 'note in mode: ' + n.note);
          if (n.dur >= 1 && pos % 1 === 0) assert(chord.has(pc), 'strong beat on chord tone: ' + n.note);
        }
        pos += n.dur;
      }
    }
    coder.cur = null;
  });

  runner.test('vary() holds a value for a while, then changes it; walk() stays in range', () => {
    const coder = makeCoder();
    const api = new RA.LanguageApi({ coder, audio: null, harmony: new RA.Harmony(), clock: new RA.Clock(90), energy: () => 0.5, rng: new RA.Rng(3) });
    const layer = { id: 'L', vars: new Map() };
    const loop = new RA.Loop('a', () => {}, 0);
    const seen = [];
    for (let bar = 0; bar < 64; bar++) {
      coder.cur = new RA.Iteration(layer, loop, bar * 4);
      seen.push(api.env.vary('x', ['a', 'b', 'c'], 4));
      const w = api.env.walk('w', 10, 20, 0.3);
      assert(w >= 10 && w <= 20, 'walk in range: ' + w);
    }
    coder.cur = null;
    let changes = 0;
    for (let k = 1; k < seen.length; k++) if (seen[k] !== seen[k - 1]) changes++;
    assert(changes >= 6 && changes <= 40, 'changes now and then: ' + changes);
  });

  runner.test('Arc moves through sparse and tension sections', () => {
    const arc = new RA.Arc(new RA.Rng(9));
    const seen = new Set();
    let minLevel = 1, maxLevel = 0;
    for (let bar = 0; bar < 2000; bar++) {
      arc.advanceBar(bar);
      seen.add(arc.section);
      minLevel = Math.min(minLevel, arc.level);
      maxLevel = Math.max(maxLevel, arc.level);
    }
    for (const s of Object.keys(RA.Arc.SECTIONS)) assert(seen.has(s), 'visits ' + s);
    assert(minLevel < 0.15 && maxLevel > 0.9, `level range ${minLevel.toFixed(2)}..${maxLevel.toFixed(2)}`);
  });

  runner.test('BeatGen: every style keeps its downbeat and evolves', () => {
    for (const style of Object.keys(RA.BeatGen.STYLES)) {
      const g = new RA.BeatGen(new RA.Rng(4), style, 0.6);
      const bars = [];
      for (let k = 0; k < 32; k++) {
        const b = g.next();
        assert(b.length === g.length && b.length >= 11 && b.length <= 24, `${style}: ${b.length} steps`);
        assert(b[0].k, `${style}: kick on the downbeat`);
        bars.push(JSON.stringify(b.map((st) => [st.k, st.s, st.h])));
      }
      assert(new Set(bars).size >= 4, `${style}: only ${new Set(bars).size} different bars in 32`);
    }
  });

  runner.test('Mixer: no hiss, a -1 dB ceiling, groups, low cut and the kick sidechain', async () => {
    const sr = 48000;
    const render = async (setup, secs = 1) => {
      const ac = new OfflineAudioContext(1, sr * secs, sr);
      const m = new RA.Mixer(ac, ac.destination);
      m.sum.connect(m.input); // (in the engine the FX, EQ and compressor sit between)
      setup(ac, m);
      return (await ac.startRendering()).getChannelData(0);
    };
    const tone = (ac, freq, amp, dest) => { const o = ac.createOscillator(); o.frequency.value = freq; const g = ac.createGain(); g.gain.value = amp; o.connect(g); g.connect(dest); o.start(); };
    const peak = (d, a = 0, b = d.length) => { let p = 0; for (let k = a; k < b; k++) p = Math.max(p, Math.abs(d[k])); return p; };
    const rms = (d, a, b) => { let s = 0; for (let k = a; k < b; k++) s += d[k] * d[k]; return Math.sqrt(s / (b - a)); };
    equal(peak(await render(() => {})), 0, 'silence in, silence out: no hiss');
    const loud = await render((ac, m) => tone(ac, 200, 8, m.inputFor('drums-1')));
    assert(peak(loud) <= 0.8913, `the ceiling holds at -1 dB: ${peak(loud).toFixed(4)}`);
    const ac0 = new OfflineAudioContext(1, 128, sr);
    const m0 = new RA.Mixer(ac0, ac0.destination);
    equal(['drums-3', 'perc-1', 'bass-2', 'keys-1', 'texture-4', 'preview'].map((id) => m0.groupOf(id)), ['drums', 'drums', 'bass', 'music', 'music', 'music']);
    const low = async (id) => { const d = await render((ac, m) => tone(ac, 50, 0.3, m.inputFor(id))); return rms(d, sr * 0.5, sr); };
    const [music, bass] = [await low('keys-1'), await low('bass-1')];
    assert(music < bass * 0.35, `the music loses its lows: ${music.toFixed(3)} vs bass ${bass.toFixed(3)}`);
    const sc = await render((ac, m) => { tone(ac, 440, 0.2, m.inputFor('keys-1')); m.kick(0.5); });
    const before = rms(sc, sr * 0.4, sr * 0.48), dip = rms(sc, sr * 0.51, sr * 0.54), after = rms(sc, sr * 0.9, sr * 0.98);
    assert(dip < before * 0.7 && after > before * 0.95, `a kick ducks the music and lets it back: ${before.toFixed(3)} ${dip.toFixed(3)} ${after.toFixed(3)}`);
  });

  runner.test('Every sound renders: sound, no blow-ups, sane level', async () => {
    const levels = [];
    const random = Math.random;
    for (const [name, preset] of Object.entries(RA.SOUNDS)) {
      // the noise drawn from a fixed seed (the one the sounds' levels were set with), so a
      // noisy sound's peak is the same every run
      let seed = 11;
      Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      const off = new OfflineAudioContext(1, 48000 * 2, 48000);
      // a sound made of parts plays each part (as the AudioEngine does)
      const midi = preset.layers ? 60 : name.includes('brake') ? 84 : 48;
      // (parts keep their own lengths, as when they replace a sample; their noise peaks vary
      // from one render to the next, and a sample rebuilt in code is as loud as its file to
      // the ear, its peak up to 3 dB over the file's: so they get more room)
      const opts = preset.layers ? { amp: 0.5 } : { dur: 0.5, amp: 0.5 };
      for (const l of preset.layers || [preset]) new RA.SynthVoice(off, l, midi + (l.transpose || 0), opts).start(0.01 + (l.at || 0), off.destination, () => {});
      const d = (await off.startRendering()).getChannelData(0);
      Math.random = random;
      let peak = 0;
      for (const v of d) { if (!Number.isFinite(v)) throw new Error(name + ': not finite'); peak = Math.max(peak, Math.abs(v)); }
      assert(peak > 0.005, `${name}: silent (${peak})`);
      assert(peak < (preset.layers ? 2 : 1.2), `${name}: too loud (${peak.toFixed(2)})`);
      levels.push(`${name} ${peak.toFixed(2)}`);
    }
    return levels.length + ' sons';
  });

  runner.test('Equalizer: flat is 0 dB; a band boost shows in its curve and in the sound', async () => {
    const off = new OfflineAudioContext(1, 48000, 48000);
    const eq = new RA.Equalizer(off);
    const freqs = new Float32Array([50, 1000, 10000]);
    assert(Array.from(eq.response(freqs)).every((d) => Math.abs(d) < 0.01), 'flat');
    equal(RA.Equalizer.BANDS.length, 4);
    eq.set({ low: { f: 200, g: 9 }, high: { f: 6000, g: -9 } });
    const db = eq.response(freqs);
    assert(db[0] > 8 && db[2] < -3, `curve ${Array.from(db).map((d) => d.toFixed(1))}`);
    eq.set({ himid: { f: 99999, g: 50 } });
    equal(eq.values.himid.f, 8000); // clamped to the band's range
    equal(eq.values.himid.g, 12);
    eq.set({ lomid: { f: 400, g: -6 } });
    assert(eq.response(new Float32Array([400]))[0] < -4, 'lo-mid cut');
    eq.set({ himid: { f: 2500, g: 0 }, lomid: { f: 400, g: 0 } });
    // a 50 Hz sine through the boosted EQ comes out louder
    const osc = off.createOscillator();
    osc.frequency.value = 50;
    osc.connect(eq.input);
    eq.output.connect(off.destination);
    osc.start(0);
    const d = (await off.startRendering()).getChannelData(0);
    let peak = 0;
    for (let i = 24000; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
    assert(peak > 2.3, 'low boost heard: peak ' + peak.toFixed(2));
  });

  runner.test('Equalizer: setAt puts the curve exactly through each point, neighbours included', () => {
    const eq = new RA.Equalizer(new OfflineAudioContext(1, 1, 48000));
    const targets = { low: -4, lomid: 6, himid: 5, high: -6 };
    for (let pass = 0; pass < 2; pass++) for (const [id, db] of Object.entries(targets)) eq.setAt(id, eq.handleFreq(id), db);
    for (const [id, db] of Object.entries(targets)) {
      const at = eq.responseAt(eq.handleFreq(id));
      assert(Math.abs(at - db) < 0.5, `${id}: wanted ${db} dB, curve has ${at.toFixed(2)}`);
    }
    // two raised neighbours join: between lo-mid and hi-mid the curve stays well up
    const between = eq.responseAt(Math.sqrt(eq.handleFreq('lomid') * eq.handleFreq('himid')));
    assert(between > 3, 'curve between the raised mids: ' + between.toFixed(2));
  });

  runner.test('Genre drift: the genres chosen limit what plays; turning off the current one moves away from it', () => {
    const m = new RA.GenreDrift(new RA.Rng(3), { allowed: ['acid', 'space'] });
    assert(['acid', 'space'].includes(m.from), 'starts in an allowed genre: ' + m.from);
    const seen = new Set();
    for (let bar = 0; bar < 20000; bar++) { m.advanceBar(120); seen.add(m.dominant()); }
    assert([...seen].every((f) => f === 'acid' || f === 'space'), 'only allowed: ' + [...seen].join(','));
    equal(seen.size, 2);
    // choices saved with the old genres carry over (rave → acid, fog → dub, deep → space)
    equal(new RA.GenreDrift(new RA.Rng(1), { allowed: ['rave', 'fog', 'deep'] }).allowed.sort(), ['acid', 'dub', 'space']);
    equal(RA.Genres.migrateWeights({ fog: 1, atmos: 0.4, saw: 1 }), { dub: 1, space: 0.4 });
    const one = new RA.GenreDrift(new RA.Rng(4), { allowed: ['ae'] });
    for (let bar = 0; bar < 5000; bar++) one.advanceBar(120);
    equal(one.dominant(), 'ae');
    const all = new RA.GenreDrift(new RA.Rng(5));
    const cur = all.from;
    all.setAllowed(RA.Genres.LIST.filter((f) => f !== cur));
    assert(all.dominant() !== cur, 'switches away at once');
    all.setAllowed([]); // empty = everything
    equal(all.allowed.length, RA.Genres.LIST.length);
  });

  runner.test('Density: auto picks within the section range, capped by the genre; manual holds exactly the count set', () => {
    const vals = { density: 3, densityAuto: true };
    const fake = (section, energy, genre = 'acid') => ({
      settings: { get: (k) => vals[k] }, energy,
      arc: { spec: RA.Arc.SECTIONS[section] },
      drift: { weights: () => Object.assign(RA.Genres.zeroWeights(), { [genre]: 1 }) },
    });
    const target = (...a) => RA.Composer.prototype.target.call(fake(...a));
    equal([target('sparse', 0), target('sparse', 1)], [1, 2]);
    equal([target('surge', 0), target('surge', 1), target('peak', 0.5)], [5, 6, 6]);
    equal([target('dread', 0), target('dread', 1)], [4, 6]);
    equal(target('peak', 1, 'space'), 4); // space plays 4 layers at most
    vals.densityAuto = false;
    for (const d of [1, 3, 6]) { vals.density = d; equal([target('sparse', 0), target('peak', 1)], [d, d]); }
    vals.density = 7; // an old saved value: one layer per role, so 6 at most
    equal(target('sparse', 0), RA.PatternBank.ROLES.length);
  });

  runner.test('Arc v2: tension comes fast (surge) or slow (dread, suspense); genres steer the sections', () => {
    const S = RA.Arc.SECTIONS;
    assert(S.surge.tempo > 1.05 && S.surge.layers[0] >= 5, 'surge: fast and full');
    assert(S.dread.tempo < 0.9 && S.dread.layers[1] === 6, 'dread: slow and heavy');
    assert(S.suspense.tempo < 0.9 && S.suspense.layers[1] <= 3 && S.suspense.no.includes('drums'), 'suspense: slow, empty, no drums');
    // every section can be reached and left
    for (const n of Object.keys(S)) {
      assert(RA.Arc.NEXT[n] && RA.Arc.NEXT[n].length, 'leaves ' + n);
      assert(Object.values(RA.Arc.NEXT).some((l) => l.some(([m]) => m === n)), 'reached ' + n);
    }
    const share = (genre, names) => {
      let hit = 0, n = 0;
      const w = Object.assign(RA.Genres.zeroWeights(), { [genre]: 1 });
      for (let seed = 1; seed <= 20; seed++) {
        const arc = new RA.Arc(new RA.Rng(seed));
        for (let b = 0; b < 1500; b++) { arc.advanceBar(b, 2, w); n++; if (names.includes(arc.section)) hit++; }
      }
      return hit / n;
    };
    const ae = share('ae', ['dread', 'suspense']), acid = share('acid', ['dread', 'suspense']);
    assert(ae > acid * 1.8, `ae leans to slow tension: ${ae.toFixed(2)} vs acid ${acid.toFixed(2)}`);
    assert(share('acid', ['surge', 'peak']) > share('space', ['surge', 'peak']) * 3, 'acid leans to surge and peak, space away from them');
  });

  runner.test('Steering: manual layers/tempo pick a section; the arc holds it, then carries on from it', () => {
    const L = (n, dir, cur = 'build', ratio = 1) => RA.Steering.sectionForLayers(n, dir, cur, ratio);
    equal([L(1, 1), L(3, 1), L(4, 1), L(5, 1), L(6, 1)], ['sparse', 'drift', 'build', 'tension', 'peak']);
    equal([L(3, -1), L(2, -1, 'peak'), L(2, -1, 'collapse')], ['release', 'collapse', 'collapse']);
    // layers read with a manual tempo: slow and full = dread, slow and empty = suspense, fast and full = surge
    equal([L(6, 1, 'build', 0.85), L(5, -1, 'build', 0.85), L(4, -1, 'peak', 0.85), L(2, 1, 'build', 0.85)], ['dread', 'dread', 'dread', 'suspense']);
    equal([L(5, 1, 'build', 1.1), L(6, 1, 'build', 1.1), L(3, 1, 'build', 1.1), L(1, -1, 'drift', 0.85)], ['surge', 'peak', 'tension', 'sparse']);
    equal([0.8, 0.9, 1, 1.05, 1.15].map(RA.Steering.sectionForTempo), ['sparse', 'drift', 'build', 'tension', 'surge']);
    const arc = new RA.Arc(new RA.Rng(2));
    const other = arc.section === 'peak' ? 'sparse' : 'peak';
    equal(arc.hold(other, 10), other);
    for (let b = 10; b < 200; b++) arc.advanceBar(b);
    equal(arc.section, other, 'held for 190 bars');
    arc.skip(200);
    equal(arc.section, other, 'skip does nothing while held');
    arc.letGo(200);
    assert(!arc.held && arc.start === 200 && arc.section === other, 'carries on from the held section');
  });

  runner.test('Steering: after a slow, sparse stretch by hand the radio stays in that register', () => {
    const CALM = ['sparse', 'drift', 'release', 'collapse'];
    const calmShare = (steer) => {
      let calm = 0, total = 0;
      for (let seed = 1; seed <= 30; seed++) {
        const arc = new RA.Arc(new RA.Rng(seed));
        if (steer) { arc.hold('sparse', 0, 0.8); arc.letGo(0); }
        else arc.enter('sparse', 0);
        for (let b = 0; b < 120; b++) { arc.advanceBar(b); total++; if (CALM.includes(arc.section)) calm++; }
      }
      return calm / total;
    };
    const free = calmShare(false), leaned = calmShare(true);
    assert(leaned > free + 0.15 && leaned > 0.8, `calm share ${free.toFixed(2)} → ${leaned.toFixed(2)}`);
    const arc = new RA.Arc(new RA.Rng(1));
    arc.hold('sparse', 0, 0.8); arc.letGo(0);
    assert(Math.abs(arc.tempo - 0.8) < 0.01, 'tempo stays at the listener\'s');
    for (let b = 0; b < 75; b++) arc.advanceBar(b, 2); // 150 s
    assert(arc.lean && Math.abs(arc.lean.strength - 0.5) < 0.02, 'half after 2.5 minutes');
    for (let b = 75; b < 151; b++) arc.advanceBar(b, 2); // 302 s
    assert(!arc.lean, 'gone after 5 minutes');
    // from acid, a slow and sparse stretch leads to space (the slowest, sparsest genre) more
    // often than anywhere else (acid itself tends to ae, so ae still comes up)
    const picks = { acid: 0, ae: 0, dub: 0, space: 0 };
    for (let k = 0; k < 200; k++) {
      const m = new RA.GenreDrift(new RA.Rng(k), { allowed: ['acid', 'ae', 'dub', 'space'] });
      m.from = 'acid';
      m.lean = { energy: 0.27, bpm: 70, strength: 1 };
      picks[m.pickNext()]++;
    }
    assert(picks.space > 1.2 * Math.max(picks.dub, picks.ae), `slow and sparse leads to space: ${JSON.stringify(picks)}`);
  });

  runner.test('Piano: harder notes are louder, and held notes decay naturally', async () => {
    const render = async (vel) => {
      const off = new OfflineAudioContext(1, 48000 * 3, 48000);
      new RA.SynthVoice(off, RA.SOUNDS.piano, 60, { vel }).start(0.01, off.destination, () => {});
      return (await off.startRendering()).getChannelData(0);
    };
    const rms = (d, a, b) => { let s = 0; for (let i = a; i < b; i++) s += d[i] * d[i]; return Math.sqrt(s / (b - a)); };
    const soft = await render(0.4), hard = await render(1);
    assert(rms(hard, 500, 5000) > rms(soft, 500, 5000) * 1.8, 'harder is louder');
    assert(rms(hard, 48000, 52000) < rms(hard, 500, 5000) * 0.6, 'the note decays while held');
  });

  runner.test('phrase() gives human feel: varied velocities, small nudges, some grace notes', () => {
    const coder = makeCoder();
    const r = coder.probe("loop('m', (i) => { for (const n of phrase('m', { beats: 8, density: 0.6 })) { if (n.note) synth('piano', n.note, { vel: n.vel, nudge: n.nudge }); sleep(n.dur) } })", 8);
    assert(r.ok, r.error);
    const api = new RA.LanguageApi({ coder, audio: null, harmony: new RA.Harmony(), clock: { bpm: 120 }, energy: () => 0.5, rng: new RA.Rng(3) });
    let grace = 0, vels = new Set(), maxNudge = 0;
    coder.cur = { layer: { vars: new Map() } };
    coder.bar = () => 0;
    for (let k = 0; k < 60; k++) for (const n of api.phrase('x', { beats: 8, density: 0.6 })) {
      if (n.grace) grace++;
      vels.add(n.vel.toFixed(2));
      maxNudge = Math.max(maxNudge, n.nudge);
    }
    coder.cur = null;
    assert(grace > 0, 'some grace notes');
    assert(vels.size > 20, 'velocities vary');
    assert(maxNudge > 0.01 && maxNudge <= 0.06, 'nudge ' + maxNudge);
  });

  runner.test('Genre drift: random starts and a random order, never the same sequence', () => {
    const run = (seed) => {
      const m = new RA.GenreDrift(new RA.Rng(seed), { legMinutes: [1, 1] });
      const seq = [m.dominant()];
      for (let b = 0; b < 400; b++) { m.advanceBar(100); if (m.dominant() !== seq[seq.length - 1]) seq.push(m.dominant()); }
      return seq;
    };
    const seqs = [1, 2, 3, 4, 5, 6].map(run);
    const starts = new Set(seqs.map((s) => s[0]));
    const orders = new Set(seqs.map((s) => s.slice(0, 6).join('>')));
    assert(starts.size >= 2, 'different starting genres: ' + [...starts]);
    assert(orders.size === seqs.length, 'every run has its own order');
    for (const s of seqs) for (let k = 1; k < s.length; k++) assert(s[k] !== s[k - 1], 'no immediate repeat');
    return seqs[0].slice(0, 6).join(' > ');
  });

  runner.test('Code carries the instruments: inst() lines round-trip and edit the library', () => {
    const lib = new RA.InstrumentLibrary(RA.SOUND_FILES);
    const p = RA.PATTERNS.find((x) => x.id === 'ae_glitch_hats');
    const code = RA.CodeTools.withInstruments(p.code, lib);
    assert(code.startsWith("inst('hat_synth', { osc: ["), code.split('\n')[0]);
    // the generated line, run as code, defines exactly the library's instrument
    const coder = makeCoder();
    const api = new RA.LanguageApi({ coder, audio: null, harmony: new RA.Harmony(), clock: new RA.Clock(90), energy: () => 0.5, instruments: lib });
    coder.attach(api);
    let changes = 0;
    lib.on('change', () => changes++);
    const layer = new RA.Layer({ id: 'L', role: 'perc', pattern: p });
    assert(coder.load(layer, code, 0).ok, 'loads');
    equal(changes, 0, 'unchanged instrument is not rewritten');
    // editing a number in the inst line changes the instrument
    const edited = code.replace('release: 0.035', 'release: 0.2');
    assert(coder.load(layer, edited).ok, 'edited loads');
    equal(lib.get('hat_synth').release, 0.2);
    assert(coder.probe(RA.CodeTools.updateInstrument(edited, 'hat_synth', RA.SOUNDS.hat_synth)).ok, 'probe ok');
    // a sound made of parts, with the sample it replaces: inst(name, { layers }, { substitui })
    const drum = RA.InstrumentLibrary.clone(lib.get('bombo_808bd_05'));
    drum.layers[0].gain *= 0.5;
    const dcode = `inst('bombo_808bd_05', ${RA.CodeTools.toCode(drum)}, { substitui: '808bd:5' })\ninst('novo_bombo', ${RA.CodeTools.toCode(drum)}, { substitui: '808bd:99' })\nloop('k', () => { s('808bd', { n: 5 }); sleep(1) })`;
    assert(coder.load(new RA.Layer({ id: 'D', role: 'drums', pattern: p }), dcode, 0).ok, 'drum inst loads');
    equal(lib.get('bombo_808bd_05').layers[0].gain, drum.layers[0].gain, 'the drum part changed');
    equal(lib.replacing('808bd:99'), 'novo_bombo', 'a new sound replacing a sample');
    // instruments chosen with vary() are found too
    const multi = RA.PATTERNS.find((x) => x.id === 'ae_clank_grid');
    const names = RA.CodeTools.synthsUsed(multi.code, lib.names());
    assert(names.includes('clank') && names.includes('zap'), names.join(','));
  });

  runner.test('Head/body split: variation never touches inst lines, the fx line or the body', () => {
    const lib = new RA.InstrumentLibrary(RA.SOUND_FILES);
    const p = RA.PATTERNS.find((x) => x.id === 'dub_chord_stab');
    const code = RA.CodeTools.setFxParams(RA.CodeTools.withInstruments(p.code, lib), { amp: 0.9, lpf: 1234, res: 0.7, rev: 0.31, delay: 0.42, wobble: 0.1, crush: 0 });
    const { head, body } = RA.CodeTools.split(code);
    assert(head.includes("inst('stab'") && /^fx\(\{.*lpf: 1234/m.test(head), head);
    equal(RA.CodeTools.join(head, body), code);
    // variation rewrites the params line only: the inst lines, the fx line and the body stay
    const v = new RA.Variation({ rng: new RA.Rng(5) });
    let c = code;
    for (let k = 0; k < 50; k++) { const r = v.version(RA.CodeTools.paramsOf(c), 'dub', 1); c = RA.CodeTools.setParams(c, r.params); }
    const strip = (x) => x.split('\n').filter((l) => !RA.CodeTools.PARAMS_LINE.test(l)).join('\n');
    equal(strip(c), strip(code));
  });

  // ───── the grid as maestro (lib/grid/score.js, LiveCoder capture) ─────

  // Runs a pattern for `bars` bars, by its code turn by turn (scored false) or from its grid
  // (scored true), with the same random draws, and lists every sound call it makes.
  function playCalls(code, { scored, bars = 16, seed = 7, lib = null, edit = null, chunks = null } = {}) {
    const harmony = new RA.Harmony();
    const clock = new RA.Clock(120);
    const queue = [], calls = [];
    const r3 = (x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x);
    const audio = {
      playSample: (id, name, o, t) => calls.push(['s', r3(t), name, JSON.stringify(o, (k, v) => r3(v))]),
      playSynth: (id, preset, n, o, t) => calls.push(['n', r3(t), preset, n, JSON.stringify(o, (k, v) => r3(v))]),
      bus: () => ({ setFx: (p, t) => calls.push(['fx', r3(t), JSON.stringify(p, (k, v) => r3(v))]) }),
      createBus: () => ({ setFx() {} }),
    };
    const fx = { pulse: (id, secs) => calls.push(['pad', id, r3(secs)]) };
    const cancel = (tag, from) => { for (let k = queue.length - 1; k >= 0; k--) if (queue[k][0] >= from - 1e-9) queue.splice(k, 1); };
    const coder = new RA.LiveCoder({ scheduler: { clock, at: (beat, fn) => queue.push([beat, fn]), cancel }, audio, emitter: new RA.Emitter(), logger: new RA.Logger() });
    coder.scoreOpts.enabled = () => scored;
    coder.attach(new RA.LanguageApi({ coder, audio, harmony, clock, energy: () => 0.5, rng: new RA.Rng(seed), instruments: lib, fx }));
    const real = Math.random;
    let s = seed * 9973;
    Math.random = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    try {
      const layer = new RA.Layer({ id: 'L', role: 'x', pattern: { id: 'p', code } });
      const r = coder.load(layer, code, 0);
      if (!r.ok) throw new Error(r.error);
      // (the code turn by turn in one go, as the capture runs it; the grid a bar at a time,
      // as the scheduler asks for it)
      // (chunks: the stretches the capture ran, in bars, so the draws come in the same order)
      const live = (b) => { for (const end of chunks || [b / 4]) for (const loop of layer.loops.values()) while (!loop.stopped && loop.nextBeat < end * 4 - 1e-9) coder.iterate(layer, loop); };
      const pump = (a, b) => { if (!scored) live(b); else for (let x = a; x < b; x = Math.floor(x / 4 + 1) * 4) coder.pump(x, Math.min(b, Math.floor(x / 4 + 1) * 4)); };
      if (edit) { pump(0, edit.at); coder.load(layer, edit.code); }
      pump(edit ? edit.at : 0, bars * 4);
      queue.sort((a, b) => a[0] - b[0]);
      for (const [beat, fn] of queue) if (beat < bars * 4 - 1e-9) fn(beat * 0.5, 0.5);
      return { calls, layer, coder };
    } finally { Math.random = real; }
  }

  runner.test('Grid maestro: every pattern\'s grid plays exactly what its code played', () => {
    const lib = new RA.InstrumentLibrary(RA.SOUND_FILES);
    const bad = [];
    let n = 0, total = 0, ms = 0;
    for (const p of RA.PATTERNS) {
      const code = RA.CodeTools.withInstruments(p.code, lib);
      // the grid; then the code turn by turn over the same stretches (same order of draws)
      const b = playCalls(code, { scored: true, lib });
      const chunks = [];
      for (let x = b.coder.scoreOpts.bars; x <= b.layer.score.bars; x += 4) chunks.push(x);
      const a = playCalls(code, { scored: false, lib, chunks }).calls;
      ms = Math.max(ms, b.coder.captureMs);
      const key = (c) => JSON.stringify(c);
      const A = a.map(key).sort(), B = b.calls.map(key).sort();
      n++;
      total += A.length;
      if (A.join('\n') !== B.join('\n')) {
        const i = A.findIndex((x, k) => x !== B[k]);
        bad.push(`${p.id}: ${A.length} vs ${B.length} (${A[i]} | ${B[i]})`);
      }
    }
    assert(!bad.length, bad.length + ' diferentes: ' + bad.slice(0, 6).join(' · '));
    return `${n} padrões, ${total} sons iguais; captura mais lenta ${ms.toFixed(1)} ms`;
  });

  runner.test('Grid maestro: an edit is heard from the next bar; a long turn is not cut or doubled', () => {
    // a pad every 16 beats; the code changes in bar 2 (beat 8, mid-turn): the pad of beat 0
    // isn't played again, the next one (beat 16) has the new level
    const code = (amp) => `loop('p', (i) => { synth('pad', 60, { dur: 8, amp: ${amp} }); sleep(16) })`;
    const r = playCalls(code(0.3), { scored: true, bars: 12, edit: { at: 8, code: code(0.5) } });
    const pads = r.calls.filter((c) => c[0] === 'n').map((c) => [c[1], JSON.parse(c[4]).amp]);
    equal(pads, [[0, 0.3], [8, 0.5], [16, 0.5]], 'beats 0, 16 and 32 at 0.5 s a beat');
    // a short loop changes at the next bar
    const k = (n) => `loop('k', (i) => { s('bd', { n: ${n} }); sleep(1) })`;
    const r2 = playCalls(k(1), { scored: true, bars: 4, edit: { at: 4.5, code: k(2) } });
    const ns = r2.calls.filter((c) => c[0] === 's').map((c) => JSON.parse(c[3]).n);
    equal(ns, [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2], 'bars 0-1 as before (bar 1 was already playing), from bar 2 the edit');
  });

  runner.test('Grid v2 (lib/grid/score.js): tracks, resolution, variants and form, variables, mutations', () => {
    const S = RA.Score;
    const rec = (beat, key, extra = {}) => ({ beat, loop: 'a', meta: { key, kind: 's' }, call: Object.assign({ t: 's', name: key, opts: {} }, extra) });
    // kick on the beats every bar; a triplet hat; bar 2 adds a snare
    const recs = [];
    for (let bar = 0; bar < 4; bar++) {
      for (let b = 0; b < 4; b++) recs.push(rec(bar * 4 + b, 'bd:0'));
      for (let k = 0; k < 12; k++) recs.push(rec(bar * 4 + k / 3, 'hh:0'));
      if (bar === 2) recs.push(rec(bar * 4 + 1, 'sn:0'));
    }
    const s = S.build(recs, [{ loop: 'a', start: 0, len: 4 }], { start: 0, bars: 4 });
    const t = (k) => s.tracks.find((x) => x.key === k);
    equal([t('bd:0').res, t('hh:0').res, t('sn:0').res], [4, 3, 4], 'sixteenths for the kick, triplets for the hat');
    equal(t('bd:0').form, ['A', 'A', 'A', 'A'], 'four equal bars: one variant');
    equal(t('sn:0').form, ['A', 'A', 'B', 'A'], 'the snare: empty bars and the bar with it');
    equal(S.position(s, 21), { pass: 1, bar: 1, barStart: 20 }, 'it loops');
    // variables: a chance cell plays the same way on the same pass, an alternation in turn
    const h = t('bd:0').variants.A[4][0];
    const cell = [Object.assign({}, h, { p: 0.5 })];
    const draws = Array.from({ length: 40 }, (_, pass) => S.resolve(s, 0, cell, pass, 0, 4).length);
    equal(draws, Array.from({ length: 40 }, (_, pass) => S.resolve(s, 0, cell, pass, 0, 4).length), 'fixed draws');
    assert(draws.some((x) => x) && draws.some((x) => !x), 'p 0.5 plays some passes');
    const alt = [Object.assign({}, h, { alt: [h, null] })];
    equal([0, 1, 2, 3].map((pass) => S.resolve(s, 0, alt, pass, 0, 4).length), [1, 0, 1, 0], '<x .>');
    // mutations change a copy (what the code wrote stays in base)
    const before = JSON.stringify(t('hh:0').base.variants);
    let done = 0;
    for (let k = 0; k < 20; k++) if (S.mutate(s, Math.random, { ti: s.tracks.indexOf(t('hh:0')), bar: 0 })) done++;
    assert(done > 0 && s.mutated === done, 'mutations: ' + done);
    equal(JSON.stringify(t('hh:0').base.variants), before, 'copy on write');
    assert(JSON.stringify(t('hh:0').variants) !== before, 'the copy changed');
    // morph: the weak places change first, the downbeat last
    equal([0, 2, 1, 0.5, 0.25, 1 / 3].map(S.weight), [0, 1, 2, 3, 4, 5]);
    equal([0, 1, 2, 3].map((k) => [0, 1, 2, 3, 4, 5].filter((w) => S.morphed(w, k, 4)).length), [2, 3, 4, 5], 'over 4 bars');
  });

  runner.test('Board (lib/grid/board.js): the cursor, the signs, the notes, pages, sequences, new pieces', () => {
    const B = RA.Board;
    // a bass line on sixteenths over 8 bars (each bar a different note) and a kick
    const recs = [];
    for (let bar = 0; bar < 8; bar++) {
      for (let k = 0; k < 16; k += 3) recs.push({ beat: bar * 4 + k / 4, loop: 'b', meta: { key: 'sub' }, call: { t: 'synth', preset: 'sub', notes: [50 + bar], opts: { amp: 0.4 } } });
      recs.push({ beat: bar * 4, loop: 'k', meta: { key: 'bd:0' }, call: { t: 's', name: 'bd', opts: { n: 0 } } });
    }
    const s = RA.Score.build(recs, [], { start: 0, bars: 8, kindOf: (r) => (r.call.t === 's' ? 'drum' : 'note') });
    const b = B.make(s, 5);
    equal([b.w, b.h, b.n, b.seq.length, B.untouched(b)], [4, 4, 16, 8, true], 'a 4×4 board, the 8 bars in order');
    equal(B.walk(b, 0), [...Array(16).keys()], 'no signs: read like text');
    // what the cells show: notes by name, chords by name, drums by letter
    equal([B.noteName(62), B.chordName([62, 65, 69]), B.chordName([60, 64, 67, 71]), B.chordName([57, 64]), B.chordName([60, 61, 62])], ['D4', 'Dm', 'CM7', 'A5', 'C4+2']);
    const r0 = B.rows(b, s, 0);
    equal(r0[0][0].split('|')[1], 'D3', 'bar 0, cell 0: the bass note (the kick is under it)');
    equal(B.rows(b, s, 4)[0][0].split('|')[1], 'D#3', 'bar 1: its own note');
    // signs: # jumps the next cell, < and > make a stretch go back and forth, ? a fixed draw
    b.ops[2] = '#';
    equal(B.walk(b, 0).slice(0, 5), [0, 1, 2, 4, 5], '#');
    b.ops[2] = null; b.ops[6] = '<'; b.ops[4] = '>';
    equal(B.walk(b, 0).slice(0, 12), [0, 1, 2, 3, 4, 5, 6, 5, 4, 5, 6, 5], 'eco');
    b.ops[6] = '?'; b.ops[4] = null;
    equal(B.walk(b, 3), B.walk(b, 3), '? is the same draw for the same bar');
    b.ops.fill(null);
    // the cursor plays what it reads: hits keep their place in the cell
    const ev = B.events(b, s, 4);
    equal(ev.out.map(([at]) => at), [0, 0, 0.75, 1.5, 2.25, 3, 3.75], 'bar 1 as written');
    // changes: any number of them, the board keeps its sounds and its size; a new piece
    const rand = new RA.Rng(9);
    const r = () => rand.float();
    const keys = new Set(recs.map((x) => x.call.t + (x.call.name || x.call.preset)));
    let changed = 0;
    for (let k = 0; k < 300; k++) {
      const kind = [...B.SMALL, ...B.SEQ, 'musica'][k % (B.SMALL.length + B.SEQ.length + 1)];
      if (B.mutate(b, s, r, { kind, bar: k })) changed++;
      for (const bar of [k, k + 1]) for (const [at, h] of B.events(b, s, bar * 4).out) {
        assert(at >= 0 && at < 4, 'in the bar: ' + at);
        assert(keys.has(h.call.t + (h.call.name || h.call.preset)), 'its own sounds');
      }
      assert(b.ops.filter(Boolean).length <= b.n / 4 + 2, 'a quarter of the board in signs, at most');
    }
    assert(changed > 150 && !B.untouched(b), 'changes: ' + changed);
    const piece = B.compose(b, s, r, 40);
    assert(piece.desc && b.seq.length >= 4 && b.start === 160, 'música nova: ' + piece.desc);
    // a note an octave away: a drum made with an instrument on the same cell keeps its pitch
    const r2 = [
      { beat: 0, loop: 'k', meta: { key: 'kick' }, call: { t: 'synth', preset: 'kick_synth', notes: [36], opts: {} } },
      { beat: 0, loop: 'b', meta: { key: 'sub' }, call: { t: 'synth', preset: 'sub', notes: [50], opts: {} } },
    ];
    const s2 = RA.Score.build(r2, [], { start: 0, bars: 1, kindOf: (x) => (x.call.preset === 'kick_synth' ? 'drum' : 'note') });
    const b2 = B.make(s2);
    b2.seq[0] = Object.assign({}, b2.seq[0], { oct: { 0: 12 } });
    equal(B.events(b2, s2, 0).out.map(([, h]) => h.call.notes[0]).sort(), [36, 62], 'the kick stays at 36, the note goes up');
  });

  runner.test('Board in the player: a grown board stays on new chords; new code gets a fresh one', () => {
    const code = (n) => `loop('b', (i) => { synth('sub', ${n} + (i % 4), { dur: 0.2, amp: 0.4 }); sleep(0.5) })`;
    const { layer, coder } = playCalls(code(48), { scored: true, bars: 8 });
    const b = layer.board;
    assert(b && RA.Board.untouched(b), 'a fresh board');
    RA.Board.compose(b, layer.score, () => 0.3, 8);
    coder.invalidate();
    coder.pump(32, 36);
    assert(layer.board === b && !RA.Board.untouched(layer.board), 'new chords: the same board');
    coder.load(layer, code(50).replace('0.4', '0.3'));
    coder.pump(36, 40);
    assert(layer.board !== b && RA.Board.untouched(layer.board), 'new code: a fresh board');
    // new params only: the board stays
    const grown = layer.board;
    RA.Board.mutate(grown, layer.score, () => 0.5, { kind: 'salto', bar: 12 });
    coder.load(layer, "params({ x: 1 })\n" + code(50).replace('0.4', '0.3'));
    coder.pump(40, 44);
    assert(layer.board === grown, 'new params: the same board');
  });

  runner.test('Bundles: patterns/ and instrumentos/ bundle.json hold exactly the indexed files', async () => {
    for (const base of ['patterns/', 'instrumentos/']) {
      const index = await (await fetch(base + 'index.txt', { cache: 'no-store' })).text();
      const files = index.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      const bundle = await (await fetch(base + 'bundle.json', { cache: 'no-store' })).json();
      equal(bundle.map((x) => x.file).join('\n'), files.join('\n'), base + ' files (run: python serve.py --bundle)');
      // a few files, read on their own, have the same text as in the bundle
      for (const k of [0, Math.floor(files.length / 2), files.length - 1]) {
        const text = (await (await fetch(base + files[k], { cache: 'no-store' })).text()).replace(/\r\n/g, '\n');
        equal(bundle[k].text, text, base + files[k] + ' differs from the bundle (run: python serve.py --bundle)');
      }
    }
  });

  // the pattern bank (patterns/*.rad) and the sounds (instrumentos/**/*.inst) load first
  Promise.all([RA.PatternLoader.load(), RA.InstrumentLoader.load()]).then(([list, sounds]) => {
    RA.PATTERNS = list;
    RA.SOUND_FILES = sounds;
    RA.SOUNDS = Object.fromEntries(sounds.map((s) => [s.name, s.recipe]));
    runner.run(document.getElementById('results'));
  });
})();
