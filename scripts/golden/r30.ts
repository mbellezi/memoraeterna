/**
 * R30: the generative calls one 30-chunk source costs (decision D14; spec 4.3; `docs/kpi-f6.md` "R30 and the per-root
 * amortization", "Counting calls"). Pure: it reads the rows an arm export holds (`ai_task_runs` joined to
 * `monitoring_operations`, the source tree), never a database.
 *
 * Attribution (4.3, written before any arm):
 *   - a row naming chapter items (items that have a parent) stays on those chapters, split equally;
 *   - a row naming only root items (items with no parent: the link job's typing and source judge, the hierarchy
 *     summary, the catalog header) is split equally over those roots (a pair call counts one half to each), then over
 *     each root's chapters by chunk share (a chapter of k chunks in a root of K chunks carries k/K of it); a
 *     single-document root is its own only chapter and takes its share whole;
 *   - a row with an empty `sources` list is attributed through its job's source item (`jobSourceItemId`), by the same
 *     two rules; a row that does not resolve (no sources and no job, or an item the tree does not hold) is reported and
 *     kept out of the fit, never guessed;
 *   - only generative rows count (`classify` of calls-per-chapter: embeddings and rankers excluded, topic calls apart);
 *     every row counts once (repairs, retries and failed attempts are calls).
 * R30 is the line calls = a + b x chunks fitted over the sources that hold chunks (ordinary least squares: the
 * chapters, and the single-document roots, which are their own chapter; a root with children holds none and its calls
 * are amortized onto them), read at 30; Transinformacao
 * (one document of 32 chunks) is counted directly and scaled by 30/32 as the check: outside 2.0 calls the larger of the
 * two is E2's reading. X7N is today's normalization (generative calls over chunks, times 30), beside it.
 */
import { z } from "zod";

import {
  classify,
  summarizeCallsPerChapter,
  type CallsPerChapter,
  type OperationCount
} from "./calls-per-chapter.ts";
import { r30Registration, subject, summaryOperations } from "../bench/ingestion-ab-registration.ts";

/** A refused input: a missing, stale or differently shaped export. The tools print the message and exit non-zero. */
export class R30InputError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "R30InputError";
  }
}

/** One source item of the run's tree. `path` is the stable identity across arms (the ids differ per clone). */
export interface SourceNode {
  id: string;
  parentId: string | null;
  /** The root's manifest key, else its title; a child's path is `<root path>/<title>`. */
  path: string;
  title: string;
  /** The manifest key of a root (null for a child), which is how Transinformacao is found. */
  key?: string | null | undefined;
  chunks: number;
  /** Characters of each chunk, in order (O1's forecast); absent when the export did not carry them. */
  chunkChars?: number[] | undefined;
}

/** One call: an `ai_task_runs` row with its `monitoring_operations` operation and sources. */
export interface CallRow {
  id: string;
  operation: string | null;
  taskType: string;
  /** A dedicated ranker served the call (it writes no text). */
  ranker?: boolean | undefined;
  /** The call's lane (`remote:<provider>`, `local`, ...): a row on a local lane is not in R30 (D53 R6). */
  lane?: string | null | undefined;
  /** `monitoring_operations.sources[].id`. */
  sources: readonly string[];
  /** The source item of the call's job (`ai_task_runs.job_id`), when the exporter resolved one. */
  jobSourceItemId?: string | null | undefined;
}

/** The registered subject's shape: roots, source items (roots with children included) and chunks. */
export interface SubjectShape {
  roots: number;
  items: number;
  chunks: number;
}

export const registeredSubjectShape: SubjectShape = {
  roots: subject.roots,
  items: subject.sources,
  chunks: subject.chunks
};

export interface Tree {
  nodes: ReadonlyMap<string, SourceNode>;
  children: ReadonlyMap<string, readonly string[]>;
  roots: readonly string[];
  leaves: readonly string[];
}

