// The shape of the explore map (#206): tabs, search, the panel, the card, the bottom strip, the dates, and
// how the map moves around them. explore.html has the page itself; explore.js has the data.
import { autocompleteUrl, searchUrl, toSuggestions, shouldQuery, nextActive, countMessage, FETCH_OPTS, DEBOUNCE_MS } from './addresssearch.js';
import { areaAt, circle, distanceM, FT_TO_M } from './shapes.js';
import { loadMapLibre, prepareBasemap, basemapStyle, isBasemapError, showBasemapError } from './map.js';

export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
export const fmt = (n) => n.toLocaleString('en-US');
export const sum = (a) => a.reduce((x, y) => x + y, 0);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const mon = (m) => MON[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
export const day = (d) =>
  /^\d{4}-\d\d-\d\d/.test(d ?? '') ? `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}` : '';
/** The first file did not come: say so instead of "Loading" for ever. */
export const noData = (e) => {
  $('#boot').textContent = 'The data did not load. Reload the page to try again.';
  throw e;
};
const sheet = matchMedia('(max-width:767px)'),
  roomy = matchMedia('(min-width:768px) and (min-height:600px)'),
  chartRoom = matchMedia('(min-width:1200px) and (min-height:700px)');
export const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
export const isSheet = () => sheet.matches;
/** How much of the right edge Safari's own buttons cover: 84 on a closed iPhone Duo with the toolbar shrunk, else 0 (--r in explore.css). */
export const edge = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--r')) || 0;

/** Is the last month in the data still going on? d is the last day in the data. */
export const unfinished = (d) => +d.slice(8, 10) < new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate();

/**
 * Run the page. tabs: { id: does it use the panel? }. months: every 'YYYY-MM' in the data, in order.
 * onNear({ lon, lat, m }) shows what is close to where someone is; m is the device's doubt in meters. It
 * gives back words if it could not.
 */
export function shell({ tabs, hint, months, onDates, onTab, onAll, onFind, onNear, places }) {
  const END = ['Start', 'End'];
  const years = [...new Set(months.map((m) => m.slice(0, 4)))].reverse();
  for (const s of document.querySelectorAll('#dates [data-u="y"]')) s.innerHTML = years.map((y) => `<option>${y}</option>`).join('');
  if (!sheet.matches) for (const d of document.querySelectorAll('#panel .acc')) d.open = true;
  $('#boot').remove();
  const find = $('#find');
  const bars = $('#bars');
  $('#qh').textContent = hint;
  const panel = $('#panel'),
    hello = $('#hello'),
    openB = $('#open'),
    card = $('#card');
  let tab = 'map',
    greet = true,
    shown = roomy.matches;

  // One search box and one chart. They sit where there is room for them.
  function place() {
    const uses = tabs[tab],
      p = shown && uses,
      inPanel = p && !sheet.matches;
    panel.hidden = !p;
    openB.hidden = p || !uses;
    // On a phone the panel is a sheet over these, so Tab skips them while it is open.
    for (const e of document.querySelectorAll('#strip, #tower, .maplibregl-control-container')) e.inert = p && sheet.matches;
    openB.setAttribute('aria-expanded', p);
    openB.textContent = tab === 'map' ? 'Map options' : 'Options';
    const oh = tab === 'map' ? $('#stage') : $('#main');
    if (openB.parentNode !== oh) oh.append(openB); // on the map it sits above the strip
    const home = inPanel ? $('#slot') : hello;
    if (find.parentNode !== home) home.append(find);
    $('#tofind').hidden = inPanel;
    hello.hidden = inPanel || !greet || p;
    $('#refind').hidden = p || greet;
    $('#renear').hidden = p || greet; // closed search leaves two buttons: bring it back, and Near me
    const bh = chartRoom.matches ? $('#strip') : $('#barslot');
    if (bars.parentNode !== bh) bh === $('#strip') ? bh.insertBefore(bars, $('#key')) : bh.append(bars);
  }
  function open(on, focus = true) {
    shown = on;
    if (on && sheet.matches && !card.hidden) closeCard();
    place();
    if (focus) (on ? $('.x', panel) : openB).focus({ preventScroll: true });
  }
  openB.onclick = () => open(true);
  $('.x', panel).onclick = () => open(false);
  $('.skip').onclick = (e) => {
    e.preventDefault();
    if (!tabs[tab]) return $('#page').focus(); // this page has no options
    open(true); // on a phone it starts closed
  };
  $('#tofind').onclick = () => {
    greet = true;
    shown = false;
    if (tab !== 'map') setTab('map');
    place();
    $('#q').focus();
  };
  $('.x', hello).onclick = () => {
    greet = false;
    place();
    $('#refind').focus({ preventScroll: true });
  };
  $('#refind').onclick = () => {
    greet = true;
    place();
    $('#q').focus({ preventScroll: true });
  };
  roomy.addEventListener('change', () => {
    shown = roomy.matches;
    place();
  });
  sheet.addEventListener('change', place);
  chartRoom.addEventListener('change', place);
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (!card.hidden && tab === 'map') closeCard();
    else if (!panel.hidden) open(false);
    else if (!hello.hidden) $('.x', hello).click();
  });

  // ---- the bottom strip folds down to its total. The choice is kept in this browser.
  let folded = false;
  try {
    folded = localStorage.getItem('boardstat-strip') === 'shut';
  } catch {
    /* no storage: it starts open */
  }
  const fold = () => {
    $('#strip').classList.toggle('shut', folded);
    $('#fold').innerHTML = folded ? 'Show <span aria-hidden="true">▴</span>' : 'Hide <span aria-hidden="true">▾</span>';
    $('#fold').setAttribute('aria-label', folded ? 'Show details' : 'Hide details');
  };
  $('#fold').onclick = () => {
    folded = !folded;
    fold();
    try {
      localStorage.setItem('boardstat-strip', folded ? 'shut' : 'open');
    } catch {
      /* fine */
    }
  };
  fold();

  function setTab(t) {
    tab = t;
    document.body.classList.toggle('mapview', t === 'map');
    if (sheet.matches) shown = false;
    for (const b of $('#tabs').children)
      b.dataset.t === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
    $('#stage').hidden = $('#strip').hidden = t !== 'map';
    $('#page').hidden = t === 'map';
    $('#page').scrollTop = 0;
    $('#page').setAttribute('aria-label', $('#tabs [aria-current]').textContent);
    place();
    url({ tab: t === 'map' ? null : t });
    onTab(t);
  }
  $('#tabs').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) setTab(b.dataset.t);
  };
  $('#all').onclick = onAll;

  // ---- dates: a month menu and a year menu for each end
  let ends = [0, 0];
  const sel = (e, u) => $(`#dates [data-e="${e}"][data-u="${u}"]`);
  function showDates(a, b) {
    ends = [a, b];
    $('#moved').textContent = '';
    $('#dates').classList.remove('wait'); // until now the menus had no real dates to show
    ends.forEach((v, e) => {
      const [y, m] = months[v].split('-');
      sel(e, 'y').value = y;
      sel(e, 'm').value = m;
      for (const o of sel(e, 'm').options) o.disabled = !months.includes(`${y}-${o.value}`);
      for (const u of ['m', 'y']) sel(e, u).classList.remove('moved');
    });
  }
  $('#dates').addEventListener('change', (ev) => {
    const e = +ev.target.dataset.e;
    if (Number.isNaN(e)) return;
    const want = `${sel(e, 'y').value}-${sel(e, 'm').value}`,
      r = [...ends],
      hit = [];
    let i = months.indexOf(want),
      say = '';
    if (i < 0) {
      i = want < months[0] ? 0 : months.length - 1;
      say = `There is no data for ${mon(want)}, so ${END[e]} is now ${mon(months[i])}. `;
      hit.push(sel(e, 'm'));
    }
    r[e] = i;
    if (r[0] > r[1]) {
      r[1 - e] = i;
      say += `${END[1 - e]} moved to ${mon(months[i])} too, because ${END[0]} cannot be after ${END[1]}.`;
      hit.push(sel(1 - e, 'm'), sel(1 - e, 'y'));
    }
    onDates(...r);
    $('#moved').textContent = say;
    hit.forEach((x) => x.classList.add('moved'));
  });

  let onClose = null;
  function showCard(html, closed) {
    const had = card.contains(document.activeElement);
    onClose = closed;
    card.replaceChildren();
    typeof html === 'string' ? (card.innerHTML = html) : card.append(html);
    card.insertAdjacentHTML('afterbegin', '<button class="x" aria-label="Close">×</button>');
    card.scrollTop = 0;
    card.hidden = false;
    if (sheet.matches || !roomy.matches) {
      greet = false;
      place();
    }
    $('.x', card).onclick = closeCard;
    if (had) card.focus({ preventScroll: true });
  }
  function closeCard() {
    const had = card.contains(document.activeElement);
    card.hidden = true;
    onClose?.();
    if (had) $('#map canvas')?.focus();
  }

  // ---- search: areas by name, then any New York address
  const q = $('#q', find),
    hits = $('#hits', find),
    say = $('#ql', find),
    hintP = $('#qh', find);
  let turn = 0, // answers can come back out of order; only the newest question counts
    list = [],
    act = -1,
    timer;
  const norm = (s) =>
    s
      .toLowerCase()
      .replace(/community (board|district)|\bcb\b|\bboard\b/g, 'cd')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const byName = (t) => {
    const n = norm(t);
    return n.length < 2
      ? []
      : places
          .filter((p) => norm(p.label).includes(n))
          .sort((a, b) => a.label.length - b.label.length)
          .slice(0, 3);
  };
  const draw = () => {
    hits.hidden = !list.length;
    q.setAttribute('aria-expanded', !!list.length);
    hits.innerHTML = list
      .map((o, i) => `<li role="option" id="h${i}" aria-selected="${i === act}">${esc(o.label)}</li>`)
      .join('');
    act >= 0
      ? (q.setAttribute('aria-activedescendant', 'h' + act), $('#h' + act, hits).scrollIntoView({ block: 'nearest' }))
      : q.removeAttribute('aria-activedescendant');
  };
  const clear = () => {
    list = [];
    act = -1;
    draw();
  };
  function pick(o) {
    ask++;
    nearSay('');
    turn++;
    clearTimeout(timer);
    clear();
    q.value = o.label;
    hintP.textContent = hint;
    q.blur();
    if (!roomy.matches) {
      greet = false;
      shown = false;
      place();
    }
    onFind(o);
  }
  async function look() {
    const t = q.value,
      id = ++turn,
      near = byName(t);
    act = -1;
    list = near;
    draw();
    if (!shouldQuery(t)) return;
    try {
      const got = toSuggestions(await (await fetch(autocompleteUrl(t), FETCH_OPTS)).json());
      if (id !== turn) return;
      list = [...near, ...got];
      draw();
      say.textContent = countMessage(list.length);
    } catch {
      if (id === turn)
        hintP.textContent = 'Address search is not answering. You can still pick an area from the menu or on the map.';
    }
  }
  q.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(look, DEBOUNCE_MS);
  };
  q.onkeydown = async (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      act = nextActive(e.key, act, list.length);
      draw();
    } else if (e.key === 'Escape' && (list.length || q.value)) {
      e.preventDefault();
      if (list.length) clear();
      else q.value = '';
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (act >= 0) return pick(list[act]);
      const near = byName(q.value);
      if (near.length) return pick(near[0]);
      if (!shouldQuery(q.value)) return;
      try {
        const [s] = toSuggestions(await (await fetch(searchUrl(q.value), FETCH_OPTS)).json());
        s ? pick(s) : (hintP.textContent = `No New York City address found for “${q.value.trim()}”.`);
      } catch {
        hintP.textContent = 'Address search is not answering. Try again soon.';
      }
    }
  };
  hits.onpointerdown = (e) => e.preventDefault();
  hits.onclick = (e) => {
    const li = e.target.closest('li');
    if (li) pick(list[+li.id.slice(1)]);
  };

  // ---- Near me: the browser's own location, one reading, and only when someone taps. A new tap or a new search drops the old one.
  let ask = 0;
  const nearSay = (t) => ($('#nearsay', find).textContent = t);
  const sayNo = (t) => {
    greet = true;
    place();
    nearSay(t);
    $('#near').focus({ preventScroll: true });
  }; // the search box is right there
  async function near() {
    const n = ++ask;
    nearSay('Finding you…');
    if (!navigator.geolocation) return sayNo(NO[2]);
    navigator.geolocation.getCurrentPosition(
      async ({ coords: c }) => {
        if (n !== ask) return;
        const no = await onNear({ lon: c.longitude, lat: c.latitude, m: c.accuracy }).catch(
          () => 'That did not load. Try again.',
        );
        if (n !== ask) return;
        if (no) return sayNo(no);
        nearSay('');
        card.focus({ preventScroll: true });
      },
      (e) => {
        if (n === ask) sayNo(NO[e.code] ?? NO[2]);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  }
  $('#near', find).onclick = near;
  $('#renear').onclick = () => {
    greet = true;
    place();
    $('#near').focus({ preventScroll: true });
    near();
  };
  card.addEventListener('click', (e) => {
    if (e.target.closest('[data-find]')) $('#refind').click();
  });

  place();
  return {
    setTab,
    showCard,
    closeCard,
    open,
    tab: () => tab,
    greetOff: () => {
      greet = false;
      place();
    },
    value: (id, t) => {
      $(`#${id}-v`).textContent = t;
    },
    dates: showDates,
    where: (t, all) => {
      $('#where').textContent = t;
      if (!all && document.activeElement === $('#all')) $('#tabs [aria-current]').focus(); // the button goes away
      $('#all').hidden = !all;
      if (all) $('#all').textContent = all;
    },
  };
}

const NO = {
  1: 'Your location was not shared, and that is fine. Type an address here instead. To use Near me later, allow location for this site in your browser.',
  2: 'Your device could not find its location. Try again, or type an address here.',
  3: 'Finding you took too long. Try again, or type an address here.',
};
export const OUTSIDE = 'You are outside New York City, so there is nothing to show near you. Type a city address here instead.';
export const NEAR_FT = 1000,
  NEAR_WORDS = 'Within 1,000 feet of you, about four short blocks';
const ROUGH_FT = 100; // a reading better than this counts as good
/** 90 meters is "300 feet"; 2 kilometers is "1.3 miles". Rounded up, so it never sounds better than it is. */
const about = (m) => {
  const ft = m / FT_TO_M;
  if (ft <= 1000) return `${Math.ceil(ft / 50) * 50} feet`;
  const mi = (Math.ceil(ft / 528) / 10).toFixed(1);
  return mi === '1.0' ? '1 mile' : `${mi} miles`;
};
/** Does a circle this wide around o reach outside this area? f: that area's shape. */
export const crosses = (o, ft, f) => circle([o.lon, o.lat], ft).some((c) => !areaAt(...c, { features: [f] }));
/** Can this reading say what is next to someone? A phone may share only a rough area, miles wide. */
export const canSay = (o) => o.m / FT_TO_M <= NEAR_FT;
/** The top of every Near me card. */
export const youAre = (o, name, f) => {
  const ft = o.m / FT_TO_M;
  return `<h2>Near you, ${f && ft > ROUGH_FT && crosses(o, ft, f) ? 'probably ' : ''}in ${esc(name)}</h2>${ft > ROUGH_FT ? `<p>Your device gave a rough location. You are somewhere in the blue circle, within about ${about(o.m)} of the dot.</p>` : ''}`;
};
export const TOO_ROUGH =
  '<p>That is too rough to say what is next to you. For that, find an address.</p><button class="go" data-find>Find an address</button>';
export const NOT_KEPT =
  '<p class="small">Your location is not saved and not in the link. The street map did load for this area.</p>';
/** Draw where someone is: a dot, and a circle if the reading is rough. Gives back something to remove it with, like a pin.
 *  It stays in this page's memory. map.you keeps every place found so far out of the link (see spot). */
export function hereAt(map, o) {
  const at = [o.lon, o.lat];
  (map.you ??= []).push(at);
  const el = document.createElement('div'),
    s = map.getSource('you'),
    ft = o.m / FT_TO_M,
    d = fc(
      ft > ROUGH_FT
        ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circle(at, ft)] } }]
        : [],
    );
  el.className = 'you';
  if (s) s.setData(d);
  else {
    map.addSource('you', { type: 'geojson', data: d });
    map.addLayer(
      { id: 'you', type: 'fill', source: 'you', paint: { 'fill-color': '#1d6ff2', 'fill-opacity': 0.12 } },
      map.labels,
    );
    map.addLayer(
      { id: 'you-line', type: 'line', source: 'you', paint: { 'line-color': '#1d6ff2', 'line-width': 2 } },
      map.labels,
    );
  }
  const dot = new ml.Marker({ element: el }).setLngLat(at).addTo(map);
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'You are here');
  return {
    remove: () => {
      dot.remove();
      map.getSource('you').setData(fc([]));
    },
  };
}
/** Move the map to someone, with room for the distance counted, or for the whole circle. On a phone the dot goes in the middle of what the card leaves open. */
export function goHere(map, o) {
  map.stop();
  map.resize();
  const side = isSheet() ? [-20 - edge() / 2, ($('#card').offsetTop - map.getCanvas().clientHeight) / 2] : undefined;
  glide(
    map,
    [o.lon, o.lat],
    map.cameraForBounds(bbox({ coordinates: circle([o.lon, o.lat], Math.max(NEAR_FT, o.m / FT_TO_M)) }), {
      padding: { top: 34, bottom: 34, left: 34, right: 34 + edge() },
      maxZoom: 17,
    })?.zoom ?? 14,
    side,
  );
}

