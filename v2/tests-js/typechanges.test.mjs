// Tests for site/js2/typechanges.js: which 311 name changes the Requests per month chart
// marks (#108 plan step 1). Markers are notes only; no names are joined.
// Run: node --test v2/tests-js/   (also run by `uv run pytest` in v2/pipeline)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TYPE_CHANGES } from '../site/js2/typechanges-data.js';
import { NAME_CHANGES_HELP, nameKey, longMonth, changesFor, changeText, markerMonths } from '../site/js2/typechanges.js';

const WATER = { level: 'type', agency: 'DEP', type: 'Water System', desc: '', month: '2026-07', event: 'stopped', n: 1070457 };
const LEAK = { level: 'detail', agency: 'DEP', type: 'Water System', desc: 'Leak (Use Comments) (WA2)', month: '2026-07', event: 'stopped', n: 188124 };
const SEWER = { level: 'type', agency: 'DEP', type: 'Sewer', desc: '', month: '2026-07', event: 'stopped', n: 552275 };
const OLDLEAK = { level: 'detail', agency: 'DEP', type: 'Water System', desc: 'Other Water Problem (Use Comments) (WZZ)', month: '2023-04', event: 'stopped', n: 16462 };
const ENC_NYPD = { level: 'type', agency: 'NYPD', type: 'Encampment', desc: '', month: '2020-01', event: 'started', n: 10 };
const LIST = [OLDLEAK, LEAK, WATER, SEWER, ENC_NYPD];
const s = (o = {}) => ({ types: [], agencies: [], descs: [], descEx: false, ...o });

test('the real list marks DEP Water System as last used in July 2026 (the plan\'s done-when)', () => {
  const got = changesFor(s({ types: ['Water System'] }), '2026-01', '2026-11');
  assert.deepEqual(got.map((c) => [c.level, c.agency, c.type, c.month, c.event]), [['type', 'DEP', 'Water System', '2026-07', 'stopped']]);
  assert.equal(changeText(got[0]), 'Water System (DEP) was last used in July 2026.');
});

test('the real list is well formed and starts with BoardStat\'s data (2020)', () => {
  assert.ok(TYPE_CHANGES.length > 500);
  for (const c of TYPE_CHANGES) {
    assert.match(c.month, /^\d{4}-(0[1-9]|1[0-2])$/);
    assert.ok(c.month >= '2020-01', c.month);
    assert.ok(['type', 'detail'].includes(c.level));
    assert.ok(['started', 'stopped'].includes(c.event));
    assert.ok(c.n >= 100, `${c.type}: ${c.n}`);
    assert.ok(c.agency && c.type);
  }
});

test('nothing is marked without a Problem filter', () => {
  assert.deepEqual(changesFor(s(), '2020-01', '2026-11', LIST), []);
  assert.deepEqual(changesFor(s({ agencies: ['DEP'] }), '2020-01', '2026-11', LIST), []);
  assert.deepEqual(changesFor(s({ descs: ['Leak (Use Comments) (WA2)'] }), '2020-01', '2026-11', LIST), []);
});

test('a Problem matches by BoardStat\'s spelling key, not the exact spelling', () => {
  assert.equal(nameKey('  WATER   System '), 'water system');
  assert.deepEqual(changesFor(s({ types: ['WATER  SYSTEM'] }), '2020-01', '2026-11', LIST), [WATER]);
});

test('only the chart\'s months are marked, both ends included', () => {
  assert.deepEqual(changesFor(s({ types: ['Water System'] }), '2026-07', '2026-07', LIST), [WATER]);
  assert.deepEqual(changesFor(s({ types: ['Water System'] }), '2026-08', '2026-11', LIST), []);
  assert.deepEqual(changesFor(s({ types: ['Water System'] }), '2025-01', '2026-06', LIST), []);
});

test('a description change marks only when the page is filtered to that description', () => {
  assert.deepEqual(changesFor(s({ types: ['Water System'] }), '2020-01', '2026-11', LIST), [WATER]);
  const withDesc = s({ types: ['Water System'], descs: ['leak (use comments) (wa2)'] });
  assert.deepEqual(changesFor(withDesc, '2020-01', '2026-11', LIST), [WATER, LEAK]);
  assert.deepEqual(changesFor({ ...withDesc, descEx: true }, '2020-01', '2026-11', LIST), [WATER]);
});

test('an agency filter keeps only its agencies\' changes', () => {
  assert.deepEqual(changesFor(s({ types: ['Encampment'] }), '2020-01', '2026-11', LIST), [ENC_NYPD]);
  assert.deepEqual(changesFor(s({ types: ['Encampment'], agencies: ['DHS'] }), '2020-01', '2026-11', LIST), []);
});

test('several Problems: by month, Problem-level first, then the most requests', () => {
  const got = changesFor(s({ types: ['Sewer', 'Water System'], descs: ['Leak (Use Comments) (WA2)', 'Other Water Problem (Use Comments) (WZZ)'] }), '2020-01', '2026-11', LIST);
  assert.deepEqual(got, [OLDLEAK, WATER, SEWER, LEAK]);
  assert.deepEqual(markerMonths(got).map((m) => [m.month, m.changes.length]), [['2023-04', 1], ['2026-07', 3]]);
});

test('each change reads as one plain sentence', () => {
  assert.equal(longMonth('2021-09'), 'September 2021');
  assert.equal(changeText(ENC_NYPD), 'Encampment (NYPD) was first used in January 2020.');
  assert.equal(changeText(LEAK), 'The description “Leak (Use Comments) (WA2)” under Water System (DEP) was last used in July 2026.');
});

test('markers link to a section the Help page has', () => {
  const [page, anchor] = NAME_CHANGES_HELP.split('#');
  const html = readFileSync(new URL(`../site/${page}`, import.meta.url), 'utf8');
  assert.ok(html.includes(`id="${anchor}"`), `${page} has no id="${anchor}"`);
});
