import Graph from "graphology";

import type { RelationBranchStance } from "../../../../../shared/ipc-relations-branch";
import { branchConfig } from "./branch-config";
import { topicInkColour, type GraphPalette } from "../../../../components/graph/graph-tokens";
import {
  graphLayoutRadius,
  graphSeedFraction,
  type GraphLayoutNode
} from "../../../../components/graph/layout-contract";
import { relationHitAreaScreenThickness } from "../../../../components/graph/view-model";
import type { BranchModel } from "./branch-model";

/**
 * The graphology graph Sigma draws for the Map › Grafo's notes view, and the rules that colour it
 * (design record 7.5; F6 D6 and D8). Nothing here touches the DOM or WebGL: the colours of a frame
 * come from the palette the reader last returned, so a theme change repaints with
 * `renderer.refresh()` and builds nothing. (The topic view is drawn by the canvas itself, as a few
 * discs and lines in pixel space: `topic-layout.ts`.) Two hue systems share the canvas and each
 * owns its marks (pinned by `branch-sigma.test.ts`):
 *
 *   - a topic is an AREA (option B): its tint (`--graph-topic-*`) is the soft hull drawn under the
 *     cluster, and its notes' dots take the same hue at mark strength (`--graph-topic-*-ink`); a
 *     note with no place has no hue (`--graph-note-dot`, neutral);
 *   - relation hue (`--stance-*`) colours a line only while it is emphasised, and its glyph and its
 *     words always; at rest a line is the boundary token, so the hue never decides the picture
 *     before the person points at something;
 *   - what recedes while something is emphasised (a note, a relation, one kind of relation, the
 *     suggestions, one topic's notes) steps down an ink rank: a dot loses its hue and takes the
 *     boundary ink (`palette.edge`), a glyph or a label the quiet text ink (`palette.quiet`): never
 *     an opacity (D6);
 *   - a suggestion is dashed and a little thinner, never fainter;
 *   - a directed relation has an arrowhead at its object's end: in the neutral ink at rest (drawn
 *     at rest only in a branch of at most `branchTopicsFirstAbove` notes) and in the kind's hue on
 *     every emphasised line at any size; a relation that reads both ways has none.
 */

export const branchEdgeThickness = 2;
export const branchSuggestionThickness = 1.6;
/** What an emphasised line grows to, so the hue is not the only thing that sets it apart. */
export const branchEmphasisGrowth = 1.35;
export const branchChosenGrowth = 2.2;
/** The glyph of the chosen connection is one step larger than the others. */
export const branchChosenGlyphScale = 1.3;

/** The forces of the branch layout: a few hundred notes want more room than an ego graph. */
export const branchForces = {
  repulsion: 90,
  linkStrength: 0.3,
  linkDistance: 48,
  centerStrength: 0.025
} as const;

export interface BranchNodeAttributes {
  x: number;
  y: number;
  size: number;
  label: string;
  color: string;
  /** The topic group; null for an unplaced note. */
  group: string | null;
  colourIndex: number | null;
  hidden?: boolean;
  emphasised?: boolean;
  zIndex?: number;
  [key: string]: unknown;
}

export interface BranchEdgeAttributes {
  /**
   * Sigma's program: a line or a dashed one; a hit area is `hit`, a line drawn only in the picking
   * pass (`hit-program.ts`), so it never paints over the canvas or a topic's hull.
   */
  type: "line" | "dashed" | "hit";
  size: number;
  color: string;
  stance: RelationBranchStance | null;
  suggested: boolean;
  /** The direction is given: the line ends in an arrowhead at its object (the edge's target). */
  directed: boolean;
  /** This frame draws the stance glyph at the line's middle. */
  glyph?: boolean;
  /** The line joins two notes of different topics (it rests one step quieter, R3). */
  between?: boolean;
  /** This frame draws the arrowhead (the canvas draws it over the line, `arrowHead`). */
  head?: boolean;
  /** A hit area has this set to the relation it stands for. */
  interactionTarget: string | null;
  /** Drawn by the edge-label layer: the stance glyph at the midpoint. */
  forceLabel: boolean;
  glyphColor?: string;
  /** 1 for a glyph, larger for the chosen connection's. */
  glyphScale?: number;
  hidden?: boolean;
  zIndex?: number;
  [key: string]: unknown;
}

