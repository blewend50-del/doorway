const DEFAULTS = {
  enabled: true, name: '', tagline: 'is at the door', countdown: 5,
  doorStyle: 'oak', wall: 'warm', sound: false, volume: 0.6, showOverlay: true, previewUntilJoin: true, background: 'none', muteBehindDoor: true,
};
const DOOR_SWATCHES = { oak: '#9a6538', walnut: '#5b3a24', white: '#ebe7df', navy: '#2b3d5c', red: '#8e2a2a', sage: '#7d9273' };
const $ = (id) => document.getElementById(id);
const save = (patch) => chrome.storage.sync.set(patch);

chrome.storage.sync.get(DEFAULTS, (s) => {
  for (const k of ['enabled', 'sound', 'showOverlay', 'previewUntilJoin', 'muteBehindDoor']) {
    $(k).checked = !!s[k];
    $(k).addEventListener('change', (e) => save({ [k]: e.target.checked }));
  }
  for (const k of ['name', 'tagline']) {
    $(k).value = s[k];
    $(k).addEventListener('input', (e) => save({ [k]: e.target.value }));
  }
  $('countdown').value = String(s.countdown);
  $('countdown').addEventListener('change', (e) => save({ countdown: Number(e.target.value) }));
  $('wall').value = s.wall;
  $('wall').addEventListener('change', (e) => save({ wall: e.target.value }));

  const wrap = $('doorStyle');
  for (const [key, color] of Object.entries(DOOR_SWATCHES)) {
    const b = document.createElement('button');
    b.style.background = color;
    b.title = key[0].toUpperCase() + key.slice(1);
    b.setAttribute('aria-label', `${b.title} door`);
    b.setAttribute('aria-pressed', String(s.doorStyle === key));
    b.addEventListener('click', () => {
      wrap.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', 'true');
      save({ doorStyle: key });
    });
    wrap.appendChild(b);
  }
});

$('preview').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL('preview/preview.html') });
});

// ---- live call status
const LABELS = {
  preview: 'Pre-join: your normal camera. The door goes up when you join.',
  waiting: 'Behind the door: the call sees your door.',
  countdown: 'Counting down…',
  entering: 'Opening the door…',
  live: "You're in the call.",
  leaving: 'Stepping out…',
};
let tabId = null;

function send(cmd) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, { source: 'doorway', cmd }, (status) => {
    void chrome.runtime.lastError;
    render(status);
  });
}

function render(status) {
  const has = status && status.hasCamera;
  $('callButtons').hidden = !has;
  $('statusText').textContent = has
    ? LABELS[status.mode] || ''
    : 'No camera is being shared in this tab yet. Join a Meet, Zoom (web), Teams or Whereby call.';
  if (has) {
    const inCall = status.mode === 'live' || status.mode === 'entering';
    $('enterBtn').disabled = inCall;
    $('leaveBtn').disabled = !inCall && status.mode !== 'countdown';
    $('leaveBtn').textContent = status.mode === 'countdown' ? 'Cancel' : 'Step out';
  }
}

$('enterBtn').addEventListener('click', () => send('enter'));
$('leaveBtn').addEventListener('click', () => send('leave'));

chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (!tab) return;
  tabId = tab.id;
  send('status');
  setInterval(() => send('status'), 700);
});
