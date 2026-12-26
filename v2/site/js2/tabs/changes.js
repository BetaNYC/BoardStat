// The Changes tab.
import * as DB from '../data311.js';
import { $, esc, fmt, mon, sum } from '../ui/dom.js';
import { A, CAVEAT, LAST, ms, SRC } from '../state/list.js';
import { by, change, cut, ix, ixHere, none } from '../state/count.js';
import { canCompare, exact, finer, nm, picked, shape, someAgencies, TWO, wide, X, yearAgo, yearsPicked } from '../state/pick.js';
import { chg, empty, less, num, page, pb0, printB, showing, T, tr } from './page.js';
import { compared } from '../load.js';
import { kindBox } from '../ui/filters.js';
import { plainCounts, progress } from '../ui/total.js';
import { ui } from '../ui/page.js';
import { view } from '../state/state.js';

/** Each problem's share of all requests here, in the borough and in the city. l: [problem, count here]. n: every request here. */
function shares(l, n) {
  if (view.id === null || finer() || (view.rows && exact()) || !n) return ''; // the borough and the city have whole months, and every kind
  const now = [ms[view.m0], ms[view.m1]],
    bo = view.kind === 'boro' ? null : A[view.kind].ids[view.id].boro,
    of = (k, i) => {
      const r = DB.problemsBy(k, i, now, null),
        all = sum(r.map((x) => x.n)),
        m = new Map(r.map((x) => [x.p, x.n]));
      return (p) => (all ? ((m.get(p) ?? 0) / all) * 100 : 0);
    },
    boro = bo && of('boro', bo),
    city = of('city', null),
    c = (v) => [`${v < 1 && v > 0 ? 'under 1' : Math.round(v)}%`, v];
  return `<h3>Is this place different?</h3>${T(
    ['Problem', 'Share here', ...(bo ? [bo] : []), 'New York City'],
    l.map(([p, k]) => tr([pb0(p), c((k / n) * 100), ...(bo ? [c(boro(p))] : []), c(city(p))])),
    ['Share here', 'descending'],
    'Is this place different?',
  )}<p class="small">Of every request here, how many were about each problem.</p>`;
}
/** What people described, under each of the most reported problems. */
function described(l) {
  const H = '<h3>What people described</h3>',
    d = X();
  if (!d) {
    if (!wide()) return '';
    const n = view.turn;
    DB.loadSplit(yearsPicked(), ms, progress(n)).then(
      (w) => {
        view.split = w;
        if (n !== view.turn) return;
        kindBox();
        if (ui.tab() === 'changes') page('changes');
      },
      () => n === view.turn && $('#descsay') && ($('#descsay').textContent = 'The descriptions did not load. Pick the tab again to retry.'),
    );
    return `${H}<p id="descsay">Loading… <span class="loading"></span></p>`;
  }
  const in_ = new Map(l.map(([p]) => [d.problems.indexOf(p), new Map()]));
  for (const i of ixHere(view.m0, view.m1, 'p')) {
    const m = in_.get(d.p[i]);
    if (m) m.set(d.t[i], (m.get(d.t[i]) ?? 0) + (d.n ? d.n[i] : 1));
  }
  return `${H}<p class="small">Open a problem to see what people said about it. Pick a description to see it on the map.</p>${l
    .map(([p, k]) => {
      const t = [...in_.get(d.problems.indexOf(p))].sort((x, y) => y[1] - x[1]);
      return `<details class="said"><summary>${esc(p)} <span class="small">${fmt(k)}</span></summary><ul>${t
        .slice(0, 10)
        .map(([x, n]) => `<li><button class="lk" data-p="${esc(p)}" data-t="${esc(d.desc[x] || '(none)')}">${esc(d.desc[x] || 'No description')}</button> <span class="small">${fmt(n)}</span></li>`)
        .join('')}${t.length > 10 ? `<li class="small">And ${fmt(sum(t.slice(10).map((x) => x[1])))} more, in ${t.length - 10} other descriptions.</li>` : ''}</ul></details>`;
    })
    .join('')}`;
}
/** The addresses with the most, for the filters that are on. */
export function topAddresses(d, l) {
  const r = by(l, 'a', d).filter(([i]) => d.addr[i][0] !== 'No address given').slice(0, 15);
  return r.length
    ? `<h3>Addresses with the most</h3>${T(
        ['Address', 'Requests'],
        r.map(([i, k]) => tr([[`<button class="lk" data-a="${i}">${esc(d.addr[i][0])}</button>`, d.addr[i][0]], num(k)])),
        ['Requests', 'descending'],
        'Addresses with the most',
      )}<p class="small">The top ${r.length}. One person can report many times.</p>`
    : '';
}
export function changes() {
  const H = '<h2>Are reports going up or down?</h2>',
    more2 = (l, n) => shares(l, n) + described(l) + printB;
  if (!view.rows && shape()) return less('Are reports going up or down?');
  if (X() && none()) return empty('Are reports going up or down?');
  if (!canCompare()) {
    const x = view.rows && by(ix(view.m0, view.m1, 'p'), 'p').map(([q, k]) => [view.rows.problems[q], k]),
      all = x || view.top.map((x) => [x.p, x.n]),
      l = all.slice(0, 10),
      n0 = sum(all.map((x) => x[1]));
    return `${H}${showing('problem')}<p class="flag">${X() && view.status ? 'To compare with a year before, set Status to “Any status”. Older requests have had longer to close, so comparing them by status would mislead.' : `To compare with a year before, pick full months from ${mon(ms[ms.findIndex((_, i) => i >= 12 && yearAgo(i))])} to ${mon(ms[LAST])}.`}</p>${TWO ? '<button class="go" data-y>Use the last 12 full months</button>' : ''}<h3>Ten most reported problems</h3>${T(
      ['Problem', 'Requests'],
      l.map(([p, k]) => tr([pb0(p), num(k)])),
      ['Requests', 'descending'],
    )}<p class="small">${CAVEAT}</p>${more2(l, n0)}${SRC}`;
  }
  const row = (t, v) => {
      const c = change(cut(v), cut(v, view.m0 - 12, view.m1 - 12));
      return tr([t, chg(c)]);
    },
    city = view.counts.all[Object.keys(view.counts.all)[0]],
    bo = view.kind === 'boro' || !view.id || shape() || A[view.kind].ids[view.id].boros?.length > 1 ? null : A[view.kind].ids[view.id].boro,
    bv = bo && view.counts.boro[Object.keys(A.boro.ids).find((x) => A.boro.ids[x].label === bo)];
  const narrow = view.rows && (someAgencies() || view.descs.length > 0);
  let n, p, l;
  if (view.rows) {
    const x = ix(view.m0, view.m1, 'p'),
      y = compared() && !plainCounts()
        ? by(ix(view.m0 - 12, view.m1 - 12, 'p'), 'p').map(([q, k]) => [view.rows.problems[q], k])
        : view.top.map((t) => [t.p, t.w]), // the monthly counts have the same numbers, before its requests are in, and also when a file of them is missing
      pm = new Map(y);
    n = x.length;
    p = sum(y.map((t) => t[1]));
    l = by(x, 'p')
      .slice(0, 10)
      .map(([q, k]) => ({ p: view.rows.problems[q], n: k, w: pm.get(view.rows.problems[q]) || 0 }));
  } else {
    n = sum(view.top.map((x) => x.n));
    p = sum(view.top.map((x) => x.w));
    l = view.top.slice(0, 10);
  }
  const me = change(n, p);
  return `${H}${showing('problem')}<p>Against the same months a year before.</p>${T(
    ['Place', 'Change'],
    [
      ...(picked()
        ? [
            tr([
              [`<b>${esc(nm())}</b>`, nm()],
              [`<b>${me.t}</b>`, me.p ?? null],
            ]),
          ]
        : []),
      ...(narrow ? [] : [...(bv ? [row(bo, bv)] : []), row('New York City', city)]),
    ],
  )}${narrow ? '<p class="small">Clear the description and tick every agency to see the borough and the city too.</p>' : ''}
   <h3>Ten most reported problems</h3>${T(
     ['Problem', 'Now', 'Year before', 'Change'],
     l.map((x) => tr([pb0(x.p), num(x.n), num(x.w), chg(change(x.n, x.w, [x.p]))])),
     ['Now', 'descending'],
   )}<p class="small">Pick a problem to see it on the map. No percent when last year had under 50, and those go last when you sort by change. ${CAVEAT}</p>${more2(l.map((x) => [x.p, x.n]), n)}${SRC}`;
}
