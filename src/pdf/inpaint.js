// Removes letters from pixels (e.g. of a scanned page) and fills the spots with the background.
// Pure calculation functions without DOM, so they can also be tested without an interface.
//
// img: { data: RGBA (Uint8ClampedArray), width, height }, Rechtecke in Bildpunkten [x0, y0, x1, y1].

const lum = (d, k) => d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114;

const clipRect = (img, r) => [Math.max(0, Math.floor(r[0])), Math.max(0, Math.floor(r[1])), Math.min(img.width, Math.ceil(r[2])), Math.min(img.height, Math.ceil(r[3]))];

/**
 * Separates text and background in a rectangle. Returns the mask (1 = text), text and background color.
 * Text is the smaller group (dark text on a light background or vice versa).
 */
export function classify(img, rect) {
  const [x0, y0, x1, y1] = clipRect(img, rect);
  const w = x1 - x0; const h = y1 - y0;
  if (w < 2 || h < 2) return null;
  const L = new Float32Array(w * h);
  let min = 255; let max = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = lum(img.data, ((y0 + y) * img.width + x0 + x) * 4);
    L[y * w + x] = v; if (v < min) min = v; if (v > max) max = v;
  }
  // Too little contrast: there is no text here.
  if (max - min < 48) return null;
  // The background is the most common value (median). Text is everything that deviates clearly from it,
  // even if there are darker lines next to it.
  const sorted = Float32Array.from(L).sort();
  const bgL = sorted[Math.floor(sorted.length / 2)];
  const textIsDark = bgL - min >= max - bgL;
  const t = Math.max(28, Math.abs(bgL - (textIsDark ? min : max)) * 0.35);
  const mask = new Uint8Array(w * h);
  for (let k = 0; k < L.length; k++) mask[k] = (textIsDark ? bgL - L[k] > t : L[k] - bgL > t) ? 1 : 0;
  // Lines that cross the whole rectangle (tables, underlines) do not belong to the text: value 2.
  for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) n += mask[y * w + x] ? 1 : 0; if (n >= w * 0.95) for (let x = 0; x < w; x++) mask[y * w + x] = 2; }
  for (let x = 0; x < w; x++) { let n = 0; for (let y = 0; y < h; y++) n += mask[y * w + x] ? 1 : 0; if (n >= h * 0.95) for (let y = 0; y < h; y++) mask[y * w + x] = 2; }
  const avg = (want) => {
    const c = [0, 0, 0]; let n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (mask[k] !== want) continue;
      // For the text color only the core of the letters, not the anti-aliased edges.
      if (want === 1 && Math.abs(L[k] - bgL) < t * 2) continue;
      const p = ((y0 + y) * img.width + x0 + x) * 4;
      c[0] += img.data[p]; c[1] += img.data[p + 1]; c[2] += img.data[p + 2]; n++;
    }
    return n ? c.map((v) => v / n) : null;
  };
  // Background as the median per color channel: this way noise and JPEG artifacts at the edge of the text do not distort it.
  const median = () => {
    const ch = [[], [], []];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (mask[y * w + x] !== 0) continue;
      const p = ((y0 + y) * img.width + x0 + x) * 4;
      ch[0].push(img.data[p]); ch[1].push(img.data[p + 1]); ch[2].push(img.data[p + 2]);
    }
    if (!ch[0].length) return null;
    return ch.map((a) => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; });
  };
  return { x0, y0, w, h, mask, text: avg(1), bg: median(), textIsDark };
}

/**
 * Removes the text in the rectangles (e.g. word boxes from text recognition) and fills the spots with the background.
 * Long horizontal or vertical lines (tables, underlines) are kept.
 *
 * The background is rebuilt in two layers, so that gradients, photos and patterns continue instead of getting a flat
 * patch: the smooth course of the colors (interpolated from all sides, like a stretched membrane) plus the fine
 * structure (grain, stripes, dots, texture of a photo), copied from a nearby spot whose surroundings fit best (the
 * offset is searched so that the structure continues seamlessly, e.g. one stripe period further).
 * On a plain background the spots get exactly its color.
 *
 * o.grow (pixels): the text has a shadow or an outline that reaches this far beyond the letters; o.extra { x0, y0, w, h,
 * mask }: its pixels (see detectEffects). They are removed with the letters. With o.mask the result also has mask: the
 * filled pixels (1, width x height of the image), e.g. to fill them once more in another way.
 *
 * Returns { erased: number of pixels, color: text color 0..1, bg: background color 0..1,
 * warn: { score } if a filled spot may still be visible (see fillSpot), else null }.
 */
