// The explore map's data (#206): BetaNYC's shared 311 files at data.beta.nyc. Only this file knows their
// addresses and column names. They are made again every night from NYC Open Data (erm2-nwe9), 2022 to today,
// one Parquet file for each community district and year, plus monthly counts for every kind of area.
// How they are made: BetaNYC/mcp-server, docs/data-refresh.md.
import { parquetMetadataAsync, parquetRead } from 'https://cdn.jsdelivr.net/npm/hyparquet@1.34.3/+esm';
import { compressors } from 'https://cdn.jsdelivr.net/npm/hyparquet-compressors@1.1.1/+esm';
import { nameKey } from './typechanges.js';

const LIST_URL = 'https://data.beta.nyc/311/files.json';

const get = async (u, o) => {
  const r = await fetch(u, o);
  if (!r.ok) throw new Error(`${r.status} for ${u}`);
  return r.json();
};
let LIST = null;
/** The file list: the years, the kinds of area, and where each file is. */
export async function loadList() {
  LIST = await get(LIST_URL, { cache: 'no-cache', signal: AbortSignal.timeout(20000) });
  if (!LIST.years?.length) throw new Error('the 311 file list is empty');
  return LIST;
}

// The files keep the City's own problem names. This page joins the ones that differ only in capital letters
// or spaces, as the rest of BoardStat does (type_key in pipeline/boardstat_build.py). These are the names
// that come more than one way, as BoardStat shows them (pipeline/complaint_type_map.csv).
const SHOW = new Map(
  ['APPLIANCE', 'Asbestos', 'DOOR/WINDOW', 'ELECTRIC', 'Elevator', 'FLOORING/STAIRS', 'GENERAL', 'HEAT/HOT WATER', 'Mold', 'OUTSIDE BUILDING', 'PAINT/PLASTER', 'Plumbing', 'Safety', 'UNSANITARY CONDITION', 'WATER LEAK'].map((n) => [nameKey(n), n]),
);
/** The name BoardStat shows for a problem, however it is written. */
export function problemName(raw) {
  const k = nameKey(raw);
  if (!SHOW.has(k)) SHOW.set(k, String(raw ?? '').trim().replace(/\s+/g, ' '));
  return SHOW.get(k);
}
export const fileUrl = (p) => new URL(p, LIST_URL).href + `?v=${encodeURIComponent(LIST.generated_at)}`;
export const getLines = (k) => get(fileUrl(LIST.areas[k].lines));

// ---- Reading Parquet: ask for the index, then for every wanted part at once. In the data server's speed test
// (2026-12-23) this was about twice as fast on phone internet as DuckDB, with 0.1 MB of code instead of 7.7 MB.
const NEAR = 65536; // parts closer than this come in one request
async function part(u, a, b) {
  const r = await fetch(u, { headers: { Range: `bytes=${a}-${b - 1}` } });
  if (!r.ok) throw new Error(`${r.status} for ${u}`);
  const d = await r.arrayBuffer();
  return r.status === 206 ? d : d.slice(a, b);
} // 200: the server sent the whole file
/** Columns of one file, as {name: array}. may(stats): could this group of rows have what we want? */
async function columns(path, size, want, may = () => true) {
  const u = fileUrl(path),
    go = async (size) => {
      const t = Math.min(size, NEAR),
        have = [[size - t, size, await part(u, size - t, size)]],
        file = {
          byteLength: size,
          slice: (a, b = size) => {
            const h = have.find((x) => x[0] <= a && b <= x[1]);
            return h ? h[2].slice(a - h[0], b - h[0]) : part(u, a, b);
          },
        };
      const metadata = await parquetMetadataAsync(file),
        cols = want.filter((c) => metadata.schema.some((x) => x.name === c)),
        out = Object.fromEntries(want.map((c) => [c, []])),
        runs = [],
        keep = [];
      let row = 0;
      for (const g of metadata.row_groups) {
        const n = Number(g.num_rows),
          M = Object.fromEntries(g.columns.map((c) => [c.meta_data.path_in_schema[0], c.meta_data])),
          stats = (c) => {
            const s = M[c]?.statistics;
            return [s?.min_value ?? s?.min, s?.max_value ?? s?.max];
          };
        if (may(stats)) {
          keep.push([row, row + n]);
          for (const c of cols) {
            const a = Number(M[c].dictionary_page_offset ?? M[c].data_page_offset),
              b = a + Number(M[c].total_compressed_size);
            runs.push([a, b]);
          }
        }
        row += n;
      }
      const join = [];
      for (const [a, b] of runs.sort((x, y) => x[0] - y[0])) {
        const l = join.at(-1);
        if (l && a - l[1] < NEAR) l[1] = Math.max(l[1], b);
        else join.push([a, b]);
      }
      await Promise.all(join.map(async ([a, b]) => have.push([a, b, await part(u, a, b)])));
      for (const [rowStart, rowEnd] of keep) {
        const base = out[want[0]].length;
        for (const c of want) out[c].length = base + rowEnd - rowStart;
        await parquetRead({
          file,
          metadata,
          columns: cols,
          rowStart,
          rowEnd,
          compressors,
          onChunk: ({ columnName, columnData, rowStart: from }) => {
            const o = out[columnName];
            for (let i = Math.max(0, rowStart - from); i < columnData.length && from + i < rowEnd; i++)
              o[base + from + i - rowStart] = columnData[i];
          },
        });
      }
      return out;
    };
  try {
    return await go(size);
  } catch (e) {
    // a file made again since the list was saved has a new size
    console.info('reading again:', e.message);
    return go(+(await fetch(u, { method: 'HEAD' })).headers.get('Content-Length'));
  }
}

