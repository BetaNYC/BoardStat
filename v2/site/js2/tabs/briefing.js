// The yearly briefing: fixed rules, not written by AI.
import { CAVEAT, I0, LAST, SRC } from '../state/list.js';
import { by, change, in14, ix } from '../state/count.js';
import { chg, less, num, pb0, pct, T, tr } from './page.js';
import { esc, fmt } from '../ui/dom.js';
import { nm, span } from '../state/pick.js';
import { view } from '../state/state.js';

export function briefing() {
  // fixed rules over the last 12 full months, whatever the options say
  if (!view.rows) return less('A short briefing');
  const n = ix(I0, LAST, 1),
    p = ix(I0 - 12, I0 - 1, 1),
    pn = new Map(by(n, 'p')),
    pp = new Map(by(p, 'p'));
  const mv = [...new Set([...pn.keys(), ...pp.keys()])].map((i) => {
      const x = pn.get(i) || 0,
        y = pp.get(i) || 0;
      return { q: view.rows.problems[i], n: x, p: y, c: change(x, y, [view.rows.problems[i]], I0, LAST) };
    }),
    ok = mv.filter((x) => !x.c.broken && x.p >= 50),
    rise = ok
      .filter((x) => x.n > x.p)
      .sort((x, y) => y.n - y.p - (x.n - x.p))
      .slice(0, 5),
    fall = ok
      .filter((x) => x.n < x.p)
      .sort((x, y) => x.n - x.p - (y.n - y.p))
      .slice(0, 3),
    br = mv.filter((x) => x.c.broken && x.n + x.p >= 50);
  const slow = by(n, 'g')
      .filter((x) => x[1] >= 50)
      .map(([g, k]) => {
        const q = p.filter((i) => view.rows.g[i] === g);
        return { g, k, now: in14(n.filter((i) => view.rows.g[i] === g)), was: q.length >= 50 ? in14(q) : null };
      })
      .sort((x, y) => x.now - y.now)
      .slice(0, 4),
    ads = by(n, 'a')
      .filter(([i]) => /^\d/.test(view.rows.addr[i][0]))
      .slice(0, 5);
  const li = (x) => tr([pb0(x.q), num(x.n), num(x.p), chg(x.c)]),
    H = ['Problem', 'Now', 'Year before', 'Change'];
  return `<h2>${esc(nm())}: a short briefing</h2><p class="small">${span(I0, LAST)}, against the same months a year before. Not an official City report.</p><p><span class="big">${fmt(n.length)}</span> requests to 311, ${change(n.length, p.length).t} from ${fmt(p.length)}</p><p class="small">${CAVEAT}</p><button class="go noprint" id="prt">Print this page</button>
   <h3>What rose the most</h3>${T(H, rise.map(li), null, 'What rose')}<h3>What fell the most</h3>${T(H, fall.map(li), null, 'What fell')}<h3>Agencies that close the smallest share in 14 days</h3>${T(
     ['Agency', 'Requests', 'Closed in 14 days', 'Year before'],
     slow.map((s) => tr([esc(view.rows.agencies[s.g][1]), num(s.k), pct(s.now), pct(s.was)])),
     ['Closed in 14 days', 'ascending'],
   )}
   <h3>Busiest addresses</h3>${T(
     ['Address', 'Requests'],
     ads.map(([i, k]) =>
       tr([
         [
           `<button class="lk" data-a="${i}" data-fix>${esc(view.rows.addr[i][0])}</button> <br><span class="small">Most about ${esc(
             view.rows.problems[
               by(
                 n.filter((x) => view.rows.a[x] === i),
                 'p',
               )[0][0]
             ],
           )}</span>`,
           view.rows.addr[i][0],
         ],
         num(k),
       ]),
     ),
     ['Requests', 'descending'],
   )}<p class="small">One person can report many times.</p>
   ${br.length ? `<p class="flag"><b>Not compared:</b> ${br.map((x) => `${esc(x.q)} (${x.c.t})`).join('; ')}. A rise or drop here would be false.</p>` : ''}<p class="show"><b>How this is made:</b> fixed rules, not written by AI. Biggest change in count, last year had at least 50, agencies with at least 50 requests.</p>${SRC}`;
}
