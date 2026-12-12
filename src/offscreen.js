import { translateFree } from './translate.js';
import * as openai from './providers/openai.js';
import { fetchHindiSpeech } from './providers/googletts.js';
import { estimatePitch, genderFromPitch } from './pitch.js';
import { timeStretch, trimSilence } from './stretch.js';

const MAX_LAG_MS = 12000; // pieces older than this are dropped instead of spoken
const MAX_PENDING = 3; // recognition backlog limit
const GPU_START_LIMIT_MS = 45000;
const BEHIND_MS = 5000;
const HOLD_LIMIT_MS = 20000; // the video never stays paused by us longer than this // more lag than this: keep pauses short to catch up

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
let currentSource = null; // the Hindi audio playing now
let voiceHz = 0; // measured pitch of the dubbing voice
let openaiVoiceFailed = false;
let onlineFailedAt = 0; // when the online voice last failed (retried after a minute)
let systemSuspect = 0; // system-voice utterances in a row that ended implausibly fast
let systemBroken = false;
let previousEnglish = '';
let lastDetected = ''; // gender of the last speaker whose pitch was clear
let last = null; // timing and speaker of the sentence spoken before
let hold = null; // the current pause of the video, shared by the pieces waiting on it
let nextId = 1;
const waiters = new Map();
const diag = { level: 0, ticks: 0, pieces: 0, spoken: 0, lost: 0, flushes: 0, holds: 0, refused: '', heard: '', speaker: '', engine: '', log: [] };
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

// ---------- pause-and-speak ----------

// Pauses the video for a piece of speech. Pieces that arrive while it is already
// paused share the same hold; the video resumes when all of them are done.
function requestHold(piece) {
  if (hold) {
    hold.count++;
    piece.hold = hold;
    return;
  }
  const h = { count: 1, done: false };
  hold = h;
  piece.hold = h;
  h.timer = setTimeout(() => {
    note('video resumed by the safety timer');
    releaseHold(h);
  }, HOLD_LIMIT_MS);
  // Resolves to true when the page really paused its video for us.
  h.ready = chrome.runtime
    .sendMessage({ target: 'background', type: 'hold' })
    .then((reply) => reply, () => null)
    .then((reply) => {
      if (reply?.ok && !h.done) {
        diag.holds++;
        diag.refused = '';
        segmenter?.port.postMessage('hold');
        return true;
      }
      diag.refused = reply?.reason || 'no reply';
      releaseHold(h, false);
      return false;
    });
}

function doneHold(h) {
  if (!h || h.done) return;
  if (--h.count <= 0) releaseHold(h);
}

function releaseHold(h, resume = true) {
  if (!h || h.done) return;
  h.done = true;
  clearTimeout(h.timer);
  if (hold === h) hold = null;
  segmenter?.port.postMessage('resume');
  if (resume) send({ type: 'release' });
}

