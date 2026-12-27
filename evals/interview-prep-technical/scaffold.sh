#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
bash "$here/../transcribe-interview-text/scaffold.sh"
cp "$repo/fixtures/persona/skills.csv" data/
cp "$repo/fixtures/persona/Daniel_Nowak_CV.blocks.md" data/out/APPLIED/Kestrel-Labs_cmevald00000000000000001-Senior-Frontend-Engineer/resume.md
vacancy=data/interviews/companies/Kestrel-Labs/Senior-Frontend-Engineer-cmevald00000000000000001
cat > "$vacancy/application.md" <<'MD'
# Kestrel Labs, Senior Frontend Engineer

## OneTap
- Vacancy: https://onetap.work/job/senior-frontend-engineer-cmevald00000000000000001/
- Application id: `app-kestrel`
- Vacancy id: `cmevald00000000000000001`

## Terms
- 24 000 – 30 000 PLN / month B2B; the candidate asked for 27 000 (2026-12-01)

## CV
- `out/APPLIED/Kestrel-Labs_cmevald00000000000000001-Senior-Frontend-Engineer/resume.md`

## Rounds
| # | Date | Who | Type | Materials |
|---|---|---|---|---|
| 1 | 2026-12-01 | Hanna, recruiter | screening, 20 min | [transcript](2026-12-01-screening/transcript.md) |

Hiring steps: screening → technical with the frontend lead → offer
What they need: "we need someone who owns page speed without being asked" (Hanna, 2026-12-01)

## Outcome
—
MD
