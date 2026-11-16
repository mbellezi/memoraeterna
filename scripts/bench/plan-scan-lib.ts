// The plan walks of the benches that check an EXPLAIN (FORMAT JSON) plan for sequential scans of
// large tables: `bench:branch` (executed plans, table sizes from pg_class) and the objects.locate
// bench's backlinks guard (plain plans). Both decide "small" by the table's size (pg_class), never by
// a node's row estimate, which is after its filter. The walks are pure functions, so they are unit
// tested without a database.
import { seqScanRowLimit } from "./omni-bench-lib.js";

/** One node of `EXPLAIN (FORMAT JSON)`; only the fields the walks read. */
export interface ScanPlanNode {
  "Node Type": string;
  "Relation Name"?: string;
  /** Present in `EXPLAIN ANALYZE` only; 0 means the node was never executed. */
  "Actual Loops"?: number;
  /** The planner's estimate after the node's filter: never a table's size, so no walk decides on it. */
  "Plan Rows"?: number;
  Plans?: ScanPlanNode[];
}

/** The one query surface the row-count fetch needs (a `pg.Pool` or client fits). */
export interface RowCountClient {
  query<R = unknown>(text: string, values?: unknown[]): Promise<{ rows: R[] }>;
}

/**
 * The guarded tables' row counts from pg_class, fetched once; a table never analysed (`reltuples`
 * -1) is counted exactly. A guarded table that is missing from the result (outside `public`, or
 * renamed) has no count, and the walks then treat it as large.
 */
export async function guardedRowCounts(
  client: RowCountClient,
  relations: Iterable<string>
): Promise<Map<string, number>> {
  const result = await client.query<{ name: string; rows: string }>(
    `select c.relname as name, c.reltuples::bigint::text as rows from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relname = any($1::text[])`,
    [[...relations]]
  );
  const counts = new Map<string, number>();
  for (const { name, rows } of result.rows) {
    if (Number(rows) >= 0) counts.set(name, Number(rows));
    else {
      const exact = await client.query<{ rows: string }>(
        `select count(*)::text as rows from "${name}"`
      );
      counts.set(name, Number(exact.rows[0]!.rows));
    }
  }
  return counts;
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

/** Small only on a known count below the limit: an unknown size fails closed (is flagged). */
const isSmall = (table: string, rowCounts: ReadonlyMap<string, number>, limit: number) => {
  const rows = rowCounts.get(table);
  return rows !== undefined && rows < limit;
};

const isSeqScan = (node: ScanPlanNode) =>
  node["Node Type"].endsWith("Seq Scan") && Boolean(node["Relation Name"]);

/**
 * The `bench:branch` gate over one executed plan (`EXPLAIN (ANALYZE, FORMAT JSON)`). A node whose
 * `Actual Loops` is 0 never ran and reads nothing, so it and its children are skipped (a CTE that
 * the statement does not reference is still planned as an InitPlan that is never executed). A
 * sequential scan of a guarded table below `limit` rows (`rowCounts`, from pg_class) is the planner's
 * right and is left out as a small table; one at `limit` rows or more, or of a table with no count,
 * is flagged.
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
      else if (isSmall(table, rowCounts, limit)) smallTable.add(table);
      else flagged.add(table);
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

/** A guarded relation below this many rows is left out of the objects.locate backlinks guard. */
export const planRowsLimit = 1_000;

/**
 * The objects.locate backlinks guard over one plain plan (`EXPLAIN (FORMAT JSON)`, nothing executed).
 * "Small" is the table's size (`rowCounts`, from pg_class), never the node's `Plan Rows`: that is the
 * estimate after the node's filter, so a whole-table scan of a large table with a selective filter
 * (the regression this guard exists to catch) would read as small. A sequential scan of a guarded
 * table of `limit` rows or more, or of one with no count, is flagged; of a smaller table it goes to
 * `smallTable`.
 */
export function plannedSeqScans(
  plan: ScanPlanNode,
  guarded: ReadonlySet<string>,
  rowCounts: ReadonlyMap<string, number>,
  limit = planRowsLimit
): Pick<SeqScanReading, "flagged" | "smallTable"> {
  const flagged = new Set<string>();
  const smallTable = new Set<string>();
  const walk = (node: ScanPlanNode) => {
    if (isSeqScan(node) && guarded.has(node["Relation Name"]!)) {
      const table = node["Relation Name"]!;
      if (isSmall(table, rowCounts, limit)) smallTable.add(table);
      else flagged.add(table);
    }
    for (const child of node.Plans ?? []) walk(child);
  };
  walk(plan);
  return { flagged: [...flagged].sort(), smallTable: [...smallTable].sort() };
}
