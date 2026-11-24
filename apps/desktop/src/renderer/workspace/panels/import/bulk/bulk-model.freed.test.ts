// T243 (the final re-pass's probe, kept as a test): freedNumbers in a book with two sequences, with typed numbers, after a
// failed attempt (a saved row), and the last number.
import { describe, expect, it } from "vitest";

import { bulkRows, chooseNumbers, freedNumbers } from "./bulk-model";
import { splitByHeadings } from "./heading-split";

const four = splitByHeadings("# A\n\na.\n\n# B\n\nb.\n\n# C\n\nc.\n\n# D\n\nd.");
const mixedParts = ["I", "II", "1", "2"].map((number, at) => ({
  id: `w${at}`,
  title: `E${at}`,
  number,
  firstPage: null
}));

describe("freedNumbers", () => {
  it("two sequences", () => {
    const base = {
      split: four,
      joinLead: false,
      kind: "BookChapter" as const,
      plan: null,
      parts: mixedParts
    };
    const chosen = chooseNumbers(base);
    const plain = bulkRows({ ...base, chosen });
    const run = (skipAt: number[], typed: Record<number, string> = {}) => {
      const skipped = new Set(skipAt.map((at) => plain[at]!.key));
      const rows = bulkRows({ ...base, chosen, skipped, typed });
      const f = freedNumbers({ ...base, chosen, skipped, typed }, rows);
      return [...f.values()];
    };
    expect(run([1])).toEqual([plain[1]!.number]);
    // B typed roman III and left out: arabic numbers created don't skip a roman one.
    expect(run([1], { 1: "III" })).toEqual([]);
    // A, B, C typed III IV V roman, B left out: IV free; D's arabic number does not count.
    expect(run([1], { 0: "III", 1: "IV", 2: "V" })).toEqual(["IV"]);
    // B typed "II" (held by a written roman part) and left out: never free.
    expect(run([1], { 1: "II" })).toEqual([]);
    // B typed "2" (held by a written arabic part) left out.
    expect(run([1], { 1: "2" })).toEqual([]);
  });

  it("after a failed attempt: A saved, B kept out, C failed, D pending", () => {
    const parts = [1, 2].map((n) => ({
      id: `w${n}`,
      title: `E${n}`,
      number: String(n),
      firstPage: null
    }));
    const base = { split: four, joinLead: false, kind: "BookChapter" as const, plan: null, parts };
    const chosen = chooseNumbers(base);
    const plain = bulkRows({ ...base, chosen });
    const frozen = Object.fromEntries(plain.map((r) => [r.key, r.number!]));
    const skipped = new Set([plain[1]!.key]);
    const saved = { [plain[0]!.key]: "s-a" };
    // parts not re-read yet
    const rows = bulkRows({ ...base, chosen, frozen, skipped, saved });
    const f1 = [...freedNumbers({ ...base, chosen, frozen, skipped, saved }, rows).values()];
    // parts re-read: A is written
    const parts2 = [...parts, { id: "s-a", title: "A", number: plain[0]!.number, firstPage: null }];
    const rows2 = bulkRows({ ...base, parts: parts2, chosen, frozen, skipped, saved });
    const f2 = [
      ...freedNumbers({ ...base, parts: parts2, chosen, frozen, skipped, saved }, rows2).values()
    ];
    // skip A instead (lowest), B saved, C D pending
    const skippedA = new Set([plain[0]!.key]);
    const savedB = { [plain[1]!.key]: "s-b" };
    const rows3 = bulkRows({ ...base, chosen, frozen, skipped: skippedA, saved: savedB });
    const f3 = [
      ...freedNumbers({ ...base, chosen, frozen, skipped: skippedA, saved: savedB }, rows3).values()
    ];
    // every row but A saved (processing failed after all saves): is A still named free?
    const savedAll = { [plain[1]!.key]: "s-b", [plain[2]!.key]: "s-c", [plain[3]!.key]: "s-d" };
    const parts4 = [
      ...parts,
      ...[1, 2, 3].map((at) => ({
        id: `s${at}`,
        title: "x",
        number: plain[at]!.number,
        firstPage: null
      }))
    ];
    const rows4 = bulkRows({
      ...base,
      parts: parts4,
      chosen,
      frozen,
      skipped: skippedA,
      saved: savedAll
    });
    const f4 = [
      ...freedNumbers(
        { ...base, parts: parts4, chosen, frozen, skipped: skippedA, saved: savedAll },
        rows4
      ).values()
    ];
    expect(f1).toEqual([plain[1]!.number]);
    expect(f2).toEqual([plain[1]!.number]);
    expect(f3).toEqual([plain[0]!.number]);
    // Every row but the left-out one saved: its number is still the one left free.
    expect(f4).toEqual([plain[0]!.number]);
  });
});
