'use strict';
/**
 * Measures text recognition in images with the test collection (tests/ocr-samples.js), in the real app:
 * - Is the text read correctly (character accuracy)?
 * - Is the font recognized (best match, and among the three best matches)? Bold and italic?
 * - Is the size accurate (in % of the true size)? Is the colour accurate?
 * - Is the edited spot invisible? One word per paragraph is changed in DocPilot; the result is compared with the
 *   sample drawn with the changed word (mean difference per pixel, 0 = identical, 255 = inverted).
 * - How long does opening with text recognition take?
 *
 * npm run bench:ocr [-- <filter>] writes bench-out/report.md, results.json and the pictures per sample
 * (<id>.png input, <id>-edited.png DocPilot's result, <id>-expected.png what it should look like).
 * With --baseline <file.json>, the report compares with an earlier results.json.
 */
const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { samples } = require('./ocr-samples');

const root = path.join(__dirname, '..');
const out = path.join(root, 'bench-out');
fs.mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const bi = args.indexOf('--baseline');
const baselineFile = bi >= 0 ? args.splice(bi, 2)[1] : null;
const only = args[0] ? new RegExp(args[0], 'i') : null;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-ocrbench-'));

/**
 * DP_BENCH_HIDE=1: the sample's own fonts (with all their weights) are treated as not installed, as on a computer that
 * lacks them; measures whether DocPilot says that no installed font fits exactly. Family names in lower case.
 */
function hiddenFor(s) {
  if (!process.env.DP_BENCH_HIDE) return null;
  const base = (n) => n.toLowerCase().replace(/( (thin|hairline|extralight|light|semilight|book|medium|semibold|demi|bold|extrabold|black|narrow|display|condensed))+$/, '');
  return [...new Set((s.runs || []).map((r) => base(r.font)))];
}

/**
 * The fonts that come with DocPilot (assets/fonts): { family, bold, italic, file } per file, family as the catalog
 * names it (name table; Merriweather without its "24pt"). They are not installed in the system, so the samples that use
 * them load them into the page for drawing; this also works with an older DocPilot that does not have them yet.
 */
function bundledFaces() {
  const fontkit = require('@cantoo/fontkit');
  const dir = path.join(root, 'assets', 'fonts');
  if (!fs.existsSync(dir)) return [];
  const list = [];
  for (const fam of fs.readdirSync(dir)) {
    for (const f of fs.readdirSync(path.join(dir, fam)).filter((x) => x.endsWith('.ttf'))) {
      const file = path.join(dir, fam, f);
      const font = fontkit.create(fs.readFileSync(file));
      const sel = font['OS/2'].fsSelection || {};
      list.push({ family: font.familyName.replace(/ \d+pt$/, ''), bold: !!sel.bold, italic: !!sel.italic, file });
    }
  }
  return list;
}

