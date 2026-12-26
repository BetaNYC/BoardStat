// The total and its change, in the strip under the map, and what the page says while it loads.
import * as DB from '../data311.js';
import { $, esc, fmt, mon } from './dom.js';
import { PG } from '../tabs/page.js';
import { canCompare, exact, finer, full, shape, when, wide } from '../state/pick.js';
import { change, cut } from '../state/count.js';
import { filterWords } from '../state/link.js';
import { label, LAST, ms } from '../state/list.js';
import { columns } from '../layers/columns.js';
import { fc } from '../layers/tools.js';
import { map } from '../layers/map.js';
import { ui } from './page.js';
import { view } from '../state/state.js';

/** What a link asked for that totals cannot show. */
export const unused = () => !view.rows && (wide() ? exact() && 'Totals here are for full months.' : (finer() || exact()) && 'Totals here are for full months and every description, status and agency.');
/** Only the monthly counts are needed for the total: no filter is on that they do not have. */
export const plainCounts = () => !shape() && !finer() && !exact();
/** The total and its change (c: from change(), or null). k and i: the kind of area and which one. late: the year before is still loading. */
export const totalHtml = (n, c, k = view.kind, i = view.id, late = false) =>
  `<b>${fmt(n)}</b> requests${c ? ` <strong>${c.broken ? '' : c.t.replace(/^[▲▼]/, '<span aria-hidden="true">$&</span>')}</strong>` : ''} <span class="small">${when()}. ${view.drawn ? 'Inside your shape. ' : i !== null ? `${esc(label(k, i))}. ` : k !== 'city' ? 'All of New York City. ' : ''}${c && !c.broken ? '<span class="more">Change is from a year before. </span>' : ''}${late ? 'Loading the year before… <span class="loading"></span> ' : ''}${c?.broken ? `Not compared: ${c.t}. ` : ''}${view.m1 > LAST ? `${mon(ms.at(-1))} is not finished. ` : ''}${unused() ? `${unused()} ` : ''}${i === null && !view.drawn ? '<span class="more">Requests with no usable location are not counted.</span>' : ''}</span>${filterWords().length ? `<span class="small"><strong>${esc(filterWords().join('; '))}</strong></span>` : ''}`;
/** Put the total and its change on the screen, from firstCounts alone. The rest of the page comes when it can. */
export function firstTotal(k, i) {
  const v = DB.monthsBy(i === null ? 'city' : k, view.probs, ms)[i ?? 'nyc'];
  if (!v) return;
  view.names = DB.problemMonths();
  const n = cut(v);
  $('#total').innerHTML = `${totalHtml(n, canCompare() ? change(n, cut(v, view.m0 - 12, view.m1 - 12), view.probs) : null, k, i)} <span class="small">Loading the rest… <span class="loading"></span></span>`;
}
/** Say this to a screen reader, unless something newer comes first. The strip is not a live region: it changes four times
 *  while an area loads, and it is hidden on the other tabs. */
let sayT = 0;
export function announce(t, ms = 300) {
  clearTimeout(sayT);
  sayT = setTimeout(() => $('#say').textContent !== t && ($('#say').textContent = t), ms);
}
export const mb = (n) => `${Math.max(0.1, n / 1e6).toFixed(1)} MB`;
export const bar100 = (done, all) => `<span class="prog" aria-hidden="true"><progress value="${done}" max="${all}"></progress> ${mb(done)} of ${mb(all)}</span>`;
/** Show how much of a download is in, for as long as this is still what someone wants. */
export const progress = (n) => (done, all) => {
  if (n === view.turn) for (const el of document.querySelectorAll('.loading')) el.innerHTML = bar100(done, all);
};
/** The strip while requests load. The total is known already, from the counts, unless a finer filter is on. */
export function waiting() {
  const v = plainCounts() && view.counts.shade?.[view.id],
    n = v && cut(v),
    c = v && canCompare() && change(n, cut(v, view.m0 - 12, view.m1 - 12), view.probs);
  $('#total').innerHTML = `${v ? `<b>${fmt(n)}</b> requests ${c && !c.broken ? `<strong>${c.t.replace(/^[▲▼]/, '<span aria-hidden="true">$&</span>')}</strong> ` : ''}` : ''}<span class="small">Loading ${full() ? 'every address' : ''}…</span> <span class="loading"></span>`;
  $('#now').textContent = 'Loading…';
  map.setFilter('cd-on', ['==', ['get', 'id'], shape() ? '' : (view.id ?? '')]); // where it will be
}
/** Take the last choice's numbers off the page: while the next one loads, and when it did not. Else they are read as its own. */
export function blank(circlesToo = true) {
  $('#bars').classList.add('old'); // drawBars shows them again
  $('#names').innerHTML = $('#yrnote').innerHTML = '';
  for (const el of document.querySelectorAll('[data-n]')) el.textContent = '';
  map.setPaintProperty('cd', 'fill-color', '#d9dce0');
  if (!circlesToo) return;
  view.piles = [];
  view.onMap = null;
  map.getSource('q').setData(fc([]));
  columns();
}
export function failed(n, e) {
  console.info(e.message);
  if (n !== view.turn) return;
  view.loadedFor = '';
  blank();
  $('#total').innerHTML = 'This did not load. <button type="button" class="go" data-again>Try again</button>';
  $('#now').textContent = 'This did not load.';
  announce('This did not load. There is a Try again button.');
  if (ui.tab() !== 'map') PG.innerHTML = '<h2>This did not load</h2><p>Check your connection.</p><button type="button" class="go f" data-again>Try again</button>';
}
