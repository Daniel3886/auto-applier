#!/usr/bin/env bash

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"

if [ -n "${APPLIER_DATA_DIR:-}" ]; then
  data_dir="${APPLIER_DATA_DIR/#\~/$HOME}"
else
  data_dir="$repo_root/data"
fi

[ -d "$data_dir" ] || {
  echo "No data repo found at $data_dir. Create one with the setup skill." >&2
  exit 1
}
data_dir="$(cd "$data_dir" && pwd -P)"
