// The plan walks of the benches that check an EXPLAIN (FORMAT JSON) plan for sequential scans of
// large tables: `bench:branch` (executed plans, table sizes from pg_class) and the objects.locate
// bench's backlinks guard (plain plans, the planner's own row estimate). Pure functions, so they
// are unit tested without a database.
import { seqScanRowLimit } from "./omni-bench-lib.js";

/** One node of `EXPLAIN (FORMAT JSON)`; only the fields the walks read. */
export interface ScanPlanNode {
  "Node Type": string;
  "Relation Name"?: string;
  /** Present in `EXPLAIN ANALYZE` only; 0 means the node was never executed. */
  "Actual Loops"?: number;
  /** The planner's row estimate for the node (after its filter). */
  "Plan Rows"?: number;
  Plans?: ScanPlanNode[];
}

/** A guarded table read whole, split by whether it counts. */
export interface SeqScanReading {
  /** Large tables read whole: these fail the check. */
  flagged: string[];
  /** Guarded tables whose scan was in a node that never ran (`Actual Loops` 0, children included). */
  notExecuted: string[];
  /** Guarded tables scanned but too small for an index to matter. */
  smallTable: string[];
}

const isSeqScan = (node: ScanPlanNode) =>
  node["Node Type"].endsWith("Seq Scan") && Boolean(node["Relation Name"]);

/**
 * The `bench:branch` gate over one executed plan (`EXPLAIN (ANALYZE, FORMAT JSON)`). A node whose
 * `Actual Loops` is 0 never ran and reads nothing, so it and its children are skipped (a CTE that
 * the statement does not reference is still planned as an InitPlan that is never executed). A
 * sequential scan of a guarded table below `limit` rows (`rowCounts`, from pg_class) is the planner's
 * right and is left out as a small table; one at `limit` rows or more is flagged.
 */
export function executedSeqScans(
  plan: ScanPlanNode,
  guarded: ReadonlySet<string>,
  rowCounts: ReadonlyMap<string, number>,
  limit = seqScanRowLimit
): SeqScanReading {
  const flagged = new Set<string>();
  const notExecuted = new Set<string>();
  const smallTable = new Set<string>();
  const walk = (node: ScanPlanNode, skipped: boolean) => {
    const never = skipped || node["Actual Loops"] === 0;
    if (isSeqScan(node) && guarded.has(node["Relation Name"]!)) {
      const table = node["Relation Name"]!;
      if (never) notExecuted.add(table);
      else if ((rowCounts.get(table) ?? 0) >= limit) flagged.add(table);
      else smallTable.add(table);
    }
    for (const child of node.Plans ?? []) walk(child, never);
  };
  walk(plan, false);
  return {
    flagged: [...flagged].sort(),
    notExecuted: [...notExecuted].sort(),
    smallTable: [...smallTable].sort()
  };
}

/** A scan the planner expects to return fewer rows than this is not "the whole table" at cost. */
export const planRowsLimit = 1_000;

/**
 * The objects.locate backlinks guard over one plain plan (`EXPLAIN (FORMAT JSON)`, nothing executed).
 * A sequential scan of a guarded table is flagged only when the planner's estimate for that node
 * is `limit` rows or more; a smaller estimate (an empty or tiny table) goes to `smallTable`.
 */
export function plannedSeqScans(
  plan: ScanPlanNode,
  guarded: ReadonlySet<string>,
  limit = planRowsLimit
): Pick<SeqScanReading, "flagged" | "smallTable"> {
  const flagged = new Set<string>();
  const smallTable = new Set<string>();
  const walk = (node: ScanPlanNode) => {
    if (isSeqScan(node) && guarded.has(node["Relation Name"]!)) {
      if ((node["Plan Rows"] ?? 0) >= limit) flagged.add(node["Relation Name"]!);
      else smallTable.add(node["Relation Name"]!);
    }
    for (const child of node.Plans ?? []) walk(child);
  };
  walk(plan);
  return { flagged: [...flagged].sort(), smallTable: [...smallTable].sort() };
}
