// A borough's busiest addresses.
import { LIST } from './list.js';
import { four, known, places } from './columns.js';
import { groupsOf, read } from './parquet.js';

// ---- the busiest addresses of a borough: every address with some number of requests (atLeast) in any one year, and all its
// requests in every year, counted by month and by every filter. About 1 MB for Brooklyn and a year; every request is 18 MB.
const busyFiles = new Map(),
  busySets = new Map();
export const atLeast = () => LIST.busy_at_least;
/** Does the data server make these files yet? */
export const canBusy = () => LIST.years.every((y) => y.busy);
/** As columns like those of loadRequests, with n: how many requests a row stands for. */
export function loadBusy(boro, ys, ms, note) {
  const k = [boro, ...ys].join();
  if (!busySets.has(k)) busySets.set(k, busyOf(boro, ys, ms, note).catch((e) => (busySets.delete(k), Promise.reject(e))));
  return busySets.get(k);
}
async function busyOf(boro, ys, ms, note) {
  const files = LIST.years.filter((y) => ys.includes(y.year));
  for (const y of files) if (!busyFiles.has(y.busy)) busyFiles.set(y.busy, groupsOf(y.busy, y.busy_bytes));
  try {
    const gs = (await Promise.all(files.map((y) => busyFiles.get(y.busy)))).flat().filter((g) => {
      const [lo, hi] = g.stats('area_borough');
      return lo <= boro && boro <= hi;
    });
    await read(gs.map((g) => [g, ['area_borough', 'address', 'corner', 'latitude', 'longitude', 'year_month', 'complaint_type', 'descriptor', 'agency', 'status', 'n']]), note);
    const here = gs.map((g) => [...g.cols.area_borough.keys()].filter((i) => g.cols.area_borough[i] === boro)), // a tiny borough can share a group
      col = (c, f = (v) => v) => gs.flatMap((g, j) => here[j].map((i) => f(g.cols[c][i]))),
      at = new Map(ms.map((m, i) => [m, i])),
      o = { problems: [], status: [], desc: [], agencies: [], addr: [] },
      codes = [],
      ad = col('address'),
      corner = col('corner'),
      la = col('latitude'),
      lo = col('longitude'),
      A = new Map();
    o.a = Int32Array.from(ad, (x, i) => {
      const key = `${x ?? '(none)'}|${four(la[i])}|${four(lo[i])}`; // the same name as in loadRequests, so a link finds it in both
      let j = A.get(key);
      if (j === undefined) A.set(key, (j = o.addr.push([x ?? corner[i] ?? 'No address given', lo[i], la[i], key]) - 1));
      return j;
    });
    o.m = Int16Array.from(col('year_month', (m) => at.get(m)));
    o.n = Int32Array.from(col('n', Number));
    o.p = await places(o.problems, col('complaint_type', known));
    o.g = await places(codes, col('agency'));
    o.s = await places(o.status, col('status', (v) => v ?? ''));
    o.t = await places(o.desc, col('descriptor', (v) => v ?? ''));
    o.agencies = codes.map((g) => [g, '']);
    return o;
  } catch (e) {
    for (const y of files) busyFiles.delete(y.busy); // read them again next time
    throw e;
  }
}
