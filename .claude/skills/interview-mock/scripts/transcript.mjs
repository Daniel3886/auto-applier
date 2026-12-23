#!/usr/bin/env node
// The readable conversation of a Claude Code session, messages only.
//
//   transcript.mjs                                    list the messages, numbered
//   transcript.mjs --keep 12-48,60-71 --out <file>    write those messages to <file>
//   [--session <id>]                                  default: the current session
//
// Numbers never shift: the session file only grows.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function findSessionFile(id) {
  const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  if (!existsSync(projects)) return null;
  const files = readdirSync(projects)
    .map((project) => join(projects, project, `${id}.jsonl`))
    .filter((file) => existsSync(file));
  return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
}

const textOf = (content) =>
  typeof content === "string"
    ? content
    : (content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n\n");

// What the app wraps around or puts inside a typed message.
function cleanTyped(text) {
  const withoutReminders = text.replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder\b[^>]*>/g, "");
  const command = withoutReminders.match(/<command-name>([\s\S]*?)<\/command-name>/);
  if (command) {
    const args = withoutReminders.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? "";
    return `${command[1]} ${args}`.trim();
  }
  return withoutReminders.replace(/<\/?pasted_content\b[^>]*>\n?/g, "").trim();
}

// Typed messages are recognised by `origin.kind === "human"`, not by excluding known noise:
// hook text, notifications and other agents' messages are stored as user records too, and a
// new kind of noise must be dropped, not leaked.
function toMessage(record) {
  if (record.isSidechain || record.isMeta || record.isCompactSummary) return null;
  if (record.type === "assistant") {
    if (record.isApiErrorMessage || record.message.model === "<synthetic>") return null;
    return { speaker: "Claude", text: textOf(record.message.content).trim() };
  }
  if (record.type === "user" && record.origin?.kind === "human") {
    return { speaker: "Candidate", text: cleanTyped(textOf(record.message.content)) };
  }
  // Sent while Claude was still working: stored as an attachment, not as a user record.
  const queued = record.type === "attachment" ? record.attachment : null;
  if (queued?.type === "queued_command" && queued.origin?.kind === "human" && !queued.isMeta) {
    return { speaker: "Candidate", text: cleanTyped(textOf(queued.prompt)) };
  }
  return null;
}

function readMessages(file) {
  const messages = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue; // the line being written right now
    }
    const message = toMessage(record);
    if (message?.text) messages.push({ number: messages.length + 1, ...message });
  }
  return messages;
}

function selectMessages(messages, keep) {
  const kept = new Set();
  for (const part of keep.split(",")) {
    const match = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    const from = Number(match?.[1]);
    const to = Number(match?.[2] ?? from);
    if (!match || from < 1 || from > to || to > messages.length) {
      fail(`Bad range "${part}": the session has messages 1-${messages.length}.`);
    }
    for (let n = from; n <= to; n++) kept.add(n);
  }
  return messages.filter((m) => kept.has(m.number));
}

function render(messages, sessionId, keep) {
  const parts = [`<!-- session: ${sessionId} | messages: ${keep} | generated, do not edit -->`];
  let previous = null;
  for (const { speaker, text } of messages) {
    // Claude's turn is stored in pieces, one between every two tool calls.
    parts.push(speaker === previous ? text : `**${speaker}:**\n\n${text}`);
    previous = speaker;
  }
  return `${parts.join("\n\n")}\n`;
}

const { values } = parseArgs({
  options: { session: { type: "string" }, keep: { type: "string" }, out: { type: "string" } },
});
if (Boolean(values.keep) !== Boolean(values.out)) fail("--keep and --out go together.");

const sessionId = values.session ?? process.env.CLAUDE_CODE_SESSION_ID;
if (!sessionId) fail("No session id: CLAUDE_CODE_SESSION_ID is empty, pass --session <id>.");
const file = findSessionFile(sessionId);
if (!file) fail(`No session file for ${sessionId}.`);

const messages = readMessages(file);
if (!messages.some((m) => m.speaker === "Candidate")) {
  fail("No typed messages recognised: the session file format may have changed.");
}

if (values.keep) {
  const kept = selectMessages(messages, values.keep);
  writeFileSync(values.out, render(kept, sessionId, values.keep));
  console.log(`${kept.length} messages → ${values.out}`);
} else {
  for (const { number, speaker, text } of messages) {
    console.log(`${number} ${speaker}: ${text.replace(/\s+/g, " ").slice(0, 100)}`);
  }
}