export type BranchGraph = Graph<BranchNodeAttributes, BranchEdgeAttributes>;

const hitKey = (edgeId: string) => `hit:${edgeId}`;
/** Under every visible mark (their z-index is 0 to 3). */
const hitZIndex = -1;

/** A note's resting colour: its group's topic ink, or the neutral note dot when it has none. */
export function noteColour(colourIndex: number | null, palette: GraphPalette): string {
  return colourIndex === null ? palette.noteDot : topicInkColour(palette, colourIndex);
}

/** The hue of a relation's line while it is emphasised: its kind's, a suggestion's included. */
export function relationColour(stance: RelationBranchStance, palette: GraphPalette): string {
  return palette.stance[stance] ?? palette.stance.related;
}

/** Thickness of a line between two topics, from its weight against the heaviest one drawn. */
export function superEdgeThickness(weight: number, heaviest: number): number {
  if (heaviest <= 1) return 1.5;
  const share = Math.log1p(Math.max(0, weight - 1)) / Math.log1p(heaviest - 1);
  return 1.5 + (9 - 1.5) * share;
}

/**
 * Where the layout starts: each group on a golden-angle spiral, its notes around it. Deterministic,
 * never random, so the same branch opens the same way.
 */
function seedPosition(
  index: number,
  groupIndex: number,
  groupCount: number,
  radius: number,
  id: string
): { x: number; y: number } {
  const angle = groupIndex * 2.399963229728653;
  const centre = radius * 0.6 * Math.sqrt(groupIndex / Math.max(1, groupCount));
  const local = branchForces.linkDistance * 0.45 * Math.sqrt(index + graphSeedFraction(id));
  const localAngle = index * 2.399963229728653;
  return {
    x: Math.cos(angle) * centre + Math.cos(localAngle) * local,
    y: Math.sin(angle) * centre + Math.sin(localAngle) * local
  };
}

export function buildBranchSigmaGraph(model: BranchModel, palette: GraphPalette): BranchGraph {
  const graph: BranchGraph = new Graph({ type: "undirected", multi: true });
  const groupOrder = new Map(model.groups.map((group, index) => [group.id, index]));
  const radius = graphLayoutRadius(model.nodes.length, branchForces.linkDistance);
  const seen = new Map<string, number>();
  for (const node of model.nodes) {
    const groupKey = node.groupId ?? "";
    const index = seen.get(groupKey) ?? 0;
    seen.set(groupKey, index + 1);
    const position = seedPosition(
      index,
      node.groupId === null ? model.groups.length : groupOrder.get(node.groupId)!,
      model.groups.length + 1,
      radius,
      node.id
    );
    graph.addNode(node.id, {
      ...position,
      size: node.size,
      label: node.title,
      color: noteColour(node.colourIndex, palette),
      group: node.groupId,
      colourIndex: node.colourIndex
    });
  }
  const groupOf = new Map(model.nodes.map((node) => [node.id, node.groupId]));
  const between = (a: string, b: string) => {
    const [one, two] = [groupOf.get(a) ?? null, groupOf.get(b) ?? null];
    return one !== null && two !== null && one !== two;
  };
  for (const edge of model.edges) {
    // From the subject to the object: Sigma ends an arrow at the target, so the arrowhead stands at
    // the object whatever order the relation is stored in.
    graph.addUndirectedEdgeWithKey(edge.id, edge.from, edge.to, {
      type: edge.suggested ? "dashed" : "line",
      size: edge.suggested ? branchSuggestionThickness : branchEdgeThickness,
      color: palette.edge,
      stance: edge.stance,
      suggested: edge.suggested,
      directed: edge.directed,
      head: false,
      between: between(edge.a, edge.b),
      interactionTarget: null,
      forceLabel: true
    });
    // A dashed or thin line has gaps a pointer would fall through: each relation has a wider line
    // of its own that answers hover and click, and stands for the relation. Its program draws it
    // in the picking pass only (T233 round 5: a band in the canvas colour showed as a heavy dark
    // stroke across a topic's tinted hull); it keeps the canvas colour and lies under every
    // visible line (`hitZIndex`), so even a program that drew it would hide it: no transparency.
    graph.addUndirectedEdgeWithKey(hitKey(edge.id), edge.a, edge.b, {
      type: "hit",
      size: relationHitAreaScreenThickness,
      color: palette.canvas,
      zIndex: hitZIndex,
      stance: edge.stance,
      suggested: edge.suggested,
      directed: false,
      interactionTarget: edge.id,
      forceLabel: false
    });
  }
  return graph;
}

