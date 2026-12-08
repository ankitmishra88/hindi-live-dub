import { pipeline, env } from '@huggingface/transformers';

// MV3 forbids remote code, so the ONNX runtime files ship inside the extension.
const base = new URL('../ort/', import.meta.url).href;
env.allowLocalModels = false;
env.useWasmCache = false;
env.backends.onnx.wasm.wasmPaths = {
  mjs: base + 'ort-wasm-simd-threaded.asyncify.mjs',
  wasm: base + 'ort-wasm-simd-threaded.asyncify.wasm',
};

let transcriber = null;
let device = null;

async function hasGpu() {
  try {
    return !!(navigator.gpu && (await navigator.gpu.requestAdapter()));
  } catch {
    return false;
  }
}

// One backend per worker: a failed WebGPU start poisons the runtime, so the
// caller retries in a fresh worker with forceWasm.
async function load(model, forceWasm) {
  const files = new Map();
  let lastPost = 0;
  const progress_callback = (p) => {
    if (p.status !== 'progress' || !p.total) return;
    files.set(p.file, [p.loaded, p.total]);
    if (Date.now() - lastPost < 250) return;
    lastPost = Date.now();
    let loaded = 0;
    let total = 0;
    for (const [l, t] of files.values()) {
      loaded += l;
      total += t;
    }
    self.postMessage({ type: 'progress', loaded, total });
  };
  const gpu = !forceWasm && (await hasGpu());
  device = gpu ? 'webgpu' : 'wasm';
  self.postMessage({ type: 'stage', stage: 'download', device });
  const opts = gpu
    ? { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } }
    : { device: 'wasm', dtype: 'q8' };
  transcriber = await pipeline('automatic-speech-recognition', model, { ...opts, progress_callback });
  self.postMessage({ type: 'stage', stage: 'warmup', device });
  // Warm-up run: compiles shaders and catches a broken backend before real audio arrives.
  await transcriber(new Float32Array(16000));
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'load') {
      try {
        await load(msg.model, msg.forceWasm);
      } catch (err) {
        self.postMessage({ type: 'load-failed', device, message: String(err?.message || err) });
        return;
      }
      self.postMessage({ type: 'ready', device });
    } else if (msg.type === 'transcribe') {
      const out = await transcriber(msg.samples);
      self.postMessage({ type: 'result', id: msg.id, text: out.text || '' });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: msg.id, message: String(err?.message || err) });
  }
};