// What says where someone is looking goes after the #. A browser never sends that part to a web server,
// so a tapped address, a drawn shape or a spot on the map is not in our server's logs either.
const AFTER_HASH = ['v', 'pitch', 'bearing', 'card', 'shape'];
const readable = (p) => p.toString().replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%2F/g, '/').replace(/%3B/g, ';');

/** The page's address with these words changed; null takes a word out. */
export function linkWith(ch, href = location.href) {
  const u = new URL(href), after = new URLSearchParams(u.hash.slice(1));
  for (const [k, v] of Object.entries(ch)) {
    const p = AFTER_HASH.includes(k) ? after : u.searchParams;
    if (v == null) p.delete(k);
    else p.set(k, v);
  }
  for (const k of [...after.keys()]) if (!AFTER_HASH.includes(k)) after.delete(k); // '#panel', from the skip link
  const q = readable(u.searchParams), h = readable(after);
  return u.origin + u.pathname + (q && `?${q}`) + (h && `#${h}`);
}
/** Read the address's words, or change them, so the page can be reloaded or sent to someone. */
export function url(ch) {
  if (!ch) return new URLSearchParams([...new URLSearchParams(location.search), ...new URLSearchParams(location.hash.slice(1))]);
  const h = linkWith(ch);
  if (h !== location.href) history.replaceState(null, '', h);
}
/** A month from the address ('2025-03' or a full day) as its place in months, held to the months there are. Anything else gives d. */
export function monthAt(months, v, d, end = false) {
  if (!/^\d{4}-(0[1-9]|1[0-2])\b/.test(v ?? '')) return d;
  const w = v.slice(0, 7),
    j = months.findLastIndex((x) => x <= w);
  return end && j < 0 ? d : Math.max(0, j);
}

