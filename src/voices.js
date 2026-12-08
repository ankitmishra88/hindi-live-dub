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

// Picks the Hindi system voice for a speaker gender: a voice of that gender if there
// is one, else the voice chosen in Settings, else any Hindi voice. `pitch` compensates
// when the voice found is of the other gender.
export async function findHindiVoice(preferred, gender = 'female') {
  const hindi = await hindiVoices();
  const chosen = hindi.find((v) => v.voiceName === preferred);
  const byGender = hindi.find((v) => voiceGender(v) === gender);
  let voice = hindi[0] || null;
  if (chosen && (voiceGender(chosen) === gender || !byGender)) voice = chosen;
  else if (byGender) voice = byGender;
  if (!voice) return { voice: null, pitch: 1 };
  const is = voiceGender(voice) || 'female';
  return { voice, pitch: is === gender ? 1 : gender === 'male' ? 0.6 : 1.5 };
}

// Speaks with the system voice; resolves with how it ended.
export async function speakSystemVoice(text, rate, settings, gender = 'female') {
  const { voice, pitch } = await findHindiVoice(settings.voiceName, gender);
  if (!voice) return { ok: false, reason: 'novoice' };
  return new Promise((resolve) => {
    chrome.tts.speak(text, {
      voiceName: voice.voiceName,
      lang: voice.lang,
      rate,
      pitch,
      enqueue: false,
      onEvent: (ev) => {
        if (['end', 'interrupted', 'cancelled', 'error'].includes(ev.type)) {
          resolve({ ok: ev.type === 'end', reason: ev.type, voice: `${voice.voiceName} (${voice.lang})` });
        }
      },
    });
  });
}
