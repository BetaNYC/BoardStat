// The page's address, as words. No page state in here.

// What says where someone is looking goes after the #. A browser never sends that part to a web server,
// so a tapped address, a drawn shape or a spot on the map is not in our server's logs either.
const AFTER_HASH = ['v', 'pitch', 'bearing', 'card', 'only', 'shape'];
const readable = (p) => p.toString().replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%2F/g, '/').replace(/%3B/g, ';');

/** The page's address with these words changed; null takes a word out. */
export function linkWith(ch, href = location.href) {
  const u = new URL(href), after = new URLSearchParams(u.hash.slice(1));
  for (const [k, v] of Object.entries(ch)) {
    const p = AFTER_HASH.includes(k) ? after : u.searchParams;
    if (v == null) p.delete(k);
    else p.set(k, v);
  }
  for (const k of [...after.keys()]) if (!AFTER_HASH.includes(k)) after.delete(k); // '#panel', from the skip link
  const q = readable(u.searchParams), h = readable(after);
  return u.origin + u.pathname + (q && `?${q}`) + (h && `#${h}`);
}
/** Read the address's words, or change them, so the page can be reloaded or sent to someone.
 *  This never adds a step to the browser's history: step() in ui/steps.js does. */
export function url(ch) {
  if (!ch) return new URLSearchParams([...new URLSearchParams(location.search), ...new URLSearchParams(location.hash.slice(1))]);
  const h = linkWith(ch);
  if (h !== location.href) history.replaceState(history.state, '', h);
}
/** A month from the address ('2025-03' or a full day) as its place in months, held to the months there are. Anything else gives d. */
export function monthAt(months, v, d, end = false) {
  if (!/^\d{4}-(0[1-9]|1[0-2])\b/.test(v ?? '')) return d;
  const w = v.slice(0, 7),
    j = months.findLastIndex((x) => x <= w);
  return end && j < 0 ? d : Math.max(0, j);
}
/** Where a link says to look: pitch and bearing, and its v (zoom and middle), near New York only, as live SLAM. */
export function linkView(q, up) {
  const deg = (k, d, lo, hi) => {
    const n = parseFloat(q.get(k));
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
  };
  const out = { pitch: up ? deg('pitch', TILT[0], 10, 60) : 0, bearing: deg('bearing', up ? TILT[1] : 0, -180, 180) };
  const v = (q.get('v') ?? '').split('/').map(Number);
  if (v.length === 3 && v[0] >= 8 && v[0] <= 22 && nearNY(v[2], v[1])) {
    out.zoom = v[0];
    out.center = [v[2], v[1]];
  }
  return out;
}
export const TILT = [55, -20]; // how far the 3D button tilts and turns the map
export const nearNY = (lon, lat) => Math.abs(lat - 40.7) < 1 && Math.abs(lon + 74) < 1;
