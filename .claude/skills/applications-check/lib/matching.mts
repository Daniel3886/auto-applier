import { fixed, strip } from "../../job-triage/lib/text.mts";
import { clean, linkKey } from "./keys.mts";
import { duplicateNote, normaliseApplication, type Application, type Batch, type Tracked, type Verdict } from "./records.mts";
import {
  ASK_DESC, ASK_TITLE, AUTO_MERGE, containment, seniorityConflict, shingles, titleSimilarity,
} from "./similarity.mts";

type Text = string | null | undefined;

/** A verdict that has to be new to stand, with what is known of its vacancy. */
export type Keeper = {
  ref: string;
  source: string;
  source_id: string;
  company: Text;
  title: Text;
  link: Text;
  description: Text;
  verdict: Verdict;
};

/**
 * The verdicts this check applies to: keepers and open questions.
 *
 * A rejection is already out. An UNDECIDED is checked too: a question about
 * a job the pipeline already holds is one the candidate has answered.
 */
export function keepers(verdicts: Verdict[], batch: Batch): Keeper[] {
  const items = new Map([...(batch.items ?? []), ...(batch.duplicates ?? [])].map((item) => [item.ref, item]));
  return verdicts.filter((v) => v.verdict === "SAVED" || v.verdict === "UNDECIDED").map((verdict) => {
    const { ref } = verdict;
    const item = items.get(ref);
    const colon = ref.indexOf(":");
    if (colon < 0) throw new Error(`a ref is <source>:<id>, not '${ref}'`);
    return {
      ref,
      source: ref.slice(0, colon),
      source_id: ref.slice(colon + 1),
      company: item?.company || (verdict.company as Text),
      title: item?.title || (verdict.title as Text),
      link: item?.link || (verdict.link as Text),
      description: item?.description,
      verdict,
    };
  });
}

export type Candidate = { app: Application; record: Tracked };
type Match =
  | { kind: "duplicate"; app: Application; matchedBy: string }
  | { kind: "ask"; candidates: { app: Application; why: string }[] }
  | null;

/**
 * Find the application this keeper duplicates, or the ones too close to wave
 * through and not close enough to flip.
 *
 * `candidates` carry a description where one could be read; `companyOf`
 * resolves a company name to its alias-aware key.
 *
 * The link and the LinkedIn id are facts about the record. Everything after
 * them is a resemblance, decided on the descriptions whenever both exist:
 * a shared title is not one job (Company C, 0.595), and a new title is not a
 * new job (an agency's re-post, 1.00).
 */
export function match(keeper: Keeper, candidates: Candidate[], companyOf: (name: Text) => string): Match {
  const link = linkKey(keeper.link);
  const company = companyOf(keeper.company);
  const title = clean(keeper.title);

  let same: Match = null;
  const ask: { app: Application; why: string }[] = [];
  for (const { app, record } of candidates) {
    const vacancy = app.vacancy ?? {};

    // The same onetap record, not a duplicate of it. Only reachable if the
    // feed handed back something already tracked; skip it either way.
    if (keeper.source === "onetap" && app.vacancyId === keeper.source_id) continue;

    if (link && linkKey(vacancy.link) === link) return { kind: "duplicate", app, matchedBy: "link" };

    if (keeper.source === "linkedin" && keeper.source_id
      && `${vacancy.link || ""} ${app.notes || ""}`.includes(keeper.source_id)) {
      return { kind: "duplicate", app, matchedBy: "linkedin job id" };
    }

    if (!company || companyOf(vacancy.companyName) !== company) continue;
    if (same || seniorityConflict(keeper.title, vacancy.title)) continue;

    const titles = titleSimilarity(keeper.title, vacancy.title);
    const isSameTitle = title !== "" && clean(vacancy.title) === title;
    if (keeper.description && record.description) {
      const score = containment(shingles(keeper.description), shingles(record.description));
      if (score >= AUTO_MERGE) {
        const matchedBy = `description (${fixed(score, 2)} containment, title similarity ${fixed(titles, 2)})`;
        same = { kind: "duplicate", app, matchedBy };
      } else if (isSameTitle || (titles >= ASK_TITLE && score >= ASK_DESC)) {
        ask.push({ app, why: `title similarity ${fixed(titles, 2)}, description containment ${fixed(score, 2)}` });
      }
    } else if (isSameTitle) {
      same = { kind: "duplicate", app, matchedBy: "company + title (no description to compare)" };
    } else if (titles >= ASK_TITLE) {
      ask.push({ app, why: `title similarity ${fixed(titles, 2)}, no description to compare` });
    }
  }
  return same ?? (ask.length ? { kind: "ask", candidates: ask } : null);
}

export function reasonFor({ verdict }: Keeper, app: Application, matchedBy: string): string {
  const inBrackets = (text: Text) => (text && strip(text) ? ` (${strip(text)})` : "");
  const why = verdict.verdict === "UNDECIDED"
    ? `Its open question${inBrackets(verdict.question)} is already settled by the tracked record`
    : `Passed the gates on its own merits${inBrackets(verdict.reason)}`;
  return duplicateNote(normaliseApplication(app), matchedBy, why);
}
