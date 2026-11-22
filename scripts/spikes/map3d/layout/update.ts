// The update path U(stored layout, delta) of §2.2: the stored layout is the state, and a delta is a list
// of events applied in order; then every "notas diretas" cell that holds more than 1.5 × its notes at
// its last placement is re-spread, then the rebalance runs top-down. U mutates the layout it is given
// (the instrument clones a stored layout first) and returns what it touched.
//
// Readings of the record fixed here (named in T249's report):
//  - "A local re-layout" moves sites (the full Nocaj-Brandes step: its sites "start" at the old content's
//    centroids); "a new topic" and "the rebalance" adapt weights only (the record says so); a leaf
//    split's power diagram inside the old "notas diretas" cell adapts weights only, its sites staying at
//    the centroids of their notes' current positions.
//  - A site with no warm weight (new, or moved in from another diagram) starts with its nearest site's
//    weight, so its own cell is not empty.
//  - A merged topic follows the polygon map from the union of the two old cells (its area-weighted
//    centroid and summed area) to its new cell; its notes, whose membership changed, are then re-placed.
//  - In a local re-layout, notes that were already the scope's direct notes follow its "notas diretas"
//    cell's polygon map; notes that arrived from elsewhere start at their current positions; a cell
//    whose membership changed is then re-placed (relaxation from the current positions).
//  - A collapse is the dissolve of a topic with one child; a retire with redirect hands the retired
//    topic's children to its parent (a local re-layout) and its notes to the redirect target as new
//    notes (U's insertion rule).
import { atlasLayoutConfig } from "./config.js";
import { subtreeCounts } from "./centroids.js";
import type { VectorSource } from "./centroids.js";
import {
  adaptAndFollow,
  allCells,
  coldWeight,
  depthOf,
  isNotesKey,
  isTopicKey,
  keyId,
  nearestSiteWeight,
  newTouchLog,
  notesKey,
  placeDirectNotes,
  targetsOf,
  topicKey,
  treeOf
} from "./atlas.js";
import type { AtlasLayout, Cell, Diagram, NoteState, TopicState, TouchLog } from "./atlas.js";
import { applyMap, polygonArea, polygonCentroid, polygonMap } from "./geometry.js";
import type { Polygon, PolygonMap } from "./geometry.js";
import { clampInside, insertionPosition, relaxInCell, spacingInset } from "./place-notes.js";
import { adaptPowerDiagram, clampSitesInside, farthestPoint } from "./power-diagram.js";
import { compareIds } from "./prng.js";

export type DeltaEvent =
  | { kind: "note"; noteId: string; topicId: string }
  | { kind: "topic"; topicId: string; parentId: string; title: string; noteIds: readonly string[] }
  | {
      kind: "split";
      topicId: string;
      children: readonly { id: string; title: string; noteIds: readonly string[] }[];
    }
  | { kind: "merge"; keepId: string; retireId: string }
  | { kind: "dissolve"; topicId: string }
  | { kind: "collapse"; topicId: string }
  | {
      kind: "push-down";
      parentId: string;
      newId: string;
      title: string;
      childIds: readonly string[];
    }
  | {
      kind: "sideways-split";
      topicId: string;
      siblings: readonly {
        id: string;
        title: string;
        noteIds: readonly string[];
        childIds: readonly string[];
      }[];
    }
  | { kind: "retire"; topicId: string; redirectTo: string }
  | { kind: "reparent"; topicId: string; newParentId: string }
  | { kind: "area"; topicId: string; title: string; noteIds: readonly string[] }
  | { kind: "rename"; topicId: string; title: string };

export interface DeltaReport {
  log: TouchLog;
  /** Topics whose "notas diretas" cell was re-spread by the 1.5 × rule. */
  respread: string[];
  /** Diagrams the rebalance re-adapted (owner topic ids, top-down). */
  rebalancedDiagrams: string[];
  /** max |area / target - 1| left after the rebalance's adaptations. */
  rebalanceWorstError: number;
  /** The deepest topic depth an operation (anything but a note, a new topic or a rename) touched. */
  operationDepths: number[];
}

const sortedInsert = (list: string[], id: string) => {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((list[mid] as string) < id) lo = mid + 1;
    else hi = mid;
  }
  list.splice(lo, 0, id);
};

function topicOf(layout: AtlasLayout, id: string): TopicState {
  const topic = layout.topics.get(id);
  if (!topic) throw new Error(`U: no topic ${id} in the stored layout.`);
  return topic;
}

function liveChildren(layout: AtlasLayout, id: string): string[] {
  const out: string[] = [];
  for (const topic of layout.topics.values()) if (topic.parentId === id) out.push(topic.id);
  return out.sort(compareIds);
}

