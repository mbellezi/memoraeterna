import { afterEach, describe, expect, it, vi } from "vitest";

import { classifyRecordedCall, type PreparedItem } from "./contracts/index.ts";
import { namingOutputLimit, type NamingFlowFacts } from "./contracts/topic-names.ts";
import {
  namingAttemptOf,
  pairedLower95,
  parseRunArgument,
  projectedReaskRate,
  stageOneRules,
  stageTwoBars,
  type NamingAttempt
} from "./naming-replay-report.ts";
import type { CallRecord, ItemRecord } from "./replay-records.ts";
import { namesBody, namingCall, recorded } from "./test-fixtures.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

function callRecord(output: string, outputTokens: number | null = 80): CallRecord {
  return {
    attempt: 0,
    operation: "topic_name",
    isRepair: false,
    inputChars: 100,
    parameters: {},
    output,
    error: null,
    inputTokens: 500,
    outputTokens,
    wallMs: 1_000,
    ttftMs: null,
    prefillTps: null,
    decodeTps: null,
    schemaMode: "grammar",
    schemaOffered: true,
    grammarCompileMs: 0.1,
    peakHelperRssMiB: null,
    peakHelperFootprintMiB: null,
    peakSwapUsedMiB: null,
    minMemoryLevel: null
  };
}

function itemRecord(key: string, calls: CallRecord[]): ItemRecord {
  return {
    schemaVersion: 1,
    key,
    contract: "topic-names",
    fidelity: "product-pure",
    taskType: "structured-output",
    operation: "topic_name",
    language: "en",
    promptSource: "recorded",
    promptDrift: false,
    recorded: {
      providerId: "p",
      modelId: "m",
      inputTokens: null,
      outputTokens: null,
      durationMs: 1
    },
    baseline: { ok: true, error: null, repairCalls: 0, salvagedItems: 0, firstPassClean: true },
    calls,
    outcome: { ok: true, error: null, salvagedItems: 0 },
    firstPassClean: true,
    repairCalls: calls.length - 1,
    yield: { titleOverlap: 0.5 },
    startedAt: "2026-11-17T11:00:00.000Z",
    wallMs: 1_000
  };
}

const item = (alias: string, title: string, extra: Record<string, unknown> = {}) => ({
  alias,
  title,
  description: "A sentence about the topic.",
  aliases: [],
  language: "en",
  ...extra
});

function preparedNames(components: string): PreparedItem {
  vi.stubEnv("MEMORA_REPLAY_NAMING_COMPONENTS", components);
  const classified = classifyRecordedCall(
    recorded({ taskType: "structured-output", body: namesBody(), output: "{}" })
  );
  if (classified.kind !== "item") throw new Error("not an item");
  return classified.item;
}

const facts = (extra: Partial<NamingFlowFacts> = {}): NamingFlowFacts => ({
  components: [],
  topics: 10,
  heldTopics: 0,
  atTokenLimit: [false],
  guardBoundStrings: 0,
  heldParentRejectedFirst: 0,
  heldCases: 0,
  heldCasesRejectedFirst: 0,
  finalSameAsHeld: 0,
  ...extra
});
const attempt = (extra: Partial<NamingAttempt> = {}): NamingAttempt => ({
  set: "B",
  run: "/runs/b",
  pass: 1,
  key: "k1",
  ok: true,
  error: null,
  rejectedFirstBy: {},
  rejectedFinalBy: {},
  facts: facts(),
  titleOverlap: 0.6,
  schemaModes: ["grammar"],
  grammarCompileMs: [0.1],
  ...extra
});