/** What is emphasised: a note, a relation, one kind of relation, the suggestions, or one topic's notes. */
export interface BranchTarget {
  type: "node" | "edge" | "kind" | "suggested" | "topic";
  key: string;
}

/** The relation a key stands for: a hit area stands for its relation. */
export function relationOf(graph: BranchGraph, key: string): string {
  return graph.getEdgeAttribute(key, "interactionTarget") ?? key;
}

/** Whether a relation is part of what the target emphasises (the whole graph when there is none). */
function edgeIn(graph: BranchGraph, key: string, target: BranchTarget): boolean {
  const attributes = graph.getEdgeAttributes(key);
  switch (target.type) {
    case "edge":
      return relationOf(graph, key) === target.key;
    case "node":
      return graph.extremities(key).includes(target.key);
    case "kind":
      return attributes.stance === target.key;
    case "suggested":
      return attributes.suggested;
    // A topic emphasises its notes, not a kind of line: no line takes a hue.
    case "topic":
      return false;
  }
}

function nodeIn(graph: BranchGraph, key: string, target: BranchTarget): boolean {
  switch (target.type) {
    case "node":
      return key === target.key || graph.areNeighbors(key, target.key);
    case "edge":
      return graph.hasEdge(target.key) && graph.extremities(target.key).includes(key);
    case "kind":
    case "suggested":
      return graph
        .edges(key)
        .some(
          (edge) =>
            graph.getEdgeAttribute(edge, "interactionTarget") === null &&
            edgeIn(graph, edge, target)
        );
    case "topic":
      return graph.getNodeAttribute(key, "group") === target.key;
  }
}

/** What a node is in the emphasis: the target itself (or an end of the relation), connected to it, or apart. */
export type BranchEmphasis = "none" | "focus" | "near" | "receding";

export function nodeEmphasis(
  graph: BranchGraph,
  key: string,
  target: BranchTarget | null
): BranchEmphasis {
  if (!target) return "none";
  const focus =
    target.type === "node"
      ? key === target.key
      : target.type === "edge"
        ? graph.hasEdge(target.key) && graph.extremities(target.key).includes(key)
        : false;
  if (focus) return "focus";
  return nodeIn(graph, key, target) ? "near" : "receding";
}

/**
 * The display attributes of a node this frame. With nothing emphasised every dot rests in its
 * topic hue; with something emphasised the dots that are part of it keep their hue and the others
 * step down to the boundary ink (`--border-strong`, the colour of the lines at rest), with no hue
 * at all (D6): the receding graph is one grey skeleton and the emphasis its only colour.
 */
export function branchNodeDisplay(
  graph: BranchGraph,
  key: string,
  target: BranchTarget | null,
  hidden: boolean,
  palette: GraphPalette,
  scope: string | null = null
): Partial<BranchNodeAttributes> {
  if (hidden) return { hidden: true };
  // A topic's notes view draws only that topic's notes (round 4): the rest are not on the canvas. It
  // is a SCOPE, not an emphasis (V8): a hover, a selection or a filter never brings the rest back.
  const only = scope ?? (target?.type === "topic" ? target.key : null);
  if (only !== null && graph.getNodeAttribute(key, "group") !== only) return { hidden: true };
  const attributes = graph.getNodeAttributes(key);
  const emphasis = nodeEmphasis(graph, key, target);
  const chosen = target?.type === "node" && target.key === key;
  // One colour system at a time (D6 amended, round 3): at rest and under a topic the dots wear the
  // topic's hue; while connections are emphasised the lines wear the kind's hue and every dot steps
  // to ink (the chosen note and the notes the emphasised lines reach in the primary ink).
  const connections = target !== null && target.type !== "topic";
  return {
    hidden: false,
    color:
      emphasis === "receding"
        ? palette.edge
        : connections
          ? palette.label
          : noteColour(attributes.colourIndex, palette),
    emphasised: chosen,
    zIndex: chosen ? 3 : emphasis === "receding" ? 0 : 2
  };
}

