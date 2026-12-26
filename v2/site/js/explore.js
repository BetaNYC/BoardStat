// The explore map (#206): every kind of area on one map, big 3D columns, and four pages of tables that
// follow the same choices. explore.html has the page, mapshell.js runs its shape, data311.js reads the data.
import {
  noData, $, esc, fmt, sum, mon, day, unfinished, shell, url, linkWith, monthAt, drawBars, preloadMap, makeMap, bbox, pad, linkView, FONT, fc, pt, fit, nearest,
  ring, calm, ml, combo, chooseMany, isSheet, TILT, spot, nearNY, inView, OUTSIDE, NEAR_FT, NEAR_WORDS, NOT_KEPT,
  TOO_ROUGH, canSay, crosses, youAre, hereAt, goHere,
} from './mapshell.js';
import { towers } from './towers.js';
import * as DB from './data311.js';
import { areaAt, distanceM, inside, touches, box, toText, fromText, MAX_POINTS, FT_TO_M } from './shapes.js';
import { GROUP_AGENCIES, GROUP_LABELS, GCOL, OTHER, groupOf, groupColorExpr, circlesData, chipGroups, chipView } from './piles.js';
import { NOT_CLOSED, isIsoDate } from './filterstate.js';
import { boroughBySlug } from './place.js';
import { hoursSince, STALE_HOURS } from './lib.js';

let typeChanges = null;
const loadTypeChanges = () => (typeChanges ? Promise.resolve(typeChanges) : import('./typechanges.js').then((m) => (typeChanges = m)));

// Start downloading MapLibre and checking basemap files while the 311 file list loads.
preloadMap();

// ---- the file list decides the years and the areas
const LIST = await DB.loadList().catch(noData);
const A = LIST.areas; // { kind: { ids: { id: { label, boro, cds } }, source, release } }
const GEO = {}; // the lines of each kind of area, once loaded
const BOROS = ['Bronx', 'Brooklyn', 'Manhattan', 'Queens', 'Staten Island'];
const lines = async (k) => {
  if (!GEO[k]) {
    const g = await DB.getLines(k);
    for (const f of g.features) f.properties.id = String(f.properties.id);
    GEO[k] = g;
  }
  return GEO[k];
};
const YEARS = LIST.years.toSorted((x, y) => x.year - y.year),
  THROUGH = YEARS.at(-1).last_day,
  asOf = (y) =>
    y.source_last_updated
      ? new Date(y.source_last_updated).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
      : THROUGH,
  ASOF = asOf(YEARS.at(-1)); // a request's status is from the day the City's data was read
const ms = YEARS.flatMap((y) => {
  const o = [];
  for (let m = +y.first_day.slice(5, 7); m <= +y.last_day.slice(5, 7); m++) o.push(`${y.year}-${String(m).padStart(2, '0')}`);
  return o;
});
const PART = unfinished(THROUGH),
  LAST = ms.length - (PART ? 2 : 1),
  I0 = Math.max(0, LAST - 11),
  yr = (i) => +ms[i].slice(0, 4);
// The kinds of area: what one is called, and the word for the button that is on.
const KN = {
  city: 'Citywide',
  boro: 'borough',
  cd: 'community board',
  cc: 'council district',
  nta: 'neighborhood',
  pp: 'precinct',
  ad: 'Assembly district',
  ss: 'Senate district',
  draw: 'shape',
};
const an = (x) => `${/^[aeiou]/i.test(x) ? 'an' : 'a'} ${x}`;
// "Bay Terrace (Queens)": every neighborhood says its borough, from the City's own field. Same rule as Crash Mapper.
const label = (k, id) => {
  const x = A[k].ids[id];
  return k === 'nta' ? `${BOROS.reduce((s, b) => s.replace(new RegExp(`,\\s*${b}$`), ''), x.label)} (${x.boro})` : x.label;
};
const RAMP = ['#e3eefb', '#b5d1f2', '#7eaee3', '#4482c9', '#1a4380'];
const NOWHERE = 'Requests with no usable location are not counted, because they cannot be put in an area.';
const CAVEAT = '311 counts are reports, not problems. Closed doesn’t mean fixed.';
const ds = (k, t) => `<a href="https://data.cityofnewyork.us/d/${A[k].source}">${t}</a>`;
const SET = 'erm2-nwe9';
const SRC = `<p class="src"><b>Source:</b> <a href="https://data.cityofnewyork.us/d/${SET}">311 Service Requests from 2020 to Present</a> (NYC 311, NYC Open Data), ${day(YEARS[0].first_day)} through ${day(THROUGH)}, status as of ${day(ASOF)}, from <a href="https://data.beta.nyc/dataset/311">BetaNYC’s shared 311 files</a>. Lines: ${ds('cd', 'Community Districts')}, ${ds('cc', 'City Council')}, ${ds('nta', '2020 Neighborhood Tabulation Areas')}, ${ds('pp', 'Police Precincts')}, ${ds('ad', 'State Assembly')} and ${ds('ss', 'State Senate')} (Department of City Planning, release ${A.cd.release}), simplified. BetaNYC modified this data: requests are sorted into today’s lines by their location, problem names that differ only in capital letters are joined, and requests are counted. Not an official City report. Street map: <a href="https://protomaps.com">Protomaps</a>, from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> data. Address search: NYC Department of City Planning’s <a href="https://geosearch.planninglabs.nyc/">GeoSearch</a>; what you type is sent there.</p>`;

// ---- what is picked: a kind of area, and which one. A drawn shape keeps its own ring.
let kind = 'city',
  id = null,
  S = null, // the drawn shape: { ring, cds, has, name }
  D = null, // the area's requests, once loaded. Null for the city, a borough, or no pick: totals only
  DS = [], // what has been put together for this area: { x to y: months with everything, from lo: months to count }
  a = I0, // the first and last month picked, as places in ms
  b = LAST,
  busy = 0,
  shown = 0, // the turn (busy) that is on the page. Behind busy: something is loading, or did not load
  more = 60,
  listed = '', // what the long list was made for
  only = null, // the Requests tab shows one address: its name in piles
  onlyMore = '', // and what to add, when that address is on a district line
  CN = {},
  NAMES = {},
  TOP = [];
// The filters, as BoardStat's links have them (filterstate.js)
let probs = [],
  descs = [],
  descEx = false,
  status = '',
  from = null, // a link can start or end inside a month: the exact first and last day, else null
  to = null,
  others = null; // a link can name a few of the "Other agencies": those codes, else null for all
const off = new Set(); // the agency groups that are not ticked
let yearly = url().get('report') === 'year',
  rm = Math.min(LAST, ms.indexOf(url().get('month')));
if (rm < 0) rm = LAST; // the Report tab's own choices
const shape = () => kind === 'draw',
  picked = () => (shape() ? !!S : id !== null),
  nm = () => (S ? S.name : id === null ? 'New York City' : label(kind, id));
const cdsOf = (k, i) => A[k].ids[i].cds;
/** The first and last month this tab needs, as places in ms. */
const monthsNow = () => (ui.tab() !== 'report' ? [a, b] : yearly ? [I0, LAST] : [rm, rm]);
let deep = null; // a borough's requests are read only when someone asks: the months they asked for, else null
const asked = () => deep && monthsNow()[0] >= deep[0] && monthsNow()[1] <= deep[1];
const full = () => (shape() ? !!S : id !== null && (kind !== 'boro' || asked()) && cdsOf(kind, id).length > 0); // every request, not just totals
// A borough and the city have counts split by description, agency and status, once the data server makes them.
const SPLIT = DB.canSplit(),
  wide = () => SPLIT && !full() && (id === null || kind === 'boro'),
  finer = () => descs.length > 0 || !!status || someAgencies(); // a filter the monthly counts do not have
let W = null; // those counts, once loaded, for every community district
const boroOf = Object.fromEntries(Object.entries(A.cd.ids).map(([i, x]) => [i, x.boro])),
  yearsPicked = () => YEARS.map((y) => y.year).filter((y) => y >= yr(a) && y <= yr(b));
/** What the filters count here: requests, or the split counts. Null: only the problem filter works. */
const X = () => D ?? (wide() && W && DB.haveSplit(yearsPicked()) ? W : null);
// A borough's map shows its busiest addresses, from a small file of their own.
let B = null;
const canDot = () => kind === 'boro' && id !== null && !full() && DB.canBusy(),
  dots = () => canDot() && B?.id === id && yearsPicked().every((y) => B.ys.includes(y)),
  /** What the map draws and its cards count: every request, or a borough's busiest addresses. */
  M = () => D ?? (dots() ? B : null);
let SP = null;
const spec = () =>
  (SP ??= S
    ? { cds: S.cds, box: box(S.ring), inside: S.has }
    : { cds: cdsOf(kind, id).map(Number), where: DB.areaFilter(kind, id) }); // keeps what it has read, so it lasts as long as the pick

const endOf = (m) => `${m}-${new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate()}`;
const yearAgo = (i) => ms[i - 12] === `${yr(i) - 1}${ms[i].slice(4)}`; // false across a year the files do not have yet
const someAgencies = () => off.size > 0 || others !== null;
const exact = () => from !== null || to !== null;

// Parse the link as soon as the file list arrives, so boundaries, monthly counts, and area requests
// all download in parallel with MapLibre and the street map.
const q0 = url(),
  t0 = q0.get('tab'),
  up0 = q0.get('3d') === '1',
  r0 = fromText(q0.get('shape')),
  K = KN[q0.get('geo')] ? q0.get('geo') : 'city',
  i0 = K === 'boro' ? boroughBySlug(q0.get('id'))?.name : q0.get('id'),
  I = A[K]?.ids[i0] ? i0 : null;
fromLink(q0);

const cdP = lines('cd').catch(noData);
const areaLineP = K !== 'city' && K !== 'draw' && K !== 'cd' ? lines(K).catch(() => null) : cdP;
/** The counts a view needs (loadCounts in data311.js): of the area that is picked alone, or of every area of its kind, to shade. */
const keysFor = (k, i) => [...new Set([i !== null ? `${k}:${i}` : k === 'city' || k === 'draw' ? 'cd' : k, 'city', 'boro'])];
const initKeys = keysFor(K, I);
const initFull = K !== 'city' && K !== 'draw' && K !== 'boro' && I !== null && cdsOf(K, I).length > 0;
const initWide = SPLIT && !initFull && (I === null || K === 'boro');
const initFiner = descs.length > 0 || !!status || someAgencies();
const initCanCompare = !(initFull && exact()) && !(status && (initFull || initWide)) && a >= 12 && b <= LAST && yearAgo(a) && yearAgo(b);
const initLo = initCanCompare ? a - 12 : a;
const initYs = YEARS.map((z) => z.year).filter((z) => z >= yr(initLo) && z <= yr(b));
// The total goes first: the counts of the one area someone asked for, or of the city. It is on the screen before the map
// is (firstTotal). The addresses, and the counts of every other area, start as soon as it is in.
/** The counts of one area alone, or of the city: enough for its total. A picked problem also needs the city's, to know if its name changed. */
const firstCounts = (k, i, ys) => DB.loadCounts(ys, [i === null ? 'city' : `${k}:${i}`, ...(probs.length ? ['city'] : [])]);
const totalsIn = firstCounts(K, I, initYs).catch(() => {});
totalsIn.then(() => DB.loadCounts(initYs, initKeys)).catch(() => {});
if (probs.length) loadTypeChanges().catch(() => {});
if (initWide && initFiner) DB.loadSplit(initYs, ms).catch(() => {});
let bootReq = null,
  hears = null; // refresh() shows how much is in, once it is waiting for this
const bootNote = (done, all) => hears?.(done, all);
if (K === 'boro' && I !== null && DB.canBusy()) totalsIn.then(() => DB.loadBusy(I, yearsPicked(), ms, bootNote)).catch(() => {});
if (initFull) {
  const initSpec = { cds: cdsOf(K, I).map(Number), where: DB.areaFilter(K, I) };
  const initClosed = t0 === 'response';
  const p = totalsIn.then(() => DB.loadRequests(initSpec, a, b, ms, { closed: initClosed, note: bootNote }));
  p.catch(() => {});
  bootReq = { k: K, i: I, spec: initSpec, x: a, y: b, closed: initClosed, promise: p };
}

await Promise.all([cdP, areaLineP]);
const allCity = { coordinates: GEO.cd.features.map((f) => f.geometry.coordinates) };

const ui = shell({
  tabs: { map: true, changes: true, response: true, requests: true, report: false },
  places: GEO.cd.features
    .filter((f) => !f.properties.jia)
    .map((f) => ({ label: `${f.properties.label} (community board)`, id: f.properties.id })),
  hint: 'Type an address, or tap a district on the map.',
  months: ms,
  onDates: (x, y) => setDates(x, y),
  onTab: () => refresh(),
  onAll: () => setArea('city'),
  onFind: found,
  onNear: near,
});
$('#part').textContent = PART ? `${mon(ms.at(-1))} is not finished: the data stops at ${day(THROUGH)}.` : '';
$('#boxes').innerHTML = GROUP_LABELS.map(
  (l, i) => `<label class="k"><input type="checkbox" data-g="${i}" checked><span class="sw" style="--c:${GCOL[i]}"></span><span data-l="${i}">${l}</span><span class="n" data-n="${i}"></span></label>`,
).join('');
$('#foot').innerHTML = `<p><b>Source:</b> <a href="https://data.cityofnewyork.us/d/${SET}">311 Service Requests</a> (NYC 311, NYC Open Data), through ${day(THROUGH)}. BetaNYC modified this data. A BetaNYC project, not an official City product. <a href="about.html#map-h">About the map</a>.</p>`;
// About, Glossary, Help and What's changed come back to the map as it was left (tabs.js).
addEventListener('pagehide', () => {
  try {
    sessionStorage.setItem('boardstat-map', location.search + location.hash);
  } catch {
    /* fine: their tabs open the plain map */
  }
});
if (hoursSince(LIST.generated_at) > STALE_HOURS)
  notice(`This data was made ${Math.floor(hoursSince(LIST.generated_at) / 24)} days ago and may be out of date.`);
/** A line above the bottom strip, or above a tab's page, with a way to close it. */
function notice(html) {
  const p = $('#notice');
  p.innerHTML = `<span>${html}</span><button type="button" class="x" aria-label="Close this note">×</button>`;
  p.hidden = false;
  $('.x', p).onclick = () => ((p.hidden = true), $('#map canvas')?.focus());
}

// Shading compares areas from far away. It is full at zoom 11 and gone at 12.5, where streets start to matter.
const DOT = 1.3; // circles keep one screen size at every zoom, a third bigger than live BoardStat's
const FAR = 11,
  NEAR = 12.5,
  fade = (v, end = 0) => ['interpolate', ['linear'], ['zoom'], FAR, v, NEAR, end];
if (I !== null || K !== 'city') ui.greetOff();
const initGeo =
  K === 'draw' && r0
    ? { coordinates: [r0] }
    : K !== 'city' && K !== 'draw' && I !== null && GEO[K]
      ? (GEO[K].features.find((f) => f.properties.id === I)?.geometry ?? allCity)
      : allCity;
