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

mkdir -p "$outdir"

args=(speech-to-text convert --model-id scribe_v2 --diarize true --file "$input" --format json
  --additional-formats '[{"format":"txt","max_characters_per_line":null}]')
[ -n "$lang" ] && args+=(--language-code "$lang")
[ -n "$speakers" ] && args+=(--num-speakers "$speakers")

source_tmp="$outdir/transcript.source.json.tmp"
text_tmp="$outdir/transcript.md.tmp"
trap 'rm -f "$source_tmp" "$text_tmp"' EXIT
npx -y @elevenlabs/cli@1.20.0 "${args[@]}" > "$source_tmp"

{
  node -e '
    const data = JSON.parse(require("fs").readFileSync(process.argv[1]));
    const total = Math.trunc(data.audio_duration_secs || 0);
    const pad = (n) => String(n).padStart(2, "0");
    const hours = Math.floor(total / 3600);
    const time = `${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
    console.log("---\nsource: elevenlabs\ntimestamps: true");
    console.log(`language: ${data.language_code}`);
    if (total) console.log(`duration: ${hours ? `${hours}:${time}` : time}`);
    console.log("---");
  ' "$source_tmp"
  node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).additional_formats[0].content.trim()' "$source_tmp" \
    | sed -E -e 's/^([0-9:]+),[0-9]+ --> [0-9:,]+ \[(.*)\]$/**[\1] \2:**/' -e 's/^\*\*\[00:/**[/'
} > "$text_tmp"

mv "$source_tmp" "$outdir/transcript.source.json"
mv "$text_tmp" "$outdir/transcript.md"

echo "$outdir/transcript.md"
