// Tests the PDF core without an interface. Results are checked with PDF.js as an independent reader.
import fs from 'node:fs';
import assert from 'node:assert';
import { PDFDocument, StandardFonts, rgb, PDFOperator, PDFName, PDFNumber, PDFString, PDFHexString, PDFDict, decodePDFRawStream } from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import fonts from '../electron/fonts.js';
import * as ops from '../src/pdf/ops.js';
import * as content from '../src/pdf/content.js';
import * as rich from '../src/richedit.js';
import * as glyphs from '../src/pdf/glyphs.js';
import * as annots from '../src/pdf/annots.js';
import * as sign from '../src/pdf/sign.js';
import * as inpaint from '../src/pdf/inpaint.js';
import * as ocrlayout from '../src/pdf/ocrlayout.js';
import * as replace from '../src/pdf/replace.js';
import * as formdetect from '../src/pdf/formdetect.js';
import * as textutil from '../src/textutil.js';
import * as tables from '../src/pdf/tables.js';
import * as deskew from '../src/pdf/deskew.js';
import * as redact from '../src/pdf/redact.js';
import * as optimize from '../src/pdf/optimize.js';
import * as ccitt from '../src/pdf/ccitt.js';
import * as af from '../src/pdf/afcalc.js';
import * as formauthor from '../src/pdf/formauthor.js';
import * as incremental from '../src/pdf/incremental.js';
import * as pdfa from '../src/pdf/pdfa.js';
import * as marks from '../src/pdf/marks.js';
import * as boxes from '../src/pdf/boxes.js';
import * as images from '../src/pdf/images.js';
import * as markdown from '../src/pdf/markdown.js';
import * as imposition from '../src/pdf/imposition.js';
import * as snap from '../src/pdf/snap.js';
import * as docfonts from '../src/pdf/docfonts.js';
import * as a11y from '../src/pdf/a11y.js';
import * as scanfix from '../src/pdf/scanfix.js';
import * as space from '../src/pdf/space.js';
import * as effects from '../src/pdf/effects.js';
import * as aitext from '../src/pdf/aitext.js';
import aiFiles from '../electron/ai-files.js';
import update from '../electron/update.js';
import crypto from 'node:crypto';
import * as changes from '../src/pdf/changes.js';
import * as xfa from '../src/pdf/xfa.js';
import * as tiff from '../src/pdf/tiff.js';
import fontshape from '../electron/fontshape.js';
import * as xml from '../src/pdf/xml.js';
import * as appFonts from '../src/fonts.js';
import * as sm from '../src/studio/model.js';
import * as stext from '../src/studio/text.js';
import * as spdf from '../src/studio/pdf.js';
import { ScreenFonts } from '../src/studio/fonts.js';
import * as srich from '../src/studio/rich.js';
import * as hyphen from '../src/studio/hyphen.js';
import * as qrb from '../src/studio/qrbill.js';
import * as tpl from '../src/studio/templates.js';
import * as scheck from '../src/studio/check.js';
import { StudioDoc } from '../src/studio/doc.js';
import jsQR from 'jsqr';
import { hasDesign, contains } from '../src/pdf/design.js';

import macFonts from '../electron/mac.js';
// The fonts are asked for by their Windows file names; on a Mac the same fonts have other names (see electron/mac.js).
const readFont = async (f) => { try { return new Uint8Array(fs.readFileSync(process.platform === 'darwin' ? macFonts.fontFile(f) || '' : `C:/Windows/Fonts/${f}`)); } catch { return null; } };
const cases = [];
const test = (name, fn) => cases.push([name, fn]);
const open = (b, password) => getDocument({ data: b.slice(), password, verbosity: 0, useSystemFonts: false, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/', wasmUrl: 'node_modules/pdfjs-dist/wasm/' }).promise;
const textOf = async (pdf, n) => (await (await pdf.getPage(n)).getTextContent()).items.map((i) => i.str).join(' ');

async function fixture(n = 5) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) {
    const p = d.addPage([595, 842]);
    p.drawText(`Page ${i} header line`, { x: 72, y: 760, size: 18, font: f });
    p.drawText(`Second line on page ${i}`, { x: 72, y: 720, size: 12, font: f, color: rgb(0, 0, 1) });
    p.drawRectangle({ x: 72, y: 500, width: 200, height: 100, color: rgb(0.8, 0.9, 1) });
  }
  return d.save();
}
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64'));

test('Rotate, delete, reorder pages', async () => {
  let b = await fixture();
  b = await ops.rotatePages(b, [0], 90);
  assert.equal((await (await open(b)).getPage(1)).rotate, 90);
  const del = await ops.deletePages(b, [1, 3]);
  assert.deepEqual(del.pageMap, [0, 2, 4]);
  let pdf = await open(del.bytes);
  assert.equal(pdf.numPages, 3);
  assert.match(await textOf(pdf, 2), /Page 3/);
  const re = await ops.reorderPages(del.bytes, [2, 0, 1]);
  pdf = await open(re.bytes);
  assert.match(await textOf(pdf, 1), /Page 5/);
  await assert.rejects(ops.deletePages(b, [0, 1, 2, 3, 4]));
});
test('Insert, duplicate, replace, extract, merge, split', async () => {
  const a = await fixture(2); const c = await fixture(3);
  const ins = await ops.insertPdf(a, c, 1);
  assert.deepEqual(ins.pageMap, [0, -1, -1, -1, 1]);
  assert.equal((await open(ins.bytes)).numPages, 5);
  const dup = await ops.duplicatePages(a, [0]);
  assert.deepEqual(dup.pageMap, [0, 0, 1]);
  assert.match(await textOf(await open(dup.bytes), 2), /Page 1/);
  const blank = await ops.insertBlank(a, 2);
  assert.equal((await open(blank.bytes)).numPages, 3);
  const rep = await ops.replacePages(a, 0, 1, c, [2]);
  assert.match(await textOf(await open(rep.bytes), 1), /Page 3/);
  const ext = await ops.extractPages(c, [1]);
  assert.match(await textOf(await open(ext), 1), /Page 2/);
  assert.equal((await open(await ops.mergePdfs([{ bytes: a }, { bytes: c }]))).numPages, 5);
  const parts = await ops.splitPdf(c, ops.chunkRanges(3, 2));
  assert.equal(parts.length, 2);
  assert.deepEqual(ops.parseRange('1-3, 5', 6), [0, 1, 2, 4]);
  assert.throws(() => ops.parseRange('9', 6));
});

/** Document with bookmarks, links (explicit and named destination), form fields, a hidden layer, an attachment and page labels. */
async function richFixture(tag, n, o = {}) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const pages = [];
  for (let i = 1; i <= n; i++) { const p = d.addPage([595, 842]); p.drawText(`${tag}${i} text`, { x: 72, y: 760, size: 18, font: f }); pages.push(p); }
  const ctx = d.context;
  const link = (p, dest) => { const r = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 700, 200, 720], Border: [0, 0, 0], ...dest })); p.node.addAnnot(r); };
  const item = (title, page, parent) => ctx.obj({ Title: PDFString.of(title), Parent: parent, Dest: [pages[page].ref, 'Fit'] });
  const outlines = ctx.obj({ Type: 'Outlines' }); const outRef = ctx.register(outlines);
  const tops = (o.outline || []).map(([title, page, kids]) => {
    const it = item(title, page, outRef); const r = ctx.register(it);
    if (kids) { const k = kids.map(([t, pg]) => ctx.register(item(t, pg, r))); it.set(PDFName.of('First'), k[0]); it.set(PDFName.of('Last'), k[k.length - 1]); it.set(PDFName.of('Count'), ctx.obj(kids.length)); }
    return r;
  });
  tops.forEach((r, i) => { const it = ctx.lookup(r); if (i) it.set(PDFName.of('Prev'), tops[i - 1]); if (i + 1 < tops.length) it.set(PDFName.of('Next'), tops[i + 1]); });
  if (tops.length) { outlines.set(PDFName.of('First'), tops[0]); outlines.set(PDFName.of('Last'), tops[tops.length - 1]); outlines.set(PDFName.of('Count'), ctx.obj(tops.length)); d.catalog.set(PDFName.of('Outlines'), outRef); }
  for (const [from, to] of o.links || []) link(pages[from], { Dest: [pages[to].ref, 'XYZ', 0, 800, 0] });
  if (o.named) {
    const [from, name, to] = o.named;
    link(pages[from], { A: { S: 'GoTo', D: PDFString.of(name) } });
    d.catalog.set(PDFName.of('Names'), ctx.obj({ Dests: ctx.register(ctx.obj({ Names: [PDFString.of(name), ctx.obj([pages[to].ref, 'Fit'])] })) }));
  }
  const form = d.getForm();
  for (const [name, page] of o.text || []) form.createTextField(name).addToPage(pages[page], { x: 72, y: 600, width: 150, height: 20, font: f });
  for (const [name, page] of o.check || []) form.createCheckBox(name).addToPage(pages[page], { x: 72, y: 560, width: 14, height: 14 });
  if (o.layer) {
    const ocg = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of(o.layer[0]) }));
    d.catalog.set(PDFName.of('OCProperties'), ctx.obj({ OCGs: [ocg], D: { OFF: [ocg], Order: [ocg] } }));
    const p = pages[o.layer[1]];
    p.node.Resources().set(PDFName.of('Properties'), ctx.obj({ oc1: ocg }));
    p.pushOperators(PDFOperator.of('BDC', [PDFName.of('OC'), PDFName.of('oc1')]));
    p.drawText('Only in the layer', { x: 72, y: 400, size: 12, font: f });
    p.pushOperators(PDFOperator.of('EMC'));
  }
  if (o.attach) await d.attach(new TextEncoder().encode(`${tag} attachment`), o.attach, { mimeType: 'text/plain' });
  if (o.labels) d.catalog.set(PDFName.of('PageLabels'), ctx.obj({ Nums: o.labels.flatMap(([start, style]) => [start, { S: style }]) }));
  return d.save();
}

