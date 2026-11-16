import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { composeInput } from "../replay-cassette.ts";
import {
  buildRequest,
  captureGraphBatches,
  graphInputsFromChunks,
  judgePairKey,
  loadGraphBuilder,
  lostCharacterHits,
  namingExposure,
  parseExportOptions,
  requestParameters,
  rowsByInputHash,
  soakLink,
  type NamingChangeSet,
  type NamingRename,
  type SoakDbRow,
  type StoredText
} from "./export.ts";
import { requestFileSchema, sha256Hex } from "./request.ts";

/** The synthetic dump the exports' pure steps run on (no clone, no database). */
interface Dump {
  contentLanguage: string;
  source: { id: string; title: string; language: string };
  documentId: string;
  chunks: Array<{ id: string; chunkIndex: number; content: string }>;
  naming: {
    changeSets: NamingChangeSet[];
    renames: NamingRename[];
    parents: Array<[string, string]>;
  };
  storedTexts: StoredText[];
}

const dump = JSON.parse(
  readFileSync(new URL("./fixtures/clone-dump.json", import.meta.url), "utf8")
) as Dump;

function soakRow(overrides: Partial<SoakDbRow> = {}): SoakDbRow {
  return {
    id: "89539a1e-0000-4000-8000-000000000001",
    jobId: "c232cb5f-0000-4000-8000-000000000001",
    taskType: "knowledge-graph-generation",
    provider: "local-mlx",
    operation: "graph_source_chunks",
    attempt: 0,
    isRepair: false,
    inputTokens: 1020,
    outputTokens: 412,
    inputHash: null,
    schemaMode: "grammar",
    workloadClass: "write-quality",
    parameters: {
      temperature: 0.7,
      topP: 0.8,
      topK: 20,
      presencePenalty: 1.5,
      maxTokens: 16384,
      requestOptions: { grammar: { steps: 414 } }
    },
    startedAt: new Date("2026-11-14T03:00:00.000Z"),
    ...overrides
  };
}

