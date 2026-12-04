#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: transcribe.sh <audio-or-video-file> --out <interview-dir> [--lang CODE] [--speakers N]" >&2
  exit 2
}

[ $# -ge 1 ] || usage
input="$1"
shift

lang=""
speakers=""
outdir=""
while [ $# -gt 0 ]; do
  case "$1" in
    --lang) lang="$2"; shift 2 ;;
    --speakers) speakers="$2"; shift 2 ;;
    --out) outdir="$2"; shift 2 ;;
    *) usage ;;
  esac
done

[ -n "$outdir" ] || usage
[ -f "$input" ] || { echo "file not found: $input" >&2; exit 1; }

. "$(dirname "$0")/data-dir.sh"

env_file="$data_dir/.env.local"
if [ -z "${ELEVENLABS_API_KEY:-}" ] && [ -f "$env_file" ]; then
  set -a
  . "$env_file"
  set +a
fi
[ -n "${ELEVENLABS_API_KEY:-}" ] || { echo "ELEVENLABS_API_KEY missing: put it in $env_file" >&2; exit 1; }

here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$outdir"

args=(speech-to-text convert --model-id scribe_v2 --diarize true --file "$input" --format json)
[ -n "$lang" ] && args+=(--language-code "$lang")
[ -n "$speakers" ] && args+=(--num-speakers "$speakers")

tmp="$outdir/transcript.json.tmp"
trap 'rm -f "$tmp"' EXIT
npx -y @elevenlabs/cli "${args[@]}" > "$tmp"
python3 -I "$here/format_transcript.py" < "$tmp" > "$outdir/transcript.txt"
mv "$tmp" "$outdir/transcript.json"

echo "$outdir/transcript.txt"
