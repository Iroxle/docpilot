// DocPilot Studio: pages and layers on the left, properties of the selection on the right.
import { h, icon, ibtn, contextMenu, debounce, formDialog, messageBox, errToast } from '../util.js';
import { fontPicker } from '../fontpicker.js';
import { resolveFamily } from '../pdf/ops.js';
import { usableFamily } from './fonts.js';
import * as M from './model.js';
import * as R from './rich.js';
import { LANGUAGES } from './hyphen.js';
import { pagePicture } from './render.js';
import * as Q from './qrbill.js';
import { PALETTES, START_PALETTE, paletteOf, recolor } from './templates.js';

const ICONS = { qrbill: 'qr', text: 'text', image: 'img', line: 'line', rect: 'rect', ellipse: 'ellipse', triangle: 'triangle', star: 'star' };
const ALIGN = [['left', 'alignL', 'Align left edges'], ['center', 'alignC', 'Align centers'], ['right', 'alignR', 'Align right edges'], ['top', 'alignT', 'Align top edges'], ['middle', 'alignM', 'Align middles'], ['bottom', 'alignB', 'Align bottom edges']];

/** What the next new text takes over. */
const LOOK = ['family', 'size', 'bold', 'italic', 'color', 'spacing', 'align', 'line'];

export class StudioPanels {
  constructor(s) {
    this.s = s; this.lastStyle = {}; this.syncs = []; this.built = null; this.open = new Set(); this.named = null; this.more = false;
    this.pages = h('div', { class: 'st-pages' }); this.layers = h('div', { class: 'st-layers', role: 'listbox', 'aria-label': 'Layers' });
    s.left.append(h('div', { class: 'st-head' }, 'Pages', ibtn('plus', 'Add page', () => s.addPage())), this.pages, h('div', { class: 'st-head line' }, 'Layers'), this.layers);
    this.thumbs = debounce(() => this.drawPages(), 250);
  }
  refresh() { this.drawLayers(); this.drawProps(); this.markPage(); this.thumbs(); }

  // --- Pages -------------------------------------------------------------------------------------
  markPage() { [...this.pages.children].forEach((b, i) => b.classList.toggle('on', i === this.s.doc.page)); }
  /** Small pictures of the pages; only changed ones are drawn again. */
  drawPages() {
    const { s } = this; const d = s.doc; if (!d) return;
    const old = new Map([...this.pages.children].map((b) => [b.dataset.page, b])); const size = `${d.id}${d.design.width}x${d.design.height}`;
    this.pages.replaceChildren(...d.design.pages.map((p, i) => {
      const fonts = p.objects.filter((o) => o.type === 'text').map((o) => d.setting(o, s.fonts, s.ready)?.lay.n);
      const key = `${size}/${i}/${fonts}/${JSON.stringify(p)}`; const was = old.get(p.id);
      if (was?.key === key) return was;
      const b = h('button', { class: 'st-page', type: 'button', title: `Page ${i + 1}`, draggable: 'true', data: { page: p.id }, onclick: () => s.goto(i), oncontextmenu: (e) => {
        e.preventDefault(); const n = d.design.pages.length;
        contextMenu(e.clientX, e.clientY, [{ label: 'Add page after', run: () => { s.goto(i); s.addPage(); } }, { label: 'Duplicate page', run: () => s.addPage(i) }, { label: 'Move up', run: () => s.movePage(i, i - 1), disabled: !i }, { label: 'Move down', run: () => s.movePage(i, i + 1), disabled: i === n - 1 }, '-', { label: 'Delete page', run: () => s.removePage(i), disabled: n < 2 }]);
      } }, pagePicture(d, i, s.fonts, s.ready, Math.min(96, (88 * d.design.height) / d.design.width)), h('span', {}, String(i + 1)));
      b.key = key; sortable(b, 'page', p.id, (id) => s.movePage(d.design.pages.findIndex((q) => q.id === id), i));
      return b;
    }));
    this.markPage();
  }

