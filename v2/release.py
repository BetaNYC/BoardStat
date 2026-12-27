#!/usr/bin/env python3
"""Put BoardStat's pages on the live site, or put an older version back. Run it on the office Mac (see README.md).

    python3 v2/release.py look           what would change on the live site. Sends nothing.
    python3 v2/release.py send           save the live pages, look, ask, send, and check the live site
    python3 v2/release.py undo [NAME]    put a saved version back: the last one, or one from `saved`
    python3 v2/release.py saved          list the saved versions
    python3 v2/release.py check          is the live site exactly this checkout's pages?

What it promises:
- It sends only what is committed (a copy made with `git archive`), never a stray file, and never anything in data/. The
  nightly job owns data/, and can run at the same time.
- It never deletes anything on the server.
- Scripts and styles go first and pages last, so no page asks for a file that is not there yet.
- `send` stops before it touches the live site if the checkout is not merged master, if WHATS-CHANGED.md still has an
  "Unreleased" entry, or if the pages were not stamped. `look` says the same things and goes on.
- `send` and `undo` save the live pages first, so either one can be undone.

NAME can also be a folder, a .tar.gz of a site (as in ~/Backups/BetaNYC/map-versions/), or a git tag or commit.
--to, --url and --backups point it at other folders: the tests run all of it on this computer.
Standard library, git, rsync and ssh only.
"""
import argparse
import concurrent.futures as cf
import datetime as dt
import filecmp
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

V2 = Path(__file__).resolve().parent
REPO = V2.parent
sys.path.insert(0, str(V2 / "pipeline"))
from site_location import REMOTE_DIR, SITE  # noqa: E402

BACKUPS = Path.home() / "Backups" / "BetaNYC" / "boardstat-site"
NIGHTLY_JOB = Path.home() / "Library" / "LaunchAgents" / "nyc.betanyc.boardstat-nightly.plist"
DATA = ("/data/", "/data-next/", "/data-old/")  # the nightly job's own folders (publish() in boardstat_nightly.py)
VERSION = "version.txt"  # says which commit is live


class Stop(Exception):
    """Something is not right. Nothing was sent, or the message says what was."""


def say(text: str = "") -> None:
    print(text, flush=True)


def run(*cmd: str, **kw) -> str:
    r = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, **kw)
    if r.returncode:
        raise Stop(f"`{' '.join(str(c) for c in cmd[:3])} …` failed ({r.returncode}): {(r.stderr or r.stdout).strip()[:500]}")
    return r.stdout


def git(*args: str) -> str:
    return run("git", "-C", REPO, *args).strip()


# ------------------------------------------------------------------ where things are


def server() -> tuple[str, list[str]]:
    """The live folder for rsync, and how to reach it. The account and its key are written once, in the nightly job."""
    src = (V2 / "pipeline" / "boardstat_nightly.py").read_text()
    host = re.search(r'^SSH_HOST = "([^"]+)"', src, re.M)[1]
    key = Path.home() / ".ssh" / re.search(r'^SSH_KEY = .*"([\w.]+)"$', src, re.M)[1]
    return f"{host}:{REMOTE_DIR}/", ["-e", f"ssh -i {key} -o BatchMode=yes -o ConnectTimeout=20"]


class Site:
    """The site to work on: the live one, or a folder on this computer (--to)."""

    def __init__(self, to: str | None, url: str | None):
        self.local = to is not None
        self.dest, self.reach = (f"{Path(to).resolve()}/", []) if to else server()
        self.url = (url or (None if to else SITE))

    def rsync(self, *args: str) -> str:
        return run("rsync", "-rc", *self.reach, *args)

    def get(self, path: str, headers: dict | None = None) -> tuple[int, bytes]:
        req = urllib.request.Request(self.url + path, headers={"User-Agent": "boardstat-release", "Cache-Control": "no-cache", **(headers or {})})
        for attempt in (1, 2, 3):
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    return r.status, r.read()
            except urllib.error.HTTPError as e:
                return e.code, b""
            except OSError:
                if attempt == 3:
                    return 0, b""
                time.sleep(2)
        raise AssertionError


# ------------------------------------------------------------------ what to send


