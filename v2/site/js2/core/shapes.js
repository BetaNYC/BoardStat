// Distances, circles, and "is this point in this shape". Every point is longitude first, then latitude.
// The earth is a sphere here (mean radius). Over a few city blocks that is off by well under a foot.

/** @typedef {{type: string, coordinates: any}} Geometry a GeoJSON geometry */
/** @typedef {Geometry | {type: 'Feature', geometry: Geometry | null} | null | undefined} Shape a geometry, or the whole feature */

/** One foot in meters, exactly. */
export const FT_TO_M = 0.3048;
/** Mean Earth radius in meters (IUGG). */
export const EARTH_R_M = 6371008.8;
const RAD = Math.PI / 180;

/** Meters between two points in a straight line (haversine). @param {number} lon1 @param {number} lat1 @param {number} lon2 @param {number} lat2 */
export function distanceM(lon1, lat1, lon2, lat2) {
	const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
	return 2 * EARTH_R_M * Math.asin(Math.sqrt(a));
}

/**
 * A closed ring around a point: the first point is due north and comes again at the end.
 * @param {number[]} center [lon, lat] @param {number} ft radius in feet @param {number} [steps] corners
 * @returns {[number, number][]}
 */
export function circle([lon, lat], ft, steps = 64) {
	const d = (ft * FT_TO_M) / EARTH_R_M, y = lat * RAD;
	return Array.from({ length: steps + 1 }, (_, i) => {
		const t = ((i % steps) * 2 * Math.PI) / steps;
		const y2 = Math.asin(Math.sin(y) * Math.cos(d) + Math.cos(y) * Math.sin(d) * Math.cos(t));
		const x2 = lon * RAD + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(y), Math.cos(d) - Math.sin(y) * Math.sin(y2));
		return [x2 / RAD, y2 / RAD];
	});
}

/** Is a point inside one ring? The ring may be closed or not. @param {number} lon @param {number} lat @param {number[][]} ring */
export function inRing(lon, lat, ring) {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i], [xj, yj] = ring[j];
		if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/** The polygons in a shape, each a list of rings: the outline, then its holes. None for a point, a line or nothing. @param {Shape} shape @returns {number[][][][]} */
export function polygonsOf(shape) {
	const g = shape && 'geometry' in shape ? shape.geometry : shape;
	return g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
}

/** Is a point inside a shape? A hole is outside. @param {number} lon @param {number} lat @param {Shape} shape */
export function inShape(lon, lat, shape) {
	return polygonsOf(shape).some(([outer, ...holes]) => inRing(lon, lat, outer) && !holes.some((h) => inRing(lon, lat, h)));
}

/**
 * The first GeoJSON feature a point is in, or null.
 * @template {{geometry: Geometry | null}} F
 * @param {number} lon @param {number} lat @param {{features: F[]} | null | undefined} shapes
 * @returns {F | null}
 */
export const featureAt = (lon, lat, shapes) => shapes?.features.find((f) => inShape(lon, lat, f.geometry)) ?? null;

/** The box around a list of points: [[west, south], [east, north]]. @param {number[][]} points @returns {[[number, number], [number, number]]} */
export function boxOf(points) {
	let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
	for (const [x, y] of points) {
		if (x < w) w = x;
		if (x > e) e = x;
		if (y < s) s = y;
		if (y > n) n = y;
	}
	return [[w, s], [e, n]];
}
