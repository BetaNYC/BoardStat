"""Data that is late, broken, half there or newer than the page (#228). The page never shows a wrong number: not the last
choice's, not 0 for what is missing, and not one put together from two nights' files."""
import json
import re
from urllib.parse import urlsplit

import pytest
from conftest import ADDRESS_PATH, FIXTURE, SHARED, fulfill_shared, wait_for_data
from test_explore import AREA, go, n

JANUARY = FIXTURE / "january"
JUNE = AREA + "&start=2026-06-01&end=2026-06-30"  # needs 2025 and 2026, not 2024


def big(body: bytes, pad: int = 60_000) -> bytes:
    """The same Parquet file with a gap before its index, so the page has to read its parts one by one, as it does a real one."""
    at = len(body) - 8 - int.from_bytes(body[-8:-4], "little")
    return body[:at] + b"\0" * pad + body[at:]


NUMBERS = """() => ['#total', '#bars .l', '[data-n]', '#names', '.tag', '#card'].flatMap((s) => [...document.querySelectorAll(s)])
  .filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.innerText).join(' ').match(/\\d[\\d,]*/g) ?? []"""
ON_PAGE = "() => ['kpis', 'top', 'monthly', 'backlog', 'detail', 'acmp', 'map-note'].filter((i) => document.getElementById(i).checkVisibility({ visibilityProperty: true }))"


@pytest.fixture()
def server(page):
    """What data.beta.nyc answers, in the test's hands: .files (path: bytes) goes over the fixture, .hold keeps every answer back until .let_go()."""
    class Server:
        files: dict = {}
        hold = False
        waiting: list = []

        def answer(self, route):
            path = urlsplit(route.request.url).path.removeprefix("/311/")
            fulfill_shared(route, self.files.get(path))

        def handle(self, route):
            self.waiting.append(route) if self.hold else self.answer(route)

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
    s.files, s.waiting = {}, []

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


def pick_start(page, year):
    page.evaluate("(y) => { const s = document.querySelector('[data-e=\"0\"][data-u=y]'); s.value = y; s.dispatchEvent(new Event('change', { bubbles: true })); }", year)


def rebuild(server):
    """The next night's upload: 2024's file has other bytes."""
    for path in server.files:
        if path.startswith("2024/requests/"):
            server.files[path] = big((SHARED / path).read_bytes(), 61_000)


def test_the_map_never_mixes_two_nights(page, base_url, server):
    go(page, base_url, JUNE)
    rebuild(server)
    server.years(lambda d: d.update(generated_at="2026-12-25T05:48:07Z"))
    pick_start(page, "2024")
    page.wait_for_function("document.querySelector('#total').textContent.startsWith('This did not load')")
    page.locator("#notice", has_text="New 311 data came in after you opened this page").wait_for()
    assert page.evaluate(NUMBERS) == []
    server.years(lambda d: [y["files"][0].update(bytes=len(server.files[y["files"][0]["path"]])) for y in d["years"]])  # as the new list says
    with page.expect_navigation():
        page.locator("#notice a").click()
    page.wait_for_selector("body[data-ready]", state="attached")
    assert n(page) > 0 and not page.locator("#notice").is_visible()


def test_an_upload_that_is_still_going_on_is_said(page, base_url, server):
    """New files, and still the old list: reloading would not help yet."""
    go(page, base_url, JUNE)
    rebuild(server)
    pick_start(page, "2024")
    page.locator("#notice", has_text="being updated right now").wait_for()
    assert page.evaluate(NUMBERS) == []


@pytest.mark.parametrize("path", [JUNE, ADDRESS_PATH])
def test_a_page_left_open_overnight_asks_before_it_reads_more(page, base_url, server, path):
    if path == JUNE:
        go(page, base_url, path)
    else:
        page.goto(base_url + path)
        wait_for_data(page)
        page.locator("#acmp svg").first.wait_for()
    server.years(lambda d: d.update(generated_at="2026-12-25T05:48:07Z"))  # every file has the same size
    page.evaluate("() => { const now = Date.now; Date.now = () => now() + 4e5; }")
    if path == JUNE:
        pick_start(page, "2024")
        page.locator("#notice", has_text="New 311 data came in").wait_for()
        assert page.evaluate(NUMBERS) == []
    else:
        page.allow_console.append("DataChangedError")
        page.fill("#f-start", "2024-01-01")
        page.click("#apply")
        page.locator("#status", has_text="updated its data after this page opened").wait_for()
        page.wait_for_function(f"!({ON_PAGE})().length")


