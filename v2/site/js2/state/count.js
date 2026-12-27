// Counting. Every number on the map page comes from these few lines.
import { GCOL, groupOf, OTHER } from '../piles.js';
import { LAST, ms, YEARS, yr } from './list.js';
import { NOT_CLOSED } from '../filterstate.js';
import { boroOf, canCompare, exact, off } from './pick.js';
import { fmt, mon, sum } from '../ui/dom.js';
import { view } from './state.js';

// ---- counting. Every number comes from these few lines.
/** Is this agency ticked? */
export const counted = (code) => {
  const g = groupOf(code);
  return !off.has(g) && (g !== OTHER || !view.others || view.others.has(code));
};
/** Requests (or rows of the split counts, with d = W) in months x to y that match the filters. all: 1 leaves every filter out; 'p' leaves only the
 *  problem out, 'agency' only the agencies, and 'status' only the status. */
export function ix(x, y, all, d = view.rows) {
  const every = () => true;
  const P = all === 1 || all === 'p' || !view.probs.length ? every : ((s) => (i) => s.has(d.p[i]))(new Set(view.probs.map((p) => d.problems.indexOf(p))));
  const T = all === 1 || !view.descs.length ? every : ((s) => (i) => s.has(d.t[i]) !== view.descEx)(new Set(view.descs.map((t) => d.desc.indexOf(t === '(none)' ? '' : t))));
  const open = view.status === NOT_CLOSED,
    st = d.status.indexOf(open ? 'Closed' : view.status);
  const S = all === 1 || all === 'status' || !view.status ? every : (i) => (d.s[i] === st) !== open;
  const ok = d.agencies.map((x) => all === 1 || all === 'agency' || counted(x[0]));
  const days = d.day && all !== 1 && x === view.m0 && y === view.m1 && exact(); // the exact days of a link limit the picked dates, not the chart
  const lo = view.dayFrom ?? -Infinity;
  const hi = view.dayTo ?? Infinity;
  const o = [];
  for (let i = 0; i < d.m.length; i++)
    if (d.m[i] >= x && d.m[i] <= y && (!days || (d.day[i] >= lo && d.day[i] <= hi)) && ok[d.g[i]] && P(i) && T(i) && S(i)) o.push(i);
  return o;
}
/** The same, for the place that is picked: a borough's rows are the ones of its community districts. */
export const ixHere = (x, y, all) => (view.rows ? ix(x, y, all) : ix(x, y, all, view.split).filter((i) => view.id === null || boroOf[view.split.a[i]] === view.id));
export const by = (l, k, d = view.rows) => {
  const c = new Map();
  for (const i of l) c.set(d[k][i], (c.get(d[k][i]) || 0) + (d.n ? d.n[i] : 1));
  return [...c].sort((x, y) => y[1] - x[1]);
};
/** What refresh() takes from the monthly counts, for the filters those do not have. */
export function splitCounts() {
  const o = { shade: {}, city: { nyc: ms.map(() => 0) }, boro: {}, all: { nyc: ms.map(() => 0) } },
    P = new Set(view.probs.map((p) => view.split.problems.indexOf(p))),
    add = (t, k, m, n) => ((t[k] ??= ms.map(() => 0))[m] += n),
    top = new Map(),
    was = canCompare();
  for (const i of ix(0, ms.length - 1, 'p', view.split)) {
    const cd = view.split.a[i], bo = boroOf[cd], m = view.split.m[i], n = view.split.n[i];
    o.all.nyc[m] += n;
    add(o.boro, bo, m, n);
    if (!P.size || P.has(view.split.p[i])) {
      o.city.nyc[m] += n;
      if (view.kind === 'boro') add(o.shade, bo, m, n);
      else if (view.kind === 'city' || view.kind === 'cd') add(o.shade, cd, m, n);
    }
    if (view.id !== null && bo !== view.id) continue;
    const now = m >= view.m0 && m <= view.m1, before = was && m >= view.m0 - 12 && m <= view.m1 - 12;
    if (!now && !before) continue;
    let r = top.get(view.split.p[i]);
    if (!r) top.set(view.split.p[i], (r = { p: view.split.problems[view.split.p[i]], n: 0, w: 0 }));
    if (now) r.n += n;
    if (before) r.w += n;
  }
  return [o, [...top.values()].sort((x, y) => y.n - x.n || (x.p < y.p ? -1 : 1))];
}
export const none = () => off.size === GCOL.length,
  isOpen = (i) => view.rows.status[view.rows.s[i]] !== 'Closed',
  size = (l, d) => (d.n ? l.reduce((s, i) => s + d.n[i], 0) : l.length), // how many requests these rows are
  in14 = (l) => {
    const v = l.filter((i) => view.rows.m[i] <= LAST);
    return v.length ? Math.round((v.filter((i) => view.rows.d[i] >= 0 && view.rows.d[i] <= 14).length / v.length) * 100) : null;
  };
