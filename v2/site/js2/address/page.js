// The address page: every 311 request at one address, or on its whole tax lot. This file only connects the
// parts: rows.js reads the data, count.js counts, panels.js and charts.js draw, filterform.js runs the filters.
//
// The numbers come first, from the requests in the chosen dates. What needs more data follows by itself, one
// thing at a time so a slow phone is not asked for everything at once: the charts' code, where each request is,
// the year before with older open requests, the tax lot, the districts to compare with, the map, and last the
// lists in the filter form. If one of them does not load, its section says so and offers to try again.
import { loadList, madeAt, checkFiles, yearWithout, getLines, sharesOf } from '../data311.js';
import { csvSafe, el, setStatus, fmtInt, fmtDate, renderDataStatus, renderChanges, monthLabel } from '../lib.js';
import { NOT_CLOSED, filtersFromParams, filtersToParams, describeFilters, keepKnownStatus, isLot, getListOrder } from '../filterstate.js';
import { createFilterForm, DATE_ORDER_MSG, matchMsg } from '../filterform.js';
import { parsePlace } from '../place.js';
import { priorFrom, monthsBefore, loadFailedText } from '../loadplan.js';
import { reportLinkHref } from '../report.js';
import '../ui/pickers.js';
import '../tabs.js'; // the links to the map go back to it as it was left. It never had this page's address
import { addressRows, cell, csvRow, CSV_COLUMNS, WHERE } from './rows.js';
import * as count from './count.js';
import * as panel from './panels.js';
import * as chart from './charts.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const { geo, id } = parsePlace(params);
const ADDR = params.get('addr') ?? '';

/** A page with nothing to show: say why, and no filter panel. */
function stop(title, ...line) {
  $('title').textContent = title;
  $('as-of').replaceChildren(...line);
  $('filters-bar').hidden = true;
  $('filters').hidden = true;
}

// ---- what the page knows once the file list is in
let LIST, first, end, viewStart, now, newest, store, form;
// ---- what it shows. s: the applied filters. Only Apply, Reset and the buttons in the panels change them.
let s, boot = null, all = [], shown = [], total = 0, listPage = 0, chosenType = null, lot = null, mapCtx = null;
// ---- what has loaded for the current filters. turn: the newest choice. drawn: the choice whose numbers are on the page. Every answer
// that comes in asks if its turn is still the newest, and nothing is drawn while drawn is behind turn (#228).
let turn = 0, drawn = 0, failedOnce = false, charts = false, placed = false, before = '', shares = null, listsFor = '';

const defaults = () => ({ start: viewStart, end });
const defaultFilters = () => ({ ...defaults(), agencies: [], types: [], descs: [], descEx: false, status: '', addr: ADDR, bbl: s?.bbl ?? '' });
const applyNow = (fn) => form.applyNow(fn);
const here = () => (s.bbl ? 'this address and its tax lot' : 'this address');
const labelOf = (g, i) => LIST.areas[g]?.ids[i]?.label ?? `${g.toUpperCase()} ${i}`;
const lastDay = () => (newest && newest.slice(0, 10) < end ? newest.slice(0, 10) : end);
const mb = (n) => `${Math.max(0.1, n / 1e6).toFixed(1)} MB`;

