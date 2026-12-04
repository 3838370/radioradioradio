import { Genres } from './Genres.js';

// Groove: how a genre plays its grids (Genres.TABLE[genre].groove), the "hand" the grids
// alone don't have. LanguageApi.playGrid asks it, step by step:
//   swing     the off 16ths (or 8ths) a little late, by genre (a grid's own swing wins);
//             in idm the swing itself drifts over 64 bars
//   vel       drums and percussion: the beat full, the off 8ths a little softer, the 16ths
//             in between softer still (ghost notes); less so at high energy (it hits harder)
//   offset    drums: the backbeat (beats 2 and 4) a few ms behind (BoC, dub) and a small
//             ± jitter; always the same for the same step, so a loop stays a loop
//   slide     a 303's note glides from the one before (acid), on the cells drawn for it
//   pan       hats and percussion: each cell at its own place in the stereo field (scatter),
//             so the pattern of places loops with the grid; kick, snare and clap stay central
// Nothing here is random at play time: the same grid in the same place plays the same.
export class Groove {
  static NONE = { swing: 0, swingDrift: 0, late: 0, jitter: 0, ghost: 0, slide: 0, scatter: 0 };
  static CENTRAL = new Set(['k', 's', 'c']); // kick, snare, clap: in the middle

  // A hit's pan (-1..1): 0 for the central letters, else fixed by its cell (`key`).
  static pan(gr, letter, key) {
    if (!gr.scatter || Groove.CENTRAL.has(String(letter || '').toLowerCase())) return 0;
    return (Groove.hash(`pan:${key}`) * 2 - 1) * Math.min(1, gr.scatter);
  }

  static of(genre) { return Object.assign({}, Groove.NONE, (genre && Genres.get(genre, 'groove')) || {}); }

  // The swing (a fraction of a step, 0..0.5) at `bar`.
  static swing(gr, bar) {
    const s = gr.swing + gr.swingDrift * Math.sin((2 * Math.PI * bar) / 64);
    return Math.max(0, Math.min(0.5, s));
  }

  // Where a step sits in the bar: 0 on a beat, 0.5 on an off 8th, 1 on a 16th between
  // (or anything off the 16th grid).
  static level(beatInBar) {
    const s = Math.round(beatInBar * 4);
    if (Math.abs(beatInBar * 4 - s) > 1e-3) return 1;
    return s % 4 === 0 ? 0 : s % 2 === 0 ? 0.5 : 1;
  }

  // A drum or percussion hit's level (×), 1 on the beat.
  static vel(gr, beatInBar, energy = 0.5) {
    const e = Math.max(0, Math.min(1, energy));
    return 1 - gr.ghost * Groove.level(beatInBar) * (1 - 0.5 * e);
  }

  // A drum hit's offset in ms: the backbeat late, and a jitter fixed by the step (`key`).
  static offsetMs(gr, beatInBar, key) {
    const back = Math.abs(beatInBar - 1) < 1e-3 || Math.abs(beatInBar - 3) < 1e-3;
    return (back ? gr.late : 0) + gr.jitter * (Groove.hash(key) * 2 - 1);
  }

  // A number 0..1 fixed by a string (the same step, the same number).
  static hash(key) {
    let h = 2166136261;
    const s = String(key);
    for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 100000) / 100000;
  }

  // An acid instrument (a 303): what slides.
  static slides(name) { return /acid|303/.test(String(name)); }
};