/** Draws a sample on a canvas in the page (installed fonts) and returns it; also stores it for later comparisons. */
function drawSample({ s, edited, omit }) {
  const rng = (seed) => { let x = seed * 2654435761 % 4294967296 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; };
  const c = document.createElement('canvas'); c.width = s.w; c.height = s.h;
  const g = c.getContext('2d');
  const bg = s.bg || { solid: '#ffffff' };
  const rgbOf = (hx) => [1, 3, 5].map((k) => parseInt(hx.slice(k, k + 2), 16));
  if (bg.gradient) {
    const gr = bg.dir === 'h' ? g.createLinearGradient(0, 0, s.w, 0) : bg.dir === 'd' ? g.createLinearGradient(0, 0, s.w, s.h) : g.createLinearGradient(0, 0, 0, s.h);
    bg.gradient.forEach((col, k) => gr.addColorStop(k / (bg.gradient.length - 1), col)); g.fillStyle = gr;
  } else g.fillStyle = bg.solid || bg.paper || bg.texture || '#ffffff';
  g.fillRect(0, 0, s.w, s.h);
  if (bg.scene || bg.stripes || bg.dots) {
    // Scene: like a photo (sky with clouds, hills with grass); stripes and dots: regular patterns.
    const d = g.getImageData(0, 0, s.w, s.h); const p = d.data;
    const hash = (x, y, o) => { let n = (x * 374761393 + y * 668265263 + o * 1442695041) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
    const sm = (t) => t * t * (3 - 2 * t);
    const noise = (x, y, o) => {
      const xi = Math.floor(x); const yi = Math.floor(y); const u = sm(x - xi); const v = sm(y - yi);
      const a = hash(xi, yi, o); const b = hash(xi + 1, yi, o); const cc = hash(xi, yi + 1, o); const dd = hash(xi + 1, yi + 1, o);
      return a + (b - a) * u + (cc - a) * v + (a - b - cc + dd) * u * v;
    };
    const fbm = (x, y, o) => { let v = 0; let amp = 0.5; let f = 1; for (let k = 0; k < 5; k++) { v += amp * noise(x * f, y * f, o + k); amp *= 0.5; f *= 2; } return v; };
    const r = rng(bg.seed || 9);
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const k = (y * s.w + x) * 4;
      let col;
      if (bg.scene) {
        const hill = s.h * 0.62 + Math.sin((x / s.w) * 5.3) * s.h * 0.06 + (fbm(x / 160, 0.5, 40) - 0.5) * s.h * 0.08;
        if (y < hill) {
          const t = y / hill; const sky = [70 + 120 * t, 130 + 90 * t, 205 + 40 * t];
          const cl = Math.max(0, Math.min(1, (fbm(x / 230, y / 110, 1) - 0.47) * 3.2));
          col = sky.map((v) => v + (245 - v) * cl);
        } else {
          const gr = fbm(x / 40, y / 40, 7); const fine = (r() - 0.5) * 18;
          col = [60 + 50 * gr + fine, 110 + 60 * gr + fine, 45 + 30 * gr + fine];
        }
      } else if (bg.stripes) {
        const [a, b] = bg.stripes.map(rgbOf); const per = bg.period || 16;
        const t = 0.5 + 0.5 * Math.sin(((x + y) / per) * Math.PI * 2);
        const m = sm(Math.max(0, Math.min(1, (t - 0.5) * 4 + 0.5)));
        col = a.map((v, ch) => v + (b[ch] - v) * m);
      } else {
        const [a, b] = bg.dots.map(rgbOf); const per = bg.period || 22; const rad = bg.r || 5;
        const row = Math.floor(y / per); const ox = row % 2 ? per / 2 : 0;
        const dx = ((x + ox) % per) - per / 2; const dy = (y % per) - per / 2;
        const m = Math.max(0, Math.min(1, rad + 0.5 - Math.hypot(dx, dy)));
        col = a.map((v, ch) => v + (b[ch] - v) * m);
      }
      p[k] = col[0]; p[k + 1] = col[1]; p[k + 2] = col[2]; p[k + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  }
  // Other elements of the page (a logo, a picture): plain shapes.
  for (const sh of s.shapes || []) {
    g.fillStyle = sh.color;
    if (sh.circle) { g.beginPath(); g.arc(sh.x, sh.y, sh.r, 0, Math.PI * 2); g.fill(); } else g.fillRect(sh.x, sh.y, sh.w, sh.h);
  }
  if (bg.paper || bg.texture) {
    // Paper: fine grain; texture: soft diagonal pattern.
    const r = rng(3); const d = g.getImageData(0, 0, s.w, s.h); const p = d.data;
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const k = (y * s.w + x) * 4;
      const v = bg.paper ? (r() - 0.5) * 8 : Math.sin((x + y) * 0.05) * 6 + (r() - 0.5) * 4;
      p[k] += v; p[k + 1] += v; p[k + 2] += v;
    }
    g.putImageData(d, 0, 0);
  }
  const boxes = [];
  s.runs.forEach((run, ri) => {
    let text = run.text;
    if (edited && run.edit) text = text.replace(run.edit[0], run.edit[1]);
    // A new size keeps the top of the paragraph where it was, the way DocPilot sets it (see blockArea in the editor).
    const f = edited && run.resize ? run.resize : 1;
    const px = run.px * f;
    const y0 = run.y + 0.92 * (px - run.px);
    g.font = `${run.italic ? 'italic ' : ''}${run.bold ? '700 ' : '400 '}${px}px "${run.font}"`;
    g.fillStyle = run.color; g.textBaseline = 'alphabetic';
    const lines = text.split('\n');
    let box = null;
    lines.forEach((l, k) => {
      const y = y0 + k * (run.lh || run.px * 1.2) * f;
      if (ri !== omit) {
        // Shadow first (the letters with their outline, shifted), then the outline, then the letters. A new size scales
        // the effects too, as in DocPilot.
        const ow = (run.outline?.width || 0) * f;
        if (run.shadow) {
          g.save(); g.fillStyle = run.shadow.color; g.strokeStyle = run.shadow.color; g.lineJoin = 'round'; g.lineWidth = ow * 2;
          if (run.shadow.blur) g.filter = `blur(${run.shadow.blur * f}px)`;
          const sx = run.x + run.shadow.dx * f; const sy = y + run.shadow.dy * f;
          if (ow) g.strokeText(l, sx, sy);
          g.fillText(l, sx, sy);
          g.restore();
        }
        if (ow) { g.save(); g.strokeStyle = run.outline.color; g.lineJoin = 'round'; g.lineWidth = ow * 2; g.strokeText(l, run.x, y); g.restore(); }
        g.fillText(l, run.x, y);
      }
      const m = g.measureText(l);
      const b = [run.x - m.actualBoundingBoxLeft, y - m.actualBoundingBoxAscent, run.x + m.actualBoundingBoxRight, y + m.actualBoundingBoxDescent];
      box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
    });
    boxes.push(box);
  });
  let res = c;
  if (s.photo) {
    // Phone photo: slight keystone (top narrower), light falling off to one corner, blur, sensor noise.
    const o = s.photo; const r = rng(o.seed);
    const p2 = document.createElement('canvas'); p2.width = s.w; p2.height = s.h;
    const q = p2.getContext('2d');
    q.fillStyle = '#808080'; q.fillRect(0, 0, s.w, s.h);
    q.filter = `blur(${o.blur}px)`;
    for (let y = 0; y < s.h; y += 2) {
      const k = 1 - o.tilt * (1 - y / s.h);
      const w = s.w * k;
      q.drawImage(c, 0, y, s.w, 2, (s.w - w) / 2, y, w, 2);
    }
    q.filter = 'none';
    const d = q.getImageData(0, 0, s.w, s.h); const px = d.data;
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const k = (y * s.w + x) * 4;
      const f = 1 - o.light * Math.hypot(x / s.w, y / s.h) / Math.SQRT2;
      const n = (r() - 0.5) * 2 * o.noise;
      for (let ch = 0; ch < 3; ch++) px[k + ch] = px[k + ch] * f + n;
    }
    q.putImageData(d, 0, 0);
    res = p2;
    // Boxes follow the keystone (horizontally only, a few pixels).
    for (const b of boxes) { const k = 1 - o.tilt * (1 - b[1] / s.h); b[0] = (s.w - s.w * k) / 2 + b[0] * k; b[2] = (s.w - s.w * k) / 2 + b[2] * k; }
  }
  if (s.table) {
    // The sheet photographed on a table: placed in perspective onto wood, light falling off, a soft shadow, blur, noise.
    const t = s.table; const r = rng(t.seed);
    // Homography from four points to four points (8 unknowns, Gauss elimination).
    const homography = (from, to) => {
      const A = [];
      from.forEach(([x, y], k) => { const [u, v] = to[k]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]); });
      for (let c = 0; c < 8; c++) {
        let p = c; for (let q2 = c + 1; q2 < 8; q2++) if (Math.abs(A[q2][c]) > Math.abs(A[p][c])) p = q2;
        [A[c], A[p]] = [A[p], A[c]];
        for (let q2 = 0; q2 < 8; q2++) { if (q2 === c) continue; const f = A[q2][c] / A[c][c]; for (let k = c; k < 9; k++) A[q2][k] -= f * A[c][k]; }
      }
      return [...A.map((row, k) => row[8] / row[k]), 1];
    };
    const apply = (Hm, x, y) => { const d = Hm[6] * x + Hm[7] * y + Hm[8]; return [(Hm[0] * x + Hm[1] * y + Hm[2]) / d, (Hm[3] * x + Hm[4] * y + Hm[5]) / d]; };
    const flatCorners = [[0, 0], [s.w, 0], [s.w, s.h], [0, s.h]];
    const toPhoto = homography(flatCorners, t.corners); const toFlat = homography(t.corners, flatCorners);
    const rgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
    const [wa, wb] = t.wood.map(rgb);
    const src = res.getContext('2d').getImageData(0, 0, s.w, s.h).data;
    const P = document.createElement('canvas'); P.width = t.W; P.height = t.H;
    const pq = P.getContext('2d'); const pd = pq.createImageData(t.W, t.H); const px = pd.data;
    for (let y = 0; y < t.H; y++) for (let x = 0; x < t.W; x++) {
      const k = (y * t.W + x) * 4;
      const [u0, v0] = apply(toFlat, x + 0.5, y + 0.5); const u = u0 - 0.5; const v = v0 - 0.5;
      let col;
      if (u >= 0 && v >= 0 && u < s.w - 1 && v < s.h - 1) {
        const x0 = Math.floor(u); const y0 = Math.floor(v); const ax = u - x0; const ay = v - y0;
        col = [0, 1, 2].map((ch) => { const p = (xx, yy) => src[(yy * s.w + xx) * 4 + ch]; return (p(x0, y0) * (1 - ax) + p(x0 + 1, y0) * ax) * (1 - ay) + (p(x0, y0 + 1) * (1 - ax) + p(x0 + 1, y0 + 1) * ax) * ay; });
      } else {
        const g = 0.5 + 0.5 * Math.sin((y + 9 * Math.sin(x / 85)) / 6);
        col = [0, 1, 2].map((ch) => wa[ch] * (1 - g) + wb[ch] * g);
      }
      // Light falls off towards the bottom right; a soft shadow lies across the left part.
      const fall = 1 - t.light * Math.hypot(x / t.W, y / t.H) / Math.SQRT2;
      const band = Math.max(0, Math.min(1, (0.42 - (x / t.W + 0.35 * y / t.H)) / 0.18));
      const f = fall * (1 - t.shadow * band);
      const n = (r() - 0.5) * 2 * t.noise;
      for (let ch = 0; ch < 3; ch++) px[k + ch] = col[ch] * f + n;
      px[k + 3] = 255;
    }
    pq.putImageData(pd, 0, 0);
    const B = document.createElement('canvas'); B.width = t.W; B.height = t.H;
    const bq = B.getContext('2d'); bq.filter = `blur(${t.blur}px)`; bq.drawImage(P, 0, 0); bq.filter = 'none';
    P.width = 0;
    const flat = boxes.map((b) => b.slice());
    const photoBoxes = flat.map((b) => { const pts = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => apply(toPhoto, x, y)); return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]; });
    window.__bench = window.__bench || {};
    window.__bench[`${s.id}${edited ? '-edited' : ''}`] = B;
    return { data: B.toDataURL('image/jpeg', t.jpeg), boxes: photoBoxes, flat: { boxes: flat, w: s.w, h: s.h }, corners: t.corners, W: t.W, H: t.H };
  }
  window.__bench = window.__bench || {};
  window.__bench[`${s.id}${edited ? '-edited' : ''}${omit !== undefined ? `-without${omit}` : ''}`] = res;
  const mime = s.photo ? 'image/jpeg' : 'image/png';
  return { data: res.toDataURL(mime, s.photo ? s.photo.jpeg : undefined), boxes };
}

