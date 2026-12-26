"""Shared setup for the browser tests (#186).

- The site is served by v2/serve.py's own handler, on 127.0.0.1 and a free port, with
  `fixture-data/` at /data/ (a small slice of the published build; see make_fixture.py).
- Chromium starts with every host name resolving to nothing except localhost
  (--host-resolver-rules), so a request that is not served locally fails instead of
  reaching the internet. NYC Open Data and every other service are out of reach.
- The pinned libraries the pages load from cdn.jsdelivr.net (DuckDB-WASM, Plot, MapLibre,
  UI SDK), and the Parquet extension DuckDB-WASM loads from extensions.duckdb.org, are
  answered from a local cache, `.vendor/`, by Playwright's request routing (which also
  sees the DuckDB worker's requests).
  Fill it once, with network access, by running the tests with BOARDSTAT_RECORD_VENDOR=1.
  That run fetches from those two hosts only; every other host stays blocked.
- The explore map (#206) reads BetaNYC's shared 311 files at data.beta.nyc. Those requests are
  answered from `fixture-data/shared/` (see make_shared_fixture.py), byte ranges included.
- A test fails if the page asked for anything outside localhost and the cache, or logged a
  console error (QA round 1), except the one listed in ALLOWED_CONSOLE_ERRORS.
- A test can refuse a URL on purpose (`network.refuse`), to check what the page does
  without it.
"""
import datetime as dt
import hashlib
import json
import os
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from playwright.sync_api import Page, sync_playwright

HERE = Path(__file__).resolve().parent
V2 = HERE.parent
FIXTURE = HERE / "fixture-data"
VENDOR = HERE / ".vendor"
VENDOR_HOSTS = {"cdn.jsdelivr.net", "extensions.duckdb.org"}  # extensions.duckdb.org: DuckDB-WASM loads its Parquet reader from there
SHARED = FIXTURE / "shared"
SHARED_URL = "https://data.beta.nyc/311/"
# What time every page of every test thinks it is: an hour after the practice data was made. On the real clock the pages would say, rightly,
# that the data is days old, and a test would pass or fail by the day it is run.
NOW = dt.datetime.fromisoformat(json.loads((SHARED / "files.json").read_text())["generated_at"]) + dt.timedelta(hours=1)
LOCAL_HOSTS = {"127.0.0.1", "localhost"}
RECORD = os.environ.get("BOARDSTAT_RECORD_VENDOR") == "1"
# Chromium's DNS: every name fails except localhost. Routing still answers CDN URLs from
# the cache, because Playwright fulfills a routed request before any DNS lookup.
# On a Mac, draw the maps with the graphics chip. Without it they are drawn by the processor, which every other test then waits for.
GPU_ARGS = ["--use-angle=metal"] if sys.platform == "darwin" else []
OFFLINE_ARGS = ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1"]

sys.path.insert(0, str(V2))
import serve  # noqa: E402  (v2/serve.py)

# Console errors a test may log without failing, matched against the message and its URL.
# The fixture has no street map (data/basemap/, about 240 MB, README "How to run"), so
# map.js's first check of basemap.json answers 404, and the map falls back to district
# outlines on a blank background, as the README says it does.
ALLOWED_CONSOLE_ERRORS = ["/data/basemap/basemap.json"]

# The fixture district: Queens Joint Interest Area 480 (see make_fixture.py).
DISTRICT_PATH = "district.html?geo=cd&id=480&old=1"  # without old=1 it opens the explore map (#216)
MAP_PATH = "map.html?geo=cd&id=480&old=1"  # without old=1 it opens the explore map (#206)
ADDRESS_PATH = "address.html?geo=cd&id=480&addr=LA%20GUARDIA%20AIRPORT"


def vendor_file(url: str) -> Path:
    parts = urlsplit(url)
    key = hashlib.sha256(url.encode()).hexdigest()[:16]
    name = parts.path.strip("/").replace("/", "__").replace("+", "plus")[-120:]
    return VENDOR / parts.hostname / f"{key}-{name}"


def fulfill_shared(route, body: bytes | None = None) -> None:
    """A file of fixture-data/shared/, or `body`, whole or the bytes asked for, as data.beta.nyc answers."""
    if body is None:
        body = (SHARED / urlsplit(route.request.url).path.removeprefix("/311/")).read_bytes()
    headers = {"access-control-allow-origin": "*", "access-control-allow-headers": "range", "content-type": "application/octet-stream",
               "access-control-expose-headers": "Content-Range, ETag", "etag": f'"{hashlib.sha256(body).hexdigest()[:12]}"'}
    asked = serve.RANGE_RE.match(route.request.headers.get("range", ""))
    if not asked:
        return route.fulfill(status=200, body=body, headers=headers)
    a, b = int(asked[1]), min(int(asked[2]), len(body) - 1)
    route.fulfill(status=206, body=body[a : b + 1], headers={**headers, "content-range": f"bytes {a}-{b}/{len(body)}"})


@pytest.fixture(scope="session")
def base_url():
    handler = serve.make_handler(serve.SITE, FIXTURE)
    handler.func.log_message = lambda *a: None  # keep test output quiet
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}/"
    httpd.shutdown()


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch(args=GPU_ARGS + ([] if RECORD else OFFLINE_ARGS))
        plain = b.new_context

        def new_context(**kw):
            ctx = plain(**kw)
            ctx.clock.set_fixed_time(NOW)  # timers still run
            return ctx
        b.new_context = new_context
        yield b
        b.close()


