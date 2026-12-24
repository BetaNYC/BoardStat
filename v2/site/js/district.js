// District page: every query runs in DuckDB-WASM over ONE district's Parquet file, or,
// for a whole borough (geo=boro, #144), over all of its community districts' files at once.
import {
  PLOT_URL, loadManifest, renderDataStatus, renderChanges, dataUrl, registerData, reregisterData, query, lit, el, table, chartWithTable,
  setStatus, fmtInt, fmtDays, fmtPct, fmtDate, fmtDateTime, monthLabel,
} from './lib.js';
import { setupRequestMap, loadRequestPoints, mapNoteText, renderMapLegend } from './requestmap.js';
import {
  NOT_CLOSED, filtersFromParams, filtersToParams, fullMapLink, describeFilters, keepKnownStatus, isLot, addressParams,
} from './filterstate.js';
import { whereSql, NOT_CLOSED_SQL, DESC_SQL, LOT_SQL } from './filtersql.js';
import { createFilterForm, tableLists, DATE_ORDER_MSG, matchMsg, formPartsReady, showPartsFailed } from './filterform.js';
import { parsePlace, resolvePlace, sourceNames, sourceSql, boroughOfCd, boroughUrl, SLIM_COLUMNS, slimFileFor } from './place.js';
import {
  periodFrom, priorFrom, priorCoverStart, createLoader, latestOnly, DataChangedError, filesNamedIn, freshnessCheck, loadFailedText,
} from './loadplan.js';
import { reportLinkHref } from './report.js';

const $ = (id) => document.getElementById(id);
const PAGE = 50;
const BLUE = '#2359a8';
const GRAY = '#949494';
const DARK = '#414141';
const STATUS_COLORS = [BLUE, '#B8D6FF', DARK, GRAY, '#EEF4FF', '#F1F1F1'];
// Problems over time (address page): six colors that stay visible as bar fills; the last is "Other".
const PROBLEM_COLORS = [BLUE, '#7fa8e0', DARK, '#c27c0e', '#3f8f5b', '#c8c8c8'];
// Status shortcut NOT_CLOSED, NOT_CLOSED_SQL and DESC_SQL: filterstate.js and filtersql.js.
// Time to close counts only requests marked Closed. days_to_close is already NULL
// when there is no close date or the close date is impossible (see README decision 5);
// this also drops the few not-Closed requests that carry a close date.
const CLOSED_DAYS = `CASE WHEN status = 'Closed' THEN days_to_close END`;

const params = new URLSearchParams(window.location.search);
// geo is cd, cc or boro (a whole borough, #144); for boro the id is the borough's slug.
const { geo, id: geoId } = parsePlace(params);
const IS_BORO = geo === 'boro';
// address.html reuses this page for one address: the address filter is fixed,
// and the district-wide panels (top addresses, compare) are left out.
const ADDRESS_MODE = document.body.dataset.mode === 'address';

let manifest, district, Plot;
// The SQL that reads this page's rows: 'd.parquet', or read_parquet([...]) for a borough (place.js).
let SRC = `'d.parquet'`;
// `state` is the applied filters: what every panel shows and the link carries. The form
// (filterform.js) keeps its own draft; only Apply, Reset and shortcuts change `state` (#142).
let state = {};
let page = 0;
let total = 0;
let mapCtx = null;
let selectedType = null;
let addrInfo = null; // address page: { zip, cd, cc, boro, lng, lat } of the address
let addrLot = null; // address page: the address's tax lot (BBL), if 311 recorded one
let asOfSql = null; // build time as an NYC-local TIMESTAMP literal; "days open" is measured to it
let viewStart = null; // the From date a link without dates opens with (manifest.window.default_start)
let loader = null; // loads the req table (loadplan.js); null when the file is loaded whole
let loadedFrom = null; // Closed requests created before this date are not (all) in the req table
let tableLoads = 0; // counts loads made before a draw, so the filter lists are refilled after one

// ------------------------------------------------------------- loading only what the view needs
//
// Detail files hold the Closed requests first, in created_date order, then every
// request not yet Closed at the very end, in 50,000-row groups (boardstat_build.py).
// The page loads every request not yet Closed ("Still open from before this period"
// needs all of them) plus the Closed requests from LOAD_BACK_MONTHS before the From
// date: the "same month a year earlier" series needs that year. So the rows a page
// needs are one run of row groups at the end of each file. DuckDB-WASM reads only the
// row groups whose min/max statistics match, over HTTP range requests (lib.js turns off
// forceFullHTTPReads; https://duckdb.org/docs/stable/data/parquet/overview#partial-reading).
// Its read-ahead grows each read fourfold while reads stay contiguous, up to 16 MB
// (duckdb-wasm 1.32.0, lib/include/duckdb/web/io/readahead_buffer.h), so a run that
// ends at the end of the file costs about the raw bytes from its first row group to
// the end of the file, unselected columns included. The Closed branch of the load
// runs first (firstLoadSql in loadplan.js says why). Loads read up to five district
// files per statement, into an in-memory database stored compressed (see main()): a
// whole borough from 2020 in one uncompressed statement ran DuckDB-WASM out of memory.
//
// A borough page loads in two steps instead (#144, loadplan.js): Closed requests from
// the From date on, then draw, then the year before in the background, file by file,
// and draw Requests per month again. That second read starts mid-file, so read-ahead
// runs on to the end of the file and fetches the first step's bytes again: two steps
// cost the one-step bytes plus the first step's. Measured 2026-11-13 at 50 Mbit/s,
// Brooklyn draws in 26 s instead of 37 s for 49 MB more; a community district (CD 306)
// draws 0.4 s sooner for 4.7 MB more (+60%), so district, council district and
// address pages keep the one-step load. TWO_STEP below switches it.
//
// Moving the From date earlier appends only the missing older Closed rows.
const TWO_STEP = IS_BORO;
// The columns the page's panels use. The CSV download reads every column straight
// from the file instead, so the long text fields never sit in memory.
const LOAD_COLUMNS = ['unique_key', 'created_date', 'closed_date', 'agency', 'agency_name', 'complaint_type', 'descriptor', 'status',
  'incident_address', 'intersection_street_1', 'intersection_street_2', 'incident_zip', 'borough', 'latitude', 'longitude',
  'cd', 'cc', 'days_to_close', 'address_norm', 'year_month', ...(ADDRESS_MODE ? ['bbl'] : [])];
// Files built before range loading have no is_closed column or default_start; load those whole.
const rangeLoading = () => Boolean(manifest.window.default_start);

/** Before a draw: make sure the req table holds every row the current filters' period needs. */
async function ensureLoaded() {
  if (!loader) {
    if (loadedFrom === null) { await query(`CREATE TABLE req AS SELECT * FROM ${SRC}`); loadedFrom = manifest.window.start; tableLoads++; }
    return;
  }
  // A status other than Closed needs no Closed rows; the first load still takes the
  // default view's, so that switching back to every status is quick.
  const firstFrom = (s) => (TWO_STEP ? periodFrom : priorFrom)(s, manifest.window.start);
  const target = firstFrom(state) ?? (loadedFrom === null ? firstFrom({ start: viewStart }) : null);
  if (target === null) return;
  const changed = await loader.loadFor(target, (from, done, n) => setStatus($('status'),
    `Loading requests from ${fmtDate(from)} on…${n > 1 && done ? ` (${done} of ${n} districts loaded)` : ''}`));
  loadedFrom = loader.loadedFrom();
  if (changed) tableLoads++;
}

// ------------------------------------------------------------- borough slim file (#151)
//
// The nightly build writes one slim file per borough (borough/<slug>.parquet): every
// located request in the borough, with only SLIM_COLUMNS. A borough page with that file
// loads it as `req` (the same two steps as above, a few MB instead of 100+), and every
// chart and table draws from it, with the same SQL as before. The map, the request list
// and top addresses need columns the slim file does not have, so on a borough page they
// wait behind a button and then load the district files as `rows` (loadplan.js, from the
// From date on). An address filter needs `rows` for every panel; the page says so.
// Without the slim file (an older build) the page loads as before.
let SLIM = false;
let rowsLoader = null;
const opened = { map: false, addresses: false, detail: false };

/** The table with every column (the map, the list, addresses). */
const ROWS = () => (SLIM ? 'rows' : 'req');
/** The table the charts and tables read: the slim one, unless an address filter needs every column. */
const T = () => (SLIM && state.addr ? 'rows' : 'req');
/** Whether a row-level panel draws now: always, except on a borough page before the reader opens it
 *  (or while its rows failed to load). */
const rowsOpen = (panel) => !slimLoadFailed && (!SLIM || (opened[panel] && !rowsError));
let rowsError = null; // the last load of `rows` for the open panels failed (the charts are fine)
let districtSources = []; // the district files, as loader sources (for a fallback from the slim file)

// The slim file's failures in a row (#151 QA): the first is retried on the next Apply;
// after the second, a wide screen falls back to the district files. A phone never does on
// its own: that path is what made phones reload. A good load resets the count.
let slimFailures = 0;
let slimLoadFailed = false; // the last foreground load of the page's rows failed: every section waits
let fellBack = false; // the page now reads the district files because the slim file failed
/**
 * A phone (or tablet), however it is held (#151 QA round 3): a coarse pointer, or a screen
 * whose shorter side is 640 px or less. A narrow window alone is not the test: a phone held
 * sideways is 844 px wide.
 */
const phoneLike = () => window.matchMedia('(pointer: coarse)').matches || Math.min(window.screen.width, window.screen.height) <= 640;

const SLIM_RETRY_MSG = 'This borough\'s quick-loading file did not load. Press Apply filters to try again, or reload the page.';
const SLIM_FALLBACK_PENDING_MSG = 'This borough\'s quick-loading file did not load. Press Apply filters to load the page from each district\'s file instead. That is much more data, and on a phone it can be slow or make the page reload.';
const SLIM_FALLBACK_DONE_MSG = 'This page is reading each district\'s file, because the borough\'s quick-loading file did not load. That is much more data, and on a phone it can be slow or make the page reload. Reload the page to try the quick-loading file again.';

/** The panels whose numbers would be stale after a failed load of the slim file. */
const CHART_IDS = ['kpis', 'top', 'descriptors', 'monthly', 'agency-resp', 'backlog', 'agency', 'compare', 'cmp-note'];

/**
 * The slim file failed to load in the foreground. Returns the status line. The charts are
 * cleared (they would show the old filters' numbers); the next Apply retries.
 */
function slimFailed() {
  slimFailures++;
  slimLoadFailed = true;
  for (const id of CHART_IDS) if ($(id)) $(id).replaceChildren();
  // Said once, on the status line (a live region); the note under the filters is kept for
  // what stays true while the page is in use: that it reads the district files (A).
  showSlimNote('');
  if (phoneLike() || slimFailures < 2) { syncRowPanels(); return SLIM_RETRY_MSG; }
  fallBackToDistrictFiles();
  syncRowPanels();
  return SLIM_FALLBACK_PENDING_MSG;
}

