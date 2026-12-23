#!/usr/bin/env python3
"""Pull vacancies off LinkedIn's public jobs-guest endpoints.

No login, no cookies, no LinkedIn session — the two endpoints used here are the
ones that serve LinkedIn's logged-out job pages, and they answer plain HTML:

  seeMoreJobPostings/search  -> a page of 10 job cards
  jobPosting/<jobId>         -> one full posting, description included

Subcommands
  collect  search and fetch together, interruptible and resumable — the one
           to use for a real run. Detached by default: it returns at once and
           the run goes on without this terminal (see cmd_collect, collect_run)
  collect-status
           whether a collect runs, how far it got, how it ended, what next
  search   run the configured queries, drop anything already in the ledger,
           print the new job ids as JSON
  fetch    fetch full postings for job ids, print them as JSON
  record   append verdicts to the ledger so the next run skips them
  ledger   summarise what has been judged so far

Everything is stdlib. Run with python3, no install step.
"""

import argparse
import gzip
import html
import json
import os
import random
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
import data_dir

FILTERS_PATH = data_dir.resolve("linkedin", "filters.json")
LEDGER_PATH = data_dir.resolve("linkedin", "ledger.json")

SEARCH_URL = "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search"
POSTING_URL = "https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{job_id}"

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36")

PAGE_SIZE = 10          # the endpoint returns 10 cards regardless of what you ask
MAX_START = 975         # start=1000 answers 400
MAX_PAGES = MAX_START // PAGE_SIZE + 1   # the backstop; the empty page ends it first
STALL_PAGES = 2         # consecutive all-repeat pages before calling it done
# Parallel description fetches. Guest reads carry no cookies, so the account
# is never exposed, but the IP is the one the candidate's browser uses and
# LinkedIn throttles bursts - so the ceiling stays low whatever is asked for.
MAX_FETCH_WORKERS = 10
SNAPSHOT_EVERY = 25     # collect rewrites its output after this many descriptions


# --------------------------------------------------------------------------
# http
# --------------------------------------------------------------------------

# One cooldown shared by every thread: when LinkedIn answers 429, all the
# workers back off, not only the one that was told to.
_cooldown_lock = threading.Lock()
_cooldown_until = 0.0


def _start_cooldown(seconds):
    global _cooldown_until
    with _cooldown_lock:
        _cooldown_until = max(_cooldown_until, time.monotonic() + seconds)


def _wait_cooldown():
    while True:
        with _cooldown_lock:
            left = _cooldown_until - time.monotonic()
        if left <= 0:
            return
        _sleep(left)


def _sleep(seconds):
    """Every pause between retries goes through here, so tests need not wait."""
    time.sleep(seconds)


# How long a run waits out a network that is gone (DNS, refused, reset, a
# timeout) before it stops. On 2026-12-12 a single DNS failure killed a run
# on query 16 of 21; a short outage has to be survivable, a long one has to
# end in a clean, resumable stop instead of an hour of retries.
NETWORK_WAIT_LIMIT = 600
NETWORK_FIRST_PAUSE = 5.0
NETWORK_MAX_PAUSE = 120.0


class NetworkDown(Exception):
    """The network did not come back within NETWORK_WAIT_LIMIT seconds."""


def request(url, timeout=30):
    """The one HTTP request: decoded text, or the urllib/socket error as raised."""
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            raw = gzip.decompress(raw)
        return raw.decode("utf-8", "replace")


def get(url, tries=4, timeout=30):
    """GET with backoff. Returns decoded text, or None when the job is gone.

    An HTTP answer (429, 5xx) costs one of `tries`. A network failure does
    not: it is retried with growing pauses for up to NETWORK_WAIT_LIMIT
    seconds in all, and past that raises NetworkDown.
    """
    delay = 2.0
    attempt = 0
    waited, pause = 0.0, NETWORK_FIRST_PAUSE
    while attempt < tries:
        _wait_cooldown()
        try:
            return request(url, timeout=timeout)
        except urllib.error.HTTPError as e:
            # 404/410 means the posting was pulled; that is an answer, not a failure.
            if e.code in (404, 410):
                return None
            # 429 and 5xx are worth waiting out.
            if e.code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                sys.stderr.write(f"  http {e.code}, retrying in {delay:.0f}s\n")
                if e.code == 429:
                    _start_cooldown(delay)
                _sleep(delay)
                delay *= 2
                attempt += 1
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if waited >= NETWORK_WAIT_LIMIT:
                raise NetworkDown(f"no network for {fmt_duration(waited)}: {e}") from e
            step = min(pause, NETWORK_MAX_PAUSE, NETWORK_WAIT_LIMIT - waited)
            sys.stderr.write(f"  network: {e}, retrying in {step:.0f}s "
                             f"({fmt_duration(waited)} waited so far)\n")
            _sleep(step)
            waited += step
            pause *= 2
    return None


def polite(stop=None):
    """LinkedIn throttles hard on bursts. Space the calls out.

    With a `stop` event the pause ends as soon as the run is interrupted.
    """
    delay = random.uniform(1.1, 2.4)
    if stop is None:
        time.sleep(delay)
    else:
        stop.wait(delay)


def fmt_duration(seconds):
    """12m05s — for progress lines on runs that take half an hour."""
    m, s = divmod(int(seconds), 60)
    return f"{m}m{s:02d}s"


# --------------------------------------------------------------------------
# html -> text
# --------------------------------------------------------------------------