export function eraseText(img, rects, o = {}) {
  let erased = 0; const colors = []; const bgs = [];
  const grow = Math.max(0, Math.round(o.grow || 0));
  // 1. What is removed: the letters of each rectangle with their soft edges.
  const jobs = [];
  for (const r of rects) {
    const hgt = r[3] - r[1];
    const pad = Math.max(2, Math.round(hgt * 0.08)) + grow;
    const c = classify(img, [r[0] - pad, r[1] - pad, r[2] + pad, r[3] + pad]);
    if (!c) continue;
    if (c.text) colors.push(c.text);
    const bg = c.bg || [255, 255, 255];
    bgs.push(bg);
    const fill = letterArea(img, c, hgt);
    if (o.extra) addPixels(fill, c, o.extra);
    jobs.push({ c, bg, hgt, fill });
  }
  if (!jobs.length) return { erased: 0, color: null, bg: null, warn: null };
  // 2. The area around all of them, prepared once: which pixels are known, their smooth course and fine structure.
  const hs = jobs.map((j) => j.hgt).sort((p, q) => p - q);
  const field = buildField(img, jobs, hs[Math.floor(hs.length / 2)]);
  if (o.mask) field.mask = new Uint8Array(img.width * img.height);
  // 3. Fill each rectangle.
  let worst = 0;
  for (const j of jobs) {
    const res = fillSpot(img, field, j);
    erased += res.filled;
    worst = Math.max(worst, res.visible);
  }
  const mean = (list) => (list.length ? [0, 1, 2].map((ch) => list.reduce((s, c) => s + c[ch], 0) / list.length / 255) : null);
  return { erased, color: mean(colors), bg: mean(bgs), warn: worst >= VISIBLE ? { score: Math.round(worst * 10) / 10 } : null, visibility: worst, mask: field.mask || null };
}

/**
 * From this score on (see fillSpot), a filled spot counts as possibly visible. Measured with the test collection
 * (2026-11-28, 70 changes): the two spots with visible differences (18 % and 4 % of their pixels) scored 5.9 and 5.8,
 * no spot without visible differences more than 4.6 (it was 6 before the very large headings were read).
 */
export const VISIBLE = 5;

/**
 * A filled pixel on a plain background gets exactly the background's color if its smooth course is this close to it (in
 * each color channel): noise and JPEG artifacts would otherwise form fine stripes. Only close: on a gentle gradient the
 * course runs on, and a large spot (a heading with its shadow) filled with one color showed as a patch.
 */
const PLAIN_LUM = 2;

/**
 * The pixels to fill in the window of classify(): the letters, a margin around them (soft edges, JPEG artifacts)
 * and adjacent pixels that still deviate from the background (shadows of the letters), but only near the letters,
 * and on a grainy or patterned background only what deviates more than the background itself.
 */
function letterArea(img, c, hgt) {
  const { x0, y0, w, h, mask } = c;
  const rad = Math.max(2, Math.round(hgt * 0.08));
  const fill = new Uint8Array(w * h);
  const dist = new Int16Array(w * h).fill(-1);
  const stack = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (mask[y * w + x] !== 1) continue;
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const yy = y + dy; const xx = x + dx;
      if (yy >= 0 && yy < h && xx >= 0 && xx < w && mask[yy * w + xx] !== 2 && !fill[yy * w + xx]) { fill[yy * w + xx] = 1; dist[yy * w + xx] = 0; stack.push(yy * w + xx); }
    }
  }
  // How much the background itself varies (grain, pattern): its typical deviation from the median, robust against text.
  const bgL0 = c.bg ? c.bg[0] * 0.299 + c.bg[1] * 0.587 + c.bg[2] * 0.114 : 255;
  const dev = [];
  for (let k = 0; k < w * h; k += 3) if (!fill[k] && mask[k] === 0) { const x = k % w; const y = (k - x) / w; dev.push(Math.abs(lum(img.data, ((y0 + y) * img.width + x0 + x) * 4) - bgL0)); }
  dev.sort((a, b) => a - b);
  // A high share, so that the dots of a dot pattern count as background too.
  const spread = dev.length ? dev[Math.floor(dev.length * 0.9)] : 0;
  const t = Math.max(10, spread * 1.6);
  const reach = rad * 3;
  while (stack.length) {
    const k = stack.pop(); const x = k % w; const y = (k - x) / w;
    if (dist[k] >= reach) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx; const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const q = yy * w + xx;
      if (fill[q] || mask[q] === 2) continue;
      if (Math.abs(lum(img.data, ((y0 + yy) * img.width + x0 + xx) * 4) - bgL0) > t) { fill[q] = 1; dist[q] = dist[k] + 1; stack.push(q); }
    }
  }
  return fill;
}

