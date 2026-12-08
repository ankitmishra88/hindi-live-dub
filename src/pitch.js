// Rough speaker pitch (fundamental frequency) of a speech piece, used to choose a
// male or female Hindi voice. Autocorrelation per 40 ms frame, median over voiced frames.
const MIN_HZ = 70;
const MAX_HZ = 350;
export const SPLIT_HZ = 165; // below: male voice, above: female voice
const KEEP_BAND = [155, 178]; // near the split, keep the previous speaker's voice

export function estimatePitch(x, sampleRate = 16000) {
  const win = Math.round(sampleRate * 0.04);
  const hop = win >> 1;
  const minLag = Math.floor(sampleRate / MAX_HZ);
  const maxLag = Math.ceil(sampleRate / MIN_HZ);
  let total = 0;
  for (let i = 0; i < x.length; i++) total += x[i] * x[i];
  const gate = Math.max(0.005, 0.4 * Math.sqrt(total / Math.max(1, x.length)));
  const found = [];
  const corr = new Float32Array(maxLag + 1);
  for (let start = 0; start + win + maxLag <= x.length; start += hop) {
    let e0 = 0;
    for (let i = 0; i < win; i++) e0 += x[start + i] * x[start + i];
    if (Math.sqrt(e0 / win) < gate) continue;
    let best = 0;
    let bestLag = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let r = 0;
      let e1 = 0;
      for (let i = 0; i < win; i++) {
        const b = x[start + i + lag];
        r += x[start + i] * b;
        e1 += b * b;
      }
      const c = r / (Math.sqrt(e0 * e1) || 1);
      corr[lag] = c;
      if (c > best) {
        best = c;
        bestLag = lag;
      }
    }
    if (best < 0.55) continue; // not clearly voiced
    // The best lag can be two or three periods long; step down while a shorter
    // period matches nearly as well.
    for (const div of [3, 2]) {
      const lag = Math.round(bestLag / div);
      if (lag < minLag) continue;
      const near = Math.max(corr[lag - 1] || 0, corr[lag], corr[lag + 1] || 0);
      if (near >= 0.88 * best) {
        bestLag = lag;
        break;
      }
    }
    found.push(sampleRate / bestLag);
  }
  if (found.length < 6) return 0; // too little voiced speech to judge
  found.sort((a, b) => a - b);
  return found[found.length >> 1];
}

// 'male' | 'female'; falls back to the previous speaker when the pitch is unknown or borderline.
export function genderFromPitch(hz, previous = '') {
  if (!hz) return previous || 'female';
  if (previous && hz >= KEEP_BAND[0] && hz <= KEEP_BAND[1]) return previous;
  return hz < SPLIT_HZ ? 'male' : 'female';
}
