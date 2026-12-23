import contextlib
import io
import json
import os
import tempfile
import unittest
from types import SimpleNamespace

import check

TEXT = (
    "we are building a scalable platform using python and typescript with strong ownership "
    "across the whole stack and close collaboration with product teams every single week"
)


def rec(company, title, description=TEXT, **extra):
    return {"company": company, "title": title, "description": description, **extra}


class ThresholdsTest(unittest.TestCase):
    def test_thresholds_are_the_measured_ones(self):
        # These lines were measured on real batches (see the comments above them in
        # check.py and applications-check/SKILL.md). Changing one without re-measuring
        # risks merging two different jobs, so this test makes the change deliberate:
        # re-measure, then update both the constant and this test.
        self.assertEqual(
            (check.AUTO_MERGE, check.SUSPECT, check.AGENCY),
            (0.85, 0.50, 0.35),
            "duplicate thresholds changed: re-measure first (CONTRIBUTING.md, Triage)",
        )


class NamesTest(unittest.TestCase):
    def test_company_suffix_noise_is_ignored(self):
        self.assertEqual(check.company_key("Acme Poland"), check.company_key("Acme"))
        self.assertEqual(check.company_key("Acme Ltd"), check.company_key("ACME"))

    def test_different_companies_stay_different(self):
        self.assertNotEqual(check.company_key("Acme"), check.company_key("Apex"))

    def test_title_noise_and_parentheticals_are_stripped(self):
        self.assertEqual(check.clean("Senior Dev (React) - Remote"), "senior dev")

    def test_parentheticals_survive_in_the_strict_form(self):
        self.assertIn("(react)", check.clean_keep_parens("Senior Dev (React)"))

    def test_acronym_needs_several_words(self):
        self.assertEqual(check.acronym("Acme Consulting Group"), "acg")
        self.assertEqual(check.acronym("Acme"), "")

    def test_alias_resolves_an_abbreviation_to_its_full_name(self):
        items = [{"company": "ACG"}, {"company": "Acme Consulting Group"}]
        self.assertEqual(check.company_aliases(items), {"acg": "acme consulting"})

    def test_alias_needs_the_full_name_in_the_same_batch(self):
        self.assertEqual(check.company_aliases([{"company": "ACG"}]), {})

    def test_ambiguous_acronym_is_left_alone(self):
        items = [{"company": "ACG"}, {"company": "Acme Consulting Group"}, {"company": "Apex Capital Group"}]
        self.assertEqual(check.company_aliases(items), {})


class SeniorityTest(unittest.TestCase):
    def test_conflict_between_junior_and_senior(self):
        self.assertTrue(check.seniority_conflict("Junior Developer", "Senior Developer"))

    def test_no_conflict_when_a_title_states_nothing(self):
        self.assertFalse(check.seniority_conflict("Developer", "Senior Developer"))

    def test_mid_and_middle_are_one_level(self):
        self.assertFalse(check.seniority_conflict("Mid Developer", "Middle Developer"))


    def test_abbreviated_and_polish_levels_conflict_too(self):
        self.assertTrue(check.seniority_conflict("Jr. Frontend Developer", "Senior Frontend Developer"))
        self.assertTrue(check.seniority_conflict("Młodszy Programista", "Starszy Programista"))
        self.assertFalse(check.seniority_conflict("Sr. Developer", "Senior Developer"))


