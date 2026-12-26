#!/usr/bin/env python3
"""Stamp BoardStat 2.0's CSS and JS links with a content hash, so browsers fetch new code.

beta.nyc's server tells browsers to keep .js and .css files for 120 days
(cache-control: max-age=10368000; HTML pages get max-age=0). Without a version in
the URL, visitors would keep running old code after an upload.

What it does, for every site/*.html:
- css/x.css and js/x.js links get ?v=<hash of that file>, in folders under js/ too.
- An import map is written between the importmap markers, mapping each
  ./js/<module>.js to ./js/<module>.js?v=<hash>. Modules import each other as
  './lib.js'; the browser resolves that to the same URL as the map key and then
  uses the stamped URL (https://html.spec.whatwg.org/multipage/webappapis.html#import-maps).
  A page's map lists only the modules that page can load, found by following the imports.
- The pinned third-party entries in site/js/vendor-importmap.json (UI SDK, #187) are
  merged into the same map on the pages that load js/uisdk.js: a page has one import map.

Safe to run again: it replaces old stamps. Run it before every upload.
Usage: python3 v2/stamp_assets.py
"""
import hashlib
import json
import re
from pathlib import Path

SITE = Path(__file__).resolve().parent / "site"
VENDOR_MAP = SITE / "js" / "vendor-importmap.json"
START, END = "<!-- importmap:start -->", "<!-- importmap:end -->"


def short_hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:10]


# import ... from './x.js', export ... from './x.js', import './x.js' and import('./x.js')
IMPORT = re.compile(r"""(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}/[^'"]+\.js)['"]""")


def modules_of(html: str) -> list[str]:
    """The modules a page can load, as paths under site/, from its module scripts and what they import."""
    todo = re.findall(r'<script type="module" src="(js/[^"?]+)', html) + [f"js/{m}" for m in re.findall(r"import\('\./js/([^']+)'\)", html)]
    seen: set[str] = set()
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        source = SITE / name
        for other in IMPORT.findall(source.read_text()):
            todo.append((source.parent / other).resolve().relative_to(SITE.resolve()).as_posix())
    return sorted(seen)


def main() -> None:
    versions = {p.relative_to(SITE).as_posix(): short_hash(p) for kind in ("js", "css") for p in sorted((SITE / kind).rglob(f"*.{kind}"))}
    vendor = json.loads(VENDOR_MAP.read_text()) if VENDOR_MAP.exists() else {}

    def stamp(m: re.Match) -> str:
        return f'{m[1]}="{m[2]}?v={versions[m[2]]}"' if m[2] in versions else m[0]

    for page in sorted(SITE.glob("*.html")):
        html = page.read_text()
        html = re.sub(r'(href|src)="((?:css|js)/[\w./-]+\.(?:css|js))(?:\?v=\w+)?"', stamp, html)
        modules = modules_of(html)
        importmap: dict = {"imports": {f"./{name}": f"./{name}?v={versions[name]}" for name in modules}}
        if "js/uisdk.js" in modules:
            importmap["imports"].update(vendor.get("imports", {}))
            importmap["scopes"] = vendor["scopes"]
        block = f'{START}\n  <script type="importmap">{json.dumps(importmap, separators=(",", ":"))}</script>\n  {END}'
        if START in html:
            html = re.sub(re.escape(START) + r".*?" + re.escape(END), lambda _: block, html, flags=re.S)
        else:  # first run: the import map must come before any module script
            html = html.replace("</head>", f"  {block}\n</head>", 1)
        page.write_text(html)
        print(f"stamped {page.name}: {len(modules)} modules")


if __name__ == "__main__":
    main()