def test_no_old_number_while_the_map_waits_or_fails(page, base_url, server):
    page.set_viewport_size({"width": 1440, "height": 900})  # with the bars and the panel's counts
    go(page, base_url, JUNE)
    assert len(page.evaluate(NUMBERS)) > 5
    server.hold = True
    pick_start(page, "2024")
    page.wait_for_timeout(500)
    assert page.locator("#total").inner_text().startswith("Loading") and page.evaluate(NUMBERS) == []
    server.let_go(fail=True)
    page.wait_for_function("document.querySelector('#total').textContent.startsWith('This did not load')")
    assert page.evaluate(NUMBERS) == []
    page.locator("#total [data-again]").click()
    page.wait_for_function("(() => { const t = document.querySelector('#total').textContent; return /requests/.test(t) && !t.includes('Loading'); })()")
    assert len(page.evaluate(NUMBERS)) > 5


def test_a_slow_file_does_not_win_over_a_newer_pick(page, base_url, server):
    go(page, base_url, "explore.html")
    city = page.locator("#total").inner_text()
    server.hold = True
    page.evaluate("() => { void boardstatMap.setArea('cd', '480'); }")
    page.wait_for_timeout(400)
    assert server.waiting
    page.evaluate("() => { void boardstatMap.setArea('city'); }")
    server.let_go()
    page.wait_for_function("(t) => document.querySelector('#total').innerText === t", arg=city)
    assert page.evaluate("boardstatMap.kind") == "city" and page.evaluate("boardstatMap.map.querySourceFeatures('q').length") == 0


def test_no_old_number_while_the_address_page_waits_or_fails(page, base_url, server):
    page.goto(base_url + ADDRESS_PATH + "&start=2026-06-01")
    page.allow_console.append("Failed to fetch")
    wait_for_data(page)
    page.locator("#acmp svg").first.wait_for()
    page.wait_for_function("!document.querySelector('#download').disabled")
    before = page.locator("#kpis .value").first.inner_text()
    server.hold = True
    page.fill("#f-start", "2024-01-01")
    page.click("#apply")
    page.wait_for_function(f"!({ON_PAGE})().length")
    assert server.waiting and page.locator("#download").is_disabled()
    server.let_go(fail=True)
    page.locator("#status", has_text="could not be loaded").wait_for()
    assert page.evaluate(ON_PAGE) == [] and page.locator("#download").is_disabled()
    page.locator("#status button").click()
    wait_for_data(page)
    page.wait_for_function(f"({ON_PAGE})().length === 7 && !document.querySelector('#download').disabled")
    assert page.locator("#kpis .value").first.inner_text() != before


def test_a_missing_year_or_file_is_said_out_loud(page, base_url, server):
    server.years(lambda d: d.update(years=[y for y in d["years"] if y["year"] != 2025]))
    go(page, base_url)
    assert "The data has nothing for Jan 2025" in page.locator("#notice").inner_text()
    page.goto(base_url + ADDRESS_PATH)
    assert "nothing here for 2025" in page.locator("#gap").inner_text()

    server.files = {}
    server.years(lambda d: d["years"][-1].update(files=[]))
    go(page, base_url)
    said = page.locator("#notice").inner_text()
    want, have = (int(x.replace(",", "")) for x in re.search(r"counts say ([\d,]+) here, and the files have ([\d,]+)", said).groups())
    assert want > have

    server.files = {}
    server.years(lambda d: d["years"][1].update(files=[], finished=True))
    page.goto(base_url + ADDRESS_PATH)
    assert "nothing here for 2025" in page.locator("#gap").inner_text()


def test_the_first_days_of_january(page, base_url, server):
    """A new year with two days in it (make_january_fixture.py): last year is whole, and this one is not finished."""
    go(page, base_url)
    assert not page.locator("#notice").is_visible()
    server.files = {str(f.relative_to(JANUARY)): f.read_bytes() for f in JANUARY.rglob("*") if f.is_file()}
    rows = json.loads(server.files["files.json"])["years"][-1]["files"][0]["rows"]
    go(page, base_url)
    total = page.locator("#total").inner_text()
    assert "Jan 2026 to Dec 2026" in total and "from a year before" in total and "not finished" not in total
    assert "Jan 2027 is not finished: the data stops at Jan 2, 2027." in page.locator("#part").text_content()
    go(page, base_url, AREA + "&start=2027-01-01&end=2027-01-31")
    total = page.locator("#total").inner_text()
    assert n(page) == rows and "Jan 2027 is not finished" in total and "year before" not in total
    for tab in ("changes", "response", "requests", "report"):
        page.goto(base_url + AREA + f"&tab={tab}")
        page.wait_for_selector("body[data-ready]", state="attached")
        assert "did not load" not in page.locator("#page").inner_text(), tab
    assert not page.locator("#notice").is_visible()
    page.goto(base_url + ADDRESS_PATH)
    wait_for_data(page)
    assert "Jan 1, 2026 to Jan 3, 2027" in page.locator("#filters-summary").inner_text() and page.locator("#gap").count() == 0
    assert page.errors == []
