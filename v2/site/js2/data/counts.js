// The monthly counts: every kind of area, by month and problem.
import { fileUrl, LIST, madeAt, problemName } from './list.js';
import { groupsAt, read } from './parquet.js';
import { monthAt } from './columns.js';

// ---- counts: every area type, by month and problem. The rows come sorted by kind and id, so one area is a small part of a file.
// What to load is named by keys: 'cd' is every community district, 'cd:306' is one of them.
const got = new Map(), // year + key: 'in', or the promise of it
  one = new Set(), // year + kind + id of the areas read alone, so they are not counted twice when their whole kind comes
  CN = {}, // CN[kind] = {id, m, p, n}
  countFiles = new Map(),
  COUNTS = ['geo_kind', 'geo_id', 'year_month', 'complaint_type', 'n'],
  COUNTS_INDEX = 20480; // their index is 17 KB
const kindOf = (key) => key.split(':')[0],
  have = (y, key) => got.get(y + key) ?? got.get(y + kindOf(key));
export const haveCounts = (ys, keys) => ys.every((y) => keys.every((k) => have(y, k) === 'in' || got.get(y + kindOf(k)) === 'in'));
/** The groups of rows of a year's counts that have these areas: [[kind, id], ...]. No id: every area of that kind. */
async function countsIn(y, areas) {
  const f = LIST.years.find((x) => x.year === y);
  if (!countFiles.has(y)) {
    const p = groupsAt(fileUrl(f.counts), f.counts_bytes, COUNTS_INDEX);
    countFiles.set(y, p);
    p.catch(() => countFiles.delete(y));
  }
  const all = await countFiles.get(y),
    span = (g) => [...g.stats('geo_kind').slice(0, 2), ...g.stats('geo_id').slice(0, 2)];
  return [...new Set(areas.flatMap(([kind, id]) => {
    const may = all.filter((g) => {
      const [k, K, i, I] = span(g);
      return k === undefined || (k <= kind && kind <= K && (id === undefined || (i <= id && id <= I)));
    });
    // The rows are sorted. So a group of one kind that starts before this id and ends after it has all of it.
    const whole = may.find((g) => ((x) => x[0] === kind && x[1] === kind && x[2] < id && id < x[3])(span(g)));
    return whole ? [whole] : may;
  }))];
}
export async function loadCounts(ys, keys) {
  for (const y of ys) {
    const need = keys.filter((k) => !have(y, k));
    if (!need.length) continue;
    const p = (async () => {
      const gs = await countsIn(y, need.map((k) => k.split(':')));
      await read(gs.map((g) => [g, COUNTS]), null, true);
      const all = new Set(need.filter((k) => !k.includes(':'))),
        some = new Set(need.filter((k) => k.includes(':')));
      for (const { n, cols: t } of gs)
        for (let i = 0; i < n; i++) {
          const k = t.geo_kind[i],
            id = String(t.geo_id[i]);
          if (all.has(k) ? one.has(y + k + id) : !some.has(`${k}:${id}`) || got.get(y + k) === 'in') continue;
          const c = (CN[k] ??= { id: [], m: [], p: [], n: [] });
          c.id.push(id);
          c.m.push(t.year_month[i]);
          c.p.push(problemName(t.complaint_type[i]));
          c.n.push(Number(t.n[i]));
        }
      for (const k of need) got.set(y + k, 'in');
      for (const k of some) one.add(y + k.replace(':', ''));
    })();
    for (const k of need) got.set(y + k, p);
    p.catch(() => need.forEach((k) => got.delete(y + k)));
  }
  await Promise.all(ys.flatMap((y) => keys.map((k) => have(y, k))));
}
/** A year this area's requests are missing from: the list leaves the year out, or has no file for one of the area's districts. Null: none, as
 *  it should be. In a year that is over every district has requests. In the first days of a new one a district can have none, so there the
 *  monthly counts of the districts with no file decide; if they do not come either, the file counts as missing. */
export async function yearWithout(cds) {
  const years = LIST.years.toSorted((x, y) => x.year - y.year),
    due = new Date(madeAt() - 7 * 864e5).getUTCFullYear(); // the City's data can be a few days behind
  for (let i = 1; i < years.length; i++) if (years[i].year !== years[i - 1].year + 1) return years[i - 1].year + 1;
  if (years.at(-1).year < due) return years.at(-1).year + 1;
  for (const y of years) {
    const none = cds.filter((cd) => !y.files.some((f) => +f.cd === +cd)).map((cd) => ['cd', cd]);
    if (none.length && (y.finished || (await sharesOf(none, `${y.year}-01`, `${y.year}-12`).then((o) => o.cd.some((x) => x.n), () => true)))) return y.year;
  }
  return null;
}
/** How many requests each problem has in some areas, from month a to month b ('YYYY-MM'): { kind: [{ t: problem, n }] }.
 *  areas: [[kind, id], ...]. */
export async function sharesOf(areas, a, b) {
  const years = LIST.years.map((y) => y.year).filter((y) => y >= +a.slice(0, 4) && y <= +b.slice(0, 4)),
    gs = (await Promise.all(years.map((y) => countsIn(y, areas.map(([k, id]) => [k, String(id)]))))).flat(),
    o = Object.fromEntries(areas.map(([k]) => [k, []]));
  await read(gs.map((g) => [g, COUNTS]), null, true);
  for (const { n, cols: t } of gs)
    for (let i = 0; i < n; i++)
      for (const [k, id] of areas)
        if (t.geo_kind[i] === k && t.geo_id[i] === String(id) && t.year_month[i] >= a && t.year_month[i] <= b) o[k].push({ t: problemName(t.complaint_type[i]), n: Number(t.n[i]) });
  return o;
}
/** { area id: [one number for each month] }, for these problems, or for all when the list is empty. */
export function monthsBy(k, probs, ms) {
  const at = monthAt(ms),
    o = {},
    c = CN[k];
  if (c)
    for (let i = 0; i < c.id.length; i++)
      if (!probs.length || probs.includes(c.p[i])) (o[c.id[i]] ??= new Int32Array(ms.length))[at(c.m[i])] += c.n[i];
  return o;
}
/** Every problem in an area (null: all of them), with its count now and in the months `was`. */
export function problemsBy(k, id, now, was) {
  const o = new Map(),
    c = CN[k];
  if (c)
    for (let i = 0; i < c.id.length; i++)
      if (id === null || c.id[i] === id) {
        let r = o.get(c.p[i]);
        if (!r) o.set(c.p[i], (r = { p: c.p[i], n: 0, w: 0 }));
        if (c.m[i] >= now[0] && c.m[i] <= now[1]) r.n += c.n[i];
        if (was && c.m[i] >= was[0] && c.m[i] <= was[1]) r.w += c.n[i];
      }
  return [...o.values()].sort((x, y) => y.n - x.n || (x.p < y.p ? -1 : 1));
}
/** { problem: the months anyone in the city reported it } */
export function problemMonths() {
  const o = {},
    c = CN.city;
  if (c) c.p.forEach((p, i) => (o[p] ??= new Set()).add(c.m[i]));
  return o;
}