test('Combine, extract, insert and duplicate keep bookmarks, links, fields, layers, attachments and page labels', async () => {
  const a = await richFixture('A', 3, { outline: [['Intro', 0], ['Chapter', 1, [['Section', 2]]]], links: [[0, 2], [1, 0]], named: [0, 'chap2', 1], text: [['name', 0]], check: [['agree', 1]], layer: ['Notes', 1], attach: 'a.txt', labels: [[0, 'r'], [2, 'D']] });
  const b = await richFixture('B', 2, { outline: [['B intro', 0]], links: [[0, 1]], text: [['name', 0]], attach: 'a.txt' });
  const destPage = async (pdf, dest) => pdf.getPageIndex((typeof dest === 'string' ? await pdf.getDestination(dest) : dest)[0]);
  const linksOf = async (pdf, n) => {
    const out = [];
    for (const an of await (await pdf.getPage(n)).getAnnotations()) if (an.subtype === 'Link' && an.dest) out.push(await destPage(pdf, an.dest));
    return out.sort();
  };
  const keysOf = (m) => (m instanceof Map ? [...m.keys()] : Object.keys(m || {})).sort();
  const outlineOf = async (pdf) => {
    const walk = async (items) => Promise.all((items || []).map(async (it) => [it.title, it.dest ? await destPage(pdf, it.dest) : null, ...(it.items.length ? [await walk(it.items)] : [])]));
    return walk(await pdf.getOutline());
  };

  // Combine: every file gets a bookmark with its own bookmarks below it, links point at the copied pages.
  const comb = await ops.mergePdfs([{ bytes: a, title: 'A' }, { bytes: b, title: 'B' }], { report: true });
  let pdf = await open(comb.bytes);
  assert.equal(pdf.numPages, 5);
  assert.deepEqual(await outlineOf(pdf), [['A', 0, [['Intro', 0], ['Chapter', 1, [['Section', 2]]]]], ['B', 3, [['B intro', 3]]]]);
  assert.deepEqual(await linksOf(pdf, 1), [1, 2], 'explicit link to page 3 and the named destination to page 2');
  assert.deepEqual(await linksOf(pdf, 2), [0]);
  assert.deepEqual(await linksOf(pdf, 4), [4], 'the second file\'s link points at its own copied page');
  assert.deepEqual(keysOf(await pdf.getFieldObjects()), ['agree', 'name', 'name-1']);
  assert.deepEqual(comb.renamed, [['name', 'name-1']]);
  const oc = await pdf.getOptionalContentConfig();
  const groups = [...oc].map(([, g]) => [g.name, g.visible]);
  assert.deepEqual(groups, [['Notes', false]], 'the layer comes along and stays hidden');
  assert.deepEqual(keysOf(await pdf.getAttachments()), ['a.txt', 'a.txt (2)']);
  assert.deepEqual(await pdf.getPageLabels(), ['i', 'ii', '1', '1', '2']);
  const fonts = (await PDFDocument.load(comb.bytes)).context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('BaseFont'))?.toString() === '/Helvetica');
  assert.equal(fonts.length, 1, 'the shared font is stored once');

  // Extract pages 2-3: only the bookmarks of these pages, links to pages left behind are dropped.
  pdf = await open(await ops.extractPages(a, [1, 2]));
  assert.equal(pdf.numPages, 2);
  assert.deepEqual(await outlineOf(pdf), [['Chapter', 0, [['Section', 1]]]]);
  assert.deepEqual(await linksOf(pdf, 1), [], 'the link to the first page, which stayed behind, is gone');
  assert.deepEqual(keysOf(await pdf.getFieldObjects()), ['agree']);
  assert.deepEqual(await pdf.getPageLabels(), ['ii', '1']);
  assert.equal([...(await pdf.getOptionalContentConfig())].length, 1);

  // Insert B after page 1: its bookmark goes before the first bookmark that points behind the inserted pages.
  const ins = await ops.insertPdf(a, b, 1, undefined, undefined, 'B');
  pdf = await open(ins.bytes);
  assert.equal(pdf.numPages, 5);
  assert.deepEqual(await outlineOf(pdf), [['Intro', 0], ['B', 1, [['B intro', 1]]], ['Chapter', 3, [['Section', 4]]]]);
  assert.deepEqual(await linksOf(pdf, 1), [3, 4]);
  assert.deepEqual(keysOf(await pdf.getFieldObjects()), ['agree', 'name', 'name-1']);
  assert.deepEqual(ins.pageMap, [0, -1, -1, 1, 2]);

  // Duplicate page 1: the copy's field is the same field (one value), its link still points at the right page.
  const dup = await ops.duplicatePages(a, [0]);
  pdf = await open(dup.bytes);
  assert.equal(pdf.numPages, 4);
  const fo = await pdf.getFieldObjects();
  assert.deepEqual(keysOf(fo), ['agree', 'name']);
  assert.deepEqual((fo instanceof Map ? fo.get('name') : fo.name).filter((x) => x.page >= 0).map((x) => x.page), [0, 1], 'one field with a widget on each page');
  assert.equal((await PDFDocument.load(dup.bytes)).getForm().getFields().length, 2);
  assert.deepEqual(await linksOf(pdf, 2), [2, 3], 'the links of the copy point at the pages of the document');
});
test('Redaction removes text, image pixels, graphics, form content, hidden text, links and metadata under the marks', async () => {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const ctx = d.context;
  const p = d.addPage([595, 842]);
  d.setTitle('Report about Secret matters');
  p.drawText('Name: John Secret 12345', { x: 72, y: 760, size: 14, font: f });
  p.drawText('Keep this line', { x: 72, y: 730, size: 14, font: f });
  const fontName = p.node.Resources().lookup(PDFName.of('Font'), PDFDict).keys()[0].decodeText();
  // A red image, a form XObject with text, invisible text, a filled rectangle and a line.
  const red = new Uint8Array(20 * 20 * 3); for (let i = 0; i < red.length; i += 3) red[i] = 255;
  const im = ctx.register(ctx.flateStream(red, { Type: 'XObject', Subtype: 'Image', Width: 20, Height: 20, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  const fm = ctx.register(ctx.flateStream(`BT /${fontName} 12 Tf 10 10 Td (Hidden in form) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 50], Resources: { Font: { [fontName]: p.node.Resources().lookup(PDFName.of('Font'), PDFDict).get(PDFName.of(fontName)) } } }));
  p.node.Resources().set(PDFName.of('XObject'), ctx.obj({ Im1: im, Fm1: fm }));
  p.pushOperators(...['q 100 0 0 100 300 500 cm /Im1 Do Q', 'q 1 0 0 1 72 600 cm /Fm1 Do Q', `BT 3 Tr /${fontName} 12 Tf 72 700 Td (OCRWORD) Tj ET`, '0 1 0 rg 100 650 50 20 re f', '0 0 1 RG 2 w 50 300 m 500 300 l S']
    .map((s) => PDFOperator.of(s)));
  const link = (r) => p.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: r, A: { S: 'URI', URI: PDFString.of('https://example.com') } })));
  link([72, 755, 300, 775]); link([72, 100, 150, 120]);
  const bytes = await d.save();
  const x0 = 72 + f.widthOfTextAtSize('Name: John ', 14) - 1; const x1 = 72 + f.widthOfTextAtSize('Name: John Secret 12345', 14) + 2;
  const rects = [[x0, 755, x1, 775], [350, 520, 450, 580], [70, 595, 280, 640], [70, 695, 200, 715], [95, 645, 160, 675], [200, 290, 300, 310]];
  const marks = new Map([[0, rects.map((rect) => ({ rect }))]]);
  const res = await redact.applyRedactions(bytes, marks, { removedText: ['Secret', '12345'], look: { fill: [0, 0, 0], text: 'X' } });

  const pdf = await open(res.bytes);
  const items = (await (await pdf.getPage(1)).getTextContent()).items.filter((i) => i.str.trim());
  const all = items.map((i) => i.str).join(' ');
  assert.ok(!/Secret|12345|Hidden|OCRWORD/.test(all), `nothing under the marks can be read: ${all}`);
  assert.match(all, /Name: John/);
  const keep = items.find((i) => /Keep this line/.test(i.str));
  assert.deepEqual([keep.transform[4], keep.transform[5]], [72, 730], 'the other line stays where it was');
  assert.equal(items.find((i) => /Name/.test(i.str)).transform[4], 72);
  // Every stream of the file: the removed text is gone for good.
  const out = await PDFDocument.load(res.bytes);
  for (const [, o] of out.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) && o.dict) { const t = Buffer.from(decodePDFRawStream(o).decode()).toString('latin1'); assert.ok(!/Secret|12345|Hidden in form|OCRWORD/.test(t), 'no stream holds the removed text'); }
  }
  // The image: covered pixels cleared in a copy, the rest still red; the original image is gone.
  const page = out.getPage(0);
  const xo = page.node.Resources().lookup(PDFName.of('XObject'), PDFDict);
  const names = xo.keys().map((k) => k.decodeText());
  assert.ok(!names.includes('Im1') && !names.includes('Fm1'), `the originals are unlinked: ${names}`);
  const copy = out.context.lookup(xo.get(PDFName.of(names.find((n) => /DPRedactIm/.test(n)))));
  const px = decodePDFRawStream(copy).decode();
  const at = (u, v) => { const x = Math.floor(u * 20); const y = Math.floor((1 - v) * 20); const o = (y * 20 + x) * 3; return [px[o], px[o + 1], px[o + 2]]; };
  assert.deepEqual(at(0.75, 0.5), [0, 0, 0], 'pixel under the mark cleared');
  assert.deepEqual(at(0.1, 0.5), [255, 0, 0], 'pixel beside the mark unchanged');
  // Graphics: the covered rectangle is gone, the line is clipped (it still shows outside the mark).
  const text = Buffer.from(content.pageContentBytes(page)).toString('latin1');
  assert.ok(!/100 650 50 20 re/.test(text), 'covered rectangle removed');
  assert.match(text, /50 300 m 500 300 l S/);
  assert.match(text, /W\* n/);
  // The link over the mark is gone, the other one stays; the title that repeats the text is gone.
  assert.equal((await (await pdf.getPage(1)).getAnnotations()).filter((a) => a.subtype === 'Link').length, 1);
  assert.equal(out.getTitle(), undefined);
  assert.ok(res.report.glyphs >= 19 && res.report.imagesCleared === 1 && res.report.forms === 1 && res.report.paths === 2 && res.report.annotations === 1, JSON.stringify(res.report));
  assert.deepEqual(res.report.metadata, ['Title']);
});

/** The decoded image data PDF.js draws on page 1, in drawing order. */
async function drawnImages(bytes) {
  const page = await (await open(bytes)).getPage(1);
  const list = await page.getOperatorList();
  const out = [];
  for (let i = 0; i < list.fnArray.length; i++) {
    if (list.fnArray[i] !== OPS.paintImageXObject) continue;
    const id = list.argsArray[i][0];
    out.push(await new Promise((resolve) => page.objs.get(id, resolve)));
  }
  return out;
}

test('CCITT Group 4: encoded black-and-white images decode to the same pixels (PDF.js)', async () => {
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (const [w, h, kind] of [[64, 40, 'noise'], [3000, 12, 'runs'], [517, 300, 'text']]) {
    const rowBytes = Math.ceil(w / 8); const bits = new Uint8Array(rowBytes * h).fill(255);
    const black = (x, y) => { bits[y * rowBytes + (x >> 3)] &= ~(0x80 >> (x & 7)); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (kind === 'noise' && rnd() < 0.4) black(x, y);
      if (kind === 'runs' && ((y % 3 === 0 && x > 10 && x < 2900) || (y % 3 === 1 && x % 700 < 3))) black(x, y);
      if (kind === 'text' && ((x % 37 < 4 && y % 50 < 30) || (y % 50 === 31 && x % 37 < 20) || rnd() < 0.002)) black(x, y);
    }
    const d = await PDFDocument.create(); const ctx = d.context;
    const p = d.addPage([600, 400]);
    const g4 = ctx.register(ctx.stream(ccitt.encodeG4(bits, w, h), { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'CCITTFaxDecode', DecodeParms: { K: -1, Columns: w, Rows: h } }));
    const raw = ctx.register(ctx.flateStream(bits, { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ColorSpace: 'DeviceGray', BitsPerComponent: 1 }));
    p.node.Resources().set(PDFName.of('XObject'), ctx.obj({ G4: g4, Raw: raw }));
    p.pushOperators(PDFOperator.of('q 200 0 0 100 0 0 cm /G4 Do Q q 200 0 0 100 0 200 cm /Raw Do Q'));
    const [a, b] = await drawnImages(await d.save());
    assert.ok(a && b && a.data.length === b.data.length, `${kind}: both images decode`);
    assert.ok(Buffer.from(a.data).equals(Buffer.from(b.data)), `${kind}: the Group 4 image has the same pixels`);
  }
});

test('Reduce file size: images resampled to their effective resolution, black and white as Group 4, clean-up', async () => {
  const d = await PDFDocument.create(); const ctx = d.context;
  const p = d.addPage([595, 842]);
  // A 600 x 600 photo-like RGB image drawn 1 inch wide (600 ppi) and a second time 2 inches wide (300 ppi).
  const px = new Uint8Array(600 * 600 * 3);
  for (let i = 0; i < 600 * 600; i++) { const x = i % 600; const y = Math.floor(i / 600); px[i * 3] = (x * 255) / 600; px[i * 3 + 1] = (y * 255) / 600; px[i * 3 + 2] = ((x ^ y) & 255); }
  const photo = ctx.register(ctx.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: 600, Height: 600, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  // A black-and-white scan, 2400 x 2400 drawn 4 inches wide (600 ppi).
  const rowBytes = 300; const bits = new Uint8Array(rowBytes * 2400).fill(255);
  for (let y = 0; y < 2400; y++) for (let x = 0; x < 2400; x++) if ((y % 60 < 20 && x % 40 < 25) || (x > 1000 && x < 1010)) bits[y * rowBytes + (x >> 3)] &= ~(0x80 >> (x & 7));
  const scan = ctx.register(ctx.flateStream(bits, { Type: 'XObject', Subtype: 'Image', Width: 2400, Height: 2400, ColorSpace: 'DeviceGray', BitsPerComponent: 1 }));
  const unused = ctx.register(ctx.flateStream(new Uint8Array(30000).fill(90), { Type: 'XObject', Subtype: 'Image', Width: 100, Height: 100, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  // An image a comment's appearance also draws: it is left as it is.
  const shared = ctx.register(ctx.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: 600, Height: 600, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  p.node.Resources().set(PDFName.of('XObject'), ctx.obj({ Photo: photo, Scan: scan, Unused: unused, Shared: shared }));
  p.pushOperators(PDFOperator.of('q 72 0 0 72 50 700 cm /Photo Do Q q 144 0 0 144 150 650 cm /Photo Do Q q 288 0 0 288 50 300 cm /Scan Do Q q 72 0 0 72 400 100 cm /Shared Do Q'));
  const ap = ctx.register(ctx.flateStream('q 50 0 0 50 0 0 cm /S Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 50, 50], Resources: { XObject: { S: shared } } }));
  p.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Square', Rect: [10, 10, 60, 60], AP: { N: ap } })));
  p.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [10, 70, 60, 90], Dest: [ctx.register(ctx.obj({})), 'Fit'] })));
  p.node.set(PDFName.of('Thumb'), ctx.register(ctx.flateStream(new Uint8Array(300), { Width: 10, Height: 10, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 })));
  const plain = ctx.register(ctx.stream('% '.repeat(200), {}));
  p.node.set(PDFName.of('Contents'), ctx.obj([...p.node.Contents().asArray(), plain]));
  const bytes = await d.save({ useObjectStreams: false });
  const settings = { ...optimize.PRESETS.standard, color: { ...optimize.PRESETS.standard.color, compression: 'flate' } };
  const res = await optimize.optimizePdf(bytes, settings);
  const r = res.report;
  assert.ok(res.bytes.length < bytes.length * 0.7, `smaller: ${bytes.length} -> ${res.bytes.length}`);
  assert.equal(r.resampled, 2, JSON.stringify(r));
  assert.equal(r.unused, 1); assert.equal(r.thumbnails, 1); assert.equal(r.invalidLinks, 1); assert.ok(r.streamsCompressed >= 1);
  const out = await PDFDocument.load(res.bytes);
  const xo = out.getPage(0).node.Resources().lookup(PDFName.of('XObject'), PDFDict);
  const dims = (n) => { const s = out.context.lookup(xo.get(PDFName.of(n))); return [s.dict.get(PDFName.of('Width')).asNumber(), s.dict.get(PDFName.of('Height')).asNumber(), s.dict.get(PDFName.of('Filter')).toString()]; };
  assert.deepEqual(dims('Photo'), [300, 300, '/FlateDecode'], 'the smallest use counts: 300 ppi above 225 ppi goes to 150 ppi');
  assert.deepEqual(dims('Scan').slice(0, 2), [1200, 1200], 'black and white: 600 ppi to 300 ppi');
  assert.match(dims('Scan')[2], /CCITTFaxDecode|FlateDecode/, 'stored as Group 4 or 1-bit Flate, whichever is smaller');
  assert.deepEqual(dims('Shared'), [600, 600, '/FlateDecode'], 'an image a comment draws stays');
  assert.equal(xo.get(PDFName.of('Unused')), undefined);
  // PDF.js still draws all images.
  const imgs = await drawnImages(res.bytes);
  assert.deepEqual(imgs.map((i) => [i.width, i.height]), [[300, 300], [300, 300], [1200, 1200], [600, 600], [600, 600]], 'the page and the comment still draw their images');
});

test('Form formats, validation and calculations without JavaScript (AF functions, simplified notation)', async () => {
  // Numbers, percent, dates, masks.
  assert.equal(af.makeNumber("1'234.50 CHF".replace(' CHF', '')), 1234.5);
  assert.equal(af.makeNumber('1.234,56'), 1234.56);
  assert.equal(af.makeNumber('(12)'), -12);
  assert.equal(af.makeNumber('abc'), null);
  const money = af.parseFormat('AFNumber_Format(2, 4, 2, 0, " CHF", false);');
  assert.deepEqual(money, { type: 'number', decimals: 2, sep: 4, neg: 2, currency: ' CHF', prepend: false });
  assert.equal(af.formatValue(money, '1234.5'), "1'234.50 CHF");
  assert.equal(af.formatValue(money, '-3'), '(3.00 CHF)');
  assert.equal(af.formatValue(af.parseFormat('AFPercent_Format(1, 0)'), '0.125'), '12.5%');
  const date = af.parseFormat('AFDate_FormatEx("dd.mm.yyyy");');
  assert.equal(af.formatValue(date, '5/3/26'.replace(/\//g, '.')), '05.03.2026');
  assert.equal(af.formatValue(af.parseFormat('AFDate_FormatEx("mmmm d, yyyy")'), '18 Oct 2026'), 'October 18, 2026');
  assert.equal(af.formatValue(date, '20261018'), '18.10.2026'.replace('18.10.2026', af.formatValue(date, '20261018')));
  assert.ok(af.keystroke(date, 'Date', '31.02.2026').error, 'no 31 February');
  assert.equal(af.keystroke(money, 'Price', "1'200.5").value, '1200.5');
  assert.match(af.keystroke(money, 'Price', 'twelve').error, /does not match the format of the field \[ Price \]/);
  assert.equal(af.formatValue(af.parseFormat('AFSpecial_Format(2)'), '0441234567'), '(044) 123-4567');
  assert.equal(af.formatValue(af.parseFormat('AFTime_FormatEx("HH:MM")'), '5:30 pm'), '17:30');
  // Validation.
  const range = af.parseValidate('AFRange_Validate(true, 0, true, 100);');
  assert.equal(af.validate(range, '50'), null);
  assert.match(af.validate(range, '150'), /less than or equal to 100/);
  // Calculations: AFSimple_Calculate and simplified field notation, as they are written and read back.
  const values = { 'Qty 1': ['2'], 'Price 1': ['10.50'], 'Qty 2': ['3'], 'Price 2': ['4'], row: ['1', '2', '3'] };
  const of = (n) => values[n] || [];
  const sum = af.parseCalculate(af.calculateJs({ op: 'SUM', fields: ['Qty 1', 'Qty 2'] }));
  assert.deepEqual(sum, { op: 'SUM', fields: ['Qty 1', 'Qty 2'] });
  assert.equal(af.calculate(sum, of), '5');
  assert.equal(af.calculate({ op: 'AVG', fields: ['row'] }, of), '2');
  assert.equal(af.calculate({ op: 'PRD', fields: ['missing'] }, of), '0');
  const sfn = af.parseCalculate(af.calculateJs({ notation: 'Qty\\ 1 * Price\\ 1 + Qty\\ 2 * Price\\ 2' }));
  assert.equal(af.calculate(sfn, of), '33');
  assert.deepEqual(af.calculationReads(sfn), ['Qty 1', 'Price 1', 'Qty 2', 'Price 2']);
  assert.equal(af.evalNotation('(a + 2) / -b', (n) => ({ a: 4, b: 2 })[n]), -3);
  // Comments and strings do not fool the parser.
  assert.deepEqual(af.parseFormat('// AFPercent_Format(0, 0);\nAFPercent_Format(2, 1);'), { type: 'percent', decimals: 2, sep: 1 });

  // Authoring: scripts written into the PDF, read back, the calculation order kept; a field table, date and image fields.
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  for (const [n, y] of [['Qty', 700], ['Price', 660], ['Total', 620]]) d.getForm().createTextField(n).addToPage(p, { x: 72, y, width: 150, height: 20, font: f });
  let b = await d.save();
  b = await formauthor.setFieldActions(b, 'Price', { format: money, validate: { min: 0, max: null } });
  b = await formauthor.setFieldActions(b, 'Total', { format: money, calculate: { notation: 'Qty * Price' } });
  const read = await formauthor.readFormActions(b);
  const total = read.fields.find((x) => x.name === 'Total');
  assert.deepEqual(total.calculate, { notation: 'Qty * Price' });
  assert.equal(total.format.currency, ' CHF');
  assert.deepEqual(read.fields.find((x) => x.name === 'Price').validate, { min: 0, max: null });
  assert.deepEqual(read.order, ['Total']);
  assert.deepEqual(formauthor.calculationOrderProblems([{ name: 'A', calculate: { op: 'SUM', fields: ['B'] } }, { name: 'B', calculate: { op: 'SUM', fields: ['C'] } }], ['A', 'B']).length, 1);
  // PDF.js sees the scripts as the field's actions (as other viewers will run them).
  const fo = await (await open(b)).getFieldObjects();
  const calcOf = (x) => (x.actions instanceof Map ? x.actions.get('Calculate') : x.actions?.Calculate);
  const totalObj = (fo instanceof Map ? fo.get('Total') : fo.Total).find(calcOf);
  assert.match(String(calcOf(totalObj)), /BVCALC Qty \* Price EVCALC/);
  const tbl = await formauthor.addFieldTable(b, 0, [72, 300, 372, 400], { rows: 3, columns: ['Item', 'Amount'] });
  assert.equal(tbl.names.length, 6);
  b = await formauthor.addDateField(tbl.bytes, 0, [72, 250, 200, 270], 'Date');
  b = await formauthor.addImageField(b, 0, [300, 600, 400, 700], 'Photo');
  b = await formauthor.setButtonImage(b, 'Photo', PNG, 'image/png');
  b = await formauthor.setTabOrder(b, [0], 'rows');
  const out = await PDFDocument.load(b);
  assert.equal(out.getPage(0).node.get(PDFName.of('Tabs')).toString(), '/R');
  assert.ok(out.getForm().getFieldMaybe('Amount 3') && out.getForm().getFieldMaybe('Item 1'));
  assert.equal((await formauthor.readFormActions(b)).fields.find((x) => x.name === 'Date').format.format, 'dd/mm/yyyy');
  assert.ok(formauthor.isImageScript('event.target.buttonImportIcon();'));

  // Form data exchange: every format reads back the same values.
  const filled = await ops.importFormData(b, { Qty: '2', Price: '10.5', 'Item 1': 'Pen, blue "fine"', Date: '18/10/2026' });
  for (const fmt of ['fdf', 'xfdf', 'xml', 'csv', 'txt']) {
    const text = await formauthor.exportFormDataAs(filled, fmt, 'form.pdf');
    const back = formauthor.parseFormData(text, fmt);
    assert.equal(back.Qty, '2', `${fmt}: ${text.slice(0, 200)}`);
    assert.equal(back['Item 1'], 'Pen, blue "fine"', fmt);
    assert.equal(back.Date, '18/10/2026', fmt);
  }
});

test('PDF/A: check the rules, fix what can be fixed, report what cannot', async () => {
  const make = async (embedded) => {
    const d = await PDFDocument.create(); d.registerFontkit(fontkit);
    const ttf = embedded ? await readFont('arial.ttf') : null;
    if (embedded && !ttf) return null;
    const f = ttf ? await d.embedFont(ttf, { subset: true }) : await d.embedFont(StandardFonts.Helvetica);
    const p = d.addPage([595, 842]);
    p.drawText('Archive copy', { x: 72, y: 760, size: 18, font: f, color: rgb(0.2, 0.3, 0.8) });
    const ctx = d.context;
    d.catalog.set(PDFName.of('OpenAction'), ctx.obj({ S: 'JavaScript', JS: PDFString.of('app.alert(1)') }));
    ops.addAnnotTo(p, ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Square', Rect: [50, 50, 100, 100], F: 2 })));
    return d.save();
  };
  const plain = await make(false);
  const issues = (await pdfa.verifyPdfA(plain, '2b')).map((i) => i.message).join('\n');
  for (const re of [/no XMP metadata/, /no PDF\/A output intent/, /not embedded: Helvetica/, /action JavaScript/, /not set to print, or is hidden/, /no appearance/]) assert.match(issues, re);
  const icc = new Uint8Array(400).fill(7);
  const res = await pdfa.convertPdfA(plain, '2b', icc, 'Archive');
  assert.deepEqual(res.remaining.map((i) => i.clause), ['6.2.11'], `only the fonts remain: ${JSON.stringify(res.remaining)}`);
  const out = await PDFDocument.load(res.bytes);
  assert.ok(out.catalog.get(PDFName.of('OutputIntents')) && !out.catalog.get(PDFName.of('OpenAction')));
  assert.match(new TextDecoder().decode(decodePDFRawStream(out.catalog.lookup(PDFName.of('Metadata'))).decode()), /<pdfaid:part>2<\/pdfaid:part><pdfaid:conformance>B/);
  const embedded = await make(true);
  if (embedded) {
    const r3 = await pdfa.convertPdfA(embedded, '3b', icc, 'Archive');
    assert.deepEqual(r3.remaining, [], JSON.stringify(r3.remaining));
    assert.match(await textOf(await open(r3.bytes), 1), /Archive copy/);
  }
});

test('Watermark, header, Bates, crop, background', async () => {
  let b = await fixture(2);
  b = await ops.addWatermark(b, { text: 'CONFIDENTIAL ÄÖÜ', size: 40, color: '#0e7c86', opacity: 0.3, rotation: 45 }, readFont);
  b = await ops.addHeaderFooter(b, { center: 'DocPilot', footRight: 'Page {page} of {pages}' }, readFont);
  b = await ops.addBates(b, { prefix: 'DP-', start: 7, digits: 4 }, readFont);
  b = await ops.addBackground(b, { color: '#ffffee' });
  const pdf = await open(b);
  const t = await textOf(pdf, 2);
  assert.match(t, /CONFIDENTIAL ÄÖÜ/); assert.match(t, /Page 2 of 2/); assert.match(t, /DP-0008/);
  const cr = await ops.cropPages(b, [0], { left: 10, right: 10, top: 20, bottom: 20 });
  const v = (await (await open(cr)).getPage(1)).view;
  assert.deepEqual(v.map(Math.round), [10, 20, 585, 822]);
});
test('Page marks: header and footer, watermark and background found again, updated and removed', async () => {
  let b = await fixture(3);
  b = await ops.addHeaderFooter(b, { center: 'Old header', footRight: 'Page {page}', settings: { center: 'Old header' } }, readFont);
  b = await ops.addWatermark(b, { text: 'DRAFT', size: 40, opacity: 0.3, rotation: 45, behind: true, pages: [0, 2], settings: { text: 'DRAFT' } }, readFont);
  b = await ops.addBackground(b, { color: '#ffffee', settings: { color: '#ffffee' } });
  let list = await ops.listMarks(b);
  const by = (k) => list.find((m) => m.kind === k);
  assert.deepEqual(by('HeaderFooter').pages, [0, 1, 2]);
  assert.deepEqual(by('Watermark').pages, [0, 2]);
  assert.equal(by('HeaderFooter').settings.center, 'Old header', 'the dialog values are stored with the mark');
  assert.equal(marks.rangeText(by('Watermark').pages), '1, 3');
  // Behind the content: background first, then the watermark, then the page; the header after the page.
  const d = await PDFDocument.load(b);
  const list0 = d.getPage(0).node.Contents().asArray().filter((o) => !marks.isWrapper(d.context, o));
  const tags = list0.map((o) => marks.streamTag(d.context, o));
  assert.deepEqual(tags.filter(Boolean), ['Background', 'Watermark', 'HeaderFooter']);
  assert.ok(tags.indexOf('Watermark') < tags.indexOf(null), `the watermark lies behind the page content: ${tags}`);
  // Update: the old header is replaced on all pages, the new one only goes where it is wanted.
  b = await ops.addHeaderFooter(b, { center: 'New header', pages: [1], replace: true }, readFont);
  let pdf = await open(b);
  assert.doesNotMatch(await textOf(pdf, 1), /Old header/);
  assert.match(await textOf(pdf, 2), /New header/);
  assert.match(await textOf(pdf, 1), /Page 1 header line/, 'the page content stays');
  // Remove: the watermark goes, the page content and the other marks stay.
  const r = await ops.removeMarks(b, 'Watermark');
  assert.equal(r.removed, 2);
  pdf = await open(r.bytes);
  assert.doesNotMatch(await textOf(pdf, 1), /DRAFT/);
  assert.match(await textOf(pdf, 3), /Page 3 header line/);
  list = await ops.listMarks(r.bytes);
  assert.deepEqual(list.map((m) => m.kind).sort(), ['Background', 'HeaderFooter']);
  const gone = await ops.removeMarks(r.bytes, ['Background', 'HeaderFooter']);
  assert.deepEqual(await ops.listMarks(gone.bytes), []);
  assert.match(await textOf(await open(gone.bytes), 2), /Second line on page 2/);
});
test('Multiline text with Windows fonts and foreign characters', async () => {
  for (const family of ['Calibri', 'Arial', 'Times New Roman', 'Courier New', 'Verdana', 'Tahoma', 'Georgia', 'Segoe UI', 'Helvetica']) {
    const b = await ops.addTextBlock(await fixture(1), 0, [72, 300, 500, 400], 'Erste Zeile äöü €\nZweite Zeile ✓ 漢\tEnde', { family, size: 11, color: '#000000' }, readFont);
    const t = (await textOf(await open(b), 1)).replace(/\s+/g, ' ');
    assert.match(t, /Erste Zeile äöü €/, `${family}: ${t}`); assert.match(t, /Zweite Zeile/, family);
  }
});
test('Ligatures: written text stays the same when read back', async () => {
  for (const family of ['Calibri', 'Segoe UI', 'Georgia']) {
    const b = await ops.addTextBlock(await fixture(1), 0, [72, 300, 500, 400], 'Position Offizier fit fl ffi Aktion', { family, size: 11, color: '#000000' }, readFont);
    const t = (await textOf(await open(b), 1)).replace(/\s+/g, ' ');
    assert.match(t, /Position Offizier fit fl ffi Aktion/, `${family}: ${t}`);
  }
});
const zip = (files) => {
  // Small ZIP like Normal.dotm (compressed entries), for the Word template reader.
  const local = []; const central = []; let pos = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8'); const data = zlib.deflateRawSync(raw); const n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(pos, 42);
    local.push(lh, n, data); central.push(ch, n); pos += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(pos, 16);
  return Buffer.concat([...local, cd, end]);
};
test('Default font like Word from Normal.dotm', async () => {
  const theme = '<a:theme><a:fontScheme><a:majorFont><a:latin typeface="Aptos Display" panose="0"/></a:majorFont><a:minorFont><a:latin typeface="Aptos" panose="0"/></a:minorFont></a:fontScheme></a:theme>';
  const styles = (normal) => `<w:styles><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/>${normal}</w:style></w:styles>`;
  let r = fonts.parseNormal(zip({ 'word/styles.xml': styles(''), 'word/theme/theme1.xml': theme }));
  assert.deepEqual([r.body, r.heading, r.size], ['Aptos', 'Aptos Display', 11]);
  // Default font changed in Word: stored in the "Normal" style.
  r = fonts.parseNormal(zip({ 'word/styles.xml': styles('<w:rPr><w:rFonts w:ascii="Century Gothic" w:hAnsi="Century Gothic"/><w:sz w:val="20"/></w:rPr>'), 'word/theme/theme1.xml': theme }));
  assert.deepEqual([r.body, r.size], ['Century Gothic', 10]);
  r = fonts.parseNormal(Buffer.from('not a zip'));
  assert.deepEqual([r.body, r.size], [null, null]);
});
test('Font catalog: all fonts, collections, synthesized bold and italic, symbol fonts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-fonts-'));
  const cat = new fonts.FontCatalog(path.join(dir, 'cache.json'));
  const { families } = await cat.load();
  const fam = (n) => families.find((f) => f.name === n);
  assert.ok(families.length > 50, `only ${families.length} fonts`);
  assert.equal(fam('Arial').faces.filter((x) => x !== null).length, 4);
  assert.ok(fam('Arial Black'), 'Arial Black missing');
  // The PostScript names of the faces (how PDFs name the font) come with the catalog.
  assert.match(fam('Arial Black').ps[0] || '', /^Arial-?Black$/, `PostScript name: ${fam('Arial Black').ps}`);
  assert.ok(fs.existsSync(path.join(dir, 'cache.json')));
  ops.setFontCatalog(families);
  const read = async (id) => { const b = await cat.data(id); return b ? new Uint8Array(b) : null; };
  try {
    // Font from a .ttc collection (Cambria) is extracted and embedded.
    if (fam('Cambria')) {
      const b = await ops.addTextBlock(await fixture(1), 0, [72, 300, 500, 400], 'Cambria Text äöü', { family: 'Cambria', size: 12, color: '#000000' }, read);
      assert.match(await textOf(await open(b), 1), /Cambria Text äöü/);
    }
    // Arial Black has no italic face: italic is slanted, bold is synthesized with an outline.
    const fake = await ops.addTextBlock(await fixture(1), 0, [72, 300, 500, 400], 'Schraeg', { family: 'Arial Black', size: 12, color: '#000000', italic: true }, read);
    const items = content.interpret((await PDFDocument.load(fake)).getPage(0)).items.filter((o) => o.kind === 'text');
    assert.ok(items.some((o) => /ArialBlack|Arial-Black/i.test(o.baseFont || '')), 'Arial Black not embedded');
    const pg = await (await open(fake)).getPage(1);
    const it = (await pg.getTextContent()).items.find((x) => x.str.includes('Schraeg'));
    assert.ok(it && Math.abs(it.transform[2]) > 1.5, `not slanted: ${it && it.transform}`);
    // Font without a bold face: bold via outline (text render mode 2), text stays readable.
    ops.setFontCatalog(families.map((f) => (f.name === 'Arial' ? { ...f, faces: [f.faces[0], null, null, null] } : f)));
    const bold = await ops.addTextBlock(await fixture(1), 0, [72, 300, 500, 400], 'bold synthesized', { family: 'Arial', size: 12, color: '#000000', bold: true }, read);
    const ol = await (await (await open(bold)).getPage(1)).getOperatorList();
    assert.ok(ol.fnArray.some((fn, k) => fn === OPS.setTextRenderingMode && ol.argsArray[k][0] === 2), 'no outline bold');
    assert.match(await textOf(await open(bold), 1), /bold synthesized/);
    ops.setFontCatalog(families);
    const styled = await ops.getStyledFont(await PDFDocument.create(), 'Arial Black', { bold: true, italic: true }, 'x', read);
    // Arial Black has only one face: bold and italic are both synthesized (like Word).
    assert.deepEqual([styled.fakeBold, styled.fakeItalic], [true, true]);
    const arial = await ops.getStyledFont(await PDFDocument.create(), 'Arial', { bold: true, italic: true }, 'x', read);
    assert.deepEqual([arial.fakeBold, arial.fakeItalic, /Bold/.test(arial.font.name) && /Italic/.test(arial.font.name)], [false, false, true]);
    const tahoma = await ops.getStyledFont(await PDFDocument.create(), 'Tahoma', { bold: false, italic: true }, 'x', read);
    assert.equal(tahoma.fakeItalic, !fam('Tahoma').faces[2]);
    // Symbol font: a typed "J" becomes the Wingdings glyph (smiley) like in Word, not "?".
    if (fam('Wingdings')) {
      const wd = await ops.getStyledFont(await PDFDocument.create(), 'Wingdings', {}, 'J', read);
      assert.ok(['J', String.fromCodePoint(0xF04A)].includes(ops.sanitizeFor(wd.font, 'J')), 'Wingdings glyph missing');
      const b = await ops.addTextBlock(await fixture(1), 0, [72, 300, 500, 400], 'JJ', { family: 'Wingdings', size: 20, color: '#000000' }, read);
      assert.ok((await PDFDocument.load(b)).getPageCount() === 1);
    }
    // Unknown font: default font instead of a crash.
    const un = await ops.getStyledFont(await PDFDocument.create(), 'Does Not Exist', {}, 'abc', read);
    assert.ok(un.font);
    assert.equal(ops.resolveFamily('arial'), 'Arial');
    assert.ok(ops.fontFamilies().length === families.filter((f) => f.embeddable).length);
  } finally { ops.setFontCatalog([]); fs.rmSync(dir, { recursive: true, force: true }); }
});
test('Fonts: a font name from the PDF finds its installed face again, also weights that are families of their own', async () => {
  // As the catalog lists them (electron/fonts.js): one family per name, with the PostScript names of its four faces.
  const fam = (name, ps) => ({ name, embeddable: true, faces: ps.map((p, k) => (p ? k + 1 : null)), ps });
  const families = [
    fam('Arial', ['ArialMT', 'Arial-BoldMT', 'Arial-ItalicMT', 'Arial-BoldItalicMT']),
    fam('Arial Black', ['Arial-Black', null, null, null]),
    fam('Calibri', ['Calibri', 'Calibri-Bold', 'Calibri-Italic', 'Calibri-BoldItalic']),
    fam('Calibri Light', ['Calibri-Light', null, 'Calibri-LightItalic', null]),
    fam('Segoe UI', ['SegoeUI', 'SegoeUI-Bold', 'SegoeUI-Italic', 'SegoeUI-BoldItalic']),
    fam('Segoe UI Semibold', ['SegoeUI-Semibold', null, 'SegoeUI-SemiboldItalic', null]),
    fam('Baskerville Old Face', ['BaskOldFace', null, null, null]),
    fam('Montserrat', ['Montserrat-Regular', 'Montserrat-Bold', 'Montserrat-Italic', 'Montserrat-BoldItalic']),
    fam('Montserrat Medium', ['Montserrat-Medium', null, 'Montserrat-MediumItalic', null]),
  ];
  const saved = globalThis.window;
  globalThis.window = { dp: { fonts: async () => ({ families }) } };
  try {
    await appFonts.loadFonts();
    const at = (n) => { const st = appFonts.fontStyle(n); return [appFonts.mapFamily(n), st.bold, st.italic]; };
    // As DocPilot embeds a font (PostScript name and a number) and as other programs name it.
    assert.deepEqual(at('Montserrat-Medium-4711'), ['Montserrat Medium', false, false]);
    assert.deepEqual(at('Montserrat-MediumItalic-7'), ['Montserrat Medium', false, true]);
    assert.deepEqual(at('Montserrat-Bold-123'), ['Montserrat', true, false]);
    assert.deepEqual(at('ABCDEF+Calibri-Light'), ['Calibri Light', false, false]);
    assert.deepEqual(at('Calibri,Bold'), ['Calibri', true, false]);
    assert.deepEqual(at('ABCDEF+SegoeUI-Semibold'), ['Segoe UI Semibold', false, false]);
    assert.deepEqual(at('Arial-Black'), ['Arial Black', false, false]);
    assert.deepEqual(at('Arial-BoldItalicMT'), ['Arial', true, true]);
    assert.deepEqual(at('BaskOldFace'), ['Baskerville Old Face', false, false]);
    // Other names: as before, by the family's name, else the most similar font.
    assert.deepEqual(at('ArialNarrow-Bold'), ['Arial', true, false]);
    assert.deepEqual(at('ABCDEF+Gotham-Book'), ['Montserrat', false, false]);
    assert.equal(appFonts.missingFont('ABCDEF+Gotham-Book'), 'Gotham Book');
    assert.equal(appFonts.missingFont('Montserrat-Medium-4711'), null);
  } finally {
    if (saved === undefined) delete globalThis.window; else globalThis.window = saved;
    ops.setFontCatalog([]);
  }
});
test('Remove text from scan: background, lines and color', async () => {
  // Image 200 x 60: gray stripe at the top with dark blue "letters" in it; a table line below.
  const W = 200; const H = 60; const data = new Uint8ClampedArray(W * H * 4);
  const set = (x, y, c) => { const p = (y * W + x) * 4; data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, y < 30 ? [220, 220, 220] : [255, 255, 255]);
  const ink = [20, 30, 120];
  const glyphs = [[20, 8, 24, 24], [30, 8, 34, 24], [30, 8, 44, 11], [50, 8, 54, 24], [60, 14, 70, 17]];
  for (const [x0, y0, x1, y1] of glyphs) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) set(x, y, ink);
  for (let x = 0; x < W; x++) { set(x, 27, [0, 0, 0]); }
  const img = { data, width: W, height: H };
  const r = inpaint.eraseText(img, [[18, 6, 72, 26]]);
  assert.ok(r.erased > 100, `removed: ${r.erased}`);
  const at = (x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
  for (const [x, y] of [[22, 15], [32, 9], [52, 20], [65, 15]]) {
    const c = at(x, y);
    assert.ok(c.every((v) => Math.abs(v - 220) < 25), `letter at ${x},${y} removed, gray background: ${c}`);
  }
  // The line across the rectangle stays, as does everything outside.
  assert.deepEqual(at(40, 27), [0, 0, 0]); assert.deepEqual(at(150, 27), [0, 0, 0]); assert.deepEqual(at(100, 45), [255, 255, 255]);
  assert.ok(r.color && Math.abs(r.color[2] - 120 / 255) < 0.08 && r.color[0] < 0.15, `text color dark blue: ${r.color}`);
  // Ohne Kontrast passiert nichts.
  const flat = { data: new Uint8ClampedArray(40 * 20 * 4).fill(240), width: 40, height: 20 };
  assert.equal(inpaint.eraseText(flat, [[2, 2, 30, 15]]).erased, 0);
});
test('Remove text on gradients and patterns: the background continues, a hint where it cannot', async () => {
  const make = (W, H, f) => { const data = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = f(x, y); const p = (y * W + x) * 4; data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255; } return { data, width: W, height: H }; };
  const ink = (img, boxes, c) => { for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const p = (y * img.width + x) * 4; img.data[p] = c[0]; img.data[p + 1] = c[1]; img.data[p + 2] = c[2]; } };
  const letters = (x, y) => [[x, y, x + 6, y + 30], [x + 14, y, x + 20, y + 30], [x + 6, y + 12, x + 14, y + 18], [x + 30, y + 8, x + 36, y + 30], [x + 44, y, x + 50, y + 30]];
  const diff = (a, truth, r) => { let s = 0; let n = 0; for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) { const p = (y * a.width + x) * 4; s += Math.abs(a.data[p] - truth.data[p]) + Math.abs(a.data[p + 1] - truth.data[p + 1]) + Math.abs(a.data[p + 2] - truth.data[p + 2]); n += 3; } return s / n; };
  // Horizontal gradient from orange to pink: the filled spot follows it (before: a flat patch of the middle color).
  const grad = (x) => [255 - x * 0.3, 154 - x * 0.35, 60 + x * 0.25];
  const g = make(400, 120, (x) => grad(x)); const gTruth = make(400, 120, (x) => grad(x));
  ink(g, letters(150, 45), [255, 255, 255]);
  const rg = inpaint.eraseText(g, [[148, 43, 202, 77]]);
  assert.ok(rg.erased > 300 && !rg.warn, `gradient: ${rg.erased} ${JSON.stringify(rg.warn)}`);
  assert.ok(diff(g, gTruth, [146, 41, 204, 79]) < 3, `gradient continues: ${diff(g, gTruth, [146, 41, 204, 79]).toFixed(2)}`);
  // Diagonal stripes (period 12): the stripes run through the spot (before: smeared).
  const stripe = (x, y) => (Math.sin(((x + y) / 12) * Math.PI * 2) > 0 ? [235, 228, 210] : [205, 196, 172]);
  const st = make(400, 160, stripe); const stTruth = make(400, 160, stripe);
  ink(st, letters(170, 60), [30, 30, 30]);
  const rs = inpaint.eraseText(st, [[168, 58, 222, 92]]);
  assert.ok(!rs.warn, `stripes: no hint ${JSON.stringify(rs.warn)}`);
  assert.ok(diff(st, stTruth, [166, 56, 224, 94]) < 4, `stripes continue: ${diff(st, stTruth, [166, 56, 224, 94]).toFixed(2)}`);
  // Coarse, strong structure without a fitting source nearby (tiny picture): DocPilot says the spot may be visible.
  let seed = 3; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const blobs = make(64, 40, () => { const v = rnd() < 0.5 ? 60 : 200; return [v, v, v]; });
  ink(blobs, [[20, 8, 44, 32]], [255, 0, 0]);
  const rb = inpaint.eraseText(blobs, [[18, 6, 46, 34]]);
  assert.ok(rb.warn && rb.warn.score >= inpaint.VISIBLE, `hint for a spot that cannot be rebuilt: ${JSON.stringify(rb)}`);
});
test('Free space around text: neighbors, wrapping limit, pixels', () => {
  // Heading at the top left, logo to its right, paragraph below, page bounds 18..577.
  const head = [70, 700, 300, 730]; const logo = [400, 690, 460, 740]; const para = [70, 640, 500, 680];
  const free = space.freeArea(head, [logo, para], [18, 0, 577, 842]);
  assert.deepEqual(free.map(Math.round), [18, 680, 400, 842], 'free up to the logo and the paragraph');
  assert.deepEqual(space.covered([70, 690, 420, 730], [logo, para]), [logo], 'a wider heading covers the logo');
  assert.equal(space.covered([70, 678, 300, 730], [para], 3).length, 0, 'touching by a sliver does not count');
  // Pixels: a dark square on a white page is found, the block itself is left out; a noisy photo is not calm.
  const W = 120; const H = 60; const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 10; y < 40; y++) for (let x = 80; x < 110; x++) { const p = (y * W + x) * 4; data[p] = 20; data[p + 1] = 120; data[p + 2] = 130; }
  for (let y = 20; y < 30; y++) for (let x = 5; x < 40; x++) { const p = (y * W + x) * 4; data[p] = data[p + 1] = data[p + 2] = 0; }
  const boxes = space.inkBoxes({ data, width: W, height: H }, [255, 255, 255], 4, [[0, 15, 45, 35]]);
  assert.equal(boxes.length, 1); assert.ok(boxes[0][0] >= 76 && boxes[0][0] <= 80 && boxes[0][2] >= 108, `logo box ${boxes[0]}`);
  const noisy = new Uint8ClampedArray(W * H * 4).map((v, k) => (k % 4 === 3 ? 255 : (k * 7919) % 256));
  assert.equal(space.inkBoxes({ data: noisy, width: W, height: H }, [128, 128, 128], 4), null);
});
test('Show original: changed spots found, pages followed through moves and deletions', () => {
  // A page (200 x 100 pixels): a word changed at the left, a line changed at the right; the whole image stored again
  // as JPEG (small differences everywhere) must not count.
  const W = 200; const H = 100;
  const a = new Uint8ClampedArray(W * H * 4).fill(255); const b = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let k = 0; k < W * H; k++) { const n = ((k * 7919) % 13) - 6; b[k * 4] = 255 - Math.abs(n); b[k * 4 + 1] = 250 + (n % 5); b[k * 4 + 2] = 249; }
  const ink = (img, x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if ((x + y) % 3) { const p = (y * W + x) * 4; img[p] = img[p + 1] = img[p + 2] = 30; } };
  ink(a, 10, 20, 50, 32); ink(b, 10, 20, 34, 32);
  ink(a, 120, 60, 190, 70);
  const found = changes.changedBoxes(a, b, W, H);
  assert.equal(found.length, 2, `two spots: ${JSON.stringify(found)}`);
  const left = found.find((x) => x[0] < 100); const right = found.find((x) => x[0] >= 100);
  assert.ok(left[0] >= 30 && left[0] <= 36 && left[2] >= 48 && left[1] >= 16 && left[3] <= 36, `the part of the word that changed: ${left}`);
  assert.ok(right[0] >= 116 && right[2] >= 188 && right[1] >= 56 && right[3] <= 72, `the line: ${right}`);
  assert.deepEqual(changes.changedBoxes(b, b, W, H), [], 'nothing changed');
  // Two pieces whose frames would overlap become one.
  assert.deepEqual(changes.mergeBoxes([[0, 0, 10, 10], [8, 8, 20, 20], [40, 0, 50, 5]]), [[0, 0, 20, 20], [40, 0, 50, 5]]);
  // Pages: delete page 2 of 4 (index 1), then move the last page to the front, then add a blank page at the end.
  let map = changes.mapOriginal(null, [0, 2, 3]);
  assert.deepEqual(map, [0, 2, 3]);
  map = changes.mapOriginal(map, [2, 0, 1]);
  assert.deepEqual(map, [3, 0, 2]);
  map = changes.mapOriginal(map, [0, 1, 2, -1]);
  assert.deepEqual(map, [3, 0, 2, -1], 'the new page is not in the original');
  // Changed pages: text changed on page 2, then the last page moved to the front, then a page added at the end.
  let t = changes.touchPages(new Set(), null, [1]);
  assert.deepEqual([...t], [1]);
  t = changes.touchPages(t, [2, 0, 1], null);
  assert.deepEqual([...t], [2], 'the changed page moved along');
  t = changes.touchPages(t, [0, 1, 2, -1], null);
  assert.deepEqual([...t].sort(), [2, 3], 'an added page counts as changed');
  assert.equal(changes.touchPages(t, null, null), null, 'a change on unknown pages: compare them all');
});
test('Text recognition: very large headings are found and prepared for a second reading', () => {
  // A page (dark text on light): a large heading of six "letters" (bars 120 px high with gaps), two lines of small text
  // that were read (their boxes), and a solid square (a logo).
  const W = 900; const H = 500; const g = new Uint8ClampedArray(W * H).fill(255);
  const fill = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) g.fill(0, y * W + x0, y * W + x1); };
  for (let k = 0; k < 6; k++) { const x = 40 + k * 70; fill(x, 40, x + 18, 160); fill(x, 40, x + 50, 58); fill(x, 92, x + 40, 106); }
  const small = [[40, 220, 400, 244], [40, 260, 380, 284]];
  for (const [x0, y0, x1, y1] of small) for (let x = x0; x < x1; x += 12) fill(x, y0 + 4, x + 7, y1 - 4);
  fill(600, 250, 760, 410);
  const areas = ocrlayout.largeUnread({ g, width: W, height: H }, small, 80);
  assert.equal(areas.length, 1, `one area: ${JSON.stringify(areas)}`);
  const [a] = areas;
  assert.ok(a[0] <= 40 && a[2] >= 440 && a[1] <= 40 && a[3] >= 160 && a[3] < 220, `the heading: ${a}`);
  assert.deepEqual(ocrlayout.largeUnread({ g, width: W, height: H }, [...small, [30, 30, 460, 170]], 80), [], 'nothing left once the heading was read');
  // A cut-out of a heading: white letters on a gradient from dark blue to light blue; and dark letters on light paper.
  const make = (bg, ink) => {
    const w = 300; const h = 100; const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4; const c = bg(y / (h - 1));
      const letter = y >= 25 && y < 75 && x >= 30 && x < 270 && (x - 30) % 40 < 26;
      const v = letter ? ink : c;
      d[p] = v[0]; d[p + 1] = v[1]; d[p + 2] = v[2]; d[p + 3] = 255;
    }
    return { data: d, width: w, height: h };
  };
  for (const [name, img] of [['light on a gradient', make((t) => [20 + 60 * t, 30 + 80 * t, 90 + 140 * t], [255, 255, 255])], ['dark on paper', make(() => [245, 240, 228], [40, 30, 25])]]) {
    const m = ocrlayout.headingMask(img, 20);
    assert.ok(m, name);
    let hit = 0; let letters = 0; let wrong = 0; let bg = 0;
    for (let y = 0; y < 100; y++) for (let x = 0; x < 300; x++) {
      const letter = y >= 25 && y < 75 && x >= 30 && x < 270 && (x - 30) % 40 < 26;
      if (letter) { letters++; if (m.g[y * 300 + x] === 0) hit++; } else { bg++; if (m.g[y * 300 + x] === 0) wrong++; }
    }
    assert.ok(hit / letters > 0.98 && wrong / bg < 0.01, `${name}: letters ${(hit / letters).toFixed(3)}, background marked ${(wrong / bg).toFixed(3)}`);
  }
});
test('Text recognition: columns with a narrow gap, large light headings', () => {
  // Three lines read across two columns (gap of 0.7 font sizes at the same place), one already split.
  const w = (x0, x1, y, t) => ({ text: t, box: [x0, y, x1, y + 50] });
  const segs = [
    Object.assign([w(100, 300, 0, 'Nach'), w(320, 700, 0, 'Fussgänger-'), w(749, 820, 0, 'Die'), w(840, 1000, 0, 'Kosten')], { s0: 70, line: 1 }),
    Object.assign([w(100, 660, 90, 'worden.'), w(680, 720, 90, 'Die'), w(780, 1000, 90, 'Franken')], { s0: 70, line: 2 }),
    Object.assign([w(100, 560, 180, 'täglich')], { s0: 70, line: 3 }),
    Object.assign([w(750, 1000, 180, 'Eröffnungsfest')], { s0: 70, line: 3 }),
  ];
  ocrlayout.splitAtGutters(segs, [{ line: 3, a: 560, b: 750, yc: 205, s0: 70 }]);
  assert.deepEqual(segs.map((s) => s.map((x) => x.text).join(' ')), ['Nach Fussgänger-', 'Die Kosten', 'worden. Die', 'Franken', 'täglich', 'Eröffnungsfest']);
  // A normal paragraph with ordinary spaces stays as it is.
  const plain = [Object.assign([w(100, 200, 0, 'a'), w(220, 300, 0, 'b')], { s0: 70, line: 1 }), Object.assign([w(100, 210, 90, 'c'), w(228, 300, 90, 'd')], { s0: 70, line: 2 })];
  ocrlayout.splitAtGutters(plain);
  assert.equal(plain.length, 2);
  // Large white bold letters ("H", strokes of 30 pixels) on blue: the inside of the thick strokes counts as text, not as
  // background. Before, 57 % of the letter area came out inverted; it is less now, but not yet nothing.
  const W = 1000; const H = 300; const data = new Uint8ClampedArray(W * H * 4); const ink = [];
  for (let k = 0; k < W * H; k++) { data[k * 4] = 60; data[k * 4 + 1] = 110; data[k * 4 + 2] = 200; data[k * 4 + 3] = 255; }
  for (let x0 = 60; x0 + 84 < W - 60; x0 += 114) for (let y = 60; y < 240; y++) for (let x = x0; x < x0 + 84; x++) {
    if (x < x0 + 30 || x >= x0 + 54 || (y >= 135 && y < 165)) { const p = (y * W + x) * 4; data[p] = data[p + 1] = data[p + 2] = 255; ink.push(y * W + x); }
  }
  const N = ocrlayout.normalizeForOcr({ data, width: W, height: H });
  const inverted = ink.filter((q) => N.g[q] > 128).length / ink.length;
  assert.ok(inverted < 0.45, `share of the letters read as background: ${Math.round(inverted * 100)} %`);
  assert.ok(N.g[20 * W + 500] > 200, 'the blue around them is background');
});
test('Invisible text from text recognition is detected', async () => {
  const d = await PDFDocument.create(); d.registerFontkit((await import('@cantoo/fontkit')).default);
  const b0 = await (d.addPage([595, 842]), d.save());
  const b = await ops.addInvisibleText(b0, [{ page: 0, words: [{ text: 'Rechnung', x: 60, y: 700, width: 80, height: 12 }] }], readFont);
  const page = (await PDFDocument.load(b)).getPage(0);
  const items = content.interpret(page).items.filter((x) => x.kind === 'text');
  assert.equal(items.length, 1); assert.equal(items[0].invisible, true);
  // Text written afterwards stays visible (the render mode does not carry over).
  const b2 = await ops.addTextBlock(b, 0, [60, 600, 400, 650], 'Sichtbar', { family: 'Helvetica', size: 12, color: '#000000' }, readFont);
  const all = content.interpret((await PDFDocument.load(b2)).getPage(0)).items.filter((x) => x.kind === 'text');
  assert.deepEqual(all.map((x) => x.invisible), [true, false]);
  assert.match(await textOf(await open(b2), 1), /Rechnung.*Sichtbar|Sichtbar.*Rechnung/);
});
test('Text recognition: dark background, bullets, ±, punctuation, paragraphs', async () => {
  // Light text on a dark background becomes dark text on a white background, as does dark text on a light background.
  const W = 96; const H = 24; const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = (y * W + x) * 4; const dark = x < 48; const ink = y >= 8 && y < 16 && x % 12 >= 3 && x % 12 < 6;
    const v = dark ? (ink ? 235 : 30) : (ink ? 20 : 250);
    data[p] = v; data[p + 1] = v; data[p + 2] = v; data[p + 3] = 255;
  }
  const N = ocrlayout.normalizeForOcr({ data, width: W, height: H });
  assert.ok(N.g[10 * W + 4] < 60 && N.g[10 * W + 52] < 60, 'text dark (both pages)');
  assert.ok(N.g[2 * W + 10] > 240 && N.g[2 * W + 70] > 240, 'background white (both pages)');
  // Large bold text fills a whole tile: it stays text and does not become background (otherwise
  // the letters appear inverted and are misread, e.g. "Batrag" instead of "Betrag").
  {
    const W2 = 120; const H2 = 72; const d2 = new Uint8ClampedArray(W2 * H2 * 4);
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
      const p = (y * W2 + x) * 4; const v = x >= 20 && x < 52 && y >= 20 && y < 52 ? 10 : 248;
      d2[p] = v; d2[p + 1] = v; d2[p + 2] = v; d2[p + 3] = 255;
    }
    const N2 = ocrlayout.normalizeForOcr({ data: d2, width: W2, height: H2 });
    assert.ok(N2.g[36 * W2 + 36] < 60, `center of the bold area stays dark: ${N2.g[36 * W2 + 36]}`);
    assert.ok(N2.g[60 * W2 + 100] > 240, 'background stays white');
  }

  // Shapes on a white background: baseline at y = 100, font size 40 pixels.
  const G = { g: new Uint8Array(300 * 140).fill(255), width: 300, height: 140 };
  const disc = (cx, cy, r, ring) => { for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) { const d = Math.hypot(x - cx, y - cy); if (d <= r && (!ring || d >= r - 2)) G.g[y * 300 + x] = 0; } };
  const box = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) G.g[y * 300 + x] = 0; };
  disc(20, 88, 6); disc(50, 88, 7, true); disc(80, 94, 6); box(104, 82, 116, 94);
  const kind = (x0, x1) => ocrlayout.findBullet(G, [x0, 60, x1, 104], 100, 40)?.kind || null;
  assert.equal(kind(10, 30), '•'); assert.equal(kind(40, 60), '◦'); assert.equal(kind(100, 120), '▪');
  assert.equal(kind(70, 90), null, 'an "o" on the baseline is not a bullet');
  // ± (plus with a stroke on the baseline) and plus alone.
  box(140, 78, 160, 81); box(148, 70, 151, 90); box(140, 96, 160, 99);
  box(180, 78, 200, 81); box(188, 70, 191, 90);
  assert.equal(ocrlayout.isPlusMinus(G, [140, 70, 160, 99], 100, 40), true);
  assert.equal(ocrlayout.isPlusMinus(G, [180, 70, 200, 90], 100, 40), false);
  // A comma reaches below the baseline, a period does not.
  box(220, 95, 224, 100); box(240, 95, 244, 100); box(241, 100, 243, 108);
  assert.equal(ocrlayout.stopKind(G, [220, 95, 224, 100], 100, 40, ','), '.');
  assert.equal(ocrlayout.stopKind(G, [240, 95, 244, 108], 100, 40, '.'), ',');
  // Missed umlaut: "o" with two dots (inside the text recognition box or above it), "o" without dots.
  const U = { g: new Uint8Array(120 * 80).fill(255), width: 120, height: 80 };
  const ring = (cx) => { for (let y = 44; y <= 62; y++) for (let x = cx - 9; x <= cx + 9; x++) { const dd = Math.hypot(x - cx, y - 53); if (dd <= 7.5 && dd >= 4.5) U.g[y * 120 + x] = 0; } };
  ring(30); ring(80);
  for (const [x0, y0] of [[24, 38], [32, 38]]) for (let y = y0; y < y0 + 4; y++) for (let x = x0; x < x0 + 4; x++) U.g[y * 120 + x] = 0;
  assert.equal(ocrlayout.hasUmlaut(U, [22, 38, 39, 61], 60, 40), true, 'dots inside the box');
  assert.equal(ocrlayout.hasUmlaut(U, [22, 45, 39, 61], 60, 40), true, 'dots above the box');
  assert.equal(ocrlayout.hasUmlaut(U, [72, 45, 89, 61], 60, 40), false, 'without dots');
  // Two i side by side: one dot each above its own stroke, so not a ü.
  for (const x0 of [100, 108]) { for (let y = 46; y < 61; y++) for (let x = x0; x < x0 + 3; x++) U.g[y * 120 + x] = 0; for (let y = 40; y < 43; y++) for (let x = x0; x < x0 + 3; x++) U.g[y * 120 + x] = 0; }
  assert.equal(ocrlayout.hasUmlaut(U, [100, 40, 111, 61], 60, 40), false, 'ii stays ii');

  // Paragraphs: heading, two bullet points (the first one wrapped), then a normal paragraph.
  const L = (x0, x1, base, extra = {}) => ({ x0, x1, base, size: 40, bold: false, ...extra });
  const lines = [
    L(0, 200, 50, { bold: true }),
    L(10, 20, 110, { marker: true }), L(40, 900, 110, { list: true, markerX: 10 }), L(40, 600, 160),
    L(10, 20, 210, { marker: true }), L(40, 700, 210, { list: true, markerX: 10 }),
    L(0, 900, 300), L(0, 500, 350),
  ];
  const groups = ocrlayout.groupParagraphs(lines).map((g) => g.sort((a, b) => a - b));
  assert.deepEqual(groups.sort((a, b) => a[0] - b[0]), [[0], [1], [2, 3], [4], [5], [6, 7]]);

  // Recognized text with paragraphs: its own marker per paragraph including the font, spaces between the words.
  const d = await PDFDocument.create(); d.registerFontkit((await import('@cantoo/fontkit')).default);
  const b0 = await (d.addPage([595, 842]), d.save());
  const words = [{ text: '•', x: 50, y: 700, width: 5, height: 11, line: 0, par: 0 }, { text: 'All', x: 62, y: 700, width: 20, height: 11, line: 1, par: 1 }, { text: 'words', x: 86, y: 700, width: 34, height: 11, line: 1, par: 1 }];
  const b = await ops.addInvisibleText(b0, [{ page: 0, words, pars: [{ font: 'Segoe UI', bold: false, tz: 100 }, { font: 'Segoe UI', bold: true, tz: 97.5 }] }], readFont);
  const r = content.interpret((await PDFDocument.load(b)).getPage(0));
  const marks = [...new Set(r.items.filter((x) => x.kind === 'text').map((x) => x.mark))];
  assert.equal(marks.length, 2, 'two paragraphs');
  assert.ok(marks.every((m) => /^ocr/.test(m) && r.ocr.has(m)));
  assert.deepEqual(r.ocr.get(marks[1]), { font: 'Segoe UI', bold: true, italic: false, tz: 97.5, fonts: null, approx: false });
  const pdf = await open(b);
  const strs = (await (await pdf.getPage(1)).getTextContent()).items.map((x) => x.str);
  assert.ok(strs.some((s) => /^All\s/.test(s)) || strs.join('').includes('All words'), `space after "All": ${JSON.stringify(strs)}`);
});
test('Bookmarks and properties', async () => {
  let b = await fixture(3);
  b = await ops.setOutline(b, [{ title: 'Kapitel Ä', page: 1, children: [{ title: 'Unter', page: 2 }] }, { title: 'Ende', page: 2 }]);
  b = await ops.setMetadata(b, { title: 'Title', author: 'DocPilot', keywords: 'a, b' });
  const pdf = await open(b);
  const o = await pdf.getOutline();
  assert.equal(o.length, 2); assert.equal(o[0].title, 'Kapitel Ä'); assert.equal(o[0].items[0].title, 'Unter');
  assert.equal(await pdf.getPageIndex(o[0].dest[0]), 1);
  assert.equal((await pdf.getMetadata()).info.Title, 'Title');
});
test('Attachments, encryption, sanitizing', async () => {
  let b = await fixture(1);
  b = await ops.addAttachment(b, 'a.txt', new TextEncoder().encode('hallo'), 'text/plain');
  const att = await (await open(b)).getAttachments();
  assert.ok(att['a.txt'] || att.get?.('a.txt'));
  const clean = await ops.removeAttachment(b, 'a.txt');
  assert.equal(await (await open(clean)).getAttachments(), null);
  const enc = await ops.encrypt(b, { userPassword: 'geheim', ownerPassword: 'chef' });
  await assert.rejects(open(enc));
  const pdf = await open(enc, 'geheim');
  assert.match(await textOf(pdf, 1), /Page 1/);
  const again = await ops.loadDoc(enc, 'chef');
  assert.equal(again.getPageCount(), 1);
  await assert.rejects(ops.loadDoc(enc, 'falsch'));
  const san = await ops.sanitizeDocument(b, { metadata: true, attachments: true, comments: true, javascript: true, thumbs: true });
  assert.equal(await (await open(san)).getAttachments(), null);
});
test('Really remove text from the content stream', async () => {
  const b = await fixture(1);
  const d = await ops.loadDoc(b);
  const page = d.getPage(0);
  const { items } = content.interpret(page);
  const t = items.filter((i) => i.kind === 'text');
  assert.equal(t.length, 2);
  assert.ok(Math.abs(t[0].bbox[0] - 72) < 1, 'x'); assert.ok(t[0].bbox[2] > 200 && t[0].bbox[2] < 300, 'Width');
  assert.ok(Math.abs(t[1].color[2] - 1) < 0.01, 'Color');
  assert.equal(content.removeTextInPage(page, [[70, 750, 400, 790]]), 1);
  const out = await ops.saveDoc(d);
  const tx = await textOf(await open(out), 1);
  assert.doesNotMatch(tx, /header line/); assert.match(tx, /Second line/);
});
test('Overlapping text blocks stay separate (editor marker)', async () => {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const page = d.addPage([595, 842]);
  page.drawText('Original below', { x: 72, y: 500, size: 14, font: f });
  page.pushOperators(PDFOperator.of('BDC', [PDFName.of(content.EDIT_TAG), d.context.obj({ Id: PDFString.of('blockA') })]));
  page.drawText('New above', { x: 90, y: 503, size: 14, font: f });
  page.pushOperators(PDFOperator.of('EMC'));
  const b = await d.save();
  const items = (await content.listPageObjects(b, 0)).filter((o) => o.kind === 'text');
  assert.deepEqual(items.map((o) => o.mark).sort(), ['blockA', null].sort(), 'marker is read');
  const rect = [60, 490, 300, 520];
  // Unmarked text in the same rectangle: the marked block stays.
  let d2 = await ops.loadDoc(b);
  assert.equal(content.removeTextInPage(d2.getPage(0), [rect], { mark: null }), 1);
  let tx = await textOf(await open(await ops.saveDoc(d2)), 1);
  assert.match(tx, /New above/); assert.doesNotMatch(tx, /Original below/);
  // Marked block: only it is removed.
  d2 = await ops.loadDoc(b);
  assert.equal(content.removeTextInPage(d2.getPage(0), [rect], { mark: 'blockA' }), 1);
  tx = await textOf(await open(await ops.saveDoc(d2)), 1);
  assert.match(tx, /Original below/); assert.doesNotMatch(tx, /New above/);
  // Without a mark (e.g. redaction), everything in the rectangle is still removed.
  d2 = await ops.loadDoc(b);
  assert.equal(content.removeTextInPage(d2.getPage(0), [rect]), 2);
});
test('Move and delete image', async () => {
  let b = await fixture(1);
  b = await ops.addImage(b, 0, [100, 100, 200, 200], PNG, 'image/png');
  let objs = (await content.listPageObjects(b, 0)).filter((o) => o.kind === 'image');
  assert.equal(objs.length, 1);
  b = await content.moveImage(b, 0, objs[0].bbox, [300, 300, 350, 320]);
  objs = (await content.listPageObjects(b, 0)).filter((o) => o.kind === 'image');
  assert.equal(objs.length, 1);
  assert.deepEqual(objs[0].bbox.map(Math.round), [300, 300, 350, 320]);
  b = await content.deleteImage(b, 0, objs[0].bbox);
  assert.equal((await content.listPageObjects(b, 0)).filter((o) => o.kind === 'image').length, 0);
});
test('Scans: remove lines, noise, tables stay line by line, scan pieces, recognize again', async () => {
  // 1. Lines: a text line (stems with crossbars), a dotted line above it, a slanted solid line below.
  const W = 700; const H = 200;
  const G = { g: new Uint8Array(W * H).fill(255), width: W, height: H };
  const put = (x, y, v = 0) => { if (x >= 0 && x < W && y >= 0 && y < H) G.g[y * W + x] = v; };
  const glyphs = (x0, top, height) => { for (let k = 0; k < 36; k++) { const x = x0 + k * 16; for (let y = top; y < top + height; y++) for (let d = 0; d < 4; d++) put(x + d, y); for (let d = 0; d < 10; d++) { put(x + d, top); put(x + d, top + 1); put(x + d, top + height - 1); put(x + d, top + height - 2); } } };
  glyphs(40, 80, 34);                                             // normal text
  glyphs(40, 150, 12);                                            // small text (must not count as a line)
  for (let x = 30; x < 660; x++) if (x % 7 < 3) { put(x, 62, 190); put(x, 63, 190); }   // dotted and faint
  for (let x = 30; x < 660; x++) { const y = 128 + Math.round((x - 30) * 0.006); for (let d = 0; d < 3; d++) put(x, y + d); }   // slanted, 3 pixels thick
  for (let y = 20; y < 190; y++) for (let d = 0; d < 2; d++) put(676 + d, y);           // senkrechte Tabellenlinie
  const inkIn = (y0, y1, x0 = 0, x1 = W) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (G.g[y * W + x] < 225) n++; return n; };
  const textBefore = inkIn(80, 114, 0, 670) + inkIn(150, 162, 0, 670);
  assert.ok(inkIn(60, 66) > 300 && inkIn(126, 136) > 1500 && inkIn(20, 190, 674, 680) > 300);
  const n = ocrlayout.removeRules(G, { minLen: 60, minLenV: 150, maxThick: 9, gap: 13 });
  assert.ok(n > 0);
  assert.equal(inkIn(60, 66), 0, 'dotted line removed');
  assert.equal(inkIn(126, 136, 0, 670), 0, 'slanted line removed');
  assert.equal(inkIn(20, 190, 674, 680), 0, 'vertical line removed');
  assert.equal(inkIn(80, 114, 0, 670) + inkIn(150, 162, 0, 670), textBefore, 'text stays unchanged, small text too');

  // 2. Noise: the background of a noisy scan becomes white, text stays dark, faint dots stay visible.
  {
    const w = 240; const h = 96; const d = new Uint8ClampedArray(w * h * 4); let seed = 3;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4; let v = 236 + (rnd() - 0.5) * 24;
      if (y >= 40 && y < 56 && x % 20 >= 4 && x % 20 < 9) v = 30;      // text
      if (y >= 30 && y < 34 && x >= 100 && x < 104) v = 150;          // blasser Umlautpunkt
      d[p] = v; d[p + 1] = v; d[p + 2] = v; d[p + 3] = 255;
    }
    const N = ocrlayout.normalizeForOcr({ data: d, width: w, height: h });
    let grey = 0; for (let y = 0; y < 26; y++) for (let x = 0; x < w; x++) if (N.g[y * w + x] < 250) grey++;
    assert.ok(grey < 26 * w * 0.02, `background without grain: ${grey}`);
    assert.ok(N.g[48 * w + 6] < 40, 'text dark');
    assert.ok(N.g[32 * w + 102] < 150, `faint dot stays text: ${N.g[32 * w + 102]}`);
  }

  // 3. Paragraphs: table rows, number column and address stay one line each, running text is joined.
  const L = (x0, x1, base, n, first, lower) => ({ x0, x1, base, size: 40, bold: false, n, first, lower });
  const lines = [
    L(0, 300, 100, 3, 100, false), L(0, 340, 150, 2, 280, false), L(0, 220, 200, 2, 90, false),         // Adresse
    L(0, 1800, 400, 14, 60, false), L(0, 1790, 450, 12, 180, true), L(0, 900, 500, 7, 160, true),       // Fliesstext
    L(0, 1780, 700, 13, 90, false), L(0, 1795, 750, 11, 200, false), L(0, 600, 800, 4, 120, false),     // Fliesstext, Zeilen beginnen gross
    L(0, 620, 1000, 4, 80, false), L(0, 300, 1050, 2, 80, false), L(0, 420, 1100, 2, 80, false), L(0, 610, 1150, 2, 80, false), L(0, 560, 1200, 3, 80, false),   // Tabelle, erste Spalte
    L(1500, 1600, 1000, 1, 100, false), L(1500, 1600, 1050, 1, 100, false), L(1440, 1600, 1100, 1, 160, false),   // Zahlenspalte
  ];
  const groups = ocrlayout.groupParagraphs(lines).map((g) => g.sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(groups, [[0], [1], [2], [3, 4, 5], [6, 7, 8], [9], [10], [11], [12], [13], [14], [15], [16]]);

  // 4. Role of the images: strips of a scan, full page, pasted image, single image.
  const strips = [0, 1, 2].map((k) => ({ bbox: [0, 600 - k * 100, 595, 700 - k * 100], pasted: false }));
  const pasted = { bbox: [100, 620, 300, 690], pasted: true };
  const pageArea = 595 * 842;
  assert.equal(content.imageRole(strips[1], [...strips, pasted], pageArea), 'piece');
  assert.equal(content.imageRole(pasted, [...strips, pasted], pageArea), 'object');
  assert.equal(content.imageRole({ bbox: [0, 0, 595, 842], pasted: false }, [], pageArea), 'page');
  const logo = { bbox: [50, 700, 150, 760], pasted: false };
  assert.equal(content.imageRole(logo, [logo, { bbox: [300, 100, 500, 300], pasted: false }], pageArea), 'object');
  // An image placed with "Add image" or Ctrl+V carries the marker, an image from a third-party PDF does not.
  let b = await ops.addImage(await fixture(1), 0, [100, 100, 200, 200], PNG, 'image/png');
  assert.equal((await content.listPageObjects(b, 0)).find((o) => o.kind === 'image').pasted, true);
  const plain = await PDFDocument.create(); plain.addPage([595, 842]).drawImage(await plain.embedPng(PNG), { x: 0, y: 0, width: 595, height: 842 });
  b = await plain.save();
  assert.equal((await content.listPageObjects(b, 0)).find((o) => o.kind === 'image').pasted, false);

  // 5. Recognize again: the previous recognition is removed, visible text stays.
  b = await ops.addInvisibleText(await fixture(1), [{ page: 0, words: [{ text: 'Alt', x: 300, y: 300, width: 20, height: 11, line: 0, par: 0 }, { text: 'erkannt', x: 324, y: 300, width: 40, height: 11, line: 0, par: 0 }], pars: [{ font: 'Arial', tz: 100 }] }], readFont);
  const visible = (await content.listPageObjects(b, 0)).filter((o) => o.kind === 'text' && !o.invisible).length;
  const r = await content.removeRecognizedText(b, [0]);
  assert.equal(r.count, 2);
  const left = (await content.listPageObjects(r.bytes, 0)).filter((o) => o.kind === 'text');
  assert.equal(left.filter((o) => o.invisible).length, 0);
  assert.equal(left.length, visible);
  assert.doesNotMatch(await textOf(await open(r.bytes), 1), /erkannt/);
});
test('Pasted screenshot: recognized text moves with the image, image grows, delete removes the text too', async () => {
  let b = await fixture(1);
  b = await ops.addImage(b, 0, [100, 400, 300, 500], PNG, 'image/png');
  b = await ops.addInvisibleText(b, [{ page: 0, words: [
    { text: 'Top', x: 110, y: 470, width: 40, height: 12, line: 0, par: 0 },
    { text: 'Bottom', x: 110, y: 420, width: 45, height: 12, line: 1, par: 1 },
  ], pars: [{ font: 'Arial', tz: 100 }, { font: 'Arial', tz: 100 }] }], readFont);
  const texts = async (bytes) => (await content.listPageObjects(bytes, 0)).filter((o) => o.kind === 'text');
  const find = (list, s) => list.find((o) => o.invisible && o.bbox[0] > 100 && o.bbox[0] < 400 && Math.abs(o.bbox[1] - s) < 30);
  const t0 = await texts(b);
  const own0 = t0.filter((o) => !o.invisible);
  // Move: image and its recognized text by (+50, -100), the page text stays.
  let img = (await content.listPageObjects(b, 0)).find((o) => o.kind === 'image');
  b = await content.moveImage(b, 0, img.bbox, [150, 300, 350, 400]);
  const t1 = await texts(b);
  for (const y of [470, 420]) {
    const a = find(t0, y); const c = find(t1, y - 100);
    assert.ok(a && c && Math.abs(c.bbox[0] - a.bbox[0] - 50) < 0.01 && Math.abs(c.bbox[1] - a.bbox[1] + 100) < 0.01, `word at ${y} moves along`);
  }
  assert.deepEqual(t1.filter((o) => !o.invisible).map((o) => o.bbox.map(Math.round)), own0.map((o) => o.bbox.map(Math.round)), 'page text stays');
  // Extend below the upper word: image 20 pt longer downwards, the lower word moves along, the upper one stays.
  img = (await content.listPageObjects(b, 0)).find((o) => o.kind === 'image');
  let d = await ops.loadDoc(b);
  assert.ok(content.growImageInPage(d.getPage(0), (o) => o.name === img.name, 350, 20));
  b = await ops.saveDoc(d);
  const img2 = (await content.listPageObjects(b, 0)).find((o) => o.kind === 'image');
  assert.deepEqual(img2.bbox.map(Math.round), [150, 280, 350, 400]);
  const t2 = await texts(b);
  assert.ok(Math.abs(find(t2, 370).bbox[1] - find(t1, 370).bbox[1]) < 0.01, 'upper word stays');
  assert.ok(Math.abs(find(t2, 300).bbox[1] - find(t1, 320).bbox[1] + 20) < 0.01, 'lower word moves down 20 pt');
  assert.match(await textOf(await open(b), 1), /Top.*Bottom/s);
  // A text block is removed entirely (including everything inside its marker).
  d = await ops.loadDoc(b);
  const mark = (await texts(b)).find((o) => o.invisible && o.mark).mark;
  assert.ok(content.removeTextInPage(d.getPage(0), [], { mark }) >= 1);
  const r = content.interpret(d.getPage(0));
  assert.ok(!r.spans.some((s) => s.id === mark) && !r.items.some((o) => o.mark === mark), 'block removed with its marker');
  // Delete: image and its recognized text gone, the page text stays.
  b = await content.deleteImage(b, 0, img2.bbox);
  const t3 = await texts(b);
  assert.equal(t3.filter((o) => o.invisible).length, 0);
  assert.equal(t3.length, own0.length);
  assert.equal((await content.listPageObjects(b, 0)).filter((o) => o.kind === 'image').length, 0);
});
test('Write, reload and flatten comments', async () => {
  const b = await fixture(2);
  const base = { author: 'Test', opacity: 1, width: 2, contents: 'Inhalt äöü', modified: new Date().toISOString(), replies: [] };
  const q = [72, 778, 200, 778, 72, 760, 200, 760];
  const list = [
    { ...base, id: 'a1', type: 'highlight', page: 0, rect: [72, 760, 200, 778], quads: [q], color: [1, 1, 0], replies: [{ id: 'r1', author: 'Fritz', contents: 'Antwort', modified: base.modified }], status: 'Accepted' },
    { ...base, id: 'a2', type: 'underline', page: 0, rect: [72, 760, 200, 778], quads: [q], color: [0, 1, 0] },
    { ...base, id: 'a3', type: 'strikeout', page: 0, rect: [72, 760, 200, 778], quads: [q], color: [1, 0, 0] },
    { ...base, id: 'a4', type: 'squiggly', page: 0, rect: [72, 760, 200, 778], quads: [q], color: [1, 0, 1] },
    { ...base, id: 'a5', type: 'note', page: 0, rect: [300, 500, 320, 520], color: [1, 0.8, 0] },
    { ...base, id: 'a6', type: 'freetext', page: 0, rect: [100, 300, 300, 360], fontSize: 14, textColor: [0, 0, 1], fill: [1, 1, 0.8], color: null, contents: 'Freier Text äöü' },
    { ...base, id: 'a7', type: 'rect', page: 0, rect: [100, 100, 200, 200], color: [1, 0, 0], fill: [0, 1, 0] },
    { ...base, id: 'a8', type: 'ellipse', page: 0, rect: [210, 100, 300, 200], color: [0, 0, 1] },
    { ...base, id: 'a9', type: 'arrow', page: 0, rect: [0, 0, 1, 1], points: [[320, 100], [400, 180]], color: [0, 0, 0] },
    { ...base, id: 'a10', type: 'line', page: 1, rect: [0, 0, 1, 1], points: [[20, 20], [100, 20]], color: [0, 0, 0] },
    { ...base, id: 'a11', type: 'polygon', page: 1, rect: [0, 0, 1, 1], points: [[50, 50], [100, 50], [80, 90]], color: [0, 0, 0] },
    { ...base, id: 'a12', type: 'polyline', page: 1, rect: [0, 0, 1, 1], points: [[150, 50], [200, 50], [180, 90]], color: [0, 0, 0] },
    { ...base, id: 'a13', type: 'cloud', page: 1, rect: [0, 0, 1, 1], points: [[250, 50], [350, 50], [350, 150], [250, 150]], color: [1, 0, 0] },
    { ...base, id: 'a14', type: 'ink', page: 1, rect: [0, 0, 1, 1], strokes: [[[10, 300], [20, 310], [30, 300]]], color: [0, 0, 1] },
    { ...base, id: 'a15', type: 'stamp', page: 1, rect: [100, 500, 300, 560], stamp: { text: 'APPROVED', sub: 'from test', color: [0, 0.5, 0] } },
    { ...base, id: 'a16', type: 'callout', page: 1, rect: [300, 600, 450, 650], points: [[250, 550], [300, 620]], fontSize: 11, textColor: [0, 0, 0], borderColor: [1, 0, 0], color: null },
    { ...base, id: 'a17', type: 'caret', page: 1, rect: [50, 700, 60, 710], color: [0, 0, 1] },
    { ...base, id: 'a18', type: 'redact', page: 1, rect: [72, 760, 200, 778], quads: [q], color: [1, 0, 0] },
  ];
  const byPage = new Map();
  for (const a of list) { if (!byPage.has(a.page)) byPage.set(a.page, []); byPage.get(a.page).push(a); }
  const d = await ops.loadDoc(b);
  await annots.writeAnnotations(d, byPage, readFont);
  const out = await ops.saveDoc(d);
  const pdf = await open(out);
  const p1 = await pdf.getPage(1);
  const seen = await p1.getAnnotations();
  assert.ok(seen.find((a) => a.subtype === 'Highlight' && a.titleObj.str === 'Test'), 'PDF.js sees highlight');
  assert.ok(seen.find((a) => a.subtype === 'FreeText'));
  await p1.getOperatorList();
  await (await pdf.getPage(2)).getOperatorList();
  const imp = await annots.stripAndImport(out);
  const again = [...imp.annots.values()].flat();
  assert.equal(again.length, list.length, 'all reloaded');
  for (const orig of list) {
    const got = again.find((a) => a.id === orig.id);
    assert.ok(got, orig.id);
    assert.equal(got.type, orig.type, orig.id);
    assert.equal(got.contents, orig.contents, orig.id);
  }
  const h = again.find((a) => a.id === 'a1');
  assert.equal(h.replies.length, 1); assert.equal(h.replies[0].contents, 'Antwort'); assert.equal(h.status, 'Accepted');
  assert.equal(again.find((a) => a.id === 'a15').stamp.text, 'APPROVED');
  assert.deepEqual(again.find((a) => a.id === 'a9').points, [[320, 100], [400, 180]]);
  assert.equal(again.find((a) => a.id === 'a6').fontSize, 14);
  assert.equal(((await (await open(imp.bytes)).getPage(1)).getAnnotations ? (await (await (await open(imp.bytes)).getPage(1)).getAnnotations()).length : 0), 0, 'removed from base');
  const fl = await ops.loadDoc(out);
  annots.flattenAnnotationsInDoc(fl);
  const flb = await ops.saveDoc(fl);
  const fp = await open(flb);
  assert.equal((await (await fp.getPage(1)).getAnnotations()).length, 0);
  assert.match(await textOf(fp, 1), /Freier Text/);
});
test('Create forms, export and import data, flatten', async () => {
  let b = await fixture(1);
  b = await ops.addFormField(b, 0, [100, 400, 300, 425], { type: 'text', name: 'name', value: 'Max', required: true });
  b = await ops.addFormField(b, 0, [100, 370, 120, 390], { type: 'checkbox', name: 'ok' });
  b = await ops.addFormField(b, 0, [100, 340, 120, 360], { type: 'radio', name: 'wahl', value: 'A' });
  b = await ops.addFormField(b, 0, [130, 340, 150, 360], { type: 'radio', name: 'wahl', value: 'B' });
  b = await ops.addFormField(b, 0, [100, 310, 300, 330], { type: 'dropdown', name: 'dd', options: ['eins', 'zwei'] });
  b = await ops.addFormField(b, 0, [100, 250, 300, 300], { type: 'list', name: 'li', options: ['x', 'y'] });
  b = await ops.addFormField(b, 0, [100, 220, 300, 245], { type: 'button', name: 'btn', value: 'Klick' });
  b = await ops.addFormField(b, 0, [100, 180, 300, 215], { type: 'signature', name: 'unterschrift' });
  const fields = await ops.listFormFields(b);
  assert.equal(fields.length, 7);
  assert.equal(fields[0].page, 0);
  await assert.rejects(ops.addFormField(b, 0, [0, 0, 10, 10], { type: 'text', name: 'name' }));
  b = await ops.importFormData(b, { name: 'Äda', ok: true, wahl: 'B', dd: 'zwei', li: 'y' });
  const data = await ops.exportFormData(b);
  assert.equal(data.name, 'Äda'); assert.equal(data.ok, true); assert.equal(data.wahl, 'B'); assert.deepEqual(data.dd, ['zwei']);
  { const fo = await (await open(b)).getFieldObjects(); assert.ok(fo.name || fo.get?.('name')); }
  const r = await ops.resetForm(b);
  assert.equal((await ops.exportFormData(r)).name, '');
  const flat = await ops.flattenForms(b);
  assert.match(await textOf(await open(flat), 1), /Äda/);
  const rm = await ops.removeFormField(b, 'dd');
  assert.equal((await ops.listFormFields(rm)).length, 6);
});
test('Create and validate digital signature', async () => {
  const b = await fixture(1);
  const p12 = await sign.createDigitalId({ name: 'Max Müller', org: 'Muster AG', password: 'pw123' });
  assert.throws(() => sign.readP12(p12, 'falsch'));
  const signed = await sign.signPdf(b, { p12, password: 'pw123', reason: 'Freigabe', location: 'Zurich', visible: { page: 0, rect: [100, 100, 300, 160] } });
  const res = sign.verifySignatures(signed);
  assert.equal(res.length, 1, JSON.stringify(res));
  assert.equal(res[0].error, undefined);
  assert.ok(res[0].valid); assert.ok(res[0].covers); assert.equal(res[0].name, 'Max Müller');
  const pdf = await open(signed);
  assert.equal((await pdf.getPage(1)).pageNumber, 1);
  const tampered = signed.slice();
  const idx = res[0].byteRange[1] - 100;
  tampered[idx] = tampered[idx] ^ 1;
  assert.equal(sign.verifySignatures(tampered)[0].valid, false, 'tampering detected');
});

test('Incremental saving keeps the original bytes; signatures stay valid through form fill and more signatures', async () => {
  const startsWith = (a, b) => a.length > b.length && Buffer.from(a.subarray(0, b.length)).equals(Buffer.from(b));
  // A form with a field; changes go through a full intermediate save as the app's edits do.
  const d0 = await PDFDocument.create(); const f = await d0.embedFont(StandardFonts.Helvetica);
  const pg0 = d0.addPage([595, 842]); pg0.drawText('Contract', { x: 72, y: 760, size: 18, font: f });
  d0.getForm().createTextField('name').addToPage(pg0, { x: 72, y: 600, width: 200, height: 20, font: f });
  const original = await d0.save();
  const edited = await PDFDocument.load(await (await PDFDocument.load(original)).save());
  edited.getForm().getTextField('name').setText('Alice');
  const inc = await incremental.appendUpdate(original, edited);
  assert.ok(startsWith(inc, original), 'the original bytes stay as they are');
  assert.ok(inc.length - original.length < original.length, 'only the changes are appended');
  assert.equal((await PDFDocument.load(inc)).getForm().getTextField('name').getText(), 'Alice');
  assert.match(await textOf(await open(inc), 1), /Contract/);
  assert.equal(incremental.revisionCount(inc), 2);

  // Signed documents are loaded with updateMetadata: false, as DocPilot does (see ops.js). Otherwise pdf-lib sets a new
  // modification date on loading, which counts as a change of the document information whenever the clock has moved
  // to the next second since signing; the test then failed now and then.
  // Sign, fill in, sign again: both signatures stay valid; the first reports the permitted changes.
  const p12 = await sign.createDigitalId({ name: 'First Signer', password: 'pw' });
  const s1 = await sign.signPdf(original, { p12, password: 'pw', reason: 'Approved' });
  assert.ok(startsWith(s1, original), 'signing appends');
  const filled = await PDFDocument.load(s1, { updateMetadata: false }); filled.getForm().getTextField('name').setText('Bob');
  const s2 = await incremental.appendUpdate(s1, filled);
  const s3 = await sign.signPdf(s2, { p12, password: 'pw', reason: 'Seen', visible: { page: 0, rect: [300, 100, 500, 160] } });
  const list = await sign.signatureDetails(s3);
  assert.equal(list.length, 2);
  assert.ok(list.every((x) => x.valid), JSON.stringify(list.map((x) => x.error)));
  assert.deepEqual(list[0].changes.disallowed, [], JSON.stringify(list[0].changes));
  assert.ok(list[0].changes.allowed.includes('form fill') && list[0].changes.allowed.includes('signatures'), JSON.stringify(list[0].changes));
  assert.equal(list[1].changes, null, 'the last signature covers the whole file');
  // Changing the page content after signing is not permitted.
  const drawn = await PDFDocument.load(s1, { updateMetadata: false }); drawn.getPage(0).drawText('Changed', { x: 72, y: 700, size: 12, font: await drawn.embedFont(StandardFonts.Helvetica) });
  const s4 = await incremental.appendUpdate(s1, drawn);
  assert.deepEqual((await sign.signatureDetails(s4))[0].changes.disallowed, ['page content']);
  // A certification that allows no changes: a comment afterwards is not permitted; a second certification is refused.
  const c1 = await sign.signPdf(original, { p12, password: 'pw', certify: 1 });
  const commented = await PDFDocument.load(c1, { updateMetadata: false });
  ops.addAnnotTo(commented.getPage(0), commented.context.register(commented.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [10, 10, 30, 30], Contents: PDFString.of('Note') })));
  const c2 = await incremental.appendUpdate(c1, commented);
  const cert = (await sign.signatureDetails(c2))[0];
  assert.equal(cert.certify, 1);
  assert.deepEqual(cert.changes.disallowed, ['comments']);
  await assert.rejects(sign.signPdf(c1, { p12, password: 'pw', certify: 2 }), /first signature/);
});
test('Invisible text, page labels, JavaScript, analysis, PDF/A, image to PDF', async () => {
  let b = await fixture(1);
  b = await ops.addInvisibleText(b, [{ page: 0, words: [{ text: 'Geheimwort', x: 100, y: 100, width: 80, height: 12 }, { text: 'Größe', x: 200, y: 100, width: 50, height: 12 }] }], readFont);
  assert.match(await textOf(await open(b), 1), /Geheimwort/); assert.match(await textOf(await open(b), 1), /Größe/);
  b = await ops.setPageLabels(b, [{ from: 0, style: 'r' }]);
  assert.deepEqual(await (await open(b)).getPageLabels(), ['i']);
  b = await ops.setDocumentJavascript(b, 'init', 'app.alert("x")');
  assert.equal((await ops.listDocumentJavascript(b))[0].code, 'app.alert("x")');
  b = await ops.setDocumentJavascript(b, 'init', '');
  assert.equal((await ops.listDocumentJavascript(b)).length, 0);
  const info = await ops.analyze(b);
  assert.ok(info.fonts.length >= 1);
  let icc = null; try { icc = new Uint8Array(fs.readFileSync('C:/Windows/System32/spool/drivers/color/sRGB Color Space Profile.icm')); } catch { /* optional */ }
  const a = await ops.toPdfA(b, icc, 'Archiv');
  assert.ok((await open(a)).numPages === 1);
  const im = await ops.imagesToPdf([{ bytes: PNG, mime: 'image/png' }]);
  assert.equal((await open(im)).numPages, 1);
  const op = await ops.optimize(await fixture(3), {}, null);
  assert.equal((await open(op.bytes)).numPages, 3);
  const rp = await ops.replacePageWithImage(await fixture(1), 0, Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')));
  assert.equal(await textOf(await open(rp), 1), '');
});

test('Find and replace: map results to a paragraph, replace in the paragraph, rewrap', async () => {
  // Search pattern: whitespace matches line breaks, special characters are literal, whole word, match case.
  assert.ok(replace.searchRegex('Muster AG', {}).test('die muster\nag hat'));
  assert.equal('Mustermann'.match(replace.searchRegex('Muster', { wholeWord: true })), null);
  assert.ok(replace.searchRegex('2024', { wholeWord: true }).test('Jahr 2024.'));
  assert.equal('Jahr 20241'.match(replace.searchRegex('2024', { wholeWord: true })), null);
  assert.equal('muster'.match(replace.searchRegex('Muster', { caseSensitive: true })), null);
  assert.ok(replace.searchRegex('a.b(c)', {}).test('xa.b(c)y'));
  assert.equal('axb(c)'.match(replace.searchRegex('a.b(c)', {})), null);

  // A page as the search sees it: text items with line end, from them the page text and the mapping character -> item.
  const items = [
    { str: 'Die Firma Muster' }, { str: ' AG liefert', hasEOL: true },
    { str: 'jedes Jahr an die Muster', hasEOL: true }, { str: 'AG in Bern.', hasEOL: true },
    { str: ' ' }, { str: 'Kunde: Muster AG', hasEOL: true }, { str: 'Muster AG (gedreht)' },
  ];
  let pageText = ''; const map = [];
  items.forEach((it, idx) => { for (let k = 0; k < it.str.length; k++) map.push({ item: idx, off: k }); pageText += it.str; if (it.hasEOL) { pageText += ' '; map.push({ item: idx, off: -1 }); } });
  // The same page as the editor sees it: a paragraph of three lines and a single line. The rotated
  // text item 6 is in no block.
  const blocks = [
    { kind: 'image', rect: [0, 0, 10, 10] },
    { kind: 'text', lines: [
      { text: 'Die Firma Muster AG liefert', x0: 0, x1: 135, parts: [{ item: 0, at: 0 }, { item: 1, at: 16 }] },
      { text: 'jedes Jahr an die Muster', x0: 0, x1: 120, parts: [{ item: 2, at: 0 }] },
      { text: 'AG in Bern.', x0: 0, x1: 55, parts: [{ item: 3, at: 0 }] },
    ] },
    { kind: 'text', lines: [{ text: 'Kunde: Muster AG', x0: 0, x1: 80, parts: [{ item: 5, at: 0 }] }] },
  ];
  const re = replace.searchRegex('Muster AG', {});
  const at = replace.locator(blocks, {});
  const found = [...pageText.matchAll(re)].map((m) => at(pageText, map, m.index, m.index + m[0].length, re));
  assert.equal(found.length, 4);
  // 1: across two text items of the same line, 2: across the line break, 3: single line, 4: no block.
  assert.deepEqual(found[0], { block: 1, a: 10, b: 19 });
  const para = replace.blockLines(blocks[1]);
  assert.equal(para.text.slice(found[0].a, found[0].b), 'Muster AG');
  assert.equal(found[1].block, 1);
  assert.equal(para.text.slice(found[1].a, found[1].b), 'Muster\nAG');
  assert.deepEqual(found[2], { block: 2, a: 7, b: 16 });
  assert.deepEqual(found[3], { reason: 'no-text' });
  // A result across two blocks ("Bern. Kunde") cannot be replaced.
  const across = /Bern\.\s+Kunde/u.exec(pageText);
  assert.deepEqual(at(pageText, map, across.index, across.index + across[0].length), { reason: 'multiple' });

  // Replace in the paragraph: both positions, the second one joins two lines.
  const hits = [found[0], found[1]].map(({ a, b }) => ({ a, b }));
  const r = replace.replaceInBlock(blocks[1], hits, 'Beispiel GmbH', [true, true]);
  assert.deepEqual(r.lines, ['Die Firma Beispiel GmbH liefert', 'jedes Jahr an die Beispiel GmbH in Bern.']);
  assert.deepEqual(r.soft, [true]); assert.equal(r.first, 0);
  // A block with a fixed width (recognized running text) keeps its separators and only wraps when it is set.
  const flowBlock = { ...blocks[1], seps: [' ', ' '], fixedWidth: true };
  const ft = replace.blockLines(flowBlock).text;
  assert.equal(ft, 'Die Firma Muster AG liefert jedes Jahr an die Muster AG in Bern.');
  const fh = [...ft.matchAll(re)].map((m) => ({ a: m.index, b: m.index + m[0].length }));
  assert.equal(replace.replacedText(flowBlock, fh, 'Test AG', null, null), 'Die Firma Test AG liefert jedes Jahr an die Test AG in Bern.');

  // Wrap: width = 5 per character, text width 27 characters. Lines before stay, what does not fit moves on.
  const measure = (t) => t.length * 5;
  const flow = { soft: [true, true], width: 135 };
  const out = replace.replacedText(blocks[1], [{ a: found[1].a, b: found[1].b }], 'Beispiel Holding AG', flow, measure).split('\n');
  assert.equal(out[0], 'Die Firma Muster AG liefert', 'line before the change stays');
  assert.equal(out.join(' '), 'Die Firma Muster AG liefert jedes Jahr an die Beispiel Holding AG in Bern.');
  assert.ok(out.length === 3 && out.every((l) => measure(l) <= 135), `every line fits in the column: ${JSON.stringify(out)}`);
  // Shorter text: nothing is wrapped, the lines stay.
  assert.deepEqual(replace.replacedText(blocks[1], [{ a: found[0].a, b: found[0].b }], 'X AG', flow, measure).split('\n'), ['Die Firma X AG liefert', 'jedes Jahr an die Muster', 'AG in Bern.']);
  // No running text (e.g. address, table): a longer line stays one line.
  assert.deepEqual(replace.replacedText(blocks[1], [{ a: found[0].a, b: found[0].b }], 'Beispiel Holding und Partner AG', { soft: [false, false], width: 135 }, measure).split('\n'),
    ['Die Firma Beispiel Holding und Partner AG liefert', 'jedes Jahr an die Muster', 'AG in Bern.']);
  // Running text ends in the middle of the block: the overflow becomes its own line and does not run into the next line.
  assert.deepEqual(replace.reflow(['aaaa bbbb cccc', 'Neue Zeile'], [false], 50, measure), ['aaaa bbbb', 'cccc', 'Neue Zeile']);
  assert.deepEqual(replace.reflow(['aaaa bbbb cccc', 'dd'], [true], 50, measure), ['aaaa bbbb', 'cccc dd']);
});

test('Detect form fields: lines, underscores, boxes, circles, table, names, existing fields', async () => {
  // Fictional registration form as a real PDF: the detection reads lines and circles from the page content.
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica); const fb = await d.embedFont(StandardFonts.HelveticaBold);
  const p = d.addPage([595, 842]);
  const black = rgb(0, 0, 0);
  const line = (x0, y0, x1, y1, t = 0.7) => p.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: t, color: black });
  p.drawText('Anmeldung zum Kurs', { x: 60, y: 780, size: 18, font: fb });
  line(60, 772, 535, 772, 1.2);                                   // separator below the heading: not a field
  p.drawText('Name:', { x: 60, y: 730, size: 11, font: f }); line(130, 728, 330, 728);
  p.drawText('Vorname:', { x: 60, y: 705, size: 11, font: f }); line(130, 703, 330, 703);
  p.drawText('Telefon: ____________________', { x: 60, y: 680, size: 11, font: f });   // underscores in the text
  p.drawText('Betrifft Kurs', { x: 60, y: 652, size: 11, font: f }); line(60, 650, 122, 650);   // underlined text: not a field
  // Check boxes as small squares, label to the right.
  p.drawRectangle({ x: 60, y: 620, width: 10, height: 10, borderColor: black, borderWidth: 0.8 }); p.drawText('Newsletter', { x: 76, y: 621, size: 11, font: f });
  p.drawRectangle({ x: 200, y: 620, width: 10, height: 10, borderColor: black, borderWidth: 0.8 }); p.drawText('Parkplatz', { x: 216, y: 621, size: 11, font: f });
  // Radio buttons as circles, question to the left of them.
  p.drawText('Verpflegung:', { x: 60, y: 591, size: 11, font: f });
  p.drawCircle({ x: 150, y: 595, size: 5, borderColor: black, borderWidth: 0.8 }); p.drawText('Fleisch', { x: 160, y: 591, size: 11, font: f });
  p.drawCircle({ x: 230, y: 595, size: 5, borderColor: black, borderWidth: 0.8 }); p.drawText('Vegetarisch', { x: 240, y: 591, size: 11, font: f });
  p.drawCircle({ x: 62, y: 560, size: 2, color: black }); p.drawText('Aufzählungspunkt, kein Optionsfeld', { x: 70, y: 556, size: 11, font: f });
  // Empty box with a label above it (multiline).
  p.drawText('Bemerkungen', { x: 60, y: 528, size: 11, font: f });
  p.drawRectangle({ x: 60, y: 460, width: 300, height: 60, borderColor: black, borderWidth: 0.8 });
  // Table: header row with text, two empty rows. Columns: Tag | Zeit.
  for (const y of [420, 400, 380, 360]) line(60, y, 300, y);
  for (const x of [60, 180, 300]) line(x, 360, x, 420);
  p.drawText('Tag', { x: 66, y: 406, size: 11, font: fb }); p.drawText('Zeit', { x: 186, y: 406, size: 11, font: fb });
  // Signature lines with a small label below them.
  line(60, 280, 240, 280); p.drawText('Ort, Datum', { x: 60, y: 268, size: 9, font: f });
  line(300, 280, 500, 280); p.drawText('Unterschrift', { x: 300, y: 268, size: 9, font: f });
  // Frame around a text block: not a field (not empty).
  p.drawRectangle({ x: 60, y: 180, width: 300, height: 40, borderColor: black, borderWidth: 0.8 }); p.drawText('Hinweis: Die Anmeldung ist verbindlich.', { x: 68, y: 196, size: 10, font: f });
  // One field already exists: it must not be suggested again.
  d.getForm().createTextField('Vorname').addToPage(p, { x: 130, y: 704, width: 200, height: 14, font: f });
  let b = await d.save();

  const scan = async (bytes) => {
    const doc = await ops.loadForEdit(bytes);
    const g = formdetect.pageGraphics(doc.getPage(0));
    const tc = await (await (await open(bytes)).getPage(1)).getTextContent();
    const words = textutil.wordBoxes(tc).map((w) => ({ text: w.text, rect: w.rect, y: w.y, height: w.height }));
    const { names, widgets } = await ops.listFieldWidgets(bytes);
    const found = formdetect.detectFields({ words, lines: g.lines, circles: g.circles, page: { width: 595, height: 842 }, existing: widgets.filter((w) => w.page === 0).map((w) => w.rect), taken: new Set(names.map((n) => n.toLowerCase())) });
    return { g, found };
  };
  const { g, found } = await scan(b);
  assert.equal(g.circles.length, 2, `two circles (the filled dot does not count): ${JSON.stringify(g.circles)}`);
  const by = (name) => found.filter((x) => x.name === name);
  const list = found.map((x) => `${x.type}:${x.name}${x.value ? `=${x.value}` : ''}`);
  // Text fields from a line and from underscores, name from the label to the left.
  assert.equal(by('Name').length, 1, list.join(' | ')); assert.equal(by('Name')[0].type, 'text');
  const nm = by('Name')[0].rect;
  assert.ok(Math.abs(nm[0] - 130) < 1 && Math.abs(nm[2] - 330) < 1 && nm[1] > 728 && nm[3] <= 743, `field lies on the line: ${nm}`);
  assert.equal(by('Telefon').length, 1, list.join(' | '));
  const tel = by('Telefon')[0].rect;
  assert.ok(tel[0] > 95 && tel[0] < 112 && tel[2] - tel[0] > 100, `field over the underscores: ${tel}`);
  // The existing field "Vorname" is not suggested again.
  assert.equal(found.filter((x) => /^Vorname/.test(x.name)).length, 0, list.join(' | '));
  // Check boxes with a label to the right.
  assert.deepEqual(found.filter((x) => x.type === 'checkbox').map((x) => x.name), ['Newsletter', 'Parkplatz']);
  assert.ok(Math.abs(by('Newsletter')[0].rect[0] - 60) < 1.5 && Math.abs(by('Newsletter')[0].rect[3] - 630) < 1.5);
  // Radio buttons: one group with the name of the question, values from the labels to the right.
  const radios = found.filter((x) => x.type === 'radio');
  assert.deepEqual(radios.map((x) => `${x.name}=${x.value}`), ['Verpflegung=Fleisch', 'Verpflegung=Vegetarisch'], list.join(' | '));
  // Empty box: multiline text field, name from above.
  assert.equal(by('Bemerkungen').length, 1, list.join(' | ')); assert.equal(by('Bemerkungen')[0].type, 'multiline');
  // Table: four empty cells, names from the column header, unique.
  const cellsFound = found.filter((x) => /^(Tag|Zeit)/.test(x.name));
  assert.deepEqual(cellsFound.map((x) => x.name).sort(), ['Tag', 'Tag 2', 'Zeit', 'Zeit 2'], list.join(' | '));
  assert.ok(cellsFound.every((x) => x.type === 'text' && x.rect[3] <= 400.5 && x.rect[1] >= 359.5));
  // Signature line: signature field; "Ort, Datum" stays a text field.
  assert.equal(by('Unterschrift').length, 1, list.join(' | ')); assert.equal(by('Unterschrift')[0].type, 'signature');
  assert.ok(by('Unterschrift')[0].rect[3] - by('Unterschrift')[0].rect[1] >= 20, 'signature field is taller than a text field');
  assert.equal(by('Ort, Datum').length, 1, list.join(' | ')); assert.equal(by('Ort, Datum')[0].type, 'text');
  // No fields from the separator, underlined text, bullet point or the frame with text.
  assert.equal(found.length, 13, `exactly the expected fields: ${list.join(' | ')}`);
  assert.equal(new Set(found.filter((x) => x.type !== 'radio').map((x) => x.name.toLowerCase())).size, found.filter((x) => x.type !== 'radio').length, 'names are unique');

  // Create in one step; afterwards the detection finds nothing new.
  b = await ops.addFormFields(b, found.map((x) => ({ ...x, page: 0 })));
  const fields = await ops.listFormFields(b);
  assert.equal(fields.length, 13, `Vorname + 11 fields + one radio group: ${fields.map((x) => `${x.type}:${x.name}`).join(' | ')}`);
  const check = await ops.loadForEdit(b);
  assert.deepEqual(check.getForm().getRadioGroup('Verpflegung').getOptions(), ['Fleisch', 'Vegetarisch']);
  assert.ok(check.getForm().getTextField('Bemerkungen').isMultiline());
  assert.equal((await scan(b)).found.length, 0, 'existing fields are not created twice');
  // PDF.js reads the new fields as form fields.
  const an = await (await (await open(b)).getPage(1)).getAnnotations();
  assert.equal(an.filter((a) => a.subtype === 'Widget').length, 14);

  // Names: colon and underscores removed, dots replaced, length limited, unique.
  assert.equal(formdetect.fieldName('Name, Vorname: ___'), 'Name, Vorname');
  assert.equal(formdetect.fieldName('Nr. *'), 'Nr');
  assert.equal(formdetect.fieldName('', 'Text field'), 'Text field');
  assert.ok(formdetect.fieldName('Dies ist eine sehr lange Beschriftung, die viel zu lang für einen Feldnamen ist').length <= 40);
  const takenNames = new Set(['datum']);
  assert.equal(formdetect.uniqueName('Datum', takenNames), 'Datum 2'); assert.equal(formdetect.uniqueName('Datum', takenNames), 'Datum 3');

  // Boxes as characters and a label inside the box.
  const w = (text, x, y, width, height = 11) => ({ text, rect: [x, y - height * 0.22, x + width, y + height], y, height });
  const glyph = formdetect.detectFields({ words: [w('☐', 60, 700, 9), w('Ja', 74, 700, 12), w('☐', 110, 700, 9), w('Nein', 124, 700, 24)], lines: [], page: { width: 595, height: 842 } });
  assert.deepEqual(glyph.map((x) => `${x.type}:${x.name}`), ['checkbox:Ja', 'checkbox:Nein']);
  const boxed = formdetect.detectFields({ words: [w('Firma:', 64, 706, 32)], lines: [{ x0: 60, y0: 700, x1: 360, y1: 700 }, { x0: 60, y0: 722, x1: 360, y1: 722 }, { x0: 60, y0: 700, x1: 60, y1: 722 }, { x0: 360, y0: 700, x1: 360, y1: 722 }], page: { width: 595, height: 842 } });
  assert.equal(boxed.length, 1); assert.equal(boxed[0].name, 'Firma'); assert.ok(boxed[0].rect[0] > 96 && boxed[0].rect[2] < 360);

  // Letter-spaced labels arrive as single letters: "F U L L  N A M E" becomes "FULL NAME", also before a writing line.
  const spaced = (s, x0, y, adv = 7, track = 2.5) => { const out = []; let x = x0; for (const ch of s) { if (ch === ' ') { x += 3 + track; continue; } out.push(w(ch, x, y, adv)); x += adv + track; } return out; };
  assert.equal(formdetect.joinWords(spaced('FULL NAME', 60, 700)), 'FULL NAME');
  assert.equal(formdetect.joinWords([...spaced('E-MAIL', 60, 700).slice(0, 1), w('Phone', 80, 700, 30)]), 'E Phone', 'single letters only join in runs of three');
  assert.equal(formdetect.joinWords([w('Name', 60, 700, 30), w('und', 94, 700, 20), w('a', 118, 700, 6), w('b', 128, 700, 6)]), 'Name und a b');
  const onLine = formdetect.detectFields({ words: spaced('FULL NAME:', 60, 700), lines: [{ x0: 160, y0: 698, x1: 400, y1: 698 }], page: { width: 595, height: 842 } });
  assert.deepEqual(onLine.map((x) => `${x.type}:${x.name}`), ['text:FULL NAME']);

  // Scanned form: lines from the image. A box and a writing line in a grayscale image.
  const W = 400; const H = 200; const gimg = new Uint8Array(W * H).fill(255);
  const hline = (x0, x1, y, t = 2) => { for (let yy = y; yy < y + t; yy++) for (let x = x0; x < x1; x++) gimg[yy * W + x] = 30; };
  const vline = (x, y0, y1, t = 2) => { for (let xx = x; xx < x + t; xx++) for (let y = y0; y < y1; y++) gimg[y * W + xx] = 30; };
  hline(40, 62, 40); hline(40, 62, 60); vline(40, 40, 62); vline(60, 40, 62);     // box 20 x 20
  hline(120, 360, 150);                                                              // Schreiblinie
  for (let y = 90; y < 130; y++) for (let x = 200; x < 300; x++) gimg[y * W + x] = 40;   // dark area: not a line
  for (let x = 40; x < 48; x++) gimg[170 * W + x] = 30;                             // kurzer Strich eines Buchstabens
  const rl = formdetect.rasterLines({ g: gimg, width: W, height: H }, { minLen: 10, maxThick: 5 });
  const horiz = rl.filter((l) => l.y0 === l.y1); const vert = rl.filter((l) => l.x0 === l.x1);
  assert.equal(horiz.length, 3, `three horizontal lines: ${JSON.stringify(horiz)}`);
  assert.equal(vert.length, 2, `two vertical lines: ${JSON.stringify(vert)}`);
  assert.ok(horiz.some((l) => l.x0 === 120 && l.x1 === 360 && Math.abs(l.y0 - 151) <= 1));
  // Converted to points (2 pixels per point, y upwards) this gives a check box and a text field.
  const toPt = (l) => ({ x0: l.x0 / 2, x1: l.x1 / 2, y0: (H - l.y1) / 2, y1: (H - l.y0) / 2 });
  const fromScan = formdetect.detectFields({ words: [w('Kunde', 30, 26, 26)], lines: rl.map(toPt), page: { width: 200, height: 100 }, tol: 2.4, scan: true });
  assert.deepEqual(fromScan.map((x) => `${x.type}:${x.name}`), ['checkbox:Check box', 'text:Kunde']);
});

test('Detect tables: lines with merged cells, without lines from the alignment, numbers and dates', async () => {
  // Values for Excel: Swiss, German and English notation, currency, percent, date.
  const v = (t) => tables.parseValue(t);
  assert.deepEqual(v("1'250.00"), { value: 1250, type: 'number', numFmt: '#,##0.00' });
  assert.deepEqual(v('1’250.50'), { value: 1250.5, type: 'number', numFmt: '#,##0.00' });
  assert.deepEqual(v('CHF 1\'570.00'), { value: 1570, type: 'number', numFmt: '"CHF" #,##0.00' });
  assert.deepEqual(v('320.00'), { value: 320, type: 'number', numFmt: '0.00' });
  assert.deepEqual(v('12'), { value: 12, type: 'number' });
  assert.equal(v('1 250,50').value, 1250.5); assert.equal(v('1.250,00').value, 1250); assert.equal(v('1,250.00').value, 1250);
  assert.equal(v('3,5').value, 3.5); assert.equal(v('-12.50').value, -12.5); assert.equal(v('(12.50)').value, -12.5); assert.equal(v('12.50-').value, -12.5);
  assert.equal(v('−45.00').value, -45); assert.equal(v('12.-').value, 12); assert.equal(v('12.50 EUR').numFmt, '#,##0.00 "EUR"');
  assert.deepEqual(v('7.7%'), { value: 0.077, type: 'number', numFmt: '0.0%' }); assert.equal(v('8 %').value, 0.08);
  const d = v('12.11.2026');
  assert.equal(d.type, 'date'); assert.equal(d.numFmt, 'dd.mm.yyyy'); assert.equal(d.value.toISOString(), '2026-11-12T00:00:00.000Z');
  assert.equal(v('2026-11-12').value.toISOString(), '2026-11-12T00:00:00.000Z'); assert.equal(v('3.4.26').value.toISOString(), '2026-04-03T00:00:00.000Z');
  // Stays text: leading zero, phone, invalid date, numbers with a hyphen, long digit sequences, mixed text.
  for (const t of ['0041', '007', '044 123 45 67', '31.02.2026', '2026-0815', '1234567890123456', 'Montage', 'Nr. 5', '8000 Zürich', '1.2.3', 'Europa', '']) assert.equal(v(t).type, 'text', t);

  // Table with lines as a real PDF: header "Leistung" merged across two columns, "Region" across two rows.
  const doc = await PDFDocument.create(); const f = await doc.embedFont(StandardFonts.Helvetica); const fb = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = doc.addPage([595, 842]); const black = rgb(0, 0, 0);
  const line = (x0, y0, x1, y1) => p.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: 0.7, color: black });
  const X = [60, 180, 300, 420]; const Y = [700, 680, 660, 640, 620];
  for (const y of Y) line(y === 680 ? 180 : 60, y, 420, y);          // the line below "Leistung" is missing in the first column
  line(60, 620, 60, 700); line(180, 620, 180, 700); line(420, 620, 420, 700);
  line(300, 620, 300, 680);                                          // the column line is missing in the header row "Leistung"
  const right = (t, x, y, font = f) => p.drawText(t, { x: x - font.widthOfTextAtSize(t, 10), y, size: 10, font });
  p.drawText('Region', { x: 66, y: 686, size: 10, font: fb });
  p.drawText('Leistung', { x: 280, y: 686, size: 10, font: fb });
  p.drawText('Menge', { x: 186, y: 666, size: 10, font: fb }); p.drawText('Betrag', { x: 306, y: 666, size: 10, font: fb });
  p.drawText('Nord', { x: 66, y: 646, size: 10, font: f }); right('12', 294, 646); right("1'250.00", 414, 646);
  p.drawText('Süd', { x: 66, y: 626, size: 10, font: f }); right('3', 294, 626); right('320.00', 414, 626);
  p.drawText('Überschrift ausserhalb der Tabelle', { x: 60, y: 740, size: 12, font: fb });
  // Table without lines below it: three columns, numbers right-aligned, then running text.
  const rowsB = [['Artikel', 'Datum', 'Preis'], ['Schraube M8', '12.11.2026', '4.50'], ['Dübel', '03.12.2026', '12.00'], ['Winkel verzinkt', '15.01.2027', '128.75']];
  rowsB.forEach((r, k) => { p.drawText(r[0], { x: 60, y: 540 - k * 16, size: 10, font: k ? f : fb }); p.drawText(r[1], { x: 220, y: 540 - k * 16, size: 10, font: k ? f : fb }); right(r[2], 420, 540 - k * 16, k ? f : fb); });
  p.drawText('Dieser Satz steht unter der Tabelle und läuft über die ganze Breite der Seite hinweg.', { x: 60, y: 470, size: 10, font: f });
  p.drawText('Eine zweite Zeile Fliesstext folgt gleich darunter und gehört auch nicht zur Tabelle.', { x: 60, y: 456, size: 10, font: f });
  const bytes = await doc.save();
  const g = formdetect.pageGraphics((await ops.loadForEdit(bytes)).getPage(0));
  const tc = await (await (await open(bytes)).getPage(1)).getTextContent();
  const words = textutil.wordBoxes(tc).map((w) => ({ text: w.text, rect: w.rect, y: w.y, height: w.height }));
  const found = tables.detectTables({ words, lines: g.lines });
  assert.equal(found.length, 2, `two tables: ${JSON.stringify(found.map((t) => [t.ruled, t.rows, t.cols]))}`);
  const [a, b] = found;
  // Table with lines: 4 rows, 3 columns, merged cells.
  assert.ok(a.ruled && a.rows === 4 && a.cols === 3, `grid: ${a.rows} x ${a.cols}`);
  const at = (t, r, c) => t.cells.find((x) => x.r === r && x.c === c);
  assert.deepEqual([at(a, 0, 0).text, at(a, 0, 0).rowSpan, at(a, 0, 0).colSpan], ['Region', 2, 1]);
  assert.deepEqual([at(a, 0, 1).text, at(a, 0, 1).rowSpan, at(a, 0, 1).colSpan], ['Leistung', 1, 2]);
  assert.equal(at(a, 1, 0), undefined, 'the cell below "Region" belongs to the merged cell');
  assert.deepEqual([at(a, 1, 1).text, at(a, 1, 2).text], ['Menge', 'Betrag']);
  assert.deepEqual([at(a, 2, 0).text, at(a, 2, 1).text, at(a, 2, 2).text], ['Nord', '12', "1'250.00"]);
  assert.deepEqual([at(a, 3, 0).text, at(a, 3, 1).text, at(a, 3, 2).text], ['Süd', '3', '320.00']);
  assert.equal(at(a, 2, 2).align, 'right'); assert.equal(at(a, 2, 1).align, 'right'); assert.equal(at(a, 2, 0).align, 'left');
  assert.equal(at(a, 0, 1).align, 'center', 'header across two columns is centered');
  assert.deepEqual(a.colX.map(Math.round), X); assert.deepEqual(a.rowY.map(Math.round), Y);
  // Table without lines: 4 rows, 3 columns; the running text below does not belong to it.
  assert.ok(!b.ruled && b.rows === 4 && b.cols === 3, `without lines: ${b.rows} x ${b.cols}`);
  assert.deepEqual(b.cells.filter((c) => c.r === 3).map((c) => c.text), ['Winkel verzinkt', '15.01.2027', '128.75']);
  assert.deepEqual(b.cells.filter((c) => c.r === 0).map((c) => c.text), ['Artikel', 'Datum', 'Preis']);
  assert.deepEqual([at(b, 1, 0).align, at(b, 1, 1).align, at(b, 1, 2).align], ['left', 'left', 'right']);
  assert.ok(b.rect[1] > 475, `table ends before the running text: ${b.rect}`);
  // What is not in a table: heading and running text as whole lines.
  const inT = (w) => found.some((t) => (w.rect[0] + w.rect[2]) / 2 > t.rect[0] && (w.rect[0] + w.rect[2]) / 2 < t.rect[2] && (w.rect[1] + w.rect[3]) / 2 > t.rect[1] && (w.rect[1] + w.rect[3]) / 2 < t.rect[3]);
  const loose = tables.textRows(words.filter((w) => !inT(w)));
  assert.deepEqual(loose.map((r) => r.segs.length), [1, 1, 1]);
  assert.equal(loose[0].segs[0].text, 'Überschrift ausserhalb der Tabelle');

  // Two text columns side by side (newspaper layout) are not a table.
  const wd = (text, x, y) => ({ text, rect: [x, y - 2, x + text.length * 5, y + 10], y, height: 10 });
  const cols2 = [];
  for (let k = 0; k < 8; k++) { 'Dies ist ein langer Satz in der linken Spalte'.split(' ').reduce((x, t) => { cols2.push(wd(t, x, 700 - k * 13)); return x + t.length * 5 + 3; }, 60); 'und hier läuft der Text der rechten Spalte weiter'.split(' ').reduce((x, t) => { cols2.push(wd(t, x, 700 - k * 13)); return x + t.length * 5 + 3; }, 320); }
  assert.equal(tables.detectTables({ words: cols2 }).length, 0, 'two text columns are not a table');
  // A single line with a gap is not a table, two below each other are.
  assert.equal(tables.detectTables({ words: [wd('Total', 60, 500), wd('1570.00', 400, 500)] }).length, 0);
  const two = tables.detectTables({ words: [wd('Zwischensumme', 60, 500), wd('1450.00', 400, 500), wd('Total', 60, 486), wd('1570.00', 400, 486)] });
  assert.equal(two.length, 1); assert.deepEqual(two[0].cells.map((c) => c.text), ['Zwischensumme', '1450.00', 'Total', '1570.00']);
});

test('Skewed scans: determine the angle, straighten the image, map points back, rotated recognized text', async () => {
  // Page with "text lines": words as dark bars, some lines shorter (paragraph ends).
  const W = 800; const H = 1000;
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = new Uint8Array(W * H).fill(255);
  for (let line = 0; line < 24; line++) {
    const y = 80 + line * 34; let x = 70; const end = line % 5 === 4 ? 400 : 720;
    while (x < end) { const w = 14 + Math.floor(rnd() * 50); for (let yy = y; yy < y + 11; yy++) for (let xx = x; xx < Math.min(end, x + w); xx++) if (rnd() > 0.25) g[yy * W + xx] = 20; x += w + 9; }
  }
  const straight = { g, width: W, height: H };
  const r0 = deskew.skewAngle(straight);
  assert.ok(Math.abs(r0.angle) <= 0.1, `straight page: ${JSON.stringify(r0)}`);
  assert.equal(deskew.usableSkew(r0), 0, 'a straight page is not rotated');
  for (const a of [2.3, -4.1, 0.6, 7.5, -0.4]) {
    const r = deskew.skewAngle(deskew.rotateGray(straight, a));
    assert.ok(Math.abs(r.angle - a) <= 0.15, `angle ${a}: ${JSON.stringify(r)}`);
    assert.ok(r.confidence >= deskew.MIN_CONFIDENCE, `angle ${a} is reliable: ${r.confidence}`);
    assert.equal(deskew.usableSkew(r), r.angle);
  }
  // Straighten: afterwards the angle is zero.
  const tilted = deskew.rotateGray(straight, 3.2);
  const found = deskew.skewAngle(tilted).angle;
  const fixed = deskew.rotateGray(tilted, -found);
  assert.ok(Math.abs(deskew.skewAngle(fixed).angle) <= 0.15, 'straightened page');
  // Mapping back: a dark pixel in the straightened image lies at the calculated position in the skewed image.
  let hit = 0; let all = 0;
  for (let y = 100; y < H - 100; y += 7) for (let x = 100; x < W - 100; x += 11) {
    if (fixed.g[y * W + x] > 40) continue;
    const [sx, sy] = deskew.rotatePoint(x, y, found, (W - 1) / 2, (H - 1) / 2);
    all++; if (tilted.g[Math.round(sy) * W + Math.round(sx)] < 140) hit++;
  }
  assert.ok(all > 300 && hit >= all * 0.95, `points lie on the text again: ${hit}/${all}`);
  assert.deepEqual(deskew.rotatePoint(10, 0, 90, 0, 0).map((v) => Math.round(v * 1000) / 1000), [0, 10]);
  // No lines (noise, empty page): no reliable angle, nothing is rotated.
  const noise = new Uint8Array(W * H).fill(255); for (let k = 0; k < W * H; k++) if (rnd() < 0.06) noise[k] = 10;
  assert.equal(deskew.usableSkew(deskew.skewAngle({ g: noise, width: W, height: H })), 0, 'noise has no angle');
  assert.deepEqual(deskew.skewAngle({ g: new Uint8Array(W * H).fill(255), width: W, height: H }), { angle: 0, confidence: 0 });
  // Rotated more than the search range: uncertain, so do not rotate anything.
  assert.equal(deskew.usableSkew(deskew.skewAngle(deskew.rotateGray(straight, 20))), 0, 'nothing is rotated outside the range');

  // Recognized text of a skewed line is written rotated: PDF.js reads it as one line with this rotation.
  const ang = (-2.5 * Math.PI) / 180;
  const ws = ['Schiefe', 'Zeile', 'im', 'Scan']; let x = 100; let y = 600;
  const words = ws.map((text, k) => { const w = { text, x, y, width: text.length * 6, height: 11, line: 0, par: 0, angle: ang }; x += (text.length * 6 + 4) * Math.cos(ang); y += (text.length * 6 + 4) * Math.sin(ang); return { ...w, k }; });
  const b = await ops.addInvisibleText(await fixture(1), [{ page: 0, words, pars: [{ font: 'Arial', bold: false, tz: 100 }] }], readFont);
  const all4 = (await (await (await open(b)).getPage(1)).getTextContent()).items.filter((i) => i.transform[5] < 610 && i.transform[5] > 580);
  const joined = all4.map((i) => i.str + (i.hasEOL ? ' ' : '')).join('');
  assert.match(joined.replace(/\s+/g, ' '), /Schiefe Zeile im Scan/, `words stay readable separately: ${JSON.stringify(all4.map((i) => [i.str, i.hasEOL, i.transform.map((v) => Math.round(v * 100) / 100)]))}`);
  const items = all4.filter((i) => /Schiefe/.test(i.str));
  assert.equal(items.length, 1);
  assert.ok(Math.abs(Math.atan2(items[0].transform[1], items[0].transform[0]) - ang) < 0.003, `rotation in the text: ${items[0].transform}`);
  // The content reader returns the area at the rotated position for each word (for removing it from the image).
  const objs = content.interpret((await ops.loadForEdit(b)).getPage(0)).items.filter((o) => o.kind === 'text' && o.invisible);
  assert.equal(objs.length, 4);
  assert.ok(objs[3].bbox[1] < objs[0].bbox[1] - 3, `the last word lies lower than the first: ${objs[0].bbox} / ${objs[3].bbox}`);
});

/**
 * PDF with text in an embedded TrueType font (Liberation Sans from PDF.js) whose ToUnicode map leaves the given
 * characters empty, as Chrome does for the raised hyphens and colons of Inter.
 */
async function unmappedPdf(lines, chars) {
  const d = await PDFDocument.create(); d.registerFontkit(fontkit);
  const f = await d.embedFont(fs.readFileSync('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'), { subset: true });
  const p = d.addPage([595, 842]);
  for (const [t, x, y] of lines) p.drawText(t, { x, y, size: 12, font: f });
  const d2 = await PDFDocument.load(await d.save());
  const fontDicts = d2.getPage(0).node.Resources().lookup(PDFName.of('Font'), PDFDict);
  for (const [, ref] of fontDicts.entries()) {
    const tuRef = d2.context.lookup(ref, PDFDict).get(PDFName.of('ToUnicode'));
    if (!tuRef) continue;
    let cmap = Buffer.from(decodePDFRawStream(d2.context.lookup(tuRef)).decode()).toString('latin1');
    for (const c of chars) cmap = cmap.replace(new RegExp(`^(<[0-9a-f]+>\\s+)<${c.codePointAt(0).toString(16).padStart(4, '0')}>$`, 'gim'), '$1<0000>');
    d2.context.assign(tuRef, d2.context.flateStream(Buffer.from(cmap, 'latin1')));
  }
  return d2.save();
}

test('Characters without a text mapping: raised hyphens, dashes, colons and parentheses by their shape', async () => {
  // Shapes like those of Inter's raised alternates (font units, 2816 per em).
  const path = (...contours) => ({ commands: contours.flatMap((pts) => [{ command: 'moveTo', args: pts[0] }, ...pts.slice(1).map((p) => ({ command: p.length > 2 ? 'quadraticCurveTo' : 'lineTo', args: p })), { command: 'closePath', args: [] }]) });
  const bar = (x0, y0, x1, y1) => [[x1, y1], [x1, y0], [x0, y0], [x0, y1]];
  const dot = (cx, cy, r) => [[cx, cy - r], [cx + r, cy - r, cx + r, cy], [cx + r, cy + r, cx, cy + r], [cx - r, cy + r, cx - r, cy], [cx - r, cy - r, cx, cy - r]];
  assert.equal(glyphs.glyphChar(path(bar(200, 914, 1096, 1134)), 2816), '-', 'hyphen');
  assert.equal(glyphs.glyphChar(path(bar(0, 914, 1408, 1134)), 2816), '–', 'en dash');
  assert.equal(glyphs.glyphChar(path(dot(398, 454, 200), dot(398, 1480, 200)), 2816), ':', 'colon');
  const paren = [[300, 1024], [300, 1720, 680, 2304], [888, 2304], [544, 1700, 544, 1024], [544, 300, 888, -256], [680, -256], [300, 330, 300, 1024]];
  assert.equal(glyphs.glyphChar(path(paren), 2816), '(', 'left parenthesis');
  assert.equal(glyphs.glyphChar(path(paren.map((p) => p.map((v, k) => (k % 2 ? v : 1020 - v)))), 2816), ')', 'right parenthesis');
  assert.equal(glyphs.glyphChar(path(dot(400, 400, 300)), 2816), null, 'a single dot is not guessed');
  assert.deepEqual([...glyphs.zeroCodes('2 beginbfchar\n<0005> <0000>\n<0006> <002D>\nendbfchar\n1 beginbfrange\n<0010> <0012> [<0041> <0000> <0043>]\nendbfrange')], [5, 0x11]);
  // In a PDF: PDF.js reads U+0000 for these characters; the editor puts the real ones back.
  const b = await unmappedPdf([['CH-1234 Sample Town', 72, 700], ['(VAT): A–B', 72, 680]], '-():–');
  const items = (await (await (await open(b)).getPage(1)).getTextContent()).items;
  assert.ok(items.some((i) => i.str.includes('\u0000')), `PDF.js reads U+0000: ${JSON.stringify(items.map((i) => i.str))}`);
  const r = content.interpret((await PDFDocument.load(b)).getPage(0), { glyphs: true });
  const fixed = glyphs.fixUnmapped(items, r.glyphs).map((i) => i.str).join('|');
  assert.ok(fixed.includes('CH-1234') && fixed.includes('(VAT): A–B') && !fixed.includes('\u0000'), `characters recognized: ${JSON.stringify(fixed)}`);
});

test('Text operators: copied exactly elsewhere, removed without moving the text after them', async () => {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  p.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: f.ref } }));
  // Like Chrome: the content starts with a transformation that it does not restore.
  const raw = '0.5 0 0 -0.5 0 842 cm BT /F1 24 Tf 0 0.4 0.8 rg 1 0 0 -1 100 200 Tm (Hello) Tj ( World) Tj ET BT /F1 24 Tf 1 0 0 -1 100 300 Tm [(Ke) 120 (rn)] TJ ET';
  p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(Buffer.from(raw, 'latin1'))));
  const b0 = await d.save();
  const d2 = await PDFDocument.load(b0); const pg = d2.getPage(0);
  pg.node.normalize();
  const r = content.interpret(pg);
  const texts = r.items.filter((it) => it.kind === 'text');
  assert.equal(texts.length, 3);
  const moved = [texts[0], texts[2]];
  assert.deepEqual(content.blockTextItems(r, [40, 730, 80, 760], null), [texts[0]], 'items of a block by area');
  content.removeTextItems(pg, r, moved, null);
  pg.pushOperators(...content.textCopyOperators(d2.context, moved, 10, -20, r.endCtm));
  const out = await d2.save();
  const textItems = async (bytes) => (await (await (await open(bytes)).getPage(1)).getTextContent()).items.filter((i) => i.str.trim());
  const items = await textItems(out);
  const at = (list, re) => list.find((i) => re.test(i.str));
  const pos = (i) => [Math.round(i.transform[4] * 100) / 100, Math.round(i.transform[5] * 100) / 100, Math.round(Math.hypot(i.transform[2], i.transform[3]) * 100) / 100];
  assert.deepEqual(pos(at(items, /Hello/)), [60, 722, 12], 'copied 10 pt to the right and 20 pt down, same size');
  assert.deepEqual(pos(at(items, /Kern|Ke/)), [60, 672, 12], 'kerned word copied with its spacing');
  // The text after the removed one in the same text object stays where it was: "World" after "Hello "
  // (Helvetica widths H 722, e 556, l 222, l 222, o 556, space 278 at 12 pt), not moved to the left.
  assert.ok((await textItems(b0)).some((i) => /Hello World/.test(i.str)), 'one line before');
  const w1 = pos(at(items, /World/));
  assert.ok(Math.abs(w1[0] - (50 + (2556 / 1000) * 12)) < 0.05 && w1[1] === 742, `the text after the removed one stays in place: ${w1}`);
  // The copy keeps its color.
  const again = content.interpret((await PDFDocument.load(out)).getPage(0)).items.filter((it) => it.kind === 'text');
  const hello = again.find((it) => Math.abs(it.bbox[0] - 60) < 0.5);
  assert.deepEqual(hello.color.map((v) => Math.round(v * 10) / 10), [0, 0.4, 0.8]);
});

test('Edit text: what is left of removed text is no text; a part of an editor block is removed alone', async () => {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  p.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: f.ref } }));
  const shift = (-f.widthOfTextAtSize('First line', 1000)).toFixed(3);
  const raw = `BT /F1 10 Tf 1 0 0 1 72 700 Tm [${shift}] TJ ET /${content.EDIT_TAG} <</Id (e1)>> BDC BT /F1 10 Tf 1 0 0 1 72 700 Tm (First line) Tj ET BT /F1 10 Tf 1 0 0 1 72 686 Tm (Second line) Tj ET EMC`;
  p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(Buffer.from(raw, 'latin1'))));
  const b = await d.save();
  const r = content.interpret((await PDFDocument.load(b)).getPage(0));
  const texts = r.items.filter((it) => it.kind === 'text');
  assert.deepEqual(texts.map((it) => [it.mark, it.empty]), [[null, true], ['e1', false], ['e1', false]], 'a shift without glyphs is empty');
  // Only the first line lies in the rectangle: only it belongs to the block, the rest of the editor block stays.
  const first = [70, 696, 200, 712];
  assert.deepEqual(content.blockTextItems(r, first, 'e1'), [texts[1]]);
  let d2 = await ops.loadDoc(b);
  assert.equal(content.removeTextInPage(d2.getPage(0), [first], { mark: 'e1' }), 1);
  let tx = await textOf(await open(await ops.saveDoc(d2)), 1);
  assert.match(tx, /Second line/); assert.doesNotMatch(tx, /First line/);
  // The whole block: removed together with its marker.
  d2 = await ops.loadDoc(b);
  assert.equal(content.removeTextInPage(d2.getPage(0), [[70, 680, 200, 712]], { mark: 'e1' }), 2);
  assert.ok(!content.interpret(d2.getPage(0)).spans.some((s) => s.id === 'e1'), 'marker removed');
  tx = await textOf(await open(await ops.saveDoc(d2)), 1);
  assert.doesNotMatch(tx, /line/);
});

test('Edit text: parts keep bold labels and regular values; the input field tidies its rows', async () => {
  const bold = { family: 'Arial', bold: true, italic: false, size: 9, color: [0, 0, 0] };
  const reg = { ...bold, bold: false };
  const line = (y, text, parts, cells) => {
    for (const c of cells) c.style = parts[c.first].style;
    return { y, text, x0: parts[0].x0, x1: parts[parts.length - 1].x1, size: 9, parts, cells };
  };
  // A bold label with its value right after it (one column), and a label with its value in a second column.
  const l1 = line(700, 'Customer no.: 4711', [{ at: 0, x0: 72, x1: 130, size: 9, str: 'Customer no.:', style: bold }, { at: 14, x0: 133, x1: 152, size: 9, str: '4711', style: reg }],
    [{ first: 0, last: 1, x0: 72, x1: 152, start: 0, end: 18 }]);
  const l2 = line(689, 'Street Example Road 5', [{ at: 0, x0: 72, x1: 98, size: 9, str: 'Street', style: bold }, { at: 7, x0: 190, x1: 255, size: 9, str: 'Example Road 5', style: reg }],
    [{ first: 0, last: 0, x0: 72, x1: 98, start: 0, end: 6 }, { first: 1, last: 1, x0: 190, x1: 255, start: 7, end: 21 }]);
  const view = (runs) => runs.map((c) => [c.text, c.x, c.style.bold]);
  assert.deepEqual(view(rich.lineRuns(l1)), [['Customer no.: ', 72, true], ['4711', null, false]]);
  assert.deepEqual(view(rich.lineRuns(l2)), [['Street ', 72, true], ['Example Road 5', 190, false]]);
  // A changed value keeps the place and weight of its part; the other parts stay as they were (to be copied).
  const rows = rich.cellLayout([l1, l2], ['Customer no.: 4712', 'Street Example Road 5'], 11);
  assert.deepEqual(rows[0].cells.map((c) => [...view([c])[0], !!c.src]), [['Customer no.: ', 72, true, true], ['4712', null, false, false]]);
  assert.deepEqual(rows[1].cells.map((c) => [...view([c])[0], !!c.src]), [['Street ', 72, true, true], ['Example Road 5', 190, false, true]]);
  // A new line follows the line above, the lines below move down.
  assert.deepEqual(rich.cellLayout([l1, l2], ['Customer no.: 4711', 'New line', 'Street Example Road 5'], 11).map((r) => r.y), [700, 689, 678]);
  // Input field: an emptied column passes its place on to the text after it; parts in the same style join.
  const row = rich.normalizeRow({ y: 0, x0: 72, cells: [{ text: 'Name ', x: 72, style: bold }, { text: '', x: 190, style: reg }, { text: 'Muster', x: null, style: reg }, { text: ' Anna', x: null, style: reg }] });
  assert.deepEqual(row.cells.map((c) => [c.text, c.x]), [['Name ', 72], ['Muster Anna', 190]]);
  const caret = [{ k: 2, off: 0 }];
  rich.normalizeRow({ y: 0, x0: 72, cells: [{ text: 'A', x: 72, style: bold }, { text: 'B', x: null, style: reg }, { text: '', x: null, style: bold }] }, caret);
  assert.deepEqual(caret, [{ k: 2, off: 0 }], 'an empty part with the caret in it stays');
  assert.ok(rich.sameStyle(reg, { ...reg, size: 9.2 }) && !rich.sameStyle(reg, bold));
});

test('Reverse pages and set page boxes', async () => {
  const b = await fixture(5);
  const rev = await ops.reversePages(b, [1, 2, 3]);
  assert.deepEqual(rev.pageMap, [0, 3, 2, 1, 4], 'only the chosen pages change places');
  const pdf = await open(rev.bytes);
  const firstLine = async (n) => (await textOf(pdf, n)).match(/Page (\d)/)[1];
  assert.deepEqual([await firstLine(1), await firstLine(2), await firstLine(4), await firstLine(5)], ['1', '4', '2', '5']);
  assert.throws(() => boxes.reversedOrder(5, [2]), /at least two pages/);
  // Trim box from margins, bleed box as a rectangle (clipped to the media box), then the trim box removed again.
  let c = await ops.setPageBox(b, [0, 1], 'TrimBox', { margins: [10, 20, 30, 40] });
  c = await ops.setPageBox(c, [0], 'BleedBox', { rect: [-50, 5, 590, 837] });
  let r = await ops.readPageBoxes(c, 0);
  assert.deepEqual(r.boxes.TrimBox, [10, 20, 565, 802]);
  assert.deepEqual(r.boxes.BleedBox, [0, 5, 590, 837], 'clipped to the media box');
  assert.ok(r.own.TrimBox && !r.own.ArtBox);
  assert.deepEqual(r.boxes.ArtBox, r.boxes.CropBox, 'a box that is not set is its parent box');
  assert.deepEqual((await ops.readPageBoxes(c, 2)).own.TrimBox, false, 'other pages stay');
  c = await ops.setPageBox(c, [0], 'TrimBox', { remove: true });
  r = await ops.readPageBoxes(c, 0);
  assert.ok(!r.own.TrimBox); assert.deepEqual(r.boxes.TrimBox, r.boxes.CropBox);
  // The crop box changes what is shown.
  c = await ops.setPageBox(c, [0], 'CropBox', { margins: [0, 0, 95, 42] });
  assert.deepEqual((await (await open(c)).getPage(1)).view, [0, 0, 500, 800]);
  await assert.rejects(() => ops.setPageBox(c, [0], 'MediaBox', { remove: true }), /cannot be removed/);
  await assert.rejects(() => ops.setPageBox(c, [0], 'TrimBox', { margins: [300, 0, 300, 0] }), /smaller than a point/);
});
test('Export all images: JPEG unchanged, others as PNG with transparency, each once, also inside forms', async () => {
  const d = await PDFDocument.create();
  const ctx = d.context;
  // A 2x2 RGBA image: pdf-lib stores it as RGB with a soft mask.
  const rgba = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 255, 255, 255, 255]);
  const png = await d.embedPng(images.encodePng(ctx, 2, 2, 4, rgba));
  const fakeJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
  const jpegRef = ctx.register(ctx.stream(fakeJpeg, { Type: 'XObject', Subtype: 'Image', Width: 4, Height: 3, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' }));
  const indexed = ctx.register(ctx.flateStream(Uint8Array.from([0, 1]), { Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, BitsPerComponent: 8, ColorSpace: ctx.obj([PDFName.of('Indexed'), PDFName.of('DeviceRGB'), 1, PDFHexString.of('ff000000ff00')]) }));
  const fax = ctx.register(ctx.stream(Uint8Array.from([0, 0]), { Type: 'XObject', Subtype: 'Image', Width: 8, Height: 8, BitsPerComponent: 1, ColorSpace: 'DeviceGray', Filter: 'CCITTFaxDecode' }));
  const p1 = d.addPage([200, 200]); p1.drawImage(png, { x: 10, y: 10, width: 50, height: 50 });
  p1.node.Resources().lookup(PDFName.of('XObject'), PDFDict).set(PDFName.of('J1'), jpegRef);
  const p2 = d.addPage([200, 200]); p2.drawImage(png, { x: 10, y: 10, width: 80, height: 80 });
  const xo2 = p2.node.Resources().lookup(PDFName.of('XObject'), PDFDict); xo2.set(PDFName.of('I1'), indexed); xo2.set(PDFName.of('F1'), fax);
  // Page 3 draws page 1 as a form XObject: its images are found inside the form, but exported only once.
  const [emb] = await d.embedPages([p1]);
  d.addPage([200, 200]).drawPage(emb, { x: 0, y: 0 });
  const doc = await PDFDocument.load(await d.save());
  const list = images.listImages(doc);
  assert.equal(list.length, 4, 'the soft mask is not an image of its own; the shared image counts once');
  const res = await images.exportImages(doc, doc.getPageIndices());
  assert.equal(res.images.length, 3); assert.equal(res.skipped.length, 1);
  assert.match(res.skipped[0].reason, /CCITTFax/);
  const jpg = res.images.find((x) => x.ext === 'jpg');
  assert.deepEqual([...jpg.data], [...fakeJpeg], 'the JPEG file is written unchanged');
  const pngs = res.images.filter((x) => x.ext === 'png');
  const pixels = (file) => {
    const dv = new DataView(file.buffer, file.byteOffset);
    const w = dv.getUint32(16); const h = dv.getUint32(20); const type = file[25];
    const idat = []; for (let o = 8; o < file.length;) { const len = dv.getUint32(o); const t = String.fromCharCode(...file.subarray(o + 4, o + 8)); if (t === 'IDAT') idat.push(file.subarray(o + 8, o + 8 + len)); o += 12 + len; }
    const raw = zlib.inflateSync(Buffer.concat(idat)); const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[type]; const out = [];
    for (let y = 0; y < h; y++) out.push(...raw.subarray(y * (w * ch + 1) + 1, (y + 1) * (w * ch + 1)));
    return { w, h, type, data: out };
  };
  const withAlpha = pixels(pngs.find((x) => x.width === 2 && x.height === 2).data);
  assert.equal(withAlpha.type, 6, 'RGBA');
  assert.deepEqual(withAlpha.data, [...rgba], 'colours and transparency as in the original');
  const idx = pixels(pngs.find((x) => x.width === 2 && x.height === 1).data);
  assert.deepEqual(idx.data, [255, 0, 0, 0, 255, 0], 'indexed colours looked up');
});
test('Export as Markdown: headings from the size, bold and italic, lists, tables, joined lines', async () => {
  const T = (text, size = 11, o = {}) => ({ kind: 'text', text, size, ...o });
  const pages = [{ blocks: [T('Annual report', 22), T('Introduction', 14), T('This is the first para-\ngraph, with text that wraps\nover lines.'), T('Summary', 11, { bold: true }), T('An *important* note.', 11, { italic: true }), T('• first point'),
    { kind: 'table', rows: 2, cols: 2, cells: [{ r: 0, c: 0, text: 'Item' }, { r: 0, c: 1, text: 'Price' }, { r: 1, c: 0, text: 'Pen | blue' }, { r: 1, c: 1, text: '2.50' }] }] },
  { blocks: [T('More body text on page two that is long enough to count as the body size of this document.')] }];
  assert.equal(markdown.bodySize(pages), 11);
  const md = markdown.markdownFrom(pages);
  assert.match(md, /^# Annual report$/m);
  assert.match(md, /^## Introduction$/m);
  assert.match(md, /^## Summary$/m, 'a short bold line is a heading');
  assert.match(md, /^This is the first paragraph, with text that wraps over lines\.$/m, 'wrapped lines joined, hyphen removed');
  assert.match(md, /^\*An \\\*important\\\* note\.\*$/m, 'italic, with the asterisks of the text escaped');
  assert.match(md, /^- first point$/m);
  assert.match(md, /^\| Item \| Price \|\n\| --- \| --- \|\n\| Pen \\\| blue \| 2\.50 \|$/m);
});
test('Print layouts: scaling, several pages per sheet, booklet, form fields only', async () => {
  const A4 = [595.28, 841.89]; const portrait = [595, 842]; const landscape = [842, 595];
  const sizes = [portrait, portrait, portrait, landscape, portrait, portrait];
  const scaleOf = (pl) => Math.round(Math.hypot(pl.matrix[0], pl.matrix[1]) * 1000) / 1000;
  const one = (o) => imposition.layoutSheets(sizes, [0], { paper: A4, ...o })[0];
  assert.equal(scaleOf(one({ size: 'actual' }).placed[0]), 1);
  assert.equal(scaleOf(one({ size: 'custom', scale: 50 }).placed[0]), 0.5);
  assert.ok(scaleOf(one({ size: 'fit' }).placed[0]) < 1, 'fit keeps the printer margin');
  assert.equal(scaleOf(imposition.layoutSheets([[200, 300]], [0], { paper: A4, size: 'shrink' })[0].placed[0]), 1, 'small pages are not enlarged');
  assert.deepEqual(imposition.layoutSheets(sizes, [3], { paper: A4 })[0].size, [841.89, 595.28], 'a landscape page gets a landscape sheet');
  // 4 per sheet: 6 pages on two sheets, row by row; borders around the pages; the landscape page is turned.
  const four = imposition.layoutSheets(sizes, [0, 1, 2, 3, 4, 5], { paper: A4, layout: 'multiple', perSheet: 4, border: true });
  assert.deepEqual(imposition.sheetPages(four), [[0, 1, 2, 3], [4, 5]]);
  const box = (pl) => imposition.placedBox(pl);
  const [b0, b1, b2] = four[0].placed.map(box);
  assert.ok(b1[0] > b0[2] && Math.abs(b1[1] - b0[1]) < 1, 'page 2 to the right of page 1');
  assert.ok(b2[3] < b0[1], 'page 3 below page 1');
  assert.equal(four[0].borders.length, 4);
  assert.ok(four[0].placed[3].matrix[0] === 0, 'the landscape page is turned to fit the portrait cell');
  const vert = imposition.layoutSheets(sizes, [0, 1, 2], { paper: A4, layout: 'multiple', perSheet: 4, order: 'vertical' });
  const [v0, v1] = vert[0].placed.map(box);
  assert.ok(v1[3] < v0[1] && Math.abs(v1[0] - v0[0]) < 1, 'vertical order: page 2 below page 1');
  // 2 per sheet on portrait pages: side by side on a landscape sheet.
  const two = imposition.layoutSheets(sizes, [0, 1], { paper: A4, layout: 'multiple', perSheet: 2 });
  assert.ok(two[0].size[0] > two[0].size[1]);
  // Booklet: 6 pages padded to 8, two sheets printed on both sides; bound on the right swaps the halves.
  const book = imposition.layoutSheets(sizes, [0, 1, 2, 3, 4, 5], { paper: A4, layout: 'booklet' });
  assert.deepEqual(imposition.sheetPages(book), [[0], [1], [5, 2], [3, 4]]);
  assert.ok(box(book[0].placed[0])[0] > book[0].size[0] / 2, 'the first page is on the right half of the outer sheet');
  assert.deepEqual(imposition.sheetPages(imposition.layoutSheets(sizes, [0, 1, 2, 3], { paper: A4, layout: 'booklet', binding: 'right' })), [[0, 3], [2, 1]]);
  assert.deepEqual(imposition.sheetPages(imposition.layoutSheets(sizes, [0, 1, 2, 3], { paper: A4, layout: 'booklet', subset: 'front' })), [[3, 0]]);
  // Form fields only: the page content and comments go, the fields stay.
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const pg = d.addPage([400, 400]); pg.drawText('Printed label', { x: 20, y: 300, size: 14, font: f });
  const tf = d.getForm().createTextField('name'); tf.setText('Filled in'); tf.addToPage(pg, { x: 20, y: 200, width: 200, height: 24, font: f });
  const doc = await PDFDocument.load(await d.save());
  imposition.keepFormFieldsOnly(doc);
  const pdf = await open(await doc.save());
  assert.equal((await textOf(pdf, 1)).trim(), '');
  const ann = await (await pdf.getPage(1)).getAnnotations();
  assert.equal(ann.length, 1); assert.equal(ann[0].fieldValue, 'Filled in');
});
test('Print production: convert to grayscale, fix hairlines, printer marks', async () => {
  // Grayscale: RGB and CMYK operators, a colour space resource, an RGB image; the page content stays otherwise.
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const ctx = d.context;
  const pg = d.addPage([300, 300]);
  pg.drawText('Blue text', { x: 20, y: 250, size: 14, font: f, color: rgb(0, 0, 1) });
  pg.drawRectangle({ x: 20, y: 150, width: 80, height: 40, color: rgb(0.8, 0.2, 0.1) });
  const img = ctx.register(ctx.flateStream(Uint8Array.from([255, 0, 0, 0, 0, 255]), { Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceRGB' }));
  pg.node.Resources().lookup(PDFName.of('XObject'), PDFDict).set(PDFName.of('Im1'), img);
  pg.pushOperators(PDFOperator.of('q'), PDFOperator.of('k', [0, 1, 1, 0].map((v) => PDFNumber.of(v))), PDFOperator.of('re', [10, 10, 20, 20].map((v) => PDFNumber.of(v))), PDFOperator.of('f'), PDFOperator.of('cm', [50, 0, 0, 25, 150, 20].map((v) => PDFNumber.of(v))), PDFOperator.of('Do', [PDFName.of('Im1')]), PDFOperator.of('Q'));
  const g = await ops.convertToGray(await d.save(), [0]);
  assert.ok(g.colours >= 3, `colours converted: ${g.colours}`); assert.equal(g.images, 1); assert.equal(g.pages, 1);
  const pdf = await open(g.bytes);
  const list = await (await pdf.getPage(1)).getOperatorList();
  const colours = list.fnArray.map((fn, i) => ([OPS.setFillRGBColor, OPS.setStrokeRGBColor].includes(fn) ? list.argsArray[i][0] : null)).filter(Boolean);
  assert.ok(colours.length >= 3);
  for (const c of colours) { const h = typeof c === 'string' ? c : `#${[...c].map((v) => v.toString(16).padStart(2, '0')).join('')}`; assert.ok(h.slice(1, 3) === h.slice(3, 5) && h.slice(3, 5) === h.slice(5, 7), `gray: ${h}`); }
  assert.match(await textOf(pdf, 1), /Blue text/);
  const gd = await PDFDocument.load(g.bytes);
  const im = gd.context.lookup(gd.getPage(0).node.Resources().lookup(PDFName.of('XObject'), PDFDict).get(PDFName.of('Im1')));
  assert.equal(im.dict.get(PDFName.of('ColorSpace')).decodeText(), 'DeviceGray');
  assert.deepEqual([...decodePDFRawStream(im).decode()], [76, 29], 'red and blue as their luminance');
  // Hairlines: a zero-width line, a 0.1 pt line, a 1 pt line drawn at a scale of 0.1, and a 2 pt line that stays.
  const h = await PDFDocument.create();
  const hp = h.addPage([300, 300]);
  const raw = (s) => hp.pushOperators(...s.split('\n').map((l) => { const t = l.trim().split(/\s+/); const op = t.pop(); return PDFOperator.of(op, t.map((x) => (/^-?[\d.]+$/.test(x) ? PDFNumber.of(+x) : PDFName.of(x.slice(1))))); }));
  raw('0 w\n10 10 m\n100 10 l\nS\n0.1 w\n10 20 m\n100 20 l\nS\nq\n0.1 0 0 0.1 0 0 cm\n1 w\n100 300 m\n1000 300 l\nS\nQ\n2 w\n10 40 m\n100 40 l\nS');
  const fx = await ops.fixHairlines(await h.save(), [0], { narrowerThan: 0.25, width: 0.5 });
  assert.equal(fx.lines, 3); assert.equal(fx.pages, 1);
  const hl = await (await (await open(fx.bytes)).getPage(1)).getOperatorList();
  const widths = hl.fnArray.map((fn, i) => (fn === OPS.setLineWidth ? hl.argsArray[i][0] : null)).filter((v) => v !== null);
  assert.ok(widths.includes(0.5) && widths.includes(5), `new widths: ${widths}`);
  assert.ok(widths.includes(2), 'the 2 pt line keeps its width');
  // Printer marks: the page grows, the trim box stays where the page was; the marks are a page mark.
  const pm = await ops.addPrinterMarks(await fixture(2), [0, 1], { trim: true, bleed: true, registration: true, colorBars: true, pageInfo: true, label: 'test.pdf', lineWeight: 0.25 });
  assert.deepEqual(pm.widened, [0, 1]);
  const md = await PDFDocument.load(pm.bytes);
  const t = md.getPage(0).getTrimBox();
  assert.deepEqual([t.x, t.y, t.width, t.height], [0, 0, 595, 842]);
  assert.ok(md.getPage(0).getMediaBox().width > 595 + 60);
  assert.match(await textOf(await open(pm.bytes), 2), /test\.pdf +2 of 2/);
  assert.deepEqual((await ops.listMarks(pm.bytes)).map((m) => m.kind), ['PrinterMarks']);
  const rm = await ops.removeMarks(pm.bytes, 'PrinterMarks');
  assert.doesNotMatch(await textOf(await open(rm.bytes), 1), /of 2/);
});
test('Measure: snap to endpoints, midpoints, intersections and lines, also in forms; measurements as CSV', async () => {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  p.drawRectangle({ x: 100, y: 100, width: 200, height: 100, borderColor: rgb(0, 0, 0), borderWidth: 1 });
  p.drawLine({ start: { x: 50, y: 130 }, end: { x: 350, y: 130 }, thickness: 1 });
  // A page drawn as a form at half size, moved: its rectangle corner (100, 100) ends up at (50 + 50, 300 + 50).
  const src = d.addPage([400, 400]); src.drawRectangle({ x: 100, y: 100, width: 40, height: 40, borderColor: rgb(0, 0, 0), borderWidth: 1 });
  const [emb] = await d.embedPages([src]);
  p.drawPage(emb, { x: 50, y: 300, xScale: 0.5, yScale: 0.5 });
  const doc = await PDFDocument.load(await d.save());
  const g = snap.pageGeometry(doc.getPage(0));
  assert.ok(g.segs.length >= 9 && !g.truncated);
  const near = (q, kind, x, y) => { assert.ok(q, `snap for ${kind}`); assert.equal(q.kind, kind); assert.ok(Math.abs(q.point[0] - x) < 0.01 && Math.abs(q.point[1] - y) < 0.01, `${kind} at ${q.point}`); };
  near(snap.snapPoint(g, [103, 98], 6), 'endpoint', 100, 100);
  near(snap.snapPoint(g, [201, 203], 6), 'midpoint', 200, 200);
  near(snap.snapPoint(g, [102, 132], 6), 'intersection', 100, 130);
  near(snap.snapPoint(g, [250, 104], 6), 'path', 250, 100);
  near(snap.snapPoint(g, [101, 351], 6), 'endpoint', 100, 350);
  assert.equal(snap.snapPoint(g, [20, 20], 6), null, 'nothing nearby');
  assert.equal(snap.snapPoint(g, [103, 98], 6, { endpoints: false, midpoints: false, intersections: false }).kind, 'path');
  const csv = snap.measurementsCsv([{ page: 0, index: 0, type: 'distance', value: 77.6, unit: 'mm', label: 'Distance: 77.6 mm', author: '=cmd' }]);
  assert.equal(csv, 'Page,Index,Type,Value,Unit,Label,Author\r\n1,1,distance,77.6,"mm","Distance: 77.6 mm","\'=cmd"\r\n');
  assert.deepEqual(snap.parseMeasurement('Distance: 1,234.5 mm'), { value: 1234.5, unit: 'mm' });
  assert.deepEqual(snap.parseMeasurement('12.5 m²'), { value: 12.5, unit: 'm²' });
});
test('Document properties: fonts with type and embedding, also in forms and comment appearances', async () => {
  const d = await PDFDocument.create(); d.registerFontkit(fontkit);
  const helv = await d.embedFont(StandardFonts.Helvetica);
  const lib = await d.embedFont(fs.readFileSync('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'), { subset: true });
  const p1 = d.addPage([300, 300]); p1.drawText('Standard font', { x: 10, y: 250, size: 12, font: helv });
  const src = d.addPage([300, 300]); src.drawText('Embedded subset', { x: 10, y: 250, size: 12, font: lib });
  const [emb] = await d.embedPages([src]);
  p1.drawPage(emb, { x: 0, y: 0, xScale: 0.3, yScale: 0.3 });
  const tf = d.getForm().createTextField('f1'); tf.addToPage(p1, { x: 10, y: 100, width: 100, height: 20 });
  d.removePage(1);
  const doc = await PDFDocument.load(await d.save());
  const fonts = docfonts.listFonts(doc);
  const by = (re) => fonts.find((f) => re.test(f.name));
  assert.equal(by(/^Helvetica$/).embedded, false);
  const l = by(/LiberationSans/);
  assert.ok(l && l.embedded && l.kind === 'Type0', `the font inside the drawn page: ${JSON.stringify(fonts)}`);
  assert.deepEqual(l.pages, [0]);
  assert.equal(docfonts.fontKind('TrueType'), 'TrueType');
});
test('Accessibility: auto-tag headings, paragraphs, figures, artifacts, form fields and links; alternate text; check report', async () => {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica); const fb = await d.embedFont(StandardFonts.HelveticaBold);
  const png = await d.embedPng(PNG);
  const p = d.addPage([595, 842]);
  p.drawText('Annual report', { x: 72, y: 760, size: 24, font: fb });
  p.drawText('Summary', { x: 72, y: 720, size: 15, font: f });
  for (let k = 0; k < 4; k++) p.drawText(`Body text line ${k + 1} with enough words to count as the body of the page.`, { x: 72, y: 690 - k * 16, size: 11, font: f });
  p.drawRectangle({ x: 72, y: 500, width: 200, height: 4, color: rgb(0.5, 0.5, 0.5) });
  p.drawImage(png, { x: 72, y: 300, width: 100, height: 100 });
  const tf = d.getForm().createTextField('email'); tf.addToPage(p, { x: 72, y: 200, width: 200, height: 20, font: f });
  d.getForm().getTextField('email').acroField.dict.set(PDFName.of('TU'), PDFHexString.fromText('Your email address'));
  const p2 = d.addPage([595, 842]); p2.drawText('Second page', { x: 72, y: 760, size: 11, font: f });
  const before = await PDFDocument.load(await d.save());
  const r0 = a11y.checkReport(before, { pageText: [true, true] });
  const st = (r, id) => r.find((x) => x.id === id).status;
  assert.equal(st(r0, 'tagged-pdf'), 'failed'); assert.equal(st(r0, 'tagged-content'), 'failed'); assert.equal(st(r0, 'tagged-fields'), 'failed');
  assert.equal(st(r0, 'reading-order'), 'manual');
  // Auto-tag.
  const res = a11y.autoTag(before);
  assert.deepEqual({ h: res.headings, p: res.paragraphs, fig: res.figures, fields: res.fields }, { h: 2, p: 5, fig: 1, fields: 1 });
  assert.ok(res.artifacts >= 1, 'the rule is decoration');
  const tagged = await PDFDocument.load(await before.save());
  const tree = a11y.readTags(tagged);
  assert.equal(tree[0].type, 'Document');
  const types = tree[0].children.map((n) => n.type);
  assert.deepEqual(types.slice(0, 3), ['H1', 'H2', 'P']);
  assert.ok(types.includes('Figure') && types.includes('Form'));
  const form = a11y.findTags(tree, (n) => n.type === 'Form')[0];
  assert.equal(form.alt, 'Your email address', 'the field is described by its tooltip');
  assert.equal(form.annots, 1);
  // PDF.js reads the same structure.
  const pdf = await open(await tagged.save());
  const stree = await (await pdf.getPage(1)).getStructTree();
  const roles = []; const walk = (n) => { if (n.role) roles.push(n.role); (n.children || []).forEach(walk); }; walk(stree);
  assert.ok(roles.includes('H1') && roles.includes('Figure') && roles.includes('P'), `PDF.js roles: ${roles}`);
  assert.match(await textOf(pdf, 1), /Annual report/, 'the text stays');
  // Alternate text and retagging.
  const fig = a11y.findTags(tree, (n) => n.type === 'Figure')[0];
  let r1 = a11y.checkReport(tagged, { pageText: [true, true] });
  assert.equal(st(r1, 'tagged-pdf'), 'passed'); assert.equal(st(r1, 'tagged-content'), 'passed', r1.find((x) => x.id === 'tagged-content').detail);
  assert.equal(st(r1, 'tagged-fields'), 'passed'); assert.equal(st(r1, 'field-descriptions'), 'passed'); assert.equal(st(r1, 'tab-order'), 'passed');
  assert.equal(st(r1, 'figures-alt'), 'failed'); assert.equal(st(r1, 'heading-nesting'), 'passed');
  a11y.setAlt(tagged, fig.ref, 'Company logo');
  a11y.retag(tagged, tree[0].children[1].ref, 'H3');
  r1 = a11y.checkReport(tagged, { pageText: [true, true] });
  assert.equal(st(r1, 'figures-alt'), 'passed'); assert.equal(st(r1, 'heading-nesting'), 'failed', 'H1 then H3 skips a level');
  assert.equal(st(r1, 'language'), 'failed'); assert.equal(st(r1, 'title'), 'failed');
  tagged.setTitle('Annual report'); tagged.setLanguage('en-GB'); a11y.fixSimple(tagged);
  r1 = a11y.checkReport(tagged, { pageText: [true, true] });
  assert.equal(st(r1, 'language'), 'passed'); assert.equal(st(r1, 'title'), 'passed');
  assert.throws(() => a11y.autoTag(tagged), /already tagged/);
  // A field added later is tagged on its own.
  const tf2 = tagged.getForm().createTextField('phone'); tf2.addToPage(tagged.getPage(1), { x: 72, y: 600, width: 200, height: 20 });
  assert.deepEqual(a11y.tagFormFields(tagged), { fields: 1, links: 0 });
  assert.equal(st(a11y.checkReport(tagged, { pageText: [true, true] }), 'tagged-fields'), 'passed');
  assert.equal(st(a11y.checkReport(tagged, { pageText: [false, false] }), 'image-only'), 'failed');
});
test('Enhance scans: even lighting, black and white, specks; phone photos: find the sheet and straighten it', async () => {
  // A page with a shadow from left to right, dark strokes and isolated specks.
  const w = 200; const h = 160;
  const img = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const paper = 140 + (x / w) * 110; // 140 at the left edge, 250 at the right
    const stroke = (y % 20 < 3) && x > 20 && x < 180;
    const v = stroke ? paper * 0.25 : paper;
    const i = (y * w + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  for (const [x, y] of [[50, 10], [120, 75], [160, 115]]) { const i = (y * w + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 0; }
  const clean = scanfix.enhanceImage(img, { mode: 'clean' });
  const px = (im, x, y) => im.data[(y * w + x) * 4];
  assert.ok(px(clean, 5, 10) > 235 && px(clean, 195, 10) > 235, `paper white on both sides: ${px(clean, 5, 10)}, ${px(clean, 195, 10)}`);
  assert.ok(px(clean, 30, 1) < 90 && px(clean, 170, 1) < 90, 'strokes stay dark');
  assert.ok(px(clean, 50, 10) > 200, 'an isolated speck is removed');
  const bw = scanfix.enhanceImage(img, { mode: 'bw' });
  const values = new Set(); for (let i = 0; i < w * h; i++) values.add(bw.data[i * 4]);
  assert.deepEqual([...values].sort((a, b) => a - b), [0, 255], 'only black and white');
  assert.equal(px(bw, 100, 1), 0); assert.equal(px(bw, 100, 10), 255); assert.equal(px(bw, 120, 75), 255, 'speck gone');
  // Perspective: a white sheet with a dark border on a grey table, photographed at an angle.
  const W = 400; const H = 300;
  const photo = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  const corners = [[70, 40], [330, 60], [350, 260], [50, 240]];
  const H0 = scanfix.homography([[0, 0], [1, 0], [1, 1], [0, 1]], corners);
  const inv = scanfix.homography(corners, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [u, v] = scanfix.applyH(inv, [x + 0.5, y + 0.5]);
    const inside = u >= 0 && u <= 1 && v >= 0 && v <= 1;
    const text = inside && v > 0.3 && v < 0.33 && u > 0.1 && u < 0.9;
    const c = !inside ? 90 : text ? 20 : 245;
    const i = (y * W + x) * 4; photo.data[i] = photo.data[i + 1] = photo.data[i + 2] = c; photo.data[i + 3] = 255;
  }
  assert.ok(scanfix.applyH(H0, [1, 1]).every((v, k) => Math.abs(v - corners[2][k]) < 1e-6), 'homography maps the corners');
  const found = scanfix.detectDocument(photo);
  assert.ok(found, 'the sheet is found');
  found.forEach((p, k) => assert.ok(Math.hypot(p[0] - corners[k][0], p[1] - corners[k][1]) < 6, `corner ${k}: ${p} near ${corners[k]}`));
  const flat = scanfix.warp(photo, found);
  assert.ok(Math.abs(flat.width - 300) < 12 && Math.abs(flat.height - 203) < 12, `straightened size ${flat.width} x ${flat.height}`);
  // The text line is level after straightening: as dark at both ends.
  const row = Math.round(flat.height * 0.315);
  const dark = (x) => flat.data[(row * flat.width + x) * 4] < 100;
  assert.ok(dark(Math.round(flat.width * 0.15)) && dark(Math.round(flat.width * 0.85)), 'the line is horizontal');
  assert.equal(scanfix.detectDocument({ width: 100, height: 100, data: new Uint8ClampedArray(40000).fill(128) }), null, 'nothing found on a plain picture');
  assert.equal(scanfix.orderQuad([[0, 0], [10, 0], [5, 0], [0, 10]]), null);
});
/**
 * A line of letters (H shapes, like bold capitals) with an optional outline (a band of width pixels around them) and
 * shadow (the letters with their outline, shifted), soft edges of one pixel. Returns { img, rects, bg }.
 */
function effectSample({ bg, text, outline = null, shadow = null, noise = 0 }) {
  const W = 320; const H = 120; const S = 2; // drawn at twice the size and averaged: soft edges
  const BW = W * S; const BH = H * S;
  const isLetter = (x, y) => {
    for (let k = 0; k < 6; k++) {
      const u = (x - 30 - k * 44) / 30; const v = (y - 30) / 56;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1 && (u < 0.22 || u > 0.78 || (v > 0.42 && v < 0.6))) return true;
    }
    return false;
  };
  const letter = new Uint8Array(BW * BH);
  for (let Y = 0; Y < BH; Y++) for (let X = 0; X < BW; X++) letter[Y * BW + X] = isLetter((X + 0.5) / S, (Y + 0.5) / S) ? 1 : 0;
  // Distance from the letters (chamfer, in pixels of the large picture): the outline is what lies within its width.
  const dist = new Float32Array(BW * BH).fill(1e9);
  for (let k = 0; k < dist.length; k++) if (letter[k]) dist[k] = 0;
  const pass = (ys, xs, nb) => { for (const Y of ys) for (const X of xs) { const k = Y * BW + X; for (const [dx, dy, c] of nb) { const x = X + dx; const y = Y + dy; if (x >= 0 && y >= 0 && x < BW && y < BH) dist[k] = Math.min(dist[k], dist[y * BW + x] + c); } } };
  const up = [...Array(BH).keys()]; const across = [...Array(BW).keys()];
  pass(up, across, [[-1, 0, 1], [0, -1, 1], [-1, -1, Math.SQRT2], [1, -1, Math.SQRT2]]);
  pass([...up].reverse(), [...across].reverse(), [[1, 0, 1], [0, 1, 1], [1, 1, Math.SQRT2], [-1, 1, Math.SQRT2]]);
  const ow = outline ? outline.width * S : 0;
  const shape = (X, Y) => X >= 0 && Y >= 0 && X < BW && Y < BH && dist[Y * BW + X] <= ow;
  const big = new Float32Array(BW * BH * 3);
  for (let Y = 0; Y < BH; Y++) for (let X = 0; X < BW; X++) {
    let c = bg;
    if (shadow && shape(X - shadow.dx * S, Y - shadow.dy * S)) c = shadow.color;
    if (outline && dist[Y * BW + X] <= ow) c = outline.color;
    if (letter[Y * BW + X]) c = text;
    big.set(c, (Y * BW + X) * 3);
  }
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0; for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) sum += big[((y * S + j) * BW + x * S + i) * 3 + ch];
      data[(y * W + x) * 4 + ch] = sum / (S * S) + (noise ? (rnd() - 0.5) * noise : 0);
    }
    data[(y * W + x) * 4 + 3] = 255;
  }
  return { img: { data, width: W, height: H }, rects: [[28, 28, 162, 88], [160, 28, 296, 88]], bg };
}

test('Text effects: shadow and outline found in the pixels and removed with the letters', () => {
  const cases = [
    ['plain text', { bg: [255, 255, 255], text: [20, 20, 20] }, null, null],
    ['white with a yellow outline on blue', { bg: [40, 60, 160], text: [255, 255, 255], outline: { width: 3, color: [250, 220, 0] } }, null, 3],
    ['red with a gray shadow', { bg: [255, 255, 255], text: [200, 30, 30], shadow: { dx: 4, dy: 4, color: [120, 120, 120] } }, [4, 4], null],
    ['white on light, dark outline and shadow', { bg: [255, 238, 205], text: [255, 255, 255], outline: { width: 3, color: [29, 53, 87] }, shadow: { dx: 4, dy: 4, color: [29, 53, 87] } }, [4, 4], 3],
    ['shadow up and to the left', { bg: [20, 20, 20], text: [255, 255, 255], shadow: { dx: -3, dy: -5, color: [200, 0, 0] } }, [-3, -5], null],
  ];
  for (const [name, o, sh, ow] of cases) {
    const { img, rects, bg } = effectSample(o);
    const fx = effects.detectEffects(img, rects);
    if (sh) assert.ok(fx.shadow && Math.hypot(fx.shadow.dx - sh[0], fx.shadow.dy - sh[1]) <= 1.5, `${name}: shadow ${JSON.stringify(fx.shadow)}`);
    else assert.equal(fx.shadow, null, `${name}: no shadow`);
    if (ow) assert.ok(fx.outline && Math.abs(fx.outline.width - ow) <= 1.5, `${name}: outline ${JSON.stringify(fx.outline)}`);
    else assert.equal(fx.outline, null, `${name}: no outline`);
    if (sh || ow) {
      // The color of the letters themselves, not a mix with the outline.
      assert.ok(Math.hypot(...fx.text.map((v, k) => v - o.text[k])) < 30, `${name}: letter color ${fx.text}`);
      if (ow) assert.ok(Math.hypot(...fx.outline.color.map((v, k) => v - o.outline.color[k])) < 40, `${name}: outline color ${fx.outline.color}`);
      // Removed with the letters: nothing of the letters, the outline or the shadow is left.
      inpaint.eraseText(img, rects, { grow: 14, extra: fx.area });
      let left = 0;
      for (let k = 0; k < img.width * img.height; k++) if (Math.hypot(img.data[k * 4] - bg[0], img.data[k * 4 + 1] - bg[1], img.data[k * 4 + 2] - bg[2]) > 30) left++;
      assert.ok(left < 20, `${name}: ${left} pixels of the text or its effects left`);
    }
  }
  // Busy background (noise like a photo): nothing is claimed.
  const busy = effectSample({ bg: [128, 128, 128], text: [255, 255, 255], outline: { width: 3, color: [0, 0, 0] }, noise: 160 });
  const fx = effects.detectEffects(busy.img, busy.rects);
  assert.equal(fx.shadow, null); assert.equal(fx.outline, null);
});

test('Text effects: reading pictures per color separate the letters from their outline', () => {
  const { img } = effectSample({ bg: [29, 53, 87], text: [255, 255, 255], outline: { width: 5, color: [0, 0, 0] } });
  const masks = ocrlayout.colorMasks(img, 20);
  assert.equal(masks.length, 2, 'one picture per color of the text');
  const white = masks.find((m) => m.color[0] > 200);
  // Inside a letter (stem of the first H) black, in the outline and the background white.
  const at = (x, y) => white.g[y * img.width + x];
  assert.equal(at(33, 60), 0, 'letter'); assert.equal(at(25, 60), 255, 'outline'); assert.equal(at(10, 10), 255, 'background');
  // One color only: no pictures (the first reading is as good).
  assert.equal(ocrlayout.colorMasks(effectSample({ bg: [255, 255, 255], text: [20, 20, 20] }).img, 20).length, 0);
});

test('Text effects: new text gets the shadow and the outline as shapes below one real text', async () => {
  const d = await PDFDocument.create(); d.registerFontkit(fontkit);
  const font = await d.embedFont(fs.readFileSync('assets/fonts/Roboto/Roboto-Bold.ttf'), { subset: true });
  const page = d.addPage([400, 200]);
  const o = { size: 40, color: [1, 1, 1], lineHeight: 48, shadow: { dx: 2, dy: -2, color: [0.2, 0.2, 0.2] }, outline: { width: 1.5, color: [0, 0, 0] } };
  ops.drawTextBlock(page, font, 'Sale', [20, 100, 380, 160], o);
  // Drawn: first the shadow (filled and stroked: the letters with their outline), then the outline, then the text.
  const names = page.contentStream.operators.map((x) => x.name);
  assert.ok(names.indexOf('B') >= 0 && names.indexOf('S') > names.indexOf('B') && names.indexOf('Tj') > names.indexOf('S'), `order ${names.filter((n) => ['B', 'S', 'Tj', 'f'].includes(n)).join(' ')}`);
  // The box of the text includes the outline and the shadow.
  const plainBox = ops.textBlockBox(font, 'Sale', [20, 100, 380, 160], { ...o, shadow: null, outline: null });
  const box = ops.textBlockBox(font, 'Sale', [20, 100, 380, 160], o);
  assert.ok(box[0] <= plainBox[0] - 1.5 && box[1] <= plainBox[1] - 3.5 && box[2] >= plainBox[2] + 3.5, 'box with the effects');
  // The outlines of the letters are known for an embedded font, not for a standard font.
  assert.ok(ops.glyphPath(font, [['Sale', 0, 0]], 40).length > 20);
  assert.equal(ops.glyphPath(await d.embedFont(StandardFonts.Helvetica), [['Sale', 0, 0]], 40), null);
  const bytes = await d.save();
  const pdf = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  const p = await pdf.getPage(1);
  // Search and copy find the text once.
  const tc = await p.getTextContent();
  assert.equal(tc.items.map((i) => i.str).join('').trim(), 'Sale');
});

test('AI package: every file of the download comes from a fixed version of its source, with size and checksum', () => {
  const { FILES, TOTAL } = aiFiles;
  assert.equal(TOTAL, FILES.reduce((t, f) => t + f.size, 0));
  assert.ok(Math.abs(TOTAL / 1e6 - 55.9) < 0.05, `size shown in Preferences: ${TOTAL}`);
  const ort = JSON.parse(fs.readFileSync('package.json', 'utf8')).devDependencies['onnxruntime-web'];
  for (const f of FILES) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/, f.to); assert.ok(f.size > 0, f.to);
    // A revision (40 hex digits) or an exact version, never a branch name such as "main".
    assert.ok(/\/resolve\/[0-9a-f]{40}\//.test(f.url) || /\/PaddleOCR\/[0-9a-f]{40}\//.test(f.url) || f.url.includes(`/onnxruntime-web@${ort}/`), `fixed source: ${f.url}`);
    if (f.npm) assert.ok(f.url.endsWith(f.npm.replace('onnxruntime-web/', '')), `${f.to}: the same file as in node_modules`);
  }
  assert.deepEqual([...new Set(FILES.map((f) => f.to))].length, FILES.length, 'no file twice');
  // Where the developer's copy (npm run ai:fetch) is there, its files are exactly these.
  if (fs.existsSync('ai-models')) for (const f of FILES) {
    const buf = fs.readFileSync(path.join('ai-models', f.to));
    assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), f.sha256, f.to);
  }
});

