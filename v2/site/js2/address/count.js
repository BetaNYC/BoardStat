// Every number on the address page, from its requests (rows.js). No page and no network in here, so
// v2/tests-js can test it, and v2/tests-same compares it with the SQL it replaced (filtersql.js and
// district.js before version 2.0). `s` is the applied filters (filterstate.js); dates are YYYY-MM-DD.
import { NOT_CLOSED, isLot } from '../filterstate.js';

const DAY = 864e5;
const NONE = '(none)';
const ms = (iso) => Date.parse(iso);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const byName = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
// One address has 240,000 requests. Math.min(...list) fails on a list that long.
const least = (v) => v.reduce((x, y) => (y < x ? y : x), Infinity);
const greatest = (v) => v.reduce((x, y) => (y > x ? y : x), -Infinity);

/** A test for the requests that match the filters. The skip options leave one filter out. */
export function matcher(s, { skipType, skipDates, skipDesc, skipStatus, skipAgency } = {}) {
  const t0 = ms(s.start), t1 = ms(s.end) + DAY;
  const types = new Set(s.types), agencies = new Set(s.agencies), descs = new Set(s.descs);
  return (r) =>
    (skipDates || (r.created >= t0 && r.created < t1))
    && (skipType || !types.size || types.has(r.type))
    && (skipAgency || !agencies.size || agencies.has(r.agency))
    && (skipDesc || !descs.size || descs.has(r.desc ?? NONE) !== Boolean(s.descEx))
    && (skipStatus || !s.status || (s.status === NOT_CLOSED ? r.open : r.status === s.status))
    // a tax lot view keeps every request at its own address too (some have no lot, or another one)
    && (r.addr === s.addr || Boolean(s.bbl && r.lot === s.bbl));
}
export const pick = (rows, s, skip) => rows.filter(matcher(s, skip));

/** Groups of rows by a key, as [key, rows], in the order they first appear. */
function group(rows, key) {
  const m = new Map();
  for (const r of rows) {
    const k = key(r);
    m.has(k) ? m.get(k).push(r) : m.set(k, [r]);
  }
  return [...m];
}
const most = (x, y) => y.n - x.n;
/** The value most rows have; the first one, if two are as common. */
export function commonest(values) {
  let best = null, n = 0;
  for (const [v, l] of group(values.filter((v) => v !== null && v !== undefined), (v) => v)) if (l.length > n) [best, n] = [v, l.length];
  return best;
}
export function median(v) {
  if (!v.length) return null;
  const l = [...v].sort((x, y) => x - y), h = l.length / 2;
  return l.length % 2 ? l[h - 0.5] : (l[h - 1] + l[h]) / 2;
}
const mean = (v) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : null);
/** Days to close, of the requests marked Closed that have a close date that can be right. */
const closedDays = (rows) => rows.filter((r) => r.status === 'Closed' && r.days !== null).map((r) => r.days);
const named = (rows) => rows.find((r) => r.agencyName !== null)?.agencyName ?? null;

export function kpis(rows) {
  const d = closedDays(rows);
  return { n: rows.length, open: rows.filter((r) => r.open).length, med: median(d), avg: mean(d) };
}
export const topTypes = (rows) =>
  group(rows, (r) => r.type).map(([t, l]) => ({ t, n: l.length, med: median(closedDays(l)) })).sort((x, y) => most(x, y) || byName(x.t, y.t)).slice(0, 10);
export const descriptions = (rows, type) =>
  group(rows.filter((r) => r.type === type), (r) => r.desc ?? NONE).map(([d, l]) => ({ d, n: l.length })).sort((x, y) => most(x, y) || byName(x.d, y.d)).slice(0, 15);
export const byAgency = (rows) =>
  group(rows, (r) => r.agency).map(([agency, l]) => {
    const d = closedDays(l);
    return { agency, agency_name: named(l), n: l.length, open_n: l.filter((r) => r.open).length, closed_n: l.filter((r) => r.status === 'Closed').length, med: median(d), avg: mean(d) };
  }).sort((x, y) => most(x, y) || byName(x.agency, y.agency));
