// Loading. Only the months, columns and kinds of area the choices need: most phones are on a slow connection.
import * as DB from './data311.js';
import { $, fmt, mon } from './ui/dom.js';
import { PG } from './tabs/page.js';
import { agencyWord } from './state/link.js';
import { announce, blank, failed, firstTotal, plainCounts, progress, waiting } from './ui/total.js';
import { canCompare, finer, full, keysFor, monthsNow, shape, spec, TWO, when, wide, yearsPicked } from './state/pick.js';
import { map } from './layers/map.js';
import { firstCounts } from './data/first.js';
import { kindBox, showDays } from './ui/filters.js';
import { loadTypeChanges, typeChanges } from './state/names.js';
import { GEO, LAST, ms, YEARS, yr } from './state/list.js';
import { setArea } from './ui/area.js';
import { render } from './render.js';
import { splitCounts, sumOf } from './state/count.js';
import { notice, ui } from './ui/page.js';
import { view } from './state/state.js';

/** Months x to y with everything, and from lo to count (the year before). closed: with closing dates. */
export function need() {
  const t = ui.tab(),
    r = t === 'report',
    [x, y] = monthsNow(),
    lo = (r ? view.yearly && TWO : canCompare()) ? x - 12 : x;
  return { x, y, lo, closed: r || t === 'response', ys: YEARS.map((z) => z.year).filter((z) => z >= yr(lo) && z <= yr(y)) };
}
export const covers = (d, w, lo = w.lo) => d.x <= w.x && d.y >= w.y && d.lo <= lo && (d.d || !w.closed);
export const compared = () => canCompare() && (!view.rows || view.rows.lo <= view.m0 - 12); // the year before can come a little after the map
/** The map's code is still on its way (seconds, on a slow phone). Show what was picked. setArea is waiting for the map, and reads it all then. */
export function early() {
  ++view.turn;
  ui.dates(view.m0, view.m1);
  ui.value('dates', when());
  $('#total').textContent = $('#now').textContent = 'Loading…';
}
export async function refresh() {
  if (!map) return early();
  const n = ++view.turn,
    w = need(),
    keys = keysFor(view.kind, view.id),
    fine = wide() && finer(),
    wait = !DB.haveCounts(w.ys, keys) || (full() && !view.sets.some((d) => covers(d, w))) || (fine && !DB.haveSplit(w.ys)),
    key = JSON.stringify([view.kind, view.id, view.probs, view.m0, view.m1, view.dayFrom, view.dayTo, w.ys, fine && [view.descs, view.descEx, view.status, agencyWord()]]);
  if (!full()) view.rows = null; // a borough can go back to totals, when the dates grow
  ui.dates(view.m0, view.m1);
  showDays();
  ui.value('dates', when());
  if (!wait && key === view.loadedFor && view.counts.city) {
    if (full()) view.rows = view.sets.find((d) => covers(d, w));
    return render(); // nothing new to read, like a change of tab
  }
  if (wait) {
    $('#total').textContent = $('#now').textContent = 'Loading…';
    announce('Loading…', 1500);
    blank(!(full() && view.sets.some((d) => covers(d, w, w.x)))); // the circles may stay when only the year before is missing
  }
  if (ui.tab() !== 'map') PG.innerHTML = '<h2>Loading…</h2><p class="loading"></p>';
  let before = null;
  try {
    if (wait) await DB.checkFiles();
    if (n !== view.turn) return;
    if (wait && plainCounts()) {
      await firstCounts(view.kind, view.id, w.ys);
      if (n !== view.turn) return;
      firstTotal(view.kind, view.id);
    }
    await Promise.all([DB.loadCounts(w.ys, keys), view.probs.length && !typeChanges ? loadTypeChanges() : null]);
    if (n !== view.turn) return;
    view.names = DB.problemMonths();
    view.loadedFor = '';
    view.counts = {
      shade: DB.monthsBy(keys[0].split(':')[0], view.probs, ms),
      city: DB.monthsBy('city', view.probs, ms),
      boro: DB.monthsBy('boro', [], ms),
      all: DB.monthsBy('city', [], ms),
    };
    const mine = !shape() && view.kind !== 'city' && view.id !== null;
    view.top = DB.problemsBy(mine ? view.kind : 'city', mine ? view.id : null, [ms[view.m0], ms[view.m1]], canCompare() ? [ms[view.m0 - 12], ms[view.m1 - 12]] : null);
    if (fine) {
      if (wait) waiting();
      view.split = await DB.loadSplit(w.ys, ms, progress(n));
      if (n !== view.turn) return;
      const [counts, top] = splitCounts();
      view.counts = counts;
      view.top = top;
    }
    if (full()) {
      let d = view.sets.find((d) => covers(d, w)) ?? view.sets.find((d) => covers(d, w, w.x));
      if (!d) {
        waiting();
        if (view.first && view.first.k === view.kind && view.first.i === view.id && view.first.x <= w.x && view.first.y >= w.y && (view.first.closed || !w.closed)) {
          const p = view.first.promise;
          view.first = null;
          view.hears = progress(n);
          d = await p;
        } else {
          view.first = null;
          d = await DB.loadRequests(spec(), w.x, w.y, ms, { closed: w.closed, note: progress(n) });
        }
        if (n !== view.turn) return;
        view.sets = [...view.sets.slice(-2), d];
      }
      if (d.lo > w.lo) {
        before = yearBefore(n, d, w.lo);
        if (['map', 'response'].includes(ui.tab()) || (ui.tab() === 'changes' && plainCounts())) before.catch((e) => failed(n, e)); // these do not wait for it
        else await before;
        if (n !== view.turn) return;
      }
      view.rows = view.sets.find((d) => covers(d, w)) ?? d;
    }
    gaps(w);
    kindBox();
    view.loadedFor = key;
  } catch (e) {
    return failed(n, e);
  }
  render();
  // Last, the counts of every other area of this kind, for the shades when someone goes back to all of them.
  if (view.id !== null) Promise.resolve(before).then(() => n === view.turn && DB.loadCounts(w.ys, [view.kind])).catch(() => {});
}
/** A month with nothing in the whole city, or an area with fewer requests than its monthly counts say: files are missing.
 *  Say it. The two agree to the last request in the files we checked (2026-12-25: every area of every kind). */
