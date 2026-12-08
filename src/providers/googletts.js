// Free Hindi speech (MP3) from Google Translate's public voice endpoint. Unofficial,
// like the translation endpoints, so two hosts are tried.
const MAX_CHARS = 180; // the endpoint rejects long texts

const hosts = [
  (q) => `https://translate.google.com/translate_tts?ie=UTF-8&tl=hi&client=tw-ob&q=${q}`,
  (q) => `https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=hi&client=gtx&q=${q}`,
];
let preferred = 0;

// Splits at sentence ends, then commas, then spaces, so each piece fits the limit.
export function splitForSpeech(text, max = MAX_CHARS) {
  const out = [];
  let rest = text.replace(/\s+/g, ' ').trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    let cut = Math.max(head.lastIndexOf('। '), head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '));
    if (cut < max * 0.4) cut = head.lastIndexOf(', ');
    if (cut < max * 0.4) cut = head.lastIndexOf(' ');
    if (cut < 1) cut = max - 1;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

async function fetchPiece(text) {
  const q = encodeURIComponent(text);
  let lastErr;
  for (let i = 0; i < hosts.length; i++) {
    const idx = (preferred + i) % hosts.length;
    try {
      const res = await fetch(hosts[idx](q), { redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      if (!blob.size || !/audio/.test(blob.type)) throw new Error('no audio in reply');
      preferred = idx;
      return blob;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(String(lastErr?.message || lastErr));
}

// Returns one MP3 blob per piece, in speaking order.
export function fetchHindiSpeech(text) {
  return Promise.all(splitForSpeech(text).map(fetchPiece));
}
