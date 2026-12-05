import { Arc } from './Arc.js';
import { Composer } from './Composer.js';
import { Genres } from './Genres.js';

// Transitions: how the radio gets from one thing to the next. `c` is the Composer.
//   layers    each comes in and goes out in a style of a few bars (entry() and exit(), below)
//   keys      a key change waits for a calm moment (a quiet section, two layers or fewer, or
//             a break before the arc moves on) unless PARAMS "keys when calm" is off.
//   genres    when a new genre takes over, its harmony comes in and (PARAMS "calm hand-over")
//             the arc first goes to a quiet section: the old layers leave, the tempo moves
//             with little playing, then the new genre builds up.
export class Transitions {
  static RHYTHM = ['drums', 'bass'];
  static QUIET = ['release', 'sparse', 'suspense'];

  constructor(c) {
    this.c = c;
  }

  // ───── how a layer comes in and goes out ─────
  //
  // A layer never just appears or vanishes: it comes in and goes out over a process of a few
  // bars, aligned to the phrase (Basic Channel's filters, FSOL's long crossfades, the DJ's
  // bass swap). Each move is a plan { style, bars, beats, seconds } that Layers plays on the
  // layer's Bus:
  //   in   filtro    the lowpass opens over the bars (pads, melodies, textures; the bass from
  //                  a low rumble), the level rises over the first half
  //        fade      only the level rises (now and then, for pads and textures)
  //        graves    drums: the tops first (highpassed), the kick drops in on the "1"
  //        troca     a drum or bass swap (see out)
  //        corte     at once: the first layers, a beat right after a break or fill (a composed
  //                  drop), or "fade in" at 0
  //   out  filtro    the lowpass closes (the bass down to its sub), drums lose the kick first
  //                  (highpass rising); the level falls over the bars
  //        eco       a dub throw: the last beats go into the delay and keep ringing (dub, space)
  //        esvaziar  the grid loses its sounds bar by bar until almost nothing is left (IDM)
  //        troca     drums or bass swapped: the new drums play their tops over the old ones and
  //                  the kick swaps on the "1" of the next phrase; the old bass dims and the new
  //                  one comes in on that "1": never two basslines
  //        fita      the tape plays backwards as it fades (rare: collapse, the last layer)
  //        corte     at once ("fade out" at 0)
  // How long: PARAMS "fade in" / "fade out" are phrases of 4 bars (1 = 4 bars), half that in
  // busy sections, half as long again in calm ones and in dub and space, less in idm; at most 16.
  static BUSY = ['build', 'tension', 'surge', 'peak'];
  static OUT_STYLES = { // per genre: how its layers like to leave
    dub: { filtro: 2, eco: 3, esvaziar: 0.5 },
    space: { filtro: 2, eco: 2.5, esvaziar: 0.5 },
    idm: { filtro: 1, eco: 0.7, esvaziar: 3 },
    acid: { filtro: 3, eco: 0.7, esvaziar: 1 },
  };
  static GENRE_LENGTH = { dub: 1.5, space: 1.5, idm: 0.75, acid: 1 };
  static LABELS = { filtro: 'filtro', fade: 'fade', graves: 'graves no 1', troca: 'troca de graves', corte: 'corte', eco: 'eco', esvaziar: 'esvazia', fita: 'fita ao contrário' };

  plan(style, bars, extra = {}) {
    const beats = bars * 4;
    return Object.assign({ style, bars, beats, seconds: beats * this.c.clock.spb() }, extra);
  }

  // Bars a move takes ('in' or 'out'): 0 = at once.
  length(kind) {
    const { settings, arc } = this.c;
    const set = settings.get(kind === 'in' ? 'fadeIn' : 'fadeOut');
    if (!(set > 0)) return 0;
    const sec = Transitions.BUSY.includes(arc.section) ? 0.5 : Composer.CALM.includes(arc.section) ? 1.5 : 1;
    const raw = 4 * set * sec * this.genreLength();
    return raw < 3 ? Math.max(1, Math.round(raw)) : Math.min(16, Math.round(raw / 4) * 4);
  }

  genreLength() {
    const w = this.c.drift.weights();
    let s = 0, t = 0;
    for (const [g, x] of Object.entries(w)) { s += x * (Transitions.GENRE_LENGTH[g] || 1); t += x; }
    return t ? s / t : 1;
  }

  // A drum or bass swap: the old and the new overlap this many bars, then swap on the "1".
  swapBars() { return Transitions.BUSY.includes(this.c.arc.section) ? 2 : 4; }