/** Adds the pixels of e (a mask in image pixels) to the spots to fill in the window of classify(), except lines (value 2). */
function addPixels(fill, c, e) {
  for (let y = 0; y < c.h; y++) {
    const ey = c.y0 + y - e.y0;
    if (ey < 0 || ey >= e.h) continue;
    for (let x = 0; x < c.w; x++) {
      const ex = c.x0 + x - e.x0;
      if (ex >= 0 && ex < e.w && e.mask[ey * e.w + ex] && c.mask[y * c.w + x] !== 2) fill[y * c.w + x] = 1;
    }
  }
}

/**
 * Prepares the area around the rectangles (wide enough to search for a fitting structure nearby): known pixels (all
 * spots to fill are unknown and never used as a source), the smooth course of their colors (a normalized box filter
 * applied twice, wide enough that stripes and dots average out) and the fine structure (difference from the smooth
 * course). hgt: typical height of the rectangles.
 */
function buildField(img, jobs, hgt) {
  const W = img.width; const H = img.height; const d = img.data;
  const rb = Math.max(2, Math.round(hgt * 0.25));
  let ax = W; let ay = H; let bx = 0; let by = 0;
  for (const { c, hgt: jh } of jobs) {
    const span = Math.round(Math.max(c.w * 0.7, jh * 3)); const vs = Math.round(Math.max(jh * 1.5, 12));
    ax = Math.min(ax, c.x0 - span - rb); ay = Math.min(ay, c.y0 - vs - rb);
    bx = Math.max(bx, c.x0 + c.w + span + rb); by = Math.max(by, c.y0 + c.h + vs + rb);
  }
  ax = Math.max(0, ax); ay = Math.max(0, ay); bx = Math.min(W, bx); by = Math.min(H, by);
  const rw = bx - ax; const rh = by - ay; const n = rw * rh;
  const known = new Uint8Array(n).fill(1);
  for (const { c, fill } of jobs) {
    for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) if (fill[y * c.w + x]) known[(c.y0 - ay + y) * rw + c.x0 - ax + x] = 0;
  }
  const bg = jobs[0].bg;
  const box = (get, weight) => {
    // Sum over (2 rb + 1)^2 with an integral image; with weight, only the known pixels count.
    const I = new Float64Array((rw + 1) * (rh + 1)); const N = weight ? new Float64Array((rw + 1) * (rh + 1)) : null;
    for (let y = 0; y < rh; y++) {
      let row = 0; let cnt = 0;
      for (let x = 0; x < rw; x++) {
        const k = y * rw + x;
        if (!weight || known[k]) { row += get(k); cnt++; }
        I[(y + 1) * (rw + 1) + x + 1] = I[y * (rw + 1) + x + 1] + row;
        if (N) N[(y + 1) * (rw + 1) + x + 1] = N[y * (rw + 1) + x + 1] + cnt;
      }
    }
    return (x, y, def) => {
      const xa = Math.max(0, x - rb); const xb = Math.min(rw, x + rb + 1); const ya = Math.max(0, y - rb); const yb = Math.min(rh, y + rb + 1);
      const sum = I[yb * (rw + 1) + xb] - I[ya * (rw + 1) + xb] - I[yb * (rw + 1) + xa] + I[ya * (rw + 1) + xa];
      const cnt = N ? N[yb * (rw + 1) + xb] - N[ya * (rw + 1) + xb] - N[yb * (rw + 1) + xa] + N[ya * (rw + 1) + xa] : (xb - xa) * (yb - ya);
      return cnt > 0 ? sum / cnt : def;
    };
  };
  const L = []; const R = [];
  for (let ch = 0; ch < 3; ch++) {
    const first = box((k) => d[((ay + (k - (k % rw)) / rw) * W + ax + (k % rw)) * 4 + ch], true);
    const once = new Float32Array(n);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) once[y * rw + x] = first(x, y, bg[ch]);
    const second = box((k) => once[k], false);
    const l = new Float32Array(n); const r = new Float32Array(n);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const k = y * rw + x; l[k] = second(x, y, bg[ch]);
      if (known[k]) r[k] = d[((ay + y) * W + ax + x) * 4 + ch] - l[k];
    }
    L.push(l); R.push(r);
  }
  return { ax, ay, rw, rh, known, L, R, idx: new Int32Array(n).fill(-1), near: new Uint8Array(n), done: new Uint8Array(n) };
}

