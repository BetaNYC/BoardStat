// Address search for the explore map (#206): NYC Department of City Planning's GeoSearch v2, which
// needs no key (https://github.com/NYCPlanning/labs-geosearch-docs). From SLAM's
// site/src/lib/addressSearch.js. No DOM, so v2/tests-js can test it under Node.

const GEOSEARCH = 'https://geosearch.planninglabs.nyc/v2';
const MIN_CHARS = 2;
const MAX_SUGGESTIONS = 5;
export const DEBOUNCE_MS = 250; // the docs ask pages not to send every keystroke

// Nothing typed is kept in the browser's cache, and GeoSearch does not learn which page you were on.
export const FETCH_OPTS = { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' };

export const autocompleteUrl = (text) => `${GEOSEARCH}/autocomplete?${new URLSearchParams({ text: text.trim() })}`;
/** Used when Enter is pressed with no suggestion picked. */
export const searchUrl = (text) => `${GEOSEARCH}/search?${new URLSearchParams({ text: text.trim(), size: '1' })}`;
export const shouldQuery = (text) => text.trim().length >= MIN_CHARS;

/** A GeoSearch answer as [{ label, lon, lat }], each label once. */
export function toSuggestions(geojson) {
  const out = new Map();
  for (const f of geojson?.features ?? []) {
    const c = f?.geometry?.coordinates;
    const label = String(f?.properties?.label ?? '').replace(/, USA$/, '');
    if (label && Array.isArray(c) && !out.has(label)) out.set(label, { label, lon: Number(c[0]), lat: Number(c[1]) });
  }
  return [...out.values()].slice(0, MAX_SUGGESTIONS);
}

/** The next highlighted option in a list you can type in (-1: none). https://www.w3.org/WAI/ARIA/apg/patterns/combobox/ */
export function nextActive(key, active, count) {
  if (!count) return -1;
  if (key === 'ArrowDown') return active >= count - 1 ? 0 : active + 1;
  if (key === 'ArrowUp') return active <= 0 ? count - 1 : active - 1;
  return active;
}

export const countMessage = (n) => (n ? `${n} suggestion${n === 1 ? '' : 's'}. Use up and down arrows to choose, Enter to open.` : 'No suggestions.');
