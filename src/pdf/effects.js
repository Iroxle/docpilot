// Effects of text in an image: a drop shadow (an offset, usually darker copy of the letters) and an outline (a band of
// another color around the letters). Found from the pixels, so that changed text can be set with the same effects.
// Pure calculation, no DOM. img: { data: RGBA, width, height }; rects: word boxes of one paragraph in pixels.

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const med = (a) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** Effects are only looked for in text at least this many pixels high: smaller text has no room for them. */
export const MIN_HEIGHT = 14;

/**
 * The shadow and the outline of the text in the rectangles, or null for each: { text, shadow: { dx, dy, color },
 * outline: { width, color }, area } with offsets and width in pixels and colors 0-255. text: the color of the letters
 * (with an outline, the color of the text alone is not the average of everything dark or light); area { x0, y0, w, h,
 * mask }: the pixels of the effects, so that they can be removed with the letters (only if there is an effect).
 *
 * How: the background around the paragraph (a plane through the pixels on the border of the area, so gradients work),
 * the colors that differ clearly from it (clusters of pixels inside areas of one color), and for each of these colors
 * the test whether the others are explained when it is the color of the letters: a band on all sides of the letters
 * is an outline; what is left must be an offset copy of the letters (with their outline) to count as a shadow.
 */
export function detectEffects(img, rects) {
  const none = { text: null, shadow: null, outline: null };
  if (!rects.length) return none;
  const hs = rects.map((r) => r[3] - r[1]).sort((a, b) => a - b);
  const hgt = hs[Math.floor(hs.length / 2)];
  if (!(hgt >= MIN_HEIGHT)) return none;
  const reach = Math.max(3, Math.ceil(hgt * 0.3));
  const W = img.width; const H = img.height;
  const x0 = Math.max(0, Math.floor(Math.min(...rects.map((r) => r[0])) - reach)); const y0 = Math.max(0, Math.floor(Math.min(...rects.map((r) => r[1])) - reach));
  const x1 = Math.min(W, Math.ceil(Math.max(...rects.map((r) => r[2])) + reach)); const y1 = Math.min(H, Math.ceil(Math.max(...rects.map((r) => r[3])) + reach));
  const w = x1 - x0; const h = y1 - y0;
  if (w < 8 || h < 8) return none;
  const win = { img, x0, y0, w, h };
  const plane = borderPlane(win);
  // A busy background (a photo, a pattern): the colors of the effects cannot be told from it.
  if (!plane) return none;
  // The background color at each pixel of the window.
  const px = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = plane.at(x, y); px.set(c, (y * w + x) * 3); }
  const bg = { mean: plane.mean, px };
  const inks = inkColors(win, bg);
  if (inks.length < 2) return { ...none, text: inks[0] || null };
  let best = null;
  for (const text of inks) {
    const r = analyze(win, bg, text, hgt, reach, inks);
    if (r && (!best || r.fit > best.fit)) best = r;
  }
  if (!best) return { ...none, text: inks[0] };
  return { text: best.text, shadow: best.shadow, outline: best.outline, area: best.area };
}

/**
 * The colors of the text in a box of a picture (see inkColors), every second pixel: a quick look before a box is read
 * again per color. [] on a busy background. box: [x0, y0, x1, y1] in pixels.
 */
export function colorsIn(img, box) {
  const x0 = Math.max(0, Math.floor(box[0])); const y0 = Math.max(0, Math.floor(box[1]));
  const x1 = Math.min(img.width, Math.ceil(box[2])); const y1 = Math.min(img.height, Math.ceil(box[3]));
  // Every second pixel in both directions: a quarter of the work, thin outlines still have pixels of their own.
  const w = Math.floor((x1 - x0) / 2); const h = Math.floor((y1 - y0) / 2);
  if (w < 8 || h < 8) return [];
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = ((y0 + y * 2) * img.width + x0 + x * 2) * 4; data.set(img.data.subarray(p, p + 4), (y * w + x) * 4); }
  const win = { img: { data, width: w, height: h }, x0: 0, y0: 0, w, h };
  const plane = borderPlane(win);
  if (!plane) return [];
  const px = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(plane.at(x, y), (y * w + x) * 3);
  return inkColors(win, { mean: plane.mean, px });
}
/**
 * Do the colors include two clearly different ones (a letter color and an effect color)? Shades of one ink (a blurred or
 * noisy photo of dark text gives dark and medium gray) are closer than this.
 */
