"""Data that is late, broken, half there or newer than the page (#228). The page never shows a wrong number: not the last
choice's, not 0 for what is missing, and not one put together from two nights' files."""
import json
import re

import pytest
from conftest import ADDRESS_PATH, FIXTURE, SHARED, big, wait_for_data
from test_explore import AREA, go, n

JANUARY = FIXTURE / "january"
JUNE = AREA + "&start=2026-06-01&end=2026-06-30"  # needs 2025 and 2026, not 2024


NUMBERS = """() => ['#total', '#bars .l', '[data-n]', '#names', '.tag', '#card'].flatMap((s) => [...document.querySelectorAll(s)])
  .filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.innerText).join(' ').match(/\\d[\\d,]*/g) ?? []"""
ON_PAGE = "() => ['kpis', 'top', 'monthly', 'backlog', 'detail', 'acmp', 'map-note'].filter((i) => document.getElementById(i).checkVisibility({ visibilityProperty: true }))"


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
    page.add_init_script("Object.defineProperty(navigator, 'connection', { value: { saveData: true } })")  # or the page may have read 2024 before it is asked for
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
    page.goto(base_url + ADDRESS_PATH)  # this year is not over, but the monthly counts have requests here
    assert "nothing here for 2026" in page.locator("#gap").inner_text()
    server.years(lambda d: d["years"][-1].update({k: d["years"][1][k] for k in ("counts", "counts_bytes")}))  # counts with nothing in 2026
    page.goto(base_url + ADDRESS_PATH)
    wait_for_data(page)
    assert page.locator("#gap").count() == 0
    want, have = (int(x.replace(",", "")) for x in re.search(r"counts say ([\d,]+) here, and the files have ([\d,]+)", said).groups())
    assert want > have

    server.files = {}
    server.years(lambda d: d["years"].pop())  # the newest year is not in the list at all
    page.goto(base_url + ADDRESS_PATH)
    assert "nothing here for 2026" in page.locator("#gap").inner_text()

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


def test_a_quiet_board_in_january_is_not_a_gap(page, base_url, server):
    """A council district with requests in one of its districts and none yet in the other, which has no file for the new year."""
    server.files = {str(f.relative_to(JANUARY)): f.read_bytes() for f in JANUARY.rglob("*") if f.is_file()}

    def two(d):
        d["areas"]["cc"]["ids"]["21"]["cds"] = [480, 481]
        for y in d["years"][:-1]:
            y["files"].append({**y["files"][0], "cd": 481})
    server.years(two)
    page.goto(base_url + ADDRESS_PATH.replace("geo=cd&id=480", "geo=cc&id=21"))
    wait_for_data(page)
    assert page.locator("#gap").count() == 0


def test_changes_with_a_file_of_the_year_before_missing(page, base_url, server):
    """The monthly counts still have those numbers, and the page says that requests are missing."""
    go(page, base_url, JUNE + "&tab=changes")
    want = page.locator("#page table").nth(1).inner_text()
    assert not page.locator("#notice").is_visible()
    server.years(lambda d: d["years"][1].update(files=[]))
    go(page, base_url, JUNE + "&tab=changes")
    page.locator("#notice", has_text="Some requests are missing from our files").wait_for()
    assert page.locator("#page table").nth(1).inner_text() == want


@pytest.mark.parametrize("what", ["maplibre-gl.mjs", "files.json", "cd.geojson"])
def test_a_page_that_cannot_open_says_so_and_shows_nothing_else(page, base_url, network, what):
    """The map's code, the list of files or the districts' lines do not come: one sentence and one button, and no tabs or search box that do nothing."""
    network.refuse.append(what)
    page.allow_console.append("ERR_CONNECTION_REFUSED")
    page.goto(base_url + AREA)
    again = page.get_by_role("button", name="Try again")
    again.wait_for()
    assert page.locator("body").inner_text().split() == "BoardStat did not load. Check your connection. Try again".split()
    assert page.evaluate("[...document.querySelectorAll('button, a, input, select')].filter((e) => e.checkVisibility()).length") == 1
    page.wait_for_timeout(300)
    assert not [e for e in page.errors if "TypeError" in e], page.errors
    network.refuse.clear()
    with page.expect_navigation():
        again.click()
    page.wait_for_selector("body[data-ready]", state="attached")
    assert n(page) > 0