  // How a layer of this role comes in at startBar. swap: it replaces one of its role.
  entry(role, startBar, { swap = false } = {}) {
    const rhythm = Transitions.RHYTHM.includes(role);
    const L = this.length('in');
    if (startBar === 0) return this.plan('corte', 0);
    const drop = this.c.dropBar;
    if (rhythm && drop != null && startBar >= drop && startBar <= drop + 4) return this.plan('corte', 0, { drop: true });
    if (swap && rhythm) return role === 'bass' ? this.plan('troca', 0) : this.plan('troca', this.swapBars());
    if (L === 0) return this.plan('corte', 0);
    if (role === 'drums') return this.plan('graves', Math.max(2, L));
    if (role === 'bass') return this.plan('filtro', L);
    return this.plan(this.c.rng.chance(0.25) ? 'fade' : 'filtro', L);
  }

  // How a layer of this role goes out at startBar. replaced: another of its role comes in.
  // `left`: the layers that stay.
  exit(role, startBar, { replaced = false, left = 1 } = {}) {
    const { arc, rng } = this.c;
    if (replaced && Transitions.RHYTHM.includes(role)) return this.plan('troca', this.swapBars());
    const L = this.length('out');
    if (L === 0) return this.plan('corte', 0);
    if (arc.section === 'collapse' && !replaced && left <= 1 && rng.chance(0.3)) return this.plan('fita', 1);
    const w = { filtro: 0, eco: 0, esvaziar: 0 };
    for (const [g, x] of Object.entries(this.c.drift.weights())) {
      for (const [s, v] of Object.entries(Transitions.OUT_STYLES[g] || Transitions.OUT_STYLES.acid)) w[s] += x * v;
    }
    if (Transitions.RHYTHM.includes(role)) w.eco *= 0.4; // a thrown kick or bassline muddies the echo
    const style = rng.weighted(Object.entries(w));
    // a beat or a bass fading for longer than two phrases drags under what comes next
    return this.plan(style, style === 'eco' ? 1 : Transitions.RHYTHM.includes(role) ? Math.min(8, L) : L);
  }

  // For the log: "filtro, 4 compassos".
  static describe(plan) {
    if (!plan) return '';
    const label = Transitions.LABELS[plan.style] || plan.style;
    return plan.bars > 0 && plan.style !== 'eco' ? `${label}, ${plan.bars} compasso${plan.bars > 1 ? 's' : ''}` : plan.drop ? 'drop' : label;
  }

  // Whether a waiting key change may happen now.
  keyChangeAllowed() {
    const { settings, arc, deck } = this.c;
    if (!settings.get('modulateCalm')) return true;
    return Composer.CALM.includes(arc.section) || deck.size <= 2;
  }

  // Every 4 bars: if the genre in the lead has changed, its harmony comes in (its modes,
  // progressions and chord length; the key moves by a related interval) and the layers start
  // handing over, through a quiet section when "calm hand-over" is on.
  followGenre(bar) {
    const { drift, harmony, settings, rng, logger, arc } = this.c;
    const dom = drift.dominant();
    if (dom === this.c.genre) return;
    this.c.genre = dom;
    const change = harmony.planFor(dom, rng);
    // The listener's key and mode choices always win over the genre's.
    if (settings.get('mode') !== 'auto') change.mode = settings.get('mode');
    if (settings.get('key') === 'auto') change.key = harmony.key + rng.pick([0, 5, 7, -3]);
    harmony.request(change);
    this.c.nextMove = Math.min(this.c.nextMove, bar + (this.c.fast ? 1 : 4)); // start handing over soon
    logger.add(`compasso ${bar}: género → ${Genres.label(dom)}`, 'event');
    // the hand-over goes through a quiet section the new genre likes (not while the listener
    // steers the arc by hand, or holds the layer count)
    if (settings.get('handoffCalm') && !arc.held && settings.get('densityAuto') && !Transitions.QUIET.includes(arc.section) && arc.section !== 'collapse') {
      // from a busy section only through release (gradual: never from a peak straight to sparse)
      const w = { [dom]: 1 };
      const options = Transitions.BUSY.includes(arc.section) || arc.section === 'dread' ? ['release'] : Transitions.QUIET;
      const quiet = rng.weighted(options.map((s) => [s, Arc.genreBias(s, w)]));
      arc.enter(quiet, bar);
      logger.add(`compasso ${bar}: secção → ${Arc.label(quiet).toUpperCase()} (passagem)`, 'event');
    }
  }
};
