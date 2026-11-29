// "Edit PDF": change existing text and images directly on the page.
import { h, ibtn, cssColor, rgbToHex, hexToRgb, errToast, toast, macText, $ } from './util.js';
import { loadForEdit, saveDoc, getStyledFont, drawTextBlock, textBlockBox, fillRects, sanitizeFor, gcObjects } from './pdf/ops.js';
import { blockLines, replacedText } from './pdf/replace.js';
import { PDFDocument, PDFOperator, PDFName, PDFString, rgb } from '@cantoo/pdf-lib';
import { eraseInImages, sampleColors, insertImageRows } from './scan.js';
import { interpret, removeTextInPage, removeImageInPage, moveImage, deleteImage, imageRole, subtractRect, EDIT_TAG, blockTextItems, removeTextItems, textCopyOperators } from './pdf/content.js';
import { fixUnmapped } from './pdf/glyphs.js';
import { readFont, pdfjs, RENDER_OPTS } from './document.js';
import { startDrag } from './overlay.js';
import { mapFamily, missingFont, fontStyle, cssFamily, cssFamilyReady, wordDefault, familyInfo } from './fonts.js';
import { fontPicker } from './fontpicker.js';
import { RichInput, sameStyle, normalizeRow, lineRuns, cellLayout } from './richedit.js';
import { freeArea, covered, inkBoxes } from './pdf/space.js';

export { mapFamily };

/**
 * Groups text items into lines and paragraphs. Slightly rotated text only counts if it is recognized text of a
 * skewed scanned page, or with allowTilt (export: no text should be missing there).
 * opts.merge (editor): blocks that overlap become one block (e.g. the labels and values of a table whose value
 * column is partly a paragraph of its own), as do blocks of the same editor marker, and a line that starts below a
 * column of the line above continues that block. Each line has cells: its parts separated by a wide gap (columns).
 */
export function buildBlocks(items, allowTilt = false, opts = {}) {
  const parts = items.map((t, item) => ({ t, item })).filter(({ t }) => t.str && t.str.trim()).map(({ t, item }) => {
    const [a, b, c, d, e, f] = t.transform;
    // The font height is in the vertical axis; the horizontal one also contains a compression.
    const size = Math.hypot(c, d) || Math.hypot(a, b) || t.height;
    // item: number of the text item on the page. "Replace" uses it to find the position of a search result in the block.
    // Recognized text of a skewed scanned page is written slightly rotated (it follows the line in the image). It counts
    // like horizontal text: yEnd is the height of the baseline at its right end.
    const tilted = (allowTilt || isOcrMark(t.mark)) && Math.abs(b) >= 0.01 && a > 0 && Math.abs(b) <= a * 0.27;
    return { str: t.str, item, x0: e, x1: e + t.width, y: f, yEnd: tilted ? f + (t.width * b) / Math.hypot(a, b) : f, size, level: Math.abs(b) < 0.01 || tilted, mark: t.mark || null };
  }).filter((p) => p.level);
  parts.sort((p, q) => q.y - p.y || p.x0 - q.x0);
  const lines = [];
  for (const p of parts) {
    // Text from different text blocks of the editor (marker "mark") is never merged.
    // The comparison uses the baseline at the nearest end of the line: for straight text this is the same
    // height everywhere, for a skewed scan line it rises or falls from item to item.
    const line = lines.find((l) => l.mark === p.mark && Math.abs((p.x0 >= l.x1 - p.size ? l.yR - p.y : p.x1 <= l.x0 + p.size ? l.yL - p.yEnd : l.y - p.y)) < p.size * 0.4
      && Math.abs(l.size - p.size) < p.size * 0.35 && p.x0 - l.x1 < p.size * 2.2 && l.x0 - p.x1 < p.size * (l.skew || p.yEnd !== p.y ? 2.2 : 1));
    if (line) {
      line.parts.push(p);
      if (p.x0 < line.x0) { line.x0 = p.x0; line.yL = p.y; }
      if (p.x1 > line.x1) { line.x1 = p.x1; line.yR = p.yEnd; }
      if (p.yEnd !== p.y) line.skew = true;
    } else lines.push({ y: p.y, yL: p.y, yR: p.yEnd, skew: p.yEnd !== p.y, size: p.size, x0: p.x0, x1: p.x1, parts: [p], mark: p.mark });
  }
  // Skewed line: its height is the baseline at the left end (newly set text starts there).
  for (const l of lines) if (l.skew) l.y = l.yL;
  for (const l of lines) finishLine(l);
  lines.sort((p, q) => q.y - p.y || p.x0 - q.x0);
  const blocks = [];
  for (const l of lines) {
    // A recognized paragraph (marker "ocr...") always stays one block: text recognition has already formed it.
    const b = isOcrMark(l.mark) ? blocks.find((c) => c.mark === l.mark) : blocks.find((c) => {
      const prev = c.lines[c.lines.length - 1];
      const gap = prev.y - l.y;
      // A line that starts below a column of the line above continues it (e.g. a value that wraps in a table).
      const aligned = Math.abs(prev.x0 - l.x0) < l.size * 1.2 || (opts.merge && prev.cells.some((cell, k) => k > 0 && Math.abs(cell.x0 - l.x0) < l.size * 0.3));
      return c.mark === l.mark && Math.abs(prev.size - l.size) < l.size * 0.12 && gap > 0 && gap < l.size * 1.65 && aligned;
    });
    if (b) b.lines.push(l); else blocks.push({ lines: [l], mark: l.mark });
  }
  if (opts.merge) mergeBlocks(blocks);
  return blocks.map((b) => {
    const size = b.lines[0].size;
    const first = b.lines[0]; const last = b.lines[b.lines.length - 1];
    const x0 = Math.min(...b.lines.map((l) => l.x0)); const x1 = Math.max(...b.lines.map((l) => l.x1));
    const top = first.y + (opts.merge ? first.size : size) * 0.92; const bottom = last.y - (opts.merge ? last.size : size) * 0.24;
    const lineHeight = b.lines.length > 1 ? (first.y - last.y) / (b.lines.length - 1) : size * 1.2;
    // Line breaks are kept so the paragraph keeps its shape while editing.
    return {
      kind: 'text', text: b.lines.map((l) => l.text).join('\n'), rect: [x0, bottom, x1, top], size, lineHeight, baseline: first.y, mark: b.mark,
      lines: b.lines.map((l) => ({
        text: l.text, x0: l.x0, x1: l.x1, y: l.y, size: l.size, cells: l.cells.map((c) => ({ ...c })),
        parts: l.parts.map((p) => ({ item: p.item, at: p.at, x0: p.x0, x1: p.x1, size: p.size, str: p.str })),
      })),
    };
  });
}
const isOcrMark = (m) => typeof m === 'string' && m.startsWith('ocr');

/**
 * Text of a line from its parts (a space where there is a gap), the start of each part in it (at) and the cells:
 * parts separated by a wide gap (the columns of a table, label and value) as { first, last, x0, x1, start, end }
 * (parts first to last, start/end in the text).
 */
function finishLine(l) {
  l.parts.sort((p, q) => p.x0 - q.x0);
  l.text = '';
  let last = null;
  for (const p of l.parts) {
    if (last !== null && p.x0 - last > l.size * 0.18 && !l.text.endsWith(' ') && !p.str.startsWith(' ')) l.text += ' ';
    p.at = l.text.length;
    l.text += p.str; last = p.x1;
  }
  const lead = l.text.length - l.text.trimStart().length;
  for (const p of l.parts) p.at -= lead;
  l.text = l.text.trim();
  l.cells = [];
  l.parts.forEach((p, k) => {
    const c = l.cells[l.cells.length - 1];
    if (c && p.x0 - c.x1 < l.size * 0.6) { c.last = k; c.x1 = Math.max(c.x1, p.x1); } else l.cells.push({ first: k, last: k, x0: p.x0, x1: p.x1 });
  });
  for (const c of l.cells) {
    const a = l.parts[c.first]; const z = l.parts[c.last];
    c.start = Math.max(0, a.at + a.str.length - a.str.trimStart().length);
    c.end = Math.min(l.text.length, z.at + z.str.trimEnd().length);
  }
}

