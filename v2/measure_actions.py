#!/usr/bin/env python3
"""Measure BoardStat page phases and interactive user actions on phone and desktop.

Uses the same network and CPU throttling model as the shared speed script:
- Phone: 390x844 viewport, 1.6 Mbps downlink, 150 ms RTT, 4x CPU slowdown.
- Desktop: 1440x900 viewport, unthrottled.

Supports both HTTPS (live site) and plain HTTP (local before/after builds) through
the same local throttling proxy so local comparisons use identical slow-4G conditions.

Usage:
  uv run -q --python 3.13 --with playwright python v2/measure_actions.py breakdown URL [--phone] [--repeat] [--runs 3]
  uv run -q --python 3.13 --with playwright python v2/measure_actions.py actions BASE_URL [--phone] [--runs 3]
"""
from __future__ import annotations

import argparse
import asyncio
import json
import statistics as st
import time
from urllib.parse import urlsplit

from playwright.async_api import async_playwright


class ThrottleProxy:
    """Local HTTP/HTTPS proxy that counts response bytes and optionally throttles downlink."""

    def __init__(self, bps: float, rtt: float) -> None:
        self.bps = bps
        self.rtt = rtt
        self.free = 0.0
        self.reset()

    def reset(self) -> None:
        self.down = 0
        self.last = time.monotonic()
        self.hosts: dict[str, int] = {}

    async def start(self) -> int:
        self.srv = await asyncio.start_server(self._client, "127.0.0.1", 0)
        return self.srv.sockets[0].getsockname()[1]

    async def stop(self) -> None:
        self.srv.close()
        await self.srv.wait_closed()

    async def _client(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            raw_head = await reader.readuntil(b"\r\n\r\n")
            first_line = raw_head.split(b"\r\n", 1)[0].decode("latin1")
            method, target, version = first_line.split(" ", 2)
            if method == "CONNECT":
                host, port_s = target.rsplit(":", 1)
                if self.rtt:
                    await asyncio.sleep(self.rtt)
                ur, uw = await asyncio.open_connection(host, int(port_s))
                writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                await writer.drain()
                await asyncio.gather(
                    self._pipe(reader, uw, None),
                    self._pipe(ur, writer, host),
                    return_exceptions=True,
                )
            else:
                # Plain HTTP proxy request (for local http://127.0.0.1:... builds).
                u = urlsplit(target)
                host = u.hostname or "127.0.0.1"
                port = u.port or 80
                path = u.path or "/"
                if u.query:
                    path += "?" + u.query
                headers_rest = raw_head.split(b"\r\n", 1)[1]
                # Force Connection: close so each request cleanly drains through the throttler.
                lines = [ln for ln in headers_rest.split(b"\r\n") if not ln.lower().startswith((b"proxy-connection:", b"connection:"))]
                rebuilt = f"{method} {path} {version}\r\n".encode("latin1") + b"\r\n".join(lines[:-2]) + b"\r\nConnection: close\r\n\r\n"
                if self.rtt:
                    await asyncio.sleep(self.rtt)
                ur, uw = await asyncio.open_connection(host, port)
                uw.write(rebuilt)
                await uw.drain()
                await asyncio.gather(
                    self._pipe(reader, uw, None),
                    self._pipe(ur, writer, host),
                    return_exceptions=True,
                )
        except Exception:
            pass
        finally:
            try:
                writer.close()
            except Exception:
                pass

    async def _pipe(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, host: str | None) -> None:
        q: asyncio.Queue[tuple[float, bytes] | None] = asyncio.Queue(64)

        async def out() -> None:
            while (item := await q.get()) is not None:
                t, data = item
                delay = t - time.monotonic()
                if delay > 0:
                    await asyncio.sleep(delay)
                writer.write(data)
                await writer.drain()
                if host:
                    self.last = time.monotonic()
            try:
                writer.close()
            except Exception:
                pass

        task = asyncio.create_task(out())
        try:
            while data := await reader.read(8192):
                now = time.monotonic()
                t = now + (self.rtt if host else 0.0)
                if host:
                    self.down += len(data)
                    self.hosts[host] = self.hosts.get(host, 0) + len(data)
                    if self.bps:
                        self.free = max(self.free, t) + len(data) / self.bps
                        t = self.free
                await q.put((t, data))
        finally:
            await q.put(None)
            await task


OBS_SCRIPT = """
window.__m = { lcp: 0, tbt: 0, longTasks: [] };
new PerformanceObserver((l) => {
  for (const e of l.getEntries()) window.__m.lcp = e.startTime;
}).observe({ type: 'largest-contentful-paint', buffered: true });
new PerformanceObserver((l) => {
  for (const e of l.getEntries()) {
    window.__m.tbt += Math.max(0, e.duration - 50);
    window.__m.longTasks.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) });
  }
}).observe({ type: 'longtask', buffered: true });
"""


def classify_resource(url: str) -> str:
    if "basemap/" in url or url.endswith((".pmtiles", ".pbf")) or "sprites/" in url:
        return "basemap"
    if "data.beta.nyc" in url or "/data/" in url or url.endswith((".parquet", ".geojson")):
        return "data"
    if "cdn.jsdelivr.net" in url or "extensions.duckdb.org" in url:
        return "cdn_libs"
    if "googletagmanager" in url or "goatcounter" in url:
        return "analytics"
    if url.endswith((".js", ".mjs")) or ".js?" in url:
        return "app_js"
    if url.endswith(".css") or ".css?" in url:
        return "app_css"
    return "html_other"


async def collect_cdp_metrics(cdp) -> dict[str, float]:
    res = await cdp.send("Performance.getMetrics")
    return {m["name"]: m["value"] for m in res.get("metrics", [])}


async def run_visit(page, cdp, proxy: ThrottleProxy, url: str, limit: int) -> dict:
    reqs = [0]

    def on_req(_):
        reqs[0] += 1

    page.on("request", on_req)
    proxy.reset()
    m0 = await collect_cdp_metrics(cdp)
    t0 = time.monotonic()
    await page.goto(url, wait_until="commit", timeout=limit * 1000)

    first_numbers_s = None
    fully_ready_s = None
    is_address = "address.html" in url
    is_choose = "choose.html" in url

    while time.monotonic() - t0 < limit:
        now = time.monotonic()
        if first_numbers_s is None or fully_ready_s is None:
            try:
                state = await page.evaluate(
                    """([isAddr, isChoose]) => {
                      if (isAddr) {
                        const st = document.getElementById('status')?.textContent || '';
                        const ok = /requests? match/.test(st);
                        return { nums: ok, ready: ok };
                      }
                      if (isChoose) {
                        const asOf = document.getElementById('as-of')?.textContent || '';
                        const opts = document.querySelectorAll('#district-select option').length;
                        const ok = opts > 0 && !asOf.includes('Loading');
                        return { nums: ok, ready: ok };
                      }
                      const total = document.getElementById('total')?.textContent || '';
                      const nums = /\\d/.test(total) && !total.startsWith('Loading');
                      const ready = document.body?.dataset?.ready === '1' && Boolean(window.boardstatMap?.ready);
                      return { nums, ready };
                    }""",
                    [is_address, is_choose],
                )
                if first_numbers_s is None and state["nums"]:
                    first_numbers_s = now - t0
                if fully_ready_s is None and state["ready"]:
                    fully_ready_s = now - t0
            except Exception:
                pass
        if (now - proxy.last >= 3.0) and (now - t0 >= 4.0) and (fully_ready_s is not None or now - t0 >= 15.0):
            break
        await asyncio.sleep(0.1)

    m1 = await collect_cdp_metrics(cdp)
    perf = await page.evaluate(
        """() => {
          const nav = performance.getEntriesByType('navigation')[0];
          const res = performance.getEntriesByType('resource').map((r) => ({
            name: r.name,
            start: Math.round(r.startTime),
            end: Math.round(r.responseEnd),
            dur: Math.round(r.duration),
            wait: Math.round(r.responseStart - r.requestStart),
            transfer: r.transferSize || 0,
            decoded: r.decodedBodySize || 0,
          }));
          return {
            fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0,
            lcp: window.__m.lcp,
            tbt: window.__m.tbt,
            longTasks: window.__m.longTasks,
            nav_dcl: nav ? nav.domContentLoadedEventEnd : 0,
            resources: res,
          };
        }"""
    )
    page.remove_listener("request", on_req)

    by_cat: dict[str, dict[str, float]] = {}
    for r in perf["resources"]:
        cat = classify_resource(r["name"])
        slot = by_cat.setdefault(cat, {"count": 0, "transfer_kb": 0.0, "max_end_ms": 0.0, "min_start_ms": 1e9})
        slot["count"] += 1
        slot["transfer_kb"] += r["transfer"] / 1000.0
        slot["max_end_ms"] = max(slot["max_end_ms"], r["end"])
        slot["min_start_ms"] = min(slot["min_start_ms"], r["start"])
    for slot in by_cat.values():
        slot["transfer_kb"] = round(slot["transfer_kb"], 1)
        if slot["min_start_ms"] == 1e9:
            slot["min_start_ms"] = 0

    return {
        "fcp_s": round(perf["fcp"] / 1000.0, 2),
        "lcp_s": round(perf["lcp"] / 1000.0, 2),
        "first_numbers_s": round(first_numbers_s, 2) if first_numbers_s is not None else None,
        "fully_ready_s": round(fully_ready_s, 2) if fully_ready_s is not None else None,
        "last_byte_s": round(proxy.last - t0, 2),
        "blocked_s": round(perf["tbt"] / 1000.0, 2),
        "script_s": round(m1.get("ScriptDuration", 0) - m0.get("ScriptDuration", 0), 2),
        "layout_s": round(
            (m1.get("LayoutDuration", 0) - m0.get("LayoutDuration", 0))
            + (m1.get("RecalcStyleDuration", 0) - m0.get("RecalcStyleDuration", 0)),
            2,
        ),
        "heap_mb": round(m1.get("JSHeapUsedSize", 0) / 1e6, 1),
        "mb": round(proxy.down / 1e6, 2),
        "requests": reqs[0],
        "hosts_mb": {k: round(v / 1e6, 2) for k, v in sorted(proxy.hosts.items(), key=lambda x: -x[1])[:6]},
        "categories": by_cat,
        "slowest_resources": sorted(perf["resources"], key=lambda r: -r["end"])[:10],
    }


def summarize_runs(rows: list[dict]) -> dict:
    keys = ["fcp_s", "lcp_s", "first_numbers_s", "fully_ready_s", "last_byte_s", "blocked_s", "script_s", "layout_s", "heap_mb", "mb", "requests"]
    out = {}
    for k in keys:
        vals = [r[k] for r in rows if r[k] is not None]
        out[k] = round(st.median(vals), 2) if vals else None
    return out


async def cmd_breakdown(args: argparse.Namespace) -> None:
    proxy = ThrottleProxy(1.6e6 / 8 if args.phone else 0, 0.15 if args.phone else 0)
    port = await proxy.start()
    first_runs, again_runs = [], []
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(
                channel="chromium",
                args=["--use-angle=metal", "--disable-quic", "--proxy-bypass-list=<-loopback>"],
                proxy={"server": f"http://127.0.0.1:{port}"},
            )
            for _ in range(args.runs):
                ctx = await browser.new_context(
                    viewport={"width": 390, "height": 844} if args.phone else {"width": 1440, "height": 900},
                    is_mobile=args.phone,
                    has_touch=args.phone,
                    device_scale_factor=2,
                )
                await ctx.add_init_script(OBS_SCRIPT)
                page = await ctx.new_page()
                cdp = await ctx.new_cdp_session(page)
                await cdp.send("Performance.enable")
                if args.phone:
                    await cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
                first_runs.append(await run_visit(page, cdp, proxy, args.url, args.limit))
                if args.repeat:
                    await page.goto("about:blank")
                    again_runs.append(await run_visit(page, cdp, proxy, args.url, args.limit))
                await ctx.close()
            await browser.close()
    finally:
        await proxy.stop()

    print(
        json.dumps(
            {
                "url": args.url,
                "device": "phone" if args.phone else "desktop",
                "runs": args.runs,
                "first": summarize_runs(first_runs),
                "again": summarize_runs(again_runs) if again_runs else None,
                "hosts_mb": first_runs[-1]["hosts_mb"],
                "categories": first_runs[-1]["categories"],
                "slowest_resources": first_runs[-1]["slowest_resources"],
            },
            indent=2,
        )
    )


async def time_action(page, cdp, proxy: ThrottleProxy, trigger, wait_done) -> dict:
    proxy.reset()
    m0 = await collect_cdp_metrics(cdp)
    await page.evaluate("window.__m.tbt = 0")
    t0 = time.monotonic()
    await trigger()
    await wait_done()
    elapsed = time.monotonic() - t0
    m1 = await collect_cdp_metrics(cdp)
    tbt = await page.evaluate("window.__m.tbt")
    return {
        "s": round(elapsed, 2),
        "mb": round(proxy.down / 1e6, 2),
        "script_s": round(m1.get("ScriptDuration", 0) - m0.get("ScriptDuration", 0), 2),
        "blocked_s": round(tbt / 1000.0, 2),
    }


async def cmd_actions(args: argparse.Namespace) -> None:
    proxy = ThrottleProxy(1.6e6 / 8 if args.phone else 0, 0.15 if args.phone else 0)
    port = await proxy.start()
    base = args.base.rstrip("/")
    results: dict[str, list[dict]] = {
        "pick_cd306": [],
        "open_changes_tab": [],
        "open_response_tab": [],
        "toggle_3d": [],
        "change_dates_6yr": [],
    }
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(
                channel="chromium",
                args=["--use-angle=metal", "--disable-quic", "--proxy-bypass-list=<-loopback>"],
                proxy={"server": f"http://127.0.0.1:{port}"},
            )
            for _ in range(args.runs):
                ctx = await browser.new_context(
                    viewport={"width": 390, "height": 844} if args.phone else {"width": 1440, "height": 900},
                    is_mobile=args.phone,
                    has_touch=args.phone,
                    device_scale_factor=2,
                )
                await ctx.add_init_script(OBS_SCRIPT)
                page = await ctx.new_page()
                cdp = await ctx.new_cdp_session(page)
                await cdp.send("Performance.enable")
                if args.phone:
                    await cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})

                await page.goto(f"{base}/explore.html", wait_until="commit", timeout=120_000)
                await page.wait_for_function("() => document.body?.dataset?.ready === '1' && window.boardstatMap?.ready", timeout=120_000)

                # Action 1: Pick a district (Brooklyn CD 6, id 306)
                async def do_pick():
                    await page.evaluate("void window.boardstatMap.setArea('cd', '306')")

                async def wait_pick():
                    await page.wait_for_function(
                        "() => window.boardstatMap?.id === '306' && window.boardstatMap?.ready && !document.getElementById('total').textContent.includes('Loading')",
                        timeout=180_000,
                    )

                results["pick_cd306"].append(await time_action(page, cdp, proxy, do_pick, wait_pick))

                # Action 2: Open Changes tab
                async def do_changes():
                    await page.locator("#tabs [data-t='changes']").click()

                async def wait_changes():
                    await page.wait_for_function(
                        "() => !document.getElementById('page').hidden && document.querySelectorAll('#page tbody tr').length > 0",
                        timeout=60_000,
                    )

                results["open_changes_tab"].append(await time_action(page, cdp, proxy, do_changes, wait_changes))

                # Action 3: Open Response tab (fetches closed_date column on demand)
                async def do_response():
                    await page.locator("#tabs [data-t='response']").click()

                async def wait_response():
                    await page.wait_for_function(
                        "() => document.getElementById('page').innerText.includes('By problem')",
                        timeout=180_000,
                    )

                results["open_response_tab"].append(await time_action(page, cdp, proxy, do_response, wait_response))

                # Return to Map tab before testing 3D and date range
                await page.locator("#tabs [data-t='map']").click()
                await page.wait_for_function("() => !document.getElementById('stage').hidden", timeout=30_000)

                # Action 4: Turn on 3D layer
                async def do_3d():
                    await page.locator("#tilt").click()

                async def wait_3d():
                    await page.wait_for_function(
                        "() => window.boardstatMap.map.getPitch() >= 40 && window.boardstatMap.columns.drawn() > 0 && !window.boardstatMap.map.isMoving()",
                        timeout=60_000,
                    )

                results["toggle_3d"].append(await time_action(page, cdp, proxy, do_3d, wait_3d))

                # Return to flat view before changing dates
                await page.locator("#tilt").click()
                await page.wait_for_function("() => window.boardstatMap.map.getPitch() < 5 && !window.boardstatMap.map.isMoving()", timeout=30_000)

                # Action 5: Change Start Year to 2020 (6-year range)
                if await page.locator("#panel").is_hidden():
                    await page.locator("#open").click()
                if not await page.locator("#dates").evaluate("el => el.open"):
                    await page.locator("#dates summary").click()

                async def do_dates():
                    await page.locator("#dates [data-e='0'][data-u='y']").select_option("2020")

                async def wait_dates():
                    await page.wait_for_function(
                        "() => window.boardstatMap?.from?.startsWith('2020') && window.boardstatMap?.ready && !document.getElementById('total').textContent.includes('Loading')",
                        timeout=240_000,
                    )

                results["change_dates_6yr"].append(await time_action(page, cdp, proxy, do_dates, wait_dates))

                await ctx.close()
            await browser.close()
    finally:
        await proxy.stop()

    summary = {
        name: {k: round(st.median(r[k] for r in runs), 2) for k in runs[0]}
        for name, runs in results.items()
    }
    print(json.dumps({"base": base, "device": "phone" if args.phone else "desktop", "runs": args.runs, "actions": summary}, indent=2))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="mode", required=True)

    b = sub.add_parser("breakdown")
    b.add_argument("url")
    b.add_argument("--phone", action="store_true")
    b.add_argument("--repeat", action="store_true")
    b.add_argument("--runs", type=int, default=3)
    b.add_argument("--limit", type=int, default=180)

    a = sub.add_parser("actions")
    a.add_argument("base")
    a.add_argument("--phone", action="store_true")
    a.add_argument("--runs", type=int, default=3)

    args = ap.parse_args()
    asyncio.run(cmd_breakdown(args) if args.mode == "breakdown" else cmd_actions(args))


if __name__ == "__main__":
    main()
