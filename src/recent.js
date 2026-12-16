// Which recent files are designs of DocPilot Studio: the home page marks them with a pen.
const KEY = 'dp-designs';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
export const isDesign = (path) => read().includes(path.toLowerCase());
export function noteDesign(path) {
  const p = path.toLowerCase();
  try { localStorage.setItem(KEY, JSON.stringify([p, ...read().filter((x) => x !== p)].slice(0, 100))); } catch { /* convenience only */ }
}
