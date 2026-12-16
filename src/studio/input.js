// DocPilot Studio: mouse, keyboard, clipboard and text editing on the working area.
import { errToast, contextMenu, canvasBytes, MAC } from '../util.js';
import { imagePages, IMAGE_EXTENSIONS, IMAGE_FILE, jpegTurned } from '../imagefile.js';
import * as M from './model.js';
import { svg, PAD } from './render.js';
import { makeImage } from './pdf.js';
import { caretX, lineAt, positionAt, positionInLine } from './text.js';
import * as R from './rich.js';

const dp = window.dp;
const CLIP = 'application/x-docpilot-studio';

export class StudioInput {
  constructor(s) { this.s = s; this.clip = null; this.col = null; this.space = false; this.bind(); }
  get doc() { return this.s.doc; }

  /** Mouse position on the page in points. */
  point(e) { const r = this.s.stage.getBoundingClientRect(); return [(e.clientX - r.left - PAD) / this.s.zoom, (e.clientY - r.top - PAD) / this.s.zoom]; }
  bind() {
    const { s } = this; const K = s.keys;
    // When nothing has the focus (after a menu, for example), the keys go to the page.
    document.addEventListener('keydown', (e) => { if (s.doc && s.app.view === 'studio' && document.activeElement === document.body && !document.querySelector('.scrim, .ctx')) { s.focus(); this.key(e); } });
    s.stage.addEventListener('pointerdown', (e) => this.down(e));
    s.stage.addEventListener('dblclick', (e) => this.double(e));
    s.stage.addEventListener('contextmenu', (e) => this.menu(e));
    s.scroll.addEventListener('scroll', () => s.drawRulers(), { passive: true });
    s.scroll.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault(); s.setZoom(s.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 200), { cx: e.clientX, cy: e.clientY });
    }, { passive: false });
    for (const [r, a] of [[s.rulerH, 'y'], [s.rulerV, 'x']]) r.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); this.endText(); this.dragGuide(e, a, -1); } });
    K.addEventListener('input', (e) => this.typed(e));
    K.addEventListener('keydown', (e) => this.key(e));
    K.addEventListener('keyup', (e) => { if (e.key === ' ') this.space = false; });
    K.addEventListener('copy', (e) => { if (s.edit) this.keep(); else this.copy(e); }); K.addEventListener('cut', (e) => { if (s.edit) this.keep(); else this.copy(e, true); });
    K.addEventListener('paste', (e) => { if (!s.edit) { e.preventDefault(); this.paste(e).catch(errToast); } });
    K.addEventListener('blur', () => { this.space = false; s.over.classList.add('blur'); }); K.addEventListener('focus', () => s.over.classList.remove('blur'));
    document.addEventListener('selectionchange', () => { if (s.edit && document.activeElement === K) { this.followCaret(); s.drawOver(); s.panels.sync(); } });
    s.wrap.addEventListener('drop', (e) => {
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length || !files.every((f) => IMAGE_FILE.test(f.name))) return; // other files open as usual
      e.preventDefault(); e.stopPropagation();
      this.insertImages(files.map((f) => dp.pathForFile(f)), this.point(e)).catch(errToast);
    });
  }

  // --- Keyboard ----------------------------------------------------------------------------------
  key(e) {
    e.stopPropagation();
    if (e.isComposing) return;
    const { s } = this; const d = this.doc; const k = e.key;
    if (s.edit) { this.textKey(e); return; }
    if (e.ctrlKey || e.metaKey) {
      const map = { g: () => s.group(), j: () => s.duplicate(), ArrowUp: () => s.restack(e.shiftKey ? 'front' : 'forward'), ArrowDown: () => s.restack(e.shiftKey ? 'back' : 'backward') };
      const f = map[k.length === 1 ? k.toLowerCase() : k];
      if (f && !e.altKey) { e.preventDefault(); f(); }
      return;
    }
    if (k === 'Tab' || k === 'Alt') return;
    const step = e.shiftKey ? 10 * M.MM : e.altKey ? 0.1 * M.MM : M.MM;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k];
    const map = {
      Escape: () => { if (s.tool !== 'select') s.setTool('select'); else s.select([]); }, Delete: () => s.remove(), Backspace: () => s.remove(),
      Enter: () => { const [o] = d.selected(); if (d.sel.size === 1 && o.type === 'text') this.startText(o, Infinity); },
      PageDown: () => s.goto(d.page + 1), PageUp: () => s.goto(d.page - 1), ' ': () => { this.space = true; },
    };
    const tool = { v: 'select', t: 'text', r: 'rect', o: 'ellipse', l: 'line' }[k.toLowerCase()];
    if (move) { if (d.sel.size) s.moveBy(move, 'nudge'); else s.scroll.scrollBy(move[0] * 8, move[1] * 8); } else if (map[k]) map[k](); else if (tool && !e.altKey) s.setTool(tool);
    // Letters never end up in the field while no text is edited; other keys keep their meaning.
    if (k.length === 1 || move || map[k]) e.preventDefault();
  }

  // --- Mouse ---------------------------------------------------------------------------------------
  /** Follows the mouse until the button is released: move(event), up(event, moved). */
  track(e, move, up) {
    const x = e.clientX; const y = e.clientY; let moved = false;
    const mv = (m) => { if (!moved && Math.hypot(m.clientX - x, m.clientY - y) < 3) return; moved = true; move(m); };
    const done = (m) => { for (const [t, f] of on) window.removeEventListener(t, f); this.s.lines = null; up?.(m, moved); };
    const on = [['pointermove', mv], ['pointerup', done], ['pointercancel', done]];
    for (const [t, f] of on) window.addEventListener(t, f);
  }
  hit(e) { const g = e.target.closest?.('.st-art [data-id]'); return g ? this.doc.find(g.dataset.id) : null; }
  down(e) {
    const { s } = this; const d = this.doc; e.preventDefault();
    if (e.button === 1 || (e.button === 0 && this.space)) {
      const l = s.scroll.scrollLeft; const t = s.scroll.scrollTop;
      this.track(e, (m) => s.scroll.scrollTo(l + e.clientX - m.clientX, t + e.clientY - m.clientY)); return;
    }
    const o = this.hit(e);
    if (e.button !== 0) { if (o && !d.sel.has(o.id)) { this.endText(); s.select([o.id]); } else if (!o) { this.endText(); s.select([]); } if (!s.edit) s.focus(); return; }
    if (s.edit) {
      if (o?.type === 'text' && d.flow(o)[0].id === s.edit.o.id && !e.target.dataset.port) {
        s.keys.focus({ preventScroll: true });
        const from = e.shiftKey ? s.keys.selectionStart : this.textPos(e);
        this.textRange(from, this.textPos(e));
        this.track(e, (m) => this.textRange(from, this.textPos(m))); return;
      }
      this.endText();
    }
    s.focus();
    if (s.tool === 'link' && o?.type === 'text' && o.id !== s.linkFrom) { d.edit(() => s.link(o)); s.setTool('select'); s.select([o.id]); return; }
    if (s.tool !== 'select') { this.drawNew(e); return; }
    if (e.target.dataset.port) { const q = d.find(e.target.dataset.port); if (q.next) s.nextFrame(q.id); else s.startLink(q); return; }
    if (e.target.dataset.h) { this.dragHandle(e, e.target.dataset.h); return; }
    if (e.target.dataset.guide) { const i = +e.target.dataset.guide; this.dragGuide(e, d.design.guides[i].a, i); return; }
    if (!o || o.locked) { this.rubber(e, o); return; }
    if (e.shiftKey) { const g = d.objects.filter((x) => x.id === o.id || (o.group && x.group === o.group)).map((x) => x.id); s.select(d.sel.has(o.id) ? [...d.sel].filter((id) => !g.includes(id)) : [...d.sel, ...g], { single: true }); return; }
    if (!d.sel.has(o.id)) s.select([o.id]);
    this.dragMove(e);
  }
  /** Selection frame. It also starts on locked objects (a background, for example); a click selects them. */
  rubber(e, o) {
    const { s } = this; const d = this.doc; const p = this.point(e); const was = e.shiftKey ? [...d.sel] : [];
    this.track(e, (m) => {
      const q = this.point(m); const b = { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]), h: Math.abs(p[1] - q[1]) };
      const inside = (x) => { const r = M.bounds(x); return r.x < b.x + b.w && r.x + r.w > b.x && r.y < b.y + b.h && r.y + r.h > b.y; };
      s.select([...was, ...d.objects.filter((x) => !x.locked && !x.hidden && inside(x)).map((x) => x.id)]);
      s.drawOver([svg('rect', { class: 'rubber', x: PAD + b.x * s.zoom, y: PAD + b.y * s.zoom, width: b.w * s.zoom, height: b.h * s.zoom })]);
    }, (m, moved) => { if (!moved) s.select(o ? [o.id] : was); else s.drawOver(); });
  }
  targets() { const { s } = this; const d = this.doc; return M.snapTargets(d.design, d.objects.filter((o) => !d.sel.has(o.id) && !o.hidden), { grid: s.grid ? s.gridSize() : 0 }); }
  /** Snaps a point unless snapping is off (button, or Ctrl held). */
  snapped(q, t, m, off = false) {
    const { s } = this; s.lines = null;
    if (off || !this.snaps(m)) return q;
    const r = M.snapBox({ x: q[0], y: q[1], w: 0, h: 0 }, t, this.tol()); s.lines = r.lines;
    return [q[0] + r.dx, q[1] + r.dy];
  }
  snaps(m) { return this.s.snap && !m.ctrlKey && !m.metaKey; }
  tol() { return 5 / this.s.zoom; }
  /** Ends a drag: one undo step, or just a new drawing if nothing changed. */
  ended(before, key) { if (!this.doc.record(before, key)) this.s.refresh(); }
  /** Dragging the selection; with Alt a copy. Shift keeps the direction. */
  dragMove(e) {
    const { s } = this; const d = this.doc; const p = this.point(e); const before = d.begin(); let start = null; let t = null;
    this.track(e, (m) => {
      if (!start) {
        if (e.altKey) { const l = copies(d.editable()); d.objects.push(...l); d.sel = new Set(l.map((o) => o.id)); }
        // A QR-bill stays at the bottom of its page.
        start = d.editable().filter((o) => o.type !== 'qrbill').map((o) => ({ ...o })); t = this.targets();
      }
      if (!start.length) return;
      const q = this.point(m); let dx = q[0] - p[0]; let dy = q[1] - p[1];
      const only = m.shiftKey ? (Math.abs(dx) > Math.abs(dy) ? 'x' : 'y') : null;
      if (only === 'x') dy = 0; else if (only) dx = 0;
      s.lines = null;
      if (this.snaps(m)) {
        const b = M.boundsOf(start); const r = M.snapBox({ ...b, x: b.x + dx, y: b.y + dy }, t, this.tol());
        if (only !== 'y') dx += r.dx;
        if (only !== 'x') dy += r.dy;
        s.lines = r.lines.filter((l) => !only || l.a === only);
      }
      for (const o of start) Object.assign(d.find(o.id), { x: o.x + dx, y: o.y + dy });
      s.draw(); s.panels.sync();
    }, (m, moved) => { if (moved) this.ended(before); });
  }
  dragHandle(e, which) {
    const { s } = this; const d = this.doc; const start = d.editable().filter((o) => o.type !== 'qrbill').map((o) => ({ ...o })); const before = d.begin(); const p = this.point(e); const t = this.targets();
    const one = start.length === 1 ? start[0] : null; const box = one || { ...M.boundsOf(start), rot: 0 };
    const move = which === 'turn' ? this.turning(start, box, p) : this.resizing(start, one, box, p, t, which.split(',').map(Number));
    this.track(e, (m) => {
      for (const o of move(m)) Object.assign(d.find(o.id), o);
      d.fitText(s.fonts, s.ready); s.draw(); s.panels.sync();
    }, (m, moved) => { if (moved) this.ended(before); });
  }
  /** Turning: stops at multiples of 45 degrees; Shift: steps of 15 degrees. */
  turning(start, box, p) {
    const [cx, cy] = M.center(box); const a0 = Math.atan2(p[1] - cy, p[0] - cx);
    return (m) => {
      const q = this.point(m); const to = box.rot + ((Math.atan2(q[1] - cy, q[0] - cx) - a0) * 180) / Math.PI; const near = Math.round(to / 45) * 45;
      const deg = (m.shiftKey ? Math.round(to / 15) * 15 : Math.abs(to - near) < 2 ? near : Math.round(to * 10) / 10) - box.rot;
      return start.map((o) => M.turnObject(o, deg, cx, cy));
    };
  }
  resizing(start, one, box, p, t, [hx, hy]) {
    const { s } = this;
    return (m) => {
      let q = this.point(m);
      if (one?.type === 'line') {
        // A line follows its end; Shift: steps of 45 degrees.
        const [cx, cy] = M.center(one); const [ox, oy] = M.turn((-hx * one.w) / 2, 0, one.rot); const f = [cx + ox, cy + oy];
        q = this.snapped(q, t, m, m.shiftKey);
        return [{ ...one, ...(hx > 0 ? lineBox(f, q, m.shiftKey, true) : lineBox(q, f, m.shiftKey, false)) }];
      }
      let dx = q[0] - p[0]; let dy = q[1] - p[1];
      s.lines = null;
      // Upright boxes snap with the dragged edge.
      if (this.snaps(m) && !(box.rot % 90)) {
        const b = M.bounds(box); const [ex, ey] = M.turn(hx, hy, box.rot).map(Math.round);
        const sx = ex ? M.snapValue([(ex > 0 ? b.x + b.w : b.x) + dx], t.x, this.tol(), t.grid) : null;
        const sy = ey ? M.snapValue([(ey > 0 ? b.y + b.h : b.y) + dy], t.y, this.tol(), t.grid) : null;
        dx += sx?.d || 0; dy += sy?.d || 0;
        s.lines = [sx && sx.at !== null && { a: 'x', p: sx.at }, sy && sy.at !== null && { a: 'y', p: sy.at }].filter(Boolean);
      }
      if (!one) {
        const f = M.resizeBox(box, hx, hy, dx, dy, true, 4).w / box.w;
        return start.map((o) => M.scaleObject(o, f, hx > 0 ? box.x : box.x + box.w, hy > 0 ? box.y : box.y + box.h, this.doc.design.styles));
      }
      // Pictures keep their proportions, other objects with Shift.
      const r = M.resizeBox(one, hx, hy, dx, dy, one.type === 'image' ? !m.shiftKey : m.shiftKey);
      if (one.type === 'image' && !(hx && hy)) return [{ ...one, ...M.cropResize(one, hx, hy, r) }];
      // A frame whose height was set by hand no longer follows its text.
      return [{ ...one, ...r, ...(one.type === 'text' && hy ? { auto: false } : {}) }];
    };
  }
  dragGuide(e, a, i) {
    const { s } = this; const d = this.doc; const before = d.begin(); const x = d.design; let g = i < 0 ? null : x.guides[i];
    const size = a === 'x' ? x.width : x.height;
    this.track(e, (m) => {
      if (!g) { g = { a, p: 0 }; x.guides.push(g); }
      const p = this.point(m)[a === 'x' ? 0 : 1]; const r = this.snaps(m) ? M.snapValue([p], [0, size / 2, size], this.tol()) : null;
      g.p = Math.round((p + (r?.d || 0)) * 100) / 100;
      s.drawOver();
    }, (m) => {
      // Dragged back onto the ruler or off the page: the guide is removed.
      const r = s.wrap.getBoundingClientRect(); const off = a === 'x' ? m.clientX < r.left + 20 : m.clientY < r.top + 20;
      if (g && (off || g.p < -x.bleed - 1 || g.p > size + x.bleed + 1)) x.guides = x.guides.filter((q) => q !== g);
      this.ended(before);
    });
  }
  /** Draws a new object with the chosen tool: drag its size, or click for a usual one. */
  drawNew(e) {
    const { s } = this; const d = this.doc; const x = d.design; const { tool } = s; const t = this.targets(); const flows = tool === 'link';
    const p = this.snapped(this.point(e), t, e); const before = d.begin(); let o = null;
    const make = () => {
      const k = flows ? 'text' : tool === 'text' || tool === 'line' ? tool : 'shape'; const from = flows && d.any(s.linkFrom);
      o = M.newObject(k, k === 'shape' ? { shape: tool } : from ? { style: from.style, cols: from.cols, gap: from.gap, auto: false } : k === 'text' ? { style: s.panels.lastStyle } : {});
      d.objects.push(o); d.sel = new Set([o.id]);
    };
    this.track(e, (m) => {
      if (!o) make();
      const q = this.snapped(this.point(m), t, m);
      if (tool === 'line') Object.assign(o, lineBox(p, q, m.shiftKey, true));
      else {
        let w = Math.abs(q[0] - p[0]); let hh = Math.abs(q[1] - p[1]);
        if (m.shiftKey && tool !== 'text') w = hh = Math.max(w, hh);
        Object.assign(o, { x: q[0] < p[0] ? p[0] - w : p[0], y: q[1] < p[1] ? p[1] - hh : p[1], w: Math.max(1, w), h: Math.max(1, hh) });
      }
      s.draw();
    }, (m, moved) => {
      if (!o) make();
      if (!moved || (tool === 'line' ? o.w < 3 : o.w < 6)) {
        const usual = flows ? Math.min(d.any(s.linkFrom).w, Math.max(40, x.width - p[0] - x.margin)) : tool === 'text' ? Math.max(80, Math.min(x.width * 0.6, x.width - p[0] - x.margin)) : Math.min(x.width, x.height) * 0.3;
        Object.assign(o, { x: p[0], y: p[1], w: usual, h: tool === 'line' ? 0 : tool === 'text' ? 20 : flows ? Math.max(30, x.height - p[1] - x.margin) : usual, rot: 0 });
      }
      if (flows) s.link(o);
      const key = `text${o.id}`; const { id } = o;
      s.setTool('select'); d.record(before, tool === 'text' ? key : null);
      if (tool === 'text') this.startText(d.find(id));
    });
  }
  double(e) {
    const { s } = this; const o = this.hit(e);
    if (s.edit && o?.type === 'text' && this.doc.flow(o)[0].id === s.edit.o.id) {
      this.textRange(...R.wordAt(s.edit.o.text, this.textPos(e)));
    } else if (o?.type === 'text' && !o.locked) { this.startText(o, 0); const p = this.textPos(e); this.textRange(p, p); }
  }
  menu(e) {
    const { s } = this; const d = this.doc; e.preventDefault();
    if (s.edit) return;
    const list = d.selected(); const locked = list.length > 0 && list.every((o) => o.locked);
    const one = list.length === 1 ? list[0] : null;
    contextMenu(e.clientX, e.clientY, list.length ? [
      one?.type === 'text' && { label: 'Edit text', run: () => this.startText(one, Infinity), disabled: locked }, one?.type === 'text' && { label: 'Continue text in another frame...', run: () => s.startLink(d.flow(one).at(-1)), disabled: locked },
      { label: 'Duplicate (Ctrl+J)', run: () => s.duplicate() }, { label: 'Delete', run: () => s.remove(), disabled: locked }, '-',
      { label: 'Bring to front', run: () => s.restack('front') }, { label: 'Bring forward', run: () => s.restack('forward') }, { label: 'Send backward', run: () => s.restack('backward') }, { label: 'Send to back', run: () => s.restack('back') }, '-',
      { label: s.isGroup(list) ? 'Ungroup (Ctrl+G)' : 'Group (Ctrl+G)', run: () => s.group(), disabled: list.length < 2 || locked },
      { label: locked ? 'Unlock' : 'Lock', run: () => s.flag([...d.sel], 'locked') }, { label: 'Hide', run: () => { s.flag([...d.sel], 'hidden'); s.select([]); } },
    ] : [
      { label: 'Select all', run: () => s.selectAll() }, { label: 'Insert image...', run: () => this.insertImages().catch(errToast) }, { label: 'Page size...', run: () => s.setup() },
      { label: 'Remove all guides', run: () => d.edit((x) => { x.guides = []; }), disabled: !d.design.guides.length }]);
  }

  // --- Pictures and clipboard ---------------------------------------------------------------------------
  async insertImages(paths, at) {
    paths ||= await dp.openDialog({ title: 'Insert image', multi: true, filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }] });
    const d = this.doc; const list = [];
    for (const p of paths) list.push(await this.image(d, await dp.readFile(p), p.split(/[\\/]/).pop(), p));
    if (list.length && this.doc === d) this.place(list, at);
  }
  /** Reads a picture into the design: {key, name}. */
  async image(d, bytes, name, path = null) {
    const [p] = await imagePages(bytes, name, path);
    let { bytes: b, mime } = p;
    // Photos that the camera stored turned: a PDF does not know that note in the file, so the pixels are turned.
    if (mime === 'image/jpeg' && jpegTurned(b)) {
      const bmp = await createImageBitmap(new Blob([b])); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0); bmp.close(); b = await canvasBytes(c, 'image/jpeg', 0.95); c.width = 0;
    }
    const key = M.uid('i'); d.images.set(key, await makeImage(b, mime));
    return { key, name: name.replace(/\.[^.]+$/, '').slice(0, 60) };
  }
  place(list, at) {
    const d = this.doc; const x = d.design; const [cx, cy] = at || [x.width / 2, x.height / 2];
    this.s.insert(list.map(({ key, name }, i) => {
      // At 96 pixels per inch, but at most 60 % of the page.
      const img = d.images.get(key); const k = Math.min((x.width * 0.6) / img.width, (x.height * 0.6) / img.height, 0.75);
      const w = img.width * k; const hh = img.height * k;
      return M.newObject('image', { src: key, name, w, h: hh, x: cx - w / 2 + i * 12, y: cy - hh / 2 + i * 12 });
    }));
  }
  copy(e, cut) {
    const d = this.doc; const list = d.standalone(d.selected(), this.s.fonts); e.preventDefault();
    if (!list.length) return;
    this.clip = { id: M.uid('c'), n: cut ? -1 : 0, json: JSON.stringify(list), images: new Map(list.filter((o) => o.type === 'image').map((o) => [o.src, d.images.get(o.src)])) };
    e.clipboardData.setData(CLIP, this.clip.id);
    e.clipboardData.setData('text/plain', list.filter((o) => o.type === 'text').map((o) => o.text).join('\n\n'));
    if (cut) this.s.remove();
  }
  async paste(e) {
    const c = e.clipboardData; const d = this.doc; if (!c) return;
    const files = [...c.files].filter((f) => /^image\//.test(f.type)); const text = c.getData('text/plain');
    if (this.clip && c.getData(CLIP) === this.clip.id) {
      for (const [k, i] of this.clip.images) if (i && !d.images.has(k)) d.images.set(k, { ...i, url: null });
      const l = copies(JSON.parse(this.clip.json)); this.clip.n++;
      for (const o of l) { o.x += this.clip.n * 3 * M.MM; o.y += this.clip.n * 3 * M.MM; delete o.locked; }
      this.s.insert(l);
    } else if (files.length) {
      const list = [];
      for (const f of files) list.push({ ...(await this.image(d, new Uint8Array(await f.arrayBuffer()), f.name || 'Image.png')) });
      if (this.doc === d) this.place(list);
    } else if (text.trim()) {
      const x = d.design; const w = x.width - 2 * Math.max(x.margin, 10);
      this.s.insert([M.newObject('text', { text: text.replace(/\r\n?/g, '\n').trimEnd(), x: (x.width - w) / 2, y: x.height / 3, w, h: 20, style: this.s.panels.lastStyle })]);
    }
  }

  // --- Text editing -------------------------------------------------------------------------------------
  // The invisible text field takes the typing (so dead keys, input methods and the clipboard work as everywhere); the
  // text itself, the cursor and the selection are drawn from the same setting as the PDF.
  /** o: a frame; pos: position in its text (Infinity: the end; null: select all). */
  startText(o, pos = null) {
    const { s } = this; if (o.locked) return;
    this.endText();
    s.edit = { o: this.doc.flow(o)[0], typing: null }; this.doc.sel = new Set([o.id]); this.col = null;
    s.keys.value = s.edit.o.text;
    s.keys.focus({ preventScroll: true });
    const p = Math.min(pos ?? 0, s.keys.value.length);
    if (pos === null) s.keys.select(); else s.keys.setSelectionRange(p, p);
    s.refresh();
  }
  endText() {
    const { s } = this; if (!s.edit) return;
    const d = this.doc; const { id } = s.edit.o; const o = d.any(id);
    s.edit = null; this.col = null;
    // A frame without text disappears, unless text flows through it.
    if (o && !o.text.trim() && d.flow(o).length === 1) d.edit((x) => { for (const p of x.pages) p.objects = p.objects.filter((q) => q.id !== id); d.sel.delete(id); }, `text${id}`);
    d.last = null;
    s.focus(); s.refresh();
  }
  typed(e) {
    const { s } = this;
    if (!s.edit) { s.focus(); return; }
    const K = s.keys; const { o, typing } = s.edit; const c = R.typedChange(o.text, K.value, K.selectionEnd); this.col = null;
    // Text copied in Studio keeps its formats.
    const part = e?.inputType === 'insertFromPaste' && this.part?.text === c.ins ? this.part : null;
    const v = typing && typing.at === c.at && !c.del ? { ...R.typing(o, c.at), ...typing.v } : undefined;
    this.write((q) => { if (part) { R.splice(q, c.at, c.del, ''); R.insertPart(q, c.at, part); } else R.splice(q, c.at, c.del, c.ins, v); if (v) R.settle(q, this.doc.design.styles); });
  }
  /** Changes the text that is being edited; typing in one go is one undo step. */
  write(fn) { const { id } = this.s.edit.o; this.s.edit.typing = null; this.doc.edit(() => fn(this.doc.any(id)), `text${id}`); this.followCaret(); }
  /** Replaces the selection, as if typed. */
  insertText(t) { const K = this.s.keys; K.setRangeText(t, K.selectionStart, K.selectionEnd, 'end'); this.typed(); }
  /** Remembers the formats of copied text. */
  keep() { const K = this.s.keys; if (K.selectionEnd > K.selectionStart) this.part = R.slice(this.s.edit.o, K.selectionStart, K.selectionEnd); }
  /** After undo or redo: the text field follows, or closes if its frame is gone. */
  follow(id) {
    const { s } = this; const K = s.keys; const o = this.doc.any(id);
    if (!o || this.doc.flow(o)[0] !== o) { s.edit = null; s.focus(); } else if (K.value !== o.text) { const p = Math.min(K.selectionStart, o.text.length); K.value = o.text; K.setSelectionRange(p, p); }
    s.refresh();
  }
  /** The set text that is being edited (see StudioDoc.setting). */
  set() { const { o } = this.s.edit; return this.doc.setting(o, this.s.fonts, this.s.ready); }
  /** The end of the selection that moves. */
  head() { const K = this.s.keys; return K.selectionDirection === 'backward' ? K.selectionStart : K.selectionEnd; }
  /** The cursor went on into another frame: select it, and show its page. */
  followCaret() {
    const { s } = this; const d = this.doc; const t = s.edit && this.set(); if (!t || t.frames.length < 2) return;
    const o = t.frames[t.lay.lines[lineAt(t.lay, this.head())].f]; if (d.sel.has(o.id)) return;
    const page = d.pageOf(o.id); d.sel = new Set([o.id]);
    if (page !== d.page) { d.page = page; s.refresh(); }
  }
  caret() {
    const g = svg('g'); const t = this.set(); if (!t) return g;
    const K = this.s.keys; const z = this.s.zoom; const { lay } = t; const a = K.selectionStart; const b = K.selectionEnd; const here = new Set(this.doc.objects);
    const parts = t.frames.map((o) => { const p = here.has(o) ? svg('g', { transform: `translate(${PAD + o.x * z} ${PAD + o.y * z}) rotate(${o.rot} ${(o.w * z) / 2} ${(o.h * z) / 2})` }) : null; if (p) g.append(p); return p; });
    const box = (l, x, w, cls) => parts[l.f]?.append(svg('rect', { class: cls, x: x * z, y: (l.baseline - l.ascent) * z, width: Math.max(0, w) * z, height: (l.ascent + l.descent) * z }));
    for (const l of lay.lines) {
      if (a >= b || b <= l.start || a > l.end || (a === l.end && !l.last)) continue;
      // A selected line break shows as a small piece after the line.
      const x0 = caretX(l, Math.max(a, l.start)); const x1 = caretX(l, Math.min(b, l.end)) + (b > l.end && l.last ? l.r.size * 0.25 : 0);
      box(l, x0, x1 - x0, 'sel');
    }
    const at = this.head(); const l = lay.lines[lineAt(lay, at)]; const x = caretX(l, at); const o = t.frames[l.f];
    if (a === b) box(l, x - 0.75 / z, 1.5 / z, 'caret');
    // The text field sits at the cursor, so that input methods open their window there.
    const [px, py] = M.turn(x - o.w / 2, l.baseline - o.h / 2, o.rot); const [cx, cy] = M.center(o);
    Object.assign(K.style, { left: `${PAD + (cx + px) * z}px`, top: `${PAD + (cy + py) * z - 14}px` });
    return g;
  }
  /** Position in the text under the mouse. */
  textPos(e) {
    const t = this.set(); if (!t) return 0;
    // The frame under the mouse, else the one with the cursor.
    const p = this.point(e); const here = t.frames.filter((o) => this.doc.objects.includes(o)); const local = (o) => { const [cx, cy] = M.center(o); const [lx, ly] = M.turn(p[0] - cx, p[1] - cy, -o.rot); return [lx + o.w / 2, ly + o.h / 2]; };
    const o = here.find((q) => { const [x, y] = local(q); return x >= 0 && y >= 0 && x <= q.w && y <= q.h; }) || here.find((q) => this.doc.sel.has(q.id)) || here[0];
    return o ? positionAt(t.lay, t.frames.indexOf(o), ...local(o)) : 0;
  }
  textRange(a, b) { this.s.keys.setSelectionRange(Math.min(a, b), Math.max(a, b), b < a ? 'backward' : 'forward'); this.col = null; this.followCaret(); this.s.drawOver(); }
  textKey(e) {
    const { s } = this; const K = s.keys; const mod = e.ctrlKey || e.metaKey; const a = K.selectionStart; const caret = a === K.selectionEnd;
    if (e.key === 'Escape') { e.preventDefault(); const ids = [...this.doc.sel]; this.endText(); s.select(ids); return; }
    if (mod && !e.altKey && /^[biu]$/i.test(e.key)) { e.preventDefault(); s.toggle({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]); return; }
    if (mod && e.shiftKey && /^[-_]$/.test(e.key)) { e.preventDefault(); this.insertText('\u00ad'); return; }
    if (e.key === 'Enter' && (e.shiftKey || mod)) { e.preventDefault(); this.insertText(mod ? '\f' : '\u2028'); return; }
    const { styles } = this.doc.design; const { o } = s.edit; const start = a === 0 || o.text[a - 1] === '\n'; const val = (k) => R.valueOf(o, k, styles, a, a);
    // Lists: Tab changes the level; Enter in an empty entry, or Backspace in front of one, ends it.
    if (e.key === 'Tab' && !mod) {
      e.preventDefault();
      if (start && val('list')) this.write((q) => R.format(q, { level: Math.max(0, Math.min(R.MAX_LEVEL - 1, val('level') + (e.shiftKey ? -1 : 1))) }, a, a)); else if (!e.shiftKey) this.insertText('\t');
      return;
    }
    if (caret && start && !mod && val('list') && (e.key === 'Backspace' || (e.key === 'Enter' && R.paraEnd(o.text, a) === a))) {
      e.preventDefault(); const level = val('level'); this.write((q) => R.format(q, level ? { level: level - 1 } : { list: '' }, a, a)); return;
    }
    const t = this.set();
    if (!t || e.altKey || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || (MAC && e.metaKey)) { if (e.key.length > 1) this.col = null; return; }
    // Up, down, Home and End follow the lines as they are set.
    e.preventDefault();
    const head = this.head(); const anchor = head === a ? K.selectionEnd : a;
    const { lay } = t; const k = lineAt(lay, head); let to; let col = null;
    if (e.key === 'Home') to = mod ? 0 : lay.lines[k].start;
    else if (e.key === 'End') to = mod ? K.value.length : positionInLine(lay, k, 1e9);
    else {
      col = this.col ?? caretX(lay.lines[k], head) - lay.lines[k].colX; const n = k + (e.key === 'ArrowUp' ? -1 : 1);
      to = n < 0 ? 0 : n >= lay.lines.length ? K.value.length : positionInLine(lay, n, col + lay.lines[n].colX);
    }
    this.textRange(e.shiftKey ? anchor : to, to);
    this.col = col;
  }
}

