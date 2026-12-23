import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Vacancy = { id: string; descriptionText?: string | null; [key: string]: Json | undefined };
type Feed = { vacancies: Vacancy[] } | Vacancy[];
type Applications = { applications: { vacancy: Vacancy }[] };
type Relistings = { relistings: Record<string, string> };

const SCRIPT = fileURLToPath(import.meta.url);
const EVALS = dirname(SCRIPT);
export const INPUTS = join(EVALS, "..", "fixtures", "persona", "inputs");

const CASES = [
  "job-triage-onetap-borderline",
  "job-triage-onetap-duplicates",
  "job-triage-onetap-rules-a",
  "job-triage-onetap-rules-b",
];

const mockPath = (evalCase: string, tool: string) => join(evalCase, "mocks", "onetap", `${tool}.md`);

export const MOCKS = new Map<string, string>([
  ...CASES.map((c): [string, string] => [mockPath(c, "get_my_applications"), "onetap-applications.json"]),
  [mockPath("job-triage-onetap-borderline", "search_vacancies"), "onetap-feed-borderline.json"],
  [mockPath("job-triage-onetap-duplicates", "search_vacancies"), "onetap-feed-duplicates.json"],
  [mockPath("job-triage-onetap-rules-a", "search_vacancies"), "onetap-feed-rules-a.json"],
  [mockPath("job-triage-onetap-rules-b", "search_vacancies"), "onetap-feed-rules-b.json"],
]);

const GET_VACANCY = new Map(CASES.map((c) => [mockPath(c, "get_vacancy"), "onetap-applications.json"]));

const GET_VACANCY_PROMPT =
  "You are the onetap.work `get_vacancy` tool. Reply with exactly one JSON object and "
  + "nothing else: the vacancy below whose `id` equals the requested `vacancyId` (or whose "
  + "`link` equals `vacancyUrl`), copied verbatim. If none matches, reply "
  + '{"error": "Vacancy not found"}.';

function load<T>(fixtureName: string): T {
  return JSON.parse(readFileSync(join(INPUTS, fixtureName), "utf8")) as T;
}

/** One line with a space after `,` and `:`, the format the committed mocks are in. */
export function spacedJson(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(spacedJson).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${spacedJson(v)}`).join(", ")}}`;
  }
  return JSON.stringify(value);
}

function render(fixtureName: string): string {
  return `---\n---\n${spacedJson(load<Json>(fixtureName))}\n`;
}

function feedDescriptions(): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const name of readdirSync(INPUTS).sort()) {
    if (!name.startsWith("onetap-feed-")) continue;
    const data = load<Feed>(name);
    for (const v of Array.isArray(data) ? data : data.vacancies) out.set(v.id, v.descriptionText ?? null);
  }
  return out;
}

function renderGetVacancy(fixtureName: string): string {
  const texts = feedDescriptions();
  const { relistings } = load<Relistings>("pipeline-relistings.json");
  const vacancies = load<Applications>(fixtureName).applications.map(({ vacancy }) => {
    const source = relistings[vacancy.id];
    if (source === undefined) return vacancy;
    const descriptionText = texts.get(source);
    if (descriptionText === undefined) throw new Error(`relisting ${vacancy.id}: no feed vacancy ${source}`);
    return { ...vacancy, descriptionText };
  });
  return `---\ntype: agent\n---\n${GET_VACANCY_PROMPT}\n\n${JSON.stringify(vacancies, null, 1)}\n`;
}

function expected(): Map<string, string> {
  const out = new Map<string, string>();
  for (const [mock, fixture] of MOCKS) out.set(mock, render(fixture));
  for (const [mock, fixture] of GET_VACANCY) out.set(mock, renderGetVacancy(fixture));
  return out;
}

function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function stale(): string[] {
  return [...expected()]
    .filter(([mock, content]) => readIfExists(join(EVALS, mock)) !== content)
    .map(([mock]) => mock);
}

function build(): void {
  for (const [mock, content] of expected()) {
    const path = join(EVALS, mock);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

function main(args: string[]): number {
  if (args.length === 1 && args[0] === "--check") {
    const bad = stale();
    for (const mock of bad) console.error(`stale: evals/${mock}`);
    return bad.length ? 1 : 0;
  }
  if (args.length) {
    console.error("usage: build-mocks.mts [--check]");
    return 2;
  }
  build();
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === SCRIPT) process.exitCode = main(process.argv.slice(2));
