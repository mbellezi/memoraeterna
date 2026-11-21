import type {
  ObjectNeighborhood,
  ObjectNeighborhoodEdge,
  ObjectNeighborhoodNode,
  ObjectNeighborhoodPlace
} from "@app/domain";

import { nameId, topicIdOfPath } from "./id-fixtures";

/**
 * `toObjectNeighborhood`: the harness's dial fixtures (`scripts/screens/fixtures/neighbours.ts`:
 * `neighbours-5|11|24|40`, `panel-8|20`) as the `objects.neighborhood` answer a screen's fake
 * `window.app` returns, so one library draws everywhere (design record: the Memória e
 * aprendizagem set) and a contract change breaks a test (`scripts/screens/fixtures/contract.test.ts`)
 * instead of a capture. The renderer does not import from `scripts/`, so the input types below are
 * structural copies of the harness's `NeighboursFixture`; the test passes the harness's own values.
 */
export type NeighbourFixtureKind =
  "supports" | "extends" | "exampleOf" | "dependsOn" | "related" | "contradicts";

export interface NeighbourFixtureInput {
  id: string;
  kind: NeighbourFixtureKind;
  title: string;
  band: "high" | "medium" | "low" | "unknown";
  /** Area, topic, subtopic. */
  path: readonly string[];
  suggested: boolean;
  /** A suggestion whose direction the decider gave; absent: none given yet. */
  directed?: true;
  confidencePercent: number | null;
  keptOn: string | null;
  quote: string | null;
}

export interface NeighboursFixtureInput {
  variant: string;
  center: { id: string; title: string; path: readonly string[] };
  neighbours: readonly NeighbourFixtureInput[];
  /** What the note has in all. */
  total: number;
}

/** The stored relation type of each kind the dial draws, and who the sentence is about. */
const relationOf: Record<
  NeighbourFixtureKind,
  { type: string; subject: "neighbour" | "focus" | "none" }
> = {
  supports: { type: "supports", subject: "neighbour" },
  extends: { type: "extends", subject: "neighbour" },
  exampleOf: { type: "example_of", subject: "neighbour" },
  dependsOn: { type: "depends_on", subject: "focus" },
  related: { type: "related", subject: "none" },
  contradicts: { type: "contradicts", subject: "none" }
};

/** The primary place of a note whose path (area, topic, subtopic) the harness names; null for no path. */
export function placeOfPath(
  path: readonly string[],
  unnamedAt: readonly number[] = []
): ObjectNeighborhoodPlace | null {
  if (path.length === 0) return null;
  const ids = path.map((_, index) => topicIdOfPath(path.slice(0, index + 1)));
  const title = (index: number) => (unnamedAt.includes(index) ? null : path[index]!);
  const last = path.length - 1;
  return {
    topicId: ids[last]!,
    topicTitle: title(last),
    areaId: ids[0]!,
    areaTitle: title(0),
    pathIds: ids
  };
}

/** The edge between the focus and one neighbour, as the stored relation reads. */
export function neighbourEdge(
  focusId: string,
  neighbour: NeighbourFixtureInput
): ObjectNeighborhoodEdge {
  const [lo, hi] = focusId < neighbour.id ? [focusId, neighbour.id] : [neighbour.id, focusId];
  const { type, subject } = relationOf[neighbour.kind];
  // A direction is shown only when the owner or the decider gave it: a suggestion has none
  // unless the decider gave one (`directed`; production keeps it, note-relation-sql.ts).
  const direction: ObjectNeighborhoodEdge["direction"] =
    subject === "none"
      ? "symmetric"
      : neighbour.suggested && !neighbour.directed
        ? "unknown"
        : (subject === "neighbour") === (neighbour.id === lo)
          ? "lo_to_hi"
          : "hi_to_lo";
  return {
    id: nameId(`edge:${focusId}:${neighbour.id}`),
    lo,
    hi,
    direction,
    type,
    state: neighbour.suggested ? "suggested" : neighbour.keptOn ? "kept" : "applied",
    band: neighbour.suggested ? "suggest" : "apply",
    confidence: neighbour.band
  };
}

export function toObjectNeighborhood(input: NeighboursFixtureInput): ObjectNeighborhood {
  const focus: ObjectNeighborhoodNode = {
    id: input.center.id,
    kind: "note",
    title: input.center.title,
    ideaStatement: `${input.center.title}.`,
    language: "pt-BR",
    depth: 0,
    place: placeOfPath(input.center.path)
  };
  const nodes: ObjectNeighborhoodNode[] = [
    focus,
    ...input.neighbours.map((neighbour): ObjectNeighborhoodNode => ({
      id: neighbour.id,
      kind: "note",
      title: neighbour.title,
      ideaStatement: neighbour.quote ?? `${neighbour.title}.`,
      language: "pt-BR",
      depth: 1,
      place: placeOfPath(neighbour.path)
    }))
  ];
  return {
    focus: focus.id,
    depth: 1,
    nodes,
    edges: input.neighbours
      .map((neighbour) => neighbourEdge(focus.id, neighbour))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    neighbourTotal: input.total,
    truncated: input.total > input.neighbours.length
  };
}
