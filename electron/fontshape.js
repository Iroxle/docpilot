'use strict';
/**
 * Fingerprints of the installed fonts, for recognizing the font of text in images: letter widths, height of the
 * small letters and capitals, stroke weight and slant. Read directly from the font tables (cmap, hmtx, OS/2, post),
 * without loading the whole font; computed once per font file and kept in a cache file.
 * Works the same on Windows and macOS (only the font folders differ, see fonts.js).
 */
const fs = require('fs');
const path = require('path');

const CACHE_VERSION = 4;
/** Characters whose widths and left side bearings are kept (in thousandths of the font size); width -1 = not in the font. */
const CHARSET = [...Array.from({ length: 95 }, (_, k) => String.fromCharCode(32 + k)), ...'äöüÄÖÜßéèàçÉ€–—„“”‘’«»·•'].join('');

async function readAt(fh, pos, len) {
  const b = Buffer.alloc(len);
  const { bytesRead } = await fh.read(b, 0, len, pos);
  return b.subarray(0, bytesRead);
}

/** Glyph index for each character, from the Unicode cmap (format 4 or 12). */
function cmapLookup(cm) {
  const n = cm.readUInt16BE(2);
  let best = null; let rank = 9;
  for (let i = 0; i < n; i++) {
    const p = cm.readUInt16BE(4 + i * 8); const e = cm.readUInt16BE(6 + i * 8); const off = cm.readUInt32BE(8 + i * 8);
    if (off + 4 > cm.length) continue;
    const fmt = cm.readUInt16BE(off);
    const r = p === 3 && e === 10 && fmt === 12 ? 0 : p === 0 && fmt === 12 ? 1 : p === 3 && e === 1 && fmt === 4 ? 2 : p === 0 && fmt === 4 ? 3 : p === 3 && e === 0 && fmt === 4 ? 4 : 9;
    if (r < rank) { rank = r; best = { off, fmt, symbol: e === 0 && p === 3 }; }
  }
  if (!best) return () => 0;
  const { off, fmt, symbol } = best;
  if (fmt === 12) {
    const groups = cm.readUInt32BE(off + 12);
    return (c) => {
      let lo = 0; let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1; const g = off + 16 + mid * 12;
        const s = cm.readUInt32BE(g); const e = cm.readUInt32BE(g + 4);
        if (c < s) hi = mid - 1; else if (c > e) lo = mid + 1; else return cm.readUInt32BE(g + 8) + c - s;
      }
      return 0;
    };
  }
  const segX2 = cm.readUInt16BE(off + 6); const ends = off + 14; const starts = ends + segX2 + 2; const deltas = starts + segX2; const ranges = deltas + segX2;
  return (c0) => {
    const c = symbol && c0 < 256 ? c0 + 0xf000 : c0;
    for (let k = 0; k < segX2; k += 2) {
      if (cm.readUInt16BE(ends + k) < c) continue;
      const s = cm.readUInt16BE(starts + k);
      if (s > c) return 0;
      const d = cm.readUInt16BE(deltas + k); const ro = cm.readUInt16BE(ranges + k);
      if (!ro) return (c + d) & 0xffff;
      const gp = ranges + k + ro + (c - s) * 2;
      if (gp + 2 > cm.length) return 0;
      const g = cm.readUInt16BE(gp);
      return g ? (g + d) & 0xffff : 0;
    }
    return 0;
  };
}

