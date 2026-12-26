// Taps and the Enter key on the map.
import { $ } from './dom.js';
import { GEO } from '../state/list.js';
import { M, shape } from '../state/pick.js';
import { TW } from '../layers/columns.js';
import { addPoint } from './draw.js';
import { areaAt } from '../shapes.js';
import { map } from '../layers/map.js';
import { nearest } from '../layers/tools.js';
import { openPile } from './cards.js';
import { setArea } from './area.js';
import { view } from '../state/state.js';

const pileAt = (e) =>
  view.tall === '3d'
    ? TW.hit(e.point.x, e.point.y, matchMedia('(pointer:coarse)').matches ? 14 : 3)
    : (nearest(map, e, ['q'])?.properties.p ?? -1);
export function listen() {
  map.on('click', (e) => {
    const at = [e.lngLat.lng, e.lngLat.lat];
    if (view.pen) return addPoint(at, e);
    const i0 = M() ? pileAt(e) : -1;
    if (i0 >= 0) return openPile(i0);
    if (view.kind === 'draw') return;
    const k = view.kind === 'city' ? 'cd' : view.kind,
      i = areaAt(...at, GEO[k]);
    if (i && (i !== view.id || !M())) setArea(k, i);
  });
  // By keyboard, Enter does what a tap in the middle of the map does, at the nearest address.
  map.getCanvas().addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const c = map.getCenter();
    if (view.pen) return addPoint([c.lng, c.lat]);
    if (M()) {
      const m = map.project(c),
        away = (p) => { const q = map.project([p.x, p.y]); return (q.x - m.x) ** 2 + (q.y - m.y) ** 2; };
      const i = view.piles.reduce((best, p, j) => (best < 0 || away(p) < away(view.piles[best]) ? j : best), -1);
      if (i >= 0) openPile(i);
      if (i >= 0) $('#card').focus({ preventScroll: true });
    } else if (!shape()) {
      const k = view.kind === 'city' ? 'cd' : view.kind,
        i = areaAt(c.lng, c.lat, GEO[k]);
      if (i) setArea(k, i);
    }
  });
  map.on('mousemove', (e) => {
    map.getCanvas().style.cursor = view.pen
      ? 'crosshair'
      : (M() && pileAt(e) >= 0) || (!M() && !shape() && map.queryRenderedFeatures(e.point, { layers: ['cd'] }).length)
        ? 'pointer'
        : '';
  });
}
