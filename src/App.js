import { AudioEngine } from './audio/AudioEngine.js';
import { Clock } from './audio/Clock.js';
import { FxRack } from './audio/FxRack.js';
import { InstrumentLibrary } from './audio/InstrumentLibrary.js';
import { SampleLibrary } from './audio/SampleLibrary.js';
import { Scheduler } from './audio/Scheduler.js';
import { InstrumentLoader } from './audio/InstrumentLoader.js';
import { MathUtil } from './core/MathUtil.js';
import { Theory } from './lang/Theory.js';
import { SynthVoice } from './audio/SynthVoice.js';
import { Emitter } from './core/Emitter.js';
import { Logger } from './core/Logger.js';
import { Rng } from './core/Rng.js';
import { Settings } from './core/Settings.js';
import { Store } from './core/Store.js';
import { CodeTools } from './lang/CodeTools.js';
import { LanguageApi } from './lang/LanguageApi.js';
import { LiveCoder } from './lang/LiveCoder.js';
import { Arc } from './music/Arc.js';
import { Automation } from './music/Automation.js';
import { Composer } from './music/Composer.js';
import { GenreDrift } from './music/GenreDrift.js';
import { Genres } from './music/Genres.js';
import { Harmony } from './music/Harmony.js';
import { Melody } from './music/Melody.js';
import { PatternBank } from './music/PatternBank.js';
import { PatternLoader } from './music/PatternLoader.js';
import { CardGrid } from './ui/CardGrid.js';
import { CodeEditor } from './ui/CodeEditor.js';
import { ControlPanel } from './ui/ControlPanel.js';
import { Drawer } from './ui/Drawer.js';
import { EqCurve } from './ui/EqCurve.js';
import { FullCodeView } from './ui/FullCodeView.js';
import { FxBar } from './ui/FxBar.js';
import { Hud } from './ui/Hud.js';
import { Input } from './ui/Input.js';
import { InstrumentPanel } from './ui/InstrumentPanel.js';
import { LayerPanel } from './ui/LayerPanel.js';
import { LogView } from './ui/LogView.js';
import { ParamsBar } from './ui/ParamsBar.js';
import { SamplePanel } from './ui/SamplePanel.js';
import { SavePanel } from './ui/SavePanel.js';
import { SequencerView } from './ui/SequencerView.js';
import { Spectrum } from './ui/Spectrum.js';
import { Theme } from './ui/Theme.js';
import { XYPad } from './ui/XYPad.js';
import { PhoneView } from './ui/PhoneView.js';
import { LevelMeter } from './ui/LevelMeter.js';
import { GridView } from './ui/GridView.js';
import { GridGen } from './music/GridGen.js';
import { GridComposer } from './music/GridComposer.js';
import { GridMaker } from './music/GridMaker.js';
import { Sketch } from '../lib/draw/sketch.js';
import { SoundOut, loadBuffer } from '../lib/audio/effects.js';
import { LockScreen } from './audio/LockScreen.js';
import { Loudness } from '../lib/audio/loudness.js';
import { Simulator } from './tools/Simulator.js';
import { Recorder } from './tools/Recorder.js';
import { AudioMonitor } from './audio/AudioMonitor.js';
import { AudioBench } from './tools/AudioBench.js';
import { AudioGovernor } from './audio/AudioGovernor.js';
import { Reverb } from './audio/Reverb.js';

// App: builds every component, wires them together and runs the sketch (lib/draw/sketch.js:
// the canvas, its draw loop, the mouse and the keys).
//
// URL flags: ?fast=1 (genres last ~1 minute, pace divided by 8), ?seed=123 (repeatable choices)
// Keys: N = change something now, T = skip genre forward, S = skip section, M = mute all,
//       V = next view (cards / full code / sequencer), R = refresh, space = play / pause,
//       1-8 = effect pads (hold; Shift+number latches)
// On a code card: drag a number up/down to change it; click elsewhere to edit the code
// (Ctrl/Cmd+Enter runs it, Esc closes); ≈ opens the layer's sound panel.
export class App {
  static NAME = 'RADIORADIORADIO'; // the radio's name, as the HUD and the start screen show it

  constructor() {
    const params = new URLSearchParams(location.search);
    this.fast = params.get('fast') === '1';
    this.rng = new Rng(params.has('seed') ? +params.get('seed') : null);
    this.store = new Store();
    const saved = this.store.load();
    this.settings = new Settings(Settings.migrate(saved.settings));
    this.emitter = new Emitter();
    this.logger = new Logger();
    // every sound from its own file (instrumentos/<papel>/<grupo>/<nome>.inst), plus the
    // changes not yet saved to the files (kept in the browser, shown as "por guardar")
    this.instruments = new InstrumentLibrary();
    this.instruments.load(saved.instruments);
    this.soundsLoaded = [0, 0];
    this.instrumentsReady = InstrumentLoader.load({ logger: this.logger, onProgress: (n, total) => { this.soundsLoaded = [n, total]; } })
      .then((list) => this.instruments.addAll(list));
    // your saved patterns now (the bank moves older genre names to today's: fog → dub, deep →
    // saw/boc...); the bank's own .rad files load in the background (see PatternLoader)
    this.bank = new PatternBank([]);
    for (const pat of saved.userPatterns || []) {
      if (pat && pat.code && pat.role) this.bank.upsert(pat);
    }
    this.patternsLoaded = [0, 0];
    this.patternsReady = PatternLoader.load({ logger: this.logger, onProgress: (n, total) => { this.patternsLoaded = [n, total]; } })
      .then((list) => { for (const p of list) if (!this.bank.get(p.id)) this.bank.upsert(p); });
    this.harmony = new Harmony();
    this.drift = new GenreDrift(this.rng, { legMinutes: this.legMinutes(), allowed: this.settings.get('genres') });
    this.hud = new Hud();
    this.grid = new CardGrid(this.emitter);
    // The stage shows the same code four ways; the ⇄ button (or V) cycles through them
    // (App.VIEWS), the grids first.
    this.view = 'grid'; // grid | cards | code | seq
    this.fullCode = new FullCodeView(this.grid.highlighter);
    this.seq = new SequencerView();
    this.gridView = new GridView(); // the GRELHA view
    this.gridView.harmony = this.harmony; // (its cells show their notes by name)
    this.viewButton = null;
    this.log = new LogView(this.logger);
    this.xy = new XYPad((v) => { if (this.fx) this.fx.setXY(v); });
    this.meter = new LevelMeter(); // the output level (Mixer)
    this.arc = new Arc(this.rng, { scale: this.sectionScale(), minutes: this.setMinutes() });
    SynthVoice.detuneScale = this.settings.get('detune');
    this.state = 'idle'; // idle | loading | playing
    this.muted = false;
    this.input = new Input(this); // the mouse and the keys
    this.drag = null;    // { type: 'xy' } or { type: 'scrub', ... } while the mouse is down
  }

  // How long each genre lasts (PARAMS: genre min / max, minutes); ?fast=1 makes it ~1 minute.
  legMinutes() {
    if (this.fast) return [1, 1.5];
    const a = this.settings.get('legMin'), b = this.settings.get('legMax');
    return [Math.min(a, b), Math.max(a, b)];
  }

  // How long the arc's sections last (PARAMS: sections ×); ?fast=1 shortens them.
  sectionScale() { return (this.fast ? 0.25 : 1) * this.settings.get('sectionLength'); }

  // How long a set lasts (the arc's energy plan, PARAMS: set), in minutes.
  setMinutes() { return (this.fast ? 0.25 : 1) * this.settings.get('setMinutes'); }

  // A PARAMS value that isn't read live where it acts: pass it on.
  applyParam(name) {
    if (name === 'legMin' || name === 'legMax') this.drift.legMinutes = this.legMinutes();
    if (name === 'sectionLength') this.arc.scale = this.sectionScale();
    if (name === 'setMinutes') this.arc.minutes = this.setMinutes();
    if (name === 'detune') SynthVoice.detuneScale = this.settings.get('detune');
    if (name === 'lufs' || name === 'agc' || name === 'ceiling') this.applyLoudness();
  }

  // PARAMS › saída: the loudness target, the automatic level and the ceiling.
  applyLoudness() {
    if (!this.loudness) return;
    const S = this.settings;
    this.loudness.set({ target: S.get('lufs'), ceiling: S.get('ceiling'), agc: !!S.get('agc') });
  }

  mount() {
    this.sketch = new Sketch((p) => {
      p.setup = () => this.setup(p);
      p.draw = () => this.draw(p);
      p.windowResized = () => this.resize(p);
      p.mousePressed = (event) => this.input.press(p, event);
      p.mouseDragged = () => this.input.dragMove(p);
      p.mouseReleased = () => this.input.release(p);
      p.doubleClicked = () => {
        if (this.xy.contains(p.mouseX, p.mouseY)) this.xy.reset();
        if (this.eqCurve && this.eqCurve.contains(p.mouseX, p.mouseY)) this.eqCurve.reset();
      };
      p.mouseWheel = (event) => this.input.wheel(p, event);
      p.keyPressed = (event) => this.input.key(p, event);
      p.keyReleased = (event) => this.input.keyUp(p, event);
    });
  }

  // ───── setup ─────

