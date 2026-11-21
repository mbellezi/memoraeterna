import { defaultChunkingConfig } from "@app/domain";
import { createTranslator } from "@app/i18n";
import { describe, expect, it, vi } from "vitest";

import { defaultProcessingPlan } from "../../workspace/add/plan-options";
import {
  chunksOfText,
  costLine,
  importChunkBasis,
  loadImportEstimate,
  planUsesWriter,
  previewCharacterLimit
} from "./import-estimate";

const fullKnowledge = defaultProcessingPlan("full_knowledge");

describe("how big an import is", () => {
  it("counts text in the pipeline's chunks of 1,600 characters, and nothing for no text", () => {
    expect(defaultChunkingConfig.targetCharacters).toBe(1_600);
    expect(chunksOfText("")).toBe(0);
    expect(chunksOfText("   \n")).toBe(0);
    expect(chunksOfText("a".repeat(1_600))).toBe(1);
    expect(chunksOfText("a".repeat(1_601))).toBe(2);
  });

  it("counts pasted text whole", () => {
    expect(importChunkBasis({ origin: "manual", content: "a".repeat(8_000), file: null })).toEqual({
      kind: "known",
      chunks: 5
    });
  });

  it("counts a small file whole and a large one as at least what its preview shows", () => {
    const small = { preview: { text: "a".repeat(3_200), truncated: false } };
    expect(importChunkBasis({ origin: "file", content: "", file: small })).toEqual({
      kind: "known",
      chunks: 2
    });
    const large = { preview: { text: "a".repeat(previewCharacterLimit), truncated: true } };
    expect(importChunkBasis({ origin: "file", content: "", file: large })).toEqual({
      kind: "atLeast",
      chunks: 13
    });
  });

  it("does not know the size of a file that has no preview", () => {
    expect(importChunkBasis({ origin: "file", content: "", file: null })).toEqual({
      kind: "unknown"
    });
    expect(importChunkBasis({ origin: "file", content: "", file: {} })).toEqual({
      kind: "unknown"
    });
  });
});

describe("which plans spend anything", () => {
  it("calls a writing model for the plans that summarize, write notes or build the graph", () => {
    expect(planUsesWriter(fullKnowledge)).toBe(true);
    expect(planUsesWriter(defaultProcessingPlan("summary"))).toBe(true);
  });

  it("calls none for storing and for making a source searchable", () => {
    expect(planUsesWriter(defaultProcessingPlan("import_only"))).toBe(false);
    expect(planUsesWriter(defaultProcessingPlan("search_ready"))).toBe(false);
  });
});

