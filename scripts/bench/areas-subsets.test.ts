import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { buildTopicAreasPrompt } from "../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import { subsetEntries } from "./areas-subsets.ts";
import { defaultAreasBounds } from "./contracts/areas.ts";
import { classifyRecordedCall } from "./contracts/index.ts";
import { readCassette } from "./replay-cassette.ts";
import { recorded, writeCassette } from "./test-fixtures.ts";

// The I6/I7 cassette of the Areas replay (SOAK24B repair R1), on a synthetic recording.

const roots: string[] = [];
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

const areasBody = (units: number) =>
  buildTopicAreasPrompt({
    contentLanguage: "pt-BR",
    areas: defaultAreasBounds,
    pinned: [],
    topics: Array.from({ length: units }, (_, index) => ({
      alias: `T${index + 1}`,
      titles: [`Nota ${index + 1}`]
    }))
  });

describe("the Areas subset cassette", () => {
  it("writes two first Areas prompts of 40 topics that the harness replays as Areas items", async () => {
    const root = await mkdtemp(join(tmpdir(), "memora-areas-subsets-"));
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
    await mkdir(out, { recursive: true });
    await writeFile(
      join(out, "cassette.json"),
      JSON.stringify({ format: "memora-ai-cassette", version: 1 })
    );
    for (const { file, entry } of entries) {
      await mkdir(dirname(join(out, file)), { recursive: true });
      await writeFile(join(out, file), JSON.stringify(entry));
    }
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
});
