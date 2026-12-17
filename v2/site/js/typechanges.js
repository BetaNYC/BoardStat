// Name-change markers (#108, #111; plan step 1): which 311 Problem names were first or
// last used inside the chart's months, for the Problems the page is filtered to. The
// marker is a note on the chart only: no names are joined and no count changes. The
// list is typechanges-data.js, made by v2/pipeline/type_changes.py. No DOM, so
// v2/tests-js can test it under Node.
import { TYPE_CHANGES } from './typechanges-data.js';

/** Where every marker links: the Help page's section on name changes. */
export const NAME_CHANGES_HELP = 'help.html#name-changes';

/**
 * The key BoardStat groups Problem spellings by (type_key in boardstat_build.py):
 * spaces trimmed and squeezed, lower case. The page shows a group's display name, so a
 * marker matches its series by this key, never by the exact spelling.
 */
export const nameKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 'YYYY-MM' as "July 2026". */
export function longMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/**
 * The changes to mark for filters `s` (the page's applied filters: types, agencies, descs,
 * descEx) between months `fromYm` and `toYm` (YYYY-MM, inclusive).
 *
 * - Only when the page is filtered to one or more Problems: with every Problem in one
 *   line, one Problem's rename is not a break in it.
 * - A Problem-level change marks its Problem. A Problem Detail change marks only when the
 *   page is filtered to that description (not "exclude these"): a description renamed
 *   inside a Problem does not break the Problem's line.
 * - With an agency filter, only those agencies' changes.
 *
 * Sorted by month, then the Problem-level change first, then the most requests.
 */
export function changesFor(s, fromYm, toYm, list = TYPE_CHANGES) {
  const types = new Set((s.types || []).map(nameKey));
  if (!types.size) return [];
  const agencies = new Set(s.agencies || []);
  const descs = new Set(s.descEx ? [] : (s.descs || []).map(nameKey));
  return list
    .filter((c) => c.month >= fromYm && c.month <= toYm
      && types.has(nameKey(c.type))
      && (!agencies.size || agencies.has(c.agency))
      && (c.level === 'type' || (c.desc && descs.has(nameKey(c.desc)))))
    .sort((a, b) => a.month.localeCompare(b.month) || (a.level === 'type' ? 0 : 1) - (b.level === 'type' ? 0 : 1) || b.n - a.n);
}

/** One plain sentence for a change: "Water System (DEP) was last used in July 2026." */
export function changeText(c) {
  const when = `${c.event === 'stopped' ? 'last' : 'first'} used in ${longMonth(c.month)}`;
  return c.level === 'type'
    ? `${c.type} (${c.agency}) was ${when}.`
    : `The description “${c.desc}” under ${c.type} (${c.agency}) was ${when}.`;
}

/** The months to draw a marker at, oldest first, each with its changes. */
export function markerMonths(changes) {
  const at = new Map();
  for (const c of changes) {
    if (!at.has(c.month)) at.set(c.month, []);
    at.get(c.month).push(c);
  }
  return [...at].map(([month, list]) => ({ month, changes: list }));
}
