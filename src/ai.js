// The optional AI package: reading text lines (PaddleOCR PP-OCRv5 mobile, Latin script, Apache 2.0) and filling the
// background behind removed letters (MI-GAN, Picsart AI Research, MIT), run on this computer with ONNX Runtime Web
// (MIT) in WebAssembly. Nothing of it is part of DocPilot itself: it is used only if it is installed (served by the main
// process under app://docpilot/__ai/, see aiDir in electron/main.js). Everything stays offline.
import { detInput, detBoxes, recInput, charList, ctcDecode, lineWords } from './pdf/aitext.js';

const BASE = 'app://docpilot/__ai/';
let present = null; let runtime = null; let chars = null; let enabled = true;
const sessions = new Map();

/** Preferences: use the package when it is installed (on unless switched off). */
export function setAiEnabled(on) { enabled = on !== false; }
/** After installing or removing the package: look for it again, load its models again when they are needed. */
export function aiReset() { present = null; chars = null; sessions.clear(); }

/** Is the AI package installed (and not switched off)? */
export async function aiReady() {
  // (__aiOff only used by the measurements, tests/ocr-bench.js: the same build with and without the package.)
  if (globalThis.__aiOff || !enabled) return false;
  if (present === null) {
    // Asked of the main process first: a request for a missing file would show as an error in the console.
    try {
      present = !!(await window.dp?.aiStatus?.())?.installed;
      if (present) { const r = await fetch(`${BASE}paddle-rec-latin/inference.yml`); present = r.ok; if (r.ok) chars = charList(await r.text()); }
    } catch { present = false; }
  }
  return present;
}

async function ort() {
  if (!runtime) {
    runtime = (async () => {
      // Loaded from the package itself, not bundled with DocPilot.
      const m = await import(/* runtime URL */ `${BASE}ort/ort.wasm.min.mjs`);
      m.env.logLevel = 'error'; m.env.wasm.numThreads = 1; m.env.wasm.wasmPaths = `${BASE}ort/`;
      return m;
    })();
  }
  return runtime;
}
async function session(file) {
  // (Errors only: the models' converter left unused values that the runtime reports as warnings in the console.)
  if (!sessions.has(file)) sessions.set(file, (async () => (await ort()).InferenceSession.create(`${BASE}${file}`, { logSeverityLevel: 3 }))());
  return sessions.get(file);
}

/**
 * The text lines in a picture: { box, text, conf (0..1), words (as text recognition gives them, see lineWords) },
 * in pixels of img. Only lines read with at least `min` confidence.
 */
export async function readLines(img, min = 0.5) {
  if (!(await aiReady())) return [];
  const m = await ort();
  const det = await session('paddle-det/inference.onnx');
  const rec = await session('paddle-rec-latin/inference.onnx');
  const input = detInput(img);
  const out = await det.run({ [det.inputNames[0]]: new m.Tensor('float32', input.data, [1, 3, input.h, input.w]) });
  const prob = out[det.outputNames[0]].data;
  const lines = [];
  for (const { box } of detBoxes(prob, input.w, input.h, input.kx, input.ky, img.width, img.height)) {
    const r = recInput(img, box);
    const o = await rec.run({ [rec.inputNames[0]]: new m.Tensor('float32', r.data, [1, 3, r.h, r.w]) });
    const s = o[rec.outputNames[0]];
    const line = ctcDecode(s.data, s.dims[1], s.dims[2], chars);
    if (line.text && line.conf >= min) lines.push({ box, text: line.text, conf: line.conf, words: lineWords(line, box) });
  }
  return lines;
}

/**
 * Fills the masked pixels of a picture with the background as MI-GAN imagines it from the surroundings: img (RGBA,
 * the original pixels), mask (1 = to fill, width x height), box: the part to work on (with context around the spots).
 * Returns the new colors of that part as RGBA (box size), or null without the package.
 */
export async function fillWithAi(img, mask, box) {
  if (!(await aiReady())) return null;
  const m = await ort();
  const s = await session('migan/migan_pipeline_v2.onnx');
  const [x0, y0, x1, y1] = box; const w = x1 - x0; const h = y1 - y0;
  const image = new Uint8Array(3 * w * h); const known = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = ((y0 + y) * img.width + x0 + x) * 4; const k = y * w + x;
    image[k] = img.data[p]; image[w * h + k] = img.data[p + 1]; image[2 * w * h + k] = img.data[p + 2];
    // The pipeline wants 255 where the picture is known and 0 where it fills.
    known[k] = mask[(y0 + y) * img.width + x0 + x] ? 0 : 255;
  }
  const o = await s.run({ image: new m.Tensor('uint8', image, [1, 3, h, w]), mask: new m.Tensor('uint8', known, [1, 1, h, w]) });
  const res = o[s.outputNames[0]].data;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let k = 0; k < w * h; k++) { rgba[k * 4] = res[k]; rgba[k * 4 + 1] = res[w * h + k]; rgba[k * 4 + 2] = res[2 * w * h + k]; rgba[k * 4 + 3] = 255; }
  return rgba;
}
