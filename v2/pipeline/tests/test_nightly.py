"""Offline tests for the nightly refresh: patching cached months and the diff."""

import csv
import datetime as dt
import gzip
import itertools
import json
import subprocess

import duckdb
import pytest

import boardstat_build as bb
import boardstat_nightly as nightly


def row(key, created, status, closed=""):
    r = {f: "" for f in bb.FIELDS_311}
    r.update(unique_key=key, created_date=created, status=status, closed_date=closed, complaint_type="Noise")
    return r


def write_month(cache, start, end, rows, fetched=1_000_000.0):
    path = cache / f"{bb.DATASET_311}_{start}_{end}.csv.gz"
    with gzip.open(path, "wt", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=bb.FIELDS_311)
        w.writeheader()
        w.writerows(rows)
    path.with_suffix(".json").write_text(json.dumps({"rows": len(rows), "fetched_at_epoch": fetched}))
    return path


def write_changes(path, rows):
    with gzip.open(path, "wt", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=bb.FIELDS_311 + ["updated_at"])
        w.writeheader()
        for r, ts in rows:
            w.writerow({**r, "updated_at": ts})


def read_month(path):
    with gzip.open(path, "rt", newline="") as fh:
        return {r["unique_key"]: r for r in csv.DictReader(fh)}


def test_rolling_window():
    assert nightly.rolling_window(dt.date(2026, 11, 6)) == (dt.date(2023, 11, 1), dt.date(2026, 11, 6))


def test_initial_watermark_is_an_hour_before_oldest_fetch(tmp_path):
    write_month(tmp_path, "2026-01-01", "2026-02-01", [], fetched=7200.0)
    write_month(tmp_path, "2026-02-01", "2026-03-01", [], fetched=9000.0)
    assert nightly.initial_watermark(tmp_path) == "1970-01-01T01:00:00"


def test_patch_replaces_changed_rows_and_records_diff(tmp_path):
    cache = tmp_path / "311"
    cache.mkdir()
    jan = write_month(cache, "2026-01-01", "2026-02-01", [
        row("1", "2026-01-05T10:00:00.000", "Open"),
        row("2", "2026-01-06T10:00:00.000", "Closed", "2026-01-07T10:00:00.000"),
    ])
    changes = tmp_path / "chg.csv.gz"
    write_changes(changes, [
        (row("1", "2026-01-05T10:00:00.000", "Open"), "2026-11-05T01:00:00.000Z"),
        (row("1", "2026-01-05T10:00:00.000", "Closed", "2026-11-04T09:00:00.000"), "2026-11-05T02:00:00.000Z"),  # newest wins
        (row("3", "2026-01-20T10:00:00.000", "Open"), "2026-11-05T02:00:00.000Z"),  # new row in an old month
        (row("4", "2026-03-02T10:00:00.000", "Open"), "2026-11-05T02:00:00.000Z"),  # month not cached
        (row("2", "2026-01-06T10:00:00.000", "Closed", "2026-01-07T10:00:00.000"), "2026-11-05T02:00:00.000Z"),  # re-stamped, same
    ])
    con = duckdb.connect()
    nightly.patch_cache(con, changes, cache, dt.date(2026, 1, 1), dt.date(2026, 3, 31))

    rows = read_month(jan)
    assert set(rows) == {"1", "2", "3"}
    assert rows["1"]["status"] == "Closed" and rows["1"]["closed_date"] == "2026-11-04T09:00:00.000"
    assert rows["2"]["status"] == "Closed"  # untouched row kept
    assert json.loads(jan.with_suffix(".json").read_text())["rows"] == 3

    diff = {k: (kind, old, new) for k, kind, old, new in con.execute("SELECT unique_key, kind, old_status, new_status FROM diff").fetchall()}
    assert diff == {"1": ("updated", "Open", "Closed"), "3": ("new", None, "Open"), "4": ("new", None, "Open")}