/**
 * The display attributes of a line this frame; a hit area never shows. A line rests in the
 * boundary token and takes its kind's hue only while it is part of the emphasis (hover, focus,
 * selection, a kind or the suggestions); its glyph keeps the hue at rest and steps down to the
 * quiet ink while it recedes. A directed line wears its arrowhead at rest when `arrowsAtRest` (a
 * small branch) and whenever it is emphasised; the chosen connection grows and its glyph with it.
 */
export function branchEdgeDisplay(
  graph: BranchGraph,
  key: string,
  target: BranchTarget | null,
  hidden: boolean,
  palette: GraphPalette,
  arrowsAtRest = false,
  glyphsAtRest = true,
  scope: string | null = null,
  bundle = false
): Partial<BranchEdgeAttributes> {
  if (hidden) return { hidden: true };
  // The connections between two topics are bundled at rest (round 6, G1): the canvas draws one band
  // for each pair of topics, so no single line between topics is drawn until it is emphasised (a
  // note's own, a pressed kind's, the suggestions'). Its hit area goes with it.
  if (bundle) {
    const relation = relationOf(graph, key);
    const emphasisedHere =
      target !== null && target.type !== "topic" && edgeIn(graph, relation, target);
    if (graph.getEdgeAttribute(relation, "between") && !emphasisedHere) return { hidden: true };
  }
  // In a topic's notes view only the lines between its own notes are drawn (B4), whatever else is
  // emphasised (V8): the topic's notes and the lines among them are the picture.
  const only = scope ?? (target?.type === "topic" ? target.key : null);
  if (
    only !== null &&
    !graph.extremities(key).every((end) => graph.getNodeAttribute(end, "group") === only)
  )
    return { hidden: true };
  const attributes = graph.getEdgeAttributes(key);
  // A hit area wears the canvas colour of THIS frame: the colour it was built with is the theme of
  // that moment, and after a theme change it painted 10 px bands of the old ground across the
  // new one (T233 V2: near-black bands in light on a graph built in dark).
  if (attributes.interactionTarget !== null)
    return { hidden: false, color: palette.canvas, zIndex: hitZIndex };
  const stance = attributes.stance ?? "related";
  const emphasised = target !== null && edgeIn(graph, key, target) && target.type !== "topic";
  const chosen = target?.type === "edge" && target.key === key;
  const resting = attributes.suggested ? branchSuggestionThickness : branchEdgeThickness;
  const arrow = attributes.directed && (arrowsAtRest || emphasised);
  const type: BranchEdgeAttributes["type"] = attributes.suggested ? "dashed" : "line";
  return {
    hidden: false,
    type,
    head: arrow,
    // A glyph rests only where the branch is small enough for them; an emphasised line always wears it.
    glyph: glyphsAtRest || emphasised,
    color: emphasised
      ? relationColour(stance, palette)
      : attributes.between && target === null
        ? palette.edgeBetween
        : palette.edge,
    // The glyphs are in the neutral ink at rest and take the kind's hue only on the emphasised lines.
    glyphColor: emphasised ? relationColour(stance, palette) : palette.quiet,
    glyphScale: chosen ? branchChosenGlyphScale : 1,
    size: chosen
      ? resting * branchChosenGrowth
      : emphasised
        ? resting * branchEmphasisGrowth
        : resting,
    zIndex: chosen ? 3 : emphasised ? 2 : 0
  };
}

/** An arrowhead's proportions: its length and its width, as multiples of the line's thickness (in px), within bounds. */
export const arrowHeadShape = { length: 4, width: 3, minLength: 8, maxLength: 14 } as const;

/**
 * The arrowhead at the object's end of a line, in screen pixels: its tip stands on the edge of the
 * object's dot, pointing along the line from the subject. Null when the line is too short on screen
 * to carry one beside the two dots.
 */