function descendantsOf(layout: AtlasLayout, id: string): string[] {
  const tree = treeOf(layout);
  const out: string[] = [];
  const visit = (current: string) => {
    out.push(current);
    for (const child of tree.children.get(current) ?? []) visit(child);
  };
  visit(id);
  return out;
}

function counts(layout: AtlasLayout): Map<string, number> {
  return subtreeCounts(treeOf(layout));
}

/** Finds the cell with `key` in a diagram (groups included) and the diagram that holds it. */
function findCell(diagram: Diagram, key: string): { holder: Diagram; index: number } | null {
  const index = diagram.cells.findIndex((cell) => cell.key === key);
  if (index >= 0) return { holder: diagram, index };
  for (const cell of diagram.cells) {
    if (!cell.sub) continue;
    const found = findCell(cell.sub, key);
    if (found) return found;
  }
  return null;
}

/** Removes the cell with `key` from a diagram (groups included); a group left empty is removed too. */
function removeCell(diagram: Diagram, key: string): void {
  const index = diagram.cells.findIndex((cell) => cell.key === key);
  if (index >= 0) {
    diagram.cells.splice(index, 1);
    return;
  }
  for (let i = 0; i < diagram.cells.length; i += 1) {
    const cell = diagram.cells[i] as Cell;
    if (!cell.sub) continue;
    removeCell(cell.sub, key);
    if (cell.sub.cells.length === 0) diagram.cells.splice(i, 1);
  }
}

/** Re-places a topic's direct notes by relaxation started from their current positions. */
function replaceNotes(layout: AtlasLayout, topic: TopicState, log: TouchLog): void {
  const cell = topic.notesPolygon;
  if (!cell || topic.directNotes.length === 0) {
    topic.notesAtPlacement = topic.directNotes.length;
    return;
  }
  const points = new Float64Array(2 * topic.directNotes.length);
  topic.directNotes.forEach((id, i) => {
    const note = layout.notes.get(id) as NoteState;
    points[2 * i] = note.x;
    points[2 * i + 1] = note.y;
  });
  relaxInCell(cell, points, atlasLayoutConfig.relaxationSteps);
  topic.directNotes.forEach((id, i) => {
    const note = layout.notes.get(id) as NoteState;
    note.x = points[2 * i] as number;
    note.y = points[2 * i + 1] as number;
  });
  topic.notesAtPlacement = topic.directNotes.length;
  log.replaced.add(topic.id);
  log.touched.add(topic.id);
}

/**
 * Adds a cell to a diagram at the region's point farthest from its sites, then re-adapts the diagram
 * with the old sites fixed and their weights warm-started, weights only, for the warm iterations; every
 * old cell follows its polygon map. Returns the new cell.
 */
function addCellAtFarthest(
  layout: AtlasLayout,
  diagram: Diagram,
  key: string,
  log: TouchLog
): Cell {
  if (diagram.cells.length === 0) {
    const cell: Cell = { key, x: 0, y: 0, w: 0, polygon: diagram.region, sub: null };
    const [cx, cy] = polygonCentroid(diagram.region);
    cell.x = cx;
    cell.y = cy;
    diagram.cells.push(cell);
    return cell;
  }
  const sites = new Float64Array(2 * diagram.cells.length);
  diagram.cells.forEach((cell, i) => {
    sites[2 * i] = cell.x;
    sites[2 * i + 1] = cell.y;
  });
  const [x, y] = farthestPoint(diagram.region, sites);
  const cell: Cell = {
    key,
    x,
    y,
    w: nearestSiteWeight(diagram.cells, x, y),
    polygon: new Float64Array(0),
    sub: null
  };
  diagram.cells.push(cell);
  const targets = targetsOf(diagram.cells, diagram.region, counts(layout), layout);
  adaptAndFollow(layout, diagram, targets, atlasLayoutConfig.warmIterations, false, log);
  return cell;
}

/** Gives a topic a "notas diretas" cell when it has none (a new pseudo-child of its partition). */
function ensureNotesCell(layout: AtlasLayout, topic: TopicState, log: TouchLog): void {
  if (topic.notesPolygon) return;
  const cell = addCellAtFarthest(layout, topic.partition, notesKey(topic.id), log);
  topic.notesPolygon = cell.polygon;
  topic.notesAtPlacement = 0;
}

