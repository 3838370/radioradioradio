// Simulator: runs the radio as fast as it can, without sound, for `minutes` of music, and
// measures how it moves: how often the layers change, how many change in the same bar, how
// they come in and go out (cut or faded), how long the sections last and where they jump.
//   const report = await new Simulator(app).run(60)   (app: a radio already tuned in)
// The radio playing is used as it is (the same composer, grids and seed), only its clock runs
// on its own and no note is played; it can't be heard again afterwards (reload the page).
// Timers that run in real time (the effect pads' release, the fx automation) don't follow the
// fast clock: the numbers about pads are not meaningful.
export class Simulator {
  static BUSY = ['tension', 'surge', 'peak'];
  static CALM = ['sparse', 'suspense', 'drift'];

  constructor(app) {
    this.app = app;
  }

  async run(minutes = 60, onProgress = null) {
    const { app } = this;
    const { scheduler, clock, composer, audio, emitter, logger } = app;
    scheduler.stop();
    if (app.automation && app.automation.timer) clearInterval(app.automation.timer);
    await audio.ac.suspend();
    audio.playSynth = () => null;
    audio.playSample = () => null;

    const bars = [];   // per bar: { bar, section, genre, layers, bpm, changes: [{ role, kind, desc }] }
    const events = []; // { bar, role, kind: grid | params | in | out, desc, seconds }
    const log = [];    // the radio's messages: { bar, msg }
    const bar = () => composer.bar;
    const add = (e) => events.push(Object.assign({ bar: bar() }, e));

    const deck = composer.deck;
    const enter = deck.enter.bind(deck), exit = deck.exit.bind(deck);
    deck.enter = (role, pattern, startBar, o) => {
      const layer = enter(role, pattern, startBar, o);
      const t = layer && layer.transIn;
      if (layer) add({ role, kind: 'in', desc: pattern.id, style: t.style, drop: !!t.drop, seconds: t.seconds, at: startBar });
      return layer;
    };
    deck.exit = (layer, startBar, plan) => {
      const r = exit(layer, startBar, plan);
      const t = layer.transOut;
      add({ role: layer.role, kind: 'out', desc: layer.patternId, style: t.style, seconds: t.seconds, at: startBar });
      return r;
    };
    emitter.on('layer:change', ({ layer, desc }) => {
      if (!desc) return;
      add({ role: layer.role, kind: /^(grelha|subida)/.test(desc) ? 'grid' : 'params', desc });
    });
    const logAdd = logger.add.bind(logger);
    logger.add = (msg, kind) => { log.push({ bar: bar(), msg }); return logAdd(msg, kind); };
    const hook = composer.onBarHook;
    composer.onBarHook = (b) => {
      if (hook) hook(b);
      bars.push({ bar: b, section: app.arc.section, genre: composer.genre, layers: deck.size, bpm: Math.round(clock.bpm) });
    };

    const t0 = clock.time, end = t0 + minutes * 60;
    while (clock.time < end) {
      scheduler.runTo(Math.min(end, clock.time + 8));
      if (onProgress) onProgress((clock.time - t0) / (end - t0));
      await new Promise((r) => setTimeout(r, 0));
    }
    return Simulator.report({ minutes, bars, events, log });
  }

