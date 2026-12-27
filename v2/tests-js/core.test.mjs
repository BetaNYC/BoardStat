// The shared core (site/js2/core/) is a copy of BikeStat's map-core/, pinned to one commit (2.0, #228).
// Change it there, then copy it again: v2/README.md, "The shared core".
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCore } from '../site/js2/core/check_core.mjs';

test('the shared core is an unchanged copy', () => assert.deepEqual(checkCore(), []));
