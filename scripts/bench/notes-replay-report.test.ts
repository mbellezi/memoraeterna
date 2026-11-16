import { AtomicNoteGenerationOutputSchema, toGrammarJsonSchema } from "@app/domain";
import { describe, expect, it } from "vitest";

import { atomicNotesCallSchema } from "../../apps/desktop/src/main/services/knowledge-processing.js";
import { schemaForContract } from "./grammar-schema-notes-call.ts";
import {
  chunkTexts,
  classifyCall,
  groundingSample,
  n1Report,
  n2Bars,
  sampleMarkdown,
  type NoteCallLite,
  type NoteRequestLite
} from "./notes-replay-report.ts";

// The note replay's verdicts (SOAK24B repair R7): N1's classification of the invalid items, N2's bars
// and the grounding sample, on recorded answers (no model).

const ids = ["3f2a9c1e-0000-4000-8000-000000000001", "3f2a9c1e-0000-4000-8000-000000000002"];
const request = (id: string, chunkIds = ids): NoteRequestLite => ({
  id,
  group: "soak-job",
  prompt: `Intro\n\n${chunkIds.map((chunk, index) => `[${chunk}]\nText of chunk ${index + 1}.`).join("\n\n")}\n\nEnd`,
  callInputs: { chunkIds }
});
const note = (title: string, evidence: string[], extra: Record<string, unknown> = {}) => ({
  title,
  bodyMarkdown: `Body of ${title}.`,
  ideaStatement: `Idea of ${title}.`,
  evidenceChunkIds: evidence,
  ...extra
});
const call = (
  requestId: string,
  answer: unknown,
  extra: Partial<NoteCallLite> = {}
): NoteCallLite => ({
  requestId,
  group: "soak-job",
  fidelity: "faithful",
  outputTokensMatch: true,
  outputTokens: 100,
  soakOutputTokens: 100,
  schemaMode: "grammar",
  output: typeof answer === "string" ? answer : JSON.stringify(answer),
  error: null,
  ...extra
});
const read = (answer: unknown, extra: Partial<NoteCallLite> = {}) =>
  classifyCall(call("r1", answer, extra), request("r1"));

describe("classifyCall", () => {
  it("reads an answer as the product's first reading does", () => {
    expect(read({ notes: [note("A", [ids[0]!])] })).toMatchObject({ status: "ok", valid: 1 });
    expect(read({ notes: [] })).toMatchObject({ status: "ok", valid: 0 });
    expect(read({ notes: [note("A", [ids[0]!]), note("B", ["x"])] })).toMatchObject({
      status: "partial",
      valid: 1
    });
    expect(read({ notes: [note("B", ["x"])] })).toMatchObject({ status: "nothing_valid" });
    expect(read("not json")).toMatchObject({ status: "malformed" });
    expect(read({}, { error: "boom" })).toMatchObject({ status: "error" });
  });

  it("separates a wrong chunk id from a note that fails its schema", () => {
    const answer = read({
      notes: [
        note("A", ["x"]),
        note("   ", [ids[0]!]),
        note("C", [ids[0]!, "y"], { ideaStatement: " " })
      ]
    });
    expect(answer.invalid.map((item) => item.class)).toEqual(["schema", "schema", "chunk_ids"]);
    // A note that fails its schema and also cites a foreign id still counts as citing one.
    expect(answer.invalid.map((item) => item.wrongId)).toEqual([false, true, true]);
  });
});

describe("N1's rule", () => {
  const wrongId = read({ notes: [note("A", [ids[0]!]), note("B", ["x"]), note("C", ["y"])] });
  const blank = read({ notes: [note("A", [ids[0]!]), note("  ", [ids[0]!])] });

  it("is outcome A when chunk ids are most of the invalid items", () => {
    expect(n1Report([wrongId, blank])).toMatchObject({
      invalidItems: 3,
      byClass: { chunk_ids: 2, schema: 1 },
      outcome: "A"
    });
  });

  it("is outcome B when other problems dominate, and lists them", () => {
    const report = n1Report([blank, blank, wrongId]);
    expect(report).toMatchObject({ byClass: { chunk_ids: 2, schema: 2 }, outcome: "B" });
    expect(Object.keys(report.schemaProblems)).toHaveLength(1);
  });

  it("is not reproduced with no faithful call or no invalid item", () => {
    expect(n1Report([{ ...wrongId, fidelity: "indicative" }]).outcome).toBe("not_reproduced");
    expect(n1Report([read({ notes: [note("A", [ids[0]!])] })]).outcome).toBe("not_reproduced");
  });

  it("reads only the faithful calls when some are", () => {
    const report = n1Report([wrongId, { ...blank, fidelity: "indicative" }]);
    expect(report).toMatchObject({ faithfulCalls: 1, byClass: { chunk_ids: 2, schema: 0 } });
  });

  it("reads the calls that reproduce the soak's (input and output tokens) before any other", () => {
    const drifted = { ...wrongId, outputTokensMatch: false };
    // A drifted call does not count beside a reproduced one.
    expect(n1Report([blank, blank, drifted, drifted])).toMatchObject({
      faithfulCalls: 2,
      inputFaithfulCalls: 4,
      basis: "reproduced",
      byClass: { chunk_ids: 0, schema: 2 },
      outcome: "B"
    });
  });

  it("reads the calls with the soak's input as new samples when none reproduces it (the soak decoded at 0.7)", () => {
    const drifted = { ...wrongId, outputTokensMatch: false };
    const sampled = n1Report([drifted, drifted, { ...blank, outputTokensMatch: null }]);
    expect(sampled).toMatchObject({
      faithfulCalls: 0,
      inputFaithfulCalls: 3,
      basis: "sampled",
      byClass: { chunk_ids: 4, schema: 1 },
      thin: false,
      outcome: "A"
    });
    // A rerun whose input is not the soak's is not read at all.
    expect(n1Report([{ ...drifted, fidelity: "indicative" }])).toMatchObject({
      basis: "none",
      outcome: "not_reproduced"
    });
  });

  it("marks a share over fewer than three invalid items as thin", () => {
    const one = n1Report([read({ notes: [note("A", [ids[0]!]), note("B", ["x"])] })]);
    expect(one).toMatchObject({ invalidItems: 1, thin: true, outcome: "A" });
    expect(n1Report([wrongId, blank]).thin).toBe(false);
  });
});