// ---- drawing
/** Everything that needs only the requests in the chosen dates. */
function drawNumbers() {
  shown = count.pick(all, s);
  total = shown.length;
  fresh('kpis', 'agency-resp');
  panel.drawKpis(count.kpis(shown));
  drawTop();
  panel.drawAgencies(count.byAgency(shown), s, applyNow);
}
function drawTop() {
  fresh('top', 'descriptors');
  panel.drawTop(count.topTypes(shown), chosenType, (t) => { chosenType = chosenType === t ? null : t; drawTop(); });
  panel.drawDescriptions(chosenType ? count.descriptions(count.pick(all, s, { skipDesc: true }), chosenType) : [], chosenType, s, applyNow);
}
const beforeKey = () => `${s.start}|${priorFrom(s, first)}`;
async function drawMonthly(failed = null) {
  const last = lastDay(), to = s.end < last ? s.end : last;
  const n = turn, tc = s.types.length ? await import('../typechanges.js').catch(() => null) : null;
  if (n !== turn || drawn !== turn) return;
  fresh('monthly');
  chart.drawMonthly(count.monthly(all, s, { first, newest, end: to, last }), s, { first, end: to, newest, last, waiting: before !== beforeKey(), failed, tc });
}
async function drawCharts() {
  if (!charts || drawn !== turn) return;
  const n = turn;
  await drawMonthly();
  if (n !== turn) return;
  fresh('agency', 'timeline');
  chart.drawAgency(count.agencyStatus(shown));
  chart.drawTimeline(count.timeline(shown), here());
  if (shares) drawShares();
}
function drawShares() {
  fresh('acmp');
  const names = [`${here().charAt(0).toUpperCase()}${here().slice(1)}`, shares.cd ? labelOf('cd', shares.cd) : 'Community district', shares.cc ? labelOf('cc', shares.cc) : 'Council district'];
  chart.drawShares(count.shares(all, s, shares.rows.cd ?? [], shares.rows.cc ?? []), here(), names);
}
const drawBacklog = () => (fresh('backlog'), panel).drawBacklog(count.backlog(all, s), s.start, first, (agency) => {
  applyNow(() => ({ end: panel.dayBefore(s.start), start: first, status: NOT_CLOSED, ...(agency ? { agencies: [agency] } : {}) }));
  $('filters-bar').scrollIntoView({ block: 'start' });
});
let sorted = null; // null: the list of this choice is not in yet
const drawList = () => { fresh('detail', 'page-label'); $('download').disabled = false; panel.drawList(sorted, listPage, now, LIST.generated_at); };

// ---- loading
/** What shows a number. While new filters load, and if they fail, the last ones' numbers are not on the page: they would be read as the new ones. */
const NUMBERS = ['kpis', 'top', 'descriptors', 'monthly', 'timeline', 'acmp', 'acmp-note', 'agency-resp', 'agency', 'backlog', 'map', 'map-note', 'detail', 'page-label', 'same-lot'];
function old() {
  for (const x of NUMBERS) $(x).classList.add('old');
  shares = null;
}
function fresh(...ids) { for (const x of ids) $(x).classList.remove('old'); }
const progress = (n) => (done, size) => { if (n === turn) setStatus($('status'), `Loading requests from ${fmtDate(s.start)} on… ${mb(done)} of ${mb(size)}`); };

/** "Report a data problem" hands over this page's place, dates and filters, never the address. */
const reportLink = () => { $('report-link').href = reportLinkHref('address.html', filtersToParams(geo, id, s, defaults())); };

async function refresh() {
  const n = ++turn;
  trackFilters();
  reportLink();
  form.render();
  describeForPrint();
  listPage = 0;
  sorted = null;
  for (const x of ['prev', 'next', 'download']) $(x).disabled = true; // they are about the list
  setStatus($('status'), 'Updating…');
  old();
  const early = boot; // what the page asked for as it opened. It is only for the dates it opened with
  boot = null;
  try {
    await checkFiles();
    if (n !== turn) return;
    // A status in a link counts only if the district's requests have it.
    if (keepKnownStatus(s, []) !== s) {
      const has = await store.statuses();
      if (n !== turn) return;
      s = keepKnownStatus(s, has);
      form.set(s);
      reportLink();
    }
    await (early?.start === s.start && early.end === s.end ? early.rows : store.period(s.start, s.end, progress(n)));
    if (n !== turn) return;
    if (!newest) {
      const t = await store.newest();
      if (n !== turn) return;
      if (t !== null) newest = new Date(t).toISOString().slice(0, 19).replace('T', ' ');
    }
    const rows = await store.rows();
    if (n !== turn) return;
    all = rows;
    drawn = n;
    drawNumbers();
    await drawCharts();
    if (n !== turn) return;
  } catch (err) {
    if (n !== turn) return;
    console.error(err);
    failedOnce = true;
    return panel.drawFailed('status', loadFailedText(err), refresh, err);
  }
  failedOnce = false;
  // A link can carry dates in the wrong order: say so instead of just "0 requests match."
  setStatus($('status'), s.start > s.end ? DATE_ORDER_MSG : matchMsg(total));
  form.afterRedraw(); // after the form's own Apply or Reset on a phone: close the panel, focus its toggle
  if (n === turn) await theRest(n);
}

