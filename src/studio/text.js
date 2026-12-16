// Text setting for DocPilot Studio. The same code places the letters on the screen and in the PDF, so a line breaks at
// the same word in both: words are shaped one by one by fontkit (with kerning), lines are filled word by word, and a
// text flows through the columns of its frames.
// A font is what fontIn() in fonts.js returns: {fk, features, bold, italic} (bold, italic: to be synthesized).
import { paragraphs } from './rich.js';

const cache = new WeakMap();
/**
 * Glyphs of a word or a piece of a word, in thousandths of the font size:
 * {glyphs: [{id, adv, own, dx, dy, n, glyph}], width}. adv: advance with kerning, own: the glyph's own width (what the
 * PDF moves on by itself), n: number of characters it stands for.
 */
export function shape(font, word) {
  let m = cache.get(font.fk);
  if (!m) cache.set(font.fk, m = new Map());
  let s = m.get(word);
  if (!s) {
    const k = 1000 / font.fk.unitsPerEm;
    const run = font.fk.layout(word, font.features);
    s = { width: 0, glyphs: run.glyphs.map((g, i) => {
      const p = run.positions[i];
      return { id: g.id, glyph: g, adv: p.xAdvance * k, own: g.advanceWidth * k, dx: (p.xOffset || 0) * k, dy: (p.yOffset || 0) * k, n: g.codePoints.reduce((c, cp) => c + (cp > 0xffff ? 2 : 1), 0) };
    }) };
    for (const g of s.glyphs) s.width += g.adv;
    if (m.size > 20000) m.clear();
    m.set(word, s);
  }
  return s;
}

/** Characters without letters: tab, line and column break, invisible places to break a line or to divide a word. */
const SILENT = '\t\n\u2028\f\u200b\u00ad';
/** Characters the font does not have become "?" (one for one, so that positions in the text stay the same). */
export function known(font, text) {
  font.chars ||= new Set(font.fk.characterSet);
  let out = '';
  for (const c of text) {
    const cp = c.codePointAt(0);
    if (SILENT.includes(c) || c === '\u00a0' || font.chars.has(cp)) { out += c === '\u00a0' && !font.chars.has(0xa0) ? ' ' : c; continue; }
    // Symbol fonts keep their characters at F000-F0FF.
    const alt = cp < 256 && font.chars.has(0xf000 + cp) ? String.fromCharCode(0xf000 + cp) : font.chars.has(63) ? '?' : font.chars.has(0xf03f) ? '' : ' ';
    out += alt.repeat(c.length);
  }
  return out;
}

// --- Lists ------------------------------------------------------------------------------------------------
const BULLETS = { bullet: ['•', '–', '•', '–'], dash: ['–', '–', '–', '–'] };
const roman = (n) => { let s = ''; for (const [v, r] of [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) while (n >= v) { s += r; n -= v; } return s; };
const letters = (n) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s; return s; };
/** The mark of every paragraph that belongs to a list, or ''. Numbers start again after text that is not in the list. */
export function listMarks(paras) {
  const count = [];
  return paras.map(({ style: { list, level } }) => {
    if (!list) { count.length = 0; return ''; }
    count.length = Math.min(count.length, level + 1);
    if (list !== 'number') { count[level] = 0; return BULLETS[list][level] || '•'; }
    const n = count[level] = (count[level] || 0) + 1;
    return `${[String, letters, roman, String][level % 4](n)}.`;
  });
}
/** Room for the mark of a list in front of its text. */
const hang = (st) => st.size * (st.list === 'number' ? 1.8 : 1.3);

// --- Setting --------------------------------------------------------------------------------------------------
let seq = 0;
/**
 * Sets a text. o: text object (see rich.js), boxes: the frames it flows through [{w, h, cols, gap, valign, auto}] (auto:
 * the frame grows with its text), res: {font(style), hyphenator(lang)}. Returns {n, lines, over, heights: [height of
 * the text in each frame]}; n: a number of its own. A line has start and end (positions in the text, without its break),
 * f (index of its frame), colX (left edge of its column), x, baseline, width, ascent, descent, and its pieces [{text, i, x, w,
 * blank, s: shape, r: format}] with x from x of the line. extra: pieces that are not part of the text (list marks, hyphens). hidden:
 * the line does not fit anymore. Places are measured from the top left corner of the frame.
 */
