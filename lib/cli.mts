import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { quoted } from "./text.mts";

/** Ends the command: a number is the exit code, a text goes to stderr with exit code 1. */
export class Exit extends Error {
  override name = "Exit";
  readonly code: number | string;
  constructor(code: number | string) {
    super(String(code));
    this.code = code;
  }
}

export function exit(code: number | string): never {
  throw new Exit(code);
}

export const print = (text: string): void => void process.stdout.write(`${text}\n`);
export const log = (text: string): void => void process.stderr.write(text);

type ValueType = "text" | "int" | "float";

export type Option = {
  flags: string[];
  /** once: one value. append: one value, repeatable. many: one or more values.
   *  maybe: a value, or `bare` when the flag stands alone. switch: no value. */
  kind?: "once" | "append" | "many" | "maybe" | "switch";
  type?: ValueType;
  choices?: readonly string[];
  required?: boolean;
  default?: unknown;
  bare?: string;
  help?: string;
  hidden?: boolean;
};

export type Positional = {
  name: string;
  count: "one" | "optional" | "any" | "some";
  default?: unknown;
  help?: string;
};

export type Command<A = never> = {
  name: string;
  help: string;
  options?: Option[];
  positionals?: Positional[];
  /** Exactly one of these flags must be given. */
  oneOf?: string[];
  run: (args: A) => void | Promise<void>;
};

export type Program = { name: string; doc: string; options?: Option[]; commands: Command[] };
export type Parsed = Record<string, unknown>;

/** Type-check a command's arguments where it is declared; the parser fills them from its options. */
export const command = <A,>(spec: Command<A>): Command => spec as unknown as Command;

const destOf = (option: Option): string =>
  (option.flags.find((f) => f.startsWith("--")) ?? option.flags[0] ?? "").replace(/^-+/, "").replaceAll("-", "_");
const labelOf = (option: Option): string => option.flags.join("/");

function optionUsage(option: Option): string {
  const flag = option.flags[0] ?? "";
  const value = option.choices ? `{${option.choices.join(",")}}` : destOf(option).toUpperCase();
  const text = {
    once: `${flag} ${value}`,
    append: `${flag} ${value}`,
    many: `${flag} ${value} [${value} ...]`,
    maybe: `${flag} [${value}]`,
    switch: flag,
  }[option.kind ?? "once"];
  return option.required ? text : `[${text}]`;
}

const positionalUsage = ({ name, count }: Positional): string =>
  ({ one: name, optional: `[${name}]`, any: `[${name} ...]`, some: `${name} [${name} ...]` })[count];

function convert(option: Option, text: string, fail: (message: string) => never): unknown {
  const type = option.type ?? "text";
  if (type !== "text") {
    const digits = text.trim().replace(/(?<=\d)_(?=\d)/g, "");
    const pattern = type === "int" ? /^[+-]?\d+$/ : /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
    if (!pattern.test(digits)) fail(`argument ${labelOf(option)}: invalid ${type} value: ${quoted(text)}`);
    return Number(digits);
  }
  if (option.choices && !option.choices.includes(text)) {
    fail(`argument ${labelOf(option)}: invalid choice: ${quoted(text)} (choose from ${option.choices.join(", ")})`);
  }
  return text;
}

type Scope = { prog: string; usage: string; help: () => string; options: Option[] };

/** Reads one level of the command line. With `stopAtPositional`, returns at the first one. */
function readLevel(argv: string[], scope: Scope, stopAtPositional: boolean) {
  const values: Parsed = {};
  const given = new Set<Option>();
  const positionals: string[] = [];
  const unknown: string[] = [];
  const fail = (message: string): never => {
    log(`${scope.usage}\n${scope.prog}: error: ${message}\n`);
    return exit(2);
  };
  for (const option of scope.options) {
    values[destOf(option)] = option.default ?? (option.kind === "switch" ? false : null);
  }

  const isFlag = (arg: string) =>
    arg.startsWith("-") && arg !== "-" && !/^-\d+$|^-\d*\.\d+$/.test(arg) && !arg.includes(" ");
  const findOption = (flag: string): Option | undefined => {
    const exact = scope.options.find((o) => o.flags.includes(flag));
    if (exact || !flag.startsWith("--")) return exact;
    const matches = scope.options.filter((o) => o.flags.some((f) => f.startsWith(flag)));
    if (matches.length > 1) {
      fail(`ambiguous option: ${flag} could match ${matches.flatMap((o) => o.flags.filter((f) => f.startsWith(flag))).join(", ")}`);
    }
    return matches[0];
  };

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i++] ?? "";
    if (arg === "--") {
      positionals.push(...argv.slice(i));
      break;
    }
    if (!isFlag(arg)) {
      if (stopAtPositional) return { values, given, positionals: [arg], unknown, rest: argv.slice(i), fail };
      positionals.push(arg);
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      print(scope.help());
      exit(0);
    }
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    let flag = equals < 0 ? arg : arg.slice(0, equals);
    let inline = equals < 0 ? undefined : arg.slice(equals + 1);
    if (!arg.startsWith("--") && arg.length > 2) {
      flag = arg.slice(0, 2);
      inline = arg.slice(2).replace(/^=/, "");
    }
    const option = findOption(flag);
    if (!option) {
      unknown.push(arg);
      continue;
    }
    given.add(option);
    const dest = destOf(option);
    const kind = option.kind ?? "once";
    if (kind === "switch") {
      if (inline !== undefined) fail(`argument ${labelOf(option)}: ignored explicit argument ${quoted(inline)}`);
      values[dest] = true;
      continue;
    }
    const taken: string[] = inline === undefined ? [] : [inline];
    if (inline === undefined) {
      const limit = kind === "many" ? Infinity : 1;
      while (taken.length < limit && i < argv.length && !isFlag(argv[i] ?? "")) taken.push(argv[i++] ?? "");
    }
    if (!taken.length && kind !== "maybe") {
      fail(`argument ${labelOf(option)}: expected ${kind === "many" ? "at least one argument" : "one argument"}`);
    }
    const converted = taken.map((text) => convert(option, text, fail));
    if (kind === "many") values[dest] = converted;
    else if (kind === "append") values[dest] = [...((values[dest] as unknown[] | null) ?? []), ...converted];
    else values[dest] = converted.length ? converted[0] : option.bare;
  }
  return { values, given, positionals, unknown, rest: [] as string[], fail };
}

