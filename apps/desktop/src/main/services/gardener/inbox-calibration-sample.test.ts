import { calibrationSampleSql, type CalibrationSampleRow, type PgPool } from "@app/db";
import { relationsConfig } from "@app/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppEvent, AppEventType } from "../../../shared/app-events.js";
import type { CalibrationSampleVerdictInput } from "../relation-review-writer.js";
import {
  InboxService,
  calibrationSampleSettingKey,
  type InboxCalibrationSampleOptions
} from "./inbox-service.js";

// CALSAMP's Inbox side with a fake database: with the setting off the service is what it was (no
// read of the sample, no decider peek, the same statements); with it on, one snapshot answers the
// list and the counts, read again only on its triggers, and a verdict carries how it was listed.

const config = relationsConfig.calibrationSample;
const decider = { deciderKey: "gen-key", profileId: "p", modelId: "m", pass: 0.65 };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const row = (n: number, overrides: Partial<CalibrationSampleRow> = {}): CalibrationSampleRow => ({
  pairKey: `${uuid(2 * n)}:${uuid(2 * n + 1)}`,
  loId: uuid(2 * n),
  hiId: uuid(2 * n + 1),
  loTitle: `Lo ${n}`,
  hiTitle: `Hi ${n}`,
  score: 0.5,
  loToHiScore: 0.5,
  hiToLoScore: null,
  loToHiType: "supports",
  hiToLoType: null,
  subjectEnd: "lo",
  slice: 2,
  ord: n,
  eligible: 9,
  at: `2026-11-2${n}T10:00:00.000000Z`,
  ...overrides
});

interface Harness {
  service: InboxService;
  statements: string[];
  sampleReads: () => number;
  sample: InboxCalibrationSampleOptions & {
    enabled: ReturnType<typeof vi.fn>;
    decider: ReturnType<typeof vi.fn>;
    review: ReturnType<typeof vi.fn>;
  };
  emit: (event: AppEvent) => void;
  published: AppEvent[];
  setRows: (rows: CalibrationSampleRow[]) => void;
  tick: (ms: number) => void;
}

const build = (
  options: { enabled?: boolean; withSample?: boolean; armMs?: number; countMs?: number } = {}
): Harness => {
  let clock = 1_000_000;
  let rows: CalibrationSampleRow[] = [
    row(1),
    row(2, { loToHiType: "contrasts" }),
    row(3, { loToHiType: "related" })
  ];
  const statements: string[] = [];
  const handlers = new Map<AppEventType, Array<(event: AppEvent) => void>>();
  const published: AppEvent[] = [];
  const pool = {
    query: async (text: string) => {
      statements.push(text);
      if (text === calibrationSampleSql) {
        clock += options.armMs ?? 0;
        return { rows: rows.map((r) => ({ ...r })) };
      }
      clock += options.countMs ?? 0;
      return { rows: [] };
    }
  } as unknown as PgPool;
  let enabled = options.enabled ?? false;
  const sample = {
    enabled: vi.fn(async () => enabled),
    decider: vi.fn(async () => decider),
    review: vi.fn(async (input: CalibrationSampleVerdictInput) => ({
      relationId: uuid(999),
      outcome: input.verdict === "keep" ? ("kept" as const) : ("removed" as const),
      changed: true
    })),
    config
  };
  const service = new InboxService({
    getPool: () => pool,
    changes: { review: vi.fn(), undo: vi.fn() },
    reviewRelation: vi.fn(),
    matchBacklog: () => null,
    retryJob: vi.fn(),
    ...(options.withSample === false ? {} : { calibrationSample: sample }),
    events: {
      publish: (event) => void published.push(event),
      subscribe: (type, handler) => {
        const list = handlers.get(type) ?? [];
        list.push(handler as unknown as (event: AppEvent) => void);
        handlers.set(type, list);
        return () => undefined;
      }
    },
    refreshDelayMs: 3_000,
    now: () => clock
  });
  return {
    service,
    statements,
    sampleReads: () => statements.filter((text) => text === calibrationSampleSql).length,
    sample: Object.assign(sample, {
      set: (value: boolean) => {
        enabled = value;
      }
    }),
    emit: (event) => {
      for (const handler of handlers.get(event.type) ?? []) handler(event);
    },
    published,
    setRows: (next) => {
      rows = next;
    },
    tick: (ms) => {
      clock += ms;
    }
  };
};

const setEnabled = (harness: Harness, value: boolean) =>
  (harness.sample as unknown as { set(value: boolean): void }).set(value);
