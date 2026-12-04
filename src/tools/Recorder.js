// Recorder: records the radio's mix (after the limiter, before the volume: the volume can stay
// at 0) for `seconds`, as a 16-bit stereo WAV.
//   const wav = await Recorder.record(app, 180, (f) => ...)   -> ArrayBuffer (a .wav file)
export class Recorder {
  static WORKLET = new URL('../../lib/audio/worklets/recorder-processor.js', import.meta.url).href;

  static async record(app, seconds, onProgress = null) {
    const ac = app.audio.ac;
    await ac.audioWorklet.addModule(Recorder.WORKLET);
    const node = new AudioWorkletNode(ac, 'recorder-processor', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    const silent = ac.createGain();
    silent.gain.value = 0;
    app.out.limiter.connect(node);
    node.connect(silent).connect(ac.destination); // (a node is only run when something pulls it)
    const left = [], right = [];
    let frames = 0;
    const want = Math.round(seconds * ac.sampleRate);
    await new Promise((resolve) => {
      node.port.onmessage = (e) => {
        left.push(e.data.l);
        right.push(e.data.r);
        frames += e.data.l.length;
        if (onProgress) onProgress(Math.min(1, frames / want));
        if (frames >= want) resolve();
      };
      node.port.postMessage({ on: true });
    });
    node.port.postMessage({ on: false });
    app.out.limiter.disconnect(node);
    node.disconnect();
    return Recorder.wav(left, right, Math.min(frames, want), ac.sampleRate);
  }

  // Float32 blocks -> a 16-bit stereo WAV file.
  static wav(left, right, frames, rate) {
    const buf = new ArrayBuffer(44 + frames * 4);
    const v = new DataView(buf);
    const str = (o, s) => { for (let k = 0; k < s.length; k++) v.setUint8(o + k, s.charCodeAt(k)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + frames * 4, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, frames * 4, true);
    let o = 44, done = 0;
    const s16 = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
    for (let b = 0; b < left.length && done < frames; b++) {
      const l = left[b], r = right[b];
      for (let k = 0; k < l.length && done < frames; k++, done++) {
        v.setInt16(o, s16(l[k]), true);
        v.setInt16(o + 2, s16(r[k]), true);
        o += 4;
      }
    }
    return buf;
  }
};