// ---- counts: every area type, by month and problem
const got = new Map(),
  CN = {}; // CN[kind] = {id, m, p, n}
export const haveCounts = (ys) => ys.every((y) => got.get(y) === 'in');
export const loadCounts = (ys) =>
  Promise.all(
    ys
      .filter((y) => got.get(y) !== 'in')
      .map((y) => {
        if (!got.has(y))
          got.set(
            y,
            (async () => {
              const f = LIST.years.find((x) => x.year === y),
                t = await columns(f.counts, f.counts_bytes, ['geo_kind', 'geo_id', 'year_month', 'complaint_type', 'n']);
              t.geo_kind.forEach((k, i) => {
                const c = (CN[k] ??= { id: [], m: [], p: [], n: [] });
                c.id.push(String(t.geo_id[i]));
                c.m.push(t.year_month[i]);
                c.p.push(problemName(t.complaint_type[i]));
                c.n.push(Number(t.n[i]));
              });
              got.set(y, 'in');
            })().catch((e) => {
              got.delete(y);
              throw e;
            }),
          );
        return got.get(y);
      }),
  );
/** { area id: [one number for each month] }, for these problems, or for all when the list is empty. */
export function monthsBy(k, probs, ms) {
  const at = new Map(ms.map((m, i) => [m, i])),
    o = {},
    c = CN[k];
  if (c)
    for (let i = 0; i < c.id.length; i++)
      if (!probs.length || probs.includes(c.p[i])) (o[c.id[i]] ??= new Int32Array(ms.length))[at.get(c.m[i])] += c.n[i];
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

// ---- requests: one file for each district and year
/** Which rows are in an area: a column and the value it must have. */
export const areaFilter = (k, id) => ({ col: LIST.areas[k].column, is: k === 'nta' ? id : +id });
const WANT = [
  'created_date',
  'closed_date',
  'complaint_type',
  'descriptor',
  'agency',
  'agency_name',
  'status',
  'incident_address',
  'intersection_street_1',
  'intersection_street_2',
  'longitude',
  'latitude',
];
/** One year of the wanted requests. spec: {cds, where} for an official area, or {cds, box, inside} for a shape. Kept while the area stays picked. */
function year(spec, y) {
  return (
    (spec.kept ??= new Map()).get(y) ??
    (() => {
      const w = spec.where,
        b = spec.box,
        cols = w ? [...WANT, w.col] : WANT,
        may = w
          ? (s) => {
              const [lo, hi] = s(w.col);
              return (
                lo === undefined || (Number.isFinite(w.is) ? Number(lo) <= w.is && Number(hi) >= w.is : lo <= w.is && hi >= w.is)
              );
            }
          : (s) => {
              const [x, X] = s('longitude'),
                [z, Z] = s('latitude');
              return x === undefined || (x <= b[1][0] && X >= b[0][0] && z <= b[1][1] && Z >= b[0][1]);
            };
      const p = Promise.all(
        LIST.years
          .find((x) => x.year === y)
          .files.filter((f) => spec.cds.includes(f.cd) || (spec.inside && f.cd === 'no-district'))
          .map((f) => columns(f.path, f.bytes, cols, may)),
      )
        .then((parts) => {
          const o = [],
            seen = new Map();
          for (const t of parts)
            for (let i = 0; i < t.latitude.length; i++) {
              const la = t.latitude[i],
                lo = t.longitude[i];
              if (la == null || lo == null) continue;
              if (w) {
                if ((typeof w.is === 'number' ? Number(t[w.col][i]) : t[w.col][i]) !== w.is) continue;
              } else {
                if (lo < b[0][0] || lo > b[1][0] || la < b[0][1] || la > b[1][1]) continue;
                const k = lo + ',' + la;
                let z = seen.get(k);
                if (z === undefined) seen.set(k, (z = spec.inside([lo, la])));
                if (!z) continue;
              } // test each different point once, as Crash Mapper does
              const a = t.incident_address[i]?.trim().replace(/\s+/g, ' ').toUpperCase() || null;
              o.push({
                c: t.created_date[i],
                x: t.closed_date[i],
                p: problemName(t.complaint_type[i]),
                t: t.descriptor[i] ?? '',
                g: t.agency[i],
                gn: t.agency_name[i],
                s: t.status[i] ?? '',
                k: `${a ?? '(none)'}|${la.toFixed(4)}|${lo.toFixed(4)}`,
                ad:
                  a ??
                  ([t.intersection_street_1[i], t.intersection_street_2[i]].filter(Boolean).join(' and ') || 'No address given'),
                lo,
                la,
              });
            }
          return o;
        })
        .catch((e) => {
          spec.kept.delete(y);
          throw e;
        });
      spec.kept.set(y, p);
      return p;
    })()
  );
}
const DAY = 864e5,
  D0 = Date.UTC(2000, 0, 1),
  rank = (l, f) => {
    const c = new Map();
    for (const r of l) c.set(f(r), (c.get(f(r)) ?? 0) + 1);
    const v = [...c].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).map((x) => x[0]);
    return [v, new Map(v.map((x, i) => [x, i]))];
  };
