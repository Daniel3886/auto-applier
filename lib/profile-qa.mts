#!/usr/bin/env node
// Deterministic fuzzy-match + atomic-write index over profile.json's qa[].
// Semantic judgment ("is this really the same question?") stays with Claude —
// this script only ranks candidates and owns writes so qa[] never gets
// hand-edited into a corrupted state mid-run.
//
// Usage:
//   profile-qa.mts find "<question text>" [--limit=5] [--json]
//   profile-qa.mts add --question="..." --answer="..." --canonical=topic
//                       --kind=fact|policy|narrative|employer-specific
//                       [--value="text a form receives" | --no-value] [--pick="option to look for"]
//                       [--tags=a,b] [--aliases="v1|v2"] [--force]
//   profile-qa.mts set-value <id> (--value="..." | --no-value | --clear) [--pick="..." | --clear-pick]
//   profile-qa.mts migrate-values [--apply]   (propose, then write, a `value` for entries without one)
//   profile-qa.mts alias <id> --add="new phrasing seen on this ATS"
//   profile-qa.mts touch <id>
//   profile-qa.mts remove <id>      (e.g. after moving a story into stories.json)
//   profile-qa.mts list [--tag=x] [--grep=text]

import { typeableAnswer } from "./resolve-fields.mts";
import {
  tokenize,
  bestMatchScore,
  verdictFor,
  loadProfile,
  saveProfile,
} from "./qa-match.mts";
import type { QaEntry } from "./profile.mts";

type Flags = Record<string, string | true>;

