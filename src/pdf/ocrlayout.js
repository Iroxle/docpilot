// Preparation for text recognition and evaluation of the pixels: normalize the image, detect bullets,
// punctuation and bold text by their shape, combine lines into paragraphs.
// Pure calculation functions without DOM, so they can also be tested without an interface.
//
// Grayscale image G: { g: Uint8Array (0 = text ... 255 = background), width, height }.

import { inkColors, distinctColors } from './effects.js';

const lum = (d, k) => d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114;

/**
 * Turns a color image into a grayscale image with dark text on a white background, also where light
 * text is on a dark background (dark-mode screenshots) or there are colored areas (table headers).
 * The background is determined per tile (most common brightness in the tile and its neighbors, so that
 * large, bold text that almost fills a tile does not count as background); text is what deviates from it.
 * Text recognition itself only separates text and background with one threshold for the whole page.
 */
export function normalizeForOcr(img, tile = 24, gain = 1.6, reach = 1, scanGain = 1.9, wide = 3) {
  const { data, width: W, height: H } = img;
  const tw = Math.ceil(W / tile); const th = Math.ceil(H / tile);
  const BINS = 32; const STEP = 256 / BINS;
  // Histogram per tile (coarse levels so JPEG noise does not spread the background over many levels) and
  // sum of brightness per level, to hit the background exactly afterwards.
  const hist = new Uint32Array(tw * th * BINS); const sum = new Float64Array(tw * th * BINS);
  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / tile) * tw;
    for (let x = 0; x < W; x++) {
      const v = lum(data, (y * W + x) * 4); const b = Math.min(BINS - 1, Math.floor(v / STEP));
      const k = (row + Math.floor(x / tile)) * BINS + b;
      hist[k]++; sum[k] += v;
    }
  }
  const bg = new Uint8Array(tw * th);
  const h = new Float64Array(BINS); const s = new Float64Array(BINS);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    h.fill(0); s.fill(0);
    for (let ny = Math.max(0, ty - reach); ny <= Math.min(th - 1, ty + reach); ny++) {
      for (let nx = Math.max(0, tx - reach); nx <= Math.min(tw - 1, tx + reach); nx++) {
        // The tile itself counts double: small areas (table header, code block) keep their background.
        const wgt = ny === ty && nx === tx ? 2 : 1;
        const o = (ny * tw + nx) * BINS;
        for (let b = 0; b < BINS; b++) { h[b] += hist[o + b] * wgt; s[b] += sum[o + b] * wgt; }
      }
    }
    let best = 0; for (let b = 1; b < BINS; b++) if (h[b] > h[best]) best = b;
    // Average of the neighboring levels so a background at the boundary of two levels is hit exactly.
    let n = 0; let t = 0;
    for (let b = Math.max(0, best - 1); b <= Math.min(BINS - 1, best + 1); b++) { n += h[b]; t += s[b]; }
    bg[ty * tw + tx] = Math.round(t / Math.max(1, n));
  }
  // A background of its own (e.g. a dark table header, a code block) is an area: several neighboring tiles have
  // the same one (at its corner still three of eight). A tile that stands almost alone, however, is the inside
  // of a thick letter stroke (large bold text, logos) and gets the background of its surroundings; otherwise
  // the letter would be inverted there.
  // Two passes: tiles that only supported each other drop out in the second one.
  for (let round = 0; round < 2; round++) {
    const src = bg.slice();
    const near = [];
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      near.length = 0;
      for (let ny = Math.max(0, ty - 1); ny <= Math.min(th - 1, ty + 1); ny++) for (let nx = Math.max(0, tx - 1); nx <= Math.min(tw - 1, tx + 1); nx++) if (ny !== ty || nx !== tx) near.push(src[ny * tw + nx]);
      const own = src[ty * tw + tx];
      const same = near.filter((v) => Math.abs(v - own) <= 48).length;
      if (near.length && same <= near.length * 0.3) { near.sort((a, b) => a - b); bg[ty * tw + tx] = near[Math.floor(near.length / 2)]; }
    }
  }
  // Large, bold text (headings on flyers) fills several neighboring tiles, which then support each other and the letters
  // would be inverted. A wider look (7 x 7 tiles) finds the background around the heading. A tile whose own background
  // differs from it, but which itself contains a fair amount (a quarter) of that wider background, is a tile of such
  // text: it gets the wider background. Tiles of a real area of their own (table header, button, panel) contain little of
  // the surroundings, except at its edge.
  if (wide > 0) {
    const cnt = new Float64Array(BINS); const tot = new Float64Array(BINS);
    const src = bg.slice();
    const outerOf = new Float64Array(tw * th);
    const moved = new Uint8Array(tw * th);
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      cnt.fill(0); tot.fill(0);
      for (let ny = Math.max(0, ty - wide); ny <= Math.min(th - 1, ty + wide); ny++) {
        for (let nx = Math.max(0, tx - wide); nx <= Math.min(tw - 1, tx + wide); nx++) {
          const o = (ny * tw + nx) * BINS;
          for (let b = 0; b < BINS; b++) { cnt[b] += hist[o + b]; tot[b] += sum[o + b]; }
        }
      }
      let best = 0; for (let b = 1; b < BINS; b++) if (cnt[b] > cnt[best]) best = b;
      let n = 0; let t = 0;
      for (let b = Math.max(0, best - 1); b <= Math.min(BINS - 1, best + 1); b++) { n += cnt[b]; t += tot[b]; }
      const outer = t / Math.max(1, n);
      outerOf[ty * tw + tx] = outer;
      const own = src[ty * tw + tx];
      if (Math.abs(own - outer) <= 48) continue;
      // Share of the tile's own pixels near the wider background.
      const o = (ty * tw + tx) * BINS; let all = 0; let near = 0;
      for (let b = 0; b < BINS; b++) { all += hist[o + b]; if (Math.abs((b + 0.5) * STEP - outer) <= STEP * 1.5) near += hist[o + b]; }
      if (all && near >= all * 0.25) { bg[ty * tw + tx] = Math.round(outer); moved[ty * tw + tx] = 1; }
    }
    // Tiles completely inside a thick letter stroke contain none of the surroundings; they are recognized by their
    // neighbors: most of them (five of eight) got the wider background.
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      const k = ty * tw + tx;
      if (moved[k] || Math.abs(src[k] - outerOf[k]) <= 48) continue;
      let m = 0;
      for (let ny = ty - 1; ny <= ty + 1; ny++) for (let nx = tx - 1; nx <= tx + 1; nx++) if ((ny !== ty || nx !== tx) && ny >= 0 && nx >= 0 && ny < th && nx < tw && moved[ny * tw + nx]) m++;
      if (m >= 5) bg[k] = Math.round(outerOf[k]);
    }
  }
  const g = new Uint8Array(W * H);
  const dist = new Uint32Array(256);
  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / tile) * tw;
    for (let x = 0; x < W; x++) {
      const b = bg[row + Math.floor(x / tile)];
      const d = Math.min(255, Math.round(Math.abs(lum(data, (y * W + x) * 4) - b)));
      g[y * W + x] = d; dist[d]++;
    }
  }
  // Noise (scanner, JPEG): most pixels are background; how much they usually deviate from the background
  // is the noise. Deviations of this size do not count as text, otherwise the
  // amplification turns them into a grain pattern. Clean images (screenshots) have no noise and stay unchanged.
  let acc = 0; let med = 0;
  while (med < 255 && (acc += dist[med]) < (W * H) / 2) med++;
  const floor = Math.min(40, Math.round(med * 3));
  // Whatever lies above keeps its full contrast. Scans are also blurry: small marks such as umlaut dots
  // are only gray there and would get lost on the cleaned background. That is why noise gets stronger amplification.
  const k2 = floor > 0 ? Math.max(gain, scanGain) : gain;
  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / tile) * tw;
    for (let x = 0; x < W; x++) {
      const d = Math.abs(lum(data, (y * W + x) * 4) - bg[row + Math.floor(x / tile)]);
      g[y * W + x] = d <= floor ? 255 : 255 - Math.min(255, Math.round(d * k2));
    }
  }
  return { g, width: W, height: H };
}

