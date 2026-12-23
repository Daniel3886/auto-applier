import { readFileSync } from "node:fs";

type Word = {
  text?: string;
  start?: number | null;
  speaker_id?: string | null;
};

type Transcript = {
  words?: Word[];
  language_code?: string;
  audio_duration_secs?: number | null;
};

type Turn = {
  speaker: string;
  start: number | null | undefined;
  text: string;
};

function stamp(seconds: number | null | undefined): string {
  const total = Math.trunc(seconds || 0);
  const hours = Math.floor(total / 3600);
  const minutes = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const secs = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${minutes}:${secs}` : `${minutes}:${secs}`;
}

function speakerLabel(speakerId: string, order: Map<string, number>): string {
  const number = order.get(speakerId) ?? order.size + 1;
  order.set(speakerId, number);
  return `Speaker ${number}`;
}

function buildTurns(words: Word[]): Turn[] {
  const turns: Turn[] = [];
  for (const word of words) {
    const speaker = word.speaker_id || "speaker_0";
    let turn = turns.at(-1);
    if (!turn || turn.speaker !== speaker) {
      turn = { speaker, start: word.start, text: "" };
      turns.push(turn);
    }
    turn.text += word.text ?? "";
  }
  return turns;
}

function collapseWhitespace(text: string): string {
  return text.split(/\s+/).filter(Boolean).join(" ");
}

const data: Transcript = JSON.parse(readFileSync(0, "utf8"));
const order = new Map<string, number>();
const lines: string[] = [];
for (const turn of buildTurns(data.words ?? [])) {
  const text = collapseWhitespace(turn.text);
  if (!text) continue;
  const label = speakerLabel(turn.speaker, order);
  lines.push(`[${stamp(turn.start)}] ${label}: ${text}`);
}
let header = `# language: ${data.language_code ?? "?"}`;
if (data.audio_duration_secs) {
  header += ` | duration: ${stamp(data.audio_duration_secs)} | speakers: ${order.size}`;
}
process.stdout.write(`${header}\n\n${lines.join("\n\n")}\n`);
