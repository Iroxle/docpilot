// DocPilot Studio: the design as plain data, and everything that can be calculated without an interface.
// All lengths are points (1/72 inch), measured from the top left corner of the trimmed page. Objects lie in
// page.objects from back to front; x, y, w, h describe the box before it is turned by rot degrees (clockwise) around
// its center.
import { TEXT_STYLE, LISTS, MAX_LEVEL, startStyles, flows, scaleText } from './rich.js';
import { BILL_W, BILL_H, newBill, LANGS } from './qrbill.js';

export { TEXT_STYLE };

export const MM = 72 / 25.4;
/** Units of Preferences > Units: points per unit and digits shown. */
export const UNITS = { mm: [MM, 1], cm: [MM * 10, 2], in: [72, 2], pt: [1, 1] };

/** Page formats: [key, name, width, height, size as text] in points, portrait unless the format is always wide. */
export const FORMATS = [
  ['a4', 'A4', 210 * MM, 297 * MM, '210 × 297 mm'], ['a5', 'A5', 148 * MM, 210 * MM, '148 × 210 mm'], ['a3', 'A3', 297 * MM, 420 * MM, '297 × 420 mm'],
  ['a6', 'A6', 105 * MM, 148 * MM, '105 × 148 mm'], ['letter', 'Letter', 612, 792, '8.5 × 11 in'], ['card', 'Business card', 85 * MM, 55 * MM, '85 × 55 mm'],
  ['dl', 'DL card', 210 * MM, 105 * MM, '210 × 105 mm'], ['label', 'Label', 99.1 * MM, 67.7 * MM, '99.1 × 67.7 mm'], ['square', 'Square', 148 * MM, 148 * MM, '148 × 148 mm'],
];
export const MIN_PAGE = 10 * MM; export const MAX_PAGE = 2000 * MM;

let seq = 0;
export const uid = (p = 'o') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const clone = (o) => JSON.parse(JSON.stringify(o));
const round = (v) => Math.round(v * 1000) / 1000;

/** Colors offered at first; every design keeps its own list. */
export const COLORS = ['#181210', '#ffffff', '#0e7c86', '#1f3d36', '#e9724c', '#f6b756', '#8fb996', '#5c6ac4'];

export function newDesign({ width, height, bleed = 3 * MM, pages = 1 }) {
  return { v: 1, width: round(width), height: round(height), bleed: round(bleed), margin: round(Math.min(10 * MM, Math.min(width, height) / 8)), guides: [], colors: [...COLORS], styles: startStyles(), pages: Array.from({ length: pages }, newPage) };
}
export const newPage = () => ({ id: uid('p'), objects: [] });

/** A new object. type: text, shape (shape: rect, ellipse, triangle, star), line or image (src: key of the image). */
export function newObject(type, props = {}) {
  const base = { id: uid(), type, x: 0, y: 0, w: 100, h: 60, rot: 0, opacity: 1 };
  const own = {
    text: { text: '', style: { ...TEXT_STYLE }, valign: 'top', auto: true, cols: 1, gap: 12 },
    shape: { shape: 'rect', fill: '#0e7c86', stroke: null, strokeW: 1, dash: 'solid', radius: 0 },
    line: { stroke: '#181210', strokeW: 1.5, dash: 'solid', h: 0 },
    image: { src: null, crop: { x: 0, y: 0, w: 1, h: 1 } },
    qrbill: { w: BILL_W, h: BILL_H, bill: newBill() },
  }[type];
  return { ...base, ...own, ...clone(props), ...(type === 'text' ? { style: { ...TEXT_STYLE, ...(props.style || {}) } } : {}) };
}