/** A new note in an existing topic: only the new note moves. */
function insertNote(
  layout: AtlasLayout,
  noteId: string,
  topicId: string,
  vectors: VectorSource,
  log: TouchLog
): void {
  if (layout.notes.has(noteId)) throw new Error(`U: note ${noteId} is already placed.`);
  const topic = topicOf(layout, topicId);
  ensureNotesCell(layout, topic, log);
  const siblings = topic.directNotes
    .map((id) => layout.notes.get(id) as NoteState)
    .filter((note) => Number.isFinite(note.x));
  const [x, y] = insertionPosition(
    vectors.get(noteId),
    siblings,
    vectors,
    topic.notesPolygon as Polygon,
    topic.directNotes.length + 1
  );
  layout.notes.set(noteId, { id: noteId, topicId, x, y });
  sortedInsert(topic.directNotes, noteId);
  log.touched.add(topicId);
  log.received.add(topicId);
}

function newTopicState(id: string, parentId: string | null, title: string): TopicState {
  return {
    id,
    parentId,
    title,
    polygon: new Float64Array(0),
    partition: { region: new Float64Array(0), cells: [] },
    notesPolygon: null,
    notesAtPlacement: 0,
    directNotes: []
  };
}

/** Attaches a topic's direct notes (positions unset) to the layout. */
function attachNotes(layout: AtlasLayout, topic: TopicState, noteIds: readonly string[]): void {
  for (const id of [...noteIds].sort(compareIds)) {
    const existing = layout.notes.get(id);
    if (existing) {
      const from = topicOf(layout, existing.topicId);
      from.directNotes = from.directNotes.filter((other) => other !== id);
      existing.topicId = topic.id;
    } else {
      layout.notes.set(id, { id, topicId: topic.id, x: Number.NaN, y: Number.NaN });
    }
    sortedInsert(topic.directNotes, id);
  }
}

/** A territory freshly given to a topic with no children: one "notas diretas" cell, notes placed fresh. */
function settleLeaf(
  layout: AtlasLayout,
  topic: TopicState,
  polygon: Polygon,
  vectors: VectorSource
): void {
  topic.polygon = polygon;
  topic.partition = { region: polygon, cells: [] };
  topic.notesPolygon = null;
  if (topic.directNotes.length > 0) {
    const [cx, cy] = polygonCentroid(polygon);
    topic.partition.cells.push({ key: notesKey(topic.id), x: cx, y: cy, w: 0, polygon, sub: null });
    topic.notesPolygon = polygon;
    placeDirectNotes(layout, topic, vectors);
  }
}

interface LocalOptions {
  /** Start sites given by the event (a merged topic, a push-down's intermediate). */
  starts?: Map<string, [number, number]>;
  /** Keys whose site goes to the scope's point farthest from the other sites. */
  farthest?: Set<string>;
  /** The old polygon a key's polygon map starts from, when it is not the topic's current polygon. */
  oldPolygons?: Map<string, Polygon>;
  /** Keys that do not follow a polygon map (the caller settles them). */
  skipFollow?: Set<string>;
  /** The scope's direct notes before the event (they follow the "notas diretas" map). */
  previousDirect?: ReadonlySet<string>;
  /** The scope's direct-note membership changed: its "notas diretas" cell is re-placed. */
  membershipChanged?: boolean;
}

/**
 * A local re-layout of the scope topic S (S's own polygon stays): S's children's sites start at the
 * area-weighted centroids of their old content clamped into S's polygon (a child with no old content at
 * the point of S's polygon farthest from the other sites); weights are warm-started and adapted for up
 * to the full iterations, sites moving; each child that existed before follows the polygon map from its
 * old cell to its new one; notes are re-placed only in cells whose membership changed.
 */
