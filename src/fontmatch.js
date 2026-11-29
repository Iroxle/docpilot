// Font of text in images: compares all installed fonts with the letters in the image.
// 1. Quick pre-selection with the fingerprints of all fonts (word widths, height of small letters and capitals,
//    slant), without loading the fonts. 2. The best candidates are drawn and compared with the words in the image,
//    shape by shape (stroke weight, serifs, curves). Result per paragraph: the best fonts with bold and italic.
import { allFamilies, fontShapes } from './fonts.js';

const LOWER_FLAT = /^[acemnorsuvwxzäöü]$/; // small letters without ascenders and descenders
const CAP_FLAT = /^[BDEFHIKLMNPRTUVWXZ]$/; // capitals with flat top and bottom (no overshoot)
const PRE = 24; // candidates after the pre-selection
/**
 * How much worse than its own best font the font that same-size paragraphs agree on may be for a paragraph to take it.
 * (0.05 was as good on the test collection, but lost Segoe UI in the dark-mode screenshot of the app test.)
 */
const AGREE = 0.1;
const SHAPE_WORDS = 3; // words per paragraph (or group of paragraphs in the same style) that are drawn and compared
const GRID = 28; // height of the comparison grid in pixels
/**
 * Score above which no installed font fits the letters exactly (the original font is probably missing). Measured with
 * the test collection (2026-11-28): the score is above it for 29 of 62 paragraphs whose font was made unavailable, and
 * for 4 of 54 paragraphs whose font is installed and was found.
 */
const APPROX = 0.45;
/** Fonts that documents, flyers and screens use most often (Windows, macOS, Office, web; the fonts DocPilot brings). */
const COMMON_NAMES = 'arial|helvetica( neue)?|segoe ui|calibri|cambria|candara|consolas|constantia|corbel|times( new roman)?|georgia|verdana|tahoma|trebuchet ms|courier( new)?|garamond|palatino( linotype)?|book antiqua|century gothic|franklin gothic|gill sans( mt)?|futura|roboto|open sans|lato|montserrat|aptos|avenir( next)?|sf pro( text| display)?|menlo|monaco|lucida grande|optima|didot|baskerville|rockwell|bahnschrift|tw cen mt|poppins|playfair display|oswald|raleway|bebas neue|merriweather|nunito|dancing script';
const COMMON = new RegExp(`^(${COMMON_NAMES})( (thin|hairline|extralight|light|book|medium|semibold|demi|bold|extrabold|black))?$`, 'i');
/** Loaded ahead (see prepareFontMatching): the installed ones with their weights, of the fonts DocPilot brings only the four main faces. */
const PRELOAD = (x) => COMMON.test(x.family) && (!x.bundled || new RegExp(`^(${COMMON_NAMES})$`, 'i').test(x.family));
const OTHER = /symbol|emoji|historic|mdl2|fluent|wingding|webding|marlett/i; // fonts for symbols, not for text
/**
 * Fonts for another script (Chinese, Indian scripts, ...) often have copied Latin letters and only win when they fit
 * clearly better. Not so the fonts DocPilot brings (Latin first; Poppins also has Devanagari, Merriweather many
 * scripts), also when they are installed.
 */
const LATIN_FIRST = /^(montserrat|roboto|open sans|lato|poppins|playfair display|oswald|raleway|bebas neue|merriweather|nunito|dancing script)\b/i;
const otherScript = (face) => !!face.shape.script && !face.bundled && !LATIN_FIRST.test(face.family);

/** Each compared face is loaded on its own (the same file that later goes into the PDF). */
const faceLoads = new Map();
function loadFace(id) {
  if (!faceLoads.has(id)) {
    const f = new FontFace(`dpfm${id}`, `url(/__font/${id})`);
    document.fonts.add(f);
    // Usable only if the letters really come from this face: the browser would quietly take another font for
    // letters it cannot find (e.g. in fonts with an old symbol character table).
    faceLoads.set(id, f.load().then(() => {
      const g = canvas(4, 4).getContext('2d'); const t = 'Hamburgefonstiv ÄÖÜäöü 0123';
      g.font = `40px dpfm${id}, serif`; const a = g.measureText(t).width;
      g.font = `40px dpfm${id}, monospace`;
      return Math.abs(g.measureText(t).width - a) < 0.01;
    }, () => false));
  }
  return faceLoads.get(id);
}
/** Canvas of the document (its fonts are the loaded faces). */
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const median = (a) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : null; };
const letters = (t) => (t.match(/[\p{L}\p{N}]/gu) || []).length;