/** Grayscale image as RGBA (for a canvas). */
export function grayToRgba(G) {
  const out = new Uint8ClampedArray(G.width * G.height * 4);
  for (let k = 0; k < G.g.length; k++) { const v = G.g[k]; out[k * 4] = v; out[k * 4 + 1] = v; out[k * 4 + 2] = v; out[k * 4 + 3] = 255; }
  return out;
}

const INK = 150;

/**
 * Removes long, thin lines from the grayscale image (table lines, separators: solid, dashed
 * or dotted, horizontal and vertical). Otherwise text recognition pulls such lines into the text line
 * next to them: it misreads characters ("2031" instead of "2.31"), returns rows of dots as text and the line is measured
 * too tall. A line is a long run of thin pixels with free space above and below it; text
 * does not meet that (the letters stand directly above the baseline).
 * o: { minLen, minLenV, maxThick, gap } in pixels. Returns the number of removed runs.
 */
export function removeRules(G, o) {
  const { g, width: W, height: H } = G;
  // Faint lines count too (dotted lines are often only light gray in a scan): everything that is visibly darker
  // than the background.
  const T = o.ink || 225;
  let removed = 0;
  // along: direction of the line, across: perpendicular to it. Index = a * sa + b * sb.
  const pass = (na, nb, sa, sb, minLen) => {
    // Thin: the stroke across the line through this point is at most maxThick long.
    const thin = new Uint8Array(W * H);
    for (let a = 0; a < na; a++) {
      let b = 0;
      while (b < nb) {
        if (g[a * sa + b * sb] >= T) { b++; continue; }
        let e = b; while (e < nb && g[a * sa + e * sb] < T) e++;
        if (e - b <= o.maxThick) for (let k = b; k < e; k++) thin[a * sa + k * sb] = 1;
        b = e;
      }
    }
    const far = o.maxThick + 3;
    const inkShare = (b, a0, a1) => { if (b < 0 || b >= nb) return 0; let c = 0; for (let a = a0; a < a1; a++) if (g[a * sa + b * sb] < T) c++; return c / (a1 - a0); };
    // The band around the run: the rows across the line in which something lies along the run. A line is
    // a narrow band that becomes free on both sides within far and consists only of thin points.
    // Text does not meet that: above the baseline and below the top edge are the letters (higher than far for normal
    // text), and for small text the band contains the stems of the letters (not thin).
    const isRule = (b, a0, a1) => {
      let lo = b; let hi = b;
      for (let d = 1; ; d++) { if (inkShare(b - d, a0, a1) < 0.1) break; if (d > far) return null; lo = b - d; }
      for (let d = 1; ; d++) { if (inkShare(b + d, a0, a1) < 0.1) break; if (d > far) return null; hi = b + d; }
      let ink = 0; let thick = 0;
      for (let q = lo; q <= hi; q++) for (let a = a0; a < a1; a++) { const i = a * sa + q * sb; if (g[i] < T) { ink++; if (!thin[i]) thick++; } }
      return thick <= ink * 0.1 ? [lo, hi] : null;
    };
    const runs = [];
    for (let b = 0; b < nb; b++) {
      let a = 0;
      while (a < na) {
        if (!thin[a * sa + b * sb]) { a++; continue; }
        const a0 = a; let last = a; let n = 0;
        while (a < na && a - last <= o.gap) { if (thin[a * sa + b * sb]) { last = a; n++; } a++; }
        const a1 = last + 1;
        if (a1 - a0 >= minLen && n >= (a1 - a0) * 0.25) { const band = isRule(b, a0, a1); if (band) runs.push([a0, a1, band[0], band[1]]); }
        a = a1;
      }
    }
    // Clear the whole band along the run: this also removes the short ends of a slightly slanted line
    // (in its last row it is shorter than minLen) and its gray fringe.
    for (const [a0, a1, lo, hi] of runs) {
      for (let q = Math.max(0, lo - 2); q <= Math.min(nb - 1, hi + 2); q++) {
        const inBand = q >= lo && q <= hi;
        for (let a = a0; a < a1; a++) { const i = a * sa + q * sb; if ((inBand && thin[i]) || g[i] >= T) g[i] = 255; }
      }
    }
    removed += runs.length;
  };
  pass(W, H, 1, W, o.minLen);
  pass(H, W, W, 1, o.minLenV || o.minLen * 3);
  return removed;
}

