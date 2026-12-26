"""Rebuild fixture-data/january/ (#228): a new year with only its first two days, to go on top of fixture-data/shared/.
The rows are 2026's own first days, moved up one year. Reads only fixture-data/shared/.

Usage: uv run --no-project --with duckdb python make_january_fixture.py
"""
import json
from pathlib import Path

import duckdb

HERE = Path(__file__).resolve().parent / "fixture-data"
OLD, OUT = HERE / "shared", HERE / "january"
DAYS = 2


def main() -> None:
    full = json.loads((OLD / "files.json").read_text())
    was = full["years"][-1]
    year = json.loads(json.dumps(was).replace("2026/", "2027/").replace("-2026-", "-2027-"))
    was |= {"last_day": "2026-12-31", "finished": True}
    db = duckdb.connect()
    db.execute("SET TimeZone = 'UTC'")

    def save(sql: str, path: str) -> int:
        (OUT / path).parent.mkdir(parents=True, exist_ok=True)
        db.execute(f"COPY ({sql}) TO '{OUT / path}' (FORMAT parquet, COMPRESSION zstd)")
        return (OUT / path).stat().st_size

    f = year["files"][0]
    db.execute(f"""CREATE TABLE r AS SELECT * REPLACE (created_date + INTERVAL 1 YEAR AS created_date, closed_date + INTERVAL 1 YEAR AS closed_date)
        FROM '{OLD / was['files'][0]['path']}' WHERE created_date < TIMESTAMP '2026-01-01' + INTERVAL {DAYS} DAY""")
    f["bytes"], f["rows"] = save("SELECT * FROM r ORDER BY created_date", f["path"]), db.execute("SELECT count(*) FROM r").fetchone()[0]
    month = "strftime(created_date, '%Y-%m') year_month, complaint_type"
    kinds = " UNION ALL ".join(f"SELECT '{k}' geo_kind, CAST({a['column']} AS VARCHAR) geo_id, {month}, count(*)::INTEGER n FROM r WHERE {a['column']} IS NOT NULL GROUP BY ALL"
                               for k, a in full["areas"].items())
    year["counts_bytes"] = save(f"SELECT * FROM ({kinds} UNION ALL SELECT 'city', 'nyc', {month}, count(*)::INTEGER FROM r GROUP BY ALL) ORDER BY ALL", year["counts"])
    year["details_bytes"] = save(f"SELECT area_community_district, {month}, descriptor, agency, status, count(*)::INTEGER n FROM r GROUP BY ALL ORDER BY ALL", year["details"])
    year["busy_bytes"] = save(f"SELECT * REPLACE ('2027-01' AS year_month) FROM '{OLD / was['busy']}' WHERE year_month = '2026-01' LIMIT 3", year["busy"])
    year |= {"year": 2027, "first_day": "2027-01-01", "last_day": f"2027-01-{DAYS:02d}", "finished": False, "total": f["rows"], "unlocated": 0}
    full["years"].append(year)
    full["generated_at"] = f"2027-01-{DAYS + 1:02d}T05:48:07Z"
    (OUT / "files.json").write_text(json.dumps(full, indent=1))
    print(f["rows"], "requests,", sum(x.stat().st_size for x in OUT.rglob("*") if x.is_file()), "bytes")


if __name__ == "__main__":
    main()
