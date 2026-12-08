import { translateFree } from './translate.js';
import * as openai from './providers/openai.js';
import { fetchHindiSpeech } from './providers/googletts.js';

const MAX_LAG_MS = 12000; // pieces older than this are dropped instead of spoken
const MAX_PENDING = 3; // recognition backlog limit
const GPU_START_LIMIT_MS = 45000;

let settings = null;
let stream = null;
let playCtx = null;
let gain = null;
let anaCtx = null;
let segmenter = null;
let worker = null;
let generation = 0; // bumped on flush/stop; in-flight work from older generations is discarded
let pending = []; // audio pieces waiting for recognition
let recognising = false;
let ttsQueue = [];
let speaking = false;
let currentAudio = null;
let openaiVoiceFailed = false;
let onlineFailedAt = 0; // when the online voice last failed (retried after a minute)
let systemSuspect = 0; // system-voice utterances in a row that ended implausibly fast
let systemBroken = false;
let previousEnglish = '';
let nextId = 1;
const waiters = new Map();
const diag = { level: 0, ticks: 0, pieces: 0, spoken: 0, lost: 0, flushes: 0, heard: '', engine: '', log: [] };
function note(text) {
  diag.log.push(text);
  if (diag.log.length > 30) diag.log.shift();
}

function send(msg) {
  return chrome.runtime.sendMessage({ target: 'background', ...msg }).catch(() => undefined);
}
function status(state, detail = '', extra = {}) {
  send({ type: 'status', status: state, detail, ...extra });
}

// ---------- speech recognition ----------

function startWorker(model, forceWasm = false) {
  worker = new Worker(new URL('./stt-worker.js', import.meta.url), { type: 'module' });
  const w = worker;
  let slowTimer = null;
  const ready = new Promise((resolve, reject) => {
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') {
        status('loading', '', { progress: m.total ? m.loaded / m.total : 0 });
      } else if (m.type === 'stage' && m.stage === 'warmup') {
        status('loading', '', { progress: 1 });
        if (m.device === 'webgpu') {
          // A GPU that needs this long to start would never keep up with live speech.
          slowTimer = setTimeout(() => {
            w.terminate();
            resolve(startWorker(model, true));
          }, GPU_START_LIMIT_MS);
        }
      } else if (m.type === 'ready') {
        clearTimeout(slowTimer);
        resolve(m.device);
      } else if (m.type === 'load-failed') {
        clearTimeout(slowTimer);
        w.terminate();
        if (m.device === 'webgpu' && !forceWasm) {
          resolve(startWorker(model, true)); // GPU start failed: retry on the CPU
        } else {
          reject(new Error('Could not start speech recognition: ' + m.message));
        }
      } else if (m.type === 'result' || m.type === 'error') {
        const waiter = waiters.get(m.id);
        if (!waiter) return;
        waiters.delete(m.id);
        m.type === 'result' ? waiter.resolve(m.text) : waiter.reject(new Error(m.message));
      }
    };
    w.onerror = (e) => reject(new Error(e.message || 'Speech recognition worker failed to start'));
  });
  w.postMessage({ type: 'load', model, forceWasm });
  return ready;
}

function transcribeLocal(samples) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiters.set(id, { resolve, reject });
    worker.postMessage({ type: 'transcribe', id, samples }, [samples.buffer]);
  });
}

// Whisper emits tags like [MUSIC] or (applause) for non-speech; remove them.
function cleanTranscript(text) {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)|♪[^♪]*♪|♪/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function pumpRecognition() {
  if (recognising) return;
  recognising = true;
  while (pending.length) {
    const piece = pending.shift();
    const gen = generation;
    const t0 = Date.now();
    piece.sec = piece.samples.length / 16000;
    try {
      const raw =
        settings.mode === 'openai'
          ? await openai.transcribe(piece.samples, settings)
          : await transcribeLocal(piece.samples);
      const english = cleanTranscript(raw);
      note(`${piece.sec.toFixed(1)}s audio, recognised in ${Date.now() - t0}ms: "${raw}"`);
      // A lone "you" is what Whisper typically invents for noise or music.
      if (gen !== generation || !/[a-z0-9]/i.test(english) || /^you\W*$/i.test(english)) continue;
      const hindi =
        settings.mode === 'openai'
          ? await openai.translate(english, previousEnglish, settings)
          : await translateFree(english);
      if (gen !== generation || !hindi) continue;
      previousEnglish = english;
      diag.heard = english;
      const item = { english, hindi, t: piece.t };
      if (engine() === 'online' && !settings.simulateVoiceOutage) {
        // Fetch the audio now so it is ready when the previous sentence finishes.
        item.audio = fetchHindiSpeech(hindi);
        item.audio.catch(() => undefined);
      }
      ttsQueue.push(item);
      pumpSpeech();
    } catch (err) {
      note('error: ' + String(err?.message || err));
      if (gen === generation) status('error', String(err?.message || err));
    }
  }
  recognising = false;
}

