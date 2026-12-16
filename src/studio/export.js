// DocPilot Studio: the check before printing (see check.js) and the export: a PDF for a print shop (with bleed, trim
// marks and black text in black ink only), a PDF to share, or the pages as PNG or JPEG pictures.
import { h, icon, toast, busy, canvasBytes, inFolder } from '../util.js';
import { readFont, Doc } from '../document.js';
import { resolveFamily } from '../pdf/ops.js';
import { withDpi } from '../imagefile.js';
import { designToPdf, printPdf } from './pdf.js';
import { checkDesign } from './check.js';
import { paragraphs } from './rich.js';
import { loadHyphenator } from './hyphen.js';
import { showLength } from './model.js';

const dp = window.dp;
const KINDS = [
  ['print', 'PDF for print', 'With bleed and trim marks; black text in black ink only. For a print shop.'],
  ['pdf', 'PDF', 'The pages as they are, to send or to put online. Without the design data, so it is smaller.'],
  ['png', 'PNG picture', 'Without loss: sharp text and edges, larger files.'],
  ['jpeg', 'JPEG picture', 'Smaller files, for photos and social media.'],
];
const LEVELS = { error: ['Problem', 'err'], warn: ['Check', 'warn'], info: ['Note', 'info'] };

/** Loads every font and hyphenation the texts of the design need, so that they can be set right away. */
async function ready(s, design) {
  const wait = [];
  for (const p of design.pages) for (const o of p.objects) {
    if (o.type !== 'text' || !o.text) continue;
    for (const q of paragraphs(o, design.styles)) {
      if (q.style.hyphens) wait.push(loadHyphenator(q.style.hyphens).catch(() => {}));
      for (const r of q.runs) wait.push(s.fonts.load(r.style).catch(() => {}));
    }
  }
  await Promise.all(wait);
}

/** The findings of the check for the open design. */
export async function findings(s, { print = true } = {}) {
  const d = s.doc; s.input.endText();
  await ready(s, d.design);
  return checkDesign(d.design, {
    print, setting: (o) => d.setting(o, s.fonts, () => {}), font: (st) => s.fonts.get(st), family: (f) => resolveFamily(f),
    image: (src) => d.images.get(src) || null,
  });
}

/**
 * Shows the findings. Returns 'go' (export anyway), {page, id} (show this object) or null. o.proceed: label of the
 * button that goes on (none: only the list).
 */
function findingsDialog(list, { proceed } = {}) {
  return new Promise((res) => {
    const close = (v) => { scrim.remove(); res(v); };
    const bad = list.filter((x) => x.level !== 'info'); const errors = list.filter((x) => x.level === 'error').length;
    const head = !bad.length ? 'Ready for print: nothing to fix was found.' : `${errors ? `${errors} problem${errors === 1 ? '' : 's'}` : ''}${errors && bad.length > errors ? ' and ' : ''}${bad.length > errors ? `${bad.length - errors} point${bad.length - errors === 1 ? '' : 's'} to check` : ''}. Click one to show it.`;
    const rows = list.map((x) => h('button', { class: `st-finding ${LEVELS[x.level][1]}`, type: 'button', disabled: !x.id && x.page === null, data: { level: x.level, id: x.id || '' }, onclick: () => close({ page: x.page, id: x.id }) },
      h('span', { class: 'lv' }, LEVELS[x.level][0]),
      h('span', { class: 't' }, x.page !== null ? h('b', {}, `Page ${x.page + 1}${x.name ? ` · ${x.name}` : ''}`) : null, x.text)));
    const buttons = [h('button', { class: `btn ${proceed ? '' : 'primary'}`, type: 'button', onclick: () => close(null) }, proceed ? 'Back to the design' : 'Close')];
    if (proceed) buttons.push(h('button', { class: 'btn primary', type: 'button', 'data-ok': '1', onclick: () => close('go') }, proceed));
    const scrim = h('div', { class: 'scrim' }, h('div', { class: 'dlg wide st-check', role: 'dialog', 'aria-label': 'Check for print' },
      h('h3', {}, 'Check for print'),
      h('div', { class: 'b' }, h('p', { class: `st-check-head ${bad.length ? (errors ? 'err' : 'warn') : 'ok'}` }, icon(bad.length ? 'info' : 'chk'), head), h('div', { class: 'st-findings' }, rows)),
      h('div', { class: 'f' }, buttons)));
    scrim.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(null); });
    document.body.append(scrim);
    setTimeout(() => scrim.querySelector('.btn.primary')?.focus(), 10);
  });
}

