// Free English -> Hindi translation through Google's public translate endpoints.
// These are unofficial and occasionally refuse requests, so three are tried and the
// one that last worked is used first.
const q = (text) => encodeURIComponent(text);
const endpoints = [
  {
    url: (t) => `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=hi&dt=t&q=${q(t)}`,
    parse: (d) => d[0].map((part) => part[0]).join(''),
  },
  {
    url: (t) => `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=hi&q=${q(t)}`,
    parse: (d) => (Array.isArray(d[0]) ? d[0][0] : d[0]),
  },
  {
    url: (t) => `https://translate.google.com/translate_a/single?client=at&sl=en&tl=hi&dt=t&q=${q(t)}`,
    parse: (d) => d[0].map((part) => part[0]).join(''),
  },
];
let preferred = 0;

export async function translateFree(text) {
  let lastErr;
  for (let i = 0; i < endpoints.length; i++) {
    const idx = (preferred + i) % endpoints.length;
    try {
      const res = await fetch(endpoints[idx].url(text), { redirect: 'error' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const out = String(endpoints[idx].parse(await res.json()) || '').trim();
      if (!out) throw new Error('empty reply');
      preferred = idx;
      return out;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error('Translation service did not answer (' + (lastErr?.message || lastErr) + '). It may be rate-limiting; try again in a minute.');
}