/** Requests from before the From date that are still open, by agency. */
export const backlog = (rows, s) =>
  group(pick(rows, s, { skipDates: true, skipStatus: true }).filter((r) => r.open && r.created < ms(s.start)), (r) => r.agency)
    .map(([agency, l]) => ({ agency, agency_name: named(l), n: l.length, oldest: iso(least(l.map((r) => r.created))) }))
    .sort((x, y) => most(x, y) || byName(x.agency, y.agency));
/** The eight agencies with the most requests, split by status. */
export function agencyStatus(rows) {
  const top = new Set(byAgency(rows).slice(0, 8).map((a) => a.agency));
  return group(rows.filter((r) => top.has(r.agency) && r.agency !== null), (r) => `${r.agency}|${r.status ?? 'Unknown'}`)
    .map(([, l]) => ({ agency: l[0].agency, status: l[0].status ?? 'Unknown', n: l.length }))
    .sort((x, y) => byName(x.agency, y.agency) || byName(x.status, y.status));
}
export const OTHER_PROBLEMS = 'Other problems';
/** Requests each month, split by the five most common problems. */
export function timeline(rows) {
  const top = new Set(topTypes(rows).slice(0, 5).map((x) => x.t));
  return group(rows, (r) => `${r.ym}|${top.has(r.type) ? r.type : OTHER_PROBLEMS}`)
    .map(([k, l]) => ({ ym: k.slice(0, 7), t: k.slice(8), n: l.length }))
    .sort((x, y) => byName(x.ym, y.ym) || byName(x.t, y.t));
}

/** The time n years before t. February 29 becomes February 28. */
function yearsBefore(t, n = 1) {
  const d = new Date(t), m = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() - n);
  if (d.getUTCMonth() !== m) d.setUTCDate(0);
  return d.getTime();
}
const pad = (n) => String(n).padStart(2, '0');
/** Every month from day a to day b, as YYYY-MM. */
export function monthsOf(a, b) {
  const out = [];
  for (let y = +a.slice(0, 4), m = +a.slice(5, 7); `${y}-${pad(m)}-01` <= b; m === 12 ? (y++, m = 1) : m++) out.push(`${y}-${pad(m)}`);
  return out;
}
/**
 * Requests per month, and the same days a year earlier (n_prior). first: the first day in the data. newest:
 * when its newest request was made, 'YYYY-MM-DD HH:MM:SS'. end: the last day to count (the To date, or the
 * last day in the data). At the end of the data the year before stops at the same minute as the newest request.
 */
export function monthly(rows, s, { first, newest, end, last }) {
  const now = new Map(group(pick(rows, s), (r) => r.ym).map(([k, l]) => [k, l.length]));
  const from = Math.max(yearsBefore(ms(s.start)), ms(first));
  const to = newest && end === last ? yearsBefore(Date.parse(`${newest.replace(' ', 'T')}Z`)) + 1 : yearsBefore(ms(end) + DAY);
  const prior = new Map(group(pick(rows, s, { skipDates: true }).filter((r) => r.created >= from && r.created < to), (r) => `${+r.ym.slice(0, 4) + 1}${r.ym.slice(4)}`).map(([k, l]) => [k, l.length]));
  return monthsOf(s.start, end).map((ym) => ({ ym, n: now.get(ym) ?? 0, n_prior: prior.get(ym) ?? null }));
}

/** This address's mix of problems (only the dates apply) next to the same shares in its two districts. */
export function shares(rows, s, cd, cc) {
  const mine = pick(rows, s, { skipType: true, skipDesc: true, skipStatus: true, skipAgency: true });
  const share = (l) => {
    const m = new Map();
    for (const { t, n } of l) m.set(t, (m.get(t) ?? 0) + n);
    const all = [...m.values()].reduce((x, y) => x + y, 0);
    return new Map([...m].map(([t, n]) => [t, n / all]));
  };
  const d = share(cd), c = share(cc);
  return group(mine, (r) => r.type).map(([t, l]) => ({ t, a: l.length / mine.length, d: d.get(t) ?? null, c: c.get(t) ?? null }))
    .sort((x, y) => y.a - x.a || byName(x.t, y.t)).slice(0, 10);
}

