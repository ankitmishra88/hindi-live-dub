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

function show(hindi, english) {
  const el = ensureBox();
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

function flush() {
  try {
    chrome.runtime.sendMessage({ target: 'background', type: 'flush' }).catch(() => undefined);
  } catch {
    // extension was reloaded; this page needs a refresh to reconnect
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'subtitle') show(msg.hindi, msg.english);
  else if (msg.type === 'clear') clear();
});

// Media events do not bubble, so listen in the capture phase.
for (const type of ['pause', 'seeking']) {
  document.addEventListener(
    type,
    (e) => {
      // At the natural end of a video let the last Hindi sentences finish.
      if (e.target instanceof HTMLVideoElement && !e.target.ended) flush();
    },
    true
  );
}
document.addEventListener('yt-navigate-start', flush);
