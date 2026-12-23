import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { parse, type Program } from "../lib/cli.mts";
import { daysBetween, isoDate, midnight, mustParseIso, parseIso, plus, toIso, wallAsUtc } from "../lib/dates.mts";
import { unescapeHtml } from "../lib/html.mts";
import { HttpError, NetworkError, send } from "../lib/http.mts";
import { Float, dumps } from "../lib/json.mts";
import {
  charLength, compareText, firstChars, fixed, general, quoted, roundHalfEven, roundTo, shown, splitLines, strip,
} from "../lib/text.mts";
import { capture } from "./helpers.mts";

describe("text", () => {
  it("counts and cuts by character, not by UTF-16 unit", () => {
    expect(charLength("a😀b")).toBe(3);
    expect(firstChars("a😀b", 2)).toBe("a😀");
  });

  it("orders by code point", () => {
    expect(["\u{1f600}", "\uffee", "b", "a", "ab"].sort(compareText)).toEqual(["a", "ab", "b", "\uffee", "\u{1f600}"]);
  });

  it("strips every kind of whitespace, but not a byte order mark", () => {
    expect(strip("\u00a0\x1f a b\u2003\n")).toBe("a b");
    expect(strip("\ufeffa")).toBe("\ufeffa");
  });

  it("splits lines on any line ending and drops only the last empty one", () => {
    expect(splitLines("a\r\nb\u2028c\n\nd\n")).toEqual(["a", "b", "c", "", "d"]);
  });

  it("rounds an exact half to the even neighbour", () => {
    expect([0.5, 1.5, 2.5, 2.51].map(roundHalfEven)).toEqual([0, 2, 2, 3]);
    expect([fixed(0.0625, 3), fixed(0.1875, 3), fixed(2.5, 0), fixed(0.995, 2)]).toEqual(["0.062", "0.188", "2", "0.99"]);
    expect(roundTo(2 / 3, 3)).toBe(0.667);
  });

  it("prints a number with six significant digits", () => {
    expect([7, 2.5, 1 / 24, 0, 1234567, 0.00001].map(general)).toEqual(["7", "2.5", "0.0416667", "0", "1.23457e+06", "1e-05"]);
  });

  it("quotes values the way the messages always did", () => {
    expect(quoted("MAYBE")).toBe("'MAYBE'");
    expect(quoted("it's")).toBe('"it\'s"');
    expect(quoted("a\nb\u00a0ł")).toBe("'a\\nb\\xa0ł'");
    expect(quoted(null)).toBe("None");
    expect(shown(["REMOTE"])).toBe("['REMOTE']");
    expect(shown("text")).toBe("text");
  });
});

describe("JSON", () => {
  it("writes the layouts the files are in", () => {
    const data = { b: [1, new Float(1), new Float(0.5)], a: {}, c: undefined, ł: "é\u2028" };
    expect(dumps(data)).toBe('{"b": [1, 1.0, 0.5], "a": {}, "c": null, "ł": "é\u2028"}');
    expect(dumps({ b: 1, a: [] }, { indent: 2, sortKeys: true })).toBe('{\n  "a": [],\n  "b": 1\n}');
    expect(dumps("ł—😀", { ascii: true })).toBe('"\\u0142\\u2014\\ud83d\\ude00"');
  });

  it("orders keys as text, and keeps the order of a Map", () => {
    expect(dumps({ 9: 0, 10: 0 }, { sortKeys: true })).toBe('{"10": 0, "9": 0}');
    expect(dumps(new Map([["9", 0], ["10", 0]]))).toBe('{"9": 0, "10": 0}');
  });
});

describe("dates", () => {
  it("keeps microseconds and the offset", () => {
    for (const text of ["2026-09-10T17:18:00.123456+00:00", "2026-09-10T17:18:00+02:00", "2026-09-10T17:18:00"]) {
      expect(toIso(mustParseIso(text))).toBe(text);
    }
    expect(toIso(mustParseIso("2026-09-10T17:18:00.5Z"))).toBe("2026-09-10T17:18:00.500000+00:00");
  });

  it("refuses what is not a date", () => {
    for (const text of ["", "yesterday", "2026-02-30", "2026-13-01", "2026-01-01T25:00"]) expect(parseIso(text)).toBeNull();
  });

  it("counts calendar days in each date's own offset", () => {
    const late = mustParseIso("2026-09-10T23:59:00+00:00");
    expect(daysBetween(late, mustParseIso("2026-09-11T00:01:00+00:00"))).toBe(1);
    expect(isoDate(mustParseIso("2026-09-10T23:30:00-02:00"))).toBe("2026-09-10");
    expect(toIso(midnight(late))).toBe("2026-09-10T00:00:00+00:00");
    expect(isoDate(plus(midnight(late), -1))).toBe("2026-09-09");
    expect(toIso(wallAsUtc(mustParseIso("2026-10-01")))).toBe("2026-10-01T00:00:00+00:00");
  });
});

describe("HTML entities", () => {
  it("reads named, legacy and numeric references", () => {
    expect(unescapeHtml("R&amp;D &lt;b&gt; &ndash; &nbsp &oacute;&#322;&#x20AC; &#150;")).toBe("R&D <b> – \u00a0 ół€ –");
    expect(unescapeHtml("&notit; &unknown; AT&T &#0; &#xD800;")).toBe("¬it; &unknown; AT&T \ufffd \ufffd");
  });
});

