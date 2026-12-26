#!/usr/bin/env python3
"""Stamp BoardStat 2.0's CSS and JS links with a content hash, so browsers fetch new code.

beta.nyc's server tells browsers to keep .js and .css files for 120 days
(cache-control: max-age=10368000; HTML pages get max-age=0). Without a version in
the URL, visitors would keep running old code after an upload.

What it does, for every site/*.html:
- css/x.css and js2/x.js links get ?v=<hash of that file>, in folders under js2/ too.
- An import map is written between the importmap markers, mapping each
  ./js2/<module>.js to ./js2/<module>.js?v=<hash>. Modules import each other as
  './lib.js'; the browser resolves that to the same URL as the map key and then
  uses the stamped URL (https://html.spec.whatwg.org/multipage/webappapis.html#import-maps).
  A page's map lists only the modules that page can load, found by following the imports.
- The pinned third-party entries in site/js2/vendor-importmap.json (UI SDK, #187) are
  merged into the same map on the pages that load js2/uisdk.js: a page has one import map.
- After it, a <link rel="modulepreload"> for every module the page needs to start, so a phone asks for
  all of them at once. Without it, it learns about each one only from the one that imports it.

- index.html, the front page, is made again from explore.html: the map itself, at the site's own address, so a
  visitor does not wait for one page to send them to another. Only its <head> has more (FRONT, below).

The scripts of 2.0 are in js2/, not in js/ as 1.1's are: nothing is deleted on the server, so a page of 1.1 that is still open, or an upload
that stopped half way, keeps all of its own scripts (tests-browser/test_old_pages.py). Never put a file in js/ again.

Safe to run again: it replaces old stamps. Run it before every upload.
Usage: python3 v2/stamp_assets.py            stamp every page
       python3 v2/stamp_assets.py --check    change nothing; fail if a page is not stamped as it should be
"""
import hashlib
import json
import re
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parent / "site"
VENDOR_MAP = SITE / "js2" / "vendor-importmap.json"
# What the front page says about itself to search engines and link previews, and where its old address-box links go.
FRONT = '''<title>BoardStat</title>
  <!-- Made from explore.html by v2/stamp_assets.py. Change that page, not this one. -->
  <script>if (location.hash === '#addr') location.replace('choose.html' + location.search + location.hash); // the address box moved there</script>
  <meta name="description" content="What New Yorkers report to 311, on one map: community boards, council districts, neighborhoods, police precincts, boroughs and the whole city. From BetaNYC.">
  <meta property="og:title" content="BoardStat">
  <meta property="og:description" content="What New Yorkers report to 311, on one map. From BetaNYC.">
  <meta property="og:url" content="https://www.beta.nyc/boardstat/">
  <meta property="og:type" content="website">
  <link rel="canonical" href="https://www.beta.nyc/boardstat/">'''
START, END = "<!-- importmap:start -->", "<!-- importmap:end -->"


def short_hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:10]


# import ... from './x.js', export ... from './x.js' and import './x.js'. LATER: import('./x.js'), read when needed.
IMPORT = re.compile(r"""^(?:import|export|\})[^'"=]*?['"](\.{1,2}/[^'"]+\.js|https://[^'"]+)['"];?\s*(?://.*)?$""", re.M)
LATER = re.compile(r"""\bimport\(\s*['"](\.{1,2}/[^'"]+\.js)['"]""")


def modules_of(html: str) -> tuple[list[str], list[str]]:
    """The modules a page can load, as paths under site/, from its module scripts and what they import. Second, the ones
    it needs to start, libraries from other sites included, in the order they are found."""
    start = re.findall(r'<script type="module" src="(js2/[^"?]+)', html)
    seen: dict[str, bool] = {}  # name: does the page need it to start?
    todo = [(name, True) for name in start]
    while todo:
        name, now = todo.pop(0)
        if name in seen and (seen[name] or not now):
            continue
        seen[name] = now
        if name.startswith("https://"):
            continue
        source = SITE / name
        text = source.read_text()
        path = lambda x: x if x.startswith("https://") else (source.parent / x).resolve().relative_to(SITE.resolve()).as_posix()  # noqa: B023, E731
        todo += [(path(x), now) for x in IMPORT.findall(text)] + [(path(x), False) for x in LATER.findall(text)]
    return sorted(n for n in seen if not n.startswith("https://")), [n for n, now in seen.items() if now and n not in start]


def front_page(explore: str) -> str:
    title = "<title>Map · BoardStat</title>"
    assert explore.count(title) == 1, "explore.html has no title to replace"
    return explore.replace(title, FRONT)


def stamped() -> dict[Path, str]:
    """Every page as it should be."""
    out = {}
    texts = {page: page.read_text() for page in sorted(SITE.glob("*.html"))}
    texts[SITE / "index.html"] = front_page(texts[SITE / "explore.html"])
    versions = {p.relative_to(SITE).as_posix(): short_hash(p) for folder, kind in (("js2", "js"), ("css", "css")) for p in sorted((SITE / folder).rglob(f"*.{kind}"))}
    vendor = json.loads(VENDOR_MAP.read_text()) if VENDOR_MAP.exists() else {}

    def stamp(m: re.Match) -> str:
        return f'{m[1]}="{m[2]}?v={versions[m[2]]}"' if m[2] in versions else m[0]

    for page, html in texts.items():
        html = re.sub(r'(href|src)="((?:css|js)/[\w./-]+\.(?:css|js))(?:\?v=\w+)?"', stamp, html)
        modules, first = modules_of(html)
        importmap: dict = {"imports": {f"./{name}": f"./{name}?v={versions[name]}" for name in modules}}
        if "js2/uisdk.js" in modules:
            importmap["imports"].update(vendor.get("imports", {}))
            importmap["scopes"] = vendor["scopes"]
            first = []  # the older pages stay as they are (#223)
        block = f'{START}\n  <script type="importmap">{json.dumps(importmap, separators=(",", ":"))}</script>\n' + "".join(
            f'  <link rel="modulepreload" href="{name}?v={versions[name]}">\n' if name in versions else f'  <link rel="modulepreload" href="{name}">\n' for name in first) + f'  {END}'
        if START in html:
            html = re.sub(re.escape(START) + r".*?" + re.escape(END), lambda _: block, html, flags=re.S)
        else:  # first run: the import map must come before any module script
            html = html.replace("</head>", f"  {block}\n</head>", 1)
        out[page] = html
    return out


def main() -> int:
    pages = stamped()
    if "--check" in sys.argv[1:]:
        old = [page.name for page, html in pages.items() if page.read_text() != html]
        if old:
            print(f"not stamped: {', '.join(old)}. Run python3 v2/stamp_assets.py and commit.")
        return 1 if old else 0
    for page, html in pages.items():
        page.write_text(html)
    print(f"stamped {len(pages)} pages")
    return 0


if __name__ == "__main__":
    sys.exit(main())
