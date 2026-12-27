// The address page's own code, without the page. Reads mixes (JSON) from stdin, writes one line of numbers for each.
// Usage: node address_new.mjs DATA_DIR < mixes.json
import { serveShared } from './node-page.mjs';
import { readFileSync } from 'node:fs';

serveShared(`${process.argv[2]}/shared`);
const { loadList, sharesOf } = await import('../site/js2/data311.js');
const { addressRows, cell, csvRow } = await import('../site/js2/address/rows.js');
const count = await import('../site/js2/address/count.js');
const { whereSql } = await import('../site/js2/filtersql.js');

const { mixes, first, end, newest, now } = JSON.parse(readFileSync(0, 'utf8'));
const LIST = await loadList(), stores = new Map();
const key = (r) => cell(r, 'unique_key');
const out = [];
for (const { geo, id, s, type, back } of mixes) {
  // One store for each place and address, kept from mix to mix, as the page keeps it when the filters change.
  const name = [geo, id, s.addr, s.bbl].join();
  if (!stores.has(name)) stores.set(name, addressRows({ geo, id, cds: LIST.areas[geo].ids[id].cds.map(Number), addr: s.addr, lot: s.bbl, first, now }));
  const store = stores.get(name);
  await store.period(s.start, s.end);
  let all = await store.rows();
  const shown = count.pick(all, s);
  const o = { kpis: count.kpis(shown), top: count.topTypes(shown), descs: count.descriptions(count.pick(all, s, { skipDesc: true }), type),
    agencies: count.byAgency(shown), status: count.agencyStatus(shown), timeline: count.timeline(shown) };
  await store.csv(shown);
  await store.rest(back);
  all = await store.rows();
  await store.place(all);
  const at = count.whereIs(all.filter((r) => r.addr === s.addr && (r.open || r.created >= Date.parse(back))), cell);
  const lot = s.bbl || at.bbl, last = newest.slice(0, 10), to = s.end < last ? s.end : last;
  o.where = at;
  o.monthly = count.monthly(all, s, { first, newest, end: to, last });
  o.backlog = count.backlog(all, s);
  if (lot) {
    await store.period(s.start, s.end, null, lot);
    all = await store.rows();
    o.lot = count.sameLot(all, s, lot);
  }
  const sh = await sharesOf([['cd', at.cd], ['cc', at.cc]].filter((x) => x[1] !== null), s.start.slice(0, 7), s.end.slice(0, 7));
  o.shares = count.shares(all, s, sh.cd ?? [], sh.cc ?? []);
  o.newest = count.newestFirst(shown, key).slice(0, 120).map((r) => String(key(r)));
  o.csv = count.oldestFirst(shown, key).slice(0, 40).map(csvRow);
  o.sql = Object.fromEntries(Object.entries({ all: {}, noDesc: { skipDesc: true }, noDates: { skipDates: true }, late: { skipDates: true, skipStatus: true }, only: { skipType: true, skipDesc: true, skipStatus: true, skipAgency: true } }).map(([k, v]) => [k, whereSql(s, v)]));
  o.sql.lot = whereSql({ ...s, bbl: lot ?? '' });
  o.sql.noLot = whereSql({ ...s, bbl: '' });
  o.useLot = lot;
  out.push(JSON.stringify(o));
}
process.stdout.write(out.join('\n'));
