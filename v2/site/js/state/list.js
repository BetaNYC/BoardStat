// The list of data files decides the years and the areas. Everything else waits for it.
import * as DB from '../data311.js';
import { day, noData, unfinished } from '../ui/dom.js';
import { preloadMap } from '../layers/tools.js';

// Start downloading MapLibre and checking basemap files while the 311 file list loads.
preloadMap();

// ---- the file list decides the years and the areas
export const LIST = await DB.loadList().catch(noData);
export const A = LIST.areas; // { kind: { ids: { id: { label, boro, cds } }, source, release } }
export const GEO = {}; // the lines of each kind of area, once loaded
const BOROS = ['Bronx', 'Brooklyn', 'Manhattan', 'Queens', 'Staten Island'];
export const lines = async (k) => {
  if (!GEO[k]) {
    const g = await DB.getLines(k);
    for (const f of g.features) f.properties.id = String(f.properties.id);
    GEO[k] = g;
  }
  return GEO[k];
};
export const YEARS = LIST.years.toSorted((x, y) => x.year - y.year),
  THROUGH = YEARS.at(-1).last_day,
  asOf = (y) =>
    y.source_last_updated
      ? new Date(y.source_last_updated).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
      : THROUGH,
  ASOF = asOf(YEARS.at(-1)); // a request's status is from the day the City's data was read
export const ms = YEARS.flatMap((y) => {
  const o = [];
  for (let m = +y.first_day.slice(5, 7); m <= +y.last_day.slice(5, 7); m++) o.push(`${y.year}-${String(m).padStart(2, '0')}`);
  return o;
});
export const PART = unfinished(THROUGH),
  LAST = ms.length - (PART ? 2 : 1),
  I0 = Math.max(0, LAST - 11),
  yr = (i) => +ms[i].slice(0, 4);
// The kinds of area: what one is called, and the word for the button that is on.
export const KN = {
  city: 'Citywide',
  boro: 'borough',
  cd: 'community board',
  cc: 'council district',
  nta: 'neighborhood',
  pp: 'precinct',
  ad: 'Assembly district',
  ss: 'Senate district',
  draw: 'shape',
};
export const an = (x) => `${/^[aeiou]/i.test(x) ? 'an' : 'a'} ${x}`;
// "Bay Terrace (Queens)": every neighborhood says its borough, from the City's own field. Same rule as Crash Mapper.
export const label = (k, id) => {
  const x = A[k].ids[id];
  return k === 'nta' ? `${BOROS.reduce((s, b) => s.replace(new RegExp(`,\\s*${b}$`), ''), x.label)} (${x.boro})` : x.label;
};
export const RAMP = ['#e3eefb', '#b5d1f2', '#7eaee3', '#4482c9', '#1a4380'];
export const CAVEAT = '311 counts are reports, not problems. Closed doesn’t mean fixed.';
const ds = (k, t) => `<a href="https://data.cityofnewyork.us/d/${A[k].source}">${t}</a>`;
export const SET = 'erm2-nwe9';
export const SRC = `<p class="src"><b>Source:</b> <a href="https://data.cityofnewyork.us/d/${SET}">311 Service Requests from 2020 to Present</a> (NYC 311, NYC Open Data), ${day(YEARS[0].first_day)} through ${day(THROUGH)}, status as of ${day(ASOF)}, from <a href="https://data.beta.nyc/dataset/311">BetaNYC’s shared 311 files</a>. Lines: ${ds('cd', 'Community Districts')}, ${ds('cc', 'City Council')}, ${ds('nta', '2020 Neighborhood Tabulation Areas')}, ${ds('pp', 'Police Precincts')}, ${ds('ad', 'State Assembly')} and ${ds('ss', 'State Senate')} (Department of City Planning, release ${A.cd.release}), simplified. BetaNYC modified this data: requests are sorted into today’s lines by their location, problem names that differ only in capital letters are joined, and requests are counted. Not an official City report. Street map: <a href="https://protomaps.com">Protomaps</a>, from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> data. Address search: NYC Department of City Planning’s <a href="https://geosearch.planninglabs.nyc/">GeoSearch</a>; what you type is sent there.</p>`;