/** Bars you can drag across. The Start and End menus do the same by keyboard. */
export function drawBars({ months, vals, a, b, part, unit, onPick, marks = [] }) {
  // part: the last month is not finished
  const el = $('#bars'),
    mx = Math.max(1, ...vals),
    n = vals.length,
    labels = months.map(mon),
    span = (x, y) => (x === y ? labels[x] : `${labels[x]} to ${labels[y]}`),
    top = vals.indexOf(mx);
  const years = [...new Set(months.map((m) => m.slice(0, 4)))]
    .map((y) => [y, months.findIndex((m) => m.startsWith(y)), months.filter((m) => m.startsWith(y)).length])
    .filter((x) => x[2] > 2);
  el.setAttribute('role', 'img');
  el.setAttribute(
    'aria-label',
    `${labels[a]} to ${labels[b]}: ${fmt(sum(vals.slice(a, b + 1)))} ${unit}. Use the Start and End menus to change the dates.${marks.length ? ` Dashed lines mark months when the problem’s name was first or last used: ${marks.map((i) => labels[i]).join(', ')}.` : ''}`,
  );
  el.innerHTML = `<div class="b">${vals.map((v, i) => `<i class="${i >= a && i <= b ? 'on' : ''}${part && i === n - 1 ? ' part' : ''}" style="height:${(v / mx) * 100}%" title="${labels[i]}: ${fmt(v)}"></i>`).join('')}${marks.map((i) => `<u style="left:${((i + 0.5) / n) * 100}%"></u>`).join('')}</div><div class="y">${years.map(([y, i]) => `<span style="left:${(i / n) * 100}%">${y}</span>`).join('')}</div><div class="l"></div>`;
  const tip = $('.l', el),
    rest = () =>
      (tip.textContent = `Drag to pick months.${top < 0 ? '' : ` Most: ${fmt(mx)} in ${labels[top]}.`}${marks.length ? ' Dashed line: name change.' : ''}`);
  rest();
  let d = null;
  const at = (e) => {
    const r = $('.b', el).getBoundingClientRect();
    return Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
  };
  const mark = (x, y) => (
    (tip.textContent = span(Math.min(x, y), Math.max(x, y))),
    [...$('.b', el).querySelectorAll('i')].forEach((c, i) => c.classList.toggle('on', i >= Math.min(x, y) && i <= Math.max(x, y)))
  );
  el.onpointerdown = (e) => {
    d = at(e);
    el.setPointerCapture(e.pointerId);
    mark(d, d);
  };
  el.onpointermove = (e) => {
    if (d !== null) mark(d, at(e));
  };
  el.onpointerup = (e) => {
    if (d === null) return;
    const x = d,
      y = at(e);
    d = null;
    onPick(Math.min(x, y), Math.max(x, y));
  };
  el.onpointercancel = () => {
    d = null;
    mark(a, b);
    rest();
  };
}

