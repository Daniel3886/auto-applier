# Set up triage

Two files: the candidate's criteria and the LinkedIn search. Run this from `setup`.

## `criteria.md`

A blank file makes every verdict a guess. Walk the user through it section by
section, asking for real decisions rather than abstractions: ask which of the
last postings they rejected and why, which they would have taken, and what the
floor is.

1. The candidate in one line.
2. Stack: disqualifying, explicitly fine, where "X or Y" stops.
3. Role type: what they want, what they never want. Ask which neighboring kinds
   of work they accept (for example, full stack or general software engineering),
   which they reject (for example, testing or support), and whether the business
   domain matters.
4. Location: remote, hybrid and on-site, with the places each one allows. Ask
   how many office days a week they accept for hybrid work and whether they would
   relocate, and where.
5. Salary: the floor, the target, how rates are compared.
6. Companies: permanent bans and temporary holds.
7. Seniority: the target and what lower levels are acceptable. Ask whether they
   would save a role one level above their target and how many required years
   above their experience they accept.
8. Language.
9. Requirements asked of the person rather than the stack, such as education,
   a driving licence, security clearance, criminal record, or right to work.
   Record what they meet so those requirements pass without an unnecessary
   `UNDECIDED` result.

Write only what they said, one rule at a time, and read it back before saving.
Do not infer criteria from onetap's green/red words, its candidate profile, or
the CV. An unknown stays a `<…>` placeholder and the first run will surface it
as `UNDECIDED` with a question.

## The LinkedIn search

Ask first whether they will use LinkedIn for triage. Reading LinkedIn needs no account.
Saving and dismissing jobs there needs their cookies in `data/linkedin/session.json`, and
automating a logged-in session can get an account restricted. Default is no.

LinkedIn has no saved search, so `linkedin/filters.json` is it. Generate it from
the onetap saved search instead of typing it:

1. Call `get_my_filters` and save the response to `/tmp/onetap-filters.json`.
2. Set `default_country` in `data/linkedin/filters.json` to the country their cities
   are in, because `sync-filters` appends it to a city that has no verified geoId.
3. Preview, then write:

```sh
node lib/linkedin.mts sync-filters /tmp/onetap-filters.json --dry-run
node lib/linkedin.mts sync-filters /tmp/onetap-filters.json
```

4. Show what a sweep would cost before anyone runs one:
   `node lib/linkedin.mts search --dry-run`.

Before the first sweep, show the user the synced keywords, each location and workplace
type, the date window, and the query count from `search --dry-run`. Ask them to confirm
the search. Call out overlapping keywords (for example, `React` and `React Native`)
because each adds a set of queries. Apply only changes they choose. Keep an unwanted
keyword under `exclude_keywords` with their reason so a later sync does not restore it.
`sync-filters` copies onetap's date window each time, so if they choose a different
window, set `defaults.timePosted` back after syncing.

If they do not use onetap, fill `keywords` and `locations` by hand from the
template and the notes in `.claude/skills/job-triage/sources/LINKEDIN.md`.

## Verify

```sh
node lib/linkedin.mts ledger                                 # {"total": 0, ...} for a new repo
node .claude/skills/job-triage/triage.mts sources            # lists both sources
```
