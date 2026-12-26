// The City's own names for problems: when one was first or last used.
import { counted } from './count.js';
import { esc } from '../ui/dom.js';
import { ms } from './list.js';
import { someAgencies, X } from './pick.js';
import { view } from './state.js';

export let typeChanges = null;
export const loadTypeChanges = () => (typeChanges ? Promise.resolve(typeChanges) : import('../typechanges.js').then((m) => (typeChanges = m)));
// ---- when the City's name for a picked problem was first or last used (typechanges.js). Notes only: no names are joined and no count changes.
export const nameNotes = (x, y) =>
  view.probs.length && typeChanges
    ? typeChanges.changesFor({ types: view.probs, agencies: X() && someAgencies() ? X().agencies.map((g) => g[0]).filter(counted) : [], descs: X() ? view.descs : [], descEx: view.descEx }, ms[x], ms[y])
    : [];
export const nameBox = (l) =>
  l.length && typeChanges
    ? `<div class="flag"><b>The City’s name changed.</b> The count can start or drop there, because people may report the same thing under another name.<ul>${l.map((c) => `<li>${esc(typeChanges.changeText(c))}</li>`).join('')}</ul><span class="small"><a href="${typeChanges.NAME_CHANGES_HELP}">BoardStat’s own list</a>, made with AI help. Staff have not checked every one. Old and new names are not joined.</span></div>`
    : '';
