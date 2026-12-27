// Was this copy of the shared core changed by hand? Node only; pages never load it.
//   node path/to/core/check_core.mjs
// or in a site's own tests:
//   import { checkCore } from '../src/lib/core/check_core.mjs';
//   test('the shared core is an unchanged copy', () => assert.deepEqual(checkCore(), []));
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The list sync_core writes: where the copy came from, and a checksum for each file. */
export const LIST = 'CORE.json';
/** @param {string | Uint8Array} data */
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** What is wrong with a copy, in words. An empty list is good. @param {string} [dir] the folder with CORE.json */
export function checkCore(dir = dirname(fileURLToPath(import.meta.url))) {
	if (!existsSync(join(dir, LIST))) return [`${LIST} is missing`];
	/** @type {Record<string, string>} */
	const files = JSON.parse(readFileSync(join(dir, LIST), 'utf8')).files;
	const wrong = Object.entries(files).flatMap(([name, sum]) => {
		if (!existsSync(join(dir, name))) return [`${name} is missing`];
		return sha256(readFileSync(join(dir, name))) === sum ? [] : [`${name} was changed by hand`];
	});
	const extra = readdirSync(dir).filter((name) => name !== LIST && name !== '__pycache__' && !(name in files));
	return [...wrong, ...extra.map((name) => `${name} is not from the shared core`)];
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
	const wrong = checkCore();
	console.log(wrong.length ? `${wrong.join('\n')}\nChange the core in BetaNYC/bikestat (map-core/), then copy it again with sync_core.` : 'The shared core is an unchanged copy.');
	process.exitCode = wrong.length ? 1 : 0;
}