/** Builds the tree and refuses a cycle, a dangling parent, a duplicate id or path, and a negative chunk count. */
export function buildTree(nodes: readonly SourceNode[]): Tree {
  const byId = new Map<string, SourceNode>();
  const paths = new Set<string>();
  for (const node of nodes) {
    if (byId.has(node.id)) throw new R30InputError(`the source tree lists ${node.id} twice`);
    if (paths.has(node.path))
      throw new R30InputError(
        `two source items share the path ${node.path}: arms cannot be aligned`
      );
    if (!Number.isFinite(node.chunks) || node.chunks < 0)
      throw new R30InputError(`${node.path} has an invalid chunk count`);
    byId.set(node.id, node);
    paths.add(node.path);
  }
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    if (!byId.has(node.parentId))
      throw new R30InputError(`${node.path} names a parent that the source tree does not hold`);
    children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
  }
  for (const node of nodes) {
    const seen = new Set<string>();
    for (
      let at: SourceNode | undefined = node;
      at;
      at = at.parentId ? byId.get(at.parentId) : undefined
    ) {
      if (seen.has(at.id)) throw new R30InputError("the source tree has a cycle");
      seen.add(at.id);
    }
  }
  const order = (ids: string[]) =>
    ids.sort((a, b) => byId.get(a)!.path.localeCompare(byId.get(b)!.path));
  return {
    nodes: byId,
    children,
    roots: order(nodes.filter((node) => node.parentId === null).map((node) => node.id)),
    leaves: order(nodes.filter((node) => !children.has(node.id)).map((node) => node.id))
  };
}

/** Refuses a tree that is not golden-small's shape (a stale or differently shaped export). */
export function requireSubjectShape(
  tree: Tree,
  shape: SubjectShape = registeredSubjectShape
): void {
  const chunks = [...tree.nodes.values()].reduce((sum, node) => sum + node.chunks, 0);
  const actual = { roots: tree.roots.length, items: tree.nodes.size, chunks };
  const wrong = (Object.keys(shape) as Array<keyof SubjectShape>)
    .filter((name) => actual[name] !== shape[name])
    .map((name) => `${name} ${actual[name]} (registered ${shape[name]})`);
  if (wrong.length > 0)
    throw new R30InputError(
      `the export is not the registered subject (${subject.manifestName}): ${wrong.join(", ")}`
    );
}

function leavesUnder(tree: Tree, id: string): string[] {
  const kids = tree.children.get(id);
  if (!kids) return [id];
  return kids.flatMap((kid) => leavesUnder(tree, kid));
}

export type UnresolvedReason =
  "no_sources_and_no_job" | "job_source_not_in_tree" | "source_not_in_tree" | "root_without_chunks";

export interface Unresolved {
  reason: UnresolvedReason;
  rowId: string;
  operation: string | null;
}

/** The generative calls of each chapter, by operation. Keyed by path. */
export interface Attribution {
  perSource: Map<string, { calls: number; byOperation: Record<string, number> }>;
  /** Generative rows counted, split or not (an unresolved row is in `unresolved`, not here). */
  attributedRows: number;
  attributedCalls: number;
  unresolved: Unresolved[];
  /** Rows resolved through their job (empty `sources`). */
  viaJobRows: number;
  /** Rows that named chapters and roots together (attributed to the chapters they name). */
  mixedRows: number;
  /** Rows kept on the chapters they name, and rows that named only roots (amortized by chunk share). */
  chapterRows: number;
  rootRows: number;
  /** Generative rows with no monitoring operation (classified by task type). */
  rowsWithoutOperation: number;
  /** Everything generative, including unresolved rows: X7N's numerator. */
  generativeRows: number;
}

export const operationKey = (row: Pick<CallRow, "operation" | "taskType">): string =>
  row.operation ?? row.taskType;

