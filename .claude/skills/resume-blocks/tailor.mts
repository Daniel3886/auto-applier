#!/usr/bin/env node
/**
 * One call per step of tailoring, so a resume costs the agent as few turns as possible.
 *
 *   node tailor.mts brief [vacancy.md]   — the rated base, the CV's dated entries, the vacancy
 *   node tailor.mts build --terms="React,Kafka" [--company=Acme] <<'EOF' … EOF
 *                                        — gate the blocks, then write the HTML and the PDF
 *
 * Flags of build: --blocks-only (gate, write nothing), --allow="TS,JS" (skills items that are not
 * rows of the base but are fine), --force (overwrite), --csv=<path>, --base=<path>, --out=<path>
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const SKILLS = resolve(HERE, 'skills.mjs');
const RENDER = resolve(HERE, '../resume-render/render.mjs');
const TOPDF = resolve(HERE, '../resume-pdf/topdf.mjs');

interface Skill { name: string; rating: number | null }
interface Blocks { title: string; summary: string; skills: { category: string; items: string }[] }
interface Rated { name: string; rating: number | null }
interface CheckReport {
  missing: Rated[];
  optionalMissing: Rated[];
  forbidden: { term: string; rating: number | null }[];
  weakNotRequired: { term: string }[];
  misplaced: { term: string; category: string }[];
  unknown: string[];
  unresolvedVacancyTerms: string[];
}
interface Render {
  parseBlocks(text: string): Blocks;
  validate(blocks: Blocks): string[];
}

const run = (script: string, args: string[], input?: string) =>
  spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', input, cwd: process.cwd() });

function fail(message: string): never {
  console.error(message.trimEnd());
  process.exit(1);
}

function dataFile(flag: string | undefined, name: string): string {
  const path = flag ?? resolve(ROOT, 'data', name);
  if (!existsSync(path)) fail(`No data repo found or ${name} is missing (${path}) — run the setup skill.`);
  return path;
}

function readBase(csv: string | undefined): Skill[] {
  dataFile(csv, 'skills.csv');
  const r = run(SKILLS, ['list', '--json', ...(csv ? [`--csv=${csv}`] : [])]);
  if (r.status !== 0) fail(r.stderr);
  return JSON.parse(r.stdout) as Skill[];
}

/** `skills.mjs check` takes the draft as a file path, and a child's piped stdin has none. */
function checkSkills(draft: string, terms: string[], csv: string | undefined): CheckReport {
  const dir = mkdtempSync(join(tmpdir(), 'tailor-'));
  try {
    const file = join(dir, 'skills.txt');
    writeFileSync(file, draft);
    const r = run(SKILLS, ['check', file, ...terms, '--json', ...(csv ? [`--csv=${csv}`] : [])]);
    if (!r.stdout) fail(r.stderr);
    return JSON.parse(r.stdout) as CheckReport;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ─────────────────────────────────────────── brief

const DATED = /(19|20)\d\d\s*(?:[–—-]|to)\s*(?:(19|20)\d\d|present|now|current)/i;

export function datedEntries(html: string): string[] {
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<\/(p|li|h[1-6]|div|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ndash;|&mdash;/g, '–')
    .replace(/&amp;/g, '&');
  return text.split('\n').map((l) => l.trim()).filter((l) => DATED.test(l));
}

export function brief(skills: Skill[], baseHtml: string, year: number): string {
  const line = (rating: number) => skills.filter((s) => s.rating === rating).map((s) => s.name).join('; ');
  const dated = datedEntries(baseHtml);
  return [
    '## Rated base — anything not listed here is never claimed',
    `5: ${line(5)}`,
    `4: ${line(4)}`,
    `3: ${line(3)}`,
    `2: ${line(2)}`,
    '',
    `## Dated entries of the CV (current year ${year})`,
    ...(dated.length ? dated : ['none found — ask the user which year to count experience from']),
    '',
  ].join('\n');
}

// ─────────────────────────────────────────── gates on the prose

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Spellings of a row: "RAG / Retrieval-Augmented Generation" is mentioned by either half. */
const spellings = (name: string) => [name, ...name.split(' / ').filter((p) => p !== name && p !== 'Data')];

/** Short and all-caps names (Go, LESS, SRE) are ordinary words in lower case, so they match exactly. */
const mention = (name: string) => new RegExp(
  `(?<![A-Za-z0-9])${escapeRegex(name)}(?![A-Za-z0-9+#])`,
  name.length <= 3 || name === name.toUpperCase() ? 'g' : 'gi',
);

/** Role wording and area labels: not skills, so they need no row. */
const PLAIN_WORDS = /^(full[- ]?stack|front[- ]?end|back[- ]?end|software|web|cloud|security|ui|ux|ui\/ux)$/i;

/** A CV entry's years bound any "N+ years": which entry counts is the writer's call. */
export function inflatedYears(summary: string, dated: string[], year: number): number | null {
  const starts = dated.flatMap((l) => l.match(/(19|20)\d\d/g) ?? []).map(Number);
  const most = starts.length ? year - Math.min(...starts) : 0;
  const claimed = [...summary.matchAll(/(\d+)\s*\+?\s*years?/gi)].map((m) => Number(m[1]));
  return claimed.find((n) => n > most) ?? null;
}

/** What the lookup over the base cannot see: the posting's own terms that have no row. */
export function borrowedProblems(blocks: Blocks, unresolved: string[], skills: Skill[], allowed: string[]): string[] {
  // "migrations" is backed by the row "Database Migrations"
  const claimable = skills.filter((s) => (s.rating ?? 0) >= 3).map((s) => s.name);
  const backed = (term: string) => claimable.some((name) => mention(term).test(name));
  const prose = [blocks.title, blocks.summary, ...blocks.skills.map((s) => s.category)].join('\n');
  const borrowed = unresolved.filter(
    (t) => !PLAIN_WORDS.test(t) && !allowed.includes(t) && !backed(t) && mention(t).test(prose),
  );
  return borrowed.length
    ? [`Title, Summary or a category names vacancy terms with no row in the base: ${borrowed.join(', ')}`]
    : [];
}

export function skillsShapeProblems(blocks: Blocks, skills: Skill[]): string[] {
  const problems: string[] = [];
  for (const { category, items } of blocks.skills) {
    const bad = mentions(category, skills).filter((s) => s.rating === null || s.rating < 2);
    if (bad.length) problems.push(`Category "${category}" names skills rated 1 or lower: ${bad.map((s) => s.name).join(', ')}`);
    const long = items.split(/[,;|()]/).map((i) => i.trim()).filter((i) => i.split(/\s+/).length > 5);
    if (long.length) problems.push(`Skills items are names, not sentences: ${long.join(', ')}`);
  }
  return problems;
}

/** Which rows a text mentions, longest first, so "System Design" does not also count as "Design". */
export function mentions(text: string, skills: Skill[]): Skill[] {
  const names = skills
    .flatMap((skill) => spellings(skill.name).map((spelling) => ({ spelling, skill })))
    .sort((a, b) => b.spelling.length - a.spelling.length);
  let rest = text;
  const found = new Set<Skill>();
  for (const { spelling, skill } of names) {
    const pattern = mention(spelling);
    if (!pattern.test(rest)) continue;
    found.add(skill);
    rest = rest.replace(pattern, ' · ');
  }
  return [...found];
}

const MAX_KEYWORDS = 14;

export function proseProblems(blocks: Blocks, skills: Skill[]): string[] {
  const problems: string[] = [];
  const named = (list: Skill[]) => list.map((s) => `${s.name} (${s.rating ?? 'unrated'})`).join(', ');
  const banned = (text: string) => mentions(text, skills).filter((s) => s.rating === null || s.rating < 3);
  const hedged = (text: string) => mentions(text, skills).filter((s) => s.rating === 3);

  for (const [where, text] of [['Title', blocks.title], ['Summary', blocks.summary]] as const) {
    const bad = banned(text);
    if (bad.length) problems.push(`${where} names skills rated below 3: ${named(bad)}`);
  }
  if (hedged(blocks.title).length) problems.push(`Title names rating-3 skills: ${named(hedged(blocks.title))}`);
  const first = blocks.summary.split(/(?<=[.!?])\s+/)[0] ?? '';
  if (hedged(first).length) problems.push(`Summary sentence 1 names rating-3 skills: ${named(hedged(first))}`);
  if (hedged(blocks.summary).length > 2) problems.push(`Summary names more than 2 rating-3 skills: ${named(hedged(blocks.summary))}`);

  // the rule is 8–12 technology keywords; the slack is for rows such as Mentoring or SaaS
  const keywords = mentions(blocks.summary, skills).length;
  if (keywords > MAX_KEYWORDS) problems.push(`Summary names ${keywords} skills, at most ${MAX_KEYWORDS}: it reads as keyword stuffing`);

  const words = blocks.summary.split(/\s+/).filter(Boolean).length;
  if (words < 40 || words > 75) problems.push(`Summary is ${words} words, must be 40–75`);
  if (/\bI\b(?!\/O)|\b[Mm]y\b|\b[Mm]e\b/.test(blocks.summary)) problems.push('Summary is in the first person');
  return problems;
}

export function skillsProblems(report: CheckReport, allowed: string[]): string[] {
  const unknown = report.unknown.filter((term) => !allowed.includes(term));
  const list = (title: string, items: string[]) => (items.length ? [`${title}: ${items.join(', ')}`] : []);
  return [
    ...list('Skills misses vacancy requirements rated 3+', report.missing.map((s) => s.name)),
    ...list('Skills has items rated 1 or lower', report.forbidden.map((f) => f.term)),
    ...list('Skills has rating-2 items the vacancy did not ask for', report.weakNotRequired.map((f) => f.term)),
    ...list('Move these rating-2 items to the end of their line', report.misplaced.map((f) => `${f.term} (${f.category})`)),
    ...list('Skills items that are not in the base (remove, or pass --allow if it is only another spelling)', unknown),
  ];
}

// ─────────────────────────────────────────── build

async function build(flags: Map<string, string>): Promise<void> {
  const { parseBlocks, validate } = await import(RENDER as string) as Render;
  const text = readFileSync(0, 'utf8');
  const blocks = parseBlocks(text);
  const incomplete = validate(blocks);
  if (incomplete.length) fail(`Nothing written. ${incomplete.join('; ')}`);

  const terms = (flags.get('terms') ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  if (!terms.length) fail('Nothing written. Pass --terms="<every skill the vacancy names>"');

  const csv = flags.get('csv');
  const skillLines = blocks.skills.map((s) => `${s.category}: ${s.items}`).join('\n');
  const report = checkSkills(skillLines, terms, csv);

  const allowed = (flags.get('allow') ?? 'TS,JS').split(',').map((t) => t.trim());
  const base = readBase(csv);
  const year = new Date().getFullYear();
  const cv = readFileSync(dataFile(flags.get('base'), 'CV_Base.html'), 'utf8');
  const years = inflatedYears(blocks.summary, datedEntries(cv), year);
  const problems = [
    ...proseProblems(blocks, base),
    ...(years === null ? [] : [`Summary claims ${years} years, more than the CV's dates cover`]),
    ...borrowedProblems(blocks, report.unresolvedVacancyTerms, base, allowed),
    ...skillsShapeProblems(blocks, base),
    ...skillsProblems(report, allowed),
  ];
  if (problems.length) fail(`Nothing written. Fix these and run build again:\n${problems.map((p) => `- ${p}`).join('\n')}`);

  const notes = [
    ...(report.unresolvedVacancyTerms.length ? [`Vacancy terms with no clear row: ${report.unresolvedVacancyTerms.join(', ')}`] : []),
    ...(report.optionalMissing.length ? [`Rated 2, not in the block: ${report.optionalMissing.map((s) => s.name).join(', ')}`] : []),
  ];
  if (flags.has('blocks-only')) return console.log(['Blocks pass.', ...notes].join('\n'));

  const pass = (name: string) => (flags.has(name) ? [`--${name}=${flags.get(name)}`] : []);
  const force = flags.has('force') ? ['--force'] : [];
  const rendered = run(RENDER, ['-', ...pass('company'), ...pass('base'), ...pass('out'), ...force], text);
  if (rendered.status !== 0) fail(rendered.stderr);
  const html = resolve(ROOT, rendered.stdout.split('\n')[0] ?? '');

  // the PDF only mirrors the HTML, which render has just written or found identical
  const pdf = run(TOPDF, [html, '--force']);
  if (pdf.status !== 0) fail(`HTML written to ${html}, PDF failed:\n${pdf.stderr}`);
  console.log([`PDF: ${html.replace(/\.html$/i, '.pdf')}`, ...notes].join('\n'));
}

// ─────────────────────────────────────────── main

const USAGE = `Usage:
  node tailor.mts brief [vacancy.md]
  node tailor.mts build --terms="A,B" [--company=Acme] [--blocks-only] [--allow="TS,JS"] [--force]  < blocks`;

const VALUE_FLAGS = ['terms', 'company', 'allow', 'csv', 'base', 'out'];

async function main(argv: string[]): Promise<void> {
  const args = argv.slice(2);
  const flags = new Map(args.filter((a) => a.startsWith('--')).map((a) => {
    const at = a.indexOf('=');
    return at === -1 ? [a.slice(2), 'true'] : [a.slice(2, at), a.slice(at + 1)];
  }));
  const [command, file, ...extra] = args.filter((a) => !a.startsWith('--'));
  const bare = args.filter((a) => VALUE_FLAGS.includes(a.slice(2)));
  if (bare.length || extra.length || (command === 'build' && file)) {
    fail(`Nothing written. Write values as --flag="value": ${[...bare, ...(command === 'build' && file ? [file] : extra)].join(' ')}`);
  }

  if (command === 'brief') {
    const missing = [['csv', 'skills.csv'], ['base', 'CV_Base.html']]
      .map(([flag, name]) => flags.get(flag!) ?? resolve(ROOT, 'data', name!))
      .filter((path) => !existsSync(path));
    if (missing.length) {
      console.log(`No data repo found, missing: ${missing.join(', ')}. Write no resume; reply that the setup skill has to run.`);
      return;
    }
    const base = readFileSync(dataFile(flags.get('base'), 'CV_Base.html'), 'utf8');
    process.stdout.write(brief(readBase(flags.get('csv')), base, new Date().getFullYear()));
    if (file) process.stdout.write(`\n## Vacancy\n${readFileSync(file, 'utf8')}`);
    return;
  }
  if (command === 'build') return build(flags);
  console.error(USAGE);
  process.exit(2);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv);
}