function localRelayout(
  layout: AtlasLayout,
  scope: TopicState,
  log: TouchLog,
  options: LocalOptions = {}
): void {
  const region = scope.polygon;
  const margin = Math.sqrt(polygonArea(region)) * 1e-9;
  const oldTop = new Map(scope.partition.cells.map((cell) => [cell.key, cell] as const));
  const oldNotesPolygon = scope.notesPolygon;
  const children = liveChildren(layout, scope.id);
  const previousOrder = scope.partition.cells
    .map((cell) => cell.key)
    .filter((key) => isTopicKey(key));
  const keys = [
    ...previousOrder.filter((key) => children.includes(keyId(key))),
    ...children.map(topicKey).filter((key) => !previousOrder.includes(key))
  ];
  if (scope.directNotes.length > 0) keys.push(notesKey(scope.id));
  const cells: Cell[] = keys.map((key) => ({
    key,
    x: Number.NaN,
    y: Number.NaN,
    w: Number.NaN,
    polygon: new Float64Array(0),
    sub: null
  }));
  const oldPolygonOf = (key: string): Polygon | null => {
    const given = options.oldPolygons?.get(key);
    if (given) return given;
    if (isTopicKey(key)) {
      const topic = layout.topics.get(keyId(key));
      return topic && topic.polygon.length > 0 ? topic.polygon : null;
    }
    return oldNotesPolygon && oldNotesPolygon.length > 0 ? oldNotesPolygon : null;
  };
  const pending: Cell[] = [];
  for (const cell of cells) {
    const start = options.starts?.get(cell.key);
    const old = oldPolygonOf(cell.key);
    if (start) {
      cell.x = start[0];
      cell.y = start[1];
    } else if (old && !options.farthest?.has(cell.key)) {
      const [cx, cy] = polygonCentroid(old);
      cell.x = cx;
      cell.y = cy;
    } else {
      pending.push(cell);
      continue;
    }
  }
  const placed = () => cells.filter((cell) => Number.isFinite(cell.x));
  const clampAll = (list: Cell[]) => {
    const sites = new Float64Array(2 * list.length);
    list.forEach((cell, i) => {
      sites[2 * i] = cell.x;
      sites[2 * i + 1] = cell.y;
    });
    clampSitesInside(region, sites, margin);
    list.forEach((cell, i) => {
      cell.x = sites[2 * i] as number;
      cell.y = sites[2 * i + 1] as number;
    });
  };
  clampAll(placed());
  // Pending keys in id order, each at the point farthest from the sites placed so far.
  pending.sort((a, b) => compareIds(a.key, b.key));
  for (const cell of pending) {
    const others = placed();
    const sites = new Float64Array(2 * others.length);
    others.forEach((other, i) => {
      sites[2 * i] = other.x;
      sites[2 * i + 1] = other.y;
    });
    const [x, y] = farthestPoint(region, sites);
    cell.x = x;
    cell.y = y;
  }
  clampAll(cells);
  // Warm weights: a cell of the old top-level diagram keeps its weight; any other takes its nearest's.
  for (const cell of cells) {
    const old = oldTop.get(cell.key);
    if (old) cell.w = old.w;
  }
  const warm = cells.filter((cell) => Number.isFinite(cell.w));
  for (const cell of cells) {
    if (Number.isFinite(cell.w)) continue;
    cell.w = warm.length > 0 ? nearestSiteWeight(warm, cell.x, cell.y) : coldWeight(0);
  }
  scope.partition = { region, cells };
  // Old polygons each cell follows from.
  const previous = new Map<string, Polygon>();
  for (const cell of cells) {
    if (options.skipFollow?.has(cell.key) || isNotesKey(cell.key)) continue;
    const old = oldPolygonOf(cell.key);
    if (old) previous.set(cell.key, old);
  }
  if (cells.length === 0) {
    scope.notesPolygon = null;
    return;
  }
  const targets = targetsOf(cells, region, counts(layout), layout);
  // adaptAndFollow lets each cell with a previous polygon follow; others are settled below.
  const followable = new Map<string, Polygon>();
  for (const cell of cells) followable.set(cell.key, previous.get(cell.key) ?? new Float64Array(0));
  adaptAndFollow(
    layout,
    scope.partition,
    targets,
    atlasLayoutConfig.fullIterations,
    true,
    log,
    followable
  );
  for (const cell of scope.partition.cells)
    log.touched.add(isTopicKey(cell.key) ? keyId(cell.key) : scope.id);
  // The scope's own "notas diretas".
  const notesCell = scope.partition.cells.find((cell) => cell.key === notesKey(scope.id));
  scope.notesPolygon = notesCell ? notesCell.polygon : null;
  if (notesCell) {
    const map =
      oldNotesPolygon && oldNotesPolygon.length > 0
        ? polygonMap(oldNotesPolygon, notesCell.polygon)
        : null;
    const inset = spacingInset(notesCell.polygon, scope.directNotes.length);
    for (const id of scope.directNotes) {
      const note = layout.notes.get(id) as NoteState;
      let x = note.x;
      let y = note.y;
      const wasHere = options.previousDirect ? options.previousDirect.has(id) : true;
      if (map && wasHere) [x, y] = applyMap(map, x, y);
      if (!Number.isFinite(x)) {
        const [cx, cy] = polygonCentroid(notesCell.polygon);
        x = cx;
        y = cy;
      }
      [x, y] = clampInside(inset, x, y);
      note.x = x;
      note.y = y;
    }
    log.touched.add(scope.id);
    if (options.membershipChanged || !map) replaceNotes(layout, scope, log);
  }
}

/** A custom polygon map whose target is the given polygon (its centroid and area). */
function retarget(map: PolygonMap, to: Polygon): PolygonMap {
  const [toX, toY] = polygonCentroid(to);
  const fromArea = map.scale; // the custom map carries the old area in `scale` until retargeted
  const scale = fromArea > 0 ? Math.sqrt(polygonArea(to) / fromArea) : 1;
  return { fromX: map.fromX, fromY: map.fromY, toX, toY, scale };
}

