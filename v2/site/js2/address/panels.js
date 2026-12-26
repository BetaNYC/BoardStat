// The address page's tables, links and list. Each function fills one section from numbers count.js worked out.
import { el, table, setStatus, fmtInt, fmtDays, fmtDate, fmtDateTime } from '../lib.js';
import { addressParams } from '../filterstate.js';
import { DataChangedError, loadFailedText } from '../loadplan.js';
import { cell } from './rows.js';

const $ = (id) => document.getElementById(id);
const say = (id, text) => $(id).replaceChildren(el('p', { text }));
const NO_MATCH = 'No requests match these filters.';
const dayNumber = (v) => (v == null ? '–' : v.toFixed(1));
const days1 = (v) => (v == null ? '' : v.toFixed(1));

export function drawKpis(k) {
  $('kpis').replaceChildren(...[
    ['Requests', fmtInt(k.n)], ['Not yet closed', fmtInt(k.open)], ['Median time to close', fmtDays(k.med)], ['Average time to close', fmtDays(k.avg)],
  ].map(([label, value]) => el('div', { class: 'kpi' }, el('span', { class: 'value', text: value }), el('span', { class: 'label', text: label }))));
}

/** The ten most common problems. onPick(t): someone chose one, to see its descriptions. */
export function drawTop(rows, chosen, onPick) {
  if (!rows.length) return say('top', NO_MATCH);
  const max = Math.max(1, ...rows.map((r) => r.n));
  $('top').replaceChildren(
    el('ol', { class: 'barlist', 'aria-label': 'Top 10 request types by number of requests' },
      rows.map((r) => el('li', {}, el('button', {
        type: 'button', 'aria-pressed': String(chosen === r.t), onclick: () => onPick(r.t),
      }, el('span', { text: r.t }), el('span', { class: 'bar', style: `width:${(100 * r.n) / max}%`, 'aria-hidden': 'true' }),
      el('span', { class: 'num' }, fmtInt(r.n), el('span', { class: 'sr-only', text: ' requests. Show descriptions.' })))))),
    el('details', { class: 'as-table' }, el('summary', { text: 'Show as table' }), table(rows, [
      { key: 't', label: 'Problem' }, { key: 'n', label: 'Requests', num: true, fmt: fmtInt }, { key: 'med', label: 'Median time to close', num: true, fmt: fmtDays },
    ], 'Top 10 request types')));
}

