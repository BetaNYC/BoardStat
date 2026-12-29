// What the tabs' buttons and menus do.
import { $ } from '../ui/dom.js';
import { LISTS, redraw, setMonth, STEP } from './report.js';
import { M, off } from '../state/pick.js';
import { asOf, I0, LAST, ms, SET, YEARS, yr } from '../state/list.js';
import { bigCsv, rest } from './requests.js';
import { every, setDates } from '../ui/filters.js';
import { map } from '../layers/map.js';
import { openPile } from '../ui/cards.js';
import { page, PG, sortBy } from './page.js';
import { refresh } from '../load.js';
import { saveCsv, slug } from './csv.js';
import { bar } from '../state/link.js';
import { step } from '../ui/steps.js';
import { ui } from '../ui/page.js';
import { url } from '../state/url.js';
import { view } from '../state/state.js';

PG.addEventListener('change', (e) => {
  if (e.target.id === 'rm' || e.target.id === 'ry') setMonth(e);
});
PG.addEventListener('click', (e) => {
  if (e.target.closest('a.jump')) {
    e.preventDefault(); // a new # would be a step, and would take the place and the card out of the link
    $('#lnew').scrollIntoView();
    return $('#lnew').focus({ preventScroll: true });
  }
  const x = e.target.closest('button');
  if (!x) return;
  if (x.closest('th')) return sortBy(x);
  const d = x.dataset,
    taps = ui.taps(); // someone who has gone back since does not want what this does last
  if (d.every) return every(true);
  if (d.big) {
    PG.focus({ preventScroll: true }); // the button goes away
    return view.older[d.big]?.go?.();
  }
  if ('y' in d) return setDates(I0, LAST);
  if (x.id === 'prt') return print();
  if (x.id === 'more') {
    const s = PG.scrollTop;
    view.more += 60;
    page('requests');
    PG.scrollTop = s;
    PG.querySelectorAll('.rows button')[view.more - 60]?.focus({ preventScroll: true }); // the first new one
    return;
  }
  if (x.id === 'csv') return void bigCsv((t) => $('#csvsay') && ($('#csvsay').innerHTML = t));
  if ('alladdr' in d) {
    step();
    view.only = null;
    bar();
    page('requests');
    return PG.focus({ preventScroll: true });
  }
  if ('rest' in d) {
    rest.go?.();
    rest.go = null;
    x.remove();
    return PG.focus({ preventScroll: true });
  }
  if (x.id === 'mcsv')
    return saveCsv(`boardstat-monthly-${slug()}-${ms[view.reportMonth]}.csv`, [
      ['list', 'date_opened', 'problem', 'description', 'agency', 'status', 'status_as_of', 'address', 'source'],
      ...Object.values(LISTS).flatMap((l) =>
        l.rows.map((r) => [
          l.title,
          r.date,
          r.problem,
          r.desc,
          r.agency,
          r.status,
          asOf(YEARS.find((y) => y.year === yr(view.reportMonth))),
          r.address,
          `NYC 311 service requests, NYC Open Data ${SET}. Modified by BetaNYC. Not an official City report.`,
        ]),
      ),
    ]);
  if (d.more) {
    LISTS[d.more].shown += STEP;
    return redraw(d.more, '[data-more]');
  }
  if (d.rep) {
    if (view.yearly === (d.rep === 'year')) return; // it is on already
    step();
    view.yearly = d.rep === 'year';
    url({ report: view.yearly ? 'year' : null });
    return refresh().then(() => taps === ui.taps() && $(`[data-rep=${d.rep}]`)?.focus({ preventScroll: true }));
  }
  if (d.p) {
    step(); // before the filters change, so Back finds this page as it was
    view.probs = [d.p];
    if (d.t) {
      view.descs = [d.t];
      view.descEx = false;
    }
    ui.closeCard();
    ui.setTab('map', false);
    map.getCanvas().focus({ preventScroll: true });
    return;
  }
  if (d.a) {
    const key = M().addr[+d.a][3];
    if ('fix' in d) {
      view.m0 = I0;
      view.m1 = LAST;
      view.dayFrom = view.dayTo = view.others = null;
      view.probs = [];
      view.descs = [];
      view.status = '';
      off.clear();
    }
    ui.setTab('map');
    refresh().then(() =>
      requestAnimationFrame(() => {
        if (taps !== ui.taps()) return;
        map.resize();
        const i = view.piles.findIndex((p) => p.at[3] === key);
        if (i < 0) return;
        openPile(i, 16.5);
        $('#card').focus();
      }),
    );
  }
});
