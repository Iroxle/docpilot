// TIFF files: reading (all pages, the common compressions) and writing (RGB pages, Deflate). Without the browser,
// except for JPEG and fax pieces, which the caller decodes (see decodeTiff).

export const isTiff = (b) => b.length > 8 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 42));

/**
 * Reads all pages of a TIFF file: [{ width, height, rgba, dpi }]. Uncompressed, PackBits, LZW, Deflate, JPEG and
 * fax (CCITT G3/G4) images with 1, 8 or 16 bits per sample: black and white, gray, RGB, palette and CMYK.
 * hooks: { jpeg, fax } decode JPEG and fax pieces (in the app: the browser and PDF.js); without them such pages
 * are skipped.
 */
export async function decodeTiff(bytes, hooks = {}) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = bytes[0] === 0x49;
  const u16 = (o) => v.getUint16(o, le); const u32 = (o) => v.getUint32(o, le);
  const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };
  const pages = [];
  let ifd = u32(4); const seen = new Set();
  while (ifd && ifd + 2 <= bytes.length && !seen.has(ifd) && pages.length < 500) {
    seen.add(ifd);
    const n = u16(ifd); const tags = new Map();
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12; const tag = u16(e); const type = u16(e + 2); const count = u32(e + 4);
      const size = (SIZE[type] || 1) * count; const at = size <= 4 ? e + 8 : u32(e + 8);
      const read = (k) => {
        const o = at + k * (SIZE[type] || 1);
        if (type === 3) return u16(o);
        if (type === 4 || type === 16) return u32(o);
        if (type === 5) return u32(o) / (u32(o + 4) || 1);
        return bytes[o];
      };
      if (at + size > bytes.length) continue;
      tags.set(tag, { count, at, size, values: tag === 347 ? null : Array.from({ length: Math.min(count, 1 << 20) }, (_, k) => read(k)) });
    }
    ifd = u32(ifd + 2 + n * 12);
    const t = (k, d) => (tags.has(k) ? tags.get(k).values[0] : d);
    // Reduced-resolution copies (thumbnails, bit 0 of NewSubfileType) are no pages.
    if (t(254, 0) & 1) continue;
    try { const p = await tiffPage(bytes, tags, t, hooks); if (p) pages.push(p); } catch (e) { console.warn('TIFF page', e); }
  }
  return pages;
}

