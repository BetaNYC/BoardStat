// The explore map's data (#206): BetaNYC's shared 311 files at data.beta.nyc. Only this file knows their
// addresses and column names. They are made again every night from NYC Open Data (erm2-nwe9), 2020 to today,
// one Parquet file for each community district and year, plus monthly counts for every kind of area.
// What is in them: https://data.beta.nyc/dataset/311.
import { parquetMetadataAsync, parquetRead } from 'https://cdn.jsdelivr.net/npm/hyparquet@1.34.3/+esm';
// Every file here is packed one way (ZSTD), so the page loads only that unpacker: 4 KB. hyparquet-compressors, with
// six of them, is 70 KB, and it takes its ZSTD from this same package.
import { decompress } from 'https://cdn.jsdelivr.net/npm/fzstd@0.1.1/+esm';
const compressors = { ZSTD: (b) => decompress(b) };

// Same key as typechanges.js and type_key in pipeline/boardstat_build.py; kept inline so
// importing data311.js does not eagerly pull the 121 KB typechanges-data.js table.
const nameKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const LIST_URL = 'https://data.beta.nyc/311/files.json';

const get = async (u, o) => {
  const r = await fetch(u, o);
  if (!r.ok) throw new Error(`${r.status} for ${u}`);
  return r.json();
};
let LIST = null;
/** The file list: the years, the kinds of area, and where each file is. */
export async function loadList() {
  // The page may have asked for it already, before any code was in (boardstatList, in its <head>).
  const early = await globalThis.boardstatList?.catch(() => null);
  LIST = early?.ok ? await early.json() : await get(LIST_URL, { cache: 'no-cache', signal: AbortSignal.timeout(20000) });
  if (!LIST.years?.length) throw new Error('the 311 file list is empty');
  made = newYork(LIST.generated_at);
  tidy();
  return LIST;
}

/** When the files were made, as a clock in New York shows it: the way 311 writes its dates, and as this code reads them (as if New York were UTC).
 *  A closing date after it cannot be right. Every page asks here, so every page counts the same (#228). */
export const madeAt = () => made;
let made = null;
function newYork(iso) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }),
    p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** Are the files still the ones this page began with? They are made again every night. */
export const sameList = async () => (await get(LIST_URL, { cache: 'no-cache', signal: AbortSignal.timeout(20000) })).generated_at === LIST.generated_at;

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

// ---- Reading Parquet. A file is cut into groups of rows. Its index, at the end, says where each column of each
// group is, and the lowest and highest value in it. So: read the index, then only the parts we want, all at once.
// In the data server's speed test (2026-12-23) this was about twice as fast on phone internet as DuckDB, with
// 0.1 MB of code instead of 7.7 MB.
const INDEX = 49152, // most indexes fit in this many bytes
  NEAR = 16384, // parts closer than this come in one request
  TIMES = { parsers: { timestampFromMilliseconds: Number, timestampFromMicroseconds: (t) => Number(t / 1000n) } }; // a time is a number: milliseconds since 1970
// Parts that were read stay in this browser until the files are made again, so a second visit reads almost nothing.
// The browser's own cache does not do that: Chrome keeps one part of a file at a time and drops the ones that come
// in beside it, and Safari and Firefox keep none. A part's name is its file, version and bytes, nothing about a person.
const STORE = 'boardstat-311',
  MOST = 2000; // ponytail: about 20 areas. Over that it starts again; drop the oldest first if people notice