// ---- counting. Every number comes from these few lines.
/** Is this agency ticked? */
const counted = (code) => {
  const g = groupOf(code);
  return !off.has(g) && (g !== OTHER || !others || others.has(code));
};
/** Requests (or rows of the split counts, with d = W) in months x to y that match the filters. all: 1 leaves every filter out; 'p' leaves only the
 *  problem out, 'agency' only the agencies, and 'status' only the status. */
function ix(x, y, all, d = D) {
  const every = () => true;
  const P = all === 1 || all === 'p' || !probs.length ? every : ((s) => (i) => s.has(d.p[i]))(new Set(probs.map((p) => d.problems.indexOf(p))));
  const T = all === 1 || !descs.length ? every : ((s) => (i) => s.has(d.t[i]) !== descEx)(new Set(descs.map((t) => d.desc.indexOf(t === '(none)' ? '' : t))));
  const open = status === NOT_CLOSED,
    st = d.status.indexOf(open ? 'Closed' : status);
  const S = all === 1 || all === 'status' || !status ? every : (i) => (d.s[i] === st) !== open;
  const ok = d.agencies.map((x) => all === 1 || all === 'agency' || counted(x[0]));
  const days = d.day && all !== 1 && x === a && y === b && exact(); // the exact days of a link limit the picked dates, not the chart
  const lo = from ?? -Infinity;
  const hi = to ?? Infinity;
  const o = [];
  for (let i = 0; i < d.m.length; i++)
    if (d.m[i] >= x && d.m[i] <= y && (!days || (d.day[i] >= lo && d.day[i] <= hi)) && ok[d.g[i]] && P(i) && T(i) && S(i)) o.push(i);
  return o;
}
/** The same, for the place that is picked: a borough's rows are the ones of its community districts. */
const ixHere = (x, y, all) => (D ? ix(x, y, all) : ix(x, y, all, W).filter((i) => id === null || boroOf[W.a[i]] === id));
const by = (l, k, d = D) => {
  const c = new Map();
  for (const i of l) c.set(d[k][i], (c.get(d[k][i]) || 0) + (d.n ? d.n[i] : 1));
  return [...c].sort((x, y) => y[1] - x[1]);
};
/** What refresh() takes from the monthly counts, for the filters those do not have. */
function splitCounts() {
  const o = { shade: {}, city: { nyc: ms.map(() => 0) }, boro: {}, all: { nyc: ms.map(() => 0) } },
    P = new Set(probs.map((p) => W.problems.indexOf(p))),
    add = (t, k, m, n) => ((t[k] ??= ms.map(() => 0))[m] += n),
    top = new Map(),
    was = canCompare();
  for (const i of ix(0, ms.length - 1, 'p', W)) {
    const cd = W.a[i], bo = boroOf[cd], m = W.m[i], n = W.n[i];
    o.all.nyc[m] += n;
    add(o.boro, bo, m, n);
    if (!P.size || P.has(W.p[i])) {
      o.city.nyc[m] += n;
      if (kind === 'boro') add(o.shade, bo, m, n);
      else if (kind === 'city' || kind === 'cd') add(o.shade, cd, m, n);
    }
    if (id !== null && bo !== id) continue;
    const now = m >= a && m <= b, before = was && m >= a - 12 && m <= b - 12;
    if (!now && !before) continue;
    let r = top.get(W.p[i]);
    if (!r) top.set(W.p[i], (r = { p: W.problems[W.p[i]], n: 0, w: 0 }));
    if (now) r.n += n;
    if (before) r.w += n;
  }
  return [o, [...top.values()].sort((x, y) => y.n - x.n || (x.p < y.p ? -1 : 1))];
}
const none = () => off.size === GCOL.length,
  isOpen = (i) => D.status[D.s[i]] !== 'Closed',
  size = (l, d) => (d.n ? l.reduce((s, i) => s + d.n[i], 0) : l.length), // how many requests these rows are
  in14 = (l) => {
    const v = l.filter((i) => D.m[i] <= LAST);
    return v.length ? Math.round((v.filter((i) => D.d[i] >= 0 && D.d[i] <= 14).length / v.length) * 100) : null;
  };