/** Goes to an object of a finding. */
function show(s, r) {
  if (!r || typeof r !== 'object') return;
  if (r.page !== null && r.page !== undefined) s.goto(r.page);
  if (r.id) s.select([r.id]);
  s.focus();
}

/** "Check for print": the findings, and the object of the one clicked. */
export async function runCheck(s) {
  const list = await busy('Checking the design', () => findings(s));
  show(s, await findingsDialog(list));
}

/** Asks how to export: {kind, pages: 'all' | 'current', dpi, bleed, marks} or null. */
function exportDialog({ count, current, bleed, unit, last }) {
  return new Promise((res) => {
    let kind = last?.kind || 'print';
    const seg = h('div', { class: 'st-kinds', role: 'radiogroup' });
    const note = h('p', { class: 'st-hint' });
    const sel = (k, options, value) => h('select', { data: { field: k } }, options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
    const pages = sel('pages', [['all', count > 1 ? `All ${count} pages` : 'The page'], ...(count > 1 ? [['current', `Page ${current + 1}`]] : [])], last?.pages || 'all');
    const dpi = sel('dpi', [[150, '150 dpi (screen, office printer)'], [300, '300 dpi (print)'], [600, '600 dpi'], [72, '72 dpi (small)']], last?.dpi || 300);
    const box = (k, label, on) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: on, data: { field: k } }), label);
    const withBleed = box('bleed', `Include the bleed (${showLength(bleed, unit)} on each side)`, !!last?.bleed);
    const marks = box('marks', 'Trim marks', last?.marks ?? true);
    const rowPages = h('label', {}, 'Pages', pages); const rowDpi = h('label', {}, 'Resolution', dpi);
    const sync = () => {
      for (const b of seg.children) { const on = b.dataset.kind === kind; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
      note.textContent = KINDS.find(([k]) => k === kind)[2];
      const pic = kind === 'png' || kind === 'jpeg';
      rowDpi.hidden = !pic; withBleed.hidden = !pic || !bleed; marks.hidden = kind !== 'print';
    };
    seg.append(...KINDS.map(([k, label]) => h('button', { class: 'st-kind', type: 'button', role: 'radio', data: { kind: k }, onclick: () => { kind = k; sync(); } }, h('b', {}, label))));
    const close = (v) => { scrim.remove(); res(v); };
    const submit = () => close({ kind, pages: pages.value, dpi: Number(dpi.value), bleed: withBleed.querySelector('input').checked && !!bleed, marks: marks.querySelector('input').checked });
    const scrim = h('div', { class: 'scrim' }, h('div', { class: 'dlg st-export', role: 'dialog', 'aria-label': 'Export' },
      h('h3', {}, 'Export'),
      h('div', { class: 'b' }, seg, note, h('div', { class: 'st-sizes' }, rowPages, rowDpi), withBleed, marks),
      h('div', { class: 'f' }, h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Cancel'), h('button', { class: 'btn primary', type: 'button', 'data-ok': '1', onclick: submit }, 'Export'))));
    scrim.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(null); if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') submit(); });
    document.body.append(scrim); sync();
    setTimeout(() => scrim.querySelector('.btn.primary')?.focus(), 10);
  });
}

/** The pages as pictures: [bytes] in the order of pages. */
export async function pictures(design, images, { pages, dpi, bleed, mime }, progress) {
  const bytes = await designToPdf(design, images, readFont, { data: false, bleed, pages });
  const t = new Doc({ name: 'design.pdf', bytes });
  await t.load();
  const out = [];
  try {
    for (let i = 0; i < t.numPages; i++) {
      const proxy = t.page(i); const vp = proxy.getViewport({ scale: dpi / 72 });
      const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const g = c.getContext('2d', { alpha: false }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      await proxy.render({ canvas: c, canvasContext: g, viewport: vp, intent: 'print' }).promise;
      out.push(withDpi(await canvasBytes(c, mime, mime === 'image/png' ? undefined : 0.92), mime === 'image/png' ? 'png' : 'jpeg', dpi));
      c.width = 0;
      progress?.((i + 1) / t.numPages, `Page ${i + 1} of ${t.numPages}`);
    }
  } finally { t.destroy(); }
  return out;
}

/** "Export": asks how, checks the design (a print PDF with problems asks first), then writes the file(s). */
export async function exportDesign(s) {
  const d = s.doc; s.input.endText();
  const r = await exportDialog({ count: d.design.pages.length, current: d.page, bleed: d.design.bleed, unit: s.unit, last: s.lastExport });
  if (!r) { s.focus(); return null; }
  s.lastExport = r;
  const list = await busy('Checking the design', () => findings(s, { print: r.kind === 'print' }));
  if (list.some((x) => x.level !== 'info')) {
    const go = await findingsDialog(list, { proceed: 'Export anyway' });
    if (go !== 'go') { show(s, go); return null; }
  }
  const base = d.name.replace(/\.pdf$/i, ''); const idx = r.pages === 'current' ? [d.page] : null;
  const dir = d.path ? d.path.replace(/[\\/][^\\/]*$/, '') : null; const inDir = (n) => (dir ? inFolder(dir, n) : n);
  if (r.kind === 'print' || r.kind === 'pdf') {
    const name = `${base}${r.kind === 'print' ? ' (print)' : ' (PDF)'}.pdf`;
    const p = await dp.saveDialog({ title: r.kind === 'print' ? 'Export PDF for print' : 'Export PDF', defaultPath: inDir(name), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (!p) { s.focus(); return null; }
    if (d.path && p.toLowerCase() === d.path.toLowerCase()) { toast('This is the file of the design itself. Please choose another name.', 'err'); return null; }
    const bytes = await busy('Exporting', () => (r.kind === 'print' ? printPdf(d.design, d.images, readFont, { title: base, marks: r.marks, pages: idx }) : designToPdf(d.design, d.images, readFont, { data: false, title: base, pages: idx })));
    await dp.writeFile(p, bytes);
    toast('Exported', 'ok'); dp.reveal(p); s.focus();
    return [p];
  }
  const ext = r.kind === 'png' ? 'png' : 'jpg'; const mime = `image/${r.kind}`;
  const pageList = idx || d.design.pages.map((_, i) => i);
  let paths;
  if (pageList.length === 1) {
    const p = await dp.saveDialog({ title: 'Export picture', defaultPath: inDir(`${base}.${ext}`), filters: [{ name: r.kind.toUpperCase(), extensions: [ext] }] });
    if (!p) { s.focus(); return null; }
    paths = [p];
  } else {
    const folder = await dp.folderDialog('Choose destination folder');
    if (!folder) { s.focus(); return null; }
    paths = pageList.map((i) => inFolder(folder, `${base}_P${String(i + 1).padStart(3, '0')}.${ext}`));
  }
  const files = await busy('Exporting pictures', (pr) => pictures(d.design, d.images, { pages: pageList, dpi: r.dpi, bleed: r.bleed, mime }, pr));
  for (let i = 0; i < files.length; i++) await dp.writeFile(paths[i], files[i]);
  toast(files.length > 1 ? `${files.length} pictures exported` : 'Exported', 'ok'); dp.reveal(paths[0]); s.focus();
  return paths;
}
