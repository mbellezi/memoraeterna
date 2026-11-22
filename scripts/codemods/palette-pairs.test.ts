import { describe, expect, it } from "vitest";

import { parseRawClass, transformClassString, transformSource } from "./palette-pairs";

describe("palette-pairs codemod", () => {
  it("collapses a light class and its dark twin into the one token that flips by theme", () => {
    const result = transformClassString(
      "rounded-md border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
    );
    expect(result.output).toBe("rounded-md border border-border-strong bg-surface px-3 text-sm");
    expect(result.unknown).toEqual([]);
    expect(result.replaced).toBe(4);
  });

  it("keeps the variants of a pair and maps hover fills to the hover surface", () => {
    expect(transformClassString("hover:bg-slate-100 dark:hover:bg-slate-800").output).toBe(
      "hover:bg-surface-hover"
    );
    expect(transformClassString("focus-visible:ring-2 focus-visible:ring-cyan-500").output).toBe(
      "focus-visible:ring-2 focus-visible:ring-accent"
    );
    expect(transformClassString("bg-cyan-700 text-white hover:bg-cyan-600").output).toBe(
      "bg-accent text-accent-foreground hover:bg-accent-hover"
    );
  });

  it("maps the ink ranks, the state families and the dividers", () => {
    expect(transformClassString("text-slate-600 dark:text-slate-300").output).toBe(
      "text-secondary-foreground"
    );
    expect(transformClassString("text-slate-500").output).toBe("text-muted-foreground");
    expect(transformClassString("text-red-700 dark:text-red-300").output).toBe("text-danger");
    expect(transformClassString("text-rose-500").output).toBe("text-danger");
    expect(transformClassString("text-amber-500").output).toBe("text-warning");
    expect(transformClassString("text-emerald-700 dark:text-emerald-300").output).toBe(
      "text-success"
    );
    expect(transformClassString("divide-y divide-slate-200 dark:divide-slate-800").output).toBe(
      "divide-y divide-border"
    );
    expect(
      transformClassString("border-rose-200 text-rose-700 dark:border-rose-900 dark:text-rose-300")
        .output
    ).toBe("border-danger text-danger");
  });

  it("turns the violet accent neutral (D19) and keeps the number readable", () => {
    expect(
      transformClassString(
        "border-violet-600 bg-violet-100 text-violet-800 dark:border-violet-400 dark:bg-violet-950 dark:text-violet-200"
      ).output
    ).toBe("border-border-strong bg-soft text-secondary-foreground");
  });

  it("leaves token classes and unrelated classes alone, and a second run changes nothing", () => {
    const tokens = "grid gap-2 border-border bg-surface text-foreground hover:bg-surface-hover";
    expect(transformClassString(tokens)).toEqual({ output: tokens, replaced: 0, unknown: [] });
    const once = transformClassString("text-slate-500 border-slate-200 dark:border-slate-800");
    expect(transformClassString(once.output).output).toBe(once.output);
  });

  it("prints what it cannot map and leaves it in place", () => {
    const opacity = transformClassString("bg-cyan-500/20 text-slate-900");
    expect(opacity.unknown).toEqual([
      { token: "bg-cyan-500/20", reason: "a runtime opacity: a token has none (a design call)" }
    ]);
    expect(opacity.output).toBe("bg-cyan-500/20 text-foreground");
    const rest = transformClassString(
      "dark:bg-slate-950 shadow-black from-cyan-500 text-slate-100"
    );
    expect(rest.unknown.map((item) => item.token)).toEqual([
      "dark:bg-slate-950",
      "shadow-black",
      "from-cyan-500",
      "text-slate-100"
    ]);
    expect(rest.output).toBe("dark:bg-slate-950 shadow-black from-cyan-500 text-slate-100");
  });

  it("does not collapse a pair whose dark side is not a dark-side shade of the same role", () => {
    const result = transformClassString(
      "bg-white dark:bg-slate-100 text-cyan-700 dark:text-rose-300"
    );
    expect(result.unknown.map((item) => item.reason)).toEqual([
      "a pair the table does not know",
      "a pair the table does not know"
    ]);
    expect(result.output).toBe("bg-white dark:bg-slate-100 text-cyan-700 dark:text-rose-300");
  });

  it("reads the base after the last top-level colon", () => {
    expect(parseRawClass("md:dark:hover:text-slate-200")?.variants).toEqual([
      "md",
      "dark",
      "hover"
    ]);
    expect(parseRawClass("[&:hover]:text-slate-200")?.prop).toBe("text");
    expect(parseRawClass("bg-surface")).toBeNull();
  });

  it("rewrites classes inside a TSX source and reports unknowns with their line", () => {
    const source = [
      "export const A = () => (",
      '  <p className="text-sm text-slate-500">',
      '    {x ? `border-rose-200 dark:border-rose-900 ${y}` : "bg-cyan-500/15 text-cyan-800 dark:text-cyan-200"}',
      "  </p>",
      ");"
    ].join("\n");
    const result = transformSource(source);
    expect(result.output).toContain('className="text-sm text-muted-foreground"');
    expect(result.output).toContain("`border-danger ${y}`");
    expect(result.output).toContain("bg-cyan-500/15 text-accent");
    expect(result.unknown).toEqual([
      {
        line: 3,
        token: "bg-cyan-500/15",
        reason: "a runtime opacity: a token has none (a design call)"
      }
    ]);
  });
});