const med = (l) => {
  const v = l
    .map((i) => D.d[i])
    .filter((x) => x >= 0)
    .sort((x, y) => x - y);
  return v.length ? (v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : null;
};
const mean = (l) => {
  const v = l.map((i) => D.d[i]).filter((x) => x >= 0);
  return v.length ? sum(v) / v.length : null;
};
const days = (x) =>
  x === null ? '–' : x < 1 ? 'under 1 day' : ((r) => `${r} day${r === 1 ? '' : 's'}`)(Math.round(x * 10) / 10);
// Not with a status: older requests have had longer to close. Not with a link's exact days: a month is the smallest step here.
const canCompare = () => !(full() && exact()) && !(status && (full() || wide())) && a >= 12 && b <= LAST && yearAgo(a) && yearAgo(b),
  TWO = I0 >= 12 && yearAgo(I0),
  span = (x, y) => (x === y ? mon(ms[x]) : `${mon(ms[x])} to ${mon(ms[y])}`),
  when = () => (D && exact() ? `${day(firstDay())} to ${day(lastDay())}` : span(a, b));
const firstDay = () => (from === null ? `${ms[a]}-01` : DB.dstr(from)),
  lastDay = () => (to === null ? endOf(ms[b]) : DB.dstr(to));
const usual = () => a === I0 && b === LAST && !exact();
// Has the City's name for a problem started, or stopped, inside the months compared? A stop counts only if the same later months had reports a year before.
function renamed(p, x, y) {
  const h = NAMES[p];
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
function change(now, prev, names = [], x = a, y = b) {
  const s = names.map((p) => renamed(p, x, y)).find(Boolean);
  if (s) return { broken: true, t: `the City’s name ${s}` };
  const d = now - prev;
  if (prev < 50) return { d, t: `${d < 0 ? '−' : '+'}${fmt(Math.abs(d))}` };
  const p = Math.round((d / prev) * 100);
  return { d, p: (d / prev) * 100, t: d === 0 ? 'no change' : `${d > 0 ? '▲ up' : '▼ down'} ${p === 0 ? 'under 1' : Math.abs(p)}%` };
}
const cut = (v, x = a, y = b) => (v ? sum([...v.slice(x, y + 1)]) : 0);

// ---- what to know about the years picked, from the file list's own counts
function yearNote() {
  const s = YEARS.filter((y) => y.total && y.year >= yr(a) && y.year <= yr(b))
    .map((y) => [y.year, (y.unlocated / y.total) * 100])
    .sort((x, y) => x[1] - y[1]);
  const one = ([y, v]) => `${v.toFixed(1)}% in ${y}`;
  return `Some requests have no map spot, so they are not counted here: ${s.length === 1 ? one(s[0]) : `from ${one(s[0])} to ${one(s.at(-1))}`}.${
    yr(a) < 2023 ? ' Older requests are counted in today’s district lines, not the lines of that year.' : ''
  }`;
}
// ---- when the City's name for a picked problem was first or last used (typechanges.js). Notes only: no names are joined and no count changes.
const nameNotes = (x, y) =>
  probs.length && typeChanges
    ? typeChanges.changesFor({ types: probs, agencies: X() && someAgencies() ? X().agencies.map((g) => g[0]).filter(counted) : [], descs: X() ? descs : [], descEx }, ms[x], ms[y])
    : [];
const nameBox = (l) =>
  l.length && typeChanges
    ? `<div class="flag"><b>The City’s name changed.</b> The count can start or drop there, because people may report the same thing under another name.<ul>${l.map((c) => `<li>${esc(typeChanges.changeText(c))}</li>`).join('')}</ul><span class="small"><a href="${typeChanges.NAME_CHANGES_HELP}">BoardStat’s own list</a>, made with AI help. Staff have not checked every one. Old and new names are not joined.</span></div>`
    : '';

// ---- the total, on the screen before the map is ready
/** The ticked agencies as a link has them: codes joined with |, "Other" for all the rest. Null: every agency. */
const agencyWord = () => {
  if (!someAgencies()) return null;
  const rest = off.has(OTHER) ? [] : others ? [...others] : ['Other'];
  return [...GROUP_AGENCIES.filter((_, i) => !off.has(i)), ...rest].join('|') || 'none';
};
/** The filters that are on, in words. */
const filterWords = (skip = []) =>
  [
    ...(skip.includes('problem') ? [] : probs),
    ...(X()
      ? [
          descs.length && `${descEx ? 'without' : 'only'} ${descs.join(', ')}`,
          !skip.includes('status') && status && (status === NOT_CLOSED ? 'not yet closed' : `status ${status}`),
          someAgencies() && (none() ? 'no agency' : others ? `agencies: ${agencyWord().replaceAll('|', ', ')}` : `${GCOL.length - off.size} of ${GCOL.length} agency groups`),
        ]
      : []),
  ].filter(Boolean);
/** What a link asked for that totals cannot show. */
const unused = () => !D && (wide() ? exact() && 'Totals here are for full months.' : (finer() || exact()) && 'Totals here are for full months and every description, status and agency.');
/** Only the monthly counts are needed for the total: no filter is on that they do not have. */
const plainCounts = () => !shape() && !finer() && !exact();
/** The total and its change (c: from change(), or null). k and i: the kind of area and which one. late: the year before is still loading. */
const totalHtml = (n, c, k = kind, i = id, late = false) =>
  `<b>${fmt(n)}</b> requests${c ? ` <strong>${c.broken ? '' : c.t.replace(/^[▲▼]/, '<span aria-hidden="true">$&</span>')}</strong>` : ''} <span class="small">${when()}. ${S ? 'Inside your shape. ' : i !== null ? `${esc(label(k, i))}. ` : k !== 'city' ? 'All of New York City. ' : ''}${c && !c.broken ? '<span class="more">Change is from a year before. </span>' : ''}${late ? 'Loading the year before… <span class="loading"></span> ' : ''}${c?.broken ? `Not compared: ${c.t}. ` : ''}${b > LAST ? `${mon(ms.at(-1))} is not finished. ` : ''}${unused() ? `${unused()} ` : ''}${i === null && !S ? '<span class="more">Requests with no usable location are not counted.</span>' : ''}</span>${filterWords().length ? `<span class="small"><strong>${esc(filterWords().join('; '))}</strong></span>` : ''}`;
/** Put the total and its change on the screen, from firstCounts alone. The rest of the page comes when it can. */
function firstTotal(k, i) {
  const v = DB.monthsBy(i === null ? 'city' : k, probs, ms)[i ?? 'nyc'];
  if (!v) return;
  NAMES = DB.problemMonths();
  const n = cut(v);
  $('#total').innerHTML = `${totalHtml(n, canCompare() ? change(n, cut(v, a - 12, b - 12), probs) : null, k, i)} <span class="small">Loading the rest… <span class="loading"></span></span>`;
}
totalsIn.then(() => !shown && K !== 'draw' && plainCounts() && firstTotal(K, I)); // else refresh() is already there, or has to say it

const initView = linkView(q0, up0);
const map = await makeMap(
  'Map of 311 requests. Press Enter for the address, or the area, nearest the middle. The boundary list and the other tabs hold the same numbers as text.',
  { bounds: bbox(initGeo), padding: pad(), ...(K === 'draw' && r0 ? { maxZoom: 17 } : {}), ...initView },
);
if (initView.center) {
  const cam = map.cameraForBounds(bbox(initGeo), {
    padding: pad(),
    pitch: initView.pitch,
    bearing: initView.bearing,
    ...(K === 'draw' && r0 ? { maxZoom: 17 } : {}),
  });
  if (cam) map.home = { center: ml.LngLat.convert(cam.center), zoom: cam.zoom };
} else map.home = { center: map.getCenter(), zoom: map.getZoom() };
map.addSource('cd', { type: 'geojson', data: GEO.cd });
map.addLayer({ id: 'cd', type: 'fill', source: 'cd', paint: { 'fill-color': '#ccc', 'fill-opacity': 0 } }, map.labels);
map.addLayer({ id: 'cd-line', type: 'line', source: 'cd', paint: { 'line-color': '#000', 'line-width': 1.2 } }); // black: white got lost in the white roads
map.addLayer({
  id: 'cd-on',
  type: 'line',
  source: 'cd',
  filter: ['==', ['get', 'id'], ''],
  paint: { 'line-color': '#c2410c', 'line-width': 4 },
});
map.addSource('shape', { type: 'geojson', data: fc([]) }); // the drawn shape
map.addLayer({
  id: 'shape',
  type: 'fill',
  source: 'shape',
  filter: ['==', ['geometry-type'], 'Polygon'],
  paint: { 'fill-color': '#2359a8', 'fill-opacity': 0.08 },
});
map.addLayer({ id: 'shape-line', type: 'line', source: 'shape', paint: { 'line-color': '#2359a8', 'line-width': 4 } });
map.addSource('q', { type: 'geojson', data: fc([]) });
// Far out, the biggest circles go on top. Close in, the small ones do, so they can still be tapped.
map.addLayer({
  id: 'q',
  type: 'circle',
  source: 'q',
  layout: { 'circle-sort-key': ['step', ['zoom'], ['get', 'n'], 14.5, ['*', -1, ['get', 'n']]] },
  paint: {
    'circle-radius': ['*', DOT, ['get', 'r']],
    'circle-color': groupColorExpr('dom', GCOL),
    'circle-opacity': 0.82,
    'circle-stroke-color': '#fff',
    'circle-stroke-width': 0.6,
  },
});
map.addLayer({
  id: 'q-n',
  type: 'symbol',
  source: 'q',
  minzoom: 13,
  filter: ['>=', ['get', 'n'], 100],
  layout: { 'text-field': ['to-string', ['get', 'n']], 'text-font': FONT, 'text-size': 11 },
  paint: { 'text-color': '#1f2937', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
});
// 3D columns: one size on the screen, whatever the zoom
const TW = towers(map, {
  colors: GCOL,
  name: (i) => `${fmt(piles[i].n)} requests at ${piles[i].at[0]}`,
  open: (i) => M() && openPile(i),
  pressed: () => {
    columns();
    bar();
  },
});
map.addLayer(TW.layer);
map.addLayer({
  id: 'pts',
  type: 'circle',
  source: 'shape',
  filter: ['==', ['geometry-type'], 'Point'],
  paint: {
    'circle-radius': ['case', ['get', 'first'], 9, 6],
    'circle-color': ['case', ['get', 'first'], '#fff', '#2359a8'],
    'circle-stroke-color': '#2359a8',
    'circle-stroke-width': 3,
  },
});
ring(map, null);

let piles = [],
  tall = 'flat',
  built = null,
  fitted = null, // the area whose tallest column the map has made room for
  shaded = false,
  was = false;
function columns() {
  tall = chipView(map.getPitch(), tall);
  const up = tall === '3d',
    far = map.getZoom() < NEAR - 0.2;
  $('#tilt').setAttribute('aria-pressed', up);
  if (up !== was) {
    was = up;
    bar();
  }
  if (up && built !== piles) {
    // A borough is seen from far away, where only the tops show: its main agency goes on top.
    const top = (c) => ((g) => (kind === 'boro' ? [...c.filter((x) => x !== g), ...c.filter((x) => x === g)] : c));
    TW.set(piles.map((p) => ({ x: p.x, y: p.y, n: p.n, c: top(chipGroups(p.c, Infinity))(p.c.indexOf(Math.max(...p.c))) })));
    built = piles;
  }
  // Make room for the tallest column once for each area, not again when more months or a filter come in.
  if (!up) fitted = null;
  const fit = up && ready && piles.length > 0 && fitted !== kind + id;
  if (fit) fitted = kind + id;
  TW.show(up, fit);
  for (const l of ['q', 'q-n']) map.setLayoutProperty(l, 'visibility', up ? 'none' : 'visible');
  map.setPaintProperty('cd', 'fill-opacity', shaded && !up ? fade(0.72) : 0); // no shading in 3D, only outlines
  const w = $('#what');
  if (w) w.textContent = `${up ? TW.words('request') : 'One circle is one address. Bigger is more.'}${D ? '' : ` Only addresses with ${DB.atLeast()} or more requests in a year.`}`;
  const k = $('#ramp');
  if (k) {
    k.hidden = up || !far;
    $('#toofar').hidden = up || far;
  }
  if ($('#noshade')) $('#noshade').hidden = up;
  if ($('#tap')) $('#tap').textContent = `Tap ${kind === 'city' ? 'a district' : an(KN[kind])}${up && (kind !== 'boro' || DB.canBusy()) ? ' to see its columns' : ''}.`;
}
map.on('zoom', () => {
  const k = $('#ramp');
  if (k && tall !== '3d' && k.hidden === map.getZoom() < NEAR - 0.2) columns();
});
map.on('pitch', columns);
$('#tilt').onclick = () => {
  const up = map.getPitch() < 10;
  map.easeTo({ pitch: up ? TILT[0] : 0, bearing: up ? TILT[1] : 0, duration: calm ? 0 : 900 });
};

/** name: how the link finds this card again (see reopen). */
const showAt = (c, html, z, name) => {
  card = name;
  ui.showCard(html, () => {
    card = null;
    ring(map, null);
    bar();
  });
  ring(map, c, z);
  bar();
};
const pileName = (i) => `311:${piles[i].at[3].replaceAll('|', ':')}`,
  openPile = (i, z) => showAt([piles[i].x, piles[i].y], pileCard(i), z, pileName(i));
function pileCard(i) {
  const p = piles[i],
    d = M(),
    addr = p.at[0];
  return `<h2>${esc(addr)}</h2><p><b>${fmt(p.n)}</b> request${p.n === 1 ? '' : 's'}, ${when()}. ${fmt(size(p.l.filter((x) => d.status[d.s[x]] !== 'Closed'), d))} not yet closed.</p><table><tbody>${by(p.l, 'p', d)
    .slice(0, 5)
    .map(([q, n]) => `<tr><td>${esc(d.problems[q])}</td><td class="n">${fmt(n)}</td></tr>`)
    .join('')}</tbody></table><button class="go" data-only="${esc(p.at[3])}">See each request here</button><p class="small">One person can report many times.</p>`;
}
/** The way to every request of a whole borough. It is a big download, so it says how big first. */
const deepButton = () => {
  const { x, y, lo } = need(),
    cds = cdsOf(kind, id);
  return `<button type="button" class="go" data-deep>Read every request (about ${Math.ceil((DB.sizeOf(cds, x, y, ms) + (lo < x ? DB.sizeOf(cds, lo, x - 1, ms) / 2 : 0)) / 1e6)} MB)</button>`; // the year before is only counted
};
function areaCard() {
  // an area with totals only
  if (id && !cdsOf(kind, id).length) return `<h2>${esc(nm())}</h2><p><b>No reports here</b> in these files.</p>`;
  const cmp = canCompare(),
    l = TOP.filter((r) => !probs.length || probs.includes(r.p)),
    n = sum(l.map((r) => r.n)),
    p = sum(l.map((r) => r.w));
  return `<h2>${esc(nm())}</h2><p><b>${fmt(n)}</b> requests, ${span(a, b)}${cmp ? `, ${change(n, p, probs).t} from a year before` : ''}${filterWords().length ? ` (${esc(filterWords().join('; '))})` : ''}.</p><table><tbody>${l
    .slice(0, 5)
    .map((t) => `<tr><td>${esc(t.p)}</td><td class="n">${fmt(t.n)}</td></tr>`)
    .join('')}</tbody></table><p class="small">${unused() ? `${unused()} ` : ''}${canDot() ? `The map shows addresses with ${DB.atLeast()} or more requests in a year. ` : ''}Pick a smaller area to see every address${kind === 'boro' && id ? ', or read the whole borough. On a phone, a smaller area works better' : ''}.</p>${kind === 'boro' && id ? deepButton() : ''}`;
}
$('#card').addEventListener('click', (e) => {
  const p = e.target.closest('[data-pile]');
  if (p) return openPile(+p.dataset.pile);
  const o = e.target.closest('[data-only]');
  if (o) return onlyHere(o.dataset.only);
  const c = e.target.closest('[data-copy]');
  if (c)
    copyLink()
      .then(
        () => 'Link copied. Anyone with it can see this address.',
        () => 'This browser did not let us copy.',
      )
      .then((t) => (c.nextElementSibling.textContent = t));
});
/** The Requests tab, for one address. From a borough's map it goes to that address's community district first. */
async function onlyHere(key) {
  const taps = ui.taps();
  let more = '';
  if (!D) {
    // The dot's place is rounded, so next to a line it can be on the wrong side: try each district it touches until the count is the same.
    const p = piles.find((x) => x.at[3] === key);
    if (!p) return;
    const e = 0.00006,
      cds = cdsAt([[p.x - e, p.y - e], [p.x + e, p.y - e], [p.x + e, p.y + e], [p.x - e, p.y + e]]).map(String),
      here = areaAt(p.x, p.y, GEO.cd),
      count = () => piles.find((x) => x.at[3] === key)?.n ?? 0;
    let best = null,
      most = 0;
    for (const cd of cds.sort((x, y) => (y === here) - (x === here))) {
      if (!(await showArea('cd', cd)) || !D) return;
      if (count() > most) [best, most] = [cd, count()];
      if (most === p.n) break;
    }
    if (!best) return;
    if (best !== id && (!(await showArea('cd', best)) || !D)) return;
    if (most < p.n && !exact()) more = `Another ${fmt(p.n - most)} at this address ${p.n - most === 1 ? 'is' : 'are'} across the district line.`;
  }
  if (taps !== ui.taps()) return; // someone has picked another tab since
  only = key;
  onlyMore = more;
  ui.setTab('requests');
  PG.focus({ preventScroll: true });
}
const pileAt = (e) =>
  tall === '3d'
    ? TW.hit(e.point.x, e.point.y, matchMedia('(pointer:coarse)').matches ? 14 : 3)
    : (nearest(map, e, ['q'])?.properties.p ?? -1);
map.on('click', (e) => {
  const at = [e.lngLat.lng, e.lngLat.lat];
  if (pen) return addPoint(at, e);
  const i0 = M() ? pileAt(e) : -1;
  if (i0 >= 0) return openPile(i0);
  if (kind === 'draw') return;
  const k = kind === 'city' ? 'cd' : kind,
    i = areaAt(...at, GEO[k]);
  if (i && (i !== id || !M())) setArea(k, i);
});
// By keyboard, Enter does what a tap in the middle of the map does, at the nearest address.
map.getCanvas().addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const c = map.getCenter();
  if (pen) return addPoint([c.lng, c.lat]);
  if (M()) {
    const m = map.project(c),
      away = (p) => { const q = map.project([p.x, p.y]); return (q.x - m.x) ** 2 + (q.y - m.y) ** 2; };
    const i = piles.reduce((best, p, j) => (best < 0 || away(p) < away(piles[best]) ? j : best), -1);
    if (i >= 0) openPile(i);
    if (i >= 0) $('#card').focus({ preventScroll: true });
  } else if (!shape()) {
    const k = kind === 'city' ? 'cd' : kind,
      i = areaAt(c.lng, c.lat, GEO[k]);
    if (i) setArea(k, i);
  }
});
map.on('mousemove', (e) => {
  map.getCanvas().style.cursor = pen
    ? 'crosshair'
    : (M() && pileAt(e) >= 0) || (!M() && !shape() && map.queryRenderedFeatures(e.point, { layers: ['cd'] }).length)
      ? 'pointer'
      : '';
});

let pin,
  search = 0;
/** Show this area, and wait for its requests. False: someone has picked something else since. */
async function showArea(k, want) {
  const n = ++search;
  if (k !== kind || want !== id) await setArea(k, want, false);
  else if (full() && !(D && covers(D, need(), a))) await refresh();
  return n === search && k === kind && want === id;
}
async function found(o) {
  if (o.id) return setArea('cd', o.id);
  const i = areaAt(o.lon, o.lat, GEO.cd);
  if (ui.tab() !== 'map') ui.setTab('map');
  const here = kind !== 'cd' && !shape() && kind !== 'city' ? areaAt(o.lon, o.lat, GEO[kind]) : null,
    k = here ? kind : 'cd',
    want = here ?? i; // stay with the kind of area that is on
  if (want && !(await showArea(k, want))) return;
  address(o, !want);
}
/** An address someone looked up: a pin, and what is there. */
function address(o, outside, z) {
  (map.typed ??= []).push([o.lon, o.lat]);
  pin?.remove();
  pin = new ml.Marker({ color: '#c2410c' }).setLngLat([o.lon, o.lat]).addTo(map);
  const show = (html, far) =>
    showAt(
      [o.lon, o.lat],
      `${html}<button class="go" data-copy>Copy a link to this address</button><p class="small" role="status">What you looked up stays out of the link until you press this.</p>`,
      z ?? far,
      `at:${o.lon},${o.lat}:${o.label}`,
    );
  if (outside) return show(`<h2>${esc(o.label)}</h2><p>This spot is outside every community district.</p>`, 14);
  if (!D) return show(`<p><b>${esc(o.label)}</b> is in:</p>${areaCard()}`, 14);
  let best = -1,
    m = 25;
  piles.forEach((p, j) => {
    const d = distanceM(o.lon, o.lat, p.x, p.y);
    if (d <= m && /^\d/.test(p.at[0])) {
      m = d;
      best = j;
    }
  });
  show(
    `<p><b>${esc(o.label)}</b> is in <b>${esc(nm())}</b>.</p>` +
      (best >= 0
        ? `<p class="small">Closest address with requests:</p>${pileCard(best)}`
        : `<p>No requests at this address, ${when()}${probs.length ? `, for ${esc(probs.join(', '))}` : ''}.</p>`),
    16.5,
  );
}
/** Near me. It stays with the kind of small area that is on, or goes to the community district. Nothing here goes in the link: the card has no name, and spot() leaves the place out. */
async function near(o) {
  const cd = areaAt(o.lon, o.lat, GEO.cd);
  if (!cd) return OUTSIDE;
  const mine = ['city', 'boro', 'cd', 'draw'].includes(kind) ? null : areaAt(o.lon, o.lat, GEO[kind]),
    k = mine ? kind : 'cd',
    want = mine ?? cd;
  if (ui.tab() !== 'map') ui.setTab('map');
  if (!(await showArea(k, want))) return;
  if (full() && !D) return 'This area’s requests did not load. Try again.';
  const f = GEO[kind].features.find((x) => x.properties.id === id),
    l = piles
      .map((p, i) => ({ p, i, m: distanceM(o.lon, o.lat, p.x, p.y) }))
      .filter((x) => x.m <= NEAR_FT * FT_TO_M)
      .sort((x, y) => y.p.n - x.p.n),
    all = l.flatMap((x) => x.p.l);
  const body = !D
    ? areaCard().replace(/^<h2>.*?<\/h2>/, '')
    : !canSay(o)
      ? TOO_ROUGH
      : `<p>${NEAR_WORDS}, ${when()}:</p><p><b>${fmt(all.length)}</b> 311 request${all.length === 1 ? '' : 's'}${filterWords().length ? ` (${esc(filterWords().join('; '))})` : ''}</p>${
          all.length
            ? `<table><tbody>${by(all, 'p')
                .slice(0, 5)
                .map(([q, n]) => `<tr><td>${esc(D.problems[q])}</td><td class="n">${fmt(n)}</td></tr>`)
                .join('')}</tbody></table><h3>Addresses with the most</h3><ul class="near">${l
                .slice(0, 3)
                .map(
                  (x) =>
                    `<li><button class="lk" data-pile="${x.i}">${esc(x.p.at[0])}</button><span class="small">${fmt(x.p.n)} request${x.p.n === 1 ? '' : 's'}</span></li>`,
                )
                .join('')}</ul><p class="small">One person can report many times.</p>`
            : ''
        }${crosses(o, NEAR_FT, f) ? `<p class="small">You are near the edge of ${esc(nm())}. Only requests inside it are counted.</p>` : ''}`;
  pin?.remove();
  card = null;
  ring(map, null);
  ui.showCard(youAre(o, nm(), f) + body + NOT_KEPT);
  pin = hereAt(map, o);
  goHere(map, o);
  bar();
}
/** Open the card a link names. If its requests are gone or filtered out, or it is not in this area, nothing opens. */
function reopen(name) {
  if (!name.startsWith('at:')) {
    const i = piles.findIndex((_, j) => pileName(j) === name);
    if (i >= 0) openPile(i, inView(map, [piles[i].x, piles[i].y]));
    return;
  }
  const [, at, ...t] = name.split(':'),
    [lon, lat] = at.split(',').map(Number);
  if (!nearNY(lon, lat) || shape()) return;
  const i = areaAt(lon, lat, GEO[kind === 'city' ? 'cd' : kind]),
    outside = !i && !areaAt(lon, lat, GEO.cd);
  if (outside || (i && i === id)) address({ lon, lat, label: t.join(':') || 'This spot' }, outside, inView(map, [lon, lat]));
}

// ---- picking an area
/** The address bar carries the area, every filter, where the map is and the open card, so it can be copied and
 *  sent. Filters use the words of BoardStat's other pages. What is at its usual setting is left out.
 *  A drawn shape (#178) and an address someone typed stay out, and so does the place on the map that would give
 *  them away, until "Copy a link" is pressed. */
let ready = false, // the address bar stays as the link had it until the page has read it
  card = null; // the open card's name in the link
function bar() {
  if (!ready) return;
  const up = tall === '3d',
    area = !shape() && kind !== 'city',
    at = map.isMoving() ? {} : spot(map, up), // never a point on the way: moveend writes where it stops
    typed = card?.startsWith('at:');
  url({
    shape: null,
    geo: area ? kind : null,
    id: !area ? null : kind === 'boro' && id ? boroughBySlug(id).slug : id,
    start: usual() ? null : firstDay(),
    end: usual() ? null : lastDay(),
    type: probs.join('|') || null,
    desc: descs.join('|') || null,
    descx: descs.length && descEx ? '1' : null,
    status: status || null,
    agency: agencyWord(),
    '3d': up ? '1' : null,
    disks: up && !TW.whole ? '1' : null,
    ...at,
    card,
    ...((shape() || typed) && { v: null, card: null }),
  });
}
map.on('moveend', bar);
const copyLink = (ch) => navigator.clipboard.writeText(linkWith({ v: spot(map, tall === '3d', true).v, card, ...ch }));
/** Read the filters from a link. Anything this map does not know keeps its usual setting. */
function fromLink(q) {
  // This page writes both dates or neither. A link with one of them is from another BoardStat page, where the
  // other one means "from a year ago" or "to today".
  const s = q.get('start'),
    e = q.get('end'),
    y = monthAt(ms, e, s ? ms.length - 1 : LAST, true),
    x = monthAt(ms, s, e ? Math.max(0, Math.min(ms.length - 13, y - 11)) : I0); // an early end: the 12 months up to it
  if (x <= y && !(isIsoDate(s) && isIsoDate(e) && s > e)) takeDays(s, e, x, y);
  if (isIsoDate(s) && s < YEARS[0].first_day) {
    notice(`This link asks for 311 from ${day(s)}. This map starts in ${mon(ms[0])}.`);
  }
  const several = (k) => (q.get(k) ?? '').split('|').filter(Boolean);
  probs = [...new Set(several('type').map(DB.problemName))];
  descs = several('desc');
  descEx = q.get('descx') === '1';
  status = q.get('status') ?? '';
  const codes = several('agency');
  if (!codes.length) return;
  const rest = codes.filter((c) => groupOf(c) === OTHER && c !== 'none');
  GROUP_AGENCIES.forEach((c, i) => codes.includes(c) || off.add(i));
  if (!rest.length) off.add(OTHER);
  else if (!rest.includes('Other')) others = new Set(rest);
}
/** Make the panel's boxes match the filters. */
function showFilters() {
  problemBox.set(probs);
  descBox.set(descs);
  $('#descx').checked = descEx;
  $('#descx').closest('label').hidden = !descs.length;
  for (const c of document.querySelectorAll('[data-g]')) c.checked = !off.has(+c.dataset.g);
  const names = new Map(X()?.agencies);
  agencyBox.set((named || others) && !none() ? agencyWord().split('|').map((g) => (names.get(g) ? `${g}: ${names.get(g)}` : g)) : []);
  $(`[data-l="${OTHER}"]`).textContent = others ? `Only ${[...others].join(', ')}` : GROUP_LABELS[OTHER];
}
const toArea = (o) =>
  fit(
    map,
    S ? { coordinates: [S.ring] } : id === null ? allCity : GEO[kind].features.find((f) => f.properties.id === id).geometry,
    { ...(S && { maxZoom: 17 }), ...o },
  );
async function setArea(k, i = null, zoom = true, showAreaCard = zoom) {
  const n = ++busy;
  stopPen();
  ui.closeCard();
  pin?.remove();
  pin = null;
  const same = k === kind;
  if (shape()) (map.typed ??= []).push(map.getCenter().toArray(), ...(S?.ring ?? [])); // where someone drew stays out of the link after they leave it
  kind = k;
  id = i;
  S = null;
  D = null;
  DS = [];
  SP = bootReq && bootReq.k === k && bootReq.i === i ? bootReq.spec : null;
  OLD = {};
  more = 60;
  deep = only = null;
  bar();
  if (i !== null || k !== 'city') ui.greetOff();
  chooser(same && i !== null);
  ui.where(nm(), picked() && 'All of NYC');
  map.getSource('shape').setData(fc([]));
  if (!shape()) {
    const g = await lines(k === 'city' ? 'cd' : k);
    if (kind !== k || id !== i) return;
    map.getSource('cd').setData(g); // even when the dates or a filter have changed since: the area is still this one
  }
  if (kind !== k || id !== i) return;
  if (zoom && !shape()) toArea();
  if (n !== busy) return;
  await refresh();
  if (n + 1 === busy && i !== null && !D && showAreaCard && ui.tab() === 'map' && !(isSheet() && canDot())) ui.showCard(areaCard()); // on a phone the card would hide a borough's dots, and the strip has the total
}
const say = (t) => {
  const el = $('#picksay');
  if (el) el.textContent = t;
  if ($('#panel').hidden) ui.showCard(`<p>${t}</p>`);
};
function chooser(keep) {
  // the box under the boundary buttons: type a name, or pick from the list
  document.querySelectorAll('[data-kind]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.kind === kind));
  ui.value('bound', kind === 'city' ? KN.city : picked() ? nm() : `Pick ${an(KN[kind])}`);
  const box = $('#choose');
  if (keep && box.contains(document.activeElement)) return;
  box.replaceChildren();
  if (kind === 'city') return;
  if (kind === 'draw') {
    box.innerHTML = `<p id="picksay" role="status">${S ? 'Showing requests inside your shape.' : ''}</p><button class="go" data-pen>${S ? 'Draw again' : 'Start drawing'}</button>${S ? '<button class="go" data-copy>Copy a link to this shape</button><p class="small">Your shape stays out of the page address until you copy a link.</p>' : ''}`;
    return;
  }
  const fs = GEO[kind]?.features;
  if (!fs) return lines(kind).then(() => chooser());
  box.append(
    combo({
      id: 'area',
      label: `Type or pick ${an(KN[kind])}`,
      placeholder: 'Type a name or number, or pick',
      value: id === null ? '' : nm(),
      options: () =>
        fs
          .map((f) => ({ id: f.properties.id, label: label(kind, f.properties.id) }))
          .sort((x, y) => (kind === 'nta' ? x.label.localeCompare(y.label) : 0)),
      onPick: (i) => setArea(kind, i),
    }),
  );
}
$('#bound').addEventListener('click', (e) => {
  const x = e.target.closest('button');
  if (!x) return;
  const d = x.dataset;
  if (d.kind) {
    const on = d.kind;
    setArea(on).then(() => {
      if (on === 'draw' && kind === 'draw') startPen();
      else if (kind === on && on !== 'city') $('#choose').scrollIntoView({ block: 'nearest' });
    });
  }
  if ('pen' in d) startPen();
  if ('copy' in d)
    copyLink({ geo: kind, shape: toText(S.ring) }).then(
      () => say('Link copied. Anyone with it can see this place.'),
      () => say('This browser did not let us copy.'),
    );
});

const cdsAt = (r) => GEO.cd.features.filter((f) => touches(r, f.geometry)).map((f) => +f.properties.id);
async function useShape(s) {
  ++busy;
  ui.closeCard();
  pin?.remove();
  pin = null;
  kind = 'draw';
  id = null;
  S = s;
  D = null;
  DS = [];
  SP = null;
  OLD = {};
  more = 60;
  deep = only = null;
  bar();
  ui.greetOff();
  chooser();
  ui.where(s.name, 'All of NYC');
  const g = { type: 'Polygon', coordinates: [[...s.ring, s.ring[0]]] };
  map.getSource('cd').setData(GEO.cd);
  map.getSource('shape').setData(fc([{ type: 'Feature', properties: {}, geometry: g }]));
  toArea();
  await refresh();
}

// ---- Custom: draw a shape. Click or tap, or move the map with the arrow keys and add points at the +.
let pen = null;
function startPen() {
  stopPen();
  ui.closeCard();
  if (ui.tab() !== 'map') ui.setTab('map');
  if (S) setArea('draw');
  pen = [];
  ui.greetOff();
  if (isSheet() || $('#stage').clientWidth < 640) ui.open(false, false);
  map.doubleClickZoom.disable();
  document.body.classList.add('drawing');
  $('#pen').hidden = $('#aim').hidden = false;
  drawPen();
  $('#pen').focus({ preventScroll: true });
}
function stopPen() {
  if (!pen) return;
  pen = null;
  document.body.classList.remove('drawing');
  $('#pen').hidden = $('#aim').hidden = true;
  map.getSource('shape').setData(fc([]));
  setTimeout(() => map.doubleClickZoom.enable(), 400);
}
function drawPen(t) {
  const n = pen.length;
  $('#pensay').textContent =
    t ??
    (n === 0
      ? 'Click the map to add points around a place.'
      : n < 3
        ? `${n} point${n === 1 ? '' : 's'}. Add ${3 - n} more.`
        : `${n} points. Click the first point or Finish.`);
  $('#pundo').disabled = !n;
  $('#pdone').disabled = n < 3;
  map
    .getSource('shape')
    .setData(
      fc([
        ...(n > 1
          ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: n > 2 ? [...pen, pen[0]] : pen } }]
          : []),
        ...pen.map((p, i) => pt(p, { first: i === 0 })),
      ]),
    );
}
function addPoint(p, e) {
  if (e && pen.length) {
    const near = (q) => {
      const z = map.project(q);
      return Math.hypot(z.x - e.point.x, z.y - e.point.y) < (matchMedia('(pointer:coarse)').matches ? 20 : 11);
    };
    if (pen.length > 2 && near(pen[0])) return endPen();
    if (near(pen.at(-1))) return;
  } // the second click of a double click adds nothing
  if (pen.length >= MAX_POINTS) return drawPen(`${MAX_POINTS} points is the most. Finish, or undo one.`);
  pen.push(p);
  drawPen();
}
function endPen() {
  if (!pen || pen.length < 3) return;
  const r = pen,
    cds = cdsAt(r);
  if (!cds.length) return drawPen('That shape is outside every community district. Undo, or cancel and try again.');
  if (cds.length > 4) return drawPen(`That shape touches ${cds.length} community districts. Draw one that touches 4 or fewer.`);
  stopPen();
  return useShape({ ring: r, cds, has: (p) => inside(p, r), name: 'Your shape' }).then(() =>
    $('#fold').focus({ preventScroll: true }),
  );
}
map.on('dblclick', (e) => {
  if (pen) {
    e.preventDefault();
    endPen();
  }
});
$('#pmid').onclick = () => {
  const c = map.getCenter();
  addPoint([c.lng, c.lat]);
};
$('#pundo').onclick = () => {
  pen.pop();
  drawPen();
};
$('#pdone').onclick = endPen;
const quitPen = () => {
  stopPen();
  setArea('city');
  $('#panel').hidden ? $('#open').focus() : $('[data-kind=draw]').focus();
};
$('#pstop').onclick = quitPen;
addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && pen) {
      e.preventDefault();
      quitPen();
    }
  },
  true,
);

