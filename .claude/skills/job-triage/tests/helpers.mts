import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, vi } from "vitest";
import { Exit } from "../lib/cli.mts";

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