export function arrowHead(
  source: { x: number; y: number; size: number },
  target: { x: number; y: number; size: number },
  thickness: number
): { tip: Point; left: Point; right: Point } | null {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const length = Math.hypot(dx, dy);
  const long = Math.min(
    arrowHeadShape.maxLength,
    Math.max(arrowHeadShape.minLength, arrowHeadShape.length * thickness)
  );
  if (length - source.size - target.size < long + 2) return null;
  const ux = dx / length;
  const uy = dy / length;
  const tip = { x: target.x - ux * (target.size + 1.5), y: target.y - uy * (target.size + 1.5) };
  const baseX = tip.x - ux * long;
  const baseY = tip.y - uy * long;
  const half = Math.max(3.5, (arrowHeadShape.width * thickness) / 2);
  return {
    tip,
    left: { x: baseX - uy * half, y: baseY + ux * half },
    right: { x: baseX + uy * half, y: baseY - ux * half }
  };
}

interface Point {
  x: number;
  y: number;
}

/**
 * The stance glyphs of `components/ui/glyphs.tsx` as path data for a canvas (a 16 px grid, stroked at
 * 1.5): Path2D takes no `<circle>` or `<rect>`, so circles and rounded rectangles are arcs here.
 */
export const stanceGlyphPaths: Readonly<Record<RelationBranchStance, string>> = {
  supports: "M14 8a6 6 0 1 1-12 0a6 6 0 1 1 12 0M8 5v6M5 8h6",
  contradicts: "M1.5 8H6M4 5.5 6.5 8 4 10.5M14.5 8H10M12 5.5 9.5 8 12 10.5",
  extends: "M2.5 4v8M2.5 8h10M10 5.5l2.5 2.5-2.5 2.5",
  depends_on:
    "M4.25 5.25h2a2.75 2.75 0 0 1 0 5.5h-2a2.75 2.75 0 0 1 0-5.5zM9.75 5.25h2a2.75 2.75 0 0 1 0 5.5h-2a2.75 2.75 0 0 1 0-5.5z",
  example_of:
    "M4 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM10 8a2 2 0 1 1-4 0a2 2 0 1 1 4 0",
  related:
    "M5.75 12a1.75 1.75 0 1 1-3.5 0a1.75 1.75 0 1 1 3.5 0M13.75 4a1.75 1.75 0 1 1-3.5 0a1.75 1.75 0 1 1 3.5 0M5.25 10.75l5.5-5.5"
};

/** The glyph's disc: its radius on screen, and the shortest line that carries one. */
export const midpointGlyph = { radius: 9, glyphSize: 14, minimumLine: 52 } as const;

/**
 * Where a relation's stance glyph sits on screen: the midpoint of the visible part of the line, or
 * null when the line is too short on screen to carry it (zoomed out, or two notes side by side).
 */
export function midpointOf(
  source: { x: number; y: number; size: number },
  target: { x: number; y: number; size: number }
): { x: number; y: number } | null {
  const length = Math.hypot(target.x - source.x, target.y - source.y);
  if (length - source.size - target.size < midpointGlyph.minimumLine) return null;
  return { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 };
}

/** Path2D objects for the stance glyphs, built once per window (a canvas only). */
let glyphCache: Map<RelationBranchStance, Path2D> | null = null;
function glyphPath(stance: RelationBranchStance): Path2D {
  glyphCache ??= new Map();
  let path = glyphCache.get(stance);
  if (!path) {
    path = new Path2D(stanceGlyphPaths[stance]);
    glyphCache.set(stance, path);
  }
  return path;
}

/**
 * Draws a relation's stance glyph at the midpoint of its line, on a disc of the canvas colour, in
 * the colour it is given (its stance colour, or faded with the line). Nothing on a short line.
 */
export function drawMidpointGlyph(
  context: CanvasRenderingContext2D,
  source: { x: number; y: number; size: number },
  target: { x: number; y: number; size: number },
  stance: RelationBranchStance | null,
  colour: string,
  palette: Pick<GraphPalette, "canvas">,
  size = 1
): void {
  drawGlyphAt(context, midpointOf(source, target), stance, colour, palette, size);
}