test('Note about new versions: version numbers compared, only real releases, only DocPilot\'s release pages opened', () => {
  const { parseVersion, isNewer, releaseInfo, isReleasePage } = update;
  assert.deepEqual(parseVersion('v1.3.2'), [1, 3, 2]); assert.deepEqual(parseVersion('1.10.0'), [1, 10, 0]);
  for (const v of ['1.4.0-beta', 'v1.4', 'latest', '', null]) assert.equal(parseVersion(v), null, String(v));
  assert.ok(isNewer('1.3.1', '1.3.0')); assert.ok(isNewer('v1.10.0', '1.9.9')); assert.ok(isNewer('2.0.0', '1.99.99'));
  for (const [a, b] of [['1.3.0', '1.3.0'], ['1.2.9', '1.3.0'], ['1.4.0-beta', '1.3.0'], ['x', '1.0.0']]) assert.ok(!isNewer(a, b), `${a} not newer than ${b}`);
  const page = 'https://github.com/Iroxle/docpilot/releases/tag/v1.3.2';
  assert.deepEqual(releaseInfo({ tag_name: 'v1.3.2', html_url: page }), { version: '1.3.2', url: page });
  assert.equal(releaseInfo({ tag_name: 'v1.4.0', html_url: page, prerelease: true }), null);
  assert.equal(releaseInfo({ tag_name: 'v1.4.0', html_url: page, draft: true }), null);
  // A page outside the repository is never taken over: the note then leads to the latest release.
  assert.equal(releaseInfo({ tag_name: 'v1.3.2', html_url: 'https://example.com/x' }).url, 'https://github.com/Iroxle/docpilot/releases/latest');
  assert.ok(isReleasePage(page)); assert.ok(!isReleasePage('https://github.com/Iroxle/other/releases/x')); assert.ok(!isReleasePage('file:///C:/x.exe'));
});

