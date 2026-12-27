// Turning columns of words into columns of small numbers.
import { breathe } from './parquet.js';
import { problemName } from './list.js';

export const DAY = 864e5,
  D0 = Date.UTC(2000, 0, 1),
  SEC = 1000,
  ROOM = 2 ** 23; // ponytail: 8 million requests in one area. Brooklyn has 7 million since 2020. A year before 2020 needs another way to sort.
/** Days are numbers here: days since January 1, 2000. */
export const dstr = (n) => new Date(D0 + n * DAY).toISOString().slice(0, 10);
export const dayNumber = (iso) => (Date.parse(iso) - D0) / DAY;
/** f(x), worked out once for each different x. */
const once = (f) => {
  const m = new Map();
  return (x) => {
    let v = m.get(x);
    if (v === undefined) m.set(x, (v = f(x)));
    return v;
  };
};
export const street = once((a) => a?.trim().replace(/\s+/g, ' ').toUpperCase() || null),
  four = once((x) => x.toFixed(4)),
  known = once(problemName);
/** Numbers for these words: their places in `list`. Words it does not have go on the end, the most used first. */
export async function places(list, v, Kind = Int32Array) {
  const at = new Map(list.map((x, i) => [x, i])),
    c = new Map();
  for (const x of v) if (!at.has(x)) c.set(x, (c.get(x) ?? 0) + 1);
  for (const [x] of [...c].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))) at.set(x, list.push(x) - 1);
  await breathe();
  return Kind.from(v, (x) => at.get(x));
}
export const join = (a, b) => {
  const o = new a.constructor(a.length + b.length);
  o.set(a);
  o.set(b, a.length);
  return o;
};
/** Where each month is in the list. A month the list does not have stops the page: counted as none, or as another month, it would be wrong. */
export const monthAt = (ms) => {
  const at = new Map(ms.map((m, i) => [m, i]));
  return (m) => {
    const i = at.get(m);
    if (i === undefined) throw new Error(`the files have ${m}, and their list does not`);
    return i;
  };
};
/** The first moment of the month at place i in ms, and of the month after it. */
export const start = (m, next = 0) => Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + next, 1);