/** Fingerprint of one font in a file (offset: start of the font, for .ttc collections). */
async function readShape(file, offset) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const head = await readAt(fh, offset, 12);
    const n = head.readUInt16BE(4);
    const dir = await readAt(fh, offset + 12, n * 16);
    const t = {};
    for (let i = 0; i < n && (i + 1) * 16 <= dir.length; i++) t[dir.toString('latin1', i * 16, i * 16 + 4)] = { offset: dir.readUInt32BE(i * 16 + 8), length: dir.readUInt32BE(i * 16 + 12) };
    if (!t.head || !t.hhea || !t.hmtx || !t.cmap) return null;
    const tbl = (k, max = 1 << 22) => readAt(fh, t[k].offset, Math.min(t[k].length, max));
    const hd = await tbl('head'); const hh = await tbl('hhea');
    const upm = hd.readUInt16BE(18) || 1000;
    const nMetrics = hh.readUInt16BE(34);
    const hm = await tbl('hmtx');
    const cm = await tbl('cmap');
    const glyph = cmapLookup(cm);
    const adv = (g) => (nMetrics ? hm.readUInt16BE(Math.min(g, nMetrics - 1) * 4) : 0);
    // Left side bearing: in hmtx for the first glyphs, after that in a list of its own.
    const lsb = (g) => { const o = g < nMetrics ? g * 4 + 2 : nMetrics * 4 + (g - nMetrics) * 2; return o + 2 <= hm.length ? hm.readInt16BE(o) : 0; };
    const ids = [...CHARSET].map((ch) => glyph(ch.codePointAt(0)));
    const widths = ids.map((g, k) => (g || k === 0 ? Math.round((adv(g) / upm) * 1000) : -1));
    const lsbs = ids.map((g) => (g ? Math.round((lsb(g) / upm) * 1000) : 0));
    let weight = 400; let widthClass = 5; let xh = 0; let cap = 0; let panose = null; let script = false;
    if (t['OS/2']) {
      const os = await tbl('OS/2', 100);
      weight = os.readUInt16BE(4); widthClass = os.readUInt16BE(6);
      panose = [...os.subarray(32, 42)];
      // Font mainly for another script (Chinese, Japanese, Korean, Indian scripts, ...) whose Latin letters are often
      // copies of a common font: only chosen if no Latin font fits as well.
      const bit = (b) => ((os.readUInt32BE(42 + Math.floor(b / 32) * 4) >>> (b % 32)) & 1) === 1;
      // Unicode ranges (OS/2): Coptic and N'Ko (12, 14), Indian scripts, Thai and Lao (15 to 25), Chinese, Japanese
      // and Korean (48 to 56, 58, 59), Tibetan, Mongolian and many more (70 to 122, without 89: mathematical letters).
      const ranges = [12, 14];
      for (let b = 15; b <= 25; b++) ranges.push(b);
      for (let b = 48; b <= 59; b++) if (b !== 57) ranges.push(b);
      for (let b = 70; b <= 122; b++) if (b !== 89) ranges.push(b);
      script = ranges.some(bit);
      if (os.readUInt16BE(0) >= 2 && os.length >= 92) { xh = os.readInt16BE(86) / upm; cap = os.readInt16BE(88) / upm; }
    }
    let italicAngle = 0;
    if (t.post) { const po = await tbl('post', 8); if (po.length >= 8) italicAngle = po.readInt32BE(4) / 65536; }
    const ascent = hh.readInt16BE(4) / upm; const descent = hh.readInt16BE(6) / upm;
    return { widths, lsbs, script, weight, widthClass, xh: Math.round(xh * 1000), cap: Math.round(cap * 1000), italicAngle, panose, ascent, descent };
  } finally { await fh.close(); }
}

/**
 * Fingerprints for all faces of the catalog: { charset, shapes: [shape per face id or null] }.
 * Faces whose file did not change since last time come from the cache.
 */
async function fontShapes(catalog, cacheFile) {
  await catalog.load();
  let cache = {};
  try { const c = JSON.parse(await fs.promises.readFile(cacheFile, 'utf8')); if (c.version === CACHE_VERSION) cache = c.faces || {}; } catch { /* rebuild */ }
  const next = {}; const stamps = new Map();
  const shapes = [];
  for (let id = 0; id < catalog.faces.length; id++) {
    const f = catalog.faces[id];
    const key = `${f.file}|${f.offset}`;
    let stamp = stamps.get(f.file);
    if (stamp === undefined) {
      try { const st = await fs.promises.stat(f.file); stamp = `${st.size}:${Math.round(st.mtimeMs)}`; } catch { stamp = null; }
      stamps.set(f.file, stamp);
    }
    let shape = null;
    if (stamp && cache[key]?.stamp === stamp) shape = cache[key].shape;
    else if (stamp) { try { shape = await readShape(f.file, f.offset); } catch { shape = null; } }
    if (stamp) next[key] = { stamp, shape };
    shapes.push(shape);
  }
  try {
    await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true });
    await fs.promises.writeFile(cacheFile, JSON.stringify({ version: CACHE_VERSION, faces: next }));
  } catch { /* the cache is only a speed-up */ }
  return { charset: CHARSET, shapes };
}

module.exports = { fontShapes, readShape, CHARSET };
