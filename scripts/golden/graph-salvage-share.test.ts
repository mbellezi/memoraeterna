import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  aliasesOfPrompt,
  listGraphAnswerEntities,
  measureGraphShare,
  measureSalvageShare,
  recogniseGraphPrompt,
  repairSalvageShare,
  shippedGraphCatalog,
  type GraphPromptTemplate
} from "./graph-salvage-share.ts";

const extraction = (aliases = '["c1","c2"]') =>
  `Extract knowledge graph elements only from the source excerpts below.\n` +
  `The only allowed evidence aliases in this batch are: ${aliases}. Never output any other alias.\n` +
  `Source title: Synthetic`;
const repair = (previous: string) =>
  `The previous knowledge-graph response was invalid or incomplete.\n` +
  `The only allowed evidence aliases in this batch are: ["c1","c2"]. Never output any other alias.\n` +
  `Previous invalid output:\n${previous}`;
const entity = (key: string) => ({
  key,
  type: "Concept",
  identityDescription: "A concept.",
  canonicalName: key,
  aliases: [],
  confidence: 0.9,
  evidenceChunkIds: ["c1"]
});
const relation = (subject: string, object: string) => ({
  subjectEntityKey: subject,
  predicate: "relates_to",
  displayLabel: "Relates to",
  definition: "The subject relates to the object.",
  objectEntityKey: object,
  confidence: 0.8,
  evidenceChunkIds: ["c2"]
});

let directory: string;
let counter = 0;
const addEntry = async (taskType: string, input: string, ...outputs: string[]) => {
  counter += 1;
  const key = counter.toString(16).padStart(64, "0");
  const folder = join(directory, "entries", key.slice(0, 2));
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, `${key}.json`),
    JSON.stringify({
      format: "memora-ai-cassette-entry",
      version: 1,
      key,
      taskType,
      request: { input },
      responses: outputs.map((output) => ({ output }))
    })
  );
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "memora-salvage-share-"));
  counter = 0;
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("aliasesOfPrompt", () => {
  it("reads the alias list the prompt allows", () => {
    expect([...aliasesOfPrompt(extraction()).keys()]).toEqual(["c1", "c2"]);
    expect(aliasesOfPrompt("no aliases here").size).toBe(0);
  });
});

describe("measureSalvageShare", () => {
  it("counts the answers the strict parse rejects and the share salvage keeps with no call", async () => {
    const clean = JSON.stringify({ entities: [entity("e1")], relations: [] });
    const badRelation = JSON.stringify({
      entities: [entity("e1"), entity("e2")],
      relations: [relation("e1", "e2"), relation("e1", "ghost"), relation("e2", "e2")]
    });
    const nothingValid = JSON.stringify({ entities: [{ key: "e1" }], relations: [] });
    await addEntry("knowledge-graph-generation", extraction(), clean);
    await addEntry("knowledge-graph-generation", `${extraction()} one`, badRelation);
    await addEntry("knowledge-graph-generation", `${extraction()} two`, '{"entities":[');
    await addEntry("knowledge-graph-generation", `${extraction()} three`, nothingValid);
    // A repair entry: its response is one more extraction answer, and it counts as a recorded repair.
    await addEntry("knowledge-graph-generation", repair(badRelation), clean);
    // Other prompts and other tasks are not extraction.
    await addEntry("knowledge-graph-generation", "Match entities only when {}", '{"matches":[]}');
    await addEntry("summarization", extraction(), "text");

    const report = await measureSalvageShare(directory);
    expect(report).toMatchObject({
      answers: 5,
      repairAnswers: 1,
      recordedRepairs: 1,
      strictFailures: 3,
      invalidJson: 1,
      salvageKept: 1,
      salvageEmpty: 1,
      keptShareOfValidJson: 0.5,
      dropped: { unknown_entity_key: 1, self_relation: 1 },
      items: { entitiesReceived: 2, entitiesKept: 2, relationsReceived: 3, relationsKept: 1 }
    });
    expect(report.keptShareOfFailures).toBeCloseTo(1 / 3);
  });

  it("reports no share when nothing was rejected", async () => {
    await addEntry(
      "knowledge-graph-generation",
      extraction(),
      JSON.stringify({ entities: [entity("e1")], relations: [] })
    );
    const report = await measureSalvageShare(directory);
    expect(report).toMatchObject({
      answers: 1,
      strictFailures: 0,
      keptShareOfValidJson: null,
      keptShareOfFailures: null
    });
  });
});

