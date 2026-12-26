// Reads part of a big file, or a small whole one, and keeps it in this browser under the file's name and version. So a
// second visit reads almost nothing again. Used for the 311 files (data/parquet.js) and the street map (map.js).
//
// The browser's own cache does not do this: Chrome keeps one part of a file at a time and drops the ones that come in
// beside it, and Safari and Firefox keep none. And our server sends the street map with no rule that says how long to
// keep it. What is kept says which file and which bytes, nothing about a person.

/** One place to keep things. name: its name in the browser. most: how many things it may hold. */
function store(name, most) {
  let on = true;
  const open = (globalThis.caches?.open(name) ?? Promise.resolve()).catch(() => null); // none in a private window, or without https
  return {
    async get(key) {
      const had = await (await open)?.match(key).catch(() => null);
      return had ? had.arrayBuffer() : null;
    },
    put: async (key, data) => on && (await open)?.put(key, new Response(data)).catch(() => {}), // no room: fine
    /** Keep nothing more, for as long as this page is open. */
    stop: () => (on = false),
    /** Keep only what has these words in its name: the version that is current. */
    async tidy(now) {
      try {
        const c = await open,
          all = (await c?.keys()) ?? [];
        // ponytail: over the limit it starts again; drop the oldest first if people notice
        for (const k of all) if (all.length > most || !k.url.includes(now)) c.delete(k);
      } catch {
        /* fine: it only saves time */
      }
    },
  };
}
export const requests = store('boardstat-311', 2000), // about 20 areas
  streets = store('boardstat-streets', 600); // about 40 MB

/** The files were made again after this page opened. What it reads now does not belong with what it has. */
export class DataChangedError extends Error {
  constructor() {
    super('The data was rebuilt after this page opened');
    this.name = 'DataChangedError';
    globalThis.dispatchEvent?.(new Event('boardstat-newdata')); // the map says so, whatever it was reading
  }
}
const tags = new Map(); // address: the version of that file, in the server's own words
/** Is this answer from the file we know? size: how big the list of files says it is. `all`: how big it is now. */
function check(u, r, all, size) {
  if (!size) return; // the street map: its version is in its name
  const tag = r.headers.get('ETag');
  if ((all && all !== size) || (tag && tags.has(u) && tags.get(u) !== tag)) throw new DataChangedError();
  if (tag) tags.set(u, tag);
}

/** Bytes a up to b of the file at address u, from `keep` if they are there. size: how many bytes the whole file must have. */
export async function part(u, a, b, { keep = null, signal, size = 0, again = true } = {}) {
  const name = `${u}&bytes=${a}-${b - 1}`,
    had = await keep?.get(name);
  if (had) return had;
  try {
    const r = await fetch(u, { headers: { Range: `bytes=${a}-${b - 1}` }, signal });
    if (!r.ok) throw new Error(`${r.status} for ${u}`);
    if (r.status !== 206 && +r.headers.get('Content-Length') > 5e7) {
      r.body?.cancel();
      throw new Error(`the server does not send parts of ${u}`); // the street map is 236 MB
    }
    const all = await r.arrayBuffer(),
      d = r.status === 206 ? all : all.slice(a, b); // 200: the server sent the whole file
    if (r.status === 206) check(u, r, +(r.headers.get('Content-Range')?.split('/')[1] ?? 0), size);
    else check(u, r, all.byteLength, size);
    if (d.byteLength !== b - a) throw new Error(`only a piece of ${u} came`);
    keep?.put(name, d);
    return d;
  } catch (e) {
    if (again && !signal?.aborted && e.name !== 'DataChangedError') return part(u, a, b, { keep, signal, size, again: false }); // phones lose the connection for a moment
    throw e;
  }
}
/** A whole small file. */
export async function whole(u, { keep = null, signal } = {}) {
  const had = await keep?.get(u);
  if (had) return had;
  const r = await fetch(u, { signal });
  if (!r.ok) throw new Error(`${r.status} for ${u}`);
  const d = await r.arrayBuffer();
  keep?.put(u, d);
  return d;
}