class SimilarityTest(unittest.TestCase):
    def test_containment_is_over_the_smaller_set(self):
        a = check.shingles(TEXT)
        b = check.shingles(TEXT + " plus an extra sentence that only the longer copy carries here")
        self.assertEqual(check.containment(a, b), 1.0)

    def test_containment_of_nothing_is_zero(self):
        self.assertEqual(check.containment(set(), check.shingles(TEXT)), 0.0)

    def test_title_similarity_folds_plurals(self):
        self.assertEqual(check.title_similarity("Games Developer", "Game Developer"), 1.0)

    def test_link_key_ignores_scheme_www_query_and_slash(self):
        self.assertEqual(
            check.link_key("HTTPS://www.Example.com/jobs/1/?utm=x#top"),
            check.link_key("http://example.com/jobs/1"),
        )


    def test_link_key_keeps_the_parameter_that_names_the_job(self):
        a = check.link_key("https://pl.indeed.com/viewjob?jk=aaa&utm_source=x")
        self.assertNotEqual(a, check.link_key("https://pl.indeed.com/viewjob?jk=bbb"))
        self.assertEqual(a, check.link_key("https://pl.indeed.com/viewjob?from=mail&jk=aaa"))
        self.assertEqual(check.link_key("https://boards.greenhouse.io/acme/jobs/123?gh_jid=123"),
                         check.link_key("https://boards.greenhouse.io/acme/jobs/123"))


class CompareTest(unittest.TestCase):
    def test_a_one_line_teaser_under_another_title_is_not_a_merge(self):
        teaser = " ".join(TEXT.split()[:9])
        self.assertEqual(check.compare(rec("Acme", "Data Analyst", teaser), rec("Acme", "Backend Developer"))[0], "suspect")
        self.assertEqual(check.compare(rec("Acme", "Backend Developer", teaser), rec("Acme", "Backend Developer"))[0], "same")

    def test_same_link_is_the_same_job(self):
        x = rec("Acme", "Dev", "alpha beta gamma", link="https://a.com/1?x=1")
        y = rec("Acme", "Dev", "completely different words here", link="https://a.com/1")
        self.assertEqual(check.compare(x, y)[0], "same")

    def test_identical_descriptions_merge(self):
        verdict, score = check.compare(rec("Acme", "Senior Dev"), rec("Acme Ltd", "Senior Developer"))
        self.assertEqual(verdict, "same")
        self.assertEqual(score, 1.0)

    def test_different_company_is_never_compared(self):
        self.assertEqual(check.compare(rec("Acme", "Dev"), rec("Apex", "Dev"))[0], None)

    def test_seniority_conflict_blocks_a_merge(self):
        self.assertEqual(check.compare(rec("Acme", "Junior Dev"), rec("Acme", "Senior Dev"))[0], None)

    def test_same_title_with_unrelated_text_is_only_a_suspect(self):
        other = "an entirely different body of text about warehouse logistics and forklift certification rules"
        self.assertEqual(check.compare(rec("Acme", "Dev"), rec("Acme", "Dev", other))[0], "suspect")

    def test_unreadable_copy_matches_on_strict_title(self):
        gone = {"company": "Acme", "title": "Senior Dev (React)", "description": None}
        self.assertEqual(check.compare(gone, rec("Acme", "Senior Dev (React)"))[0], "same")

    def test_unreadable_copy_with_different_parens_is_only_a_suspect(self):
        gone = {"company": "Acme", "title": "Senior Dev (React Native)", "description": None}
        self.assertEqual(check.compare(gone, rec("Acme", "Senior Dev (Typescript)"))[0], "suspect")


class InfoScoreTest(unittest.TestCase):
    def test_a_stated_salary_outweighs_a_longer_description(self):
        with_salary = rec("Acme", "Dev", "short text", salary={"max": 9000})
        longer = rec("Acme", "Dev", "word " * 600)
        self.assertGreater(check.info_score(with_salary), check.info_score(longer))

    def test_unreadable_loses(self):
        self.assertLess(check.info_score({"unreadable": "gone"}), check.info_score(rec("Acme", "Dev")))