/** Where the address is, from its own requests: each one is what most of them say. The spot is the middle of the requests whose spot is read. */
export function whereIs(rows, cell) {
  const all = (c) => rows.map((r) => cell(r, c)), at = (c) => median(all(c).filter((v) => v !== null));
  // The lot with the most requests. A tie goes to the lot used most recently, then to the lower number.
  const lots = group(rows.filter((r) => isLot(r.lot)), (r) => r.lot).map(([b, l]) => ({ b, n: l.length, last: greatest(l.map((r) => r.created)) }))
    .sort((x, y) => most(x, y) || y.last - x.last || byName(x.b, y.b));
  return { zip: commonest(all('incident_zip')), cd: commonest(all('area_community_district')), cc: commonest(all('area_council_district')),
    boro: commonest(all('borough')), lng: at('longitude'), lat: at('latitude'), bbl: lots[0]?.b ?? null };
}
/** The addresses on tax lot `lot`, and the other lots 311 has for the page's own address, for these filters. */
export function sameLot(rows, s, lot) {
  const on = pick(rows, { ...s, bbl: lot }).filter((r) => r.addr !== null);
  const other = pick(rows, { ...s, bbl: '' }).filter((r) => isLot(r.lot) && r.lot !== lot);
  return {
    here: group(on, (r) => r.addr).map(([a, l]) => ({ a, n: l.length })).sort((x, y) => most(x, y) || byName(x.a, y.a)),
    otherLots: group(other, (r) => r.lot).map(([b, l]) => ({ b, n: l.length })).sort((x, y) => most(x, y) || byName(x.b, y.b)),
  };
}

/** Newest first, as the list shows them. */
export const newestFirst = (rows, key) => rows.map((r) => [r, String(key(r))]).sort((x, y) => y[0].created - x[0].created || byName(x[1], y[1])).map((x) => x[0]);
/** Oldest first, as the CSV has them. */
export const oldestFirst = (rows, key) => rows.map((r) => [r, String(key(r))]).sort((x, y) => x[0].created - y[0].created || byName(x[1], y[1])).map((x) => x[0]);

/**
 * The filter form's lists (filterform.js), from the district's requests in choices() of rows.js. Most requests
 * in the dates first, then most in all, then by name; or A to Z, when order() says 'az'.
 */
export function formLists(all, order) {
  const rank = (rows, key) => group(rows, key).map(([k, l]) => ({ k, l, now: l.filter((r) => r.inDates).length }))
    .sort((x, y) => y.now - x.now || y.l.length - x.l.length || byName(x.k, y.k));
  const sorted = (list, key = (v) => v) => (order() === 'az' ? [...list].sort((a, b) => String(key(a)).localeCompare(String(key(b)), 'en', { sensitivity: 'base', numeric: true })) : list);
  const among = (agencies = [], types = []) => all.filter((r) => (!agencies.length || agencies.includes(r.agency)) && (!types.length || types.includes(r.type)));
  return {
    problems: async (agencies) => sorted(rank(among(agencies), (r) => r.type).map((x) => x.k)),
    descriptions: async (types, agencies) => sorted(rank(among(agencies, types), (r) => r.desc).map((x) => x.k)),
    agencies: async () => sorted(rank(all, (r) => r.agency).map((x) => ({ agency: x.k, label: named(x.l) })), (r) => r.agency),
    statuses: async () => {
      const l = rank(all.filter((r) => r.status !== null), (r) => r.status).map((x) => x.k);
      return l.includes('Closed') ? l : [...l, 'Closed'];
    },
  };
}