  // --- Layers --------------------------------------------------------------------------------------
  /** The objects of the page, the front one at the top. A group is one entry until it is opened. */
  drawLayers() {
    const { s } = this; const d = s.doc;
    const key = JSON.stringify([d.id, d.page, [...d.sel], [...this.open], d.objects.map((o) => [o.id, M.objectName(o), o.locked, o.hidden, o.group])]);
    if (key === this.layerKey || this.layers.querySelector('input')) return;
    this.layerKey = key;
    const rows = []; const seen = new Set(); const front = [...d.objects].reverse();
    for (const o of front) {
      if (!o.group) { rows.push(this.layer([o])); continue; }
      if (seen.has(o.group)) continue;
      seen.add(o.group);
      const list = front.filter((q) => q.group === o.group);
      rows.push(this.layer(list, o.group));
      if (this.open.has(o.group)) rows.push(...list.map((q) => this.layer([q], null, true)));
    }
    this.layers.replaceChildren(...(rows.length ? rows : [h('p', { class: 'st-hint' }, 'This page is empty. Choose Text, Image or Shape above, then click or drag on the page.')]));
  }
  /** An entry for one object, or for a whole group. */
  layer(list, group = null, inside = false) {
    const { s } = this; const d = s.doc; const [o] = list; const ids = list.map((q) => q.id);
    const all = (k) => list.every((q) => q[k]); const on = ids.every((id) => d.sel.has(id));
    const flag = (k, yes, no, t) => h('button', { class: `ib fl ${all(k) ? 'on' : ''}`, type: 'button', title: all(k) ? t[1] : t[0], 'aria-pressed': String(all(k)), data: { flag: k }, onclick: (e) => { e.stopPropagation(); s.flag(ids, k); } }, icon(all(k) ? yes : no));
    const name = h('span', { class: 'n' }, group ? `Group (${list.length})` : M.objectName(o));
    const toggle = (e) => { e.stopPropagation(); if (!this.open.delete(group)) this.open.add(group); this.drawLayers(); };
    const row = h('div', { class: `st-layer ${on ? 'on' : ''} ${all('hidden') ? 'off' : ''} ${inside ? 'grouped' : ''}`, role: 'option', 'aria-selected': String(on), tabindex: '0', draggable: 'true', data: group ? { group } : { layer: o.id },
      onclick: (e) => { s.input.endText(); const more = e.shiftKey || e.ctrlKey || e.metaKey; s.select(!more ? ids : on ? [...d.sel].filter((x) => !ids.includes(x)) : [...d.sel, ...ids], { single: true }); s.focus(); },
      ondblclick: (e) => { if (group) toggle(e); else this.rename(o, name); }, onkeydown: (e) => { if (e.target === row && e.key === 'Enter') row.click(); } },
    group ? h('button', { class: 'chev', type: 'button', title: this.open.has(group) ? 'Close group' : 'Open group', onclick: toggle, ondblclick: (e) => e.stopPropagation() }, icon(this.open.has(group) ? 'chevD' : 'chevR')) : null,
    icon(group ? 'combine' : ICONS[o.shape || o.type]), name, flag('locked', 'lock', 'unlock', ['Lock', 'Unlock']), flag('hidden', 'eyeOff', 'eye', ['Hide', 'Show']));
    sortable(row, 'layer', ids.join(), (from) => {
      const moved = from.split(','); if (moved.some((id) => ids.includes(id))) return;
      d.edit(() => {
        // Dropped from above: below the entry; dropped from below: above it.
        const l = d.objects; const up = l.findIndex((q) => q.id === moved[0]) < l.findIndex((q) => q.id === o.id);
        const part = l.filter((q) => moved.includes(q.id)); const rest = l.filter((q) => !moved.includes(q.id));
        const at = rest.map((q, i) => (ids.includes(q.id) ? i : -1)).filter((i) => i >= 0);
        rest.splice(up ? Math.max(...at) + 1 : Math.min(...at), 0, ...part); d.objects = rest;
      });
    });
    return row;
  }
  rename(o, el) {
    const d = this.s.doc;
    const inp = h('input', { type: 'text', value: M.objectName(o), 'aria-label': 'Name', spellcheck: 'false' });
    let over = false;
    const done = (ok) => {
      if (over) return; over = true; inp.remove(); this.layerKey = null; const v = inp.value.trim();
      if (ok && v !== M.objectName(o)) d.edit(() => { const q = d.find(o.id); if (v) q.name = v.slice(0, 80); else delete q.name; }); else this.drawLayers();
    };
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
    inp.addEventListener('blur', () => done(true)); inp.addEventListener('click', (e) => e.stopPropagation()); inp.addEventListener('dblclick', (e) => e.stopPropagation());
    el.replaceChildren(inp); inp.focus(); inp.select();
  }