def strip_tags(fragment):
    """Turn a description fragment into readable plain text.

    onetap's description field takes plain text with blank lines between
    paragraphs, so <br> and <li> become newlines and everything else goes.
    """
    t = fragment
    t = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", t)
    t = re.sub(r"(?i)<br\s*/?>", "\n", t)
    t = re.sub(r"(?i)</(p|div|h[1-6]|tr)\s*>", "\n\n", t)
    t = re.sub(r"(?i)<li\b[^>]*>", "\n- ", t)
    t = re.sub(r"(?i)</(ul|ol)\s*>", "\n", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = html.unescape(t)
    t = t.replace(" ", " ").replace("​", "")
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r" *\n *", "\n", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


# Amounts as postings actually write them: "20 000 - 25 000 PLN", "150 zł/h",
# "€6,500/month", "PLN 18000-24000". Deliberately loose — these are hints for
# the reader, not a parsed figure. Gate 4 still reads the line in context.
MONEY_RE = re.compile(
    r"(?:(?:PLN|EUR|USD|GBP|z\u0142|\u20ac|\$|\u00a3)\s?[\d][\d  .,]{2,}"
    r"|[\d][\d  .,]{2,}\s?(?:PLN|EUR|USD|GBP|z\u0142|\u20ac|\$|\u00a3|k\b))"
    r"(?:\s?(?:-|\u2013|\u2014|to|do)\s?[\d][\d  .,]{2,}\s?(?:PLN|EUR|USD|GBP|z\u0142)?)?"
    r"(?:\s?(?:/|per\s|za\s)?\s?(?:h|hour|godz|month|mies|year|rok|net|brutto|gross)\b)?",
    re.I)


def salary_hints(description, limit=6):
    """Lines from the description that look like they state pay."""
    if not description:
        return []
    hits = []
    for line in description.splitlines():
        if not MONEY_RE.search(line):
            continue
        line = line.strip()
        if line and line not in hits:
            hits.append(line[:240])
        if len(hits) >= limit:
            break
    return hits


def first(pattern, text, group=1, flags=re.S):
    m = re.search(pattern, text, flags)
    return html.unescape(re.sub(r"\s+", " ", m.group(group)).strip()) if m else None


# --------------------------------------------------------------------------
# search
# --------------------------------------------------------------------------

def canonical_link(job_id):
    """The stable per-job URL.

    Search cards carry per-request tracking noise (?position=&refId=&trackingId=)
    and a country host (pl.linkedin.com). Both vary between runs for the same
    job, so neither can be used as an identity key. onetap enforces one vacancy
    per link, which makes this canonical form the dedup key for the whole
    pipeline.
    """
    return f"https://www.linkedin.com/jobs/view/{job_id}"


def parse_cards(page_html):
    """Pull one page of job cards out of the search HTML."""
    out = []
    chunks = re.split(r"(?=<div class=\"base-card)", page_html)
    for c in chunks:
        m = re.search(r'data-entity-urn="urn:li:jobPosting:(\d+)"', c)
        if not m:
            continue
        job_id = m.group(1)
        out.append({
            "job_id": job_id,
            "link": canonical_link(job_id),
            "title": first(r'class="[^"]*base-search-card__title[^"]*"[^>]*>(.*?)</h3>', c),
            "company": first(r'class="[^"]*base-search-card__subtitle[^"]*"[^>]*>.*?<a[^>]*>(.*?)</a>', c)
                       or first(r'class="[^"]*base-search-card__subtitle[^"]*"[^>]*>(.*?)</h4>', c),
            "location": first(r'class="[^"]*job-search-card__location[^"]*"[^>]*>(.*?)</span>', c),
            "posted_at": first(r'<time[^>]*datetime="([^"]+)"', c),
        })
    return out


def resolve_pages(cli_cap, cfg_cap):
    """Reconcile --max-pages with the config. None on both sides means no cap."""
    caps = [c for c in (cli_cap, cfg_cap) if c]
    return min(caps) if caps else None


def run_search(query, max_pages=None, verbose=True, resume=None, on_page=None, stop=None):
    """Page through one configured query until it runs dry.

    max_pages=None means "to the end", which is the intended mode: the depth of
    a result set is not knowable up front, and capping it silently truncates.
    Measured 2026-09-10, keywords=React geoId=105076658 f_TPR=r1209600: the
    query holds 68 postings over 9 pages, of which a 3-page cap saw 28. Every
    page up to the last was full; the end announced itself with a 0-card page.

    Two stop conditions, because the endpoint has no total count:

      an empty page      the real terminator, and definitive.
      repeated pages     the sample drifts between requests, so a page can
                         re-serve cards already held without the set being
                         exhausted. One such page is normal and is pushed
                         through; STALL_PAGES in a row means the endpoint is
                         out of new results.

    For an interruptible run: `on_page` is handed {"start", "stalled", "found"}
    after every page — the position to carry on from — and that same dict comes
    back as `resume` to pick an interrupted query up where it stopped. A set
    `stop` event ends the paging early; the caller tells that apart from a
    finished query by checking the event.
    """
    params = {k: v for k, v in query.get("params", {}).items() if v not in (None, "")}
    found = dict(resume["found"]) if resume else {}
    stalled = resume["stalled"] if resume else 0
    first_page = resume["start"] // PAGE_SIZE if resume else 0
    limit = MAX_PAGES if max_pages is None else min(max_pages, MAX_PAGES)
    for page in range(first_page, limit):
        if stop is not None and stop.is_set():
            break
        start = page * PAGE_SIZE
        if start > MAX_START:
            break
        url = SEARCH_URL + "?" + urllib.parse.urlencode({**params, "start": start})
        page_html = get(url)
        if not page_html:
            break
        cards = parse_cards(page_html)
        if not cards:
            break
        fresh = 0
        for c in cards:
            if c["job_id"] not in found:
                found[c["job_id"]] = c
                fresh += 1
        if verbose:
            sys.stderr.write(f"  [{query['name']}] start={start} cards={len(cards)} "
                             f"new={fresh} total={len(found)}\n")
        stalled = stalled + 1 if fresh == 0 else 0
        if on_page:
            on_page({"start": start + PAGE_SIZE, "stalled": stalled, "found": found})
        if stalled >= STALL_PAGES:
            break
        polite(stop)
    return list(found.values())


# --------------------------------------------------------------------------
# posting detail
# --------------------------------------------------------------------------

def parse_posting(job_id, page_html):
    """Pull the full posting out of the jobPosting HTML."""
    job = {"job_id": job_id, "link": canonical_link(job_id)}

    job["title"] = (first(r'class="[^"]*topcard__title[^"]*"[^>]*>(.*?)</h[12]>', page_html)
                    or first(r'<h2[^>]*class="[^"]*top-card-layout__title[^"]*"[^>]*>(.*?)</h2>', page_html))
    job["company"] = first(r'class="[^"]*topcard__org-name-link[^"]*"[^>]*>(.*?)</a>', page_html)
    job["company_link"] = first(r'class="[^"]*topcard__org-name-link[^"]*"[^>]*href="([^"?]+)"', page_html)
    job["location"] = first(r'class="[^"]*topcard__flavor--bullet[^"]*"[^>]*>(.*?)</span>', page_html)
    job["posted_text"] = first(r'class="[^"]*posted-time-ago__text[^"]*"[^>]*>(.*?)</span>', page_html)
    job["applicants"] = first(r'class="[^"]*num-applicants__caption[^"]*"[^>]*>(.*?)</(?:span|figcaption)>', page_html)

    # description
    desc = None
    m = re.search(r'(?s)class="[^"]*show-more-less-html__markup[^"]*"[^>]*>(.*?)</div>', page_html)
    if m:
        desc = strip_tags(m.group(1))
    job["description"] = desc

    # "Seniority level", "Employment type", "Job function", "Industries"
    criteria = {}
    for blk in re.findall(r'(?s)<li class="description__job-criteria-item">(.*?)</li>', page_html):
        k = first(r'(?s)job-criteria-subheader[^>]*>(.*?)</h3>', blk)
        v = first(r'(?s)job-criteria-text[^"]*"[^>]*>(.*?)</span>', blk)
        if k and v:
            criteria[k.rstrip(":").strip()] = v
    job["criteria"] = criteria
    job["seniority"] = criteria.get("Seniority level")
    job["employment_type"] = criteria.get("Employment type")
    job["industries"] = criteria.get("Industries")

    # LinkedIn's logged-out view carries a compensation module only rarely (it is
    # absent from every Polish posting sampled), so the salary that matters for
    # Gate 4 nearly always has to come out of the description prose instead.
    job["salary_text"] = first(r'class="[^"]*compensation__salary[^"]*"[^>]*>(.*?)</div>', page_html)
    job["salary_hints"] = salary_hints(desc)

    job["ok"] = bool(job["description"])
    return job


def fetch_posting(job_id):
    page_html = get(POSTING_URL.format(job_id=job_id))
    if page_html is None:
        return {"job_id": job_id, "link": canonical_link(job_id), "ok": False,
                "error": "gone (404) — posting removed or closed"}
    job = parse_posting(job_id, page_html)
    if not job["ok"]:
        job["error"] = "no description block — likely an auth wall or a changed layout"
    return job


# --------------------------------------------------------------------------
# ledger
# --------------------------------------------------------------------------

def load_ledger():
    data_dir.require_data_dir()
    if not os.path.exists(LEDGER_PATH):
        return {"jobs": {}}
    with open(LEDGER_PATH) as f:
        return json.load(f)


def save_ledger(led):
    data_dir.require_data_dir()
    os.makedirs(os.path.dirname(LEDGER_PATH), exist_ok=True)
    tmp = LEDGER_PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump(led, f, indent=2, ensure_ascii=False, sort_keys=True)
        f.write("\n")
    os.replace(tmp, LEDGER_PATH)


def load_filters():
    data_dir.require_data_dir()
    if not os.path.exists(FILTERS_PATH):
        sys.exit(f"no filters file at {FILTERS_PATH}")
    with open(FILTERS_PATH) as f:
        return json.load(f)


# Parameters the guest backend demonstrably ignores. Sending them would not
# break anything, but it would produce several identical requests dressed up as
# different searches — so they are dropped, and the cells that differ only by
# them are collapsed into one. See the measurements in linkedin/filters.json.
GUEST_IGNORES = {"workplace"}


def expand_queries(filters):
    """Cross keywords x locations x time windows into concrete queries.

    LinkedIn has one location box and one workplace toggle, so it cannot
    express "remote anywhere in Poland OR hybrid/onsite in Warsaw and Gdansk"
    in a single search. The matrix is how that gets covered: each cell is its
    own request, and the union of their results is the feed.
    """
    d = filters.get("defaults", {})
    times = d.get("timePosted") or [None]
    sort_by = d.get("sortBy", "DD")
    backend = filters.get("backend", "guest")

    out, collapsed = [], 0
    seen_params = {}

    for loc in filters["locations"]:
        for kw in filters["keywords"]:
            for tpr in times:
                params = {"keywords": kw, "sortBy": sort_by}
                if loc.get("geoId"):
                    params["geoId"] = loc["geoId"]
                elif loc.get("location"):
                    params["location"] = loc["location"]
                else:
                    sys.exit(f"location group {loc['name']!r} has neither "
                             f"geoId nor location")
                if tpr:
                    params["f_TPR"] = tpr
                if backend != "guest" and loc.get("workplace"):
                    params["f_WT"] = ",".join(
                        {"ONSITE": "1", "REMOTE": "2", "HYBRID": "3"}[w]
                        for w in loc["workplace"])

                name = f"{loc['name']}/{kw}" + (f"/{tpr}" if tpr and len(times) > 1 else "")
                key = tuple(sorted(params.items()))
                if key in seen_params:
                    # Same request as an earlier cell — only a dimension this
                    # backend ignores differed. Merge the names, fire once.
                    seen_params[key]["also_covers"].append(name)
                    seen_params[key]["expected_workplace"] = sorted(set(
                        seen_params[key]["expected_workplace"]) | set(loc.get("workplace") or []))
                    collapsed += 1
                    continue
                q = {
                    "name": name,
                    "params": params,
                    "expected_workplace": sorted(loc.get("workplace") or []),
                    "location_group": loc["name"],
                    "location_label": loc.get("label", loc["name"]),
                    "keyword": kw,
                    "also_covers": [],
                    "max_pages": loc.get("maxPages", d.get("maxPages")),
                }
                seen_params[key] = q
                out.append(q)

    return out, collapsed


def override_time_window(queries, seconds):
    """Replace each query's f_TPR with an exact window of `seconds`.

    f_TPR takes any r<seconds> value, not just the four constants documented
    in filters.json (r86400/r604800/r1209600/r2592000) — confirmed live
    2026-09-15: f_TPR=r200000 (~2.3 days) returned only cards dated within
    that window. Narrowing it here cuts the pages and the descriptions at the
    source; a cutoff applied only after the fact (what --max-age-days used to
    be) pages through the whole configured window and throws most of it away
    — 1035 of 1917 cards on 2026-12-12, for a 7-day ask on a 30-day window.
    """
    tpr = f"r{max(1, int(seconds))}"
    for q in queries:
        q["params"]["f_TPR"] = tpr
    return queries


def config_window_seconds(filters):
    """The widest f_TPR filters.json asks for, in seconds; None if any cell
    has no window at all (onetap's "ALL")."""
    times = filters.get("defaults", {}).get("timePosted") or [None]
    seconds = []
    for t in times:
        m = re.fullmatch(r"r(\d+)", t or "")
        if not m:
            return None
        seconds.append(int(m.group(1)))
    return max(seconds)


def last_run_at(ledger):
    """How far the judged postings reach: the latest `collected_at` in the ledger.

    Not `judged_at`: a posting that went up between the collect and the judging
    is in neither run. Records from before `collected_at` existed fall back to it.
    A run that collected but never got as far as judging leaves no mark, so the
    next window is wider, never narrower.
    """
    latest = None
    for rec in ledger.get("jobs", {}).values():
        try:
            t = datetime.fromisoformat(
                (rec["collected_at"] if "collected_at" in rec else rec.get("judged_at")) or "")
        except ValueError:
            continue
        if t.tzinfo is None:
            t = t.replace(tzinfo=timezone.utc)
        if latest is None or t > latest:
            latest = t
    return latest


def window_gap(last_run, starts):
    """The dates a window starting at the latest of `starts` leaves out after
    `last_run`, or None when it reaches back far enough."""
    starts = [s for s in starts if s is not None]
    if last_run is None or not starts:
        return None
    start = max(starts)
    if start <= last_run:
        return None
    return {"from": last_run.date().isoformat(),
            "to": (start - timedelta(microseconds=1)).date().isoformat(),
            "last_run": last_run.isoformat()}


def resolve_window(since_days, max_age_days, filters, ledger, now=None):
    """Decide the window a run searches LinkedIn with and the cutoff it
    filters cards by, once, at the start of the run.

      --max-age-days N   f_TPR of N+1 days, cards dated before midnight N days
                         ago dropped. The extra day is because f_TPR counts
                         seconds back from now and the cutoff counts from
                         midnight: without it the boundary day is cut short.
      --since-days X     f_TPR of exactly X days (fractional), no cutoff. With
                         --max-age-days as well, f_TPR comes from this flag
                         and the cutoff from the other.
      neither            since the last run: N = whole days since the last
                         judged collect started (last_run_at), as --max-age-days N — but
                         never wider than filters.json's window, and with an
                         empty ledger that window as configured.

    A window that starts after the last run carries `gap`: the dates it
    skips — an explicit one shorter than the time since, or the default capped
    at the configured window. The run warns and goes on.
    """
    now = now or datetime.now(timezone.utc)
    last = last_run_at(ledger)
    window = {"origin": None, "f_TPR": None, "cutoff": None,
              "last_run": last.isoformat() if last else None, "gap": None}
    if since_days is None and max_age_days is None:
        cfg = config_window_seconds(filters)
        if last is None:
            window["origin"] = "config: the ledger is empty"
            return window
        days = (now.date() - last.date()).days
        if cfg is not None and (days + 1) * 86400 >= cfg:
            window["origin"] = (f"config: {days} days since the last run is past "
                                f"the configured window")
            # Capped, the default does not reach back to the last run either.
            window["gap"] = window_gap(last, [now - timedelta(seconds=cfg)])
            return window
        window["origin"] = f"since the last run ({days} days)"
        window["f_TPR"] = f"r{(days + 1) * 86400}"
        window["cutoff"] = age_cutoff(days, now).isoformat()
        return window

    if since_days is not None:
        window["f_TPR"] = f"r{max(1, round(since_days * 86400))}"
        window["origin"] = f"--since-days {since_days:g}"
    else:
        window["f_TPR"] = f"r{(max_age_days + 1) * 86400}"
    if max_age_days is not None:
        window["cutoff"] = age_cutoff(max_age_days, now).isoformat()
        window["origin"] = " ".join(filter(None, [window["origin"],
                                                  f"--max-age-days {max_age_days}"]))
    window["gap"] = explicit_gap(window, last, now)
    return window


def explicit_gap(window, last, now):
    tpr = window.get("f_TPR")
    source_start = now - timedelta(seconds=int(tpr[1:])) if tpr else None
    cutoff = datetime.fromisoformat(window["cutoff"]) if window.get("cutoff") else None
    return window_gap(last, [source_start, cutoff])


def apply_window(queries, window):
    if window.get("f_TPR"):
        override_time_window(queries, int(window["f_TPR"][1:]))
    return queries


def describe_window(window):
    tpr = window.get("f_TPR")
    source = (f"LinkedIn f_TPR={tpr} ({int(tpr[1:]) / 86400:g} days)" if tpr
              else "LinkedIn window as configured in filters.json")
    cut = (f", dropping cards dated before {window['cutoff'][:10]}"
           if window.get("cutoff") else "")
    return f"window: {source}{cut} — {window['origin']}"


def warn_gap(window):
    gap = window.get("gap")
    if gap:
        sys.stderr.write(f"WARNING: the window leaves a gap after the last run "
                         f"({gap['last_run'][:16]}): postings dated {gap['from']} "
                         f"to {gap['to']} are not collected. Going on.\n")


def age_cutoff(max_age_days, now=None):
    """Midnight N days ago, not "N*24h ago" — `posted_at` is a date with no
    time of day, so comparing it against a same-day cutoff that carries the
    current wall-clock time drops the entire boundary day. Confirmed
    2026-09-16: --max-age-days 2 run at 17:18 UTC dropped all 113 postings
    dated two days back, because midnight (their implicit time) is always
    before 17:18 on the same calendar day."""
    if max_age_days is None:
        return None
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=max_age_days)
    return cutoff.replace(hour=0, minute=0, second=0, microsecond=0)


