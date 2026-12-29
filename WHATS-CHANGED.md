# What's changed

This page lists the changes to BoardStat that a reader would notice: new pages, new data, data fixes, and corrections when BoardStat showed something wrong. Newest first. BoardStat's 311 data refreshes every night, and those refreshes are not listed. The "What changed since" box on a district page lists the 311 requests that changed overnight; this page lists changes to BoardStat itself.

- **History begins:** 2017-05-18, the day BoardStat's GitHub repository opened. Entries before November 2026 cover the original BoardStat, one per release, from its README and issues. Corrections made before November 2026 may be missing.
- **Data refresh:** nightly from NYC Open Data, at 5:30 AM, with a second try at 8:30 AM if the first fails

BetaNYC uploads BoardStat 2.0 to www.beta.nyc/boardstat/ by hand, so a change reaches the site at the next upload. Entries since November 2026 are dated by the day the change was merged on GitHub. BetaNYC's [nyc-311-mcp](https://github.com/BetaNYC/nyc-311-mcp) server reads BoardStat's data files, so a change to BoardStat's data can change its answers too. To report a bug or ask for a new feature, email [boardstat@beta.nyc](mailto:boardstat@beta.nyc) or [open an issue on GitHub](https://github.com/BetaNYC/BoardStat/issues).

## 2026-12-29: The Back button works inside the map page

