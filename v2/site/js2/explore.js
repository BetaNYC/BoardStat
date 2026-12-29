// The map page (#206): every kind of area on one map, big 3D columns, and four tabs of tables that follow the same
// choices. This file only opens the page, in order. Where the rest is:
//   state/   what is picked, loaded and shown, the counting, and the link
//   data/    reading the shared 311 files
//   layers/  one file for each layer of the map
//   ui/      the panel, the cards, search, drawing
//   tabs/    Changes, Response, Requests, Report
//   load.js reads what the choices need; render.js puts it on the page.
import { startLoading, totalsIn } from './data/first.js';
import * as areas from './layers/areas.js';
import * as circles from './layers/circles.js';
import * as columns3d from './layers/columns.js';
import { initView, map, mapIsIn, openMap } from './layers/map.js';
import { ring } from './layers/pick.js';
import * as shapes from './layers/shape.js';
import { busiest, refresh } from './load.js';
import { bar, fromLink } from './state/link.js';
import { I, K, q0, r0, t0, up0 } from './state/opened.js';
import { canDot, dots } from './state/pick.js';
import { view } from './state/state.js';
import './tabs/clicks.js';
import { setArea, toArea } from './ui/area.js';
import * as drawing from './ui/draw.js';
import { reopen } from './ui/find.js';
import { openPage, ui } from './ui/page.js';
import { followHistory } from './ui/steps.js';
import * as taps from './ui/taps.js';
import { noData } from './ui/dom.js';
import { firstTotal, plainCounts } from './ui/total.js';

fromLink(q0);
await startLoading(); // back when the lines are in; the rest keeps coming
openPage();
if (I !== null || K !== 'city') ui.greetOff();
const first = setArea(K, I, false, true), // it waits for the map, and so does anything someone picks before that
  turn = view.turn;
totalsIn.then(() => turn === view.turn && K !== 'draw' && plainCounts() && firstTotal(K, I)); // else someone picked something, or refresh() is already there

await openMap().catch(noData);
// In this order, bottom to top.
for (const layer of [areas, shapes, circles, columns3d]) layer.add();
shapes.addPoints();
ring(map, null);
taps.listen();
drawing.listen();
map.on('moveend', bar);

// ---- open the page where its address says
columns3d.columns();
if (!ui.taps()) ui.setTab('map', false);
mapIsIn();
await first;
if (K === 'draw' && r0 && view.kind === K && !view.pen) {
  const [t, n, on] = [ui.tab(), ui.taps(), document.activeElement];
  if (t !== 'map') ui.setTab('map', false); // the pen needs the map; a tab someone picked while this opened comes back after it
  drawing.startPen();
  view.pen = r0;
  await drawing.endPen();
  if (t !== 'map' && view.drawn && n === ui.taps()) {
    ui.setTab(t, false);
    on.focus();
  }
}
if (view.drawn || (view.kind === K && view.id === I)) {
  // unless someone has already picked another place
  if (!initView.center) toArea({ duration: 0 });
  columns3d.TW.whole = !(up0 && q0.get('disks') === '1');
  if (up0) view.fitted = view.kind + view.id; // the link says where to look
  columns3d.columns();
  if (q0.get('card')) {
    if (canDot() && !dots()) await busiest(); // a borough's addresses come after its totals
    if (!ui.taps() && view.kind === K && view.id === I) reopen(q0.get('card'));
  }
}
if (!ui.taps() && t0 !== 'map') {
  // unless someone has already picked another tab
  if (t0 === 'requests') view.only = q0.get('only');
  ui.setTab(t0, false);
  await refresh();
}
view.ready = true;
await followHistory();
document.body.dataset.ready = '1'; // the browser tests wait for this
