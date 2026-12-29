// The link the page was opened with: which place, tab and view it asks for.
import { boroughBySlug } from '../place.js';
import { fromText } from '../shapes.js';
import { A, KN } from './list.js';
import { hushFor, url } from './url.js';

/** The kind of area and the area a link names. */
export const placeIn = (q) => {
  const k = KN[q.get('geo')] ? q.get('geo') : 'city',
    i = k === 'boro' ? boroughBySlug(q.get('id'))?.name : q.get('id');
  return [k, A[k]?.ids[i] ? i : null];
};
/** The tab a link names. */
export const tabIn = (q) => (['changes', 'response', 'requests', 'report'].includes(q.get('tab')) ? q.get('tab') : 'map');
// Parse the link as soon as the file list arrives, so boundaries, monthly counts, and area requests
// all download in parallel with MapLibre and the street map.
export const q0 = url(),
  t0 = tabIn(q0),
  up0 = q0.get('3d') === '1',
  r0 = fromText(q0.get('shape')),
  [K, I] = placeIn(q0);
hushFor(q0);
