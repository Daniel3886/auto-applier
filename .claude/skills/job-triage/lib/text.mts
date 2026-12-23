/**
 * Text and number helpers for output the agent and the data repo already hold.
 *
 * The first version of these scripts was Python, and its files (ledger, batches,
 * snapshots) and messages are still read and compared. Where JavaScript counts,
 * rounds, prints or matches differently, the rule of that version is kept here.
 */

/** Whitespace as a character class body: JS `\s` lacks \x1c-\x1f and \x85, and adds \ufeff. */
export const SPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
/** A word character that knows Polish and Cyrillic letters; use with the `u` flag. */
export const WORD = "[\\p{L}\\p{N}_]";
/** `\b` before a word character, and `\b` after one, for the same alphabet. */
export const WORD_START = `(?<!${WORD})`;
export const WORD_END = `(?!${WORD})`;

const SPACES = new RegExp(`[${SPACE}]+`, "g");
const LEADING = new RegExp(`^[${SPACE}]+`);
const TRAILING = new RegExp(`[${SPACE}]+$`);

export const lstrip = (text: string): string => text.replace(LEADING, "");
export const strip = (text: string): string => lstrip(text).replace(TRAILING, "");
export const collapseSpaces = (text: string): string => text.replace(SPACES, " ");
export const words = (text: string): string[] => text.split(SPACES).filter(Boolean);

export function stripChars(text: string, chars: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && chars.includes(text.charAt(start))) start++;
  while (end > start && chars.includes(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Length and slicing in code points, so an emoji is one character and is never cut in half. */
export function charLength(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

export function firstChars(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return Array.from(text).slice(0, limit).join("");
}

/** Order by code point; `<` on strings orders by UTF-16 unit. */
export function compareText(a: string, b: string): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    if (a.charCodeAt(i) !== b.charCodeAt(i)) {
      const isTrailing = i > 0 && (a.charCodeAt(i) & 0xfc00) === 0xdc00 && (b.charCodeAt(i) & 0xfc00) === 0xdc00;
      const at = isTrailing ? i - 1 : i;
      return (a.codePointAt(at) ?? 0) - (b.codePointAt(at) ?? 0);
    }
  }
  return a.length - b.length;
}

export const sortedText = (values: Iterable<string>): string[] => [...values].sort(compareText);

/** Half goes to the even neighbour: 0.5 -> 0, 1.5 -> 2, 2.5 -> 2. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  if (value - floor !== 0.5) return Math.round(value);
  return floor % 2 === 0 ? floor : floor + 1;
}

/** `toFixed`, except that an exact tie goes to the even digit (0.0625 -> "0.062"). */
export function fixed(value: number, digits: number): string {
  const scaled = value * 10 ** digits;
  const isExactTie = Number.isInteger(value * 2 ** (digits + 1)) && Math.abs(scaled % 1) === 0.5;
  return (isExactTie ? roundHalfEven(scaled) / 10 ** digits : value).toFixed(digits);
}

export const roundTo = (value: number, digits: number): number => Number(fixed(value, digits));

/** Six significant digits with no trailing zeros: 7 -> "7", 2.5 -> "2.5". */
export function general(value: number): string {
  if (value === 0 || !Number.isFinite(value)) return String(value);
  const [mantissa = "", exponentText = "0"] = value.toExponential(5).split("e");
  const exponent = Number(exponentText);
  const trim = (digits: string) => (digits.includes(".") ? digits.replace(/\.?0+$/, "") : digits);
  if (exponent < -4 || exponent >= 6) {
    const sign = exponent < 0 ? "-" : "+";
    return `${trim(mantissa)}e${sign}${String(Math.abs(exponent)).padStart(2, "0")}`;
  }
  return trim(value.toFixed(5 - exponent));
}

const ESCAPES: Record<string, string> = { "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/** A value as it is quoted in messages: 'text', None, True, ['a', 'b']. */
export function quoted(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "string") {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    let out = "";
    for (const ch of value) {
      if (ch === quote) out += `\\${ch}`;
      else if (ESCAPES[ch]) out += ESCAPES[ch];
      else if (ch !== " " && /[\p{C}\p{Z}]/u.test(ch)) {
        const code = ch.codePointAt(0) ?? 0;
        const hex = code.toString(16);
        out += code < 0x100 ? `\\x${hex.padStart(2, "0")}`
          : code < 0x10000 ? `\\u${hex.padStart(4, "0")}` : `\\U${hex.padStart(8, "0")}`;
      } else out += ch;
    }
    return quote + out + quote;
  }
  if (Array.isArray(value)) return `[${value.map(quoted).join(", ")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value).map(([k, v]) => `${quoted(k)}: ${quoted(v)}`).join(", ")}}`;
  }
  return String(value);
}

/** A value inside a sentence: text as it is, anything else as `quoted` shows it. */
export const shown = (value: unknown): string => (typeof value === "string" ? value : quoted(value));
