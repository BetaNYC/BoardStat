// The address page's counting (site/js2/address/count.js, 2.0, #228). tests-same/address_same.py compares it with the SQL it
// replaced, on real data; these are the rules in it, one by one.
// Run: node --test v2/tests-js/
import test from 'node:test';
import assert from 'node:assert/strict';
import * as count from '../site/js2/address/count.js';
import { csvSafe } from '../site/js2/lib.js';

const at = (t) => Date.parse(`${t.replace(' ', 'T')}Z`);
const row = (created, o = {}) => ({ created: at(created), type: 'Noise', desc: null, agency: 'NYPD', agencyName: 'Police', status: 'Closed', days: 1, addr: '1 MAIN STREET', lot: null, ...o,
  open: (o.status ?? 'Closed') !== 'Closed', ym: created.slice(0, 7) });
const s = { start: '2025-01-01', end: '2025-12-31', types: [], descs: [], descEx: false, agencies: [], status: '', addr: '1 MAIN STREET', bbl: '' };

test('the From and To days are both counted, to the last second', () => {
  const rows = ['2024-12-31 23:59:59', '2025-01-01 00:00:00', '2025-12-31 23:59:59', '2026-01-01 00:00:00'].map((t) => row(t));
  assert.equal(count.pick(rows, s).length, 2);
});

test('a request with no description is "(none)", in the filter and out of it', () => {
  const rows = [row('2025-02-01 10:00:00'), row('2025-02-01 10:00:00', { desc: 'Loud' })];
  assert.equal(count.pick(rows, { ...s, descs: ['(none)'] })[0].desc, null);
  assert.equal(count.pick(rows, { ...s, descs: ['(none)'], descEx: true })[0].desc, 'Loud');
});

test('"not yet closed" is every status but Closed, a missing one too', () => {
  const rows = [row('2025-02-01 10:00:00'), row('2025-02-01 10:00:00', { status: 'Open' }), row('2025-02-01 10:00:00', { status: null, open: true })];
  rows[2].open = true;
  assert.equal(count.pick(rows, { ...s, status: 'not_closed' }).length, 2);
});

test('a tax lot view has the address\'s own requests and every request on the lot', () => {
  const rows = [row('2025-02-01 10:00:00'), row('2025-02-01 10:00:00', { addr: '3 MAIN STREET', lot: '1000010001' }), row('2025-02-01 10:00:00', { addr: '9 ELM STREET', lot: '1000020002' })];
  assert.equal(count.pick(rows, s).length, 1);
  assert.equal(count.pick(rows, { ...s, bbl: '1000010001' }).length, 2);
});

test('time to close counts only requests marked Closed whose dates can be right', () => {
  const rows = [row('2025-02-01 10:00:00', { days: 1 }), row('2025-02-01 10:00:00', { days: 4 }), row('2025-02-01 10:00:00', { days: null }), row('2025-02-01 10:00:00', { status: 'In Progress', days: 90 })];
  assert.deepEqual(count.kpis(rows), { n: 4, open: 1, med: 2.5, avg: 2.5 });
  assert.deepEqual(count.kpis([]), { n: 0, open: 0, med: null, avg: null });
});

test('the year before is the same days, and stops at the minute the data stops', () => {
  const rows = [row('2025-12-24 01:00:00'), row('2024-12-24 01:00:00'), row('2024-12-24 05:00:00'), row('2024-12-25 05:00:00')];
  const f = { ...s, start: '2025-12-01' }, o = { first: '2020-01-01', newest: '2025-12-24 02:05:58', end: '2025-12-24', last: '2025-12-24' };
  assert.deepEqual(count.monthly(rows, f, o), [{ ym: '2025-12', n: 1, n_prior: 1 }]); // not the one at 5 AM: this year's is not in yet
  assert.equal(count.monthly(rows, { ...f, end: '2025-12-23' }, { ...o, end: '2025-12-23' })[0].n_prior, null);
  // February 29 has no day a year before, so it is the 28th
  assert.deepEqual(count.monthly([row('2023-02-28 12:00:00'), row('2024-02-29 12:00:00')], { ...s, start: '2024-02-29', end: '2024-02-29' }, { ...o, end: '2024-02-29' }), [{ ym: '2024-02', n: 1, n_prior: 1 }]);
});

test('a month with no requests is a zero, not a gap', () => {
  assert.deepEqual(count.monthsOf('2024-11-15', '2025-02-01'), ['2024-11', '2024-12', '2025-01', '2025-02']);
  assert.deepEqual(count.monthly([], { ...s, end: '2025-02-02' }, { first: '2020-01-01', newest: null, end: '2025-02-02', last: '2025-12-24' }).map((m) => m.n), [0, 0]);
});

test('the lot with the most requests; a tie goes to the one used last', () => {
  const rows = [row('2025-02-01 10:00:00', { lot: '1000010001' }), row('2025-03-01 10:00:00', { lot: '1000020002' }), row('2025-04-01 10:00:00', { lot: '0000000000' })];
  assert.equal(count.whereIs(rows, () => null).bbl, '1000020002');
});

test('an address with a quarter of a million requests still counts', () => {
  const rows = Array.from({ length: 250_000 }, (_, i) => row('2025-02-01 10:00:00', { status: i % 2 ? 'Open' : 'Closed', lot: '1000010001' }));
  assert.equal(count.backlog(rows, { ...s, start: '2025-06-01' })[0].oldest, '2025-02-01');
  assert.equal(count.whereIs(rows, () => null).bbl, '1000010001');
});

test('the form\'s lists: most requests in the dates first, or A to Z, and "Closed" is always there', async () => {
  const c = (type, inDates, o = {}) => ({ type, inDates, desc: '(none)', agency: 'HPD', agencyName: 'Housing', status: 'Open', ...o });
  const all = [c('Water', false), c('Water', false), c('heat', true), c('Air', true, { agency: 'DEP', agencyName: null })];
  let order = 'count';
  const l = count.formLists(all, () => order);
  assert.deepEqual(await l.problems(), ['Air', 'heat', 'Water']);
  assert.deepEqual(await l.problems(['HPD']), ['heat', 'Water']);
  order = 'az';
  assert.deepEqual(await l.problems(), ['Air', 'heat', 'Water']);
  assert.deepEqual(await l.agencies(), [{ agency: 'DEP', label: null }, { agency: 'HPD', label: 'Housing' }]);
  assert.deepEqual(await l.statuses(), ['Open', 'Closed']);
});

test('a CSV cell that a spreadsheet would run as a formula gets a quote; a number does not', () => {
  assert.deepEqual(['=1+1', '+1 x', '-see note', '@a', '-73.87', '+5', '', 'HEAT'].map(csvSafe), ["'=1+1", "'+1 x", "'-see note", "'@a", '-73.87', '+5', '', 'HEAT']);
});