/** Days are numbers here: days since January 1, 2000. */
export const dstr = (n) => new Date(D0 + n * DAY).toISOString().slice(0, 10);
export const dayNumber = (iso) => (Date.parse(iso) - D0) / DAY;
/** Every request, as columns of small numbers that point into short lists. Newest first. */
export async function loadRequests(spec, ys, ms) {
  const l = (await Promise.all(ys.map((y) => year(spec, y)))).flat().sort((x, y) => y.c - x.c),
    at = new Map(ms.map((m, i) => [+m.slice(0, 4) * 12 + +m.slice(5, 7) - 1, i])),
    made = +new Date(LIST.generated_at);
  const [problems, P] = rank(l, (r) => r.p),
    [status, S] = rank(l, (r) => r.s),
    [desc, T] = rank(l, (r) => r.t),
    [ag, G] = rank(l, (r) => r.g),
    names = new Map(l.map((r) => [r.g, r.gn])),
    A = new Map(),
    addr = [];
  for (const r of l) {
    let i = A.get(r.k);
    if (i === undefined) {
      A.set(r.k, (i = addr.length));
      addr.push([r.ad, 0, 0, 0]);
    }
    const z = addr[i];
    z[1] += r.lo;
    z[2] += r.la;
    z[3]++;
  }
  const col = (f) => Float64Array.from(l, f);
  return {
    years: ys,
    problems,
    status,
    desc,
    agencies: ag.map((g) => [g, names.get(g)]),
    addr: [...A.keys()].map((key, i) => {
      const [n, x, y, k] = addr[i];
      return [n, Math.round((x / k) * 1e5) / 1e5, Math.round((y / k) * 1e5) / 1e5, key];
    }),
    m: col((r) => at.get(r.c.getUTCFullYear() * 12 + r.c.getUTCMonth())),
    day: col((r) => Math.floor((r.c - D0) / DAY)),
    p: col((r) => P.get(r.p)),
    g: col((r) => G.get(r.g)),
    s: col((r) => S.get(r.s)),
    t: col((r) => T.get(r.t)),
    a: col((r) => A.get(r.k)),
    d: col((r) => (r.s !== 'Closed' ? -1 : !r.x || r.x < r.c || r.x > made ? -2 : Math.round(((r.x - r.c) / DAY) * 10) / 10)),
  }; // days to close. -1: not closed. -2: closed, but the dates are missing or impossible
}
/** Requests from before a day that were not closed by then: the ones still open today, and how many closed since. */
export async function loadOlder(spec, ys, first, next) {
  const l = (await Promise.all(ys.map((y) => year(spec, y))))
      .flat()
      .filter((r) => +r.c < Date.parse(first))
      .sort((x, y) => x.c - y.c),
    open = l.filter((r) => r.s !== 'Closed'),
    shut = l.filter((r) => r.s === 'Closed');
  return {
    older: open.map((r) => ({
      date: r.c.toISOString().slice(0, 10),
      problem: r.p,
      agency: r.g,
      status: r.s,
      address: r.ad,
      desc: r.t,
      days: -1,
    })),
    since: shut.filter((r) => r.x && +r.x >= Date.parse(next)).length,
    blank: shut.filter((r) => !r.x).length,
    names: Object.fromEntries(open.map((r) => [r.g, r.gn])),
  };
}
