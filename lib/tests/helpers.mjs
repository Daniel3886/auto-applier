import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const LIB = resolve(HERE, "..");
const FIXTURES = resolve(HERE, "../../fixtures/test-profile");

/** A data/ folder with the fake person. A script is looked up in `scripts`, then in lib/. */
export function makeDataDir(scripts = LIB) {
  const dir = mkdtempSync(join(tmpdir(), "applier-data-"));
  copyFileSync(join(FIXTURES, "profile.test.json"), join(dir, "profile.json"));
  copyFileSync(join(FIXTURES, "apply-config.test.json"), join(dir, "apply-config.json"));
  const locate = (script) => {
    if (isAbsolute(script)) return script;
    const own = join(scripts, script);
    return existsSync(own) ? own : join(LIB, script);
  };
  return {
    dir,
    run: (script, ...args) =>
      spawnSync(process.execPath, [locate(script), ...args], {
        env: { ...process.env, APPLIER_DATA_DIR: dir },
        encoding: "utf8",
      }),
    read: (name) => JSON.parse(readFileSync(join(dir, name), "utf8")),
    write: (name, value) => writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value)),
    path: (name) => join(dir, name),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
