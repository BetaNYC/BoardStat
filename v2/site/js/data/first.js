// What the page asks for as soon as it knows the link, while the map's code is still on its way.
import * as DB from '../data311.js';
import { GEO, LAST, lines, ms, YEARS, yr } from '../state/list.js';
import { I, K, t0 } from '../state/opened.js';
import { cdsOf, exact, keysFor, someAgencies, SPLIT, yearAgo, yearsPicked } from '../state/pick.js';
import { loadTypeChanges } from '../state/names.js';
import { noData } from '../ui/dom.js';
import { view } from '../state/state.js';

/** The counts of one area alone, or of the city: enough for its total. A picked problem also needs the city's, to know if its name changed. */
export const firstCounts = (k, i, ys) => DB.loadCounts(ys, [i === null ? 'city' : `${k}:${i}`, ...(view.probs.length ? ['city'] : [])]);

export let totalsIn, // the total's counts are in
  allCity; // the lines of the whole city, to fit the map to
export async function startLoading() {
  const cdP = lines('cd').catch(noData);
  const areaLineP = K !== 'city' && K !== 'draw' && K !== 'cd' ? lines(K).catch(() => null) : cdP;
  const initKeys = keysFor(K, I);
  const initFull = K !== 'city' && K !== 'draw' && K !== 'boro' && I !== null && cdsOf(K, I).length > 0;
  const initWide = SPLIT && !initFull && (I === null || K === 'boro');
  const initFiner = view.descs.length > 0 || !!view.status || someAgencies();
  const initCanCompare = !(initFull && exact()) && !(view.status && (initFull || initWide)) && view.m0 >= 12 && view.m1 <= LAST && yearAgo(view.m0) && yearAgo(view.m1);
  const initLo = initCanCompare ? view.m0 - 12 : view.m0;
  const initYs = YEARS.map((z) => z.year).filter((z) => z >= yr(initLo) && z <= yr(view.m1));
  // The total goes first: the counts of the one area someone asked for, or of the city. It is on the screen before the map
  // is (firstTotal). The addresses, and the counts of every other area, start as soon as it is in.
  totalsIn = firstCounts(K, I, initYs).catch(() => {});
  totalsIn.then(() => DB.loadCounts(initYs, initKeys)).catch(() => {});
  if (view.probs.length) loadTypeChanges().catch(() => {});
  if (initWide && initFiner) DB.loadSplit(initYs, ms).catch(() => {});
  const bootNote = (done, all) => view.hears?.(done, all);
  if (K === 'boro' && I !== null && DB.canBusy()) totalsIn.then(() => DB.loadBusy(I, yearsPicked(), ms, bootNote)).catch(() => {});
  if (initFull) {
    const initSpec = { cds: cdsOf(K, I).map(Number), where: DB.areaFilter(K, I) };
    const initClosed = t0 === 'response';
    const p = totalsIn.then(() => DB.loadRequests(initSpec, view.m0, view.m1, ms, { closed: initClosed, note: bootNote }));
    p.catch(() => {});
    view.first = { k: K, i: I, spec: initSpec, x: view.m0, y: view.m1, closed: initClosed, promise: p };
  }

  await Promise.all([cdP, areaLineP]);
  allCity = { coordinates: GEO.cd.features.map((f) => f.geometry.coordinates) };
}