def is_stale(card, cutoff):
    if cutoff is None or not card.get("posted_at"):
        return False
    try:
        d = datetime.fromisoformat(card["posted_at"]).replace(tzinfo=timezone.utc)
    except ValueError:
        return False
    return d < cutoff


def absorb(query, cards, seen, new, known, cutoff, tally):
    """Fold one query's cards into the union of the matrix.

    A posting found by several cells is one record whose `queries` names them
    all. It is new only when the ledger has not judged it and it is inside the
    age window. `tally` counts "already_judged" and "stale" across calls.
    Returns how many postings this query added to `new`.
    """
    added = 0
    for card in cards:
        jid = card["job_id"]
        if jid in seen:
            if query["name"] not in seen[jid]["queries"]:
                seen[jid]["queries"].append(query["name"])
            continue
        card["queries"] = [query["name"]]
        card["expected_workplace"] = query["expected_workplace"]
        card["location_group"] = query["location_group"]
        seen[jid] = card
        if jid in known:
            tally["already_judged"] += 1
        elif is_stale(card, cutoff):
            tally["stale"] += 1
        else:
            new[jid] = card
            added += 1
    return added


# --------------------------------------------------------------------------
# commands
# --------------------------------------------------------------------------

def cmd_search(args):
    filters = load_filters()
    queries, collapsed = expand_queries(filters)

    if args.location:
        queries = [q for q in queries if q["location_group"] in args.location]
    if args.keyword:
        queries = [q for q in queries if q["keyword"] in args.keyword]
    if args.query:
        queries = [q for q in queries if q["name"] in args.query]
    if not queries:
        sys.exit("no queries left after filtering — check --location / --keyword / --query")
    led = load_ledger()
    window = resolve_window(args.since_days, args.max_age_days, filters, led)
    apply_window(queries, window)
    sys.stderr.write(describe_window(window) + "\n")
    warn_gap(window)

    if args.dry_run:
        caps = [resolve_pages(args.max_pages, q["max_pages"]) for q in queries]
        pages_note = "to the end" if not any(caps) else {
            q["name"]: cap or "to the end" for q, cap in zip(queries, caps)}
        print(json.dumps({
            "backend": filters.get("backend", "guest"),
            "queries": len(queries),
            "collapsed_as_duplicates": collapsed,
            "pages_per_query": pages_note,
            "window": window,
            "estimated_requests": (sum(caps) if all(caps)
                                   else "unknown — uncapped queries page until "
                                        "the endpoint runs dry"),
            "expansion": [{
                "name": q["name"],
                "params": q["params"],
                "expected_workplace": q["expected_workplace"],
                "also_covers": q["also_covers"],
            } for q in queries],
        }, indent=2, ensure_ascii=False))
        return

    known = led["jobs"]

    sys.stderr.write(f"{len(queries)} queries "
                     f"({collapsed} collapsed as duplicate requests)\n")
    seen, new = {}, {}
    tally = {"already_judged": 0, "stale": 0}
    cutoff = datetime.fromisoformat(window["cutoff"]) if window["cutoff"] else None
    started = time.monotonic()
    for n, q in enumerate(queries, 1):
        sys.stderr.write(f"[{n}/{len(queries)}] {q['name']}\n")
        pages = resolve_pages(args.max_pages, q["max_pages"])
        cards = run_search(q, pages)
        added = absorb(q, cards, seen, new, known, cutoff, tally)
        # No ETA: a query's page count is unknown until it runs dry.
        sys.stderr.write(f"[{n}/{len(queries)}] {q['name']} done: {len(cards)} postings, "
                         f"{added} new here | so far {len(seen)} seen, {len(new)} new | "
                         f"{fmt_duration(time.monotonic() - started)}\n")

    per_group = {}
    for c in new.values():
        g = c.get("location_group", "?")
        per_group[g] = per_group.get(g, 0) + 1

    result = {
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "queries_run": len(queries),
        "queries_collapsed": collapsed,
        "window": window,
        "window_gap": window["gap"],
        "new_per_location_group": per_group,
        "total_seen": len(seen),
        "already_judged": tally["already_judged"],
        "dropped_as_stale": tally["stale"],
        "new_count": len(new),
        "new": sorted(new.values(), key=lambda c: c.get("posted_at") or "", reverse=True),
    }
    print(json.dumps(result, indent=2, ensure_ascii=False))