describe("the naming replay report (R5)", () => {
  it("recomputes an item's flow from its recorded answers, with the token-limit stop", async () => {
    const limit = namingOutputLimit(namingCall);
    const record = itemRecord("k1", [
      callRecord('{"topics":[', limit),
      callRecord(
        JSON.stringify({ topics: [item("T1", "Spaced practice"), item("T2", "Test feedback")] })
      )
    ]);
    const result = await namingAttemptOf(preparedNames("none"), record, {
      set: "A",
      run: "/r",
      pass: 1
    });
    expect(result).toMatchObject({
      ok: true,
      rejectedFirstBy: { malformed: 2 },
      rejectedFinalBy: {},
      titleOverlap: 0.5,
      facts: { components: [], topics: 2, atTokenLimit: [true, false] },
      grammarCompileMs: [0.1, 0.1]
    });
  });

  it("ships N2-shape on a shape kind, but not on a malformed answer at its token limit", () => {
    const excused = stageOneRules([
      attempt({ rejectedFirstBy: { malformed: 3 }, facts: facts({ atTokenLimit: [true, false] }) }),
      attempt({ set: "A", rejectedFirstBy: { description_length: 2, same_as_parent: 1 } }),
      attempt({ set: "C", rejectedFirstBy: { missing: 4 } })
    ]);
    expect(excused).toMatchObject({ shipShape: false, shapeKinds: {}, pooledTopics: 20 });
    expect(excused.descriptionLengthShare).toBeCloseTo(0.1);
    const shape = stageOneRules([
      attempt({ rejectedFirstBy: { malformed: 1 }, facts: facts({ atTokenLimit: [false] }) }),
      attempt({ rejectedFirstBy: { language_mismatch: 1 } })
    ]);
    expect(shape).toMatchObject({
      shipShape: true,
      shapeKinds: { malformed: 1, language_mismatch: 1 }
    });
  });

  it("sends N2c to the owner at 1 % of topics with a mixed language", () => {
    const at = (count: number) =>
      stageOneRules([
        attempt({ facts: facts({ topics: 100 }), rejectedFirstBy: { language_heuristic: count } })
      ]).askOwnerN2c;
    expect(at(0)).toBe(false);
    expect(at(1)).toBe(true);
  });

  it("passes stage 2 only when every bar holds", () => {
    const stage1 = [
      attempt({ set: "A", pass: 1, key: "a1", titleOverlap: 0.6 }),
      attempt({
        set: "B",
        pass: 1,
        key: "b1",
        rejectedFirstBy: { description_length: 4 },
        titleOverlap: 0.5
      }),
      attempt({ set: "C", key: "c1", facts: facts({ heldCases: 10, heldCasesRejectedFirst: 10 }) })
    ];
    const good = [
      attempt({ set: "A", pass: 1, key: "a1", titleOverlap: 0.6 }),
      attempt({ set: "B", pass: 1, key: "b1", titleOverlap: 0.55 }),
      attempt({ set: "C", key: "c1", facts: facts({ heldCases: 10, heldCasesRejectedFirst: 1 }) })
    ];
    const bars = stageTwoBars(stage1, good, ["bound", "parent"]);
    expect(bars.passed).toEqual({
      forbiddenKinds: true,
      malformedOnlyAtTokenLimit: true,
      guardBoundStrings: true,
      heldParent: true,
      finalValidity: true,
      titleOverlap: true,
      lengthKindsA: true,
      descriptionLengthB: true,
      firstTryShareB: true
    });
    expect(bars.pass).toBe(true);
    const bad = stageTwoBars(
      stage1,
      [
        attempt({
          set: "A",
          pass: 1,
          key: "a1",
          rejectedFirstBy: { title_length: 2 },
          titleOverlap: 0.6
        }),
        attempt({
          set: "B",
          pass: 1,
          key: "b1",
          rejectedFinalBy: { missing: 1 },
          ok: false,
          titleOverlap: 0.5
        }),
        attempt({
          set: "C",
          key: "c1",
          facts: facts({ heldCases: 10, heldCasesRejectedFirst: 2, guardBoundStrings: 1 })
        })
      ],
      ["bound", "parent"]
    );
    expect(bad.passed).toMatchObject({
      forbiddenKinds: false,
      guardBoundStrings: false,
      heldParent: false,
      finalValidity: false,
      lengthKindsA: false
    });
    expect(bad.guardBoundAboveBar).toBe(true);
    // Without `bound`, the length bars are not applied.
    expect(Object.keys(stageTwoBars(stage1, good, ["parent"]).passed)).not.toContain(
      "lengthKindsA"
    );
  });

  it("bounds the paired overlap difference and projects the soak rate (information)", () => {
    expect(pairedLower95([0, 0, 0]).lower95).toBe(0);
    const spread = pairedLower95([-0.2, 0.2, -0.2, 0.2]);
    expect(spread.mean).toBe(0);
    expect(spread.lower95).toBeLessThan(-0.04);
    expect(projectedReaskRate(0)).toBe(0);
    expect(projectedReaskRate(0.1)).toBeCloseTo(1 - 0.9 ** 1.4);
    expect(parseRunArgument("C=/tmp/run")).toEqual({ set: "C", run: "/tmp/run" });
    expect(() => parseRunArgument("D=/tmp/run")).toThrow();
  });
});
