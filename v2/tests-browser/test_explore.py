"""The explore map (#206) in a real browser, offline, on a slice of the shared 311 files: Queens Joint
Interest Area 480 (LaGuardia Airport), 2024 to 2026 (make_shared_fixture.py)."""
import csv
import json
import math
import re
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

import pytest
from conftest import SHARED, wait_for_data
from test_counter import LIVE, _live_context
from test_full_map import number

AREA = "explore.html?geo=cd&id=480"
# Every size BetaNYC's maps are tested at. The first four are an iPhone Duo: closed, closed with Safari's
# toolbar shrunk (Safari's own buttons then cover the right 84 pixels), open, and open on its side.
SIZES = {
    "duo": (377, 580, True),
    "duo-full": (466, 678, True),
    "duo-open": (669, 820, True),
    "duo-side": (951, 537, True),
    "phone": (390, 844, True),
    "tablet": (820, 1180, True),
    "desk": (1440, 900, False),
}
HERE = (40.7740, -73.8730)  # inside the airport
CAMERA = "(() => { const m = boardstatMap.map, c = m.getCenter(); return [m.getZoom(), c.lng, c.lat, m.getPitch(), m.getBearing()]; })()"
CARD = "(document.querySelector('#card').hidden ? null : document.querySelector('#card').innerText)"


def still(page) -> None:
    page.wait_for_timeout(150)
    page.wait_for_function("() => boardstatMap.ready && !boardstatMap.map.isMoving()")


def go(page, base_url, path=AREA):
    page.goto("about:blank")  # a change after the # alone would not load the page again
    page.goto(base_url + path if "://" not in path else path)
    page.wait_for_selector("body[data-ready]", state="attached", timeout=30_000)
    still(page)
    return page


def words(page) -> dict:
    """The link's words, before and after the #."""
    u = urlsplit(page.url)
    return {k: v[0] for part in (u.query, u.fragment) for k, v in parse_qs(part).items()}


def as_int(t) -> int:
    return int(t.replace(",", ""))


def n(page) -> int:
    return page.evaluate("boardstatMap.n")


@pytest.fixture()
def sized(browser, network, request):
    """A page at one of SIZES, with nothing outside localhost reachable."""
    w, h, touch = SIZES[request.param]
    ctx = browser.new_context(viewport={"width": w, "height": h}, screen={"width": w, "height": h}, has_touch=touch, is_mobile=touch)
    ctx.route("**/*", network.handle)
    yield ctx.new_page()
    ctx.close()
    assert not network.blocked, network.blocked


# ------------------------------------------------------------------ counts and links


def test_counts_match_the_map_people_use_today(page, base_url):
    """The same link gives the same number on map.html, which reads BoardStat's nightly files."""
    for q in ("", "&agency=DOT", "&agency=DOT|TLC", "&status=Closed"):
        link = f"?geo=cd&id=480&start=2024-02-10&end=2024-09-17{q}"
        page.goto(base_url + "map.html" + link + "&old=1")
        wait_for_data(page)
        today = number(page, "#k-total")
        go(page, base_url, "explore.html" + link)
        assert n(page) == today > 0, q
        assert words(page) == {k: v[0] for k, v in parse_qs(link[1:]).items()}, "the link stays as it was"


def test_saved_links_and_the_district_page_open_this_map(page, base_url):
    saved = "?geo=cd&id=480&agency=DOT&start=2025-02-03&end=2025-08-31"
    page.goto(base_url + "map.html" + saved)
    page.wait_for_selector("body[data-ready]", state="attached", timeout=30_000)
    still(page)
    count = n(page)
    assert "/explore.html" in page.url and words(page) == {k: v[0] for k, v in parse_qs(saved[1:]).items()}
    for q in (saved, saved + "&sort=count"):  # a district page's saved link too, with the same count
        go(page, base_url, "district.html" + q)
        assert "/explore.html" in page.url and n(page) == count and words(page) == {k: v[0] for k, v in parse_qs(saved[1:]).items()}
    go(page, base_url, "district.html?geo=boro&id=queens")
    assert "/explore.html" in page.url and words(page) == {"geo": "boro", "id": "queens"}
    page.goto(base_url + "district.html?old=1&" + saved[1:])
    wait_for_data(page)
    assert "/district.html" in page.url
    page.goto(base_url + "map.html?old=1&" + saved[1:])
    wait_for_data(page)
    assert "/map.html" in page.url


def test_the_front_page_is_the_map(page, base_url):
    """No hop to another page (2.0, #228). An old link to the front page, with a place or anything else, opens what it did,
    and the map's own link stays on the front page's address."""
    for tail in ("", "?geo=cd&id=480&agency=DOT#v=13.00/40.774/-73.873", "?utm_source=x", "#main", "index.html"):
        page.goto("about:blank")
        page.goto(base_url + tail)
        page.wait_for_selector("body[data-ready]", state="attached", timeout=30_000)
        assert urlsplit(page.url).path in ("/", "/index.html")
        still(page)
        front = [n(page), page.locator("#strip").inner_text()]
        go(page, base_url, "explore.html" + tail.replace("index.html", ""))
        assert [n(page), page.locator("#strip").inner_text()] == front
        if "480" in tail:
            go(page, base_url, tail)
            assert {k: words(page)[k] for k in ("geo", "id", "agency")} == {"geo": "cd", "id": "480", "agency": "DOT"} and words(page)["v"].startswith("13")
    page.goto(base_url + "about.html")
    page.get_by_role("link", name="Pick from a list").first.click()
    page.locator("#district-select option[value='480']").wait_for(state="attached")
    assert "Loading" not in page.locator("#as-of").inner_text()
    page.locator("#district-select").select_option("480")
    page.locator("#show-btn").click()
    page.wait_for_url(re.compile(r"explore\.html\?geo=cd&id=480"))
    page.goto("about:blank")
    page.goto(base_url + "#addr")  # where the address page's old links go
    page.wait_for_url(re.compile("choose.html#addr"))
    page.locator("#addr").wait_for()


def test_no_page_says_prototype(page, base_url):
    for f in sorted((Path(__file__).parents[1] / "site").glob("*.html")):
        if f.name not in ("about.html", "whats-changed.html"):  # these two tell the history
            assert "rototype" not in f.read_text(), f.name
        assert "2.0" not in re.search("<title>(.*?)</title>", f.read_text())[1], f.name


def test_several_problems_descriptions_and_a_status(page, base_url):
    go(page, base_url, AREA + "&start=2025-01-01&end=2025-12-31")
    every = n(page)
    page.locator("#problem").click()
    names = page.locator("#problem-l li").all_inner_texts()[:2]
    page.locator("#problem-l li").first.click()
    still(page)
    one = n(page)
    page.locator("#problem").click()
    page.locator("#problem-l li").first.click()  # the first pick is gone from the list
    still(page)
    two = n(page)
    assert 0 < one < two < every
    assert words(page)["type"] == "|".join(names)
    page.locator("#description").click()
    page.locator("#description-l li").first.click()
    kept = n(page)
    page.get_by_label("Leave these descriptions out").check()
    assert kept + n(page) == two
    assert words(page)["descx"] == "1"
    link, count = page.url, n(page)
    go(page, base_url, link)
    assert (page.url, n(page)) == (link, count)
    page.get_by_role("button", name=f"Remove problem {names[0]}").click()
    still(page)
    assert words(page)["type"] == names[1]
    page.locator("#status").select_option("Closed")
    assert words(page)["status"] == "Closed" and n(page) <= count