/**
 * Fills the letters of one rectangle (see eraseText). Returns { filled: pixels, visible: how much the filled spot may
 * stand out from its surroundings (0 = not at all, from VISIBLE on probably visible) }.
 */
function fillSpot(img, field, job) {
  const W = img.width; const d = img.data;
  const { c, bg, hgt, fill } = job;
  const { x0, y0, w, h } = c;
  const { ax, ay, rw, rh, known, L, R, idx, near } = field;
  // How far to search for a fitting structure.
  const span = Math.round(Math.max(w * 0.7, hgt * 3));
  const vs = Math.round(Math.max(hgt * 1.5, 12));
  const at = (x, y) => y * rw + x;
  const pix = (k) => ((ay + (k - (k % rw)) / rw) * W + ax + (k % rw)) * 4;
  // The spot (pixels of this rectangle) in the search area, and a ring of known pixels around it.
  const ox = x0 - ax; const oy = y0 - ay;
  const hole = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = at(ox + x, oy + y); if (fill[y * w + x] && !known[k] && !field.done[k]) { hole.push(k); field.done[k] = 1; } }
  if (!hole.length) return { filled: 0, visible: 0 };
  const ring = [];
  {
    const RR = 3;
    for (const k of hole) {
      const x = k % rw; const y = (k - x) / rw;
      for (let dy = -RR; dy <= RR; dy++) for (let dx = -RR; dx <= RR; dx++) {
        const xx = x + dx; const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= rw || yy >= rh) continue;
        const q = at(xx, yy);
        if (!near[q] && known[q]) { near[q] = 1; ring.push(q); }
      }
    }
  }
  // Smooth course in the spot: start from the nearest known values in the four directions (nearer ones count more), then
  // relax (each pixel becomes the mean of its neighbors) so that gradients continue without a seam.
  const base = [0, 1, 2].map(() => new Float32Array(hole.length));
  hole.forEach((k, i) => { idx[k] = i; });
  hole.forEach((k, i) => {
    const x = k % rw; const y = (k - x) / rw;
    const ends = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let xx = x + dx; let yy = y + dy; let n = 1;
      while (xx >= 0 && yy >= 0 && xx < rw && yy < rh && !known[at(xx, yy)]) { xx += dx; yy += dy; n++; }
      if (xx >= 0 && yy >= 0 && xx < rw && yy < rh) ends.push([at(xx, yy), 1 / n]);
    }
    const tw = ends.reduce((s, e) => s + e[1], 0);
    for (let ch = 0; ch < 3; ch++) base[ch][i] = tw ? ends.reduce((s, e) => s + L[ch][e[0]] * e[1], 0) / tw : bg[ch];
  });
  // How grainy or patterned the surroundings are (fine structure), and how much their brightness varies at all.
  const energy = (list, dx = 0, dy = 0) => { let s = 0; for (const k of list) { const q = k + dy * rw + dx; s += R[0][q] ** 2 + R[1][q] ** 2 + R[2][q] ** 2; } return list.length ? s / list.length / 3 : 0; };
  const eRing = energy(ring);
  // Plain: each color channel of the ring hardly varies (a gradient can run in one channel only, e.g. the blue).
  const sum = [0, 0, 0]; const sum2 = [0, 0, 0];
  for (const k of ring) { const p = pix(k); for (let ch = 0; ch < 3; ch++) { sum[ch] += d[p + ch]; sum2[ch] += d[p + ch] ** 2; } }
  const flatSd = ring.length ? Math.max(...[0, 1, 2].map((ch) => Math.sqrt(Math.max(0, sum2[ch] / ring.length - (sum[ch] / ring.length) ** 2)))) : 0;
  const plain = flatSd < 2.5;
  // Relaxation, with over-relaxation so that few rounds suffice. Not needed on a plain background (its color is set).
  if (!plain) {
    const start = new Int32Array(hole.length + 1); const list = [];
    hole.forEach((k, i) => {
      const x = k % rw; const y = (k - x) / rw;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx; const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= rw || yy >= rh) continue;
        const q = at(xx, yy);
        if (idx[q] >= 0) list.push(-1 - idx[q]); else if (known[q]) list.push(q);
      }
      start[i + 1] = list.length;
    });
    const nb = Int32Array.from(list);
    const [b0, b1, b2] = base; const [l0, l1, l2] = L;
    for (let it = 0; it < 24; it++) {
      for (let i = 0; i < hole.length; i++) {
        const a = start[i]; const e = start[i + 1]; if (a === e) continue;
        let s0 = 0; let s1 = 0; let s2 = 0;
        for (let t = a; t < e; t++) { const q = nb[t]; if (q < 0) { s0 += b0[-1 - q]; s1 += b1[-1 - q]; s2 += b2[-1 - q]; } else { s0 += l0[q]; s1 += l1[q]; s2 += l2[q]; } }
        const n = e - a;
        b0[i] += 1.7 * (s0 / n - b0[i]); b1[i] += 1.7 * (s1 / n - b1[i]); b2[i] += 1.7 * (s2 / n - b2[i]);
      }
    }
  }
  // Source of the fine structure: only where the surroundings have some.
  let off = null; let cost = 0;
  if (eRing >= 6) ({ off, cost } = findOffset(hole, ring, known, R, rw, rh, span, vs, hgt, eRing));
  hole.forEach((k, i) => {
    let out = [base[0][i], base[1][i], base[2][i]];
    if (off) { const q = k + off[1] * rw + off[0]; for (let ch = 0; ch < 3; ch++) out[ch] += R[ch][q]; }
    // Plain background: its exact color, otherwise noise and JPEG artifacts form fine stripes.
    if (plain && Math.max(Math.abs(out[0] - bg[0]), Math.abs(out[1] - bg[1]), Math.abs(out[2] - bg[2])) < PLAIN_LUM) out = bg;
    const p = pix(k);
    d[p] = out[0]; d[p + 1] = out[1]; d[p + 2] = out[2]; d[p + 3] = 255;
    if (field.mask) field.mask[p >> 2] = 1;
  });
  // Clean up the shared scratch arrays for the next rectangle.
  for (const k of hole) idx[k] = -1;
  for (const k of ring) near[k] = 0;
  // Control: does the filled spot stand out from the ring around it? Graininess that is missing (a smooth patch in a
  // structured area) and structure that does not continue (even the best source fitted badly).
  let visible = 0;
  if (!plain && eRing >= 6) {
    // Robust measures (median instead of mean, scaled to a variance), so that a few odd pixels in the ring (the rest of a
    // word that was not recognized, a line) do not count: per pixel the squared fine structure, or the squared
    // difference between the ring and the ring at the source.
    const robust = (list, f) => { const v = list.map(f).sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] / 0.455 : 0; };
    const sq = (k) => (R[0][k] ** 2 + R[1][k] ** 2 + R[2][k] ** 2) / 3;
    const ringR = robust(ring, sq);
    const sh = off ? off[1] * rw + off[0] : 0;
    const eFill = off ? robust(hole, (k) => sq(k + sh)) : 0;
    const ringIn = off ? ring.filter((k) => { const x = k % rw + off[0]; const y = (k - (k % rw)) / rw + off[1]; return x >= 0 && y >= 0 && x < rw && y < rh && known[y * rw + x]; }) : [];
    const diff = ringIn.length ? robust(ringIn, (k) => ((R[0][k] - R[0][k + sh]) ** 2 + (R[1][k] - R[1][k + sh]) ** 2 + (R[2][k] - R[2][k + sh]) ** 2) / 3) : 0;
    const missing = Math.max(0, Math.sqrt(ringR) - Math.sqrt(eFill));
    const mismatch = off ? Math.max(0, Math.sqrt(diff) - Math.sqrt(2 * ringR) * 0.9) : 0;
    visible = missing + mismatch;
    if (globalThis.__eraseDetail) globalThis.__eraseDetail.push({ eRing: Math.round(eRing), ringR: Math.round(ringR), eFill: Math.round(eFill), cost: Math.round(cost), diff: Math.round(diff), off, visible: Math.round(visible * 10) / 10 });
  }
  return { filled: hole.length, visible };
}