const clip =(G, r) => [Math.max(0, Math.floor(r[0])), Math.max(0, Math.floor(r[1])), Math.min(G.width, Math.ceil(r[2])), Math.min(G.height, Math.ceil(r[3]))];

/** Connected text areas in a rectangle: [{ x0, y0, x1, y1 (exclusive), area }]. */
export function components(G, rect) {
  const [x0, y0, x1, y1] = clip(G, rect);
  const w = x1 - x0; const h = y1 - y0;
  if (w < 1 || h < 1) return [];
  const seen = new Uint8Array(w * h); const out = [];
  const ink = (x, y) => G.g[(y0 + y) * G.width + x0 + x] < INK;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (seen[y * w + x] || !ink(x, y)) continue;
    const c = { x0: x, y0: y, x1: x + 1, y1: y + 1, area: 0 };
    const stack = [y * w + x]; seen[y * w + x] = 1;
    while (stack.length) {
      const k = stack.pop(); const px = k % w; const py = (k - px) / w;
      c.area++;
      if (px < c.x0) c.x0 = px; if (px + 1 > c.x1) c.x1 = px + 1; if (py < c.y0) c.y0 = py; if (py + 1 > c.y1) c.y1 = py + 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = px + dx; const qy = py + dy;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const q = qy * w + qx;
        if (!seen[q] && ink(qx, qy)) { seen[q] = 1; stack.push(q); }
      }
    }
    out.push({ x0: c.x0 + x0, y0: c.y0 + y0, x1: c.x1 + x0, y1: c.y1 + y0, area: c.area });
  }
  return out;
}

/**
 * Is a text area a bullet? Returns '•' (dot), '◦' (circle), '▪' (square) or null.
 * Bullets are small, roughly round and float above the baseline; a letter "o" sits on it.
 * base: baseline (pixel row), s: font size in pixels.
 */
export function bulletKind(G, c, base, s) {
  const bw = c.x1 - c.x0; const bh = c.y1 - c.y0;
  if (bw < 0.1 * s || bh < 0.1 * s || bw > 0.6 * s || bh > 0.6 * s) return null;
  const ar = bw / bh;
  if (ar < 0.7 || ar > 1.45) return null;
  if (c.y1 > base - 0.05 * s || c.y0 < base - 0.9 * s) return null;
  // Actual text pixels in the box (the area c.area can be incomplete for circles).
  let n = 0; let mid = 0; let midN = 0; let cor = 0; let corN = 0;
  for (let y = c.y0; y < c.y1; y++) for (let x = c.x0; x < c.x1; x++) {
    const ink = G.g[y * G.width + x] < INK;
    if (ink) n++;
    const fx = (x - c.x0 + 0.5) / bw; const fy = (y - c.y0 + 0.5) / bh;
    if (fx > 0.35 && fx < 0.65 && fy > 0.35 && fy < 0.65) { midN++; if (ink) mid++; }
    // Corners: filled for a square, empty for a dot.
    if ((fx < 0.2 || fx > 0.8) && (fy < 0.2 || fy > 0.8)) { corN++; if (ink) cor++; }
  }
  const fill = n / (bw * bh);
  const center = midN ? mid / midN : 1;
  const corners = corN ? cor / corN : 0;
  if (center < 0.3 && fill > 0.2 && fill < 0.75) return '◦';
  if (center < 0.5) return null;
  if (corners >= 0.7 && fill >= 0.85) return '▪';
  if (fill >= 0.55) return '•';
  return null;
}

/** Bullet in an area (exactly one matching area), otherwise null. */
export function findBullet(G, rect, base, s) {
  const cs = components(G, rect).filter((c) => c.area > 2);
  if (cs.length !== 1) return null;
  const kind = bulletKind(G, cs[0], base, s);
  return kind ? { kind, box: [cs[0].x0, cs[0].y0, cs[0].x1, cs[0].y1] } : null;
}

/** Tight box around the text in a rectangle (text recognition boxes are often too large), otherwise null. */
export function inkBox(G, rect) {
  const [x0, y0, x1, y1] = clip(G, rect);
  let a = x1; let b = y1; let c = -1; let d = -1;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (G.g[y * G.width + x] >= INK) continue;
    if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y;
  }
  return c < 0 ? null : [a, b, c + 1, d + 1];
}

/**
 * Solid blocks are not text: a logo, a colored square or a bar next to a word is sometimes read as a character ("1", "l")
 * or as part of the word beside it. Looks at the original pixels (in the prepared picture such an area is only an outline):
 * what differs clearly from the background around the word box, split at wide gaps; parts that are almost completely
 * filled and wider than half the text height h are left out. pixels: RGBA picture in the coordinates of G.
 * Returns the box of the rest (its ink in G), or null if nothing is left.
 */
