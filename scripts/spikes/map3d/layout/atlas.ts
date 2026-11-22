// The layout `map3d-atlas/v1` (§2.2): its state (the stored layout) and the full layout. The update
// path U lives in update.ts and uses the helpers exported here (the polygon map, a diagram's refresh).
//
// State. Every topic owns a partition of its territory: a diagram whose cells are its child topics
// ("t:<id>"), its "notas diretas" pseudo-child ("n:<id>") and, after a leaf split partitioned the old
// "notas diretas" cell in place, a group ("g:<id>:<k>") holding its own sub-diagram inside that cell. A
// topic's territory is its cell in its parent's partition; a note lies in its topic's "n:" cell.
import { atlasLayoutConfig } from "./config.js";
import { subtreeCounts, topicCentroids, topicWeight } from "./centroids.js";
import type { TreeView, VectorSource } from "./centroids.js";
import {
  applyMap,
  poleOfInaccessibility,
  polygonArea,
  polygonCentroid,
  polygonMap,
  polygonsEqual,
  regularPolygon
} from "./geometry.js";
import type { Polygon, PolygonMap } from "./geometry.js";
import { placeNotesFresh, spacingInset, clampInside } from "./place-notes.js";
import {
  adaptPowerDiagram,
  clampSitesInside,
  goldenSpiralSites,
  powerCells,
  reviveEmptyCells
} from "./power-diagram.js";
import { seriate } from "./seriation.js";
import { compareIds } from "./prng.js";

export interface Cell {
  key: string;
  x: number;
  y: number;
  w: number;
  polygon: Polygon;
  sub: Diagram | null;
}

export interface Diagram {
  region: Polygon;
  cells: Cell[];
}

export interface TopicState {
  id: string;
  parentId: string | null;
  title: string;
  polygon: Polygon;
  partition: Diagram;
  /** The topic's "notas diretas" cell, or null when it has none. */
  notesPolygon: Polygon | null;
  /** Notes the "notas diretas" cell held at its last placement (the 1.5 × rule). */
  notesAtPlacement: number;
  /** Direct notes, ids sorted. */
  directNotes: string[];
}

export interface NoteState {
  id: string;
  topicId: string;
  x: number;
  y: number;
}

export interface AtlasLayout {
  version: string;
  rootId: string;
  topics: Map<string, TopicState>;
  notes: Map<string, NoteState>;
}

export interface AtlasTopicInput {
  id: string;
  parentId: string | null;
  title: string;
}

export interface AtlasNoteInput {
  id: string;
  topicId: string;
}

export const topicKey = (id: string) => `t:${id}`;
export const notesKey = (id: string) => `n:${id}`;
export const isTopicKey = (key: string) => key.startsWith("t:");
export const isNotesKey = (key: string) => key.startsWith("n:");
export const keyId = (key: string) => key.slice(2);

/** What an operation touched (the instruments' "touched topics" and their kinds). */
export interface TouchLog {
  /** Topics that received a note, had notes re-placed, or whose polygon changed. */
  touched: Set<string>;
  /** Topics whose notes were re-placed by relaxation (the 1.5 × rule or a membership change). */
  replaced: Set<string>;
  /** Topics whose polygon changed in the rebalance. */
  rebalanced: Set<string>;
  /** Topics created by the delta. */
  created: Set<string>;
  /** Topics moved by a re-parent (with their subtree). */
  reparented: Set<string>;
  /** Topics that received a new note. */
  received: Set<string>;
  /** Topics whose polygon changed (events or rebalance): the reported closure through polygon changes. */
  polygonChanged: Set<string>;
  /** Topics touched by the tree operations of the delta (split, merge, re-parent, dissolve, …). */
  operationTouched: Set<string>;
  /** Whether polygon changes now belong to the rebalance. */
  phase: "events" | "rebalance";
}

export function newTouchLog(): TouchLog {
  return {
    touched: new Set(),
    replaced: new Set(),
    rebalanced: new Set(),
    created: new Set(),
    reparented: new Set(),
    received: new Set(),
    polygonChanged: new Set(),
    operationTouched: new Set(),
    phase: "events"
  };
}

function markPolygonChange(log: TouchLog | null, id: string): void {
  if (!log) return;
  log.touched.add(id);
  log.polygonChanged.add(id);
  if (log.phase === "rebalance") log.rebalanced.add(id);
}

