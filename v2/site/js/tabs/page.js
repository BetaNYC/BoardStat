// What the four tabs share: tables that sort, and drawing a tab again without losing anyone's place.
import * as DB from '../data311.js';
import { $, esc, fmt } from '../ui/dom.js';
import { SRC } from '../state/list.js';
import { announce } from '../ui/total.js';
import { changes } from './changes.js';
import { deepButton } from '../ui/cards.js';
import { filterWords } from '../state/link.js';
import { monthsNow, nm, picked, shape, span, when } from '../state/pick.js';
import { report, sortList } from './report.js';
import { requests } from './requests.js';
import { response } from './response.js';
import { ui } from '../ui/page.js';
import { view } from '../state/state.js';

// ---- Changes, Response, Requests, Report
export const PG = $('#page'),
  T = (h, rows, sorted, label = h[0]) =>
    `<div class="tw" tabindex="0" role="region" aria-label="${label}, table"><table><thead><tr>${h.map((x, i) => `<th scope="col"${i ? ' class="n"' : ''}${sorted && sorted[0] === x ? ` aria-sort="${sorted[1]}"` : ''}><button>${x}</button></th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
// A cell is its text, or [text, the value to sort by]. A null value ("–", or no percent) goes last both ways.
export const tr = (c) =>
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
export const showing = (...skip) =>
  `<p class="show"><b>Showing:</b> ${esc([nm(), when(), ...(skip.includes('problem') || !view.probs.length ? ['all problems'] : []), ...filterWords(skip)].join(', '))}.</p>`;
export const empty = (t) =>
  `<h2>${t}</h2><p class="flag"><b>No agency is picked,</b> so there is nothing to show.</p><button class="go f" data-every="1">Pick all agencies</button>${SRC}`; // the boxes are all off
export const whole = () =>
  filterWords().length ? '<p class="flag noprint">This report always covers every request here, whatever is picked under Filter by kind.</p>' : '';
export const less = (t, extra = '') =>
  `<h2>${t}</h2><p>${view.kind === 'boro' && view.id ? `For a whole borough, this page has to read every request there, ${span(...monthsNow())}. On a phone, pick a smaller area or fewer months.` : picked() ? 'No reports here in these files.' : shape() ? 'Draw a shape first.' : 'Pick an area first.'}</p>${view.kind === 'boro' && view.id ? deepButton() : ''}${extra}${SRC}`;
/** Draw a tab's page. Whoever is on one of its controls stays there. */
export function page(t) {
  const at = PG.contains(document.activeElement) && document.activeElement,
    mark = (e) => [e.id, e.matches('button, a') && e.textContent, e.closest('.tw')?.getAttribute('aria-label')].join('|'),
    was = at && mark(at),
    same = () => [...PG.querySelectorAll(at.tagName)].filter((e) => mark(e) === was), // every row has a button "Map"
    nth = at && same().indexOf(at),
    title = (d) => $('summary', d)?.firstChild.textContent,
    open = [...PG.querySelectorAll('details[open]')].map(title);
  fill(t);
  for (const d of PG.querySelectorAll('details')) if (open.includes(title(d))) d.open = true;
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
export const sorts = {};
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
export function sortBy(b) {
  const th = b.closest('th'),
    w = b.closest('.tw');
  if (w.dataset.list) return sortList(w.dataset.list, th.dataset.c);
  const was = th.getAttribute('aria-sort'),
    s = [th.textContent, was ? (was === 'ascending' ? 'descending' : 'ascending') : th.cellIndex ? 'descending' : 'ascending'];
  sorts[ui.tab() + w.getAttribute('aria-label')] = s;
  order(w, s);
}
export const dstr = DB.dstr;