/** Draws a stance glyph on its disc centred on `point` (nothing without a point or a stance). */
export function drawGlyphAt(
  context: CanvasRenderingContext2D,
  point: { x: number; y: number } | null,
  stance: RelationBranchStance | null,
  colour: string,
  palette: Pick<GraphPalette, "canvas">,
  size = 1
): void {
  if (!point || !stance) return;
  const glyph = midpointGlyph.glyphSize * size;
  const scale = glyph / 16;
  context.save();
  context.beginPath();
  context.arc(point.x, point.y, midpointGlyph.radius * size, 0, Math.PI * 2);
  context.fillStyle = palette.canvas;
  context.fill();
  context.translate(point.x - glyph / 2, point.y - glyph / 2);
  context.scale(scale, scale);
  context.lineWidth = 1.5;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = colour;
  context.stroke(glyphPath(stance));
  context.restore();
}

/**
 * The turn that lays a branch along the canvas's long side. The forces have no preferred
 * direction, so a chain of notes may settle upright inside a wide canvas and leave most of it
 * empty; turning the drawing so its principal axis runs across the canvas fits it larger, with
 * more room between labels. Positions are `[x0, y0, x1, y1, …]`; `previous` keeps the turn
 * continuous while the layout settles (an axis has two directions: the nearer one is kept).
 */
export function landscapeTurn(
  positions: ArrayLike<number>,
  wide: boolean,
  previous: number | null
): number {
  const count = Math.floor(positions.length / 2);
  if (count < 2) return previous ?? 0;
  let meanX = 0;
  let meanY = 0;
  for (let index = 0; index < count; index += 1) {
    meanX += positions[index * 2]!;
    meanY += positions[index * 2 + 1]!;
  }
  meanX /= count;
  meanY /= count;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let index = 0; index < count; index += 1) {
    const dx = positions[index * 2]! - meanX;
    const dy = positions[index * 2 + 1]! - meanY;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  if (xx + yy === 0) return previous ?? 0;
  // The principal axis's angle; turning by its negative lays it along x (along y on a tall canvas).
  const axis = 0.5 * Math.atan2(2 * xy, xx - yy);
  let turn = -axis + (wide ? 0 : Math.PI / 2);
  if (previous !== null) {
    while (turn - previous > Math.PI / 2) turn -= Math.PI;
    while (previous - turn > Math.PI / 2) turn += Math.PI;
  }
  return turn;
}

/** `positions` turned by `angle` around the origin (the layout's centre). */
export function turnPositions(positions: ArrayLike<number>, angle: number): Float32Array {
  const turned = new Float32Array(positions.length);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let index = 0; index + 1 < positions.length; index += 2) {
    const x = positions[index]!;
    const y = positions[index + 1]!;
    turned[index] = x * cos - y * sin;
    turned[index + 1] = x * sin + y * cos;
  }
  return turned;
}

/**
 * What a canvas built again for the same branch keeps from the one before it: a live re-read that
 * changed the answer, or a new interface language, never moves the camera, resets the layout or
 * plays the settling again.
 */
export interface BranchCarry {
  /** The branch it was drawn for (`branchCarryKey`). */
  key: string;
  /** Each note where the layout left it, in the layout's own (unturned) frame. */
  settled: ReadonlyMap<string, { x: number; y: number }>;
  turn: number | null;
  /** The custom bounding box's half side: the same camera state frames the same place. */
  radius: number;
  camera: { x: number; y: number; ratio: number; angle: number };
  /** The person moved the camera: it is no longer fitted to the notes as they settle. */
  interacted: boolean;
  /**
   * The notes the person left in place, as shifts from their gathered homes in units of the topic
   * layout (`branch-elastic.ts`): they stay where they were left across the rebuild.
   */
  pins: ReadonlyMap<string, { dx: number; dy: number }>;
}

export const branchCarryKey = (model: Pick<BranchModel, "scope">): string =>
  `${model.scope.kind}:${model.scope.id}`;

/**
 * Puts each carried note back where it was drawn and returns the layout's seeds in its own frame;
 * a note the last canvas did not draw starts at its group's seed. Without a carry the graph keeps
 * its seeds.
 */
export function carryBranchLayout(
  graph: BranchGraph,
  notes: readonly string[],
  carry: BranchCarry | null
): GraphLayoutNode[] {
  const seeds = notes.map((id) => {
    const attributes = graph.getNodeAttributes(id);
    const kept = carry?.settled.get(id);
    return {
      id,
      x: kept?.x ?? attributes.x,
      y: kept?.y ?? attributes.y,
      ...(attributes.group !== null ? { group: attributes.group } : {})
    };
  });
  if (!carry) return seeds;
  const flat = new Float32Array(seeds.length * 2);
  seeds.forEach((seed, index) => {
    flat[index * 2] = seed.x;
    flat[index * 2 + 1] = seed.y;
  });
  const drawn = carry.turn === null ? flat : turnPositions(flat, carry.turn);
  notes.forEach((id, index) => {
    graph.mergeNodeAttributes(id, { x: drawn[index * 2]!, y: drawn[index * 2 + 1]! });
  });
  return seeds;
}