const settingsChanged = (keys?: string[]): AppEvent =>
  keys
    ? { type: "settings.changed", stores: ["app"], keys }
    : { type: "settings.changed", stores: ["app"] };

describe("the calibration sample with the setting off (CALSAMP)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("issues the same statements as a service without it, reads no sample and never peeks the decider", async () => {
    const run = async (harness: Harness) => {
      harness.service.start();
      await vi.advanceTimersByTimeAsync(10_000);
      const list = await harness.service.list({});
      const counts = await harness.service.counts();
      const second = await harness.service.list({ kinds: ["suggestion"], risk: "low" });
      harness.service.dispose();
      return { list, counts, second, statements: [...harness.statements] };
    };
    const off = build({ enabled: false });
    const without = build({ withSample: false });
    const [a, b] = [await run(off), await run(without)];
    expect(a.statements).toEqual(b.statements);
    expect(a.list).toEqual(b.list);
    expect(a.counts).toEqual(b.counts);
    expect(a.second).toEqual(b.second);
    expect(off.sampleReads()).toBe(0);
    expect(off.sample.decider).not.toHaveBeenCalled();
    // The setting is read once, when the service starts: never per list or count (C5).
    expect(off.sample.enabled).toHaveBeenCalledTimes(1);
    expect(off.published).toEqual(without.published);
  });

  it("refuses a sample's verdict as gone and writes nothing (C5)", async () => {
    const harness = build({ enabled: false });
    harness.service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(
      await harness.service.act({ kind: "suggestion", id: row(1).pairKey, action: "apply" })
    ).toEqual({
      status: "gone"
    });
    expect(harness.sample.review).not.toHaveBeenCalled();
    expect(harness.sample.decider).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it("reads the setting again only when a save names it (or names no key)", async () => {
    const harness = build({ enabled: false });
    harness.service.start();
    await vi.advanceTimersByTimeAsync(0);
    harness.emit(settingsChanged(["debugMode"]));
    harness.emit({ type: "settings.changed", stores: ["storage"] });
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.sample.enabled).toHaveBeenCalledTimes(1);
    harness.emit(settingsChanged([calibrationSampleSettingKey, "debugMode"]));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.sample.enabled).toHaveBeenCalledTimes(2);
    harness.emit(settingsChanged());
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.sample.enabled).toHaveBeenCalledTimes(3);
    expect(harness.sample.decider).not.toHaveBeenCalled();
    harness.service.dispose();
  });
});

