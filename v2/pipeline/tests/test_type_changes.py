"""type_changes.py: the 311 name-change list behind the chart markers (#108 plan step 1).

Offline: a small timeline is made in a temporary folder; the committed files are only read.
"""
import csv
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import type_changes as tc  # noqa: E402

SITE = Path(__file__).resolve().parents[2] / "site"
TIMELINE_COLUMNS = ["year", "month", "level", "event", "agency", "complaint_type", "descriptor", "total_n",
                    "jev_council_kind", "jev_match", "council_agreement", "caution"]


def trow(month, level, event, agency, ctype, desc, n, caution=""):
    return dict(zip(TIMELINE_COLUMNS, [month[:4], month, level, event, agency, ctype, desc, str(n), "split", "", "lean", caution]))


TIMELINE = [
    trow("2026-07", "type", "stopped", "DEP", "Water System", "", 1070457),
    trow("2026-07", "detail", "stopped", "DEP", "Water System", "Leak (Use Comments) (WA2)", 188124),
    trow("2021-09", "type", "stopped", "DSNY", "Dirty Conditions", "", 99),  # under 100 requests
    trow("2010-02", "type", "started", "HPD", "PAINT/PLASTER", "", 727919, "may be data start-up"),
    trow("2026-10", "type", "stopped", "NYPD", "Encampment", "", 5000, "too recent to tell"),
    trow("2014-03", "type", "stopped", "HPD", "HEATING", "", 900000),
    # A detail row with no descriptor, next to its type row: both kept, told apart by level.
    trow("2011-01", "type", "started", "DEP", "ATF", "", 248),
    trow("2011-01", "detail", "started", "DEP", "ATF", "", 248),
]


def test_select_rows_keeps_100_plus_and_drops_the_two_cautions():
    rows = tc.select_rows(TIMELINE)
    got = [(r["level"], r["agency"], r["complaint_type"], r["month"], r["event"]) for r in rows]
    assert got == [
        ("type", "DEP", "ATF", "2011-01", "started"),
        ("detail", "DEP", "ATF", "2011-01", "started"),
        ("type", "HPD", "HEATING", "2014-03", "stopped"),
        ("type", "DEP", "Water System", "2026-07", "stopped"),
        ("detail", "DEP", "Water System", "2026-07", "stopped"),
    ]
    assert rows[3]["descriptor"] == "" and rows[4]["descriptor"] == "Leak (Use Comments) (WA2)"
    assert list(rows[0]) == tc.COLUMNS


def test_select_rows_refuses_a_bad_row():
    with pytest.raises(tc.ChangesError):
        tc.select_rows([trow("2026-7", "type", "stopped", "DEP", "Water System", "", 500)])
    with pytest.raises(tc.ChangesError):
        tc.select_rows([trow("2026-07", "type", "renamed", "DEP", "Water System", "", 500)])


def test_build_writes_both_files_and_is_rerunnable(tmp_path, monkeypatch):
    timeline = tmp_path / "timeline.csv"
    with timeline.open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=TIMELINE_COLUMNS)
        w.writeheader()
        w.writerows(TIMELINE)
    monkeypatch.setattr(tc, "CSV_PATH", tmp_path / "type_changes.csv")
    monkeypatch.setattr(tc, "JS_PATH", tmp_path / "typechanges-data.js")
    assert tc.main(["build", str(timeline)]) == 0
    first = (tc.CSV_PATH.read_text(), tc.JS_PATH.read_text())
    assert tc.main(["build", str(timeline)]) == 0
    assert (tc.CSV_PATH.read_text(), tc.JS_PATH.read_text()) == first
    js = first[1]
    assert "// Source: timeline.csv (file dated " in js and "sha256 " in js
    # The JS module holds only rows from JS_FROM (2020-01) on; the CSV keeps 2010-2019.
    assert '"HEATING"' not in js and "HEATING" in first[0]
    assert '{"level": "type", "agency": "DEP", "type": "Water System", "desc": "", "month": "2026-07", "event": "stopped", "n": 1070457},' in js
    assert tc.main(["js", "--check"]) == 0
    # A hand edit to the CSV (deleting a row a person found wrong) needs the JS re-made.
    lines = first[0].splitlines(keepends=True)
    tc.CSV_PATH.write_text("".join(line for line in lines if "Leak (Use Comments)" not in line))
    assert tc.main(["js", "--check"]) == 1
    assert tc.main(["js"]) == 0
    assert tc.main(["js", "--check"]) == 0
    assert "// Source: timeline.csv (file dated " in tc.JS_PATH.read_text()  # kept from the build


def test_committed_js_matches_committed_csv():
    assert tc.main(["js", "--check"]) == 0


def test_committed_csv_has_the_dep_july_2026_marker_and_no_cautioned_rows():
    rows = tc.read_changes()
    assert {"level": "type", "agency": "DEP", "complaint_type": "Water System", "descriptor": "",
            "month": "2026-07", "event": "stopped", "requests": "1070457"} in rows
    assert all(int(r["requests"]) >= tc.MIN_REQUESTS for r in rows)
    assert not [r for r in rows if r["event"] == "stopped" and r["month"] >= "2026-09"], "stops from 2026-09 on are too recent to tell"
    assert not [r for r in rows if r["event"] == "started" and r["month"].startswith("2010")], "2010 starts may be data start-up"


def test_every_marked_type_since_2020_is_a_boardstat_type():
    """Markers attach to a series by complaint_type_map.csv's type_key (read only here)."""
    assert tc.unmatched_types(tc.read_changes()) == []


def test_help_page_explains_name_changes():
    html = (SITE / "help.html").read_text()
    m = re.search(r'<section[^>]*id="name-changes".*?</section>', html, re.S)
    assert m, "help.html needs a section with id=name-changes (typechanges.js NAME_CHANGES_HELP)"
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", m.group(0)))
    for needed in ("76ig-c548", "erm2-nwe9", "Office of Technology and Innovation (OTI)", "AI assistants helped",
                   "have not reviewed every marker", "do not change the City&rsquo;s data or any number", "July 2026"):
        assert needed in text, needed
    assert 'href="#name-changes-h"' in html  # the table of contents


def test_about_page_discloses_the_markers_under_ai_use():
    html = (SITE / "about.html").read_text()
    ai = html[html.index('id="ai-h"'):]
    assert "Name-change markers" in ai and "help.html#name-changes-h" in ai
