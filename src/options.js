import { loadSettings, saveSettings } from './settings.js';

const $ = (id) => document.getElementById(id);
const textFields = ['whisperModel', 'voiceName', 'openaiKey', 'sttModel', 'translateModel', 'ttsModel', 'ttsVoice'];

async function init() {
  const s = await loadSettings();
  const voices = (await chrome.tts.getVoices()).filter((v) => (v.lang || '').toLowerCase().startsWith('hi'));
  for (const v of voices) {
    const o = document.createElement('option');
    o.value = v.voiceName;
    o.textContent = `${v.voiceName} (${v.lang})`;
    $('voiceName').appendChild(o);
  }
  $('voiceHint').textContent = voices.length
    ? ''
    : 'No Hindi voice found on this computer. On macOS: System Settings → Accessibility → Spoken Content → System Voice → Manage Voices → Hindi, then restart the browser.';
  for (const id of textFields) $(id).value = s[id];
  document.querySelector(`input[name=mode][value=${s.mode}]`).checked = true;

  $('save').addEventListener('click', async () => {
    const patch = { mode: document.querySelector('input[name=mode]:checked').value };
    for (const id of textFields) patch[id] = $(id).value.trim();
    await saveSettings(patch);
    $('saved').textContent = 'Saved';
    setTimeout(() => ($('saved').textContent = ''), 1500);
  });
}

init();
