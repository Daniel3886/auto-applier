# Set up resumes

Three files the user writes. Run this from `setup`.

The user puts their own `skills.csv` (every skill rated 0–5), `CV_Base.html` (the base
resume with `[Position placeholder]`, `[Summary placeholder]` and `[skills placeholder]`)
and `resume-config.json` (`resumeFileName`) in `data/`, replacing the `.example` files —
`data/README.md` says how to write the placeholders. Do not write these for them: they
are the user's own text. `apps/skills-rating/` is a local app for rating the skills
(`pnpm install && pnpm --filter career-profile dev`).

`resume-render` writes to `data/out/<Company>-<Position>/`, and `organize-by-status` sorts
that into `data/out/SAVED/…`.

## Verify

```sh
node .claude/skills/resume-blocks/skills.mts list --min=4    # their strongest skills
```