const SHAPES = { rect: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', star: 'Star' };
/** Name in the layers list: the given name, the beginning of the text or the kind of object. */
export const objectName = (o) => o.name || (o.type === 'qrbill' ? 'QR-bill' : o.type === 'text' ? o.text.trim().split(/\s+/).slice(0, 6).join(' ').slice(0, 40) || 'Text' : o.type === 'shape' ? SHAPES[o.shape] : o.type === 'line' ? 'Line' : 'Image');

/** Checks data read from a file: unknown or broken values never reach the interface or the PDF. Returns null if unusable. */
export function readableDesign(d) {
  const n = (v, def, lo = -1e5, hi = 1e5) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  const color = (c, def) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : c === null ? null : def);
  const str = (s, def = '') => (typeof s === 'string' ? s : def);
  if (!d || typeof d !== 'object' || d.v !== 1 || !Array.isArray(d.pages) || !d.pages.length) return null;
  const width = n(d.width, 0); const height = n(d.height, 0);
  if (width < 1 || height < 1 || width > MAX_PAGE * 1.01 || height > MAX_PAGE * 1.01) return null;
  const ids = new Set();
  // The format of text: only known values; part: values that are missing stay missing.
  const style = (s, part = false) => {
    const t = TEXT_STYLE; const r = {}; const one = (v, list, def) => (list.includes(v) ? v : def); const fx = (v, f) => (v && typeof v === 'object' ? f(v) : null);
    const read = {
      family: (v) => str(v, t.family).slice(0, 120) || t.family, size: (v) => n(v, t.size, 1, 2000), bold: (v) => !!v, italic: (v) => !!v, underline: (v) => !!v, color: (v) => color(v, t.color) || t.color, spacing: (v) => n(v, 0, -50, 200),
      outline: (v) => fx(v, (o) => ({ w: n(o.w, 1, 0, 100), color: color(o.color, '#ffffff') || '#ffffff' })), shadow: (v) => fx(v, (o) => ({ dx: n(o.dx, 2, -500, 500), dy: n(o.dy, 2, -500, 500), color: color(o.color, '#000000') || '#000000', opacity: n(o.opacity, 1, 0, 1) })),
      align: (v) => one(v, ['left', 'center', 'right', 'justify'], 'left'), line: (v) => n(v, t.line, 50, 500), before: (v) => n(v, 0, 0, 1000), after: (v) => n(v, 0, 0, 1000), indent: (v) => n(v, 0, 0, 2000), first: (v) => n(v, 0, -2000, 2000),
      list: (v) => one(v, LISTS, ''), level: (v) => Math.round(n(v, 0, 0, MAX_LEVEL - 1)), hyphens: (v) => one(v, ['', 'de', 'en-gb', 'en-us'], ''), keep: (v) => !!v,
    };
    for (const k of Object.keys(read)) if (!part || (s && s[k] !== undefined)) r[k] = read[k](s?.[k]);
    return r;
  };
  const named = (list, part) => { const seen = new Set(); return (Array.isArray(list) ? list : []).filter((s) => s && str(s.id) && !seen.has(s.id) && seen.add(s.id)).slice(0, 200).map((s) => ({ id: s.id, name: str(s.name).slice(0, 60) || 'Style', ...style(s, part) })); };
  const styles = d.styles ? { para: named(d.styles.para), char: named(d.styles.char, true) } : startStyles();
  const has = (list, id) => list.some((s) => s.id === id);
  const textObject = (b, o) => {
    const text = str(o.text).replace(/\r\n?/g, '\n');
    const r = { ...b, text, valign: ['top', 'middle', 'bottom'].includes(o.valign) ? o.valign : 'top', auto: o.auto !== false, cols: Math.round(n(o.cols, 1, 1, 12)), gap: n(o.gap, 12, 0, 1000), style: style(o.style) };
    if (str(o.next)) r.next = o.next;
    if (Array.isArray(o.paras)) r.paras = o.paras.slice(0, text.split('\n').length).map((p) => ({ ...(has(styles.para, p?.ps) ? { ps: p.ps } : null), ...style(p, true) }));
    if (Array.isArray(o.spans)) {
      let at = 0;
      r.spans = o.spans.map((s) => ({ a: Math.round(n(s?.a, 0, 0)), b: Math.round(Math.min(text.length, n(s?.b, 0, 0))), ...(has(styles.char, s?.cs) ? { cs: s.cs } : null), ...style(s, true) })).filter((s) => { const ok = s.a >= at && s.b > s.a; if (ok) at = s.b; return ok; });
    }
    return r;
  };
  const object = (o) => {
    if (!o || !['text', 'shape', 'line', 'image', 'qrbill'].includes(o.type)) return null;
    let id = str(o.id); if (!id || ids.has(id)) id = uid(); ids.add(id);
    const b = { id, type: o.type, x: n(o.x, 0), y: n(o.y, 0), w: n(o.w, 10, 0.01), h: n(o.h, 10, 0), rot: n(o.rot, 0) % 360, opacity: n(o.opacity, 1, 0, 1) };
    if (o.name) b.name = str(o.name).slice(0, 80);
    if (o.group) b.group = str(o.group);
    if (o.locked === true) b.locked = true;
    if (o.hidden === true) b.hidden = true;
    const line = { stroke: color(o.stroke, null), strokeW: n(o.strokeW, 1, 0, 500), dash: ['solid', 'dash', 'dot'].includes(o.dash) ? o.dash : 'solid' };
    if (o.type === 'text') return textObject(b, o);
    if (o.type === 'shape') return { ...b, shape: SHAPES[o.shape] ? o.shape : 'rect', fill: color(o.fill, null), ...line, radius: n(o.radius, 0, 0) };
    if (o.type === 'line') return { ...b, h: 0, ...line, stroke: line.stroke || '#181210' };
    if (o.type === 'qrbill') {
      const q = o.bill || {}; const s = (v, max) => str(v).slice(0, max);
      const address = (a) => ({ name: s(a?.name, 70), street: s(a?.street, 70), number: s(a?.number, 16), zip: s(a?.zip, 16), town: s(a?.town, 35), country: /^[A-Z]{2}$/.test(a?.country) ? a.country : 'CH' });
      return { ...b, rot: 0, bill: newBill({ lang: LANGS.some(([k]) => k === q.lang) ? q.lang : 'de', account: s(q.account, 40), creditor: address(q.creditor), currency: q.currency === 'EUR' ? 'EUR' : 'CHF', amount: s(q.amount, 20), debtor: address(q.debtor), reference: s(q.reference, 40), message: s(q.message, 140), billing: s(q.billing, 140), cut: q.cut !== false }) };
    }
    const c = o.crop || {}; const cw = n(c.w, 1, 0.001, 1); const ch = n(c.h, 1, 0.001, 1);
    return { ...b, src: str(o.src), crop: { x: n(c.x, 0, 0, 1 - cw), y: n(c.y, 0, 0, 1 - ch), w: cw, h: ch } };
  };
  const out = {
    v: 1, width, height, bleed: n(d.bleed, 0, 0, 200), margin: n(d.margin, 0, 0, Math.min(width, height) / 2),
    guides: (Array.isArray(d.guides) ? d.guides : []).filter((g) => g && (g.a === 'x' || g.a === 'y') && Number.isFinite(g.p)).map((g) => ({ a: g.a, p: g.p })),
    colors: (Array.isArray(d.colors) ? d.colors : COLORS).map((c) => color(c, null)).filter(Boolean).slice(0, 40), styles,
    ...(typeof d.palette === 'string' && /^[a-z]{1,20}$/.test(d.palette) ? { palette: d.palette } : null),
    pages: d.pages.map((p) => ({ id: str(p?.id) || uid('p'), objects: (Array.isArray(p?.objects) ? p.objects : []).map(object).filter(Boolean) })),
  };
  // Connections between text frames: only to empty frames that no other one leads to, and never in a circle.
  const texts = new Map(out.pages.flatMap((p) => p.objects).filter((o) => o.type === 'text').map((o) => [o.id, o])); const taken = new Set();
  for (const o of texts.values()) if (o.next) { const t = texts.get(o.next); if (!t || t.text || taken.has(o.next)) delete o.next; else taken.add(o.next); }
  for (const o of texts.values()) { let t = texts.get(o.next); for (let i = 0; t && i < texts.size && t !== o; i++) t = texts.get(t.next); if (t === o) delete o.next; }
  for (const c of flows(out).values()) if (c.length > 1) for (const o of c) o.auto = false;
  placeBills(out);
  return out;
}

