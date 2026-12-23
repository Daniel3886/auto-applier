#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: store-recording.sh <audio-or-video-file> <data/interviews/companies/<Company>/<Position>-<vacancyId>/<date>-<type>>" >&2
  exit 2
}

[ $# -eq 2 ] || usage
input="$1"
interview_dir="$2"

[ -f "$input" ] || { echo "file not found: $input" >&2; exit 1; }

. "$(dirname "$0")/data-dir.sh"

recordings="$data_dir/recordings"
[ -d "$recordings" ] || {
  echo "$recordings is missing: run link-recordings.sh first" >&2
  exit 1
}

mkdir -p "$interview_dir"
interview_dir="$(cd "$interview_dir" && pwd -P)"
case "$interview_dir" in
  "$data_dir"/interviews/companies/*/*/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-*) ;;
  "$data_dir"/interviews/companies/*/*/unknown-date-*) ;;
  *) echo "not a <date>-<type> interview folder under $data_dir/interviews/companies: $interview_dir" >&2; exit 1 ;;
esac

rel="${interview_dir#"$data_dir"/interviews/companies/}"
vacancy="$(dirname "$rel")"
name="$(basename "$rel")"
ext="${input##*.}"
ext="$(printf '%s' "$ext" | tr '[:upper:]' '[:lower:]')"
target="$recordings/$vacancy/$name.$ext"

[ -e "$target" ] && { echo "already stored: $target" >&2; exit 1; }
mkdir -p "$(dirname "$target")"

tmp="$target.tmp"
trap 'rm -f "$tmp"' EXIT
cp -p "$input" "$tmp"
cmp -s "$input" "$tmp" || { echo "copy differs from $input" >&2; exit 1; }
mv "$tmp" "$target"

link="$interview_dir/recording.$ext"
[ -e "$link" ] || [ -L "$link" ] && rm "$link"
ln -s "../../../../../recordings/$vacancy/$name.$ext" "$link"

echo "$target"