/** True for the summary operations (`summary`, `summary_map`, `summary_reduce`, `hierarchy_summary`). */
export function isSummaryCall(row: Pick<CallRow, "operation" | "taskType">): boolean {
  return row.operation === null
    ? row.taskType === "summarization"
    : summaryOperations.includes(row.operation);
}

export function attributeCalls(tree: Tree, rows: readonly CallRow[]): Attribution {
  const perSource = new Map<string, { calls: number; byOperation: Record<string, number> }>();
  for (const id of tree.leaves)
    perSource.set(tree.nodes.get(id)!.path, { calls: 0, byOperation: {} });
  const result: Attribution = {
    perSource,
    attributedRows: 0,
    attributedCalls: 0,
    unresolved: [],
    viaJobRows: 0,
    mixedRows: 0,
    chapterRows: 0,
    rootRows: 0,
    rowsWithoutOperation: 0,
    generativeRows: 0
  };
  const give = (leaf: string, share: number, operation: string) => {
    const entry = perSource.get(tree.nodes.get(leaf)!.path)!;
    entry.calls += share;
    entry.byOperation[operation] = (entry.byOperation[operation] ?? 0) + share;
  };
  for (const row of rows) {
    if (
      classify({
        operation: row.operation,
        task: row.taskType,
        ranker: row.ranker,
        local: isLocalLane(row.lane)
      }) !== "generative"
    )
      continue;
    result.generativeRows += 1;
    if (row.operation === null) result.rowsWithoutOperation += 1;
    const unresolved = (reason: UnresolvedReason) =>
      result.unresolved.push({ reason, rowId: row.id, operation: row.operation });
    let ids = [...new Set(row.sources)];
    let viaJob = false;
    if (ids.length === 0) {
      if (!row.jobSourceItemId) {
        unresolved("no_sources_and_no_job");
        continue;
      }
      if (!tree.nodes.has(row.jobSourceItemId)) {
        unresolved("job_source_not_in_tree");
        continue;
      }
      ids = [row.jobSourceItemId];
      viaJob = true;
    }
    if (ids.some((id) => !tree.nodes.has(id))) {
      unresolved("source_not_in_tree");
      continue;
    }
    // A chapter item has a parent; a root item has none (a single-document root is a root item and its own chapter).
    const chapters = ids.filter((id) => tree.nodes.get(id)!.parentId !== null);
    const roots = ids.filter((id) => tree.nodes.get(id)!.parentId === null);
    const units = chapters.length > 0 ? chapters : roots;
    if (chapters.length > 0 && roots.length > 0) result.mixedRows += 1;
    const operation = operationKey(row);
    const shares: Array<[string, number]> = [];
    let failed = false;
    for (const unit of units) {
      const leaves = leavesUnder(tree, unit);
      const total = leaves.reduce((sum, id) => sum + tree.nodes.get(id)!.chunks, 0);
      if (leaves.length > 1 && total <= 0) {
        failed = true;
        break;
      }
      for (const leaf of leaves)
        shares.push([
          leaf,
          leaves.length === 1
            ? 1 / units.length
            : (1 / units.length) * (tree.nodes.get(leaf)!.chunks / total)
        ]);
    }
    if (failed) {
      unresolved("root_without_chunks");
      continue;
    }
    for (const [leaf, share] of shares) give(leaf, share, operation);
    result.attributedRows += 1;
    result.attributedCalls += 1;
    if (chapters.length > 0) result.chapterRows += 1;
    else result.rootRows += 1;
    if (viaJob) result.viaJobRows += 1;
  }
  return result;
}

export interface Fit {
  /** calls = intercept + slope x chunks. */
  intercept: number;
  slope: number;
  points: number;
  /** Coefficient of determination; null when the calls do not vary. */
  r2: number | null;
}