// ---------------------------------------------------------------------------------------------------
// Tree views of a layout.

/** Children of every topic (ids sorted) and direct notes, from the layout's topics. */
export function treeOf(layout: AtlasLayout): TreeView {
  const children = new Map<string, string[]>();
  const directNotes = new Map<string, readonly string[]>();
  for (const topic of layout.topics.values()) {
    directNotes.set(topic.id, topic.directNotes);
    if (!children.has(topic.id)) children.set(topic.id, []);
    if (topic.parentId !== null) {
      const list = children.get(topic.parentId) ?? [];
      list.push(topic.id);
      children.set(topic.parentId, list);
    }
  }
  for (const list of children.values()) list.sort(compareIds);
  return { rootId: layout.rootId, children, directNotes };
}

export function depthOf(layout: AtlasLayout, id: string): number {
  let depth = 0;
  let current = layout.topics.get(id);
  while (current && current.parentId !== null) {
    depth += 1;
    current = layout.topics.get(current.parentId);
  }
  return depth;
}

/** Every cell of a diagram, groups' cells included, depth first. */
export function allCells(diagram: Diagram): Cell[] {
  const out: Cell[] = [];
  const visit = (d: Diagram) => {
    for (const cell of d.cells) {
      out.push(cell);
      if (cell.sub) visit(cell.sub);
    }
  };
  visit(diagram);
  return out;
}

/** The target weight of a cell: a topic's subtree count (at least 1), the direct notes, or a group's sum. */
export function cellWeight(
  cell: Cell,
  counts: ReadonlyMap<string, number>,
  layout: AtlasLayout
): number {
  if (isTopicKey(cell.key)) return topicWeight(counts, keyId(cell.key));
  if (isNotesKey(cell.key)) return layout.topics.get(keyId(cell.key))?.directNotes.length ?? 0;
  return (cell.sub?.cells ?? []).reduce((sum, inner) => sum + cellWeight(inner, counts, layout), 0);
}

export function targetsOf(
  cells: readonly Cell[],
  region: Polygon,
  counts: ReadonlyMap<string, number>,
  layout: AtlasLayout
): Float64Array {
  const weights = cells.map((cell) => Math.max(cellWeight(cell, counts, layout), 1e-9));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const area = polygonArea(region);
  return Float64Array.from(weights, (w) => (area * w) / total);
}

// ---------------------------------------------------------------------------------------------------
// The polygon map (§2.2): a translation of the centroid and a scale of √(new area / old area), applied
// to a topic's notes and descendants; a point that falls outside its new polygon is clamped inside it
// at the minimum spacing. A descendant diagram follows by mapping its sites (weights scale by s², which
// maps a power diagram exactly) and recomputing its cells inside the new region; each of its cells then
// follows its own old-to-new map.

export function followCell(
  layout: AtlasLayout,
  cell: Cell,
  oldPolygon: Polygon,
  newPolygon: Polygon,
  log: TouchLog | null
): void {
  if (polygonsEqual(oldPolygon, newPolygon)) return;
  if (newPolygon.length === 0 || oldPolygon.length === 0)
    throw new Error(
      `The layout left cell ${cell.key} without a polygon (a defect of the adaptation).`
    );
  if (isTopicKey(cell.key)) {
    const topic = layout.topics.get(keyId(cell.key));
    if (topic) mapTopic(layout, topic, polygonMap(oldPolygon, newPolygon), newPolygon, log);
  } else if (isNotesKey(cell.key)) {
    const topic = layout.topics.get(keyId(cell.key));
    if (topic) mapNotes(layout, topic, polygonMap(oldPolygon, newPolygon), newPolygon, log);
  } else if (cell.sub) {
    mapDiagram(layout, cell.sub, polygonMap(oldPolygon, newPolygon), newPolygon, log);
  }
}

export function mapTopic(
  layout: AtlasLayout,
  topic: TopicState,
  map: PolygonMap,
  newPolygon: Polygon,
  log: TouchLog | null
): void {
  topic.polygon = newPolygon;
  markPolygonChange(log, topic.id);
  mapDiagram(layout, topic.partition, map, newPolygon, log);
}