const store = (globalThis.caches?.open(STORE) ?? Promise.resolve()).catch(() => null); // none in a private window, or without https
/** Forget the parts of files that were made again since. */
async function tidy() {
  try {
    const c = await store,
      now = `?v=${encodeURIComponent(LIST.generated_at)}&`,
      all = (await c?.keys()) ?? [];
    for (const k of all) if (all.length > MOST || !k.url.includes(now)) c.delete(k);
  } catch {
    /* fine: it only saves time */
  }
}
async function part(u, a, b, again = true) {
  const name = `${u}&bytes=${a}-${b - 1}`,
    c = u.startsWith(LIST_URL.replace('files.json', '')) ? await store : null, // the shared files only
    had = await c?.match(name).catch(() => null);
  if (had) return had.arrayBuffer();
  try {
    const r = await fetch(u, { headers: { Range: `bytes=${a}-${b - 1}` } });
    if (!r.ok) throw new Error(`${r.status} for ${u}`);
    const d = r.status === 206 ? await r.arrayBuffer() : (await r.arrayBuffer()).slice(a, b); // 200: the server sent the whole file
    if (d.byteLength === b - a) c?.put(name, new Response(d)).catch(() => {}); // no room: fine
    return d;
  } catch (e) {
    if (again) return part(u, a, b, false); // phones lose the connection for a moment
    throw e;
  }
}
/** The groups of rows in the file at address u, which has `size` bytes: { n: how many rows, stats(column): [lowest, highest], cols: the columns read so far }.
 *  index: how many bytes to ask for first, from the end; the index of rows should fit in them. */
export async function groupsAt(u, size, index = INDEX) {
  const go = async (size) => {
      const at = Math.max(0, size - index),
        end = await part(u, at, size),
        file = { byteLength: size, slice: (a, b = size) => (a >= at ? end.slice(a - at, b - at) : part(u, a, b)) },
        metadata = await parquetMetadataAsync(file, { ...TIMES, initialFetchSize: index }); // else it asks for half a megabyte of every file
      let row = 0;
      return metadata.row_groups.map((g) => {
        const M = Object.fromEntries(g.columns.map((c) => [c.meta_data.path_in_schema[0], c.meta_data])),
          first = row,
          n = Number(g.num_rows);
        row += n;
        return {
          u, size, metadata, first, n, cols: {},
          bytes: async (a, b) => {
            // the end of the file is here already, from reading the index
            if (b <= at) return part(u, a, b);
            if (a >= at) return end.slice(a - at, b - at);
            return new Blob([await part(u, a, at), end.slice(0, b - at)]).arrayBuffer();
          },
          stats: (c) => {
            const s = M[c]?.statistics;
            return [s?.min_value ?? s?.min, s?.max_value ?? s?.max, Number(s?.null_count ?? 1)]; // the third: how many rows are empty
          },
          where: (c) => {
            const a = M[c] && Number(M[c].dictionary_page_offset ?? M[c].data_page_offset);
            return M[c] && [a, a + Number(M[c].total_compressed_size)];
          },
        };
      });
    };
  try {
    return await go(size);
  } catch (e) {
    // a file made again since the list was saved has a new size
    console.info('reading again:', e.message);
    return go(+(await fetch(u, { method: 'HEAD' })).headers.get('Content-Length'));
  }
}
const groupsOf = (path, size) => groupsAt(fileUrl(path), size);
/** Read columns into their groups. jobs: [[group, [column, ...]], ...]. What is there already is not read again.
 *  A group with `keep` holds only those rows. note(done, all) hears how many bytes are in. share: wait for a column someone
 *  else is reading now, instead of reading it twice. Not for a new try: the other one may be stuck. */
