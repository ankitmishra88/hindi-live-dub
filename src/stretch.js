// Changes the length of speech audio without changing its pitch (WSOLA: overlapping
// 30 ms windows, each placed where it lines up best with the audio before it).
// Returns a Float32Array about x.length * factor long.
export function timeStretch(x, factor, sampleRate) {
  const N = Math.round(sampleRate * 0.03) & ~1;
  const hop = N >> 1; // output hop
  const inHop = hop / factor; // input hop
  const search = Math.round(sampleRate * 0.01);
  if (x.length < N * 2) return x.slice();
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const outLen = Math.round(x.length * factor);
  const y = new Float32Array(outLen + N);
  const norm = new Float32Array(outLen + N);
  let prev = 0;
  let written = 0;
  for (let k = 0; ; k++) {
    const at = k * hop;
    if (at + N > y.length) break;
    const ideal = Math.round(k * inHop);
    let pos = ideal;
    if (k > 0) {
      // The audio that naturally followed the previous window; find the nearby
      // input position that matches it best.
      const ref = prev + hop;
      if (ref + hop <= x.length) {
        let best = -Infinity;
        for (let d = -search; d <= search; d++) {
          const p = ideal + d;
          if (p < 0 || p + N > x.length) continue;
          let c = 0;
          for (let i = 0; i < hop; i += 2) c += x[p + i] * x[ref + i];
          if (c > best) {
            best = c;
            pos = p;
          }
        }
      }
    }
    if (pos < 0 || pos + N > x.length) break;
    for (let i = 0; i < N; i++) {
      y[at + i] += x[pos + i] * win[i];
      norm[at + i] += win[i];
    }
    prev = pos;
    written = at + N;
  }
  const len = Math.min(outLen, written);
  for (let i = 0; i < len; i++) if (norm[i] > 1e-3) y[i] /= norm[i];
  return y.subarray(0, len);
}

// Removes silence at both ends (text-to-speech audio is padded), keeping 20 ms.
export function trimSilence(x, sampleRate, level = 0.01) {
  let a = 0;
  let b = x.length - 1;
  while (a < b && Math.abs(x[a]) < level) a++;
  while (b > a && Math.abs(x[b]) < level) b--;
  const pad = Math.round(sampleRate * 0.02);
  return x.subarray(Math.max(0, a - pad), Math.min(x.length, b + pad));
}
