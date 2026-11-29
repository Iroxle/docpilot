// Scanned pages: recognize text (offline with Tesseract) and make recognized text in the image editable.
import { PDFDocument, PDFName, PDFDict, PDFStream, degrees } from '@cantoo/pdf-lib';
import { pdfjs, RENDER_OPTS } from './document.js';
import { interpret, inv, apply, growImageInPage, subtractRect, imageRole } from './pdf/content.js';
import { loadForEdit } from './pdf/ops.js';
import { eraseText, classify } from './pdf/inpaint.js';
import { detectEffects, colorsIn, distinctColors } from './pdf/effects.js';
import { aiReady, readLines, fillWithAi } from './ai.js';
import { normalizeForOcr, removeRules, grayToRgba, findBullet, isPlusMinus, stopKind, strokeWidth, isMarker, groupParagraphs, inkBox, hasDot, hasUmlaut, splitAtGutters, trimSolid, largeUnread, headingMask, colorMasks, fitWordsToInk, edgeBackground } from './pdf/ocrlayout.js';
import { familyInfo, cssFamily, cssFamilyReady } from './fonts.js';
import { matchFonts } from './fontmatch.js';
import { skewAngle, rotateGray, rotatePoint, usableSkew } from './pdf/deskew.js';
import { canvasBytes } from './util.js';

export const OCR_LANGS = [['deu+eng', 'German + English'], ['deu', 'German'], ['fra', 'French'], ['ita', 'Italian'], ['eng', 'English'], ['deu+fra+ita+eng', 'All four languages']];

/**
 * Font size from the height above the baseline: capitals, digits and ascenders (h, l, d ...) reach about
 * 0.71 font sizes high in common fonts. The line height from text recognition is too
 * unreliable for this (in tables, lines count too).
 */
export const ASCENT = 0.71;

const textBoxes = (content) => content.items.filter((t) => t.str && t.str.trim()).map((t) => {
  const [, , , d, e, f] = t.transform;
  const hgt = Math.abs(d) || t.height || 1;
  return [e, f - hgt * 0.25, e + t.width, f + hgt];
});
const inside = (p, r) => p[0] >= r[0] && p[0] <= r[2] && p[1] >= r[1] && p[1] <= r[3];

/** What is on the page? Text (including invisible text), images, drawn shapes. */
export async function pageInfo(doc, i, edit) {
  const content = await doc.pageText(i);
  const boxes = textBoxes(content);
  let images = []; let items = [];
  try { items = interpret(edit.getPage(i)).items; } catch { /* damaged content */ }
  const [x0, y0, x1, y1] = doc.page(i).view;
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  // Small images (logos, icons) do not count. Pieces of a split scan always count, even narrow
  // strips: together they are the scanned page.
  const all = items.filter((o) => o.kind === 'image');
  const big = items.map((o, k) => ({ o, k })).filter(({ o }) => o.kind === 'image'
    && ((o.bbox[2] - o.bbox[0]) * (o.bbox[3] - o.bbox[1]) >= area * 0.03 || imageRole(o, all, area) === 'piece'));
  images = big.map(({ o }) => o.bbox);
  // Resolution of the largest image (pixels per inch on the page), e.g. 96 for a screenshot.
  let dpi = null;
  const largest = big.map(({ o }) => o).sort((a, b) => (b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1]) - (a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1]))[0];
  if (largest) {
    const dims = imageDims(edit.getPage(i), largest.name);
    const inch2 = ((largest.bbox[2] - largest.bbox[0]) * (largest.bbox[3] - largest.bbox[1])) / 5184;
    if (dims?.width && dims?.height && inch2 > 0) dpi = Math.sqrt((dims.width * dims.height) / inch2);
  }
  const imageShare = images.reduce((s, b) => s + Math.max(0, (b[2] - b[0]) * (b[3] - b[1])), 0) / area;
  // Only count drawn shapes where necessary (page without text and without a large image): it takes time.
  let paths = 0;
  if (!boxes.length && imageShare < 0.2) {
    try { const ol = await doc.page(i).getOperatorList(); paths = ol.fnArray.filter((f) => f === pdfjs.OPS.constructPath).length; } catch { /* not needed */ }
  }
  // For the duplicate text check: which text lies above which image (drawing order).
  const layers = { images: big, texts: items.map((o, k) => ({ o, k })).filter(({ o }) => o.kind === 'text') };
  return { boxes, images, imageShare, paths, hasText: boxes.length > 0, dpi, layers };
}

/**
 * Resolution for text recognition. Recognition works best when an image is enlarged to about double
 * if it is coarse (screenshots at 96 dpi), and at its own resolution if it is fine
 * (scans at 200 to 300 dpi). Enlarging more smears the letters ("rn" becomes "m").
 */
export function ocrDpi(imageDpi, factor = 2) {
  if (!imageDpi) return 300;
  if (imageDpi < 200) return Math.round(Math.min(300, Math.max(144, imageDpi * factor)));
  // Scans and photos: at least 300 dpi; below that, Tesseract recognizes small text less well.
  return Math.round(Math.min(400, Math.max(300, imageDpi)));
}

/**
 * Pages that look like a scan: no text, but a large image or many drawn shapes
 * (e.g. invoices whose text is stored as graphics).
 */
export async function scannedPages(doc, limit = 3) {
  const edit = await loadForEdit(doc.bytes);
  const out = [];
  for (let i = 0; i < Math.min(doc.numPages, limit); i++) {
    const p = await pageInfo(doc, i, edit);
    if (!p.hasText && (p.imageShare >= 0.2 || p.paths >= 30)) out.push(i);
  }
  return out;
}

/**
 * Recognizes text on the pages. Existing text is not recognized twice; on pages with text only
 * images and graphics are read. Returns [{ page, words: [{ text, x, y (baseline), width, height (font size) }] }].
 */
export async function recognize(app, pages, { lang = 'deu+eng', dpi = 'auto', progress } = {}) {
  const doc = app.doc;
  const edit = await loadForEdit(doc.bytes);
  const tess = await import('tesseract.js');
  const createWorker = tess.createWorker || tess.default.createWorker;
  const base = new URL('tesseract/', location.href).href;
  const worker = await createWorker(lang, 1, { workerPath: `${base}worker.min.js`, corePath: `${base}core/`, langPath: `${base}lang`, gzip: true, cacheMethod: 'none', workerBlobURL: false });
  const result = [];
  try {
    for (let k = 0; k < pages.length; k++) {
      const p = pages[k];
      progress?.(k / pages.length, `Page ${p + 1} (${k + 1} of ${pages.length})`);
      const info = await pageInfo(doc, p, edit);
      // Page with text: only read it if there is an image on it (e.g. a pasted screenshot). Skip empty pages.
      if (info.hasText ? !info.images.length : (!info.images.length && info.paths < 5)) continue;
      const res = dpi === 'auto' || !dpi ? ocrDpi(info.dpi) : dpi;
      const T = [performance.now()];
      const { canvas, viewport } = await app.viewer.renderToCanvas(p, res, { noAnnots: true });
      T.push(performance.now());
      // Dark text on a white background for text recognition, also for dark-mode screenshots.
      const ctx = canvas.getContext('2d');
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let G = normalizeForOcr(pixels);
      // The same without amplification, for comparing fonts: amplified strokes look bolder than they are.
      T.push(performance.now());
      // For comparing fonts on a straightened page: the same without amplification (amplified strokes look bolder).
      let L = null;
      T.push(performance.now());
      // Skewed page: straighten it for reading. The words are then mapped back to their position in the skewed
      // image, so the recognized text lies exactly over the image (search, copy, edit).
      const skew = usableSkew(skewAngle(G));
      let vp = viewport;
      if (skew) {
        const cx = (G.width - 1) / 2; const cy = (G.height - 1) / 2;
        L = rotateGray(normalizeForOcr(pixels, 24, 1, 1, 1), -skew);
        G = rotateGray(G, -skew);
        vp = { scale: viewport.scale, skewed: true, convertToPdfPoint: (x, y) => viewport.convertToPdfPoint(...rotatePoint(x, y, skew, cx, cy)) };
      }
      // Table lines and separators disturb the recognition of the lines next to them: remove them first.
      removeRules(G, { minLen: Math.round(res * 0.2), minLenV: Math.round(res * 0.6), maxThick: Math.max(3, Math.round(res * 0.03)), gap: Math.round(res * 0.045) });
      ctx.putImageData(new ImageData(grayToRgba(G), G.width, G.height), 0, 0);
      // Only used by the measurements (tests/ocr-bench.js with DP_BENCH_DEBUG): the picture that is read.
      if (globalThis.__ocrPictures) globalThis.__ocrPictures.push(canvas.toDataURL('image/png'));
      T.push(performance.now());
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
      // Very large headings are missed on the picture enlarged for small text: read them again, made smaller (from the
      // page's own pixels, unless the page was straightened for reading).
      await readLarge(worker, data, G, skew ? null : pixels);
      T.push(performance.now());
      // Only used by the measurements (tests/ocr-bench.js with DP_BENCH_DEBUG): what was read, line by line.
      if (globalThis.__ocrRaw) for (const b of data.blocks || []) for (const pa of b.paragraphs) for (const l of pa.lines) globalThis.__ocrRaw.push({ text: l.text.trim(), conf: Math.round(l.confidence), box: [l.bbox.x0, l.bbox.y0, l.bbox.x1, l.bbox.y1], words: l.words.map((w) => `${w.text}:${Math.round(w.confidence)}`).join(' ') });
      canvas.width = 0;
      // How much the image was enlarged for reading (screenshots: about 2), for comparing fonts.
      const { words, pars } = await layoutPage(data, vp, G, L || G, { scale: info.dpi ? res / info.dpi : 1, pixels: L ? null : pixels, lightText: (box) => lightText(pixels, box) });
      T.push(performance.now());
      // For the measurements of the test collection: time of each part (render, normalize, normalize without
      // amplification, rules, reading, layout with fonts), in ms.
      if (globalThis.__ocrTimes) globalThis.__ocrTimes.push(T.slice(1).map((t, i) => Math.round(t - T[i])));
      const keep = words.filter((w) => isNew(info, [w.x + w.width / 2, w.y + w.height * 0.3]));
      if (keep.length) result.push({ page: p, words: keep, pars, skew });
    }
  } finally { await worker.terminate(); }
  return result;
}

