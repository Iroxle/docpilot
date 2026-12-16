// DocPilot Studio: the design as a PDF, and back. The pages are drawn as normal PDF content (text with embedded fonts,
// shapes, pictures), so every PDF program shows and prints them. The media box includes the bleed, the crop box is the
// trimmed page that viewers show. The design itself lies in the file too (see ../pdf/design.js).
import { PDFDocument, PDFName, PDFDict, PDFStream, PDFRawStream, PDFRef, PDFNumber, PDFString, PDFHexString, PDFObjectCopier, decodePDFRawStream } from '@cantoo/pdf-lib';
import { loadForEdit, saveDoc, addPrinterMarks } from '../pdf/ops.js';
import { pageContentBytes } from '../pdf/content.js';
import { imageFile, encodePng } from '../pdf/images.js';
import { DESIGN_KEY } from '../pdf/design.js';
import { shapePath, dashOf, center, readableDesign, MM } from './model.js';
import { setText, shownLines, groups, underlines, effects } from './text.js';
import { chains, paragraphs } from './rich.js';
import { hyphenator, loadHyphenator } from './hyphen.js';
import { fontIn } from './fonts.js';
import { billParts } from './qrbill.js';
import { isBlack } from './check.js';

const N = (s) => PDFName.of(s);
const n = (v) => { const s = (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
const fontId = (s) => `${s.family}/${!!s.bold}/${!!s.italic}`;
const rgbOf = (c) => [1, 3, 5].map((i) => n(parseInt(c.slice(i, i + 2), 16) / 255)).join(' ');

/**
 * A picture of the design: {mime, bytes} for the screen, width, height in pixels and its PDF object, made once and
 * copied into every file that is written (decoding a large PNG again for each save would take seconds).
 */
export async function makeImage(bytes, mime) {
  const doc = await PDFDocument.create();
  const img = mime === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  await doc.flush();
  return { mime, bytes, width: img.width, height: img.height, ctx: doc.context, ref: img.ref };
}

/** Writes the page content of one object; res collects fonts, pictures and transparency groups. */
async function drawObject(o, page, res) {
  if (o.hidden || o.opacity <= 0) return '';
  const [cx, cy] = center(o); const a = (o.rot * Math.PI) / 180; const c = Math.cos(a); const s = Math.sin(a);
  const { b, H } = page;
  // Inside, the origin is the top left corner of the box and y points up: a point (px, py) of the box is (px, -py).
  const ox = -o.w / 2; const oy = o.h / 2;
  const m = `${n(c)} ${n(-s)} ${n(s)} ${n(c)} ${n(cx + b + c * ox + s * oy)} ${n(H + b - cy - s * ox + c * oy)} cm`;
  let body = '';
  const line = () => `${rgbOf(o.stroke)} RG ${n(o.strokeW)} w 0 j ${o.dash === 'dot' ? '1 J' : '0 J'} [${dashOf(o.dash, o.strokeW).map(n).join(' ')}] 0 d\n`;
  if (o.type === 'qrbill') {
    // The parts one by one, each like an object of its own: texts are set here, the code is filled squares.
    const { parts } = billParts(o.bill, o.x, o.y, o.id); let out = '';
    for (const p of parts) {
      if (p.type === 'text') {
        const map = new Map();
        for (const q of paragraphs(p, null)) for (const { style: st } of q.runs) map.set(fontId(st), await res.font(st));
        res.text.set(p.id, { lay: setText(p, null, [{ w: p.w, h: p.h, cols: 1, gap: 0, valign: 'top' }], { font: (st) => map.get(fontId(st)), hyphenator }), f: 0, text: p.text, room: 0 });
      }
      out += await drawObject(p, page, res);
    }
    return out;
  }
  if (o.type === 'qr') {
    const k = o.cells.length; const c = o.w / k; let r = '';
    o.cells.forEach((row, y) => { for (let i = 0; i < k; i++) { if (!row[i]) continue; let j = i; while (j + 1 < k && row[j + 1]) j++; r += `${n(i * c)} ${n(-(y + 1) * c)} ${n((j - i + 1) * c)} ${n(c)} re\n`; i = j; } });
    body = `${res.fill('#000000')}\n${r}f\n`;
  } else if (o.type === 'shape' || o.type === 'line') {
    const stroke = o.stroke && o.strokeW > 0; const fill = o.type === 'shape' && o.fill;
    if (!stroke && !fill) return '';
    const path = o.type === 'line' ? `0 0 m ${n(o.w)} 0 l\n` : shapePath(o).map(([op, ...p]) => `${p.map((v, i) => n(i % 2 ? -v : v)).join(' ')} ${{ M: 'm', L: 'l', C: 'c', Z: 'h' }[op]}`.trim()).join(' ');
    body = `${fill ? `${rgbOf(o.fill)} rg ` : ''}${stroke ? line() : ''}${path} ${fill && stroke ? 'B' : fill ? 'f' : 'S'}\n`;
  } else if (o.type === 'image') {
    const key = res.image(o.src);
    if (!key) return '';
    const w = o.w / o.crop.w; const h = o.h / o.crop.h;
    body = `0 0 ${n(o.w)} ${n(-o.h)} re W n ${n(w)} 0 0 ${n(h)} ${n(-o.crop.x * w)} ${n(o.crop.y * h - h)} cm /${key} Do\n`;
  } else {
    const t = res.text.get(o.id); const lines = t ? shownLines(t.lay, t.f) : [];
    if (!lines.length) return '';
    body = drawText(lines, t.text, res);
  }
  if (o.opacity < 1) {
    // As a group, so that the parts of the object do not show through each other.
    const r = Math.hypot(o.w, o.h) + (o.strokeW || 0) + (o.type === 'text' ? res.text.get(o.id).room : 0);
    const key = res.group(body, [-r, -o.h - r, o.w + r, r]);
    body = `/${res.alpha(o.opacity)} gs /${key} Do\n`;
  }
  return `q ${m}\n${body}Q\n`;
}

/** Outlines (see text.js) as a PDF path; quadratic curves become cubic ones. */
function pdfPath(path) {
  let out = ''; let x = 0; let y = 0; const v = (...l) => l.map((a, i) => n(i % 2 ? -a : a)).join(' ');
  for (const [op, ...p] of path) {
    if (op === 'Q') { const [a, b, c, d] = p; out += `${v(x + ((a - x) * 2) / 3, y + ((b - y) * 2) / 3, c + ((a - c) * 2) / 3, d + ((b - d) * 2) / 3, c, d)} c\n`; } else out += `${p.length ? `${v(...p)} ` : ''}${{ M: 'm', L: 'l', C: 'c', Z: 'h' }[op]}\n`;
    if (p.length) [x, y] = p.slice(-2);
  }
  return out;
}
/** Shadow and outline lie behind the letters, as shapes: the text itself is in the file only once. */
function drawEffect({ kind, r, path }, res) {
  const { outline: o, shadow: s } = r; const c = kind === 'outline' ? o.color : s.color; const w = o ? o.w * 2 : r.font.bold ? r.size * 0.03 : 0;
  const body = `${res.fill(c)} ${w ? `${res.stroke(c)} ${n(w)} w 1 j 1 J ` : ''}\n${pdfPath(path)}${w ? 'B' : 'f'}\n`;
  if (kind === 'outline') return `q ${body}Q\n`;
  const move = `q 1 0 0 1 ${n(s.dx)} ${n(-s.dy)} cm`;
  if (s.opacity >= 1) return `${move} ${body}Q\n`;
  // See-through as a group, so that outline and letter do not show through each other.
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [, ...p] of path) p.forEach((v, i) => { const k = i % 2; const q = k ? -v : v; b[k] = Math.min(b[k], q - w); b[k + 2] = Math.max(b[k + 2], q + w); });
  return `${move} /${res.alpha(s.opacity)} gs /${res.group(body, b)} Do Q\n`;
}
function drawText(lines, text, res) {
  let out = effects(lines).map((e) => drawEffect(e, res)).join(''); let state = '';
  for (const l of lines) {
    if (!l.extra.length && l.pieces.every((p) => p.blank || !p.s)) continue;
    for (const { r, kind, pieces } of groups(l)) {
      const { size, gap, font } = r;
      // Letter spacing as such (Tc), not as gaps. Synthesized bold (outline in text color) and italic (12° slant), as
      // everywhere in DocPilot.
      const now = `${res.fill(r.color)} ${n(gap)} Tc ${font.bold ? `${res.stroke(r.color)} ${n(size * 0.03)} w 0 J 0 j 2 Tr` : '0 Tr'}\n`;
      if (now !== state) { out += now; state = now; }
      let tj = ''; let hex = ''; let [{ x: pen }] = pieces; const start = pen;
      const flush = () => { if (hex) tj += `<${hex}>`; hex = ''; };
      for (const p of pieces) {
        // Spaces at the end of a line are written too (a search finds words on both sides of the break).
        const codes = font.pdf.encodeText(p.text).toString().slice(1, -1);
        let { x } = p;
        p.s.glyphs.forEach((g, i) => {
          if (Math.abs(x - pen) > 0.002) { flush(); tj += n(((pen - x) * 1000) / size); }
          hex += codes.slice(i * 4, i * 4 + 4);
          pen = x + g.own * r.k + gap; x += g.adv * r.k + gap;
        });
      }
      flush();
      const line = `BT /${res.fontKey(font)} ${n(size)} Tf 1 0 ${font.italic ? n(Math.tan((12 * Math.PI) / 180)) : '0'} 1 ${n(l.x + start)} ${n(-l.baseline)} Tm [${tj}] TJ ET\n`;
      // Widely spaced letters also name their text, or some programs would read every letter as a word. The hyphen of a
      // divided word is a soft one: the word stays one word.
      const last = pieces[pieces.length - 1];
      const say = kind === 'hyphen' ? String.fromCharCode(0xad) : kind === 'text' && gap > size * 0.05 ? text.slice(pieces[0].i, last.i + last.text.length).replace(/\t/g, ' ') : null;
      out += say ? `/Span <</ActualText ${PDFHexString.fromText(say)}>> BDC ${line}EMC\n` : line;
    }
  }
  if (state.includes('2 Tr')) out += '0 Tr\n';
  for (const l of lines) for (const u of underlines(l)) out += `${res.fill(u.r.color)} ${n(u.x)} ${n(-l.baseline - u.r.size * 0.14)} ${n(u.w)} ${n(u.r.size * 0.055)} re f\n`;
  return out;
}

/**
 * The design as a PDF. images: Map key -> picture (see makeImage). o.data: also store the design, so that the file can
 * be edited in Studio again (default). o.title: document title. o.print: for a print shop: black text, its effects and
 * lines and the QR code with black ink only (DeviceCMYK 0 0 0 1), not as a mix of all inks. o.bleed: show the bleed too
 * (no crop box; for pictures with bleed). o.pages: indices of the pages to write (default all).
 */
export async function designToPdf(design, images, readFont, o = {}) {
  const doc = await PDFDocument.create(); const ctx = doc.context;
  const b = design.bleed; const W = design.width; const H = design.height;
  const copier = new Map(); const imageRefs = new Map();
  const refOf = (src) => {
    const img = images.get(src);
    if (!img) return null;
    if (!imageRefs.has(src)) { if (!copier.has(img.ctx)) copier.set(img.ctx, PDFObjectCopier.for(img.ctx, ctx)); imageRefs.set(src, copier.get(img.ctx).copy(img.ref)); }
    return imageRefs.get(src);
  };
  // One set of resources for all pages and groups.
  const dicts = { Font: ctx.obj({}), XObject: ctx.obj({}), ExtGState: ctx.obj({}) };
  const resources = ctx.register(ctx.obj(dicts));
  const fonts = new Map(); const keys = new Map();
  const add = (kind, prefix, value) => { const k = `${prefix}${dicts[kind].keys().length + 1}`; dicts[kind].set(N(k), value); return k; };
  const once = (id, make) => { if (!keys.has(id)) keys.set(id, make()); return keys.get(id); };
  const k = (c) => o.print && isBlack(c);
  const res = {
    fill: (c) => (k(c) ? '0 0 0 1 k' : `${rgbOf(c)} rg`),
    stroke: (c) => (k(c) ? '0 0 0 1 K' : `${rgbOf(c)} RG`),
    async font(style) { const k = fontId(style); if (!fonts.has(k)) fonts.set(k, await fontIn(doc, style, readFont)); return fonts.get(k); },
    fontKey: (f) => once(f.pdf.ref, () => add('Font', 'F', f.pdf.ref)),
    image: (src) => { const ref = refOf(src); return ref && once(ref, () => add('XObject', 'I', ref)); },
    alpha: (v) => once(`a${n(v)}`, () => add('ExtGState', 'G', ctx.obj({ Type: 'ExtGState', ca: v, CA: v }))),
    group: (body, box) => add('XObject', 'X', ctx.register(ctx.flateStream(body, { Type: 'XObject', Subtype: 'Form', BBox: box, Resources: resources, Group: ctx.obj({ S: 'Transparency', CS: 'DeviceRGB' }) }))),
  };
  // All texts are set first: they can flow through frames on several pages.
  res.text = new Map();
  for (const frames of chains(design)) {
    const [head] = frames; if (!head.text.trim()) continue;
    const map = new Map(); let room = 0;
    for (const q of paragraphs(head, design.styles)) {
      if (q.style.hyphens) await loadHyphenator(q.style.hyphens);
      for (const { style: s } of q.runs) { map.set(fontId(s), await res.font(s)); room = Math.max(room, s.size * 2 + (s.outline?.w || 0) + Math.hypot(s.shadow?.dx || 0, s.shadow?.dy || 0)); }
    }
    const lay = setText(head, design.styles, frames, { font: (s) => map.get(fontId(s)), hyphenator });
    frames.forEach((x, f) => res.text.set(x.id, { lay, f, text: head.text, room }));
  }
  for (const p of o.pages ? o.pages.map((i) => design.pages[i]) : design.pages) {
    const page = doc.addPage([W + 2 * b, H + 2 * b]);
    let body = '';
    for (const x of p.objects) body += await drawObject(x, { b, H }, res);
    // For a print shop, nothing reaches beyond the bleed (the page is made larger for the trim marks).
    if (o.print && body) body = `q 0 0 ${n(W + 2 * b)} ${n(H + 2 * b)} re W n\n${body}Q\n`;
    page.node.set(N('Resources'), resources);
    page.node.set(N('Contents'), ctx.register(ctx.flateStream(body || ' ')));
    if (b) for (const k of o.bleed ? ['TrimBox'] : ['CropBox', 'TrimBox']) page.node.set(N(k), ctx.obj([b, b, W + b, H + b]));
    if (b) page.node.set(N('BleedBox'), ctx.obj([0, 0, W + 2 * b, H + 2 * b]));
  }
  if (o.title) doc.setTitle(o.title);
  doc.setCreator('DocPilot Studio'); doc.setProducer('DocPilot');
  if (o.data !== false) {
    const used = new Set(design.pages.flatMap((p) => p.objects).filter((x) => x.type === 'image').map((x) => x.src));
    const refs = {}; for (const src of used) { const r = refOf(src); if (r) refs[src] = r; }
    const stream = ctx.flateStream(new TextEncoder().encode(JSON.stringify(design)), { [DESIGN_KEY]: 1, Check: PDFString.of(pagesCheck(doc)), Images: ctx.obj(refs) });
    const date = PDFString.fromDate(new Date());
    doc.catalog.set(N('PieceInfo'), ctx.obj({ DocPilot: ctx.obj({ LastModified: date, Private: ctx.register(stream) }) }));
    doc.catalog.set(N('LastModified'), date);
  }
  return saveDoc(doc);
}

/** Trim marks start at least this far outside the trim box, and always outside the bleed. */
export const MARK_OFFSET = 3 * MM;
/**
 * The PDF for a print shop: without the design data, black text and the QR code in black ink only, and trim marks
 * outside the bleed (o.marks false: none). o: {title, pages, marks}.
 */
export async function printPdf(design, images, readFont, o = {}) {
  const bytes = await designToPdf(design, images, readFont, { data: false, print: true, title: o.title, pages: o.pages });
  if (o.marks === false) return bytes;
  const n = o.pages ? o.pages.length : design.pages.length; const offset = Math.max(MARK_OFFSET, design.bleed + 2);
  return (await addPrinterMarks(bytes, Array.from({ length: n }, (_, i) => i), { trim: true, offset, makeRoom: offset + 24 })).bytes;
}

/** A short value that changes when another program changes the pages (content, boxes, rotation, comments and fields). */
export function pagesCheck(doc) {
  let a = 0x811c9dc5; let c = 0x1b873593;
  const eat = (x) => { a = Math.imul(a ^ x, 0x01000193); c = Math.imul(c ^ x, 0x85ebca6b) ^ (c >>> 13); };
  for (const p of doc.getPages()) {
    for (const x of pageContentBytes(p)) if (x > 32) eat(x);
    const m = p.getCropBox();
    for (const v of [m.x, m.y, m.width, m.height, p.getRotation().angle, p.node.Annots()?.size() || 0]) eat(Math.round(v * 10) & 0xffff);
    eat(0x100);
  }
  return `${(a >>> 0).toString(16)}-${(c >>> 0).toString(16)}`;
}

/**
 * The design stored in a PDF: {design, images, changed} or null. changed: the pages were changed by another program
 * (or by DocPilot outside Studio) since the design was stored. codec: decodes JPEG pictures that have transparency.
 */
export async function readDesign(bytes, codec) {
  const doc = await loadForEdit(bytes); const ctx = doc.context;
  const dict = (d, k) => { const v = d?.get(N(k)); const x = v instanceof PDFRef ? ctx.lookup(v) : v; return x instanceof PDFDict || x instanceof PDFStream ? x : null; };
  const s = dict(dict(dict(doc.catalog, 'PieceInfo'), 'DocPilot'), 'Private');
  if (!(s instanceof PDFRawStream) || !s.dict.get(N(DESIGN_KEY))) return null;
  let design;
  try { design = readableDesign(JSON.parse(new TextDecoder().decode(decodePDFRawStream(s).decode()))); } catch { return null; }
  if (!design) return null;
  const images = new Map();
  const list = s.dict.lookup(N('Images'));
  if (list instanceof PDFDict) for (const [k, ref] of list.entries()) {
    const x = ctx.lookup(ref);
    if (!(ref instanceof PDFRef) || !(x instanceof PDFRawStream)) continue;
    try { images.set(k.decodeText(), { ...(await pictureOf(ctx, x, codec)), ctx, ref }); } catch (e) { console.warn('Picture of the design', e); }
  }
  const check = s.dict.lookup(N('Check'));
  return { design, images, changed: !(check instanceof PDFString) || check.asString() !== pagesCheck(doc) };
}

/** A picture of the PDF as a file for the screen. */
async function pictureOf(ctx, x, codec) {
  const num = (k) => { const v = x.dict.lookup(N(k)); return v instanceof PDFNumber ? v.asNumber() : 0; };
  const width = num('Width'); const height = num('Height'); const is = (d, k, v) => d.lookup(N(k)) === N(v);
  const plain = (d, cs) => is(d, 'ColorSpace', cs) && is(d, 'Filter', 'FlateDecode') && !d.get(N('DecodeParms')) && d.lookup(N('BitsPerComponent'))?.asNumber?.() === 8;
  const sm = x.dict.lookup(N('SMask'));
  // As pdf-lib stores a PNG: the pixels can be taken over directly.
  if (plain(x.dict, 'DeviceRGB') && (!sm || (sm instanceof PDFRawStream && plain(sm.dict, 'DeviceGray') && sm.dict.lookup(N('Width'))?.asNumber?.() === width && sm.dict.lookup(N('Height'))?.asNumber?.() === height))) {
    const rgb = decodePDFRawStream(x).decode();
    if (!sm) return { mime: 'image/png', bytes: encodePng(ctx, width, height, 3, rgb), width, height };
    const al = decodePDFRawStream(sm).decode(); const px = new Uint8Array(width * height * 4);
    for (let i = 0, j = 0, k = 0; i < width * height; i++) { px[j++] = rgb[k++]; px[j++] = rgb[k++]; px[j++] = rgb[k++]; px[j++] = al[i]; }
    return { mime: 'image/png', bytes: encodePng(ctx, width, height, 4, px), width, height };
  }
  const f = await imageFile(ctx, x, codec);
  if (f.ext === 'jp2') throw new Error('JPEG 2000 pictures cannot be shown.');
  return { mime: f.ext === 'jpg' ? 'image/jpeg' : 'image/png', bytes: f.data, width, height };
}
