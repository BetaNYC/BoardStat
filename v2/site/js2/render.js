// Puts everything that is loaded on the page: the strip, the chart, the map and the open tab.
import {
  canCompare, canDot, dots, exact, finer, firstDay, full, lastDay, M, nm, off, shape, someAgencies, when, wide, X,
} from './state/pick.js';
import { $, day, esc, fmt, mon } from './ui/dom.js';
import { CAVEAT, LAST, ms, PART, RAMP, SET, THROUGH, yr } from './state/list.js';
import { GCOL, GROUP_AGENCIES } from './piles.js';
import { agencyWord, bar, filterWords } from './state/link.js';
import { announce, plainCounts, totalHtml, unused } from './ui/total.js';
import { busiest, compared, need } from './load.js';
import { change, cut, ix, none, sumOf, yearNote } from './state/count.js';
import { choices, setDates } from './ui/filters.js';
import { columns, TW } from './layers/columns.js';
import { draw } from './layers/circles.js';
import { drawBars } from './ui/bars.js';
import { map } from './layers/map.js';
import { fc } from './layers/tools.js';
import { nameBox, nameNotes } from './state/names.js';
import { page } from './tabs/page.js';
import { setArea } from './ui/area.js';
import { ui } from './ui/page.js';
import { view } from './state/state.js';

/** Printing the Map tab: a still picture of the map, with the total and the key under it. */
const paper = () => {
  if (ui.tab() !== 'map' || !map) return;
  map.redraw(); // now, in this turn: a WebGL picture is gone right after it is shown
  const from = map.getCanvas(),
    to = $('#paper canvas');
  to.width = from.width;
  to.height = from.height;
  to.getContext('2d').drawImage(from, 0, 0);
  $('#paper p').textContent = `BoardStat, ${nm()}, ${when()}. Source: NYC 311 (NYC Open Data, ${SET}), through ${day(THROUGH)}. BetaNYC modified this data. ${location.host}${location.pathname}`;
};
addEventListener('beforeprint', paper);
$('#prmap').onclick = () => print();