const problemBox = chooseMany({
  box: $('#prob'),
  id: 'problem',
  label: 'Problem',
  noun: 'problem',
  options: () => (D ? D.problems : X() ? by(ixHere(0, ms.length - 1, 1), 'p', W).map(([p]) => W.problems[p]) : TOP.map((r) => r.p)),
  onChange: (list) => {
    probs = list;
    ui.closeCard();
    refresh();
  },
});
const descBox = chooseMany({
  box: $('#desc'),
  id: 'description',
  label: 'Description',
  noun: 'description',
  // the descriptions used for the picked problems, most used first
  options: () => {
    const d = X(),
      t = new Set(probs.map((p) => d.problems.indexOf(p)));
    return by(ixHere(0, ms.length - 1, 1).filter((i) => !t.size || t.has(d.p[i])), 't', d).map(([x]) => d.desc[x] || '(none)');
  },
  onChange: (list) => {
    descs = list;
    pickedNew();
  },
});
let named = false; // the agencies were picked by name, so the box says which
// "DOE: Department of Education". Only some places have the full names, so the code alone is enough.
const agencyBox = chooseMany({
  box: $('#byname'),
  id: 'agency',
  label: 'One agency by name',
  noun: 'agency',
  nouns: 'agencies',
  options: () => X().agencies.map(([g, n]) => (n ? `${g}: ${n}` : g)).sort(),
  onChange: (list) => {
    const codes = list.map((x) => x.split(':')[0]);
    off.clear();
    others = null;
    named = codes.length > 0;
    if (codes.length) {
      GROUP_AGENCIES.forEach((c, i) => codes.includes(c) || off.add(i));
      const rest = codes.filter((c) => groupOf(c) === OTHER);
      rest.length ? (others = new Set(rest)) : off.add(OTHER);
    }
    pickedNew();
  },
});
/** A filter changed that needs no new data. */
const pickedNew = () => {
  ui.closeCard();
  showFilters();
  refresh(); // not render(): without a status, the year before can be compared, and may not be loaded yet
};
$('#descx').onchange = (e) => {
  descEx = e.target.checked;
  pickedNew();
};
$('#status').onchange = (e) => {
  status = e.target.value;
  pickedNew();
};
const setDates = (x, y) => {
  a = x;
  b = y;
  from = to = null; // the menus and the chart pick whole months
  ui.closeCard();
  refresh();
};
/** Take a first and last day, or null for an end that is left open. x and y: the months to use then. */
function takeDays(s, e, x, y) {
  a = x;
  b = y;
  from = to = null;
  if (isIsoDate(s) && s > `${ms[a]}-01`) from = DB.dayNumber(s);
  if (isIsoDate(e) && e < endOf(ms[b]) && e < THROUGH) to = DB.dayNumber(e);
}
const D0 = $('#day0'),
  D1 = $('#day1');
function showDays() {
  D0.min = D1.min = YEARS[0].first_day;
  D0.max = D1.max = THROUGH;
  D0.value = firstDay();
  D1.value = lastDay() < THROUGH ? lastDay() : THROUGH;
  $('#exactly').hidden = !full();
}
D0.onchange = D1.onchange = (ev) => {
  let s = D0.value,
    e = D1.value;
  if (!D0.validity.valid || !D1.validity.valid || !s || !e) return; // still typing, or outside the data
  if (s > e) ev.target === D0 ? (e = s) : (s = e); // the other end follows, as the menus do
  takeDays(s, e, monthAt(ms, s, a), monthAt(ms, e, b, true));
  ui.closeCard();
  refresh();
};
$('#y12').onclick = () => setDates(I0, LAST);
const every = (on) => {
  off.clear();
  others = null;
  named = false;
  if (!on) GCOL.forEach((_, i) => off.add(i));
  pickedNew();
};
$('#ag').addEventListener('click', (e) => {
  const x = e.target.closest('[data-every]');
  if (x) every(x.dataset.every === '1');
});
$('#ag').addEventListener('change', (e) => {
  const g = +e.target.dataset.g;
  e.target.checked ? off.delete(g) : off.add(g);
  if (g === OTHER) others = null;
  named = false;
  pickedNew();
});

// ---- loading: only the months, columns and kinds of area these choices need. Most phones are on a slow connection.
let OLD = {},
  last = '',
  drawn = null; // what the map shows now, so it is not made again when only the words change
/** Months x to y with everything, and from lo to count (the year before). closed: with closing dates. */
function need() {
  const t = ui.tab(),
    r = t === 'report',
    [x, y] = monthsNow(),
    lo = (r ? yearly && TWO : canCompare()) ? x - 12 : x;
  return { x, y, lo, closed: r || t === 'response', ys: YEARS.map((z) => z.year).filter((z) => z >= yr(lo) && z <= yr(y)) };
}
/** Say this to a screen reader, unless something newer comes first. The strip is not a live region: it changes four times
 *  while an area loads, and it is hidden on the other tabs. */
