// A box to type in or pick from, and one that takes several.
import { $, esc } from './dom.js';
import { nextActive } from '../addresssearch.js';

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
