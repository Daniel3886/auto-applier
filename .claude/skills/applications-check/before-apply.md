# Part 4 — before applying

An apply run asks two questions of every queued vacancy before a band or a resume
is spent on it: **is this job already in the pipeline**, and **what does the
candidate already have going at this company**. `check.py companies` answers both
and decides `apply`, `ask` or `skip` for each one. It never changes a status: a
`skip` comes with a `NOT_INTERESTED` offer, set only after the user says yes.

**The decision comes from `check.py companies`, whatever the size of the queue.**
Never decide by reading the records yourself, even for two or three vacancies:
the script compares descriptions, resolves company spellings and reads the user's
policies, and a decision by eye skips all three. Saving the MCP answers and the
script's files under `data/runs/` and `data/cache/` is part of the check, not a
change: do it even when the user said to change nothing.

Run it in Phase 1 after the liveness probe, on the survivors only. `D` is
`data/runs/<run-id>/check/`; save every MCP answer there verbatim, from Bash (a
`cat > <file> <<'EOF'` heredoc), where `data/` resolves the same way it does for the
scripts. If a write is refused, try it from Bash before stopping.

```bash
C=.claude/skills/applications-check
CACHE=data/cache/applications-check
```

1. **The queue.** The `get_my_applications` answer the queue came from, cut down to
   the vacancies the user chose → `$D/queue.json`.
2. **Where each Apply link leads.** The queue records already carry
   `applyTarget { url, kind }` (the same destination `get_apply_target` resolves):
   use its `url`. Call `get_apply_target({vacancyId})` only for a record without
   `applyTarget` (an older MCP answer), every call in one message. Add each `url` to `$CACHE/targets.json`,
   `{"<vacancyId>": "<url>"}` (create it as `{}` the first time), and keep the old
   entries: that is how a later run sees that a new record leads to a posting
   applied to before. No `url` is fine; leave that vacancy out. The file is for
   the script only; never show these URLs to the user.
3. **The live pipeline.** `get_my_applications({status, limit: 100, page})` for
   `SAVED`, `APPLIED`, `REJECTED`, `TEST_TASK`, `INTERVIEW`, `OFFER_MADE`, `HIRED`,
   every page up to its `total`, one file per status → `$D/live-<status>.json`. Then
   ```bash
   python3 $C/check.py pipeline --applications $D/live-*.json --cache "$CACHE" \
       --descriptions "$CACHE/descriptions.json" -o $D/pipeline.json
   python3 $C/check.py cluster --batch $D/pipeline.json -o $D/pipeline.clustered.json
   ```
   The cache keeps every page and LinkedIn text across runs, so only new records
   are fetched; the data repo's `.gitignore` keeps it out of git. Records `pipeline` lists with no description: read them with
   `get_vacancy`, add the raw answers to `$CACHE/descriptions.json` keyed by
   vacancy id (create it as `{}` the first time), and run both commands again.
4. **The companies.** `python3 $C/check.py queries --queue $D/queue.json`, then each
   `get_my_applications({query, limit: 100})` it lists, with no status filter, all
   in one message → `$D/companies.json`, keyed by query. The free-text search also
   matches notes, which is how an agency's posting for a client turns up.
5. **Decide.**
   ```bash
   python3 $C/check.py companies --queue $D/queue.json \
       --pipeline $D/pipeline.clustered.json --candidates $D/companies.json \
       --apply-targets "$CACHE/targets.json" --config data/apply-config.json \
       -o $D/decisions.json
   ```

Then, per decision:

- **`skip`** — drop it from the queue. Its `offer` goes into the end-of-run action
  list as "set `NOT_INTERESTED`: duplicate of …", one yes/no per vacancy.
- **`ask`** — park it; `because` holds the question ("is this the same job?",
  "which agency?", "a process is in progress at this company — apply anyway?").
- **`apply`** — carry on. Each line in `notes` goes into the vacancy's `answers.md`
  and the run report, so the user can stop it.

What it decides, with `data/apply-config.json` → `duplicateCheck` setting the last
three rows (`apply`, `ask` or `skip`):

| Situation | Action |
| --- | --- |
| Same job already `APPLIED` or later, or `REJECTED` | `skip` |
| Same job queued twice | `apply` the copy with more information, `skip` the other |
| Maybe the same job (0.50–0.85), or one job through two agencies | `ask` |
| Another role, a process in progress (`TEST_TASK` and later) | `otherRoleDuringProcess`, default `ask` |
| Another role, the company rejected the candidate | `otherRoleAfterRejection`, default `apply` |
| Another role, an earlier `APPLIED` with no movement | `otherRoleAfterApplied`, default `apply` |

When several rows fit, the strictest wins: `skip` over `ask` over `apply`.