export function trimSolid(G, pixels, box, h) {
  if (!pixels) return box;
  const W = pixels.width; const H = pixels.height; const d = pixels.data;
  const x0 = Math.max(0, Math.floor(box[0])); const y0 = Math.max(0, Math.floor(box[1]));
  const x1 = Math.min(W, Math.ceil(box[2])); const y1 = Math.min(H, Math.ceil(box[3]));
  const w = x1 - x0; const bh = y1 - y0;
  if (w < 2 || bh < 4 || !(h > 0)) return box;
  // Background: median color of a frame just outside the box.
  const ring = [[], [], []];
  const add = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const p = (y * W + x) * 4; ring[0].push(d[p]); ring[1].push(d[p + 1]); ring[2].push(d[p + 2]); };
  for (let x = x0 - 3; x < x1 + 3; x += 2) { add(x, y0 - 3); add(x, y1 + 2); }
  for (let y = y0 - 3; y < y1 + 3; y += 2) { add(x0 - 3, y); add(x1 + 2, y); }
  if (!ring[0].length) return box;
  const bg = ring.map((a) => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; });
  const col = new Int32Array(w);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const p = (y * W + x) * 4;
    if (Math.max(Math.abs(d[p] - bg[0]), Math.abs(d[p + 1] - bg[1]), Math.abs(d[p + 2] - bg[2])) > 60) col[x - x0]++;
  }
  const parts = []; let start = -1; let last = -1; const gap = Math.max(2, h * 0.25);
  for (let x = 0; x < w; x++) {
    if (!col[x]) continue;
    if (start < 0) start = x;
    else if (x - last - 1 >= gap) { parts.push([start, last + 1]); start = x; }
    last = x;
  }
  if (start >= 0) parts.push([start, last + 1]);
  // Solid: filled almost completely, and with one color (text with an outline or a shadow fills its box too, but with
  // the color of its letters and the color of the effect).
  const oneColor = ([a, b]) => {
    const cs = [];
    for (let y = y0; y < y1; y += 2) for (let x = x0 + a; x < x0 + b; x += 2) {
      const p = (y * W + x) * 4;
      if (Math.max(Math.abs(d[p] - bg[0]), Math.abs(d[p + 1] - bg[1]), Math.abs(d[p + 2] - bg[2])) > 60) cs.push([d[p], d[p + 1], d[p + 2]]);
    }
    if (!cs.length) return true;
    const m = [0, 1, 2].map((ch) => { const v = cs.map((c) => c[ch]).sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; });
    return cs.filter((c) => Math.hypot(c[0] - m[0], c[1] - m[1], c[2] - m[2]) < 60).length > cs.length * 0.85;
  };
  const solid = ([a, b]) => { let ink = 0; for (let x = a; x < b; x++) ink += col[x]; return b - a > h * 0.5 && ink / ((b - a) * bh) > 0.8 && oneColor([a, b]); };
  const keep = parts.filter((p) => !solid(p));
  if (!keep.length) return null;
  if (keep.length === parts.length) return box;
  return inkBox(G, [x0 + keep[0][0], y0, x0 + keep[keep.length - 1][1], y1]);
}

/**
 * Is the recognized "+" actually a "±"? Then there are two horizontal strokes (crossbar of the plus and the
 * stroke on the baseline), for a plus only one. Counts groups of wide rows; this also works when the
 * gap between the plus and the stroke blurs at screen resolution.
 */
export function isPlusMinus(G, box, base, s) {
  const [x0, y0, x1, y1] = clip(G, [box[0], box[1] - 0.05 * s, box[2], Math.max(box[3], base + 0.12 * s)]);
  const w = x1 - x0;
  if (w < 3 || y1 - y0 < 4) return false;
  const rows = [];
  for (let y = y0; y < y1; y++) { let n = 0; for (let x = x0; x < x1; x++) if (G.g[y * G.width + x] < INK) n++; rows.push(n); }
  const max = Math.max(...rows);
  if (max < 0.5 * w) return false;
  const groups = [];
  rows.forEach((n, k) => {
    if (n < 0.6 * max) return;
    const g = groups[groups.length - 1];
    if (g && g.end === k - 1) g.end = k; else groups.push({ start: k, end: k });
  });
  if (groups.length !== 2) return false;
  const [top, bar] = groups;
  // The lower stroke lies on the baseline (not below it like an underline) and is thin.
  if (y0 + bar.end + 1 > base + 0.08 * s || bar.end - bar.start + 1 > 0.16 * s) return false;
  // Between the strokes only the vertical stroke of the plus (narrow).
  const between = rows.slice(top.end + 1, bar.start);
  return between.length > 0 && Math.max(...between) <= 0.45 * max;
}

/**
 * Period or comma (colon or semicolon)? The comma reaches below the baseline.
 * Returns the correct character or null if it cannot be decided.
 */
export function stopKind(G, box, base, s, ch) {
  const cs = components(G, [box[0] - 1, base - 0.6 * s, box[2] + 1, base + 0.45 * s])
    .filter((c) => c.area > 1 && (c.x0 + c.x1) / 2 >= box[0] - 1 && (c.x0 + c.x1) / 2 <= box[2] + 1 && c.y1 > base - 0.3 * s);
  if (!cs.length) return null;
  const low = cs.reduce((m, c) => (c.y1 > m.y1 ? c : m));
  if (low.x1 - low.x0 > 0.35 * s) return null;
  const below = low.y1 - base;
  // Only switch for a clear shape: a comma is taller than wide and reaches clearly below the baseline.
  const tallish = low.y1 - low.y0 >= 1.3 * (low.x1 - low.x0);
  const comma = below >= 0.1 * s && tallish; const stop = below <= 0.03 * s && !tallish;
  if (ch === ',' && stop) return '.';
  if (ch === '.' && comma) return ',';
  if (ch === ';' && stop) return ':';
  if (ch === ':' && comma) return ';';
  return null;
}

const small = (c, s) => c.x1 - c.x0 <= 0.24 * s && c.y1 - c.y0 <= 0.24 * s && c.area > 1;

/** Is there a separate dot above the character (i or j instead of 1 or l)? */
// Search for areas in a larger neighborhood so parts of neighboring letters (e.g. the bar of a T above
// the following a) do not appear as small dots.
const around = (G, box, base, s) => components(G, [box[0] - 0.35 * s, box[1] - 0.4 * s, box[2] + 0.35 * s, base + 0.05 * s]);
const centerIn = (c, box, tol) => (c.x0 + c.x1) / 2 >= box[0] - tol && (c.x0 + c.x1) / 2 <= box[2] + tol;

