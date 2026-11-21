/**
 * Synthetic golden-small for the A/B tools' tests: invented titles and counts only, no text of any profile. It has the
 * registered subject's shape (10 roots, 30 chapters, 197 chunks, Transinformacao the single 32-chunk document), so the
 * registered-shape check passes on it.
 */
import { subject } from "../bench/ingestion-ab-registration.ts";
import type { CallRow, SourceNode } from "./r30.ts";

let sequence = 0;

/** A call row with an invented id; the task type follows the operation the way the pipeline records it. */
export function callRow(
  operation: string | null,
  sources: string[],
  extra: Partial<CallRow> = {}
): CallRow {
  sequence += 1;
  const summarization = operation !== null && /^(summary|hierarchy_summary)/u.test(operation);
  return {
    id: `row-${sequence}`,
    operation,
    taskType: summarization ? "summarization" : "knowledge-graph-generation",
    sources,
    ...extra
  };
}

/** Chunks of the 29 chapters that are not Transinformacao: they sum to 165, so the library holds 197. */
const chapterChunks = [
  2, 3, 4, 5, 6, 7, 8, 9, 10, 2, 3, 4, 5, 6, 7, 8, 9, 10, 2, 3, 4, 5, 6, 7, 8, 9, 3, 4, 5
];
chapterChunks[chapterChunks.length - 1]! +=
  165 - chapterChunks.reduce((sum, value) => sum + value, 0);

export interface GoldenSmallFixture {
  nodes: SourceNode[];
  /** The ids of every chapter (a leaf of the tree), Transinformacao included. */
  chapters: string[];
}

export function goldenSmallNodes(): GoldenSmallFixture {
  const nodes: SourceNode[] = [
    {
      id: "transinformacao",
      parentId: null,
      path: subject.transinformacao.key,
      title: "Transinformacao",
      key: subject.transinformacao.key,
      chunks: subject.transinformacao.chunks,
      chunkChars: Array.from({ length: subject.transinformacao.chunks }, () => 2_000)
    }
  ];
  let at = 0;
  for (let rootIndex = 0; rootIndex < 9; rootIndex += 1) {
    const id = `root-${rootIndex}`;
    nodes.push({ id, parentId: null, path: id, title: id, key: id, chunks: 0 });
    const count = rootIndex < 7 ? 3 : 4;
    for (let child = 0; child < count; child += 1) {
      const chunks = chapterChunks[at]!;
      nodes.push({
        id: `${id}-c${child}`,
        parentId: id,
        path: `${id}/c${child}`,
        title: `c${child}`,
        chunks,
        chunkChars: Array.from({ length: chunks }, () => 2_000)
      });
      at += 1;
    }
  }
  return {
    nodes,
    chapters: nodes
      .filter((node) => node.parentId !== null || node.key === subject.transinformacao.key)
      .map((node) => node.id)
  };
}

/**
 * Calls of a synthetic arm: for each chapter `graph(chunks)` graph rows and `summaryCalls` summary rows (so with the
 * defaults a = 2 and b = 1 and R30 = 32), plus whatever rows the caller adds.
 */
export function goldenSmallCalls(
  fixture: GoldenSmallFixture,
  shape: { graph?: (chunks: number) => number; summaryCalls?: number } = {}
): CallRow[] {
  const rows: CallRow[] = [];
  const byId = new Map(fixture.nodes.map((node) => [node.id, node] as const));
  for (const id of fixture.chapters) {
    const chunks = byId.get(id)!.chunks;
    const graph = shape.graph ? shape.graph(chunks) : chunks;
    for (let i = 0; i < graph; i += 1) rows.push(callRow("graph_source_chunks", [id]));
    for (let i = 0; i < (shape.summaryCalls ?? 2); i += 1) rows.push(callRow("summary", [id]));
  }
  return rows;
}