/** The union "old content" of several polygons: its area-weighted centroid and summed area. */
function unionContent(polygons: readonly Polygon[]): PolygonMap {
  let area = 0;
  let x = 0;
  let y = 0;
  for (const polygon of polygons) {
    const a = polygonArea(polygon);
    const [cx, cy] = polygonCentroid(polygon);
    area += a;
    x += a * cx;
    y += a * cy;
  }
  return {
    fromX: area > 0 ? x / area : 0,
    fromY: area > 0 ? y / area : 0,
    toX: 0,
    toY: 0,
    scale: area
  };
}

/**
 * The tree operations, whose touched topics form (a4)'s judged local pool. Growth is "note" and
 * "topic"; a new level-1 Area ("area", the root's local re-layout) counts as an operation, as it does
 * for the level-1 exemption (depth 1). "rename" moves nothing.
 */
const operationKinds: ReadonlySet<DeltaEvent["kind"]> = new Set([
  "area",
  "split",
  "merge",
  "dissolve",
  "collapse",
  "push-down",
  "sideways-split",
  "retire",
  "reparent"
]);

export function applyDelta(
  layout: AtlasLayout,
  events: readonly DeltaEvent[],
  vectors: VectorSource
): DeltaReport {
  const log = newTouchLog();
  const operationDepths: number[] = [];
  for (const event of events) {
    if (!operationKinds.has(event.kind)) {
      applyEvent(layout, event, vectors, log, operationDepths);
      continue;
    }
    // A tree operation's touched topics are also kept apart ((a4)'s local pool).
    const touched = log.touched;
    log.touched = new Set();
    applyEvent(layout, event, vectors, log, operationDepths);
    for (const id of log.touched) {
      log.operationTouched.add(id);
      touched.add(id);
    }
    log.touched = touched;
  }
  // The 1.5 × rule.
  const respread: string[] = [];
  for (const topic of [...layout.topics.values()].sort((a, b) => compareIds(a.id, b.id))) {
    if (!topic.notesPolygon) continue;
    if (topic.directNotes.length > atlasLayoutConfig.replaceGrowthFactor * topic.notesAtPlacement) {
      replaceNotes(layout, topic, log);
      respread.push(topic.id);
    }
  }
  const { diagrams, worst } = rebalance(layout, log);
  return {
    log,
    respread,
    rebalancedDiagrams: diagrams,
    rebalanceWorstError: worst,
    operationDepths
  };
}