/**
 * How visible are the spots where DocPilot removed the letters of a paragraph from the image (before the new text is
 * set on top)? The image after removing (from __eraseLog, filled by eraseInImages) is compared with the picture drawn
 * without this paragraph, in the boxes of the removed words. A pixel-by-pixel difference would favour a smooth, blurred
 * fill over a continued texture, so two things the eye sees are compared instead: the slightly smoothed colour (shapes,
 * edges, shadows of old letters, colour steps) and the local graininess (a smooth patch in a grainy area).
 * Returns { mean, visible: share of pixels that differ visibly (above 12), warn: DocPilot showed a hint } or null.
 */
function holeScore({ key }) {
  const log = globalThis.__eraseLog || []; globalThis.__eraseLog = null;
  const truth = window.__bench[key];
  if (!log.length || !truth) return null;
  const W = truth.width; const H = truth.height;
  const T = truth.getContext('2d').getImageData(0, 0, W, H).data;
  let sum = 0; let n = 0; let vis = 0; let warn = false;
  for (const e of log) {
    if (e.W !== W || e.H !== H) continue;
    warn = warn || !!e.warn;
    const A = e.img.data;
    const inArea = new Uint8Array(W * H);
    for (const r of e.rects) {
      const pad = Math.round((r[3] - r[1]) * 0.12);
      for (let y = Math.max(0, Math.floor(r[1] - pad)); y < Math.min(H, Math.ceil(r[3] + pad)); y++) for (let x = Math.max(0, Math.floor(r[0] - pad)); x < Math.min(W, Math.ceil(r[2] + pad)); x++) inArea[y * W + x] = 1;
    }
    let x0 = W; let y0 = H; let x1 = 0; let y1 = 0;
    for (let k = 0; k < W * H; k++) if (inArea[k]) { const x = k % W; const y = (k - x) / W; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (x1 < x0) continue;
    // Work area with a margin for the filters.
    const M = 4; const ax = Math.max(0, x0 - M); const ay = Math.max(0, y0 - M); const bx = Math.min(W, x1 + M + 1); const by = Math.min(H, y1 + M + 1);
    const w = bx - ax; const h = by - ay;
    const chan = (src, ch) => { const o = new Float64Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = ch < 3 ? src[((ay + y) * W + ax + x) * 4 + ch] : (src[((ay + y) * W + ax + x) * 4] * 0.299 + src[((ay + y) * W + ax + x) * 4 + 1] * 0.587 + src[((ay + y) * W + ax + x) * 4 + 2] * 0.114); return o; };
    // Box mean over (2r+1)^2 with an integral image.
    const boxMean = (v, rad) => {
      const I = new Float64Array((w + 1) * (h + 1));
      for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += v[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
      const o = new Float64Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const xa = Math.max(0, x - rad); const xb = Math.min(w, x + rad + 1); const ya = Math.max(0, y - rad); const yb = Math.min(h, y + rad + 1);
        o[y * w + x] = (I[yb * (w + 1) + xb] - I[ya * (w + 1) + xb] - I[yb * (w + 1) + xa] + I[ya * (w + 1) + xa]) / ((xb - xa) * (yb - ya));
      }
      return o;
    };
    const smooth = (src) => [0, 1, 2].map((ch) => boxMean(boxMean(chan(src, ch), 1), 1));
    const grain = (src) => { const l = chan(src, 3); const m = boxMean(l, 3); const m2 = boxMean(l.map((v) => v * v), 3); return m.map((v, k) => Math.sqrt(Math.max(0, m2[k] - v * v))); };
    const sa = smooth(A); const st = smooth(T); const ga = grain(A); const gt = grain(T);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!inArea[(ay + y) * W + ax + x]) continue;
      const k = y * w + x;
      const d = (Math.abs(sa[0][k] - st[0][k]) + Math.abs(sa[1][k] - st[1][k]) + Math.abs(sa[2][k] - st[2][k])) / 3 + Math.abs(ga[k] - gt[k]);
      sum += d; n++; if (d > 12) vis++;
    }
  }
  // The image after removing the letters, for the pictures of the report.
  const last = log[log.length - 1];
  const c = document.createElement('canvas'); c.width = last.W; c.height = last.H;
  c.getContext('2d').putImageData(last.img, 0, 0);
  window.__bench[`${key}-erased`] = c;
  return n ? { mean: sum / n, visible: vis / n, warn } : null;
}

