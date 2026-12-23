import { dumps, required } from "../../job-triage/lib/json.mts";
import { charLength, compareText, roundTo } from "../../job-triage/lib/text.mts";
import { companyResolver } from "./keys.mts";
import type { Posting, Vacancy } from "./records.mts";
import { AGENCY, compare, overlaps, seniorityConflict, shingles } from "./similarity.mts";

// What each field is worth when choosing which copy of a job to keep. Salary
// dominates because Gate 4 is decided on it and most postings omit it: a copy
// that states the band is worth more than a longer copy that does not.
const WEIGHTS = { salary: 40, location: 8, workplace: 8, experience: 8, employment: 5, published_at: 4 };
// Filled in on the primary when it is missing them.
const ENRICH = ["salary", "location", "workplace", "experience", "employment", "employment_tag", "published_at",
  "seniority_tag", "board"];
// Pooled across the whole cluster instead: more tags are strictly more to go on.
const UNION = ["keywords", "salary_hints"];
// Where two copies of one job disagree, the judge is told rather than handed
// one version silently. Gate 3 turns on the location and Gate 4 on the money.
const WATCH = ["salary", "location", "workplace", "experience"];

function states(record: Posting & { [field: string]: unknown }, field: string): boolean {
  if (field === "salary") return Boolean(record.salary && (record.salary.max || record.salary.min));
  const value = record[field];
  return Array.isArray(value) ? value.length > 0 : Boolean(value);
}

/** How much this copy of a job actually tells the judge. */
export function infoScore(record: Posting & { [field: string]: unknown }): number {
  let score = 0;
  for (const [field, weight] of Object.entries(WEIGHTS)) if (states(record, field)) score += weight;
  score += Math.min(Math.floor(charLength(record.description || "") / 100), 30);
  score += Math.min(record.keywords?.length ?? 0, 8);
  // Tiebreak only: an onetap record carries the application status and the
  // onetap link, which is the only URL the candidate may be given.
  if (record.source === "onetap") score += 3;
  if (record.unreadable) score -= 50;
  return score;
}

/** Two records by their place in the batch, and how much of their text they share. */
export type Pair = { i: number; j: number; score: number };

/**
 * Group the batch into clusters of one job. Union-find over compare().
 *
 * Returns the clusters, the same-company pairs too close to ignore but not
 * close enough to merge, and the cross-company pairs that look like one role
 * advertised by two agencies. All of them name records by their index.
 */
export function buildClusters(items: Posting[]): { clusters: number[][]; suspects: Pair[]; agencies: Pair[] } {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    const up = parent[i] ?? i;
    return up === i ? i : (parent[i] = find(up));
  };

  const resolve = companyResolver(items.map((r) => r.company));
  const company = items.map((r) => resolve(r.company));

  // Only same-company pairs can be related, so compare inside those buckets
  // instead of across the whole batch.
  const buckets = Map.groupBy(items.keys(), (i) => company[i]);
  const suspects: Pair[] = [];
  for (const [key, members] of buckets) {
    if (!key) continue;
    for (const [at, i] of members.entries()) {
      for (const j of members.slice(at + 1)) {
        const { verdict, score } = compare(items[i] ?? {}, items[j] ?? {}, resolve);
        if (verdict === "same") parent[find(j)] = find(i);
        else if (verdict === "suspect") suspects.push({ i, j, score: roundTo(score, 3) });
      }
    }
  }

  // Different companies, near-identical text: an agency reposting another
  // company's role. Detected across the whole batch, since there is no
  // company bucket to compare inside.
  const agencies: Pair[] = [];
  for (const [i, j, score] of overlaps(items.map((r) => shingles(r.description)))) {
    if (score < AGENCY || company[i] === company[j]) continue;
    // Same guard as a merge: one agency's senior role and another's
    // junior one are two jobs, however alike the text reads.
    if (seniorityConflict(items[i]?.title, items[j]?.title)) continue;
    agencies.push({ i, j, score: roundTo(score, 3) });
  }

  return { clusters: [...Map.groupBy(items.keys(), find).values()], suspects, agencies };
}

/** One group per set of lookalikes: pairs that share a record are one group. */
export function groupPairs(pairs: Pair[]): { members: number[]; scores: number[] }[] {
  type Group = { members: Set<number>; scores: number[] };
  const groups = new Set<Group>();
  const groupOf = new Map<number, Group>();
  const join = (group: Group, members: Iterable<number>, scores: number[]) => {
    for (const member of members) {
      group.members.add(member);
      groupOf.set(member, group);
    }
    group.scores.push(...scores);
  };
  for (const { i, j, score } of pairs) {
    const group = groupOf.get(i) ?? groupOf.get(j) ?? { members: new Set(), scores: [] };
    const absorbed = groupOf.get(j);
    groups.add(group);
    if (absorbed && absorbed !== group) {
      join(group, absorbed.members, absorbed.scores);
      groups.delete(absorbed);
    }
    join(group, [i, j], [score]);
  }
  return [...groups].map(({ members, scores }) => ({ members: [...members].sort((a, b) => a - b), scores }));
}

type Disputed = Record<string, { value: unknown; ref: string }[]>;

/**
 * Give the primary everything its duplicates knew, and flag what they dispute.
 *
 * The point of keeping the richest copy is the information, not the record.
 * Blank fields are filled from the other copies, tag lists are pooled, and a
 * field two copies fill differently is reported rather than resolved — one
 * board saying Remote and another city is exactly what Gate 3 needs to see.
 *
 * Descriptions are never merged: the judge reads one posting, not a collage.
 */
export function enrich(primary: Vacancy, others: Vacancy[]): { borrowed: Record<string, string>; disputed: Disputed } {
  const borrowed: Record<string, string> = {};
  const disputed: Disputed = {};

  for (const field of ENRICH) {
    if (states(primary, field)) continue;
    const donor = others.find((other) => states(other, field));
    if (!donor) continue;
    (primary as Record<string, unknown>)[field] = donor[field];
    borrowed[field] = donor.ref;
  }

  for (const field of UNION) {
    const pool = [...((primary[field] as unknown[] | null | undefined) ?? [])];
    for (const other of others) {
      for (const value of (other[field] as unknown[] | null | undefined) ?? []) {
        if (pool.includes(value)) continue;
        pool.push(value);
        borrowed[field] ??= other.ref;
      }
    }
    if (pool.length) (primary as Record<string, unknown>)[field] = pool;
  }

  for (const field of WATCH) {
    const values = new Map<string, string>();
    for (const record of [primary, ...others]) {
      if (states(record, field)) values.set(dumps(record[field], { sortKeys: true }), record.ref);
    }
    if (values.size > 1) disputed[field] = [...values].map(([value, ref]) => ({ value: JSON.parse(value), ref }));
  }

  if (Object.keys(disputed).length) primary.duplicates_disagree_on = disputed;
  return { borrowed, disputed };
}

/** The copies of one job, the one to keep first. In a pipeline batch the most advanced status wins. */
export function byWorth(records: Vacancy[], rank: (record: Vacancy) => number): Vacancy[] {
  return records
    .map((record) => ({
      record, rank: rank(record), info: infoScore(record), length: charLength(record.description || ""),
    }))
    .sort((a, b) => b.rank - a.rank || b.info - a.info || b.length - a.length
      || compareText(required(a.record, "ref"), required(b.record, "ref")))
    .map(({ record }) => record);
}
