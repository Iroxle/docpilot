// The design of a DocPilot Studio document inside its PDF. The PDF standard has a place for the data of the program that
// made a file: /PieceInfo in the catalog. There lies a compressed stream with the design (see studio/model.js) and
// references to the pictures of the pages, so that nothing is stored twice. Other programs ignore it.
// This file is small on purpose: every opened PDF is looked at for a design, the rest of Studio loads only when needed.
import { PDFDict, PDFName } from '@cantoo/pdf-lib';

/** Key in the dictionary of the design stream. Streams are never packed into object streams, so it can be found quickly. */
export const DESIGN_KEY = 'DPStudio';

/** Looks for a text in a file, jumping from one first letter to the next (much faster than comparing every byte). */
export function contains(bytes, needle) {
  const n = [...needle].map((c) => c.charCodeAt(0));
  const last = bytes.length - n.length;
  outer: for (let i = bytes.indexOf(n[0]); i >= 0 && i <= last; i = bytes.indexOf(n[0], i + 1)) {
    for (let k = 1; k < n.length; k++) if (bytes[i + k] !== n[k]) continue outer;
    return true;
  }
  return false;
}
export const hasDesign = (bytes) => contains(bytes, DESIGN_KEY);

/** Removes what programs stored for themselves (also the design): it can hold content that the pages no longer show. */
export function dropPrivateData(doc) {
  const K = PDFName.of('PieceInfo');
  for (const node of [doc.catalog, ...doc.getPages().map((p) => p.node)]) if (node instanceof PDFDict) node.delete(K);
}
