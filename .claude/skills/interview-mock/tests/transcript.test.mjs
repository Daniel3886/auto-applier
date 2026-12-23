import { test, beforeEach, afterEach } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/transcript.mjs", import.meta.url));
const human = { kind: "human" };
const typed = (content, extra = {}) => ({ type: "user", origin: human, message: { content }, ...extra });
const claude = (text, extra = {}) => ({ type: "assistant", message: { content: [{ type: "text", text }] }, ...extra });

const SESSION = [
  typed("Unrelated talk before"),
  claude("Sure, done."),
  typed("<system-reminder>\nLEAK\n</system-reminder>\nLet's practise"),
  { type: "assistant", message: { content: [{ type: "thinking", thinking: "LEAK" }] } },
  { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "LEAK" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", content: "LEAK" }] } },
  { type: "attachment", attachment: { type: "hook_additional_context", content: ["LEAK"] } },
  claude("Hi, I'm Alex."),
  claude("Why are you leaving?"),
  { type: "user", message: { content: "<task-notification>LEAK</task-notification>" }, origin: { kind: "task-notification" } },
  { type: "user", message: { content: "[Request interrupted by user] LEAK" } },
  typed("LEAK", { isMeta: true }),
  typed("LEAK summary", { isCompactSummary: true }),
  claude("LEAK", { isSidechain: true }),
  claude("LEAK api error", { isApiErrorMessage: true }),
  { type: "attachment", attachment: { type: "queued_command", prompt: "I want more ownership", origin: human } },
  { type: "attachment", attachment: { type: "queued_command", prompt: "LEAK", origin: { kind: "peer" } } },
  typed('My code:\n<pasted_content id="a1">\nconst a = 1;\n</pasted_content id="a1">'),
  typed("<command-message>x</command-message>\n<command-name>/interview-mock</command-name>\n<command-args>again</command-args>"),
];

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mock-transcript-"));
  mkdirSync(join(dir, "projects", "some-project"), { recursive: true });
  const lines = SESSION.map((r) => JSON.stringify(r)).join("\n");
  writeFileSync(join(dir, "projects", "some-project", "s1.jsonl"), `${lines}\n{"type":"assis`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (...args) =>
  spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_SESSION_ID: "s1" },
  });

test("lists only what was typed and what Claude said, numbered", () => {
  const { stdout } = run();
  assert.deepEqual(stdout.trim().split("\n"), [
    "1 Candidate: Unrelated talk before",
    "2 Claude: Sure, done.",
    "3 Candidate: Let's practise",
    "4 Claude: Hi, I'm Alex.",
    "5 Claude: Why are you leaving?",
    "6 Candidate: I want more ownership",
    "7 Candidate: My code: const a = 1;",
    "8 Candidate: /interview-mock again",
  ]);
});

test("writes the kept ranges with the session id on top", () => {
  const out = join(dir, "transcript.md");
  assert.equal(run("--keep", "3-5,7", "--out", out).status, 0);
  assert.equal(
    readFileSync(out, "utf8"),
    "<!-- session: s1 | messages: 3-5,7 | generated, do not edit -->\n\n" +
      "**Candidate:**\n\nLet's practise\n\n" +
      "**Claude:**\n\nHi, I'm Alex.\n\nWhy are you leaving?\n\n" +
      "**Candidate:**\n\nMy code:\nconst a = 1;\n",
  );
});

test("a bad range or an unknown session writes nothing", () => {
  const out = join(dir, "transcript.md");
  for (const args of [["--keep", "3-99"], ["--keep", "5-3"], ["--keep", "x"], ["--session", "nope", "--keep", "1"]]) {
    assert.equal(run(...args, "--out", out).status, 1, args.join(" "));
    assert.ok(!existsSync(out));
  }
});