describe("what the cost line says of an estimate", () => {
  const known = { kind: "known", chunks: 40 } as const;
  const priced = (usd: number, isKnown = true) =>
    ({ billing: "per_token", usd, known: isKnown, priceTableVersion: "2026-10" }) as const;

  it("says a subscription route has no extra cost, without a number", () => {
    const line = costLine({ billing: "subscription" }, known, "en");
    expect(line).toEqual({ kind: "subscription", key: "import.cost.subscription" });
    expect(createTranslator("en")(line.key)).toContain("No extra cost");
  });

  it("says a model on this computer costs nothing, and that no writing model means no notes", () => {
    expect(costLine({ billing: "local" }, known, "en")).toEqual({
      kind: "local",
      key: "import.cost.local"
    });
    expect(costLine({ billing: "none" }, known, "en")).toEqual({
      kind: "noModel",
      key: "import.cost.noModel"
    });
    expect(costLine({ billing: "unpriced" }, known, "en")).toEqual({
      kind: "searchable",
      key: "import.cost.searchable"
    });
  });

  it("gives the amount for a priced route, in the interface language", () => {
    expect(costLine(priced(1.234), known, "en")).toEqual({
      kind: "metered",
      key: "import.cost.aboutAmount",
      figure: { key: "import.cost.figureAbout", amount: "$1.23" }
    });
    expect(String(costLine(priced(1.234), known, "pt-BR").figure?.amount)).toMatch(/^US\$\s1,23$/u);
    // The amount phrase is its own key, so the line can set it heavier.
    expect(costLine(priced(1), { kind: "atLeast", chunks: 13 }, "en").figure?.key).toBe(
      "import.cost.figureAtLeast"
    );
  });

  it("says one hedge at a time: at least, an estimated price, or both in one sentence", () => {
    expect(costLine(priced(0.5, false), known, "en").key).toBe("import.cost.aboutAmountEstimated");
    expect(costLine(priced(0.5), { kind: "atLeast", chunks: 13 }, "en").key).toBe(
      "import.cost.atLeastAmount"
    );
    expect(costLine(priced(0.5, false), { kind: "atLeast", chunks: 13 }, "en").key).toBe(
      "import.cost.atLeastAmountEstimated"
    );
  });

  it("says less than a cent instead of an amount that looks free", () => {
    expect(costLine(priced(0.004), known, "en")).toEqual({
      kind: "metered",
      key: "import.cost.underCent",
      figure: { key: "import.cost.figureUnder", amount: "$0.01" }
    });
    expect(costLine(priced(0.004, false), known, "en").key).toBe("import.cost.underCentEstimated");
    expect(costLine(priced(0.006), known, "en").key).toBe("import.cost.aboutAmount");
  });

  it("never invents an amount for a priced route when the size is not known", () => {
    expect(costLine(priced(0), { kind: "unknown" }, "en")).toEqual({
      kind: "metered",
      key: "import.cost.unknownSize"
    });
  });

  it("says the person sees the estimate when the review is checked, and asks attention when it is not", () => {
    expect(costLine(priced(0), { kind: "unknown" }, "en", true)).toEqual({
      kind: "metered",
      key: "import.cost.meteredChecked"
    });
    expect(costLine(priced(0), { kind: "unknown" }, "en", false)).toEqual({
      kind: "metered",
      key: "import.cost.meteredUnchecked",
      attention: true
    });
    // A known size needs no promise about the review, and no attention.
    expect(costLine(priced(1), known, "en", false)).toEqual({
      kind: "metered",
      key: "import.cost.aboutAmount",
      figure: { key: "import.cost.figureAbout", amount: "$1.00" }
    });
  });

  it("names the route's model in the lines that speak of it, and falls back to the unnamed ones", () => {
    const unknown = { kind: "unknown" } as const;
    expect(costLine(priced(0), unknown, "en", true, "gpt-4.1")).toEqual({
      kind: "metered",
      key: "import.cost.meteredCheckedNamed",
      values: { model: "gpt-4.1" }
    });
    expect(costLine(priced(0), unknown, "en", false, "gpt-4.1").key).toBe(
      "import.cost.meteredUncheckedNamed"
    );
    expect(costLine(priced(0), unknown, "en", undefined, "gpt-4.1").key).toBe(
      "import.cost.unknownSizeNamed"
    );
    expect(costLine(priced(0.5, false), known, "en", undefined, "gpt-4.1")).toEqual({
      kind: "metered",
      key: "import.cost.aboutAmountEstimatedNamed",
      values: { model: "gpt-4.1" },
      figure: { key: "import.cost.figureAbout", amount: "$0.50" }
    });
    expect(
      costLine(priced(0.5, false), { kind: "atLeast", chunks: 13 }, "en", undefined, "m").key
    ).toBe("import.cost.atLeastAmountEstimatedNamed");
    expect(costLine(priced(0.004, false), known, "en", undefined, "m").key).toBe(
      "import.cost.underCentEstimatedNamed"
    );
    // A model name changes nothing when the price is known, or when the route is not paid.
    expect(costLine(priced(0.5), known, "en", undefined, "gpt-4.1").key).toBe(
      "import.cost.aboutAmount"
    );
    expect(costLine({ billing: "subscription" }, known, "en", undefined, "gpt-4.1").key).toBe(
      "import.cost.subscription"
    );
    expect(costLine(priced(0), unknown, "en", true, null).key).toBe("import.cost.meteredChecked");
  });
});

describe("reading the estimate", () => {
  it("asks nobody for a plan that calls no writing model", async () => {
    const estimateImport = vi.fn();
    for (const preset of ["import_only", "search_ready"] as const) {
      const state = await loadImportEstimate({ estimateImport }, defaultProcessingPlan(preset), {
        kind: "known",
        chunks: 10
      });
      expect(state).toEqual({ status: "ready", reading: { billing: "unpriced" } });
    }
    expect(estimateImport).not.toHaveBeenCalled();
  });

  it("prices the chunk count of the basis, or none when it is unknown", async () => {
    const estimateImport = vi.fn(async () => ({ billing: "subscription" }) as const);
    await loadImportEstimate({ estimateImport }, fullKnowledge, { kind: "known", chunks: 40 });
    await loadImportEstimate({ estimateImport }, fullKnowledge, { kind: "unknown" });
    expect(estimateImport.mock.calls).toEqual([[{ chunkCount: 40 }], [{ chunkCount: 0 }]]);
  });

  it("answers with what the main process said", async () => {
    const state = await loadImportEstimate(
      { estimateImport: async () => ({ billing: "subscription" }) },
      fullKnowledge,
      { kind: "known", chunks: 40 }
    );
    expect(state).toEqual({ status: "ready", reading: { billing: "subscription" } });
  });

  it("reports a read that failed, so the line can offer another try", async () => {
    const state = await loadImportEstimate(
      {
        estimateImport: async () => {
          throw new Error("errors.common.unknown");
        }
      },
      fullKnowledge,
      { kind: "known", chunks: 3 }
    );
    expect(state).toEqual({ status: "error" });
  });
});
