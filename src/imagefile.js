// Images opened like PDFs: PNG, JPEG, WebP and TIFF (also with several pages) become a document with one page per
// image; after editing they can be saved as an image again, in the same format and at the same resolution.
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { imagesToPdf } from './pdf/ops.js';
import { pdfjs, RENDER_OPTS } from './document.js';
import { canvasBytes } from './util.js';
import { decodeTiff, encodeTiff, isTiff } from './pdf/tiff.js';

/** Image files that open like a PDF. */
export const IMAGE_FILE = /\.(png|jpe?g|webp|tiff?|gif|bmp|heic|heif)$/i;
/** Extensions for the file dialogs. */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'tif', 'tiff', 'gif', 'bmp', 'heic', 'heif'];
/** Formats DocPilot can write again (others are saved as PNG). */
const WRITABLE = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', tif: 'tiff', tiff: 'tiff' };
export const FORMAT_INFO = {
  png: { name: 'PNG image', ext: 'png', mime: 'image/png' },
  jpeg: { name: 'JPEG image', ext: 'jpg', mime: 'image/jpeg' },
  webp: { name: 'WebP image', ext: 'webp', mime: 'image/webp' },
  tiff: { name: 'TIFF image', ext: 'tif', mime: 'image/tiff' },
};
const extOf = (name) => (String(name).match(/\.([^.\\/]+)$/)?.[1] || '').toLowerCase();
/** Format in which an opened image is saved again: its own one, JPEG for photos (HEIC), PNG for GIF and BMP. */
export const saveFormatOf = (name) => WRITABLE[extOf(name)] || (/^hei[cf]$/.test(extOf(name)) ? 'jpeg' : 'png');
/** Can the image be saved into its own file again? Not GIF, BMP and HEIC: "Save" then asks for a new name. */
export const writesBack = (name) => !!WRITABLE[extOf(name)];

// --- Reading -------------------------------------------------------------------------------

/** The images of a file as PNG or JPEG: [{ bytes, mime, width, height, dpi }] (TIFF can have several). */
export async function imagePages(bytes, name, path = null) {
  const ext = extOf(name);
  const pages = [];
  // HEIC (iPhone photos): the operating system turns it into PNG (see dp:heic-to-png).
  if (ext === 'heic' || ext === 'heif') {
    if (!path) throw new Error('HEIC photos can only be opened from a file.');
    let png;
    // Only the message itself, without the technical prefix of the main process.
    try { png = await window.dp.heicToPng(path); } catch (e) { throw new Error(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    const bmp = await createImageBitmap(new Blob([png]));
    pages.push({ bytes: png, mime: 'image/png', width: bmp.width, height: bmp.height });
    bmp.close();
  } else if (ext === 'tif' || ext === 'tiff' || isTiff(bytes)) {
    for (const p of await decodeTiff(bytes, { jpeg: jpegTiles, fax: faxStrips })) {
      const png = await canvasBytes(rgbaCanvas(p.rgba, p.width, p.height), 'image/png');
      pages.push({ bytes: png, mime: 'image/png', dpi: p.dpi, width: p.width, height: p.height });
    }
    if (!pages.length) throw new Error('The TIFF file contains no image DocPilot can read.');
  } else if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') {
    const bmp = await createImageBitmap(new Blob([bytes]));
    pages.push({ bytes, mime: ext === 'png' ? 'image/png' : 'image/jpeg', width: bmp.width, height: bmp.height });
    bmp.close();
  } else {
    const bmp = await createImageBitmap(new Blob([bytes]));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
    pages.push({ bytes: await canvasBytes(c, 'image/png'), mime: 'image/png', width: c.width, height: c.height });
    c.width = 0;
  }
  return pages;
}

/**
 * Turns an image file into a PDF: one page per image (TIFF can have several), at the size given by the image's
 * resolution. Returns { bytes, source: { format, pages: [{ width, height, dpi }] } }; source tells how to save it again.
 */
export async function imageFileToPdf(bytes, name, path = null) {
  const pages = await imagePages(bytes, name, path);
  const pdf = await imagesToPdf(pages.map((p) => ({ bytes: p.bytes, mime: p.mime, dpi: p.dpi })));
  return { bytes: pdf, source: { format: saveFormatOf(name), pages: pages.map((p) => ({ width: p.width, height: p.height, dpi: p.dpi || null })) } };
}

/** Does a JPEG say that the camera was turned (EXIF orientation other than 1)? */
export function jpegTurned(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  for (let i = 2; i + 18 < b.length && b[i] === 0xff && b[i + 1] !== 0xda; i += 2 + v.getUint16(i + 2)) {
    if (b[i + 1] !== 0xe1 || v.getUint32(i + 4) !== 0x45786966) continue;
    const t = i + 10; const le = v.getUint16(t) === 0x4949; const ifd = t + v.getUint32(t + 4, le);
    if (ifd + 2 > b.length) return false;
    for (let k = 0, n = v.getUint16(ifd, le); k < n && ifd + 14 + k * 12 <= b.length; k++) if (v.getUint16(ifd + 2 + k * 12, le) === 0x112) return v.getUint16(ifd + 10 + k * 12, le) > 1;
    return false;
  }
  return false;
}

function rgbaCanvas(rgba, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
  return c;
}
/** JPEG strips or tiles, with the shared tables (tag 347) put in front of each piece. */
async function jpegTiles({ bytes, tables: tbl, offs, lens, W, H, tw, th, tiled, out }) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  const across = tiled ? Math.ceil(W / tw) : 1;
  for (let k = 0; k < offs.length; k++) {
    let piece = bytes.subarray(offs[k], offs[k] + lens[k]);
    if (tbl && tbl.length > 4) { const j = new Uint8Array(tbl.length - 2 + piece.length - 2); j.set(tbl.subarray(0, tbl.length - 2)); j.set(piece.subarray(2), tbl.length - 2); piece = j; }
    const bmp = await createImageBitmap(new Blob([piece], { type: 'image/jpeg' }));
    g.drawImage(bmp, tiled ? (k % across) * tw : 0, tiled ? Math.floor(k / across) * th : k * th); bmp.close();
  }
  out.set(g.getImageData(0, 0, W, H).data);
  c.width = 0;
  return out;
}

