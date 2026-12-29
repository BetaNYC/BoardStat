// Where someone is, after "Near me": a dot and a circle. It stays in this page's memory.
import { $, edge, isSheet } from '../ui/dom.js';
import { isRough, NEAR_FT } from '../core/near.js';
import { bbox, fc, ml, you } from './tools.js';
import { circle, FT_TO_M } from '../shapes.js';
import { glide } from './pick.js';

/** Draw where someone is: a dot, and a circle if the reading is rough. Gives back something to remove it with, like a pin.
 *  It stays in this page's memory, and `you` keeps every place found so far out of the link (see spot in tools.js). */
export function hereAt(map, o) {
  const at = [o.lon, o.lat];
  you.add(...at);
  const el = document.createElement('div'),
    s = map.getSource('you'),
    ft = o.m / FT_TO_M,
    d = fc(
      isRough(o)
        ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circle(at, ft)] } }]
        : [],
    );
  el.className = 'you';
  if (s) s.setData(d);
  else {
    map.addSource('you', { type: 'geojson', data: d });
    map.addLayer(
      { id: 'you', type: 'fill', source: 'you', paint: { 'fill-color': '#1d6ff2', 'fill-opacity': 0.12 } },
      map.labels,
    );
    map.addLayer(
      { id: 'you-line', type: 'line', source: 'you', paint: { 'line-color': '#1d6ff2', 'line-width': 2 } },
      map.labels,
    );
  }
  const dot = new ml.Marker({ element: el }).setLngLat(at).addTo(map);
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'You are here');
  return {
    at: o,
    remove: () => {
      dot.remove();
      map.getSource('you').setData(fc([]));
    },
  };
}
/** Move the map to someone, with room for the distance counted, or for the whole circle. On a phone the dot goes in the middle of what the card leaves open. */
export function goHere(map, o) {
  map.stop();
  map.resize();
  const side = isSheet() ? [-20 - edge() / 2, ($('#card').offsetTop - map.getCanvas().clientHeight) / 2] : undefined;
  glide(
    map,
    [o.lon, o.lat],
    map.cameraForBounds(bbox({ coordinates: circle([o.lon, o.lat], Math.max(NEAR_FT, o.m / FT_TO_M)) }), {
      padding: { top: 34, bottom: 34, left: 34, right: 34 + edge() },
      maxZoom: 17,
    })?.zoom ?? 14,
    side,
  );
}
