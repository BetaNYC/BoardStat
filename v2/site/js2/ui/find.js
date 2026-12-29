// Finding a place: a typed address, "Near me", the card a link names, and one address's own requests.
import { GEO } from '../state/list.js';
import { PG } from '../tabs/page.js';
import { areaAt, distanceM, FT_TO_M } from '../shapes.js';
import { areaCard, openPile, pileCard, pileName, showAt } from './cards.js';
import { bar, filterWords, lookedUp } from '../state/link.js';
import { by } from '../state/count.js';
import { canCount, crosses, NEAR_FT } from '../core/near.js';
import { NEAR_WORDS, NOT_KEPT, OUTSIDE, TOO_ROUGH, youAre } from './near.js';
import { cdsAt, setArea } from './area.js';
import { covers, need, refresh } from '../load.js';
import { esc, fmt } from './dom.js';
import { exact, full, nm, shape, when } from '../state/pick.js';
import { goHere, hereAt } from '../layers/you.js';
import { map } from '../layers/map.js';
import { inView, ml, typed } from '../layers/tools.js';
import { nearNY, url } from '../state/url.js';
import { ring } from '../layers/pick.js';
import { TW } from '../layers/columns.js';
import { arrived, step } from './steps.js';
import { ui } from './page.js';
import { view } from '../state/state.js';