- **Tags:** Site
- **What changed:** On the map page, your browser's Back button now goes back one step inside BoardStat: from "See each request here" to the map, with the same place, zoom, filters and open address, or from one tab to the tab before it. Forward works too. Before, Back left BoardStat. The list of requests at one address now has its own link, so you can share it or open it again. After you look up an address, draw a shape or use Near me, the page's web address no longer names any address you tap or says where the map is, until you close the browser tab. The page says so. "Copy a link" still works.
- **Who it affects:** Everyone. No number or filter changed, and old links open what they did. Moving the map or changing a filter does not add a step.
- **More detail:** [What a tester found](https://github.com/BetaNYC/BoardStat/issues/235)

## 2026-12-26: BoardStat opens much faster, most of all on a phone

- **Tags:** Site
- **What changed:** On a slow phone connection, an address page now shows its numbers in about 8 seconds instead of 82, and the map shows its total in about 5 seconds instead of 14. The charts, the map and the lists for the filters follow. A second visit shows numbers in about a second, because your browser keeps the data files it read until they are made again the next night. An address page now reads the same shared 311 files as the map. While new numbers load, the old ones go away, so they are not read as the new ones. If you pick something new while the page is still loading, your last pick wins. If a file is missing or did not load, the page says so, and if new 311 data came in while the page was open, it asks you to reload. On an address page, the links to the map take you back to the map as you left it, and screen readers get cleaner charts and buttons. In an address page's CSV, a cell that starts like a formula gets a quote in front, as in the map's CSV. A closing date later than the data itself cannot be right, so the map now leaves it out of the times to close, as the address page did. When we checked, the 7.6 million requests from 2025 and 2026 had none, so no number changed. About gives the dates of the data under its title and has a link back to the contents after every section. About and Help say more exactly what our web server and the map's servers can see when you open an address page or use "Near me". BoardStat now loads BetaNYC's standard fonts, Poppins and Roboto, so it looks the same on every device.
- **Who it affects:** Everyone. No filter or link changed. On an address page, "Days open" is counted to when the shared files were made, a few hours earlier than before. With Status set to "Not yet closed" and an early From date, "Compare with its districts" now counts the closed requests too, as its note says; before, it missed some.
- **More detail:** [The plan](https://github.com/BetaNYC/BoardStat/issues/228)

## 2026-12-25: One blue bar on top of every page

- **Tags:** Site
- **What changed:** The name of the place and the tabs now sit in one blue bar on top of the map and the reading pages, the same as on SLAM, BetaNYC's map of what is licensed around an address. On a computer the bar is one row, as wide as the screen. On a phone it is two rows. The map options stay white.
- **Who it affects:** Everyone. No number, filter or link changed.
- **More detail:** [The plan](https://github.com/BetaNYC/BoardStat/issues/206)

## 2026-12-25: BoardStat's front page opens the map

- **Tags:** Site
- **What changed:** www.beta.nyc/boardstat/ now opens the map. The page that was there, where you pick a district, a borough or an address from a list, has its own address, choose.html, and works as before. About links to it. BoardStat's pages no longer say "2.0" or "prototype".
- **Who it affects:** Everyone. Links and bookmarks to the front page still work: they open the map, and a link to the address box opens the list page.
- **More detail:** [Pick from a list](https://www.beta.nyc/boardstat/choose.html), [the plan](https://github.com/BetaNYC/BoardStat/issues/206)

## 2026-12-25: A new BoardStat: one map for every kind of area

- **Tags:** Site, Data
- **What changed:** BoardStat is now one full-screen map with tabs. It covers the whole city, boroughs, community boards, council districts, neighborhoods, police precincts, State Assembly and Senate districts, and shapes you draw. It has 311 requests from January 2020 on. In 3D, one disk is one request, and the columns are squeezed so the tallest one fits; "See big disks" lets them go past the screen. A borough's map shows its busiest addresses: the ones with 20 or more requests in any one year. The Changes tab compares with a year before, gives each problem's share next to the borough and the city, and counts what people described. Response shows how fast agencies close requests, by agency and by problem. Requests lists the 15 addresses with the most, and every request with its 311 number, when it closed and what the agency wrote. Report has a monthly report and a yearly one. You can print any tab, and download every request as a spreadsheet. "Near me" shows what was reported around you, using your location once and never saving it. About is a new page with a table of contents.
- **Who it affects:** Everyone. Links to district, council district and borough pages now open the map with the same place, dates and filters. A link with an address filter still opens the earlier page, and so does any of those links with `&old=1` at its end. Address pages have not changed. The map's web address remembers the filters, where the map is and the spot you tapped, address included; an address you type or a shape you draw stays out unless you choose to copy a link. The map reads BetaNYC's shared 311 files, made again every night from the same City data as before. Its counts can differ a little from the earlier pages', because the two are made at different times of the night.
- **More detail:** [Full-page map](https://www.beta.nyc/boardstat/glossary.html#full-map), [the plan](https://github.com/BetaNYC/BoardStat/issues/206), [what it took over from the district pages](https://github.com/BetaNYC/BoardStat/issues/216)

## 2026-12-25: Charts mark when a problem's name changed

- **Tags:** Site
- **What changed:** The City sometimes renames, splits or retires 311 problem names, so a chart for the old name drops to almost nothing even though people kept reporting the same things under a new name. When you filter a page to a problem, the Requests per month chart now draws a dashed line at each month when that name was first or last used, and lists the changes under the chart. For example, DEP's Water System was last used in July 2026. A new Help section, "When a problem's name changes", explains where the dates come from. The markers are notes only. BoardStat does not join old and new names, and no number changes.
- **Who it affects:** Anyone who filters by problem, especially for DEP water and sewer problems (July 2026) and DSNY sanitation problems (September 2021).
- **More detail:** [When a problem's name changes](https://www.beta.nyc/boardstat/help.html#name-changes), [history back to 2010](https://github.com/BetaNYC/BoardStat/issues/108)

## 2026-12-04: BoardStat also counts visits with GoatCounter

- **Tags:** Site
- **What changed:** BoardStat now counts visits with GoatCounter, an open-source visit counter that sets no cookies, next to Google Analytics. For each page you open, it gets the page's address without anything after a ? or #, except which district you are looking at; the page's title, with any address removed; the site you came from; and the width of your screen. GoatCounter works out which country a visit comes from using your internet address, and does not store it. The About page lists all of this under "What we measure about visits".
- **Who it affects:** Anyone who visits BoardStat. Nothing on the page changes, and no address you look up is sent.
- **More detail:** [What we measure about visits](https://www.beta.nyc/boardstat/about.html#measure-h)

## 2026-11-24: Sort filter suggestions A to Z

- **Tags:** Site
- **What changed:** In the filter form on district, council district, borough, address and full-page map pages, the suggestions for Agency, Problem and Description are now listed A to Z. A new **Sort suggestions** switch above the three boxes changes them back to most requests in your dates first. The switch changes only the order of the lists, not the filters, and the page's link keeps your choice.
- **Who it affects:** Anyone who filters by agency, problem or description.
- **More detail:** [The change](https://github.com/BetaNYC/BoardStat/issues/199)

## 2026-11-24: Fixes to the full-page map's stats bar

- **Tags:** Site
- **What changed:** The chart of requests per month on the full-page map no longer runs off the bottom of the window. Its month labels no longer overlap when the chart is narrow. The list of agencies beside it now names only the agencies with requests in the results, and it is hidden when there is only one, so the chart gets the room.
- **Who it affects:** Anyone who uses the full-page map.
- **More detail:** [The fix](https://github.com/BetaNYC/BoardStat/issues/197)

## 2026-11-24: A new full-page map

- **Tags:** Site
- **What changed:** "Open full-page map" on a district, council district or borough page now opens a new map, in the layout of BetaNYC's other maps. The map fills the window. The filter form sits in a blue panel on the right, and a bar along the bottom gives the number of requests, how many are not yet closed and how many addresses, with a chart of requests per month. Select a month in the chart to show just that month. Requests are grouped by address: zoomed out, each address is a circle, bigger for more requests and colored by the agency with the most. Zoomed in, each request is a chip, piled at its address, and the 3D button stands the piles up as columns. Select a pile to see its problems and its latest requests, with what the agency wrote when it closed each one. The panel and the bar can each be hidden. On a phone, the filters open from a Filters button.
- **Who it affects:** Anyone who uses the full-page map. It now counts every request that matches the filters; before, it showed only the 60,000 most recent. The map's link still carries the same place, dates and filters, and never a street address.
- **More detail:** [The new layout](https://github.com/BetaNYC/BoardStat/issues/193), [the stats bar](https://github.com/BetaNYC/BoardStat/issues/194)

## 2026-11-24: Pick several agencies, by typing

- **Tags:** Site
- **What changed:** On district, council district, borough, address and full-page map pages, the Agency box in the filter form now works like the Problem and Description boxes. Type to narrow the list, and pick as many agencies as you need. Each pick shows as a chip with a remove button. The Problem list then shows only problems with requests for the agencies you picked, and the Description list follows both. The form has a new order: dates and status first, then agency, problem and description. A link to a page filtered to one agency still opens the same view.
- **Who it affects:** Anyone who filters by agency. As before, nothing on the page changes until you press Apply filters.
- **More detail:** [The change](https://github.com/BetaNYC/BoardStat/issues/192)

## 2026-11-23: A new design for the Problem and Description boxes

- **Tags:** Site
- **What changed:** On district, council district, borough, address and full-page map pages, the Problem and Description boxes in the filter form have a new design. Type to narrow the list, then pick with the arrow keys and Enter, or with a click. Each pick shows as a chip with a remove button, and the list stays open, so you can pick several in a row. The Exclude these descriptions box has a new look too. Apply filters and Reset filters work as before.
- **Who it affects:** Anyone who filters by problem or description, including with only a keyboard. As before, nothing on the page changes until you press Apply filters.
- **More detail:** [The change](https://github.com/BetaNYC/BoardStat/issues/187)

## 2026-11-21: Address pages show other addresses on the same tax lot

- **Tags:** Site
- **What changed:** 311 records an address the way it was typed, so one building's requests can be split across several addresses. An address page now lists the other addresses on the same tax lot (the city's number for a piece of land), with how many of their requests are on that lot, and links to a view of every request at the address and on its lot. A tax lot can also hold more than one building, such as a large complex. When 311 recorded the same address on more than one tax lot, for example a building's lot before and after it became a condominium, the page names the other lots too.
- **More detail:** [The change](https://github.com/BetaNYC/BoardStat/issues/110)

## 2026-11-18: Report a data problem

- **Tags:** Site
- **What changed:** You can now tell BetaNYC when a number, a request or a place on BoardStat looks wrong. District, council district, borough, address and full-page map pages have a "Report a data problem" link, and the form is on the Help and feedback page. A report holds what you write and the web address of the page you were on, with its dates and filters, and never a street address. The form does not ask for a name or email, so use the email button if you want a reply. A BetaNYC staff member reads every report. The About, Help and home pages used to say that nothing you type is sent to BetaNYC; they now say a report you choose to send is the one exception.
- **More detail:** [The rollout](https://github.com/BetaNYC/betanyc-ai-workspace/issues/1700)
## 2026-11-18: What's changed moved from the top menu to the About page

- **Tags:** Site
- **What changed:** The What's changed link is no longer in the top menu. The About page now links to it, under "Where the data comes from". What's changed is still its own page, and the Help and feedback page and the bottom of every page still link to it.

## 2026-11-16: What's changed is in the top menu

- **Tags:** Site
- **What changed:** Every page's top menu now has a What's changed link, next to Help & feedback, so the list of changes is one click away from anywhere on BoardStat. The Help and feedback page also points to it. Before, the only link was in the small print at the bottom of each page.
- **More detail:** [The change](https://github.com/BetaNYC/BoardStat/issues/168)

## 2026-11-13: Whole-borough pages open faster, including on phones

- **Tags:** Site, Data
- **What changed:** A whole-borough page now draws its charts and tables from a smaller file that BoardStat builds every night for each borough, so they appear sooner and use less of a phone's memory. Before its charts appear, Brooklyn's page now downloads about 24 MB instead of 90 MB, and about 48 MB in all instead of 182 MB. The map, the addresses with the most requests and the list of requests load when you ask for them. They still need much more data, and on a phone a whole borough's map can be slow or make the page reload. Each night BoardStat checks that every borough file holds the same requests as that borough's district files, and does not publish the night's data if they differ.
- **Who it affects:** Anyone who opens a whole-borough page, especially on a phone.
- **More detail:** [Borough pages on phones](https://github.com/BetaNYC/BoardStat/issues/151) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/154)
- **Update 2026-11-13:** The download figures in this entry were corrected the same evening. It first said Brooklyn's page downloads about 48 MB instead of 182 MB before its charts appear; those are the figures for the whole page.

## 2026-11-13: "Top 10 request types", and what 311 counts mean

- **Tags:** Site
- **What changed:** The panel listing the 10 most common kinds of 311 requests is now called "Top 10 request types", because it shows what people report most, not the biggest problems in a place. Every district, council district, borough and address page now says at the top of "At a glance": "311 counts are reports, not problems. Closed doesn't mean fixed."
- **More detail:** [The change](https://github.com/BetaNYC/BoardStat/issues/152) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/153)

## 2026-11-13: Change filters on the full-page map, and fold the filter panel away

- **Tags:** Site
- **What changed:** The full-page map has the same filters as the district page, behind a "Change filters" button. Filters you set on the map stay set when you go back, for community districts, council districts and boroughs. An address filter is never carried between pages, because BoardStat never puts a street address in a link. On every page, the filter panel can be folded away with "Hide filters"; on a phone it starts folded.
- **More detail:** [The change](https://github.com/BetaNYC/BoardStat/issues/149) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/150)

## 2026-11-13: A whole borough at once

- **Tags:** Site
- **What changed:** You can now open a whole borough (Manhattan, the Bronx, Brooklyn, Queens or Staten Island) with the same charts, map, request list and filters as a community district. A borough page counts every community district and Joint Interest Area in the borough. Every community district page links to its borough, keeping the dates and filters.
- **Who it affects:** Borough presidents' offices and anyone looking across a borough.
- **More detail:** [Whole-borough view](https://github.com/BetaNYC/BoardStat/issues/144) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/148)

## 2026-11-13: A full-page map

- **Tags:** Site
- **What changed:** Under each district's map, "Open full-page map" opens the same map as big as your screen, with the same dates and filters. Its link can be shared. An address filter is not carried over, so the full-page map shows the whole district. The district and address maps now have a key.
- **More detail:** [Full-page map](https://github.com/BetaNYC/BoardStat/issues/143) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/147)

## 2026-11-13: Filters you apply, and wider charts

- **Tags:** Site
- **What changed:** The filters are grouped into sections you can open and close. Changes in the filter form take effect when you press Apply filters, and the page tells you when filters have changed but not been applied. Reset filters and the shortcut buttons inside panels still update the page at once. Requests per month and Compare now use the full width of the page.
- **More detail:** [Filters and Apply](https://github.com/BetaNYC/BoardStat/issues/142) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/146)

## 2026-11-13: The street map is open source

- **Tags:** Site
- **What changed:** Every map now uses one street map, built from OpenStreetMap data with Protomaps and hosted by BetaNYC with the rest of BoardStat. Since November 4, 2026, each map had first asked for the City's NYC basemap, which is served from Esri's ArcGIS, and used this street map only if that failed. The map credits OpenStreetMap in its corner. If the street map cannot load, the map says so and still shows the district boundaries and requests.
- **Who it affects:** Anyone who uses BoardStat's maps. Streets and labels look different from the City's basemap.
- **More detail:** [Open-source street map only](https://github.com/BetaNYC/BoardStat/issues/141) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/145)

## 2026-11-12: A What's changed page

- **Tags:** Site
- **What changed:** A new page lists every change to BoardStat a reader would notice, newest first, with a filter for site changes, data changes and corrections. Every page links to it at the bottom.
- **More detail:** [What's changed on GitHub](WHATS-CHANGED.md)

## 2026-11-09: The data paused for two days, and the nightly refresh now tries twice

- **Tags:** Data
- **What changed:** On November 8 and 9, 2026, NYC Open Data turned away the 5:30 AM refresh, so BoardStat kept showing data built on the morning of November 7 until a refresh run by hand on the evening of November 9. When the first try fails, the refresh now tries again at 8:30 AM.
- **Who it affects:** Anyone who used BoardStat on November 8 or 9, 2026. The About page always shows when the data was last built.
- **More detail:** [The data is out of date](https://github.com/BetaNYC/BoardStat/issues/137) · [The second try](https://github.com/BetaNYC/BoardStat/pull/139)

## 2026-11-08: BoardStat's data files have an open license

- **Tags:** Data
- **What changed:** The data files BoardStat 2.0 publishes are under the Open Database License (ODbL) 1.0, crediting NYC Open Data as the source. Each nightly build carries the license notice with the files. BoardStat's code is under the MIT License.
- **Who it affects:** Anyone who reuses BoardStat's data files.
- **More detail:** [The data license](LICENSE-DATA.md) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/135)

## 2026-11-06: Large districts load faster

- **Tags:** Site
- **What changed:** A district page now downloads only the parts of the data file it shows, instead of the whole file. For Council District 11, the largest district, the data a page downloads by default fell from 30.0 MB to 13.8 MB. Moving the From date further back downloads more.
- **More detail:** [Pull request](https://github.com/BetaNYC/BoardStat/pull/132)

## 2026-11-06: BoardStat 2.0 moved to www.beta.nyc/boardstat/

- **Tags:** Site
- **What changed:** BoardStat 2.0 moved from www.beta.nyc/boardstat/v2/ to www.beta.nyc/boardstat/. Old links, including links to boardstat.beta.nyc, go to the new address.
- **More detail:** [The move](https://github.com/BetaNYC/BoardStat/pull/130) · [The old pages](https://github.com/BetaNYC/BoardStat/pull/131)

## 2026-11-06: BoardStat counts visits, and never sends an address

- **Tags:** Site
- **What changed:** BoardStat now counts visits with Google Analytics, through the same Google tag the rest of beta.nyc uses. Before anything is sent to Google, BoardStat removes any address and map coordinates from the page's link. The About page says in plain words what is measured.
- **More detail:** [What we measure about visits](v2/site/about.html#measure-h) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/126)

## 2026-11-06: 311 requests back to January 1, 2020

- **Tags:** Data
- **What changed:** BoardStat 2.0 now covers 311 requests from January 1, 2020, on, instead of the last three years. Pages still open on about the last year, and you can move the From date back to 2020. Requests from 2010 to 2019 are in a separate City dataset and are not included yet.
- **More detail:** [Pull request](https://github.com/BetaNYC/BoardStat/pull/126) · [History back to 2010](https://github.com/BetaNYC/BoardStat/issues/108)

## 2026-11-05: A Help and feedback page

- **Tags:** Site
- **What changed:** A new Help and feedback page, in the top menu of every page, explains how to use BoardStat, answers common questions, and says how to send feedback by email or on GitHub.
- **More detail:** [Help and feedback](v2/site/help.html) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/123)

## 2026-11-05: The data refreshes every night

- **Tags:** Data
- **What changed:** BoardStat 2.0's data now refreshes every night. Each night picks up new 311 requests and changes to older ones, such as a request that was closed. A district page shows what changed since the last refresh.
- **More detail:** [Pull request](https://github.com/BetaNYC/BoardStat/pull/120) · [How the nightly refresh works](v2/README.md)

## 2026-11-05: The old BoardStat pages send visitors to BoardStat 2.0

- **Tags:** Site
- **What changed:** The original BoardStat pages at boardstat.beta.nyc, one per borough, now send visitors to BoardStat 2.0. The old Power BI dashboards had stopped refreshing, and they cannot be linked into 2.0, so every old page goes to the 2.0 front page.
- **More detail:** [Pull request](https://github.com/BetaNYC/BoardStat/pull/122)

## 2026-11-05: BoardStat 2.0, a rebuilt BoardStat

- **Tags:** Site, Data
- **What changed:** BoardStat 2.0 is a new BoardStat that does not depend on Power BI. It shows 311 requests for any community district, council district or single address: the most common problems, how long agencies take to close requests, a map, and how a district compares with its borough and the city. It places each request in today's district lines itself and launched with three years of data, from November 1, 2023.
- **More detail:** [About BoardStat 2.0](v2/site/about.html) · [Pull request](https://github.com/BetaNYC/BoardStat/pull/119) · [The rebuild](https://github.com/BetaNYC/BoardStat/issues/106)

## 2026-01-14: The original BoardStat showed data from early 2025 without saying it was out of date

- **Tags:** Data, Correction
- **What changed:** The City's Office of Technology and Innovation told BetaNYC that BoardStat's connection to NYC Open Data had stopped working, and that its data had not refreshed since early 2025. Until this date the pages did not say so. On January 14, 2026, a notice went on the home page saying the data could no longer be refreshed. The five borough pages, where the numbers were, carried no notice until they began sending visitors to BoardStat 2.0 on November 5, 2026.
- **If you used the old numbers:** Numbers from the original BoardStat taken from early 2025 until November 5, 2026, stop in early 2025. Re-check them in BoardStat 2.0, which covers 2020 on.
- **Who it affects:** Anyone who used the original BoardStat from early 2025 on.
- **More detail:** [The issue](https://github.com/BetaNYC/BoardStat/issues/99) · [The notice](https://github.com/BetaNYC/BoardStat/pull/100) · [The redirect](https://github.com/BetaNYC/BoardStat/pull/122)

## 2019-07-23: Version 0.7, a new look and a home page

- **Tags:** Site
- **What changed:** Every page moved to the NYC Core Framework design, and a new home page described BoardStat and showed a map with links to the five borough pages at boardstat.beta.nyc.
- **More detail:** [README change log](README.md) · [Issue 89](https://github.com/BetaNYC/BoardStat/issues/89) · [Issue 90](https://github.com/BetaNYC/BoardStat/issues/90)

## 2018-08-09: Version 0.6b, easier to use, with two new pages

- **Tags:** Site
- **What changed:** The pages were reordered and gained clear-all buttons and a way to select several addresses at once. Two new pages, "Complaints Over Time" and "Compare Complaint Types", were added.
- **More detail:** [Version 0.6b changes](https://github.com/BetaNYC/BoardStat/issues/84) · [README change log](README.md)

## 2018-07-11: Tutorial videos for each page

- **Tags:** Site
- **What changed:** BetaNYC published page-by-page tutorial videos for BoardStat. They teach the original Power BI version, which no longer runs.
- **More detail:** [Tutorial videos](https://youtu.be/Q8JJfaizWik) · [History](v2/site/about.html#history-h)

## 2018-07-11: Some requests had been shown under the wrong community board

- **Tags:** Data, Correction
- **What changed:** BoardStat showed each request under the community board listed in the City's 311 data. For some requests, that board did not match where the request was. Requests from Marble Hill showed up under Manhattan Community Board 8, reported in September 2017. Community Board 1 received requests that belonged elsewhere, noted for Manhattan on May 14, 2018, and for every borough later that month, when the issue counted tens of thousands of requests across complaint types such as Street Light Condition and Heat/Hot Water. On this date the README recorded that NYC's Open Data team had addressed these problems.
- **If you used the old numbers:** Counts for Manhattan Community Board 8, or for Community Board 1 in any borough, taken from the original BoardStat from 2017 until as late as November 2019 may include requests from other districts. The record does not say how many requests each board gained. The original BoardStat no longer runs, so to re-check a count from those years, use the City's 311 Service Requests 2010 to 2019 dataset on NYC Open Data and check each request's location, not only its community board field. BoardStat 2.0 does not use that field: it places each request by its location.
- **Who it affects:** Anyone who used the original BoardStat's numbers for those boards from 2017 to November 2019.
- **More detail:** [Marble Hill](https://github.com/BetaNYC/BoardStat/issues/24) · [Community Board 1](https://github.com/BetaNYC/BoardStat/issues/36) · [311 Service Requests 2010 to 2019](https://data.cityofnewyork.us/d/76ig-c548)
- **Update 2019-11-21:** The Community Board 1 issue was closed that day with the note that it had been fixed.

## 2018-05-21: Version 0.6a, the Borough Edition

- **Tags:** Site
- **What changed:** One dashboard per community board became five borough dashboards. Each had a board picker, so you could look at one board, compare several, or look at parks by their board number.
- **More detail:** [README change log](README.md) · [History](v2/site/about.html#history-h)

## 2018-04-16: Version 0.5e, one date filter for every page

- **Tags:** Site, Data
- **What changed:** The date filter stayed the same as you moved from page to page, and the data tables became sharper. Data came from NYC Open Data's 311 dataset; by May 14, 2018, the README said it streamed 10,000 rows per query through 12 special views of that dataset.
- **More detail:** [README change log](README.md) · [The data feed](https://github.com/BetaNYC/BoardStat/issues/14)

## 2017-05-18: BoardStat begins, for Manhattan's community boards

- **Tags:** Site
- **What changed:** BoardStat started as a 311 tool in Power BI, conceived with the office of then-Manhattan Borough President Gale A. Brewer and built by BetaNYC's Civic Innovation Fellows and staff. Its GitHub repository opened on this date. The first issues, in June 2017, record feedback from district offices on the first dashboards.
- **More detail:** [History](v2/site/about.html#history-h) · [First issues](https://github.com/BetaNYC/BoardStat/issues?q=is%3Aissue+created%3A2017-06-20..2017-06-23)
