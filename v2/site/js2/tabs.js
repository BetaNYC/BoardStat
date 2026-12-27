// The tabs on About, Glossary, Help and What's changed go back to the map as it was left. explore.js keeps its own
// address for this in sessionStorage: this browser tab only, gone when it closes, never sent. Without it, the plain links work.
import { reportLinkHref } from './report.js';

let left = '';
try {
  left = sessionStorage.getItem('boardstat-map') ?? '';
} catch {
  /* no storage: the plain links */
}
if (/^[?#]/.test(left)) {
  const [query, hash] = left.split('#');
  for (const a of document.querySelectorAll('a[data-t]')) {
    const q = new URLSearchParams(query);
    q.delete('tab');
    if (a.dataset.t !== 'map') q.set('tab', a.dataset.t);
    a.href = `explore.html?${q}${hash ? `#${hash}` : ''}`;
  }
  for (const a of document.querySelectorAll('[data-report]')) a.href = reportLinkHref('explore.html', query);
}
