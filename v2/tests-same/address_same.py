"""Does the address page count what it counted before version 2.0? See README.md here.

Usage: uv run --no-project --with duckdb python address_same.py [--mixes 2400] [--seed 1] [--jobs 4] [--data DIR]
"""
import argparse
import concurrent.futures as cf
import datetime as dt
import json
import math
import random
import subprocess
import sys
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

import duckdb

HERE = Path(__file__).resolve().parent
NIGHTLY = "https://www.beta.nyc/boardstat/data/"
SHARED = "https://data.beta.nyc/311/"
PLACES = [("cd", "306"), ("cc", "39"), ("cd", "480")]  # a usual district, a council district (parts of several files), a tiny one
CLOSED_DAYS = "CASE WHEN status = 'Closed' THEN days_to_close END"  # district.js before 2.0, and so is every query below
LOT_SQL = "regexp_matches(bbl, '^[1-5][0-9]{9}$') AND substr(bbl, 2, 5) <> '00000' AND substr(bbl, 7, 4) <> '0000'"
CSV = ["unique_key", "created_date", "closed_date", "agency", "agency_name", "complaint_type", "complaint_type_raw", "descriptor", "descriptor_2", "status",
       "incident_address", "street_name", "intersection_street_1", "intersection_street_2", "incident_zip", "bbl", "borough", "community_board", "council_district",
       "latitude", "longitude", "resolution_description", "cd", "cc", "days_to_close", "close_flag"]


def fetch(url: str, to: Path) -> Path:
    if not to.exists():
        to.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=300) as r:
            part = to.with_suffix(".part")
            part.write_bytes(r.read())
            part.rename(to)
    return to


def get_data(root: Path) -> tuple[dict, dict]:
    files = json.loads(fetch(SHARED + "files.json", root / "shared" / "files.json").read_text())
    manifest = json.loads(fetch(NIGHTLY + "manifest.json", root / "nightly" / "manifest.json").read_text())
    want = [(NIGHTLY + "agg/month_type.parquet", root / "nightly/agg.parquet")]
    for geo, pid in PLACES:
        want.append((f"{NIGHTLY}detail/{geo}/{pid}.parquet", root / f"nightly/{geo}-{pid}.parquet"))
        cds = {int(c) for c in files["areas"][geo]["ids"][pid]["cds"]}
        want += [(SHARED + f["path"], root / "shared" / f["path"]) for y in files["years"] for f in y["files"] if f["cd"] in cds]
    want += [(SHARED + y["counts"], root / "shared" / y["counts"]) for y in files["years"]]
    with cf.ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda w: fetch(*w), dict.fromkeys(want)))
    if dt.datetime.fromisoformat(manifest["sources"]["service_requests"]["rowsUpdatedAt_iso"]) != dt.datetime.fromisoformat(files["years"][-1]["source_last_updated"].replace("Z", "+00:00")):
        sys.exit("The two sets of files were made from different days of City data, so they cannot be compared. Delete the data folder and try after 6 AM.")
    return files, manifest


