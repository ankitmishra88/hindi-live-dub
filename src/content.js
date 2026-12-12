// Runs on youtube.com: shows the Hindi subtitle and reports pause / seek / navigation.
let box = null;
let hideTimer = null;

function ensureBox() {
  const player = document.querySelector('#movie_player');
  const parent = player || document.body;
  if (!box) {
    box = document.createElement('div');
    box.id = 'hld-subtitle';
    box.innerHTML = '<span class="hld-hi"></span><span class="hld-en"></span>';
  }
  if (box.parentElement !== parent) parent.appendChild(box);
  box.classList.toggle('hld-fixed', !player);
  return box;
}

function show(hindi, english, gender) {
  const el = ensureBox();
  el.classList.toggle('hld-male', gender === 'male');
  el.querySelector('.hld-hi').textContent = hindi;
  el.querySelector('.hld-en').textContent = english;
  el.classList.add('hld-show');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(clear, Math.min(12000, 2500 + hindi.length * 90));
}

function clear() {
  clearTimeout(hideTimer);
  box?.classList.remove('hld-show');
}

function flush(reason) {
  try {
    chrome.runtime.sendMessage({ target: 'background', type: 'flush', reason }).catch(() => undefined);
  } catch {
    // extension was reloaded; this page needs a refresh to reconnect
  }
}

// ----- pause-and-speak: the extension pauses the video while the Hindi is spoken -----
let selfPaused = false; // the video is paused by us, not by the viewer
let heldVideo = null;

function mainVideo() {
  const all = [...document.querySelectorAll('video')];
  return document.querySelector('video.html5-main-video') || all.find((v) => !v.paused) || all[0] || null;
}

function hold() {
  const v = mainVideo();
  if (!v) return { ok: false, reason: 'no video' };
  if (!Number.isFinite(v.duration)) return { ok: false, reason: 'live' };
  if (v.paused || v.ended) return { ok: false, reason: 'not playing' };
  selfPaused = true;
  heldVideo = v;
  v.pause();
  return { ok: true };
}

function release() {
  const v = heldVideo;
  const mine = selfPaused;
  selfPaused = false;
  heldVideo = null;
  // Resume only if it is still our pause; if the viewer pressed play meanwhile, leave it.
  if (mine && v && v.paused && !v.ended) v.play().catch(() => undefined);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'subtitle') show(msg.hindi, msg.english, msg.gender);
  else if (msg.type === 'clear') clear();
  else if (msg.type === 'hold') sendResponse(hold());
  else if (msg.type === 'release') release();
});

// Media events do not bubble, so listen in the capture phase.
// Players fire pause and seeking for their own reasons (buffering, ads, keeping up
// with a live broadcast), so only clear the Hindi queue for what the viewer did.
const isVideo = (e) => e.target instanceof HTMLVideoElement;
let lastTime = 0;
let pauseTimer = null;

// A jump is detected from the playback position itself rather than from "seeking"
// events, whose timing differs between players.
document.addEventListener(
  'timeupdate',
  (e) => {
    if (!isVideo(e)) return;
    const v = e.target;
    const delta = v.currentTime - lastTime;
    lastTime = v.currentTime;
    if (!Number.isFinite(v.duration)) return; // live broadcast: the player repositions itself
    if (delta < -1 || delta > 3) flush('jump in the video');
  },
  true
);
document.addEventListener(
  'pause',
  (e) => {
    if (!isVideo(e)) return;
    const v = e.target;
    if (selfPaused && v === heldVideo) return; // our own pause
    clearTimeout(pauseTimer);
    // Only a pause that lasts counts; at the natural end let the last sentences finish.
    pauseTimer = setTimeout(() => {
      if (v.paused && !v.ended && v.isConnected && !(selfPaused && v === heldVideo)) flush('video paused');
    }, 500);
  },
  true
);
// The viewer pressed play during our pause: it is their playback now.
document.addEventListener(
  'play',
  (e) => {
    if (selfPaused && e.target === heldVideo) {
      selfPaused = false;
      try {
        chrome.runtime.sendMessage({ target: 'background', type: 'unhold' }).catch(() => undefined);
      } catch {}
    }
  },
  true
);
document.addEventListener('yt-navigate-start', () => flush('new video'));