function applyEvent(
  layout: AtlasLayout,
  event: DeltaEvent,
  vectors: VectorSource,
  log: TouchLog,
  depths: number[]
): void {
  switch (event.kind) {
    case "note":
      insertNote(layout, event.noteId, event.topicId, vectors, log);
      return;
    case "topic": {
      const parent = topicOf(layout, event.parentId);
      if (layout.topics.has(event.topicId)) throw new Error(`U: topic ${event.topicId} exists.`);
      const topic = newTopicState(event.topicId, parent.id, event.title);
      layout.topics.set(topic.id, topic);
      attachNotes(layout, topic, event.noteIds);
      const cell = addCellAtFarthest(layout, parent.partition, topicKey(topic.id), log);
      settleLeaf(layout, topic, cell.polygon, vectors);
      log.created.add(topic.id);
      log.touched.add(topic.id);
      return;
    }
    case "area": {
      const root = topicOf(layout, layout.rootId);
      const topic = newTopicState(event.topicId, root.id, event.title);
      layout.topics.set(topic.id, topic);
      attachNotes(layout, topic, event.noteIds);
      depths.push(1);
      localRelayout(layout, root, log, {
        farthest: new Set([topicKey(topic.id)]),
        skipFollow: new Set([topicKey(topic.id)])
      });
      const cell = root.partition.cells.find((c) => c.key === topicKey(topic.id)) as Cell;
      settleLeaf(layout, topic, cell.polygon, vectors);
      log.created.add(topic.id);
      return;
    }
    case "split": {
      const topic = topicOf(layout, event.topicId);
      depths.push(depthOf(layout, topic.id));
      const found = findCell(topic.partition, notesKey(topic.id));
      if (!found || !topic.notesPolygon)
        throw new Error(`U: topic ${topic.id} has no "notas diretas" to split.`);
      const oldCell = found.holder.cells[found.index] as Cell;
      const region = oldCell.polygon;
      const created: TopicState[] = [];
      for (const child of event.children) {
        const state = newTopicState(child.id, topic.id, child.title);
        layout.topics.set(state.id, state);
        attachNotes(layout, state, child.noteIds);
        created.push(state);
      }
      const members: { key: string; notes: readonly string[] }[] = created.map((state) => ({
        key: topicKey(state.id),
        notes: state.directNotes
      }));
      if (topic.directNotes.length > 0)
        members.push({ key: notesKey(topic.id), notes: topic.directNotes });
      const sites = new Float64Array(2 * members.length);
      members.forEach((member, i) => {
        let x = 0;
        let y = 0;
        let n = 0;
        for (const id of member.notes) {
          const note = layout.notes.get(id) as NoteState;
          if (!Number.isFinite(note.x)) continue;
          x += note.x;
          y += note.y;
          n += 1;
        }
        const [cx, cy] = polygonCentroid(region);
        sites[2 * i] = n > 0 ? x / n : cx;
        sites[2 * i + 1] = n > 0 ? y / n : cy;
      });
      const sub: Diagram = { region, cells: [] };
      const targets = Float64Array.from(members, (member) => Math.max(member.notes.length, 1e-9));
      const total = targets.reduce((sum, t) => sum + t, 0);
      for (let i = 0; i < targets.length; i += 1)
        targets[i] = (polygonArea(region) * (targets[i] as number)) / total;
      const result = adaptPowerDiagram(
        region,
        sites,
        Float64Array.from(targets, (t) => coldWeight(t)),
        {
          targets,
          iterations: atlasLayoutConfig.fullIterations,
          movePositions: false
        }
      );
      members.forEach((member, i) => {
        sub.cells.push({
          key: member.key,
          x: result.sites[2 * i] as number,
          y: result.sites[2 * i + 1] as number,
          w: result.weights[i] as number,
          polygon: result.cells[i] as Polygon,
          sub: null
        });
      });
      const groups = allCells(topic.partition).filter((cell) => cell.key.startsWith("g:")).length;
      found.holder.cells[found.index] = {
        key: `g:${topic.id}:${groups + 1}`,
        x: oldCell.x,
        y: oldCell.y,
        w: oldCell.w,
        polygon: region,
        sub
      };
      topic.notesPolygon = null;
      for (const cell of sub.cells) {
        if (isTopicKey(cell.key)) {
          const child = topicOf(layout, keyId(cell.key));
          child.polygon = cell.polygon;
          const [cx, cy] = polygonCentroid(cell.polygon);
          child.partition = {
            region: cell.polygon,
            cells: [
              { key: notesKey(child.id), x: cx, y: cy, w: 0, polygon: cell.polygon, sub: null }
            ]
          };
          child.notesPolygon = cell.polygon;
          replaceNotes(layout, child, log);
          log.created.add(child.id);
        } else {
          topic.notesPolygon = cell.polygon;
          replaceNotes(layout, topic, log);
        }
      }
      log.touched.add(topic.id);
      return;
    }
    case "merge": {
      const keep = topicOf(layout, event.keepId);
      const retire = topicOf(layout, event.retireId);
      if (keep.parentId !== retire.parentId || keep.parentId === null)
        throw new Error("U: a merge joins two siblings.");
      if (liveChildren(layout, retire.id).length > 0 || liveChildren(layout, keep.id).length > 0)
        throw new Error("U: the registered merge joins two leaves.");
      const parent = topicOf(layout, keep.parentId);
      depths.push(depthOf(layout, keep.id));
      const content = unionContent([keep.polygon, retire.polygon]);
      const previousDirect = new Set(parent.directNotes);
      attachNotes(layout, keep, retire.directNotes);
      removeCell(parent.partition, topicKey(retire.id));
      layout.topics.delete(retire.id);
      localRelayout(layout, parent, log, {
        starts: new Map([[topicKey(keep.id), [content.fromX, content.fromY]]]),
        skipFollow: new Set([topicKey(keep.id)]),
        previousDirect
      });
      const cell = parent.partition.cells.find((c) => c.key === topicKey(keep.id)) as Cell;
      const map = retarget(content, cell.polygon);
      keep.polygon = cell.polygon;
      const [cx, cy] = polygonCentroid(cell.polygon);
      keep.partition = {
        region: cell.polygon,
        cells: [{ key: notesKey(keep.id), x: cx, y: cy, w: 0, polygon: cell.polygon, sub: null }]
      };
      keep.notesPolygon = cell.polygon;
      for (const id of keep.directNotes) {
        const note = layout.notes.get(id) as NoteState;
        [note.x, note.y] = applyMap(map, note.x, note.y);
      }
      replaceNotes(layout, keep, log);
      log.touched.add(keep.id);
      return;
    }
    case "dissolve":
    case "collapse": {
      const topic = topicOf(layout, event.topicId);
      if (topic.parentId === null) throw new Error("U: the root cannot be dissolved.");
      const children = liveChildren(layout, topic.id);
      if (event.kind === "collapse" && children.length !== 1)
        throw new Error("U: a collapse removes a topic with one child.");
      const parent = topicOf(layout, topic.parentId);
      depths.push(depthOf(layout, topic.id));
      const previousDirect = new Set(parent.directNotes);
      for (const child of children) topicOf(layout, child).parentId = parent.id;
      const moved = topic.directNotes.length > 0;
      attachNotes(layout, parent, topic.directNotes);
      removeCell(parent.partition, topicKey(topic.id));
      layout.topics.delete(topic.id);
      localRelayout(layout, parent, log, { previousDirect, membershipChanged: moved });
      return;
    }
    case "push-down": {
      const parent = topicOf(layout, event.parentId);
      depths.push(depthOf(layout, parent.id) + 1);
      const taken = event.childIds.map((id) => topicOf(layout, id));
      if (taken.some((child) => child.parentId !== parent.id))
        throw new Error("U: a push-down takes the parent's children.");
      const content = unionContent(taken.map((child) => child.polygon));
      const middle = newTopicState(event.newId, parent.id, event.title);
      layout.topics.set(middle.id, middle);
      for (const child of taken) child.parentId = middle.id;
      localRelayout(layout, parent, log, {
        starts: new Map([[topicKey(middle.id), [content.fromX, content.fromY]]]),
        skipFollow: new Set([topicKey(middle.id)])
      });
      const cell = parent.partition.cells.find((c) => c.key === topicKey(middle.id)) as Cell;
      middle.polygon = cell.polygon;
      middle.partition = { region: cell.polygon, cells: [] };
      localRelayout(layout, middle, log);
      log.created.add(middle.id);
      log.touched.add(middle.id);
      return;
    }
    case "sideways-split": {
      const topic = topicOf(layout, event.topicId);
      if (topic.parentId === null) throw new Error("U: the root has no siblings.");
      const parent = topicOf(layout, topic.parentId);
      depths.push(depthOf(layout, topic.id));
      const starts = new Map<string, [number, number]>();
      const created: TopicState[] = [];
      const previousOfTopic = new Set(topic.directNotes);
      for (const sibling of event.siblings) {
        const state = newTopicState(sibling.id, parent.id, sibling.title);
        layout.topics.set(state.id, state);
        const points: [number, number, number][] = [];
        for (const id of sibling.childIds) {
          const child = topicOf(layout, id);
          const [cx, cy] = polygonCentroid(child.polygon);
          points.push([cx, cy, polygonArea(child.polygon)]);
          child.parentId = state.id;
        }
        for (const id of sibling.noteIds) {
          const note = layout.notes.get(id) as NoteState;
          points.push([note.x, note.y, 0]);
        }
        attachNotes(layout, state, sibling.noteIds);
        const weight = points.reduce((sum, p) => sum + (p[2] || 1e-12), 0);
        starts.set(topicKey(state.id), [
          points.reduce((sum, p) => sum + p[0] * (p[2] || 1e-12), 0) / weight,
          points.reduce((sum, p) => sum + p[1] * (p[2] || 1e-12), 0) / weight
        ]);
        created.push(state);
      }
      const skip = new Set(created.map((state) => topicKey(state.id)));
      localRelayout(layout, parent, log, { starts, skipFollow: skip });
      // The split topic lost notes or children: its own partition is re-laid out.
      localRelayout(layout, topic, log, {
        previousDirect: previousOfTopic,
        membershipChanged: true
      });
      for (const state of created) {
        const cell = parent.partition.cells.find((c) => c.key === topicKey(state.id)) as Cell;
        state.polygon = cell.polygon;
        state.partition = { region: cell.polygon, cells: [] };
        localRelayout(layout, state, log, { previousDirect: new Set(), membershipChanged: true });
        log.created.add(state.id);
      }
      return;
    }
    case "retire": {
      const topic = topicOf(layout, event.topicId);
      if (topic.parentId === null) throw new Error("U: the root cannot be retired.");
      const parent = topicOf(layout, topic.parentId);
      topicOf(layout, event.redirectTo);
      depths.push(depthOf(layout, topic.id));
      const notes = [...topic.directNotes];
      for (const child of liveChildren(layout, topic.id))
        topicOf(layout, child).parentId = parent.id;
      for (const id of notes) layout.notes.delete(id);
      topic.directNotes = [];
      removeCell(parent.partition, topicKey(topic.id));
      layout.topics.delete(topic.id);
      localRelayout(layout, parent, log);
      for (const id of notes) insertNote(layout, id, event.redirectTo, vectors, log);
      return;
    }
    case "reparent": {
      const topic = topicOf(layout, event.topicId);
      if (topic.parentId === null) throw new Error("U: the root cannot move.");
      const from = topicOf(layout, topic.parentId);
      const to = topicOf(layout, event.newParentId);
      if (descendantsOf(layout, topic.id).includes(to.id))
        throw new Error("U: a topic cannot move under itself.");
      depths.push(Math.min(depthOf(layout, topic.id), depthOf(layout, to.id) + 1));
      const oldPolygon = topic.polygon;
      topic.parentId = to.id;
      removeCell(from.partition, topicKey(topic.id));
      localRelayout(layout, from, log);
      localRelayout(layout, to, log, {
        farthest: new Set([topicKey(topic.id)]),
        oldPolygons: new Map([[topicKey(topic.id), oldPolygon]])
      });
      for (const id of descendantsOf(layout, topic.id)) log.reparented.add(id);
      return;
    }
    case "rename":
      topicOf(layout, event.topicId).title = event.title;
      return;
  }
}

