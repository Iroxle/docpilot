'use strict';
/**
 * Puts the files of the optional AI package into ai-models/ (not part of the repository), for development: the same
 * files as the download in Preferences (electron/ai-files.js), each checked by its size and SHA-256. A file that is
 * already there and correct is not fetched again; the runtime is copied from node_modules when it is installed there
 * (onnxruntime-web, a development dependency), else downloaded too. Usage: npm run ai:fetch
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { FILES, ORT_LICENSE, ABOUT } = require('../electron/ai-files');

const root = path.join(__dirname, '..');
const out = path.join(root, 'ai-models');
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

(async () => {
  let failed = false;
  for (const f of FILES) {
    const file = path.join(out, f.to);
    if (fs.existsSync(file)) {
      const have = fs.readFileSync(file);
      if (have.length === f.size && sha(have) === f.sha256) { console.log(`ok       ${f.to}`); continue; }
    }
    let buf = null; let from = f.url;
    const local = f.npm ? path.join(root, 'node_modules', f.npm) : null;
    if (local && fs.existsSync(local)) { buf = fs.readFileSync(local); from = 'node_modules'; }
    else {
      const res = await fetch(f.url, { redirect: 'follow' });
      if (!res.ok) { console.error(`FAILED   ${f.to}: HTTP ${res.status}`); failed = true; continue; }
      buf = Buffer.from(await res.arrayBuffer());
    }
    const got = sha(buf);
    if (buf.length !== f.size || got !== f.sha256) {
      console.error(`FAILED   ${f.to}: ${buf.length} bytes, sha256 ${got} (expected ${f.size} bytes, ${f.sha256})`);
      failed = true; continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
    console.log(`fetched  ${f.to} (${(buf.length / 1e6).toFixed(2)} MB from ${from === 'node_modules' ? 'node_modules' : new URL(from).host})`);
  }
  fs.mkdirSync(path.join(out, 'ort'), { recursive: true });
  fs.writeFileSync(path.join(out, 'ort', 'LICENSE'), ORT_LICENSE);
  fs.writeFileSync(path.join(out, 'ABOUT.txt'), ABOUT);
  if (failed) process.exit(1);
})();