/** Is the font installed for the canvas? Compares widths with the fallback fonts (an installed one differs from one of them). */
function fontAvailable(name) {
  const g = document.createElement('canvas').getContext('2d');
  const t = 'Hamburgefonstiv 0123 äöü';
  return ['monospace', 'serif', 'sans-serif'].some((fb) => {
    g.font = `40px ${fb}`; const a = g.measureText(t).width;
    g.font = `40px "${name}", ${fb}`; return Math.abs(g.measureText(t).width - a) > 0.5;
  });
}

const norm = (t) => t.replace(/\s+/g, ' ').trim();
function similarity(a, b) {
  a = norm(a); b = norm(b);
  if (!a.length && !b.length) return 1;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = dp[j]; dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return 1 - dp[b.length] / Math.max(a.length, b.length);
}
const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
const median = (a) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : null; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const pct = (v) => (v === null || v === undefined ? '–' : `${Math.round(v * 100)} %`);
const num = (v, d = 1) => (v === null || v === undefined ? '–' : v.toFixed(d));

/** Report section on shadows and outlines: what the samples have, what DocPilot found, and found where there is none. */
function fxReport(all) {
  const runs = all.filter((r) => r.fx);
  if (!runs.some((r) => r.fx.shadow || r.fx.outline)) return [];
  const desc = (sh, ol) => [sh ? `shadow ${Math.round(sh.dx)},${Math.round(sh.dy)}${sh.blur ? ` blur ${sh.blur}` : ''}${sh.color ? ` rgb(${sh.color.join(',')})` : ''}` : null, ol ? `outline ${ol.width}${ol.color ? ` rgb(${ol.color.join(',')})` : ''}` : null].filter(Boolean).join(' + ') || 'none';
  const sh = runs.filter((r) => r.fx.shadow); const ol = runs.filter((r) => r.fx.outline);
  const falseSh = runs.filter((r) => !r.fx.shadow && r.fx.gotShadow).length; const falseOl = runs.filter((r) => !r.fx.outline && r.fx.gotOutline).length;
  const fx = runs.filter((r) => r.fx.shadow || r.fx.outline);
  return [
    '', '## Text effects: shadow and outline', '',
    `Shadows found: ${sh.filter((r) => r.fx.gotShadow).length} of ${sh.length} (offset off by ${num(mean(sh.filter((r) => r.fx.shadowErr !== null).map((r) => r.fx.shadowErr)))} px on average).`,
    `Outlines found: ${ol.filter((r) => r.fx.gotOutline).length} of ${ol.length} (width off by ${num(mean(ol.filter((r) => r.fx.widthErr !== null).map((r) => Math.abs(r.fx.widthErr))))} px on average).`,
    `Found where there is none: ${falseSh} shadows and ${falseOl} outlines in ${runs.length} changed paragraphs.`,
    `Paragraphs with effects: hole ${num(mean(fx.filter((r) => r.hole).map((r) => r.hole.mean)))}, visible ${pct(mean(fx.filter((r) => r.hole).map((r) => r.hole.visible)))}, edit difference ${num(mean(fx.filter((r) => r.editDiff !== null).map((r) => r.editDiff)))}.`,
    '', '| Sample | Font | Effects (true) | Found | Hole | Visible | Edit difference |', '|---|---|---|---|---|---|---|',
    ...runs.filter((r) => r.fx.shadow || r.fx.outline || r.fx.gotShadow || r.fx.gotOutline).map((r) => `| ${r.id} | ${r.font}${r.bold ? ' bold' : ''} | ${desc(r.fx.shadow, r.fx.outline)} | ${desc(r.fx.gotShadow, r.fx.gotOutline)} | ${num(r.hole?.mean)} | ${pct(r.hole?.visible)} | ${num(r.editDiff)} |`),
  ];
}