class BuildClustersTest(unittest.TestCase):
    def test_a_copy_without_a_level_does_not_chain_junior_and_senior(self):
        items = [{"ref": f"onetap:{i}", **rec("Acme", t)}
                 for i, t in enumerate(["Junior Developer", "Developer", "Senior Developer"])]
        clusters, suspects, _ = check.build_clusters(items)
        for members in clusters.values():
            self.assertFalse({0, 2} <= set(members))
        self.assertTrue(suspects)

    def test_copies_merge_and_the_rest_stay_apart(self):
        items = [
            rec("Acme", "Senior Dev"),
            rec("Acme Ltd", "Senior Dev"),
            rec("Acme", "Junior Dev"),
            rec("Apex", "Senior Dev"),
        ]
        clusters, suspects, agencies = check.build_clusters(items)
        sizes = sorted(len(c) for c in clusters.values())
        self.assertEqual(sizes, [1, 1, 2])
        merged = next(c for c in clusters.values() if len(c) == 2)
        self.assertEqual(sorted(merged), [0, 1])
        self.assertEqual(suspects, [])
        flagged = {(i, j) for i, j, _ in agencies}
        self.assertIn((0, 3), flagged)
        self.assertNotIn((2, 3), flagged)

    def test_abbreviation_and_full_name_cluster_together(self):
        items = [rec("ACG", "Senior Dev"), rec("Acme Consulting Group", "Senior Dev")]
        clusters, _, agencies = check.build_clusters(items)
        self.assertEqual([len(c) for c in clusters.values()], [2])
        self.assertEqual(agencies, [])


class LinkedinCopyTest(unittest.TestCase):
    def copies(self):
        return [
            {**rec("Acme", "Dev", TEXT + " and a paid day off", salary_hints=["100 EUR/h"]),
             "ref": "linkedin:4100000001", "source": "linkedin",
             "source_id": "4100000001", "salary": {"min": 1, "max": 2},
             "link": "https://www.linkedin.com/jobs/view/4100000001"},
            {**rec("Acme Talent Partners", "Developer", "a short teaser"),
             "ref": "onetap:a", "source": "onetap", "source_id": "a",
             "link": "https://onetap.work/job/a/",
             "apply_url": "https://pl.linkedin.com/jobs/view/dev-at-acme-4100000001"},
        ]

    def test_one_linkedin_job_is_one_cluster_whatever_the_company_spelling(self):
        clusters, suspects, agencies = check.build_clusters(self.copies())
        self.assertEqual((len(clusters), suspects, agencies), (1, [], []))

    def test_a_shared_tracking_id_does_not_make_two_jobs_one(self):
        ad = "?utm_source=linkedin&utm_id=120210987654321"
        items = [{**rec(c, c + " dev", c), "ref": f"onetap:{c}", "source": "onetap",
                  "source_id": c, "apply_url": f"https://{c}.example/jobs/1{ad}"}
                 for c in ("acme", "apex")]
        self.assertEqual(len(check.build_clusters(items)[0]), 2)

    def test_the_onetap_copy_is_kept_with_the_full_description(self):
        with tempfile.TemporaryDirectory() as d:
            src, out = os.path.join(d, "b.json"), os.path.join(d, "c.json")
            with open(src, "w") as f:
                json.dump({"items": self.copies()}, f)
            with contextlib.redirect_stdout(io.StringIO()), \
                    contextlib.redirect_stderr(io.StringIO()):
                check.cmd_cluster(SimpleNamespace(batch=src, out=out))
            with open(out) as f:
                [kept] = json.load(f)["items"]
        self.assertEqual(kept["ref"], "onetap:a")
        self.assertIn("paid day off", kept["description"])
        self.assertIn("linkedin.com", kept["apply_url"])

    def test_an_onetap_keeper_matches_the_linkedin_save_it_applies_through(self):
        keeper = dict(self.copies()[1], verdict={"verdict": "SAVED"})
        app = {"vacancyId": "z", "notes": "Source: LinkedIn 4100000001. Fits.",
               "vacancy": {"id": "z", "companyName": "Acme", "title": "Dev"}}
        found = check.match(keeper, [(app, check.normalise_application(app))], check.company_key)
        self.assertEqual(found, (app, "linkedin job id"))


