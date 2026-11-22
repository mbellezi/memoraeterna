import { calibrationSampleSql, type CalibrationSampleRow, type PgPool } from "@app/db";
import { inboxSampleRank, relationsConfig } from "@app/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppEvent, AppEventType } from "../../../shared/app-events.js";
import type { CalibrationSampleVerdictInput } from "../relation-review-writer.js";
import { SettingsService } from "../settings-service.js";
import {
  InboxService,
  calibrationSampleSettingKey,
  type InboxCalibrationSampleOptions
} from "./inbox-service.js";

// CALSAMP's Inbox side with a fake database. The setting is read through the real settings service
// on the same fake database (as the composition root reads it), so a settings read shows as a
// statement. With the setting off the service is what it was (no sample read, no decider peek, the
// same statements but one lazy settings read); with it on, the list and the counts answer from one
// snapshot at once, read again in the background only on its triggers, one read at a time.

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
const defaultRows = () => [
  row(1),
  row(2, { loToHiType: "contrasts" }),
  row(3, { loToHiType: "related" })
];

/** A statement of the settings store (its read, and a stored document's one-time upgrade). */
const isSettingsStatement = (text: string) => /\b(from|update|into) settings\b/u.test(text);

interface Harness {
  service: InboxService;
  statements: string[];
  sampleReads: () => number;
  settingsReads: () => number;
  sample: InboxCalibrationSampleOptions & {
    decider: ReturnType<typeof vi.fn>;
    review: ReturnType<typeof vi.fn>;
  };
  setEnabled: (value: boolean) => void;
  emit: (event: AppEvent) => void;
  published: AppEvent[];
  warn: ReturnType<typeof vi.fn>;
  setRows: (rows: CalibrationSampleRow[]) => void;
  /** Holds the sample's reads until the returned release is called. */
  hold: () => () => void;
  /** Makes the sample's reads throw until called again with false. */
  failArm: (fail: boolean) => void;
  tick: (ms: number) => void;
}

const build = (
  options: { enabled?: boolean; withSample?: boolean; armMs?: number; countMs?: number } = {}
): Harness => {
  let clock = 1_000_000;
  let rows = defaultRows();
  let gate: Promise<void> | null = null;
  let armFails = false;
  let enabled = options.enabled ?? false;
  const statements: string[] = [];
  const handlers = new Map<AppEventType, Array<(event: AppEvent) => void>>();
  const published: AppEvent[] = [];
  const pool = {
    query: async (text: string, values?: unknown[]) => {
      statements.push(text);
      if (text === calibrationSampleSql) {
        clock += options.armMs ?? 0;
        if (gate) await gate;
        if (armFails) throw new Error("arm failed: Lo 1");
        return { rows: rows.map((r) => ({ ...r })) };
      }
      if (/from settings where key/u.test(text))
        return {
          rows: [
            {
              key: values?.[0],
              value: { relationCalibrationSample: enabled, updatedAt: "2026-11-22T00:00:00.000Z" },
              updatedAt: new Date(0)
            }
          ]
        };
      if (isSettingsStatement(text)) return { rows: [], rowCount: 1 };
      clock += options.countMs ?? 0;
      return { rows: [] };
    }
  } as unknown as PgPool;
  const settings = new SettingsService("/nonexistent-user-data", {
    getDatabasePool: () => pool,
    requireDatabase: true
  });
  const sample = {
    // The composition root's read (`index.ts`): the app settings through the settings service.
    enabled: async () => (await settings.getApp()).relationCalibrationSample,
    decider: vi.fn(async () => decider),
    review: vi.fn(async (input: CalibrationSampleVerdictInput) => ({
      relationId: uuid(999),
      outcome: input.verdict === "keep" ? ("kept" as const) : ("removed" as const),
      changed: true
    })),
    config
  };
  const getApp = vi.spyOn(settings, "getApp");
  const warn = vi.fn();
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
    now: () => clock,
    logger: { warn }
  });
  return {
    service,
    statements,
    sampleReads: () => statements.filter((text) => text === calibrationSampleSql).length,
    // One read of the app settings (its statements: the store's select, once its upgrade check).
    settingsReads: () => getApp.mock.calls.length,
    sample,
    setEnabled: (value) => {
      enabled = value;
    },
    emit: (event) => {
      for (const handler of handlers.get(event.type) ?? []) handler(event);
    },
    published,
    warn,
    setRows: (next) => {
      rows = next;
    },
    hold: () => {
      let release = () => undefined as void;
      gate = new Promise<void>((resolve) => {
        release = () => {
          gate = null;
          resolve();
        };
      });
      return release;
    },
    failArm: (fail) => {
      armFails = fail;
    },
    tick: (ms) => {
      clock += ms;
    }
  };
};