// ---------- Hindi voice ----------

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function warn(text) {
  note('warning: ' + text);
  send({ type: 'voice-fallback', detail: text });
}

// Which voice speaks the next sentence.
function engine() {
  if (settings.mode === 'openai' && !openaiVoiceFailed) return 'openai';
  const info = settings.voiceInfo || {};
  const onlineOk = Date.now() - onlineFailedAt > 60000;
  const wantSystem = settings.voiceEngine === 'system' || (settings.voiceGender === 'male' && info.male);
  if (wantSystem && info.any && !systemBroken) return 'system';
  if (onlineOk) return 'online';
  return info.any && !systemBroken ? 'system' : 'none';
}

async function speakSystem(text, rate) {
  // The OS voice is driven by the service worker (chrome.tts is not available here).
  const t0 = Date.now();
  const limit = wait(Math.max(8000, text.length * 250));
  const reply = await Promise.race([chrome.runtime.sendMessage({ target: 'background', type: 'tts-speak', text, rate }), limit]);
  if (!reply || !reply.ok) return;
  // A voice that cannot read Hindi script skips the words and "finishes" almost at once
  // (it reads only the punctuation). After three of those, stop using it.
  const expected = (text.length * 65) / rate;
  if (text.length >= 20) systemSuspect = Date.now() - t0 < expected * 0.25 ? systemSuspect + 1 : 0;
  if (systemSuspect >= 3) {
    systemBroken = true;
    warn("The computer's voice is not reading Hindi (it finishes sentences instantly), so the online Hindi voice is used instead.");
  }
}

async function playBlob(blob, rate, deeper = false) {
  const url = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      const a = new Audio(url);
      currentAudio = a;
      if (deeper) {
        // Male option without a male voice: slower playback with the pitch left to drop.
        a.preservesPitch = false;
        a.playbackRate = 0.85;
      } else {
        a.playbackRate = rate;
      }
      a.onended = resolve;
      a.onpause = resolve;
      a.onerror = () => reject(new Error('Could not play the Hindi audio'));
      a.play().catch(reject);
    });
  } finally {
    currentAudio = null;
    URL.revokeObjectURL(url);
  }
}

async function speakOnline(item, rate, gen) {
  if (settings.simulateVoiceOutage) throw new Error('simulated outage');
  const blobs = await (item.audio || fetchHindiSpeech(item.hindi));
  for (const blob of blobs) {
    if (gen !== generation) return;
    await playBlob(blob, rate, settings.voiceGender === 'male');
  }
}

// Speaks one sentence with the current engine; if that engine fails, marks it and
// tries the next one.
async function speakItem(item, rate, gen, tries = 0) {
  const eng = engine();
  diag.engine = eng;
  try {
    if (eng === 'openai') await playBlob(await openai.speech(item.hindi, settings), rate);
    else if (eng === 'online') await speakOnline(item, rate, gen);
    else if (eng === 'system') await speakSystem(item.hindi, rate);
    else await wait(Math.min(5000, 1200 + item.hindi.length * 50)); // no voice: keep the subtitle readable
  } catch (err) {
    const why = String(err?.message || err);
    if (eng === 'openai') {
      openaiVoiceFailed = true;
      warn(`The OpenAI voice did not work (${why}), so the free Hindi voice is used instead.`);
    } else if (eng === 'online') {
      onlineFailedAt = Date.now();
      item.audio = null;
      warn(`The online Hindi voice did not answer (${why}). Using the computer's Hindi voice if there is one; it is tried again in a minute.`);
    } else {
      throw err;
    }
    if (gen === generation && tries < 2) await speakItem(item, rate, gen, tries + 1);
  }
}

