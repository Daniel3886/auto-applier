#!/usr/bin/env node
// Is the apply environment ready, before a single vacancy is touched? One list, every red line
// with the command that fixes it. Born from a run where a moved repo broke four things in a row
// (resumeRepo path, MCP registration, extension build, plan server started from the old folder),
// each found only when a call failed.
//
//   preflight.mts [--port=7357] [--no-mcp]
//
// Exit 0: every check is green (yellow lines are notes). Exit 1: at least one red line — stop
// there and fix it before the run starts. `--no-mcp` skips the `claude mcp list` check (tests).
//
// The one thing it cannot see is whether the extension is connected to the server: that is the
// `autofill_status` MCP tool, which the agent calls right after this script is green.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REPO_ROOT, findDataDir } from "../../../../lib/data-dir.mts";

const args = process.argv.slice(2);
const portArg = args.find((a) => a.startsWith("--port="));
const port = Number(portArg?.slice("--port=".length) || process.env.AUTOFILL_PORT || 7357);
const skipMcp = args.includes("--no-mcp");
const HERE = fileURLToPath(new URL(".", import.meta.url));

let red = 0;
const ok = (msg: string) => console.log(`  ok   ${msg}`);
const note = (msg: string) => console.log(`  note ${msg}`);
const bad = (msg: string, ...fix: string[]) => {
  red += 1;
  console.log(`  FAIL ${msg}`);
  for (const f of fix) console.log(`         -> ${f}`);
};
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

console.log("apply preflight");

// 1. data repo and the resume it points at
const dataDir = findDataDir();
if (!dataDir) {
  bad("data/ is missing", "run the setup skill (it creates or links the private data repo as data/)");
} else {
  ok(`data repo: ${dataDir}`);
  const cfgPath = join(dataDir, "apply-config.json");
  let cfg: { paths?: { resumeRepo?: string } } = {};
  try {
    cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  } catch {
    bad("data/apply-config.json is missing or not valid JSON", "run the setup skill, or copy templates/data-repo/apply-config.json");
  }
  const resumeRepo = cfg.paths?.resumeRepo;
  if (resumeRepo && !existsSync(resumeRepo)) {
    bad(
      `paths.resumeRepo does not exist: ${resumeRepo} (the repo was probably moved)`,
      `set it to ${dataDir} in data/apply-config.json (or run the migrate-data skill)`,
    );
  } else if (resumeRepo && real(resumeRepo) !== real(dataDir)) {
    note(`paths.resumeRepo (${resumeRepo}) is not this repo's data/ — fine only if resumes really live there`);
  }
  const r = spawnSync(process.execPath, [join(HERE, "check-resume.mts")], { encoding: "utf8" });
  if (r.status === 0) ok(`resume: ${(r.stdout.split("\n")[0] || "").trim()}`);
  else if (!(resumeRepo && !existsSync(resumeRepo))) bad(`resume setup: ${r.stdout.trim().split("\n")[0]}`, "run the setup skill (resume step)");
}

// 2. plan server up, and started from THIS repo
let serverUp = false;
try {
  const res = await fetch(`http://127.0.0.1:${port}/ping`, { signal: AbortSignal.timeout(3000) });
  serverUp = true;
  ok(`plan server answers on 127.0.0.1:${port} (HTTP ${res.status} to a non-extension caller is expected)`);
} catch {
  bad(`plan server is not running on 127.0.0.1:${port}`, "cd apps/autofill && pnpm dev:server   (leave it running)");
}
if (serverUp) {
  try {
    const pids = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
    for (const pid of pids) {
      const out = execFileSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], { encoding: "utf8" });
      const cwd = out.split("\n").find((l) => l.startsWith("n"))?.slice(1);
      if (!cwd) continue;
      if (existsSync(cwd) && real(cwd)?.startsWith(real(REPO_ROOT)!)) ok(`plan server runs from this repo (pid ${pid})`);
      else
        bad(
          `plan server (pid ${pid}) runs from ${cwd}, not from ${REPO_ROOT} — it reads the wrong profile and CVs and may answer 500`,
          `kill ${pid}`,
          "cd apps/autofill && pnpm dev:server   (leave it running)",
        );
    }
  } catch {
    note("could not read the plan server's folder (lsof unavailable) — make sure it was started from this repo");
  }
}

// 3. extension built
const manifest = join(REPO_ROOT, "apps/autofill/packages/extension/.output/chrome-mv3/manifest.json");
if (existsSync(manifest)) ok("extension is built (apps/autofill/packages/extension/.output/chrome-mv3)");
else
  bad(
    "extension is not built",
    "cd apps/autofill && pnpm install && pnpm --filter @applier/extension build",
    "Chrome -> chrome://extensions -> Developer mode -> Load unpacked -> apps/autofill/packages/extension/.output/chrome-mv3",
  );

// 4. MCP registered
if (!skipMcp) {
  const m = spawnSync("claude", ["mcp", "list"], { encoding: "utf8", timeout: 45000 });
  if (m.error) note("`claude` CLI not found — could not check that the applier-autofill MCP server is registered");
  else if (/applier-autofill/.test(m.stdout ?? "")) ok("MCP server applier-autofill is registered");
  else
    bad(
      "MCP server applier-autofill is not registered in Claude Code",
      `claude mcp add --transport http applier-autofill http://127.0.0.1:${port}/mcp`,
      "then open a new Claude Code session (tools load at session start)",
    );
}

console.log(
  red
    ? `\n${red} problem(s). Fix them before the run; do not start applying around them.`
    : "\nall green. Next: call autofill_status — extensionConnected must be true (Chrome open with the extension loaded).",
);
process.exit(red ? 1 : 0);
