// Free space around a text block, for changed or larger text: how far it may grow and what it would cover.
// Pure calculation functions without DOM, so they can also be tested without an interface.
//
// Rectangles in page coordinates [x0, y0, x1, y1] (y upwards), except for inkBoxes (pixels, y downwards).

const EPS = 0.5;

/** Obstacles that a box covers by more than a sliver (tol in both directions). */
export function covered(box, obstacles, tol = 1) {
  return obstacles.filter((o) => Math.min(box[2], o[2]) - Math.max(box[0], o[0]) > tol && Math.min(box[3], o[3]) - Math.max(box[1], o[1]) > tol);
}

/**
 * The free area around a block: from its rectangle to the right, left, down and up until the nearest obstacle (only
 * obstacles beside it count for left and right, only those below or above the widened block for down and up), at most to
 * the bounds. Obstacles that already overlap the block are ignored. gap: distance kept from obstacles.
 * Returns [x0, y0, x1, y1].
 */
export function freeArea(rect, obstacles, bounds, gap = 0) {
  const others = obstacles.filter((o) => covered(rect, [o], EPS).length === 0);
  const beside = (o) => o[1] < rect[3] - EPS && o[3] > rect[1] + EPS;
  let right = bounds[2]; let left = bounds[0];
  for (const o of others) {
    if (!beside(o)) continue;
    if (o[0] >= rect[2] - EPS) right = Math.min(right, o[0] - gap);
    else if (o[2] <= rect[0] + EPS) left = Math.max(left, o[2] + gap);
  }
  right = Math.max(right, rect[2]); left = Math.min(left, rect[0]);
  const under = (o) => o[0] < right - EPS && o[2] > left + EPS;
  let bottom = bounds[1]; let top = bounds[3];
  for (const o of others) {
    if (!under(o) || beside(o)) continue;
    if (o[3] <= rect[1] + EPS) bottom = Math.max(bottom, o[3] + gap);
    else if (o[1] >= rect[3] - EPS) top = Math.min(top, o[1] - gap);
  }
  return [left, Math.min(bottom, rect[1]), right, Math.max(top, rect[3])];
}

/**
 * Visible things in a rendered part of a page (text, pictures, logos, lines): pixels that differ clearly from the
 * background, grouped on a coarse grid into boxes. img: { data, width, height }; bg: background color [r, g, b] (0..255);
 * cell: grid size in pixels; skip: pixel rectangles to leave out (the block itself).
 * Returns null if the background is not calm enough to tell things apart (photo, pattern, gradient), else the boxes
 * [x0, y0, x1, y1] in pixels (y downwards).
 */
export function inkBoxes(img, bg, cell, skip = []) {
  const { data, width: W, height: H } = img;
  const dev = (p) => Math.max(Math.abs(data[p] - bg[0]), Math.abs(data[p + 1] - bg[1]), Math.abs(data[p + 2] - bg[2]));
  // Calm background: most pixels hardly differ from it.
  const sample = [];
  for (let k = 0; k < W * H; k += 7) sample.push(dev(k * 4));
  sample.sort((a, b) => a - b);
  if (!sample.length || sample[Math.floor(sample.length * 0.6)] > 12) return null;
  const gw = Math.ceil(W / cell); const gh = Math.ceil(H / cell);
  const count = new Uint16Array(gw * gh);
  const skipped = (x, y) => skip.some((r) => x >= r[0] && x < r[2] && y >= r[1] && y < r[3]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (dev((y * W + x) * 4) > 48 && !skipped(x, y)) count[Math.floor(y / cell) * gw + Math.floor(x / cell)]++;
  }
  // A cell counts with a few clear pixels (thin lines too); neighboring cells form one thing.
  const on = new Uint8Array(gw * gh);
  for (let k = 0; k < on.length; k++) on[k] = count[k] >= Math.max(2, cell * 0.5) ? 1 : 0;
  const seen = new Uint8Array(gw * gh); const out = [];
  for (let k = 0; k < on.length; k++) {
    if (!on[k] || seen[k]) continue;
    const stack = [k]; seen[k] = 1; let x0 = gw; let y0 = gh; let x1 = 0; let y1 = 0; let n = 0;
    while (stack.length) {
      const q = stack.pop(); const x = q % gw; const y = (q - x) / gw; n++;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx; const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
        const r = yy * gw + xx;
        if (on[r] && !seen[r]) { seen[r] = 1; stack.push(r); }
      }
    }
    // Single specks (dust, noise) are not things.
    if (n >= 2) out.push([x0 * cell, y0 * cell, Math.min(W, (x1 + 1) * cell), Math.min(H, (y1 + 1) * cell)]);
  }
  return out;
}