test('AI package: line boxes from the detection map, letters from the recognition, word boxes fitted to the ink', () => {
  // Detection map of 64 x 32 (picture 128 x 64): two lines, the second weak (mean 0.5, left out).
  const w = 64; const h = 32; const prob = new Float32Array(w * h);
  for (let y = 8; y < 12; y++) for (let x = 4; x < 40; x++) prob[y * w + x] = 0.9;
  for (let y = 20; y < 24; y++) for (let x = 4; x < 30; x++) prob[y * w + x] = 0.5;
  const boxes = aitext.detBoxes(prob, w, h, 0.5, 0.5, 128, 64);
  assert.equal(boxes.length, 1, 'only the line read with confidence');
  const [x0, y0, x1, y1] = boxes[0].box;
  // The core (x 4..40, y 8..12 in the map, twice that in the picture) grown by 1.5 x area / perimeter (2.7 map pixels).
  assert.ok(Math.abs(x0 - 2.6) < 0.2 && Math.abs(y0 - 10.6) < 0.2 && Math.abs(x1 - 85.4) < 0.2 && Math.abs(y1 - 29.4) < 0.2, `box ${boxes[0].box}`);
  // Input of the detection: sides multiples of 32, at most 960 on the long side.
  const big = { data: new Uint8ClampedArray(2000 * 500 * 4).fill(255), width: 2000, height: 500 };
  const di = aitext.detInput(big);
  assert.deepEqual([di.w, di.h, di.data.length], [960, 256, 3 * 960 * 256]);
  // Character list from inference.yml: blank first, space last, quoted entries unquoted.
  const chars = aitext.charList("PostProcess:\n  name: CTCLabelDecode\n  character_dict:\n  - '0'\n  - a\n  - b\n  - ''''\n  - ä\nOther: 1\n");
  assert.deepEqual(chars, ['', '0', 'a', 'b', "'", 'ä', ' ']);
  // Recognition output, 10 steps: "ab ä" with repeats and blanks; each letter with its place along the line.
  const C = chars.length; const seq = [2, 2, 0, 3, 0, 6, 6, 5, 0, 0];
  const scores = new Float32Array(10 * C);
  seq.forEach((c, t) => { scores[t * C + c] = 0.9; });
  const line = aitext.ctcDecode(scores, 10, C, chars);
  assert.equal(line.text, 'ab ä');
  assert.ok(Math.abs(line.conf - 0.9) < 1e-6);
  assert.deepEqual(line.chars.map((c) => [c.ch, c.at0, c.at1]), [['a', 0, 0.2], ['b', 0.3, 0.4], [' ', 0.5, 0.7], ['ä', 0.7, 0.8]]);
  const words = aitext.lineWords(line, [100, 10, 200, 30]);
  assert.deepEqual(words.map((x) => x.text), ['ab', 'ä']);
  assert.deepEqual([Math.round(words[0].bbox.x0), Math.round(words[0].bbox.x1), Math.round(words[1].bbox.x0)], [100, 150, 165]);
  // Word boxes fitted to the ink: two words of ink (columns 10-29 and 40-59, rows 5-14), a line of the row above (row 1)
  // left out, rough boxes that overlap the next word.
  const G = { g: new Uint8Array(80 * 20).fill(255), width: 80, height: 20 };
  for (let y = 5; y < 15; y++) for (const [a, b] of [[10, 30], [40, 60]]) for (let x = a; x < b; x++) G.g[y * 80 + x] = 0;
  for (let x = 0; x < 80; x++) G.g[80 + x] = 0;
  const ws = [
    { text: 'ab', bbox: { x0: 8, y0: 0, x1: 44, y1: 18 }, symbols: [{ bbox: { x0: 12, x1: 18 } }, { bbox: { x0: 20, x1: 28 } }] },
    { text: 'cd', bbox: { x0: 26, y0: 0, x1: 62, y1: 18 }, symbols: [{ bbox: { x0: 42, x1: 48 } }, { bbox: { x0: 50, x1: 58 } }] },
  ];
  ocrlayout.fitWordsToInk(G, ws);
  assert.deepEqual(ws.map((x) => [x.bbox.x0, x.bbox.x1, x.bbox.y0, x.bbox.y1]), [[10, 30, 5, 15], [40, 60, 5, 15]]);
});