export async function read(jobs, note, share = false) {
  const files = new Map(),
    coming = []; // columns someone else is reading right now
  for (const [g, cols] of jobs)
    for (const c of cols) {
      if (g.cols[c]) continue;
      if (share && g.going?.[c]) {
        coming.push(g.going[c]);
        continue;
      }
      const w = g.where(c);
      if (!w) g.cols[c] = Array(g.keep?.length ?? g.n); // this file does not have the column
      else files.set(g.u, [...(files.get(g.u) ?? []), { g, c, a: w[0], b: w[1] }]);
    }
  const runs = [];
  for (const l of files.values()) {
    let run = null;
    for (const x of l.sort((x, y) => x.a - y.a)) {
      if (run && x.a - run.b < NEAR) {
        run.b = Math.max(run.b, x.b);
        run.has.push(x);
      } else runs.push((run = { a: x.a, b: x.b, has: [x] }));
    }
  }
  const all = runs.reduce((s, r) => s + r.b - r.a, 0);
  let done = 0;
  if (all) await note?.(0, all); // it can wait here, to ask first
  await Promise.all([
    ...coming,
    ...runs.map((run) => {
      const work = readRun(run).then(() => note?.((done += run.b - run.a), all));
      for (const { g, c } of run.has) (g.going ??= {})[c] = work;
      return work.finally(() => run.has.forEach(({ g, c }) => delete g.going[c]));
    }),
  ]);
}
/** Read one run of bytes, and take its columns out of it. */
async function readRun({ a, b, has }) {
  const bytes = await has[0].g.bytes(a, b);
  for (const { g, c } of has) {
    const o = Array(g.n);
    await parquetRead({
      file: { byteLength: g.size, slice: (x, y) => bytes.slice(x - a, y - a) },
      metadata: g.metadata,
      columns: [c],
      rowStart: g.first,
      rowEnd: g.first + g.n,
      compressors,
      ...TIMES,
      onChunk: ({ columnData, rowStart }) => {
        for (let i = 0; i < columnData.length; i++) o[rowStart - g.first + i] = columnData[i];
      },
    });
    g.cols[c] = g.keep && g.keep.length < g.n ? Array.from(g.keep, (i) => o[i]) : o;
    await breathe();
  }
}
/** Let the page draw and answer taps, if it has been waiting. */
let drew = 0;
async function breathe() {
  if (performance.now() - drew < 40) return;
  await new Promise((r) => setTimeout(r));
  drew = performance.now();
}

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

// ---- requests: one file for each district and year. In a file, each group is one neighborhood, or a few, for part of the year.
/** Which rows are in an area: a column and the value it must have. */
export const areaFilter = (k, id) => ({ col: LIST.areas[k].column, is: k === 'nta' || k === 'boro' ? id : +id });
const COUNT = ['created_date', 'complaint_type', 'descriptor', 'agency', 'agency_name', 'status'], // enough to count with every filter
  PLACE = ['incident_address', 'intersection_street_1', 'intersection_street_2', 'longitude', 'latitude'], // and to draw it
  CLOSED = 'closed_date';
/** The groups with requests of this area from t0 up to t1. Each one's `keep` says which rows.
 *  spec: {cds, where} for an official area, or {cds, box, inside} for a shape. It holds what was read while the area stays picked. */