# onetap datePosted -> LinkedIn f_TPR seconds
DATE_POSTED = {
    "LAST_24_HOURS": "r86400",
    "LAST_7_DAYS": "r604800",
    "LAST_14_DAYS": "r1209600",
    "LAST_21_DAYS": "r1814400",
    "LAST_MONTH": "r2592000",
    "ALL": None,
}


def cmd_sync_filters(args):
    """Rebuild the LinkedIn search from onetap's saved filters.

    onetap is the source of truth for what the candidate is looking for. This
    copies the parts LinkedIn can act on — keywords, the three workplace groups
    with their cities and countries, and the date window — into the local
    filters file, which is LinkedIn's only notion of a saved search.

    What cannot cross over: categories (LinkedIn has no equivalent),
    experienceLevels (its f_E filter is unreliable), and green/red words (they
    are judgement, and judgement lives in criteria.md). Keywords listed under
    `exclude_keywords` in the filters file stay out even when onetap has them.
    """
    with open(args.onetap_filters) as f:
        src = json.load(f)

    filters = load_filters()
    geo = {k: v for k, v in filters.get("geo_ids", {}).items() if not k.startswith("_")}

    before_kw = list(filters.get("keywords", []))
    before_loc = [l["name"] for l in filters.get("locations", [])]

    # Keywords measured as dead weight stay out even though onetap still has
    # them - onetap matches structured data, LinkedIn only full text, and a
    # keyword can earn its place in one and not the other.
    excluded = {k.lower() for k in filters.get("exclude_keywords", {}) if not k.startswith("_")}
    dropped = []
    if src.get("keywords"):
        kept = []
        for k in dict.fromkeys(src["keywords"]):
            (dropped if k.lower() in excluded else kept).append(k)
        filters["keywords"] = kept

    # Each onetap workplace group becomes one location group per place. Groups
    # for the same place are then merged, because the workplace dimension is
    # not something the guest backend can act on anyway.
    places = {}
    for group, wp in (("remoteWorkplace", "REMOTE"),
                      ("hybridWorkplace", "HYBRID"),
                      ("onsiteWorkplace", "ONSITE")):
        g = src.get(group) or {}
        if not g.get("enabled", True):
            continue
        entries = [(c["name"], c.get("asciiName") or c["name"], "city")
                   for c in g.get("cities") or []]
        entries += [(c["name"], c["name"], "country")
                    for c in g.get("countries") or []]
        for name, ascii_name, kind in entries:
            slug = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")
            key = slug if kind == "city" else f"remote-{slug}"
            p = places.setdefault(key, {
                "name": key,
                "label": name + (" (remote)" if kind == "country" else ""),
                "workplace": [],
            })
            if wp not in p["workplace"]:
                p["workplace"].append(wp)
            gid = geo.get(name) or geo.get(ascii_name)
            if gid:
                p["geoId"] = gid
                p.pop("location", None)
            elif "geoId" not in p:
                # No verified geoId — a plain location string works just as
                # well, it is only less precise about which "Warsaw" is meant.
                country = ""
                if kind == "city" and filters.get("default_country"):
                    country = ", " + filters["default_country"]
                p["location"] = f"{ascii_name}{country}"

    if places:
        for p in places.values():
            p["workplace"] = sorted(p["workplace"])
        # remote groups first — they are the widest net
        filters["locations"] = sorted(
            places.values(),
            key=lambda p: (0 if "REMOTE" in p["workplace"] else 1, p["name"]))

    dp = src.get("datePosted")
    if dp in DATE_POSTED:
        tpr = DATE_POSTED[dp]
        filters.setdefault("defaults", {})["timePosted"] = [tpr] if tpr else []

    filters["sync"] = {
        "from": "onetap get_my_filters",
        "at": datetime.now(timezone.utc).isoformat(),
        "datePosted": dp,
    }

    queries, collapsed = expand_queries(filters)
    report = {
        "keywords": {"before": len(before_kw), "after": len(filters["keywords"]),
                     "value": filters["keywords"], "excluded": dropped},
        "locations": {"before": before_loc,
                      "after": [{"name": l["name"],
                                 "target": l.get("geoId") or l.get("location"),
                                 "workplace": l["workplace"]}
                                for l in filters["locations"]]},
        "timePosted": filters["defaults"].get("timePosted"),
        "expands_to": len(queries),
        "collapsed_as_duplicates": collapsed,
        "not_carried_over": [
            "categories — LinkedIn has no equivalent",
            "experienceLevels — its f_E filter is unreliable (see linkedin/filters.json)",
            "greenWords / redWords — that is judgement, and it lives in criteria.md",
        ],
    }

    if args.dry_run:
        report["dry_run"] = True
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return

    tmp = FILTERS_PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump(filters, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, FILTERS_PATH)
    report["written_to"] = os.path.relpath(FILTERS_PATH)
    print(json.dumps(report, indent=2, ensure_ascii=False))


# Card fields the posting page does not carry, or carries worse. posted_at is
# the important one: the card gives an ISO date, the posting page only says
# "19 hours ago".
CARRY_OVER = ("posted_at", "expected_workplace", "location_group", "queries")


def carry_over(job, card):
    """Copy onto a fetched posting what only its search card knows."""
    for k in CARRY_OVER:
        if card and card.get(k) is not None:
            job[k] = card[k]
    return job


def fetch_many(ids, cards, workers, stop=None, on_job=None):
    """Fetch postings in parallel and hand them back in input order.

    `on_job` is called with each posting as it lands, under a lock, so a
    caller can checkpoint it. Once `stop` is set, workers take no new ids;
    those come back as None.
    """
    workers = max(1, min(workers, MAX_FETCH_WORKERS))
    progress = {"done": 0, "failed": 0}
    lock = threading.Lock()
    started = time.monotonic()

    def one(jid):
        if stop is not None and stop.is_set():
            return None
        try:
            job = carry_over(fetch_posting(jid), cards.get(jid))
        except NetworkDown as e:
            if not isinstance(stop, Stop):
                raise
            stop.halt("no_network", str(e))
            return None
        with lock:
            progress["done"] += 1
            if not job.get("ok"):
                progress["failed"] += 1
            done = progress["done"]
            elapsed = time.monotonic() - started
            eta = elapsed / done * (len(ids) - done)
            sys.stderr.write(f"  [{done}/{len(ids)} {done * 100 // len(ids)}%] {jid} "
                             f"{'ok' if job.get('ok') else 'UNREADABLE'} | "
                             f"{progress['failed']} unreadable | "
                             f"{fmt_duration(elapsed)} elapsed, eta {fmt_duration(eta)}\n")
            if on_job:
                on_job(job)
        # Every worker keeps its own pause, so N workers run at about N times
        # the single-worker rate - never a burst.
        polite(stop)
        return job

    # map() hands the results back in input order, whatever order they finish in.
    with ThreadPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(one, ids))


