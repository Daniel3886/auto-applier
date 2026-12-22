# Adding a source

## Adding a source

`triage.py` is the only place that knows about source shapes. A new source
needs a `normalise_*` function producing the unified record, a branch in
`route` for its write call, and its own "already judged" mechanism. Nothing
about the judgement changes.

Keep reading and writing in separate modules the way LinkedIn does —
`linkedin.py` needs no credentials and `linkedin_actions.py` needs a live
session, and a collection run should never be able to fail on an expired
login.
