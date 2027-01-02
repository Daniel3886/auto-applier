#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
persona="$repo/fixtures/persona"
mkdir -p data
cp "$persona/skills.csv" "$persona/CV_Base.html" "$persona/resume-config.json" data/
# The graders expect 6 years of development (2020 to 2026): move the CV's dates along with the calendar.
node -e '
  const fs = require("fs"), shift = new Date().getFullYear() - 2026, cv = "data/CV_Base.html";
  fs.writeFileSync(cv, fs.readFileSync(cv, "utf8").replace(/\b20[12]\d\b/g, (year) => +year + shift));
'
if [ -f "$repo/.eval-copy" ]; then ln -sfn "$PWD/data" "$repo/data"; fi
cp "$persona/vacancies/$(basename "$here" | sed 's/^resume-blocks-//').md" ./vacancy.md
for dir in "$repo"/.claude/skills/*/; do
  name="$(basename "$dir")"
  mkdir -p ".claude/skills/$name"
  find "$dir" -maxdepth 1 -name '*.mts' -exec cp {} ".claude/skills/$name/" \;
done
