"""release.py (2.0, #228): save, look, send, check and undo, all of it on folders on this computer. No test reaches the live server."""
import json
import re
import shutil
import sys
import tarfile
import threading
import urllib.parse
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

V2 = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(V2))
import release  # noqa: E402
import serve  # noqa: E402


FONTS = {f"fonts/{name}" for name in ("poppins-400.woff2", "poppins-700.woff2", "roboto-700.woff2", "poppins-OFL.txt", "roboto-OFL.txt")}


def tree(folder: Path, data: bool = False) -> dict[str, bytes]:
    out = {p.relative_to(folder).as_posix(): p.read_bytes() for p in sorted(folder.rglob("*")) if p.is_file()}
    return {k: v for k, v in out.items() if k.startswith("data/") == data}


@pytest.fixture()
def live(tmp_path, monkeypatch):
    """A folder that stands in for the live site: an older BoardStat with the nightly's data beside it, served on this computer."""
    site = tmp_path / "live"
    (tmp_path / "old").mkdir()
    release.stage("HEAD", tmp_path / "old")
    shutil.move(tmp_path / "old" / "v2" / "site", site)
    (site / release.VERSION).unlink()  # version 1.x had none
    for name in ("index.html", "explore.html", "js2/explore.js", "css/style.css"):
        (site / name).write_text(f"version 1.1 of {name}")
    shutil.rmtree(site / "fonts")  # no version before 2.0 had them
    (site / "js2" / "only-in-1.1.js").write_text("still asked for by a page someone has open")
    (site / "data" / "basemap").mkdir(parents=True)
    (site / "data" / "manifest.json").write_text(json.dumps({"generated_at": "2026-12-25T10:38:09Z"}))
    (site / "data" / "basemap" / "basemap.json").write_text("{}")
    (site / "data" / "basemap" / "nyc.pmtiles").write_bytes(b"PMTiles\x03" + bytes(100))
    handler = serve.make_handler(str(site))
    handler.func.log_message = lambda *a: None
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    monkeypatch.setattr(release, "problems", lambda: [])  # tested on their own, below
    monkeypatch.setattr(release, "server", lambda: pytest.fail("a test asked for the live server"))
    args = ["--to", str(site), "--url", f"http://127.0.0.1:{httpd.server_address[1]}/", "--backups", str(tmp_path / "saved"), "--yes"]
    yield type("Live", (), {"site": site, "saved": tmp_path / "saved", "run": staticmethod(lambda *a: release.main([*a, *args])), "tmp": tmp_path})
    httpd.shutdown()


@pytest.fixture()
def new(tmp_path):
    (tmp_path / "new").mkdir()
    release.stage("HEAD", tmp_path / "new")
    return tree(tmp_path / "new" / "v2" / "site")


def test_look_sends_nothing(live, capsys):
    before = tree(live.site) | tree(live.site, data=True)
    assert live.run("look") == 0
    said = capsys.readouterr().out
    assert before == tree(live.site) | tree(live.site, data=True) and not live.saved.exists()
    assert "Nothing was sent." in said
    listed = [x.strip() for x in said.splitlines() if x.startswith("  ")]
    assert set(listed) == {"index.html", "explore.html", "js2/explore.js", "css/style.css", "version.txt"} | FONTS
    assert [x.endswith(".html") for x in listed] == sorted(x.endswith(".html") for x in listed)  # pages last


def test_send_saves_sends_and_checks(live, new, capsys):
    old, data = tree(live.site), tree(live.site, data=True)
    assert live.run("send") == 0
    said = capsys.readouterr().out
    assert tree(live.site) == new | {"js2/only-in-1.1.js": old["js2/only-in-1.1.js"]}  # nothing is deleted
    assert tree(live.site, data=True) == data
    (saved,) = release.saved(live.saved)
    assert tree(saved) == old
    assert "Checked: all" in said and f"undo {saved.name}" in said
    assert new["version.txt"].startswith(b"BoardStat ")
    assert not (live.saved / ".release.lock").exists()
    assert live.run("check") == 0
    assert live.run("send") == 0 and "already has these pages" in capsys.readouterr().out and len(release.saved(live.saved)) == 1