/**
 * What a fit reserves on top of its margin (R6): the picture fits the frame's inner box, so on each
 * side that has a control strip it keeps the larger of the margin's half and the strip with its gap.
 * Returns only the extra, in px: the control column at the right, the view switch along the top
 * (only where there are two views).
 */
export function fitReserve(
  margin: number,
  twoViews: boolean,
  strip: { right: number; top: number },
  gap: number
): { right: number; top: number } {
  return {
    right: Math.max(0, strip.right + gap - margin / 2),
    top: twoViews ? Math.max(0, strip.top + gap - margin / 2) : 0
  };
}

/**
 * `positions` ([x0, y0, x1, y1, ...]) stretched along one axis until their extent has the shape of
 * the frame's drawing area (the frame less the stage padding), by at most `branchConfig.stretchMax`
 * (B1): a gathered small branch is as wide as the frame is, not a column in one side of it.
 */
export function shapeToFrame(
  positions: ArrayLike<number>,
  frame: { width: number; height: number }
): Float32Array {
  const stretch = frameStretch(positions, frame);
  const out = new Float32Array(positions.length);
  for (let i = 0; i + 1 < positions.length; i += 2) {
    const point = stretchPoint(stretch, positions[i]!, positions[i + 1]!);
    out[i] = point.x;
    out[i + 1] = point.y;
  }
  return out;
}

/**
 * The stretch `shapeToFrame` applies, as an affine map about the extent's centre: `x` scaled by
 * `fx`, `y` by `fy` (one of them 1). It is a function of the gathered homes, so a note pulled out of
 * the extent (the elastic branch) moves alone and never re-stretches the rest of the picture.
 */
export interface FrameStretch {
  cx: number;
  cy: number;
  fx: number;
  fy: number;
}

export function frameStretch(
  positions: ArrayLike<number>,
  frame: { width: number; height: number }
): FrameStretch {
  const count = Math.floor(positions.length / 2);
  if (count < 2) return { cx: 0, cy: 0, fx: 1, fy: 1 };
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < count; i += 1) {
    x0 = Math.min(x0, positions[i * 2]!);
    x1 = Math.max(x1, positions[i * 2]!);
    y0 = Math.min(y0, positions[i * 2 + 1]!);
    y1 = Math.max(y1, positions[i * 2 + 1]!);
  }
  const width = Math.max(1e-6, x1 - x0);
  const height = Math.max(1e-6, y1 - y0);
  const wanted = Math.max(1, frame.width - 96) / Math.max(1, frame.height - 96);
  const k = wanted / (width / height);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  if (k > 1) return { cx, cy, fx: Math.min(k, branchConfig.stretchMax), fy: 1 };
  if (k < 1) return { cx, cy, fx: 1, fy: Math.min(1 / k, branchConfig.stretchMax) };
  return { cx, cy, fx: 1, fy: 1 };
}

/** A gathered point in the frame's shape (graph space). */
export function stretchPoint(
  stretch: FrameStretch,
  x: number,
  y: number
): { x: number; y: number } {
  // The unstretched axis is passed through as it is: no rounding moves a note that does not move.
  return {
    x: stretch.fx === 1 ? x : stretch.cx + (x - stretch.cx) * stretch.fx,
    y: stretch.fy === 1 ? y : stretch.cy + (y - stretch.cy) * stretch.fy
  };
}

/** A graph-space point back in gathered space: `stretchPoint`'s inverse. */
export function unstretchPoint(
  stretch: FrameStretch,
  x: number,
  y: number
): { x: number; y: number } {
  return {
    x: stretch.fx === 1 ? x : stretch.cx + (x - stretch.cx) / stretch.fx,
    y: stretch.fy === 1 ? y : stretch.cy + (y - stretch.cy) / stretch.fy
  };
}
