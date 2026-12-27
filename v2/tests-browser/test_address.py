"""The address page (address.html, js2/address/) and the address box of choose.html, on the shared 311 files (2.0, #228)."""
import csv
import re
from pathlib import Path

import pytest
from conftest import ADDRESS_PATH, FIRST_VISIT, wait_for_data
from test_explore import SIZES
from test_filter_form import count

STATE = """() => { const b = document.getElementById('f-type');
  return { focus: document.activeElement?.closest('ui-combobox')?.id ?? document.activeElement?.tagName, open: b.open, value: b.value, query: b.query,
           pending: document.getElementById('pending').textContent }; }"""


def all_in(page) -> None:
    """Everything the page loads after its first numbers is in."""
    wait_for_data(page)
    page.wait_for_function("""() => document.getElementById('f-type').items?.length > 0 && document.querySelector('#acmp svg')
        && /matching request/.test(document.getElementById('map-note').textContent)""", timeout=30_000)


@pytest.fixture()
def address(page, base_url):
    page.goto(base_url + ADDRESS_PATH)
    all_in(page)
    return page


def text(page, sel) -> str:
    return page.locator(sel).inner_text()


# ------------------------------------------------------------------ what the page says


def test_every_section_is_filled(address, network):
    page = address
    n = count(page)
    assert text(page, "#kpis .value >> nth=0") == f"{n:,}"
    assert "Queens Joint Interest Area 480" in text(page, "#addr-links") and "ZIP 11369" in text(page, "#addr-links")
    assert "Requests on this tax lot at other addresses:" in text(page, "#same-lot") and "LAGUARDIA AIRPORT" in text(page, "#same-lot")
    assert page.get_by_role("button", name="See the boundaries around this address").is_visible()
    for box in ("monthly", "timeline", "acmp", "agency"):
        assert page.locator(f"#{box} figure svg[aria-label]").count() == 1 and page.locator(f"#{box} table").count() == 1, box
    assert "were still not closed when this data was built" in text(page, "#backlog")
    assert text(page, "#page-label") == f"Showing 1–50 of {n:,}"
    page.locator("#next").click()
    assert text(page, "#page-label") == f"Showing 51–100 of {n:,}"
    assert "New York" not in text(page, "#acmp-note") and "Council District 21" in text(page, "#acmp-note")
    # The bars of the first chart add up to the page's number.
    page.locator("#timeline details summary").click()
    assert sum(int(x.replace(",", "")) for x in page.locator("#timeline td.num").all_inner_texts()) == n
    assert page.errors == []
    assert not any("duckdb" in u or "ui-sdk" in u for u in network.asked)


def test_the_numbers_come_before_what_needs_more_data(page, base_url):
    """Everything but the chosen months' own requests can be slow, or never come: the numbers are there."""
    page.route("**/311/2024/**", lambda r: None)  # never answered
    page.goto(base_url + ADDRESS_PATH)
    wait_for_data(page)
    assert text(page, "#kpis .value >> nth=0") != "–" and page.locator("#top li").count() > 3
    page.locator("#monthly .prior-loading").wait_for()  # "Loading the same months a year earlier…"
    page.unroute_all(behavior="ignoreErrors")


def test_a_tax_lot_link_counts_the_whole_lot(address, base_url):
    page = address
    n, link = count(page), page.locator("#same-lot a", has_text=re.compile("^See all"))
    total = int(re.search(r"See all ([\d,]+) requests", link.inner_text())[1].replace(",", ""))
    assert total > n and "bbl=" in link.get_attribute("href")
    link.click()
    all_in(page)
    assert count(page) == total and "and its tax lot" in text(page, "h1")
    page.locator("#same-lot a", has_text="See only LA GUARDIA AIRPORT").click()
    all_in(page)
    assert count(page) == n


def test_the_csv_has_the_requests_that_match(page, base_url):
    page.goto(base_url + ADDRESS_PATH + "&start=2025-03-05&end=2025-04-20&agency=NYPD|TLC")
    all_in(page)
    n = count(page)
    with page.expect_download() as d:
        page.locator("#download").click()
    raw = Path(d.value.path()).read_bytes().decode()
    rows = list(csv.DictReader(raw.splitlines()))
    assert d.value.suggested_filename == "boardstat-cd-480-2025-03-05-to-2025-04-20.csv"
    assert raw.endswith("\r\n") and len(rows) == n > 0
    assert {r["agency"] for r in rows} <= {"NYPD", "TLC"} and {r["cd"] for r in rows} == {"480"}
    dates = [(r["created_date"], r["unique_key"]) for r in rows]
    assert dates == sorted(dates) and dates[0][0] >= "2025-03-05" and dates[-1][0] < "2025-04-21"
    assert text(page, "#status") == f"Downloaded {len(rows)} requests as CSV."


