"""Back and Forward on the map page (#235, js2/ui/steps.js): each tab, one address's own requests and the other report are a
step with a link of their own. Moving the map or changing a filter is not a step."""
import re
from urllib.parse import unquote, urlsplit

import pytest
from test_explore import AREA, CAMERA, CARD, CLIPBOARD, HERE, go, sized, still, words  # noqa: F401 (sized is a fixture)

STEPS = "history.length"
FOCUS = "document.activeElement.id || document.activeElement.textContent"
TAB = "document.querySelector('#tabs [aria-current]').dataset.t"


def settled(page) -> None:
    """The page shows the step the browser is on."""
    page.wait_for_timeout(200)
    page.wait_for_function("() => boardstatMap.ready && (document.querySelector('#page').hidden || !document.querySelector('#page').innerText.startsWith('Loading'))")
    page.wait_for_timeout(400)


def back(page) -> None:
    page.evaluate("history.back()")
    settled(page)


def forward(page) -> None:
    page.evaluate("history.forward()")
    settled(page)


def tap_a_pile(page) -> str:
    """Tap the busiest address on the map, and give back its name."""
    x, y = page.evaluate("""(() => { const m = boardstatMap.map, p = boardstatMap.piles.reduce((a, b) => (b.n > a.n ? b : a));
      m.jumpTo({ center: [p.x, p.y], zoom: 15.3 }); const b = m.getCanvas().getBoundingClientRect(), q = m.project([p.x, p.y]); return [b.x + q.x, b.y + q.y]; })()""")
    still(page)
    page.touchscreen.tap(x, y) if page.evaluate("matchMedia('(pointer: coarse)').matches") else page.mouse.click(x, y)
    page.wait_for_function(f"() => {CARD}")
    page.wait_for_timeout(800)
    still(page)
    return page.locator("#card h2").inner_text()


class Hold:
    """Requests that wait until the test lets them go."""

    def __init__(self, page, *urls):
        self.held, self.free = [], False
        for u in urls:
            page.route(u, lambda r: r.fallback() if self.free else self.held.append(r))

    def wait(self, page) -> None:
        for _ in range(100):
            if self.held:
                return
            page.wait_for_timeout(50)
        raise AssertionError("nothing was asked for")

    def go(self) -> None:
        self.free = True
        for r in self.held:
            r.fallback()


def same_camera(a, b) -> bool:
    return all(abs(x - y) < t for x, y, t in zip(a, b, (0.02, 5e-5, 5e-5, 1, 1), strict=True))


@pytest.mark.parametrize("sized", ["phone", "desk"], indirect=True)
def test_back_from_one_address_returns_to_the_map(sized, base_url):
    page = go(sized, base_url, AREA + "&agency=DOT|Other&start=2025-03-01&end=2025-12-31")
    page.evaluate("document.querySelector('#hello .x').click()")
    top = tap_a_pile(page)
    link, card, camera, steps = page.url, page.evaluate(CARD), page.evaluate(CAMERA), page.evaluate(STEPS)
    page.get_by_role("button", name="See each request here").click()
    settled(page)
    assert page.evaluate(STEPS) == steps + 1
    one = page.url
    assert words(page)["tab"] == "requests" and words(page)["only"] and "only" not in urlsplit(one).query
    assert f"Only {top}." in page.locator("#page .flag").inner_text()
    back(page)
    assert page.url == link and page.evaluate(CARD) == card and page.evaluate(TAB) == "map"
    assert same_camera(page.evaluate(CAMERA), camera)
    assert page.evaluate(FOCUS) == "See each request here"
    forward(page)
    assert page.url == one and f"Only {top}." in page.locator("#page .flag").inner_text()
    assert page.evaluate(FOCUS) == "page"
    page.reload()  # what the page remembered is gone: the links have to do
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    assert page.url == one and f"Only {top}." in page.locator("#page .flag").inner_text()
    back(page)
    assert page.url == link and page.evaluate(CARD) == card and same_camera(page.evaluate(CAMERA), camera)
    assert page.evaluate(FOCUS) == "card"
    go(page, base_url, one)  # someone else opens it
    settled(page)
    assert f"Only {top}." in page.locator("#page .flag").inner_text() and page.url == one


