// The Response tab, and the older requests that are still open.
import * as DB from '../data311.js';
import { $, esc, fmt, mon } from '../ui/dom.js';
import { CAVEAT, ms, PART, SRC, THROUGH } from '../state/list.js';
import { bar100, mb } from '../ui/total.js';
import { by, counted, days, in14, isOpen, ix, mean, med, none } from '../state/count.js';
import { canCompare, spec } from '../state/pick.js';
import { compared } from '../load.js';
import { empty, less, num, page, pb0, pct, printB, showing, T, tr } from './page.js';
import { ui } from '../ui/page.js';
import { view } from '../state/state.js';

export function response() {
  if (!view.rows) return less('Is the City responding?');
  if (none()) return empty('Is the City responding?');
  if (view.m0 > 0) older(view.m0, false);
  const l = ix(view.m0, view.m1, 'status'),
    pv = compared() && ix(view.m0 - 12, view.m1 - 12, 'status'), // it can come a little after the rest
    rows = by(l, 'g').filter((x) => x[1] >= 50),
    each = by(l, 'p').filter((x) => x[1] >= 50).slice(0, 15),
    all = in14(l);
  return `<h2>Is the City responding?</h2>${showing('status')}${view.status ? '<p class="flag">Status is not used on this page, because it is about how many were closed.</p>' : ''}${
    l.length
      ? `<p>All ${fmt(l.length)} requests together: ${all === null ? '' : `<b>${all}%</b> closed in 14 days, `}half of the closed ones within <b>${days(med(l))}</b>, average <b>${days(mean(l))}</b>, and <b>${fmt(l.filter((i) => isOpen(i)).length)}</b> still open.</p>`
      : ''
  }${
    rows.length
      ? T(
          ['Agency', 'Requests', 'Closed in 14 days', ...(pv ? ['Year before'] : []), 'Half closed within', 'Still open'],
          rows.map(([g, n]) => {
            const s = l.filter((i) => view.rows.g[i] === g),
              q = pv && pv.filter((i) => view.rows.g[i] === g),
              z = in14(s);
            return tr([
              [`<b>${esc(view.rows.agencies[g][0])}</b> <br><span class="small">${esc(view.rows.agencies[g][1])}</span>`, view.rows.agencies[g][0]],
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
            const s = l.filter((i) => view.rows.p[i] === q);
            return tr([pb0(view.rows.problems[q]), num(n), pct(in14(s)), [days(med(s)), med(s)], [days(mean(s)), mean(s)], num(s.filter((i) => isOpen(i)).length)]);
          }),
          ['Requests', 'descending'],
          'By problem',
        )}<p class="small">The ${each.length} most reported, with 50 or more requests.</p>`
      : ''
  }${view.m0 > 0 ? (older(view.m0, false) ? `<p class="flag"><b>${fmt(view.older[view.m0].older.filter((r) => (!view.probs.length || view.probs.includes(r.problem)) && (!view.descs.length || view.descs.includes(r.desc || '(none)') !== view.descEx) && counted(r.agency)).length)}</b> requests here from before ${mon(ms[view.m0])} are still open, counting back to ${mon(ms[0])} only.</p>` : `<p class="flag" id="oldwait">${oldSay(view.m0)}</p>`) : ''}${printB}${SRC}`;
}
export const BIG = 10e6; // ask before a download bigger than this. Nothing on the map is.
/** Older requests that were not closed yet when month m began. Reads the earlier years, so it comes after the page.
 *  list: with what the monthly report's list needs, not only what it takes to count them. */
export function older(m, list) {
  const o = view.older,
    k = m + (list ? 'list' : 'count');
  if (o[m] && (o[m].full || !list)) return o[m];
  if (!o[k]) {
    const w = (o[k] = { done: 0, all: 0 }),
      show = () => o === view.older && $('#oldwait') && ($('#oldwait').innerHTML = oldSay(m, list)),
      next = m + 1 < ms.length ? `${ms[m + 1]}-01` : THROUGH;
    DB.loadOlder(spec(), ms[m] + '-01', next, list, (done, all) => {
      Object.assign(w, { done, all });
      const ask = !done && all > BIG && new Promise((go) => (w.go = () => ((w.go = null), show(), go())));
      show();
      return ask;
    }).then(
      (r) => {
        if (!o[m]?.full) o[m] = r;
        if (o === view.older && view.shown === view.turn && ['response', 'report'].includes(ui.tab())) page(ui.tab()); // else the page is drawn when its own requests are in
      },
      () => {
        delete o[k];
        if (o === view.older && $('#oldwait')) $('#oldwait').textContent = 'Older requests did not load. Pick the tab again to retry.';
      },
    );
  }
  return null;
}
export function oldSay(m, list) {
  const w = view.older[m + (list ? 'list' : 'count')],
    what = list ? 'the older requests' : 'older requests that are still open';
  return w?.go
    ? `To ${list ? 'list' : 'count'} ${what}, this page has to read every one since ${mon(ms[0])}. That is a ${mb(w.all)} download. <button type="button" class="go" data-big="${m + (list ? 'list' : 'count')}">Load it</button>`
    : `${list ? 'Loading' : 'Counting'} ${what}… ${w?.all ? bar100(w.done, w.all) : ''}`;
}
