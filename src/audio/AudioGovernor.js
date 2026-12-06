import { SynthVoice } from './SynthVoice.js';

// AudioGovernor: when the sound starts to break up (underruns, AudioMonitor), the radio gives
// up quality before continuity, a step at a time, and takes it back when all is calm again.
//   0  as composed
//   1  the costly per-note extras go: drive without 2x oversampling, at most 5 unison voices
//   2  thinner: at most 3 unison voices, and with the graph over 70 % of its node budget the
//      quietest notes (ghosts, soft hats: amp < 0.25) are skipped
//   3  light mode (App.goLite: the screen at 30 frames, 40 voices), for good
// Up: 6 or more underruns in the last 10 s (then 10 s before another step; into light mode,
// which stays, only after 30 s more of them at level 2). The first 20 s after tuning in don't
// count (the samples decoding and the code warming up stutter once, whatever the computer).
// Down: a minute with none (light mode stays).
export class AudioGovernor {
  static NAMES = ['normal', 'síntese leve', 'síntese fina', 'modo leve'];
  static WARMUP = 20;

  constructor({ audio, monitor, logger = null, lite = () => false, goLite = null }) {
    this.audio = audio;
    this.logger = logger;
    this.lite = lite;
    this.goLite = goLite;
    this.level = 0;
    this.recent = [];        // underruns in each of the last 10 s
    this.calm = 0;           // seconds without one
    this.wait = AudioGovernor.WARMUP; // seconds before the next step up (the start: warming up)
    this.changes = [];       // { t, level, why }
    this.hidden = false;     // the last second was hidden
    this.base = { unison: SynthVoice.maxUnison, oversample: SynthVoice.oversample };
    audio.governor = this;
    if (monitor) monitor.onSample((row) => this.step(row));
  }

  step(row) {
    // a hidden tab's timers are not the sound's, nor is the first second back (it brings the
    // underruns counted while hidden)
    const back = this.hidden;
    this.hidden = row.hidden;
    if (row.hidden || back) return;
    const u = row.underruns || 0;
    this.recent.push(u);
    if (this.recent.length > 10) this.recent.shift();
    const sum = this.recent.reduce((s, x) => s + x, 0);
    this.calm = u ? 0 : this.calm + 1;
    if (this.wait > 0) this.wait--;
    if (sum >= 6 && this.wait === 0 && this.level < 3) {
      this.set(this.level + 1, `${sum} falhas de áudio em 10 s`, row.t);
      this.wait = this.level === 2 ? 30 : 10;
      this.recent.length = 0;
    } else if (this.calm >= 60 && this.level > 0 && this.level < 3) {
      this.set(this.level - 1, 'um minuto sem falhas', row.t);
      this.calm = 0;
    }
  }

  set(level, why = '', t = 0) {
    this.level = level;
    this.changes.push({ t, level, why });
    const lite = this.lite();
    // light mode already holds its own floor (3 voices, no oversampling)
    const unison = lite ? 3 : [this.base.unison, Math.min(5, this.base.unison), 3, 3][level];
    SynthVoice.maxUnison = unison;
    SynthVoice.oversample = !lite && level === 0 && this.base.oversample;
    this.audio.shedQuiet = level >= 2;
    if (level >= 3 && this.goLite) this.goLite('o áudio continua a falhar');
    if (this.logger) this.logger.add(`áudio: ${AudioGovernor.NAMES[level]}${why ? ' (' + why + ')' : ''}`, 'event');
  }
};
