import { readFileSync } from "node:fs";

/** The HTML5 table, with the legacy names that work without a semicolon (`&amp`, `&nbsp`). */
const ENTITIES = new Map<string, string>(Object.entries(
  JSON.parse(readFileSync(new URL("./html-entities.json", import.meta.url), "utf8")) as Record<string, string>,
));

// Numeric references to 0x80-0x9f mean windows-1252, as browsers read them.
const WINDOWS_1252 = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
];

function numeric(code: number): string {
  if (code === 0) return "\ufffd";
  if (code === 0x0d) return "\r";
  if (code >= 0x80 && code <= 0x9f) return String.fromCodePoint(WINDOWS_1252[code - 0x80] ?? code);
  if ((code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff) return "\ufffd";
  const isInvalid = (code >= 0x1 && code <= 0x8) || code === 0xb || (code >= 0xe && code <= 0x1f)
    || code === 0x7f || (code >= 0xfdd0 && code <= 0xfdef) || (code & 0xfffe) === 0xfffe;
  return isInvalid ? "" : String.fromCodePoint(code);
}

export function unescapeHtml(text: string): string {
  return text.replace(/&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/gu, (whole, ref: string) => {
    if (ref.startsWith("#")) {
      const digits = ref.slice(1).replace(/;$/, "");
      return numeric(/^[xX]/.test(digits) ? Number.parseInt(digits.slice(1), 16) : Number.parseInt(digits, 10));
    }
    const exact = ENTITIES.get(ref);
    if (exact !== undefined) return exact;
    for (let end = ref.length - 1; end > 1; end--) {
      const known = ENTITIES.get(ref.slice(0, end));
      if (known !== undefined) return known + ref.slice(end);
    }
    return whole;
  });
}
