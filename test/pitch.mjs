// Offline check of the pitch estimate on synthetic tones and on the test clips.
import { readFileSync } from 'node:fs';
import { estimatePitch, genderFromPitch } from '../src/pitch.js';
const tone = (hz, sec = 2) => { let ph = 0; return Float32Array.from({ length: 16000 * sec }, (_, i) => { const t = i / 16000; ph += (2 * Math.PI * hz * (1 + 0.03 * Math.sin(2 * Math.PI * 5 * t))) / 16000; return 0.2 * (0.4 * Math.sin(ph) + Math.sin(2 * ph) + 0.6 * Math.sin(3 * ph)); }); };
for (const hz of [95, 120, 150, 200, 240, 300]) { const p = estimatePitch(tone(hz)); console.log(`tone ${hz} Hz -> ${p.toFixed(0)} Hz ${genderFromPitch(p)}`); }
console.log('silence ->', estimatePitch(new Float32Array(32000)), '| noise ->', estimatePitch(Float32Array.from({ length: 32000 }, () => Math.random() * 0.2 - 0.1)));
const buf = readFileSync('test/site/two-speakers.wav');
const pcm = new Int16Array(buf.buffer, buf.byteOffset + 44, (buf.length - 44) >> 1);
const x = Float32Array.from(pcm, (v) => v / 32768);
for (const [a, b] of [[0, 4.4], [5.5, 9.3], [10.4, 13], [13.2, 16.2]]) { const p = estimatePitch(x.subarray(a * 16000, b * 16000)); console.log(`clip ${a}-${b}s -> ${p.toFixed(0)} Hz ${genderFromPitch(p)}`); }