let sayT = 0;
function announce(t, ms = 300) {
  clearTimeout(sayT);
  sayT = setTimeout(() => $('#say').textContent !== t && ($('#say').textContent = t), ms);
}
const covers = (d, w, lo = w.lo) => d.x <= w.x && d.y >= w.y && d.lo <= lo && (d.d || !w.closed);
const compared = () => canCompare() && (!D || D.lo <= a - 12); // the year before can come a little after the map
const mb = (n) => `${Math.max(0.1, n / 1e6).toFixed(1)} MB`;
const bar100 = (done, all) => `<span class="prog" aria-hidden="true"><progress value="${done}" max="${all}"></progress> ${mb(done)} of ${mb(all)}</span>`;
/** Show how much of a download is in, for as long as this is still what someone wants. */
const progress = (n) => (done, all) => {
  if (n === busy) for (const el of document.querySelectorAll('.loading')) el.innerHTML = bar100(done, all);
};
/** The strip while requests load. The total is known already, from the counts, unless a finer filter is on. */
function waiting() {
  const v = plainCounts() && CN.shade?.[id],
    n = v && cut(v),
    c = v && canCompare() && change(n, cut(v, a - 12, b - 12), probs);
  $('#total').innerHTML = `${v ? `<b>${fmt(n)}</b> requests ${c && !c.broken ? `<strong>${c.t.replace(/^[▲▼]/, '<span aria-hidden="true">$&</span>')}</strong> ` : ''}` : ''}<span class="small">Loading ${full() ? 'every address' : ''}…</span> <span class="loading"></span>`;
  $('#now').textContent = 'Loading…';
  map.setFilter('cd-on', ['==', ['get', 'id'], shape() ? '' : (id ?? '')]); // where it will be
}
async function refresh() {
  const n = ++busy,
    w = need(),
    keys = keysFor(kind, id),
    fine = wide() && finer(),
    wait = !DB.haveCounts(w.ys, keys) || (full() && !DS.some((d) => covers(d, w))) || (fine && !DB.haveSplit(w.ys)),
    key = JSON.stringify([kind, id, probs, a, b, from, to, w.ys, fine && [descs, descEx, status, agencyWord()]]);
  if (!full()) D = null; // a borough can go back to totals, when the dates grow
  ui.dates(a, b);
  showDays();
  ui.value('dates', when());
  if (!wait && key === last && CN.city) {
    if (full()) D = DS.find((d) => covers(d, w));
    return render(); // nothing new to read, like a change of tab
  }
  if (wait) $('#total').textContent = $('#now').textContent = 'Loading…';
  if (wait) announce('Loading…', 1500);
  if (full() && !DS.some((d) => covers(d, w, w.x))) {
    // the circles are for other months: take them away, so nobody reads them, or taps one, as these
    piles = [];
    drawn = null;
    map.getSource('q').setData(fc([]));
    columns();
  }
  if (ui.tab() !== 'map') PG.innerHTML = '<h2>Loading…</h2><p class="loading"></p>';
  let before = null;
  try {
    if (wait && plainCounts()) {
      await firstCounts(kind, id, w.ys);
      if (n !== busy) return;
      firstTotal(kind, id);
    }
    await Promise.all([DB.loadCounts(w.ys, keys), probs.length && !typeChanges ? loadTypeChanges() : null]);
    if (n !== busy) return;
    NAMES = DB.problemMonths();
    last = '';
    CN = {
      shade: DB.monthsBy(keys[0].split(':')[0], probs, ms),
      city: DB.monthsBy('city', probs, ms),
      boro: DB.monthsBy('boro', [], ms),
      all: DB.monthsBy('city', [], ms),
    };
    const mine = !shape() && kind !== 'city' && id !== null;
    TOP = DB.problemsBy(mine ? kind : 'city', mine ? id : null, [ms[a], ms[b]], canCompare() ? [ms[a - 12], ms[b - 12]] : null);
    if (fine) {
      if (wait) waiting();
      W = await DB.loadSplit(w.ys, ms, progress(n));
      if (n !== busy) return;
      const [counts, top] = splitCounts();
      CN = counts;
      TOP = top;
    }
    if (full()) {
      let d = DS.find((d) => covers(d, w)) ?? DS.find((d) => covers(d, w, w.x));
      if (!d) {
        waiting();
        if (bootReq && bootReq.k === kind && bootReq.i === id && bootReq.x <= w.x && bootReq.y >= w.y && (bootReq.closed || !w.closed)) {
          const p = bootReq.promise;
          bootReq = null;
          hears = progress(n);
          d = await p;
        } else {
          bootReq = null;
          d = await DB.loadRequests(spec(), w.x, w.y, ms, { closed: w.closed, note: progress(n) });
        }
        if (n !== busy) return;
        DS = [...DS.slice(-2), d];
      }
      if (d.lo > w.lo) {
        before = yearBefore(n, d, w.lo);
        if (['map', 'response'].includes(ui.tab())) before.catch((e) => failed(n, e)); // these do not wait for it
        else await before;
        if (n !== busy) return;
      }
      D = DS.find((d) => covers(d, w)) ?? d;
    }
    kindBox();
    last = key;
  } catch (e) {
    return failed(n, e);
  }
  render();
  // Last, the counts of every other area of this kind, for the shades when someone goes back to all of them.
  if (id !== null) Promise.resolve(before).then(() => n === busy && DB.loadCounts(w.ys, [kind])).catch(() => {});
}
/** Description, status and agency: shown once there is something to pick from. */
const SMALLER = $('#broad').textContent;
function kindBox() {
  const d = X(),
    st = d ? [...new Set(['Closed', ...d.status, status])].filter((x) => x && x !== NOT_CLOSED) : []; // a link's own status stays, even with no request here
  $('#status').innerHTML = `<option value="">Any status</option><option value="${NOT_CLOSED}">Not yet closed</option>${st.map((x) => `<option>${esc(x)}</option>`).join('')}`;
  $('#status').value = status;
  $('#fine').hidden = !d;
  $('#broad').hidden = !!d;
  $('#broad').innerHTML = wide() ? 'Loading description, status and agency… <span class="loading"></span>' : SMALLER;
  showFilters();
  if (d === W && d) agencyCounts(ixHere(a, b, 'agency'), W);
}
/** A borough or the city: read what there is to pick from when "Filter by kind" is open, after the map. */
async function choices() {
  if (!wide() || X() || !$('#kinds').open) return;
  const n = busy;
  kindBox();
  try {
    W = await DB.loadSplit(yearsPicked(), ms, progress(n));
  } catch (e) {
    console.info(e.message);
    if (n === busy) $('#broad').innerHTML = 'Description, status and agency did not load. <button type="button" class="go" data-again>Try again</button>';
    return;
  }
  if (n !== busy) return; // the newer turn asks for itself
  kindBox();
  if ($('#kinds').contains(document.activeElement)) announce('Description, status and agency are ready.');
}
$('#kinds').addEventListener('toggle', () => shown && shown === busy && choices()); // while something loads, render() does it after
/** How many requests each agency group has, beside its box. */
function agencyCounts(l, d) {
  const per = Array(GCOL.length).fill(0);
  for (const [g, n] of by(l, 'g', d)) {
    const c = d.agencies[g][0],
      k = groupOf(c);
    if (k !== OTHER || !others || others.has(c)) per[k] += n; // "Only TLC" counts only TLC
  }
  document.querySelectorAll('[data-n]').forEach((el) => (el.textContent = fmt(per[+el.dataset.n])));
}
/** Printing the Map tab: a still picture of the map, with the total and the key under it. */
const paper = () => {
  if (ui.tab() !== 'map') return;
  map.redraw(); // now, in this turn: a WebGL picture is gone right after it is shown
  const from = map.getCanvas(),
    to = $('#paper canvas');
  to.width = from.width;
  to.height = from.height;
  to.getContext('2d').drawImage(from, 0, 0);
  $('#paper p').textContent = `BoardStat, ${nm()}, ${when()}. Source: NYC 311 (NYC Open Data, ${SET}), through ${day(THROUGH)}. BetaNYC modified this data. ${location.host}${location.pathname}`;
};
addEventListener('beforeprint', paper);
$('#prmap').onclick = () => print();
/** Put the year before behind the requests that are here, then show the change. */
async function yearBefore(n, d, lo) {
  const e = await DB.loadRequests(spec(), lo, d.lo - 1, ms, { closed: !!d.d, D: d, note: progress(n) });
  if (n !== busy) return;
  DS = DS.map((x) => (x === d ? e : x));
  if (D !== d) return;
  D = e;
  render();
}
function failed(n, e) {
  console.info(e.message);
  if (n !== busy) return;
  last = '';
  $('#total').innerHTML = 'This did not load. <button type="button" class="go" data-again>Try again</button>';
  $('#now').textContent = 'This did not load.';
  announce('This did not load. There is a Try again button.');
  if (ui.tab() !== 'map') PG.innerHTML = '<h2>This did not load</h2><p>Check your connection.</p><button type="button" class="go f" data-again>Try again</button>';
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-deep]')) {
    const [x, y] = monthsNow();
    deep = [Math.min(x, deep?.[0] ?? x), Math.max(y, deep?.[1] ?? y)];
    ui.closeCard();
  } else if (!e.target.closest('[data-again]')) return;
  (ui.tab() === 'map' ? map.getCanvas() : PG).focus({ preventScroll: true }); // the button goes away
  refresh();
});

function render() {
  shown = busy;
  choices();
  bar();
  const asked = JSON.stringify([kind, id, shape(), probs, a, b, from, to, descs, descEx, status, agencyWord()]);
  if (asked !== listed) more = 60; // the year before arriving late is the same list: keep it as long as someone made it
  listed = asked;
  ui.value('kinds', filterWords().join(', ') || 'All');
  ui.value('dates', when()); // exact days are known once the requests are here
  $('#days').hidden = !exact();
  $('#days').textContent = !exact() ? '' : D ? `These are exact days: ${when()}. Pick a month to go back to whole months.` : `You asked for exact days, but totals here are for whole months. Pick a smaller area to count from ${day(firstDay())} to ${day(lastDay())}.`;
  if (D && !(D.x <= a && D.y >= b)) return page(ui.tab()); // a report on other months than the map's. The map is made again when it is back.
  const ys = need().ys;
  let n,
    prev = null,
    vals,
    lo = ms.findIndex((m) => +m.slice(0, 4) >= Math.min(ys[0], yr(a))),
    hi = ms.findLastIndex((m) => +m.slice(0, 4) <= Math.max(ys.at(-1), yr(b))); // the chart shows the years that are loaded
  if (D) {
    const look = JSON.stringify([D.x, D.y, D.m.length - D.m.findIndex((m) => m < D.x), a, b, from, to, probs, descs, descEx, status, agencyWord()]);
    if (drawn?.look !== look || drawn.addr !== D.addr) draw(look, D);
    n = drawn.n;
    if (compared()) prev = ix(a - 12, b - 12).length;
    else if (canCompare() && plainCounts() && CN.shade[id]) prev = cut(CN.shade[id], a - 12, b - 12); // the counts know it already
    // Every month in the chart: from the counts, unless a filter is on that they do not have
    if (shape() || someAgencies() || descs.length || status) {
      vals = ms.map(() => 0);
      for (const i of ix(0, ms.length - 1)) vals[D.m[i]]++;
      lo = D.lo;
      hi = D.y;
    } else vals = [...(CN.shade[id] ?? ms.map(() => 0))];
  } else {
    const v = id === null ? sumOf(CN.city) : (CN.shade[id] ?? ms.map(() => 0));
    n = cut(v);
    if (canCompare()) prev = cut(v, a - 12, b - 12);
    vals = [...v];
    if (dots()) {
      const look = JSON.stringify([id, B.ys, a, b, probs, descs, descEx, status, agencyWord()]);
      if (drawn?.look !== look || drawn.addr !== B.addr) draw(look, B);
    } else {
      piles = [];
      drawn = null;
      map.getSource('q').setData(fc([]));
      if (canDot()) busiest();
    }
  }
  const c = prev !== null && change(n, prev, probs),
    wait = shape() && !S;
  $('#total').innerHTML =
    X() && none()
      ? `<b>No agency picked</b> <span class="small">${esc(nm())}. Pick one or more under City agency.</span>`
      : totalHtml(n, c, kind, id, canCompare() && !compared() && prev === null);
  $('#now').textContent = X() && none() ? 'No agency picked' : `${fmt(n)} requests`;
  if (ui.tab() === 'map')
    announce(
      X() && none()
        ? 'No agency picked.'
        : `${wait ? 'Draw a shape.' : nm()}: ${fmt(n)} requests${c && !c.broken ? `, ${c.t.replace(/[▲▼] /, '')} from a year before` : ''}. ${when()}.${c?.broken ? ` Not compared: ${c.t}.` : ''}${b > LAST ? ` ${mon(ms.at(-1))} is not finished.` : ''}${unused() ? ` ${unused()}` : ''}${filterWords().length ? ` ${filterWords().join('; ')}.` : ''}`,
      canCompare() && !compared() && prev === null ? 5000 : 300, // the change is on its way
    );
  drawBars({
    months: ms.slice(lo, hi + 1),
    vals: vals.slice(lo, hi + 1),
    a: a - lo,
    b: b - lo,
    part: PART && hi === ms.length - 1,
    unit: 'requests',
    onPick: (x, y) => setDates(x + lo, y + lo),
    marks: [...new Set(nameNotes(lo, hi).map((c) => ms.indexOf(c.month) - lo))].filter((i) => i >= 0),
  });
  $('#names').innerHTML = nameBox(nameNotes(lo, hi));
  $('#yrnote').innerHTML = yearNote();
  // map colors
  const plain = !!D || wait || shape(),
    t = Object.entries(CN.shade).map(([i, v]) => [i, cut(v)]),
    v = t
      .map((x) => x[1])
      .filter((x) => x > 0)
      .sort((x, y) => x - y),
    br = [0.2, 0.4, 0.6, 0.8].map((q) => v[Math.floor(q * v.length)] || 0),
    pick = (f, z) => (t.length ? ['match', ['get', 'id'], ...t.flatMap(([i, x]) => [i, f(x)]), z] : z),
    col = pick((x) => RAMP[br.filter((q) => x > q).length], '#d9dce0');
  map.setPaintProperty('cd', 'fill-color', col);
  shaded = !plain && id === null;
  // From far away on a phone, full-width black lines run together, and the neighborhoods are the smallest.
  map.setPaintProperty('cd-line', 'line-width', ['interpolate', ['linear'], ['zoom'], ...(kind === 'nta' ? [8.5, 0.4, 11, 1.2] : [7, 0.4, 8.5, 1.2])]);
  map.setFilter('cd-on', ['==', ['get', 'id'], shape() ? '' : (id ?? '')]);
  map.setPaintProperty('cd-on', 'line-color', M() ? '#2359a8' : '#c2410c');
  $('#key').innerHTML = M()
    ? [...GROUP_AGENCIES, 'Other']
        .map((x, i) => (off.has(i) ? '' : `<li><span class="sw" style="--c:${GCOL[i]}"></span>${x}</li>`))
        .join('') + (off.size === GCOL.length ? '<li>No agency is picked, so the map is empty.</li>' : '<li id="what"></li>')
    : kind === 'draw'
      ? '<li>Draw around a place to count its requests.</li>'
      : id !== null
        ? `<li><span class="sw r q" style="--c:#c2410c"></span>${esc(nm())}</li><li id="dotsay">${canDot() ? 'Loading the busiest addresses… <span class="loading"></span>' : 'Totals only, so no dots here.'}</li>`
        : wide() && finer() && !['city', 'cd', 'boro'].includes(kind)
          ? '<li id="noshade">No shades with these filters: they are counted for community districts and boroughs only.</li><li id="tap"></li>'
          : `<li id="ramp">Fewer ${RAMP.map((x) => `<i style="background:${x}"></i>`).join('')} More requests</li><li id="toofar" hidden>Zoom out to compare areas by shade.</li><li id="tap"></li>`;
  $('#key').insertAdjacentHTML('beforeend', `<li class="note">${CAVEAT}</li>`);
  columns();
  if (ui.tab() !== 'map') page(ui.tab());
  window.boardstatMap = { map, setArea, columns: TW.layer, piles, kind, id, from: firstDay(), to: lastDay(), n, shade: (i) => cut(CN.shade[i]), ready: full() ? !!D && (!canCompare() || compared()) : !canDot() || dots() }; // for the browser tests
}
/** A borough's busiest addresses. They come after its totals, which do not wait. */
async function busiest() {
  const n = busy,
    ys = yearsPicked(),
    boro = id;
  hears = progress(n); // the page may have asked for them already, as it opened
  try {
    const d = await DB.loadBusy(boro, ys, ms, progress(n));
    if (n !== busy) return;
    B = { ...d, id: boro, ys };
  } catch (e) {
    console.info(e.message);
    if (n === busy && $('#dotsay')) $('#dotsay').innerHTML = 'The dots did not load. <button type="button" class="go" data-again>Try again</button>';
    return;
  }
  render();
}
/** Put the picked requests of d on the map: one pile for each address, and how many each agency has. */
function draw(look, d) {
  const l = ix(a, b, 0, d),
    G = d.agencies.map((x) => groupOf(x[0])),
    at = new Map();
  if (d === D) agencyCounts(someAgencies() ? ix(a, b, 'agency') : l, D);
  for (const i of l) {
    let p = at.get(d.a[i]);
    if (!p) {
      const s = d.addr[d.a[i]];
      at.set(d.a[i], (p = { at: s, x: s[1], y: s[2], n: 0, c: Array(GCOL.length).fill(0), l: [] }));
    }
    const n = d.n ? d.n[i] : 1;
    p.n += n;
    p.c[G[d.g[i]]] += n;
    p.l.push(i);
  }
  piles = [...at.values()];
  const c = circlesData(piles);
  if (kind === 'boro') {
    // Thousands of addresses in one view: small circles, sized against the biggest one, so the busiest stand out.
    const most = piles.reduce((m, p) => Math.max(m, p.n), 1);
    for (const f of c.features) f.properties.r = 1.2 + 20 * Math.sqrt(f.properties.n / most);
  }
  map.getSource('q').setData(c);
  drawn = { look, addr: d.addr, n: l.length };
}
const sumOf = (o) => {
  const v = ms.map(() => 0);
  for (const x of Object.values(o)) x.forEach((n, i) => (v[i] += n));
  return v;
};