def cmd_fetch(args):
    ids = list(args.job_ids)
    cards = {}
    if args.from_search:
        with open(args.from_search) as f:
            for c in json.load(f)["new"]:
                cards[c["job_id"]] = c
                ids.append(c["job_id"])
    ids = list(dict.fromkeys(ids))
    if args.limit:
        ids = ids[:args.limit]

    workers = max(1, min(args.workers, MAX_FETCH_WORKERS))
    jobs = fetch_many(ids, cards, workers)

    ok = [j for j in jobs if j.get("ok")]
    print(json.dumps({
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "requested": len(ids),
        "workers": workers,
        "ok": len(ok),
        "failed": len(jobs) - len(ok),
        "jobs": jobs,
    }, indent=2, ensure_ascii=False))


def write_json_atomic(path, data):
    """Write through a temp file, so an interrupted write never leaves half a file."""
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def load_fetched(path):
    """The postings a run has already fetched, one JSON object per line."""
    fetched = {}
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    job = json.loads(line)
                except ValueError:
                    continue      # a line cut short by a hard kill
                fetched[job["job_id"]] = job
    return fetched


# --------------------------------------------------------------------------
# the collect run: where it lives, whether it runs, how it ended
# --------------------------------------------------------------------------

# One run at a time, all of it in one git-ignored folder of the data repo:
# the snapshot, the checkpoint, the log and status.json. Not the session's
# temp folder — a cleanup there would take an hour of collecting with it.
COLLECT_DIR = ("cache", "linkedin-collect")
SNAPSHOT_NAME = "linkedin.json"
STATUS_NAME = "status.json"
LOG_NAME = "collect.log"
LOG_TAIL = 15

# The flags that define a run. They are saved in status.json when it starts,
# so an interrupted run is carried on by `collect` with no flags at all.
RUN_FLAGS = ("query", "location", "keyword", "max_age_days", "max_pages", "since_days")

# How a run ended, as status.json records it.
REASONS = {
    "done": "finished",
    "stopped": "stopped by hand",
    "no_network": "stopped: no network",
    "crashed": "crashed",
}
STOP_EXIT = {"stopped": 130, "no_network": 75}

TRIAGE_CMD = "python3 .claude/skills/job-triage/triage.py"


class Stop(threading.Event):
    """The run's stop flag, carrying why it was raised."""
    reason = None
    detail = None

    def halt(self, reason, detail=None):
        if not self.is_set():
            self.reason, self.detail = reason, detail
        self.set()


def default_collect_dir():
    return data_dir.resolve(*COLLECT_DIR)


def collect_paths(out=None, state=None):
    """Every file of one run. With neither flag, all of it in COLLECT_DIR."""
    if out is None and state is None:
        state = default_collect_dir()
    if out is None:
        out = os.path.join(state, SNAPSHOT_NAME)
    run_dir = state or out + ".run"
    return {
        "out": out,
        "dir": run_dir,
        "state": os.path.join(run_dir, "state.json"),
        "jobs": os.path.join(run_dir, "jobs.jsonl"),
        "status": os.path.join(run_dir, STATUS_NAME),
        "log": os.path.join(run_dir, LOG_NAME),
        "unread": os.path.join(run_dir, "unread.json"),
        "default": os.path.abspath(run_dir) == os.path.abspath(default_collect_dir()),
    }


def read_json(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def update_status(path, **fields):
    status = read_json(path) or {}
    status.update(fields)
    write_json_atomic(path, status)


def pid_alive(pid):
    if not pid:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def run_flags(args):
    return {k: getattr(args, k) for k in RUN_FLAGS}


def given_flags(flags):
    return {k: v for k, v in flags.items() if v not in (None, [])}


def flag_argv(flags):
    argv = []
    for k in RUN_FLAGS:
        v = flags.get(k)
        opt = "--" + k.replace("_", "-")
        if isinstance(v, list):
            for item in v:
                argv += [opt, str(item)]
        elif v is not None:
            argv += [opt, f"{v:g}" if isinstance(v, float) else str(v)]
    return argv


def count_lines(path):
    try:
        with open(path, "rb") as f:
            return sum(1 for line in f if line.strip())
    except OSError:
        return 0


def log_tail(path, n=LOG_TAIL):
    try:
        with open(path, errors="replace") as f:
            return [line.rstrip("\n") for line in f.readlines()[-n:]]
    except OSError:
        return []


def first_tool(*names):
    for name in names:
        if shutil.which(name):
            return name
    return None


def sleep_guard():
    """The wrapper that keeps the machine awake while the run lasts, or none."""
    tool = first_tool("caffeinate", "systemd-inhibit")
    if tool == "caffeinate":
        return ["caffeinate", "-i"], tool
    if tool == "systemd-inhibit":
        return ["systemd-inhibit", "--what=sleep:idle", "--who=job-triage",
                "--why=LinkedIn collect"], tool
    return [], None


def notify(text):
    """One desktop notification for the person; nothing, quietly, without a tool."""
    tool = first_tool("osascript", "notify-send")
    if tool == "osascript":
        cmd = ["osascript", "-e", "on run argv",
               "-e", 'display notification (item 1 of argv) with title "job-triage"',
               "-e", "end run", text]
    elif tool == "notify-send":
        cmd = ["notify-send", "job-triage", text]
    else:
        return
    try:
        subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=15)
    except (OSError, subprocess.SubprocessError):
        pass


def could_not_read(job):
    """The read failed, not the posting: a login wall or a changed layout."""
    return not job.get("ok") and not (job.get("error") or "").startswith("gone")


def unjudged_in(snapshot):
    """Postings in a snapshot the ledger has no verdict for yet. One that could not be
    read has nothing to judge; the next run fetches it again (unread_cards)."""
    if not snapshot:
        return 0
    judged = (read_json(LEDGER_PATH) or {}).get("jobs", {})
    return sum(1 for j in snapshot.get("jobs", [])
               if j.get("job_id") not in judged and not could_not_read(j))


def unread_cards(snapshot):
    """The cards of the postings a finished run could not read, for the next run."""
    judged = load_ledger()["jobs"]
    return {j["job_id"]: {k: j[k] for k in ("job_id", "title", "company", *CARRY_OVER)
                          if j.get(k) is not None} | {"queries": j.get("queries") or []}
            for j in (snapshot or {}).get("jobs", [])
            if could_not_read(j) and j["job_id"] not in judged}


def collect_report(paths, now=None):
    """Everything `collect-status` says about the run in `paths`. Reads only."""
    now = now or datetime.now(timezone.utc)
    status = read_json(paths["status"])
    state = read_json(paths["state"])
    snapshot = read_json(paths["out"])

    if status is None and state is None:
        phase = "none"
    elif status is None:
        # A checkpoint from before status.json existed.
        phase = "done" if state.get("complete") else "stopped"
    elif not status.get("ended_at"):
        phase = "running" if pid_alive(status.get("pid")) else "vanished"
    else:
        phase = status.get("reason") or "crashed"
    status = status or {}
    state = state or {}

    total = len((state.get("fingerprint") or {}).get("queries") or [])
    done = len(state.get("searched") or [])
    started = status.get("started_at")
    elapsed = eta = None
    if started:
        end = status.get("ended_at")
        end = datetime.fromisoformat(end) if end else now
        elapsed = max(0, int((end - datetime.fromisoformat(started)).total_seconds()))
        done_here = done - (status.get("queries_done_at_start") or 0)
        if phase == "running" and done_here > 0 and total:
            eta = int(elapsed / done_here * (total - done))

    window = state.get("window")
    report = {
        "state": phase,
        "reason": REASONS.get(phase),
        "detail": status.get("detail"),
        "pid": status.get("pid"),
        "started_at": started,
        "ended_at": status.get("ended_at"),
        "exit_code": status.get("exit_code"),
        "elapsed_seconds": elapsed,
        "eta_seconds": eta,
        "queries_done": done,
        "queries_total": total,
        "current_query": (state.get("current") or {}).get("name"),
        "new_postings": len(state.get("new") or []),
        "fetched": count_lines(paths["jobs"]),
        "in_snapshot": len(snapshot.get("jobs", [])) if snapshot else 0,
        "unjudged": unjudged_in(snapshot),
        "window": describe_window(window) if window else None,
        "window_gap": window.get("gap") if window else None,
        "flags": status.get("flags"),
        "sleep_guard": status.get("sleep_guard"),
        "detached": status.get("detached"),
        "dir": paths["dir"],
        "snapshot": paths["out"],
        "log": paths["log"] if os.path.exists(paths["log"]) else None,
        "log_tail": (log_tail(paths["log"])
                     if phase in ("crashed", "vanished") else None),
    }
    report["next"] = next_steps(report, paths)
    return report