function describeOptions(options: Option[]): string[] {
  return options.filter((o) => !o.hidden).map((o) => `  ${optionUsage({ ...o, required: true })}\n      ${o.help ?? ""}`.trimEnd());
}

export function parse(program: Program, argv: string[]): { command: Command; args: Parsed } {
  const names = program.commands.map((c) => c.name).join(",");
  const top = ["usage:", program.name, "[-h]", ...(program.options ?? []).map(optionUsage), `{${names}}`, "..."].join(" ");
  const outer = readLevel(argv, {
    prog: program.name,
    usage: top,
    options: program.options ?? [],
    help: () => [top, "", program.doc, "", "commands:",
      ...program.commands.map((c) => `  ${c.name}\n      ${c.help}`),
      ...(program.options ? ["", "options:", ...describeOptions(program.options)] : [])].join("\n"),
  }, true);
  const name = outer.positionals[0];
  if (name === undefined) {
    if (outer.unknown.length) outer.fail(`unrecognized arguments: ${outer.unknown.join(" ")}`);
    outer.fail("the following arguments are required: cmd");
  }
  const spec = program.commands.find((c) => c.name === name);
  if (!spec) {
    return outer.fail(`argument cmd: invalid choice: ${quoted(name)} (choose from ${program.commands.map((c) => c.name).join(", ")})`);
  }

  const options = spec.options ?? [];
  const positionals = spec.positionals ?? [];
  const prog = `${program.name} ${spec.name}`;
  const usage = ["usage:", prog, "[-h]", ...options.filter((o) => !o.hidden).map(optionUsage),
    ...positionals.map(positionalUsage)].join(" ");
  const inner = readLevel(outer.rest, {
    prog,
    usage,
    options,
    help: () => [usage, "", spec.help,
      ...(positionals.length ? ["", "arguments:", ...positionals.map((p) => `  ${p.name}\n      ${p.help ?? ""}`.trimEnd())] : []),
      ...(options.length ? ["", "options:", ...describeOptions(options)] : [])].join("\n"),
  }, false);

  const args: Parsed = { ...outer.values, ...inner.values };
  const left = [...inner.positionals];
  const missing = options.filter((o) => o.required && !inner.given.has(o)).map(labelOf);
  for (const p of positionals) {
    if (p.count === "any" || p.count === "some") {
      args[p.name] = left.splice(0);
      if (p.count === "some" && !(args[p.name] as string[]).length) missing.push(p.name);
    } else {
      const value = left.shift();
      if (value === undefined && p.count === "one") missing.push(p.name);
      args[p.name] = value ?? p.default ?? null;
    }
  }
  if (missing.length) inner.fail(`the following arguments are required: ${missing.join(", ")}`);
  if (spec.oneOf) {
    const chosen = options.filter((o) => inner.given.has(o) && o.flags.some((f) => spec.oneOf?.includes(f)));
    if (!chosen.length) inner.fail(`one of the arguments ${spec.oneOf.join(" ")} is required`);
    const [first, second] = chosen;
    if (first && second) inner.fail(`argument ${labelOf(second)}: not allowed with argument ${labelOf(first)}`);
  }
  const extra = [...outer.unknown, ...inner.unknown, ...left];
  if (extra.length) {
    log(`${top}\n${program.name}: error: unrecognized arguments: ${extra.join(" ")}\n`);
    exit(2);
  }
  return { command: spec, args };
}

export async function runProgram(program: Program, argv: string[]): Promise<void> {
  const { command: spec, args } = parse(program, argv);
  await (spec.run as (args: Parsed) => void | Promise<void>)(args);
}

/** The exit code a failure ends the process with, after its message is on stderr. */
function report(error: unknown): number {
  if (error instanceof Exit) {
    if (typeof error.code === "number") return error.code;
    log(`${error.code}\n`);
    return 1;
  }
  log(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  return 1;
}

/** Runs `main` when this file is the script Node was started with, also through a symlink. */
export function runIfMain(moduleUrl: string, main: (argv: string[]) => Promise<void>): void {
  const script = process.argv[1];
  if (!script || realpathSync(script) !== fileURLToPath(moduleUrl)) return;
  void main(process.argv.slice(2)).then(() => 0, report).then((code) => {
    // Both streams are drained first: a pipe is written asynchronously on macOS.
    process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
  });
}