/** What people described under the chosen problem. The description filter does not narrow it. */
export function drawDescriptions(rows, type, s, applyNow) {
  if (!type) return $('descriptors').replaceChildren();
  const verb = s.descEx ? 'Exclude' : 'Add';
  $('descriptors').replaceChildren(
    el('h3', { text: `What people described: ${type}` }),
    table(rows, [
      { key: 'd', label: 'Description (descriptor)',
        render: (r) => (s.descs.includes(r.d)
          ? el('span', {}, r.d, el('span', { class: 'muted', text: s.descEx ? ' (excluded)' : ' (in the filter)' }))
          : el('button', { type: 'button', class: 'link', 'aria-label': `${verb} description ${r.d} ${s.descEx ? 'from' : 'to'} the filter`,
            onclick: () => applyNow((x) => ({ descs: x.descs.includes(r.d) ? x.descs : [...x.descs, r.d] })) }, r.d)) },
      { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
    ], `Select a description to ${s.descEx ? 'exclude it' : 'add it to the filter'}. The description filter does not narrow this table.`),
    ...(s.types.includes(type) ? []
      : [el('p', {}, el('button', { type: 'button', class: 'secondary', onclick: () => applyNow((x) => ({ types: x.types.includes(type) ? x.types : [...x.types, type] })) }, `Filter the page to ${type}`))]),
  );
}

export function drawAgencies(rows, s, applyNow) {
  if (!rows.length) return say('agency-resp', NO_MATCH);
  $('agency-resp').replaceChildren(table(rows, [
    { key: 'agency', label: 'Agency',
      // Pressed when the page shows this agency alone; selecting it sets a one-agency list, or clears it (#192).
      render: (r) => {
        const only = s.agencies.length === 1 && s.agencies[0] === r.agency;
        return el('span', {},
          el('button', { type: 'button', class: 'link', 'aria-pressed': String(only), 'aria-label': only ? `Stop filtering to ${r.agency}` : `Filter the page to ${r.agency}`,
            onclick: () => applyNow(() => ({ agencies: only ? [] : [r.agency] })) }, r.agency),
          r.agency_name ? el('span', { class: 'muted', text: ` ${r.agency_name}` }) : null);
      } },
    { key: 'n', label: 'Requests', num: true, fmt: fmtInt },
    { key: 'open_n', label: 'Not yet closed', num: true, fmt: fmtInt },
    { key: 'closed_n', label: 'Closed', num: true, fmt: fmtInt },
    { key: 'med', label: 'Median days to close (closed only)', num: true, fmt: dayNumber },
    { key: 'avg', label: 'Average days to close (closed only)', num: true, fmt: dayNumber },
  ], 'Requests and time to close, by agency'));
}

export function dayBefore(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
/** Older requests that are still open. show(agency): someone asked to see them (no agency: all of them). */
export function drawBacklog(rows, start, first, show) {
  if (start <= first) return say('backlog', `The data starts on ${fmtDate(first)}, the same day as the From date, so there is nothing earlier to show. Move the From date later to see older requests that are still open.`);
  const n = rows.reduce((a, r) => a + r.n, 0);
  const lead = `${fmtInt(n)} ${n === 1 ? 'request' : 'requests'} created between ${fmtDate(first)} (when the data starts) and ${fmtDate(dayBefore(start))} ${n === 1 ? 'was' : 'were'} still not closed when this data was built. Problem, description, agency and address filters apply.`;
  if (!n) return say('backlog', lead);
  $('backlog').replaceChildren(
    el('p', {}, lead, ' ', el('button', { type: 'button', class: 'secondary no-print', onclick: () => show() }, 'Show these requests')),
    table(rows, [
      { key: 'agency', label: 'Agency',
        render: (r) => el('span', {},
          el('button', { type: 'button', class: 'link', 'aria-label': `Show the ${fmtInt(r.n)} older requests for ${r.agency} that are still open`, onclick: () => show(r.agency) }, r.agency),
          r.agency_name ? el('span', { class: 'muted', text: ` ${r.agency_name}` }) : null) },
      { key: 'n', label: 'Still not closed', num: true, fmt: fmtInt },
      { key: 'oldest', label: 'Oldest created', fmt: (v) => fmtDate(v) },
    ], 'Older requests still open, by agency'),
  );
}

export const PAGE = 50;
/** One page of the list, newest first. rows: every matching request. asOf: when the data was made. */
export function drawList(rows, page, asOf, madeAt) {
  const shown = rows.slice(page * PAGE, (page + 1) * PAGE).map((r) => ({
    created: new Date(r.created).toISOString().slice(0, 16).replace('T', ' '), t: r.type, d: r.desc, s: r.status, a: r.agency,
    addr: cell(r, 'incident_address') ?? (cell(r, 'intersection_street_1') !== null && cell(r, 'intersection_street_2') !== null ? `${cell(r, 'intersection_street_1')} & ${cell(r, 'intersection_street_2')}` : null),
    closed: r.closed === null ? null : new Date(r.closed).toISOString().slice(0, 10), dtc: r.status === 'Closed' ? r.days : null,
    dopen: r.open ? Math.max(0, asOf - r.created) / 864e5 : null, k: cell(r, 'unique_key'),
  }));
  $('detail').replaceChildren(table(shown, [
    { key: 'created', label: 'Created' }, { key: 't', label: 'Problem' }, { key: 'd', label: 'Description' },
    { key: 's', label: 'Status' }, { key: 'a', label: 'Agency' }, { key: 'addr', label: 'Address' },
    { key: 'closed', label: 'Closed' }, { key: 'dtc', label: 'Days to close', num: true, fmt: days1 },
    { key: 'dopen', label: 'Days open (not closed)', num: true, fmt: days1 },
    { key: 'k', label: '311 number' },
  ], `Newest first. Days open are counted to when this data was built, ${fmtDateTime(madeAt)}.`));
  const n = rows.length;
  $('page-label').textContent = `Showing ${fmtInt(n ? page * PAGE + 1 : 0)}–${fmtInt(Math.min(n, (page + 1) * PAGE))} of ${fmtInt(n)}`;
  $('prev').disabled = page === 0;
  $('next').disabled = (page + 1) * PAGE >= n;
}

/** The lines under the title: ZIP code, districts, the tax lot's line (drawSameLot fills it) and the Boundaries Map. */
export function drawLinks(at, addr, labelOf) {
  const link = (g, id) => el('a', { href: `district.html?geo=${g}&id=${encodeURIComponent(id)}` }, labelOf(g, id));
  const parts = [...(at.zip ? [`ZIP ${at.zip}`] : []), ...(at.cd !== null ? [link('cd', at.cd)] : []), ...(at.cc !== null ? [link('cc', at.cc)] : [])];
  $('addr-links').replaceChildren(...(parts.length ? ['In ', ...parts.flatMap((p, i) => (i ? [' · ', p] : [p])), '. Select a district to see all of it.'] : []));
  const boro = at.boro && at.boro !== 'Unspecified' ? at.boro.charAt(0) + at.boro.slice(1).toLowerCase().replace(/ (\w)/g, (m, c) => ` ${c.toUpperCase()}`) : null;
  // Cross-reference: BetaNYC's Boundaries Map lists the political and administrative districts at a point. It
  // reads lng/lat, so the link carries the middle of this address's 311 locations; addr is kept as a label.
  // A button that opens the map, not a link: the Google tag's automatic "outbound click" event would otherwise
  // send the link, with this address in it, to Google (analytics.js). noreferrer keeps this page's URL (also
  // with the address) out of the request.
  const q = new URLSearchParams({ addr: [addr, boro, at.zip].filter(Boolean).join(', ') });
  if (at.lng !== null && at.lat !== null) { q.set('lng', at.lng.toFixed(6)); q.set('lat', at.lat.toFixed(6)); }
  $('boundaries').replaceChildren(
    el('button', { type: 'button', class: 'link', onclick: () => window.open(`https://boundaries.beta.nyc/?${q}`, '_blank', 'noopener,noreferrer') }, 'See the boundaries around this address on the BetaNYC Boundaries Map'),
    el('span', { class: 'muted', text: ' (political and administrative districts, opens in a new tab)' }));
  $('boundaries').hidden = false;
}

const SAME_LOT_MAX = 8; // a big complex can have dozens of addresses on one lot
/**
 * Other addresses on the same tax lot (BBL). 311 records the address as typed, so one building can be split
 * across street numbers. Counts follow the applied filters. It also names other lots 311 has for this same
 * address (a building's lot before and after it became a condominium), so a lot view never hides them silently.
 */
export function drawSameLot({ here, otherLots }, lot, { geo, id, s, defaults }) {
  const box = $('same-lot'), href = (addr, bbl = '') => `address.html?${addressParams(geo, id, s, defaults, addr, bbl)}`;
  const lotsNote = otherLots.length ? [' ', ...otherLots.flatMap((r, k) => [k ? ' · ' : `${s.addr} also has `,
    `${fmtInt(r.n)} ${r.n === 1 ? 'request' : 'requests'} on tax lot `, el('a', { href: href(s.addr, r.b) }, r.b)]), '.'] : [];
  const others = here.filter((r) => r.a !== s.addr), word = el('a', { href: 'glossary.html#bbl' }, 'tax lot');
  if (!others.length) {
    // The lot view always offers the way back; an address page with nothing to add shows nothing.
    box.hidden = !s.bbl && !lotsNote.length;
    return box.replaceChildren(...(s.bbl ? ['No other address on this ', word, ' has requests for these filters. ', el('a', { href: href(s.addr) }, `See only ${s.addr}`), '.'] : []), ...lotsNote);
  }
  const total = here.reduce((t, r) => t + r.n, 0), more = others.length - SAME_LOT_MAX;
  // Each count is only that address's requests on this lot, so it can be lower than the total on the page it links to.
  box.replaceChildren('Requests on this ', word, ' at other addresses: ',
    ...others.slice(0, SAME_LOT_MAX).flatMap((r, k) => [...(k ? [' · '] : []), `${fmtInt(r.n)} at `, el('a', { href: href(r.a) }, r.a)]),
    ...(more > 0 ? [` · and ${fmtInt(more)} more ${more === 1 ? 'address' : 'addresses'}`] : []), '. ',
    s.bbl ? el('a', { href: href(s.addr) }, `See only ${s.addr}`)
      : el('a', { href: href(s.addr, lot) }, `See all ${fmtInt(total)} ${total === 1 ? 'request' : 'requests'} at ${here.length === 1 ? '1 address' : `these ${fmtInt(here.length)} addresses`}`), '.', ...lotsNote);
  box.hidden = false;
}

/** The status line, or any section, says what did not load and offers to try again. */
export function drawFailed(id, text, again, err) {
  const old = err instanceof DataChangedError; // then this page can read nothing more: trying again would never work
  if (old) text = loadFailedText(err);
  const button = el('button', { type: 'button', class: 'secondary', onclick: old ? () => location.reload() : again }, old ? 'Reload the page' : 'Try again');
  if (id === 'status') { setStatus($('status'), `${text} `); $('status').append(button); } else $(id).replaceChildren(el('p', { class: 'section-error' }, `${text} `, button));
}