def stage(ref: str, into: Path) -> str:
    """Copy the site as it is in commit `ref` into a folder, without data/. Gives back the commit."""
    sha = git("rev-parse", "--short=9", f"{ref}^{{commit}}")
    tar = into / "site.tar"
    run("git", "-C", REPO, "archive", "-o", tar, sha, "v2/site")
    with tarfile.open(tar) as t:
        t.extractall(into, filter="data")
    site = into / "v2" / "site"
    shutil.rmtree(site / "data", ignore_errors=True)
    (site / VERSION).write_text(f"BoardStat {sha}\n{git('log', '-1', '--format=%cs %s', sha)}\n")
    return sha


def unpack(name: str, backups: Path, into: Path) -> Path:
    """A copy of the pages of a saved version: its name in the backups folder, a folder, a .tar.gz, or a commit."""
    site = into / "site"
    for p in (backups / name, Path(name).expanduser()):
        if p.is_dir():
            shutil.copytree(p, site, ignore=lambda at, names: [d.strip("/") for d in DATA] if Path(at) == p else [])
        elif p.is_file() and p.name.endswith((".tar.gz", ".tgz")):
            with tarfile.open(p) as t:
                t.extractall(site, filter="data")
        else:
            continue
        # Version 1.x has no version file, and nothing is deleted on the server: without this the one of the version that is undone stays.
        if not (site / VERSION).is_file():
            (site / VERSION).write_text(f"BoardStat from before version 2.0\nput back from {p.name}\n")
        return site
    try:
        stage(name, into)
    except Stop:
        raise Stop(f'There is no saved version, folder, .tar.gz or commit named "{name}". `python3 v2/release.py saved` lists the saved ones.') from None
    return into / "v2" / "site"


def files(site: Path) -> list[str]:
    return sorted(p.relative_to(site).as_posix() for p in site.rglob("*") if p.is_file() and p.relative_to(site).parts[0] != "data" and p.name not in (".gitkeep", ".DS_Store"))


def whole(site: Path) -> None:
    """A folder with no front page, or hardly any files, is not a BoardStat."""
    have = files(site)
    if len(have) < 20 or not {"index.html", "explore.html"} <= set(have) or not {"js/explore.js", "js2/explore.js"} & set(have):  # 1.x has js/
        raise Stop(f"{site} does not look like a whole BoardStat ({len(have)} files). Nothing was sent.")


# ------------------------------------------------------------------ checks before sending


def problems() -> list[str]:
    """What is wrong with sending this checkout. Empty: nothing."""
    bad = []
    if git("status", "--porcelain"):
        bad.append("This checkout has changes that are not committed.")
    try:
        git("fetch", "--quiet", "origin", "master")
        if git("rev-parse", "HEAD") != git("rev-parse", "origin/master"):
            bad.append("This checkout is not merged master. Run: git switch master && git pull")
    except Stop as e:
        bad.append(f"GitHub did not answer, so this checkout cannot be compared with merged master. {e}")
    if NIGHTLY_JOB.exists() and str(REPO) in " ".join(plistlib.loads(NIGHTLY_JOB.read_bytes()).get("ProgramArguments", [])):
        bad.append("The nightly job runs from this checkout. Use another one, so a release never changes the code it runs.")
    notes = ["WHATS-CHANGED.md"]
    for what, cmd in {
        "What's changed": ["whats_changed.py", "check", *notes, "--release"],
        "The What's changed page": ["whats_changed.py", "render", *notes, "--format", "fragment", "--into", "v2/site/whats-changed.html",
                                    "--site-prefix", "v2/site/", "--repo-url", "https://github.com/BetaNYC/BoardStat", "--check"],
        "The version stamps": ["stamp_assets.py", "--check"],
    }.items():
        r = subprocess.run([sys.executable, str(V2 / cmd[0]), *cmd[1:]], cwd=REPO, capture_output=True, text=True)
        if r.returncode:
            lines = (r.stderr + r.stdout).strip().splitlines()
            bad.append(f"{what}: {next((x for x in lines if ' error ' in x), lines[-1])[:300]}")
    if shutil.which("node"):
        r = subprocess.run(["node", "--test", "v2/tests-js/"], cwd=REPO, capture_output=True, text=True)
        if r.returncode:
            bad.append("The JavaScript tests fail. Run: node --test v2/tests-js/")
    return bad