/** Fax strips (CCITT G3 and G4): decoded by PDF.js, each strip as an image of a small PDF. */
async function faxStrips({ bytes, offs, lens, W, H, th, comp, photo, t4, out }) {
  const d = await PDFDocument.create();
  const page = d.addPage([W, H]);
  let ops = '';
  for (let k = 0; k < offs.length; k++) {
    const rows = Math.min(th, H - k * th);
    const parms = { K: comp === 4 ? -1 : t4 & 1 ? 1 : 0, Columns: W, Rows: rows, BlackIs1: photo === 1, EncodedByteAlign: comp === 2 };
    const s = d.context.stream(bytes.slice(offs[k], offs[k] + lens[k]), { Type: 'XObject', Subtype: 'Image', Width: W, Height: rows, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'CCITTFaxDecode', DecodeParms: parms });
    const key = page.node.newXObject('S', d.context.register(s));
    ops += `q ${W} 0 0 ${rows} 0 ${H - k * th - rows} cm ${key} Do Q\n`;
  }
  page.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(ops)));
  const task = pdfjs.getDocument({ data: await d.save(), ...RENDER_OPTS });
  try {
    const p = await (await task.promise).getPage(1);
    const vp = p.getViewport({ scale: 1 });
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true, alpha: false });
    await p.render({ canvas: c, canvasContext: g, viewport: vp, background: 'white' }).promise;
    out.set(g.getImageData(0, 0, W, H).data);
    c.width = 0;
  } finally { task.destroy(); }
  return out;
}

// --- Writing -------------------------------------------------------------------------------

/**
 * The pages of the document as images at the resolution of the opened image (pixels per point of page 1, or of each
 * page), with comments and stamps drawn in. Returns one file per page, or one file with all pages for TIFF.
 * source: from imageFileToPdf; format: 'png', 'jpeg', 'webp' or 'tiff'.
 */
export async function documentToImages(doc, source, format) {
  const out = [];
  const first = doc.page(0).getViewport({ scale: 1 });
  const p0 = source?.pages?.[0];
  const perPt = p0 ? p0.width / first.width : 150 / 72;
  const tiff = [];
  for (let i = 0; i < doc.numPages; i++) {
    const proxy = doc.page(i);
    const base = proxy.getViewport({ scale: 1 });
    // Same pixel size as the image the page came from; added pages get the resolution of the first image.
    const own = source?.pages?.[i];
    const scale = own && i < source.pages.length ? own.width / base.width : perPt;
    const vp = proxy.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = own && i < source.pages.length && Math.abs(vp.width - own.width) < 2 ? own.width : Math.round(vp.width);
    c.height = own && i < source.pages.length && Math.abs(vp.height - own.height) < 2 ? own.height : Math.round(vp.height);
    const g = c.getContext('2d', { alpha: false, willReadFrequently: format === 'tiff' });
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await proxy.render({ canvas: c, canvasContext: g, viewport: vp, intent: 'print', annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE, annotationStorage: doc.pdf.annotationStorage }).promise;
    const dpi = own?.dpi || p0?.dpi || null;
    if (format === 'tiff') tiff.push({ width: c.width, height: c.height, rgba: g.getImageData(0, 0, c.width, c.height).data, dpi });
    else out.push(withDpi(await canvasBytes(c, FORMAT_INFO[format].mime, format === 'png' ? undefined : 0.92), format, dpi));
    c.width = 0;
  }
  if (format === 'tiff') return [await encodeTiff(tiff)];
  return out;
}

/** Keeps the resolution of the original image in the saved file (PNG: pHYs, JPEG: JFIF density). */
export function withDpi(bytes, format, dpi) {
  if (!dpi) return bytes;
  if (format === 'png') {
    const ppm = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21); const dv = new DataView(chunk.buffer);
    dv.setUint32(0, 9); chunk.set([0x70, 0x48, 0x59, 0x73], 4); dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
    dv.setUint32(17, crc32(chunk.subarray(4, 17)));
    // After the IHDR chunk (8 bytes signature + 25 bytes IHDR).
    const outB = new Uint8Array(bytes.length + 21); outB.set(bytes.subarray(0, 33)); outB.set(chunk, 33); outB.set(bytes.subarray(33), 54);
    return outB;
  }
  if (format === 'jpeg' && bytes[2] === 0xff && bytes[3] === 0xe0 && String.fromCharCode(bytes[6], bytes[7], bytes[8], bytes[9]) === 'JFIF') {
    const b = bytes.slice(); const d = Math.round(dpi);
    b[13] = 1; b[14] = d >> 8; b[15] = d & 255; b[16] = d >> 8; b[17] = d & 255;
    return b;
  }
  return bytes;
}
let crcTable = null;
function crc32(b) {
  if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
