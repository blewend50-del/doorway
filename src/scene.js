/*
 * Doorway — scene renderer + entrance director.
 *
 * Pure drawing code with no page or extension dependencies, so it is shared by
 * the in-call pipeline (inject.js) and the preview studio (preview/).
 *
 * Exposes globalThis.__doorwayScene = { DEFAULTS, TIMING, computeView, drawFrame, createDirector }
 */
(() => {
  if (globalThis.__doorwayScene) return;

  const DEFAULTS = {
    enabled: true,
    name: '',
    tagline: 'is at the door',
    countdown: 5,          // seconds; 0 = no countdown
    doorStyle: 'oak',      // oak | walnut | white | navy | red | sage
    wall: 'warm',          // warm | slate | dark
    sound: false,          // mix entrance sounds into your mic
    volume: 0.6,
    showOverlay: true,
    background: 'none',     // none | light | strong  (Doorway's own blur, applied before the door)
    muteBehindDoor: true,   // the call can't hear you until the door opens
    previewUntilJoin: true, // show your real camera in the pre-join screen; door goes up when you join
  };

  // Entrance timeline (ms from the moment the door starts opening)
  const TIMING = {
    doorStart: 0,
    doorEnd: 1300,
    zoomStart: 800,
    zoomEnd: 2300,
    enterTotal: 2400,
    leaveTotal: 1800,
  };

  const DOORS = {
    oak:    { base: '#9a6538', dark: '#5e3a1d', light: '#c48d58' },
    walnut: { base: '#5b3a24', dark: '#2f1d0e', light: '#80583a' },
    white:  { base: '#ebe7df', dark: '#b9b1a3', light: '#ffffff' },
    navy:   { base: '#2b3d5c', dark: '#162238', light: '#4a6591' },
    red:    { base: '#8e2a2a', dark: '#521313', light: '#b8504a' },
    sage:   { base: '#7d9273', dark: '#4c5e45', light: '#a3b598' },
  };

  const WALLS = {
    warm:  { top: '#e3d6c1', bottom: '#cbb99c', floor: '#6b4f36', floorDark: '#3e2c1c', trim: '#f4eee4', text: '#2b2620', accent: '#b8742f' },
    slate: { top: '#a9b4bf', bottom: '#8592a0', floor: '#4a4f57', floorDark: '#2a2d32', trim: '#e9edf1', text: '#1c222b', accent: '#2f6fb0' },
    dark:  { top: '#2d3038', bottom: '#1f2127', floor: '#17181c', floorDark: '#0b0b0d', trim: '#4a4e58', text: '#f3efe8', accent: '#e8b04a' },
  };

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const seg = (t, a, b) => clamp01((t - a) / (b - a));

  /**
   * Everything the renderer needs, as a pure function of (mode, ms elapsed in mode).
   * mode: preview | waiting | countdown | entering | live | leaving
   * (preview = pre-join screen: your real camera, so you can check yourself and set effects)
   */
  function computeView(mode, elapsed, settings, now = elapsed) {
    const v = {
      mode,
      open: 0,          // door swing 0..1
      zoom: 0,          // push through doorway 0..1
      textAlpha: 1,
      plaqueAlpha: 0,
      count: 0,
      countFrac: 0,
      glow: 0.55 + 0.15 * Math.sin(now / 700),
      passthrough: false,
    };

    if (mode === 'live' || mode === 'preview') {
      v.open = 1; v.zoom = 1; v.textAlpha = 0; v.passthrough = true;
      return v;
    }

    if (mode === 'countdown') {
      const total = Math.max(0, settings.countdown) * 1000;
      const remaining = Math.max(0, total - elapsed);
      v.count = Math.max(1, Math.ceil(remaining / 1000));
      v.countFrac = 1 - (remaining % 1000) / 1000;
      if (remaining === 0) v.countFrac = 1;
      v.plaqueAlpha = clamp01(elapsed / 250);
      v.glow = 0.7 + 0.3 * Math.sin(now / 220) * 0.5 + 0.15 * clamp01(elapsed / total);
      return v;
    }

    let t; // position on the entrance timeline
    if (mode === 'entering') t = elapsed;
    else if (mode === 'leaving') t = TIMING.enterTotal * (1 - clamp01(elapsed / TIMING.leaveTotal));
    else t = 0; // waiting

    v.open = easeInOutCubic(seg(t, TIMING.doorStart, TIMING.doorEnd));
    v.zoom = easeInOutCubic(seg(t, TIMING.zoomStart, TIMING.zoomEnd));
    v.textAlpha = 1 - easeOutCubic(seg(t, 0, 450));
    v.plaqueAlpha = mode === 'entering' ? 1 - seg(t, 0, 200) : 0;
    v.count = 0;
    v.glow = lerp(v.glow, 1, v.open);
    return v;
  }

  // ---------------------------------------------------------------- drawing

  function layout(w, h) {
    const Dh = h * 0.78;
    const Dw = Dh * 0.5;
    const landscape = w / h > 1.15;
    const cx = landscape ? w * 0.36 : w * 0.5;
    const floorY = h * 0.9;
    const x0 = cx - Dw / 2;
    const y0 = floorY - Dh;
    const casing = Dw * 0.09;
    return { Dw, Dh, cx, cy: y0 + Dh / 2, x0, y0, floorY, casing, landscape };
  }

  // Video "cover"-fit into a rect
  function drawCover(ctx, src, sw, sh, rx, ry, rw, rh) {
    const s = Math.max(rw / sw, rh / sh);
    const dw = sw * s, dh = sh * s;
    ctx.drawImage(src, rx + (rw - dw) / 2, ry + (rh - dh) / 2, dw, dh);
  }

  function fitFont(ctx, text, weight, size, maxWidth, family) {
    let s = size;
    ctx.font = `${weight} ${s}px ${family}`;
    while (s > 8 && ctx.measureText(text).width > maxWidth) {
      s *= 0.92;
      ctx.font = `${weight} ${s}px ${family}`;
    }
    return s;
  }

  const FONT = '"Inter", "Segoe UI", system-ui, -apple-system, Helvetica, Arial, sans-serif';

  /**
   * Draw one composited frame.
   * src: CanvasImageSource (VideoFrame, <video>, canvas) or null; sw/sh its pixel size.
   */
  function drawFrame(ctx, w, h, src, sw, sh, view, settings) {
    const door = DOORS[settings.doorStyle] || DOORS.oak;
    const wall = WALLS[settings.wall] || WALLS.warm;
    const L = layout(w, h);

    // Camera: push from the room into the doorway
    const sMax = Math.max(w / L.Dw, h / L.Dh) * 1.1;
    const s = Math.exp(Math.log(sMax) * view.zoom);
    const tcx = lerp(L.cx, w / 2, view.zoom);
    const tcy = lerp(L.cy, h / 2, view.zoom);
    const toScreen = (x, y) => [(x - L.cx) * s + tcx, (y - L.cy) * s + tcy];
    const setWorld = () => ctx.setTransform(s, 0, 0, s, tcx - L.cx * s, tcy - L.cy * s);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // ---- wall, floor, casing (world space)
    setWorld();
    const wx0 = L.cx - w * 2, wx1 = L.cx + w * 2;
    let g = ctx.createLinearGradient(0, 0, 0, L.floorY);
    g.addColorStop(0, wall.top);
    g.addColorStop(1, wall.bottom);
    ctx.fillStyle = g;
    ctx.fillRect(wx0, -h, wx1 - wx0, L.floorY + h);

    // chair rail
    ctx.fillStyle = 'rgba(0,0,0,0.06)';
    ctx.fillRect(wx0, L.floorY - h * 0.36, wx1 - wx0, h * 0.008);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(wx0, L.floorY - h * 0.36 + h * 0.008, wx1 - wx0, h * 0.004);

    // floor
    g = ctx.createLinearGradient(0, L.floorY, 0, h * 1.6);
    g.addColorStop(0, wall.floor);
    g.addColorStop(1, wall.floorDark);
    ctx.fillStyle = g;
    ctx.fillRect(wx0, L.floorY, wx1 - wx0, h);

    // baseboard
    ctx.fillStyle = wall.trim;
    ctx.fillRect(wx0, L.floorY - h * 0.035, wx1 - wx0, h * 0.035);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(wx0, L.floorY - h * 0.004, wx1 - wx0, h * 0.004);

    // casing (door trim) with drop shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = h * 0.02;
    ctx.shadowOffsetY = h * 0.006;
    ctx.fillStyle = wall.trim;
    ctx.fillRect(L.x0 - L.casing, L.y0 - L.casing, L.Dw + L.casing * 2, L.Dh + L.casing);
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = Math.max(1, h * 0.002);
    ctx.strokeRect(L.x0 - L.casing * 0.45, L.y0 - L.casing * 0.45, L.Dw + L.casing * 0.9, L.Dh + L.casing * 0.45);

    // ---- the room behind the door: your live video, clipped to the doorway (screen space)
    const [ox0, oy0] = toScreen(L.x0, L.y0);
    const [ox1, oy1] = toScreen(L.x0 + L.Dw, L.floorY);
    const vx0 = Math.max(0, ox0), vy0 = Math.max(0, oy0);
    const vx1 = Math.min(w, ox1), vy1 = Math.min(h, oy1);

    if (view.open > 0.001 && vx1 > vx0 && vy1 > vy0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox0, oy0, ox1 - ox0, oy1 - oy0);
      ctx.clip();
      ctx.fillStyle = '#111';
      ctx.fillRect(vx0, vy0, vx1 - vx0, vy1 - vy0);
      if (src && sw && sh) drawCover(ctx, src, sw, sh, vx0, vy0, vx1 - vx0, vy1 - vy0);

      // shadow thrown by the door into the gap
      if (view.open < 1) {
        const theta = view.open * (Math.PI / 180) * 88;
        const [fx] = toScreen(L.x0 + L.Dw * Math.cos(theta), 0);
        const sg = ctx.createLinearGradient(fx, 0, fx + (ox1 - ox0) * 0.45, 0);
        sg.addColorStop(0, `rgba(0,0,0,${0.55 * (1 - view.open)})`);
        sg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = sg;
        ctx.fillRect(ox0, oy0, ox1 - ox0, oy1 - oy0);
      }
      ctx.restore();
    }

    // ---- light under / spilling from the door (world space)
    setWorld();
    const glowA = clamp01(view.glow) * (1 - view.zoom);
    if (glowA > 0.01) {
      const gy = L.floorY;
      const rg = ctx.createRadialGradient(L.cx, gy, 0, L.cx, gy, L.Dw * 0.9);
      rg.addColorStop(0, `rgba(255,214,150,${0.55 * glowA})`);
      rg.addColorStop(1, 'rgba(255,214,150,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(L.cx - L.Dw, gy, L.Dw * 2, h * 0.1);
      if (view.open < 0.02) {
        ctx.fillStyle = `rgba(255,226,170,${0.85 * glowA})`;
        ctx.fillRect(L.x0 + L.Dw * 0.04, gy - h * 0.004, L.Dw * 0.92, h * 0.004);
      }
    }
    if (view.open > 0.01) {
      // wedge of light on the floor
      const spread = L.Dw * 1.2 * view.open;
      ctx.beginPath();
      ctx.moveTo(L.x0, L.floorY);
      ctx.lineTo(L.x0 + L.Dw, L.floorY);
      ctx.lineTo(L.x0 + L.Dw + spread * 0.6, h * 1.2);
      ctx.lineTo(L.x0 - spread * 0.2, h * 1.2);
      ctx.closePath();
      const lg = ctx.createLinearGradient(0, L.floorY, 0, h * 1.2);
      lg.addColorStop(0, `rgba(255,220,160,${0.35 * view.open * (1 - view.zoom * 0.5)})`);
      lg.addColorStop(1, 'rgba(255,220,160,0)');
      ctx.fillStyle = lg;
      ctx.fill();
    }

    // ---- the door itself (world space)
    if (view.open < 0.999) drawDoor(ctx, L, view, door, h);

    // ---- name on the wall
    if (view.textAlpha > 0.01) drawWallText(ctx, w, h, L, view, settings, wall);

    // subtle vignette (fades out as we push in)
    const vigA = 0.35 * (1 - view.zoom);
    if (vigA > 0.01) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, `rgba(0,0,0,${vigA})`);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.restore();
  }

  function drawDoor(ctx, L, view, door, h) {
    const theta = view.open * (Math.PI / 180) * 88;
    const cos = Math.cos(theta), sin = Math.sin(theta);
    const pScale = 1 / (1 + 0.45 * sin);     // far edge looks shorter
    const fx = L.x0 + L.Dw * cos;
    const half = L.Dh / 2;

    // map door-local (u: hinge->free, v: top->bottom) to world
    const P = (u, v) => {
      const x = lerp(L.x0, fx, u);
      const k = lerp(1, pScale, u);
      const top = L.cy - half * k;
      const bot = L.cy + half * k;
      return [x, lerp(top, bot, v)];
    };
    const quad = (u0, v0, u1, v1) => {
      ctx.beginPath();
      ctx.moveTo(...P(u0, v0));
      ctx.lineTo(...P(u1, v0));
      ctx.lineTo(...P(u1, v1));
      ctx.lineTo(...P(u0, v1));
      ctx.closePath();
    };

    // door thickness (edge visible as it swings)
    if (sin > 0.01) {
      const t = L.Dw * 0.06 * sin;
      ctx.beginPath();
      ctx.moveTo(...P(1, 0));
      ctx.lineTo(P(1, 0)[0] + t, P(1, 0)[1] + t * 0.3);
      ctx.lineTo(P(1, 1)[0] + t, P(1, 1)[1] - t * 0.3);
      ctx.lineTo(...P(1, 1));
      ctx.closePath();
      ctx.fillStyle = door.dark;
      ctx.fill();
    }

    // slab
    quad(0, 0, 1, 1);
    const g = ctx.createLinearGradient(L.x0, 0, Math.max(fx, L.x0 + 1), 0);
    g.addColorStop(0, door.base);
    g.addColorStop(1, door.light);
    ctx.fillStyle = g;
    ctx.fill();

    // wood grain
    ctx.save();
    quad(0, 0, 1, 1);
    ctx.clip();
    ctx.lineWidth = Math.max(0.5, h * 0.0012);
    for (let i = 1; i < 18; i++) {
      const u = i / 18 + Math.sin(i * 12.9) * 0.01;
      ctx.strokeStyle = `rgba(0,0,0,${0.035 + 0.03 * ((i * 7) % 3) / 3})`;
      ctx.beginPath();
      ctx.moveTo(...P(u, 0));
      ctx.lineTo(...P(u, 1));
      ctx.stroke();
    }
    ctx.restore();

    // raised panels (bevelled)
    const panels = [
      [0.13, 0.07, 0.46, 0.44], [0.54, 0.07, 0.87, 0.44],
      [0.13, 0.52, 0.46, 0.93], [0.54, 0.52, 0.87, 0.93],
    ];
    const lw = Math.max(1, h * 0.003);
    for (const [u0, v0, u1, v1] of panels) {
      quad(u0, v0, u1, v1);
      ctx.fillStyle = 'rgba(0,0,0,0.07)';
      ctx.fill();
      ctx.lineWidth = lw;
      // shadowed top/left
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath(); ctx.moveTo(...P(u0, v1)); ctx.lineTo(...P(u0, v0)); ctx.lineTo(...P(u1, v0)); ctx.stroke();
      // lit bottom/right
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath(); ctx.moveTo(...P(u1, v0)); ctx.lineTo(...P(u1, v1)); ctx.lineTo(...P(u0, v1)); ctx.stroke();
      // inner field
      const iu = (u1 - u0) * 0.14, iv = (v1 - v0) * 0.08;
      quad(u0 + iu, v0 + iv, u1 - iu, v1 - iv);
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.12)';
      ctx.stroke();
    }

    // shade the slab as it turns away from the light
    if (sin > 0) {
      quad(0, 0, 1, 1);
      ctx.fillStyle = `rgba(0,0,0,${0.45 * sin})`;
      ctx.fill();
    }

    // knob + plate
    const [kx, ky] = P(0.9, 0.53);
    const sc = lerp(1, pScale, 0.9);
    const r = L.Dw * 0.042 * sc;
    const squash = Math.max(0.2, cos);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.ellipse(kx + r * 0.25 * squash, ky + r * 0.35, r * squash, r, 0, 0, Math.PI * 2);
    ctx.fill();
    const kg = ctx.createRadialGradient(kx - r * 0.35 * squash, ky - r * 0.35, r * 0.1, kx, ky, r);
    kg.addColorStop(0, '#fff3c4');
    kg.addColorStop(0.45, '#d6a84a');
    kg.addColorStop(1, '#7a5317');
    ctx.fillStyle = kg;
    ctx.beginPath();
    ctx.ellipse(kx, ky, r * squash, r, 0, 0, Math.PI * 2);
    ctx.fill();

    // countdown plaque
    if (view.plaqueAlpha > 0.01 && view.count > 0) {
      const [px, py] = P(0.5, 0.255);
      const pr = L.Dw * 0.25;
      ctx.save();
      ctx.globalAlpha = view.plaqueAlpha;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = pr * 0.25;
      ctx.shadowOffsetY = pr * 0.06;
      ctx.fillStyle = 'rgba(252,246,234,0.96)';
      ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
      ctx.shadowColor = 'transparent';
      // track
      ctx.lineWidth = pr * 0.11;
      ctx.strokeStyle = 'rgba(0,0,0,0.1)';
      ctx.beginPath(); ctx.arc(px, py, pr * 0.82, 0, Math.PI * 2); ctx.stroke();
      // progress within this second
      ctx.strokeStyle = '#d18b2c';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(px, py, pr * 0.82, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp01(view.countFrac));
      ctx.stroke();
      // number (pulses on each new second)
      const pop = 1 + 0.18 * Math.max(0, 1 - view.countFrac * 4);
      ctx.fillStyle = '#2b2118';
      ctx.font = `800 ${pr * 1.05 * pop}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(view.count), px, py + pr * 0.05);
      ctx.restore();
    }
  }

  function drawWallText(ctx, w, h, L, view, settings, wall) {
    const name = (settings.name || '').trim() || 'Your guest';
    const line2 = view.mode === 'countdown'
      ? 'is coming in…'
      : (settings.tagline || '').trim() || 'is at the door';

    ctx.save();
    ctx.globalAlpha = view.textAlpha;
    ctx.textBaseline = 'alphabetic';
    let tx, maxW, align;
    if (L.landscape) {
      tx = L.x0 + L.Dw + L.casing + w * 0.06;
      maxW = w * 0.95 - tx;
      align = 'left';
    } else {
      tx = L.cx; maxW = w * 0.9; align = 'center';
    }
    ctx.textAlign = align;
    const nameY = L.landscape ? h * 0.47 : L.y0 - h * 0.02;
    const ns = fitFont(ctx, name, 800, h * 0.085, maxW, FONT);
    // accent bar
    if (L.landscape) {
      ctx.fillStyle = wall.accent;
      ctx.fillRect(tx, nameY - ns * 1.25, Math.min(maxW, w * 0.05), Math.max(2, h * 0.007));
    }
    ctx.fillStyle = wall.text;
    ctx.fillText(name, tx, nameY);
    fitFont(ctx, line2, 500, h * 0.042, maxW, FONT);
    ctx.globalAlpha = view.textAlpha * 0.72;
    ctx.fillText(line2, tx, nameY + h * 0.065);
    ctx.restore();
  }

  // --------------------------------------------------------------- director

  /**
   * Owns the entrance state machine. One per page; every camera pipeline reads from it.
   * onCue(name, arg) fires for sound effects: knock, tick, creak, whoosh, chime.
   */
  function createDirector({ getSettings, onCue = () => {}, onChange = () => {}, initialMode = 'waiting' }) {
    let mode = initialMode;
    let t0 = performance.now();
    let lastCount = null;
    let fired = new Set();

    const set = (m) => {
      mode = m;
      t0 = performance.now();
      lastCount = null;
      fired = new Set();
      onChange(mode);
    };

    function enter() {
      const cd = Math.max(0, Number(getSettings().countdown) || 0);
      if (mode === 'waiting' || mode === 'leaving' || mode === 'preview') {
        onCue('knock');
        set(cd > 0 ? 'countdown' : 'entering');
      } else if (mode === 'countdown') {
        set('entering'); // pressing again skips the countdown
      }
    }

    function leave() {
      if (mode === 'live' || mode === 'entering') set('leaving');
      else if (mode === 'countdown' || mode === 'preview') set('waiting');
    }

    function toggle() {
      if (mode === 'waiting' || mode === 'leaving') enter();
      else leave();
    }

    // Called when your camera starts being sent to the call: close the door.
    function join() {
      if (mode === 'preview') set('waiting');
    }

    function update(now = performance.now()) {
      const el = now - t0;
      const settings = getSettings();
      if (mode === 'countdown') {
        const total = Math.max(0, settings.countdown) * 1000;
        const n = Math.max(1, Math.ceil((total - el) / 1000));
        if (n !== lastCount && el < total) { lastCount = n; onCue('tick', n); }
        if (el >= total) set('entering');
      } else if (mode === 'entering') {
        if (!fired.has('creak')) { fired.add('creak'); onCue('creak'); }
        if (el >= TIMING.zoomStart && !fired.has('whoosh')) { fired.add('whoosh'); onCue('whoosh'); }
        if (el >= TIMING.enterTotal) { set('live'); onCue('chime'); }
      } else if (mode === 'leaving') {
        if (el >= TIMING.leaveTotal) set('waiting');
      }
    }

    function view(now = performance.now()) {
      update(now);
      return computeView(mode, now - t0, getSettings(), now);
    }

    return {
      enter, leave, toggle, join, update, view,
      get mode() { return mode; },
      reset(m = 'waiting') { set(m); },
    };
  }

  globalThis.__doorwayScene = { DEFAULTS, TIMING, DOORS, WALLS, computeView, drawFrame, createDirector };
})();
