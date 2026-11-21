import { describe, expect, it } from "vitest";

import { subject } from "../bench/ingestion-ab-registration.ts";
import { callRow, goldenSmallCalls, goldenSmallNodes } from "./r30-fixtures.ts";
import {
  R30InputError,
  attributeCalls,
  buildTree,
  checkSummaryIndependence,
  computeL1Alone,
  computeR30,
  fitCallsPerChunk,
  isSummaryCall,
  meanR30,
  readFit,
  requireSubjectShape,
  type SourceNode
} from "./r30.ts";

const row = callRow;

/** A two-chapter root of 10 chunks (4 + 6) and a single-document root of 5 chunks. */
const small: SourceNode[] = [
  { id: "root-a", parentId: null, path: "root-a", title: "Root A", key: "root-a", chunks: 0 },
  { id: "a1", parentId: "root-a", path: "root-a/One", title: "One", chunks: 4 },
  { id: "a2", parentId: "root-a", path: "root-a/Two", title: "Two", chunks: 6 },
  { id: "root-b", parentId: null, path: "root-b", title: "Root B", key: "root-b", chunks: 5 }
];

const callsOf = (result: ReturnType<typeof attributeCalls>, path: string) =>
  result.perSource.get(path)!.calls;

describe("the source tree", () => {
  it("has leaves (chapters and single-document roots) and roots", () => {
    const tree = buildTree(small);
    expect(tree.roots).toEqual(["root-a", "root-b"]);
    expect(tree.leaves).toEqual(["a1", "a2", "root-b"]);
  });

  it("refuses a duplicate id, a duplicate path, a dangling parent and a cycle", () => {
    expect(() => buildTree([...small, small[1]!])).toThrow(R30InputError);
    expect(() => buildTree([...small, { ...small[1]!, id: "x" }])).toThrow(/share the path/);
    expect(() =>
      buildTree([{ id: "x", parentId: "ghost", path: "x", title: "x", chunks: 1 }])
    ).toThrow(/parent/);
    expect(() =>
      buildTree([
        { id: "p", parentId: "q", path: "p", title: "p", chunks: 1 },
        { id: "q", parentId: "p", path: "q", title: "q", chunks: 1 }
      ])
    ).toThrow(/cycle/);
  });

  it("refuses a tree that is not the registered subject", () => {
    expect(() => requireSubjectShape(buildTree(small))).toThrow(/not the registered subject/);
  });
});

