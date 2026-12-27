// Making the map, and what every layer needs from it. No page state in here.
import { $, calm, edge, isSheet } from '../ui/dom.js';
import { basemapStyle, isBasemapError, loadMapLibre, prepareBasemap, showBasemapError } from '../map.js';
import { privateSpots } from '../core/near.js';
import { TILT } from '../state/url.js';

// ---- the map
export let ml; // MapLibre, once makeMap() has loaded it
export const FONT = ['Noto Sans Medium'];
/** Start downloading MapLibre and checking basemap assets before data files finish. */
export function preloadMap() {
  loadMapLibre().catch(() => {});
  prepareBasemap();
}
/** The map with BoardStat's own gray street map (map.js). */
export async function makeMap(label, opts = {}) {
  const prep = prepareBasemap();
  ml = await loadMapLibre();
  const { style, failed, base } = await basemapStyle(ml, prep);
  const init = {
    container: 'map',
    style,
    attributionControl: false,
    maxPitch: 60,
    ...(Number.isFinite(opts.pitch) ? { pitch: opts.pitch } : {}),
    ...(Number.isFinite(opts.bearing) ? { bearing: opts.bearing } : {}),
  };
  if (opts.center && Number.isFinite(opts.zoom)) {
    init.center = opts.center;
    init.zoom = opts.zoom;
  } else {
    // MapLibre turns the map back to north when it fits, unless the turn is said here too
    init.bounds = opts.bounds ?? [[-74.26, 40.49], [-73.69, 40.92]];
    init.fitBoundsOptions = { padding: opts.padding ?? 10, bearing: opts.bearing ?? 0, ...(opts.maxZoom ? { maxZoom: opts.maxZoom } : {}) };
  }
  const map = new ml.Map(init);
  map.addControl(new ml.AttributionControl({ compact: true }), 'bottom-left');
  map.getCanvas().setAttribute('aria-label', label);
  if (!failed) map.on('error', (e) => isBasemapError(e, base) && showBasemapError('map'));
  await new Promise((r) => map.once('style.load', r)); // not 'load', which waits until every street is in
  if (failed) showBasemapError('map');
  map.labels = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  $('#zin').onclick = () => map.zoomIn();
  $('#zout').onclick = () => map.zoomOut();
  return map;
}
export const fc = (features) => ({ type: 'FeatureCollection', features });
export const pt = (c, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties });
export function bbox(g) {
  let b = [180, 90, -180, -90];
  (function w(c) {
    typeof c[0] === 'number'
      ? (b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])])
      : c.forEach(w);
  })(g.coordinates);
  return [
    [b[0], b[1]],
    [b[2], b[3]],
  ];
}
/** Room for whatever floats on the map right now. */
export function pad() {
  const h = $('#hello').hidden ? 0 : $('#hello').offsetHeight;
  return isSheet()
    ? { top: h + 24, left: 14, right: 60 + edge(), bottom: 60 }
    : { top: 110, left: 70, right: 30, bottom: 40 };
}
/** The strip below may have just grown, so fit() and ring() measure the map again before they move it.
 *  map.home: where the map sits until someone moves it. Null while it is still on its way there. */
export const fit = (map, g, o = {}) => {
  map.stop();
  map.resize();
  map.home = null;
  map.once('moveend', () => (map.home = { center: map.getCenter(), zoom: map.getZoom() }));
  map.fitBounds(bbox(g), { padding: pad(), duration: calm ? 0 : 700, pitch: map.getPitch(), bearing: map.getBearing(), ...o });
};
// A link never says the map is within a kilometer of a person (Near me), or of an address someone typed, or a shape they
// drew, unless they press Copy. Both last as long as the page: a place is not less private because its card is
// closed, or because the map is on its way somewhere else.
export const you = privateSpots(),
  typed = privateSpots();
/** Where the map is, for the link, in live SLAM's words: v (zoom/lat/lon), pitch, bearing. Each is null until someone moves, tilts or turns the map. up: the 3D view is on. */
export function spot(map, up, copying) {
  const c = map.getCenter();
  const near = you.hides(c.lng, c.lat) || (!copying && typed.hides(c.lng, c.lat));
  return { ...where(map, up), ...(near && { v: null }) };
}
function where(map, up) {
  const c = map.getCenter(),
    z = map.getZoom(),
    h = map.home,
    p = Math.round(map.getPitch()),
    t = Math.round(map.getBearing()),
    q = h && map.project(h.center),
    o = map.project(c),
    still = !h || (Math.abs(z - h.zoom) < 0.01 && Math.hypot(q.x - o.x, q.y - o.y) < 2);
  return {
    v: still ? null : `${z.toFixed(2)}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}`,
    pitch: up && p !== TILT[0] ? p : null,
    bearing: t !== (up ? TILT[1] : 0) ? t : null,
  };
}
/** The zoom to give ring() for a card that a link opens: 0 (leave the map still), unless the spot is off this screen. */
export const inView = (map, c) => {
  const q = map.project(c),
    e = map.getCanvas();
  return q.x > 0 && q.y > 0 && q.x < e.clientWidth && q.y < e.clientHeight ? 0 : map.getZoom();
};
/** The nearest thing within a fingertip (or a mouse point). */
export function nearest(map, e, layers) {
  const r = matchMedia('(pointer:coarse)').matches ? 18 : 7,
    { x, y } = e.point,
    on = layers.filter((l) => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
  let best = null,
    bd = Infinity;
  for (const f of map.queryRenderedFeatures(
    [
      [x - r, y - r],
      [x + r, y + r],
    ],
    { layers: on },
  )) {
    const c = f.geometry.type === 'Point' ? f.geometry.coordinates : [f.properties.lon, f.properties.lat],
      q = map.project(c),
      d = (q.x - x) ** 2 + (q.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = f;
      best.at = c;
    }
  }
  return best;
}
