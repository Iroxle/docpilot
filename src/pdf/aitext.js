// Text lines with the optional AI package (PaddleOCR PP-OCRv5 mobile, Apache 2.0): the line detection gives a map of
// how likely each pixel lies in a text line ("DB"), the recognition reads one line at a time and gives, for each step
// along the line, a score per character ("CTC"). Here are the pure parts, without the runtime (see src/ai.js), so they
// can be tested without an interface. Pictures: { data: RGBA, width, height }; boxes [x0, y0, x1, y1] in pixels.

/** Color of a picture at (x, y), bilinear between the four pixels around it. */
function sample(img, x, y, out) {
  const W = img.width; const H = img.height; const d = img.data;
  const fx = Math.max(0, Math.min(W - 1, x - 0.5)); const fy = Math.max(0, Math.min(H - 1, y - 0.5));
  const xa = Math.floor(fx); const ya = Math.floor(fy); const xb = Math.min(W - 1, xa + 1); const yb = Math.min(H - 1, ya + 1);
  const tx = fx - xa; const ty = fy - ya;
  for (let c = 0; c < 3; c++) {
    const a = d[(ya * W + xa) * 4 + c] + (d[(ya * W + xb) * 4 + c] - d[(ya * W + xa) * 4 + c]) * tx;
    const b = d[(yb * W + xa) * 4 + c] + (d[(yb * W + xb) * 4 + c] - d[(yb * W + xa) * 4 + c]) * tx;
    out[c] = a + (b - a) * ty;
  }
  return out;
}

/**
 * Input of the line detection: the picture made at most `limit` pixels on its long side (never larger), with sides that
 * are multiples of 32, in BGR order, normalized with the ImageNet mean and deviation (as in the model's inference.yml).
 * Returns { data: Float32Array of 1 x 3 x h x w, w, h, kx, ky } (kx, ky: size of the input to size of the picture).
 */
export function detInput(img, limit = 960) {
  const W = img.width; const H = img.height;
  const k = Math.min(1, limit / Math.max(W, H));
  const w = Math.max(32, Math.round((W * k) / 32) * 32); const h = Math.max(32, Math.round((H * k) / 32) * 32);
  const data = new Float32Array(3 * w * h);
  // (PaddleOCR applies the values in this order to the channels as they are, B, G and R, the way the model was trained.)
  const mean = [0.485, 0.456, 0.406]; const std = [0.229, 0.224, 0.225];
  const c = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    sample(img, ((x + 0.5) * W) / w, ((y + 0.5) * H) / h, c);
    for (let ch = 0; ch < 3; ch++) data[ch * w * h + y * w + x] = (c[2 - ch] / 255 - mean[ch]) / std[ch];
  }
  return { data, w, h, kx: w / W, ky: h / H };
}

/**
 * Text lines from the probability map of the detection (h x w): connected areas above `thresh` whose mean is at least
 * `boxThresh`, grown by `unclip` x area / perimeter on all sides (the map marks only the core of a line), in pixels of
 * the picture (kx, ky as from detInput). Each { box, score }, top to bottom, then left to right.
 */
export function detBoxes(prob, w, h, kx, ky, W, H, o = {}) {
  const thresh = o.thresh ?? 0.3; const boxThresh = o.boxThresh ?? 0.6; const unclip = o.unclip ?? 1.5;
  const seen = new Uint8Array(w * h); const out = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || prob[i] <= thresh) continue;
    const stack = [i]; seen[i] = 1;
    let x0 = w; let y0 = h; let x1 = -1; let y1 = -1; let n = 0; let s = 0;
    while (stack.length) {
      const q = stack.pop(); const qx = q % w; const qy = (q - qx) / w;
      n++; s += prob[q];
      if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
      if (qx > 0 && !seen[q - 1] && prob[q - 1] > thresh) { seen[q - 1] = 1; stack.push(q - 1); }
      if (qx < w - 1 && !seen[q + 1] && prob[q + 1] > thresh) { seen[q + 1] = 1; stack.push(q + 1); }
      if (qy > 0 && !seen[q - w] && prob[q - w] > thresh) { seen[q - w] = 1; stack.push(q - w); }
      if (qy < h - 1 && !seen[q + w] && prob[q + w] > thresh) { seen[q + w] = 1; stack.push(q + w); }
    }
    const bw = x1 - x0 + 1; const bh = y1 - y0 + 1;
    if (Math.min(bw, bh) < 3 || s / n < boxThresh) continue;
    const grow = (bw * bh * unclip) / (2 * (bw + bh));
    out.push({
      box: [Math.max(0, (x0 - grow) / kx), Math.max(0, (y0 - grow) / ky), Math.min(W, (x1 + 1 + grow) / kx), Math.min(H, (y1 + 1 + grow) / ky)],
      score: s / n,
    });
  }
  return out.sort((a, b) => (Math.abs(a.box[1] - b.box[1]) > Math.min(a.box[3] - a.box[1], b.box[3] - b.box[1]) / 2 ? a.box[1] - b.box[1] : a.box[0] - b.box[0]));
}

