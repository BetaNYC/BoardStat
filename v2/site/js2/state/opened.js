// The link the page was opened with: which place, tab and view it asks for.
import { boroughBySlug } from '../place.js';
import { fromText } from '../shapes.js';
import { A, KN } from './list.js';
import { url } from './url.js';

// Parse the link as soon as the file list arrives, so boundaries, monthly counts, and area requests
// all download in parallel with MapLibre and the street map.
export const q0 = url(),
  t0 = q0.get('tab'),
  up0 = q0.get('3d') === '1',
  r0 = fromText(q0.get('shape')),
  K = KN[q0.get('geo')] ? q0.get('geo') : 'city',
  i0 = K === 'boro' ? boroughBySlug(q0.get('id'))?.name : q0.get('id'),
  I = A[K]?.ids[i0] ? i0 : null;
