// The page's address, as words. No page state in here, but one yes or no: may the address say where someone is looking.

// What says where someone is looking goes after the #. A browser never sends that part to a web server,
// so a tapped address, a drawn shape or a spot on the map is not in our server's logs either.
const AFTER_HASH = ['v', 'pitch', 'bearing', 'card', 'only', 'shape'];
const readable = (p) => p.toString().replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%2F/g, '/').replace(/%3B/g, ';');

/** The page's address with these words changed; null takes a word out. */
export function linkWith(ch, href = location.href) {
  const u = new URL(href), after = new URLSearchParams(u.hash.slice(1));
  for (const [k, v] of Object.entries(ch)) {
    const p = AFTER_HASH.includes(k) ? after : u.searchParams;
    if (p === after) u.searchParams.delete(k); // in case a link has it before the #
    if (v == null) p.delete(k);
    else p.set(k, v);
  }
  for (const k of [...after.keys()]) if (!AFTER_HASH.includes(k)) after.delete(k); // '#panel', from the skip link
  const q = readable(u.searchParams), h = readable(after);
  return u.origin + u.pathname + (q && `?${q}`) + (h && `#${h}`);
}
// ---- After someone looks up an address, draws a shape or uses Near me, the address bar, and with it the browser's history,
// names no address and no spot on the map, whatever they tap: the page cannot always tell a tapped address from the one they
// looked up. It lasts until this browser tab closes. Only "yes" is kept, never what it was.
let quiet = false;
/** From the next write on. For a link that is still opening: it stays whole until then, so a reload can open it again. */
function mute() {
  quiet = true;
  try {
    document.documentElement.dataset.quiet = ''; // the page says so, next to an address (.quietly)
    sessionStorage.setItem('boardstat-quiet', '1');
  } catch {
    /* no storage: it lasts until the page is loaded again */
  }
}
/** Someone starts one of those. Call it at once, before anything loads or waits. */
export function hush() {
  if (quiet) return;
  mute();
  url({});
}
/** A link is opening: it can have an address or a shape someone copied, or this visit can be quiet already. */
export function hushFor(q) {
  let was = false;
  try {
    was = sessionStorage.getItem('boardstat-quiet') === '1';
  } catch {
    /* no storage */
  }
  if (was || q.has('shape') || q.get('card')?.startsWith('at:')) mute();
}
/** The address as this page may keep it. All it writes in the bar, the history or storage comes from here. Only "Copy a link" does not. */
export const barLink = (ch) => linkWith({ ...ch, ...(quiet && { v: null, card: null, only: null, shape: null }) });
/** Read the address's words, or change them, so the page can be reloaded or sent to someone.
 *  This never adds a step to the browser's history: step() in ui/steps.js does. */
export function url(ch) {
  if (!ch) return new URLSearchParams([...new URLSearchParams(location.search), ...new URLSearchParams(location.hash.slice(1))]);
  const h = barLink(ch);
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