/** What follows the numbers. Each step runs alone; one that fails says so in its own section, and the next one goes on. */
async function theRest(n) {
  const step = async (work, failed) => {
    if (n !== turn) return;
    try { await work(); } catch (err) {
      console.error(err);
      if (n === turn) { failedOnce = true; failed(err); }
    }
  };
  const again = (where, text) => (err) => { fresh(where); panel.drawFailed(where, text, refresh, err); };
  await step(async () => {
    const first = !charts;
    await chart.loadPlot();
    charts = true;
    if (first && n === turn) await drawCharts();
  }, () => {});
  await step(async () => {
    await store.place(shown);
    if (n !== turn) return;
    sorted = count.newestFirst(shown, (r) => cell(r, 'unique_key'));
    drawList();
    drawLinks();
  }, again('detail', 'The list of requests did not load.'));
  await step(async () => {
    await store.rest(linkedFrom());
    if (n !== turn) return;
    const rows = await store.rows();
    if (n !== turn) return;
    before = beforeKey();
    all = rows;
    await store.place(inScope(), shown.length ? WHERE : undefined); // the spot itself is known, from the chosen dates
    if (n !== turn) return;
    drawLinks();
    linked = true;
    drawBacklog();
    await drawMonthly();
    if (n !== turn) return;
    $('monthly-live').textContent = 'Requests per month now shows the same months a year earlier.';
  }, (err) => {
    const text = 'The same months a year earlier could not be loaded, so that line is left out. Everything else on this page is complete. Reload the page, or change a filter and press Apply filters, to try again.';
    again('backlog', 'Older requests did not load.')(err);
    drawMonthly(text);
    $('monthly-live').textContent = text;
  });
  await step(async () => {
    if (!lot) return;
    await store.period(s.start, s.end, null, lot);
    const rows = await store.rows();
    if (n !== turn) return;
    all = rows;
    fresh('same-lot');
    panel.drawSameLot(count.sameLot(all, s, lot), lot, { geo, id, s, defaults: defaults() });
  }, (err) => { $('same-lot').hidden = false; again('same-lot', 'The other addresses on this tax lot did not load.')(err); });
  await step(compare, again('acmp', 'The shares for the two districts did not load.'));
  await step(drawMap, again('map-note', 'The map could not load. Every number on this page is also in the tables.'));
  await step(async () => {
    const key = `${s.start}|${s.end}`;
    if (listsFor === key) return;
    const has = await store.choices(s.start, s.end);
    if (n !== turn) return;
    choices = has;
    listsFor = key;
    await form.fillLists();
    showChoices(true);
  }, () => showChoices(false));
  await olderYears(n);
}
/** The page is done. Read the older years too, half a year at a time, newest first, so an earlier From date is quick. It stops when someone picks
 *  something else (what is on its way then is finished, and shared: most picks here are for older dates), and is off when the browser saves data. */
async function olderYears(n) {
  if (navigator.connection?.saveData) return;
  try {
    for (let y = +end.slice(0, 4); y >= +first.slice(0, 4); y--)
      for (const [a, b] of [['07-01', '12-31'], ['01-01', '06-30']]) if (n === turn) await store.period(`${y}-${a}`, `${y}-${b}`);
  } catch (err) {
    console.info('older years:', err.message); // nobody asked for them yet
  }
}

