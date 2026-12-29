// The filters and the place in the page's address: read when it opens, written when something changes.
import * as DB from '../data311.js';
import { I0, LAST, ms, THROUGH, YEARS } from './list.js';
import { GCOL, GROUP_AGENCIES, groupOf, OTHER } from '../piles.js';
import { TW } from '../layers/columns.js';
import { boroughBySlug } from '../place.js';
import { day, mon } from '../ui/dom.js';
import { endOf, firstDay, lastDay, off, shape, someAgencies, usual, X } from './pick.js';
import { isIsoDate, NOT_CLOSED } from '../filterstate.js';
import { linkWith, monthAt, url } from './url.js';
import { map } from '../layers/map.js';
import { spot } from '../layers/tools.js';
import { none } from './count.js';
import { notice, ui } from '../ui/page.js';
import { view } from './state.js';

/** The ticked agencies as a link has them: codes joined with |, "Other" for all the rest. Null: every agency. */
export const agencyWord = () => {
  if (!someAgencies()) return null;
  const rest = off.has(OTHER) ? [] : view.others ? [...view.others] : ['Other'];
  return [...GROUP_AGENCIES.filter((_, i) => !off.has(i)), ...rest].join('|') || 'none';
};
/** The filters that are on, in words. */
export const filterWords = (skip = []) =>
  [
    ...(skip.includes('problem') ? [] : view.probs),
    ...(X()
      ? [
          view.descs.length && `${view.descEx ? 'without' : 'only'} ${view.descs.join(', ')}`,
          !skip.includes('status') && view.status && (view.status === NOT_CLOSED ? 'not yet closed' : `status ${view.status}`),
          someAgencies() && (none() ? 'no agency' : view.others ? `agencies: ${agencyWord().replaceAll('|', ', ')}` : `${GCOL.length - off.size} of ${GCOL.length} agency groups`),
        ]
      : []),
  ].filter(Boolean);
/** Someone is looking up an address, drawing a shape or using Near me. From now on the address bar, and with it the browser's
 *  history, names no address and no spot on the map, whatever they tap: the page cannot always tell a tapped address from the
 *  one they looked up. Call it before anything loads. It lasts until this browser tab closes; only "yes" is kept, never what it was. */
export function hush() {
  view.quiet = true;
  try {
    sessionStorage.setItem('boardstat-quiet', '1');
  } catch {
    /* no storage: it lasts until the page is loaded again */
  }
  bar();
}
/** What the page says about it, next to an address. */
export const quietly = () =>
  view.quiet ? 'You looked up a place, drew a shape or used Near me, so the web address of this page does not name this address.' : '';
/** The address bar carries the area, every filter, where the map is and the open card, so it can be copied and
 *  sent. Filters use the words of BoardStat's other pages. What is at its usual setting is left out.
 *  A drawn shape (#178) stays out until "Copy a link" is pressed, and so does all that hush() is about. */
export function bar() {
  if (!view.ready) return;
  const up = view.tall === '3d',
    area = !shape() && view.kind !== 'city',
    at = map.isMoving() ? {} : spot(map, up); // never a point on the way: moveend writes where it stops
  url({
    tab: ui.tab() === 'map' ? null : ui.tab(),
    shape: null,
    geo: area ? view.kind : null,
    id: !area ? null : view.kind === 'boro' && view.id ? boroughBySlug(view.id).slug : view.id,
    start: usual() ? null : firstDay(),
    end: usual() ? null : lastDay(),
    type: view.probs.join('|') || null,
    desc: view.descs.join('|') || null,
    descx: view.descs.length && view.descEx ? '1' : null,
    status: view.status || null,
    agency: agencyWord(),
    '3d': up ? '1' : null,
    disks: up && !TW.whole ? '1' : null,
    ...at,
    card: view.card,
    only: ui.tab() === 'requests' ? view.only : null,
    ...(view.quiet && { v: null, card: null, only: null }),
  });
}
export const copyLink = (ch) => navigator.clipboard.writeText(linkWith({ v: spot(map, view.tall === '3d').v, card: view.card, ...ch }));
/** Read the filters from a link. Anything this map does not know keeps its usual setting. */
export function fromLink(q) {
  // This page writes both dates or neither. A link with one of them is from another BoardStat page, where the
  // other one means "from a year ago" or "to today".
  const s = q.get('start'),
    e = q.get('end'),
    y = monthAt(ms, e, s ? ms.length - 1 : LAST, true),
    x = monthAt(ms, s, e ? Math.max(0, Math.min(ms.length - 13, y - 11)) : I0); // an early end: the 12 months up to it
  if (x <= y && !(isIsoDate(s) && isIsoDate(e) && s > e)) takeDays(s, e, x, y);
  if (isIsoDate(s) && s < YEARS[0].first_day) {
    notice(`This link asks for 311 from ${day(s)}. This map starts in ${mon(ms[0])}.`);
  }
  const several = (k) => (q.get(k) ?? '').split('|').filter(Boolean);
  view.probs = [...new Set(several('type').map(DB.problemName))];
  view.descs = several('desc');
  view.descEx = q.get('descx') === '1';
  view.status = q.get('status') ?? '';
  const codes = several('agency');
  if (!codes.length) return;
  const rest = codes.filter((c) => groupOf(c) === OTHER && c !== 'none');
  GROUP_AGENCIES.forEach((c, i) => codes.includes(c) || off.add(i));
  if (!rest.length) off.add(OTHER);
  else if (!rest.includes('Other')) view.others = new Set(rest);
}
/** Take a first and last day, or null for an end that is left open. x and y: the months to use then. */
export function takeDays(s, e, x, y) {
  view.m0 = x;
  view.m1 = y;
  view.dayFrom = view.dayTo = null;
  if (isIsoDate(s) && s > `${ms[view.m0]}-01`) view.dayFrom = DB.dayNumber(s);
  if (isIsoDate(e) && e < endOf(ms[view.m1]) && e < THROUGH) view.dayTo = DB.dayNumber(e);
}