def test_write_changes_counts_city_and_districts(tmp_path):
    out = tmp_path / "out"
    (out / "detail" / "cd").mkdir(parents=True)
    con = duckdb.connect()
    con.execute(f"""COPY (SELECT * FROM (VALUES (1, 301, 33), (2, 301, 33), (3, 105, 4)) t(unique_key, cd, cc))
                   TO '{out / 'detail' / 'cd' / 'x.parquet'}' (FORMAT parquet)""")
    d1 = tmp_path / "20261105T060000Z.parquet"
    d2 = tmp_path / "20261106T060000Z.parquet"
    con.execute(f"""COPY (SELECT * FROM (VALUES ('1', 'x', 'updated', 'Open', 'In Progress', '20261105T060000Z'),
                                                ('3', 'x', 'new', NULL, 'Closed', '20261105T060000Z'))
                   t(unique_key, created_date, kind, old_status, new_status, run)) TO '{d1}' (FORMAT parquet)""")
    con.execute(f"""COPY (SELECT * FROM (VALUES ('1', 'x', 'updated', 'In Progress', 'Closed', '20261106T060000Z'),
                                                ('2', 'x', 'updated', 'Closed', 'Closed', '20261106T060000Z'))
                   t(unique_key, created_date, kind, old_status, new_status, run)) TO '{d2}' (FORMAT parquet)""")
    s = nightly.write_changes(con, [d1, d2], out, "2026-11-04T06:00:00+00:00", "2026-11-06T06:00:00+00:00")
    # Key 1: Open -> Closed across two nights counts once as closed; key 2 was already Closed.
    assert s["city"] == {"new": 1, "updated": 2, "closed": 2}
    assert s["cd"]["301"] == {"new": 0, "updated": 2, "closed": 1}
    assert s["cd"]["105"] == {"new": 1, "updated": 0, "closed": 1}
    assert s["cc"]["33"]["updated"] == 2
    assert json.loads((out / "changes.json").read_text())["since"] == "2026-11-04T06:00:00+00:00"


def test_refetching_the_same_batch_is_quiet_and_alarms_on_the_second_night():
    # 2026-11-05/06: the city stalled at 02:46:28.115Z; every night re-fetched
    # the same 3,200 rows with an empty diff and the watermark never moved.
    state = {"watermark": "2026-11-05T02:46:28", "quiet_runs": 0}
    assert nightly.record_night(state, state["watermark"], "2026-11-05T02:46:28.115Z", diff_rows=0) is None
    assert state == {"watermark": "2026-11-05T02:46:28", "quiet_runs": 1}
    warning = nightly.record_night(state, state["watermark"], "2026-11-05T02:46:28.115Z", diff_rows=0)
    assert state["quiet_runs"] == 2
    assert warning and "2 runs in a row" in warning and "2026-11-05T02:46:28" in warning


def test_no_rows_at_all_is_quiet():
    state = {"watermark": "2026-11-05T02:46:28", "quiet_runs": 1}
    assert nightly.record_night(state, state["watermark"], None, diff_rows=0)
    assert state == {"watermark": "2026-11-05T02:46:28", "quiet_runs": 2}


def test_normal_night_resets_the_counter():
    state = {"watermark": "2026-11-05T02:46:28", "quiet_runs": 3}
    assert nightly.record_night(state, state["watermark"], "2026-11-06T03:21:07.004Z", diff_rows=41_000) is None
    assert state == {"watermark": "2026-11-06T03:21:07", "quiet_runs": 0}


def test_restamp_catch_up_night_is_not_a_stall():
    # Many rows re-stamped, nothing actually changed, but the stamp moved: the city is publishing.
    state = {"watermark": "2026-11-05T02:46:28", "quiet_runs": 1}
    assert nightly.record_night(state, state["watermark"], "2026-11-06T03:21:07.004Z", diff_rows=0) is None
    assert state["quiet_runs"] == 0


