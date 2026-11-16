import { describe, expect, it } from "vitest";

import { buildTopicAreasPrompt } from "../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import {
  aliasKinds,
  aliasesWritten,
  areasBars,
  attemptOf,
  exactUpper,
  wilson,
  type AreasAttempt
} from "./areas-replay-report.ts";
import { defaultAreasBounds } from "./contracts/areas.ts";
import { classifyRecordedCall, type PreparedItem } from "./contracts/index.ts";
import type { CallRecord, ItemRecord } from "./replay-records.ts";
import { recorded } from "./test-fixtures.ts";

// The Areas replay's verdict (SOAK24B repair R1): the flow recomputed on a run's recorded answers, and
// the card's bars.

const aliases = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => `T${from + index}`);
const body = buildTopicAreasPrompt({
  contentLanguage: "pt-BR",
  areas: defaultAreasBounds,
  pinned: [],
  topics: aliases(1, 20).map((alias, index) => ({ alias, titles: [`Nota ${index + 1}`] }))
});
const sevenAreas = (last = aliases(19, 20)) =>
  JSON.stringify({
    areas: Array.from({ length: 7 }, (_, area) => ({
      new: { title: `Área ${area + 1}`, description: "O que ela reúne." },
      members: area === 6 ? last : aliases(area * 3 + 1, area * 3 + 3)
    }))
  });

function itemOf(): PreparedItem {
  const classified = classifyRecordedCall(
    recorded({ taskType: "structured-output", body, output: sevenAreas(), language: "pt-BR" })
  );
  if (classified.kind !== "item") throw new Error(classified.kind);
  return classified.item;
}

function call(output: string, attempt = 0, schemaMode: string | null = "grammar"): CallRecord {
  return {
    attempt,
    operation: "topic_areas",
    isRepair: attempt > 0,
    inputChars: 1,
    parameters: {},
    output,
    error: null,
    inputTokens: 1,
    outputTokens: 1,
    wallMs: 1,
    ttftMs: null,
    prefillTps: null,
    decodeTps: null,
    schemaMode,
    schemaOffered: true,
    peakHelperRssMiB: null,
    peakHelperFootprintMiB: null,
    peakSwapUsedMiB: null,
    minMemoryLevel: null
  };
}

function record(calls: CallRecord[]): ItemRecord {
  return {
    schemaVersion: 1,
    key: "k",
    contract: "areas",
    fidelity: "product-pure",
    taskType: "structured-output",
    operation: "topic_areas",
    language: "pt-BR",
    promptSource: "recorded",
    promptDrift: false,
    recorded: {
      providerId: "p",
      modelId: "m",
      inputTokens: null,
      outputTokens: null,
      durationMs: 0
    },
    baseline: { ok: true, error: null, repairCalls: 0, salvagedItems: 0, firstPassClean: true },
    calls,
    outcome: { ok: true, error: null, salvagedItems: 0 },
    firstPassClean: true,
    repairCalls: 0,
    yield: null,
    startedAt: "2026-11-16T00:00:00.000Z",
    wallMs: 1
  };
}

const clean = (overrides: Partial<AreasAttempt> = {}): AreasAttempt => ({
  run: "r",
  key: "k",
  ok: true,
  error: null,
  calls: 1,
  repairReason: "none",
  firstIssues: {},
  secondIssues: {},
  firstAreas: 7,
  firstOneTopicAreas: 0,
  firstModelPlacedShare: 1,
  schemaModes: ["grammar"],
  firstAliases: [],
  ...overrides
});

describe("the Areas replay report", () => {
  it("recomputes a clean attempt from the recorded answer", async () => {
    const attempt = await attemptOf(itemOf(), record([call(sevenAreas())]), "run-1");
    expect(attempt).toMatchObject({
      ok: true,
      calls: 1,
      repairReason: "none",
      firstAreas: 7,
      firstOneTopicAreas: 0,
      firstModelPlacedShare: 1,
      schemaModes: ["grammar"],
      firstAliases: []
    });
  });

  it("recomputes the soak's failure: an alias entry naming a topic, repaired by no call", async () => {
    const soak = JSON.stringify({
      areas: aliases(1, 20).map((alias) => ({ alias, members: [alias] }))
    });
    const attempt = await attemptOf(
      itemOf(),
      record([call(soak, 0, "grammar"), call(soak, 1, "grammar")]),
      "run-1"
    );
    expect(attempt.ok).toBe(false);
    expect(attempt.error).toBe("invalid");
    expect(attempt.calls).toBe(2);
    expect(attempt.firstIssues["unknown-area"]).toBe(20);
    expect(attempt.secondIssues["unknown-area"]).toBe(20);
    expect(attempt.firstAliases).toHaveLength(20);
    expect(aliasKinds([attempt])).toEqual({
      topic: 20,
      area: 0,
      other: 0,
      answersWithAlias: 1,
      answers: 1
    });
  });

  it("reads alias values leniently", () => {
    expect(aliasesWritten('{"areas":[{"alias":"A1","members":[]},{"new":{}}]}')).toEqual(["A1"]);
    expect(aliasesWritten("not json")).toEqual([]);
    expect(aliasKinds([clean({ firstAliases: ["A1", "Saúde", "T3"] })])).toMatchObject({
      topic: 1,
      area: 1,
      other: 1
    });
  });

  it("states the intervals the card quotes", () => {
    expect(exactUpper(0, 63)).toBeCloseTo(0.0569, 3);
    const [low, high] = wilson(3, 63);
    expect(low).toBeCloseTo(0.0163, 3);
    expect(high).toBeCloseTo(0.1307, 3);
    expect(exactUpper(63, 63)).toBe(1);
  });

  it("passes 63 clean attempts and names each bar a bad attempt breaks", () => {
    const good = Array.from({ length: 63 }, () => clean());
    expect(areasBars(good).pass).toBe(true);
    const repaired = clean({
      calls: 2,
      repairReason: "missing-share",
      schemaModes: ["grammar", "grammar"]
    });
    expect(areasBars([...good.slice(3), repaired, repaired, repaired]).pass).toBe(true);

    const bad = [
      clean({ ok: false, error: "invalid" }),
      clean({ firstIssues: { "unknown-topic": 1 } }),
      clean({ firstIssues: { "area-count": 1 } }),
      clean({ schemaModes: ["none"] }),
      clean({ calls: 2, repairReason: "invalid", schemaModes: ["grammar", "grammar"] })
    ];
    const bars = areasBars([...good.slice(bad.length), ...bad]);
    expect(bars.passed).toEqual({
      allAttempts: true,
      usable: false,
      noUnknownAliases: false,
      countIssuesOnlyWithDuplicates: false,
      grammarEveryCall: false,
      oneTopicAreas: true,
      repairCalls: false
    });
    // A count issue beside a duplicate topic is allowed; one-topic Areas above a quarter are not.
    const withDuplicate = clean({ firstIssues: { "empty-area": 1, "duplicate-topic": 1 } });
    expect(areasBars([...good.slice(1), withDuplicate]).passed.countIssuesOnlyWithDuplicates).toBe(
      true
    );
    expect(areasBars(good.map(() => clean({ firstOneTopicAreas: 1 }))).passed.oneTopicAreas).toBe(
      true
    );
    const lonely = areasBars(good.map(() => clean({ firstOneTopicAreas: 2 })));
    expect(lonely.oneTopicShare).toBeCloseTo(2 / 7);
    expect(lonely.passed.oneTopicAreas).toBe(false);
    expect(areasBars(good.slice(1)).passed.allAttempts).toBe(false);
  });
});
