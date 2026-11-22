import { describe, expect, it } from "vitest";

// The renderer program has no Node types: the sources come through Vite's raw glob, as in the button callers test.
const sources = import.meta.glob<string>(
  ["../../**/*.tsx", "../../**/*.ts", "!../../**/*.test.*"],
  {
    query: "?raw",
    import: "default",
    eager: true
  }
);

/**
 * In this build `.outline-none` sets `--tw-outline-style: none` and `.outline-2` reads it back, so on
 * one element `outline-none` cancels a `focus-visible:outline-2` and the ring never draws (F6
 * FOCUS-EDGE). A ring on an element that also says `outline-none` names its own style
 * (`focus-visible:outline-solid`) or, better, is the shared `focus-ring` class of `styles.css`.
 */

/** The string literals of a source, with the offset of each (quotes, apostrophes and template text). */
function literals(source: string): { start: number; text: string }[] {
  const found: { start: number; text: string }[] = [];
  const pattern = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/gu;
  for (const match of source.matchAll(pattern))
    found.push({ start: match.index, text: match[1] ?? match[2] ?? match[3] ?? "" });
  return found;
}

/** The `[start, end)` span of every `cn(...)` call: its strings are the classes of one element. */
function cnCalls(source: string): [number, number][] {
  const spans: [number, number][] = [];
  for (const match of source.matchAll(/\bcn\(/gu)) {
    let depth = 1;
    let at = match.index + match[0].length;
    for (; at < source.length && depth > 0; at += 1) {
      const char = source[at];
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
    }
    spans.push([match.index, at]);
  }
  return spans;
}

/** The class strings of one element: every string of a `cn(...)` call together, or a lone string. */
function classGroups(source: string): string[] {
  const calls = cnCalls(source);
  const groups = new Map<string, string[]>();
  for (const literal of literals(source)) {
    const call = calls.filter(([from, to]) => literal.start >= from && literal.start < to).at(-1);
    const key = call ? `call:${call[0]}` : `lone:${literal.start}`;
    groups.set(key, [...(groups.get(key) ?? []), literal.text]);
  }
  return [...groups.values()].map((texts) => texts.join(" "));
}

const bareOutlineNone = /(?<![\w:-])outline-none(?![\w-])/u;
const ringWidth = /(?<![\w-])(?:focus-visible|focus-within|focus):-?outline-(?:\d|\[)/u;
const ringStyle = /(?<![\w-])(?:focus-visible|focus-within|focus):outline-(?:solid|dashed|double)/u;

/** Whether one element's classes carry a ring width that its own `outline-none` cancels. */
function hasDeadRing(classes: string): boolean {
  return bareOutlineNone.test(classes) && ringWidth.test(classes) && !ringStyle.test(classes);
}

describe("focus rings", () => {
  it("finds the renderer's sources", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(300);
  });

  it("flags a ring an `outline-none` cancels, and passes the working forms", () => {
    expect(hasDeadRing("outline-none focus-visible:outline-2 focus-visible:outline-accent")).toBe(
      true
    );
    expect(hasDeadRing("outline-none focus-within:outline-2 focus-within:outline-accent")).toBe(
      true
    );
    expect(hasDeadRing("outline-none focus-visible:outline-2 focus-visible:outline-solid")).toBe(
      false
    );
    expect(hasDeadRing("outline-none focus-ring")).toBe(false);
    expect(hasDeadRing("focus-visible:outline-2 focus-visible:outline-accent")).toBe(false);
    expect(hasDeadRing("focus-visible:outline-none focus:outline-none")).toBe(false);
  });

  it("is never cancelled by an `outline-none` on the same element", () => {
    const offences: string[] = [];
    for (const [path, source] of Object.entries(sources))
      for (const classes of classGroups(source))
        if (hasDeadRing(classes))
          offences.push(`${path.replace("../../", "")}: ${classes.slice(0, 140)}`);
    expect(offences).toEqual([]);
  });
});
