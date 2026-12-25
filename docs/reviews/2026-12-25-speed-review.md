# BoardStat Speed, Deploy, and Modularity Review (2026-12-25)

*Review conducted with AI assistance on branch `review/speed-2026-12`. Every timing below is either **measured** (median of 3 runs in Chromium with a single browser at a time; slow phone = 390x844, 1.6 Mbps downlink, 150 ms RTT, 4x CPU slowdown) or explicitly labeled **estimated**.*

---

## Findings & Recommendation

### Recommendation: **Option A — Keep `explore.html`'s plain-ESM / hyparquet core, fix its network waterfalls and tile waste, and retire the legacy DuckDB-WASM pages**

Do **not** rebuild BoardStat in SvelteKit or another framework (Option B). Measured live timings show that the new `explore.html` app is already CPU-light and fast to render: under 4x phone CPU slowdown, JavaScript execution is **0.28–0.70 s**, layout is **0.05–0.11 s**, and main-thread blocking is **0.17–0.48 s** on the front page, single district, neighborhood, and 3D views (1.15–1.24 s on 6-year and whole-borough views). Over **95% of slow-phone wait time is network transfer, serial request waterfalls, and wasted basemap tiles**. A framework rebuild would add bundle weight and risk regressing 92 passing browser tests without reducing Parquet bytes or PMTiles transfers.