function showSlimNote(text) {
  const note = $('slim-note');
  if (!note) return;
  note.textContent = text || '';
  note.hidden = !text;
}

/**
 * After a second failure in a row, on a wide screen: from now on this page reads the
 * district files for everything, as it does without a slim file. The next Apply loads them.
 */
function fallBackToDistrictFiles() {
  if (!SLIM) return;
  SLIM = false;
  fellBack = true;
  rowsLoader = null;
  rowsError = null;
  loadedFrom = null;
  loader = createLoader({ exec: query, sources: districtSources, cols: LOAD_COLUMNS.join(', '), checkFresh: freshnessCheck(manifest.generated_at) });
  // The district files now go into req; a rows table loaded for the map is not needed.
  query('DROP TABLE IF EXISTS rows').catch((e) => console.error(e));
  syncRowPanels();
}

/** The message each row-level section shows when its rows could not load. */
const ROW_PANEL_ERRORS = {
  map: 'The map could not load. Press Apply filters to try again, or reload the page.',
  addresses: 'The addresses could not load. Press Apply filters to try again, or reload the page.',
  detail: 'The list of requests could not load. Press Apply filters to try again, or reload the page.',
};

/**
 * Show each row-level section as it is: closed behind its button, open, or failed (its old
 * content cleared, the message inside it, its button back so it can be tried again).
 */
function syncRowPanels() {
  for (const panel of ['map', 'addresses', 'detail']) {
    // Failed: its rows failed (an open section on a borough page), or the page's own rows
    // failed (every section that was showing: its old content would not match the filters).
    const failed = (slimLoadFailed && (opened[panel] || !SLIM)) || (SLIM && opened[panel] && Boolean(rowsError));
    const err = $(`${panel}-error`);
    if (err) { err.textContent = failed ? ROW_PANEL_ERRORS[panel] : ''; err.hidden = !failed; }
    if (panel === 'detail') {
      if ($('detail-open-note')) $('detail-open-note').hidden = !SLIM;
      if (failed) { $('detail').replaceChildren(); $('page-label').textContent = ''; $('detail-wrap').open = false; listenForListOpen(); }
      continue;
    }
    const button = $(`${panel}-open`);
    if (button) button.hidden = !SLIM || (opened[panel] && !failed);
    if (panel === 'map') {
      const show = !failed && (!SLIM || opened.map);
      $('map').hidden = !show;
      $('map-note').hidden = !show;
    }
    if (panel === 'addresses' && failed) $('addresses').replaceChildren();
  }
}

/** "Show the list of requests" loads the rows once; listened for again only after a failure. */
function listenForListOpen() {
  const wrap = $('detail-wrap');
  if (!wrap || wrap.dataset.listening) return;
  wrap.dataset.listening = '1';
  wrap.addEventListener('toggle', function onToggle() {
    if (!wrap.open) return;
    wrap.removeEventListener('toggle', onToggle);
    delete wrap.dataset.listening;
    openRowPanel('detail');
  });
}

/** Open (or try again) a row-level section. */
function openRowPanel(panel) {
  if (opened[panel] && !rowsError) return;
  opened[panel] = true;
  syncRowPanels();
  refresh();
}

/** On a borough page: load the district files' rows the open panels or an address filter need. */
async function ensureRows() {
  if (!SLIM || !(state.addr || opened.map || opened.addresses || opened.detail)) return;
  // An address filter draws every panel from `rows`, the year-earlier line included.
  const from = state.addr ? priorFrom : periodFrom;
  const target = from(state, manifest.window.start) ?? (rowsLoader.loadedFrom() === null ? from({ start: viewStart }, manifest.window.start) : null);
  if (target === null) return;
  await rowsLoader.loadFor(target, (f, done, n) => setStatus($('status'),
    `Loading each request's details from ${fmtDate(f)} on…${n > 1 && done ? ` (${done} of ${n} districts loaded)` : ''}`));
}

/** On a borough page: the buttons that open the map, top addresses and the list. */
function setupRowPanels() {
  if (!SLIM) return;
  $('map-show').addEventListener('click', () => openRowPanel('map'));
  $('addresses-show').addEventListener('click', () => openRowPanel('addresses'));
  // The list already sits behind "Show the list of requests"; opening it loads the rows.
  listenForListOpen();
  syncRowPanels();
}

/** A plain note when an address filter made a borough page load every request's details. */
function showRowsNote() {
  const note = $('rows-note');
  if (note) note.hidden = !(SLIM && state.addr);
}

/**
 * After a draw: load the year before the From date in the background, then draw
 * Requests per month again. A failure leaves the rest of the page as it is.
 */
function loadPriorYear() {
  if (!loader || !TWO_STEP) return;
  const job = loader.loadInBackground(priorFrom(state, manifest.window.start));
  if (!job || job.watched) return;
  job.watched = true;
  job.done.then(async (r) => {
    loadedFrom = loader.loadedFrom();
    if (r.superseded) return; // the job that replaced it draws (and reports) instead
    if (!r.ok) {
      console.error(r.error);
      priorFailure = r.error;
      if (!(r.error instanceof DataChangedError)) await freshDataFiles(r.error);
    }
    // A load for newer filters is still running: its refresh draws Requests per month
    // once the table is complete, so drawing now would count a half-loaded table.
    if (loader.loadPending() || rowsLoader?.loadPending()) return;
    await renderMonthly();
    announcePrior(r.ok ? 'Requests per month now shows the same months a year earlier.' : priorFailureText(r.error));
  }).catch((err) => console.error(err));
}

/** Say once, to screen readers, that the year-earlier line arrived or failed (not on every redraw). */
function announcePrior(text) {
  const live = $('monthly-live');
  if (live) live.textContent = text;
}

/** The note under Requests per month when the year before could not be added. */
function priorFailureText(err) {
  return err instanceof DataChangedError
    ? 'BoardStat updated its data after this page opened, so the same months a year earlier were not added. Reload the page to see them with the new data.'
    : 'The same months a year earlier could not be loaded, so that line is left out. Everything else on this page is complete. Reload the page, or change a filter and press Apply filters, to try again.';
}


// Why the last background load failed; cleared when the page draws again, which retries it.
let priorFailure = null;
let dataFiles = []; // [name, path] of each detail file this page reads
/**
 * After a failed read: register again only the files the error names, so a retry does
 * not reuse a bad buffer (lib.js). Files that were read without trouble are left alone:
 * re-registering one of those made its next read fail ("Failed to open file", #144 QA).
 */
function freshDataFiles(err) {
  const failed = filesNamedIn(String(err?.message || err || ''), dataFiles);
  if (!failed.length) return Promise.resolve();
  const redo = async () => {
    for (const [name, path] of failed) {
      try { await reregisterData(name, path); } catch (e) { console.error(e); }
    }
  };
  return loader ? loader.queue(redo) : redo();
}

// ------------------------------------------------------------- state <-> URL

/** The page's default dates: what a link without start or end opens with. */
const defaultDates = () => ({ start: viewStart, end: manifest.window.end });

function readState() {
  const s = filtersFromParams(params, defaultDates());
  // Only the address page loads the bbl column; elsewhere a bbl in a link is ignored, as on the map.
  return ADDRESS_MODE ? s : { ...s, bbl: '' };
}

function writeUrl() {
  // Street addresses never go back into the URL bar after the page loads, so no
  // later history entry (or analytics page view; see analytics.js) can carry one.
  // The address page keeps the address it was opened with and does not rewrite its
  // URL at all; the district page's address filter is not kept in the link
  // (filtersToParams never writes it).
  const p = filtersToParams(geo, geoId, state, defaultDates());
  updateReportLink(p);
  if (ADDRESS_MODE) return;
  history.replaceState(null, '', `?${p.toString()}`);
  updateFullMapLink(p);
}

/**
 * "Report a data problem" hands this page's place, dates and filters to the Help page's
 * form (report.js reportLinkHref). On the address page too, but never the address:
 * filtersToParams does not write it, and reportLinkHref keeps only the report's parameters.
 */
function updateReportLink(p) {
  const a = $('report-link');
  if (a) a.href = reportLinkHref(ADDRESS_MODE ? 'address.html' : 'district.html', p);
}

/** The "Open full-page map" link carries the same district, dates and filters (#143). */
function updateFullMapLink(p) {
  const a = $('fullmap-link');
  if (!a) return;
  a.href = fullMapLink(geo, geoId, state);
  // The link to the whole borough keeps the dates and filters too (#144).
  const bl = $('boro-link');
  const b = geo === 'cd' ? boroughOfCd(geoId) : null;
  if (bl && b) bl.href = `district.html?${filtersToParams('boro', b.slug, state, defaultDates()).toString()}`;
  // The address filter never goes into a link, so the full-page map cannot show it.
  const note = $('fullmap-addr-note');
  if (note) {
    note.hidden = !state.addr;
    if (IS_BORO) note.textContent = note.textContent.replace('the whole district', 'the whole borough');
  }
}

function where(opts = {}) {
  return whereSql(state, opts);
}

// ------------------------------------------------------------- filter controls
//
// The form itself is shared with the full-page map (filterform.js, #149). This page
// supplies its lists, from the rows it has loaded, and redraws on Apply.

let form = null;

/** The filters a link with no filters opens with (the Reset button's target). */
function defaultFilters() {
  return { start: viewStart, end: manifest.window.end, agencies: [], types: [], descs: [], descEx: false, status: '', addr: ADDRESS_MODE ? state.addr : '', bbl: ADDRESS_MODE ? state.bbl : '' };
}

/** Shortcut buttons in the panels (an agency, a description, an address) apply at once. */
function applyNow(fn) {
  form.applyNow(fn);
}

/** The form's lists, from this page's rows, for the applied dates (filterform.js tableLists). */
const formLists = tableLists(query, () => state);

/** Fill the problem, agency and status lists: again after a load, and whenever the applied dates change. */
let optionsFrom;
async function fillFilterOptions() {
  const key = `${tableLoads}|${state.start}|${state.end}`;
  if (optionsFrom === key) return;
  optionsFrom = key;
  await form.fillLists();
}

/**
 * What the page needs once, right after its first load works: the filter lists, a
 * status the data does not have dropped from the link, and the address page's links.
 * main() runs it; if the first load failed, the first refresh that loads runs it.
 */
let firstLoadDone = false;
async function afterFirstLoad() {
  firstLoadDone = true;
  await fillFilterOptions();
  state = keepKnownStatus(state, form.statusChoices());
  form.set(state);
  if (ADDRESS_MODE) await renderAddressLinks();
}

function setupFilters() {
  form.bind(manifest.window.start, manifest.window.end);
  form.set(state);
  form.openGroups();
  $('print').addEventListener('click', () => { window.boardstatTrack?.('print_page', { geo, district_id: geoId }); window.print(); });
  window.addEventListener('beforeprint', describeFiltersForPrint);
  $('prev').addEventListener('click', () => { if (page > 0) { page--; renderDetail(); } });
  $('next').addEventListener('click', () => { if ((page + 1) * PAGE < total) { page++; renderDetail(); } });
  $('download').addEventListener('click', downloadCsv);
}