export function setText(o, styles, boxes, res) {
  const t = tokens(o, styles, res); const [b] = boxes;
  if (!b.auto) return flow(t, boxes, res);
  if (!(b.cols > 1)) return flow(t, [{ ...b, h: Infinity, valign: 'top' }], res);
  // A frame that follows its text: the lowest height at which all columns together hold it.
  let hi = flow(t, [{ ...b, cols: 1, w: colWidth(b), h: Infinity }], res).heights[0]; let lo = hi / b.cols / 1.2; let best = null;
  const at = (h) => flow(t, [{ ...b, h, valign: 'top' }], res);
  for (let i = 0; i < 14 && hi - lo > 0.3; i++) { const h = (lo + hi) / 2; const r = at(h); if (r.over) lo = h; else { hi = Math.min(h, Math.max(lo, r.heights[0])); best = r; } }
  return best || at(hi + 0.01);
}
export const colWidth = (b) => Math.max(1, (b.w - (b.cols - 1 || 0) * (b.gap || 0)) / (b.cols || 1));

/** The text as words, spaces and breaks, measured. */
function tokens(o, styles, res) {
  const paras = paragraphs(o, styles); const marks = listMarks(paras); const made = new Map();
  // The same format is the same object everywhere, so pieces can be put together by it.
  const look = (style) => {
    const k = JSON.stringify([style.family, style.size, style.bold, style.italic, style.underline, style.color, style.spacing, style.outline, style.shadow, style.line]);
    let r = made.get(k);
    if (!r) {
      const font = res.font(style); const em = font.fk.unitsPerEm; const { size } = style;
      // Some fonts claim a very tall ascent; the first line must not drop far into the frame.
      made.set(k, r = { font, size, k: size / 1000, gap: style.spacing || 0, color: style.color, underline: style.underline, outline: style.outline, shadow: style.shadow, lh: (size * style.line) / 100,
        ascent: Math.min(1.15, (font.fk.ascent || em * 0.9) / em) * size, descent: Math.min(0.4, Math.abs(font.fk.descent || em * 0.2) / em) * size });
    }
    return r;
  };
  return paras.map((p, n) => {
    const runs = p.runs.map((r) => ({ ...r, r: look(r.style), src: '' }));
    let src = ''; for (const r of runs) src += r.src = known(r.r.font, o.text.slice(r.a, r.b));
    // Words (a no-break space belongs to its word), single spaces and tabs. A line can also break after the hyphen of a compound.
    const list = []; const re = /(?:[^\s\u200b]|\u00a0)+|[\s\u200b]/gu; let m; let q = 0;
    while ((m = re.exec(src))) {
      let i = m.index + p.start;
      for (const text of m[0].split(/(?<=\p{L}[-‐–])(?=\p{L})/u)) {
        // A word can have several formats, and invisible places to divide it.
        const pieces = []; const end = i + text.length;
        while (runs[q].b <= i && q < runs.length - 1) q++;
        for (let a = i, k = q; a < end; k++) {
          const b = Math.min(end, runs[k].b); let at = a;
          for (const part of src.slice(a - p.start, b - p.start).split(/(?<=\u00ad)|(?=\u00ad)/)) { pieces.push(piece(part, at, runs[k].r)); at += part.length; }
          a = b;
        }
        const blank = text !== '\u00a0' && /^[\s\u200b]$/u.test(text);
        list.push({ pieces, w: sum(pieces), blank, brk: text === '\u2028' || text === '\f' ? text : null });
        i = end;
      }
    }
    const mark = marks[n] && (() => {
      const { r } = runs[0]; const own = { ...r, underline: false }; r.font.chars ||= new Set(r.font.fk.characterSet);
      return piece(known(r.font, marks[n] === '•' && !r.font.chars.has(0x2022) ? '-' : marks[n]), p.start, own);
    })();
    return { ...p, list, mark, r: runs[0].r };
  });
}
function piece(text, i, r) {
  // Tabs, breaks and invisible marks have no letters.
  const none = SILENT.includes(text); const s = none ? null : shape(r.font, text);
  return { text, i, r, s, blank: /^\s$/u.test(text) && text !== '\u00a0', w: text === '\t' ? piece(' ', i, r).w * 4 : none ? 0 : s.width * r.k + s.glyphs.length * r.gap };
}
const sum = (pieces) => pieces.reduce((w, p) => w + p.w, 0);
/** A word divided after n characters. */
function divide(t, n) {
  const left = []; const right = [];
  for (const p of t.pieces) {
    const l = p.text.length;
    if (n >= l) left.push(p); else if (n <= 0) right.push(p); else left.push(piece(p.text.slice(0, n), p.i, p.r)), right.push(piece(p.text.slice(n), p.i + n, p.r));
    n -= l;
  }
  return [left, right].map((pieces) => ({ pieces, w: sum(pieces), blank: false, brk: null }));
}

