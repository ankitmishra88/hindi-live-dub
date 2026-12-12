// End-to-end test in headless Chromium. Build first with: node build.mjs --test
// Scenarios (env SCENARIO): online (default) | online-fail | system | system-fast | events | events-live | speakers | speakers-system
//   pause | pause-live | pause-userplay | pause-jump | pause-novoice
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const scenario = process.env.SCENARIO || 'online';
const root = path.resolve('test/site');
const srv = http.createServer((q, r) => {
  const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  try {
    const b = readFileSync(f);
    const type = f.endsWith('.html') ? 'text/html' : 'audio/wav';
    if (q.url.includes('live=1')) {
      // No length and no ranges: the browser reports an infinite duration, like a live broadcast.
      r.writeHead(200, { 'content-type': type });
      r.end(b);
    } else if (q.headers.range) {
      const m = /bytes=(\d*)-(\d*)/.exec(q.headers.range);
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), b.length - 1) : b.length - 1;
      r.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${b.length}`, 'content-length': end - start + 1 });
      r.end(b.subarray(start, end + 1));
    } else {
      r.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': b.length });
      r.end(b);
    }
  } catch {
    r.writeHead(404);
    r.end();
  }
}).listen(80);
const ext = path.resolve('extension');
const launch = async (extra = []) => {
  const dir = (process.env.TMPDIR || '/tmp') + '/hld-profile';
  rmSync(dir, { recursive: true, force: true });
  return chromium.launchPersistentContext(dir, {
    channel: 'chromium',
    headless: true,
    ignoreDefaultArgs: ['--mute-audio'],
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required', ...extra],
  });
};
let ctx = await launch();
let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
const id = sw.url().split('/')[2];
await ctx.close();
ctx = await launch([`--allowlisted-extension-id=${id}`]); // lets the test capture a tab without a toolbar click
sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Stand-in for the operating system voice: records requests, "finishes" after ttsMs.
await sw.evaluate(async ([settings, ttsMs, twoVoices]) => {
  await chrome.storage.local.set(settings);
  self.__tts = [];
  chrome.tts.speak = (text, opts) => {
    self.__tts.push({ text, voice: opts.voiceName, pitch: opts.pitch });
    setTimeout(() => opts.onEvent({ type: 'end' }), ttsMs);
  };
  chrome.tts.getVoices = async () => (settings.simulateVoiceOutage && settings.timing === 'pause' ? [] : [{ voiceName: 'Lekha', lang: 'hi-IN' }, ...(twoVoices ? [{ voiceName: 'Neel', lang: 'hi-IN' }] : [])]);
}, [{ voiceEngine: scenario.startsWith('system') || scenario === 'speakers-system' ? 'system' : 'online', simulateVoiceOutage: scenario === 'online-fail' || scenario === 'pause-novoice', timing: scenario.startsWith('pause') ? 'pause' : 'live' }, scenario === 'system-fast' ? 60 : 1500, scenario === 'speakers-system']);

const page = await ctx.newPage();
await page.goto('http://localhost/');
if (scenario.startsWith('speakers')) await page.evaluate(() => { document.getElementById('v').src = 'two-speakers.wav'; });
if (scenario === 'events-live' || scenario === 'pause-live') await page.evaluate(() => { document.getElementById('v').src = 'jfk.wav?live=1'; });
const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
const popup = await ctx.newPage();
await popup.goto(`chrome-extension://${id}/popup.html?tabId=${tabId}`);
await popup.click('#toggle');
const state = () => sw.evaluate(async () => (await chrome.storage.session.get('state')).state);
const diag = () => sw.evaluate(() => chrome.runtime.sendMessage({ target: 'offscreen', type: 'diag' }).catch(() => null));
for (let i = 0; i < 120 && (await state())?.status !== 'running'; i++) await sleep(500);
log('ready:', JSON.stringify(await state()));

const playClip = async () => {
  await page.evaluate(() => { const v = document.getElementById('v'); v.currentTime = 0; return v.play(); });
  await page.waitForFunction(() => document.getElementById('v').ended, null, { timeout: 40000 });
};
const drain = async () => { for (let i = 0; i < 40; i++) { await sleep(500); const d = await diag(); if (d && !d.pending && !d.queued && d.spoken + d.lost >= d.pieces - 1) break; } await sleep(1500); };

if (scenario.startsWith('pause')) {
  // Sample what the video and the Hindi voice are doing every 100 ms.
  const v = () => page.evaluate(() => { const v = document.getElementById('v'); return { paused: v.paused, ended: v.ended, t: +v.currentTime.toFixed(2) }; });
  await page.evaluate(() => document.getElementById('v').play());
  const start = Date.now();
  let both = 0, speakingSamples = 0, speakingWhilePlaying = 0, pausedSamples = 0, acted = false, afterAct = null;
  let ended = false;
  while (Date.now() - start < 70000) {
    await sleep(100);
    const [vid, d] = await Promise.all([v(), diag()]);
    if (!d) break;
    if (d.speakingNow) { speakingSamples++; if (vid.paused) both++; else speakingWhilePlaying++; }
    if (vid.paused && !vid.ended) pausedSamples++;
    if (!acted && d.holding && vid.paused && scenario === 'pause-userplay') { acted = true; await page.evaluate(() => document.getElementById('v').play()); await sleep(400); afterAct = { ...(await v()), holding: (await diag()).holding }; }
    if (!acted && d.holding && vid.paused && d.speakingNow && scenario === 'pause-jump') { acted = true; await page.evaluate(() => { document.getElementById('v').currentTime += 4; }); await sleep(900); const dd = await diag(); afterAct = { ...(await v()), holding: dd.holding, speakingNow: dd.speakingNow, flushes: dd.flushes }; }
    if (vid.ended && !d.holding && !d.pending && !d.queued && !d.speakingNow) { ended = true; break; }
  }
  const d = await diag();
  log(`video reached its end: ${ended}, took ${((Date.now() - start) / 1000).toFixed(1)} s for an 11 s clip`);
  log(`holds ${d.holds}, refused "${d.refused}", pieces ${d.pieces}, spoken ${d.spoken}, lost ${d.lost}, cleared ${d.flushes}`);
  log(`while Hindi was playing: video paused in ${both} samples, playing in ${speakingWhilePlaying} samples`);
  if (afterAct) log('right after the viewer acted:', JSON.stringify(afterAct));
  log('log:\n  ' + d.log.join('\n  '));
  await popup.bringToFront();
  await sleep(1200);
  log('popup live:\n' + (await popup.innerText('#live')));
} else if (scenario.startsWith('events')) {
  const flushes = async () => (await diag()).flushes;
  const fire = (fn) => page.evaluate(fn);
  await page.evaluate(() => document.getElementById('v').play());
  await sleep(1500);
  const r = {};
  const dur0 = await page.evaluate(() => document.getElementById('v').duration);
  let base = await flushes();
  await fire(() => { const v = document.getElementById('v'); v.pause(); setTimeout(() => v.play(), 150); });
  await sleep(1200); r['short pause blip'] = (await flushes()) - base; base = await flushes();
  await fire(() => { const v = document.getElementById('v'); v.currentTime += 1; });
  await sleep(1200); r['1 s jump'] = (await flushes()) - base; base = await flushes();
  await fire(() => { const v = document.getElementById('v'); v.currentTime = 0.5; });
  await sleep(1200); r['jump back'] = (await flushes()) - base; base = await flushes();
  await fire(() => { const v = document.getElementById('v'); v.currentTime += 6; });
  await sleep(1200); r['6 s jump'] = (await flushes()) - base; base = await flushes();
  await fire(() => document.getElementById('v').pause());
  await sleep(1200); r['real pause'] = (await flushes()) - base;
  log(`duration at start: ${dur0}; flush counts (expected ${scenario === 'events' ? '0,0,1,1,1' : '0,0,0,0,1'}):`, JSON.stringify(r));
} else {
  await playClip();
  await drain();
  if (scenario === 'system-fast') { await playClip(); await drain(); }
  const d = await diag();
  log('diag:', JSON.stringify({ ...d, log: undefined }));
  log('log:\n  ' + d.log.join('\n  '));
  log('system-voice requests:', JSON.stringify(await sw.evaluate(() => self.__tts.map((t) => `${t.voice} pitch ${t.pitch}: ${t.text.slice(0, 30)}`))));
  log('state warning:', (await state()).warning || '(none)');
  await page.bringToFront();
  log('overlay:', await page.evaluate(() => { const b = document.querySelector('#hld-subtitle'); return b && `[${b.className}] ${b.textContent}`; }));
  await popup.bringToFront();
  await sleep(1200);
  log('popup:\n' + (await popup.innerText('#status')) + '\n' + (await popup.innerText('#live')));
  await popup.screenshot({ path: 'test/popup.png' });
}
await popup.bringToFront();
await popup.click('#toggle');
await sleep(800);
log('after stop running =', (await state()).running);
await ctx.close();
srv.close();
