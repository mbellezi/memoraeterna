import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { grammarSchemaForContract } from "@app/domain";
import { afterAll, describe, expect, it, vi } from "vitest";

import { buildTopicAreasPrompt } from "../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import { requestEntries, subsetEntries, writeInputCassette } from "./areas-inputs.ts";
import { defaultAreasBounds, keptFor } from "./contracts/areas.ts";
import { classifyRecordedCall } from "./contracts/index.ts";
import { composeInput, readCassette } from "./replay-cassette.ts";
import { recorded, writeCassette } from "./test-fixtures.ts";

// The input cassettes of the Areas replay (SOAK24B repair R1): I6/I7 from a synthetic recording, and
// I1/I2 from request files shaped as card R0's `areas` export.

type Json = Record<string, unknown>;
const roots: string[] = [];
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

const areasBody = (units: number, pinned: Array<{ alias: string; title: string }> = []) =>
  buildTopicAreasPrompt({
    contentLanguage: "pt-BR",
    areas: defaultAreasBounds,
    pinned: pinned.map((area) => ({ ...area, description: null })),
    topics: Array.from({ length: units }, (_, index) => ({
      alias: `T${index + 1}`,
      titles: [`Nota ${index + 1}`]
    }))
  });

describe("the Areas input cassettes", () => {
  it("writes two first Areas prompts of 40 topics that the harness replays as Areas items", async () => {
    const root = await mkdtemp(join(tmpdir(), "memora-areas-inputs-"));
    roots.push(root);
    const source = recorded({
      taskType: "structured-output",
      body: areasBody(82),
      output: "{}",
      language: "pt-BR"
    });
    await writeCassette(join(root, "recording"), [source]);
    const entries = await subsetEntries(join(root, "recording"), source.key.slice(0, 8));
    expect(entries.map((entry) => entry.name)).toEqual(["odd", "even"]);

    // Written as a cassette, they read back as Areas items of 40 topics each.
    const out = join(root, "subsets");
    await writeInputCassette(out, entries);
    const calls = await readCassette(out, { runtime: "remote" });
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const classified = classifyRecordedCall(call);
      if (classified.kind !== "item") throw new Error(classified.kind);
      expect(classified.item.contract).toBe("areas");
      expect(classified.item.current).toContain('{"alias":"T40",');
      expect(classified.item.current).not.toContain('{"alias":"T41",');
    }
    await expect(subsetEntries(join(root, "recording"), "ffffffff")).rejects.toThrow(
      "0 recorded calls"
    );
  });

  it("writes R0's areas requests with the pinned Areas' kept children beside them", async () => {
    const root = await mkdtemp(join(tmpdir(), "memora-areas-inputs-"));
    roots.push(root);
    const requests = join(root, "requests");
    await mkdir(requests, { recursive: true });
    const request = (id: string, pinned: Array<{ alias: string; kept: number }>) => {
      const prompt = areasBody(
        30,
        pinned.map((area) => ({ alias: area.alias, title: `Área ${area.alias}` }))
      );
      return {
        version: 1,
        kind: "areas",
        id,
        group: "clone-tree",
        contract: "topic_areas",
        taskType: "structured-output",
        operation: "topic_areas",
        language: "pt-BR",
        prompt,
        input: composeInput(prompt, "pt-BR"),
        parameters: { temperature: 0.7 },
        callInputs: {
          input: {
            fixed: pinned.map((area) => ({
              alias: area.alias,
              kept: Array.from({ length: area.kept }, (_, n) => `kept-${n}`)
            }))
          }
        }
      };
    };
    await writeFile(join(requests, "i1.json"), JSON.stringify(request("i1", [])));
    const pinned = [
      { alias: "A1", kept: 16 },
      { alias: "A2", kept: 3 }
    ];
    await writeFile(join(requests, "i2.json"), JSON.stringify(request("i2", pinned)));
    await writeFile(join(requests, "i1.vectors.json"), "{}");
    await writeFile(join(requests, "index.json"), "{}");
    const entries = await requestEntries(requests);
    expect(entries.map((entry) => [entry.name, entry.kept])).toEqual([
      ["i1", undefined],
      ["i2", { A1: 16, A2: 3 }]
    ]);

    const out = join(root, "clone");
    await writeInputCassette(out, entries);
    const keptFile = join(out, "kept.json");
    expect(JSON.parse(await readFile(keptFile, "utf8"))).toEqual({
      [entries[1]!.key]: { A1: 16, A2: 3 }
    });
    expect(keptFor(entries[1]!.key, keptFile)).toEqual({ A1: 16, A2: 3 });
    expect(keptFor(entries[0]!.key, keptFile)).toEqual({});
    expect(keptFor(entries[1]!.key, undefined)).toEqual({});
    const calls = await readCassette(out, { runtime: "remote" });
    expect(calls.map((call) => call.key).sort()).toEqual(entries.map((e) => e.key).sort());
    for (const call of calls) expect(classifyRecordedCall(call).kind).toBe("item");
    // Read through the variable, the kept children set the pinned rooms: A1 is full, A2 is not.
    vi.stubEnv("MEMORA_REPLAY_AREAS_KEPT", keptFile);
    try {
      const pinnedCall = calls.find((call) => call.key === entries[1]!.key)!;
      const classified = classifyRecordedCall(pinnedCall);
      if (classified.kind !== "item") throw new Error(classified.kind);
      const grammar = grammarSchemaForContract(classified.item.answerContract!);
      const areas = ((grammar!.schema as Json).properties as Json).areas as Json;
      // The pinned Areas with room come first, once each (R1b's tuple): A1 is full, so only A2.
      const pinned = areas.prefixItems as Json[];
      expect(pinned.map((entry) => (entry.properties as Json).alias)).toEqual([
        { type: "string", const: "A2" }
      ]);
    } finally {
      vi.unstubAllEnvs();
    }

    // A request whose input is not its prompt in its language is refused.
    const broken = { ...request("i3", []), input: "something else" };
    await writeFile(join(requests, "i3.json"), JSON.stringify(broken));
    await expect(requestEntries(requests)).rejects.toThrow("i3.json");
  });
});
