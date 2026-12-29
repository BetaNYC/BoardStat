// Picking an area: the boundary buttons, the box under them, and moving the map there.
import { $, isSheet } from './dom.js';
import { allCity } from '../data/first.js';
import { an, GEO, KN, label, lines } from '../state/list.js';
import { areaCard } from './cards.js';
import { bar, copyLink } from '../state/link.js';
import { canDot, nm, picked, shape } from '../state/pick.js';
import { combo } from './combo.js';
import { map, mapThere } from '../layers/map.js';
import { blank, failed } from './total.js';
import { fc, fit, typed } from '../layers/tools.js';
import { early, refresh } from '../load.js';
import { startPen, stopPen } from './draw.js';
import { toText, touches } from '../shapes.js';
import { ui } from './page.js';
import { view } from '../state/state.js';

export const toArea = (o) =>
  fit(
    map,
    view.drawn ? { coordinates: [view.drawn.ring] } : view.id === null ? allCity : GEO[view.kind].features.find((f) => f.properties.id === view.id).geometry,
    { ...(view.drawn && { maxZoom: 17 }), ...o },
  );
export async function setArea(k, i = null, zoom = true, showAreaCard = zoom) {
  if (!map) {
    view.kind = k;
    view.id = i;
    chooser();
    ui.where(nm(), picked() && 'All of NYC');
    early();
    await mapThere;
    if (view.kind !== k || view.id !== i) return; // someone has picked another place since
    view.kind = 'city'; // nothing is on the map yet
    view.id = null;
  }
  const n = ++view.turn;
  stopPen();
  ui.closeCard();
  view.pin?.remove();
  view.pin = null;
  const same = k === view.kind;
  if (shape()) for (const p of [map.getCenter().toArray(), ...(view.drawn?.ring ?? [])]) typed.add(...p); // where someone drew stays out of the link after they leave it
  view.kind = k;
  view.id = i;
  view.drawn = null;
  view.rows = null;
  view.sets = [];
  view.spec = view.first && view.first.k === k && view.first.i === i ? view.first.spec : null;
  view.older = {};
  view.more = 60;
  view.deep = view.only = null;
  bar();
  if (i !== null || k !== 'city') ui.greetOff();
  chooser(same && i !== null);
  ui.where(nm(), picked() && 'All of NYC');
  map.getSource('shape').setData(fc([]));
  $('#total').textContent = $('#now').textContent = 'Loading…'; // from here on, the name is the new place's
  blank();
  if (!shape()) {
    let g;
    try {
      g = await lines(k === 'city' ? 'cd' : k);
    } catch (e) {
      return failed(n, e);
    }
    if (view.kind !== k || view.id !== i) return;
    map.getSource('cd').setData(g); // even when the dates or a filter have changed since: the area is still this one
  }
  if (view.kind !== k || view.id !== i) return;
  if (zoom && !shape()) toArea();
  if (n !== view.turn) return;
  await refresh();
  if (n + 1 === view.turn && i !== null && !view.rows && view.loadedFor && showAreaCard && ui.tab() === 'map' && !(isSheet() && canDot())) ui.showCard(areaCard()); // on a phone the card would hide a borough's dots, and the strip has the total
}
const say = (t) => {
  const el = $('#picksay');
  if (el) el.textContent = t;
  if ($('#panel').hidden) ui.showCard(`<p>${t}</p>`);
};
function chooser(keep) {
  // the box under the boundary buttons: type a name, or pick from the list
  document.querySelectorAll('[data-kind]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.kind === view.kind));
  ui.value('bound', view.kind === 'city' ? KN.city : picked() ? nm() : `Pick ${an(KN[view.kind])}`);
  const box = $('#choose');
  if (keep && box.contains(document.activeElement)) return;
  box.replaceChildren();
  if (view.kind === 'city') return;
  if (view.kind === 'draw') {
    box.innerHTML = `<p id="picksay" role="status">${view.drawn ? 'Showing requests inside your shape.' : ''}</p><button class="go" data-pen>${view.drawn ? 'Draw again' : 'Start drawing'}</button>${view.drawn ? '<button class="go" data-copy>Copy a link to this shape</button><p class="small">Your shape stays out of the page address until you copy a link.</p>' : ''}`;
    return;
  }
  const fs = GEO[view.kind]?.features;
  if (!fs) return lines(view.kind).then(() => chooser(), () => {}); // setArea says so
  box.append(
    combo({
      id: 'area',
      label: `Type or pick ${an(KN[view.kind])}`,
      placeholder: 'Type a name or number, or pick',
      value: view.id === null ? '' : nm(),
      options: () =>
        fs
          .map((f) => ({ id: f.properties.id, label: label(view.kind, f.properties.id) }))
          .sort((x, y) => (view.kind === 'nta' ? x.label.localeCompare(y.label) : 0)),
      onPick: (i) => setArea(view.kind, i),
    }),
  );
}
$('#bound').addEventListener('click', (e) => {
  const x = e.target.closest('button');
  if (!x) return;
  const d = x.dataset;
  if (d.kind) {
    const on = d.kind;
    setArea(on).then(() => {
      if (on === 'draw' && view.kind === 'draw') startPen();
      else if (view.kind === on && on !== 'city') $('#choose').scrollIntoView({ block: 'nearest' });
    });
  }
  if ('pen' in d) startPen();
  if ('copy' in d)
    copyLink({ geo: view.kind, shape: toText(view.drawn.ring) }).then(
      () => say('Link copied. Anyone with it can see this place.'),
      () => say('This browser did not let us copy.'),
    );
});

export const cdsAt = (r) => GEO.cd.features.filter((f) => touches(r, f.geometry)).map((f) => +f.properties.id);
export async function useShape(s) {
  ++view.turn;
  ui.closeCard();
  view.pin?.remove();
  view.pin = null;
  view.kind = 'draw';
  view.id = null;
  view.drawn = s;
  view.rows = null;
  view.sets = [];
  view.spec = null;
  view.older = {};
  view.more = 60;
  view.deep = view.only = null;
  bar();
  ui.greetOff();
  chooser();
  ui.where(s.name, 'All of NYC');
  const g = { type: 'Polygon', coordinates: [[...s.ring, s.ring[0]]] };
  map.getSource('cd').setData(GEO.cd);
  map.getSource('shape').setData(fc([{ type: 'Feature', properties: {}, geometry: g }]));
  toArea();
  await refresh();
}
