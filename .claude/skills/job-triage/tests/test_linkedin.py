import contextlib
import io
import json
import os
import shutil
import signal
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
from datetime import datetime, timedelta, timezone
from unittest import mock

import linkedin

CARD = """
<li><div class="base-card relative" data-entity-urn="urn:li:jobPosting:{id}">
  <h3 class="base-search-card__title">{title}</h3>
  <h4 class="base-search-card__subtitle"><a href="/c/acme">{company}</a></h4>
  <span class="job-search-card__location">{location}</span>
  <time datetime="2026-10-01">1 day ago</time>
</div></li>
"""


class ParseCardsTest(unittest.TestCase):
    def test_reads_every_card_on_a_page(self):
        page = CARD.format(id=111, title="Dev", company="Acme", location="Berlin") + \
            CARD.format(id=222, title="Ops", company="Apex", location="Munich")
        cards = linkedin.parse_cards(page)
        self.assertEqual([c["job_id"] for c in cards], ["111", "222"])
        self.assertEqual(cards[0]["title"], "Dev")
        self.assertEqual(cards[0]["company"], "Acme")
        self.assertEqual(cards[0]["location"], "Berlin")
        self.assertEqual(cards[0]["posted_at"], "2026-10-01")

    def test_link_is_the_canonical_form_without_tracking(self):
        [card] = linkedin.parse_cards(CARD.format(id=333, title="Dev", company="Acme", location="Berlin"))
        self.assertEqual(card["link"], "https://www.linkedin.com/jobs/view/333")
        self.assertEqual(linkedin.canonical_link("333"), card["link"])

    def test_an_empty_page_has_no_cards(self):
        self.assertEqual(linkedin.parse_cards("<html></html>"), [])


class ExpandQueriesTest(unittest.TestCase):
    def filters(self, **over):
        base = {
            "backend": "guest",
            "defaults": {"timePosted": ["r86400"], "sortBy": "DD"},
            "keywords": ["React", "Node.js"],
            "locations": [
                {"name": "remote", "workplace": ["REMOTE"], "geoId": "1"},
                {"name": "berlin", "workplace": ["ONSITE"], "location": "Berlin, Germany"},
            ],
        }
        base.update(over)
        return base

    def test_is_the_cross_of_keywords_and_locations(self):
        queries, collapsed = linkedin.expand_queries(self.filters())
        self.assertEqual(len(queries), 4)
        self.assertEqual(collapsed, 0)
        self.assertEqual({q["params"]["f_TPR"] for q in queries}, {"r86400"})

    def test_geo_id_beats_a_location_string(self):
        queries, _ = linkedin.expand_queries(self.filters())
        remote = next(q for q in queries if q["location_group"] == "remote")
        self.assertEqual(remote["params"]["geoId"], "1")
        self.assertNotIn("location", remote["params"])

    def test_groups_differing_only_by_workplace_collapse_into_one_request(self):
        locations = [
            {"name": "a", "workplace": ["REMOTE"], "geoId": "1"},
            {"name": "b", "workplace": ["HYBRID"], "geoId": "1"},
        ]
        queries, collapsed = linkedin.expand_queries(self.filters(locations=locations))
        self.assertEqual(len(queries), 2)
        self.assertEqual(collapsed, 2)
        self.assertEqual(queries[0]["expected_workplace"], ["HYBRID", "REMOTE"])

    def test_a_location_with_no_target_is_an_error(self):
        with self.assertRaises(SystemExit):
            linkedin.expand_queries(self.filters(locations=[{"name": "nowhere", "workplace": []}]))

    def test_workplace_is_never_sent_to_the_guest_backend(self):
        queries, _ = linkedin.expand_queries(self.filters())
        self.assertTrue(all("f_WT" not in q["params"] for q in queries))


