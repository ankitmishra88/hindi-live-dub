// Runs in a 16 kHz AudioContext. Cuts the incoming audio into pieces at pauses and
// posts each piece (mono Float32Array) to the main thread.
//
// A frame counts as "quiet" when it is below all of: an absolute floor, a little
// above the steady background level, and a fraction of the recent loudness. The
// last rule finds pauses in speech even over music or crowd noise; when there is
// no pause at all the piece is cut at its quietest recent point.
const MAX_SEC = 6; // force a cut after this much continuous sound
const MIN_SEC = 2; // do not cut on a pause before this
const PAUSE_SEC = 0.3; // pause that ends a piece
const SHORT_PAUSE_SEC = 0.16; // accepted once the piece is already long
const LONG_SEC = 3.5;
const GIVE_UP_SEC = 0.8; // quiet that ends a piece regardless of its length
const MIN_VOICED_SEC = 0.25;
const PRE_ROLL_FRAMES = 25;
const ABS_FLOOR = 0.003;
const FRAME = 128;

class Segmenter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.reset();
    this.noise = 0.002; // slowly rising minimum: the steady background level
    this.avg = 0; // recent loudness (about 1.5 s)
    this.peak = 0;
    this.count = 0;
    this.held = false;
    this.port.onmessage = (e) => {
      if (e.data === 'reset') this.reset();
      // While the video is paused for the Hindi voice, its silence is not a pause in the speech.
      if (e.data === 'hold') this.held = true;
      if (e.data === 'resume') this.held = false;
    };
  }

  reset() {
    this.frames = [];
    this.loud = []; // per frame: was it above the quiet threshold
    this.energy = [];
    this.pre = [];
    this.active = false;
    this.quiet = 0;
  }

  emit(count) {
    const frames = this.frames.splice(0, count);
    const loud = this.loud.splice(0, count);
    this.energy.splice(0, count);
    const frameSec = FRAME / sampleRate;
    if (loud.filter(Boolean).length * frameSec < MIN_VOICED_SEC) return;
    const out = new Float32Array(frames.length * FRAME);
    frames.forEach((f, i) => out.set(f, i * FRAME));
    this.port.postMessage({ samples: out }, [out.buffer]);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const n = input[0].length;
    const frame = new Float32Array(FRAME);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < input.length; c++) s += input[c][i];
      s /= input.length;
      frame[i] = s;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / n);
    const frameSec = FRAME / sampleRate;

    const heldQuiet = this.held && rms <= Math.max(ABS_FLOOR, this.noise * 1.6, this.avg * 0.35);
    if (!heldQuiet) this.noise = Math.min(rms, this.noise * 1.002 + 1e-6);
    const quietBelow = Math.max(ABS_FLOOR, this.noise * 1.6, this.avg * 0.35);
    const isLoud = rms > quietBelow;
    if (!heldQuiet) this.avg += (rms - this.avg) * (frameSec / 1.5);

    // Report the loudest level about once a second (shown in the popup).
    this.peak = Math.max(this.peak, rms);
    if (++this.count >= sampleRate / FRAME) {
      this.port.postMessage({ level: this.peak });
      this.peak = 0;
      this.count = 0;
    }

    if (heldQuiet) return true;

    if (!this.active) {
      this.pre.push(frame);
      if (this.pre.length > PRE_ROLL_FRAMES) this.pre.shift();
      if (isLoud) {
        this.active = true;
        this.frames = this.pre;
        this.loud = this.pre.map(() => false);
        this.energy = this.pre.map(() => rms);
        this.loud[this.loud.length - 1] = true;
        this.pre = [];
        this.quiet = 0;
      }
      return true;
    }

    this.frames.push(frame);
    this.loud.push(isLoud);
    this.energy.push(rms);
    this.quiet = isLoud ? 0 : this.quiet + 1;
    const dur = this.frames.length * frameSec;
    const q = this.quiet * frameSec;

    if ((dur >= MIN_SEC && q >= PAUSE_SEC) || (dur >= LONG_SEC && q >= SHORT_PAUSE_SEC) || q >= GIVE_UP_SEC) {
      this.emit(this.frames.length);
      this.reset();
    } else if (dur >= MAX_SEC) {
      // No pause: cut at the quietest point of the last 2 seconds and keep going.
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