export const distinctColors = (colors, min = 100) => colors.some((a, i) => colors.some((b, j) => j > i && dist3(a, b) >= min));

/**
 * The background as a plane per color channel through the pixels on the border of the window (least squares, twice
 * without the pixels that do not fit: other content touching the border). Returns { at(x, y) -> color, mean } or null
 * if the border is too varied to be a background of one color or a gradient.
 */
function borderPlane({ img, x0, y0, w, h }) {
  const d = img.data; const W = img.width;
  const pts = [];
  const step = Math.max(1, Math.floor((2 * (w + h)) / 1500));
  const add = (x, y) => { const p = ((y0 + y) * W + x0 + x) * 4; pts.push([x, y, d[p], d[p + 1], d[p + 2]]); };
  for (let x = 0; x < w; x += step) { add(x, 0); add(x, 1); add(x, h - 1); add(x, h - 2); }
  for (let y = 2; y < h - 2; y += step) { add(0, y); add(1, y); add(w - 1, y); add(w - 2, y); }
  const cx = w / 2; const cy = h / 2;
  let use = pts; let coef = null;
  for (let pass = 0; pass < 3; pass++) {
    coef = fitPlane(use, cx, cy);
    if (!coef) return null;
    const res = pts.map((p) => dist3(p.slice(2), planeAt(coef, p[0] - cx, p[1] - cy)));
    const lim = Math.max(24, med(res) * 2.5);
    use = pts.filter((_, k) => res[k] <= lim);
  }
  const res = pts.map((p) => dist3(p.slice(2), planeAt(coef, p[0] - cx, p[1] - cy)));
  if (res.filter((r) => r < 30).length < pts.length * 0.6) return null;
  return { at: (x, y) => planeAt(coef, x - cx, y - cy), mean: planeAt(coef, 0, 0) };
}
function fitPlane(pts, cx, cy) {
  // Normal equations of v = a + b x + c y, the same matrix for all three channels.
  let n = 0; let sx = 0; let sy = 0; let sxx = 0; let sxy = 0; let syy = 0;
  const sv = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pts) {
    const x = p[0] - cx; const y = p[1] - cy;
    n++; sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
    for (let ch = 0; ch < 3; ch++) { sv[ch][0] += p[2 + ch]; sv[ch][1] += x * p[2 + ch]; sv[ch][2] += y * p[2 + ch]; }
  }
  if (n < 12) return null;
  const m = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]];
  const det = (a) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const D = det(m);
  if (Math.abs(D) < 1e-9) return null;
  return sv.map((b) => [0, 1, 2].map((col) => det(m.map((row, r) => row.map((v, c) => (c === col ? b[r] : v)))) / D));
}
const planeAt = (coef, x, y) => coef.map((c) => c[0] + c[1] * x + c[2] * y);

/**
 * The colors that differ clearly from the background: clusters (k-means) of the pixels that lie inside an area of one
 * color (all four neighbors similar), so that the soft edges between colors do not form colors of their own. Colors
 * with less than 6 % of these pixels and colors close to another are left out. Largest first. bg: { px: RGB of the
 * background per pixel of the window, mean }.
 */
