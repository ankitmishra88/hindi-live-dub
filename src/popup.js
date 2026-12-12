import { loadSettings, saveSettings } from './settings.js';

const $ = (id) => document.getElementById(id);
const toggle = $('toggle');
const statusEl = $('status');
let state = { running: false };

function render() {
  toggle.textContent = state.running ? 'Stop · बंद करें' : 'Start · शुरू करें';
  toggle.classList.toggle('on', !!state.running);
  statusEl.className = '';
  statusEl.replaceChildren();
  const line = (text) => {
    const d = document.createElement('div');
    d.textContent = text;
    statusEl.appendChild(d);
  };
  if (state.status === 'error') {
    statusEl.className = 'error';
    line(state.detail || 'Something went wrong.');
  } else if (!state.running) {
    line('Open a video, then press Start.');
  } else if (state.status === 'loading') {
    const pct = Math.round((state.progress || 0) * 100);
    line(pct < 100 ? `Getting the speech model ready… ${pct}%` : 'Starting the speech model…');
    const p = document.createElement('progress');
    p.max = 1;
    p.value = state.progress || 0;
    statusEl.appendChild(p);
    line('First use downloads the model; later starts are quick.');
  } else if (state.status === 'starting') {
    line('Starting…');
  } else {
    line('Dubbing in Hindi · हिंदी में चल रहा है' + (state.device === 'wasm' ? ' (slow mode: no GPU)' : ''));
  }
  if (state.running && state.warning) {
    statusEl.className = 'warn';
    line(state.warning);
  }
  renderLive();
}

// Live details straight from the audio page: shows that listening is continuous
// and where sentences are lost.
let live = null;
function renderLive() {
  const el = $('live');
  el.replaceChildren();
  if (!state.running || !live || state.status === 'loading' || state.status === 'starting') return;
  const add = (text) => {
    const d = document.createElement('div');
    d.textContent = text;
    el.appendChild(d);
  };
  const bars = Math.min(8, Math.round(Math.sqrt(live.level || 0) * 14));
  add('Sound: ' + '▮'.repeat(bars) + '▯'.repeat(8 - bars) + (live.level < 0.003 ? '  (silent)' : ''));
  if (live.heard) add('Heard: ' + live.heard);
  if (live.speaker) add('Speaker: ' + live.speaker);
  const voice = { online: 'online voice', system: "computer's voice", openai: 'OpenAI voice', none: 'no voice (subtitles only)' }[live.engineNow] || '';
  add(`Pieces heard ${live.pieces} · spoken ${live.spoken} · skipped ${live.lost} · cleared by pause/jump ${live.flushes}`);
  if (voice) add('Voice: ' + voice);
  const why = { live: 'this is a live stream', 'no video': 'no video found', 'no page script': 'reload this tab once, or the site is not YouTube' }[live.refused];
  if (live.refused && why) add('Not pausing the video: ' + why);
  else if (live.holds) add(`Video paused for Hindi ${live.holds} times`);
}
async function pollLive() {
  if (state.running) {
    live = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'diag' }).catch(() => null);
    renderLive();
  }
}

async function init() {
  const s = await loadSettings();
  $('vol').value = Math.round(s.originalVolume * 100);
  $('rate').value = s.rate;
  $('subs').checked = s.subtitles;
  $('match').checked = s.matchSpeaker;
  $('timing').value = s.timing;
  $('gender').value = s.speakerVoice;
  const labels = () => {
    $('volV').textContent = $('vol').value + '%';
    // Live with matching on: the speed follows the speaker, so the slider is not used.
    const follows = $('match').checked && $('timing').value === 'live';
    $('rate').disabled = follows;
    $('rateRow').classList.toggle('off', follows);
    $('rateV').textContent = follows ? 'follows speaker' : Number($('rate').value).toFixed(2) + '×';
  };
  labels();

  const change = (patch) => {
    labels();
    saveSettings(patch);
    chrome.runtime.sendMessage({ target: 'offscreen', type: 'settings', patch }).catch(() => undefined);
  };
  $('vol').addEventListener('input', () => change({ originalVolume: $('vol').value / 100 }));
  $('rate').addEventListener('input', () => change({ rate: Number($('rate').value) }));
  $('gender').addEventListener('change', () => change({ speakerVoice: $('gender').value }));
  $('timing').addEventListener('change', () => change({ timing: $('timing').value }));
  $('match').addEventListener('change', () => change({ matchSpeaker: $('match').checked }));
  $('subs').addEventListener('change', () => change({ subtitles: $('subs').checked }));
  $('opts').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  state = (await chrome.storage.session.get('state')).state || state;
  render();
  pollLive();
  setInterval(pollLive, 1000);
  chrome.storage.session.onChanged.addListener((changes) => {
    if (changes.state) {
      state = changes.state.newValue || { running: false };
      render();
    }
  });

  toggle.addEventListener('click', async () => {
    toggle.disabled = true;
    try {
      if (state.running) {
        await chrome.runtime.sendMessage({ target: 'background', type: 'stop' });
      } else {
        const params = new URLSearchParams(location.search);
        let tabId = Number(params.get('tabId')) || null; // test hook
        if (!tabId) {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          tabId = tab?.id;
        }
        // Must be requested here, right after the click that opened this popup.
        const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
        await chrome.runtime.sendMessage({ target: 'background', type: 'start', tabId, streamId });
      }
    } catch (err) {
      state = { running: false, status: 'error', detail: String(err?.message || err) };
      render();
    } finally {
      toggle.disabled = false;
    }
  });
}

init();