/**
 * Faces that come into question: every installed, embeddable face with Latin letters.
 * globalThis.__hideFonts (family names in lower case, with all their weights; only for the measurements in
 * tests/ocr-bench.js) treats installed fonts as missing.
 */
let facesCache = null;
async function candidateFaces() {
  const data = await fontShapes();
  if (!data?.shapes?.length) return null;
  const hide = globalThis.__hideFonts || [];
  const hideKey = hide.join('|');
  const hidden = (name) => { const n = name.toLowerCase(); return hide.some((h) => n === h || n.startsWith(`${h} `)); };
  if (facesCache?.data === data && facesCache.hideKey === hideKey) return facesCache.faces;
  const index = new Map([...data.charset].map((c, k) => [c, k]));
  const faces = [];
  // Fonts whose Latin letters are copies of another font (e.g. Chinese fonts with the letters of Segoe UI, "Cambria
  // Math"): only the original counts. Same letter widths, side bearings and heights = copy.
  const LATIN = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => index.get(c));
  const sig = (sh) => LATIN.map((k) => `${Math.round(sh.widths[k] / 4)}:${Math.round((sh.lsbs?.[k] || 0) / 4)}`).join(',') + (sh.italicAngle ? 'i' : '') + sh.weight + ':' + sh.xh + ':' + sh.cap;
  const latinFirst = [...allFamilies()].sort((a, b) => (data.shapes[a.faces[0]]?.script ? 1 : 0) - (data.shapes[b.faces[0]]?.script ? 1 : 0));
  const seenSig = new Set();
  for (const f of latinFirst) {
    if (!f.embeddable || f.symbol || hidden(f.name)) continue;
    const seen = new Set();
    f.faces.forEach((id, k) => {
      if (id === null || id === undefined || seen.has(id)) return;
      seen.add(id);
      const sh = data.shapes[id];
      if (!sh || !(sh.widths[index.get('a')] > 0) || !(sh.widths[index.get('H')] > 0)) return;
      const key = sig(sh);
      if (seenSig.has(key)) return;
      seenSig.add(key);
      faces.push({ id, family: f.name, bold: !!(k & 1), italic: !!(k & 2), bundled: !!f.bundled, shape: sh });
    });
  }
  facesCache = { data, faces, index, hideKey };
  return faces;
}

/**
 * Width of the ink of a text in a face, in font sizes: the advance widths without the side bearing of the first letter
 * and about as much at the end. null if a character is missing.
 */
function inkWidth(face, index, text) {
  let w = 0; let first = null; let last = 0;
  for (const ch of text) {
    const k = index.get(ch);
    const v = k === undefined ? -1 : face.shape.widths[k];
    if (v < 0) return null;
    w += v;
    const l = face.shape.lsbs ? face.shape.lsbs[k] : 0;
    if (first === null) first = l;
    last = l;
  }
  w -= Math.max(0, first) + Math.max(0, last);
  return w > 0 ? w / 1000 : null;
}

/**
 * Slant of the letters in a word, in degrees (positive: leaning to the right), from the shear at which the vertical
 * strokes are sharpest.
 */