/** Is there a separate dot above the character (i instead of 1 or l)? */
export function hasDot(G, box, base, s) {
  const cs = around(G, box, base, s).filter((c) => centerIn(c, box, 1) && c.y1 > box[1] - 0.3 * s);
  if (cs.length !== 2) return false;
  const [top, stem] = cs[0].y0 < cs[1].y0 ? cs : [cs[1], cs[0]];
  return small(top, s) && top.y1 < stem.y0 && stem.y1 - stem.y0 > 0.3 * s && stem.y1 > base - 0.1 * s;
}

/** Two dots above an a, o or u (an umlaut that text recognition missed)? */
export function hasUmlaut(G, box, base, s) {
  // The dots lie above the letter, often already inside the text recognition box. We are looking for a
  // letter above which exactly two dots sit side by side (with "ii" each i has only one).
  const cs = around(G, box, base, s).filter((c) => centerIn(c, box, 0.04 * s));
  const bodies = cs.filter((c) => !small(c, s) && c.y1 > base - 0.15 * s);
  return bodies.some((body) => {
    const dots = cs.filter((c) => small(c, s) && c.y1 <= body.y0 + 1 && c.y0 >= body.y0 - 0.35 * s && centerIn(c, [body.x0, 0, body.x1, 0], 1));
    if (dots.length !== 2) return false;
    const [a, b] = dots[0].x0 < dots[1].x0 ? dots : [dots[1], dots[0]];
    return b.x0 >= a.x1 && Math.abs((a.y0 + a.y1) - (b.y0 + b.y1)) / 2 <= 0.08 * s;
  });
}

/** Stroke width of the text in a rectangle (median of the horizontal runs), in pixels. */
export function strokeWidth(G, rect) {
  const [x0, y0, x1, y1] = clip(G, rect);
  const runs = [];
  for (let y = y0; y < y1; y++) {
    let run = 0;
    for (let x = x0; x <= x1; x++) {
      const ink = x < x1 && G.g[y * G.width + x] < INK;
      if (ink) run++; else if (run) { runs.push(run); run = 0; }
    }
  }
  if (runs.length < 5) return 0;
  runs.sort((a, b) => a - b);
  return runs[Math.floor(runs.length / 2)];
}

const MARKER = /^(\d{1,2}[.)]|[a-zA-Z][.)]|[ivxIVX]{1,4}[.)]|[-–—•◦▪])$/;
/** Is the first word of a line a bullet or a number ("1.", "a)", "-")? */
export const isMarker = (text) => MARKER.test(text);

/**
 * Combines lines into paragraphs the way one would read them. Bullet points and numbers form their
 * own paragraph so they stay unchanged when editing and wrapped lines stay aligned.
 * lines: [{ x0, x1, base, size (pixels), bold, marker (the character only), list (text after a marker),
 *           n (number of words), first (width of the first word), lower (starts with a lowercase letter) }].
 * Returns groups of line indices.
 *
 * Lines that merely sit below each other are not yet a paragraph: table rows, number columns and addresses
 * stay one line each (otherwise they would run together into running text when edited). Only wrapped
 * running text is joined, i.e. when the first word of the lower line would no longer have fit on the line above:
 * 1. The lower line starts with a lowercase letter (a new entry starts with a capital or a number), and its
 *    first word would not have fit on the upper line within the width of the group.
 * 2. It starts with a capital, but the column has a text width confirmed by 1., and the upper line reaches
 *    up to it.
 * The upper line needs at least three words for this. Without the details n/first/lower, only the position counts.
 */
export function groupParagraphs(lines) {
  const order = lines.map((l, k) => k).sort((a, b) => lines[a].base - lines[b].base || lines[a].x0 - lines[b].x0);
  const pars = [];
  const prev = new Array(lines.length).fill(-1); const parOf = new Array(lines.length).fill(-1);
  for (const k of order) {
    const L = lines[k];
    let join = null;
    // A bullet point always starts a new paragraph.
    if (!L.marker && !L.list) {
      // Nearest line above that overlaps horizontally with this one.
      let best = null;
      for (const p of pars) {
        if (p.marker) continue;
        const q = lines[p.lines[p.lines.length - 1]];
        if (q.base >= L.base - 0.3 * L.size) continue;
        if (Math.min(q.x1, L.x1) - Math.max(q.x0, L.x0) <= 0) continue;
        if (!best || q.base > lines[best.lines[best.lines.length - 1]].base) best = p;
      }
      // Another line lying in between separates the paragraphs.
      if (best) {
        const q = lines[best.lines[best.lines.length - 1]];
        const between = order.some((j) => j !== k && lines[j].base > q.base + 0.3 * L.size && lines[j].base < L.base - 0.3 * L.size && Math.min(lines[j].x1, L.x1) - Math.max(lines[j].x0, L.x0) > 0);
        const gap = L.base - q.base;
        const pitchOk = best.lines.length > 1 ? Math.abs(gap - best.pitch) <= 0.22 * best.pitch : gap >= 0.85 * L.size && gap <= 1.75 * L.size;
        const sizeOk = Math.abs(L.size - best.size) <= 0.15 * best.size;
        // Aligned with the text above; for lists also aligned with the bullet (without indent).
        // A first line with an indent is allowed.
        const leftOk = Math.abs(L.x0 - best.left) <= 0.9 * L.size || (best.markerX !== undefined && Math.abs(L.x0 - best.markerX) <= 0.6 * L.size)
          || (best.lines.length === 1 && !best.list && L.x0 < best.left && best.left - L.x0 <= 3 * L.size);
        if (!between && pitchOk && sizeOk && leftOk && !!L.bold === !!best.bold) join = best;
      }
    }
    if (join) {
      const q = lines[join.lines[join.lines.length - 1]];
      if (join.lines.length === 1) { join.pitch = L.base - q.base; join.left = Math.min(join.left, L.x0); }
      prev[k] = join.lines[join.lines.length - 1]; parOf[k] = pars.indexOf(join);
      join.lines.push(k);
    } else { parOf[k] = pars.length; pars.push({ lines: [k], size: L.size, left: L.x0, bold: L.bold, list: !!L.list || !!L.marker, marker: !!L.marker, markerX: L.markerX, pitch: 0 }); }
  }

  // From the groups by position, keep only the transitions that are a line break in running text.
  const link = new Array(lines.length).fill(false);
  const widest = pars.map((p) => Math.max(...p.lines.map((i) => lines[i].x1)));
  const noRoom = (q, L, M) => q.x1 + 0.28 * L.size + L.first > M;
  const samples = [];
  for (const k of order) {
    if (prev[k] < 0) continue;
    const q = lines[prev[k]]; const L = lines[k];
    if (L.first === undefined || q.n === undefined) { link[k] = true; continue; }
    if (q.n >= 3 && L.lower && noRoom(q, L, widest[parOf[k]])) { link[k] = true; samples.push({ left: pars[parOf[k]].left, x1: q.x1, base: q.base }); }
  }
  for (const k of order) {
    if (prev[k] < 0 || link[k]) continue;
    const q = lines[prev[k]]; const L = lines[k];
    if (q.n < 3) continue;
    // Text width of the column: the nearest confirmed lines with the same left edge.
    const near = samples.filter((s) => Math.abs(s.left - pars[parOf[k]].left) <= 3 * L.size).sort((a, b) => Math.abs(a.base - q.base) - Math.abs(b.base - q.base)).slice(0, 4);
    if (near.length && noRoom(q, L, Math.max(...near.map((s) => s.x1)))) link[k] = true;
  }
  const groups = []; const groupOf = new Array(lines.length).fill(-1);
  for (const k of order) {
    if (link[k] && groupOf[prev[k]] >= 0) { groupOf[k] = groupOf[prev[k]]; groups[groupOf[k]].push(k); }
    else { groupOf[k] = groups.length; groups.push([k]); }
  }
  return groups;
}