def test_a_link_with_one_date_means_what_it_means_elsewhere(page, base_url):
    """On BoardStat's other pages, no end is today and no start is a year ago."""
    go(page, base_url, AREA + "&start=2026-12-01")
    assert words(page)["start"] == "2026-12-01"
    december = n(page)
    go(page, base_url, AREA + "&start=2026-11-01")
    both = n(page)
    go(page, base_url, AREA + "&start=2026-11-01&end=2026-11-30")
    assert both == n(page) + december > december > 0
    whole = go(page, base_url, AREA + "&start=2024-07-01&end=2025-06-30") and n(page)
    for old in ("explore.html", "map.html", "district.html"):  # an early end alone: the 12 months up to it
        go(page, base_url, old + "?geo=cd&id=480&end=2025-06-30")
        assert (words(page)["start"], words(page)["end"], n(page)) == ("2024-07-01", "2025-06-30", whole), old
    go(page, base_url, "map.html?geo=cd&id=999")
    assert "/explore.html" in page.url


def test_a_status_with_no_requests_stays(page, base_url):
    go(page, base_url, AREA + "&start=2025-01-01&end=2025-12-31&status=Open")
    every = page.evaluate("boardstatMap.map.getSource('q') && document.querySelector('#status').value")
    assert every == "Open" and words(page)["status"] == "Open"
    assert n(page) < 50  # not every request in the year


def test_clearing_the_status_compares_with_the_right_year(page, base_url):
    go(page, base_url, AREA + "&start=2025-01-01&end=2025-12-31&status=Closed")
    page.locator("#status").select_option("")
    still(page)
    changed = page.locator("#total strong").first.inner_text()
    go(page, base_url, AREA + "&start=2025-01-01&end=2025-12-31")
    assert page.locator("#total strong").first.inner_text() == changed


def test_a_link_from_before_the_data_says_so(page, base_url):
    go(page, base_url, AREA + "&start=2020-03-01&end=2024-06-30")
    note = page.locator("#notice")
    assert "This link asks for 311 from Mar 1, 2020" in note.inner_text()
    assert page.evaluate(FITS) == []
    note.get_by_role("button", name="Close this note").click()
    assert note.is_hidden()


def test_the_city_and_a_borough_follow_every_filter(page, base_url):
    """They count from the nightly split counts. The airport's own page counts requests, so the two must agree."""
    year = "start=2025-01-01&end=2025-12-31"
    go(page, base_url, f"{AREA}&{year}")
    page.locator("#problem").click()
    kind = f"type={quote(page.locator('#problem-l li').first.inner_text())}"
    page.locator("#problem-l li").first.click()
    still(page)
    page.locator("#description").click()
    desc = f"{kind}&desc={quote(page.locator('#description-l li').first.inner_text())}"
    got = {}
    for q in ("agency=DOT", "agency=Other", "status=Closed", "status=not_closed", kind, desc, desc + "&descx=1", desc + "&status=Closed&agency=NYPD|DOT|Other"):
        go(page, base_url, f"{AREA}&{year}&{q}")
        here = n(page)
        go(page, base_url, f"explore.html?{year}&{q}")
        assert page.evaluate("boardstatMap.shade('480')") == here, q
        got[q] = n(page)
        if q == kind:
            continue  # the monthly counts have this one, for the real city; the test's split counts have three districts
        go(page, base_url, f"explore.html?geo=boro&id=queens&{year}&{q}")
        assert n(page) == got[q] > 0, q
        assert words(page)["id"] == "queens" and "every description" not in page.locator("#total").inner_text()
    assert got["status=Closed"] > got["status=not_closed"]
    page.locator("#tabs [data-t=changes]").click()
    assert "only " in page.locator("#page .show").inner_text()


def test_a_borough_shows_its_busiest_addresses(page, base_url):
    """From a small file. Each count must be the same as when every request is read."""
    year = "start=2025-02-01&end=2026-01-31"
    pile = "boardstatMap.piles.map((p) => [p.at[3], p.n]).sort()"
    for q in ("", "&agency=DOT", "&status=not_closed"):
        go(page, base_url, f"explore.html?geo=boro&id=queens&{year}{q}")
        got = dict(page.evaluate(pile))
        assert got and "20 or more requests in a year" in page.locator("#key").inner_text()
        go(page, base_url, f"{AREA}&{year}{q}")
        true = dict(page.evaluate(pile))
        assert got == {k: true[k] for k in got} and max(true, key=true.get) in got, q
    go(page, base_url, f"explore.html?geo=boro&id=queens&{year}&3d=1")
    page.locator(".tag").first.click()  # a column's card, and its link
    top = page.locator("#card h2").inner_text()
    link = page.url
    assert words(page)["card"].startswith("311:")
    go(page, base_url, link)
    assert page.locator("#card h2").inner_text() == top
    count = as_int(page.locator("#card b").first.inner_text())
    page.locator("#card").get_by_role("button", name="See each request here").click()  # needs every request, so it goes to the district
    page.wait_for_function("() => document.querySelector('#page').innerText.includes('The agency wrote')")
    assert words(page)["geo"] == "cd" and f"Only {top}." in page.locator("#page .flag").inner_text()
    assert f"{count:,} requests, newest first" in page.locator("#page").inner_text()
    page.get_by_role("button", name="Show every address").click()
    assert page.locator("#page table tbody tr").first.inner_text().startswith(top)


def test_a_whole_borough_is_read_only_when_asked(page, base_url, network):
    asked = lambda: any("/requests/" in u for u in network.asked)  # noqa: E731
    go(page, base_url, "explore.html?geo=boro&id=queens&start=2025-01-01&end=2025-12-31&tab=response")
    body = page.locator("#page")
    assert "has to read every request" in body.inner_text() and not asked()
    body.get_by_role("button", name=re.compile(r"Read every request \(about \d+ MB\)")).click()
    page.wait_for_function("() => document.querySelector('#page').innerText.includes('By problem')")
    assert asked() and "closed in 14 days, half of the closed ones" in body.inner_text()
    page.locator("#tabs [data-t=requests]").click()
    page.wait_for_function("() => document.querySelector('#page').innerText.includes('The list')")
    here = as_int(re.search(r"([\d,]+) requests, newest", body.inner_text())[1])
    page.locator("#dates [data-e='0'][data-u='y']").select_option("2024")  # more months than were asked for: it asks again
    page.wait_for_function("() => document.querySelector('#page').innerText.includes('has to read every request')")
    go(page, base_url, AREA + "&start=2025-01-01&end=2025-12-31")
    assert n(page) == here


