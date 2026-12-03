#!/bin/bash
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"

cases=()
json=""
rest=()
while [ $# -gt 0 ]; do
  case "$1" in
    --case) cases+=("$2"); shift 2 ;;
    --case=*) cases+=("${1#--case=}"); shift ;;
    --json) json="$2"; shift 2 ;;
    --json=*) json="${1#--json=}"; shift ;;
    *) rest+=("$1"); shift ;;
  esac
done

copy="$(mktemp -d)/job-search-agent"
rsync -a --exclude node_modules --exclude .git --exclude .venv --exclude /data --exclude evals/results "$repo/" "$copy/"
touch "$copy/.eval-copy"
cd "$copy"
echo "evals run from $copy (no node_modules: the Bash sandbox otherwise fails with E2BIG)" >&2

run() {
  claude plugin eval . --no-publish --trust-plugin --ablation none --scaffold \
    --allow-tools Write Edit Bash Glob Grep ${rest[@]+"${rest[@]}"} "$@"
}

if [ ${#cases[@]} -le 1 ]; then
  args=()
  [ ${#cases[@]} -eq 1 ] && args+=(--case "${cases[0]}")
  [ -n "$json" ] && args+=(--json "$json")
  run ${args[@]+"${args[@]}"}
  exit
fi

status=0
for c in "${cases[@]}"; do
  echo "== --case $c" >&2
  args=(--case "$c")
  if [ -n "$json" ]; then
    slug="$(printf '%s' "$c" | tr -c 'A-Za-z0-9-' '_')"
    args+=(--json "${json%.json}-$slug.json")
  fi
  run "${args[@]}" || status=$?
done
exit "$status"
