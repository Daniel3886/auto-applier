import { existsSync } from "node:fs";
import { has, readJson } from "../../job-triage/lib/json.mts";
import { SPACE, compareText, fixed, shown } from "../../job-triage/lib/text.mts";
import { infoScore } from "./clusters.mts";
import { linkKey } from "./keys.mts";
import { duplicateNote, everyRecord, type Batch, type Tracked, type Vacancy } from "./records.mts";

type Text = string | null | undefined;

const STATUS_RANK = new Map(Object.entries({
  HIRED: 7, OFFER_MADE: 6, INTERVIEW: 5, TEST_TASK: 4, APPLIED: 3, REJECTED: 2, SAVED: 1,
}));
const LIVE_PROCESS = ["TEST_TASK", "INTERVIEW", "OFFER_MADE", "HIRED"];
const GONE = ["ARCHIVED", "NOT_INTERESTED"];
const isPastSaved = (record: Vacancy): boolean => statusRank(record) > 1;

export const statusRank = (record: Vacancy): number => STATUS_RANK.get(record.status ?? "") ?? 0;
export const isGone = (record: Vacancy): boolean => GONE.includes(record.status ?? "");

export const STRICTNESS = { apply: 0, ask: 1, skip: 2 };
type Action = keyof typeof STRICTNESS;
const isAction = (value: unknown): value is Action => typeof value === "string" && has(STRICTNESS, value);

const POLICY_DEFAULTS: { otherRoleDuringProcess: Action; otherRoleAfterApplied: Action; otherRoleAfterRejection: Action } = {
  otherRoleDuringProcess: "ask",
  otherRoleAfterApplied: "apply",
  otherRoleAfterRejection: "apply",
};
type Policy = typeof POLICY_DEFAULTS;

export function loadPolicy(path: string | null): Policy {
  const policy = { ...POLICY_DEFAULTS };
  if (!path || !existsSync(path)) return policy;
  const section = readJson<{ duplicateCheck?: Record<string, unknown> | null }>(path).duplicateCheck ?? {};
  for (const key of Object.keys(policy) as (keyof Policy)[]) {
    const value = section[key];
    if (isAction(value)) policy[key] = value;
  }
  return policy;
}

type Relation = "same_job" | "suspect" | "agency" | "other_role";
type Link = { kind: Relation; why: string };
type Question = Link & { refs: string[] };

/** What clustering the pipeline found: every record, its cluster, and the questions raised about it. */
export type Pipeline = {
  records: Map<string, Vacancy>;
  same: Map<string, { primary: string; refs: string[] }>;
  questions: Map<string, Question[]>;
};

export function pipelineGroups(batch: Batch): Pipeline {
  const same: Pipeline["same"] = new Map();
  for (const item of batch.items ?? []) {
    const refs = [item.ref, ...(item.also_seen_as ?? []).map((o) => o.ref)];
    for (const ref of refs) same.set(ref, { primary: item.ref, refs });
  }
  const questions: Pipeline["questions"] = new Map();
  const raise = (question: Question) => {
    for (const ref of question.refs) questions.set(ref, [...(questions.get(ref) ?? []), question]);
  };
  for (const { refs, containment } of batch.suspected_duplicates ?? []) {
    const [low = 0, high = 0] = containment ?? [];
    raise({ kind: "suspect", refs, why: `same company, ${fixed(low, 2)}-${fixed(high, 2)} description containment` });
  }
  for (const { pair, containment } of batch.same_job_different_company ?? []) {
    raise({ kind: "agency", refs: pair, why: `another company, ${fixed(containment, 2)} description containment` });
  }
  return { records: new Map(everyRecord(batch).map((r) => [r.ref, r])), same, questions };
}

const URL_IN_TEXT = new RegExp(`https?://[^${SPACE}"'<>)]+`, "gu");

/** Whether a record's link, or a URL in its notes, is this page. */
const leadsTo = (record: Vacancy, target: string): boolean =>
  [record.link, ...((record.notes || "").match(URL_IN_TEXT) ?? [])].some((url) => linkKey(url) === target);

function describe(record: Vacancy): string {
  const since = record.applied_at ? ` since ${record.applied_at}` : "";
  const link = record.link ? ` - ${record.link}` : "";
  return `${shown(record.company)} / ${shown(record.title)} (${shown(record.status)}${since})${link}`;
}

/** The greatest item; the first of equals. */
const maxBy = <T,>(items: T[], compare: (a: T, b: T) => number): T | undefined =>
  items.length ? items.reduce((best, item) => (compare(item, best) > 0 ? item : best)) : undefined;

export type Market = Pipeline & {
  queueRefs: Set<string>;
  /** Every record that still counts, the ones the pipeline batch lacks included. */
  pool: Map<string, Vacancy>;
  /** The page each vacancy's Apply link leads to, by ref. */
  targets: Map<string, string>;
  policy: Policy;
  companyOf: (name: Text) => string;
};

