'use strict';
// Note about new versions: asks GitHub, where the downloads are, for the number of the newest release. Nothing is
// downloaded or installed; the renderer shows a small note in the title bar that opens the release page.
const fs = require('fs');
const path = require('path');

const REPO = 'Iroxle/docpilot';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const PAGE = `https://github.com/${REPO}/releases/`;
const DAY = 20 * 3600e3; // checked at most about once a day (a little less, so a daily start time does not skip a day)

/** "v1.3.2" or "1.3.2" -> [1, 3, 2]; null for anything else (also pre-releases such as 1.4.0-beta). */
function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  return m ? m.slice(1).map(Number) : null;
}
/** True if version a is newer than version b. */
function isNewer(a, b) {
  const x = parseVersion(a); const y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
/** The answer of the releases API -> { version, url } (url only ever a release page of DocPilot's repository). */
function releaseInfo(json) {
  if (!json || json.draft || json.prerelease) return null;
  const v = parseVersion(json.tag_name);
  if (!v) return null;
  const url = typeof json.html_url === 'string' && json.html_url.startsWith(PAGE) ? json.html_url : `${PAGE}latest`;
  return { version: v.join('.'), url };
}

/** Fetches the newest release. DP_UPDATE_FEED: a JSON file with the same content instead of the internet (tests). */
async function fetchLatest() {
  if (process.env.DP_UPDATE_FEED) return releaseInfo(JSON.parse(await fs.promises.readFile(process.env.DP_UPDATE_FEED, 'utf8')));
  const { net } = require('electron');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    // Electron's network stack: the proxy settings of the system apply. Only the app's name is sent along.
    const res = await net.fetch(API, { signal: ctl.signal, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'DocPilot' } });
    if (!res.ok) throw new Error(`GitHub answered with status ${res.status}`);
    return releaseInfo(await res.json());
  } finally { clearTimeout(timer); }
}

/**
 * { current, version, url, newer, checked } or { current, error }. Without force, an answer from the last 20 hours
 * is used again instead of asking (cache file in userData).
 */
async function check(cacheFile, current, force = false) {
  let cache = null;
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* none yet */ }
  if (!force && cache && cache.version && Date.now() - cache.checked < DAY && Date.now() >= cache.checked) {
    return { current, version: cache.version, url: cache.url, newer: isNewer(cache.version, current), checked: cache.checked };
  }
  try {
    const info = await fetchLatest();
    if (!info) return { current, error: 'No release found.' };
    const out = { ...info, checked: Date.now() };
    try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(out)); } catch { /* not critical */ }
    return { current, ...out, newer: isNewer(info.version, current) };
  } catch (e) {
    return { current, error: e.name === 'AbortError' ? 'GitHub did not answer in time.' : e.message };
  }
}

/** Only release pages of DocPilot's own repository are opened. */
const isReleasePage = (url) => typeof url === 'string' && url.startsWith(PAGE) && !/[\s"'<>]/.test(url);

module.exports = { parseVersion, isNewer, releaseInfo, check, isReleasePage, PAGE };