export function inkColors({ img, x0, y0, w, h }, bg) {
  const d = img.data; const W = img.width;
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = ((y0 + y) * W + x0 + x) * 4; const q = (y * w + x) * 3;
    const a = d[p] - bg.px[q]; const b = d[p + 1] - bg.px[q + 1]; const c = d[p + 2] - bg.px[q + 2];
    if (a * a + b * b + c * c > 1600) ink[y * w + x] = 1;
  }
  // Similar to the pixel at p (closer than 24).
  const like = (p, o) => { const a = d[p] - d[o]; const b = d[p + 1] - d[o + 1]; const c = d[p + 2] - d[o + 2]; return a * a + b * b + c * c < 576; };
  const core = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const k = y * w + x;
    if (!ink[k] || !ink[k - 1] || !ink[k + 1] || !ink[k - w] || !ink[k + w]) continue;
    const p = ((y0 + y) * W + x0 + x) * 4;
    if (like(p, p - 4) && like(p, p + 4) && like(p, p - W * 4) && like(p, p + W * 4)) core.push([d[p], d[p + 1], d[p + 2]]);
  }
  if (core.length < 30) return [];
  const sample = core.length > 4000 ? core.filter((_, k) => k % Math.ceil(core.length / 4000) === 0) : core;
  // Start with colors far apart: the first one farthest from the background, each further one farthest from those.
  const centers = [];
  let far = sample[0]; let fd = -1;
  for (const c of sample) { const v = dist3(c, bg.mean); if (v > fd) { fd = v; far = c; } }
  centers.push(far.slice());
  while (centers.length < 3) {
    let pick = null; let pd = -1;
    for (const c of sample) { const v = Math.min(...centers.map((m) => dist3(c, m))); if (v > pd) { pd = v; pick = c; } }
    if (pd < 40) break;
    centers.push(pick.slice());
  }
  let count = [];
  for (let it = 0; it < 8; it++) {
    const sum = centers.map(() => [0, 0, 0]); count = centers.map(() => 0);
    for (const c of sample) {
      let k = 0; let kd = Infinity;
      centers.forEach((m, j) => { const v = dist3(c, m); if (v < kd) { kd = v; k = j; } });
      sum[k][0] += c[0]; sum[k][1] += c[1]; sum[k][2] += c[2]; count[k]++;
    }
    centers.forEach((m, j) => { if (count[j]) for (let ch = 0; ch < 3; ch++) m[ch] = sum[j][ch] / count[j]; });
  }
  let list = centers.map((c, j) => ({ c: c.map(Math.round), n: count[j] })).filter((x) => x.n >= sample.length * 0.06);
  // Close colors are one color (e.g. the shades of a slightly uneven print).
  for (let merged = true; merged;) {
    merged = false;
    for (let a = 0; a < list.length && !merged; a++) for (let b = a + 1; b < list.length && !merged; b++) {
      if (dist3(list[a].c, list[b].c) >= 45) continue;
      const n = list[a].n + list[b].n;
      list[a] = { c: list[a].c.map((v, ch) => Math.round((v * list[a].n + list[b].c[ch] * list[b].n) / n)), n };
      list.splice(b, 1); merged = true;
    }
  }
  list = list.sort((p, q) => q.n - p.n);
  return list.map((x) => x.c);
}

/**
 * Explains the pixels with `text` as the color of the letters: { text, outline, shadow, area, fit } (fit: share of
 * the pixels that differ from the background which are letters or explained by the effects) or null if nothing is
 * explained.
 */
