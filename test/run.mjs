import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
const root = path.resolve('test/site');
const srv = http.createServer((q, r) => {
  const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  try { const b = readFileSync(f); r.writeHead(200, {'content-type': f.endsWith('.html') ? 'text/html' : 'audio/wav', 'accept-ranges':'bytes'}); r.end(b); } catch { r.writeHead(404); r.end(); }
}).listen(80);
const ext = path.resolve('extension');
const launch = async (extra = []) => {
  const dir = '/tmp/claude-0/s/078555850359/scratchpad/profile';
  rmSync(dir, { recursive: true, force: true });
  return chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, ignoreDefaultArgs: ['--mute-audio'],
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required', ...extra] });
};
let ctx = await launch();
let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
const id = sw.url().split('/')[2];
await ctx.close();
ctx = await launch([`--allowlisted-extension-id=${id}`]);
sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const t0 = Date.now();
// record tts requests and subtitle messages in the service worker
await sw.evaluate(([NOVOICE, VOICES, GENDER]) => {
  if (GENDER) chrome.storage.local.set({ voiceGender: GENDER });
  self.__tts = []; self.__subs = []; self.__stops = 0;
  const speak = chrome.tts.speak.bind(chrome.tts);
  chrome.tts.speak = (text, opts) => { self.__tts.push({ text, rate: opts.rate, voice: opts.voiceName, pitch: opts.pitch }); setTimeout(() => opts.onEvent({ type: 'end' }), 1500); };
  if (!NOVOICE) chrome.tts.getVoices = async () => JSON.parse(VOICES);
  const stop = chrome.tts.stop.bind(chrome.tts); chrome.tts.stop = () => { self.__stops++; stop(); };
  chrome.runtime.onMessage.addListener((m) => { if (m.type === 'subtitle') self.__subs.push(m.hindi + ' | ' + m.english); });
}, [!!process.env.NOVOICE, process.env.VOICES || '[{"voiceName":"Lekha","lang":"hi-IN"}]', process.env.GENDER || '']);
const page = await ctx.newPage();
page.on('console', (m) => log('page:', m.text()));
await page.goto('http://localhost/');
const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
await new Promise(r=>setTimeout(r,1500)); console.log('tabs', JSON.stringify(await sw.evaluate(async () => (await chrome.tabs.query({})).map(t => ({id:t.id, active:t.active, audible:t.audible, idx:t.index, muted:t.mutedInfo})))), 'chosen', tabId);
const popup = await ctx.newPage();
popup.on('console', (m) => log('popup:', m.text()));
await popup.goto(`chrome-extension://${id}/popup.html?tabId=${tabId}`);
await popup.click('#toggle');
ctx.on('page', (p) => p.on('console', (m) => log('ctx:', m.text())));
let last = '';
for (let i = 0; i < 150; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  const st = await sw.evaluate(async () => ({ state: (await chrome.storage.session.get('state')).state, tts: self.__tts.length, subs: self.__subs.length }));
  if (0) log('diag', JSON.stringify(await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'diag' }).catch((e) => String(e)))), 'video t', await page.evaluate(() => [v.currentTime, v.paused, v.readyState]));
  if (i > 45) break;
  if (st.state?.status === 'running' && !globalThis.played) { globalThis.played = true; await page.evaluate(() => document.getElementById('v').play()); }
  const s = JSON.stringify(st);
  if (s !== last) { log(s); last = s; }
  if (st.tts >= 2) break;
}
log('LOG', JSON.stringify((await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'diag' }))).log, null, 1));
log('TTS', JSON.stringify(await sw.evaluate(() => self.__tts), null, 1));
log('SUBS', JSON.stringify(await sw.evaluate(() => self.__subs), null, 1));
await page.bringToFront();
log('overlay:', await page.evaluate(() => { const b = document.querySelector('#hld-subtitle'); return b ? { cls: b.className, parent: b.parentElement.id, text: b.textContent } : null; }));
await page.screenshot({ path: 'test/overlay.png' });
// volume slider -> gain
await popup.bringToFront();
await popup.fill('#vol', '40'); await popup.dispatchEvent('#vol', 'input');
log('gain now', (await sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'diag' }))).gain, 'popup status:', JSON.stringify(await popup.innerText('#status')));
log('stored volume', await sw.evaluate(async () => (await chrome.storage.local.get('originalVolume')).originalVolume));
// pause -> flush
const before = await sw.evaluate(() => self.__stops);
await page.evaluate(() => { const v = document.getElementById('v'); v.currentTime = 2; });
await new Promise((r) => setTimeout(r, 800));
log('tts.stop calls after pause:', (await sw.evaluate(() => self.__stops)) - before, 'overlay cls:', await page.evaluate(() => document.querySelector('#hld-subtitle')?.className));
// stop
await popup.click('#toggle');
await new Promise((r) => setTimeout(r, 1000));
log('after stop', JSON.stringify(await sw.evaluate(async () => ({ state: (await chrome.storage.session.get('state')).state, off: (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length }))));
log('popup text:', await popup.innerText('body'));
await ctx.close(); srv.close();
