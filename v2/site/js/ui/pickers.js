// The parts of the filter form on the address page: a box to type in that takes several picks (Agency, Problem,
// Description), a check box (Exclude) and a button that says when it is pressed (Reset).
//
// The older pages get these three from UI SDK, 121 files and 211 KB. This is BoardStat's own small version, with
// the same element names, properties and events, so the form's markup, filterform.js and css/ui-theme.css are one
// copy for every page. It has only what filterform.js uses:
//   ui-combobox  value, items [{ value, label }], query, open, itemToLabel, api.focus(), api.getHighlighted();
//                events valuechange, querychange (reason; can be cancelled when focus leaves), openchange, highlight
//   ui-checkbox  checked; event checkedchange
//   ui-button    event action
// Keyboard and screen reader behavior follow the ARIA combobox pattern with a listbox that takes several picks
// (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/).

const fold = (t) => String(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const tell = (node, name, detail, cancelable = false) => node.dispatchEvent(new CustomEvent(name, { detail, cancelable, bubbles: true }));
const flag = (node, name, on) => { if (node.hasAttribute(name) !== on) node.toggleAttribute(name, on); };
const make = (tag, attrs = {}, text) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
};

class Combobox extends HTMLElement {
  #value = [];
  #items = [];
  #at = -1; // the highlighted choice, as its place among the matches
  #toLabel = (v) => this.#items.find((i) => i.value === v)?.label ?? String(v);

