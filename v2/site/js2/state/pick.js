// What is picked, in the ways the rest of the page asks about it.
import * as DB from '../data311.js';
import { A, I0, label, LAST, ms, YEARS, yr } from './list.js';
import { box } from '../shapes.js';
import { day, mon } from '../ui/dom.js';
import { ui } from '../ui/page.js';
import { view } from './state.js';

export const off = new Set(); // the agency groups that are not ticked
export const shape = () => view.kind === 'draw',
  picked = () => (shape() ? !!view.drawn : view.id !== null),
  nm = () => (view.drawn ? view.drawn.name : view.id === null ? 'New York City' : label(view.kind, view.id));
export const cdsOf = (k, i) => A[k].ids[i].cds;
/** The first and last month this tab needs, as places in ms. */
export const monthsNow = () => (ui.tab() !== 'report' ? [view.m0, view.m1] : view.yearly ? [I0, LAST] : [view.reportMonth, view.reportMonth]);
const asked = () => view.deep && monthsNow()[0] >= view.deep[0] && monthsNow()[1] <= view.deep[1];
export const full = () => (shape() ? !!view.drawn : view.id !== null && (view.kind !== 'boro' || asked()) && cdsOf(view.kind, view.id).length > 0); // every request, not just totals
// A borough and the city have counts split by description, agency and status, once the data server makes them.
export const SPLIT = DB.canSplit(),
  wide = () => SPLIT && !full() && (view.id === null || view.kind === 'boro'),
  finer = () => view.descs.length > 0 || !!view.status || someAgencies(); // a filter the monthly counts do not have
export const boroOf = Object.fromEntries(Object.entries(A.cd.ids).map(([i, x]) => [i, x.boro])),
  yearsPicked = () => YEARS.map((y) => y.year).filter((y) => y >= yr(view.m0) && y <= yr(view.m1));
/** What the filters count here: requests, or the split counts. Null: only the problem filter works. */
export const X = () => view.rows ?? (wide() && view.split && DB.haveSplit(yearsPicked()) ? view.split : null);
// A borough's map shows its busiest addresses, from a small file of their own.
export const canDot = () => view.kind === 'boro' && view.id !== null && !full() && DB.canBusy(),
  dots = () => canDot() && view.busiest?.id === view.id && yearsPicked().every((y) => view.busiest.ys.includes(y)),
  /** What the map draws and its cards count: every request, or a borough's busiest addresses. */
  M = () => view.rows ?? (dots() ? view.busiest : null);
export const spec = () =>
  (view.spec ??= view.drawn
    ? { cds: view.drawn.cds, box: box(view.drawn.ring), inside: view.drawn.has }
    : { cds: cdsOf(view.kind, view.id).map(Number), where: DB.areaFilter(view.kind, view.id) }); // keeps what it has read, so it lasts as long as the pick

export const endOf = (m) => `${m}-${new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate()}`;
export const yearAgo = (i) => ms[i - 12] === `${yr(i) - 1}${ms[i].slice(4)}`; // false across a year the files do not have yet
export const someAgencies = () => off.size > 0 || view.others !== null;
export const exact = () => view.dayFrom !== null || view.dayTo !== null;
/** The counts a view needs (loadCounts in data311.js): of the area that is picked alone, or of every area of its kind, to shade. */
export const keysFor = (k, i) => [...new Set([i !== null ? `${k}:${i}` : k === 'city' || k === 'draw' ? 'cd' : k, 'city', 'boro'])];
// Not with a status: older requests have had longer to close. Not with a link's exact days: a month is the smallest step here.
export const canCompare = () => !(full() && exact()) && !(view.status && (full() || wide())) && view.m0 >= 12 && view.m1 <= LAST && yearAgo(view.m0) && yearAgo(view.m1),
  TWO = I0 >= 12 && yearAgo(I0),
  span = (x, y) => (x === y ? mon(ms[x]) : `${mon(ms[x])} to ${mon(ms[y])}`),
  when = () => (view.rows && exact() ? `${day(firstDay())} to ${day(lastDay())}` : span(view.m0, view.m1));
export const firstDay = () => (view.dayFrom === null ? `${ms[view.m0]}-01` : DB.dstr(view.dayFrom)),
  lastDay = () => (view.dayTo === null ? endOf(ms[view.m1]) : DB.dstr(view.dayTo));
export const usual = () => view.m0 === I0 && view.m1 === LAST && !exact();
