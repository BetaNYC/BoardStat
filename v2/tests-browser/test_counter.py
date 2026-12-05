"""GoatCounter (2026-12-04): the visit counter in a real browser.

- On localhost it never counts: the `context` fixture fails the test if the page asks for
  anything outside localhost, so a request to betanyc.goatcounter.com would fail it.
- On beta.nyc it counts once, with no address in it. The live host is simulated: every
  https://www.beta.nyc/boardstat/ request is answered from v2/site by Playwright's request
  routing, and the count request is recorded and answered locally. Nothing reaches the
  internet. These tests need no .vendor cache.
"""
import mimetypes
from urllib.parse import parse_qs, urlsplit

from conftest import V2

SITE = V2 / "site"
LIVE = "https://www.beta.nyc/boardstat/"
ADDR = "LA GUARDIA AIRPORT"


def test_never_counts_on_localhost(page, base_url):
    page.goto(base_url + "glossary.html?geo=cd&id=480&addr=LA%20GUARDIA%20AIRPORT")
    page.wait_for_load_state("load")
    assert page.evaluate("window.betanycCountManual") is True
    assert page.evaluate("typeof window.betanycCount") == "function"
    # The counter's own live-host check: on localhost it returns null and sends nothing.
    assert page.evaluate("window.betanycCount()") is None


def _live_context(browser, counts):
    ctx = browser.new_context()

    def handle(route):
        url = route.request.url
        parts = urlsplit(url)
        if parts.hostname == "betanyc.goatcounter.com":
            counts.append(url)
            return route.fulfill(status=200, body=b"", headers={"content-type": "image/gif"})
        if url.startswith(LIVE):
            rel = parts.path[len("/boardstat/"):] or "index.html"
            f = SITE / rel
            if f.is_file():
                ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
                return route.fulfill(status=200, body=f.read_bytes(), headers={"content-type": ctype})
        return route.abort("internetdisconnected")  # Google's tag, the CDN, data: not needed here

    ctx.route("**/*", handle)
    return ctx


def test_counts_once_on_beta_nyc_with_no_address(browser):
    counts: list[str] = []
    ctx = _live_context(browser, counts)
    try:
        p = ctx.new_page()
        p.goto(LIVE + "address.html?geo=cd&id=480&addr=LA%20GUARDIA%20AIRPORT&start=2025-01-01#x")
        p.wait_for_load_state("load")
        p.wait_for_timeout(500)
        assert len(counts) == 1, counts
        q = parse_qs(urlsplit(counts[0]).query)
        assert q["p"] == ["www.beta.nyc/boardstat/address.html?geo=cd&id=480"]
        assert q["t"] == ["Address · BoardStat 2.0 (prototype)"]
        assert "LA GUARDIA" not in counts[0].upper().replace("%20", " ").replace("+", " ")
        assert "2025" not in counts[0]
    finally:
        ctx.close()
