// Drawing a shape. Click or tap, or move the map with the arrow keys and add points at the +.
import { $, isSheet } from './dom.js';
import { cdsAt, setArea, useShape } from './area.js';
import { map } from '../layers/map.js';
import { hush } from '../state/link.js';
import { fc, pt } from '../layers/tools.js';
import { inside, MAX_POINTS } from '../shapes.js';
import { ui } from './page.js';
import { view } from '../state/state.js';

export function startPen() {
  hush();
  stopPen();
  ui.closeCard();
  if (ui.tab() !== 'map') ui.setTab('map');
  if (view.drawn) setArea('draw');
  view.pen = [];
  ui.greetOff();
  if (isSheet() || $('#stage').clientWidth < 640) ui.open(false, false);
  map.doubleClickZoom.disable();
  document.body.classList.add('drawing');
  $('#pen').hidden = $('#aim').hidden = false;
  drawPen();
  $('#pen').focus({ preventScroll: true });
}
export function stopPen() {
  if (!view.pen) return;
  view.pen = null;
  document.body.classList.remove('drawing');
  $('#pen').hidden = $('#aim').hidden = true;
  map.getSource('shape').setData(fc([]));
  setTimeout(() => map.doubleClickZoom.enable(), 400);
}
function drawPen(t) {
  const n = view.pen.length;
  $('#pensay').textContent =
    t ??
    (n === 0
      ? 'Click the map to add points around a place.'
      : n < 3
        ? `${n} point${n === 1 ? '' : 's'}. Add ${3 - n} more.`
        : `${n} points. Click the first point or Finish.`);
  $('#pundo').disabled = !n;
  $('#pdone').disabled = n < 3;
  map
    .getSource('shape')
    .setData(
      fc([
        ...(n > 1
          ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: n > 2 ? [...view.pen, view.pen[0]] : view.pen } }]
          : []),
        ...view.pen.map((p, i) => pt(p, { first: i === 0 })),
      ]),
    );
}
export function addPoint(p, e) {
  if (e && view.pen.length) {
    const near = (q) => {
      const z = map.project(q);
      return Math.hypot(z.x - e.point.x, z.y - e.point.y) < (matchMedia('(pointer:coarse)').matches ? 20 : 11);
    };
    if (view.pen.length > 2 && near(view.pen[0])) return endPen();
    if (near(view.pen.at(-1))) return;
  } // the second click of a double click adds nothing
  if (view.pen.length >= MAX_POINTS) return drawPen(`${MAX_POINTS} points is the most. Finish, or undo one.`);
  view.pen.push(p);
  drawPen();
}
/** A shape as the page keeps it, from its points. Null: it is outside every district, or in too many. */
export const shapeOf = (ring, cds = cdsAt(ring)) => (cds.length && cds.length <= 4 ? { ring, cds, has: (p) => inside(p, ring), name: 'Your shape' } : null);
export function endPen() {
  if (!view.pen || view.pen.length < 3) return;
  const r = view.pen,
    cds = cdsAt(r);
  if (!cds.length) return drawPen('That shape is outside every community district. Undo, or cancel and try again.');
  if (cds.length > 4) return drawPen(`That shape touches ${cds.length} community districts. Draw one that touches 4 or fewer.`);
  stopPen();
  return useShape(shapeOf(r, cds)).then(() =>
    $('#fold').focus({ preventScroll: true }),
  );
}
$('#pmid').onclick = () => {
  const c = map.getCenter();
  addPoint([c.lng, c.lat]);
};
$('#pundo').onclick = () => {
  view.pen.pop();
  drawPen();
};
$('#pdone').onclick = endPen;
const quitPen = () => {
  stopPen();
  setArea('city');
  $('#panel').hidden ? $('#open').focus() : $('[data-kind=draw]').focus();
};
$('#pstop').onclick = quitPen;
addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && view.pen) {
      e.preventDefault();
      quitPen();
    }
  },
  true,
);
export function listen() {
  map.on('dblclick', (e) => {
    if (view.pen) {
      e.preventDefault();
      endPen();
    }
  });
}