def test_watermark_never_moves_backwards():
    assert nightly.next_watermark("2026-11-05T02:46:28", "2026-11-04T00:00:00.000Z") == "2026-11-05T02:46:28"


def test_nightly_fails_before_any_network_call_without_the_license_notice(tmp_path, monkeypatch):
    """#134: the nightly run stops before fetching anything if the data license notice is gone."""
    import pytest

    monkeypatch.setattr(bb, "DATA_LICENSE_FILE", tmp_path / "missing.md")

    def no_network(*a, **k):
        raise AssertionError("network call before the license check")

    monkeypatch.setattr(bb, "Soda", no_network)
    args = nightly.parse_args(["--cache", str(tmp_path / "cache"), "--out", str(tmp_path / "out")])
    with pytest.raises(bb.PipelineError, match="data license notice missing"):
        nightly.run(args)
    assert not (tmp_path / "cache").exists()


# --- Rosie tags Noel on every failure (BetaNYC/betanyc-ai-workspace #1618) ---
class _Rosie:
    """Stands in for subprocess.run; records each poster argv. Nothing posts."""

    def __init__(self, *stderrs):
        self.calls = []
        self.stderrs = list(stderrs)  # one per call; None means success

    def __call__(self, cmd, **kw):
        self.calls.append(cmd)
        err = self.stderrs.pop(0) if self.stderrs else None
        if err is not None:
            raise subprocess.CalledProcessError(2, cmd, output="", stderr=err)
        return subprocess.CompletedProcess(cmd, 0, "", "")


@pytest.fixture
def rosie(monkeypatch, tmp_path):
    poster = tmp_path / "discord_rosie_post.py"
    poster.write_text("# stand-in\n")
    monkeypatch.setattr(nightly, "ROSIE", poster)
    monkeypatch.setenv("DISCORD_TOKEN", "test-not-real")

    def install(*stderrs):
        fake = _Rosie(*stderrs)
        monkeypatch.setattr(nightly.subprocess, "run", fake)
        return fake
    return install


def _tags(cmd):
    return [cmd[i + 1] for i, a in enumerate(cmd) if a == "--tag"]


def test_a_failed_run_tags_noel(rosie, monkeypatch, tmp_path):
    fake = rosie()

    def boom(args):
        raise RuntimeError("portal down")
    monkeypatch.setattr(nightly, "run", boom)
    # --cache: main() records today's try in state.json; never touch the real cache.
    assert nightly.main(["--notify", "ops-website", "--cache", str(tmp_path / "cache")]) == 2
    assert len(fake.calls) == 1
    cmd = fake.calls[0]
    assert _tags(cmd) == ["noel"]
    assert cmd[cmd.index("--kind") + 1] == "failure"
    assert "BoardStat nightly FAILED: portal down" in cmd[cmd.index("--text") + 1]


def test_a_warning_is_not_tagged(rosie):
    fake = rosie()
    nightly.notify("ops-website", "BoardStat nightly: catch-up night")
    assert _tags(fake.calls[0]) == []


def test_an_old_poster_without_tag_still_gets_the_alert_untagged(rosie):
    """Before the workspace PR merges, the installed poster rejects --tag with
    argparse's error. The alert must still go out, once, without the tag."""
    fake = rosie("discord_rosie_post.py: error: unrecognized arguments: --tag noel\n", None)
    nightly.notify("ops-website", "BoardStat nightly FAILED: x", tags=("noel",))
    assert len(fake.calls) == 2
    assert _tags(fake.calls[0]) == ["noel"]
    assert _tags(fake.calls[1]) == []


def test_a_real_post_failure_is_not_retried(rosie):
    """A 401 or a read-back miss is not a tag problem; retrying could post twice."""
    fake = rosie("REFUSED: posted 1 but GET ... returned HTTP 403.\n")
    nightly.notify("ops-website", "BoardStat nightly FAILED: x", tags=("noel",))
    assert len(fake.calls) == 1