class MatchUndecidedTest(unittest.TestCase):
    def run_match(self, verdict, duplicates=(), tracked=True):
        import contextlib
        import io
        import json
        import os
        import tempfile
        from types import SimpleNamespace
        d = tempfile.mkdtemp()
        paths = {n: os.path.join(d, n + ".json") for n in ("verdicts", "batch", "cands", "desc", "out")}
        json.dump([verdict], open(paths["verdicts"], "w"))
        json.dump({"items": [{"ref": "onetap:new", "company": "Acme", "title": "Software Developer",
                              "link": "https://onetap.work/job/x-new/", "description": TEXT}],
                   "duplicates": list(duplicates)},
                  open(paths["batch"], "w"))
        json.dump({"Acme": {"total": 0, "applications": []}} if not tracked else
                  {"Acme": {"total": 1, "applications": [{
            "id": "app1", "status": "SAVED", "vacancyId": "old",
            "updatedAt": "2026-11-01T00:00:00.000Z",
            "vacancy": {"id": "old", "companyName": "Acme", "title": "Software Developer",
                        "link": "https://onetap.work/job/x-old/"}}]}}, open(paths["cands"], "w"))
        json.dump({"old": ""}, open(paths["desc"], "w"))
        args = SimpleNamespace(verdicts=paths["verdicts"], batch=paths["batch"],
                               candidates=paths["cands"], descriptions=paths["desc"],
                               cache=None, no_fetch=True, out=paths["out"])
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            check.cmd_match(args)
        self.out_path = paths["out"]
        return json.load(open(paths["out"]))[0]

    def test_an_open_question_about_a_tracked_job_becomes_a_duplicate(self):
        v = self.run_match({"ref": "onetap:new", "verdict": "UNDECIDED",
                            "question": "Python next to TS - take it?"})
        self.assertEqual(v["verdict"], "NOT_INTERESTED")
        self.assertEqual(v["was"], "UNDECIDED")
        self.assertIn("Python next to TS", v["reason"])

    def test_a_copy_of_an_undecided_turned_duplicate_is_written_too(self):
        import json
        out = self.run_match({"ref": "onetap:new", "verdict": "UNDECIDED", "question": "Q?"},
                             duplicates=[{"ref": "onetap:copy", "duplicate_of": "onetap:new"}])
        by_ref = {v["ref"]: v for v in json.load(open(self.out_path))}
        self.assertEqual(out["verdict"], "NOT_INTERESTED")
        self.assertEqual(by_ref["onetap:copy"]["verdict"], "NOT_INTERESTED")
        self.assertEqual(by_ref["onetap:copy"]["duplicate_of"], "onetap:new")

    def test_a_copy_of_a_still_undecided_is_left_unwritten(self):
        import json
        self.run_match({"ref": "onetap:new", "verdict": "UNDECIDED", "question": "Q?"},
                       duplicates=[{"ref": "onetap:copy", "duplicate_of": "onetap:new"}],
                       tracked=False)
        refs = {v["ref"] for v in json.load(open(self.out_path))}
        self.assertNotIn("onetap:copy", refs)

    def test_a_keeper_is_still_flipped(self):
        v = self.run_match({"ref": "onetap:new", "verdict": "SAVED", "reason": "Fits."})
        self.assertEqual(v["verdict"], "NOT_INTERESTED")
        self.assertEqual(v["was"], "SAVED")


class TruncatedTest(unittest.TestCase):
    def test_one_page_of_a_longer_answer_is_refused(self):
        _, truncated = check.flatten_candidates({"Acme": {"total": 150, "applications": []}})
        with self.assertRaises(SystemExit):
            check.refuse_truncated(truncated)

    def test_a_complete_answer_passes(self):
        _, truncated = check.flatten_candidates({"Acme": {"total": 0, "applications": []}})
        check.refuse_truncated(truncated)