function analyze({ img, x0, y0, w, h }, bg, text, hgt, reach, inks) {
  const d = img.data; const W = img.width;
  // (Letters close to the background color are possible: light letters on a light background, seen through their outline.)
  const contrast = dist3(text, bg.mean);
  if (contrast < 30) return null;
  // 1 letter, 2 effect (neither letter nor background nor a soft edge between them), 0 background.
  const kind = new Uint8Array(w * h);
  let inkN = 0;
  // Background: closer to it than 30 % of the contrast, but at most half way to the ink color closest to it (a black
  // outline on dark blue: its soft outer edge is not background, or the outline is measured too narrow).
  const nearest = Math.min(...inks.filter((c) => c !== text).map((c) => dist3(c, bg.mean)));
  const near1 = (contrast * 0.3) ** 2; const far0 = Math.max(20, Math.min(contrast * 0.3, nearest * 0.45)) ** 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = ((y0 + y) * W + x0 + x) * 4; const q = (y * w + x) * 3;
    const r = d[p]; const g = d[p + 1]; const b = d[p + 2];
    if ((r - text[0]) ** 2 + (g - text[1]) ** 2 + (b - text[2]) ** 2 < near1) { kind[y * w + x] = 1; inkN++; continue; }
    const br = bg.px[q]; const bgg = bg.px[q + 1]; const bb = bg.px[q + 2];
    if ((r - br) ** 2 + (g - bgg) ** 2 + (b - bb) ** 2 < far0) continue;
    // A soft edge between letter and background lies on the line between their colors.
    const tr = text[0] - br; const tg = text[1] - bgg; const tbb = text[2] - bb; const tt = tr * tr + tg * tg + tbb * tbb;
    const t = Math.max(0, Math.min(1, ((r - br) * tr + (g - bgg) * tg + (b - bb) * tbb) / tt));
    if ((r - br - tr * t) ** 2 + (g - bgg - tg * t) ** 2 + (b - bb - tbb * t) ** 2 < 784) continue;
    kind[y * w + x] = 2; inkN++;
  }
  // Distance of each pixel from the letters (steps of 8 neighbors), up to `reach`.
  const near = new Int16Array(w * h).fill(-1); let front = [];
  for (let k = 0; k < kind.length; k++) if (kind[k] === 1) { near[k] = 0; front.push(k); }
  const letters = front.length;
  if (letters < 20) return null;
  for (let s = 1; s <= reach && front.length; s++) {
    const next = [];
    for (const k of front) {
      const x = k % w; const y = (k - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx; const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const q = yy * w + xx;
        if (near[q] < 0) { near[q] = s; next.push(q); }
      }
    }
    front = next;
  }
  // Outline: a ring around the letters consists of effect pixels nearly everywhere, on the left as well as on the right
  // side of the letters (with the wrong color taken for the letters, the outer side of each band is background). The
  // first ring or the second: the soft edge between letter and outline can look like one between letter and background.
  const ringShare = (s, side) => {
    let n = 0; let e = 0;
    for (let k = 0; k < near.length; k++) {
      if (near[k] !== s) continue;
      if (side) {
        // Side of the letter the pixel lies on: its letter neighbor (distance s) to the right (left side) or to the left.
        const x = k % w; const xx = x + (side < 0 ? s : -s);
        if (xx < 0 || xx >= w || near[k + (side < 0 ? s : -s)] !== 0) continue;
      }
      n++; if (kind[k] === 2) e++;
    }
    return n >= 10 ? e / n : 0;
  };
  let outline = null;
  const around = (s) => Math.min(ringShare(s, -1), ringShare(s, 1));
  if (around(1) > 0.85 || around(2) > 0.85) {
    // Width: from the edge of a letter straight outwards (left, right, up, down) through effect pixels to the background.
    // Runs that end in another letter (the narrow gap between two letters, inside an "o") or go on too far do not count;
    // a low share of the runs, since those through a shadow on the same side are longer. Half a pixel less for the soft
    // edge between letter and outline, which the runs include.
    const runs = [];
    for (let k = 0; k < kind.length; k++) {
      if (kind[k] !== 1) continue;
      const x = k % w; const y = (k - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        let xx = x + dx; let yy = y + dy; let n = 0;
        while (xx >= 0 && yy >= 0 && xx < w && yy < h && kind[yy * w + xx] === 2 && n <= reach) { n++; xx += dx; yy += dy; }
        if (n && n <= reach && xx >= 0 && yy >= 0 && xx < w && yy < h && kind[yy * w + xx] === 0) runs.push(n);
      }
    }
    runs.sort((p, q) => p - q);
    const width = runs.length >= 10 ? Math.max(1, runs[Math.floor(runs.length * 0.3)] - 0.5) : 1;
    const cols = [[], [], []];
    for (let k = 0; k < near.length; k++) {
      if (kind[k] !== 2 || near[k] < 1 || near[k] > width) continue;
      const x = k % w; const y = (k - x) / w; const p = ((y0 + y) * W + x0 + x) * 4;
      cols[0].push(d[p]); cols[1].push(d[p + 1]); cols[2].push(d[p + 2]);
    }
    const color = cols.map(med);
    const close = cols[0].filter((_, i) => dist3([cols[0][i], cols[1][i], cols[2][i]], color) < 60).length / Math.max(1, cols[0].length);
    if (close > 0.7) outline = { width, color };
  }
  // Shadow: the effect pixels outside the outline, explained by the letters (with the outline) shifted by (dx, dy).
  const shape = new Uint8Array(w * h);
  for (let k = 0; k < near.length; k++) if (near[k] === 0 || (outline && near[k] >= 1 && near[k] <= Math.ceil(outline.width))) shape[k] = 1;
  const rest = []; const inShape = [];
  for (let k = 0; k < kind.length; k++) { if (shape[k]) inShape.push(k); else if (kind[k] === 2) rest.push(k); }
  let shadow = null; let explainedN = 0;
  if (rest.length >= Math.max(20, letters * 0.03)) {
    const lim = Math.max(2, Math.ceil(hgt * 0.25));
    const score = (dx, dy, every) => {
      // How much of the effect pixels the shifted shape explains, and how much of the shifted shape's visible part they cover.
      let hit = 0; let n = 0;
      for (let j = 0; j < rest.length; j += every) {
        const k = rest[j]; const x = k % w - dx; const y = (k - (k % w)) / w - dy; n++;
        if (x >= 0 && y >= 0 && x < w && y < h && shape[y * w + x]) hit++;
      }
      let vis = 0; let cov = 0;
      for (let j = 0; j < inShape.length; j += 2 * every) {
        const k = inShape[j]; const x = k % w + dx; const y = (k - (k % w)) / w + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const q = y * w + x;
        if (shape[q]) continue;
        vis++; if (kind[q] === 2) cov++;
      }
      return { explained: n ? hit / n : 0, covered: vis ? cov / vis : 0 };
    };
    // Coarse search first (larger steps for large text), then the neighborhood of the best offset pixel by pixel.
    const step = lim > 12 ? 3 : 2;
    let best = null;
    for (let dy = -lim; dy <= lim; dy += step) for (let dx = -lim; dx <= lim; dx += step) {
      if (Math.hypot(dx, dy) < 1.5) continue;
      const s = score(dx, dy, 3); const v = s.explained * s.covered;
      if (!best || v > best.v) best = { dx, dy, v, ...s };
    }
    if (best && best.v > 0.1) {
      const c0 = best; best = null;
      for (let dy = c0.dy - step; dy <= c0.dy + step; dy++) for (let dx = c0.dx - step; dx <= c0.dx + step; dx++) {
        if (Math.hypot(dx, dy) < 1.5) continue;
        const s = score(dx, dy, 1); const v = s.explained * s.covered;
        if (!best || v > best.v) best = { dx, dy, v, ...s };
      }
    }
    if (best && best.explained > 0.6 && best.covered > 0.5) {
      const cols = [[], [], []];
      for (const k of rest) {
        const x = k % w; const y = (k - x) / w; const sx = x - best.dx; const sy = y - best.dy;
        if (sx < 0 || sy < 0 || sx >= w || sy >= h || !shape[sy * w + sx]) continue;
        const p = ((y0 + y) * W + x0 + x) * 4; cols[0].push(d[p]); cols[1].push(d[p + 1]); cols[2].push(d[p + 2]);
      }
      shadow = { dx: best.dx, dy: best.dy, color: cols.map(med) };
      explainedN = cols[0].length;
    }
  }
  if (!shadow && !outline) return null;
  // The pixels of the effects, so that they are removed with the letters: effect pixels in the outline band or explained
  // by the shifted shape (grown by 2 pixels for a soft shadow edge), then one pixel more for their own soft edges.
  const shifted = shadow ? grown(shape, w, h, 2) : null;
  const mine = new Uint8Array(w * h); let bandN = 0;
  for (let k = 0; k < kind.length; k++) {
    if (kind[k] !== 2) continue;
    if (outline && near[k] >= 1 && near[k] <= Math.ceil(outline.width) + 1) { mine[k] = 1; bandN++; continue; }
    if (!shadow) continue;
    const x = k % w - shadow.dx; const y = (k - (k % w)) / w - shadow.dy;
    if (x >= 0 && y >= 0 && x < w && y < h && shifted[y * w + x]) mine[k] = 1;
  }
  const fit = (letters + bandN + explainedN) / Math.max(1, inkN);
  return { text, shadow, outline, fit, area: { x0, y0, w, h, mask: grown(mine, w, h, 1) } };
}

/** The mask grown by r pixels (square neighborhood). */
function grown(m, w, h, r) {
  const row = new Uint8Array(w * h); const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) row[y * w + xx] = 1;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!row[y * w + x]) continue;
    for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) out[yy * w + x] = 1;
  }
  return out;
}
