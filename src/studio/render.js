// The objects of a design as SVG, for the working area and the small page pictures.
import { shapePath, dashOf } from './model.js';
import { shownLines, groups, outlines, underlines, effects } from './text.js';
import { billParts } from './qrbill.js';

/** Room around the page of the working area on which things can be put aside, in pixels. */
export const PAD = 260;
const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
  e.append(...kids.filter(Boolean));
  return e;
}
const made = new WeakMap();
const pathText = (p) => p.map(([op, ...v]) => op + v.join(' ')).join('');
/**
 * The letters of a set text in one frame, as [tag, attributes] from back to front. They are kept: moving or turning a
 * frame does not build them again.
 */
function textArt(lay, f) {
  let by = made.get(lay); if (!by) made.set(lay, by = new Map());
  if (by.has(f)) return by.get(f);
  const lines = shownLines(lay, f); const out = [];
  for (const { kind, r, path } of effects(lines)) {
    const d = pathText(path); const round = { 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }; const w = r.outline ? r.outline.w * 2 : r.font.bold ? r.size * 0.03 : 0;
    if (kind === 'outline') out.push(['path', { d, fill: r.outline.color, stroke: r.outline.color, 'stroke-width': w, ...round }]);
    else out.push(['path', { d, transform: `translate(${r.shadow.dx} ${r.shadow.dy})`, fill: r.shadow.color, opacity: r.shadow.opacity < 1 ? r.shadow.opacity : null, ...(w ? { stroke: r.shadow.color, 'stroke-width': w, ...round } : {}) }]);
  }
  const by2 = new Map();
  for (const l of lines) {
    for (const g of groups(l)) { if (!by2.has(g.r)) by2.set(g.r, []); by2.get(g.r).push([l, g.pieces]); }
    for (const u of underlines(l)) out.push(['rect', { x: u.x, y: l.baseline + u.r.size * 0.085, width: u.w, height: u.r.size * 0.055, fill: u.r.color }]);
  }
  for (const [r, list] of by2) { const d = pathText(outlines(list)); if (d) out.push(['path', { d, fill: r.color, ...(r.font.bold ? { stroke: r.color, 'stroke-width': r.size * 0.03 } : {}) }]); }
  by.set(f, out);
  return out;
}

const bills = new Map();
/** The parts of a QR-bill (see qrbill.js), relative to its top left corner; the last ones are kept. */
export function partsOf(o) {
  const k = JSON.stringify(o.bill); let r = bills.get(k);
  if (!r) { if (bills.size > 20) bills.clear(); r = billParts(o.bill, 0, 0, o.id); bills.set(k, r); }
  return r;
}
/** The dark modules of a QR code as one path, in a square of the object's size. */
export function qrPath(o) {
  const n = o.cells.length; const c = o.w / n; let d = '';
  o.cells.forEach((row, r) => { for (let i = 0; i < n; i++) { if (!row[i]) continue; let j = i; while (j + 1 < n && row[j + 1]) j++; d += `M${i * c} ${r * c}h${(j - i + 1) * c}v${c}h${-(j - i + 1) * c}z`; i = j; } });
  return d;
}

/** One object as an SVG group. o.hit: also an invisible area to click on (thin lines, gaps between letters). */
export function renderObject(doc, o, fonts, ready, { hit = false } = {}) {
  const g = svg('g', { 'data-id': o.id, transform: `translate(${o.x} ${o.y}) rotate(${o.rot} ${o.w / 2} ${o.h / 2})`, opacity: o.opacity < 1 ? o.opacity : null, display: o.hidden ? 'none' : null });
  const line = o.stroke && o.strokeW > 0 ? { stroke: o.stroke, 'stroke-width': o.strokeW, 'stroke-dasharray': dashOf(o.dash, o.strokeW).join(' ') || null, 'stroke-linecap': o.dash === 'dot' ? 'round' : 'butt', 'stroke-miterlimit': 10 } : {};
  if (o.type === 'qrbill') {
    const { parts, errors } = partsOf(o);
    g.append(svg('rect', { width: o.w, height: o.h, fill: hit ? 'transparent' : 'none' }));
    for (const p of parts) { const k = renderObject(doc, p, fonts, ready); k.removeAttribute('data-id'); g.append(k); }
    // Only on the screen: the place of the code while the data is not complete.
    if (errors.length && hit) g.append(svg('rect', { class: 'st-qr-missing', x: o.w * (67 / 210), y: o.h * (17 / 105), width: o.w * (46 / 210), height: o.h * (46 / 105), fill: '#f3e1e1', stroke: '#c4453c', 'stroke-width': 0.75, 'stroke-dasharray': '3 2' }));
  } else if (o.type === 'qr') {
    g.append(svg('path', { d: qrPath(o), fill: '#000000', 'shape-rendering': 'crispEdges' }));
  } else if (o.type === 'line') {
    if (hit) g.append(svg('path', { d: `M0 0H${o.w}`, stroke: 'transparent', 'stroke-width': Math.max(8, o.strokeW), fill: 'none', 'pointer-events': 'stroke' }));
    g.append(svg('path', { d: `M0 0H${o.w}`, fill: 'none', ...line }));
  } else if (o.type === 'shape') {
    const d = shapePath(o).map(([op, ...p]) => op + p.map((v) => Math.round(v * 1000) / 1000).join(' ')).join('');
    if (hit && !o.fill) g.append(svg('path', { d, stroke: 'transparent', 'stroke-width': Math.max(8, o.strokeW), fill: 'none', 'pointer-events': 'stroke' }));
    g.append(svg('path', { d, fill: o.fill || 'none', ...line }));
  } else if (o.type === 'image') {
    const url = doc.imageUrl(o.src);
    const w = o.w / o.crop.w; const h = o.h / o.crop.h;
    if (url) g.append(svg('svg', { width: o.w, height: o.h, overflow: 'hidden' }, svg('image', { href: url, x: -o.crop.x * w, y: -o.crop.y * h, width: w, height: h, preserveAspectRatio: 'none' })));
    else g.append(svg('path', { d: `M0 0H${o.w}V${o.h}H0ZM0 0L${o.w} ${o.h}M${o.w} 0L0 ${o.h}`, fill: '#eceef1', stroke: '#918f90', 'stroke-width': 0.5 }));
  } else {
    if (hit) g.append(svg('rect', { width: o.w, height: Math.max(o.h, 1), fill: 'transparent' }));
    const t = doc.setting(o, fonts, ready);
    if (t) {
      g.append(...textArt(t.lay, t.f).map(([tag, at]) => svg(tag, at)));
      g.overset = t.lay.over && t.f === t.frames.length - 1; g.empty = !t.lay.lines.some((l) => l.f === t.f && !l.hidden && l.pieces.length);
    }
  }
  return g;
}

/** A small picture of a page. */
export function pagePicture(doc, i, fonts, ready, height) {
  const d = doc.design;
  const s = svg('svg', { viewBox: `0 0 ${d.width} ${d.height}`, width: (height * d.width) / d.height, height, 'aria-hidden': 'true' });
  for (const o of d.pages[i].objects) if (!o.hidden) { const g = renderObject(doc, o, fonts, ready); g.removeAttribute('data-id'); s.append(g); }
  return s;
}
