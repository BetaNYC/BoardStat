# Same numbers

These scripts check that a page's new counting gives the same numbers as the counting it replaced, on real data.
They are not part of the test suites: they download about 60 MB of BetaNYC's published files, once.

```sh
cd v2/tests-same
uv run --no-project --with duckdb python address_same.py --mixes 2400
```

`address_same.py` makes random mixes of an address, dates and filters. `address_new.mjs` counts each one with the
address page's own code (`site/js2/address/`), reading the shared 311 files the way the page does. `address_same.py`
counts it again with the SQL the page ran before version 2.0, in DuckDB, on BoardStat's nightly files, and compares.
Run the browser tests once first: they save the libraries both use in `../tests-browser/.vendor/`.
