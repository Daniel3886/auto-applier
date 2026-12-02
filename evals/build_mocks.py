import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
INPUTS = os.path.join(ROOT, "fixtures", "persona", "inputs")
EVALS = os.path.join(ROOT, "evals")

MOCKS = {
    os.path.join("job-triage-onetap-borderline", "mocks", "onetap", "get_my_applications.md"): "onetap-applications.json",
    os.path.join("job-triage-onetap-duplicates", "mocks", "onetap", "get_my_applications.md"): "onetap-applications.json",
    os.path.join("job-triage-onetap-rules-a", "mocks", "onetap", "get_my_applications.md"): "onetap-applications.json",
    os.path.join("job-triage-onetap-rules-b", "mocks", "onetap", "get_my_applications.md"): "onetap-applications.json",
    os.path.join("job-triage-onetap-borderline", "mocks", "onetap", "search_vacancies.md"): "onetap-feed-borderline.json",
    os.path.join("job-triage-onetap-duplicates", "mocks", "onetap", "search_vacancies.md"): "onetap-feed-duplicates.json",
    os.path.join("job-triage-onetap-rules-a", "mocks", "onetap", "search_vacancies.md"): "onetap-feed-rules-a.json",
    os.path.join("job-triage-onetap-rules-b", "mocks", "onetap", "search_vacancies.md"): "onetap-feed-rules-b.json",
}

GET_VACANCY = {
    os.path.join(case, "mocks", "onetap", "get_vacancy.md"): "onetap-applications.json"
    for case in ("job-triage-onetap-borderline", "job-triage-onetap-duplicates",
                 "job-triage-onetap-rules-a", "job-triage-onetap-rules-b")
}

GET_VACANCY_PROMPT = (
    "You are the onetap.work `get_vacancy` tool. Reply with exactly one JSON object and "
    "nothing else: the vacancy below whose `id` equals the requested `vacancyId` (or whose "
    "`link` equals `vacancyUrl`), copied verbatim. If none matches, reply "
    "{\"error\": \"Vacancy not found\"}."
)


def load(fixture_name):
    with open(os.path.join(INPUTS, fixture_name), encoding="utf-8") as f:
        return json.load(f)


def render(fixture_name):
    return "---\n---\n" + json.dumps(load(fixture_name), ensure_ascii=False) + "\n"


def feed_descriptions():
    out = {}
    for name in sorted(os.listdir(INPUTS)):
        if name.startswith("onetap-feed-"):
            data = load(name)
            for v in data["vacancies"] if isinstance(data, dict) else data:
                out[v["id"]] = v.get("descriptionText")
    return out


def render_get_vacancy(fixture_name):
    texts = feed_descriptions()
    relistings = load("pipeline-relistings.json")["relistings"]
    vacancies = []
    for a in load(fixture_name)["applications"]:
        v = dict(a["vacancy"])
        if v["id"] in relistings:
            v["descriptionText"] = texts[relistings[v["id"]]]
        vacancies.append(v)
    return ("---\ntype: agent\n---\n" + GET_VACANCY_PROMPT + "\n\n"
            + json.dumps(vacancies, ensure_ascii=False, indent=1) + "\n")


def expected():
    out = {mock: render(fixture) for mock, fixture in MOCKS.items()}
    out.update({mock: render_get_vacancy(fixture) for mock, fixture in GET_VACANCY.items()})
    return out


def stale():
    out = []
    for mock, content in expected().items():
        path = os.path.join(EVALS, mock)
        try:
            with open(path, encoding="utf-8") as f:
                current = f.read()
        except FileNotFoundError:
            current = None
        if current != content:
            out.append(mock)
    return out


def build():
    for mock, content in expected().items():
        path = os.path.join(EVALS, mock)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)


def main(argv):
    if argv[1:] == ["--check"]:
        bad = stale()
        for mock in bad:
            print(f"stale: evals/{mock}", file=sys.stderr)
        return 1 if bad else 0
    if argv[1:]:
        print("usage: build_mocks.py [--check]", file=sys.stderr)
        return 2
    build()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