  setup(p) {
    this.p = p;
    // light mode (phones, small computers): half the frames and fewer voices, same look
    this.lite = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4;
    if (this.lite) p.frameRate(30);
    // and thinner synths: at most 3 unison voices a note (a 6-voice string chord of 4 notes is
    // 24 oscillators on a computer, 12 on a phone), no oversampled drive
    if (this.lite) { SynthVoice.maxUnison = 3; SynthVoice.oversample = false; }
    // a touch screen at 3× draws 9 pixels per point: 2× is as sharp to the eye, under half
    // the work per frame (a computer with a mouse keeps its own)
    if (matchMedia('(pointer: coarse)').matches) p.pixelDensity(Math.min(2, p.pixelDensity()));
    // a phone: the simple stage (PhoneView; styles.css hides the rest by the same query)
    this.phoneView = new PhoneView();
    const phoneQuery = matchMedia(PhoneView.QUERY);
    this.phone = phoneQuery.matches;
    phoneQuery.addEventListener('change', () => { this.phone = phoneQuery.matches; this.resize(p); });
    // the audio starts in the ▶ click (browsers allow it only then); samples decode on it
    this.samples = new SampleLibrary((url, ok, err) => loadBuffer(this.audioContext(), url).then((buffer) => ok({ buffer }), err), this.logger);
    // a sample with a sound rebuilt in code plays as code: its file is never loaded
    this.samples.hasCode = (name, n) => {
      const k = MathUtil.mod(Math.floor(n) || 0, Math.max(1, this.samples.count(name)));
      return !!this.instruments.replacing(`${name}:${k}`);
    };
    this.indexReady = this.samples.loadIndex().then(() => this.samplePanel && this.samplePanel.refreshFolders());

    // Build the control strip first so the stage's remaining height is known.
    this.panel = new ControlPanel(p, this.settings, p.select('#top'));
    // The space on the right, shared by the panel and the PARAMS (a panel of their own, not
    // one of its tabs: each shows without the other). [parâmetros] opens the PARAMS, [≈] painel
    // the last of the panel's tabs; pressing the one showing closes it.
    this.lastPane = 'layer';
    this.drawer = new Drawer(p, p.select('#drawer'), [
      { id: 'params', label: 'Parâmetros', alone: true },
      { id: 'layer', label: 'Camada' }, { id: 'instruments', label: 'Instrumentos' },
      { id: 'samples', label: 'Samples' }, { id: 'save', label: 'Guardar' },
    ], () => this.resize(p), () => {
      const d = this.drawer;
      if (d.current !== 'params') this.lastPane = d.current;
      this.paramsBar.setOpen(d.isOpen && d.current === 'params');
      paramsButton.html(d.isOpen && d.current === 'params' ? '[parâmetros ×]' : '[parâmetros]');
      panelButton.html(d.isOpen && d.current !== 'params' ? '[≈] painel ×' : '[≈] painel');
    });
    this.paramsBar = new ParamsBar(p, this.settings, this.drawer.pane('params'), {
      playing: () => this.drift.dominant(),
      onExport: () => this.store.download('radio-params.json', this.settings.paramsSnapshot()),
      onImport: async (file) => {
        try { this.settings.loadParams(await this.store.readJson(file)); this.paramsBar.render(); } catch (e) { alert('Não consegui importar: ' + e.message); }
      },
    });
    this.drawer.current = 'layer'; // the panel opens on Camada, not on the params
    const paramsButton = this.panel.addButton('[parâmetros]', () => this.drawer.toggleTab('params'));
    const panelButton = this.panel.addButton('[≈] painel', () => this.drawer.toggleTab(this.lastPane));
    this.fxBar = new FxBar(p, p.select('#fxbar'), this.settings);
    this.stage = p.select('#stage');
    const { width, height } = this.stage.elt.getBoundingClientRect();
    p.createCanvas(width, height).parent(this.stage);
    p.textFont(Theme.font);

    this.layerPanel = new LayerPanel(p, this.drawer.pane('layer'), this);
    this.instrumentPanel = new InstrumentPanel(p, this.drawer.pane('instruments'), this);
    this.samplePanel = new SamplePanel(p, this.drawer.pane('samples'), this);
    this.savePanel = new SavePanel(p, this.drawer.pane('save'), this);

    this.editor = new CodeEditor(p, this.stage, {
      onRun: (layer, code) => this.composer.deck.applyCode(layer.id, code),
      onOpen: (layer) => this.composer.deck.setEditing(layer.id, true),
      onClose: (layer) => this.composer.deck.setEditing(layer.id, false),
      keepOpen: [document.getElementById('drawer')], // its panels insert code into the editor
    });
    this.wireEvents(p);
    this.restoreLocalSamples(p);
    this.listenForDrops(p);

    this.startButton = p.createButton('[ ▶ SINTONIZAR ]').addClass('start').parent(this.stage);
    this.startButton.mousePressed(() => this.tuneIn(p));
  }

  wireEvents(p) {
    const { emitter } = this;
    emitter.on('layer:add', ({ layer }) => { this.layerPanel.refresh(); this.syncCodedLines(layer); });
    // a new version of a layer's code: its drums in code come back into it
    emitter.on('layer:change', ({ layer, coded }) => { if (!coded) this.syncCodedLines(layer); });
    emitter.on('layer:remove', ({ layer }) => {
      if (this.editor.layer === layer) this.editor.close();
      this.layerPanel.refresh();
    });
    emitter.on('layer:change', ({ layer, desc, quiet }) => {
      if (this.editor.layer === layer && desc === 'rolled back') this.editor.setStatus('erro ao correr: voltou ao código anterior (ver o registo)', 'err');
      if (!quiet) this.layerPanel.onLayerChange(layer);
    });
    emitter.on('pattern:user', ({ pattern }) => {
      this.bank.upsert(pattern);
      this.save();
      this.savePanel.render();
    });
    this.instrumentsStamp = 0; // changes when any sound changes (the full code's sound lines follow)
    // (the "por guardar" list is rebuilt only when which sounds are unsaved changes, not on
    // every move of a slider)
    this.instruments.on('change', ({ name }) => {
      this.instrumentsStamp++;
      this.save();
      const dirty = this.instruments.dirtyNames().join('|');
      if (dirty !== this.dirtyShown) { this.dirtyShown = dirty; this.savePanel.render(); }
      this.syncInstrument(name);
      this.instrumentPanel.onLibraryChange(name);
    });
    this.instruments.on('loaded', () => { this.instrumentPanel.reload(); this.savePanel.render(); });
    // (the files may have come in before these listeners were set)
    this.instrumentsReady.then(() => { this.instrumentPanel.reload(); this.savePanel.render(); });
    this.settings.on('change', ({ name, value }) => {
      if (name === 'volume' && this.state === 'playing') this.out.volume(this.muted ? 0 : value, 0.1);
      this.applyParam(name);
      this.save();
    });
  }

  resize(p) {
    const { width, height } = this.stage.elt.getBoundingClientRect();
    p.resizeCanvas(width, height);
  }

  async tuneIn(p) {
    if (this.state !== 'idle') return;
    this.state = 'loading';
    this.startButton.hide();
    const ac = this.audioContext();
    // phones: the lock screen's player (its <audio> element starts here, inside the click)
    this.lock = new LockScreen(this);
    this.lock.begin(ac);
    if (ac.state !== 'running') await ac.resume();
    this.out = new SoundOut(ac);
    this.out.output.gain.value = 0;
    await this.lock.attach(this.out);

    await this.indexReady;
    await this.patternsReady;
    await this.instrumentsReady;
    this.clock = new Clock(this.drift.tempo());
    this.scheduler = new Scheduler(ac, this.clock, this.logger);
    this.loudness = await Loudness.create(ac);
    this.applyLoudness();
    await Reverb.load(ac); // the reverb's worklet (the engine makes it; native nodes without)
    this.audio = new AudioEngine(ac, this.samples, this.instruments, this.out, this.loudness);
    if (this.lite) { this.audio.maxVoices = 40; this.audio.maxNodes = 1200; }
    this.fx = new FxRack(this.audio, this.clock, this.settings);
    this.fx.setXY(this.xy.values());
    this.fxBar.attach(this.fx);
    this.coder = new LiveCoder({ scheduler: this.scheduler, audio: this.audio, emitter: this.emitter, logger: this.logger });
    this.coder.attach(new LanguageApi({
      coder: this.coder, audio: this.audio, harmony: this.harmony, clock: this.clock, fx: this.fx, rng: this.rng,
      instruments: this.instruments, arc: this.arc,
      onSetup: (cfg) => this.applySetup(cfg),
      // the genre playing, the set's energy and the tempo: how the grids are played (Groove)
      feel: () => (this.composer ? { genre: this.composer.genre, energy: this.composer.energy, bpm: this.clock.bpm } : null),
    }));
    this.composer = new Composer({
      bank: this.bank, coder: this.coder, audio: this.audio, samples: this.samples, harmony: this.harmony,
      drift: this.drift, arc: this.arc, fx: this.fx, instruments: this.instruments,
      settings: this.settings, clock: this.clock, scheduler: this.scheduler, rng: this.rng,
      emitter: this.emitter, logger: this.logger, fast: this.fast,
    });
    // only grids are heard: each pattern comes in as another arrangement of its phrases
    // (GridMaker, in Layers.enter), and the grids keep changing every bar (gridTick), in every view
    this.composer.onBarHook = (bar) => this.gridTick(bar);
    this.automation = new Automation({
      audio: this.audio, fx: this.fx, arc: this.arc, settings: this.settings, clock: this.clock, rng: this.rng,
      layers: () => [...this.composer.layers.values()], emitter: this.emitter, fast: this.fast,
    });
    this.spectrum = new Spectrum(this.audio.fft);
    if (this.settings.get('eq')) this.audio.eq.set(this.settings.get('eq'));
    this.eqCurve = new EqCurve(this.audio.eq, (values) => this.settings.set('eq', values));

    // light mode (phones): no samples ahead of time, each layer loads its own as it comes in
    // (a few hundred KB instead of a hundred files on mobile data)
    this.composer.lite = this.lite;
    this.composer.preloadFor(this.drift.weights());
    const t0 = performance.now();
    // (at most 4 s: a sample that comes later plays from its first hit after it arrives)
    while (this.samples.pendingCount > 0 && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 100));

