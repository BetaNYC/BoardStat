// About page: the map's dates, lines and how many requests it leaves out, from the list the map starts from. Without it, the page says the rest.
import { loadList } from './data311.js';

const $ = (id) => document.getElementById(id);

async function mapDates() {
  const list = await loadList();
  const years = list.years.toSorted((x, y) => x.year - y.year);
  const last = years.at(-1);
  const day = (d, timeZone = 'UTC') => new Date(d).toLocaleDateString('en-US', { dateStyle: 'long', timeZone });
  $('map-dates').textContent = `311 requests from ${day(years[0].first_day)} to ${day(last.last_day)}, with their status as of ${last.source_last_updated ? day(last.source_last_updated, 'America/New_York') : day(last.last_day)}.`;
  const sum = (k) => years.reduce((n, y) => n + y[k], 0);
  $('map-left').textContent = `Since ${years[0].year}, that is ${sum('unlocated').toLocaleString('en-US')} of ${sum('total').toLocaleString('en-US')} requests (${((100 * sum('unlocated')) / sum('total')).toFixed(1)}%).`;
  $('map-release').textContent = ` (release ${list.areas.cd.release})`;
}

mapDates().catch(() => {});
