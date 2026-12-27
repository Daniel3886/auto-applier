#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
mkdir -p .claude/skills/transcribe-interview
cp -R "$repo/.claude/skills/transcribe-interview/scripts" .claude/skills/transcribe-interview/scripts
mkdir -p data
cp "$repo/fixtures/persona/profile.json" "$repo/fixtures/persona/stories.json" "$repo/fixtures/persona/apply-config.json" data/
mkdir -p data/out/APPLIED/Kestrel-Labs_cmevald00000000000000001-Senior-Frontend-Engineer
vacancy=data/interviews/companies/Kestrel-Labs/Senior-Frontend-Engineer-cmevald00000000000000001
mkdir -p "$vacancy/2026-12-01-screening"
cp -R "$repo/templates/data-repo/interviews/." data/interviews/
cat > "$vacancy/application.md" <<'MD'
# Kestrel Labs — Senior Frontend Engineer

## OneTap
- Vacancy id: `cmevald00000000000000001`
- Status: INTERVIEW
- Band: 24 000 – 30 000 PLN / month B2B, asked 27 000

## Interviews
| # | Who | Format | Files |
|---|-----|--------|-------|
| 1 | Hanna, recruiter | screening, 20 min | [transcript](2026-12-01-screening/transcript.md) |
MD
cat > "$vacancy/2026-12-01-screening/transcript.source.json" <<'JSON'
{"language_code":"eng","audio_duration_secs":1180,"additional_formats":[{"requested_format":"txt","content":"00:00:03,000 --> 00:00:05,000 [speaker_0]\nHi, this is Hanna from Kestrel Labs.\n\n00:00:06,000 --> 00:00:08,000 [speaker_1]\nHi Hanna, nice to meet you.\n"}]}
JSON
cat > "$vacancy/2026-12-01-screening/transcript.md" <<'MD'
---
source: elevenlabs
timestamps: true
language: eng
duration: 19:40
---
**[00:03] Hanna:**
Hi, this is Hanna from Kestrel Labs.

**[00:06] Daniel:**
Hi Hanna, nice to meet you.
MD
if [ -f "$repo/.eval-copy" ]; then ln -sfn "$PWD/data" "$repo/data"; fi