The real two-generation problem is that BoardStat still ships **legacy DuckDB-WASM + Observable Plot + `@ui-sdk/web` pages** alongside `explore.html`. On a slow phone, `address.html` downloads **14.88 MB across 248 requests** (`167` CDN library files) and takes **85.6 s** to finish, while keeping a **2.0 GB nightly data build** alive on one office Mac. The right path is Option A: optimize `explore.html` in place, migrate `address.html` and `choose.html` onto `data.beta.nyc/311/` + `hyparquet`, retire `district.html?old=1` and `map.html?old=1` (#223), and move deploys off the single Mac.

### Option A vs. Option B

| Criterion | **Option A (Recommended): Keep & fix `explore.html`, port `address`/`choose`** | **Option B: Full rebuild (e.g., SvelteKit)** |
|---|---|---|
| **Phone speed impact** | **Measured locally:** cuts 2.8–9.1 s (-15% to -27%) on `explore.html` immediately; **estimated** -60 to -70 s on `address.html` once ported from DuckDB-WASM to `hyparquet`; **estimated** -4 to -10 s on repeat visits via `nyc.pmtiles` caching. | **Estimated:** same Parquet + PMTiles transfer floor (~4.3–4.6 MB on a district = ~22 s at 1.6 Mbps), plus framework runtime (~40–100 KB). Would not beat Option A on phone speed. |
| **Engineering effort** | **Low–Medium:** proof patch is ~150 lines across 5 files; deploy workflow ~1 day; porting `address.html`/`choose.html` ~3–5 days. | **High (4–8 weeks):** rewriting 2,145-line `explore.js` + 3D WebGL2 towers + 4 report tabs + 7-viewport CSS + 92 browser tests. |
| **Regression risk** | **Low:** zero build step preserved; all 529 existing tests (154 JS, 283 pipeline, 92 browser) already pass on the proof patch. | **High:** high risk to accessibility, 7-viewport iPhone Duo layout, privacy/hash rules, and CSV/report parity. |

### Ranked Fixes (by Slow-Phone Time Saved)

| Rank | Fix | Slow-phone time saved | Status | Effort | Risk |
|---|---|---|---|---|---|
| **1** | **Port `address.html` (and `choose.html`) from DuckDB-WASM + `@ui-sdk` (14.88 MB / 248 reqs / 85.6 s) to `hyparquet` + `data.beta.nyc/311/`** (`bbl`, `incident_address`, `resolution_description` already exist in the shared Parquet files) and retire `?old=1` (#223). | **~60–70 s** on `address.html` (85.6 s -> ~15–25 s) | **Estimated** | Medium (3–5 d) | Medium (preserve BBL/lot rules & `address.html` layout) |
| **2** | **Add `Cache-Control` for self-hosted basemap (`nyc.pmtiles`, sprites, glyphs) + longer TTL on versioned `?v=` Parquet files.** Live `nyc.pmtiles` currently sends **no `Cache-Control` header**, causing repeat visits to re-fetch **1.07–3.27 MB** (`8.1–18.7 s` on phone). | **~6–14 s** on repeat visits | **Estimated** (header verified via `curl -sI`) | Low (<0.5 d, server config) | Low (use versioned filename or 7-day `max-age`) |
| **3** | **Parallelize `explore.html` boot waterfall, open map directly at target area/3D camera, and lazy-load 121 KB `typechanges-data.js`.** Eliminates serial `files.json` -> `cd.geojson` -> MapLibre -> 4 serial basemap probes -> citywide tiles -> animated `fitBounds` -> data chain. | **2.8–9.1 s** first visit (**-15% to -27%**); cuts up to **3.13 MB / 59 reqs** on desktop 3D | **Measured locally (in this PR)** | Low (done, ~150 LOC) | Low (529/529 tests pass) |
| **4** | **Eliminate `index.html` client-side redirect (`location.replace('explore.html')`)** by serving `explore.html` directly at `/` (keeping `#addr` forwarding via inline snippet or server rule). | **~0.8–1.2 s** on front page | **Estimated** | Low (0.5 d + update 1 test) | Low (verify GoatCounter referrer counting) |
| **5** | **Defer `yearBefore` (prior-year comparison) and split `explore.js` (`2,145` lines) + slim `monthly-counts.parquet` / row-group sizing on `data.beta.nyc`.** Today, opening a 1-year district downloads 2 years of Parquet (`3.04 MB`, `53` range requests) and 6-year downloads `8.33 MB` (`188` requests) across `~20` small column fetches per year. | **~3–8 s** on single district; **~10–20 s** on 6-year view | **Estimated** | Medium (2–4 d, coordinates with `data.beta.nyc`) | Medium (requires shared-dataset layout check) |
| **6** | **Remove unused `@ui-sdk` import map from non-legacy HTML pages** (`stamp_assets.py` injects 10 `@ui-sdk` entries into all 10 pages, though `explore.html`/`about.html` never use them). | **<0.1 s** (cleanliness / HTML bloat) | **Estimated** | Trivial (<0.5 h) | Very low |

### Proof Optimization Built & Measured Locally (Fix #3)

Implemented in `v2/site/` (`explore.html`, `js/data311.js`, `js/map.js`, `js/mapshell.js`, `js/explore.js`) and benchmarked **before vs. after** from identical local static servers sharing an in-memory proxy cache of live NYC `data/basemap/` tiles, through the same 1.6 Mbps / 150 ms / 4x CPU phone throttling proxy (medians of 3 cold visits):

| Page | Phone Before (ready / MB / reqs) | Phone After (ready / MB / reqs) | Phone Delta | Desktop Delta (ready / MB) |
|---|---|---|---|---|
| Front page (`explore.html`) | `16.61 s` / `2.22 MB` / `54` | **`13.84 s`** / `2.20 MB` / `52` | **-2.77 s (-17%)** | `1.14 s` -> **`0.77 s`** (-32%) |
| Single district (`cd=306`) | `31.21 s` / `4.82 MB` / `115` | **`26.42 s`** / `4.46 MB` / `99` | **-4.79 s (-15%)**, -16 reqs | `1.89 s` -> **`1.48 s`** (-22%), `5.23` -> **`4.39 MB`** |
| 3D (`cd=306&3d=1`) | `31.52 s` / `4.86 MB` / `121` | **`26.93 s`** / `4.61 MB` / `101` | **-4.59 s (-15%)**, -20 reqs | `1.99 s` -> **`1.67 s`** (-16%), **`7.82` -> `4.69 MB`** (-40%, -59 reqs) |
| Neighborhood (`BK0102`) | `30.66 s` / `4.91 MB` / `106` | **`24.33 s`** / `4.29 MB` / `87` | **-6.33 s (-21%)**, -19 reqs | `2.03 s` -> **`0.93 s`** (-54%), `6.32` -> **`4.60 MB`** |
| Borough (`brooklyn`) | `33.32 s` / `5.42 MB` / `70` | **`24.23 s`** / `4.89 MB` / `65` | **-9.09 s (-27%)**, -0.53 MB | `1.69 s` -> **`1.02 s`** (-40%) |

*First draft only:* the totals came 3–6 s later on a district and a borough, because the addresses loaded beside them. The second check below fixed that: the totals load first, then the addresses.

### Second Check (same day, by the reviewing thread)

An AI assistant ran the draft beside today's code: same data, 22 links on a computer (1440x900) and a phone size (390x844). It compared the words on the page, the link, the counts, the number of address piles and where the map looks.

Three things were wrong in the first draft. All are fixed in this branch:

1. **3D links lost their turn.** MapLibre faces north again when it opens on an area, so `3d=1` and `bearing=` links opened the wrong way. New test: `test_a_3d_link_keeps_its_tilt_and_turn`.
2. **The totals came later than today.** Now they load first, and the addresses start as soon as they are in.
3. **The "0.3 MB of 1.6 MB" progress was gone** while a linked area opened. It is back.

After the fixes, all 22 links match at both sizes. If the address files fail, both versions show "Try again", and it works. All tests pass (154 JavaScript, 283 pipeline, 93 browser).

| Slow phone, first visit (2 runs each) | Today: totals / all done | Draft: totals / all done |
|---|---|---|
| Front page | 15.0 s / 15.0 s | **13.5 s / 13.5 s** |
| Brooklyn CD 6 | 17.0 s / 30.9 s | 17.2 s / **27.0 s** |
| Brooklyn | 16.8 s / 32.6 s | 15.0 s / **26.4 s** |

So this patch is a modest gain. Bigger ones are still open: the address page (fix 1) and repeat visits (fix 2).

### Deploy Design (Zero Single-Mac Dependency, Keeps `www.beta.nyc/boardstat/`, One-Step Undo)

*Design only — no server, Mac, launchd job, or DNS was touched.*

1. **Site code via GitHub Actions -> DreamPress atomic release swap (~1–2 min merge-to-live, $0 extra hosting):**
   - **PR gate (`ci.yml`):** runs `whats-changed`, `node --test v2/tests-js/`, `v2/pipeline` pytest, and `v2/tests-browser` Playwright + axe + 7-viewport suite.
   - **Deploy (`deploy-site.yml` on `push: master` or `workflow_dispatch`):** runs `whats_changed.py check --release` + `render --check` + `stamp_assets.py`, archives `v2/site/` (excluding `data/`) as a 30-day Actions artifact, and rsyncs via a dedicated GitHub Environment SSH deploy key to `<webroot>/boardstat-releases/<timestamp>-<shortsha>/`.
   - **Atomic cutover keeping `https://www.beta.nyc/boardstat/`:** Keep `data/` (including `basemap/`) in a shared sibling `<webroot>/boardstat-shared/data/` linked into each release (or swap `boardstat-next/` <-> `boardstat/` moving `data/` atomically as `boardstat_nightly.py:438` already does if symlinks are restricted), run an atomic swap, keep the last 5 releases, and smoke-test `explore.html` and `data/basemap/basemap.json`.
   - **One-step undo (`rollback-site.yml`):** `workflow_dispatch` taking `release_id` (default `previous`) executes a single atomic swap over SSH + smoke test in **<15 s** from any browser or phone.
   - **DreamPress cache header rule:** Configure `Cache-Control: public, max-age=604800` (or immutable versioned filenames) on `data/basemap/*` to fix repeat-visit tile re-downloads.
2. **Nightly data job — two-step retirement of the office Mac:**
   - **Short term:** Move `v2/pipeline/boardstat_nightly.py` to GitHub Actions (`nightly-data.yml`, scheduled 09:30 UTC with 1 built-in retry + Discord alert, Socrata/Discord/SSH secrets in GitHub Secrets, monthly 311 cache in GitHub Actions Cache or Cloudflare R2 free tier), keeping the existing atomic `data-next/` <-> `data/` swap (with a 1-step `rollback-data.yml` swap to yesterday's `data-next/`).
   - **Target state:** Once `address.html` and `choose.html` read `data.beta.nyc/311/` and `nyc-311-mcp` switches to `data.beta.nyc/311/`, retire BoardStat's 2.0 GB nightly build completely so only the static basemap (updated a few times a year) lives on DreamPress.
3. **Failure behavior today:** NYC Open Data outages keep yesterday's data live (pre-upload guards abort before swap; `boardstat-freshness.yml` opens an issue after 26 h; the site shows a stale banner after 48 h). A `data.beta.nyc` outage breaks `explore.html` with a reload prompt (no fallback). A missing basemap falls back after 5 s to outlines + notice.

### Modularity Summary

- **Mixed jobs inside BoardStat:** `explore.js` (2,145 lines) mixes routing, Parquet loading, MapLibre layers, 3D towers, shape drawing, CSV export, and HTML rendering for 4 tabs; `district.js` (1,510 lines) mixes DuckDB-WASM queries, Plot charts, and address/lot views; `piles.js` mixes shared agency constants with legacy DuckDB SQL builders; `data311.js` previously pulled 121 KB `typechanges-data.js` just for `nameKey` (fixed in this PR).
- **Duplicated across BetaNYC maps (BoardStat, SLAM, BikeStat, and a sister site):** `betanyc-count.js` (verbatim), `addresssearch.js` (GeoSearch v2), `columns.js`/`towers.js` (WebGL2 3D columns + tags), `shapes.js` + Near Me 1-km privacy rules, `report.js` (`betanyc-data-issue/1`), `whats_changed.py`, and the Python Socrata pacing client.
- **Share vs. keep separate:** Extract tiny, zero-dependency plain-ESM primitives (`@betanyc/geosearch`, `@betanyc/geo-utils`, `@betanyc/columns-3d`, `@betanyc/report-client`, `@betanyc/count`) plus Python `betanyc-soda`. **Do not** force a shared Svelte UI shell or shared basemap module: BoardStat must keep its zero-build simplicity and its strict self-hosted Protomaps / no-Esri contract (`test_no_esri.py`).

### What Was Not Tested

- Real physical mobile hardware or cellular networks (only Chromium DevTools 4x CPU + 1.6 Mbps / 150 ms proxy on macOS).
- Safari / WebKit (iOS Safari, iPhone Duo hardware) and Firefox.
- Human screen-reader testing (VoiceOver / NVDA / TalkBack); only automated `axe-core` and DOM live-region assertions ran.
- Live `district.html?old=1` and `map.html?old=1` timings (legacy redirects kept behind `?old=1`; covered by offline tests).
- Interactive custom-shape drawing, dragging `#bars`, `choose.html` address prefix search, and live DreamPress SSH/Nginx symlink rules (server untouched by rule).

### Future Ideas (Not Committed)

1. Cache PMTiles directory + fetched tile ranges in the browser Cache API keyed by `basemap.json` build version so repeat mobile visits load offline-fast even across strict CDN range caches.
2. Add a service worker or `stale-while-revalidate` cache for finished-year Parquet files (`2020`–`2025` never change) on `data.beta.nyc`.
3. Add an optional URL-level "summary only" mode on very slow links (`navigator.connection.saveData`) that loads monthly totals first and defers per-address dots until tapped.

---

## Contract: What BoardStat Does Today

Every item below must keep working identically under any fix or rebuild. Paths are relative to `v2/`.

### Pages & Navigation
1. **Front page redirect** (`site/index.html:16-20`): Counts the visit via `betanyc-count.js`, then redirects (`location.replace`) to `explore.html` preserving query string and `#hash`, except `#addr` redirects to `choose.html#addr`. **Test:** `tests-browser/test_explore.py::test_the_front_page_opens_the_map`.
2. **Explore map & five-tab shell** (`site/explore.html`, `site/js/explore.js`, `site/js/mapshell.js`, `site/css/explore.css`): Full-window map with one `#2359a8` blue top bar (one row on desktop `>= 768px`, two rows on phone), place name, "All of NYC" reset button (`#all`), five tabs (`Map`, `Changes`, `Response`, `Requests`, `Report`), and an `About` link. **Test:** `tests-browser/test_explore.py::test_every_tab_and_the_monthly_report`, `test_nothing_overlaps`.
3. **Legacy district & map link forwarding** (`site/district.html:8-14`, `site/map.html:7-13`): Saved links to `district.html` and `map.html` redirect to `explore.html` keeping `geo`, `id`, `start`, `end`, `type`, `desc`, `descx`, `agency`, `status` (defaulting `geo=cd` if `id` is set, dropping `addr`, `bbl`, `sort`). `?old=1` keeps the legacy DuckDB-WASM page; `district.html` with `addr=` or `bbl=` stays on the legacy page. **Test:** `tests-browser/test_explore.py::test_saved_links_and_the_district_page_open_this_map`.
4. **Pick from a list (`choose.html`)** (`site/choose.html`, `site/js/index.js`): Step 1 radio group (`cd`, `cc`, `boro`, `addr`); Step 2 grouped `<select>` + interactive MapLibre district boundary map (hover highlights district or borough, click opens district/borough) or 311 address prefix search (`addresses.parquet`, min 4 chars, street normalization, ZIP filtering, Enter opens first match). **Test:** `tests-browser/test_explore.py::test_the_front_page_opens_the_map` (CD dropdown and `#addr` visibility); address prefix lookup and `choose.html` map click: **no test**.
5. **Single-address & tax-lot page (`address.html`)** (`site/address.html`, `site/js/district.js` with `data-mode="address"`): Shows all 311 requests at one exact normalized address (`addr`) or its entire tax lot (`bbl` + `addr`, `#110`); ZIP/CD/CC links, sibling addresses on the same tax lot (up to 8, plus other BBLs recorded for that address), "BetaNYC Boundaries Map" button (`noopener,noreferrer`), At a glance KPIs, Top 10 problems + descriptions, Requests per month (+ name-change markers), Problems over time stacked bar chart, Compare with its districts dot chart, Agency responsiveness table + stacked status bar chart, Still open from before this period, clustered request map, paginated Every request list + CSV download, print summary. **Test:** `tests-browser/test_filter_form.py::test_address_page_runs_the_same_form`, `tests-js/bbl.test.mjs`, `pipeline/tests/test_lot_rule.py`; address charts/timeline/compare/CSV/Boundaries button: **no browser test**.
6. **Legacy district/borough (`district.html?old=1`) and legacy full-page map (`map.html?old=1`)** (`site/district.html`, `site/map.html`, `site/js/district.js`, `site/js/fullmap.js`, `site/js/filterform.js`, `site/js/uisdk.js`): DuckDB-WASM compressed in-memory DB, HTTP Range partial row-group reads, borough slim files (`borough/<slug>.parquet`) with on-demand district detail loading behind buttons, `@ui-sdk/web@0.1.0-beta.14` comboboxes/checkbox/buttons + `@ui-sdk/web/agent` bridge, "Sort suggestions" A-to-Z / Most requests toggle, Observable Plot charts with "Show as table" disclosures, and pile map with flat chips / 3D extrusions / clickable monthly SVG bar chart. **Test:** `tests-browser/test_filter_form.py`, `test_full_map.py`, `test_agent.py`, `test_pickers.py`, `test_name_changes.py`, `tests-js/*`, `pipeline/tests/test_borough_slim_page.py`, `test_filter_form.py`, `test_full_map.py`, `test_range_reads.py`.
7. **Reading pages & tab return** (`site/about.html`, `site/help.html`, `site/glossary.html`, `site/whats-changed.html`, `site/js/about.js`, `site/js/tabs.js`, `site/js/report.js`): Shared blue tabbed bar; `tabs.js` rewrites tab links and `[data-report]` links from `sessionStorage['boardstat-map']` to return to the exact map view left in that tab. `about.html` populates data dates, unlocated counts, and DCP release from `files.json`. `help.html` hosts the "Report a data problem" form (`POST https://www.beta.nyc/wp-json/betanyc-data/v1/report`, honeypot, no contact fields, 201/429/error handling, `from=` handoff stripping `addr`/`bbl`, hidden without JS while keeping `mailto:boardstat@beta.nyc` and GitHub link). `whats-changed.html` is rendered from `WHATS-CHANGED.md` with tag/correction filter checkboxes. **Test:** `tests-browser/test_explore.py::test_about_and_back_to_the_same_map`, `test_the_reading_pages_stay_clear_of_safaris_buttons`, `tests-js/report.test.mjs`, `pipeline/tests/test_report_form.py`, `pipeline/tests/test_whats_changed_page.py`; `about.js` live-date population: **no test**.

### Area Types, Search, Drawing & Near Me (`explore.html`)
8. **Nine area modes** (`site/explore.html:124-135`, `site/js/explore.js:46-57,745-797`): Citywide, Borough (5), Community Board (59 CDs + 12 JIAs), City Council District (51), Neighborhood NTA (262, labeled `Name (Borough)`), NYPD Precinct (78), State Assembly District (65), State Senate District (28), and Custom drawn shape (up to 50 points, touching `<= 4` CDs). Pickable by clicking the map, typing name or numeric ID in `#area` combobox, or keyboard Enter at map center. **Test:** `tests-browser/test_explore.py::test_an_area_by_keyboard`, `test_a_district_by_its_number`, `test_a_drawn_shape_stays_out_until_copied`, `tests-js/explore.test.mjs`.
9. **Address & area search** (`site/js/mapshell.js:211-303`, `site/js/addresssearch.js`, `site/js/explore.js:500-532`): Single search box (`#q`, in `#hello` on mobile/closed panel or `#slot` in open desktop panel) matches CD names locally then queries NYC DCP GeoSearch v2 (`autocomplete` debounced 250 ms, `search` on Enter, `cache: 'no-store'`, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`). Shows pin + closest 311 address within 25 m. **Test:** `tests-browser/test_explore.py::test_a_typed_address_stays_out_until_copied`, `test_a_slow_search_does_not_answer_for_another_area`, `tests-js/explore.test.mjs`.
10. **Near me** (`site/js/mapshell.js:306-441`, `site/js/explore.js:534-576`): Requests `navigator.geolocation.getCurrentPosition` only when tapped (`#near` or `#renear`). Rejects outside NYC, warns if accuracy `> 100 ft`, suppresses 1,000-ft counts if accuracy `> 1,000 ft`, counts 311 requests within 1,000 ft in current area, draws blue dot + optional uncertainty circle. **Test:** `tests-browser/test_explore.py::test_near_me_leaves_no_trace`, `test_near_me_refused`.
11. **Custom shape drawing** (`site/js/explore.js:839-923`, `site/js/shapes.js`): Click/tap map or keyboard pan + "Add a point at the +" (`#pmid`), Undo (`#pundo`), Finish (`#pdone`), Cancel (`#pstop`) / Escape. Ray-casting point-in-polygon over touching CD Parquet files (including `no-district`). **Test:** `tests-browser/test_explore.py::test_a_drawn_shape_stays_out_until_copied`, `tests-js/explore.test.mjs`; interactive click/keyboard drawing UI (`#pmid`/`#pundo`/`#pdone`): **no browser test**.

### Filters, Switches, Layers & Charts (`explore.html`)
12. **Date filters & draggable monthly bar chart** (`site/explore.html:103-118`, `site/js/mapshell.js:158-194,483-529`, `site/js/explore.js:972-1002`): Default last 12 full months (excluding current unfinished month); Start/End Year & Month dropdowns (auto-clamp invalid/inverted ranges with status announcement); exact First/Last day `<input type="date">` when full request rows are loaded; "Last 12 full months" button (`#y12`); draggable monthly bar strip (`#bars`, shown in `#strip` at `>= 1200x700` else inside `#dates`) with striped partial month and dashed name-change lines. **Test:** `tests-browser/test_explore.py::test_exact_days_and_one_agency_by_name`, `test_a_link_with_one_date_means_what_it_means_elsewhere`, `test_old_circles_go_away_while_other_months_load`; dragging `#bars`: **no browser test**.
13. **Problem, description, status & agency filters** (`site/explore.html:137-160`, `site/js/explore.js:925-1017`): Multi-select Problem combobox with removable chips; multi-select Description combobox (cascades from picked problems) + "Leave these descriptions out" (`#descx`); Status dropdown (`Any status`, `Not yet closed`, known statuses); 9 City Agency group checkboxes (`HPD`, `NYPD`, `DSNY`, `DEP`, `DOT`, `DOB`, `DOHMH`, `DPR`, `Other`) with live per-group counts + `All`/`None` buttons + "One agency by name" combobox. On Citywide/Borough, reads `monthly-details.parquet` lazily when `Filter by kind` opens or a fine filter is in the URL. **Test:** `tests-browser/test_explore.py::test_several_problems_descriptions_and_a_status`, `test_the_city_and_a_borough_follow_every_filter`, `test_the_split_counts_wait_until_they_are_wanted`, `test_without_the_split_counts_the_page_says_so`.
14. **Name-change markers** (`site/js/typechanges.js`, `site/js/typechanges-data.js`, `site/js/explore.js:365-372`): Dashed vertical lines on `#bars` and explanation box (`#names`) linking to `help.html#name-changes` whenever a Problem filter is active; notes only, never joins names or changes counts. **Test:** `tests-js/typechanges.test.mjs`, `pipeline/tests/test_type_changes.py`, `tests-browser/test_name_changes.py` (legacy page); markers on `explore.html`: **no browser test**.
15. **Map layers, choropleth, circles, 3D towers & basemap fallback** (`site/js/explore.js:150-221,350-385`, `site/js/columns.js`, `site/js/towers.js`, `site/js/map.js`): Self-hosted Protomaps grayscale street map (`data/basemap/nyc.pmtiles`, Noto Sans glyphs, v4 sprites; falls back to blank style + visible status message on error/timeout; zero Esri/ArcGIS URLs); 5-class blue choropleth fading from z11 to z12.5 (hidden in 3D, black outlines kept); address circles colored by top agency (Okabe-Ito first) with count labels `>= 100` at `z >= 13`; borough map shows busiest addresses (`>= 20`/yr) from `busy-addresses.parquet` with on-demand "Read every request (~N MB)" button; WebGL2 custom layer (`columns.js`) drawing **uncapped** 1-disk-per-request 3D columns at constant screen size with up to 5 clickable top-count tags (`.tag`) and "See big disks" / "See whole towers" toggle (`#tower`). **Test:** `tests-browser/test_explore.py::test_one_disk_is_one_request`, `test_going_3d_shows_the_tallest_column_but_leaves_a_close_look_alone`, `test_3d_has_outlines_and_no_district_blocks`, `test_a_borough_shows_its_busiest_addresses`, `test_a_whole_borough_is_read_only_when_asked`, `pipeline/tests/test_no_esri.py`.
16. **Bottom strip & fold persistence** (`site/explore.html:85-89`, `site/js/mapshell.js:115-133`): Displays total count, YoY change (`▲ up`/`▼ down` when prior year `>= 50` and no City rename break), date range, active filter summary, color/ramp key, 311 caveat, and Hide/Show toggle (`#fold`) persisted in `localStorage['boardstat-strip']`. **Test:** `tests-browser/test_explore.py::test_the_caveat_is_on_the_map_and_every_tab`, `test_nothing_overlaps`; `localStorage` fold persistence: **no test**.
17. **Changes, Response, Requests & Report tabs** (`site/js/explore.js:1400-2100`):
    - **Changes:** YoY change table (area, borough, NYC), Top 10 problems with YoY change, "Is this place different?" share comparison table, "What people described" expandable top-10 descriptions per problem (click filters map).
    - **Response:** Overall, per-agency (`>= 50` reqs), and per-problem (top 15, `>= 50` reqs) "% closed in 14 days" (excluding unfinished month), YoY comparison, median/mean days to close (Closed only, excluding negative/future close dates), still open count, plus background count of older open requests from before `start`.
    - **Requests:** Optional single-address filter (`See each request here`, handles boundary-straddling addresses), Top 15 addresses table, paginated newest-first request list (60 at a time, "Show 60 more") with on-demand `unique_key`, `closed_date`, `resolution_description` (confirms if `> 3 MB`), "Map" jump button per row, and "Download all of them (CSV)" (23 columns + `complaint_type_raw` + `days_to_close`, CSV-injection escaped, capped at 500k rows, confirms `> 10 MB`).
    - **Report:** Toggle between **Monthly report** (City Charter § 1075(d): Month/Year pickers, new vs still-open-from-before counts, top problems, by agency, by agency × status, sortable/paginated tables, "Download both lists (CSV)") and **Yearly report** (fixed last 12 full months vs prior year, biggest risers/fallers, slowest agencies, 5 busiest addresses, non-AI fixed-rules notice).
    - Every table supports click-to-sort columns (persisted per tab) and every tab + Map has Print support (Map captures WebGL canvas into `#paper` on `beforeprint`).
    **Test:** `tests-browser/test_explore.py::test_changes_has_shares_and_descriptions`, `test_every_tab_and_the_monthly_report`, `test_the_csv_has_what_the_city_says_about_each_request`, `test_a_csv_keeps_the_dates_it_was_asked_for`, `test_a_report_on_other_months_than_the_map`, `test_the_map_prints_as_a_picture`; table column sorting & CSV formula-injection escaping: **no browser/unit test**.

### Link Format, Accessibility, Phone Behavior, Credits & Privacy
18. **URL & hash link format** (`site/js/mapshell.js:443-481`, `site/js/explore.js`, `site/js/filterstate.js:61-145`): Query params `geo`, `id`, `start`, `end`, `type`, `desc`, `descx`, `agency`, `status`, `tab`, `report`, `month`, `3d`, `disks` (plus `sort`, `old`, `addr`, `bbl` on legacy pages). Viewport & private/tapped location state goes strictly after `#` (`v=zoom/lat/lon`, `pitch`, `bearing`, `card=311:...|at:...`, `shape=...`). Malformed or XSS-bearing params are ignored/escaped safely. **Test:** `tests-browser/test_explore.py::test_the_link_remembers_the_map_and_a_tapped_spot`, `test_broken_links_still_open_the_map`, `test_words_in_a_link_stay_words`, `tests-js/filterstate.test.mjs`.
19. **Keyboard, screen reader & NYSDS/axe accessibility** (`site/explore.html`, `site/js/explore.js`, `site/css/ui-theme.css`, `site/css/explore.css`): Single live status region `#say` announces each change once when settled (not `#total`); skip link (`#panel` or `#main`) opens options sheet on phone; `inert` applied to background layers when phone sheet is open; Escape closes card -> panel -> search -> drawing; focus preserved across tab/table/report redraws; Enter on map opens nearest pile/area; forced-colors support; `>= 44px` coarse-pointer tap targets; zero `axe-core` violations across flat, 3D, panel, and all four tabs. **Test:** `tests-browser/test_explore.py::test_a_screen_reader_hears_each_change_once`, `test_the_keyboard_never_loses_its_place`, `test_the_skip_link_opens_the_options_on_a_phone`, `test_the_map_and_the_long_list_by_keyboard`, `test_axe`, `test_pickers.py::test_focus_is_visible`, `test_forced_colors`.
20. **Responsive & phone behavior across 7 viewports** (`site/css/explore.css`, `site/css/style.css`): Zero overlap, zero horizontal scroll, and `>= 44px` touch targets at `377x580`, `390x844`, `466x678` (closed iPhone Duo with `--r: 84px` right safe gutter for Safari chrome), `669x820`, `820x1180`, `951x537`, and `1440x900`. Options panel starts closed on phones (`<= 767px`) and closes after tab switch/pick. **Test:** `tests-browser/test_explore.py::test_nothing_overlaps`, `test_the_reading_pages_stay_clear_of_safaris_buttons`, `test_pickers.py::test_phone_width`, `test_full_map.py::test_phone_opens_the_panel_as_a_sheet`.
21. **Data source credits, disclaimers & licenses** (`site/js/explore.js:68-71`, `site/about.html`, `site/glossary.html`, `LICENSE-DATA.md`): Credits NYC Open Data `erm2-nwe9`, DCP boundary releases (`5crt-au7u`, `872g-cjhh`, `9nt8-h7nd`, `y76i-bdw7`, `5yfv-9hkp`, `afns-vxeu`), BetaNYC's shared 311 files, Protomaps © OpenStreetMap (plus Natural Earth & ESA WorldCover 2020 on About), and DCP GeoSearch. Displays "311 counts are reports, not problems. Closed doesn't mean fixed.", "BetaNYC modified this data", "Not an official City report", AI-usage disclosure (`about.html#ai-h`), stale-data banner after 48 hours (`STALE_HOURS`), ODbL 1.0 data license, and MIT code license. **Test:** `tests-browser/test_explore.py::test_the_caveat_is_on_the_map_and_every_tab`, `test_every_tab_and_the_monthly_report`, `pipeline/tests/test_caveat.py`, `test_no_esri.py`, `test_build_fixture.py::test_build_ships_the_data_license`.
22. **Privacy promises & analytics scrubbing** (`site/js/analytics.js`, `site/js/betanyc-count.js`, `site/js/mapshell.js`, `site/js/report.js`): Google tag (`GT-MQ7Q7VP`) never loads on `explore.html` (`boardstatNoGoogle = true`) and never runs off `beta.nyc`; strips params outside `geo, id, start, end`, drops `#hash`, fixes `address.html` title, and restricts custom events to fixed codes. GoatCounter (`betanyc-count.js`) sets no cookies and sends only `host + path` + valid `geo`/`id`. Typed addresses and drawn shapes stay out of URL, storage, and `v=` (within 1 km) until "Copy a link". "Near me" coordinates never leave browser memory. "Report a data problem" strips `addr`/`bbl` from `page_url` and collects no contact fields. **Test:** `tests-browser/test_explore.py::test_a_typed_address_stays_out_until_copied`, `test_a_drawn_shape_stays_out_until_copied`, `test_near_me_leaves_no_trace`, `test_the_visit_counters_never_get_a_spot`, `test_counter.py`, `tests-js/analytics.test.cjs`, `tests-js/betanyc-count.test.cjs`, `tests-js/report.test.mjs`, `pipeline/tests/test_report_form.py`.

---

## Raw Measured Numbers

All measurements were taken on 2026-12-25 with a single Chromium browser running at a time (medians of 3 runs).

### 1. Live Site — Slow Phone (`390x844`, 1.6 Mbps, 150 ms RTT, 4x CPU)

| Page (Live `https://www.beta.nyc/boardstat/...`) | First FCP | First LCP | First Last Byte | Blocked | First MB | Reqs | Repeat LCP | Repeat Last Byte | Repeat MB | Top Hosts (First Visit) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Front page (`/`) | 1.00 s | 14.56 s | 15.34 s | 0.18 s | 2.14 MB | 58 | 1.73 s | 1.38 s | 0.00 MB | `data.beta.nyc` 0.94, `www.beta.nyc` 0.68, `jsdelivr` 0.51 |
| Single district (`explore.html?geo=cd&id=306`) | 1.31 s | 31.00 s | 33.21 s | 0.33 s | 5.43 MB | 116 | 4.20 s | 10.09 s | 1.61 MB | `data.beta.nyc` 3.04, `www.beta.nyc` 1.76, `jsdelivr` 0.51 |
| Neighborhood (`explore.html?geo=nta&id=BK0102`) | 1.84 s | 32.56 s | 33.99 s | 0.61 s | 5.47 MB | 107 | 18.83 s | 18.52 s | 3.25 MB | `data.beta.nyc` 3.20, `www.beta.nyc` 1.75, `jsdelivr` 0.51 |
| Whole borough (`explore.html?geo=boro&id=brooklyn`) | 1.44 s | 33.17 s | 31.67 s | 1.24 s | 5.48 MB | 71 | 5.54 s | 8.05 s | 1.07 MB | `data.beta.nyc` 3.51, `www.beta.nyc` 1.45, `jsdelivr` 0.51 |
| 3D (`explore.html?geo=cd&id=306&3d=1`) | 1.38 s | 33.85 s | 35.87 s | 0.48 s | 5.99 MB | 122 | 4.30 s | 12.87 s | 2.13 MB | `data.beta.nyc` 3.04, `www.beta.nyc` 1.88, `jsdelivr` 0.51 |
| 6-year range (`cd=306&start=2020-01-01&end=2026-12-25`) | 1.39 s | 59.00 s | 57.69 s | 1.15 s | 10.64 MB | 188 | 20.30 s | 18.73 s | 3.27 MB | `data.beta.nyc` 8.33, `www.beta.nyc` 1.87, `jsdelivr` 0.51 |
| One address (`address.html?geo=cd&id=306&addr=191%20UNION%20STREET`) | 1.52 s | 4.55 s | **85.58 s** | 0.11 s | **14.88 MB** | **248** | 0.55 s | 7.00 s | 0.65 MB | `www.beta.nyc` 7.72, `jsdelivr` 6.29, `extensions.duckdb.org` 0.67, `gtm` 0.18 |
| List chooser (`choose.html`) | 1.28 s | 1.28 s | 10.39 s | 0.05 s | 1.47 MB | 36 | 0.28 s | 1.09 s | 0.00 MB | `www.beta.nyc` 0.86, `jsdelivr` 0.41, `gtm` 0.18 |

### 2. Live Site — Desktop (`1440x900`, Unthrottled)

| Page (Live `https://www.beta.nyc/boardstat/...`) | First FCP | First LCP | First Last Byte | Blocked | First MB | Reqs | Repeat LCP | Repeat Last Byte | Repeat MB | Top Hosts (First Visit) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Front page (`/`) | 0.12 s | 1.59 s | 1.61 s | 0.01 s | 3.22 MB | 64 | 0.42 s | 0.56 s | 0.01 MB | `data.beta.nyc` 1.69, `www.beta.nyc` 1.01, `jsdelivr` 0.51 |
| Single district (`geo=cd&id=306`) | 0.17 s | 1.84 s | 1.97 s | 0.00 s | 6.11 MB | 124 | 0.78 s | 1.05 s | 1.88 MB | `data.beta.nyc` 3.04, `www.beta.nyc` 2.50, `jsdelivr` 0.51 |
| Neighborhood (`geo=nta&id=BK0102`) | 0.27 s | 2.03 s | 2.10 s | 0.00 s | 6.18 MB | 123 | 0.77 s | 0.90 s | 2.11 MB | `data.beta.nyc` 3.11, `www.beta.nyc` 2.55, `jsdelivr` 0.51 |
| Whole borough (`geo=boro&id=brooklyn`) | 0.22 s | 1.51 s | 1.62 s | 0.19 s | 5.94 MB | 71 | 0.44 s | 0.73 s | 0.01 MB | `data.beta.nyc` 4.26, `www.beta.nyc` 1.16, `jsdelivr` 0.51 |
| 3D (`geo=cd&id=306&3d=1`) | 0.20 s | 2.22 s | 2.40 s | 0.00 s | 8.55 MB | 175 | 0.72 s | 1.01 s | 2.85 MB | `www.beta.nyc` 5.06, `data.beta.nyc` 3.04, `jsdelivr` 0.51 |
| 6-year range (`cd=306`, 2020–2026) | 0.17 s | 2.06 s | 1.76 s | 0.06 s | 11.13 MB | 195 | 1.12 s | 1.23 s | 2.21 MB | `data.beta.nyc` 8.33, `www.beta.nyc` 2.28, `jsdelivr` 0.51 |
| One address (`address.html`, 191 Union St) | 0.26 s | 0.53 s | 6.15 s | 0.00 s | 14.77 MB | 256 | 0.07 s | 1.25 s | 0.01 MB | `www.beta.nyc` 7.63, `jsdelivr` 6.27, `extensions.duckdb.org` 0.67, `gtm` 0.18 |
| List chooser (`choose.html`) | 0.25 s | 0.25 s | 1.03 s | 0.00 s | 1.54 MB | 36 | 0.05 s | 0.34 s | 0.01 MB | `www.beta.nyc` 0.92, `jsdelivr` 0.41, `gtm` 0.18 |

*Desktop front page is 3.22 MB vs. 2.14 MB on phone because desktop opens `#panel` and `#kinds` by default (`mapshell.js:40`), eagerly fetching `monthly-details.parquet` (~0.75 MB) plus a wider basemap viewport (~0.33 MB).*

### 3. Live Site — Time-Spent Breakdown on Slow Phone (`v2/measure_actions.py breakdown`)

| Live Page (Slow Phone) | First Numbers | Fully Ready | Last Byte | JS Script | Layout + Style | Main-Thread Blocked | JS Heap | Waterfall Finding |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Front page (`/`) | 15.06 s | 15.06 s | 15.04 s | 0.36 s | 0.05 s | 0.17 s | 36.1 MB | Basemap waits until 6.5 s; `monthly-counts` waits until 11.0 s |
| Single district (`cd=306`) | 19.18 s | 33.19 s | 33.15 s | 0.70 s | 0.08 s | 0.33 s | 57.1 MB | Basemap waits until 5.4 s (`32` reqs); `yearBefore` finishes at 33.0 s |
| 3D (`cd=306&3d=1`) | 21.13 s | 35.70 s | 35.64 s | 0.67 s | 0.09 s | 0.43 s | 75.8 MB | Basemap `38` reqs (`www.beta.nyc` 2.50 MB) runs to 24.0 s |
| One address (`address.html`) | 84.81 s | 84.81 s | 84.77 s | 0.50 s* | 0.20 s | 0.08 s | 19.2 MB | `167` CDN files + 7.7 MB Parquet/DuckDB; basemap waits until 74.4 s |

*\*`address.html` runs DuckDB-WASM in a Web Worker, so main-thread `ScriptDuration` only counts UI work; total wait is dominated by 14.88 MB network transfer across 248 requests.*

### 4. Live Site — Five Core Interactive User Actions (`v2/measure_actions.py actions`)

Measured starting from a loaded citywide `explore.html` map (medians of 3 runs):

| Action | Desktop Time | Desktop MB | Desktop Script | Phone Time | Phone MB | Phone Script | Phone Blocked |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1. Pick Brooklyn CD 6 (`geo=cd&id=306`) | 0.77 s | 4.83 MB | 0.08 s | **17.85 s** | 3.13 MB | 0.57 s | 0.15 s |
| 2. Open `Changes` tab | 0.10 s | 0.00 MB | 0.02 s | **0.21 s** | 0.00 MB | 0.08 s | 0.03 s |
| 3. Open `Response` tab (lazy `closed_date` column) | 0.39 s | 1.11 MB | 0.01 s | **5.74 s** | 1.11 MB | 0.09 s | 0.44 s |
| 4. Toggle 3D columns (`#tilt`, includes 0.9 s ease) | 0.96 s | 1.09 MB | 0.12 s | **0.97 s** | 0.31 MB | 0.29 s | 0.01 s |
| 5. Expand Start Year to `2020` (6-year range) | 0.79 s | 4.42 MB | 0.03 s | **28.92 s** | 5.36 MB | 0.24 s | 1.03 s |

### 5. Local Before vs. After Proof Benchmark (`v2/measure_actions.py breakdown`)

Both builds were served from identical localhost servers sharing an in-memory proxy cache of live `www.beta.nyc/boardstat/data/basemap/` ranges and reading live `data.beta.nyc/311/`, routed through the same throttling proxy (`1.6 Mbps / 150 ms / 4x CPU` for phone; unthrottled for desktop; medians of 3 cold visits).

#### Slow Phone (Local Before vs. After)

| Path | Build | FCP | LCP | First Numbers | Fully Ready | Last Byte | Script | Blocked | Total MB | Local (App+Basemap) MB | Reqs |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `explore.html` | Before | 1.21 s | 16.66 s | 16.61 s | 16.61 s | 16.43 s | 0.40 s | 0.20 s | 2.22 MB | 0.76 MB | 54 |
| `explore.html` | **After** | 1.22 s | **14.00 s** | **13.84 s** | **13.84 s** | **14.22 s** | **0.28 s** | 0.22 s | 2.20 MB | 0.74 MB | 52 |
| `explore.html?geo=cd&id=306` | Before | 1.29 s | 28.85 s | 17.55 s | 31.21 s | 31.16 s | 0.67 s | 0.29 s | 4.82 MB | 1.27 MB | 115 |
| `explore.html?geo=cd&id=306` | **After** | 1.22 s | **23.76 s** | 20.73 s | **26.42 s** | **26.27 s** | **0.45 s** | 0.24 s | **4.46 MB** | **0.91 MB** | **99** |
| `explore.html?geo=cd&id=306&3d=1` | Before | 1.21 s | 29.39 s | 18.34 s | 31.52 s | 31.47 s | 0.63 s | 0.33 s | 4.86 MB | 1.30 MB | 121 |
| `explore.html?geo=cd&id=306&3d=1` | **After** | 1.22 s | **24.65 s** | 21.64 s | **26.93 s** | **26.78 s** | **0.58 s** | 0.37 s | **4.61 MB** | **1.05 MB** | **101** |
| `explore.html?geo=nta&id=BK0102` | Before | 1.21 s | 29.19 s | 23.57 s | 30.66 s | 30.65 s | 0.80 s | 0.44 s | 4.91 MB | 1.20 MB | 106 |
| `explore.html?geo=nta&id=BK0102` | **After** | 1.24 s | **22.78 s** | **19.74 s** | **24.33 s** | **24.24 s** | **0.51 s** | 0.44 s | **4.29 MB** | **0.80 MB** | **87** |
| `explore.html?geo=boro&id=brooklyn` | Before | 1.22 s | 33.49 s | 17.81 s | 33.32 s | 32.05 s | 0.67 s | 1.14 s | 5.42 MB | 1.39 MB | 70 |
| `explore.html?geo=boro&id=brooklyn` | **After** | 1.23 s | **24.35 s** | 24.23 s | **24.23 s** | **27.04 s** | **0.30 s** | 1.01 s | **4.89 MB** | **0.86 MB** | **65** |

#### Desktop (Local Before vs. After)

| Path | Build | LCP | Fully Ready | Last Byte | Total MB | Local (App+Basemap) MB | Reqs |
|---|---|---:|---:|---:|---:|---:|---:|
| `explore.html` (shared warm cache) | Before | 1.15 s | 1.14 s | 1.52 s | 3.29 MB | 1.09 MB | 60 |
| `explore.html` (shared warm cache) | **After** | **0.74 s** | **0.77 s** | **0.92 s** | 3.27 MB | 1.07 MB | 58 |
| `explore.html?geo=cd&id=306` | Before | 1.68 s | 1.89 s | 1.88 s | 5.23 MB | 2.45 MB | 124 |
| `explore.html?geo=cd&id=306` | **After** | **1.28 s** | **1.48 s** | **1.41 s** | **4.39 MB** | **0.84 MB** | **99** |
| `explore.html?geo=cd&id=306&3d=1` | Before | 1.79 s | 1.99 s | 1.94 s | 7.82 MB | 5.20 MB | 163 |
| `explore.html?geo=cd&id=306&3d=1` | **After** | **1.44 s** | **1.67 s** | **1.62 s** | **4.69 MB** | **1.14 MB** | **104** |
| `explore.html?geo=nta&id=BK0102` | Before | 1.82 s | 2.03 s | 1.97 s | 6.32 MB | 2.92 MB | 116 |
| `explore.html?geo=nta&id=BK0102` | **After** | **0.77 s** | **0.93 s** | **0.92 s** | **4.60 MB** | **1.11 MB** | **93** |
| `explore.html?geo=boro&id=brooklyn` | Before | 1.08 s | 1.69 s | 1.18 s | 6.01 MB | 1.24 MB | 70 |
| `explore.html?geo=boro&id=brooklyn` | **After** | **1.06 s** | **1.02 s** | 1.18 s | 6.20 MB | 1.43 MB | 79 |
