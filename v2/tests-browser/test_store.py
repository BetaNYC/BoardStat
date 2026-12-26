"""The parts of the 311 files a page reads stay in the browser (data311.js), so a second visit asks for almost nothing (2.0, #228)."""
import json

from conftest import ADDRESS_PATH, SHARED, wait_for_data

KEPT = "async () => (await (await caches.open('boardstat-311')).keys()).map((r) => r.url)"
AREA = "explore.html?geo=cd&id=480"


def ready(page):
    page.wait_for_selector("body[data-ready]", state="attached", timeout=30_000)
    page.wait_for_function("() => boardstatMap.ready")


def parts(network):
    return [u for u in network.asked if ".parquet" in u and "data.beta.nyc" in u]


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