describe("recognition by prompt id (the A/B's guard)", () => {
  /** A catalog that holds T183's windowed prompt: its id is the spec's, its text here is invented. */
  const windowed: GraphPromptTemplate[] = [
    ...shippedGraphCatalog(),
    {
      id: "graph.source_window",
      template:
        "Extract knowledge graph elements from every passage of the window below.\nMore text."
    },
    {
      id: "graph.source_window.repair",
      template: "The coverage of the window was incomplete: cover only these aliases.\n%missing%"
    }
  ];
  const windowPrompt = (aliases = '["c1","c2"]') =>
    `Extract knowledge graph elements from every passage of the window below.\n` +
    `The only allowed evidence aliases in this batch are: ${aliases}. Never output any other alias.`;
  const windowRepair =
    `The coverage of the window was incomplete: cover only these aliases.\n["c2"]\n` +
    `The only allowed evidence aliases in this batch are: ["c2"]. Never output any other alias.`;

  it("knows today's extraction and repair prompts by their opening line and the rendered input kind", () => {
    expect(recogniseGraphPrompt(extraction())).toEqual({
      kind: "known",
      id: "graph.source_chunks",
      repair: false
    });
    expect(recogniseGraphPrompt(repair("{}"))).toEqual({ kind: "unknown" });
    expect(
      recogniseGraphPrompt(
        "The previous knowledge-graph response was invalid or incomplete. Correct it using only the source excerpts below."
      )
    ).toEqual({ kind: "known", id: "graph.source_chunks.repair", repair: true });
    // The same sentence over atomic notes is another input kind: not a source-excerpts prompt.
    expect(
      recogniseGraphPrompt("Extract knowledge graph elements only from the atomic notes below.")
    ).toEqual({ kind: "unknown" });
    // The output-language paragraph in front of it does not matter.
    expect(
      recogniseGraphPrompt(
        `Produce all natural-language response text in Brazilian Portuguese. x\n\n${extraction()}`
      )
    ).toMatchObject({ kind: "known", id: "graph.source_chunks" });
  });

  it("knows the windowed prompt and its repair when the catalog holds them, and not before", () => {
    expect(recogniseGraphPrompt(windowPrompt(), windowed)).toEqual({
      kind: "known",
      id: "graph.source_window",
      repair: false
    });
    expect(recogniseGraphPrompt(windowRepair, windowed)).toEqual({
      kind: "known",
      id: "graph.source_window.repair",
      repair: true
    });
    expect(recogniseGraphPrompt(windowPrompt())).toEqual({ kind: "unknown" });
  });

  it("calls two ids that match equally ambiguous and prefers the more specific match", () => {
    const twins: GraphPromptTemplate[] = [
      { id: "graph.source_chunks", template: "Read the %thing% now" },
      { id: "graph.source_window", template: "Read the %other% now" }
    ];
    expect(recogniseGraphPrompt("Read the lines now", twins)).toEqual({
      kind: "ambiguous",
      ids: ["graph.source_chunks", "graph.source_window"]
    });
    // A window template that leaves the input kind open does not take today's prompt from source_chunks.
    const open: GraphPromptTemplate[] = [
      ...shippedGraphCatalog(),
      {
        id: "graph.source_window",
        template: "Extract knowledge graph elements only from the %input_kind% below."
      }
    ];
    expect(recogniseGraphPrompt(extraction(), open)).toMatchObject({
      kind: "known",
      id: "graph.source_chunks"
    });
  });
});