async function tiffPage(bytes, tags, t, hooks) {
  const W = t(256); const H = t(257);
  if (!W || !H || W * H > 120e6) return null;
  const comp = t(259, 1); const photo = t(262, 1); const spp = t(277, 1);
  const bits = tags.get(258)?.values[0] || 1; const planar = t(284, 1); const pred = t(317, 1);
  const res = t(282, 0); const unit = t(296, 2);
  const dpi = res > 0 ? (unit === 3 ? res * 2.54 : unit === 1 ? null : res) : null;
  const tiled = tags.has(322);
  const tw = tiled ? t(322) : W; const th = tiled ? t(323) : t(278, H) || H;
  const offs = (tags.get(tiled ? 324 : 273) || tags.get(273))?.values || [];
  const lens = (tags.get(tiled ? 325 : 279) || tags.get(279))?.values || [];
  if (!offs.length) return null;
  const out = new Uint8ClampedArray(W * H * 4);
  // JPEG and fax pages: the browser's own decoders (JPEG) and PDF.js (fax) read them.
  if (comp === 7 || comp === 6) {
    if (!hooks.jpeg) return null;
    const tables = tags.get(347);
    return { width: W, height: H, dpi, rgba: await hooks.jpeg({ bytes, tables: tables ? bytes.subarray(tables.at, tables.at + tables.size) : null, offs, lens, W, H, tw, th, tiled, out }) };
  }
  if (comp === 2 || comp === 3 || comp === 4) {
    if (!hooks.fax) return null;
    return { width: W, height: H, dpi, rgba: await hooks.fax({ bytes, offs, lens, W, H, th, comp, photo, t4: t(292, 0), out }) };
  }
  if (planar !== 1 && spp > 1) throw new Error('Planar TIFF images are not supported.');
  const map = tags.get(320)?.values;
  const extra = tags.get(338) ? 1 : 0;
  const across = tiled ? Math.ceil(W / tw) : 1;
  for (let k = 0; k < offs.length; k++) {
    let data = bytes.subarray(offs[k], offs[k] + (lens[k] || 0));
    if (comp === 5) data = lzw(data);
    else if (comp === 8 || comp === 32946) data = await inflate(data);
    else if (comp === 32773) data = packBits(data);
    else if (comp !== 1) throw new Error(`This TIFF compression (${comp}) is not supported.`);
    const x0 = tiled ? (k % across) * tw : 0; const y0 = tiled ? Math.floor(k / across) * th : k * th;
    const rowBytes = Math.ceil((tw * spp * bits) / 8);
    if (pred === 2 && bits === 8) for (let y = 0; y < th; y++) for (let x = spp; x < tw * spp; x++) { const o = y * rowBytes + x; if (o < data.length) data[o] = (data[o] + data[o - spp]) & 255; }
    const sample = (row, i) => {
      if (bits === 8) return data[row * rowBytes + i] ?? 0;
      if (bits === 16) { const o = row * rowBytes + i * 2; return data[o + (bytes[0] === 0x49 ? 1 : 0)] ?? 0; }
      const bitPos = i * bits; const b = data[row * rowBytes + (bitPos >> 3)] ?? 0;
      const val = (b >> (8 - bits - (bitPos & 7))) & ((1 << bits) - 1);
      return Math.round((val * 255) / ((1 << bits) - 1));
    };
    for (let y = 0; y < th && y0 + y < H; y++) {
      for (let x = 0; x < tw && x0 + x < W; x++) {
        const o = ((y0 + y) * W + x0 + x) * 4; const i = x * spp;
        let r; let g; let b; let a = 255;
        if (photo === 2 || (photo === 6 && spp >= 3)) { r = sample(y, i); g = sample(y, i + 1); b = sample(y, i + 2); if (extra && spp >= 4) a = sample(y, i + 3); }
        else if (photo === 5 && spp >= 4) { const c = sample(y, i); const m = sample(y, i + 1); const ye = sample(y, i + 2); const kk = sample(y, i + 3); r = 255 - Math.min(255, c + kk); g = 255 - Math.min(255, m + kk); b = 255 - Math.min(255, ye + kk); }
        else if (photo === 3 && map) {
          const idx = bits === 8 ? data[y * rowBytes + i] : Math.round((sample(y, i) * ((1 << bits) - 1)) / 255);
          const nc = map.length / 3; r = map[idx] >> 8; g = map[nc + idx] >> 8; b = map[2 * nc + idx] >> 8;
        } else { let gray = sample(y, i); if (photo === 0) gray = 255 - gray; r = gray; g = gray; b = gray; if (extra && spp >= 2) a = sample(y, i + 1); }
        out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
      }
    }
  }
  return { width: W, height: H, dpi, rgba: out };
}

