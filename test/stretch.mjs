// Offline check: stretching changes the length but not the pitch.
import { readFileSync } from 'node:fs';
import { timeStretch, trimSilence } from '../src/stretch.js';
import { estimatePitch } from '../src/pitch.js';
const sr = 16000;
let ph = 0;
const tone = Float32Array.from({ length: sr * 2 }, () => { ph += (2 * Math.PI * 200) / sr; return 0.2 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph)); });
const buf = readFileSync('test/site/two-speakers.wav');
const pcm = new Int16Array(buf.buffer, buf.byteOffset + 44, (buf.length - 44) >> 1);
const speech = Float32Array.from(pcm.subarray(10.4 * sr, 13 * sr), (v) => v / 32768);
for (const [name, x] of [['tone 200 Hz', tone], ['speech', speech]]) {
  console.log(`${name}: ${(x.length / sr).toFixed(2)} s, ${estimatePitch(x).toFixed(0)} Hz`);
  for (const f of [0.6, 0.8, 1.25, 1.5]) {
    const t0 = performance.now();
    const y = timeStretch(x, f, sr);
    let peak = 0; for (const v of y) peak = Math.max(peak, Math.abs(v));
    console.log(`  x${f}: ${(y.length / sr).toFixed(2)} s (want ${((x.length / sr) * f).toFixed(2)}), ${estimatePitch(y).toFixed(0)} Hz, peak ${peak.toFixed(2)}, ${(performance.now() - t0).toFixed(0)} ms`);
  }
}
const padded = new Float32Array(sr * 3); padded.set(tone.subarray(0, sr), sr);
console.log('trim: 3 s with 1 s of sound ->', (trimSilence(padded, sr).length / sr).toFixed(2), 's');
