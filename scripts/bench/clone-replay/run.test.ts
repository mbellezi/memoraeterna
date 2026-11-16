import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AiTaskRequest, AiTaskResult } from "@app/ai";

import { sampleRequest } from "./fixtures/sample-request.ts";
import { writeJson } from "./request.ts";
import {
  adapterRequest,
  assertSlotFree,
  contractObjects,
  loadSchemaSource,
  parseRunOptions,
  readRequestFiles,
  replayCall,
  runReplay,
  RunRefusal,
  summarizeCalls,
  type CallRecord,
  type RunDependencies,
  type RunOptions
} from "./run.ts";

/** A writer that answers from a script and remembers what it was sent. */
function fakeWriter(
  answer: (request: AiTaskRequest) => Partial<AiTaskResult> | Error,
  schema = true
) {
  const sent: AiTaskRequest[] = [];
  return {
    sent,
    supportsSchema: () => schema,
    helperPid: () => undefined,
    async call(request: AiTaskRequest, onText: (delta: string) => void): Promise<AiTaskResult> {
      sent.push(request);
      const result = answer(request);
      if (result instanceof Error) throw result;
      onText("{");
      return {
        taskType: request.taskType,
        output: "",
        providerId: "local-mlx",
        modelId: "replay",
        runtime: "local",
        durationMs: 5,
        ...result
      } as AiTaskResult;
    }
  };
}

