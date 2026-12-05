// LockScreen: the radio as the phone's own media player, like a radio app.
//   - on touch devices the mix leaves through an <audio> element (a MediaStream from the
//     AudioContext) instead of straight to the speakers: the system then treats the page as
//     media, so it keeps playing with the screen locked or the browser in the background, and
//     on iPhone the silent switch no longer mutes it;
//   - Media Session: the lock screen (and the notification, headphones, a car, the media
//     keys of a computer) shows "radioradioradio", the genre and key, and its buttons play,
//     pause and skip (skip = RENOVAR: every layer swapped for a fresh one).
// The <audio> element must start inside the ▶ click (begin(), before anything is awaited);
// if it can't, the mix goes to the speakers directly, as before.
export class LockScreen {
  static ARTWORK = [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
  ];

  // Phones and tablets: where locking the screen would stop a page's sound.
  static wanted() {
    return matchMedia('(pointer: coarse)').matches || /Android|iP(hone|ad|od)/.test(navigator.userAgent);
  }

  constructor(app) {
    this.app = app;
    this.el = null;
    this.dest = null;
    this.routed = false;
    this.title = '';
  }

  // In the ▶ click, before anything is awaited: the element starts playing the (still silent)
  // stream, so the browser counts it as started by the listener.
  begin(ac) {
    if (!LockScreen.wanted() || typeof ac.createMediaStreamDestination !== 'function') return;
    try {
      this.dest = ac.createMediaStreamDestination();
      const el = document.createElement('audio');
      el.setAttribute('playsinline', '');
      el.autoplay = true;
      el.srcObject = this.dest.stream;
      this.el = el;
      const p = el.play();
      this.started = p && p.then ? p.then(() => true, () => false) : Promise.resolve(true);
    } catch (e) {
      this.dest = null;
      this.el = null;
    }
  }

  // Once the output exists: send it through the element (if it started), else leave it on
  // the speakers. Then the lock-screen controls.
  async attach(out) {
    this.out = out;
    if (this.el && this.dest && (await this.started)) {
      try {
        out.output.disconnect(out.ac.destination);
        out.output.connect(this.dest);
        this.routed = true;
      } catch (e) {
        this.routed = false;
      }
    }
    this.session();
  }

  session() {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const app = this.app;
    const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (e) { /* not supported here */ } };
    // play: from a pause, or after the system stopped the sound (a call, an alarm)
    set('play', () => {
      if (app.paused) app.togglePause();
      else if (app.ac && app.ac.state !== 'running') app.ac.resume().then(() => this.paused(false), () => {});
      else this.paused(false);
    });
    set('pause', () => { if (!app.paused) app.togglePause(); });
    set('stop', () => { if (!app.paused) app.togglePause(); });
    set('nexttrack', () => { if (app.composer) app.composer.refreshAll(); });
    this.update();
  }

  // Called every few seconds and on play/pause: what the lock screen shows.
  update() {
    const ms = navigator.mediaSession;
    const app = this.app;
    if (!ms || !app.composer) return;
    const genre = String(app.composer.genre || '').toUpperCase();
    const artist = `${genre} · ${app.harmony.keyName()} · ${Math.round(app.clock.bpm)} BPM`;
    if (artist !== this.title && typeof MediaMetadata !== 'undefined') {
      this.title = artist;
      try { ms.metadata = new MediaMetadata({ title: 'radioradioradio', artist, album: 'rádio IDM infinita', artwork: LockScreen.ARTWORK }); } catch (e) { /* old browser */ }
    }
    try { ms.playbackState = app.paused ? 'paused' : 'playing'; } catch (e) { /* old browser */ }
  }

  // Play / pause from anywhere: the element follows the AudioContext.
  paused(on) {
    if (this.routed && this.el) {
      if (on) this.el.pause();
      else { const p = this.el.play(); if (p && p.catch) p.catch(() => {}); }
    }
    this.update();
  }
};