# ------------------------------------------------------------------ save, look, send, check


def save(site: Site, backups: Path, why: str) -> Path:
    """Copy the pages that are on the site now to this computer. Gives back the folder.
    rsync only touches this computer's own disk: macOS may not let it use an outside drive or a network one, where the
    backups can be. Python may, so Python does that part, here and in unpack()."""
    now = dt.datetime.now().strftime("%Y-%m-%d-%H%M%S")
    folder = backups / f"{now}-before-{why}"
    while folder.exists():
        folder = folder.with_name(folder.name + "-again")
    part = backups / f".{folder.name}.part"  # a save that was cut off never looks like a whole one
    with tempfile.TemporaryDirectory() as tmp:
        site.rsync("-t", *(f"--exclude={d}" for d in DATA), site.dest, f"{tmp}/")
        whole(Path(tmp))
        shutil.copytree(tmp, part, dirs_exist_ok=True)
        same, *_ = filecmp.cmpfiles(tmp, part, names := files(Path(tmp)), shallow=False)
        if len(same) != len(names):
            raise Stop(f"{len(names) - len(same)} files in {part} are not what the site has. Nothing was sent.")
    part.rename(folder)
    say(f"Saved the {len(files(folder))} files that are there now: {folder}")
    return folder


def changes(site: Site, pages: Path) -> list[str]:
    """Which files would change or be new, scripts first. Sends nothing."""
    out = []
    for args in STEPS:
        lines = site.rsync("-n", "--itemize-changes", *args, f"{pages}/", site.dest).splitlines()
        out += [m[2] for line in lines if (m := re.match(r"([<>]f\S*)\s+(.+)", line))]
    if stray := [p for p in out if p.startswith("data")]:
        raise Stop(f"This would change the nightly job's data ({stray[0]}). Nothing was sent.")
    return out


SAFE = ["--exclude=.gitkeep", "--exclude=.DS_Store", *(f"--exclude={d}" for d in DATA)]
STEPS = (  # everything but the pages, then the pages
    [*SAFE, "--exclude=*.html"],
    ["--include=/*.html", "--exclude=*"],
)


def put(site: Site, pages: Path) -> None:
    for args in STEPS:
        site.rsync("--chmod=D755,F644", *args, f"{pages}/", site.dest)


def data_as_of(site: Site) -> str | None:
    code, body = site.get(f"data/manifest.json?at={time.time()}")
    try:
        return json.loads(body)["generated_at"] if code == 200 else None
    except (ValueError, KeyError):
        return None


def check(site: Site, pages: Path, data_before: str | None = None) -> list[str]:
    """Ask the site for every file and compare it with what was sent. Then ask for the data the pages need."""
    bad, stamp = [], int(time.time())

    def one(name: str) -> str | None:
        code, body = site.get(f"{name}?release={stamp}")
        want = (pages / name).read_bytes()
        return None if body == want else f"{name}: {'the site has something else' if code == 200 else f'HTTP {code}' if code else 'no answer'}"

    names = files(pages)
    with cf.ThreadPoolExecutor(6) as pool:
        bad += [x for x in pool.map(one, names) if x]
    if site.get("")[1] != (pages / "index.html").read_bytes():
        bad.append("The front page's own address does not give the front page that was sent. It can be a minute behind; run `check` again.")
    if (at := data_as_of(site)) is None:
        bad.append("data/manifest.json did not load: the nightly data may be gone.")
    elif data_before and at < data_before:
        bad.append(f"The data is older than before ({at}, it was {data_before}).")
    if site.get("data/basemap/basemap.json")[0] != 200 or site.get("data/basemap/nyc.pmtiles", {"Range": "bytes=0-6"})[1][:7] != b"PMTiles":
        bad.append("The street map (data/basemap/) did not load.")
    if not bad:
        say(f"Checked: all {len(names)} files on {site.url} are the ones that were sent. The data (made {at}) and the street map are there.")
    return bad


LOOK_AT = """Now look at it yourself, in a real browser, on a computer and a phone:
  {url}                                     the front page
  {url}explore.html?geo=cd&id=306           a district
  {url}explore.html?geo=boro&id=brooklyn    a borough
  {url}explore.html?geo=cd&id=306&3d=1      3D
  {url}district.html?geo=cd&id=306          an old link: it opens the map
  {url}address.html?geo=cd&id=306&addr=191%20UNION%20STREET
  {url}about.html"""