/** A flag that takes a value; `--name` alone counts as not given. */
const text = (flag: string | true | undefined) => (typeof flag === "string" ? flag : undefined);

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags: Flags = {};
  for (const arg of argv) {
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq === -1) flags[arg.slice(2)] = true;
      else flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function generateId(canonical: string) {
  const base = (canonical || "qa")
    .replace(/[^a-z0-9]+/gi, "-")
    .toLowerCase()
    .replace(/^-+|-+$/g, "");
  const suffix = Date.now().toString(36).slice(-6);
  return `${base || "qa"}-${suffix}`;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function cmdFind(positional: string[], flags: Flags) {
  const query = positional[0];
  if (!query) {
    console.error('Usage: profile-qa.mts find "<question text>" [--limit=5] [--json]');
    process.exit(1);
  }
  const limit = flags.limit ? parseInt(String(flags.limit), 10) : 5;
  const profile = loadProfile();
  const queryTokens = tokenize(query);
  const scored = profile.qa
    .map((entry) => {
      const score = bestMatchScore(queryTokens, entry);
      return {
        id: entry.id,
        question: entry.question,
        answer: entry.answer,
        tags: entry.tags || [],
        canonicalTopic: entry.canonicalTopic || null,
        score: Number(score.toFixed(3)),
        verdict: verdictFor(score),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  if (flags.json) {
    console.log(JSON.stringify(scored, null, 2));
    return;
  }
  if (scored.length === 0) {
    console.log("No candidates (qa[] is empty).");
    return;
  }
  for (const c of scored) {
    console.log(`[${c.verdict}] (${c.score}) ${c.id}: "${c.question}" -> "${c.answer}"`);
  }
}

function cmdAdd(flags: Flags) {
  const [question, answer, canonical, kind, tags, aliases] = ["question", "answer", "canonical", "kind", "tags", "aliases"].map((name) => text(flags[name]));
  const { force } = flags;
  const KINDS = ["fact", "policy", "narrative", "employer-specific"];
  if (!question || !answer || !canonical || !kind || !KINDS.includes(kind)) {
    console.error(
      `Usage: profile-qa.mts add --question="..." --answer="..." --canonical=topic --kind=${KINDS.join("|")} [--tags=a,b] [--aliases="v1|v2"] [--force]`,
    );
    console.error(
      "  fact: a true statement about the user. policy: a standing rule for how to answer (consents, self-assessments, opt-outs).",
    );
    console.error("  narrative: one or two plain sentences. employer-specific: only for one company.");
    console.error("  A story (an event: a project, a problem, a conflict) does NOT go here — it goes in stories.json (import-stories skill).");
    process.exit(1);
  }
  if (kind === "narrative" && String(answer).length > 450 && !force) {
    console.error(`Refusing to add: a ${String(answer).length}-char narrative is a story, and stories live in stories.json.`);
    console.error("Write it with the import-stories procedure (S/T/A/R + themes + a short version); keep only a one-line answer here. --force overrides.");
    process.exit(1);
  }
  const profile = loadProfile();
  const sameTopic = profile.qa.find((e) => e.canonicalTopic === canonical);
  if (sameTopic && !force) {
    console.error(`Refusing to add: canonical topic "${canonical}" already exists as ${sameTopic.id}.`);
    console.error(`Consider instead: node profile-qa.mts alias ${sameTopic.id} --add="${question}"`);
    process.exit(1);
  }
  const queryTokens = tokenize(question);
  const ranked = profile.qa
    .map((entry) => ({ entry, score: bestMatchScore(queryTokens, entry) }))
    .sort((a, b) => b.score - a.score);
  const nearDuplicate = ranked[0];

  if (!force && nearDuplicate && nearDuplicate.score > 0.85) {
    console.error(`Refusing to add: near-duplicate found (score ${nearDuplicate.score.toFixed(3)}):`);
    console.error(`  ${nearDuplicate.entry.id}: "${nearDuplicate.entry.question}" -> "${nearDuplicate.entry.answer}"`);
    console.error(`Consider instead: node profile-qa.mts alias ${nearDuplicate.entry.id} --add="${question}"`);
    console.error("Or pass --force to add as a separate entry anyway.");
    process.exit(1);
  }

  const entry: QaEntry = {
    id: generateId(canonical),
    canonicalTopic: canonical,
    kind,
    question,
    aliases: aliases ? aliases.split("|").map((s) => s.trim()).filter(Boolean) : [],
    answer,
    ...voice(flags),
    tags: tags ? tags.split(",").map((s) => s.trim()).filter(Boolean) : [],
    source: "user-provided",
    createdAt: today(),
    lastUsed: today(),
    timesUsed: 0,
  };
  profile.qa.push(entry);
  saveProfile(profile);
  console.log(`Added ${entry.id}: "${entry.question}" -> "${entry.answer}"`);
}

// An entry has two voices: `answer` is what the agent reads (the fact with its how-and-when), `value`
// is the exact text a form box receives (`null` = never typed, only the agent decides) and `pick` is
// what to look for in a list when that differs from `answer`. See SKILL.md § The qa[] answer format.
function voice(flags: Flags) {
  const out: Pick<QaEntry, "value" | "pick"> = {};
  if (flags["no-value"]) out.value = null;
  else if (typeof flags.value === "string") out.value = flags.value;
  if (typeof flags.pick === "string") out.pick = flags.pick;
  return out;
}

function cmdSetValue(positional: string[], flags: Flags) {
  const id = positional[0];
  const wants = flags["no-value"] || flags.clear || typeof flags.value === "string" || typeof flags.pick === "string" || flags["clear-pick"];
  if (!id || !wants) {
    console.error('Usage: profile-qa.mts set-value <id> (--value="..." | --no-value | --clear) [--pick="..." | --clear-pick]');
    process.exit(1);
  }
  const profile = loadProfile();
  const entry = profile.qa.find((e) => e.id === id);
  if (!entry) {
    console.error(`No qa entry with id "${id}"`);
    process.exit(1);
  }
  if (flags.clear) delete entry.value;
  Object.assign(entry, voice(flags));
  if (flags["clear-pick"]) delete entry.pick;
  saveProfile(profile);
  console.log(`${id}: value=${JSON.stringify(entry.value)} pick=${JSON.stringify(entry.pick)}`);
}

// Proposes a `value` for every entry that has none, from the same heuristic the resolver used on
// legacy entries: a clean answer needs nothing; a note-bearing one gets its short lead; an answer
// that is itself an instruction gets `null` (the agent decides). Nothing is written without --apply.
function cmdMigrateValues(flags: Flags) {
  const profile = loadProfile();
  const changes: { entry: QaEntry; proposal: string | null }[] = [];
  for (const entry of profile.qa) {
    if ("value" in entry) continue;
    const typed = typeableAnswer(entry.answer, "text");
    const proposal = !typed.ok ? null : typed.value !== entry.answer ? typed.value : undefined;
    if (proposal !== undefined) changes.push({ entry, proposal });
  }
  for (const { entry, proposal } of changes) {
    const shown = proposal === null ? "null (rule for the agent)" : JSON.stringify(proposal);
    console.log(`${entry.id}  [${entry.kind}]  value -> ${shown}`);
    console.log(`    answer: ${entry.answer.replace(/\n/g, " ").slice(0, 110)}`);
  }
  console.log(`\n${changes.length} of ${profile.qa.length} entries get a value; the rest are clean as they are.`);
  if (!flags.apply) {
    console.log("Dry run. Re-run with --apply to write.");
    return;
  }
  for (const { entry, proposal } of changes) entry.value = proposal;
  saveProfile(profile);
  console.log("Written.");
}

function cmdRemove(positional: string[]) {
  const id = positional[0];
  if (!id) {
    console.error("Usage: profile-qa.mts remove <id>");
    process.exit(1);
  }
  const profile = loadProfile();
  const at = profile.qa.findIndex((e) => e.id === id);
  if (at === -1) {
    console.error(`No qa entry with id "${id}"`);
    process.exit(1);
  }
  const [gone] = profile.qa.splice(at, 1);
  saveProfile(profile);
  console.log(`Removed ${id} (${gone!.canonicalTopic}).`);
}

function cmdAlias(positional: string[], flags: Flags) {
  const id = positional[0];
  const added = text(flags.add);
  if (!id || !added) {
    console.error('Usage: profile-qa.mts alias <id> --add="new phrasing"');
    process.exit(1);
  }
  const profile = loadProfile();
  const entry = profile.qa.find((e) => e.id === id);
  if (!entry) {
    console.error(`No qa entry with id "${id}"`);
    process.exit(1);
  }
  entry.aliases = entry.aliases || [];
  if (!entry.aliases.includes(added)) entry.aliases.push(added);
  saveProfile(profile);
  console.log(`Added alias to ${id}: "${added}"`);
}

function cmdTouch(positional: string[]) {
  const id = positional[0];
  if (!id) {
    console.error("Usage: profile-qa.mts touch <id>");
    process.exit(1);
  }
  const profile = loadProfile();
  const entry = profile.qa.find((e) => e.id === id);
  if (!entry) {
    console.error(`No qa entry with id "${id}"`);
    process.exit(1);
  }
  entry.timesUsed = (entry.timesUsed || 0) + 1;
  entry.lastUsed = today();
  saveProfile(profile);
  console.log(`Touched ${id}: timesUsed=${entry.timesUsed}, lastUsed=${entry.lastUsed}`);
}

function cmdList(flags: Flags) {
  const profile = loadProfile();
  let entries = profile.qa;
  if (flags.tag) {
    entries = entries.filter((e) => (e.tags || []).includes(String(flags.tag)));
  }
  if (flags.grep) {
    const needle = String(flags.grep).toLowerCase();
    entries = entries.filter(
      (e) =>
        e.question.toLowerCase().includes(needle) ||
        (e.aliases || []).some((a) => a.toLowerCase().includes(needle)) ||
        e.answer.toLowerCase().includes(needle),
    );
  }
  if (entries.length === 0) {
    console.log("No matching qa entries.");
    return;
  }
  for (const e of entries) {
    console.log(`${e.id} [${(e.tags || []).join(",")}] used:${e.timesUsed || 0}`);
    console.log(`  Q: ${e.question}`);
    if ((e.aliases || []).length) console.log(`  aliases: ${e.aliases!.join(" | ")}`);
    console.log(`  A: ${e.answer}`);
    if ("value" in e) console.log(`  value: ${e.value === null ? "null (agent only)" : JSON.stringify(e.value)}`);
    if (e.pick) console.log(`  pick: ${JSON.stringify(e.pick)}`);
  }
}

const [, , cmd, ...rest] = process.argv;
const { positional, flags } = parseArgs(rest);

switch (cmd) {
  case "find":
    cmdFind(positional, flags);
    break;
  case "add":
    cmdAdd(flags);
    break;
  case "alias":
    cmdAlias(positional, flags);
    break;
  case "touch":
    cmdTouch(positional);
    break;
  case "set-value":
    cmdSetValue(positional, flags);
    break;
  case "migrate-values":
    cmdMigrateValues(flags);
    break;
  case "remove":
    cmdRemove(positional);
    break;
  case "list":
    cmdList(flags);
    break;
  default:
    console.error("Usage: profile-qa.mts <find|add|alias|touch|set-value|migrate-values|remove|list> ...");
    process.exit(1);
}
