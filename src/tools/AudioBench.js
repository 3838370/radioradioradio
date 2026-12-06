import { AudioEngine } from '../audio/AudioEngine.js';
import { Loudness } from '../../lib/audio/loudness.js';
import { Reverb } from '../audio/Reverb.js';

// AudioBench: what the audio thread costs, measured offline and the same way every time.
//   const trace = await AudioBench.capture(app, 30)   the notes the radio plays in the next 30 s
//   const r = await AudioBench.render(app, trace)     the same notes, played again by a fresh
//                                                     engine on an OfflineAudioContext
// The render goes as fast as the computer can: its time per 128-sample block, against the
// block's own length (2.67 ms at 48 kHz), is the share of one core the real-time thread would
// need (load: 1 = no time to spare, a click on every block). `copies` stacks the trace on
// itself, a little apart (a busier moment than any the radio plays). The notes are created
// a quarter of a second at a time (OfflineAudioContext.suspend), as the scheduler does; the
// time spent creating them is the main thread's share (createMs), apart from the render's.
export class AudioBench {
  static async capture(app, seconds = 30) {
    const a = app.audio, ac = a.ac;
    const t0 = ac.currentTime + 0.15;
    const trace = [];
    const clone = (o) => (o ? JSON.parse(JSON.stringify(o)) : {});
    const synth = a.playSynth, sample = a.playSample;
    a.playSynth = function (bus, preset, midi, opts, time) {
      trace.push(['s', bus, preset, midi, clone(opts), time - t0]);
      return synth.apply(this, arguments);
    };
    a.playSample = function (bus, name, opts, time) {
      trace.push(['p', bus, name, 0, clone(opts), time - t0]);
      return sample.apply(this, arguments);
    };
    await new Promise((r) => setTimeout(r, seconds * 1000 + 300));
    delete a.playSynth;
    delete a.playSample;
    return { seconds, events: trace.filter((e) => e[5] >= 0 && e[5] < seconds) };
  }

  // native: the reverb as native nodes (as before its worklet), to compare
  static async render(app, trace, { copies = 1, rate = 48000, maxVoices = null, maxNodes = null, native = false } = {}) {
    const seconds = trace.seconds;
    const off = new OfflineAudioContext(2, Math.ceil(rate * (seconds + 1)), rate);
    const loud = await Loudness.create(off);
    if (!native) await Reverb.load(off);
    const eng = new AudioEngine(off, app.samples, app.instruments, null, loud);
    if (maxVoices) eng.maxVoices = maxVoices;
    if (maxNodes) eng.maxNodes = maxNodes;
    const events = [];
    for (let c = 0; c < copies; c++) for (const e of trace.events) events.push([...e.slice(0, 5), e[5] + 0.05 + c * 0.0123]);
    events.sort((x, y) => x[5] - y[5]);
    for (const e of events) if (!eng.bus(e[1])) eng.createBus(e[1]).fade(1, 0.01);
    let next = 0, createMs = 0, nodePeak = 0;
    const step = 0.25;
    const feed = (until) => {
      const t = performance.now();
      while (next < events.length && events[next][5] < until) {
        const [kind, bus, name, midi, opts, time] = events[next++];
        if (kind === 's') eng.playSynth(bus, name, midi, Object.assign({}, opts), time);
        else eng.playSample(bus, name, Object.assign({}, opts), time);
      }
      createMs += performance.now() - t;
      nodePeak = Math.max(nodePeak, eng.liveNodes());
    };
    feed(step * 2);
    for (let t = step; t < seconds; t += step) {
      const at = t;
      off.suspend(at).then(() => { feed(at + step * 2); off.resume(); });
    }
    const t0 = performance.now();
    await off.startRendering();
    const total = performance.now() - t0;
    const renderMs = total - createMs;
    const blocks = (seconds + 1) * rate / 128;
    const r2 = (x) => Math.round(x * 100) / 100;
    return {
      seconds, copies, events: events.length, played: eng.stats.notes + eng.stats.samples, dropped: eng.stats.dropped,
      shed: eng.stats.shed || 0, nodesMade: eng.perf.nodesMade, nodePeak,
      renderMs: Math.round(renderMs), createMs: Math.round(createMs),
      usPerBlock: Math.round((renderMs * 1000) / blocks), load: r2(renderMs / ((seconds + 1) * 1000)),
    };
  }
};