/** Ordinary least squares; refuses fewer than two points or no spread in chunks. */
export function fitCallsPerChunk(points: ReadonlyArray<{ chunks: number; calls: number }>): Fit {
  if (points.length < 2) throw new R30InputError("the per-source fit needs at least two sources");
  const n = points.length;
  const meanX = points.reduce((sum, p) => sum + p.chunks, 0) / n;
  const meanY = points.reduce((sum, p) => sum + p.calls, 0) / n;
  const sxx = points.reduce((sum, p) => sum + (p.chunks - meanX) ** 2, 0);
  if (sxx === 0)
    throw new R30InputError("the sources all have the same chunk count: the fit has no slope");
  const sxy = points.reduce((sum, p) => sum + (p.chunks - meanX) * (p.calls - meanY), 0);
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const syy = points.reduce((sum, p) => sum + (p.calls - meanY) ** 2, 0);
  const residual = points.reduce(
    (sum, p) => sum + (p.calls - (intercept + slope * p.chunks)) ** 2,
    0
  );
  return { intercept, slope, points: n, r2: syy === 0 ? null : 1 - residual / syy };
}

export const readFit = (fit: Fit, chunks: number): number => fit.intercept + fit.slope * chunks;

/** The sources the fit runs over: the chapters that hold chunks (a container's calls are amortized onto them). */
export const fitPoints = <T extends { chunks: number }>(rows: readonly T[]): T[] =>
  rows.filter((row) => row.chunks > 0);

export interface R30Result {
  fit: Fit;
  /** fit(30). */
  r30: number;
  direct: { key: string; path: string; chunks: number; calls: number; scaledTo30: number };
  check: { difference: number; toleranceCalls: number; within: boolean };
  /** What E2 reads: the fit, or the larger of the fit and the scaled direct count outside the check. */
  e2Reading: { value: number; basis: "fit" | "larger-of-fit-and-direct" };
  perSource: Array<{
    path: string;
    chunks: number;
    calls: number;
    byOperation: Record<string, number>;
  }>;
  attribution: Omit<Attribution, "perSource">;
  x7n: CallsPerChapter;
}

/** A lane that is local: `local`, `local:embed`, ... (D53 R6). */
const isLocalLane = (lane: string | null | undefined): boolean => (lane ?? "").startsWith("local");

/** Counts of generative calls by operation and task for `summarizeCallsPerChapter` (X7N): every row, resolved or not. */
export function operationCounts(rows: readonly CallRow[]): OperationCount[] {
  const grouped = new Map<string, OperationCount>();
  for (const row of rows) {
    const key = `${row.operation ?? ""}|${row.taskType}|${row.ranker ? "r" : ""}|${isLocalLane(row.lane) ? "l" : ""}`;
    const found = grouped.get(key);
    if (found) found.calls += 1;
    else
      grouped.set(key, {
        operation: row.operation,
        task: row.taskType,
        calls: 1,
        ...(row.ranker ? { ranker: true } : {}),
        ...(isLocalLane(row.lane) ? { local: true } : {})
      });
  }
  return [...grouped.values()];
}

export interface R30Options {
  shape?: SubjectShape;
  /** Skip the registered-shape check (unit fixtures only; no command line reaches it). */
  skipShapeCheck?: boolean;
  transinformacao?: { key: string; chunks: number };
  referenceChunks?: number;
  toleranceCalls?: number;
}

/** The per-source calls and fit read from an attribution; `perSource` order is the tree's. */
export function fitAttribution(
  tree: Tree,
  attribution: Attribution
): { fit: Fit; rows: R30Result["perSource"] } {
  const rows = tree.leaves.map((id) => {
    const node = tree.nodes.get(id)!;
    const entry = attribution.perSource.get(node.path)!;
    return {
      path: node.path,
      chunks: node.chunks,
      calls: entry.calls,
      byOperation: entry.byOperation
    };
  });
  return { fit: fitCallsPerChunk(fitPoints(rows)), rows };
}