  // The numbers, from what was recorded.
  static report({ minutes, bars, events, log }) {
    const n = bars.length;
    const layerBars = bars.reduce((s, b) => s + b.layers, 0) || 1;
    const count = (k) => events.filter((e) => e.kind === k).length;
    const per10 = (x) => Math.round((x / minutes) * 10 * 10) / 10;
    // what changed in each bar: a grid, a layer's params, a layer in or out (one per role)
    const byBar = new Map();
    for (const e of events) {
      const b = e.at != null ? e.at : e.bar;
      if (!byBar.has(b)) byBar.set(b, new Set());
      byBar.get(b).add(e.role);
    }
    const sizes = [...byBar.values()].map((s) => s.size);
    const multi = sizes.filter((x) => x >= 2).length;
    // cuts: in or out at once (not the first layers), apart from the composed drops; and how
    // the layers came in and went out (Transitions' styles)
    const moves = events.filter((e) => (e.kind === 'in' || e.kind === 'out') && e.at > 0);
    const cuts = moves.filter((e) => e.style === 'corte' && !e.drop);
    const styles = { in: {}, out: {} };
    for (const e of moves) styles[e.kind][e.style] = (styles[e.kind][e.style] || 0) + 1;
    // sections
    const sections = [];
    for (const b of bars) {
      const last = sections[sections.length - 1];
      if (last && last.name === b.section) last.bars++;
      else sections.push({ name: b.section, from: b.bar, bars: 1 });
    }
    const lens = sections.slice(1, -1).map((s) => s.bars).sort((a, b) => a - b);
    const jumps = [];
    for (let k = 1; k < sections.length; k++) {
      const a = sections[k - 1].name, b = sections[k].name;
      if (Simulator.BUSY.includes(a) && Simulator.CALM.includes(b)) jumps.push(`${a}→${b} (compasso ${sections[k].from})`);
    }
    const hist = {};
    for (const b of bars) hist[b.layers] = (hist[b.layers] || 0) + 1;
    for (const k of Object.keys(hist)) hist[k] = Math.round((hist[k] / n) * 100) + '%';
    // the longest a layer kept its grid as it was (bars), on average
    const gridGaps = [];
    const lastGrid = new Map();
    for (const e of events) {
      if (e.kind === 'in') lastGrid.set(e.role, e.at);
      if (e.kind !== 'grid') continue;
      if (lastGrid.has(e.role)) gridGaps.push(e.bar - lastGrid.get(e.role));
      lastGrid.set(e.role, e.bar);
    }
    const mean = (a) => (a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 10) / 10 : 0);
    const re = (r) => log.filter((l) => r.test(l.msg)).length;
    return {
      minutes, bars: n,
      grid: {
        changes: count('grid'),
        perLayerPer4Bars: Math.round((count('grid') / layerBars) * 4 * 100) / 100,
        barsBetween: mean(gridGaps),
        newPieces: re(/música nova(?!, linha [2-9])/),
      },
      layers: {
        in: count('in'), out: count('out'), params: count('params'),
        inOutPer10Min: per10(count('in') + count('out')),
        cuts: cuts.length,
        cutRoles: [...new Set(cuts.map((e) => e.role))],
        drops: moves.filter((e) => e.drop).length,
        styles,
        count: hist,
      },
      together: {
        barsWithChange: byBar.size,
        barsWithTwoOrMore: multi,
        shareTwoOrMore: Math.round((multi / Math.max(1, byBar.size)) * 100) + '%',
        most: Math.max(0, ...sizes),
      },
      sections: {
        count: sections.length,
        minBars: lens[0] || 0,
        medianBars: lens[lens.length >> 1] || 0,
        jumpsBusyToCalm: jumps,
        list: sections.map((s) => `${s.name} ${s.bars}`).join(' · '),
      },
      events: {
        dropouts: re(/cala-se/), breaks: re(/: break$/), fills: re(/: fill/), swaps: re(/→ .*\((variedade|género|renovar)/),
        genres: re(/género →/), harmony: re(/nova progressão|harmonia →/),
      },
    };
  }

  // The report as text (Portuguese, for the listener).
  static text(r) {
    const L = [];
    L.push(`# Simulação: ${r.minutes} min, ${r.bars} compassos`);
    L.push('');
    L.push('## Grelhas');
    L.push(`- mudanças: ${r.grid.changes} (${r.grid.perLayerPer4Bars} por camada a cada 4 compassos; em média ${r.grid.barsBetween} compassos entre mudanças da mesma camada)`);
    L.push(`- músicas novas (grelha recomposta): ${r.grid.newPieces}`);
    L.push('## Camadas');
    L.push(`- entradas ${r.layers.in}, saídas ${r.layers.out} (${r.layers.inOutPer10Min} por 10 min); versões e timbres: ${r.layers.params}`);
    L.push(`- cortes secos: ${r.layers.cuts}${r.layers.cutRoles.length ? ' (' + r.layers.cutRoles.join(', ') + ')' : ''}; drops depois de um break ou fill: ${r.layers.drops}`);
    const st = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ') || 'nenhuma';
    L.push(`- como entram: ${st(r.layers.styles.in)}`);
    L.push(`- como saem: ${st(r.layers.styles.out)}`);
    L.push(`- quantas camadas a tocar: ${Object.entries(r.layers.count).map(([k, v]) => `${k}: ${v}`).join(' · ')}`);
    L.push('## Ao mesmo tempo');
    L.push(`- compassos com alguma mudança: ${r.together.barsWithChange}; com 2 ou mais camadas a mudar: ${r.together.barsWithTwoOrMore} (${r.together.shareTwoOrMore}); no máximo ${r.together.most} no mesmo compasso`);
    L.push('## Secções');
    L.push(`- ${r.sections.count} secções; a mais curta ${r.sections.minBars} compassos, a mediana ${r.sections.medianBars}`);
    L.push(`- saltos de agitado para calmo: ${r.sections.jumpsBusyToCalm.length ? r.sections.jumpsBusyToCalm.join(', ') : 'nenhum'}`);
    L.push(`- ${r.sections.list}`);
    L.push('## Outros');
    L.push(`- silêncios de camada ${r.events.dropouts}, breaks ${r.events.breaks}, fills ${r.events.fills}, trocas de padrão ${r.events.swaps}, géneros ${r.events.genres}, harmonia ${r.events.harmony}`);
    return L.join('\n') + '\n';
  }
};
