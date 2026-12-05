// BetaNYC visit counter: GoatCounter (open source, no cookies), with nothing personal sent.
//
// Canonical copy: BetaNYC/betanyc-ai-workspace, team/engineering/goatcounter/betanyc-count.js.
// Each site keeps a copy; change this one first, then the copies. Rules and the list of
// sites: platform/system/web-analytics.md.
//
// Why not GoatCounter's own count.js: it always sends `location.search` unchanged (its `q`
// field, which cannot be turned off), and our sites can hold a street address or a search
// in the query. GoatCounter documents building your own integration against its /count
// endpoint (https://www.goatcounter.com/help/pixel). This file does that, and sends only:
//   p    host + path, never the ?query or the #hash      (www.beta.nyc/boardstat/district.html)
//   t    the page title (a site can pass a fixed one)
//   r    the referring site: its origin only, or host + path when it is the same site
//   s    screen width
//   b    153 when the browser says it is automated (navigator.webdriver), as count.js does
//   rnd  a random cache-buster, as count.js does
// One account for every BetaNYC site (betanyc.goatcounter.com); the host at the front of
// each path keeps the sites apart.
//
// Use: load this file, and it counts the page once. For a single-page app, set
// window.betanycCountManual = true before loading it and call window.betanycCount() on each
// route change, optionally with { path, title }. Counts only on live hosts (beta.nyc and
// its subdomains, betanyc.github.io), never on localhost, in a frame, or while prerendering.
(function (root) {
  'use strict';

  var ENDPOINT = 'https://betanyc.goatcounter.com/count';
  var LIVE = /(^|\.)beta\.nyc$|^betanyc\.github\.io$/;

  /** host + path of a URL, with the ?query and #hash dropped. */
  function cleanPath(href) {
    var u;
    try { u = new URL(href); } catch (e) { return ''; }
    return u.hostname + u.pathname;
  }

  /** Same site: host + path. Another site: its origin only. Anything else: nothing. */
  function cleanReferrer(ref, host) {
    if (!ref) return '';
    var u;
    try { u = new URL(ref); } catch (e) { return ''; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.hostname === host ? u.hostname + u.pathname : u.origin + '/';
  }

  /** The /count URL for a set of values; empty values are left out, as count.js does. */
  function countUrl(v) {
    var parts = [];
    ['p', 't', 'r', 's', 'b', 'rnd'].forEach(function (k) {
      var x = v[k];
      if (x !== '' && x !== null && x !== undefined && x !== false) parts.push(k + '=' + encodeURIComponent(x));
    });
    return ENDPOINT + '?' + parts.join('&');
  }

  var api = { cleanPath: cleanPath, cleanReferrer: cleanReferrer, countUrl: countUrl, LIVE: LIVE, ENDPOINT: ENDPOINT };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; } // Node tests

  function shouldCount() {
    var loc = root.location;
    if (!LIVE.test(loc.hostname)) return false;
    try { if (root.self !== root.top) return false; } catch (e) { return false; }
    if (root.document.visibilityState === 'prerender') return false;
    return true;
  }

  /** Count one page view. opts.path / opts.title override the cleaned defaults. */
  root.betanycCount = function (opts) {
    opts = opts || {};
    if (!shouldCount()) return null;
    var loc = root.location;
    var url = countUrl({
      p: opts.path || cleanPath(loc.href),
      t: opts.title !== undefined ? opts.title : root.document.title,
      r: cleanReferrer(root.document.referrer, loc.hostname),
      s: root.screen ? root.screen.width : '',
      b: root.navigator && root.navigator.webdriver ? 153 : 0,
      rnd: Math.random().toString(36).slice(2, 7),
    });
    var nav = root.navigator;
    if (!nav || !nav.sendBeacon || !nav.sendBeacon(url)) {
      var img = root.document.createElement('img');
      img.src = url; img.alt = ''; img.setAttribute('aria-hidden', 'true');
      img.style.position = 'absolute'; img.style.width = '1px'; img.style.height = '1px'; img.style.bottom = '0';
      img.addEventListener('load', function () { if (img.parentNode) img.parentNode.removeChild(img); });
      (root.document.body || root.document.documentElement).appendChild(img);
    }
    return url;
  };

  if (!root.betanycCountManual) {
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', function () { root.betanycCount(); });
    else root.betanycCount();
  }
})(typeof window !== 'undefined' ? window : this);