@pytest.mark.parametrize("query, title", [
    ("geo=cd&id=999&addr=LGA", "District not found"), ("geo=boro&id=queens&addr=LGA", "Borough not found"), ("geo=cd&id=480", "No address chosen"),
])
def test_a_link_with_nothing_to_show_says_so(page, base_url, query, title):
    page.goto(base_url + "address.html?" + query)
    page.wait_for_function("t => document.getElementById('title').textContent === t", arg=title)
    assert page.locator("#filters").is_hidden() and page.locator("#filters-toggle").is_hidden()


def test_old_links_open_with_their_filters(page, base_url):
    page.goto(base_url + ADDRESS_PATH + "&start=2025-01-01&end=2025-12-31&agency=TLC&type=Taxi%20Complaint&desc=Driver%20Complaint%20-%20Passenger&descx=1&status=Closed&sort=count")
    all_in(page)
    assert page.evaluate("['f-agency', 'f-type', 'f-desc'].map((i) => document.getElementById(i).value[0])") == ["TLC", "Taxi Complaint", "Driver Complaint - Passenger"]
    assert page.locator("#f-status").input_value() == "Closed" and page.locator("#f-desc-ex").get_attribute("aria-checked") == "true"
    assert page.locator("input[name=list-order][value=count]").is_checked()
    n = count(page)
    page.goto(base_url + ADDRESS_PATH + "&start=2025-01-01&end=2025-12-31&agency=TLC&type=Taxi%20Complaint&status=Nonsense")
    all_in(page)
    assert count(page) > n and page.locator("#f-status").input_value() == ""  # a status the data does not have is dropped
    assert "status" not in page.locator("#report-link").get_attribute("href")


def test_dates_in_the_wrong_order_say_so(page, base_url):
    page.goto(base_url + ADDRESS_PATH + "&start=2026-05-01&end=2025-01-01")
    page.wait_for_function("() => document.getElementById('status').textContent.startsWith('The From date is after the To date.')")


# ------------------------------------------------------------------ the filter form's own parts


def test_the_boxes_by_keyboard(address):
    """As test_pickers.py has it for the older pages: type, arrows, Enter, Escape, Backspace, and a click somewhere else."""
    page = address
    before = count(page)
    page.locator("#f-agency input").focus()
    page.keyboard.press("Tab")
    assert page.evaluate(STATE)["focus"] == "f-type" and not page.evaluate(STATE)["open"]
    page.keyboard.type("lost")
    s = page.evaluate(STATE)
    assert s["open"] and s["query"] == "lost"
    assert page.locator("#f-type mark").first.inner_text() == "Lost"
    page.keyboard.press("ArrowDown")
    row = page.locator("#f-type [role=option][data-highlighted]")
    assert page.locator("#f-type input").get_attribute("aria-activedescendant") == row.get_attribute("id")
    page.keyboard.press("Enter")
    s = page.evaluate(STATE)
    assert s["value"] == ["Lost Property"] and s["open"] and s["query"] == "" and s["pending"].startswith("Filters changed.")
    page.keyboard.press("Escape")
    s = page.evaluate(STATE)
    assert not s["open"] and s["focus"] == "f-type" and s["value"] == ["Lost Property"]
    page.keyboard.press("Enter")  # in the empty, closed box: apply
    page.wait_for_function("() => !document.getElementById('pending').textContent")
    wait_for_data(page)
    assert 0 < count(page) < before
    page.keyboard.press("Backspace")
    assert page.evaluate(STATE)["value"] == []
    page.keyboard.type("taxi")
    page.locator("h1").click()
    s = page.evaluate(STATE)
    assert not s["open"] and s["query"] == "taxi" and s["value"] == []  # typed text waits for Apply, which adds it or says it names nothing
    page.get_by_role("button", name="Apply filters").click()
    assert text(page, "#status").startswith("No problem named “taxi”.")
    page.locator("#f-type input").fill("taxi report")
    page.get_by_role("button", name="Apply filters").click()
    assert page.evaluate(STATE)["value"] == ["Taxi Report"]
    page.get_by_role("button", name="Remove problem filter Taxi Report").click()
    assert page.evaluate(STATE)["value"] == []
    page.get_by_role("button", name="Reset filters").click()
    page.wait_for_function(f"() => document.getElementById('status').textContent.startsWith('{before:,} requests match')")


