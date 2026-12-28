import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { exit } from "./cli.mts";

export const ENV_VAR = "JOB_TRIAGE_DATA_DIR";
/** The name the apply scripts and the autofill server have always set. Read after ENV_VAR. */
export const APPLY_ENV_VAR = "APPLIER_DATA_DIR";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolvePath(HERE, "..");
export const DEFAULT_DATA_DIR = join(REPO_ROOT, "data");

export function location(fallback = DEFAULT_DATA_DIR): string {
  const override = process.env[ENV_VAR] || process.env[APPLY_ENV_VAR];
  return override ? resolvePath(override.replace(/^~(?=\/|$)/, homedir())) : fallback;
}

export function findDataDir(fallback = DEFAULT_DATA_DIR): string | null {
  const path = location(fallback);
  return existsSync(path) && statSync(path).isDirectory() ? path : null;
}

export function requireDataDir(fallback = DEFAULT_DATA_DIR): string {
  return findDataDir(fallback) ?? exit(
    `No data repo found at ${location(fallback)}.\n`
    + "Create one with the setup skill (or: node lib/init-data-repo.mts): data/ at the repo "
    + "root is a clone of your private data repo or a symlink to it.",
  );
}

export const dataPath = (...parts: string[]): string => join(requireDataDir(), ...parts);

export function optionalDataPath(...parts: string[]): string | null {
  const dir = findDataDir();
  return dir ? join(dir, ...parts) : null;
}

/** The path inside data/, whether or not data/ exists. */
export const resolve = (...parts: string[]): string => join(location(), ...parts);
