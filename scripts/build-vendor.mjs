// Rebuilds vendor/ from npm packages. The built files are committed so the extension
// can be loaded unpacked without a build step. Run: npm install && npm run build:vendor
import { build } from 'esbuild';
import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';

const MP = 'node_modules/@mediapipe/tasks-vision';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite';

// 1) tasks-vision as a classic script (content scripts can't be ES modules)
const res = await build({
  stdin: { contents: "import { ImageSegmenter } from '@mediapipe/tasks-vision'; globalThis.__doorwayMP = { ImageSegmenter };", resolveDir: '.' },
  bundle: true, format: 'iife', minify: true, write: false, legalComments: 'none',
});
// 2) the Emscripten loader, wrapped so it never touches the page's own globals
//    (Meet etc. may use their own ModuleFactory/Module)
const loader = readFileSync(`${MP}/wasm/vision_wasm_internal.js`, 'utf8');
const wrapped = `(function(){var exports,module,define;\n${loader}\nglobalThis.__doorwayMP.ModuleFactory=ModuleFactory;})();`;
writeFileSync('vendor/mediapipe.js',
  `/* MediaPipe Tasks Vision (Apache-2.0) bundled for Doorway. See vendor/THIRD_PARTY.md */\n${res.outputFiles[0].text}\n${wrapped}\n`);
copyFileSync(`${MP}/wasm/vision_wasm_internal.wasm`, 'vendor/vision_wasm_internal.wasm');

// 3) the selfie segmentation model
if (!existsSync('vendor/selfie_segmenter_landscape.tflite')) {
  const r = await fetch(MODEL_URL);
  if (!r.ok) throw new Error(`model download failed: ${r.status}`);
  writeFileSync('vendor/selfie_segmenter_landscape.tflite', Buffer.from(await r.arrayBuffer()));
}
console.log('vendor/ rebuilt');
