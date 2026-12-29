// Everything the map page remembers that more than one part of it changes. One object, so every part sees the same.
// What only one part changes stays in that part.
import { I0, LAST, ms } from './list.js';
import { url } from './url.js';

/** What a link says about the Report tab: the yearly one or not, and the month. */
export const reportIn = (q) => {
  const month = Math.min(LAST, ms.indexOf(q.get('month')));
  return { yearly: q.get('report') === 'year', reportMonth: month < 0 ? LAST : month };
};

export const view = {
  // ---- what is picked: a kind of area, and which one. A drawn shape keeps its own ring.
  kind: 'city',
  id: null,
  drawn: null, // the drawn shape: { ring, cds, has, name }
  m0: I0, // the first and last month picked, as places in ms
  m1: LAST,
  dayFrom: null, // a link can start or end inside a month: the exact first and last day, else null
  dayTo: null,

  // ---- the filters, as BoardStat's links have them (filterstate.js). The agency groups that are off: pick.js
  probs: [],
  descs: [],
  descEx: false,
  status: '',
  others: null, // a link can name a few of the "Other agencies": those codes, else null for all
  named: false, // the agencies were picked by name, so the box says which

  // ---- what is loaded
  rows: null, // the area's requests, once loaded. Null for the city, a borough, or no pick: totals only
  sets: [], // what has been put together for this area: { x to y: months with everything, from lo: months to count }
  spec: null, // which files and rows the area is in (spec in pick.js). It keeps what was read, so it lasts as long as the pick
  split: null, // the counts by description, agency and status, for every community district
  busiest: null, // a borough's busiest addresses, from a small file of their own
  deep: null, // a borough's requests are read only when someone asks: the months they asked for, else null
  older: {}, // requests from before the picked months that are still open (tabs/response.js)
  counts: {}, // the monthly counts: { shade: of each area, city, boro, all }
  names: {}, // { problem: the months anyone in the city reported it }
  top: [], // the picked place's problems, most reported first
  first: null, // the requests the page asked for as it opened (data/first.js)
  hears: null, // refresh() shows how much is in, once it is waiting for those

  // ---- turns: only the newest question may draw
  turn: 0,
  shown: 0, // the turn that is on the page. Behind turn: something is loading, or did not load
  search: 0,
  loadedFor: '', // what the counts were last put together for

  // ---- the map
  piles: [], // one for each address: { at, x, y, n, c: how many each agency has, l: its rows }
  onMap: null, // what the map shows now, so it is not made again when only the words change
  tall: 'flat', // or '3d'
  wasUp: false,
  built: null, // the piles the columns were made from
  fitted: null, // the area whose tallest column the map has made room for
  shaded: false,
  pin: null,
  pen: null, // the points of a shape while someone draws it
  card: null, // the open card's name in the link
  ready: false, // the address bar stays as the link had it until the page has read it

  // ---- the tabs
  more: 60, // how many requests the list shows
  listFor: '', // what the long list was made for
  only: null, // the Requests tab shows one address: its name in piles
  onlyMore: '', // and what to add, when that address is on a district line
  quiet: false, // the link names no address and no spot on the map (hush in link.js)
  ...reportIn(url()), // the Report tab's own choices
};
try {
  view.quiet = sessionStorage.getItem('boardstat-quiet') === '1';
} catch {
  /* no storage */
}