class SalaryHintsTest(unittest.TestCase):
    def test_picks_lines_that_look_like_pay(self):
        text = "We are great.\nSalary: 20 000 - 25 000 PLN per month\nEUR 5000-6000 net\nBenefits: fruit"
        self.assertEqual(
            linkedin.salary_hints(text),
            ["Salary: 20 000 - 25 000 PLN per month", "EUR 5000-6000 net"],
        )

    def test_hourly_rates_in_other_currencies(self):
        self.assertEqual(linkedin.salary_hints("Rate: 150 zł/h"), ["Rate: 150 zł/h"])

    def test_no_description_no_hints(self):
        self.assertEqual(linkedin.salary_hints(None), [])

    def test_respects_the_limit_and_skips_repeats(self):
        text = "\n".join(["EUR 5000 per month"] * 3 + [f"USD {n}000 per year" for n in range(10, 20)])
        hints = linkedin.salary_hints(text, limit=3)
        self.assertEqual(len(hints), 3)
        self.assertEqual(len(set(hints)), 3)


class LedgerTest(unittest.TestCase):
    def test_reading_the_ledger_without_a_data_dir_is_an_error(self):
        from unittest import mock
        with mock.patch.object(linkedin.data_dir, "find_data_dir", return_value=None), \
                mock.patch.object(linkedin.data_dir, "location", return_value="/nowhere"):
            with self.assertRaises(SystemExit):
                linkedin.load_ledger()


DAY = 86400


class CollectHarness(unittest.TestCase):
    """`collect` end to end with the one HTTP request faked. The candidate's
    data lives in a temp folder; pauses between retries are recorded, not slept."""

    def setUp(self):
        self.data = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.data, "linkedin"))
        self.filters_path = os.path.join(self.data, "linkedin", "filters.json")
        self.ledger_path = os.path.join(self.data, "linkedin", "ledger.json")
        with open(self.filters_path, "w") as f:
            json.dump({
                "backend": "guest",
                "defaults": {"timePosted": ["r2592000"], "sortBy": "DD"},
                "keywords": ["React", "Node.js"],
                "locations": [{"name": "pl", "workplace": ["REMOTE"], "geoId": "1"}],
            }, f)
        self.out = os.path.join(self.data, "out.json")
        self.dir = os.path.join(self.data, "cache", "linkedin-collect")
        self.urls = []
        self.sleeps = []
        self.interrupt_on = None   # URL count at which the run is "Ctrl-C'd"
        self.pages = {}            # (keyword, start) -> search page HTML
        self.errors = []           # exceptions the next requests raise, in order
        self.offline_after = None  # URL count after which the network is gone...
        self.offline_calls = 0     # ...for this many requests
        self.handlers = {}
        for p in [
            mock.patch.dict(os.environ, {linkedin.data_dir.ENV_VAR: self.data}),
            mock.patch.object(linkedin, "FILTERS_PATH", self.filters_path),
            mock.patch.object(linkedin, "LEDGER_PATH", self.ledger_path),
            mock.patch.object(linkedin, "request", side_effect=self.fake_request),
            mock.patch.object(linkedin, "_sleep", side_effect=self.fake_sleep),
            mock.patch.object(linkedin.signal, "signal",
                              side_effect=lambda s, h: self.handlers.__setitem__(s, h)),
            mock.patch.object(linkedin, "polite"),
        ]:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(shutil.rmtree, self.data)

    def fake_sleep(self, seconds):
        self.sleeps.append(seconds)
        linkedin._cooldown_until = 0.0

    def fake_request(self, url, timeout=30):
        self.urls.append(url)
        if self.interrupt_on is not None and len(self.urls) >= self.interrupt_on:
            self.handlers[signal.SIGINT](signal.SIGINT, None)
        if self.offline_after is not None and len(self.urls) > self.offline_after \
                and self.offline_calls:
            self.offline_calls -= 1
            raise urllib.error.URLError(OSError(8, "nodename nor servname provided"))
        if self.errors:
            raise self.errors.pop(0)
        if not url.startswith(linkedin.SEARCH_URL):
            # A description: the posting is gone.
            raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
        q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        # An empty page, unless the test laid one out: the query is done at once.
        return self.pages.get((q["keywords"][0], int(q["start"][0])), "")

    def judged(self, *days_ago):
        now = datetime.now(timezone.utc)
        with open(self.ledger_path, "w") as f:
            json.dump({"jobs": {str(i): {"job_id": str(i), "verdict": "NOT_INTERESTED",
                                         "judged_at": (now - timedelta(days=d)).isoformat()}
                                for i, d in enumerate(days_ago)}}, f)

    def run_cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        code = 0
        with mock.patch.object(sys, "argv", ["linkedin.py", *argv]), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                linkedin.main()
            except SystemExit as e:
                code = e.code
        return out.getvalue(), err.getvalue(), code

    def collect(self, *flags):
        out, err, code = self.run_cli("collect", "--foreground", "-o", self.out, *flags)
        return (json.loads(out) if out else None), err, code

    def tprs(self, urls=None):
        return [urllib.parse.parse_qs(urllib.parse.urlparse(u).query)["f_TPR"][0]
                for u in self.searches(self.urls if urls is None else urls)]

    def searches(self, urls):
        return [u for u in urls if u.startswith(linkedin.SEARCH_URL)]

    def keywords(self, urls):
        return [urllib.parse.parse_qs(urllib.parse.urlparse(u).query)["keywords"][0]
                for u in self.searches(urls)]