def test_without_the_busiest_addresses_a_borough_has_totals(page, base_url):
    """The site can go up before the data server makes that file."""
    def old_list(route):
        doc = json.loads((SHARED / "files.json").read_text())
        for y in doc["years"]:
            del y["busy"]
        route.fulfill(status=200, body=json.dumps(doc), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

    page.route("**/311/files.json", old_list)
    go(page, base_url, "explore.html?geo=boro&id=queens")
    assert n(page) > 0 and "Totals only, so no dots here." in page.locator("#key").inner_text()


def test_the_csv_has_what_the_city_says_about_each_request(page, base_url):
    go(page, base_url, AREA + "&start=2025-03-05&end=2025-04-20&tab=requests")
    with page.expect_download() as d:
        page.locator("#csv").click()
    rows = list(csv.DictReader(Path(d.value.path()).open(newline="")))
    assert len(rows) == as_int(re.search(r"([\d,]+) requests, newest", page.locator("#page").inner_text())[1])
    assert len({r["unique_key"] for r in rows}) == len(rows) and {r["cd"] for r in rows} == {"480"}
    assert min(r["created_date"] for r in rows) >= "2025-03-05" and max(r["created_date"] for r in rows) < "2025-04-21"
    assert all(float(r["longitude"]) < -73 for r in rows) and any(r["resolution_description"] for r in rows)
    one = next(r for r in rows if r["days_to_close"])
    assert one["status"] == "Closed" and one["closed_date"] >= one["created_date"]
    page.wait_for_function("() => document.querySelector('.rows')?.innerText.includes('311 number')")
    assert f"311 number {rows[0]['unique_key']}." in page.locator(".rows li").first.inner_text()


def test_a_csv_keeps_the_dates_it_was_asked_for(page, base_url):
    """Someone changes the dates while the file is being made: its name and its rows still agree."""
    page.route("**/311/**/requests/*.parquet*", lambda r: (page.wait_for_timeout(300), r.fallback()))
    go(page, base_url, AREA + "&start=2025-10-01&end=2025-10-31&tab=requests")
    with page.expect_download() as d:
        page.locator("#csv").click()
        page.evaluate("() => { const d = document.querySelector('#day0'); d.value = '2025-10-15'; d.dispatchEvent(new Event('change')); }")
    rows = list(csv.DictReader(Path(d.value.path()).open(newline="")))
    assert "2025-10-01-to-2025-10-31" in d.value.suggested_filename and min(r["created_date"] for r in rows)[:10] == "2025-10-01"
    still(page)
    page.unroute_all(behavior="ignoreErrors")


def test_the_lines_follow_the_area_even_if_the_dates_change_first(page, base_url):
    go(page, base_url, "explore.html?geo=cd")
    page.route("**/boundaries/*/pp.geojson*", lambda r: (page.wait_for_timeout(600), r.fallback()))
    page.evaluate("() => { document.querySelector('[data-kind=pp]').click(); setTimeout(() => { const y = document.querySelector('#dates [data-e=\"0\"][data-u=y]'); y.value = '2025'; y.dispatchEvent(new Event('change', { bubbles: true })); }, 100); }")
    page.wait_for_function("async () => { const s = boardstatMap.map.getSource('cd'), d = await s.getData(); return boardstatMap.kind === 'pp' && d.features.every((f) => String(f.properties.label).startsWith('Precinct')); }", timeout=8000)
    page.unroute_all(behavior="ignoreErrors")


def test_exact_days_and_one_agency_by_name(page, base_url):
    go(page, base_url, AREA + "&start=2025-01-01&end=2025-12-31")
    every = n(page)
    page.locator("#day0").fill("2025-03-05")
    page.locator("#day0").blur()
    still(page)
    assert words(page)["start"] == "2025-03-05" and 0 < n(page) < every and "exact days" in page.locator("#days").inner_text()
    page.locator("#dates [data-e='0'][data-u='m']").select_option("01")
    still(page)
    assert n(page) == every and page.locator("#day0").input_value() == "2025-01-01"
    page.locator("#agency").click()
    page.locator("#agency-l li", has_text="DOT:").click()
    still(page)
    one = n(page)
    assert words(page)["agency"] == "DOT" and 0 < one < every
    assert page.locator("#ag input:checked").count() == 1
    page.locator("#byname").get_by_role("button", name=re.compile("Remove agency DOT")).click()
    still(page)
    assert n(page) == every and "agency" not in words(page)
    # one of the agencies that share the "Other" box: the number beside the box is its own
    go(page, base_url, AREA + "&start=2025-03-05&end=2025-06-20&agency=TLC")
    assert 0 < n(page) < every and as_int(page.locator("[data-n]").last.inner_text()) == n(page)
    assert page.locator("#dates-v").text_content() == "Mar 5, 2025 to Jun 20, 2025"


def test_a_district_by_its_number(page, base_url):
    go(page, base_url, "explore.html")
    page.locator("[data-kind=cd]").focus()
    page.keyboard.press("Enter")
    page.locator("#area").focus()
    page.keyboard.type("480")
    page.keyboard.press("Enter")
    still(page)
    assert words(page)["id"] == "480"


@pytest.mark.parametrize("sized", ["duo-full"], indirect=True)
def test_the_reading_pages_stay_clear_of_safaris_buttons(sized, base_url):
    for name in ("about", "help", "glossary", "whats-changed"):
        sized.goto(f"{base_url}{name}.html")
        right = sized.evaluate("Math.max(...[...document.querySelectorAll('a, p, li, button, input, textarea, h1, h2')].filter(e => e.checkVisibility()).map(e => e.getBoundingClientRect().right))")
        assert right <= 382, (name, right)


def test_the_map_prints_as_a_picture(page, base_url):
    go(page, base_url, AREA)
    page.evaluate("window.print = () => dispatchEvent(new Event('beforeprint'))")
    page.locator("#prmap").click()
    page.emulate_media(media="print")
    assert page.locator("#paper").is_visible() and page.locator("#total").is_visible() and page.locator("#stage").is_hidden() and page.locator("#panel").is_hidden()
    colors = "(() => { const c = document.querySelector('#paper canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const s = new Set(); for (let i = 0; i < d.length; i += 400) s.add(d.slice(i, i + 3).join()); return s.size; })()"
    assert page.evaluate(colors) > 5  # not a blank sheet
    page.emulate_media(media="screen")
    assert page.locator("#paper").is_hidden() and page.locator("#stage").is_visible()


def test_changes_has_shares_and_descriptions(page, base_url):
    for where in (AREA + "&start=2025-01-01&end=2025-12-31", "explore.html?geo=boro&id=queens&start=2025-01-01&end=2025-12-31"):
        go(page, base_url, where + "&tab=changes")
        page.locator(".said").first.wait_for()
        body = page.locator("#page")
        assert "Is this place different?" in body.inner_text()
        said = page.locator(".said").first
        said.locator("summary").click()
        total = as_int(said.locator("summary span").inner_text())
        parts = [as_int(t) for t in said.locator("li span").all_inner_texts()]
        rest = re.search(r"And ([\d,]+) more", said.inner_text())
        if where.startswith(AREA):  # the test's split counts have only three of the borough's districts
            assert sum(parts) + (as_int(rest[1]) if rest else 0) == total
        first, count = said.locator("li button").first.inner_text(), parts[0]
        said.locator("li button").first.click()
        page.wait_for_function("(k) => boardstatMap.n === k", arg=count, timeout=10_000)  # a borough reads the split counts first
        still(page)
        assert n(page) == count and words(page)["desc"] in (first, "(none)")


def test_the_split_counts_wait_until_they_are_wanted(browser, network, base_url):
    """On a phone, nobody downloads them for a total. Opening "Filter by kind" does, and a lost connection can be tried again."""
    ctx = browser.new_context(viewport={"width": 377, "height": 580}, has_touch=True, is_mobile=True)
    ctx.route("**/*", network.handle)
    page = go(ctx.new_page(), base_url, "explore.html")
    split = lambda: [u for u in network.asked if "monthly-details" in u]  # noqa: E731
    every = n(page)
    assert not split()
    page.evaluate("() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes('monthly-details') && !window.back ? Promise.reject(new Error('offline')) : f(u, o)); }")
    page.locator("#open").click()
    page.locator("#kinds summary").click()
    again = page.locator("#broad").get_by_role("button", name="Try again")
    again.wait_for()
    assert n(page) == every  # the map is fine without them
    page.evaluate("window.back = 1")
    again.click()
    page.locator("#fine").wait_for()
    assert {urlsplit(u).path[5:9] for u in split()} == {"2025", "2026"}  # not the year before, until a filter compares with it
    page.locator("[data-every='0']").click()
    page.wait_for_function("() => document.querySelector('#now').textContent === 'No agency picked'")
    assert n(page) == 0
    ctx.close()
    assert not network.blocked, network.blocked


def test_without_the_split_counts_the_page_says_so(page, base_url):
    """The site can go up before the data server makes them."""
    def old_list(route):
        doc = json.loads((SHARED / "files.json").read_text())
        for y in doc["years"]:
            del y["details"]
        route.fulfill(status=200, body=json.dumps(doc), headers={"access-control-allow-origin": "*", "content-type": "application/json"})

    page.route("**/311/files.json", old_list)
    go(page, base_url, "explore.html?geo=boro&id=queens&agency=DOT&start=2025-01-01&end=2025-12-31")
    assert words(page) == {"geo": "boro", "id": "queens", "agency": "DOT", "start": "2025-01-01", "end": "2025-12-31"}
    assert "every description, status and agency" in page.locator("#total").inner_text()
    assert page.locator("#fine").is_hidden() and "smaller than a borough" in page.locator("#broad").inner_text()


def test_the_link_remembers_the_map_and_a_tapped_spot(page, base_url):
    go(page, base_url)
    assert "#" not in page.url  # nothing moved yet
    page.locator("#tilt").click()
    page.wait_for_timeout(1000)
    still(page)
    assert words(page)["3d"] == "1"
    page.locator("#tabs [data-t=requests]").click()
    page.locator("#page [data-a]").first.click()
    page.wait_for_function(f"() => {CARD}")
    page.wait_for_timeout(800)
    still(page)
    u = urlsplit(page.url)
    assert "card=311:" in u.fragment and "v=" in u.fragment
    assert "card" not in u.query and "v=" not in u.query  # the part after the # never goes to a web server
    link, card, camera = page.url, page.evaluate(CARD), page.evaluate(CAMERA)
    go(page, base_url, link)
    assert page.evaluate(CARD) == card
    assert all(abs(a - b) < t for a, b, t in zip(page.evaluate(CAMERA), camera, (0.02, 5e-5, 5e-5, 1, 1), strict=True))
    page.locator("#card .x").click()
    assert "card" not in words(page)


def test_a_3d_link_keeps_its_tilt_and_turn(page, base_url):
    go(page, base_url, AREA + "&3d=1")
    assert [round(x) for x in page.evaluate(CAMERA)[3:]] == [55, -20]
    assert "#" not in page.url
    go(page, base_url, AREA + "&3d=1#pitch=30&bearing=45")
    assert [round(x) for x in page.evaluate(CAMERA)[3:]] == [30, 45]


@pytest.mark.parametrize("bad", ["#v=99/40.7/-73.9", "#v=junk", "#card=junk", "#card=at:x", "&start=2025-13-01&end=nope", "#shape=1,2;3,4"])
def test_broken_links_still_open_the_map(page, base_url, bad):
    go(page, base_url, AREA + bad)
    assert n(page) > 0 and page.evaluate(CARD) is None


def test_words_in_a_link_stay_words(page, base_url):
    x = "%3Cimg%20src%3Dx%20onerror%3Dwindow.hacked%3D1%3E"
    go(page, base_url, f"{AREA}&type={x}&desc={x}&agency={x}&status={x}#card=at:{HERE[1]},{HERE[0]}:{x}")
    assert page.evaluate("!window.hacked && !document.querySelector('img')")


# ------------------------------------------------------------------ slow phones


def test_only_what_the_screen_needs_is_read(page, base_url):
    """Nothing is read twice, and the map leaves out what only the reports use, like closing dates."""
    asked = []
    page.on("request", lambda r: "data.beta.nyc" in r.url and r.headers.get("range") and asked.append((r.url, *map(int, re.findall(r"\d+", r.headers["range"])))))
    go(page, base_url)
    size = lambda: sum(b - a + 1 for _, a, b in asked)  # noqa: E731
    for i, (u, a, b) in enumerate(asked):
        assert not [x for x in asked[i + 1 :] if x[0] == u and x[1] <= b and a <= x[2]], "read twice"
    on_the_map = size()
    page.locator("#tabs [data-t=response]").click()
    page.locator("#page h2", has_text="Is the City responding?").wait_for()
    assert size() > on_the_map


def test_a_slow_download_says_how_far_it_is(page, base_url):
    """The total is there first, then the map, then the change from the year before."""
    go(page, base_url, "explore.html")
    page.evaluate("""() => {
      const f = window.fetch, held = []; let open = 0;
      window.letGo = () => { open = 1; held.splice(0).forEach((r) => r()); };
      window.fetch = async (u, o) => { if (!open && String(u).includes('/requests/') && window.hold(o.headers.Range)) await new Promise((r) => held.push(r)); return f(u, o); };
      window.hold = (range) => { const [a, b] = range.match(/\\d+/g).map(Number); return b - a !== 49151; }; // the index may come
      void boardstatMap.setArea('cd', '480');
    }""")
    page.locator("#total progress").wait_for()
    text = page.locator("#total").inner_text()
    assert re.search(r"[\d,]+ requests", text) and re.search(r"[\d.]+ MB of [\d.]+ MB", text)
    before = int(re.search(r"([\d,]+) requests", text)[1].replace(",", ""))
    page.evaluate("letGo()")
    page.wait_for_function("() => boardstatMap.id === '480' && boardstatMap.ready && document.querySelector('#total strong')")
    assert n(page) == before and page.locator("#total progress").count() == 0


HOLD = """() => {
  const f = window.fetch, held = []; window.mode = 'hold';
  window.letGo = () => held.splice(0).forEach((r) => r());
  window.waiting = () => held.length;
  window.fetch = async (u, o) => {
    if (String(u).includes('/2024/requests/')) {
      if (mode === 'hold') await new Promise((r) => held.push(r));
      else if (mode === 'fail') throw new Error('offline');
    }
    return f(u, o);
  };
}"""


def test_a_late_answer_does_not_hide_an_error(page, base_url):
    go(page, base_url)  # 2024's index is in: the year before needs its December
    page.evaluate(HOLD)
    page.locator("#tabs [data-t=report]").click()
    page.wait_for_function("() => waiting()")  # the older requests
    page.evaluate("mode = 'fail'")
    page.locator("#ry").select_option("2024")
    page.get_by_role("button", name="Try again").wait_for()
    page.evaluate("mode = ''; letGo()")
    page.wait_for_timeout(800)
    assert page.locator("#nnew").count() == 0 and page.get_by_role("button", name="Try again").is_visible()
    page.get_by_role("button", name="Try again").click()
    page.locator("#nnew").wait_for()
    assert int(page.locator("#nnew").inner_text().replace(",", "")) > 0


def test_old_circles_go_away_while_other_months_load(page, base_url):
    """Or a tap on one would say last month's count under the new dates."""
    go(page, base_url, AREA + "&status=Closed")
    page.evaluate(HOLD)
    page.locator("#dates [data-e='0'][data-u='y']").select_option("2024")
    page.wait_for_function("() => waiting()")
    page.locator("#map canvas").focus()
    page.keyboard.press("Enter")
    assert page.evaluate(CARD) is None
    page.evaluate("mode = ''; letGo()")
    page.wait_for_function("() => boardstatMap.from.startsWith('2024') && boardstatMap.ready")
    assert page.evaluate("boardstatMap.piles.reduce((s, p) => s + p.n, 0)") == n(page) > 0


def test_a_lost_connection_can_be_tried_again(page, base_url):
    go(page, base_url, "explore.html")
    page.evaluate("() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes('/requests/') && !window.back ? Promise.reject(new Error('offline')) : f(u, o)); void boardstatMap.setArea('cd', '480'); }")
    again = page.get_by_role("button", name="Try again")
    again.wait_for()
    page.evaluate("window.back = 1")
    again.click()
    page.wait_for_function("() => boardstatMap.id === '480' && boardstatMap.ready")
    assert n(page) > 0


def test_a_report_on_other_months_than_the_map(page, base_url):
    link = AREA + "&start=2025-03-10&end=2025-06-20"
    go(page, base_url, link)
    here = n(page)
    page.locator("#tabs [data-t=report]").click()
    page.locator("#nnew").wait_for()
    page.locator("[data-rep=year]").click()
    page.locator("#page h2", has_text="a short briefing").wait_for()
    page.locator("#tabs [data-t=map]").click()
    still(page)
    assert n(page) == here == page.evaluate("boardstatMap.piles.reduce((s, p) => s + p.n, 0)") > 0


# ------------------------------------------------------------------ what must stay private

CLIPBOARD = "window.copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => copied.push(t) } })"


def test_a_typed_address_stays_out_until_copied(page, base_url):
    page.add_init_script(CLIPBOARD)
    answer = {"features": [{"geometry": {"coordinates": [HERE[1], HERE[0]]}, "properties": {"label": "102-05 Ditmars Boulevard, Queens, NY, USA"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))
    go(page, base_url)
    page.locator("#q").fill("102-05 Ditmars")
    page.locator("#hits li").first.click()
    page.wait_for_function(f"() => {CARD}?.includes('Ditmars')")
    page.wait_for_timeout(700)
    still(page)
    assert set(words(page)) == {"geo", "id"} and "itmars" not in page.url
    page.get_by_role("button", name="Copy a link to this address").click()
    copied = urlsplit(page.evaluate("copied[0]"))
    assert "Ditmars" in unquote(copied.fragment) and "v=" in copied.fragment and "itmars" not in copied.query
    assert "itmars" not in page.url
    # Closing the card and zooming in there does not give it away either. Far away, it still stays out (#235).
    page.locator("#card .x").click()
    page.locator("#zin").click()
    still(page)
    assert set(words(page)) == {"geo", "id"}
    page.evaluate("void boardstatMap.map.jumpTo({ center: [-73.95, 40.65], zoom: 14 })")
    still(page)
    assert set(words(page)) == {"geo", "id"}


def test_a_slow_search_does_not_answer_for_another_area(page, base_url):
    """The answer for one area must not open under another area's name."""
    answer = {"features": [{"geometry": {"coordinates": [HERE[1], HERE[0]]}, "properties": {"label": "LaGuardia Airport"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))
    go(page, base_url, "explore.html")
    page.evaluate("() => { const f = window.fetch; window.fetch = async (u, o) => { if (String(u).includes('/requests/')) await new Promise((r) => (window.release = r)); return f(u, o); }; }")
    page.locator("#q").fill("LaGuardia Airport")
    page.locator("#hits li", has_text="LaGuardia Airport").first.click()
    page.wait_for_function("() => window.release")
    page.evaluate("void boardstatMap.setArea('nta', null)")
    page.wait_for_function("() => boardstatMap.kind === 'nta'")
    page.evaluate("release()")
    page.wait_for_timeout(500)
    assert page.evaluate(CARD) is None and page.evaluate("boardstatMap.kind") == "nta"


def test_a_drawn_shape_stays_out_until_copied(page, base_url):
    page.add_init_script(CLIPBOARD)
    ring = "-73.87800,40.77600;-73.86800,40.77600;-73.86800,40.77000;-73.87800,40.77000"
    go(page, base_url, f"explore.html?geo=draw#shape={ring}")
    assert n(page) > 0
    assert words(page) == {}
    page.get_by_role("button", name="Copy a link to this shape").click()
    page.wait_for_function("() => copied.length")
    page.evaluate("""() => { window.links = []; const say = history.replaceState; history.replaceState = function (...a) { say.apply(this, a); links.push(location.href); }; boardstatMap.map.panBy([30, 40], { duration: 0 }); }""")
    page.locator("#all").click()
    page.wait_for_function("() => boardstatMap.kind === 'city'")
    still(page)
    for y, x in re.findall(r"v=[\d.]+/([-\d.]+)/([-\d.]+)", " ".join(page.evaluate("links"))):
        assert meters((float(y), float(x)), (40.773, -73.873)) >= 1000  # not even on the way out
    copied = urlsplit(page.evaluate("copied[0]"))
    assert f"shape={ring}" in unquote(copied.fragment) and "shape" not in copied.query


def meters(a, b) -> float:
    return 111_195 * math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0])))


SPY = """
window.links = [location.href]; window.asks = 0;
const say = history.replaceState;
history.replaceState = function (...a) { say.apply(this, a); links.push(location.href); };
const ask = Geolocation.prototype.getCurrentPosition;
Geolocation.prototype.getCurrentPosition = function (...a) { asks++; return ask.apply(this, a); };
"""


def test_near_me_leaves_no_trace(page, base_url, context, network):
    context.grant_permissions(["geolocation"])
    context.set_geolocation({"latitude": HERE[0], "longitude": HERE[1], "accuracy": 12})
    page.add_init_script(SPY)
    go(page, base_url, "explore.html")
    assert page.evaluate("asks") == 0
    page.locator("#near").click()
    page.wait_for_function(f"() => {CARD}?.includes('Near you, in')")
    still(page)
    assert page.evaluate("asks") == 1
    # The count, again, from the circles on the map.
    said = int(re.search(r"([\d,]+) 311 request", page.evaluate(CARD))[1].replace(",", ""))
    spots = page.evaluate("boardstatMap.piles.map((p) => [p.y, p.x, p.n])")
    assert said == sum(k for y, x, k in spots if meters((y, x), HERE) <= 304.8) > 0
    assert not [link for link in page.evaluate("links") if "v=" in link]  # nor a point on the way there
    page.evaluate("void boardstatMap.map.panBy([80, 60], { duration: 0 })")
    still(page)
    digits = re.compile(rf"{HERE[0]:.3f}|{abs(HERE[1]):.3f}")
    for link in page.evaluate("links"):
        assert not digits.search(link), link
        for y, x in re.findall(r"v=[\d.]+/([-\d.]+)/([-\d.]+)", link):
            assert meters((float(y), float(x)), HERE) >= 1000, link
    # A second reading somewhere else: the first place stays out while the map leaves it.
    context.set_geolocation({"latitude": 40.7700, "longitude": -73.8890, "accuracy": 12})
    page.evaluate("document.querySelector('#near').click()")
    page.wait_for_timeout(1500)
    still(page)
    for y, x in re.findall(r"v=[\d.]+/([-\d.]+)/([-\d.]+)", " ".join(page.evaluate("links"))):
        assert meters((float(y), float(x)), HERE) >= 1000
    kept = page.evaluate("JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, history.state])")
    assert not digits.search(kept)
    assert not [u for u in network.asked if digits.search(u)]

    # Rough: said, and drawn. Far too rough: no counts. Outside the city: said.
    for where, accuracy, says in ((HERE, 88, "within about 300 feet"), (HERE, 2500, "too rough")):
        context.set_geolocation({"latitude": where[0], "longitude": where[1], "accuracy": accuracy})
        page.evaluate("document.querySelector('#near').click()")
        page.wait_for_function(f"() => {CARD}?.includes('{says}')")
    assert "four short blocks" not in page.evaluate(CARD)
    context.set_geolocation({"latitude": 40.7178, "longitude": -74.0431, "accuracy": 12})  # New Jersey
    page.evaluate("document.querySelector('#near').click()")
    page.wait_for_function("() => document.querySelector('#nearsay').innerText.includes('outside New York City')")


def test_near_me_refused(page, base_url):
    go(page, base_url, "explore.html")
    before = page.evaluate(CAMERA)
    page.locator("#near").click()
    page.wait_for_function("() => document.querySelector('#nearsay').innerText.includes('not shared')")
    assert page.evaluate(CAMERA) == before and page.locator("#q").is_visible()


def test_the_visit_counters_never_get_a_spot(browser):
    """On beta.nyc: one GoatCounter visit with the district only, and Google's tag never loads."""
    counts, asked = [], []
    ctx = _live_context(browser, counts)
    ctx.on("request", lambda r: asked.append(r.url))
    p = ctx.new_page()
    p.goto(LIVE + "explore.html?geo=cd&id=480&type=Noise#v=16.00/40.77400/-73.87300&card=at:-73.873,40.774:102-05+Ditmars")
    p.wait_for_load_state("load")
    p.wait_for_timeout(500)
    ctx.close()
    assert len(counts) == 1
    assert parse_qs(urlsplit(counts[0]).query)["p"] == ["www.beta.nyc/boardstat/explore.html?geo=cd&id=480"]
    assert not re.search(r"itmars|40\.77|Noise", unquote(counts[0]))
    assert not [u for u in asked if "googletagmanager" in u]


# ------------------------------------------------------------------ 3D, tabs, keyboard


def test_one_disk_is_one_request(page, base_url):
    go(page, base_url, AREA + "&3d=1")
    page.wait_for_timeout(500)
    disks, columns, spots = page.evaluate("[boardstatMap.columns.disks(), boardstatMap.columns.count(), boardstatMap.piles.length]")
    assert disks == n(page) and columns == spots
    # A disk is the same size on the screen at every zoom.
    size = "(() => { const c = boardstatMap.columns.last(); return [c.px.r, c.px.step]; })()"
    sizes = []
    for z in (11, 14, 17):
        page.evaluate(f"void boardstatMap.map.jumpTo({{ zoom: {z} }})")
        page.wait_for_timeout(200)
        sizes.append(page.evaluate(size))
    assert sizes[0] == sizes[1] == sizes[2]
    # Whole towers come first, so the tallest is no more than about a third of the map. Big disks are a choice.
    whole, tallest, high = page.evaluate(size)[1], "Math.max(...boardstatMap.piles.map((p) => p.n))", "boardstatMap.map.getCanvas().clientHeight"
    assert whole * page.evaluate(tallest) <= 0.31 * page.evaluate(high)
    assert "disks" not in words(page)
    page.get_by_role("button", name="See big disks").click()
    page.wait_for_timeout(1500)
    assert words(page)["disks"] == "1"
    assert page.evaluate(size)[1] > whole
    page.reload()
    page.wait_for_function("() => window.boardstatMap?.ready")
    page.get_by_role("button", name="See whole towers").click()
    assert "disks" not in words(page)


def test_going_3d_shows_the_tallest_column_but_leaves_a_close_look_alone(page, base_url):
    go(page, base_url, AREA)
    top = "(() => { const p = boardstatMap.piles.reduce((a, b) => (a.n > b.n ? a : b)), q = boardstatMap.map.project([p.x, p.y]), c = boardstatMap.map.getCanvas(); return { x: q.x, y: q.y, w: c.clientWidth, h: c.clientHeight }; })()"
    up = "() => boardstatMap.map.getPitch() > 40 && !boardstatMap.map.isMoving()"
    page.locator("#tilt").click()
    page.wait_for_function(up)
    page.wait_for_timeout(900)
    t = page.evaluate(top)
    assert 0 < t["x"] < t["w"] and 0.3 * t["h"] < t["y"] < t["h"]
    page.locator("#tilt").click()
    page.wait_for_function("() => boardstatMap.map.getPitch() === 0")
    # A close look at another block stays there.
    page.evaluate("(() => { const p = boardstatMap.piles.reduce((a, b) => (a.n > b.n ? a : b)); boardstatMap.map.jumpTo({ zoom: 17, center: [p.x + 0.02, p.y] }); })()")
    before = page.evaluate("boardstatMap.map.getCenter().toArray()")
    page.locator("#tilt").click()
    page.wait_for_function(up)
    page.wait_for_timeout(900)
    after = page.evaluate("boardstatMap.map.getCenter().toArray()")
    assert abs(before[0] - after[0]) < 1e-4 and abs(before[1] - after[1]) < 1e-4


def test_3d_has_outlines_and_no_district_blocks(page, base_url):
    key = "[...document.querySelectorAll('#key li:not(.note)')].filter((e) => !e.hidden).map((e) => e.innerText.replace(/\\s+/g, ' ')).join(' ')"
    paint = "[boardstatMap.map.getPaintProperty('cd', 'fill-opacity') === 0, boardstatMap.map.getPaintProperty('cd-line', 'line-color')]"
    for query, tap in {"": "Tap a district", "geo=nta": "Tap a neighborhood", "geo=boro": "Tap a borough"}.items():
        go(page, base_url, f"explore.html?{query}")
        page.evaluate("void boardstatMap.map.jumpTo({ zoom: 9 })")  # the test data is one small area, so the page opens close in
        page.wait_for_timeout(200)
        assert page.evaluate(paint) == [False, "#000"], query
        assert page.evaluate(key) == f"Fewer More requests {tap}."
        page.locator("#tilt").click()
        page.wait_for_function("() => boardstatMap.map.getPitch() > 40 && !boardstatMap.map.isMoving()")
        assert page.evaluate(paint) == [True, "#000"], query
        assert not page.evaluate("boardstatMap.map.getStyle().layers.some((l) => l.type === 'fill-extrusion')")
        assert page.evaluate(key) == tap + " to see its columns."
        page.locator("#tilt").click()
        page.wait_for_function("() => boardstatMap.map.getPitch() === 0")
        assert page.evaluate(key) == f"Fewer More requests {tap}."


def test_about_and_back_to_the_same_map(page, base_url):
    go(page, base_url, AREA + "&status=Closed")
    count = n(page)
    page.locator("#tabs a", has_text="About").click()
    page.wait_for_url("**/about.html")
    assert page.locator("#tabs [aria-current]").inner_text() == "About"
    contents = page.locator("nav.toc")
    for name in ("About the map", "Help and feedback", "Report a data problem", "Glossary", "What’s changed"):
        assert contents.get_by_role("link", name=name, exact=True).count() == 1, name
    for at in page.evaluate("[...document.querySelectorAll('nav.toc a[href^=\"#\"]')].map((a) => a.hash.slice(1))"):
        assert page.locator(f"#{at}").count() == 1, at
    assert "geo=cd&id=480" in contents.get_by_role("link", name="Report a data problem").get_attribute("href")
    # The other pages have the same tabs, and they lead back to the same place and filters.
    contents.get_by_role("link", name="Glossary").click()
    page.wait_for_url("**/glossary.html")
    page.locator("#tabs a", has_text="Map").click()
    page.wait_for_function("() => window.boardstatMap?.ready")
    assert n(page) == count and words(page)["status"] == "Closed" and "tab" not in words(page)


def test_every_tab_and_the_monthly_report(page, base_url):
    go(page, base_url)
    for tab, heading in {"changes": "Are reports going up or down?", "response": "Is the City responding?", "requests": "Every request"}.items():
        page.locator(f"#tabs [data-t={tab}]").click()
        page.locator("#page h2", has_text=heading).wait_for()
    page.locator("#tabs [data-t=report]").click()
    page.locator("#nnew").wait_for()
    text = page.locator("#page").inner_text()
    assert "Not an official City report" in text and "BetaNYC modified this data" in text
    new = int(page.locator("#nnew").inner_text().replace(",", ""))
    with page.expect_download() as d:
        page.locator("#mcsv").click()
    lines = d.value.path().read_text().splitlines()
    assert sum('"New in ' in line for line in lines) == new > 0
    assert words(page)["tab"] == "report"


def test_the_caveat_is_on_the_map_and_every_tab(page, base_url):
    go(page, base_url)
    says = "311 counts are reports, not problems. Closed doesn’t mean fixed."
    assert says in page.locator("#key").inner_text()
    for tab in ("changes", "response", "requests", "report"):
        page.locator(f"#tabs [data-t={tab}]").click()
        page.locator("#page h2").first.wait_for()
        page.wait_for_function("(says) => document.querySelector('#page').innerText.includes(says)", arg=says)


def test_the_map_and_the_long_list_by_keyboard(page, base_url):
    go(page, base_url)
    page.locator("#map canvas").focus()
    page.keyboard.press("Enter")
    page.wait_for_function(f"() => {CARD}")
    assert page.evaluate("document.activeElement.id") == "card"
    page.locator("#tabs [data-t=requests]").click()
    page.locator("#more").focus()
    page.keyboard.press("Enter")
    assert page.evaluate("[...document.querySelectorAll('.rows button')].indexOf(document.activeElement)") == 60
    page.wait_for_function("() => !document.querySelector('#total').textContent.includes('Loading')")
    assert page.locator(".rows button").count() > 60  # the year before, arriving late, does not shorten the list
    assert page.evaluate("[...document.querySelectorAll('.rows button')].indexOf(document.activeElement)") == 60  # nor move the keyboard


def test_an_area_by_keyboard(page, base_url):
    go(page, base_url, "explore.html")
    page.locator("[data-kind=nta]").focus()
    page.keyboard.press("Enter")
    page.locator("#area").focus()
    page.keyboard.type("laguardia")
    page.keyboard.press("Enter")
    page.wait_for_function("() => boardstatMap.kind === 'nta' && boardstatMap.id")
    still(page)
    assert "(Queens)" in page.locator("#where").inner_text()  # a neighborhood always says its borough
    page.keyboard.press("Escape")
    assert page.locator("#panel").is_hidden()


# ------------------------------------------------------------------ screen readers

HEARD = """addEventListener('DOMContentLoaded', () => {
  window.heard = [];
  new MutationObserver(() => heard.push(document.querySelector('#say').textContent)).observe(document.querySelector('#say'), { childList: true });
})"""


def hears(page, text) -> None:
    """The next thing said has this in it, and it is said once."""
    page.wait_for_function("(t) => window.heard.some((x) => x.includes(t))", arg=text)
    page.wait_for_timeout(700)
    said = page.evaluate("heard.splice(0)")
    assert len(said) == 1, said


def test_a_screen_reader_hears_each_change_once(page, base_url):
    page.add_init_script(HEARD)
    go(page, base_url, "explore.html")
    hears(page, "New York City: ")
    page.evaluate("void boardstatMap.setArea('cd', '480')")
    page.wait_for_function("() => boardstatMap.id === '480' && boardstatMap.ready")
    hears(page, " from a year before. Dec 2025 to Nov 2026.")
    page.locator("#dates [data-e='0'][data-u='m']").select_option("10")
    still(page)
    hears(page, "Oct 2025 to Nov 2026")
    page.locator("#status").select_option("Closed")
    hears(page, "status Closed")
    for tab, says in {"changes": "Are reports going up or down? Showing: ", "requests": "Every request. Showing: ", "report": " still open from before."}.items():
        page.locator(f"#tabs [data-t={tab}]").click()
        hears(page, says)
    go(page, base_url, AREA + "&start=2026-12-01&end=2026-12-23")
    hears(page, "Dec 2026 is not finished.")
    assert page.locator("#total[role]").count() == 0  # it changes several times while an area loads


def test_the_keyboard_never_loses_its_place(page, base_url):
    where = "document.activeElement.id || document.activeElement.dataset.t || document.activeElement.dataset.rep || document.activeElement.className"
    go(page, base_url)
    page.locator("#tabs [data-t=report]").focus()
    page.keyboard.press("Enter")
    page.locator("#nnew").wait_for()
    page.locator("#rm").focus()
    page.locator("#rm").select_option("03")
    page.wait_for_function("() => document.querySelector('#nnew') && document.querySelector('#page h2').textContent.includes('Mar')")
    page.wait_for_timeout(300)
    assert page.evaluate(where) == "rm"
    page.locator("[data-rep=year]").focus()
    page.keyboard.press("Enter")
    page.locator("#page h2", has_text="a short briefing").wait_for()
    page.wait_for_timeout(300)
    assert page.evaluate(where) == "year"
    # A table drawn again when the older requests come in
    go(page, base_url, AREA + "&status=Closed")
    page.evaluate(HOLD)
    page.locator("#tabs [data-t=response]").click()
    page.wait_for_function("() => waiting()")
    page.locator("#page th button", has_text="Agency").focus()
    page.evaluate("letGo(); mode = ''")
    page.locator("#oldwait").wait_for(state="detached")
    assert page.evaluate("document.activeElement.textContent") == "Agency"
    page.locator("#tabs [data-t=changes]").click()
    page.locator("#page [data-p]").first.focus()
    page.keyboard.press("Enter")
    still(page)
    assert page.evaluate(where) == "maplibregl-canvas"
    page.locator("#all").focus()
    page.keyboard.press("Enter")
    page.wait_for_timeout(300)
    assert page.evaluate(where) == "map"


@pytest.mark.parametrize("sized", ["phone"], indirect=True)
def test_the_skip_link_opens_the_options_on_a_phone(sized, base_url):
    page = go(sized, base_url)
    page.keyboard.press("Tab")
    page.keyboard.press("Enter")
    assert page.locator("#panel").is_visible() and page.evaluate("document.querySelector('#panel').contains(document.activeElement)")
    assert "#panel" not in page.url
    assert page.evaluate("document.querySelector('#strip').inert")  # it is under the sheet
    page.keyboard.press("Escape")
    assert not page.evaluate("document.querySelector('#strip').inert")


# ------------------------------------------------------------------ every screen size

FITS = """() => {
  const vis = (e) => e && !e.closest('[hidden]') && e.getClientRects().length;
  const box = (e) => e.getBoundingClientRect(), bad = [], name = (e) => e.id || String(e.className) || e.textContent.slice(0, 30);
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const parts = ['#head', '#tools', '#hello', '#card', '#open', '#strip', '#tower', '.maplibregl-ctrl-attrib'].map((s) => document.querySelector(s)).filter(vis);
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => hit(box(a), box(b)) && bad.push(`${name(a)} over ${name(b)}`)));
  if (document.documentElement.scrollWidth > innerWidth) bad.push('the page scrolls sideways');
  const things = [...document.querySelectorAll('button, select, input, summary, #key li, #total')].filter((e) => vis(e) && !e.closest('.maplibregl-control-container, .tag, .tw'));
  if (innerWidth === 466) for (const e of things) if (box(e).right > 382.5) bad.push(`under Safari's buttons: ${name(e)}`);
  if (matchMedia('(pointer: coarse)').matches)
    for (const e of things) if (e.matches('button, select, summary, input:not([type=checkbox])') && box(e).height < 43.5) bad.push(`small: ${name(e)} ${box(e).height}`);
  return bad;
}"""


@pytest.mark.parametrize("sized", SIZES, indirect=True)
def test_nothing_overlaps(sized, base_url):
    page = go(sized, base_url, "explore.html")
    assert page.evaluate(FITS) == [], "first visit"
    page.evaluate("void boardstatMap.setArea('cd', '480')")
    page.wait_for_function("() => boardstatMap.id === '480' && boardstatMap.ready")
    still(page)
    assert page.evaluate(FITS) == [], "a district"
    assert page.evaluate("document.querySelector('#strip').offsetHeight < innerHeight / 3"), "the strip leaves room for the map"
    page.evaluate("document.querySelector('#tabs [data-t=requests]').click(); document.querySelector('#page [data-a]').click()")
    page.wait_for_function(f"() => {CARD}")
    page.wait_for_timeout(800)
    assert page.evaluate(FITS) == [], "an open card"
    page.evaluate("void boardstatMap.setArea('cd', '480')")  # back to the whole district
    still(page)
    page.wait_for_timeout(800)
    page.evaluate("document.querySelector('#tilt').click()")
    page.wait_for_timeout(1200)
    assert page.evaluate(FITS) == [], "3D"
    page.evaluate("document.querySelector('.tag:not([hidden])').click()")
    page.wait_for_timeout(800)
    assert page.evaluate(FITS) == [], "3D with an open card"
    page.locator("#card .x").click()
    if page.locator("#open").is_visible():
        page.locator("#open").click()
        page.evaluate("document.querySelectorAll('#panel details').forEach((d) => (d.open = true))")
        page.wait_for_timeout(200)
        # On a phone the panel is a sheet over the map, so only the panel's own parts are checked there.
        assert [b for b in page.evaluate(FITS) if " over " not in b] == [], "the panel"
    page.evaluate("document.querySelector('#tabs [data-t=report]').click()")
    page.locator("#nnew").wait_for()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "the report"


@pytest.mark.parametrize("sized", ["phone", "desk"], indirect=True)
def test_axe(sized, base_url):
    page = go(sized, base_url)
    page.add_script_tag(url="https://cdn.jsdelivr.net/npm/axe-core@4.10.2/axe.min.js")

    def check(at):
        found = page.evaluate(
            "async () => (await axe.run(document, { exclude: [['.maplibregl-control-container']] })).violations.map((v) => `${v.impact} ${v.id} ${v.nodes[0].target}`)"
        )
        assert found == [], at

    check("flat")
    page.evaluate("document.querySelector('#tilt').click()")
    page.wait_for_timeout(1200)
    check("3D")
    if page.locator("#open").is_visible():
        page.locator("#open").click()
    page.evaluate("document.querySelectorAll('#panel details').forEach((d) => (d.open = true))")
    check("the panel")
    ids = page.evaluate("[...document.querySelectorAll('[id]')].map((e) => e.id)")
    assert len(ids) == len(set(ids)), "an id is used twice"
    for tab in ("changes", "response", "requests", "report"):
        page.evaluate(f"document.querySelector('#tabs [data-t={tab}]').click()")
        page.wait_for_timeout(500)
        check(tab)