class Network:
    """What the page asked for outside localhost: served from the cache, or blocked."""

    def __init__(self):
        self.blocked: list[str] = []
        self.vendor: list[tuple[str, int]] = []  # (url, bytes) answered from the cache
        self.refuse: list[str] = []  # URL parts a test refuses on purpose
        self.refused: list[str] = []  # the URLs it refused
        self.asked: list[str] = []  # every URL the page asked for, with what it sent

    def handle(self, route):
        url = route.request.url
        host = urlsplit(url).hostname or ""
        self.asked.append(("HEAD " if route.request.method == "HEAD" else "") + url + (route.request.post_data or ""))
        if any(part in url for part in self.refuse):
            self.refused.append(url)
            return route.abort("connectionrefused")
        if host in LOCAL_HOSTS:
            return route.continue_()
        if url.startswith(SHARED_URL):
            return fulfill_shared(route)
        if host in VENDOR_HOSTS:
            path = vendor_file(url)
            meta = path.with_suffix(path.suffix + ".json")
            if RECORD and not path.exists():
                resp = route.fetch()
                if resp.ok:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(resp.body())
                    meta.write_text(json.dumps({"url": url, "status": resp.status, "content-type": resp.headers.get("content-type", "")}))
            if path.exists():
                info = json.loads(meta.read_text())
                body = path.read_bytes()
                self.vendor.append((url, len(body)))
                return route.fulfill(status=info["status"], body=body, headers={
                    "content-type": info["content-type"], "access-control-allow-origin": "*",
                })
        self.blocked.append(url)
        return route.abort("internetdisconnected")


@pytest.fixture()
def network():
    return Network()


# Every page a test opens is a first visit: the parts of the 311 files a page keeps in the browser (js2/data/parts.js) are off,
# so a test can count on the page asking for them. test_store.py turns them on.
FIRST_VISIT = "Object.defineProperty(window, 'caches', { value: undefined })"


@pytest.fixture()
def context(browser, network):
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    ctx.add_init_script(FIRST_VISIT)
    ctx.route("**/*", network.handle)
    yield ctx
    ctx.unroute_all(behavior="ignoreErrors")  # a file still on its way when a test ends is not an error
    ctx.close()
    missing = [u for u in network.blocked if urlsplit(u).hostname in VENDOR_HOSTS]
    assert not missing, (
        "These library files are not in v2/tests-browser/.vendor/. Run the tests once with "
        "BOARDSTAT_RECORD_VENDOR=1 (needs network access to cdn.jsdelivr.net):\n" + "\n".join(missing)
    )
    assert not network.blocked, "The page asked for something outside localhost:\n" + "\n".join(network.blocked)


@pytest.fixture()
def page(context) -> Page:
    p = context.new_page()
    errors: list[str] = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.errors = errors
    console: list[str] = []
    p.on("console", lambda m: m.type == "error" and console.append(f"{m.text} ({m.location.get('url', '')})"))
    p.console_errors = console
    p.allow_console = list(ALLOWED_CONSOLE_ERRORS)  # a test may add to it
    yield p
    unexpected = [c for c in console if not any(a in c for a in p.allow_console)]
    assert not unexpected, "The page logged console errors:\n" + "\n".join(unexpected)


def wait_for_data(page: Page, timeout: float = 60_000) -> None:
    """The district or map page has loaded its rows and counted them ("N requests match.")."""
    page.wait_for_function(
        "() => /requests? match/.test(document.getElementById('status')?.textContent || '')",
        timeout=timeout,
    )


@pytest.fixture()
def district(page, base_url) -> Page:
    page.goto(base_url + DISTRICT_PATH)
    wait_for_data(page)
    return page


def big(body: bytes, pad: int = 60_000) -> bytes:
    """The same Parquet file with a gap before its index, so the page has to read its parts one by one, as it does a real one."""
    at = len(body) - 8 - int.from_bytes(body[-8:-4], "little")
    return body[:at] + b"\0" * pad + body[at:]


@pytest.fixture()
def server(page):
    """What data.beta.nyc answers, in the test's hands: .files (path: bytes) goes over the fixture, .hold keeps every answer back (or, if it is
    words, the answers for paths with those words) until .let_go()."""
    class Server:
        def __init__(self):
            self.files, self.waiting, self.hold = {}, [], False

        def path(self, route):
            return urlsplit(route.request.url).path.removeprefix("/311/")

        def answer(self, route):
            fulfill_shared(route, self.files.get(self.path(route)))

        def handle(self, route):
            held = self.hold in self.path(route) if isinstance(self.hold, str) else self.hold
            self.waiting.append(route) if held else self.answer(route)

        def let_go(self, fail=False):
            """Answer what waits, and what it asks for next."""
            self.hold = fail
            for _ in range(12):
                now, self.waiting = self.waiting, []
                for r in now:
                    r.abort("connectionrefused") if fail else self.answer(r)
                page.wait_for_timeout(100)
            self.hold = False

        def years(self, change):
            """Change the list of files, in place."""
            d = json.loads(self.files.get("files.json") or (SHARED / "files.json").read_bytes())
            change(d)
            self.files["files.json"] = json.dumps(d).encode()

    s = Server()

    def pad(d):
        for y in d["years"]:
            f = y["files"][0]
            s.files[f["path"]] = big((SHARED / f["path"]).read_bytes())
            f["bytes"] = len(s.files[f["path"]])
    s.years(pad)
    page.route("**/data.beta.nyc/311/**", s.handle)
    page.allow_console.append("ERR_CONNECTION_REFUSED")
    yield s
    page.unroute_all(behavior="ignoreErrors")