export function mapNotes(
  layout: AtlasLayout,
  topic: TopicState,
  map: PolygonMap,
  newPolygon: Polygon,
  log: TouchLog | null
): void {
  topic.notesPolygon = newPolygon;
  markPolygonChange(log, topic.id);
  if (topic.directNotes.length === 0) return;
  const inset = spacingInset(newPolygon, topic.directNotes.length);
  for (const id of topic.directNotes) {
    const note = layout.notes.get(id);
    if (!note) continue;
    const [mx, my] = applyMap(map, note.x, note.y);
    const [x, y] = clampInside(inset, mx, my);
    note.x = x;
    note.y = y;
  }
}

export function mapDiagram(
  layout: AtlasLayout,
  diagram: Diagram,
  map: PolygonMap,
  newRegion: Polygon,
  log: TouchLog | null
): void {
  const old = diagram.cells.map((cell) => cell.polygon);
  diagram.region = newRegion;
  if (diagram.cells.length === 0) return;
  const sites = new Float64Array(2 * diagram.cells.length);
  diagram.cells.forEach((cell, i) => {
    const [x, y] = applyMap(map, cell.x, cell.y);
    sites[2 * i] = x;
    sites[2 * i + 1] = y;
  });
  clampSitesInside(newRegion, sites, Math.sqrt(polygonArea(newRegion)) * 1e-9);
  const scale2 = map.scale * map.scale;
  diagram.cells.forEach((cell, i) => {
    cell.x = sites[2 * i] as number;
    cell.y = sites[2 * i + 1] as number;
    cell.w *= scale2;
  });
  recomputeCells(diagram);
  diagram.cells.forEach((cell, i) =>
    followCell(layout, cell, old[i] as Polygon, cell.polygon, log)
  );
}

/** The diagram's cell polygons from its sites and weights (a single cell is the whole region). */
export function recomputeCells(diagram: Diagram): void {
  if (diagram.cells.length === 1) {
    (diagram.cells[0] as Cell).polygon = diagram.region;
    return;
  }
  const sites = new Float64Array(2 * diagram.cells.length);
  const weights = new Float64Array(diagram.cells.length);
  diagram.cells.forEach((cell, i) => {
    sites[2 * i] = cell.x;
    sites[2 * i + 1] = cell.y;
    weights[i] = cell.w;
  });
  // A mapped diagram whose new region has another shape can lose a cell: its site gets its own cell back.
  const polygons = reviveEmptyCells(
    diagram.region,
    sites,
    weights,
    powerCells(diagram.region, sites, weights)
  );
  diagram.cells.forEach((cell, i) => {
    // The sites change only on the local revive's path (B1), where the old loop left a cell empty.
    cell.x = sites[2 * i] as number;
    cell.y = sites[2 * i + 1] as number;
    cell.w = weights[i] as number;
    cell.polygon = polygons[i] as Polygon;
  });
}

/**
 * Adapts a diagram toward its targets and lets every cell follow its polygon change. `movePositions`
 * is the full Nocaj-Brandes step (sites to centroids); without it the sites stay fixed.
 */
export function adaptAndFollow(
  layout: AtlasLayout,
  diagram: Diagram,
  targets: Float64Array,
  iterations: number,
  movePositions: boolean,
  log: TouchLog | null,
  previous: ReadonlyMap<string, Polygon> = new Map()
): { iterations: number; maxError: number } {
  const old = diagram.cells.map((cell) => previous.get(cell.key) ?? cell.polygon);
  if (diagram.cells.length === 0) return { iterations: 0, maxError: 0 };
  if (diagram.cells.length === 1) {
    const only = diagram.cells[0] as Cell;
    const pole = poleOfInaccessibility(diagram.region, atlasLayoutConfig.polePrecision);
    only.x = pole.x;
    only.y = pole.y;
    only.w = 0;
    only.polygon = diagram.region;
    if ((old[0] as Polygon).length > 0)
      followCell(layout, only, old[0] as Polygon, only.polygon, log);
    return { iterations: 0, maxError: 0 };
  }
  const sites = new Float64Array(2 * diagram.cells.length);
  const weights = new Float64Array(diagram.cells.length);
  diagram.cells.forEach((cell, i) => {
    sites[2 * i] = cell.x;
    sites[2 * i + 1] = cell.y;
    weights[i] = cell.w;
  });
  const result = adaptPowerDiagram(diagram.region, sites, weights, {
    targets,
    iterations,
    movePositions
  });
  diagram.cells.forEach((cell, i) => {
    cell.x = result.sites[2 * i] as number;
    cell.y = result.sites[2 * i + 1] as number;
    cell.w = result.weights[i] as number;
    cell.polygon = result.cells[i] as Polygon;
  });
  diagram.cells.forEach((cell, i) => {
    const before = old[i] as Polygon;
    if (before.length === 0) return;
    followCell(layout, cell, before, cell.polygon, log);
  });
  return { iterations: result.iterations, maxError: result.maxError };
}

