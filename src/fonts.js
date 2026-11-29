// Fonts like in Word: catalog of all installed fonts, Word's default font, fonts for display.
import { setFontCatalog, resolveFamily } from './pdf/ops.js';

const state = { families: [], byName: new Map(), byPs: new Map(), word: null, ready: null };
const cssLoaded = new Map();

/** Loads the catalog once (in the background at startup). */
export function loadFonts() {
  if (!state.ready) {
    state.ready = (async () => {
      try {
        const r = await window.dp.fonts();
        state.families = r.families || [];
        state.word = r.word || null;
      } catch { state.families = []; }
      state.byName = new Map(state.families.map((f) => [f.name.toLowerCase(), f]));
      state.byPs = psIndex(state.families);
      setFontCatalog(state.families);
      return state;
    })();
  }
  return state.ready;
}

export const allFamilies = () => state.families;
/** Fingerprints of all faces (letter widths, proportions, weight, slant) for recognizing fonts in images; loaded once. */
let shapes = null;
export function fontShapes() {
  if (!shapes) shapes = (async () => { await loadFonts(); try { return await window.dp.fontShapes(); } catch { shapes = null; return null; } })();
  return shapes;
}
export const familyInfo = (name) => state.byName.get(String(name || '').toLowerCase()) || null;
const usable = (name) => { const f = familyInfo(name); return f && f.embeddable ? f.name : null; };

/**
 * Default font like in Word: font and size from Word's Normal.dotm template. Without the template, Word's
 * built-in default applies (Aptos 11, Calibri 11 for older Office). If the font is missing on the PC: Calibri, then Arial.
 */
export function wordDefault() {
  const w = state.word || {};
  const family = usable(w.body) || usable('Aptos') || usable('Calibri') || resolveFamily('Arial') || 'Arial';
  const size = Number(w.size) > 0 && Number(w.size) <= 200 ? Number(w.size) : 11;
  return { family, size };
}
/** Theme fonts like in Word: headings and body. */
export function themeFonts() {
  const w = state.word || {};
  const body = usable(w.body) || wordDefault().family;
  const heading = usable(w.heading);
  return [heading && { name: heading, label: `${heading} (Headings)` }, body && { name: body, label: `${body} (Body)` }].filter(Boolean);
}

const STYLE_WORDS = /(bold|italic|oblique|regular|roman|book|light|medium|semibold|demibold|black|heavy|condensed|narrow|mt|ps|psmt|std|pro)$/;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/**
 * Most similar font for a font that is not installed, by its name: the first of the candidates that is installed
 * (the fonts DocPilot brings are always there). Widely used commercial fonts get the free font closest to them.
 */
const FAMILY_RULES = [
  [/arial|helvet|liberation ?sans|nimbus ?sans|arimo/i, ['Arial', 'Roboto']],
  [/times|liberation ?serif|nimbus ?rom|tinos/i, ['Times New Roman', 'Merriweather']],
  [/courier|liberation ?mono|nimbus ?mono|cousine/i, ['Courier New']],
  [/calibri|carlito/i, ['Calibri', 'Open Sans']],
  [/cambria|caladea/i, ['Cambria', 'Merriweather']],
  [/verdana/i, ['Verdana', 'Open Sans']], [/tahoma/i, ['Tahoma', 'Open Sans']], [/georgia/i, ['Georgia', 'Merriweather']],
  [/segoe ?script|brush|pacifico|lobster|great ?vibes|dancing/i, ['Dancing Script']],
  [/segoe/i, ['Segoe UI', 'Open Sans']],
  [/aptos/i, ['Aptos', 'Roboto']],
  [/gotham|proxima|montserrat|metropolis/i, ['Montserrat']],
  [/futura|avenir|century ?gothic|poppins|gilroy|sofia ?pro|circular|product ?sans/i, ['Poppins']],
  [/didot|bodoni|playfair|walbaum/i, ['Playfair Display']],
  [/frutiger|myriad|open ?sans|source ?sans|noto ?sans|droid ?sans/i, ['Open Sans']],
  [/\bdin\b|dinpro|dinnext|bahnschrift|roboto|sf ?pro|sanfrancisco|\binter\b/i, ['Roboto']],
  [/brandon|raleway|josefin|museo ?sans/i, ['Raleway']],
  [/bebas/i, ['Bebas Neue']],
  [/oswald|league ?gothic|alternate ?gothic|knockout|gothic.?cond/i, ['Oswald']],
  [/nunito|vag ?rounded|arial ?rounded|quicksand|varela/i, ['Nunito']],
  [/merriweather|charter|droid ?serif|noto ?serif|pt ?serif/i, ['Merriweather']],
  [/lato|corbel|lucida ?sans|candara/i, ['Lato']],
  [/garamond|minion|caslon|sabon|palatino|antiqua|baskerville|bembo|janson/i, ['Times New Roman', 'Merriweather']],
];
/** PostScript names of the installed faces (the names PDFs give their fonts) -> family, bold, italic. */
function psIndex(families) {
  const m = new Map();
  for (const f of families) {
    if (!f.embeddable || !Array.isArray(f.ps)) continue;
    f.ps.forEach((ps, k) => { const key = norm(ps); if (key && !m.has(key)) m.set(key, { family: f.name, bold: !!(k & 1), italic: !!(k & 2) }); });
  }
  return m;
}
/**
 * The installed face that a font name from the PDF names exactly ("ABCDEF+Calibri-Light", "Calibri,Bold",
 * "Montserrat-Medium-4711" as DocPilot embeds it): { family, bold, italic }, or null. Only this finds the weights that
 * are families of their own, such as Calibri Light, Segoe UI Semibold, Arial Black or Montserrat Medium.
 */
