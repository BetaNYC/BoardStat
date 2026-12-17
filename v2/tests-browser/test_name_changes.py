"""Name-change markers on Requests per month, in a real browser (#108 plan step 1).

The fixture (Queens Joint Interest Area 480) has DEP Water System requests, a Problem
whose name was last used in July 2026. See conftest.py.
"""
from conftest import DISTRICT_PATH, wait_for_data

# The chart itself: Plot also draws small svgs in the legend.
CHART = '#monthly svg[aria-label^="Requests per month"]'

WATER_2026 = DISTRICT_PATH + "&type=Water%20System&start=2026-01-01"


def test_water_system_chart_marks_july_2026(page, base_url):
    page.goto(base_url + WATER_2026)
    wait_for_data(page)
    note = page.locator("#monthly .name-changes")
    note.wait_for(timeout=30_000)
    assert "Water System (DEP) was last used in July 2026." in note.text_content()
    link = note.get_by_role("link", name="See what changed")
    assert link.get_attribute("href") == "help.html#name-changes"
    svg = page.locator(CHART)
    assert "Name change" in svg.text_content()
    assert "July 2026" in (svg.get_attribute("aria-description") or "")
    assert page.errors == []


def test_more_than_13_months_marks_the_month_on_the_year_chart(page, base_url):
    page.goto(base_url + DISTRICT_PATH + "&type=Water%20System&start=2025-01-01")
    wait_for_data(page)
    page.locator("#monthly .name-changes").wait_for(timeout=30_000)
    assert "Jul 2026: name change" in page.locator(CHART).text_content()


def test_no_marker_without_a_problem_filter(district):
    district.locator(CHART).wait_for()
    assert district.locator("#monthly .name-changes").count() == 0
    assert "Name change" not in district.locator(CHART).text_content()


def test_help_link_lands_on_the_section(page, base_url):
    page.goto(base_url + "help.html#name-changes")
    heading = page.get_by_role("heading", name="When a problem’s name changes")
    assert heading.is_visible()