/**
 * Columns with a narrow gap (newspapers): text recognition often reads a line across both columns. A gap between two
 * words that is clearly wider than a space and lies at the same place in at least three neighboring lines (counting the
 * wide gaps where lines were already split) is the space between two columns: the lines are split there.
 * segs: lines (arrays of words with box) with their font size s0 and the number of their recognized line;
 * wide: the gaps where lines were already split ({ line, a, b, yc, s0 }).
 */
export function splitAtGutters(segs, wide = []) {
  const gaps = [];
  segs.forEach((ws, si) => {
    const s0 = ws.s0 || 1;
    const yc = (ws[0].box[1] + ws[0].box[3]) / 2;
    for (let k = 1; k < ws.length; k++) {
      const a = ws[k - 1].box[2]; const b = ws[k].box[0];
      if (b - a > 0.4 * s0) gaps.push({ si, k, a, b, yc, s0, line: ws.line ?? `s${si}` });
    }
  });
  const split = new Set();
  for (const g of gaps) {
    // Gaps of other lines nearby (a few lines up or down) that overlap this one.
    const lines = new Set([g.line]);
    for (const o of [...gaps, ...wide]) if (o.line !== g.line && Math.abs(o.yc - g.yc) < 6 * g.s0 && Math.min(o.b, g.b) - Math.max(o.a, g.a) > 0.2 * g.s0) lines.add(o.line);
    if (lines.size >= 3) split.add(`${g.si}:${g.k}`);
  }
  if (!split.size) return;
  const out = [];
  segs.forEach((ws, si) => {
    let cur = [ws[0]];
    for (let k = 1; k < ws.length; k++) {
      if (split.has(`${si}:${k}`)) { Object.assign(cur, { s0: ws.s0, line: ws.line }); out.push(cur); cur = []; }
      cur.push(ws[k]);
    }
    Object.assign(cur, { s0: ws.s0, line: ws.line }); out.push(cur);
  });
  segs.splice(0, segs.length, ...out);
}

/**
 * Large dark areas that no reliably read word covers: very large headings (posters, flyers), which text recognition
 * misses on the picture enlarged for small text. G: grayscale picture (dark text on light), boxes: [x0, y0, x1, y1] of
 * the words read, minH: smallest height in pixels. Letters and words of one heading line are joined across gaps of up
 * to 0.9 times that height (read together, the words give each other context: "im" instead of "Im"). Areas that are
 * almost empty or almost full (thin lines, photos, solid shapes) are left out.
 * Returns boxes [x0, y0, x1, y1], largest first.
 */