class LoadDescriptionsTest(unittest.TestCase):
    def test_inline_json_is_read_as_is(self):
        self.assertEqual(check.load_descriptions(' {"v1": ""}'), {"v1": ""})

    def test_raw_get_vacancy_responses_are_unwrapped(self):
        got = check.load_descriptions(
            '{"v1": {"id": "v1", "descriptionText": "text"}, "v2": {"id": "v2", "title": "T"}, '
            '"v3": {"vacancy": {"descriptionText": "nested"}}}')
        self.assertEqual(got, {"v1": "text", "v2": "", "v3": "nested"})

    def test_a_path_is_read_from_the_file(self):
        import json
        import tempfile
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump({"v1": "text"}, f)
        self.assertEqual(check.load_descriptions(f.name), {"v1": "text"})


OTHER = ("an entirely different body of text about warehouse logistics and forklift "
         "certification rules for the night shift crew in the northern depot")


def app(vid, company, title, status, description=TEXT, link=None, notes=None):
    return {"id": "app-" + vid, "status": status, "vacancyId": vid, "notes": notes,
            "updatedAt": "2026-11-01T00:00:00.000Z",
            "vacancy": {"id": vid, "companyName": company, "title": title,
                        "link": link or f"https://onetap.work/job/{vid}/"},
            "_description": description}


class BeforeApplyCase(unittest.TestCase):
    def setUp(self):
        import tempfile
        self.dir = tempfile.mkdtemp()

    def path(self, name, payload):
        import json
        import os
        p = os.path.join(self.dir, name)
        with open(p, "w") as f:
            json.dump(payload, f)
        return p

    def quiet(self, fn, args):
        import contextlib
        import io
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            fn(args)

    def clustered(self, apps):
        import json
        from types import SimpleNamespace
        listing = self.path("live.json", {"total": len(apps), "applications": apps})
        desc = self.path("desc.json", {a["vacancyId"]: a["_description"] for a in apps})
        built = self.path("pipeline.json", {})
        self.quiet(check.cmd_pipeline, SimpleNamespace(
            applications=[listing], descriptions=desc, cache=None, no_fetch=True,
            workers=1, out=built))
        clustered = self.path("pipeline.clustered.json", {})
        self.quiet(check.cmd_cluster, SimpleNamespace(batch=built, out=clustered))
        return clustered, json.load(open(clustered))

    def decide(self, apps, queue_ids, config=None, targets=None, candidates=None):
        import json
        from types import SimpleNamespace
        clustered, _ = self.clustered(apps)
        queue = self.path("queue.json", {"total": len(queue_ids), "applications": [
            a for a in apps if a["vacancyId"] in queue_ids]})
        out = self.path("decisions.json", {})
        self.quiet(check.cmd_companies, SimpleNamespace(
            queue=queue, pipeline=clustered,
            candidates=self.path("cands.json", candidates) if candidates else None,
            apply_targets=json.dumps(targets) if targets else None,
            config=self.path("config.json", config) if config else None, out=out))
        return {d["vacancyId"]: d for d in json.load(open(out))["decisions"]}


class PipelinePrimaryTest(BeforeApplyCase):
    def test_the_most_advanced_status_is_the_primary(self):
        _, batch = self.clustered([
            app("saved", "Acme", "Software Developer", "SAVED", TEXT + " " + "word " * 400),
            app("talks", "Acme", "Developer", "INTERVIEW"),
        ])
        self.assertEqual([i["ref"] for i in batch["items"]], ["onetap:talks"])
        self.assertEqual(batch["duplicates"][0]["duplicate_of"], "onetap:talks")


class NormaliseApplicationTest(unittest.TestCase):
    def test_the_vacancy_id_falls_back_to_the_application(self):
        a = app("v1", "Acme", "Dev", "SAVED")
        del a["vacancy"]["id"]
        self.assertEqual(check.normalise_application(a)["ref"], "onetap:v1")


