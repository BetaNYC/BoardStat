"""The first minutes of 2.0 over 1.1 (#228): a page of 1.1 that a browser kept, or an upload that stopped after the scripts. 2.0's scripts have a
folder of their own (js2/), and nothing is deleted on the server, so 1.1's pages still get every script they were made with."""
import io
import subprocess
import tarfile
import threading
from http.server import ThreadingHTTPServer

import pytest
import serve
from conftest import ADDRESS_PATH, DISTRICT_PATH, FIXTURE, MAP_PATH, V2, wait_for_data

import release

LINKS = {ADDRESS_PATH + "&start=2026-01-01": "LA GUARDIA AIRPORT", DISTRICT_PATH: "", MAP_PATH: "", "explore.html?geo=cd&id=480": "", "index.html": "", "choose.html#addr": "",
         "about.html": "", "help.html": "", "glossary.html": "", "whats-changed.html": ""}


@pytest.fixture(scope="module")
def half_sent(tmp_path_factory):
    """1.1 as it is on the server, after the first half of a release: everything but 2.0's pages."""
    at = tmp_path_factory.mktemp("half")
    old = subprocess.run(["git", "-C", V2.parent, "archive", "release-1.1", "v2/site"], capture_output=True, check=True).stdout
    with tarfile.open(fileobj=io.BytesIO(old)) as t:
        t.extractall(at, filter="data")
    site = at / "v2" / "site"
    before = {p: p.read_bytes() for p in site.rglob("*") if p.is_file()}
    release.Site(str(site), None).rsync(*release.STEPS[0], f"{V2 / 'site'}/", f"{site}/")
    handler = serve.make_handler(str(site), FIXTURE)
    handler.func.log_message = lambda *a: None
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}/", site, before
    httpd.shutdown()


def test_no_script_of_version_1_1_is_written_over(half_sent):
    """So any mix of kept scripts and new ones from the server is a whole 1.1."""
    _, site, before = half_sent
    assert (site / "js2" / "explore.js").is_file()
    assert [p.name for p, was in before.items() if p.suffix != ".css" and p.read_bytes() != was] == []


@pytest.mark.parametrize("path", LINKS)
def test_every_page_of_version_1_1_still_works(page, half_sent, path):
    for again in (False, True):
        page.reload() if again and "addr=" in path else page.goto(half_sent[0] + path)
        if "geo=" in path and "explore" not in path:
            wait_for_data(page)
        elif "explore" in path:
            page.wait_for_selector("body[data-ready]", state="attached")
        else:
            page.wait_for_load_state("networkidle")
        assert page.errors == [], page.errors
        assert LINKS[path] in page.locator("body").inner_text()
        assert "addr=" in page.url or "addr=" not in path  # the address is still in the link