/** Height in pixels that a very large heading is made smaller to for reading it again (see readLarge). */
const LARGE_READ_PX = 72;
/**
 * Second reading for very large headings (posters, flyers) and for text with an outline or a shadow: text recognition
 * misses them on the picture that is enlarged for small text, or reads them as nonsense. Large dark areas of G that no
 * reliably read word covers are cut out, made smaller (to about LARGE_READ_PX high) and read again; reliably read words
 * replace what the first reading made of that area. The smaller picture is prepared again from the page's own pixels
 * (same size as G): thick light letters on a dark background come out as a checkerboard in G, where parts of the
 * strokes look like background. Text with an outline or a shadow comes out as blobs in G (letters and effect together):
 * such areas (also of normal heading size) are read once per color of their ink (see colorMasks), and the reading
 * with the most reliable letters wins. So are lines of larger text that the first reading read less reliably (an
 * effect can also make it read a wrong word with good confidence, "SAUE"): the line is read again as a whole and the new
 * reading replaces the first one if its reliable letters clearly outweigh those of the first.
 * data: the result of the first reading, completed in place (coordinates of G). Returns the number of words added.
 */
async function readLarge(worker, data, G, pixels = null) {
  const lines = [];
  for (const b of data.blocks || []) for (const pa of b.paragraphs) for (const l of pa.lines) lines.push(l);
  const letters = (t) => (t.match(/[\p{L}\p{N}]/gu) || []).length;
  const box = (bb) => [bb.x0, bb.y0, bb.x1, bb.y1];
  const overlap = (p, q) => Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])) * Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1]));
  const area = (p) => Math.max(1, (p[2] - p[0]) * (p[3] - p[1]));
  const sure = lines.flatMap((l) => l.words).filter((w) => w.confidence >= 60 && letters(w.text) >= 2).map((w) => box(w.bbox));
  const hs = sure.map((b) => b[3] - b[1]);
  const minH = Math.max(80, (hs.length ? median(hs) : 40) * 1.6);
  const own = pixels && pixels.width === G.width && pixels.height === G.height;
  const large = largeUnread(G, sure, minH).slice(0, 6);
  // Smaller unread areas (from about the height of the words read) only for text with several colors (see below).
  const minMid = Math.max(24, (hs.length ? median(hs) : 30) * 0.8);
  const mid = own ? largeUnread(G, sure, minMid).filter((a) => a[3] - a[1] < minH && !large.some((b) => overlap(a, b) > 0)).slice(0, 4) : [];
  const regions = [...large.map((a) => ({ a, big: true })), ...mid.map((a) => ({ a }))];
  // Lines of larger text, read less than very reliably: read again as a whole (only if their ink has several colors, see
  // colorMasks), together with an unread area on the same row (e.g. the rest of the heading).
  if (own) {
    const row = (p, q) => Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 0.5 * Math.min(p[3] - p[1], q[3] - q[1]) && Math.max(p[0], q[0]) - Math.min(p[2], q[2]) < Math.max(p[3] - p[1], q[3] - q[1]);
    // Larger than the smaller lines of the page (headings, where effects are: 1.3 times the lower quartile of the line
    // heights, so that a page of few lines still has a measure), or read clearly unreliably. (The least reliable first, at
    // most six: each costs a look at its colors, and a reading per color if it has clearly different ones.)
    const texts = lines.filter((l) => l.words.some((w) => w.text.trim()));
    const heights = texts.map((l) => l.bbox.y1 - l.bbox.y0).sort((p, q) => p - q);
    const hLine = (heights[Math.floor(heights.length * 0.25)] || 0) * 1.3;
    // (At least 40 pixels high in G, not measured against the words read: with few words, a word box that includes the
    // shadow made "Eintritt frei" too small to be looked at.)
    const weak = texts.filter((l) => { const lh = l.bbox.y1 - l.bbox.y0; return lh >= 40 && l.confidence < 92 && (lh >= hLine || l.confidence < 75); })
      .sort((p, q) => p.confidence - q.confidence).slice(0, 6);
    for (const l of weak) {
      const b = box(l.bbox);
      const r = regions.find((g) => row(g.a, b));
      if (r) { r.a = [Math.min(r.a[0], b[0]), Math.min(r.a[1], b[1]), Math.max(r.a[2], b[2]), Math.max(r.a[3], b[3])]; r.line = true; r.conf = Math.min(r.conf ?? 100, l.confidence); } else regions.push({ a: b, line: true, conf: l.confidence });
    }
  }
  if (globalThis.__ocrRaw) globalThis.__ocrRaw.push({ text: 'large areas', conf: 0, box: [], words: `minH ${Math.round(minH)}: ${large.map((a) => `[${a}]`).join(' ')}; mid ${Math.round(minMid)}: ${mid.map((a) => `[${a}]`).join(' ')}; lines: ${regions.filter((r) => r.line).map((r) => `[${r.a.map(Math.round)}]`).join(' ')}` });
  let added = 0;
  // With the AI package, its reading is one more try for an unread area or a line read unreliably (below 75), also
  // where colors cannot help (a photo behind the text).
  const ai = own && await aiReady();
  for (const { a, big, line, conf: lineConf } of regions.slice(0, 8)) {
    const h = a[3] - a[1]; const m = Math.round(h * 0.25);
    const x0 = Math.max(0, a[0] - m); const y0 = Math.max(0, a[1] - m);
    const x1 = Math.min(G.width, a[2] + m); const y1 = Math.min(G.height, a[3] + m);
    // Not a large heading: read again only if its text has clearly different colors (a quick look at the page first), or
    // with the AI package if the area was not read or the line clearly unreliably.
    const distinct = !big && own && distinctColors(colorsIn(pixels, [x0, y0, x1, y1]));
    const tryAi = ai && (big || !line || (lineConf ?? 100) < 75);
    if (!big && !distinct && !tryAi) continue;
    const s = big ? Math.min(0.7, Math.max(0.15, LARGE_READ_PX / h)) : Math.min(1, LARGE_READ_PX / h);
    const cut = document.createElement('canvas'); cut.width = x1 - x0; cut.height = y1 - y0;
    const px = new Uint8ClampedArray(cut.width * cut.height * 4);
    for (let y = 0; y < cut.height; y++) {
      for (let x = 0; x < cut.width; x++) {
        const p = (y * cut.width + x) * 4; const q = (y0 + y) * G.width + x0 + x;
        if (own) { px[p] = pixels.data[q * 4]; px[p + 1] = pixels.data[q * 4 + 1]; px[p + 2] = pixels.data[q * 4 + 2]; } else { px[p] = G.g[q]; px[p + 1] = G.g[q]; px[p + 2] = G.g[q]; }
        px[p + 3] = 255;
      }
    }
    cut.getContext('2d').putImageData(new ImageData(px, cut.width, cut.height), 0, 0);
    // The cut-out before it is made smaller: the colors of the text are found in it (see colorMasks).
    const full = { img: { data: px, width: cut.width, height: cut.height }, margin: m };
    const small = document.createElement('canvas'); small.width = Math.max(8, Math.round(cut.width * s)); small.height = Math.max(8, Math.round(cut.height * s));
    const sg = small.getContext('2d', { willReadFrequently: true }); sg.fillStyle = '#fff'; sg.fillRect(0, 0, small.width, small.height);
    sg.imageSmoothingEnabled = true; sg.imageSmoothingQuality = 'high';
    sg.drawImage(cut, 0, 0, small.width, small.height);
    cut.width = 0;
    // The pictures to read: black text on white. For a large heading what stands out from the background at the edge of
    // the cut-out (lighter or darker; null: G as it is); then, unless that was read reliably (mean confidence 85), one
    // picture per color of the text, if it has clearly different ones.
    const img = own ? sg.getImageData(0, 0, small.width, small.height) : null;
    const pics = big ? [own ? headingMask(img, m * s) || normalizeForOcr(img) : null] : [];
    let more = own;
    if (!big && distinct) { pics.push(...colorMasks(img, m * s, full)); more = false; }
    if (!pics.length && !tryAi) { small.width = 0; continue; }
    // Back to the coordinates of G.
    const fx = (x1 - x0) / small.width; const fy = (y1 - y0) / small.height;
    const back = (bb) => ({ x0: x0 + bb.x0 * fx, y0: y0 + bb.y0 * fy, x1: x0 + bb.x1 * fx, y1: y0 + bb.y1 * fy });
    let best = null;
    for (let k = 0; k < pics.length; k++) {
      const N = pics[k];
      if (N) sg.putImageData(new ImageData(grayToRgba(N), N.width, N.height), 0, 0);
      if (globalThis.__ocrPictures) globalThis.__ocrPictures.push(small.toDataURL('image/png'));
      let res;
      try { ({ data: res } = await worker.recognize(small, {}, { blocks: true, text: false })); } catch { continue; }
      const got = []; let score = 0; let count = 0;
      for (const b of res.blocks || []) for (const pa of b.paragraphs) for (const l of pa.lines) {
        if (globalThis.__ocrRaw) globalThis.__ocrRaw.push({ text: 'second', conf: Math.round(l.confidence), box: a, words: `scale ${s.toFixed(2)}${N?.color ? ` color ${N.color}` : ''}: ${l.words.map((w) => `${w.text}:${Math.round(w.confidence)}`).join(' ')}` });
        // A line counts if it was read reliably as a whole (mean confidence by letters) and has a word of two or more
        // letters or digits with good confidence.
        // (In an unread area, words where the first reading read reliably stay as they are.)
        const ws = l.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text, confidence: w.confidence, bbox: back(w.bbox), symbols: (w.symbols || []).map((y) => ({ text: y.text, confidence: y.confidence, bbox: back(y.bbox) })) }))
          .filter((w) => line || !sure.some((q) => overlap(box(w.bbox), q) > 0.3 * Math.min(area(box(w.bbox)), area(q))));
        const n = ws.reduce((t, w) => t + Math.max(1, letters(w.text)), 0);
        const mean = ws.reduce((t, w) => t + w.confidence * Math.max(1, letters(w.text)), 0) / Math.max(1, n);
        if (mean < 65 || !ws.some((w) => w.confidence >= 70 && letters(w.text) >= 2)) continue;
        got.push(ws); score += (n * mean) / 100; count += n;
      }
      if (got.length && (!best || score > best.score)) best = { got, score, mean: (score / Math.max(1, count)) * 100 };
      if (more && k === pics.length - 1 && !(best?.mean >= 85)) { pics.push(...colorMasks(img, m * s, full)); more = false; }
    }
    if (tryAi && !(best?.mean >= 85)) {
      const lns = await readLines(full.img).catch((e) => { console.warn('AI reading', e); return []; });
      const got = []; let score = 0; let count = 0;
      for (const ln of lns) {
        // Without letter boxes afterwards: the recognition knows only roughly where each letter lies, over the full height
        // of the line, and the font comparison measures the heights of small letters and capitals on such boxes.
        const ws = fitWordsToInk(G, ln.words.map((w) => ({ ...w, bbox: { x0: x0 + w.bbox.x0, y0: y0 + w.bbox.y0, x1: x0 + w.bbox.x1, y1: y0 + w.bbox.y1 }, symbols: w.symbols.map((y) => ({ ...y, bbox: { x0: x0 + y.bbox.x0, y0: y0 + y.bbox.y0, x1: x0 + y.bbox.x1, y1: y0 + y.bbox.y1 } })) })))
          .map((w) => ({ ...w, symbols: [], ai: true }))
          .filter((w) => line || !sure.some((q) => overlap(box(w.bbox), q) > 0.3 * Math.min(area(box(w.bbox)), area(q))));
        if (globalThis.__ocrRaw) globalThis.__ocrRaw.push({ text: 'ai', conf: Math.round(ln.conf * 100), box: a, words: `AI: ${ws.map((w) => `${w.text}:${Math.round(w.confidence)}`).join(' ')}` });
        const n = ws.reduce((t, w) => t + Math.max(1, letters(w.text)), 0);
        const mean = ws.reduce((t, w) => t + w.confidence * Math.max(1, letters(w.text)), 0) / Math.max(1, n);
        if (!ws.length || mean < 65 || !ws.some((w) => w.confidence >= 70 && letters(w.text) >= 2)) continue;
        got.push(ws); score += (n * mean) / 100; count += n;
      }
      if (got.length && (!best || score > best.score)) best = { got, score, mean: (score / Math.max(1, count)) * 100, ai: true };
    }
    if (globalThis.__ocrRaw) globalThis.__ocrRaw.push({ text: 'region', conf: 0, box: a, words: `${big ? 'large ' : ''}${line ? 'line ' : ''}pictures ${pics.length}${tryAi ? ' + AI' : ''}, best ${best ? best.score.toFixed(1) : '-'}${best?.ai ? ' (AI)' : ''}` });
    small.width = 0;
    // A line read again replaces the first reading only if it is clearly better (reliable letters, as score above).
    // (About as many letters, read with clearly more confidence; or clearly more reliable letters.)
    if (line && best) {
      // (Only the words of the first reading that it read fairly reliably: nonsense in a heading has many "letters".)
      const first = lines.flatMap((l) => l.words).filter((w) => w.text.trim() && w.confidence >= 50 && overlap(box(w.bbox), a) > 0.5 * area(box(w.bbox)));
      const n0 = first.reduce((t, w) => t + Math.max(1, letters(w.text)), 0);
      const s0 = first.reduce((t, w) => t + (Math.max(1, letters(w.text)) * w.confidence) / 100, 0);
      const n1 = best.got.flat().reduce((t, w) => t + Math.max(1, letters(w.text)), 0);
      const better0 = (b) => (n1 >= n0 * 0.8 && (b.score / Math.max(1, n1)) * 100 >= (s0 / Math.max(1, n0)) * 100 + 5) || b.score > s0 * 1.15;
      // (The AI package's reading with the very same letters changes nothing but the boxes, which fit less well.)
      const plainText = (ws) => ws.map((w) => w.text).join('').replace(/[^\p{L}\p{N}]/gu, '');
      const mine = lines.flatMap((l) => l.words).filter((w) => w.text.trim() && overlap(box(w.bbox), a) > 0.5 * area(box(w.bbox)));
      const same = best.ai && plainText(best.got.flat()) === plainText(mine);
      const theirs = best.ai ? best.got.flat().filter((w) => plainText([w])) : [];
      const mineWords = mine.filter((w) => plainText([w]));
      if (same) {
        // The AI package confirms what the first reading saw: its words keep their boxes and get the confidence of the
        // package's words with the same letters (uncertain words would otherwise be left out).
        let j = 0;
        for (const w of mineWords) {
          const t = plainText([w]);
          while (j < theirs.length && plainText([theirs[j]]) !== t) j++;
          if (j < theirs.length) { w.confidence = Math.max(w.confidence, theirs[j].confidence); j++; }
        }
      } else if (best.ai && theirs.length && theirs.length === mineWords.length && better0(best)) {
        // As many words as the first reading, some read differently ("Grine" for "Grüne"): the words keep their boxes,
        // which fit the letters (the font comparison depends on them), and take the package's text and confidence.
        mineWords.forEach((w, k) => { w.text = theirs[k].text; w.confidence = Math.max(w.confidence, theirs[k].confidence); });
        if (globalThis.__ocrRaw) globalThis.__ocrRaw.push({ text: 'line again', conf: 0, box: a, words: `AI text into the first reading's ${mineWords.length} words` });
        continue;
      }
      // On a calm background (a screenshot, a flyer) the package only confirms or corrects a first reading that was mostly
      // reliable (above): its own boxes replace those of the first reading where colors cannot help (a photo behind the
      // text) or where the first reading was mostly unreliable.
      const calmBehind = best.ai && n0 >= n1 * 0.5 && edgeBackground(full.img, m).calm >= 0.7;
      const better = !same && !calmBehind && better0(best);
      if (globalThis.__ocrRaw) globalThis.__ocrRaw.push({ text: 'line again', conf: 0, box: a, words: `first ${n0} letters ${s0.toFixed(1)}, again ${n1} letters ${best.score.toFixed(1)}: ${better ? 'taken' : 'kept'}` });
      if (!better) continue;
    }
    for (const ws of best?.got || []) {
      // What the first reading made of this area goes, if it was less certain (of a line read again: all of it).
      const lb = [Math.min(...ws.map((w) => w.bbox.x0)), Math.min(...ws.map((w) => w.bbox.y0)), Math.max(...ws.map((w) => w.bbox.x1)), Math.max(...ws.map((w) => w.bbox.y1))];
      const conf = Math.min(...ws.map((w) => w.confidence));
      for (const ol of lines) ol.words = ol.words.filter((w) => !(overlap(box(w.bbox), lb) > 0.3 * area(box(w.bbox)) && (line || w.confidence < Math.max(60, conf))));
      // Words on the row of a line that is already there (the rest of it, or an earlier piece) join that line: as a line
      // of its own, a piece read again would become a paragraph of its own ("Apfelpresse" beside "Kinderecke").
      const lh = lb[3] - lb[1];
      const host = lines.find((l) => l.words.length && Math.min(l.bbox.y1, lb[3]) - Math.max(l.bbox.y0, lb[1]) > 0.5 * Math.min(l.bbox.y1 - l.bbox.y0, lh)
        && Math.max(l.bbox.x0, lb[0]) - Math.min(l.bbox.x1, lb[2]) < 1.5 * Math.max(l.bbox.y1 - l.bbox.y0, lh));
      if (host) {
        host.words = [...host.words, ...ws].sort((p, q) => p.bbox.x0 - q.bbox.x0);
        host.bbox = { x0: Math.min(host.bbox.x0, lb[0]), y0: Math.min(host.bbox.y0, lb[1]), x1: Math.max(host.bbox.x1, lb[2]), y1: Math.max(host.bbox.y1, lb[3]) };
        host.text = host.words.map((w) => w.text).join(' ');
      } else {
        const nl = { words: ws, text: ws.map((w) => w.text).join(' '), confidence: conf, bbox: { x0: lb[0], y0: lb[1], x1: lb[2], y1: lb[3] } };
        data.blocks.push({ paragraphs: [{ lines: [nl] }] });
        lines.push(nl);
      }
      added += ws.length;
    }
  }
  return added;
}