describe("the command line", () => {
  const program: Program = {
    name: "tool.mts",
    doc: "A tool.",
    options: [{ flags: ["--dry-run"], kind: "switch" }],
    commands: [
      {
        name: "go",
        help: "goes",
        options: [
          { flags: ["-o", "--out"] },
          { flags: ["--workers"], type: "int", default: 1 },
          { flags: ["--days"], type: "float" },
          { flags: ["--name"], kind: "append" },
          { flags: ["--pages"], kind: "many" },
          { flags: ["--linkedin"], kind: "maybe", bare: "<last>" },
          { flags: ["--source"], choices: ["a", "b"] },
        ],
        positionals: [{ name: "file", count: "optional", default: "-" }],
        run: () => {},
      },
      { name: "act", help: "acts", positionals: [{ name: "ids", count: "some" }], run: () => {} },
      {
        name: "pick",
        help: "picks",
        options: [{ flags: ["--x"] }, { flags: ["--y"] }, { flags: ["--batch"], required: true }],
        oneOf: ["--x", "--y"],
        run: () => {},
      },
    ],
  };
  const args = (...argv: string[]) => parse(program, argv).args;
  const refusal = async (...argv: string[]) => {
    const { err, code } = await capture(() => void parse(program, argv));
    expect(code).toBe(2);
    return err;
  };

  it("fills defaults and reads every kind of option", () => {
    expect(args("go")).toEqual({
      dry_run: false, out: null, workers: 1, days: null, name: null, pages: null, linkedin: null, source: null, file: "-",
    });
    expect(args("--dry-run", "go", "-oX", "--workers=3", "--days", "2.5", "--name", "a", "--name", "b",
      "--pages", "p1", "c==p2", "--linkedin", "--source", "b", "in.json")).toEqual({
      dry_run: true, out: "X", workers: 3, days: 2.5, name: ["a", "b"], pages: ["p1", "c==p2"], linkedin: "<last>",
      source: "b", file: "in.json",
    });
  });

  it("gives an optional value to its flag and accepts a shortened flag", () => {
    expect(args("go", "--linkedin", "snap.json").linkedin).toBe("snap.json");
    expect(args("go", "--work", "2").workers).toBe(2);
    expect(args("act", "1", "2").ids).toEqual(["1", "2"]);
    expect(args("go", "-").file).toBe("-");
  });

  it("refuses with the reason and exit code 2", async () => {
    expect(await refusal("go", "--source", "c")).toContain("argument --source: invalid choice: 'c' (choose from a, b)");
    expect(await refusal("go", "--workers", "two")).toContain("argument --workers: invalid int value: 'two'");
    expect(await refusal("go", "--out")).toContain("argument -o/--out: expected one argument");
    expect(await refusal("go", "--pages")).toContain("argument --pages: expected at least one argument");
    expect(await refusal("go", "--nope")).toContain("unrecognized arguments: --nope");
    expect(await refusal("go", "a", "b")).toContain("unrecognized arguments: b");
    expect(await refusal("act")).toContain("the following arguments are required: ids");
    expect(await refusal("pick", "--x", "1")).toContain("the following arguments are required: --batch");
    expect(await refusal("pick", "--batch", "b")).toContain("one of the arguments --x --y is required");
    expect(await refusal("pick", "--batch", "b", "--x", "1", "--y", "2")).toContain("--y: not allowed with argument --x");
    expect(await refusal()).toContain("the following arguments are required: cmd");
    expect(await refusal("fly")).toContain("invalid choice: 'fly'");
  });

  it("prints the help and ends well", async () => {
    const { out, code } = await capture(() => void parse(program, ["go", "--help"]));
    expect(code).toBe(0);
    expect(out).toContain("usage: tool.mts go");
  });
});

describe("HTTP", () => {
  const seen: http.IncomingMessage[] = [];
  let server: http.Server;
  let other: http.Server;
  let base = "";
  let otherBase = "";
  const listen = async (handler: http.RequestListener) => {
    const s = http.createServer(handler);
    await new Promise<void>((ready) => s.listen(0, "127.0.0.1", ready));
    return { s, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}` };
  };
  beforeAll(async () => {
    ({ s: other, url: otherBase } = await listen((req, res) => {
      seen.push(req);
      res.end("elsewhere");
    }));
    ({ s: server, url: base } = await listen((req, res) => {
      seen.push(req);
      if (req.url === "/gzip") res.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync("zażółć"));
      else if (req.url === "/moved") res.writeHead(302, { location: "/gzip" }).end();
      else if (req.url === "/away") res.writeHead(302, { location: `${otherBase}/x` }).end();
      else if (req.url === "/slow") setTimeout(() => res.end(), 2000).unref();
      else res.writeHead(429, "Too Many").end("wait");
    }));
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
    other.close();
  });

  it("decompresses, follows a redirect, and sends only the headers it is given", async () => {
    seen.length = 0;
    const res = await send(`${base}/moved`, { headers: { "User-Agent": "x" } });
    expect(res.body.toString()).toBe("zażółć");
    expect(Object.keys(seen.at(-1)?.headers ?? {}).sort()).toEqual(["connection", "host", "user-agent"]);
  });

  it("never carries the session to another host", async () => {
    seen.length = 0;
    await send(`${base}/away`, { headers: { cookie: "li_at=secret", "csrf-token": "ajax:1", accept: "a" } });
    expect(seen[0]?.headers.cookie).toBe("li_at=secret");
    expect(seen[1]?.headers).toMatchObject({ accept: "a" });
    expect(seen[1]?.headers.cookie).toBeUndefined();
    expect(seen[1]?.headers["csrf-token"]).toBeUndefined();
  });

  it("tells an answer that is an error from no answer", async () => {
    const refused = await send(`${base}/no`).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpError);
    expect(refused).toMatchObject({ status: 429, message: "HTTP Error 429: Too Many" });
    await expect(send("http://127.0.0.1:1/")).rejects.toBeInstanceOf(NetworkError);
    await expect(send(`${base}/slow`, { timeoutSeconds: 0.05 })).rejects.toThrow("timed out");
  });
});
