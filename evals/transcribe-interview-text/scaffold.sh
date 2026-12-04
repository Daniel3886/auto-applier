#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
mkdir -p .claude/skills/transcribe-interview
cp -R "$repo/.claude/skills/transcribe-interview/scripts" .claude/skills/transcribe-interview/scripts
mkdir -p data
cp "$repo/fixtures/persona/profile.json" "$repo/fixtures/persona/stories.json" "$repo/fixtures/persona/apply-config.json" data/
mkdir -p data/out/APPLIED/Kestrel-Labs_cmevald00000000000000001-Senior-Frontend-Engineer
vacancy=data/interviews/Kestrel-Labs/Senior-Frontend-Engineer-cmevald00000000000000001
mkdir -p "$vacancy/interview-1"
cat > "$vacancy/application.md" <<'MD'
# Kestrel Labs — Senior Frontend Engineer

## OneTap
- Vacancy id: `cmevald00000000000000001`
- Status: INTERVIEW
- Band: 24 000 – 30 000 PLN / month B2B, asked 27 000

## Interviews
| # | Who | Format | Files |
|---|-----|--------|-------|
| 1 | Hanna, recruiter | screening, 20 min | [transcript](interview-1/transcript.txt) |
MD
cat > "$vacancy/interview-1/transcript.txt" <<'TXT'
# language: eng | duration: 19:40 | speakers: 2

[00:03] Speaker 1: Hi, this is Hanna from Kestrel Labs.

[00:06] Speaker 2: Hi Hanna, nice to meet you.
TXT
if [ -f "$repo/.eval-copy" ]; then ln -sfn "$PWD/data" "$repo/data"; fi
