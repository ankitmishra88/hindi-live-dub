// Finding a Hindi voice among the operating system's voices (chrome.tts).
export const SAMPLE_HINDI = 'नमस्ते, यह हिंदी आवाज़ की जाँच है। अगर आप यह वाक्य साफ़ सुन पा रहे हैं, तो आवाज़ ठीक काम कर रही है।';

const MALE = /neel|rishi|hemant|madhur|ravi|\bmale\b|पुरुष/i;
const FEMALE = /lekha|kiyara|swara|kalpana|heera|female|महिला/i;
export function voiceGender(v) {
  if (v.gender === 'male' || v.gender === 'female') return v.gender;
  if (FEMALE.test(v.voiceName)) return 'female';
  if (MALE.test(v.voiceName)) return 'male';
  return '';
}

export async function hindiVoices() {
  const voices = await chrome.tts.getVoices();
  return voices.filter((v) => (v.lang || '').toLowerCase().startsWith('hi'));
}

// Picks the Hindi voice: the one chosen in Settings, else one of the wanted gender,
// else any Hindi voice. `matched` says whether the gender wish was met.
export async function findHindiVoice(preferred, gender = 'female') {
  const hindi = await hindiVoices();
  const chosen = hindi.find((v) => v.voiceName === preferred);
  if (chosen) return { voice: chosen, matched: true };
  const byGender = hindi.find((v) => voiceGender(v) === gender);
  if (byGender) return { voice: byGender, matched: true };
  return { voice: hindi[0] || null, matched: gender === 'female' };
}

// Speaks with the system voice; resolves with how it ended.
export async function speakSystemVoice(text, rate, settings) {
  const { voice, matched } = await findHindiVoice(settings.voiceName, settings.voiceGender);
  if (!voice) return { ok: false, reason: 'novoice' };
  return new Promise((resolve) => {
    chrome.tts.speak(text, {
      voiceName: voice.voiceName,
      lang: voice.lang,
      rate,
      // No voice of the wanted gender installed: lower the pitch for a deeper, male-like sound.
      pitch: matched ? 1 : 0.6,
      enqueue: false,
      onEvent: (ev) => {
        if (['end', 'interrupted', 'cancelled', 'error'].includes(ev.type)) {
          resolve({ ok: ev.type === 'end', reason: ev.type, voice: `${voice.voiceName} (${voice.lang})` });
        }
      },
    });
  });
}
