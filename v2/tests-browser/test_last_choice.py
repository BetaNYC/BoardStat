"""The last choice wins (#228): an answer that comes in late never lands on a newer choice, and a file is of what was on the page at the click."""
import csv
import re

import pytest
from conftest import ADDRESS_PATH, wait_for_data
from test_explore import AREA

MAY, SPRING = (ADDRESS_PATH + x for x in ("&start=2026-05-01&end=2026-05-31", "&start=2026-03-01&end=2026-06-30"))


def dates(page, a, b):
    page.fill("#f-start", a)
    page.fill("#f-end", b)
    page.click("#apply")


def says(page, n):
    """The status line, the big number and the list all say n."""
    page.wait_for_function("(n) => document.getElementById('status').textContent.startsWith(n + ' request')", arg=str(n))
    page.wait_for_function("(n) => document.getElementById('page-label').textContent.endsWith(' of ' + n)", arg=str(n))
    assert page.locator("#kpis .value").first.inner_text() == str(n)


def list_in(page):
    wait_for_data(page)
    page.wait_for_function("!document.querySelector('#download').disabled && document.querySelector('#page-label').textContent")


def test_new_dates_while_the_page_opens(page, base_url, server):
    server.hold = "2026/requests"
    page.goto(base_url + MAY)
    page.wait_for_function("document.getElementById('f-start').value === '2026-05-01' && !document.getElementById('apply').disabled")
    page.wait_for_function("document.getElementById('status').textContent")
    assert server.waiting
    dates(page, "2025-02-01", "2025-02-28")
    server.let_go()
    says(page, 32)


def test_a_file_is_of_what_was_there_at_the_click(page, base_url, server, tmp_path):
    page.goto(base_url + MAY)
    list_in(page)
    page.locator("#acmp svg").first.wait_for()
    page.wait_for_timeout(300)
    server.hold = "2026/requests"
    page.click("#download")
    page.wait_for_function("document.getElementById('status').textContent.startsWith('Preparing')")
    page.wait_for_timeout(200)
    assert server.waiting
    server.hold = False
    dates(page, "2025-02-01", "2025-02-28")
    says(page, 32)
    with page.expect_download() as d:
        server.let_go()
    d.value.save_as(tmp_path / "f.csv")
    rows = list(csv.DictReader((tmp_path / "f.csv").open()))
    assert "2026-05-01-to-2026-05-31" in d.value.suggested_filename
    assert len(rows) == 126 and all(r["created_date"].startswith("2026-05") and r["community_board"] for r in rows)
    assert page.locator("#status").inner_text().startswith("32 requests match")  # the page is about February now


def test_the_old_list_cannot_be_paged_or_saved_under_new_dates(page, base_url, server):
    page.goto(base_url + SPRING)
    list_in(page)
    page.locator("#next").click()
    assert page.locator("#page-label").inner_text().startswith("Showing 51–100 of 525")
    server.hold = "2024/requests"
    dates(page, "2024-02-01", "2024-02-28")
    page.wait_for_timeout(300)
    assert server.waiting
    page.evaluate("() => { for (const x of ['next', 'download']) document.getElementById(x).click(); }")
    page.set_viewport_size({"width": 1100, "height": 850})  # the charts are drawn again for a new width
    page.wait_for_timeout(500)
    assert page.locator("#next").is_disabled() and page.locator("#download").is_disabled()
    page.click("#apply")  # nothing new: it must not say how many the old dates had
    assert "525" not in page.locator("#status").inner_text()
    server.let_go()
    says(page, 28)
    assert page.locator("#page-label").inner_text() == "Showing 1–28 of 28"


@pytest.mark.parametrize("tab", ["requests", "map"])
def test_a_tab_picked_while_the_page_opens_stays(page, base_url, server, tab):
    server.hold = "requests/"
    page.goto(base_url + AREA + "&tab=response")
    page.wait_for_function("document.querySelector('#total')?.textContent.includes('Loading')")
    page.wait_for_timeout(300)
    assert server.waiting
    page.locator(f"#tabs [data-t={tab}]").click()
    server.let_go()
    page.wait_for_selector("body[data-ready]", state="attached")
    assert page.locator("#tabs [aria-current]").get_attribute("data-t") == tab
    assert "tab=response" not in page.url


def test_a_closing_date_after_the_build_counts_nowhere(page, base_url, server):
    """The same request on the map's Response tab, in its list, and on the address page. It was closed at 12:38 in New York; the files say they were made
    an hour before that, which is after it on a clock in London."""
    server.years(lambda d: d.update(generated_at="2026-12-22T16:38:00Z"))
    one = "&type=Lost+Property&start=2026-12-19&end=2026-12-19"
    page.goto(base_url + ADDRESS_PATH + one)
    list_in(page)
    assert re.sub(r"\s+", " ", page.locator("#kpis").inner_text()).startswith("1 Requests 0 Not yet closed – Median")
    page.goto(base_url + AREA + "&tab=response" + one)
    page.wait_for_selector("body[data-ready]", state="attached")
    said = page.locator("#page").inner_text()
    assert "All 1 requests" in said and " days" not in re.search(r"All 1 requests.*", said)[0].split("average")[1], said
    page.goto(base_url + AREA + "&tab=requests" + one)
    page.locator("#page", has_text="cannot be right").wait_for()
