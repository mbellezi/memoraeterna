import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  armNames,
  armSpecs,
  cumulativeStopTokens,
  goldenArmEnvironment,
  graphExtractionOperation,
  graphRepairOperation,
  noteLayerEmbeddingOperations,
  noteLayerOperations,
  panelPromptCandidateTag,
  panelPromptReferenceTag,
  panelPromptTemplate,
  panelRegistration,
  r30Registration,
  recallRegistration,
  reserveArms,
  salvageShareMargin,
  strippedArms,
  subject,
  summaryOperations
} from "./ingestion-ab-registration.ts";

/** The A/B's registration, section 4 of `docs/kpi-f6.md`: the constants must say what it says. */
const registrationText = (() => {
  const text = readFileSync(
    fileURLToPath(new URL("../../docs/kpi-f6.md", import.meta.url)),
    "utf8"
  );
  const start = text.indexOf("## 4. Ingestion A/B");
  const end = text.indexOf("## 5. Visual acceptance bars");
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return text.slice(start, end);
})();

const decisionsText = readFileSync(
  fileURLToPath(new URL("../../docs/f6-decisions.md", import.meta.url)),
  "utf8"
);

/** Line breaks inside a sentence do not matter to the comparison. */
const flat = registrationText.replace(/\s+/gu, " ");

