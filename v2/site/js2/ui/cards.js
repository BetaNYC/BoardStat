// The card of an address or an area, and what its buttons do.
import * as DB from '../data311.js';
import { $, esc, fmt, sum } from './dom.js';
import { bar, copyLink, filterWords, quietly } from '../state/link.js';
import { by, change, size } from '../state/count.js';
import { canCompare, canDot, cdsOf, M, nm, span, when } from '../state/pick.js';
import { map } from '../layers/map.js';
import { ms } from '../state/list.js';
import { need } from '../load.js';
import { onlyHere } from './find.js';
import { ring } from '../layers/pick.js';
import { ui } from './page.js';
import { unused } from './total.js';
import { view } from '../state/state.js';

/** name: how the link finds this card again (see reopen). */
export const showAt = (c, html, z, name) => {
  view.card = name;
  ui.showCard(html, () => {
    view.card = null;
    ring(map, null);
    bar();
  });
  ring(map, c, z);
  bar();
};
export const pileName = (i) => `311:${view.piles[i].at[3].replaceAll('|', ':')}`,
  openPile = (i, z) => showAt([view.piles[i].x, view.piles[i].y], pileCard(i) + (view.quiet ? `<p class="small">${quietly()}</p>` : ''), z, pileName(i));
export function pileCard(i) {
  const p = view.piles[i],
    d = M(),
    addr = p.at[0];
  return `<h2>${esc(addr)}</h2><p><b>${fmt(p.n)}</b> request${p.n === 1 ? '' : 's'}, ${when()}. ${fmt(size(p.l.filter((x) => d.status[d.s[x]] !== 'Closed'), d))} not yet closed.</p><table><tbody>${by(p.l, 'p', d)
    .slice(0, 5)
    .map(([q, n]) => `<tr><td>${esc(d.problems[q])}</td><td class="n">${fmt(n)}</td></tr>`)
    .join('')}</tbody></table><button class="go" data-only="${esc(p.at[3])}">See each request here</button><p class="small">One person can report many times.</p>`;
}
/** The way to every request of a whole borough. It is a big download, so it says how big first. */
export const deepButton = () => {
  const { x, y, lo } = need(),
    cds = cdsOf(view.kind, view.id);
  return `<button type="button" class="go" data-deep>Read every request (about ${Math.ceil((DB.sizeOf(cds, x, y, ms) + (lo < x ? DB.sizeOf(cds, lo, x - 1, ms) / 2 : 0)) / 1e6)} MB)</button>`; // the year before is only counted
};
export function areaCard() {
  // an area with totals only
  if (view.id && !cdsOf(view.kind, view.id).length) return `<h2>${esc(nm())}</h2><p><b>No reports here</b> in these files.</p>`;
  const cmp = canCompare(),
    l = view.top.filter((r) => !view.probs.length || view.probs.includes(r.p)),
    n = sum(l.map((r) => r.n)),
    p = sum(l.map((r) => r.w));
  return `<h2>${esc(nm())}</h2><p><b>${fmt(n)}</b> requests, ${span(view.m0, view.m1)}${cmp ? `, ${change(n, p, view.probs).t} from a year before` : ''}${filterWords().length ? ` (${esc(filterWords().join('; '))})` : ''}.</p><table><tbody>${l
    .slice(0, 5)
    .map((t) => `<tr><td>${esc(t.p)}</td><td class="n">${fmt(t.n)}</td></tr>`)
    .join('')}</tbody></table><p class="small">${unused() ? `${unused()} ` : ''}${canDot() ? `The map shows addresses with ${DB.atLeast()} or more requests in a year. ` : ''}Pick a smaller area to see every address${view.kind === 'boro' && view.id ? ', or read the whole borough. On a phone, a smaller area works better' : ''}.</p>${view.kind === 'boro' && view.id ? deepButton() : ''}`;
}
$('#card').addEventListener('click', (e) => {
  const p = e.target.closest('[data-pile]');
  if (p) return openPile(+p.dataset.pile);
  const o = e.target.closest('[data-only]');
  if (o) return onlyHere(o.dataset.only);
  const c = e.target.closest('[data-copy]');
  if (c)
    copyLink()
      .then(
        () => 'Link copied. Anyone with it can see this address.',
        () => 'This browser did not let us copy.',
      )
      .then((t) => (c.nextElementSibling.textContent = t));
});
