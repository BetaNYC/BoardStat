# BoardStat

Live at https://www.beta.nyc/boardstat/. The front page (`site/index.html`) is the
map, the same page as `explore.html` (`stamp_assets.py` makes one from the other); the page
that was there, a list to pick from, is `choose.html` (December 2026). The original BoardStat's files are at the repository root, and
boardstat.beta.nyc, served from `gh-pages`, sends visitors here. In this file,
"BoardStat 2.0" is this rebuild.

BoardStat shows NYC 311 service requests for any community district or
council district: the most common request types, how long they take to close, where
they happen, and how the district compares with its borough and the city. It is
built almost entirely from open-source tools and runs as static files: there is
no server and no database to operate.

Research behind it: *BoardStat 2.0 rebuild scoping, 2026-11-04* (BetaNYC
internal reports, in Noel's private vault).

## Architecture

```
 NYC Open Data (Socrata SODA 2.1, data.cityofnewyork.us)
   ├─ /api/views/<id>.json          metadata: schema check + rowsUpdatedAt
   ├─ /resource/5crt-au7u.geojson   Community Districts (DCP)
   ├─ /resource/872g-cjhh.geojson   City Council Districts (DCP)
   └─ /resource/erm2-nwe9.csv       311 requests, one month per window, paged
                │
                ▼
 v2/pipeline/boardstat_build.py   (Python 3.11+, uv, DuckDB + spatial extension)
   1. schema check (fail loudly)        4. normalize problem names (reviewed CSV)
   2. download boundaries               5. days_to_close + data-quality flags
   3. fetch + cache monthly CSV.gz      6. point-in-polygon: our own cd and cc
                │                       7. write Parquet / GeoJSON / manifest
                ▼
 v2/site/data/   (git-ignored, regenerated)
   manifest.json · boundaries/{cd,cc}.geojson · detail/{cd,cc}/<id>.parquet
   agg/month_type.parquet · addresses.parquet · borough/<slug>.parquet (#151) · build-log.md
                │  plain HTTP, any static host
                ▼
 v2/site/  index.html (the map) + choose.html + the rest (ES modules, no build step)
   hyparquet ── the map and the address page read BetaNYC's shared 311 files, not this
                  build (see "Explore map" and "Address page"); choose.html reads its address list
   DuckDB-WASM ── only the older pages (?old=1, #223): queries ONE district's Parquet file,
                  loading only the dates the view needs (see "Loading only what the view needs")
   MapLibre GL ── self-hosted Protomaps street map, district boundaries, clustered points
   Observable Plot ── monthly line, agency × status, compare chart
   Page features: filters (dates, status incl. "not yet closed", agency, problem,
   description with exclude, address) in groups that open and close, run by an Apply
   button and kept in the URL; at-a-glance numbers with the caveat "311
   counts are reports, not problems. Closed doesn't mean fixed."; top 10
   request types and descriptions; monthly chart; agency responsiveness table; older requests
   still open; map with a key; full-page map; top addresses; compare; request list
   with days open; CSV; print
```

**Full-page map (`site/map.html`, #143), in BetaNYC's shared map layout (#193, #194).**
The district map's "Open full-page map" button opens the map as big as the window, for the
same place (community district, council district or borough), dates and filters.
Everything is in the link (`geo`, `id`, `start`, `end`, `type`, `desc`, `descx`, `agency`,
`status`, the same parameters as `district.html`), so the link can be shared, and "Back to
the district page" (or borough page) carries them back. The layout is the Manhattan POPS
map's and SLAM's map2 (BetaNYC/SLAM#134), from a prototype Noel approved on 2026-11-24:

- **The map fills the window**, with a small white header box top left (the BetaNYC logo,
  "BoardStat · <place> · 311 Requests", and the back link), the self-hosted street map
  (#141) and the place's lines (`placeShapes`, `addBoundaries`).
- **A blue panel on the right** holds the shared filter form, restyled for the panel by
  `css/fullmap.css`, which only `map.html` loads (the form's markup is unchanged). It starts
  open on a wide screen; at 760 px or narrower it is a full-screen sheet behind a "Filters"
  button, and closes after Apply or Reset. "Hide panel »" and "« Filters" hide and bring it
  back; the map resizes into the space.
- **A white stats bar along the bottom** (#194): 311 requests, not yet closed, and
  addresses for the applied filters (the same count as the district page for the same
  link); requests per month stacked by agency color, with months outside the applied dates
  faded; the caveats ("311 counts are reports, not problems. Closed doesn't mean fixed." Not
  an official City report. Data through <date>) and the agency color key. Each month is a
  button (its label gives its total): a click, or Enter, applies that month through the
  form (`form.applyNow`), so the form and the link follow. The chart starts at the first day
  the table holds every request for (the From date, or earlier if it was loaded), since the
  loader loads Closed requests only from the From date. "Hide stats" / "Show stats".
- **Requests piled by address** (`js2/piles.js`, no DOM, tested under Node). DuckDB groups
  the matching requests by `address_norm` (else by point, to 5 decimals, and the address or
  intersection 311 gave) and counts each agency group, so every matching request is
  counted: the old 60,000-most-recent cap is gone. Below zoom 15.5 an address is one
  circle, radius `min(26, 3 + √n)`, colored by its top agency. Zoomed in, each request is a
  chip piled at its address (at most 25, each agency scaled to its share, a small agency
  keeping one chip), with the total on piles of 10 or more. The 3D button tilts the map:
  chips become discs (a `fill-extrusion` layer, at most 50 a column), with the total above
  (`symbol-height-offset`). Zoomed in, only piles near the screen are drawn, so a borough
  stays light. The chip, disc and tilt code is SLAM's `c311Display.js`, ported. Totals need
  the street map's fonts; without the street map there are no labels (the popup still
  gives every total). Colors: HPD, NYPD, DSNY, DEP, DOT, DOB, DOHMH and Parks have their own
  (Okabe-Ito first), every other agency is gray; color is never the only signal.
- **A pile's popup** (click, or Enter on the map for the pile nearest its middle; focus
  moves to its heading): the address, its requests for the filters and how many are not yet
  closed, the top 8 problems, and the latest 12 requests (date, problem and description,
  agency, status, and the agency's `resolution_description`), plus "Open this address in
  BoardStat" (`address.html` with the filters). The resolution text is not in the loaded
  table (a borough page holds every district's rows); the popup reads it for its 12
  requests from the data files (`unique_key IN (...)`, with a created-date range so DuckDB
  skips row groups). The map page's own link still never carries an address.

The district page keeps its clustered map (`js2/requestmap.js`, with its 60,000 cap and map
key); the two pages share `js2/filterstate.js` (`filtersFromParams`, `filtersToParams`) and
`js2/filtersql.js` (`whereSql`), so they count the same requests.

**Same filters on the full-page map (#149).** `map.html` has the district page's
filter form: the same `<form id="filters">` markup (a test keeps `district.html`,
`address.html` and `map.html` identical) run by one module, `js2/filterform.js`
(groups, problem and description chips, Apply, Reset, the "not applied yet" note,
the date-order and problem-name checks, and #142's rule that an Apply with nothing
changed reruns nothing). Each page gives it the lists to offer and what to redraw.
Apply on the map redraws the map and rewrites the link (`history.replaceState`), and
the back link always carries the map's current filters; "Open full-page map" carries
the district page's. That holds for community districts, council districts and
boroughs. The map page's Print summary button is hidden. The address page gets the
shared module for free, with no change in what it does.

**Problem and Description pickers, in the NYSDS look (#187, slice 1).** Problem and
Description are [UI SDK](https://ui-sdk.dev/docs/web-components) comboboxes
(`ui-combobox multiple`): type to narrow the list, pick with the arrow keys and Enter or a
click, and each pick shows as a chip with a "Remove …" button (Backspace in the empty box
removes the last one). Their items are the same DuckDB lists as before (`tableLists`), set
as data (`items`). Description's list is virtualized (UI SDK's documented pattern,
`virtualList` in `js2/filterform.js`): the combobox knows every item, but only the rows near
the scroll position are in the page. "Exclude these descriptions" is a `ui-checkbox`;
Apply and Reset are `ui-button`. Dates, Status and Print stay native.

**Sort suggestions (#199).** A two-way switch above Agency, Problem and Description (native
radios styled as a pill) orders all three lists A to Z (the default; `localeCompare`,
case-insensitive, in `tableLists`) or with the most requests in the applied dates first
(`listOrderSql`). It changes only the lists, at once, without Apply, and is not a filter. The
link carries it: `filtersToParams` writes `sort=count` for Most requests and nothing for A to
Z (`listOrderFromParams`, `setListOrder` in `js2/filterstate.js`), so the full-page map and
its way back keep the choice.
The form still only edits its draft until Apply: it follows `valuechange` (pickers),
`checkedchange` (Exclude) and `action` (Reset). Typed text that was never picked stays in
the box (UI SDK would clear it when focus leaves), so Apply adds it if it names a choice
exactly, or stops and says it names nothing, as before. Chip buttons are named "Remove
problem filter X" or "Remove description filter X", and each chips row "Chosen problems",
"Chosen descriptions" or "Excluded descriptions" (`chipNames`): UI SDK's own "Remove X"
gave two buttons one name when a problem and a description share a name, as 14 do. If UI
SDK does not load, a warning (`#parts-failed`) stays above the status line, even with the
panel closed.

**Agency picks several, and the lists follow each other (#192, slice 2's Agency part).**
Agency is the same `ui-combobox multiple`, with a plain template list like Problem (about
15 to 20 agencies, so no virtualizing). Each item's value is the agency code and its label
the code and name ("NYPD (New York City Police Department)"); typing either picks it, and
chips are named "Remove agency filter NYPD" in a "Chosen agencies" row. The lists cascade:
Problem lists only the chosen agencies' problems, and Description the chosen problems'
and agencies' descriptions (`tableLists`), all of them when nothing is chosen. The form has
two groups, in the order the new map panel uses: "Dates and status" (From, To, and Status,
still one native choice) and "Agency, problem and description". In the filters, `agencies`
is a list compared as a set, like `types`; the link writes it as `agency=DOT|NYPD`, so a
link made before #192 (one `agency=`) opens the same view, and `filtersql.js` uses
`agency IN (...)`. The district page's agency table buttons set a one-agency list
("pressed" when the page shows that agency alone; selecting it again clears it), and
"Older requests still open" sets one agency the same way.

- **One pinned version, one copy of the core.** `js2/vendor-importmap.json` maps the
  `@ui-sdk/web` and `@ui-sdk/core` entries to UI SDK **0.1.0-beta.14**'s plain ES module
  files on jsDelivr; `stamp_assets.py` merges it into each page's import map, and
  `js2/uisdk.js` imports the three parts. Not UI SDK's one-file browser build: that build has
  no agent bridge, and the bridge (`@ui-sdk/web/agent`) finds components through a
  module-level registry in `@ui-sdk/core`, so it must share the page's copy. The default
  look is `@ui-sdk/core@0.1.0-beta.14/dist/web.css`. To upgrade, change the version in both
  files and run `stamp_assets.py`; a test checks every URL names the same exact version.
- **The look.** `css/ui-theme.css` defines a custom NYSDS theme, `betanyc` (the seven
  `--nys-color-theme*` tokens, per NYSDS "Creating a Custom Theme"), in BetaNYC's blues,
  maps UI SDK's `--ui-*` tokens to it, and adds forced-colors rules (web.css has none).
- **Size.** UI SDK adds 121 files, 736 KB, about 211 KB gzip to a form page (measured
  2026-11-22, `test_ui_sdk_download_size`), next to about 9.3 MB gzip of DuckDB-WASM, Plot
  and MapLibre. The agent bridge is not loaded by the page. Not yet measured on a phone.
- **Agents.** `createAgent()` from `@ui-sdk/web/agent` sees Agency, Problem, Description,
  Exclude, Apply and Reset (not the native controls: dates and Status). It does **not** see
  controls inside a closed `<details>` group (UI SDK 0.1.0-beta.14): a step naming one fails
  with "No component … on the page". Since #192 Agency sits in the same group as Problem and
  Description, and on a wide screen every group starts open, so an agent can set all three.
  On a phone a group starts closed unless something in it is set, so an agent there opens
  it first. `tests-browser/test_agent.py` pins both.

**The filter panel opens and closes, on every page** (`setupPanel` in
`js2/filterform.js`; the full-page map hides its whole blue panel instead, #193). A "Hide filters" / "Change filters" button (`#filters-toggle`,
`aria-expanded`) and a one-line summary of the applied filters (`#filters-summary`)
sit just outside the form, so the form's markup stays the same on every page.
Closed, the panel shows only its status line, under the summary.

| Page | Starts | After the form's Apply or Reset |
|---|---|---|
| District, borough, council district, address, wider than 640 px | open (summary hidden) | stays open |
| Same pages, 640 px or narrower | closed | closes, focus on the toggle |
| Full-page map (#193) | its own blue panel: open on a wide screen, a sheet behind "Filters" at 760 px or less | stays open; the sheet closes, focus on "Filters" |

Shortcut buttons elsewhere on a page (an agency, "Show these requests") apply at once
whether the panel is open or closed, update the summary, and never open, close or
move to the panel. On the map, as on the other pages, every group starts open on a wide
screen (`openGroups`), and on a phone only groups with something set.

The map page loads its rows like the district page (`js2/loadplan.js`): a table of
the columns the map and the filters use, in the compressed in-memory database,
Closed requests from the From date on plus every request not yet closed, so a change
of filters reads nothing again and a From date moved earlier appends only what is
missing. It never loads the year before (the map has no year-earlier series). Its columns
add `unique_key` (for a popup's resolution text) and leave out `resolution_description`.

**What the lists offer, on both pages.** A problem, description, agency or status is
listed if it has a request created in the applied dates, or a request not yet closed
(`listScopeSql` in `js2/filterform.js`); rows a page holds for other reasons, like the
year a borough page loads for its year-earlier line, never feed the lists. They are
ordered by requests in the applied dates, then in that scope, then by name, and the
form says so next to the Problem and Agency boxes. Both pages hold every row in that
scope, so they list the same choices in the same order for the same dates, and the
lists are made again whenever the applied dates change. "Closed" is always a status
choice. A status filter from a link is kept only if the data has that status
(`keepKnownStatus`, checked against the data's list, never against the menu); "Closed"
is always kept, since a short period can have no Closed rows loaded, while every other
status is on a request not yet closed, which is always loaded. An applied agency with
no requests in the new dates stays a chip, named by its code.

**Address filter.** It never goes into a link (see the analytics notes below), so
it is never carried between the district page and the map, in either direction, and
the map page cannot set one (it has no address list). Both pages say so. Nothing is
kept in session storage.

**Report a data problem (Help page, `js2/report.js`).** The Help page's "Give feedback"
section has a short form that files a report through BetaNYC's data-issue intake
(betanyc-ai-workspace epic #1594): `POST https://www.beta.nyc/wp-json/betanyc-data/v1/report`,
JSON, with exactly `schema` (`betanyc-data-issue/1`), `tool` (`boardstat`), `kind`
(`problem-report`), `page_url`, `description` (required, 2,000 characters), `record`
(optional, 300) and `website` (a honeypot people leave empty). It asks for no name or
email and sends none, so BetaNYC cannot write back; the page says so and points to the
email button for a reply. The answer decides the message: 201 thanks and clears the
form; 429 says to try again (in about N minutes, from `Retry-After`); anything else, or
no answer, says it did not go through, keeps the text and points to email.
The district, address and full-page map pages link to the form ("Does a number look
wrong? Report a data problem": under the "At a glance" caveat on the district and
address pages, under the data date at the foot of the map). The link hands the page over
explicitly: `help.html?from=<page>&<parameters>#report-h`, where the parameters are the
page's applied place, dates and filters, made by the same `filtersToParams` as its other
links and rewritten whenever they are (`reportLinkHref` in `js2/report.js`; `writeUrl` in
`js2/district.js`, `reportLink` in `js2/address/page.js`, and `writeLinks` in
`js2/fullmap.js`). **The link never carries an address**: `filtersToParams` never writes
`addr`, and `reportLinkHref` keeps only the parameters listed below. Its plain
`href="help.html#report-h"` still works without JavaScript. `page_url` is, in order: the
hand-off, when `from` is exactly `district.html`, `map.html` or `address.html` (anything
else is ignored), built from the site's folder plus that file name and the Help page's
own parameters, without `from`; else the BoardStat page the visitor came from (same
origin, inside the site's folder; a look-alike host never counts); else the Help page
itself. Only the `geo`, `id`, `start`, `end`, `type`, `desc`, `descx`, `agency` and
`status` parameters are kept, so the address page's `addr` (a street address) never
reaches a report; over 500 characters it drops the query string. The form shows the
visitor that address before they send. Without JavaScript the whole form stays hidden
and the email button still works.
From localhost the endpoint answers 403, so a local preview never files anything. The
endpoint must also list `https://www.beta.nyc/boardstat` among its allowed sites before
the form can work on beta.nyc. Tests: `tests-js/report.test.mjs` (a fake `fetch`, never
the network) and `pipeline/tests/test_report_form.py` (the page's markup).

## How to run

From the repository root (needs [uv](https://docs.astral.sh/uv/) and network
access to data.cityofnewyork.us):

```sh
# Required: a Socrata app token (sent as X-App-Token). Never commit it.
# Without it, or with it empty, the build stops before contacting the portal.
export SOCRATA_APP_TOKEN="$(security find-generic-password -s boardstat-socrata-app-token -w)"
#   (or set it in your Claude Code env)

uv run v2/pipeline/boardstat_build.py --start 2026-01-01 --out v2/site/data
#   default --start is 2020-01-01 (fixed; the full history), --end is today.
#   The full history is about 23 million rows: the first download takes 1 to 2.5
#   hours, so pass a later --start for a quick local build.
#   A --start before 2020-01-01 fails: 2010-2019 is a separate city dataset (#108).
#   --refresh-all ignores the download cache

bash v2/pipeline/basemap_build.sh
#   street map: cuts NYC out of a Protomaps daily build into v2/site/data/basemap/
#   (about 240 MB; needs the pmtiles CLI: brew install pmtiles). Optional: without
#   it the map shows district outlines on a blank background.

python3 v2/serve.py
#   then open http://localhost:8000/   (add --bind 0.0.0.0 to reach it from other devices)
#   Use this, not `python3 -m http.server`: the street map needs HTTP range requests.
```

### Get the pages ready

These steps change files on your computer only. They send nothing.

```sh
python3 v2/whats_changed.py check WHATS-CHANGED.md --release
#   fails while WHATS-CHANGED.md has an "## Unreleased:" entry. Before uploading, change that
#   heading to today's date (same title), rebuild the page with the next command,
#   and merge that change, so the page never says "Not released yet" about something live.
python3 v2/whats_changed.py render WHATS-CHANGED.md --format fragment \
  --into v2/site/whats-changed.html --site-prefix v2/site/ --repo-url https://github.com/BetaNYC/BoardStat
#   the What's changed page (site/whats-changed.html) is built from WHATS-CHANGED.md at the
#   top of the repository. CI (.github/workflows/whats-changed.yml) fails if it is stale.
python3 v2/stamp_assets.py
#   adds ?v=<hash> to CSS/JS links, writes an import map and asks ahead for the code each page
#   starts with, and makes index.html from explore.html. beta.nyc tells browsers to keep .js/.css for
#   120 days, so without this visitors keep old code. A test fails if it was not run.
```

### Put it on the live site

> ⚠️ **`send` and `undo` change https://www.beta.nyc/boardstat/ right away, for everyone.** Merging does
> not publish; this does. Get a yes first. They are not part of building or testing a page.

One script does all of it, on the office Mac, because the key is only there (access notes: the workspace's
`team/engineering/hosting/README.md`). Use a clean checkout of merged `master`, not the one the nightly job runs from.
On the office Mac that is `~/Code/BoardStat-release`.
It needs Homebrew's `python3` and `rsync` first in the PATH: with Apple's own ones it stops with an error and sends nothing
(`export PATH=/opt/homebrew/bin:$PATH`).

```sh
python3 v2/release.py look           # what would change. Sends nothing. Run it as often as you like
python3 v2/release.py send           # saves the live pages, shows what changes, asks, sends, checks the live site
python3 v2/release.py undo           # puts the last saved version back. Also asks first
python3 v2/release.py saved          # lists the saved versions
python3 v2/release.py undo NAME      # puts that one back: a saved version, a folder, a .tar.gz, a tag or a commit
python3 v2/release.py check          # is the live site exactly this checkout's pages?
```

- **How long:** less than a minute, plus your own look. A change of one word goes live as fast as a big one, and no
  City server is asked for anything.
- **What stops it:** changes that are not committed, a checkout that is not merged `master`, an "Unreleased" entry in
  `WHATS-CHANGED.md`, a What's changed page or version stamps that are out of date, a failing JavaScript test, or a live
  site it cannot save. Then nothing is sent.
- **What it sends:** only committed files, scripts and styles first and pages last, so no page asks for a file that is not
  there yet. Never `data/`: the nightly job owns it, and can run at the same time. It deletes nothing.
- **What it checks after:** every file on the live site against what was sent, that the nightly data is there and not older,
  and the street map. If something is wrong it says so, with the one command that undoes it. It ends with a list of pages to
  open yourself.
- **Saved versions** are in `~/Backups/BetaNYC/boardstat-site/` on that Mac, one folder for each `send` and `undo`. Undoing twice
  goes forward again. Versions 1.0 and 1.1 are saved as `site.tar.gz` files; `undo path/to/site.tar.gz` puts one back.
  The nightly data works with every version since 1.0, so an undo keeps today's data.
  That folder may be on another drive: `rsync` uses only the Mac's own disk, and Python copies from there and back.
- **Someone who is on the site during a `send` or `undo`** is safe between 1.1 and 2.0: 2.0's scripts are in `js2/`, 1.1's stay in `js/`, and
  nothing is deleted on the server, so each page gets its own (`tests-browser/test_old_pages.py`; never put a file in `js/` again).
  Between two versions of 2.x a page can get a script of the other. The server says a page is good for 0 seconds and a script for 120
  days, so the next load of the page is right, but the wrong script could stay. The map and the address page then say "This page did
  not open", with a button that gets every script again.
- **`version.txt`** says which version is live. Version 1.x had no such file, so `undo` writes one that says what was put back.
- **Without the script:** the pages are plain files. The same three steps by hand are: copy the live folder without `data/`
  somewhere safe, `rsync` `v2/site/` without `data/` and `*.html`, then `rsync` the `*.html` files.

`pipeline/tests/test_release.py` runs all of this on folders on one computer. No test reaches the live server.

Data files keep the same names on every rebuild and beta.nyc sends no cache rule
for them, so the site adds the build time to every data link (`?v=generated_at`,
see `dataUrl()` in `site/js2/lib.js`). A new build is never mixed with old files.

## Nightly refresh (#107)

The city changes old 311 rows every night (a request closes, a status changes),
so the nightly job picks up **changed** rows as well as new ones.
`pipeline/boardstat_nightly.py`:

1. Asks the portal for every row whose `:updated_at` (a Socrata system field,
   https://dev.socrata.com/docs/system-fields) is newer than the last run, from
   a **fixed start, 2020-01-01**, through today. The start never rolls forward,
   so the history only grows. `--start DATE` changes it (a date before 2020
   fails loudly); `--years N` gives the old rolling window, for tests.
2. Patches those rows into the cached month files, replacing by `unique_key`.
   A changed row in a month with no cached file counts as **new** only if that
   month is newer than every cached month (a new month starting). An older
   missing month is a backfill, so its rows are left out of `changes.json` and
   logged as `month_backfill`; the build downloads that month whole.
3. Saves the night's diff (`pipeline/.cache/nightly/diffs/*.parquet`: new or
   updated, old and new status).
4. On Sundays, compares each cached month's row count with the city's and moves
   mismatched months to `pipeline/.cache/nightly/stale-months/`, so the build
   downloads them again (`:updated_at` cannot show a row the city deleted).
5. Runs the normal build into `v2/data-nightly/` and writes `changes.json`:
   new, updated and newly closed requests since the last publish, citywide and
   per district. The site shows it as "What changed since …".
   The build checks its own per-borough files (#151) before it writes the
   manifest: see "Borough file check" below.
6. `--publish`: uploads to `data-next/` on beta.nyc, then swaps it with `data/`
   in one step (the street map folder moves across). It refuses to publish if
   total requests fell by more than 5%, or one month or one community district with
   1,000 or more requests fell by more than 20% (#228). It compares with the last
   build that went live, kept in the state file. (It is written down before the swap too: after a night that stopped
   half way, the next one asks the site which build is live.) A build that was refused, or was cut off on
   its way, changes nothing there. The first night with a state file from before 2.0 compares
   with the build on the disk; without its month file, only the total and the districts. The build also stops when a month that is over has no rows. If the City
   really removed requests, run it once by hand with `--accept-smaller`. Last, it checks the live manifest.
7. `--notify CHANNEL`: posts failures and warnings (nothing moved for 2 runs,
   a spike over 200,000 rows, count mismatches) to Discord through Rosie, the
   BetaNYC bot (`scripts/discord_rosie_post.py` in the BetaNYC AI workspace).
   With `--publish` too, a **failure** goes to the `#ops-alerts` forum instead, on a
   Mac where that is switched on (`scripts/ops_alert.sh` in that workspace): one
   line when it breaks, tagging Noel, and one when it works again. If that is off
   or does not work, the failure goes to CHANNEL as before.
   "Nothing moved" means the city's newest `:updated_at` did not advance and
   no row was new or different. The row count alone can't tell: the watermark
   is kept to the second, so each night re-fetches the city's last batch.

8. `--history-cache DIR` (`nightly.sh` passes it when
   `~/Backups/BetaNYC/nyc-open-data/311/cache` exists): on Sundays, after
   publishing, asks whether the City changed the 2010–2019 data (`76ig-c548`)
   since the one-time download (#166). One metadata call. If it changed, or the
   call fails, Rosie posts an untagged warning with the refresh steps; the
   night still counts as a success. `--check-history yes|no` forces it on or off.
9. `--skip-if-published-today` (launchd passes it): exits quietly if a run
   already published today (New York date). launchd starts the job at 5:30 AM
   and again at 8:30 AM, so the 8:30 run is a retry for a morning NYC Open
   Data was down (429/503 on 2026-11-08 and 11-09) and can never publish
   twice. If the retry fails too, its post says "FAILED again (try 2 today)".

State (the `:updated_at` watermark, the last publish, and today's try count)
is in `pipeline/.cache/nightly/state.json`.

**Where it runs:** the office Mac mini, as a launchd job, outside Claude Code.
It runs the code in this checkout, so keep the checkout on `master`.

```sh
# one time: secrets go in the login Keychain, never a file
security add-generic-password -U -s boardstat-socrata-app-token -a boardstat -w   # prompts (required)
security add-generic-password -U -s boardstat-rosie-discord-token -a boardstat -w # prompts (Rosie's DISCORD_TOKEN)

bash v2/pipeline/launchd/install.sh ops-website   # 5:30 AM nightly, 8:30 AM retry; alerts to #ops-website
launchctl kickstart gui/$(id -u)/nyc.betanyc.boardstat-nightly   # run now (skips if today already published)
tail -f ~/Library/Logs/boardstat-nightly/$(date +%F).log         # watch it
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/nyc.betanyc.boardstat-nightly.plist  # stop it
```

Run it by hand without publishing: `uv run v2/pipeline/boardstat_nightly.py`
(export `SOCRATA_APP_TOKEN` first, as under "How to run").

**The app token is required.** If `nightly.sh` cannot read the Keychain item
`boardstat-socrata-app-token` (missing, empty, or the login Keychain locked), it
leaves `SOCRATA_APP_TOKEN` unset and writes a `STOP:` line to the night's log.
The nightly then stops before any network call and reports the failure like any
other: exit 2, and a FAILED post to #ops-website tagging Noel. It never runs
without the token. Rosie's `DISCORD_TOKEN` comes from the same Keychain, so if the
whole Keychain is locked the post cannot go out (the log says `notify_unavailable`);
the GitHub freshness check below then opens an issue once the data is 26 hours old.

### Borough file check (#151)

The per-borough files (`borough/<slug>.parquet`) are a second copy of what the
district files hold, so the build checks every night that the two agree before it
writes the manifest (`check_borough_files` in `boardstat_build.py`). For each
borough it reads the new borough file back from disk and the borough's district
files (`cd // 100`, Joint Interest Areas included), also from disk, and compares:

- the row count;
- an order-independent content hash: the sum of DuckDB's `hash()` of every row over
  the nine columns both have (`BOROUGH_SLIM_COLUMNS`). A dropped, extra, duplicated
  or changed row changes the count or the hash;
- the row count the manifest will list (`borough_files.files[slug].rows`).

It reads only those columns, once per file: 0.3 seconds for all 22.7 million located
requests on office-mac (2026-11-13). It logs
`{"event": "borough_check", "result": "ok", "boroughs": 5, "rows": …, "elapsed_s": …}`.

**When it fires**, the build raises an error that names the borough and both numbers
("Borough file check: Brooklyn's borough file has … rows but its district files
have …. Not publishing."). The nightly stops there: `run()` never reaches the upload,
and `main()` posts the error to #ops-website through Rosie as a failure, tagging Noel
(#138). The site keeps yesterday's data, all of it (the upload swaps the whole
`data/` folder at once, so nothing half-new goes live). What to do:

1. Read the night's log (`~/Library/Logs/boardstat-nightly/<date>.log`): the
   `failed` line carries the message.
2. Run the build again by hand (`launchctl kickstart gui/$(id -u)/nyc.betanyc.boardstat-nightly`;
   it publishes if it passes). A one-off disk or write problem passes on the rerun.
3. If it fires again, do not publish around it: the borough and district files
   disagree for a reason in the code or the data. Open an issue with the message and
   the log; the site stays on the last good data meanwhile.

### One-time backfill to January 2020 (#108)

Moving the start from 2023-11 to 2020-01 adds 46 months (about 12 million rows).
Download them **by hand, once, before the nightly job runs the new code.** If the
job meets those months first, it downloads them inside the 5:30 run (1 to 2.5
hours), and the site's "What changed" line would be wrong for that night. (The
`month_backfill` guard above keeps those rows out of `changes.json`, but the
manual run also keeps the long download out of the live job.)

On the office Mac, in the live checkout, after the PR is merged:

```sh
cd /Volumes/Home_Remote/noneck_remote/Code/BoardStat
tail -3 ~/Library/Logs/boardstat-nightly/$(date +%F).log      # wait for today's "done" first

# 1. Pause the nightly job.
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/nyc.betanyc.boardstat-nightly.plist

# 2. Get the new code.
git switch master && git pull

# 3. Backfill: fills v2/pipeline/.cache/311 with 2020-01 to 2023-10. 1 to 2.5 hours.
#    The output folder is a scratch build; the nightly job writes its own.
export SOCRATA_APP_TOKEN="$(security find-generic-password -s boardstat-socrata-app-token -w)"
/usr/bin/time -l uv run v2/pipeline/boardstat_build.py --start 2020-01-01 --out v2/data-backfill
#    Check: requests per year roughly match the city's (2020 2.94M, 2021 3.22M,
#    2022 3.17M, 2023 3.22M, minus requests with no location), and the council
#    agreement in v2/data-backfill/build-log.md is lower before 2024 (old lines).
#    complaint_type_map.csv gains new unreviewed names: commit it on a branch.

# 4. One nightly run without publishing: changes.json should show a normal night,
#    not millions of "new" requests.
uv run v2/pipeline/boardstat_nightly.py --check-counts yes
python3 -c "import json; print(json.load(open('v2/data-nightly/changes.json'))['city'])"

# 5. Upload the new site code (it also works with the old 3-year data).
python3 v2/release.py send   # see "Put it on the live site", above

# 6. Turn the job back on. The next 5:30 run publishes 2020 onward.
bash v2/pipeline/launchd/install.sh ops-website
```

The build uses up to 8 GB of memory (`BOARDSTAT_DUCKDB_MEMORY` changes that) and
spills to `v2/pipeline/.cache/duckdb-tmp/` beyond it. A 2-month test build
(2020-01 and 2020-02, 368,393 rows) peaked at 1.9 GB.

Requests to NYC Open Data are paced: at least 2 seconds between requests, doubled after
each HTTP 429 (up to 60 seconds) and halved again after each success. A `Retry-After`
header is honored. Socrata publishes no request-rate number
(https://dev.socrata.com/docs/app-tokens), so these come from our own logs.
`BOARDSTAT_SODA_MIN_INTERVAL` and `BOARDSTAT_SODA_MAX_INTERVAL` (seconds) change them.
The Sunday count check asks one grouped question per year (four per year if the portal
finds a year too heavy) instead of one per month.

### The 2010–2019 history, fetched once (#162)

The City keeps 2010–2019 in its own dataset, `76ig-c548` (22,613,917 rows; the rows last
changed on 2025-12-24). `fetch-history` downloads it into a month cache and **publishes
nothing**: the site still starts at 2020-01-01, and a `--start` before 2020 is still refused
until the rest of #108 is done. It uses the same `Soda` client, pacing, retries and month
files (`76ig-c548_<start>_<end>.csv.gz` plus `.json`) as the build, the same 21 columns
(`FIELDS_311`), and it needs the app token.

```sh
export SOCRATA_APP_TOKEN="$(security find-generic-password -s boardstat-socrata-app-token -w)"
# 120 months, 1.8 GB; the first pull took 1 h 44 min (2026-11-15). Keep it outside the
# repo and outside the nightly's cache.
uv run v2/pipeline/boardstat_build.py fetch-history --cache ~/Backups/BetaNYC/nyc-open-data/311/cache
#   --start / --end narrow it (2010-01-01 to 2019-12-31 only).

# Has the City changed the old rows since the pull? Exit 0 = no, 3 = yes.
uv run v2/pipeline/boardstat_build.py check-history --cache ~/Backups/BetaNYC/nyc-open-data/311/cache
```

- **Resumable.** A rerun downloads only the months that are missing.
- **Refetches only on change.** The cache keeps `76ig-c548_state.json` with the dataset's
  `rowsUpdatedAt` at the time of the pull. If the live value differs, the next
  `fetch-history` moves every cached month into `superseded/<old rowsUpdatedAt>/` (never
  deletes) and downloads them again. Without a state file it compares with 2025-12-24.
- **Consistent.** If `rowsUpdatedAt` moves during the pull, the run stops; run it again.
- **Checked weekly by the nightly** (#166): see item 8 under "Nightly refresh". When it
  posts that the City changed the rows, run `fetch-history` as above, then rebuild the
  Parquet files (`scripts/build_311_archive.py` in that folder) and copy the folder to
  BetaNAS (append-only, never `--delete`).
- It does not touch the nightly job, so the job does not need pausing. Keep it outside
  the job's 5:30 run (and the 8:xx retry) anyway, so the two do not share the portal.

On office-mac the result lives in `~/Backups/BetaNYC/nyc-open-data/311/`: the month cache,
one Parquet file per year (2010 onward; 2020 onward copied from the nightly's cache),
`311.duckdb` with a `requests_all` view, the City's two data dictionaries, and a
`README.md` with row counts and the checks that were run. It is not in any repo.

### Loading only what the view needs (#108)

With six years of data, the largest district (Council District 11, about one
million requests) would take about 700 MB of browser memory if loaded whole. So
the district pages (and, before 2.0, the address page) load only:

- every request **not yet Closed**, of any age (the "Still open from before this
  period" panel and the "not yet closed" filter need them all), and
- **Closed** requests from 12 months before the From date on (the "same month a
  year earlier" line needs that year).

Moving the From date earlier reloads; a status filter other than Closed never
needs to. The page opens on `manifest.window.default_start`: **the last 12 full
months plus the current month**, so a link without dates shows about a year. The
date pickers still reach back to 2020-01-01. Only the columns the page shows are
kept in memory; the CSV download reads every column straight from the file.

To make that cheap, `boardstat_build.py` writes each detail file with the Closed
requests first, in `created_date` order, then every not-yet-Closed request at the
end, with an `is_closed` column, in 50,000-row groups. So the rows a view needs
are one run of row groups that ends at the end of the file. A file built before
this change has no `default_start` in its manifest; the page then loads it whole,
as before.

Measured on 2026-11-06 for Council District 11 (DuckDB-WASM 1.32.0 in headless
Chromium, `duckdb_memory()`, table memory). The 2020+ file is synthetic: today's
real rows plus shifted copies to fill 2020-01 to 2023-10 (1,020,624 rows, 30 MB).

| Case | Rows in memory | Memory |
|---|---:|---:|
| Before: today's 3 years, whole file | 461,073 | 317 MB |
| Before: 2020 onward, whole file | 1,020,624 | 694 MB |
| **After: default view (Nov 2025 on)** | 347,922 | **115 MB** |
| After: From date moved to June 2021 | 985,457 | 330 MB |

Numbers on the page matched a whole-file count exactly in every case checked.

### What a browser downloads

DuckDB-WASM 1.32.0 defaults `forceFullHTTPReads` to **true**
(`lib/src/io/web_filesystem.cc` in duckdb-wasm: `force_full_http_reads.value_or(true)`),
so it fetched every registered file whole. `lib.js` now opens the database with
`{ filesystem: { forceFullHTTPReads: false } }`. DuckDB then checks with
`HEAD` + `Range: bytes=0-` (beta.nyc and `v2/serve.py` both answer `206`) and
reads only the footer and the row groups a query needs. A server without range
support still works: `allowFullHTTPReads` stays on, so it falls back to one GET.

Its read-ahead grows each read ×4, from 16 KB up to 16 MB. A run of row groups
that ends at the end of the file therefore costs little more than the run, which
is why open requests now sit last. Reading the run in the middle of a file
overshoots by up to 16 MB.

Measured on 2026-11-06, Council District 11 (the largest), real 2020+ data
(`data-backfill`, 940,801 rows, 28.1 MB file), headless Chromium, bytes counted
at a local server that answers ranges. "Page data" is every file under `data/`.

| Case | Page data | CC 11 file | Compare panel (`agg`) | Table memory |
|---|---:|---:|---:|---:|
| Before (whole-file reads) | 30.0 MB | 28.1 MB | 1.57 MB | 113 MB |
| **After: default view** | **13.8 MB** | **12.8 MB** | 0.71 MB | 112 MB |
| After, file still in the old open-first layout | 19.6 MB | 18.6 MB | 0.71 MB | 112 MB |
| After: link opened at 2020-01-01 | 30.9 MB | 29.9 MB | 0.71 MB | 299 MB |
| After: default, then From moved to June 2021 | +28.6 MB | +28.6 MB | — | 292 MB |

The CSV download now fetches 0.7 MB more instead of nothing (it reads the long
text columns from the file). The tradeoff: before, the whole file was already
in the browser, so moving the From date back cost no download; now it costs
about one more file's worth. If that proves common, split files by year.

## Name-change markers (#108, #111; plan step 1)

The City renames, splits and retires 311 complaint types in waves (HPD in March 2014,
DSNY in September 2021, DEP in July 2026). BoardStat treats each name as its own
Problem, so a rename looks like requests falling to zero. Step 1 only **marks** the
month; it joins no names and changes no count. Joining checked names is step 2 (its own
PR, not started).

- **The list:** `pipeline/type_changes.csv`, one row per start or stop: `level` (`type`
  for a Problem, `detail` for a Problem Detail), `agency`, `complaint_type`, `descriptor`,
  `month` (YYYY-MM), `event` (`started` = first month used, `stopped` = last month used)
  and `requests` (under that name over its whole life). Rows with 100+ requests only,
  minus the timeline's `may be data start-up` (names that "start" in 2010) and
  `too recent to tell` (stops from September 2026 on) rows. 1,808 rows, 827 from 2020 on.
- **Source:** `timeline.csv` from BetaNYC's 311 name-timeline analysis (workspace
  `people/noel/work/2026-12-16-311-timeline-2010-2026/`, not in this repository; file dated
  2026-12-16, sha256 `54792d94f506…`), built from local monthly counts of NYC Open Data
  311 Service Requests (`76ig-c548` and `erm2-nwe9`, published by OTI), requests created
  through 2026-11-14. The start and stop months come from counting. AI assistants helped
  with the analysis; staff have not reviewed every row.
- **Making it:** `cd v2/pipeline && uv run python type_changes.py build <path to timeline.csv>`
  re-makes the CSV and `site/js2/typechanges-data.js` (the rows from 2020 on, the months
  BoardStat holds). After a hand edit to the CSV (for example deleting a row a reviewer
  found wrong), `uv run python type_changes.py js` re-makes the JS module;
  `tests/test_type_changes.py` fails while the two differ. Standard library only; it never
  calls NYC Open Data. `complaint_type_map.csv` is read, never written.
- **On the page** (`site/js2/typechanges.js`, no DOM, tested under Node): when the page is
  filtered to one or more Problems, Requests per month draws a dashed line at each month a
  matching name was first or last used ("Name change", or "Jul 2026: name change" on the
  one-line-per-year chart), and lists the changes under the chart with a "See what
  changed" link to `help.html#name-changes`. A Problem matches by the same case- and
  space-blind key the build groups spellings by (`type_key`), so markers attach to the
  displayed name. A Problem Detail change is marked only when the page is filtered to that
  description; an agency filter keeps only its agencies' changes. With no Problem filter
  nothing is marked, and the list (about 15 KB gzip) is not downloaded.
- **Not yet:** the full-page map's stats bar has no markers.
- Tests: `tests-js/typechanges.test.mjs`, `pipeline/tests/test_type_changes.py`,
  `tests-browser/test_name_changes.py` (the fixture's DEP Water System chart marks July 2026).

## Whole-borough view (#144)

`district.html?geo=boro&id=<slug>` (and `map.html` with the same parameters)
shows a whole borough with the same panels, map, list and filters as a district.
Slugs: `manhattan`, `bronx`, `brooklyn`, `queens`, `staten-island`
(`js2/place.js`). The list page (`choose.html`) has a "A whole borough" choice; every community
district page links to its borough with the current filters.

**What it counts.** A borough is every community district file whose number
starts with the borough's digit, Joint Interest Areas included (Brooklyn:
301–318, 355, 356). That is the rule the pipeline already uses for the
`borough` rows of `agg/month_type.parquet` (`cd // 100`), so the page and the
Compare panel agree: verified exactly for all five boroughs against `agg`, and
for filtered views against DuckDB in Python (2026-11-13). Requests with no
usable location are in no district file and so on no borough page; the page
states how many of those the city's own records assign to the borough.
Council districts are never used, because they cross borough lines.

**How it reads the data (no pipeline change).** Since #151 a borough page draws its charts from a per-borough slim file instead, and reads the district files as below only for the map, the list, addresses and an address filter (see "Borough pages from per-borough slim files"). The page registers each
district file and reads them as one table with
`read_parquet(['d-301.parquet', ...])`
([DuckDB: reading multiple files](https://duckdb.org/docs/stable/data/multiple_files/overview)).
Range loading works per file, as on a district page. A single prebuilt
borough file was measured too (a scratch Brooklyn file built from the same
rows, same sort and row groups) and downloaded the same bytes in the same
time, so the pipeline writes nothing new.

**Two-step load on borough pages (#144 follow-up, `js2/loadplan.js`).** A
borough page first loads the Closed requests from the From date on (plus every
request not yet Closed, as before) and draws every panel; Requests per month
shows "This period" with the note "Loading the same months a year earlier…"
(its legend shows only "This period" until then, so nothing moves when the gray
line arrives; a screen-reader live region says once when it has). Then it loads
the 12 months before the From date in the background, one district file at a
time, appends them to the table, and draws only Requests per month again. Each
file remembers how far back it is loaded, so no row is loaded twice; Apply, Reset
and a From date moved earlier wait for at most the file being read, then load
only what is still missing, and the background redraw is skipped while such a
load runs (its own redraw follows).

If the background load fails, the page says so under the chart, leaves the
year-earlier line out, and registers again the files the error names (a failed
range read can leave DuckDB-WASM 1.32.0 serving a bad read-ahead buffer; seen as
"TProtocolException: Invalid data" on the retry). Only those: re-registering a
file that had been read without trouble made its next read fail with "Failed
to open file". The next Apply or Reset that
changes the page tries again, as does reloading the page. If the first load
fails, on any page, the status line says so and Apply tries again; the first
load that works then finishes the page's setup (filter lists, and the address
page's ZIP and district links). If the query engine itself does not start, the
status line says to reload.

**A tab left open across the nightly build.** The build replaces the files in
place, so rows appended after it would come from a different build than the rest.
Before anything is appended (the background load, or a From date moved earlier),
the page reads `manifest.json` again; if `generated_at` changed, it adds nothing
and asks the reader to reload. Limit: the check only sees the manifest, so it
misses a rebuild whose data files changed before its manifest did. On beta.nyc
the nightly job swaps the whole `data/` folder with a few `mv` commands
(`publish()` in `boardstat_nightly.py`), so that window is a moment; on a
machine serving the build folder directly (as `serve.py` does from
`data-nightly`), the build writes the district files minutes before
`manifest.json`. Nothing guards that window.

**Memory.** The table lives in an in-memory database stored compressed
(`ATTACH ':memory:' AS boardstat (COMPRESS true)`, then `USE boardstat`;
[DuckDB ATTACH options](https://duckdb.org/docs/1.4/sql/statements/attach)).
Loads read up to five district files per statement. Before this, Brooklyn from
2020 (6.9 million requests) never finished loading: DuckDB-WASM ran out of
memory ("File 'd-317.parquet' too small to be a Parquet file") and the page
stayed on "Loading…". It now loads in 17 s on a local server, with 6,862,161
requests matching. One statement per file was 2 s slower than five files per
statement, and every file in one statement still ran out of memory.

The second step costs extra bytes. It starts mid-file, and DuckDB-WASM's
read-ahead grows fourfold on each contiguous read up to 16 MB
(`lib/include/duckdb/web/io/readahead_buffer.h` in duckdb-wasm 1.32.0), so it
runs on to the end of each file and fetches the first step's bytes again, with
the unselected columns. Two steps cost about the one-step bytes plus the first
step's. That is worth it for a borough and not for a district, so district
and council district pages keep the one-step load (`TWO_STEP` in
`district.js`). Any page now appends only the missing older rows when the From
date moves earlier, instead of reloading the whole table.

Measured 2026-11-13, default view (Nov 2025 on), cold browser, headless
Chromium, 2020+ nightly data, bytes counted at a local range-answering server;
"50 Mbps" paces that server to 50 Mbit/s shared across connections. "Drawn" is
every panel drawn; "Year earlier" is when the year-earlier series appears.
"Before" is commit 6e4e6e6 (one step, uncompressed).

| Page | Load | Page data | Rows loaded | DuckDB memory | Drawn (local / 50 Mbps) | Year earlier (50 Mbps) |
|---|---|---:|---:|---:|---:|---:|
| Brooklyn CD 6 | before | 7.8 MB | 119,332 | 38 MB | 3.2 s / 4.6 s | 4.6 s |
| Brooklyn CD 6 | one step, compressed | 7.8 MB | 119,332 | 7 MB | 2.6 s / 4.5 s | 4.5 s |
| Staten Island | before | 18.3 MB | 301,898 | 103 MB | 3.2 s / 7.4 s | 7.4 s |
| Staten Island | two steps, compressed | 17 + 6 = 23.1 MB | 228,896, then 301,898 | 33, then 35 MB | 3.1 s / 6.8 s | 8.4 s |
| **Brooklyn** | before | 133.4 MB | 2,364,674 | 768 MB | 7.0 s / 36.6 s | 36.6 s |
| **Brooklyn** | **two steps, compressed** | **89 + 93 = 181.9 MB** | **1,317,062, then 2,364,674** | **about 80, then 142 MB** | **6.1 s / 26.4 s** | **50.4 s** |
| Brooklyn, one prebuilt file | before | 132.9 MB | 2,364,674 | 760 MB | 6.6 s / — | — |

The first step alone, run as a query, reads 89 MB for Brooklyn; the page-level
counts include the first background file. Totals (1,246,567 for Brooklyn,
160,915 for Staten Island) and every year-earlier value are the same as before.

So Brooklyn draws about 10 s sooner and the year-earlier line arrives about 14 s
later, for 48 MB more. Other ways to make Brooklyn faster: open borough pages
with a shorter default period, or have the pipeline write per-borough summaries
for the charts and read detail only for the list and map (a layout with the
previous year in its own files would also remove the re-fetch).

## Borough pages from per-borough slim files (#151)

A whole borough was too heavy for a phone: on Noel's iPhone, Brooklyn loaded once,
then the tab kept dying and reloading (iOS ends a tab that uses too much memory). In
Playwright WebKit with iPhone 13 emulation it peaked at about 1.6 GB. Since #151 the
nightly build writes one small file per borough and the borough page draws from it.

**The files.** `data/borough/<slug>.parquet`, one per borough (slugs as in
`js2/place.js`), written by `boardstat_build.py` (`BOROUGH_SLIM_COLUMNS`): every
located request in the borough, the same rows as its district files (`cd // 100`,
Joint Interest Areas included), with nine columns: `created_date, complaint_type,
descriptor, agency, agency_name, status, days_to_close, year_month, is_closed`. Same
order and 50,000-row groups as the district files (Closed first, then open, by
created date), so the page range-loads them the same way. The manifest lists them
under a new key, `borough_files` (`columns`, and per slug `file` and `rows`), and in
`files` with their sizes. New files and a new key only: the district files, `agg`,
`addresses.parquet` and every existing manifest key are unchanged (nyc-311-mcp
reads them).

| Borough | Rows (2020 on) | File |
|---|---:|---:|
| Manhattan | 4,579,637 | 44.3 MB |
| Bronx | 4,856,874 | 44.4 MB |
| Brooklyn | 6,862,161 | 65.3 MB |
| Queens | 5,441,368 | 52.6 MB |
| Staten Island | 948,993 | 9.6 MB |

**Nightly cost** (measured 2026-11-13 on office-mac against the nightly's own district
files, 22.7 million located requests): writing the five files takes about 7 seconds,
and they add 216 MB to the build folder and to each night's upload.

**Why rows and not a cube of counts.** The page's medians (time to close, per
problem, per agency) cannot be added up from counts, and the filters combine freely
(dates to the day, problems, descriptions with exclude, agency, status, "not yet
closed"). A cube at that grain would be nearly as many rows as the requests
themselves, and medians would still need either an approximation (a sketch or a
histogram, so numbers that differ from today's) or the rows. So the file keeps the
rows and drops the columns the charts never read (addresses, coordinates, the long
text fields). The page then runs exactly the SQL it ran before, on a table a few
times smaller, and every number is the same.

**What the page does.** If `manifest.borough_files` lists the borough with every
column the page needs (`slimFileFor` in `js2/place.js`), the page loads that file as
`req` (the same two steps as before: the From date on, then the year before in the
background) and draws every chart and table from it. The map, the request list and
the addresses with the most requests need columns the slim file does not have, so
on a borough page they wait behind **Show the map**, **Show the addresses** and the
list's own **Show the list of requests**. Opening one loads the district files as a
second table, `rows`, through the same loader (`js2/loadplan.js`, from the From date
on), and every opened panel then follows the filters. An address filter needs
`rows` for every panel; the page loads it and says so in a note under the filters.
If the manifest has no `borough_files` (a build from before #151), the page loads
the district files as before. District and council district pages, and the
full-page map, are unchanged.

**Measured 2026-11-13** (same data for before and after; before is 881cdcf). WebKit:
Playwright WebKit 27.2, iPhone 13 emulation, peak memory of the WebContent process
(a desktop stand-in for what iOS counts, not the phone itself), local server.
Chromium: 390 px wide, server paced to 50 Mbit/s. "First draw" is every chart and
table drawn; "complete" adds the year-earlier line.

| Page | Before: first draw | Before: complete | After: first draw | After: complete |
|---|---|---|---|---|
| Brooklyn, WebKit | 10.1 s, 1.43 GB | 16.4 s, 1.56 GB, 183 MB | 3.5 s, 0.92 GB | 4.3 s, 0.98 GB, 48 MB |
| Staten Island, WebKit | 5.1 s, 1.06 GB | 5.7 s, 1.08 GB, 23 MB | 2.3 s, 0.70 GB | 2.3 s, 0.70 GB, 6.5 MB |
| CD 306, WebKit (unchanged) | 2.9 s, 0.99 GB | 7.9 MB | 2.9 s, 1.00 GB | 7.9 MB |
| Brooklyn, 50 Mbit/s | 25.7 s, 90 MB | 48.9 s, 182 MB | 8.5 s, 24 MB | 14.5 s, 48 MB |
| Staten Island, 50 Mbit/s | 6.6 s, 17 MB | 8.3 s, 23 MB | 2.5 s, 3.7 MB | 3.2 s, 6.4 MB |
| CD 306, 50 Mbit/s (unchanged) | 5.5 s, 7.8 MB | — | 5.0 s, 7.8 MB | — |

Brooklyn with **Show the map** pressed after the first draw: 4.5 s more locally
(peak 1.47 GB in WebKit, 138 MB in all) and 23 s more at 50 Mbit/s. That is about
what the whole page cost before, so a phone may still struggle with Brooklyn's map;
the charts no longer depend on it.

**Same numbers.** Every chart, table and filter list was compared, page against
page, between 881cdcf and this version on seven borough views (all five boroughs;
the default view, 2020 on, a status, an agency with "not yet closed", a problem in
2024, excluded descriptions): identical. In Python, each slim file holds exactly
the rows of its borough's district files (row count and a hash over every slim
column), and the default view's count, open count, median and average match.

**Deploy order.** 1. Merge to master. 2. Update the nightly clone
(`/Volumes/Home_Remote/noneck_remote/Code/BoardStat`, `git pull`) so the 5:30 AM job
runs the new `boardstat_build.py`. 3. Wait for the next 5:30 AM run: it writes and
publishes `borough/*.parquet` and the new manifest key in the same upload as
everything else. Until then the live manifest has no `borough_files`, and the new
site code loads borough pages the old way, so the site can go up before or after
that run. Rolling back the site code alone is safe too; the extra files are ignored.

## Address page (2.0, #228)

`address.html` shows every 311 request at one address, or on its whole tax lot. Until version 2.0 it ran on
DuckDB-WASM and UI SDK: 15 MB and 82 seconds to the first number on a slow phone. Now it reads the same shared
311 files as the map, with the same small reader. The numbers, words, links and look are the same.

| File | What it does |
|---|---|
| `js2/address/page.js` | Connects the parts: what loads when, the link, Apply, the CSV |
| `js2/address/rows.js` | Reads the address's requests |
| `js2/address/count.js` | Every number. No page and no network in it |
| `js2/address/panels.js`, `js2/address/charts.js` | Draw the tables, links and list; the four charts |
| `js2/ui/pickers.js`, `css/pickers.css` | The form's own parts, under UI SDK's element names, so the form's markup, `filterform.js` and `ui-theme.css` are one copy for every page |

- **Finding an address.** The files have one group of rows for each neighborhood and half year. The page reads the
  address column of the groups with the chosen dates (0.05 MB each), finds the ones that have this address, and reads the
  other columns only there. For older years it looks at the street column first, a fifth of the size: an address always ends
  with its street when the City filled in the street, and the file's index says if any row lacks one.
- **The order.** The chosen dates' own requests come first, so every number at the top is there early. Then, one at a time:
  the charts' code, where each request is, the year before with older open requests, the tax lot, the two districts to
  compare with, the map, and last the choices for the filter lists. A part that does not load says so in its own section and has
  a "Try again" button.
- **What still comes from the nightly build:** `changes.json` ("What changed since …"), and `manifest.json` for the
  second the newest request was made. The page works without both. `choose.html` still needs `manifest.json`, the
  boundaries and `addresses.parquet`, its list of addresses, which it now reads a small part at a time (`js2/addresslist.js`).
- **Same numbers.** `tests-same/address_same.py` compares the page's counting with the SQL it replaced, on real data. On
  2026-12-25: 2,400 random mixes of address, dates and filters, 30,323 sets of numbers, none different.
- **Two differences, on purpose.** "Days open" is counted to when the shared files were made, about five hours before the
  nightly build. And with Status set to "Not yet closed" and an early From date, the old page left closed requests out of
  "Compare with its districts" and of the filter lists; now they are in, as the page's own words say.

**What stays in the browser** (`js2/data/parts.js`; the map too). Each part of a data file a page read is kept in the browser's
Cache Storage until the files are made again the next night, so a second visit downloads almost nothing. The browser's
own cache does not do that: Chrome keeps one part of a file at a time, and Safari and Firefox keep none. The name of what is
kept says which file and which bytes, never an address.

**The street map** (`keptStreets` in `js2/map.js`) is kept the same way, with its letters, under the day it was built
(`built` in `basemap.json`). The server sends `nyc.pmtiles` and the letters with no rule for how long to keep them, and this needs
no server setting. `basemap.json` is asked for on every visit, so after `basemap_build.sh` and an upload of `data/basemap/`
everybody gets the new streets at their next visit. After someone taps "Near me", that page keeps no more streets.
A rule on the server would help the first look at each file too, but only a little. It would take one of these, by someone with the
server: a `Cache-Control` for `data/basemap/` in the host's settings, or the street map under a new name for each build
(`nyc-20261103.pmtiles`), put there by hand once for each build, with its name in `basemap.json`.

## Explore map (#206)

`site/explore.html` is one map for every kind of area: Citywide, Borough, Community Board, City
Council District, Neighborhood (NTA), NYPD Precinct, Assembly District, Senate District, and a shape
someone draws. "Open full-page map" and saved `map.html`
links open it (`fullMapLink` in `js2/filterstate.js`). `map.html?…&old=1` still opens the earlier map.
Saved links to `district.html` open it too (a small script in that page), except with an address filter. `district.html?…&old=1`
still opens the district page.

- **Files.** `explore.html` has the page. `js2/explore.js` only starts it. The code sits in small files, by job:

  | Folder | What it does | Start here |
  |---|---|---|
  | `js2/state/` | What is picked: area, dates, filters, the link. | `state.js` holds `view`, the one thing every part shares. |
  | `js2/data/` | Reads the 311 files and keeps them in the browser. | `../data311.js` lists what the pages may use. |
  | `js2/layers/` | What is on the map: areas, circles, 3D columns, the spot you typed. | `map.js` makes the map. |
  | `js2/ui/` | What is around the map: panel, card, strip, filters, dates. | `shell.js` runs the shape of the page. |
  | `js2/tabs/` | Changes, Response, Requests, Report. | `page.js` opens a tab. |
  | `js2/address/` | The address page. | `page.js` |
  | `js2/core/` | Shared by BetaNYC's maps. **Not changed here** (see below). | `CORE.json` |

  The looks are in `css/map/`, one file for each part of the screen. **Their order in `explore.html` counts:** a later file
  wins over an earlier one.

  `js2/load.js` says what to read for a view, and `js2/render.js` draws it. The rest comes from the modules the other
  pages use: `map.js` (street map), `piles.js` (agency groups, circles), `shapes.js`, `addresssearch.js`,
  `filterstate.js`, `typechanges.js`, `place.js`, `report.js`.
- **The shared core.** `js2/core/` and `js2/betanyc-count.js` are copies from
  [BikeStat's `map-core/`](https://github.com/BetaNYC/bikestat/tree/main/map-core): 3D columns, tilt, "Near me",
  shapes, reports and the visit counter. To change one, change it there. Then copy it here, from a clone of that repo, and
  run `stamp_assets.py`:

  ```bash
  node map-core/sync_core.mjs <commit> <this repo> --to v2/site/js2/core --put betanyc-count.js=v2/site/js2/betanyc-count.js
  ```

  `js2/core/CORE.json` says which commit is here. `tests-js/core.test.mjs` fails if a copied file was changed by hand.
  Two parts are not used: `packed.js` and the core's own file loader. BoardStat reads small pieces of
  Parquet files, which they do not do. BoardStat also keeps its own rounding for circles and its own number tags on towers.
- **Data.** Not the nightly build in `site/data/`, but BetaNYC's shared 311 files,
  `https://data.beta.nyc/311/files.json`: one Parquet file for each community district and year, with
  the area ids already in it, and monthly counts for every kind of area. They are made again every night
  from the same City dataset, 2020 to today ([what is in them](https://data.beta.nyc/dataset/311)).
  Read with [hyparquet](https://github.com/hyparam/hyparquet) (25 KB with its one unpacker) instead of DuckDB-WASM (7.7 MB).
  A link that starts before 2020 says so.
- **Totals or every request.** The city and the boroughs show totals, from the monthly counts. Description, status and
  agency are not in those, so for them the page reads `details`: the same counts split finer, for each community
  district, about 0.4 MB a year. It reads them when one of those filters is on, or when "Filter by kind" is open
  (`loadSplit` in `data/split.js`, `splitCounts` in `state/count.js`). Until the data server makes these files, the page says
  that those filters need a smaller area. Every smaller area loads its requests, for the months picked, and then what it takes to count the year before.
- **A whole borough.** Its map draws `busy`: every address with 20 or more requests in any one year, and all its
  requests, counted (`loadBusy`; about 1 MB for Brooklyn and a year). So the count at a dot is right for any dates and
  filters, but quieter addresses are not drawn, and the page says so. Until the data server makes these files, a borough
  has totals only. Response, the request list, Report and exact days need every request: "Read every request" loads them
  (`view.deep`), about 30 MB for Brooklyn and two years, 5 seconds and about 1 GB of memory on a desktop.
  Phones should pick a smaller area, and the page says that too.
- **The rest of a request.** The list shows the 311 number, the closing date and what the agency wrote. Those columns are
  read only for the parts of the files the 60 requests on screen are in (`cells`). The CSV reads 23 of the City's columns.
- **The total comes first (2.0, #228).** It needs only the monthly counts of the one area that is picked, or of the city: 0.1 MB. It is on the
  screen before the map is (`firstTotal` in `ui/total.js`), with its change from the year before. The counts of the other
  areas come last, for the shades. The map does not wait for its streets (`style.load`, not `load`).
- **Slow phones.** `data/parquet.js` reads a file's index, then only the months, neighborhoods and columns the screen
  needs, and keeps them while the area stays picked. The total comes first (from the counts), then the map,
  then the change from the year before. Closing dates load only for the Response and Report tabs. A bar shows
  how much is in, and the page asks before anything over 10 MB (`BIG`; today only the monthly report, for the
  biggest districts). Measured 2026-12-24 at 9 Mbps with the processor slowed 4 times: State Senate District 11
  went from 41 MB and 44 seconds to 11 MB and 15 seconds, and the longest freeze from 1.4 seconds to 0.2.
- **Never a wrong number (2.0, #228).** The files are made again every night, while pages stay open.
  - *One build only.* Every part of a file must come from a file as big as the list says, and with the same version tag as the
    parts before it (`check` in `data/parts.js`). A page open for 5 minutes asks for the list again before it reads more
    (`checkFiles` in `data/list.js`). If the files are new, nothing is mixed: the page says so, with a link to reload.
  - *What is kept is checked too.* Parts kept in the browser carry the version tag of the file they are from. On the next visit the page
    asks once for each file which version is on the server (a HEAD request: no data), and reads again what does not match
    (`current` in `data/parts.js`). **One gap is left:** during an upload, a file that is new, has the same size as the old one, and is
    the first the page reads, is taken for the old one until the page loads again. The page cannot see it, because `files.json` has no
    version tag for each file. It ends if the data server puts the build in the files' names, or each file's ETag in `files.json`.
  - *The last choice wins.* On the address page every answer asks if its choice is still the newest (`turn`), and nothing is drawn,
    paged or saved until the numbers of that choice are in (`drawn`, `sorted`). A CSV is of what was on the page at the click. On
    the map, a tab someone picked while the page was opening stays (`ui.taps`).
  - *When it cannot open at all.* Without the map's code, the list of files or the districts' lines, the map page is one sentence and "Try
    again", with nothing on it that would do nothing (`noData` in `ui/dom.js`).
  - *Older years come quietly.* When an address page is done, it reads the older years, half a year at a time, newest first, so an earlier
    From date is quick (`olderYears` in `address/page.js`). It starts nothing new once someone picks something else, and is off when the
    browser is asked to save data. The Changes tab does not wait for the year before's requests: the monthly counts have the same numbers.
  - *One rule for closing dates.* A closing date after the files were made cannot be right, and counts nowhere (`madeAt` in
    `data/list.js`). It is New York's clock, as the City writes its dates.
  - *While it loads, and when it fails.* The last choice's numbers, bars and circles go away at once (`blank` in `ui/total.js`;
    `old` in `address/page.js`). A slow answer for an older pick is dropped (`view.turn`).
  - *Before the map's code is in.* A pick made then is shown at once and carried out when the map is there (`early` in `load.js`, `mapThere`
    in `layers/map.js`; `setArea` and `refresh` ask).
  - *What is missing is said.* A year or month the files leave out, or an area with fewer requests than its monthly counts say,
    gets a line on the page (`gaps` in `load.js`, `hole` in `data/list.js`, `yearWithout` in `data/counts.js`: a year that is not over can
    have no file for a district in its first days, so there the monthly counts of that district decide). On 2026-12-25 the counts and the
    request files agreed to the last request, for every kind of area.
- **The link.** The words `district.html` uses mean the same here: `geo`, `id`, `start`, `end`, `type`,
  `desc`, `descx`, `agency`, `status`. `geo` also takes `nta`, `pp`, `ad`, `ss` and `draw`; `agency` also takes
  `Other` (every agency without a color) and `none`. `tab`, `report`, `month`, `3d` and `disks` are the
  page's own. What says where someone is looking goes **after the #**, which browsers never send to a
  server: `v` (zoom/lat/lon), `pitch`, `bearing`, `card` (the open card), `only` (the one address the Requests tab
  shows) and `shape`.
- **Back and Forward (#235).** Each tab, one address's own requests, and the monthly or yearly report are a step in the
  browser's history (`step` in `ui/steps.js`; `setTab` calls it). Moving the map, a filter, an area or a card is not: it changes the link of
  the step it is on (`url` in `state/url.js`). To add a view that Back should leave, call `step()` before anything
  changes. Going back reads the step's link again. What the link leaves out (a typed address, a drawn shape, the
  map's place near them) comes from this page's memory; the browser's history gets only a number. After a reload that
  memory is gone, and the link alone decides. A link to one address does not say how many requests there are across the district line. One address's list always opens in its community
  district, even after someone read a whole borough, because a link never starts a download that big.
- **Privacy.** A spot someone taps on the map may be in the link, address and all. An address someone types and
  a shape someone draws stay out until they press "Copy a link". From the moment someone starts to look up an
  address, draw a shape or use Near me, `v`, `card` and `only` stay out of the address bar and the browser's history for the rest of the visit (`hush` in
  `state/url.js`, where every write to the bar, the history and `sessionStorage` gets its link from `barLink`), also for an address they only tap: names and distances cannot always tell the two apart. The card and the Requests tab say so.
  `sessionStorage` keeps one word, yes, so this outlives a reload or a look at About; closing the tab ends it. "Near me" asks for a location only when
  tapped; the spot is never in the link, in storage, or in a request our code makes, and `v` stays out while
  the map is within a kilometer of it. Google's tag does not run on this page (`boardstatNoGoogle` in
  `analytics.js`), because its "history event" page views would send the address bar and cannot be turned
  off from code. GoatCounter counts the visit, with the district only.
- **3D.** One disk is one request, with no limit. Columns keep one size on the screen at every zoom
  (`core/columns.js`, a MapLibre custom layer; `layers/columns.js` gives it the requests). They open as whole towers:
  every disk squeezed alike until the tallest fits. "See big disks" stops the squeeze (`disks=1` in the link).
  Districts are never shaded or raised in 3D: they get outlines only, black in 3D and flat, because white got lost
  in the white roads. Lines get thinner from far away, neighborhoods most, so they don't run together on a phone.
- **One blue bar.** The place's name and the tabs sit in one bar, `#2359a8`, the same as SLAM's: one row on a computer,
  two on a phone. It is only CSS (`css/map/bar.css`; `.tabbed` in `css/style.css` for the reading pages).
  The name is plain text, because it is a label, not a menu. Map options stays white.
- **About.** `about.html` is its own page, with a table of contents that also leads to Help, the report form,
  Glossary and What's changed. The dates of the data are said once, under the title (`about.js`). Every section ends
  with a link back to "On this page", which stays beside the text on a wide, tall screen and is left out of print. Say a thing once on this page. Those four reading pages have the map's tabs. The tabs go back
  to the map as it was left (`tabs.js`): the map keeps its own address in `sessionStorage` when it closes, for that
  browser tab only. The bottom of Map options has one source line and a link to About.
- **Screen readers.** `#say` is the one place that says what changed: the area, the total and the dates, or the name of
  the tab, once, when loading is done (`announce` in `ui/page.js`). The strip is not a live region, because it
  changes several times on the way. When a button goes away or a page is drawn again, focus moves to a sensible place.
  Checked with the browser's accessibility tree and a keyboard, **not yet by a person using a screen reader**.
- **iPhone Duo, closed.** When Safari shrinks its toolbar the page is 466x678 and Safari's own buttons sit on its
  right 84 pixels. `--r` in `css/map/notes.css` keeps every button and line of text clear of them.

Tests: `tests-browser/test_explore.py` (its data: `make_shared_fixture.py`) and `tests-js/explore.test.mjs`.

## Traffic measurement (Google Analytics)

Every page loads `site/js2/analytics.js`, which adds the beta.nyc Google tag
(`GT-MQ7Q7VP`) **only on beta.nyc** (never on localhost). Rules, as promised on
the About page:

- Before the tag loads, `page_location`, `page_referrer` and `page_title` are
  replaced with cleaned copies for every event: only the `geo`, `id`, `start`
  and `end` parameters survive. Addresses, coordinates, searches and filter
  values are dropped; the address page gets a fixed title.
- The automatic page view is off (`send_page_view: false`); one cleaned
  `page_view` is sent by hand.
- Events, all without free text: `district_selected`, `address_viewed`,
  `date_range_changed` (length in months, start year), `filter_changed` (the
  filter's name only), `csv_download`, `print_page`.
- GA's "page changes based on browser history events" setting can only be
  turned off in the GA property, not in code. So BoardStat never writes an
  address into the URL after load: the address page never rewrites its URL, and
  the district page no longer keeps the address filter in its link. The address
  page's `bbl` (a tax lot, which identifies a property as an address does) is handled
  like `addr`: links the address page draws itself carry it (`addressParams` in
  `js2/filterstate.js`), but `filtersToParams` never writes it, analytics drops it (not
  in `SAFE_PARAMS`) and a data-problem report never carries it. The Boundaries
  Map link is a button (`noopener,noreferrer`), so Google's outbound-click event
  never sees the address in it.
- Recommended in GA (someone with access): turn off "Page changes based on
  browser history events" for the beta.nyc stream, or BoardStat filter changes
  count as page views.

### GoatCounter, next to Google Analytics (2026-12-04)

Every page also loads `site/js2/betanyc-count.js`, right after `analytics.js`. It is an
unchanged copy of BetaNYC's shared counter (canonical copy: BetaNYC/betanyc-ai-workspace,
`team/engineering/goatcounter/betanyc-count.js`; change it there first). It posts to
`https://betanyc.goatcounter.com/count` and never loads GoatCounter's own `count.js`, which
always sends the page's `?query` unchanged and could carry a street address.

- `analytics.js` sets `window.betanycCountManual = true`, then calls
  `window.betanycCount({ path, title })` once per page view, at `DOMContentLoaded`.
- `path` is `countPath()`: host + path, plus `?geo=..&id=..` only when both are valid
  district codes (`TRACK_PARAMS`). Dates, filters, `addr`, `bbl` and the `#hash` are never
  sent. `title` is the same cleaned title Google gets (`sanitizeTitle`; the address page's
  is fixed).
- The counter also sends the referring site (its origin only, or host + path on the same
  site) and the screen width. It counts only on beta.nyc and its subdomains, never on
  localhost, in a frame or while prerendering.
- beta.nyc's Content-Security-Policy (`default-src *`) already allows the request; the
  pages set no CSP of their own.
- Google Analytics is unchanged.

Tests: `node --test v2/tests-js/` (also run by `uv run pytest`).

**If the Mac is off, the job can't alert anyone, so a second check runs on
GitHub.** `.github/workflows/boardstat-freshness.yml` runs every day at 14:00 UTC
(9 AM EST / 10 AM EDT) and reads the live `manifest.json`. If the data is more
than 26 hours old (or the manifest can't be read), it opens one issue labeled
`data-freshness` (repo watchers are notified), comments daily while it stays
stale, and closes it when the data is fresh again. Run it by hand from the
Actions tab ("BoardStat data freshness" → Run workflow). The script is
`pipeline/check/freshness.py` (standard library plus `gh`). GitHub pauses
scheduled workflows after 60 days with no repository activity; re-enable it
from the Actions tab if that happens.

Tests (offline except for the one-time DuckDB spatial extension download). Everything, in parts that run side by side:

```sh
bash v2/run_tests.sh                      # PARTS=3 on a busy computer
```

Only the pipeline and the page markup:

```sh
cd v2/pipeline && uv run pytest
```

### Browser tests (#186)

`v2/tests-browser/` tests the pages in a real browser, the way a person (or an AI agent)
uses them, with [Playwright for Python](https://playwright.dev/python/). It is its own uv
project, so `v2/pipeline`'s tests and the `node --test` suite are unchanged.

```sh
cd v2/tests-browser
uv run playwright install chromium        # once: the browser Playwright drives
BOARDSTAT_RECORD_VENDOR=1 uv run pytest   # once, online: caches the pinned libraries in .vendor/
uv run pytest                             # every time after: offline
```

- **No console errors.** A test fails if the page logs one, except the street map's
  `basemap.json` 404 (the fixture has no street map; `ALLOWED_CONSOLE_ERRORS`). A test can
  refuse a URL on purpose (`network.refuse`): `test_agent.py` refuses
  extensions.duckdb.org and checks the page says it could not load the requests.
- **Offline.** The tests serve `v2/site` with `serve.py`'s own handler on 127.0.0.1, with
  `tests-browser/fixture-data/` at `/data/`. Chromium starts with every host name resolving
  to nothing but localhost, so nothing reaches NYC Open Data or any other service. The
  pinned libraries from cdn.jsdelivr.net, and the Parquet extension DuckDB-WASM loads from
  extensions.duckdb.org, are answered from `.vendor/` (git-ignored). A test fails if the
  page asks for anything else, or if a library is missing from the cache (run the
  `BOARDSTAT_RECORD_VENDOR=1` line again after changing a library version).
- **The fixture** is a small, real slice of the published build: Queens Joint Interest Area
  480 (8,273 requests), the community district boundaries, the manifest, a `changes.json`
  stub with nothing changed, and the rows of
  `agg/month_type.parquet` its Compare panel reads. `make_fixture.py` rebuilds it from files
  downloaded from https://www.beta.nyc/boardstat/data/; it never runs the pipeline.
- **`serve.py --data DIR`** serves `DIR` at `/data/`, so the site can run on the fixture by
  hand too: `python3 v2/serve.py --data v2/tests-browser/fixture-data`, then open
  http://127.0.0.1:8000/district.html?geo=cd&id=480.
- `test_filter_form.py`: the page loads the fixture; picking two agencies changes only the
  form (and narrows the Problem list to their problems) until Apply, and Apply writes
  `agency=DOT|NYPD` to the link, with a count equal to the two one-agency links' counts; an accessibility-tree check
  that every control and chips row on the filter form has a name and no two share one
  (with "Derelict Vehicles" as both a problem and a description); the same form on the
  full-page map and the address page.
- `test_full_map.py` (#193, #194): the full-page map counts what the district page counts
  for the same link; a filter applied from the blue panel updates the counts and the link;
  Enter on the map opens a pile's popup (focus on its heading, the agency named, the
  agency's resolution text read from the data file); the panel and the stats bar hide and
  come back and the map takes the room; Enter on a month applies it through the form; 3D
  tilts the map; at phone width the panel is a sheet behind "« Filters" that closes after
  Reset.
- `test_address.py` (#228): every section of the address page; its numbers come before what needs more data; tax lots, the CSV, old
  links; the form's own parts by keyboard, in forced colors and at seven screen sizes; each data file refused in turn, with "Try
  again"; axe. Also the address box of `choose.html`.
- `test_contract.py` (#228): dragging the month bars, the strip that stays folded, drawing by hand, About's dates, the list page's map, name-change lines.
- `test_data_faults.py` (#228): data that is late, broken, half there or newer than the page (`make_halves_fixture.py` cuts one file as the
  real ones are cut); a page that cannot open; and the first two days of January 2027.
- `test_old_pages.py` (#228): every page of 1.1 over 2.0's scripts, as after an upload that stopped half way. It needs the tag `release-1.1`.
- `test_last_choice.py` (#228): someone picks something else while the last thing is still loading.
- `test_store.py` (#228): a second visit asks for no data again, new files replace the old parts, another build's parts do not stay, and no
  address is kept. And a page that got another version's scripts says so.
- `test_explore.py` (#206): the explore map counts what `map.html` counts for the same link; links
  round-trip; a typed address, a drawn shape and a person's location stay out of the link, storage and
  requests; the visit counters never get a spot; one disk is one request; nothing overlaps at six screen
  sizes; axe finds nothing.
- `test_agent.py` (#187): UI SDK's agent bridge, `createAgent` from `@ui-sdk/web/agent`
  (imported in the page through its import map), sees every setting in "Agency, problem and
  description", sets an agency, two problems, a description and Exclude, presses Apply, and the link
  and counts match a fresh load of that link. Also: it cannot see controls in a closed group.
- `test_pickers.py` (#187): keyboard (Tab, type, arrows, Enter, Escape, Backspace), click-away,
  visible focus, forced colors, a 390 px screen, the virtualized Description list, and UI
  SDK's download size (`uv run pytest -s -k size` prints it).

## Data sources

| What | Dataset | Notes |
|---|---|---|
| 311 Service Requests from 2020 to Present | [`erm2-nwe9`](https://data.cityofnewyork.us/d/erm2-nwe9) | Updated daily. Pulled month by month, from 2020-01-01. |
| 311 Service Requests 2010–2019 | [`76ig-c548`](https://data.cityofnewyork.us/d/76ig-c548) | Same 48 columns and types. Rows last changed 2025-12-24. Downloaded once by `fetch-history` to a local cache (#162); **not on the site yet** (phase 2 of #108). |
| Community Districts (DCP) | [`5crt-au7u`](https://data.cityofnewyork.us/d/5crt-au7u) | 71 features: 59 CDs + 12 Joint Interest Areas. Release 26c at build time. |
| City Council Districts (DCP) | [`872g-cjhh`](https://data.cityofnewyork.us/d/872g-cjhh) | 51 features. Release 26c at build time. |

The exact `rowsUpdatedAt` of each source at build time is recorded in
`v2/site/data/manifest.json`.

## Results of the first full run (2026-11-04)

Run on office-mac, 2026-11-04, with an app token, default window.

- **Window requested:** 2025-11-01 to 2026-11-04 (12 full months + November to
  date). The full 12-month window ran inside the time budget, so no reduction
  to 6 or 3 months was needed. **The newest request in the portal was created
  2026-11-01 02:06** (the portal's `rowsUpdatedAt` was 2026-11-02 02:37 UTC),
  so the data effectively ends there.
- **Run time:** 22 min 50 s total. Almost all of it is download (13 monthly
  windows, 66–186 s each, 200k-row pages). The DuckDB build itself took 22 s
  for 3.98 million rows; point-in-polygon on 603,387 distinct points took 3 s.
  Reruns reuse the cache and take well under a minute for months older than 60
  days.
- **Rows:** 3,976,313 requests; 3,892,956 with usable coordinates; 83,357
  (2.1%) without. 84,101 are in no district (no coordinates, or outside every
  polygon, e.g. on the water). 1,365 closed before they were created, 1 closed
  in the future; 186,281 have no close date.
- **Problem names:** 197 raw spellings grouped into 194 display names (three
  case pairs: ELEVATOR/Elevator, PLUMBING/Plumbing, SAFETY/Safety). All 194
  rows are `reviewed=false`.
- **Agreement with the city's own fields** (rows where both are present):
  - Council district: 3,857,103 of 3,873,836 = **99.57%** (monthly 99.40% to
    99.87%). About 94% of the 16,733 mismatches lie within roughly 50 m of a
    council boundary (rough degree-to-meter conversion), so they are edge
    cases, not a systematic shift. This window is entirely after the 2023
    redistricting; the old-lines problem will appear when older years are
    backfilled.
  - Community district: 3,860,121 of 3,873,805 = **99.65%**.
- **Output sizes:** `site/data/` 292 MB total. Detail Parquet (zstd): 287 MB
  across 122 files; community district files 16 KB (JIA 484) to 4.2 MB
  (Queens CD 12), median 2.2 MB; council files 1.4 MB to 4.5 MB, median
  2.9 MB. `addresses.parquet` 4.2 MB (604,766 address/ZIP rows).
  `agg/month_type.parquet` 244 KB (155,874 rows). Boundaries 504 KB for both
  layers. Download cache (`pipeline/.cache/`): 372 MB of gzipped CSV.

## Decisions made while building (2026-11-04) and why

1. **Re-map every request ourselves.** The city's `council_district` field
   keeps pre-2023 lines on older records, so the council view would mix two
   maps. Every located request gets `cd` and `cc` from our own point-in-polygon
   join against the current DCP layers. The city's `community_board` and
   `council_district` are kept alongside and the agreement is reported.
2. **Joint Interest Areas are their own "districts".** A point in Central Park
   lands in JIA 164, not in a neighboring CD. They appear in the list, flagged,
   because that is where those requests actually are. A point on a shared edge
   goes to the lowest id, deterministically.
3. **Requests without usable coordinates are counted, not placed.** About 1%.
   Coordinates outside a generous NYC bounding box count as missing. The city's
   own `community_board` for those rows is reported per CD on the About panel.
4. **Problem-name normalization is a reviewed CSV**,
   `v2/pipeline/complaint_type_map.csv`. The build groups spellings
   case-insensitively (PLUMBING / Plumbing), picks the most common spelling that
   is not ALL CAPS as the display form, and appends new groups with
   `reviewed=false`. Human edits to `display` and `reviewed` survive reruns. The
   site shows how many groups are still unreviewed. It does not merge
   differently worded types (that is an editorial call for a person).
5. **`days_to_close`** = closed − created in fractional days. Null while open.
   Also null, with a `close_flag`, when the close date is before the created
   date or in the future, so those rows do not distort medians.
6. **Monthly download windows, paged at 200,000 rows with `$order=unique_key`.**
   The portal times out on year-long aggregates; SODA 2.1 has no `$limit`
   maximum, but a page bounds the cost of a retry. 429, 5xx, connection
   errors, and a connection reset while the body is downloading retry with
   exponential backoff; other 4xx stop the build. Raw months are cached gzipped in `v2/pipeline/.cache/`.
   Months that ended more than 60 days ago are reused; recent months are
   refetched after 12 hours because statuses and close dates keep changing.
   Consequence: statuses on older cached months can lag until `--refresh-all`.
7. **One Parquet file per district, queried by DuckDB-WASM.** Each is a
   few MB (zstd). Since #108 the page loads only the rows a view needs (see
   "Loading only what the view needs"). The browser never touches citywide detail. `v2/serve.py`
   answers HTTP range requests (the street map needs them); any real static host
   does too.
8. **Address lookup is a list of addresses that already appear in 311 data,**
   sorted so a prefix search can skip row groups. It is labeled as not a
   geocoder. No Geoclient / Geosupport call is made.
9. **Street map: self-hosted Protomaps, open source only (#141).** Every map uses
   one street map: `pipeline/basemap_build.sh` extracts
   NYC plus a margin from a [Protomaps daily build](https://docs.protomaps.com/guide/getting-started)
   (OpenStreetMap data, ODbL) into one `nyc.pmtiles` file, and copies the
   Noto Sans glyphs (SIL OFL) and v4 sprites from
   [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets).
   The style is `@protomaps/basemaps` in the `grayscale` flavor, so district
   colors and request dots stand out. The map credits "Protomaps © OpenStreetMap",
   linked to openstreetmap.org/copyright, and stays expanded at every width. The
   map tiles, fonts and sprites are all served from BoardStat's own folder; only
   the map's code libraries load from jsDelivr, at pinned versions. From
   2026-11-04 until this change (#141), the map first tried NYC OTI's basemap on
   ArcGIS; `pipeline/tests/test_no_esri.py` now fails if an ArcGIS or Esri URL
   comes back into the site code. At low zoom (z0-z7) the Protomaps build also
   carries Natural Earth land and water (public domain) and Daylight landcover
   (z0-z7, per [the Protomaps layer docs](https://docs.protomaps.com/basemaps/layers)),
   which Daylight derives from ESA WorldCover 2020
   ([Daylight's landcover release](https://daylightmap.org/2023/10/11/landcover.html);
   license CC BY 4.0, per [ESA WorldCover](https://esa-worldcover.org/en/data-access)).
   The About page credits both. District shapes sit under the street labels. Before
   using the street map, `map.js` checks `basemap.json`, the `nyc.pmtiles`
   header, the sprite and one glyph file (5-second timeout each); if any fails, or
   a street-map error comes later, the map keeps the outlines and requests on
   blank and shows a short message saying the street map could not load.
   Refresh the extract a few times a year.
10. **Comparisons are located-only and whole-month.** `agg/month_type.parquet`
    counts only requests with a district, so district, borough and city shares
    use the same population. The Compare panel ignores problem/agency/status
    filters (the aggregate does not carry them) and says so.
11. **Council districts get a "borough" for comparison** = the borough where
    most of that district's requests fall (some cross borough lines).
12. **Pinned CDN versions:** `@duckdb/duckdb-wasm@1.32.0` (the newest
    non-prerelease; npm's `latest` tag currently points at a `-dev` build),
    `maplibre-gl@6.16.0` (ESM-only), `@observablehq/plot@0.6.18`,
    `pmtiles@4.5.0`, `@protomaps/basemaps@5.7.2`. The pipeline
    uses `duckdb>=2.0,<3`; Parquet written by DuckDB 2.0 read fine in
    DuckDB-WASM 1.32.0 in testing.
13. **Fonts:** Poppins 400 and 700 and Roboto 700 are served from
    `site/fonts/` (`css/fonts.css`, on every page); no font CDN is loaded. Use no
    other weight: a browser would draw 700 for 600 and 400 for 500. The reading
    pages (`<body class="read">`) have the sizes of BetaNYC's style guide. Colors follow the BetaNYC brand tokens;
    status colors in the agency chart reuse brand blues and grays with an
    outline, and every chart has a "Show as table" alternative.
14. **Timestamps are NYC local "floating" time** as published; "now" for
    future-date checks is computed in America/New_York.

15. **Board-report features (2026-11-04).** Three additions on the district page,
    from what v1 users did by hand:
    - **Description filter** (the 311 `descriptor` field), multi-select with an
      "exclude these" toggle, kept in the URL (`desc=a|b`, `descx=1`) and applied
      to every panel, the map, the request list and the CSV. Its list offers only
      descriptions of the selected problems (all if none). A missing descriptor
      is shown and filtered as `(none)`. Selecting a row in the "What people
      described" table adds it. The table itself ignores the description filter
      so every option stays visible. `descriptor_2` (a sub-description on about
      half of all rows) is not filtered; it is in the CSV.
    - **Agency responsiveness table**: every agency in the filtered set with
      requests, not yet closed, closed, and median and average days to close.
      Selecting an agency toggles the agency filter. It prints; the agency ×
      status chart still does not.
    - **Not yet closed**: a Status shortcut (`status=not_closed`, every status
      other than Closed, including a missing one); a "Days open" column in the
      request list, counted to the build time in `manifest.json` (as NYC local
      time), not the browser clock; and a "Still open from before this period"
      panel: requests created before the From date that are still not closed,
      by agency, with buttons that set the filters to show them. It carries a
      note that older months' statuses can lag (decision 6).
16. **"Closed" means `status = 'Closed'` everywhere.** Median and average time to
    close (headline, top 10 request types, agency table) count only requests marked
    Closed with a usable `days_to_close`. Some requests carry a close date while
    their status is still Open, Assigned or In Progress (254 of 58,636 in
    Brooklyn CD 6, 0.4%; not measured citywide); they count as not yet closed and are left out of
    time to close, so the "Closed" count and the time-to-close numbers describe
    the same requests. Before this change the headline median included them.

## Known limits

- The browser tests run in Chromium, on one computer. They do not cover a real phone or a
  person using a screen reader.
- The nightly job depends on one Mac being on. A GitHub check opens an issue
  when the data is more than 26 hours old, and the site shows a stale banner
  after 48 hours.
- Detail files for the busiest districts are the largest downloads; on slow
  connections the first load of a district takes a few seconds.
- The map shows at most the 60,000 most recent matching requests.
- A borough page's map, request list and top addresses still read every district
  file (about 140 MB for Brooklyn), so they wait behind a button (#151): see
  "Borough pages from per-borough slim files" above.
- "Same month a year earlier" only exists where the data covers both months
  (none before January 2021).
- Boundary simplification (about 10 m) is per polygon, so hairline gaps can show
  between neighbors at high zoom. Assignment uses the full-resolution shapes.
- Problem-name groupings are all `reviewed=false` until a person reviews them.
- Address search needs the city's spelling (`5 AVENUE`, not `Fifth Ave`).

## What's next

- **Vector tiles for points** with tippecanoe → PMTiles, so the map can show
  every request without shipping GeoJSON to the browser.
- **Historical backfill, phase 2:** `76ig-c548` (2010–2019), re-mapped to
  current lines (#108).
- **Move the nightly job to GitHub Actions** if the Mac mini proves unreliable.
- **Hosting:** Cloudflare R2 + Pages, or GitHub Pages for the site with data on
  object storage (range requests would then let DuckDB-WASM read partial files).
- Review `complaint_type_map.csv` with the people who will use it.

## License

- **Code:** MIT License ([`LICENSE`](../LICENSE)).
- **Data outputs** (everything the pipeline writes to `site/data/`, published at
  https://www.beta.nyc/boardstat/data/): Open Database License (ODbL) 1.0,
  https://opendatacommons.org/licenses/odbl/1-0/. The underlying records come
  from NYC Open Data and stay subject to the City's terms. Attribution line and
  source datasets: [`LICENSE-DATA.md`](../LICENSE-DATA.md).
- Every build copies `LICENSE-DATA.md` into the output folder as `LICENSE.txt`
  and adds a `license` block to `manifest.json`, so the published `data/`
  folder always carries the notice (#134). It is `.txt` because beta.nyc serves
  `.md` files as downloads. The build and the nightly job stop before any
  download if the file is missing.

## Third-party software

| Package | Version | License | Used for |
|---|---|---|---|
| [DuckDB](https://duckdb.org) (Python) | >=2.0,<3 (2.0.0 locked) | MIT | Pipeline SQL engine |
| DuckDB [spatial extension](https://duckdb.org/docs/stable/core_extensions/spatial/overview) | matches DuckDB | MIT (bundles GDAL, GEOS, PROJ under their own open licenses) | Boundary reading, point-in-polygon, simplification |
| [requests](https://requests.readthedocs.io) | >=2.32,<3 | Apache-2.0 | HTTP to the portal |
| [pytest](https://pytest.org) | >=8.3,<10 (dev) | MIT | Tests |
| [@duckdb/duckdb-wasm](https://github.com/duckdb/duckdb-wasm) | 1.32.0 | MIT | In-browser queries on the older pages (#223) |
| [maplibre-gl](https://maplibre.org) | 6.16.0 | BSD-3-Clause | Map |
| [hyparquet](https://github.com/hyparam/hyparquet), [fzstd](https://github.com/101arrowz/fzstd) | 1.34.3, 0.1.1 | MIT | Reads the data files of the map, the address page and the address box (#206, #228) |
| [@observablehq/plot](https://observablehq.com/plot/) | 0.6.18 | ISC | Charts, with [D3](https://d3js.org) 7.9.2 (ISC) |
| [pmtiles](https://docs.protomaps.com/pmtiles/) | 4.5.0 (JS), CLI 1.31.2 | BSD-3-Clause | Reading / extracting the street map file |
| [@protomaps/basemaps](https://docs.protomaps.com/basemaps/maplibre) | 5.7.2 | BSD-3-Clause | Street map style |
| [basemaps-assets](https://github.com/protomaps/basemaps-assets) | main | Noto Sans: SIL OFL 1.1 | Map labels' fonts and icons |
| [Poppins](https://github.com/itfoundry/Poppins), [Roboto](https://github.com/googlefonts/roboto-classic) | Fontsource 5.3.1, Latin (Roboto cut smaller, see `css/fonts.css`) | SIL OFL 1.1 (`site/fonts/*-OFL.txt`) | The site's text and headings |
| [@ui-sdk/web](https://ui-sdk.dev), [@ui-sdk/core](https://ui-sdk.dev) | 0.1.0-beta.14 | Apache-2.0 | Filter form: Problem and Description comboboxes, Exclude checkbox, Apply and Reset buttons (#187) |
| [Playwright for Python](https://playwright.dev/python/) | >=1.55,<2 (1.65.2 locked; tests only) | Apache-2.0 | Browser tests (`v2/tests-browser`) |

Street map data: © OpenStreetMap contributors (ODbL), via Protomaps; credited in the map's attribution.

Data: NYC Open Data (data.cityofnewyork.us), subject to the portal's terms of use. The exact terms page was not reachable from the build machine (HTTP 403), so it is not linked here yet ([#136](https://github.com/BetaNYC/BoardStat/issues/136)).
