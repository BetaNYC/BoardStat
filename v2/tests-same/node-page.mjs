// Lets node run the site's data code: libraries come from the browser tests' .vendor/ folder, and
// https://data.beta.nyc/311/ from a folder on this computer, byte ranges included.
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, openSync, readSync, fstatSync, closeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const VENDOR = fileURLToPath(new URL('../tests-browser/.vendor/', import.meta.url));
const CDN = 'https://cdn.jsdelivr.net';
const vendorFile = (url) => {
  const u = new URL(url), name = u.pathname.replace(/^\/|\/$/g, '').replaceAll('/', '__').replaceAll('+', 'plus').slice(-120);
  return `${VENDOR}${u.hostname}/${createHash('sha256').update(url).digest('hex').slice(0, 16)}-${name}`; // conftest.py vendor_file
};
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith(CDN)) return { url: spec, shortCircuit: true };
    if (spec.startsWith('/npm/')) return { url: CDN + spec, shortCircuit: true };
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    return url.startsWith(CDN) ? { format: 'module', source: readFileSync(vendorFile(url), 'utf8'), shortCircuit: true } : next(url, ctx);
  },
});

/** Answer the page's reads of the shared 311 files from `dir`. Gives back the list of what was asked for. */
export function serveShared(dir) {
  const asked = [];
  globalThis.fetch = async (url, { headers = {} } = {}) => {
    const file = `${dir}/${new URL(url).pathname.replace('/311/', '')}`, fd = openSync(file, 'r'), size = fstatSync(fd).size;
    const m = /bytes=(\d+)-(\d+)/.exec(headers.Range ?? ''), a = m ? +m[1] : 0, b = m ? Math.min(+m[2], size - 1) : size - 1;
    const body = Buffer.alloc(b - a + 1);
    readSync(fd, body, 0, body.length, a);
    closeSync(fd);
    asked.push([url, body.length]);
    return new Response(body, { status: m ? 206 : 200 });
  };
  return asked;
}
