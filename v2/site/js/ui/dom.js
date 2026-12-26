// Small helpers every part of the map page uses.

export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
export const fmt = (n) => n.toLocaleString('en-US');
export const sum = (a) => a.reduce((x, y) => x + y, 0);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const mon = (m) => MON[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
export const day = (d) =>
  /^\d{4}-\d\d-\d\d/.test(d ?? '') ? `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}` : '';
/** The page cannot open without this (the list of files, the districts' lines, the map's code): say so, and nothing else. The rest of the page
 *  is hidden (panel.css), because nothing on it would work. */
export const noData = (e) => {
  const p = $('#boot') ?? document.body.appendChild(Object.assign(document.createElement('p'), { id: 'boot' })); // openPage takes it away
  p.setAttribute('role', 'alert');
  p.innerHTML = 'BoardStat did not load. Check your connection. <button type="button" class="go">Try again</button>';
  $('button', p).onclick = () => location.reload();
  document.body.classList.add('broken');
  throw e;
};
export const sheet = matchMedia('(max-width:767px)'),
  roomy = matchMedia('(min-width:768px) and (min-height:600px)'),
  chartRoom = matchMedia('(min-width:1200px) and (min-height:700px)');
export const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
export const isSheet = () => sheet.matches;
/** How much of the right edge Safari's own buttons cover: 84 on a closed iPhone Duo with the toolbar shrunk, else 0 (--r in css/map/notes.css). */
export const edge = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--r')) || 0;

/** Is the last month in the data still going on? d is the last day in the data. */
export const unfinished = (d) => +d.slice(8, 10) < new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate();