def next_steps(report, paths):
    loc = "" if paths["default"] else f" --state {paths['dir']} -o {paths['out']}"
    batch_in = "" if paths["default"] else f" {paths['out']}"
    collect = f"{TRIAGE_CMD} collect --source linkedin{loc}"
    batch = f"{TRIAGE_CMD} batch --linkedin{batch_in} -o <batch.json>"
    phase = report["state"]
    if phase == "none":
        return [{"do": "start a run", "command": collect}]
    if phase == "running":
        return [{"do": "check again later", "command": f"{TRIAGE_CMD} collect-status{loc}"},
                {"do": "judge what is in so far", "command": batch},
                {"do": "stop it (it saves and can be carried on)",
                 "command": f"kill -INT {report['pid']}"}]
    if phase == "done":
        if report["unjudged"]:
            return [{"do": f"judge the {report['unjudged']} collected postings",
                     "command": batch}]
        return [{"do": "everything is judged; start a new run", "command": collect}]
    return [{"do": "carry it on with the flags it started with", "command": collect},
            {"do": "or throw it away and start over", "command": collect + " --fresh"}]


def format_report(r):
    def dur(s):
        return fmt_duration(s) if s is not None else "?"

    if r["state"] == "none":
        lines = ["LinkedIn collect: no run."]
    else:
        head = {"running": f"running (pid {r['pid']})",
                "vanished": f"the process is gone (pid {r['pid']}) — a reboot or "
                            f"kill -9; it never recorded an end"}.get(
            r["state"], r["reason"] or r["state"])
        lines = [f"LinkedIn collect: {head}"]
        if r["detail"]:
            lines.append(f"  why: {r['detail']}")
        q = f"  queries: {r['queries_done']}/{r['queries_total']}"
        if r["current_query"] and r["state"] != "done":
            q += f", at {r['current_query']}"
        lines.append(q)
        lines.append(f"  postings: {r['new_postings']} new, {r['fetched']} fetched, "
                     f"{r['in_snapshot']} in the snapshot, {r['unjudged']} not yet judged")
        t = f"  time: {dur(r['elapsed_seconds'])} elapsed"
        if r["eta_seconds"] is not None:
            t += f", roughly {dur(r['eta_seconds'])} to go"
        lines.append(t)
        if r["window"]:
            lines.append(f"  {r['window']}")
        gap = r["window_gap"]
        if gap:
            lines.append(f"  WARNING: postings dated {gap['from']} to {gap['to']} "
                         f"are not collected (a gap after the last run)")
        if r["detached"] and not r["sleep_guard"]:
            lines.append("  no sleep guard (caffeinate / systemd-inhibit not found): "
                         "the machine may sleep mid-run")
        lines.append(f"  snapshot: {r['snapshot']}")
        if r["log"]:
            lines.append(f"  log: {r['log']}")
        if r["log_tail"]:
            lines.append("  last lines of the log:")
            lines += ["    " + line for line in r["log_tail"]]
    lines.append("next:")
    lines += [f"  {s['do']}: {s['command']}" for s in r["next"]]
    return "\n".join(lines)


def cmd_collect_status(args):
    report = collect_report(collect_paths(args.out, args.state))
    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print(format_report(report))


def prepare_launch(args, paths):
    """Decide what `collect` does with the run already in `paths`.

    Returns "new" or "resume". A live run is not started twice: its status is
    printed and the command ends successfully. An interrupted run is carried
    on with the flags it started with; other flags are refused. A finished
    run whose postings are not all judged is not thrown away unasked.
    """
    report = collect_report(paths)
    phase = report["state"]
    if phase == "running":
        sys.stderr.write("A LinkedIn collect is already running; not starting a second one.\n")
        print(format_report(report))
        sys.exit(0)
    if args.fresh:
        return "new"
    if phase == "done":
        if report["unjudged"]:
            sys.exit(f"The last LinkedIn collect finished with {report['unjudged']} "
                     f"postings not yet judged in {paths['out']}. Judge them first "
                     f"({TRIAGE_CMD} batch --linkedin), or pass --fresh to throw "
                     f"them away and start a new run.")
        return "new"
    if phase == "none":
        return "new"

    # Interrupted: stopped, no network, crashed or vanished.
    saved = (read_json(paths["status"]) or {}).get("flags")
    if saved is None:
        return "resume"           # an older checkpoint: its fingerprint decides
    given = given_flags(run_flags(args))
    # --since-days may change on resume: a narrower one cuts a run down.
    others = {k: v for k, v in given.items() if k != "since_days"}
    saved_others = {k: v for k, v in given_flags(saved).items() if k != "since_days"}
    if others and others != saved_others:
        started = " ".join(flag_argv(saved)) or "no flags"
        sys.exit(f"An interrupted LinkedIn collect is waiting in {paths['dir']}, "
                 f"started with: {started}. Run collect with no flags to carry it "
                 f"on as it is, or pass --fresh to throw it away and start this one.")
    for k in RUN_FLAGS:
        if k not in given:
            setattr(args, k, saved.get(k))
    if args.workers is None:
        args.workers = (read_json(paths["status"]) or {}).get("workers")
    return "resume"


def discard_run(paths):
    """Clear the folder for a new run. The last log is kept once, as .1, and the
    postings that could not be read go to the new run."""
    unread = (read_json(paths["unread"]) or {}) | unread_cards(read_json(paths["out"]))
    write_json_atomic(paths["unread"], unread)
    for p in (paths["state"], paths["jobs"], paths["out"], paths["status"]):
        if os.path.exists(p):
            os.remove(p)
    if os.path.exists(paths["log"]):
        os.replace(paths["log"], paths["log"] + ".1")


def select_queries(args, filters):
    queries, _ = expand_queries(filters)
    if args.location:
        queries = [q for q in queries if q["location_group"] in args.location]
    if args.keyword:
        queries = [q for q in queries if q["keyword"] in args.keyword]
    if args.query:
        queries = [q for q in queries if q["name"] in args.query]
    if not queries:
        sys.exit("no queries left after filtering — check --location / --keyword / --query")
    return queries


def start_record(args, paths, pid, detached, guard=None):
    state = read_json(paths["state"]) or {}
    write_json_atomic(paths["status"], {
        "pid": pid,
        "started_at": datetime.now(timezone.utc).isoformat(),
        "flags": run_flags(args),
        "workers": args.workers,
        "detached": detached,
        "sleep_guard": guard,
        "queries_done_at_start": len(state.get("searched") or []),
    })


def cmd_collect(args):
    """Collect LinkedIn: search and fetch as one run, detached by default.

    Without --foreground the run is started as its own process, in its own
    session, kept awake by caffeinate / systemd-inhibit where there is one:
    closing the terminal or the Claude session does not end it. The command
    returns at once; `collect-status` says how it goes. With --foreground the
    run is this process — for debugging and for the tests.
    """
    data_dir.require_data_dir()
    paths = collect_paths(args.out, args.state)
    mode = "resume"
    if not args.child:
        mode = prepare_launch(args, paths)
    if args.workers is None:
        args.workers = 1
    filters = load_filters()
    queries = select_queries(args, filters)
    os.makedirs(paths["dir"], exist_ok=True)
    if mode == "new":
        discard_run(paths)

    if not args.foreground:
        launch_detached(args, paths, mode)
        return
    if not args.child:
        start_record(args, paths, os.getpid(), detached=False)
    run_recorded(args, paths, filters, queries)


def launch_detached(args, paths, mode):
    guard_cmd, guard = sleep_guard()
    cmd = guard_cmd + [sys.executable, os.path.abspath(__file__), "collect",
                       "--foreground", "--child", "-o", paths["out"],
                       "--state", paths["dir"], "--workers", str(args.workers)]
    cmd += flag_argv(run_flags(args))
    start_record(args, paths, None, detached=True, guard=guard)
    with open(paths["log"], "a") as log:
        proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=log,
                                stderr=subprocess.STDOUT, start_new_session=True,
                                close_fds=True)
    update_status(paths["status"], pid=proc.pid)
    loc = "" if paths["default"] else f" --state {paths['dir']} -o {paths['out']}"
    status_cmd = f"{TRIAGE_CMD} collect-status{loc}"
    print(json.dumps({"started": mode, "pid": proc.pid, "sleep_guard": guard,
                      "dir": paths["dir"], "log": paths["log"],
                      "status": status_cmd}, indent=2))
    sys.stderr.write(
        f"LinkedIn collect {'carried on' if mode == 'resume' else 'started'} in the "
        f"background (pid {proc.pid}); it runs on if this terminal or session closes."
        + ("" if guard else " No sleep guard found: the machine may sleep mid-run.")
        + f"\nStatus: {status_cmd}\n")


