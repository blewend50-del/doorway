(() => {
  const Scene = globalThis.__doorwayScene;
  const canvas = document.getElementById('out');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const params = new URLSearchParams(location.search);
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync;

  let settings = { ...Scene.DEFAULTS, name: params.get('name') || '' };
  for (const k of ['doorStyle', 'wall', 'tagline', 'background']) if (params.get(k)) settings[k] = params.get(k);
  if (params.get('countdown')) settings.countdown = Number(params.get('countdown'));

  if (hasChrome) {
    const load = () => chrome.storage.sync.get(Scene.DEFAULTS, (s) => { settings = { ...settings, ...s, background: settings.background }; });
    load();
    chrome.storage.onChanged.addListener(load);
  }

  // ---- sound (played locally in the studio)
  let sfx = null;
  const soundBox = document.getElementById('sound');
  soundBox.addEventListener('change', () => {
    if (soundBox.checked && !sfx) {
      const ac = new AudioContext();
      sfx = globalThis.__doorwaySfx.createSfx(ac, ac.destination);
    }
  });

  const modeEl = document.getElementById('mode');
  const LABELS = { waiting: 'Behind the door', countdown: 'Counting down', entering: 'Opening', live: 'In the call', leaving: 'Stepping out' };
  const director = Scene.createDirector({
    getSettings: () => settings,
    onCue: (name, arg) => { if (soundBox.checked && sfx) sfx.play(name, arg); },
    onChange: (m) => { modeEl.textContent = LABELS[m]; },
  });
  modeEl.textContent = LABELS[director.mode];
  document.getElementById('enter').addEventListener('click', () => director.enter());
  document.getElementById('leave').addEventListener('click', () => director.leave());

  // ---- Doorway's own background blur (so the door itself never gets blurred)
  const appearance = globalThis.__doorwayAppearance.createAppearance(async () => {
    const get = async (f) => (await fetch(new URL(`../vendor/${f}`, location.href))).arrayBuffer();
    const [wasm, model] = await Promise.all([get('vision_wasm_internal.wasm'), get('selfie_segmenter_landscape.tflite')]);
    return { wasm, model };
  });

  // ---- source: your camera, or a stand-in if there isn't one
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true;
  let useCamera = false;

  const stand = document.createElement('canvas');
  stand.width = W; stand.height = H;
  function drawStandIn(t) {
    const c = stand.getContext('2d');
    if (standImg && standImg.complete && standImg.naturalWidth) {
      c.fillStyle = '#556'; c.fillRect(0, 0, W, H);
      const s = Math.max(W / standImg.naturalWidth, H / standImg.naturalHeight);
      c.drawImage(standImg, (W - standImg.naturalWidth * s) / 2, (H - standImg.naturalHeight * s) / 2,
        standImg.naturalWidth * s, standImg.naturalHeight * s);
      return;
    }
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#3c5a73'); g.addColorStop(1, '#1d2b38');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,0.08)';
    c.fillRect(W * 0.08, H * 0.12, W * 0.22, H * 0.4);           // window
    c.fillStyle = '#c99c77';                                      // head
    const bob = Math.sin(t / 600) * 4;
    c.beginPath(); c.ellipse(W / 2, H * 0.4 + bob, H * 0.13, H * 0.16, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#2f4b63';                                      // shoulders
    c.beginPath(); c.ellipse(W / 2, H * 1.02 + bob, H * 0.36, H * 0.38, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(255,255,255,.6)';
    c.font = `600 ${H * 0.03}px system-ui`; c.textAlign = 'center';
    c.fillText('(no camera: stand-in)', W / 2, H * 0.95);
  }

  // ?img=URL uses a still photo as the stand-in (handy for testing the blur)
  let standImg = null;
  if (params.get('img')) { standImg = new Image(); standImg.src = params.get('img'); }

  const still = params.get('still'); // e.g. ?still=entering:900  (for screenshots/tests)
  if (!still && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } })
      .then((s) => { video.srcObject = s; useCamera = true; return video.play(); })
      .catch(() => { useCamera = false; });
  }

  function frame(now) {
    let src = stand, sw = W, sh = H;
    if (useCamera && video.videoWidth) { src = video; sw = video.videoWidth; sh = video.videoHeight; }
    else drawStandIn(now);

    const styled = appearance.process(src, sw, sh, settings.background, now);
    if (styled) { src = styled; }

    let view;
    if (still) {
      const [m, ms] = still.split(':');
      view = Scene.computeView(m, Number(ms) || 0, settings, 0);
    } else {
      view = director.view(now);
    }
    if (view.passthrough) {
      const s = Math.max(W / sw, H / sh);
      ctx.drawImage(src, (W - sw * s) / 2, (H - sh * s) / 2, sw * s, sh * s);
    } else {
      Scene.drawFrame(ctx, W, H, src, sw, sh, view, settings);
    }
    requestAnimationFrame(frame);
    if (still) {
      const st = appearance.status();
      if (settings.background === 'none' || st === 'failed' || (st === 'ready' && styled)) {
        if (++readyFrames > 10) document.title = 'ready:' + st;
      }
    }
  }
  let readyFrames = 0;
  requestAnimationFrame(frame);
})();
