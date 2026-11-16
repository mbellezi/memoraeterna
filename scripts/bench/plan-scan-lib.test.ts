import { describe, expect, it } from "vitest";

import { seqScanRowLimit } from "./omni-bench-lib.js";
import {
  executedSeqScans,
  guardedRowCounts,
  plannedSeqScans,
  planRowsLimit,
  type ScanPlanNode
} from "./plan-scan-lib.js";

const guarded = new Set(["topic_placements", "atomic_notes", "atomic_note_relations"]);

const seqScan = (table: string, extra: Partial<ScanPlanNode> = {}): ScanPlanNode => ({
  "Node Type": "Seq Scan",
  "Relation Name": table,
  "Actual Loops": 1,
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

  it("flags a table without a row count (an unknown size fails closed)", () => {
    expect(executedSeqScans(seqScan("atomic_notes"), guarded, counts({}))).toEqual({
      flagged: ["atomic_notes"],
      notExecuted: [],
      smallTable: []
    });
  });
});

describe("plannedSeqScans (objects.locate backlinks guard)", () => {
  it("leaves out a seq scan of an empty relation", () => {
    const plan = join(seqScan("atomic_note_relations"));
    expect(plannedSeqScans(plan, guarded, counts({ atomic_note_relations: 0 }))).toEqual({
      flagged: [],
      smallTable: ["atomic_note_relations"]
    });
  });

  it("leaves out a table of 999 rows and flags one of 1,000", () => {
    const plan = seqScan("atomic_notes");
    expect(plannedSeqScans(plan, guarded, counts({ atomic_notes: 999 })).flagged).toEqual([]);
    expect(plannedSeqScans(plan, guarded, counts({ atomic_notes: 1_000 })).flagged).toEqual([
      "atomic_notes"
    ]);
    expect(planRowsLimit).toBe(1_000);
  });

  it("flags a selective filtered seq scan of a large table (Plan Rows 18 on 33,000 rows)", () => {
    const plan = seqScan("atomic_note_source_links", { "Plan Rows": 18 });
    const reading = plannedSeqScans(
      plan,
      new Set([...guarded, "atomic_note_source_links"]),
      counts({ atomic_note_source_links: 32_998 })
    );
    expect(reading).toEqual({ flagged: ["atomic_note_source_links"], smallTable: [] });
  });

  it("still flags a large seq scan of a guarded relation, at any depth", () => {
    const plan = join({
      "Node Type": "Nested Loop",
      Plans: [seqScan("atomic_note_relations"), seqScan("settings")]
    });
    expect(plannedSeqScans(plan, guarded, counts({ atomic_note_relations: 250_000 }))).toEqual({
      flagged: ["atomic_note_relations"],
      smallTable: []
    });
  });

  it("does not read an index scan as a seq scan, however large the table", () => {
    const plan: ScanPlanNode = {
      "Node Type": "Index Scan",
      "Relation Name": "atomic_note_relations"
    };
    expect(plannedSeqScans(plan, guarded, counts({ atomic_note_relations: 900_000 }))).toEqual({
      flagged: [],
      smallTable: []
    });
  });

  it("flags a guarded table without a row count (an unknown size fails closed)", () => {
    expect(plannedSeqScans(seqScan("atomic_notes"), guarded, counts({}))).toEqual({
      flagged: ["atomic_notes"],
      smallTable: []
    });
  });
});

describe("guardedRowCounts", () => {
  it("reads pg_class once and counts a never-analysed table (-1) exactly", async () => {
    const calls: string[] = [];
    const client = {
      async query(text: string) {
        calls.push(text);
        if (text.includes("pg_class"))
          return {
            rows: [
              { name: "a", rows: "5" },
              { name: "b", rows: "-1" }
            ]
          } as never;
        return { rows: [{ rows: "42" }] } as never;
      }
    };
    expect(await guardedRowCounts(client, ["a", "b", "c"])).toEqual(
      new Map([
        ["a", 5],
        ["b", 42]
      ])
    );
    expect(calls).toHaveLength(2);
  });
});
