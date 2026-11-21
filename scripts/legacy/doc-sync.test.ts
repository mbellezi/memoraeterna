import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { kpiDocPath, legacyScope } from "./legacy-scope.ts";
import {
  docMarkers,
  generatedBlock,
  keptMarkdown,
  removalScopeMarkdown,
  writeGeneratedBlocks
} from "./scope-check.ts";

const repoRoot = resolve(import.meta.dirname, "../..");
const doc = readFileSync(resolve(repoRoot, kpiDocPath), "utf8");
const regenerate = "npx tsx scripts/legacy/legacy-scope.ts --write-doc";

describe("docs/kpi-f6.md's generated tables (D29 drift guard)", () => {
  it(`hold the list's "Removal scope" (else: ${regenerate})`, () => {
    expect(generatedBlock(doc, docMarkers.scope)).toBe(removalScopeMarkdown(legacyScope));
  });

  it(`hold the list's "Kept, not legacy" (else: ${regenerate})`, () => {
    expect(generatedBlock(doc, docMarkers.kept)).toBe(keptMarkdown(legacyScope));
  });

  it("are rewritten in place, leaving the rest of the doc as it was", () => {
    const sample = [
      "before",
      docMarkers.scope[0],
      "old",
      docMarkers.scope[1],
      "between",
      docMarkers.kept[0],
      docMarkers.kept[1],
      "after"
    ].join("\n");
    const written = writeGeneratedBlocks(sample, legacyScope);
    expect(written.startsWith(`before\n${docMarkers.scope[0]}\n\n`)).toBe(true);
    expect(written).toContain(`\n\n${docMarkers.scope[1]}\nbetween\n${docMarkers.kept[0]}\n\n`);
    expect(written.endsWith(`\n\n${docMarkers.kept[1]}\nafter`)).toBe(true);
    expect(generatedBlock(written, docMarkers.kept)).toBe(keptMarkdown(legacyScope));
    expect(writeGeneratedBlocks(written, legacyScope)).toBe(written);
  });

  it("generate no line with trailing whitespace", () => {
    const text = `${removalScopeMarkdown(legacyScope)}\n${keptMarkdown(legacyScope)}`;
    expect(text.split("\n").filter((line) => /[ \t]$/u.test(line))).toEqual([]);
  });
});
