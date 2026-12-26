// The 3D columns: one disk for each request, one size on the screen whatever the zoom, with number tags on the tallest.
import * as DB from '../data311.js';
import { $, calm, fmt } from '../ui/dom.js';
import { M } from '../state/pick.js';
import { TILT } from '../state/url.js';
import { an, KN } from '../state/list.js';
import { bar } from '../state/link.js';
import { chipView, GCOL } from '../piles.js';
import { columnLayer, diskSize, tooTall as isTooTall } from '../core/columns.js';
import { fade, NEAR } from './areas.js';
import { map } from './map.js';
import { openPile } from '../ui/cards.js';
import { view } from '../state/state.js';

export let TW; // set by add
export function add() {
  TW = towers(map, {
    colors: GCOL,
    name: (i) => `${fmt(view.piles[i].n)} requests at ${view.piles[i].at[0]}`,
    open: (i) => M() && openPile(i),
    pressed: () => {
      columns();
      bar();
    },
  });
  map.addLayer(TW.layer);
  map.on('zoom', () => {
    const k = $('#ramp');
    if (k && view.tall !== '3d' && k.hidden === map.getZoom() < NEAR - 0.2) columns();
  });
  map.on('pitch', columns);
  $('#tilt').onclick = () => {
    const up = map.getPitch() < 10;
    map.easeTo({ pitch: up ? TILT[0] : 0, bearing: up ? TILT[1] : 0, duration: calm ? 0 : 900 });
  };
}
export function columns() {
  view.tall = chipView(map.getPitch(), view.tall);
  const up = view.tall === '3d',
    far = map.getZoom() < NEAR - 0.2;
  $('#tilt').setAttribute('aria-pressed', up);
  if (up !== view.wasUp) {
    view.wasUp = up;
    bar();
  }
  if (up && view.built !== view.piles) {
    // Each column lists its colors from the bottom up, as [color, how many]. A borough is seen from far away, where only
    // the tops show, so there its main agency goes on top.
    const runsOf = (c) => {
      const runs = c.map((n, color) => [color, n]).filter((r) => r[1]);
      if (view.kind === 'boro') runs.push(...runs.splice(runs.findIndex((r) => r[1] === Math.max(...c)), 1));
      return runs;
    };
    TW.set(view.piles.map((p, i) => ({ lon: p.x, lat: p.y, n: p.n, runs: runsOf(p.c), i })));
    view.built = view.piles;
  }
  // Make room for the tallest column once for each area, not again when more months or a filter come in.
  if (!up) view.fitted = null;
  const fit = up && view.ready && view.piles.length > 0 && view.fitted !== view.kind + view.id;
  if (fit) view.fitted = view.kind + view.id;
  TW.show(up, fit);
  for (const l of ['q', 'q-n']) map.setLayoutProperty(l, 'visibility', up ? 'none' : 'visible');
  map.setPaintProperty('cd', 'fill-opacity', view.shaded && !up ? fade(0.72) : 0); // no shading in 3D, only outlines
  const w = $('#what');
  if (w) w.textContent = `${up ? TW.words('request') : 'One circle is one address. Bigger is more.'}${view.rows ? '' : ` Only addresses with ${DB.atLeast()} or more requests in a year.`}`;
  const k = $('#ramp');
  if (k) {
    k.hidden = up || !far;
    $('#toofar').hidden = up || far;
  }
  if ($('#noshade')) $('#noshade').hidden = up;
  if ($('#tap')) $('#tap').textContent = `Tap ${view.kind === 'city' ? 'a district' : an(KN[view.kind])}${up && (view.kind !== 'boro' || DB.canBusy()) ? ' to see its columns' : ''}.`;
}

// ---- what goes around the columns: the tags, and the button that swaps whole towers for big disks
const TAGS = 5;

/** colors: one per kind of disk. name(i): what a tag says to a screen reader. open(i): a tag was tapped. pressed(): the button was.
 *  The columns go in with set([{ lon, lat, n, runs, i }]): i is its place in the list. Add .layer to the map. */
