// DocPilot Studio: text with formats as plain data. A text object has
//   text    the characters; "\n" ends a paragraph, "\u2028" a line, "\f" a column
//   style   the format of the whole text (see TEXT_STYLE)
//   paras   for each paragraph what differs: {ps: id of a paragraph style, ...values}
//   spans   for parts of the text what differs: [{a, b, cs: id of a character style, ...values}], sorted, not overlapping
// paras and spans are left out when nothing differs. The named styles lie in design.styles: {para: [], char: []}.
// Text that flows on into other frames belongs to the first frame; each frame names the next one (next: its id).

/** The format of text. Paragraph values: see PARA. Lengths in points, line in percent of the size. */
export const TEXT_STYLE = {
  family: 'Open Sans', size: 14, bold: false, italic: false, underline: false, color: '#181210', spacing: 0, outline: null, shadow: null,
  align: 'left', line: 120, before: 0, after: 0, indent: 0, first: 0, list: '', level: 0, hyphens: '', keep: false,
};
export const CHAR = ['family', 'size', 'bold', 'italic', 'underline', 'color', 'spacing', 'outline', 'shadow'];
export const PARA = ['align', 'line', 'before', 'after', 'indent', 'first', 'list', 'level', 'hyphens', 'keep'];
export const LISTS = ['', 'bullet', 'dash', 'number'];
export const MAX_LEVEL = 4;

/** Styles every new design starts with. */
export const startStyles = () => ({
  para: [
    { id: 'title', name: 'Title', ...TEXT_STYLE, family: 'Montserrat', size: 36, bold: true, line: 110, after: 8, keep: true },
    { id: 'heading', name: 'Heading', ...TEXT_STYLE, family: 'Montserrat', size: 18, bold: true, color: '#0e7c86', line: 120, before: 10, after: 4, keep: true },
    { id: 'body', name: 'Body', ...TEXT_STYLE, size: 11, line: 140, after: 5 },
    { id: 'small', name: 'Small print', ...TEXT_STYLE, size: 8, line: 130 },
  ],
  char: [{ id: 'strong', name: 'Strong', bold: true }, { id: 'accent', name: 'Accent', bold: true, color: '#0e7c86' }],
});

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const keysOf = (p) => Object.keys(p);
const without = (v, keys) => Object.fromEntries(Object.entries(v).filter(([k]) => !keys.includes(k)));
/** The values of a span without its place. */
const vals = (s) => without(s, ['a', 'b']);
const bare = ({ id, name, ...v }) => v; // the values of a named style

/** Start of every paragraph, and the end of the text. */
export function paraStarts(text) { const out = [0]; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) out.push(i + 1); return out; }
export function paraAt(text, pos) { let k = 0; for (let i = text.indexOf('\n'); i >= 0 && i < pos; i = text.indexOf('\n', i + 1)) k++; return k; }
export const paraEnd = (text, pos) => { const i = text.indexOf('\n', pos); return i < 0 ? text.length : i; };

/** First and last paragraph of a selection; a selected line break at its end does not reach into the next one. */
const touched = (o, a, b) => [paraAt(o.text, a), b >= o.text.length ? paraStarts(o.text).length - 1 : paraAt(o.text, b > a ? b - 1 : a)];