describe("N2's bars", () => {
  const good = (id: string, notes = 2) => ({
    ...read({ notes: Array.from({ length: notes }, (_, index) => note(`N${index}`, [ids[0]!])) }),
    requestId: id
  });

  it("passes on clean calls with counts inside the tolerance", () => {
    const calls = [good("a"), good("b", 3)];
    const bars = n2Bars(calls, { expect: 2, storedCounts: { a: 2, b: 3 } });
    expect(bars).toMatchObject({
      passed: true,
      failedJobs: 0,
      idsInBatch: { keptNotes: 5, wrongIdItems: 0, passed: true },
      notesPerBatch: { basis: "stored-counts", replay: 5, soak: 5, ratio: 1, passed: true }
    });
  });

  it("fails on a note citing another batch, even if it would only be set aside", () => {
    const calls = [
      good("a"),
      { ...read({ notes: [note("A", [ids[0]!]), note("B", ["x"])] }), requestId: "b" }
    ];
    const bars = n2Bars(calls, { expect: 2, storedCounts: { a: 2, b: 1 } });
    expect(bars.idsInBatch).toMatchObject({ wrongIdItems: 1, passed: false });
    expect(bars.passed).toBe(false);
    expect(bars.partialRepairs).toBe(1);
  });

  it("fails on a whole-answer re-ask, a malformed answer and a call not decoded under the grammar", () => {
    const base = { expect: 2, storedCounts: { a: 2, b: 2 } };
    const nothing = { ...read({ notes: [note("B", ["x"])] }), requestId: "b" };
    expect(n2Bars([good("a"), nothing], base)).toMatchObject({ failedJobs: 1, passed: false });
    const malformed = { ...read("{"), requestId: "b" };
    expect(n2Bars([good("a"), malformed], base)).toMatchObject({ noErrors: false, passed: false });
    const dropped = { ...good("b"), schemaMode: "none" };
    expect(n2Bars([good("a"), dropped], base).decodedUnderGrammar).toMatchObject({
      grammar: 1,
      passed: false
    });
  });

  it("fails when the notes per batch drift past 15 %, or the arm is short or has no basis", () => {
    const calls = [good("a", 2), good("b", 2)];
    expect(n2Bars(calls, { expect: 2, storedCounts: { a: 3, b: 3 } }).notesPerBatch.passed).toBe(
      false
    );
    expect(n2Bars(calls, { expect: 2, storedCounts: { a: 2, b: 2 } }).passed).toBe(true);
    expect(n2Bars(calls, { expect: 30, storedCounts: { a: 2, b: 2 } }).passed).toBe(false);
    const noBasis = n2Bars(
      calls.map((entry) => ({ ...entry, outputTokens: null })),
      { expect: 2 }
    );
    expect(noBasis.notesPerBatch).toMatchObject({ basis: "none", ratio: null, passed: false });
  });

  it("falls back to the output tokens against the soak's when no stored counts are given", () => {
    const calls = [
      { ...good("a"), outputTokens: 110, soakOutputTokens: 100 },
      { ...good("b"), outputTokens: 95, soakOutputTokens: 100 }
    ];
    expect(n2Bars(calls, { expect: 2 }).notesPerBatch).toMatchObject({
      basis: "output-tokens",
      replay: 205,
      soak: 200,
      withinTolerance: true,
      passed: false
    });
  });

  it("is pending, never passed, on the output-tokens stand-in", () => {
    const calls = [
      { ...good("a"), outputTokens: 110, soakOutputTokens: 100 },
      { ...good("b"), outputTokens: 95, soakOutputTokens: 100 }
    ];
    expect(n2Bars(calls, { expect: 2 })).toMatchObject({
      passed: false,
      verdict: "pending_stored_counts"
    });
    // A failed mechanical bar is a failure, whatever the missing counts.
    const nothing = { ...read({ notes: [note("B", ["x"])] }), requestId: "b" };
    expect(n2Bars([good("a"), nothing], { expect: 2 }).verdict).toBe("failed");
    expect(n2Bars(calls, { expect: 2, storedCounts: { a: 2, b: 2 } }).verdict).toBe("passed");
  });

  it("counts batches that answered no note where the soak stored some", () => {
    // Pooled counts stay inside 15 % (11 against 10) although one batch lost all its notes.
    const calls = [good("a", 0), good("b", 11)];
    const bars = n2Bars(calls, { expect: 2, storedCounts: { a: 2, b: 8 } });
    expect(bars.notesPerBatch).toMatchObject({ withinTolerance: true, emptyWhereStored: 1 });
  });
});

