// What goes around the 3D columns: number tags on the tallest, and the button that swaps whole towers for big disks.
import { columnLayer } from './columns.js';
import { $, fmt, calm, ml } from './mapshell.js';
const TAGS = 5;

/** colors: one per kind of disk. name(i): what a tag says to a screen reader. open(i): a tag was tapped. pressed(): the button was.
 *  The columns go in with set([{ x, y, n, c }]), where c is one color number per disk, bottom first. Add .layer to the map. */
export function towers(map, { colors, name, open, pressed }) {
  let list = [],
    big = 0,
    tops = [],
    up = false,
    sq = 1,
    sqAt = 0;
  const canvas = map.getCanvas(),
    disk = (h) => Math.min(5, Math.max(2.5, h / 160));
  // T.whole squeezes every disk alike until the tallest column (big) is 0.3 of the map's height. sq slides from 0, big disks, to 1, squeezed.
  const layer = columnLayer(ml, 'discs', colors, () => {
    const h = canvas.clientHeight,
      step = disk(h),
      t = performance.now(),
      dt = Math.min(50, t - sqAt),
      to = T.whole ? 1 : 0;
    sqAt = t;
    if (sq !== to) {
      sq = calm ? to : T.whole ? Math.min(1, sq + dt / 600) : Math.max(0, sq - dt / 600);
      map.triggerRepaint();
    }
    return {
      r: Math.min(7, Math.max(5, h / 110)),
      step: step * Math.min(1, (0.3 * h) / (big * step || 1)) ** (sq * sq * (3 - 2 * sq)),
    };
  });
  const T = {
    whole: true,
    layer,
    hit: layer.hit,
    set(l) {
      list = l;
      layer.set(l);
      big = l.reduce((m, p) => Math.max(m, p.n), 0);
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
  const tooTall = () => {
    const h = canvas.clientHeight;
    return big * disk(h) > 0.3 * h;
  };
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
    const p = list.find((x) => x.n === big),
      W = canvas.clientWidth,
      H = canvas.clientHeight,
      m = $('#map').getBoundingClientRect(),
      hd = $('#head').getBoundingClientRect(),
      q = map.project([p.x, p.y]),
      side = W / 4; // clear of the zoom buttons, as tall columns lean outward
    if (!go && (q.x < 0 || q.x > W || q.y < 0 || q.y > H)) return;
    const x = Math.max(side, Math.min(W - side, q.x)),
      y = Math.max(Math.max(0, hd.bottom - m.top) + 36 + 0.33 * H, Math.min(H - 70, q.y));
    if (Math.hypot(x - q.x, y - q.y) > 2)
      map.easeTo({ center: [p.x, p.y], offset: [x - W / 2, y - H / 2], duration: calm ? 0 : 600 });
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
    if (up && layer.last())
      for (const i of tops) {
        if (k === TAGS) break;
        const [f, t] = layer.ends(i);
        if (!f || f[1] < 0 || f[0] < -40 || f[0] > W + 40) continue;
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
