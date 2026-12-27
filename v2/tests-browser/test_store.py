"""The parts of the 311 files a page reads stay in the browser (js2/data/parts.js), so a second visit asks for almost nothing (2.0, #228)."""
import base64
import json
import struct
from urllib.parse import unquote, urlsplit

import pytest
import serve
from conftest import ADDRESS_PATH, SHARED, big, fulfill_shared, wait_for_data

KEPT = "async () => (await (await caches.open('boardstat-311')).keys()).map((r) => r.url)"
AREA = "explore.html?geo=cd&id=480"


def ready(page):
    page.wait_for_selector("body[data-ready]", state="attached", timeout=30_000)
    page.wait_for_function("() => boardstatMap.ready")


def parts(network):
    """The parts of files the page read. On a second visit it also asks which version of each file is on the server (HEAD), which reads nothing."""
    return [u for u in network.asked if ".parquet" in u and "data.beta.nyc" in u and not u.startswith("HEAD ")]


def test_a_second_visit_reads_no_data_again(browser, base_url, network):
    ctx = browser.new_context()
    ctx.route("**/*", network.handle)
    page = ctx.new_page()
    page.goto(base_url + AREA)
    ready(page)
    page.wait_for_timeout(500)
    first, total = len(parts(network)), page.locator("#total").inner_text()
    assert first > 5
    network.asked.clear()
    page.reload()
    ready(page)
    assert parts(network) == [] and page.locator("#total").inner_text() == total
    asked = [u for u in network.asked if u.startswith("HEAD ")]
    assert 0 < len(asked) == len(set(asked)) <= 6  # once for each file
    # The names of what is kept say which file and which bytes, and nothing else.
    kept = page.evaluate(KEPT)
    assert len(kept) >= first and all(u.startswith("https://data.beta.nyc/311/20") and "&bytes=" in u for u in kept)
    # The files are made again every night. Then the old parts are dropped, and the new files are read.
    doc = json.loads((SHARED / "files.json").read_text())
    doc["generated_at"] = "2099-01-02T03:04:05Z"
    page.route("**/311/files.json", lambda r: r.fulfill(status=200, body=json.dumps(doc), headers={"access-control-allow-origin": "*", "content-type": "application/json"}))
    page.reload()
    ready(page)
    assert parts(network) and all("2099-01-02" in u for u in parts(network))
    page.wait_for_function("async () => (await (await caches.open('boardstat-311')).keys()).every((r) => r.url.includes('2099-01-02'))")
    ctx.close()


def test_a_version_check_with_no_answer_does_not_hold_the_page(browser, base_url, network):
    ctx = browser.new_context()
    ctx.route("**/*", lambda r: None if r.request.method == "HEAD" else network.handle(r))
    page = ctx.new_page()
    for _ in range(2):  # the second time there is something kept, so it asks
        page.goto(base_url + AREA)
        page.wait_for_selector("body[data-ready]", state="attached", timeout=15_000)
        page.wait_for_function("() => boardstatMap.ready", timeout=15_000)
        page.wait_for_timeout(500)
    assert page.evaluate("boardstatMap.n") > 1000
    ctx.close()


def test_another_builds_bytes_do_not_stay(browser, base_url, network):
    """During an upload a file can be the next night's while the list is still the last one's, and have the same size. What was read then must not
    be what the page shows once the right file is there (it cannot see that the first time: the list has no version for each file)."""
    right, other = ((SHARED / f"{y}/nyc-311-{y}-monthly-counts.parquet").read_bytes() for y in (2026, 2025))
    size = max(len(right), len(other)) + 40_000
    right, other = (big(b, size - len(b)) for b in (right, other))
    doc = json.loads((SHARED / "files.json").read_text())
    doc["years"][-1]["counts_bytes"] = size
    now = {"files.json": json.dumps(doc).encode(), "2026/nyc-311-2026-monthly-counts.parquet": other}
    ctx = browser.new_context()
    ctx.route("**/*", network.handle)
    ctx.route("**/data.beta.nyc/311/**", lambda r: fulfill_shared(r, now.get(urlsplit(r.request.url).path.removeprefix("/311/"))))
    page = ctx.new_page()
    page.goto(base_url + "explore.html?start=2026-06-01&end=2026-06-30")
    page.wait_for_function("async () => (await (await caches.open('boardstat-311')).keys()).some((r) => r.url.includes('2026-monthly-counts'))")
    page.wait_for_timeout(500)
    wrong = page.locator("#total").inner_text()
    now["2026/nyc-311-2026-monthly-counts.parquet"] = right
    page.reload()
    ready(page)
    page.wait_for_timeout(300)
    n = page.evaluate("boardstatMap.n")
    assert n > 1000 and f"{n:,}" in page.locator("#total").inner_text() and f"{n:,}" not in wrong
    ctx.close()


@pytest.mark.parametrize("path", [AREA, ADDRESS_PATH])
def test_a_page_with_another_versions_scripts_says_so(browser, base_url, network, path):
    """Right after an undo: the page is the new one, and the script it asks for is the old one, which the browser then keeps under the new one's address."""
    ctx = browser.new_context()
    ctx.route("**/*", network.handle)
    page = ctx.new_page()
    page.route("**/js2/data311.js*", lambda r: r.fulfill(status=200, body="export const old = 1;", content_type="text/javascript", headers={"cache-control": "max-age=10368000"}))
    page.goto(base_url + path)
    again = page.get_by_role("button", name="Load it again")
    again.wait_for()
    assert "This page did not open." in page.locator("[data-boot]").inner_text()
    page.unroute("**/js2/data311.js*")
    with page.expect_navigation():
        again.click()
    ready(page) if path == AREA else wait_for_data(page)
    assert again.count() == 0
    ctx.close()