/** The requests that say where the address is: every open one, and closed ones since a year before the From date
 *  the page opened with. The first requests in say it, and the older ones confirm it; then it stays. */
let place = null, linked = false;
const linkedFrom = () => priorFrom(s, first) ?? (linked ? null : monthsBefore(viewStart, 12));
const inScope = () => (linked ? [] : all.filter((r) => r.addr === ADDR && (r.open || r.created >= Date.parse(linkedFrom()))));
function drawLinks() {
  if (linked) return;
  const rows = inScope().filter((r) => r.g.cols.incident_zip);
  place = count.whereIs(rows, cell);
  lot = s.bbl || place.bbl;
  panel.drawLinks(place, ADDR, labelOf);
}

/** This address's mix of problems next to its community district and council district. */
async function compare() {
  const cd = place?.cd ?? null, cc = place?.cc ?? null, a = s.start.slice(0, 7), b = s.end.slice(0, 7);
  const names = [cd !== null && labelOf('cd', cd), cc !== null && labelOf('cc', cc)].filter(Boolean);
  const keep = new URLSearchParams();
  if (s.start !== viewStart) keep.set('start', s.start);
  if (s.end !== end) keep.set('end', s.end);
  const extra = keep.toString() ? `&${keep}` : '';
  const open = (g, i, cls) => (i === null ? [] : [el('li', {}, el('a', { class: cls, href: `district.html?geo=${g}&id=${encodeURIComponent(i)}${extra}` }, `Open ${labelOf(g, i)}`))]);
  $('acmp-links').replaceChildren(...open('cd', cd, 'button'), ...open('cc', cc, 'button secondary'));
  fresh('acmp-note');
  $('acmp-note').textContent = `Share of each problem among requests at ${here()}, next to the same share across ${names.join(' and ') || 'its districts'}. ` +
    `The address uses your From and To dates; the districts use whole months, ${monthLabel(a)} to ${monthLabel(b)}. Problem, description, agency and status filters do not apply here.`;
  const n = turn, rows = await sharesOf([['cd', cd], ['cc', cc]].filter((x) => x[1] !== null), a, b);
  if (n !== turn) return;
  shares = { cd, cc, rows };
  drawShares();
}

async function drawMap() {
  const n = turn, { setupRequestMap, showPoints, mapNoteText, renderMapLegend } = await import('../requestmap.js');
  if (n !== turn) return;
  const points = sorted.map((r) => ({
    x: cell(r, 'longitude'), y: cell(r, 'latitude'), t: r.type, d: r.desc, s: r.status, created: new Date(r.created).toISOString().slice(0, 10),
    addr: cell(r, 'incident_address') ?? [cell(r, 'intersection_street_1'), cell(r, 'intersection_street_2')].filter(Boolean).join(' & '),
  })).filter((p) => p.y !== null);
  const at = points.length ? { center: [points[0].x, points[0].y], zoom: 17 } : null;
  // One map, also when new filters come while it is being made.
  mapCtx ??= (async () => {
    renderMapLegend($('map-legend'), {});
    const lines = await getLines(geo);
    for (const f of lines.features) f.properties.id = Number(f.properties.id);
    return setupRequestMap('map', { geo, geoId: id, lines, at });
  })().catch((e) => { mapCtx = null; throw e; });
  const ctx = await mapCtx;
  if (n !== turn) return; // newer filters draw their own
  if (at) ctx.map.jumpTo(at);
  const on = showPoints(ctx, points);
  fresh('map', 'map-note');
  $('map-note').textContent = mapNoteText(total, on.count);
}

