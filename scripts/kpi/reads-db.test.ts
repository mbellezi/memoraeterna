import { describe, expect, it } from "vitest";

import type { TopicAuditSummary } from "../topics/audit-core.js";

import type { Db } from "./db.js";
import type { KpiLine } from "./lines.js";
import { inboxCountLines, stuckJobsLine, treeLines } from "./reads-db.js";
import type { JobsSection, Section, TopicsKpi } from "./report.js";

const summary = (overrides: Partial<TopicAuditSummary> = {}): TopicAuditSummary => ({
  tree: { status: "active", generation: 7, consistent: true, areasActive: true },
  topics: { live: 1_500, retired: 0, internal: 200, leaves: 1_300, maxDepth: 5 },
  items: {
    expected: 17_700,
    notes: 17_000,
    sources: 700,
    reachable: 17_700,
    reachability: 1,
    placedNotCurrent: 0
  },
  orphans: {
    unreachableTopics: 0,
    placementsOnRetiredTopics: 0,
    placementsOnUnreachableTopics: 0,
    itemsWithoutPrimary: 0
  },
  violations: { hard: 0, soft: 0, awaitingApproval: 0, byReason: [] },
  shape: {
    itemDepth: { count: 17_700, mean: 3.7, p50: 4, p95: 5, max: 6 },
    fanOut: { count: 188, mean: 6, p50: 6, p95: 9, max: 12, inTarget: 0.882, inRange: 0.99 },
    rootFanOut: 12,
    rootInBand: true,
    leafSize: null,
    singleChildTopics: 0
  },
  unsorted: {
    rootItems: 10,
    waitingAtAncestor: 8,
    share: 0.001,
    shareTarget: 0.02,
    minItems: 50,
    meetsTarget: true
  },
  needsVector: { notes: 0, sources: 0 },
  undo: { windowDays: 7, automatic: 40, undone: 2, rate: 0.05, target: 0.05, meetsTarget: true },
  e2: { meanDepthWithin: true, fanOutInTargetWithin: true, noSingleChild: true },
  e1: { passes: true, failures: [] },
  ...overrides
});

const available = (data: TopicAuditSummary): Section<TopicsKpi> => ({ available: true, data });
const byId = (lines: readonly KpiLine[]) => new Map(lines.map((line) => [line.id, line]));
const where = { step: "envc-reads", profile: "env-c" };

describe("treeLines", () => {
  it("reads reachability, topics on a path, Unsorted, shape and the undo rate of the audit", () => {
    const lines = byId(treeLines(available(summary()), where));
    expect([...lines.keys()]).toEqual([
      "reachability.tree",
      "topicsOnPath.tree",
      "unsorted.tree",
      "shape.tree.meanDepth",
      "shape.tree.fanOutInTarget",
      "shape.tree.singleChildChains",
      "undo.tree.rate"
    ]);
    expect(lines.get("reachability.tree")).toMatchObject({
      value: 100,
      unit: "percent",
      bar: "=100%",
      within: true,
      gating: true,
      step: "envc-reads",
      profile: "env-c"
    });
    expect(lines.get("topicsOnPath.tree")).toMatchObject({ value: 0, within: true, gating: true });
    expect(lines.get("unsorted.tree")).toMatchObject({ value: 0.1, within: true, gating: false });
    expect(lines.get("shape.tree.meanDepth")).toMatchObject({
      value: 3.7,
      within: true,
      gating: false
    });
    expect(lines.get("shape.tree.fanOutInTarget")).toMatchObject({
      value: 88.2,
      within: true,
      gating: false
    });
    expect(lines.get("shape.tree.singleChildChains")).toMatchObject({
      value: 0,
      within: true,
      gating: false
    });
    expect(lines.get("undo.tree.rate")).toMatchObject({ value: 5, within: null, gating: false });
  });

  it("fails reachability and topics on a path by value", () => {
    const broken = summary({
      items: { ...summary().items, reachable: 17_000, reachability: 17_000 / 17_700 },
      orphans: { ...summary().orphans, unreachableTopics: 2 }
    });
    const lines = byId(treeLines(available(broken), where));
    expect(lines.get("reachability.tree")).toMatchObject({ within: false });
    expect(lines.get("reachability.tree")?.value).toBeCloseTo(96.045198, 5);
    expect(lines.get("topicsOnPath.tree")).toMatchObject({ value: 2, within: false });
  });

  it("lets the plan's flag, and only the plan's, make shape and Unsorted gate", () => {
    const gated = byId(treeLines(available(summary()), { ...where, shapeGating: true }));
    for (const id of [
      "unsorted.tree",
      "shape.tree.meanDepth",
      "shape.tree.fanOutInTarget",
      "shape.tree.singleChildChains"
    ])
      expect(gated.get(id), id).toMatchObject({ gating: true });
    expect(gated.get("reachability.tree")).toMatchObject({ gating: true });
    expect(gated.get("undo.tree.rate")).toMatchObject({ gating: false });
    const off = byId(treeLines(available(summary()), { ...where, shapeGating: false }));
    expect(off.get("unsorted.tree")).toMatchObject({ gating: false });
  });

  it("is MISSING, not a pass, for what the tree cannot say", () => {
    const small = summary({
      items: { ...summary().items, expected: 12, reachable: 12 },
      shape: { ...summary().shape, itemDepth: null, fanOut: null },
      undo: { ...summary().undo, automatic: 0, undone: 0, rate: null, meetsTarget: null }
    });
    const lines = byId(treeLines(available(small), { ...where, shapeGating: true }));
    expect(lines.get("unsorted.tree")).toMatchObject({
      status: "missing",
      value: null,
      within: null,
      gating: true,
      reason: "the tree has 12 items: the Unsorted target applies from 50"
    });
    expect(lines.get("shape.tree.meanDepth")?.status).toBe("missing");
    expect(lines.get("shape.tree.fanOutInTarget")?.reason).toContain(
      "no internal topic below the root"
    );
    expect(lines.get("undo.tree.rate")?.reason).toContain("last 7 days");
    expect(lines.get("reachability.tree")?.status).toBe("measured");
    const empty = byId(
      treeLines(
        available(
          summary({ items: { ...summary().items, expected: 0, reachable: 0, reachability: null } })
        ),
        where
      )
    );
    expect(empty.get("reachability.tree")).toMatchObject({ status: "missing", gating: true });
  });

  it("is MISSING on every line, with the reason, when the database has no audited tree", () => {
    const lines = treeLines(
      { available: false, reason: "no active topic tree" },
      { ...where, shapeGating: true }
    );
    expect(lines).toHaveLength(7);
    for (const line of lines)
      expect(line).toMatchObject({
        status: "missing",
        value: null,
        within: null,
        reason: "no active topic tree",
        step: "envc-reads"
      });
    expect(lines.find((line) => line.id === "unsorted.tree")?.gating).toBe(true);
    expect(lines.find((line) => line.id === "reachability.tree")?.gating).toBe(true);
    expect(lines.find((line) => line.id === "undo.tree.rate")?.gating).toBe(false);
  });
});

