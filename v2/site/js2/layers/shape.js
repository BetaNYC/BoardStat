// The shape someone draws: its area and line, and its points, which go on top of the columns.
import { map } from './map.js';
import { fc } from './tools.js';

export function add() {
  map.addSource('shape', { type: 'geojson', data: fc([]) }); // the drawn shape
  map.addLayer({
    id: 'shape',
    type: 'fill',
    source: 'shape',
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': '#2359a8', 'fill-opacity': 0.08 },
  });
  map.addLayer({ id: 'shape-line', type: 'line', source: 'shape', paint: { 'line-color': '#2359a8', 'line-width': 4 } });
}
export function addPoints() {
  map.addLayer({
    id: 'pts',
    type: 'circle',
    source: 'shape',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': ['case', ['get', 'first'], 9, 6],
      'circle-color': ['case', ['get', 'first'], '#fff', '#2359a8'],
      'circle-stroke-color': '#2359a8',
      'circle-stroke-width': 3,
    },
  });
}
