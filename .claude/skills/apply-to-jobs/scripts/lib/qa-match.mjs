// Shared deterministic matcher + profile I/O for the apply-to-jobs scripts.
//
// This is the single source of truth for "how close are two question
// phrasings". profile-qa.mjs (interactive lookup/write) and
// resolve-fields.mjs (batch resolution of a whole form) both import it, so a
// question that scores `likely` in one never scores `weak` in the other.

import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { dataPath } from "./data-dir.mjs";

// APPLIER_PROFILE_PATH points the scripts at a different profile — used only by the
// autofill tests, which must never type the real person into a real form. Otherwise
// profile.json lives in the user's data repo (see lib/data-dir.mjs).
export function profilePath() {
  return process.env.APPLIER_PROFILE_PATH
    ? resolve(process.env.APPLIER_PROFILE_PATH)
    : dataPath("profile.json");
}

const STOPWORDS = new Set([
  "a", "an", "the", "is", "are", "do", "does", "did", "you", "your", "i",
  "my", "me", "to", "for", "of", "in", "on", "at", "with", "and", "or",
  "this", "that", "have", "has", "be", "been", "will", "would", "can",
  "could", "please", "it", "if", "yes", "no",
]);

// Fold diacritics so "widełek" and "widelek" are one token: qa[] phrasings are stored
// ASCII-only while real forms arrive with the accents. ł/đ have no decomposition.
function fold(text) {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/ł/g, "l")
    .replace(/đ/g, "d");
}

export function tokenize(text) {
  // "C++", "C#" and "C" are three languages; without this all of them become the token "c".
  return fold((text || "").toLowerCase())
    .replace(/\bc\+\+/g, " cplusplus ")
    .replace(/\b([cf])#/g, " $1sharp ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((t) => !STOPWORDS.has(t));
}

export function jaccard(aTokens, bTokens) {
  const a = new Set(aTokens);
  const b = new Set(bTokens);
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const t of a) if (b.has(t)) intersection++;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : intersection / union;
}

// Words that can differ between two phrasings without changing what is asked. Any other
// differing word can: "years of React" / "years of React Native", "work in Poland" / "in Germany".
// FORM_WORDS never change it; the rest only pass in a long, nearly identical question: "Do you
// currently work in Poland?" is not "Can you work in Poland?".
const FORM_WORDS = new Set(["what", "enter", "provide", "specify", "indicate", "select", "choose", "optional"]);
const NEUTRAL = new Set([...FORM_WORDS, "current", "currently", "exactly", "approximately", "legally", "required"]);
const singular = (t) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t);

function sameQuestion(aTokens, bTokens, neutral) {
  const a = new Set(aTokens.map(singular));
  const b = new Set(bTokens.map(singular));
  const differs = (x, y) => [...x].some((t) => !y.has(t) && !neutral.has(t));
  const asks = [...a].some((t) => !neutral.has(t));
  return asks && !differs(a, b) && !differs(b, a);
}

// Score against each stored phrasing (question, then each alias) individually
// and take the best match — NOT a merged bag of question+aliases+tags. A
// merged bag dilutes the score for every entry that has aliases/tags (which
// is every real entry), since union size grows with unrelated alias/tag
// words the query naturally won't contain. Tags are metadata for --tag
// filtering, not phrasing to match against.
//
// `exact` needs one phrasing with no differing content word (sameQuestion). A form word may
// then cost score: "Notice period" is "What is your notice period?" at 0.67.
export function matchEntry(queryTokens, entry) {
  let score = 0;
  let same = false;
  for (const phrasing of [entry.question, ...(entry.aliases || [])]) {
    const tokens = tokenize(phrasing);
    const s = jaccard(queryTokens, tokens);
    if (s > score) score = s;
    if (s >= 0.5 && sameQuestion(queryTokens, tokens, s > 0.8 ? NEUTRAL : FORM_WORDS)) same = true;
  }
  return { score, verdict: same ? "exact" : verdictFor(score, false) };
}

export function verdictFor(score, same = true) {
  if (score > 0.8 && same) return "exact";
  if (score >= 0.5) return "likely";
  if (score >= 0.2) return "weak";
  return "none";
}

// Rank every qa[] entry against one question. Returns [{entry, score,
// verdict}] sorted best-first. Callers decide what to do with a verdict —
// the script never decides "same question" on its own.
export function rankAgainstQa(question, qa) {
  const queryTokens = tokenize(question);
  return qa
    .map((entry) => ({ entry, ...matchEntry(queryTokens, entry) }))
    .sort((a, b) => (b.verdict === "exact") - (a.verdict === "exact") || b.score - a.score);
}

export function loadProfile() {
  let path;
  try {
    path = profilePath();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  if (!existsSync(path)) {
    console.error(`profile.json not found at ${path} — run the profile-interview skill.`);
    process.exit(1);
  }
  const profile = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(profile.qa)) profile.qa = [];
  return profile;
}

export function saveProfile(profile) {
  const path = profilePath();
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(profile, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}