export async function groupsIn(spec, t0, t1) {
  const w = spec.where,
    b = spec.box,
    y0 = new Date(t0).getUTCFullYear(),
    y1 = new Date(t1 - 1).getUTCFullYear(),
    files = LIST.years
      .filter((y) => y.year >= y0 && y.year <= y1)
      .flatMap((y) => y.files.filter((f) => spec.cds.includes(f.cd) || (spec.inside && f.cd === 'no-district')));
  spec.files ??= new Map();
  for (const f of files)
    if (!spec.files.has(f.path)) {
      const p = groupsOf(f.path, f.bytes),
        held = spec.files;
      held.set(f.path, p);
      p.catch(() => held.delete(f.path)); // read it again next time
    }
  const may = (g) => {
      const [c0, c1] = g.stats('created_date');
      if (c0 !== undefined && (c0 >= t1 || c1 < t0)) return false;
      if (w) {
        const [lo, hi] = g.stats(w.col);
        return lo === undefined || (lo <= w.is && hi >= w.is);
      }
      const [x, X] = g.stats('longitude'),
        [z, Z] = g.stats('latitude');
      return x === undefined || (x <= b[1][0] && X >= b[0][0] && z <= b[1][1] && Z >= b[0][1]);
    },
    gs = (await Promise.all(files.map((f) => spec.files.get(f.path)))).flat().filter(may),
    look = gs.filter((g) => !g.ready);
  const p = lookAt(spec, look);
  for (const g of look) g.ready = p; // someone else may ask for the same groups before this is done
  await Promise.all(gs.map((g) => g.ready));
  return gs.filter((g) => g.keep.length);
}
/** Find which rows of these groups are in the area. */
async function lookAt(spec, look) {
  const w = spec.where,
    b = spec.box;
  // The area column is tiny. Reading it first leaves out groups that only seemed to have this area.
  const by = w ? [w.col] : ['longitude', 'latitude'],
    whole = (g) => w && ((s) => s[0] === w.is && s[1] === w.is && s[2] === 0)(g.stats(w.col)); // the lowest and highest leave out empty rows
  await read(look.filter((g) => !whole(g)).map((g) => [g, by]));
  const seen = (spec.seen ??= new Map()); // test each different point once, as Crash Mapper does
  for (const g of look) {
    const all = [...Array(g.n).keys()],
      [p, q] = by.map((c) => g.cols[c]);
    g.keep = Int32Array.from(
      whole(g)
        ? all
        : w
          ? all.filter((i) => (typeof w.is === 'number' ? Number(p[i]) : p[i]) === w.is)
          : all.filter((i) => {
              if (p[i] == null || q[i] == null || p[i] < b[0][0] || p[i] > b[1][0] || q[i] < b[0][1] || q[i] > b[1][1]) return false;
              const k = p[i] + ',' + q[i];
              if (!seen.has(k)) seen.set(k, spec.inside([p[i], q[i]]));
              return seen.get(k);
            }),
    );
    for (const c of by) if (p) g.cols[c] = Array.from(g.keep, (i) => g.cols[c][i]);
  }
}
/** If a file was made again while the page was open, what we know about it is wrong: forget it and start over, once. */
export async function fresh(spec, f) {
  try {
    return await f();
  } catch (e) {
    console.info('starting over:', e.message);
    spec.files = null;
    return f();
  }
}
const DAY = 864e5,
  D0 = Date.UTC(2000, 0, 1),
  SEC = 1000,
  ROOM = 2 ** 23; // ponytail: 8 million requests in one area. Brooklyn has 7 million since 2020. A year before 2020 needs another way to sort.
/** Days are numbers here: days since January 1, 2000. */
export const dstr = (n) => new Date(D0 + n * DAY).toISOString().slice(0, 10);
export const dayNumber = (iso) => (Date.parse(iso) - D0) / DAY;
/** f(x), worked out once for each different x. */
const once = (f) => {
  const m = new Map();
  return (x) => {
    let v = m.get(x);
    if (v === undefined) m.set(x, (v = f(x)));
    return v;
  };
};
export const street = once((a) => a?.trim().replace(/\s+/g, ' ').toUpperCase() || null),
  four = once((x) => x.toFixed(4)),
  known = once(problemName);
/** Numbers for these words: their places in `list`. Words it does not have go on the end, the most used first. */
async function places(list, v, Kind = Int32Array) {
  const at = new Map(list.map((x, i) => [x, i])),
    c = new Map();
  for (const x of v) if (!at.has(x)) c.set(x, (c.get(x) ?? 0) + 1);
  for (const [x] of [...c].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))) at.set(x, list.push(x) - 1);
  await breathe();
  return Kind.from(v, (x) => at.get(x));
}
const join = (a, b) => {
  const o = new a.constructor(a.length + b.length);
  o.set(a);
  o.set(b, a.length);
  return o;
};
/** The first moment of the month at place i in ms, and of the month after it. */
const start = (m, next = 0) => Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + next, 1);

/** Requests of months x to y (places in ms), as columns of small numbers that point into short lists. Newest first.
 *  closed: read the closing dates too. D: put these after the requests D has, which must all be newer, and read only
 *  what counting needs, not where they are. */
