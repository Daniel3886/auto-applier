/**
 * Timestamps with microseconds and a kept offset, as the ledger and the checkpoints
 * hold them (`2026-09-10T17:18:00.123456+00:00`). `Date` would drop both and print `Z`.
 */

export type DateTime = {
  /** Microseconds since the epoch; for a timestamp with no offset, of its wall time read as UTC. */
  us: number;
  offsetSeconds: number | null;
};

export const SECOND = 1_000_000;
export const DAY = 86_400 * SECOND;

export const now = (): DateTime => ({ us: Date.now() * 1000, offsetSeconds: 0 });
export const nowIso = (): string => toIso(now());

const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:.(\d\d)(?::(\d\d)(?::(\d\d)(?:[.,](\d+))?)?)?(Z|[+-]\d\d:?\d\d(?::?\d\d)?)?)?$/su;

/** null for anything that is not an ISO date or timestamp. */
export function parseIso(text: string): DateTime | null {
  const m = ISO.exec(text);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0)) as
    [number, number, number, number, number, number];
  if (hour > 23 || minute > 59 || second > 59) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(ms);
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const wall = ms * 1000 + Number((m[7] ?? "").slice(0, 6).padEnd(6, "0"));
  const zone = m[8];
  if (!zone) return { us: wall, offsetSeconds: null };
  const digits = zone.replace(/\D/g, "").padEnd(6, "0");
  const size = Number(digits.slice(0, 2)) * 3600 + Number(digits.slice(2, 4)) * 60 + Number(digits.slice(4, 6));
  const offsetSeconds = zone.startsWith("-") ? -size : size;
  return { us: wall - offsetSeconds * SECOND, offsetSeconds };
}

export function mustParseIso(text: string): DateTime {
  const parsed = parseIso(text);
  if (!parsed) throw new Error(`Invalid isoformat string: '${text}'`);
  return parsed;
}

const wallTime = (t: DateTime): number => t.us + (t.offsetSeconds ?? 0) * SECOND;

/** The same wall time, taken as UTC. */
export const wallAsUtc = (t: DateTime): DateTime => ({ us: wallTime(t), offsetSeconds: 0 });
export const plus = (t: DateTime, us: number): DateTime => ({ ...t, us: t.us + us });
export const midnight = (t: DateTime): DateTime => plus(t, -(((wallTime(t) % DAY) + DAY) % DAY));
/** Whole calendar days between two dates, each in its own offset. */
export const daysBetween = (from: DateTime, to: DateTime): number =>
  Math.floor(wallTime(to) / DAY) - Math.floor(wallTime(from) / DAY);

const wallText = (t: DateTime): string => new Date(Math.floor(wallTime(t) / 1000)).toISOString();
export const isoDate = (t: DateTime): string => wallText(t).slice(0, 10);

export function toIso(t: DateTime): string {
  const micros = ((wallTime(t) % SECOND) + SECOND) % SECOND;
  let out = wallText(t).slice(0, 19);
  if (micros) out += `.${String(micros).padStart(6, "0")}`;
  if (t.offsetSeconds === null) return out;
  const size = Math.abs(t.offsetSeconds);
  const pad = (n: number) => String(n).padStart(2, "0");
  out += `${t.offsetSeconds < 0 ? "-" : "+"}${pad(Math.floor(size / 3600))}:${pad(Math.floor(size / 60) % 60)}`;
  return size % 60 ? `${out}:${pad(size % 60)}` : out;
}

/** The local calendar date, for file names. */
export function localDate(date = new Date()): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