def lit(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def make_mixes(root: Path, manifest: dict, n: int, seed: int) -> list[dict]:
    """Random addresses (busy and quiet, some with a tax lot), dates and filters. The filters are ones the address has, mostly."""
    rnd = random.Random(seed)
    con = duckdb.connect()
    first, end, view = (manifest["window"][k] for k in ("start", "end", "default_start"))
    days = (dt.date.fromisoformat(end) - dt.date.fromisoformat(first)).days
    pool = []
    for geo, pid in PLACES:
        t = f"'{root}/nightly/{geo}-{pid}.parquet'"
        busy = con.sql(f"SELECT address_norm FROM {t} WHERE address_norm IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 18").fetchall()
        odd = con.sql(f"SELECT DISTINCT address_norm FROM {t} WHERE incident_address <> address_norm ORDER BY hash(address_norm, {seed}) LIMIT 8").fetchall()
        some = con.sql(f"SELECT address_norm FROM (SELECT DISTINCT address_norm FROM {t} WHERE address_norm IS NOT NULL) ORDER BY hash(address_norm, {seed}) LIMIT 14").fetchall()
        for a, *has in con.execute(f"""SELECT address_norm, list(DISTINCT complaint_type), list(DISTINCT coalesce(descriptor, '(none)')), list(DISTINCT agency), list(DISTINCT status),
                list(DISTINCT bbl) FILTER (WHERE {LOT_SQL}) FROM {t} WHERE address_norm IN (SELECT unnest(?)) GROUP BY 1""", [[x[0] for x in {*busy, *odd, *some}]]).fetchall():
            pool.append((geo, pid, a, *[sorted(x or []) for x in has]))
    pool.sort()
    out = []
    for _ in range(n):
        geo, pid, a, types, descs, agencies, statuses, lots = rnd.choice(pool)
        some = lambda v, k: rnd.sample(v, min(len(v), rnd.randint(1, k)))  # noqa: E731
        if rnd.random() < 0.25:
            start, stop = view, end
        else:
            x, y = sorted(rnd.randint(0, days) for _ in range(2))
            start, stop = ((dt.date.fromisoformat(first) + dt.timedelta(d)).isoformat() for d in (x, y))
        s = {"start": start, "end": stop, "addr": a, "bbl": rnd.choice(lots) if lots and rnd.random() < 0.3 else "",
             "types": some(types, 3) if rnd.random() < 0.35 else [], "descs": some(descs, 4) if rnd.random() < 0.3 else [], "descEx": rnd.random() < 0.4,
             "agencies": some(agencies, 2) if rnd.random() < 0.3 else [], "status": rnd.choice([*statuses, "not_closed", "Closed", ""]) if rnd.random() < 0.4 else ""}
        back = f"{int(start[:4]) - 1}{start[4:7]}-01"
        out.append({"geo": geo, "id": pid, "s": s, "type": rnd.choice(types), "back": max(back, first)})
    # One store reads each address once, so keep an address's mixes together.
    return sorted(out, key=lambda m: (m["geo"], m["id"], m["s"]["addr"], m["s"]["bbl"]))


def same(a, b) -> bool:
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool):
        return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return len(a) == len(b) and all(map(same, a, b))
    return a == b