/**
 * Where does the fine structure for a spot come from? Tries offsets (dx, dy) to nearby known areas and takes the one
 * whose surroundings match the ring around the spot best: for stripes or dots, this continues the pattern; for a photo,
 * it takes a similar area. Sources containing much more structure than the surroundings (other text, an object) are
 * left out. Returns { off: [dx, dy] or null, cost: mean squared difference on the ring }.
 */
function findOffset(hole, ring, known, R, rw, rh, span, vs, hgt, eRing) {
  const pick = (list, n) => { if (list.length <= n) return list; const out = []; const st = list.length / n; for (let i = 0; i < n; i++) out.push(list[Math.floor(i * st)]); return out; };
  const ringS = pick(ring, 900); const holeS = pick(hole, 160); const holeAll = pick(hole, 1600);
  const inside = (list, dx, dy, need) => {
    let ok = 0;
    for (const k of list) { const x = k % rw; const y = (k - x) / rw; const xx = x + dx; const yy = y + dy; if (xx >= 0 && yy >= 0 && xx < rw && yy < rh && known[yy * rw + xx]) ok++; }
    return ok >= list.length * need;
  };
  const score = (dx, dy) => {
    let s = 0; let n = 0;
    for (const k of ringS) {
      const x = k % rw; const y = (k - x) / rw; const xx = x + dx; const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= rw || yy >= rh) continue;
      const q = yy * rw + xx; if (!known[q]) continue;
      s += (R[0][k] - R[0][q]) ** 2 + (R[1][k] - R[1][q]) ** 2 + (R[2][k] - R[2][q]) ** 2; n++;
    }
    if (n < ringS.length * 0.7) return Infinity;
    // Near sources are preferred slightly (same light, same part of a photo).
    return (s / n / 3) * (1 + 0.15 * (Math.abs(dx) / Math.max(1, span) + Math.abs(dy) / Math.max(1, vs)));
  };
  const srcEnergy = (dx, dy) => { let s = 0; for (const k of holeS) { const q = k + dy * rw + dx; s += R[0][q] ** 2 + R[1][q] ** 2 + R[2][q] ** 2; } return s / holeS.length / 3; };
  const st = Math.max(2, Math.round(hgt / 8));
  const cands = [];
  for (let dy = -vs; dy <= vs; dy += st) for (let dx = -span; dx <= span; dx += st) {
    if ((!dx && !dy) || !inside(holeS, dx, dy, 1)) continue;
    if (srcEnergy(dx, dy) > eRing * 2.5 + 12) continue;
    const s = score(dx, dy);
    if (Number.isFinite(s)) cands.push([s, dx, dy]);
  }
  cands.sort((a, b) => a[0] - b[0]);
  // Refine the best ones pixel by pixel.
  const fine = [];
  for (const [, cx, cy] of cands.slice(0, 4)) {
    for (let dy = cy - st + 1; dy < cy + st; dy++) for (let dx = cx - st + 1; dx < cx + st; dx++) {
      if ((!dx && !dy) || !inside(holeS, dx, dy, 1)) continue;
      const s = score(dx, dy);
      if (Number.isFinite(s)) fine.push([s, dx, dy]);
    }
  }
  fine.sort((a, b) => a[0] - b[0]);
  // The whole spot must lie on known pixels at the source.
  for (const b of [...fine.slice(0, 8), ...cands.slice(0, 20)]) {
    if (inside(holeAll, b[1], b[2], 0.995) && srcEnergy(b[1], b[2]) <= eRing * 2.5 + 12) return { off: [b[1], b[2]], cost: b[0] };
  }
  return { off: null, cost: 0 };
}
