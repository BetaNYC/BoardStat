// Piles of chips, one chip for one record: when a tilted map stands them up, how big a disc is, and how a full
// pile keeps its mix. The colors, the caps and the map layers belong to each site.

/** Tilt in degrees where flat chips stand up, and where they lie down again. Two numbers, so a map held near the line does not flicker. */
export const TILT_ON = 10;
export const TILT_OFF = 5;
/** '3d' or 'flat' for a tilt, given what shows now. @param {number} pitch @param {'3d' | 'flat'} [now] @returns {'3d' | 'flat'} */
export const chipView = (pitch, now = 'flat') => (pitch >= TILT_ON ? '3d' : pitch <= TILT_OFF ? 'flat' : now);

const COS_NYC = Math.cos((40.7 * Math.PI) / 180);
/** Meters in one screen pixel at a zoom, in New York. MapLibre's world is 512 pixels wide at zoom 0. @param {number} zoom */
export const metersPerPixel = (zoom) => (40075016.686 * COS_NYC) / (512 * 2 ** zoom);

/** A disc in screen pixels: radius, thickness, and the gap over it. */
export const DISC_RADIUS_PX = 5;
export const DISC_HEIGHT_PX = 2;
export const DISC_GAP_PX = 1.5;
/** Discs are built for one zoom. Build them again when the zoom has moved this much. */
export const DISC_REBUILD_ZOOM = 0.5;
/** The same disc in meters, for discs built at `zoom`. `step` is one disc and its gap. @param {number} zoom */
export function discSize(zoom) {
	const m = metersPerPixel(zoom);
	return { r: DISC_RADIUS_PX * m, h: DISC_HEIGHT_PX * m, gap: DISC_GAP_PX * m, step: (DISC_HEIGHT_PX + DISC_GAP_PX) * m };
}

/** A small closed ring, `r` meters around a point: a disc's outline. For real distances use circle() in shapes.js. @param {number} lon @param {number} lat @param {number} r @param {number} [sides] @returns {number[][]} */
export function discRing(lon, lat, r, sides = 16) {
	const dLat = r / 111320, dLon = dLat / Math.cos((lat * Math.PI) / 180);
	const ring = Array.from({ length: sides }, (_, j) => {
		const a = (2 * Math.PI * j) / sides;
		return [lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)];
	});
	return [...ring, ring[0]];
}

/** Meters of column for one record: a disc and its gap while the tallest pile fits in `maxPx`, less when it does not, so heights stay in proportion. @param {number} zoom @param {number} most records in the tallest pile @param {number} [maxPx] */
export function unitHeight(zoom, most, maxPx = 300) {
	const { step } = discSize(zoom);
	return most > 0 ? Math.min(step, (maxPx * metersPerPixel(zoom)) / most) : step;
}

/**
 * The kind of each chip in a pile, bottom first, kinds in `order`. Up to `cap`, one chip for each record. Over it,
 * the chips are shared out by size (largest remainder), and a kind with any records keeps one while there is room.
 * @template {string} K @param {Partial<Record<K, number>>} counts @param {readonly K[]} order @param {number} cap @returns {K[]}
 */
export function mixChips(counts, order, cap) {
	const have = order.map((k) => Math.max(0, Number(counts[k]) || 0));
	const n = have.reduce((a, b) => a + b, 0);
	let take = have;
	if (n > cap) {
		const keepOne = have.filter((k) => k > 0).length <= cap;
		const share = have.map((k) => (k * cap) / n);
		take = share.map((s, i) => (have[i] && keepOne ? Math.max(1, Math.floor(s)) : Math.floor(s)));
		let left = cap - take.reduce((a, b) => a + b, 0);
		for (; left < 0; left++) take[take.indexOf(Math.max(...take))]--; // keeping one each took too many
		const next = share.map((s, i) => [s - Math.floor(s), i]).filter(([, i]) => have[i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
		for (let j = 0; left > 0; j = (j + 1) % next.length, left--) take[next[j][1]]++;
	}
	return order.flatMap((k, i) => Array(take[i]).fill(k));
}