export function slantOf(G, box, base) {
  const x0 = Math.max(0, Math.floor(box[0]) - 2); const x1 = Math.min(G.width, Math.ceil(box[2]) + 2);
  const y0 = Math.max(0, Math.floor(box[1])); const y1 = Math.min(G.height, Math.ceil(Math.min(box[3], base)));
  if (x1 - x0 < 4 || y1 - y0 < 4) return 0;
  let best = 0; let bestV = -1;
  for (let a = -6; a <= 24; a += 2) {
    const t = Math.tan((a * Math.PI) / 180);
    const cols = new Float64Array(x1 - x0 + Math.ceil((y1 - y0) * 0.5) + 4);
    for (let y = y0; y < y1; y++) {
      const dx = (base - y) * t;
      for (let x = x0; x < x1; x++) {
        const ink = 255 - G.g[y * G.width + x];
        if (ink < 60) continue;
        const c = Math.round(x - x0 - dx + (y1 - y0) * 0.45);
        if (c >= 0 && c < cols.length) cols[c] += ink;
      }
    }
    let v = 0; for (const c of cols) v += c * c;
    if (v > bestV) { bestV = v; best = a; }
  }
  return best;
}

/** Measurements of a paragraph in the image: words with widths, height of small letters and capitals, slant. */
// blur: how many pixels enlarged, blurred letters reach beyond their true edge (screenshots enlarged for reading).
function measure(G, lines, blur = 0) {
  const words = []; const xs = []; const caps = []; const slants = [];
  for (const l of lines) {
    for (const w of l.words) {
      if (!w.box || letters(w.text) < 1) continue;
      const sy = w.symbols?.length && w.symbols.map((y) => y.text).join('') === w.text ? w.symbols : null;
      if (sy) for (const y of sy) {
        const top = l.base - y.bbox.y0; const bottom = Math.abs(y.bbox.y1 - l.base);
        if (bottom > l.s * 0.08) continue;
        if (LOWER_FLAT.test(y.text) && !/[äöü]/.test(y.text)) xs.push(top);
        else if (CAP_FLAT.test(y.text)) caps.push(top);
      }
      if (w.conf >= 60 && letters(w.text) >= 2) {
        words.push({ text: w.text, width: w.box[2] - w.box[0] - 2 * blur, box: w.box, base: l.base, s: l.s });
        if (letters(w.text) >= 3 && slants.length < 6) slants.push(slantOf(G, w.box, l.base));
      }
    }
  }
  return { words, xPx: xs.length >= 2 ? median(xs) - blur : null, capPx: caps.length >= 1 ? median(caps) - blur : null, slant: slants.length ? median(slants) : 0 };
}

/** Quick score of a face for the measurements (lower is better): word widths, proportions, slant. */
function preScore(face, index, m) {
  const rs = []; let wsum = 0; let err = 0;
  for (const w of m.words) {
    const a = inkWidth(face, index, w.text);
    if (!a) continue;
    rs.push([w.width / a, w.text.length]);
  }
  if (!rs.length) return { score: Infinity };
  // Font size in pixels at which the face is as wide as the words (the gaps at the ends are small).
  const k = median(rs.map((r) => r[0]));
  for (const [r, len] of rs) { err += Math.abs(Math.log(r / k)) * len; wsum += len; }
  const score = (rs.length >= 2 ? err / wsum : 0) + proportions(face, m, k);
  return { score, size: k };
}
/** Penalties: the size from the widths must give the height of small letters and capitals; slant; other scripts. */
function proportions(face, m, k) {
  const sh = face.shape;
  let score = 0;
  if (m.xPx && sh.xh > 0) score += 1.2 * Math.abs(Math.log((k * sh.xh) / 1000 / m.xPx));
  if (m.capPx && sh.cap > 0) score += 0.9 * Math.abs(Math.log((k * sh.cap) / 1000 / m.capPx));
  if (!(sh.xh > 0) && !(sh.cap > 0)) score += 0.08;
  // Slant: upright text in an italic face (or the reverse) does not fit.
  const lean = sh.italicAngle ? -sh.italicAngle : face.italic ? 12 : 0;
  if ((m.slant >= 7) !== (lean >= 5)) score += 0.25;
  if (otherScript(face) || OTHER.test(face.family)) score += 0.05;
  return score;
}