export function largeUnread(G, boxes, minH) {
  const W = G.width; const H = G.height;
  const cell = Math.max(4, Math.round(minH / 10));
  const cw = Math.ceil(W / cell); const ch = Math.ceil(H / cell);
  const dark = new Uint16Array(cw * ch);
  for (let y = 0; y < H; y++) {
    const row = y * W; const cr = ((y / cell) | 0) * cw;
    for (let x = 0; x < W; x++) if (G.g[row + x] < 128) dark[cr + ((x / cell) | 0)]++;
  }
  const ink = new Uint8Array(cw * ch);
  const need = Math.max(2, cell * cell * 0.04);
  for (let k = 0; k < ink.length; k++) if (dark[k] >= need) ink[k] = 1;
  // Cells filled to more than half: a heading has gaps between and inside its letters, a solid shape hardly any.
  const full = (k) => dark[k] > cell * cell * 0.5;
  // Cells of the words already read (with a margin of a fifth of their height) do not count.
  for (const b of boxes) {
    const m = (b[3] - b[1]) * 0.2;
    const x0 = Math.max(0, Math.floor((b[0] - m) / cell)); const x1 = Math.min(cw - 1, Math.floor((b[2] + m) / cell));
    const y0 = Math.max(0, Math.floor((b[1] - m) / cell)); const y1 = Math.min(ch - 1, Math.floor((b[3] + m) / cell));
    for (let cy = y0; cy <= y1; cy++) ink.fill(0, cy * cw + x0, cy * cw + x1 + 1);
  }
  const gx = Math.max(1, Math.ceil((minH * 0.9) / cell)); const gy = 1;
  const seen = new Uint8Array(cw * ch); const out = [];
  for (let k = 0; k < ink.length; k++) {
    if (!ink[k] || seen[k]) continue;
    const stack = [k]; seen[k] = 1;
    let x0 = cw; let y0 = ch; let x1 = -1; let y1 = -1; let n = 0; let nFull = 0;
    while (stack.length) {
      const q = stack.pop(); const qx = q % cw; const qy = (q / cw) | 0;
      n++; if (full(q)) nFull++;
      if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
      for (let dy = -gy; dy <= gy; dy++) {
        const yy = qy + dy;
        if (yy < 0 || yy >= ch) continue;
        for (let dx = -gx; dx <= gx; dx++) {
          const xx = qx + dx;
          if (xx < 0 || xx >= cw) continue;
          const r = yy * cw + xx;
          if (ink[r] && !seen[r]) { seen[r] = 1; stack.push(r); }
        }
      }
    }
    const bw = (x1 - x0 + 1) * cell; const bh = (y1 - y0 + 1) * cell;
    const cells = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (bh >= minH && bw >= minH * 0.5 && n / cells >= 0.1 && nFull / cells <= 0.8) out.push([x0 * cell, y0 * cell, Math.min(W, (x1 + 1) * cell), Math.min(H, (y1 + 1) * cell)]);
  }
  return out.sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
}

/**
 * Black and white picture of a heading cut out of a page (see readLarge in scan.js), for reading: the background comes
 * from the edge of the cut-out (margin pixels), per column from the top and the bottom edge, so a gradient runs through;
 * text is what differs clearly from it, lighter or darker (Otsu threshold of the color distance). img: RGBA. Returns
 * { g, width, height } (text 0, background 255), or null if nothing stands out.
 */
export function headingMask(img, margin) {
  const W = img.width; const H = img.height; const d = img.data;
  const { px } = edgeBackground(img, margin);
  const dist = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) dist[k] = Math.hypot(d[k * 4] - px[k * 3], d[k * 4 + 1] - px[k * 3 + 1], d[k * 4 + 2] - px[k * 3 + 2]);
  // Otsu threshold on the distances (0 to 442), in steps of 2. When text and background lie clearly apart, every step in
  // the gap between them separates equally well: the middle of the gap is taken.
  const hist = new Float64Array(222);
  for (const v of dist) hist[Math.min(221, Math.floor(v / 2))]++;
  const n = dist.length; let sum = 0; for (let k = 0; k < 222; k++) sum += k * hist[k];
  const between = new Float64Array(222); const means = [];
  let wB = 0; let sB = 0; let best = -1;
  for (let k = 0; k < 222; k++) {
    wB += hist[k]; sB += k * hist[k];
    const wF = n - wB;
    if (!wB || !wF) continue;
    const mB = sB / wB; const mF = (sum - sB) / wF;
    between[k] = wB * wF * (mB - mF) * (mB - mF); means[k] = [mB, mF];
    if (between[k] > best) best = between[k];
  }
  if (best <= 0) return null;
  const peak = []; for (let k = 0; k < 222; k++) if (between[k] >= best * 0.999999) peak.push(k);
  const thr = Math.round((peak[0] + peak[peak.length - 1]) / 2);
  const cut = (thr + 1) * 2;
  // Text must stand out clearly from the background (the mean distances of both sides).
  const [mB, mF] = means[thr] || [0, 0];
  if ((mF - mB) * 2 < 40) return null;
  const g = new Uint8ClampedArray(W * H);
  for (let k = 0; k < g.length; k++) g[k] = dist[k] > cut ? 0 : 255;
  return { g, width: W, height: H };
}

/**
 * Word boxes of a line read by the AI package (see lineWords in aitext.js), fitted to the ink of G: the recognition
 * only knows roughly where along the line each letter was read (steps of a few pixels) and gives the height of the whole
 * line box, so a box can take a letter of the next word, cut off one of its own or reach into the lines above and below,
 * which misleads the font comparison. First the height: the band of rows with ink around the fullest row in the middle
 * half of the box (gaps up to an eighth of the box are bridged, for the dots of an "i" or "ä"); then, within that band,
 * each border between two words moves to the emptiest column between their letters, and each box shrinks to the columns
 * with ink. words: one line, in reading order, boxes in pixels of G. Changes them in place.
 */
