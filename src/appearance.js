/*
 * Doorway — appearance effects (background blur) applied to your camera BEFORE the door
 * scene is drawn, so the door stays sharp and opens onto your already-styled camera.
 *
 * Uses MediaPipe's selfie segmenter (Apache-2.0), bundled in vendor/. Runs on CPU, on a
 * small copy of each frame, so it stays cheap.
 *
 * createAppearance(loadAssets) -> { process(src, w, h, background, tsMs) -> canvas|null, status() }
 *   loadAssets: async () => ({ wasm: ArrayBuffer, model: ArrayBuffer })
 *   background: 'none' | 'light' | 'strong'
 *   process() returns null when it can't (yet) apply the effect; caller uses the raw frame.
 */
(() => {
  if (globalThis.__doorwayAppearance) return;

  const SEG_W = 256, SEG_H = 144;  // the landscape model's native input size

  function createAppearance(loadAssets, onStatus = () => {}) {
    let segmenter = null, loading = false, failed = null;
    let lastTs = -1;
    const mk = (w, h) => new OffscreenCanvas(w, h);
    const small = mk(SEG_W, SEG_H), sctx = small.getContext('2d', { willReadFrequently: false });
    let maskC = null, mctx = null, maskImg = null, prev = null;
    let blurC = null, bctx = null, personC = null, pctx = null, outC = null, octx = null;

    async function init() {
      const MP = globalThis.__doorwayMP;
      if (!MP || !MP.ImageSegmenter || !MP.ModuleFactory) throw new Error('MediaPipe bundle missing');
      const { wasm, model } = await loadAssets();
      // Hand MediaPipe our own Emscripten factory + wasm bytes, so it never injects a <script>
      // or fetches anything itself (meeting sites block both). Restore the page's globals after.
      const prevFactory = self.ModuleFactory, prevModule = self.Module;
      self.ModuleFactory = MP.ModuleFactory;
      self.Module = {
        instantiateWasm(imports, done) {
          WebAssembly.instantiate(wasm, imports).then((r) => done(r.instance, r.module));
          return {};
        },
      };
      try {
        segmenter = await MP.ImageSegmenter.createFromOptions(
          { wasmLoaderPath: '', wasmBinaryPath: 'doorway-mediapipe.wasm' },
          {
            baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate: 'CPU' },
            runningMode: 'VIDEO',
            outputConfidenceMasks: true,
            outputCategoryMask: false,
          },
        );
      } finally {
        self.ModuleFactory = prevFactory;
        self.Module = prevModule;
      }
    }

    function ensure() {
      if (segmenter || loading || failed) return;
      loading = true;
      onStatus();
      init()
        .catch((e) => { failed = e; console.warn('[Doorway] background blur unavailable:', e); })
        .finally(() => { loading = false; onStatus(); });
    }

    function sizeTo(w, h) {
      if (!outC || outC.width !== w || outC.height !== h) {
        outC = mk(w, h); octx = outC.getContext('2d');
        personC = mk(w, h); pctx = personC.getContext('2d');
        const bw = Math.max(16, Math.round(w / 4)), bh = Math.max(9, Math.round(h / 4));
        blurC = mk(bw, bh); bctx = blurC.getContext('2d');
      }
    }

    function process(src, w, h, background, tsMs) {
      if (!background || background === 'none') return null;
      ensure();
      if (!segmenter) return null;

      // 1) find the person on a small copy of the frame
      sctx.drawImage(src, 0, 0, SEG_W, SEG_H);
      const ts = Math.max(tsMs, lastTs + 1);
      lastTs = ts;
      let conf, mw, mh;
      const result = segmenter.segmentForVideo(small, ts);
      try {
        const m = result.confidenceMasks && result.confidenceMasks[0];
        if (!m) return null;
        mw = m.width; mh = m.height;
        conf = m.getAsFloat32Array();
      } finally {
        result.close && result.close();
      }

      // 2) person mask -> alpha image, smoothed over time to avoid flicker
      if (!maskC || maskC.width !== mw || maskC.height !== mh) {
        maskC = mk(mw, mh); mctx = maskC.getContext('2d');
        maskImg = mctx.createImageData(mw, mh);
        prev = new Float32Array(mw * mh);
      }
      const d = maskImg.data;
      for (let i = 0; i < conf.length; i++) {
        let a = prev[i] * 0.35 + conf[i] * 0.65;
        prev[i] = a;
        a = (a - 0.25) / 0.5;                       // tighten the edge
        a = a < 0 ? 0 : a > 1 ? 1 : a * a * (3 - 2 * a);
        d[i * 4 + 3] = a * 255;
      }
      mctx.putImageData(maskImg, 0, 0);

      sizeTo(w, h);
      // 3) blurred background: blur a quarter-size copy, scale it back up
      const radius = (background === 'strong' ? 7 : 3) * (blurC.width / 320);
      bctx.filter = `blur(${radius.toFixed(1)}px)`;
      bctx.drawImage(src, 0, 0, blurC.width, blurC.height);
      bctx.filter = 'none';
      octx.imageSmoothingEnabled = true;
      octx.drawImage(blurC, 0, 0, w, h);

      // 4) sharp person on top
      pctx.globalCompositeOperation = 'source-over';
      pctx.clearRect(0, 0, w, h);
      pctx.drawImage(src, 0, 0, w, h);
      pctx.globalCompositeOperation = 'destination-in';
      pctx.imageSmoothingEnabled = true;
      pctx.drawImage(maskC, 0, 0, w, h);
      pctx.globalCompositeOperation = 'source-over';
      octx.drawImage(personC, 0, 0);
      return outC;
    }

    return {
      process,
      status: () => (failed ? 'failed' : segmenter ? 'ready' : loading ? 'loading' : 'idle'),
    };
  }

  globalThis.__doorwayAppearance = { createAppearance };
})();
