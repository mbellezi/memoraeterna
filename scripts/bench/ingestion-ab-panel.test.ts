import { describe, expect, it } from "vitest";

import {
  PanelInputError,
  buildPanelPages,
  majorityVerdict,
  pageVerdicts,
  panelOutcome,
  panelRound,
  renderPanelPrompt,
  seededOrder,
  type JudgeAnswers,
  type PanelRound
} from "./ingestion-ab-panel.ts";
import { panelPromptTemplate } from "./ingestion-ab-registration.ts";

const items = (count: number) => Array.from({ length: count }, (_, index) => `item-${index}`);

/** A round where the lever is judged worse on the first `candidateWorse` items and the control on `controlWorse` others. */
function round(
  count: number,
  candidateWorse: number,
  controlWorse = 0,
  missing: string[] = []
): PanelRound {
  const names = items(count);
  return {
    candidate: "B1",
    control: "A2",
    unpaired: missing.map((item) => ({ item, missingIn: "B1" as const })),
    items: names.map((item, index) => ({
      item,
      candidateWorse: index < candidateWorse,
      controlWorse: index >= count - controlWorse
    }))
  };
}

describe("the paired rule", () => {
  it("passes at m <= 0.05, whatever the spread", () => {
    expect(panelOutcome([round(40, 0)]).state).toBe("pass");
    // m = 0.05 exactly (2 of 40): the bar is inclusive.
    expect(panelOutcome([round(40, 2)])).toMatchObject({ state: "pass", m: 0.05 });
    expect(panelOutcome([round(20, 1)])).toMatchObject({ state: "pass", m: 0.05 });
    // The control being worse is better for the lever: m is negative.
    expect(panelOutcome([round(40, 1, 6)])).toMatchObject({ state: "pass" });
    expect(panelOutcome([round(40, 1, 6)]).m).toBeLessThan(0);
  });

  it("fails when even the paired lower bound is above 0.05", () => {
    const outcome = panelOutcome([round(40, 20)]);
    expect(outcome.state).toBe("fail");
    expect(outcome.m).toBeCloseTo(0.5);
    expect(outcome.lower).toBeGreaterThan(0.05);
    // hw = 1.96 x sd / sqrt(n) with the sample sd.
    expect(outcome.hw).toBeCloseTo((1.96 * outcome.sd) / Math.sqrt(40));
  });

  it("is inconclusive when m is above 0.05 and the bound still reaches it", () => {
    const outcome = panelOutcome([round(40, 4)]);
    expect(outcome.m).toBeCloseTo(0.1);
    expect(outcome.lower).toBeLessThanOrEqual(0.05);
    expect(outcome.state).toBe("inconclusive");
    // Few items cannot exclude 0.05 either: a lone worse summary of ten.
    expect(panelOutcome([round(10, 2)]).state).toBe("inconclusive");
  });

  it("pools the d_i of the rounds after the reserves", () => {
    const pooled = panelOutcome([round(40, 4), round(40, 0)]);
    expect(pooled.n).toBe(80);
    expect(pooled.m).toBeCloseTo(0.05);
    expect(pooled.state).toBe("pass");
    expect(panelOutcome([round(40, 4), round(40, 4)]).state).toBe("inconclusive");
  });

  it("is inconclusive, never a pass, when one arm of a pair lacks a summary the other has, in either direction (D53 R3)", () => {
    const outcome = panelOutcome([round(40, 0, 0, ["item-99"])]);
    expect(outcome.state).toBe("inconclusive");
    expect(outcome.reason).toMatch(
      /1 summaries are missing from one arm of a pair: item-99 \(B1\)/
    );
    // The other direction: the control lacks a summary the lever has.
    const reversed = round(40, 0);
    reversed.unpaired = [{ item: "item-98", missingIn: "A2" }];
    expect(panelOutcome([reversed])).toMatchObject({ state: "inconclusive" });
    expect(panelOutcome([reversed]).reason).toContain("item-98 (A2)");
    // The ruling is literal: a gap makes the panel inconclusive whatever m says, and the reserves decide.
    expect(panelOutcome([round(40, 20, 0, ["item-99"])]).state).toBe("inconclusive");
    // With the pages complete the registered rule alone applies.
    expect(panelOutcome([round(40, 20, 0)]).state).toBe("fail");
  });

  it("refuses fewer than two items: there is no spread to bound", () => {
    expect(() => panelOutcome([round(1, 0)])).toThrow(PanelInputError);
    expect(() => panelOutcome([])).toThrow(/at least two/);
  });
});

