// "Show original" (Ctrl+Shift+O): the pages as they were when the document was opened, and frames around the spots
// that changed since. The frames are shown while "Edit PDF" is open and while the original is shown; they come from
// comparing the page now with the page as it was opened, so undo and redo update them by themselves. Nothing of this
// goes into the file or the printout.
import { pdfjs } from './document.js';
import { h, $, icon } from './util.js';
import { changedBoxes } from './pdf/changes.js';

const { AnnotationMode } = pdfjs;
const MAX_PIXELS = 24e6;
/** Longest side of the two pictures that are compared to find the changed spots, in pixels. */
const COMPARE_SIDE = 1000;

export class OriginalView {
  constructor(app) {
    this.app = app; this.on = false; this.cache = new Map();
  }
  get doc() { return this.app.doc; }
  get viewer() { return this.app.viewer; }
  /** Frames are shown while "Edit PDF" is open or while the original is shown. */
  get framing() { return !!this.doc && (this.on || !!this.app.editor?.on); }

  /** Shows the original (on = true), the current state (false) or switches between them. */
  async toggle(on = !this.on) {
    if (on === this.on || (on && !this.doc)) return;
    if (on) await this.app.editor?.commitInput?.();
    this.on = on;
    document.body.classList.toggle('show-original', on);
    this.refresh();
    if (this.app.editor?.on) this.app.editor.renderBar();
  }

  /** After switching or closing a document, or when "Edit PDF" opens or closes. */
  reset() {
    if (this.on) { this.on = false; document.body.classList.remove('show-original'); }
    this.refresh();
  }

  /** Draws the original and the frames on all drawn pages again (or removes them). */
  refresh() {
    for (const n of this.viewer.nodes) if (n.layers) this.paintPage(n.i);
    if (!this.framing) { this.cache.clear(); for (const d of this.app.docs || []) d.closeOriginal(); }
    this.renderPill();
  }

  /** Called by the viewer after it has drawn a page. */
  paintPage(i) {
    const n = this.viewer.node(i);
    if (!n?.layers) return;
    [...n.el.children].filter((c) => c.classList.contains('orig')).forEach((c) => c.remove());
    if (!this.framing) return;
    const doc = this.doc;
    if (this.on) this.drawOriginal(doc, n).catch((e) => console.warn('Show original', e));
    this.drawFrames(doc, n).catch((e) => console.warn('Changed spots', e));
  }

  /** The page as it was opened, over the page as it is now (it also keeps clicks from reaching the page). */
  async drawOriginal(doc, n) {
    const box = h('div', { class: 'orig orig-view' });
    n.el.append(box);
    const j = doc.origPage(n.i);
    if (j < 0) { box.classList.add('ready'); box.append(h('div', { class: 'orig-new' }, 'This page was added: it is not in the original.')); return; }
    const page = await (await doc.originalPdf()).getPage(j + 1);
    if (!box.isConnected) return;
    const vp = page.getViewport({ scale: this.viewer.scale, rotation: (page.rotate + this.viewer.viewRot) % 360 });
    let dpr = window.devicePixelRatio || 1;
    const px = vp.width * vp.height * dpr * dpr;
    if (px > MAX_PIXELS) dpr *= Math.sqrt(MAX_PIXELS / px);
    const canvas = h('canvas', { style: { width: `${vp.width}px`, height: `${vp.height}px` } });
    canvas.width = Math.floor(vp.width * dpr); canvas.height = Math.floor(vp.height * dpr);
    // With the comments the document had when it was opened.
    await page.render({ canvas, canvasContext: canvas.getContext('2d', { alpha: false }), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined, annotationMode: AnnotationMode.ENABLE }).promise;
    if (!box.isConnected) { canvas.width = 0; canvas.height = 0; return; }
    box.append(canvas);
    // A page that had another size: the rest of today's page is hatched.
    box.classList.toggle('resized', Math.abs(vp.width - n.el.clientWidth) > 2 || Math.abs(vp.height - n.el.clientHeight) > 2);
    box.classList.add('ready');
  }

