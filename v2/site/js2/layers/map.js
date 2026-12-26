// The page's one map. It opens where the link says, or on the place that is picked.
import { allCity } from '../data/first.js';
import { GEO } from '../state/list.js';
import { I, K, q0, r0, up0 } from '../state/opened.js';
import { linkView } from '../state/url.js';
import { bbox, makeMap, ml, pad } from './tools.js';

export let map, // set by openMap, before any layer is added
  initView; // where the link says to look
export let mapIsIn; // explore.js calls it once the layers are on the map
export const mapThere = new Promise((r) => (mapIsIn = r));
export async function openMap() {
  const initGeo =
    K === 'draw' && r0
      ? { coordinates: [r0] }
      : K !== 'city' && K !== 'draw' && I !== null && GEO[K]
        ? (GEO[K].features.find((f) => f.properties.id === I)?.geometry ?? allCity)
        : allCity;

  initView = linkView(q0, up0);
  map = await makeMap(
    'Map of 311 requests. Press Enter for the address, or the area, nearest the middle. The boundary list and the other tabs hold the same numbers as text.',
    { bounds: bbox(initGeo), padding: pad(), ...(K === 'draw' && r0 ? { maxZoom: 17 } : {}), ...initView },
  );
  if (initView.center) {
    const cam = map.cameraForBounds(bbox(initGeo), {
      padding: pad(),
      pitch: initView.pitch,
      bearing: initView.bearing,
      ...(K === 'draw' && r0 ? { maxZoom: 17 } : {}),
    });
    if (cam) map.home = { center: ml.LngLat.convert(cam.center), zoom: cam.zoom };
  } else map.home = { center: map.getCenter(), zoom: map.getZoom() };
}