# --- One later retry: launchd runs 5:30 and 8:30; the 8:30 run is a no-op once published ---
def _state(tmp_path, **kv):
    d = tmp_path / "cache" / "nightly"
    d.mkdir(parents=True, exist_ok=True)
    (d / "state.json").write_text(json.dumps(kv))
    return d / "state.json"


def test_published_on_uses_the_new_york_date():
    """The 2026-11-09 7:31 PM hand run is stored as 00:31 UTC on 11-10. It published
    on the 9th in New York, so the 10th's 5:30 run must still run."""
    st = {"last_publish_at": "2026-11-10T00:31:17+00:00"}
    assert nightly.published_on(st, dt.date(2026, 11, 9))
    assert not nightly.published_on(st, dt.date(2026, 11, 10))
    assert not nightly.published_on({}, dt.date(2026, 11, 10))


def test_retry_does_nothing_once_today_has_published(tmp_path, monkeypatch, rosie):
    fake = rosie()
    _state(tmp_path, last_publish_at="2026-11-10T10:41:00+00:00")  # 5:41 AM NYC

    def must_not_run(args):
        raise AssertionError("ran after today's publish")
    monkeypatch.setattr(nightly, "run", must_not_run)
    rc = nightly.main(["--cache", str(tmp_path / "cache"), "--today", "2026-11-10",
                       "--skip-if-published-today", "--publish", "--notify", "ops-website"])
    assert rc == 0
    assert fake.calls == []  # no post, no ping


def test_without_the_flag_a_published_day_still_runs(tmp_path, monkeypatch):
    _state(tmp_path, last_publish_at="2026-11-10T10:41:00+00:00")
    ran = []
    monkeypatch.setattr(nightly, "run", lambda args: ran.append(1) or 0)
    assert nightly.main(["--cache", str(tmp_path / "cache"), "--today", "2026-11-10"]) == 0
    assert ran == [1]


def test_retry_runs_when_the_first_run_failed_and_says_so_if_it_fails_too(tmp_path, monkeypatch, rosie):
    fake = rosie()
    state_path = _state(tmp_path, last_publish_at="2026-11-08T00:31:17+00:00")

    def boom(args):
        raise RuntimeError("Giving up after 6 tries: HTTP 503")
    monkeypatch.setattr(nightly, "run", boom)
    argv = ["--cache", str(tmp_path / "cache"), "--today", "2026-11-10",
            "--skip-if-published-today", "--publish", "--notify", "ops-website"]
    assert nightly.main(argv) == 2  # 5:30
    assert nightly.main(argv) == 2  # 8:30 retry: not skipped, because nothing published today
    texts = [c[c.index("--text") + 1] for c in fake.calls]
    assert len(texts) == 2
    assert texts[0].startswith("BoardStat nightly FAILED: ")
    assert texts[1].startswith("BoardStat nightly FAILED again (try 2 today): ")
    assert all(_tags(c) == ["noel"] for c in fake.calls)
    st = json.loads(state_path.read_text())
    assert st["attempt_date"] == "2026-11-10" and st["attempt_n"] == 2
    assert st["last_publish_at"] == "2026-11-08T00:31:17+00:00"  # kept


def test_try_count_resets_on_a_new_day(tmp_path):
    p = _state(tmp_path, attempt_date="2026-11-09", attempt_n=3)
    assert nightly.begin_attempt(p, dt.date(2026, 11, 10)) == 1
    assert nightly.begin_attempt(p, dt.date(2026, 11, 10)) == 2


def test_launchd_plist_runs_at_530_and_830():
    import plistlib
    from pathlib import Path

    plist = Path(nightly.__file__).parent / "launchd" / "nyc.betanyc.boardstat-nightly.plist"
    data = plistlib.loads(plist.read_bytes())
    assert data["StartCalendarInterval"] == [{"Hour": 5, "Minute": 30}, {"Hour": 8, "Minute": 30}]
    sh = (plist.parent / "nightly.sh").read_text()
    assert "--skip-if-published-today" in sh