/** Words from index k on that fit into the width: {pieces, w, ink, next, rest, hyphen, brk}. rest: what stays of a divided word. */
function fill(list, k, width, st, hyph, hyphens) {
  const out = { pieces: [], w: 0, ink: 0, next: k, rest: null, hyphen: null, brk: null };
  const put = (t) => { for (const p of t.pieces) { out.pieces.push({ ...p, x: out.w }); out.w += p.w; } if (!t.blank) out.ink = out.w; };
  for (; out.next < list.length; out.next++) {
    const t = list[out.next];
    if (t.brk) { put(t); out.brk = t.brk; out.next++; return out; }
    // Spaces may hang over the edge; a word that does not fit starts a new line.
    if (t.blank || out.w + t.w <= width + 0.01 || width <= 0) { put(t); continue; }
    const room = width - out.w;
    for (const n of divisions(t, hyph, out.ink > 0 && (hyphens > 2 || (st.align !== 'justify' && room < Math.min(36, width * 0.12))))) {
      const [a, b] = divide(t, n); const { r } = a.pieces[a.pieces.length - 1]; const h = piece(known(r.font, '-'), 0, r);
      if (out.w + a.w + h.w > width + 0.01) continue;
      put(a); out.hyphen = { ...h, x: out.w, i: a.pieces[a.pieces.length - 1].i + a.pieces[a.pieces.length - 1].text.length }; out.w += h.w; out.ink = out.w; out.rest = b;
      return out;
    }
    if (out.ink > 0) return out;
    // A word longer than the line is broken where the line ends.
    const ends = []; let i = 0; for (const p of t.pieces) for (const c of p.text) ends.push(i += c.length);
    let lo = 0; let hi = ends.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (out.w + divide(t, ends[mid])[0].w <= width + 0.01) lo = mid; else hi = mid - 1; }
    if (lo === ends.length - 1) { put(t); continue; }
    const [a, b] = divide(t, ends[lo]); put(a); out.rest = b;
    return out;
  }
  return out;
}
/** Places where a word may be divided, the last one first. Places the author marked (soft hyphens) go before the rules. */
function divisions(t, hyph, off) {
  const text = t.pieces.map((p) => p.text).join(''); const own = [];
  for (let i = text.indexOf('\u00ad'); i >= 0; i = text.indexOf('\u00ad', i + 1)) own.unshift(i + 1);
  if (own.length || !hyph || off) return own;
  const out = [];
  for (const m of text.matchAll(/\p{L}{5,}/gu)) for (const n of hyph(m[0])) out.unshift(m.index + n);
  return out;
}

