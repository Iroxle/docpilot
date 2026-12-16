// Hyphenation with the patterns of the TeX community (see the files in hyphen/): where a word may be divided.
// The method is Frank Liang's: patterns that occur in the word carry numbers, odd ones allow a division.

/** Languages to choose from in a paragraph. */
export const LANGUAGES = [['', 'Off'], ['de', 'German'], ['en-gb', 'English (UK)'], ['en-us', 'English (US)']];
const FILES = { de: () => import('./hyphen/de.txt'), 'en-gb': () => import('./hyphen/en-gb.txt'), 'en-us': () => import('./hyphen/en-us.txt') };
/** At least this many letters stay on each side. */
const LEFT = 2; const RIGHT = 3; const SHORTEST = 5;

const ready = new Map(); const loading = new Map();
/** The hyphenator of a language if it is loaded: word -> positions where it may be divided. */
export const hyphenator = (lang) => ready.get(lang) || null;
export function loadHyphenator(lang) {
  if (!FILES[lang]) return Promise.resolve(null);
  if (!loading.has(lang)) loading.set(lang, FILES[lang]().then((m) => { const f = make(m.default); ready.set(lang, f); return f; }).catch((e) => { loading.delete(lang); throw e; }));
  return loading.get(lang);
}

export function make(source) {
  const [patterns, exceptions = ''] = source.replace(/^%.*$/gm, '').split('=');
  const map = new Map(); let longest = 0; const known = new Map(); const cache = new Map();
  for (const p of patterns.split(/\s+/)) {
    if (!p) continue;
    const letters = p.replace(/\d/g, ''); const v = new Uint8Array(letters.length + 1); let i = 0;
    for (const c of p) { if (c >= '0' && c <= '9') v[i] = +c; else i++; }
    map.set(letters, v); longest = Math.max(longest, letters.length);
  }
  for (const w of exceptions.split(/\s+/)) if (w) { const at = []; let i = 0; for (const c of w) { if (c === '-') at.push(i); else i++; } known.set(w.replace(/-/g, ''), at); }
  return (word) => {
    if (word.length < SHORTEST) return [];
    let out = cache.get(word);
    if (out) return out;
    const w = word.toLowerCase();
    if (w.length !== word.length) out = []; // letters that change their number in lower case
    else if (known.has(w)) out = known.get(w);
    else {
      const t = `.${w}.`; const v = new Uint8Array(t.length + 1);
      for (let i = 0; i < t.length; i++) for (let n = 1; n <= longest && i + n <= t.length; n++) { const p = map.get(t.slice(i, i + n)); if (p) for (let k = 0; k < p.length; k++) if (p[k] > v[i + k]) v[i + k] = p[k]; }
      out = [];
      for (let i = LEFT; i <= w.length - RIGHT; i++) if (v[i + 1] & 1) out.push(i);
    }
    if (cache.size > 20000) cache.clear();
    cache.set(word, out);
    return out;
  };
}