function gaps(w) {
  const city = sumOf(view.counts.all),
    none = ms.findIndex((_, i) => i >= w.lo && i <= Math.min(w.y, LAST) && !city[i]);
  if (none >= 0) return notice(`The data has nothing for ${mon(ms[none])}. That is a gap in our files, not a quiet month, so these numbers are too low.`);
  const d = view.rows;
  if (!d || shape() || view.id === null) return;
  const v = DB.monthsBy(view.kind, [], ms)[view.id] ?? [],
    want = v.slice(d.lo, d.y + 1).reduce((s, x) => s + x, 0); // with the year before, when it is in
  let have = 0;
  for (const m of d.m) if (m >= d.lo && m <= d.y) have++;
  if (have !== want) notice(`Some requests are missing from our files: the monthly counts say ${fmt(want)} here, and the files have ${fmt(have)}.`);
}
/** Put the year before behind the requests that are here, then show the change. */
async function yearBefore(n, d, lo) {
  const e = await DB.loadRequests(spec(), lo, d.lo - 1, ms, { closed: !!d.d, D: d, note: progress(n) });
  if (n !== view.turn) return;
  view.sets = view.sets.map((x) => (x === d ? e : x));
  if (view.rows !== d) return;
  view.rows = e;
  gaps(need());
  render();
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-deep]')) {
    const [x, y] = monthsNow();
    view.deep = [Math.min(x, view.deep?.[0] ?? x), Math.max(y, view.deep?.[1] ?? y)];
    ui.closeCard();
  } else if (e.target.closest('[data-again]')) {
    if (!shape() && !GEO[view.kind === 'city' ? 'cd' : view.kind]) return setArea(view.kind, view.id); // its lines did not come either
  } else return;
  (ui.tab() === 'map' ? map.getCanvas() : PG).focus({ preventScroll: true }); // the button goes away
  refresh();
});
/** A borough's busiest addresses. They come after its totals, which do not wait. */
export async function busiest() {
  const n = view.turn,
    ys = yearsPicked(),
    boro = view.id;
  view.hears = progress(n); // the page may have asked for them already, as it opened
  try {
    const d = await DB.loadBusy(boro, ys, ms, progress(n));
    if (n !== view.turn) return;
    view.busiest = { ...d, id: boro, ys };
  } catch (e) {
    console.info(e.message);
    if (n === view.turn && $('#dotsay')) $('#dotsay').innerHTML = 'The dots did not load. <button type="button" class="go" data-again>Try again</button>';
    return;
  }
  render();
}