describe("the registration's numbers", () => {
  it("pins the subject (golden-small) and its direct check", () => {
    expect(flat).toContain(
      `golden-small (${subject.roots} roots, ${subject.chunks} chunks, ${subject.sources} sources, ${subject.notes} notes)`
    );
    expect(flat).toContain(subject.transinformacao.key);
    expect(flat).toContain(`one document of ${subject.transinformacao.chunks} chunks`);
    expect(flat).toContain(`× ${subject.referenceChapterChunks}/${subject.transinformacao.chunks}`);
    expect(subject.referenceChapterChunks).toBe(30);
  });

  it("pins E2's bar, T184's condition and the fit check", () => {
    expect(flat).toContain(`R30(B1) ≤${r30Registration.bar}`);
    expect(flat).toContain(`≤${r30Registration.bar} generative calls on R30`);
    // kpi-f6 4 says only "T184's condition"; the number is D15's (`docs/f6-decisions.md`), which wins over the spec.
    expect(decisionsText.replace(/\s+/gu, " ")).toContain(
      `only if O1 forecasts >${r30Registration.identityRegroupAbove}`
    );
    expect(flat).toContain(`≤ ${r30Registration.fitCheckToleranceCalls.toFixed(1)} calls`);
  });

  it("pins the per-arm caps and the cumulative stop", () => {
    expect(flat).toContain("1,200,000 for A1 and 900,000 for A2, B1, B2, A3 and L2a");
    expect(armSpecs.A1.maxLiveTokens).toBe(1_200_000);
    for (const name of strippedArms) expect(armSpecs[name].maxLiveTokens).toBe(900_000);
    expect(flat).toContain(`The cumulative stop (${cumulativeStopTokens / 1_000_000}M)`);
  });

  it("pins the windows and the arms' order", () => {
    expect(flat).toContain("MEMORA_GRAPH_WINDOW=10500");
    expect(flat).toContain("MEMORA_GRAPH_WINDOW=7000");
    expect(armSpecs.B1.graphWindow).toBe("10500");
    expect(armSpecs.B2.graphWindow).toBe("10500");
    expect(armSpecs.L2a.graphWindow).toBe("7000");
    expect(armSpecs.A1.graphWindow).toBe("off");
    expect(armSpecs.A2.graphWindow).toBe("off");
    expect(armSpecs.A3.graphWindow).toBe("off");
    expect(armNames).toEqual(["A1", "A2", "B1", "B2", "A3", "L2a"]);
    expect(reserveArms).toEqual(["B2", "A3"]);
    // A1 records into an empty CA1; every other arm on a stripped copy of it.
    expect(armSpecs.A1.cassette).toBe("empty");
    for (const name of strippedArms) expect(armSpecs[name].cassette).toBe("stripped");
  });

  it("pins the golden runner's knobs", () => {
    expect(flat).toContain("`MEMORA_GOLDEN_PIN=off`");
    expect(flat).toContain("`MEMORA_GOLDEN_TOPICS=deterministic`");
    expect(flat).toContain("`MEMORA_GOLDEN_RELATIONS=live`");
    expect(flat).toContain("`MEMORA_AI_LANES=product`");
    expect(flat).toContain("`MEMORA_GOLDEN_RESET=1`");
    expect(goldenArmEnvironment).toMatchObject({
      MEMORA_GOLDEN_PIN: "off",
      MEMORA_GOLDEN_TOPICS: "deterministic",
      MEMORA_GOLDEN_RELATIONS: "live",
      MEMORA_AI_LANES: "product",
      MEMORA_GOLDEN_RESET: "1",
      MEMORA_AI_CASSETTE: "record"
    });
  });

  it("pins the recall rule, the floor and the guards", () => {
    expect(flat).toContain(`The floor threshold is ${recallRegistration.floorThreshold}`);
    expect(flat).toContain(`pre-estimate − ${recallRegistration.floorPreEstimateMargin}`);
    expect(flat).toContain(`rec(A2|A1) − ${recallRegistration.recallTolerance}`);
    expect(flat).toContain("within 1 point");
    expect(recallRegistration.nearBandPoints).toBe(0.01);
    expect(flat).toContain(
      `B1's entities per source within [${recallRegistration.entityCountBand.low}, ${recallRegistration.entityCountBand.high}] × A2's`
    );
    expect(flat).toContain(`prec(B1|A1) ≥ prec(A2|A1) − ${recallRegistration.precisionTolerance}`);
    expect(flat).toContain(`B1's ≤ A1's + ${salvageShareMargin * 100} points`);
  });

  it("pins the panel's rule", () => {
    expect(flat).toContain("three blind Opus 5.5 (high) judges");
    expect(panelRegistration.judges).toBe(3);
    expect(flat).toContain(`Panel pass: m ≤ ${panelRegistration.passMax}`);
    expect(flat).toContain(`hw = ${panelRegistration.z} × sd(d) / √n`);
    expect(flat).toContain(`Panel fail: m − hw > ${panelRegistration.passMax}`);
    expect(flat).toContain(
      `Panel inconclusive: m > ${panelRegistration.passMax} and m − hw ≤ ${panelRegistration.passMax}`
    );
    expect(flat).toContain("worse / same / better");
    expect(panelRegistration.answers).toEqual(["worse", "same", "better"]);
  });

  it("names the operations the guards and the L1 computation read", () => {
    expect(flat).toContain(
      "the summary operations are `summary`, `summary_map`, `summary_reduce` and `hierarchy_summary`"
    );
    expect(summaryOperations).toEqual([
      "summary",
      "summary_map",
      "summary_reduce",
      "hierarchy_summary"
    ]);
    expect(flat).toContain(
      "A live call of `atomic_note_generation`, `atomic_note_repair` or a note-layer embedding (operation `note_creation_embedding`, `note_embedding` or `note_matching_embedding`) voids the arm"
    );
    expect(noteLayerOperations).toEqual(["atomic_note_generation", "atomic_note_repair"]);
    expect(noteLayerEmbeddingOperations).toEqual([
      "note_creation_embedding",
      "note_embedding",
      "note_matching_embedding"
    ]);
    // D53 (2026-11-21, before A1) carries the seven rulings the amended sentences cite.
    const rulings = decisionsText.replace(/\s+/gu, " ");
    expect(rulings).toContain("| D53 |");
    for (const ruling of [
      "**R1**",
      "**R2**",
      "**R3**",
      "**R4**",
      "**R5**",
      "**R6**",
      "**R7**",
      "**R8**"
    ])
      expect(rulings).toContain(ruling);
    expect(flat).toContain("Amended 2026-11-21 before A1 (D53, R1)");
    expect(flat).toContain("Amended 2026-11-21 before A1 (D53, R2)");
    expect(flat).toContain("Amended 2026-11-21 before A1 (D53, R3)");
    expect(flat).toContain("Amended 2026-11-21 before A1 (D53, R4)");
    expect(flat).toContain("Amended 2026-11-21 before A1 (D53, R8)");
    // R6 and R7 are dated amendment lines of section 10 ("Ingestion A/B rulings added before A1").
    const kpi = readFileSync(
      fileURLToPath(new URL("../../docs/kpi-f6.md", import.meta.url)),
      "utf8"
    ).replace(/\s+/gu, " ");
    expect(kpi).toContain("Amended 2026-11-21 before A1 (D53, R6)");
    expect(kpi).toContain("Amended 2026-11-21 before A1 (D53, R7)");
    expect(decisionsText).toContain("operation name kept");
    expect(graphExtractionOperation).toBe("graph_source_chunks");
    expect(graphRepairOperation).toBe("graph_source_chunks_repair");
  });
});

describe("the frozen panel prompt", () => {
  it("is the registration's prompt, word for word", () => {
    const block = /```text\n(You are one of three independent judges[\s\S]*?)\n```/u.exec(
      registrationText
    );
    expect(block).not.toBeNull();
    expect(panelPromptTemplate.trimEnd()).toBe(block![1]);
    expect(panelPromptTemplate).toContain(panelPromptReferenceTag);
    expect(panelPromptTemplate).toContain(panelPromptCandidateTag);
  });
});
