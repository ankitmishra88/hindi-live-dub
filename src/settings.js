export const DEFAULTS = {
  mode: 'free', // 'free' | 'openai'
  originalVolume: 0.15,
  rate: 1.1,
  subtitles: true,
  whisperModel: 'onnx-community/whisper-base.en',
  voiceEngine: 'online', // 'online' (Google voice) | 'system' (operating system voice)
  voiceName: '',
  timing: 'pause', // 'pause' (pause the video while the Hindi is spoken) | 'live' (video keeps playing)
  matchSpeaker: true, // fit each Hindi sentence to the original's length and pitch
  speakerVoice: 'auto', // 'auto' (male or female voice by the speaker's pitch) | 'female' | 'male'
  openaiKey: '',
  sttModel: 'gpt-transcribe',
  translateModel: 'gpt-6-luna',
  ttsModel: 'gpt-4o-mini-tts',
  ttsVoice: 'marin',
  simulateVoiceOutage: false, // test only: makes the online voice fail
};

export async function loadSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...stored };
}

export function saveSettings(patch) {
  return chrome.storage.local.set(patch);
}
