"""BetaNYC's fonts (#228): every page sends Poppins and Roboto itself and draws its words in them, the reading pages have the style guide's sizes,
and the tabs still fit on a small phone. What is drawn is asked of the browser, not read from the CSS: that named both fonts for months while no page had them."""
import re

import pytest
from conftest import ADDRESS_PATH, DISTRICT_PATH, MAP_PATH, wait_for_data
from playwright.sync_api import Error

READING = ["about.html", "glossary.html", "help.html", "whats-changed.html"]
MAP = "explore.html?geo=cd&id=480"
TOOLS = [ADDRESS_PATH + "&start=2026-01-01", DISTRICT_PATH, MAP_PATH, "choose.html", "index.html", MAP, *(f"{MAP}&tab={t}" for t in ("changes", "response", "requests", "report"))]
OURS = {"Poppins-Regular", "Poppins-Bold", "Roboto-Bold"}
SIGNS = re.compile(r"[\u2190-\u25ff\ufe0e\ufe0f]")  # arrows are not in the fonts: the computer's own are used


def opened(page, base_url, path):
    page.goto(base_url + path)
    if path in (*TOOLS[:3],):
        wait_for_data(page)
    elif path.startswith(("explore", "index")):
        page.wait_for_selector("body[data-ready]", state="attached")
    page.evaluate("document.fonts.ready.then(() => 0)")
    page.wait_for_timeout(300)


def not_ours(page, tries=8):
    """The words the browser drew in a font that this site did not send. Code is meant to be in the computer's."""
    cdp = page.context.new_cdp_session(page)
    cdp.send("DOM.enable")
    cdp.send("CSS.enable")
    nodes = {n["nodeId"]: n for n in cdp.send("DOM.getFlattenedDocument", {"depth": -1})["nodes"]}
    bad, sent = [], set()
    for n in nodes.values():
        up = nodes.get(n.get("parentId"))
        words = SIGNS.sub("", n["nodeValue"]).strip() if n["nodeType"] == 3 else ""
        if not words or not up or up["nodeName"] in ("SCRIPT", "STYLE", "CODE"):
            continue
        try:
            fonts = cdp.send("CSS.getPlatformFontsForNode", {"nodeId": n["nodeId"]})["fonts"]
        except Error:  # the page was still drawing, and these words are gone: look again
            assert tries, "the page never stops drawing"
            page.wait_for_timeout(500)
            return not_ours(page, tries - 1)
        for f in fonts:
            if f["isCustomFont"]:
                sent.add(f["postScriptName"])
            elif f["glyphCount"] > len(SIGNS.findall(n["nodeValue"])):
                bad.append(f"{f['familyName']}: {words[:60]}")
    return bad, sent


@pytest.mark.parametrize("path", READING + TOOLS)
def test_the_words_are_drawn_in_the_fonts_the_site_sends(page, base_url, path):
    opened(page, base_url, path)
    bad, sent = not_ours(page)
    assert bad == []
    assert sent == OURS


def test_the_printed_report_has_them_too(page, base_url):
    opened(page, base_url, f"{MAP}&tab=report")
    page.emulate_media(media="print")
    page.evaluate("document.fonts.ready.then(() => 0)")
    assert not_ours(page) == ([], OURS)
    assert b"Poppins" in page.pdf()


@pytest.mark.parametrize("path", READING)
def test_the_reading_pages_follow_the_style_guide(page, base_url, path):
    opened(page, base_url, path)

    def look(css):
        return page.evaluate(
            "(css) => [...new Set([...document.querySelectorAll(css)].filter((e) => e.checkVisibility()).map((e) => { const c = getComputedStyle(e);"
            " return [c.fontFamily.split(',')[0].replaceAll('\"', ''), c.fontWeight, c.fontSize, c.lineHeight, c.color].join(' ') }))]", css)

    blue = "rgb(35, 89, 168)"
    assert look("main h1") == [f"Poppins 700 51px 71px {blue}"]
    assert set(look("main h2")) <= {f"Roboto 700 32px 46px {blue}"}
    assert set(look("main h3")) <= {f"Roboto 700 22px 30px {blue}"}
    assert look("main p:not([class])") == ["Poppins 400 17px 30px rgb(65, 65, 65)"]
    assert page.evaluate("[...document.querySelectorAll('main p a:not(.button), main li a:not(.button)')].filter((e) => { const c = getComputedStyle(e); return c.fontWeight !== '400' || !c.textDecorationLine.includes('underline') || c.color !== 'rgb(35, 89, 168)' }).length") == 0
    levels = page.evaluate("[...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((e) => +e.tagName[1])")
    assert levels[0] == 1 and all(b <= a + 1 for a, b in zip(levels, levels[1:]))  # no level skipped
    page.set_viewport_size({"width": 377, "height": 580})
    size = page.evaluate("['h1', 'h2'].map((h) => parseFloat(getComputedStyle(document.querySelector('main ' + h)).fontSize))")
    assert 17 < size[1] < size[0] < 40


@pytest.mark.parametrize("path", ["about.html", MAP])
def test_the_six_tabs_fit_on_a_phone(page, base_url, path):
    opened(page, base_url, path)
    for width in (360, 377, 390):
        page.set_viewport_size({"width": width, "height": 640})
        over = page.evaluate("""() => { const nav = document.querySelector('#tabs'); return [...nav.children].map((open) => { // the open tab is bold, so wider
            for (const t of nav.children) t.toggleAttribute('aria-current', t === open);
            return nav.scrollWidth - nav.clientWidth }) }""")
        assert max(over) <= 0, width


def test_no_style_asks_for_a_weight_that_is_not_there(page, base_url):
    """A browser draws 700 for 600 and 400 for 500, and says nothing."""
    for path in (*READING, MAP, "choose.html"):
        opened(page, base_url, path)
        odd = page.evaluate("[...new Set([...document.querySelectorAll('body, body *')].map((e) => getComputedStyle(e)).map((c) => c.fontWeight))]")
        assert set(odd) <= {"400", "700"}, path
