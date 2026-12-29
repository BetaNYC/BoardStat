// The Requests tab: the list, and the download of every request in it.
import * as DB from '../data311.js';
import { $, day, esc, fmt } from '../ui/dom.js';
import { ASOF, CAVEAT, SRC } from '../state/list.js';
import { BIG } from './response.js';
import { GCOL, groupOf } from '../piles.js';
import { days, isOpen, ix, none } from '../state/count.js';
import { dots, firstDay, lastDay } from '../state/pick.js';
import { dstr, empty, less, page, printB, showing } from './page.js';
import { mb, progress } from '../ui/total.js';
import { QUIETLY } from '../state/link.js';
import { saveCsv, slug, stamp } from './csv.js';
import { topAddresses } from './changes.js';
import { ui } from '../ui/page.js';
import { view } from '../state/state.js';

const REST = ['unique_key', 'closed_date', 'resolution_description'], // for the list
  // for the CSV: the names the district pages' CSV has, and where each one comes from
  CSV = Object.fromEntries('unique_key created_date closed_date agency agency_name complaint_type descriptor descriptor_2 status incident_address street_name intersection_street_1 intersection_street_2 incident_zip bbl borough community_board council_district latitude longitude resolution_description'.split(' ').map((c) => [c, c]).concat([['cd', 'area_community_district'], ['cc', 'area_council_district']])),
  LIGHT = 3e6; // ask before the list reads more than this
/** The rest of what the City says about the requests in the list. Null until it is here. */
export function rest(l) {
  const c = DB.cells(view.rows, l, REST),
    d = view.rows;
  if (c.ready) return c;
  const go = (note) => c.load(note).then(() => view.rows === d && ui.tab() === 'requests' && page('requests'), () => $('#restsay') && ($('#restsay').textContent = 'The rest of each request did not load. Pick the tab again to retry.'));
  if (c.size < LIGHT || rest.yes === d) go(progress(view.turn));
  else rest.go = () => ((rest.yes = d), go(progress(view.turn)));
  rest.size = c.size;
  return null;
}
export function requests() {
  if (!view.rows) return less('Every request', dots() ? `${topAddresses(view.busiest, ix(view.m0, view.m1, 0, view.busiest))}<p class="small">Only addresses with ${DB.atLeast()} or more requests in a year are counted in this table.</p>` : '');
  if (none()) return empty('Every request');
  const all = ix(view.m0, view.m1),
    l = view.only ? all.filter((i) => view.rows.addr[view.rows.a[i]][3] === view.only) : all,
    see = l.slice(0, view.more),
    R = l.length ? rest(see) : null,
    at = view.only && (view.rows.addr.find((x) => x[3] === view.only)?.[0] ?? 'that address'),
    said = (i) => {
      const [t, c, o] = ['resolution_description', 'closed_date', 'created_date'].map((x) => R.of(x, i)),
        open = isOpen(i);
      return `${open ? `Not closed. Open for ${days(DB.dayNumber(ASOF) - view.rows.day[i])}.` : c ? c < o || c > DB.madeAt() ? `Closed. Its closing date, ${day(stamp(c))}, cannot be right.` : `Closed ${day(stamp(c))}, in ${days((c - o) / 864e5)}.` : 'Closed, with no date.'} 311 number ${R.of('unique_key', i)}.${t ? `<br><b>The agency wrote:</b> ${esc(t)}` : ''}`;
    };
  return `<h2>${view.only ? 'Every request at one address' : 'Every request'}</h2>${showing()}${view.only ? `<p class="flag">Only <b>${esc(at)}</b>. ${view.onlyMore} <span class="quietly">${QUIETLY}</span> <button type="button" class="go noprint" data-alladdr>Show every address</button></p>` : ''}<p>${fmt(l.length)} request${l.length === 1 ? '' : 's'}, newest first. ${fmt(Math.min(view.more, l.length))} shown. ${CAVEAT}</p>${
    l.length ? `<button class="go noprint" id="csv">Download all of them (CSV)</button> ${printB}<p class="small" id="csvsay" role="status"></p>` : ''
  }${view.only ? '' : topAddresses(view.rows, l)}${l.length && !view.only ? '<h3>The list</h3>' : ''}${
    l.length && !R ? `<p class="small" id="restsay">${rest.go ? `Each request also has a 311 number, a closing date and what the agency wrote. <button type="button" class="go" data-rest>Show them (${mb(rest.size)})</button>` : 'Loading what the agency wrote…'} <span class="loading"></span></p>` : ''
  }<ul class="rows">${see
    .map(
      (i) =>
        `<li><span class="sw" style="--c:${GCOL[groupOf(view.rows.agencies[view.rows.g[i]][0])]}"></span><div><b>${esc(view.rows.problems[view.rows.p[i]])}</b><span class="small">${view.rows.desc[view.rows.t[i]] ? esc(view.rows.desc[view.rows.t[i]]) + '<br>' : ''}${esc(view.rows.addr[view.rows.a[i]][0])}<br>${day(dstr(view.rows.day[i]))}. ${esc(view.rows.agencies[view.rows.g[i]][0])}. ${esc(view.rows.status[view.rows.s[i]])}${R ? `<br>${said(i)}` : ''}</span></div><button class="lk" data-a="${view.rows.a[i]}" aria-label="See ${esc(view.rows.addr[view.rows.a[i]][0])} on the map">Map</button></li>`,
    )
    .join('')}</ul>${l.length > view.more ? '<button class="go" id="more">Show 60 more</button>' : ''}${SRC}`;
}
const MOST = 5e5; // rows in one CSV. A spreadsheet stops at about a million, and a phone long before
/** Every request in the list with every column the City has for it that people use. */
export async function bigCsv(say) {
  const d = view.rows,
    l = ix(view.m0, view.m1).filter((i) => !view.only || d.addr[d.a[i]][3] === view.only),
    c = DB.cells(d, l, Object.values(CSV)),
    name = `boardstat-${slug()}-${firstDay()}-to-${lastDay()}.csv`; // of these rows, whatever is picked by the time they are in
  if (l.length > MOST) return say(`That is ${fmt(l.length)} rows, and a file here stops at ${fmt(MOST)}. Pick fewer months, or one kind.`);
  if (c.size > BIG && bigCsv.yes !== l.length) {
    bigCsv.yes = l.length;
    return say(`This has to read ${mb(c.size)} first. Press the button again to go on.`);
  }
  say('Making the file… <span class="loading"></span>');
  try {
    await c.load(progress(view.turn));
  } catch {
    return say('That did not load. Press the button to try again.');
  }
  if (view.rows !== d) return;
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
