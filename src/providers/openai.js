const BASE = 'https://api.openai.com/v1';

async function check(res) {
  if (res.ok) return res;
  let detail = '';
  try {
    detail = (await res.json()).error?.message || '';
  } catch {}
  if (res.status === 401) throw new Error('OpenAI rejected the API key. Check it in Settings.');
  throw new Error(`OpenAI error ${res.status}${detail ? ': ' + detail : ''}`);
}

function wavBlob(samples, sampleRate = 16000) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export async function transcribe(samples, s) {
  const form = new FormData();
  form.append('file', wavBlob(samples), 'speech.wav');
  form.append('model', s.sttModel);
  const res = await check(
    await fetch(BASE + '/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + s.openaiKey },
      body: form,
    })
  );
  return ((await res.json()).text || '').trim();
}

export async function translate(text, previous, s) {
  const res = await check(
    await fetch(BASE + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + s.openaiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: s.translateModel,
        messages: [
          {
            role: 'system',
            content:
              'You translate a live English video transcript into Hindi for a voice dub. ' +
              'The transcript arrives in short fragments that may start or end mid-sentence. ' +
              'Translate only the current fragment into natural, everyday spoken Hindi in Devanagari script. ' +
              'Keep names and technical terms that Hindi speakers normally say in English. ' +
              'Reply with the Hindi translation only.',
          },
          {
            role: 'user',
            content:
              (previous ? `Previous fragment (context only, do not translate): ${previous}\n\n` : '') +
              `Current fragment: ${text}`,
          },
        ],
      }),
    })
  );
  return ((await res.json()).choices?.[0]?.message?.content || '').trim();
}

// 'marin' is the default (female) voice; for a male speaker, when the name was not
// changed in Settings, use the male-sounding 'cedar' instead.
function voiceFor(s, gender) {
  return gender === 'male' && s.ttsVoice === 'marin' ? 'cedar' : s.ttsVoice;
}

export async function speech(text, s, gender = 'female') {
  const res = await check(
    await fetch(BASE + '/audio/speech', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + s.openaiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: s.ttsModel, voice: voiceFor(s, gender), input: text, response_format: 'mp3' }),
    })
  );
  return res.blob();
}
