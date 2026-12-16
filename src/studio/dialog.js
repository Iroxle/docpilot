// DocPilot Studio: dialog for a new design and for the page size of an open one.
import { h, icon } from '../util.js';
import { FORMATS, MM, MIN_PAGE, MAX_PAGE, parseLength, showLength } from './model.js';

/**
 * o: {unit, preset: key of a format, design: the design to change}. Returns {width, height, bleed, margin, pages} in
 * points, or null.
 */
export function designDialog({ unit, preset, design }) {
  return new Promise((res) => {
    const start = FORMATS.find(([k]) => k === (preset || 'a4')) || FORMATS[0];
    const v = design ? { w: design.width, h: design.height } : { w: start[2], h: start[3] };
    const len = (k, label, val) => h('label', {}, label, h('input', { type: 'text', value: showLength(val, unit), spellcheck: 'false', data: { field: k } }));
    const wIn = len('width', 'Width', v.w); const hIn = len('height', 'Height', v.h); const bleed = len('bleed', 'Bleed', design ? design.bleed : 3 * MM);
    const margin = design ? len('margin', 'Margins', design.margin) : null;
    const pages = design ? null : h('label', {}, 'Pages', h('input', { type: 'number', min: 1, max: 100, value: 1, data: { field: 'pages' } }));
    const of = (l) => l.querySelector('input'); const read = (l) => parseLength(of(l).value, unit);
    const tiles = h('div', { class: 'st-formats' }); const turn = h('div', { class: 'st-seg' }); const err = h('div', { class: 'err' });
    const show = (w, hh) => { of(wIn).value = showLength(w, unit); of(hIn).value = showLength(hh, unit); mark(); };
    const same = (a, b) => Math.abs(a - b) < 0.6;
    const mark = () => {
      const w = read(wIn); const hh = read(hIn);
      for (const b of tiles.children) { const f = FORMATS.find(([k]) => k === b.dataset.format); const on = f && ((same(f[2], w) && same(f[3], hh)) || (same(f[2], hh) && same(f[3], w))); b.classList.toggle('on', !!on); b.setAttribute('aria-pressed', String(!!on)); }
      [...turn.children].forEach((b, i) => b.classList.toggle('active', i ? w > hh : w < hh));
    };
    tiles.append(...FORMATS.map(([k, name, w, hh, size]) => {
      const f = Math.min(54 / hh, 74 / w);
      return h('button', { class: 'st-format', type: 'button', data: { format: k }, onclick: () => show(w, hh), ondblclick: () => submit() }, h('span', { class: 'p' }, h('i', { style: { width: `${w * f}px`, height: `${hh * f}px` } })), h('b', {}, name), h('small', {}, size));
    }), h('button', { class: 'st-format', type: 'button', data: { format: 'custom' }, onclick: () => { of(wIn).focus(); of(wIn).select(); } }, h('span', { class: 'p' }, icon('edit')), h('b', {}, 'Own size'), h('small', {}, 'Type it below')));
    turn.append(...[['Portrait', 0], ['Landscape', 1]].map(([t, land]) => h('button', { class: 'ib', type: 'button', onclick: () => { const w = read(wIn); const hh = read(hIn); if ((w > hh) !== !!land && w !== hh) show(hh, w); } }, t)));
    for (const l of [wIn, hIn]) of(l).addEventListener('input', mark);
    const close = (r) => { scrim.remove(); res(r); };
    const submit = (e) => {
      e?.preventDefault();
      const r = { width: read(wIn), height: read(hIn), bleed: read(bleed), margin: margin ? read(margin) : 0, pages: pages ? Math.round(Number(of(pages).value)) : 1 };
      const ok = (x, lo, hi) => Number.isFinite(x) && x >= lo - 0.01 && x <= hi + 0.01;
      const bad = !ok(r.width, MIN_PAGE, MAX_PAGE) || !ok(r.height, MIN_PAGE, MAX_PAGE) ? `Width and height must be between ${showLength(MIN_PAGE, unit)} and ${showLength(MAX_PAGE, unit)}.`
        : !ok(r.bleed, 0, 20 * MM) ? `The bleed must be between 0 and ${showLength(20 * MM, unit)}.` : !ok(r.margin, 0, 1e4) ? 'Please check the margins.' : !ok(r.pages, 1, 100) ? 'A new design can have 1 to 100 pages.' : null;
      if (bad) { err.textContent = bad; return; }
      close(r);
    };
    const form = h('form', { onsubmit: submit, style: { display: 'contents' } }, h('h3', {}, design ? 'Page size' : 'New design'),
      h('div', { class: 'b' }, tiles, h('div', { class: 'st-sizes' }, wIn, hIn, turn, bleed, margin, pages),
        h('p', { class: 'st-hint' }, 'Bleed: pictures and colors that reach the edge continue this far, so that no white line shows after cutting.'), err),
      h('div', { class: 'f' }, h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Cancel'), h('button', { class: 'btn primary', type: 'submit', 'data-ok': '1' }, design ? 'Apply' : 'Create')));
    const scrim = h('div', { class: 'scrim' }, h('div', { class: 'dlg st-new', role: 'dialog', 'aria-label': design ? 'Page size' : 'New design' }, form));
    scrim.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(null); });
    document.body.append(scrim); mark();
    setTimeout(() => scrim.querySelector('.btn.primary')?.focus(), 10);
  });
}
