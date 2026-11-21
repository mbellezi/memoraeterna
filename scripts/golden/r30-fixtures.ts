/**
 * Synthetic golden-small for the A/B tools' tests: invented counts only, no text of any profile, on the registered
 * subject's shape as F4's recorded run has it: 10 roots and 30 source items; eight roots are one document each, one
 * (`plos-one-murre-dros-2015`) holds 17 divisions and one (`machado-o-alienista`) 3 chapters, so 28 items hold chunks
 * (197 in all, Transinformacao one document of 32). The registered-shape check passes on it.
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

/** The eight single-document roots (manifest keys) and their chunks; Transinformacao is the 32-chunk one. */
const documents: Array<[string, number]> = [
  ["wikipedia-en-forgetting-curve", 11],
  ["wikipedia-pt-curva-do-esquecimento", 11],
  [subject.transinformacao.key, subject.transinformacao.chunks],
  ["wikibooks-en-memory-and-language", 17],
  ["machado-a-cartomante", 14],
  ["poe-the-tell-tale-heart", 10],
  ["o-henry-the-gift-of-the-magi", 8],
  ["turing-way-fair-principles", 6]
];
/** The paper's 17 divisions (71 chunks) and the book's 3 chapters (17). */
const divisions = [10, 3, 3, 4, 4, 4, 5, 5, 5, 5, 4, 4, 4, 4, 3, 3, 1];
const chapters = [5, 7, 5];

export interface GoldenSmallFixture {
  nodes: SourceNode[];
  /** The ids of every item that holds chunks (a leaf of the tree), Transinformacao included: 28. */
  chapters: string[];
}

const withChars = (chunks: number): number[] => Array.from({ length: chunks }, () => 2_000);

export function goldenSmallNodes(): GoldenSmallFixture {
  const nodes: SourceNode[] = [];
  for (const [key, chunks] of documents)
    nodes.push({
      id: key,
      parentId: null,
      path: key,
      title: key,
      key,
      chunks,
      chunkChars: withChars(chunks)
    });
  for (const [key, parts] of [
    ["plos-one-murre-dros-2015", divisions],
    ["machado-o-alienista", chapters]
  ] as const) {
    nodes.push({ id: key, parentId: null, path: key, title: key, key, chunks: 0 });
    parts.forEach((chunks, index) =>
      nodes.push({
        id: `${key}-p${index}`,
        parentId: key,
        path: `${key}/p${index}`,
        title: `p${index}`,
        chunks,
        chunkChars: withChars(chunks)
      })
    );
  }
  const parents = new Set(nodes.map((node) => node.parentId).filter((id) => id !== null));
  return {
    nodes,
    chapters: nodes.filter((node) => !parents.has(node.id)).map((node) => node.id)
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
