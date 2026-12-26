// The explore map's plain functions (#206): geometry, links and names. The page itself is tested in
// tests-browser/test_explore.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { areaAt, circle, distanceM, fromText, inside, MAX_POINTS, toText, touches } from '../site/js2/shapes.js';
import { nextActive, shouldQuery, toSuggestions } from '../site/js2/addresssearch.js';

const square = [[-74, 40.7], [-73.9, 40.7], [-73.9, 40.8], [-74, 40.8], [-74, 40.7]];
const hole = [[-73.96, 40.74], [-73.94, 40.74], [-73.94, 40.76], [-73.96, 40.76], [-73.96, 40.74]];
const area = (id, coordinates) => ({ properties: { id }, geometry: { type: 'Polygon', coordinates } });

test('a point is in an area, but not in its hole', () => {
  const features = [area('a', [square, hole])];
  assert.equal(areaAt(-73.99, 40.71, { features }), 'a');
  assert.equal(areaAt(-73.95, 40.75, { features }), null);
  assert.equal(areaAt(-73.8, 40.75, { features }), null);
});

test('a shape touches an area when it crosses it, holds it, or sits inside it', () => {
  const g = { type: 'Polygon', coordinates: [square] };
  assert.ok(touches([[-73.96, 40.72], [-73.94, 40.72], [-73.95, 40.74]], g)); // inside it
  assert.ok(touches([[-74.1, 40.6], [-73.8, 40.6], [-73.8, 40.9], [-74.1, 40.9]], g)); // holds it
  assert.ok(touches([[-74.1, 40.74], [-73.8, 40.74], [-73.8, 40.76], [-74.1, 40.76]], g)); // crosses it, no corner in it
  assert.ok(!touches([[-73.8, 40.6], [-73.7, 40.6], [-73.7, 40.65]], g));
});

test('a circle is as wide as it says', () => {
  const c = [-73.95, 40.7];
  const ring = circle(c, 1000);
  assert.deepEqual(ring[0], ring.at(-1));
  for (const p of ring) assert.ok(Math.abs(distanceM(...c, ...p) / 0.3048 - 1000) < 0.01);
  assert.ok(inside(c, ring));
});

test('a drawn shape survives a link, and a bad one is refused', () => {
  const r = [[-73.95, 40.7], [-73.94, 40.7], [-73.94, 40.71]];
  assert.deepEqual(fromText(toText(r)), r);
  for (const bad of [null, '', '1,2;3,4;5,6', '-73.95,40.7;-73.94,40.7', 'x', toText(Array(MAX_POINTS + 1).fill(r[0]))]) assert.equal(fromText(bad), null);
});

test('address suggestions: each once, five at most, junk skipped', () => {
  const f = (label, c = [-73.9, 40.7]) => ({ properties: { label }, geometry: { coordinates: c } });
  assert.deepEqual(toSuggestions({ features: [f('1 Main St, USA'), f('1 Main St'), f(''), f('2 Main St', null)] }), [{ label: '1 Main St', lon: -73.9, lat: 40.7 }]);
  assert.equal(toSuggestions({ features: [...'abcdefgh'].map((x) => f(x)) }).length, 5);
  assert.deepEqual(toSuggestions(null), []);
  assert.ok(!shouldQuery(' a '));
});

test('arrow keys go around the list', () => {
  assert.equal(nextActive('ArrowDown', -1, 3), 0);
  assert.equal(nextActive('ArrowDown', 2, 3), 0);
  assert.equal(nextActive('ArrowUp', -1, 3), 2);
  assert.equal(nextActive('ArrowDown', 0, 0), -1);
});