/** Black and white mask (1 = ink) scaled to the comparison grid: share of ink per cell, 0 to 255. */
function maskGrid(mask, W, H, gw) {
  const out = new Float32Array(gw * GRID);
  for (let gy = 0; gy < GRID; gy++) {
    const ya = Math.floor((gy * H) / GRID); const yb = Math.max(ya + 1, Math.floor(((gy + 1) * H) / GRID));
    for (let gx = 0; gx < gw; gx++) {
      const xa = Math.floor((gx * W) / gw); const xb = Math.max(xa + 1, Math.floor(((gx + 1) * W) / gw));
      let n = 0; let t = 0;
      for (let y = ya; y < yb && y < H; y++) for (let x = xa; x < xb && x < W; x++) { t += mask[y * W + x]; n++; }
      out[gy * gw + gx] = n ? (255 * t) / n : 0;
    }
  }
  return out;
}
/**
 * Ink of a word in the image (0 to 255 per pixel, row by row) and whether it is light text on a dark background.
 * From the page's own pixels (RGBA): the difference to the background around the word, without amplification. Else
 * from a grayscale image with dark text on white.
 */
function wordInk(src, x0, y0, x1, y1, light) {
  const W = x1 - x0; const H = y1 - y0; const ink = new Uint8Array(W * H);
  if (src.g) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) ink[y * W + x] = 255 - src.g[(y + y0) * src.width + x + x0];
    return { ink, light: !!light };
  }
  const d = src.data; const SW = src.width;
  const lum = (x, y) => { const k = (y * SW + x) * 4; return 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2]; };
  const ring = [];
  const ax = Math.max(0, x0 - 2); const bx = Math.min(SW - 1, x1 + 1); const ay = Math.max(0, y0 - 2); const by = Math.min(src.height - 1, y1 + 1);
  for (let x = ax; x <= bx; x++) ring.push(lum(x, ay), lum(x, by));
  for (let y = ay; y <= by; y++) ring.push(lum(ax, y), lum(bx, y));
  const bg = median(ring);
  let lighter = 0; let darker = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = lum(x + x0, y + y0) - bg;
    if (v > 40) lighter++; else if (v < -40) darker++;
    ink[y * W + x] = Math.min(255, Math.abs(v));
  }
  return { ink, light: lighter > darker };
}
/** Word from the image on the grid: from the left end of the ink to the right end, from the top of the letters to the baseline area. */
function imageWord(src, w, top, bottom, light = false) {
  const x0 = Math.max(0, Math.floor(w.box[0])); const x1 = Math.min(src.width, Math.ceil(w.box[2]));
  const y0 = Math.max(0, Math.floor(top)); const y1 = Math.min(src.height, Math.ceil(bottom));
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const W = x1 - x0; const H = y1 - y0;
  const word = wordInk(src, x0, y0, x1, y1, light);
  light = word.light;
  const inks = [];
  for (const v of word.ink) if (v > 20) inks.push(v);
  if (inks.length < 4) return null;
  inks.sort((a, b) => a - b);
  const full = inks[Math.floor(inks.length * 0.95)];
  // Black and white at several thresholds: how bold letters look in an image depends on the screen or printer
  // (light text on a dark screen looks bolder). The shape is compared at the threshold that fits best;
  // the stroke weight is judged on its own (at half the contrast).
  const gw = Math.max(4, Math.min(480, Math.round((GRID * W) / H)));
  const grids = []; let stroke = 0;
  // Light text on a dark background looks bolder on screens: thresholds higher up.
  for (const f of light ? [0.45, 0.6, 0.75, 0.9] : [0.3, 0.45, 0.6, 0.75]) {
    const thr = full * f;
    const mask = new Uint8Array(W * H);
    for (let k = 0; k < mask.length; k++) mask[k] = word.ink[k] >= thr ? 1 : 0;
    if (f === (light ? 0.6 : 0.45)) stroke = medianRun(mask, W, H) / H;
    grids.push(maskGrid(mask, W, H, gw));
  }
  return { grids, stroke, gw, h: H, w: W };
}
/** Stroke width: median length of the horizontal runs of ink, in pixels. */
function medianRun(mask, W, H) {
  const runs = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x <= W; x++) { if (x < W && mask[y * W + x]) n++; else if (n) { runs.push(n); n = 0; } }
  }
  return runs.length ? median(runs) : 0;
}
/**
 * The same word drawn in a face, on the same grid: from the left to the right end and from the top to the bottom of its
 * ink, as the word from the image. Only the shape counts here; the proportions were judged in the pre-selection.
 * scale: how much the image was enlarged for reading (screenshots: about 2). Small text is then drawn at its size
 * on the screen and enlarged the same way, so it gets the same coarse pixels as in the image.
 */