describe("measureGraphShare", () => {
  const windowed: GraphPromptTemplate[] = [
    ...shippedGraphCatalog(),
    {
      id: "graph.source_window",
      template:
        "Extract knowledge graph elements from every passage of the window below.\nMore text."
    },
    {
      id: "graph.source_window.repair",
      template: "The coverage of the window was incomplete: cover only these aliases.\n%missing%"
    }
  ];
  const windowPrompt = (suffix = "") =>
    `Extract knowledge graph elements from every passage of the window below.\n` +
    `The only allowed evidence aliases in this batch are: ["c1","c2"]. Never output any other alias.${suffix}`;
  const clean = JSON.stringify({ entities: [entity("e1")], relations: [] });
  const badRelation = JSON.stringify({
    entities: [entity("e1"), entity("e2")],
    relations: [relation("e1", "e2"), relation("e1", "ghost")]
  });

  it("counts first answers, repairs and salvage per prompt id, each answer parsed by its own prompt's parser", async () => {
    // Today's prompt: one clean answer, one kept only by salvage, one empty after salvage.
    await addEntry("knowledge-graph-generation", extraction(), clean);
    await addEntry("knowledge-graph-generation", `${extraction()} b`, badRelation);
    await addEntry(
      "knowledge-graph-generation",
      `${extraction()} c`,
      JSON.stringify({ entities: [{ key: "e1" }], relations: [] })
    );
    await addEntry(
      "knowledge-graph-generation",
      "The previous knowledge-graph response was invalid or incomplete. Correct it using only the source excerpts below.\n" +
        'The only allowed evidence aliases in this batch are: ["c1","c2"]. Never output any other alias.',
      clean
    );
    // The windowed prompt: an `empty` list is part of its contract, so the clean answer with one passes its parser.
    const withEmpty = JSON.stringify({ entities: [entity("e1")], relations: [], empty: ["c2"] });
    await addEntry("knowledge-graph-generation", windowPrompt(), withEmpty);
    // The same answer under today's parser would be rejected for the extra key: that is why parsers differ.
    await addEntry("knowledge-graph-generation", extraction('["c1"]'), withEmpty);
    // A salvaged windowed answer (a relation to an unknown key) keeps its entities.
    await addEntry(
      "knowledge-graph-generation",
      windowPrompt(" b"),
      JSON.stringify({
        entities: [entity("e1")],
        relations: [relation("e1", "ghost")],
        empty: []
      })
    );
    await addEntry(
      "knowledge-graph-generation",
      'The coverage of the window was incomplete: cover only these aliases.\n["c2"]\n' +
        'The only allowed evidence aliases in this batch are: ["c2"]. Never output any other alias.',
      clean
    );
    // Not extraction: identity, another task.
    await addEntry("knowledge-graph-generation", "Match entities only when {}", '{"matches":[]}');
    await addEntry("summarization", extraction(), "text");

    const report = await measureGraphShare(directory, { catalog: windowed });
    expect(report.byPrompt["graph.source_chunks"]).toEqual({
      firstAnswers: 4,
      repairAnswers: 1,
      firstStrictFailures: 3,
      firstInvalidJson: 0,
      firstSalvageKept: 2,
      firstSalvageEmpty: 1
    });
    expect(report.byPrompt["graph.source_window"]).toEqual({
      firstAnswers: 2,
      repairAnswers: 1,
      firstStrictFailures: 1,
      firstInvalidJson: 0,
      firstSalvageKept: 1,
      firstSalvageEmpty: 0
    });
    expect(report.totals).toMatchObject({
      firstAnswers: 6,
      repairAnswers: 2,
      firstSalvageKept: 3
    });
    expect(report.unrecognized.count).toBe(0);
  });

  it("lists, and does not guess at, an extraction entry no id claims", async () => {
    await addEntry(
      "knowledge-graph-generation",
      "Extract knowledge graph elements only from the atomic notes below.\nsomething",
      '{"entities":[],"relations":[]}'
    );
    // Without the windowed template in the catalog, a windowed prompt that opens the same way is unknown too.
    await addEntry(
      "knowledge-graph-generation",
      "Extract knowledge graph elements only from the window below.",
      '{"entities":[],"relations":[]}'
    );
    const report = await measureGraphShare(directory);
    expect(report.unrecognized.count).toBe(2);
    expect(report.unrecognized.examples).toHaveLength(2);
    expect(report.totals.firstAnswers).toBe(0);
  });

  it("takes a parser per prompt id from its options", async () => {
    await addEntry("knowledge-graph-generation", windowPrompt(), clean);
    const rejecting = await measureGraphShare(directory, {
      catalog: windowed,
      parsers: {
        "graph.source_window": () => {
          throw new Error("rejected by the windowed contract");
        }
      }
    });
    expect(rejecting.byPrompt["graph.source_window"]).toMatchObject({
      firstAnswers: 1,
      firstStrictFailures: 1,
      firstSalvageKept: 1
    });
  });
});