async function pumpSpeech() {
  if (speaking) return;
  speaking = true;
  while (ttsQueue.length) {
    const item = ttsQueue.shift();
    const gen = generation;
    if (Date.now() - item.t > MAX_LAG_MS) {
      diag.lost++;
      note('dropped (too far behind): ' + item.english);
      continue;
    }
    // Speak a little faster while there is a backlog so the dub catches up.
    const rate = Math.min(2, settings.rate + 0.15 * Math.min(ttsQueue.length, 3));
    if (settings.subtitles) {
      send({ type: 'subtitle', hindi: item.hindi, english: item.english });
    }
    try {
      await speakItem(item, rate, gen);
      if (gen === generation) {
        diag.spoken++;
        status('running');
      }
    } catch (err) {
      if (gen === generation) status('error', String(err?.message || err));
    }
  }
  speaking = false;
}

function flush(reason = '') {
  if (reason) {
    diag.flushes++;
    note('cleared: ' + reason);
  }
  generation++;
  pending = [];
  ttsQueue = [];
  previousEnglish = '';
  segmenter?.port.postMessage('reset');
  currentAudio?.pause();
}

// ---------- capture ----------

async function start(streamId, s) {
  settings = s;
  if (settings.mode === 'openai' && !settings.openaiKey) {
    throw new Error('OpenAI mode is selected but no API key is saved. Open Settings.');
  }
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });
  stream.getAudioTracks()[0].addEventListener('ended', () => send({ type: 'ended' }));

  // Capturing a tab silences it for the user, so play it back ourselves at reduced volume.
  playCtx = new AudioContext();
  gain = playCtx.createGain();
  gain.gain.value = settings.originalVolume;
  playCtx.createMediaStreamSource(stream).connect(gain).connect(playCtx.destination);

  if (settings.mode !== 'openai') {
    status('loading', '', { progress: 0 });
    const device = await startWorker(settings.whisperModel);
    send({ type: 'device', device });
  }

  // A second context at 16 kHz gives the recogniser its sample rate for free.
  anaCtx = new AudioContext({ sampleRate: 16000 });
  await anaCtx.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
  segmenter = new AudioWorkletNode(anaCtx, 'segmenter');
  const mute = anaCtx.createGain();
  mute.gain.value = 0;
  anaCtx.createMediaStreamSource(stream).connect(segmenter).connect(mute).connect(anaCtx.destination);
  segmenter.port.onmessage = (e) => {
    if ('level' in e.data) {
      diag.level = e.data.level;
      diag.ticks++;
      return;
    }
    diag.pieces++;
    pending.push({ samples: e.data.samples, t: Date.now() });
    while (pending.length > MAX_PENDING) {
      pending.shift(); // recognition cannot keep up: skip ahead
      diag.lost++;
      note('skipped a piece (recognition backlog)');
    }
    pumpRecognition();
  };
  status('running');
}

function stop() {
  flush();
  stream?.getTracks().forEach((t) => t.stop());
  playCtx?.close();
  anaCtx?.close();
  worker?.terminate();
  stream = playCtx = anaCtx = gain = segmenter = worker = null;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'diag') {
    sendResponse({ ...diag, engineNow: settings ? engine() : '', play: playCtx?.state, analyser: anaCtx?.state, gain: gain?.gain.value, pending: pending.length, queued: ttsQueue.length });
    return;
  }
  if (msg.type === 'start') {
    start(msg.streamId, msg.settings).catch((err) => {
      status('error', String(err?.message || err));
      send({ type: 'failed' });
    });
  } else if (msg.type === 'stop') {
    stop();
  } else if (msg.type === 'flush') {
    flush(msg.reason || 'pause or seek');
  } else if (msg.type === 'settings' && settings) {
    Object.assign(settings, msg.patch);
    if (gain && 'originalVolume' in msg.patch) gain.gain.value = settings.originalVolume;
  }
});
