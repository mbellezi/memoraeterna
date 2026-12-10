import { stances, type Stance } from "../../../lib/relation-stance";
import type { LivingData } from "./types";

/**
 * The host's data as flat typed arrays, built once per library: the scene, the layout and the
 * placement of names read these, never the objects, so a frame walks numbers only.
 */
export interface LivingModel {
  nodes: number;
  edges: number;
  /** Each note's area (an index into `data.areas`) or -1. */
  nodeArea: Int32Array;
  /** Each note's colour: its area's hue (0-5), or -1 for the neutral dot. */
  nodeHue: Int32Array;
  nodeCluster: Int32Array;
  /** The degree the host gave (the whole library's): the dot's size and the name's rank. */
  degree: Float32Array;
  /** The relations drawn here, per note: 0 is a note without connections (the orphan filter). */
  drawnDegree: Uint32Array;
  edgeA: Uint32Array;
  edgeB: Uint32Array;
  /** Index into `stances`. */
  edgeKind: Uint8Array;
  edgeSuggested: Uint8Array;
  edgeArrow: Int8Array;
  /** Compressed adjacency: the neighbours of `i` are `neighbour[start[i] .. start[i + 1]]`. */
  start: Uint32Array;
  neighbour: Uint32Array;
  /** The relation of each adjacency entry. */
  via: Uint32Array;
  clusterArea: Int32Array;
  /** Notes per area and per cluster (drawn here). */
  areaSize: Uint32Array;
  clusterSize: Uint32Array;
  /** The note with the most connections (ties: the first). */
  hub: number;
}

export const stanceIndex: Readonly<Record<Stance, number>> = Object.fromEntries(
  stances.map((stance, index) => [stance, index])
) as Record<Stance, number>;

export function buildModel(data: LivingData): LivingModel {
  const n = data.nodes.length;
  const m = data.edges.length;
  const clusterArea = new Int32Array(data.clusters.length);
  data.clusters.forEach((cluster, index) => {
    clusterArea[index] = cluster.area >= 0 && cluster.area < data.areas.length ? cluster.area : -1;
  });
  const nodeCluster = new Int32Array(n);
  const nodeArea = new Int32Array(n);
  const nodeHue = new Int32Array(n);
  const degree = new Float32Array(n);
  const areaSize = new Uint32Array(data.areas.length);
  const clusterSize = new Uint32Array(data.clusters.length);
  let hub = 0;
  data.nodes.forEach((node, index) => {
    const cluster = node.cluster >= 0 && node.cluster < data.clusters.length ? node.cluster : -1;
    nodeCluster[index] = cluster;
    const area = cluster >= 0 ? clusterArea[cluster]! : -1;
    nodeArea[index] = area;
    nodeHue[index] = area >= 0 ? data.areas[area]!.hue : -1;
    degree[index] = Math.max(0, node.degree);
    if (area >= 0) areaSize[area]! += 1;
    if (cluster >= 0) clusterSize[cluster]! += 1;
    if (degree[index]! > degree[hub]!) hub = index;
  });
  const edgeA = new Uint32Array(m);
  const edgeB = new Uint32Array(m);
  const edgeKind = new Uint8Array(m);
  const edgeSuggested = new Uint8Array(m);
  const edgeArrow = new Int8Array(m);
  const drawnDegree = new Uint32Array(n);
  data.edges.forEach((edge, index) => {
    edgeA[index] = edge.a;
    edgeB[index] = edge.b;
    edgeKind[index] = stanceIndex[edge.kind] ?? stanceIndex.related;
    edgeSuggested[index] = edge.suggested ? 1 : 0;
    edgeArrow[index] = edge.arrow;
    drawnDegree[edge.a]! += 1;
    drawnDegree[edge.b]! += 1;
  });
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i += 1) start[i + 1] = start[i]! + drawnDegree[i]!;
  const cursor = start.slice(0, n);
  const neighbour = new Uint32Array(2 * m);
  const via = new Uint32Array(2 * m);
  for (let e = 0; e < m; e += 1) {
    const a = edgeA[e]!;
    const b = edgeB[e]!;
    neighbour[cursor[a]!] = b;
    via[cursor[a]!] = e;
    cursor[a]! += 1;
    neighbour[cursor[b]!] = a;
    via[cursor[b]!] = e;
    cursor[b]! += 1;
  }
  return {
    nodes: n,
    edges: m,
    nodeArea,
    nodeHue,
    nodeCluster,
    degree,
    drawnDegree,
    edgeA,
    edgeB,
    edgeKind,
    edgeSuggested,
    edgeArrow,
    start,
    neighbour,
    via,
    clusterArea,
    areaSize,
    clusterSize,
    hub
  };
}
