import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { INPUTS, MOCKS, spacedJson, stale } from "../evals/build-mocks.mts";

describe("eval mocks", () => {
  it("match the fixtures", () => {
    expect(
      stale(),
      "eval mocks differ from fixtures/persona/inputs; run node evals/build-mocks.mts",
    ).toEqual([]);
  });

  it("every onetap fixture feeds a mock", () => {
    const used = new Set(MOCKS.values());
    const unused = readdirSync(INPUTS).filter((name) => name.startsWith("onetap-") && !used.has(name));
    expect(unused).toEqual([]);
  });

  it("are written with a space after each separator, never inside a string", () => {
    expect(spacedJson({ a: [1, null, "x,y:z"], "ż": {}, b: [] })).toBe('{"a": [1, null, "x,y:z"], "ż": {}, "b": []}');
  });
});
