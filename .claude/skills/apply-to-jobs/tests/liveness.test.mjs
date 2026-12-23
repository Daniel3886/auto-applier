import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The probe is pasted into the browser from SKILL.md, so the test reads it from there.
const skill = readFileSync(new URL("../SKILL.md", import.meta.url), "utf8");
const [, source] = skill.match(/filter\(\(b\) => \/(.+?)\/i\.test\(b\.innerText\)\)/);
const isApply = (label) => new RegExp(source, "i").test(label);

describe("the Phase 1 liveness probe", () => {
  it.each(["Apply", " Apply now", "Easy Apply", "Aplikuj", "Łatwe aplikowanie"])("takes %j as an apply control", (label) => {
    assert.equal(isApply(label), true);
  });

  it.each(["Save", "How to apply", "Easy returns"])("does not take %j as one", (label) => {
    assert.equal(isApply(label), false);
  });
});