// --- Geometry ---------------------------------------------------------------------------------
/** (x, y) turned clockwise by deg on a page whose y axis points down. */
/** A QR-bill always lies at the bottom of its page, 210 x 105 mm, and only one per page. */
export function placeBills(design) {
  for (const p of design.pages) {
    let seen = false;
    p.objects = p.objects.filter((o) => { if (o.type !== 'qrbill') return true; if (seen) return false; seen = true; return true; });
    for (const o of p.objects) if (o.type === 'qrbill') Object.assign(o, { x: 0, y: design.height - BILL_H, w: BILL_W, h: BILL_H, rot: 0 });
  }
}
export function turn(x, y, deg) { const a = (deg * Math.PI) / 180; const c = Math.cos(a); const s = Math.sin(a); return [x * c - y * s, x * s + y * c]; }
export const center = (o) => [o.x + o.w / 2, o.y + o.h / 2];
/** The smallest upright box around a turned object: {x, y, w, h}. */
export function bounds(o) {
  const [cx, cy] = center(o);
  const a = (o.rot * Math.PI) / 180; const c = Math.abs(Math.cos(a)); const s = Math.abs(Math.sin(a));
  const w = o.w * c + o.h * s; const h = o.w * s + o.h * c;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}
export function boundsOf(list) {
  if (!list.length) return null;
  const b = list.map(bounds);
  const x = Math.min(...b.map((r) => r.x)); const y = Math.min(...b.map((r) => r.y));
  return { x, y, w: Math.max(...b.map((r) => r.x + r.w)) - x, h: Math.max(...b.map((r) => r.y + r.h)) - y };
}