// ---- Changes, Response, Requests, Report
const PG = $('#page'),
  T = (h, rows, sorted, label = h[0]) =>
    `<div class="tw" tabindex="0" role="region" aria-label="${label}, table"><table><thead><tr>${h.map((x, i) => `<th scope="col"${i ? ' class="n"' : ''}${sorted && sorted[0] === x ? ` aria-sort="${sorted[1]}"` : ''}><button>${x}</button></th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
// A cell is its text, or [text, the value to sort by]. A null value ("–", or no percent) goes last both ways.
const tr = (c) =>
    `<tr>${c
      .map((x, i) => {
        const [t, v] = Array.isArray(x) ? x : [x, x];
        return `<td${i ? ' class="n"' : ''} data-v="${v === null ? '' : esc(String(v).replace(/<[^>]*>/g, ''))}">${t}</td>`;
      })
      .join('')}</tr>`,
  num = (n) => [fmt(n), n],
  pct = (x) => (x === null ? ['–', null] : [x + '%', x]),
  chg = (c) => [c.t, c.p ?? null],
  pb0 = (p) => [pb(p), p],
  pb = (p) => `<button class="lk" data-p="${esc(p)}">${esc(p)}</button>`,
  printB = '<button type="button" class="go noprint" id="prt">Print this page</button>';
/** What a page is showing. skip: filters it does not use. */
const showing = (...skip) =>
  `<p class="show"><b>Showing:</b> ${esc([nm(), when(), ...(skip.includes('problem') || !probs.length ? ['all problems'] : []), ...filterWords(skip)].join(', '))}.</p>`;
const empty = (t) =>
  `<h2>${t}</h2><p class="flag"><b>No agency is picked,</b> so there is nothing to show.</p><button class="go f" data-every="1">Pick all agencies</button>${SRC}`; // the boxes are all off
const whole = () =>
  filterWords().length ? '<p class="flag noprint">This report always covers every request here, whatever is picked under Filter by kind.</p>' : '';
const less = (t, extra = '') =>
  `<h2>${t}</h2><p>${kind === 'boro' && id ? `For a whole borough, this page has to read every request there, ${span(...monthsNow())}. On a phone, pick a smaller area or fewer months.` : picked() ? 'No reports here in these files.' : shape() ? 'Draw a shape first.' : 'Pick an area first.'}</p>${kind === 'boro' && id ? deepButton() : ''}${extra}${SRC}`;
/** Each problem's share of all requests here, in the borough and in the city. l: [problem, count here]. n: every request here. */
function shares(l, n) {
  if (id === null || finer() || (D && exact()) || !n) return ''; // the borough and the city have whole months, and every kind
  const now = [ms[a], ms[b]],
    bo = kind === 'boro' ? null : A[kind].ids[id].boro,
    of = (k, i) => {
      const r = DB.problemsBy(k, i, now, null),
        all = sum(r.map((x) => x.n)),
        m = new Map(r.map((x) => [x.p, x.n]));
      return (p) => (all ? ((m.get(p) ?? 0) / all) * 100 : 0);
    },
    boro = bo && of('boro', bo),
    city = of('city', null),
    c = (v) => [`${v < 1 && v > 0 ? 'under 1' : Math.round(v)}%`, v];
  return `<h3>Is this place different?</h3>${T(
    ['Problem', 'Share here', ...(bo ? [bo] : []), 'New York City'],
    l.map(([p, k]) => tr([pb0(p), c((k / n) * 100), ...(bo ? [c(boro(p))] : []), c(city(p))])),
    ['Share here', 'descending'],
    'Is this place different?',
  )}<p class="small">Of every request here, how many were about each problem.</p>`;
}
/** What people described, under each of the most reported problems. */
function described(l) {
  const H = '<h3>What people described</h3>',
    d = X();
  if (!d) {
    if (!wide()) return '';
    const n = busy;
    DB.loadSplit(yearsPicked(), ms, progress(n)).then(
      (w) => {
        W = w;
        if (n !== busy) return;
        kindBox();
        if (ui.tab() === 'changes') page('changes');
      },
      () => n === busy && $('#descsay') && ($('#descsay').textContent = 'The descriptions did not load. Pick the tab again to retry.'),
    );
    return `${H}<p id="descsay">Loading… <span class="loading"></span></p>`;
  }
  const in_ = new Map(l.map(([p]) => [d.problems.indexOf(p), new Map()]));
  for (const i of ixHere(a, b, 'p')) {
    const m = in_.get(d.p[i]);
    if (m) m.set(d.t[i], (m.get(d.t[i]) ?? 0) + (d.n ? d.n[i] : 1));
  }
  return `${H}<p class="small">Open a problem to see what people said about it. Pick a description to see it on the map.</p>${l
    .map(([p, k]) => {
      const t = [...in_.get(d.problems.indexOf(p))].sort((x, y) => y[1] - x[1]);
      return `<details class="said"><summary>${esc(p)} <span class="small">${fmt(k)}</span></summary><ul>${t
        .slice(0, 10)
        .map(([x, n]) => `<li><button class="lk" data-p="${esc(p)}" data-t="${esc(d.desc[x] || '(none)')}">${esc(d.desc[x] || 'No description')}</button> <span class="small">${fmt(n)}</span></li>`)
        .join('')}${t.length > 10 ? `<li class="small">And ${fmt(sum(t.slice(10).map((x) => x[1])))} more, in ${t.length - 10} other descriptions.</li>` : ''}</ul></details>`;
    })
    .join('')}`;
}
/** The addresses with the most, for the filters that are on. */
function topAddresses(d, l) {
  const r = by(l, 'a', d).filter(([i]) => d.addr[i][0] !== 'No address given').slice(0, 15);
  return r.length
    ? `<h3>Addresses with the most</h3>${T(
        ['Address', 'Requests'],
        r.map(([i, k]) => tr([[`<button class="lk" data-a="${i}">${esc(d.addr[i][0])}</button>`, d.addr[i][0]], num(k)])),
        ['Requests', 'descending'],
        'Addresses with the most',
      )}<p class="small">The top ${r.length}. One person can report many times.</p>`
    : '';
}
/** Draw a tab's page. Whoever is on one of its controls stays there. */
function page(t) {
  const at = PG.contains(document.activeElement) && document.activeElement,
    mark = (e) => [e.id, e.matches('button, a') && e.textContent, e.closest('.tw')?.getAttribute('aria-label')].join('|'),
    was = at && mark(at),
    same = () => [...PG.querySelectorAll(at.tagName)].filter((e) => mark(e) === was), // every row has a button "Map"
    nth = at && same().indexOf(at);
  fill(t);
  if (at) (same()[nth] ?? same()[0] ?? PG).focus({ preventScroll: true });
  const h = $('h2', PG),
    more = $('.show', PG)?.textContent.startsWith('Showing') ? [$('.show', PG)] : $('.two', PG) ? [...PG.querySelectorAll('.two p')] : [$('.big', PG)?.parentNode ?? $('h2 ~ p', PG)];
  announce([h, ...more].map((x) => x?.textContent.replace(/[▲▼] /, '').replace(/[.?]?$/, (e) => e || '.')).join(' '), $('p#oldwait', PG)?.matches('[role]') ? 1500 : 300);
}
function fill(t) {
  PG.innerHTML = { changes, response, requests, report }[t]();
  PG.querySelectorAll('.tw').forEach((w) => {
    const s = sorts[t + w.getAttribute('aria-label')];
    if (s && !w.dataset.list) order(w, s);
  });
}
// Sort by a header. The choice stays when the dates or kinds change.
const sorts = {};
function order(w, [name, dir]) {
  const ths = [...w.querySelectorAll('th')],
    i = ths.findIndex((x) => x.textContent === name);
  if (i < 0) return;
  ths.forEach((x, j) => (j === i ? x.setAttribute('aria-sort', dir) : x.removeAttribute('aria-sort')));
  const up = dir === 'ascending' ? 1 : -1,
    val = (r) => r.cells[i].dataset.v;
  w.querySelector('tbody').append(
    ...[...w.querySelectorAll('tbody tr')].sort((r, s) => {
      const x = val(r),
        y = val(s);
      return !x || !y ? !x - !y : up * (i ? x - y : x.localeCompare(y));
    }),
  );
}
function sortBy(b) {
  const th = b.closest('th'),
    w = b.closest('.tw');
  if (w.dataset.list) return sortList(w.dataset.list, th.dataset.c);
  const was = th.getAttribute('aria-sort'),
    s = [th.textContent, was ? (was === 'ascending' ? 'descending' : 'ascending') : th.cellIndex ? 'descending' : 'ascending'];
  sorts[ui.tab() + w.getAttribute('aria-label')] = s;
  order(w, s);
}
function changes() {
  const H = '<h2>Are reports going up or down?</h2>',
    more2 = (l, n) => shares(l, n) + described(l) + printB;
  if (!D && shape()) return less('Are reports going up or down?');
  if (X() && none()) return empty('Are reports going up or down?');
  if (!canCompare()) {
    const x = D && by(ix(a, b, 'p'), 'p').map(([q, k]) => [D.problems[q], k]),
      all = x || TOP.map((x) => [x.p, x.n]),
      l = all.slice(0, 10),
      n0 = sum(all.map((x) => x[1]));
    return `${H}${showing('problem')}<p class="flag">${X() && status ? 'To compare with a year before, set Status to “Any status”. Older requests have had longer to close, so comparing them by status would mislead.' : `To compare with a year before, pick full months from ${mon(ms[ms.findIndex((_, i) => i >= 12 && yearAgo(i))])} to ${mon(ms[LAST])}.`}</p>${TWO ? '<button class="go" data-y>Use the last 12 full months</button>' : ''}<h3>Ten most reported problems</h3>${T(
      ['Problem', 'Requests'],
      l.map(([p, k]) => tr([pb0(p), num(k)])),
      ['Requests', 'descending'],
    )}<p class="small">${CAVEAT}</p>${more2(l, n0)}${SRC}`;
  }
  const row = (t, v) => {
      const c = change(cut(v), cut(v, a - 12, b - 12));
      return tr([t, chg(c)]);
    },
    city = CN.all[Object.keys(CN.all)[0]],
    bo = kind === 'boro' || !id || shape() || A[kind].ids[id].boros?.length > 1 ? null : A[kind].ids[id].boro,
    bv = bo && CN.boro[Object.keys(A.boro.ids).find((x) => A.boro.ids[x].label === bo)];
  const narrow = D && (someAgencies() || descs.length > 0);
  let n, p, l;
  if (D) {
    const x = ix(a, b, 'p'),
      y = ix(a - 12, b - 12, 'p'),
      pm = new Map(by(y, 'p'));
    n = x.length;
    p = y.length;
    l = by(x, 'p')
      .slice(0, 10)
      .map(([q, k]) => ({ p: D.problems[q], n: k, w: pm.get(q) || 0 }));
  } else {
    n = sum(TOP.map((x) => x.n));
    p = sum(TOP.map((x) => x.w));
    l = TOP.slice(0, 10);
  }
  const me = change(n, p);
  return `${H}${showing('problem')}<p>Against the same months a year before.</p>${T(
    ['Place', 'Change'],
    [
      ...(picked()
        ? [
            tr([
              [`<b>${esc(nm())}</b>`, nm()],
              [`<b>${me.t}</b>`, me.p ?? null],
            ]),
          ]
        : []),
      ...(narrow ? [] : [...(bv ? [row(bo, bv)] : []), row('New York City', city)]),
    ],
  )}${narrow ? '<p class="small">Clear the description and tick every agency to see the borough and the city too.</p>' : ''}
   <h3>Ten most reported problems</h3>${T(
     ['Problem', 'Now', 'Year before', 'Change'],
     l.map((x) => tr([pb0(x.p), num(x.n), num(x.w), chg(change(x.n, x.w, [x.p]))])),
     ['Now', 'descending'],
   )}<p class="small">Pick a problem to see it on the map. No percent when last year had under 50, and those go last when you sort by change. ${CAVEAT}</p>${more2(l.map((x) => [x.p, x.n]), n)}${SRC}`;
}
function response() {
  if (!D) return less('Is the City responding?');
  if (none()) return empty('Is the City responding?');
  if (a > 0) older(a, false);
  const l = ix(a, b, 'status'),
    pv = compared() && ix(a - 12, b - 12, 'status'), // it can come a little after the rest
    rows = by(l, 'g').filter((x) => x[1] >= 50),
    each = by(l, 'p').filter((x) => x[1] >= 50).slice(0, 15),
    all = in14(l);
  return `<h2>Is the City responding?</h2>${showing('status')}${status ? '<p class="flag">Status is not used on this page, because it is about how many were closed.</p>' : ''}${
    l.length
      ? `<p>All ${fmt(l.length)} requests together: ${all === null ? '' : `<b>${all}%</b> closed in 14 days, `}half of the closed ones within <b>${days(med(l))}</b>, average <b>${days(mean(l))}</b>, and <b>${fmt(l.filter((i) => isOpen(i)).length)}</b> still open.</p>`
      : ''
  }${
    rows.length
      ? T(
          ['Agency', 'Requests', 'Closed in 14 days', ...(pv ? ['Year before'] : []), 'Half closed within', 'Still open'],
          rows.map(([g, n]) => {
            const s = l.filter((i) => D.g[i] === g),
              q = pv && pv.filter((i) => D.g[i] === g),
              z = in14(s);
            return tr([
              [`<b>${esc(D.agencies[g][0])}</b> <br><span class="small">${esc(D.agencies[g][1])}</span>`, D.agencies[g][0]],
              num(n),
              pct(z),
              ...(pv ? [pct(q.length >= 50 ? in14(q) : null)] : []),
              [days(med(s)), med(s)],
              num(s.filter(isOpen).length),
            ]);
          }),
          ['Requests', 'descending'],
        )
      : '<p class="flag">No agency has 50 or more requests for these choices.</p>'
  }
   <p class="small">Agencies with 50 or more requests. “Closed in 14 days” is a share of all requests. ${PART ? `${mon(ms.at(-1))} is too new to count there. ` : ''}“Half closed within” and “Average” count closed requests only. A few very slow ones pull the average up. ${CAVEAT}</p>${
    canCompare() && !compared() ? '<p class="small">Loading the year before… <span class="loading"></span></p>' : ''
  }${
    each.length
      ? `<h3>By problem</h3>${T(
          ['Problem', 'Requests', 'Closed in 14 days', 'Half closed within', 'Average', 'Still open'],
          each.map(([q, n]) => {
            const s = l.filter((i) => D.p[i] === q);
            return tr([pb0(D.problems[q]), num(n), pct(in14(s)), [days(med(s)), med(s)], [days(mean(s)), mean(s)], num(s.filter((i) => isOpen(i)).length)]);
          }),
          ['Requests', 'descending'],
          'By problem',
        )}<p class="small">The ${each.length} most reported, with 50 or more requests.</p>`
      : ''
  }${a > 0 ? (older(a, false) ? `<p class="flag"><b>${fmt(OLD[a].older.filter((r) => (!probs.length || probs.includes(r.problem)) && (!descs.length || descs.includes(r.desc || '(none)') !== descEx) && counted(r.agency)).length)}</b> requests here from before ${mon(ms[a])} are still open, counting back to ${mon(ms[0])} only.</p>` : `<p class="flag" id="oldwait">${oldSay(a)}</p>`) : ''}${printB}${SRC}`;
}
const dstr = DB.dstr;
const BIG = 10e6; // ask before a download bigger than this. Nothing on the map is.
/** Older requests that were not closed yet when month m began. Reads the earlier years, so it comes after the page.
 *  list: with what the monthly report's list needs, not only what it takes to count them. */