def test_a_tab_picked_before_the_map_is_there(page, base_url, network):
    """The map's code is slow. A tab works once the map is in, and stays the one that was picked."""
    late, there = [], []
    page.route("**/maplibre-gl.mjs", lambda r: network.handle(r) if there else late.append(r))
    page.goto(base_url + AREA)
    page.wait_for_function("document.querySelector('#total')?.textContent.includes('requests')")
    page.locator("#tabs [data-t=requests]").click()
    assert "Loading" in page.locator("#page").inner_text()
    there.append(True)
    for r in late:
        network.handle(r)
    page.wait_for_selector("body[data-ready]", state="attached")
    assert page.locator("#tabs [aria-current]").get_attribute("data-t") == "requests"
    assert "Every request" in page.locator("#page").inner_text() and page.errors == []


EARLY = {
    "year": "() => { const s = document.querySelector('#dates [data-e=\"0\"][data-u=y]'); s.value = '2024'; s.dispatchEvent(new Event('change', { bubbles: true })); }",
    "borough": "() => document.querySelector('[data-kind=boro]').click()",
    "agency": "() => document.querySelector('[data-g=\"0\"]').click()",
    "shape": "() => document.querySelector('[data-kind=draw]').click()",
}


@pytest.mark.parametrize("what", EARLY)
def test_what_is_picked_before_the_map_is_there_counts(page, base_url, network, what):
    """The map's code is slow. What someone picks meanwhile is what they get, the same as when they pick it later."""
    def settled():
        page.wait_for_selector("body[data-ready]", state="attached")
        page.wait_for_function("() => boardstatMap.ready && !/Loading/.test(document.querySelector('#total').innerText)")
        page.wait_for_timeout(500)
        return page.evaluate("""() => [boardstatMap.kind, boardstatMap.id, boardstatMap.from, boardstatMap.to, document.querySelector('#total').innerText, document.querySelector('#where').innerText,
            document.querySelector('#bound-v').innerText, document.body.classList.contains('drawing'), [...document.querySelectorAll('#dates select')].map((s) => s.value).join()]""")
    page.goto(base_url + AREA)
    before = settled()
    page.evaluate(EARLY[what])
    page.wait_for_timeout(300)
    want = settled()
    assert want != before

    late, there = [], []
    page.route("**/maplibre-gl.mjs", lambda r: network.handle(r) if there else late.append(r))
    page.goto("about:blank")
    page.goto(base_url + AREA)
    page.wait_for_function("document.querySelector('#total')?.textContent.includes('requests')")
    page.evaluate(EARLY[what])
    page.wait_for_timeout(300)
    assert late and "requests" not in page.locator("#total").inner_text()  # the last choice's number is gone
    there.append(True)
    for r in late:
        network.handle(r)
    assert settled() == want and page.errors == []