/**
 * Is a recognized word new? Always on pages without text. On pages with text only words in an image above
 * which no text lies that was drawn after the image (otherwise it would be a duplicate). Text under the image is
 * hidden and does not count, e.g. for a pasted screenshot over a letter.
 */
function isNew(info, c) {
  if (!info.hasText) return true;
  const { images, texts } = info.layers;
  // Only PDF.js knows text in embedded objects (without order): there, avoid all text as before.
  if (!texts.length) return images.some(({ o }) => inside(c, o.bbox)) && !info.boxes.some((b) => inside(c, b));
  const img = images.filter(({ o }) => inside(c, o.bbox)).pop();
  if (!img) return false;
  return !texts.some(({ o, k }) => k > img.k && inside(c, o.bbox));
}

// --- Skewed scans ------------------------------------------------------------------------

/** Is the page a scan? An image (or several strips) covers it, and there is no visible text. */
export function isScanPage(info) {
  return info.imageShare >= 0.5 && !info.layers.texts.some(({ o }) => !o.invisible) && (info.layers.texts.length > 0 || !info.hasText);
}
/** Rotation angle of a page as displayed: { angle, confidence } (see skewAngle). */
export async function pageSkew(app, i, dpi = 150) {
  const { canvas } = await app.viewer.renderToCanvas(i, dpi, { noAnnots: true });
  const G = normalizeForOcr(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height));
  canvas.width = 0;
  return skewAngle(G);
}
/**
 * Scanned pages among the given ones that are skewed: [{ page, angle }]. Pages with visible text and
 * pages whose angle cannot be determined reliably never belong to them.
 */