const settingsChanged = (keys?: string[]): AppEvent =>
  keys
    ? { type: "settings.changed", stores: ["app"], keys }
    : { type: "settings.changed", stores: ["app"] };

/** A service with the setting on and its first read done. */
const ready = async (options: Parameters<typeof build>[0] = {}) => {
  const harness = build({ enabled: true, ...options });
  await harness.service.list({});
  await harness.service.samplesIdle();
  return harness;
};

describe("the calibration sample with the setting off (CALSAMP)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("issues the statements of a service without it, but one settings read on the first list (A4)", async () => {
    const run = async (harness: Harness) => {
      harness.service.start();
      await vi.advanceTimersByTimeAsync(10_000);
      // Nothing reads the setting at start, nor when the counts are read.
      const atStart = harness.settingsReads();
      const counts = await harness.service.counts();
      const list = await harness.service.list({});
      const second = await harness.service.list({ kinds: ["suggestion"], risk: "low" });
      harness.emit(settingsChanged(["debugMode"]));
      harness.emit({ type: "settings.changed", stores: ["storage"] });
      harness.emit({ type: "relation.created" } as AppEvent);
      await vi.advanceTimersByTimeAsync(10_000);
      const third = await harness.service.list({});
      harness.service.dispose();
      return {
        atStart,
        list,
        counts,
        second,
        third,
        statements: harness.statements.filter((text) => !isSettingsStatement(text)),
        settingsStatements: harness.statements.filter(isSettingsStatement).length
      };
    };
    const off = build({ enabled: false });
    const without = build({ withSample: false });
    const [a, b] = [await run(off), await run(without)];
    expect(a.statements).toEqual(b.statements);
    expect([a.list, a.counts, a.second, a.third]).toEqual([b.list, b.counts, b.second, b.third]);
    expect(a.atStart).toBe(0);
    // One read of the setting in all: the first list's, lazily; never per list or count (C5).
    expect(off.settingsReads()).toBe(1);
    expect(a.settingsStatements).toBeGreaterThan(0);
    expect(b.settingsStatements).toBe(0);
    expect(off.sampleReads()).toBe(0);
    expect(off.sample.decider).not.toHaveBeenCalled();
    expect(off.published).toEqual(without.published);
  });

  it("after a save that names no key, reads the setting again on the next list, not at once", async () => {
    const harness = build({ enabled: false });
    harness.service.start();
    await harness.service.list({});
    expect(harness.settingsReads()).toBe(1);
    harness.emit(settingsChanged());
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.settingsReads()).toBe(1);
    await harness.service.counts();
    expect(harness.settingsReads()).toBe(1);
    await harness.service.list({});
    expect(harness.settingsReads()).toBe(2);
    expect(harness.sample.decider).not.toHaveBeenCalled();
    harness.service.dispose();
  });

  it("reads the setting at once when a save names it, and turned on starts the sample's read", async () => {
    const harness = build({ enabled: false });
    harness.service.start();
    harness.emit(settingsChanged(["debugMode"]));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.settingsReads()).toBe(0);
    harness.setEnabled(true);
    harness.emit(settingsChanged([calibrationSampleSettingKey, "debugMode"]));
    await vi.advanceTimersByTimeAsync(0);
    await harness.service.samplesIdle();
    expect(harness.settingsReads()).toBe(1);
    expect(harness.sampleReads()).toBe(1);
    // The Inbox is told: its counts now hold the samples.
    expect(harness.published.at(-1)).toMatchObject({ type: "inbox.changed", total: 3 });
    harness.service.dispose();
  });

  it("refuses a sample's verdict as gone and writes nothing (C5)", async () => {
    const harness = build({ enabled: false });
    harness.service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(
      await harness.service.act({ kind: "suggestion", id: row(1).pairKey, action: "apply" })
    ).toEqual({ status: "gone" });
    expect(harness.sample.review).not.toHaveBeenCalled();
    expect(harness.sample.decider).not.toHaveBeenCalled();
    harness.service.dispose();
  });
});