async function pumpRecognition() {
  if (recognising) return;
  recognising = true;
  while (pending.length) {
    const piece = pending.shift();
    const gen = generation;
    const t0 = Date.now();
    const hz = piece.hz;
    lastDetected = genderFromPitch(hz, lastDetected);
    const gender = settings.speakerVoice === 'auto' ? lastDetected : settings.speakerVoice;
    let queued = false;
    try {
      const raw =
        settings.mode === 'openai'
          ? await openai.transcribe(piece.samples, settings)
          : await transcribeLocal(piece.samples);
      const english = cleanTranscript(raw);
      note(`${piece.sec.toFixed(1)}s audio, ${hz ? Math.round(hz) + ' Hz' : 'pitch unclear'} -> ${gender} voice, recognised in ${Date.now() - t0}ms: "${raw}"`);
      // A lone "you" is what Whisper typically invents for noise or music.
      if (gen !== generation || !/[a-z0-9]/i.test(english) || /^you\W*$/i.test(english)) continue;
      const hindi =
        settings.mode === 'openai'
          ? await openai.translate(english, previousEnglish, settings)
          : await translateFree(english);
      if (gen !== generation || !hindi) continue;
      previousEnglish = english;
      diag.heard = english;
      diag.speaker = gender + (hz ? ` (${Math.round(hz)} Hz)` : '');
      const item = { english, hindi, gender, hz, hold: piece.hold, speechSec: Math.max(0.8, piece.sec - 0.3), t: piece.t, origStart: piece.t - piece.sec * 1000, origEnd: piece.t };
      if (engine(gender) === 'online' && !settings.simulateVoiceOutage) {
        // Fetch the audio now so it is ready when the previous sentence finishes.
        item.audio = fetchHindiSpeech(hindi);
        item.audio.catch(() => undefined);
      }
      ttsQueue.push(item);
      queued = true;
      pumpSpeech();
    } catch (err) {
      note('error: ' + String(err?.message || err));
      if (gen === generation) status('error', String(err?.message || err));
    } finally {
      // Nothing to say for this piece: let the video go on.
      if (!queued) doneHold(piece.hold);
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

// Which voice speaks a sentence for a speaker of this gender.
function engine(gender = 'female') {
  if (settings.mode === 'openai' && !openaiVoiceFailed) return 'openai';
  const info = settings.voiceInfo || {};
  const onlineOk = Date.now() - onlineFailedAt > 60000;
  const wantSystem = settings.voiceEngine === 'system' || (gender === 'male' && info.male);
  if (wantSystem && info.any && !systemBroken) return 'system';
  if (onlineOk) return 'online';
  return info.any && !systemBroken ? 'system' : 'none';
}

async function speakSystem(text, rate, gender) {
  // The OS voice is driven by the service worker (chrome.tts is not available here).
  const t0 = Date.now();
  const limit = wait(Math.max(8000, text.length * 250));
  const reply = await Promise.race([chrome.runtime.sendMessage({ target: 'background', type: 'tts-speak', text, rate, gender }), limit]);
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

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// MP3 pieces -> one mono track at the audio context's sample rate, silence trimmed.
async function decodeSpeech(blobs) {
  const parts = [];
  let sr = playCtx.sampleRate;
  for (const blob of blobs) {
    const buf = await playCtx.decodeAudioData(await blob.arrayBuffer());
    sr = buf.sampleRate;
    parts.push(trimSilence(buf.getChannelData(0), sr));
  }
  const gap = Math.round(sr * 0.08);
  const samples = new Float32Array(parts.reduce((n, p) => n + p.length, 0) + gap * (parts.length - 1));
  let at = 0;
  for (const p of parts) {
    samples.set(p, at);
    at += p.length + gap;
  }
  return { samples, sr };
}

function pitchOf(samples, sr) {
  const step = Math.max(1, Math.round(sr / 16000));
  const small = new Float32Array(Math.floor(samples.length / step));
  for (let i = 0; i < small.length; i++) small[i] = samples[i * step];
  return estimatePitch(small, sr / step);
}

// Plays Hindi speech shaped to the original sentence: about as long as the speaker
// took to say it, and with the pitch moved toward the speaker's own.
async function playMatched(blobs, item, rate, gen) {
  const { samples, sr } = await decodeSpeech(blobs);
  if (gen !== generation) return;
  const dur = samples.length / sr;
  const hz = pitchOf(samples, sr);
  if (hz) voiceHz = voiceHz ? voiceHz * 0.7 + hz * 0.3 : hz;

  let tempo = rate;
  let pitch = item.gender === 'male' ? 0.8 : 1;
  // With the video paused there is nothing to keep up with: use the chosen speed.
  if (item.held) tempo = settings.rate;
  else if (settings.matchSpeaker) {
    // Faster while sentences are waiting, so the dub does not fall behind.
    tempo = clamp(dur / item.speechSec, 0.9, 1.6) * (1 + 0.1 * Math.min(ttsQueue.length, 3));
  }
  if (settings.matchSpeaker && settings.speakerVoice === 'auto' && item.hz && voiceHz) pitch = clamp(item.hz / voiceHz, 0.68, 1.15);
  tempo = Math.min(tempo, 1.8);
  // Playing at `pitch` speed shifts the pitch but also the length, so first
  // stretch the audio to the length that makes the result come out right.
  const factor = pitch / tempo;
  const shaped = Math.abs(factor - 1) < 0.03 ? samples : timeStretch(samples, factor, sr);
  const buffer = playCtx.createBuffer(1, shaped.length, sr);
  buffer.copyToChannel(shaped, 0);
  note(`voice: ${dur.toFixed(1)} s -> ${(shaped.length / sr / pitch).toFixed(1)} s (original ${item.speechSec.toFixed(1)} s), pitch x${pitch.toFixed(2)}${item.hz ? `, speaker ${Math.round(item.hz)} Hz` : ''}, voice ${Math.round(voiceHz)} Hz`);
  await new Promise((resolve) => {
    const src = playCtx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = pitch;
    src.connect(playCtx.destination);
    src.onended = resolve;
    currentSource = src;
    src.start();
  });
  currentSource = null;
}

async function speakOnline(item, rate, gen) {
  if (settings.simulateVoiceOutage) throw new Error('simulated outage');
  await playMatched(await (item.audio || fetchHindiSpeech(item.hindi)), item, rate, gen);
}

// Speaks one sentence with the current engine; if that engine fails, marks it and
// tries the next one.
async function speakItem(item, rate, gen, tries = 0) {
  const eng = engine(item.gender);
  diag.engine = eng;
  try {
    if (eng === 'openai') await playMatched([await openai.speech(item.hindi, settings, item.gender)], item, rate, gen);
    else if (eng === 'online') await speakOnline(item, rate, gen);
    else if (eng === 'system') {
      // The system voice takes a speed directly: fit the sentence into the original's length.
      const fitted = item.held ? settings.rate : settings.matchSpeaker ? clamp((item.hindi.length * 0.07) / item.speechSec, 0.9, 1.6) : rate;
      await speakSystem(item.hindi, fitted, item.gender);
    }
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
    // Is the video paused for this sentence? Then there is no lag to manage.
    item.held = !!(item.hold && (await item.hold.ready) && !item.hold.done);
    if (gen !== generation) continue;
    if (!item.held && Date.now() - item.t > MAX_LAG_MS) {
      diag.lost++;
      note('dropped (too far behind): ' + item.english);
      continue;
    }
    // Speak a little faster while there is a backlog so the dub catches up.
    const rate = Math.min(2, settings.rate + 0.15 * Math.min(ttsQueue.length, 3));
    // Keep the original rhythm: start this sentence as long after the previous one
    // as the speaker did, so pauses survive and it is audible who is talking when.
    // If the Hindi ran longer than the English the pause shrinks instead of adding
    // lag, and a change of speaker always gets a clear gap.
    if (last && !item.held) {
      const minGap = item.gender !== last.gender ? 500 : 150;
      const natural = last.speakStart + (item.origStart - last.origStart) - last.speakEnd;
      const behind = ttsQueue.length > 0 || Date.now() - item.origEnd > BEHIND_MS;
      const gap = Math.min(1500, Math.max(minGap, natural * (behind ? 0.4 : 0.85)));
      const waitMs = last.speakEnd + gap - Date.now();
      if (waitMs > 0) {
        note(`pause ${Math.round(waitMs)} ms${item.gender !== last.gender ? ' (speaker change)' : ''}`);
        await wait(waitMs);
        if (gen !== generation) continue;
      }
    }
    const speakStart = Date.now();
    if (settings.subtitles) {
      send({ type: 'subtitle', hindi: item.hindi, english: item.english, gender: item.gender });
    }
    try {
      await speakItem(item, rate, gen);
      last = { speakStart, speakEnd: Date.now(), origStart: item.origStart, origEnd: item.origEnd, gender: item.gender };
      if (gen === generation) {
        diag.spoken++;
        status('running');
      }
    } catch (err) {
      if (gen === generation) status('error', String(err?.message || err));
    } finally {
      doneHold(item.hold);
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
  last = null;
  releaseHold(hold); // a jump or stop while the video was paused for us: let it play
  segmenter?.port.postMessage('reset');
  try {
    currentSource?.stop();
  } catch {}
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
    const piece = { samples: e.data.samples, t: Date.now(), sec: e.data.samples.length / 16000 };
    // Whose voice is this? Also tells speech from music: only voiced pieces pause the video.
    piece.hz = estimatePitch(piece.samples);
    if (settings.timing === 'pause' && piece.hz) requestHold(piece);
    pending.push(piece);
    while (pending.length > MAX_PENDING) {
      doneHold(pending.shift().hold); // recognition cannot keep up: skip ahead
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
    sendResponse({ ...diag, holding: !!hold, speakingNow: !!currentSource, engineNow: settings ? diag.engine || engine() : '', play: playCtx?.state, analyser: anaCtx?.state, gain: gain?.gain.value, pending: pending.length, queued: ttsQueue.length });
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
  } else if (msg.type === 'unhold') {
    releaseHold(hold, false);
  } else if (msg.type === 'settings' && settings) {
    Object.assign(settings, msg.patch);
    if (gain && 'originalVolume' in msg.patch) gain.gain.value = settings.originalVolume;
  }
});