describe("the calibration sample with the setting on (CALSAMP)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("merges the samples at low risk, a `contrasts` one as a contradiction (C4), and counts them", async () => {
    const harness = build({ enabled: true });
    const list = await harness.service.list({});
    expect(list.items.map((item) => [item.kind, item.variant, item.risk, item.params])).toEqual([
      ["suggestion", "sample", "low", { relationType: "supports", probability: null }],
      ["contradiction", "sample", "low", { relationType: "contradicts" }],
      ["suggestion", "sample", "low", { relationType: null, probability: null }]
    ]);
    const counts = await harness.service.counts();
    expect(counts).toMatchObject({ total: 3, byRisk: { low: 3, medium: 0, high: 0 } });
    expect(counts.byKind).toMatchObject({ suggestion: 2, contradiction: 1 });
    // Filters and pages apply to the samples as to any item.
    expect((await harness.service.list({ kinds: ["contradiction"] })).items).toHaveLength(1);
    expect((await harness.service.list({ risk: "medium" })).items).toHaveLength(0);
    const first = await harness.service.list({ limit: 2 });
    expect(first.items).toHaveLength(2);
    const rest = await harness.service.list({ limit: 2, cursor: first.nextCursor! });
    expect(rest.items.map((item) => item.id)).toEqual([row(3).pairKey]);
    expect(rest.nextCursor).toBeNull();
  });

  it("peeks the decider only while the setting is on (C6)", async () => {
    const harness = build({ enabled: true });
    await harness.service.list({});
    expect(harness.sample.decider).toHaveBeenCalledTimes(1);
    harness.service.start();
    setEnabled(harness, false);
    harness.emit(settingsChanged([calibrationSampleSettingKey]));
    await vi.advanceTimersByTimeAsync(0);
    const calls = harness.sample.decider.mock.calls.length;
    await harness.service.list({});
    await harness.service.counts();
    expect(harness.sample.decider.mock.calls.length).toBe(calls);
    expect((await harness.service.counts()).total).toBe(0);
    harness.service.dispose();
  });

  it("answers the list and the counts from one snapshot, and never reads the sample to count (C5)", async () => {
    const harness = build({ enabled: true });
    await harness.service.list({});
    expect(harness.sampleReads()).toBe(1);
    harness.setRows([row(1)]);
    // Counting, even long after the snapshot aged, reads nothing of the sample.
    harness.tick(config.refreshMinIntervalMs * 10);
    expect((await harness.service.counts()).total).toBe(3);
    expect(harness.sampleReads()).toBe(1);
    // The list reads it again once it aged, and the counts follow that snapshot.
    expect((await harness.service.list({})).items).toHaveLength(1);
    expect(harness.sampleReads()).toBe(2);
    expect((await harness.service.counts()).total).toBe(1);
  });

  it("reads the sample at most once a period: a fresh snapshot serves the list", async () => {
    const harness = build({ enabled: true });
    await harness.service.list({});
    harness.tick(config.refreshMinIntervalMs - 1);
    await harness.service.list({});
    expect(harness.sampleReads()).toBe(1);
    harness.tick(1);
    await harness.service.list({});
    expect(harness.sampleReads()).toBe(2);
  });

  it("after a new relation reads the sample again once its period has passed, then republishes the counts", async () => {
    const harness = build({ enabled: true });
    harness.service.start();
    await vi.advanceTimersByTimeAsync(0);
    const reads = harness.sampleReads();
    harness.setRows([row(1)]);
    harness.emit({ type: "relation.created" } as AppEvent);
    harness.emit({ type: "relation.created" } as AppEvent);
    await vi.advanceTimersByTimeAsync(config.refreshMinIntervalMs - 1);
    expect(harness.sampleReads()).toBe(reads);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.sampleReads()).toBe(reads + 1);
    const last = harness.published.filter((event) => event.type === "inbox.changed").at(-1);
    expect(last).toMatchObject({ total: 1 });
    harness.service.dispose();
  });

  it("keeps the sample's read out of the recount's quiet time (C5)", async () => {
    // The arm takes 50 s of the clock; the database count 5 ms: the next recount follows the count.
    const harness = build({ enabled: true, armMs: 50_000, countMs: 5 });
    harness.service.start();
    await vi.advanceTimersByTimeAsync(10_000);
    await harness.service.refreshNow();
    const before = harness.statements.length;
    harness.emit({ type: "job.progress" } as AppEvent);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(harness.statements.length).toBeGreaterThan(before);
    harness.service.dispose();
  });

  it("carries how the sample was listed into the verdict (C1), then reads the sample again", async () => {
    const harness = build({ enabled: true });
    await harness.service.list({});
    harness.tick(config.refreshMinIntervalMs);
    await harness.service.list({});
    const target = row(2, { loToHiType: "contrasts" });
    expect(
      await harness.service.act({ kind: "contradiction", id: target.pairKey, action: "dismiss" })
    ).toEqual({
      status: "done",
      undoable: false
    });
    expect(harness.sample.review).toHaveBeenCalledWith({
      pairKey: target.pairKey,
      verdict: "remove",
      decider,
      rule: { lowerScore: config.lowerScore, sliceWidth: config.sliceWidth },
      listing: {
        slice: 2,
        ord: 2,
        eligible: 9,
        listedAt: new Date(1_000_000 + config.refreshMinIntervalMs).toISOString(),
        listVersion: 2
      }
    });
    expect(harness.sampleReads()).toBe(3);
  });

  it("answers gone for a sample it did not list, under another decider, or that the writer found taken", async () => {
    const harness = build({ enabled: true });
    await harness.service.list({});
    const unknown = `${uuid(50)}:${uuid(51)}`;
    expect(await harness.service.act({ kind: "suggestion", id: unknown, action: "apply" })).toEqual(
      {
        status: "gone"
      }
    );
    harness.sample.review.mockResolvedValueOnce(null);
    expect(
      await harness.service.act({ kind: "suggestion", id: row(1).pairKey, action: "apply" })
    ).toEqual({
      status: "gone"
    });
    harness.sample.decider.mockResolvedValueOnce({ ...decider, deciderKey: "other" });
    expect(
      await harness.service.act({ kind: "suggestion", id: row(3).pairKey, action: "apply" })
    ).toEqual({
      status: "gone"
    });
    expect(harness.sample.review).toHaveBeenCalledTimes(1);
    expect(
      await harness.service.act({ kind: "suggestion", id: row(3).pairKey, action: "retry" })
    ).toEqual({
      status: "unsupported"
    });
  });
});