/**
 * The box after a handle was dragged by (dx, dy) on the page. hx, hy: -1, 0 or 1, the handle's side. The opposite side
 * stays where it is, also when the object is turned. keep: keep the proportions (corner handles).
 */
export function resizeBox(o, hx, hy, dx, dy, keep = false, min = 2) {
  const [lx, ly] = turn(dx, dy, -o.rot);
  let w = o.w + hx * lx; let h = o.h + hy * ly;
  if (keep && hx && hy && o.w > 0 && o.h > 0) { const f = Math.max(w / o.w, h / o.h, min / Math.min(o.w, o.h)); w = o.w * f; h = o.h * f; }
  if (hx) w = Math.max(min, w);
  if (hy) h = Math.max(min, h);
  const [sx, sy] = turn((hx * (w - o.w)) / 2, (hy * (h - o.h)) / 2, o.rot);
  const [cx, cy] = center(o);
  return { x: cx + sx - w / 2, y: cy + sy - h / 2, w, h };
}

/** A picture resized at a side handle is cropped instead of distorted: box and visible part after the change. */
export function cropResize(o, hx, hy, box) {
  const c = { ...o.crop }; const r = { ...box };
  const axis = (dim, pos, side) => {
    const full = o[dim] / o.crop[dim]; // size of the whole picture on the page
    const room = side > 0 ? 1 - o.crop[pos] : o.crop[pos] + o.crop[dim];
    const v = Math.min(room, box[dim] / full);
    if (side < 0) c[pos] = o.crop[pos] + o.crop[dim] - v;
    c[dim] = v; r[dim] = v * full;
  };
  if (hx) axis('w', 'x', hx);
  if (hy) axis('h', 'y', hy);
  const [sx, sy] = turn((hx * (r.w - o.w)) / 2, (hy * (r.h - o.h)) / 2, o.rot); const [cx, cy] = center(o);
  return { x: cx + sx - r.w / 2, y: cy + sy - r.h / 2, w: r.w, h: r.h, crop: c };
}