class CompaniesTest(BeforeApplyCase):
    def test_a_job_already_applied_to_is_skipped_and_offered_as_a_duplicate(self):
        d = self.decide([app("q", "Acme", "Developer", "SAVED"),
                         app("old", "Acme Ltd", "Software Developer", "APPLIED")], {"q"})["q"]
        self.assertEqual(d["action"], "skip")
        self.assertEqual(d["offer"][0]["status"], "NOT_INTERESTED")
        self.assertTrue(d["offer"][0]["notes"].startswith(
            "Duplicate - already in the pipeline as APPLIED since 2026-11-01: Acme Ltd /"))
        self.assertIn("Matched on the description", d["offer"][0]["notes"])

    def test_a_rejected_job_is_skipped_too(self):
        d = self.decide([app("q", "Acme", "Developer", "SAVED"),
                         app("old", "Acme", "Developer", "REJECTED")], {"q"})["q"]
        self.assertEqual(d["action"], "skip")

    def test_two_saved_copies_apply_to_one(self):
        got = self.decide([app("a", "Acme", "Developer", "SAVED", TEXT + " salary detail here"),
                           app("b", "Acme", "Developer", "SAVED")], {"a", "b"})
        self.assertEqual(sorted(d["action"] for d in got.values()), ["apply", "skip"])

    def test_one_role_from_two_agencies_is_asked(self):
        got = self.decide([app("a", "Agency One", "Developer", "SAVED"),
                           app("b", "Agency Two", "Developer", "SAVED")], {"a"})
        self.assertEqual(got["a"]["action"], "ask")
        self.assertIn("two agencies", got["a"]["because"][0])

    def test_another_role_during_a_process_is_asked_by_default(self):
        d = self.decide([app("q", "Acme", "Developer", "SAVED"),
                         app("o", "Acme", "Data Engineer", "INTERVIEW", OTHER)], {"q"})["q"]
        self.assertEqual(d["action"], "ask")
        self.assertEqual(d["records"][0]["relation"], "other_role")

    def test_another_role_after_a_rejection_is_applied_by_default(self):
        d = self.decide([app("q", "Acme", "Developer", "SAVED"),
                         app("o", "Acme", "Data Engineer", "REJECTED", OTHER)], {"q"})["q"]
        self.assertEqual(d["action"], "apply")
        self.assertTrue(d["notes"])

    def test_the_policy_comes_from_the_config(self):
        d = self.decide([app("q", "Acme", "Developer", "SAVED"),
                         app("o", "Acme", "Data Engineer", "REJECTED", OTHER)], {"q"},
                        config={"duplicateCheck": {"otherRoleAfterRejection": "skip"}})["q"]
        self.assertEqual(d["action"], "skip")

    def test_an_apply_link_leading_to_an_applied_posting_is_the_same_job(self):
        d = self.decide([app("q", "Board Copy", "Developer", "SAVED", OTHER),
                         app("old", "Acme", "Engineer", "APPLIED", TEXT,
                             notes="Applied 2026-10-01 via Lever (https://jobs.lever.co/acme/1).")],
                        {"q"}, targets={"q": "https://jobs.lever.co/acme/1?utm=x"})["q"]
        self.assertEqual(d["action"], "skip")

    def test_nothing_known_means_apply(self):
        d = self.decide([app("q", "Acme", "Developer", "SAVED")], {"q"})["q"]
        self.assertEqual((d["action"], d["records"]), ("apply", []))

    def test_a_queued_vacancy_missing_from_the_pipeline_is_refused(self):
        from types import SimpleNamespace
        clustered, _ = self.clustered([app("x", "Acme", "Developer", "SAVED")])
        queue = self.path("queue.json", {"total": 1, "applications": [
            app("q", "Acme", "Developer", "SAVED")]})
        with self.assertRaises(SystemExit):
            check.cmd_companies(SimpleNamespace(queue=queue, pipeline=clustered,
                                                candidates=None, apply_targets=None,
                                                config=None, out=None))

    def test_candidates_add_records_the_pipeline_lacks(self):
        d = self.decide([app("q", "Acme", "Developer", "SAVED")], {"q"},
                        candidates={"Acme": {"total": 1, "applications": [
                            app("o", "Acme Group", "Data Engineer", "TEST_TASK", OTHER)]}})["q"]
        self.assertEqual(d["action"], "ask")


if __name__ == "__main__":
    unittest.main()
