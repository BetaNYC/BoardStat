// The monthly counts split by description, agency and status, for each community district.
import { LIST } from './list.js';
import { groupsOf, read } from './parquet.js';
import { join, known, places } from './columns.js';

// ---- the same counts split by description, agency and status, for each community district: about 0.4 MB a year.
// They are what lets a borough and the whole city use every filter without reading millions of requests.
let split = null,
  turn = Promise.resolve();
const splitYears = new Set();
/** Does the data server make these files yet? Until it does, a borough and the city follow the problem filter only. */
export const canSplit = () => LIST.years.every((y) => y.details);
export const haveSplit = (ys) => ys.every((y) => splitYears.has(y));
/** Every year read so far, as columns like those of loadRequests, with a: the community district, and n: how many requests. */
export const loadSplit = (ys, ms, note) =>
  (turn = turn.catch(() => {}).then(async () => { // one at a time, so no year is read twice
    const need = LIST.years.filter((y) => ys.includes(y.year) && !splitYears.has(y.year));
    if (!need.length) return split;
    const gs = (await Promise.all(need.map((y) => groupsOf(y.details, y.details_bytes)))).flat();
    await read(gs.map((g) => [g, ['area_community_district', 'year_month', 'complaint_type', 'descriptor', 'agency', 'status', 'n']]), note);
    const at = new Map(ms.map((m, i) => [m, i])),
      col = (c, f = (v) => v) => gs.flatMap((g) => g.cols[c].map(f)),
      o = { problems: [], status: [], desc: [], agencies: [], ...split },
      codes = o.agencies.map((g) => g[0]),
      N = {
        a: Int16Array.from(col('area_community_district')),
        m: Int16Array.from(col('year_month', (m) => at.get(m))),
        n: Int32Array.from(col('n', Number)),
        p: await places(o.problems, col('complaint_type', known)),
        g: await places(codes, col('agency')),
        s: await places(o.status, col('status', (v) => v ?? '')),
        t: await places(o.desc, col('descriptor', (v) => v ?? '')),
      };
    o.agencies = codes.map((g) => [g, '']);
    for (const c in N) o[c] = split ? join(split[c], N[c]) : N[c];
    for (const y of need) splitYears.add(y.year);
    return (split = o);
  }));
