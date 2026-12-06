// AudioMonitor: how the sound is holding up, measured while it plays (main thread, once a
// second; nothing on the audio thread).
//   underruns   AudioContext.playbackStats (Chrome): the times the audio thread missed its
//               deadline (heard as a click or a gap); elsewhere the audio clock falling behind
//               the wall clock (getOutputTimestamp) stands in
//   scheduler   how long each 25 ms tick took (the composer, the grids and the notes: all on
//               the main thread), how late the timer came, and notes scheduled with too little
//               time left (lead < 10 ms) or already late (the start of the note is lost)
//   graph       voices and Web Audio nodes alive (peak and mean): the audio thread's work
//   main thread long tasks (> 50 ms: the page stalls), heap size and its drops (garbage
//               collections) and how fast it grows (allocation)
//   const m = new AudioMonitor({ ac, scheduler, audio }); m.start(); ... m.report()
export class AudioMonitor {
  constructor({ ac, scheduler, audio }) {
    this.ac = ac;
    this.scheduler = scheduler;
    this.audio = audio;
    this.listeners = [];
    this.timer = null;
    this.reset();
  }

  reset() {
    const ps = this.ac.playbackStats;
    this.t0 = performance.now();
    this.ps0 = ps ? { ev: ps.underrunEvents, dur: ps.underrunDuration, total: ps.totalDuration } : null;
    const ts = this.ac.getOutputTimestamp ? this.ac.getOutputTimestamp() : null;
    this.ts0 = ts && ts.performanceTime ? ts : null;
    this.lastPs = this.ps0;
    this.seconds = [];      // one row a second: { t, underruns, voices, nodes, heap, tickMax, late }
    this.long = { count: 0, total: 0, max: 0 };
    this.heap = { first: 0, last: 0, peak: 0, drops: 0, freed: 0, grown: 0 };
    this.graph = { voicePeak: 0, nodePeak: 0, nodeSum: 0, samples: 0 };
    if (this.scheduler && this.scheduler.resetPerf) this.scheduler.resetPerf();
    if (this.audio && this.audio.resetPerf) this.audio.resetPerf();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.sample(), 1000);
    try {
      this.observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          this.long.count++;
          this.long.total += e.duration;
          if (e.duration > this.long.max) this.long.max = e.duration;
        }
      });
      this.observer.observe({ type: 'longtask', buffered: false });
    } catch (e) { this.observer = null; }
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.observer) this.observer.disconnect();
  }

  // fn(row) after every second's reading (AudioGovernor listens)
  onSample(fn) { this.listeners.push(fn); }

  sample() {
    const ps = this.ac.playbackStats;
    let underruns = 0, underrunMs = 0;
    if (ps && this.lastPs) {
      underruns = ps.underrunEvents - this.lastPs.ev;
      underrunMs = (ps.underrunDuration - this.lastPs.dur) * 1000;
      this.lastPs = { ev: ps.underrunEvents, dur: ps.underrunDuration, total: ps.totalDuration };
    }
    const a = this.audio;
    const voices = a ? a.voices : 0, nodes = a ? a.liveNodes() : 0;
    const g = this.graph;
    g.voicePeak = Math.max(g.voicePeak, a ? a.perf.voicePeak : 0);
    g.nodePeak = Math.max(g.nodePeak, a ? a.perf.nodePeak : 0);
    if (a) { a.perf.voicePeak = voices; a.perf.nodePeak = nodes; }
    g.nodeSum += nodes;
    g.samples++;
    const mem = performance.memory;
    const heap = mem ? mem.usedJSHeapSize / 1048576 : 0;
    const h = this.heap;
    if (mem) {
      if (!h.first) h.first = heap;
      if (h.last) {
        if (heap < h.last - 0.5) { h.drops++; h.freed += h.last - heap; } else if (heap > h.last) h.grown += heap - h.last;
      }
      h.last = heap;
      h.peak = Math.max(h.peak, heap);
    }
    const s = this.scheduler && this.scheduler.perf;
    const row = { t: Math.round((performance.now() - this.t0) / 1000), underruns, underrunMs: Math.round(underrunMs * 10) / 10,
      voices, nodes, heap: Math.round(heap * 10) / 10, tickMax: s ? Math.round(s.secMax * 10) / 10 : 0, late: s ? s.secLate : 0,
      hidden: document.hidden };
    if (s) { s.secMax = 0; s.secLate = 0; }
    this.seconds.push(row);
    if (this.seconds.length > 7200) this.seconds.shift();
    for (const fn of this.listeners) fn(row);
  }

  // Everything since the last reset, in round numbers.
  report() {
    const secs = (performance.now() - this.t0) / 1000;
    const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100;
    const ps = this.ac.playbackStats;
    let underruns = null;
    if (ps && this.ps0) {
      const ev = ps.underrunEvents - this.ps0.ev, dur = ps.underrunDuration - this.ps0.dur, total = ps.totalDuration - this.ps0.total;
      underruns = { events: ev, ms: r1(dur * 1000), perMinute: r2(ev / Math.max(1e-3, secs / 60)), share: r2((dur / Math.max(1e-3, total)) * 100) + '%',
        latencyMs: r1(ps.averageLatency * 1000) };
    }
    let clockBehindMs = null;
    const ts = this.ac.getOutputTimestamp ? this.ac.getOutputTimestamp() : null;
    if (ts && this.ts0 && ts.performanceTime) {
      clockBehindMs = r1((ts.performanceTime - this.ts0.performanceTime) - (ts.contextTime - this.ts0.contextTime) * 1000);
    }
    const s = this.scheduler ? this.scheduler.perf : null;
    const sched = s ? {
      ticks: s.ticks, meanMs: r2(s.sum / Math.max(1, s.ticks)), maxMs: r1(s.max), p99Ms: r1(AudioMonitor.quantile(s.hist, 0.99)),
      over10ms: s.over10, over40ms: s.over40, timerGapMaxMs: r1(s.gapMax), events: s.events,
      tightNotes: s.tight, lateNotes: s.late, minLeadMs: s.minLead === Infinity ? null : r1(s.minLead * 1000),
    } : null;
    const g = this.graph, a = this.audio;
    const graph = a ? {
      voicePeak: g.voicePeak, nodePeak: g.nodePeak, nodeMean: Math.round(g.nodeSum / Math.max(1, g.samples)),
      notes: a.stats.notes, samples: a.stats.samples, dropped: a.stats.dropped, shed: a.stats.shed || 0,
      nodesMade: a.perf.nodesMade, nodesPerSecond: Math.round(a.perf.nodesMade / Math.max(1, secs)),
      level: a.governor ? a.governor.level : 0,
    } : null;
    const h = this.heap;
    const memory = h.first ? {
      startMB: r1(h.first), endMB: r1(h.last), peakMB: r1(h.peak), gcDrops: h.drops,
      allocMBperMin: r1(h.grown / Math.max(1e-3, secs / 60)),
    } : null;
    return {
      seconds: Math.round(secs), sampleRate: this.ac.sampleRate, baseLatencyMs: r1(this.ac.baseLatency * 1000),
      outputLatencyMs: r1((this.ac.outputLatency || 0) * 1000), renderQuantumMs: r2((128 / this.ac.sampleRate) * 1000),
      underruns, clockBehindMs, scheduler: sched, graph, longTasks: { count: this.long.count, totalMs: Math.round(this.long.total), maxMs: Math.round(this.long.max) },
      memory,
    };
  }

  // The value under which a share q of the ticks fell, from the histogram (bins: Scheduler.BINS).
  static quantile(hist, q) {
    let n = 0;
    for (const c of hist) n += c;
    if (!n) return 0;
    const want = q * n;
    let acc = 0;
    const bins = AudioMonitor.BINS;
    for (let k = 0; k < hist.length; k++) {
      acc += hist[k];
      if (acc >= want) return bins[k];
    }
    return bins[bins.length - 1];
  }

  // upper edges (ms) of the scheduler's tick-time histogram
  static BINS = [0.5, 1, 2, 3, 5, 8, 12, 20, 30, 50, 80, 120, 200, 1e9];
};
