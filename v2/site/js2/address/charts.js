// The address page's four charts, drawn with Observable Plot (200 KB, so it loads after the first numbers).
// Each one comes with the same numbers as a table (chartWithTable in lib.js).
import { VERSIONS, el, table, chartWithTable, fmtInt, fmtDate, fmtDateTime, fmtPct, monthLabel } from '../lib.js';
import { OTHER_PROBLEMS } from './count.js';

const $ = (id) => document.getElementById(id);
const BLUE = '#2359a8', GRAY = '#949494', DARK = '#414141';
const STATUS_COLORS = [BLUE, '#B8D6FF', DARK, GRAY, '#EEF4FF', '#F1F1F1'];
// Problems over time: six colors that stay visible as bar fills; the last is "Other".
const PROBLEM_COLORS = [BLUE, '#7fa8e0', DARK, '#c27c0e', '#3f8f5b', '#c8c8c8'];
// Newest year first: strong blue, then lighter, so the newest year stands out.
const YEAR_COLORS = [BLUE, '#6f9bd6', GRAY, '#c8c8c8'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Plot and the D3 it needs, as the two files their own docs offer for a <script> tag: 137 KB in two requests.
// The older pages load them as modules: 186 KB in 37 requests, four deep.
const SCRIPTS = ['d3@7.9.2/dist/d3.min.js', `@observablehq/plot@${VERSIONS.plot}/dist/plot.umd.min.js`].map((x) => `https://cdn.jsdelivr.net/npm/${x}`);
const script = (src) => new Promise((resolve, reject) => {
  const x = Object.assign(document.createElement('script'), { src, async: false, onload: resolve }); // async: false keeps their order
  x.onerror = () => { x.remove(); reject(new Error(`${src} did not load`)); };
  document.head.append(x);
});
let Plot = null;
/** Load the charts' code. False: it did not load; every chart is then its table alone. */
export async function loadPlot() {
  try {
    if (!Plot) await Promise.all(SCRIPTS.map(script));
    Plot ??= window.Plot;
  } catch (err) {
    console.error(err);
  }
  return Plot !== null;
}
/** The chart and its table; without the charts' code, the table, open, with a line that says so. */
function put(id, chart, rows, columns, caption) {
  if (Plot) {
    const c = chart();
    for (const g of c.querySelectorAll('g[aria-label]')) g.removeAttribute('aria-label'); // Plot names its layers "rule", "dot": that says nothing. The chart has a name, and a table
    return chartWithTable($(id), c, rows, columns, caption);
  }
  $(id).replaceChildren(el('p', { class: 'section-error', text: 'The chart could not load. Its numbers are in the table. Reload the page to try again.' }), table(rows, columns, caption));
}

/**
 * Plot's default width is a fixed 640px and it does not resize on its own, so a chart is drawn as wide as its
 * box, and again when that changes (page.js). Below `min` it is drawn at `min` and scaled down by CSS, so long
 * labels still fit on a phone.
 */
const width = (id, min = 320) => Math.max(min, Math.floor($(id)?.clientWidth || 640));
/** Y-axis ticks for small counts: whole numbers only (no "0.5 requests"). */
const countY = (max) => (max <= 8 ? { ticks: Array.from({ length: Math.max(1, max) + 1 }, (_, i) => i), tickFormat: 'd' } : { tickFormat: '~s' });

/** Days of a month (YYYY-MM) that the chosen dates and the data cover, or null if the whole month. */
export function partialSpan(ym, from, to) {
  const [y, m] = ym.split('-').map(Number);
  const first = `${ym}-01`, last = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  const a = from > first ? from : first, b = to < last ? to : last;
  return a === first && b === last ? null : [a, b];
}
const spanText = (sp) => (sp ? `partial month: ${fmtDate(sp[0])}${sp[0] === sp[1] ? '' : ` to ${fmtDate(sp[1])}`} only` : '');

/** Marks for name-change months (typechanges.js): [{ x, label, right, changes }], right = label on the left of the line. */
function breakMarks(breaks, tc) {
  if (!breaks.length) return [];
  const tip = (b) => b.changes.map((c) => tc.changeText(c)).join('\n');
  const text = (list, textAnchor, dx) => Plot.text(list, { x: 'x', frameAnchor: 'top', text: 'label', textAnchor, dx, dy: 2, fill: DARK, fontSize: 11, title: tip });
  return [
    Plot.ruleX(breaks, { x: 'x', stroke: DARK, strokeWidth: 1, strokeDasharray: '4,3' }),
    text(breaks.filter((b) => !b.right), 'start', 4),
    text(breaks.filter((b) => b.right), 'end', -4),
  ];
}
const breakAria = (breaks, tc) => (breaks.length
  ? ` Dashed vertical lines mark months when a problem name was first or last used: ${breaks.map((b) => tc.longMonth(b.month)).join(', ')}.`
  : '');
/** The list under Requests per month: each change in a sentence, and a link to the Help page. */
function breakNote(breaks, tc) {
  const all = breaks.flatMap((b) => b.changes), MAX = 8;
  const items = all.slice(0, MAX).map((c) => el('li', { text: tc.changeText(c) }));
  if (all.length > MAX) items.push(el('li', { text: `and ${fmtInt(all.length - MAX)} more name changes in these months.` }));
  return el('div', { class: 'muted name-changes' },
    el('p', { text: 'Some problem names were first or last used in these months (the dashed lines), so a line can start or drop there. Often the City renamed or split the problem, and people kept reporting the same things under a new name.' }),
    el('ul', {}, items),
    el('p', {}, el('a', { href: tc.NAME_CHANGES_HELP, text: 'See what changed' }), '.'));
}

/** Requests per month as one line per calendar year (used for ranges over 13 months). */
function yearChart(rows, title, breaks, tc) {
  const pts = rows.map((r) => ({ year: r.ym.slice(0, 4), month: MONTHS[Number(r.ym.slice(5, 7)) - 1], ym: r.ym, n: r.n, partial: !!r.span, span: r.span, series: r.ym.slice(0, 4) }));
  const years = [...new Set(pts.map((d) => d.year))].sort().reverse();
  const range = years.map((_, i) => YEAR_COLORS[Math.min(i, YEAR_COLORS.length - 1)]);
  const full = pts.filter((d) => !d.partial), part = pts.filter((d) => d.partial);
  const marks = [Plot.ruleY([0])];
  // Oldest first, so the newest year is drawn on top.
  for (const y of [...years].reverse()) {
    const newest = y === years[0], line = full.filter((d) => d.year === y);
    marks.push(
      Plot.lineY(line, { x: 'month', y: 'n', stroke: 'year', strokeWidth: newest ? 3 : 1.5 }),
      Plot.dot(line, { x: 'month', y: 'n', stroke: 'year', fill: 'white', r: newest ? 3.5 : 2.5, tip: true, title }),
    );
  }
  const at = (b) => Number(b.month.slice(5, 7));
  marks.push(
    Plot.dot(part, { x: 'month', y: 'n', stroke: 'year', fill: 'none', strokeDasharray: '2,2', r: 5, tip: true, title }),
    Plot.text(part, { x: 'month', y: 'n', text: () => 'partial', textAnchor: 'end', dx: -8, dy: -8, fill: DARK, fontSize: 11 }),
    ...breakMarks(breaks.map((b) => ({ ...b, x: MONTHS[at(b) - 1], right: at(b) > 6, label: `${MONTHS[at(b) - 1]} ${b.month.slice(0, 4)}: name change` })), tc),
  );
  return Plot.plot({
    ariaLabel: 'Requests per month, one line per year',
    ariaDescription: `Line chart with one line per calendar year (${[...years].reverse().join(', ')}), months January to December along the bottom. The newest year is the thickest line.` +
      (part.length ? ' Months with only some days are shown as separate hollow dots, not joined to the line.' : '') + breakAria(breaks, tc),
    width: width('monthly'), height: 280, marginLeft: 56,
    x: { type: 'point', domain: MONTHS, label: null },
    y: { label: 'Requests', grid: true, ...countY(Math.max(...pts.map((d) => d.n))) },
    color: { type: 'ordinal', domain: years, range, legend: true },
    marks,
  });
}

/**
 * Requests per month. rows: monthly() in count.js. A month is "partial" when the dates or the end of the data
 * cut it short; it is a hollow dot off the line, so a short month never looks like a drop. first: the first
 * day in the data. waiting: the year before is not in yet; failed: why it did not come. tc: typechanges.js,
 * when the page is filtered to a problem.
 */
export function drawMonthly(rows, s, { first, end, newest, last, waiting, failed, tc }) {
  const breaks = tc && rows.length ? tc.markerMonths(tc.changesFor(s, rows[0].ym, rows[rows.length - 1].ym)) : [];
  // A year-earlier month is only shown if the data covers all of its matching days.
  for (const r of rows) {
    r.span = partialSpan(r.ym, s.start, end);
    const day = (r.span ?? [`${r.ym}-01`])[0].slice(8);
    if (`${Number(r.ym.slice(0, 4)) - 1}${r.ym.slice(4)}-${day}` < first) r.n_prior = null;
    else if (waiting) { r.n_prior = null; r.wait = true; }
  }
  const missing = rows.some((r) => r.wait);
  const data = rows.flatMap((r) => {
    const d = { date: new Date(`${r.ym}-01T12:00:00`), ym: r.ym, partial: !!r.span, span: r.span };
    return [{ ...d, series: 'This period', n: r.n }, ...(r.n_prior != null ? [{ ...d, series: 'Same month a year earlier', n: r.n_prior }] : [])];
  });
  const full = data.filter((d) => !d.partial), part = data.filter((d) => d.partial);
  const hasPrior = data.some((d) => d.series !== 'This period');
  const title = (d) => `${monthLabel(d.ym)}: ${fmtInt(d.n)} (${d.series}${d.partial ? `; ${spanText(d.span)}` : ''})`;
  // More than 13 months: one line per calendar year, so years sit on top of each other.
  const byYear = rows.length > 13;
  put('monthly', () => (byYear ? yearChart(rows, title, breaks, tc) : Plot.plot({
    ariaLabel: 'Requests per month',
    ariaDescription: 'Line chart of requests per month for the filtered requests' + (hasPrior ? ', with the same month a year earlier where available' : '') +
      (part.length ? '. Months with only some days are shown as separate hollow dots, not joined to the line.' : '.') + breakAria(breaks, tc),
    width: width('monthly'), height: 260, marginLeft: 56,
    x: { type: 'utc', label: null, ticks: 6, tickFormat: '%b %Y' },
    y: { label: 'Requests', grid: true, ...countY(Math.max(0, ...data.map((d) => d.n))) },
    color: { domain: missing ? ['This period'] : ['This period', 'Same month a year earlier'], range: [BLUE, GRAY], legend: hasPrior || missing },
    marks: [
      Plot.ruleY([0]),
      Plot.lineY(full, { x: 'date', y: 'n', stroke: 'series', strokeWidth: 2 }),
      Plot.dot(full, { x: 'date', y: 'n', stroke: 'series', fill: 'white', symbol: 'series', tip: true, title }),
      Plot.dot(part, { x: 'date', y: 'n', stroke: 'series', fill: 'none', strokeDasharray: '2,2', r: 5, tip: true, title }),
      Plot.text(part.filter((d) => d.series === 'This period'), { x: 'date', y: 'n', text: () => 'partial', textAnchor: 'end', dx: -8, dy: -8, fill: DARK, fontSize: 11 }),
      ...breakMarks(breaks.map((b) => ({ ...b, x: new Date(`${b.month}-01T12:00:00`), right: rows.findIndex((r) => r.ym === b.month) >= rows.length / 2, label: 'Name change' })), tc),
    ],
  })), rows, [
    { key: 'ym', label: 'Month', fmt: (v, r) => (r.span ? `${monthLabel(v)} (${spanText(r.span)})` : monthLabel(v)) },
    { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
    { key: 'n_prior', label: 'Same days a year earlier', num: true, fmt: (v, r) => (v != null ? fmtInt(v) : !r.wait ? 'not in data' : failed ? 'not loaded' : 'loading…') },
  ], 'Requests per month');
  const note = (text, cls = 'muted') => $('monthly').append(el('p', { class: cls, text }));
  if (missing) failed ? note(failed, 'muted prior-failed') : note('Loading the same months a year earlier…', 'muted prior-loading');
  if (breaks.length) $('monthly').append(breakNote(breaks, tc));
  if (byYear) note('Each line is one calendar year, so you can compare the same month across years. The newest year is the thickest line. The table lists every month.');
  if (part.length) {
    const list = rows.filter((r) => r.span).map((r) => `${monthLabel(r.ym)} (${spanText(r.span).replace('partial month: ', '')})`).join(' and ');
    note(`Hollow dots are partial months, so they are lower than a full month would be: ${list}. The newest request in the data is from ${newest ? fmtDateTime(newest.replace(' ', 'T')) : fmtDate(last)}, because the city publishes 311 data with a delay.${missing ? '' : ' Year-earlier values cover the same days, up to the same time, one year earlier.'}`);
  }
}

const noneMatch = (id) => $(id).replaceChildren(el('p', { text: 'No requests match these filters.' }));

/** The agencies with the most requests, split by status. rows: agencyStatus() in count.js. */
export function drawAgency(rows) {
  // Only 6 colors can be told apart, so keep Closed plus the 4 most common other statuses and group the rest
  // as "Other statuses" (the table keeps every status).
  const totals = new Map();
  for (const r of rows) totals.set(r.status, (totals.get(r.status) || 0) + r.n);
  const keep = new Set(['Closed', ...[...totals].filter(([st]) => st !== 'Closed').sort((x, y) => y[1] - x[1]).slice(0, STATUS_COLORS.length - 2).map(([st]) => st)]);
  const OTHER = 'Other statuses';
  const bars = rows.map((r) => (keep.has(r.status) ? r : { ...r, status: OTHER }));
  const statuses = [...new Set(bars.map((r) => r.status))].sort((a, b) => (a === 'Closed' ? -1 : b === 'Closed' ? 1 : a === OTHER ? 1 : b === OTHER ? -1 : a.localeCompare(b)));
  put('agency', () => Plot.plot({
    ariaLabel: 'Requests by agency and status',
    ariaDescription: 'Stacked horizontal bars: one bar per agency (top 8), split by request status.',
    width: width('agency'), marginLeft: 70, height: 40 + 34 * new Set(rows.map((r) => r.agency)).size,
    x: { label: 'Requests', grid: true, tickFormat: '~s' }, y: { label: null },
    color: { domain: statuses, range: STATUS_COLORS, legend: true },
    marks: [Plot.barX(bars, { y: 'agency', x: 'n', fill: 'status', stroke: DARK, strokeWidth: 0.5, sort: { y: '-x' }, tip: true }), Plot.ruleX([0])],
  }), rows, [
    { key: 'agency', label: 'Agency' }, { key: 'status', label: 'Status' }, { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
  ], 'Requests by agency and status (top 8 agencies)');
}

/** Requests per month, split by the five most common problems. rows: timeline() in count.js. here: "this address". */
export function drawTimeline(rows, here) {
  if (!rows.length) return noneMatch('timeline');
  const add = (key) => { const m = new Map(); for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + r.n); return m; };
  const types = [...add('t')].sort((a, b) => (a[0] === OTHER_PROBLEMS ? 1 : b[0] === OTHER_PROBLEMS ? -1 : b[1] - a[1])).map(([t]) => t);
  put('timeline', () => Plot.plot({
    ariaLabel: `Requests at ${here} per month, by problem`,
    ariaDescription: `Stacked bars, one per month, split into ${types.join(', ')}.`,
    width: width('timeline'), height: 280, marginLeft: 56,
    x: { type: 'utc', label: null, tickFormat: '%b %Y', ticks: 6 },
    y: { label: 'Requests', grid: true, ...countY(Math.max(...add('ym').values())) },
    color: { domain: types, range: types.map((t, i) => (t === OTHER_PROBLEMS ? PROBLEM_COLORS[5] : PROBLEM_COLORS[Math.min(i, 4)])), legend: true },
    marks: [
      Plot.rectY(rows.map((r) => ({ ...r, date: new Date(`${r.ym}-01T00:00:00Z`) })), { x: 'date', interval: 'month', y: 'n', fill: 't', stroke: DARK, strokeWidth: 0.5, inset: 0.5, tip: true,
        title: (d) => `${monthLabel(d.ym)}: ${fmtInt(d.n)} ${d.t}` }),
      Plot.ruleY([0]),
    ],
  }), rows, [
    { key: 'ym', label: 'Month', fmt: (v) => monthLabel(v) }, { key: 't', label: 'Problem' }, { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
  ], `Requests at ${here} per month, by problem`);
}

/** This address's mix of problems next to its two districts'. rows: shares() in count.js. names: the three places. */
export function drawShares(rows, here, names) {
  if (!rows.length) return $('acmp').replaceChildren(el('p', { text: `No requests at ${here} in these dates.` }));
  const long = rows.flatMap((r) => [r.a, r.d, r.c].map((v, i) => ({ t: r.t, where: names[i], share: v ?? 0 })));
  put('acmp', () => Plot.plot({
    ariaLabel: `Share of top request types: ${here}, its community district, its council district`,
    ariaDescription: `Dot chart comparing each top request type's share of requests at ${here}, in its community district, and in its council district.`,
    width: width('acmp', 420), marginLeft: 180, height: 50 + 30 * rows.length,
    x: { label: 'Share of requests', tickFormat: '.0%', grid: true },
    y: { label: null, domain: rows.map((r) => r.t) },
    color: { domain: names, range: [BLUE, DARK, GRAY], legend: true },
    symbol: { domain: names, range: ['circle', 'square', 'triangle'] },
    marks: [Plot.dot(long, { x: 'share', y: 't', fill: 'where', symbol: 'where', r: 5, tip: true })],
  }), rows, [
    { key: 't', label: 'Problem' },
    ...['a', 'd', 'c'].map((key, i) => ({ key, label: names[i], num: true, fmt: fmtPct })),
  ], `Share of requests by problem: ${here} and its districts`);
}
