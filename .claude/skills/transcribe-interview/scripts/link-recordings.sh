#!/usr/bin/env bash
set -euo pipefail

. "$(dirname "$0")/data-dir.sh"

link="$data_dir/recordings"

if [ $# -ge 1 ]; then
  folder="$1"
else
  drives=("$HOME"/Library/CloudStorage/GoogleDrive-*)
  [ -e "${drives[0]}" ] || {
    echo "Google Drive for desktop not found in ~/Library/CloudStorage. Install it, or pass the folder: link-recordings.sh <folder>" >&2
    exit 1
  }
  [ ${#drives[@]} -eq 1 ] || {
    echo "Several Google Drive accounts found; pass the folder: link-recordings.sh <folder>" >&2
    printf '  %s\n' "${drives[@]}" >&2
    exit 1
  }
  folder="${drives[0]}/My Drive/Interviews"
fi

mkdir -p "$folder/_inbox"

if [ -L "$link" ]; then
  current="$(readlink "$link")"
  [ "$current" = "$folder" ] && { echo "$link -> $folder"; exit 0; }
  echo "$link already points to $current; remove it first to relink" >&2
  exit 1
fi
[ -e "$link" ] && { echo "$link exists and is not a symlink" >&2; exit 1; }

ln -s "$folder" "$link"
echo "$link -> $folder"
