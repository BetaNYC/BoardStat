// The shape of the map page: tabs, search, the panel, the card, the bottom strip and the dates.
import {
  autocompleteUrl, countMessage, DEBOUNCE_MS, FETCH_OPTS, nextActive, searchUrl, shouldQuery, toSuggestions,
} from '../addresssearch.js';
import { $, chartRoom, esc, mon, roomy, sheet } from './dom.js';
import { findMe } from '../core/near.js';
import { NO } from './near.js';
import { streets } from '../data/parts.js';
import { url } from '../state/url.js';

/**
 * Run the page. tabs: { id: does it use the panel? }. months: every 'YYYY-MM' in the data, in order.
 * onNear({ lon, lat, m }) shows what is close to where someone is; m is the device's doubt in meters. It
 * gives back words if it could not. onAsk() comes first, when someone starts to look up an address or taps Near me.
 */
export function shell({ tabs, hint, months, onDates, onStep, onTab, onAll, onFind, onNear, onAsk, places }) {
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

  const linked = () => url().get('tab') ?? 'map'; // the link knows the tab before the page has opened it
  /** Show a tab. step: it is a new step in the browser's history, so Back returns to the tab before it. */
  function setTab(t, step = t !== linked()) {
    if (step) {
      onStep();
      url({ tab: t === 'map' ? null : t });
    }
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
    return onTab(t);
  }
  let taps = 0; // how often someone picked another tab: what was asked before the last one must not change it
  $('#tabs').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.t !== linked()) taps++;
    else if (b.dataset.t !== tab) return; // it is on its way already, and a second load would stop the first
    setTab(b.dataset.t);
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
    if (!o.id) onAsk();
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
    if (shouldQuery(q.value) && !byName(q.value).length) onAsk(); // not the name of an area. Now, not after the wait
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
      onAsk();
      clearTimeout(timer);
      const id = ++turn;
      try {
        const [s] = toSuggestions(await (await fetch(searchUrl(q.value), FETCH_OPTS)).json());
        if (id !== turn) return;
        s ? pick(s) : (hintP.textContent = `No New York City address found for “${q.value.trim()}”.`);
      } catch {
        if (id === turn) hintP.textContent = 'Address search is not answering. Try again soon.';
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
    onAsk();
    nearSay('Finding you…');
    streets.stop(); // the streets around someone would say about where they are, and we say their location is not saved
    let me;
    try {
      me = await findMe();
    } catch (e) {
      if (n === ask) sayNo(NO[e.code] ?? NO[2]);
      return;
    }
    if (n !== ask) return;
    const no = await onNear(me).catch(() => 'That did not load. Try again.');
    if (n !== ask) return;
    if (no) return sayNo(no);
    nearSay('');
    card.focus({ preventScroll: true });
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
    taps: () => taps,
    /** Someone went back or forward: like a tap on a tab, what was asked before it must not change the page. */
    left: () => {
      taps++;
      ask++;
      turn++;
      clearTimeout(timer);
      clear();
      nearSay('');
    },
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