def test_a_failed_borough_check_stops_the_night_before_publish_and_tags_noel(rosie, monkeypatch, tmp_path):
    """#151 nightly guard: the build raises PipelineError when a borough file does not match
    its district files. run() must stop there: no upload, no swap, and main() alerts staff
    (#138: Rosie, kind failure, tagging Noel). Nothing here reaches the network."""
    fake = rosie()
    msg = "Borough file check: Brooklyn's borough file has 1 rows but its district files have 2. Not publishing."
    monkeypatch.setattr(nightly.bb, "Soda", lambda token=None: object())
    monkeypatch.setattr(nightly, "initial_watermark", lambda cache: "2026-11-12T00:00:00")
    monkeypatch.setattr(nightly, "fetch_changes", lambda soda, since, start, end, out: 0)

    def patch_cache(con, changes_csv, cache_311, start, end):
        con.execute("CREATE OR REPLACE TABLE chg (updated_at VARCHAR)")
        con.execute("CREATE OR REPLACE TABLE diff (unique_key VARCHAR, created_date VARCHAR, kind VARCHAR, old_status VARCHAR, new_status VARCHAR)")
    monkeypatch.setattr(nightly, "patch_cache", patch_cache)
    monkeypatch.setattr(nightly.Path, "unlink", lambda self, missing_ok=False: None)

    def build_fails(argv):
        raise bb.PipelineError(msg)
    monkeypatch.setattr(nightly.bb, "main", build_fails)
    published = []
    monkeypatch.setattr(nightly, "publish", lambda out: published.append(out))
    monkeypatch.setattr(nightly, "verify_live", lambda g: published.append(g))
    rc = nightly.main(["--publish", "--notify", "ops-website", "--check-counts", "no", "--today", "2026-11-13",
                       "--cache", str(tmp_path / "cache"), "--out", str(tmp_path / "out")])
    assert rc == 2
    assert published == []  # never uploaded, never swapped live
    assert len(fake.calls) == 1
    cmd = fake.calls[0]
    assert cmd[cmd.index("--channel") + 1] == "ops-website" and cmd[cmd.index("--kind") + 1] == "failure"
    assert _tags(cmd) == ["noel"]
    text = cmd[cmd.index("--text") + 1]
    assert msg in text and "The site still shows the last good data" in text


# --- #ops-alerts (betanyc-ai-workspace #2087) ---
def _ops(monkeypatch, tmp_path, rc):
    """The workspace's ops_alert.sh is installed and exits rc. Returns its argument lists and Rosie's."""
    (tmp_path / "ops_alert.sh").write_text("")
    ops, posts = [], []

    def run(cmd, **kw):
        if cmd[0] == "bash":
            ops.append(cmd[2:])
            return subprocess.CompletedProcess(cmd, rc, "", "")
        posts.append(cmd)
        return subprocess.CompletedProcess(cmd, 0, "", "")
    monkeypatch.setattr(nightly.subprocess, "run", run)
    return ops, posts


NIGHT = ["--publish", "--notify", "ops-website"]


@pytest.mark.parametrize("rc,rosie_posts", [(0, 0), (3, 1), (4, 1)])
def test_a_failure_goes_to_ops_alerts_or_else_to_the_channel(rosie, monkeypatch, tmp_path, rc, rosie_posts):
    rosie()
    ops, posts = _ops(monkeypatch, tmp_path, rc)

    def boom(args):
        raise RuntimeError("portal down")
    monkeypatch.setattr(nightly, "run", boom)
    assert nightly.main([*NIGHT, "--cache", str(tmp_path / "cache")]) == 2
    assert ops[0][:5] == ["data-refreshes", "boardstat-nightly", "fail", "major", "nightly-failed"]
    assert "portal down" in ops[0][5]
    assert len(posts) == rosie_posts


