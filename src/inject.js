/*
 * Doorway — runs in the meeting page's MAIN world.
 *
 * Wraps navigator.mediaDevices.getUserMedia so the camera track the meeting app
 * receives is our processed track: door + countdown while you're "outside",
 * untouched camera frames once you're in. Everyone in the call sees the entrance;
 * nobody else needs to install anything.
 */
(() => {
  if (window.__doorwayInstalled) return;
  window.__doorwayInstalled = true;

  const Scene = globalThis.__doorwayScene;
  const Sfx = globalThis.__doorwaySfx;
  if (!Scene || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;

  const TAG = '__doorway';
  let settings = { ...Scene.DEFAULTS };
  let settingsLoaded = false;
  const settingsWaiters = [];

  // ---------------------------------------------------------- bridge messaging
  const toBridge = (msg) => window.postMessage({ [TAG]: 'toBridge', ...msg }, location.origin);

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data[TAG] !== 'toMain') return;
    const { type } = e.data;
    if (type === 'settings') {
      settings = { ...Scene.DEFAULTS, ...e.data.settings };
      const first = !settingsLoaded;
      settingsLoaded = true;
      if (first && !settings.previewUntilJoin && director.mode === 'preview' && !joined) director.reset('waiting');
      settingsWaiters.splice(0).forEach((fn) => fn());
      if (sfx) sfx.setVolume(settings.volume);
      audioSendPipes.forEach((p) => p.sync());
      overlay.refresh();
    } else if (type === 'command') {
      runCommand(e.data.cmd);
    }
  });
  toBridge({ type: 'hello' });

  const waitForSettings = () => settingsLoaded
    ? Promise.resolve()
    : new Promise((res) => { settingsWaiters.push(res); setTimeout(res, 1500); });

  // ---------------------------------------------------------------- director
  const audioSendPipes = new Set();   // outgoing mic copies we can hold back while behind the door
  const videoPipelines = new Set();   // camera-level pipelines (one per getUserMedia video track)
  const sendPipelines = new Set();    // send-level pipelines (the video actually going to the call)
  // When we can draw the door on the outgoing video (after the meeting app's own effects),
  // the camera-level pipeline stays untouched so the app's blur/backgrounds apply to YOU only.
  const doorAtCamera = () => sendPipelines.size === 0;

  let joined = false;
  const director = Scene.createDirector({
    initialMode: 'preview',
    getSettings: () => settings,
    onCue: (name, arg) => { if (settings.sound && sfx && audioSendPipes.size) sfx.play(name, arg); },
    onChange: (mode) => { audioSendPipes.forEach((p) => p.sync()); overlay.refresh(); sendStatus(); },
  });
  // Drive cues/transitions even if the camera stalls.
  setInterval(() => { if (videoPipelines.size) director.update(); }, 50);

  function runCommand(cmd) {
    if (!videoPipelines.size && cmd !== 'status') return;
    if (cmd === 'enter') director.enter();
    else if (cmd === 'leave') director.leave();
    else if (cmd === 'toggle') director.toggle();
    sendStatus();
  }

  function sendStatus() {
    toBridge({ type: 'status', status: { hasCamera: videoPipelines.size > 0, mode: director.mode } });
  }

  // ------------------------------------------------------------- track disguise
  // Make our synthetic track answer like the real camera (Meet reads deviceId from getSettings, etc.).
  function disguise(fake, real, onStop) {
    const def = (k, v) => { try { Object.defineProperty(fake, k, { configurable: true, ...v }); } catch (e) {} };
    def('label', { get: () => real.label });
    def('getSettings', { value: () => ({ ...real.getSettings() }) });
    def('getCapabilities', { value: () => (real.getCapabilities ? real.getCapabilities() : {}) });
    def('getConstraints', { value: () => real.getConstraints() });
    def('applyConstraints', { value: (c) => real.applyConstraints(c) });
    const fakeStop = fake.stop.bind(fake);
    let stopped = false;
    const stopAll = () => {
      if (stopped) return;
      stopped = true;
      try { fakeStop(); } catch (e) {}
      try { real.stop(); } catch (e) {}
      onStop && onStop();
    };
    def('stop', { value: stopAll });
    real.addEventListener('ended', () => {
      stopAll();
      fake.dispatchEvent(new Event('ended'));
    });
    return fake;
  }

  // ------------------------------------------------------------ video pipeline
  const PASS = { passthrough: true };
  const canInsertable = typeof window.MediaStreamTrackProcessor === 'function'
    && typeof window.MediaStreamTrackGenerator === 'function'
    && typeof window.VideoFrame === 'function';

  function wrapVideoTrack(real, rawStream) {
    const pipeline = { real, rawStream };
    videoPipelines.add(pipeline);
    let canvas = null, ctx = null;
    const ensureCanvas = (w, h) => {
      if (!canvas) {
        canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : document.createElement('canvas');
        ctx = canvas.getContext('2d', { alpha: false });
      }
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
    };
    const cleanup = () => {
      videoPipelines.delete(pipeline);
      overlay.refresh();
      sendStatus();
    };

    if (canInsertable) {
      // Camera-driven: one output frame per camera frame, no timers, no background-tab throttling.
      const processor = new MediaStreamTrackProcessor({ track: real });
      const generator = new MediaStreamTrackGenerator({ kind: 'video' });
      const transformer = new TransformStream({
        transform(frame, controller) {
          const view = doorAtCamera() ? director.view() : PASS;
          if (!settings.enabled || (view.passthrough && !wantsBlur())) {
            controller.enqueue(frame);   // untouched camera
            return;
          }
          const w = frame.displayWidth, h = frame.displayHeight;
          try {
            const styled = wantsBlur() ? appearance.process(frame, w, h, settings.background, frame.timestamp / 1000) : null;
            if (view.passthrough && !styled) { controller.enqueue(frame.clone()); return; }
            ensureCanvas(w, h);
            if (view.passthrough) ctx.drawImage(styled, 0, 0, w, h);
            else Scene.drawFrame(ctx, w, h, styled || frame, w, h, view, settings);
            const out = new VideoFrame(canvas, { timestamp: frame.timestamp, duration: frame.duration || undefined });
            controller.enqueue(out);
          } catch (e) {
            console.warn('[Doorway] frame error, passing camera through', e);
            controller.enqueue(frame.clone());
          } finally {
            frame.close();
          }
        },
      });
      processor.readable.pipeThrough(transformer).pipeTo(generator.writable).catch(() => {});
      return disguise(generator, real, cleanup);
    }

    // Fallback: <video> -> canvas.captureStream
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true;
    video.srcObject = new MediaStream([real]);
    video.play().catch(() => {});
    const out = document.createElement('canvas');
    out.width = real.getSettings().width || 1280;
    out.height = real.getSettings().height || 720;
    const octx = out.getContext('2d', { alpha: false });
    const outTrack = out.captureStream(30).getVideoTracks()[0];
    let alive = true;
    const loop = () => {
      if (!alive) return;
      const w = video.videoWidth, h = video.videoHeight;
      if (w && h) {
        if (out.width !== w) out.width = w;
        if (out.height !== h) out.height = h;
        const view = doorAtCamera() ? director.view() : PASS;
        const styled = settings.enabled && wantsBlur() ? appearance.process(video, w, h, settings.background, performance.now()) : null;
        const src = styled || video;
        if (view.passthrough || !settings.enabled) octx.drawImage(src, 0, 0, w, h);
        else Scene.drawFrame(octx, w, h, src, w, h, view, settings);
      }
      setTimeout(loop, 1000 / 30);
    };
    loop();
    return disguise(outTrack, real, () => { alive = false; video.srcObject = null; cleanup(); });
  }

  // ------------------------------------------------------------ entrance sounds
  // One shared audio graph; sounds are mixed into the OUTGOING audio (see wrapAudioForSend),
  // so they're heard even while your voice is held back behind the door.
  let audioCtx = null, sfx = null, sfxBus = null;
  function ensureAudio() {
    if (audioCtx || !Sfx) return audioCtx;
    try {
      audioCtx = new AudioContext({ latencyHint: 'interactive' });
      sfxBus = audioCtx.createGain();
      sfx = Sfx.createSfx(audioCtx, sfxBus);
      sfx.setVolume(settings.volume);
    } catch (e) { audioCtx = null; }
    return audioCtx;
  }
  // Browsers only start audio after a click/keypress; joining a call always involves one.
  const wakeAudio = () => { if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {}); };
  addEventListener('pointerdown', wakeAudio, true);
  addEventListener('keydown', wakeAudio, true);

  // ------------------------------------------------------- appearance (blur)
  // Doorway's own background blur runs on your camera BEFORE the door is drawn, so the door
  // stays sharp. (A meeting app's own blur runs on Doorway's output and would blur the door.)
  const loadAssets = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { removeEventListener('message', onMsg); reject(new Error('asset load timed out')); }, 20000);
    function onMsg(e) {
      if (e.source !== window || !e.data || e.data[TAG] !== 'toMain' || e.data.type !== 'assets') return;
      removeEventListener('message', onMsg);
      clearTimeout(timer);
      if (e.data.error) reject(new Error(e.data.error));
      else resolve({ wasm: e.data.wasm, model: e.data.model });
    }
    addEventListener('message', onMsg);
    toBridge({ type: 'needAssets' });
  });
  const appearance = globalThis.__doorwayAppearance
    ? globalThis.__doorwayAppearance.createAppearance(loadAssets, () => overlay.refresh())
    : { process: () => null, status: () => 'failed' };
  const wantsBlur = () => !!globalThis.__doorwayAppearance && settings.background && settings.background !== 'none';

  // ------------------------------------------------------------ join detection
  // The pre-join screen only shows your camera locally. The moment a video track is handed to a
  // WebRTC connection, you're actually sending video to the call: close the door. Works the same
  // on Meet, Teams and Whereby (and whatever effects the site applies, since we look at any video track).
  function markJoined(track) {
    if (!track || track.kind !== 'video' || joined) return;
    joined = true;
    if (settings.previewUntilJoin) director.join();
  }

  // ---------------------------------------------------- send-level door
  // The meeting app hands its final video (your camera + ITS blur/background/lighting) to WebRTC.
  // We draw the door onto THAT, right before it goes out. So the door is never touched by the
  // app's effects, and when it opens people see you exactly as you set yourself up in the app.
  const originalOf = new WeakMap();   // our outgoing track -> the app's track
  const wrappedOf = new Map();        // the app's track -> our outgoing track
  const pipelineOfSender = new WeakMap();

  function wrapForSend(appTrack) {
    if (!canInsertable || !settings.enabled || !appTrack || appTrack.kind !== 'video') return appTrack;
    if (wrappedOf.has(appTrack)) return wrappedOf.get(appTrack).track;
    const processor = new MediaStreamTrackProcessor({ track: appTrack });
    const generator = new MediaStreamTrackGenerator({ kind: 'video' });
    const abort = new AbortController();
    let canvas = null, ctx = null;
    const pipeline = { track: generator, appTrack, abort, senders: new Set() };
    const transformer = new TransformStream({
      transform(frame, controller) {
        const view = director.view();
        if (!settings.enabled || view.passthrough) { controller.enqueue(frame); return; }
        const w = frame.displayWidth, h = frame.displayHeight;
        try {
          if (!canvas) { canvas = new OffscreenCanvas(w, h); ctx = canvas.getContext('2d', { alpha: false }); }
          if (canvas.width !== w) canvas.width = w;
          if (canvas.height !== h) canvas.height = h;
          Scene.drawFrame(ctx, w, h, frame, w, h, view, settings);
          controller.enqueue(new VideoFrame(canvas, { timestamp: frame.timestamp, duration: frame.duration || undefined }));
        } catch (e) {
          controller.enqueue(frame.clone());
        } finally {
          frame.close();
        }
      },
    });
    const done = () => {
      sendPipelines.delete(pipeline);
      wrappedOf.delete(appTrack);
      try { generator.stop(); } catch (e) {}
      overlay.refresh();
    };
    processor.readable.pipeThrough(transformer, { signal: abort.signal })
      .pipeTo(generator.writable, { signal: abort.signal }).catch(() => {}).finally(done);
    appTrack.addEventListener('ended', () => abort.abort());
    pipeline.stop = () => abort.abort();
    sendPipelines.add(pipeline);
    originalOf.set(generator, appTrack);
    wrappedOf.set(appTrack, pipeline);
    swapSelfViews();
    overlay.refresh();
    return generator;
  }

  // ---------------------------------------------------- send-level audio
  // Behind the door, the call can't hear you. We send a COPY of the app's mic track and switch
  // only the copy on/off, mirroring the app's own mute button, so Doorway can never unmute you.
  const enabledDesc = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, 'enabled');
  const stopProto = MediaStreamTrack.prototype.stop;
  let rawReplaceTrack = null;
  const voiceOpen = () => !settings.enabled || !settings.muteBehindDoor
    || director.mode === 'live' || director.mode === 'entering' || director.mode === 'preview';

  function wrapAudioForSend(appTrack) {
    if (!settings.enabled || !appTrack || appTrack.kind !== 'audio') return appTrack;
    if (wrappedOf.has(appTrack)) return wrappedOf.get(appTrack).track;
    const voice = appTrack.clone();
    const pipeline = { appTrack, voice, track: voice, senders: new Set(), stopped: false };
    pipeline.sync = () => {
      try { enabledDesc.set.call(voice, enabledDesc.get.call(appTrack) && voiceOpen()); } catch (e) {}
    };
    // Mirror the app's mute button (track.enabled) onto our copy, instantly.
    try {
      Object.defineProperty(appTrack, 'enabled', {
        configurable: true,
        get() { return enabledDesc.get.call(appTrack); },
        set(v) { enabledDesc.set.call(appTrack, v); pipeline.sync(); },
      });
    } catch (e) {}

    // With entrance sounds on, mix them in after the voice gate so the knock is heard.
    if (settings.sound && ensureAudio()) {
      try {
        const dest = audioCtx.createMediaStreamDestination();
        audioCtx.createMediaStreamSource(new MediaStream([voice])).connect(dest);
        sfxBus.connect(dest);
        pipeline.dest = dest;
        pipeline.track = dest.stream.getAudioTracks()[0];
        // Safety: if audio never starts, fall back to the plain copy so your voice can't get lost.
        setTimeout(() => {
          if (audioCtx.state === 'running' || pipeline.stopped || !rawReplaceTrack) return;
          const mixed = pipeline.track;
          pipeline.track = voice;
          originalOf.set(voice, appTrack);
          pipeline.senders.forEach((s) => rawReplaceTrack.call(s, voice).catch(() => {}));
          try { stopProto.call(mixed); } catch (e) {}
        }, 1500);
      } catch (e) { pipeline.track = voice; }
    }

    pipeline.stop = () => {
      if (pipeline.stopped) return;
      pipeline.stopped = true;
      audioSendPipes.delete(pipeline);
      wrappedOf.delete(appTrack);
      if (pipeline.dest) { try { sfxBus.disconnect(pipeline.dest); } catch (e) {} }
      try { stopProto.call(voice); } catch (e) {}
      if (pipeline.track !== voice) { try { stopProto.call(pipeline.track); } catch (e) {} }
    };
    // When the app turns its mic off (stop), turn our copy off too, so the mic really stops.
    try {
      Object.defineProperty(appTrack, 'stop', {
        configurable: true,
        value() { stopProto.call(appTrack); pipeline.stop(); },
      });
    } catch (e) {}
    appTrack.addEventListener('ended', pipeline.stop);

    pipeline.sync();
    audioSendPipes.add(pipeline);
    wrappedOf.set(appTrack, pipeline);
    originalOf.set(pipeline.track, appTrack);
    return pipeline.track;
  }

  const wrapOutgoing = (t) => (t && t.kind === 'audio' ? wrapAudioForSend(t) : wrapForSend(t));

  // Track which senders use which pipeline; stop a pipeline once no sender uses it.
  function senderGotTrack(sender, appTrack, outTrack) {
    const old = pipelineOfSender.get(sender);
    const now = outTrack && outTrack !== appTrack ? wrappedOf.get(appTrack) : null;
    if (old === now) return;
    if (old) {
      old.senders.delete(sender);
      pipelineOfSender.delete(sender);
      if (!old.senders.size) old.stop();
    }
    if (now) { now.senders.add(sender); pipelineOfSender.set(sender, now); }
  }

  try {
    const PC = window.RTCPeerConnection && window.RTCPeerConnection.prototype;
    if (PC) {
      const addTrack = PC.addTrack;
      PC.addTrack = function (track, ...streams) {
        markJoined(track);
        const out = wrapOutgoing(track);
        const sender = addTrack.call(this, out, ...streams);
        senderGotTrack(sender, track, out);
        return sender;
      };
      const addTransceiver = PC.addTransceiver;
      PC.addTransceiver = function (trackOrKind, init) {
        if (typeof trackOrKind === 'object' && trackOrKind) {
          markJoined(trackOrKind);
          const out = wrapOutgoing(trackOrKind);
          const tr = addTransceiver.call(this, out, init);
          senderGotTrack(tr.sender, trackOrKind, out);
          return tr;
        }
        return addTransceiver.call(this, trackOrKind, init);
      };
    }
    const Sender = window.RTCRtpSender && window.RTCRtpSender.prototype;
    if (Sender && Sender.replaceTrack) {
      const replaceTrack = Sender.replaceTrack;
      rawReplaceTrack = replaceTrack;
      Sender.replaceTrack = function (track) {
        markJoined(track);
        const out = track ? wrapOutgoing(track) : track;
        const sender = this;
        return replaceTrack.call(this, out).then((r) => { senderGotTrack(sender, track, out); return r; });
      };
      // Apps that read sender.track get their own track back, never our wrapper.
      const desc = Object.getOwnPropertyDescriptor(Sender, 'track');
      if (desc && desc.get) {
        Object.defineProperty(Sender, 'track', {
          configurable: true, enumerable: desc.enumerable,
          get() { const t = desc.get.call(this); return (t && originalOf.get(t)) || t; },
        });
      }
    }
  } catch (e) { /* never break the call */ }

  // ---------------------------------------------------- your own tile
  // Best effort: wherever the app shows the video it is sending, show our version (with the door)
  // instead, so you see what everyone else sees.
  const realSrcObject = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
  const shownOriginal = new WeakMap();     // <video> -> the stream the app set
  const substitutes = new WeakMap();       // app stream -> our substitute stream
  function substituteFor(stream) {
    if (!(stream instanceof MediaStream)) return stream;
    const vt = stream.getVideoTracks().find((t) => wrappedOf.has(t));
    if (!vt) return stream;
    let sub = substitutes.get(stream);
    if (!sub) {
      sub = new MediaStream(stream.getTracks().map((t) => (t === vt ? wrappedOf.get(t).track : t)));
      substitutes.set(stream, sub);
    }
    return sub;
  }
  if (realSrcObject && realSrcObject.set) {
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      configurable: true, enumerable: realSrcObject.enumerable,
      get() { return shownOriginal.has(this) ? shownOriginal.get(this) : realSrcObject.get.call(this); },
      set(v) {
        if (this.hasAttribute && this.hasAttribute('data-doorway-own')) { realSrcObject.set.call(this, v); return; }
        shownOriginal.set(this, v);
        realSrcObject.set.call(this, substituteFor(v));
      },
    });
  }
  function swapSelfViews() {
    if (!realSrcObject) return;
    for (const v of document.querySelectorAll('video')) {
      const orig = shownOriginal.has(v) ? shownOriginal.get(v) : realSrcObject.get.call(v);
      const sub = substituteFor(orig);
      if (sub !== realSrcObject.get.call(v)) {
        shownOriginal.set(v, orig);
        realSrcObject.set.call(v, sub);
        v.play && v.play().catch(() => {});
      }
    }
  }

  // ------------------------------------------------------------- the patch
  const md = navigator.mediaDevices;
  const realGUM = md.getUserMedia.bind(md);

  md.getUserMedia = async function getUserMedia(constraints) {
    const stream = await realGUM(constraints);
    try {
      await waitForSettings();
      if (!settings.enabled) return stream;
      const tracks = [];
      let changed = false;
      for (const t of stream.getTracks()) {
        if (t.kind === 'video') {
          tracks.push(wrapVideoTrack(t, stream));
          changed = true;
        } else if (t.kind === 'audio') {
          if (settings.sound) ensureAudio();
          tracks.push(t);
        } else {
          tracks.push(t);
        }
      }
      if (!changed) return stream;
      overlay.refresh();
      sendStatus();
      return new MediaStream(tracks);
    } catch (e) {
      console.warn('[Doorway] could not wrap camera, using it as-is', e);
      return stream;
    }
  };

  // --------------------------------------------------------- private overlay
  // A small panel only YOU see (it is page UI, not part of the video). Closed shadow DOM,
  // built without innerHTML so it works on Trusted-Types pages like Google Meet.
  const overlay = (() => {
    let host, root, els, collapsed = false, autoCollapseTimer = null;
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };

    const CSS = `
      :host { all: initial; }
      .wrap { position: fixed; left: 16px; bottom: 96px; z-index: 2147483647;
        font: 13px/1.35 "Segoe UI", system-ui, -apple-system, sans-serif; color: #f4efe6; user-select: none; }
      .panel { display: flex; gap: 12px; align-items: center; padding: 10px 12px 10px 10px;
        background: rgba(28,24,20,0.92); border: 1px solid rgba(255,255,255,0.1); border-radius: 14px;
        box-shadow: 0 10px 30px rgba(0,0,0,0.35); backdrop-filter: blur(8px); max-width: 420px; }
      .mini { width: 112px; height: 63px; border-radius: 8px; object-fit: cover;
        background: #000; flex: none; }
      .mini.mirror { transform: scaleX(-1); }
      .info { min-width: 0; flex: 1; cursor: grab; }
      .title { font-weight: 700; font-size: 14px; display: flex; align-items: center; gap: 6px; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #e8b04a; flex: none; }
      .dot.live { background: #4cc06a; }
      .sub { opacity: .7; font-size: 12px; margin-top: 2px; }
      .btns { display: flex; flex-direction: column; gap: 6px; }
      button { font: inherit; border: 0; border-radius: 9px; padding: 7px 12px; cursor: pointer; white-space: nowrap; }
      .primary { background: #e8b04a; color: #231a0e; font-weight: 700; }
      .primary:hover { background: #f2c062; }
      .ghost { background: rgba(255,255,255,0.08); color: inherit; }
      .ghost:hover { background: rgba(255,255,255,0.16); }
      .chip { display: none; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 999px;
        background: rgba(28,24,20,0.88); border: 1px solid rgba(255,255,255,0.1); cursor: pointer;
        box-shadow: 0 6px 18px rgba(0,0,0,0.3); }
      .collapsed .panel { display: none; }
      .collapsed .chip { display: inline-flex; }
      .min { position: absolute; top: -8px; right: -8px; width: 22px; height: 22px; padding: 0; border-radius: 50%;
        background: #3a332b; color: #fff; font-size: 13px; line-height: 22px; }
    `;

    function build() {
      host = el('div');
      host.setAttribute('data-doorway', '');
      root = host.attachShadow({ mode: 'closed' });
      const style = el('style');
      style.textContent = CSS;
      const wrap = el('div', 'wrap');
      const panel = el('div', 'panel');
      const mini = el('video', 'mini');
      mini.setAttribute('data-doorway-own', '');
      mini.muted = true; mini.autoplay = true; mini.playsInline = true;
      const info = el('div', 'info');
      const title = el('div', 'title');
      const dot = el('span', 'dot');
      const titleText = el('span', null, '');
      title.append(dot, titleText);
      const sub = el('div', 'sub', '');
      info.append(title, sub);
      const btns = el('div', 'btns');
      const primary = el('button', 'primary', 'Make my entrance');
      const secondary = el('button', 'ghost', 'Cancel');
      btns.append(primary, secondary);
      const min = el('button', 'min', '–');
      min.title = 'Minimize';
      panel.append(mini, info, btns, min);
      panel.style.position = 'relative';
      const chip = el('div', 'chip');
      const chipDot = el('span', 'dot');
      const chipText = el('span', null, 'Doorway');
      chip.append(chipDot, chipText);
      wrap.append(panel, chip);
      root.append(style, wrap);

      primary.addEventListener('click', () => {
        const m = director.mode;
        if (m === 'live' || m === 'entering' || m === 'preview') director.leave();
        else director.enter();
      });
      secondary.addEventListener('click', () => director.leave());
      // (in preview, the primary button's leave() puts the door up early)
      min.addEventListener('click', () => { collapsed = true; refresh(); });
      chip.addEventListener('click', () => { collapsed = false; clearTimeout(autoCollapseTimer); refresh(); });

      // drag by the text area
      let drag = null;
      info.addEventListener('pointerdown', (e) => {
        const r = wrap.getBoundingClientRect();
        drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        info.setPointerCapture(e.pointerId);
      });
      info.addEventListener('pointermove', (e) => {
        if (!drag) return;
        wrap.style.left = Math.max(0, e.clientX - drag.dx) + 'px';
        wrap.style.top = Math.max(0, e.clientY - drag.dy) + 'px';
        wrap.style.bottom = 'auto';
      });
      info.addEventListener('pointerup', () => { drag = null; });

      els = { wrap, mini, dot, titleText, sub, primary, secondary, chipDot, chipText };
      (document.body || document.documentElement).appendChild(host);
    }

    let lastMode = null;
    function refresh() {
      const active = videoPipelines.size > 0 && settings.enabled && settings.showOverlay;
      if (!active) { if (host) host.style.display = 'none'; return; }
      if (!document.body) { setTimeout(refresh, 200); return; }
      if (!host) build();
      if (!host.isConnected) document.body.appendChild(host);
      host.style.display = '';

      // mini preview: what others see (once you're in the call), else your raw camera
      const sending = [...sendPipelines].pop();
      const latest = [...videoPipelines].pop();
      const want = sending ? sending.track : latest && latest.real;
      if (want && els.miniTrack !== want) {
        els.miniTrack = want;
        els.mini.srcObject = new MediaStream([want]);
        els.mini.classList.toggle('mirror', !sending);
        els.mini.play().catch(() => {});
      }

      const m = director.mode;
      if (m !== lastMode) {
        clearTimeout(autoCollapseTimer);
        if (m === 'live') autoCollapseTimer = setTimeout(() => { collapsed = true; refresh(); }, 2500);
        else if (m === 'waiting' && lastMode === null) collapsed = false;
        lastMode = m;
      }
      const live = m === 'live' || m === 'preview';
      const cd = Number(settings.countdown) || 0;
      const copy = {
        preview:   ['Getting ready', 'This is your normal camera: check your look and set effects. The door goes up when you join.', 'Close the door now', null],
        waiting:   ['Behind the door', 'The call sees your door' + (settings.muteBehindDoor ? ' and can\'t hear you' : '') + '. Enter when ready (Alt+Shift+E).', 'Make my entrance', null],
        countdown: ['Counting down…', `Door opens after the ${cd}s countdown.`, 'Open now', 'Cancel'],
        entering:  ['Opening the door…', 'Here you come.', 'Step out', null],
        live:      ["You're in", 'Step out to go back behind the door (Alt+Shift+D).', 'Step out', null],
        leaving:   ['Stepping out…', 'Closing the door.', 'Make my entrance', null],
      }[m];
      els.titleText.textContent = copy[0];
      let blurNote = '';
      if (wantsBlur()) {
        const st = appearance.status();
        blurNote = st === 'ready' ? ' Doorway blur: on.' : st === 'failed' ? ' Doorway blur unavailable on this site.' : ' Doorway blur: loading…';
      } else if (m === 'preview') {
        blurNote = ' Set your background in Meet as usual. The door always stays sharp.';
      }
      els.sub.textContent = copy[1] + blurNote + ' Only you see this panel.';
      els.primary.textContent = copy[2];
      els.secondary.style.display = copy[3] ? '' : 'none';
      if (copy[3]) els.secondary.textContent = copy[3];
      els.dot.classList.toggle('live', live);
      els.chipDot.classList.toggle('live', live);
      els.chipText.textContent = m === 'preview' ? 'Doorway · getting ready' : live ? 'Doorway · in the call' : 'Doorway · behind the door';
      els.wrap.classList.toggle('collapsed', collapsed);
    }

    return { refresh };
  })();
})();
