// Fonts of DocPilot Studio: the same faces for the screen and the PDF, chosen by getStyledFont() in pdf/ops.js.
import { PDFDocument } from '@cantoo/pdf-lib';
import { getStyledFont, resolveFamily, fontFamilies } from '../pdf/ops.js';

/** Fonts that are always there (Arial on Windows and Mac, the others come with DocPilot). */
const FALLBACK = ['Open Sans', 'Arial', 'Roboto', 'Lato'];
/** The family itself if it is installed, else a replacement. */
export const usableFamily = (family) => resolveFamily(family) || FALLBACK.map(resolveFamily).find(Boolean) || fontFamilies()[0];

/** The font of a text style in a document: {fk, features, bold, italic, pdf, family}. */
export async function fontIn(doc, style, readFont) {
  let last;
  for (const family of [...new Set([usableFamily(style.family), ...FALLBACK.map(resolveFamily).filter(Boolean)])]) {
    const r = await getStyledFont(doc, family, style, '', readFont);
    const fk = r.font.embedder?.font;
    if (typeof fk?.layout === 'function' && fk.unitsPerEm) return { fk, features: r.font.embedder.fontFeatures, bold: r.fakeBold, italic: r.fakeItalic, pdf: r.font, family };
    last = family;
  }
  throw new Error(`The font "${last}" could not be read.`);
}

/** Fonts for the screen: they stay loaded; get() returns a font that is there, load() fetches it. */
export class ScreenFonts {
  constructor(readFont) { this.readFont = readFont; this.map = new Map(); this.loading = new Map(); }
  key(s) { return `${s.family}/${s.bold ? 1 : 0}${s.italic ? 1 : 0}`; }
  get(style) { return this.map.get(this.key(style)) || null; }
  load(style) {
    const k = this.key(style);
    if (this.map.has(k)) return Promise.resolve(this.map.get(k));
    if (!this.loading.has(k)) this.loading.set(k, (async () => {
      this.doc ||= await PDFDocument.create();
      const f = await fontIn(this.doc, style, this.readFont);
      this.map.set(k, f); this.loading.delete(k);
      return f;
    })().catch((e) => { this.loading.delete(k); throw e; }));
    return this.loading.get(k);
  }
}