describe("attribution (4.3)", () => {
  const tree = buildTree(small);

  it("keeps a chapter row on its chapter, and splits a row naming two chapters equally", () => {
    const result = attributeCalls(tree, [
      row("graph_source_chunks", ["a1"]),
      row("graph_source_chunks", ["a1", "a2"])
    ]);
    expect(callsOf(result, "root-a/One")).toBeCloseTo(1.5);
    expect(callsOf(result, "root-a/Two")).toBeCloseTo(0.5);
    expect(result.attributedCalls).toBe(2);
  });

  it("counts calls on remote generative lanes only: a local generative row that is no ranker is not in R30 (D53 R6)", () => {
    const result = attributeCalls(tree, [
      row("graph_source_chunks", ["a1"], { lane: "remote:codex" }),
      row("relation_typing", ["a1"], { lane: "local" }),
      row("graph_source_chunks", ["a2"], { lane: "local:mlx" }),
      row("graph_source_chunks", ["a2"])
    ]);
    // The remote row and the row with no lane count; both local rows are left out, ranker flag or not.
    expect(result.generativeRows).toBe(2);
    expect(result.attributedCalls).toBe(2);
    expect(callsOf(result, "root-a/One")).toBe(1);
    expect(callsOf(result, "root-a/Two")).toBe(1);
  });

  it("amortizes a root row over the root's chapters by chunk share (a two-chapter root: 4/10 and 6/10)", () => {
    const result = attributeCalls(tree, [row("hierarchy_summary", ["root-a"])]);
    expect(callsOf(result, "root-a/One")).toBeCloseTo(0.4);
    expect(callsOf(result, "root-a/Two")).toBeCloseTo(0.6);
    expect(callsOf(result, "root-b")).toBe(0);
  });

  it("splits a pair call over two roots one half each, then by chunk share inside a root", () => {
    const result = attributeCalls(tree, [row("source_judge", ["root-a", "root-b"])]);
    expect(callsOf(result, "root-a/One")).toBeCloseTo(0.5 * 0.4);
    expect(callsOf(result, "root-a/Two")).toBeCloseTo(0.5 * 0.6);
    // A single-document root is its own chapter: the half goes whole to it.
    expect(callsOf(result, "root-b")).toBeCloseTo(0.5);
    const total = [...result.perSource.values()].reduce((sum, entry) => sum + entry.calls, 0);
    expect(total).toBeCloseTo(1);
  });

  it("attributes a row with empty sources through its job's source item", () => {
    const viaChapter = row("relation_typing", [], { jobSourceItemId: "a2" });
    const viaRoot = row("relation_typing", [], { jobSourceItemId: "root-a" });
    const result = attributeCalls(tree, [viaChapter, viaRoot]);
    expect(callsOf(result, "root-a/Two")).toBeCloseTo(1 + 0.6);
    expect(callsOf(result, "root-a/One")).toBeCloseTo(0.4);
    expect(result.viaJobRows).toBe(2);
    expect(result.unresolved).toEqual([]);
  });

  it("reports, and keeps out of the fit, a row that does not resolve", () => {
    const result = attributeCalls(tree, [
      row("relation_typing", []),
      row("relation_typing", [], { jobSourceItemId: "elsewhere" }),
      row("graph_source_chunks", ["a1", "not-in-the-tree"])
    ]);
    expect(result.unresolved.map((item) => item.reason)).toEqual([
      "no_sources_and_no_job",
      "job_source_not_in_tree",
      "source_not_in_tree"
    ]);
    expect(result.attributedCalls).toBe(0);
    expect(result.generativeRows).toBe(3);
    expect([...result.perSource.values()].every((entry) => entry.calls === 0)).toBe(true);
  });

  it("refuses to guess a split over a root with no chunks", () => {
    const hollow = buildTree([
      { id: "r", parentId: null, path: "r", title: "r", chunks: 0 },
      { id: "c", parentId: "r", path: "r/c", title: "c", chunks: 0 },
      { id: "d", parentId: "r", path: "r/d", title: "d", chunks: 0 }
    ]);
    const result = attributeCalls(hollow, [row("hierarchy_summary", ["r"])]);
    expect(result.unresolved[0]?.reason).toBe("root_without_chunks");
  });

  it("counts a mixed row on the chapters it names and reports it", () => {
    const result = attributeCalls(tree, [row("source_judge", ["a1", "root-a"])]);
    expect(callsOf(result, "root-a/One")).toBe(1);
    expect(callsOf(result, "root-a/Two")).toBe(0);
    expect(result.mixedRows).toBe(1);
  });

  it("counts only generative rows: embeddings, rankers and topic calls stay out", () => {
    const result = attributeCalls(tree, [
      { id: "e", operation: "note_embedding", taskType: "embedding", sources: ["a1"] },
      {
        id: "k",
        operation: "relation_decide",
        taskType: "reranking",
        ranker: true,
        sources: ["a1"]
      },
      { id: "t", operation: "topic_name", taskType: "structured-output", sources: ["a1"] },
      row("graph_source_chunks", ["a1"])
    ]);
    expect(callsOf(result, "root-a/One")).toBe(1);
    expect(result.generativeRows).toBe(1);
  });

  it("counts every row once, repairs and failed attempts included", () => {
    const rows = [
      row("graph_source_chunks", ["a2"]),
      row("graph_source_chunks_repair", ["a2"]),
      row("graph_source_chunks", ["a2"])
    ];
    expect(callsOf(attributeCalls(tree, rows), "root-a/Two")).toBe(3);
  });

  it("recognises the summary operations, a null operation by its task type", () => {
    expect(isSummaryCall({ operation: "summary_map", taskType: "summarization" })).toBe(true);
    expect(isSummaryCall({ operation: "hierarchy_summary", taskType: "summarization" })).toBe(true);
    expect(
      isSummaryCall({ operation: "graph_source_chunks", taskType: "knowledge-graph-generation" })
    ).toBe(false);
    expect(isSummaryCall({ operation: null, taskType: "summarization" })).toBe(true);
    expect(isSummaryCall({ operation: null, taskType: "atomic-note-generation" })).toBe(false);
  });
});

