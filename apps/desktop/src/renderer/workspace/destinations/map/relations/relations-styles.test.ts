import { describe, expect, it } from "vitest";

const sources = import.meta.glob<string>(
  ["./RelationsTable.tsx", "./lens-controls.tsx", "./table-model.ts"],
  { query: "?raw", import: "default", eager: true }
);

/** Everything the branch scope draws with, so no raw colour or opacity enters through a new file. */
const all = import.meta.glob<string>(
  [
    "./RelationsTable.tsx",
    "./lens-controls.tsx",
    "./table-model.ts",
    "./RelationsCanvas.tsx",
    "./RelationsLens.tsx",
    "./BranchReadout.tsx",
    "./branch-key.tsx",
    "./branch-labels.ts",
    "./branch-words.ts",
    "./branch-sigma.ts"
  ],
  { query: "?raw", import: "default", eager: true }
);

describe("the relations table and its controls", () => {
  it("use tokens only: no raw palette class, hex colour, rgba or arbitrary font size", () => {
    expect(Object.keys(all)).toHaveLength(10);
    for (const [file, source] of Object.entries(all)) {
      expect(source, file).not.toMatch(
        /\b(slate|gray|zinc|cyan|violet|amber|rose|red|green|blue|emerald|sky)-\d{2,3}\b/u
      );
      expect(source, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/u);
      expect(source, file).not.toMatch(/rgba?\(/u);
      expect(source, file).not.toMatch(/text-\[/u);
    }
  });

  it("have no runtime opacity: no alpha, no blend, no translucent utility on a mark (D6)", () => {
    for (const [file, source] of Object.entries(all)) {
      // Comments blanked: a file may say "opacity" in words, never in code.
      const code = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/\/\/.*$/gmu, "");
      expect(code, file).not.toMatch(/globalAlpha|blendGraphColor|color-mix\(|opacity/iu);
      expect(code, file).not.toMatch(/\b(?:bg|text|border|fill|stroke)-[a-z-]+\/\d/u);
    }
  });

  it("keep every line within the quality ratchet's 200 characters", () => {
    for (const [file, source] of Object.entries(all)) {
      for (const line of source.split("\n"))
        expect(line.length, `${file}: ${line.slice(0, 50)}`).toBeLessThanOrEqual(200);
    }
  });

  it("never touch the window history, poll or call the main process", () => {
    expect(Object.keys(sources)).toHaveLength(3);
    for (const [file, source] of Object.entries(sources)) {
      expect(source, file).not.toContain("window.history");
      expect(source, file).not.toContain("setInterval");
      expect(source, file).not.toContain("window.app");
    }
  });

  it("never stack two utilities for one property on a row: idle, connected and selected are one class each", () => {
    const table = Object.entries(sources).find(([file]) => file.endsWith("RelationsTable.tsx"))![1];
    expect(table).toContain("function rowClass");
    // The row's own classes carry no background, so none can fight the state's.
    const row = table.slice(table.indexOf("<tr\n      ref={register}"));
    expect(row.slice(0, row.indexOf("rowClass(state)"))).not.toMatch(/\bbg-/u);
  });
});
