// The filters in the panel: problems, descriptions, status, agencies and dates.
import * as DB from '../data311.js';
import { $, esc, fmt } from './dom.js';
import { GCOL, GROUP_AGENCIES, GROUP_LABELS, groupOf, OTHER } from '../piles.js';
import { I0, LAST, ms, THROUGH, YEARS } from '../state/list.js';
import { NOT_CLOSED } from '../filterstate.js';
import { agencyWord, takeDays } from '../state/link.js';
import { announce, progress } from './total.js';
import { by, ixHere, none } from '../state/count.js';
import { chooseMany } from './combo.js';
import { firstDay, full, lastDay, off, wide, X, yearsPicked } from '../state/pick.js';
import { monthAt } from '../state/url.js';
import { refresh } from '../load.js';
import { ui } from './page.js';
import { view } from '../state/state.js';

/** Make the panel's boxes match the filters. */
function showFilters() {
  problemBox.set(view.probs);
  descBox.set(view.descs);
  $('#descx').checked = view.descEx;
  $('#descx').closest('label').hidden = !view.descs.length;
  for (const c of document.querySelectorAll('[data-g]')) c.checked = !off.has(+c.dataset.g);
  const names = new Map(X()?.agencies);
  agencyBox.set((view.named || view.others) && !none() ? agencyWord().split('|').map((g) => (names.get(g) ? `${g}: ${names.get(g)}` : g)) : []);
  $(`[data-l="${OTHER}"]`).textContent = view.others ? `Only ${[...view.others].join(', ')}` : GROUP_LABELS[OTHER];
}

const problemBox = chooseMany({
  box: $('#prob'),
  id: 'problem',
  label: 'Problem',
  noun: 'problem',
  options: () => (view.rows ? view.rows.problems : X() ? by(ixHere(0, ms.length - 1, 1), 'p', view.split).map(([p]) => view.split.problems[p]) : view.top.map((r) => r.p)),
  onChange: (list) => {
    view.probs = list;
    ui.closeCard();
    refresh();
  },
});
const descBox = chooseMany({
  box: $('#desc'),
  id: 'description',
  label: 'Description',
  noun: 'description',
  // the descriptions used for the picked problems, most used first
  options: () => {
    const d = X(),
      t = new Set(view.probs.map((p) => d.problems.indexOf(p)));
    return by(ixHere(0, ms.length - 1, 1).filter((i) => !t.size || t.has(d.p[i])), 't', d).map(([x]) => d.desc[x] || '(none)');
  },
  onChange: (list) => {
    view.descs = list;
    pickedNew();
  },
});
// "DOE: Department of Education". Only some places have the full names, so the code alone is enough.
const agencyBox = chooseMany({
  box: $('#byname'),
  id: 'agency',
  label: 'One agency by name',
  noun: 'agency',
  nouns: 'agencies',
  options: () => X().agencies.map(([g, n]) => (n ? `${g}: ${n}` : g)).sort(),
  onChange: (list) => {
    const codes = list.map((x) => x.split(':')[0]);
    off.clear();
    view.others = null;
    view.named = codes.length > 0;
    if (codes.length) {
      GROUP_AGENCIES.forEach((c, i) => codes.includes(c) || off.add(i));
      const rest = codes.filter((c) => groupOf(c) === OTHER);
      rest.length ? (view.others = new Set(rest)) : off.add(OTHER);
    }
    pickedNew();
  },
});
/** A filter changed that needs no new data. */
const pickedNew = () => {
  ui.closeCard();
  showFilters();
  refresh(); // not render(): without a status, the year before can be compared, and may not be loaded yet
};
$('#descx').onchange = (e) => {
  view.descEx = e.target.checked;
  pickedNew();
};
$('#status').onchange = (e) => {
  view.status = e.target.value;
  pickedNew();
};
export const setDates = (x, y) => {
  view.m0 = x;
  view.m1 = y;
  view.dayFrom = view.dayTo = null; // the menus and the chart pick whole months
  ui.closeCard();
  refresh();
};
const D0 = $('#day0'),
  D1 = $('#day1');
export function showDays() {
  D0.min = D1.min = YEARS[0].first_day;
  D0.max = D1.max = THROUGH;
  D0.value = firstDay();
  D1.value = lastDay() < THROUGH ? lastDay() : THROUGH;
  $('#exactly').hidden = !full();
}
D0.onchange = D1.onchange = (ev) => {
  let s = D0.value,
    e = D1.value;
  if (!D0.validity.valid || !D1.validity.valid || !s || !e) return; // still typing, or outside the data
  if (s > e) ev.target === D0 ? (e = s) : (s = e); // the other end follows, as the menus do
  takeDays(s, e, monthAt(ms, s, view.m0), monthAt(ms, e, view.m1, true));
  ui.closeCard();
  refresh();
};
$('#y12').onclick = () => setDates(I0, LAST);
export const every = (on) => {
  off.clear();
  view.others = null;
  view.named = false;
  if (!on) GCOL.forEach((_, i) => off.add(i));
  pickedNew();
};
$('#ag').addEventListener('click', (e) => {
  const x = e.target.closest('[data-every]');
  if (x) every(x.dataset.every === '1');
});
$('#ag').addEventListener('change', (e) => {
  const g = +e.target.dataset.g;
  e.target.checked ? off.delete(g) : off.add(g);
  if (g === OTHER) view.others = null;
  view.named = false;
  pickedNew();
});
/** Description, status and agency: shown once there is something to pick from. */
const SMALLER = $('#broad').textContent;
export function kindBox() {
  const d = X(),
    st = d ? [...new Set(['Closed', ...d.status, view.status])].filter((x) => x && x !== NOT_CLOSED) : []; // a link's own status stays, even with no request here
  $('#status').innerHTML = `<option value="">Any status</option><option value="${NOT_CLOSED}">Not yet closed</option>${st.map((x) => `<option>${esc(x)}</option>`).join('')}`;
  $('#status').value = view.status;
  $('#fine').hidden = !d;
  $('#broad').hidden = !!d;
  $('#broad').innerHTML = wide() ? 'Loading description, status and agency… <span class="loading"></span>' : SMALLER;
  showFilters();
  if (d === view.split && d) agencyCounts(ixHere(view.m0, view.m1, 'agency'), view.split);
}
/** A borough or the city: read what there is to pick from when "Filter by kind" is open, after the map. */
export async function choices() {
  if (!wide() || X() || !$('#kinds').open) return;
  const n = view.turn;
  kindBox();
  try {
    view.split = await DB.loadSplit(yearsPicked(), ms, progress(n));
  } catch (e) {
    console.info(e.message);
    if (n === view.turn) $('#broad').innerHTML = 'Description, status and agency did not load. <button type="button" class="go" data-again>Try again</button>';
    return;
  }
  if (n !== view.turn) return; // the newer turn asks for itself
  kindBox();
  if ($('#kinds').contains(document.activeElement)) announce('Description, status and agency are ready.');
}
$('#kinds').addEventListener('toggle', () => view.shown && view.shown === view.turn && choices()); // while something loads, render() does it after
/** How many requests each agency group has, beside its box. */
export function agencyCounts(l, d) {
  const per = Array(GCOL.length).fill(0);
  for (const [g, n] of by(l, 'g', d)) {
    const c = d.agencies[g][0],
      k = groupOf(c);
    if (k !== OTHER || !view.others || view.others.has(c)) per[k] += n; // "Only TLC" counts only TLC
  }
  document.querySelectorAll('[data-n]').forEach((el) => (el.textContent = fmt(per[+el.dataset.n])));
}
