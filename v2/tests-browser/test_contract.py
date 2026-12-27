"""Promises from the list in docs/reviews/2026-12-25-speed-review.md that had no test before 2.0 (#228). They passed on 1.1 too."""
import re

import pytest

from test_explore import AREA, as_int, go, n, words


def drag(page, selector, a, b):
    """Press at one share of its width, let go at another."""
    r = page.locator(selector).bounding_box()
    y = r["y"] + r["height"] / 2
    page.mouse.move(r["x"] + r["width"] * a, y)
    page.mouse.down()
    page.mouse.move(r["x"] + r["width"] * b, y, steps=5)
    page.mouse.up()


def test_dragging_the_bars_picks_the_months(page, base_url):
    page.set_viewport_size({"width": 1440, "height": 900})
    go(page, base_url)
    bars = page.locator("#bars .b i")
    many, before = bars.count(), n(page)
    drag(page, "#bars .b", 0.5 / many, 2.5 / many)
    page.wait_for_function(f"document.querySelectorAll('#bars .b i.on').length === 3 && boardstatMap.n !== {before}")
    first, last = (bars.nth(i).get_attribute("title").split(":")[0] for i in (0, 2))
    assert first in page.locator("#strip").inner_text() and last in page.locator("#strip").inner_text()
    assert words(page)["start"].endswith("-01") and words(page)["start"] < words(page)["end"]
    assert n(page) == sum(as_int(bars.nth(i).get_attribute("title").split(": ")[1]) for i in range(3))


def test_the_strip_stays_folded(page, base_url):
    go(page, base_url)
    page.click("#fold")
    assert page.locator("#fold").inner_text().startswith("Show") and not page.locator("#key").is_visible()
    go(page, base_url)
    assert page.locator("#fold").inner_text().startswith("Show") and page.locator("#total").is_visible() and not page.locator("#key").is_visible()
    page.click("#fold")
    assert page.locator("#key").is_visible()


def test_drawing_a_shape_by_hand(page, base_url):
    """By mouse, then by the buttons a keyboard uses, with Undo, Finish and Cancel."""
    page.set_viewport_size({"width": 1440, "height": 900})
    go(page, base_url)
    whole = n(page)
    page.click("[data-kind=draw]")
    pen = page.locator("#pensay")
    assert "Click the map" in pen.inner_text() and page.locator("#pdone").is_disabled()
    box = page.locator("#map").bounding_box()
    at = lambda x, y: page.mouse.click(box["x"] + box["width"] * x, box["y"] + box["height"] * y)
    for i, (x, y) in enumerate([(0.25, 0.25), (0.6, 0.25), (0.6, 0.7), (0.4, 0.4)]):
        at(x, y)
        page.wait_for_function(f"document.querySelector('#pensay').textContent.startsWith('{i + 1} point')")
    page.click("#pundo")
    assert pen.inner_text().startswith("3 points")
    page.click("#pmid")
    assert pen.inner_text().startswith("4 points")
    page.click("#pundo")
    page.click("#pdone")
    page.wait_for_function("document.querySelector('#total').textContent.match(/\\d/) && document.querySelector('#pen').hidden && document.body.dataset.ready")
    page.wait_for_function(f"boardstatMap.n > 0 && boardstatMap.n < {whole}")
    assert "shape" not in words(page)  # it stays out of the link until someone copies one
    page.click("[data-kind=draw]")
    page.click("#pstop")
    assert page.locator("#pen").is_hidden()


def test_the_about_page_fills_in_its_dates(page, base_url):
    page.goto(base_url + "about.html")
    page.wait_for_function("document.querySelector('#map-left').textContent")
    day = r"[A-Z][a-z]+ \d+, 20\d\d"
    assert re.fullmatch(rf"311 requests from {day} to {day}, with their status as of {day}\.", page.locator("h1 + #map-dates").inner_text())
    assert page.locator("main").inner_text().count("status as of") == 1  # said once, under the title
    assert re.search(r"Since 20\d\d, that is [\d,]+ of [\d,]+ requests \([\d.]+%\)", page.locator("#map-left").inner_text())


@pytest.mark.parametrize("size", [(377, 580), (951, 537), (1440, 900)])
def test_every_section_of_about_leads_back_to_the_contents(page, base_url, size):
    page.set_viewport_size({"width": size[0], "height": size[1]})
    page.goto(base_url + "about.html")
    page.wait_for_function("document.querySelector('#map-left').textContent")
    box = "(() => { const r = document.querySelector('.contents .toc').getBoundingClientRect(); return [r.top, r.bottom]; })()"
    ups = page.locator("main section > .up:last-child a")
    assert ups.count() == page.locator("main section").count() == 6
    for i in range(6):
        ups.nth(i).scroll_into_view_if_needed()
        if size[0] == 1440:  # wide and tall: the contents stay beside the text
            top, bottom = page.evaluate(box)
            assert top >= 0 and bottom <= size[1]
        ups.nth(i).press("Enter")
        page.wait_for_function("document.activeElement.id === 'contents'")
        assert 0 <= page.evaluate(box)[0] < size[1] / 2
        page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement.hash") == "#map-h"



def test_a_click_on_the_list_pages_map_opens_that_district(page, base_url):
    page.goto(base_url + "choose.html")
    page.wait_for_function("document.querySelector('#map canvas')")
    page.locator("#map").scroll_into_view_if_needed()
    box = page.locator("#map").bounding_box()
    spots = [(box["x"] + box["width"] * x / 10, box["y"] + box["height"] * y / 10) for y in range(3, 9) for x in range(2, 9)]
    for _ in range(5):  # the lines come in a moment after the map; the hand says there is a district here
        for x, y in spots:
            page.mouse.move(x, y)
            page.wait_for_timeout(60)
            if page.evaluate("document.querySelector('#map canvas').style.cursor") == "pointer":
                label = page.evaluate("document.querySelector('#map canvas').title")
                page.mouse.click(x, y)
                page.wait_for_url(re.compile(r"explore\.html\?.*geo=cd&id=\d{3}"))
                assert label
                return
    raise AssertionError("no district under the mouse anywhere on the map")


def test_a_line_marks_when_the_city_changed_a_name(page, base_url):
    page.set_viewport_size({"width": 1440, "height": 900})
    go(page, base_url)
    assert page.locator("#bars u").count() == 0 and not page.locator("#names").is_visible()
    whole = n(page)
    go(page, base_url, AREA + "&type=Water+System")  # last used in July 2026
    assert page.locator("#bars u").count() >= 1 and "name change" in page.locator("#bars .l").inner_text()
    assert "The City’s name changed." in page.locator("#names").text_content() and page.locator("#names a[href*='help.html']").count()
    assert n(page) < whole