function older(m, list) {
  const o = OLD,
    k = m + (list ? 'list' : 'count');
  if (o[m] && (o[m].full || !list)) return o[m];
  if (!o[k]) {
    const w = (o[k] = { done: 0, all: 0 }),
      show = () => o === OLD && $('#oldwait') && ($('#oldwait').innerHTML = oldSay(m, list)),
      next = m + 1 < ms.length ? `${ms[m + 1]}-01` : THROUGH;
    DB.loadOlder(spec(), ms[m] + '-01', next, list, (done, all) => {
      Object.assign(w, { done, all });
      const ask = !done && all > BIG && new Promise((go) => (w.go = () => ((w.go = null), show(), go())));
      show();
      return ask;
    }).then(
      (r) => {
        if (!o[m]?.full) o[m] = r;
        if (o === OLD && shown === busy && ['response', 'report'].includes(ui.tab())) page(ui.tab()); // else the page is drawn when its own requests are in
      },
      () => {
        delete o[k];
        if (o === OLD && $('#oldwait')) $('#oldwait').textContent = 'Older requests did not load. Pick the tab again to retry.';
      },
    );
  }
  return null;
}
function oldSay(m, list) {
  const w = OLD[m + (list ? 'list' : 'count')],
    what = list ? 'the older requests' : 'older requests that are still open';
  return w?.go
    ? `To ${list ? 'list' : 'count'} ${what}, this page has to read every one since ${mon(ms[0])}. That is a ${mb(w.all)} download. <button type="button" class="go" data-big="${m + (list ? 'list' : 'count')}">Load it</button>`
    : `${list ? 'Loading' : 'Counting'} ${what}… ${w?.all ? bar100(w.done, w.all) : ''}`;
}
const REST = ['unique_key', 'closed_date', 'resolution_description'], // for the list
  // for the CSV: the names the district pages' CSV has, and where each one comes from
  CSV = Object.fromEntries('unique_key created_date closed_date agency agency_name complaint_type descriptor descriptor_2 status incident_address street_name intersection_street_1 intersection_street_2 incident_zip bbl borough community_board council_district latitude longitude resolution_description'.split(' ').map((c) => [c, c]).concat([['cd', 'area_community_district'], ['cc', 'area_council_district']])),
  LIGHT = 3e6; // ask before the list reads more than this
/** The rest of what the City says about the requests in the list. Null until it is here. */
function rest(l) {
  const c = DB.cells(D, l, REST),
    d = D;
  if (c.ready) return c;
  const go = (note) => c.load(note).then(() => D === d && ui.tab() === 'requests' && page('requests'), () => $('#restsay') && ($('#restsay').textContent = 'The rest of each request did not load. Pick the tab again to retry.'));
  if (c.size < LIGHT || rest.yes === d) go(progress(busy));
  else rest.go = () => ((rest.yes = d), go(progress(busy)));
  rest.size = c.size;
  return null;
}
const stamp = (t) => (t ? new Date(t).toISOString().slice(0, 19) : '');
function requests() {
  if (!D) return less('Every request', dots() ? `${topAddresses(B, ix(a, b, 0, B))}<p class="small">Only addresses with ${DB.atLeast()} or more requests in a year are counted in this table.</p>` : '');
  if (none()) return empty('Every request');
  const all = ix(a, b),
    l = only ? all.filter((i) => D.addr[D.a[i]][3] === only) : all,
    see = l.slice(0, more),
    R = l.length ? rest(see) : null,
    at = only && (D.addr.find((x) => x[3] === only)?.[0] ?? 'that address'),
    said = (i) => {
      const [t, c, o] = ['resolution_description', 'closed_date', 'created_date'].map((x) => R.of(x, i)),
        open = isOpen(i);
      return `${open ? `Not closed. Open for ${days(DB.dayNumber(ASOF) - D.day[i])}.` : c ? c < o || c > DB.madeAt() ? `Closed. Its closing date, ${day(stamp(c))}, cannot be right.` : `Closed ${day(stamp(c))}, in ${days((c - o) / 864e5)}.` : 'Closed, with no date.'} 311 number ${R.of('unique_key', i)}.${t ? `<br><b>The agency wrote:</b> ${esc(t)}` : ''}`;
    };
  return `<h2>${only ? 'Every request at one address' : 'Every request'}</h2>${showing()}${only ? `<p class="flag">Only <b>${esc(at)}</b>. ${onlyMore} <button type="button" class="go noprint" data-alladdr>Show every address</button></p>` : ''}<p>${fmt(l.length)} request${l.length === 1 ? '' : 's'}, newest first. ${fmt(Math.min(more, l.length))} shown. ${CAVEAT}</p>${
    l.length ? `<button class="go noprint" id="csv">Download all of them (CSV)</button> ${printB}<p class="small" id="csvsay" role="status"></p>` : ''
  }${only ? '' : topAddresses(D, l)}${l.length && !only ? '<h3>The list</h3>' : ''}${
    l.length && !R ? `<p class="small" id="restsay">${rest.go ? `Each request also has a 311 number, a closing date and what the agency wrote. <button type="button" class="go" data-rest>Show them (${mb(rest.size)})</button>` : 'Loading what the agency wrote…'} <span class="loading"></span></p>` : ''
  }<ul class="rows">${see
    .map(
      (i) =>
        `<li><span class="sw" style="--c:${GCOL[groupOf(D.agencies[D.g[i]][0])]}"></span><div><b>${esc(D.problems[D.p[i]])}</b><span class="small">${D.desc[D.t[i]] ? esc(D.desc[D.t[i]]) + '<br>' : ''}${esc(D.addr[D.a[i]][0])}<br>${day(dstr(D.day[i]))}. ${esc(D.agencies[D.g[i]][0])}. ${esc(D.status[D.s[i]])}${R ? `<br>${said(i)}` : ''}</span></div><button class="lk" data-a="${D.a[i]}" aria-label="See ${esc(D.addr[D.a[i]][0])} on the map">Map</button></li>`,
    )
    .join('')}</ul>${l.length > more ? '<button class="go" id="more">Show 60 more</button>' : ''}${SRC}`;
}
const MOST = 5e5; // rows in one CSV. A spreadsheet stops at about a million, and a phone long before
/** Every request in the list with every column the City has for it that people use. */
async function bigCsv(say) {
  const d = D,
    l = ix(a, b).filter((i) => !only || d.addr[d.a[i]][3] === only),
    c = DB.cells(d, l, Object.values(CSV)),
    name = `boardstat-${slug()}-${firstDay()}-to-${lastDay()}.csv`; // of these rows, whatever is picked by the time they are in
  if (l.length > MOST) return say(`That is ${fmt(l.length)} rows, and a file here stops at ${fmt(MOST)}. Pick fewer months, or one kind.`);
  if (c.size > BIG && bigCsv.yes !== l.length) {
    bigCsv.yes = l.length;
    return say(`This has to read ${mb(c.size)} first. Press the button again to go on.`);
  }
  say('Making the file… <span class="loading"></span>');
  try {
    await c.load(progress(busy));
  } catch {
    return say('That did not load. Press the button to try again.');
  }
  if (D !== d) return;
  const cut = (n, v) => (n.endsWith('_date') ? stamp(v) : n === 'complaint_type' ? DB.problemName(v) : v);
  saveCsv(name, [
    [...Object.keys(CSV), 'complaint_type_raw', 'days_to_close'],
    ...l.map((i) => {
      const t0 = c.of('created_date', i),
        t1 = c.of('closed_date', i);
      return [...Object.entries(CSV).map(([n, x]) => cut(n, c.of(x, i))), c.of('complaint_type', i), !isOpen(i) && t1 && t1 >= t0 && t1 <= DB.madeAt() ? ((t1 - t0) / 864e5).toFixed(2) : ''];
    }),
  ]);
  say(`Saved ${fmt(l.length)} requests.`);
}
// ---- Report: the monthly list, or the yearly briefing
const report = () =>
  `<div class="pick noprint" role="group" aria-label="Which report">${[
    ['month', 'Monthly report'],
    ['year', 'Yearly report'],
  ]
    .map(([k, t]) => `<button class="go" data-rep="${k}" aria-pressed="${(k === 'year') === yearly}">${t}</button>`)
    .join('')}</div>${whole()}${yearly ? briefing() : monthly()}`;
const LISTS = {},
  COLS = [
    ['date', 'Opened'],
    ['problem', 'Problem'],
    ['agency', 'Agency'],
    ['status', 'Status'],
  ],
  STEP = 50,
  NEWSRC = `NYC 311 service requests, NYC Open Data, <a href="https://data.cityofnewyork.us/d/${SET}">${SET}</a>`;
