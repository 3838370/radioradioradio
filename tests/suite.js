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
      equal([back.id, back.role, back.genres, back.energy, back.code, back.material], [p.id, p.role, p.genres, p.energy, p.code, p.material], p.id);
      // only grids: no code that plays (loop, sleep, s(), synth()...), and the phrases its grid
      // is composed again from, only with the grid's own sounds
      assert(/^grid\('grelha'/m.test(p.code) && !/\b(loop|sleep|synth|melody|beat)\(/.test(p.code), p.id + ': not a grid');
      assert(p.material && p.material.length >= 8, p.id + ': no phrases');
      assert(!RA.PatternBank.oldGrid(p.code), p.id + ': taken for an old grid');
    }
    // the phrases line: repeats written once, in parts
    const cells = [['k', 'H'], [], ['h'], [], ['k', 'H'], [], ['h'], [], ['s'], ['a1\''], ['*', 'k']];
    const line = P.frases([...cells.slice(0, 4), ...cells.slice(0, 4), ...cells.slice(0, 4), ...cells.slice(8)]);
    equal(line, "3x k+H . h . | s a1' *+k");
    equal(P.cells(line), [...cells.slice(0, 4), ...cells.slice(0, 4), ...cells.slice(0, 4), ...cells.slice(8)]);
    assert(RA.PatternBank.oldGrid("grid('g', [\n  '@>k . . . k . . . k . . . k',\n], {})"), 'a long @> row going straight round: an old grid');
    assert(!RA.PatternBank.oldGrid("grid('g', [\n  '@>k . h . s . h . k . h . s . h vh',\n  'vh . s . h . k . h . s . h . k <k',\n], {})"), 'a snake of 16: a grid of now');
    const mine = P.parse(P.format({ id: 'user_x', user: true, role: 'lead', genres: { dub: 0.5 }, energy: [0, 1], code: "loop('a', () => sleep(4))" }), 'whatever.rad');
    equal(mine.id, 'user_x', 'your patterns keep their id');
    equal(RA.PatternBank.normalize(Object.assign(mine, { user: true })).off, 'código: só grelhas tocam', 'one saved as code stays saved, never chosen');
    let bad = null;
    try { P.parse('// role: nope\nloop()', 'x.rad'); } catch (e) { bad = e.message; }
    assert(bad && /role/.test(bad), 'a file without a valid role is refused');
  });

  runner.test('Groove: swing, ghost notes, late backbeat and slides by genre, fixed per step', () => {
    const Gv = RA.Groove;
    for (const g of RA.Genres.LIST) {
      const gr = Gv.of(g);
      for (const k of Object.keys(Gv.NONE)) assert(typeof gr[k] === 'number', `${g}: groove.${k}`);
      for (let bar = 0; bar < 128; bar += 7) { const s = Gv.swing(gr, bar); assert(s >= 0 && s <= 0.5, `${g}: swing ${s}`); }
    }
    equal([0, 0.5, 0.25, 1, 2.75].map((b) => Gv.level(b)), [0, 0.5, 1, 0, 1]);
    const acid = Gv.of('acid'), space = Gv.of('space');
    equal(Gv.vel(acid, 0, 0.5), 1, 'the beat is full');
    assert(Gv.vel(acid, 0.25, 0.2) < Gv.vel(acid, 0.5, 0.2) && Gv.vel(acid, 0.5, 0.2) < 1, 'off 8ths softer, 16ths softer still');
    assert(Gv.vel(acid, 0.25, 1) > Gv.vel(acid, 0.25, 0), 'harder at high energy');
    equal(Gv.offsetMs(acid, 1, 'x:5'), 0, 'acid: on the grid');
    assert(Gv.offsetMs(space, 1, 'x:5') > 5, 'space: the backbeat behind');
    equal(Gv.offsetMs(space, 0.5, 'x:9'), Gv.offsetMs(space, 0.5, 'x:9'), 'the same step, the same offset');
    assert(Gv.slides('acid_303') && Gv.slides('tb303_saw') && !Gv.slides('dx_pad'), 'only a 303 slides');
    assert(Gv.swing(Gv.of('idm'), 16) !== Gv.swing(Gv.of('idm'), 48), 'idm: the swing drifts');
  });

  runner.test('Melody: complexity by genre and section; transforms keep the rhythm; cadences', () => {
    const M = RA.Melody;
    assert(M.complexity('idm', 'peak', 0.9) > M.complexity('idm', 'sparse', 0.2), 'calm parts simpler');
    assert(M.complexity('idm', 'build') > M.complexity('acid', 'build') && M.complexity('acid', 'build') > M.complexity('dub', 'build'), 'idm > acid > dub');
    for (const g of RA.Genres.LIST) for (const s of Object.keys(RA.Arc.SECTIONS)) { const c = M.complexity(g, s, 1); assert(c >= 0 && c <= 1, `${g}/${s}`); }
    equal(M.format(M.parse("a5'")), "a5'"); equal(M.format(M.parse('A3,')), 'A3,');
    const row = [["a1"], [], ["A3"], [], ["a5"], ["h"], ["a2'"], []];
    const rhythm = (r) => r.map((c) => c.filter(M.tonal).length).join('');
    for (const f of [M.invert, M.retro, (r) => M.rotate(r, 1)]) equal(rhythm(f(row)), rhythm(row), 'the rhythm stays');
    equal(M.invert(row)[2], ['A6,'], 'inverted around the first note (1 -> 3 becomes 1 -> 6 below)');
    equal(M.retro(row).map((c) => c.join()).join('|'), "a2'||A5||a3|h|a1|", 'backwards');
    equal(M.cadence(row, false)[6], ["a1'"], 'the answer comes home, in its octave');
    assert(["a2'", "a5'"].includes(M.cadence(row, true, new RA.Rng(3))[6][0]), 'the question stops away');
    const a = M.transform(row, 'idm', new RA.Rng(9)), b = M.transform(row, 'idm', new RA.Rng(9));
    equal(a, b, 'the same seed, the same transform');
    equal(M.fragment(row, new RA.Rng(1)).slice(6).map((c) => c.filter(M.tonal).length), [0, 0], 'a fragment breathes at the end');
    equal(M.readsKey('space', 'lead', 'g:1'), M.readsKey('space', 'lead', 'g:1'), 'drawn once per grid');
    assert(!M.readsKey('space', 'bass', 'g:1') && !M.readsKey('idm', 'drums', 'g:1'), 'only lines read the key');
    let keyN = 0; for (let k = 0; k < 400; k++) if (M.readsKey('space', 'lead', 'g:' + k)) keyN++;
    assert(keyN > 160 && keyN < 280, `space: about half the lines from the key (${keyN}/400)`);
    // M3: rhythm and order
    const tok = (r) => r.map((c) => c.join('')).join('|');
    equal(tok(M.augment(row)), "a1||||A3|||", 'augmented: the first half twice as slow');
    equal(tok(M.diminish(row)), "a1|A3|a5|a2'|a1|A3|a5|a2'", 'diminished: twice as fast, twice');
    equal(tok(M.displace(row, 1)), "|a1||A3||a5|h|a2'", 'displaced a step later');
    equal(M.extend(row)[7], ["a4'"], 'extended: one more note, going on up');
    equal(M.euclidSteps(3, 8), [0, 3, 6], 'euclid 3 of 8');
    const eu = M.euclid([["a1"], ["a2"], ["a3"], [], [], [], [], []]);
    equal(eu.map((c) => c.length ? 1 : 0).join(''), '10010010', 'notes spread evenly');
    const p = M.permute(row, new RA.Rng(2));
    equal(rhythm(p), rhythm(row), 'permuted: the rhythm stays');
    equal(M.notes(p).map((n) => n.p.deg).sort().join(), M.notes(row).map((n) => n.p.deg).sort().join(), 'permuted: the same notes');
    const long = [["a1"], ["a2"], ["a3"], ["a4"], ["a5"], ["a6"], [], []];
    equal(M.group(long, new RA.Rng(1)).slice(0, 6).map((c) => c[0]), ['a1', 'a2', 'a3', 'a1', 'a2', 'a3'], 'grouped in three');
    for (const name of Object.keys(M.LIKES.idm)) assert(M.NAMES[name], 'a name for ' + name);
    // M4: layers that talk
    const lead = [["a1"], [], ["A3"], [], ["a5"], [], ["a2'"], []];
    const keys = [["b3"], [], [], [], ["b5"], [], [], []];
    equal(M.mainLetter(keys), 'b');
    equal(M.recast(lead, 'b', 0)[2], ['B3'], 'in the other sound, the accent kept');
    let kinds = {}, bassOk = true, phaseOk = true;
    for (let s = 1; s < 300; s++) {
      const rng = new RA.Rng(s);
      const t = M.converse('keys', keys, lead, { genre: 'space', section: 'drift', calm: true, otherRole: 'lead', otherW: 8 }, rng);
      if (t) {
        kinds[t.kind] = (kinds[t.kind] || 0) + 1;
        assert(M.notes(t.cells).every((n) => n.p.head.toLowerCase() === 'b'), 'the keys play in their own sound');
        if (t.kind === 'phase' && (t.cells.length !== 9 || t.W !== 9)) phaseOk = false;
      }
      const b = M.converse('bass', [["c1,"], [], ["c5,"]], lead, { genre: 'acid', calm: false, otherRole: 'lead' }, new RA.Rng(s));
      if (b && (b.kind !== 'bass' || Math.round(M.register(b.cells)) !== -1)) bassOk = false;
    }
    assert(kinds.answer && kinds.counter && kinds.phase, 'answers, counter-lines and phasing: ' + JSON.stringify(kinds));
    assert(phaseOk, 'phasing: one step longer');
    assert(bassOk, 'the bass: the motif, in its own register');
    equal(M.converse('drums', keys, lead, { genre: 'idm', otherRole: 'lead' }, new RA.Rng(1)), null, 'drums do not talk');
    // M5: expression
    let droops = 0, scoops = 0, swells = 0;
    for (let k = 0; k < 400; k++) {
      const e = M.expression('space', 'lead', 'g:' + k, 1.2);
      if (e && e.bend && e.bend.at === 'end') droops++;
      if (e && e.bend && e.bend.at === 'start') scoops++;
      if (e && e.swell) swells++;
    }
    assert(droops > 180 && droops < 300 && swells > 100, `space: long notes sag and swell (${droops}, ${swells})`);
    equal(M.expression('space', 'lead', 'g:1', 1.2), M.expression('space', 'lead', 'g:1', 1.2), 'fixed per cell');
    equal(M.expression('idm', 'drums', 'g:1', 1), null, 'drums have none');
    let dbl = 0; for (let k = 0; k < 200; k++) if (M.doubles('acid', 'lead', 'peak', 'g:' + k)) dbl++;
    assert(dbl > 70 && dbl < 130 && !M.doubles('acid', 'lead', 'sparse', 'g:1'), 'the lead doubles at the peak only');
    const arps = new Set(); for (let k = 0; k < 200; k++) arps.add(M.arp('idm', 'g:' + k).length);
    assert(arps.has(5) && arps.has(7), 'idm: arpeggios in 5s and 7s');
    // the additive process: the first note of each row, then more, the arrows kept
    const gridCells = [['@>a1', 'a3', '.', '?a5'], ['v%', 'a2', 'a4', '<a6*']];
    equal(M.additiveCells(gridCells, 1), [['@>a1', '.', '.', '?'], ['v%', 'a2', '.', '<']], 'step 1: a note a row');
    equal(M.additiveCells(gridCells, 2), [['@>a1', 'a3', '.', '?'], ['v%', 'a2', 'a4', '<']], 'step 2: more');
    equal(M.additiveCells(gridCells, 4), gridCells, 'the whole phrase');
  });

  runner.test('Stereo and clean sends: synth width, each layer its place, no lows in the reverb', async () => {
    const sr = 44100;
    const render = async (preset) => {
      const ac = new OfflineAudioContext(2, sr * 0.5, sr);
      new RA.SynthVoice(ac, preset, 60, { amp: 0.5, dur: 0.2 }).start(0, ac.destination, () => {});
      const b = await ac.startRendering();
      const L = b.getChannelData(0), R = b.getChannelData(1);
      let d = 0, s = 0;
      for (let n = 0; n < L.length; n++) { d += (L[n] - R[n]) ** 2; s += L[n] ** 2 + R[n] ** 2; }
      return d / (s || 1);
    };
    const pad = { osc: [{ type: 'sawtooth', unison: { voices: 3, spread: 12 } }], attack: 0.01, release: 0.1, cutoff: 3000, res: 0.5, gain: 0.3 };
    assert(await render(pad) < 1e-6, 'width 0: mono, as before');
    assert(await render(Object.assign({}, pad, { width: 0.7 })) > 0.01, 'width: the voices spread out');
    const M = RA.Mixer;
    equal([M.panFor('bass-3'), M.panFor('drums-1'), M.panFor('preview')], [0, 0, 0], 'drums and bass in the middle');
    assert(M.panFor('keys-1') * M.panFor('keys-2') < 0, 'two keys layers on opposite sides');
    assert(Math.abs(M.panFor('texture-5')) > Math.abs(M.panFor('lead-5')), 'textures wider than leads');
    // a 50 Hz sine into the reverb comes out far quieter than a 1 kHz one
    const tail = async (f) => {
      const ac = new OfflineAudioContext(2, sr, sr);
      const rv = new RA.Reverb(ac);
      const o = ac.createOscillator(); o.frequency.value = f; o.connect(rv.input); o.start(0); o.stop(0.3);
      rv.output.connect(ac.destination);
      const x = (await ac.startRendering()).getChannelData(0);
      let s = 0; for (const v of x) s += v * v; return s;
    };
    assert(await tail(50) < (await tail(1000)) / 20, 'the reverb cuts the lows');
    // scatter: hats and perc each at their own place, the same every time round; kick central
    const idm = RA.Groove.of('idm');
    equal([RA.Groove.pan(idm, 'k', 'g:0,0'), RA.Groove.pan(idm, 'S', 'g:1,0')], [0, 0], 'kick and snare central');
    const hats = [0, 1, 2, 3, 4, 5].map((x) => RA.Groove.pan(idm, 'h', `g:${x},0`));
    assert(new Set(hats.map((p) => p.toFixed(3))).size > 3 && hats.every((p) => Math.abs(p) <= 1), 'hats spread out');
    equal(RA.Groove.pan(idm, 'h', 'g:2,0'), hats[2], 'the same cell, the same place');
    for (const g of RA.Genres.LIST) { const st = RA.Genres.get(g, 'stereo'); assert(st && st.target >= 0.1 && st.target <= 0.5, `${g}: stereo and its width target`); }
    // ping-pong: an impulse into the left comes back on the right
    const ac = new OfflineAudioContext(2, sr, sr);
    const { StereoDelay } = await import('../lib/audio/effects.js');
    const d = new StereoDelay(ac);
    const src = ac.createBufferSource(); const b = ac.createBuffer(2, 64, sr); b.getChannelData(0)[0] = 1; src.buffer = b;
    d.process(src, 0.1, 0.6, 8000); d.pingpong(1, 0.001); d.connect(ac.destination); src.start(0);
    const out = await ac.startRendering();
    const energy = (ch, a, z) => { let s = 0; const x = out.getChannelData(ch); for (let n = Math.floor(a * sr); n < z * sr; n++) s += x[n] * x[n]; return s; };
    assert(energy(1, 0.15, 0.25) > energy(0, 0.15, 0.25) * 4, 'the second echo on the other side');
    // the widener: lead/keys/texture get a side of their own that cancels in mono; drums don't
    const { Bus } = await import('../src/audio/Bus.js');
    const wide = async (id, off) => {
      const c = new OfflineAudioContext(2, sr * 0.5, sr);
      const bus = new Bus(c, id, { dry: c.destination, reverb: c.createGain(), delay: c.createGain() });
      bus.out.gain.value = 1;
      if (off) bus.widen.wet.gain.value = 0;
      const n = c.createBufferSource(); const nb = c.createBuffer(1, sr * 0.5, sr);
      const x = nb.getChannelData(0); let seed = 7;
      for (let i = 0; i < x.length; i++) { seed = (seed * 16807) % 2147483647; x[i] = seed / 2147483647 - 0.5; }
      n.buffer = nb; n.connect(bus.input); n.start(0);
      const r = await c.startRendering();
      const L = r.getChannelData(0), R = r.getChannelData(1);
      let side = 0, mid = 0;
      for (let i = 2000; i < L.length; i++) {
        side += ((L[i] - R[i]) / 2) ** 2; mid += ((L[i] + R[i]) / 2) ** 2;
      }
      return { ratio: side / mid, M: L.map((v, i) => (v + R[i]) / 2) };
    };
    const lead = await wide('lead-1'), dryLead = await wide('lead-1', true), drums = await wide('drums-1');
    let monoErr = 0, monoRef = 0;
    for (let i = 2000; i < lead.M.length; i++) { monoErr += (lead.M[i] - dryLead.M[i]) ** 2; monoRef += dryLead.M[i] ** 2; }
    monoErr /= monoRef;
    assert(lead.ratio > 0.1 && lead.ratio < 0.5, 'the lead gets a width of its own: ' + lead.ratio.toFixed(3));
    assert(monoErr < 1e-6, 'in mono the widener cancels out: ' + monoErr.toExponential(1));
    assert(Math.abs(drums.M.reduce((a, v) => a + v * v, 0) / dryLead.M.reduce((a, v) => a + v * v, 0) - 1) < 0.05, 'same level with or without it');
    assert(drums.ratio < 1e-4, 'drums stay as they were');
    // autoWidth: an almost mono mix opens the width to 1.8 and the melodic widener beyond;
    // a mix that suddenly gets wide narrows within a few bars
    const fakeA = (level) => ({ fftSize: 64, getFloatTimeDomainData: (b) => b.fill(level) });
    const wid = [];
    const eng = { stereo: { target: 0.15 }, midA: fakeA(0.5), sideA: fakeA(0.02), buses: new Map([['lead-1', { setWiden: (a) => wid.push(a) }]]), setWidth() {} };
    let r = null;
    for (let i = 0; i < 12; i++) r = RA.AudioEngine.prototype.autoWidth.call(eng);
    assert(r.width > 1.75 && r.boost > 1.5 && wid[wid.length - 1] > Bus.WIDE * 1.5, 'a mono mix: widest, and the widener opens up: ' + r.width.toFixed(2) + ' ' + r.boost.toFixed(2));
    eng.sideA = fakeA(0.5);
    for (let i = 0; i < 3; i++) r = RA.AudioEngine.prototype.autoWidth.call(eng);
    assert(r.width < 0.8 && r.boost < 1.2, 'a sudden wide mix narrows in 3 bars: ' + r.width.toFixed(2) + ' ' + r.boost.toFixed(2));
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
    equal(RA.Settings.migrate({ genres: null, bpm: 100 }), { genres: ['acid', 'idm', 'dub', 'space'], bpm: 100, genresV: 2 });
    equal(new RA.Settings().get('genres'), ['acid', 'idm', 'dub', 'space']);
    // AE is now IDM: saved choices and tuning follow, and old patterns' "ae" weighs as idm
    equal(RA.Settings.migrate({ genresV: 2, genres: ['acid', 'ae'], genreTune: { ae: { tempo: 120 } } }), { genresV: 2, genres: ['acid', 'idm'], genreTune: { idm: { tempo: 120 } } });
    equal([RA.Genres.migrateWeights({ ae: 0.5, acid: 1 }), RA.Genres.migrate(['ae', 'dub'])], [{ idm: 0.5, acid: 1 }, ['idm', 'dub']]);
    equal([RA.Genres.LIST.includes('ae'), RA.Genres.label('idm').toUpperCase()], [false, 'IDM']);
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
    const code = line + "\ngrid('k', ['@>k . . .'], { k: { s: '808bd', n: 5 } })";
    const edited = CT.updateInstrument(code, 'bombo_x', { layers: [Object.assign({}, spec.layers[0], { gain: 0.25 })] });
    assert(edited.includes('gain: 0.25') && edited.includes("{ substitui: '808bd:5' })"), edited);
    equal(CT.withoutCoded(edited), "grid('k', ['@>k . . .'], { k: { s: '808bd', n: 5 } })");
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
      drift: { dominant: () => over.genre || 'acid', weights: () => ({ [over.genre || 'acid']: 1 }) },
    };
    c.transitions = new RA.Transitions(c);
    return c;
  }

  runner.test('Transitions: layers come in and go out over phrases, in styles of the section and genre', () => {
    const at = (section) => { const a = new RA.Arc(new RA.Rng(1)); a.enter(section, 0); return a; };
    const calm = fakeComposer({ arc: at('drift') }).transitions; // 0.5 s per beat
    const pick = (p) => [p.style, p.bars];
    equal(pick(calm.entry('keys', 0)), ['corte', 0], 'the first layers at once');
    equal([pick(calm.entry('drums', 8)), pick(calm.entry('bass', 8))], [['graves', 8], ['filtro', 8]], 'calm: two phrases');
    equal(calm.entry('bass', 8).seconds, 16);
    const busy = fakeComposer({ arc: at('peak') }).transitions;
    equal([pick(busy.entry('drums', 8)), busy.length('in'), busy.length('out')], [['graves', 2], 2, 4], 'busy: half');
    // drum and bass swaps: the old plays on for the swap's bars, the new bass only on the "1"
    equal([pick(busy.exit('drums', 8, { replaced: true })), pick(busy.exit('bass', 8, { replaced: true })), pick(busy.entry('bass', 10, { swap: true })), pick(busy.entry('drums', 8, { swap: true }))],
      [['troca', 2], ['troca', 2], ['troca', 0], ['troca', 2]]);
    // a beat right after a break drops in; a pad doesn't
    const c = fakeComposer({ arc: at('build') });
    c.dropBar = 8;
    equal([c.transitions.entry('drums', 8).style, c.transitions.entry('drums', 8).drop, c.transitions.entry('drums', 16).style === 'corte'], ['corte', true, false]);
    assert(c.transitions.entry('keys', 8).style !== 'corte', 'a pad still fades in after a break');
    // "fade in" at 0: at once; dub stretches up to 16 bars
    equal(fakeComposer({ arc: at('build'), settings: { fadeIn: 0 } }).transitions.entry('keys', 8).style, 'corte');
    equal(fakeComposer({ arc: at('drift'), genre: 'dub' }).transitions.length('out'), 16);
    // how they leave: dub throws into the echo, idm empties its grids
    const styles = (genre) => { const t = fakeComposer({ arc: at('drift'), genre }).transitions; const s = new Set(); for (let k = 0; k < 60; k++) s.add(t.exit('keys', 8).style); return s; };
    assert(styles('dub').has('eco') && styles('idm').has('esvaziar') && styles('acid').has('filtro'), 'styles per genre');
    equal([RA.Transitions.describe(calm.entry('keys', 8)).replace(/^fade/, 'filtro'), RA.Transitions.describe({ style: 'corte', bars: 0, drop: true })], ['filtro, 8 compassos', 'drop']);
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

  runner.test('Bank: every pattern is a grid that runs, a turn of a few beats', () => {
    const coder = makeCoder();
    const bad = [];
    for (const p of RA.PATTERNS) {
      const r = coder.probe(p.code, 8);
      if (!r.ok) { bad.push(`${p.id}: ${r.error}`); continue; }
      const gs = Object.entries(r.grids || {});
      if (!gs.length) bad.push(p.id + ': no grid');
      for (const [name, g] of gs) {
        const len = g.opts.ciclo * g.opts.passo;
        if (!(len > 0 && len <= 16)) bad.push(`${p.id}/${name}: a turn lasts ${len} beats`);
      }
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
    const code = "params({ pad: 'dx_pad' })\ngrid('g', ['@>a1 . . .'], { a: { som: P.pad } })";
    const probe = coder.probe(code, 4);
    assert(probe.ok, probe.error);
    equal(probe.params, { pad: 'dx_pad' });
    equal(probe.grids.g.sounds.a.som, 'dx_pad', 'the grid plays P.pad');
    const layer = new RA.Layer({ id: 'L', role: 'keys', pattern: { id: 'x', code } });
    assert(coder.load(layer, code, 0).ok, 'loads');
    equal(layer.params, { pad: 'dx_pad' });
    equal(RA.CodeTools.paramsOf(code), { pad: 'dx_pad' });
    const next = RA.CodeTools.setParams(code, { pad: 'haze' });
    equal(next.split('\n')[1], code.split('\n')[1], 'the grid is untouched');
    equal(RA.CodeTools.paramsOf(next), { pad: 'haze' });
    assert(RA.CodeTools.synthsUsed(next).includes('haze'), 'instruments in params count as used');
    // a pattern without params gets the line after its inst lines
    equal(RA.CodeTools.setParams("inst('a', { osc: [] })\ngrid('g', ['@>a'], { a: 'pluck' })", { k: 1 }).split('\n')[1], 'params({ k: 1 })');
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
    // a dub bell never turns into a Boards of Canada sound, and idm has no such pads
    assert(!v.options('efd_bell', 'dub').some((n) => /^boc_/.test(n)), 'dub bells');
    equal(v.options('boc_pad', 'idm'), [], 'idm has no boc pads');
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


  runner.test('LiveCoder hot-swaps grids and keeps their state; a layer is a grid', () => {
    const coder = makeCoder();
    const layer = new RA.Layer({ id: 'L', role: 'keys', pattern: { id: 'x', code: '' } });
    assert(coder.load(layer, "grid('a', ['@>a . . .'], { a: 'pluck' })", 0).ok, 'loads');
    const loop = layer.loops.get('a');
    loop.i = 5;
    assert(coder.load(layer, "grid('a', ['@>a a . .'], { a: 'pluck' })").ok, 'an edit loads');
    assert(layer.loops.get('a') === loop && loop.i === 5, 'same grid, its turn count kept');
    coder.load(layer, "grid('b', ['@>a . a .'], { a: 'pluck' })");
    assert(!layer.loops.has('a') && loop.stopped, 'a grid taken out stops');
    // code with no grid is refused (and the layer keeps playing what it had)
    const r = coder.load(layer, "fx({ lpf: 900 })");
    assert(!r.ok && r.error === RA.LiveCoder.NO_GRID && layer.loops.has('b'), r.error);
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
    const grids = [
      ['> K . h', 'S . h .', '. k . h', 'h . S .'],
      ['@> K h v', 'h . . <', '> S . v', 'h . k <'],
      ['> k s h', 'h . . .', 'K . S .', '. h h .'],
    ];
    for (let k = 0; k < 60; k++) {
      const rows = grids[k % grids.length];
      const mu = gen.safe(rows, ['k', 's', 'h'], () => gen.mutate(rows, ['k', 's', 'h']));
      if (mu) assert(gen.health(mu.rows, ['k', 's', 'h']).ok, 'a change stays healthy: ' + mu.rows.join('|'));
      const sw = gen.safe(rows, ['k', 's', 'h'], () => gen.swap(rows));
      if (sw) {
        const parts = (rs) => rs.join(' ').split(/\s+/).map(RA.GridGen.split);
        const count = (rs) => parts(rs).map((c) => c.body + c.mods).filter(Boolean).sort().join(' ');
        equal(count(sw.rows), count(rows), 'the same sounds');
        equal(parts(sw.rows).map((c) => c.pre), parts(rows).map((c) => c.pre), 'the arrows stay');
        assert(gen.health(sw.rows, ['k', 's', 'h']).ok, 'a swap stays healthy');
      }
      // a change keeps the arrows as they are (they are the path)
      const mu2 = gen.mutate(rows, ['k', 's', 'h']);
      const pre = (c) => RA.GridGen.split(c).pre;
      equal(pre(mu2.to), pre(mu2.from), 'an arrow stays: ' + mu2.from + ' -> ' + mu2.to);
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
  });

  runner.test('GridGen notes: a note change picks another of its notes, never out of the mode', () => {
    const G = RA.GridGen;
    // the notes come from the phrases: a bass that played degrees 1 3 5 and 1 an octave up
    const notes = RA.GridMaker.notesOf([['a1'], ['k'], ['a3'], ['a5'], ["a1'"]]);
    equal(notes, { a: ['1', '3', '5', "1'"] }, 'degree and octave marks');
    const rows = ['> a1 k a3', '. . . .', 'a5 . . .', '. . . .'];
    // a note change: another of its notes, or a step or two along the mode, never out of 1-7
    const gen = new G(new RA.Rng(5));
    for (let k = 0; k < 50; k++) {
      const mu = gen.nota(rows, notes);
      assert(mu && /^a[1-7]['’,]*$/.test(mu.to) && mu.to !== mu.from && mu.from === rows[mu.y].split(' ')[mu.x], 'nota: ' + JSON.stringify(mu));
      const m2 = gen.mutate(rows, ['a', 'k'], notes);
      if (/^a/.test(m2.to)) assert(/^a[1-7]/.test(m2.to), 'a sound coming in has its note: ' + m2.to);
    }
    // a saved grid from the abandoned version (one long row per sound, starting with @>) is
    // never chosen; a grid the radio makes now (rows of 4 to 8, @> at the top left) is
    const bank = new RA.PatternBank([]);
    bank.upsert({ id: 'user_x', user: true, role: 'lead', code: "grid('grelha', [\n  \"@>a1 a1' . a3 . . a1 . a5 . . .\",\n], { a: { som: 'pluck' } })" });
    bank.upsert({ id: 'user_y', user: true, role: 'lead', code: "grid('grelha', [\n  \"@>a1 a1' . >a3 v%%\",\n  'v%% a1 . a3 >',\n], { a: { som: 'pluck' } })" });
    equal(bank.byRole('lead').map((p) => p.id), ['user_y']);
    equal(bank.userPatterns().length, 2, 'it stays saved');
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
    // an old v5 grid's % right after an arrow is read and ignored: the arrow is obeyed
    equal([G.cell('v%%a3', 'x').dir, G.cell('v%%a3', 'x').chance, G.cell('v%%a3', 'x').hits[0].degree], ['v', 1, 3]);
    equal([G.cell('>%h%', 'x').dir, G.cell('>%h%', 'x').chance], ['>', 0.5]);
    {
      // an arrow is always obeyed, as in Befunge: every pass through v goes down at once
      const g = G.parse('t', ['@>a . . v%b', '^ . . <'], { a: 'x', b: 'y' }, { semente: 3 });
      let passes = 0, turns = 0;
      const xs = G.walk(g, G.init(g), 400).path.map((q) => q[0]);
      xs.forEach(([x, y], k) => { if (y === 0 && x === 3 && k + 1 < xs.length) { passes++; if (xs[k + 1][1] === 1) turns++; } });
      assert(passes > 10 && turns === passes, `v always turns (${turns}/${passes})`);
    }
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
    const code = "fx({ rev: 0.2 })\ngrid('303', [\n  \"@>B1 . 1' .\",\n  '. a3 . .',\n], { b: 'acid_303', a: 'pluck' }, { tom: 'b' })";
    equal(CT.gridCells(code, '303'), [['@>B1', '.', "1'", '.'], ['.', 'a3', '.', '.']]);
    equal(CT.gridCells(code, 'nope'), null);
    const edited = CT.setGridCell(code, '303', 2, 1, 'B5,');
    equal(CT.gridCells(edited, '303'), [['@>B1', '.', "1'", '.'], ['.', 'a3', 'B5,', '.']]);
    assert(edited.startsWith("fx({ rev: 0.2 })\ngrid('303', [") && edited.endsWith("{ tom: 'b' })"), 'the rest of the code stays');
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

  runner.test('Grid sounds play as written: level, length, octave, cutoff, sample rate', () => {
    const lib = new RA.InstrumentLibrary(RA.SOUND_FILES);
    const harmony = new RA.Harmony();
    const clock = new RA.Clock(120);
    const coder = new RA.LiveCoder({ scheduler: { clock, at() {} }, audio: { bus: () => null, createBus: () => ({ setFx() {} }) }, emitter: new RA.Emitter(), logger: new RA.Logger() });
    coder.attach(new RA.LanguageApi({ coder, audio: null, harmony, instruments: lib }));
    const code = "grid('g', ['@>a1 k . .'], { a: { som: 'acid_303', amp: 0.21, dur: 0.5, oitava: 2, opts: { cutoff: 600 } }, k: { s: 'drumtraks', n: 6, amp: 0.7, rate: 1.5 } })";
    const layer = new RA.Layer({ id: 'S', role: 'lead', pattern: { id: 's', code } });
    const r = coder.load(layer, code, 0);
    assert(r.ok, r.error);
    coder.pump(0, 8);
    const note = layer.played.find((e) => e.kind === 'synth'), hit = layer.played.find((e) => e.kind === 's');
    equal([note.key, note.amp, note.dur, note.opts.cutoff], ['acid_303', 0.21, 0.5, 600], 'the instrument: level, length, cutoff');
    equal(note.notes[0], harmony.degree(harmony.degreeAt(0), 2), 'degree 1 of the chord, octave 2');
    equal([hit.key, hit.amp, hit.rate], ['drumtraks:6', 0.7, 1.5], 'the sample: n, level, rate');
    // a bass is low: the same line an octave down, and the pitch heard kept in E1-G3 (41-196
    // Hz), counting the instrument's own octave (fm_bass sounds two octaves under its note)
    const bass = new RA.Layer({ id: 'B', role: 'bass', pattern: { id: 'b', code } });
    assert(coder.load(bass, code, 0).ok);
    coder.pump(0, 8);
    const heard = (e) => e.notes[0] + 12 * RA.LanguageApi.octaveOf(lib.get(e.key));
    const low = bass.played.find((e) => e.kind === 'synth');
    assert(heard(low) >= 28 && heard(low) <= 55, 'the bass in its register: ' + heard(low));
    equal(RA.LanguageApi.bassNote(64, 0), 52, 'E4 -> E3');
    equal(RA.LanguageApi.bassNote(76, 0), 52, 'E5 -> E3 (never out of the bass)');
    equal(RA.LanguageApi.bassNote(40, 0), 40 - 12, 'E2 -> E1');
    equal(RA.LanguageApi.bassNote(40, -2) - 24, 28, 'fm_bass: heard E1, not 10 Hz');
    equal(RA.LanguageApi.octaveOf({ osc: [{ type: 'sawtooth' }, { type: 'square', octave: -1, level: 0.5 }] }), -1, 'sh_bass: its sub oscillator');
    equal(RA.LanguageApi.octaveOf({ osc: [{ type: 'sine' }, { type: 'triangle', octave: 1, level: 0.22 }] }), 0, 'a faint harmonic above does not count');
  });

  runner.test('Bells now and then: the composer knows a pattern that plays bells', () => {
    const C = RA.Composer;
    assert(C.bells("params({ bell: 'dx_bell' })\ngrid('g', ['@>a1'], { a: { som: P.bell } })"), 'dx_bell rings');
    assert(!C.bells("params({ keys: 'rhodes' })\ngrid('g', ['@>a1'], { a: { som: P.keys } })"), 'rhodes does not');
    assert(RA.PATTERNS.some((p) => C.bells(p.code)) && C.BELLS < 1, 'bell patterns weigh less');
  });

  runner.test('Grid from phrases: a pattern comes in as another arrangement of them; swing', () => {
    const coder = makeCoder();
    // a pattern of the bank (a grid with its phrases) comes in as another arrangement of them:
    // only its rows change (its sounds, step and seed stay as written)
    const pat = RA.PATTERNS.find((p) => p.id === 'dub_broken_rims');
    const again = RA.GridMaker.recompose(pat.code, pat.material, coder.probe(pat.code).grids, { role: 'drums', genre: 'dub', seed: 9 });
    assert(again.code !== pat.code && coder.probe(again.code).ok, 'recomposed: ' + again.code);
    const rowsOut = (c) => c.replace(/grid\('grelha', \[\n[\s\S]*?\n\]/, '');
    equal(rowsOut(again.code), rowsOut(pat.code));
    equal(again.material.cells, pat.material);
    equal(RA.GridMaker.recompose("fx({ lpf: 900 })", pat.material, {}, {}), null, 'no grid: nothing');
    // the grid runs and the cursor reaches every row
    const g = coder.probe(again.code).grids.grelha;
    equal(new Set(RA.Grid.walk(g, RA.Grid.init(g), 512).path.map((q) => q[0][1])).size, g.h, 'every row is heard');
    // a grid without phrases: its own cells, row after row (arrows and % left out), and its notes
    const cells = RA.GridMaker.cellsOf(['@>K . h', 'v%a3 k* .']);
    equal(cells, [['K'], [], ['h'], ['a3'], ['k', '*'], []]);
    equal(RA.GridMaker.notesOf([['a1', 'k'], [], ["A5'"]]), { a: ['1', "5'"] }, 'the notes of the phrases');
    // swing: the odd sixteenths 0.2 of a step late
    const hl = new RA.Layer({ id: 'H', role: 'drums', pattern: { id: 'h', code: '' } });
    assert(coder.load(hl, "grid('h', ['@>h h h h h h h h'], { h: 'hihat_808_01' }, { swing: 0.2 })", 0).ok);
    coder.pump(0, 4);
    const offs = hl.played.filter((e) => e.beat < 4).map((e) => Math.round((e.beat * 4 - Math.floor(e.beat * 4 + 1e-6)) * 100) / 100);
    assert(offs.length && offs.every((x) => x === 0 || x === 0.2), 'odd steps 0.2 of a step late: ' + offs.join(' '));
    assert(offs.includes(0.2), 'some are late');
  });

  runner.test('Grid.lock: a loop of whole bars, a ? whose ways are of the same length, a phrase that waits for the bar', () => {
    const G = RA.Grid;
    const s = { k: 'k', h: 'h' };
    const lock = (rows, passo = 0.25) => G.lock(G.parse('t', rows, s, { passo }));
    // a row of 16: a bar; a row of 12 (3 beats): torta; a row of 8 at 1/8: a bar
    equal([lock(['@>k . h . k . h . k . h . k . h .']).ok, lock(['@>k . h . k . h . k . h .']).ok, lock(['@>k . h . k . h .'], 0.5).ok], [true, false, true]);
    // half a bar or a quarter: it divides the bar, fine; 5 steps: not
    equal([lock(['@>k . h . k . h .']).ok, lock(['@>k h . h']).ok, lock(['@>k . h . h']).ok], [true, true, false]);
    // a snake of two rows of 8: 16 steps
    const snake = lock(['@>k . h . k . h vh', 'vh . k . h . k <k']);
    equal([snake.ok, snake.loops[0].len, snake.loops[0].bars], [true, 16, 1]);
    // the row of 12 with a wait lane: each turn starts on the downbeat
    equal(lock(['@>k . h . k . h . k . h vk', '. . . . . . . . . . . =']).ok, true, 'waits for the bar');
    // a crossroads (one the composer found, keys in 7 at 1/8): back along the row and home is 8
    // steps, on is the snake; every way whole bars. A ? in the middle of a row of 16: not
    const keys = G.lock(G.parse('t', ['@>c1 . . c3 c1 c5 v', '. . . . . . =', 'v c5 . c2 . . <c1', '= . . . . . .', '>c1 . . c3 ? > v', '. . . . . . =', 'vc3 c5* C3 c3 . . <c1', '= . . . . . .'], { c: 'c' }, { passo: 0.5, tom: 'c' }));
    assert(keys.ok && keys.loops[0].len == null, 'crossroads: ' + JSON.stringify(keys.loops));
    equal(lock(['@>k . h ?k . h . h', 'vh . k . h . k <k']).ok, false, 'a ? that breaks the bar');
    // the downbeat: what plays on the first step of a bar
    equal(snake.down, ['0,0']);
  });

  runner.test('Pattern grids are puzzles: every grid of the genres done loops in whole bars', () => {
    // (genre by genre, as their grids are made again: acid first)
    const DONE = ['acid', 'idm', 'dub', 'space'];
    const coder = makeCoder();
    for (const p of RA.PATTERNS.filter((x) => DONE.some((g) => x.genres && x.genres[g] != null))) {
      for (const [name, g] of Object.entries(coder.probe(p.code).grids || {})) {
        if (g.opts.tipo && g.opts.tipo !== 'instrumento') continue;
        const L = RA.Grid.lock(g);
        assert(L.ok, `${p.id}/${name}: not in whole bars ${JSON.stringify(L.loops)}`);
        const anchor = p.role === 'drums' || p.role === 'bass';
        for (const l of L.loops) if (l.len != null) assert(l.len / L.B <= (anchor ? 4 : 8), `${p.id}: a loop of ${l.len / L.B} bars`);
      }
    }
  });

  runner.test('Swing: the same sixteenths late in a grid of 8ths and one of 16ths', () => {
    const coder = makeCoder();
    const offs = (passo) => {
      const l = new RA.Layer({ id: 'S' + passo, role: 'drums', pattern: { id: 's', code: '' } });
      assert(coder.load(l, `grid('s', ['@>h h h h h h h h'], { h: 'hihat_808_01' }, { swing: 0.2, passo: ${passo} })`, 0).ok);
      coder.pump(0, 4);
      return l.played.filter((e) => e.beat < 4).map((e) => Math.round(e.beat * 100) / 100);
    };
    // 8ths: every hit on an even sixteenth, none late; 16ths: the odd ones 0.2 of a 16th late
    equal(offs(0.5), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    equal(offs(0.25).slice(0, 4), [0, 0.3, 0.5, 0.8]);
  });

  runner.test('GridComposer: a musical crossword: rows and columns are sequences, the cursor moves freely between them', () => {
    const C = RA.GridComposer;
    const mat = (text, times = 4, passo = 0.25) => ({ cells: Array.from({ length: times }, () => text.split(' ')).flat().map((t) => (t === '.' ? [] : t.match(/[a-zA-Z][1-7]?['’,]*/g))), passo, sounds: {} });
    const body = (c) => { const p = RA.GridGen.split(c); return p.body + p.mods || '.'; };
    const pre = (c) => RA.GridGen.split(c).pre;
    // drums 8 × 4: the rows are the groove, its variation, the break and the fill, except where
    // a vertical sequence crosses them
    const drums = mat('K . h . s . h h K . h k s . h h');
    const made = new C(new RA.Rng(11)).compose(drums, { role: 'drums', genre: 'idm', W: 8, H: 4 });
    equal([made.w, made.h, made.fails], [8, 4, []]);
    const cols = made.shape.cols;
    assert(cols.length >= 1 && !cols.includes(0), 'vertical sequences, never on the downbeat of drums: ' + cols);
    const rows = made.rows.map((r) => r.split(' ').map(body));
    const groove = 'K . h . s . h h'.split(' ');
    // (where a way through crosses a cell at another place in the bar, the cell is tuned to
    // serve both phrases: so most of the row, not all of it)
    assert(rows[0].filter((c, x) => cols.includes(x) || c === groove[x]).length >= 5, 'row 1 is the groove: ' + rows[0].join(' '));
    assert(new Set(rows.map((r) => r.join(' '))).size === 4, 'four different rows');
    // the moves, a crossword: @ at the top left, no shape laid down; every way through it in
    // whole bars (at most 4 for the anchor), the cursor down the columns too, each step in its
    // place in the bar
    assert(/^@[>v]/.test(made.rows[0].split(' ')[0]), 'the start: ' + made.rows[0]);
    const sounds = Object.fromEntries('abcdefghijklmnopqrstuwxyz'.split('').map((l) => [l, l]));
    const lockOf = (m, passo = 0.25) => RA.Grid.lock(RA.Grid.parse('t', m.rows, sounds, { passo, tom: 'a' }));
    const L = lockOf(made);
    assert(L.ok && L.loops.every((x) => x.len == null || x.len <= 64), 'drums: locked, at most 4 bars: ' + JSON.stringify(L.loops));
    assert(made.play.v > 0 && made.play.fit > 0.6, 'both ways, in place: ' + JSON.stringify(made.play));
    assert(made.heard.cover > 0.5, 'heard: ' + JSON.stringify(made.heard));
    // every grid of every role and genre in whole bars, a ? only where it keeps them
    for (const [role, m] of [['lead', mat("a1 . a3 . a5 a3 . a1' a5 . a3 . a1 . . .", 8)], ['keys', mat('c1 . . c3 . c5 . .', 4, 0.5)], ['perc', mat('p . p p . p', 8)]]) {
      for (const genre of ['idm', 'dub']) for (const section of ['tension', 'build']) for (let k = 0; k < 4; k++) {
        const g = new C(new RA.Rng(50 + k)).compose(m, { role, genre, section, energy: 0.7 });
        assert(lockOf(g, m.passo).ok, `${role} ${genre} ${section} ${k}: locked: ${g.rows.join(' | ')}`);
      }
    }
    // the same material and seed: the same grid; another seed, another one (each one unique)
    equal(new C(new RA.Rng(11)).compose(drums, { role: 'drums', genre: 'idm', W: 8, H: 4 }).rows, made.rows);
    const many = new Set(Array.from({ length: 8 }, (x, k) => new C(new RA.Rng(20 + k)).compose(drums, { role: 'drums', genre: 'idm', W: 8, H: 4 }).rows.join('|')));
    assert(many.size >= 6, 'unique grids: ' + many.size + ' of 8');
    // a bass in 7: the anchor keeps the bar, the riff written out over rows of 8 or 16
    const bass = mat('a1 . a3 a5 . a1\' .', 8);
    const b = new C(new RA.Rng(2)).compose(bass, { role: 'bass', H: 4 });
    assert([4, 8, 16].includes(b.w) && lockOf(b).ok, 'bass: ' + b.w + ' ' + b.fails);
    // a lead of 7 (its own cycle): rows of 7, every way through them still in whole bars
    const l7 = new C(new RA.Rng(2)).compose(bass, { role: 'lead', H: 4 });
    assert(l7.w === 7 && lockOf(l7).ok, 'lead in 7: ' + l7.rows.join(' | '));
    // a pad, one note a bar, in cells of a beat: a small box (2 to 4)
    const pad = mat('c1 . . . c5 . . .', 4, 1);
    const p = new C(new RA.Rng(3)).compose(pad, { role: 'texture', energy: 0.2, section: 'sparse' });
    assert(p.w <= 4 && p.h <= 4, 'pad: ' + p.w + '×' + p.h);
    // the box follows its sequences: small ones small boxes, long ones big boxes; odd meters in
    // tension, lined up (8, 16) at the peak
    const lead = mat("a1 . a3 . a5 a3 . a1' a5 . a3 . a1 . . .", 8);
    const shapes = (role, section, energy = 0.7) => Array.from({ length: 30 }, (x, k) => new C(new RA.Rng(100 + k)).shape(lead.cells, { role, section, energy }));
    assert(shapes('keys', 'sparse', 0.2).every((s) => s.W <= 4 && s.H <= 4), 'calm keys: small boxes');
    assert(shapes('drums', 'build').every((s) => s.W < 16 || s.H >= 4), 'long drums: a big box');
    assert(shapes('lead', 'tension').every((s) => s.W % 2 === 1 && s.odd), 'tension: odd');
    assert(shapes('lead', 'peak').every((s) => [8, 16].includes(s.W)), 'peak: lined up');
    // nothing played: no grid
    equal(new C(new RA.Rng(1)).compose(mat('. . . .'), { role: 'lead' }), null);
  });

  runner.test('Sequencer lines: the mute() line round-trips in the code', () => {
    const CT = RA.CodeTools;
    const base = "fx({ amp: 0.8 })\ngrid('kit', ['@>k . s .'], { k: { s: 'bd', n: 1 }, s: { s: 'sn' } })";
    const code = CT.setMutes(base, ['sn:0', 'sub']);
    equal(CT.muteKeys(code), ['sn:0', 'sub']);
    assert(CT.split(code).head.endsWith("mute('sn:0', 'sub')"), 'the mute line is part of the head');
    assert(makeCoder().probe(code).ok, 'still valid code');
    equal(CT.setMutes(code, []), base);
  });

  runner.test('Sequencer runtime: mute() silences a grid\'s sound, all is recorded and shown', () => {
    const coder = makeCoder();
    const layer = new RA.Layer({ id: 'L', role: 'drums', pattern: { id: 'x', code: '' } });
    const code = RA.CodeTools.setMutes("grid('kit', ['@>k . s . k . s . k . s . k . s .'], { k: { s: 'bd', n: 1 }, s: { s: 'sn', amp: 0.5 } })", ['sn:0']);
    assert(coder.load(layer, code, 0).ok, 'loads');
    coder.pump(0, 4);
    const at = (key, silent) => layer.played.filter((e) => e.key === key && e.silent === silent).map((e) => e.beat);
    equal(at('bd:1', false), [0, 1, 2, 3]);
    equal(at('sn:0', 'mute'), [0.5, 1.5, 2.5, 3.5]);
    const rows = RA.SequencerView.rows(layer, 0.5);
    const bd = rows.find((r) => r.key === 'bd:1'), sn = rows.find((r) => r.key === 'sn:0');
    assert(bd && bd.steps === 16 && bd.cells[0] > 0 && bd.cells[4] > 0 && bd.cells[2] === 0 && bd.head === 2, 'the kick\'s row: ' + JSON.stringify(bd));
    assert(sn && sn.muted && sn.cells[2] > 0, 'a muted row still shows when it would play');
    equal(RA.SequencerView.cycles([layer], 0.5), [16]);
    // a grid of 12 steps a turn: its rows have 12 steps
    const odd = new RA.Layer({ id: 'O', role: 'perc', pattern: { id: 'o', code: '' } });
    assert(coder.load(odd, "grid('m', ['@>h h h h h h h h h h h h'], { h: { s: 'hh' } }, { ciclo: 12 })", 0).ok, 'loads');
    coder.pump(0, 4);
    const hh = RA.SequencerView.rows(odd, 3.5).find((r) => r.key === 'hh:0');
    assert(hh && hh.steps === 12 && hh.cells.every((v) => v > 0) && hh.head === 2, `a 12-step grid: ${hh && hh.steps} steps, head ${hh && hh.head}`);
    equal(RA.SequencerView.cycles([layer, odd], 3.5), [12, 16]);
    const text = RA.FullCodeView.text([layer], { genre: 'SAW', section: 'SPARSE', bpm: 90, key: 'A minor' });
    assert(text.includes('// ── BATERIA · x') && text.includes("grid('kit'") && text.includes("mute('sn:0')"), 'the full code has it all');
  });

  runner.test('STEPS: a grid is measured by its rows\' length, and a chosen count picks fitting ones', () => {
    const coder = makeCoder();
    const bank = new RA.PatternBank(RA.PATTERNS);
    const probe = (code) => coder.probe(code, 8);
    // (a row of 7 at 1/4 is a cycle of 7 sixteenths; a row of 6 at 1/2, of 12)
    for (const p of RA.PATTERNS.slice(0, 40)) {
      const g = Object.values(probe(p.code).grids)[0];
      const n = Math.round(g.w * g.opts.passo * 4);
      equal(bank.cycles(p, probe), n <= 32 ? [n] : [], p.id);
    }
    const fits = RA.PatternBank.fits;
    assert(fits([4, 16], 16) && !fits([4], 16) && fits([4], 4) && fits([], 12) && !fits([12], 16) && fits([12, 20], 20) && !fits([16], 12), 'fits');
    const w = Object.assign(RA.Genres.zeroWeights(), { idm: 1 });
    for (const [role, steps] of [['perc', 6], ['perc', 12], ['drums', 8], ['lead', 7]]) {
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

  runner.test('Grid changes have a direction: grow plays more, shrink less, shift keeps the sounds', () => {
    const G = RA.GridGen;
    equal([G.weight('.'), G.weight('k'), G.weight('K'), G.weight('k*'), G.weight('kh'), G.weight('>a3'), G.weight('h%')], [0, 1, 1.25, 1.5, 2, 1, 0.5]);
    const rows = ['@>K . h . v', '<s . h k .', '>k . s h* v', '<. . h .'];
    const letters = ['k', 's', 'h'];
    const total = (rs) => rs.join(' ').split(/\s+/).reduce((s, c) => s + G.weight(c), 0);
    const gen = new G(new RA.Rng(3));
    for (let k = 0; k < 40; k++) {
      const up = gen.safe(rows, letters, () => gen.directed(rows, letters, {}, 'grow'), null, 5);
      if (up) assert(total(up.rows) > total(rows), 'grow: ' + up.from + ' → ' + up.to);
      const down = gen.safe(rows, letters, () => gen.directed(rows, letters, {}, 'shrink'), null, 5);
      if (down) assert(total(down.rows) < total(rows), 'shrink: ' + down.from + ' → ' + down.to);
      const sh = gen.directed(rows, letters, {}, 'shift');
      if (sh) equal(Math.round(total(sh.rows) * 100), Math.round(total(rows) * 100), 'shift keeps how much plays');
    }
    // a note change needs notes; without them it moves things instead
    assert(gen.directed(rows, letters, {}, 'note').x2 != null, 'no notes: a shift');
  });

  runner.test('Simulator report: changes a layer, layers changing together, cuts, sections', () => {
    const bars = [];
    for (let b = 0; b < 32; b++) bars.push({ bar: b, section: b < 16 ? 'tension' : 'sparse', genre: 'dub', layers: 2, bpm: 120 });
    const events = [
      { bar: 0, at: 0, role: 'drums', kind: 'in', style: 'corte', seconds: 0 },
      { bar: 0, at: 0, role: 'keys', kind: 'in', style: 'corte', seconds: 0 },
      { bar: 4, role: 'keys', kind: 'grid' }, { bar: 4, role: 'drums', kind: 'grid' },
      { bar: 8, role: 'keys', kind: 'grid' },
      { bar: 12, at: 16, role: 'drums', kind: 'out', style: 'corte', seconds: 0 },
      { bar: 18, at: 20, role: 'bass', kind: 'in', style: 'corte', drop: true, seconds: 0 },
      { bar: 18, at: 20, role: 'keys', kind: 'out', style: 'eco', seconds: 2 },
    ];
    const r = RA.Simulator.report({ minutes: 1, bars, events, log: [{ bar: 3, msg: 'compasso 3: break' }] });
    equal([r.grid.changes, r.grid.perLayerPer4Bars, r.grid.barsBetween], [3, 0.19, 4]);
    equal([r.layers.in, r.layers.out, r.layers.cuts, r.layers.cutRoles, r.layers.drops], [3, 2, 1, ['drums'], 1], 'the first layers and drops are not cuts');
    equal(r.layers.styles, { in: { corte: 1 }, out: { corte: 1, eco: 1 } });
    equal([r.together.barsWithChange, r.together.barsWithTwoOrMore, r.together.most], [5, 3, 2]);
    equal([r.sections.count, r.sections.jumpsBusyToCalm.length, r.events.breaks], [2, 1, 1]);
    assert(/1 min, 32 compassos/.test(RA.Simulator.text(r)), 'the text');
  });

  runner.test('Set plan: the energy rises in waves to a peak two thirds in and comes down; the arc follows it', () => {
    const p = RA.SetPlan.make(new RA.Rng(5), 0, 1800);
    const at = (f) => p.at(f * 1800);
    assert(at(0) < 0.3 && at(p.peak + 0.03) > 0.85 && at(1) < 0.3, `low → peak → low: ${at(0)} ${at(p.peak + 0.03)} ${at(1)}`);
    let jump = 0;
    for (let t = 10; t <= 1800; t += 10) jump = Math.max(jump, Math.abs(p.at(t) - p.at(t - 10)));
    assert(jump < 0.05, `a curve, not steps: ${jump}`);
    // 4 hours of an arc: sections of 16 bars or more, gradual passages, levels that follow the plan
    const arc = new RA.Arc(new RA.Rng(11), { minutes: 30 });
    const busy = ['tension', 'surge', 'peak'], calm = ['sparse', 'suspense', 'drift'];
    const lens = [], pairs = [], fit = [];
    let from = 0;
    for (let bar = 1; bar < 7200; bar++) {
      const before = arc.section;
      if (arc.advanceBar(bar, 2)) { lens.push(bar - from); pairs.push([before, arc.section]); from = bar; }
      fit.push([arc.energy, RA.Arc.SECTIONS[arc.section].level]);
    }
    assert(Math.min(...lens.slice(1)) >= 16, `shortest section ${Math.min(...lens.slice(1))}`);
    const jumps = pairs.filter(([a, b]) => busy.includes(a) && calm.includes(b));
    equal(jumps, [], 'no jump from busy to calm');
    const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
    const hi = mean(fit.filter(([e]) => e > 0.7).map(([, l]) => l)), lo = mean(fit.filter(([e]) => e < 0.35).map(([, l]) => l));
    assert(hi > lo + 0.3, `sections follow the plan: level ${hi.toFixed(2)} when the plan is high, ${lo.toFixed(2)} when low`);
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
    // (busy: 8-32 bars since v5's phase 1; 4 was too restless)
    assert(busy >= 8 && busy < 20 && calm > 30 && dread > busy && dread < calm, `average pace: surge ${busy}, dread ${dread}, drift ${calm}`);
    assert(!RA.Composer.AUTO_PACE.busy.some(([p]) => p < 8), 'no pace under 8 bars');
  });

  runner.test('Decision scheme: section intents shape the moves', () => {
    const I = RA.Composer.intent;
    assert(I('dropout', 'drift') > I('dropout', 'sparse'), 'dub drops in a drift, not in sparse');
    assert(I('collage', 'suspense') > I('collage', 'peak') * 3, 'collage in suspense');
    equal([I('tempo', 'surge'), I('tempo', 'drift')], [1, 0]);
    assert(I('reharm', 'release') > I('reharm', 'surge'), 'reharmonise when it calms down');
  });

  runner.test('LiveCoder rejects code without a grid, and the old code words', () => {
    const coder = makeCoder();
    equal(coder.probe("fx({ lpf: 900 })").error, RA.LiveCoder.NO_GRID);
    assert(!coder.probe("loop('a', () => { sleep(1) })").ok, 'no loop() any more');
    assert(!coder.probe("grid('g', ['@>a'], { a: 'pluck' })\ns('bd')").ok, 'no s() any more');
    assert(!coder.probe('this is not js').ok, 'syntax error');
  });

  runner.test('CodeTools reads and writes the fx line', () => {
    const grid = "grid('a', ['@>a . . .'], { a: 'pluck' })";
    const code = "fx({ lpf: 1800, rev: 0.45 })\n" + grid;
    equal(RA.CodeTools.fxParams(code), { lpf: 1800, rev: 0.45 });
    const c2 = RA.CodeTools.setFxParam(code, 'lpf', 2500);
    assert(c2.startsWith('fx({ lpf: 2500, rev: 0.45 })\n'), c2.split('\n')[0]);
    const c3 = RA.CodeTools.setFxParam(code, 'crush', 0.3);
    assert(c3.startsWith('fx({ lpf: 1800, rev: 0.45, crush: 0.3 })'), c3.split('\n')[0]);
    const c4 = RA.CodeTools.setFxParam(grid, 'wobble', 0.5);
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

  runner.test('Arc moves through sparse and tension sections', () => {
    const arc = new RA.Arc(new RA.Rng(9));
    const seen = new Set();
    let minLevel = 1, maxLevel = 0;
    for (let bar = 0; bar < 2000; bar++) {
      arc.advanceBar(bar, 2); // (2 s a bar: the set plan's clock moves)
      seen.add(arc.section);
      minLevel = Math.min(minLevel, arc.level);
      maxLevel = Math.max(maxLevel, arc.level);
    }
    for (const s of Object.keys(RA.Arc.SECTIONS)) assert(seen.has(s), 'visits ' + s);
    assert(minLevel < 0.15 && maxLevel > 0.9, `level range ${minLevel.toFixed(2)}..${maxLevel.toFixed(2)}`);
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
    const one = new RA.GenreDrift(new RA.Rng(4), { allowed: ['idm'] });
    for (let bar = 0; bar < 5000; bar++) one.advanceBar(120);
    equal(one.dominant(), 'idm');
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
    const ae = share('idm', ['dread', 'suspense']), acid = share('acid', ['dread', 'suspense']);
    // (since v5's set plan the plan's energy weighs most; the genre still leans)
    assert(ae > acid * 1.4, `idm leans to slow tension: ${ae.toFixed(2)} vs acid ${acid.toFixed(2)}`);
    // (every set reaches a peak now, whatever the genre: acid gets there more often, not alone)
    assert(share('acid', ['surge', 'peak']) > share('space', ['surge', 'peak']) * 1.5, 'acid leans to surge and peak, space away from them');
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
    // (since v5's set plan the radio already starts low in its set, so the margin is smaller)
    assert(leaned > free + 0.1 && leaned > 0.8, `calm share ${free.toFixed(2)} → ${leaned.toFixed(2)}`);
    const arc = new RA.Arc(new RA.Rng(1));
    arc.hold('sparse', 0, 0.8); arc.letGo(0);
    assert(Math.abs(arc.tempo - 0.8) < 0.01, 'tempo stays at the listener\'s');
    for (let b = 0; b < 75; b++) arc.advanceBar(b, 2); // 150 s
    assert(arc.lean && Math.abs(arc.lean.strength - 0.5) < 0.02, 'half after 2.5 minutes');
    for (let b = 75; b < 151; b++) arc.advanceBar(b, 2); // 302 s
    assert(!arc.lean, 'gone after 5 minutes');
    // from acid, a slow and sparse stretch leads to space (the slowest, sparsest genre) more
    // often than anywhere else (acid itself tends to idm, so idm still comes up)
    const picks = { acid: 0, idm: 0, dub: 0, space: 0 };
    for (let k = 0; k < 200; k++) {
      const m = new RA.GenreDrift(new RA.Rng(k), { allowed: ['acid', 'idm', 'dub', 'space'] });
      m.from = 'acid';
      m.lean = { energy: 0.27, bpm: 70, strength: 1 };
      picks[m.pickNext()]++;
    }
    assert(picks.space > 1.2 * Math.max(picks.dub, picks.idm), `slow and sparse leads to space: ${JSON.stringify(picks)}`);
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
    assert(code.startsWith("inst('hat_synth', { layers: [{ osc: ["), code.split('\n')[0]);
    // the generated line, run as code, defines exactly the library's instrument
    const coder = makeCoder();
    const api = new RA.LanguageApi({ coder, audio: null, harmony: new RA.Harmony(), clock: new RA.Clock(90), energy: () => 0.5, instruments: lib });
    coder.attach(api);
    let changes = 0;
    lib.on('change', () => changes++);
    const layer = new RA.Layer({ id: 'L', role: 'perc', pattern: p });
    assert(coder.load(layer, code, 0).ok, 'loads');
    equal(changes, 0, 'unchanged instrument is not rewritten');
    // editing a number in the inst line changes the instrument (the noise part's release)
    const edited = code.replace('release: 0.035', 'release: 0.2');
    assert(coder.load(layer, edited).ok, 'edited loads');
    equal(lib.get('hat_synth').layers[1].release, 0.2);
    assert(coder.probe(RA.CodeTools.updateInstrument(edited, 'hat_synth', RA.SOUNDS.hat_synth)).ok, 'probe ok');
    // a sound made of parts, with the sample it replaces: inst(name, { layers }, { substitui })
    const drum = RA.InstrumentLibrary.clone(lib.get('bombo_808bd_05'));
    drum.layers[0].gain *= 0.5;
    const dcode = `inst('bombo_808bd_05', ${RA.CodeTools.toCode(drum)}, { substitui: '808bd:5' })\ninst('novo_bombo', ${RA.CodeTools.toCode(drum)}, { substitui: '808bd:99' })\ngrid('k', ['@>k . . .'], { k: { s: '808bd', n: 5 } })`;
    assert(coder.load(new RA.Layer({ id: 'D', role: 'drums', pattern: p }), dcode, 0).ok, 'drum inst loads');
    equal(lib.get('bombo_808bd_05').layers[0].gain, drum.layers[0].gain, 'the drum part changed');
    equal(lib.replacing('808bd:99'), 'novo_bombo', 'a new sound replacing a sample');
    // every instrument a grid names is found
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
