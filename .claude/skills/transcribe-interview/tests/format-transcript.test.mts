import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/format-transcript.mts", import.meta.url));

function run(input: string) {
  return spawnSync(process.execPath, [SCRIPT], { input, encoding: "utf8" });
}

function format(transcript: object): string {
  const result = run(JSON.stringify(transcript));
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  return result.stdout;
}

describe("format-transcript.mts", () => {
  it("groups words into turns and numbers speakers by first appearance", () => {
    const words = [
      { text: "Dzień", start: 0.4, speaker_id: "speaker_1" },
      { text: " ", start: 0.8, speaker_id: "speaker_1" },
      { text: "dobry", start: 0.9, speaker_id: "speaker_1" },
      { text: "Привет", start: 61.99, speaker_id: "speaker_0" },
      { text: "Hi", start: 3725.5, speaker_id: "speaker_1" },
    ];
    expect(format({ language_code: "pl", audio_duration_secs: 3730.2, words })).toBe(
      "# language: pl | duration: 1:02:10 | speakers: 2\n\n"
        + "[00:00] Speaker 1: Dzień dobry\n\n"
        + "[01:01] Speaker 2: Привет\n\n"
        + "[1:02:05] Speaker 1: Hi\n",
    );
  });

  it("collapses whitespace and skips a turn with no text, which takes no speaker number", () => {
    const words = [
      { text: " \n ", start: 0, speaker_id: "speaker_0" },
      { text: "  one \n\t two\u00a0", start: 1, speaker_id: "speaker_1" },
    ];
    expect(format({ language_code: "en", audio_duration_secs: 5, words })).toBe(
      "# language: en | duration: 00:05 | speakers: 1\n\n[00:01] Speaker 1: one two\n",
    );
  });

  it("puts words with no speaker under speaker_0 and a missing start at zero", () => {
    const words = [{ text: "a", speaker_id: null }, { text: "b" }, { text: "c", speaker_id: "speaker_0" }];
    expect(format({ words })).toBe("# language: ?\n\n[00:00] Speaker 1: abc\n");
  });

  it("prints only the header when there are no words", () => {
    expect(format({ language_code: "en", audio_duration_secs: 0 })).toBe("# language: en\n\n\n");
  });

  it("fails on input that is not JSON, so transcribe.sh stops", () => {
    const result = run("not json");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
  });
});
