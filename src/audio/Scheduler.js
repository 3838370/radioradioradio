import { Ticker } from '../../lib/time/ticker.js';

// Scheduler: a lookahead event queue in beats. A 25 ms timer (in a Worker: lib/time/ticker.js,
// so drawing or a background tab can't slow it) advances the clock in small steps up to
// ~120 ms ahead of the audio clock (1.5 s with the tab hidden) and fires everything due in
// each step, so sounds are scheduled sample-accurately no matter how the page is rendering.
export class Scheduler {
  constructor(ac, clock, logger) {
    this.ac = ac;
    this.clock = clock;
    this.logger = logger;
    this.step = 1 / 32;
    this.events = []; // { beat, fn(time, spb) } sorted by beat
    this.hooks = [];  // fn(fromBeat, toBeat) run before each step's events fire
    this.timer = null;
    this.late = 0;
    this.slow = 0;      // ticks that came in late or ran long (see tick)
    this.lastTick = 0;
  }

  start() {
    this.clock.time = this.ac.currentTime + 0.15;
    this.clock.beat = 0;
    this.timer = new Ticker(() => this.tick(), 25);
    this.timer.start();
  }

  stop() { if (this.timer) this.timer.stop(); }

  addHook(fn) { this.hooks.push(fn); }

  // `tag` lets a group of events be cancelled later (e.g. a layer's queued notes), `sub`
  // a part of that group (one of the layer's grids).
  at(beat, fn, tag = null, sub = null) {
    const a = this.events;
    let lo = 0, hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid].beat <= beat) lo = mid + 1; else hi = mid;
    }
    a.splice(lo, 0, { beat, fn, tag, sub });
  }

  cancel(tag, fromBeat, sub = null) {
    this.events = this.events.filter((e) => e.tag !== tag || e.beat < fromBeat || (sub != null && e.sub !== sub));
  }

  fireDue(end) {
    let fired = 0;
    const clock = this.clock;
    const spb = clock.spb();
    while (this.events.length && this.events[0].beat < end) {
      const e = this.events.shift();
      if (e.beat < clock.beat - 0.01) this.late++;
      const t = clock.time + Math.max(0, e.beat - clock.beat) * spb;
      try { e.fn(t, spb); } catch (err) { this.logger.add('erro num evento: ' + err.message, 'err'); }
      fired++;
    }
    return fired;
  }

  tick() {
    // a struggling computer (battery saver, busy CPU): the 25 ms timer comes in late, or the
    // tick itself takes long. App counts these to go light (App.watchLoad).
    const t0 = performance.now();
    if (!document.hidden && this.lastTick && t0 - this.lastTick > 90) this.slow++;
    this.lastTick = t0;
    const clock = this.clock;
    const now = this.ac.currentTime;
    // After a sleeping timer (background tab), resume from now instead of flooding late notes.
    if (clock.time < now - 0.05) clock.time = now + 0.02;
    this.runTo(now + (document.hidden ? 1.5 : 0.12));
    if (performance.now() - t0 > 40) this.slow++;
  }

  // Advances the clock step by step until its audio time reaches `horizon`, firing what is
  // due (the timer does it in real time; tools/Simulator.js as fast as it can).
  runTo(horizon) {
    const clock = this.clock;
    while (clock.time < horizon) {
      const end = clock.beat + this.step;
      // Repeat while something new lands in this window (e.g. a loop that was just started).
      let guard = 0;
      do { for (const h of this.hooks) h(clock.beat, end); } while (this.fireDue(end) && guard++ < 4);
      clock.advance(this.step);
    }
  }
};