def old_numbers(con: duckdb.DuckDBPyConnection, m: dict, new: dict, w: dict) -> dict:
    """The SQL the page ran. `new["sql"]` holds the WHERE clauses filtersql.js still writes for the older pages."""
    t, s, q = f'"{m["geo"]}-{m["id"]}"', m["s"], new["sql"]
    rows = lambda sql: [list(r) for r in con.execute(sql).fetchall()]  # noqa: E731
    lc = lit(w["last_created"])
    last = min(w["last_created"][:10], w["end"])
    end = min(s["end"], last)
    prev_end = f"created_date <= CAST({lc} AS TIMESTAMP) - INTERVAL 12 MONTH" if end == last else f"created_date < CAST({lit(end)} AS DATE) + INTERVAL 1 DAY - INTERVAL 12 MONTH"
    a, b, first = s["start"][:7], s["end"][:7], w["start"]
    loaded = f"(NOT is_closed OR created_date >= CAST({lit(m['back'])} AS TIMESTAMP))"
    addr = lit(s["addr"])
    out = {
        "kpis": rows(f"SELECT count(*)::INTEGER, count(*) FILTER (WHERE status IS DISTINCT FROM 'Closed')::INTEGER, median({CLOSED_DAYS}), avg({CLOSED_DAYS}) FROM {t} WHERE {q['all']}")[0],
        "top": rows(f"SELECT complaint_type, count(*)::INTEGER, median({CLOSED_DAYS}) FROM {t} WHERE {q['all']} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10"),
        "descs": rows(f"SELECT coalesce(descriptor, '(none)'), count(*)::INTEGER FROM {t} WHERE {q['noDesc']} AND complaint_type = {lit(m['type'])} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 15"),
        "agencies": rows(f"""SELECT agency, any_value(agency_name), count(*)::INTEGER, count(*) FILTER (WHERE status IS DISTINCT FROM 'Closed')::INTEGER,
            count(*) FILTER (WHERE status = 'Closed')::INTEGER, median({CLOSED_DAYS}), avg({CLOSED_DAYS}) FROM {t} WHERE {q['all']} GROUP BY 1 ORDER BY 3 DESC, 1"""),
        "status": rows(f"""WITH x AS (SELECT agency FROM {t} WHERE {q['all']} GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 8) SELECT agency, coalesce(status, 'Unknown'), count(*)::INTEGER
            FROM {t} WHERE {q['all']} AND agency IN (SELECT agency FROM x) GROUP BY ALL ORDER BY 1, 2"""),  # the tie-break by name is new: before, the eighth agency of a tie was any of them
        "timeline": rows(f"""WITH top AS (SELECT complaint_type AS t FROM {t} WHERE {q['all']} GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 5)
            SELECT year_month, CASE WHEN complaint_type IN (SELECT t FROM top) THEN complaint_type ELSE 'Other problems' END, count(*)::INTEGER FROM {t} WHERE {q['all']} GROUP BY ALL ORDER BY 1, 2"""),
        "monthly": rows(f"""WITH months AS (SELECT strftime(d, '%Y-%m') AS ym FROM range(date_trunc('month', CAST({lit(s['start'])} AS DATE)), CAST({lit(end)} AS DATE) + INTERVAL 1 DAY, INTERVAL 1 MONTH) AS t(d)),
            counts AS (SELECT year_month AS ym, count(*)::INTEGER AS n FROM {t} WHERE {q['all']} GROUP BY 1),
            prev AS (SELECT strftime(created_date + INTERVAL 12 MONTH, '%Y-%m') AS ym, count(*)::INTEGER AS p FROM {t} WHERE {q['noDates']}
              AND created_date >= CAST({lit(s['start'])} AS DATE) - INTERVAL 12 MONTH AND {prev_end} AND created_date >= CAST({lit(first)} AS DATE) GROUP BY 1)
            SELECT ym, coalesce(n, 0)::INTEGER, p FROM months LEFT JOIN counts USING (ym) LEFT JOIN prev USING (ym) ORDER BY ym"""),
        "backlog": rows(f"""SELECT agency, any_value(agency_name), count(*)::INTEGER, strftime(min(created_date), '%Y-%m-%d') FROM {t} WHERE {q['late']}
            AND created_date < CAST({lit(s['start'])} AS DATE) AND status IS DISTINCT FROM 'Closed' GROUP BY 1 ORDER BY 3 DESC, 1"""),
        "where": rows(f"""SELECT median(longitude), median(latitude), (SELECT bbl FROM {t} WHERE address_norm = {addr} AND {loaded} AND {LOT_SQL}
            GROUP BY bbl ORDER BY count(*) DESC, max(created_date) DESC, bbl LIMIT 1) FROM {t} WHERE address_norm = {addr} AND {loaded}""")[0],
        "newest": [r[0] for r in rows(f"SELECT unique_key FROM {t} WHERE {q['all']} ORDER BY created_date DESC, unique_key LIMIT 120")],
        "csv": rows(f"SELECT {', '.join(chr(115) + 'trftime(' + c + ', ' + lit('%Y-%m-%dT%H:%M:%S') + ')' if c.endswith('_date') else c for c in CSV)} FROM {t} WHERE {q['all']} ORDER BY created_date, unique_key LIMIT 40"),
    }
    at = new["where"]
    out["shares"] = rows(f"""WITH a AS (SELECT complaint_type AS t, count(*) AS n FROM {t} WHERE {q['only']} GROUP BY 1), ash AS (SELECT t, n / sum(n) OVER () AS a_share FROM a),
        g AS (SELECT geo_kind, complaint_type AS t, sum(n) AS n FROM agg WHERE ((geo_kind = 'cd' AND geo_id = '{at['cd'] or ''}') OR (geo_kind = 'cc' AND geo_id = '{at['cc'] or ''}'))
          AND year_month BETWEEN '{a}' AND '{b}' GROUP BY ALL),
        gs AS (SELECT geo_kind, t, n / sum(n) OVER (PARTITION BY geo_kind) AS g_share FROM g), top AS (SELECT t, a_share FROM ash ORDER BY a_share DESC, t LIMIT 10)
        SELECT top.t, top.a_share, max(g_share) FILTER (WHERE geo_kind = 'cd'), max(g_share) FILTER (WHERE geo_kind = 'cc') FROM top LEFT JOIN gs USING (t) GROUP BY 1, 2 ORDER BY 2 DESC, 1""")
    if new["useLot"]:
        out["lot"] = [rows(f"SELECT address_norm, count(*)::INTEGER FROM {t} WHERE {q['lot']} AND address_norm IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1"),
                      rows(f"SELECT bbl, count(*)::INTEGER FROM {t} WHERE {q['noLot']} AND {LOT_SQL} AND bbl <> {lit(new['useLot'])} GROUP BY 1 ORDER BY 2 DESC, 1")]
    # ZIP, district and borough are what most requests say. When two are as common, DuckDB's mode() may give either.
    for k, col in (("zip", "incident_zip"), ("cd", "cd"), ("cc", "cc"), ("boro", "borough")):
        got = rows(f"SELECT {col}, count(*) n FROM {t} WHERE address_norm = {addr} AND {loaded} AND {col} IS NOT NULL GROUP BY 1 QUALIFY n = max(n) OVER ()")
        if at[k] not in ([g[0] for g in got] or [None]):
            out["where"].append(f"{k}: {at[k]} is not one of {got}")
    return out


