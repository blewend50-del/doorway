/*
 * Doorway — synthesized entrance sounds (no audio files, nothing to license).
 *
 * createSfx(audioContext, destinationNode) -> { play(name, arg), setVolume(v) }
 * Names: knock, tick, creak, whoosh, chime
 */
(() => {
  if (globalThis.__doorwaySfx) return;

  function noiseBuffer(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function createSfx(ctx, destination) {
    const master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(destination);
    const noise = noiseBuffer(ctx, 2);

    const env = (param, t, peak, attack, decay) => {
      param.setValueAtTime(0.0001, t);
      param.exponentialRampToValueAtTime(peak, t + attack);
      param.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    };

    function thump(t) {
      const n = ctx.createBufferSource();
      n.buffer = noise;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 650; lp.Q.value = 1.2;
      const ng = ctx.createGain();
      env(ng.gain, t, 0.9, 0.003, 0.09);
      n.connect(lp).connect(ng).connect(master);
      n.start(t, Math.random()); n.stop(t + 0.15);

      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(140, t);
      o.frequency.exponentialRampToValueAtTime(55, t + 0.12);
      const og = ctx.createGain();
      env(og.gain, t, 0.7, 0.002, 0.12);
      o.connect(og).connect(master);
      o.start(t); o.stop(t + 0.16);
    }

    const sounds = {
      knock() {
        const t = ctx.currentTime + 0.02;
        thump(t); thump(t + 0.17); thump(t + 0.34);
      },
      tick(n) {
        const t = ctx.currentTime + 0.01;
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = n === 1 ? 1318.5 : 1046.5;
        const g = ctx.createGain();
        env(g.gain, t, 0.22, 0.005, 0.12);
        o.connect(g).connect(master);
        o.start(t); o.stop(t + 0.15);
      },
      creak() {
        const t = ctx.currentTime + 0.02;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(150, t);
        o.frequency.linearRampToValueAtTime(95, t + 1.0);
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 11;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 22;
        lfo.connect(lfoGain).connect(o.frequency);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = 950; bp.Q.value = 5;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.16, t + 0.15);
        g.gain.setValueAtTime(0.16, t + 0.7);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
        o.connect(bp).connect(g).connect(master);
        o.start(t); lfo.start(t);
        o.stop(t + 1.1); lfo.stop(t + 1.1);
      },
      whoosh() {
        const t = ctx.currentTime + 0.01;
        const n = ctx.createBufferSource();
        n.buffer = noise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.Q.value = 0.9;
        bp.frequency.setValueAtTime(300, t);
        bp.frequency.exponentialRampToValueAtTime(2600, t + 1.2);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.22, t + 0.6);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
        n.connect(bp).connect(g).connect(master);
        n.start(t); n.stop(t + 1.35);
      },
      chime() {
        const t = ctx.currentTime + 0.01;
        [[880, 0], [1318.5, 0.09]].forEach(([f, d]) => {
          const o = ctx.createOscillator();
          o.type = 'sine'; o.frequency.value = f;
          const g = ctx.createGain();
          env(g.gain, t + d, 0.13, 0.01, 1.1);
          o.connect(g).connect(master);
          o.start(t + d); o.stop(t + d + 1.2);
        });
      },
    };

    return {
      play(name, arg) {
        if (ctx.state !== 'running' || !sounds[name]) return;
        try { sounds[name](arg); } catch (e) { /* never break the call over a sound */ }
      },
      setVolume(v) { master.gain.value = Math.max(0, Math.min(1, Number(v) || 0)); },
    };
  }

  globalThis.__doorwaySfx = { createSfx };
})();
