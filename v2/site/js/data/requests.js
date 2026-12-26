// An area's requests: one file for each community district and year.
import { D0, DAY, four, join, known, places, ROOM, SEC, start, street } from './columns.js';
import { LIST, madeAt } from './list.js';
import { breathe, groupsOf, read } from './parquet.js';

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
  p.catch(() => look.forEach((g) => (g.ready = null))); // look again next time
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
/** If something went wrong, try once more. What did come stays: a newer choice may be counting it already. */
export async function fresh(spec, f) {
  try {
    return await f();
  } catch (e) {
    if (e.name === 'DataChangedError') throw e; // starting over would mix old files with new ones
    console.info('trying again:', e.message);
    return f();
  }
}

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
      N.d = Float64Array.from(t, (v, i) => (status[i] !== 'Closed' ? -1 : !c[i] || c[i] < v || c[i] > madeAt() ? -2 : (c[i] - v) / DAY));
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