/** The Requests tab, for one address. From a borough's map it goes to that address's community district first: a link never reads a whole borough. */
export async function onlyHere(key) {
  const taps = ui.taps(),
    byHand = lookedUp(key),
    big = !view.rows || view.kind === 'boro',
    p = view.piles.find((x) => x.at[3] === key);
  let more = byHand ? 'You looked this place up, so it is not in the link.' : '';
  if (big && !p) return;
  // Before the area changes, so Back finds the map as it was.
  if (!big) step();
  else {
    // Forward finds the list, even if Back came before it was in.
    const first = areaAt(p.x, p.y, GEO.cd),
      n = step({ kind: 'cd', id: first, drawn: null, tab: 'requests', card: null, only: key, onlyMore: more, whole: TW.whole });
    url({ geo: 'cd', id: first, tab: 'requests', v: null, card: null, only: byHand ? null : key });
    const words = await toDistrict(p, key, first);
    arrived(n);
    if (words === null) return;
    more = [words, more].filter(Boolean).join(' ');
  }
  if (taps !== ui.taps()) return; // someone has picked another tab since
  view.only = key;
  view.onlyMore = more;
  ui.setTab('requests', false);
  PG.focus({ preventScroll: true });
}
/** Go to the community district that has this address. Gives back what to add about it, or null if someone has picked something else since. */
async function toDistrict(p, key, first) {
  // The dot's place is rounded, so next to a line it can be on the wrong side: try each district it touches until the count is the same.
  const e = 0.00006,
    cds = cdsAt([[p.x - e, p.y - e], [p.x + e, p.y - e], [p.x + e, p.y + e], [p.x - e, p.y + e]]).map(String),
    count = () => view.piles.find((x) => x.at[3] === key)?.n ?? 0;
  let best = null,
    most = 0;
  for (const cd of cds.sort((x, y) => (y === first) - (x === first))) {
    if (!(await showArea('cd', cd)) || !view.rows) return null;
    if (count() > most) [best, most] = [cd, count()];
    if (most === p.n) break;
  }
  if (!best) return null;
  if (best !== view.id && (!(await showArea('cd', best)) || !view.rows)) return null;
  return most < p.n && !exact() ? `Another ${fmt(p.n - most)} at this address ${p.n - most === 1 ? 'is' : 'are'} across the district line.` : '';
}
/** Show this area, and wait for its requests. False: someone has picked something else since. */
async function showArea(k, want) {
  const n = ++view.search;
  if (!map || k !== view.kind || want !== view.id) await setArea(k, want, false);
  else if (full() && !(view.rows && covers(view.rows, need(), view.m0))) await refresh();
  return n === view.search && k === view.kind && want === view.id;
}
export async function found(o) {
  if (o.id) return setArea('cd', o.id);
  const i = areaAt(o.lon, o.lat, GEO.cd);
  if (ui.tab() !== 'map') ui.setTab('map');
  const here = view.kind !== 'cd' && !shape() && view.kind !== 'city' ? areaAt(o.lon, o.lat, GEO[view.kind]) : null,
    k = here ? view.kind : 'cd',
    want = here ?? i; // stay with the kind of area that is on
  if (want && !(await showArea(k, want))) return;
  address(o, !want);
}
/** An address someone looked up: a pin, and what is there. */
function address(o, outside, z) {
  typed.add(o.lon, o.lat);
  const there = view.piles.filter((p) => distanceM(o.lon, o.lat, p.x, p.y) < 35).map((p) => p.at[0]);
  view.typed.push({ at: [o.lon, o.lat], names: [o.label.split(',')[0], ...there].map((x) => x.toUpperCase()) });
  view.pin?.remove();
  view.pin = new ml.Marker({ color: '#c2410c' }).setLngLat([o.lon, o.lat]).addTo(map);
  const show = (html, far) =>
    showAt(
      [o.lon, o.lat],
      `${html}<button class="go" data-copy>Copy a link to this address</button><p class="small" role="status">What you looked up stays out of the link until you press this.</p>`,
      z ?? far,
      `at:${o.lon},${o.lat}:${o.label}`,
    );
  if (outside) return show(`<h2>${esc(o.label)}</h2><p>This spot is outside every community district.</p>`, 14);
  if (!view.rows) return show(`<p><b>${esc(o.label)}</b> is in:</p>${areaCard()}`, 14);
  let best = -1,
    m = 25;
  view.piles.forEach((p, j) => {
    const d = distanceM(o.lon, o.lat, p.x, p.y);
    if (d <= m && /^\d/.test(p.at[0])) {
      m = d;
      best = j;
    }
  });
  show(
    `<p><b>${esc(o.label)}</b> is in <b>${esc(nm())}</b>.</p>` +
      (best >= 0
        ? `<p class="small">Closest address with requests:</p>${pileCard(best)}`
        : `<p>No requests at this address, ${when()}${view.probs.length ? `, for ${esc(view.probs.join(', '))}` : ''}.</p>`),
    16.5,
  );
}
/** Near me. It stays with the kind of small area that is on, or goes to the community district. Nothing here goes in the link: the card has no name, and spot() leaves the place out. */
export async function near(o) {
  const cd = areaAt(o.lon, o.lat, GEO.cd);
  if (!cd) return OUTSIDE;
  const mine = ['city', 'boro', 'cd', 'draw'].includes(view.kind) ? null : areaAt(o.lon, o.lat, GEO[view.kind]),
    k = mine ? view.kind : 'cd',
    want = mine ?? cd;
  if (ui.tab() !== 'map') ui.setTab('map');
  if (!(await showArea(k, want))) return;
  if (full() && !view.rows) return 'This area’s requests did not load. Try again.';
  const f = GEO[view.kind].features.find((x) => x.properties.id === view.id),
    l = view.piles
      .map((p, i) => ({ p, i, m: distanceM(o.lon, o.lat, p.x, p.y) }))
      .filter((x) => x.m <= NEAR_FT * FT_TO_M)
      .sort((x, y) => y.p.n - x.p.n),
    all = l.flatMap((x) => x.p.l);
  const body = !view.rows
    ? areaCard().replace(/^<h2>.*?<\/h2>/, '')
    : !canCount(o)
      ? TOO_ROUGH
      : `<p>${NEAR_WORDS}, ${when()}:</p><p><b>${fmt(all.length)}</b> 311 request${all.length === 1 ? '' : 's'}${filterWords().length ? ` (${esc(filterWords().join('; '))})` : ''}</p>${
          all.length
            ? `<table><tbody>${by(all, 'p')
                .slice(0, 5)
                .map(([q, n]) => `<tr><td>${esc(view.rows.problems[q])}</td><td class="n">${fmt(n)}</td></tr>`)
                .join('')}</tbody></table><h3>Addresses with the most</h3><ul class="near">${l
                .slice(0, 3)
                .map(
                  (x) =>
                    `<li><button class="lk" data-pile="${x.i}">${esc(x.p.at[0])}</button><span class="small">${fmt(x.p.n)} request${x.p.n === 1 ? '' : 's'}</span></li>`,
                )
                .join('')}</ul><p class="small">One person can report many times.</p>`
            : ''
        }${crosses(o, NEAR_FT, f) ? `<p class="small">You are near the edge of ${esc(nm())}. Only requests inside it are counted.</p>` : ''}`;
  view.pin?.remove();
  view.card = null;
  ring(map, null);
  ui.showCard(youAre(o, nm(), f) + body + NOT_KEPT);
  view.pin = hereAt(map, o);
  goHere(map, o);
  bar();
}
/** Open the card a link names. If its requests are gone or filtered out, or it is not in this area, nothing opens. */
export function reopen(name) {
  if (!name.startsWith('at:')) {
    const i = view.piles.findIndex((_, j) => pileName(j) === name);
    if (i >= 0) openPile(i, inView(map, [view.piles[i].x, view.piles[i].y]));
    return;
  }
  const [, at, ...t] = name.split(':'),
    [lon, lat] = at.split(',').map(Number);
  if (!nearNY(lon, lat) || shape()) return;
  const i = areaAt(lon, lat, GEO[view.kind === 'city' ? 'cd' : view.kind]),
    outside = !i && !areaAt(lon, lat, GEO.cd);
  if (outside || (i && i === view.id)) address({ lon, lat, label: t.join(':') || 'This spot' }, outside, inView(map, [lon, lat]));
}
