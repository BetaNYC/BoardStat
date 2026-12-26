// The address page's data: every 311 request at one address (and on its tax lot), from BetaNYC's shared 311
// files, one for each community district and year. A file is cut into groups of rows (data311.js). So: read
// the address column, find the groups that have this address, and read the other columns only there. Most
// addresses are in one group for each half year, so a page reads about a twentieth of its district.
//
// What is read, in this order (page.js):
//   period()   the requests in the From and To dates: every number at the top of the page
//   place()    where each request is, for the map, the list and the links under the title
//   rest()     the year before (the gray line), and older requests that are still open
//   period()   again, with the tax lot, for the line about other addresses on it
//   choices()  what the filter's lists offer: the problems, descriptions, agencies and statuses of the district
import { groupsIn, read as readParts, street, problemName, areaFilter, fresh } from '../data311.js';

const DAY = 864e5;
const read = (jobs, note) => readParts(jobs, note, true); // someone can change the filters while a later step still reads
const MANY = 7; // with more groups than this, it is quicker to look at their streets first
const COUNT = ['created_date', 'closed_date', 'complaint_type', 'descriptor', 'agency', 'status', 'agency_name'];
const PLACE = ['incident_address', 'intersection_street_1', 'intersection_street_2', 'incident_zip', 'borough', 'latitude', 'longitude', 'bbl', 'unique_key',
  'area_community_district', 'area_council_district'];
/** The columns of the CSV, by the names BoardStat has always used, and the file's name for each where it differs. */
export const CSV_COLUMNS = ['unique_key', 'created_date', 'closed_date', 'agency', 'agency_name', 'complaint_type', 'complaint_type_raw', 'descriptor', 'descriptor_2', 'status',
  'incident_address', 'street_name', 'intersection_street_1', 'intersection_street_2', 'incident_zip', 'bbl', 'borough', 'community_board', 'council_district',
  'latitude', 'longitude', 'resolution_description', 'cd', 'cc', 'days_to_close', 'close_flag'];
/** What says which district, ZIP code and tax lot the address is in: small, next to all of PLACE. */
export const WHERE = ['incident_zip', 'borough', 'bbl', 'area_community_district', 'area_council_district'];
const FROM_FILE = { complaint_type_raw: 'complaint_type', cd: 'area_community_district', cc: 'area_council_district' };
const WORKED_OUT = ['days_to_close', 'close_flag'];

const ms = (iso) => Date.parse(iso);
const isOpen = (s) => s !== 'Closed';

/**
 * place: { geo, id, cds } from the file list. addr: the address as BoardStat writes it. lot: a tax lot to
 * include, or ''. first: the first day in the data. now: when the data was made, as New York time.
 */