/** Several objects scaled together by f around the point (ox, oy); text, lines and corners grow along. */
export function scaleObject(o, f, ox, oy, styles) {
  const n = { ...o, x: ox + (o.x - ox) * f, y: oy + (o.y - oy) * f, w: o.w * f, h: o.h * f };
  if (o.strokeW !== undefined) n.strokeW = o.strokeW * f;
  if (o.radius) n.radius = o.radius * f;
  return o.type === 'text' ? { ...scaleText(n, f, styles), gap: o.gap * f } : n;
}
/** An object turned by deg around the point (ox, oy). */
export function turnObject(o, deg, ox, oy) {
  const [cx, cy] = center(o); const [x, y] = turn(cx - ox, cy - oy, deg);
  return { ...o, x: ox + x - o.w / 2, y: oy + y - o.h / 2, rot: (((o.rot + deg) % 360) + 360) % 360 };
}

// --- Arranging ----------------------------------------------------------------------------------
/** Units that move together: the objects of a group, or one object. */
export function units(objects) {
  const out = []; const by = new Map();
  for (const o of objects) { if (!o.group) out.push([o]); else if (by.has(o.group)) by.get(o.group).push(o); else { const l = [o]; by.set(o.group, l); out.push(l); } }
  return out;
}
/** Moves needed to align objects (groups as a whole): Map id -> [dx, dy]. how: left, center, right, top, middle, bottom. */
export function alignMoves(objects, how, area) {
  const u = units(objects); const a = area || boundsOf(objects); const out = new Map();
  for (const list of u) {
    const b = boundsOf(list);
    const dx = how === 'left' ? a.x - b.x : how === 'center' ? a.x + a.w / 2 - b.x - b.w / 2 : how === 'right' ? a.x + a.w - b.x - b.w : 0;
    const dy = how === 'top' ? a.y - b.y : how === 'middle' ? a.y + a.h / 2 - b.y - b.h / 2 : how === 'bottom' ? a.y + a.h - b.y - b.h : 0;
    for (const o of list) out.set(o.id, [dx, dy]);
  }
  return out;
}
/** Moves that make the gaps between the objects equal; the first and the last stay. axis: x or y. */
export function distributeMoves(objects, axis) {
  const d = axis === 'x' ? 'w' : 'h';
  const u = units(objects).map((list) => ({ list, b: boundsOf(list) })).sort((p, q) => p.b[axis] + p.b[d] / 2 - q.b[axis] - q.b[d] / 2);
  const out = new Map();
  if (u.length < 3) return out;
  const first = u[0].b; const last = u[u.length - 1].b;
  const gap = (last[axis] + last[d] - first[axis] - u.reduce((s, x) => s + x.b[d], 0)) / (u.length - 1);
  let at = first[axis];
  for (const x of u) { const m = at - x.b[axis]; for (const o of x.list) out.set(o.id, axis === 'x' ? [m, 0] : [0, m]); at += x.b[d] + gap; }
  return out;
}
/** The objects in a new order. how: front, forward, backward, back. */
export function restack(objects, ids, how) {
  const set = new Set(ids); const sel = objects.filter((o) => set.has(o.id)); const rest = objects.filter((o) => !set.has(o.id));
  if (!sel.length) return objects;
  if (how === 'front') return [...rest, ...sel];
  if (how === 'back') return [...sel, ...rest];
  const l = [...objects];
  if (how === 'forward') { for (let i = l.length - 2; i >= 0; i--) if (set.has(l[i].id) && !set.has(l[i + 1].id)) [l[i], l[i + 1]] = [l[i + 1], l[i]]; } else for (let i = 1; i < l.length; i++) if (set.has(l[i].id) && !set.has(l[i - 1].id)) [l[i], l[i - 1]] = [l[i - 1], l[i]];
  return l;
}

