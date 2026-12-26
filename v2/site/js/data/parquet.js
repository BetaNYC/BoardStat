// Reading part of a Parquet file.
import { decompress } from 'https://cdn.jsdelivr.net/npm/fzstd@0.1.1/+esm';
import { fileUrl, LIST_URL } from './list.js';
import { parquetMetadataAsync, parquetRead } from 'https://cdn.jsdelivr.net/npm/hyparquet@1.34.3/+esm';
import { part as readPart, requests } from './parts.js';

const compressors = { ZSTD: (b) => decompress(b) };

// ---- Reading Parquet. A file is cut into groups of rows. Its index, at the end, says where each column of each
// group is, and the lowest and highest value in it. So: read the index, then only the parts we want, all at once.
// In the data server's speed test (2026-12-23) this was about twice as fast on phone internet as DuckDB, with
// 0.1 MB of code instead of 7.7 MB.
const INDEX = 49152, // most indexes fit in this many bytes
  NEAR = 16384, // parts closer than this come in one request
  TIMES = { parsers: { timestampFromMilliseconds: Number, timestampFromMicroseconds: (t) => Number(t / 1000n) } }; // a time is a number: milliseconds since 1970
const SHARED = LIST_URL.replace('files.json', ''),
  part = (u, a, b) => readPart(u, a, b, { keep: u.startsWith(SHARED) ? requests : null });
/** The groups of rows in the file at address u, which has `size` bytes: { n: how many rows, stats(column): [lowest, highest], cols: the columns read so far }.
 *  index: how many bytes to ask for first, from the end; the index of rows should fit in them. */
export async function groupsAt(u, size, index = INDEX) {
  const go = async (size) => {
      const at = Math.max(0, size - index),
        end = await part(u, at, size),
        file = { byteLength: size, slice: (a, b = size) => (a >= at ? end.slice(a - at, b - at) : part(u, a, b)) },
        metadata = await parquetMetadataAsync(file, { ...TIMES, initialFetchSize: index }); // else it asks for half a megabyte of every file
      let row = 0;
      return metadata.row_groups.map((g) => {
        const M = Object.fromEntries(g.columns.map((c) => [c.meta_data.path_in_schema[0], c.meta_data])),
          first = row,
          n = Number(g.num_rows);
        row += n;
        return {
          u, size, metadata, first, n, cols: {},
          bytes: async (a, b) => {
            // the end of the file is here already, from reading the index
            if (b <= at) return part(u, a, b);
            if (a >= at) return end.slice(a - at, b - at);
            return new Blob([await part(u, a, at), end.slice(0, b - at)]).arrayBuffer();
          },
          stats: (c) => {
            const s = M[c]?.statistics;
            return [s?.min_value ?? s?.min, s?.max_value ?? s?.max, Number(s?.null_count ?? 1)]; // the third: how many rows are empty
          },
          where: (c) => {
            const a = M[c] && Number(M[c].dictionary_page_offset ?? M[c].data_page_offset);
            return M[c] && [a, a + Number(M[c].total_compressed_size)];
          },
        };
      });
    };
  try {
    return await go(size);
  } catch (e) {
    // a file made again since the list was saved has a new size
    console.info('reading again:', e.message);
    return go(+(await fetch(u, { method: 'HEAD' })).headers.get('Content-Length'));
  }
}
export const groupsOf = (path, size) => groupsAt(fileUrl(path), size);
/** Read columns into their groups. jobs: [[group, [column, ...]], ...]. What is there already is not read again.
 *  A group with `keep` holds only those rows. note(done, all) hears how many bytes are in. share: wait for a column someone
 *  else is reading now, instead of reading it twice. Not for a new try: the other one may be stuck. */
export async function read(jobs, note, share = false) {
  const files = new Map(),
    coming = []; // columns someone else is reading right now
  for (const [g, cols] of jobs)
    for (const c of cols) {
      if (g.cols[c]) continue;
      if (share && g.going?.[c]) {
        coming.push(g.going[c]);
        continue;
      }
      const w = g.where(c);
      if (!w) g.cols[c] = Array(g.keep?.length ?? g.n); // this file does not have the column
      else files.set(g.u, [...(files.get(g.u) ?? []), { g, c, a: w[0], b: w[1] }]);
    }
  const runs = [];
  for (const l of files.values()) {
    let run = null;
    for (const x of l.sort((x, y) => x.a - y.a)) {
      if (run && x.a - run.b < NEAR) {
        run.b = Math.max(run.b, x.b);
        run.has.push(x);
      } else runs.push((run = { a: x.a, b: x.b, has: [x] }));
    }
  }
  const all = runs.reduce((s, r) => s + r.b - r.a, 0);
  let done = 0;
  if (all) await note?.(0, all); // it can wait here, to ask first
  await Promise.all([
    ...coming,
    ...runs.map((run) => {
      const work = readRun(run).then(() => note?.((done += run.b - run.a), all));
      for (const { g, c } of run.has) (g.going ??= {})[c] = work;
      return work.finally(() => run.has.forEach(({ g, c }) => delete g.going[c]));
    }),
  ]);
}
/** Read one run of bytes, and take its columns out of it. */
async function readRun({ a, b, has }) {
  const bytes = await has[0].g.bytes(a, b);
  for (const { g, c } of has) {
    const o = Array(g.n);
    await parquetRead({
      file: { byteLength: g.size, slice: (x, y) => bytes.slice(x - a, y - a) },
      metadata: g.metadata,
      columns: [c],
      rowStart: g.first,
      rowEnd: g.first + g.n,
      compressors,
      ...TIMES,
      onChunk: ({ columnData, rowStart }) => {
        for (let i = 0; i < columnData.length; i++) o[rowStart - g.first + i] = columnData[i];
      },
    });
    g.cols[c] = g.keep && g.keep.length < g.n ? Array.from(g.keep, (i) => o[i]) : o;
    await breathe();
  }
}
/** Let the page draw and answer taps, if it has been waiting. */
let drew = 0;
export async function breathe() {
  if (performance.now() - drew < 40) return;
  await new Promise((r) => setTimeout(r));
  drew = performance.now();
}