describe("stuckJobsLine", () => {
  const jobs = (stuck: JobsSection["stuck"]): Section<JobsSection> => ({
    available: true,
    data: { total: 0, byTypeStatus: [], failures: [], stuck }
  });
  const stuck = (stuckRunning: number, queuedOverdue: number) => ({
    thresholdMinutes: 60,
    running: 4,
    stuckRunning,
    queuedOverdue,
    byType: [],
    orphanedRunningIngestionRuns: 0
  });
  const soak = { step: "soak-style", profile: "soak-style" };

  it("sums the stuck running and the overdue queued jobs against 0", () => {
    expect(stuckJobsLine(jobs(stuck(0, 0)), soak)).toMatchObject({
      id: "jobs.stuck",
      value: 0,
      within: true,
      gating: true,
      detail: { source: "database", thresholdMinutes: 60 }
    });
    expect(stuckJobsLine(jobs(stuck(1, 2)), soak)).toMatchObject({ value: 3, within: false });
  });

  it("is MISSING when the jobs table cannot tell, or cannot be read", () => {
    expect(stuckJobsLine(jobs(null), soak)).toMatchObject({
      status: "missing",
      value: null,
      gating: true
    });
    expect(stuckJobsLine({ available: false, reason: "missing table jobs" }, soak)).toMatchObject({
      status: "missing",
      reason: "missing table jobs",
      step: "soak-style"
    });
  });
});

describe("inboxCountLines", () => {
  const rows = [
    { kind: "review", risk: "low", n: 120 },
    { kind: "inbox_budget", risk: "medium", n: 4 }
  ];
  const db = (log: string[]): Db => ({
    query: async (text: string) => {
      log.push(text);
      return { rows: rows as never[] };
    }
  });

  it("times the product's count after one warm-up read and reports the median", async () => {
    const log: string[] = [];
    // A clock that advances 5, 9, 7 ms across the three timed reads.
    const steps = [0, 5, 100, 109, 200, 207];
    const lines = await inboxCountLines(db(log), {
      step: "envc-reads",
      repeats: 3,
      clock: () => steps.shift() as number
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      id: "inbox.countMs",
      value: 7,
      unit: "milliseconds",
      within: null,
      gating: false,
      step: "envc-reads",
      profile: "env-c",
      detail: { repeats: 3, slowestMs: 9, openItems: 124 }
    });
    // One warm-up and three timed reads, each a plain select.
    expect(log).toHaveLength(4);
    for (const text of log) expect(text.trimStart()).toMatch(/^select\b/iu);
  });

  it("is MISSING when the count cannot be read on the database", async () => {
    const failing: Db = {
      query: async () => {
        throw new Error("relation does not exist at /private/path");
      }
    };
    const [line] = await inboxCountLines(failing, { step: "envc-reads" });
    expect(line).toMatchObject({
      status: "missing",
      value: null,
      reason: "the Inbox count could not be read on this database"
    });
    expect(JSON.stringify(line)).not.toContain("private");
  });
});
