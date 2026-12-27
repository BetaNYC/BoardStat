#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11,<3.16"
# dependencies = [
#     "duckdb>=2.0,<3",
#     "requests>=2.32,<3",
# ]
# ///
"""BoardStat 2.0 nightly refresh: pick up new AND changed 311 rows, rebuild, publish.

The city changes old rows every night (a request closes, a status changes, a
date is fixed). The month cache in ``boardstat_build.py`` re-downloads only
recent months, so on its own an old request that closes later would stay
"open". This script closes that gap (issue #107):

1. Ask the portal for every row whose Socrata system field ``:updated_at`` is
   newer than the last run (https://dev.socrata.com/docs/system-fields),
   from the fixed history start (2020-01-01, ``--start``) through today.
2. Patch those rows into the cached month files, replacing by ``unique_key``.
3. Save the night's diff (new rows, updated rows, old and new status).
4. Once a week, compare each cached month's row count with the city's and
   move aside any month that does not match, so the build re-downloads it
   (``:updated_at`` cannot show a row the city deleted).
5. Run the normal build into a local folder, add ``changes.json`` (what
   changed since the last publish, citywide and per district).
6. With ``--publish``: upload to ``data-next/`` on beta.nyc, then swap it with
   ``data/`` in one quick step, so visitors never see half-old, half-new data.
7. With ``--notify CHANNEL``: tell staff on Discord (Rosie) when something
   fails or looks wrong. Off by default. A FAILED post @-tags Noel
   (``FAILURE_TAGS``); warnings do not tag anyone.
8. With ``--history-cache DIR``: on Sundays, after publishing, ask whether the
   City changed the 2010-2019 data (``76ig-c548``) since the one-time download
   in DIR (#162, #166). If it did, post a warning; the check never fails the night.
9. With ``--skip-if-published-today`` (what launchd passes): do nothing if a
   run already published today (New York date). launchd starts the job twice,
   at 5:30 and 8:30, so the 8:30 run is a retry that only works on a day the
   5:30 run failed, and can never publish twice. A second failure on the same
   day says so ("FAILED again, try 2 today").

Run from the repository root:

    uv run v2/pipeline/boardstat_nightly.py --publish --notify ops-website

Secrets come from the environment (``SOCRATA_APP_TOKEN``, ``DISCORD_TOKEN``);
``nightly.sh`` reads them from the macOS Keychain. Neither is ever logged.
``SOCRATA_APP_TOKEN`` is required: without it (Keychain item
``boardstat-socrata-app-token`` missing or locked) the run stops before any
network call, and ``main()`` reports the failure like any other.
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import gzip
import io
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parent))
import boardstat_build as bb  # noqa: E402
from site_location import PUBLIC_MANIFEST, REMOTE_DIR  # noqa: E402,F401

SCRIPT = "boardstat_nightly"
NYC = ZoneInfo("America/New_York")
HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent

# Server layout (see team hosting notes): the site lives in beta.nyc/boardstat/.
# REMOTE_DIR and PUBLIC_MANIFEST come from site_location.py.
SSH_KEY = Path.home() / ".ssh" / "id_ed25519_betanyc_dreampress"
SSH_HOST = "wp_iz4gh3@dp-6803fc88d2.dreamhostps.com"

# Rosie's poster lives in the BetaNYC AI workspace.
ROSIE = Path.home() / "Code" / "BetaNYC_AI_Workspace" / "scripts" / "discord_rosie_post.py"

# Who Rosie @-tags on a FAILED post (Noel, 2026-11-09, BetaNYC/betanyc-ai-workspace
# epic #1618): every failure, not only repeats. Operator names from the
# workspace's platform/system/discord-staff.md; the poster resolves the user id
# and allows a ping for that id only. Warnings ("looks wrong") stay untagged.
FAILURE_TAGS = ("noel",)

# The poster's own refusals that mean "the tag could not be used", never "the
# post failed": argparse on a poster older than --tag, and an operator missing
# from discord-staff.md. Only these fall back to an untagged post, so a real
# failure (a 401, a read-back miss) is never sent twice.
_TAG_UNSUPPORTED = ("unrecognized arguments: --tag", "cannot tag ")

# Alert thresholds.
SPIKE_ROWS = 200_000  # a catch-up night; publish, but say so
MAX_DROP = 0.05  # refuse to publish if total requests fall by more than 5%
MAX_PART_DROP = 0.20  # or if one month or one community district falls by more than 20%
SMALL = 1000  # a month or district with fewer requests than this may change that much by itself


def log(event: str, **fields: Any) -> None:
    rec = {"script": SCRIPT, "event": event, "ts": dt.datetime.now(dt.UTC).isoformat(timespec="seconds")}
    rec.update(fields)
    print(json.dumps(rec, default=str), file=sys.stderr, flush=True)


# --------------------------------------------------------------------------- window and state


def rolling_window(today: dt.date, years: int = 3) -> tuple[dt.date, dt.date]:
    """First day of the same month ``years`` back, through today (only with ``--years``)."""
    return dt.date(today.year - years, today.month, 1), today


def run_window(today: dt.date, start: dt.date | None, years: int | None) -> tuple[dt.date, dt.date]:
    """The window to refresh: a fixed start (the default, 2020-01-01) through today.

    ``--years`` keeps the old rolling window for tests and one-off runs. A start
    before 2020 fails loudly: those months are in a dataset this job does not read.
    """
    if years is not None:
        win = rolling_window(today, years)
    else:
        win = (start or bb.HISTORY_START, today)
    bb.check_start(win[0])
    return win


def load_state(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text()) if path.exists() else {}


def save_state(path: Path, state: dict[str, Any]) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2))
    tmp.replace(path)


def published_on(state: dict[str, Any], day: dt.date) -> bool:
    """True if ``last_publish_at`` falls on ``day`` in New York.

    ``last_publish_at`` is stored in UTC, so an evening run (7:31 PM on
    2026-11-09 is 00:31 UTC on 11-10) must be converted, or the next morning's
    run would wrongly think it had already published.
    """
    at = state.get("last_publish_at")
    if not at:
        return False
    return dt.datetime.fromisoformat(at).astimezone(NYC).date() == day


def begin_attempt(state_path: Path, day: dt.date) -> int:
    """Count this run as try N for ``day`` (New York date) and save it; return N.

    Saved before any network call, so a run that fails still counts.
    """
    state = load_state(state_path)
    n = state.get("attempt_n", 0) + 1 if state.get("attempt_date") == day.isoformat() else 1
    state["attempt_date"] = day.isoformat()
    state["attempt_n"] = n
    save_state(state_path, state)
    return n


def initial_watermark(cache_311: Path) -> str:
    """Before the first nightly run: an hour before the oldest cached month was fetched.

    Re-applying a row that did not change is harmless, so erring early is safe.
    """
    stamps = [json.loads(p.read_text())["fetched_at_epoch"] for p in cache_311.glob(f"{bb.DATASET_311}_*.csv.json")]
    if not stamps:
        raise bb.PipelineError(f"No cached months in {cache_311}; run boardstat_build.py once first.")
    t = dt.datetime.fromtimestamp(min(stamps) - 3600, tz=dt.UTC)
    return t.strftime("%Y-%m-%dT%H:%M:%S")


# --------------------------------------------------------------------------- fetch changes


def fetch_changes(soda: bb.Soda, since: str, start: dt.date, end_inclusive: dt.date, out: Path) -> int:
    """Every row in the window changed after ``since`` (UTC), to a gzipped CSV.

    ``:updated_at`` is a Socrata system field (https://dev.socrata.com/docs/system-fields);
    paging is ordered by the row id ``:id`` so it stays stable while we page.
    """
    end_excl = end_inclusive + dt.timedelta(days=1)
    cols = bb.FIELDS_311 + [":updated_at"]
    where = (f":updated_at > '{since}' AND created_date >= {bb.soql_ts(start)} AND created_date < {bb.soql_ts(end_excl)}")
    tmp = out.with_suffix(".tmp")
    rows, offset, t0 = 0, 0, time.time()
    with gzip.open(tmp, "wt", newline="", encoding="utf-8", compresslevel=3) as fh:
        w = csv.writer(fh)
        w.writerow(bb.FIELDS_311 + ["updated_at"])
        while True:
            params = {"$select": ",".join(cols), "$where": where, "$order": ":id", "$limit": str(bb.PAGE_SIZE), "$offset": str(offset)}
            r = soda.get(f"/resource/{bb.DATASET_311}.csv", params=params)
            reader = csv.reader(io.StringIO(r.content.decode("utf-8")))
            header = next(reader, None)
            if header != cols:
                raise bb.PipelineError(f"Unexpected CSV header for changed rows: {header}")
            n = 0
            for row in reader:
                w.writerow(row)
                n += 1
            rows += n
            log("changes_page", offset=offset, rows=n, elapsed_s=round(time.time() - t0, 1))
            if n < bb.PAGE_SIZE:
                break
            offset += bb.PAGE_SIZE
    tmp.replace(out)
    return rows


def next_watermark(since: str, max_updated_at: str | None) -> str:
    """The watermark to save: the newest ``:updated_at`` fetched, to the second.

    Truncating the milliseconds means ``> watermark`` re-fetches the last batch
    (rows stamped within that second) every night. That is deliberate: patching
    is idempotent, and it leaves a one-second margin for rows the city stamps
    in the same second after we read. ``record_night`` therefore judges a quiet
    night by whether the watermark moved, not by how many rows came back.
    """
    if not max_updated_at:
        return since
    return max(since, max_updated_at.rstrip("Z")[:19])


def record_night(state: dict[str, Any], since: str, max_updated_at: str | None, diff_rows: int) -> str | None:
    """Advance the watermark and the quiet-run counter; return the stall warning, if any.

    A night is quiet when nothing moved: the watermark did not advance AND the
    diff is empty. The fetched row count is not used, because it is never zero
    once the last batch is re-fetched (see ``next_watermark``). A city catch-up
    night that re-stamps many rows without changing them advances the
    watermark, so it is not quiet: the city is publishing.
    """
    wm = next_watermark(since, max_updated_at)
    state["watermark"] = wm
    quiet = wm == since and diff_rows == 0
    state["quiet_runs"] = state.get("quiet_runs", 0) + 1 if quiet else 0
    if state["quiet_runs"] >= 2:
        return (f"No new or changed 311 rows, and the city's last update stamp ({wm} UTC) has not moved, "
                f"for {state['quiet_runs']} runs in a row; the city may not be publishing.")
    return None


# --------------------------------------------------------------------------- patch the month cache


def month_files(cache_311: Path, month_start: dt.date) -> list[Path]:
    """Cached files for one month, newest window end last (the current month is renamed nightly)."""
    return sorted(cache_311.glob(f"{bb.DATASET_311}_{month_start.isoformat()}_*.csv.gz"))


def newest_cached_month(cache_311: Path) -> dt.date | None:
    """First day of the newest month with a cached file, or None if the cache is empty."""
    starts = [dt.date.fromisoformat(p.name.split("_")[1]) for p in cache_311.glob(f"{bb.DATASET_311}_*.csv.gz")]
    return max(starts, default=None)


def patch_cache(con: duckdb.DuckDBPyConnection, changes_csv: Path, cache_311: Path, start: dt.date, end_inclusive: dt.date) -> None:
    """Replace changed rows in each cached month file and build the ``diff`` table.

    ``diff`` has one row per changed request: kind 'new' (not in our copy) or
    'updated' (some field differs from our copy), with the old and new status.
    Rows the city re-stamped without changing anything (a catch-up night touches
    hundreds of thousands) are patched but left out of the diff. Rows in a month we have no file for
    are left to the build, which downloads that month whole. They count as new only when the month
    is newer than every cached month (a new month starting). A missing month older than that is a
    backfill (the history start moved earlier) or a month the weekly count check set aside; its
    rows are not tonight's changes, so they stay out of ``changes.json`` (logged as
    ``month_backfill``).
    """
    cols = ", ".join(bb.FIELDS_311)
    con.execute(f"""
        CREATE OR REPLACE TABLE chg AS
        SELECT * FROM read_csv({bb.sql_str(str(changes_csv))}, header = true, all_varchar = true)
        QUALIFY row_number() OVER (PARTITION BY unique_key ORDER BY updated_at DESC) = 1
    """)
    con.execute("CREATE OR REPLACE TABLE diff (unique_key VARCHAR, created_date VARCHAR, kind VARCHAR, old_status VARCHAR, new_status VARCHAR)")
    newest_cached = newest_cached_month(cache_311)
    for win in bb.month_windows(start, end_inclusive):
        lo, hi = win.start.isoformat(), win.end.isoformat()
        in_month = f"TRY_CAST(created_date AS TIMESTAMP) >= DATE '{lo}' AND TRY_CAST(created_date AS TIMESTAMP) < DATE '{hi}'"
        n = con.execute(f"SELECT count(*) FROM chg WHERE {in_month}").fetchone()[0]
        if not n:
            continue
        files = month_files(cache_311, win.start.replace(day=1))
        if not files:
            if newest_cached is not None and win.start.replace(day=1) < newest_cached:
                log("month_backfill", month=win.label, changed=n)
                continue
            con.execute(f"INSERT INTO diff SELECT unique_key, created_date, 'new', NULL, status FROM chg WHERE {in_month}")
            log("month_not_cached", month=win.label, changed=n)
            continue
        path = files[-1]
        con.execute(f"CREATE OR REPLACE TEMP TABLE old AS SELECT * FROM read_csv({bb.sql_str(str(path))}, header = true, all_varchar = true)")
        same = " AND ".join(f"o.{f} IS NOT DISTINCT FROM c.{f}" for f in bb.FIELDS_311)
        con.execute(f"""
            INSERT INTO diff
            SELECT c.unique_key, c.created_date, CASE WHEN o.unique_key IS NULL THEN 'new' ELSE 'updated' END, o.status, c.status
            FROM (SELECT * FROM chg WHERE {in_month}) c LEFT JOIN old o USING (unique_key)
            WHERE o.unique_key IS NULL OR NOT ({same})
        """)
        tmp = path.with_name("." + path.name)  # hidden, so no glob mistakes it for a month file
        con.execute(f"""
            COPY (
                SELECT {cols} FROM old WHERE unique_key NOT IN (SELECT unique_key FROM chg WHERE {in_month})
                UNION ALL
                SELECT {cols} FROM chg WHERE {in_month}
                ORDER BY unique_key
            ) TO {bb.sql_str(str(tmp))} (FORMAT csv, HEADER true, COMPRESSION gzip)
        """)
        rows = con.execute(f"SELECT count(*) FROM read_csv({bb.sql_str(str(tmp))}, header = true, all_varchar = true)").fetchone()[0]
        tmp.replace(path)  # atomic: a half-written month never replaces a good one
        meta_path = path.with_suffix(".json")
        meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}
        meta.update({"rows": rows, "patched_at_epoch": time.time()})
        meta_path.write_text(json.dumps(meta))
        log("month_patched", month=win.label, file=path.name, changed=n, rows=rows)


# --------------------------------------------------------------------------- weekly count check


def _count_query(where: str, grouped: bool) -> dict[str, str]:
    if not grouped:
        return {"$select": "count(*) AS n", "$where": where}
    # date_trunc_ym: https://dev.socrata.com/docs/functions/date_trunc_ym
    return {
        "$select": "date_trunc_ym(created_date) AS m, count(*) AS n",
        "$where": where,
        "$group": "m",
        "$order": "m",
        "$limit": "50",
    }


def _range_where(start: dt.date, end: dt.date) -> str:
    return f"created_date >= {bb.soql_ts(start)} AND created_date < {bb.soql_ts(end)}"


def city_month_counts(soda: bb.Soda, windows: list[bb.Window]) -> dict[str, int]:
    """The city's row count for each window, asking as few questions as possible.

    Whole calendar months are counted with one grouped query per year (``$group`` by
    month). If a year is too heavy for the portal, that year is asked again as four
    quarters. A partial first month (a --start that is not the 1st) keeps its own
    single count, so it covers exactly the same dates as the cached file.
    """
    counts: dict[str, int] = {}
    whole: dict[int, list[bb.Window]] = {}
    for win in windows:
        if win.start.day == 1 and win.end == (win.start + dt.timedelta(days=32)).replace(day=1):
            whole.setdefault(win.start.year, []).append(win)
        else:
            r = soda.get(f"/resource/{bb.DATASET_311}.json", params=_count_query(_range_where(win.start, win.end), False))
            counts[win.label] = int(r.json()[0]["n"])

    def grouped(group: list[bb.Window], max_tries: int | None = None) -> None:
        r = soda.get(
            f"/resource/{bb.DATASET_311}.json",
            params=_count_query(_range_where(group[0].start, group[-1].end), True),
            max_tries=max_tries,
        )
        got = {row["m"][:7]: int(row["n"]) for row in r.json() if row.get("m")}
        for win in group:
            counts[win.label] = got.get(win.label, 0)  # a month with no rows is absent

    for year in sorted(whole):
        wins = whole[year]
        try:
            grouped(wins, max_tries=2)
        except bb.PipelineError as exc:
            log("count_year_fallback", year=year, error=str(exc)[:200])
            for q in range(4):
                part = [w for w in wins if (w.start.month - 1) // 3 == q]
                if part:
                    grouped(part)
    return counts


def check_counts(soda: bb.Soda, cache_311: Path, start: dt.date, end_inclusive: dt.date, today: dt.date, stale_dir: Path) -> list[str]:
    """Compare full cached months with the city's row counts; move mismatches aside.

    Returns the months moved. The build then downloads them whole.
    """
    todo: list[tuple[bb.Window, Path, int]] = []
    for win in bb.month_windows(start, end_inclusive):
        if win.end > today.replace(day=1):  # the current month is re-downloaded anyway
            continue
        files = month_files(cache_311, win.start.replace(day=1))
        if not files:
            continue
        path = files[-1]
        ours = json.loads(path.with_suffix(".json").read_text())["rows"]
        todo.append((win, path, ours))
    city = city_month_counts(soda, [w for w, _, _ in todo]) if todo else {}
    moved = []
    for win, path, ours in todo:
        theirs = city[win.label]
        if theirs != ours:
            stale_dir.mkdir(parents=True, exist_ok=True)
            for p in (path, path.with_suffix(".json")):
                shutil.move(str(p), stale_dir / f"{today.isoformat()}_{p.name}")
            moved.append(win.label)
            log("month_count_mismatch", month=win.label, ours=ours, city=theirs)
    return moved


# --------------------------------------------------------------------------- what changed


def write_changes(con: duckdb.DuckDBPyConnection, diff_files: list[Path], out_dir: Path, since: str | None, now_iso: str) -> dict[str, Any]:
    """``changes.json``: new, updated and newly closed requests since the last publish.

    "Closed" counts requests whose status is now Closed and was not before
    (including new rows that arrive already closed). Districts come from the
    rebuilt detail files, so they match the rest of the site.
    """
    files = "[" + ",".join(bb.sql_str(str(p)) for p in diff_files) + "]"
    con.execute(f"""
        CREATE OR REPLACE TABLE d AS
        SELECT unique_key,
               arg_min(kind, run) AS kind,              -- first sighting decides new vs updated
               arg_min(old_status, run) AS old_status,  -- status before the first change
               arg_max(new_status, run) AS new_status   -- status after the last change
        FROM read_parquet({files}) GROUP BY unique_key
    """)
    con.execute(f"""
        CREATE OR REPLACE TABLE loc AS
        SELECT CAST(unique_key AS VARCHAR) AS unique_key, cd, cc
        FROM read_parquet({bb.sql_str(str(out_dir / 'detail' / 'cd' / '*.parquet'))})
    """)
    agg = """count(*) FILTER (WHERE kind = 'new') AS new,
             count(*) FILTER (WHERE kind = 'updated') AS updated,
             count(*) FILTER (WHERE new_status = 'Closed' AND old_status IS DISTINCT FROM 'Closed') AS closed"""
    city = con.execute(f"SELECT {agg} FROM d").fetchone()
    out: dict[str, Any] = {
        "generated_at": now_iso,
        "since": since,
        "city": dict(zip(("new", "updated", "closed"), city)),
    }
    for kind in ("cd", "cc"):
        rows = con.execute(f"SELECT {kind}, {agg} FROM d JOIN loc USING (unique_key) WHERE {kind} IS NOT NULL GROUP BY 1").fetchall()
        out[kind] = {str(r[0]): {"new": r[1], "updated": r[2], "closed": r[3]} for r in rows}
    (out_dir / "changes.json").write_text(json.dumps(out, indent=1))
    log("changes_written", since=since, **out["city"])
    return out


def shape_of(con: duckdb.DuckDBPyConnection, out_dir: Path) -> dict[str, dict[str, int]] | None:
    """How many located requests a build has: in each community district, and in each month, if its month file is there. None: there is no build here."""
    manifest, months = out_dir / "manifest.json", out_dir / "agg" / "month_type.parquet"
    if not manifest.exists():
        return None
    cds = {str(d["id"]): d["rows"] for d in json.loads(manifest.read_text())["districts"]["cd"]}
    by_month = [] if not months.exists() else con.execute(f"SELECT year_month, sum(n)::BIGINT FROM read_parquet({bb.sql_str(str(months))}) WHERE geo_kind = 'city' GROUP BY 1").fetchall()
    return {"district": cds, "month": dict(by_month)}


def check_not_thin(good: dict[str, dict[str, int]] | None, new: dict[str, dict[str, int]], start: str) -> None:
    """Stop if the new build has much less than the last good one: in all, or in one month or district from `start` on (#228).
    A whole missing month is 1% of the total, so the total alone does not show it."""
    if not good:
        return
    old_total, total = sum(good["district"].values()), sum(new["district"].values())
    if old_total and total < old_total * (1 - MAX_DROP):
        raise bb.PipelineError(f"Total located requests fell from {old_total:,} to {total:,}; not publishing.")
    thin = [f"{kind} {k}: {n:,} to {new[kind].get(k, 0):,}" for kind in ("month", "district") for k, n in sorted(good[kind].items())
            if n >= SMALL and new[kind].get(k, 0) < n * (1 - MAX_PART_DROP) and not (kind == "month" and k < start[:7])]
    if thin:
        raise bb.PipelineError(f"Requests fell too much in {len(thin)} places ({'; '.join(thin[:5])}); not publishing. "
                               "If the City really removed them, run once by hand with --accept-smaller.")


# --------------------------------------------------------------------------- publish


def ssh(cmd: str) -> str:
    r = subprocess.run(["ssh", "-i", str(SSH_KEY), "-o", "BatchMode=yes", SSH_HOST, cmd], capture_output=True, text=True, timeout=600)
    if r.returncode:
        raise bb.PipelineError(f"ssh failed ({r.returncode}): {r.stderr.strip()[:300]}")
    return r.stdout


def publish(out_dir: Path) -> None:
    """Upload to data-next/, then swap it with data/. Nothing is deleted on the server
    except stale files inside data-next/ itself; the previous data/ becomes the next data-next/.
    """
    t0 = time.time()
    r = subprocess.run([
        "rsync", "-a", "--delete", "--chmod=D755,F644", "--exclude", "basemap", "--exclude", ".gitkeep",
        "-e", f"ssh -i {SSH_KEY} -o BatchMode=yes",
        f"{out_dir}/", f"{SSH_HOST}:{REMOTE_DIR}/data-next/",
    ], capture_output=True, text=True, timeout=7200)
    if r.returncode:
        raise bb.PipelineError(f"rsync failed ({r.returncode}): {r.stderr.strip()[:300]}")
    log("uploaded", elapsed_s=round(time.time() - t0, 1))
    ssh(
        f"set -e; cd {REMOTE_DIR}; "
        "test -f data-next/manifest.json; test -d data/basemap; test ! -e data-old; "
        "mv data/basemap data-next/basemap; mv data data-old; mv data-next data; mv data-old data-next"
    )
    log("swapped")


def verify_live(generated_at: str) -> None:
    import requests

    for attempt in range(1, 6):
        try:
            r = requests.get(PUBLIC_MANIFEST, params={"nocache": str(time.time())}, timeout=60)
            if r.ok and r.json().get("generated_at") == generated_at:
                log("live_verified", generated_at=generated_at)
                return
        except (*bb.RETRYABLE, ValueError) as exc:  # ValueError: a half-written manifest that is not JSON yet
            log("http_retry", path=PUBLIC_MANIFEST, attempt=attempt, status=None, wait_s=10, error=str(exc)[:200])
        time.sleep(10)
    raise bb.PipelineError(f"Published, but {PUBLIC_MANIFEST} does not show generated_at {generated_at}")


def live_build() -> str:
    """When the build that is on the site now was made. No answer: stop, because a guess could let a thin build out."""
    import requests

    for attempt in range(1, 6):
        try:
            r = requests.get(PUBLIC_MANIFEST, params={"nocache": str(time.time())}, timeout=60)
            if r.ok:
                return r.json()["generated_at"]
        except (*bb.RETRYABLE, ValueError, KeyError) as exc:
            log("http_retry", path=PUBLIC_MANIFEST, attempt=attempt, status=None, wait_s=10, error=str(exc)[:200])
        time.sleep(10)
    raise bb.PipelineError(f"The last night stopped while it published, and {PUBLIC_MANIFEST} does not say which build is live")


# --------------------------------------------------------------------------- 2010-2019 check (#166)


def history_check_due(mode: str, history_cache: Path | None, today: dt.date) -> bool:
    """The weekly 76ig-c548 check runs only with a cache folder, on Sundays (auto) or when forced."""
    if history_cache is None or mode == "no":
        return False
    return mode == "yes" or today.weekday() == 6


def check_history(soda: Any, cache_dir: Path) -> str | None:
    """Did the City change 76ig-c548 since the fetch-history pull in ``cache_dir``?

    One metadata call. Returns a warning line for staff, or None when nothing changed.
    Never raises: the 2010-2019 copy is not on the site yet, so this must never stop
    or fail a night that published fine."""
    ds = bb.DATASET_311_HISTORIC
    if not cache_dir.is_dir():
        log("history_check_skipped", reason="cache folder missing", cache=cache_dir)
        return f"Could not check the 2010-2019 data ({ds}): the cache folder {cache_dir} is missing."
    try:
        status = bb.history_status(soda.metadata(ds), bb.read_history_state(cache_dir))
    except Exception as exc:  # noqa: BLE001 - a failed check is a warning, never a failed night
        log("history_check_failed", error=str(exc)[:300])
        return f"Could not check whether the City changed the 2010-2019 data ({ds}): {str(exc)[:200]}"
    log("history_check", changed=status["changed"], live=status["rowsUpdatedAt_iso"],
        baseline=status["baseline_iso"], baseline_from=status["baseline_from"])
    if not status["changed"]:
        return None
    return (f"The City changed the 2010-2019 311 data ({ds}) on {status['rowsUpdatedAt_iso']}; our copy is from "
            f"{status['baseline_iso']}. To refresh: boardstat_build.py fetch-history --cache {cache_dir}, then rebuild "
            "the Parquet files and copy the folder to BetaNAS (BoardStat #166).")


# --------------------------------------------------------------------------- alerts


def _rosie(args: list[str]) -> None:
    subprocess.run(["uv", "run", "--quiet", "python", str(ROSIE), *args],
                   cwd=str(ROSIE.parent.parent), capture_output=True, text=True, timeout=120, check=True)


def notify(channel: str | None, text: str, tags: tuple[str, ...] = ()) -> None:
    """One plain-text line to staff via Rosie (kind 'failure' lands in the channel itself).
    ``tags`` are operator names Rosie @-tags (``--tag``). Never raises: an alert that
    fails must not hide the real outcome.

    If the installed poster cannot tag (it predates ``--tag``, or the name is not in
    discord-staff.md), the line is posted once more WITHOUT the tag and that is
    logged: an untagged failure alert beats a lost one."""
    log("notify", channel=channel, text=text, tags=",".join(tags) or "-")
    if not channel:
        return
    if not ROSIE.exists() or not os.environ.get("DISCORD_TOKEN"):
        log("notify_unavailable", rosie=str(ROSIE), token="set" if os.environ.get("DISCORD_TOKEN") else "unset")
        return
    base = ["--channel", channel, "--kind", "failure", "--text", text, "--live"]
    tag_args = [a for t in tags for a in ("--tag", t)]
    try:
        _rosie(base + tag_args)
        return
    except subprocess.CalledProcessError as exc:
        stderr = exc.stderr or ""
        if not (tag_args and any(m in stderr for m in _TAG_UNSUPPORTED)):
            log("notify_failed", error=(stderr or str(exc))[:300])
            return
        log("notify_tag_unsupported", tags=",".join(tags), error=stderr.strip()[:300])
    except Exception as exc:  # noqa: BLE001
        log("notify_failed", error=str(exc)[:300])
        return
    try:
        _rosie(base)
    except Exception as exc:  # noqa: BLE001
        log("notify_failed", error=str(getattr(exc, "stderr", None) or exc)[:300])


def ops_alert(*args: str) -> bool:
    """Report ok or fail to the #ops-alerts forum (betanyc-ai-workspace #2087): one line
    when it breaks (Noel is tagged), one a day while it stays broken, one when fixed.
    True if it was taken. Off unless this machine has that workspace's switch file; the
    rules and exit codes are in its scripts/ops_alert.sh. Never raises."""
    helper = ROSIE.with_name("ops_alert.sh")
    if not helper.exists():
        return False
    try:
        rc = subprocess.run(["bash", str(helper), "data-refreshes", "boardstat-nightly", *args],
                            capture_output=True, text=True, timeout=120).returncode
    except Exception as exc:  # noqa: BLE001
        log("ops_alert_failed", error=str(exc)[:300])
        return False
    log("ops_alert", result=args[0], taken=rc == 0, rc=rc)
    return rc == 0


# --------------------------------------------------------------------------- main


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--cache", type=Path, default=HERE / ".cache")
    p.add_argument("--out", type=Path, default=REPO / "v2" / "data-nightly", help="local build folder (what gets uploaded)")
    p.add_argument("--type-map", type=Path, default=HERE / "complaint_type_map.csv")
    when = p.add_mutually_exclusive_group()
    when.add_argument("--start", type=dt.date.fromisoformat, default=None,
                      help=f"first created date (default {bb.HISTORY_START}, fixed; earlier fails until 2010-2019 is supported)")
    when.add_argument("--years", type=int, default=None, help="rolling window instead of a fixed start (tests, one-off runs)")
    p.add_argument("--today", type=dt.date.fromisoformat, default=None, help="override today's date (NYC), for tests")
    p.add_argument("--check-counts", choices=["auto", "yes", "no"], default="auto", help="weekly city count check; auto = Sundays")
    p.add_argument("--history-cache", type=Path, default=None,
                   help="fetch-history cache folder; with it, check weekly whether the City changed 2010-2019 (#166)")
    p.add_argument("--check-history", choices=["auto", "yes", "no"], default="auto",
                   help="weekly 2010-2019 change check (needs --history-cache); auto = Sundays")
    p.add_argument("--accept-smaller", action="store_true",
                   help="by hand, once: publish although there is much less data than last time (the City really removed requests)")
    p.add_argument("--publish", action="store_true", help="upload to beta.nyc and swap it live")
    p.add_argument("--notify", metavar="CHANNEL", default=None, help="Discord channel name for alerts (off by default)")
    p.add_argument("--skip-if-published-today", action="store_true",
                   help="exit quietly if a run already published today (NYC date); launchd's 5:30 run and 8:30 retry use it")
    return p.parse_args(argv)


def run(args: argparse.Namespace) -> int:
    bb.require_data_license()  # before any network call (#134)
    token = bb.require_app_token()  # before any network call: never run keyless
    t0 = time.time()
    now = dt.datetime.now(dt.UTC)
    today = args.today or now.astimezone(NYC).date()
    start, end = run_window(today, args.start, args.years)
    nightly = args.cache / "nightly"
    nightly.mkdir(parents=True, exist_ok=True)
    state_path = nightly / "state.json"
    state = load_state(state_path)
    if sent := state.get("sent"):  # a night stopped between the upload and its last save. Did its build go live?
        if live_build() == sent["generated_at"]:
            state.update(sent["then"])
        del state["sent"]
        save_state(state_path, state)
    cache_311 = args.cache / "311"
    since = state.get("watermark") or initial_watermark(cache_311)
    log("start", start=start, end=end, since=since, publish=args.publish, notify=args.notify, app_token="set")
    soda = bb.Soda(token=token)
    con = duckdb.connect()
    warnings: list[str] = []

    # 1-3. Changed rows -> patched months -> the night's diff.
    run_id = now.strftime("%Y%m%dT%H%M%SZ")
    changes_csv = nightly / f"changes-{run_id}.csv.gz"
    changed = fetch_changes(soda, since, start, end, changes_csv)
    patch_cache(con, changes_csv, cache_311, start, end)
    diff_path = nightly / "diffs" / f"{run_id}.parquet"
    diff_path.parent.mkdir(exist_ok=True)
    con.execute(f"COPY (SELECT *, {bb.sql_str(run_id)} AS run FROM diff) TO {bb.sql_str(str(diff_path))} (FORMAT parquet)")
    kinds = dict(con.execute("SELECT kind, count(*) FROM diff GROUP BY 1").fetchall())
    diff_rows = sum(kinds.values())
    log("diff_saved", file=diff_path.name, changed=changed, diff_rows=diff_rows, **kinds)
    new_wm = con.execute("SELECT max(updated_at) FROM chg").fetchone()[0]
    changes_csv.unlink()  # the diff keeps what matters; the raw download is re-creatable
    stall = record_night(state, since, new_wm, diff_rows)
    state["last_run"] = now.isoformat(timespec="seconds")
    save_state(state_path, state)
    if stall:
        warnings.append(stall)
    if changed >= SPIKE_ROWS:
        warnings.append(f"{changed:,} 311 rows re-stamped by the city tonight ({kinds.get('updated', 0):,} actually changed), far more than usual; likely a city catch-up."
                        + (" Published anyway." if args.publish else ""))

    # 4. Weekly deletion check.
    if args.check_counts == "yes" or (args.check_counts == "auto" and today.weekday() == 6):
        moved = check_counts(soda, cache_311, start, end, today, nightly / "stale-months")
        if moved:
            warnings.append(f"Monthly counts differed from the city's for {', '.join(moved)}; re-downloaded those months.")

    # 5. Rebuild, then add changes.json.
    # The build writes over the last one. So what the last published one had is kept in the state file, and changes only when
    # a new one is live: a build that was refused, or never got there, must not be what the next one is compared with.
    if not state.get("good"):
        state["good"] = shape_of(con, args.out)
        save_state(state_path, state)
    rc = bb.main(["--start", start.isoformat(), "--end", end.isoformat(), "--out", str(args.out),
                  "--cache", str(args.cache), "--type-map", str(args.type_map)])
    if rc:
        raise bb.PipelineError(f"boardstat_build exited {rc}")
    manifest = json.loads((args.out / "manifest.json").read_text())
    total = sum(d["rows"] for d in manifest["districts"]["cd"])
    shape = shape_of(con, args.out)
    if not args.accept_smaller:
        check_not_thin(state["good"], shape, start.isoformat())
    pending = sorted(p for p in (nightly / "diffs").glob("*.parquet") if p.stem > state.get("last_publish_run", ""))
    summary = write_changes(con, pending, args.out, state.get("last_publish_at"), now.isoformat(timespec="seconds"))

    # 6. Publish.
    if args.publish:
        # What to remember once it is live, written down before: the swap and this file cannot change at the same moment.
        then = {"good": shape, "last_publish_run": run_id, "last_publish_at": now.isoformat(timespec="seconds")}
        state["sent"] = {"generated_at": manifest["generated_at"], "then": then}
        save_state(state_path, state)
        publish(args.out)
        verify_live(manifest["generated_at"])
        state.update(then)
        del state["sent"]
        save_state(state_path, state)

    # 7. Weekly: did the City change the 2010-2019 data? After publishing, never fatal.
    if history_check_due(args.check_history, args.history_cache, today):
        changed_history = check_history(soda, args.history_cache)
        if changed_history:
            warnings.append(changed_history)

    for w in warnings:
        notify(args.notify, f"BoardStat nightly: {w}")
    log("done", elapsed_s=round(time.time() - t0, 1), published=args.publish, total_located=total, **summary["city"])
    return 0


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    attempt = 1
    try:
        today = args.today or dt.datetime.now(dt.UTC).astimezone(NYC).date()
        state_path = args.cache / "nightly" / "state.json"
        if args.skip_if_published_today:
            state = load_state(state_path)
            if published_on(state, today):
                log("skip_already_published", today=today, last_publish_at=state["last_publish_at"])
                return 0
        state_path.parent.mkdir(parents=True, exist_ok=True)
        attempt = begin_attempt(state_path, today)
        rc = run(args)
        if args.notify and args.publish:
            ops_alert("ok")
        return rc
    except Exception as exc:  # noqa: BLE001 - every failure must reach staff
        log("failed", error=str(exc)[:500], attempt=attempt)
        what = "FAILED" if attempt == 1 else f"FAILED again (try {attempt} today)"
        short = str(exc)[:150]
        if args.notify and args.publish and ops_alert(
                "fail", "major", "nightly-failed",
                f"BoardStat nightly {what}: {short}. The site still shows the last good data.",
                "~/Library/Logs/boardstat-nightly/"):
            return 2
        notify(args.notify, f"BoardStat nightly {what}: {str(exc)[:300]}. The site still shows the last good data. Log: ~/Library/Logs/boardstat-nightly/",
               tags=FAILURE_TAGS)
        return 2


if __name__ == "__main__":
    sys.exit(main())
