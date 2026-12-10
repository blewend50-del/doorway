/*
 * Doorway — ISOLATED-world bridge.
 * Relays settings (chrome.storage) and commands (popup / keyboard shortcuts) to the
 * MAIN-world script, and reports status back to the popup.
 */
(() => {
  const TAG = '__doorway';
  const DEFAULTS = {
    enabled: true, name: '', tagline: 'is at the door', countdown: 5,
    doorStyle: 'oak', wall: 'warm', sound: false, volume: 0.6, showOverlay: true, previewUntilJoin: true, background: 'none', muteBehindDoor: true,
  };
  let lastStatus = { hasCamera: false, mode: 'waiting' };

  const toMain = (msg) => window.postMessage({ [TAG]: 'toMain', ...msg }, location.origin);
  const pushSettings = () => chrome.storage.sync.get(DEFAULTS, (s) => toMain({ type: 'settings', settings: s }));

  pushSettings();
  chrome.storage.onChanged.addListener((_, area) => { if (area === 'sync') pushSettings(); });

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data[TAG] !== 'toBridge') return;
    if (e.data.type === 'hello') pushSettings();
    else if (e.data.type === 'needAssets') sendAssets();
    else if (e.data.type === 'status') lastStatus = e.data.status;
  });

  // Background-blur model files, fetched here (extension context) and handed to the page script,
  // because meeting sites' security policies block the page from loading them itself.
  async function sendAssets() {
    try {
      const get = async (f) => {
        const r = await fetch(chrome.runtime.getURL(`vendor/${f}`));
        if (!r.ok) throw new Error(`${f}: ${r.status}`);
        return r.arrayBuffer();
      };
      const [wasm, model] = await Promise.all([get('vision_wasm_internal.wasm'), get('selfie_segmenter_landscape.tflite')]);
      window.postMessage({ [TAG]: 'toMain', type: 'assets', wasm, model }, location.origin, [wasm, model]);
    } catch (err) {
      toMain({ type: 'assets', error: String(err && err.message || err) });
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.source !== 'doorway') return false;
    if (msg.cmd && msg.cmd !== 'status') toMain({ type: 'command', cmd: msg.cmd });
    // Only the frame that actually holds the camera answers, so the popup gets the right one.
    if (lastStatus.hasCamera) {
      setTimeout(() => sendResponse(lastStatus), msg.cmd === 'status' ? 0 : 60);
      return true;
    }
    return false;
  });
})();
