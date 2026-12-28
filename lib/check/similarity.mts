import { clean, cleanKeepParens, cleanWords, companyKey, linkKey } from "./keys.mts";
import type { Posting } from "./records.mts";

// Thresholds measured on 50 live onetap records, 2026-09-10. Word 3-shingles,
// containment (the intersection over the SMALLER description, so a board that
// publishes a truncated teaser of the same posting still scores high).
//
//   TRUE duplicates, one job on several boards
//     Company A / Company A Ltd, Senior Frontend Engineer      1.000
//     Company B, Software Engineering Manager GCE (Indeed|feed)  0.990
//     Company Q, Angular Developer (Indeed|Just Join IT)     0.929
//
//   DIFFERENT jobs at one company — the boilerplate floor
//     Company C, Senior Full-stack (PostgreSQL) vs (Python)        0.578
//     Company C, Lead Java vs Senior Full Stack Angular            0.376
//     Company B, Senior SWE App Hub vs SWE Manager GCE           0.516
//     Company P, Full Stack vs Senior Fullstack               0.003
//
// Two things follow, and both are the opposite of the obvious rule:
//
//   A shared title does not make one job. Company C posted "Senior Full Stack
//   Developer (Angular & Node.js)" twice on one day with the descriptions
//   rewritten — 0.595. Same title, and it may well be two openings.
//
//   A high score does not make one job either, below a point. Company C's
//   boilerplate alone carries two genuinely different roles to 0.578.
//
// So AUTO_MERGE sits at 0.85, clear of every observed different-job pair by a
// wide margin, and the 0.50-0.85 band is reported as suspected rather than
// merged. Re-measure before moving either number.
export const AUTO_MERGE = 0.85;
export const SUSPECT = 0.5;
const SHINGLE = 3;

// Across DIFFERENT companies the same 50 records give 1196 pairs whose
// containment tops out at 0.060, median 0.000 — companies do not share
// boilerplate the way one company's own postings do. So a cross-company pair
// scoring above AGENCY is extraordinary, and it has one usual explanation:
// two agencies advertising one end client's role under their own names.
//
// That is never merged automatically. Which agency to go through is the
// candidate's call — and applying to one end client through two of them can
// sink both applications — so the pair is raised as a question instead.
export const AGENCY = 0.35;

// Against the pipeline a keeper is compared with every tracked record of its
// company, and a re-listed job is often rewritten, not copied. Company J's
// "Frontend/Games Developer", applied to in August, came back from LinkedIn as
// "Frontend Game Developer" with the text paraphrased — 0.49 — and an agency
// re-posted an applied role word for word under a new title (1.00). Both were
// saved again on 2026-09-15/16 because `match` compared exact titles only.
//
// SUSPECT (0.50) cannot catch the paraphrase and is useless here anyway: on the
// 2026-09-13 LinkedIn batch, 26% of 1679 different-job pairs inside one company
// score above it on boilerplate alone (p90 0.57, p99 0.71). The title is what
// separates them. Requiring title similarity >= ASK_TITLE AND description
// >= ASK_DESC left 16 of those 1679 pairs (1%), most of them near-copies worth
// the question, and holds both real misses. Such a keeper is not flipped: it
// becomes UNDECIDED with a question, so it is written nowhere until answered.
export const ASK_TITLE = 0.7;
export const ASK_DESC = 0.3;

// A seniority difference is never cosmetic: "Junior" and "Senior" at one
// company are two jobs whatever the descriptions share.
const SENIORITY = new Map(Object.entries({
  intern: 0, junior: 1, mid: 2, middle: 2, regular: 2, senior: 3, lead: 4, principal: 5, staff: 5, head: 6, director: 6,
}));

type Text = string | null | undefined;

/** Every run of three words a description holds, each run as a number: equal runs are equal numbers. */
export type Shingles = ReadonlySet<number>;

const shingleIds = new Map<string, number>();
const known = new Map<string, Shingles>();

export function shingles(text: Text): Shingles {
  if (!text) return new Set();
  const cached = known.get(text);
  if (cached) return cached;
  const words = text.toLowerCase().split(/[^a-z0-9ąćęłńóśźż]+/).filter((w) => w.length > 2);
  const found = new Set<number>();
  for (let i = 0; i + SHINGLE <= words.length; i++) {
    const run = words.slice(i, i + SHINGLE).join(" ");
    let id = shingleIds.get(run);
    if (id === undefined) shingleIds.set(run, id = shingleIds.size);
    found.add(id);
  }
  known.set(text, found);
  return found;
}

