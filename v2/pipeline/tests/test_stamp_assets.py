"""stamp_assets.py: every page names the version of the code it loads, in folders under js2/ too, so nobody keeps old code
for 120 days; and asks at once for what it needs to start (#228)."""
import json
import re
import sys
from pathlib import Path

import pytest

V2 = Path(__file__).resolve().parents[2]
SITE = V2 / "site"
sys.path.insert(0, str(V2))
import stamp_assets  # noqa: E402

PAGES = sorted(p.name for p in SITE.glob("*.html"))


@pytest.mark.parametrize("name", PAGES)
def test_the_pages_are_stamped(name):
    """The committed pages carry the hash of every script, style and module as it is now."""
    html = (SITE / name).read_text()
    for file, version in re.findall(r'(?:href|src)="((?:css|js)/[^"?]+)(?:\?v=(\w+))?"', html):
        assert version == stamp_assets.short_hash(SITE / file), f"{name}: {file} is out of date. Run python3 v2/stamp_assets.py"
    imports = json.loads(re.search(r'<script type="importmap">(.*?)</script>', html)[1])["imports"]
    ours = {k: v for k, v in imports.items() if k.startswith("./js2/")}
    assert sorted(ours) == [f"./{m}" for m in stamp_assets.modules_of(html)[0]], name
    for key, url in ours.items():
        assert url == f"{key}?v={stamp_assets.short_hash(SITE / key[2:])}", f"{name}: {key} is out of date. Run python3 v2/stamp_assets.py"


@pytest.mark.parametrize("name", PAGES)
def test_only_code_is_asked_for_ahead(name):
    """A web address inside the code, like the report form's, is not a module: asking for it would send a request."""
    html = (SITE / name).read_text()
    ahead = re.findall(r'<link rel="modulepreload" href="([^"]+)">', html)
    assert all(re.match(r"js2/[\w./-]+\.js\?v=\w+$|https://cdn\.jsdelivr\.net/npm/[^/]+@\d+\.\d+\.\d+/", u) for u in ahead), ahead
    assert len(set(ahead)) == len(ahead)
    if ahead:  # an import map has to come before the first module of any kind
        assert html.index('type="importmap"') < html.index("modulepreload")


def test_the_address_page_starts_with_all_its_code():
    html = (SITE / "address.html").read_text()
    for name in ("js2/data311.js", "js2/address/rows.js", "js2/address/count.js", "js2/ui/pickers.js"):
        assert f'<link rel="modulepreload" href="{name}?v=' in html, name
    # What is read later is versioned too, but not asked for ahead.
    assert '"./js2/typechanges.js"' in html and 'modulepreload" href="js2/typechanges' not in html


def test_the_shared_core_is_stamped_like_our_own_code():
    html = (SITE / "explore.html").read_text()
    for name in ("js2/core/columns.js", "js2/core/near.js", "js2/ui/shell.js", "js2/state/state.js"):
        assert f'<link rel="modulepreload" href="{name}?v={stamp_assets.short_hash(SITE / name)}"' in html, name


def test_the_front_page_is_the_map_page():
    """index.html is explore.html with more in its <head>; stamp_assets.py makes it."""
    assert (SITE / "index.html").read_text() == stamp_assets.front_page((SITE / "explore.html").read_text())
    front = (SITE / "index.html").read_text()
    assert "location.hash === '#addr'" in front and 'rel="canonical" href="https://www.beta.nyc/boardstat/"' in front
