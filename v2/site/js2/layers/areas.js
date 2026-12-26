// The areas: their lines, the shades by count, and the line around the one that is picked.
import { GEO } from '../state/list.js';
import { map } from './map.js';

// Shading compares areas from far away. It is full at zoom 11 and gone at 12.5, where streets start to matter.
export const FAR = 11,
  NEAR = 12.5,
  fade = (v, end = 0) => ['interpolate', ['linear'], ['zoom'], FAR, v, NEAR, end];
export function add() {
  map.addSource('cd', { type: 'geojson', data: GEO.cd });
  map.addLayer({ id: 'cd', type: 'fill', source: 'cd', paint: { 'fill-color': '#ccc', 'fill-opacity': 0 } }, map.labels);
  map.addLayer({ id: 'cd-line', type: 'line', source: 'cd', paint: { 'line-color': '#000', 'line-width': 1.2 } }); // black: white got lost in the white roads
  map.addLayer({
    id: 'cd-on',
    type: 'line',
    source: 'cd',
    filter: ['==', ['get', 'id'], ''],
    paint: { 'line-color': '#c2410c', 'line-width': 4 },
  });
}
