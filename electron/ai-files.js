'use strict';
/**
 * The files of the optional AI package, each from a fixed revision of its original source and checked by size and
 * SHA-256 before it is installed: text line detection and Latin text recognition (PaddleOCR PP-OCRv5 mobile, Apache
 * License 2.0), background filling (MI-GAN, Picsart AI Research, MIT License) and the runtime that runs them on the
 * processor (ONNX Runtime Web 1.31.1, MIT License, from the npm package via jsDelivr). Used by the download in
 * Preferences (electron/aipack.js) and by `npm run ai:fetch` (scripts/fetch-ai.js).
 */
const HF = (repo, rev, file) => `https://huggingface.co/${repo}/resolve/${rev}/${file}`;
const DET = ['PaddlePaddle/PP-OCRv5_mobile_det_onnx', 'e6f4fa85f00e168c862bc462aebca69eef9b3d3d'];
const REC = ['PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx', '89d3a50e2c27e2e7cceeab0e944c25c807d5db4f'];
const MIGAN = ['andraniksargsyan/migan', '406830d0fa60666da0071c342ad2fbc8f30c5c64'];
const ORT = (file) => `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/${file}`;

/** to: path in the package folder; npm: the same file in node_modules (for development, see fetch-ai.js). */
const FILES = [
  { to: 'paddle-det/inference.onnx', url: HF(...DET, 'inference.onnx'), size: 4826518, sha256: 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d' },
  { to: 'paddle-det/inference.yml', url: HF(...DET, 'inference.yml'), size: 903, sha256: '98069072e1b6b37d727fd9d9f11725faa46d6ea0de012f2ed26caea011c37699' },
  { to: 'paddle-det/LICENSE', url: 'https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/dab3fe35379033fdcb2d0e9572fac0b36c9a9ebf/LICENSE', size: 11376, sha256: '3840c5c0c61c294264d2dd77b8777be6ddd90121ef4e0e64abcd22edea581d6e' },
  { to: 'paddle-rec-latin/inference.onnx', url: HF(...REC, 'inference.onnx'), size: 8042023, sha256: '7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498' },
  { to: 'paddle-rec-latin/inference.yml', url: HF(...REC, 'inference.yml'), size: 6817, sha256: '0bbe984570f597af3638e50bdf2e8276f3ab26a61966096538b3b0d1849f5c84' },
  { to: 'migan/migan_pipeline_v2.onnx', url: HF(...MIGAN, 'migan_pipeline_v2.onnx'), size: 28079181, sha256: '6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b' },
  { to: 'migan/LICENSE', url: HF(...MIGAN, 'LICENSE'), size: 1082, sha256: '13348eaaebc0b07b0faf3a92db04e0858737713a917d064b599c87cac05b571f' },
  { to: 'ort/ort.wasm.min.mjs', url: ORT('ort.wasm.min.mjs'), npm: 'onnxruntime-web/dist/ort.wasm.min.mjs', size: 53725, sha256: 'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234' },
  { to: 'ort/ort-wasm-simd-threaded.mjs', url: ORT('ort-wasm-simd-threaded.mjs'), npm: 'onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', size: 24738, sha256: '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3' },
  { to: 'ort/ort-wasm-simd-threaded.wasm', url: ORT('ort-wasm-simd-threaded.wasm'), npm: 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', size: 14848852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' },
];

/** Total size of the download in bytes. */
const TOTAL = FILES.reduce((s, f) => s + f.size, 0);

/** The npm package of the runtime has no license file of its own (its package.json says MIT): its text. */
const ORT_LICENSE = `MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

/** What is in the package folder and under which license (written into it as ABOUT.txt). */
const ABOUT = `DocPilot AI package (optional)

Runs on this computer only. Components, from their original sources:

- PaddleOCR PP-OCRv5 mobile text line detection and Latin text recognition
  (PaddlePaddle/PP-OCRv5_mobile_det_onnx, PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx on Hugging Face)
  Apache License 2.0, see paddle-det/LICENSE
- MI-GAN image inpainting, Picsart AI Research (andraniksargsyan/migan on Hugging Face)
  MIT License, see migan/LICENSE
- ONNX Runtime Web 1.31.1, Microsoft (npm package onnxruntime-web)
  MIT License, see ort/LICENSE
`;

module.exports = { FILES, TOTAL, ORT_LICENSE, ABOUT };
