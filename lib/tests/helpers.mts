import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { onTestFinished, vi } from "vitest";
import { Exit } from "../cli.mts";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** A temp folder that is removed when the test ends. */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "job-triage-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export type Output = { out: string; err: string; code: number | string };

/** Runs a command in this process and hands back what it printed and how it ended. */
export async function capture(run: () => void | Promise<void>): Promise<Output> {
  let out = "";
  let err = "";
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation((text) => ((out += String(text)), true));
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation((text) => ((err += String(text)), true));
  let code: number | string = 0;
  try {
    await run();
  } catch (error) {
    if (!(error instanceof Exit)) throw error;
    code = error.code;
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
  return { out, err, code };
}

export const readJsonFile = (path: string) => JSON.parse(readFileSync(path, "utf8"));
export const writeJsonFile = (path: string, data: unknown) => writeFileSync(path, JSON.stringify(data));

const HERE = dirname(fileURLToPath(import.meta.url));
export const LIB = resolve(HERE, "..");
const FIXTURES = resolve(HERE, "../../fixtures/test-profile");

/** A data/ folder with the fake person. A script is looked up in `scripts`, then in lib/. */
export function makeDataDir(scripts = LIB) {
  const dir = mkdtempSync(join(tmpdir(), "applier-data-"));
  copyFileSync(join(FIXTURES, "profile.test.json"), join(dir, "profile.json"));
  copyFileSync(join(FIXTURES, "apply-config.test.json"), join(dir, "apply-config.json"));
  const locate = (script: string): string => {
    if (isAbsolute(script)) return script;
    const own = join(scripts, script);
    return existsSync(own) ? own : join(LIB, script);
  };
  return {
    dir,
    run: (script: string, ...args: string[]) =>
      spawnSync(process.execPath, [locate(script), ...args], {
        env: { ...process.env, APPLIER_DATA_DIR: dir },
        encoding: "utf8",
      }),
    read: (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8")),
    write: (name: string, value: unknown) => writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value)),
    path: (name: string) => join(dir, name),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