/** Places the lines into the columns of the frames. */
function flow(paras, boxes, res) {
  const lines = []; let f = 0; let c = 0; let y = null; let before = 0; let over = false; let force = false;
  const more = () => c + 1 < (boxes[f].cols || 1) || f < boxes.length - 1;
  const advance = () => { if (c + 1 < (boxes[f].cols || 1)) c++; else { f++; c = 0; } y = null; };
  // Where each paragraph started, to move headings (keep) to the next column together with what follows them.
  const starts = []; let moved = -1;
  const keepFrom = (n, first) => {
    let j = first ? n - 1 : n; if (j < 0 || !paras[j].style.keep) return -1;
    while (j > 0 && paras[j - 1].style.keep) j--;
    return j === moved || starts[j].y === null ? -1 : j;
  };
  next: for (let n = 0; n < paras.length; n++) {
    const p = paras[n]; starts[n] = { count: lines.length, f, c, y, before };
    const st = p.style; const list = [...p.list]; const hyph = st.hyphens ? res.hyphenator?.(st.hyphens) : null;
    const left = st.indent + (st.list ? hang(st) * (st.level + 1) : 0); let k = 0; let first = true; let hyphens = 0; let at = p.start; let l;
    do {
      for (;;) {
        // The next column can have another width, so the line is filled again there.
        const W = colWidth(boxes[f]); const x0 = Math.max(0, Math.min(left + (first && !st.list ? st.first : 0), W * 0.9));
        l = { ...fill(list, k, W - x0, st, hyph, hyphens), x0, W };
        const seen = l.pieces.filter((q) => !q.blank); const rs = (seen.length ? seen : l.pieces).map((q) => q.r); if (!rs.length) rs.push(p.r);
        l.ascent = Math.max(...rs.map((r) => r.ascent)); l.descent = Math.max(...rs.map((r) => r.descent));
        l.baseline = y === null ? l.ascent : y + Math.max(...rs.map((r) => r.lh)) + (first ? before + st.before : 0);
        if (!force && (over || l.baseline + l.descent <= boxes[f].h + 0.5)) break;
        const j = force ? -1 : keepFrom(n, first);
        force = false;
        if (!more()) { over = true; break; }
        if (j >= 0) { ({ f, c, y, before } = starts[j]); lines.length = starts[j].count; moved = j; advance(); n = j - 1; continue next; }
        advance();
      }
      y = l.baseline;
      const tail = l.pieces[l.pieces.length - 1]; const end = tail ? tail.i + tail.text.length : at;
      const extra = l.hyphen ? [l.hyphen] : []; const m = first && p.mark;
      if (m) extra.unshift({ ...m, mark: true, x: -(st.list === 'number' ? m.w + st.size * 0.45 : hang(st)) });
      // last: the line before a break is complete, so it is not stretched.
      lines.push({ start: at, end: l.brk ? end - 1 : end, f, colX: c * (l.W + (boxes[f].gap || 0)), x0: l.x0, W: l.W, w: l.w, ink: l.ink, pieces: l.brk ? l.pieces.slice(0, -1) : l.pieces, extra,
        baseline: l.baseline, ascent: l.ascent, descent: l.descent, style: st, r: p.r, last: !!l.brk || (l.next >= list.length && !l.rest), hidden: over });
      hyphens = l.hyphen ? hyphens + 1 : 0; first = false; at = end; k = l.next;
      if (l.rest) list[k] = l.rest;
      if (l.brk === '\u000c') force = !over && more();
    } while (k < list.length || l.brk);
    before = st.after;
  }
  const heights = boxes.map(() => 0);
  for (const q of lines) { align(q); if (!q.hidden) heights[q.f] = Math.max(heights[q.f], q.baseline + q.descent); }
  for (const q of lines) { const b = boxes[q.f]; if (b.valign === 'middle' || b.valign === 'bottom') q.baseline += (b.h - heights[q.f]) * (b.valign === 'middle' ? 0.5 : 1); }
  return { n: ++seq, lines, over, heights };
}
function align(l) {
  const { align: how } = l.style; const inkPiece = l.pieces.findLast((p) => !p.blank && p.s); const room = l.W - l.x0;
  // The spacing after the last letter does not count.
  l.width = Math.max(0, l.ink - (inkPiece ? inkPiece.r.gap : 0));
  const free = room - l.width;
  l.x = l.colX + l.x0 + (how === 'center' ? free / 2 : how === 'right' ? free : 0);
  if (how !== 'justify' || l.last || free <= 0) return;
  // Only spaces between words grow, not those at the edges of the line.
  const inner = new Set(l.pieces.filter((p) => p.blank && p.s && p.x < l.ink && p.x > 0));
  if (!inner.size) return;
  const add = free / inner.size; let shift = 0;
  for (const p of l.pieces) { p.x += shift; if (inner.has(p)) { p.w += add; shift += add; } }
  for (const p of l.extra) if (!p.mark) p.x += shift;
  l.width = room; l.w += shift;
}

/** The set lines a frame shows. */
export const shownLines = (lay, f) => lay.lines.filter((l) => l.f === f && !l.hidden);

