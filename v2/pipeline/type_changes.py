#!/usr/bin/env python3
"""Make BoardStat's list of 311 name changes: the months a Problem or Problem Detail
was first or last used (BetaNYC/BoardStat#108, #111; plan step 1, "break markers").

The City renames, splits and retires 311 complaint types. A chart for the old name then
drops to almost nothing, though the requests moved to a new name. Step 1 only marks the
month on the chart. It joins no names and changes no count.

Input: ``timeline.csv`` from BetaNYC's 311 name-timeline analysis (2010-01 to 2026-10,
built from local monthly counts of NYC Open Data 311 Service Requests, 76ig-c548 and
erm2-nwe9, published by OTI). Columns used: month, level (type or detail), event
(started or stopped), agency, complaint_type, descriptor, total_n, caution. In that file
"started" is the first month a name was used, and "stopped" the last.

Kept: rows with 100+ requests (total_n), minus rows whose caution is
``may be data start-up`` (names that "start" in 2010, when the open data begins) or
``too recent to tell`` (stops from September 2026 on).

Writes, from v2/pipeline:
  type_changes.csv                the list, one row per start or stop (reviewable; a
                                  person may delete a row that turns out wrong)
  ../site/js2/typechanges-data.js  the rows from JS_FROM on (BoardStat's data starts in
                                  January 2020) as a JS module, for the charts; the page
                                  loads it only when a Problem filter is set

Usage, from v2/pipeline:
    uv run python type_changes.py build /path/to/timeline.csv
        re-make both files from the timeline (offline; reads only the file given)
    uv run python type_changes.py js
        re-make the JS module from type_changes.csv, after a hand edit
    uv run python type_changes.py js --check
        exit 1 if the JS module does not match type_changes.csv (a test runs this)

Standard library only. Never calls NYC Open Data.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import io
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CSV_PATH = HERE / "type_changes.csv"
JS_PATH = HERE.parent / "site" / "js2" / "typechanges-data.js"
TYPE_MAP = HERE / "complaint_type_map.csv"

MIN_REQUESTS = 100
# The first month BoardStat's data holds (boardstat_build.py HISTORY_START). Lower it when
# 2010-2019 is loaded (#108, plan step 3); the CSV already keeps those years.
JS_FROM = "2020-01"
SKIP_CAUTIONS = ("may be data start-up", "too recent to tell")
LEVELS = ("type", "detail")
EVENTS = ("started", "stopped")
COLUMNS = ["level", "agency", "complaint_type", "descriptor", "month", "event", "requests"]
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
# The JS module's rows sit between these lines; everything above them is the header.
JS_START = "export const TYPE_CHANGES = ["
JS_END = "];"


class ChangesError(Exception):
    pass


def select_rows(timeline: list[dict[str, str]]) -> list[dict[str, str]]:
    """The timeline rows that become markers, in a stable order."""
    out: dict[tuple[str, ...], dict[str, str]] = {}
    for r in timeline:
        try:
            n = int(r["total_n"])
        except (KeyError, ValueError) as exc:
            raise ChangesError(f"bad total_n in row {r!r}") from exc
        if n < MIN_REQUESTS or (r.get("caution") or "").strip() in SKIP_CAUTIONS:
            continue
        row = {
            "level": r["level"].strip(),
            "agency": r["agency"].strip(),
            "complaint_type": r["complaint_type"].strip(),
            "descriptor": (r.get("descriptor") or "").strip() if r["level"].strip() == "detail" else "",
            "month": r["month"].strip(),
            "event": r["event"].strip(),
            "requests": str(n),
        }
        check_row(row)
        key = tuple(row[c] for c in COLUMNS[:-1])
        # The same label twice (it should not happen) keeps the larger count.
        if key not in out or int(out[key]["requests"]) < n:
            out[key] = row
    return sorted(out.values(), key=sort_key)


def sort_key(r: dict[str, str]) -> tuple:
    return (r["month"], r["agency"], r["complaint_type"].lower(), r["level"] != "type", r["descriptor"].lower(), r["event"])


def check_row(r: dict[str, str]) -> None:
    if r["level"] not in LEVELS:
        raise ChangesError(f"level must be one of {LEVELS}: {r!r}")
    if r["event"] not in EVENTS:
        raise ChangesError(f"event must be one of {EVENTS}: {r!r}")
    if not MONTH_RE.match(r["month"]):
        raise ChangesError(f"month must be YYYY-MM: {r!r}")
    if not r["agency"] or not r["complaint_type"]:
        raise ChangesError(f"agency and complaint_type are required: {r!r}")
    if not r["requests"].isdigit():
        raise ChangesError(f"requests must be a whole number: {r!r}")


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def read_changes(path: Path | None = None) -> list[dict[str, str]]:
    path = path or CSV_PATH
    rows = read_csv(path)
    if rows and list(rows[0].keys()) != COLUMNS:
        raise ChangesError(f"{path.name} columns must be {COLUMNS}")
    for r in rows:
        check_row(r)
    return rows


def csv_text(rows: list[dict[str, str]]) -> str:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=COLUMNS, lineterminator="\n")
    w.writeheader()
    for r in rows:
        w.writerow({c: r[c] for c in COLUMNS})
    return buf.getvalue()


def js_row(r: dict[str, str]) -> str:
    obj = {"level": r["level"], "agency": r["agency"], "type": r["complaint_type"], "desc": r["descriptor"],
           "month": r["month"], "event": r["event"], "n": int(r["requests"])}
    return "  " + json.dumps(obj, ensure_ascii=False, separators=(", ", ": ")) + ","


def js_body(rows: list[dict[str, str]]) -> str:
    return "\n".join([JS_START, *(js_row(r) for r in rows if r["month"] >= JS_FROM), JS_END]) + "\n"


def js_header(source: str) -> str:
    return (
        "// GENERATED by v2/pipeline/type_changes.py from v2/pipeline/type_changes.csv. Do not edit by hand:\n"
        "// edit the CSV, then run `uv run python type_changes.py js` in v2/pipeline.\n"
        "//\n"
        "// The months a 311 Problem (level \"type\") or Problem Detail (level \"detail\") was first used\n"
        "// (event \"started\") or last used (\"stopped\"), from BetaNYC's analysis of NYC Open Data 311\n"
        "// Service Requests (76ig-c548 and erm2-nwe9, published by OTI). Only names with 100+ requests;\n"
        "// no 2010 starts (open data start-up) and no stops from September 2026 on (too recent to tell).\n"
        "// Annotations only: they change no count. Not every row has been reviewed by BetaNYC staff.\n"
        f"// Source: {source}\n"
        f"// Rows from {JS_FROM} on; type_changes.csv also keeps 2010-2019.\n"
        "// Read by js2/typechanges.js; n is the requests under the name over its whole life.\n"
    )


def source_line(timeline: Path) -> str:
    digest = hashlib.sha256(timeline.read_bytes()).hexdigest()
    made = dt.datetime.fromtimestamp(timeline.stat().st_mtime).date().isoformat()
    return f"{timeline.name} (file dated {made}, sha256 {digest[:12]})"


def existing_source() -> str:
    """The Source line of the current JS module, kept when only the CSV changed."""
    if JS_PATH.exists():
        for line in JS_PATH.read_text(encoding="utf-8").splitlines():
            if line.startswith("// Source: "):
                return line[len("// Source: "):]
    return "type_changes.csv"


def js_text(rows: list[dict[str, str]], source: str) -> str:
    return js_header(source) + js_body(rows)


def js_rows_part(text: str) -> str:
    i = text.find(JS_START)
    return text[i:] if i >= 0 else ""


def unmatched_types(rows: list[dict[str, str]], since: str = "2020-01") -> list[str]:
    """Complaint types from `since` on that complaint_type_map.csv does not know (read only).

    BoardStat shows a type by its group's display name; the site matches a marker to a
    series by the same case- and space-blind key (type_key in boardstat_build.py)."""
    if not TYPE_MAP.exists():
        return []
    keys = {r["type_key"] for r in read_csv(TYPE_MAP)}
    norm = lambda s: re.sub(r"\s+", " ", s.strip()).lower()  # noqa: E731
    return sorted({r["complaint_type"] for r in rows if r["month"] >= since and norm(r["complaint_type"]) not in keys})


def cmd_build(timeline: Path) -> int:
    rows = select_rows(read_csv(timeline))
    CSV_PATH.write_text(csv_text(rows), encoding="utf-8")
    JS_PATH.write_text(js_text(rows, source_line(timeline)), encoding="utf-8")
    since = [r for r in rows if r["month"] >= "2020-01"]
    print(f"{len(rows)} changes ({len(since)} from 2020-01 on) -> {CSV_PATH.name}, {JS_PATH.name}")
    missing = unmatched_types(rows)
    if missing:
        print(f"{len(missing)} complaint types from 2020 on are not in {TYPE_MAP.name} (their markers never show): "
              + "; ".join(missing))
    return 0


def cmd_js(check: bool) -> int:
    rows = read_changes()
    if check:
        have = js_rows_part(JS_PATH.read_text(encoding="utf-8")) if JS_PATH.exists() else ""
        if have != js_body(rows):
            print(f"{JS_PATH.name} does not match {CSV_PATH.name}: run `uv run python type_changes.py js`", file=sys.stderr)
            return 1
        print(f"{JS_PATH.name} matches {CSV_PATH.name} ({len(rows)} rows)")
        return 0
    JS_PATH.write_text(js_text(rows, existing_source()), encoding="utf-8")
    print(f"{len(rows)} rows -> {JS_PATH.name}")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="re-make type_changes.csv and the JS module from timeline.csv")
    b.add_argument("timeline", type=Path)
    j = sub.add_parser("js", help="re-make the JS module from type_changes.csv")
    j.add_argument("--check", action="store_true", help="only check that the JS module matches the CSV")
    a = p.parse_args(argv)
    try:
        return cmd_build(a.timeline) if a.cmd == "build" else cmd_js(a.check)
    except ChangesError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