/** Copies of objects with ids (and groups) of their own. */
export function copies(list) {
  const groups = new Map(); const ids = new Map(list.map((o) => [o.id, M.uid()]));
  return JSON.parse(JSON.stringify(list)).map((o) => {
    o.id = ids.get(o.id);
    if (o.next) { if (ids.has(o.next)) o.next = ids.get(o.next); else delete o.next; }
    if (o.group) { if (!groups.has(o.group)) groups.set(o.group, M.uid('g')); o.group = groups.get(o.group); }
    return o;
  });
}
/** The box of a line from a to b. steps: only multiples of 45 degrees (from the fixed end: a if fromA). */
function lineBox(a, b, steps, fromA) {
  if (steps) {
    const [f, q] = fromA ? [a, b] : [b, a]; const r = Math.hypot(q[0] - f[0], q[1] - f[1]);
    const w = (Math.round(Math.atan2(q[1] - f[1], q[0] - f[0]) / (Math.PI / 4)) * Math.PI) / 4; const n = [f[0] + Math.cos(w) * r, f[1] + Math.sin(w) * r];
    if (fromA) b = n; else a = n;
  }
  const w = Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1]));
  return { x: (a[0] + b[0]) / 2 - w / 2, y: (a[1] + b[1]) / 2, w, h: 0, rot: ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + 360) % 360 };
}
