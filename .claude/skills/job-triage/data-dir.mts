import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { exit } from "./lib/cli.mts";

export const ENV_VAR = "JOB_TRIAGE_DATA_DIR";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolvePath(HERE, "..", "..", "..");
export const DEFAULT = join(REPO_ROOT, "data");

export function location(fallback = DEFAULT): string {
  const override = process.env[ENV_VAR];
  return override ? resolvePath(override.replace(/^~(?=\/|$)/, homedir())) : fallback;
}

export function findDataDir(fallback = DEFAULT): string | null {
  const path = location(fallback);
  return existsSync(path) && statSync(path).isDirectory() ? path : null;
}

export function requireDataDir(fallback = DEFAULT): string {
  return findDataDir(fallback) ?? exit(
    `No data repo found at ${location(fallback)}.\n`
    + "Create one with the setup skill: data/ at the repo root is a clone of "
    + "your private data repo or a symlink to it.",
  );
}

export const dataPath = (...parts: string[]): string => join(requireDataDir(), ...parts);

/** The path inside data/, whether or not data/ exists. */
export const resolve = (...parts: string[]): string => join(location(), ...parts);