    this.scheduler.addHook((from, to) => this.coder.pump(from, to));
    // how the sound holds up (underruns, the scheduler's ticks, the nodes alive, the heap):
    // radio.audioReport() in the console
    this.monitor = new AudioMonitor({ ac, scheduler: this.scheduler, audio: this.audio });
    this.monitor.start();
    // and when it breaks up, quality goes before continuity (AudioGovernor)
    this.governor = new AudioGovernor({ audio: this.audio, monitor: this.monitor, logger: this.logger,
      lite: () => this.lite, goLite: (why) => this.goLite(why) });
    this.scheduler.start();
    this.composer.start();
    this.out.volume(this.settings.get('volume'));
    this.state = 'playing';
    // the lock screen's genre · key · BPM (a timer: it goes on with the screen off)
    this.lock.update();
    setInterval(() => this.lock.update(), 4000);
    this.watchLoad();
    this.logger.add('dica: arrasta números no código · clica num cartão para editar · ≈ abre o som da camada', 'event');
  }

  // ───── measuring and recording (the console, or ?sim / ?rec; see tools/) ─────

  // Writes a file through the local server (serve.py: PUT /__render/<name>, into its
  // renders folder). Returns whether it was written.
  async saveRender(name, body) {
    try { return (await fetch('/__render/' + encodeURIComponent(name), { method: 'PUT', body })).ok; } catch (e) { return false; }
  }

  // radio.simulate(60): 60 minutes without sound, as fast as possible; the report goes to the
  // console and to <name>.md / .json. The radio can't be heard afterwards (reload the page).
  async simulate(minutes = 60, name = 'simulacao') {
    if (this.state !== 'playing') throw new Error('sintoniza primeiro (▶)');
    this.logger.add(`simulação: ${minutes} min sem som…`, 'event');
    let shown = 0;
    const r = await new Simulator(this).run(minutes, (f) => { if (f - shown >= 0.1) { shown = f; console.log(`simulação ${Math.round(f * 100)}%`); } });
    const text = Simulator.text(r);
    console.log(text);
    await this.saveRender(name + '.md', text);
    await this.saveRender(name + '.json', JSON.stringify(r, null, 1));
    await this.saveRender(name + '.svg', Simulator.svg(r));
    return r;
  }

  // radio.record(180): the next 180 seconds of the mix as a WAV (the volume can stay at 0).
  async record(seconds = 180, name = 'gravacao') {
    if (this.state !== 'playing') throw new Error('sintoniza primeiro (▶)');
    this.logger.add(`a gravar ${seconds} s…`, 'event');
    const wav = await Recorder.record(this, seconds);
    const ok = await this.saveRender(name + '.wav', wav);
    this.logger.add(ok ? `gravado: ${name}.wav` : 'não consegui gravar (o servidor local serve.py?)', ok ? 'event' : 'err');
    return ok;
  }

  // radio.audioReport(60): the next 60 s measured (AudioMonitor), to the console and to
  // <name>.json; with no seconds, what was measured since the last report.
  async audioReport(seconds = 0, name = null) {
    if (this.state !== 'playing') throw new Error('sintoniza primeiro (▶)');
    if (seconds) {
      this.monitor.reset();
      await new Promise((r) => setTimeout(r, seconds * 1000));
    }
    const r = this.monitor.report();
    r.perSecond = this.monitor.seconds.slice();
    console.log(r);
    if (name) await this.saveRender(name + '.json', JSON.stringify(r, null, 1));
    return r;
  }

  // radio.benchAudio(30): the notes of the next 30 s, played again offline (AudioBench):
  // the audio thread's time per block, once as played and once three times as dense.
  async benchAudio(seconds = 30, trace = null) {
    if (this.state !== 'playing') throw new Error('sintoniza primeiro (▶)');
    trace = trace || await AudioBench.capture(this, seconds);
    const one = await AudioBench.render(this, trace);
    const three = await AudioBench.render(this, trace, { copies: 3 });
    return { trace, one, three };
  }

  // Every device: iPhones play Web Audio through the ringer, so the silent switch mutes it;
  // marking the page as playback (audioSession, Safari 16.4+) moves it to the media channel
  // (and on phones the mix leaves through an <audio> element anyway: LockScreen). A context
  // the system stopped (a call, the tab hidden) starts again at the next touch or when the
  // page is back, unless the listener paused it (isPaused).
  static unlockAudio(ac, isPaused) {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not there */ }
    const wake = () => { if (ac.state !== 'running' && ac.state !== 'closed' && !isPaused()) ac.resume().catch(() => {}); };
    for (const ev of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(ev, wake, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
    ac.addEventListener ? ac.addEventListener('statechange', () => { if (ac.state === 'interrupted') setTimeout(wake, 500); }) : null;
  }

  // A computer that slows down while playing (battery saver, other programs) crackles: then
  // the radio goes light by itself, as on a phone. Signs: the scheduler's timer arriving late
  // again and again, or the battery low and not charging (Windows turns its saver on at 20%).
  watchLoad() {
    if (this.lite) return;
    let strikes = 0;
    const check = setInterval(() => {
      const slow = this.scheduler.slow;
      this.scheduler.slow = 0;
      strikes = slow >= 4 ? strikes + 1 : 0;
      if (strikes >= 2) { clearInterval(check); this.goLite('o computador está a abrandar'); }
    }, 3000);
    if (navigator.getBattery) navigator.getBattery().then((b) => {
      const low = () => { if (!b.charging && b.level <= 0.2) this.goLite('bateria fraca'); };
      low();
      b.addEventListener('levelchange', low);
      b.addEventListener('chargingchange', low);
    }).catch(() => {});
  }

  // light mode from now on: half the frames, thinner synths, fewer voices at once
  goLite(why) {
    if (this.lite) return;
    this.lite = true;
    this.p.frameRate(30);
    SynthVoice.maxUnison = 3;
    SynthVoice.oversample = false;
    this.audio.maxVoices = 40;
    this.audio.maxNodes = 1200;
    this.composer.lite = true;
    this.logger.add(`modo leve (${why}): menos vozes, para não estalar`, 'event');
  }

  // The one AudioContext, made on first use (in the ▶ click, or when a sample is dropped).
  audioContext() {
    if (!this.ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      // 'playback': a 20 ms output buffer instead of 10 (Chrome on Windows gives 'balanced'
      // the smallest, and every hiccup of the audio thread longer than what is left of 10 ms
      // was a click: ~28 a minute, measured). It costs 8 ms more latency (40 -> 48 ms); the
      // scheduler works 120 ms ahead and the screen follows outputLatency, so nothing shows it.
      // (?latencia=balanced|interactive|0.03 in the address: another, to compare)
      const asked = new URLSearchParams(location.search).get('latencia');
      const hint = asked ? (isNaN(+asked) ? asked : +asked) : 'playback';
      try { this.ac = new AC({ latencyHint: hint }); } catch (e) { this.ac = new AC(); }
      App.unlockAudio(this.ac, () => this.paused);
    }
    return this.ac;
  }

  // ───── persistence and your own sounds ─────

  snapshot() {
    return {
      version: 3,
      settings: this.settings.values,
      instruments: this.instruments.serialize(),
      userPatterns: this.bank.userPatterns(),
    };
  }

  save() { this.store.save(this.snapshot()); }

  // Play / pause (▶ ❚❚ beside the name, or the space bar): the AudioContext stops, and with
  // it the clock and the scheduler (they run on its time); play goes on from where it was.
  async togglePause() {
    if (this.state !== 'playing' || !this.ac) return;
    if (this.paused) {
      this.paused = false;
      await this.ac.resume();
      this.logger.add('▶ play', 'event');
    } else {
      this.paused = true;
      await this.ac.suspend();
      this.logger.add('❚❚ pausa', 'event');
    }
    if (this.lock) this.lock.paused(this.paused);
  }

  exportState() { this.store.download('radioradioradio.json', this.snapshot()); }

  async importState(file) {
    try {
      const data = await this.store.readJson(file);
      if (!data || ![2, 3].includes(data.version)) throw new Error('não é um ficheiro da radioradioradio');
      const current = this.snapshot();
      this.store.save({
        version: 3,
        settings: Object.assign({}, current.settings, Settings.migrate(data.settings)),
        instruments: Object.assign({}, current.instruments, data.instruments),
        userPatterns: current.userPatterns.concat(data.userPatterns || []),
      });
      setTimeout(() => location.reload(), 600);
    } catch (e) {
      alert('Não consegui importar: ' + e.message);
    }
  }

  // One of your patterns as a .rad file (the bank's own format).
  exportPattern(pat) { this.store.downloadText(`${pat.id}.rad`, PatternLoader.format(pat)); }

  // .rad files become your patterns (user_<name>), saved and picked by the composer.
  async importPatterns(files) {
    for (const file of files) {
      try {
        const p = PatternLoader.parse(await file.text(), file.name);
        const id = p.id.startsWith('user_') ? p.id : 'user_' + p.id;
        this.bank.upsert(Object.assign(p, { id, user: true, edited: true }));
        this.logger.add(`padrão importado: ${id}`, 'event');
      } catch (e) {
        alert('Não consegui importar ' + file.name + ': ' + e.message);
      }
    }
    this.save();
    this.savePanel.render();
  }

  async clearState() {
    this.store.clear();
    try { await this.store.clearSamples(); } catch (e) { /* no stored sounds */ }
    location.reload();
  }

  async addLocalSample(p, name, bytes) {
    const buffer = await this.audioContext().decodeAudioData(bytes.slice(0));
    return this.samples.addLocal(name, buffer);
  }

  async restoreLocalSamples(p) {
    try {
      for (const { name, bytes } of await this.store.allSamples()) await this.addLocalSample(p, name, bytes);
      this.samplePanel.refreshFolders();
      this.savePanel.render();
    } catch (e) { /* storage unavailable: nothing to restore */ }
  }

  listenForDrops(p) {
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      const files = [...e.dataTransfer.files].filter((f) => /^audio\//.test(f.type) || /\.(wav|mp3|ogg|flac|aif+)$/i.test(f.name));
      for (const file of files) {
        try {
          const bytes = await file.arrayBuffer();
          const n = await this.addLocalSample(p, file.name, bytes);
          this.store.putSample(file.name, bytes).catch(() => this.logger.add('não consegui guardar ' + file.name + ' (só fica nesta sessão)', 'err'));
          this.logger.add(`novo som: s('my', { n: ${n} })  ← ${file.name}`, 'event');
        } catch (err) {
          this.logger.add(`não consegui ler ${file.name}`, 'err');
        }
      }
      if (files.length) {
        this.drawer.show('samples');
        this.samplePanel.selectFolder('my');
        this.savePanel.render();
      }
    });
  }

  async removeLocalSample(file) {
    this.samples.removeLocal(file);
    try { await this.store.deleteSample(file); } catch (e) { /* not stored */ }
    this.samplePanel.refreshFolders();
    this.savePanel.render();
  }

  // An instrument changed (Instrumentos panel or an inst() line): every layer that plays it
  // shows the new definition in its code.
  syncInstrument(name) {
    const spec = this.instruments.get(name);
    if (!this.composer || !spec) return;
    for (const layer of this.composer.layers.values()) {
      const code = CodeTools.updateInstrument(layer.code, name, spec);
      if (code === layer.code) continue;
      layer.code = code;
      // (coded: only inst lines changed; nothing else to bring back into the code)
      this.emitter.emit('layer:change', { layer, desc: null, instant: true, quiet: true, coded: true });
    }
  }

  // ───── panel helpers ─────

  openLayerPanel(layerId) {
    this.drawer.show('layer');
    this.layerPanel.show(layerId);
  }

  openInstrument(name) {
    this.drawer.show('instruments');
    this.instrumentPanel.select_(name);
  }

  // ───── the GRELHA view's edits ─────

  // Writes the selected cell's typed text into the grid() in the layer's code (as any edit:
  // the layer is locked, heard from the grid's next turn; the card, the full code and the
  // sequencer show it). false if the text has an error (it stays, with the error shown).
  commitGridCell() {
    const gv = this.gridView, s = gv.sel;
    if (!s || s.draft == null) return true;
    const layer = this.composer.deck.find(s.layerId);
    if (!layer) { gv.sel = null; return true; }
    const before = GridView.cellText(layer, s.name, s.x, s.y);
    const code = CodeTools.setGridCell(layer.code, s.name, s.x, s.y, s.draft);
    if (code === layer.code) { s.draft = null; return true; }
    const res = this.composer.deck.liveEdit(layer.id, code, { desc: `grelha ${s.name} (${s.x + 1},${s.y + 1}): ${before} → ${s.draft || '.'}`, final: true });
    if (!res.ok) { s.error = res.error; return false; }
    s.draft = null;
    s.error = null;
    return true;
  }

  // ───── the + square (cards, GRELHA and sequencer views): a new block of sounds ─────

  // A white square with a +; open, the six roles above it (+ not playing yet, ↻ playing: it
  // would be swapped). A role picked opens its sounds beside the list: the role's patterns,
  // the ones that suit the genre now first (scrolled with the wheel), each with [▶] to hear
  // it over what's playing (Layers.preview) and its name to add it. `top`: how high it reaches.
  drawPlus(p, x, y, top = 0) {
    const T = Theme, s = 22;
    this.plusRect = { x, y, w: s, h: s };
    p.noFill();
    p.stroke(T.bright);
    p.rect(x + 0.5, y + 0.5, s, s);
    p.line(x + s / 2 + 0.5, y + 6, x + s / 2 + 0.5, y + s - 5);
    p.line(x + 6, y + s / 2 + 0.5, x + s - 5, y + s / 2 + 0.5);
    p.noStroke();
    this.plusHits = [];
    this.plusMenu = null;
    if (!this.plusOpen) return;
    const deck = this.composer.deck, rowH = 22;
    p.textSize(Theme.size.small);
    const box = (bx, by, w, label, color, border = T.bright) => {
      p.fill(T.bg);
      p.stroke(border);
      p.rect(bx + 0.5, by + 0.5, w, rowH - 2);
      p.noStroke();
      p.fill(color);
      p.text(label, bx + 8, by + 14);
    };
    // the roles
    const roles = PatternBank.ROLES;
    const labels = roles.map((r) => `${deck.has(r) ? '↻' : '+'} ${PatternBank.roleLabel(r).toUpperCase()}`);
    const colW = Math.max(...labels.map((l) => p.textWidth(l))) + 16;
    roles.forEach((role, i) => {
      const by = y - 6 - (roles.length - i) * rowH;
      const on = role === this.plusRole;
      box(x, by, colW, labels[i], on ? T.bg : deck.has(role) ? T.dim : T.bright);
      if (on) { p.fill(T.bright); p.rect(x + 1, by + 1, colW - 1, rowH - 3); p.fill(T.bg); p.text(labels[i], x + 8, by + 14); }
      this.plusHits.push({ kind: 'role', role, x, y: by, w: colW, h: rowH });
    });
    if (!this.plusRole) return;
    // the chosen role's sounds, beside the list, from its foot up as high as there's room
    const w8 = this.drift.weights();
    const pats = this.composer.bank.byRole(this.plusRole).slice().sort((a, b) => this.composer.bank.fit(b, w8) - this.composer.bank.fit(a, w8));
    const sx = x + colW + 6, foot = y + s;
    const fits = Math.max(3, Math.floor((foot - top - 8) / rowH) - 1);
    const n = Math.min(fits, pats.length);
    this.plusScroll = MathUtil.clamp(this.plusScroll || 0, 0, Math.max(0, pats.length - n));
    const shown = pats.slice(this.plusScroll, this.plusScroll + n);
    const playing = deck.find && [...deck.map.values()].find((l) => l.role === this.plusRole);
    const listenW = p.textWidth('[▶]') + 10;
    const nameW = Math.max(...shown.map((q) => p.textWidth(q.id)), p.textWidth('↑ mais 00')) + 16;
    const headY = foot - (n + 1) * rowH;
    const more = pats.length > n ? ` · ${this.plusScroll + 1}–${this.plusScroll + n} ↕` : '';
    const head = `${PatternBank.roleLabel(this.plusRole).toUpperCase()} · ${pats.length} sons${more}${playing ? ' · troca o que toca' : ''}`;
    box(sx, headY, Math.max(listenW + nameW, p.textWidth(head) + 16), head, T.dim, T.faint);
    this.plusMenu = { x: sx, y: headY, w: Math.max(listenW + nameW, p.textWidth(head) + 16), h: (n + 1) * rowH, total: pats.length, n };
    const hearing = deck.previewing && deck.previewing.patternId;
    shown.forEach((q, i) => {
      const by = headY + (i + 1) * rowH;
      const fit = this.composer.bank.fit(q, w8);
      const now = q.id === hearing;
      box(sx, by, listenW - 2, now ? '[■]' : '[▶]', now ? T.bright : T.dim, now ? T.bright : T.faint);
      this.plusHits.push({ kind: 'listen', pattern: q, x: sx, y: by, w: listenW, h: rowH });
      const cur = playing && playing.patternId === q.id;
      box(sx + listenW, by, nameW, q.id + (cur ? ' ·' : ''), fit > 0.3 ? T.bright : T.dim, T.faint);
      this.plusHits.push({ kind: 'add', pattern: q, x: sx + listenW, y: by, w: nameW, h: rowH });
    });
  }

  // The wheel over the open list of sounds scrolls it (true when it took the wheel).
  plusWheel(mx, my, delta) {
    const m = this.plusMenu;
    if (!this.plusOpen || !m || mx < m.x || mx > m.x + m.w || my < m.y - 20 || my > m.y + m.h) return false;
    this.plusScroll = (this.plusScroll || 0) + (delta > 0 ? 1 : -1) * Math.max(1, Math.round(Math.abs(delta) / 40));
    return true;
  }

  // A press on the + square or its menus (true when it took the press). A role opens its
  // sounds; [▶] plays one (again: stops it); a name adds it. A press elsewhere closes it all.
  plusPress(mx, my) {
    const r = this.plusRect;
    const deck = this.composer.deck;
    if (r && mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
      this.plusOpen = !this.plusOpen;
      if (!this.plusOpen) { this.plusRole = null; deck.stopPreview(); }
      return true;
    }
    if (!this.plusOpen) return false;
    const h = (this.plusHits || []).find((b) => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h);
    if (h && h.kind === 'role') {
      this.plusRole = this.plusRole === h.role ? null : h.role;
      this.plusScroll = 0;
      return true;
    }
    if (h && h.kind === 'listen') {
      if (deck.previewing && deck.previewing.patternId === h.pattern.id) deck.stopPreview();
      else if (deck.preview(h.pattern)) this.logger.add(`a ouvir ${PatternBank.roleLabel(h.pattern.role)}: ${h.pattern.id}`);
      return true;
    }
    this.plusOpen = false;
    this.plusRole = null;
    deck.stopPreview();
    if (h && h.kind === 'add') { this.addLayer(h.pattern.role, h.pattern); return true; }
    return false;
  }

  // A new layer by the listener: the pattern picked in the + menu, or one the composer picks
  // from the genre's. A role already playing has its pattern swapped.
  addLayer(role, pat = null) {
    pat = pat || this.composer.pickPattern(role);
    if (!pat) { this.logger.add(`não há padrões de ${PatternBank.roleLabel(role)} para este género`); return; }
    const deck = this.composer.deck, at = this.composer.bar + 1;
    const old = [...deck.map.values()].find((l) => l.role === role);
    const layer = old ? deck.replace(old, pat, at) : deck.enter(role, pat, at);
    if (layer) layer.keep = true; // the composer won't drop or swap it (its grid still changes)
    if (layer) this.logger.add(`compasso ${at}: ${old ? '↻' : '+'} ${PatternBank.roleLabel(role)} (por ti): ${pat.id}`);
  }

  // The size of a box's grid, to the next one (2×2 … 8×8): cut, or grown with rests (heard
  // from its next turn).
  cycleGridSize(id) {
    const layer = this.composer.deck.find(id);
    const own = layer && Object.entries(layer.grids || {}).find(([, g]) => g.opts.tipo === 'instrumento');
    if (!own) return;
    const [nw, nh] = GridView.nextSize(own[1].w, own[1].h);
    this.setLayerCode(layer, CodeTools.resizeGrid(layer.code, own[0], nw, nh), `grelha ${nw}×${nh}`);
  }

  // A layer's code changed by the radio itself (not the listener: it stays unlocked).
  setLayerCode(layer, code, desc) {
    const probe = this.coder.probe(code, 2);
    if (!probe.ok) return false;
    if (!this.coder.load(layer, code).ok) return false;
    this.emitter.emit('layer:change', { layer, desc });
    this.logger.add(`compasso ${this.composer.bar}: ${PatternBank.roleLabel(layer.role)}: ${desc}`);
    return true;
  }

  // Once a bar (Composer.onBarHook, whatever view is open) the grids keep changing (locked
  // layers and BLOQUEAR are left alone; a layer whose code isn't a grid is left as it is). The
  // music must breathe: a groove has to settle before it changes, so
  //   - each layer has its own pace (GRID_PACE: bars between its changes, by section; dub and
  //     space twice as long, idm a bit shorter; more "variação", shorter), counted from when it
  //     came in (it plays as composed first);
  //   - only one layer changes in a bar, never in a bar where a layer comes in or goes out,
  //     and in calm sections only on even bars; the layer most overdue goes first;
  //   - a change goes where the section goes (GRID_DIR): a build-up grows (a sound comes in, a
  //     roll, an accent), a release shrinks, tension moves things around (two cells swap), a
  //     peak holds (a note now and then); never past ×1.6 or under ×0.5 of the grid as it came in;
  //   - now and then (32 bars on) a new piece: the grid composed again from its phrases
  //     (GridComposer), in the box the set asks for now (newPiece): the same box comes in
  //     a part a bar, the cursors carrying on where they are; another one (it grows, shrinks,
  //     goes odd in tension) whole, on the first bar of a phrase of 4. At the peak a grid in
  //     an odd meter lines up again (8, 16) at once;
  //   - a grid stuck in a silent loop is unstuck at once (that is not a change, it's a repair).
  // Every change is tried first (GridGen.safe): every sound keeps playing, as many rows are
  // reached, and the cursors aren't trapped where they are now.
  static GRID_PACE = {
    sparse: [12, 24], drift: [8, 16], suspense: [8, 16], release: [8, 16], collapse: [8, 16],
    build: [4, 8], tension: [4, 8], surge: [4, 8], dread: [6, 12], peak: [8, 16],
  };
  static GRID_DIR = {
    build: { grow: 6, note: 2, shift: 1 }, surge: { grow: 6, shift: 2, note: 1 },
    tension: { shift: 4, grow: 3, note: 3 }, peak: { note: 3, shift: 1 },
    dread: { shift: 3, shrink: 3, note: 4 }, release: { shrink: 6, note: 3 }, collapse: { shrink: 7, note: 2 },
    sparse: { note: 5, shrink: 3, grow: 1 }, suspense: { note: 4, grow: 2, shrink: 2 }, drift: { note: 5, grow: 2, shrink: 2, shift: 1 },
  };
  static GENRE_PACE = { dub: 2, space: 1.6, acid: 1, idm: 0.75 };
  static CALM_GRID = ['sparse', 'drift', 'suspense', 'release', 'collapse'];

  // Bars until this layer's next change.
  gridPace() {
    const [lo, hi] = App.GRID_PACE[this.arc.section] || [8, 16];
    const genre = App.GENRE_PACE[this.composer.genre] || 1;
    const v = this.composer.variation();
    const energy = 1.25 - 0.5 * (this.composer.energy || 0.5); // the set's energy: more of it, quicker
    return Math.max(2, Math.round(this.rng.int(lo, hi) * genre * (1.3 - 0.6 * v) * energy));
  }

  // A layer's grid as gridTick works on it, or null (locked, edited, not an instrument grid).
  gridOf(layer) {
    if (layer.locked || layer.editing) return null;
    const name = Object.keys(layer.grids || {})[0];
    const g = name && layer.grids[name];
    if (!g || g.opts.tipo !== 'instrumento') return null;
    const cells = CodeTools.gridCells(layer.code, name);
    if (!cells) return null;
    const rows = cells.map((r) => r.join(' '));
    // its phrases (the pattern's "// frases:"; a grid without them: its own cells, as they
    // came in) and each tonal sound's notes in them, as cell endings
    const source = layer.gridSource || (layer.gridSource = { cells: GridMaker.cellsOf(rows), passo: g.opts.passo });
    const live = layer.vars && layer.vars.get('grid:' + name);
    return { name, g, rows, letters: Object.keys(g.sounds), source, notes: GridMaker.notesOf(source.cells), cursors: live && live.cursors, seed: g.opts.semente };
  }

  gridTick(bar) {
    if (this.settings.get('freeze')) return;
    const gen = new GridGen(this.rng);
    const due = [];
    for (const layer of this.composer.layers.values()) {
      if (layer.additive) { this.additiveStep(layer, bar); continue; }
      const G = this.gridOf(layer);
      if (!G) continue;
      const now = gen.health(G.rows, G.letters, G.cursors, G.seed);
      if (layer.gridBase == null) layer.gridBase = now.density || 0.1;
      if (layer.gridNext == null) layer.gridNext = (layer.enteredBar || 0) + this.gridPace();
      // a repair, at once
      if (!now.ok) {
        const mu = gen.safe(G.rows, G.letters, () => gen.mutate(G.rows, G.letters, G.notes), G.cursors, G.seed);
        if (mu) this.applyGridChange(layer, G, mu, 'grelha encravada, solta', bar);
        continue;
      }
      // (an odd meter at the peak lines up on the next phrase of 4, whatever its pace)
      const S = layer.gridShape;
      const realign = S && S.odd && GridComposer.ALIGN.includes(this.arc.section) && bar % 4 === 0;
      if (layer.morph || realign || bar >= layer.gridNext) due.push({ layer, G, now, realign });
    }
    if (!due.length || this.composer.deck.marks.has(bar)) return;
    if (App.CALM_GRID.includes(this.arc.section) && bar % 2) return;
    // one layer this bar: a new piece coming in goes on; else the one waiting longest
    const pick = due.find((d) => d.layer.morph) || due.find((d) => d.realign) || due.sort((x, y) => x.layer.gridNext - y.layer.gridNext || this.rng.float(-1, 1))[0];
    const { layer, G, now } = pick;
    if (layer.morph) return this.morphRow(layer, G, gen, bar);
    layer.gridNext = bar + this.gridPace();
    // a new piece, now and then; at the peak a grid in an odd meter lines up again at once
    const since = bar - (layer.gridBar != null ? layer.gridBar : layer.enteredBar || 0);
    const S = layer.gridShape;
    const realign = !!(S && S.odd && GridComposer.ALIGN.includes(this.arc.section));
    if (realign || (since >= 32 && this.rng.chance(0.15 + 0.2 * this.composer.variation()))) {
      const piece = this.newPiece(layer, G, gen, bar, S, realign);
      if (piece) return piece;
    }
    // a change in the section's direction (within ×0.5…×1.6 of the grid as it came in)
    const weights = Object.assign({}, App.GRID_DIR[this.arc.section] || { note: 1, shift: 1 });
    if (now.density > layer.gridBase * 1.6) delete weights.grow;
    if (now.density < layer.gridBase * 0.5) delete weights.shrink;
    if (!Object.keys(G.notes).length) delete weights.note;
    const options = Object.entries(weights);
    if (!options.length) return;
    const dir = this.rng.weighted(options);
    const mu = gen.safe(G.rows, G.letters, () => gen.directed(G.rows, G.letters, G.notes, dir), G.cursors, G.seed);
    if (mu) this.applyGridChange(layer, G, mu, { grow: 'grelha cresce', shrink: 'grelha encolhe', shift: 'grelha desloca', note: 'grelha: nota' }[dir], bar);
  }

  // A line coming in note by note (Melody.additiveCells, Layers.enter): every 2 bars more of
  // each row's notes, until the whole phrase plays; then it changes as any grid does. A layer
  // the listener locked or is editing stops growing where it is.
  additiveStep(layer, bar) {
    const a = layer.additive;
    if (layer.locked || layer.editing) { layer.additive = null; return; }
    if (bar < a.next) return;
    a.step++;
    a.next = bar + 2;
    const done = a.step >= Melody.ADD_STEPS;
    const cells = done ? a.full : Melody.additiveCells(a.full, a.step);
    const ok = this.setLayerCode(layer, CodeTools.setGridCells(layer.code, a.name, cells), done ? 'a frase está inteira' : `a frase cresce, ${a.step} de ${Melody.ADD_STEPS}`);
    if (done || !ok) {
      layer.additive = null;
      layer.gridBase = null;
      layer.gridNext = bar + this.gridPace();
    }
  }

  // A new piece: the grid composed again from its phrases, its shape as the set is now
  // (GridComposer.shape: the section and the energy). Half the time it keeps its box and
  // comes in a part a bar (the cursors carry on); in another box (it grows, shrinks, goes odd
  // or lines up) it comes in whole, on the first bar of a phrase of 4, from its @.
  // -> true when it came in (or started to)
  newPiece(layer, G, gen, bar, S, realign) {
    const o = { role: layer.role, genre: this.drift.dominant(), energy: this.composer.energy, section: this.arc.section, fresh: true, semente: G.seed };
    const keep = S && !realign && this.rng.chance(0.5);
    if (keep) Object.assign(o, { W: S.W, H: S.H });
    else if (bar % 4) return false;
    const made = new GridComposer(this.rng).compose(G.source, o);
    if (!made || made.fails.some((f) => !GridMaker.SOFT.includes(f)) || !made.letters.every((l) => G.g.sounds[l])) return false;
    const rows = made.rows.map((r) => r.trim());
    if (!gen.health(rows, G.letters, null, G.seed).ok) return false;
    layer.gridBar = bar;
    // the motif's story in the log (Melody: inversão → rotação → o motivo volta)
    const story = made.transforms && made.transforms.length ? ` · motivo: ${made.transforms.map((t) => Melody.NAMES[t] || t).join(' → ')}` : '';
    const same = rows.length === G.g.h && rows.every((r) => r.split(/\s+/).length === G.g.w) && !!S;
    if (same) {
      layer.gridShape = made.shape;
      layer.morph = { rows, order: this.rng.shuffle([...rows.keys()]), done: 0, story };
      this.morphRow(layer, G, gen, bar);
      return true;
    }
    if (bar % 4) return false;
    const cells = rows.map((r) => r.split(/\s+/));
    const code = CodeTools.setGridCells(CodeTools.resizeGrid(layer.code, G.name, made.w, made.h), G.name, cells);
    layer.gridShape = made.shape;
    layer.gridBase = gen.health(rows, G.letters, null, G.seed).density || layer.gridBase;
    layer.gridNext = bar + this.gridPace();
    this.setLayerCode(layer, code, `grelha: música nova ${G.g.w}×${G.g.h} → ${made.w}×${made.h}${realign ? ' (alinha no pico)' : ''}${story}`);
    return true;
  }

  // The next part of a new piece (a row, or a few of a tall grid: 4 parts at most); when one
  // can't come in yet (the grid would get stuck) it waits for the others, and what is left
  // comes in at once at the end.
  morphRow(layer, G, gen, bar) {
    const m = layer.morph;
    if (!m.parts) {
      const per = Math.ceil(m.order.length / 4);
      m.parts = [];
      for (let i = 0; i < m.order.length; i += per) m.parts.push(m.order.slice(i, i + per));
    }
    const cells = G.rows.map((r) => r.split(/\s+/));
    let part = null;
    for (const p of m.parts) {
      const next = cells.map((r, i) => (p.includes(i) ? m.rows[i] : r.join(' ')));
      if (gen.health(next, G.letters, G.cursors, G.seed).ok) { part = p; break; }
    }
    const rows = part == null ? m.rows : G.rows.map((r, i) => (part.includes(i) ? m.rows[i] : r));
    m.parts = part == null ? [] : m.parts.filter((p) => p !== part);
    m.order = m.parts.flat();
    m.done++;
    const code = CodeTools.setGridCells(layer.code, G.name, rows.map((r) => r.split(/\s+/)));
    const total = m.done + m.parts.length;
    this.setLayerCode(layer, code, `grelha: música nova, parte ${m.done} de ${total}${m.done === 1 && m.story ? m.story : ''}`);
    if (!m.order.length) {
      layer.morph = null;
      layer.gridBase = gen.health(rows, G.letters, null, G.seed).density || layer.gridBase;
      layer.gridNext = bar + this.gridPace();
    }
  }

  // Writes a cell change into the layer's code and logs it, as the GRELHA view shows it
  // (E3 → G3).
  applyGridChange(layer, G, mu, desc, bar) {
    let code = CodeTools.setGridCell(layer.code, G.name, mu.x, mu.y, mu.to);
    if (mu.x2 != null) code = CodeTools.setGridCell(code, G.name, mu.x2, mu.y2, mu.to2);
    const show = (raw) => this.gridView.label(raw, { own: true, g: G.g }, bar);
    const what = show(mu.from) !== show(mu.to) ? `${show(mu.from)} → ${show(mu.to)}` : `${mu.from} → ${mu.to}`;
    const where = mu.x2 != null ? `(${mu.x + 1},${mu.y + 1}) ↔ (${mu.x2 + 1},${mu.y2 + 1})` : `(${mu.x + 1},${mu.y + 1}): ${what}`;
    this.setLayerCode(layer, code, `${desc} ${where}`);
  }

  // The instrument a grid cell plays: its first sound letter, or the grid's tonal sound for
  // a bare degree. null for a cell with no sound.
  gridSound(layer, name, cell) {
    const g = layer.grids && layer.grids[name];
    if (!g || !cell || !cell.hits || !cell.hits.length) return null;
    const h = cell.hits[0];
    const snd = g.sounds[h.letter || g.opts.tom];
    if (!snd) return null;
    return snd.som || this.instruments.replacing(`${snd.s}:${snd.n || 0}`) || null; // a sample: its sound in code
  }

  // A card clicked: the INSTRUMENTOS panel opens at the sound of that line of its code.
  openSoundOf(layer, line) {
    const name = layer && this.soundIn(layer, line);
    if (name) this.openInstrument(name);
  }

  // The sound a line of a layer's code plays (an inst line, a grid sound { som: 'x' / P.x }, a
  // sample with a sound rebuilt in code: { s: 'folder' / P.kit, n }), or else the layer's
  // first sound. null if it plays none the panel has.
  soundIn(layer, line = '') {
    const lib = this.instruments;
    const params = CodeTools.paramsOf(layer.code);
    const coded = (folder, n) => {
      if (!folder) return null;
      const k = MathUtil.mod(Math.floor(n) || 0, Math.max(1, this.samples.count(folder)));
      const exact = lib.replacing(`${folder}:${k}`);
      if (exact) return exact;
      const any = this.codedSounds(layer).find((s) => s.key.startsWith(folder + ':'));
      return any ? any.name : null;
    };
    let m = /^inst\('(\w+)'/.exec(line);
    if (m && lib.has(m[1])) return m[1];
    m = /\bsom:\s*(?:'(\w+)'|P\.(\w+))/.exec(line);
    if (m && lib.has(m[1] || params[m[2]])) return m[1] || params[m[2]];
    m = /\bs:\s*(?:'(\w+)'|P\.(\w+))\s*(?:,\s*n:\s*(\d+))?/.exec(line);
    if (m) { const name = coded(m[1] || params[m[2]], m[3] ? +m[3] : 0); if (name) return name; }
    m = /^params\(/.test(line) ? Object.values(params).find((v) => lib.has(v)) : null;
    if (m) return m;
    const synths = CodeTools.synthsUsed(layer.code, lib.names()).filter((n) => lib.has(n));
    const drums = this.codedSounds(layer).map((s) => s.name);
    const first = layer.role === 'drums' || layer.role === 'perc' ? drums.concat(synths) : synths.concat(drums);
    return first[0] || null;
  }

  openSamples(folder) {
    this.drawer.show('samples');
    this.samplePanel.selectFolder(folder);
  }

  // Puts code into the open editor, or copies it to the clipboard.
  insertCode(text, statusEl) {
    if (!text) return;
    if (this.editor.isOpen) {
      this.editor.insert(text);
      statusEl.html('Inserido no editor. Clica fora do editor para correr.');
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => statusEl.html('Copiado. Clica num cartão para o editar e cola (Ctrl+V).'),
      () => statusEl.html('Não consegui copiar; seleciona o código acima.'));
  }


  // ───── views: grid → cards → full code → sequencer → grid ─────

  static VIEWS = ['grid', 'cards', 'code', 'seq'];
  static VIEW_NAMES = { cards: 'CARTÕES', code: 'CÓDIGO COMPLETO', seq: 'SEQUENCIADOR', grid: 'MAESTRO' };

  nextView() {
    if (this.editor.isOpen) this.editor.commit();
    if (this.editor.isOpen) return; // its code has an error: stay until it's fixed or closed
    if (this.fullEditor) this.fullEditor.close(); // the full-code editor belongs to its view
    const V = App.VIEWS;
    this.view = V[(V.indexOf(this.view) + 1) % V.length];
  }

  inViewButton(mx, my) {
    const b = this.viewButton;
    return !!b && mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h;
  }

  // Two arrows, one over the other (→ over ←), in the stage's bottom-right corner, with the
  // current view's name beside it. The name also counts as the button.
  drawViewButton(p, x, y) {
    const T = Theme;
    const s = 26;
    p.textSize(Theme.size.small);
    const nameW = p.textWidth(App.VIEW_NAMES[this.view]) + 8;
    this.viewButton = { x: x - nameW, y, w: s + nameW, h: s };
    const hover = this.inViewButton(p.mouseX, p.mouseY);
    p.strokeWeight(1);
    p.stroke(hover ? T.bright : T.text);
    const arrow = (y0, dir) => {
      const a = x + 6, b = x + s - 6, tip = dir > 0 ? b : a;
      p.line(a, y0, b, y0);
      p.line(tip, y0, tip - dir * 4, y0 - 3);
      p.line(tip, y0, tip - dir * 4, y0 + 3);
    };
    arrow(y + 9.5, 1);
    arrow(y + 16.5, -1);
    p.noStroke();
    p.fill(hover ? T.bright : T.text);
    p.textAlign(p.RIGHT);
    p.text(App.VIEW_NAMES[this.view], x - 8, y + s / 2 + 4);
    p.textAlign(p.LEFT);
  }

  // The beat coming out of the speakers now (the audio clock minus the output's latency):
  // the GRELHA and the sequencer light the step that is heard, not the one being computed.
  heardBeat() {
    const ac = this.audio.ac;
    return this.clock.beatAt(ac.currentTime - (ac.outputLatency || ac.baseLatency || 0));
  }

  // The cycle lengths playing (in steps), for the HUD; worked out twice a second.
  stepsShown(now) {
    if (!this.stepsCache || now - this.stepsCache.at > 500) {
      const beat = this.clock.beatAt(this.audio.ac.currentTime);
      this.stepsCache = { at: now, list: SequencerView.cycles([...this.composer.layers.values()], beat) };
    }
    return this.stepsCache.list;
  }

  // The full code: the tempo and harmony (setup), then each layer with every sound it plays,
  // the drums rebuilt in code included, so pasting it back plays the same track.
  fullCodeText() {
    const h = this.harmony;
    const setup = `setup({ bpm: ${Math.round(this.clock.bpm)}, key: '${Theory.name(h.key)}', mode: '${h.mode}', progression: [${h.prog.map((d) => d + 1).join(', ')}], chordBars: ${h.barsPerChord} })`;
    return FullCodeView.text([...this.composer.layers.values()], {
      genre: Genres.label(this.drift.dominant()).toUpperCase(),
      section: Arc.label(this.arc.section).toUpperCase(),
      bpm: Math.round(this.clock.bpm),
      key: h.keyName(),
      setup,
      sounds: (layer) => this.codedSoundLines(layer),
    });
  }

  // inst(...) lines for the samples a layer plays that have a sound rebuilt in code (with
  // "substitui": it plays instead of the file). Lines the layer's code already has are left
  // out (syncCodedLines puts them in it).
  codedSoundLines(layer) {
    const lines = this.codedSounds(layer).map(({ name, key }) => CodeTools.instLine(name, this.instruments.get(name), { substitui: key }));
    return lines.filter((l) => !layer.code.includes(l.slice(0, l.indexOf(',') + 1)));
  }

  // The sounds rebuilt in code that a layer's samples play: [{ name, key: 'folder:n' }].
  codedSounds(layer) {
    this.soundLines = this.soundLines || new Map();
    const plain = CodeTools.withoutCoded(layer.code);
    const hit = this.soundLines.get(layer.id);
    // which samples it plays depends on the code; which have a sound, on the sounds there are
    // (an edit to a sound changes neither: no probing while a slider moves)
    const stamp = plain + '|' + this.instruments.names().length;
    if (hit && hit.stamp === stamp) return hit.sounds;
    const keys = new Set();
    for (let k = 0; k < 3; k++) {  // a few runs: some patterns pick their samples at random
      const probe = this.coder.probe(plain, 16);
      for (const [name, n] of probe.samples || []) keys.add(`${name}:${MathUtil.mod(Math.floor(n) || 0, Math.max(1, this.samples.count(name)))}`);
    }
    const sounds = [];
    for (const key of [...keys].sort()) {
      const name = this.instruments.replacing(key);
      if (name) sounds.push({ name, key });
    }
    this.soundLines.set(layer.id, { stamp, sounds });
    return sounds;
  }

  // A layer's code carries the drums it plays as rebuilt in code (their inst lines, with the
  // sample each replaces), so what plays is all in the card and the panel's edits show there
  // as they're made.
  syncCodedLines(layer) {
    if (!layer || !this.composer) return;
    const plain = CodeTools.withoutCoded(layer.code);
    const lines = this.codedSounds(layer).map(({ name, key }) => CodeTools.instLine(name, this.instruments.get(name), { substitui: key }));
    const code = lines.length ? lines.join('\n') + '\n' + plain : plain;
    if (code === layer.code) return;
    layer.code = code;
    this.emitter.emit('layer:change', { layer, desc: null, instant: true, quiet: true, coded: true });
  }

  copyFullCode() {
    navigator.clipboard.writeText(this.fullCodeText()).then(
      () => { this.fullCode.copiedAt = performance.now(); this.logger.add('código completo copiado'); },
      () => this.logger.add('não consegui copiar o código', 'err'));
  }

  // [COLAR]: a program copied from the full code goes back into the radio.
  // [EDITAR] in the full code: the whole program in an editor over the stage. Ctrl+Enter
  // runs it (as [COLAR]: every layer from its section, locked); Esc closes without change.
  openFullCodeEditor() {
    if (this.fullEditor || !this.composer) return;
    const p = this.p;
    const top = Hud.HEIGHT + 10;
    const box = p.createDiv().addClass('editor').parent(this.stage);
    box.position(12, top);
    box.size(p.width - 24, p.height - top - 104 - 8 - 34);
    const ta = p.createElement('textarea', '').parent(box);
    ta.elt.value = this.fullCodeText();
    ta.elt.spellcheck = false;
    const status = p.createDiv('código completo · Ctrl+Enter corre o programa (fica bloqueado) · Esc fecha sem mudar').addClass('editor-status').parent(box);
    const close = () => { box.remove(); this.fullEditor = null; };
    const run = () => {
      const ok = this.loadProgram(ta.elt.value);
      if (ok && !this.programErrors.length) { close(); return; }
      status.html('erro: ' + (this.programErrors[0] || 'não percebi o programa')).addClass('err');
    };
    ta.elt.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); }
    });
    this.fullEditor = { box, close };
    ta.elt.focus();
  }

  pasteFullCode() {
    if (!navigator.clipboard || !navigator.clipboard.readText) { this.logger.add('este browser não deixa ler a área de transferência', 'err'); return; }
    navigator.clipboard.readText().then((text) => this.loadProgram(text), () => this.logger.add('não consegui ler a área de transferência (o browser pediu autorização?)', 'err'));
  }

  // A whole program: setup() sets tempo and harmony; each section becomes that role's layer,
  // exactly as written (its inst lines included), locked; roles not in the program leave. The
  // radio is locked (BLOQUEAR) so it doesn't change the track.
  loadProgram(text) {
    this.programErrors = []; // (the full-code editor shows them)
    const logErr = this.logger.add.bind(this.logger);
    this.logger.add = (msg, kind) => { if (kind === 'err') this.programErrors.push(msg); return logErr(msg, kind); };
    try { return this.loadProgramText(text); } finally { this.logger.add = logErr; }
  }

  loadProgramText(text) {
    if (!this.composer) { this.logger.add('carrega em SINTONIZAR antes de colar', 'err'); return false; }
    const prog = FullCodeView.parse(text || '');
    if (!prog.sections.length) { this.logger.add('não encontrei secções "// ── PAPEL · nome" no texto colado', 'err'); return false; }
    if (prog.setup) {
      try { this.applySetup(new Function(`return (${prog.setup})`)()); } catch (e) { this.logger.add('setup inválido: ' + e.message, 'err'); }
    }
    const roleOf = {};
    for (const r of PatternBank.ROLES) roleOf[PatternBank.roleLabel(r).toUpperCase()] = r;
    const deck = this.composer.deck;
    const bar = this.composer.bar + 1;
    const roles = new Set();
    this.settings.set('freeze', true);
    for (const s of prog.sections) {
      const role = roleOf[s.label] || (PatternBank.ROLES.includes(s.label.toLowerCase()) ? s.label.toLowerCase() : null);
      if (!role) { this.logger.add(`papel desconhecido no texto colado: ${s.label}`, 'err'); continue; }
      roles.add(role);
      const layer = deck.get(role);
      if (layer) {
        const r = deck.liveEdit(layer.id, s.code, { desc: 'colado', final: true });
        if (!r.ok) this.logger.add(`${s.label}: ${r.error}`, 'err');
      } else {
        const id = 'user_' + s.id.replace(/^user_/, '');
        const fresh = deck.enter(role, { id, role, code: s.code, genres: {}, energy: [0, 1], user: true, edited: true }, bar, { asIs: true });
        if (fresh) fresh.locked = true;
      }
    }
    for (const layer of [...deck.values()]) if (!roles.has(layer.role)) deck.exit(layer, bar);
    this.settings.set('densityAuto', false);
    this.settings.set('density', Math.max(1, roles.size));
    this.fullCode.pastedAt = performance.now();
    this.logger.add(`programa colado: ${roles.size} camadas, bloqueado (BLOQUEAR)`, 'event');
    return true;
  }

  // setup({ bpm, key, mode, progression, chordBars }) from a program: tempo and key on
  // manual, the progression asked of the harmony (it starts on the next 4-bar boundary).
  applySetup(cfg) {
    const S = this.settings;
    if (cfg.bpm) { S.set('bpm', Math.round(+cfg.bpm)); S.set('bpmAuto', false); }
    if (cfg.key != null) {
      const pc = typeof cfg.key === 'number' ? cfg.key : Theory.NAMES.indexOf(String(cfg.key).toUpperCase());
      if (pc >= 0) S.set('key', pc);
    }
    if (cfg.mode) S.set('mode', cfg.mode);
    const change = {};
    if (Array.isArray(cfg.progression) && cfg.progression.length) change.prog = cfg.progression.map((d) => Math.max(0, Math.round(d) - 1));
    if (cfg.chordBars) change.bars = Math.max(1, Math.round(cfg.chordBars));
    if (Object.keys(change).length) this.harmony.request(change);
  }





  // Turns one genre on or off. The last one left on can't be turned off.
  toggleGenre(g) {
    const on = new Set(this.drift.allowed);
    if (on.has(g)) {
      if (on.size === 1) { this.logger.add('tem de ficar pelo menos um género ligado'); return; }
      on.delete(g);
    } else {
      on.add(g);
    }
    const list = Genres.LIST.filter((x) => on.has(x));
    this.settings.set('genres', list.length === Genres.LIST.length ? null : list);
  }







  // ───── drawing ─────

  draw(p) {
    const T = Theme;
    p.background(T.bg);
    this.setEntry(p, this.state !== 'playing');
    if (this.state !== 'playing') return this.drawIdle(p);

    const now = performance.now();
    // dt may be large when the browser throttles frames; typing then catches up.
    this.grid.update(Math.min(1, p.deltaTime / 1000), this.audio.ac.currentTime, now);
    this.grid.padLine = this.automation.padComment();
    this.panel.sync(this.clock.bpm, this.composer.layers.size, this.composer.target(),
      [...this.composer.layers.values()].filter((l) => l.muted).length, this.composer.basePace(), this.composer.variation());
    this.paramsBar.sync();
    if (this.drawer.isOpen && this.drawer.current === 'layer') this.layerPanel.tick();
    if (this.phone) return this.phoneView.draw(p, this, now);

    const bottomH = 104;
    const top = Hud.HEIGHT + 10;
    const stageH = p.height - top - bottomH - 8;
    const layers = [...this.composer.layers.values()];
    if (this.view === 'cards') {
      // (above the strip with the view button and +, so the last card scrolls fully into sight)
      this.grid.draw(p, 12, top, p.width - 24, stageH - 34, now);
    } else {
      const m = this.grid.metrics(p, p.width - 24);
      if (this.view === 'code') {
        const flashes = layers.map((l) => (this.grid.cards.get(l.id) || {}).flashAt || 0);
        this.fullCode.draw(p, 12, top, p.width - 24, stageH - 34, m, this.fullCodeText(), flashes, now);
      } else if (this.view === 'grid') {
        this.gridView.draw(p, 12, top, p.width - 24, stageH - 34, m, layers, this.heardBeat(), now,
          { bpm: this.clock.bpm, bar: this.composer.bar, freeze: this.settings.get('freeze'), flashAt: (id) => (this.grid.cards.get(id) || {}).flashAt });
      } else {
        this.seq.draw(p, 12, top, p.width - 24, stageH - 34, m, layers, this.heardBeat(), now, (role) => this.composer.deck.volume(role));
      }
    }
    // a strip at the foot of the stage for the view button (cards taller than the stage end under it)
    p.noStroke();
    p.fill(Theme.bg);
    p.rect(0, top + stageH - 32, p.width, 40);
    this.drawViewButton(p, p.width - 12 - 26, top + stageH - 26);
    if (this.view === 'cards' || this.view === 'grid' || this.view === 'seq') this.drawPlus(p, 12, top + stageH - 28, top);
    else this.plusRect = null;
    if (this.editor.isOpen && this.view === 'cards') {
      const card = this.grid.cards.get(this.editor.layer.id);
      this.editor.follow(card && card.rect, { x: 12, w: p.width - 24 });
    }
    this.hud.draw(p, p.width, {
      weights: this.drift.weights(),
      keyName: this.harmony.keyName(),
      chord: this.harmony.chordName(this.composer.bar),
      bpm: this.clock.bpm,
      steps: this.stepsShown(now),
      bar: this.composer.bar,
      energy: this.composer.energy,
      freeze: this.settings.get('freeze'),
      nextMove: Math.max(0, this.composer.nextMove - this.composer.bar),
      stats: `${this.audio.voices} VOICES · ${this.samples.loaded} SAMPLES${this.loudness && this.loudness.worklet ? ` · ${this.loudness.meter.lufs.toFixed(1)} LUFS` : ''}`,
      section: this.arc.section,
      steered: this.arc.held,
      genres: this.drift.allowed,
      hover: (this.hud.hit(p.mouseX, p.mouseY) || {}).type,
      paused: this.paused,
    });
    this.drawBottom(p, p.height - bottomH, bottomH);
    this.updateCursor(p);
  }

  drawBottom(p, by, h) {
    const T = Theme;
    p.noStroke();
    p.fill(T.panel);
    p.rect(0, by, p.width, h);
    p.fill(T.faint);
    p.rect(0, by, p.width, 1);
    const pad = h - 18;
    const xyX = p.width - 12 - pad;
    this.xy.draw(p, xyX, by + 9, pad, pad);
    // the output level, just left of the XY pad
    this.meter.draw(p, xyX - 14, by + 9, 5, pad, this.audio && this.audio.mixer ? this.audio.mixer.level() : null);
    const split = p.width < 720 ? xyX - 26 : p.width * 0.5;
    this.log.draw(p, 12, by, split - 24, h);
    if (p.width >= 720) {
      // the EQ curve, then the spectrum bars to its right
      const eqW = Math.min(200, Math.max(110, (xyX - split) * 0.32));
      this.eqCurve.draw(p, split, by + 9, eqW, h - 18);
      this.spectrum.draw(p, split + eqW + 14, by + 22, xyX - split - eqW - 42, h - 32);
    } else {
      this.eqCurve.rect = null;
    }
  }

  updateCursor(p) {
    if (this.drag) return p.cursor(this.drag.type === 'scrub' ? 'ns-resize' : 'crosshair');
    const mx = p.mouseX, my = p.mouseY;
    this.eqCurve.move(mx, my); // hover highlight
    if (this.eqCurve.hoverReset || this.hud.hit(mx, my) || this.inViewButton(mx, my)) p.cursor('pointer');
    else if (this.xy.contains(mx, my) || this.eqCurve.contains(mx, my)) p.cursor('crosshair');
    else if (this.view === 'code' && this.fullCode.contains(mx, my)) p.cursor(this.fullCode.hit(mx, my) ? 'pointer' : 'default');
    else if (this.view === 'seq' && this.seq.contains(mx, my)) p.cursor(this.seq.hit(mx, my) ? 'pointer' : 'default');
    else if (this.view === 'grid' && this.gridView.contains(mx, my)) p.cursor(this.gridView.hit(mx, my) || (this.gridView.cellAt(mx, my) || {}).cell ? 'pointer' : 'default');
    else if (this.view === 'cards' && this.grid.numberAt(mx, my)) p.cursor('ns-resize');
    else if (this.view === 'cards' && this.grid.hit(mx, my)) p.cursor('pointer');
    else p.cursor('default');
  }

  // Draws text with letter spacing (tracking, in em), centred on cx when align is 'center'.
  // Returns its width.
  static tracked(p, str, x, y, em, align = 'center') {
    const gap = p.textSize() * em;
    const width = [...str].reduce((s, c) => s + p.textWidth(c) + gap, -gap);
    let at = align === 'center' ? x - width / 2 : x;
    p.textAlign(p.LEFT);
    for (const c of str) { p.text(c, at, y); at += p.textWidth(c) + gap; }
    return width;
  }

  // body.entry: the entry screen (before ▶); on a phone styles.css hides the sliders and the
  // effect pads there, so the stage is resized when it comes and goes.
  setEntry(p, on) {
    if (document.body.classList.contains('entry') === on) return;
    document.body.classList.toggle('entry', on);
    this.resize(p);
  }

  drawIdle(p) {
    const T = Theme;
    const cx = p.width / 2, cy = p.height / 2;
    p.textFont(T.font);
    p.textSize(T.size.title + 3);
    p.fill(T.bright);
    App.tracked(p, App.NAME, cx, cy - 52, 0.2);
    p.textAlign(p.CENTER);
    p.textSize(T.size.small);
    p.fill(T.text);
    p.text('RÁDIO INFINITA ESCRITA EM CÓDIGO', cx, cy - 28);
    p.fill(T.dim);
    p.text(Genres.LIST.map((g) => Genres.label(g).toUpperCase()).join(' · '), cx, cy - 12);
    // the status line sits under the tune-in button (.start in styles.css: cy+14 to about cy+51)
    if (this.state === 'loading') {
      const s = this.samples;
      const blink = (performance.now() >> 9) % 2 ? '_' : ' ';
      p.fill(T.text);
      p.text((s && s.index ? `A CARREGAR SAMPLES ${s.loaded} / ${s.loaded + s.pendingCount}` : 'A LIGAR') + blink, cx, cy + 76);
    } else if (this.patternsLoaded[0] < this.patternsLoaded[1] || this.soundsLoaded[0] < this.soundsLoaded[1] || !this.soundsLoaded[1]) {
      p.fill(T.dim);
      p.text(`A CARREGAR PADRÕES ${this.patternsLoaded[0]} / ${this.patternsLoaded[1]} · SONS ${this.soundsLoaded[0]} / ${this.soundsLoaded[1]}`, cx, cy + 76);
    }
    if (this.phone) { // the simple version: say where the full one is
      p.fill(T.text);
      p.text(PhoneView.NOTE.join(' '), cx, p.height - 30);
    }
    p.textAlign(p.LEFT);
  }
};
