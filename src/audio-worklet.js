// Runs in a 16 kHz AudioContext. Cuts the incoming audio into speech pieces at
// pauses and posts each piece (mono Float32Array) to the main thread.
const MAX_SEC = 6; // force a cut after this much continuous speech
const MIN_SEC = 1.5; // do not cut on a pause before this
const PAUSE_SEC = 0.3; // pause that ends a piece
const SHORT_PAUSE_SEC = 0.16; // accepted once the piece is already long
const LONG_SEC = 3.5;
const GIVE_UP_SEC = 0.8; // silence that ends a piece regardless of its length
const MIN_VOICED_SEC = 0.25;
const PRE_ROLL_FRAMES = 25;

class Segmenter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.reset();
    this.noise = 0.002;
    this.port.onmessage = (e) => {
      if (e.data === 'reset') this.reset();
    };
  }

  reset() {
    this.frames = [];
    this.energy = [];
    this.pre = [];
    this.inSpeech = false;
    this.silence = 0;
    this.voiced = 0;
  }

  emit(count) {
    const frames = this.frames.splice(0, count);
    const energy = this.energy.splice(0, count);
    const thr = this.threshold();
    const voicedFrames = energy.filter((e) => e > thr).length;
    const frameSec = 128 / sampleRate;
    if (voicedFrames * frameSec < MIN_VOICED_SEC) return;
    const out = new Float32Array(frames.length * 128);
    frames.forEach((f, i) => out.set(f, i * 128));
    this.port.postMessage({ samples: out }, [out.buffer]);
  }

  threshold() {
    return Math.max(0.004, this.noise * 3);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const n = input[0].length;
    const frame = new Float32Array(128);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < input.length; c++) s += input[c][i];
      s /= input.length;
      frame[i] = s;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / n);
    // Slowly rising minimum tracker: follows the background level (music, hiss).
    this.noise = Math.min(rms, this.noise * 1.002 + 1e-6);
    const isSpeech = rms > this.threshold();
    // Report the loudest level about once a second (diagnostics).
    this.peak = Math.max(this.peak || 0, rms);
    this.count = (this.count || 0) + 1;
    if (this.count >= sampleRate / 128) {
      this.port.postMessage({ level: this.peak });
      this.peak = 0;
      this.count = 0;
    }
    const frameSec = 128 / sampleRate;

    if (!this.inSpeech) {
      this.pre.push(frame);
      if (this.pre.length > PRE_ROLL_FRAMES) this.pre.shift();
      if (isSpeech) {
        this.inSpeech = true;
        this.frames = this.pre;
        this.energy = this.pre.map(() => 0);
        this.energy[this.energy.length - 1] = rms;
        this.pre = [];
        this.silence = 0;
      }
      return true;
    }

    this.frames.push(frame);
    this.energy.push(rms);
    this.silence = isSpeech ? 0 : this.silence + 1;
    const dur = this.frames.length * frameSec;
    const sil = this.silence * frameSec;

    if (
      (dur >= MIN_SEC && sil >= PAUSE_SEC) ||
      (dur >= LONG_SEC && sil >= SHORT_PAUSE_SEC) ||
      sil >= GIVE_UP_SEC
    ) {
      this.emit(this.frames.length);
      this.reset();
    } else if (dur >= MAX_SEC) {
      // No pause: cut at the quietest point of the last 2 seconds.
      const total = this.frames.length;
      const from = total - Math.round(2 / frameSec);
      let best = total;
      let bestE = Infinity;
      for (let i = from; i < total - 5; i++) {
        let e = 0;
        for (let k = 0; k < 5; k++) e += this.energy[i + k];
        if (e < bestE) {
          bestE = e;
          best = i + 2;
        }
      }
      this.emit(best);
    }
    return true;
  }
}

registerProcessor('segmenter', Segmenter);
