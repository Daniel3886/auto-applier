import contextlib
import io
import json
import os
import shutil
import signal
import sys
import tempfile
import unittest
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


class CollectWindowTest(unittest.TestCase):
    """`collect` end to end with the one HTTP function faked: which f_TPR each
    query sends LinkedIn, what is warned about, what the checkpoint keeps."""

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
        self.urls = []
        self.interrupt_on = None   # URL count at which the run is "Ctrl-C'd"
        self.pages = {}            # (keyword, start) -> search page HTML
        self.handlers = {}
        for p in [
            mock.patch.object(linkedin, "FILTERS_PATH", self.filters_path),
            mock.patch.object(linkedin, "LEDGER_PATH", self.ledger_path),
            mock.patch.object(linkedin.data_dir, "find_data_dir", return_value=self.data),
            mock.patch.object(linkedin, "get", side_effect=self.fake_get),
            mock.patch.object(linkedin.signal, "signal",
                              side_effect=lambda s, h: self.handlers.__setitem__(s, h)),
            mock.patch.object(linkedin, "polite"),
        ]:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(shutil.rmtree, self.data)

    def fake_get(self, url):
        self.urls.append(url)
        if self.interrupt_on is not None and len(self.urls) >= self.interrupt_on:
            self.handlers[signal.SIGINT](signal.SIGINT, None)
        if not url.startswith(linkedin.SEARCH_URL):
            return None           # a description: the posting is gone
        q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        # An empty page, unless the test laid one out: the query is done at once.
        return self.pages.get((q["keywords"][0], int(q["start"][0])), "")

    def judged(self, *days_ago):
        now = datetime.now(timezone.utc)
        with open(self.ledger_path, "w") as f:
            json.dump({"jobs": {str(i): {"job_id": str(i), "verdict": "NOT_INTERESTED",
                                         "judged_at": (now - timedelta(days=d)).isoformat()}
                                for i, d in enumerate(days_ago)}}, f)

    def collect(self, *flags):
        out, err = io.StringIO(), io.StringIO()
        code = 0
        argv = ["linkedin.py", "collect", "-o", self.out, *flags]
        with mock.patch.object(sys, "argv", argv), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                linkedin.main()
            except SystemExit as e:
                code = e.code
        summary = json.loads(out.getvalue()) if out.getvalue() else None
        return summary, err.getvalue(), code

    def tprs(self, urls=None):
        return [urllib.parse.parse_qs(urllib.parse.urlparse(u).query)["f_TPR"][0]
                for u in self.searches(self.urls if urls is None else urls)]

    def searches(self, urls):
        return [u for u in urls if u.startswith(linkedin.SEARCH_URL)]

    def keywords(self, urls):
        return [urllib.parse.parse_qs(urllib.parse.urlparse(u).query)["keywords"][0]
                for u in self.searches(urls)]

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

if __name__ == "__main__":
    unittest.main()