def new_shape(n: dict) -> dict:
    """The new numbers, in the order of the old queries' columns."""
    v = lambda rows, *ks: [[r[k] for k in ks] for r in rows]  # noqa: E731
    out = {"kpis": v([n["kpis"]], "n", "open", "med", "avg")[0], "top": v(n["top"], "t", "n", "med"), "descs": v(n["descs"], "d", "n"),
           "agencies": v(n["agencies"], "agency", "agency_name", "n", "open_n", "closed_n", "med", "avg"), "status": v(n["status"], "agency", "status", "n"),
           "timeline": v(n["timeline"], "ym", "t", "n"), "monthly": v(n["monthly"], "ym", "n", "n_prior"), "backlog": v(n["backlog"], "agency", "agency_name", "n", "oldest"),
           "where": v([n["where"]], "lng", "lat", "bbl")[0], "newest": n["newest"], "shares": v(n["shares"], "t", "a", "d", "c"),
           "csv": [[str(r[0]), *r[1:]] for r in n["csv"]]}
    if n["useLot"]:
        out["lot"] = [v(n["lot"]["here"], "a", "n"), v(n["lot"]["otherLots"], "b", "n")]
    return out


def run(job: tuple) -> tuple[int, int, list]:
    root, manifest, now, mixes = job
    w = manifest["window"]
    r = subprocess.run(["node", "--max-old-space-size=4096", str(HERE / "address_new.mjs"), str(root)], capture_output=True, text=True,
                       input=json.dumps({"mixes": mixes, "first": w["start"], "end": w["end"], "newest": w["last_created"], "now": now}))
    if r.returncode:
        raise SystemExit(r.stderr[-3000:])
    con = duckdb.connect(config={"threads": 2})
    names = sorted({m["s"]["addr"] for m in mixes})
    con.execute(f"CREATE TABLE agg AS SELECT * FROM '{root}/nightly/agg.parquet' WHERE geo_kind IN ('cd', 'cc')")
    for geo, pid in {(m["geo"], m["id"]) for m in mixes}:
        # Only the rows any of these mixes can count: the addresses, and every row of a tax lot they are on.
        con.execute(f"""CREATE TABLE "{geo}-{pid}" AS WITH f AS (SELECT * FROM '{root}/nightly/{geo}-{pid}.parquet'), a AS (SELECT unnest(?) AS x)
            SELECT * FROM f WHERE address_norm IN (SELECT x FROM a) OR bbl IN (SELECT bbl FROM f WHERE address_norm IN (SELECT x FROM a) AND {LOT_SQL})""", [names])
    bad, checks = [], 0
    for m, line in zip(mixes, r.stdout.split("\n"), strict=True):
        n = json.loads(line)
        old, new = old_numbers(con, m, n, w), new_shape(n)
        for k in old:
            checks += 1
            if not same(old[k], new[k]):
                bad.append((m, k, old[k], new[k]))
    return len(mixes), checks, bad


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--mixes", type=int, default=2400)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--data", type=Path, default=HERE / ".data")
    a = ap.parse_args()
    files, manifest = get_data(a.data)
    # Both sides ask if a closing date is in the future. Use one "now": when the shared files were made, New York time.
    made = dt.datetime.fromisoformat(files["generated_at"].replace("Z", "+00:00")).astimezone(ZoneInfo("America/New_York")).replace(tzinfo=dt.UTC)
    mixes = make_mixes(a.data, manifest, a.mixes, a.seed)
    size = math.ceil(len(mixes) / a.jobs)
    with cf.ProcessPoolExecutor(a.jobs) as pool:
        got = list(pool.map(run, [(a.data, manifest, int(made.timestamp() * 1000), mixes[i : i + size]) for i in range(0, len(mixes), size)]))
    bad = [b for g in got for b in g[2]]
    for m, k, old, new in bad[:12]:
        print(f"DIFFERENT {k}: {json.dumps(m)}\n   old {str(old)[:400]}\n   new {str(new)[:400]}")
    print(f"{sum(g[0] for g in got)} mixes, {sum(g[1] for g in got)} sets of numbers compared, {len(bad)} different")
    sys.exit(bool(bad))


if __name__ == "__main__":
    main()