function countShared<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const item of small) if (large.has(item)) shared++;
  return shared;
}

/** Intersection over the smaller set — a truncated copy still scores high. */
export const containment = (a: Shingles, b: Shingles): number =>
  a.size && b.size ? countShared(a, b) / Math.min(a.size, b.size) : 0;

/**
 * The containment of every pair that shares any text, as (i, j, score) with i < j,
 * in that order. Counts through an index from shingle to documents: a batch of
 * 4000 is 8 million pairs, and all but a few share next to nothing.
 */
export function* overlaps(documents: Shingles[]): Generator<[i: number, j: number, score: number]> {
  const holders: number[][] = [];
  documents.forEach((doc, i) => {
    for (const id of doc) (holders[id] ??= []).push(i);
  });
  const shared = new Uint32Array(documents.length);
  for (const [i, doc] of documents.entries()) {
    shared.fill(0);
    for (const id of doc) {
      const list = holders[id] ?? [];
      for (let at = list.length - 1; at >= 0; at--) {
        const j = list[at] ?? 0;
        if (j <= i) break;
        shared[j] = (shared[j] ?? 0) + 1;
      }
    }
    for (let j = i + 1; j < documents.length; j++) {
      const count = shared[j];
      if (count) yield [i, j, count / Math.min(doc.size, documents[j]?.size ?? 0)];
    }
  }
}

function seniorityOf(title: Text): Set<number> {
  const levels = cleanWords(title).map((w) => SENIORITY.get(w));
  return new Set(levels.filter((level) => level !== undefined));
}

export function seniorityConflict(a: Text, b: Text): boolean {
  const [ofA, ofB] = [seniorityOf(a), seniorityOf(b)];
  return ofA.size > 0 && ofB.size > 0 && countShared(ofA, ofB) === 0;
}

/** Plural folded, so "Games Developer" and "Game Developer" are one title. */
const titleWords = (title: Text): Set<string> =>
  new Set(cleanWords(title).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)));

export function titleSimilarity(a: Text, b: Text): number {
  const [ofA, ofB] = [titleWords(a), titleWords(b)];
  const shared = countShared(ofA, ofB);
  const all = ofA.size + ofB.size - shared;
  return all ? shared / all : 0;
}

export type Relation = { verdict: "same" | "suspect" | null; score: number };

/**
 * How two records in one batch relate.
 *
 * `companyOf` resolves a name to its key; it defaults to the plain key, so a
 * caller with a single pair need not build the alias map.
 */
export function compare(x: Posting, y: Posting, companyOf: (name: Text) => string = companyKey): Relation {
  if (companyOf(x.company) !== companyOf(y.company)) return { verdict: null, score: 0 };
  if (seniorityConflict(x.title, y.title)) return { verdict: null, score: 0 };

  const link = linkKey(x.link);
  if (link && link === linkKey(y.link)) return { verdict: "same", score: 1 };

  const score = containment(shingles(x.description), shingles(y.description));
  const isSame = (key: (title: Text) => string) => key(x.title) !== "" && key(x.title) === key(y.title);

  // An unreadable posting has no description to compare. Its title and
  // company are all there is, and it carries nothing the other copy lacks.
  // Compared with parens kept (see cleanKeepParens): with no description
  // to corroborate, a title match is the only evidence, and the noise
  // clean() strips for the scored path is often the one thing that tells
  // two same-company postings apart here.
  if (!(x.description && y.description)) {
    if (isSame(cleanKeepParens)) return { verdict: "same", score };
    // Titles match once parentheticals are stripped but not with them kept:
    // the very case that produced the Company F/Company G false merges. There
    // is no description to settle it either way, so it is reported rather
    // than silently dropped — "never drop anything in silence" applies to
    // the unreadable path too.
    return { verdict: isSame(clean) ? "suspect" : null, score };
  }

  if (score >= AUTO_MERGE) return { verdict: "same", score };
  return { verdict: score >= SUSPECT || isSame(clean) ? "suspect" : null, score };
}