def test_the_address_page_keeps_no_address(browser, base_url, network):
    ctx = browser.new_context()
    ctx.route("**/*", network.handle)
    page = ctx.new_page()
    page.goto(base_url + ADDRESS_PATH)
    wait_for_data(page)
    page.wait_for_function("() => document.getElementById('f-type').items?.length > 0")
    kept = page.evaluate(KEPT)
    assert kept and not any("GUARDIA" in u.upper() for u in kept)
    assert page.evaluate("JSON.stringify(localStorage) + JSON.stringify(sessionStorage)") == "{}{}"
    network.asked.clear()
    page.reload()
    wait_for_data(page)
    assert parts(network) == []
    ctx.close()


# ------------------------------------------------------------------ the street map (data/basemap/), which the server sends with no rule for how long to keep it


def tiny_street_map() -> bytes:
    """A PMTiles v3 file (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md) with one tile for the whole world, and nothing in it."""
    tile = b"\x1a\x0c" + b"\x78\x02" + b"\x0a\x05earth" + b"\x28\x80\x20"  # one empty layer: version 2, "earth", 4096 wide
    root = bytes([1, 0, 1, len(tile), 1])  # one entry: tile 0, once, this long, at the start
    at = [127, 127 + len(root), 127 + len(root) + 2]
    head = b"PMTiles\x03" + struct.pack("<11Q", at[0], len(root), at[1], 2, at[2], 0, at[2], len(tile), 1, 1, 1)
    head += struct.pack("<6B", 1, 1, 1, 1, 0, 0) + struct.pack("<4i", -1800000000, -850000000, 1800000000, 850000000) + struct.pack("<Bii", 0, 0, 0)
    assert len(head) == 127
    return head + root + b"{}" + tile + bytes(20_000)  # longer than the first look at it, like the real one


class Streets:
    def __init__(self):
        self.asked, self.built = [], "2026-11-04T12:00:06Z"
        self.files = {"nyc.pmtiles": tiny_street_map(), "sprites/grayscale.json": b"{}", "sprites/grayscale@2x.json": b"{}",
                      "png": base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")}

    def __call__(self, route):
        name = unquote(urlsplit(route.request.url).path.split("/basemap/")[1])
        asked = serve.RANGE_RE.match(route.request.headers.get("range", ""))
        self.asked.append((name, asked and asked[0], urlsplit(route.request.url).query))
        if name == "basemap.json":
            return route.fulfill(status=200, body=json.dumps({"built": self.built}), content_type="application/json")
        body = self.files["png"] if name.endswith(".png") else b"\x0a\x0d\x0a\x04Noto\x12\x050-255" if name.endswith(".pbf") else self.files[name]
        if not asked:
            return route.fulfill(status=200, body=body)
        a, b = int(asked[1]), min(int(asked[2]), len(body) - 1)
        route.fulfill(status=206, body=body[a : b + 1], headers={"content-range": f"bytes {a}-{b}/{len(body)}"})

    def big(self) -> list:
        """What was asked for beyond the first look at each file."""
        return [x for x in self.asked if (x[0].endswith((".pmtiles", ".pbf"))) and x[1] != "bytes=0-7"]


def test_the_street_map_is_read_once_until_there_is_a_new_one(browser, base_url, network):
    streets = Streets()
    ctx = browser.new_context(geolocation={"latitude": 40.7740, "longitude": -73.8730}, permissions=["geolocation"])
    ctx.route("**/*", network.handle)
    ctx.route("**/data/basemap/**", streets)
    page = ctx.new_page()
    page.goto(base_url + AREA)
    ready(page)
    page.wait_for_timeout(500)
    assert page.locator(".map-error").count() == 0
    first = streets.big()
    assert {x[0] for x in first} >= {"nyc.pmtiles"} and all(x[2] == "v=2026-11-04T12%3A00%3A06Z" for x in first)
    streets.asked.clear()
    page.reload()
    ready(page)
    page.wait_for_timeout(500)
    assert streets.big() == [] and page.locator(".map-error").count() == 0
    streets.built = "2027-02-01T00:00:00Z"  # a new street map
    page.reload()
    ready(page)
    page.wait_for_timeout(500)
    assert streets.big() and all("2027-02-01" in x[2] for x in streets.big())
    kept = "async () => (await (await caches.open('boardstat-streets')).keys()).map((r) => r.url)"
    now = page.evaluate(kept)
    assert now and all("2027-02-01" in u for u in now)
    # After "Near me", nothing more is kept: the streets around someone say about where they are.
    page.evaluate("async () => { const c = await caches.open('boardstat-streets'); for (const k of await c.keys()) await c.delete(k); }")
    page.evaluate("document.querySelector('#near').click()")
    page.locator("#card h2", has_text="Near you").wait_for()
    page.wait_for_timeout(800)
    page.evaluate("fetch('data/basemap/basemap.json')")
    assert page.evaluate(kept) == []
    ctx.close()
