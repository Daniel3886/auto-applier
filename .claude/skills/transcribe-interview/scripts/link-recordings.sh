#!/usr/bin/env bash
set -euo pipefail

. "$(dirname "$0")/data-dir.sh"

link="$data_dir/recordings"
folder="${1:-$HOME/Interviews}"

mkdir -p "$folder/_inbox"
folder="$(cd "$folder" && pwd -P)"

probe="$folder/.write-probe.$$"
if ! { echo ok > "$probe" && [ "$(cat "$probe")" = ok ] && rm "$probe"; } 2>/dev/null; then
  rm -f "$probe" 2>/dev/null || true
  echo "cannot write, read and delete a file in $folder: choose another folder, such as ~/Interviews" >&2
  exit 1
fi

if [ -L "$link" ]; then
  current="$(readlink "$link")"
  [ "$current" = "$folder" ] && { echo "$link -> $folder"; exit 0; }
  echo "$link already points to $current; remove it first to relink" >&2
  exit 1
fi
[ -e "$link" ] && { echo "$link exists and is not a symlink" >&2; exit 1; }

ln -s "$folder" "$link"
echo "$link -> $folder"