/** The weight a new site starts with: its nearest existing site's (so its own cell is not empty). */
export function nearestSiteWeight(cells: readonly Cell[], x: number, y: number): number {
  let best = Infinity;
  let weight = 0;
  for (const cell of cells) {
    const d = (cell.x - x) ** 2 + (cell.y - y) ** 2;
    if (d < best) {
      best = d;
      weight = cell.w;
    }
  }
  return weight;
}

/** The initial weight of a cold-started site. */
export function coldWeight(target: number): number {
  return atlasLayoutConfig.weightRule === "nocaj-brandes-ratio"
    ? atlasLayoutConfig.initialWeightFactor * target
    : 0;
}

// ---------------------------------------------------------------------------------------------------
// The full layout.

export interface FullLayoutStats {
  diagrams: number;
  /** Diagrams whose adaptation ended outside the area tolerance. */
  unconverged: number;
  worstAreaError: number;
}

export interface FullLayoutResult {
  layout: AtlasLayout;
  stats: FullLayoutStats;
}

/** Builds the layout state's topics and notes from input rows (sorted by id first, §2.2). */
export function emptyLayout(
  topicsIn: readonly AtlasTopicInput[],
  notesIn: readonly AtlasNoteInput[]
): AtlasLayout {
  const topicRows = [...topicsIn].sort((a, b) => compareIds(a.id, b.id));
  const noteRows = [...notesIn].sort((a, b) => compareIds(a.id, b.id));
  const roots = topicRows.filter((topic) => topic.parentId === null);
  if (roots.length !== 1) throw new Error(`The tree must have one root, not ${roots.length}.`);
  const topics = new Map<string, TopicState>();
  for (const row of topicRows) {
    topics.set(row.id, {
      id: row.id,
      parentId: row.parentId,
      title: row.title,
      polygon: new Float64Array(0),
      partition: { region: new Float64Array(0), cells: [] },
      notesPolygon: null,
      notesAtPlacement: 0,
      directNotes: []
    });
  }
  for (const row of topicRows) {
    if (row.parentId !== null && !topics.has(row.parentId))
      throw new Error(`Topic ${row.id} names a parent that is not in the input.`);
  }
  const notes = new Map<string, NoteState>();
  for (const row of noteRows) {
    const topic = topics.get(row.topicId);
    if (!topic) throw new Error(`Note ${row.id} is placed in a topic that is not in the input.`);
    topic.directNotes.push(row.id);
    notes.set(row.id, { id: row.id, topicId: row.topicId, x: Number.NaN, y: Number.NaN });
  }
  return {
    version: atlasLayoutConfig.version,
    rootId: (roots[0] as AtlasTopicInput).id,
    topics,
    notes
  };
}

export function fullLayout(
  topicsIn: readonly AtlasTopicInput[],
  notesIn: readonly AtlasNoteInput[],
  vectors: VectorSource
): FullLayoutResult {
  const layout = emptyLayout(topicsIn, notesIn);
  const tree = treeOf(layout);
  const counts = subtreeCounts(tree);
  const centroids = topicCentroids(tree, vectors);
  const stats: FullLayoutStats = { diagrams: 0, unconverged: 0, worstAreaError: 0 };
  const root = layout.topics.get(layout.rootId) as TopicState;
  layoutTopicFresh(
    layout,
    root,
    regularPolygon(atlasLayoutConfig.rootPolygonSides, atlasLayoutConfig.rootArea),
    {
      tree,
      counts,
      centroids,
      vectors,
      stats
    }
  );
  return { layout, stats };
}

export interface FreshContext {
  tree: TreeView;
  counts: ReadonlyMap<string, number>;
  centroids: ReadonlyMap<string, Float64Array>;
  vectors: VectorSource;
  stats: FullLayoutStats;
}