export function fitWordsToInk(G, words) {
  if (!words.length) return words;
  const W = G.width;
  const y0 = Math.max(0, Math.floor(Math.min(...words.map((w) => w.bbox.y0)))); const y1 = Math.min(G.height, Math.ceil(Math.max(...words.map((w) => w.bbox.y1))));
  const x0 = Math.max(0, Math.floor(Math.min(...words.map((w) => w.bbox.x0)))); const x1 = Math.min(W, Math.ceil(Math.max(...words.map((w) => w.bbox.x1))));
  if (x1 - x0 < 2 || y1 - y0 < 2) return words;
  const rows = new Int32Array(y1 - y0);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (G.g[y * W + x] < 128) rows[y - y0]++;
  const lo = Math.floor(rows.length / 4); const hi = Math.max(lo + 1, Math.ceil((rows.length * 3) / 4));
  let peak = lo; for (let k = lo; k < hi; k++) if (rows[k] > rows[peak]) peak = k;
  if (!rows[peak]) return words;
  const gap = Math.max(1, Math.round(rows.length / 8)); const min = Math.max(1, rows[peak] * 0.02);
  let top = peak; let bottom = peak;
  for (let k = peak, miss = 0; k >= 0 && miss <= gap; k--) { if (rows[k] >= min) { top = k; miss = 0; } else miss++; }
  for (let k = peak, miss = 0; k < rows.length && miss <= gap; k++) { if (rows[k] >= min) { bottom = k; miss = 0; } else miss++; }
  const col = new Int32Array(x1 - x0);
  for (let y = y0 + top; y <= y0 + bottom; y++) for (let x = x0; x < x1; x++) if (G.g[y * W + x] < 128) col[x - x0]++;
  const centers = (w) => (w.symbols?.length ? w.symbols.map((y) => (y.bbox.x0 + y.bbox.x1) / 2) : [(w.bbox.x0 + w.bbox.x1) / 2]);
  for (let i = 0; i + 1 < words.length; i++) {
    const a = Math.max(...centers(words[i])); const b = Math.min(...centers(words[i + 1]));
    if (!(b > a)) continue;
    // The emptiest column between the last letter of one word and the first of the next (the middle of an empty stretch).
    let best = -1; let bv = Infinity; let run = 0;
    for (let x = Math.ceil(a); x <= Math.floor(b); x++) {
      const v = x >= x0 && x < x1 ? col[x - x0] : 0;
      if (v < bv) { bv = v; best = x; run = 1; } else if (v === bv && best + run === x) run++;
    }
    if (best < 0) continue;
    const cut = best + Math.floor(run / 2);
    words[i].bbox.x1 = cut; words[i + 1].bbox.x0 = cut;
  }
  for (const w of words) {
    let a = Math.max(x0, Math.floor(w.bbox.x0)); let b = Math.min(x1, Math.ceil(w.bbox.x1));
    while (a < b && !col[a - x0]) a++;
    while (b > a && !col[b - 1 - x0]) b--;
    if (b > a) { w.bbox.x0 = a; w.bbox.x1 = b; }
    w.bbox.y0 = y0 + top; w.bbox.y1 = y0 + bottom + 1;
  }
  return words;
}

/**
 * The background of a cut-out at each pixel (see headingMask): per column the color of the top and of the bottom edge
 * (median over the edge rows and the neighboring columns), in between interpolated. Returns { px: Float64Array of RGB
 * per pixel, calm: share of the edge pixels that are close to it (a photo behind the text gives a low share) }.
 */
export function edgeBackground(img, margin) {
  const W = img.width; const H = img.height; const d = img.data;
  const band = Math.max(1, Math.min(Math.floor(H / 4), Math.round(margin * 0.6)));
  const win = Math.max(2, Math.round(H / 2));
  const med = (a) => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; };
  const edge = (y0, y1) => {
    const cols = [];
    for (let x = 0; x < W; x++) {
      const r = []; const g = []; const b = [];
      for (let xx = Math.max(0, x - win); xx <= Math.min(W - 1, x + win); xx += Math.max(1, Math.floor(win / 4))) {
        for (let y = y0; y < y1; y += Math.max(1, Math.floor((y1 - y0) / 3))) { const p = (y * W + xx) * 4; r.push(d[p]); g.push(d[p + 1]); b.push(d[p + 2]); }
      }
      cols.push([med(r), med(g), med(b)]);
    }
    return cols;
  };
  const top = edge(0, band); const bottom = edge(H - band, H);
  const px = new Float64Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    const t = H > 1 ? y / (H - 1) : 0;
    for (let x = 0; x < W; x++) {
      const a = top[x]; const c = bottom[x]; const q = (y * W + x) * 3;
      px[q] = a[0] + (c[0] - a[0]) * t; px[q + 1] = a[1] + (c[1] - a[1]) * t; px[q + 2] = a[2] + (c[2] - a[2]) * t;
    }
  }
  let n = 0; let ok = 0;
  for (const y of [0, H - 1]) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4; const q = (y * W + x) * 3; n++;
      if (Math.hypot(d[p] - px[q], d[p + 1] - px[q + 1], d[p + 2] - px[q + 2]) < 30) ok++;
    }
  }
  return { px, calm: n ? ok / n : 0 };
}

/**
 * Black and white pictures of a cut-out, one per color of its text (see inkColors in effects.js), for text with an
 * outline or a shadow: all that differs from the background (headingMask, and G of the first reading) joins the letters
 * with their outline or shadow into blobs that cannot be read. With only the pixels of one color, the letters stand
 * apart again. Soft edges get gray. Returns [] if the text has only one color (or shades of one, see distinctColors) or
 * the background is not calm (a photo).
 * source { img, margin }: the same cut-out larger, to find the colors in (a thin outline made smaller for reading has
 * hardly a pixel of its own color left).
 */
export function colorMasks(img, margin, source = null) {
  const W = img.width; const H = img.height; const d = img.data;
  const src = source || { img, margin };
  const { px, calm } = edgeBackground(src.img, src.margin);
  if (calm < 0.7) return [];
  const n = src.img.width * src.img.height;
  const mean = [0, 1, 2].map((ch) => { let s = 0; for (let k = ch; k < px.length; k += 3) s += px[k]; return s / n; });
  const colors = inkColors({ img: src.img, x0: 0, y0: 0, w: src.img.width, h: src.img.height }, { px, mean });
  if (colors.length < 2 || !distinctColors(colors)) return [];
  const dist = (c, r, g, b) => Math.hypot(r - c[0], g - c[1], b - c[2]);
  return colors.map((c) => {
    // Up to half the way to the nearest other color or to the background: the pixel has this color.
    const others = colors.filter((o) => o !== c).map((o) => dist(c, ...o));
    const reach = 0.5 * Math.min(...others, dist(c, ...mean));
    const g = new Uint8ClampedArray(W * H);
    for (let k = 0; k < W * H; k++) {
      const v = dist(c, d[k * 4], d[k * 4 + 1], d[k * 4 + 2]);
      g[k] = v <= reach * 0.6 ? 0 : v >= reach ? 255 : Math.round(((v - reach * 0.6) / (reach * 0.4)) * 255);
    }
    return { g, width: W, height: H, color: c };
  });
}