describe("the calibration sample with the setting on (CALSAMP)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("answers the list at once while the sample's read runs, then tells the Inbox (A1)", async () => {
    const harness = build({ enabled: true });
    const release = harness.hold();
    // The read hangs; the list does not wait on it.
    expect((await harness.service.list({})).items).toEqual([]);
    expect((await harness.service.counts()).total).toBe(0);
    expect(harness.sampleReads()).toBe(1);
    release();
    await harness.service.samplesIdle();
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.published.at(-1)).toMatchObject({ type: "inbox.changed", total: 3 });
    expect((await harness.service.list({})).items).toHaveLength(3);
  });

  it("merges the samples at low risk, a `contrasts` one as a contradiction (C4), and counts them", async () => {
    const harness = await ready();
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
    // The samples are placed after every risk (their own group closes the list), still at low risk.
    expect(first.nextCursor?.startsWith(`${inboxSampleRank}|`)).toBe(true);
    expect((await harness.service.list({ risk: "low" })).items).toHaveLength(3);
    const rest = await harness.service.list({ limit: 2, cursor: first.nextCursor! });
    expect(rest.items.map((item) => item.id)).toEqual([row(3).pairKey]);
    expect(rest.nextCursor).toBeNull();
    expect(harness.sampleReads()).toBe(1);
  });

  it("peeks the decider only while the setting is on (C6)", async () => {
    const harness = await ready();
    // Before the read, and after it (the key must not have changed while it ran).
    expect(harness.sample.decider).toHaveBeenCalledTimes(2);
    harness.service.start();
    harness.setEnabled(false);
    harness.emit(settingsChanged([calibrationSampleSettingKey]));
    await vi.advanceTimersByTimeAsync(0);
    harness.emit({ type: "relation.created" } as AppEvent);
    harness.tick(config.refreshMinIntervalMs);
    await harness.service.list({});
    await harness.service.counts();
    await harness.service.samplesIdle();
    expect(harness.sample.decider).toHaveBeenCalledTimes(2);
    expect((await harness.service.counts()).total).toBe(0);
    harness.service.dispose();
  });

  it("answers the list and the counts from one snapshot, and never reads the sample to count (C5)", async () => {
    const harness = await ready();
    harness.setRows([row(1)]);
    harness.tick(config.refreshMinIntervalMs * 10);
    expect((await harness.service.counts()).total).toBe(3);
    expect(harness.sampleReads()).toBe(1);
  });

  it("reads again only for a list of a stale snapshot, at most once a period, answering the old one (A1)", async () => {
    const harness = await ready();
    harness.service.start();
    harness.setRows([row(1)]);
    // Aged but not stale: nothing moved, nothing is read.
    harness.tick(config.refreshMinIntervalMs * 2);
    await harness.service.list({});
    expect(harness.sampleReads()).toBe(1);
    // Stale within the period: still the snapshot.
    harness.emit({ type: "relation.created" } as AppEvent);
    await harness.service.samplesIdle();
    expect(harness.sampleReads()).toBe(1);
    harness.tick(config.refreshMinIntervalMs);
    // Stale and past the period: the list answers the old snapshot and starts a read.
    expect((await harness.service.list({})).items).toHaveLength(3);
    await harness.service.samplesIdle();
    expect(harness.sampleReads()).toBe(2);
    expect((await harness.service.list({})).items).toHaveLength(1);
    harness.service.dispose();
  });

  it("runs no sample read for a burst of events while the Inbox is not read (A1)", async () => {
    const harness = await ready();
    harness.service.start();
    const reads = harness.sampleReads();
    for (let index = 0; index < 50; index += 1) {
      harness.emit({ type: "relation.created" } as AppEvent);
      harness.emit({ type: "job.progress" } as AppEvent);
      harness.tick(config.refreshMinIntervalMs);
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(harness.sampleReads()).toBe(reads);
    expect(harness.sample.decider).toHaveBeenCalledTimes(2);
    harness.service.dispose();
  });

  it("answers a verdict without a read, drops the entry at once, and reads once after a burst (A1)", async () => {
    const harness = await ready();
    harness.service.start();
    harness.setRows([row(3, { loToHiType: "related" })]);
    expect(
      await harness.service.act({ kind: "suggestion", id: row(1).pairKey, action: "apply" })
    ).toEqual({ status: "done", undoable: false });
    expect(harness.sampleReads()).toBe(1);
    expect((await harness.service.counts()).total).toBe(2);
    await vi.advanceTimersByTimeAsync(config.rereadAfterVerdictMs - 1);
    expect(
      await harness.service.act({
        kind: "contradiction",
        id: row(2, { loToHiType: "contrasts" }).pairKey,
        action: "dismiss"
      })
    ).toEqual({ status: "done", undoable: false });
    expect((await harness.service.list({})).items).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(config.rereadAfterVerdictMs - 1);
    expect(harness.sampleReads()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await harness.service.samplesIdle();
    expect(harness.sampleReads()).toBe(2);
    harness.service.dispose();
  });

  it("runs one read at a time: a request during a read asks for one more, not two (A1)", async () => {
    const harness = await ready();
    harness.service.start();
    harness.emit({ type: "relation.created" } as AppEvent);
    harness.tick(config.refreshMinIntervalMs);
    const release = harness.hold();
    await harness.service.list({});
    expect(harness.sampleReads()).toBe(2);
    for (let index = 0; index < 3; index += 1) {
      harness.emit({ type: "relation.created" } as AppEvent);
      harness.tick(config.refreshMinIntervalMs);
      await harness.service.list({});
    }
    expect(harness.sampleReads()).toBe(2);
    release();
    await harness.service.samplesIdle();
    expect(harness.sampleReads()).toBe(3);
    harness.service.dispose();
  });

  it("discards a read the setting turned off during (A5)", async () => {
    const harness = build({ enabled: true });
    harness.service.start();
    const release = harness.hold();
    await harness.service.list({});
    harness.setEnabled(false);
    harness.emit(settingsChanged([calibrationSampleSettingKey]));
    await vi.advanceTimersByTimeAsync(0);
    release();
    await harness.service.samplesIdle();
    expect((await harness.service.counts()).total).toBe(0);
    expect((await harness.service.list({})).items).toEqual([]);
    harness.service.dispose();
  });

  it("discards a read the decider key changed during, and lists the new key's pairs (r3)", async () => {
    const harness = await ready();
    harness.service.start();
    expect((await harness.service.list({})).items).toHaveLength(3);
    // The key changes while the next read runs: its rows are the old key's.
    const other = { ...decider, deciderKey: "other-key" };
    harness.emit({ type: "relation.created" } as AppEvent);
    harness.tick(config.refreshMinIntervalMs);
    const release = harness.hold();
    await harness.service.list({});
    harness.sample.decider.mockImplementation(async () => other);
    harness.setRows([row(1)]);
    release();
    await harness.service.samplesIdle();
    // Discarded, then read again under the new key: only that read's pairs are listed.
    expect(harness.sampleReads()).toBe(3);
    expect((await harness.service.list({})).items.map((item) => item.id)).toEqual([row(1).pairKey]);
    harness.sample.review.mockClear();
    await harness.service.act({ kind: "suggestion", id: row(1).pairKey, action: "apply" });
    expect(harness.sample.review.mock.calls[0]?.[0]).toMatchObject({ decider: other });
    harness.service.dispose();
  });

  it("leaves the list empty, not the old key's, while a changed key's read is held", async () => {
    const harness = await ready();
    harness.service.start();
    harness.emit({ type: "relation.created" } as AppEvent);
    harness.tick(config.refreshMinIntervalMs);
    let calls = 0;
    harness.sample.decider.mockImplementation(async () =>
      calls++ === 0 ? decider : { ...decider, deciderKey: "other-key" }
    );
    // The read peeks the old key, lists, then sees the new one; its retry is held.
    const release = harness.hold();
    await harness.service.list({});
    release();
    const second = harness.hold();
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.sampleReads()).toBe(3);
    expect((await harness.service.list({})).items).toEqual([]);
    second();
    await harness.service.samplesIdle();
    expect((await harness.service.list({})).items).toHaveLength(3);
    harness.service.dispose();
  });

  it("degrades a failed read to no samples, logs one line by key without content, and recovers (A3)", async () => {
    const harness = await ready();
    harness.service.start();
    harness.failArm(true);
    harness.emit({ type: "relation.created" } as AppEvent);
    harness.tick(config.refreshMinIntervalMs);
    await harness.service.list({});
    await harness.service.samplesIdle();
    expect((await harness.service.list({})).items).toEqual([]);
    expect((await harness.service.counts()).total).toBe(0);
    // Failing again logs nothing more; the line names the key, never the error's content.
    harness.tick(config.refreshMinIntervalMs);
    await harness.service.list({});
    await harness.service.samplesIdle();
    expect(harness.warn.mock.calls).toEqual([["The calibration sample was not read (readFailed)"]]);
    // A later read recovers (the failed one stays stale).
    harness.failArm(false);
    harness.tick(config.refreshMinIntervalMs);
    await harness.service.list({});
    await harness.service.samplesIdle();
    expect((await harness.service.list({})).items).toHaveLength(3);
    harness.service.dispose();
  });

  it("degrades a failed decider peek to no samples, with its own log line (A3)", async () => {
    const harness = build({ enabled: true });
    harness.sample.decider.mockRejectedValueOnce(new Error("profile Lo 1"));
    await harness.service.list({});
    await harness.service.samplesIdle();
    expect((await harness.service.list({})).items).toEqual([]);
    expect(harness.sampleReads()).toBe(0);
    expect(harness.warn.mock.calls).toEqual([
      ["The calibration sample was not read (deciderFailed)"]
    ]);
    harness.tick(config.refreshMinIntervalMs);
    await harness.service.list({});
    await harness.service.samplesIdle();
    expect((await harness.service.list({})).items).toHaveLength(3);
  });

  it("keeps the sample's read out of the recount's quiet time (C5)", async () => {
    // The arm takes 50 s of the clock; the database count 5 ms: the next recount follows the count.
    const harness = await ready({ armMs: 50_000, countMs: 5 });
    harness.service.start();
    await vi.advanceTimersByTimeAsync(10_000);
    await harness.service.refreshNow();
    const before = harness.statements.length;
    harness.emit({ type: "job.progress" } as AppEvent);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(harness.statements.length).toBeGreaterThan(before);
    harness.service.dispose();
  });

  it("carries how the sample was listed into the verdict (C1)", async () => {
    const harness = await ready();
    const target = row(2, { loToHiType: "contrasts" });
    expect(
      await harness.service.act({ kind: "contradiction", id: target.pairKey, action: "dismiss" })
    ).toEqual({ status: "done", undoable: false });
    expect(harness.sample.review).toHaveBeenCalledWith({
      pairKey: target.pairKey,
      verdict: "remove",
      decider,
      rule: { lowerScore: config.lowerScore, sliceWidth: config.sliceWidth },
      listing: {
        slice: 2,
        ord: 2,
        eligible: 9,
        listedAt: new Date(1_000_000).toISOString(),
        listVersion: 1,
        loToHiScore: 0.5,
        hiToLoScore: null,
        loToHiType: "contrasts",
        hiToLoType: null,
        subjectEnd: "lo"
      }
    });
  });

  it("answers gone for a sample it did not list, under another decider, or that the writer found taken", async () => {
    const harness = await ready();
    const unknown = `${uuid(50)}:${uuid(51)}`;
    expect(await harness.service.act({ kind: "suggestion", id: unknown, action: "apply" })).toEqual(
      {
        status: "gone"
      }
    );
    harness.sample.review.mockResolvedValueOnce(null);
    expect(
      await harness.service.act({ kind: "suggestion", id: row(1).pairKey, action: "apply" })
    ).toEqual({ status: "gone" });
    harness.sample.decider.mockResolvedValueOnce({ ...decider, deciderKey: "other" });
    expect(
      await harness.service.act({ kind: "suggestion", id: row(3).pairKey, action: "apply" })
    ).toEqual({ status: "gone" });
    expect(harness.sample.review).toHaveBeenCalledTimes(1);
    expect(
      await harness.service.act({ kind: "suggestion", id: row(3).pairKey, action: "retry" })
    ).toEqual({ status: "unsupported" });
    harness.service.dispose();
  });
});