export function addressRows({ geo, id, cds, addr, lot = '', first, now }) {
  const spec = { cds, where: areaFilter(geo, id) }; // data311.js keeps what it has read in here
  const known = async () => (await Promise.allSettled([...(spec.files?.values() ?? [])])).flatMap((x) => x.value ?? []);

  /** Which rows of these groups are at the address, or on tax lot `on`. Gives back the groups that have any. */
  async function find(gs, note, on = lot) {
    await read(gs.map((g) => [g, ['incident_address', ...(on ? ['bbl'] : [])]]), note);
    for (const g of gs) {
      if (g.hits && (!on || g.lot === on)) continue; // with a lot, a group already has the address's rows too
      const a = g.cols.incident_address, b = g.cols.bbl;
      g.hits = [];
      for (let i = 0; i < a.length; i++) if (street(a[i]) === addr || (on && b[i] === on)) g.hits.push(i);
      g.lot = on;
    }
    return gs.filter((g) => g.hits.length);
  }

  /**
   * Leave out the groups where no row that counts has the address's street. The street column is a fifth of the
   * size of the address column. An address always ends with its street, when the City filled in the street; the
   * file's index says how many rows are empty in each column, so a group where some address has no street stays
   * in. (Checked on every request from 2020 to 2023, 2025 and 2026: 18 million, no exception.)
   */
  async function onStreet(gs, counts = () => true) {
    const sure = gs.filter((g) => g.stats('street_name')[2] === g.stats('incident_address')[2] && !g.hits);
    await read(sure.map((g) => [g, ['street_name']]));
    const no = new Set(sure.filter((g) => !g.cols.street_name.some((x, i) => x && counts(g, i) && addr.endsWith(street(x)))));
    return gs.filter((g) => !no.has(g));
  }

  /** One request. Dates are milliseconds, as if New York were UTC, the way the City writes them. */
  function row(g, i) {
    const c = g.cols, created = c.created_date[i], closed = c.closed_date?.[i] ?? null, status = c.status[i] ?? null;
    const usable = closed !== null && closed >= created && closed <= now;
    return {
      g, i, created, closed, status, open: isOpen(status), ym: new Date(created).toISOString().slice(0, 7),
      raw: c.complaint_type[i], type: c.complaint_type[i]?.trim() ? problemName(c.complaint_type[i]) : '(none)',
      desc: c.descriptor[i] ?? null, agency: c.agency[i] ?? null, agencyName: c.agency_name[i] ?? null,
      days: usable ? (closed / 1000 - created / 1000) / 86400 : null,
      flag: closed === null ? null : closed < created ? 'closed_before_created' : closed > now ? 'closed_in_future' : null,
      addr: street(c.incident_address[i]),
      get lot() { return g.cols.bbl?.[i] ?? null; }, // read after the rest
    };
  }

  return {
    addr,
    /** Every request created from day t0 to day t1, with what counting needs. on: a tax lot to look for too. */
    period: (t0, t1, note, on) => fresh(spec, async () => {
      if (t0 > t1) return;
      let gs = await groupsIn(spec, ms(t0), ms(t1) + DAY);
      if (gs.length > MANY && !lot && !on) gs = await onStreet(gs);
      gs = await find(gs, note, on);
      await read(gs.map((g) => [g, COUNT]), note);
    }),
    /** The rest of the address's requests: all of them from day `back` on (null: none), and the open ones of any age. */
    rest: (back, note) => fresh(spec, async () => {
      const all = await groupsIn(spec, ms(first), now + DAY);
      await read(all.map((g) => [g, ['status']])); // tiny: it says which groups have an open request at all
      const near = (g) => back !== null && !(g.stats('created_date')[1] < ms(back));
      let gs = all.filter((g) => near(g) || g.cols.status.some(isOpen));
      if (!lot) gs = await onStreet(gs, (g, i) => near(g) || isOpen(g.cols.status[i]));
      gs = await find(gs, note);
      await read(gs.flatMap((g) => (near(g) ? [[g, COUNT]] : g.hits.some((i) => isOpen(g.cols.status[i])) ? [[g, COUNT.filter((c) => c !== 'closed_date')]] : [])), note);
    }),
    /** Read more columns for these requests. */
    place: (rows, cols = PLACE) => read([...new Set(rows.map((r) => r.g))].map((g) => [g, cols])),
    csv: (rows, note) => read([...new Set(rows.map((r) => r.g))].map((g) => [g, CSV_COLUMNS.filter((c) => !WORKED_OUT.includes(c)).map((c) => FROM_FILE[c] ?? c)]), note),
    /** The requests read so far, in the order the counts have always used: closed ones first, then by date. */
    async rows() {
      const out = [];
      for (const g of await known()) {
        if (!g.hits?.length || !g.cols.created_date || !g.cols.complaint_type || !g.cols.agency_name) continue;
        for (const i of g.hits) if (g.cols.closed_date || isOpen(g.cols.status[i])) out.push(row(g, i));
      }
      return out.sort((x, y) => x.open - y.open || x.created - y.created);
    },
    /** Every status the district's requests have. */
    statuses: () => fresh(spec, async () => {
      const all = await groupsIn(spec, ms(first), now + DAY);
      await read(all.map((g) => [g, ['status']]));
      return [...new Set(all.flatMap((g) => g.cols.status))].filter((x) => x != null);
    }),
    /** When the district's newest request was made, from the index of its newest file. Null if that file has none. */
    newest: () => fresh(spec, async () => {
      const t = (await groupsIn(spec, now - 40 * DAY, now + DAY)).map((g) => Number(g.stats('created_date')[1])).filter(Number.isFinite);
      return t.length ? Math.max(...t) : null;
    }),
    /**
     * What the filter's lists choose from: one entry for each request of the whole district that was created
     * from t0 to t1, or is not closed. `inDates`: created in those days.
     */
    choices: (t0, t1) => fresh(spec, async () => {
      const a = ms(t0), b = ms(t1) + DAY;
      const all = await groupsIn(spec, ms(first), now + DAY);
      await read(all.map((g) => [g, ['status']]));
      const stats = (g) => g.stats('created_date'), inside = (g) => !(stats(g)[0] >= b || stats(g)[1] < a);
      const gs = all.filter((g) => inside(g) || g.cols.status.some(isOpen));
      await read(gs.map((g) => [g, [...(inside(g) ? ['created_date'] : []), 'complaint_type', 'descriptor', 'agency', 'status', 'agency_name']]));
      const out = [];
      for (const g of gs) {
        const c = g.cols, dated = inside(g);
        for (let i = 0; i < g.keep.length; i++) {
          const inDates = dated && c.created_date[i] >= a && c.created_date[i] < b;
          if (inDates || isOpen(c.status[i])) out.push({ inDates, type: c.complaint_type[i]?.trim() ? problemName(c.complaint_type[i]) : '(none)', desc: c.descriptor[i] ?? '(none)', agency: c.agency[i], agencyName: c.agency_name[i], status: c.status[i] ?? null });
        }
      }
      return out;
    }),
  };
}

/** One more column of a request, once it is read. */
export const cell = (r, c) => r.g.cols[c]?.[r.i] ?? null;

const stamp = (t) => (t === null ? null : new Date(t).toISOString().slice(0, 19));
/** A request as a row of the CSV. */
export function csvRow(r) {
  const council = cell(r, 'council_district');
  const own = { created_date: stamp(r.created), closed_date: stamp(cell(r, 'closed_date')), complaint_type: r.type, days_to_close: r.days, close_flag: r.flag,
    council_district: /^\s*\d+\s*$/.test(council ?? '') ? Number(council) : null }; // the City's own field, as a number, or empty ("Unspecified")
  return CSV_COLUMNS.map((c) => (c in own ? own[c] : cell(r, FROM_FILE[c] ?? c)));
}
