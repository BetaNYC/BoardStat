// The shared 311 files (#206): which there are, and how problems are named. BetaNYC's shared 311 files at data.beta.nyc are made again every night from NYC Open Data (erm2-nwe9), 2020 to today:
// one Parquet file for each community district and year, plus monthly counts for every kind of area. https://data.beta.nyc/dataset/311
import { DataChangedError, requests } from './parts.js';

// Same key as typechanges.js and type_key in pipeline/boardstat_build.py; kept inline so
// importing data311.js does not eagerly pull the 121 KB typechanges-data.js table.
const nameKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export const LIST_URL = 'https://data.beta.nyc/311/files.json';

const get = async (u, o) => {
  const r = await fetch(u, o);
  if (!r.ok) throw new Error(`${r.status} for ${u}`);
  return r.json();
};
export let LIST = null;
/** The file list: the years, the kinds of area, and where each file is. */
export async function loadList() {
  // The page may have asked for it already, before any code was in (boardstatList, in its <head>).
  const early = await globalThis.boardstatList?.catch(() => null);
  LIST = early?.ok ? await early.json() : await get(LIST_URL, { cache: 'no-cache', signal: AbortSignal.timeout(20000) });
  if (!LIST.years?.length) throw new Error('the 311 file list is empty');
  made = newYork(LIST.generated_at);
  requests.tidy(`?v=${encodeURIComponent(LIST.generated_at)}&`);
  return LIST;
}

/** The first month the list leaves out, between its first and its last. Null: none, as it should be. */
export function hole(ms) {
  for (let i = 1; i < ms.length; i++) {
    const [y, m] = ms[i - 1].split('-').map(Number),
      next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    if (ms[i] !== next) return next;
  }
  return null;
}

/** A year the list leaves out, or one that is over and has no file for one of these districts: every one has requests in every
 *  whole year. Null: none, as it should be. */
export function yearWithout(cds) {
  const years = LIST.years.toSorted((x, y) => x.year - y.year);
  for (let i = 1; i < years.length; i++) if (years[i].year !== years[i - 1].year + 1) return years[i - 1].year + 1;
  return years.find((y) => y.finished && !cds.every((cd) => y.files.some((f) => +f.cd === +cd)))?.year ?? null;
}

/** When the files were made, as a clock in New York shows it: the way 311 writes its dates, and as this code reads them (as if New York were UTC).
 *  A closing date after it cannot be right. Every page asks here, so every page counts the same (#228). */
export const madeAt = () => made;
let made = null;
function newYork(iso) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }),
    p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** Are the files still the ones this page began with? They are made again every night. */
export const sameList = async () => (await get(LIST_URL, { cache: 'no-cache', signal: AbortSignal.timeout(20000) })).generated_at === LIST.generated_at;
let checked = Date.now();
/** Before reading more on a page that has been open for a while: do not mix last night's files with today's. */
export async function checkFiles() {
  if (Date.now() - checked < 3e5) return;
  if (!(await sameList().catch(() => true))) throw new DataChangedError(); // no answer: reading will say so
  checked = Date.now();
}

// The files keep the City's own problem names. This page joins the ones that differ only in capital letters
// or spaces, as the rest of BoardStat does (type_key in pipeline/boardstat_build.py). These are the names
// that come more than one way, as BoardStat shows them (pipeline/complaint_type_map.csv).
const SHOW = new Map(
  ['APPLIANCE', 'Asbestos', 'DOOR/WINDOW', 'ELECTRIC', 'Elevator', 'FLOORING/STAIRS', 'GENERAL', 'HEAT/HOT WATER', 'Mold', 'OUTSIDE BUILDING', 'PAINT/PLASTER', 'Plumbing', 'Safety', 'UNSANITARY CONDITION', 'WATER LEAK'].map((n) => [nameKey(n), n]),
);
/** The name BoardStat shows for a problem, however it is written. */
export function problemName(raw) {
  const k = nameKey(raw);
  if (!SHOW.has(k)) SHOW.set(k, String(raw ?? '').trim().replace(/\s+/g, ' '));
  return SHOW.get(k);
}
export const fileUrl = (p) => new URL(p, LIST_URL).href + `?v=${encodeURIComponent(LIST.generated_at)}`;
export const getLines = (k) => get(fileUrl(LIST.areas[k].lines));