describe("the grounding sample", () => {
  it("cuts the chunk texts out of the prompt by id", () => {
    expect(chunkTexts(request("r1").prompt, ids)).toEqual({
      [ids[0]!]: "Text of chunk 1.",
      [ids[1]!]: "Text of chunk 2.\n\nEnd"
    });
  });

  it("never labels a note changed when N1 did not answer that batch (random batches)", () => {
    const requests = new Map([
      ["soak", request("soak")],
      ["random", { ...request("random"), group: "random" }]
    ]);
    const answerOf = (id: string, titles: string[]) =>
      call(id, { notes: titles.map((title) => note(title, [ids[0]!])) });
    const entries = [
      { call: answerOf("soak", ["S1", "S2"]), titles: ["S1", "S2"] },
      { call: answerOf("random", ["R1", "R2", "R3"]), titles: ["R1", "R2", "R3"] }
    ].map(({ call: entry }) => ({
      call: entry,
      classified: classifyCall(entry, requests.get(entry.requestId)!)
    }));
    // N1 ran the soak batch only, and kept S1 but not S2: S2 is the one note the narrowing changed.
    const n1 = new Map([["soak", new Set(["S1"])]]);
    const sample = groundingSample(entries, requests, n1, 10);
    const label = (title: string) => sample.find((entry) => entry.title === title)?.versusN1;
    expect(label("S2")).toBe("changed");
    expect(label("S1")).toBe("same");
    expect(["R1", "R2", "R3"].map(label)).toEqual(["none", "none", "none"]);
    // The one changed note comes first, whatever the hash order of the random batch's notes.
    expect(sample[0]?.title).toBe("S2");
    expect(sample.map((entry) => entry.versusN1)).toEqual([
      "changed",
      "none",
      "none",
      "none",
      "same"
    ]);
    const markdown = sampleMarkdown(sample);
    expect(markdown).toContain("1 changed against N1's answer");
    expect(markdown).toContain("3 from batches N1 did not run");
    expect(markdown.match(/, changed\)/gu)).toHaveLength(1);
  });

  it("picks the notes N1 did not keep first, in a fixed order, and writes them with their chunks", () => {
    const answer = call("r1", {
      notes: ["A", "B", "C", "D"].map((title) => note(title, [ids[1]!]))
    });
    const requests = new Map([["r1", request("r1")]]);
    const classified = classifyCall(answer, requests.get("r1")!);
    const n1 = new Map([["r1", new Set(["A", "B"])]]);
    const sample = groundingSample([{ call: answer, classified }], requests, n1, 3);
    expect(sample).toHaveLength(3);
    expect(sample.slice(0, 2).every((entry) => entry.versusN1 === "changed")).toBe(true);
    expect(sample[2]?.versusN1).toBe("same");
    expect(sample.map((entry) => entry.title)).toEqual(
      groundingSample([{ call: answer, classified }], requests, n1, 3).map((entry) => entry.title)
    );
    expect(sampleMarkdown(sample)).toContain(`Chunk ${ids[1]}:`);
  });
});

describe("the narrowed arm's schema module", () => {
  const answer = { name: "atomic_notes", contract: AtomicNoteGenerationOutputSchema };

  it("enumerates the request's chunk ids and keeps the static grammar without them", () => {
    const narrowed = schemaForContract("atomic_notes", answer, request("r1"));
    expect(JSON.stringify(narrowed?.schema)).toContain(ids[1]!);
    expect(narrowed).toEqual(toGrammarJsonSchema(atomicNotesCallSchema(ids)!, "atomic_notes"));
    const wide = schemaForContract("atomic_notes", answer, { callInputs: {} });
    expect(wide).toEqual(toGrammarJsonSchema(AtomicNoteGenerationOutputSchema, "atomic_notes"));
    expect(JSON.stringify(wide?.schema)).not.toContain(ids[1]!);
  });
});
