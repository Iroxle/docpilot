// DocPilot Studio: the check before printing. Finds what a print shop would complain about, or what would look wrong
// after cutting: text that does not fit, text at or over the edge, colors that end at the edge without bleed, pictures
// with too few pixels, fonts or characters that are missing, thin lines, an incomplete QR-bill. Pure: the caller hands
// in how text is set and which fonts there are.
import { MM, bounds, turn, center, objectName } from './model.js';
import { shownLines } from './text.js';
import { paragraphs, chains } from './rich.js';
import { checkBill } from './qrbill.js';

/** Text closer to the edge of the page than this may be cut off (the cut is not exact). */
export const SAFE = 3 * MM;
/** Pictures below this resolution look blurred in print; from GOOD_PPI on they are as sharp as print gets. */
export const MIN_PPI = 150; export const GOOD_PPI = 250;
/** Lines thinner than this may not show in print. */
export const THIN = 0.25;
/** Text smaller than this is hard to read in print. */
export const SMALL_TEXT = 6;
const EDGE = 0.5;

/** Colors that print with black ink only (text, QR code): black and the very dark grays of the palettes. */
export function isBlack(c) {
  if (typeof c !== 'string' || !/^#[0-9a-f]{6}$/i.test(c)) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return Math.max(r, g, b) <= 0x26 && Math.max(r, g, b) - Math.min(r, g, b) <= 0x12;
}

/** The ink of the lines of a text frame as a box on the page (null if it shows nothing). */
export function textInk(o, set) {
  const lines = set ? shownLines(set.lay, set.f).filter((l) => l.pieces.some((p) => !p.blank) || l.extra.length) : [];
  if (!lines.length) return null;
  const [cx, cy] = center(o); let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const l of lines) {
    const mark = l.extra.find((e) => e.mark);
    const a = l.x + Math.min(0, mark ? mark.x : 0); const b = l.x + Math.max(l.width, 0.1);
    for (const [px, py] of [[a, l.baseline - l.ascent], [b, l.baseline - l.ascent], [a, l.baseline + l.descent], [b, l.baseline + l.descent]]) {
      const [dx, dy] = turn(px - o.w / 2, py - o.h / 2, o.rot);
      x0 = Math.min(x0, cx + dx); y0 = Math.min(y0, cy + dy); x1 = Math.max(x1, cx + dx); y1 = Math.max(y1, cy + dy);
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The findings: [{level: 'error'|'warn'|'info', page, id, text}], errors first. env: {setting(o) -> set text of a
 * frame (see StudioDoc.setting, with all fonts loaded), font(style) -> the font used ({family, fk}), family(name) ->
 * the installed family or null, image(src) -> {width, height} or null, print: checking for a print shop (colors)}.
 */
export function checkDesign(design, env) {
  const out = []; const W = design.width; const H = design.height; const b = design.bleed;
  const add = (level, page, o, text) => out.push({ level, page, id: o?.id || null, name: o ? objectName(o) : '', text });
  const fontsSeen = new Map(); const charsSeen = new Set();
  const heads = new Map(); for (const frames of chains(design)) for (const x of frames) heads.set(x.id, frames);
  let reachNoBleed = null;
  design.pages.forEach((p, page) => {
    if (!p.objects.some((o) => !o.hidden)) add('info', page, null, 'This page is empty.');
    for (const o of p.objects) {
      if (o.hidden) { add('info', page, o, 'Hidden: it is not printed.'); continue; }
      if (o.opacity <= 0) continue;
      const r = bounds(o);
      const inside = r.x < W && r.y < H && r.x + r.w > 0 && r.y + r.h > 0;
      if (!inside) { if (o.type !== 'qrbill') add('info', page, o, 'Lies outside the page: it is not printed.'); continue; }
      if (o.type === 'qrbill') {
        const errs = checkBill(o.bill);
        if (errs.length) add('error', page, o, `The QR-bill is not complete, so it has no QR code: ${errs[0].text || errs[0]}`);
        continue;
      }
      if (o.type === 'text') {
        const frames = heads.get(o.id) || [o]; const head = frames[0]; const set = env.setting(o);
        if (set && set.lay.over && frames[frames.length - 1] === o) add('error', page, o, 'The text does not fit into its frame: the end is missing. Make the frame larger or the text smaller, or continue it in another frame.');
        const ink = textInk(o, set);
        if (ink) {
          const cut = ink.x < -EDGE || ink.y < -EDGE || ink.x + ink.w > W + EDGE || ink.y + ink.h > H + EDGE;
          const near = Math.min(ink.x, ink.y, W - ink.x - ink.w, H - ink.y - ink.h);
          if (cut) add('error', page, o, 'Text goes over the edge of the page and will be cut off.');
          else if (near < SAFE - 0.01) add('warn', page, o, `Text is closer than ${Math.round(SAFE / MM)} mm to the edge of the page and may be cut off.`);
        }
        if (head === o) {
          for (const q of paragraphs(head, design.styles)) for (const { a, b: e, style } of q.runs) {
            const want = style.family; const has = env.family(want);
            if (!has && !fontsSeen.has(want)) { fontsSeen.set(want, true); add('warn', page, o, `The font "${want}" is not installed on this computer; the text is set in "${env.font(style)?.family || 'another font'}".`); }
            if (style.size < SMALL_TEXT && head.text.slice(a, e).trim()) add('info', page, o, `Text in ${Math.round(style.size * 10) / 10} pt is hard to read in print.`);
            const f = env.font(style);
            if (f?.fk && !charsSeen.has(`${o.id}/${f.family}`)) {
              f.chars ||= new Set(f.fk.characterSet);
              const miss = [...head.text.slice(a, e)].filter((c) => c.codePointAt(0) > 32 && !' ­​ '.includes(c) && !f.chars.has(c.codePointAt(0)) && !(c.codePointAt(0) < 256 && f.chars.has(0xf000 + c.codePointAt(0))));
              if (miss.length) { charsSeen.add(`${o.id}/${f.family}`); add('warn', page, o, `The font "${f.family}" has no ${[...new Set(miss)].slice(0, 5).map((c) => `"${c}"`).join(', ')}: printed as "?".`); }
            }
          }
        }
        // Effects and lines of text are checked with the text.
        continue;
      }
      if (o.type === 'image') {
        const im = env.image(o.src);
        if (!im) { add('error', page, o, 'The picture is missing.'); continue; }
        // Pixels per inch of the picture as placed (the crop shows a part of it at the size of the frame).
        const ppi = Math.min(im.width / (o.w / o.crop.w / 72), im.height / (o.h / o.crop.h / 72));
        if (ppi < MIN_PPI) add('warn', page, o, `The picture has only ${Math.round(ppi)} ppi at this size and will look blurred in print (at least ${MIN_PPI}, better 300 ppi). Make it smaller or use a larger picture.`);
        else if (ppi < GOOD_PPI) add('info', page, o, `The picture has ${Math.round(ppi)} ppi at this size: good, but 300 ppi would be sharper.`);
      }
      if ((o.type === 'line' || o.type === 'shape') && o.stroke && o.strokeW > 0 && o.strokeW < THIN) add('warn', page, o, `The line is only ${Math.round(o.strokeW * 100) / 100} pt thick and may not show in print (at least ${THIN} pt).`);
      // Color that reaches the edge must go on into the bleed, or a white line can show after cutting.
      const paints = o.type === 'image' || (o.type === 'shape' && (o.fill || (o.stroke && o.strokeW > 0))) || (o.type === 'line' && o.stroke && o.strokeW > 0);
      if (!paints) continue;
      const sides = [[r.x, 0], [r.y, 0], [-(r.x + r.w), -W], [-(r.y + r.h), -H]].filter(([v, e]) => v <= e + EDGE);
      if (!sides.length) continue;
      if (!b) { reachNoBleed ||= { page, o }; continue; }
      const short = [r.x > -b + EDGE, r.y > -b + EDGE, r.x + r.w < W + b - EDGE, r.y + r.h < H + b - EDGE];
      const at = [r.x <= EDGE, r.y <= EDGE, r.x + r.w >= W - EDGE, r.y + r.h >= H - EDGE];
      if (at.some((v, i) => v && short[i])) add('warn', page, o, 'Reaches the edge of the page but not into the bleed: a white line may show after cutting. Drag it beyond the edge of the page, to the outer edge of the bleed.');
    }
  });
  if (reachNoBleed) add('warn', reachNoBleed.page, reachNoBleed.o, 'Color reaches the edge of the page, but the design has no bleed: a white line may show after cutting. Set a bleed of 3 mm under "Page size" and drag the color beyond the edge of the page.');
  if (env.print) {
    out.push({ level: 'info', page: null, id: null, name: '', text: 'Colors are stored as RGB, as on the screen. Most print shops convert them; bright colors can then print a little duller. Black text and the QR code print with black ink only.' });
  }
  const rank = { error: 0, warn: 1, info: 2 };
  return out.map((x, i) => [x, i]).sort(([a, i], [c, j]) => rank[a.level] - rank[c.level] || (a.page ?? 1e9) - (c.page ?? 1e9) || i - j).map(([x]) => x);
}