describe("the per-source fit", () => {
  it("recovers a known intercept and slope and reads it at 30", () => {
    const points = [3, 5, 8, 13, 21].map((chunks) => ({ chunks, calls: 2 + 0.5 * chunks }));
    const fit = fitCallsPerChunk(points);
    expect(fit.intercept).toBeCloseTo(2);
    expect(fit.slope).toBeCloseTo(0.5);
    expect(fit.r2).toBeCloseTo(1);
    expect(readFit(fit, 30)).toBeCloseTo(17);
  });

  it("refuses fewer than two sources and sources with one chunk count", () => {
    expect(() => fitCallsPerChunk([{ chunks: 4, calls: 3 }])).toThrow(/at least two/);
    expect(() =>
      fitCallsPerChunk([
        { chunks: 4, calls: 3 },
        { chunks: 4, calls: 5 }
      ])
    ).toThrow(/no slope/);
  });

  it("has no r2 when the calls do not vary", () => {
    expect(
      fitCallsPerChunk([
        { chunks: 1, calls: 2 },
        { chunks: 3, calls: 2 }
      ]).r2
    ).toBeNull();
  });
});

/** A synthetic golden-small (`r30-fixtures.ts`): each chapter costs `chunks` graph rows and 2 summary rows, so a = 2, b = 1. */
function goldenSmall(extra: { perChapter?: (chunks: number) => number } = {}) {
  const fixture = goldenSmallNodes();
  return {
    nodes: fixture.nodes,
    rows: goldenSmallCalls(fixture, extra.perChapter ? { graph: extra.perChapter } : {})
  };
}

describe("R30 on a synthetic golden-small", () => {
  it("is the registered shape, and the fit recovers a = 2 and b = 1 so R30 = 32", () => {
    const { nodes, rows } = goldenSmall();
    const tree = buildTree(nodes);
    expect(() => requireSubjectShape(tree)).not.toThrow();
    const result = computeR30(tree, rows);
    expect(result.fit.intercept).toBeCloseTo(2);
    expect(result.fit.slope).toBeCloseTo(1);
    expect(result.r30).toBeCloseTo(32);
    expect(result.direct.calls).toBe(34);
    expect(result.direct.scaledTo30).toBeCloseTo((34 * 30) / 32);
    expect(result.check.within).toBe(true);
    expect(result.e2Reading).toEqual({ value: result.r30, basis: "fit" });
    expect(result.attribution.unresolved).toEqual([]);
  });

  it("reads the larger of the fit and the direct count when the check fails by more than 2.0 calls", () => {
    // Transinformacao alone costs 8 extra calls: the fit passes between its point and the rest, the direct count does not.
    const { nodes, rows } = goldenSmall();
    const base = computeR30(buildTree(nodes), rows);
    expect(base.check).toMatchObject({ toleranceCalls: 2, within: true });
    for (let i = 0; i < 8; i += 1)
      rows.push(row("graph_source_chunks", [subject.transinformacao.key]));
    const result = computeR30(buildTree(nodes), rows);
    expect(result.check.within).toBe(false);
    expect(result.check.difference).toBeGreaterThan(2);
    expect(result.e2Reading.basis).toBe("larger-of-fit-and-direct");
    expect(result.e2Reading.value).toBeCloseTo(Math.max(result.r30, result.direct.scaledTo30));
    expect(result.e2Reading.value).toBeGreaterThan(result.r30 - 1e-9);
    expect(result.e2Reading.value).toBeCloseTo(result.direct.scaledTo30);
  });

  it("puts the check exactly at the tolerance inside it", () => {
    const { nodes, rows } = goldenSmall();
    const tree = buildTree(nodes);
    const base = computeR30(tree, rows);
    const wide = computeR30(tree, rows, { toleranceCalls: base.check.difference });
    expect(wide.check.within).toBe(true);
  });

  it("reports X7N beside it: generative calls over the library's chunks, times 30", () => {
    const { nodes, rows } = goldenSmall();
    const result = computeR30(buildTree(nodes), rows);
    expect(result.x7n.chunks).toBe(subject.chunks);
    expect(result.x7n.generative.calls).toBe(rows.length);
    expect(result.x7n.generative.perChapter).toBeCloseTo((rows.length / subject.chunks) * 30);
  });

  it("refuses an export without Transinformacao, with it in parts, or of another chunk count", () => {
    const { nodes, rows } = goldenSmall();
    const without = nodes.map((node) =>
      node.key === subject.transinformacao.key ? { ...node, key: null } : node
    );
    expect(() => computeR30(buildTree(without), rows)).toThrow(/direct check cannot run/);
    const other = nodes.map((node) =>
      node.key === subject.transinformacao.key ? { ...node, chunks: 31 } : node
    );
    // 31 chunks also breaks the registered chunk total, which is refused first.
    expect(() => computeR30(buildTree(other), rows)).toThrow(R30InputError);
    expect(() => computeR30(buildTree(other), rows, { skipShapeCheck: true })).toThrow(
      /one document of 32/
    );
  });

  it("is a named refusal when an export is not golden-small", () => {
    const { rows } = goldenSmall();
    expect(() => computeR30(buildTree(small), rows)).toThrow(/registered subject/);
  });
});

