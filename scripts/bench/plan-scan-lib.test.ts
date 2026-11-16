import { describe, expect, it } from "vitest";

import { seqScanRowLimit } from "./omni-bench-lib.js";
import { executedSeqScans, plannedSeqScans, type ScanPlanNode } from "./plan-scan-lib.js";

const guarded = new Set(["topic_placements", "atomic_notes", "atomic_note_relations"]);

const seqScan = (table: string, extra: Partial<ScanPlanNode> = {}): ScanPlanNode => ({
  "Node Type": "Seq Scan",
  "Relation Name": table,
  "Actual Loops": 1,
  "Plan Rows": 1,
  ...extra
});

const join = (...children: ScanPlanNode[]): ScanPlanNode => ({
  "Node Type": "Hash Join",
  Plans: children
});

const counts = (entries: Record<string, number>) => new Map(Object.entries(entries));

describe("executedSeqScans (bench:branch)", () => {
  it("skips a seq scan that was never executed (Actual Loops 0), whatever the table's size", () => {
    const plan = join(seqScan("topic_placements", { "Actual Loops": 0 }));
    expect(executedSeqScans(plan, guarded, counts({ topic_placements: 19_633 }))).toEqual({
      flagged: [],
      notExecuted: ["topic_placements"],
      smallTable: []
    });
  });

  it("skips the children of a node that never ran", () => {
    const plan = join({
      "Node Type": "Nested Loop",
      "Actual Loops": 0,
      Plans: [seqScan("atomic_notes"), seqScan("topic_placements")]
    });
    const reading = executedSeqScans(
      plan,
      guarded,
      counts({ atomic_notes: 50_000, topic_placements: 50_000 })
    );
    expect(reading.flagged).toEqual([]);
    expect(reading.notExecuted).toEqual(["atomic_notes", "topic_placements"]);
  });

  it("leaves out an executed seq scan of a small table and names it", () => {
    const plan = join(seqScan("atomic_notes"), seqScan("topic_placements", { "Actual Loops": 3 }));
    const reading = executedSeqScans(
      plan,
      guarded,
      counts({ atomic_notes: 160, topic_placements: seqScanRowLimit - 1 })
    );
    expect(reading).toEqual({
      flagged: [],
      notExecuted: [],
      smallTable: ["atomic_notes", "topic_placements"]
    });
  });

  it("still flags an executed seq scan of a large table (at the limit or above)", () => {
    const plan = join(
      seqScan("topic_placements"),
      { "Node Type": "Parallel Seq Scan", "Relation Name": "atomic_notes", "Actual Loops": 2 },
      seqScan("atomic_note_relations")
    );
    const reading = executedSeqScans(
      plan,
      guarded,
      counts({
        topic_placements: 19_633,
        atomic_notes: seqScanRowLimit,
        atomic_note_relations: 12
      })
    );
    expect(reading.flagged).toEqual(["atomic_notes", "topic_placements"]);
    expect(reading.smallTable).toEqual(["atomic_note_relations"]);
  });

  it("flags a large executed scan even beside a never-executed scan of the same table", () => {
    const plan = join(
      seqScan("topic_placements", { "Actual Loops": 0 }),
      seqScan("topic_placements")
    );
    const reading = executedSeqScans(plan, guarded, counts({ topic_placements: 40_000 }));
    expect(reading.flagged).toEqual(["topic_placements"]);
  });

  it("ignores an unguarded table and an index scan", () => {
    const plan = join(seqScan("settings"), {
      "Node Type": "Index Scan",
      "Relation Name": "topic_placements",
      "Actual Loops": 1
    });
    expect(
      executedSeqScans(plan, guarded, counts({ settings: 90_000, topic_placements: 90_000 }))
    ).toEqual({ flagged: [], notExecuted: [], smallTable: [] });
  });

  it("treats a table without a row count as empty (small)", () => {
    expect(executedSeqScans(seqScan("atomic_notes"), guarded, counts({})).smallTable).toEqual([
      "atomic_notes"
    ]);
  });
});

describe("plannedSeqScans (objects.locate backlinks guard)", () => {
  it("leaves out a seq scan whose estimate is below 1,000 rows (an empty relation)", () => {
    const plan = join(seqScan("atomic_note_relations", { "Plan Rows": 1 }));
    expect(plannedSeqScans(plan, guarded)).toEqual({
      flagged: [],
      smallTable: ["atomic_note_relations"]
    });
  });

  it("leaves out an estimate of 999 and flags 1,000", () => {
    expect(plannedSeqScans(seqScan("atomic_notes", { "Plan Rows": 999 }), guarded).flagged).toEqual(
      []
    );
    expect(
      plannedSeqScans(seqScan("atomic_notes", { "Plan Rows": 1_000 }), guarded).flagged
    ).toEqual(["atomic_notes"]);
  });

  it("still flags a large seq scan of a guarded relation, at any depth", () => {
    const plan = join({
      "Node Type": "Nested Loop",
      Plans: [seqScan("atomic_note_relations", { "Plan Rows": 250_000 }), seqScan("settings")]
    });
    expect(plannedSeqScans(plan, guarded)).toEqual({
      flagged: ["atomic_note_relations"],
      smallTable: []
    });
  });

  it("does not read an index scan as a seq scan, however many rows it expects", () => {
    const plan: ScanPlanNode = {
      "Node Type": "Index Scan",
      "Relation Name": "atomic_note_relations",
      "Plan Rows": 900_000
    };
    expect(plannedSeqScans(plan, guarded)).toEqual({ flagged: [], smallTable: [] });
  });

  it("counts a node without a Plan Rows estimate as small", () => {
    const plan: ScanPlanNode = { "Node Type": "Seq Scan", "Relation Name": "atomic_notes" };
    expect(plannedSeqScans(plan, guarded).smallTable).toEqual(["atomic_notes"]);
  });
});