describe("listGraphAnswerEntities (O1's cassette-only figure)", () => {
  it("lists the entities of first extraction answers as they are, without a parser or an identity", async () => {
    const withName = (name: string, aliases: string[]) => ({
      ...entity("k"),
      canonicalName: name,
      aliases
    });
    await addEntry(
      "knowledge-graph-generation",
      extraction(),
      JSON.stringify({ entities: [withName("UNESCO", ["ONU"]), { key: "bad" }], relations: [] })
    );
    // A rejected answer's entities still count; a repair and another task's entry do not.
    await addEntry(
      "knowledge-graph-generation",
      `${extraction()} b`,
      JSON.stringify({ entities: [withName("Paris", [])], relations: [{ junk: true }] })
    );
    await addEntry(
      "knowledge-graph-generation",
      "The previous knowledge-graph response was invalid or incomplete. Correct it using only the source excerpts below.",
      JSON.stringify({ entities: [withName("Repaired", [])], relations: [] })
    );
    await addEntry(
      "summarization",
      extraction(),
      JSON.stringify({ entities: [withName("X", [])] })
    );
    await addEntry("knowledge-graph-generation", `${extraction()} c`, "not json");
    const listed = await listGraphAnswerEntities(directory);
    expect(listed.map((item) => item.name).sort()).toEqual(["Paris", "UNESCO"]);
    expect(listed.find((item) => item.name === "UNESCO")).toEqual({
      name: "UNESCO",
      type: "Concept",
      aliases: ["ONU"]
    });
  });
});

describe("the repair and salvage share of one arm (4.3)", () => {
  it("is (repair calls + first answers kept only by salvage) over first extraction calls", () => {
    expect(
      repairSalvageShare({ firstCalls: 40, repairCalls: 3, salvageKeptFirstAnswers: 1 })
    ).toBeCloseTo(0.1);
    expect(repairSalvageShare({ firstCalls: 40, repairCalls: 0, salvageKeptFirstAnswers: 0 })).toBe(
      0
    );
  });

  it("is null, not 0, for an arm with no first call", () => {
    expect(
      repairSalvageShare({ firstCalls: 0, repairCalls: 2, salvageKeptFirstAnswers: 0 })
    ).toBeNull();
  });
});

/**
 * Opt-in check on the recorded failures (git-ignored library data): salvage keeps the great majority
 * of the answers the recording-era parse rejected. Point `MEMORA_SALVAGE_CASSETTES` at cassette
 * folders (comma separated), for example the four local-writer E6 cassettes (46 failing answers by
 * the lower-bound count, 41 expected to pass with no call) and `golden-small-f2` (Codex).
 */
const recorded = (process.env.MEMORA_SALVAGE_CASSETTES ?? "")
  .split(",")
  .map((folder) => folder.trim())
  .filter((folder) => folder && existsSync(join(folder, "cassette.json")));

describe.skipIf(recorded.length === 0)("recorded extraction failures", () => {
  it("are kept by salvage with no call for at least 85% of the valid-JSON ones", async () => {
    for (const folder of recorded) {
      const report = await measureSalvageShare(folder);
      console.info(
        `salvage share ${folder}: ${JSON.stringify({ ...report, cassette: undefined })}`
      );
      expect(report.strictFailures).toBeGreaterThan(0);
      expect(report.keptShareOfValidJson).toBeGreaterThanOrEqual(0.85);
    }
  });
});