describe("the majority of three", () => {
  it("takes the majority, and a 1-1-1 split counts as same", () => {
    expect(majorityVerdict(["worse", "worse", "better"])).toBe("worse");
    expect(majorityVerdict(["same", "worse", "same"])).toBe("same");
    expect(majorityVerdict(["better", "better", "better"])).toBe("better");
    expect(majorityVerdict(["worse", "same", "better"])).toBe("same");
  });

  it("makes a 1-1-1 split a w of 0: it cannot count against the lever", () => {
    const key = [
      { page: 1, item: "x", arm: "B1" as const },
      { page: 2, item: "x", arm: "A2" as const },
      { page: 3, item: "y", arm: "B1" as const },
      { page: 4, item: "y", arm: "A2" as const }
    ];
    const judge = (name: string, answers: string[]): JudgeAnswers => ({
      judge: name,
      answers: Object.fromEntries(answers.map((word, index) => [String(index + 1), word]))
    });
    const verdicts = pageVerdicts(key, [
      judge("j1", ["worse", "same", "worse", "worse"]),
      judge("j2", ["same", "same", "same", "worse"]),
      judge("j3", ["better", "same", "better", "same"])
    ]);
    expect(verdicts.map((entry) => entry.verdict)).toEqual(["same", "same", "same", "worse"]);
    const built = panelRound(verdicts, "B1", "A2");
    expect(built.items).toEqual([
      { item: "x", candidateWorse: false, controlWorse: false },
      { item: "y", candidateWorse: false, controlWorse: true }
    ]);
  });

  it("refuses a missing or odd answer, a judge twice and a panel of the wrong size", () => {
    const key = [{ page: 1, item: "x", arm: "B1" as const }];
    const answer = (judge: string, word: string | null): JudgeAnswers => ({
      judge,
      answers: word === null ? {} : { "1": word }
    });
    expect(() =>
      pageVerdicts(key, [answer("a", "worse"), answer("b", "same"), answer("c", null)])
    ).toThrow(/judge c did not answer page 1/);
    expect(() =>
      pageVerdicts(key, [answer("a", "worse"), answer("b", "same"), answer("c", "maybe")])
    ).toThrow(/one of worse, same or better/);
    expect(() =>
      pageVerdicts(key, [answer("a", "worse"), answer("a", "same"), answer("c", "same")])
    ).toThrow(/same judge/);
    expect(() => pageVerdicts(key, [answer("a", "worse"), answer("b", "same")])).toThrow(
      /3 judges/
    );
    // A word with spaces and capitals is still the word.
    expect(
      pageVerdicts(key, [answer("a", " Worse\n"), answer("b", "WORSE"), answer("c", "same")])[0]!
        .verdict
    ).toBe("worse");
  });
});

describe("the blind pages", () => {
  const summaries = (arm: string, paths: string[]) =>
    paths.map((path) => ({ path, text: `${arm} text of ${path}` }));
  const paths = items(12);
  const seed = "9207f945ab";
  const build = (overrides: { seed?: string; b1?: string[]; a2?: string[]; a1?: string[] } = {}) =>
    buildPanelPages({
      seed: overrides.seed ?? seed,
      reference: summaries("A1", overrides.a1 ?? paths),
      candidates: [
        { arm: "B1", summaries: summaries("B1", overrides.b1 ?? paths) },
        { arm: "A2", summaries: summaries("A2", overrides.a2 ?? paths) }
      ]
    });

  it("writes one page per item and arm, the frozen prompt with the reference first", () => {
    const pages = build();
    expect(pages.pages).toHaveLength(24);
    expect(pages.key).toHaveLength(24);
    const first = pages.pages[0]!;
    expect(first.prompt.startsWith("You are one of three independent judges.")).toBe(true);
    expect(first.prompt.indexOf("Reference summary:")).toBeLessThan(
      first.prompt.indexOf("Candidate summary:")
    );
    expect(first.prompt).not.toContain("<A1's summary of the item>");
    expect(renderPanelPrompt("R", "C")).toBe(
      panelPromptTemplate
        .replace("<A1's summary of the item>", "R")
        .replace("<the item's summary from B1 or from A2>", "C")
    );
  });

  it("shows a judge no arm, run or file name: the pages hold the texts and the prompt only", () => {
    const pages = build();
    for (const page of pages.pages) {
      // The invented texts carry the arm in their words so a leak would show; only the reference may say A1 there.
      const [, afterReference] = page.prompt.split("Reference summary:\n");
      const [reference, candidate] = afterReference!.split("\n\nCandidate summary:\n");
      expect(reference).toMatch(/^A1 text of item-\d+$/);
      expect(candidate!.trim()).toMatch(/^(B1|A2) text of item-\d+$/);
      expect(page.prompt.replace(reference!, "").replace(candidate!.trim(), "")).not.toMatch(
        /\b(B1|B2|A2|A3|L2a|9207f945ab)\b/
      );
    }
    // The page numbers are the whole address; the key that names item and arm is apart.
    expect(Object.keys(pages.pages[0]!)).toEqual(["page", "prompt"]);
    expect(pages.key.map((entry) => entry.arm).sort()).toEqual([
      ...Array(12).fill("A2"),
      ...Array(12).fill("B1")
    ]);
  });

  it("mixes the arms in one order fixed by the commit, never drawn again", () => {
    const first = build();
    const again = build();
    expect(again.key).toEqual(first.key);
    expect(again.pages).toEqual(first.pages);
    const other = build({ seed: "deadbeef0" });
    expect(other.key).not.toEqual(first.key);
    // Both arms appear in the first half of the order: it is not grouped by arm.
    expect(new Set(first.key.slice(0, 12).map((entry) => entry.arm)).size).toBe(2);
    expect(seededOrder([1, 2, 3, 4, 5, 6, 7, 8], seed)).toEqual(
      seededOrder([1, 2, 3, 4, 5, 6, 7, 8], seed)
    );
    expect([...seededOrder([1, 2, 3, 4, 5, 6, 7, 8], seed)].sort()).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8
    ]);
  });

  it("judges only the items all three arms have, lists the rest and flags a lever that lacks one", () => {
    const pages = build({ b1: paths.slice(1), a2: paths.slice(0, 11) });
    expect(pages.pages).toHaveLength(2 * 10);
    expect(pages.skipped).toEqual([
      { item: "item-0", missingIn: ["B1"] },
      { item: "item-11", missingIn: ["A2"] }
    ]);
    // The lever lacks item-0 that its control has: the panel is inconclusive by that.
    // Missing in either direction: item-0 from B1, item-11 from A2 (D53 R3).
    expect(pages.unpaired).toEqual([
      { item: "item-0", missingIn: "B1" },
      { item: "item-11", missingIn: "A2" }
    ]);
  });

  it("refuses without a build commit to seed the order, and with nothing to judge", () => {
    expect(() => build({ seed: "not a sha" })).toThrow(/build commit sha/);
    expect(() => build({ b1: [] })).toThrow(/nothing to judge/);
  });
});