def run_recorded(args, paths, filters, queries):
    """Run the collect and record how it ended, whatever the ending."""
    result, reason, detail, code = None, "crashed", None, 1
    try:
        result, reason, detail = collect_run(args, paths, filters, queries)
        code = 0 if reason == "done" else STOP_EXIT[reason]
    except KeyboardInterrupt:
        reason, code = "stopped", 130
    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else 1
        detail = str(e.code) if not isinstance(e.code, int) else None
        if code == 0:
            raise
        update_status(paths["status"], ended_at=datetime.now(timezone.utc).isoformat(),
                      exit_code=code, reason="crashed", detail=detail)
        raise
    except Exception as e:
        traceback.print_exc()
        detail = f"{type(e).__name__}: {e}"
    update_status(paths["status"], ended_at=datetime.now(timezone.utc).isoformat(),
                  exit_code=code, reason=reason, detail=detail)
    if args.child:
        if reason == "done":
            notify(f"LinkedIn: collected {result['requested']} vacancies")
        else:
            notify(f"LinkedIn: collect stopped ({REASONS[reason]}), see collect-status")

    if result is not None:
        summary = {k: result[k] for k in (
            "complete", "queries_done", "queries_total", "total_seen", "already_judged",
            "dropped_as_stale", "new_count", "not_yet_fetched", "judged_since_snapshot",
            "ok", "failed", "window", "window_gap")}
        summary.update({"reason": reason, "out": paths["out"], "checkpoint": paths["dir"]})
        print(json.dumps(summary, indent=2))
    if reason != "done":
        sys.stderr.write(f"{REASONS[reason]}" + (f": {detail}" if detail else "")
                         + f" — {paths['out']} holds what was done. Run collect again "
                           f"to carry on.\n")
    if code:
        sys.exit(code)


def collect_run(args, paths, filters, queries):
    """Search and fetch as one run that can be stopped at any point.

    A full sweep is thousands of requests and most of an hour, so it has to
    survive being stopped part-way without losing what it has done:

      interleaved   each query's new postings are fetched as soon as that query
                    is searched, so a stopped run already holds complete,
                    judgeable records for every query it finished — not a pile
                    of search cards with no descriptions.
      checkpointed  state.json is rewritten after every search page and
                    jobs.jsonl gains a line per description, so even a hard
                    kill loses at most the request in flight. The snapshot is
                    rewritten after every query: it is a valid file to batch
                    and judge at any moment.
      stoppable     Ctrl-C or SIGTERM finishes the requests in flight, writes
                    the snapshot with "complete": false and ends "stopped". A
                    second Ctrl-C aborts at once; the checkpoint still holds. A
                    network gone longer than NETWORK_WAIT_LIMIT ends the same
                    way, as "no_network".
      resumable     `collect` again carries on from the checkpoint — finished
                    queries are not searched again, fetched postings are not
                    fetched again. --fresh discards it.

    Postings judged into the ledger while the run was stopped are left out of
    the snapshot when it resumes, so a snapshot judged early is not judged twice.

    Returns (snapshot, reason, detail); reason is "done", "stopped" or "no_network".
    """
    out = paths["out"]
    run_dir = paths["dir"]
    state_path = paths["state"]
    jobs_path = paths["jobs"]
    # --since-days stays out of the fingerprint on purpose: resuming with a
    # narrower one is how a run already under way is cut down. The default
    # window stays out too — it moves every time a snapshot is judged.
    fingerprint = {"queries": [q["name"] for q in queries],
                   "max_age_days": args.max_age_days, "max_pages": args.max_pages}

    state = None
    if os.path.exists(state_path) and not args.fresh:
        with open(state_path) as f:
            old = json.load(f)
        if old.get("complete"):
            pass                  # that run finished; this is a new one
        elif old.get("fingerprint") != fingerprint:
            sys.exit(f"{run_dir} holds an unfinished run with different queries or "
                     f"flags. Run collect with no flags to carry it on, or pass "
                     f"--fresh to discard it.")
        else:
            state = old
    if state is None:
        os.makedirs(run_dir, exist_ok=True)
        for p in (state_path, jobs_path):
            if os.path.exists(p):
                os.remove(p)
        judged = load_ledger()["jobs"]
        unread = {jid: card for jid, card in (read_json(paths["unread"]) or {}).items()
                  if jid not in judged}
        state = {"fingerprint": fingerprint,
                 "started_at": datetime.now(timezone.utc).isoformat(),
                 "complete": False, "searched": [], "current": None,
                 "seen": unread, "new": list(unread), "tally": {"already_judged": 0, "stale": 0}}

    # The window is settled once, when the run starts, and kept in the
    # checkpoint: a resumed run collects what it set out to, however much has
    # been judged since. A narrower --since-days on resume is the one change
    # taken — the queries still to run use it, the finished ones stand.
    window = state.get("window")
    if window is None:
        window = resolve_window(args.since_days, args.max_age_days, filters,
                                load_ledger())
    elif args.since_days is not None:
        tpr = f"r{max(1, round(args.since_days * 86400))}"
        if tpr != window.get("f_TPR"):
            window = dict(window, f_TPR=tpr,
                          origin=f"--since-days {args.since_days:g} on resume "
                                 f"(started as {window['origin']})")
            last = window.get("last_run")
            window["gap"] = explicit_gap(
                window, datetime.fromisoformat(last) if last else None,
                datetime.now(timezone.utc))
            # The query cut off mid-way carries on from its page in the new
            # window. Results come newest first (sortBy=DD), so the pages
            # already read are the newest ones and fall inside a narrower
            # window too; starting over would spend them again.
    state["window"] = window
    apply_window(queries, window)
    sys.stderr.write(describe_window(window) + "\n")
    warn_gap(window)
    fetched = load_fetched(jobs_path)
    if state["searched"] or state["current"] or fetched:
        sys.stderr.write(f"resuming {run_dir}: {len(state['searched'])}/{len(queries)} "
                         f"queries searched, {len(fetched)} postings already fetched\n")

    whole = not (args.query or args.location or args.keyword or args.max_pages)
    stop = Stop()

    def on_signal(signum, frame):
        if stop.is_set():
            raise KeyboardInterrupt
        stop.halt("stopped")
        sys.stderr.write("\nstopping: finishing the requests in flight, then saving. "
                         "Press Ctrl-C again to abort at once.\n")

    signal.signal(signal.SIGINT, on_signal)
    signal.signal(signal.SIGTERM, on_signal)

    seen = state["seen"]
    new = {jid: seen[jid] for jid in state["new"]}
    known = load_ledger()["jobs"]
    cutoff = datetime.fromisoformat(window["cutoff"]) if window["cutoff"] else None
    jobs_file = open(jobs_path, "a")
    started = time.monotonic()

    def save_state():
        state["new"] = list(new)
        write_json_atomic(state_path, state)

    def write_output():
        # The ledger is re-read: whatever was judged off an earlier snapshot of
        # this run is not handed out a second time.
        judged = load_ledger()["jobs"]
        jobs, judged_since = [], 0
        for jid, card in new.items():
            if jid not in fetched:
                continue
            if jid in judged:
                judged_since += 1
                continue
            jobs.append(carry_over(dict(fetched[jid]), card))
        jobs.sort(key=lambda j: j.get("posted_at") or "", reverse=True)
        ok = sum(1 for j in jobs if j.get("ok"))
        result = {
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "complete": state["complete"],
            "queries_done": len(state["searched"]),
            "queries_total": len(queries),
            "window": window,
            "window_gap": window["gap"],
            # What judging this snapshot covers. A run over some of the queries, or not
            # finished, does not move the start of the next window.
            "collected_at": (state["started_at"] if state["complete"] and whole
                             else window.get("last_run")),
            "queries_pending": [q["name"] for q in queries
                                if q["name"] not in state["searched"]],
            "total_seen": len(seen),
            "already_judged": state["tally"]["already_judged"],
            "dropped_as_stale": state["tally"]["stale"],
            "new_count": len(new),
            "not_yet_fetched": sum(1 for jid in new if jid not in fetched),
            "judged_since_snapshot": judged_since,
            "requested": len(jobs),
            "ok": ok,
            "failed": len(jobs) - ok,
            "jobs": jobs,
        }
        write_json_atomic(out, result)
        return result

    def on_job(job):
        fetched[job["job_id"]] = job
        jobs_file.write(json.dumps(job, ensure_ascii=False) + "\n")
        jobs_file.flush()
        # One query can bring hundreds of new postings; keep the snapshot
        # current inside the fetch too, not only between queries.
        if len(fetched) % SNAPSHOT_EVERY == 0:
            write_output()

    def fetch_pending():
        pending = [jid for jid in new if jid not in fetched]
        if pending and not stop.is_set():
            sys.stderr.write(f"  fetching {len(pending)} description(s)\n")
            fetch_many(pending, new, args.workers, stop=stop, on_job=on_job)

    try:
        # A run stopped during a fetch picks that up before searching further.
        fetch_pending()
        for n, q in enumerate(queries, 1):
            if stop.is_set():
                break
            if q["name"] in state["searched"]:
                continue
            resume = None
            if state["current"] and state["current"]["name"] == q["name"]:
                resume = state["current"]
                sys.stderr.write(f"[{n}/{len(queries)}] {q['name']} "
                                 f"(resuming at start={resume['start']})\n")
            else:
                sys.stderr.write(f"[{n}/{len(queries)}] {q['name']}\n")

            def on_page(pos, name=q["name"]):
                state["current"] = {"name": name, **pos}
                save_state()

            try:
                cards = run_search(q, resolve_pages(args.max_pages, q["max_pages"]),
                                   resume=resume, on_page=on_page, stop=stop)
            except NetworkDown as e:
                stop.halt("no_network", str(e))
            if stop.is_set():
                break         # state["current"] already holds the position
            added = absorb(q, cards, seen, new, known, cutoff, state["tally"])
            state["searched"].append(q["name"])
            state["current"] = None
            save_state()

            fetch_pending()
            result = write_output()
            sys.stderr.write(
                f"[{n}/{len(queries)}] {q['name']} done: {len(cards)} postings, "
                f"{added} new | so far {len(seen)} seen, {len(new)} new, "
                f"{len(new) - result['not_yet_fetched']} fetched | "
                f"{fmt_duration(time.monotonic() - started)} | snapshot -> {out}\n")
        else:
            fetch_pending()
            if not stop.is_set() and all(jid in fetched for jid in new):
                state["complete"] = True
    finally:
        jobs_file.close()
        save_state()
        result = write_output()

    if result["complete"]:
        # Its unread postings are in the snapshot now, where the next run finds them.
        if os.path.exists(paths["unread"]):
            os.remove(paths["unread"])
        return result, "done", None
    return result, stop.reason or "stopped", stop.detail