export function computeR30(
  tree: Tree,
  rows: readonly CallRow[],
  options: R30Options = {}
): R30Result {
  if (!options.skipShapeCheck) requireSubjectShape(tree, options.shape);
  const referenceChunks = options.referenceChunks ?? subject.referenceChapterChunks;
  const direct = options.transinformacao ?? subject.transinformacao;
  const attribution = attributeCalls(tree, rows);
  const { fit, rows: perSource } = fitAttribution(tree, attribution);
  const node = [...tree.nodes.values()].find((candidate) => candidate.key === direct.key);
  if (!node)
    throw new R30InputError(
      `the export has no source with the key ${direct.key}: the direct check cannot run`
    );
  if (tree.children.has(node.id) || node.chunks !== direct.chunks)
    throw new R30InputError(
      `${direct.key} must be one document of ${direct.chunks} chunks (the export has ${node.chunks}${tree.children.has(node.id) ? " in several parts" : ""})`
    );
  const directCalls = attribution.perSource.get(node.path)!.calls;
  const scaled = (directCalls * referenceChunks) / direct.chunks;
  const r30 = readFit(fit, referenceChunks);
  const tolerance = options.toleranceCalls ?? r30Registration.fitCheckToleranceCalls;
  const difference = Math.abs(r30 - scaled);
  const within = difference <= tolerance;
  return {
    fit,
    r30,
    direct: {
      key: direct.key,
      path: node.path,
      chunks: node.chunks,
      calls: directCalls,
      scaledTo30: scaled
    },
    check: { difference, toleranceCalls: tolerance, within },
    e2Reading: within
      ? { value: r30, basis: "fit" }
      : { value: Math.max(r30, scaled), basis: "larger-of-fit-and-direct" },
    perSource,
    attribution: {
      attributedRows: attribution.attributedRows,
      attributedCalls: attribution.attributedCalls,
      unresolved: attribution.unresolved,
      viaJobRows: attribution.viaJobRows,
      mixedRows: attribution.mixedRows,
      chapterRows: attribution.chapterRows,
      rootRows: attribution.rootRows,
      rowsWithoutOperation: attribution.rowsWithoutOperation,
      generativeRows: attribution.generativeRows
    },
    x7n: summarizeCallsPerChapter(
      operationCounts(rows),
      tree.leaves.reduce((sum, id) => sum + tree.nodes.get(id)!.chunks, 0),
      referenceChunks
    )
  };
}

/** The arms' per-source results aligned by path: an arm that does not cover the other's sources is refused. */
function alignedPaths(a: R30Result, b: R30Result, labels: [string, string]): string[] {
  const left = a.perSource.map((row) => row.path);
  const right = new Set(b.perSource.map((row) => row.path));
  const missing = left.filter((path) => !right.has(path));
  if (missing.length > 0 || right.size !== left.length)
    throw new R30InputError(
      `${labels[0]} and ${labels[1]} do not list the same sources (${missing.slice(0, 3).join(", ") || "different counts"})`
    );
  return left;
}

export interface L1Alone {
  r30: number;
  fit: Fit;
  /** "computed (L1 alone)": the re-base record's name for it. */
  label: "computed (L1 alone)";
  perSource: Array<{ path: string; chunks: number; calls: number }>;
  /** Transinformacao's direct count of the same per-source calls, scaled by 30/32 (the registered check). */
  direct: { key: string; path: string; chunks: number; calls: number; scaledTo30: number };
  check: { difference: number; toleranceCalls: number; within: boolean };
  /** What E2 reads for L1 alone: the fit, or the larger of the fit and the direct count outside the check (review M2). */
  e2Reading: { value: number; basis: "fit" | "larger-of-fit-and-direct" };
}

/**
 * R30 of L1 alone, which no arm runs: per source, A2's calls outside the summary operations plus B1's summary-operation
 * calls, through the same fit (4.3).
 */
