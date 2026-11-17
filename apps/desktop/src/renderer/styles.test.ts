import { describe, expect, it } from "vitest";

// Vitest hands CSS to a test as an empty module, so the stylesheet is read from the disk.
const { readFileSync } = (
  globalThis as unknown as {
    process: {
      getBuiltinModule(id: "node:fs"): { readFileSync(path: URL, encoding: "utf8"): string };
    };
  }
).process.getBuiltinModule("node:fs");
const stylesheet = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

const read = (files: Record<string, string>) => Object.entries(files);
const sources = read(
  import.meta.glob<string>(["./**/*.ts", "./**/*.tsx", "!./**/*.test.*", "!./**/node_modules/**"], {
    query: "?raw",
    import: "default",
    eager: true
  })
);

describe("scrollbars", () => {
  it("are thin on a transparent track with a token thumb, set once for every element", () => {
    const css = stylesheet;
    const base = css.slice(css.indexOf("@layer base"), css.indexOf("@layer components"));
    const universal = /\*\s*\{([^}]*)\}/u.exec(base)?.[1] ?? "";
    expect(universal).toContain("scrollbar-width: thin;");
    expect(universal).toContain("scrollbar-color: var(--border-strong) transparent;");
  });

  it("are not coloured by a component of its own", () => {
    expect(sources.length).toBeGreaterThan(100);
    const local = sources
      .filter(([, text]) => text.includes("scrollbar-color"))
      .map(([path]) => path);
    expect(local).toEqual([]);
  });
});