const avg = (l) => {
  const v = l.map((r) => r.days).filter((x) => x >= 0);
  return v.length ? sum(v) / v.length : null;
};
function monthRows(m) {
  // both lists for month m. "Before" is every older request that is not closed today.
  const first = ms[m] + '-01',
    row = (i) => ({
      date: dstr(D.day[i]),
      problem: D.problems[D.p[i]],
      agency: D.agencies[D.g[i]][0],
      status: D.status[D.s[i]],
      address: D.addr[D.a[i]]?.[0] ?? 'No address given',
      desc: D.desc[D.t[i]],
      days: D.d[i],
    }),
    fresh = [],
    old = [...OLD[m].older];
  for (let i = D.m.length - 1; i >= 0; i--) if (D.m[i] === m) fresh.push(row(i)); // the file is newest first, so this reads oldest first
  return { first, fresh, old };
}
const tally = (l, k) => {
  const c = new Map();
  for (const r of l) {
    const g = c.get(r[k]);
    g ? g.push(r) : c.set(r[k], [r]);
  }
  return c;
};
function monthMenus() {
  const [y, m] = ms[rm].split('-'),
    full = ms.slice(0, LAST + 1),
    names = [...Array(12)].map((_, i) => String(i + 1).padStart(2, '0'));
  return `<div class="when month noprint"><label>Month<select id="rm">${names.map((x) => `<option value="${x}"${x === m ? ' selected' : ''}${full.includes(`${y}-${x}`) ? '' : ' disabled'}>${mon(`2000-${x}`).slice(0, 3)}</option>`).join('')}</select></label><label>Year<select id="ry">${[...new Set(full.map((x) => x.slice(0, 4)))].map((x) => `<option${x === y ? ' selected' : ''}>${x}</option>`).join('')}</select></label></div><p class="flag noprint" id="rsay" role="status" hidden></p>`;
}
function monthly() {
  if (!D) return less('Monthly report');
  if (!older(rm, true))
    return `<h2>${esc(nm())}: monthly report, ${mon(ms[rm])}</h2>${monthMenus()}<p id="oldwait" role="status">${oldSay(rm, true)}</p>${SRC}`;
  const { first, fresh, old } = monthRows(rm),
    name = mon(ms[rm]),
    asDay = asOf(YEARS.find((y) => y.year === yr(rm))),
    asOfDay = day(asDay),
    X = OLD[rm],
    since = X.since,
    blank = X.blank,
    an = new Map([...Object.entries(X.names), ...D.agencies]),
    top = (l) => [...tally(l, 'problem')].sort((x, y) => y[1].length - x[1].length).slice(0, 10);
  const all = [...fresh, ...old],
    ag = [...tally(all, 'agency')].sort((x, y) => y[1].length - x[1].length),
    st = [...tally(all, 'status')].sort((x, y) => y[1].length - x[1].length).map((x) => x[0]),
    avgCell = (l) => {
      const v = avg(l);
      return [days(v), v];
    },
    agc = (g) => [`<b>${esc(g)}</b> <br><span class="small"> ${esc(an.get(g) ?? '')}</span>`, g];
  LISTS.fresh = { title: `New in ${name}`, rows: fresh, shown: STEP };
  LISTS.old = { title: `Still open from before ${name}`, rows: old, shown: STEP };
  for (const k in LISTS) arrange(k);
  return `<h2>${esc(nm())}: monthly report, ${name}</h2><p class="small">BetaNYC’s rebuild of the monthly list described in City Charter § 1075(d). Not an official City report.</p>${monthMenus()}
   <p class="show"><b>Data:</b> ${NEWSRC}. Status as of ${asOfDay}. BetaNYC modified this data: requests are put in today’s lines by their location, and problem names that differ only in capital letters are joined.</p>
   <div class="two"><p><span class="big" id="nnew">${fmt(fresh.length)}</span> new in ${name}</p><p><span class="big" id="nold">${fmt(old.length)}</span> still open from before</p></div>
   <p class="small" id="means"><b>Still open from before</b> means: opened before ${day(first)}, and not closed as of ${asOfDay}. It is not a picture of the day ${name} ended. ${since ? `Another ${fmt(since)} were still open when ${name} ended and have closed since, so they are not on the list.` : ''}</p>
   <button class="go f noprint" id="mcsv">Download both lists (CSV, ${fmt(all.length)} rows)</button> <button class="go noprint" id="prt">Print this summary</button> <a class="go noprint jump" href="#lnew">Go to the lists</a>
   <h3>Most common new requests</h3>${T(
     ['Problem', 'New', 'Closed so far', 'Average days to close'],
     top(fresh).map(([p, l]) => tr([esc(p), num(l.length), num(l.filter((r) => r.status === 'Closed').length), avgCell(l)])),
     ['New', 'descending'],
     'Most common new requests',
   )}
   <h3>Most common requests still open from before</h3>${T(
     ['Problem', 'Still open', 'Oldest'],
     top(old).map(([p, l]) => tr([esc(p), num(l.length), [day(l[0].date), l[0].date.replaceAll('-', '')]])),
     ['Still open', 'descending'],
     'Most common requests still open',
   )}
   <h3>By agency</h3>${T(
     ['Agency', 'New', 'Still open from before', 'Average days to close'],
     ag
       .map(([g, l]) => [g, l, l.filter((r) => r.date >= first)])
       .sort((x, y) => y[2].length - x[2].length)
       .map(([g, l, f]) => tr([agc(g), num(f.length), num(l.length - f.length), avgCell(f)])),
     ['New', 'descending'],
     'By agency',
   )}
   <p class="small"><b>Average days to close</b> counts new requests that are already closed, and nothing else. Long waits that are still open are not in it. ${CAVEAT}</p>
   <h3>By agency and status</h3><p class="small">Both lists together.<span class="noprint"> On a phone, swipe the table sideways to see every status.</span></p>${T(
     ['Agency', 'All', ...st],
     ag.map(([g, l]) => {
       const c = tally(l, 'status');
       return tr([[`<b>${esc(g)}</b>`, g], num(l.length), ...st.map((x) => num(c.get(x)?.length ?? 0))]);
     }),
     ['All', 'descending'],
     'By agency and status',
   )}
   <section class="noprint" id="lnew" tabindex="-1">${listHtml('fresh')}</section><section class="noprint" id="lold">${listHtml('old')}</section>
   <p class="small"><b>What is left out:</b> anything from before ${ms[0].slice(0, 4)}. Requests with no usable location. ${blank ? `And ${fmt(blank)} older requests marked closed with no close date, so we cannot tell if they were open when ${name} ended.` : ''}</p>${SRC}`;
}
// A long list: sort all of it, draw a little of it.
function arrange(k) {
  const [c, dir] = sorts['list' + k] ?? ['date', 'ascending'],
    up = dir === 'ascending' ? 1 : -1;
  LISTS[k].rows.sort(
    (x, y) =>
      up * (c === 'date' ? 0 : x[c].localeCompare(y[c])) ||
      (c === 'date' ? up : 1) * (x.date < y.date ? -1 : x.date > y.date ? 1 : 0),
  );
}
function listHtml(k) {
  const { title, rows, shown } = LISTS[k],
    [c, dir] = sorts['list' + k] ?? ['date', 'ascending'],
    n = Math.min(shown, rows.length),
    left = rows.length - n;
  return `<h3>${title}: ${fmt(rows.length)}</h3><p class="small" role="status">${rows.length ? `Showing ${fmt(n)} of ${fmt(rows.length)}. Tap a heading to sort all of them.` : 'None.'}</p>${
    rows.length
      ? `<div class="tw list" tabindex="0" role="region" aria-label="${title}, table" data-list="${k}"><table><thead><tr>${COLS.map(([id, t]) => `<th scope="col" data-c="${id}"${id === c ? ` aria-sort="${dir}"` : ''}><button>${t}</button></th>`).join('')}</tr></thead><tbody>${rows
          .slice(0, n)
          .map(
            (r) =>
              `<tr><td>${day(r.date)}</td><td>${esc(r.problem)} <br><span class="small">${esc(r.address)}</span></td><td>${esc(r.agency)}</td><td>${esc(r.status)}</td></tr>`,
          )
          .join('')}</tbody></table></div>`
      : ''
  }${left ? `<button class="go" data-more="${k}">Show ${Math.min(STEP, left)} more</button>` : ''}`;
}
const redraw = (k, focus) => {
  const el = $(k === 'fresh' ? '#lnew' : '#lold'),
    x = el.querySelector('.tw')?.scrollLeft;
  el.innerHTML = listHtml(k);
  if (x) el.querySelector('.tw').scrollLeft = x;
  ($(focus, el) ?? $('.tw', el)).focus({ preventScroll: true });
};
function sortList(k, c) {
  const [was, dir] = sorts['list' + k] ?? ['date', 'ascending'];
  sorts['list' + k] = [c, was === c && dir === 'ascending' ? 'descending' : 'ascending'];
  arrange(k);
  redraw(k, `th[data-c="${c}"] button`);
}
function setMonth(ev) {
  // the same rule as the Start and End menus: a month with no data moves to the nearest one, and says so
  const want = `${$('#ry').value}-${$('#rm').value}`,
    el = ev.target.id;
  let i = ms.indexOf(want),
    say = '';
  if (i < 0 || i > LAST) {
    i = want < ms[0] ? 0 : LAST;
    say = `${mon(want)} is not a full month in the data yet, so this is ${mon(ms[i])}.`;
  }
  rm = i;
  url({ month: rm === LAST ? null : ms[rm] });
  refresh().then(() => {
    $('#' + el)?.focus({ preventScroll: true });
    if (say && $('#rsay')) { // else another tab was picked
      $('#rsay').hidden = false;
      $('#rsay').textContent = say;
      $('#rm').classList.add('moved');
    }
  });
}
PG.addEventListener('change', (e) => {
  if (e.target.id === 'rm' || e.target.id === 'ry') setMonth(e);
});
const slug = () => (S ? 'my-shape' : `${kind}-${id}`).toLowerCase();
function saveCsv(name, rows) {
  const q = (v) => {
      v = String(v ?? '');
      if (/^[=+\-@]/.test(v) && isNaN(v)) v = "'" + v; // a spreadsheet would run it. A longitude is only a number
      return `"${v.replace(/"/g, '""')}"`;
    },
    u = document.createElement('a');
  u.href = URL.createObjectURL(new Blob(rows.map((r) => r.map(q).join(',') + '\r\n'), { type: 'text/csv' }));
  u.download = name;
  u.click();
}
function briefing() {
  // fixed rules over the last 12 full months, whatever the options say
  if (!D) return less('A short briefing');
  const n = ix(I0, LAST, 1),
    p = ix(I0 - 12, I0 - 1, 1),
    pn = new Map(by(n, 'p')),
    pp = new Map(by(p, 'p'));
  const mv = [...new Set([...pn.keys(), ...pp.keys()])].map((i) => {
      const x = pn.get(i) || 0,
        y = pp.get(i) || 0;
      return { q: D.problems[i], n: x, p: y, c: change(x, y, [D.problems[i]], I0, LAST) };
    }),
    ok = mv.filter((x) => !x.c.broken && x.p >= 50),
    rise = ok
      .filter((x) => x.n > x.p)
      .sort((x, y) => y.n - y.p - (x.n - x.p))
      .slice(0, 5),
    fall = ok
      .filter((x) => x.n < x.p)
      .sort((x, y) => x.n - x.p - (y.n - y.p))
      .slice(0, 3),
    br = mv.filter((x) => x.c.broken && x.n + x.p >= 50);
  const slow = by(n, 'g')
      .filter((x) => x[1] >= 50)
      .map(([g, k]) => {
        const q = p.filter((i) => D.g[i] === g);
        return { g, k, now: in14(n.filter((i) => D.g[i] === g)), was: q.length >= 50 ? in14(q) : null };
      })
      .sort((x, y) => x.now - y.now)
      .slice(0, 4),
    ads = by(n, 'a')
      .filter(([i]) => /^\d/.test(D.addr[i][0]))
      .slice(0, 5);
  const li = (x) => tr([pb0(x.q), num(x.n), num(x.p), chg(x.c)]),
    H = ['Problem', 'Now', 'Year before', 'Change'];
  return `<h2>${esc(nm())}: a short briefing</h2><p class="small">${span(I0, LAST)}, against the same months a year before. Not an official City report.</p><p><span class="big">${fmt(n.length)}</span> requests to 311, ${change(n.length, p.length).t} from ${fmt(p.length)}</p><p class="small">${CAVEAT}</p><button class="go noprint" id="prt">Print this page</button>
   <h3>What rose the most</h3>${T(H, rise.map(li), null, 'What rose')}<h3>What fell the most</h3>${T(H, fall.map(li), null, 'What fell')}<h3>Agencies that close the smallest share in 14 days</h3>${T(
     ['Agency', 'Requests', 'Closed in 14 days', 'Year before'],
     slow.map((s) => tr([esc(D.agencies[s.g][1]), num(s.k), pct(s.now), pct(s.was)])),
     ['Closed in 14 days', 'ascending'],
   )}
   <h3>Busiest addresses</h3>${T(
     ['Address', 'Requests'],
     ads.map(([i, k]) =>
       tr([
         [
           `<button class="lk" data-a="${i}" data-fix>${esc(D.addr[i][0])}</button> <br><span class="small">Most about ${esc(
             D.problems[
               by(
                 n.filter((x) => D.a[x] === i),
                 'p',
               )[0][0]
             ],
           )}</span>`,
           D.addr[i][0],
         ],
         num(k),
       ]),
     ),
     ['Requests', 'descending'],
   )}<p class="small">One person can report many times.</p>
   ${br.length ? `<p class="flag"><b>Not compared:</b> ${br.map((x) => `${esc(x.q)} (${x.c.t})`).join('; ')}. A rise or drop here would be false.</p>` : ''}<p class="show"><b>How this is made:</b> fixed rules, not written by AI. Biggest change in count, last year had at least 50, agencies with at least 50 requests.</p>${SRC}`;
}
PG.addEventListener('click', (e) => {
  const x = e.target.closest('button');
  if (!x) return;
  if (x.closest('th')) return sortBy(x);
  const d = x.dataset;
  if (d.every) return every(true);
  if (d.big) {
    PG.focus({ preventScroll: true }); // the button goes away
    return OLD[d.big]?.go?.();
  }
  if ('y' in d) return setDates(I0, LAST);
  if (x.id === 'prt') return print();
  if (x.id === 'more') {
    const s = PG.scrollTop;
    more += 60;
    page('requests');
    PG.scrollTop = s;
    PG.querySelectorAll('.rows button')[more - 60]?.focus({ preventScroll: true }); // the first new one
    return;
  }
  if (x.id === 'csv') return void bigCsv((t) => $('#csvsay') && ($('#csvsay').innerHTML = t));
  if ('alladdr' in d) {
    only = null;
    page('requests');
    return PG.focus({ preventScroll: true });
  }
  if ('rest' in d) {
    rest.go?.();
    rest.go = null;
    x.remove();
    return PG.focus({ preventScroll: true });
  }
  if (x.id === 'mcsv')
    return saveCsv(`boardstat-monthly-${slug()}-${ms[rm]}.csv`, [
      ['list', 'date_opened', 'problem', 'description', 'agency', 'status', 'status_as_of', 'address', 'source'],
      ...Object.values(LISTS).flatMap((l) =>
        l.rows.map((r) => [
          l.title,
          r.date,
          r.problem,
          r.desc,
          r.agency,
          r.status,
          asOf(YEARS.find((y) => y.year === yr(rm))),
          r.address,
          `NYC 311 service requests, NYC Open Data ${SET}. Modified by BetaNYC. Not an official City report.`,
        ]),
      ),
    ]);
  if (d.more) {
    LISTS[d.more].shown += STEP;
    return redraw(d.more, '[data-more]');
  }
  if (d.rep) {
    yearly = d.rep === 'year';
    url({ report: yearly ? 'year' : null });
    return refresh().then(() => $(`[data-rep=${d.rep}]`)?.focus({ preventScroll: true }));
  }
  if (d.p) {
    probs = [d.p];
    if (d.t) {
      descs = [d.t];
      descEx = false;
    }
    ui.closeCard();
    ui.setTab('map');
    map.getCanvas().focus({ preventScroll: true });
    return;
  }
  if (d.a) {
    const key = M().addr[+d.a][3];
    if ('fix' in d) {
      a = I0;
      b = LAST;
      from = to = others = null;
      probs = [];
      descs = [];
      status = '';
      off.clear();
    }
    ui.setTab('map');
    refresh().then(() =>
      requestAnimationFrame(() => {
        map.resize();
        const i = piles.findIndex((p) => p.at[3] === key);
        if (i < 0) return;
        openPile(i, 16.5);
        $('#card').focus();
      }),
    );
  }
});

// ---- open the page where its address says
columns();
ui.setTab('map');
await setArea(K, I, false, true);
if (K === 'draw' && r0 && kind === K && !pen) {
  startPen();
  pen = r0;
  await endPen();
}
if (S || (kind === K && id === I)) {
  // unless someone has already picked another place
  if (!initView.center) toArea({ duration: 0 });
  TW.whole = !(up0 && q0.get('disks') === '1');
  if (up0) fitted = kind + id; // the link says where to look
  columns();
  if (q0.get('card')) {
    if (canDot() && !dots()) await busiest(); // a borough's addresses come after its totals
    if (!ui.taps() && kind === K && id === I) reopen(q0.get('card'));
  }
}
if (!ui.taps() && ['changes', 'response', 'requests', 'report'].includes(t0)) {
  // unless someone has already picked another tab
  ui.setTab(t0);
  await refresh();
}
ready = true;
bar();
document.body.dataset.ready = '1'; // the browser tests wait for this