def test_undo_is_one_step_and_can_be_undone(live, new, capsys):
    old, data = tree(live.site), tree(live.site, data=True)
    live.run("send")
    # The nightly job publishes new data in between: an undo keeps it.
    (live.site / "data" / "manifest.json").write_text(json.dumps({"generated_at": "2026-12-26T10:38:09Z"}))
    assert live.run("undo") == 0
    now = tree(live.site)
    assert {k: now[k] for k in old} == old
    assert now["version.txt"].startswith(b"BoardStat from before version 2.0\nput back from 20")  # not the version that was undone
    assert "version.txt" not in tree(release.saved(live.saved)[0])  # what is saved stays as it was
    assert b"2026-12-26" in tree(live.site, data=True)["data/manifest.json"] and data
    assert live.run("undo") == 0  # and forward again
    assert {k: tree(live.site)[k] for k in new} == new
    live.run("saved")
    assert "from before version 2.0" in capsys.readouterr().out


def test_rsync_never_touches_the_backups(live, new, monkeypatch):
    """The backups can be on a drive where macOS does not let rsync read or write. Python copies there, and looks at the copy."""
    old, real = tree(live.site), release.run

    def run(*cmd, **kw):
        if cmd[0] == "rsync" and any(str(live.saved) in str(c) for c in cmd):
            raise release.Stop("Operation not permitted")
        return real(*cmd, **kw)

    monkeypatch.setattr(release, "run", run)
    with monkeypatch.context() as m:  # a copy that went wrong: nothing is sent, and it is not a saved version
        m.setattr(release.shutil, "copytree", lambda a, b, **kw: (b.mkdir(), (b / "index.html").write_text("half")))
        assert live.run("send") == 1 and tree(live.site) == old and not release.saved(live.saved)
    assert live.run("send") == 0
    assert tree(release.saved(live.saved)[-1]) == old and {k: tree(live.site)[k] for k in new} == new
    assert live.run("undo") == 0
    assert {k: tree(live.site)[k] for k in old} == old


def test_undo_to_a_saved_site_file_or_a_commit(live, new):
    """Versions 1.0 and 1.1 are saved as site.tar.gz, with paths that start with ./"""
    old = tree(live.site)
    with tarfile.open(live.tmp / "site.tar.gz", "w:gz") as t:
        t.add(live.site, arcname=".", filter=lambda m: None if m.name.startswith("./data") else m)
    live.run("send")
    assert live.run("undo", str(live.tmp / "site.tar.gz")) == 0
    assert {k: tree(live.site)[k] for k in old} == old
    assert tree(live.site)["version.txt"] == b"BoardStat from before version 2.0\nput back from site.tar.gz\n"
    assert live.run("undo", "HEAD") == 0
    assert {k: tree(live.site)[k] for k in new} == new


def test_undo_after_only_the_version_file_went_up(live, new, monkeypatch):
    """A send that is cut off can leave the new version.txt beside the old pages. An undo puts that right too."""
    old = tree(live.site)
    with monkeypatch.context() as m:
        m.setattr(release, "put", lambda site, pages: (live.site / "version.txt").write_bytes(new["version.txt"]))
        assert live.run("send") == 1
    assert live.run("undo") == 0
    now = tree(live.site)
    assert now.pop("version.txt").startswith(b"BoardStat from before version 2.0") and now == old


def test_scripts_go_before_pages_and_never_data(live, monkeypatch):
    calls, real = [], release.Site.rsync
    monkeypatch.setattr(release.Site, "rsync", lambda self, *a: (calls.append(a), real(self, *a))[1])
    live.run("send")
    sent = [a for a in calls if a[-1] == str(live.site) + "/" and "-n" not in a]
    assert len(sent) == 2
    assert "--exclude=*.html" in sent[0] and "--exclude=/data/" in sent[0] and "--include=/*.html" in sent[1] and "--exclude=*" in sent[1]
    assert not any("--delete" in x for a in calls for x in a)


