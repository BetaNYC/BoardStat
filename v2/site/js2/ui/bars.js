// The monthly bars.
import { $, fmt, mon, sum } from './dom.js';

/** Bars you can drag across. The Start and End menus do the same by keyboard. */
export function drawBars({ months, vals, a, b, part, unit, onPick, marks = [] }) {
  // part: the last month is not finished
  const el = $('#bars'),
    mx = Math.max(1, ...vals),
    n = vals.length,
    labels = months.map(mon),
    span = (x, y) => (x === y ? labels[x] : `${labels[x]} to ${labels[y]}`),
    top = vals.indexOf(mx);
  el.classList.remove('old');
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