let scratch = null; let scratch2 = null;
function drawnWord(face, text, px0, gw, scale = 1) {
  const low = scale >= 1.3 && px0 / scale <= 40;
  // Otherwise drawn at a size where the window is about 96 pixels high: enough for the shape, and quick.
  // On screens, text has whole pixel sizes (with their own pixel fitting): drawn at the nearest one.
  const px = low ? Math.max(5, Math.round(px0 / scale)) : Math.max(8, Math.min(px0, 56));
  if (!scratch) { scratch = canvas(64, 64).getContext('2d', { willReadFrequently: true }); scratch2 = canvas(64, 64).getContext('2d', { willReadFrequently: true }); }
  const font = `${px}px dpfm${face.id}`;
  scratch.font = font;
  const m = scratch.measureText(text);
  const left = m.actualBoundingBoxLeft; const right = m.actualBoundingBoxRight;
  const inkW = left + right;
  if (!(inkW > 0)) return null;
  const pad = 2; const asc = Math.ceil(px * 1.2); const H = Math.ceil(px * 1.6);
  const c = scratch.canvas;
  if (c.width < Math.ceil(inkW) + pad * 2 || c.height < H) { c.width = Math.max(c.width, Math.ceil(inkW) + pad * 2); c.height = Math.max(c.height, H); }
  const g = scratch;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000'; g.font = font; g.textBaseline = 'alphabetic';
  g.fillText(text, pad + left, asc);
  let src = g; let k = 1;
  if (low) {
    k = scale;
    const c2 = scratch2.canvas; const w2 = Math.ceil((inkW + pad * 2) * k); const h2 = Math.ceil(H * k);
    if (c2.width < w2 || c2.height < h2) { c2.width = Math.max(c2.width, w2); c2.height = Math.max(c2.height, h2); }
    scratch2.imageSmoothingEnabled = true; scratch2.imageSmoothingQuality = 'medium';
    scratch2.drawImage(c, 0, 0, inkW + pad * 2, H, 0, 0, (inkW + pad * 2) * k, H * k);
    src = scratch2;
  }
  const top = Math.max(0, Math.floor((asc - m.actualBoundingBoxAscent) * k));
  const h = Math.max(2, Math.min(Math.round(H * k) - top, Math.ceil((m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) * k)));
  const W = Math.max(1, Math.round(inkW * k)); const d = src.getImageData(Math.round(pad * k), top, W, h).data;
  let full = 0;
  for (let q = 0; q < d.length; q += 4) full = Math.max(full, 255 - d[q]);
  const thr = 255 - Math.max(40, full) * 0.5;
  const mask = new Uint8Array(W * h);
  for (let q = 0; q < mask.length; q++) mask[q] = d[q * 4] < thr ? 1 : 0;
  return { grid: maskGrid(mask, W, h, gw), stroke: medianRun(mask, W, h) / h };
}
function distance(a, b) {
  let d = 0; let s = 0;
  for (let k = 0; k < a.length; k++) { d += Math.abs(a[k] - b[k]); s += Math.max(a[k], b[k]); }
  return s > 0 ? d / s : 1;
}

/**
 * Best fonts for paragraphs of an image. G: grayscale image (dark text on white); paragraphs: [[line ...]] with
 * lines from layoutPage ({ words: [{ text, box, conf, symbols }], base, s }).
 * Options: scale (how much the image was enlarged for reading), pixels (the page's own pixels, RGBA, at the size of G;
 * else G is used), lightText(box) (with G only: is the text in this box lighter than its background, as in dark mode?). Returns per paragraph [{ family, bold, italic, score }] (best first, up to 3 different fonts), or null if the font
 * fingerprints are not available (then the caller uses its own simple method).
 */
