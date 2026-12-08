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
  if (state.running && state.warning === 'fallback') {
    statusEl.className = 'warn';
    line('The OpenAI voice did not work, so the computer\'s Hindi voice is used instead. ' + (state.warningDetail || ''));
  }
  if (state.running && state.warning === 'novoice') {
    statusEl.className = 'warn';
    line('No Hindi voice is installed, so only subtitles are shown. On macOS: System Settings → Accessibility → Spoken Content → System Voice → Manage Voices → Hindi.');
  }
}

async function init() {
  const s = await loadSettings();
  $('vol').value = Math.round(s.originalVolume * 100);
  $('rate').value = s.rate;
  $('subs').checked = s.subtitles;
  $('gender').value = s.voiceGender;
  const labels = () => {
    $('volV').textContent = $('vol').value + '%';
    $('rateV').textContent = Number($('rate').value).toFixed(2) + '×';
  };
  labels();

  const change = (patch) => {
    labels();
    saveSettings(patch);
    chrome.runtime.sendMessage({ target: 'offscreen', type: 'settings', patch }).catch(() => undefined);
  };
  $('vol').addEventListener('input', () => change({ originalVolume: $('vol').value / 100 }));
  $('rate').addEventListener('input', () => change({ rate: Number($('rate').value) }));
  $('gender').addEventListener('change', () => change({ voiceGender: $('gender').value }));
  $('subs').addEventListener('change', () => change({ subtitles: $('subs').checked }));
  $('opts').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  state = (await chrome.storage.session.get('state')).state || state;
  render();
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