// ---- the map
export let ml; // MapLibre, once makeMap() has loaded it
export const FONT = ['Noto Sans Medium'];
/** Start downloading MapLibre and checking basemap assets before data files finish. */
export function preloadMap() {
  loadMapLibre().catch(() => {});
  prepareBasemap();
}
/** Initial pitch, bearing, and optional center/zoom parsed from a link. */
export function linkView(q, up) {
  const deg = (k, d, lo, hi) => {
    const n = parseFloat(q.get(k));
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
  };
  const out = { pitch: up ? deg('pitch', TILT[0], 10, 60) : 0, bearing: deg('bearing', up ? TILT[1] : 0, -180, 180) };
  const v = (q.get('v') ?? '').split('/').map(Number);
  if (v.length === 3 && v[0] >= 8 && v[0] <= 22 && nearNY(v[2], v[1])) {
    out.zoom = v[0];
    out.center = [v[2], v[1]];
  }
  return out;
}
/** The map with BoardStat's own gray street map (map.js). */
export async function makeMap(label, opts = {}) {
  const prep = prepareBasemap();
  ml = await loadMapLibre();
  const { style, failed, base } = await basemapStyle(ml, prep);
  const init = {
    container: 'map',
    style,
    attributionControl: false,
    maxPitch: 60,
    ...(Number.isFinite(opts.pitch) ? { pitch: opts.pitch } : {}),
    ...(Number.isFinite(opts.bearing) ? { bearing: opts.bearing } : {}),
  };
  if (opts.center && Number.isFinite(opts.zoom)) {
    init.center = opts.center;
    init.zoom = opts.zoom;
  } else {
    init.bounds = opts.bounds ?? [[-74.26, 40.49], [-73.69, 40.92]];
    init.fitBoundsOptions = { padding: opts.padding ?? 10, ...(opts.maxZoom ? { maxZoom: opts.maxZoom } : {}) };
  }
  const map = new ml.Map(init);
  map.addControl(new ml.AttributionControl({ compact: true }), 'bottom-left');
  map.getCanvas().setAttribute('aria-label', label);
  if (!failed) map.on('error', (e) => isBasemapError(e, base) && showBasemapError('map'));
  await new Promise((r) => map.once('load', r));
  if (failed) showBasemapError('map');
  map.labels = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  $('#zin').onclick = () => map.zoomIn();
  $('#zout').onclick = () => map.zoomOut();
  return map;
}
export const fc = (features) => ({ type: 'FeatureCollection', features });
export const pt = (c, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties });
export function bbox(g) {
  let b = [180, 90, -180, -90];
  (function w(c) {
    typeof c[0] === 'number'
      ? (b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])])
      : c.forEach(w);
  })(g.coordinates);
  return [
    [b[0], b[1]],
    [b[2], b[3]],
  ];
}
/** Room for whatever floats on the map right now. */
export function pad() {
  const h = $('#hello').hidden ? 0 : $('#hello').offsetHeight;
  return isSheet()
    ? { top: h + 24, left: 14, right: 60 + edge(), bottom: 60 }
    : { top: 110, left: 70, right: 30, bottom: 40 };
}
/** The strip below may have just grown, so fit() and ring() measure the map again before they move it.
 *  map.home: where the map sits until someone moves it. Null while it is still on its way there. */
