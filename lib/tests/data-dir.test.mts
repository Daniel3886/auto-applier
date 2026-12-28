import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as dataDir from "../data-dir.mts";
import { tempDir } from "./helpers.mts";

let tmp: string;
let fallback: string;

beforeEach(() => {
  tmp = tempDir();
  fallback = join(tmp, "data");
  vi.stubEnv(dataDir.ENV_VAR, undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("finding data/", () => {
  it("is null when data is missing", () => {
    expect(dataDir.findDataDir(fallback)).toBeNull();
  });

  it("uses data at the repo root", () => {
    mkdirSync(fallback);
    expect(dataDir.findDataDir(fallback)).toBe(fallback);
  });

  it("uses a symlinked data", () => {
    const real = join(tmp, "elsewhere");
    mkdirSync(real);
    symlinkSync(real, fallback);
    expect(dataDir.findDataDir(fallback)).toBe(fallback);
  });

  it("lets the environment variable override it, for tests", () => {
    const env = join(tmp, "env");
    mkdirSync(fallback);
    mkdirSync(env);
    vi.stubEnv(dataDir.ENV_VAR, env);
    expect(dataDir.findDataDir(fallback)).toBe(env);
  });

  it("expands ~ in the environment variable", () => {
    vi.stubEnv(dataDir.ENV_VAR, "~/somewhere");
    expect(dataDir.location()).toBe(join(homedir(), "somewhere"));
  });

  it("names the place and the setup skill when data is required and missing", () => {
    expect(() => dataDir.requireDataDir(fallback)).toThrow(fallback);
    expect(() => dataDir.requireDataDir(fallback)).toThrow("setup skill");
  });

  it("joins a path inside data", () => {
    vi.stubEnv(dataDir.ENV_VAR, tmp);
    expect(dataDir.dataPath("linkedin", "ledger.json")).toBe(join(tmp, "linkedin", "ledger.json"));
  });

  it("resolves a path without needing the folder", () => {
    vi.stubEnv(dataDir.ENV_VAR, join(tmp, "missing"));
    expect(dataDir.resolve("criteria.md")).toBe(join(tmp, "missing", "criteria.md"));
  });
});

describe("the default location", () => {
  it("is data at the repo root", () => {
    expect(dataDir.DEFAULT_DATA_DIR).toBe(join(dataDir.REPO_ROOT, "data"));
    expect(dataDir.location()).toBe(dataDir.DEFAULT_DATA_DIR);
  });

  it("is git-ignored", () => {
    expect(readFileSync(join(dataDir.REPO_ROOT, ".gitignore"), "utf8").split(/\s+/)).toContain("/data");
  });
});