export const loadRequests = (spec, x, y, ms, { closed = false, D = null, note } = {}) =>
  fresh(spec, async () => {
    const t0 = start(ms[x]),
      t1 = start(ms[y], 1),
      gs = await groupsIn(spec, t0, t1),
      cols = [...COUNT, ...(D ? [] : PLACE), ...(closed ? [CLOSED] : [])];
    await read(gs.map((g) => [g, cols]), note);
    // Sort by time. One number holds the time and the row, because sorting plain numbers is many times faster.
    const from = [];
    let n = 0;
    for (const g of gs) from.push((n += g.keep.length) - g.keep.length);
    let k = 0;
    const key = new Float64Array(n);
    gs.forEach((g, j) => {
      const c = g.cols.created_date;
      for (let i = 0; i < c.length; i++)
        if (c[i] >= t0 && c[i] < t1) key[k++] = ((c[i] - D0) / SEC) * ROOM + (ROOM - 1 - from[j] - i);
    });
    const order = key.subarray(0, k).sort().reverse(),
      G = new Uint16Array(k),
      R = new Uint32Array(k);
    await breathe();
    for (let q = 0; q < k; q++) {
      const f = ROOM - 1 - (order[q] % ROOM);
      let lo = 0,
        hi = gs.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        from[mid] <= f ? (lo = mid) : (hi = mid - 1);
      }
      G[q] = lo;
      R[q] = f - from[lo];
    }
    const col = async (c, f = (v) => v) => {
      const at = gs.map((g) => g.cols[c]),
        o = Array(k);
      for (let q = 0; q < k; q++) o[q] = f(at[G[q]][R[q]]);
      await breathe();
      return o;
    };
    const o = D ?? { problems: [], status: [], desc: [], agencies: [], addr: [], gs: [] },
      G0 = o.gs.length,
      months = ms.map((m) => start(m)),
      t = await col('created_date'),
      codes = o.agencies.map((g) => g[0]),
      status = await col('status', (v) => v ?? ''),
      agency = await col('agency'),
      name = await col('agency_name');
    let month = y;
    const N = {
      m: Int16Array.from(t, (v) => {
        while (v < months[month]) month--; // newest first, so the month only goes down
        return month;
      }),
      day: Int32Array.from(t, (v) => Math.floor((v - D0) / DAY)),
      p: await places(o.problems, await col('complaint_type', known)),
      g: await places(codes, agency),
      s: await places(o.status, status),
      t: await places(o.desc, await col('descriptor', (v) => v ?? '')),
      a: new Int32Array(k).fill(-1), // not read, for the ones that are only counted
      f: Uint16Array.from(G, (g) => g + G0), // where the rest of the request is: which group,
      r: R, // and which row of it (see cells)
    };
    o.gs = [...o.gs, ...gs];
    codes.slice(o.agencies.length).forEach((g) => o.agencies.push([g, name[agency.indexOf(g)]]));
    if (closed) {
      // days to close. -1: not closed. -2: closed, but the dates are missing or impossible
      const c = await col(CLOSED);
      N.d = Float64Array.from(t, (v, i) => (status[i] !== 'Closed' ? -1 : !c[i] || c[i] < v || c[i] > made ? -2 : (c[i] - v) / DAY));
    }
    if (!D) {
      const ad = await col('incident_address', street),
        lo = await col('longitude'),
        la = await col('latitude'),
        s1 = await col('intersection_street_1'),
        s2 = await col('intersection_street_2'),
        A = new Map();
      for (let i = 0; i < k; i++) {
        const key = `${ad[i] ?? '(none)'}|${four(la[i])}|${four(lo[i])}`;
        let j = A.get(key);
        if (j === undefined) {
          A.set(key, (j = o.addr.length));
          o.addr.push([ad[i] ?? ([s1[i], s2[i]].filter(Boolean).join(' and ') || 'No address given'), 0, 0, key, 0]);
        }
        const z = o.addr[j];
        z[1] += lo[i];
        z[2] += la[i];
        z[4]++;
        N.a[i] = j;
      }
      for (const z of o.addr) {
        const c = z.pop();
        z[1] = Math.round((z[1] / c) * 1e5) / 1e5;
        z[2] = Math.round((z[2] / c) * 1e5) / 1e5;
      }
      await breathe();
      return { ...o, ...N, x, y, lo: x }; // x to y: months with every column. From lo: months to count.
    }
    return { ...o, ...Object.fromEntries(Object.entries(N).map(([c, v]) => [c, join(D[c], v)])), lo: x };
  });
