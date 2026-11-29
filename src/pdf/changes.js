// What changed on a page since it was opened ("Show original"): the changed spots found by comparing the page as it
// was opened with the page now, and which page of the opened document a page is after pages were moved or deleted.

/**
 * The spots where two pictures of the same page differ, as boxes [x0, y0, x1, y1] in pixels.
 * a, b: RGBA pixels of the same size (w x h). A pixel counts as changed when one of its colors differs by more than
 * `tol` (an image stored again as JPEG differs by less); a cell of `cell` x `cell` pixels counts when at least `min` of
 * its pixels changed, so single stray pixels do not count. Changed cells closer than `join` cells belong to one spot.
 */
export function changedBoxes(a, b, w, h, o = {}) {
  const tol = o.tol ?? 40; const cell = o.cell ?? 4; const min = o.min ?? 3; const join = o.join ?? 2;
  const cw = Math.ceil(w / cell); const ch = Math.ceil(h / cell);
  const count = new Uint16Array(cw * ch);
  for (let y = 0; y < h; y++) {
    const row = y * w; const crow = ((y / cell) | 0) * cw;
    for (let x = 0; x < w; x++) {
      const p = (row + x) * 4;
      const d = Math.max(Math.abs(a[p] - b[p]), Math.abs(a[p + 1] - b[p + 1]), Math.abs(a[p + 2] - b[p + 2]));
      if (d > tol) count[crow + ((x / cell) | 0)]++;
    }
  }
  const on = new Uint8Array(cw * ch);
  let any = false;
  for (let k = 0; k < on.length; k++) if (count[k] >= min) { on[k] = 1; any = true; }
  if (!any) return [];
  // Cells within `join` cells of a changed cell connect neighboring changes (the letters of one word, one line).
  const near = new Uint8Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      if (!on[cy * cw + cx]) continue;
      for (let y = Math.max(0, cy - join); y <= Math.min(ch - 1, cy + join); y++) {
        for (let x = Math.max(0, cx - join); x <= Math.min(cw - 1, cx + join); x++) near[y * cw + x] = 1;
      }
    }
  }
  const seen = new Uint8Array(cw * ch);
  const stack = [];
  const boxes = [];
  for (let k = 0; k < near.length; k++) {
    if (!near[k] || seen[k]) continue;
    seen[k] = 1; stack.push(k);
    let x0 = Infinity; let y0 = Infinity; let x1 = -1; let y1 = -1;
    while (stack.length) {
      const q = stack.pop(); const qx = q % cw; const qy = (q / cw) | 0;
      // The box covers the changed cells only, not the joining margin around them.
      if (on[q]) { if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy; }
      if (qx > 0 && near[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack.push(q - 1); }
      if (qx < cw - 1 && near[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack.push(q + 1); }
      if (qy > 0 && near[q - cw] && !seen[q - cw]) { seen[q - cw] = 1; stack.push(q - cw); }
      if (qy < ch - 1 && near[q + cw] && !seen[q + cw]) { seen[q + cw] = 1; stack.push(q + cw); }
    }
    if (x1 >= 0) boxes.push([x0 * cell, y0 * cell, Math.min(w, (x1 + 1) * cell), Math.min(h, (y1 + 1) * cell)]);
  }
  return mergeBoxes(boxes);
}

/** Joins boxes that overlap (a spot found in two pieces whose frames would cross). */
export function mergeBoxes(list) {
  const out = list.map((b) => b.slice());
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < out.length && !again; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i]; const b = out[j];
        if (a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]) {
          out[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
          out.splice(j, 1); again = true; break;
        }
      }
    }
  }
  return out;
}

/**
 * Which page of the opened document each page is after a change that moved, deleted, copied or added pages.
 * prev: the same list before the change (null: nothing moved yet, page i is page i); pageMap: for each new page the
 * index of the page it was before the change, -1 for a new page. Returns the list for after the change (-1: not in the
 * opened document).
 */
export function mapOriginal(prev, pageMap) {
  return pageMap.map((old) => (old < 0 ? -1 : prev ? (prev[old] ?? -1) : old));
}

/**
 * The pages changed since the document was opened, after another change (null: possibly every page). prev: the pages
 * before; pageMap: where the pages went if pages were moved, added or deleted (added pages count as changed); pages:
 * the pages the change drew on. A change that names neither may have changed every page.
 */
export function touchPages(prev, pageMap, pages) {
  if (!prev || (!pages && !pageMap)) return null;
  const out = pageMap ? new Set(pageMap.flatMap((old, i) => (old < 0 || prev.has(old) ? [i] : []))) : new Set(prev);
  for (const p of pages || []) out.add(p);
  return out;
}