export function render() {
  view.shown = view.turn;
  choices();
  bar();
  const asked = JSON.stringify([view.kind, view.id, shape(), view.probs, view.m0, view.m1, view.dayFrom, view.dayTo, view.descs, view.descEx, view.status, agencyWord()]);
  if (asked !== view.listFor) view.more = 60; // the year before arriving late is the same list: keep it as long as someone made it
  view.listFor = asked;
  ui.value('kinds', filterWords().join(', ') || 'All');
  ui.value('dates', when()); // exact days are known once the requests are here
  $('#days').hidden = !exact();
  $('#days').textContent = !exact() ? '' : view.rows ? `These are exact days: ${when()}. Pick a month to go back to whole months.` : `You asked for exact days, but totals here are for whole months. Pick a smaller area to count from ${day(firstDay())} to ${day(lastDay())}.`;
  if (view.rows && !(view.rows.x <= view.m0 && view.rows.y >= view.m1)) return page(ui.tab()); // a report on other months than the map's. The map is made again when it is back.
  const ys = need().ys;
  let n,
    prev = null,
    vals,
    lo = ms.findIndex((m) => +m.slice(0, 4) >= Math.min(ys[0], yr(view.m0))),
    hi = ms.findLastIndex((m) => +m.slice(0, 4) <= Math.max(ys.at(-1), yr(view.m1))); // the chart shows the years that are loaded
  if (view.rows) {
    const look = JSON.stringify([view.rows.x, view.rows.y, view.rows.m.length - view.rows.m.findIndex((m) => m < view.rows.x), view.m0, view.m1, view.dayFrom, view.dayTo, view.probs, view.descs, view.descEx, view.status, agencyWord()]);
    if (view.onMap?.look !== look || view.onMap.addr !== view.rows.addr) draw(look, view.rows);
    n = view.onMap.n;
    if (compared()) prev = ix(view.m0 - 12, view.m1 - 12).length;
    else if (canCompare() && plainCounts() && view.counts.shade[view.id]) prev = cut(view.counts.shade[view.id], view.m0 - 12, view.m1 - 12); // the counts know it already
    // Every month in the chart: from the counts, unless a filter is on that they do not have
    if (shape() || someAgencies() || view.descs.length || view.status) {
      vals = ms.map(() => 0);
      for (const i of ix(0, ms.length - 1)) vals[view.rows.m[i]]++;
      lo = view.rows.lo;
      hi = view.rows.y;
    } else vals = [...(view.counts.shade[view.id] ?? ms.map(() => 0))];
  } else {
    const v = view.id === null ? sumOf(view.counts.city) : (view.counts.shade[view.id] ?? ms.map(() => 0));
    n = cut(v);
    if (canCompare()) prev = cut(v, view.m0 - 12, view.m1 - 12);
    vals = [...v];
    if (dots()) {
      const look = JSON.stringify([view.id, view.busiest.ys, view.m0, view.m1, view.probs, view.descs, view.descEx, view.status, agencyWord()]);
      if (view.onMap?.look !== look || view.onMap.addr !== view.busiest.addr) draw(look, view.busiest);
    } else {
      view.piles = [];
      view.onMap = null;
      map.getSource('q').setData(fc([]));
      if (canDot()) busiest();
    }
  }
  const c = prev !== null && change(n, prev, view.probs),
    wait = shape() && !view.drawn;
  $('#total').innerHTML =
    X() && none()
      ? `<b>No agency picked</b> <span class="small">${esc(nm())}. Pick one or more under City agency.</span>`
      : totalHtml(n, c, view.kind, view.id, canCompare() && !compared() && prev === null);
  $('#now').textContent = X() && none() ? 'No agency picked' : `${fmt(n)} requests`;
  if (ui.tab() === 'map')
    announce(
      X() && none()
        ? 'No agency picked.'
        : `${wait ? 'Draw a shape.' : nm()}: ${fmt(n)} requests${c && !c.broken ? `, ${c.t.replace(/[▲▼] /, '')} from a year before` : ''}. ${when()}.${c?.broken ? ` Not compared: ${c.t}.` : ''}${view.m1 > LAST ? ` ${mon(ms.at(-1))} is not finished.` : ''}${unused() ? ` ${unused()}` : ''}${filterWords().length ? ` ${filterWords().join('; ')}.` : ''}`,
      canCompare() && !compared() && prev === null ? 5000 : 300, // the change is on its way
    );
  drawBars({
    months: ms.slice(lo, hi + 1),
    vals: vals.slice(lo, hi + 1),
    a: view.m0 - lo,
    b: view.m1 - lo,
    part: PART && hi === ms.length - 1,
    unit: 'requests',
    onPick: (x, y) => setDates(x + lo, y + lo),
    marks: [...new Set(nameNotes(lo, hi).map((c) => ms.indexOf(c.month) - lo))].filter((i) => i >= 0),
  });
  $('#names').innerHTML = nameBox(nameNotes(lo, hi));
  $('#yrnote').innerHTML = yearNote();
  // map colors
  const plain = !!view.rows || wait || shape(),
    t = Object.entries(view.counts.shade).map(([i, v]) => [i, cut(v)]),
    v = t
      .map((x) => x[1])
      .filter((x) => x > 0)
      .sort((x, y) => x - y),
    br = [0.2, 0.4, 0.6, 0.8].map((q) => v[Math.floor(q * v.length)] || 0),
    pick = (f, z) => (t.length ? ['match', ['get', 'id'], ...t.flatMap(([i, x]) => [i, f(x)]), z] : z),
    col = pick((x) => RAMP[br.filter((q) => x > q).length], '#d9dce0');
  map.setPaintProperty('cd', 'fill-color', col);
  view.shaded = !plain && view.id === null;
  // From far away on a phone, full-width black lines run together, and the neighborhoods are the smallest.
  map.setPaintProperty('cd-line', 'line-width', ['interpolate', ['linear'], ['zoom'], ...(view.kind === 'nta' ? [8.5, 0.4, 11, 1.2] : [7, 0.4, 8.5, 1.2])]);
  map.setFilter('cd-on', ['==', ['get', 'id'], shape() ? '' : (view.id ?? '')]);
  map.setPaintProperty('cd-on', 'line-color', M() ? '#2359a8' : '#c2410c');
  $('#key').innerHTML = M()
    ? [...GROUP_AGENCIES, 'Other']
        .map((x, i) => (off.has(i) ? '' : `<li><span class="sw" style="--c:${GCOL[i]}"></span>${x}</li>`))
        .join('') + (off.size === GCOL.length ? '<li>No agency is picked, so the map is empty.</li>' : '<li id="what"></li>')
    : view.kind === 'draw'
      ? '<li>Draw around a place to count its requests.</li>'
      : view.id !== null
        ? `<li><span class="sw r q" style="--c:#c2410c"></span>${esc(nm())}</li><li id="dotsay">${canDot() ? 'Loading the busiest addresses… <span class="loading"></span>' : 'Totals only, so no dots here.'}</li>`
        : wide() && finer() && !['city', 'cd', 'boro'].includes(view.kind)
          ? '<li id="noshade">No shades with these filters: they are counted for community districts and boroughs only.</li><li id="tap"></li>'
          : `<li id="ramp">Fewer ${RAMP.map((x) => `<i style="background:${x}"></i>`).join('')} More requests</li><li id="toofar" hidden>Zoom out to compare areas by shade.</li><li id="tap"></li>`;
  $('#key').insertAdjacentHTML('beforeend', `<li class="note">${CAVEAT}</li>`);
  columns();
  if (ui.tab() !== 'map') page(ui.tab());
  window.boardstatMap = { map, setArea, columns: TW.probe, piles: view.piles, kind: view.kind, id: view.id, from: firstDay(), to: lastDay(), n, shade: (i) => cut(view.counts.shade[i]), ready: full() ? !!view.rows && (!canCompare() || compared()) : !canDot() || dots() }; // for the browser tests
}