/** The rest of what the City says about some requests (places in d). Read now, or only what is not here yet.
 *  size: how many bytes that is. load(note) reads it. of(column, i): one value, once it is in. */
export function cells(d, list, cols) {
  const gs = [...new Set(Array.from(list, (i) => d.f[i]))].map((f) => d.gs[f]),
    jobs = gs.map((g) => [g, cols.filter((c) => !g.cols[c])]).filter((x) => x[1].length);
  return {
    size: jobs.reduce((s, [g, cs]) => cs.reduce((t, c) => { const w = g.where(c); return t + (w ? w[1] - w[0] : 0); }, s), 0),
    ready: !jobs.length,
    load: (note) => read(jobs, note),
    of: (c, i) => d.gs[d.f[i]].cols[c][d.r[i]],
  };
}
/** About how many bytes the map needs to read every request of these districts, from month x to y (places in ms). */
export function sizeOf(cds, x, y, ms) {
  let s = 0;
  for (const f of LIST.years) {
    const m = ms.slice(x, y + 1).filter((m) => +m.slice(0, 4) === f.year).length,
      all = ms.filter((m) => +m.slice(0, 4) === f.year).length;
    s += (f.files.reduce((t, z) => t + (cds.includes(z.cd) ? z.bytes : 0), 0) * m) / all;
  }
  return s * 0.4; // ponytail: the columns the map reads are 35 to 45% of a file (Brooklyn, 2026)
}
/** Requests from before a day that are still open today. full: with what a list needs, and how many closed since `next`. */
export const loadOlder = (spec, first, next, full, note) =>
  fresh(spec, async () => {
    const t1 = Date.parse(first),
      gs = await groupsIn(spec, Date.parse(LIST.years.reduce((d, y) => (y.first_day < d ? y.first_day : d), first)), t1);
    await read(gs.map((g) => [g, ['status']])); // tiny: it says which groups have an open request at all
    const open = (g) => g.cols.status.some((s) => s !== 'Closed'),
      late = (g) => !(g.stats('created_date')[1] < t1); // has rows from after the day too
    await read(
      gs.map((g) => [
        g,
        [...(full || late(g) ? ['created_date'] : []), ...(full ? [CLOSED] : []), ...(open(g) ? [...COUNT.slice(1), ...(full ? PLACE.slice(0, 3) : [])] : [])],
      ]),
      note,
    );
    const older = [],
      names = {};
    let since = 0,
      blank = 0;
    for (const g of gs) {
      const c = g.cols;
      for (let i = 0; i < g.keep.length; i++) {
        if (c.created_date && c.created_date[i] >= t1) continue;
        if (c.status[i] === 'Closed') {
          if (full) !c.closed_date[i] ? blank++ : c.closed_date[i] >= Date.parse(next) && since++;
          continue;
        }
        const r = { problem: known(c.complaint_type[i]), agency: c.agency[i], status: c.status[i] ?? '', desc: c.descriptor[i] ?? '', days: -1 };
        names[r.agency] = c.agency_name[i];
        if (full) {
          r.at = c.created_date[i];
          r.date = new Date(r.at).toISOString().slice(0, 10);
          r.address = street(c.incident_address[i]) ?? ([c.intersection_street_1[i], c.intersection_street_2[i]].filter(Boolean).join(' and ') || 'No address given');
        }
        older.push(r);
      }
      await breathe();
    }
    if (full) older.sort((x, y) => x.at - y.at);
    return { older, since, blank, names, full };
  });
