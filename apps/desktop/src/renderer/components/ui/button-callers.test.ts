import { describe, expect, it } from "vitest";

import { buttonSizes } from "./button";

// The renderer program has no Node types: the sources come through Vite's raw glob, as in the tokens-only test.
const sources = import.meta.glob<string>(["../../**/*.tsx", "!../../**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true
});

/** The opening tag of every `<Button` in a source, up to its closing `>` (braces balanced). */
function buttonTags(source: string): string[] {
  const tags: string[] = [];
  for (const match of source.matchAll(/<Button\b/gu)) {
    let depth = 0;
    let at = match.index + match[0].length;
    for (; at < source.length; at += 1) {
      const char = source[at];
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      else if (char === ">" && depth === 0 && source[at - 1] !== "=") break;
    }
    tags.push(source.slice(match.index, at + 1));
  }
  return tags;
}

// Height, min-height, a square size and the padding of a size belong to the size: in the compiled
// stylesheet the size's larger class comes last, so a caller's override never wins.
const owned = /(?<![\w:-])(?:min-h-|h-|size-|p-|px-|py-|pl-|pr-|pt-|pb-)\S*/u;

describe("Button sizes", () => {
  it("carry no conflicting min-height, height or padding between them", () => {
    for (const [name, classes] of Object.entries(buttonSizes)) {
      const names = classes.split(/\s+/u);
      expect(names.filter((token) => /^min-h-/u.test(token)).length, name).toBeLessThanOrEqual(1);
      expect(names.filter((token) => /^(?:size|h)-/u.test(token)).length, name).toBeLessThanOrEqual(
        1
      );
      // A square size has no min-height to fight its size; a text size has no fixed height.
      if (/^size-/u.test(classes)) expect(classes, name).not.toContain("min-h-");
      else expect(classes, name).not.toMatch(/(?:^|\s)(?:size|h)-/u);
      expect(names.filter((token) => /^px-/u.test(token)).length, name).toBeLessThanOrEqual(1);
    }
    expect(Object.keys(buttonSizes)).toEqual(["default", "compact", "sm", "icon", "iconSm"]);
  });
});

describe("Button callers", () => {
  it("finds the renderer's sources", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(200);
  });

  it("pass no height, min-height, size or padding class: they pick a size", () => {
    const offences: string[] = [];
    for (const [path, source] of Object.entries(sources))
      for (const tag of buttonTags(source)) {
        const className = /className=(.*)$/su.exec(tag)?.[1] ?? "";
        if (owned.test(className))
          offences.push(`${path}: ${className.replace(/\s+/gu, " ").slice(0, 90)}`);
      }
    expect(offences).toEqual([]);
  });
});