/**
 * The rebalance: every diagram (top-down, a topic's partition then its groups) where some cell's
 * |note share / area share - 1| exceeds the trigger is re-adapted with its sites fixed and its weights
 * warm-started, for the warm iterations; each cell follows its polygon map.
 */
export function rebalance(
  layout: AtlasLayout,
  log: TouchLog
): { diagrams: string[]; worst: number } {
  log.phase = "rebalance";
  const tree = treeOf(layout);
  const order: string[] = [];
  const queue = [layout.rootId];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    order.push(id);
    queue.push(...(tree.children.get(id) ?? []));
  }
  const diagrams: string[] = [];
  let worst = 0;
  let currentCounts = subtreeCounts(tree);
  const visit = (owner: string, diagram: Diagram) => {
    if (diagram.cells.length >= 2) {
      const targets = targetsOf(diagram.cells, diagram.region, currentCounts, layout);
      const area = polygonArea(diagram.region);
      const trigger = diagram.cells.some((cell, i) => {
        const areaShare = polygonArea(cell.polygon) / area;
        const noteShare = (targets[i] as number) / area;
        return (
          areaShare <= 0 || Math.abs(noteShare / areaShare - 1) > atlasLayoutConfig.rebalanceTrigger
        );
      });
      if (trigger) {
        const result = adaptAndFollow(
          layout,
          diagram,
          targets,
          atlasLayoutConfig.warmIterations,
          false,
          log
        );
        diagrams.push(owner);
        worst = Math.max(worst, result.maxError);
        currentCounts = subtreeCounts(treeOf(layout));
      }
    }
    for (const cell of diagram.cells) if (cell.sub) visit(owner, cell.sub);
  };
  for (const id of order) {
    const topic = layout.topics.get(id);
    if (topic) visit(id, topic.partition);
  }
  log.phase = "events";
  return { diagrams, worst };
}

