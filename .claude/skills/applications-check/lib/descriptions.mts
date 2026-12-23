import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { unescapeHtml } from "../../job-triage/lib/html.mts";
import { send } from "../../job-triage/lib/http.mts";
import { readText } from "../../job-triage/lib/json.mts";
import { SPACE, shown, sortedText, strip } from "../../job-triage/lib/text.mts";
import * as linkedin from "../../job-triage/sources/linkedin.mts";
import { loadDescriptions, type Tracked } from "./records.mts";

// get_my_applications returns a vacancy *summary* — no description — and
// clustering is decided on descriptions. Re-reading 85 of them through
// get_vacancy would spend the context the free-text query was designed to save,
// so they are read off the public onetap page instead, where every indexed
// posting carries a schema.org JobPosting block.
const LD_JSON = /<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
  + "(KHTML, like Gecko) Chrome/122.0 Safari/537.36";
/** A cached page smaller than this is an error page, and is fetched again. */
const MIN_PAGE_BYTES = 2000;

/** The one request this module makes itself, in one place so the tests can replace it. */
export const io = {
  async fetchPage(url: string): Promise<Buffer> {
    const headers = { "Accept-Encoding": "identity", "User-Agent": UA };
    return (await send(url, { headers, timeoutSeconds: 40 })).body;
  },
};

export type DescribeArgs = {
  descriptions: string | null;
  cache: string | null;
  workers: number;
  no_fetch: boolean;
  out: string | null;
};
/** A record left without a description, and why. */
export type Missing = { id: string; company: string | null | undefined; title: string | null | undefined; why: string };

export const missingLine = ({ id, company, title, why }: Missing): string =>
  `  ${id}  ${shown(company)} / ${shown(title)}  (${why})`;

const untag = (html: string): string => strip(
  unescapeHtml(html.replace(/<(br|\/p|\/li|\/h[1-6]|\/div)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " "));

type JobPosting = {
  "@type"?: string;
  description?: string | null;
  datePosted?: string | null;
  employmentType?: string | string[] | null;
  jobLocation?: Place | Place[] | null;
};
type Place = { address?: { addressLocality?: string | null; addressRegion?: string | null } | null };

/** The page's JobPosting block, or null: a block that is not JSON is passed over. */
function jobPostingIn(page: string): JobPosting | null {
  for (const [, raw = ""] of page.matchAll(LD_JSON)) {
    try {
      const block = JSON.parse(raw) as JobPosting;
      if (block["@type"] === "JobPosting") return block;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return null;
}

/** Fill in a record's description from its onetap page, cached on disk. Returns why it could not. */
export async function pageDescription(record: Tracked, cache: string): Promise<string | null> {
  const path = join(cache, `${record.source_id}.html`);
  if (!existsSync(path) || statSync(path).size <= MIN_PAGE_BYTES) {
    if (!record.link) return "no link";
    let body: Buffer;
    try {
      body = await io.fetchPage(record.link);
    } catch (error) {
      return `fetch failed: ${error instanceof Error ? error.message : String(error)}`;
    }
    writeFileSync(path, body);
  }
  const posting = jobPostingIn(readText(path));
  // A vacancy the candidate created themselves (create_custom_vacancy) has no
  // public page to index, so it has no JobPosting block. Its description has
  // to come from get_vacancy, through --descriptions.
  if (!posting) return "no JobPosting block (custom vacancy?)";

  record.description = untag(posting.description || "") || null;
  record.published_at ||= posting.datePosted;
  const { employmentType, jobLocation } = posting;
  record.employment ||= typeof employmentType === "string" ? [employmentType] : employmentType;
  const address = (Array.isArray(jobLocation) ? jobLocation[0] : jobLocation)?.address;
  record.location ||= address?.addressLocality || address?.addressRegion;
  return record.description ? null : "empty description";
}

const LINKEDIN_ID = new RegExp(
  `(?:LinkedIn\\P{Nd}{0,12}|linkedin\\.com/jobs/view/(?:[^/${SPACE}]*-)?)(\\p{Nd}{9,11})`, "iu");

export const linkedinIdOf = (record: Tracked, ledgerIds: Map<string, string>): string | undefined =>
  LINKEDIN_ID.exec(`${record.link || ""} ${record.notes || ""}`)?.[1] ?? ledgerIds.get(record.source_id);

/** LinkedIn job ids by the onetap vacancy each was written as. */
function ledgerIds(): Map<string, string> {
  const { jobs } = linkedin.loadLedger();
  const ids = new Map<string, string>();
  for (const jobId of sortedText(Object.keys(jobs))) {
    const vacancyId = jobs[jobId]?.onetap_vacancy_id;
    if (vacancyId) ids.set(vacancyId, jobId);
  }
  return ids;
}

/** Runs `task` on every item, at most `workers` at a time. */
async function inParallel<T>(items: T[], workers: number, task: (item: T) => Promise<void>): Promise<void> {
  if (workers <= 0) throw new Error("max_workers must be greater than 0");
  const queue = items.values();
  const work = async () => {
    for (const item of queue) await task(item);
  };
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, work));
}

/**
 * Give every record a description, or name the ones that could not get one.
 *
 * A custom vacancy (every LinkedIn keeper is written as one) has no public
 * page, so it is read back from LinkedIn's guest endpoint by the job id in its
 * notes or in the ledger — no login, one polite call at a time. Whatever is
 * still blank must come through --descriptions from get_vacancy.
 */
export async function describeCandidates(records: Tracked[], args: DescribeArgs): Promise<Missing[]> {
  const supplied = loadDescriptions(args.descriptions);
  const todo: Tracked[] = [];
  for (const record of records) {
    const text = supplied.get(record.source_id);
    if (text === undefined) {
      todo.push(record);
    } else {
      record.description = text || null;
      record.description_supplied = true;
    }
  }
  const missing = (record: Tracked, why: string): Missing =>
    ({ id: record.source_id, company: record.company, title: record.title, why });
  if (args.no_fetch) return todo.map((record) => missing(record, "not fetched"));

  const cache = args.cache || join(dirname(resolve(args.out || ".")), "pages");
  mkdirSync(cache, { recursive: true });
  const reasons = new Map<string, string>();
  await inParallel(todo, args.workers, async (record) => {
    const why = await pageDescription(record, cache);
    if (why) reasons.set(record.source_id, why);
  });

  const blank = todo.filter((record) => !record.description);
  if (blank.length) {
    const ids = ledgerIds();
    for (const record of blank) {
      const jobId = linkedinIdOf(record, ids);
      if (!jobId) continue;
      const path = join(cache, `linkedin-${jobId}.txt`);
      if (existsSync(path)) {
        record.description = readText(path) || null;
        continue;
      }
      const job = await linkedin.fetchPosting(jobId);
      await linkedin.io.polite();
      if (job.ok) {
        record.description = job.description ?? "";
        writeFileSync(path, record.description);
      } else {
        reasons.set(record.source_id, `LinkedIn ${jobId}: ${job.error}`);
      }
    }
  }

  return todo.filter((record) => !record.description)
    .map((record) => missing(record, reasons.get(record.source_id) ?? "no description"));
}