def test_a_good_night_reports_ok_and_a_hand_run_reports_nothing(rosie, monkeypatch, tmp_path):
    rosie()
    ops, posts = _ops(monkeypatch, tmp_path, 0)
    monkeypatch.setattr(nightly, "run", lambda args: 0)
    assert nightly.main(["--cache", str(tmp_path / "cache")]) == 0
    assert ops == []
    assert nightly.main([*NIGHT, "--cache", str(tmp_path / "cache")]) == 0
    assert ops == [["data-refreshes", "boardstat-nightly", "ok"]] and posts == []


# --------------------------------------------------------------------------- thin data (#228)


@pytest.fixture()
def nights(tmp_path, monkeypatch):
    """night(rows by month, rows by district) runs one whole night whose build has those; returns main()'s exit code. night.sent: what went out."""
    monkeypatch.setattr(nightly.bb, "Soda", lambda token=None: object())
    monkeypatch.setattr(nightly, "initial_watermark", lambda cache: "2026-11-12T00:00:00")
    monkeypatch.setattr(nightly, "fetch_changes", lambda soda, since, start, end, out: out.write_text("") or 0)
    monkeypatch.setattr(nightly, "write_changes", lambda *a: {"city": {"new": 0, "updated": 0, "closed": 0}})
    monkeypatch.setattr(nightly, "notify", lambda *a, **k: None)

    def patch_cache(con, *a):
        con.execute("CREATE OR REPLACE TABLE chg (updated_at VARCHAR)")
        con.execute("CREATE OR REPLACE TABLE diff (unique_key VARCHAR, created_date VARCHAR, kind VARCHAR, old_status VARCHAR, new_status VARCHAR)")
    monkeypatch.setattr(nightly, "patch_cache", patch_cache)
    out, builds = tmp_path / "out", itertools.count()

    def go_live(o):
        night.live = json.loads((o / "manifest.json").read_text())["generated_at"]

    def night(months, districts, *flags):
        def build(argv):
            (out / "agg").mkdir(parents=True, exist_ok=True)
            values = ", ".join(f"('city', 'nyc', '{m}', 'Noise', {n})" for m, n in months.items())
            duckdb.sql(f"COPY (SELECT * FROM (VALUES {values}) t(geo_kind, geo_id, year_month, complaint_type, n)) TO '{out / 'agg' / 'month_type.parquet'}' (FORMAT parquet)")
            (out / "manifest.json").write_text(json.dumps({"generated_at": f"build {next(builds)}", "districts": {"cd": [{"id": k, "rows": n} for k, n in districts.items()]}}))
            return 0
        monkeypatch.setattr(nightly.bb, "main", build)
        monkeypatch.setattr(nightly, "publish", night.publish or (lambda o: night.go_live(o) or night.sent.append((dict(months), dict(districts)))))
        monkeypatch.setattr(nightly, "verify_live", lambda g: None)
        monkeypatch.setattr(nightly, "live_build", lambda: night.live)
        return nightly.main(["--publish", "--check-counts", "no", "--today", "2026-11-13", "--cache", str(tmp_path / "cache"), "--out", str(out), *flags])
    night.sent, night.publish, night.live, night.go_live = [], None, None, go_live
    return night


FULL = ({f"2026-{m:02d}": 300_000 for m in range(1, 12)}, {"101": 1_500_000, "306": 1_790_000, "595": 400})