// ---------------------------------------------------------------------------------------------------
// Single steps the cost instrument times on their own ((d)'s reported events).

/** A local re-layout of one topic (as an operation on its children would run it). */
export function relayoutScope(layout: AtlasLayout, topicId: string): void {
  localRelayout(layout, topicOf(layout, topicId), newTouchLog());
}

/** A re-adaptation of one topic's partition with its sites fixed (as the rebalance runs it). */
export function readaptPartition(layout: AtlasLayout, topicId: string): number {
  const topic = topicOf(layout, topicId);
  const targets = targetsOf(topic.partition.cells, topic.partition.region, counts(layout), layout);
  return adaptAndFollow(
    layout,
    topic.partition,
    targets,
    atlasLayoutConfig.warmIterations,
    false,
    newTouchLog()
  ).maxError;
}

/** The 1.5 × re-spread of one topic's "notas diretas" (relaxation from the current positions). */
export function respreadTopic(layout: AtlasLayout, topicId: string): void {
  replaceNotes(layout, topicOf(layout, topicId), newTouchLog());
}

// ---------------------------------------------------------------------------------------------------
// Copies (the instrument applies U to a copy of a stored layout).

export function cloneLayout(layout: AtlasLayout): AtlasLayout {
  const cloneDiagram = (diagram: Diagram): Diagram => ({
    region: diagram.region,
    cells: diagram.cells.map((cell) => ({ ...cell, sub: cell.sub ? cloneDiagram(cell.sub) : null }))
  });
  const topics = new Map<string, TopicState>();
  for (const [id, topic] of layout.topics)
    topics.set(id, {
      ...topic,
      partition: cloneDiagram(topic.partition),
      directNotes: [...topic.directNotes]
    });
  const notes = new Map<string, NoteState>();
  for (const [id, note] of layout.notes) notes.set(id, { ...note });
  return { version: layout.version, rootId: layout.rootId, topics, notes };
}