  /** Frames around the changed spots of a page. */
  async drawFrames(doc, n) {
    const layer = h('div', { class: 'orig orig-frames' });
    n.el.append(layer);
    const rects = await this.changes(doc, n.i);
    if (!layer.isConnected || doc !== this.doc) return;
    const pad = 3;
    layer.replaceChildren(...rects.map((r) => {
      const c = this.viewer.rectToCss(n.i, r);
      return h('div', { class: 'orig-frame', style: { left: `${c.left - pad}px`, top: `${c.top - pad}px`, width: `${c.width + pad * 2}px`, height: `${c.height + pad * 2}px` } });
    }));
  }

  /** The changed spots of page i as page rectangles; remembered for this state of the document. */
  async changes(doc, i) {
    // While a changed document is loaded again (undo, redo, a change), its bytes are already new but its pages are
    // not: compare only afterwards, or the old page would be remembered for the new state.
    while (doc.swapping) await new Promise((r) => setTimeout(r, 30));
    const j = doc.origPage(i);
    // A page no change has drawn on since the document was opened looks as it did (it may have moved).
    if (doc.touched && !doc.touched.has(i) && j >= 0) return [];
    const c = this.cache.get(i);
    if (c && c.doc === doc && c.bytes === doc.bytes && c.j === j) return c.rects;
    const rects = this.compare(doc, i, j).catch((e) => { this.cache.delete(i); throw e; });
    this.cache.set(i, { doc, bytes: doc.bytes, j, rects });
    return rects;
  }

  /** Compares page i now with page j as it was opened: both drawn without comments and form fields, at the same scale. */
  async compare(doc, i, j) {
    const page = doc.page(i);
    const v = page.view;
    if (j < 0) return [[v[0], v[1], v[2], v[3]]];
    const orig = await (await doc.originalPdf()).getPage(j + 1);
    const scale = Math.min(2, COMPARE_SIDE / Math.max(v[2] - v[0], v[3] - v[1]));
    const vpA = page.getViewport({ scale, rotation: page.rotate });
    const vpB = orig.getViewport({ scale, rotation: orig.rotate });
    const w = Math.ceil(vpA.width); const hh = Math.ceil(vpA.height);
    const draw = async (p, vp) => {
      const c = document.createElement('canvas'); c.width = w; c.height = hh;
      const g = c.getContext('2d', { alpha: false, willReadFrequently: true });
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh);
      // A page of another size (or turned) is compared from its top left corner; what lies beyond counts as changed.
      const pc = document.createElement('canvas'); pc.width = Math.ceil(vp.width); pc.height = Math.ceil(vp.height);
      await p.render({ canvas: pc, canvasContext: pc.getContext('2d', { alpha: false }), viewport: vp, annotationMode: AnnotationMode.DISABLE }).promise;
      g.drawImage(pc, 0, 0); pc.width = 0; pc.height = 0;
      const data = g.getImageData(0, 0, w, hh).data; c.width = 0; c.height = 0;
      return data;
    };
    const a = await draw(page, vpA); const b = await draw(orig, vpB);
    return changedBoxes(a, b, w, hh).map((bx) => {
      const p = vpA.convertToPdfPoint(bx[0], bx[1]); const q = vpA.convertToPdfPoint(bx[2], bx[3]);
      return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    });
  }

  /** The switch for the bar of "Edit PDF" (compact: only the symbol, next to the controls of a selected block). */
  button(compact = false) {
    const title = 'Show the document as it was when it was opened (Ctrl+Shift+O). The changed spots are framed.';
    return h('button', { class: compact ? 'ib toggle' : 'btn toggle', type: 'button', 'aria-pressed': String(this.on), title, 'data-show-original': '', onpointerdown: (e) => e.preventDefault(), onclick: () => this.toggle() }, icon('compare'), compact ? null : 'Show original');
  }

  /** Outside "Edit PDF": a note above the pages while the original is shown. */
  renderPill() {
    let pill = $('#orig-pill');
    const want = this.on && !this.app.editor?.on;
    if (!want) { if (pill) pill.hidden = true; return; }
    if (!pill) { pill = h('div', { id: 'orig-pill' }); $('#propbar').after(pill); }
    pill.hidden = false;
    pill.replaceChildren(icon('compare'), h('span', {}, 'Original: the document as it was opened. Changed spots are framed.'), h('button', { class: 'btn primary', type: 'button', onclick: () => this.toggle(false) }, 'Show current'));
  }
}
