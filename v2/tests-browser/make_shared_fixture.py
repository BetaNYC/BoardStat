"""Rebuild fixture-data/shared/, the explore map's test data (#206): a small, real slice of BetaNYC's
shared 311 files (https://data.beta.nyc/dataset/311), with their own layout and column names.

It keeps Queens Joint Interest Area 480 (LaGuardia Airport) for the last three years, the monthly counts of
the areas around it (split by description, agency and status for it and two neighbors), and the lines of the areas that touch it. Requests from the last, unfinished month
are kept too, because the page has to say that month is not finished. Reads only data.beta.nyc.

Usage: uv run --no-project --with duckdb python make_shared_fixture.py
"""
import json
import urllib.request
from pathlib import Path

import duckdb

BASE = "https://data.beta.nyc/311/"
OUT = Path(__file__).resolve().parent / "fixture-data" / "shared"
CD = 480
KEEP_CDS = {480, 401, 403}  # the district, and two neighbors to shade


def get(path: str) -> bytes:
    with urllib.request.urlopen(BASE + path, timeout=120) as r:
        return r.read()


def save(path: str, body: bytes) -> int:
    f = OUT / path
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_bytes(body)
    return len(body)


def busy(full: dict) -> None:
    """The busiest addresses, by the data server's own rule (datasets/nyc-311/build_year.py): every address with 20 or more
    requests in any one year, with all its requests. Made from the fixture's requests, so the counts match them."""
    db = duckdb.connect()
    clean = r"nullif(upper(trim(regexp_replace(incident_address, '\s+', ' ', 'g'))), '')"
    db.execute(f"""CREATE VIEW req AS SELECT area_borough, {clean} address, round(latitude, 4) latitude, round(longitude, 4) longitude,
        nullif(concat_ws(' and ', intersection_street_1, intersection_street_2), '') corner, created_date, complaint_type, descriptor, agency, status
        FROM read_parquet({[str(OUT / f["path"]) for y in full["years"] for f in y["files"]]})""")
    db.execute("""CREATE TABLE top AS SELECT area_borough, address, latitude, longitude, min(corner) corner FROM
        (SELECT area_borough, address, latitude, longitude, min(corner) corner, year(created_date), count(*) n FROM req GROUP BY ALL) GROUP BY ALL HAVING max(n) >= 20""")
    for y in full["years"]:
        y["busy"] = f"{y['year']}/nyc-311-{y['year']}-busy-addresses.parquet"
        db.execute(f"""COPY (SELECT r.area_borough, r.address, CASE WHEN r.address IS NULL THEN t.corner END corner, r.latitude, r.longitude, strftime(created_date, '%Y-%m') year_month,
            complaint_type, descriptor, agency, status, count(*)::INTEGER n FROM req r JOIN top t ON t.address IS NOT DISTINCT FROM r.address AND t.latitude = r.latitude AND t.longitude = r.longitude
            WHERE year(created_date) = {y["year"]} GROUP BY ALL ORDER BY ALL) TO '{OUT / y["busy"]}' (FORMAT parquet, COMPRESSION zstd)""")
        y["busy_bytes"] = (OUT / y["busy"]).stat().st_size
    full["busy_at_least"] = 20


def main() -> None:
    full = json.loads(get("files.json"))
    db = duckdb.connect()
    years = full["years"][-3:]
    full["areas"].pop("cg")  # Congress: the page has no button for it
    for kind, area in full["areas"].items():
        area["ids"] = {i: a for i, a in area["ids"].items() if (int(i) in KEEP_CDS if kind == "cd" else CD in a["cds"])}
        lines = json.loads(get(area["lines"]))
        lines["features"] = [f for f in lines["features"] if str(f["properties"]["id"]) in area["ids"]]
        save(area["lines"], json.dumps(lines, separators=(",", ":")).encode())
    for y in years:
        y["files"] = [f for f in y["files"] if f["cd"] == CD]
        save(y["files"][0]["path"], get(y["files"][0]["path"]))
        whole = OUT / "whole.parquet"
        whole.write_bytes(get(y["counts"]))
        keep = " OR ".join(
            f"(geo_kind = '{k}' AND CAST(geo_id AS VARCHAR) IN ({', '.join(repr(i) for i in a['ids'])}))" for k, a in full["areas"].items()
        )
        db.execute(
            f"COPY (SELECT * FROM '{whole}' WHERE geo_kind = 'city' OR {keep}) TO '{OUT / y['counts']}' (FORMAT parquet, COMPRESSION zstd)"
        )
        y["counts_bytes"] = (OUT / y["counts"]).stat().st_size
        whole.write_bytes(get(y["details"]))
        db.execute(f"COPY (SELECT * FROM '{whole}' WHERE area_community_district IN {tuple(KEEP_CDS)}) TO '{OUT / y['details']}' (FORMAT parquet, COMPRESSION zstd)")
        y["details_bytes"] = (OUT / y["details"]).stat().st_size
        whole.unlink()
    full["years"] = years
    busy(full)
    save("files.json", json.dumps(full, indent=1).encode())
    print(sum(f.stat().st_size for f in OUT.rglob("*") if f.is_file()), "bytes")


if __name__ == "__main__":
    main()
