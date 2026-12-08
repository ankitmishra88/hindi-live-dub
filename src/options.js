import { loadSettings, saveSettings } from './settings.js';
import { hindiVoices, speakSystemVoice, SAMPLE_HINDI } from './voices.js';
import { fetchHindiSpeech } from './providers/googletts.js';

const $ = (id) => document.getElementById(id);
const textFields = ['whisperModel', 'voiceEngine', 'voiceName', 'openaiKey', 'sttModel', 'translateModel', 'ttsModel', 'ttsVoice'];

async function init() {
  const s = await loadSettings();
  const voices = await hindiVoices();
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

  $('test').addEventListener('click', async () => {
    const out = $('testResult');
    const current = { ...s, voiceName: $('voiceName').value, voiceEngine: $('voiceEngine').value };
    try {
      if (current.voiceEngine === 'online') {
        out.textContent = 'Fetching the online voice…';
        for (const blob of await fetchHindiSpeech(SAMPLE_HINDI)) {
          const a = new Audio(URL.createObjectURL(blob));
          out.textContent = 'Playing the online voice…';
          await new Promise((res, rej) => {
            a.onended = res;
            a.onerror = () => rej(new Error('could not play the audio'));
            a.play().catch(rej);
          });
        }
        out.textContent = 'Online voice finished.';
      } else {
        out.textContent = "Speaking with the computer's voice…";
        const t0 = Date.now();
        const r = await speakSystemVoice(SAMPLE_HINDI, 1, current);
        const sec = ((Date.now() - t0) / 1000).toFixed(1);
        out.textContent =
          r.reason === 'novoice'
            ? 'No Hindi voice is installed on this computer.'
            : `Used ${r.voice}; it ${r.ok ? 'finished' : 'stopped: ' + r.reason} after ${sec} s.` +
              (r.ok && sec < 3 ? ' That is too fast for this sentence: this voice is probably not reading Hindi.' : '');
      }
    } catch (err) {
      out.textContent = 'Failed: ' + String(err?.message || err);
    }
  });

  $('save').addEventListener('click', async () => {
    const patch = { mode: document.querySelector('input[name=mode]:checked').value };
    for (const id of textFields) patch[id] = $(id).value.trim();
    await saveSettings(patch);
    $('saved').textContent = 'Saved';
    setTimeout(() => ($('saved').textContent = ''), 1500);
  });
}

init();