export const med = (l) => {
  const v = l
    .map((i) => view.rows.d[i])
    .filter((x) => x >= 0)
    .sort((x, y) => x - y);
  return v.length ? (v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null;
};
export const mean = (l) => {
  const v = l.map((i) => view.rows.d[i]).filter((x) => x >= 0);
  return v.length ? sum(v) / v.length : null;
};
export const days = (x) =>
  x === null ? '–' : x < 1 ? 'under 1 day' : ((r) => `${r} day${r === 1 ? '' : 's'}`)(Math.round(x * 10) / 10);
// Has the City's name for a problem started, or stopped, inside the months compared? A stop counts only if the same later months had reports a year before.
function renamed(p, x, y) {
  const h = view.names[p];
  if (!h) return null;
  const s = [...h].sort(),
    last = s.at(-1),
    first = s[0];
  if (x >= 12 && first > ms[x - 12]) return `starts ${mon(first)}`;
  const e = ms.indexOf(last);
  if (e >= y) return null;
  for (let i = e + 1; i <= y; i++) if (i >= 12 && h.has(ms[i - 12])) return `stops ${mon(last)}`;
  return null;
}
// A percent only when last year had 50 or more; never when the City's name for the problem starts or stops.
export function change(now, prev, names = [], x = view.m0, y = view.m1) {
  const s = names.map((p) => renamed(p, x, y)).find(Boolean);
  if (s) return { broken: true, t: `the City’s name ${s}` };
  const d = now - prev;
  if (prev < 50) return { d, t: `${d < 0 ? '−' : '+'}${fmt(Math.abs(d))}` };
  const p = Math.round((d / prev) * 100);
  return { d, p: (d / prev) * 100, t: d === 0 ? 'no change' : `${d > 0 ? '▲ up' : '▼ down'} ${p === 0 ? 'under 1' : Math.abs(p)}%` };
}
export const cut = (v, x = view.m0, y = view.m1) => (v ? sum([...v.slice(x, y + 1)]) : 0);

// ---- what to know about the years picked, from the file list's own counts
export function yearNote() {
  const s = YEARS.filter((y) => y.total && y.year >= yr(view.m0) && y.year <= yr(view.m1))
    .map((y) => [y.year, (y.unlocated / y.total) * 100])
    .sort((x, y) => x[1] - y[1]);
  const one = ([y, v]) => `${v.toFixed(1)}% in ${y}`;
  return `Some requests have no map spot, so they are not counted here: ${s.length === 1 ? one(s[0]) : `from ${one(s[0])} to ${one(s.at(-1))}`}.${
    yr(view.m0) < 2023 ? ' Older requests are counted in today’s district lines, not the lines of that year.' : ''
  }`;
}
export const sumOf = (o) => {
  const v = ms.map(() => 0);
  for (const x of Object.values(o)) x.forEach((n, i) => (v[i] += n));
  return v;
};
