// The Report tab: the monthly report, or the yearly briefing (briefing.js).
import { $, day, esc, fmt, mon, sum } from '../ui/dom.js';
import { asOf, CAVEAT, LAST, ms, SET, SRC, YEARS, yr } from '../state/list.js';
import { briefing } from './briefing.js';
import { days } from '../state/count.js';
import { dstr, less, num, sorts, T, tr, whole } from './page.js';
import { nm } from '../state/pick.js';
import { older, oldSay } from './response.js';
import { refresh } from '../load.js';
import { url } from '../state/url.js';
import { view } from '../state/state.js';

// ---- Report: the monthly list, or the yearly briefing
export const report = () =>
  `<div class="pick noprint" role="group" aria-label="Which report">${[
    ['month', 'Monthly report'],
    ['year', 'Yearly report'],
  ]
    .map(([k, t]) => `<button class="go" data-rep="${k}" aria-pressed="${(k === 'year') === view.yearly}">${t}</button>`)
    .join('')}</div>${whole()}${view.yearly ? briefing() : monthly()}`;
export const LISTS = {},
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
      date: dstr(view.rows.day[i]),
      problem: view.rows.problems[view.rows.p[i]],
      agency: view.rows.agencies[view.rows.g[i]][0],
      status: view.rows.status[view.rows.s[i]],
      address: view.rows.addr[view.rows.a[i]]?.[0] ?? 'No address given',
      desc: view.rows.desc[view.rows.t[i]],
      days: view.rows.d[i],
    }),
    fresh = [],
    old = [...view.older[m].older];
  for (let i = view.rows.m.length - 1; i >= 0; i--) if (view.rows.m[i] === m) fresh.push(row(i)); // the file is newest first, so this reads oldest first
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
  const [y, m] = ms[view.reportMonth].split('-'),
    full = ms.slice(0, LAST + 1),
    names = [...Array(12)].map((_, i) => String(i + 1).padStart(2, '0'));
  return `<div class="when month noprint"><label>Month<select id="rm">${names.map((x) => `<option value="${x}"${x === m ? ' selected' : ''}${full.includes(`${y}-${x}`) ? '' : ' disabled'}>${mon(`2000-${x}`).slice(0, 3)}</option>`).join('')}</select></label><label>Year<select id="ry">${[...new Set(full.map((x) => x.slice(0, 4)))].map((x) => `<option${x === y ? ' selected' : ''}>${x}</option>`).join('')}</select></label></div><p class="flag noprint" id="rsay" role="status" hidden></p>`;
}
function monthly() {
  if (!view.rows) return less('Monthly report');
  if (!older(view.reportMonth, true))
    return `<h2>${esc(nm())}: monthly report, ${mon(ms[view.reportMonth])}</h2>${monthMenus()}<p id="oldwait" role="status">${oldSay(view.reportMonth, true)}</p>${SRC}`;
  const { first, fresh, old } = monthRows(view.reportMonth),
    name = mon(ms[view.reportMonth]),
    asDay = asOf(YEARS.find((y) => y.year === yr(view.reportMonth))),
    asOfDay = day(asDay),
    X = view.older[view.reportMonth],
    since = X.since,
    blank = X.blank,
    an = new Map([...Object.entries(X.names), ...view.rows.agencies]),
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
export const redraw = (k, focus) => {
  const el = $(k === 'fresh' ? '#lnew' : '#lold'),
    x = el.querySelector('.tw')?.scrollLeft;
  el.innerHTML = listHtml(k);
  if (x) el.querySelector('.tw').scrollLeft = x;
  ($(focus, el) ?? $('.tw', el)).focus({ preventScroll: true });
};
export function sortList(k, c) {
  const [was, dir] = sorts['list' + k] ?? ['date', 'ascending'];
  sorts['list' + k] = [c, was === c && dir === 'ascending' ? 'descending' : 'ascending'];
  arrange(k);
  redraw(k, `th[data-c="${c}"] button`);
}
export function setMonth(ev) {
  // the same rule as the Start and End menus: a month with no data moves to the nearest one, and says so
  const want = `${$('#ry').value}-${$('#rm').value}`,
    el = ev.target.id;
  let i = ms.indexOf(want),
    say = '';
  if (i < 0 || i > LAST) {
    i = want < ms[0] ? 0 : LAST;
    say = `${mon(want)} is not a full month in the data yet, so this is ${mon(ms[i])}.`;
  }
  view.reportMonth = i;
  url({ month: view.reportMonth === LAST ? null : ms[view.reportMonth] });
  refresh().then(() => {
    $('#' + el)?.focus({ preventScroll: true });
    if (say && $('#rsay')) { // else another tab was picked
      $('#rsay').hidden = false;
      $('#rsay').textContent = say;
      $('#rm').classList.add('moved');
    }
  });
}