def test_the_long_list_draws_only_what_is_near(address):
    page = address
    page.locator("#f-desc input").click()
    for _ in range(41):
        page.keyboard.press("ArrowDown")
    info = page.evaluate("""() => { const box = document.getElementById('f-desc'), rows = [...box.querySelectorAll('ui-combobox-item')], h = rows.find((r) => r.hasAttribute('data-highlighted')),
      a = h.getBoundingClientRect(), b = box.querySelector('.vlist').getBoundingClientRect();
      return { total: box.items.length, drawn: rows.length, at: h.getAttribute('aria-posinset'), size: h.getAttribute('aria-setsize'), seen: a.top >= b.top - 1 && a.bottom <= b.bottom + 1 }; }""")
    assert info["total"] > 41 > info["drawn"] and info["at"] == "41" and info["size"] == str(info["total"]) and info["seen"]
    page.keyboard.press("Enter")
    assert len(page.evaluate("document.getElementById('f-desc').value")) == 1
    page.keyboard.type("driver")
    page.wait_for_timeout(100)
    rows = page.locator("#f-desc ui-combobox-item").all_inner_texts()
    assert rows and all("driver" in r.lower() for r in rows)


def test_the_check_box_and_forced_colors(address):
    page = address
    page.emulate_media(forced_colors="active")
    page.get_by_text("Exclude these descriptions", exact=False).last.click()  # its words work too
    box = page.get_by_role("checkbox", name="Exclude these descriptions")
    assert box.get_attribute("aria-checked") == "true"
    assert box.evaluate("e => getComputedStyle(e).forcedColorAdjust") == "none"
    box.focus()
    page.keyboard.press("Space")
    assert box.get_attribute("aria-checked") == "false"
    page.locator("#f-type input").click()
    page.keyboard.press("ArrowDown")
    assert page.locator("#f-type [data-highlighted]").evaluate("e => getComputedStyle(e).outlineStyle") == "solid"


# ------------------------------------------------------------------ when something does not load


BLOCKED = {  # what is refused: where the page says so
    "/311/2026/requests/": "#status",
    "/311/2024/requests/": "#backlog",
    "-monthly-counts": "#acmp",
    "maplibre-gl.mjs": "#map-note",
}


@pytest.mark.parametrize("part", BLOCKED)
def test_each_file_can_fail_and_be_tried_again(page, base_url, part):
    page.allow_console.append("")
    down = [True]
    page.route(lambda u: part in u, lambda r: r.abort("connectionrefused") if down else r.fallback())
    page.goto(base_url + ADDRESS_PATH)
    again = page.locator(BLOCKED[part]).get_by_role("button", name="Try again")
    again.wait_for(timeout=30_000)
    assert re.search("did not load|could not", text(page, BLOCKED[part]))
    if part != "/311/2026/requests/":
        assert count(page) > 0  # the rest of the page is there
    down.clear()
    again.click()
    again.wait_for(state="detached")
    all_in(page)
    page.locator("#monthly .prior-loading").wait_for(state="detached")
    assert again.count() == 0 and count(page) > 0
    assert "not loaded" not in text(page, "#monthly") and page.locator("#monthly .prior-failed").count() == 0


def test_without_the_charts_code_there_are_tables(page, base_url):
    page.allow_console.append("")
    page.route("**/plot.umd.min.js", lambda r: r.abort("connectionrefused"))
    page.goto(base_url + ADDRESS_PATH)
    page.wait_for_function("() => document.getElementById('f-type').items?.length > 0", timeout=30_000)
    for box in ("monthly", "timeline", "acmp", "agency"):
        assert "The chart could not load." in text(page, f"#{box}") and page.locator(f"#{box} table").is_visible(), box


def test_without_the_file_list_the_page_says_so(page, base_url):
    page.allow_console.append("")
    page.route("**/311/files.json", lambda r: r.abort("connectionrefused"))
    page.goto(base_url + ADDRESS_PATH)
    page.wait_for_function("() => document.getElementById('title').textContent === 'Data not available'")
    assert "Reload the page to try again." in text(page, "#as-of")


def test_without_the_nightly_build_the_page_still_works(page, base_url):
    """It only knows, to the second, when the newest request was made. The files' own indexes know it for this district."""
    page.allow_console.append("data/")
    page.route("**/data/*.json", lambda r: r.fulfill(status=404, body=""))
    page.goto(base_url + ADDRESS_PATH)
    all_in(page)
    assert "the newest request in the data was created Dec 2" in text(page, "#as-of")
    assert page.locator("#changes").is_hidden()


# ------------------------------------------------------------------ every screen size


@pytest.fixture()
def sized(browser, network, request):
    w, h, touch = SIZES[request.param]
    ctx = browser.new_context(viewport={"width": w, "height": h}, screen={"width": w, "height": h}, has_touch=touch, is_mobile=touch)
    ctx.add_init_script(FIRST_VISIT)
    ctx.route("**/*", network.handle)
    yield ctx.new_page()
    ctx.close()