def test_an_address_typed_before_the_map_is_there(page, base_url, network):
    late, there = [], []
    at = {"features": [{"geometry": {"coordinates": [-73.8740, 40.7769]}, "properties": {"label": "LaGuardia Airport, Queens, NY, USA"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=at, headers={"access-control-allow-origin": "*"}))
    page.route("**/maplibre-gl.mjs", lambda r: network.handle(r) if there else late.append(r))
    page.goto(base_url + "explore.html")
    page.wait_for_function("document.querySelector('#total')?.textContent.includes('requests')")
    page.locator("#q").fill("LaGuardia Airport")
    page.locator("#hits li", has_text="LaGuardia Airport").first.click()
    page.wait_for_timeout(300)
    there.append(True)
    for r in late:
        network.handle(r)
    page.locator("#card", has_text="LaGuardia Airport").wait_for()
    assert page.evaluate("[boardstatMap.kind, boardstatMap.id]") == ["cd", "480"] and page.locator(".maplibregl-marker").count() == 1 and page.errors == []


def test_an_address_page_left_open_over_new_data_offers_a_reload(page, base_url, server):
    """The nightly upload, under an open page: nothing more can be read, so trying again would never work."""
    page.goto(base_url + ADDRESS_PATH + "&start=2026-06-01")
    page.allow_console.append("DataChangedError")
    wait_for_data(page)
    page.locator("#acmp svg").first.wait_for()
    page.wait_for_function("!document.querySelector('#download').disabled")
    for path in [p for p in server.files if "/requests/" in p]:
        server.files[path] = big((SHARED / path).read_bytes(), 61_000)
    server.years(lambda d: d.update(generated_at="2026-12-25T05:48:07Z") or [y["files"][0].update(bytes=len(server.files[y["files"][0]["path"]])) for y in d["years"]])
    status = page.locator("#status")
    page.click("#download")
    status.locator("button", has_text="Reload the page").wait_for()
    assert "updated its data after this page opened" in status.inner_text() and "Try again" not in status.inner_text()
    page.fill("#f-start", "2024-01-01")
    page.click("#apply")
    page.wait_for_function("document.querySelector('#kpis').classList.contains('old')")
    status.locator("button", has_text="Reload the page").wait_for()
    with page.expect_navigation():
        status.locator("button").click()
    wait_for_data(page)
    page.wait_for_function("!document.querySelector('#download').disabled")
    with page.expect_download():
        page.click("#download")


def test_changes_does_not_wait_for_the_year_before(page, base_url, server):
    """The monthly counts have those numbers already. The requests, when they are in, say the same."""
    go(page, base_url, JUNE + "&tab=changes")
    want = page.locator("#page").inner_text()
    server.hold = "2025/requests"
    page.goto("about:blank")
    page.goto(base_url + JUNE + "&tab=changes")
    page.locator("#page h2", has_text="going up or down").wait_for()
    page.wait_for_function("document.querySelector('#page').innerText.includes('Year before')")
    assert server.waiting and page.locator("#page").inner_text() == want
    page.locator("#page details.said summary").first.click()
    server.let_go()
    page.wait_for_function("() => boardstatMap.ready")
    assert page.locator("#page details.said").first.evaluate("(d) => d.open")
    page.locator("#page details.said summary").first.click()
    assert page.locator("#page").inner_text() == want


@pytest.mark.parametrize("save", [False, True])
def test_older_years_come_quietly_after_the_address_page_is_done(page, base_url, server, save):
    """So an earlier From date is quick. Not when the browser is asked to save data."""
    page.add_init_script(f"Object.defineProperty(navigator, 'connection', {{ value: {{ saveData: {str(save).lower()} }} }})")
    path = next(p for p in server.files if p.startswith("2024/requests/"))
    server.files[path] = big((FIXTURE / "halves-2024.parquet").read_bytes())  # as the real files are: a group of rows for each half of the year
    server.years(lambda d: d["years"][0]["files"][0].update(bytes=len(server.files[path])))
    page.goto(base_url + ADDRESS_PATH)
    page.locator("#acmp svg").first.wait_for()
    page.wait_for_function("document.getElementById('f-type').items?.length > 0")
    page.wait_for_timeout(1500)
    server.hold = True
    page.fill("#f-start", "2024-01-01")
    page.click("#apply")
    page.wait_for_timeout(800)
    assert page.locator("#kpis .value").first.is_visible() != save  # nothing had to come for it, or it waits
    server.let_go()
    wait_for_data(page)
    assert page.locator("#kpis .value").first.inner_text() == "2,945"
