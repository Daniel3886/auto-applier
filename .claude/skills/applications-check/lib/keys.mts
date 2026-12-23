import { SPACE, WORD_END, WORD_START, collapseSpaces, strip } from "../../job-triage/lib/text.mts";

type Text = string | null | undefined;

// Noise that differs between boards for the same posting: gender markers,
// contract notes, work-model tags, the trailing "(TypeScript/React)" gloss.
//
// Seniority words are deliberately NOT stripped. They read like noise, but
// "Junior Frontend Developer" and "Senior Frontend Developer" at the same
// company are different postings, and treating them as one drops the keeper.
const SLASH = `[${SPACE}]*/[${SPACE}]*`;
const TITLE_NOISE = new RegExp(
  `${WORD_START}(m${SLASH}f|f${SLASH}m|f/m/x|m/f/d|w/m/d|remote|hybrid|onsite|`
  + `b2b|uop|full[- ]?time|part[- ]?time|contract)${WORD_END}`, "giu");

// Company suffixes vary by board: "Company E Ltd" vs "Company E".
const COMPANY_NOISE = new RegExp(
  `${WORD_START}(sp z o o|s a|poland|polska|group|inc|ltd|llc|gmbh)${WORD_END}`, "gu");

export function clean(text: Text): string {
  const bare = (text || "").toLowerCase()
    .replace(/\([^\n]*?\)/g, " ") // parenthetical stack glosses
    .replace(TITLE_NOISE, " ")
    .replace(/[^a-z0-9\u0400-\u04ff\u0100-\u017f ]+/g, " ");
  return strip(collapseSpaces(bare));
}

/**
 * Like clean(), but keeps parenthetical content.
 *
 * clean() strips "(...)" as a board-specific stack gloss, which is right
 * when a description is also being compared — the parenthetical is noise
 * next to the real signal. But when a posting has NO description (see the
 * "unreadable" branch of compare()), the title is the only signal left, and
 * a company's own postings routinely differ only in that parenthetical:
 * "Senior Software Engineer (React Native)" vs "(Typescript and AI)" at
 * Company G Technology, or "(Angular.js/React.js)" vs "(React.js+Next.js)" at
 * Company F are two different openings, not two copies of one. Stripping the
 * parens before comparing collapsed both pairs on 2026-09-13's pipeline
 * sweep. So the no-description fallback compares titles with parens intact.
 */
export function cleanKeepParens(text: Text): string {
  const bare = (text || "").toLowerCase()
    .replace(TITLE_NOISE, " ")
    .replace(/[^a-z0-9\u0400-\u04ff\u0100-\u017f() ]+/g, " ");
  return strip(collapseSpaces(bare));
}

export const cleanWords = (text: Text): string[] => clean(text).split(" ").filter(Boolean);

export const companyKey = (name: Text): string =>
  strip(collapseSpaces(clean(name).replace(COMPANY_NOISE, " ")));

/**
 * The initials of a multi-word company name, or "" for a single word.
 *
 * Taken from clean() rather than companyKey(), because companyKey strips
 * the very words the abbreviation keeps: "Acme Consulting Group" loses its
 * "group" to the suffix noise, and the acronym on the boards is ACG.
 */
export function acronym(name: Text): string {
  const parts = cleanWords(name);
  return parts.length > 1 ? parts.map((p) => p.charAt(0)).join("") : "";
}

/**
 * Resolve an agency's abbreviation onto its full name, within one batch.
 *
 * "ACG" and "Acme Consulting Group" are one agency, and the pipeline
 * carried the same posting under both spellings — 0.990 containment on an
 * identical title, applied to twice a day apart. Nothing in the key
 * normalisation catches that, so the pair read as two agencies advertising
 * one end client's role and was reported instead of merged.
 *
 * Only initials are resolved, only against a full name present in the same
 * batch, and only when exactly one full name claims them. An acronym that two
 * companies could answer to is left alone: a wrong merge costs a vacancy,
 * a missed one costs a line in the report.
 */
export function companyAliases(names: Iterable<Text>): Map<string, string> {
  const keys = new Set<string>();
  const fullNames = new Map<string, Set<string>>();
  for (const name of names) {
    if (!name) continue;
    keys.add(companyKey(name));
    const initials = acronym(name);
    if (!initials) continue;
    const claimants = fullNames.get(initials) ?? new Set();
    fullNames.set(initials, claimants.add(companyKey(name)));
  }
  const aliases = new Map<string, string>();
  for (const [initials, claimants] of fullNames) {
    const [only] = claimants;
    if (only !== undefined && claimants.size === 1 && keys.has(initials) && only !== initials) {
      aliases.set(initials, only);
    }
  }
  return aliases;
}

/** The alias-aware company key, for names that appear together. */
export function companyResolver(names: Iterable<Text>): (name: Text) => string {
  const aliases = companyAliases(names);
  return (name) => {
    const key = companyKey(name);
    return aliases.get(key) ?? key;
  };
}

/** Normalise a URL enough that two spellings of one page compare equal. */
export function linkKey(url: Text): string {
  return strip(url || "").toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[?#].*$/s, "")
    .replace(/\/+$/, "");
}
