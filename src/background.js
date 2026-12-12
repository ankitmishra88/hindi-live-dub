import { loadSettings } from './settings.js';
import { hindiVoices, voiceGender, speakSystemVoice } from './voices.js';

const OFFSCREEN_URL = 'offscreen.html';

async function getState() {
  return (await chrome.storage.session.get('state')).state || { running: false };
}
// State updates arrive in bursts (download progress, errors, stop); run them one
// at a time so a late update cannot overwrite a newer one.
let stateChain = Promise.resolve();
function setState(patch) {
  stateChain = stateChain.then(async () => {
    const cur = await getState();
    const next = { ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) };
    await chrome.storage.session.set({ state: next });
    return next;
  });
  return stateChain;
}
async function hasOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  return ctx.length > 0;
}
function toOffscreen(msg) {
  return chrome.runtime.sendMessage({ target: 'offscreen', ...msg }).catch(() => undefined);
}
function toTab(tabId, msg) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, msg).catch(() => undefined);
}

async function stop(statusPatch = { status: 'stopped', detail: '' }) {
  const state = await getState();
  chrome.tts.stop();
  if (await hasOffscreen()) {
    await toOffscreen({ type: 'stop' });
    await chrome.offscreen.closeDocument().catch(() => undefined);
  }
  toTab(state.tabId, { type: 'release' });
  toTab(state.tabId, { type: 'clear' });
  await setState({ running: false, progress: null, ...statusPatch });
}

async function start(tabId, streamId) {
  await stop();
  const settings = await loadSettings();
  const hindi = await hindiVoices();
  settings.voiceInfo = { any: hindi.length > 0, male: hindi.some((v) => voiceGender(v) === 'male') };
  let warning = '';
  if (settings.mode === 'free' && settings.voiceEngine === 'system' && !hindi.length) {
    warning = 'No Hindi voice is installed on this computer, so the online Hindi voice is used. To add one on macOS: System Settings → Accessibility → Spoken Content → System Voice → Manage Voices → Hindi.';
  }
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK', 'WORKERS'],
    justification: 'Capture the tab audio, recognise the speech and play the Hindi dub.',
  });
  await setState({ running: true, tabId, status: 'starting', detail: '', warning, device: '', progress: null });
  await toOffscreen({ type: 'start', streamId, settings });
}

async function speak(text, rate, gender, sendResponse) {
  sendResponse(await speakSystemVoice(text, rate, await loadSettings(), gender));
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'background') return;
  switch (msg.type) {
    case 'start':
      start(msg.tabId, msg.streamId).then(
        () => sendResponse({ ok: true }),
        (err) => {
          stop({ status: 'error', detail: String(err?.message || err) });
          sendResponse({ ok: false });
        }
      );
      return true;
    case 'stop':
      stop().then(() => sendResponse({ ok: true }));
      return true;
    case 'status':
      setState((state) => {
        if (!state.running) return {};
        const patch = { status: msg.status, detail: msg.detail || '' };
        patch.progress = msg.status === 'loading' ? msg.progress ?? state.progress : null;
        return patch;
      });
      return;
    case 'device':
      setState({ device: msg.device });
      return;
    case 'voice-fallback':
      setState({ warning: msg.detail });
      return;
    case 'failed':
      stateChain.then(() => getState()).then((state) => stop({ status: 'error', detail: state.detail }));
      return;
    case 'ended':
      stop();
      return;
    case 'subtitle':
      getState().then((state) => toTab(state.tabId, msg));
      return;
    case 'hold':
      // Ask the page to pause its video; answers { ok: false } where that is not possible.
      getState()
        .then((state) => chrome.tabs.sendMessage(state.tabId, { type: 'hold' }))
        .then((reply) => sendResponse(reply || { ok: false, reason: 'no reply' }), () => sendResponse({ ok: false, reason: 'no page script' }));
      return true;
    case 'unhold':
      // The viewer resumed the video themselves during our pause.
      toOffscreen({ type: 'unhold' });
      return;
    case 'release':
      getState().then((state) => toTab(state.tabId, { type: 'release' }));
      return;
    case 'tts-speak':
      speak(msg.text, msg.rate, msg.gender, sendResponse);
      return true;
    case 'flush':
      // From the content script: the viewer paused, seeked or changed video.
      getState().then((state) => {
        if (!state.running || sender.tab?.id !== state.tabId) return;
        chrome.tts.stop();
        toOffscreen({ type: 'flush', reason: msg.reason });
        toTab(state.tabId, { type: 'clear' });
      });
      return;
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const state = await getState();
  if (state.running && state.tabId === tabId) stop();
});