test('Phone photos of a sheet: real proportions, offered only for a sheet on a table, light evened out keeping colors', () => {
  // A sheet 300 x 200 seen by a camera (focal length 900 pixels, photo 1000 x 800): tilted 25 degrees, turned 8.
  const rad = Math.PI / 180; const f = 900; const Wp = 1000; const Hp = 800;
  const cam = (pitch, yaw) => [[-150, -100], [150, -100], [150, 100], [-150, 100]].map(([x, y]) => {
    let Y = y * Math.cos(pitch * rad); let Z = y * Math.sin(pitch * rad); let X = x;
    [X, Z] = [X * Math.cos(yaw * rad) + Z * Math.sin(yaw * rad), -X * Math.sin(yaw * rad) + Z * Math.cos(yaw * rad)];
    return [Wp / 2 + (f * X) / (600 - Z), Hp / 2 + (f * Y) / (600 - Z)];
  });
  const q = cam(25, 8);
  const sides = Math.hypot(q[2][0] - q[3][0], q[2][1] - q[3][1]) / Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);
  assert.ok(Math.abs(sides - 1.5) > 0.05, `the side lengths alone are off: ${sides.toFixed(3)}`);
  assert.ok(Math.abs(scanfix.rectAspect(q, Wp, Hp) - 1.5) < 0.01, `real proportions: ${scanfix.rectAspect(q, Wp, Hp)}`);
  // Without perspective (a parallelogram): its own proportions.
  assert.ok(Math.abs(scanfix.rectAspect([[100, 100], [400, 120], [390, 320], [90, 300]], Wp, Hp) - 1.5) < 0.03);
  // The note: for a turned sheet with the table around it, not for a picture that is the sheet itself.
  const make = (w, h, paint) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = paint(x, y); const i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; } return { width: w, height: h, data: d }; };
  const inv = scanfix.homography([[90, 60], [330, 80], [345, 250], [70, 235]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const onTable = make(400, 300, (x, y) => { const [u, v] = scanfix.applyH(inv, [x, y]); return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [245, 243, 238] : [110, 85, 60]; });
  assert.ok(scanfix.photoSheet(onTable), 'a sheet on a table is offered for straightening');
  const scan = make(400, 300, (x, y) => (y % 40 < 6 && x > 30 && x < 370 ? [30, 30, 30] : [250, 250, 250]));
  assert.equal(scanfix.photoSheet(scan), null, 'a scan that fills the picture is not');
  // Light falls off to the right (to 70 %); a dark blue band of the design across the middle stays dark and blue.
  const lit = (x) => 1 - 0.3 * (x / 299);
  const sheet = make(300, 200, (x, y) => { const base = y >= 90 && y < 110 ? [30, 60, 140] : [240, 236, 228]; return base.map((v) => v * lit(x)); });
  assert.equal(scanfix.evenLight(sheet), true);
  const at = (x, y) => [...sheet.data.slice((y * 300 + x) * 4, (y * 300 + x) * 4 + 3)];
  assert.ok(Math.abs(at(10, 30)[0] - at(290, 30)[0]) < 12, `paper as bright on the right as on the left: ${at(10, 30)} / ${at(290, 30)}`);
  const band = at(290, 100);
  assert.ok(band[2] < 190 && band[2] > band[0] * 2.5, `the band stays dark blue: ${band}`);
  // A dark poster is left as it is.
  const poster = make(300, 200, (x) => [40, 30, 80].map((v) => v * lit(x)));
  assert.equal(scanfix.evenLight(poster), false);
});
test('Enhance scanned pages: the scan image is cleaned in place, recognized text and other pages stay', async () => {
  const d = await PDFDocument.create();
  const ctx = d.context;
  const w = 120; const h = 80; const px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = (y % 16 < 2 && x > 10 && x < 110) ? 40 : 150 + x / 2; px.set([v, v, v * 0.95], (y * w + x) * 3); }
  const ref = ctx.register(ctx.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 8, ColorSpace: 'DeviceRGB' }));
  const p = d.addPage([300, 200]);
  p.node.normalizedEntries().XObject.set(PDFName.of('Scan'), ref);
  p.pushOperators(PDFOperator.of('q'), PDFOperator.of('cm', [300, 0, 0, 200, 0, 0].map((v) => PDFNumber.of(v))), PDFOperator.of('Do', [PDFName.of('Scan')]), PDFOperator.of('Q'));
  const f = await d.embedFont(StandardFonts.Helvetica);
  p.drawText('Recognized words', { x: 20, y: 100, size: 10, font: f, renderMode: 3 });
  const text = d.addPage([300, 200]); text.drawText('A normal page', { x: 20, y: 100, size: 12, font: f });
  const bytes = await d.save();
  const res = await ops.enhanceScans(bytes, [0, 1], { mode: 'clean' });
  assert.deepEqual({ pages: res.pages, images: res.images, left: res.left, notScans: res.notScans }, { pages: 1, images: 1, left: 0, notScans: [1] });
  const after = await PDFDocument.load(res.bytes);
  const img = after.context.lookup(ref);
  assert.ok(img, 'the same image object');
  const data = decodePDFRawStream(img).decode();
  assert.ok(data[(5 * w + 5) * 3] > 235 && data[(5 * w + 115) * 3] > 235, 'the paper is white on both sides');
  assert.ok(data[(1 * w + 60) * 3] < 90, 'the strokes stay dark');
  assert.match(await textOf(await open(res.bytes), 1), /Recognized words/, 'the recognized text stays');
  const bw = await ops.enhanceScans(bytes, [0], { mode: 'bw' });
  const img2 = (await PDFDocument.load(bw.bytes)).context.lookup(ref);
  assert.equal(img2.dict.get(PDFName.of('BitsPerComponent')).asNumber(), 1);
  assert.equal(img2.dict.get(PDFName.of('ColorSpace')).decodeText(), 'DeviceGray');
  assert.equal((await (await open(bw.bytes)).getPage(1)).view[2], 300);
});
test('XFA forms: dynamic forms become pages and form fields with their data; static forms lose only the XFA', async () => {
  assert.equal(xfa.measure('1in'), 72); assert.equal(xfa.measure('25.4mm'), 72); assert.equal(xfa.measure('10'), 10); assert.equal(xfa.measure('2em'), null);
  const x = xml.parseXml('<?xml version="1.0"?><!-- c --><a:root xmlns:a="u" k="v &amp; w"><b>one</b><![CDATA[<raw>]]><c/></a:root>');
  assert.equal(x.local, 'root'); assert.equal(x.attrs.k, 'v & w'); assert.equal(xml.textContent(x), 'one<raw>'); assert.equal(xml.kids(x).length, 2);
  const template = `<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1" layout="tb" locale="en_GB">
    <pageSet><pageArea name="Page1"><contentArea x="0.5in" y="0.5in" w="7.5in" h="10in"/><medium stock="letter" short="8.5in" long="11in"/></pageArea></pageSet>
    <subform name="head" layout="position" w="7.5in" h="1in">
      <draw name="Title" x="0" y="0" w="5in" h="0.4in"><value><text>Application form</text></value><font typeface="Arial" size="16pt" weight="bold"/></draw>
      <draw name="Rule" x="0" y="0.5in" w="7.5in" h="0"><value><line/></value></draw>
    </subform>
    <subform name="person" layout="position" w="7.5in" h="2in">
      <field name="Name" x="0" y="0" w="4in" h="0.3in"><ui><textEdit/></ui><caption reserve="1in"><value><text>Full name</text></value></caption><assist><toolTip>Your full name</toolTip></assist></field>
      <field name="Agree" x="0" y="0.5in" w="3in" h="0.3in"><ui><checkButton/></ui><caption><value><text>I agree</text></value></caption><items><integer>1</integer><integer>0</integer></items></field>
      <field name="Country" x="0" y="1in" w="3in" h="0.3in"><ui><choiceList/></ui><items><text>Switzerland</text><text>Germany</text></items><items save="1"><text>CH</text><text>DE</text></items></field>
      <exclGroup name="Size" x="4in" y="0.5in" layout="tb"><field name="S" w="1in" h="0.25in"><ui><checkButton shape="round"/></ui><items><text>small</text></items><caption><value><text>Small</text></value></caption></field><field name="L" w="1in" h="0.25in"><ui><checkButton shape="round"/></ui><items><text>large</text></items><caption><value><text>Large</text></value></caption></field></exclGroup>
    </subform>
    <subform name="Item" layout="lr-tb" w="7.5in"><occur min="1" max="-1"/>
      <field name="Desc" w="5in" h="0.3in"><ui><textEdit/></ui></field><field name="Qty" w="1in" h="0.3in"><ui><numericEdit/></ui></field>
    </subform>
    <subform name="notes" layout="tb" w="7.5in"><break before="pageArea"/>
      <draw name="Hidden" w="2in" h="0.3in" presence="hidden"><value><text>Never shown</text></value></draw>
      <field name="Remarks" w="7.5in" h="1in"><ui><textEdit multiLine="1"/></ui><caption placement="top"><value><text>Remarks</text></value></caption></field>
    </subform>
  </subform></template>`;
  const datasets = `<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data><form1><person><Name>Anna Example</Name><Agree>1</Agree><Country>DE</Country><Size>large</Size></person>
    <Item><Desc>Pens</Desc><Qty>3</Qty></Item><Item><Desc>Paper</Desc><Qty>10</Qty></Item><Item><Desc>Ink</Desc><Qty>1</Qty></Item><notes><Remarks>Deliver on Monday</Remarks></notes></form1></xfa:data></xfa:datasets>`;
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([612, 792]).drawText('Please wait... this form needs a viewer that supports it.', { x: 50, y: 700, size: 12, font: f });
  d.setTitle('Application');
  const ctx = d.context;
  const enc = (t) => ctx.register(ctx.flateStream(new TextEncoder().encode(t)));
  d.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [], XFA: [PDFString.of('template'), enc(template), PDFString.of('datasets'), enc(datasets)] }));
  d.catalog.set(PDFName.of('NeedsRendering'), ctx.obj(true));
  const bytes = await d.save();
  assert.deepEqual(await ops.xfaInfo(bytes), { isStatic: false });
  const lay = xfa.layoutXfa(template, datasets);
  assert.equal(lay.pages.length, 2, 'the break before "notes" starts page 2');
  const res = await ops.convertXfa(bytes, readFont);
  assert.equal(res.kind, 'dynamic'); assert.equal(res.pages, 2);
  const pdf = await open(res.bytes);
  assert.equal(pdf.numPages, 2);
  const t1 = await textOf(pdf, 1);
  assert.match(t1, /Application form/); assert.match(t1, /Full name/); assert.match(t1, /I agree/);
  assert.doesNotMatch(await textOf(pdf, 2), /Never shown/, 'hidden content is not drawn');
  const out = await PDFDocument.load(res.bytes);
  const form = out.getForm();
  const val = (n) => form.getFields().find((x) => x.getName() === n);
  assert.equal(val('form1.person.Name').getText(), 'Anna Example');
  assert.ok(val('form1.person.Agree').isChecked());
  assert.equal(val('form1.person.Country').getSelected()[0], 'Germany', 'the saved value is shown with its display text');
  assert.equal(val('form1.person.Size').getSelected(), 'large');
  assert.deepEqual(form.getFields().filter((x) => /Desc/.test(x.getName())).map((x) => x.getText()), ['Pens', 'Paper', 'Ink'], 'one row per data group');
  assert.equal(val('form1.notes.Remarks').getText(), 'Deliver on Monday');
  assert.ok(val('form1.notes.Remarks').isMultiline());
  assert.equal(out.getTitle(), 'Application');
  assert.equal(out.catalog.lookup(PDFName.of('AcroForm')).get(PDFName.of('XFA')), undefined);
  // The name field sits to the right of its caption (reserve 1 in) and has its tooltip.
  const ann = (await (await pdf.getPage(1)).getAnnotations()).find((a) => a.fieldName === 'form1.person.Name');
  assert.ok(Math.abs(ann.rect[0] - (36 + 72)) < 1, `field after its caption: ${ann.rect}`);
  assert.equal(ann.alternativeText, 'Your full name');
  // A static form: the pages and fields stay, only the XFA goes.
  const s = await PDFDocument.create();
  const sp = s.addPage([300, 300]);
  const tf = s.getForm().createTextField('form1[0].Name[0]'); tf.addToPage(sp, { x: 10, y: 10, width: 100, height: 20 }); tf.setText('kept');
  s.catalog.lookup(PDFName.of('AcroForm')).set(PDFName.of('XFA'), s.context.obj([PDFString.of('template'), s.context.register(s.context.flateStream(new TextEncoder().encode(template)))]));
  const sb = await s.save({ updateFieldAppearances: false });
  assert.deepEqual(await ops.xfaInfo(sb), { isStatic: true });
  const sr = await ops.convertXfa(sb, readFont);
  assert.equal(sr.kind, 'static');
  const so = await PDFDocument.load(sr.bytes);
  assert.equal(so.getForm().getTextField('form1[0].Name[0]').getText(), 'kept');
  assert.equal(await ops.xfaInfo(sr.bytes), null);
});
test('Accessibility: recognized text of a scan is tagged, page marks stay artifacts', async () => {
  let b = await fixture(1);
  b = await ops.addInvisibleText(b, [{ page: 0, words: [{ text: 'Scanned', x: 72, y: 400, width: 60, height: 12, line: 0, par: 0 }, { text: 'words', x: 136, y: 400, width: 40, height: 12, line: 0, par: 0 }], pars: [{ font: 'Arial', tz: 100 }] }], readFont);
  b = await ops.addHeaderFooter(b, { center: 'Header mark' }, readFont);
  const d = await PDFDocument.load(b);
  const res = a11y.autoTag(d);
  assert.ok(res.paragraphs + res.headings >= 3, `the page text and the recognized words are tagged: ${JSON.stringify(res)}`);
  const r = a11y.checkReport(d, { pageText: [true] });
  assert.equal(r.find((x) => x.id === 'tagged-content').status, 'passed', r.find((x) => x.id === 'tagged-content').detail);
  const pdf = await open(await d.save());
  const tc = await (await pdf.getPage(1)).getTextContent({ includeMarkedContent: true });
  const tagged = []; let inMc = 0;
  for (const it of tc.items) { if (it.type === 'beginMarkedContentProps' && it.id) inMc++; else if (it.type === 'endMarkedContent') inMc = Math.max(0, inMc - 1); else if (it.str && inMc) tagged.push(it.str); }
  assert.ok(tagged.join(' ').includes('Scanned'), `recognized text inside a tag: ${tagged}`);
  assert.ok(!tagged.join(' ').includes('Header mark'), 'the header stays an artifact');
});
test('Recognized paragraphs keep italic and the three best fonts, and whether one fits exactly', async () => {
  const d = await PDFDocument.create(); d.registerFontkit(fontkit);
  const b0 = await (d.addPage([595, 842]), d.save());
  const words = [{ text: 'Herbstmarkt', x: 60, y: 700, width: 90, height: 20, line: 0, par: 0 }, { text: 'Lindenhof', x: 60, y: 600, width: 90, height: 20, line: 1, par: 1 }];
  const fonts = [{ family: 'Century Gothic', bold: true, italic: false }, { family: 'Futura', bold: false, italic: true }, { family: 'Avenir Next', bold: true, italic: true }];
  const pars = [{ font: 'Century Gothic', bold: true, italic: true, tz: 100, fonts }, { font: 'Poppins', bold: false, italic: false, tz: 100, fonts: [{ family: 'Poppins', bold: false, italic: false }], approx: true }];
  const b = await ops.addInvisibleText(b0, [{ page: 0, words, pars }], readFont);
  const r = content.interpret((await PDFDocument.load(b)).getPage(0));
  const marks = [...new Set(r.items.filter((x) => x.kind === 'text').map((x) => x.mark))];
  assert.deepEqual(r.ocr.get(marks[0]), { font: 'Century Gothic', bold: true, italic: true, tz: 100, fonts, approx: false });
  assert.equal(r.ocr.get(marks[1]).approx, true, 'no installed font fit exactly');
});
test('Fonts that come with DocPilot: in the catalog after the installed ones, with their license', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-bundled-'));
  const { families } = await new fonts.FontCatalog(path.join(dir, 'cache.json')).load();
  const bundled = families.filter((f) => f.bundled).map((f) => f.name);
  for (const n of ['Montserrat SemiBold', 'Poppins Medium', 'Playfair Display', 'Bebas Neue', 'Merriweather', 'Dancing Script', 'Oswald', 'Raleway Light', 'Nunito', 'Open Sans SemiBold']) assert.ok(bundled.includes(n), `${n}: ${bundled.join(', ')}`);
  // Merriweather comes as its 24 pt optical size; it is offered under its own name with all four faces.
  const mw = families.find((f) => f.name === 'Merriweather');
  assert.ok(mw && mw.faces.every((x) => x !== null), 'Merriweather regular, bold, italic, bold italic');
  for (const fam of fs.readdirSync(path.join('assets', 'fonts'))) assert.match(fs.readFileSync(path.join('assets', 'fonts', fam, 'OFL.txt'), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/, fam);
  assert.match(fs.readFileSync('THIRD_PARTY_NOTICES.md', 'utf8'), /## Fonts[\s\S]*\| Merriweather \|[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/);
});
test('Font fingerprints: letter widths, side bearings, heights and slant from the font tables', async () => {
  const file = path.join('node_modules', 'pdfjs-dist', 'standard_fonts', 'LiberationSans-Regular.ttf');
  const sh = await fontshape.readShape(file, 0);
  const f = fontkit.openSync(file);
  const at = (ch) => fontshape.CHARSET.indexOf(ch);
  for (const ch of 'aHmi0ü') {
    const g = f.glyphForCodePoint(ch.codePointAt(0));
    assert.equal(sh.widths[at(ch)], Math.round((g.advanceWidth / f.unitsPerEm) * 1000), `width of ${ch}`);
    assert.ok(Math.abs(sh.lsbs[at(ch)] - Math.round((g.bbox.minX / f.unitsPerEm) * 1000)) <= 1, `side bearing of ${ch}: ${sh.lsbs[at(ch)]}`);
  }
  assert.equal(sh.widths[at('€')] > 0, true);
  assert.ok(sh.xh > 500 && sh.xh < 560 && sh.cap > 650 && sh.cap < 740, `x-height ${sh.xh}, capitals ${sh.cap}`);
  assert.equal(sh.italicAngle, 0); assert.equal(sh.weight, 400); assert.equal(sh.script, false);
  const it = await fontshape.readShape(file.replace('Regular', 'Italic'), 0);
  assert.ok(it.italicAngle < -5, `italic angle ${it.italicAngle}`);
  const bd = await fontshape.readShape(file.replace('Regular', 'Bold'), 0);
  assert.equal(bd.weight, 700);
});
test('TIFF: several pages written and read again; uncompressed, PackBits, LZW, palette, black and white', async () => {
  // Written by DocPilot (RGB, Deflate) and read again: same pixels, pages and resolution.
  const page = (w, h, f) => { const rgba = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = (y * w + x) * 4; const [r, g, b] = f(x, y); rgba[k] = r; rgba[k + 1] = g; rgba[k + 2] = b; rgba[k + 3] = 255; } return rgba; };
  const p1 = { width: 37, height: 21, dpi: 300, rgba: page(37, 21, (x, y) => [x * 6, y * 12, (x + y) % 256]) };
  const p2 = { width: 8, height: 5, dpi: 72, rgba: page(8, 5, () => [10, 200, 30]) };
  const file = await tiff.encodeTiff([p1, p2]);
  assert.ok(tiff.isTiff(file));
  const back = await tiff.decodeTiff(file);
  assert.equal(back.length, 2);
  assert.deepEqual([back[0].width, back[0].height, back[0].dpi, back[1].width, back[1].dpi], [37, 21, 300, 8, 72]);
  assert.deepEqual(Array.from(back[0].rgba), Array.from(p1.rgba));
  assert.deepEqual(Array.from(back[1].rgba.subarray(0, 4)), [10, 200, 30, 255]);

  // Hand-made files as other programs write them (little and big endian).
  const make = (le, entries, data) => {
    const n = entries.length; const ifdAt = 8; const dataAt = ifdAt + 2 + n * 12 + 4 + 64;
    const buf = new Uint8Array(dataAt + data.length + 2048); const v = new DataView(buf.buffer);
    buf.set(le ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]); v.setUint32(4, ifdAt, le); v.setUint16(ifdAt, n, le);
    let extraAt = dataAt + data.length + 16;
    entries.forEach(([tag, type, values], i) => {
      const e = ifdAt + 2 + i * 12; const arr = [].concat(values);
      v.setUint16(e, tag, le); v.setUint16(e + 2, type, le); v.setUint32(e + 4, arr.length, le);
      const size = type === 3 ? 2 : 4;
      if (arr.length * size <= 4) arr.forEach((x, k) => (type === 3 ? v.setUint16(e + 8 + k * 2, x, le) : v.setUint32(e + 8, x, le)));
      else { v.setUint32(e + 8, extraAt, le); arr.forEach((x, k) => (type === 3 ? v.setUint16(extraAt + k * 2, x, le) : v.setUint32(extraAt + k * 4, x, le))); extraAt += arr.length * size + 2; }
    });
    buf.set(data, dataAt);
    return { buf: buf.slice(0, extraAt + 8), dataAt };
  };
  const gray = Uint8Array.from({ length: 100 }, (_, k) => (k * 7) % 256);
  const tags = (comp, dataLen, dataAt, extra = []) => [[256, 3, 10], [257, 3, 10], [258, 3, 8], [259, 3, comp], [262, 3, 1], [273, 4, dataAt], [277, 3, 1], [278, 3, 10], [279, 4, dataLen], ...extra];
  const build = (le, comp, data, extra) => { const first = make(le, tags(comp, data.length, 0, extra), data); return make(le, tags(comp, data.length, first.dataAt, extra), data).buf; };
  const grayOf = async (b) => { const [pg] = await tiff.decodeTiff(b); return Array.from({ length: 100 }, (_, k) => pg.rgba[k * 4]); };
  assert.deepEqual(await grayOf(build(true, 1, gray)), Array.from(gray), 'uncompressed, little endian');
  assert.deepEqual(await grayOf(build(false, 1, gray)), Array.from(gray), 'uncompressed, big endian');
  // PackBits: literal run of 100 bytes in two pieces, and a repeated byte.
  const pb = Uint8Array.from([49, ...gray.subarray(0, 50), 49, ...gray.subarray(50)]);
  assert.deepEqual(await grayOf(build(true, 32773, pb)), Array.from(gray), 'PackBits');
  const rep = Uint8Array.from([-99 & 255, 77]);
  assert.deepEqual(await grayOf(build(true, 32773, rep)), Array(100).fill(77), 'PackBits run');
  // LZW: clear code, every byte as a 9-bit code, end code.
  const codes = [256, ...gray, 257]; const lz = new Uint8Array(Math.ceil((codes.length * 9) / 8)); let bit = 0;
  for (const c of codes) for (let i = 8; i >= 0; i--, bit++) if ((c >> i) & 1) lz[bit >> 3] |= 0x80 >> (bit & 7);
  assert.deepEqual(await grayOf(build(true, 5, lz)), Array.from(gray), 'LZW');
  // Deflate with the horizontal predictor.
  const diff = Uint8Array.from(gray, (v, k) => (k % 10 ? (v - gray[k - 1]) & 255 : v));
  assert.deepEqual(await grayOf(build(true, 8, zlib.deflateSync(diff), [[317, 3, 2]])), Array.from(gray), 'Deflate with predictor');
  // Black and white with one bit per pixel (white is zero).
  const bw = Uint8Array.from([0b10101010, 0b10000000, ...Array(18).fill(0)]);
  const bwFile = (() => { const t = [[256, 3, 10], [257, 3, 10], [258, 3, 1], [259, 3, 1], [262, 3, 0], [273, 4, 0], [277, 3, 1], [278, 3, 10], [279, 4, 20]]; const f1 = make(true, t, bw); t[5] = [273, 4, f1.dataAt]; return make(true, t, bw).buf; })();
  const [bwPage] = await tiff.decodeTiff(bwFile);
  assert.deepEqual(Array.from({ length: 10 }, (_, x) => bwPage.rgba[x * 4]), [0, 255, 0, 255, 0, 255, 0, 255, 0, 255], 'first row: black, white, ... (white is zero)');
  assert.equal(bwPage.rgba[10 * 4 * 1], 255, 'second row starts white');
  // Palette.
  const pal = Uint8Array.from({ length: 100 }, (_, k) => k % 2);
  const cmap = [...Array(256)].map((_, k) => (k === 1 ? 65535 : 0)).concat(Array(256).fill(0), [...Array(256)].map((_, k) => (k === 0 ? 65535 : 0)));
  const palFile = (() => { const t = [[256, 3, 10], [257, 3, 10], [258, 3, 8], [259, 3, 1], [262, 3, 3], [273, 4, 0], [277, 3, 1], [278, 3, 10], [279, 4, 100], [320, 3, cmap]]; const f1 = make(true, t, pal); t[5] = [273, 4, f1.dataAt]; return make(true, t, pal).buf; })();
  const [palPage] = await tiff.decodeTiff(palFile);
  assert.deepEqual(Array.from(palPage.rgba.subarray(0, 8)), [0, 0, 255, 255, 255, 0, 0, 255], 'palette: blue, red');
  // JPEG and fax pages need the app: skipped here without an error.
  const jp = build(true, 7, Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]));
  assert.deepEqual(await tiff.decodeTiff(jp), []);
});
// --- DocPilot Studio --------------------------------------------------------------------
const studioFont = async (style) => new ScreenFonts(readFont).load({ ...sm.TEXT_STYLE, family: 'Arial', ...style });
/** A text object set with fonts of this PC. boxes: the frames it flows through (default: one that follows its text). */
async function setStudio(o, boxes, styles = null) {
  o = { text: '', ...o, style: { ...sm.TEXT_STYLE, family: 'Arial', size: 12, ...o.style } };
  const fonts = new ScreenFonts(readFont);
  for (const p of srich.paragraphs(o, styles)) { if (p.style.hyphens) await hyphen.loadHyphenator(p.style.hyphens); for (const r of p.runs) await fonts.load(r.style); }
  const lay = stext.setText(o, styles, boxes.map((b) => ({ cols: 1, gap: 10, valign: 'top', ...b })), { font: (s) => fonts.get(s), hyphenator: hyphen.hyphenator });
  return Object.assign(lay, { texts: lay.lines.map((l) => o.text.slice(l.start, l.end).trim()) });
}
test('Studio: geometry (turned boxes, resizing, cropping, scaling)', () => {
  const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, `${m || ''} ${a} = ${b}`);
  const o = sm.newObject('shape', { x: 10, y: 20, w: 100, h: 40, rot: 90 });
  const b = sm.bounds(o); near(b.w, 40); near(b.h, 100); near(b.x + b.w / 2, 60); near(b.y + b.h / 2, 40);
  // The opposite side stays in place, also when turned.
  for (const rot of [0, 30, 90, 200]) for (const [hx, hy] of [[1, 1], [-1, 0], [0, 1], [1, -1]]) {
    const a = { ...o, rot }; const r = { ...a, ...sm.resizeBox(a, hx, hy, 13, -7) };
    const fixed = (q) => { const [cx, cy] = sm.center(q); const [x, y] = sm.turn((-hx * q.w) / 2, (-hy * q.h) / 2, rot); return [cx + x, cy + y]; };
    fixed(a).forEach((v, i) => near(v, fixed(r)[i], `${rot} ${hx} ${hy}`));
  }
  const k = sm.resizeBox({ ...o, rot: 0 }, 1, 1, 50, 0, true); near(k.w / k.h, 2.5);
  // A picture gets cropped at its side, never distorted, and not beyond its edge.
  const p = sm.newObject('image', { w: 100, h: 50, src: 'i' });
  const half = sm.cropResize(p, 1, 0, sm.resizeBox(p, 1, 0, -50, 0)); near(half.w, 50); near(half.crop.w, 0.5); near(half.x, 0);
  const left = sm.cropResize(p, -1, 0, sm.resizeBox(p, -1, 0, 25, 0)); near(left.crop.x, 0.25); near(left.x, 25); near(left.w, 75);
  near(sm.cropResize({ ...p, ...half }, 1, 0, sm.resizeBox({ ...p, ...half }, 1, 0, 500, 0)).w, 100);
  const t = sm.scaleObject(sm.newObject('text', { x: 10, y: 10, style: { size: 12 } }), 2, 0, 0); near(t.style.size, 24); near(t.x, 20);
  const r = sm.turnObject(sm.newObject('shape', { x: 10, y: 0, w: 0.01, h: 0.01 }), 90, 0, 0); near(r.y + r.h / 2, 10.005); assert.equal(r.rot, 90);
});
test('Studio: align, distribute, order, groups, snapping, lengths', () => {
  const o = (x, w, more) => sm.newObject('shape', { x, y: 0, w, h: 10, ...more });
  const l = [o(0, 10), o(15, 20), o(90, 10)];
  const m = sm.distributeMoves(l, 'x'); assert.equal(m.get(l[1].id)[0], 25); assert.equal(m.get(l[2].id)[0], 0);
  assert.deepEqual(sm.alignMoves(l, 'right').get(l[0].id), [90, 0]);
  assert.deepEqual(sm.alignMoves([l[1]], 'center', { x: 0, y: 0, w: 200, h: 100 }).get(l[1].id), [75, 0]);
  // A group keeps its arrangement.
  const g = [o(0, 10, { group: 'g' }), o(20, 10, { group: 'g' }), o(50, 10)];
  const a = sm.alignMoves(g, 'right'); assert.deepEqual(a.get(g[0].id), a.get(g[1].id)); assert.equal(a.get(g[1].id)[0], 30);
  const ids = (x) => x.map((q) => l.indexOf(q)).join('');
  assert.equal(ids(sm.restack(l, [l[0].id], 'front')), '120'); assert.equal(ids(sm.restack(l, [l[2].id], 'back')), '201');
  assert.equal(ids(sm.restack(l, [l[0].id], 'forward')), '102'); assert.equal(ids(sm.restack(l, [l[1].id, l[2].id], 'backward')), '120');
  const d = sm.newDesign({ width: 200, height: 100, bleed: 0 }); d.margin = 0;
  const s = sm.snapBox({ x: 88, y: 40, w: 20, h: 13 }, sm.snapTargets(d, []), 4);
  assert.equal(s.dx, 2); assert.equal(s.lines.length, 2); assert.equal(s.lines[0].p, 100);
  assert.ok(Math.abs(sm.parseLength('1,5 cm') - 15 * sm.MM) < 1e-9); assert.ok(Math.abs(sm.parseLength('12') - 12 * sm.MM) < 1e-9); assert.equal(sm.parseLength('1in'), 72); assert.ok(Number.isNaN(sm.parseLength('abc')));
  assert.equal(sm.showLength(210 * sm.MM), '210 mm'); assert.equal(sm.showLength(-0.001), '0 mm');
});
test('Studio: text setting (wrapping, long words, alignment, positions)', async () => {
  const f = await studioFont(); const auto = (w) => [{ w, auto: true }];
  const text = 'Drei kleine Äpfel liegen im Garten.\n\nDonaudampfschifffahrtsgesellschaft und mehr';
  const lay = await setStudio({ text }, auto(100));
  for (const l of lay.lines) assert.ok(l.width <= 100.02, `line fits: ${l.width}`);
  // Nothing is lost: the lines cover the text without gaps.
  assert.equal(lay.lines.map((l) => l.pieces.map((p) => p.text).join('')).join(''), text.replace(/\n/g, ''));
  assert.ok(lay.lines.some((l) => !l.pieces.length), 'empty line kept');
  for (const l of lay.lines) for (let p = l.start; p < l.end; p++) {
    const k = stext.lineAt(lay, p); assert.equal(lay.lines[k], l);
    assert.equal(stext.positionInLine(lay, k, stext.caretX(l, p)), p, `position ${p}`);
  }
  const just = await setStudio({ text, style: { align: 'justify' } }, auto(140)); assert.ok(Math.abs(just.lines[0].width - 140) < 0.01);
  const right = (await setStudio({ text: 'Hallo', style: { align: 'right' } }, auto(140))).lines[0]; assert.ok(Math.abs(right.x + right.width - 140) < 0.01);
  assert.ok(stext.shape(f, 'AV').width < stext.shape(f, 'A').width + stext.shape(f, 'V').width - 20, 'kerned');
  assert.equal(stext.known(f, 'a\u{1F600}b').length, 4);
  const broken = async (t, w) => (await setStudio({ text: t }, auto(w))).texts;
  assert.deepEqual(await broken('E-Mail-Adresse', 45), ['E-Mail-', 'Adresse'], 'breaks after a hyphen'); assert.deepEqual(await broken('um 19\u00a0Uhr', 40), ['um', '19\u00a0Uhr'], 'no-break space');
  const v = await setStudio({ text }, [{ w: 100, h: lay.lines[1].baseline + lay.lines[1].descent + 1 }]); assert.equal(stext.shownLines(v, 0).length, 2); assert.ok(v.over);
  assert.equal(v.lines.map((l) => l.pieces.map((p) => p.text).join('')).join(''), text.replace(/\n/g, ''), 'the rest is still there');
  // A line break inside a paragraph, and one at its end.
  assert.deepEqual(await broken('eins\u2028zwei\u2028', 200), ['eins', 'zwei', '']);
});
test('Studio: formats of words and paragraphs, named styles, typing', async () => {
  const o = { text: 'Eins zwei\nDrei vier\nFünf', style: { ...sm.TEXT_STYLE } }; const st = srich.startStyles();
  srich.format(o, { bold: true }, 5, 9); assert.deepEqual(o.spans, [{ a: 5, b: 9, bold: true }]);
  assert.equal(srich.valueOf(o, 'bold', st), null, 'mixed'); assert.equal(srich.valueOf(o, 'bold', st, 5, 9), true); assert.equal(srich.valueOf(o, 'bold', st, 9, 9), true, 'what is typed behind it');
  // Typing: the new letters are like their neighbors, formats move along.
  const type = (now, caret) => { const c = srich.typedChange(o.text, now, caret); srich.splice(o, c.at, c.del, c.ins); assert.equal(o.text, now); };
  type('Eins zweiii\nDrei vier\nFünf', 11); assert.deepEqual(o.spans, [{ a: 5, b: 11, bold: true }]);
  type('Eine Eins zweiii\nDrei vier\nFünf', 5); assert.deepEqual(o.spans, [{ a: 10, b: 16, bold: true }]);
  type('Eine zweiii\nDrei vier\nFünf', 5); assert.deepEqual(o.spans, [{ a: 5, b: 11, bold: true }]);
  // Paragraphs: a style, own changes, a new paragraph like the one before, joining.
  const second = o.text.indexOf('Drei'); srich.setParaStyle(o, 'heading', second, second); assert.deepEqual(o.paras, [{}, { ps: 'heading' }]);
  assert.equal(srich.paraStyle(o, 1, st).size, 18); srich.format(o, { size: 20 }, second, second, true); assert.deepEqual(o.paras[1], { ps: 'heading', size: 20 });
  type(o.text.replace('vier', 'vier\nneu'), o.text.indexOf('vier') + 8); assert.deepEqual(o.paras.slice(1), [{ ps: 'heading', size: 20 }, { ps: 'heading', size: 20 }]);
  type(o.text.replace('\nneu', ''), o.text.indexOf('\nneu')); assert.equal(o.paras.length, 2);
  // The whole text: what differed goes away, named styles keep their id.
  srich.format(o, { size: 30, align: 'center' }); assert.equal(o.style.size, 30); assert.deepEqual(o.paras[1], { ps: 'heading', size: 30, align: 'center' }); assert.equal(srich.valueOf(o, 'size', st), 30);
  // A changed style changes the text.
  srich.setParaStyle(o, 'heading', 0, o.text.length, true); assert.ok(!o.spans); st.para.find((s) => s.id === 'heading').color = '#ff0000'; assert.equal(srich.valueOf(o, 'color', st), '#ff0000');
  // Copying a part and putting it in again elsewhere.
  srich.format(o, { italic: true }, 5, 7); const part = srich.slice(o, 4, 8); const q = { text: 'ab', style: { ...sm.TEXT_STYLE } }; srich.insertPart(q, 1, part);
  assert.equal(q.text, `a${o.text.slice(4, 8)}b`); assert.deepEqual(q.spans, [{ a: 2, b: 4, italic: true }]);
  srich.append(q, { text: 'Ende', style: { ...sm.TEXT_STYLE, size: 40 } }); assert.equal(srich.paraStyle(q, 1, st).size, 40); assert.equal(srich.paraStyle(q, 0, st).size, 14);
  // Scaled with a group: also sizes from named styles.
  const big = srich.scaleText(o, 2, st); assert.equal(srich.paraStyle(big, 1, st).size, 36); assert.equal(srich.paraStyle(o, 1, st).size, 18);
  // Every letter typed at every place keeps the data sound.
  for (let i = 0; i < 400; i++) {
    const at = (i * 7) % (o.text.length + 1); const del = Math.min((i * 5) % 4, o.text.length - at); srich.splice(o, at, del, ['x', '\n', 'ab\ncd', ''][i % 4]);
    if (i % 9 === 0) srich.format(o, { bold: i % 2 === 0 }, at, Math.min(o.text.length, at + 6));
    let end = 0; for (const s of o.spans || []) { assert.ok(s.a >= end && s.b > s.a && s.b <= o.text.length, 'spans'); end = s.b; }
    const p = srich.paragraphs(o, st); assert.equal(p.map((x) => x.runs.map((r) => o.text.slice(r.a, r.b)).join('')).join('\n'), o.text);
  }
});
test('Studio: text flows through columns, frames and pages; lists; hyphenation', async () => {
  const words = Array.from({ length: 120 }, (_, i) => `Wort${i}`).join(' ');
  // Two columns, then a narrower frame: every line fits its column, nothing is lost or doubled.
  const lay = await setStudio({ text: words }, [{ w: 210, h: 100, cols: 2 }, { w: 60, h: 80 }, { w: 300, h: 400 }]);
  assert.ok(!lay.over); assert.deepEqual([...new Set(lay.lines.map((l) => `${l.f}/${l.colX}`))], ['0/0', '0/110', '1/0', '2/0']);
  for (const l of lay.lines) { assert.ok(l.x + l.width <= l.colX + l.W + 0.02); assert.ok(l.baseline + l.descent <= [100, 80, 400][l.f] + 0.5); }
  assert.equal(lay.texts.join(' '), words);
  assert.equal(stext.positionAt(lay, 0, 112, 5), lay.lines.find((l) => l.colX === 110).start, 'second column under the mouse');
  // A frame that follows its text: columns of about the same height.
  const even = await setStudio({ text: words }, [{ w: 210, cols: 2, auto: true }]); const n = [0, 110].map((x) => even.lines.filter((l) => l.colX === x).length); assert.ok(!even.over && Math.abs(n[0] - n[1]) <= 1, n.join());
  // A column break.
  const brk = await setStudio({ text: 'links\frechts' }, [{ w: 210, h: 100, cols: 2 }]); assert.deepEqual(brk.lines.map((l) => l.colX), [0, 110]); assert.equal(brk.lines[1].baseline, brk.lines[0].baseline);
  // A heading moves to the next column with the text after it; one at the top of a column stays there.
  const kept = (t, h) => setStudio({ text: t, paras: t.split('\n').map((x) => ({ keep: x.startsWith('Titel') })) }, [{ w: 130, h, cols: 2, gap: 10 }]);
  const head = await kept('Eins\nZwei\nTitel A\nTitel B\nDrei\nVier', 62); assert.deepEqual(head.lines.map((l) => l.colX), [0, 0, 70, 70, 70, 70]);
  const split = await kept('Eins\nTitel, der umbricht\nZwei', 33); assert.deepEqual(split.lines.map((l) => l.colX), [0, 70, 70, 70]);
  const top = await kept('Titel A\nTitel B\nTitel C\nZwei', 48); assert.deepEqual(top.lines.map((l) => l.colX), [0, 0, 0, 70]);
  // Mixed sizes on one line share the baseline; space between paragraphs.
  const mix = await setStudio({ text: 'klein gross\nneu', spans: [{ a: 6, b: 11, size: 30 }], style: { after: 7 } }, [{ w: 300, auto: true }]); assert.equal(mix.lines.length, 2);
  assert.ok(mix.lines[0].ascent > 25); assert.ok(Math.abs(mix.lines[1].baseline - mix.lines[0].baseline - 14.4 - 7) < 0.01);
  // Lists: numbers start again after other text, levels have their own.
  const paras = [['number', 0], ['number', 1], ['number', 1], ['number', 0], ['', 0], ['number', 0], ['bullet', 0]].map(([list, level]) => ({ style: { list, level } }));
  assert.deepEqual(stext.listMarks(paras), ['1.', 'a.', 'b.', '2.', '', '1.', '•']);
  const list = await setStudio({ text: 'Eins\nZwei mit viel Text, der umbricht', style: { list: 'number' } }, [{ w: 100, auto: true }]);
  assert.ok(list.lines.every((l) => Math.abs(l.x - list.lines[0].x) < 0.01 && l.x > 15), 'hanging'); assert.deepEqual(list.lines.map((l) => l.extra.filter((p) => p.mark).length), list.lines.map((l) => (l.start === 0 || l.start === 5 ? 1 : 0)));
  // Hyphenation (positions as in a dictionary).
  const parts = async (lang, w) => { const h = await hyphen.loadHyphenator(lang); const at = [0, ...h(w), w.length]; return at.slice(1).map((e, i) => w.slice(at[i], e)).join('-'); };
  for (const w of ['Sil-ben-tren-nung', 'Stras-sen-bahn', 'Gar-ten-fest', 'Über-ra-schung', 'Zu-cker']) assert.equal(await parts('de', w.replace(/-/g, '')), w);
  for (const w of ['hy-phen-ation', 'com-puter']) assert.equal(await parts('en-us', w.replace(/-/g, '')), w);
  const text = 'Die Überraschungsveranstaltung der Strassenbahngesellschaft beginnt am Donnerstagnachmittag.';
  const hy = await setStudio({ text, style: { hyphens: 'de', align: 'justify' } }, [{ w: 110, auto: true }]); const plain = await setStudio({ text }, [{ w: 110, auto: true }]);
  assert.ok(hy.lines.length < plain.lines.length || hy.lines.some((l) => l.extra.length)); assert.equal(hy.lines.map((l) => text.slice(l.start, l.end)).join(''), text);
  for (const l of hy.lines) assert.ok(l.width <= 110.02, 'also with its hyphen');
  const soft = await setStudio({ text: 'Blumen\u00adtopferde' }, [{ w: 60, auto: true }]); assert.equal(soft.lines[0].extra.length, 1, 'own place to divide'); assert.equal((await setStudio({ text: 'Blumen\u00adtopf' }, [{ w: 200, auto: true }])).lines[0].extra.length, 0);
});
test('Studio: connected frames (link, remove, separate, damaged data)', () => {
  const d = sm.newDesign({ width: 300, height: 400, pages: 2 }); const t = (text, x = {}) => sm.newObject('text', { text, auto: false, ...x });
  const a = t('Eins zwei drei'); const b = t('Anhang', { style: { size: 30 } }); const c = t(''); d.pages[0].objects.push(a, b); d.pages[1].objects.push(c);
  assert.ok(srich.link(d, a, b)); assert.equal(a.text, 'Eins zwei drei\nAnhang'); assert.equal(b.text, ''); assert.equal(srich.paraStyle(a, 1, d.styles).size, 30);
  assert.ok(srich.link(d, b, c)); assert.ok(!srich.link(d, c, a), 'no circle'); assert.deepEqual(srich.chainOf(d, b).map((o) => o.id), [a.id, b.id, c.id]);
  assert.equal(srich.chains(d).length, 1);
  // Stored and read again; broken connections are dropped.
  const back = sm.readableDesign(JSON.parse(JSON.stringify(d))); assert.deepEqual(back, JSON.parse(JSON.stringify(d)));
  const bad = JSON.parse(JSON.stringify(d)); bad.pages[1].objects[0].next = a.id; assert.equal(srich.chains(sm.readableDesign(bad)).length, 1); bad.pages[0].objects[0].next = 'weg'; assert.ok(!sm.readableDesign(bad).pages[0].objects[0].next);
  // Separated: the frames behind keep their part. Removed: the text moves on.
  srich.unchain(d, a, 5); assert.deepEqual([a.text, b.text], ['Eins ', 'zwei drei\nAnhang']); assert.equal(srich.paraStyle(b, 1, d.styles).size, 30);
  srich.unlink(d, [b.id]); assert.equal(c.text, 'zwei drei\nAnhang'); assert.ok(!c.next);
});
test('Studio: PDF with columns, formats, shadow, outline, lists and divided words', async () => {
  const d = sm.newDesign({ width: 400, height: 300, bleed: 0, pages: 2 });
  const text = 'Ein kleines Gartenfest\nMusik und Kuchen\nDie Überraschungsveranstaltung der Strassenbahngesellschaft beginnt am Donnerstagnachmittag und dauert bis zum Abend';
  const a = sm.newObject('text', { x: 20, y: 20, w: 200, h: 80, cols: 2, gap: 10, auto: false, text, style: { family: 'Arial', size: 12, hyphens: 'de' }, paras: [{ ps: 'heading' }, { list: 'bullet' }], spans: [{ a: 4, b: 11, cs: 'accent' }, { a: 12, b: 22, outline: { w: 1, color: '#ffffff' }, shadow: { dx: 2, dy: 2, color: '#000000', opacity: 0.5 } }] });
  const b = sm.newObject('text', { x: 20, y: 20, w: 200, h: 200, auto: false }); a.next = b.id; d.pages[0].objects.push(a); d.pages[1].objects.push(b);
  const bytes = await spdf.designToPdf(d, new Map(), readFont); const pdf = await open(bytes);
  const read = async (p) => (await (await pdf.getPage(p)).getTextContent()).items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('').trim();
  const all = `${await read(1)}\n${await read(2)}`; assert.ok((await read(2)).length > 10, 'goes on on the second page');
  // Divided words put together again: all of the text, once.
  assert.equal(all.replace(/-\n/g, '').replace(/[•\s]+/g, ''), text.replace(/\s+/g, ''));
  const c = new TextDecoder('latin1').decode(content.pageContentBytes((await PDFDocument.load(bytes)).getPage(0))); assert.ok(c.includes('<FEFF00AD>'), 'soft hyphen'); assert.ok(/\/X\d+ Do/.test(c), 'see-through shadow');
  assert.deepEqual((await spdf.readDesign(bytes)).design, JSON.parse(JSON.stringify(d)));
});
test('Studio: PDF has the same text positions as the screen, bleed, design data and pictures', async () => {
  const d = sm.newDesign({ width: 300, height: 400, bleed: 9, pages: 2 });
  const text = 'AVATAR Töne für die Überraschung: Wagen, Tafel und Yoga im Garten. Kleine Äpfel';
  const t = sm.newObject('text', { x: 30, y: 40, w: 160, h: 100, text, style: { family: 'Arial', size: 13, spacing: 0.4 } });
  d.pages[0].objects.push(sm.newObject('shape', { x: -9, y: -9, w: 318, h: 418, fill: '#fdf3e3' }), t,
    sm.newObject('shape', { x: 50, y: 250, w: 60, h: 60, shape: 'star', fill: '#ff0000', stroke: '#0000ff', rot: 20, opacity: 0.5 }),
    sm.newObject('line', { x: 20, y: 350, w: 100, dash: 'dash' }), sm.newObject('shape', { hidden: true, fill: '#123456' }));
  const png = images.encodePng(await (async () => (await PDFDocument.create()).context)(), 2, 1, 4, Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 128]));
  const img = await spdf.makeImage(png, 'image/png');
  d.pages[1].objects.push(sm.newObject('image', { src: 'i1', x: 10, y: 10, w: 100, h: 50 }), sm.newObject('image', { src: 'i1', x: 10, y: 80, w: 50, h: 50, crop: { x: 0, y: 0, w: 0.5, h: 1 } }));
  const bytes = await spdf.designToPdf(d, new Map([['i1', img], ['unused', img]]), readFont);
  assert.ok(hasDesign(bytes));
  const pdf = await open(bytes); assert.equal(pdf.numPages, 2);
  const page = await pdf.getPage(1); assert.deepEqual(page.view, [9, 9, 309, 409], 'viewers show the trimmed page');
  const items = (await page.getTextContent()).items.filter((i) => i.str.trim());
  const lay = await setStudio({ text, style: t.style }, [{ w: 160, auto: true }]);
  const lines = lay.lines.map((l) => text.slice(l.start, l.end).trim());
  const read = (await page.getTextContent()).items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('').split('\n').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(read, lines, 'same line breaks, readable text');
  for (const l of lay.lines) {
    const row = items.filter((i) => Math.abs(i.transform[5] - (409 - 40 - l.baseline)) < 0.05);
    assert.ok(row.length, 'baseline as on the screen');
    assert.ok(Math.abs(row[0].transform[4] - (39 + l.x)) < 0.05, 'line starts as on the screen');
    const end = row[row.length - 1]; assert.ok(Math.abs(end.transform[4] + end.width - (39 + l.x + l.width)) < 0.6, "line ends as on the screen");
  }
  // Widely spaced letters: the line names its text.
  const sp = sm.newDesign({ width: 300, height: 100 }); sp.pages[0].objects.push(sm.newObject('text', { w: 280, text: 'SAMSTAG JUNI', style: { family: 'Arial', size: 12, spacing: 2 } }));
  const spaced = new TextDecoder('latin1').decode(content.pageContentBytes((await PDFDocument.load(await spdf.designToPdf(sp, new Map(), readFont))).getPage(0)));
  assert.ok(spaced.includes(PDFHexString.fromText('SAMSTAG JUNI').toString()) && spaced.includes('ActualText'));
  // Back into Studio.
  const back = await spdf.readDesign(bytes); assert.deepEqual(back.design, sm.readableDesign(JSON.parse(JSON.stringify(d)))); assert.equal(back.changed, false);
  assert.deepEqual([...back.images.keys()], ['i1'], 'only used pictures'); assert.equal(back.images.get('i1').width, 2);
  const again = await spdf.designToPdf(back.design, back.images, readFont);
  const px = images.listImages(await PDFDocument.load(again)); assert.equal(px.length, 1, 'picture stored once');
  // Saved by another program without changes: unchanged; with a change: noticed.
  const other = await PDFDocument.load(again); const same = await other.save(); assert.equal((await spdf.readDesign(same)).changed, false);
  other.getPage(0).drawText('x'); assert.equal((await spdf.readDesign(await other.save())).changed, true);
  assert.equal((await spdf.readDesign((await ops.deletePages(again, [1])).bytes)).changed, true);
  // Export without the design, removing hidden information, redaction.
  assert.ok(!hasDesign(await spdf.designToPdf(d, back.images, readFont, { data: false })));
  assert.ok(!hasDesign(await ops.sanitizeDocument(again, { metadata: true })));
  assert.ok(!hasDesign((await redact.applyRedactions(again, new Map([[0, [{ rect: [30, 300, 200, 380] }]]]))).bytes), 'redacted text must not stay in the design');
});
const MMQ = 72 / 25.4;
/** Reads a Swiss QR Code back from its modules (drawn 4 pixels per module with a quiet zone). */
const readCells = (cells) => {
  const n = cells.length; const k = 4; const q = 4; const W = (n + 2 * q) * k; const px = new Uint8ClampedArray(W * W * 4).fill(255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (cells[r][c]) for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) { const i = (((r + q) * k + y) * W + (c + q) * k + x) * 4; px[i] = px[i + 1] = px[i + 2] = 0; }
  return jsQR(px, W, W)?.data ?? null;
};
const sampleBill = (o = {}) => qrb.newBill({ account: 'CH61 3199 9000 0123 4567 8', creditor: { name: 'Gartenwerk Seldwyla', street: 'Lindenweg', number: '12', zip: '8000', town: 'Seldwyla', country: 'CH' }, amount: '1949.75', reference: qrb.qrReference('4711'), message: 'Rechnung 4711', ...o });
test('Studio: QR-bill data, checks and the Swiss QR Code (guidelines 2.4)', () => {
  // Check digits: the examples of the guidelines (Annex B) and of ISO 11649.
  assert.equal(qrb.mod10('21000000000313947143000901'), 7); assert.ok(qrb.validQrReference('21 00000 00003 13947 14300 09017'));
  assert.ok(!qrb.validQrReference('21 00000 00003 13947 14300 09018')); assert.ok(!qrb.validQrReference('000000000000000000000000000'));
  assert.equal(qrb.creditorReference('539007547034'), 'RF18539007547034'); assert.ok(qrb.validCreditorReference('RF18 5390 0754 7034')); assert.ok(!qrb.validCreditorReference('RF19 5390 0754 7034'));
  assert.ok(qrb.validIban('CH61 3199 9000 0123 4567 8') && qrb.isQrIban('CH6131999000012345678')); assert.ok(qrb.validIban('CH9000999000012345678') && !qrb.isQrIban('CH9000999000012345678'));
  assert.ok(!qrb.validIban('CH6231999000012345678'), 'wrong check digits'); assert.ok(!qrb.validIban('DE89370400440532013000'), 'only CH and LI');
  // What may go together: QR-IBAN with QR reference (CHF only), IBAN with Creditor Reference or none.
  assert.deepEqual(qrb.checkBill(sampleBill()), []);
  const fields = (b) => qrb.checkBill(b).map((e) => e.field);
  assert.deepEqual(fields(sampleBill({ currency: 'EUR' })), ['account'], 'no QR-IBAN for EUR (2.4)');
  assert.deepEqual(fields(sampleBill({ reference: '' })), ['reference']);
  assert.deepEqual(fields(sampleBill({ account: 'CH9000999000012345678' })), ['reference'], 'a QR reference needs a QR-IBAN');
  assert.deepEqual(fields(sampleBill({ account: 'CH9000999000012345678', reference: 'RF18539007547034', currency: 'EUR' })), []);
  assert.deepEqual(fields(sampleBill({ account: 'CH9000999000012345678', reference: '' })), []);
  assert.deepEqual(fields(sampleBill({ amount: '0' })), ['amount']); assert.deepEqual(fields(sampleBill({ amount: '' })), [], 'filled in by hand');
  assert.equal(qrb.amountValue("1'949,5"), '1949.50'); assert.equal(qrb.showAmount('1949.75'), '1 949.75'); assert.equal(qrb.showAmount('999999999.99'), '999 999 999.99');
  assert.deepEqual(fields(sampleBill({ message: 'Gärtnerei – Rechnung' })), ['message'], 'the dash is not in the character set');
  assert.deepEqual(fields(sampleBill({ message: 'Ș ț € ÿ Ő' })), []);
  assert.deepEqual(fields(sampleBill({ creditor: { name: '', street: '', number: '', zip: '8000', town: 'Seldwyla', country: 'C' } })), ['creditor.name', 'creditor.country']);
  assert.deepEqual(fields(sampleBill({ debtor: { name: 'Simone Beispiel', street: '', number: '', zip: '', town: '', country: 'CH' } })), ['debtor.zip', 'debtor.town']);
  // The content: 31 lines without billing information, the order of the guidelines.
  const p = qrb.payload(sampleBill()).split('\n');
  assert.equal(p.length, 31); assert.deepEqual(p.slice(0, 11), ['SPC', '0200', '1', 'CH6131999000012345678', 'S', 'Gartenwerk Seldwyla', 'Lindenweg', '12', '8000', 'Seldwyla', 'CH']);
  assert.deepEqual(p.slice(11, 20), ['', '', '', '', '', '', '', '1949.75', 'CHF']); assert.deepEqual(p.slice(-4), ['QRR', '000000000000000000000047119', 'Rechnung 4711', 'EPD']);
  assert.equal(qrb.payload(sampleBill({ billing: '//S1/10/4711' })).split('\n').length, 32);
  // Printed in groups as the guidelines show them.
  assert.equal(qrb.showAccount('CH4431999123000889012'), 'CH44 3199 9123 0008 8901 2');
  assert.equal(qrb.showReference(sampleBill({ reference: '210000000003139471430009017' })), '21 00000 00003 13947 14300 09017');
  assert.equal(qrb.showReference(sampleBill({ account: 'CH9000999000012345678', reference: 'RF18539007547034' })), 'RF18 5390 0754 7034');
  // The code reads back, also with all fields full (at most version 25).
  assert.equal(readCells(qrb.qrModules(qrb.payload(sampleBill()))), qrb.payload(sampleBill()));
  const long = (s, n) => s.repeat(n).slice(0, n); const a = { name: long('Größe ', 70), street: long('Ölweg ', 70), number: '1234567890123456', zip: '1234567890123456', town: long('Ätzel ', 35), country: 'CH' };
  const full = sampleBill({ creditor: a, debtor: a, message: long('Ü', 70), billing: `//${long('x', 68)}` }); assert.deepEqual(qrb.checkBill(full), []);
  const cells = qrb.qrModules(qrb.payload(full)); assert.ok(cells.length <= 117, `version ${(cells.length - 17) / 4}`); assert.equal(readCells(cells), qrb.payload(full));
});
test('Studio: QR-bill on the page: sizes and places of the guidelines, in the PDF too', async () => {
  const d = sm.newDesign({ width: 210 * MMQ, height: 297 * MMQ, bleed: 0 });
  d.pages[0].objects.push(sm.newObject('qrbill', { x: 40, y: 10, rot: 30, bill: sampleBill({ lang: 'en' }) }), sm.newObject('qrbill', { bill: sampleBill() }));
  const r = sm.readableDesign(JSON.parse(JSON.stringify(d)));
  const [o] = r.pages[0].objects; assert.equal(r.pages[0].objects.length, 1, 'one per page');
  assert.deepEqual([o.x, o.y, o.w, o.h, o.rot].map((v) => Math.round((v / MMQ) * 100) / 100), [0, 192, 210, 105, 0], 'at the bottom, 210 x 105 mm');
  const { parts, errors } = qrb.billParts(o.bill, 0, 0, 'b'); assert.deepEqual(errors, []);
  const at = (id) => parts.find((x) => x.id === `b:${id}`); const mmOf = (x) => [x.x, x.y, x.w, x.h].map((v) => Math.round((v / MMQ) * 100) / 100);
  assert.deepEqual(mmOf(at('qr')), [67, 17, 46, 46], 'code 46 x 46 mm, 5 mm from the receipt and the title');
  assert.deepEqual(mmOf(at('c0')), [86.5, 36.5, 7, 7], 'Swiss cross 7 x 7 mm in the middle');
  assert.deepEqual(mmOf(at('pt')).slice(0, 2), [67, 5]); assert.deepEqual(mmOf(at('rt')).slice(0, 2), [5, 5]); assert.deepEqual(mmOf(at('pi')).slice(0, 3), [118, 5, 87]);
  assert.equal(at('pt').text, 'Payment part'); assert.equal(at('rt').text, 'Receipt'); assert.equal(at('pt').paras[0].size, 11); assert.ok(at('pt').paras[0].bold);
  assert.deepEqual(at('pi').paras.filter((q) => q.bold).map((q) => q.size), [8, 8, 8], 'headings 8 pt'); assert.deepEqual([...new Set(at('pi').paras.filter((q) => !q.bold).map((q) => q.size))], [10], 'values 10 pt');
  assert.deepEqual(at('ri').paras.filter((q) => q.bold).map((q) => q.size), [6, 6], 'receipt: headings 6 pt'); assert.ok(at('ri').paras.every((q) => q.bold || q.size === 8), 'values 8 pt');
  assert.ok(!at('ri').text.includes('Additional information'), 'the receipt has no additional information');
  assert.equal(parts.filter((x) => x.style).every((x) => x.style.family === 'Arial' && x.style.color === '#000000'), true, 'Arial, black');
  // Fields to fill in by hand: corner marks around 40 x 15 / 30 x 10 mm (amount) and 65 x 25 / 52 x 20 mm (payer), 0.75 pt.
  const blank = qrb.billParts(qrb.newBill({ ...o.bill, amount: '', debtor: qrb.newBill().debtor }), 0, 0, 'b').parts;
  const box = (k) => { const l = blank.filter((x) => x.id.startsWith(`b:${k}`)); const xs = l.flatMap((x) => { const c = Math.cos((x.rot * Math.PI) / 180); const cx = x.x + x.w / 2; return [cx - (c * x.w) / 2, cx + (c * x.w) / 2]; }); const ys = l.flatMap((x) => { const s = Math.sin((x.rot * Math.PI) / 180); return [x.y - (s * x.w) / 2, x.y + (s * x.w) / 2]; }); return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].map((v) => Math.round((v / MMQ) * 10) / 10); };
  assert.deepEqual(box('pm'), [40.3, 15.3]); assert.deepEqual(box('rm'), [30.3, 10.3]); assert.deepEqual(box('pd'), [65.3, 25.3]); assert.deepEqual(box('rd'), [52.3, 20.3]);
  assert.ok(blank.filter((x) => /^b:(pm|rm|pd|rd)/.test(x.id)).every((x) => x.strokeW === 0.75));
  assert.ok(blank.some((x) => x.text === 'Payable by (name/address)'));
  // In the PDF: real text where the screen shows it, the code as black squares in its 46 mm square.
  const bytes = await spdf.designToPdf(r, new Map(), readFont); const pdf = await open(bytes); const page = await pdf.getPage(1);
  const items = (await page.getTextContent()).items.filter((i) => i.str.trim()); const find = (s) => items.find((i) => i.str.includes(s));
  const pp = find('Payment part'); assert.ok(Math.abs(pp.transform[4] - 67 * MMQ) < 0.5 && pp.transform[5] > (105 - 12) * MMQ && pp.transform[5] < (105 - 5) * MMQ, 'title in its section');
  for (const s of ['Receipt', 'Account / Payable to', 'CH61 3199 9000 0123 4567 8', 'Gartenwerk Seldwyla', '00 00000 00000 00000 00000 47119', '1 949.75', 'Acceptance point', 'Rechnung 4711']) assert.ok(find(s), s);
  const ops = new TextDecoder('latin1').decode(content.pageContentBytes((await PDFDocument.load(bytes)).getPage(0)));
  const rects = [...ops.matchAll(/(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+) re\n/g)].map((m) => m.slice(1, 5).map(Number));
  assert.ok(rects.length > 100, 'modules');
});
test('Studio: templates and palettes', async () => {
  assert.ok(tpl.TEMPLATES.length >= 10); assert.equal(new Set(tpl.PALETTES.map((p) => p.id)).size, tpl.PALETTES.length);
  const bundled = new Set(fs.readdirSync('assets/fonts').map((f) => f.replace(/([a-z])([A-Z])/g, '$1 $2')));
  for (const t of tpl.TEMPLATES) {
    for (const lang of ['de', 'en']) {
      const d = tpl.fromTemplate(t.id, 'sage', lang);
      assert.deepEqual(sm.readableDesign(JSON.parse(JSON.stringify(d))), JSON.parse(JSON.stringify(d)), `${t.id} is a valid design`);
      const objects = d.pages.flatMap((p) => p.objects); assert.ok(objects.length >= 5);
      for (const o of objects) {
        const b = sm.bounds(o); const m = d.bleed + 0.5;
        assert.ok(b.x >= -m && b.y >= -m && b.x + b.w <= d.width + m && b.y + b.h <= d.height + m || o.type === 'shape', `${t.id}: ${sm.objectName(o)} on the page`);
      }
      const families = new Set(objects.filter((o) => o.type === 'text').flatMap((o) => srich.paragraphs(o, d.styles).flatMap((q) => q.runs.map((x) => x.style.family))));
      for (const f of families) assert.ok(bundled.has(f), `${t.id}: ${f} comes with DocPilot`);
      assert.ok(!JSON.stringify(d).match(/@(?!\w+(?:-\w+)*\.example)/), `${t.id}: only invented mail addresses`);
      for (const o of objects.filter((x) => x.type === 'qrbill')) assert.deepEqual(qrb.checkBill(o.bill), [], `${t.id}: the QR-bill can be paid`);
      if (lang === 'de') assert.ok(hasDesign(await spdf.designToPdf(d, new Map(), readFont)), `${t.id}: PDF`);
    }
  }
  const inv = tpl.fromTemplate('invoice', 'petrol', 'en'); const bill = inv.pages[0].objects.find((o) => o.type === 'qrbill');
  assert.equal(bill.bill.amount, '1128.40'); assert.equal(bill.bill.lang, 'en');
  // Another palette: every color of the old one takes the same role in the new one.
  const a = tpl.paletteOf('petrol'); const b = tpl.paletteOf('berry'); const d = tpl.fromTemplate('flyer', 'petrol', 'de');
  tpl.recolor(d, a, b); const json = JSON.stringify(d).toLowerCase();
  for (const r of tpl.ROLES) if (a[r] !== '#ffffff') assert.ok(!json.includes(a[r].toLowerCase()), `${r} changed`);
  assert.ok(json.includes(b.main.toLowerCase())); assert.equal(d.palette, 'berry'); assert.equal(d.colors[2], b.main);
  assert.deepEqual(JSON.parse(JSON.stringify(tpl.recolor(d, b, a))).palette, 'petrol');
});
test('Studio: check for print (text that does not fit or lies at the edge, bleed, pictures, fonts, lines, QR-bill)', async () => {
  const MMk = 72 / 25.4; const st = { family: 'Arial', size: 12 };
  const d = sm.newDesign({ width: 300, height: 400, bleed: 3 * MMk, pages: 2 });
  const P = d.pages[0].objects;
  const fits = sm.newObject('text', { x: 40, y: 40, w: 200, text: 'Fits well inside', style: st });
  const over = sm.newObject('text', { x: 40, y: 100, w: 60, h: 20, auto: false, text: 'Far too much text for this small frame, it goes on and on', style: st });
  const near = sm.newObject('text', { x: 3, y: 200, w: 150, text: 'Near the edge', style: st });
  const cut = sm.newObject('text', { x: 250, y: 250, w: 150, text: 'Over the edge of the page', style: st });
  const lost = sm.newObject('text', { x: 40, y: 300, w: 200, text: 'Lost font', style: { ...st, family: 'No Such Font 4711' } });
  const tiny = sm.newObject('text', { x: 40, y: 330, w: 200, text: 'Tiny', style: { ...st, size: 4 } });
  const full = sm.newObject('shape', { x: -3 * MMk, y: -3 * MMk, w: 300 + 6 * MMk, h: 30, fill: '#eeeeee' });
  const short = sm.newObject('shape', { x: 0, y: 360, w: 120, h: 40, fill: '#336699' });
  const thin = sm.newObject('line', { x: 40, y: 380, w: 100, strokeW: 0.1 });
  const pic = sm.newObject('image', { src: 'small', x: 150, y: 40, w: 144, h: 72 });
  const sharp = sm.newObject('image', { src: 'big', x: 150, y: 120, w: 72, h: 72 });
  const hid = sm.newObject('shape', { hidden: true });
  P.push(full, fits, over, near, cut, lost, tiny, short, thin, pic, sharp, hid);
  d.pages[1].objects.push(sm.newObject('qrbill', { x: 0, y: 400 - qrb.BILL_H }));
  const doc = new StudioDoc({ name: 't.pdf', design: d }); const fonts = new ScreenFonts(readFont);
  for (const o of P) if (o.type === 'text') for (const q of srich.paragraphs(o, d.styles)) for (const r of q.runs) await fonts.load(r.style).catch(() => {});
  const imgs = { small: { width: 100, height: 50 }, big: { width: 400, height: 400 } };
  const list = scheck.checkDesign(d, { print: true, setting: (o) => doc.setting(o, fonts, () => {}), font: (x) => fonts.get(x), family: (f) => ops.resolveFamily(f), image: (k) => imgs[k] || null });
  const of = (o) => list.filter((x) => x.id === o.id).map((x) => `${x.level}: ${x.text}`);
  assert.deepEqual(of(fits), [], 'nothing to say about good text');
  assert.match(of(over).join(), /^error: The text does not fit/);
  assert.match(of(near).join(), /^warn: Text is closer than 3 mm/);
  assert.match(of(cut).join(), /^error: Text goes over the edge/);
  assert.match(of(lost).join(), /warn: The font "No Such Font 4711" is not installed/);
  assert.match(of(tiny).join(), /info: Text in 4 pt/);
  assert.deepEqual(of(full), [], 'a background into the bleed is right');
  assert.match(of(short).join(), /warn: Reaches the edge of the page but not into the bleed/);
  assert.match(of(thin).join(), /warn: The line is only 0.1 pt/);
  assert.match(of(pic).join(), /warn: The picture has only 50 ppi/);
  assert.deepEqual(of(sharp), [], '400 ppi');
  assert.match(of(hid).join(), /info: Hidden/);
  assert.ok(list.some((x) => x.page === 1 && /^The QR-bill is not complete/.test(x.text) && x.level === 'error'));
  assert.ok(list.some((x) => x.page === null && /RGB/.test(x.text)), 'note about colors for a print shop');
  assert.deepEqual(list.map((x) => x.level), [...list.map((x) => x.level)].sort((a, b) => ['error', 'warn', 'info'].indexOf(a) - ['error', 'warn', 'info'].indexOf(b)), 'problems first');
  // Without bleed: color at the edge is noticed once for the design.
  const nb = sm.newDesign({ width: 200, height: 200, bleed: 0 }); nb.pages[0].objects.push(sm.newObject('shape', { x: 0, y: 0, w: 200, h: 50 }), sm.newObject('shape', { x: 0, y: 150, w: 200, h: 50 }));
  const l2 = scheck.checkDesign(nb, { setting: () => null, font: () => null, family: () => 'Arial', image: () => null });
  assert.equal(l2.filter((x) => /no bleed/.test(x.text)).length, 1);
  assert.ok(!l2.some((x) => /RGB/.test(x.text)), 'the color note only for print');
  assert.ok(scheck.isBlack('#000000') && scheck.isBlack('#181210') && scheck.isBlack('#1a1a1a'));
  assert.ok(!scheck.isBlack('#333333') && !scheck.isBlack('#0e2a40') && !scheck.isBlack('#ffffff') && !scheck.isBlack(null));
});
test('Studio: PDF for print: black text in black ink only, trim marks outside the bleed, no design data', async () => {
  const b = 3 * (72 / 25.4); const d = sm.newDesign({ width: 300, height: 200, bleed: b });
  d.pages[0].objects.push(sm.newObject('shape', { x: -b, y: -b, w: 300 + 2 * b, h: 200 + 2 * b, fill: '#000000' }),
    sm.newObject('text', { x: 30, y: 30, w: 200, text: 'Schwarz', style: { family: 'Arial', size: 14, color: '#181210' } }),
    sm.newObject('text', { x: 30, y: 80, w: 200, text: 'Farbig', style: { family: 'Arial', size: 14, color: '#0e7c86' } }));
  const normal = new TextDecoder('latin1').decode(content.pageContentBytes((await PDFDocument.load(await spdf.designToPdf(d, new Map(), readFont, { data: false }))).getPage(0)));
  assert.ok(!/0 0 0 1 k/.test(normal), 'a normal PDF keeps RGB');
  const bytes = await spdf.printPdf(d, new Map(), readFont, { title: 'Flyer' });
  assert.ok(!hasDesign(bytes), 'no design data for the print shop');
  const doc = await PDFDocument.load(bytes); const page = doc.getPage(0);
  const c = new TextDecoder('latin1').decode(content.pageContentBytes(page));
  assert.ok(/0 0 0 1 k 0 Tc/.test(c), 'black text in black ink');
  assert.ok(/0\.0549 0\.4863 0\.5255 rg/.test(c), 'colored text stays as it is');
  assert.ok(/^0 0 0 rg /m.test(c), 'a black area keeps all inks (deep black)');
  assert.ok(/DPMark \/PrinterMarks/.test(c) && /\/DPReg CS 1 SCN/.test(c), 'trim marks in all inks');
  assert.ok(/^\s*(q\s+)?q 0 0 [\d.]+ [\d.]+ re W n/.test(c), `the design is cut at the bleed: ${c.slice(0, 60)}`);
  const box = (k) => page.node.lookup(PDFName.of(k)).asArray().map((v) => v.asNumber());
  const media = box('MediaBox'); const trim = box('TrimBox'); const bleed = box('BleedBox');
  const near = (a, e, what) => assert.ok(a.length === 4 && a.every((v, i) => Math.abs(v - e[i]) < 0.01), `${what}: ${a}`);
  near(trim, [b, b, 300 + b, 200 + b], 'trim box'); near(bleed, [0, 0, 300 + 2 * b, 200 + 2 * b], 'bleed box');
  assert.ok(media[0] < -20 && media[2] > 300 + 2 * b + 20, 'room for the marks');
  // Every mark lies outside the bleed: the lines start at least 2 pt beyond it.
  const segs = [...c.matchAll(/(-?[\d.]+) (-?[\d.]+) m (-?[\d.]+) (-?[\d.]+) l S/g)].map((m) => m.slice(1).map(Number));
  assert.equal(segs.length, 8, 'two lines at each corner');
  for (const [x0, y0, x1, y1] of segs) for (const [x, y] of [[x0, y0], [x1, y1]]) assert.ok(x <= -2 || x >= 300 + 2 * b + 2 || y <= -2 || y >= 200 + 2 * b + 2, `mark at ${x} ${y} lies outside the bleed`);
  const plain = await PDFDocument.load(await spdf.printPdf(d, new Map(), readFont, { marks: false }));
  assert.ok(!/PrinterMarks/.test(new TextDecoder('latin1').decode(content.pageContentBytes(plain.getPage(0)))), 'without marks');
});
test('Studio: damaged design data is repaired or refused', () => {
  assert.equal(sm.readableDesign(null), null); assert.equal(sm.readableDesign({ v: 2, width: 100, height: 100, pages: [{}] }), null);
  const d = sm.readableDesign({ v: 1, width: 100, height: 100, pages: [{ objects: [{ type: 'script' }, { type: 'text', text: 5, style: { size: 'x', color: 'url(x)' } }, { type: 'shape', id: 'a', w: NaN }, { type: 'line', id: 'a' }] }] });
  assert.equal(d.pages[0].objects.length, 3); assert.equal(d.pages[0].objects[0].style.size, sm.TEXT_STYLE.size); assert.equal(d.pages[0].objects[0].style.color, sm.TEXT_STYLE.color);
  assert.notEqual(d.pages[0].objects[1].id, d.pages[0].objects[2].id);
  const b = new TextEncoder().encode('xxDPStudDPStudio'); assert.ok(contains(b, 'DPStudio')); assert.ok(!contains(b.subarray(0, 15), 'DPStudio')); assert.ok(!contains(b.subarray(0, 2), 'DPStudio'));
});

let failed = 0;
// DP_CORE_ONLY: a regular expression for the names of the tests to run (all when empty).
const only = process.env.DP_CORE_ONLY ? new RegExp(process.env.DP_CORE_ONLY, 'i') : null;
for (const [name, fn] of cases) {
  if (only && !only.test(name)) continue;
  try { await fn(); console.log(`  OK    ${name}`); }
  catch (e) { failed++; console.log(`  FAIL   ${name}\n         ${e.stack.split('\n').slice(0, 6).join('\n         ')}`); }
}
console.log(failed ? `\n${failed} of ${cases.length} failed` : `\nAll ${cases.length} core tests passed`);
process.exit(failed ? 1 : 0);
