// Builds the loadable extension into ./extension
import { build } from 'esbuild';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const out = 'extension';
const test = process.argv.includes('--test'); // also run the content script on localhost

rmSync(out, { recursive: true, force: true });
mkdirSync(out + '/ort', { recursive: true });
cpSync('static', out, { recursive: true });
for (const f of ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) {
  cpSync('node_modules/onnxruntime-web/dist/' + f, `${out}/ort/${f}`);
}
if (test) {
  const m = JSON.parse(readFileSync(out + '/manifest.json', 'utf8'));
  m.content_scripts[0].matches.push('http://localhost/*');
  writeFileSync(out + '/manifest.json', JSON.stringify(m, null, 2));
}

const common = { bundle: true, outdir: out + '/dist', target: 'chrome116', logLevel: 'info', legalComments: 'none' };
await build({
  ...common,
  format: 'esm',
  entryPoints: ['src/background.js', 'src/offscreen.js', 'src/stt-worker.js', 'src/popup.js', 'src/options.js'],
});
await build({ ...common, format: 'iife', entryPoints: ['src/content.js', 'src/audio-worklet.js'] });