export function computeL1Alone(a2: R30Result, b1: R30Result): L1Alone {
  const paths = alignedPaths(a2, b1, ["A2", "B1"]);
  const left = new Map(a2.perSource.map((row) => [row.path, row] as const));
  const right = new Map(b1.perSource.map((row) => [row.path, row] as const));
  const sumOf = (row: R30Result["perSource"][number], summaries: boolean) =>
    Object.entries(row.byOperation)
      .filter(([operation]) => isSummaryCall({ operation, taskType: "" }) === summaries)
      .reduce((sum, [, calls]) => sum + calls, 0);
  const perSource = paths.map((path) => {
    const a = left.get(path)!;
    const b = right.get(path)!;
    if (a.chunks !== b.chunks)
      throw new R30InputError(`${path} has different chunk counts in A2 and B1`);
    return { path, chunks: a.chunks, calls: sumOf(a, false) + sumOf(b, true) };
  });
  const fit = fitCallsPerChunk(fitPoints(perSource));
  const r30 = readFit(fit, subject.referenceChapterChunks);
  // The registered check applies to every R30 reading (4.3): |fit(30) - direct(Transinformacao) x 30/32| <= 2.0, else
  // E2 reads the larger of the two.
  if (a2.direct.path !== b1.direct.path || a2.direct.key !== b1.direct.key)
    throw new R30InputError("A2 and B1 do not name the same direct-check source");
  const row = perSource.find((item) => item.path === a2.direct.path);
  if (!row || row.chunks !== a2.direct.chunks)
    throw new R30InputError(
      `${a2.direct.key} must be the one document of ${a2.direct.chunks} chunks in both arms`
    );
  const scaled = (row.calls * subject.referenceChapterChunks) / row.chunks;
  const difference = Math.abs(r30 - scaled);
  const within = difference <= r30Registration.fitCheckToleranceCalls;
  return {
    r30,
    fit,
    label: "computed (L1 alone)",
    perSource,
    direct: {
      key: a2.direct.key,
      path: row.path,
      chunks: row.chunks,
      calls: row.calls,
      scaledTo30: scaled
    },
    check: { difference, toleranceCalls: r30Registration.fitCheckToleranceCalls, within },
    e2Reading: within
      ? { value: r30, basis: "fit" }
      : { value: Math.max(r30, scaled), basis: "larger-of-fit-and-direct" }
  };
}

export interface SummaryIndependence {
  checked: boolean;
  /** True when the summary-operation calls of every source are equal in both arms. */
  independent: boolean | null;
  against: string | null;
  differences: Array<{ path: string; windowed: number; other: number }>;
}

/**
 * [I] 4.3: B1's summary calls must not depend on the window flag. Checked against another windowed arm of another
 * window (L2a) or the same one (B2); with none, it is reported unchecked and L1 alone stays unverified.
 */
export function checkSummaryIndependence(
  b1: R30Result,
  other: { label: string; result: R30Result } | null
): SummaryIndependence {
  if (!other) return { checked: false, independent: null, against: null, differences: [] };
  alignedPaths(b1, other.result, ["B1", other.label]);
  const summaryCalls = (row: R30Result["perSource"][number]) =>
    Object.entries(row.byOperation)
      .filter(([operation]) => isSummaryCall({ operation, taskType: "" }))
      .reduce((sum, [, calls]) => sum + calls, 0);
  const otherByPath = new Map(other.result.perSource.map((row) => [row.path, row] as const));
  const differences = b1.perSource.flatMap((row) => {
    const windowed = summaryCalls(row);
    const compared = summaryCalls(otherByPath.get(row.path)!);
    return Math.abs(windowed - compared) > 1e-9
      ? [{ path: row.path, windowed, other: compared }]
      : [];
  });
  return {
    checked: true,
    independent: differences.length === 0,
    against: other.label,
    differences
  };
}