export function fontFace(baseFont) {
  if (!state.byPs.size) return null;
  const [name, extra = ''] = String(baseFont || '').replace(/^[A-Z]{6}\+/, '').split(',');
  const face = state.byPs.get(norm(name)) || state.byPs.get(norm(name.replace(/-\d{1,4}$/, '')));
  if (!face) return null;
  return { family: face.family, bold: face.bold || /bold|black|heavy/i.test(extra), italic: face.italic || /italic|oblique/i.test(extra) };
}
/** Bold and italic of PDF text: from the installed face when there is one, else from the font's name. */
export function fontStyle(baseFont) {
  const face = fontFace(baseFont);
  if (face) return { bold: face.bold, italic: face.italic };
  const s = String(baseFont || '');
  return { bold: /bold|black|heavy/i.test(s), italic: /italic|oblique/i.test(s) };
}
/** The installed font that a font name from the PDF stands for (same name, or the name starts with it), or null. */
function installedFamily(baseFont) {
  const face = fontFace(baseFont);
  if (face) return face.family;
  const base = String(baseFont || '').replace(/^[A-Z]{6}\+/, '').split(/[-,]/)[0];
  let n = norm(base);
  if (!n || !state.families.length) return null;
  for (let i = 0; i < 4 && n; i++) {
    const exact = state.families.find((f) => f.embeddable && norm(f.name) === n);
    if (exact) return exact.name;
    const next = n.replace(STYLE_WORDS, '');
    if (next === n) break;
    n = next;
  }
  // Longest installed name that the PDF name starts with (e.g. "arialnarrow..." before "arial").
  let best = null;
  for (const f of state.families) {
    const k = norm(f.name);
    if (f.embeddable && k.length >= 4 && norm(base).startsWith(k) && (!best || k.length > norm(best.name).length)) best = f;
  }
  return best ? best.name : null;
}
/**
 * Maps the font name from the PDF (e.g. "ABCDEF+Aptos-Bold", "TimesNewRomanPSMT", "Calibri,Bold")
 * to an installed font. Otherwise the most similar installed font.
 */
export function mapFamily(baseFont) {
  const found = installedFamily(baseFont);
  if (found) return found;
  const names = (FAMILY_RULES.find(([r]) => r.test(baseFont || '')) || [0, ['Arial']])[1];
  for (const n of names) { const f = resolveFamily(n); if (f) return f; }
  return resolveFamily('Arial') || 'Arial';
}
/**
 * The font of PDF text when it is not installed here: its readable name ("Gotham Book" from "ABCDEF+Gotham-Book"),
 * or null if it is installed. The standard PDF fonts Helvetica, Times and Courier do not count: Arial, Times New Roman
 * and Courier New have the same letter widths.
 */
export function missingFont(baseFont) {
  const raw = String(baseFont || '').replace(/^[A-Z]{6}\+/, '');
  if (!raw || !state.families.length || installedFamily(raw)) return null;
  if (/^(helvetica|times|courier|symbol|zapfdingbats)\b/i.test(raw.replace(/[-,].*$/, ''))) return null;
  const [fam, style = ''] = raw.split(/[-,]/);
  const spaced = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/(PS)?MT$/, '').trim();
  const st = spaced(style).replace(/^(Regular|Roman|Normal)$/i, '');
  return `${spaced(fam)}${st ? ` ${st}` : ''}`;
}

/**
 * CSS name of a font for the input field and preview. The faces are loaded directly from the files
 * that also go into the PDF; so the input field looks like the result, even for Office cloud fonts.
 */
export function cssFamily(name) {
  const f = familyInfo(name);
  if (!f) return `"${String(name).replace(/"/g, '')}", sans-serif`;
  const alias = `bmf-${state.families.indexOf(f)}`;
  if (!cssLoaded.has(alias)) {
    const faces = [];
    f.faces.forEach((id, k) => {
      if (id === null || id === undefined) return;
      const face = new FontFace(alias, `url(/__font/${id})`, { weight: k & 1 ? '700' : '400', style: k & 2 ? 'italic' : 'normal' });
      document.fonts.add(face);
      faces.push(face.load().catch(() => null));
    });
    cssLoaded.set(alias, Promise.all(faces));
  }
  return `"${alias}", "${f.name.replace(/"/g, '')}", sans-serif`;
}
/** Waits until the faces of a font are loaded. */
export async function cssFamilyReady(name) {
  cssFamily(name);
  const f = familyInfo(name);
  if (f) await cssLoaded.get(`bmf-${state.families.indexOf(f)}`);
}

/** Regular face only, for the preview in the picker list. */
const previewLoaded = new Map();
export function previewFamily(f) {
  if (f.symbol || f.preview === null || f.preview === undefined || f.size > 6e6) return null;
  const alias = `bmp-${f.preview}`;
  if (!previewLoaded.has(alias)) {
    const face = new FontFace(alias, `url(/__font/${f.preview})`);
    document.fonts.add(face);
    previewLoaded.set(alias, face.load().catch(() => null));
  }
  return alias;
}

// Recently used fonts (shown at the top of the list like in Word).
const RECENT_KEY = 'dp-recent-fonts';
export function recentFonts() {
  try { return (JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') || []).filter((n) => usable(n)).slice(0, 6); } catch { return []; }
}
export function rememberFont(name) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([name, ...recentFonts().filter((n) => n !== name)].slice(0, 6))); } catch { /* convenience only */ }
}