/** Lays out a topic and its whole subtree inside `polygon` from scratch (steps 2-4). */
export function layoutTopicFresh(
  layout: AtlasLayout,
  topic: TopicState,
  polygon: Polygon,
  context: FreshContext
): void {
  topic.polygon = polygon;
  const children = context.tree.children.get(topic.id) ?? [];
  const order = seriate(
    children,
    (id) => topicWeight(context.counts, id),
    (id) => context.centroids.get(id)
  );
  const keys = order.map(topicKey);
  if (topic.directNotes.length > 0) keys.push(notesKey(topic.id));
  const cells: Cell[] = keys.map((key) => ({
    key,
    x: 0,
    y: 0,
    w: 0,
    polygon: new Float64Array(0),
    sub: null
  }));
  const diagram: Diagram = { region: polygon, cells };
  topic.partition = diagram;
  if (cells.length === 1) {
    const only = cells[0] as Cell;
    const pole = poleOfInaccessibility(polygon, atlasLayoutConfig.polePrecision);
    only.x = pole.x;
    only.y = pole.y;
    only.polygon = polygon;
  } else if (cells.length > 1) {
    const targets = targetsOf(cells, polygon, context.counts, layout);
    const sites = goldenSpiralSites(polygon, cells.length);
    const weights = Float64Array.from(targets, (t) => coldWeight(t));
    const result = adaptPowerDiagram(polygon, sites, weights, {
      targets,
      iterations: atlasLayoutConfig.fullIterations,
      movePositions: true
    });
    context.stats.diagrams += 1;
    if (!result.converged) context.stats.unconverged += 1;
    context.stats.worstAreaError = Math.max(context.stats.worstAreaError, result.maxError);
    cells.forEach((cell, i) => {
      cell.x = result.sites[2 * i] as number;
      cell.y = result.sites[2 * i + 1] as number;
      cell.w = result.weights[i] as number;
      cell.polygon = result.cells[i] as Polygon;
    });
  }
  topic.notesPolygon = null;
  for (const cell of cells) {
    if (isTopicKey(cell.key)) {
      const child = layout.topics.get(keyId(cell.key)) as TopicState;
      layoutTopicFresh(layout, child, cell.polygon, context);
    } else {
      topic.notesPolygon = cell.polygon;
      placeDirectNotes(layout, topic, context.vectors);
    }
  }
}

/** Fresh placement of a topic's direct notes in its "notas diretas" cell. */
export function placeDirectNotes(
  layout: AtlasLayout,
  topic: TopicState,
  vectors: VectorSource
): void {
  const cell = topic.notesPolygon;
  if (!cell) return;
  const points = placeNotesFresh(cell, topic.directNotes, vectors);
  topic.directNotes.forEach((id, i) => {
    const note = layout.notes.get(id) as NoteState;
    note.x = points[2 * i] as number;
    note.y = points[2 * i + 1] as number;
  });
  topic.notesAtPlacement = topic.directNotes.length;
}

// ---------------------------------------------------------------------------------------------------
// Views the instruments read.

/** Note positions in id order (x, y pairs) and the ids. */
export function notePositions(
  layout: AtlasLayout,
  ids?: readonly string[]
): { ids: string[]; xy: Float64Array } {
  const list = ids ? [...ids] : [...layout.notes.keys()].sort(compareIds);
  const xy = new Float64Array(2 * list.length);
  list.forEach((id, i) => {
    const note = layout.notes.get(id);
    xy[2 * i] = note ? note.x : Number.NaN;
    xy[2 * i + 1] = note ? note.y : Number.NaN;
  });
  return { ids: list, xy };
}

/** D: the longer side of the layout's axis-aligned bounding box (over every territory's vertices). */
export function mapDiameter(layout: AtlasLayout): number {
  const root = layout.topics.get(layout.rootId);
  if (!root) return Number.NaN;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < root.polygon.length; i += 2) {
    minX = Math.min(minX, root.polygon[i] as number);
    maxX = Math.max(maxX, root.polygon[i] as number);
    minY = Math.min(minY, root.polygon[i + 1] as number);
    maxY = Math.max(maxY, root.polygon[i + 1] as number);
  }
  return Math.max(maxX - minX, maxY - minY);
}

export { polygonCentroid };
