// Saving a table as a file.
import { csvSafe } from '../lib.js';
import { view } from '../state/state.js';

export const stamp = (t) => (t ? new Date(t).toISOString().slice(0, 19) : '');
export const slug = () => (view.drawn ? 'my-shape' : `${view.kind}-${view.id}`).toLowerCase();
export function saveCsv(name, rows) {
  const q = (v) => `"${csvSafe(String(v ?? '')).replace(/"/g, '""')}"`,
    u = document.createElement('a');
  u.href = URL.createObjectURL(new Blob(rows.map((r) => r.map(q).join(',') + '\r\n'), { type: 'text/csv' }));
  u.download = name;
  u.click();
}
