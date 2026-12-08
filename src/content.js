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

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'subtitle') show(msg.hindi, msg.english, msg.gender);
  else if (msg.type === 'clear') clear();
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
    clearTimeout(pauseTimer);
    // Only a pause that lasts counts; at the natural end let the last sentences finish.
    pauseTimer = setTimeout(() => {
      if (v.paused && !v.ended && v.isConnected) flush('video paused');
    }, 500);
  },
  true
);
document.addEventListener('yt-navigate-start', () => flush('new video'));