// --- Snapping -------------------------------------------------------------------------------------
/** Positions things snap to: page edges and center, margins, guides, edges and centers of the other objects, grid. */
export function snapTargets(design, others, { grid = 0 } = {}) {
  const { width: w, height: h, margin: m, bleed: b } = design;
  const x = [0, w / 2, w, -b, w + b]; const y = [0, h / 2, h, -b, h + b];
  if (m) { x.push(m, w - m); y.push(m, h - m); }
  for (const g of design.guides) (g.a === 'x' ? x : y).push(g.p);
  for (const o of others) { const r = bounds(o); x.push(r.x, r.x + r.w / 2, r.x + r.w); y.push(r.y, r.y + r.h / 2, r.y + r.h); }
  return { x, y, grid };
}
/** Snaps one of the values to the nearest target within tol: {d: shift, at: target} or null (at is null on the grid). */
export function snapValue(values, targets, tol, grid = 0) {
  let best = null;
  for (const v of values) for (const t of targets) { const d = t - v; if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d) - 1e-6)) best = { d, at: t }; }
  if (!best && grid) for (const v of values.slice(0, 1)) best = { d: Math.round(v / grid) * grid - v, at: null };
  return best;
}
/** The shift that makes a moved box snap, and the lines to show: {dx, dy, lines: [{a, p}]}. */
export function snapBox(b, t, tol) {
  const sx = snapValue([b.x, b.x + b.w / 2, b.x + b.w], t.x, tol, t.grid); const sy = snapValue([b.y, b.y + b.h / 2, b.y + b.h], t.y, tol, t.grid);
  return { dx: sx?.d || 0, dy: sy?.d || 0, lines: [sx && sx.at !== null && { a: 'x', p: sx.at }, sy && sy.at !== null && { a: 'y', p: sy.at }].filter(Boolean) };
}

/** A length typed by the user ("12", "12 mm", "1,5cm") in points; unit: the unit without one. NaN if unreadable. */
export function parseLength(s, unit = 'mm') {
  const m = /^\s*(-?\d*[.,]?\d+)\s*(mm|cm|in|"|pt)?\s*$/i.exec(String(s));
  if (!m) return NaN;
  const u = m[2] === '"' ? 'in' : (m[2] || unit).toLowerCase();
  return parseFloat(m[1].replace(',', '.')) * UNITS[u][0];
}
export const showLength = (pt, unit = 'mm') => { const [k, d] = UNITS[unit] || UNITS.mm; const v = (pt / k).toFixed(d).replace(/\.?0+$/, ''); return `${v === '-0' ? '0' : v} ${unit}`; };
/** Outline of a shape in its box as path commands [op, ...numbers] with y pointing down (M, L, C, Z). */
export function shapePath(o) {
  const { w, h } = o; const K = 0.5522847498;
  if (o.shape === 'ellipse') {
    const a = w / 2; const b = h / 2;
    return [['M', w, b], ['C', w, b + b * K, a + a * K, h, a, h], ['C', a - a * K, h, 0, b + b * K, 0, b], ['C', 0, b - b * K, a - a * K, 0, a, 0], ['C', a + a * K, 0, w, b - b * K, w, b], ['Z']];
  }
  if (o.shape === 'triangle') return [['M', w / 2, 0], ['L', w, h], ['L', 0, h], ['Z']];
  if (o.shape === 'star') {
    const p = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.382 : 1; const a = (-90 + i * 36) * (Math.PI / 180); return [Math.cos(a) * r, Math.sin(a) * r]; });
    // The star fills its box.
    const x0 = Math.min(...p.map((q) => q[0])); const x1 = Math.max(...p.map((q) => q[0])); const y0 = -1; const y1 = Math.max(...p.map((q) => q[1]));
    return [...p.map(([x, y], i) => [i ? 'L' : 'M', ((x - x0) / (x1 - x0)) * w, ((y - y0) / (y1 - y0)) * h]), ['Z']];
  }
  const r = Math.min(o.radius || 0, w / 2, h / 2);
  if (!r) return [['M', 0, 0], ['L', w, 0], ['L', w, h], ['L', 0, h], ['Z']];
  const c = r * (1 - K);
  return [['M', r, 0], ['L', w - r, 0], ['C', w - c, 0, w, c, w, r], ['L', w, h - r], ['C', w, h - c, w - c, h, w - r, h], ['L', r, h], ['C', c, h, 0, h - c, 0, h - r], ['L', 0, r], ['C', 0, c, c, 0, r, 0], ['Z']];
}
/** Dash pattern of a line style in points, for lines of width w. */
export const dashOf = (dash, w) => (dash === 'dash' ? [w * 4, w * 2.5] : dash === 'dot' ? [w * 0.01, w * 2.2] : []);