/** Joins blocks of the same editor marker, and unmarked blocks that overlap (a quarter of the smaller one or more). */
function mergeBlocks(blocks) {
  const rectOf = (b) => [Math.min(...b.lines.map((l) => l.x0)), Math.min(...b.lines.map((l) => l.y - l.size * 0.24)), Math.max(...b.lines.map((l) => l.x1)), Math.max(...b.lines.map((l) => l.y + l.size * 0.92))];
  const area = (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
  const fits = (A, C) => {
    if (A.mark !== C.mark || isOcrMark(A.mark)) return false;
    if (A.mark) return true;
    const ra = rectOf(A); const rc = rectOf(C);
    return overlap(ra, rc) >= Math.min(area(ra), area(rc)) * 0.25;
  };
  for (let again = true; again;) {
    again = false;
    for (let a = 0; a < blocks.length && !again; a++) {
      for (let c = a + 1; c < blocks.length && !again; c++) {
        const A = blocks[a]; const C = blocks[c];
        if (!fits(A, C)) continue;
        // Lines on the same baseline become one line (label and value side by side).
        for (const l of C.lines) {
          const t = A.lines.find((m) => Math.abs(m.y - l.y) < Math.min(m.size, l.size) * 0.4);
          if (t) { t.parts.push(...l.parts); t.x0 = Math.min(t.x0, l.x0); t.x1 = Math.max(t.x1, l.x1); finishLine(t); } else A.lines.push(l);
        }
        A.lines.sort((p, q) => q.y - p.y || p.x0 - q.x0);
        blocks.splice(c, 1);
        again = true;
      }
    }
  }
}

/**
 * Area into which a text block is set: [x0, y0, x1, y1]. A block with a fixed width wraps at it.
 * Otherwise a line runs up to the page edge; right-aligned text keeps its right edge and grows to the left.
 */
function blockArea(crop, rect, s, o) {
  const top = rect[3] + s.size * 0.08;
  if (o.fixedWidth) return [rect[0], rect[1], rect[2], top];
  // The free space beside the block (see freeArea): text wraps there instead of running into a neighbor.
  if (s.align === 'right') return [Math.min(rect[0], Math.max(crop.x + 18, s.minLeft ?? -Infinity)), rect[1], rect[2], top];
  return [rect[0], rect[1], Math.max(rect[2], Math.min(crop.x + crop.width - 18, s.maxRight ?? Infinity)), top];
}
/** Parts of a text block that do not lie on the image below (the image with the largest overlap). */
function outsideImage(page, box) {
  if (!box) return [];
  const imgs = interpret(page).items.filter((it) => it.kind === 'image');
  let host = null; let best = 0;
  for (const it of imgs) { const s = overlap(box, it.bbox); if (s > best) { best = s; host = it; } }
  return host ? subtractRect(box, host.bbox) : [box];
}

/**
 * Text of a recognized paragraph for editing: wrapped lines are joined into running text (when
 * edited, the paragraph reflows like in Word), intentional line breaks stay. A line ended intentionally if
 * the first word of the next line would still have fit on it.
 */
export function joinOcrLines(lines, size) {
  const W = Math.max(...lines.map((l) => l.x1 - l.x0));
  // Line break in running text: the upper line has at least three words, and the first word of the lower one
  // would no longer have fit on it. This is only certain if the lower line starts with a lowercase letter; if it starts
  // with a capital or a number, the paragraph needs a certain break as evidence. Otherwise they are separate lines
  // (table, address, list) and stay below each other when edited.
  const noRoom = []; const sure = [];
  for (let k = 1; k < lines.length; k++) {
    const prev = lines[k - 1]; const cur = lines[k];
    const first = cur.text.split(' ')[0];
    const fw = ((cur.x1 - cur.x0) * first.length) / Math.max(1, cur.text.length);
    noRoom[k] = prev.text.trim().split(/\s+/).length >= 3 && prev.x1 - prev.x0 + size * 0.28 + fw > W * 0.97;
    sure[k] = noRoom[k] && /^\p{Ll}/u.test(first);
  }
  const proven = sure.some(Boolean);
  let text = lines[0].text; const seps = [];
  for (let k = 1; k < lines.length; k++) {
    const soft = sure[k] || (proven && noRoom[k]);
    seps.push(!soft ? '\n' : /[-–]$/.test(lines[k - 1].text) ? '' : ' ');
    text += seps[k - 1] + lines[k].text;
  }
  // seps: separators between the lines as they appear in the text ('\n' = separate line, otherwise running text).
  return { text, width: W, seps, wrapped: lines.length > 1 && !text.includes('\n') ? true : text.split('\n').length < lines.length };
}

const overlap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

/**
 * Font, size and color of each part of a block's lines and of each cell (from the text object below it), and whether
 * the block is "complex": columns, several fonts, sizes or colors (also within a line, e.g. a bold label and its
 * value), lines that do not start at the same place or are not evenly spaced. Such a block is edited and set again
 * part by part, so nothing of this gets lost (see lineRuns and RichInput).
 */
export function cellStyles(b, textObjs) {
  const styles = [];
  // Only text objects of this block that lie in its area can be below its parts.
  const near = textObjs.filter((t) => (t.mark || null) === (b.mark || null) && overlap(b.rect, t.bbox) > 0);
  const families = new Map();
  for (const l of b.lines || []) {
    for (const p of l.parts || []) {
      const box = [p.x0, l.y - p.size * 0.2, Math.max(p.x1, p.x0 + 0.1), l.y + p.size * 0.8];
      let o = null; let best = 0;
      for (const t of near) { const v = overlap(box, t.bbox); if (v > best) { best = v; o = t; } }
      const font = o?.baseFont || '';
      if (!families.has(font)) families.set(font, { family: mapFamily(font), ...fontStyle(font) });
      const f = families.get(font);
      p.style = { family: f.family, bold: f.bold, italic: f.italic, color: o?.color || b.color || [0, 0, 0], size: p.size };
      styles.push(p.style);
    }
    for (const c of l.cells || []) c.style = l.parts[c.first].style;
  }
  const s0 = styles[0];
  const L = b.lines || [];
  b.complex = !!s0 && (L.some((l) => l.cells.length > 1) || !styles.every((s) => sameStyle(s, s0))
    || L.some((l) => Math.abs(l.x0 - L[0].x0) > b.size * 0.5)
    || L.some((l, k) => k > 0 && Math.abs(L[k - 1].y - l.y - b.lineHeight) > b.size * 0.25));
}

/** Assigns each text item from PDF.js the marker of the text block it comes from in the page content. */
export function attachMarks(items, textObjs) {
  if (!textObjs.some((o) => o.mark)) return items;
  return items.map((t) => {
    const [a, b, c, d, e, f] = t.transform;
    const size = Math.hypot(c, d) || t.height || 1;
    const width = Math.max(t.width, 0.1);
    // A slightly rotated text item (recognized text of a skewed scanned page) is checked in sections along its
    // direction, otherwise its right end would mathematically lie on the neighboring line.
    const len = Math.hypot(a, b) || 1; const dx = a / len; const dy = b / len;
    const n = Math.abs(dy) < 0.004 || Math.abs(dy) > 0.27 || dx <= 0 ? 1 : Math.max(1, Math.ceil(width / (size * 2)));
    const pieces = [];
    for (let k = 0; k < n; k++) { const u = (width * k) / n; pieces.push([e + dx * u, f + dy * u - size * 0.2, e + dx * u + width / n, f + dy * u + size * 0.8]); }
    // Sum up the area per text block: a line of many small words belongs to its block, even if
    // a single larger text item of another block (e.g. hidden text under an image) has more area.
    const by = new Map();
    for (const o of textObjs) {
      let s = 0; for (const r of pieces) s += overlap(r, o.bbox);
      if (s <= 0) continue;
      const k = o.mark || ''; const v = by.get(k) || { s: 0, area: 0 };
      v.s += s; v.area += Math.max(1e-6, (o.bbox[2] - o.bbox[0]) * (o.bbox[3] - o.bbox[1]));
      by.set(k, v);
    }
    // Several blocks can cover the text item completely, e.g. a short new text placed on a longer line: both
    // boxes then contain it. Then the block that the item fills best wins (its own text, not the line below it).
    let best = 0;
    for (const v of by.values()) best = Math.max(best, v.s);
    let mark = ''; let fit = -1;
    for (const [m, v] of by) if (v.s >= best * 0.97 && v.s / v.area > fit) { fit = v.s / v.area; mark = m; }
    return mark ? { ...t, mark } : t;
  });
}
export const newMark = () => `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export class PageEditor {
  constructor(app) {
    this.app = app; this.on = false; this.cache = new Map(); this.selected = null;
    this.newStyle = { family: 'Arial', size: 11, color: [0.094, 0.071, 0.063], bold: false, italic: false };
  }
  /** Default font for new text like in Word (Normal.dotm), as soon as the font catalog is loaded. */
  useWordDefault() {
    const d = wordDefault();
    this.newStyle.family = d.family; this.newStyle.size = d.size;
  }
  get doc() { return this.app.doc; }
  get viewer() { return this.app.viewer; }

  async enable() {
    if (!(await this.doc.allowEdit())) return;
    // Fonts from the PDF are mapped to installed fonts: the catalog must be ready for that.
    await this.app.fontsReady;
    this.on = true; this.cache.clear();
    document.body.classList.add('pdf-editing');
    window.getSelection()?.removeAllRanges();
    this.app.overlay.setTool('edit');
    for (const n of this.viewer.nodes) this.renderPage(n.i);
    this.renderBar();
    // Frames around the spots that changed since the document was opened.
    this.app.original?.refresh();
  }
  disable() {
    if (!this.on) return;
    this.commitInput();
    this.on = false; this.selected = null;
    document.body.classList.remove('pdf-editing');
    for (const n of this.viewer.nodes) [...n.el.children].filter((c) => c.classList.contains('edit')).forEach((c) => c.remove());
    const bar = $('#propbar'); bar.hidden = true; bar.replaceChildren();
    this.app.original?.refresh();
  }
  invalidate() { this.cache.clear(); }

  async objects(i) {
    // The cache only applies to exactly this state of exactly this document. "Replace" and other commands
    // also query the text blocks without "Edit PDF" being open; without this check they would get the blocks
    // of the previous document after switching documents.
    if (this.cacheFor !== this.doc.bytes) { this.cache.clear(); this.cacheFor = this.doc.bytes; }
    if (this.cache.has(i)) return this.cache.get(i);
    const proxyDoc = this.doc; const stamp = proxyDoc.bytes;
    let ocrMarks = new Map(); let markProps = new Map(); let glyphs = null;
    const [content, parsed] = await Promise.all([proxyDoc.pageText(i), (async () => {
      const d = await loadForEdit(proxyDoc.bytes);
      const r = interpret(d.getPage(i), { glyphs: true });
      ocrMarks = r.ocr; markProps = r.props; glyphs = r.glyphs;
      return r.items.map(({ op, state, segments, ...x }) => x);
    })()]);
    // Without what is left of removed text (only a shift, no glyph): it is no text and must not split a block.
    const textObjs = parsed.filter((o) => o.kind === 'text' && !o.empty);
    // Characters that the PDF maps to nothing (e.g. raised hyphens) come from the shape of their glyph.
    const blocks = buildBlocks(attachMarks(fixUnmapped(content.items, glyphs), textObjs), false, { merge: true });
    for (const b of blocks) {
      // Background that the editor placed behind changed text of a screenshot (outside the image).
      const bg = b.mark ? markProps.get(b.mark)?.Bg : null;
      if (Array.isArray(bg) && bg.length === 3) { b.bg = bg; b.ocrBg = bg; }
      // Right-aligned text (a changed number in a table column) stays right-aligned the next time it is edited.
      if (b.mark && markProps.get(b.mark)?.Align === 'right') b.align = 'right';
      // Shadow and outline that the editor gave the text (taken over from text in an image).
      const sh = b.mark ? markProps.get(b.mark)?.Shadow : null; const ol = b.mark ? markProps.get(b.mark)?.Outline : null;
      if (Array.isArray(sh) && sh.length === 6) b.shadow = { dx: sh[0], dy: sh[1], color: sh.slice(2, 5), on: !!sh[5] };
      if (Array.isArray(ol) && ol.length === 5) b.outline = { width: ol[0], color: ol.slice(1, 4), on: !!ol[4] };
      const props = b.mark ? ocrMarks.get(b.mark) : null;
      if (props) {
        // Recognized paragraph with details from text recognition: font, bold and tracking as in the image.
        const own = textObjs.filter((o) => o.mark === b.mark);
        const fam = props.font && familyInfo(props.font)?.embeddable ? props.font : mapFamily('Arial');
        Object.assign(b, { family: fam, bold: props.bold, italic: props.italic, color: [0, 0, 0], hscale: props.tz / 100 });
        // No installed font fit the letters exactly: the bar says that the font is only the most similar one.
        if (props.approx) b.fontApprox = true;
        // The fonts that fit best in the image (to choose from), only those installed here.
        if (props.fonts) b.fonts = props.fonts.filter((f) => familyInfo(f.family)?.embeddable);
        b.order = Math.max(-1, ...own.map((o) => parsed.indexOf(o)));
        if (own.length && own.every((o) => o.invisible)) {
          b.ocr = true; b.words = own.map((o) => o.bbox);
          b.origText = b.text;
          if (b.lines.length > 1) {
            const j = joinOcrLines(b.lines, b.size);
            // Only running text gets a fixed width and reflows when edited. Separate lines stay as they are.
            if (j.wrapped) {
              b.text = j.text; b.seps = j.seps; b.fixedWidth = true;
              // A little leeway so unchanged text wraps the same way as in the image.
              b.rect = [b.rect[0], b.rect[1], b.rect[0] + j.width * 1.03, b.rect[3]];
            }
          }
        }
        continue;
      }
      const hits = (o) => o.bbox[0] < b.rect[2] && o.bbox[2] > b.rect[0] && o.bbox[1] < b.rect[3] && o.bbox[3] > b.rect[1];
      const hit = textObjs.find((o) => o.mark === b.mark && hits(o)) || textObjs.find(hits);
      b.family = mapFamily(hit?.baseFont || '');
      // The PDF's own font when it is not installed: the bar says so, and that the most similar font is used.
      b.fontOrig = missingFont(hit?.baseFont || '');
      // A weight of its own (Calibri Light, Segoe UI Semibold, Montserrat Medium) is its family, not bold.
      const st = fontStyle(hit?.baseFont || ''); b.bold = st.bold; b.italic = st.italic;
      b.color = hit?.color || [0, 0, 0];
      cellStyles(b, textObjs);
      // Drawing order in the page content: drawn later means on top.
      const own = textObjs.filter((o) => (b.mark ? o.mark === b.mark : !o.mark) && hits(o));
      b.order = Math.max(-1, ...(own.length ? own : textObjs.filter(hits)).map((o) => parsed.indexOf(o)));
      // Recognized text (invisible text layer over a scan): only the pixels below are visible.
      const centerIn = (o) => { const cx = (o.bbox[0] + o.bbox[2]) / 2; const cy = (o.bbox[1] + o.bbox[3]) / 2; return cx >= b.rect[0] && cx <= b.rect[2] && cy >= b.rect[1] && cy <= b.rect[3]; };
      const words = b.mark ? [] : textObjs.filter((o) => !o.mark && centerIn(o));
      if (words.length && words.every((o) => o.invisible)) { b.ocr = true; b.words = words.map((o) => o.bbox); }
    }
    // Right-aligned cells (number columns of a table): several recognized lines nearby share the right edge,
    // but not the left one. When edited, the right edge then stays in place ("15.00" instead of "5.00").
    const cells = blocks.filter((b) => b.ocr && b.lines.length === 1);
    for (const b of cells) {
      const tol = Math.max(1, b.size * 0.14);
      const near = cells.filter((c) => c !== b && Math.abs(c.baseline - b.baseline) <= b.size * 16 && Math.abs(c.size - b.size) <= b.size * 0.2);
      const right = near.filter((c) => Math.abs(c.rect[2] - b.rect[2]) <= tol).length;
      const left = near.filter((c) => Math.abs(c.rect[0] - b.rect[0]) <= tol).length;
      if (right >= 2 && right > left) b.align = 'right';
    }
    // Images: pieces of a scan and full-page scans are locked (no frame, no accidental moving).
    const vb = this.viewer.viewport(i).viewBox;
    const pageArea = Math.abs((vb[2] - vb[0]) * (vb[3] - vb[1]));
    const allImages = parsed.filter((o) => o.kind === 'image');
    const images = parsed.map((o, k) => {
      if (o.kind !== 'image') return null;
      const role = imageRole(o, allImages, pageArea);
      return { kind: 'image', rect: o.bbox, order: k, role, locked: role !== 'object' };
    }).filter(Boolean);
    // When objects overlap, a click grabs the topmost one, i.e. the one drawn last.
    // That is why the frames follow the drawing order (a later frame is on top in the window).
    const out = [...images, ...blocks].map((o, k) => ({ o, k })).sort((a, b) => (a.o.order - b.o.order) || (a.k - b.k)).map((x) => x.o);
    // Only remember it if the document has not been switched or changed in the meantime.
    if (this.cacheFor === stamp) this.cache.set(i, out);
    return out;
  }

  layer(i) {
    const n = this.viewer.node(i);
    let layer = [...n.el.children].find((c) => c.classList.contains('edit'));
    if (!layer) {
      layer = h('div', { class: 'edit' });
      // Click next to a paragraph: clear the selection. Also prevents the browser from selecting page text.
      layer.addEventListener('pointerdown', (e) => { if (e.target !== layer || e.button !== 0) return; e.preventDefault(); this.commitInput(); if (this.selected) this.select(null); });
      n.el.append(layer);
    }
    return layer;
  }

  async renderPage(i) {
    if (!this.on) return;
    const n = this.viewer.node(i);
    if (!n?.layers) return;
    const list = await this.objects(i);
    if (!this.on || !n.layers) return;
    // After moving, the object stays selected.
    const want = this.pendingSelect?.i === i ? this.pendingSelect : null;
    if (want) {
      this.pendingSelect = null;
      const hit = list.find((o) => o.kind === want.kind && o.rect.every((v, k) => Math.abs(v - want.rect[k]) < 2));
      if (hit) this.selected = { o: hit, i };
    }
    // As long as the old page is still drawn after a change, the preview of the dragged object stays
    // in place (at the new position, the old position covered). Otherwise it would briefly be visible at the old spot again.
    const layer = this.layer(i);
    let keep = [];
    if (this.hold && this.hold.i === i) {
      if (n.canvas === this.hold.canvas) keep = [...layer.children].filter((c) => c.classList.contains('dragging') || c.classList.contains('eb-mask'));
      else this.hold = null;
    }
    for (const c of keep) c.style.pointerEvents = 'none';
    layer.replaceChildren(...list.filter((o) => !o.locked).map((o) => this.blockEl(o, i)), ...keep);
    if (want) this.renderBar();
  }

  blockEl(o, i) {
    const css = this.viewer.rectToCss(i, o.rect);
    const el = h('div', { class: `eb ${o.kind === 'image' ? 'img' : ''} ${this.selected?.o === o ? 'sel' : ''}`, style: { left: `${css.left}px`, top: `${css.top}px`, width: `${css.width}px`, height: `${css.height}px` } });
    el._o = o;
    el.addEventListener('pointerdown', (e) => this.down(e, o, i, el));
    el.addEventListener('dblclick', (e) => { e.stopPropagation(); e.preventDefault(); if (o.kind === 'text') this.startText(o, i, { x: e.clientX, y: e.clientY }); });
    return el;
  }

  /** Only toggles the selection. The frames remain so that a double-click gets through. */
  select(o, i) {
    this.selected = o ? { o, i } : null;
    for (const n of this.viewer.nodes) {
      const layer = [...n.el.children].find((c) => c.classList.contains('edit'));
      if (layer) for (const c of layer.children) c.classList?.toggle('sel', !!o && c._o === o);
    }
    this.renderBar();
  }
  renderPageSync(i) { if (this.cache.has(i)) { const layer = [...this.viewer.node(i).el.children].find((c) => c.classList.contains('edit')); if (layer) layer.replaceChildren(...this.cache.get(i).filter((o) => !o.locked).map((o) => this.blockEl(o, i))); } }

  /**
   * Preview while dragging: only the dragged object moves, and at the old position
   * whatever lies below stays visible. For this, the page is drawn once without the object; the
   * preview only contains the pixels that differ as a result. This way overlapping
   * images or texts no longer move along.
   */
  preview(i, box, el, o, isDragging) {
    const n = this.viewer.node(i);
    if (!n.canvas) return;
    // Two pixels of margin so the anti-aliased edges of the object are captured too.
    const css = { left: box.left - 2, top: box.top - 2, width: box.width + 4, height: box.height + 4 };
    const ratio = n.canvas.width / n.el.clientWidth;
    const W = Math.max(1, Math.round(css.width * ratio)); const H = Math.max(1, Math.round(css.height * ratio));
    const sx = Math.round(css.left * ratio); const sy = Math.round(css.top * ratio);
    const original = document.createElement('canvas'); original.width = W; original.height = H;
    original.getContext('2d').drawImage(n.canvas, sx, sy, W, H, 0, 0, W, H);
    const bytes = this.doc.bytes; const viewRot = this.viewer.viewRot; const scale = this.viewer.scale * ratio;
    (async () => {
      const d = await loadForEdit(bytes);
      const page = d.getPage(i);
      if (o.kind === 'image') removeImageInPage(page, (it) => it.bbox.every((v, k) => Math.abs(v - o.rect[k]) < 1.5));
      else {
        // Recognized text: remove the letters in the image below so the preview drags them along.
        if (o.ocr) await this.eraseScanText(d, i, o);
        removeTextInPage(page, [o.rect], { mark: o.mark || null });
      }
      const one = await PDFDocument.create();
      const [copy] = await one.copyPages(d, [i]);
      one.addPage(copy);
      const pdf = await pdfjs.getDocument({ data: await one.save(), ...RENDER_OPTS }).promise;
      try {
        const p = await pdf.getPage(1);
        const vp = p.getViewport({ scale, rotation: (p.rotate + viewRot) % 360 });
        const full = document.createElement('canvas'); full.width = Math.ceil(vp.width); full.height = Math.ceil(vp.height);
        // Like the page in the viewer: check boxes draw into canvases of their own (thrown away here), not onto the page.
        await p.render({ canvas: full, canvasContext: full.getContext('2d', { alpha: false }), viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS, annotationCanvasMap: new Map() }).promise;
        if (!isDragging()) return;
        const under = document.createElement('canvas'); under.width = W; under.height = H;
        under.getContext('2d').drawImage(full, sx, sy, W, H, 0, 0, W, H);
        // Only differing pixels belong to the dragged object.
        const a = original.getContext('2d').getImageData(0, 0, W, H); const b = under.getContext('2d').getImageData(0, 0, W, H);
        for (let k = 0; k < a.data.length; k += 4) {
          const diff = Math.abs(a.data[k] - b.data[k]) + Math.abs(a.data[k + 1] - b.data[k + 1]) + Math.abs(a.data[k + 2] - b.data[k + 2]);
          if (diff < 24) a.data[k + 3] = 0;
        }
        original.getContext('2d').putImageData(a, 0, 0);
        original.className = 'eb-snap';
        Object.assign(original.style, { inset: 'auto', left: '-2px', top: '-2px', width: `${css.width}px`, height: `${css.height}px` });
        el.append(original);
        under.className = 'eb-mask';
        Object.assign(under.style, { left: `${css.left}px`, top: `${css.top}px`, width: `${css.width}px`, height: `${css.height}px` });
        el.before(under);
        el.classList.add('has-preview');
      } finally { pdf.loadingTask.destroy(); }
    })().catch((e) => console.warn('Preview', e));
  }

  /**
   * Image that a recognized paragraph belongs to, if the image is an object on the page (e.g. a pasted
   * screenshot) and not the whole page (scan). Then a click on the text grabs the image.
   */
  hostImage(o, i) {
    if (o.kind !== 'text' || !o.ocr) return null;
    const list = this.cache.get(i) || [];
    const cx = (o.rect[0] + o.rect[2]) / 2; const cy = (o.rect[1] + o.rect[3]) / 2;
    const imgs = list.filter((x) => x.kind === 'image' && x.order < o.order && cx >= x.rect[0] && cx <= x.rect[2] && cy >= x.rect[1] && cy <= x.rect[3]);
    const host = imgs[imgs.length - 1];
    return host && host.role === 'object' ? host : null;
  }

  down(e, o, i, el) {
    if (e.button !== 0) return;
    e.preventDefault();
    this.commitInput();
    // Recognized text in a pasted image: dragging moves the whole image including the text.
    const host = this.hostImage(o, i);
    let live = el;
    if (host) {
      o = host;
      live = [...el.parentElement.children].find((c) => c._o === host) || el;
    }
    if (this.selected?.o !== o) this.select(o, i);
    const start = this.viewer.toPdf(i, e.clientX, e.clientY);
    let q = start; let moved = false;
    const base = this.viewer.rectToCss(i, o.rect);
    const x0 = e.clientX; const y0 = e.clientY;
    const corner = !host && o.kind === 'image' && e.offsetX > el.clientWidth - 14 && e.offsetY > el.clientHeight - 14;
    // Hide the frames of the text that moves with the image while dragging.
    const riders = o.kind === 'image' ? [...live.parentElement.children].filter((c) => c._o?.kind === 'text' && this.hostImage(c._o, i) === o) : [];
    startDrag(e, (m) => {
      q = this.viewer.toPdf(i, m.clientX, m.clientY);
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 3) return;
      if (!moved) {
        moved = true;
        if (!corner) this.preview(i, base, live, o, () => live.isConnected && live.classList.contains('dragging'));
        live.classList.add('dragging');
        for (const c of riders) c.style.visibility = 'hidden';
      }
      if (corner) { live.style.width = `${Math.max(10, base.width + m.clientX - x0)}px`; live.style.height = `${Math.max(10, base.height + m.clientY - y0)}px`; }
      else { live.style.left = `${base.left + m.clientX - x0}px`; live.style.top = `${base.top + m.clientY - y0}px`; }
    }, async () => {
      if (!moved) return;
      const dx = q[0] - start[0]; const dy = q[1] - start[1];
      const r = o.rect;
      let next = [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy];
      if (corner) next = [r[0], Math.min(r[1] + dy, r[3] - 5), Math.max(r[2] + dx, r[0] + 5), r[3]];
      try { if (o.kind === 'image') await this.apply((b) => moveImage(b, i, o.rect, next), i, { kind: 'image', rect: next }); else await this.replaceText(o, i, o.text, next, {}); }
      catch (err) { errToast(err); this.cache.delete(i); this.renderPage(i); }
    // Input stays with the clicked element so a double-click on the text gets through.
    }, el);
  }

  /** Add text: click on the page (or drag out a box) and type directly. */
  startNewText(i, p0, rect) {
    this.commitInput();
    const s = this.newStyle;
    const top = rect ? rect[3] : p0[1];
    const left = rect ? rect[0] : p0[0];
    const baseline = top - s.size * 0.92;
    const o = { kind: 'text', isNew: true, text: '', family: s.family, size: s.size, color: s.color.slice(), bold: s.bold, italic: s.italic, lineHeight: s.size * 1.2, baseline, rect: [left, baseline - s.size * 0.24, rect ? rect[2] : left + 4, top], fixedWidth: !!rect && rect[2] - rect[0] > 20 };
    this.selected = { o, i };
    this.startText(o, i);
  }

  fontCss(o) { return `${o.italic ? 'italic ' : ''}${o.bold ? '700 ' : ''}${o.size * this.viewer.scale}px ${cssFamily(o.family)}`; }

  /** A block with columns or mixed fonts is edited part by part (see RichInput), so it looks like the result. */
  richFor(o) { return o.kind === 'text' && o.complex && !o.ocr && !o.isNew && !o.bg && o.align !== 'right' && o.lines?.length > 0; }

  /** at: { x, y } where the block was double-clicked (the caret goes there). */
  startText(o, i, at = null) {
    this.commitInput();
    this.selected = { o, i };
    if (this.richFor(o)) { this.startRich(o, i, at); return; }
    const n = this.viewer.node(i);
    // Recognized text: take the text and background colors from the scan.
    if (o.ocr && !o.sampled) { const c = this.sampleOcr(i, o); if (c?.text) o.color = c.text; o.ocrBg = c?.bg || null; o.sampled = true; }
    const css = this.viewer.rectToCss(i, o.rect);
    const scale = this.viewer.scale;
    // The input field lies exactly over the paragraph: same font, same lines, same baseline.
    const sizePx = o.size * scale; const lineH = o.lineHeight * scale; const font = this.fontCss(o);
    const baselineCss = this.viewer.viewport(i).convertToViewportPoint(o.rect[0], o.baseline)[1];
    const topFor = () => {
      const m = Object.assign(document.createElement('canvas').getContext('2d'), { font: this.fontCss(o) }).measureText('Hg');
      const asc = m.fontBoundingBoxAscent || sizePx * 0.9; const desc = m.fontBoundingBoxDescent || sizePx * 0.25;
      return baselineCss - ((lineH - (asc + desc)) / 2 + asc);
    };
    let top = topFor();
    const lines = Math.max(1, o.text.split('\n').length);
    // Tracking as in the result (recognized text is set as wide as the font in the image).
    const hs = () => o.hscale || 1;
    const baseW = (o.fixedWidth ? css.width : Math.max(css.width + 2, o.isNew ? 24 : 0)) / hs(); const baseH = lines * lineH;
    const PAD = 6;
    const ta = h('textarea', { class: 'eb-input', spellcheck: 'true', wrap: o.fixedWidth ? 'soft' : 'off', style: { left: `${PAD}px`, top: `${PAD}px`, width: `${baseW}px`, height: `${baseH}px`, font, lineHeight: `${lineH}px`, color: cssColor(o.color), whiteSpace: o.fixedWidth ? 'pre-wrap' : 'pre', transformOrigin: '0 0', transform: `scaleX(${hs()})`, ...(o.ocrBg ? { background: cssColor(o.ocrBg) } : {}), ...this.effectCss(o) } });
    ta.value = o.text;
    // The dashed frame is used for moving, even while typing.
    const frame = h('div', { class: 'eb-frame', title: 'Drag the frame to move', style: { left: `${css.left - PAD}px`, top: `${top - PAD}px` } }, ta);
    // Right-aligned text (number column): the right edge stays in place, the field grows to the left.
    const anchorRight = o.align === 'right' && !o.fixedWidth;
    if (anchorRight) ta.style.textAlign = 'right';
    const fit = () => {
      ta.style.transform = `scaleX(${hs()})`;
      ta.style.width = `${baseW}px`; ta.style.height = `${baseH}px`;
      if (!o.fixedWidth) ta.style.width = `${Math.max(baseW, ta.scrollWidth + 2)}px`;
      ta.style.height = `${Math.max(baseH, ta.scrollHeight)}px`;
      frame.style.width = `${ta.offsetWidth * hs() + 2 * PAD}px`; frame.style.height = `${ta.offsetHeight + 2 * PAD}px`;
      if (anchorRight) frame.style.left = `${css.left + css.width + PAD - parseFloat(frame.style.width) + input.shiftX}px`;
      if (this.input === input) this.checkFit();
    };
    const input = { ta, frame, o, i, move: [0, 0], fit, shiftX: 0 };
    ta.addEventListener('input', fit);
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { if (o.isNew && !ta.value.trim()) this.cancelInput(); else ta.blur(); }
    });
    ta.addEventListener('blur', () => setTimeout(() => {
      if (this.input !== input || input.dragging) return;
      if (document.activeElement?.closest?.('#propbar')) return;
      this.commitInput();
    }, 120));
    frame.addEventListener('pointerdown', (e) => {
      if (e.target !== frame || e.button !== 0) return;
      input.dragging = true;
      const s0 = this.viewer.toPdf(i, e.clientX, e.clientY);
      const l0 = parseFloat(frame.style.left); const t0 = parseFloat(frame.style.top); const x0 = e.clientX; const y0 = e.clientY;
      startDrag(e, (mv) => { frame.style.left = `${l0 + mv.clientX - x0}px`; frame.style.top = `${t0 + mv.clientY - y0}px`; }, (up) => {
        const s1 = this.viewer.toPdf(i, up.clientX, up.clientY);
        input.move = [input.move[0] + s1[0] - s0[0], input.move[1] + s1[1] - s0[1]];
        input.shiftX += up.clientX - x0;
        input.dragging = false;
        ta.focus();
      }, n.el);
    });
    n.el.append(frame);
    this.input = input;
    fit(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    this.renderBar();
    // As soon as the font is loaded: realign the baseline with the real font metrics.
    cssFamilyReady(o.family).then(() => {
      if (this.input !== input) return;
      const t = topFor();
      frame.style.top = `${parseFloat(frame.style.top) + t - top}px`; top = t;
      fit();
    });
  }

  /**
   * Input field for a block with columns or mixed fonts: each part in its own font, size, weight and color at its
   * place, the way it is set when finishing (see RichInput and setRows).
   */
  startRich(o, i, at) {
    const n = this.viewer.node(i);
    const css = this.viewer.rectToCss(i, o.rect);
    const lh = o.lineHeight || o.size * 1.2;
    const PAD = 6;
    const frame = h('div', { class: 'eb-frame', title: 'Drag the frame to move' });
    const input = { frame, o, i, move: [0, 0], shiftX: 0, shiftY: 0 };
    const rich = new RichInput({
      rows: cellLayout(o.lines, o.text.split('\n'), lh),
      layoutText: (t) => cellLayout(o.lines, t.split('\n'), lh),
      x0: o.rect[0], top: o.rect[3], scale: this.viewer.scale, lineHeight: lh,
      fallback: { family: o.family, bold: o.bold, italic: o.italic, color: o.color, size: o.size },
      fontCss: (st) => `${st.italic ? 'italic ' : ''}${st.bold ? '700' : '400'} ${st.size * this.viewer.scale}px ${cssFamily(st.family)}`,
      minWidth: css.width + 2, minHeight: css.height,
      onLayout: ({ width, height, top }) => {
        Object.assign(frame.style, { left: `${css.left - PAD + input.shiftX}px`, top: `${css.top + top - PAD + input.shiftY}px`, width: `${width + 2 * PAD}px`, height: `${height + 2 * PAD}px` });
      },
      onStyle: () => { if (this.input === input) this.renderBar(); },
      onFormat: (k) => { if (this.input === input) this.restyle({ [k]: !rich.styleAt()[k] }); },
    });
    input.rich = rich; input.ta = rich.host;
    const host = rich.host;
    Object.assign(host.style, { left: `${PAD}px`, top: `${PAD}px` });
    frame.append(host);
    host.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); host.blur(); } });
    host.addEventListener('blur', () => setTimeout(() => {
      if (this.input !== input || input.dragging) return;
      const a = document.activeElement;
      if (a?.closest?.('#propbar') || frame.contains(a)) return;
      this.commitInput();
    }, 120));
    frame.addEventListener('pointerdown', (e) => {
      if (e.target !== frame || e.button !== 0) return;
      input.dragging = true;
      const s0 = this.viewer.toPdf(i, e.clientX, e.clientY);
      const l0 = parseFloat(frame.style.left); const t0 = parseFloat(frame.style.top); const x0 = e.clientX; const y0 = e.clientY;
      startDrag(e, (mv) => { frame.style.left = `${l0 + mv.clientX - x0}px`; frame.style.top = `${t0 + mv.clientY - y0}px`; }, (up) => {
        const s1 = this.viewer.toPdf(i, up.clientX, up.clientY);
        input.move = [input.move[0] + s1[0] - s0[0], input.move[1] + s1[1] - s0[1]];
        input.shiftX += up.clientX - x0; input.shiftY += up.clientY - y0;
        input.dragging = false;
        rich.focus();
      }, n.el);
    });
    n.el.append(frame);
    this.input = input;
    rich.layout();
    host.focus({ preventScroll: true });
    if (!at || !rich.placeAt(at.x, at.y)) rich.caretToEnd();
    this.renderBar();
    // As soon as the fonts are loaded: place the parts again with the real widths and heights.
    const families = [...new Set(rich.rows.flatMap((r) => r.cells.map((c) => (c.style || o).family)))];
    Promise.all(families.map((f) => cssFamilyReady(f))).then(() => { if (this.input === input) rich.layout(); });
  }
  cancelInput() {
    const c = this.input;
    if (!c) return;
    this.input = null; c.frame.remove(); c.rich?.dispose();
    if (c.o.isNew) this.selected = null;
    this.renderBar();
  }
  commitInput() {
    const c = this.input;
    if (!c) return;
    this.input = null;
    if (c.rich) { this.commitRich(c); return; }
    // Empty lines and trailing spaces (e.g. Enter to finish) are not set as text.
    const text = c.ta.value.replace(/\r/g, '').replace(/\s+$/, '');
    c.frame.remove();
    const [dx, dy] = c.move;
    const moved = Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2;
    const o = c.o;
    if (o.isNew) {
      this.selected = null;
      if (!text.trim()) { this.renderBar(); return; }
      const rect = [o.rect[0] + dx, o.rect[1] + dy, o.rect[2] + dx, o.rect[3] + dy];
      this.apply(async (bytes) => { const d = await loadForEdit(bytes); await this.drawInto(d, c.i, text, rect, o, o); return saveDoc(d); }, c.i).catch(errToast);
      return;
    }
    if (text === o.text && !c.styled && !moved) { this.renderBar(); return; }
    const rect = moved ? [o.rect[0] + dx, o.rect[1] + dy, o.rect[2] + dx, o.rect[3] + dy] : null;
    this.replaceText(o, c.i, text, rect, c.styled || {}).catch(errToast);
  }

  /** Finishes the input field of a block with columns or mixed fonts: sets it again exactly as shown. */
  commitRich(c) {
    c.rich.dispose();
    c.frame.remove();
    const o = c.o;
    const [dx, dy] = c.move;
    const moved = Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2;
    const rect = moved ? [o.rect[0] + dx, o.rect[1] + dy, o.rect[2] + dx, o.rect[3] + dy] : null;
    if (!c.rich.changed()) {
      if (moved) this.replaceText(o, c.i, o.text, rect, {}).catch(errToast); else this.renderBar();
      return;
    }
    const rows = c.rich.getRows();
    const text = c.rich.text().replace(/\s+$/, '');
    this.apply(async (bytes) => {
      const d = await loadForEdit(bytes);
      if (await this.setRows(d, c.i, o, rows, rect, null)) return saveDoc(d);
      // A line would run over the page edge: the block is set as a whole, wrapped at the edge.
      return saveDoc(await this.setBlockText(d, c.i, { ...o, complex: false }, text, rect, {}));
    }, c.i).catch(errToast);
  }

  /**
   * Changes the page and rebuilds the frames right away. The page itself is only redrawn shortly afterwards;
   * until then the preview of a dragged object stays in place (see renderPage), so it does not briefly jump
   * back to the old position. select: { kind, rect } selects the object again afterwards.
   */
  async apply(fn, i, select = null) {
    this.selected = null;
    this.pendingSelect = select ? { i, ...select } : null;
    const before = this.viewer.node(i)?.canvas || null;
    let ok = false;
    this.notes = new Set();
    try { ok = await this.doc.mutate(fn, { pages: [i], skipCheck: true }); }
    catch (e) { this.pendingSelect = null; this.hold = null; this.cache.delete(i); this.renderPage(i); throw e; }
    this.showNotes(ok);
    this.cache.delete(i);
    if (!ok) this.pendingSelect = null;
    this.hold = ok && before ? { i, canvas: before } : null;
    await this.renderPage(i);
    this.renderBar();
  }

  /** Really remove the old text and set the new text. */
  async replaceText(o, i, text, rect, style) {
    await this.apply(async (bytes) => saveDoc(await this.setBlockText(await loadForEdit(bytes), i, o, text, rect, style)), i);
  }

  /**
   * Sets the text of a block again in the loaded document d and returns the document (a reloaded one after covering
   * text in an embedded object). Core of "Edit text" and of "Replace".
   */
  async setBlockText(d, i, o, text, rect, style, info = null) {
    // Text of the page itself or of the editor (not recognized text, no background or alignment of its own), without a
    // new format: when only moved, it stays exactly as it is (same font, size and glyphs); a block with columns or mixed
    // fonts keeps the font, size and place of each cell when its text changes.
    const plain = Object.keys(style).every((k) => k === 'mark' || style[k] === undefined);
    // (Text with a shadow or an outline is always set again: copying its text alone would lose them.)
    if (plain && !o.ocr && !o.isNew && !o.bg && o.align !== 'right' && o.lines && !o.shadow && !o.outline) {
      if (rect && text === o.text) { if (this.moveExact(d, i, o, rect, style.mark)) return d; }
      else if (o.complex && await this.setCells(d, i, o, text, rect, style.mark)) return d;
    }
    const s = { family: o.family, bold: o.bold, italic: o.italic, color: o.color, size: o.size, align: o.align, hscale: o.hscale || 1, shadow: o.shadow || null, outline: o.outline || null, ...style };
    // Where the block may grow without covering anything (only in place, not when moved).
    const obstacles = rect ? null : await this.obstacles(i, o);
    if (obstacles) {
      const free = freeArea(o.rect, obstacles, this.pageBounds(d, i));
      s.maxRight = free[2]; s.minLeft = free[0];
    }
    // Recognized paragraph with unchanged text (only moved or formatted): lines stay as in the image.
    const keepLines = o.ocr && o.origText && text === o.text;
    const body = keepLines ? o.origText : text;
    const box = keepLines ? { ...o, fixedWidth: false } : o;
    const page = d.getPage(i);
    // Recognized text from a scan: really remove the old letters from the image, new text in their color.
    if (o.ocr) {
      const r = await this.eraseScanText(d, i, o);
      if (r.warn) this.note('background');
      // With an outline, the color of the letters is the one inside it (not a mix of both).
      const color = r.effects?.text || r.color;
      if (!style.color && color) s.color = color;
      // Shadow and outline as in the image (unless switched off in the bar).
      if (r.effects?.shadow && !('shadow' in style)) s.shadow = { ...r.effects.shadow, on: true };
      if (r.effects?.outline && !('outline' in style)) s.outline = { ...r.effects.outline, on: true };
      // Remember the image background: text that runs beyond the image (new lines at the bottom, longer line)
      // gets the same background there. Otherwise, e.g., light text from a dark-mode screenshot would be
      // invisible on the white paper.
      const bg = o.ocrBg || r.bg || this.sampleOcr(i, o)?.bg;
      if (bg && !s.bg) s.bg = bg;
    } else if (o.bg && !s.bg) s.bg = o.bg;
    // A new size scales the shadow and the outline with it.
    const grow = o.size > 0 && s.size > 0 ? s.size / o.size : 1;
    if (grow !== 1 && s.shadow) s.shadow = { ...s.shadow, dx: s.shadow.dx * grow, dy: s.shadow.dy * grow };
    if (grow !== 1 && s.outline) s.outline = { ...s.outline, width: s.outline.width * grow };
    // Only remove the text of this block, not other text lying below or above it.
    const removed = removeTextInPage(page, [o.rect], { mark: o.mark || null });
    if (!removed) {
      // Text lies in an embedded object: cover instead of remove.
      const b2 = await saveDoc(d);
      const covered = await fillRects(b2, i, [o.rect]);
      const d2 = await loadForEdit(covered);
      await this.drawInto(d2, i, body, rect || o.rect, s, box);
      if (info) info.covered = true;
      return d2;
    }
    // More lines than before in a pasted image: make room there, the rest moves down.
    const room = o.ocr && !keepLines && !rect ? await this.makeRoom(d, i, o, body, s, box) : 0;
    const drawn = await this.drawInto(d, i, body, rect || o.rect, s, box);
    // Does the text now cover something it did not cover before? (Not where room was made: there everything moved down.)
    if (obstacles && drawn && !room) {
      const inner = [drawn[0] + s.size * 0.25, drawn[1] + s.size * 0.25, drawn[2] - s.size * 0.25, drawn[3] - s.size * 0.25];
      // Lines of neighboring paragraphs touch with their ascenders and descenders: only a clear overlap counts.
      const hit = covered(inner, obstacles, s.size * 0.2).filter((ob) => !covered(o.rect, [ob]).length);
      if (hit.length) this.note('covers');
    }
    return d;
  }

  /** Marker for a block that the editor writes: its own one, the one given, or a new one. */
  markOps(d, id) {
    return [PDFOperator.of('BDC', [PDFName.of(EDIT_TAG), d.context.obj({ Id: PDFString.of(id) })]), PDFOperator.of('EMC')];
  }

  /**
   * Moves a block exactly: its text operators are drawn again at the new place with the same font, size, glyphs and
   * colors, as one editor block. Returns false if the text is not in the page content (e.g. in an embedded object).
   */
  moveExact(d, i, o, rect, mark) {
    const page = d.getPage(i);
    // pdf-lib wraps the page content in q/Q before it appends anything: do that first, so the state at the end is known.
    page.node.normalize();
    const r = interpret(page);
    const items = blockTextItems(r, o.rect, o.mark || null);
    if (!items.length || items.some((it) => !it.state?.font)) return false;
    const [open, close] = this.markOps(d, mark || o.mark || newMark());
    removeTextItems(page, r, items, o.mark || null);
    page.pushOperators(open, ...textCopyOperators(d.context, items, rect[0] - o.rect[0], rect[1] - o.rect[1], r.endCtm), close);
    return true;
  }

  /**
   * Sets the text of a complex block (columns, mixed fonts or sizes) again cell by cell: each line on its baseline,
   * each cell at its place in its own font, size and color (see cellLayout). A cell that grows pushes the following
   * cells of its line to the right. Returns false (the block is then set as a whole) if a line would run over
   * the right page edge or the text is not in the page content.
   */
  async setCells(d, i, o, text, rect, mark) {
    return this.setRows(d, i, o, cellLayout(o.lines, text.split('\n'), o.lineHeight || o.size * 1.2), rect, mark);
  }

  /**
   * Sets the rows of a block (see cellLayout and RichInput): each row on its baseline, each part in its own font, size
   * and color; a part with a place x starts a column there (pushed to the right, with a quarter of the font size in
   * between, when the text before it reaches it), the others follow the part before them. A part that stays as it was
   * is copied exactly (same font, glyphs and spacing, e.g. bullets of a symbol font), only moved where its row or
   * column moved. rect: new place of the block (moved), or null. Returns false if a row would run over the right page
   * edge or the text is not in the page content.
   */
  async setRows(d, i, o, rows, rect, mark) {
    const page = d.getPage(i);
    page.node.normalize();
    const r = interpret(page);
    const items = blockTextItems(r, o.rect, o.mark || null);
    if (!items.length) return false;
    const dx = rect ? rect[0] - o.rect[0] : 0; const dy = rect ? rect[1] - o.rect[1] : 0;
    const crop = page.getCropBox();
    const right = crop.x + crop.width + 0.5;
    const fallback = { family: o.family, bold: o.bold, italic: o.italic, color: o.color, size: o.size };
    // Which text operators of the page draw which part of the old lines (by area): runOps per part, opRuns per operator.
    const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
    const runOps = new Map(); const opRuns = new Map();
    (o.lines || []).forEach((l, li) => lineRuns(l).forEach((run) => {
      if (run.p0 === undefined) return;
      const key = `${li}:${run.p0}`; const ops = new Set();
      for (let p = run.p0; p <= run.p1; p++) {
        const q = l.parts[p];
        const box = [q.x0, l.y - q.size * 0.2, Math.max(q.x1, q.x0 + 0.1), l.y + q.size * 0.8];
        for (const it of items) { const v = overlap(box, it.bbox); if (v > 0 && v >= 0.25 * Math.min(area(box), area(it.bbox))) ops.add(it); }
      }
      runOps.set(key, ops);
      for (const it of ops) { if (!opRuns.has(it)) opRuns.set(it, new Set()); opRuns.get(it).add(key); }
    }));
    const draw = []; const kept = [];
    const setAgain = async (st, t, x, y) => {
      const { font, fakeBold, fakeItalic } = await getStyledFont(d, st.family, st, t, readFont);
      if (t.trim()) draw.push({ t, x, y, font, fakeBold, fakeItalic, st });
      return font.widthOfTextAtSize(sanitizeFor(font, t), st.size);
    };
    for (const given of rows) {
      const row = normalizeRow({ ...given, x0: given.x0 ?? given.cells.find((c) => c.x != null)?.x ?? o.rect[0], cells: given.cells.map((c) => ({ ...c })) });
      let end = null; let gap = 0; let prev = null;
      for (let k = 0; k < row.cells.length; k++) {
        const c = row.cells[k];
        const st = c.style || fallback;
        // Spaces at the end of a part only count where the next part follows it directly.
        const nextText = row.cells.slice(k + 1).find((n) => n.text);
        const follow = !!nextText && nextText.x == null;
        const t = follow ? c.text : c.text.replace(/\s+$/, '');
        const column = k === 0 || c.x != null || end === null;
        if (!t || (column && !t.trim() && !follow)) continue;
        const s = c.src && o.lines?.[c.src.li] ? c.src : null;
        if (s && runOps.get(`${s.li}:${s.p0}`)?.size && c.text === s.text && sameStyle(c.style, s.style) && (c.x ?? null) === (s.x ?? null)) {
          // As it was: copied, moved like its row and column (a part that follows another copied one keeps its distance).
          const l = o.lines[s.li];
          const ox = s.x ?? l.parts[s.p0].x0; const ox1 = l.parts[s.p1].x1;
          const ddy = row.y + dy - l.y;
          const ddx = column ? Math.max((c.x ?? row.x0) + dx, end === null ? -Infinity : end + gap) - ox
            : prev && Math.abs(prev[1] - ddy) < 1e-6 ? prev[0] : end - ox;
          if (ox1 + ddx > right) return false;
          kept.push({ key: `${s.li}:${s.p0}`, d: [ddx, ddy], st, t, x: ox + ddx, y: row.y + dy });
          end = ox1 + ddx; gap = st.size * 0.25; prev = [ddx, ddy];
          continue;
        }
        prev = null;
        const x = column ? Math.max((c.x ?? row.x0) + dx, end === null ? -Infinity : end + gap) : end;
        const w = await setAgain(st, t, x, row.y + dy);
        if (x + w > right) return false;
        end = x + w; gap = st.size * 0.25;
      }
    }
    // An operator is copied if all parts it draws stay as they were and move the same way; otherwise these parts are
    // set again at their new place.
    const count = new Map(); for (const k of kept) count.set(k.key, (count.get(k.key) || 0) + 1);
    const byKey = new Map(kept.map((k) => [k.key, k]));
    const near = (a, b) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
    const groups = [];
    for (const k of kept) {
      const ok = count.get(k.key) === 1 && [...runOps.get(k.key)].every((it) => [...opRuns.get(it)].every((key) => count.get(key) === 1 && near(byKey.get(key).d, k.d)));
      if (!ok) { await setAgain(k.st, k.t, k.x, k.y); continue; }
      let g = groups.find((x) => near(x.d, k.d));
      if (!g) { g = { d: k.d, ops: new Set() }; groups.push(g); }
      for (const it of runOps.get(k.key)) g.ops.add(it);
    }
    const [open, close] = this.markOps(d, mark || o.mark || newMark());
    removeTextItems(page, r, items, o.mark || null);
    page.pushOperators(open);
    for (const g of groups) page.pushOperators(...textCopyOperators(d.context, [...g.ops].sort((a, b) => a.op.start - b.op.start), g.d[0], g.d[1], r.endCtm));
    for (const c of draw) drawTextBlock(page, c.font, c.t, [c.x, c.y - c.st.size, c.x + 1e5, c.y + c.st.size], { size: c.st.size, color: c.st.color, lineHeight: c.st.size * 1.2, fakeBold: c.fakeBold, fakeItalic: c.fakeItalic });
    page.pushOperators(close);
    return true;
  }

  /**
   * Find and replace: changes the text of several blocks in one step (one step for "Undo").
   * edits: [{ i, o, hits: [{ a, b }], with, mark? }] (page, text block from objects(), ranges in the block's text,
   * replacement text, marker for the new block). Returns false if the document may not be changed.
   * If old text could only be covered instead of removed, the entry carries covered: true afterwards.
   * opts.skipCheck: the confirmation for protected or signed documents has already been asked.
   */
  async replaceMany(edits, opts = {}) {
    if (!edits.length) return false;
    this.commitInput();
    await this.app.fontsReady;
    // Per page from bottom to top: if room is made in a pasted image, only what lies below it moves.
    const order = [...edits].sort((p, q) => p.i - q.i || p.o.rect[1] - q.o.rect[1]);
    const pages = [...new Set(order.map((e) => e.i))];
    // Measure widths in a separate document (see makeRoom).
    const ruler = await PDFDocument.create();
    for (const e of order) {
      const o = e.o;
      const flow = !o.fixedWidth && o.lines.length > 1 ? joinOcrLines(o.lines, o.size) : null;
      const { font } = await getStyledFont(ruler, o.family, o, blockLines(o).text + e.with, readFont);
      const hs = o.hscale || 1;
      e.text = replacedText(o, e.hits, e.with, flow && { soft: flow.seps.map((x) => x !== '\n'), width: flow.width }, (t) => font.widthOfTextAtSize(sanitizeFor(font, t), o.size) * hs).replace(/\s+$/, '');
    }
    this.selected = null;
    this.notes = new Set();
    const ok = await this.doc.mutate(async (bytes) => {
      let d = await loadForEdit(bytes);
      for (const e of order) d = await this.setBlockText(d, e.i, e.o, e.text, null, e.mark ? { mark: e.mark } : {}, e);
      // Remove old versions of the page content (with the replaced text) and outdated font subsets from the file.
      await d.flush();
      gcObjects(d);
      return saveDoc(d);
    }, { pages, skipCheck: !!opts.skipCheck });
    this.showNotes(ok);
    this.cache.clear();
    if (ok && this.on) for (const i of pages) this.renderPage(i);
    this.renderBar();
    return ok;
  }

  /**
   * If changed text of a recognized paragraph needs more height than the paragraph in the image, the image is
   * extended below the paragraph by the missing height: following items move down instead of being covered.
   * Only for images that are an object on the page (pasted screenshot), not for full scanned pages.
   */
  async makeRoom(d, i, o, text, s, box) {
    if (!text.trim()) return 0;
    const page = d.getPage(i);
    const crop = page.getCropBox();
    const cx = (o.rect[0] + o.rect[2]) / 2; const cy = (o.rect[1] + o.rect[3]) / 2;
    const all = interpret(page).items.filter((it) => it.kind === 'image');
    const imgs = all.filter((it) => cx >= it.bbox[0] && cx <= it.bbox[2] && cy >= it.bbox[1] && cy <= it.bbox[3]);
    const img = imgs[imgs.length - 1];
    if (!img || imageRole(img, all, crop.width * crop.height) !== 'object') return 0;
    // Measure in a separate document: extending the image copies the page, and pdf-lib finalizes all
    // open fonts of d while doing so. A font that has not been written with yet would be unusable afterwards.
    const { font } = await getStyledFont(await PDFDocument.create(), s.family, s, text, readFont);
    const lineHeight = box.lineHeight * (s.size / box.size);
    const tb = textBlockBox(font, text, blockArea(crop, o.rect, s, box), { size: s.size, align: s.align, lineHeight, hscale: s.hscale });
    if (!tb) return 0;
    // New last baseline (calculated back from the area) compared with the last baseline in the image.
    const newLast = tb[1] + s.size * 0.55;
    const oldLast = o.rect[1] + box.size * 0.24;
    const need = oldLast - newLast;
    if (need < s.size * 0.3) return 0;
    const bbox = img.bbox.slice();
    return insertImageRows(d, i, (it) => it.name === img.name && it.bbox.every((v, k) => Math.abs(v - bbox[k]) < 0.5), o.rect[1], need, s.size);
  }
  /** Remembers something the user should know about the change being made (shown afterwards, see showNotes). */
  note(kind) { this.notes?.add(kind); }
  /** Tells the user what to check after a change: covered content, a background that may still show the old text. */
  showNotes(ok) {
    this.lastNotes = ok && this.notes ? [...this.notes] : [];
    const undo = macText('Ctrl+Z');
    if (this.lastNotes.includes('covers')) toast(`The changed text now lies over other content. Undo with ${undo}, or make it smaller or shorter.`, 'warn');
    if (this.lastNotes.includes('background')) toast('The background behind the changed text could not be rebuilt perfectly. Please check the spot.', 'warn');
    this.notes = null;
  }

  /** Usable area of a page for text: the crop box without a margin of 18 pt at the sides. */
  pageBounds(d, i) {
    const c = d.getPage(i).getCropBox();
    return [c.x + 18, c.y, c.x + c.width - 18, c.y + c.height];
  }

  /**
   * What a text block must not cover when it grows: the other text blocks, images that it does not lie on and, if the
   * background around it is calm, everything visible on the page there (pictures and logos in a scan, lines). In page
   * coordinates.
   */
  async obstacles(i, o) {
    const list = await this.objects(i);
    const cx = (o.rect[0] + o.rect[2]) / 2; const cy = (o.rect[1] + o.rect[3]) / 2;
    const out = [];
    for (const x of list) {
      if (x === o || (x.kind === 'text' && o.mark && x.mark === o.mark) || (x.kind === 'text' && x.text === o.text && x.rect.every((v, k) => Math.abs(v - o.rect[k]) < 0.5))) continue;
      if (x.kind === 'image' && cx >= x.rect[0] && cx <= x.rect[2] && cy >= x.rect[1] && cy <= x.rect[3]) continue;
      out.push(x.rect);
    }
    try { out.push(...this.inkNear(i, o, list)); } catch (e) { console.warn('Free space', e); }
    return out;
  }

  /** Visible things around a block on the rendered page (see inkBoxes), as page rectangles. */
  inkNear(i, o, list) {
    const n = this.viewer.node(i);
    if (!n?.canvas || !n.el.clientWidth) return [];
    const ratio = n.canvas.width / n.el.clientWidth;
    const vb = this.viewer.viewport(i).viewBox;
    // A band from a little left of the block to the right edge, from a few lines below it to a line above it.
    const line = Math.min(o.size, (o.rect[3] - o.rect[1]) / Math.max(1, o.lines?.length || 1));
    const band = [Math.max(vb[0], o.rect[0] - line * 2), o.rect[1] - line * 3, vb[2], o.rect[3] + line];
    const css = this.viewer.rectToCss(i, band);
    const x = Math.max(0, Math.floor(css.left * ratio)); const y = Math.max(0, Math.floor(css.top * ratio));
    const w = Math.min(n.canvas.width - x, Math.ceil(css.width * ratio)); const hh = Math.min(n.canvas.height - y, Math.ceil(css.height * ratio));
    if (w < 4 || hh < 4) return [];
    const img = n.canvas.getContext('2d').getImageData(x, y, w, hh);
    const bgc = (o.ocrBg || this.sampleOcr(i, o)?.bg || [1, 1, 1]).map((v) => v * 255);
    // Leave out the block itself and the other text blocks (they count with their own rectangles).
    const px = (r) => { const c = this.viewer.rectToCss(i, r); return [c.left * ratio - x - 2, c.top * ratio - y - 2, (c.left + c.width) * ratio - x + 2, (c.top + c.height) * ratio - y + 2]; };
    const skip = [px(o.rect), ...(o.words || []).map(px), ...list.filter((t) => t.kind === 'text').map((t) => px(t.rect))];
    const cell = Math.max(3, Math.round(o.size * this.viewer.scale * ratio * 0.2));
    const boxes = inkBoxes(img, bgc, cell, skip);
    if (!boxes) return [];
    const vp = this.viewer.viewport(i);
    return boxes.map((b) => {
      const p = vp.convertToPdfPoint((b[0] + x) / ratio, (b[1] + y) / ratio); const q = vp.convertToPdfPoint((b[2] + x) / ratio, (b[3] + y) / ratio);
      return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    });
  }

  /**
   * Removes the letters of a recognized paragraph from the image below. If there is no image below
   * (text stored as graphics), the words are covered with the background color.
   */
  async eraseScanText(d, i, o) {
    // With the shadow and outline of the letters: they go with them, and the new text gets them again.
    const r = await eraseInImages(d, i, o.words, { effects: true });
    if (r.done) return r;
    const c = this.sampleOcr(i, o);
    const bg = c?.bg || [1, 1, 1];
    const page = d.getPage(i);
    for (const w of o.words) {
      const pad = (w[3] - w[1]) * 0.08;
      page.drawRectangle({ x: w[0] - pad, y: w[1] - pad, width: w[2] - w[0] + 2 * pad, height: w[3] - w[1] + 2 * pad, color: rgb(...bg) });
    }
    return { done: true, color: c?.text || null, bg };
  }
  /** Text and background color of a recognized paragraph, taken from the rendered page. */
  sampleOcr(i, o) {
    const n = this.viewer.node(i);
    if (!n?.canvas) return null;
    return sampleColors(n.canvas, this.viewer.rectToCss(i, o.rect), n.canvas.width / n.el.clientWidth);
  }

  async drawInto(d, i, text, rect, s, o) {
    if (!text.trim()) return null;
    const { font, fakeBold, fakeItalic } = await getStyledFont(d, s.family, s, text, readFont);
    // Lines stay as they are in the input field. Text is only wrapped where it would go beyond the page edge,
    // or at the width of a dragged-out text box.
    const page = d.getPage(i);
    const crop = page.getCropBox();
    const lineHeight = o.lineHeight * (s.size / o.size);
    const area = blockArea(crop, rect, s, o);
    // Shadow and outline (those switched off in the bar are only remembered, so they can be switched on again).
    const fx = { shadow: s.shadow?.on ? s.shadow : null, outline: s.outline?.on ? s.outline : null };
    const opts = { size: s.size, color: s.color, align: s.align, lineHeight, fakeBold, fakeItalic, hscale: s.hscale, ...fx };
    // Background only where the text does not lie on the image it comes from (and only if it is not white).
    const bg = Array.isArray(s.bg) && s.bg.length === 3 && Math.min(...s.bg) < 0.94 ? s.bg : null;
    const pieces = bg ? outsideImage(page, textBlockBox(font, text, area, opts)) : [];
    // Marked as its own block so it does not merge with other text when moved later.
    const props = { Id: PDFString.of(s.mark || newMark()) };
    if (bg) props.Bg = bg.map((v) => Math.round(v * 1000) / 1000);
    if (s.align === 'right') props.Align = PDFString.of('right');
    // /Shadow [dx dy r g b on] and /Outline [width r g b on] (page units, colors 0..1, on 1 or 0).
    const r3 = (v) => Math.round(v * 1000) / 1000;
    if (s.shadow) props.Shadow = [s.shadow.dx, s.shadow.dy, ...s.shadow.color, s.shadow.on ? 1 : 0].map(r3);
    if (s.outline) props.Outline = [s.outline.width, ...s.outline.color, s.outline.on ? 1 : 0].map(r3);
    page.pushOperators(PDFOperator.of('BDC', [PDFName.of(EDIT_TAG), d.context.obj(props)]));
    for (const p of pieces) page.drawRectangle({ x: p[0], y: p[1], width: p[2] - p[0], height: p[3] - p[1], color: rgb(...bg) });
    drawTextBlock(page, font, text, area, opts);
    page.pushOperators(PDFOperator.of('EMC'));
    // The area the text takes, for the check whether it covers anything.
    return textBlockBox(font, text, area, opts);
  }

  async remove() {
    const sel = this.selected;
    if (!sel) return;
    if (this.input) { this.cancelInput(); if (sel.o.isNew) return; }
    const { o, i } = sel;
    try {
      if (o.kind === 'image') await this.apply((b) => deleteImage(b, i, o.rect), i);
      else await this.replaceText(o, i, '', null, {});
      toast('Deleted');
    } catch (e) { errToast(e); }
  }

  /** Format change: visible immediately while typing, applied when finishing. */
  restyle(st) {
    const sel = this.selected;
    if (!sel) return;
    const { o, i } = sel;
    // The tracking was tuned to the recognized font; a different font runs normally.
    if (st.family && o.hscale && o.hscale !== 1) st = { ...st, hscale: 1 };
    if (o.isNew) Object.assign(this.newStyle, st);
    // Block with columns or mixed fonts: the selected text changes (without a selection the whole block).
    const rich = this.input?.o === o ? this.input.rich : null;
    if (rich) {
      rich.restyle(st);
      if (st.family) { const input = this.input; cssFamilyReady(st.family).then(() => { if (this.input === input) rich.layout(); }); }
      this.renderBar();
      return;
    }
    if (this.input && this.input.o === o) {
      if (st.size && !o.isNew) this.input.styled = { ...(this.input.styled || {}), size: st.size };
      if (st.size) o.lineHeight *= st.size / o.size;
      Object.assign(o, st);
      if (!o.isNew) this.input.styled = { ...(this.input.styled || {}), ...st };
      const ta = this.input.ta;
      ta.style.font = this.fontCss(o); ta.style.lineHeight = `${o.lineHeight * this.viewer.scale}px`; ta.style.color = cssColor(o.color);
      Object.assign(ta.style, this.effectCss(o));
      this.input.fit();
      const input = this.input;
      if (st.family) cssFamilyReady(o.family).then(() => { if (this.input === input) input.fit(); });
      ta.focus();
      this.renderBar();
      return;
    }
    // Block with columns or mixed fonts: every part gets the format, the columns stay.
    if (this.richFor(o)) { this.restyleRows(o, i, st).catch(errToast); return; }
    this.replaceText({ ...o }, i, o.text, null, st).catch(errToast);
  }

  /** Gives all parts of a block with columns or mixed fonts the format st (a new size also scales the line spacing). */
  async restyleRows(o, i, st) {
    const fallback = { family: o.family, bold: o.bold, italic: o.italic, color: o.color, size: o.size };
    const rows = cellLayout(o.lines, o.text.split('\n'), o.lineHeight || o.size * 1.2)
      .map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, style: { ...(c.style || fallback), ...st } })) }));
    const first = o.lines[0]?.cells?.[0]?.style?.size || o.size;
    if (st.size && first) { const f = st.size / first; const y0 = rows[0].y; for (const r of rows) r.y = y0 - (y0 - r.y) * f; }
    await this.apply(async (bytes) => {
      const d = await loadForEdit(bytes);
      if (await this.setRows(d, i, o, rows, null, null)) return saveDoc(d);
      return saveDoc(await this.setBlockText(d, i, { ...o, complex: false }, o.text, null, st));
    }, i);
  }

  /**
   * Switches for the shadow and the outline that text taken over from an image keeps (only when it has them): off, the
   * effect is only remembered, so it can be switched on again.
   */
  effectToggles(o) {
    const keep = (e) => e.preventDefault();
    const toggle = (key, label, what) => h('button', {
      class: `ib ${o[key].on ? 'active' : ''}`, type: 'button', data: { effect: key }, onpointerdown: keep,
      title: `${what} as in the image: ${o[key].on ? 'click to remove it' : 'click to add it again'}`,
      onclick: () => this.restyle({ [key]: { ...o[key], on: !o[key].on } }),
    }, label);
    return [o.shadow && toggle('shadow', 'Shadow', 'Shadow'), o.outline && toggle('outline', 'Outline', 'Outline')].filter(Boolean);
  }
  /** Shadow and outline of a block for the input field, in screen pixels (the outline only outside the letters). */
  effectCss(o) {
    const sc = this.viewer.scale;
    const sh = o.shadow?.on ? o.shadow : null; const ol = o.outline?.on ? o.outline : null;
    return {
      textShadow: sh ? `${sh.dx * sc}px ${-sh.dy * sc}px 0 ${cssColor(sh.color)}` : '',
      webkitTextStroke: ol ? `${ol.width * 2 * sc}px ${cssColor(ol.color)}` : '',
      paintOrder: ol ? 'stroke fill' : '',
    };
  }

  /** Choice of the best-fitting fonts for recognized text, with a preview right in the image. */
  fontMatches(o, i) {
    const same = (f) => f.family === o.family && !!f.bold === !!o.bold && !!f.italic === !!o.italic;
    const chips = o.fonts.slice(0, 3).map((f, k) => {
      const label = `${f.family}${f.bold ? ' Bold' : ''}${f.italic ? ' Italic' : ''}`;
      return h('button', {
        class: `font-match ${same(f) ? 'active' : ''}`, type: 'button', data: { family: f.family },
        title: `${k === 0 ? 'Fits best' : `Fits ${k === 1 ? 'second' : 'third'} best`}: ${label}. Point at it to see it in the image, click to use it.`,
        style: { font: `${f.italic ? 'italic ' : ''}${f.bold ? '700 ' : ''}13px ${cssFamily(f.family)}` },
        onpointerenter: () => this.previewFont(o, i, f), onpointerleave: () => this.previewFont(null),
        onclick: () => { this.previewFont(null); if (!same(f)) this.restyle({ family: f.family, bold: f.bold, italic: f.italic }); },
      }, label);
    });
    // No installed font fits exactly: the chips are the most similar ones.
    const label = o.fontApprox ? this.substituteNote(null) : h('span', { class: 'fm-label' }, 'Fits:');
    return h('span', { class: 'font-matches' }, label, ...chips);
  }
  /**
   * Note that the original font is not installed and that the most similar one is used, followed by the font picker or
   * the best fonts. PDF text names its font ("Original: Gotham Book (not installed) · Most similar font:"); for text in
   * an image (name null) DocPilot only knows that no installed font fits the letters exactly.
   */
  substituteNote(name) {
    if (!name) {
      return h('span', { class: 'font-sub', title: 'None of the installed fonts matches the letters in the image exactly: the original font is probably not installed here. Changed text is set in the most similar font; the image keeps the original wherever you change nothing.' }, 'No installed font matches exactly · Most similar font:');
    }
    return h('span', { class: 'font-sub', title: `This text is set in ${name}, which is not installed here. Changed text is set in the most similar font; text you do not change keeps its original font.`, data: { original: name } }, 'Original: ', h('b', {}, name), ' (not installed) · Most similar font:');
  }
  /** Shows the paragraph in another font over the image (on the image's background), until the pointer leaves. */
  previewFont(o, i, f) {
    this.fontPreview?.remove(); this.fontPreview = null;
    if (!o || !f) return;
    const scale = this.viewer.scale;
    const css = this.viewer.rectToCss(i, o.rect);
    const c = this.sampleOcr(i, o);
    const st = { ...o, family: f.family, bold: f.bold, italic: f.italic };
    const el = h('div', { class: 'font-preview', 'aria-hidden': 'true', style: {
      left: `${css.left}px`, top: `${css.top}px`, minWidth: `${css.width}px`, minHeight: `${css.height}px`,
      font: this.fontCss(st), lineHeight: `${o.lineHeight * scale}px`, color: cssColor(c?.text || o.color || [0, 0, 0]),
      background: cssColor(c?.bg || o.ocrBg || [1, 1, 1]), whiteSpace: o.fixedWidth ? 'pre-wrap' : 'pre', width: o.fixedWidth ? `${css.width}px` : 'auto',
    } }, o.text);
    this.layer(i).append(el);
    this.fontPreview = el;
    cssFamilyReady(f.family).catch(() => {});
  }

  renderBar() {
    if (!this.on) return;
    this.previewFont(null);
    const bar = $('#propbar');
    const orig = this.app.original;
    // While the original is shown, editing pauses: the bar only has the switch back.
    if (orig?.on) {
      bar.replaceChildren(h('span', { style: { color: 'var(--ink2)' } }, 'Original: the document as it was opened. Changed spots are framed; editing is paused.'), orig.button());
      bar.hidden = false;
      this.showGuides(null);
      return;
    }
    const sel = this.selected;
    const items = [];
    if (!sel) items.push(h('span', { style: { color: 'var(--ink2)' } }, 'Click and drag a paragraph or image to move it. Double-click text to edit it.'));
    else if (sel.o.kind === 'image') {
      items.push(h('b', {}, 'Image'), h('span', { style: { color: 'var(--ink2)' } }, 'Drag to move; drag the bottom-right corner to resize.'), h('span', { class: 'spacer' }), ibtn('trash', 'Delete image', () => this.remove()));
    } else {
      const { o, i } = sel;
      const keep = (e) => e.preventDefault();
      // In a block with columns or mixed fonts, the format where the caret is.
      const st = (this.input?.o === o && this.input.rich?.styleAt()) || o;
      if (o.ocr) items.push(h('span', { class: 'ocr-tag', title: 'This text was recognized in a scan. When you edit it, the old letters are removed from the image and the text is set again.' }, 'Recognized text'));
      // The fonts that fit the image best: point at one to see it in the image, click to use it.
      if (o.ocr && o.fonts?.length > 1 && !this.input) items.push(this.fontMatches(o, i));
      // The original font is missing here: say so (for PDF text with its name) and that the font shown is the most
      // similar one.
      else if (o.ocr ? o.fontApprox : o.fontOrig) items.push(this.substituteNote(o.ocr ? null : o.fontOrig));
      items.push(
        fontPicker(st.family, (family) => this.restyle({ family })),
        h('label', {}, 'Size', h('input', { type: 'number', min: 4, max: 200, step: 0.5, value: Math.round(st.size * 10) / 10, style: { width: '60px' }, onchange: (e) => { const v = parseFloat(e.target.value); if (v >= 4 && v <= 200) this.restyle({ size: v }); } })),
        h('button', { class: `ib ${st.bold ? 'active' : ''}`, type: 'button', title: 'Bold', onpointerdown: keep, onclick: () => this.restyle({ bold: !st.bold }) }, h('b', {}, 'B')),
        h('button', { class: `ib ${st.italic ? 'active' : ''}`, type: 'button', title: 'Italic', onpointerdown: keep, onclick: () => this.restyle({ italic: !st.italic }) }, h('i', {}, 'I')),
        h('label', {}, 'Color', h('input', { type: 'color', value: rgbToHex(st.color || [0, 0, 0]), onchange: (e) => this.restyle({ color: hexToRgb(e.target.value) }) })),
        ...this.effectToggles(o),
        this.input ? h('button', { class: 'btn primary', type: 'button', onpointerdown: keep, onclick: () => this.commitInput() }, 'Done') : h('button', { class: 'btn', type: 'button', onclick: () => this.startText(o, i) }, 'Edit text'),
        h('span', { class: 'spacer' }), ibtn('trash', o.isNew ? 'Discard' : 'Delete text', () => this.remove()),
      );
    }
    if (orig && !this.input) items.push(orig.button(!!sel));
    bar.replaceChildren(...items);
    bar.hidden = false;
    this.showGuides(sel && sel.o.kind === 'text' && !sel.o.isNew ? sel : null);
  }

  /**
   * Guide lines for the selected text: a dashed frame around the free space (up to the neighboring text, pictures and
   * lines), so it is clear how far the text may grow. The input field turns orange when the text runs beyond it.
   */
  showGuides(sel) {
    const token = (this.guideToken = (this.guideToken || 0) + 1);
    // The page's frames are rebuilt after each change: the guide is drawn again then.
    if (this.guide && (!sel || this.guide.o !== sel.o || !this.guide.el.isConnected)) { this.guide.el.remove(); this.guide = null; }
    if (!sel || this.guide) { this.checkFit(); return; }
    const { o, i } = sel;
    this.obstacles(i, o).then((obs) => {
      if (token !== this.guideToken || !this.on || this.selected?.o !== o) return;
      const vb = this.viewer.viewport(i).viewBox;
      const free = freeArea(o.rect, obs, [Math.min(vb[0], vb[2]) + 18, Math.min(vb[1], vb[3]), Math.max(vb[0], vb[2]) - 18, Math.max(vb[1], vb[3])]);
      const css = this.viewer.rectToCss(i, free);
      const el = h('div', { class: 'eb-free', title: 'Free space: the text can grow up to these lines without covering anything', style: { left: `${css.left}px`, top: `${css.top}px`, width: `${css.width}px`, height: `${css.height}px` } });
      this.layer(i).append(el);
      this.guide = { o, i, el, css, free };
      this.checkFit();
    }).catch((e) => console.warn('Guides', e));
  }
  /** Marks the input field (and the guide) when the text being typed runs beyond the free space. */
  checkFit() {
    const g = this.guide; const c = this.input;
    if (!g) return;
    let over = false;
    if (c && c.o === g.o && c.frame?.isConnected) {
      const f = c.frame.getBoundingClientRect(); const n = this.viewer.node(g.i).el.getBoundingClientRect();
      // The frame has a margin of 6 px around the text.
      const l = f.left - n.left + 6; const t = f.top - n.top + 6; const r = f.right - n.left - 6; const b = f.bottom - n.top - 6;
      over = l < g.css.left - 1 || t < g.css.top - 1 || r > g.css.left + g.css.width + 1 || b > g.css.top + g.css.height + 1;
      c.frame.classList.toggle('over', over);
      c.frame.title = over ? 'The text runs beyond the free space and would cover other content' : 'Drag the frame to move';
    }
    g.el.classList.toggle('over', over);
  }
}
