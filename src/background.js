import { loadSettings } from './settings.js';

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

const MALE = /neel|rishi|hemant|madhur|ravi|\bmale\b|पुरुष/i;
const FEMALE = /lekha|kiyara|swara|kalpana|heera|female|महिला/i;
function voiceGender(v) {
  if (v.gender === 'male' || v.gender === 'female') return v.gender;
  if (FEMALE.test(v.voiceName)) return 'female';
  if (MALE.test(v.voiceName)) return 'male';
  return '';
}

// Picks the Hindi voice: the one chosen in Settings, else one of the wanted gender,
// else any Hindi voice. `matched` says whether the gender wish was met.
async function findHindiVoice(preferred, gender = 'female') {
  const voices = await chrome.tts.getVoices();
  const hindi = voices.filter((v) => (v.lang || '').toLowerCase().startsWith('hi'));
  const chosen = hindi.find((v) => v.voiceName === preferred);
  if (chosen) return { voice: chosen, matched: true };
  const byGender = hindi.find((v) => voiceGender(v) === gender);
  if (byGender) return { voice: byGender, matched: true };
  return { voice: hindi[0] || null, matched: gender === 'female' };
}

async function stop(statusPatch = { status: 'stopped', detail: '' }) {
  const state = await getState();
  chrome.tts.stop();
  if (await hasOffscreen()) {
    await toOffscreen({ type: 'stop' });
    await chrome.offscreen.closeDocument().catch(() => undefined);
  }
  toTab(state.tabId, { type: 'clear' });
  await setState({ running: false, progress: null, ...statusPatch });
}

async function start(tabId, streamId) {
  await stop();
  const settings = await loadSettings();
  let warning = '';
  if (settings.mode === 'free' && !(await findHindiVoice(settings.voiceName)).voice) {
    warning = 'novoice';
  }
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK', 'WORKERS'],
    justification: 'Capture the tab audio, recognise the speech and play the Hindi dub.',
  });
  await setState({ running: true, tabId, status: 'starting', detail: '', warning, device: '', progress: null });
  await toOffscreen({ type: 'start', streamId, settings });
}

async function speak(text, rate, sendResponse) {
  const settings = await loadSettings();
  const { voice, matched } = await findHindiVoice(settings.voiceName, settings.voiceGender);
  if (!voice) {
    sendResponse({ ok: false, reason: 'novoice' });
    return;
  }
  chrome.tts.speak(text, {
    voiceName: voice.voiceName,
    lang: voice.lang,
    rate,
    // No voice of the wanted gender installed: lower the pitch for a deeper, male-like sound.
    pitch: matched ? 1 : 0.6,
    enqueue: false,
    onEvent: (ev) => {
      if (['end', 'interrupted', 'cancelled', 'error'].includes(ev.type)) {
        sendResponse({ ok: ev.type === 'end', reason: ev.type });
      }
    },
  });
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
      setState({ warning: 'fallback', warningDetail: msg.detail });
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
    case 'tts-speak':
      speak(msg.text, msg.rate, sendResponse);
      return true;
    case 'flush':
      // From the content script: the viewer paused, seeked or changed video.
      getState().then((state) => {
        if (!state.running || sender.tab?.id !== state.tabId) return;
        chrome.tts.stop();
        toOffscreen({ type: 'flush' });
        toTab(state.tabId, { type: 'clear' });
      });
      return;
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const state = await getState();
  if (state.running && state.tabId === tabId) stop();
});