/** Every other record this vacancy has something to do with, by the strongest tie found. */
function relatedTo(queued: Tracked, market: Market): Map<string, Link> {
  const { pool, same, questions, targets, companyOf } = market;
  const related = new Map<string, Link>();
  const addWeaker = (ref: string, link: Link) => {
    if (!related.has(ref)) related.set(ref, link);
  };

  for (const ref of same.get(queued.ref)?.refs ?? []) {
    related.set(ref, { kind: "same_job", why: "the description (clustered as one job)" });
  }
  const target = targets.get(queued.ref);
  if (target) {
    for (const [ref, record] of pool) {
      if (ref !== queued.ref && (leadsTo(record, target) || targets.get(ref) === target)) {
        related.set(ref, { kind: "same_job", why: "the Apply link (it leads to the same posting)" });
      }
    }
  }
  for (const { kind, refs, why } of questions.get(queued.ref) ?? []) {
    for (const ref of refs) addWeaker(ref, { kind, why });
  }
  const company = companyOf(queued.company);
  if (company) {
    for (const [ref, record] of pool) {
      if (companyOf(record.company) === company) addWeaker(ref, { kind: "other_role", why: "same company" });
    }
  }
  return new Map([...related].filter(([ref]) => ref !== queued.ref && pool.has(ref)));
}

type Offer = { vacancyId: unknown; status: "NOT_INTERESTED"; notes: string };
const NOT_APPLIED = "Saved again and not applied to";
const offerDuplicate = (vacancyId: unknown, of: Vacancy, matchedOn: string): Offer =>
  ({ vacancyId, status: "NOT_INTERESTED", notes: duplicateNote(of, matchedOn, NOT_APPLIED) });

/** What to do with one queued vacancy: the strictest outcome of everything known about it. */
export function decide(queued: Tracked, market: Market) {
  const { pool, same, queueRefs, policy } = market;
  const related = [...relatedTo(queued, market)].map(([ref, link]) => ({ ...link, ref, record: pool.get(ref) as Vacancy }));
  const recordsOf = (kind: Relation) => related.filter((r) => r.kind === kind).map((r) => r.record);
  const whyRelated = (ref: string) => related.find((r) => r.ref === ref)?.why ?? "";

  const outcomes: { action: Action; why: string }[] = [];
  const offers: Offer[] = [];
  const notes: string[] = [];

  const sameJob = recordsOf("same_job");
  const past = maxBy(sameJob.filter(isPastSaved), (a, b) => statusRank(a) - statusRank(b));
  const saved = sameJob.filter((r) => r.status === "SAVED");
  if (past) {
    outcomes.push({ action: "skip", why: `the same job is already ${past.status}: ${describe(past)}` });
    offers.push(offerDuplicate(queued.source_id, past, whyRelated(past.ref)));
  } else if (saved.length) {
    const copies: Vacancy[] = [queued, ...saved];
    const inQueue = copies.filter((c) => queueRefs.has(c.ref));
    const primary = same.get(queued.ref)?.primary;
    const chosen = inQueue.find((c) => c.ref === primary)
      ?? maxBy(inQueue, (a, b) => infoScore(a) - infoScore(b) || compareText(a.ref, b.ref))
      ?? queued;
    if (chosen.ref !== queued.ref) {
      outcomes.push({ action: "skip", why: `the same job is queued twice; applying to ${chosen.ref} instead` });
      offers.push(offerDuplicate(queued.source_id, chosen, whyRelated(chosen.ref)));
    } else {
      for (const copy of copies.filter((c) => !queueRefs.has(c.ref))) {
        offers.push(offerDuplicate(copy.source_id, { ...queued, status: "SAVED" }, whyRelated(copy.ref)));
      }
      notes.push("the same job is saved more than once; this is the copy applied to");
    }
  }

  for (const { kind, why, record } of related) {
    if (kind === "suspect") {
      outcomes.push({ action: "ask", why: `is this the same job as ${describe(record)}? (${why})` });
    } else if (kind === "agency") {
      outcomes.push({
        action: "ask",
        why: `one role through two agencies? the other is ${describe(record)} (${why}); apply through which?`,
      });
    }
  }

  const others = recordsOf("other_role");
  const history: [keyof Policy, string, Vacancy[]][] = [
    ["otherRoleDuringProcess", "a process in progress", others.filter((r) => LIVE_PROCESS.includes(r.status ?? ""))],
    ["otherRoleAfterRejection", "an earlier rejection", others.filter((r) => r.status === "REJECTED")],
    ["otherRoleAfterApplied", "an earlier application", others.filter((r) => r.status === "APPLIED")],
  ];
  for (const [key, what, records] of history) {
    if (!records.length) continue;
    const listed = records.map(describe).join("; ");
    outcomes.push({
      action: policy[key], why: `another role at this company, ${what} (${key}: ${policy[key]}): ${listed}`,
    });
    notes.push(`previously at this company: ${listed}`);
  }

  const action = maxBy(outcomes, (a, b) => STRICTNESS[a.action] - STRICTNESS[b.action])?.action ?? "apply";
  return {
    ref: queued.ref,
    vacancyId: queued.source_id,
    company: queued.company,
    title: queued.title,
    link: queued.link,
    action,
    because: outcomes.filter((o) => o.action === action).map((o) => o.why),
    also: outcomes.filter((o) => o.action !== action).map((o) => o.why),
    notes,
    offer: offers,
    records: related.sort((a, b) => compareText(a.ref, b.ref)).map(({ ref, kind, why, record }) => ({
      ref, relation: kind, why, status: record.status, company: record.company, title: record.title,
      link: record.link, since: record.applied_at,
    })),
  };
}