function towers(map, { colors, name, open, pressed }) {
  let list = [],
    tops = [],
    up = false,
    sq = 1,
    sqAt = 0,
    now = null; // a disk's size in the last frame, for the tests
  const canvas = map.getCanvas();
  // T.whole squeezes every disk alike until the tallest column fits. sq slides from 0, big disks, to 1, squeezed.
  const layer = columnLayer({
    id: 'discs',
    colors,
    size: (most, h) => {
      const t = performance.now(),
        dt = Math.min(50, t - sqAt),
        to = T.whole ? 1 : 0;
      sqAt = t;
      if (sq !== to) {
        sq = calm ? to : T.whole ? Math.min(1, sq + dt / 600) : Math.max(0, sq - dt / 600);
        map.triggerRepaint();
      }
      return (now = diskSize(most, h, sq));
    },
  });
  const T = {
    whole: true,
    layer,
    /** The place in the list of the column at a point of the screen, or -1. */
    hit: (x, y, slop) => layer.hit(x, y, slop)?.i ?? -1,
    /** For the browser tests. */
    probe: { last: () => ({ px: now }), drawn: () => (up ? list.length : 0), count: () => list.length, disks: () => list.reduce((s, c) => s + c.runs.reduce((t, r) => t + r[1], 0), 0) },
    set(l) {
      list = l;
      layer.set(l);
      tops = l
        .map((p, i) => i)
        .filter((i) => l[i].n > 50)
        .sort((x, y) => l[y].n - l[x].n)
        .slice(0, 60);
    },
    /** Call when the map stands up or lies flat, and after set(). fit: make room for the tallest column. */
    show(on, fit) {
      up = on;
      map.setLayoutProperty('discs', 'visibility', on ? 'visible' : 'none');
      button.hidden = !(on && tooTall());
      button.textContent = T.whole ? 'See big disks' : 'See whole towers';
      if (on && fit && T.whole) toTower();
    },
    words: (one) =>
      `One disk is one ${one}. ${T.whole && tooTall() ? 'Disks are squeezed so the tallest column fits.' : '↑ means the column goes on past the screen.'}`,
  };
  const tooTall = () => isTooTall(layer.most, canvas.clientHeight);
  const button = $('#tower');
  map.on('resize', () => T.show(up));
  button.onclick = () => {
    T.whole = !T.whole;
    T.show(up);
    pressed();
    map.triggerRepaint();
    if (T.whole) toTower(true);
  };
  /** Move the map only as far as needed to show the tallest column, foot to top. go: also when it stands off the screen;
   *  without it, someone looking at one block stays there. */
  function toTower(go) {
    if (map.isMoving()) return void map.once('moveend', () => T.whole && toTower(go));
    if (!up || !tooTall()) return;
    const p = list.find((x) => x.n === layer.most),
      W = canvas.clientWidth,
      H = canvas.clientHeight,
      m = $('#map').getBoundingClientRect(),
      hd = $('#head').getBoundingClientRect(),
      q = map.project([p.lon, p.lat]),
      side = W / 4; // clear of the zoom buttons, as tall columns lean outward
    if (!go && (q.x < 0 || q.x > W || q.y < 0 || q.y > H)) return;
    const x = Math.max(side, Math.min(W - side, q.x)),
      y = Math.max(Math.max(0, hd.bottom - m.top) + 36 + 0.33 * H, Math.min(H - 70, q.y));
    if (Math.hypot(x - q.x, y - q.y) > 2)
      map.easeTo({ center: [p.lon, p.lat], offset: [x - W / 2, y - H / 2], duration: calm ? 0 : 600 });
  }
  // A tag sits at its column's top, or at the top edge of the map (with ↑) when the column goes on past it.
  const tags = Array.from({ length: TAGS }, () => {
    const t = document.createElement('button');
    t.className = 'tag';
    t.hidden = true;
    t.onclick = () => open(t.i);
    $('#map').append(t);
    return t;
  });
  map.on('render', () => {
    const W = canvas.clientWidth,
      H = canvas.clientHeight,
      m = $('#map').getBoundingClientRect(),
      hd = $('#head').getBoundingClientRect(),
      tb = $('#tools').getBoundingClientRect(),
      put = [];
    let k = 0;
    if (up)
      for (const i of tops) {
        if (k === TAGS) break;
        const at = layer.ends(list[i]);
        if (!at) continue;
        const { foot: f, top: t } = at;
        if (f[1] < 0 || f[0] < -40 || f[0] > W + 40) continue;
        const [fx, fy] = f,
          [tx, ty] = t,
          xAt = (y) => fx + ((tx - fx) * (fy - y)) / Math.max(1, fy - ty);
        let y = Math.max(16, ty - 12),
          x = xAt(y); // below the title box, when the column runs behind it
        if (y < hd.bottom - m.top + 16 && x > hd.left - m.left - 40 && x < hd.right - m.left + 40)
          x = xAt((y = hd.bottom - m.top + 16));
        const past = y > ty;
        if (tb.left - m.left - 40 < x && x < tb.right - m.left + 40 && tb.top - m.top - 16 < y && y < tb.bottom - m.top + 16)
          continue;
        if (y > H - 20 || y > fy || x < 24 || x > W - 24 || put.some(([a, b]) => Math.abs(a - x) < 58 && Math.abs(b - y) < 30))
          continue;
        put.push([x, y]);
        const el = tags[k++],
          w = fmt(list[i].n) + (past ? ' ↑' : '');
        el.hidden = false;
        if (el.textContent !== w || el.of !== list[i]) {
          el.i = i;
          el.of = list[i];
          el.textContent = w;
          el.setAttribute('aria-label', name(i));
        }
        el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
      }
    for (; k < TAGS; k++) tags[k].hidden = true;
  });
  return T;
}