function describeFiltersForPrint() {
  const parts = describeFilters(state, fmtDate);
  $('print-filters').textContent = `${parts.join('; ')}. Printed ${fmtDate(new Date())} from BoardStat 2.0 (prototype).`;
}

// ------------------------------------------------------------- panels

async function renderKpis() {
  const [k] = await query(`
    SELECT count(*)::INTEGER AS n,
           count(*) FILTER (WHERE status IS DISTINCT FROM 'Closed')::INTEGER AS open_n,
           median(${CLOSED_DAYS}) AS med, avg(${CLOSED_DAYS}) AS avg
    FROM ${T()} WHERE ${where()}`);
  total = k.n;
  const items = [
    ['Requests', fmtInt(k.n)],
    ['Not yet closed', fmtInt(k.open_n)],
    ['Median time to close', fmtDays(k.med)],
    ['Average time to close', fmtDays(k.avg)],
  ];
  $('kpis').replaceChildren(...items.map(([label, value]) => el('div', { class: 'kpi' }, el('span', { class: 'value', text: value }), el('span', { class: 'label', text: label }))));
}

async function renderTop() {
  const rows = await query(`
    SELECT complaint_type AS t, count(*)::INTEGER AS n, median(${CLOSED_DAYS}) AS med
    FROM ${T()} WHERE ${where()} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`);
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) { $('top').replaceChildren(el('p', { text: 'No requests match these filters.' })); return; }
  const list = el('ol', { class: 'barlist', 'aria-label': 'Top 10 request types by number of requests' },
    rows.map((r) => el('li', {}, el('button', {
      type: 'button', 'aria-pressed': String(selectedType === r.t),
      'aria-label': `${r.t}: ${fmtInt(r.n)} requests. Show descriptions.`,
      onclick: () => { selectedType = selectedType === r.t ? null : r.t; renderTop(); renderDescriptors(); },
    }, el('span', { text: r.t }), el('span', { class: 'bar', style: `width:${(100 * r.n) / max}%`, 'aria-hidden': 'true' }), el('span', { class: 'num', text: fmtInt(r.n) })))));
  $('top').replaceChildren(list, el('details', { class: 'as-table' }, el('summary', { text: 'Show as table' }),
    table(rows, [
      { key: 't', label: 'Problem' }, { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
      { key: 'med', label: 'Median time to close', num: true, fmt: fmtDays },
    ], 'Top 10 request types')));
}

