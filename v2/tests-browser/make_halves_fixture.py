"""The 2024 file of the fixture district, cut into two groups of rows, January to June and July to December, as the real files are cut into groups.
For test_data_faults.py: the address page reads the year before from the second one, and the first one only later.

    uv run --no-project --with pyarrow python v2/tests-browser/make_halves_fixture.py
"""
from datetime import datetime
from pathlib import Path

import pyarrow.compute as pc
import pyarrow.parquet as pq

DATA = Path(__file__).resolve().parent / "fixture-data"
whole = pq.read_table(next((DATA / "shared" / "2024" / "requests").glob("*.parquet"))).sort_by("created_date")
july = pc.sum(pc.less(whole["created_date"], datetime(2024, 7, 1))).as_py()
with pq.ParquetWriter(DATA / "halves-2024.parquet", whole.schema, compression="zstd") as w:
    w.write_table(whole.slice(0, july))
    w.write_table(whole.slice(july))