/** The word around a position. */
export function wordAt(text, p) {
  let a = p; let b = p; const w = /[\p{L}\p{N}_'’-]/u;
  while (a > 0 && w.test(text[a - 1])) a--;
  while (b < text.length && w.test(text[b])) b++;
  return [a, b];
}
const named = (list, id) => (id ? list?.find((s) => s.id === id) : null);
/** The complete format of paragraph k. */
export function paraStyle(o, k, styles) {
  const p = o.paras?.[k]; const s = named(styles?.para, p?.ps);
  return { ...TEXT_STYLE, ...(s ? bare(s) : o.style), ...p };
}
const spanStyle = (base, sp, styles) => { const c = named(styles?.char, sp.cs); return { ...base, ...(c ? bare(c) : null), ...vals(sp) }; };
const spanAt = (o, i) => (o.spans || []).find((s) => s.a <= i && i < s.b);

/** The text in pieces of one format: for each paragraph {k, start, end, style, runs: [{a, b, style}]}; runs cover it. */
export function paragraphs(o, styles) {
  const starts = paraStarts(o.text); const spans = o.spans || []; let n = 0;
  return starts.map((start, k) => {
    const end = k + 1 < starts.length ? starts[k + 1] - 1 : o.text.length; const style = paraStyle(o, k, styles); const runs = []; let at = start;
    while (n < spans.length && spans[n].b <= start) n++;
    for (let i = n; i < spans.length && spans[i].a < end; i++) {
      const a = Math.max(at, spans[i].a); const b = Math.min(end, spans[i].b);
      if (b <= a) continue;
      if (a > at) runs.push({ a: at, b: a, style });
      runs.push({ a, b, style: spanStyle(style, spans[i], styles) }); at = b;
    }
    if (at < end || !runs.length) runs.push({ a: at, b: end, style });
    return { k, start, end, style, runs };
  });
}

/** Leaves out what says nothing; joins neighbors of the same format. */
function tidy(o) {
  if (o.paras) {
    o.paras = o.paras.slice(0, paraStarts(o.text).length).map((p) => p || {});
    while (o.paras.length && !keysOf(o.paras[o.paras.length - 1]).length) o.paras.pop();
    if (!o.paras.length) delete o.paras;
  }
  if (o.spans) {
    const out = [];
    for (const s of o.spans) {
      const v = vals(s); const last = out[out.length - 1];
      if (s.b <= s.a || !keysOf(v).length) continue;
      if (last && last.b === s.a) { const w = vals(last); const k = keysOf(v); if (k.length === keysOf(w).length && k.every((q) => same(v[q], w[q]))) { last.b = s.b; continue; } }
      out.push({ ...s });
    }
    if (out.length) o.spans = out; else delete o.spans;
  }
  return o;
}
/** Drops values of words that say the same as their paragraph, so that the words follow when the paragraph changes. */
export function settle(o, styles) {
  for (const s of o.spans || []) {
    if (s.cs) continue;
    const k0 = paraAt(o.text, s.a); const k1 = paraAt(o.text, s.b - 1); const list = []; for (let k = k0; k <= k1; k++) list.push(paraStyle(o, k, styles));
    for (const k of keysOf(vals(s))) if (list.every((p) => same(p[k], s[k]))) delete s[k];
  }
  return tidy(o);
}
/** The spans with the part from a to b changed by fn (values -> values); parts without a span get {}. */
function mapSpans(o, a, b, fn) {
  const out = []; let at = a;
  const put = (x, y, v) => { if (y > x) out.push({ a: x, b: y, ...v }); };
  for (const s of o.spans || []) {
    const { a: x, b: y, ...v } = s;
    if (y <= a) { out.push(s); continue; }
    if (x >= b) { put(at, b, fn({})); at = b; out.push(s); continue; }
    put(x, a, v); put(at, Math.max(at, x), fn({})); put(Math.max(x, a), Math.min(y, b), fn(v)); at = Math.min(y, b); put(b, y, v);
  }
  put(at, b, fn({}));
  o.spans = out;
}

/**
 * Gives the text from a to b new values (props); without a and b, or when all of it is meant, the whole text. Character
 * values reach exactly that far, paragraph values all paragraphs touched. whole: character values too.
 */
export function format(o, props, a = 0, b = o.text.length, whole = false) {
  const starts = paraStarts(o.text); const n = starts.length; const [k0, k1] = touched(o, a, b);
  const pick = (list) => Object.fromEntries(Object.entries(props).filter(([k]) => list.includes(k)));
  const paras = () => { o.paras ||= []; while (o.paras.length < n) o.paras.push({}); return o.paras; };
  const inParas = (v) => {
    const keys = keysOf(v); if (!keys.length) return;
    // All paragraphs: the format of the text itself changes, what differs from it goes away.
    if (k0 === 0 && k1 === n - 1) { o.style = { ...o.style, ...v }; if (o.paras) o.paras = paras().map((p) => (p.ps ? { ...p, ...v } : without(p, keys))); } else for (let k = k0; k <= k1; k++) paras()[k] = { ...paras()[k], ...v };
    const from = starts[k0]; const to = paraEnd(o.text, starts[k1]);
    if (o.spans) mapSpans(o, from, to, (s) => without(s, keys));
  };
  inParas(pick(PARA));
  const c = pick(CHAR);
  if (whole || (a <= 0 && b >= o.text.length)) inParas(c);
  else if (keysOf(c).length && b > a) mapSpans(o, a, b, (s) => ({ ...s, ...c }));
  return tidy(o);
}
/** Gives all paragraphs from a to b a paragraph style (null: none). reset: also drops formats of single words. */
export function setParaStyle(o, id, a = 0, b = o.text.length, reset = false) {
  const starts = paraStarts(o.text); const [k0, k1] = touched(o, a, b);
  o.paras ||= []; while (o.paras.length < starts.length) o.paras.push({});
  for (let k = k0; k <= k1; k++) o.paras[k] = id ? { ps: id } : {};
  if (reset && o.spans) mapSpans(o, starts[k0], paraEnd(o.text, starts[k1]), () => ({}));
  return tidy(o);
}
export function setCharStyle(o, id, a = 0, b = o.text.length) { mapSpans(o, a, b, () => (id ? { cs: id } : {})); return tidy(o); }

/** The value all of the text from a to b shares, or null. key: a value of TEXT_STYLE, ps or cs ('' without a style). */
export function valueOf(o, key, styles, a = 0, b = o.text.length) {
  let v; const add = (x) => { if (v === undefined) v = x; else if (!same(v, x)) v = null; };
  const [k0, k1] = touched(o, a, b);
  if (key === 'ps' || PARA.includes(key)) { for (let k = k0; k <= k1 && v !== null; k++) add(key === 'ps' ? (named(styles?.para, o.paras?.[k]?.ps) ? o.paras[k].ps : '') : paraStyle(o, k, styles)[key]); return v ?? null; }
  if (b <= a) { const s = typing(o, a); return key === 'cs' ? s.cs || '' : spanStyle(paraStyle(o, k0, styles), s, styles)[key] ?? null; }
  if (key === 'cs') { let at = a; for (const s of o.spans || []) { if (s.b <= a || s.a >= b) continue; if (s.a > at) add(''); add(s.cs || ''); at = s.b; } if (at < b) add(''); return v ?? null; }
  for (const p of paragraphs(o, styles).slice(k0, k1 + 1)) for (const r of p.runs) if ((r.b > a && r.a < b) || (p.end === p.start && a <= p.start && b > p.start)) add(r.style[key]);
  return v ?? null;
}
/** The values (as in spans) that text typed at a position gets: like the letter before it, in front of a paragraph like the one after. */
export function typing(o, pos, replaced = false) {
  const s = spanAt(o, replaced || pos === 0 || o.text[pos - 1] === '\n' ? pos : pos - 1);
  return s ? vals(s) : {};
}

/** Replaces del characters at a position by ins; formats move along. v: values of the new text, else like its neighbor. */
export function splice(o, at, del, ins, v = typing(o, at, del > 0)) {
  const k0 = paraAt(o.text, at); const k1 = paraAt(o.text, at + del); const lines = ins.split('\n').length - 1; const empty = at === paraStarts(o.text)[k0];
  if (o.paras) {
    const n = paraStarts(o.text).length; const p = [...o.paras]; while (p.length < n) p.push({});
    // Joined paragraphs keep the format of the first one, unless nothing is left of it.
    const own = k1 > k0 && empty && !ins && at + del < o.text.length ? p[k1] : p[k0];
    p.splice(k0, k1 - k0 + 1, ...Array.from({ length: lines + 1 }, () => ({ ...own })));
    o.paras = p;
  }
  const shift = ins.length - del; const left = []; const right = [];
  for (const s of o.spans || []) {
    if (s.a < at) left.push({ ...s, b: Math.min(s.b, at) });
    if (s.b > at + del) right.push({ ...s, a: Math.max(s.a, at + del) + shift, b: s.b + shift });
  }
  o.spans = [...left, { ...v, a: at, b: at + ins.length }, ...right];
  o.text = o.text.slice(0, at) + ins + o.text.slice(at + del);
  return tidy(o);
}
/** What typing changed: {at, del, ins}. caret: position after it. */
export function typedChange(old, now, caret) {
  const tail = Math.min(now.length - caret, old.length); let end = 0;
  while (end < tail && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  let at = 0; const most = Math.min(old.length, now.length) - end;
  while (at < most && old[at] === now[at]) at++;
  return { at, del: old.length - end - at, ins: now.slice(at, now.length - end) };
}

/** The part of a text from a to b: {text, style, paras, spans}. */
export function slice(o, a, b) {
  const k0 = paraAt(o.text, a); const k1 = paraAt(o.text, b);
  return tidy({ text: o.text.slice(a, b), style: { ...o.style }, paras: Array.from({ length: k1 - k0 + 1 }, (_, i) => ({ ...o.paras?.[k0 + i] })),
    spans: (o.spans || []).filter((s) => s.b > a && s.a < b).map((s) => ({ ...s, a: Math.max(s.a, a) - a, b: Math.min(s.b, b) - a })) });
}
/** Inserts such a part at a position (formats of words; whole paragraphs bring theirs along). */
export function insertPart(o, at, part) {
  const k = paraAt(o.text, at); const several = part.text.includes('\n'); const alone = at === paraStarts(o.text)[k] && paraEnd(o.text, at) === at;
  splice(o, at, 0, part.text, {});
  o.spans = [...(o.spans || []), ...(part.spans || []).map((s) => ({ ...s, a: s.a + at, b: s.b + at }))].sort((x, y) => x.a - y.a);
  if (several || alone) {
    const n = paraStarts(o.text).length; o.paras ||= []; while (o.paras.length < n) o.paras.push({});
    const m = paraStarts(part.text).length;
    for (let i = alone ? 0 : 1; i < m; i++) o.paras[k + i] = { ...(part.paras?.[i]?.ps ? null : differs(part.style, o.style)), ...part.paras?.[i] };
  }
  return tidy(o);
}
const differs = (s, base) => Object.fromEntries(Object.entries(s).filter(([k, v]) => !same(v, base[k] ?? TEXT_STYLE[k])));
/** Adds another text at the end, as paragraphs of their own, with its looks. */
export function append(o, other) {
  if (!other.text) return o;
  if (!o.text) { Object.assign(o, { text: other.text, style: { ...other.style } }); for (const k of ['paras', 'spans']) if (other[k]) o[k] = other[k]; else delete o[k]; return o; }
  splice(o, o.text.length, 0, '\n', {});
  const n = paraStarts(o.text).length; o.paras ||= []; while (o.paras.length < n) o.paras.push({}); o.paras[n - 1] = {};
  return insertPart(o, o.text.length, other);
}

/** A text scaled by f: all sizes, also those that come from named styles. */
export function scaleText(o, f, styles) {
  const grow = (v) => { const r = { ...v }; for (const k of ['size', 'spacing', 'before', 'after', 'indent', 'first']) if (r[k]) r[k] *= f; if (r.outline) r.outline = { ...r.outline, w: r.outline.w * f }; if (r.shadow) r.shadow = { ...r.shadow, dx: r.shadow.dx * f, dy: r.shadow.dy * f }; return r; };
  const n = { ...o, style: grow(o.style) };
  if (o.paras) n.paras = o.paras.map((p) => { const s = named(styles?.para, p.ps); return grow(s ? { ...without(bare(s), keysOf(s).filter((k) => same(s[k], grow(s)[k]))), ...p } : p); });
  if (o.spans) n.spans = o.spans.map((s) => { const c = named(styles?.char, s.cs); return grow({ ...(c?.size ? { size: c.size } : {}), ...s }); });
  return n;
}

// --- Text that flows through several frames ------------------------------------------------------------
/** The frames each text flows through, in order: Map id of a frame -> list (a frame alone is its own list). */
export function flows(design) {
  const list = design.pages.flatMap((p) => p.objects).filter((o) => o.type === 'text'); const out = new Map();
  if (!list.some((o) => o.next)) { for (const o of list) out.set(o.id, [o]); return out; }
  const byId = new Map(list.map((o) => [o.id, o])); const targets = new Set(list.map((o) => o.next).filter(Boolean));
  for (const first of [...list.filter((o) => !targets.has(o.id)), ...list]) {
    if (out.has(first.id)) continue;
    const c = [];
    for (let x = first; x && !out.has(x.id); x = byId.get(x.next)) { c.push(x); out.set(x.id, c); }
  }
  return out;
}
export const chainOf = (design, o) => flows(design).get(o.id) || [o];
export const chains = (design) => [...new Set(flows(design).values())];
/** Moves the text of a frame to another one. */
export function giveText(from, to) {
  Object.assign(to, { text: from.text, style: { ...from.style } });
  for (const k of ['paras', 'spans']) { if (from[k]) to[k] = from[k]; else delete to[k]; delete from[k]; }
  from.text = '';
}
/** Before frames are removed: the rest of their texts stays connected, and its first frame gets the text. */
export function unlink(design, ids) {
  const gone = new Set(ids);
  for (const c of chains(design)) {
    if (c.length < 2 || !c.some((o) => gone.has(o.id))) continue;
    const rest = c.filter((o) => !gone.has(o.id));
    if (!rest.length) continue;
    if (rest[0] !== c[0]) giveText(c[0], rest[0]);
    rest.forEach((o, i) => { if (rest[i + 1]) o.next = rest[i + 1].id; else delete o.next; });
  }
}
/** Connects two texts: the text of from flows on into the frames of to, whose own text follows at the end. False: not possible. */
export function link(design, from, to) {
  const a = chainOf(design, from); const b = chainOf(design, to);
  if (a[0] === b[0] || b[0] !== to) return false;
  const last = a[a.length - 1];
  append(a[0], b[0]); b[0].text = ''; delete b[0].paras; delete b[0].spans;
  // The text goes on in to right after from; what came after from follows behind.
  const rest = from === last ? null : from.next;
  from.next = to.id; if (rest) b[b.length - 1].next = rest;
  for (const o of [...a, ...b]) o.auto = false;
  return true;
}
/** Ends the flow after a frame; the frames behind it keep the text from position pos on. */
export function unchain(design, o, pos) {
  const c = chainOf(design, o); const next = c[c.indexOf(o) + 1]; if (!next) return;
  const [head] = c; const rest = slice(head, pos, head.text.length); const kept = slice(head, 0, /[\n\f\u2028]/.test(head.text[pos - 1]) ? pos - 1 : pos);
  for (const [t, v] of [[head, kept], [next, rest]]) { t.text = v.text; t.style = v.style; for (const k of ['paras', 'spans']) if (v[k]) t[k] = v[k]; else delete t[k]; }
  delete o.next;
}
