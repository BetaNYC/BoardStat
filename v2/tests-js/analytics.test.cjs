// Tests for site/js/analytics.js: no address, search or coordinates ever reaches the Google tag.
// Run: node --test v2/tests-js/   (also run by `uv run pytest` in v2/pipeline)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const a = require(path.join(__dirname, '..', 'site', 'js', 'analytics.js'));

const BASE = 'https://www.beta.nyc/boardstat/';
const ADDR = '114 NASSAU AVENUE';

test('address page: the searched address is removed, the district is kept', () => {
  const href = `${BASE}address.html?geo=cd&id=301&addr=${encodeURIComponent(ADDR)}`;
  const out = a.sanitizeUrl(href);
  assert.equal(out, `${BASE}address.html?geo=cd&id=301`);
  assert.ok(!out.includes('NASSAU'));
});

test('any address, search or coordinate parameter is removed, whatever its name', () => {
  const href = `${BASE}district.html?geo=cc&id=33&addr=1+MAIN+ST&address=x&q=home&lat=40.7&lng=-73.9&lon=-73.9&latitude=1&longitude=2&ll=40,-73&zip=11222&utm_source=a`;
  assert.equal(a.sanitizeUrl(href), `${BASE}district.html?geo=cc&id=33`);
});

test('only the district and the dates stay; filter values and the fragment are dropped', () => {
  const href = `${BASE}district.html?geo=cd&id=105&start=2025-01-01&end=2025-12-31&type=Noise|Heat&agency=DSNY&status=not_closed&desc=Loud+Music&descx=1#addr=${encodeURIComponent(ADDR)}`;
  assert.equal(a.sanitizeUrl(href), `${BASE}district.html?geo=cd&id=105&start=2025-01-01&end=2025-12-31`);
});

test('the landing page #addr fragment never reaches Google', () => {
  assert.equal(a.sanitizeUrl(`${BASE}#addr`), BASE);
});

test('referrers: same-site referrers are cleaned, other sites cut to their origin', () => {
  const ref = `${BASE}address.html?geo=cd&id=301&addr=${encodeURIComponent(ADDR)}`;
  assert.equal(a.sanitizeReferrer(ref, 'www.beta.nyc'), `${BASE}address.html?geo=cd&id=301`);
  assert.equal(a.sanitizeReferrer('https://beta.nyc/boardstat/address.html?addr=1+MAIN+ST', 'www.beta.nyc'), 'https://beta.nyc/boardstat/address.html');
  assert.equal(a.sanitizeReferrer('https://www.google.com/search?q=114+nassau+avenue', 'www.beta.nyc'), 'https://www.google.com/');
  assert.equal(a.sanitizeReferrer('', 'www.beta.nyc'), '');
  assert.equal(a.sanitizeReferrer('not a url', 'www.beta.nyc'), '');
});

test('titles: the address page always gets a fixed title', () => {
  const href = `${BASE}address.html?geo=cd&id=301&addr=${encodeURIComponent(ADDR)}`;
  assert.equal(a.sanitizeTitle(`${ADDR} · BoardStat`, href), 'Address · BoardStat');
});

test('titles: an address carried in the URL is cut out of any other title', () => {
  const href = `${BASE}district.html?geo=cd&id=301&addr=${encodeURIComponent(ADDR)}`;
  const t = a.sanitizeTitle(`Brooklyn CD 1, ${ADDR} · BoardStat`, href);
  assert.ok(!t.includes('NASSAU'), t);
  assert.equal(a.sanitizeTitle('Brooklyn CD 1 · BoardStat', `${BASE}district.html?geo=cd&id=301`), 'Brooklyn CD 1 · BoardStat');
});

test('event parameters: only short codes pass, never free text or an address', () => {
  assert.deepEqual(a.cleanParams({ geo: 'cd', district_id: '301', filter: 'type' }), { geo: 'cd', district_id: '301', filter: 'type' });
  assert.deepEqual(a.cleanParams({ months: 13, start_year: '2024' }), { months: 13, start_year: '2024' });
  assert.deepEqual(a.cleanParams({ address: ADDR, geo: ADDR, filter: 'Noise complaint', district_id: '301 NASSAU', q: 'x' }), {});
  assert.deepEqual(a.cleanParams(null), {});
});

test('the tag id is the beta.nyc Google tag', () => {
  assert.equal(a.TAG_ID, 'GT-MQ7Q7VP');
});

// GoatCounter (2026-12-04): analytics.js hands betanyc-count.js a cleaned path and title.

test('GoatCounter path: an address page keeps no address, and gets the fixed title', () => {
  const href = `${BASE}address.html?address=${encodeURIComponent(ADDR)}`;
  assert.equal(a.countPath(href), 'www.beta.nyc/boardstat/address.html');
  const args = a.countArgs(href, `${ADDR} · BoardStat`);
  assert.deepEqual(args, { path: 'www.beta.nyc/boardstat/address.html', title: 'Address · BoardStat' });
  assert.ok(!JSON.stringify(args).includes('NASSAU'));
  // The address page's own link shape: district kept, addr and bbl dropped.
  const href2 = `${BASE}address.html?geo=cd&id=301&addr=${encodeURIComponent(ADDR)}&bbl=3026870001#addr`;
  assert.deepEqual(a.countArgs(href2, `${ADDR} · BoardStat`),
    { path: 'www.beta.nyc/boardstat/address.html?geo=cd&id=301', title: 'Address · BoardStat' });
});