  connectedCallback() {
    if (this.input) return;
    const part = (name) => this.querySelector(`ui-combobox-${name}`);
    this.input = this.querySelector('input');
    this.chips = part('chips');
    this.content = part('content');
    this.empty = part('empty');
    this.list = part('list');
    this.sample = this.querySelector('template')?.content.firstElementChild; // without one, the page draws the rows itself
    const label = part('label');
    label.id = `${this.id}-label`;
    this.list.id = `${this.id}-list`;
    for (const [node, attrs] of [
      [this.input, { role: 'combobox', 'aria-labelledby': label.id, 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': this.list.id, autocomplete: 'off', spellcheck: 'false' }],
      [this.list, { role: 'listbox', 'aria-labelledby': label.id, 'aria-multiselectable': 'true' }],
      [this.chips, { role: 'toolbar' }],
    ]) for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    label.addEventListener('click', () => this.input.focus());
    this.chips.addEventListener('click', (e) => { if (e.target === this.chips) this.input.focus(); });
    this.input.addEventListener('input', () => { this.#at = -1; this.#open(true); this.#asked('input'); });
    this.input.addEventListener('click', () => this.#open(true));
    this.input.addEventListener('keydown', (e) => this.#key(e));
    this.content.addEventListener('pointerdown', (e) => e.preventDefault()); // focus stays in the box
    this.content.addEventListener('pointermove', (e) => { const i = this.#place(e.target); if (i >= 0 && i !== this.#at) { this.#at = i; this.#mark(); } });
    this.content.addEventListener('click', (e) => { const i = this.#place(e.target); if (i >= 0) this.#take(this.#matches()[i]); });
    this.addEventListener('focusout', (e) => { if (!this.contains(e.relatedTarget)) this.#leave('focus-out'); });
    document.addEventListener('pointerdown', (e) => { if (!this.contains(e.target)) this.#leave('outside-press'); });
    // Rows the page draws itself (Description's long list) are told apart as they appear.
    if (!this.sample) new MutationObserver(() => this.#mark()).observe(this.list, { childList: true, subtree: true, attributeFilter: ['index'] });
  }

  get value() { return this.#value; }
  set value(v) { this.#set([...(v ?? [])]); }
  get items() { return this.#items; }
  set items(v) { this.#items = v; this.#at = -1; this.#draw(); this.#chips(); }
  get query() { return this.input.value; }
  set query(v) { if (this.input.value !== v) { this.input.value = v; this.#asked('imperative'); } }
  get open() { return !this.content.hidden; }
  get itemToLabel() { return this.#toLabel; }
  set itemToLabel(f) { this.#toLabel = f; this.#chips(); }
  api = { focus: () => this.input.focus(), getHighlighted: () => this.#matches()[this.#at]?.value ?? null };

  #matches() {
    const t = fold(this.query.trim());
    return t ? this.#items.filter((i) => fold(i.label).includes(t)) : this.#items;
  }
  #place(node) {
    const row = node.closest?.('ui-combobox-item');
    return row ? Number(row.getAttribute('index')) : -1;
  }
  #asked(reason) { tell(this, 'querychange', { value: this.query, reason }); this.#draw(); }
  #set(list) {
    this.#value = list;
    this.#chips();
    this.#mark();
    tell(this, 'valuechange', { value: list });
  }
  /** Pick a choice, or take it out again. The list stays open for more, and the typed text goes away. */
  #take(item) {
    if (!item) return;
    this.#set(this.#value.includes(item.value) ? this.#value.filter((v) => v !== item.value) : [...this.#value, item.value]);
    if (this.query) { this.#at = -1; this.query = ''; }
  }
  /** Focus went somewhere else: close, and drop text that was never picked, unless the page keeps it. */
  #leave(reason) {
    this.#open(false);
    if (this.query && tell(this, 'querychange', { value: '', reason }, true)) { this.input.value = ''; this.#draw(); }
  }
  #open(on) {
    if (on === this.open) return;
    this.content.hidden = !on;
    this.#at = -1;
    this.input.setAttribute('aria-expanded', String(on));
    if (on) {
      const box = this.chips.getBoundingClientRect(), below = innerHeight - box.bottom - 16, above = box.top - 16;
      this.content.style.setProperty('--anchor-width', `${box.width}px`);
      this.content.style.setProperty('--available-height', '22rem');
      this.#draw();
      // Under the box, unless the list does not fit there and there is more room over it.
      const up = this.content.offsetHeight > below && above > below;
      this.content.style.setProperty('--available-height', `${Math.max(160, up ? above : below)}px`);
      this.content.toggleAttribute('data-up', up);
    } else this.#mark();
    tell(this, 'openchange', { open: on });
  }
  #key(e) {
    const n = this.#matches().length, move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (move) {
      e.preventDefault();
      this.#open(true);
      if (n) this.#at = this.#at < 0 ? (move > 0 ? 0 : n - 1) : (this.#at + move + n) % n;
      tell(this, 'highlight', { index: this.#at });
      this.#mark(true);
    } else if (e.key === 'Enter' && this.open && this.#at >= 0) {
      e.preventDefault();
      this.#take(this.#matches()[this.#at]);
    } else if (e.key === 'Escape' && this.open) {
      e.preventDefault();
      this.#open(false);
    } else if (e.key === 'Backspace' && !this.query && this.#value.length) this.#set(this.#value.slice(0, -1));
  }
  /** The open list: a row for each match. When the page draws the rows itself, only the "nothing matches" line is ours. */
  #draw() {
    const l = this.#matches();
    flag(this.empty, 'data-empty', !l.length);
    if (this.sample && this.open) {
      this.list.replaceChildren(...l.map((item, i) => {
        const row = this.sample.cloneNode(true);
        row.setAttribute('value', item.value);
        row.setAttribute('index', i);
        row.querySelector('ui-combobox-item-text').append(...this.#marked(item.label));
        return row;
      }));
    }
    this.#mark();
  }
  /** A label with the typed letters marked in it. */
  #marked(label) {
    const t = fold(this.query.trim()), i = t ? fold(label).indexOf(t) : -1;
    return i < 0 || fold(label).length !== label.length ? [label] : [label.slice(0, i), make('mark', {}, label.slice(i, i + t.length)), label.slice(i + t.length)];
  }
  /** Say which rows are highlighted and picked. */
  #mark(scroll = false) {
    const n = this.#matches().length, open = this.open;
    this.input.removeAttribute('aria-activedescendant');
    for (const row of this.list.children) {
      const i = Number(row.getAttribute('index')), on = this.#value.includes(row.getAttribute('value')), at = open && i === this.#at;
      for (const [k, v] of Object.entries({ role: 'option', id: `${this.id}-o${i}`, 'aria-selected': on, 'aria-posinset': i + 1, 'aria-setsize': n })) row.setAttribute(k, v);
      flag(row, 'data-selected', on);
      flag(row, 'data-highlighted', at);
      if (!at) continue;
      this.input.setAttribute('aria-activedescendant', row.id);
      if (scroll && this.sample) row.scrollIntoView({ block: 'nearest' });
    }
  }
  /** One chip for each pick, before the text box, with a button that takes it out. filterform.js names them. */
  #chips() {
    for (const c of this.chips.querySelectorAll('ui-combobox-chip')) c.remove();
    this.chips.prepend(...this.#value.map((v) => {
      const chip = make('ui-combobox-chip', { role: 'group', value: v }), text = this.#toLabel(v), out = make('ui-combobox-chip-remove');
      const button = make('button', { type: 'button', 'aria-label': `Remove ${text}` }, '×');
      button.addEventListener('click', () => { this.#set(this.#value.filter((x) => x !== v)); this.input.focus(); });
      out.append(button);
      chip.append(make('span', {}, text), out);
      return chip;
    }));
  }
}

class Checkbox extends HTMLElement {
  static formAssociated = true; // a press on its <label> reaches it
  connectedCallback() {
    if (this.hasAttribute('role')) return;
    const label = this.closest('label');
    for (const [k, v] of Object.entries({ role: 'checkbox', tabindex: '0', 'aria-checked': 'false', 'aria-label': label?.textContent.trim() ?? '' })) this.setAttribute(k, v);
    this.addEventListener('click', () => { this.checked = !this.checked; tell(this, 'checkedchange', { value: this.checked }); });
    this.addEventListener('keydown', (e) => { if (e.key === ' ') { e.preventDefault(); this.click(); } });
  }
  get checked() { return this.hasAttribute('data-checked'); }
  set checked(on) { flag(this, 'data-checked', Boolean(on)); this.setAttribute('aria-checked', String(Boolean(on))); }
}

class Button extends HTMLElement {
  connectedCallback() { this.onclick ??= () => tell(this, 'action', {}); }
}

for (const [name, part] of [['ui-combobox', Combobox], ['ui-checkbox', Checkbox], ['ui-button', Button]]) if (!customElements.get(name)) customElements.define(name, part);