export const fit = (map, g, o = {}) => {
  map.stop();
  map.resize();
  map.home = null;
  map.once('moveend', () => (map.home = { center: map.getCenter(), zoom: map.getZoom() }));
  map.fitBounds(bbox(g), { padding: pad(), duration: calm ? 0 : 700, pitch: map.getPitch(), bearing: map.getBearing(), ...o });
};
export const TILT = [55, -20]; // how far the 3D button tilts and turns the map
/** Where the map is, for the link, in live SLAM's words: v (zoom/lat/lon), pitch, bearing. Each is null until someone moves, tilts or turns the map. up: the 3D view is on. */
export function spot(map, up, copying) {
  // A link never says the map is within a kilometer of a person (Near me), or of an address someone typed
  // (map.typed) unless they press Copy. Both lists last as long as the page: a place is not less private
  // because its card is closed, or because the map is on its way somewhere else.
  const c = map.getCenter();
  const near = [...(map.you ?? []), ...(copying ? [] : (map.typed ?? []))].some((p) => distanceM(c.lng, c.lat, ...p) < 1000);
  return { ...where(map, up), ...(near && { v: null }) };
}
function where(map, up) {
  const c = map.getCenter(),
    z = map.getZoom(),
    h = map.home,
    p = Math.round(map.getPitch()),
    t = Math.round(map.getBearing()),
    q = h && map.project(h.center),
    o = map.project(c),
    still = !h || (Math.abs(z - h.zoom) < 0.01 && Math.hypot(q.x - o.x, q.y - o.y) < 2);
  return {
    v: still ? null : `${z.toFixed(2)}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}`,
    pitch: up && p !== TILT[0] ? p : null,
    bearing: t !== (up ? TILT[1] : 0) ? t : null,
  };
}
/** Tilt and turn the map as a link says. */
export function turnTo(map, q, up) {
  const deg = (k, d, lo, hi) => {
    const n = parseFloat(q.get(k));
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
  };
  map.jumpTo({ pitch: up ? deg('pitch', TILT[0], 10, 60) : 0, bearing: deg('bearing', up ? TILT[1] : 0, -180, 180) });
}
export const nearNY = (lon, lat) => Math.abs(lat - 40.7) < 1 && Math.abs(lon + 74) < 1;
/** Go where a link's v says, near New York only, as live SLAM. */
export function goTo(map, q) {
  const v = (q.get('v') ?? '').split('/').map(Number);
  if (v.length === 3 && v[0] >= 8 && v[0] <= 22 && nearNY(v[2], v[1])) map.jumpTo({ zoom: v[0], center: [v[2], v[1]] });
}
/** The zoom to give ring() for a card that a link opens: 0 (leave the map still), unless the spot is off this screen. */
export const inView = (map, c) => {
  const q = map.project(c),
    e = map.getCanvas();
  return q.x > 0 && q.y > 0 && q.x < e.clientWidth && q.y < e.clientHeight ? 0 : map.getZoom();
};
/** The nearest thing within a fingertip (or a mouse point). */
export function nearest(map, e, layers) {
  const r = matchMedia('(pointer:coarse)').matches ? 18 : 7,
    { x, y } = e.point,
    on = layers.filter((l) => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
  let best = null,
    bd = Infinity;
  for (const f of map.queryRenderedFeatures(
    [
      [x - r, y - r],
      [x + r, y + r],
    ],
    { layers: on },
  )) {
    const c = f.geometry.type === 'Point' ? f.geometry.coordinates : [f.properties.lon, f.properties.lat],
      q = map.project(c),
      d = (q.x - x) ** 2 + (q.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = f;
      best.at = c;
    }
  }
  return best;
}
/** A ring around the picked thing, kept clear of the card. */
export function ring(map, c, zoom) {
  const s = map.getSource('pick'),
    d = fc(c ? [pt(c, {})] : []);
  if (s) s.setData(d);
  else {
    map.addSource('pick', { type: 'geojson', data: d });
    map.addLayer({
      id: 'pick',
      type: 'circle',
      source: 'pick',
      paint: { 'circle-radius': 13, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#c2410c', 'circle-stroke-width': 4 },
    });
  }
  if (!c) return;
  map.resize();
  if (!zoom) {
    // a tap: leave the map still unless the card covers the picked thing
    const q = map.project(c),
      m = $('#map').getBoundingClientRect(),
      k = $('#card').getBoundingClientRect(),
      x = q.x + m.x,
      y = q.y + m.y;
    if (x < k.left - 16 || x > k.right + 16 || y < k.top - 16 || y > k.bottom + 16) return;
  }
  glide(map, c, Math.max(map.getZoom(), zoom ?? 0));
}
const glide = (map, center, zoom, offset = isSheet() ? [-20 - edge() / 2, -70] : [0, -60]) =>
  map.easeTo({ center, zoom, offset, duration: calm ? 0 : 600 });

/** One box to type in or pick from. options: () => [{ id, label }]. noun: what the options are. */
export function combo({ id, label, placeholder, options, value, onPick, noun = 'place', nouns = `${noun}s` }) {
  const el = document.createElement('div');
  el.className = 'combo';
  el.innerHTML = `<label class="lab" for="${id}">${label}</label><input id="${id}" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-l" autocomplete="off" spellcheck="false" placeholder="${placeholder}"><ul id="${id}-l" role="listbox" aria-label="${label}" hidden></ul><p class="sr" role="status"></p>`;
  const q = $('input', el),
    ul = $('ul', el),
    say = $('.sr', el),
    clean = (t) =>
      t
        .toLowerCase()
        .replace(/community (board|district)/g, 'cd')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
  let list = [],
    act = -1,
    now = value ?? '';
  q.value = now;
  // the best matches first: a whole word that is the same ("7"), then a word that starts the same, then anywhere
  const find = (t) => {
    const w = clean(t).split(' ').filter(Boolean),
      all = options();
    if (!w.length) return all;
    const rank = (o) => {
      if (String(o.id).toLowerCase() === w.join('')) return 0; // the City's own number: 306 is Brooklyn CD 6
      const h = clean(o.label).split(' '),
        j = h.join(' ');
      return w.every((x) => h.includes(x))
        ? 0
        : w.every((x) => h.some((y) => y.startsWith(x)))
          ? 1
          : w.every((x) => j.includes(x))
            ? 2
            : 9;
    };
    return all
      .map((o) => [rank(o), o])
      .filter((x) => x[0] < 9)
      .sort((x, y) => x[0] - y[0])
      .map((x) => x[1]);
  };
  const draw = (open) => {
    ul.hidden = !open;
    q.setAttribute('aria-expanded', open);
    ul.innerHTML = open
      ? list
          .slice(0, 300)
          .map(
            (o, i) =>
              `<li role="option" id="${id}-${i}" aria-selected="${i === act}">${esc(o.label)}</li>`,
          )
          .join('') || '<li role="option" aria-disabled="true" aria-selected="false">Nothing matches.</li>'
      : '';
    if (open && list.length > 300)
      ul.insertAdjacentHTML(
        'beforeend',
        '<li role="option" aria-disabled="true" aria-selected="false">Keep typing to see the rest.</li>',
      );
    act >= 0 && open
      ? (q.setAttribute('aria-activedescendant', `${id}-${act}`), $(`#${id}-${act}`, ul).scrollIntoView({ block: 'nearest' }))
      : q.removeAttribute('aria-activedescendant');
  };
  const show = (t) => {
      list = find(t);
      act = -1;
      draw(true);
      ul.scrollTop = 0;
      ul.scrollIntoView({ block: 'nearest' });
      el.scrollIntoView({ block: 'nearest' });
      say.textContent = `${list.length} ${list.length === 1 ? noun : nouns}`;
    },
    shut = () => {
      draw(false);
      say.textContent = '';
      q.value = now;
    },
    take = (o) => {
      now = value === undefined ? '' : o.label;
      shut();
      onPick(o.id);
    };
  q.onfocus = () => q.select();
  q.onclick = () => {
    if (ul.hidden) show('');
  };
  q.oninput = () => show(q.value);
  q.onblur = shut;
  q.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (ul.hidden) show('');
      act = nextActive(e.key, act, Math.min(300, list.length));
      draw(true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = !ul.hidden && (list[act] ?? (q.value.trim() && list[0]));
      if (o) take(o);
    } else if (e.key === 'Escape' && !ul.hidden) {
      e.preventDefault();
      shut();
    }
  };
  ul.onpointerdown = (e) => e.preventDefault();
  ul.onclick = (e) => {
    const li = e.target.closest('li[id]');
    if (li) take(list[+li.id.slice(id.length + 1)]);
  };
  return el;
}

/** A combo that takes several: each pick becomes a button that takes it out again. set(list) shows a new list. */
export function chooseMany({ box, id, label, noun, nouns = `${noun}s`, options, onChange }) {
  let picked = [];
  const chips = document.createElement('div');
  chips.className = 'chips';
  const change = (list, back) => {
    set(list);
    onChange(list);
    if (back) $('input', box).focus({ preventScroll: true });
  };
  function set(list) {
    picked = list;
    chips.innerHTML = list.map((x, i) => `<button type="button" data-i="${i}" aria-label="Remove ${noun} ${esc(x)}">${esc(x)} <span aria-hidden="true">×</span></button>`).join('');
  }
  chips.onclick = (e) => {
    const b = e.target.closest('button');
    if (b) change(picked.filter((_, i) => i !== +b.dataset.i), true);
  };
  const el = combo({ id, label, noun, nouns, placeholder: `All ${nouns}. Type or pick`, options: () => options().filter((x) => !picked.includes(x)).map((x) => ({ id: x, label: x })), onPick: (x) => change([...picked, x]) });
  box.append(el, chips);
  return { set };
}