  // --- Properties -------------------------------------------------------------------------------------
  /** Takes over changed values without building the fields again (so that the one being typed in keeps the focus). */
  sync() { for (const f of this.syncs) f(); }
  drawProps() {
    const { s } = this; const d = s.doc; const sel = d.selected();
    if (sel.length) this.named = null;
    const key = JSON.stringify([d.id, sel.map((o) => [o.id, o.type, o.shape, !!o.locked, o.type === 'text' && d.flow(o).length]), sel.length ? 0 : this.named || 1, this.styleNames()]);
    if (key === this.built) { this.sync(); return; }
    this.built = key; this.syncs = [];
    s.right.replaceChildren(...(sel.length ? this.props(sel) : this.named ? this.styleProps() : this.pageProps()));
    this.sync();
  }
  section(title, ...kids) { return h('section', { class: 'st-sec' }, title ? h('h4', {}, title) : null, kids); }
  row(...kids) { return h('div', { class: 'st-row' }, kids); }
  /** Value shared by the selected objects, or null. */
  common(get, filter = () => true) { const v = this.s.doc.selected().filter(filter).map(get); return v.length && v.every((x) => x === v[0]) ? v[0] : null; }
  /** A field with its label inside. show: text for the field, set: called with what was typed; returns nothing. */
  field(label, k, show, set, title) {
    const inp = h('input', { type: 'text', spellcheck: 'false', title: title || label, 'aria-label': title || label, data: { sp: k } });
    const apply = () => { if (inp.value !== inp.was) set(inp.value); inp.value = inp.was = show(); };
    inp.addEventListener('change', apply);
    inp.addEventListener('focus', () => inp.select());
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { apply(); inp.select(); } else if (e.key === 'Escape') { inp.value = inp.was; this.s.focus(); } });
    this.syncs.push(() => { if (document.activeElement !== inp || inp.value === inp.was) inp.value = inp.was = show(); });
    return h('label', { class: 'st-f' }, h('i', {}, label), inp);
  }
  /** Length in the unit of Preferences; what is typed may name another unit. */
  length(label, k, get, set, title) {
    const { s } = this;
    return this.field(label, k, () => { const v = get(); return v === null ? '' : M.showLength(v, s.unit); }, (t) => { const v = M.parseLength(t, s.unit); if (Number.isFinite(v)) set(v); }, title);
  }
  number(label, k, get, set, { unit = '', lo = -1e4, hi = 1e4, title } = {}) {
    return this.field(label, k, () => { const v = get(); return v === null ? '' : `${Math.round(v * 10) / 10}${unit}`; }, (t) => { const v = parseFloat(t.replace(',', '.')); if (Number.isFinite(v)) set(Math.min(hi, Math.max(lo, v))); }, title);
  }
  buttons(list) { return h('div', { class: 'st-seg' }, list.map(([ic, title, run, on]) => { const b = h('button', { class: 'ib', type: 'button', title, 'aria-label': title, onclick: () => { run(); this.s.focus(); } }, ic.length < 3 ? h('b', { class: `k${ic}` }, ic) : icon(ic)); if (on) this.syncs.push(() => { const v = !!on(); b.classList.toggle('active', v); b.setAttribute('aria-pressed', String(v)); }); return b; })); }
  /** A choice; a value that is none of the options leaves it empty (different values). */
  select(k, label, options, get, set) {
    const el = h('select', { title: label, 'aria-label': label, data: { sp: k }, onchange: () => { set(el.value); this.s.focus(); } }, options.map(([v, l]) => h('option', { value: v }, l)));
    this.syncs.push(() => { el.value = get() ?? ''; });
    return h('label', { class: 'st-f' }, h('i', {}, label), el);
  }
  /** The colors of the design, and + for a new one. none: text of the button for no color. */
  colors(k, get, set, none) {
    const { s } = this; const d = s.doc; const box = h('div', { class: 'st-colors', data: { colors: k } });
    const pick = h('input', { type: 'color', title: 'Other color', 'aria-label': 'Other color' });
    pick.addEventListener('input', () => set(pick.value, `color${k}`));
    pick.addEventListener('change', () => { if (!d.design.colors.includes(pick.value)) d.edit((x) => { x.colors.push(pick.value); }, `color${k}`); });
    const plus = h('label', { class: 'st-sw more', title: 'Other color' }, icon('plus'), pick); let was = null;
    this.syncs.push(() => {
      const v = get(); const list = d.design.colors; const now = JSON.stringify([v, list]);
      if (v) pick.value = v;
      if (now === was) return; was = now;
      const sw = (c, title, cls = '') => h('button', { class: `st-sw ${cls} ${v === c ? 'on' : ''}`, type: 'button', title, 'aria-label': title, 'aria-pressed': String(v === c), style: c ? { background: c } : {}, data: { color: c || 'none' }, onclick: () => { set(c); s.focus(); } });
      // The button with the open color window stays in place.
      for (const b of [...box.children]) if (b !== plus) b.remove();
      box.prepend(...(none ? [sw(null, none, 'none')] : []), ...list.map((c) => sw(c, c)), ...(v && !list.includes(v) ? [sw(v, v)] : []));
      if (!plus.isConnected) box.append(plus);
    });
    return box;
  }

  pageProps() {
    const { s } = this; const { styles } = s.doc.design;
    const list = (kind, title) => [h('div', { class: 'st-head sub' }, title, ibtn('plus', 'New style', () => this.newStyle(kind))),
      h('div', { class: 'st-styles' }, styles[kind].map((x) => h('button', { type: 'button', class: 'st-style', title: 'Change this style', data: { style: x.id }, onclick: () => { this.named = { kind, id: x.id }; this.drawProps(); } }, h('span', {}, x.name), icon('chevR'))))];
    return [h('div', { class: 'st-head' }, 'Page'),
      this.section(null, h('p', { class: 'st-hint' }, 'Select something on the page to change it here.'), h('button', { class: 'btn', type: 'button', onclick: () => s.setup() }, 'Page size...')),
      this.section('Colors of this design', this.colors('design', () => null, (c) => this.colorMenu(c)), this.paletteRow()),
      ...list('para', 'Paragraph styles'), ...list('char', 'Character styles')];
  }
  /** Palettes: a click gives every color of the design that belongs to its palette the same role in the new one. */
  paletteRow() {
    const d = this.s.doc; const box = h('div', { class: 'st-palettes small', role: 'radiogroup', 'aria-label': 'Palette' });
    const draw = () => box.replaceChildren(...PALETTES.map((p) => h('button', { class: `st-palette ${d.design.palette === p.id ? 'on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(d.design.palette === p.id), title: `Palette "${p.name}"`, data: { palette: p.id },
      onclick: () => { if (d.design.palette !== p.id) d.edit((x) => recolor(x, x.palette ? paletteOf(x.palette) : START_PALETTE, p)); this.s.focus(); } }, ['main', 'accent', 'soft', 'ink'].map((r) => h('i', { style: { background: p[r] } })))));
    this.syncs.push(draw);
    return h('div', {}, h('p', { class: 'st-hint' }, 'Palettes'), box);
  }
  /** Without a selection, a click on a color offers to remove it, + adds one. */
  colorMenu(c) {
    const d = this.s.doc; if (!c || !d.design.colors.includes(c)) return;
    const r = this.s.right.querySelector(`[data-color="${c}"]`).getBoundingClientRect();
    contextMenu(r.left, r.bottom + 4, [{ label: 'Remove from the list', run: () => d.edit((x) => { x.colors = x.colors.filter((q) => q !== c); }) }]);
  }

  props(sel) {
    const { s } = this; const d = s.doc; const one = sel.length === 1 ? sel[0] : null; const all = (t) => sel.every((o) => t.includes(o.type));
    if (sel.every((o) => o.locked)) return [h('div', { class: 'st-head' }, one ? M.objectName(one) : `${sel.length} objects`), this.section(null, h('p', { class: 'st-hint' }, 'Locked, so it cannot be moved or changed.'), h('button', { class: 'btn', type: 'button', onclick: () => s.flag(sel.map((o) => o.id), 'locked') }, icon('unlock'), 'Unlock'))];
    if (one?.type === 'qrbill') return this.billProps(one);
    const title = one ? { text: 'Text frame', image: 'Image', line: 'Line', shape: { rect: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', star: 'Star' }[one.shape] }[one.type] : s.isGroup(sel) ? 'Group' : `${sel.length} objects`;
    const box = () => { const l = d.selected(); return l.length === 1 ? l[0] : M.boundsOf(l) || { x: 0, y: 0, w: 0, h: 0 }; };
    const move = (a) => (v) => { const b = box(); s.moveBy(a === 'x' ? [v - b.x, 0] : [0, v - b.y]); };
    const size = (a) => (v) => {
      v = Math.max(1, v);
      s.change((o) => {
        if (o.type === 'image') { const f = v / o[a]; return { ...o, w: o.w * f, h: o.h * f }; }
        return { ...o, [a]: v, ...(o.type === 'text' && a === 'h' ? { auto: false } : {}) };
      });
    };
    const out = [h('div', { class: 'st-head' }, title), this.section(null,
      this.row(this.length('X', 'x', () => box().x, move('x'), 'Distance from the left edge'), this.length('Y', 'y', () => box().y, move('y'), 'Distance from the top edge')),
      one ? this.row(this.length(one.type === 'line' ? 'Length' : 'W', 'w', () => box().w, size('w'), 'Width'), one.type === 'line' ? null : this.length('H', 'h', () => box().h, size('h'), 'Height')) : null,
      this.row(one ? this.number('Turn', 'rot', () => box().rot, (v) => s.change((o) => ({ ...o, rot: ((v % 360) + 360) % 360 })), { unit: '°' }) : null,
        this.number('Opacity', 'opacity', () => { const v = this.common((o) => o.opacity); return v === null ? null : v * 100; }, (v) => s.change((o) => ({ ...o, opacity: v / 100 })), { unit: ' %', lo: 0, hi: 100 })))];
    if (sel.some((o) => o.type === 'text')) out.push(...this.textProps(one));
    if (all(['shape'])) out.push(this.section('Fill', this.colors('fill', () => this.common((o) => o.fill), (c, k) => s.change((o) => ({ ...o, fill: c }), k), 'No fill')));
    if (all(['shape', 'line'])) {
      out.push(this.section(all(['line']) ? 'Color' : 'Outline', this.colors('stroke', () => this.common((o) => o.stroke), (c, k) => s.change((o) => ({ ...o, stroke: c }), k), all(['line']) ? null : 'No outline'),
        this.row(this.number('Width', 'strokeW', () => this.common((o) => o.strokeW), (v) => s.change((o) => ({ ...o, strokeW: v })), { unit: ' pt', lo: 0, hi: 200 }),
          this.select('dash', 'Style', [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']], () => this.common((o) => o.dash), (v) => s.change((o) => ({ ...o, dash: v })))),
        sel.every((o) => o.shape === 'rect') ? this.row(this.length('Corners', 'radius', () => this.common((o) => o.radius), (v) => s.change((o) => ({ ...o, radius: Math.max(0, v) })), 'Corner radius')) : null));
    }
    if (one?.type === 'image') {
      const i = d.images.get(one.src);
      const dpi = h('p', { class: 'st-hint' }); this.syncs.push(() => { const o = d.selected()[0]; if (i && o?.crop) dpi.textContent = `${i.width} × ${i.height} pixels, ${Math.round((i.width * o.crop.w) / (o.w / 72))} per inch at this size`; });
      out.push(this.section('Picture', dpi, h('p', { class: 'st-hint' }, 'Drag a side to crop, a corner to resize.'), h('button', { class: 'btn', type: 'button', onclick: () => s.change((o) => ({ ...o, h: (o.w / o.crop.w) * (i.height / i.width), w: o.w / o.crop.w, crop: { x: 0, y: 0, w: 1, h: 1 } })), disabled: !i }, 'Show whole picture')));
    }
    const many = M.units(sel).length;
    out.push(this.section(many > 1 ? 'Align with each other' : 'Align to page', this.buttons(ALIGN.map(([k, ic, t]) => [ic, t, () => s.align(k)])),
      many > 2 ? this.buttons([['distH', 'Same distance side by side', () => s.distribute('x')], ['distV', 'Same distance one below the other', () => s.distribute('y')]]) : null,
      sel.length > 1 ? h('button', { class: 'btn', type: 'button', onclick: () => { s.group(); this.built = null; this.drawProps(); } }, s.isGroup(sel) ? 'Ungroup' : 'Group') : null));
    return out;
  }
  // --- QR-bill ---------------------------------------------------------------------------------------
  /** The fields of a QR-bill; mistakes are listed right below, the code appears only when the data is complete. */
  billProps(one) {
    const { s } = this; const d = s.doc;
    const cur = () => d.selected()[0]?.bill || one.bill;
    const set = (path, v) => {
      s.change((o) => {
        const b = JSON.parse(JSON.stringify(o.bill)); const [a, k] = path.split('.');
        if (k) b[a][k] = v; else b[a] = v;
        return { ...o, bill: b };
      }, `bill:${path}`);
      // The next QR-bill starts with the same account holder.
      const b = cur(); this.s.app.settings.studioBill = { lang: b.lang, account: b.account, creditor: b.creditor, currency: b.currency };
      this.s.app.saveSettings?.();
    };
    const get = (path) => { const [a, k] = path.split('.'); const b = cur(); return String((k ? b[a]?.[k] : b[a]) ?? ''); };
    const f = (label, path, title) => this.field(label, `bill-${path}`, () => get(path), (t) => set(path, t.trim()), title);
    const errors = h('ul', { class: 'st-errors' });
    this.syncs.push(() => { const list = Q.checkBill(cur()); errors.replaceChildren(...list.map((e) => h('li', { data: { field: e.field } }, e.text))); errors.hidden = !list.length; });
    const kind = h('p', { class: 'st-hint' });
    this.syncs.push(() => { const t = Q.referenceType(cur()); kind.textContent = t === 'QRR' ? 'QR reference: needed with a QR-IBAN.' : t === 'SCOR' ? 'Creditor Reference (starts with RF).' : 'No reference. With a QR-IBAN a QR reference is needed, with a normal IBAN a Creditor Reference (RF) is possible.'; });
    const wide = h('p', { class: 'st-hint warn' });
    this.syncs.push(() => { const w = d.design.width / M.MM; wide.hidden = Math.abs(w - 210) < 0.5; wide.textContent = 'The payment part is 210 mm wide, like an A4 page. This page has another width, so it does not fill the page exactly.'; });
    const make = async () => {
      const qr = Q.isQrIban(cur().account);
      const r = await formDialog(qr ? 'QR reference' : 'Creditor Reference', [{ type: 'info', label: qr ? 'Up to 26 digits, for example the invoice number. The check digit is added.' : 'Up to 21 letters or digits, for example the invoice number. RF and the check digits are added.' }, { k: 'n', label: 'Invoice number', required: true, value: '' }], { ok: 'Use',
        validate: (v) => (qr ? (/^\d{1,26}$/.test(v.n.replace(/\s/g, '')) ? null : 'Please type up to 26 digits.') : (/^[0-9a-z]{1,21}$/i.test(v.n.replace(/\s/g, '')) ? null : 'Please type up to 21 letters or digits.')) });
      if (r) set('reference', qr ? Q.qrReference(r.n.replace(/\s/g, '')) : Q.creditorReference(r.n));
    };
    const address = (who) => [
      f('Name', `${who}.name`, who === 'creditor' ? 'Name or company, as the account is named' : 'Name or company'),
      this.row(f('Street', `${who}.street`), f('No.', `${who}.number`, 'Building number')),
      this.row(f('Postcode', `${who}.zip`), f('Town', `${who}.town`)),
      this.row(this.field('Country', `bill-${who}.country`, () => get(`${who}.country`), (t) => set(`${who}.country`, t.trim().toUpperCase().slice(0, 2)), 'Country code of two letters, for example CH or LI'))];
    return [h('div', { class: 'st-head' }, 'QR-bill'),
      this.section(null, h('p', { class: 'st-hint' }, 'Swiss payment part with receipt, by the rules of SIX. It always lies at the bottom of the page.'), wide, errors,
        this.row(this.select('bill-lang', 'Language', Q.LANGS, () => cur().lang, (v) => set('lang', v)))),
      this.section('Account / Payable to', f('IBAN', 'account', 'IBAN or QR-IBAN of the account (CH or LI)'), ...address('creditor')),
      this.section('Amount', this.row(this.select('bill-currency', 'Currency', [['CHF', 'CHF'], ['EUR', 'EUR']], () => cur().currency, (v) => set('currency', v)), f('Amount', 'amount')),
        h('p', { class: 'st-hint' }, 'Leave the amount empty to have it filled in by hand.')),
      this.section('Reference', f('Reference', 'reference'), kind, h('button', { class: 'btn', type: 'button', onclick: () => make().catch(errToast) }, 'Make one from a number...')),
      this.section('Additional information', f('Message', 'message', 'Shown to the payer, at most 140 characters'), f('Billing', 'billing', 'Billing information: coded information for accounting software, starts with //')),
      this.section('Payable by', ...address('debtor'), h('p', { class: 'st-hint' }, 'Leave it empty to have it filled in by hand.')),
      this.section('Cutting', this.select('bill-cut', 'Lines', [['1', 'Lines with scissors (PDF, plain paper)'], ['', 'No lines (perforated paper)']], () => (cur().cut ? '1' : ''), (v) => set('cut', !!v)))];
  }
  textProps(one) {
    const { s } = this;
    // The next new text looks like this one, unless only a part of the text was changed or it became a list.
    const remember = (v) => { if (s.targets().every(([o, a, b]) => b - a === o.text.length)) for (const k of LOOK) if (k in v) this.lastStyle = { ...this.lastStyle, [k]: v[k] }; };
    const set = (v, key) => { remember(v); s.style(v, key); };
    const flip = (k) => { remember({ [k]: !s.value(k) }); s.toggle(k); };
    const cur = () => s.doc.selected()[0] || one;
    const flow = one && h('div', { class: 'st-flow' }); let was = null;
    if (flow) this.syncs.push(() => {
      const o = cur(); const t = o?.type === 'text' ? s.doc.setting(o, s.fonts, s.ready) : null; if (!t) return;
      const n = t.frames.length; const now = `${t.f}/${n}/${t.lay.over}`; if (now === was) return; was = now;
      const btn = (label, title, run) => h('button', { class: 'btn', type: 'button', title, onclick: run }, label);
      flow.replaceChildren(h('p', { class: 'st-hint' }, `${n > 1 ? `Frame ${t.f + 1} of ${n} of this text.` : ''} ${t.lay.over ? 'The text does not fit.' : ''}`.trim() || 'Long text can go on in other frames, also on other pages.'),
        btn('Continue in another frame', 'Then click or draw where the text goes on', () => s.startLink(cur())),
        ...(t.lay.over ? [btn('Continue on new pages', 'Adds as many pages as the text needs', () => s.flowPages(cur()))] : []),
        ...(t.f < n - 1 ? [btn('Separate after this frame', 'The frames behind keep their part as a text of its own', () => s.cutFlow(cur()))] : []));
    });
    const frame = one ? [this.section('Frame',
      this.row(this.number('Columns', 'cols', () => cur().cols, (v) => s.change((o) => ({ ...o, cols: Math.round(v) })), { lo: 1, hi: 12 }), this.length('Gap', 'gap', () => cur().gap, (v) => s.change((o) => ({ ...o, gap: Math.max(0, v) })), 'Distance between the columns')),
      this.row(this.select('valign', 'Place', [['auto', 'Frame follows the text'], ['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], () => (cur().auto ? 'auto' : cur().valign), (v) => s.change((o) => (v === 'auto' ? { ...o, auto: s.doc.flow(o).length === 1 } : { ...o, auto: false, valign: v })))),
      flow)] : [];
    return [this.section('Styles', this.styleRow('para', 'Paragraph'), this.styleRow('char', 'Character')), ...this.format({ get: (k) => s.value(k), set, flip }), ...frame];
  }

  /** Choice of a named style for the text, and what can be done with it. */
  styleRow(kind, label) {
    const { s } = this; const key = kind === 'para' ? 'ps' : 'cs'; const list = s.doc.design.styles[kind];
    const menu = (e) => {
      const r = e.currentTarget.getBoundingClientRect(); const id = s.value(key); const x = list.find((q) => q.id === id) && s.doc.design.styles[kind].find((q) => q.id === id);
      contextMenu(r.left, r.bottom + 4, [{ label: 'New style from this text...', run: () => this.newStyle(kind, true) },
        x && { label: `Change "${x.name}" to look like this text`, run: () => this.adopt(kind, id) }, x && { label: kind === 'para' ? 'Remove own changes from the text' : 'Remove from the text', run: () => (kind === 'para' ? s.text((o, a, b) => R.setParaStyle(o, id, a, b, true)) : s.named(kind, null)) },
        x && '-', x && { label: `Edit "${x.name}"...`, run: () => { s.input.endText(); s.select([]); this.named = { kind, id }; this.drawProps(); } }]);
    };
    return this.row(this.select(key, label, [['', 'None'], ...list.map((x) => [x.id, x.name])], () => s.value(key), (v) => s.named(kind, v || null)), ibtn('more', `${label} style: new, change, edit`, menu));
  }
  styleNames() { const { styles: t } = this.s.doc.design; return [t.para, t.char].map((l) => l.map((x) => [x.id, x.name])); }
  /** What the text at the selection looks like, as values of a style. */
  looks(kind) { const { s } = this; const st = s.doc.design.styles; const [[o, a]] = s.targets(); const at = kind === 'char' ? Math.min(a + 1, o.text.length) : a; const p = R.paraStyle(o, R.paraAt(o.text, a), st); const v = {}; for (const k of kind === 'char' ? R.CHAR : [...R.CHAR, ...R.PARA]) v[k] = R.valueOf(o, k, st, at, at); return [v, p]; }
  async newStyle(kind, fromText = false) {
    const { s } = this; const d = s.doc; const [v, p] = fromText ? this.looks(kind) : [kind === 'para' ? { ...M.TEXT_STYLE } : { bold: true }, {}];
    const range = fromText && s.edit ? [s.keys.selectionStart, s.keys.selectionEnd] : null; const id = s.edit?.o.id;
    const r = await formDialog(kind === 'para' ? 'New paragraph style' : 'New character style', [{ k: 'name', label: 'Name', required: true, value: '' }], { ok: 'Create' });
    if (!r || s.doc !== d) { s.focus(); return; }
    const x = { id: M.uid('s'), name: r.name.trim().slice(0, 60) };
    // A character style holds only what differs from the paragraph.
    for (const [k, q] of Object.entries(v)) if (kind === 'para' || !fromText || JSON.stringify(q) !== JSON.stringify(p[k])) x[k] = q;
    d.edit((g) => { g.styles[kind].push(x); });
    if (fromText) { if (range && s.edit?.o.id === id) s.keys.setSelectionRange(...range); s.named(kind, x.id); s.focus(); } else { this.named = { kind, id: x.id }; this.drawProps(); }
  }
  /** The style takes over the looks of the text; all other text with it follows. */
  adopt(kind, id) {
    const { s } = this; const [v, p] = this.looks(kind); const x = { ...s.doc.design.styles[kind].find((q) => q.id === id) };
    if (kind === 'char') { for (const k of R.CHAR) { delete x[k]; if (JSON.stringify(v[k]) !== JSON.stringify(p[k])) x[k] = v[k]; } } else Object.assign(x, v);
    s.text((o, a, b) => { s.doc.design.styles[kind] = s.doc.design.styles[kind].map((q) => (q.id === id ? x : q)); if (kind === 'para') R.setParaStyle(o, id, a, b); });
  }
  /** Without a selection: the values of a named style. */
  styleProps() {
    const { s } = this; const { kind, id } = this.named; const d = s.doc; const x = () => d.design.styles[kind].find((q) => q.id === id);
    if (!x()) { this.named = null; return this.pageProps(); }
    const back = () => { this.named = null; this.drawProps(); };
    const set = (v, key) => d.edit(() => { const l = d.design.styles[kind]; d.design.styles[kind] = l.map((q) => (q.id === id ? { ...q, ...v } : q)); }, key);
    const remove = async () => {
      if (await messageBox('Delete style', `Delete the style "${x().name}"? Text that uses it loses this format.`, ['Delete', 'Cancel'], { primary: 1 }) !== 0) return;
      d.edit((g) => {
        g.styles[kind] = g.styles[kind].filter((q) => q.id !== id);
        for (const o of g.pages.flatMap((p) => p.objects)) for (const v of (kind === 'para' ? o.paras : o.spans) || []) { const k = kind === 'para' ? 'ps' : 'cs'; if (v[k] === id) delete v[k]; }
      });
      back();
    };
    return [h('div', { class: 'st-head' }, h('button', { class: 'ib', type: 'button', title: 'Back', onclick: back }, icon('chevL')), h('span', { class: 'grow' }, kind === 'para' ? 'Paragraph style' : 'Character style'), ibtn('trash', 'Delete style', remove)),
      this.section(null, h('p', { class: 'st-hint' }, 'Changes reach all text of this design that uses the style.'), this.row(this.field('Name', 'stylename', () => x()?.name || '', (t) => { if (t.trim()) set({ name: t.trim().slice(0, 60) }); }))),
      ...this.format({ get: (k) => x()?.[k] ?? null, set, flip: (k) => set({ [k]: !x()[k] }), para: kind === 'para' })];
  }

  /** Fields for the format of text. get, set, flip: where it comes from and goes to (text or a named style). */
  format({ get, set, flip, para = true }) {
    const font = h('div', { class: 'st-font', data: { sp: 'font' } }); let shown;
    this.syncs.push(() => { const f = get('family') || ''; if (f !== shown && !font.contains(document.activeElement)) { shown = f; font.replaceChildren(fontPicker(f, (n) => { shown = n; set({ family: n }); })); } });
    const missing = h('p', { class: 'st-hint' });
    this.syncs.push(() => { const f = get('family'); missing.hidden = !f || !!resolveFamily(f); missing.textContent = missing.hidden ? '' : `"${f}" is not installed here. Shown in ${usableFamily(f)}.`; });
    const num = (label, k, o) => this.number(label, k, () => get(k), (v) => set({ [k]: v }), o); const pt = (label, k, title, lo = 0) => this.number(label, k, () => get(k), (v) => set({ [k]: v }), { unit: ' pt', lo, hi: 1000, title });
    const seg = (list) => this.buttons(list); const list = (k) => [() => set({ list: get('list') === k ? '' : k }), () => get('list') === k];
    const out = [this.section('Text', font, missing,
      this.row(num('Size', 'size', { unit: ' pt', lo: 1, hi: 2000 }), para ? num('Line', 'line', { unit: ' %', lo: 50, hi: 500, title: 'Line spacing' }) : null),
      this.row(seg([['B', 'Bold (Ctrl+B)', () => flip('bold'), () => get('bold')], ['I', 'Italic (Ctrl+I)', () => flip('italic'), () => get('italic')], ['U', 'Underline (Ctrl+U)', () => flip('underline'), () => get('underline')]]),
        para ? seg([['left', 'textL', 'Left'], ['center', 'textC', 'Centered'], ['right', 'textR', 'Right'], ['justify', 'textJ', 'Justified']].map(([k, ic, t]) => [ic, t, () => set({ align: k }), () => get('align') === k])) : null),
      this.row(num('Spacing', 'spacing', { unit: ' pt', lo: -20, hi: 200, title: 'Letter spacing' }))),
    this.section('Text color', this.colors('text', () => get('color'), (c, k) => set({ color: c }, k)))];
    if (para) out.push(this.section('Paragraph',
      this.row(seg([['bullets', 'List with bullets', ...list('bullet')], ['minus', 'List with dashes', ...list('dash')], ['numbers', 'Numbered list', ...list('number')]]), this.select('hyphens', 'Divide', LANGUAGES, () => get('hyphens') ?? '?', (v) => set({ hyphens: v }))),
      this.row(pt('Before', 'before', 'Space before the paragraph'), pt('After', 'after', 'Space after the paragraph')),
      this.row(pt('Indent', 'indent', 'Distance from the left edge'), pt('First line', 'first', 'Extra indent of the first line', -1000)),
      this.row(this.select('keep', 'Keep', [['', 'Can be split between columns'], ['1', 'Together with the next one']], () => { const v = get('keep'); return v === null ? '?' : v ? '1' : ''; }, (v) => set({ keep: !!v })))));
    const fx = (k, start) => ({ color: () => get(k)?.color ?? null, pick: (c, key) => set({ [k]: c ? { ...start, ...get(k), color: c } : null }, key), part: (label, p, o = {}) => this.number(label, `${k}-${p}`, () => { const v = get(k); return v ? v[p] * (o.times || 1) : null; }, (v) => set({ [k]: { ...start, ...get(k), [p]: v / (o.times || 1) } }), { unit: ' pt', lo: -500, hi: 500, ...o }) });
    const o = fx('outline', { w: 1, color: '#ffffff' }); const sh = fx('shadow', { dx: 1.5, dy: 1.5, color: '#181210', opacity: 0.4 });
    const box = h('details', { class: 'st-more', open: this.more || null }, h('summary', {}, 'Shadow and outline'),
      h('h4', {}, 'Shadow'), this.colors('shadow', sh.color, sh.pick, 'No shadow'), this.row(sh.part('Right', 'dx'), sh.part('Down', 'dy')), this.row(sh.part('Opacity', 'opacity', { unit: ' %', times: 100, lo: 0, hi: 100 })),
      h('h4', {}, 'Outline'), this.colors('outline', o.color, o.pick, 'No outline'), this.row(o.part('Width', 'w', { lo: 0, hi: 100 })));
    box.addEventListener('toggle', () => { this.more = box.open; });
    out.push(h('section', { class: 'st-sec' }, box));
    return out;
  }
}

/** Lets an entry of a list be dragged to another place: drop(id of the dragged entry). */
function sortable(el, kind, id, drop) {
  const type = `application/x-dp-${kind}`;
  el.addEventListener('dragstart', (e) => { e.dataTransfer.setData(type, id); e.dataTransfer.effectAllowed = 'move'; });
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes(type)) { e.preventDefault(); el.classList.add('drop'); } });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', (e) => { el.classList.remove('drop'); const from = e.dataTransfer.getData(type); if (from) { e.preventDefault(); drop(from); } });
}
