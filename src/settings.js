export const DEFAULTS = {
  mode: 'free', // 'free' | 'openai'
  originalVolume: 0.15,
  rate: 1.1,
  subtitles: true,
  whisperModel: 'onnx-community/whisper-base.en',
  voiceName: '',
  voiceGender: 'female', // 'female' | 'male'
  openaiKey: '',
  sttModel: 'gpt-transcribe',
  translateModel: 'gpt-6-luna',
  ttsModel: 'gpt-4o-mini-tts',
  ttsVoice: 'marin',
};

export async function loadSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...stored };
}

export function saveSettings(patch) {
  return chrome.storage.local.set(patch);
}
