/**
 * The bar parser of the KPI report (spec 3.8, T193): the one function that turns a bar string such
 * as `<=10`, `>=80%` or `4..9` into data and judges a value against it. Every reader of a bar (the
 * report's own lines, the run record, the verdict) goes through `parseBar` and `evaluateBar`; no
 * other module splits a bar on its own.
 *
 * Forms (spaces are free, the comparison signs may be written `≤`, `≥`, `<=` or `>=`):
 *   `<=10`  `≤10:00`  `<4.5`  `>=80%`  `≥ 27`  `>0`   a limit, inclusive or not
 *   `=0`    `0`                                         exactly that value
 *   `4..9`  `4-9`  `4 to 9`  `75..90%`                  a range, both ends inclusive
 *   `pass`                                              the value is 1 (a drill that passed)
 *   `reported`  `—`  `-`  an empty string               no bar: the value is reported, never judged
 * A `%` after the number says the bar is in percent points: the value it judges must be too (the
 * report's `percent` unit). `mm:ss` is read as minutes (`10:00` is 10).
 */

export type Comparison = "<=" | "<" | ">=" | ">" | "=";

export type Bar =
  | { readonly kind: "none" }
  | { readonly kind: "pass" }
  | {
      readonly kind: "compare";
      readonly op: Comparison;
      readonly limit: number;
      readonly percent: boolean;
    }
  | {
      readonly kind: "range";
      readonly min: number;
      readonly max: number;
      readonly percent: boolean;
    };

/** Tolerance of a comparison: the figures are rounded, so the bar's own value is within it. */
const epsilon = 1e-9;

const number = String.raw`\d+(?:\.\d+)?(?::\d{2})?`;
const comparePattern = new RegExp(String.raw`^(<=|>=|<|>|=|==)?\s*(${number})\s*(%)?$`, "u");
const rangePattern = new RegExp(
  String.raw`^(${number})\s*(?:\.\.|–|-|to)\s*(${number})\s*(%)?$`,
  "u"
);

const noneWords = new Set(["", "reported", "none", "-", "—", "–", "n/a"]);

function numeric(text: string): number {
  if (text.includes(":")) {
    const [minutes = "0", seconds = "0"] = text.split(":");
    return Number(minutes) + Number(seconds) / 60;
  }
  return Number(text);
}

/** Throws a `RangeError` naming the text when it is not one of the forms above. */
export function parseBar(text: string): Bar {
  const normal = text.trim().replaceAll("≤", "<=").replaceAll("≥", ">=").replaceAll(/\s+/gu, " ");
  const lower = normal.toLowerCase();
  if (noneWords.has(lower)) return { kind: "none" };
  if (lower === "pass") return { kind: "pass" };
  const range = rangePattern.exec(normal);
  if (range) {
    const min = numeric(range[1] as string);
    const max = numeric(range[2] as string);
    if (min > max) throw new RangeError(`Not a bar: "${text}" (the range runs backwards)`);
    return { kind: "range", min, max, percent: range[3] === "%" };
  }
  const compare = comparePattern.exec(normal);
  if (compare) {
    const sign = compare[1];
    const op: Comparison = sign === undefined || sign === "==" ? "=" : (sign as Comparison);
    return {
      kind: "compare",
      op,
      limit: numeric(compare[2] as string),
      percent: compare[3] === "%"
    };
  }
  throw new RangeError(`Not a bar: "${text}"`);
}

/** The canonical text of a bar: what a report line stores, and `parseBar` reads back unchanged. */
export function formatBar(bar: Bar): string {
  switch (bar.kind) {
    case "none":
      return "reported";
    case "pass":
      return "pass";
    case "compare":
      return `${bar.op}${bar.limit}${bar.percent ? "%" : ""}`;
    case "range":
      return `${bar.min}..${bar.max}${bar.percent ? "%" : ""}`;
  }
}

/** Whether the bar is in percent points (the value judged against it must be in percent). */
export function barIsPercent(bar: Bar): boolean {
  return (bar.kind === "compare" || bar.kind === "range") && bar.percent;
}

/** True when the value is within the bar, false when not; null when the bar judges nothing. */
export function evaluateBar(bar: Bar, value: number): boolean | null {
  switch (bar.kind) {
    case "none":
      return null;
    case "pass":
      return Math.abs(value - 1) <= epsilon;
    case "range":
      return value >= bar.min - epsilon && value <= bar.max + epsilon;
    case "compare":
      switch (bar.op) {
        case "<=":
          return value <= bar.limit + epsilon;
        case "<":
          return value < bar.limit - epsilon;
        case ">=":
          return value >= bar.limit - epsilon;
        case ">":
          return value > bar.limit + epsilon;
        case "=":
          return Math.abs(value - bar.limit) <= epsilon;
      }
  }
}