def test_a_bad_send_is_noticed(live, monkeypatch, capsys):
    real = release.put

    def cut_off(site, pages):
        real(site, pages)
        (live.site / "js2" / "explore.js").write_text("half")
        (live.site / "data" / "manifest.json").unlink()

    monkeypatch.setattr(release, "put", cut_off)
    assert live.run("send") == 1
    said = capsys.readouterr().out
    assert "js2/explore.js: the site has something else" in said and "nightly data may be gone" in said and "To undo: python3 v2/release.py undo" in said


def test_it_stops_before_touching_the_site(live, monkeypatch, capsys):
    before = tree(live.site)
    monkeypatch.setattr(release, "problems", lambda: ["This checkout has changes that are not committed."])
    assert live.run("send") == 1 and tree(live.site) == before and not release.saved(live.saved)
    assert "NOT READY: This checkout has changes" in capsys.readouterr().out
    monkeypatch.setattr(release, "problems", lambda: [])
    (live.saved / ".release.lock").touch()
    assert live.run("send") == 1 and "Another release is running" in capsys.readouterr().out and tree(live.site) == before
    (live.saved / ".release.lock").unlink()
    assert live.run("undo", "no-such-version") == 1 and "There is no saved version" in capsys.readouterr().out and tree(live.site) == before
    shutil.rmtree(live.site / "js2")  # what is there now is not a whole site: it cannot be saved, so nothing is sent
    broken = tree(live.site)
    assert live.run("send") == 1 and "does not look like a whole BoardStat" in capsys.readouterr().out and tree(live.site) == broken


def test_it_asks_first(live, monkeypatch, capsys):
    before = tree(live.site)
    monkeypatch.setattr("builtins.input", lambda q: "no")
    args = ["send", "--to", str(live.site), "--backups", str(live.saved)]
    assert release.main(args) == 1 and "Nothing was sent." in capsys.readouterr().out and tree(live.site) == before
    monkeypatch.setattr("builtins.input", lambda q: "send")
    assert release.main(args) == 0 and tree(live.site) != before


def test_the_live_address_and_the_nightly_job_are_the_ones_it_uses():
    import boardstat_nightly as nightly
    dest, reach = release.server()
    assert dest == f"{nightly.SSH_HOST}:{nightly.REMOTE_DIR}/" and str(nightly.SSH_KEY) in reach[1]
    assert release.Site(None, None).url == release.SITE == "https://www.beta.nyc/boardstat/"
    # Every folder the nightly job moves around next to the pages is left out.
    moved = set(re.findall(r"\b(data(?:-\w+)?)\b(?=[/ ;\"])", (V2 / "pipeline" / "boardstat_nightly.py").read_text().split("def publish(")[1].split("def verify_live")[0]))
    assert moved >= {"data", "data-next", "data-old"} and {f"/{m}/" for m in moved} <= set(release.DATA)


def test_what_makes_a_checkout_not_ready(monkeypatch, tmp_path):
    answers = {"status": " M v2/site/explore.html", "fetch": "", "rev-parse": "x"}
    monkeypatch.setattr(release, "git", lambda *a: answers[a[0]] if a[0] != "rev-parse" else a[1])
    monkeypatch.setattr(release, "NIGHTLY_JOB", tmp_path / "job.plist")
    (tmp_path / "job.plist").write_bytes(release.plistlib.dumps({"ProgramArguments": ["/bin/bash", f"{release.REPO}/v2/pipeline/launchd/nightly.sh"]}))
    said = "\n".join(release.problems())
    assert "not committed" in said and "not merged master" in said and "The nightly job runs from this checkout" in said
    assert "version stamps" not in said  # the pages in this commit are stamped


def test_the_words_are_in_the_readme():
    text = (V2 / "README.md").read_text()
    for do in ("look", "send", "undo", "saved", "check"):
        assert f"python3 v2/release.py {do}" in text, do
    assert urllib.parse.urlsplit(release.SITE).netloc == "www.beta.nyc"
