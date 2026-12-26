// Address search on the list page: every address that is in 311, from the nightly build's addresses.parquet (one
// row for each address and ZIP code, sorted by address, 9 MB). The file is cut into 27 groups of rows, and its
// index says the first and last address in each. So a search reads the one or two groups that can have it.
import { groupsAt, read } from './data311.js';

const COLUMNS = ['address', 'zip', 'cd', 'cc', 'borough', 'n'];

/** search(q, zip): the 15 addresses that start with q (in the City's spelling) and have the most requests. */
export function addressList(url, size) {
  let groups = null;
  return async function search(q, zip = null) {
    groups ??= groupsAt(url, size);
    try {
      const may = (await groups).filter((g) => {
        const [lo, hi] = g.stats('address');
        return lo === undefined || (hi >= q && (lo <= q || lo.startsWith(q)));
      });
      await read(may.map((g) => [g, COLUMNS]));
      const out = [];
      for (const { n, cols: c } of may)
        for (let i = 0; i < n; i++)
          if (c.address[i].startsWith(q) && (!zip || c.zip[i] === zip)) out.push({ address: c.address[i], zip: c.zip[i] ?? null, cd: c.cd[i], cc: c.cc[i], borough: c.borough[i], n: Number(c.n[i]) });
      return out.sort((x, y) => y.n - x.n || (x.address < y.address ? -1 : x.address > y.address ? 1 : 0)).slice(0, 15);
    } catch (err) {
      groups = null; // read it again next time
      throw err;
    }
  };
}