/** The mean R30 of arms of one kind (B1 and B2; A2 and A3). */
export function meanR30(results: readonly R30Result[]): number {
  if (results.length === 0) throw new R30InputError("no arm to average");
  return results.reduce((sum, result) => sum + result.e2Reading.value, 0) / results.length;
}

// --- The input of the R30 tools --------------------------------------------------------------------------------------

export const sourceNodeSchema = z.object({
  id: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  path: z.string().min(1),
  title: z.string(),
  key: z.string().nullable().optional(),
  chunks: z.number().int().nonnegative(),
  chunkChars: z.array(z.number().nonnegative()).optional()
});

export const callRowSchema = z.object({
  id: z.string().min(1),
  operation: z.string().nullable(),
  taskType: z.string().min(1),
  ranker: z.boolean().optional(),
  lane: z.string().nullable().optional(),
  sources: z.array(z.string()),
  jobSourceItemId: z.string().nullable().optional()
});

/** What the R30 tools read of an arm export (`scripts/bench/ingestion-ab-export.ts` writes more beside it). */
export const r30InputSchema = z.object({
  tree: z.array(sourceNodeSchema).min(1),
  calls: z.array(callRowSchema)
});
export type R30Input = z.infer<typeof r30InputSchema>;

/** Validates an export's tree and calls; a missing or differently shaped file is a named refusal. */
export function parseR30Input(value: unknown, label = "the export"): R30Input {
  const parsed = r30InputSchema.safeParse(value);
  if (!parsed.success)
    throw new R30InputError(
      `${label} is not an R30 input (tree and calls): ${parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ")}`
    );
  return parsed.data;
}

const fixed = (value: number, digits = 2) => value.toFixed(digits);

/** The R30 report beside X7N, as Markdown. */
export function renderR30Markdown(result: R30Result, label: string | null = null): string {
  const { attribution: a } = result;
  const lines = [
    `# R30${label ? `: ${label}` : ""}`,
    "",
    `Fit over ${result.fit.points} sources: calls = ${fixed(result.fit.intercept)} + ${fixed(result.fit.slope, 3)} x chunks` +
      `${result.fit.r2 === null ? "" : ` (r2 ${fixed(result.fit.r2, 3)})`}.`,
    "",
    `- **R30 (fit at ${subject.referenceChapterChunks} chunks): ${fixed(result.r30)}**`,
    `- Direct, ${result.direct.key}: ${fixed(result.direct.calls)} calls over ${result.direct.chunks} chunks, ` +
      `${fixed(result.direct.scaledTo30)} scaled to ${subject.referenceChapterChunks}`,
    `- Check: |fit - direct| = ${fixed(result.check.difference)} against ${fixed(result.check.toleranceCalls, 1)}: ` +
      `${result.check.within ? "within" : "OUTSIDE"}`,
    `- **E2 reads ${fixed(result.e2Reading.value)}** (${result.e2Reading.basis === "fit" ? "the fit" : "the larger of the two: the check failed"})`,
    `- X7N (generative calls over ${result.x7n.chunks ?? "unknown"} chunks, per ${result.x7n.chapterChunks}): ` +
      `${result.x7n.generative.perChapter === null ? "unknown" : fixed(result.x7n.generative.perChapter, 1)}`,
    "",
    `Rows: ${a.generativeRows} generative; ${a.chapterRows} kept on their chapters, ${a.rootRows} amortized by chunk share over their roots` +
      `, ${a.viaJobRows} resolved through their job, ${a.mixedRows} mixed (chapters and roots).`,
    `Unresolved and kept out of the fit: ${a.unresolved.length}` +
      `${a.unresolved.length > 0 ? ` (${[...new Set(a.unresolved.map((item) => item.reason))].join(", ")})` : ""}.`,
    "",
    "| Source | Chunks | Calls |",
    "| --- | ---: | ---: |",
    ...result.perSource.map((row) => `| ${row.path} | ${row.chunks} | ${fixed(row.calls)} |`),
    ""
  ];
  return lines.join("\n");
}