def test_several_steps_with_a_filter_in_between(page, base_url):
    go(page, base_url)
    start, n0, steps = page.url, page.evaluate("boardstatMap.n"), page.evaluate(STEPS)
    page.locator("#tabs [data-t=changes]").click()
    page.locator("#tabs [data-t=changes]").click()  # the same tab again is not a step
    settled(page)
    page.locator("#page [data-p]").first.click()  # one problem, on the map
    settled(page)
    probs, n1 = words(page)["type"], page.evaluate("boardstatMap.n")
    assert n1 < n0 and page.evaluate(STEPS) == steps + 2
    page.evaluate("void boardstatMap.map.panBy([200, 100], { duration: 0 })")  # neither is a move of the map, or a filter
    page.locator("#status").select_option("Closed")
    settled(page)
    assert page.evaluate(STEPS) == steps + 2
    camera = page.evaluate(CAMERA)
    page.locator("#tabs [data-t=report]").click()
    settled(page)
    page.locator("#page [data-rep=year]").click()
    settled(page)
    assert words(page)["report"] == "year" and page.evaluate(STEPS) == steps + 4
    back(page)
    assert "report" not in words(page) and page.locator("#nnew").count()
    back(page)
    assert page.evaluate(TAB) == "map" and words(page)["type"] == probs and words(page)["status"] == "Closed"
    assert same_camera(page.evaluate(CAMERA), camera)
    back(page)
    assert page.evaluate(TAB) == "changes" and "type" not in words(page) and "status" not in words(page)
    back(page)
    assert page.url == start and page.evaluate("boardstatMap.n") == n0 and page.locator("#status").input_value() == ""
    for tab in ("changes", "map", "report", "report"):
        forward(page)
        assert page.evaluate(TAB) == tab
    assert words(page)["report"] == "year" and words(page)["type"] == probs
    page.evaluate("history.go(-4)")
    page.evaluate("history.go(3)")  # quick, one on top of the other: the last one is shown
    settled(page)
    assert page.evaluate(TAB) == "report" and "report" not in words(page) and page.locator("#nnew").count()
    back(page)
    assert page.evaluate(TAB) == "map" and page.evaluate("boardstatMap.n") < n1


def test_back_from_a_boroughs_address_returns_to_the_borough(page, base_url):
    go(page, base_url, "explore.html?geo=boro&id=queens&start=2025-02-01&end=2026-01-31")
    top = tap_a_pile(page)
    link, camera = page.url, page.evaluate(CAMERA)
    page.get_by_role("button", name="See each request here").click()  # that opens the address's community district
    page.wait_for_function("() => document.querySelector('#page').innerText.includes('Only ')")
    settled(page)
    assert words(page)["geo"] == "cd"
    back(page)
    page.wait_for_function(f"() => {CARD}")
    page.wait_for_timeout(300)
    assert page.url == link and page.locator("#card h2").inner_text() == top and page.evaluate("boardstatMap.kind") == "boro"
    assert same_camera(page.evaluate(CAMERA), camera) and page.evaluate(FOCUS) == "card"
    forward(page)
    assert words(page)["geo"] == "cd" and f"Only {top}." in page.locator("#page .flag").inner_text()
    page.get_by_role("button", name="Show every address").click()
    assert "only" not in words(page)
    back(page)
    assert f"Only {top}." in page.locator("#page .flag").inner_text()