def cmd_record(args):
    """Write verdicts into the ledger so the next search skips them."""
    if args.json_file:
        with open(args.json_file) as f:
            entries = json.load(f)
    else:
        entries = json.loads(sys.stdin.read())
    if isinstance(entries, dict):
        entries = entries.get("verdicts", [])

    led = load_ledger()
    now = datetime.now(timezone.utc).isoformat()
    snapshot = read_json(collect_paths()["out"]) or {}
    collected = {j["job_id"]: snapshot.get("collected_at") for j in snapshot.get("jobs", [])}
    added = updated = 0
    for e in entries:
        jid = str(e["job_id"])
        rec = {
            "job_id": jid,
            "link": canonical_link(jid),
            "title": e.get("title"),
            "company": e.get("company"),
            "verdict": e["verdict"],           # SAVED | NOT_INTERESTED | UNREADABLE
            "reason": e.get("reason"),         # the gate and the line that decided it
            "onetap_vacancy_id": e.get("onetap_vacancy_id"),
            "linkedin_action": e.get("linkedin_action"),   # save | dismiss | None
            "judged_at": e.get("judged_at", now),
        }
        # A corrected verdict keeps its first date: it says nothing about a newer collect.
        old = led["jobs"].get(jid)
        rec["collected_at"] = (old.get("collected_at", old.get("judged_at")) if old
                               else collected.get(jid))
        if jid in led["jobs"]:
            updated += 1
        else:
            added += 1
        led["jobs"][jid] = rec
    save_ledger(led)
    sys.stderr.write(f"ledger: +{added} new, {updated} updated, {len(led['jobs'])} total\n")
    print(json.dumps({"added": added, "updated": updated, "total": len(led["jobs"])}, indent=2))


def cmd_ledger(args):
    led = load_ledger()
    jobs = list(led["jobs"].values())
    counts = {}
    for j in jobs:
        counts[j.get("verdict", "?")] = counts.get(j.get("verdict", "?"), 0) + 1
    if args.saved:
        print(json.dumps([j for j in jobs if j.get("verdict") == "SAVED"],
                         indent=2, ensure_ascii=False))
        return
    window = resolve_window(None, None, load_filters(), led)
    print(json.dumps({"total": len(jobs), "by_verdict": counts,
                      "last_run_at": window["last_run"],
                      "default_window": window}, indent=2))


def main():
    p = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("search", help="run the filter matrix, list unjudged jobs")
    s.add_argument("--query", action="append", help="run only this expanded cell (repeatable)")
    s.add_argument("--location", action="append", help="run only this location group (repeatable)")
    s.add_argument("--keyword", action="append", help="run only this keyword (repeatable)")
    s.add_argument("--dry-run", action="store_true",
                   help="print the expansion without calling LinkedIn")
    s.add_argument("--max-pages", type=int, default=None,
                   help="cap pages per query (10 jobs each). Default is uncapped: "
                        "each query pages until the endpoint runs dry. Use this to "
                        "sample cheaply, not to shorten a real run — a cap silently "
                        "truncates (measured: a 3-page cap saw 28 of 402 postings)")
    s.add_argument("--max-age-days", type=int, default=None,
                   help="search LinkedIn's last N+1 days (f_TPR) and drop cards dated "
                        "before midnight N days ago. Default: since the last run "
                        "(when the last judged collect started), capped at filters.json's "
                        "window; the configured window when the ledger is empty")
    s.add_argument("--since-days", type=float, default=None,
                   help="search exactly this window at the source (fractional days "
                        "ok, e.g. 'since Saturday 14:00'), no date cutoff. With "
                        "--max-age-days as well, f_TPR comes from this one and the "
                        "cutoff from that one")
    s.set_defaults(func=cmd_search)

    c = sub.add_parser("collect", help="search + fetch as one interruptible, resumable "
                                       "run, detached from this terminal by default")
    c.add_argument("-o", "--out", default=None,
                   help="the fetched postings; rewritten after every query, so it is "
                        "always a usable snapshot (default: "
                        f"data/{'/'.join(COLLECT_DIR)}/{SNAPSHOT_NAME})")
    c.add_argument("--state", default=None,
                   help="the run's folder: checkpoint, status.json, log (default: "
                        f"data/{'/'.join(COLLECT_DIR)}/, or <out>.run with -o)")
    c.add_argument("--fresh", action="store_true",
                   help="throw away the run there is — interrupted, or finished and "
                        "not yet judged — and start a new one")
    c.add_argument("--foreground", action="store_true",
                   help="run in this process instead of detached — for debugging")
    c.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    c.add_argument("--query", action="append", help="run only this expanded cell (repeatable)")
    c.add_argument("--location", action="append", help="run only this location group (repeatable)")
    c.add_argument("--keyword", action="append", help="run only this keyword (repeatable)")
    c.add_argument("--max-pages", type=int, default=None,
                   help="cap pages per query — for sampling only, see `search --help`")
    c.add_argument("--max-age-days", type=int, default=None,
                   help="search the last N+1 days, drop cards dated before N days "
                        "ago; default since the last run — see `search --help`")
    c.add_argument("--since-days", type=float, default=None,
                   help="exact window at the source — see `search --help`. A narrower "
                        "one on resume cuts down a run under way: finished queries "
                        "and fetched descriptions are kept")
    c.add_argument("--workers", type=int, default=None,
                   help=f"parallel description fetches, capped at {MAX_FETCH_WORKERS} "
                        f"(default 1, or what an interrupted run started with)")
    c.set_defaults(func=cmd_collect)

    cs = sub.add_parser("collect-status", help="is a collect running, how far it got, "
                                               "how it ended, what to run next")
    cs.add_argument("-o", "--out", default=None, help="as given to collect")
    cs.add_argument("--state", default=None, help="as given to collect")
    cs.add_argument("--json", action="store_true", help="the same, as JSON")
    cs.set_defaults(func=cmd_collect_status)

    f = sub.add_parser("fetch", help="fetch full postings")
    f.add_argument("job_ids", nargs="*")
    f.add_argument("--from-search", help="read job ids from a search output file")
    f.add_argument("--limit", type=int, default=None)
    f.add_argument("--workers", type=int, default=1,
                   help=f"parallel fetches, capped at {MAX_FETCH_WORKERS} (default 1)")
    f.set_defaults(func=cmd_fetch)

    r = sub.add_parser("record", help="write verdicts to the ledger")
    r.add_argument("json_file", nargs="?", help="verdicts file (default: stdin)")
    r.set_defaults(func=cmd_record)

    y = sub.add_parser("sync-filters", help="rebuild the search from onetap's saved filters")
    y.add_argument("onetap_filters", help="a saved get_my_filters response")
    y.add_argument("--dry-run", action="store_true", help="show the diff without writing")
    y.set_defaults(func=cmd_sync_filters)

    l = sub.add_parser("ledger", help="summarise the ledger")
    l.add_argument("--saved", action="store_true", help="print the SAVED records")
    l.set_defaults(func=cmd_ledger)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
