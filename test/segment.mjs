// Offline check of the segmenter: feeds WAV audio (optionally mixed with steady
// background sound) through the worklet class and prints the pieces it cuts.
import { readFileSync } from 'node:fs';
const [file, bgKind = 'none', bgLevel = '0'] = process.argv.slice(2);
const buf = readFileSync(file);
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
let off = 12, fmt, data;
while (off < buf.length - 8) { const id = buf.toString('ascii', off, off + 4), size = dv.getUint32(off + 4, true); if (id === 'fmt ') fmt = { ch: dv.getUint16(off + 10, true), rate: dv.getUint32(off + 12, true), bits: dv.getUint16(off + 22, true), format: dv.getUint16(off + 8, true) }; if (id === 'data') { data = { off: off + 8, size }; break; } off += 8 + size + (size % 2); }
const n = Math.floor(data.size / (fmt.bits / 8) / fmt.ch);
const mono = new Float32Array(n);
for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < fmt.ch; c++) { const p = data.off + (i * fmt.ch + c) * (fmt.bits / 8); s += fmt.format === 3 ? dv.getFloat32(p, true) : fmt.bits === 16 ? dv.getInt16(p, true) / 32768 : dv.getInt32(p, true) / 2147483648; } mono[i] = s / fmt.ch; }
const ratio = fmt.rate / 16000; const len = Math.floor(n / ratio);
const x = new Float32Array(len + 16000 * 4); // 4 s of trailing background only
for (let i = 0; i < len; i++) x[i] = mono[Math.floor(i * ratio)];
const level = Number(bgLevel);
let seed = 1; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
for (let i = 0; i < x.length; i++) {
  const t = i / 16000;
  if (bgKind === 'noise') x[i] += rnd() * level * 1.73;
  if (bgKind === 'music') x[i] += level * 1.41 * (0.5 * Math.sin(2 * Math.PI * 220 * t) + 0.3 * Math.sin(2 * Math.PI * 330 * t) + 0.2 * Math.sin(2 * Math.PI * 440 * t)) * (0.75 + 0.25 * Math.sin(2 * Math.PI * 2 * t));
}
const speechRms = Math.sqrt(mono.reduce((a, v) => a + v * v, 0) / n);
const pieces = [];
globalThis.sampleRate = 16000;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage: (m) => { if (m.samples) pieces.push({ end: globalThis.__t, sec: m.samples.length / 16000 }); } }; } };
let Cls; globalThis.registerProcessor = (_, c) => (Cls = c);
await import('../src/audio-worklet.js');
const seg = new Cls();
for (let i = 0; i + 128 <= x.length; i += 128) { globalThis.__t = (i + 128) / 16000; seg.process([[x.subarray(i, i + 128)]]); }
console.log(`${bgKind} bg=${level} (speech rms ${speechRms.toFixed(3)}): ${pieces.length} pieces ->`, pieces.map((p) => `${(p.end - p.sec).toFixed(1)}-${p.end.toFixed(1)}s`).join(', '));