describe("the clone exports on a fixture dump", () => {
  it("parses its kinds and defaults (the card's jobs, rows and sources)", () => {
    const options = parseExportOptions(["all", "--data-root", "/data/.cache"]);
    expect(options.kinds).toEqual([
      "areas",
      "judge",
      "graph",
      "notes",
      "naming-exposure",
      "persisted-loss"
    ]);
    expect(options.clone).toBe("/data/.cache/f4/scratch/soak24b-repairs-20261115T015041Z");
    expect(options.out).toBe("/data/.cache/f5/repairs/replay-inputs");
    expect(options.graphJob).toBe("c232cb5f");
    expect(options.graphRow).toBe("89539a1e");
    expect(options.ltSources).toEqual(["67ed0aea", "d966cac0"]);
    expect(options.noteJobs).toHaveLength(5);
    expect(options.controls).toBe(20);
    expect(options.randomNotes).toBe(25);
    expect(parseExportOptions(["graph", "--legacy-graph", "head"]).legacyGraph).toBeNull();
    expect(() => parseExportOptions(["summaries"])).toThrow(/Unknown kind/u);
    expect(() => parseExportOptions([])).toThrow(/Name the kinds/u);
  });

  it("captures every first graph prompt of a source's chunks with no model, in batch order", async () => {
    const builder = await loadGraphBuilder(null);
    const inputs = graphInputsFromChunks(dump.source, dump.chunks);
    expect(inputs[1]?.title).toBe(`${dump.source.title} — excerpt 2`);
    const positions = new Map(dump.chunks.map((chunk) => [chunk.id, chunk.chunkIndex]));
    const batches = await captureGraphBatches(
      builder,
      dump.source,
      inputs,
      "source_chunks",
      positions,
      dump.contentLanguage
    );
    expect(batches.length).toBeGreaterThanOrEqual(1);
    expect(batches.map((batch) => batch.batchIndex)).toEqual(batches.map((_, index) => index));
    expect(batches.every((batch) => batch.operation === "graph_source_chunks")).toBe(true);
    const all = batches.map((batch) => batch.prompt).join("\n");
    for (const chunk of dump.chunks) expect(all).toContain(chunk.content);
    // The same inputs give the same prompts: the capture is deterministic.
    const again = await captureGraphBatches(
      builder,
      dump.source,
      inputs,
      "source_chunks",
      positions,
      dump.contentLanguage
    );
    expect(again.map((batch) => batch.prompt)).toEqual(batches.map((batch) => batch.prompt));
  });

  it("links a rebuilt prompt to the soak row whose input hash it has, and says when it differs", async () => {
    const builder = await loadGraphBuilder(null);
    const positions = new Map(dump.chunks.map((chunk) => [chunk.id, chunk.chunkIndex]));
    const [batch] = await captureGraphBatches(
      builder,
      dump.source,
      graphInputsFromChunks(dump.source, dump.chunks),
      "source_chunks",
      positions,
      dump.contentLanguage
    );
    const prompt = batch!.prompt;
    const sha = sha256Hex(composeInput(prompt, dump.contentLanguage));
    const exact = soakRow({ inputHash: sha });
    const other = soakRow({
      id: "11111111-0000-4000-8000-000000000001",
      inputHash: "0".repeat(64)
    });
    const byHash = rowsByInputHash([other, exact, soakRow({ inputHash: null })]);
    expect(byHash.get(sha)).toEqual([exact]);
    expect(soakLink(exact, sha)?.inputHashMatch).toBe(true);
    expect(soakLink(other, sha)?.inputHashMatch).toBe(false);
    expect(soakLink(soakRow({ inputHash: null }), sha)?.inputHashMatch).toBeNull();
    expect(soakLink(null, sha)).toBeNull();

    const request = buildRequest({
      kind: "graph",
      id: "failed-job-6a1d2c3e-source_chunks-b0",
      group: "failed-job",
      contract: "knowledge_graph",
      taskType: "knowledge-graph-generation",
      operation: batch!.operation,
      workloadClass: "write-quality",
      language: dump.contentLanguage,
      prompt,
      maxOutputTokens: null,
      row: exact,
      builder: builder.name,
      callInputs: { sourceItemId: dump.source.id }
    });
    expect(requestFileSchema.parse(request)).toEqual(request);
    expect(request.input).toBe(composeInput(prompt, dump.contentLanguage));
    expect(request.inputSha256).toBe(sha);
    expect(request.soak).toMatchObject({ inputTokens: 1020, inputHashMatch: true });
    expect(request.parameterSource).toBe("soak-row");
    expect(request.parameters).toEqual({
      temperature: 0.7,
      topP: 0.8,
      topK: 20,
      presencePenalty: 1.5,
      maxTokens: 16384
    });
  });

  it("falls back to the catalog parameters when no soak row carries any", () => {
    const notes = requestParameters(null, "atomic-note-generation", "atomic_note_generation", 2000);
    expect(notes.parameterSource).toBe("catalog");
    expect(typeof notes.parameters.temperature).toBe("number");
    expect(notes.parameters.maxTokens).toBeLessThanOrEqual(2000);
    const graph = requestParameters(
      soakRow({ parameters: {} }),
      "knowledge-graph-generation",
      "graph_source_chunks",
      null
    );
    expect(graph.parameterSource).toBe("catalog");
  });

  it("keys a judge pair as the matcher does, whichever root it starts from", () => {
    const left = "aaaaaaaa-0000-4000-8000-000000000001";
    const right = "bbbbbbbb-0000-4000-8000-000000000002";
    const fingerprints = { [left]: "fp-left", [right]: "fp-right" };
    const key = judgePairKey({
      root: right,
      candidate: left,
      configuration: "conf",
      fingerprints,
      noteFingerprints: ["n2", "n1"]
    });
    expect(key).toBe(
      sha256Hex(
        JSON.stringify({
          roots: [left, right],
          configuration: "conf",
          inputs: ["fp-left", "fp-right"],
          notes: ["n1", "n2"],
          regeneration: null
        })
      )
    );
    expect(
      judgePairKey({
        root: left,
        candidate: right,
        configuration: "conf",
        fingerprints,
        noteFingerprints: ["n1", "n2"]
      })
    ).toBe(key);
    expect(
      judgePairKey({
        root: left,
        candidate: right,
        configuration: "other",
        fingerprints,
        noteFingerprints: ["n1", "n2"]
      })
    ).not.toBe(key);
  });

  it("counts children named in the same job as their already-named parent, not a provisional one", () => {
    // f2 carries a TF-IDF draft before the job renames it: the product never holds a provisional
    // title (topic-naming.ts sets parentHeldTitle only for a named parent), so a3 is not a case.
    const jobs = namingExposure(
      dump.naming.changeSets,
      dump.naming.renames,
      new Map(dump.naming.parents)
    );
    expect(jobs).toHaveLength(2);
    const [job, single] = jobs;
    expect(job).toMatchObject({
      jobId: "8c000000-0000-4000-8000-000000000001",
      changeSets: 2,
      renamed: 5,
      parentInJob: 3,
      parentLater: 3,
      heldParent: 2
    });
    expect(job!.cases).toEqual([
      {
        child: "9d000000-0000-4000-8000-0000000000a1",
        parent: "9d000000-0000-4000-8000-0000000000f1"
      },
      {
        child: "9d000000-0000-4000-8000-0000000000a2",
        parent: "9d000000-0000-4000-8000-0000000000f1"
      }
    ]);
    expect(single).toMatchObject({ renamed: 1, parentInJob: 0, heldParent: 0 });
    expect(single!.jobId.startsWith("change-set:")).toBe(true);
  });

  it("finds stored text that lost the space before '<' and checks the chunks hold the spaced form", () => {
    const hits = lostCharacterHits(
      dump.storedTexts,
      dump.chunks.map((chunk) => chunk.content)
    );
    expect(hits.map((hit) => [hit.table, hit.stored, hit.chunkHasSpacedForm])).toEqual([
      ["atomic_notes", "PAS< 130", true],
      ["entities", "x< y", false]
    ]);
    expect(hits[0]!.context).toContain("PAS< 130");
  });
});
