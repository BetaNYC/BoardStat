// The ring around the picked thing.
import { $, calm, edge, isSheet } from '../ui/dom.js';
import { fc, pt } from './tools.js';

/** A ring around the picked thing, kept clear of the card. */
export function ring(map, c, zoom) {
  const s = map.getSource('pick'),
    d = fc(c ? [pt(c, {})] : []);
  if (s) s.setData(d);
  else {
    map.addSource('pick', { type: 'geojson', data: d });
    map.addLayer({
      id: 'pick',
      type: 'circle',
      source: 'pick',
      paint: { 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#c2410c', 'circle-stroke-width': 4 },
    });
  }
  if (!c) return;
  map.resize();
  if (!zoom) {
    // a tap: leave the map still unless the card covers the picked thing
    const q = map.project(c),
      m = $('#map').getBoundingClientRect(),
      k = $('#card').getBoundingClientRect(),
      x = q.x + m.x,
      y = q.y + m.y;
    if (x < k.left - 16 || x > k.right + 16 || y < k.top - 16 || y > k.bottom + 16) return;
  }
  glide(map, c, Math.max(map.getZoom(), zoom ?? 0));
}
export const glide = (map, center, zoom, offset = isSheet() ? [-20 - edge() / 2, -70] : [0, -60]) =>
  map.easeTo({ center, zoom, offset, duration: calm ? 0 : 600 });