describe("L1 alone and the summary independence check", () => {
  const arm = (summaryCalls: number, otherCalls: number) => {
    const fixture = goldenSmallNodes();
    return computeR30(
      buildTree(fixture.nodes),
      goldenSmallCalls(fixture, { graph: () => otherCalls, summaryCalls })
    );
  };

  it("takes A2's calls outside the summary operations plus B1's summary calls", () => {
    // A2: 6 graph rows per chapter and 4 summary rows. B1: 2 graph rows and 1 summary row.
    const a2 = arm(4, 6);
    const b1 = arm(1, 2);
    const l1 = computeL1Alone(a2, b1);
    // Per source: 6 (A2 outside summaries) + 1 (B1's summaries) = 7 whatever the chunks: a = 7, b = 0.
    expect(l1.r30).toBeCloseTo(7);
    expect(l1.label).toBe("computed (L1 alone)");
    expect(l1.perSource.every((item) => Math.abs(item.calls - 7) < 1e-9)).toBe(true);
  });

  it("reads L1 alone through the registered Transinformacao check: the larger of the fit and the direct count (review M2)", () => {
    const fixture = goldenSmallNodes();
    const rows = goldenSmallCalls(fixture, { graph: () => 6, summaryCalls: 4 });
    // Transinformacao alone costs 8 extra calls outside the summaries in A2.
    for (let i = 0; i < 8; i += 1)
      rows.push(row("graph_source_chunks", [subject.transinformacao.key]));
    const a2 = computeR30(buildTree(fixture.nodes), rows);
    const b1 = arm(1, 2);
    const l1 = computeL1Alone(a2, b1);
    expect(l1.check.toleranceCalls).toBe(2);
    expect(l1.check.within).toBe(false);
    expect(l1.check.difference).toBeGreaterThan(2);
    // The same row, scaled: A2's calls outside the summaries on Transinformacao (6 + 8) plus B1's one summary call.
    expect(l1.direct).toMatchObject({ key: subject.transinformacao.key, calls: 15 });
    expect(l1.direct.scaledTo30).toBeCloseTo((15 * 30) / 32);
    expect(l1.e2Reading.basis).toBe("larger-of-fit-and-direct");
    expect(l1.e2Reading.value).toBeCloseTo(Math.max(l1.r30, l1.direct.scaledTo30));
    expect(l1.e2Reading.value).toBeGreaterThan(l1.r30);
  });

  it("reads the fit when the check holds, and refuses arms whose direct-check source differs", () => {
    const l1 = computeL1Alone(arm(4, 6), arm(1, 2));
    expect(l1.check.within).toBe(true);
    expect(l1.e2Reading).toEqual({ value: l1.r30, basis: "fit" });
    const other = arm(1, 2);
    expect(() =>
      computeL1Alone(arm(4, 6), { ...other, direct: { ...other.direct, path: "elsewhere" } })
    ).toThrow(/same direct-check source/);
  });

  it("refuses arms that do not list the same sources", () => {
    const a2 = arm(4, 6);
    const b1 = arm(1, 2);
    const cut = { ...b1, perSource: b1.perSource.slice(1) };
    expect(() => computeL1Alone(a2, cut)).toThrow(/same sources/);
  });

  it("checks that B1's summary calls do not depend on the window against another windowed arm", () => {
    const b1 = arm(1, 2);
    expect(checkSummaryIndependence(b1, null)).toMatchObject({ checked: false, independent: null });
    expect(checkSummaryIndependence(b1, { label: "L2a", result: arm(1, 3) })).toMatchObject({
      checked: true,
      independent: true,
      against: "L2a"
    });
    const dependent = checkSummaryIndependence(b1, { label: "L2a", result: arm(2, 3) });
    expect(dependent.independent).toBe(false);
    expect(dependent.differences.length).toBe(goldenSmallNodes().chapters.length);
  });

  it("averages the readings of a pair of arms", () => {
    expect(meanR30([arm(1, 2), arm(1, 4)])).toBeGreaterThan(0);
    expect(() => meanR30([])).toThrow(/no arm/);
  });
});
