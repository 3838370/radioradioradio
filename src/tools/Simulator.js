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

    const t0 = clock.time;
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
      bars.push({ bar: b, section: app.arc.section, genre: composer.genre, layers: deck.size, bpm: Math.round(clock.bpm), energy: composer.energy, plan: app.arc.energy, t: clock.time - t0 });
    };

    const end = t0 + minutes * 60;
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
      else sections.push({ name: b.section, from: b.bar, bars: 1, at: (b.t || 0) / 60 });
    }
    // the energy over time (a point every 8 bars): the set plan's curve, the composer's
    // energy (plan + genre + section) and the layers playing
    const r2 = (x) => Math.round((x || 0) * 100) / 100;
    const curve = bars.filter((b, k) => k % 8 === 0).map((b) => [r2((b.t || 0) / 60), r2(b.plan), r2(b.energy), b.layers]);
    const energies = bars.map((b) => b.energy || 0);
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
        under16: lens.filter((x) => x < 16).length,
        spans: sections.map((s) => [s.name, r2(s.at)]),
        medianBars: lens[lens.length >> 1] || 0,
        jumpsBusyToCalm: jumps,
        list: sections.map((s) => `${s.name} ${s.bars}`).join(' · '),
      },
      energy: {
        mean: r2(energies.reduce((s, x) => s + x, 0) / Math.max(1, n)),
        min: r2(Math.min(...energies, 1)), max: r2(Math.max(...energies, 0)),
        curve,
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
    L.push(`- ${r.sections.count} secções; a mais curta ${r.sections.minBars} compassos, a mediana ${r.sections.medianBars}; com menos de 16: ${r.sections.under16}`);
    L.push(`- saltos de agitado para calmo: ${r.sections.jumpsBusyToCalm.length ? r.sections.jumpsBusyToCalm.join(', ') : 'nenhum'}`);
    L.push(`- ${r.sections.list}`);
    if (r.energy) {
      L.push('## Energia');
      L.push(`- média ${r.energy.mean}, mínima ${r.energy.min}, máxima ${r.energy.max} (gráfico: o .svg com o mesmo nome)`);
      L.push(`- a cada 5 min (plano / energia / camadas): ${r.energy.curve.filter(([m], k, a) => k === 0 || Math.floor(m / 5) > Math.floor(a[k - 1][0] / 5)).map(([m, p, e, l]) => `${Math.round(m)}′ ${p}/${e}/${l}`).join(' · ')}`);
    }
    L.push('## Outros');
    L.push(`- silêncios de camada ${r.events.dropouts}, breaks ${r.events.breaks}, fills ${r.events.fills}, trocas de padrão ${r.events.swaps}, géneros ${r.events.genres}, harmonia ${r.events.harmony}`);
    return L.join('\n') + '\n';
  }

  // The energy over the run as an SVG chart: the sections as bands (darker = calmer), the set
  // plan's curve (dashed), the composer's energy (solid) and the layers playing (steps).
  static svg(r) {
    const W = 960, H = 300, pad = 36, mins = r.minutes || 1;
    const x = (m) => pad + (m / mins) * (W - 2 * pad);
    const y = (v) => H - pad - v * (H - 2 * pad);
    const level = { sparse: 0.05, suspense: 0.25, collapse: 0.3, release: 0.35, drift: 0.4, build: 0.7, dread: 0.85, tension: 0.9, surge: 1, peak: 1 };
    const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="monospace" font-size="10">`, `<rect width="${W}" height="${H}" fill="#fff"/>`];
    const spans = (r.sections && r.sections.spans) || [];
    spans.forEach(([name, at], k) => {
      const to = k + 1 < spans.length ? spans[k + 1][1] : mins;
      const a = 0.06 + 0.3 * (level[name] || 0.5);
      out.push(`<rect x="${x(at).toFixed(1)}" y="${pad}" width="${Math.max(0.5, x(to) - x(at)).toFixed(1)}" height="${H - 2 * pad}" fill="#e07a2a" fill-opacity="${a.toFixed(2)}"><title>${name} ${at}′</title></rect>`);
    });
    const c = (r.energy && r.energy.curve) || [];
    const line = (k, scale = 1) => c.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[k] * scale).toFixed(1)}`).join('');
    out.push(`<path d="${c.map((p, i) => `${i ? 'H' + x(p[0]).toFixed(1) + 'V' : 'M' + x(p[0]).toFixed(1) + ','}${y(p[3] / 6).toFixed(1)}`).join('')}" fill="none" stroke="#888" stroke-width="1"/>`);
    out.push(`<path d="${line(1)}" fill="none" stroke="#222" stroke-width="1.5" stroke-dasharray="5 4"/>`);
    out.push(`<path d="${line(2)}" fill="none" stroke="#1a5fb4" stroke-width="2"/>`);
    for (let m = 0; m <= mins; m += 5) out.push(`<text x="${x(m)}" y="${H - pad + 14}" text-anchor="middle">${m}′</text>`);
    for (const v of [0, 0.5, 1]) out.push(`<text x="${pad - 6}" y="${y(v) + 3}" text-anchor="end">${v}</text>`);
    out.push(`<text x="${pad}" y="20">energia: — plano do set (tracejado) · — energia (azul) · camadas/6 (cinzento) · secções: laranja mais escuro = mais intensa</text>`);
    out.push('</svg>');
    return out.join('\n');
  }
};
