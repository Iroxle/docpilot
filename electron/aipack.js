'use strict';
// The optional AI package (see ai-files.js): where it lives, whether it is installed, download and removal.
const { app, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { FILES, TOTAL, ORT_LICENSE, ABOUT } = require('./ai-files');

/**
 * Folder of the package: installed into <userData>/ai; while developing, `npm run ai:fetch` puts it into ai-models.
 * DP_AI_DIR overrides both (tests).
 */
function aiDir() {
  if (process.env.DP_AI_DIR) return path.resolve(process.env.DP_AI_DIR);
  return app.isPackaged ? path.join(app.getPath('userData'), 'ai') : path.join(__dirname, '..', 'ai-models');
}

let job = null; // the running download: { cancelled, controller }

/** Installed: all files there in their size (their checksums were checked when they were installed). */
async function status() {
  const dir = aiDir();
  let have = 0;
  for (const f of FILES) {
    try { if ((await fs.promises.stat(path.join(dir, f.to))).size === f.size) have++; } catch { /* missing */ }
  }
  return { installed: have === FILES.length, total: TOTAL, busy: !!job };
}

/**
 * Downloads all files into a folder beside the package folder, checks each one (size and SHA-256) and only then
 * replaces the package folder with it: a failed or cancelled download changes nothing. progress(done, total) in bytes.
 * DP_AI_MIRROR: a folder with the same files to take them from instead of downloading (tests).
 */
async function install(progress = () => {}) {
  if (job) throw new Error('A download is already running.');
  const dir = aiDir(); const tmp = `${dir}.download`;
  const ctl = { cancelled: false, controller: new AbortController() };
  job = ctl;
  let done = 0;
  try {
    await fs.promises.rm(tmp, { recursive: true, force: true });
    for (const f of FILES) {
      if (ctl.cancelled) throw new Error('cancelled');
      const file = path.join(tmp, f.to);
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const hash = crypto.createHash('sha256'); let size = 0;
      const out = fs.createWriteStream(file);
      const write = (chunk) => new Promise((res, rej) => out.write(chunk, (e) => (e ? rej(e) : res())));
      try {
        if (process.env.DP_AI_MIRROR) {
          const buf = await fs.promises.readFile(path.join(process.env.DP_AI_MIRROR, f.to));
          hash.update(buf); size = buf.length; done += buf.length;
          await write(buf);
          progress(Math.min(done, TOTAL), TOTAL);
        } else {
          // Electron's network stack: the proxy settings of the system apply.
          const res = await net.fetch(f.url, { signal: ctl.controller.signal });
          if (!res.ok) throw new Error(`${new URL(f.url).host} answered with status ${res.status}`);
          const reader = res.body.getReader();
          for (;;) {
            const { done: end, value } = await reader.read();
            if (end) break;
            hash.update(value); size += value.length; done += value.length;
            await write(Buffer.from(value));
            progress(Math.min(done, TOTAL), TOTAL);
          }
        }
      } finally { await new Promise((res) => out.end(res)); }
      if (size !== f.size || hash.digest('hex') !== f.sha256) throw new Error(`${f.to} is not the expected file`);
    }
    await fs.promises.writeFile(path.join(tmp, 'ort', 'LICENSE'), ORT_LICENSE);
    await fs.promises.writeFile(path.join(tmp, 'ABOUT.txt'), ABOUT);
    await fs.promises.rm(dir, { recursive: true, force: true });
    await fs.promises.rename(tmp, dir);
    job = null;
    return status();
  } catch (e) {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    job = null;
    if (ctl.cancelled) return { ...(await status()), cancelled: true };
    throw e;
  } finally { job = null; }
}

/** Stops a running download (nothing is changed). */
function cancel() { if (job) { job.cancelled = true; job.controller.abort(); } }

/** Removes the package. */
async function remove() {
  cancel();
  await fs.promises.rm(aiDir(), { recursive: true, force: true });
  return status();
}

module.exports = { aiDir, status, install, cancel, remove };