async function renderDescriptors() {
  if (!selectedType) { $('descriptors').replaceChildren(); return; }
  // The description filter is left off here so every description stays visible and selectable.
  const rows = await query(`
    SELECT ${DESC_SQL} AS d, count(*)::INTEGER AS n
    FROM ${T()} WHERE ${where({ skipDesc: true })} AND complaint_type = ${lit(selectedType)} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 15`);
  const verb = state.descEx ? 'Exclude' : 'Add';
  $('descriptors').replaceChildren(
    el('h3', { text: `What people described: ${selectedType}` }),
    table(rows, [
      {
        key: 'd', label: 'Description (descriptor)',
        render: (r) => (state.descs.includes(r.d)
          ? el('span', {}, r.d, el('span', { class: 'muted', text: state.descEx ? ' (excluded)' : ' (in the filter)' }))
          : el('button', { type: 'button', class: 'link', 'aria-label': `${verb} description ${r.d} ${state.descEx ? 'from' : 'to'} the filter`,
            onclick: () => applyNow((s) => ({ descs: s.descs.includes(r.d) ? s.descs : [...s.descs, r.d] })) }, r.d)),
      },
      { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
    ], `Select a description to ${state.descEx ? 'exclude it' : 'add it to the filter'}. The description filter does not narrow this table.`),
    ...(state.types.includes(selectedType) ? []
      : [el('p', {}, el('button', { type: 'button', class: 'secondary', onclick: () => { const t = selectedType; applyNow((s) => ({ types: s.types.includes(t) ? s.types : [...s.types, t] })); } }, `Filter the page to ${selectedType}`))]),
  );
}

/** Last calendar day with data: the newest created date, or the window end. */
function lastDataDay() {
  const lc = manifest.window.last_created;
  const d = lc ? lc.slice(0, 10) : manifest.window.end;
  return d < manifest.window.end ? d : manifest.window.end;
}

/** Days of a month (YYYY-MM) that the chosen dates and the data cover, or null if the whole month. */
function partialSpan(ym, from, to) {
  const [y, m] = ym.split('-').map(Number);
  const first = `${ym}-01`;
  const last = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  const a = from > first ? from : first;
  const b = to < last ? to : last;
  return a === first && b === last ? null : [a, b];
}

/**
 * Draw a chart as wide as the box it goes in. Plot's default width is a fixed 640px and
 * Plot does not resize on its own (https://observablehq.com/plot/features/plots, "The
 * default width is 640"), so charts are redrawn when the page width changes (see
 * watchChartWidth). Below `min` the chart is drawn at `min` and scaled down by CSS
 * (figure svg { max-width: 100% }), so long labels still fit on a phone.
 */
const chartWidth = (id, min = 320) => Math.max(min, Math.floor($(id)?.clientWidth || 640));

/** Y-axis ticks for small counts: whole numbers only (no "0.5 requests"). */
const countY = (max) => (max <= 8 ? { ticks: Array.from({ length: Math.max(1, max) + 1 }, (_, i) => i), tickFormat: 'd' } : { tickFormat: '~s' });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Newest year first: strong blue, then lighter, so the newest year stands out.
const YEAR_COLORS = [BLUE, '#6f9bd6', GRAY, '#c8c8c8'];

/** Requests per month as one line per calendar year (used for ranges over 13 months). */
function yearChart(rows, title, spanText, width, breaks = []) {
  const pts = rows.map((r) => ({
    year: r.ym.slice(0, 4), month: MONTHS[Number(r.ym.slice(5, 7)) - 1], ym: r.ym, n: r.n,
    partial: !!r.span, span: r.span, series: r.ym.slice(0, 4),
  }));
  const years = [...new Set(pts.map((d) => d.year))].sort().reverse();
  const range = years.map((_, i) => YEAR_COLORS[Math.min(i, YEAR_COLORS.length - 1)]);
  const full = pts.filter((d) => !d.partial);
  const part = pts.filter((d) => d.partial);
  const marks = [Plot.ruleY([0])];
  // Oldest first, so the newest year is drawn on top.
  for (const y of [...years].reverse()) {
    const newest = y === years[0];
    const line = full.filter((d) => d.year === y);
    marks.push(
      Plot.lineY(line, { x: 'month', y: 'n', stroke: 'year', strokeWidth: newest ? 3 : 1.5 }),
      Plot.dot(line, { x: 'month', y: 'n', stroke: 'year', fill: 'white', r: newest ? 3.5 : 2.5, tip: true, title }),
    );
  }
  marks.push(
    Plot.dot(part, { x: 'month', y: 'n', stroke: 'year', fill: 'none', strokeDasharray: '2,2', r: 5, tip: true, title }),
    Plot.text(part, { x: 'month', y: 'n', text: () => 'partial', textAnchor: 'end', dx: -8, dy: -8, fill: DARK, fontSize: 11 }),
    ...breakMarks(breaks.map((b) => ({ ...b, x: MONTHS[Number(b.month.slice(5, 7)) - 1], right: Number(b.month.slice(5, 7)) > 6,
      label: `${MONTHS[Number(b.month.slice(5, 7)) - 1]} ${b.month.slice(0, 4)}: name change` }))),
  );
  return Plot.plot({
    ariaLabel: 'Requests per month, one line per year',
    ariaDescription: `Line chart with one line per calendar year (${[...years].reverse().join(', ')}), months January to December along the bottom. The newest year is the thickest line.` +
      (part.length ? ' Months with only some days are shown as separate hollow dots, not joined to the line.' : '') + breakAria(breaks),
    width,
    height: 280,
    marginLeft: 56,
    x: { type: 'point', domain: MONTHS, label: null },
    y: { label: 'Requests', grid: true, ...countY(Math.max(...pts.map((d) => d.n))) },
    color: { type: 'ordinal', domain: years, range, legend: true },
    marks,
  });
}

// ------------------------------------------------------------- name-change markers
//
// When the page is filtered to a Problem, Requests per month marks the months a Problem
// name was first or last used (typechanges.js, #108 plan step 1), with a dashed line and
// a list under the chart linking to the Help page. Notes only: no count changes. The
// list (about 15 KB gzip) loads only when a Problem filter is set. If it fails to load,
// the chart draws without markers.
let typeChanges = null;
async function loadTypeChanges() {
  try {
    typeChanges ??= await import('./typechanges.js');
    return typeChanges;
  } catch {
    return null;
  }
}

/** Plot marks for name-change months: [{ x, label, right, changes }], right = label on the left of the line. */
function breakMarks(breaks) {
  if (!breaks.length) return [];
  const tip = (b) => b.changes.map((c) => typeChanges.changeText(c)).join('\n');
  const text = (list, textAnchor, dx) => Plot.text(list, { x: 'x', frameAnchor: 'top', text: 'label', textAnchor, dx, dy: 2, fill: DARK, fontSize: 11, title: tip });
  return [
    Plot.ruleX(breaks, { x: 'x', stroke: DARK, strokeWidth: 1, strokeDasharray: '4,3' }),
    text(breaks.filter((b) => !b.right), 'start', 4),
    text(breaks.filter((b) => b.right), 'end', -4),
  ];
}

const breakAria = (breaks) => (breaks.length
  ? ` Dashed vertical lines mark months when a problem name was first or last used: ${breaks.map((b) => typeChanges.longMonth(b.month)).join(', ')}.`
  : '');

/** The list under Requests per month: each change in a sentence, and a link to the Help page. */
function breakNote(breaks) {
  const all = breaks.flatMap((b) => b.changes);
  const MAX = 8;
  const items = all.slice(0, MAX).map((c) => el('li', { text: typeChanges.changeText(c) }));
  if (all.length > MAX) items.push(el('li', { text: `and ${fmtInt(all.length - MAX)} more name changes in these months.` }));
  return el('div', { class: 'muted name-changes' },
    el('p', { text: 'Some problem names were first or last used in these months (the dashed lines), so a line can start or drop there. Often the City renamed or split the problem, and people kept reporting the same things under a new name.' }),
    el('ul', {}, items),
    el('p', {}, el('a', { href: typeChanges.NAME_CHANGES_HELP, text: 'See what changed' }), '.'));
}

// Only the newest Requests per month draw is shown: the background load of the year
// before (loadPriorYear) draws it again, and must never overwrite a newer view.
const monthlyDraw = latestOnly();

async function renderMonthly() {
  // A month is "partial" when the From/To dates or the end of the data cut it short.
  // Partial months are shown as hollow dots off the line, so a short month never
  // looks like a drop. The year-earlier series uses exactly the same days, shifted
  // back 12 months (every filter except From/To applies).
  // While a load for new filters runs the table is half filled; that load's refresh draws.
  if (loader?.loadPending() || rowsLoader?.loadPending()) return;
  const draw = monthlyDraw.next();
  // Year-earlier counts are complete only from coverFrom on: what is loaded when the
  // query runs (rows are only ever added, so reading it first is safe).
  const coverFrom = priorCoverStart(state, T() === 'rows' ? rowsLoader.loadedFrom() : loadedFrom, manifest.window.start);
  const priorFailed = priorFailure;
  const effEnd = state.end < lastDataDay() ? state.end : lastDataDay();
  // When the dates reach the end of the data, the year-earlier series stops at the
  // same minute as the newest request, since the last day is usually only partly in.
  const lc = manifest.window.last_created;
  const cutAtNewest = lc && effEnd === lastDataDay();
  const prevEndSql = cutAtNewest
    ? `created_date <= CAST(${lit(lc)} AS TIMESTAMP) - INTERVAL 12 MONTH`
    : `created_date < CAST(${lit(effEnd)} AS DATE) + INTERVAL 1 DAY - INTERVAL 12 MONTH`;
  const rows = await query(`
    WITH months AS (
      -- Every month in the range, so a month with no requests shows as 0, not a gap.
      SELECT strftime(d, '%Y-%m') AS ym FROM range(date_trunc('month', CAST(${lit(state.start)} AS DATE)),
        CAST(${lit(effEnd)} AS DATE) + INTERVAL 1 DAY, INTERVAL 1 MONTH) AS t(d)
    ), counts AS (
      SELECT year_month AS ym, count(*)::INTEGER AS n FROM ${T()} WHERE ${where()} GROUP BY 1
    ), m AS (
      SELECT ym, coalesce(n, 0)::INTEGER AS n FROM months LEFT JOIN counts USING (ym)
    ), prev_year AS (
      SELECT strftime(created_date + INTERVAL 12 MONTH, '%Y-%m') AS ym, count(*)::INTEGER AS n_prior
      FROM ${T()} WHERE ${where({ skipDates: true })}
        AND created_date >= CAST(${lit(state.start)} AS DATE) - INTERVAL 12 MONTH
        AND ${prevEndSql}
        AND created_date >= CAST(${lit(manifest.window.start)} AS DATE)
      GROUP BY 1
    )
    SELECT m.ym, m.n, prev_year.n_prior FROM m LEFT JOIN prev_year USING (ym) ORDER BY m.ym`);
  if (!monthlyDraw.isLatest(draw)) return;
  const tc = state.types.length ? await loadTypeChanges() : null;
  if (!monthlyDraw.isLatest(draw)) return;
  const breaks = tc && rows.length ? tc.markerMonths(tc.changesFor(state, rows[0].ym, rows[rows.length - 1].ym)) : [];
  // A year-earlier month is only shown if the data covers all of its matching days,
  // and the page has loaded them (the year before loads after the first draw).
  const priorStartOf = (ym) => {
    const [y, mo] = ym.split('-').map(Number);
    const span = partialSpan(ym, state.start, effEnd) || [`${ym}-01`, null];
    return `${y - 1}-${String(mo).padStart(2, '0')}-${span[0].slice(8)}`;
  };
  let priorMissing = 0;
  for (const r of rows) {
    r.span = partialSpan(r.ym, state.start, effEnd);
    const priorStart = priorStartOf(r.ym);
    if (priorStart < manifest.window.start) r.n_prior = null;
    else if (priorStart < coverFrom) { r.n_prior = null; r.priorWait = true; priorMissing++; }
  }
  const spanText = (sp) => (sp ? `partial month: ${fmtDate(sp[0])}${sp[0] === sp[1] ? '' : ` to ${fmtDate(sp[1])}`} only` : '');
  const data = [];
  for (const r of rows) {
    const date = new Date(`${r.ym}-01T12:00:00`);
    data.push({ date, ym: r.ym, series: 'This period', n: r.n, partial: !!r.span, span: r.span });
    if (r.n_prior != null) data.push({ date, ym: r.ym, series: 'Same month a year earlier', n: r.n_prior, partial: !!r.span, span: r.span });
  }
  // Until every year-earlier month is loaded, the chart shows This period only, with the
  // legend already in place (one key), so the line and its key appear together and
  // nothing below moves. The table shows each month's value as it is.
  const shown = priorMissing ? data.filter((d) => d.series === 'This period') : data;
  const full = shown.filter((d) => !d.partial);
  const part = shown.filter((d) => d.partial);
  const hasPrior = shown.some((d) => d.series !== 'This period');
  const title = (d) => `${monthLabel(d.ym)}: ${fmtInt(d.n)} (${d.series}${d.partial ? `; ${spanText(d.span)}` : ''})`;
  // More than 13 months: one line per calendar year, Jan to Dec along the bottom,
  // so years sit on top of each other instead of one long line plus a shifted copy.
  const byYear = rows.length > 13;
  const width = chartWidth('monthly');
  const chart = byYear ? yearChart(rows, title, spanText, width, breaks) : Plot.plot({
    ariaLabel: 'Requests per month',
    ariaDescription: 'Line chart of requests per month for the filtered requests' + (hasPrior ? ', with the same month a year earlier where available' : '') +
      (part.length ? '. Months with only some days are shown as separate hollow dots, not joined to the line.' : '.') + breakAria(breaks),
    width,
    height: 260,
    marginLeft: 56,
    x: { type: 'utc', label: null, ticks: 6, tickFormat: '%b %Y' },
    y: { label: 'Requests', grid: true, ...countY(Math.max(0, ...shown.map((d) => d.n))) },
    color: { domain: priorMissing ? ['This period'] : ['This period', 'Same month a year earlier'], range: [BLUE, GRAY], legend: hasPrior || priorMissing > 0 },
    marks: [
      Plot.ruleY([0]),
      Plot.lineY(full, { x: 'date', y: 'n', stroke: 'series', strokeWidth: 2 }),
      Plot.dot(full, { x: 'date', y: 'n', stroke: 'series', fill: 'white', symbol: 'series', tip: true, title }),
      Plot.dot(part, { x: 'date', y: 'n', stroke: 'series', fill: 'none', strokeDasharray: '2,2', r: 5, tip: true, title }),
      Plot.text(part.filter((d) => d.series === 'This period'), { x: 'date', y: 'n', text: () => 'partial', textAnchor: 'end', dx: -8, dy: -8, fill: DARK, fontSize: 11 }),
      ...breakMarks(breaks.map((b) => ({ ...b, x: new Date(`${b.month}-01T12:00:00`), right: rows.findIndex((r) => r.ym === b.month) >= rows.length / 2,
        label: 'Name change' }))),
    ],
  });
  chartWithTable($('monthly'), chart, rows, [
    { key: 'ym', label: 'Month', fmt: (v, r) => (r.span ? `${monthLabel(v)} (${spanText(r.span)})` : monthLabel(v)) },
    { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
    { key: 'n_prior', label: 'Same days a year earlier', num: true,
      fmt: (v, r) => (v != null ? fmtInt(v) : !r.priorWait ? 'not in data' : priorFailed ? 'not loaded' : 'loading…') },
  ], 'Requests per month');
  if (priorMissing) {
    // No live role here: the note is redrawn with the chart. announcePrior says it once.
    $('monthly').append(priorFailed
      ? el('p', { class: 'muted prior-failed', text: priorFailureText(priorFailed) })
      : el('p', { class: 'muted prior-loading', text: 'Loading the same months a year earlier…' }));
  }
  if (breaks.length) $('monthly').append(breakNote(breaks));
  if (byYear) $('monthly').append(el('p', { class: 'muted', text: 'Each line is one calendar year, so you can compare the same month across years. The newest year is the thickest line. The table lists every month.' }));
  if (part.length) {
    const list = rows.filter((r) => r.span).map((r) => `${monthLabel(r.ym)} (${spanText(r.span).replace('partial month: ', '')})`).join(' and ');
    $('monthly').append(el('p', { class: 'muted', text: `Hollow dots are partial months, so they are lower than a full month would be: ${list}. The newest request in the data is from ${lc ? fmtDateTime(lc.replace(' ', 'T')) : fmtDate(lastDataDay())}, because the city publishes 311 data with a delay.${priorMissing ? '' : ' Year-earlier values cover the same days, up to the same time, one year earlier.'}` }));
  }
}

const fmtDayNum = (v) => (v == null ? '–' : v.toFixed(1));

async function renderAgencyResponse() {
  const rows = await query(`
    SELECT agency, any_value(agency_name) AS agency_name, count(*)::INTEGER AS n,
           count(*) FILTER (WHERE ${NOT_CLOSED_SQL})::INTEGER AS open_n,
           count(*) FILTER (WHERE status = 'Closed')::INTEGER AS closed_n,
           median(${CLOSED_DAYS}) AS med, avg(${CLOSED_DAYS}) AS avg
    FROM ${T()} WHERE ${where()} GROUP BY 1 ORDER BY 3 DESC, 1`);
  if (!rows.length) { $('agency-resp').replaceChildren(el('p', { text: 'No requests match these filters.' })); return; }
  $('agency-resp').replaceChildren(table(rows, [
    {
      key: 'agency', label: 'Agency',
      // Pressed when the page shows this agency alone; selecting it sets a one-agency
      // list, or clears the agency filter when it is already that list (#192).
      render: (r) => { const only = state.agencies.length === 1 && state.agencies[0] === r.agency; return el('span', {},
        el('button', {
          type: 'button', class: 'link', 'aria-pressed': String(only),
          'aria-label': only ? `Stop filtering to ${r.agency}` : `Filter the page to ${r.agency}`,
          onclick: () => applyNow(() => ({ agencies: only ? [] : [r.agency] })),
        }, r.agency),
        r.agency_name ? el('span', { class: 'muted', text: ` ${r.agency_name}` }) : null); },
    },
    { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
    { key: 'open_n', label: 'Not yet closed', num: true, fmt: fmtInt },
    { key: 'closed_n', label: 'Closed', num: true, fmt: fmtInt },
    { key: 'med', label: 'Median days to close (closed only)', num: true, fmt: fmtDayNum },
    { key: 'avg', label: 'Average days to close (closed only)', num: true, fmt: fmtDayNum },
  ], 'Requests and time to close, by agency'));
}

function dayBefore(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Show the requests created before the From date that are still not closed. */
function showBacklog(agency) {
  const patch = { end: dayBefore(state.start), start: manifest.window.start, status: NOT_CLOSED, ...(agency ? { agencies: [agency] } : {}) };
  applyNow(() => patch);
  $('filters-bar').scrollIntoView({ block: 'start' });
}

async function renderBacklog() {
  const first = manifest.window.start;
  if (state.start <= first) {
    $('backlog').replaceChildren(el('p', {
      text: `The data starts on ${fmtDate(first)}, the same day as the From date, so there is nothing earlier to show. Move the From date later to see older requests that are still open.`,
    }));
    return;
  }
  // Every filter except From/To and Status applies.
  const rows = await query(`
    SELECT agency, any_value(agency_name) AS agency_name, count(*)::INTEGER AS n,
           strftime(min(created_date), '%Y-%m-%d') AS oldest
    FROM ${T()} WHERE ${where({ skipDates: true, skipStatus: true })}
      AND created_date < CAST(${lit(state.start)} AS DATE) AND ${NOT_CLOSED_SQL}
    GROUP BY 1 ORDER BY 3 DESC, 1`);
  const n = rows.reduce((a, r) => a + r.n, 0);
  const lead = `${fmtInt(n)} ${n === 1 ? 'request' : 'requests'} created between ${fmtDate(first)} (when the data starts) and ${fmtDate(dayBefore(state.start))} ${n === 1 ? 'was' : 'were'} still not closed when this data was built. Problem, description, agency and address filters apply.`;
  if (!n) { $('backlog').replaceChildren(el('p', { text: lead })); return; }
  $('backlog').replaceChildren(
    el('p', {}, lead, ' ', el('button', { type: 'button', class: 'secondary no-print', onclick: () => showBacklog() }, 'Show these requests')),
    table(rows, [
      {
        key: 'agency', label: 'Agency',
        render: (r) => el('span', {},
          el('button', { type: 'button', class: 'link', 'aria-label': `Show the ${fmtInt(r.n)} older requests for ${r.agency} that are still open`, onclick: () => showBacklog(r.agency) }, r.agency),
          r.agency_name ? el('span', { class: 'muted', text: ` ${r.agency_name}` }) : null),
      },
      { key: 'n', label: 'Still not closed', num: true, fmt: fmtInt },
      { key: 'oldest', label: 'Oldest created', fmt: (v) => fmtDate(v) },
    ], 'Older requests still open, by agency'),
  );
}

async function renderAgency() {
  const rows = await query(`
    WITH top_agencies AS (SELECT agency FROM ${T()} WHERE ${where()} GROUP BY 1 ORDER BY count(*) DESC LIMIT 8)
    SELECT agency, coalesce(status, 'Unknown') AS status, count(*)::INTEGER AS n
    FROM ${T()} WHERE ${where()} AND agency IN (SELECT agency FROM top_agencies) GROUP BY ALL ORDER BY agency, status`);
  // Only 6 colors can be told apart, so keep Closed plus the 4 most common other
  // statuses and group the rest as "Other statuses" (the table keeps every status).
  const totals = new Map();
  for (const r of rows) totals.set(r.status, (totals.get(r.status) || 0) + r.n);
  const keep = new Set(['Closed', ...[...totals].filter(([st]) => st !== 'Closed').sort((x, y) => y[1] - x[1]).slice(0, STATUS_COLORS.length - 2).map(([st]) => st)]);
  const OTHER = 'Other statuses';
  const chartRows = rows.map((r) => (keep.has(r.status) ? r : { ...r, status: OTHER }));
  const statuses = [...new Set(chartRows.map((r) => r.status))].sort((a, b) => (a === 'Closed' ? -1 : b === 'Closed' ? 1 : a === OTHER ? 1 : b === OTHER ? -1 : a.localeCompare(b)));
  const chart = Plot.plot({
    ariaLabel: 'Requests by agency and status',
    ariaDescription: 'Stacked horizontal bars: one bar per agency (top 8), split by request status.',
    width: chartWidth('agency'),
    marginLeft: 70,
    height: 40 + 34 * new Set(rows.map((r) => r.agency)).size,
    x: { label: 'Requests', grid: true, tickFormat: '~s' },
    y: { label: null },
    color: { domain: statuses, range: STATUS_COLORS, legend: true },
    marks: [
      Plot.barX(chartRows, { y: 'agency', x: 'n', fill: 'status', stroke: DARK, strokeWidth: 0.5, sort: { y: '-x' }, tip: true }),
      Plot.ruleX([0]),
    ],
  });
  chartWithTable($('agency'), chart, rows, [
    { key: 'agency', label: 'Agency' }, { key: 'status', label: 'Status' }, { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
  ], 'Requests by agency and status (top 8 agencies)');
}

/** Address page: what its panels count, the address or (a `bbl` link) the address and its lot. */
const here = () => (state.bbl ? 'this address and its tax lot' : 'this address');
const Here = () => (state.bbl ? 'This address and its tax lot' : 'This address');

/** Address page: requests per month, split by the five most common problems. */
async function renderTimeline() {
  const OTHER = 'Other problems';
  const rows = await query(`
    WITH top AS (SELECT complaint_type AS t FROM req WHERE ${where()} GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 5)
    SELECT year_month AS ym, CASE WHEN complaint_type IN (SELECT t FROM top) THEN complaint_type ELSE ${lit(OTHER)} END AS t, count(*)::INTEGER AS n
    FROM req WHERE ${where()} GROUP BY ALL ORDER BY 1, 2`);
  if (!rows.length) { $('timeline').replaceChildren(el('p', { text: 'No requests match these filters.' })); return; }
  const totals = new Map();
  for (const r of rows) totals.set(r.t, (totals.get(r.t) || 0) + r.n);
  const types = [...totals].sort((a, b) => (a[0] === OTHER ? 1 : b[0] === OTHER ? -1 : b[1] - a[1])).map(([t]) => t);
  const data = rows.map((r) => ({ ...r, date: new Date(`${r.ym}-01T00:00:00Z`) }));
  const d3sum = (ds) => { const m = new Map(); for (const d of ds) m.set(d.ym, (m.get(d.ym) || 0) + d.n); return m.values(); };
  const chart = Plot.plot({
    ariaLabel: `Requests at ${here()} per month, by problem`,
    ariaDescription: `Stacked bars, one per month, split into ${types.join(', ')}.`,
    width: chartWidth('timeline'),
    height: 280,
    marginLeft: 56,
    x: { type: 'utc', label: null, tickFormat: '%b %Y', ticks: 6 },
    y: { label: 'Requests', grid: true, ...countY(Math.max(...[...d3sum(data)])) },
    color: { domain: types, range: types.map((t, i) => (t === OTHER ? PROBLEM_COLORS[5] : PROBLEM_COLORS[Math.min(i, 4)])), legend: true },
    marks: [
      Plot.rectY(data, { x: 'date', interval: 'month', y: 'n', fill: 't', stroke: DARK, strokeWidth: 0.5, inset: 0.5, tip: true,
        title: (d) => `${monthLabel(d.ym)}: ${fmtInt(d.n)} ${d.t}` }),
      Plot.ruleY([0]),
    ],
  });
  chartWithTable($('timeline'), chart, rows, [
    { key: 'ym', label: 'Month', fmt: (v) => monthLabel(v) },
    { key: 't', label: 'Problem' },
    { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
  ], `Requests at ${here()} per month, by problem`);
}

/**
 * Address page: this address's mix of problems next to its community district and
 * council district. Only the dates apply (like the district Compare panel), and the
 * districts use whole months from the aggregate file.
 */
async function renderAddressCompare() {
  const cd = addrInfo?.cd != null ? String(addrInfo.cd) : null;
  const cc = addrInfo?.cc != null ? String(addrInfo.cc) : null;
  const label = (g, id) => manifest.districts[g]?.find((x) => String(x.id) === id)?.label || `${g.toUpperCase()} ${id}`;
  const cdLabel = cd ? label('cd', cd) : null;
  const ccLabel = cc ? label('cc', cc) : null;
  const keep = new URLSearchParams();
  if (state.start !== viewStart) keep.set('start', state.start);
  if (state.end !== manifest.window.end) keep.set('end', state.end);
  const extra = keep.toString() ? `&${keep}` : '';
  $('acmp-links').replaceChildren(
    ...(cd ? [el('li', {}, el('a', { class: 'button', href: `district.html?geo=cd&id=${encodeURIComponent(cd)}${extra}` }, `Open ${cdLabel}`))] : []),
    ...(cc ? [el('li', {}, el('a', { class: 'button secondary', href: `district.html?geo=cc&id=${encodeURIComponent(cc)}${extra}` }, `Open ${ccLabel}`))] : []),
  );
  const ymStart = state.start.slice(0, 7);
  const ymEnd = state.end.slice(0, 7);
  $('acmp-note').textContent = `Share of each problem among requests at ${here()}, next to the same share across ${[cdLabel, ccLabel].filter(Boolean).join(' and ') || 'its districts'}. ` +
    `The address uses your From and To dates; the districts use whole months, ${monthLabel(ymStart)} to ${monthLabel(ymEnd)}. Problem, description, agency and status filters do not apply here.`;
  const rows = await query(`
    WITH a AS (
      SELECT complaint_type AS t, count(*) AS n FROM req
      WHERE ${where({ skipType: true, skipDesc: true, skipStatus: true, skipAgency: true })}
      GROUP BY 1
    ), ash AS (SELECT t, n / sum(n) OVER () AS a_share FROM a),
    g AS (
      SELECT geo_kind, complaint_type AS t, sum(n) AS n
      FROM ${aggRows(ymStart, ymEnd, [['cd', cd || ''], ['cc', cc || '']])}
      GROUP BY ALL
    ), gs AS (SELECT geo_kind, t, n / sum(n) OVER (PARTITION BY geo_kind) AS g_share FROM g),
    top AS (SELECT t, a_share FROM ash ORDER BY a_share DESC, t LIMIT 10)
    SELECT top.t, top.a_share AS a,
      max(g_share) FILTER (WHERE geo_kind = 'cd') AS d,
      max(g_share) FILTER (WHERE geo_kind = 'cc') AS c
    FROM top LEFT JOIN gs USING (t) GROUP BY top.t, top.a_share ORDER BY a DESC, top.t`);
  if (!rows.length) { $('acmp').replaceChildren(el('p', { text: `No requests at ${here()} in these dates.` })); return; }
  const names = [Here(), cdLabel || 'Community district', ccLabel || 'Council district'];
  const long = rows.flatMap((r) => [
    { t: r.t, where: names[0], share: r.a ?? 0 },
    { t: r.t, where: names[1], share: r.d ?? 0 },
    { t: r.t, where: names[2], share: r.c ?? 0 },
  ]);
  const chart = Plot.plot({
    ariaLabel: `Share of top request types: ${here()}, its community district, its council district`,
    ariaDescription: `Dot chart comparing each top request type's share of requests at ${here()}, in its community district, and in its council district.`,
    width: chartWidth('acmp', 420),
    marginLeft: 180,
    height: 50 + 30 * rows.length,
    x: { label: 'Share of requests', tickFormat: '.0%', grid: true },
    y: { label: null, domain: rows.map((r) => r.t) },
    color: { domain: names, range: [BLUE, DARK, GRAY], legend: true },
    symbol: { domain: names, range: ['circle', 'square', 'triangle'] },
    marks: [Plot.dot(long, { x: 'share', y: 't', fill: 'where', symbol: 'where', r: 5, tip: true })],
  });
  chartWithTable($('acmp'), chart, rows, [
    { key: 't', label: 'Problem' },
    { key: 'a', label: names[0], num: true, fmt: fmtPct },
    { key: 'd', label: names[1], num: true, fmt: fmtPct },
    { key: 'c', label: names[2], num: true, fmt: fmtPct },
  ], `Share of requests by problem: ${here()} and its districts`);
}

async function renderAddresses() {
  if (!rowsOpen('addresses')) return;
  const rows = await query(`
    SELECT address_norm AS a, count(*)::INTEGER AS n, mode(complaint_type) AS top_type
    FROM ${ROWS()} WHERE ${where()} AND address_norm IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 15`);
  $('addresses').replaceChildren(table(rows, [
    { key: 'a', label: 'Address', render: (r) => el('button', { type: 'button', class: 'link', 'aria-label': `Filter to ${r.a}`, onclick: () => applyNow(() => ({ addr: r.a })) }, r.a) },
    { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
    { key: 'top_type', label: 'Most common problem' },
  ], 'Select an address to filter the page to it'));
}

/**
 * Rows of agg/month_type.parquet for the given (geo_kind, geo_id) pairs and months, as a
 * parenthesized subquery. One UNION ALL branch per pair, because DuckDB prunes row groups
 * with min/max statistics only for AND-ed filters; an OR across geo_kind and geo_id made
 * every Compare query read the whole file. The file is sorted by geo_kind, geo_id,
 * year_month (boardstat_build.py), so each branch touches one or two row groups.
 * A null geo_id matches the kind alone ('city' has a single id).
 */
function aggRows(ymStart, ymEnd, pairs) {
  return '(' + pairs.map(([kind, id]) => `
      SELECT geo_kind, complaint_type, n FROM 'agg.parquet'
      WHERE geo_kind = ${lit(kind)}${id === null ? '' : ` AND geo_id = ${lit(id)}`}
        AND year_month BETWEEN ${lit(ymStart)} AND ${lit(ymEnd)}`).join('\n      UNION ALL') + ')';
}

async function renderCompare() {
  const boro = district.borough;
  const ymStart = state.start.slice(0, 7);
  const ymEnd = state.end.slice(0, 7);
  // A borough page compares the borough with the city only (no "borough vs itself", #144).
  const series = IS_BORO
    ? [{ key: 'd', kind: 'borough', id: boro, name: `${boro} (this borough)`, color: BLUE, symbol: 'circle' }]
    : [{ key: 'd', kind: geo, id: geoId, name: 'This district', color: BLUE, symbol: 'circle' },
      { key: 'b', kind: 'borough', id: boro || '', name: boro || 'Borough', color: DARK, symbol: 'square' }];
  series.push({ key: 'c', kind: 'city', id: null, name: 'New York City', color: GRAY, symbol: 'triangle' });
  $('cmp-note').textContent = `Share of each problem among all located requests, ${monthLabel(ymStart)} to ${monthLabel(ymEnd)} (whole months). ` +
    (IS_BORO ? 'Compared with the whole city.'
      : `Compared with ${boro || 'the borough'}${geo === 'cc' ? ' (the borough where most of this district\'s requests are)' : ''} and the whole city.`) +
    ' Problem, agency, status and address filters do not apply here.';
  const first = series[0].kind;
  const rows = await query(`
    WITH a AS (
      SELECT geo_kind, complaint_type AS t, sum(n) AS n
      FROM ${aggRows(ymStart, ymEnd, series.map((x) => [x.kind, x.id]))}
      GROUP BY ALL
    ), s AS (SELECT geo_kind, t, n / sum(n) OVER (PARTITION BY geo_kind) AS share FROM a),
    top_types AS (SELECT t FROM s WHERE geo_kind = ${lit(first)} ORDER BY share DESC LIMIT 10)
    SELECT top_types.t,
      ${series.map((x) => `max(share) FILTER (WHERE geo_kind = ${lit(x.kind)}) AS ${x.key}`).join(',\n      ')}
    FROM top_types LEFT JOIN s USING (t) GROUP BY top_types.t ORDER BY d DESC`);
  const long = rows.flatMap((r) => series.map((x) => ({ t: r.t, where: x.name, share: r[x.key] ?? 0 })));
  const names = series.map((x) => x.name);
  const chart = Plot.plot({
    ariaLabel: IS_BORO ? 'Share of top request types: borough, city' : 'Share of top request types: district, borough, city',
    ariaDescription: IS_BORO
      ? 'Dot chart comparing each top request type\'s share of requests in this borough and the city.'
      : 'Dot chart comparing each top request type\'s share of requests in this district, its borough, and the city.',
    width: chartWidth('compare', 420),
    marginLeft: 180,
    height: 50 + 30 * rows.length,
    x: { label: 'Share of requests', tickFormat: '.0%', grid: true },
    y: { label: null, domain: rows.map((r) => r.t) },
    color: { domain: names, range: series.map((x) => x.color), legend: true },
    symbol: { domain: names, range: series.map((x) => x.symbol) },
    marks: [Plot.dot(long, { x: 'share', y: 't', fill: 'where', symbol: 'where', r: 5, tip: true })],
  });
  chartWithTable($('compare'), chart, rows, [
    { key: 't', label: 'Problem' },
    ...series.map((x) => ({ key: x.key, label: x.name, num: true, fmt: fmtPct })),
  ], 'Share of requests by problem');
}

async function renderDetail() {
  if (!rowsOpen('detail')) return;
  const rows = await query(`
    SELECT strftime(created_date, '%Y-%m-%d %H:%M') AS created, complaint_type AS t, descriptor AS d, status AS s, agency AS a,
           coalesce(incident_address, intersection_street_1 || ' & ' || intersection_street_2) AS addr,
           strftime(closed_date, '%Y-%m-%d') AS closed, ${CLOSED_DAYS} AS dtc,
           CASE WHEN ${NOT_CLOSED_SQL} THEN greatest(0, epoch(${asOfSql}) - epoch(created_date)) / 86400.0 END AS dopen,
           unique_key AS k
    FROM ${ROWS()} WHERE ${where()} ORDER BY created_date DESC, unique_key LIMIT ${PAGE} OFFSET ${page * PAGE}`);
  $('detail').replaceChildren(table(rows, [
    { key: 'created', label: 'Created' }, { key: 't', label: 'Problem' }, { key: 'd', label: 'Description' },
    { key: 's', label: 'Status' }, { key: 'a', label: 'Agency' }, { key: 'addr', label: 'Address' },
    { key: 'closed', label: 'Closed' }, { key: 'dtc', label: 'Days to close', num: true, fmt: (v) => (v == null ? '' : v.toFixed(1)) },
    { key: 'dopen', label: 'Days open (not closed)', num: true, fmt: (v) => (v == null ? '' : v.toFixed(1)) },
    { key: 'k', label: '311 number' },
  ], `Newest first. Days open are counted to when this data was built, ${fmtDateTime(manifest.generated_at)}.`));
  const from = total ? page * PAGE + 1 : 0;
  $('page-label').textContent = `Showing ${fmtInt(from)}–${fmtInt(Math.min(total, (page + 1) * PAGE))} of ${fmtInt(total)}`;
  $('prev').disabled = page === 0;
  $('next').disabled = (page + 1) * PAGE >= total;
}

const CSV_COLUMNS = ['unique_key', 'created_date', 'closed_date', 'agency', 'agency_name', 'complaint_type', 'complaint_type_raw', 'descriptor', 'descriptor_2', 'status',
  'incident_address', 'street_name', 'intersection_street_1', 'intersection_street_2', 'incident_zip', 'bbl', 'borough', 'community_board', 'council_district',
  'latitude', 'longitude', 'resolution_description', 'cd', 'cc', 'days_to_close', 'close_flag'];

function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function downloadCsv() {
  window.boardstatTrack?.('csv_download', { geo, district_id: geoId, page_type: ADDRESS_MODE ? 'address' : 'district' });
  setStatus($('status'), 'Preparing CSV…');
  const sel = CSV_COLUMNS.map((c) => (c.endsWith('_date') ? `strftime(${c}, '%Y-%m-%dT%H:%M:%S') AS ${c}` : c)).join(', ');
  // Straight from the file, so every column is there without keeping it in memory.
  const rows = await query(`SELECT ${sel} FROM ${SRC} WHERE ${where()} ORDER BY created_date, unique_key`);
  const lines = [CSV_COLUMNS.join(',')].concat(rows.map((r) => CSV_COLUMNS.map((c) => csvCell(r[c])).join(',')));
  const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `boardstat-${geo}-${geoId}-${state.start}-to-${state.end}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  setStatus($('status'), `Downloaded ${fmtInt(rows.length)} requests as CSV.`);
}

// ------------------------------------------------------------- map

async function setupMap() {
  mapCtx = await setupRequestMap('map', { geo, geoId });
  renderMapLegend($('map-legend'), { borough: IS_BORO });
}

/** The map, set up once, when it is first drawn (on a borough page, when the reader opens it). */
let mapSetupFailed = false;
async function setupMapOnce() {
  if (mapCtx || mapSetupFailed) return;
  try { await setupMap(); } catch (err) {
    mapSetupFailed = true;
    console.error(err);
    $('map').replaceChildren(el('p', { text: 'The map could not load. Every number on this page is also in the tables. Reload the page to try again.' }));
  }
}

async function renderMap() {
  if (!rowsOpen('map')) return;
  if (!mapCtx) await setupMapOnce();
  if (!mapCtx) return;
  const shown = await loadRequestPoints(mapCtx, ROWS(), where());
  if (ADDRESS_MODE && shown.first) mapCtx.map.jumpTo({ center: shown.first, zoom: 17 });
  $('map-note').textContent = mapNoteText(total, shown.count);
}

// ------------------------------------------------------------- about

function renderAbout() {
  const unloc = !ADDRESS_MODE ? district.unlocated : null;
  const text = IS_BORO
    ? boroughCountsText(district, unloc)
    : 'Every request with a location was placed in this district by BoardStat, using where it happened and today\'s boundary lines.' +
      (unloc ? ` Not counted: ${fmtInt(unloc)} requests since ${longDate(manifest.window.start)} (all dates, not only the ones chosen above) that have no usable location but that the city's own records assign to this community district.` : '');
  $('about').replaceChildren(
    el('p', {}, !ADDRESS_MODE ? '' : isLot(params.get('bbl')) ? 'This page shows every request at this address, plus every request on its tax lot (BBL) under any other address. ' : 'This page shows only requests whose address matches exactly, as the city spelled it. ', text),
    el('ul', { class: 'more-links' },
      el('li', {}, el('a', { class: 'button', href: 'about.html', text: 'About BoardStat: sources and history' })),
      el('li', {}, el('a', { class: 'button secondary', href: 'glossary.html', text: 'Glossary: terms and how numbers are counted' }))),
  );
}

/**
 * Links between a district and its borough (#144). A community district page links to its
 * borough; a borough page lists its districts. Council districts cross borough lines, so a
 * council district page gets no borough link.
 */
function renderBoroughLink() {
  const box = $('place-links');
  if (!box || ADDRESS_MODE) return;
  if (IS_BORO) {
    const link = (d) => el('a', { href: `district.html?geo=cd&id=${encodeURIComponent(d.id)}` }, d.jia ? `Joint Interest Area ${d.id}` : d.label.replace(`${district.borough} `, ''));
    const out = ['Districts in this borough: '];
    district.parts.forEach((d, i) => { if (i) out.push(', '); out.push(link(d)); });
    box.replaceChildren(...out, '.');
    box.hidden = false;
  } else if (geo === 'cd') {
    const b = boroughOfCd(geoId);
    if (!b) return;
    box.replaceChildren(el('a', { id: 'boro-link', href: boroughUrl(b.slug) }, `See all of ${b.name}`), el('span', { class: 'muted', text: ' (every community district in the borough, plus its parks and other areas, with the same charts, map and list)' }));
    box.hidden = false;
  }
}

/** A date as "January 1, 2020". */
const longDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

/** What a borough page counts (#144), in words: the same sentence the glossary explains. */
function boroughCountsText(place, unloc) {
  const cds = place.parts.filter((d) => !d.jia);
  const jias = place.parts.filter((d) => d.jia);
  return `This page counts every request with a location that BoardStat placed inside ${place.borough}: ` +
    `its ${cds.length} community districts` +
    (jias.length ? ` and ${jias.length === 1 ? 'its Joint Interest Area' : `its ${jias.length} Joint Interest Areas`} (parks and other areas outside every community district: ${jias.map((d) => d.id).join(', ')})` : '') +
    '. These are the same requests the district pages count, added together, and the same requests the Compare panel uses for the borough.' +
    (unloc ? ` Not counted: ${fmtInt(unloc)} requests since ${longDate(manifest.window.start)} (all dates, not only the ones chosen above) that have no usable location but that the city's own records assign to one of ${place.borough}'s community districts, and requests with no location and no district at all.` : ' Requests with no usable location are not counted.');
}

/** Address page: the ZIP code and the two districts the address is in, with links. */
async function renderAddressLinks() {
  const [a] = await query(`
    SELECT mode(incident_zip) AS zip, mode(cd) AS cd, mode(cc) AS cc, mode(borough) AS boro,
           median(longitude) AS lng, median(latitude) AS lat,
           -- The lot with the most requests at this address; a tie goes to the lot used most recently.
           (SELECT bbl FROM req WHERE address_norm = ${lit(state.addr)} AND ${LOT_SQL}
            GROUP BY bbl ORDER BY count(*) DESC, max(created_date) DESC, bbl LIMIT 1) AS bbl
    FROM req WHERE address_norm = ${lit(state.addr)}`);
  addrInfo = a || null;
  const link = (g, id) => {
    const d = manifest.districts[g]?.find((x) => String(x.id) === String(id));
    return el('a', { href: `district.html?geo=${g}&id=${encodeURIComponent(id)}` }, d ? d.label : `${g.toUpperCase()} ${id}`);
  };
  const parts = [];
  if (a?.zip) parts.push(`ZIP ${a.zip}`);
  if (a?.cd != null) parts.push(link('cd', a.cd));
  if (a?.cc != null) parts.push(link('cc', a.cc));
  const out = [];
  parts.forEach((p, i) => { if (i) out.push(' · '); out.push(p); });
  const boro = a?.boro && a.boro !== 'Unspecified' ? a.boro.charAt(0) + a.boro.slice(1).toLowerCase().replace(/ (\w)/g, (m, c) => ` ${c.toUpperCase()}`) : null;
  // Cross-reference: BetaNYC's Boundaries Map (github.com/BetaNYC/nyc-boundaries) lists the
  // political and administrative districts at a point. On load it reads lng/lat (not addr),
  // so the link carries the middle of this address's 311 locations; addr is kept as a label.
  const bq = new URLSearchParams({ addr: [state.addr, boro, a?.zip].filter(Boolean).join(', ') });
  if (a?.lng != null && a?.lat != null) { bq.set('lng', a.lng.toFixed(6)); bq.set('lat', a.lat.toFixed(6)); }
  // A button that opens the map, not a link: the Google tag's automatic "outbound click"
  // event would otherwise send the link, with this address in it, to Google (analytics.js).
  // noreferrer keeps this page's URL (also with the address) out of the request.
  const bUrl = `https://boundaries.beta.nyc/?${bq}`;
  const bLink = el('button', { type: 'button', class: 'link', onclick: () => window.open(bUrl, '_blank', 'noopener,noreferrer') },
    'See the boundaries around this address on the BetaNYC Boundaries Map');
  // The same-lot line is counted before anything is drawn, so both lines appear together.
  addrLot = state.bbl || a?.bbl || null;
  const lotLine = el('p', { class: 'no-print', id: 'same-lot', hidden: true });
  if (addrLot) {
    $('addr-links').after(lotLine);
    // A failed count must not stop the page: refresh() draws the line again.
    try { await renderSameLot(); } catch (err) { console.error(err); }
  }
  $('addr-links').replaceChildren(...(out.length ? ['In ', ...out, '. Select a district to see all of it.'] : []));
  (addrLot ? lotLine : $('addr-links')).after(el('p', { class: 'no-print' }, bLink, el('span', { class: 'muted', text: ' (political and administrative districts, opens in a new tab)' })));
  $('boundary-note').textContent = state.bbl
    ? `Every request at this address, plus every request on its tax lot (${state.bbl}, BBL) under any other address. Requests that gave only a cross street are not included.`
    : 'Every request whose address matches this one exactly, as the city spelled it. Requests that gave only a cross street are not included.';
}

/** A link to an address page with this page's district and applied filters. */
const addressHref = (addr, bbl = '') => `address.html?${addressParams(geo, geoId, state, defaultDates(), addr, bbl)}`;

/**
 * Address page: other addresses on the same tax lot (BBL). 311 records the address as typed,
 * so one building can be split across street numbers (a corner lot, a range of street numbers).
 * Counts follow the applied filters.
 */
let sameLotKey = null; // the filters the same-lot line was last counted for, so it is counted once per change
const SAME_LOT_MAX = 8; // a big complex can have dozens of addresses on one lot

async function renderSameLot() {
  const box = $('same-lot');
  if (!box || !addrLot) return;
  // Every request at this address or on its lot, by address. The page's own address keeps
  // all its requests, so its count is the same as the page's.
  const where = whereSql({ ...state, bbl: addrLot });
  if (where === sameLotKey) return;
  const rows = await query(`
    SELECT address_norm AS a, count(*)::INTEGER AS n FROM ${ROWS()}
    WHERE ${where} AND address_norm IS NOT NULL
    GROUP BY 1 ORDER BY 2 DESC, 1`);
  // Other lots 311 recorded for this same address, e.g. a building's lot before and after it
  // became a condominium. The line names them, so a lot view never hides them silently.
  const otherLots = await query(`
    SELECT bbl AS b, count(*)::INTEGER AS n FROM ${ROWS()}
    WHERE ${whereSql({ ...state, bbl: '' })} AND ${LOT_SQL} AND bbl <> ${lit(addrLot)}
    GROUP BY 1 ORDER BY 2 DESC, 1`);
  sameLotKey = where;
  const lotsNote = otherLots.length ? [' ', ...otherLots.flatMap((r, k) => [k ? ' · ' : `${state.addr} also has `,
    `${fmtInt(r.n)} ${r.n === 1 ? 'request' : 'requests'} on tax lot `, el('a', { href: addressHref(state.addr, r.b) }, r.b)]), '.'] : [];
  const others = rows.filter((r) => r.a !== state.addr);
  const lot = el('a', { href: 'glossary.html#bbl' }, 'tax lot');
  if (!others.length) {
    // The lot view always offers the way back; an address page with nothing to add shows nothing.
    box.hidden = !state.bbl && !lotsNote.length;
    box.replaceChildren(...(state.bbl ? ['No other address on this ', lot, ' has requests for these filters. ',
      el('a', { href: addressHref(state.addr) }, `See only ${state.addr}`), '.'] : []), ...lotsNote);
    return;
  }
  const shown = others.slice(0, SAME_LOT_MAX);
  const total = rows.reduce((t, r) => t + r.n, 0);
  // Same shape as the ZIP/district line above: links joined by " · ". Each count is only that
  // address's requests on this lot, so it can be lower than the total on the page it links to.
  const out = ['Requests on this ', lot, ' at other addresses: '];
  shown.forEach((r, k) => {
    if (k) out.push(' · ');
    out.push(`${fmtInt(r.n)} at `, el('a', { href: addressHref(r.a) }, r.a));
  });
  const more = others.length - shown.length;
  if (more > 0) out.push(` · and ${fmtInt(more)} more ${more === 1 ? 'address' : 'addresses'}`);
  out.push('. ', state.bbl
    ? el('a', { href: addressHref(state.addr) }, `See only ${state.addr}`)
    : el('a', { href: addressHref(state.addr, addrLot) }, `See all ${fmtInt(total)} ${total === 1 ? 'request' : 'requests'} at ${rows.length === 1 ? '1 address' : `these ${fmtInt(rows.length)} addresses`}`), '.', ...lotsNote);
  box.hidden = false;
  box.replaceChildren(...out);
}

// ------------------------------------------------------------- refresh / boot

// Traffic events (analytics.js): filter names and short codes only, never values typed or an address.
let lastTracked = null;
let trackTimer = null;
function trackFilters() {
  const key = { dates: `${state.start}|${state.end}`, type: state.types.join('|'), desc: `${state.descs.join('|')}|${state.descEx}`, agency: state.agencies.join('|'), status: state.status, address: state.addr };
  const prev = lastTracked;
  lastTracked = key;
  if (!prev) return; // the first render is the page view itself
  const changed = Object.keys(key).filter((k) => key[k] !== prev[k]);
  clearTimeout(trackTimer);
  trackTimer = setTimeout(() => {
    for (const filter of changed) {
      if (filter === 'dates') {
        const months = Math.round((new Date(state.end) - new Date(state.start)) / (30.44 * 864e5));
        window.boardstatTrack?.('date_range_changed', { geo, district_id: geoId, months, start_year: state.start.slice(0, 4) });
      } else {
        window.boardstatTrack?.('filter_changed', { geo, district_id: geoId, filter });
      }
    }
  }, 1500);
}

// Redraw the charts (only the charts) when the page gets wider or narrower, e.g. a
// window resize or a phone turned sideways. lastChartWidth is set after each refresh.
let lastChartWidth = null;
const chartWidthKey = () => document.querySelector('main')?.clientWidth || 0;
function watchChartWidth() {
  let timer = null;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (lastChartWidth === null || chartWidthKey() === lastChartWidth) return;
      if (loader?.loadPending() || rowsLoader?.loadPending()) return; // the refresh after that load draws at the new width
      lastChartWidth = chartWidthKey();
      try {
        await Promise.all([renderMonthly(), renderAgency(), ...(ADDRESS_MODE ? [renderTimeline(), renderAddressCompare()] : [renderCompare()])]);
      } catch (err) { console.error(err); }
    }, 250);
  });
}

let refreshSeq = 0;
let lastRefreshFailed = false; // Apply always reruns after a failed refresh
async function refresh() {
  const seq = ++refreshSeq;
  trackFilters();
  writeUrl();
  form.render();
  describeFiltersForPrint();
  page = 0;
  priorFailure = null; // this refresh retries a failed background load (loadPriorYear)
  setStatus($('status'), 'Updating…');
  try {
    try { await ensureLoaded(); } catch (err) { err.boardstatLoad = true; err.boardstatSlim = SLIM; throw err; }
    slimLoadFailed = false;
    // The open map, list or addresses: if their rows fail, the charts still draw, and each
    // of those sections says so inside itself. An address filter needs them for every panel.
    rowsError = null;
    try { await ensureRows(); } catch (err) {
      if (state.addr) { err.boardstatLoad = true; throw err; }
      console.error(err);
      rowsError = err;
      freshDataFiles(err).catch((e) => console.error(e));
    }
    if (seq !== refreshSeq) return;
    // The slim file loaded: a failure before it no longer counts. A fallback that has now
    // loaded says what it is reading.
    if (SLIM) { slimFailures = 0; showSlimNote(''); } else if (fellBack) showSlimNote(SLIM_FALLBACK_DONE_MSG);
    syncRowPanels();
    showRowsNote();
    if (firstLoadDone) await fillFilterOptions(); // a no-op unless the rows or the dates changed
    // A page whose first load failed finishes its setup after the first load that works.
    if (!firstLoadDone) await afterFirstLoad();
    setStatus($('status'), 'Updating…');
    await renderKpis();
    if (seq !== refreshSeq) return;
    await Promise.all([renderTop(), renderDescriptors(), renderMonthly(), renderAgencyResponse(), renderAgency(), renderBacklog(), renderDetail(), renderMap(),
      ...(ADDRESS_MODE ? [renderTimeline(), renderAddressCompare(), renderSameLot().catch((err) => console.error(err))] : [renderAddresses(), renderCompare()])]);
    // A link can carry dates in the wrong order: say so instead of just "0 requests match."
    // A section whose rows failed says so inside itself (syncRowPanels); the count stays here.
    if (seq === refreshSeq) setStatus($('status'), state.start > state.end ? DATE_ORDER_MSG : matchMsg(total));
    lastRefreshFailed = Boolean(rowsError);
    lastChartWidth = chartWidthKey();
    // After the form's own Apply or Reset on a phone: close the panel, focus its toggle.
    if (seq === refreshSeq) form.afterRedraw();
    // Only once the page has drawn, so it never waits for the year before.
    if (seq === refreshSeq) loadPriorYear();
  } catch (err) {
    console.error(err);
    lastRefreshFailed = true;
    if (!(err instanceof DataChangedError)) freshDataFiles(err).catch((e) => console.error(e));
    // The error itself stays in the console; the page says what to do.
    if (err.boardstatSlim && !(err instanceof DataChangedError)) setStatus($('status'), slimFailed());
    else setStatus($('status'), err.boardstatLoad || err instanceof DataChangedError ? loadFailedText(err)
      : 'Something went wrong while updating the page. Press Apply filters to try again, or reload the page.');
  }
}

/** An instant as NYC local "floating" time, matching how 311 timestamps are stored (README decision 14). */
function nycLocal(iso) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/** A page with nothing to show (no data, no such place, no address): no filter panel, no dead toggle. */
function hideFilters() {
  $('filters-bar').hidden = true;
  $('filters').hidden = true;
}

async function main() {
  try {
    manifest = await loadManifest();
  } catch (err) {
    $('title').textContent = 'Data not available';
    console.error(err);
    $('as-of').textContent = 'BoardStat\'s data could not be loaded. Reload the page to try again.';
    hideFilters();
    return;
  }
  district = resolvePlace(manifest, geo, geoId);
  if (!district || (ADDRESS_MODE && IS_BORO)) {
    $('title').textContent = IS_BORO ? 'Borough not found' : 'District not found';
    $('as-of').replaceChildren(`No data for this ${IS_BORO ? 'borough' : 'district'}. `, el('a', { href: './', text: 'Choose another place.' }));
    hideFilters();
    return;
  }
  if (ADDRESS_MODE && !params.get('addr')) {
    $('title').textContent = 'No address chosen';
    $('as-of').replaceChildren(el('a', { href: './#addr', text: 'Search for an address.' }));
    hideFilters();
    return;
  }
  const label = !ADDRESS_MODE ? district.label : isLot(params.get('bbl')) ? `${params.get('addr')} and its tax lot` : params.get('addr');
  document.title = `${label} · BoardStat 2.0 (prototype)`;
  $('title').textContent = label;
  renderDataStatus(manifest, $('as-of'), $('stale'));
  renderChanges($('changes'), {
    geo: IS_BORO ? 'cd' : geo, ids: district.parts.map((d) => d.id),
    label: ADDRESS_MODE ? `in ${district.label}` : IS_BORO ? 'in this borough' : 'in this district',
  });
  asOfSql = `CAST(${lit(nycLocal(manifest.generated_at))} AS TIMESTAMP)`;
  const b = geo === 'cc' ? manifest.sources.council_districts : manifest.sources.community_districts;
  $('boundary-note').textContent = IS_BORO
    ? `The whole borough: all ${district.parts.length} of its Community District and Joint Interest Area shapes, Department of City Planning release ${b.version || 'unknown'}.`
    : `Boundary: ${geo === 'cd' ? 'Community District' : 'City Council District'} lines, Department of City Planning release ${b.version || 'unknown'}.` +
      (district.jia ? ' This is a Joint Interest Area (a park or other area outside every community district), not a community district.' : '');
  renderBoroughLink();
  if (geo === 'cc') { $('cc-banner').hidden = false; document.querySelectorAll('.bver').forEach((n) => { n.textContent = b.version || ''; }); }
  renderAbout();

  setStatus($('status'), IS_BORO
    ? `Loading the query engine and the borough's data (all ${district.parts.length} districts; this takes longer than one district)…`
    : 'Loading the query engine and this district\'s data…');
  const names = sourceNames(district);
  SRC = sourceSql(names);
  dataFiles = names.map((n, i) => [n, `data/${district.files[i]}`]);
  districtSources = names.map((n) => sourceSql([n]));
  // A borough page with its slim file (#151) draws its charts from that one file and reads
  // the district files only for the map, the list, top addresses and an address filter.
  const slimFile = IS_BORO && rangeLoading() ? slimFileFor(manifest, district.id) : null;
  SLIM = Boolean(slimFile);
  if (SLIM) {
    dataFiles.push(['b.parquet', `data/${slimFile}`]); // so a failed read can be retried (freshDataFiles)
    loader = createLoader({ exec: query, sources: [lit('b.parquet')], cols: SLIM_COLUMNS.join(', '), checkFresh: freshnessCheck(manifest.generated_at) });
    rowsLoader = createLoader({ exec: query, sources: names.map((n) => sourceSql([n])), cols: LOAD_COLUMNS.join(', '), checkFresh: freshnessCheck(manifest.generated_at), table: 'rows' });
  } else if (rangeLoading()) {
    loader = createLoader({ exec: query, sources: names.map((n) => sourceSql([n])), cols: LOAD_COLUMNS.join(', '), checkFresh: freshnessCheck(manifest.generated_at) });
  }
  try {
    [Plot] = await Promise.all([
      import(PLOT_URL),
      ...names.map((n, i) => registerData(n, `data/${district.files[i]}`)),
      ...(SLIM ? [registerData('b.parquet', `data/${slimFile}`)] : []),
      registerData('agg.parquet', 'data/agg/month_type.parquet'),
    ]);
    // The page's table lives in an in-memory database stored compressed ("COMPRESS: whether
    // the database is compressed. Only applicable for in-memory databases",
    // https://duckdb.org/docs/1.4/sql/statements/attach). Brooklyn's default view takes
    // about 140 MB instead of 770 MB, and a whole borough from 2020 fits at all.
    await query(`ATTACH ':memory:' AS boardstat (COMPRESS true)`);
    await query('USE boardstat');
  } catch (err) {
    console.error(err);
    setStatus($('status'), 'BoardStat could not start: the query engine or the charts did not load. This can happen if the connection drops. Reload the page to try again.');
    return;
  }
  viewStart = manifest.window.default_start || manifest.window.start;
  window.boardstatTrack?.(ADDRESS_MODE ? 'address_viewed' : 'district_selected', { geo, district_id: geoId, page_type: ADDRESS_MODE ? 'address' : 'district' });
  state = readState();
  // The Problem and Description boxes, Exclude, Apply and Reset are UI SDK parts (#187).
  // The form sets their properties, so it waits until they are defined.
  if (!(await formPartsReady())) showPartsFailed();
  form = createFilterForm({
    defaults: defaultFilters,
    lists: formLists,
    onApply: (s) => { state = s; refresh(); },
    lastFailed: () => lastRefreshFailed,
    matchText: () => matchMsg(total),
    setStatus: (msg) => setStatus($('status'), msg),
    lockAddress: ADDRESS_MODE,
    onListOrder: writeUrl,
  });
  form.set(state);
  // Open on a wide screen, closed on a phone (filterform.js setupPanel, #149). Before the
  // first load, so the panel is in its place and the toggle works while the rows load.
  form.setupPanel({ scrollTo: $('filters-bar') });
  const firstParams = filtersToParams(geo, geoId, state, defaultDates());
  updateReportLink(firstParams);
  if (!ADDRESS_MODE) updateFullMapLink(firstParams);
  // A failed first load must never leave the page waiting: say so, and let Apply retry.
  let loaded = true;
  let loadError = null;
  let slimLoadMessage = null;
  try {
    await ensureLoaded();
  } catch (err) {
    console.error(err);
    loaded = false;
    loadError = err;
    lastRefreshFailed = true;
    await freshDataFiles(err);
    // A borough's slim file: the first failure is retried by Apply (slimFailed).
    if (SLIM && !(err instanceof DataChangedError)) slimLoadMessage = slimFailed();
  }
  if (loaded) await afterFirstLoad();
  setupFilters();
  if (IS_BORO && $('fullmap-boro-note')) $('fullmap-boro-note').hidden = false;
  if (!SLIM) await setupMapOnce(); // a borough page with its slim file sets it up when the map is opened
  setupRowPanels();
  watchChartWidth();
  if (loaded) await refresh();
  else setStatus($('status'), slimLoadMessage || loadFailedText(loadError));
}


main();
