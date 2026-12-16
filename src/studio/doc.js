// An open design: data, pictures, selection and its own undo steps (only the design data, not the whole file).
import { uid, resizeBox, placeBills } from './model.js';
import { setText, shownLines } from './text.js';
import { chainOf, paragraphs, slice } from './rich.js';
import { hyphenator, loadHyphenator } from './hyphen.js';

const STEPS = 200;
/** Changes with the same key within this time (typing, dragging a slider) are one undo step. */
const TOGETHER = 1200;

export class StudioDoc {
  constructor({ name, path = null, design, images = new Map(), dirty = false }) {
    this.studio = true; this.id = uid('s'); this.name = name; this.path = path; this.design = design; this.images = images;
    this.dirty = dirty; this.page = 0; this.sel = new Set(); this.undoStack = []; this.redoStack = []; this.rev = 0;
    this.saved = dirty ? null : JSON.stringify(design);
    this.view = { zoom: null }; this.layouts = new Map(); this.shown = new Map(); this.last = null; this.onchange = null;
    // What other parts of the app ask of every open document.
    this.annots = new Map();
  }
  get objects() { return this.design.pages[this.page].objects; }
  set objects(l) { this.design.pages[this.page].objects = l; }
  find(id) { return this.objects.find((o) => o.id === id); }
  /** An object on any page. */
  any(id) { for (const p of this.design.pages) for (const o of p.objects) if (o.id === id) return o; return undefined; }
  pageOf(id) { return this.design.pages.findIndex((p) => p.objects.some((o) => o.id === id)); }
  /** The frames the text of a frame flows through; the first one holds the text. */
  flow(o) { return this.design.pages.some((p) => p.objects.some((x) => x.next)) ? chainOf(this.design, o) : [o]; }
  selected() { return this.objects.filter((o) => this.sel.has(o.id)); }
  closeOriginal() {}
  /** The selected objects that may be changed. */
  editable() { return this.selected().filter((o) => !o.locked && !o.hidden); }

  /** One change: fn changes this.design. key: see TOGETHER. */
  edit(fn, key = null) {
    const before = this.begin();
    const r = fn(this.design);
    this.record(before, key);
    return r;
  }
  begin() { return { json: JSON.stringify(this.design), page: this.page, sel: [...this.sel] }; }
  /** Ends a change that began with begin() (e.g. after dragging). */
  record(before, key = null) {
    placeBills(this.design);
    if (JSON.stringify(this.design) === before.json) return false;
    const now = Date.now();
    if (!(key && this.last?.key === key && now - this.last.at < TOGETHER)) { this.undoStack.push(before); if (this.undoStack.length > STEPS) this.undoStack.shift(); }
    this.last = { key, at: now }; this.redoStack = [];
    this.changed();
    return true;
  }
  changed() { this.rev++; this.dirty = true; this.onchange?.(); }
  step(from, to) {
    if (!from.length) return false;
    to.push(this.begin());
    const s = from.pop();
    this.design = JSON.parse(s.json); this.page = Math.min(s.page, this.design.pages.length - 1);
    this.sel = new Set(s.sel.filter((id) => this.find(id))); this.last = null; this.rev++;
    this.dirty = s.json !== this.saved; this.onchange?.();
    return true;
  }
  undo() { return this.step(this.undoStack, this.redoStack); }
  redo() { return this.step(this.redoStack, this.undoStack); }
  markSaved(json) { this.saved = json; this.dirty = JSON.stringify(this.design) !== json; this.last = null; this.onchange?.(); }

  /**
   * The set text of a frame: {lay, f: index of this frame in it, frames, head: the frame with the text}. Null while a
   * font is still loading (ready is called when it is there).
   */
  setting(o, fonts, ready) {
    const frames = this.flow(o); const [head] = frames; const { styles } = this.design; const f = frames.indexOf(o);
    const boxes = frames.map((x) => ({ w: x.w, h: x.auto ? 0 : x.h, cols: x.cols, gap: x.gap, valign: x.valign, auto: x.auto }));
    const k = JSON.stringify([head.text, head.style, head.paras, head.spans, boxes, head.paras || head.spans ? styles : 0]);
    let l = this.layouts.get(k);
    if (!l) {
      const wait = []; const langs = new Set();
      for (const p of paragraphs(head, styles)) {
        if (p.style.hyphens) langs.add(p.style.hyphens);
        for (const r of p.runs) if (!fonts.get(r.style)) wait.push(fonts.load(r.style));
      }
      const need = [...langs].filter((x) => !hyphenator(x)); for (const x of need) loadHyphenator(x).then(ready, (e) => console.warn('Hyphenation', e));
      if (wait.length) {
        Promise.all(wait).then(ready, (e) => console.warn('Font', e));
        // Until then the text stays as it was.
        const was = this.shown.get(head.id);
        return was && was.text === head.text && was.n === frames.length ? { lay: was.lay, f, frames, head } : null;
      }
      l = setText(head, styles, boxes, { font: (st) => fonts.get(st), hyphenator });
      if (!need.length) { if (this.layouts.size > 400) this.layouts.clear(); this.layouts.set(k, l); }
    }
    this.shown.set(head.id, { lay: l, text: head.text, n: frames.length });
    return { lay: l, f, frames, head };
  }
  /** Frames that follow their text get its height; their top edge stays in place. */
  fitText(fonts, ready) {
    for (const p of this.design.pages) for (const o of p.objects) {
      if (o.type !== 'text' || !o.auto) continue;
      const t = this.setting(o, fonts, ready); const h = t?.lay.heights[t.f];
      if (!h || Math.abs(h - o.h) < 0.01) continue;
      const a = (o.rot * Math.PI) / 180; const d = h - o.h;
      Object.assign(o, resizeBox(o, 0, 1, -Math.sin(a) * d, Math.cos(a) * d, false, 0.1));
    }
  }
  /** Objects as they can be copied: a frame that shows only a part of a text gets that part as its own. */
  standalone(list, fonts) {
    const ids = new Set(list.map((o) => o.id));
    return list.map((o) => {
      const c = JSON.parse(JSON.stringify(o)); const frames = o.type === 'text' ? this.flow(o) : [];
      if (frames.length < 2 || frames.every((x) => ids.has(x.id))) return c;
      const t = this.setting(o, fonts, () => {}); const lines = t ? shownLines(t.lay, t.f) : [];
      delete c.next; delete c.paras; delete c.spans;
      return Object.assign(c, lines.length ? slice(frames[0], lines[0].start, lines[lines.length - 1].end) : { text: '' });
    });
  }
  imageUrl(src) {
    const i = this.images.get(src);
    if (!i) return null;
    i.url ||= URL.createObjectURL(new Blob([i.bytes], { type: i.mime }));
    return i.url;
  }
  suggestedPath() { const b = this.name.replace(/\.[^.]+$/, ''); return this.path || `${b}.pdf`; }
  destroy() { for (const i of this.images.values()) if (i.url) { URL.revokeObjectURL(i.url); i.url = null; } this.onchange = null; }
}