@pytest.mark.parametrize("sized", SIZES, indirect=True)
def test_nothing_runs_off_the_side_and_axe_finds_nothing(sized, base_url):
    page = sized
    page.goto(base_url + ADDRESS_PATH)
    all_in(page)
    wide = "[document.documentElement.scrollWidth, innerWidth]"
    assert (w := page.evaluate(wide))[0] <= w[1]
    if page.locator("#filters").evaluate("f => f.classList.contains('is-collapsed')"):  # a phone: the panel starts closed
        page.locator("#filters-toggle").click()
        page.evaluate("document.querySelectorAll('#filters details').forEach((d) => (d.open = true))")
    page.locator("#f-desc input").click()
    page.keyboard.type("driver")
    box = page.locator("#f-desc ui-combobox-content").bounding_box()
    assert box["x"] >= 0 and box["x"] + box["width"] <= w[1] and page.evaluate(wide)[0] <= w[1]
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    page.keyboard.press("Escape")
    if page.viewport_size["width"] in (390, 1440):
        page.add_script_tag(url="https://cdn.jsdelivr.net/npm/axe-core@4.10.2/axe.min.js")
        found = page.evaluate("""async () => (await axe.run(document, { exclude: [['.maplibregl-map']], rules: { 'label-content-name-mismatch': { enabled: true } } })).violations
            .filter((v) => ['serious', 'critical'].includes(v.impact)).flatMap((v) => v.nodes.map((n) => `${v.impact} ${v.id} ${n.target}`))""")
        assert found == []


def test_the_links_to_the_map_go_back_to_it_as_it_was_left(page, base_url):
    link = page.locator("nav.site-nav a", has_text="Map")
    page.goto(base_url + ADDRESS_PATH)
    assert link.get_attribute("href") == "./"
    page.goto(base_url + "explore.html?geo=cd&id=480&start=2025-01-01&end=2025-12-31&tab=response")
    page.wait_for_selector("body[data-ready]", state="attached")
    page.goto(base_url + ADDRESS_PATH)
    page.locator("#addr-links a").first.wait_for()
    for href in (link.get_attribute("href"), page.locator("a.brand").get_attribute("href")):
        assert href == "explore.html?geo=cd&id=480&start=2025-01-01&end=2025-12-31"  # the map, and not this page's address
    link.click()
    page.wait_for_selector("body[data-ready]", state="attached")
    assert "Queens Joint Interest Area 480" in page.locator("#where").inner_text() and "Jan 2025 to Dec 2025" in page.locator("#total").inner_text()


# ------------------------------------------------------------------ choose.html: the address box


def test_the_address_box_finds_an_address(page, base_url, network):
    """It had no test before. The box looks in the nightly address list, a small part at a time, without DuckDB."""
    page.goto(base_url + "choose.html#addr")
    page.locator("#addr").fill("25 Bowery Bay Blvd, Queens, NY 11371")
    page.locator("#addr-results li").first.wait_for()
    assert page.locator("#addr-results li").count() == 1
    assert text(page, "#addr-results li") == "25 BOWERY BAY BOULEVARD (11371) · Queens · 29 requests"
    page.locator("#addr").fill("lga t")
    page.wait_for_function("() => document.querySelectorAll('#addr-results li').length > 2")
    found = page.locator("#addr-results a").all_inner_texts()
    assert found[0].startswith("LGA TERMINAL B") and all(x.startswith("LGA T") for x in found)  # the most requests first
    page.locator("#addr").fill("lga")
    page.wait_for_function("() => document.getElementById('addr-status').textContent === 'Type at least 4 characters.'")
    page.locator("#addr").fill("no such street")
    page.wait_for_function("() => document.getElementById('addr-status').textContent.startsWith('No 311 request in this data uses an address starting with “NO SUCH STREET”.')")
    page.locator("#addr").fill("LA GUARDIA AIR")
    page.locator("#addr-results li").first.wait_for()
    page.keyboard.press("Enter")
    page.wait_for_url(re.compile(r"address\.html\?geo=cd&id=480&addr=LA%20GUARDIA%20AIRPORT"))
    wait_for_data(page)
    assert not any("duckdb" in u for u in network.asked) and page.errors == []


def test_the_address_box_can_fail_and_be_tried_again(page, base_url):
    page.allow_console.append("")
    page.route("**/data/addresses.parquet*", lambda r: r.abort("connectionrefused"))
    page.goto(base_url + "choose.html#addr")
    page.locator("#addr").fill("LGA TERM")
    page.wait_for_function("() => document.getElementById('addr-status').textContent.startsWith('Address search failed')")
    page.unroute_all(behavior="ignoreErrors")
    page.locator("#addr").fill("LGA TERMI")
    page.locator("#addr-results li").first.wait_for()
