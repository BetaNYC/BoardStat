// The page around the map: what the shell (shell.js) is told, and the words that depend on the data.
import { $, day, mon } from './dom.js';
import { GCOL, GROUP_LABELS } from '../piles.js';
import { GEO, LIST, ms, PART, SET, THROUGH } from '../state/list.js';
import { bar } from '../state/link.js';
import { barLink, hush, hushFor, url } from '../state/url.js';
import { found, near } from './find.js';
import { hole, sameList } from '../data/list.js';
import { hoursSince, STALE_HOURS } from '../lib.js';
import { map } from '../layers/map.js';
import { refresh } from '../load.js';
import { setArea } from './area.js';
import { setDates } from './filters.js';
import { shell } from './shell.js';
import { step } from './steps.js';

export let ui; // set by openPage
export function openPage() {
  ui = shell({
    tabs: { map: true, changes: true, response: true, requests: true, report: false },
    places: GEO.cd.features
      .filter((f) => !f.properties.jia)
      .map((f) => ({ label: `${f.properties.label} (community board)`, id: f.properties.id })),
    hint: 'Type an address, or tap a district on the map.',
    months: ms,
    onDates: (x, y) => setDates(x, y),
    onStep: step,
    onTab: () => {
      bar(); // not while the page opens or goes back: the link is right already
      if (map) return refresh();
      $('#page').innerHTML = '<h2>Loading…</h2>'; // the map is still on its way: setArea draws the tab
    },
    onAll: () => setArea('city'),
    onFind: found,
    onNear: near,
    onAsk: hush,
  });
  $('#part').textContent = PART ? `${mon(ms.at(-1))} is not finished: the data stops at ${day(THROUGH)}.` : '';
  $('#boxes').innerHTML = GROUP_LABELS.map(
    (l, i) => `<label class="k"><input type="checkbox" data-g="${i}" checked><span class="sw" style="--c:${GCOL[i]}"></span><span data-l="${i}">${l}</span><span class="n" data-n="${i}"></span></label>`,
  ).join('');
  $('#foot').innerHTML = `<p><b>Source:</b> <a href="https://data.cityofnewyork.us/d/${SET}">311 Service Requests</a> (NYC 311, NYC Open Data), through ${day(THROUGH)}. BetaNYC modified this data. A BetaNYC project, not an official City product. <a href="about.html#map-h">About the map</a>.</p>`;
  // About, Glossary, Help and What's changed come back to the map as it was left (tabs.js).
  addEventListener('pagehide', () => {
    try {
      sessionStorage.setItem('boardstat-map', barLink().slice((location.origin + location.pathname).length));
    } catch {
      /* fine: their tabs open the plain map */
    }
  });
  addEventListener('pageshow', (e) => e.persisted && hushFor(url())); // this visit can have gone quiet on a later page
  const gone = hole(ms);
  if (gone) notice(`The data has nothing for ${mon(gone)}. That is a gap in our files, not a quiet month.`);
  // Any part of the page may be the one that finds it out (check, in data/parts.js, and checkFiles).
  addEventListener('boardstat-newdata', async () => {
    const same = await sameList().catch(() => false);
    notice(same ? 'The 311 data is being updated right now. Try again in a few minutes.' : 'New 311 data came in after you opened this page. <a href="">Reload the page</a> to see it.');
    $('#notice a')?.addEventListener('click', (e) => (e.preventDefault(), location.reload())); // the same address with a # would not load again
  });
  if (hoursSince(LIST.generated_at) > STALE_HOURS)
    notice(`This data was made ${Math.floor(hoursSince(LIST.generated_at) / 24)} days ago and may be out of date.`);
}
/** A line above the bottom strip, or above a tab's page, with a way to close it. */
export function notice(html) {
  const p = $('#notice');
  p.innerHTML = `<span>${html}</span><button type="button" class="x" aria-label="Close this note">×</button>`;
  p.hidden = false;
  $('.x', p).onclick = () => ((p.hidden = true), $('#map canvas')?.focus());
}
