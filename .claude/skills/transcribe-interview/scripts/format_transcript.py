import json
import sys


def stamp(seconds):
    total = int(seconds or 0)
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    if hours:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"


def speaker_label(speaker_id, order):
    if speaker_id not in order:
        order[speaker_id] = len(order) + 1
    return f"Speaker {order[speaker_id]}"


def build_turns(words):
    turns = []
    for word in words:
        speaker = word.get("speaker_id") or "speaker_0"
        if not turns or turns[-1]["speaker"] != speaker:
            turns.append({"speaker": speaker, "start": word.get("start"), "text": ""})
        turns[-1]["text"] += word.get("text", "")
    return turns


def main():
    data = json.load(sys.stdin)
    words = data.get("words", [])
    order = {}
    lines = []
    for turn in build_turns(words):
        text = " ".join(turn["text"].split())
        if not text:
            continue
        label = speaker_label(turn["speaker"], order)
        lines.append(f"[{stamp(turn['start'])}] {label}: {text}")
    language = data.get("language_code", "?")
    duration = data.get("audio_duration_secs")
    header = f"# language: {language}"
    if duration:
        header += f" | duration: {stamp(duration)} | speakers: {len(order)}"
    print(header)
    print()
    print("\n\n".join(lines))


main()