/** LZW as in TIFF (MSB first, early change). */
function lzw(src) {
  const out = []; let dict = []; let bits = 9; let pos = 0; let prev = null;
  const reset = () => { dict = []; for (let i = 0; i < 256; i++) dict.push([i]); dict.push(null, null); bits = 9; };
  const read = () => {
    let v = 0;
    for (let i = 0; i < bits; i++) { const byte = src[(pos + i) >> 3]; if (byte === undefined) return 257; v = (v << 1) | ((byte >> (7 - ((pos + i) & 7))) & 1); }
    pos += bits; return v;
  };
  reset();
  for (;;) {
    const code = read();
    if (code === 257) break;
    if (code === 256) { reset(); prev = null; continue; }
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (prev) entry = [...prev, prev[0]];
    else break;
    for (const b of entry) out.push(b);
    if (prev) dict.push([...prev, entry[0]]);
    prev = entry;
    if (dict.length + 1 >= 1 << bits && bits < 12) bits++;
  }
  return Uint8Array.from(out);
}
function packBits(src) {
  const out = [];
  for (let i = 0; i < src.length;) {
    const n = (src[i++] << 24) >> 24;
    if (n >= 0) { for (let k = 0; k <= n && i < src.length; k++) out.push(src[i++]); } else if (n !== -128) { const b = src[i++]; for (let k = 0; k < 1 - n; k++) out.push(b); }
  }
  return Uint8Array.from(out);
}
async function streamBytes(data, stream) {
  const r = new Response(new Blob([data]).stream().pipeThrough(stream));
  return new Uint8Array(await r.arrayBuffer());
}
const inflate = (data) => streamBytes(data, new DecompressionStream('deflate'));

/** TIFF with one RGB page per image (Deflate, as most programs read it), with the resolution. */
export async function encodeTiff(pages) {
  const parts = []; let offset = 8;
  const strips = [];
  for (const p of pages) {
    const rgb = new Uint8Array(p.width * p.height * 3);
    for (let k = 0, j = 0; k < p.rgba.length; k += 4, j += 3) { rgb[j] = p.rgba[k]; rgb[j + 1] = p.rgba[k + 1]; rgb[j + 2] = p.rgba[k + 2]; }
    strips.push(await streamBytes(rgb, new CompressionStream('deflate')));
  }
  const head = new Uint8Array(8); head.set([0x49, 0x49, 42, 0]);
  parts.push(head);
  const ifdOffsets = [];
  pages.forEach((p, k) => {
    const data = strips[k];
    const dataAt = offset; parts.push(data); offset += data.length + (data.length & 1);
    if (data.length & 1) parts.push(new Uint8Array(1));
    const extraAt = offset; // BitsPerSample (3 x short), XResolution, YResolution (rationals)
    const extra = new Uint8Array(6 + 16); const ev = new DataView(extra.buffer);
    ev.setUint16(0, 8, true); ev.setUint16(2, 8, true); ev.setUint16(4, 8, true);
    const dpi = Math.round(p.dpi || 96);
    ev.setUint32(6, dpi, true); ev.setUint32(10, 1, true); ev.setUint32(14, dpi, true); ev.setUint32(18, 1, true);
    parts.push(extra); offset += extra.length;
    const entries = [[256, 4, 1, p.width], [257, 4, 1, p.height], [258, 3, 3, extraAt], [259, 3, 1, 8], [262, 3, 1, 2], [273, 4, 1, dataAt],
      [277, 3, 1, 3], [278, 4, 1, p.height], [279, 4, 1, data.length], [282, 5, 1, extraAt + 6], [283, 5, 1, extraAt + 14], [284, 3, 1, 1], [296, 3, 1, 2]];
    const ifd = new Uint8Array(2 + entries.length * 12 + 4); const iv = new DataView(ifd.buffer);
    iv.setUint16(0, entries.length, true);
    entries.forEach(([tag, type, count, value], i) => {
      const e = 2 + i * 12; iv.setUint16(e, tag, true); iv.setUint16(e + 2, type, true); iv.setUint32(e + 4, count, true);
      if (type === 3 && count === 1) iv.setUint16(e + 8, value, true); else iv.setUint32(e + 8, value, true);
    });
    ifdOffsets.push({ at: offset, view: iv, end: 2 + entries.length * 12 });
    parts.push(ifd); offset += ifd.length;
  });
  new DataView(head.buffer).setUint32(4, ifdOffsets[0].at, true);
  ifdOffsets.forEach((x, k) => x.view.setUint32(x.end, k + 1 < ifdOffsets.length ? ifdOffsets[k + 1].at : 0, true));
  const total = new Uint8Array(offset); let pos = 0;
  for (const part of parts) { total.set(part, pos); pos += part.length; }
  return total;
}