def ask(word: str, yes: bool) -> None:
    if yes:
        return
    try:
        answer = input(f'Type "{word}" to go on: ')
    except EOFError:
        answer = ""
    if answer.strip().lower() != word:
        raise Stop("Nothing was sent.")


def show(changed: list[str]) -> None:
    say(f"{len(changed)} files would change or be new:" if changed else "Nothing would change.")
    for p in changed:
        say(f"  {p}")


def release(site: Site, pages: Path, backups: Path, why: str, word: str, yes: bool) -> None:
    whole(pages)
    changed = changes(site, pages)
    show(changed)
    if not [p for p in changed if p != VERSION or word == "undo"]:  # a send that was cut off can have sent only that file
        say("The site already has these pages.")
        return
    ask(word, yes)
    before = save(site, backups, why)
    at = data_as_of(site) if site.url else None
    put(site, pages)
    say(f"Sent {len(changed)} files to {site.url or site.dest}")
    bad = check(site, pages, at) if site.url else []
    back = f"To undo: python3 v2/release.py undo {before.name}"
    if bad:
        raise Stop("\n".join(["The site is not right after sending:", *(f"  {b}" for b in bad), back]))
    say(back)
    if site.url:
        say(LOOK_AT.format(url=site.url))


def saved(backups: Path) -> list[Path]:
    """The saved versions, oldest first."""
    return sorted(p for p in backups.glob("*") if p.is_dir() and not p.name.startswith(".") and (p / "index.html").is_file()) if backups.is_dir() else []


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("do", choices=["look", "send", "undo", "saved", "check"])
    ap.add_argument("name", nargs="?", help="undo: which saved version")
    ap.add_argument("--to", help="a folder on this computer instead of the live site")
    ap.add_argument("--url", help="where that folder is served, for the check")
    ap.add_argument("--backups", type=Path, default=BACKUPS, help=f"where saved versions are ({BACKUPS})")
    ap.add_argument("--yes", action="store_true", help="do not ask")
    a = ap.parse_args(argv)
    site = Site(a.to, a.url)
    lock = a.backups / ".release.lock"
    held = False
    try:
        with tempfile.TemporaryDirectory() as tmp:
            if a.do == "saved":
                for p in saved(a.backups):
                    v = p / VERSION
                    say(f"{p.name}   {' '.join(v.read_text().split(chr(10))[:2]) if v.is_file() else 'from before version 2.0'}")
                return 0
            if a.do in ("send", "undo"):
                a.backups.mkdir(parents=True, exist_ok=True)
                try:
                    os.close(os.open(lock, os.O_CREAT | os.O_EXCL))
                    held = True
                except FileExistsError:
                    raise Stop(f"Another release is running. If you are sure it is not, delete {lock}") from None
            if a.do == "undo":
                if not a.name and not saved(a.backups):
                    raise Stop(f"There is no saved version in {a.backups}.")
                name = a.name or saved(a.backups)[-1].name
                say(f"Putting back {name}")
                release(site, unpack(name, a.backups, Path(tmp)), a.backups, "undo", "undo", a.yes)
                return 0
            sha = stage("HEAD", Path(tmp))
            pages = Path(tmp) / "v2" / "site"
            if a.do == "check":
                if not site.url:
                    raise Stop("Say where the folder is served, with --url.")
                if bad := check(site, pages):
                    raise Stop("\n".join([f"The site is not commit {sha}:", *(f"  {b}" for b in bad)]))
                return 0
            bad = problems()
            for b in bad:
                say(f"NOT READY: {b}")
            if a.do == "look":
                show(changes(site, pages))
                say("This only looked. Nothing was sent.")
                return 1 if bad else 0
            if bad:
                raise Stop("Nothing was sent.")
            release(site, pages, a.backups, sha, "send", a.yes)
            return 0
    except Stop as e:
        say(f"STOPPED. {e}")
        return 1
    finally:
        if held:
            lock.unlink(missing_ok=True)


if __name__ == "__main__":
    sys.exit(main())