test('GoatCounter path: a district page keeps only geo and id; dates, filters and the fragment are dropped', () => {
  const href = `${BASE}district.html?geo=cd&id=105&start=2025-01-01&end=2025-12-31&type=Noise|Heat&agency=DSNY&status=not_closed&desc=Loud+Music#x`;
  assert.equal(a.countPath(href), 'www.beta.nyc/boardstat/district.html?geo=cd&id=105');
  assert.equal(a.countPath(`${BASE}district.html?id=33&geo=cc`), 'www.beta.nyc/boardstat/district.html?geo=cc&id=33');
  assert.equal(a.countPath(`${BASE}map.html?geo=cd&id=306&start=2024-01-01`), 'www.beta.nyc/boardstat/map.html?geo=cd&id=306');
});

test('GoatCounter path: geo and id are sent only as valid district codes', () => {
  assert.equal(a.countPath(`${BASE}district.html?geo=cd&id=${encodeURIComponent('301 NASSAU')}`), 'www.beta.nyc/boardstat/district.html');
  assert.equal(a.countPath(`${BASE}district.html?geo=${encodeURIComponent(ADDR)}&id=301`), 'www.beta.nyc/boardstat/district.html');
  assert.equal(a.countPath(`${BASE}district.html?geo=cd`), 'www.beta.nyc/boardstat/district.html');
  assert.equal(a.countPath(`${BASE}#addr`), 'www.beta.nyc/boardstat/');
  assert.equal(a.countPath('not a url'), '');
});

// Both scripts together, in a fake browser window, as the pages load them.
const fs = require('node:fs');
const vm = require('node:vm');
const SITE = path.join(__dirname, '..', 'site');
const ANALYTICS_SRC = fs.readFileSync(path.join(SITE, 'js', 'analytics.js'), 'utf8');
const COUNT_SRC = fs.readFileSync(path.join(SITE, 'js', 'betanyc-count.js'), 'utf8');

function loadPage(href, { title = 'BoardStat', referrer = '', withCounter = true } = {}) {
  const beacons = [];
  const appended = [];
  const win = {
    URL,
    location: { href, hostname: new URL(href).hostname },
    document: {
      title, referrer, readyState: 'loading', visibilityState: 'visible',
      _listeners: [],
      addEventListener(type, fn) { if (type === 'DOMContentLoaded') this._listeners.push(fn); },
      createElement() { return { style: {}, setAttribute() {}, addEventListener() {} }; },
      head: { appendChild(el) { appended.push(el); } },
      body: { appendChild(el) { appended.push(el); } },
    },
    screen: { width: 390 },
    navigator: { webdriver: false, sendBeacon(u) { beacons.push(u); return true; } },
  };
  win.window = win; win.self = win; win.top = win;
  const ctx = vm.createContext(win);
  vm.runInContext(ANALYTICS_SRC, ctx);
  if (withCounter) vm.runInContext(COUNT_SRC, ctx);
  win.document.readyState = 'interactive';
  win.document._listeners.forEach((fn) => fn());
  return { win, beacons, appended };
}

test('GoatCounter in the page: one count on beta.nyc, with no address in it', () => {
  const href = `${BASE}address.html?geo=cd&id=301&addr=${encodeURIComponent(ADDR)}`;
  const { beacons } = loadPage(href, { title: `${ADDR} · BoardStat`, referrer: 'https://www.google.com/search?q=114+nassau+avenue' });
  assert.equal(beacons.length, 1);
  const u = new URL(beacons[0]);
  assert.equal(u.origin + u.pathname, 'https://betanyc.goatcounter.com/count');
  assert.equal(u.searchParams.get('p'), 'www.beta.nyc/boardstat/address.html?geo=cd&id=301');
  assert.equal(u.searchParams.get('t'), 'Address · BoardStat');
  assert.equal(u.searchParams.get('r'), 'https://www.google.com/');
  assert.equal(u.searchParams.get('s'), '390');
  assert.ok(!/nassau/i.test(decodeURIComponent(beacons[0])), beacons[0]);
});

test('GoatCounter in the page: never on localhost', () => {
  const { win, beacons } = loadPage('http://localhost:8000/address.html?addr=1+MAIN+ST');
  assert.equal(typeof win.betanycCount, 'function');
  assert.equal(beacons.length, 0);
});

test('GoatCounter in the page: the Google tag still sends its cleaned page view', () => {
  const { win, appended } = loadPage(`${BASE}district.html?geo=cd&id=105&type=Noise`);
  const pv = win.dataLayer.map((args) => Array.from(args)).find((args) => args[0] === 'event' && args[1] === 'page_view');
  assert.ok(pv, 'page_view sent');
  assert.equal(pv[2].page_location, `${BASE}district.html?geo=cd&id=105`);
  assert.ok(appended.some((el) => el.src === 'https://www.googletagmanager.com/gtag/js?id=GT-MQ7Q7VP'));
});

test('GoatCounter in the page: a missing counter file breaks nothing', () => {
  const { win } = loadPage(`${BASE}district.html?geo=cd&id=105`, { withCounter: false });
  assert.equal(win.betanycCountManual, true);
  assert.equal(win.betanycCount, undefined);
});

test('every page loads the counter right after analytics.js, and never GoatCounter\'s own count.js', () => {
  const pages = fs.readdirSync(SITE).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length >= 8, pages.join(','));
  for (const f of pages) {
    const html = fs.readFileSync(path.join(SITE, f), 'utf8');
    if (f === 'index.html') { // it only opens the map: GoatCounter alone, before it goes
      assert.match(html, /betanycCount\(\);\n\s*location\.replace/);
      continue;
    }
    assert.match(html, /<script src="js\/analytics\.js(\?v=\w+)?"><\/script>\n\s*<script src="js\/betanyc-count\.js(\?v=\w+)?"><\/script>/, f);
    assert.ok(!html.includes('gc.zgo.at') && !html.includes('goatcounter.com/count.js'), f);
  }
});