class CollectWindowTest(CollectHarness):
    """Which f_TPR each query sends LinkedIn, what is warned about, what the
    checkpoint keeps."""

    def test_max_age_days_narrows_the_search_at_linkedin_by_one_extra_day(self):
        _, _, code = self.collect("--max-age-days", "7")
        self.assertEqual(code, 0)
        self.assertEqual(self.tprs(), [f"r{8 * DAY}"] * 2)

    def test_since_days_is_the_exact_window_in_seconds(self):
        self.collect("--since-days", "2.5")
        self.assertEqual(self.tprs(), [f"r{int(2.5 * DAY)}"] * 2)

    def test_since_days_sets_the_source_window_when_both_are_given(self):
        summary, _, _ = self.collect("--since-days", "2", "--max-age-days", "7")
        self.assertEqual(self.tprs(), [f"r{2 * DAY}"] * 2)
        cutoff = datetime.fromisoformat(summary["window"]["cutoff"])
        self.assertEqual((datetime.now(timezone.utc).date() - cutoff.date()).days, 7)

    def test_with_no_flag_the_window_runs_since_the_last_run(self):
        self.judged(10, 3, 5)
        self.collect()
        self.assertEqual(self.tprs(), [f"r{4 * DAY}"] * 2)

    def test_the_default_window_is_capped_at_the_configured_one(self):
        self.judged(60)
        summary, err, code = self.collect()
        self.assertEqual(code, 0)
        self.assertEqual(self.tprs(), ["r2592000"] * 2)
        today = datetime.now(timezone.utc).date()
        gap = summary["window_gap"]
        self.assertEqual(gap["from"], (today - timedelta(days=60)).isoformat())
        self.assertEqual(gap["to"], (today - timedelta(days=30)).isoformat())
        self.assertIn("WARNING", err)

    def test_an_empty_ledger_uses_the_configured_window(self):
        summary, _, _ = self.collect()
        self.assertEqual(self.tprs(), ["r2592000"] * 2)
        self.assertIsNone(summary["window_gap"])

    def test_a_window_shorter_than_the_time_since_the_last_run_warns_and_goes_on(self):
        self.judged(10)
        summary, err, code = self.collect("--max-age-days", "3")
        self.assertEqual(code, 0)
        self.assertTrue(summary["complete"])
        today = datetime.now(timezone.utc).date()
        gap = summary["window_gap"]
        self.assertEqual(gap["from"], (today - timedelta(days=10)).isoformat())
        self.assertEqual(gap["to"], (today - timedelta(days=4)).isoformat())
        self.assertIn("WARNING", err)
        self.assertIn(gap["from"], err)
        self.assertIn(gap["to"], err)

    def test_a_window_reaching_back_to_the_last_run_has_no_gap(self):
        self.judged(3)
        summary, err, _ = self.collect("--max-age-days", "3")
        self.assertIsNone(summary["window_gap"])
        self.assertNotIn("WARNING", err)

    def test_a_resumed_run_keeps_the_window_it_started_with(self):
        self.judged(3)
        self.interrupt_on = 1
        _, _, code = self.collect()
        self.assertEqual(code, 130)
        first = self.tprs()
        self.assertEqual(first, [f"r{4 * DAY}"])
        self.judged(3, 0)         # a snapshot was judged in between
        self.interrupt_on = None
        summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertTrue(summary["complete"])
        self.assertEqual(self.tprs(), [f"r{4 * DAY}"] * len(self.urls))

    def test_resuming_with_a_narrower_since_days_keeps_what_was_searched(self):
        self.pages[("Node.js", 0)] = "".join(
            CARD.format(id=i, title="Dev", company="Acme", location="Warsaw")
            for i in range(10))
        self.interrupt_on = 3     # stopped on Node.js's second page
        _, _, code = self.collect("--since-days", "7")
        self.assertEqual(code, 130)
        self.assertEqual(self.keywords(self.urls), ["React", "Node.js", "Node.js"])
        self.assertEqual(self.tprs(), [f"r{7 * DAY}"] * 3)
        self.interrupt_on = None
        before = len(self.urls)
        summary, err, code = self.collect("--since-days", "1")
        self.assertEqual(code, 0, err)
        rest = self.searches(self.urls[before:])
        # React is not searched again; Node.js carries on from its page, in
        # the new window, with the cards it already held.
        self.assertEqual(self.keywords(rest), ["Node.js"])
        self.assertEqual(self.tprs(rest), [f"r{DAY}"])
        self.assertEqual(urllib.parse.parse_qs(urllib.parse.urlparse(rest[0]).query)["start"],
                         ["10"])
        self.assertEqual(summary["queries_done"], 2)
        self.assertEqual(summary["total_seen"], 10)