describe("the clone replay runner", () => {
  let root = "";
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "clone-replay-run-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("parses an arm, its knobs and the default lock of the data root", () => {
    const options = parseRunOptions(
      [
        "/inputs/graph",
        "--arm",
        "old",
        "--out",
        "/out",
        "--helper",
        "/helpers/old/memora-mlx-helper",
        "--temperature",
        "0",
        "--presence-penalty",
        "0",
        "--seed",
        "1",
        "--param",
        "topK=20",
        "--repeat",
        "3",
        "--data-root",
        "/data/.cache"
      ],
      {}
    );
    expect(options).toMatchObject({
      inputs: "/inputs/graph",
      arm: "old",
      out: "/out",
      schema: "product",
      helper: "/helpers/old/memora-mlx-helper",
      catalog: "m9b4",
      repeat: 3,
      wait: false,
      lock: "/data/.cache/f2/LOCAL_MODEL_BUSY",
      overrides: { topK: 20, temperature: 0, presencePenalty: 0, seed: 1 }
    });
    expect(
      parseRunOptions(["/i", "--arm", "U1", "--out", "/o", "--schema", "none"], {}).schema
    ).toBe("none");
    expect(() => parseRunOptions(["/i", "--out", "/o"], {})).toThrow(/--arm/u);
    expect(() => parseRunOptions(["/i", "--arm", "a b", "--out", "/o"], {})).toThrow(/--arm/u);
  });

  it("refuses to start while the lock is held or another local model runs", async () => {
    const lock = join(root, "LOCAL_MODEL_BUSY");
    await expect(assertSlotFree(lock, () => [])).resolves.toBeUndefined();
    await writeFile(lock, "soak:soak7-e1 pid 26991\n");
    await expect(assertSlotFree(lock, () => [])).rejects.toThrow(RunRefusal);
    await expect(assertSlotFree(lock, () => [])).rejects.toThrow(/soak:soak7-e1 pid 26991/u);
    await rm(lock);
    await expect(assertSlotFree(lock, () => ["123 memora-mlx-helper"])).rejects.toThrow(
      /Other local-model processes/u
    );
  });

  it("sends the soak's parameters under the arm's overrides, and the product's grammar per contract", async () => {
    const product = await loadSchemaSource("product");
    const none = await loadSchemaSource("none");
    const graph = sampleRequest();
    const judge = sampleRequest({
      id: "judge-1",
      kind: "judge",
      contract: "source_judge",
      taskType: "reranking"
    });
    // The graph states a static grammar; the source judge states `grammar: false`, so none (as in the soak).
    expect(product(graph.contract, contractObjects.knowledge_graph, graph)).not.toBeNull();
    expect(product(judge.contract, contractObjects.source_judge, judge)).toBeNull();
    expect(none(graph.contract, contractObjects.knowledge_graph, graph)).toBeNull();
    const sent = adapterRequest(graph, { temperature: 0, seed: 1 }, null);
    expect(sent.parameters).toEqual({ temperature: 0, maxTokens: 4096, seed: 1 });
    expect(sent.input).toBe(graph.input);
    expect(sent.workloadClass).toBe("write-quality");
    expect(sent.outputSchema).toBeUndefined();
  });

  it("marks a call faithful only at the soak's input tokens and keeps the raw answer", async () => {
    const product = await loadSchemaSource("product");
    const exact = fakeWriter(() => ({
      output: '{"entities":[],"relations":[]}',
      inputTokens: 1020,
      outputTokens: 300,
      schemaMode: "grammar"
    }));
    const record = await replayCall({
      writer: exact,
      request: sampleRequest(),
      repeat: 0,
      arm: "old",
      overrides: {},
      schemaSource: product
    });
    expect(record).toMatchObject({
      key: "sample-1#0",
      fidelity: "faithful",
      outputTokensMatch: true,
      schemaOffered: true,
      schemaMode: "grammar",
      jsonParses: true,
      productParses: true,
      error: null
    });
    expect(exact.sent[0]?.outputSchema).toBeDefined();

    const drifted = fakeWriter(() => ({
      output: '{"entities":[{"key":"e1","name":"PAS< 60}',
      inputTokens: 1019,
      outputTokens: 280
    }));
    const broken = await replayCall({
      writer: drifted,
      request: sampleRequest(),
      repeat: 1,
      arm: "old",
      overrides: {},
      schemaSource: product
    });
    expect(broken).toMatchObject({
      fidelity: "indicative",
      outputTokensMatch: false,
      jsonParses: false
    });
    expect(broken.output).toBe('{"entities":[{"key":"e1","name":"PAS< 60}');

    const failing = await replayCall({
      writer: fakeWriter(() => new Error("stalled")),
      request: sampleRequest(),
      repeat: 2,
      arm: "old",
      overrides: {},
      schemaSource: product
    });
    expect(failing).toMatchObject({ fidelity: "indicative", error: "Error: stalled", output: "" });

    const noSchema = fakeWriter(() => ({ output: "{}", inputTokens: 1020 }), false);
    const plain = await replayCall({
      writer: noSchema,
      request: sampleRequest(),
      repeat: 0,
      arm: "old",
      overrides: {},
      schemaSource: product
    });
    expect(plain.schemaOffered).toBe(false);
    expect(noSchema.sent[0]?.outputSchema).toBeUndefined();
    expect(summarizeCalls([record, broken, failing, plain] as CallRecord[])).toMatchObject({
      calls: 4,
      errors: 1,
      faithful: 2,
      indicative: 2,
      jsonParses: 2
    });
  });

  it("reads request files and leaves out the index and the vectors side files", async () => {
    const folder = join(root, "inputs-read");
    await mkdir(folder, { recursive: true });
    await writeJson(join(folder, "sample-1.json"), sampleRequest());
    await writeJson(join(folder, "index.json"), { kind: "graph" });
    await writeJson(join(folder, "i1.vectors.json"), []);
    expect((await readRequestFiles(folder)).map((request) => request.id)).toEqual(["sample-1"]);
    await writeJson(join(folder, "bad.json"), { version: 2 });
    await expect(readRequestFiles(folder)).rejects.toThrow(/bad\.json is not a request file/u);
  });

  it("refuses an export folder without its index.json (a kind that failed half-written)", async () => {
    const folder = join(root, "inputs-unfinished");
    await mkdir(folder, { recursive: true });
    await writeJson(join(folder, "sample-1.json"), sampleRequest());
    await expect(readRequestFiles(folder)).rejects.toThrow(/no index\.json/u);
  });

  it("runs an arm under the slot, appends every call and resumes without sending a call twice", async () => {
    const inputs = join(root, "inputs-run");
    await mkdir(inputs, { recursive: true });
    await writeJson(join(inputs, "index.json"), { kind: "graph" });
    await writeJson(join(inputs, "sample-1.json"), sampleRequest());
    await writeJson(join(inputs, "sample-2.json"), sampleRequest({ id: "sample-2" }));
    const helper = join(root, "memora-mlx-helper");
    await writeFile(helper, "binary");
    const modelDir = join(root, "model");
    await mkdir(modelDir, { recursive: true });
    const writer = fakeWriter(() => ({ output: "{}", inputTokens: 1020, outputTokens: 300 }));
    let slots = 0;
    let disposed = 0;
    const deps: RunDependencies = {
      async openWriter() {
        return {
          ...writer,
          helperSha256: null,
          capabilities: ["schema"],
          dispose: async () => {
            disposed += 1;
          }
        };
      },
      async withSlot<T>(_options: RunOptions, work: () => Promise<T>): Promise<T> {
        slots += 1;
        return work();
      },
      log: () => undefined
    };
    const options = parseRunOptions(
      [
        inputs,
        "--arm",
        "new",
        "--out",
        join(root, "out"),
        "--helper",
        helper,
        "--model-dir",
        modelDir,
        "--repeat",
        "2"
      ],
      {}
    );
    const first = await runReplay(options, deps);
    expect(first).toMatchObject({ sent: 4, skipped: 0 });
    expect(writer.sent).toHaveLength(4);
    const again = await runReplay(options, deps);
    expect(again).toMatchObject({ sent: 0, skipped: 4 });
    expect(writer.sent).toHaveLength(4);
    expect(slots).toBe(1);
    expect(disposed).toBe(1);
    const lines = (await readFile(join(root, "out", "new", "calls.ndjson"), "utf8"))
      .trim()
      .split("\n");
    expect(lines.map((line) => (JSON.parse(line) as CallRecord).key)).toEqual([
      "sample-1#0",
      "sample-1#1",
      "sample-2#0",
      "sample-2#1"
    ]);
    const summary = JSON.parse(
      await readFile(join(root, "out", "new", "summary.json"), "utf8")
    ) as {
      calls: number;
      faithful: number;
      helperSha256: string;
    };
    expect(summary).toMatchObject({ calls: 4, faithful: 4 });
    expect(summary.helperSha256).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("refuses to resume an arm under another helper, override or schema module", async () => {
    const inputs = join(root, "inputs-resume");
    await mkdir(inputs, { recursive: true });
    await writeJson(join(inputs, "index.json"), { kind: "graph" });
    await writeJson(join(inputs, "sample-1.json"), sampleRequest());
    await writeJson(join(inputs, "sample-2.json"), sampleRequest({ id: "sample-2" }));
    const oldHelper = join(root, "helper-old");
    const newHelper = join(root, "helper-new");
    await writeFile(oldHelper, "old binary");
    await writeFile(newHelper, "new binary");
    const writer = fakeWriter(() => ({ output: "{}", inputTokens: 1020 }));
    const deps: RunDependencies = {
      async openWriter() {
        return { ...writer, helperSha256: null, capabilities: [], dispose: async () => undefined };
      },
      async withSlot<T>(_options: RunOptions, work: () => Promise<T>): Promise<T> {
        return work();
      },
      log: () => undefined
    };
    const out = join(root, "out-resume");
    const options = (...extra: string[]) =>
      parseRunOptions([inputs, "--arm", "g2b", "--out", out, "--model-dir", root, ...extra], {});
    // Interrupted after one call under the old helper.
    await runReplay(options("--helper", oldHelper, "--limit", "1"), deps);
    expect(writer.sent).toHaveLength(1);
    await expect(runReplay(options("--helper", newHelper), deps)).rejects.toThrow(
      /another configuration \(helperSha256 differ\)/u
    );
    await expect(
      runReplay(options("--helper", oldHelper, "--temperature", "0"), deps)
    ).rejects.toThrow(/overrides differ/u);
    const schemaModule = join(root, "schema-resume.ts");
    await writeFile(schemaModule, "export const schemaForContract = () => null;\n");
    await expect(
      runReplay(options("--helper", oldHelper, "--schema", schemaModule), deps)
    ).rejects.toThrow(/schema, schemaSha256 differ/u);
    expect(writer.sent).toHaveLength(1);
    // The same configuration resumes and sends only the call still owed.
    await expect(runReplay(options("--helper", oldHelper), deps)).resolves.toMatchObject({
      sent: 1,
      skipped: 1
    });
    // Overrides compare by value, not by the order they were given in.
    const withParams = parseRunOptions(
      [
        inputs,
        "--arm",
        "params",
        "--out",
        out,
        "--model-dir",
        root,
        "--helper",
        oldHelper,
        "--param",
        "topK=20",
        "--param",
        "topP=0.8",
        "--limit",
        "1"
      ],
      {}
    );
    await runReplay(withParams, deps);
    const reordered = parseRunOptions(
      [
        inputs,
        "--arm",
        "params",
        "--out",
        out,
        "--model-dir",
        root,
        "--helper",
        oldHelper,
        "--param",
        "topP=0.8",
        "--param",
        "topK=20"
      ],
      {}
    );
    await expect(runReplay(reordered, deps)).resolves.toMatchObject({ sent: 1, skipped: 1 });
  });

  it("sends only the requests of the groups asked for", async () => {
    const inputs = join(root, "inputs-groups");
    await mkdir(inputs, { recursive: true });
    await writeJson(join(inputs, "index.json"), { kind: "graph" });
    await writeJson(join(inputs, "a.json"), sampleRequest({ id: "a", group: "failed-job" }));
    await writeJson(join(inputs, "b.json"), sampleRequest({ id: "b", group: "control" }));
    const helper = join(root, "helper-groups");
    await writeFile(helper, "binary");
    const writer = fakeWriter(() => ({ output: "{}", inputTokens: 1020 }));
    const deps: RunDependencies = {
      async openWriter() {
        return { ...writer, helperSha256: null, capabilities: [], dispose: async () => undefined };
      },
      async withSlot<T>(_options: RunOptions, work: () => Promise<T>): Promise<T> {
        return work();
      },
      log: () => undefined
    };
    const options = parseRunOptions(
      [
        inputs,
        "--arm",
        "g",
        "--out",
        join(root, "out-groups"),
        "--helper",
        helper,
        "--model-dir",
        root,
        "--groups",
        "failed-job"
      ],
      {}
    );
    expect(options.groups).toEqual(["failed-job"]);
    await runReplay(options, deps);
    expect(writer.sent.map((request) => request.input)).toEqual([sampleRequest().input]);
  });
});