// ---- the filter form
let choices = [];
const EMPTY = new Map([...document.querySelectorAll('ui-combobox-empty')].map((x) => [x, x.textContent]));
/** The words an open list shows when it has nothing to offer: still loading, did not load, or nothing matches. */
function showChoices(ready) {
  for (const [x, text] of EMPTY) x.textContent = ready ? text : ready === null ? 'Loading the choices…' : 'The choices did not load. Press Apply filters to try again.';
}
/** filterform.js asks for these when it needs them, so they always read the newest choices. */
const lists = Object.fromEntries(['problems', 'descriptions', 'agencies', 'statuses'].map((k) => [k, (...a) => count.formLists(choices, getListOrder)[k](...a)]));

function describeForPrint() {
  $('print-filters').textContent = `${describeFilters(s, fmtDate).join('; ')}. Printed ${fmtDate(new Date())} from BoardStat.`;
}
// Traffic events (analytics.js): filter names and short codes only, never values typed or an address.
let lastTracked = null, trackTimer = null;
function trackFilters() {
  const key = { dates: `${s.start}|${s.end}`, type: s.types.join('|'), desc: `${s.descs.join('|')}|${s.descEx}`, agency: s.agencies.join('|'), status: s.status };
  const was = lastTracked;
  lastTracked = key;
  if (!was) return; // the first time is the page view itself
  clearTimeout(trackTimer);
  trackTimer = setTimeout(() => {
    for (const filter of Object.keys(key).filter((k) => key[k] !== was[k])) {
      if (filter !== 'dates') window.boardstatTrack?.('filter_changed', { geo, district_id: id, filter });
      else window.boardstatTrack?.('date_range_changed', { geo, district_id: id, months: Math.round((new Date(s.end) - new Date(s.start)) / (30.44 * 864e5)), start_year: s.start.slice(0, 4) });
    }
  }, 1500);
}

async function downloadCsv() {
  window.boardstatTrack?.('csv_download', { geo, district_id: id, page_type: 'address' });
  // The file is of what was on the page at the click, and is named for it, whatever is picked by the time its columns are in.
  const n = turn, picked = shown, name = `boardstat-${geo}-${id}-${s.start}-to-${s.end}.csv`;
  const say = (text) => { if (n === turn) setStatus($('status'), text); };
  say('Preparing CSV…');
  let rows;
  try {
    await store.csv(picked);
    rows = count.oldestFirst(picked, (r) => cell(r, 'unique_key')).map(csvRow);
  } catch (err) {
    console.error(err);
    return n === turn ? panel.drawFailed('status', 'The CSV did not load.', downloadCsv, err) : undefined;
  }
  const quote = (v) => { const t = csvSafe(v == null ? '' : String(v)); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const a = el('a', { href: URL.createObjectURL(new Blob([[CSV_COLUMNS, ...rows].map((r) => `${r.map(quote).join(',')}\r\n`).join('')], { type: 'text/csv;charset=utf-8' })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  say(`Downloaded ${fmtInt(rows.length)} requests as CSV.`);
}

// Draw the charts again (only the charts) when the page gets wider or narrower.
function watchWidth() {
  const wide = () => document.querySelector('main').clientWidth;
  let was = wide(), timer = null;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (wide() !== was) { was = wide(); drawCharts().catch((err) => console.error(err)); } }, 250);
  });
}