def test_thin_data_never_goes_out_not_even_on_the_second_try(nights):
    assert nights(*FULL) == 0
    thin = {k: n // 2 for k, n in FULL[1].items()}
    assert nights(FULL[0], thin) == 2  # 5:30
    assert nights(FULL[0], thin) == 2  # 8:30: compared with the last good build, not with the one that was refused
    assert nights(*FULL) == 0
    assert nights.sent == [FULL, FULL]


def test_only_what_went_live_is_what_the_next_night_is_compared_with(nights, monkeypatch):
    """A build that is made and never gets to the site, of whatever size, changes nothing."""
    def times(x):
        return {k: int(n * x) for k, n in FULL[0].items()}, {k: int(n * x) for k, n in FULL[1].items()}

    def cut(out):
        raise nightly.bb.PipelineError("the connection was cut")
    assert nights(*FULL) == 0
    for x in (0.995, 0.85, 1.5):  # a little less, then a little less than that; and far too much
        nights.publish = cut
        assert nights(*times(x)) == 2
        nights.publish = None
        assert nights(*times(x * 0.7 if x < 1 else 0.5)) == 2, x
        assert nights(*FULL) == 0, x


def test_a_stop_after_the_swap_still_counts_as_live(nights, monkeypatch):
    """The new build is on the site, and the computer stops before that is written down. The next night asks the site."""
    def stop(out):
        nights.go_live(out)
        raise nightly.bb.PipelineError("the power went out")
    small = {k: n // 2 for k, n in FULL[1].items()}
    assert nights(FULL[0], small) == 0
    nights.publish = stop
    assert nights(*FULL) == 2  # and yet it is live
    nights.publish = None
    assert nights(FULL[0], small) == 2  # thin, next to what is live
    nights.publish = stop
    assert nights(FULL[0], small, "--accept-smaller") == 2  # someone said yes to this one, and it is live
    nights.publish = None
    assert nights(FULL[0], small) == 0  # not refused again and again


def test_it_never_guesses_which_build_is_live(monkeypatch):
    """No answer from the site stops the night. The next try asks again."""
    import requests
    ask = nightly.live_build
    monkeypatch.setattr(nightly.time, "sleep", lambda s: None)
    monkeypatch.setattr(requests, "get", lambda *a, **k: (_ for _ in ()).throw(requests.ConnectionError("no answer")))
    with pytest.raises(nightly.bb.PipelineError, match="which build is live"):
        ask()
    monkeypatch.setattr(requests, "get", lambda *a, **k: type("R", (), {"ok": True, "json": lambda self: {"generated_at": "now"}})())
    assert ask() == "now"


@pytest.mark.parametrize("state", [{}, {"good": None}])
def test_the_first_night_with_an_old_state_file_still_checks_the_total(nights, tmp_path, state):
    """Before 2.0 only the manifest was compared, and the month file may not be there: the total still is."""
    (tmp_path / "out").mkdir()
    (tmp_path / "cache" / "nightly").mkdir(parents=True)
    (tmp_path / "cache" / "nightly" / "state.json").write_text(json.dumps({"watermark": "2026-11-12T00:00:00", **state}))
    (tmp_path / "out" / "manifest.json").write_text(json.dumps({"districts": {"cd": [{"id": k, "rows": n} for k, n in FULL[1].items()]}}))
    half = {k: n // 2 for k, n in FULL[1].items()}
    assert nights(FULL[0], half) == 2
    assert nights(FULL[0], half) == 2
    assert nights(*FULL) == 0


def test_one_missing_month_or_district_stops_the_night(nights):
    assert nights(*FULL) == 0
    months, districts = FULL
    assert nights({k: n for k, n in months.items() if k != "2026-03"}, districts) == 2
    assert nights({**months, "2026-03": 100_000}, districts) == 2
    assert nights(months, {k: n for k, n in districts.items() if k != "101"} | {"306": 3_290_000}) == 2  # the total is the same
    assert nights(months, {k: n for k, n in districts.items() if k != "595"}) == 0  # a tiny place may be empty
    assert len(nights.sent) == 2
    assert nights({**months, "2026-03": 100_000}, districts, "--accept-smaller") == 0
    assert nights({**months, "2026-03": 100_000}, districts) == 0  # that is the last good one now


def test_the_first_days_of_january(nights):
    """A new year begins with a few rows, and the month before is whole."""
    assert nights(*FULL) == 0
    assert nights({**FULL[0], "2026-12": 280_000, "2027-01": 90}, {k: n + 1 for k, n in FULL[1].items()}) == 0