export async function skewedScans(app, pages) {
  const doc = app.doc; const edit = await loadForEdit(doc.bytes);
  const out = [];
  for (const p of pages) {
    if (!isScanPage(await pageInfo(doc, p, edit))) continue;
    const angle = usableSkew(await pageSkew(app, p));
    if (angle) out.push({ page: p, angle });
  }
  return out;
}
/**
 * Renders a page, rotates it straight by the angle and returns the image as JPEG. The corners that become
 * free when rotating get the color of the paper (from the edge of the page). dpi: resolution of the new image.
 */
export async function straightenedPage(app, i, angle, dpi) {
  const proxy = app.doc.page(i);
  const vp = proxy.getViewport({ scale: dpi / 72, rotation: 0 });
  const src = document.createElement('canvas'); src.width = Math.ceil(vp.width); src.height = Math.ceil(vp.height);
  const sctx = src.getContext('2d', { alpha: false, willReadFrequently: true });
  await proxy.render({ canvas: src, canvasContext: sctx, viewport: vp, intent: 'print', annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
  // Paper color: most common light tone along the edges.
  const W = src.width; const H = src.height; const m = Math.max(2, Math.round(Math.min(W, H) * 0.01));
  const edge = [sctx.getImageData(0, m, W, 1).data, sctx.getImageData(0, H - 1 - m, W, 1).data, sctx.getImageData(m, 0, 1, H).data, sctx.getImageData(W - 1 - m, 0, 1, H).data];
  const ch = [[], [], []];
  for (const d of edge) for (let k = 0; k < d.length; k += 16) { ch[0].push(d[k]); ch[1].push(d[k + 1]); ch[2].push(d[k + 2]); }
  let paper = ch.map((c) => median(c));
  if (0.299 * paper[0] + 0.587 * paper[1] + 0.114 * paper[2] < 170) paper = [255, 255, 255];
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const ctx = out.getContext('2d', { alpha: false });
  ctx.fillStyle = `rgb(${paper.join(',')})`; ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.translate(W / 2, H / 2); ctx.rotate((-angle * Math.PI) / 180); ctx.drawImage(src, -W / 2, -H / 2);
  src.width = 0;
  const jpeg = await canvasBytes(out, 'image/jpeg', 0.88);
  out.width = 0;
  return jpeg;
}

/** Is the text in a box (pixels of the rendered page) lighter than the background around it, as in dark mode? */
function lightText(img, box) {
  const lum = (k) => 0.299 * img.data[k] + 0.587 * img.data[k + 1] + 0.114 * img.data[k + 2];
  const x0 = Math.max(0, Math.floor(box[0]) - 3); const y0 = Math.max(0, Math.floor(box[1]) - 3);
  const x1 = Math.min(img.width - 1, Math.ceil(box[2]) + 3); const y1 = Math.min(img.height - 1, Math.ceil(box[3]) + 3);
  if (x1 - x0 < 4 || y1 - y0 < 4) return false;
  const edge = [];
  for (let x = x0; x <= x1; x++) edge.push(lum((y0 * img.width + x) * 4), lum((y1 * img.width + x) * 4));
  for (let y = y0; y <= y1; y++) edge.push(lum((y * img.width + x0) * 4), lum((y * img.width + x1) * 4));
  const bg = median(edge);
  let lighter = 0; let darker = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = lum((y * img.width + x) * 4); if (v > bg + 40) lighter++; else if (v < bg - 40) darker++; }
  return lighter > darker;
}
const median = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
/**
 * Minimum confidence of a word (0 to 100). In tests with scans, correctly read text was at 82 to 96,
 * misread text and noise from logos at 14 to 56.
 */
const MIN_CONF = 55;
const LINE_JUNK = /^([.\-_–—=~·:,;'"`´^°*|\\/]{2,}|[|\\_~^`´¦]+)$/;
const TALL = /[A-ZÄÖÜ0-9bdfhklt]/;
/** Fonts that come into question for screenshots and documents; the matching one is detected by width. */
const CANDIDATES = ['Arial', 'Segoe UI', 'Calibri', 'Aptos', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Times New Roman', 'Georgia', 'Cambria', 'Courier New', 'Consolas'];

/** Measures text in a font (the same font files that later go into the PDF). */
function measurer() {
  const ctx = document.createElement('canvas').getContext('2d');
  const cache = new Map();
  return (family, bold, text, px, italic = false) => {
    const key = `${family}|${bold}|${italic}|${px}|${text}`;
    if (!cache.has(key)) {
      ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : ''}${px}px ${cssFamily(family)}`;
      const m = ctx.measureText(text);
      cache.set(key, { asc: m.actualBoundingBoxAscent, ink: m.actualBoundingBoxLeft + m.actualBoundingBoxRight });
    }
    return cache.get(key);
  };
}

/**
 * Evaluates the text recognition result together with the pixels: baseline, bullets, punctuation,
 * bold text, the font itself and its size, paragraphs. G: grayscale image for reading, L: the same without amplification. Returns words in page coordinates
 * ({ text, x, y (baseline), width, height (font size), line, par }) and details per paragraph.
 */
export async function layoutPage(data, viewport, G, L = G, { scale = 1, lightText: light = null, pixels = null } = {}) {
  // 1. Lines, split at large gaps (table columns).
  const segs = []; const wide = []; let lineId = 0;
  for (const b of data.blocks || []) for (const pa of b.paragraphs) for (const l of pa.lines) {
    lineId++;
    let ws = l.words.filter((w) => w.text.trim()).map((w) => ({
      text: w.text.trim(), conf: w.confidence, symbols: w.symbols || [], ai: !!w.ai,
      box: inkBox(G, [w.bbox.x0 - 1, w.bbox.y0 - 1, w.bbox.x1 + 1, w.bbox.y1 + 1]) || [w.bbox.x0, w.bbox.y0, w.bbox.x1, w.bbox.y1],
    }));
    // Remnants of lines (rows of dots and dashes) are not text.
    ws = ws.filter((w) => !LINE_JUNK.test(w.text));
    if (!ws.length) continue;
    // Leave out uncertain words, except a short character at the start of the line (maybe a bullet),
    // a punctuation mark directly after the previous word, and words in an otherwise reliably read line. What
    // recognition thinks it reads in logos and graphics is uncertain (below 40 of 100) and so stays out.
    const sure = median(ws.map((w) => w.conf));
    let h0 = median(ws.map((w) => w.box[3] - w.box[1]));
    // A logo or a colored block read as a character or as part of a word is not text.
    // (Text height from words of two or more letters or digits: a block read as "I" can be taller than the text.)
    const hw = ws.filter((w) => (w.text.match(/[\p{L}\p{N}]/gu) || []).length >= 2).map((w) => w.box[3] - w.box[1]);
    const ht = hw.length ? median(hw) : h0;
    ws = ws.map((w) => ({ ...w, box: trimSolid(G, pixels, w.box, ht) })).filter((w) => w.box);
    if (!ws.length) continue;
    h0 = median(ws.map((w) => w.box[3] - w.box[1]));
    // Words below MIN_CONF in a reliable line stay for now and are checked by their width below.
    ws = ws.filter((w, k) => {
      if (w.conf >= MIN_CONF || (k > 0 && /^[.,:;!?]$/.test(w.text) && w.box[0] - ws[k - 1].box[2] < 0.3 * h0)
        || (sure >= 75 && w.conf >= 8 && /[\p{L}\p{N}]/u.test(w.text))) return true;
      // Keep only as a possible bullet: dropped if it is not one.
      w.onlyBullet = k === 0 && w.text.length <= 2;
      return w.onlyBullet;
    });
    // A line needs at least one reliably read word or one reliably read number.
    if (!ws.some((w) => (w.conf >= 60 && (w.text.match(/[\p{L}\p{N}]/gu) || []).length >= 2) || (w.conf >= 75 && /[\p{L}\p{N}]/u.test(w.text)))) continue;
    const tallH = ws.filter((w) => TALL.test(w.text)).map((w) => w.box[3] - w.box[1]);
    const s0 = tallH.length ? median(tallH) / 0.71 : median(ws.map((w) => w.box[3] - w.box[1])) / 0.5;
    let cur = [ws[0]];
    const yc = (ws[0].box[1] + ws[0].box[3]) / 2;
    for (let k = 1; k < ws.length; k++) {
      if (ws[k].box[0] - ws[k - 1].box[2] > 2 * s0) { Object.assign(cur, { s0, line: lineId }); segs.push(cur); cur = []; wide.push({ line: lineId, a: ws[k - 1].box[2], b: ws[k].box[0], yc, s0 }); }
      cur.push(ws[k]);
    }
    Object.assign(cur, { s0, line: lineId }); segs.push(cur);
  }
  splitAtGutters(segs, wide);

  // 2. Baseline, height, bullets and punctuation per line.
  let lines = [];
  for (let ws of segs) {
    // Baseline from the words themselves: words without descenders end exactly on it. The baseline from
    // text recognition is unreliable in tables (lines below the text pull it down).
    // A single character also counts if it is a letter or digit (e.g. the "Code" column of a table
    // with "1", "6"); only punctuation and bullets on their own say nothing about the baseline.
    const solid = (w) => w.text.length > 1 || /[\p{L}\p{N}]/u.test(w.text);
    const flat = ws.filter((w) => !/[gjpqyQ,;()[\]{}|µ]/.test(w.text) && solid(w));
    const base = flat.length ? median(flat.map((w) => w.box[3])) : median(ws.map((w) => w.box[3] - (w.box[3] - w.box[1]) * 0.23));
    const tall = ws.filter((w) => TALL.test(w.text) && solid(w));
    const ascent = median((tall.length ? tall : ws).map((w) => base - w.box[1]));
    const s = Math.max(4, tall.length ? ascent / 0.71 : ascent / 0.5);
    let marker = null;
    const w0 = ws[0];
    if (w0.text.length <= 2) { const bu = findBullet(G, w0.box, base, s); if (bu) marker = { text: bu.kind, box: bu.box }; }
    if (!marker && ws.length > 1 && isMarker(w0.text) && w0.conf >= 25 && ws[1].box[0] - w0.box[2] >= 0.3 * s) marker = { text: w0.text, box: w0.box };
    if (marker) ws = ws.slice(1);
    else {
      if (w0.onlyBullet) ws = ws.slice(1);
      if (!ws.length) continue;
      // Bullet that text recognition did not read at all: to the left of the first word.
      const bu = findBullet(G, [ws[0].box[0] - 2.5 * s, base - 0.9 * s, ws[0].box[0] - 0.12 * s, base + 0.05 * s], base, s);
      if (bu) marker = { text: bu.kind, box: bu.box };
    }
    if (!ws.length) continue;
    for (const w of ws) fixSymbols(G, w, base, s);
    const x0 = ws[0].box[0]; const x1 = ws[ws.length - 1].box[2];
    const stroke = strokeWidth(G, [x0, base - ascent * 0.6, x1, base - ascent * 0.1]);
    const line = { words: ws, base, ascent, s, x0, x1, ratio: stroke / s, list: !!marker, markerX: marker ? marker.box[0] : undefined };
    lines.push(line);
    if (marker) lines.push({ words: [{ text: marker.text, box: marker.box }], base, ascent, s, x0: marker.box[0], x1: marker.box[2], marker: true, of: line });
  }

  // 3. Bold lines: clearly thicker strokes than the rest of the page.
  const ratios = lines.filter((l) => !l.marker && l.ratio > 0).map((l) => l.ratio);
  const usual = ratios.length ? median(ratios) : 0;
  for (const l of lines) l.bold = !l.marker && usual > 0 && l.ratio > usual * 1.28 && l.ratio - usual > 0.018;
  for (const l of lines) if (l.marker) l.bold = l.of.bold;

  // 4. Font: the font whose width at the same height best matches the image.
  const textOf = (l) => l.words.map((w) => w.text).join(' ');
  const measure = measurer();
  const fams = CANDIDATES.filter((n) => familyInfo(n)?.embeddable);
  await Promise.all(fams.map((n) => cssFamilyReady(n).catch(() => null)));
  const sizeIn = (fam, l) => {
    const ws = l.words.filter((w) => (w.text.match(/[\p{L}\p{N}]/gu) || []).length >= 2);
    const vals = (ws.length ? ws : l.words).map((w) => { const r = measure(fam, l.bold, w.text, 100).asc / 100; return r > 0.2 ? (l.base - w.box[1]) / r : null; }).filter(Boolean);
    return vals.length ? median(vals) : l.s;
  };
  let family = null;
  {
    let best = Infinity;
    const sample = lines.filter((l) => !l.marker && textOf(l).length >= 10);
    for (const fam of fams) {
      let err = 0; let n = 0; let werr = 0; let wn = 0;
      for (const l of sample) {
        const px = sizeIn(fam, l);
        const pred = measure(fam, l.bold, textOf(l), Math.round(px * 10) / 10).ink;
        const t = textOf(l).length;
        if (pred > 0) { err += Math.abs(Math.log(pred / (l.x1 - l.x0))) * t; n += t; }
        // Ratio of the word widths to each other (independent of the size).
        const rs = l.words.filter((w) => w.text.length >= 3).map((w) => [(w.box[2] - w.box[0]) / Math.max(1, measure(fam, l.bold, w.text, 100).ink), w.text.length]);
        if (rs.length >= 3) { const k = median(rs.map((r) => r[0])); for (const [r, len] of rs) { werr += Math.abs(Math.log(r / k)) * len; wn += len; } }
      }
      // What matters is whether the words relate in width to each other as in the image: that is independent of the
      // size, which varies by a few percent at screen resolution. The line width only breaks close ties.
      const score = wn >= 30 ? werr / wn + 0.1 * (err / n) : n ? err / n : Infinity;
      if (score < best) { best = score; family = fam; }
    }
  }

  // Check uncertainly read words by their width: set in the recognized font and height, the word must be
  // about as wide as in the image. What recognition reads into logos and graphics (e.g. "hi" above a
  // bold lettering) does not fit and is dropped; a correctly read word fits even with moderate confidence.
  for (const l of lines) {
    if (l.marker) continue;
    const px = family ? sizeIn(family, l) : l.s;
    l.words = l.words.filter((w) => {
      if (!(w.conf < 75) || !/[\p{L}\p{N}]/u.test(w.text)) return true;
      const ink = measure(family || 'Arial', l.bold, w.text, Math.round(px * 10) / 10).ink;
      const r = ink > 0 ? (w.box[2] - w.box[0]) / ink : 1;
      // The less certain, the more exactly the width must match.
      return w.conf < MIN_CONF ? r >= 0.78 && r <= 1.28 : r >= 0.55 && r <= 1.8;
    });
    if (l.words.length) { l.x0 = l.words[0].box[0]; l.x1 = l.words[l.words.length - 1].box[2]; }
  }
  lines = lines.filter((l) => (l.marker ? l.of.words.length : l.words.length));

  // 5. Paragraphs, size and tracking per paragraph.
  const groups = groupParagraphs(lines.map((l) => ({
    x0: l.x0, x1: l.x1, base: l.base, size: l.s, bold: l.bold, marker: !!l.marker, list: l.list, markerX: l.markerX,
    n: l.words.length, first: l.words[0].box[2] - l.words[0].box[0], lower: /^\p{Ll}/u.test(l.words[0].text),
  })));
  const words = []; const pars = [];
  // Font per paragraph: all installed fonts compared with the letters in the image (bold and italic included).
  // Without the font fingerprints, the font found above for the whole page applies.
  let matched = null;
  try { matched = await matchFonts(L, groups.map((g) => g.map((k) => lines[k]).filter((l) => !l.marker)), { scale, lightText: light, pixels }); } catch (e) { console.warn('Font matching', e); }
  const styleOf = groups.map((g, gi) => {
    const best = matched?.[gi]?.[0];
    if (best) return { family: best.family, bold: best.bold, italic: best.italic, fonts: matched[gi] };
    return { family, bold: null, italic: false, fonts: null };
  });
  const sizeWith = (st, l) => {
    const fam = st.family || 'Arial'; const src = l.marker ? l.of : l;
    if (!st.family && !l.marker) return l.s;
    const b = st.bold === null ? src.bold : st.bold;
    return sizeIn(fam, { ...src, bold: b });
  };
  const measured = groups.map((g, gi) => median(g.map((k) => sizeWith(styleOf[gi], lines[k]))));
  // Text of the same size is measured a few percent differently per line (blur, noise). Paragraphs
  // whose sizes differ by at most 6 % get the same size: changed text looks the same everywhere.
  const sizeOf = measured.map((px) => median(measured.filter((q) => Math.abs(q / px - 1) <= 0.06)));
  groups.forEach((g, gi) => {
    const ls = g.map((k) => lines[k]);
    const px = sizeOf[gi];
    const st = styleOf[gi];
    // Bold: from the font that fits, or when its strokes are clearly thicker than those of the rest of the image (this
    // comparison within the image also holds where the screen makes all text look bolder, as in dark mode).
    const thicker = ls.filter((l) => l.bold).length * 2 > ls.length;
    const bold = st.bold === null ? thicker : st.bold || thicker;
    const fits = st.family ? ls.filter((l) => !l.marker && textOf(l).length >= 8).map((l) => (l.x1 - l.x0) / measure(st.family, bold, textOf(l), Math.round(px * 10) / 10, st.italic).ink) : [];
    const tz = fits.length ? Math.min(1.12, Math.max(0.88, median(fits))) : 1;
    const par = pars.length;
    pars.push({ font: st.family, bold, italic: !!st.italic, tz: Math.round(tz * 1000) / 10, fonts: st.fonts ? st.fonts.map((f) => ({ family: f.family, bold: f.bold, italic: f.italic })) : null, approx: !!st.fonts?.approx });
    for (const k of g) {
      const l = lines[k];
      for (const w of l.words) {
        const a = viewport.convertToPdfPoint(w.box[0], l.base); const c = viewport.convertToPdfPoint(w.box[2], l.base);
        // Skewed page (straightened for reading): the word gets the start point, length and direction of its
        // line in the skewed image and is later written rotated. This way the text lies exactly over the image.
        // conf: how sure the recognition was (0 to 100), for the review of recognized text.
        if (viewport.skewed) words.push({ text: w.text, x: a[0], y: a[1], width: Math.hypot(c[0] - a[0], c[1] - a[1]), height: px / viewport.scale, line: k, par, angle: Math.atan2(c[1] - a[1], c[0] - a[0]), conf: w.conf });
        else words.push({ text: w.text, x: Math.min(a[0], c[0]), y: Math.min(a[1], c[1]), width: Math.abs(c[0] - a[0]), height: px / viewport.scale, line: k, par, conf: w.conf });
      }
    }
  });
  return { words, pars };
}

/** Checks doubtful characters by their shape: "+" or "±", period or comma at the end of a word. */
const UMLAUT = { a: 'ä', o: 'ö', u: 'ü', A: 'Ä', O: 'Ö', U: 'Ü' };
function fixSymbols(G, w, base, s) {
  // "ı" (Turkish dotless i) does not occur in the supported languages.
  w.text = w.text.replace(/ı/g, 'i');
  const sy = w.symbols;
  if (!sy.length || sy.map((y) => y.text).join('').replace(/ı/g, 'i') !== w.text) return;
  const chars = sy.map((y) => y.text.replace(/ı/g, 'i'));
  const letters = /[a-zäöüß]/.test(w.text);
  let changed = false;
  chars.forEach((ch, i) => {
    const bb = sy[i].bbox; const box = [bb.x0, bb.y0, bb.x1, bb.y1];
    let r = null;
    if (ch === '+' && isPlusMinus(G, box, base, s)) r = '±';
    else if (i === chars.length - 1 && '.,;:'.includes(ch)) r = stopKind(G, box, base, s, ch);
    else if (letters && (ch === '1' || ch === 'l' || ch === '|') && hasDot(G, box, base, s)) r = 'i';
    else if (UMLAUT[ch] && hasUmlaut(G, box, base, s)) r = UMLAUT[ch];
    if (r) { chars[i] = r; changed = true; }
  });
  // "ii" instead of "ü": a single letter with two dots above it.
  for (let i = 0; i + 1 < chars.length; i++) {
    if (chars[i] !== 'i' || chars[i + 1] !== 'i') continue;
    const a = sy[i].bbox; const b = sy[i + 1].bbox;
    if (hasUmlaut(G, [Math.min(a.x0, b.x0), Math.min(a.y0, b.y0), Math.max(a.x1, b.x1), Math.max(a.y1, b.y1)], base, s)) { chars[i] = 'ü'; chars[i + 1] = ''; changed = true; }
  }
  if (changed) w.text = chars.join('');
}

// --- Edit recognized text ------------------------------------------------------------------

const imageDims = (page, name) => {
  const res = page.node.Resources();
  const xo = res && res.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const s = xo && xo.lookupMaybe(PDFName.of(name), PDFStream);
  if (!s) return null;
  const n = (k) => s.dict.lookup(PDFName.of(k))?.asNumber?.();
  const filter = s.dict.lookup(PDFName.of('Filter'));
  const filters = filter ? (filter.asArray ? filter.asArray().map(String) : [String(filter)]) : [];
  return { width: n('Width'), height: n('Height'), jpeg: filters.includes('/DCTDecode') };
};
const escName = (n) => n.replace(/[^A-Za-z0-9._-]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

/** Pixels of an image on the page at full resolution (PDF.js decodes all image formats). */
async function imagePixels(d, pageIdx, name, W, H) {
  const t = await PDFDocument.create();
  const [p] = await t.copyPages(d, [pageIdx]);
  t.addPage(p);
  p.node.set(PDFName.of('Contents'), t.context.register(t.context.flateStream(`q ${W} 0 0 ${H} 0 0 cm /${escName(name)} Do Q`)));
  p.node.delete(PDFName.of('Annots'));
  p.setMediaBox(0, 0, W, H); p.setCropBox(0, 0, W, H); p.setRotation(degrees(0));
  const pdf = await pdfjs.getDocument({ data: await t.save(), ...RENDER_OPTS }).promise;
  try {
    const pg = await pdf.getPage(1);
    const vp = pg.getViewport({ scale: 1 });
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    await pg.render({ canvas: c, canvasContext: ctx, viewport: vp, background: 'white' }).promise;
    return { canvas: c, ctx, img: ctx.getImageData(0, 0, W, H) };
  } finally { pdf.loadingTask.destroy(); }
}

/**
 * Really removes recognized text from the image below: the letters are painted over with the background
 * in the image itself, and the image is replaced. rects: word boxes in page coordinates.
 * Returns { done, color, bg, warn } (colors 0..1; warn: the spot may stay visible, see eraseText) or { done: false } if
 * there is no image below. With o.effects also the shadow and outline of the text (see detectEffects), which are
 * removed with the letters: effects { text, shadow: { dx, dy, color }, outline: { width, color } } in page units, colors
 * 0..1 (text: the color of the letters alone), null if the text has none.
 */
export async function eraseInImages(d, pageIdx, rects, o = {}) {
  const page = d.getPage(pageIdx);
  const images = interpret(page).items.filter((o) => o.kind === 'image');
  // For each word, the images visible at its position: from top to bottom, each gets the part of the
  // word box that no image above already covers. Scanners often split pages into strips, so a text line
  // then runs through two images; its letters must be removed in both.
  const byImage = new Map();
  const top = [...images].reverse();
  for (const r of rects) {
    let rest = [r];
    for (const img of top) {
      if (!rest.length) break;
      const next = [];
      for (const part of rest) {
        const b = img.bbox;
        const hit = [Math.max(part[0], b[0]), Math.max(part[1], b[1]), Math.min(part[2], b[2]), Math.min(part[3], b[3])];
        if (hit[2] - hit[0] <= 0.3 || hit[3] - hit[1] <= 0.3) { next.push(part); continue; }
        if (!byImage.has(img)) byImage.set(img, []);
        byImage.get(img).push(hit);
        next.push(...subtractRect(part, b));
      }
      rest = next;
    }
  }
  if (!byImage.size) return { done: false };
  let color = null; let bg = null; let warn = null; let effects = null;
  for (const [img, rs] of byImage) {
    const dims = imageDims(page, img.name);
    if (!dims || !dims.width || !dims.height) continue;
    const { width: W, height: H } = dims;
    const m = inv(img.ctm);
    const toPx = (x, y) => { const [u, v] = apply(m, x, y); return [u * W, (1 - v) * H]; };
    const pxRects = rs.map((r) => {
      const pts = [toPx(r[0], r[1]), toPx(r[2], r[1]), toPx(r[0], r[3]), toPx(r[2], r[3])];
      const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    });
    const { canvas, ctx, img: data } = await imagePixels(d, pageIdx, img.name, W, H);
    // Shadow and outline of the text, found before the letters go; the spots grow by them so they go too.
    const fx = o.effects ? detectEffects(data, pxRects) : { shadow: null, outline: null };
    const grow = fx.area ? Math.ceil((fx.outline?.width || 0) + (fx.shadow ? Math.hypot(fx.shadow.dx, fx.shadow.dy) : 0)) + 4 : 0;
    if (!effects && (fx.shadow || fx.outline)) {
      // From image pixels to page units (y upwards), colors 0..1.
      const kx = (img.bbox[2] - img.bbox[0]) / W; const ky = (img.bbox[3] - img.bbox[1]) / H;
      const c01 = (c) => c.map((v) => Math.round((v / 255) * 1000) / 1000);
      effects = {
        text: fx.text ? c01(fx.text) : null,
        shadow: fx.shadow ? { dx: fx.shadow.dx * kx, dy: -fx.shadow.dy * ky, color: c01(fx.shadow.color) } : null,
        outline: fx.outline ? { width: fx.outline.width * kx, color: c01(fx.outline.color) } : null,
      };
    }
    // With the AI package, the original pixels are kept: where the fill may show, the package fills once more.
    const ai = await aiReady();
    const orig = ai ? new Uint8ClampedArray(data.data) : null;
    const r = eraseText(data, pxRects, { grow, extra: fx.area || null, mask: ai });
    let byAi = false;
    const aiBox = orig && r.mask && r.visibility >= AI_FILL ? maskBox(r.mask, W, H) : null;
    if (aiBox && !plainAround(orig, r.mask, W, aiBox)) {
      const box = aiBox;
      const res = box ? await fillWithAi({ data: orig, width: W, height: H }, r.mask, box).catch((e) => { console.warn('AI fill', e); return null; }) : null;
      if (res) {
        const bw = box[2] - box[0];
        for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) {
          if (!r.mask[y * W + x]) continue;
          const p = (y * W + x) * 4; const q = ((y - box[1]) * bw + x - box[0]) * 4;
          data.data[p] = res[q]; data.data[p + 1] = res[q + 1]; data.data[p + 2] = res[q + 2];
        }
        // The package's fill is not judged by the score of DocPilot's own fill: no hint.
        r.warn = null; byAi = true;
      }
    }
    // Only used by the measurements (tests/ocr-bench.js): the image after removing the letters.
    if (globalThis.__eraseLog) globalThis.__eraseLog.push({ W, H, rects: pxRects, img: new ImageData(new Uint8ClampedArray(data.data), W, H), warn: r.warn || null, fx: fx.area ? { shadow: fx.shadow, outline: fx.outline, text: fx.text } : null, ai: byAi, visibility: r.visibility });
    if (!r.erased) { canvas.width = 0; continue; }
    ctx.putImageData(data, 0, 0);
    const blob = await new Promise((res) => canvas.toBlob(res, dims.jpeg ? 'image/jpeg' : 'image/png', 0.92));
    canvas.width = 0;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const fresh = dims.jpeg ? await d.embedJpg(bytes) : await d.embedPng(bytes);
    // Only this page gets the new image: resources are copied if other pages share them.
    const res = page.node.Resources().clone(d.context);
    const xo = res.lookup(PDFName.of('XObject'), PDFDict).clone(d.context);
    xo.set(PDFName.of(img.name), fresh.ref);
    res.set(PDFName.of('XObject'), xo);
    page.node.set(PDFName.of('Resources'), res);
    // Create the new image as an object right away (otherwise only when saving): whoever reads the page afterwards
    // finds it. Only the image, not d.flush(): that would also finalize fonts before anything is written with them.
    await fresh.embed();
    color = color || r.color; bg = bg || r.bg; warn = warn || r.warn;
  }
  return { done: !!color || !!bg, color, bg, warn, effects };
}

/**
 * From this score of DocPilot's own fill on (see fillSpot in inpaint.js; from VISIBLE = 5 it says the spot may show), the
 * AI package fills the spot once more, if it is installed: below the hint, since its fill takes about 1.3 s.
 */
const AI_FILL = 3.5;
/**
 * Is the background around the filled pixels plain (most of it within 6 levels of its median color in each channel)?
 * There DocPilot's own fill is exact, and the AI package would only carry on faint rests (a soft shadow) into the spot.
 */
function plainAround(img, mask, W, box) {
  const ch = [[], [], []];
  for (let y = box[1]; y < box[3]; y += 2) for (let x = box[0]; x < box[2]; x += 2) {
    if (mask[y * W + x]) continue;
    const p = (y * W + x) * 4; ch[0].push(img[p]); ch[1].push(img[p + 1]); ch[2].push(img[p + 2]);
  }
  if (!ch[0].length) return true;
  const m = ch.map((a) => { const v = [...a].sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; });
  let near = 0;
  for (let k = 0; k < ch[0].length; k++) if (Math.abs(ch[0][k] - m[0]) <= 6 && Math.abs(ch[1][k] - m[1]) <= 6 && Math.abs(ch[2][k] - m[2]) <= 6) near++;
  return near >= ch[0].length * 0.8;
}
/** The part of the image the AI package fills in: the filled pixels with half their height (at least 24 pixels) around. */
function maskBox(mask, W, H) {
  let x0 = W; let y0 = H; let x1 = -1; let y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const m = Math.max(24, Math.round((y1 - y0 + 1) * 0.5));
  return [Math.max(0, x0 - m), Math.max(0, y0 - m), Math.min(W, x1 + 1 + m), Math.min(H, y1 + 1 + m)];
}

/**
 * Makes room for additional lines in an image: at splitY (page coordinates), image rows are
 * inserted, everything below moves down together with its recognized text, and the image grows accordingly.
 * The inserted rows repeat the calmest image row just below splitY (pure background, vertical lines
 * also continue). Only for upright, undistorted images. Returns the inserted height in pt.
 */
export async function insertImageRows(d, pageIdx, match, splitY, amountPt, lineSize) {
  const page = d.getPage(pageIdx);
  const img = interpret(page).items.find((o) => o.kind === 'image' && match(o));
  if (!img) return 0;
  const c = img.ctm;
  if (Math.abs(c[1]) > 1e-6 || Math.abs(c[2]) > 1e-6 || c[0] <= 0 || c[3] <= 0) return 0;
  const dims = imageDims(page, img.name);
  if (!dims || !dims.width || !dims.height) return 0;
  const { width: W, height: H } = dims;
  const perPt = H / c[3];
  const k = Math.round(amountPt * perPt);
  if (k < 1) return 0;
  const r0 = Math.round((1 - (splitY - c[5]) / c[3]) * H);
  if (r0 < 1 || r0 >= H) return 0;
  const { canvas, img: data } = await imagePixels(d, pageIdx, img.name, W, H);
  // Calmest row within about half a font size below the split point.
  let best = r0; let bestDev = Infinity;
  for (let y = r0; y <= Math.min(H - 1, r0 + Math.max(1, Math.round(lineSize * perPt * 0.5))); y++) {
    let sr = 0; let sg = 0; let sb = 0;
    for (let x = 0; x < W; x++) { const p = (y * W + x) * 4; sr += data.data[p]; sg += data.data[p + 1]; sb += data.data[p + 2]; }
    sr /= W; sg /= W; sb /= W;
    let dev = 0;
    for (let x = 0; x < W; x++) { const p = (y * W + x) * 4; dev += Math.abs(data.data[p] - sr) + Math.abs(data.data[p + 1] - sg) + Math.abs(data.data[p + 2] - sb); }
    if (dev < bestDev - 1e-6) { bestDev = dev; best = y; }
  }
  const out = document.createElement('canvas'); out.width = W; out.height = H + k;
  const o2 = out.getContext('2d', { alpha: false });
  o2.drawImage(canvas, 0, 0, W, best, 0, 0, W, best);
  o2.drawImage(canvas, 0, best, W, 1, 0, best, W, k);
  o2.drawImage(canvas, 0, best, W, H - best, 0, best + k, W, H - best);
  canvas.width = 0;
  const blob = await new Promise((res) => out.toBlob(res, dims.jpeg ? 'image/jpeg' : 'image/png', 0.92));
  out.width = 0;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const fresh = dims.jpeg ? await d.embedJpg(bytes) : await d.embedPng(bytes);
  const res = page.node.Resources().clone(d.context);
  const xo = res.lookup(PDFName.of('XObject'), PDFDict).clone(d.context);
  xo.set(PDFName.of(img.name), fresh.ref);
  res.set(PDFName.of('XObject'), xo);
  page.node.set(PDFName.of('Resources'), res);
  await fresh.embed();
  const amount = k / perPt;
  const split = c[5] + (1 - best / H) * c[3];
  growImageInPage(page, (it) => it.name === img.name && it.bbox.every((v, j) => Math.abs(v - img.bbox[j]) < 0.5), split, amount);
  return amount;
}

/** Text and background color from the rendered page (colors 0..1). */
export function sampleColors(canvas, cssRect, ratio) {
  if (!canvas) return null;
  const x = Math.max(0, Math.floor(cssRect.left * ratio)); const y = Math.max(0, Math.floor(cssRect.top * ratio));
  const w = Math.min(canvas.width - x, Math.ceil(cssRect.width * ratio)); const h = Math.min(canvas.height - y, Math.ceil(cssRect.height * ratio));
  if (w < 2 || h < 2) return null;
  const data = canvas.getContext('2d').getImageData(x, y, w, h);
  const c = classify({ data: data.data, width: w, height: h }, [0, 0, w, h]);
  if (!c) return null;
  const f = (v) => (v ? v.map((n) => n / 255) : null);
  return { text: f(c.text), bg: f(c.bg) };
}