(async () => {
  const app = await electron.launch({
    executablePath: process.env.DP_EXE || require('electron'),
    args: [...(process.env.DP_EXE ? [] : [root]), '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
    env: { ...process.env, DP_USER_DATA: path.join(work, 'userdata'), ELECTRON_RUN_AS_NODE: undefined },
  });
  const page = await app.firstWindow();
  await page.setViewportSize?.({ width: 1440, height: 900 }).catch(() => {});
  await page.waitForFunction(() => !!window.__app);
  const wait = (ms) => page.waitForTimeout(ms);
  const idle = () => page.waitForFunction(() => !document.querySelector('.prog'), null, { timeout: 300000 });
  const setOpen = (p) => app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [x] }); dialog.showMessageBox = async () => ({ response: 0 }); }, p);
  const closeAll = () => page.evaluate(async () => { const a = window.__app; for (const d of [...a.docs]) { d.dirty = false; await a.closeDoc(d, true); } });
  const rendered = () => page.waitForFunction(() => { const p = window.__app.viewer.node(0); return p && p.layers && p.textLayer && !p.task && p.stale === false; }, null, { timeout: 60000 });

  // Fonts of the samples that are not installed but come with DocPilot: loaded into the page under their own names.
  const wanted = new Set(samples().flatMap((s) => (s.runs || []).map((r) => r.font)));
  for (const f of bundledFaces()) {
    if (!wanted.has(f.family) || (await page.evaluate(fontAvailable, f.family) && !(await page.evaluate((n) => [...document.fonts].some((x) => x.family === n), f.family)))) continue;
    await page.evaluate(async ({ family, bold, italic, data }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const face = new window.FontFace(family, bytes, { weight: bold ? '700' : '400', style: italic ? 'italic' : 'normal' });
      await face.load(); document.fonts.add(face);
    }, { ...f, data: fs.readFileSync(f.file).toString('base64') });
  }

  const results = [];
  const skipped = [];
  for (const s of samples()) {
    if (only && !only.test(s.id)) continue;
    const missing = [...new Set(s.runs.map((r) => r.font))].filter(Boolean);
    const absent = [];
    for (const f of missing) if (!(await page.evaluate(fontAvailable, f))) absent.push(f);
    if (absent.length) { skipped.push({ id: s.id, fonts: absent }); continue; }

    const ext = s.photo || s.table ? 'jpg' : 'png';
    const drawn = await page.evaluate(drawSample, { s, edited: false });
    const input = path.join(work, `${s.id}.${ext}`);
    fs.writeFileSync(input, Buffer.from(drawn.data.split(',')[1], 'base64'));
    fs.copyFileSync(input, path.join(out, `${s.id}.${ext}`));
    const expected = await page.evaluate(drawSample, { s, edited: true });
    fs.writeFileSync(path.join(out, `${s.id}-expected.${ext}`), Buffer.from(expected.data.split(',')[1], 'base64'));

    // Open like a user: "Create PDF from file" (later: Open), text recognition starts by itself.
    await closeAll();
    await setOpen(input);
    // DP_BENCH_NOAI=1: the same build without the optional AI package (to compare with and without it).
    await page.evaluate(([dbg, noAi]) => { globalThis.__fontMatchLog = []; globalThis.__ocrTimes = []; globalThis.__ocrPictures = dbg ? [] : null; globalThis.__ocrRaw = dbg ? [] : null; globalThis.__aiOff = noAi; }, [!!process.env.DP_BENCH_DEBUG, !!process.env.DP_BENCH_NOAI]);
    // DP_BENCH_HIDE: the sample's own fonts count as not installed (see hiddenFor).
    await page.evaluate((h) => { globalThis.__hideFonts = h; }, hiddenFor(s));
    const t0 = Date.now();
    await page.evaluate(() => window.__app.tools.createFromFile());
    await page.waitForFunction(() => !!window.__app.doc, null, { timeout: 60000 });
    await page.evaluate(() => window.__app.doc.scanCheck); await idle();
    const seconds = (Date.now() - t0) / 1000;
    // Time spent on finding the fonts (part of the above).
    const fontSeconds = await page.evaluate(() => (globalThis.__fontMatchLog || []).filter((l) => l.ms !== undefined).reduce((t, l) => t + l.ms, 0) / 1000);
    if (process.env.DP_BENCH_DEBUG) console.log('parts', JSON.stringify(await page.evaluate(() => globalThis.__ocrTimes)));
    if (process.env.DP_BENCH_DEBUG === '2') for (const l of await page.evaluate(() => globalThis.__ocrRaw || [])) console.log(`raw ${s.id} [${l.box}] conf ${l.conf}: ${l.words}`);
    if (process.env.DP_BENCH_DEBUG) (await page.evaluate(() => globalThis.__ocrPictures || [])).forEach((u, k) => fs.writeFileSync(path.join(out, `${s.id}-ocr${k || ''}.png`), Buffer.from(u.split(',')[1], 'base64')));
    if (process.env.DP_BENCH_DEBUG) console.log(JSON.stringify(await page.evaluate(() => (globalThis.__fontMatchLog || []).filter((l) => l.ms !== undefined))));
    // DP_BENCH_DEBUG=2: per group of paragraphs the pre-selection (30 best) and the ranking after the comparison.
    if (process.env.DP_BENCH_DEBUG === '2') for (const l of await page.evaluate(() => (globalThis.__fontMatchLog || []).filter((x) => x.pre))) console.log(`match "${l.text.slice(0, 60)}"\n  pre: ${l.pre.slice(0, 30).map((x) => `${x[0]}${x[1] ? ' B' : ''}${x[2] ? ' I' : ''} ${x[3]}`).join(', ')}\n  ranked: ${l.ranked.slice(0, 8).map((x) => `${x[0]}${x[1] ? ' B' : ''}${x[2] ? ' I' : ''} ${x[3]}`).join(', ')}`);
    // A sheet photographed on a table: was it found (how exactly: mean distance of the corners in % of the sheet's
    // diagonal)? Then it is straightened, as the note after opening offers, and read again.
    let sheet = null; let straightened = false;
    // Offered for a photo that is no photographed sheet (a phone photo of the whole page, a picture)?
    const falseOffer = !s.table && await page.evaluate(() => !!window.__app.doc.sheet);
    if (falseOffer) console.log(`${s.id}: straightening offered, though it shows no sheet on a table`);
    if (s.table) {
      const found = await page.evaluate(() => window.__app.doc.sheet || null);
      const diag = Math.hypot(drawn.corners[2][0] - drawn.corners[0][0], drawn.corners[2][1] - drawn.corners[0][1]);
      sheet = found ? { found: true, err: mean(found.map(([x, y], k) => Math.hypot(x * drawn.W - drawn.corners[k][0], y * drawn.H - drawn.corners[k][1]))) / diag } : { found: false, err: null };
      const t1 = Date.now();
      straightened = await page.evaluate(async (light) => { const t = window.__app.tools; return t.straightenDetected ? t.straightenDetected(0, { light }) : false; }, !process.env.DP_BENCH_NOLIGHT);
      if (straightened) { await idle(); sheet.seconds = (Date.now() - t1) / 1000; }
      sheet.straightened = !!straightened;
    }
    // Where the paragraphs lie: on the straightened sheet as drawn, on the photo itself otherwise.
    const W0 = straightened ? s.w : (drawn.W || s.w); const boxes0 = straightened ? drawn.flat.boxes : drawn.boxes;
    await page.evaluate(() => { window.__app.viewer.setZoom('page'); }); await wait(300); await rendered();
    await page.evaluate(() => window.__app.tools.openGroup('edit')); await page.waitForSelector('.eb', { timeout: 60000 }).catch(() => {}); await wait(300);

    // Blocks of recognized text, in image pixels.
    const info = await page.evaluate(async (W) => {
      const a = window.__app; const vb = a.viewer.viewport(0).viewBox; const k = W / (vb[2] - vb[0]);
      const objs = (await a.editor.objects(0)).filter((o) => o.kind === 'text' && o.ocr);
      return { k, pageH: vb[3] - vb[1], blocks: objs.map((o) => { const c = a.editor.sampleOcr(0, o); return { text: o.text, family: o.family, bold: !!o.bold, italic: !!o.italic, size: o.size * k, fonts: o.fonts ? o.fonts.map((f) => f.family) : null, approx: !!o.fontApprox, color: c?.text || null, rect: [o.rect[0] * k, (vb[3] - o.rect[3]) * k, o.rect[2] * k, (vb[3] - o.rect[1]) * k] }; }) };
    }, W0);
    if (process.env.DP_BENCH_DEBUG === '2') console.log(`blocks of ${s.id}: ${info.blocks.map((b) => `"${b.text}" [${b.rect.map(Math.round)}]`).join(', ')}\nparagraph boxes: ${boxes0.map((b) => `[${b.map(Math.round)}]`).join(', ')}`);

    const runs = [];
    for (let r = 0; r < s.runs.length; r++) {
      const run = s.runs[r]; const box = boxes0[r];
      const inBox = (b) => { const cx = (b.rect[0] + b.rect[2]) / 2; const cy = (b.rect[1] + b.rect[3]) / 2; return cx >= box[0] - 4 && cx <= box[2] + 4 && cy >= box[1] - 4 && cy <= box[3] + 4; };
      const hits = info.blocks.filter(inBox);
      const text = hits.map((b) => b.text).join(' ');
      const main = hits.sort((a, b) => b.text.length - a.text.length)[0] || null;
      const fam = (n) => String(n || '').toLowerCase();
      const top3 = main ? (main.fonts || [main.family]).slice(0, 3).map(fam) : [];
      const res = {
        run: r, font: run.font, px: run.px, bold: !!run.bold, italic: !!run.italic,
        read: similarity(text, run.text), blocks: hits.length,
        found: main ? main.family : null, top3: main ? (main.fonts || [main.family]).slice(0, 3) : [], approx: main ? main.approx : null,
        fontOk: main ? fam(main.family) === fam(run.font) : false, fontTop3: top3.includes(fam(run.font)),
        boldOk: main ? main.bold === !!run.bold : false, italicOk: main ? main.italic === !!run.italic : false,
        sizeErr: main ? main.size / run.px - 1 : null,
        colorErr: main && main.color ? Math.hypot(...main.color.map((v, k) => v * 255 - hex(run.color)[k])) : null,
      };
      // Change one word or the size (as a user would) and compare with the expected picture.
      // (Not on the photographed sheets: there is no expected picture to compare with.)
      const change = s.table ? null : main && run.edit && main.text.includes(run.edit[0]) ? 'word' : main && run.resize ? 'size' : null;
      if (change) {
        // The picture without this paragraph: the background that should appear where its letters are removed.
        await page.evaluate(drawSample, { s, edited: false, omit: r });
        const ok = await page.evaluate(async ([t, from, to, f]) => {
          const a = window.__app; const o = (await a.editor.objects(0)).find((x) => x.kind === 'text' && x.ocr && x.text === t);
          if (!o) return false;
          globalThis.__eraseLog = []; globalThis.__eraseDetail = [];
          const t0 = performance.now();
          if (f) await a.editor.replaceText(o, 0, o.text, null, { size: o.size * f });
          else await a.editor.replaceText(o, 0, o.text.replace(from, to), null, {});
          const ms = performance.now() - t0;
          // The block as DocPilot set it again: its colour and its place (to see whether it covers anything).
          const vb = a.viewer.viewport(0).viewBox;
          const blocks = (await a.editor.objects(0)).filter((x) => x.kind === 'text' && !x.ocr);
          const want = f ? o.text.replace(/\s+/g, ' ') : to;
          const set = blocks.find((x) => x.text.replace(/\s+/g, ' ').includes(want));
          // The shadow and outline DocPilot found in the image (in image pixels).
          const fx = (globalThis.__eraseLog || []).map((e) => e.fx).find(Boolean) || null;
          // Whether the AI package filled the spot (and the score of DocPilot's own fill).
          const aiFill = (globalThis.__eraseLog || []).some((e) => e.ai); const visibility = Math.max(0, ...(globalThis.__eraseLog || []).map((e) => e.visibility || 0));
          return { color: set?.color || null, ms, rect: set ? [set.rect[0], vb[3] - set.rect[3], set.rect[2], vb[3] - set.rect[1]] : null, scale: vb[2] - vb[0], notes: a.editor.lastNotes || [], fx, aiFill, visibility };
        }, [main.text, run.edit?.[0], run.edit?.[1], change === 'size' ? run.resize : 0]);
        res.edited = !!ok; res.change = change; res.resize = run.resize || null;
        res.editMs = ok ? ok.ms : null; res.notes = ok?.notes || []; res.aiFill = !!ok?.aiFill; res.visibility = ok?.visibility ?? null;
        // Effects: what the sample has and what DocPilot found (offset and width errors in image pixels).
        if (ok) {
          const got = ok.fx || {};
          res.fx = {
            shadow: run.shadow ? { dx: run.shadow.dx, dy: run.shadow.dy, blur: run.shadow.blur || 0 } : null, outline: run.outline ? { width: run.outline.width } : null,
            gotShadow: got.shadow || null, gotOutline: got.outline || null,
            shadowErr: run.shadow && got.shadow ? Math.hypot(got.shadow.dx - run.shadow.dx, got.shadow.dy - run.shadow.dy) : null,
            widthErr: run.outline && got.outline ? got.outline.width - run.outline.width : null,
          };
        }
        // Colour: of the text as DocPilot sets it again (taken from the full image), else as shown on the screen.
        if (ok?.color) res.colorErr = Math.hypot(...ok.color.map((v, k) => v * 255 - hex(run.color)[k]));
        // How well the spots of the removed letters were filled: compared with the true background (see holeScore).
        res.hole = ok ? await page.evaluate(holeScore, { key: `${s.id}-without${r}` }) : null;
        if (process.env.DP_BENCH_DEBUG) console.log(`erase ${s.id} ${r} ${res.hole ? res.hole.visible.toFixed(3) : "-"}`, JSON.stringify(await page.evaluate(() => globalThis.__eraseDetail)));
        // Does the text as set again cover another paragraph or element of the picture?
        if (ok?.rect) {
          const k = s.w / ok.scale; const b = ok.rect.map((v) => v * k);
          const others = [...drawn.boxes.map((x, j) => (j === r ? null : { name: `paragraph ${j + 1}`, box: x })), ...(s.shapes || []).map((sh) => ({ name: sh.name || 'shape', box: sh.circle ? [sh.x - sh.r, sh.y - sh.r, sh.x + sh.r, sh.y + sh.r] : [sh.x, sh.y, sh.x + sh.w, sh.y + sh.h] }))].filter(Boolean);
          res.covers = others.filter((o) => Math.min(b[2], o.box[2]) - Math.max(b[0], o.box[0]) > 2 && Math.min(b[3], o.box[3]) - Math.max(b[1], o.box[1]) > 2).map((o) => o.name);
        }
      } else res.edited = false;
      runs.push(res);
    }

    // A photographed sheet: the page as DocPilot shows it now (straightened, or the photo), for the report.
    if (s.table) {
      const shotData = await page.evaluate(async () => { const a = window.__app; const { canvas } = await a.viewer.renderToCanvas(0, 110, { noAnnots: true }); const u = canvas.toDataURL('image/jpeg', 0.85); canvas.width = 0; return u; });
      fs.writeFileSync(path.join(out, `${s.id}-result.jpg`), Buffer.from(shotData.split(',')[1], 'base64'));
      results.push({ id: s.id, kind: s.kind, bgType: 'photographed sheet', seconds, fontSeconds, sheet, runs });
      console.log(`${s.id}: ${seconds.toFixed(1)} s, sheet ${sheet.found ? `found (corners off by ${pct(sheet.err)})` : 'not found'}${sheet.straightened ? `, straightened in ${sheet.seconds.toFixed(1)} s` : ''}, ${runs.map((r) => `${r.font} → ${r.found || '?'} (${r.fontOk ? 'ok' : r.fontTop3 ? 'top3' : 'no'}), read ${pct(r.read)}`).join('; ')}`);
      continue;
    }
    // DocPilot's result at the resolution of the image, compared with the expected picture, per paragraph.
    const cmp = await page.evaluate(async ({ id, W, boxes, photo }) => {
      const a = window.__app; const vb = a.viewer.viewport(0).viewBox;
      const { canvas } = await a.viewer.renderToCanvas(0, (72 * W) / (vb[2] - vb[0]), { noAnnots: true });
      const exp = window.__bench[`${id}-edited`];
      const g1 = canvas.getContext('2d').getImageData(0, 0, exp.width, exp.height).data;
      const g2 = exp.getContext('2d').getImageData(0, 0, exp.width, exp.height).data;
      const mae = boxes.map((b) => {
        const pad = Math.round((b[3] - b[1]) * 0.25);
        let sum = 0; let n = 0;
        for (let y = Math.max(0, Math.floor(b[1] - pad)); y < Math.min(exp.height, b[3] + pad); y++) for (let x = Math.max(0, Math.floor(b[0] - pad)); x < Math.min(exp.width, b[2] + pad * 6); x++) {
          const k = (y * exp.width + x) * 4;
          sum += (Math.abs(g1[k] - g2[k]) + Math.abs(g1[k + 1] - g2[k + 1]) + Math.abs(g1[k + 2] - g2[k + 2])) / 3; n++;
        }
        return n ? sum / n : null;
      });
      const data = canvas.toDataURL(photo ? 'image/jpeg' : 'image/png', 0.9);
      canvas.width = 0;
      return { mae, data };
    }, { id: s.id, W: s.w, boxes: expected.boxes, photo: !!s.photo });
    fs.writeFileSync(path.join(out, `${s.id}-edited.${ext}`), Buffer.from(cmp.data.split(',')[1], 'base64'));
    runs.forEach((r, k) => { r.editDiff = r.edited ? cmp.mae[k] : null; });
    // The image with all letters of the changed paragraphs removed (before the new text is set on top).
    const erased = await page.evaluate((id) => { const keys = Object.keys(window.__bench).filter((k) => k.startsWith(`${id}-without`) && k.endsWith('-erased')); const c = keys.length ? window.__bench[keys[keys.length - 1]] : null; return c ? c.toDataURL('image/png') : null; }, s.id);
    if (erased) fs.writeFileSync(path.join(out, `${s.id}-erased.png`), Buffer.from(erased.split(',')[1], 'base64'));
    const bgType = s.photo ? 'phone photo' : s.bg?.gradient ? 'gradient' : s.bg?.scene ? 'photo' : s.bg?.stripes || s.bg?.dots || s.bg?.texture ? 'pattern' : s.bg?.paper ? 'paper' : 'plain';
    results.push({ id: s.id, kind: s.kind, bgType, seconds, fontSeconds, runs, falseOffer });
    console.log(`${s.id}: ${seconds.toFixed(1)} s (fonts ${fontSeconds.toFixed(1)} s), ${runs.map((r) => `${r.font}${r.bold ? ' B' : ''}${r.italic ? ' I' : ''} → ${r.found || '?'} (${r.fontOk ? 'ok' : r.fontTop3 ? 'top3' : 'no'}), size ${pct(r.sizeErr)}, read ${pct(r.read)}, diff ${num(r.editDiff)}${r.hole ? `, hole ${num(r.hole.mean)}/${pct(r.hole.visible)}${r.hole.warn ? ' hint' : ''}` : ''}${r.covers?.length ? `, covers ${r.covers.join('+')}` : ''}${r.fx?.gotShadow ? `, shadow ${r.fx.gotShadow.dx},${r.fx.gotShadow.dy}` : ''}${r.fx?.gotOutline ? `, outline ${r.fx.gotOutline.width}` : ''}${r.notes?.length ? ` [${r.notes.join(',')}]` : ''}`).join('; ')}`);
  }
  // Quit without questions about unsaved documents.
  await closeAll().catch(() => {});
  await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});

  // Report.
  const all = results.flatMap((s) => s.runs.map((r) => ({ ...r, id: s.id, kind: s.kind, bgType: s.bgType })));
  const summary = (list) => ({
    n: list.length,
    read: mean(list.map((r) => r.read)),
    font: list.filter((r) => r.fontOk).length / (list.length || 1),
    fontTop3: list.filter((r) => r.fontTop3).length / (list.length || 1),
    style: list.filter((r) => r.boldOk && r.italicOk).length / (list.length || 1),
    size: median(list.filter((r) => r.sizeErr !== null).map((r) => Math.abs(r.sizeErr))),
    sizeWithin5: list.filter((r) => r.sizeErr !== null && Math.abs(r.sizeErr) <= 0.05).length / (list.length || 1),
    color: median(list.filter((r) => r.colorErr !== null).map((r) => r.colorErr)),
    editDiff: mean(list.filter((r) => r.editDiff !== null && r.editDiff !== undefined).map((r) => r.editDiff)),
    edited: list.filter((r) => r.edited).length / (list.length || 1),
    hole: mean(list.filter((r) => r.hole).map((r) => r.hole.mean)),
    holeVisible: mean(list.filter((r) => r.hole).map((r) => r.hole.visible)),
    covers: list.filter((r) => r.covers).length ? list.filter((r) => r.covers?.length).length / list.filter((r) => r.covers).length : null,
    hints: list.filter((r) => r.hole?.warn).length,
    coverWarned: list.filter((r) => r.covers?.length).length ? list.filter((r) => r.covers?.length && r.notes?.includes('covers')).length / list.filter((r) => r.covers?.length).length : null,
    falseCoverWarnings: list.filter((r) => !r.covers?.length && r.notes?.includes('covers')).length,
    editMs: mean(list.filter((r) => r.editMs !== null && r.editMs !== undefined).map((r) => r.editMs)),
    // "No installed font matches exactly": share of the read paragraphs (with DP_BENCH_HIDE their font is missing), and
    // how often it is said although the right font was found.
    approx: list.filter((r) => r.read > 0.5 && r.approx !== null).length ? list.filter((r) => r.read > 0.5 && r.approx).length / list.filter((r) => r.read > 0.5 && r.approx !== null).length : null,
    approxFalse: list.filter((r) => r.fontOk && r.approx).length,
  });
  const kinds = [...new Set(all.map((r) => r.kind))];
  const total = { ...summary(all), seconds: mean(results.map((s) => s.seconds)) };
  const byKind = Object.fromEntries(kinds.map((k) => [k, { ...summary(all.filter((r) => r.kind === k)), seconds: mean(results.filter((s) => s.kind === k).map((s) => s.seconds)) }]));
  // Editing: by background and by kind of change (word, larger, smaller).
  const changed = all.filter((r) => r.edited);
  const op = (r) => (r.change === 'size' ? (r.resize > 1 ? 'larger' : 'smaller') : 'word');
  const bgTypes = [...new Set(changed.map((r) => r.bgType))];
  const ops = ['word', 'smaller', 'larger'].filter((o) => changed.some((r) => op(r) === o));
  const byBg = Object.fromEntries(bgTypes.map((k) => [k, summary(changed.filter((r) => r.bgType === k))]));
  const byOp = Object.fromEntries(ops.map((k) => [k, summary(changed.filter((r) => op(r) === k))]));
  const json = { date: new Date().toISOString(), platform: process.platform, total, byKind, byBg, byOp, results, skipped };
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(json, null, 1));
  const base = baselineFile ? JSON.parse(fs.readFileSync(baselineFile, 'utf8')) : null;
  const row = (name, t, b) => `| ${name} | ${t.n} | ${pct(t.read)} | ${pct(t.font)}${b ? ` (${pct(b.font)})` : ''} | ${pct(t.fontTop3)}${b ? ` (${pct(b.fontTop3)})` : ''} | ${pct(t.style)}${b ? ` (${pct(b.style)})` : ''} | ${pct(t.size)}${b ? ` (${pct(b.size)})` : ''} | ${pct(t.sizeWithin5)} | ${num(t.color, 0)} | ${num(t.editDiff)}${b ? ` (${num(b.editDiff)})` : ''} | ${num(t.seconds)} s${b ? ` (${num(b.seconds)} s)` : ''} |`;
  const lines = [
    '# Text recognition in images: measurements', '', `${json.date.slice(0, 10)}, ${process.platform}${base ? `; in brackets: ${base.date.slice(0, 10)}` : ''}`, '',
    'Read: share of characters read correctly. Font: right font as the best match / among the three best. Style: bold and italic right.',
    'Size: median deviation from the true size; within 5 %: share of paragraphs. Colour: median distance (0 to 441, below 20 is hardly visible).',
    'Edit difference: mean difference per pixel between DocPilot\'s result after changing one word and the expected picture (0 = identical).', '',
    '| Samples | Paragraphs | Read | Font | Font top 3 | Style | Size | Within 5 % | Colour | Edit difference | Time per image |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    row('All', total, base?.total),
    ...kinds.map((k) => row(k, byKind[k], base?.byKind?.[k])),
    '', `"No installed font matches exactly": said for ${pct(total.approx)} of the read paragraphs${process.env.DP_BENCH_HIDE ? ' (their own font made unavailable)' : ''}, ${total.approxFalse} times although the right font was found.`,
    ...(results.some((x) => x.sheet) ? (() => {
      const sh = results.filter((x) => x.sheet).map((x) => x.sheet);
      const errs = sh.filter((x) => x.found).map((x) => x.err); const secs = sh.filter((x) => x.straightened).map((x) => x.seconds);
      return ['', `Sheets photographed on a table (kind "table"): found ${sh.filter((x) => x.found).length} of ${sh.length}, corners off by ${pct(mean(errs))} of the sheet's diagonal on average (at most ${pct(errs.length ? Math.max(...errs) : null)}), straightened ${sh.filter((x) => x.straightened).length}${secs.length ? ` (straightening and reading again ${num(mean(secs))} s)` : ''}.`];
    })() : []),
    '', '## Editing: removed letters and changed sizes', '',
    'Hole: how much the spots of the removed letters differ from the true background (smoothed colour plus graininess, mean; 0 = invisible).',
    'Visible: share of these pixels that differ visibly. Covers: share of changes whose new text lies over another paragraph or element.',
    'Hints: how often DocPilot said that the spot may be visible. Warned: share of the covering changes where DocPilot warned',
    '(in brackets: warnings without covering). Time: one change, in the app.', '',
    '| Background / change | Changes | Hole | Visible | Edit difference | Covers | Warned | Hints | Time |', '|---|---|---|---|---|---|---|---|---|',
    ...[...bgTypes.map((k) => [k, byBg[k], base?.byBg?.[k]]), ...ops.map((k) => [k, byOp[k], base?.byOp?.[k]])].map(([k, t, b]) => `| ${k} | ${t.n} | ${num(t.hole)}${b ? ` (${num(b.hole)})` : ''} | ${pct(t.holeVisible)}${b ? ` (${pct(b.holeVisible)})` : ''} | ${num(t.editDiff)}${b ? ` (${num(b.editDiff)})` : ''} | ${pct(t.covers)}${b ? ` (${pct(b.covers)})` : ''} | ${pct(t.coverWarned)}${t.falseCoverWarnings ? ` (+${t.falseCoverWarnings})` : ''} | ${t.hints} | ${num(t.editMs, 0)} ms${b ? ` (${num(b.editMs, 0)} ms)` : ''} |`),
    ...(all.some((r) => r.aiFill) || process.env.DP_BENCH_NOAI ? ['', `AI package: ${process.env.DP_BENCH_NOAI ? 'switched off' : 'used'}; it filled the spot in ${all.filter((r) => r.aiFill).length} of ${all.filter((r) => r.edited).length} changes (hole ${num(mean(all.filter((r) => r.aiFill && r.hole).map((r) => r.hole.mean)))}, visible ${pct(mean(all.filter((r) => r.aiFill && r.hole).map((r) => r.hole.visible)))}).`] : []),
    ...fxReport(all),
    '', '## Per paragraph', '',
    '| Sample | Font (true) | Recognized | Top 3 | Size | Read | Change | Hole | Visible | Edit difference | Covers |', '|---|---|---|---|---|---|---|---|---|---|---|',
    ...all.map((r) => `| ${r.id} | ${r.font}${r.bold ? ' bold' : ''}${r.italic ? ' italic' : ''} | ${r.found || '–'}${r.fontOk ? ' ✓' : ''} | ${r.top3.join(', ') || '–'} | ${r.sizeErr === null ? '–' : `${r.sizeErr > 0 ? '+' : ''}${Math.round(r.sizeErr * 100)} %`} | ${pct(r.read)} | ${r.edited ? op(r) : '–'} | ${num(r.hole?.mean)}${r.hole?.warn ? ' (hint)' : ''} | ${pct(r.hole?.visible)} | ${num(r.editDiff)} | ${r.covers?.join(', ') || '–'} |`),
    ...(skipped.length ? ['', `Skipped (font not installed): ${skipped.map((s) => `${s.id} (${s.fonts.join(', ')})`).join('; ')}`] : []),
  ];
  fs.writeFileSync(path.join(out, 'report.md'), `${lines.join('\n')}\n`);
  console.log(`\n${lines.slice(8, 11 + kinds.length).join('\n')}\n\nReport: ${path.join(out, 'report.md')}`);
})().catch((e) => { console.error(e); process.exit(1); });
