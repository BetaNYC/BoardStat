// Back and Forward. A tab, one address's own requests and the other report are each a step in the browser's history, with
// their own link. Moving the map, a filter or a card is not: those change the link of the step they are on (url.js).
import { $ } from './dom.js';
import { agencyWord, bar, fromLink } from '../state/link.js';
import { busiest } from '../load.js';
import { canDot, dots, off } from '../state/pick.js';
import { hereAt } from '../layers/you.js';
import { lines } from '../state/list.js';
import { barLink, hushFor, linkView, url } from '../state/url.js';
import { map } from '../layers/map.js';
import { placeIn, tabIn } from '../state/opened.js';
import { reopen } from './find.js';
import { reportIn, view } from '../state/state.js';
import { setArea, toArea, useShape } from './area.js';
import { shapeOf, stopPen } from './draw.js';
import { fromText } from '../shapes.js';
import { TW } from '../layers/columns.js';
import { failed } from './total.js';
import { ui } from './page.js';

let here = history.state?.n ?? 0, // the step that is on the page. Only this number goes in the browser's history
  going = 0, // the newest Back or Forward: an older one that is still loading stops
  busy = false; // a step is still loading: what it will be is in its link, and kept, and what is on the page is not it
history.replaceState({ n: here }, '');

// What a link leaves out (a typed address, a drawn shape, the place on the map near them) stays here, in this page's memory.
// After a reload it is gone, and a step opens from its link, as it would for anyone.
const kept = new Map();
const camera = () => ({ center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() });
/** What the open card says. Empty: none is open. */
const cardNow = () => ($('#card').hidden ? '' : [...$('#card').children].slice(1).map((x) => x.outerHTML).join('')); // showCard adds the first one, the ×
function keep() {
  if (!view.ready) return; // still opening: the link knows better
  const { kind, id, drawn, deep, named, card, only, onlyMore } = view;
  kept.set(here, {
    kind, id, drawn, deep, named, card, only, onlyMore,
    tab: ui.tab(),
    html: cardNow(),
    pin: view.pin, // where "Near me" found someone, or a typed address
    at: map.isMoving() ? null : camera(), // never a point on the way
    home: map.home,
    whole: TW.whole,
    focus: document.activeElement,
  });
}
/** Start a new step. Call it before anything changes. goal: what it will be, when that has to load first. Then the caller writes its link, and arrived() ends it. */
export function step(goal) {
  keep();
  if (busy) {
    going++;
    busy = false;
    view.ready = true;
  }
  history.pushState({ n: ++here }, '', barLink());
  if (!goal) return void kept.delete(here);
  kept.set(here, goal);
  busy = true;
  view.ready = false;
  return ++going;
}
/** That step has loaded, or someone picked something else on it. After Back or a newer step, this does nothing. */
export function arrived(n) {
  if (n !== going) return;
  busy = false;
  view.ready = true;
  bar();
}
/** From now on the page follows Back and Forward. One that came while the page was opening is done now. */
export async function followHistory() {
  addEventListener('popstate', go);
  if (history.state?.n !== here) await go();
  else bar();
}
const filters = () => JSON.stringify([view.m0, view.m1, view.dayFrom, view.dayTo, view.probs, view.descs, view.descEx, view.status, agencyWord()]);

/** Show the step the browser is on now. */
async function go() {
  keep();
  if (history.state?.n === undefined) {
    // someone changed what is after the # by hand: a new step
    kept.delete(++here);
    history.replaceState({ n: here }, '');
  } else here = history.state.n;
  const mine = ++going,
    q = url(),
    was = kept.get(here),
    [k, i] = was ? [was.kind, was.id] : placeIn(q),
    ring = !was && k === 'draw' && fromText(q.get('shape')), // the link the page was opened with can still have its shape
    drawn = was?.drawn ?? (ring ? shapeOf(ring) : null),
    same = k === view.kind && i === view.id && drawn === view.drawn,
    tab = was ? was.tab : tabIn(q),
    card = was ? was.card : q.get('card'),
    look = linkView(q, q.get('3d') === '1'),
    before = filters();
  hushFor(q);
  busy = true;
  view.ready = false; // the link stays as it is until the page shows it
  ui.left();
  view.search++;
  stopPen();
  off.clear();
  view.others = null;
  fromLink(q);
  view.named = !!was?.named;
  const asked = filters();
  const now = cardNow(),
    samePin = (was?.pin ?? null) === view.pin,
    stays = now && same && samePin && before === filters() && (card ? card === view.card : now === was?.html); // the open card is the right one
  if (!stays) ui.closeCard();
  if (!samePin) {
    view.pin?.remove();
    view.pin = null;
  }
  if (!same) void (drawn ? useShape(drawn) : setArea(k, i, false));
  if (was) view.deep = was.deep;
  Object.assign(view, reportIn(q), { only: tab === 'requests' ? q.get('only') : null, onlyMore: '' });
  if (was) Object.assign(view, { only: was.only, onlyMore: was.onlyMore });
  TW.whole = was ? was.whole : q.get('disks') !== '1';
  view.fitted = k + i; // the map goes where it was, not to the tallest column
  const loaded = ui.setTab(tab, false);
  if (was?.at) {
    map.jumpTo(was.at);
    map.home = was.home;
  } else if (look.center) map.jumpTo(look);
  const on = was?.focus,
    start = tab !== 'map' ? $('#page') : $('#card').hidden ? map.getCanvas() : $('#card');
  (on !== document.body && on?.isConnected && on.getClientRects().length ? on : start).focus({ preventScroll: true });
  const [got] = await Promise.all([lines(k === 'city' || k === 'draw' ? 'cd' : k).catch(() => null), loaded]);
  const mineToo = () => mine === going && view.kind === k && view.id === i, // else someone has picked something since
    mineStill = () => got && mineToo();
  if (mineStill() && !was?.at && !look.center && !(was && same)) toArea({ duration: 0, pitch: look.pitch, bearing: look.bearing });
  if (mineStill() && was?.pin && !view.pin) view.pin = was.pin.at ? hereAt(map, was.pin.at) : was.pin.addTo(map);
  if (mineStill() && (card || was?.html) && !stays) {
    if (card && canDot() && !dots()) await busiest();
    if (mineStill() && asked === filters() && $('#card').hidden) {
      // no filter or card was picked while this was loading
      const at = camera();
      card ? reopen(card) : ui.showCard(was.html);
      map.jumpTo(at); // the card opens again, and the map stays
      if (tab === 'map' && [document.body, map.getCanvas()].includes(document.activeElement) && !$('#card').hidden) $('#card').focus({ preventScroll: true });
    }
  }
  if (!got && mineToo()) failed(++view.turn, Error('No lines')); // a new turn, so nothing still loading draws over it
  arrived(mine);
}