// ---- opening the page
async function main() {
  // The nightly build knows when the newest request was made, to the second. It is for one sentence, so it can be missing.
  const nightly = fetch('data/manifest.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  try {
    LIST = await loadList();
  } catch (err) {
    console.error(err);
    return stop('Data not available', 'BoardStat\'s data could not be loaded. Reload the page to try again.');
  }
  const area = geo === 'boro' ? null : LIST.areas[geo]?.ids[id];
  if (!area?.cds.length) {
    return stop(geo === 'boro' ? 'Borough not found' : 'District not found', `No data for this ${geo === 'boro' ? 'borough' : 'district'}. `, el('a', { href: 'choose.html', text: 'Choose another place.' }));
  }
  if (!ADDR) return stop('No address chosen', el('a', { href: './#addr', text: 'Search for an address.' }));
  const years = LIST.years.toSorted((x, y) => x.year - y.year), read = years.at(-1).source_last_updated, isWholeLot = isLot(params.get('bbl'));
  first = years[0].first_day;
  now = madeAt();
  end = new Date(now).toISOString().slice(0, 10);
  viewStart = monthsBefore(end, 12) > first ? monthsBefore(end, 12) : first;
  s = filtersFromParams(params, defaults());
  store = addressRows({ geo, id, cds: area.cds.map(Number), addr: ADDR, lot: s.bbl, first, now });
  // It starts now. refresh() waits for it, and says if it failed.
  boot = { start: s.start, end: s.end, rows: store.period(s.start, s.end, (...x) => progress(1)(...x)) };
  boot.rows.catch(() => {});

  const label = isWholeLot ? `${ADDR} and its tax lot` : ADDR;
  document.title = `${label} · BoardStat`;
  $('title').textContent = label;
  const release = LIST.areas[geo].release;
  $('boundary-note').textContent = isWholeLot
    ? `Every request at this address, plus every request on its tax lot (${s.bbl}, BBL) under any other address. Requests that gave only a cross street are not included.`
    : 'Every request whose address matches this one exactly, as the city spelled it. Requests that gave only a cross street are not included.';
  if (geo === 'cc') { $('cc-banner').hidden = false; for (const x of document.querySelectorAll('.bver')) x.textContent = release; }
  $('about').replaceChildren(
    el('p', {}, isWholeLot ? 'This page shows every request at this address, plus every request on its tax lot (BBL) under any other address. ' : 'This page shows only requests whose address matches exactly, as the city spelled it. ',
      'Every request with a location was placed in this district by BoardStat, using where it happened and today\'s boundary lines.'),
    el('ul', { class: 'more-links' },
      el('li', {}, el('a', { class: 'button', href: 'about.html', text: 'About BoardStat: sources and history' })),
      el('li', {}, el('a', { class: 'button secondary', href: 'glossary.html', text: 'Glossary: terms and how numbers are counted' }))));
  renderChanges($('changes'), { geo, ids: [id], label: `in ${area.label}` });

  form = createFilterForm({
    defaults: defaultFilters, lists, onApply: (x) => { s = x; refresh(); }, lastFailed: () => failedOnce, matchText: () => (drawn === turn ? matchMsg(total) : 'Updating…'),
    setStatus: (msg) => setStatus($('status'), msg), lockAddress: true,
  });
  showChoices(null);
  form.set(s);
  form.setupPanel({ scrollTo: $('filters-bar') });
  form.bind(first, end);
  form.openGroups();
  $('print').addEventListener('click', () => { window.boardstatTrack?.('print_page', { geo, district_id: id }); window.print(); });
  addEventListener('beforeprint', describeForPrint);
  $('prev').addEventListener('click', () => { if (sorted && listPage > 0) { listPage--; drawList(); } });
  $('next').addEventListener('click', () => { if (sorted && (listPage + 1) * panel.PAGE < sorted.length) { listPage++; drawList(); } });
  $('download').addEventListener('click', downloadCsv);
  watchWidth();
  window.boardstatTrack?.('address_viewed', { geo, district_id: id, page_type: 'address' });
  const m = await nightly;
  if (read && Date.parse(m?.sources?.service_requests?.rowsUpdatedAt_iso) === Date.parse(read)) newest = m.window.last_created;
  const status = () => renderDataStatus({ generated_at: LIST.generated_at, sources: { service_requests: { rowsUpdatedAt_iso: read } }, window: { start: first, end, last_created: newest } }, $('as-of'), $('stale'));
  status();
  const gap = await yearWithout(area.cds); // before any number is there
  if (gap) $('stale').after(el('div', { class: 'banner warn', id: 'gap', role: 'status', text: `Our files have nothing here for ${gap}. That is a gap in our files, not a quiet year, so these numbers are too low.` }));
  const had = newest;
  await refresh();
  if (!had) status();
}
main();
