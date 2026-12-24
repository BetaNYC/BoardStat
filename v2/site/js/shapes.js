// Geometry for the explore map (#206): points in areas, distances, circles, and drawn shapes.
// Every point is [lng, lat]. No DOM, so v2/tests-js can test it under Node.

/** Is a point inside a ring? From Crash Mapper (site/src/lib/custom.js, BetaNYC/crash-mapper-nyc). */
export function inside([x, y], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
const polygons = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);

/** The id of the first feature a point is in, or null. Holes count as outside. */
export function areaAt(lon, lat, { features }) {
  const p = [lon, lat];
  const f = features.find((x) => polygons(x.geometry).some(([outer, ...holes]) => inside(p, outer) && !holes.some((h) => inside(p, h))));
  return f ? f.properties.id : null;
}

export const FT_TO_M = 0.3048;
const EARTH_M = 6371008.8;
const RAD = Math.PI / 180;

/** Meters between two points (haversine). */
export function distanceM(lon1, lat1, lon2, lat2) {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2
    + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(a));
}

/** A closed ring of 64 points, `ft` feet from the center. */
export function circle([lon, lat], ft) {
  const d = (ft * FT_TO_M) / EARTH_M;
  const y = lat * RAD;
  return Array.from({ length: 65 }, (_, i) => {
    const t = ((i % 64) * 2 * Math.PI) / 64;
    const y2 = Math.asin(Math.sin(y) * Math.cos(d) + Math.cos(y) * Math.sin(d) * Math.cos(t));
    const x2 = lon * RAD + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(y), Math.cos(d) - Math.sin(y) * Math.sin(y2));
    return [x2 / RAD, y2 / RAD];
  });
}

const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const cross = (a, b, c, d) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
const edges = (r) => r.map((p, i) => [r[(i || r.length) - 1], p]);
export const box = (r) => [
  [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1]))],
  [Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))],
];
const meet = (a, b) => a[0][0] <= b[1][0] && b[0][0] <= a[1][0] && a[0][1] <= b[1][1] && b[0][1] <= a[1][1];
/** Does a ring share any ground with an area? */
export function touches(ring, g) {
  const B = box(ring),
    E = edges(ring);
  return polygons(g).some(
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