/** Input of the recognition for one line: 48 pixels high, as wide as its proportions (48 to 3200), BGR, (v / 255 - 0.5) / 0.5. */
export function recInput(img, box) {
  const bw = Math.max(1, box[2] - box[0]); const bh = Math.max(1, box[3] - box[1]);
  const h = 48; const w = Math.max(48, Math.min(3200, Math.round((bw / bh) * h)));
  const data = new Float32Array(3 * h * w); const c = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    sample(img, box[0] + ((x + 0.5) * bw) / w, box[1] + ((y + 0.5) * bh) / h, c);
    for (let ch = 0; ch < 3; ch++) data[ch * h * w + y * w + x] = (c[2 - ch] / 255 - 0.5) / 0.5;
  }
  return { data, w, h };
}

/** The characters of the recognition model from its inference.yml (PostProcess character_dict): blank first, space last. */
export function charList(yml) {
  const lines = yml.slice(yml.indexOf('character_dict:')).split(/\r?\n/).slice(1);
  const out = [''];
  for (const l of lines) {
    const m = /^ {2}- (.*)$/.exec(l);
    if (!m) break;
    let v = m[1];
    if (/^'.*'$/.test(v)) v = v.slice(1, -1).replace(/''/g, "'");
    else if (/^".*"$/.test(v)) v = JSON.parse(v);
    out.push(v);
  }
  out.push(' ');
  return out;
}

/**
 * The text of a line from the recognition output (T steps x C scores; index 0 = blank, chars as from charList): the
 * best character per step, repeats and blanks dropped. Each character with its place along the line (at0, at1: 0..1, the
 * steps it was read at) and its score. Returns { text, conf (mean score 0..1), chars }.
 */
export function ctcDecode(scores, T, C, chars) {
  const out = []; let last = 0;
  for (let t = 0; t < T; t++) {
    let best = 0; let bv = -Infinity;
    for (let c = 0; c < C; c++) { const v = scores[t * C + c]; if (v > bv) { bv = v; best = c; } }
    if (best && best !== last) out.push({ ch: chars[best] ?? '', at0: t / T, at1: (t + 1) / T, p: bv });
    else if (best && best === last && out.length) out[out.length - 1].at1 = (t + 1) / T;
    last = best;
  }
  const real = out.filter((c) => c.ch !== ' ');
  return { text: out.map((c) => c.ch).join('').replace(/\s+/g, ' ').trim(), conf: real.length ? real.reduce((s, c) => s + c.p, 0) / real.length : 0, chars: out };
}

/**
 * The words of a recognized line in the form text recognition gives them (Tesseract): { text, confidence 0-100, bbox,
 * symbols }, placed along the line box by where their characters were read (half a step of margin), over the full
 * height of the box (DocPilot fits the boxes to the ink later).
 */
export function lineWords(line, box) {
  const bw = box[2] - box[0]; const words = []; let cur = [];
  const flush = () => {
    if (!cur.length) return;
    const step = (cur[0].at1 - cur[0].at0) / 2;
    const a = Math.max(0, cur[0].at0 - step); const b = Math.min(1, cur[cur.length - 1].at1 + step);
    const bbox = { x0: box[0] + a * bw, y0: box[1], x1: box[0] + b * bw, y1: box[3] };
    words.push({
      text: cur.map((c) => c.ch).join(''), confidence: (cur.reduce((s, c) => s + c.p, 0) / cur.length) * 100, bbox,
      symbols: cur.map((c) => ({ text: c.ch, confidence: c.p * 100, bbox: { x0: box[0] + c.at0 * bw, y0: box[1], x1: box[0] + c.at1 * bw, y1: box[3] } })),
    });
    cur = [];
  };
  for (const c of line.chars) { if (c.ch === ' ') flush(); else cur.push(c); }
  flush();
  return words;
}
