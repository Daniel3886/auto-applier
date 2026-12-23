import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { compareText } from "./text.mts";

/** A number that is written with a fraction even when it is whole: 1 -> `1.0`. */
export class Float {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}

type DumpOptions = { indent?: number; ascii?: boolean; sortKeys?: boolean };

/**
 * JSON in the layout every file here already has, so a rewritten file (the ledger
 * above all) differs only where its data does: one line has a space after `,` and
 * `:`, `sortKeys` orders by text, and an absent value is written as null.
 * Accepts a Map where key order matters: a plain object moves integer-like keys
 * (LinkedIn job ids) to the front.
 */
export function dumps(value: unknown, options: DumpOptions = {}): string {
  const { indent, ascii = false, sortKeys = false } = options;

  const text = (s: string) => {
    const json = JSON.stringify(s);
    return ascii
      ? json.replace(/[\x7f-\uffff]/g, (c) => (c === "\x7f" ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`))
      : json;
  };

  const block = (open: string, close: string, parts: string[], depth: number) => {
    if (!parts.length) return open + close;
    if (indent === undefined) return open + parts.join(", ") + close;
    const pad = " ".repeat(indent * (depth + 1));
    return `${open}\n${pad}${parts.join(`,\n${pad}`)}\n${" ".repeat(indent * depth)}${close}`;
  };

  const write = (v: unknown, depth: number): string => {
    if (v === null || v === undefined) return "null";
    if (typeof v === "string") return text(v);
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (v instanceof Float) return Number.isInteger(v.value) ? `${v.value}.0` : String(v.value);
    if (Array.isArray(v)) return block("[", "]", v.map((item) => write(item, depth + 1)), depth);
    const entries: [string, unknown][] = v instanceof Map ? [...v] : Object.entries(v as object);
    if (sortKeys) entries.sort(([a], [b]) => compareText(a, b));
    return block("{", "}", entries.map(([k, item]) => `${text(k)}: ${write(item, depth + 1)}`), depth);
  };

  return write(value, 0);
}

/** A text file with any line ending read as `\n`. */
export const readText = (path: string | number): string =>
  readFileSync(path, "utf8").replace(/\r\n?/g, "\n");

export const readJson = <T,>(path: string | number): T => JSON.parse(readFileSync(path, "utf8")) as T;

/** Write through a temp file, so an interrupted write never leaves half a file. */
export function writeJsonAtomic(path: string, data: unknown, options: DumpOptions = {}): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${dumps(data, { indent: 2, ...options })}\n`);
  renameSync(tmp, path);
}

/** A field a record cannot go without: writing "undefined" in its place would corrupt the output. */
export function required<T extends object, K extends keyof T>(record: T, key: K): NonNullable<T[K]> {
  const value = record[key];
  if (value === undefined || value === null) throw new Error(`a record has no '${String(key)}': ${dumps(record).slice(0, 200)}`);
  return value as NonNullable<T[K]>;
}

export const has = (record: object, key: string): boolean => Object.hasOwn(record, key);