def test_a_typed_address_and_a_shape_come_back_but_stay_out_of_the_link(page, base_url):
    page.add_init_script(CLIPBOARD)
    page.add_init_script("""window.links = []; for (const k of ['pushState', 'replaceState']) { const f = history[k];
      history[k] = function (...a) { f.apply(this, a); links.push(location.href + JSON.stringify(history.state)); }; }""")
    go(page, base_url)
    key, lon, lat = page.evaluate("(() => { const p = boardstatMap.piles.filter((p) => /^\\d/.test(p.at[0]))[0]; return [p.at[0], p.x, p.y]; })()")
    answer = {"features": [{"geometry": {"coordinates": [lon, lat]}, "properties": {"label": "9 Typed Street, Queens, NY, USA"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))
    page.locator("#q").fill("9 Typed Street")
    page.locator("#hits li").first.click()
    page.wait_for_function(f"() => {CARD}?.includes('Typed')")
    page.wait_for_timeout(800)
    still(page)
    page.evaluate("links.length = 0")
    camera = page.evaluate(CAMERA)
    page.get_by_role("button", name="See each request here").click()
    settled(page)
    assert "You looked up a place, drew a shape or used Near me, so the web address of this page does not name this address." in page.locator("#page .flag").inner_text()
    assert set(words(page)) == {"geo", "id", "tab"}
    page.locator("#tabs [data-t=changes]").click()
    settled(page)
    back(page)
    assert "Only " in page.locator("#page .flag").inner_text()
    page.locator("#page [data-a]").first.click()  # that address again, from its list: still typed
    page.wait_for_function("() => document.querySelector('#card [data-only]')")
    settled(page)
    assert "card" not in words(page) and "v" not in words(page)
    page.get_by_role("button", name="See each request here").click()
    settled(page)
    assert "You looked up a place" in page.locator("#page .flag").inner_text()
    back(page)
    back(page)
    back(page)
    assert "Typed" in page.evaluate(CARD) and same_camera(page.evaluate(CAMERA), camera)
    said = unquote(" ".join(page.evaluate("links")))
    assert "Typed" not in said and key not in said and "v=" not in said and "card=" not in said and "only=" not in said

    ring = "-73.87800,40.77600;-73.86800,40.77600;-73.86800,40.77000;-73.87800,40.77000"
    go(page, base_url, f"explore.html?geo=draw#shape={ring}")
    n = page.evaluate("boardstatMap.n")
    page.evaluate("links.length = 0")
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    page.locator("#all").click()
    page.wait_for_function("() => boardstatMap.kind === 'city'")
    settled(page)
    back(page)
    assert page.evaluate("boardstatMap.n") == n and page.evaluate("boardstatMap.kind") == "draw"
    assert not re.search("shape|v=|73[.]8", unquote(" ".join(page.evaluate("links"))))


def test_old_links_and_back_while_the_page_opens(page, base_url):
    """A link from before #235 names the tab and the card, and means every request."""
    go(page, base_url)
    top = tap_a_pile(page)
    go(page, base_url, page.url.replace("#", "&tab=requests#"))
    settled(page)
    assert page.locator("#page h2").first.inner_text() == "Every request" and "only" not in words(page)
    page.locator("#tabs [data-t=map]").click()
    settled(page)
    assert page.locator("#card h2").inner_text() == top

    page.goto("about:blank")
    page.goto(base_url + AREA, wait_until="commit")
    page.wait_for_selector("#tabs [data-t=changes]")
    page.wait_for_function("() => !document.querySelector('#boot')")
    page.evaluate("() => { document.querySelector('#tabs [data-t=changes]').click(); history.back(); }")
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    assert page.evaluate(TAB) == "map" and "tab" not in words(page) and page.locator("#stage").is_visible()


@pytest.mark.parametrize("sized", ["phone"], indirect=True)
def test_near_me_that_comes_after_back_changes_nothing(sized, base_url):
    page = sized
    page.add_init_script(f"""Geolocation.prototype.getCurrentPosition = (ok) => {{ window.found = () => ok({{ coords: {{ latitude: {HERE[0]}, longitude: {HERE[1]}, accuracy: 12 }} }}); }};""")
    go(page, base_url)
    page.locator("#tabs [data-t=changes]").click()
    settled(page)
    page.locator("#tabs [data-t=map]").click()
    settled(page)
    page.evaluate("document.querySelector('#near').click()")
    back(page)
    page.evaluate("found()")
    settled(page)
    assert page.evaluate(TAB) == "changes"


def test_back_while_a_reload_is_still_opening(page, base_url):
    """The step someone goes back to keeps its own link, and so does the one that was opening."""
    go(page, base_url)
    for tab in ("changes", "requests"):
        page.locator(f"#tabs [data-t={tab}]").click()
        settled(page)
    hold = Hold(page, "**/maplibre-gl*js*")
    page.evaluate("setTimeout(() => location.reload())")
    hold.wait(page)
    page.wait_for_function("() => document.body && document.querySelector('#tabs [data-t=changes]') && !document.querySelector('#boot')")
    page.evaluate("history.back()")
    page.wait_for_timeout(200)
    hold.go()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    assert page.evaluate(TAB) == words(page)["tab"] == "changes"
    forward(page)
    assert page.evaluate(TAB) == words(page)["tab"] == "requests"


def test_forward_to_a_list_that_back_cut_off(page, base_url):
    go(page, base_url, "explore.html?geo=boro&id=queens&start=2025-02-01&end=2026-01-31")
    top = tap_a_pile(page)
    link = page.url
    hold = Hold(page, "**/311/**/requests/*.parquet*")
    page.get_by_role("button", name="See each request here").click()
    hold.wait(page)
    page.evaluate("history.back()")
    page.wait_for_timeout(300)
    hold.go()
    settled(page)
    page.wait_for_function(f"() => {CARD}")
    assert page.url == link
    forward(page)
    assert f"Only {top}." in page.locator("#page .flag").inner_text()
    assert words(page)["geo"] == "cd" and words(page)["only"]


def test_reload_after_back_cut_off_a_list_and_forward(page, base_url):
    go(page, base_url, "explore.html?geo=boro&id=queens&start=2025-02-01&end=2026-01-31")
    top = tap_a_pile(page)
    hold = Hold(page, "**/311/**/requests/*.parquet*")
    page.get_by_role("button", name="See each request here").click()
    hold.wait(page)
    page.evaluate("history.back()")
    page.wait_for_timeout(300)
    hold.go()
    settled(page)
    page.reload()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    forward(page)
    assert f"Only {top}." in page.locator("#page .flag").inner_text()


def test_back_from_reading_a_whole_borough(page, base_url):
    go(page, base_url, "explore.html?geo=boro&id=queens&start=2025-02-01&end=2026-01-31")
    few = page.evaluate("boardstatMap.piles.length")
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    page.locator("#page [data-deep]").click()
    page.wait_for_function("() => document.querySelector('#page .rows')")
    back(page)
    assert page.evaluate("boardstatMap.piles.length") == few
    forward(page)
    assert page.locator("#page .rows").count() == 1  # still here, with no new download


def test_a_typed_address_stays_out_when_it_is_tapped_later(page, base_url):
    go(page, base_url)
    key, lon, lat = page.evaluate("(() => { const p = boardstatMap.piles.filter((p) => /^\\d/.test(p.at[0]))[0]; return [p.at[0], p.x, p.y]; })()")
    answer = {"features": [{"geometry": {"coordinates": [lon, lat]}, "properties": {"label": key + ", Queens, NY, USA"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))
    page.locator("#q").fill(key)
    page.locator("#hits li").first.click()
    page.wait_for_function(f"() => {CARD}")
    page.wait_for_timeout(800)
    page.locator("#tabs [data-t=requests]").click()  # not by way of its card
    settled(page)
    page.get_by_role("button", name=f"See {key} on the map").first.click()
    page.wait_for_function("() => document.querySelector('#card h2')")
    settled(page)
    assert "card" not in words(page) and "v" not in words(page)
    page.get_by_role("button", name="See each request here").click()
    settled(page)
    assert "only" not in words(page) and "card" not in words(page)


def test_a_whole_borough_gives_a_link_that_opens_the_list(page, base_url):
    go(page, base_url, "explore.html?geo=boro&id=queens&start=2025-02-01&end=2026-01-31")
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    page.locator("#page [data-deep]").click()
    page.wait_for_function("() => document.querySelector('#page .rows')")
    page.locator("#tabs [data-t=map]").click()
    settled(page)
    top = tap_a_pile(page)
    page.get_by_role("button", name="See each request here").click()
    page.wait_for_function("() => document.querySelector('#page .flag')")
    settled(page)
    go(page, base_url, page.url)
    settled(page)
    assert f"Only {top}." in page.locator("#page .flag").inner_text()


def test_back_when_the_lines_do_not_load(page, base_url):
    go(page, base_url, "explore.html?geo=boro&id=queens")
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    page.locator("#all").click()
    page.wait_for_function("() => boardstatMap.kind === 'city'")
    settled(page)
    page.reload()
    page.wait_for_selector("body[data-ready]", state="attached")
    # an empty answer, not an error: an error in the console fails every test
    page.route("**/boro.geojson*", lambda r: r.fulfill(body="", headers={"access-control-allow-origin": "*"}))
    page.evaluate("history.back()")
    page.wait_for_selector("#total [data-again]")
    assert words(page)["geo"] == "boro"
    page.evaluate("void boardstatMap.map.jumpTo({ center: [-73.87, 40.77], zoom: 13 })")
    page.wait_for_timeout(300)
    assert words(page)["v"].startswith("13.00/")  # the link follows the page again
    page.unroute("**/boro.geojson*")
    page.locator("#total [data-again]").click()
    settled(page)
    assert page.evaluate("boardstatMap.kind") == "boro" and "requests" in page.locator("#total").inner_text()


def test_a_search_that_is_answered_after_back_changes_nothing(page, base_url):
    go(page, base_url)
    for tab in ("changes", "map"):
        page.locator(f"#tabs [data-t={tab}]").click()
        settled(page)
    steps = page.evaluate(STEPS)
    answer = {"features": [{"geometry": {"coordinates": [HERE[1], HERE[0]]}, "properties": {"label": "9 Typed Street, Queens, NY, USA"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))
    hold = Hold(page, "https://geosearch.planninglabs.nyc/**")
    page.locator("#q").fill("9 Typed Street")
    page.locator("#q").press("Enter")
    hold.wait(page)
    back(page)
    hold.go()
    settled(page)
    assert page.evaluate(TAB) == "changes" and page.evaluate(STEPS) == steps


def test_near_me_and_an_area_card_come_back(page, base_url):
    page.add_init_script(f"""Geolocation.prototype.getCurrentPosition = (ok) => ok({{ coords: {{ latitude: {HERE[0]}, longitude: {HERE[1]}, accuracy: 12 }} }});""")
    go(page, base_url)
    page.evaluate("document.querySelector('#near').click()")
    page.wait_for_function(f"() => {CARD}")
    page.wait_for_timeout(800)
    still(page)
    near, camera = page.evaluate(CARD), page.evaluate(CAMERA)
    page.locator("#tabs [data-t=changes]").click()
    settled(page)
    page.locator("#status").select_option("Closed")
    settled(page)
    page.locator("#all").click()  # another place, so the dot goes too
    page.wait_for_function("() => boardstatMap.kind === 'city'")
    settled(page)
    back(page)
    assert page.evaluate(CARD) == near and page.locator(".you").count() == 1 and same_camera(page.evaluate(CAMERA), camera)
    assert page.locator("#card .x").count() == 1 and "card" not in words(page) and "v" not in words(page)


def test_the_report_that_is_on_already_is_not_a_step(page, base_url):
    go(page, base_url)
    page.locator("#tabs [data-t=report]").click()
    settled(page)
    steps = page.evaluate(STEPS)
    page.locator("#page [data-rep=month]").click()
    settled(page)
    assert page.evaluate(STEPS) == steps


def test_what_a_tap_does_last_is_dropped_after_back(page, base_url):
    go(page, base_url)
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    link = page.url
    page.evaluate("() => { document.querySelector('#page [data-a]').click(); history.back(); }")
    settled(page)
    assert page.evaluate(TAB) == "requests" and page.url == link and page.evaluate(CARD) is None
    page.locator("#tabs [data-t=report]").click()
    settled(page)
    page.evaluate("() => { document.querySelector('#page [data-rep=year]').click(); history.back(); }")
    settled(page)
    assert "report" not in words(page) and page.evaluate("document.activeElement.dataset.rep") != "year"


def test_the_way_to_the_lists_is_not_a_step(page, base_url):
    go(page, base_url)
    tap_a_pile(page)
    page.locator("#tabs [data-t=report]").click()
    settled(page)
    link, steps = page.url, page.evaluate(STEPS)
    page.get_by_role("link", name="Go to the lists").click()
    settled(page)
    assert page.url == link and page.evaluate(STEPS) == steps and page.evaluate(FOCUS) == "lnew"
    assert page.locator("#lnew").evaluate("e => e.getBoundingClientRect().top < innerHeight / 2")


def test_a_near_me_dot_goes_with_its_step(page, base_url):
    page.add_init_script(f"""Geolocation.prototype.getCurrentPosition = (ok) => ok({{ coords: {{ latitude: {HERE[0]}, longitude: {HERE[1]}, accuracy: 12 }} }});""")
    go(page, base_url)
    page.locator("#tabs [data-t=changes]").click()
    settled(page)
    page.evaluate("document.querySelector('#near').click()")
    page.wait_for_selector(".you")
    page.wait_for_timeout(800)
    settled(page)
    back(page)
    back(page)
    assert page.evaluate(TAB) == "map" and page.locator(".you").count() == 0
    forward(page)
    forward(page)
    assert page.locator(".you").count() == 1 and "Near you" in page.evaluate(CARD)
    page.locator("#tabs [data-t=changes]").click()
    settled(page)
    answer = {"features": [{"geometry": {"coordinates": [-73.89458, 40.77786]}, "properties": {"label": "9 Typed Street, Queens, NY, USA"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))
    page.locator("#q").fill("9 Typed Street")
    page.locator("#hits li").first.click()
    page.wait_for_function(f"() => {CARD}?.includes('Typed')")
    page.wait_for_timeout(800)
    back(page)
    back(page)
    assert "Near you" in page.evaluate(CARD) and page.locator(".you").count() == 1 and page.locator(".maplibregl-marker").count() == 1


def test_a_near_me_dot_goes_after_a_reload_too(page, base_url):
    page.add_init_script(f"""Geolocation.prototype.getCurrentPosition = (ok) => ok({{ coords: {{ latitude: {HERE[0]}, longitude: {HERE[1]}, accuracy: 12 }} }});""")
    go(page, base_url)
    top = tap_a_pile(page)
    for tab in ("changes", "map"):
        page.locator(f"#tabs [data-t={tab}]").click()
        settled(page)
    page.reload()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    page.evaluate("document.querySelector('#near').click()")
    page.wait_for_selector(".you")
    page.wait_for_timeout(800)
    assert tap_a_pile(page) == top and page.locator(".you").count() == 1
    back(page)
    back(page)
    assert page.locator(".you").count() == 0 and page.locator("#card h2").inner_text() == top


def test_the_tab_a_link_names_is_not_a_step_while_it_opens(page, base_url):
    page.goto("about:blank")
    hold = Hold(page, "**/maplibre-gl*js*")
    page.goto(base_url + AREA + "&tab=requests", wait_until="commit")
    hold.wait(page)
    page.wait_for_function("() => document.body && document.querySelector('#tabs [data-t=requests]') && !document.querySelector('#boot')")
    steps = page.evaluate(STEPS)
    page.locator("#tabs [data-t=requests]").click()
    hold.go()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    assert page.evaluate(STEPS) == steps and page.evaluate(TAB) == words(page)["tab"] == "requests"


def test_a_filter_picked_while_back_is_loading_wins(page, base_url):
    go(page, base_url, "explore.html?geo=boro&id=queens&start=2025-02-01&end=2026-01-31")
    tap_a_pile(page)
    page.get_by_role("button", name="See each request here").click()
    page.wait_for_function("() => document.querySelector('#page .flag')")
    settled(page)
    page.reload()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    hold = Hold(page, "**/311/**/*bus*")
    page.evaluate("history.back()")
    hold.wait(page)
    page.wait_for_timeout(500)
    page.evaluate("() => { const s = document.querySelector('#status'); s.value = 'Closed'; s.dispatchEvent(new Event('change', { bubbles: true })); }")
    hold.go()
    settled(page)
    assert words(page)["status"] == "Closed" and page.evaluate(CARD) is None and "card" not in words(page)


def test_a_typed_address_stays_out_at_its_second_place_too(page, base_url):
    """311 can have one address at two places. The second is too far from what was typed to be known by where it is."""
    go(page, base_url)
    key = page.evaluate("boardstatMap.piles.filter((p) => /^\\d/.test(p.at[0]))[0].at[0]")
    answer = {"features": [{"geometry": {"coordinates": [HERE[1], HERE[0]]}, "properties": {"label": key.title() + ", Queens, NY, USA"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))
    far = page.evaluate(f"(() => {{ const p = boardstatMap.piles.find((p) => p.at[0] === {key!r}); return Math.hypot((p.x - {HERE[1]}) * 84000, (p.y - {HERE[0]}) * 111000); }})()")
    assert far > 50
    page.locator("#q").fill(key)
    page.locator("#hits li").first.click()
    page.wait_for_function(f"() => {CARD}")
    page.wait_for_timeout(800)
    page.locator("#card .x").click()
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    page.get_by_role("button", name=f"See {key} on the map").first.click()
    page.wait_for_function("() => document.querySelector('#card [data-only]')")
    settled(page)
    assert "card" not in words(page)
    page.get_by_role("button", name="See each request here").click()
    settled(page)
    assert "only" not in words(page) and "card" not in words(page)


def test_a_tap_on_requests_while_one_address_loads_keeps_it(page, base_url):
    go(page, base_url, "explore.html?geo=boro&id=queens&start=2025-02-01&end=2026-01-31")
    top = tap_a_pile(page)
    hold = Hold(page, "**/311/**/requests/*.parquet*")
    page.get_by_role("button", name="See each request here").click()
    hold.wait(page)
    page.locator("#tabs [data-t=requests]").click()
    hold.go()
    page.wait_for_function("() => document.querySelector('#page .flag')")
    settled(page)
    link = page.url
    assert words(page)["only"] and f"Only {top}." in page.locator("#page .flag").inner_text()

    page.goto("about:blank")
    hold = Hold(page, "**/maplibre-gl*js*")
    page.goto(link, wait_until="commit")
    hold.wait(page)
    page.wait_for_function("() => document.body && document.querySelector('#tabs [data-t=requests]') && !document.querySelector('#boot')")
    page.locator("#tabs [data-t=requests]").click()
    hold.go()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    assert page.url == link and f"Only {top}." in page.locator("#page .flag").inner_text()


def test_a_typed_pin_comes_back_without_its_card(page, base_url):
    go(page, base_url)
    answer = {"features": [{"geometry": {"coordinates": [HERE[1], HERE[0]]}, "properties": {"label": "9 Typed Street, Queens, NY, USA"}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))
    page.locator("#q").fill("9 Typed Street")
    page.locator("#hits li").first.click()
    page.wait_for_function(f"() => {CARD}?.includes('Typed')")
    page.wait_for_timeout(800)
    page.locator("#card .x").click()
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    page.locator("#all").click()
    page.wait_for_function("() => boardstatMap.kind === 'city'")
    settled(page)
    back(page)
    assert page.locator(".maplibregl-marker").count() == 1 and page.evaluate(CARD) is None


def opening(page, link):
    """Open a link, and stop while the map's code is on its way."""
    page.goto("about:blank")
    hold = Hold(page, "**/maplibre-gl*js*")
    page.goto(link, wait_until="commit")
    hold.wait(page)
    page.wait_for_function("() => document.body && document.querySelector('#tabs [data-t=requests]') && !document.querySelector('#boot')")
    return hold


def test_a_tap_on_map_while_a_card_link_opens_keeps_the_card(page, base_url):
    go(page, base_url)
    top = tap_a_pile(page)
    link = page.url
    hold = opening(page, link)
    page.locator("#tabs [data-t=map]").click()
    hold.go()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    assert page.url == link and page.locator("#card h2").inner_text() == top


def test_a_tab_picked_while_a_shape_link_opens_stays(page, base_url):
    ring = "-73.87800,40.77600;-73.86800,40.77600;-73.86800,40.77000;-73.87800,40.77000"
    hold = opening(page, base_url + f"explore.html?geo=draw#shape={ring}")
    steps = page.evaluate(STEPS)
    page.locator("#tabs [data-t=changes]").click()
    hold.go()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    assert page.evaluate(STEPS) == steps + 1 and page.evaluate(TAB) == words(page)["tab"] == "changes"
    n = page.evaluate("boardstatMap.n")
    assert page.evaluate("boardstatMap.kind") == "draw" and "shape" not in page.url and page.evaluate("document.activeElement.dataset.t") == "changes"
    back(page)
    assert page.evaluate(TAB) == "map" and page.evaluate("boardstatMap.kind") == "draw"
    assert 0 < page.evaluate("boardstatMap.n") == n < 5000 and page.get_by_role("button", name="Copy a link to this shape").count() == 1
    assert "shape" not in page.url
    forward(page)
    assert page.evaluate(TAB) == "changes" and page.evaluate("boardstatMap.n") == n


# ---- after someone looks up an address, draws a shape or uses Near me, no link names an address or a spot on the map (hush in state/link.js)
LINKS = """window.links = []; for (const k of ['pushState', 'replaceState']) { const f = history[k];
  history[k] = function (...a) { f.apply(this, a); links.push(location.href + '#' + JSON.stringify(history.state)); }; }"""


def answers(page, label, lon, lat):
    answer = {"features": [{"geometry": {"coordinates": [lon, lat]}, "properties": {"label": label}}]}
    page.route("https://geosearch.planninglabs.nyc/**", lambda r: r.fulfill(json=answer, headers={"access-control-allow-origin": "*"}))


def look_up(page, typed):
    page.locator("#q").fill(typed)
    page.locator("#hits li").first.click()


def tap_in_the_list(page, name):
    """On the Requests tab: that address on the map, then its own list."""
    page.get_by_role("button", name=f"See {name} on the map", exact=True).first.click()
    page.wait_for_function("() => document.querySelector('#card [data-only]')")
    settled(page)
    page.get_by_role("button", name="See each request here").click()
    settled(page)
    assert f"Only {name}." in page.locator("#page .flag").inner_text()


def says_nothing(page):
    said = [unquote(x) for x in [*page.evaluate("links"), page.url]]
    assert not [x for x in said if re.search("card=|only=|[#&]v=|shape=", x)]
    assert all(re.search(r'#(null|\{"n":\d+\})$', x) for x in said[:-1])


def test_a_lookup_that_back_cut_off_is_still_private(page, base_url):
    page.add_init_script(LINKS)
    go(page, base_url, "explore.html")
    for tab in ("changes", "map"):
        page.locator(f"#tabs [data-t={tab}]").click()
        settled(page)
    answers(page, "18-01 45 Street, Queens, NY, USA", -73.8730, 40.7740)
    hold = Hold(page, "**/311/**/requests/*.parquet*")
    look_up(page, "18-01 45 Street")
    hold.wait(page)
    page.evaluate("links.length = 0")
    page.evaluate("history.back()")
    page.wait_for_timeout(300)
    hold.go()
    settled(page)
    forward(page)
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    tap_in_the_list(page, "18-01 45 STREET")
    says_nothing(page)


@pytest.mark.parametrize(
    ("label", "lon", "lat", "name"),
    [
        ("La Guardia Airport, Queens, NY 11371, USA", -73.8745, 40.7747, "LAGUARDIA AIRPORT"),
        ("18-01  45th Street, Queens, NY, USA", -73.8730, 40.7740, "18-01 45 STREET"),
    ],
)
def test_a_lookup_by_another_spelling_is_still_private(page, base_url, label, lon, lat, name):
    page.add_init_script(LINKS)
    go(page, base_url)
    answers(page, label, lon, lat)
    look_up(page, name)
    page.wait_for_function(f"() => {CARD} !== null")
    page.wait_for_timeout(800)
    page.locator("#card .x").click()
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    tap_in_the_list(page, name)
    says_nothing(page)
    page.reload()  # the page's memory is gone, and the visit is not over
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    tap_in_the_list(page, name)
    says_nothing(page)


def test_closing_the_card_does_not_say_where_the_map_is(page, base_url):
    page.add_init_script(LINKS)
    go(page, base_url)
    answers(page, "18-01 45 STREET, Queens, NY, USA", -73.8730, 40.7740)
    look_up(page, "18-01 45 STREET")
    page.wait_for_function(f"() => {CARD} !== null")
    page.wait_for_timeout(800)
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    tap_in_the_list(page, "18-01 45 STREET")
    back(page)
    said = page.locator("#card").inner_text()
    page.locator("#card .x").click()
    page.evaluate("void boardstatMap.map.panBy([60, 40], { duration: 0 })")
    settled(page)
    says_nothing(page)
    assert "so the web address of this page does not name this address" in said


def test_near_me_and_a_shape_start_it_too(page, base_url):
    page.add_init_script(LINKS + "; Geolocation.prototype.getCurrentPosition = (ok, no) => no({ code: 1 });")
    for start in ("document.querySelector('#near').click()", "document.querySelector('[data-kind=draw]').click()"):
        go(page, base_url)
        page.evaluate("sessionStorage.clear()")
        go(page, base_url)
        tap_a_pile(page)
        assert "card" in words(page)
        page.evaluate(start)
        page.wait_for_function("() => !location.hash")
        page.evaluate("links.length = 0")
        if "draw" in start:
            page.wait_for_selector("#pstop", state="visible")
            page.locator("#pstop").click()
            go(page, base_url)
        tap_a_pile(page)
        says_nothing(page)


LEFT = "decodeURIComponent(sessionStorage.getItem('boardstat-map'))"
COPIED = "explore.html?geo=cd&id=480#v=16.50/40.77400/-73.87300&card=at:-73.873,40.774:18-01 45 STREET, Queens, NY, USA"


def to_about(page):
    """Leave for About at once, even while the map page loads."""
    page.evaluate("location.href = 'about.html'")
    page.wait_for_url("**/about.html")
    assert not re.search("card=|only=|[#&]v=|shape=", page.evaluate(LEFT))
    assert not re.search("card=|only=|[#&]v=|shape=", unquote(page.locator("a[data-t=map]").first.get_attribute("href")))


def test_an_address_that_back_cut_off_before_the_search_is_private(page, base_url):
    page.add_init_script(LINKS)
    go(page, base_url)
    for tab in ("changes", "map"):
        page.locator(f"#tabs [data-t={tab}]").click()
        settled(page)
    top = tap_a_pile(page)
    assert "card" in words(page) and not page.locator("#card .quietly").is_visible()
    page.evaluate("""(() => { links.length = 0; const q = document.querySelector('#q'); q.value = '18-01 45 STREET';
      q.dispatchEvent(new Event('input', { bubbles: true })); })()""")
    says_nothing(page)
    assert page.locator("#card h2").inner_text() == top and page.locator("#card .quietly").is_visible()
    page.evaluate("history.back()")
    settled(page)
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    page.evaluate("links.length = 0")
    tap_in_the_list(page, "18-01 45 STREET")
    says_nothing(page)


def test_a_tab_picked_while_a_copied_address_opens_names_nothing(page, base_url):
    page.add_init_script(LINKS)
    hold = opening(page, base_url + COPIED)
    page.evaluate("links.length = 0")
    page.locator("#tabs [data-t=changes]").click()
    says_nothing(page)
    hold.go()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    page.locator("#tabs [data-t=requests]").click()
    settled(page)
    tap_in_the_list(page, "18-01 45 STREET")
    says_nothing(page)
    for _ in range(4):
        back(page)  # to the step the link opened
    assert page.evaluate(TAB) == "map" and "18-01 45 STREET, Queens" in page.locator("#card").inner_text()
    assert not re.search("card=|[#&]v=", page.url)


@pytest.mark.parametrize("link", [COPIED, "explore.html?geo=draw#shape=-73.878,40.776;-73.868,40.776;-73.868,40.770"])
def test_leaving_while_a_copied_link_opens_keeps_nothing(page, base_url, link):
    opening(page, base_url + link)
    to_about(page)


@pytest.mark.parametrize("leave", ["changes", "about"])
def test_a_list_that_is_still_loading_names_nothing_after_a_lookup_starts(page, base_url, leave):
    page.add_init_script(LINKS)
    go(page, base_url, "explore.html?geo=boro&id=queens")
    tap_a_pile(page)
    hold = Hold(page, "**/311/**/requests/*.parquet*")
    page.get_by_role("button", name="See each request here").click()
    hold.wait(page)
    assert "only" in words(page)  # nobody has looked anything up yet
    answers(page, "18-01 45 STREET, Queens, NY, USA", -73.8730, 40.7740)
    page.evaluate("links.length = 0")
    page.locator("#q").evaluate("(q) => { q.value = '18-01 45 STREET'; q.dispatchEvent(new Event('input', { bubbles: true })); }")
    says_nothing(page)
    if leave == "about":
        return to_about(page)
    page.locator("#tabs [data-t=changes]").click()
    hold.go()
    settled(page)
    says_nothing(page)


def test_a_shape_started_while_the_map_loads_starts_it(page, base_url):
    page.add_init_script(LINKS)
    hold = opening(page, base_url + AREA)
    page.evaluate("document.querySelector('[data-kind=draw]').click()")
    assert page.evaluate("sessionStorage.getItem('boardstat-quiet')") == "1"
    page.evaluate("document.querySelector('[data-kind=cd]').click()")
    hold.go()
    page.wait_for_selector("body[data-ready]", state="attached")
    settled(page)
    page.evaluate("links.length = 0; void boardstatMap.map.panBy([60, 40], { duration: 0 })")
    settled(page)
    says_nothing(page)