// --- Positions ----------------------------------------------------------------------------------------------------
/** x of a position in the text within its frame. */
export function caretX(line, pos) {
  let x = 0;
  for (const p of line.pieces) {
    if (pos >= p.i + p.text.length) { x = p.x + p.w; continue; }
    x = p.x;
    if (!p.s || pos <= p.i) break;
    let n = p.i;
    for (const g of p.s.glyphs) { if (n + g.n > pos) break; x += g.adv * p.r.k + p.r.gap; n += g.n; }
    break;
  }
  return line.x + x;
}
/** The line a position belongs to. */
export function lineAt(lay, pos) {
  let k = 0;
  lay.lines.forEach((l, i) => { if (pos >= l.start) k = i; });
  return k;
}
/** Position in the text nearest to a point of frame f. */
export function positionAt(lay, f, x, y) {
  const own = lay.lines.map((l, i) => [l, i]).filter(([l]) => l.f === f);
  if (!own.length) return lay.lines.length ? lay.lines[lay.lines.length - 1].end : 0;
  // The column under the point, then the line in it.
  const cols = [...new Set(own.map(([l]) => l.colX))]; const col = cols.findLast((v) => x >= v - 4) ?? cols[0];
  const list = own.filter(([l]) => l.colX === col); const hit = list.find(([l]) => y < l.baseline + l.descent) || list[list.length - 1];
  return positionInLine(lay, hit[1], x);
}
export function positionInLine(lay, k, x) {
  const l = lay.lines[k];
  // A wrapped line ends before the space that the break took, or the position would be in the next line.
  const next = lay.lines[k + 1];
  let { end } = l;
  if (next && next.start === end && end > l.start) end -= 1;
  let best = l.start; let d = Infinity;
  for (const p of stops(l, end)) { const e = Math.abs(caretX(l, p) - x); if (e < d) { d = e; best = p; } }
  return best;
}
function* stops(l, end) {
  yield l.start;
  for (const p of l.pieces) { let i = p.i; for (const c of p.text) { i += c.length; if (i <= end) yield i; } }
}

// --- Drawing --------------------------------------------------------------------------------------------------------
/** The pieces of a line with letters, from left to right, in groups of the same format: [{r, kind: mark (of a list), text or hyphen, pieces}]. */
export function groups(l) {
  const out = [];
  const add = (p, kind) => {
    const g = out[out.length - 1];
    if (!p.s?.glyphs.length) return;
    if (g && g.r === p.r && g.kind === kind) g.pieces.push(p); else out.push({ r: p.r, kind, pieces: [p] });
  };
  for (const p of l.extra) if (p.mark) add(p, 'mark');
  for (const p of l.pieces) add(p, 'text');
  for (const p of l.extra) if (!p.mark) add(p, 'hyphen');
  return out;
}
/** Underlines of a line: [{x, w, r}]; spaces at its end have none. */
export function underlines(l) {
  const out = []; const end = l.pieces.findLastIndex((p) => p.s && !p.blank);
  for (const p of [...l.pieces.slice(0, end + 1), ...l.extra.filter((q) => !q.mark)]) {
    if (!p.r.underline || !p.s) continue;
    const g = out[out.length - 1]; const x = l.x + p.x;
    if (g && g.r === p.r && Math.abs(g.x + g.w - x) < 0.01) g.w = x + p.w - g.x; else out.push({ x, w: p.w, r: p.r });
  }
  for (const u of out) u.w -= u.r.gap;
  return out;
}
/**
 * The outlines of letters as path commands [op, ...numbers] (M, L, Q, C, Z) in points with y down. list: [[line, pieces]].
 * Synthesized italic is slanted by 12 degrees, as in the PDF.
 */
export function outlines(list) {
  const out = []; const v = (n) => Math.round(n * 100) / 100;
  for (const [l, pieces] of list) for (const p of pieces) {
    if (!p.s || p.blank) continue;
    const { r } = p; const k = r.size / r.font.fk.unitsPerEm; const sk = r.font.italic ? Math.tan((12 * Math.PI) / 180) : 0;
    let pen = l.x + p.x;
    for (const g of p.s.glyphs) {
      const X = pen + g.dx * r.k; const Y = l.baseline - g.dy * r.k;
      for (const c of commands(g.glyph)) {
        const a = c.args; const op = OPS[c.command]; if (!op) continue;
        const n = [op]; for (let i = 0; i < a.length; i += 2) n.push(v(X + (a[i] + sk * a[i + 1]) * k), v(Y - a[i + 1] * k));
        out.push(n);
      }
      pen += g.adv * r.k + r.gap;
    }
  }
  return out;
}
const OPS = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' };
const commands = (g) => { try { return g.path?.commands || []; } catch { return []; } };
/** What lies behind and around the letters of some lines, from back to front: [{kind: shadow or outline, r, path}]. */
export function effects(lines) {
  const by = new Map();
  for (const l of lines) for (const g of groups(l)) if (g.r.shadow || g.r.outline) { if (!by.has(g.r)) by.set(g.r, []); by.get(g.r).push([l, g.pieces]); }
  const made = [...by].map(([r, list]) => ({ r, path: outlines(list) })).filter((x) => x.path.length);
  return [...made.filter((x) => x.r.shadow).map((x) => ({ kind: 'shadow', ...x })), ...made.filter((x) => x.r.outline).map((x) => ({ kind: 'outline', ...x }))];
}
