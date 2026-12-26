// The circles: one for each address, colored by its main agency. Flat view only.
import { agencyCounts } from '../ui/filters.js';
import { circlesData, GCOL, groupColorExpr, groupOf } from '../piles.js';
import { map } from './map.js';
import { fc, FONT } from './tools.js';
import { ix } from '../state/count.js';
import { someAgencies } from '../state/pick.js';
import { view } from '../state/state.js';

const DOT = 1.3; // circles keep one screen size at every zoom, a third bigger than live BoardStat's
export function add() {
  map.addSource('q', { type: 'geojson', data: fc([]) });
  // Far out, the biggest circles go on top. Close in, the small ones do, so they can still be tapped.
  map.addLayer({
    id: 'q',
    type: 'circle',
    source: 'q',
    layout: { 'circle-sort-key': ['step', ['zoom'], ['get', 'n'], 14.5, ['*', -1, ['get', 'n']]] },
    paint: {
      'circle-radius': ['*', DOT, ['get', 'r']],
      'circle-color': groupColorExpr('dom', GCOL),
      'circle-opacity': 0.82,
      'circle-stroke-color': '#fff',
      'circle-stroke-width': 0.6,
    },
  });
  map.addLayer({
    id: 'q-n',
    type: 'symbol',
    source: 'q',
    minzoom: 13,
    filter: ['>=', ['get', 'n'], 100],
    layout: { 'text-field': ['to-string', ['get', 'n']], 'text-font': FONT, 'text-size': 11 },
    paint: { 'text-color': '#1f2937', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
  });
}
/** Put the picked requests of d on the map: one pile for each address, and how many each agency has. */
export function draw(look, d) {
  const l = ix(view.m0, view.m1, 0, d),
    G = d.agencies.map((x) => groupOf(x[0])),
    at = new Map();
  if (d === view.rows) agencyCounts(someAgencies() ? ix(view.m0, view.m1, 'agency') : l, view.rows);
  for (const i of l) {
    let p = at.get(d.a[i]);
    if (!p) {
      const s = d.addr[d.a[i]];
      at.set(d.a[i], (p = { at: s, x: s[1], y: s[2], n: 0, c: Array(GCOL.length).fill(0), l: [] }));
    }
    const n = d.n ? d.n[i] : 1;
    p.n += n;
    p.c[G[d.g[i]]] += n;
    p.l.push(i);
  }
  view.piles = [...at.values()];
  const c = circlesData(view.piles);
  if (view.kind === 'boro') {
    // Thousands of addresses in one view: small circles, sized against the biggest one, so the busiest stand out.
    const most = view.piles.reduce((m, p) => Math.max(m, p.n), 1);
    for (const f of c.features) f.properties.r = 1.2 + 20 * Math.sqrt(f.properties.n / most);
  }
  map.getSource('q').setData(c);
  view.onMap = { look, addr: d.addr, n: l.length };
}