/**
 * Prepares font matching in the background (a while after the start): the fingerprints and the faces of the most
 * widely used fonts, so the first text recognition does not wait for them. Gives way to everything else (idle time).
 */
export async function prepareFontMatching() {
  const faces = await candidateFaces();
  if (!faces) return;
  const idle = () => new Promise((res) => (window.requestIdleCallback ? window.requestIdleCallback(res, { timeout: 2000 }) : setTimeout(res, 50)));
  for (const f of faces.filter(PRELOAD)) { await idle(); await loadFace(f.id); }
}

export async function matchFonts(G, paragraphs, { scale = 1, lightText = null, pixels = null } = {}) {
  // Words are compared with the page's own pixels when they lie in the same place (page not straightened).
  const source = pixels && pixels.width === G.width && pixels.height === G.height ? pixels : G;
  const t0 = performance.now();
  const faces = await candidateFaces();
  const tFaces = performance.now() - t0; let tLoad = 0;
  if (!faces) return null;
  const { index } = facesCache;
  const blur = scale >= 1.3 ? scale * 0.5 : 0;
  const shapeCache = new Map();
  const wordShape = (w) => {
    const key = `${w.text}|${w.box.join(',')}`;
    if (!shapeCache.has(key)) shapeCache.set(key, imageWord(source, w, w.box[1], w.box[3], source === G && !!lightText?.(w.box)));
    return shapeCache.get(key);
  };
  // Paragraphs in the same style (same size, proportions, slant and stroke weight, e.g. the columns of an article)
  // are compared together once: quicker, and more words make the decision surer.
  const jobs = [];
  paragraphs.forEach((lines, i) => {
    const m = measure(G, lines, blur);
    if (!m.words.length) return;
    const size = median(lines.map((l) => l.s));
    const longest = [...m.words].sort((a, b) => letters(b.text) - letters(a.text))[0];
    const stroke = wordShape(longest)?.stroke || 0;
    const ratio = m.xPx && m.capPx ? m.xPx / m.capPx : null;
    // Short paragraphs (headings, labels) stay on their own: one word says too little about the style to group it.
    const long = m.words.reduce((t, w) => t + letters(w.text), 0) >= 20;
    const job = long && jobs.find((j) => j.long && Math.abs(Math.log(j.size / size)) < 0.07 && Math.abs(j.slant - m.slant) <= 4
      && (j.ratio === null || ratio === null || Math.abs(j.ratio - ratio) < 0.04) && j.stroke > 0 && stroke > 0 && Math.abs(Math.log(j.stroke / stroke)) < 0.1);
    // Read by the AI package (most of its letters): its word boxes fit less exactly, so it does not vote on the font that
    // paragraphs of the same size share (see below), it only takes it.
    const all = lines.flatMap((l) => l.words); const aiLetters = all.filter((w) => w.ai).reduce((t, w) => t + letters(w.text), 0);
    const byAi = aiLetters * 2 > all.reduce((t, w) => t + letters(w.text), 0);
    if (job) { job.members.push(i); job.lines.push(...lines); job.byAi = job.byAi && byAi; } else jobs.push({ members: [i], lines: [...lines], size, slant: m.slant, ratio, stroke, long, byAi });
  });
  const out = paragraphs.map(() => null);
  // Score of a face for the words (lower is better), or null; stops early when it is clearly worse than limit.
  const scoreFace = async (x, sample, limit = Infinity) => {
    if (!(await loadFace(x.f.id))) return null;
    let sum = 0; let n = 0;
    for (const w of sample) {
      // Clearly worse after the first words: no need to compare the rest.
      if (n && sum / n > limit * 1.3 + 0.04) break;
      // Window: the ink of the word, from the top of the tallest letter to the bottom of the lowest.
      const iw = wordShape(w);
      if (!iw) continue;
      const px = Math.max(8, Math.min(200, x.size));
      const dw = drawnWord(x.f, w.text, px, iw.gw, scale);
      if (!dw) continue;
      const len = letters(w.text);
      const shape = Math.min(...iw.grids.map((gr) => distance(gr, dw.grid)));
      const weight = iw.stroke > 0 && dw.stroke > 0 ? Math.abs(Math.log(iw.stroke / dw.stroke)) : 0.3;
      sum += (shape + 0.35 * weight) * len; n += len;
    }
    if (!n) return null;
    // Fonts for other scripts and symbols only win if they clearly fit better.
    // Widely used fonts are more likely than rare ones that look almost the same.
    const other = (otherScript(x.f) || OTHER.test(x.f.family) ? 0.04 : 0) - (COMMON.test(x.f.family) ? 0.015 : 0);
    return sum / n + 0.35 * x.score + other;
  };
  const done = [];
  // Pre-selection for all groups first: the fonts to compare then load while the words are cut from the image.
  const preps = jobs.map((job) => {
    const m = measure(G, job.lines, blur);
    const all = faces.map((f) => ({ f, ...preScore(f, index, m) })).filter((x) => Number.isFinite(x.score)).sort((p, q) => p.score - q.score);
    const pre = all.slice(0, PRE);
    // Words for the shape comparison: the longest reliably read ones.
    const sample = [...m.words].sort((p, q) => letters(q.text) - letters(p.text)).slice(0, SHAPE_WORDS);
    const loads = Promise.all(pre.map((x) => loadFace(x.f.id)));
    return { m, all, pre, sample, loads };
  });
  for (const p of preps) for (const w of p.sample) wordShape(w);
  for (const [jn, job] of jobs.entries()) {
    const { m, all, pre, sample, loads } = preps[jn];
    const lines = job.lines;
    if (!pre.length) continue;
    const tl = performance.now(); const ok = await loads; tLoad += performance.now() - tl;
    const ranked = []; let bestSoFar = Infinity;
    for (const [j, x] of pre.entries()) {
      if (!ok[j]) continue;
      const score = await scoreFace(x, sample, bestSoFar);
      if (score === null) continue;
      bestSoFar = Math.min(bestSoFar, score);
      ranked.push({ family: x.f.family, bold: x.f.bold, italic: x.f.italic, score, size: x.size });
    }
    ranked.sort((a, b) => a.score - b.score);
    // For the measurements of the test collection (tests/ocr-bench.js): details of the decision.
    if (globalThis.__fontMatchPictures) {
      // Picture of the comparison for the longest word: the image, the five best faces and the faces of a given font.
      const w = sample[0]; const iw = shapeCache.get(`${w.text}|${w.box.join(',')}`);
      const want = String(globalThis.__fontMatchWant || '').toLowerCase();
      const rows = [['image', iw.grids[1]]];
      const pick = [...ranked.slice(0, 5).map((r) => pre.find((x) => x.f.family === r.family && x.f.bold === r.bold && x.f.italic === r.italic)), ...all.filter((x) => x.f.family.toLowerCase() === want)];
      for (const x of pick) {
        if (!x || !(await loadFace(x.f.id))) continue;
        const px = Math.max(8, Math.min(200, x.size));
        rows.push([`${x.f.family}${x.f.bold ? ' B' : ''}${x.f.italic ? ' I' : ''}`, drawnWord(x.f, w.text, px, iw.gw, scale)?.grid]);
      }
      const c = canvas(iw.gw * 2 + 260, rows.length * (GRID * 2 + 4));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      rows.forEach(([name, grid], k) => {
        if (!grid) return;
        const img = new ImageData(iw.gw, GRID);
        for (let q = 0; q < grid.length; q++) { const v = 255 - grid[q]; img.data[q * 4] = v; img.data[q * 4 + 1] = v; img.data[q * 4 + 2] = v; img.data[q * 4 + 3] = 255; }
        const t = canvas(iw.gw, GRID); t.getContext('2d').putImageData(img, 0, 0);
        g.drawImage(t, 0, k * (GRID * 2 + 4), iw.gw * 2, GRID * 2);
        g.fillStyle = '#c00'; g.font = '14px sans-serif';
        g.fillText(`${name} ${k ? Math.min(...iw.grids.map((gr) => distance(gr, grid))).toFixed(3) : ''}`, iw.gw * 2 + 8, k * (GRID * 2 + 4) + 30);
      });
      globalThis.__fontMatchPictures.push(c.toDataURL());
    }
    if (globalThis.__fontMatchLog) globalThis.__fontMatchLog.push({ text: m.words.map((w) => w.text).join(' '), xPx: m.xPx, capPx: m.capPx, slant: m.slant, sym: lines.flatMap((l) => l.words).slice(0, 3).map((w) => [w.text, (w.symbols || []).map((y) => y.text).join('')]), pre: all.slice(0, 80).map((x) => [x.f.family, x.f.bold, x.f.italic, +x.score.toFixed(3), +x.size.toFixed(1)]), ranked: ranked.map((x) => [x.family, x.bold, x.italic, +x.score.toFixed(3)]) });
    done.push({ job, all, sample, ranked, letters: sample.reduce((t, w) => t + letters(w.text), 0) });
  }
  // A short paragraph (a heading of one word) says little about its font: the fonts of the longer paragraphs of the
  // same image (in any style) come first, unless another font fits clearly better.
  const pageFonts = new Set(done.filter((d) => d.letters >= 12 && d.ranked.length).map((d) => d.ranked[0].family));
  for (const d of done) {
    if (d.letters >= 12 || !pageFonts.size || !d.ranked.length) continue;
    const own = d.ranked[0].score;
    for (const x of d.all.filter((y) => pageFonts.has(y.f.family))) {
      if (d.ranked.some((q) => q.family === x.f.family && q.bold === x.f.bold && q.italic === x.f.italic)) continue;
      const score = await scoreFace(x, d.sample);
      if (score !== null) d.ranked.push({ family: x.f.family, bold: x.f.bold, italic: x.f.italic, score, size: x.size });
    }
    for (const q of d.ranked) if (pageFonts.has(q.family) && q.score <= own + 0.08) q.score -= 0.1;
    d.ranked.sort((a, b) => a.score - b.score);
  }
  // Paragraphs of about the same size in one image usually share their font: the font that most of their letters
  // accept (within a small margin of their own best) is used for all of them that accept it.
  for (const d of done) {
    if (!d.ranked.length || d.agreed) continue;
    const group = done.filter((e) => e.ranked.length && Math.abs(Math.log(e.job.size / d.job.size)) < 0.12 && Math.abs(e.job.slant - d.job.slant) <= 4);
    if (group.length < 2 || !group.some((e) => !e.job.byAi)) continue;
    const votes = new Map();
    for (const e of group) {
      if (e.job.byAi) continue;
      const seen = new Set();
      for (const q of e.ranked) if (q.score <= e.ranked[0].score + 0.1 && !seen.has(q.family)) { seen.add(q.family); votes.set(q.family, (votes.get(q.family) || 0) + e.letters); }
    }
    const [family] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    for (const e of group) {
      e.agreed = true;
      const q = e.ranked.find((x) => x.family === family);
      if (q && q !== e.ranked[0] && q.score <= e.ranked[0].score + AGREE) { e.ranked.splice(e.ranked.indexOf(q), 1); e.ranked.unshift(q); }
    }
  }
  for (const { job, ranked } of done) {
    const best = []; const fam = new Set();
    for (const q of ranked) { if (fam.has(q.family)) continue; fam.add(q.family); best.push(q); if (best.length === 3) break; }
    // Even the best font differs clearly from the letters: the original font is probably not installed (best.approx).
    if (best.length) best.approx = best[0].score > APPROX;
    for (const i of job.members) out[i] = best.length ? best : null;
  }
  if (globalThis.__fontMatchLog) globalThis.__fontMatchLog.push({ ms: Math.round(performance.now() - t0), faces: Math.round(tFaces), load: Math.round(tLoad) });
  return out;
}