def cards(*ids):
    return "".join(CARD.format(id=i, title="Dev", company="Acme", location="Warsaw")
                   for i in ids)


def dead_pid():
    import subprocess
    p = subprocess.Popen([sys.executable, "-c", "pass"])
    p.wait()
    return p.pid


class CollectRunTest(CollectHarness):
    """The run in its own folder of the data repo: one at a time, carried on
    with the flags it started with, network outages waited out, every ending
    recorded in status.json."""

    @classmethod
    def setUpClass(cls):
        cls.dead_pid = dead_pid()

    def setUp(self):
        super().setUp()
        self.popen = mock.patch.object(linkedin.subprocess, "Popen",
                                       side_effect=AssertionError("nothing is spawned"))
        self.popen.start()
        self.addCleanup(self.popen.stop)
        self.which = mock.patch.object(linkedin.shutil, "which", return_value=None)
        self.which.start()
        self.addCleanup(self.which.stop)

    def collect(self, *flags):
        out, err, code = self.run_cli("collect", "--foreground", *flags)
        try:
            out = json.loads(out)
        except ValueError:
            pass
        return out, err, code

    def status_file(self):
        with open(os.path.join(self.dir, "status.json")) as f:
            return json.load(f)

    def write(self, name, data):
        os.makedirs(self.dir, exist_ok=True)
        with open(os.path.join(self.dir, name), "w") as f:
            f.write(data if isinstance(data, str) else json.dumps(data))

    def status(self):
        text, _, code = self.run_cli("collect-status")
        self.assertEqual(code, 0)
        raw, _, _ = self.run_cli("collect-status", "--json")
        return json.loads(raw), text

    def ledger(self, *ids):
        now = datetime.now(timezone.utc).isoformat()
        with open(self.ledger_path, "w") as f:
            json.dump({"jobs": {str(i): {"job_id": str(i), "verdict": "NOT_INTERESTED",
                                         "judged_at": now} for i in ids}}, f)

    # -- where it lives ----------------------------------------------------

    def test_a_run_lives_in_the_cache_folder_of_the_data_repo(self):
        summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertEqual(summary["out"], os.path.join(self.dir, "linkedin.json"))
        for name in ("linkedin.json", "state.json", "jobs.jsonl", "status.json"):
            self.assertTrue(os.path.exists(os.path.join(self.dir, name)), name)
        st = self.status_file()
        self.assertEqual(st["reason"], "done")
        self.assertEqual(st["exit_code"], 0)
        self.assertEqual(st["pid"], os.getpid())
        self.assertTrue(st["ended_at"])

    # -- one at a time -----------------------------------------------------

    def test_a_live_run_is_not_started_twice(self):
        self.write("status.json", {"pid": os.getpid(), "flags": {},
                                   "started_at": datetime.now(timezone.utc).isoformat()})
        out, err, code = self.collect("--keyword", "React")
        self.assertEqual(code, 0)
        self.assertEqual(self.urls, [])
        self.assertIn("already running", err)
        self.assertIn("running (pid", out)
        # Detached, the same: nothing is spawned.
        _, _, code = self.run_cli("collect")
        self.assertEqual(code, 0)

    # -- interrupted -------------------------------------------------------

    def interrupted(self):
        self.interrupt_on = 1
        _, _, code = self.collect("--keyword", "React", "--since-days", "7")
        self.assertEqual(code, 130)
        self.interrupt_on = None
        self.assertEqual(self.status_file()["reason"], "stopped")
        return len(self.urls)

    def test_an_interrupted_run_is_carried_on_with_the_flags_it_started_with(self):
        before = self.interrupted()
        summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertTrue(summary["complete"])
        # Only React, cut off on its first page: Node.js was never asked for.
        self.assertEqual(self.keywords(self.urls[before:]), ["React"])
        self.assertEqual(summary["queries_total"], 1)
        self.assertEqual(self.status_file()["flags"]["keyword"], ["React"])

    def test_other_flags_on_an_interrupted_run_are_refused_with_the_way_out(self):
        before = self.interrupted()
        _, _, code = self.collect("--keyword", "Node.js")
        self.assertIsInstance(code, str)
        self.assertIn("--fresh", code)
        self.assertIn("--keyword React", code)
        self.assertEqual(len(self.urls), before)

    def test_the_same_flags_again_carry_the_run_on(self):
        self.interrupted()
        _, err, code = self.collect("--keyword", "React")
        self.assertEqual(code, 0, err)

    def test_a_narrower_since_days_cuts_an_interrupted_run_down(self):
        self.pages[("React", 0)] = cards(*range(10))
        self.interrupt_on = 2
        _, _, code = self.collect("--keyword", "React", "--since-days", "7")
        self.assertEqual(code, 130)
        self.interrupt_on = None
        before = len(self.urls)
        summary, err, code = self.collect("--since-days", "1")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.keywords(self.urls[before:]), ["React"])
        self.assertEqual(self.tprs(self.urls[before:]), [f"r{DAY}"])
        self.assertEqual(self.status_file()["flags"]["since_days"], 1.0)

    def test_fresh_throws_an_interrupted_run_away(self):
        before = self.interrupted()
        summary, err, code = self.collect("--fresh")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.keywords(self.urls[before:]), ["React", "Node.js"])
        self.assertEqual(summary["queries_total"], 2)

    # -- finished ----------------------------------------------------------

    def finished(self):
        self.pages[("React", 0)] = cards(101, 102)
        summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertEqual(summary["new_count"], 2)
        return len(self.urls)

    def test_a_finished_run_not_yet_judged_is_not_thrown_away(self):
        before = self.finished()
        _, _, code = self.collect()
        self.assertIsInstance(code, str)
        self.assertIn("2 postings not yet judged", code)
        self.assertIn("--fresh", code)
        self.assertEqual(len(self.urls), before)
        _, err, code = self.collect("--fresh")
        self.assertEqual(code, 0, err)
        self.assertGreater(len(self.urls), before)

    def record(self, *ids):
        entries = json.dumps([{"job_id": str(i), "verdict": "NOT_INTERESTED",
                               "reason": "Gate 1."} for i in ids])
        with mock.patch.object(sys, "stdin", io.StringIO(entries)):
            _, err, code = self.run_cli("record")
        self.assertEqual(code, 0, err)
        with open(self.ledger_path) as f:
            return json.load(f)["jobs"]

    def test_the_next_window_starts_at_the_collect_not_at_the_judging(self):
        self.finished()
        with open(os.path.join(self.dir, "state.json")) as f:
            started = json.load(f)["started_at"]
        jobs = self.record(101, 102)
        self.assertEqual(jobs["101"]["collected_at"], started)
        # A correction later on, with that snapshot gone, does not move the start.
        os.remove(os.path.join(self.dir, "linkedin.json"))
        self.assertEqual(self.record(101)["101"]["collected_at"], started)

    def test_a_run_over_some_queries_does_not_move_the_next_window(self):
        self.judged(10)
        self.pages[("React", 0)] = cards(101)
        self.collect("--keyword", "React")
        self.record(101)
        self.collect()
        self.assertEqual(self.tprs()[-1], f"r{11 * DAY}")

    def test_a_posting_that_could_not_be_read_is_fetched_again_by_the_next_run(self):
        self.pages[("React", 0)] = cards(101)
        wall = {"job_id": "101", "ok": False, "error": "no description block"}
        with mock.patch.object(linkedin, "fetch_posting", return_value=dict(wall)):
            self.collect()
        self.assertEqual(self.status()[0]["unjudged"], 0)
        self.pages.clear()
        read = {"job_id": "101", "ok": True, "description": "text"}
        with mock.patch.object(linkedin, "fetch_posting", return_value=dict(read)):
            summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertEqual(summary["ok"], 1)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "unread.json")))

    def test_a_finished_and_judged_run_is_cleared_and_its_log_kept_once(self):
        self.finished()
        self.ledger(101, 102)
        self.write("collect.log", "last run\n")
        self.write("collect.log.1", "the run before\n")
        self.pages = {}
        summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertEqual(summary["new_count"], 0)
        with open(os.path.join(self.dir, "collect.log.1")) as f:
            self.assertEqual(f.read(), "last run\n")
        self.assertFalse(os.path.exists(os.path.join(self.dir, "collect.log")))

    # -- the network -------------------------------------------------------

    def test_a_short_outage_is_waited_out_and_nothing_is_lost(self):
        self.pages[("React", 0)] = cards(1, 2)
        self.offline_after, self.offline_calls = 1, 3
        summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertTrue(summary["complete"])
        self.assertEqual(summary["new_count"], 2)
        self.assertEqual(self.sleeps, [5.0, 10.0, 20.0])
        self.assertEqual(self.keywords(self.urls).count("Node.js"), 1)

    def test_a_long_outage_stops_the_run_cleanly_and_it_carries_on_later(self):
        self.pages[("React", 0)] = cards(1, 2)
        self.offline_after, self.offline_calls = 3, 1000   # after React's fetches
        summary, err, code = self.collect()
        self.assertEqual(code, 75)
        self.assertFalse(summary["complete"])
        self.assertEqual(summary["reason"], "no_network")
        self.assertEqual(sum(self.sleeps), linkedin.NETWORK_WAIT_LIMIT)
        st = self.status_file()
        self.assertEqual(st["reason"], "no_network")
        self.assertIn("no network", st["detail"])
        self.offline_calls = 0
        before = len(self.urls)
        summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertTrue(summary["complete"])
        self.assertEqual(self.keywords(self.urls[before:]), ["Node.js"])
        self.assertEqual(summary["new_count"], 2)

    def test_http_answers_are_not_network_errors(self):
        self.errors = [urllib.error.HTTPError(linkedin.SEARCH_URL, 429, "Too Many", {}, None)]
        summary, err, code = self.collect()
        self.assertEqual(code, 0, err)
        self.assertEqual(self.sleeps, [2.0])
        self.assertIn("http 429", err)

    def test_an_http_error_that_persists_still_fails_the_run_and_is_recorded(self):
        self.errors = [urllib.error.HTTPError(linkedin.SEARCH_URL, 500, "Oops", {}, None)
                       for _ in range(4)]
        _, err, code = self.collect()
        self.assertEqual(code, 1)
        self.assertEqual(self.sleeps, [2.0, 4.0, 8.0])
        self.assertIn("Traceback", err)
        st = self.status_file()
        self.assertEqual((st["reason"], st["exit_code"]), ("crashed", 1))

    # -- collect-status ----------------------------------------------------

    def test_status_with_no_run(self):
        r, text = self.status()
        self.assertEqual(r["state"], "none")
        self.assertIn("triage.py collect --source linkedin", r["next"][0]["command"])
        self.assertIn("no run", text)

    def test_status_of_a_running_run(self):
        self.write("state.json", {"fingerprint": {"queries": ["a", "b", "c"]},
                                  "searched": ["a"], "current": {"name": "b"},
                                  "new": ["1", "2"]})
        started = datetime.now(timezone.utc) - timedelta(minutes=10)
        self.write("status.json", {"pid": os.getpid(), "started_at": started.isoformat(),
                                   "queries_done_at_start": 0, "detached": True,
                                   "sleep_guard": None})
        r, text = self.status()
        self.assertEqual(r["state"], "running")
        self.assertEqual((r["queries_done"], r["queries_total"]), (1, 3))
        self.assertEqual(r["current_query"], "b")
        self.assertEqual(r["new_postings"], 2)
        self.assertAlmostEqual(r["eta_seconds"], 1200, delta=5)
        self.assertIn("kill -INT", r["next"][-1]["command"])
        self.assertIn("1/3, at b", text)
        self.assertIn("to go", text)
        self.assertIn("no sleep guard", text)

    def test_status_of_a_finished_run_says_what_is_left_to_judge(self):
        self.finished()
        r, text = self.status()
        self.assertEqual((r["state"], r["unjudged"]), ("done", 2))
        self.assertIn("batch --linkedin", r["next"][0]["command"])
        self.ledger(101, 102)
        r, _ = self.status()
        self.assertEqual(r["unjudged"], 0)
        self.assertIn("collect --source linkedin", r["next"][0]["command"])

    def test_status_of_a_stopped_run(self):
        self.interrupted()
        r, text = self.status()
        self.assertEqual(r["state"], "stopped")
        self.assertEqual(r["reason"], "stopped by hand")
        self.assertEqual([s["command"].endswith("--fresh") for s in r["next"]],
                         [False, True])
        self.assertIn("window:", text)

    def test_status_of_a_run_without_network(self):
        self.offline_after, self.offline_calls = 0, 1000
        self.collect()
        r, text = self.status()
        self.assertEqual(r["state"], "no_network")
        self.assertIn("no network", text)
        self.assertIsNone(r["log_tail"])

    def test_status_of_a_crashed_run_shows_the_end_of_the_log(self):
        self.errors = [urllib.error.HTTPError(linkedin.SEARCH_URL, 500, "Oops", {}, None)
                       for _ in range(4)]
        self.collect()
        self.write("collect.log", "".join(f"line {i}\n" for i in range(40)) +
                   "urllib.error.HTTPError: HTTP Error 500: Oops\n")
        r, text = self.status()
        self.assertEqual(r["state"], "crashed")
        self.assertEqual(len(r["log_tail"]), linkedin.LOG_TAIL)
        self.assertEqual(r["log_tail"][-1], "urllib.error.HTTPError: HTTP Error 500: Oops")
        self.assertIn("HTTP Error 500", text)

    def test_status_of_a_run_whose_process_vanished(self):
        self.write("status.json", {"pid": self.dead_pid,
                                   "started_at": datetime.now(timezone.utc).isoformat()})
        r, text = self.status()
        self.assertEqual(r["state"], "vanished")
        self.assertIn("process is gone", text)
        self.assertIn("carry it on", r["next"][0]["do"])

    def test_status_reports_a_window_gap(self):
        self.judged(60)
        self.collect()
        r, text = self.status()
        self.assertIsNotNone(r["window_gap"])
        self.assertIn("WARNING", text)

    # -- detached ----------------------------------------------------------

    def detach(self, *flags, tools=()):
        self.popen.stop()
        self.which.stop()
        proc = mock.Mock(pid=4242)
        with mock.patch.object(linkedin.subprocess, "Popen", return_value=proc) as popen, \
                mock.patch.object(linkedin.shutil, "which",
                                  side_effect=lambda n: f"/bin/{n}" if n in tools else None):
            out, err, code = self.run_cli("collect", *flags)
        self.popen.start()
        self.which.start()
        self.assertEqual(code, 0, err)
        self.assertEqual(popen.call_count, 1)
        cmd = popen.call_args.args[0]
        self.assertTrue(popen.call_args.kwargs["start_new_session"])
        return cmd, json.loads(out), err

    def test_a_detached_run_is_spawned_awake_and_recorded(self):
        cmd, out, err = self.detach("--workers", "2", tools=("caffeinate",))
        self.assertEqual(cmd[:2], ["caffeinate", "-i"])
        self.assertIn("--foreground", cmd)
        self.assertIn("--child", cmd)
        self.assertEqual(cmd[cmd.index("--workers") + 1], "2")
        self.assertEqual(self.urls, [])
        st = self.status_file()
        self.assertEqual((st["pid"], st["sleep_guard"], st["detached"]),
                         (4242, "caffeinate", True))
        self.assertEqual((out["started"], out["pid"]), ("new", 4242))
        self.assertIn("collect-status", out["status"])

    def test_on_linux_the_sleep_guard_is_systemd_inhibit(self):
        cmd, _, _ = self.detach(tools=("systemd-inhibit",))
        self.assertEqual(cmd[0], "systemd-inhibit")
        self.assertIn(sys.executable, cmd)

    def test_without_a_sleep_guard_the_run_starts_all_the_same(self):
        cmd, _, err = self.detach()
        self.assertEqual(cmd[0], sys.executable)
        self.assertIsNone(self.status_file()["sleep_guard"])
        self.assertIn("No sleep guard", err)

    def test_a_detached_resume_passes_the_saved_flags_on(self):
        self.interrupted()
        cmd, out, _ = self.detach()
        self.assertEqual(out["started"], "resume")
        self.assertEqual(cmd[cmd.index("--keyword") + 1], "React")
        self.assertEqual(cmd[cmd.index("--since-days") + 1], "7")

    # -- notification ------------------------------------------------------

    def notified(self, *flags, tools=("osascript",)):
        self.which.stop()
        with mock.patch.object(linkedin.shutil, "which",
                               side_effect=lambda n: f"/bin/{n}" if n in tools else None), \
                mock.patch.object(linkedin.subprocess, "run") as run:
            _, err, code = self.collect(*flags)
        self.which.start()
        return run, code

    def test_a_detached_run_notifies_once_when_it_ends(self):
        self.pages[("React", 0)] = cards(1, 2, 3)
        run, code = self.notified("--child")
        self.assertEqual(code, 0)
        self.assertEqual(run.call_count, 1)
        cmd = run.call_args.args[0]
        self.assertEqual(cmd[0], "osascript")
        self.assertEqual(cmd[-1], "LinkedIn: collected 3 vacancies")

    def test_a_stopped_run_notifies_with_the_reason(self):
        self.offline_after, self.offline_calls = 0, 1000
        run, code = self.notified("--child", tools=("notify-send",))
        self.assertEqual(code, 75)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(run.call_args.args[0][0], "notify-send")
        self.assertIn("no network", run.call_args.args[0][-1])

    def test_no_notification_tool_is_no_error(self):
        run, code = self.notified("--child", tools=())
        self.assertEqual(code, 0)
        run.assert_not_called()

    def test_a_foreground_run_does_not_notify(self):
        run, code = self.notified()
        self.assertEqual(code, 0)
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
