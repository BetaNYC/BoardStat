// Geometry for the map (#206): drawn shapes, and the shared core's shape math (core/shapes.js) in the words this site uses.
// Every point is [lng, lat]. No DOM, so v2/tests-js can test it under Node.
import { boxOf, featureAt, inRing, polygonsOf } from './core/shapes.js';
export { boxOf as box, circle, distanceM, FT_TO_M } from './core/shapes.js';

/** Is a point inside a ring? */
export const inside = ([x, y], ring) => inRing(x, y, ring);
/** The id of the first feature a point is in, or null. Holes count as outside. */
export const areaAt = (lon, lat, areas) => featureAt(lon, lat, areas)?.properties.id ?? null;

const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const cross = (a, b, c, d) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
const edges = (r) => r.map((p, i) => [r[(i || r.length) - 1], p]);
const box = boxOf;
const meet = (a, b) => a[0][0] <= b[1][0] && b[0][0] <= a[1][0] && a[0][1] <= b[1][1] && b[0][1] <= a[1][1];
/** Does a ring share any ground with an area? */
export function touches(ring, g) {
  const B = box(ring),
    E = edges(ring);
  return polygonsOf(g).some(
    ([outer]) =>
      meet(B, box(outer)) &&
      (ring.some((p) => inside(p, outer)) ||
        inside(outer[0], ring) ||
        edges(outer).some(([c, d]) => meet(B, box([c, d])) && E.some(([a, b]) => cross(a, b, c, d)))),
  );
}

// A shape as text for a link: 5 decimals, at most 50 points (#178).
export const MAX_POINTS = 50;
export const toText = (r) => r.map((p) => p.map((x) => x.toFixed(5)).join(',')).join(';');
export const fromText = (t) => {
  const r = (t ?? '').split(';').map((p) => p.split(',').map(Number));
  return r.length >= 3 &&
    r.length <= MAX_POINTS &&
    r.every((p) => p.length === 2 && p[0] > -74.3 && p[0] < -73.6 && p[1] > 40.4 && p[1] < 41)
    ? r
    : null;
};
