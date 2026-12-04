#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: store-recording.sh <audio-or-video-file> <data/interviews/<Company>/<Position>-<vacancyId>/interview-N>" >&2
  exit 2
}

[ $# -eq 2 ] || usage
input="$1"
interview_dir="$2"

[ -f "$input" ] || { echo "file not found: $input" >&2; exit 1; }
command -v ffmpeg >/dev/null || { echo "ffmpeg missing: brew install ffmpeg" >&2; exit 1; }

. "$(dirname "$0")/data-dir.sh"

recordings="$data_dir/recordings"
[ -d "$recordings" ] || {
  echo "$recordings is missing: run link-recordings.sh first" >&2
  exit 1
}

mkdir -p "$interview_dir"
interview_dir="$(cd "$interview_dir" && pwd -P)"
case "$interview_dir" in
  "$data_dir"/interviews/*/*/interview-*) ;;
  *) echo "not an interview folder under $data_dir/interviews: $interview_dir" >&2; exit 1 ;;
esac

rel="${interview_dir#"$data_dir"/interviews/}"
vacancy="$(dirname "$rel")"
name="$(basename "$rel")"
target="$recordings/$vacancy/$name.m4a"

[ -e "$target" ] && { echo "already stored: $target" >&2; exit 1; }
mkdir -p "$(dirname "$target")"

tmp="$target.tmp.m4a"
trap 'rm -f "$tmp"' EXIT
ffmpeg -nostdin -loglevel error -y -i "$input" -vn -ac 1 -ar 16000 -c:a aac -b:a 32k "$tmp"
mv "$tmp" "$target"

link="$interview_dir/recording.m4a"
[ -e "$link" ] || [ -L "$link" ] && rm "$link"
ln -s "../../../../recordings/$vacancy/$name.m4a" "$link"

echo "$target"
