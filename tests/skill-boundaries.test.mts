// A skill is a module: what it needs is in its own folder, in lib/ or in data/, and it
// names another skill instead of reaching into its folder. See CONTRIBUTING.md.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, test } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const SKILLS = join(ROOT, ".claude", "skills");
const names = readdirSync(SKILLS).filter((name) => statSync(join(SKILLS, name)).isDirectory());

/** These two set up and check the other skills, so they run their scripts by path. */
const ORCHESTRATORS = new Set(["setup", "migrate-data"]);

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]);

/** The LinkedIn collector prints job-triage's next commands. It lives in lib/ because
 * applications-check reads postings through it; splitting the two ends this exception. */
const KNOWN = ['lib/linkedin.mts: const TRIAGE_CMD = "node .claude/skills/job-triage/triage.mts";'];

/** `b/…` as a path: after `skills/`, after `../`, or on its own at the start of a path. */
const pathInto = (skill: string) => new RegExp(`(?:skills/|\\.\\./|(?<![\\w./-]))${skill}/`);

function offences(dir: string, forbidden: string[]): string[] {
  return files(dir).flatMap((file) =>
    readFileSync(file, "utf8").split("\n").flatMap((line, index) =>
      forbidden.filter((skill) => pathInto(skill).test(line))
        .filter(() => !KNOWN.includes(`${relative(ROOT, file)}: ${line.trim()}`))
        .map((skill) => `${relative(ROOT, file)}:${index + 1} reaches into ${skill}`)));
}

test.each(names.filter((name) => !ORCHESTRATORS.has(name)))("%s reaches into no other skill", (name) => {
  expect(offences(join(SKILLS, name), names.filter((other) => other !== name))).toEqual([]);
});

test("lib/ depends on no skill", () => {
  expect(offences(join(ROOT, "lib"), names)).toEqual([]);
});
