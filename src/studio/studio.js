// DocPilot Studio: designing documents (flyers, posters, letters, ...). One working area for all open designs, with the
// toolbar, pages and layers on the left, properties on the right. Loaded when a design is opened for the first time.
import { h, $, icon, ibtn, toast, errToast, busy, contextMenu, messageBox, imageCodec } from '../util.js';
import { readFont, Doc } from '../document.js';
import { loadFonts } from '../fonts.js';
import { printDocument } from '../print.js';
import * as M from './model.js';
import { ScreenFonts } from './fonts.js';
import { StudioDoc } from './doc.js';
import { svg, renderObject, PAD } from './render.js';
import { designToPdf, readDesign } from './pdf.js';
import { StudioPanels } from './panels.js';
import { designDialog } from './dialog.js';
import { templateDialog, templatePicture } from './gallery.js';
import { TEMPLATES, fromTemplate } from './templates.js';
import { StudioInput, copies } from './input.js';
import * as R from './rich.js';
import { colWidth } from './text.js';
import { noteDesign } from '../recent.js';
import { runCheck, exportDesign } from './export.js';

const dp = window.dp;
const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16];
/** Points to pixels at 100 %. */
const PX = 96 / 72;
const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const SHAPE_TOOLS = [['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['triangle', 'Triangle'], ['star', 'Star']];

export class Studio {
  constructor(app) {
    this.app = app; this.doc = null; this.tool = 'select'; this.edit = null; this.snap = true; this.grid = false; this.zoom = PX;
    this.fonts = new ScreenFonts(readFont); this.ready = () => this.later();
    this.build();
  }
  get unit() { return M.UNITS[this.app.settings.units] ? this.app.settings.units : 'mm'; }

  // --- Interface ---------------------------------------------------------------------------
  build() {
    const tool = (t, ic, label, title) => h('button', { class: 'ib', type: 'button', title, data: { st: t }, onclick: () => this.setTool(t) }, icon(ic), label);
    const bar = h('div', { id: 'st-bar' },
      tool('select', 'arrow', null, 'Select (V)'), tool('text', 'text', 'Text', 'Text frame (T)'),
      h('button', { class: 'ib', type: 'button', title: 'Insert image', data: { st: 'image' }, onclick: () => this.input.insertImages().catch(errToast) }, icon('img'), 'Image'),
      h('button', { class: 'ib', type: 'button', title: 'Shapes', data: { st: 'shape' }, 'aria-haspopup': 'menu', onclick: (e) => this.shapeMenu(e.currentTarget) }, icon('rect'), 'Shape', icon('chevD')),
      tool('line', 'line', 'Line', 'Line (L)'),
      h('button', { class: 'ib', type: 'button', title: 'Swiss QR-bill: payment part with receipt at the bottom of the page', data: { st: 'qrbill' }, onclick: () => this.addBill() }, icon('qr'), 'QR-bill'),
      h('span', { class: 'spacer' }),
      this.sizeBtn = h('button', { class: 'st-size', type: 'button', title: 'Page size, bleed and margins', onclick: () => this.setup() }),
      this.snapBtn = ibtn('magnet', 'Snap to guides, page and objects', () => { this.snap = !this.snap; this.syncBar(); }),
      this.gridBtn = ibtn('grid', 'Grid (Ctrl+U)', () => this.toggleGrid()),
      h('span', { class: 'sep' }),
      this.undoBtn = ibtn('undo', 'Undo (Ctrl+Z)', () => this.history('undo')), this.redoBtn = ibtn('redo', 'Redo (Ctrl+Y)', () => this.history('redo')),
      ibtn('save', 'Save (Ctrl+S)', () => this.app.run('save')), ibtn('print', 'Print (Ctrl+P)', () => this.app.run('print')),
      h('button', { class: 'ib', type: 'button', title: 'Check the design for print: text that does not fit or lies at the edge, blurred pictures, missing fonts', data: { st: 'check' }, onclick: () => this.app.run('studio-check') }, icon('chk'), 'Check'),
      h('button', { class: 'ib', type: 'button', title: 'Export as a PDF for print (with bleed and trim marks), as a PDF or as PNG or JPEG pictures', data: { st: 'export' }, onclick: () => this.app.run('studio-export') }, icon('drop'), 'Export'),
      h('button', { class: 'ib', type: 'button', title: 'Open a copy as a normal PDF, to comment, sign or protect it', data: { st: 'pdf' }, onclick: () => this.openAsPdf().catch(errToast) }, icon('file'), 'Open as PDF'));
    this.keys = h('textarea', { class: 'st-keys', 'aria-label': 'Design', spellcheck: 'false', autocomplete: 'off' });
    this.art = svg('svg', { class: 'st-art' }); this.over = svg('svg', { class: 'st-over' });
    this.paper = svg('rect', { class: 'st-paper' }); this.veil = svg('path', { class: 'st-veil', 'fill-rule': 'evenodd' });
    this.stage = h('div', { class: 'st-stage' }, this.art, this.over, this.keys);
    this.scroll = h('div', { class: 'st-scroll' }, this.stage);
    this.rulerH = h('canvas', { class: 'st-ruler h', title: 'Drag a guide onto the page' }); this.rulerV = h('canvas', { class: 'st-ruler v', title: 'Drag a guide onto the page' });
    this.pageNo = h('span', { class: 'of' }); this.zoomNo = h('button', { class: 'st-zoom', type: 'button', title: 'Fit page (Ctrl+0)', onclick: () => this.fit() });
    const controls = h('div', { class: 'st-controls' }, ibtn('chevU', 'Previous page', () => this.goto(this.doc.page - 1)), this.pageNo, ibtn('chevD', 'Next page', () => this.goto(this.doc.page + 1)), h('span', { class: 'sep' }), ibtn('minus', 'Zoom out', () => this.zoomStep(-1)), this.zoomNo, ibtn('plus', 'Zoom in', () => this.zoomStep(1)));
    this.left = h('aside', { id: 'st-left' }); this.right = h('aside', { id: 'st-right' });
    this.wrap = h('div', { id: 'st-canvas' }, this.scroll, this.rulerH, this.rulerV, h('i', { class: 'st-corner' }), controls);
    this.el = $('#view-studio');
    this.el.replaceChildren(bar, h('div', { id: 'st-body' }, this.left, this.wrap, this.right));
    // After a click on a button, the keys go to the page again.
    for (const b of [bar, controls]) b.addEventListener('click', () => { if (this.doc && !document.querySelector('.scrim, .ctx')) this.focus(); });
    this.panels = new StudioPanels(this);
    this.input = new StudioInput(this);
    new ResizeObserver(() => { if (this.doc && this.app.view === 'studio') { if (this.doc.view.fit) this.fit(); else this.drawRulers(); } }).observe(this.wrap);
  }
  shapeMenu(btn) {
    const r = btn.getBoundingClientRect();
    contextMenu(r.left, r.bottom + 4, SHAPE_TOOLS.map(([k, label]) => ({ label, run: () => this.setTool(k) })));
  }
  setTool(t) {
    this.input.endText(); this.tool = t; this.syncBar();
    this.stage.classList.toggle('drawing', t !== 'select');
    this.focus();
  }
  syncBar() {
    const shape = SHAPE_TOOLS.some(([k]) => k === this.tool);
    for (const b of this.el.querySelectorAll('#st-bar [data-st]')) b.classList.toggle('active', b.dataset.st === (shape ? 'shape' : this.tool));
    const d = this.doc; if (!d) return;
    this.undoBtn.disabled = !d.undoStack.length; this.redoBtn.disabled = !d.redoStack.length;
    for (const [b, on] of [[this.snapBtn, this.snap], [this.gridBtn, this.grid]]) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    const { width: w, height: hh, bleed } = d.design; const same = (a, b) => Math.abs(a - b) < 0.5;
    const f = M.FORMATS.find(([, , a, b]) => (same(a, w) && same(b, hh)) || (same(b, w) && same(a, hh)));
    const len = (v) => M.showLength(v, this.unit);
    const size = f ? `${f[1]}${same(w, hh) ? '' : w > hh ? ' landscape' : ' portrait'}` : `${len(w).replace(/ \w+$/, '')} × ${len(hh)}`;
    this.sizeBtn.textContent = `${size} · ${bleed ? `${len(bleed)} bleed` : 'no bleed'}`;
    this.pageNo.textContent = `${d.page + 1} of ${d.design.pages.length}`;
    this.zoomNo.textContent = `${Math.round((this.zoom / PX) * 100)} %`;
  }
  /** Keys go to the working area. While no text is edited, its invisible field holds a selected space: so copy, cut and paste work. */
  focus() { this.keys.focus({ preventScroll: true }); if (!this.edit) { this.keys.value = ' '; this.keys.select(); } }

  // --- Documents -----------------------------------------------------------------------------
  /** Asks for the size and creates a design; preset: key of a format to start with. */
  async create(preset) {
    await loadFonts();
    const r = await designDialog({ unit: this.unit, preset });
    if (!r) return null;
    const used = new Set(this.app.docs.map((d) => d.name)); let n = 1;
    while (used.has(`Design ${n}.pdf`)) n++;
    return this.add(new StudioDoc({ name: `Design ${n}.pdf`, design: M.newDesign(r) }));
  }
  /** Asks for a template, its colors and the language of its texts, and creates a design from it; preset: id of a template. */
  async fromTemplate(preset) {
    await loadFonts();
    const st = this.app.settings; const lang = st.studioLang || (/^de\b/i.test(navigator.language) ? 'de' : 'en');
    const r = await templateDialog({ fonts: this.fonts, palette: st.studioPalette, lang, preset });
    if (!r) return null;
    Object.assign(st, { studioPalette: r.palette, studioLang: r.lang }); this.app.saveSettings();
    const t = TEMPLATES.find((x) => x.id === r.id); const used = new Set(this.app.docs.map((d) => d.name)); let n = 1;
    while (used.has(`${t.name} ${n}.pdf`)) n++;
    return this.add(new StudioDoc({ name: `${t.name} ${n}.pdf`, design: fromTemplate(r.id, r.palette, r.lang), dirty: true }));
  }
  /** A small picture of a template, in the colors and language last chosen. */
  templatePicture(id, height) { const st = this.app.settings; return templatePicture(id, st.studioPalette, st.studioLang || (/^de\b/i.test(navigator.language) ? 'de' : 'en'), this.fonts, height); }
  /** Opens a PDF as a design. Returns the document, or null if it is to be opened as a PDF. */
  async open(bytes, name, path, o = {}) {
    await loadFonts();
    const r = await busy(`${name} is opening`, () => readDesign(bytes, imageCodec).catch((e) => { console.warn('Design', e); return null; }));
    if (!r) return null;
    let own = path;
    if (r.changed) {
      const c = await messageBox('File changed outside Studio', `"${name}" was changed outside Studio after it was designed (for example commented, signed or edited). The design does not have those changes, so it opens as a copy and this file stays as it is.`, ['Open as PDF', 'Edit a copy of the design'], { cancel: 0 });
      if (c === 0) return null;
      own = null; name = name.replace(/(\.pdf)?$/i, ' (design).pdf');
    }
    if (own) noteDesign(own);
    return this.add(new StudioDoc({ name, path: own, design: r.design, images: r.images, dirty: !!o.unsaved || !own }));
  }
  add(doc) {
    doc.onchange = () => this.onChange(doc);
    this.app.docs.push(doc);
    this.app.activate(doc);
    return doc;
  }
  attach(doc) {
    if (this.doc !== doc) {
      this.leave();
      this.doc = doc; this.tool = 'select'; this.stage.classList.remove('drawing');
      this.panels.built = null;
      const { zoom, fit, x, y } = doc.view;
      if (zoom && !fit) { this.zoom = zoom; this.refresh(); this.scroll.scrollTo(x, y); } else { this.refresh(); this.fit(); }
    }
    this.focus();
  }
  /** Another document or view is shown: remember the place. */
  leave() { if (!this.doc) return; this.input.endText(); if (this.app.view === 'studio') Object.assign(this.doc.view, { x: this.scroll.scrollLeft, y: this.scroll.scrollTop }); }
  close(doc) { if (this.doc === doc) { this.edit = null; this.doc = null; } doc.destroy(); }
  onChange(doc) {
    if (!doc.dirty) this.app.autosave?.drop(doc).catch(() => {});
    if (doc.wasDirty !== doc.dirty) { doc.wasDirty = doc.dirty; this.app.renderTabs(); }
    if (doc === this.doc) this.refresh();
  }
  toPdf(doc = this.doc, o = {}) { return designToPdf(doc.design, doc.images, readFont, { title: doc.name.replace(/\.pdf$/i, ''), ...o }); }
  async save(doc, path) {
    if (doc === this.doc) this.input.endText();
    const json = JSON.stringify(doc.design);
    await busy('Saving design', async () => dp.writeFile(path, await this.toPdf(doc)));
    doc.path = path; doc.name = path.split(/[\\/]/).pop();
    doc.markSaved(json); noteDesign(path);
    await dp.recentAdd(path);
  }
  async openAsPdf() {
    this.input.endText();
    const d = this.doc;
    const bytes = await busy('Creating PDF', () => this.toPdf(d, { data: false }));
    return this.app.openBytes(bytes, `${d.name.replace(/\.pdf$/i, '')} (PDF).pdf`, { unsaved: true });
  }
  async print(preset, o) {
    this.input.endText();
    const t = new Doc({ name: this.doc.name, bytes: await this.toPdf(this.doc, { data: false }) });
    await t.load();
    const { app } = this;
    try { return await printDocument({ doc: t, settings: app.settings, viewer: { current: this.doc.page }, saveSettings: () => app.saveSettings() }, preset, o); } finally { t.destroy(); }
  }
  async setup() {
    const d = this.doc; this.input.endText();
    const r = await designDialog({ unit: this.unit, design: d.design });
    if (r) { d.edit((x) => { Object.assign(x, { width: r.width, height: r.height, bleed: r.bleed, margin: Math.min(r.margin, Math.min(r.width, r.height) / 2) }); }); this.fit(); }
    this.focus();
  }

  /** Commands of the menu and the command search. Returns false if the app should handle the command. */
  async command(cmd, arg) {
    const d = this.doc; const a = document.activeElement;
    const field = a && a !== this.keys && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName);
    if (field && ['undo', 'redo', 'select-all', 'delete'].includes(cmd)) return false;
    const on = {
      save: () => this.app.save(d), 'save-as': () => this.app.saveAs(d), print: () => this.print(), 'close-tab': () => this.app.closeDoc(d), reveal: () => this.app.reveal(d),
      undo: () => this.history('undo'), redo: () => this.history('redo'), delete: () => this.remove(), 'select-all': () => this.selectAll(), deselect: () => { this.input.endText(); this.select([]); },
      'zoom-in': () => this.zoomStep(1), 'zoom-out': () => this.zoomStep(-1), zoom: () => (arg === 'actual' ? this.setZoom(PX) : this.fit(arg === 'width')),
      'first-page': () => this.goto(0), 'prev-page': () => this.goto(d.page - 1), 'next-page': () => this.goto(d.page + 1), 'last-page': () => this.goto(d.design.pages.length - 1),
      // Ctrl+U underlines while text is edited.
      'toggle-grid': () => (this.edit ? this.toggle('underline') : this.toggleGrid()), properties: () => this.setup(),
      revert: () => this.revert(),
      'studio-check': () => runCheck(this), 'studio-export': () => exportDesign(this),
    };
    if (on[cmd]) { await on[cmd](); return true; }
    toast('This command works with PDF documents. Use "Open as PDF" to use it with this design.');
    return true;
  }
  async revert() {
    const d = this.doc;
    if (!d.path || !d.saved) { toast('This design has not been saved yet.'); return; }
    if (await messageBox('Revert', 'Discard all changes since the last save?', ['Discard', 'Cancel'], { primary: 1 }) !== 0) return;
    this.input.endText();
    d.edit(() => { d.design = JSON.parse(d.saved); d.page = Math.min(d.page, d.design.pages.length - 1); d.sel.clear(); });
    d.markSaved(d.saved);
  }
  history(kind) {
    const d = this.doc; const id = this.edit?.o.id;
    if (!d[kind]()) { toast(kind === 'undo' ? 'Nothing to undo.' : 'Nothing to redo.'); return; }
    if (id) this.input.follow(id);
  }
  toggleGrid() { this.grid = !this.grid; this.refresh(); }
  gridSize() { return (Number(this.app.settings.gridSize) || 10) * M.MM; }

  // --- Drawing --------------------------------------------------------------------------------
  /** Fonts arrived: draw again, once for all of them. */
  later() { cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => { if (this.doc) this.refresh(); }); }
  refresh() {
    const d = this.doc; if (!d) return;
    // The edited frame can be another object now (undo, changed style).
    if (this.edit) this.edit.o = d.any(this.edit.o.id) || this.edit.o;
    d.fitText(this.fonts, this.ready);
    this.draw(); this.panels.refresh(); this.syncBar();
  }
  /** Draws the page; objects that did not change keep their elements. */
  draw() {
    const d = this.doc; const x = d.design; const z = this.zoom; const b = x.bleed;
    const W = x.width * z + 2 * PAD; const H = x.height * z + 2 * PAD;
    Object.assign(this.stage.style, { width: `${W}px`, height: `${H}px` });
    for (const [k, v] of [['viewBox', `${-PAD / z} ${-PAD / z} ${W / z} ${H / z}`], ['width', W], ['height', H]]) this.art.setAttribute(k, v);
    for (const [k, v] of [['x', -b], ['y', -b], ['width', x.width + 2 * b], ['height', x.height + 2 * b]]) this.paper.setAttribute(k, v);
    // What lies beside the page is shown paler: it is not printed.
    this.veil.setAttribute('d', `M${-PAD / z} ${-PAD / z}h${W / z}v${H / z}h${-W / z}ZM${-b} ${-b}v${x.height + 2 * b}h${x.width + 2 * b}v${-x.height - 2 * b}Z`);
    const old = this.nodes || new Map(); this.nodes = new Map();
    const els = d.objects.map((o) => {
      const set = o.type === 'text' ? d.setting(o, this.fonts, this.ready) : null;
      const key = `${d.id}/${set?.lay.n}/${set?.f}${JSON.stringify(o)}`; const was = old.get(o.id);
      const node = was?.key === key ? was : { key, el: renderObject(d, o, this.fonts, this.ready, { hit: true }) };
      this.nodes.set(o.id, node);
      return node.el;
    });
    this.art.replaceChildren(this.paper, ...els, this.veil);
    this.drawOver(); this.drawRulers();
  }
  /** Frames, handles, guides and the text cursor, in pixels so that they look the same at every zoom. */
  drawOver(extra = []) {
    const d = this.doc; const x = d.design; const z = this.zoom; const o = this.over;
    const W = x.width * z + 2 * PAD; const H = x.height * z + 2 * PAD;
    o.setAttribute('width', W); o.setAttribute('height', H);
    const X = (v) => PAD + v * z; const kids = []; const line = (a, p) => (a === 'x' ? `M${X(p)} 0V${H}` : `M0 ${X(p)}H${W}`);
    if (this.grid && this.gridSize() * z > 4) {
      const s = this.gridSize(); let p = '';
      for (let v = s; v < x.width; v += s) p += `M${X(v)} ${X(0)}V${X(x.height)}`;
      for (let v = s; v < x.height; v += s) p += `M${X(0)} ${X(v)}H${X(x.width)}`;
      kids.push(svg('path', { class: 'grid', d: p }));
    }
    if (x.bleed) kids.push(svg('rect', { class: 'trim', x: X(0), y: X(0), width: x.width * z, height: x.height * z }));
    if (x.margin) kids.push(svg('rect', { class: 'margin', x: X(x.margin), y: X(x.margin), width: Math.max(0, x.width - 2 * x.margin) * z, height: Math.max(0, x.height - 2 * x.margin) * z }));
    x.guides.forEach((g, i) => kids.push(svg('path', { class: 'guide', d: line(g.a, g.p) }), svg('path', { class: `guide-hit ${g.a}`, d: line(g.a, g.p), 'data-guide': i })));
    for (const l of this.lines || []) kids.push(svg('path', { class: 'snap', d: line(l.a, l.p) }));
    const sel = d.selected().filter((q) => !q.hidden);
    // Text frames without text would be invisible.
    const place = (q, ...k) => svg('g', { transform: `translate(${X(q.x)} ${X(q.y)}) rotate(${q.rot} ${(q.w * z) / 2} ${(q.h * z) / 2})` }, ...k);
    for (const q of d.objects) if (this.nodes?.get(q.id)?.el.empty && !q.hidden && !d.sel.has(q.id)) kids.push(place(q, svg('rect', { class: 'blank', width: q.w * z, height: q.h * z })));
    for (const c of new Map(sel.filter((q) => q.type === 'text').map((q) => d.flow(q)).map((c) => [c[0].id, c])).values()) kids.push(...this.flowLines(c, X));
    for (const q of sel) {
      const w = q.w * z; const hh = q.h * z;
      const g = svg('g', { transform: `translate(${X(q.x)} ${X(q.y)}) rotate(${q.rot} ${w / 2} ${hh / 2})` }, svg('rect', { class: `frame ${q.locked ? 'locked' : ''}`, width: w, height: hh }));
      for (let i = 1; i < (q.cols || 1); i++) { const cw = colWidth(q); const at = i * (cw + q.gap); for (const v of q.gap > 1 ? [at - q.gap, at] : [at]) g.append(svg('path', { class: 'margin', d: `M${v * z} 0V${hh}` })); }
      // Where the text leaves the frame: more text than room (click: go on in another frame), or on to the next frame.
      const over = this.nodes?.get(q.id)?.el.overset;
      if (over || q.next) g.append(svg('path', { class: `port ${over ? 'over' : ''}`, d: `M${w - 7} ${hh + 7}h14v14h-14z`, 'data-port': q.id }, svg('title', {}, over ? 'The text does not fit. Click to continue it in another frame.' : 'Go to the next frame of this text')), svg('path', { class: `port-x ${over ? 'over' : ''}`, d: over ? `M${w - 3.5} ${hh + 14}h7m-3.5 -3.5v7` : `M${w - 2} ${hh + 10.5}l4 3.5l-4 3.5` }));
      kids.push(g);
    }
    if (this.edit) kids.push(this.input.caret());
    else if (sel.length && !sel.some((q) => q.locked || q.type === 'qrbill')) kids.push(this.handles(sel));
    o.replaceChildren(...kids, ...extra);
  }
  /** Lines between the frames of a text that are on this page. */
  flowLines(frames, X) {
    const here = new Set(this.doc.objects); const out = [];
    frames.slice(1).forEach((b, i) => {
      const a = frames[i]; if (!here.has(a) || !here.has(b) || a.hidden || b.hidden) return;
      const p = M.bounds(a); const q = M.bounds(b);
      out.push(svg('path', { class: 'flow', d: `M${X(p.x + p.w)} ${X(p.y + p.h)}L${X(q.x)} ${X(q.y)}` }), svg('circle', { class: 'flow-end', cx: X(q.x), cy: X(q.y), r: 3.5 }));
    });
    return out;
  }
  handles(sel) {
    const z = this.zoom; const one = sel.length === 1 ? sel[0] : null;
    const b = one || { ...M.boundsOf(sel), rot: 0 };
    const w = b.w * z; const hh = b.h * z;
    const g = svg('g', { transform: `translate(${PAD + b.x * z} ${PAD + b.y * z}) rotate(${b.rot} ${w / 2} ${hh / 2})` });
    if (!one) g.append(svg('rect', { class: 'frame', width: w, height: hh }));
    // Several objects only scale as a whole, at the corners; small objects have no handles in the middle of a side.
    const list = one?.type === 'line' ? [[-1, 0], [1, 0]] : HANDLES.filter(([i, j]) => (i && j) || (one && (i ? hh > 34 : w > 34)));
    if (one?.type !== 'line') g.append(svg('path', { class: 'stalk', d: `M${w / 2} 0v-20` }), svg('circle', { class: 'handle turn', cx: w / 2, cy: -22, r: 5, 'data-h': 'turn' }));
    for (const [i, j] of list) g.append(svg('rect', { class: 'handle', x: (w * (i + 1)) / 2 - 4.5, y: (hh * (j + 1)) / 2 - 4.5, width: 9, height: 9, rx: 2, 'data-h': `${i},${j}`, style: `cursor:${cursorOf(i, j, b.rot)}` }));
    return g;
  }
  drawRulers() {
    if (!this.doc) return;
    const css = getComputedStyle(document.documentElement); const ratio = devicePixelRatio || 1; const T = 20;
    const [k] = M.UNITS[this.unit]; const z = this.zoom;
    // Numbers at least 46 px apart, small marks in between.
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => s * k * z >= 46) || 1000;
    const s0 = this.stage.getBoundingClientRect(); const w0 = this.wrap.getBoundingClientRect();
    for (const [c, hor] of [[this.rulerH, true], [this.rulerV, false]]) {
      const len = hor ? w0.width : w0.height; const w = hor ? len : T; const hh = hor ? T : len;
      c.width = w * ratio; c.height = hh * ratio; Object.assign(c.style, { width: `${w}px`, height: `${hh}px` });
      const g = c.getContext('2d'); g.scale(ratio, ratio);
      g.fillStyle = css.getPropertyValue('--panel'); g.fillRect(0, 0, w, hh);
      g.fillStyle = g.strokeStyle = css.getPropertyValue('--ink2'); g.font = '9px "Segoe UI", system-ui, sans-serif'; g.globalAlpha = 0.8;
      const zero = (hor ? s0.left - w0.left : s0.top - w0.top) + PAD; const unit = (step / 5) * k * z;
      g.beginPath();
      for (let i = Math.ceil((T - zero) / unit); zero + i * unit < len; i++) {
        const p = Math.round(zero + i * unit) + 0.5; const big = i % 5 === 0; const l = big ? 13 : 4;
        if (hor) { g.moveTo(p, T); g.lineTo(p, T - l); } else { g.moveTo(T, p); g.lineTo(T - l, p); }
        if (!big) continue;
        const t = String(Math.round((i / 5) * step * 100) / 100);
        if (hor) g.fillText(t, p + 3, 9); else { g.save(); g.translate(9, p - 3); g.rotate(-Math.PI / 2); g.fillText(t, 0, 0); g.restore(); }
      }
      g.stroke();
    }
  }

  // --- Zoom and pages ---------------------------------------------------------------------------
  fit(width = false) {
    const x = this.doc.design; const b = x.bleed;
    const w = this.wrap.clientWidth - 90; const hh = this.wrap.clientHeight - 120;
    if (w < 50 || hh < 50) return;
    this.setZoom(width ? w / (x.width + 2 * b) : Math.min(w / (x.width + 2 * b), hh / (x.height + 2 * b)), { keep: false });
    this.doc.view.fit = !width;
    // In the middle of what is left beside the rulers.
    this.scroll.scrollTo((this.stage.offsetWidth - this.scroll.clientWidth - 20) / 2, width ? PAD - b * this.zoom - 50 : (this.stage.offsetHeight - this.scroll.clientHeight - 20) / 2);
  }
  /** Zoom in pixels per point; the point at (cx, cy) of the window (or the middle) stays where it is. */
  setZoom(z, { keep = true, cx, cy } = {}) {
    z = Math.min(ZOOMS[ZOOMS.length - 1] * PX, Math.max(0.02, z));
    const r = this.scroll.getBoundingClientRect(); const s = this.stage.getBoundingClientRect();
    cx ??= r.left + r.width / 2; cy ??= r.top + r.height / 2;
    const px = (cx - s.left - PAD) / this.zoom; const py = (cy - s.top - PAD) / this.zoom;
    this.zoom = z; Object.assign(this.doc.view, { zoom: z, fit: false });
    this.draw(); this.syncBar();
    if (keep) { const t = this.stage.getBoundingClientRect(); this.scroll.scrollBy(t.left + PAD + px * z - cx, t.top + PAD + py * z - cy); }
  }
  zoomStep(d) {
    const v = this.zoom / PX;
    const n = d > 0 ? ZOOMS.find((q) => q > v * 1.01) : ZOOMS.findLast((q) => q < v * 0.99);
    if (n) this.setZoom(n * PX);
  }
  goto(i) {
    const d = this.doc;
    if (i < 0 || i >= d.design.pages.length || i === d.page) return;
    this.input.endText(); d.page = i; d.sel.clear(); this.refresh();
  }
  /** Changes the list of pages as one undo step; fn returns the page shown afterwards. */
  pages(fn) {
    const d = this.doc; this.input.endText();
    const before = d.begin(); const to = fn(d.design.pages);
    d.page = Math.max(0, Math.min(to, d.design.pages.length - 1)); d.sel.clear();
    d.record(before);
  }
  addPage(copyOf = null) {
    const at = (copyOf ?? this.doc.page) + 1;
    this.pages((l) => { const p = M.newPage(); if (copyOf !== null) p.objects = copies(this.doc.standalone(l[copyOf].objects, this.fonts)); l.splice(at, 0, p); return at; });
  }
  removePage(i) {
    if (this.doc.design.pages.length < 2) { toast('A design has at least one page.'); return; }
    const cur = this.doc.page;
    this.pages((l) => { R.unlink(this.doc.design, l[i].objects.map((o) => o.id)); l.splice(i, 1); return cur > i ? cur - 1 : cur; });
  }
  movePage(from, to) {
    if (to < 0 || to >= this.doc.design.pages.length || from === to) return;
    this.pages((l) => { const id = l[this.doc.page].id; l.splice(to, 0, ...l.splice(from, 1)); return l.findIndex((p) => p.id === id); });
  }

  // --- Objects -------------------------------------------------------------------------------------
  /** Selects objects; objects of a group together. */
  select(ids, { single = false } = {}) {
    const d = this.doc; const groups = new Set(single ? [] : ids.map((id) => d.find(id)?.group).filter(Boolean));
    d.sel = new Set(d.objects.filter((o) => ids.includes(o.id) || groups.has(o.group)).map((o) => o.id));
    this.drawOver(); this.panels.refresh(); this.syncBar();
  }
  selectAll() { if (this.edit) { this.keys.select(); this.drawOver(); } else this.select(this.doc.objects.filter((o) => !o.locked && !o.hidden).map((o) => o.id)); }
  insert(list) {
    const d = this.doc; this.input.endText();
    d.edit(() => { d.objects.push(...list); d.sel = new Set(list.map((o) => o.id)); });
    this.focus();
  }
  /** Puts a QR-bill at the bottom of the page (or selects the one that is there), with the last account holder. */
  addBill() {
    const d = this.doc; const there = d.objects.find((o) => o.type === 'qrbill');
    if (there) { this.select([there.id]); return; }
    const last = this.app.settings.studioBill || {};
    this.insert([M.newObject('qrbill', { bill: { ...M.newObject('qrbill').bill, ...JSON.parse(JSON.stringify(last)) } })]);
  }
  remove() {
    const d = this.doc; if (this.edit) return;
    const ids = new Set(d.editable().map((o) => o.id));
    if (!ids.size) { if (d.sel.size) toast('Locked objects cannot be deleted.'); return; }
    d.edit(() => { R.unlink(d.design, ids); d.objects = d.objects.filter((o) => !ids.has(o.id)); d.sel.clear(); });
  }
  /** Changes all selected objects: fn returns the new object. key: see StudioDoc.edit. */
  change(fn, key) {
    const d = this.doc; const ids = new Set(d.editable().map((o) => o.id));
    if (ids.size) d.edit(() => { d.objects = d.objects.map((o) => (ids.has(o.id) ? fn(o) : o)); }, key);
  }

  // --- Text ------------------------------------------------------------------------------------------------
  /** What a change of the text format means: [text object, from, to] for the text being edited or the selected frames. */
  targets() {
    const d = this.doc;
    if (this.edit) return [[d.any(this.edit.o.id), this.keys.selectionStart, this.keys.selectionEnd]];
    return [...new Set(d.editable().filter((o) => o.type === 'text').map((o) => d.flow(o)[0]))].map((o) => [o, 0, o.text.length]);
  }
  /** Changes the text: fn(text object, from, to). */
  text(fn, key) { const t = this.targets(); if (t.length) this.doc.edit(() => { for (const x of t) fn(...x); }, key); }
  /** Gives the text new values. With only the cursor in it, the paragraph around it. */
  style(v, key) { this.text((o, a, b) => R.settle(R.format(o, v, a, b, a === b), this.doc.design.styles), key); }
  /** The value all of that text shares, or null. */
  value(k) {
    const { styles } = this.doc.design; const p = this.edit?.typing; const [first, ...more] = this.targets();
    if (!first) return null;
    if (p && first[1] === first[2] && p.at === first[1] && k in p.v) return p.v[k];
    const v = R.valueOf(first[0], k, styles, first[1], first[2]);
    return v !== null && more.every(([o, a, b]) => JSON.stringify(R.valueOf(o, k, styles, a, b)) === JSON.stringify(v)) ? v : null;
  }
  /** Bold, italic, underlined: with only the cursor in the text, for what is typed next. */
  toggle(k) {
    const v = { [k]: !this.value(k) }; const { selectionStart: a, selectionEnd: b } = this.keys; const t = this.edit?.typing;
    if (!this.edit || a !== b) { this.style(v); return; }
    this.edit.typing = { at: a, v: { ...(t?.at === a ? t.v : null), ...v } }; this.panels.sync();
  }
  /** Gives the text a named style; a character style without a selection goes to the word at the cursor. */
  named(kind, id) {
    this.text((o, a, b) => {
      if (kind === 'para') R.setParaStyle(o, id, a, b);
      else { if (a === b) [a, b] = R.wordAt(o.text, a); R.setCharStyle(o, id, a, b); }
    });
  }
  /** The next click (or frame drawn) is where the text of a frame goes on. */
  startLink(o) {
    this.setTool('link'); this.linkFrom = o.id;
    toast('Click an empty place, draw a frame or click another text frame: the text goes on there. You can change the page first.');
  }
  /** Connects the text to a frame; inside an edit. */
  link(to) {
    const d = this.doc; const from = d.any(this.linkFrom);
    if (!from || !R.link(d.design, from, to)) { toast('The text cannot go on in this frame: it already belongs to a longer text.'); return false; }
    return true;
  }
  /** Adds pages with frames inside the margins until all of the text has room. */
  flowPages(o) {
    const d = this.doc; const x = d.design; const m = x.margin || 10 * M.MM; const before = d.begin(); let last = d.flow(o).at(-1); let full = false;
    for (let i = 0; i < 300; i++) {
      const t = d.setting(last, this.fonts, this.ready);
      if (!t?.lay.over) break;
      if (i && !t.lay.lines.some((l) => l.f === t.f && !l.hidden)) { full = true; break; }
      const f = M.newObject('text', { x: m, y: m, w: x.width - 2 * m, h: x.height - 2 * m, cols: last.cols, gap: last.gap, auto: false, style: last.style });
      x.pages.splice(d.pageOf(last.id) + 1, 0, { ...M.newPage(), objects: [f] });
      last.next = f.id; last.auto = false; last = f;
    }
    if (full) toast('The text is too large for the page.');
    d.record(before);
  }
  /** Ends the flow after a frame: the frames behind it keep their part as a text of its own. */
  cutFlow(o) {
    const d = this.doc; const t = d.setting(o, this.fonts, this.ready); if (!t) return;
    const next = t.lay.lines.find((l) => l.f > t.f || l.hidden);
    d.edit((x) => R.unchain(x, d.any(o.id), next ? next.start : t.head.text.length));
  }
  /** Shows the next frame of a text. */
  nextFrame(id) { const d = this.doc; const n = d.any(id)?.next; if (n) { this.goto(d.pageOf(n)); this.select([n]); } }
  moveBy(m, key) { this.change((o) => { const v = m instanceof Map ? m.get(o.id) : m; return v ? { ...o, x: o.x + v[0], y: o.y + v[1] } : o; }, key); }
  /** Several objects (or groups) align with each other, a single one with the page. */
  align(how) {
    const list = this.doc.editable(); const x = this.doc.design;
    if (list.length) this.moveBy(M.alignMoves(list, how, M.units(list).length > 1 ? null : { x: 0, y: 0, w: x.width, h: x.height }));
  }
  distribute(axis) { this.moveBy(M.distributeMoves(this.doc.editable(), axis)); }
  restack(how) { const d = this.doc; d.edit(() => { d.objects = M.restack(d.objects, [...d.sel], how); }); }
  isGroup(list) { return list.length > 1 && !!list[0].group && list.every((o) => o.group === list[0].group); }
  /** Groups the selection, or takes a group apart. */
  group() {
    const list = this.doc.editable(); const g = this.isGroup(list) ? null : M.uid('g');
    if (list.length > 1) this.change((o) => { const c = { ...o }; if (g) c.group = g; else delete c.group; return c; });
  }
  duplicate() { const l = copies(this.doc.standalone(this.doc.selected(), this.fonts)); for (const o of l) { o.x += 5 * M.MM; o.y += 5 * M.MM; delete o.locked; } if (l.length) this.insert(l); }
  /** Locks or hides objects, or the reverse if all of them are. */
  flag(ids, k) {
    const d = this.doc; this.input.endText(); const on = !ids.every((id) => d.find(id)?.[k]);
    d.edit(() => { for (const id of ids) { const o = d.find(id); if (on) o[k] = true; else delete o[k]; } });
  }
}

function cursorOf(i, j, rot) {
  const a = ((Math.atan2(j, i) * 180) / Math.PI + rot + 360) % 180;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(a / 45) % 4];
}
