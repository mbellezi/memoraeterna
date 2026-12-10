import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type Sigma from "sigma";
import { LocateFixed, Minus, PinOff, Plus } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { focusedByKeyboard, keyboardRing } from "../../../../lib/keyboard-ring";
import { useStableCallback } from "../../../../lib/stable-callback";
import { Button } from "../../../../components/ui/button";
import { ErrorState } from "../../../../components/ui/error-state";
import { connectionCountWords } from "../../../../lib/connection-words";
import { boxesOverlap, countPhrase, tableMeasure, type Segment } from "../../../../components/viz";
import { buildRenderer, createDisposer } from "../../../../components/graph/disposal";
import {
  readGraphPalette,
  topicColour,
  watchGraphPalette,
  type GraphPalette
} from "../../../../components/graph/graph-tokens";
import {
  GraphHoverIntent,
  GraphWheelMotion,
  boundedGraphWheelRatio,
  captureGraphWheelEvent,
  type GraphHoverTarget
} from "../../../../components/graph/interaction";
import { type Box, type PlacedLabel } from "../../../../components/viz/label-board";
import { watchHandKey } from "../../../../components/graph/hand-key";
import { moveEgoCursor } from "../../../../components/graph/keyboard-cursor";
import {
  drawPlacedLabel,
  graphLabelCss,
  graphLabelFocusFont,
  graphLabelFont,
  graphLabelLayout
} from "../../../../components/graph/labels";
import { KnowledgeGraphLayout } from "../../../../components/graph/layout";
import { createWorkerLayout } from "../../../../components/graph/living/client";
import type {
  LivingLayout,
  LivingLayoutFactory,
  LivingLayoutFrame
} from "../../../../components/graph/living/contract";
import { createSettledLayout } from "../../../../components/graph/living/settled-layout";
import {
  graphLayoutRadius,
  type GraphForceSettings,
  type GraphLayoutEdge,
  type GraphLayoutNode
} from "../../../../components/graph/layout-contract";
import { graphTypography, zoomCompensatedEdgeSize } from "../../../../components/graph/view-model";
import {
  branchCursorItems,
  branchEdgeDescription,
  branchNodeDescription,
  connectionCounts,
  keptCursor,
  topicLines,
  type BranchCursorItem,
  type BranchModel
} from "./branch-model";
import {
  arrowHead,
  branchEdgeDisplay,
  branchCarryKey,
  branchForces,
  branchNodeDisplay,
  buildBranchSigmaGraph,
  carryBranchLayout,
  drawGlyphAt,
  fitReserve,
  nodeEmphasis,
  noteColour,
  relationOf,
  superEdgeThickness,
  type BranchCarry,
  frameStretch,
  stretchPoint,
  unstretchPoint,
  type BranchGraph,
  type BranchTarget,
  type FrameStretch
} from "./branch-sigma";
import {
  branchPinStorage,
  displacedHomes,
  elasticInit,
  pointerVelocity,
  readBranchPins,
  shiftsOf,
  toElastic,
  toGathered,
  writeBranchPins,
  type ElasticSpace,
  type PinShift,
  type PointerSample
} from "./branch-elastic";
import { branchConfig, branchTopicsFirstAbove } from "./branch-config";
import { planNotesFit } from "./branch-fit";
import { glyphSpot } from "./glyph-spot";
import { rankedNotes } from "./branch-words";
import { pickOnlyEdgeProgram } from "./hit-program";
import {
  bandZones,
  nextBandPlan,
  planBands,
  strokeBand,
  type Band,
  type BandDot,
  type BandSession
} from "./branch-bands";
import { useFrameRefit } from "./frame-refit";
import { inkOn } from "./ink-on";
import { drawTopicHulls, topicHulls, type TopicHull } from "./branch-hulls";
import {
  grown,
  planTopicDiscs,
  shownCounts,
  topicCountCandidates,
  topicNameGap
} from "./topic-plan";
import {
  graphClusterFont,
  graphKickerFont,
  kickerTracking,
  layoutBranchLabels,
  layoutTopicLabels,
  restNamesOf,
  clusterMarks,
  rememberPlaces,
  translateLabels,
  type BranchClusterMark,
  type BranchLabelMark,
  type TopicDiscMark
} from "./branch-labels";
import {
  gatherNotes,
  layoutTopics,
  unitDisc,
  type FittedTopicDisc,
  type TopicDisc
} from "./topic-layout";

/**
 * What lays the notes out: the renderer Web Worker (`KnowledgeGraphLayout`) in the app. It hands
 * positions back as they settle and says when it failed; `kill` stops it.
 */
export type BranchLayoutFactory = (
  nodes: GraphLayoutNode[],
  edges: GraphLayoutEdge[],
  settings: GraphForceSettings,
  onPositions: (positions: Float32Array, running: boolean) => void,
  onError: () => void
) => { kill(): void };

export const workerLayout: BranchLayoutFactory = (nodes, edges, settings, onPositions, onError) =>
  new KnowledgeGraphLayout(nodes, edges, settings, false, onPositions, onError);

/** The Grafo's two views of one branch: a disc for each topic, or a dot for each note. */
export type BranchView = "topics" | "notes";

/** What the readout's kind rows filter the picture to: one kind of relation, or the suggestions. */
export type BranchFilter = { type: "kind" | "suggested"; key: string };

export interface RelationsCanvasProps {
  t: Translator;
  model: BranchModel;
  /** `graphWheelZoomSensitivity` (Settings › Advanced): how far one wheel step zooms. */
  wheelZoomSensitivity: number;
  /** A double click, or Enter on the keyboard cursor, opens a note beside the Map. */
  onOpenNote: (noteId: string) => void;
  /** A right click on a note centres the Grafo on it (F7, the owner's choice of 11-29); absent, nothing. */
  onCentreNote?: ((noteId: string) => void) | undefined;
  /** This window cannot draw WebGL: the host says so, and the table carries the connections. */
  onUnavailable: () => void;
  /** The note or relation chosen elsewhere (the table, T152); the canvas emphasises it. */
  selected?: BranchCursorItem | null;
  /** The person chose a note or a relation on the canvas, or cleared the choice. */
  onSelect?: (item: BranchCursorItem | null) => void;
  /**
   * The pointer is over a note or a relation, or left it (D8: the readout beside the canvas says
   * what it is; no card floats over the drawing).
   */
  onInspect?: (item: BranchCursorItem | null) => void;
  /** The view on screen; a zoom across the threshold asks the host for the other one. */
  view: BranchView;
  onViewChange: (view: BranchView) => void;
  /** One kind of relation, or the suggestions, emphasised (the readout's kind rows). */
  filter?: BranchFilter | null;
  /** The topic chosen: its disc in the topic view, its notes (the rest receded) in the notes view. */
  topic?: string | null;
  onSelectTopic?: (topicId: string | null) => void;
  /** The pointer is over a topic's disc, or left it. */
  onInspectTopic?: (topicId: string | null) => void;
  /** "Ver as notas deste tópico": the notes view fitted to the topic's cluster. */
  onShowTopic?: (topicId: string) => void;
  /** The way back to the topics was taken: the focus stands on the topic that was open (W1). */
  returnFocus?: { topic: string; nonce: number } | null;
  /** A label with a number in brackets (a shared title) is on screen, or no longer is. */
  onTwinsShown?: (shown: boolean) => void;
  /** How many of the bands carry a count in this frame, and how many bands there are (the key says it, round 8, J3). */
  onBandCounts?: (counts: { printed: number; total: number }) => void;
  /** A request to show one topic's notes (from the readout's button): each request has its own nonce. */
  showTopicRequest?: { topic: string; nonce: number } | null;
  /** Changes when the full window opens or closes: the camera fits the picture to the new frame, even after a move. */
  refitOn?: boolean;
  /** The layout engine; the worker unless a screen module settles it another way. */
  createLayout?: BranchLayoutFactory;
  /**
   * The elastic net a pulled note moves (F7): the living physics in its worker, started at the first
   * drag; a test or a screen module settles it on the main thread.
   */
  createElastic?: LivingLayoutFactory;
  className?: string;
}

type Failure = "layout" | "context";

/** Whether the focus came by keyboard (or cannot be told): the canvas's key hint is for the keyboard, not for a layer a click opened. */

/** A camera the person had, to give back when the full window closes. */
interface CameraSave {
  camera: { x: number; y: number; ratio: number; angle: number };
  interacted: boolean;
}

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

/**
 * The elastic net a pulled note moves (`branch-elastic.ts`), over the homes as they stood when it
 * started (`homes`, gathered space); `last` is the picture it drew last (elastic space, `count * 3`),
 * `held` the note in the hand and its target (less motion draws it there at once).
 */
interface ElasticSession {
  layout: LivingLayout;
  space: ElasticSpace;
  homes: Float32Array;
  last: Float32Array;
  held: { index: number; x: number; y: number } | null;
}

/**
 * The controls' box, in CSS pixels, that labels keep out of: the stack at the top right. The view
 * switch is not in the plot (it is on the card's header row, `BranchViewBar`).
 */
const controlsRight = { width: 48, perButton: 36, base: 12 } as const;
/** The room kept between the picture and a control, in px (R6). */
const controlGap = 8;

/** The ring that marks the chosen note: 2 px accent outside a 2 px gap of the canvas colour. */
const ringGap = 2;
const ringWidth = 2;

/** The topic view's lines and counts: stated once, named in the key. */
const topicEdgeRest = 1;

/**
 * The Map › Grafo canvas of a branch (F5 D19, design record 7.5; F6 D8 and T214). Two views of one
 * map: the TOPIC view (a disc for each topic, its area by its notes, the lines between them as thick
 * as their connections) and the NOTES view (a dot for each note in its topic's hue, gathered inside
 * its topic's disc, the lines at rest in the boundary token and in the kind's hue while emphasised,
 * an arrowhead at the object of a directed one, the kind glyph at the midpoint). A branch of more
 * notes than `branchTopicsFirstAbove` opens on topics; a zoom across the threshold, the switch at
 * the top left or "Ver as notas deste tópico" crosses between them. Labels are the LabelBoard's.
 * Pointing writes the readout beside the canvas, a click chooses, a double click opens (a note) or
 * shows the notes (a topic). The layout runs in a Web Worker and is gathered into the topics' discs
 * by `gatherNotes`; the wheel zooms by `graphWheelZoomSensitivity`; the keyboard walks the notes
 * and the relations (or the topics), Enter opens. The renderer, the worker and every listener live
 * exactly as long as the model they draw.
 */
export function RelationsCanvas({
  t,
  model,
  wheelZoomSensitivity,
  onOpenNote,
  onCentreNote,
  onUnavailable,
  selected = null,
  onSelect,
  onInspect,
  view,
  onViewChange,
  filter = null,
  topic = null,
  onSelectTopic,
  onInspectTopic,
  onShowTopic,
  returnFocus = null,
  onTwinsShown,
  onBandCounts,
  showTopicRequest = null,
  refitOn,
  createLayout = workerLayout,
  createElastic = createWorkerLayout,
  className
}: RelationsCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const api = useRef<{
    fit: () => void;
    /** The frame changed size under a camera the person had moved: fit again once it is laid out. */
    refit: () => void;
    /** The camera the person has now, to give back when the full window closes (V7). */
    save: () => CameraSave;
    /** Gives a saved camera back (a fit again when the person had not moved it). */
    restore: (saved: CameraSave) => void;
    zoom: (factor: number) => void;
    emphasise: (target: BranchTarget | null) => void;
    setSensitivity: (value: number) => void;
    setView: (view: BranchView) => void;
    setFilter: (filter: BranchFilter | null) => void;
    setTopic: (topic: string | null) => void;
    setCursorTopic: (topic: string | null) => void;
    showTopic: (topic: string) => void;
    /** Frees the notes left in place: every one (null), or one; they swing back home. */
    unpin: (id: string | null) => void;
  } | null>(null);
  // The full window opened or closed: the camera is fitted to the larger frame and given back (V7).
  useFrameRefit(refitOn, model, api);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [retry, setRetry] = useState(0);
  const [cursor, setCursor] = useState<number | null>(null);
  const [topicCursor, setTopicCursor] = useState<number | null>(null);
  // Focus is on the canvas: with no cursor yet it shows where the keys start.
  const [focused, setFocused] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // How many notes the person left in place: the control that frees them shows while there are some.
  const [pinnedCount, setPinnedCount] = useState(0);
  const openNote = useStableCallback(onOpenNote);
  const centreNote = useStableCallback((noteId: string) => onCentreNote?.(noteId));
  const unavailable = useStableCallback(onUnavailable);
  const select = useStableCallback((item: BranchCursorItem | null) => onSelect?.(item));
  const inspect = useStableCallback((item: BranchCursorItem | null) => onInspect?.(item));
  const changeView = useStableCallback((next: BranchView) => onViewChange(next));
  const selectTopic = useStableCallback((id: string | null) => onSelectTopic?.(id));
  const inspectTopic = useStableCallback((id: string | null) => onInspectTopic?.(id));
  const showTopic = useStableCallback((id: string) => onShowTopic?.(id));
  const twinsShown = useStableCallback((shown: boolean) => onTwinsShown?.(shown));
  const bandCountsShown = useStableCallback((counts: { printed: number; total: number }) =>
    onBandCounts?.(counts)
  );
  const items = useMemo(() => branchCursorItems(model), [model]);
  const counts = useMemo(() => connectionCounts(model), [model]);
  const nodesById = useMemo(() => new Map(model.nodes.map((node) => [node.id, node])), [model]);
  const edgesById = useMemo(() => new Map(model.edges.map((edge) => [edge.id, edge])), [model]);
  // The topics, the biggest first: the topic view's keyboard walks them in this order.
  const topicsBySize = useMemo(
    () => [...model.groups].sort((a, b) => b.notes - a.notes || (a.id < b.id ? -1 : 1)),
    [model]
  );
  const hasTopics = model.groups.length >= 2;
  const sensitivity = useRef(wheelZoomSensitivity);
  // A model read again for the same branch rebuilds the canvas where the last one left off.
  const carry = useRef<BranchCarry | null>(null);
  const cursorItem = useRef<BranchCursorItem | null>(null);
  const drilled = hasTopics && view === "notes" && topic !== null && topic !== undefined;
  const drillGroup = drilled ? model.groups.find((group) => group.id === topic) : undefined;
  const drillChip = drillGroup
    ? t("mapRelations.drill.chip", {
        values: {
          topic: drillGroup.legendLabel,
          notes: countPhrase(t, "notes", drillGroup.notes)
        }
      })
    : null;
  const latest = useRef({ view, filter, topic, drillChip });
  // Written before the build effect below reads it (layout effects run in the order declared).
  useLayoutEffect(() => {
    latest.current = { view, filter, topic, drillChip };
  });
  const titleOf = (id: string) => nodesById.get(id)?.title ?? "";
  // What a screen reader hears of the picture: what is drawn, connections and suggestions apart (V8c).
  const canvasLabel = (() => {
    if (drillGroup) {
      const inside = (id: string) => nodesById.get(id)?.groupId === drillGroup.id;
      const own = model.edges.filter((edge) => inside(edge.a) && inside(edge.b));
      const suggestedOwn = own.filter((edge) => edge.suggested).length;
      return t("mapRelations.canvas.labelTopic", {
        values: {
          topic: drillGroup.legendLabel,
          notes: countPhrase(t, "notes", drillGroup.notes),
          connections: connectionCountWords(t, own.length - suggestedOwn, suggestedOwn)
        }
      });
    }
    const suggested = model.edges.filter((edge) => edge.suggested).length;
    const base = t("mapRelations.canvas.label", {
      values: {
        scope: model.scopeTitle,
        notes: countPhrase(t, "notes", model.nodes.length),
        connections: connectionCountWords(t, model.edges.length - suggested, suggested)
      }
    });
    // Between topics the lines are bundled in the notes view (G1): said to a screen reader too.
    return hasTopics && view === "notes" && model.edges.length > branchConfig.glyphsAtRestMax
      ? `${base} ${t("mapRelations.canvas.bundled")}`
      : base;
  })();

  const describe = (item: BranchCursorItem): string => {
    if (item.type === "node") {
      const node = nodesById.get(item.id);
      return node
        ? branchNodeDescription(model, node, counts.get(node.id) ?? { decided: 0, suggested: 0 }, t)
        : "";
    }
    const edge = edgesById.get(item.id);
    return edge ? branchEdgeDescription(edge, titleOf, t) : "";
  };
  const describeTopic = (id: string): string => {
    const group = model.groups.find((entry) => entry.id === id);
    return group
      ? t("mapRelations.topic.description", {
          values: { topic: group.title, notes: group.notes }
        })
      : "";
  };

  useLayoutEffect(() => {
    // The next canvas starts at this sensitivity; the one on screen takes it now.
    sensitivity.current = wheelZoomSensitivity;
    api.current?.setSensitivity(wheelZoomSensitivity);
  }, [wheelZoomSensitivity]);

  // A choice made in the table is emphasised here, and described, without moving the camera.
  useLayoutEffect(() => {
    api.current?.emphasise(selected ? { type: selected.type, key: selected.id } : null);
  }, [selected]);
  useLayoutEffect(() => api.current?.setView(view), [view]);
  // The lens clears the choice on Esc (one handler for the whole lens, V7): the keyboard cursor that
  // stood on it stands on nothing then.
  useLayoutEffect(() => {
    if (selected === null && cursorItem.current !== null) {
      cursorItem.current = null;
      setCursor(null);
    }
  }, [selected]);
  useLayoutEffect(() => api.current?.setFilter(filter), [filter]);
  useLayoutEffect(() => api.current?.setTopic(topic), [topic]);
  useLayoutEffect(() => {
    if (showTopicRequest) api.current?.showTopic(showTopicRequest.topic);
  }, [showTopicRequest]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const disposer = createDisposer();
    let released = false;
    let built = false;
    let capture: (() => BranchCarry) | null = null;
    const carried = carry.current?.key === branchCarryKey(model) ? carry.current : null;
    carry.current = null;
    setFailure(null);
    // A canvas built again has no pointer over anything: the readout is not left on what the last one pointed at.
    inspect(null);
    inspectTopic(null);
    // The cursor stays on what it named while it is still drawn.
    const kept = carried ? keptCursor(items, cursorItem.current) : null;
    cursorItem.current = kept === null ? null : items[kept]!;
    setCursor(kept);
    void initialize().catch(() => {
      disposer.dispose();
      if (released) return;
      if (built) setFailure("layout");
      else unavailable();
    });
    return () => {
      released = true;
      try {
        carry.current = capture?.() ?? null;
      } catch {
        carry.current = null;
      }
      api.current = null;
      disposer.dispose();
    };

    async function initialize() {
      const [{ default: SigmaConstructor }, programs] = await Promise.all([
        import("sigma"),
        import("../../../../components/graph/programs")
      ]);
      if (disposer.disposed || !container) return;
      let palette: GraphPalette = readGraphPalette(container);
      const graph: BranchGraph = buildBranchSigmaGraph(model, palette);
      let cameraRatio = 1;
      let currentView: BranchView = hasTopics ? latest.current.view : "notes";
      // What the pointer is over wins over what was chosen, then a kind filter, then a topic's notes.
      let hovered: BranchTarget | null = null;
      let chosen: BranchTarget | null = null;
      let filterTarget: BranchTarget | null = latest.current.filter;
      let topicId: string | null = latest.current.topic;
      let hoveredTopic: string | null = null;
      // The topic under the keyboard cursor: marked like a hovered one.
      let cursorTopic: string | null = null;
      const effective = (): BranchTarget | null =>
        hovered ??
        chosen ??
        filterTarget ??
        (topicId !== null && currentView === "notes" ? { type: "topic", key: topicId } : null);
      // One topic's notes view is a scope: only its notes and the lines among them are on the canvas.
      const drillScope = () => (topicId !== null && currentView === "notes" ? topicId : null);
      // Above the small-graph limit the notes view bundles the connections between topics at rest
      // (round 6, G1): one band for each pair of topics, under the dots; the single lines are drawn
      // only on emphasis, and while one is active the bands are not drawn at all.
      const bundled = hasTopics && model.edges.length > branchConfig.glyphsAtRestMax;
      const bundleNow = () => bundled && currentView === "notes" && drillScope() === null;
      const arrowsAtRest = model.nodes.length <= branchTopicsFirstAbove;
      const rankScore = new Map(
        rankedNotes(model).map(({ node }, index, all) => [node.id, all.length - index] as const)
      );
      // At this size a glyph rests only where a line is emphasised, like the arrowheads (item 7).
      const glyphsAtRest = model.edges.length <= branchConfig.glyphsAtRestMax;
      const reducedMotion =
        typeof window.matchMedia === "function" && window.matchMedia(reducedMotionQuery).matches;
      // The boxes a kind glyph keeps off (FULLW I3): the notes' labels, the topics' names and the
      // bands' counts as `drawLabels` last placed them. The glyphs are drawn by Sigma before the
      // labels of the same frame, so they follow the last placement; a change in it draws them once more.
      let glyphBlockers: readonly Box[] = [];
      let glyphBlockersKey = "";
      const renderer: Sigma = buildRenderer(
        container,
        disposer,
        () =>
          new SigmaConstructor(graph, container, {
            allowInvalidContainer: true,
            nodeProgramClasses: { circle: programs.GraphNodeProgram },
            nodeHoverProgramClasses: { circle: programs.GraphNodeProgram },
            edgeProgramClasses: {
              line: programs.GraphEdgeProgram,
              dashed: programs.GraphDashedEdgeProgram,
              // The hit areas: picked, never painted (a band over a topic's hull read as a stroke).
              hit: pickOnlyEdgeProgram(programs.GraphEdgeProgram)
            },
            enableEdgeEvents: true,
            renderEdgeLabels: true,
            // The LabelBoard names the notes and the topics (`drawLabels`); Sigma's own grid is off,
            // and its hover layer draws nothing over the dot (the readout says what it is).
            renderLabels: false,
            zIndex: true,
            defaultDrawNodeHover: () => undefined,
            // The edge-label layer carries each relation's stance glyph at its midpoint.
            defaultDrawEdgeLabel: (context, edge, source, target) => {
              const data = edge as {
                glyphColor?: string;
                glyphScale?: number;
                glyph?: boolean;
                key?: string;
              };
              if (currentView === "topics" || !data.key || !graph.hasEdge(data.key)) return;
              if (data.glyph === false) return;
              const attributes = graph.getEdgeAttributes(data.key);
              if (attributes.interactionTarget !== null) return;
              drawGlyphAt(
                context,
                glyphSpot(source, target, glyphBlockers, data.glyphScale ?? 1),
                attributes.stance,
                data.glyphColor ?? palette.stance[attributes.stance ?? "related"],
                palette,
                data.glyphScale ?? 1
              );
            },
            ...graphTypography,
            labelRenderedSizeThreshold: 3,
            stagePadding: 48,
            minCameraRatio: 0.08,
            maxCameraRatio: 8,
            minEdgeThickness: 1.2,
            enableCameraRotation: false,
            itemSizesReference: "screen",
            hideEdgesOnMove: false,
            hideLabelsOnMove: false,
            nodeReducer: (node, attributes) => ({
              ...attributes,
              ...branchNodeDisplay(
                graph,
                node,
                effective(),
                currentView === "topics",
                palette,
                drillScope()
              )
            }),
            edgeReducer: (edge, attributes) => {
              const display = branchEdgeDisplay(
                graph,
                edge,
                effective(),
                currentView === "topics",
                palette,
                arrowsAtRest,
                glyphsAtRest,
                drillScope(),
                bundleNow()
              );
              return {
                ...attributes,
                ...display,
                size: zoomCompensatedEdgeSize(cameraRatio, display.size ?? attributes.size)
              };
            }
          })
      );
      built = true;
      // The bands' own canvas, behind everything Sigma draws: the bands run under the lines and the dots.
      const bandCanvas = document.createElement("canvas");
      bandCanvas.setAttribute("aria-hidden", "true");
      bandCanvas.setAttribute("data-branch-bands", "");
      bandCanvas.style.cssText = "position:absolute;inset:0;pointer-events:none;";
      container.insertBefore(bandCanvas, container.firstChild);
      disposer.add(() => bandCanvas.remove());
      const contextLost = () => {
        if (!disposer.disposed) setFailure("context");
      };
      const glLayers = ["edges", "nodes", "hoverNodes"].flatMap((id) => {
        const layer = renderer.getCanvases()[id];
        return layer ? [layer] : [];
      });
      for (const layer of glLayers) layer.addEventListener("webglcontextlost", contextLost);
      disposer.add(() => {
        for (const layer of glLayers) layer.removeEventListener("webglcontextlost", contextLost);
      });

      // The topics as geometry: one layout for the branch (the same at any frame size), fitted to the frame.
      const unitDiscs: TopicDisc[] = layoutTopics(
        model.groups.map((group) => ({ id: group.id, notes: group.notes })),
        model.superEdges.map((edge) => ({ a: edge.a, b: edge.b, weight: edge.weight }))
      );
      const groupById = new Map(model.groups.map((group) => [group.id, group]));
      // The lines the topic view draws: the drawn relations between the notes drawn, narrowed by a
      // kind or the suggestions (V1, V10), counted once per filter.
      const restLines = topicLines(model, null);
      let linesFor = "";
      let currentLines = restLines;
      const lines = () => {
        const target = filterTarget;
        const key = target === null ? "" : `${target.type}:${target.key}`;
        if (key !== linesFor) {
          currentLines =
            target === null
              ? restLines
              : topicLines(model, {
                  type: target.type === "suggested" ? "suggested" : "kind",
                  key: target.key
                });
          linesFor = key;
        }
        return currentLines;
      };
      // A line's number and weight: its connections, or, on a dashed line of suggestions only, its
      // suggestions (T233 round 4, Q4 item 4: a branch of suggestions only had lines with no number
      // although the key promised "os números estão em Tópicos").
      const lineWeight = (line: { count: number; suggested: number }) =>
        line.count > 0 ? line.count : line.suggested;
      let fittedFor = "";
      // The topic view's counts and names as last placed, with what they were placed for.
      let topicFrame: {
        key: string;
        counts: ReturnType<typeof shownCounts>;
        result: ReturnType<typeof layoutTopicLabels>;
      } | null = null;
      let fitted: FittedTopicDisc[] = [];
      let showCounts = true;
      const topicDiscs = (): FittedTopicDisc[] => {
        const { width, height } = renderer.getDimensions();
        const key = `${width}x${height}`;
        if (key !== fittedFor) {
          // The largest discs at which every name has a clean place (round 4, item 6).
          const plan = planTopicDiscs({
            unit: unitDiscs,
            size: { width, height },
            links: restLines
              .filter((line) => lineWeight(line) > 0)
              .map((line) => ({ a: line.a, b: line.b, weight: lineWeight(line) })),
            measure: tableMeasure,
            locale: t.locale,
            text: topicName,
            zones: controlZones(),
            fit: {
              maxShare: branchConfig.disc.maxShare,
              minPx: branchConfig.disc.minPx,
              pad: branchConfig.topicsPadding
            }
          });
          fitted = plan.discs;
          showCounts = plan.counts;
          fittedFor = key;
        }
        return fitted;
      };
      /** A topic's name alone: what a crowded notes view falls back to. */
      const bareName = (id: string): string => groupById.get(id)?.legendLabel ?? "";
      /** A disc's name with its count: "Prática de recuperação · 96 notas". */
      const topicName = (id: string): string =>
        t("mapRelations.phrase.pair", {
          values: {
            first: groupById.get(id)?.legendLabel ?? "",
            second: countPhrase(t, "notes", groupById.get(id)?.notes ?? 0)
          }
        });
      const topicAt = (x: number, y: number): string | null => {
        let found: string | null = null;
        let nearest = Infinity;
        for (const disc of topicDiscs()) {
          const distance = Math.hypot(x - disc.x, y - disc.y);
          if (distance <= disc.r + 3 && distance < nearest) {
            nearest = distance;
            found = disc.id;
          }
        }
        return found;
      };
      const controlZones = () => {
        const { width } = renderer.getDimensions();
        // The control that frees the notes left in place stands under the others while there are some.
        const stack = (hasTopics ? 4 : 3) + (currentView === "notes" && pins.size > 0 ? 1 : 0);
        return [
          {
            x0: width - controlsRight.width,
            y0: 0,
            x1: width,
            y1: controlsRight.base + stack * controlsRight.perButton
          }
        ];
      };

      // The labels: after each frame the board places what there is room for, over the dots.
      const labelLayer = renderer.getCanvases().labels;
      let places: ReturnType<typeof rememberPlaces> | null = null;
      // The topics' names, placed once for a camera, a layout and a frame: a hover, a choice or a
      // toggle changes none of those, so none re-plans a name (round 6, W7).
      let layoutTicks = 0;
      let namesAll = false;
      let bandSession: BandSession | null = null;
      let namesPlan: { key: string; placed: PlacedLabel[]; clusters: BranchClusterMark[] } | null =
        null;
      // Notes that share a title are numbered by their ids, once, so a number means the same note in
      // every state ("Ano 3 (2)", never "Ano 3" in one state and "(2)" in another).
      let twinsWere = false;
      const twinOf = new Map<string, number>();
      {
        const byTitle = new Map<string, string[]>();
        for (const node of model.nodes) {
          const same = byTitle.get(node.title);
          if (same) same.push(node.id);
          else byTitle.set(node.title, [node.id]);
        }
        for (const ids of byTitle.values())
          if (ids.length > 1) [...ids].sort().forEach((id, index) => twinOf.set(id, index));
      }
      // The names are placed when the camera settles (D): while it moves they follow their marks by
      // the marks' own movement and the board does not run. `session` is the last settled frame.
      let cameraMovedAt = Number.NEGATIVE_INFINITY;
      let session: {
        key: string;
        placed: ReturnType<typeof layoutBranchLabels>["placed"];
        at: Map<string, { x: number; y: number }>;
      } | null = null;
      let settleTimer: ReturnType<typeof setTimeout> | null = null;
      disposer.add(() => {
        if (settleTimer !== null) clearTimeout(settleTimer);
      });
      const moving = () => performance.now() - cameraMovedAt < branchConfig.settleMs;
      /** A topic disc's area: its tint; a group with no colour is the soft ground. */
      /** The topic view's disc edge, in px: wide enough to read as the disc's boundary. */
      const topicDiscEdge = 1.5;
      const discFill = (colourIndex: number | null) =>
        colourIndex === null ? palette.canvas : topicColour(palette, colourIndex);
      const drawTopicsView = (context: CanvasRenderingContext2D) => {
        const { width, height } = renderer.getDimensions();
        const discs = topicDiscs();
        const emphasisId = hoveredTopic ?? cursorTopic ?? topicId;
        const byId = new Map(discs.map((disc) => [disc.id, disc]));
        // The lines: as thick as the connections between the two topics (the key says it).
        const drawn = lines();
        const heaviestLink = Math.max(1, ...drawn.map(lineWeight));
        for (const link of drawn) {
          const a = byId.get(link.a);
          const b = byId.get(link.b);
          if (!a || !b) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const length = Math.hypot(dx, dy) || 1;
          const thickness = superEdgeThickness(lineWeight(link), heaviestLink);
          const touches = emphasisId !== null && (link.a === emphasisId || link.b === emphasisId);
          context.beginPath();
          context.moveTo(a.x + (dx / length) * a.r, a.y + (dy / length) * a.r);
          context.lineTo(b.x - (dx / length) * b.r, b.y - (dy / length) * b.r);
          context.lineCap = "butt";
          context.lineWidth = touches ? thickness + 1 : Math.max(topicEdgeRest, thickness);
          context.strokeStyle = palette.edge;
          // A line of suggestions only is dashed, like every suggestion (V10).
          context.setLineDash(link.dashed ? [...branchConfig.topicDash] : []);
          context.stroke();
          context.setLineDash([]);
        }
        // The discs: the topic's area in its tint, edged in the boundary ink (`--border-strong`, 3:1 on
        // the canvas in both themes; T233 round 4, Q4 item 4: a dark tint alone did not show where a
        // disc ends); what does not take part steps down to the plain ground with the same edge.
        for (const disc of discs) {
          const group = groupById.get(disc.id);
          const receding = emphasisId !== null && disc.id !== emphasisId;
          context.beginPath();
          context.arc(disc.x, disc.y, disc.r, 0, Math.PI * 2);
          context.fillStyle = receding ? palette.canvas : discFill(group?.colourIndex ?? null);
          context.fill();
          context.lineWidth = topicDiscEdge;
          context.strokeStyle = palette.edge;
          context.stroke();
          if (topicId === disc.id) {
            context.lineWidth = ringWidth;
            context.strokeStyle = palette.accent;
            context.beginPath();
            context.arc(disc.x, disc.y, disc.r + ringGap + ringWidth / 2, 0, Math.PI * 2);
            context.stroke();
          }
        }
        // The counts and the names are a function of the discs (the frame), the lines (the filter), the
        // disc emphasised and the control zones; they are placed once for each of those, not for each
        // frame the canvas draws (the performance track): a hover that changes nothing here costs nothing.
        const frameKey = `${fittedFor}|${linesFor}|${emphasisId ?? ""}|${showCounts}|${latest.current.drillChip ?? ""}`;
        if (topicFrame?.key !== frameKey) {
          // The count of a line, at its midpoint, when the gap between the discs holds it. At rest only
          // the eight thickest lines carry theirs; a disc chosen or pointed at shows all of its own (C3).
          const candidates = topicCountCandidates(
            discs,
            drawn
              .filter((line) => lineWeight(line) > 0)
              .map((line) => ({ a: line.a, b: line.b, weight: lineWeight(line) })),
            tableMeasure,
            t.locale
          );
          // The names keep clear of the counts the plan counted on (those at rest); a chosen disc's
          // own counts are drawn only where they touch no name, so a hover never moves a name.
          const restCounts = showCounts ? shownCounts(candidates, null) : [];
          const marks: TopicDiscMark[] = discs.map((disc) => ({
            id: disc.id,
            text: topicName(disc.id),
            x: disc.x,
            y: disc.y,
            r: disc.r
          }));
          topicFrame = {
            key: frameKey,
            counts: showCounts ? shownCounts(candidates, emphasisId) : [],
            result: layoutTopicLabels({
              width,
              height,
              locale: t.locale,
              measure: tableMeasure,
              discs: marks,
              focus: emphasisId,
              zones: [
                ...controlZones(),
                ...restCounts.map((count) => grown(count.box, topicNameGap))
              ]
            })
          };
        }
        const { counts, result } = topicFrame;
        for (const [, leader] of result.leaders) {
          context.beginPath();
          context.moveTo(leader.x1, leader.y1);
          context.lineTo(leader.x2, leader.y2);
          context.lineWidth = 1;
          context.strokeStyle = palette.label;
          context.stroke();
        }
        for (const label of result.placed) {
          const quiet = emphasisId !== null && label.id !== emphasisId;
          if (label.anchorName === "inside") {
            // A name inside its disc has no plate: it is set in the ink that reads on the fill (C1).
            const disc = byId.get(label.id);
            const receding = emphasisId !== null && label.id !== emphasisId;
            const fill = receding
              ? palette.canvas
              : discFill(groupById.get(label.id)?.colourIndex ?? null);
            context.font = graphLabelCss(graphClusterFont);
            context.textAlign = "center";
            context.textBaseline = "middle";
            context.fillStyle = inkOn(fill, palette.canvas, palette.label);
            label.text.lines.forEach((line, index) => {
              context.fillText(
                line.runs.map((run) => run.text).join(""),
                label.textX,
                label.top + index * label.text.lineHeight + label.text.lineHeight / 2
              );
            });
            void disc;
            continue;
          }
          drawPlacedLabel(
            context,
            label,
            quiet ? palette.quiet : palette.label,
            palette,
            graphClusterFont
          );
        }
        // The counts last, none under a name (C1).
        context.font = `500 12px ${graphTypography.labelFont}`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        for (const count of counts) {
          if (
            result.placed.some((label) =>
              boxesOverlap(label.box, grown(count.box, topicNameGap - 1), 0)
            )
          )
            continue;
          context.beginPath();
          context.roundRect(
            count.box.x0 + 2,
            count.box.y0 + 2,
            count.box.x1 - count.box.x0 - 4,
            18,
            4
          );
          context.fillStyle = palette.canvas;
          context.fill();
          context.fillStyle = palette.label;
          context.fillText(count.text, count.x, count.y);
        }
      };
      const drawArrowHeads = (context: CanvasRenderingContext2D) => {
        graph.forEachEdge((key, attributes, from, to) => {
          if (attributes.interactionTarget !== null) return;
          // The reducer's own attributes ride on the display data (`head` is one of them).
          const line = renderer.getEdgeDisplayData(key) as
            (ReturnType<Sigma["getEdgeDisplayData"]> & { head?: boolean }) | undefined;
          const a = renderer.getNodeDisplayData(from);
          const b = renderer.getNodeDisplayData(to);
          if (!line || line.hidden || !line.head || !a || !b || a.hidden || b.hidden) return;
          const start = renderer.framedGraphToViewport(a);
          const end = renderer.framedGraphToViewport(b);
          const head = arrowHead(
            { ...start, size: renderer.scaleSize(a.size) },
            { ...end, size: renderer.scaleSize(b.size) },
            line.size
          );
          if (!head) return;
          context.beginPath();
          context.moveTo(head.tip.x, head.tip.y);
          context.lineTo(head.left.x, head.left.y);
          context.lineTo(head.right.x, head.right.y);
          context.closePath();
          context.fillStyle = line.color;
          context.fill();
        });
      };
      let countsReported = "";
      /** The bands of this frame at rest: none while anything is emphasised, or in another view. */
      const planBandsNow = (marks: readonly BranchLabelMark[], names: readonly Box[]): Band[] => {
        if (!bundleNow() || effective() !== null) return [];
        const { width, height } = renderer.getDimensions();
        const dots = new Map<string, BandDot[]>();
        for (const mark of marks) {
          if (mark.group === null || mark.group === undefined) continue;
          const list = dots.get(mark.group) ?? [];
          list.push({ x: mark.x, y: mark.y, r: mark.r });
          dots.set(mark.group, list);
        }
        return planBands({
          clusters: [...dots].map(([id, list]) => ({ id, dots: list })),
          lines: restLines,
          locale: t.locale,
          measure: tableMeasure,
          obstacles: [...controlZones(), ...names],
          names,
          frame: { width, height }
        });
      };
      /**
       * Draws the topics' tinted hulls (option B: a topic is an AREA) and the bands on their own
       * canvas, under everything Sigma draws (empty lists clear it).
       */
      const drawBands = (bands: readonly Band[], hulls: readonly TopicHull[] = []) => {
        const context = bandCanvas.getContext("2d");
        if (!context) return;
        const { width, height } = renderer.getDimensions();
        const ratioPx = window.devicePixelRatio || 1;
        if (
          bandCanvas.width !== Math.round(width * ratioPx) ||
          bandCanvas.height !== Math.round(height * ratioPx)
        ) {
          bandCanvas.width = Math.round(width * ratioPx);
          bandCanvas.height = Math.round(height * ratioPx);
          bandCanvas.style.width = `${width}px`;
          bandCanvas.style.height = `${height}px`;
        }
        context.setTransform(ratioPx, 0, 0, ratioPx, 0, 0);
        context.clearRect(0, 0, width, height);
        drawTopicHulls(
          context,
          hulls,
          (colourIndex) => topicColour(palette, colourIndex),
          palette.areaEdge
        );
        context.lineCap = "butt";
        context.strokeStyle = palette.edgeBetween;
        for (const band of bands)
          strokeBand(context, band, { width, height }, branchConfig.topicDash);
        context.setLineDash([]);
      };
      /** A topic's name in the kicker style: capitals, tracked, on its plate (B2). */
      const drawKicker = (
        context: CanvasRenderingContext2D,
        label: Parameters<typeof drawPlacedLabel>[1]
      ) => {
        const { box } = label;
        context.beginPath();
        context.roundRect(
          box.x0,
          box.y0,
          box.x1 - box.x0,
          box.y1 - box.y0,
          graphLabelLayout.plateRadius
        );
        context.fillStyle = palette.canvas;
        context.fill();
        context.font = graphLabelCss(graphKickerFont);
        context.letterSpacing = `${kickerTracking}px`;
        context.textAlign =
          label.align === "start" ? "left" : label.align === "end" ? "right" : "center";
        context.textBaseline = "middle";
        context.fillStyle = palette.label;
        label.text.lines.forEach((line, index) => {
          context.fillText(
            line.runs.map((run) => run.text).join(""),
            label.textX + (label.align === "middle" ? kickerTracking / 2 : 0),
            label.top + index * label.text.lineHeight + label.text.lineHeight / 2
          );
        });
        context.letterSpacing = "0px";
      };
      const drawLabels = () => {
        const context = labelLayer?.getContext("2d");
        if (!context) return;
        // A hidden canvas (a note opened from the Grafo) places nothing: a plan made for its empty
        // frame would be remembered and move the names when the Grafo is shown again.
        if (container.clientWidth === 0 || container.clientHeight === 0) return;
        if (currentView === "topics") {
          drawBands([]);
          drawTopicsView(context);
          return;
        }
        // The net came to rest since the last plan: the names and the bands are planned once for it.
        if (elasticMoved && !moving()) {
          elasticMoved = false;
          layoutTicks += 1;
        }
        const { width, height } = renderer.getDimensions();
        const target = effective();
        const marks: BranchLabelMark[] = [];
        const emphasis = new Map<string, ReturnType<typeof nodeEmphasis>>();
        graph.forEachNode((key, attributes) => {
          const display = renderer.getNodeDisplayData(key);
          if (!display || display.hidden) return;
          const point = renderer.framedGraphToViewport(display);
          const state = nodeEmphasis(graph, key, target);
          emphasis.set(key, state);
          const node = nodesById.get(key);
          marks.push({
            id: key,
            text: node?.title ?? attributes.label,
            x: point.x,
            y: point.y,
            r: renderer.scaleSize(display.size),
            // The order of the overview's "Notas mais ligadas" (H5): the first of the list are named first.
            weight: rankScore.get(key) ?? 0,
            ...(node?.groupId ? { topic: groupById.get(node.groupId)?.title ?? "" } : {}),
            focus: state === "focus",
            near: state === "near",
            end: target?.type === "edge" && state === "focus",
            group: node?.groupId ?? null,
            ...(twinOf.has(key) ? { twin: twinOf.get(key)! } : {}),
            // Under a topic only its notes are named: the rest recede to ink and lose their names.
            quiet: target?.type === "topic" && state === "receding"
          });
        });
        const at = new Map(marks.map((mark) => [mark.id, { x: mark.x, y: mark.y }]));
        // Each topic's name beside its medoid note (round 4): the note with the least total
        // distance to its topic's other notes, so the name is at a note of its own topic.
        let clusters: BranchClusterMark[] = [];
        if (gathers) {
          // The name carries its count, as the topic view's disc does (T233 round 3: a dense
          // cluster read as a blob with no size): "PRÁTICA DE RECUPERAÇÃO · 27 NOTAS".
          clusters = clusterMarks(marks, { width, height }, (group) =>
            topicName(group).toLocaleUpperCase(t.locale)
          ).filter(() => target?.type !== "topic");
          for (const cluster of clusters)
            at.set(`cluster:${cluster.id}`, { x: cluster.x, y: cluster.y });
        }
        // What a name must not lie over: the chosen connection, and the lines of a branch small
        // enough to keep clear of (B1: a name is not put on a bundle where free room is beside the dot).
        const lines: Segment[] = [];
        const softLines: Segment[] = [];
        if (model.edges.length <= branchConfig.edgeObstacleMax)
          graph.forEachEdge((edgeKey, attributes, from, to) => {
            if (attributes.interactionTarget !== null) return;
            const a = at.get(from);
            const b = at.get(to);
            if (a && b) softLines.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
          });
        if (chosen?.type === "edge" && graph.hasEdge(chosen.key)) {
          const [from, to] = graph.extremities(chosen.key);
          const a = at.get(from);
          const b = at.get(to);
          if (a && b) lines.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
        }
        // The bands and their counts at rest, planned from the dots and the names as they stand
        // (the names are those of the last settled plan while the camera moves).
        const nameBoxes = namesPlan?.placed.map((label) => label.box) ?? [];
        // The bands are planned like the names (M7): once for each frame, layout, camera and what is
        // drawn with them; while the camera moves the last plan follows its clusters.
        let bands: Band[] = [];
        if (bundleNow() && effective() === null) {
          const middles = new Map<string, { x: number; y: number }>();
          const sums = new Map<string, { x: number; y: number; n: number }>();
          for (const mark of marks) {
            if (mark.group === null || mark.group === undefined) continue;
            const sum = sums.get(mark.group) ?? { x: 0, y: 0, n: 0 };
            sums.set(mark.group, { x: sum.x + mark.x, y: sum.y + mark.y, n: sum.n + 1 });
          }
          for (const [group, sum] of sums)
            middles.set(group, { x: sum.x / sum.n, y: sum.y / sum.n });
          const cameraAt = camera.getState();
          const bandsKey = `${width}x${height}|${layoutTicks}|${cameraAt.x.toFixed(5)}|${cameraAt.y.toFixed(5)}|${cameraAt.ratio.toFixed(5)}|${marks.length}|${namesPlan?.key ?? ""}`;
          const next = nextBandPlan(bandSession, bandsKey, moving(), middles, () =>
            planBandsNow(marks, nameBoxes)
          );
          bandSession = next.session;
          bands = next.bands;
          if (next.session.key !== bandsKey) {
            // Carried, not planned: the settled camera is planned once, after this quiet.
            if (settleTimer !== null) clearTimeout(settleTimer);
            settleTimer = setTimeout(() => {
              settleTimer = null;
              renderer.scheduleRefresh();
            }, branchConfig.settleMs + 20);
          }
        }
        // Each topic's area: a tinted hull around its dots, redrawn with the camera (option B).
        const hulls = gathers
          ? topicHulls(marks, (group) => groupById.get(group)?.colourIndex)
          : [];
        drawBands(bands, hulls);
        if (bands.length > 0) {
          const printed = bands.filter((band) => band.countLabel).length;
          const countsKey = `${printed}/${bands.length}`;
          if (countsKey !== countsReported) {
            countsReported = countsKey;
            bandCountsShown({ printed, total: bands.length });
          }
        }
        const countBoxes = bands.flatMap((band) => (band.countLabel ? [band.countLabel.box] : []));
        const key = `${target?.type ?? ""}:${target?.key ?? ""}|${width}x${height}|${model.nodes.length}|${bands.length}|${namesAll ? "all" : ""}`;
        let placed: ReturnType<typeof layoutBranchLabels>["placed"];
        if (session !== null && session.key === key && moving()) {
          // The camera is moving: each name follows its mark, the board is not run.
          const moved = new Map<string, { dx: number; dy: number }>();
          for (const [id, was] of session.at) {
            const now = at.get(id);
            if (now) moved.set(id, { dx: now.x - was.x, dy: now.y - was.y });
          }
          placed = translateLabels(session.placed, moved);
          if (settleTimer !== null) clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            settleTimer = null;
            renderer.scheduleRefresh();
          }, branchConfig.settleMs + 20);
        } else {
          const shown = marks.filter((mark) => mark.text !== "");
          const cameraNow = camera.getState();
          const namesKey = `${width}x${height}|${layoutTicks}|${cameraNow.x.toFixed(5)}|${cameraNow.y.toFixed(5)}|${cameraNow.ratio.toFixed(5)}|${clusters.length}|${shown.length}`;
          if (namesPlan === null || namesPlan.key !== namesKey) {
            const nameFrame = {
              width,
              height,
              locale: t.locale,
              measure: tableMeasure,
              zones: controlZones(),
              // A name keeps off the connections at rest where it can (T233 V2).
              softLines
            };
            // A name that found no place with its count is placed again without it (T233 round 3):
            // in a crowded frame the name comes first; the key still says the count.
            const rest = restNamesOf(nameFrame, shown, clusters, (id) =>
              bareName(id).toLocaleUpperCase(t.locale)
            );
            clusters = rest.clusters;
            namesPlan = { key: namesKey, placed: rest.placed, clusters };
          } else clusters = namesPlan.clusters;
          const result = layoutBranchLabels({
            width,
            height,
            twinLabel: (title, number) =>
              t("mapRelations.label.twin", { values: { title, number } }),
            locale: t.locale,
            measure: tableMeasure,
            marks: shown,
            clusters,
            names: namesPlan.placed,
            fixed: countBoxes,
            zones: [...controlZones(), ...bandZones(bands)],
            lines,
            softLines,
            previous: places,
            all: namesAll
          });
          places = rememberPlaces(result.placed);
          placed = result.placed;
          session = { key, placed: result.placed, at };
        }
        // A kind glyph is not drawn on a label's box nor on a topic's name (FULLW I3): it moves along
        // its line to a free point or goes. A different placement draws the glyphs once more.
        glyphBlockers = [...placed.map((label) => label.box), ...countBoxes];
        const blockersKey = glyphBlockers
          .map(
            (box) =>
              `${Math.round(box.x0)},${Math.round(box.y0)},${Math.round(box.x1)},${Math.round(box.y1)}`
          )
          .join(";");
        if (blockersKey !== glyphBlockersKey) {
          glyphBlockersKey = blockersKey;
          renderer.scheduleRefresh();
        }
        // Say whether a number in brackets is on screen (the key explains it then, R7).
        const twinsNow = placed.some(
          (label) => !label.id.startsWith("cluster:") && (twinOf.get(label.id) ?? 0) > 0
        );
        if (twinsNow !== twinsWere) {
          twinsWere = twinsNow;
          twinsShown(twinsNow);
        }
        // The arrowheads of the directed lines this frame draws them for, at the object's end.
        drawArrowHeads(context);
        // A note left in place wears a quiet ring in the names' ink, under the chosen note's (F7).
        if (pins.size > 0) {
          const { gap, width: stroke } = branchConfig.elastic.pinRing;
          context.save();
          for (const mark of marks) {
            if (!pins.has(mark.id)) continue;
            context.lineWidth = gap + stroke;
            context.strokeStyle = palette.canvas;
            context.beginPath();
            context.arc(mark.x, mark.y, mark.r + (gap + stroke) / 2, 0, Math.PI * 2);
            context.stroke();
            context.lineWidth = stroke;
            context.strokeStyle = palette.label;
            context.beginPath();
            context.arc(mark.x, mark.y, mark.r + gap + stroke / 2, 0, Math.PI * 2);
            context.stroke();
          }
          context.restore();
        }
        // The chosen note wears the focus ring (design §4.3): accent, with a gap of the canvas.
        const chosenMark =
          chosen?.type === "node" ? marks.find((mark) => mark.id === chosen!.key) : undefined;
        if (chosenMark) {
          context.save();
          context.lineWidth = ringGap + ringWidth;
          context.strokeStyle = palette.canvas;
          context.beginPath();
          context.arc(
            chosenMark.x,
            chosenMark.y,
            chosenMark.r + (ringGap + ringWidth) / 2,
            0,
            Math.PI * 2
          );
          context.stroke();
          context.lineWidth = ringWidth;
          context.strokeStyle = palette.accent;
          context.beginPath();
          context.arc(
            chosenMark.x,
            chosenMark.y,
            chosenMark.r + ringGap + ringWidth / 2,
            0,
            Math.PI * 2
          );
          context.stroke();
          context.restore();
        }
        // The counts of the bands, in the topic view's count style: a plate in the canvas colour, the number.
        context.font = `500 12px ${graphTypography.labelFont}`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        for (const band of bands) {
          if (!band.countLabel) continue;
          const { box, text, at } = band.countLabel;
          context.beginPath();
          context.roundRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0, 4);
          context.fillStyle = palette.canvas;
          context.fill();
          context.fillStyle = palette.label;
          context.fillText(text, at.x, at.y);
        }
        for (const label of placed) {
          if (
            !label.id.startsWith("cluster:") &&
            label.leader &&
            Math.hypot(label.leader.x2 - label.leader.x1, label.leader.y2 - label.leader.y1) >=
              branchConfig.rankedLeaderMin
          ) {
            // A leading note of the ranked list named a few rings out is led back to its dot (H5).
            context.beginPath();
            context.moveTo(label.leader.x1, label.leader.y1);
            context.lineTo(label.leader.x2, label.leader.y2);
            context.lineWidth = 1;
            context.strokeStyle = palette.label;
            context.stroke();
          }
          if (label.id.startsWith("cluster:")) {
            if (label.leader) {
              context.beginPath();
              context.moveTo(label.leader.x1, label.leader.y1);
              context.lineTo(label.leader.x2, label.leader.y2);
              context.lineWidth = 1;
              // The leader is in its topic's colour (G2) while the topics' colours are the picture's.
              const topicIndex = groupById.get(label.id.slice("cluster:".length))?.colourIndex;
              context.strokeStyle =
                target === null && topicIndex !== undefined
                  ? noteColour(topicIndex, palette)
                  : palette.label;
              context.stroke();
            }
            drawKicker(context, label);
            continue;
          }
          const state = emphasis.get(label.id) ?? "none";
          drawPlacedLabel(
            context,
            label,
            state === "receding" ? palette.quiet : palette.label,
            palette,
            state === "focus" ? graphLabelFocusFont : graphLabelFont
          );
        }
      };
      renderer.on("afterRender", drawLabels);
      // Shift held names every note on screen (the owner's request of 2026-11-30); released, the
      // names are the frame's own again. A window that loses the focus lets the key go.
      const onShift = (event: KeyboardEvent) => {
        if (event.key !== "Shift") return;
        const held = event.type === "keydown";
        if (held === namesAll || container.clientWidth === 0) return;
        namesAll = held;
        renderer.scheduleRefresh();
      };
      const onWindowBlur = () => {
        if (!namesAll) return;
        namesAll = false;
        renderer.scheduleRefresh();
      };
      window.addEventListener("keydown", onShift);
      window.addEventListener("keyup", onShift);
      window.addEventListener("blur", onWindowBlur);
      disposer.add(() => {
        window.removeEventListener("keydown", onShift);
        window.removeEventListener("keyup", onShift);
        window.removeEventListener("blur", onWindowBlur);
      });

      const radius =
        carried?.radius ?? graphLayoutRadius(graph.order, branchForces.linkDistance) * 1.4;
      // One unit of the topic layout, in graph space: the discs fill about nine tenths of the box.
      const unit = radius * 0.9;
      const gathers = hasTopics;
      renderer.setCustomBBox({ x: [-radius, radius], y: [-radius, radius] });
      const camera = renderer.getCamera();
      let interacted = carried?.interacted ?? false;
      let fitRatio = 1;
      let fitting = false;
      const switchView = (next: BranchView) => {
        if (next === currentView || (next === "topics" && !hasTopics)) return;
        currentView = next;
        hovered = null;
        hoveredTopic = null;
        cursorTopic = null;
        inspect(null);
        inspectTopic(null);
        if (next === "notes") {
          interacted = false;
          scheduleFit();
        }
        renderer.refresh();
        changeView(next);
      };
      camera.on("updated", ({ ratio }) => {
        cameraRatio = ratio;
        cameraMovedAt = performance.now();
        // Zooming out of the notes past the threshold is the topic view; the wheel and the zoom-in
        // button cross the other way (`onWheel`, `zoom`).
        if (
          currentView === "notes" &&
          hasTopics &&
          interacted &&
          !fitting &&
          ratio > fitRatio * branchConfig.crossOut
        )
          switchView("topics");
        renderer.scheduleRefresh();
      });

      if (carried) camera.setState(carried.camera);
      let fitFrame: number | null = null;
      disposer.add(() => {
        if (fitFrame !== null) cancelAnimationFrame(fitFrame);
      });
      /** Fits the camera to `ids` (the notes of the branch, or of one topic): they take the frame less its margins. */
      // The notes' places, stretched to the frame's proportions (B1): derived from the gathered
      // places and the frame's size at the moment of the fit, so the picture is a function of both
      // and not of when the layout happened to settle.
      let gathered: ArrayLike<number> | null = null;
      let shapedFor = "";
      // The stretch of the gathered homes to this frame (`shapeToFrame`'s), applied to every place
      // drawn: a note pulled out of the picture never re-stretches the rest of it.
      let stretch: FrameStretch | null = null;
      // The notes the person left in place (F7): shifts from their gathered homes, kept with the
      // branch (the carry within a session, `localStorage` between openings).
      const pinStorage = branchPinStorage();
      const drawnNotes = new Set(model.nodes.map((node) => node.id));
      let pins = new Map<string, PinShift>(
        [...(carried?.pins ?? readBranchPins(pinStorage, branchCarryKey(model)))].filter(([id]) =>
          drawnNotes.has(id)
        )
      );
      // The elastic net the person pulls (`ElasticSession`), started at the first drag.
      let elastic: ElasticSession | null = null;
      // A frame of the net moved the picture since its names and bands were last planned.
      let elasticMoved = false;
      /** A press on a note: a click until it travels `dragPx`, a drag after. */
      let press: {
        index: number;
        from: { x: number; y: number };
        drag: {
          session: ElasticSession;
          start: { x: number; y: number };
          note: { x: number; y: number };
          samples: PointerSample[];
        } | null;
      } | null = null;
      // The hand (Space held, `hand-key.ts`): presses pan the picture and touch no note, relation or
      // topic. `handPress` is the press that began under it, to the next press.
      let hand = false;
      let handPress = false;
      const underHand = () => hand || handPress;
      // A drag's own click and double click choose and open nothing.
      let swallowClick = false;
      let dragEndedAt = Number.NEGATIVE_INFINITY;
      /** Writes every note's place to the graph: the net's frame while it runs, else home plus shift. */
      const drawNotes = () => {
        if (gathered === null || stretch === null) return;
        const frame = stretch;
        const session = elastic;
        const resting = session ? null : displacedHomes(gathered, notes, pins, unit);
        graph.updateEachNodeAttributes(
          (id, attributes) => {
            const position = index.get(id);
            if (position === undefined) return attributes;
            let gx: number;
            let gy: number;
            if (session) {
              const held = session.held?.index === position ? session.held : null;
              const at = toGathered(
                session.space,
                held ? held.x : session.last[position * 3]!,
                held ? held.y : session.last[position * 3 + 1]!
              );
              gx = at.x;
              gy = at.y;
            } else {
              gx = resting![position * 2]!;
              gy = resting![position * 2 + 1]!;
            }
            const point = stretchPoint(frame, gx, gy);
            attributes.x = point.x;
            attributes.y = point.y;
            return attributes;
          },
          { attributes: ["x", "y"] }
        );
      };
      const dropElastic = () => {
        const session = elastic;
        elastic = null;
        if (!session) return;
        session.layout.kill();
        // Where its last frame left the notes is kept, even when the net had not come to rest.
        writeBranchPins(pinStorage, branchCarryKey(model), pins);
      };
      disposer.add(dropElastic);
      const reshape = () => {
        if (gathered === null) return;
        const { width, height } = renderer.getDimensions();
        const key = `${width}x${height}`;
        if (key === shapedFor) return;
        shapedFor = key;
        stretch = frameStretch(gathered, { width, height });
        drawNotes();
      };
      const fitTo = (ids: readonly string[], margin = 96, withDots = false, withNames = false) => {
        reshape();
        renderer.refresh();
        // A topic's notes fit with their own dots inside the margin: no disc crosses the frame.
        if (withDots)
          for (const id of ids) {
            const display = renderer.getNodeDisplayData(id);
            if (display)
              margin = Math.max(
                margin,
                branchConfig.topicFitMargin * 2 + 2 * renderer.scaleSize(display.size)
              );
          }
        const cameraState = camera.getState();
        const points = ids.map((id) =>
          renderer.graphToViewport(graph.getNodeAttributes(id), { cameraState })
        );
        if (!points.length) return;
        const xs = points.map((point) => point.x);
        const ys = points.map((point) => point.y);
        const [left, right, top, bottom] = [
          Math.min(...xs),
          Math.max(...xs),
          Math.min(...ys),
          Math.max(...ys)
        ];
        const center = renderer.viewportToFramedGraph(
          { x: (left + right) / 2, y: (top + bottom) / 2 },
          { cameraState }
        );
        const { width, height } = renderer.getDimensions();
        // The picture fits the frame's inner box (R6): the frame less its margin and the control
        // column at the right. The view switch is on the card's header row, outside the plot (T233
        // round 5), so the top is the plot's own. The notes' extent is centred in that box, not in
        // the frame, so no dot or name stands under a control.
        // Each side keeps the larger of the margin's half and the control strip and its gap: only
        // what the margin does not already clear is reserved on top of it.
        const { right: reserveRight, top: reserveTop } = fitReserve(
          margin,
          false,
          { right: controlsRight.width, top: 0 },
          controlGap
        );
        let scale = Math.min(
          (width - margin - reserveRight) / Math.max(1, right - left),
          (height - margin - reserveTop) / Math.max(1, bottom - top)
        );
        let boxCentre = { x: width / 2 - reserveRight / 2, y: height / 2 + reserveTop / 2 };
        if (withNames) {
          // The whole branch with its topics named: the dots fit the frame less the room the names
          // need (round 6, G2), the first reserve at which every name holds every rule.
          const plan = planNotesFit({
            points: ids.map((id, position) => {
              const display = renderer.getNodeDisplayData(id);
              return {
                id,
                x: points[position]!.x,
                y: points[position]!.y,
                r: display ? renderer.scaleSize(display.size) : 0,
                group: (graph.getNodeAttribute(id, "group") as string | null) ?? null
              };
            }),
            frame: { width, height },
            base: {
              left: margin / 2,
              right: margin / 2 + reserveRight,
              top: margin / 2 + reserveTop,
              bottom: margin / 2
            },
            textOf: (group) => topicName(group).toLocaleUpperCase(t.locale),
            locale: t.locale,
            measure: tableMeasure,
            zones: controlZones()
          });
          scale = plan.scale;
          boxCentre = plan.to;
        }
        const ratio = Math.max(0.08, Math.min(8, camera.ratio / (scale || 2)));
        const state = { ...cameraState, ...center, ratio };
        const here = renderer.viewportToFramedGraph(
          { x: width / 2, y: height / 2 },
          { cameraState: state }
        );
        const there = renderer.viewportToFramedGraph(boxCentre, { cameraState: state });
        fitting = true;
        camera.setState({
          ...center,
          x: center.x + (here.x - there.x),
          y: center.y + (here.y - there.y),
          ratio
        });
        fitting = false;
        // A fit is a new picture, not a little movement of the last: the names are placed afresh, so
        // the picture a fit leaves is the same however the frames before it went.
        places = null;
        session = null;
      };
      const allNotes = graph.nodes();
      const fit = () => {
        // A hidden canvas has no frame to fit to: its camera waits as it was until it is shown.
        if (container.clientWidth === 0 || container.clientHeight === 0) return;
        fitTo(allNotes, 96, false, hasTopics);
        fitRatio = camera.ratio;
        // Q4 item 2: at this scale two dots of one topic stand at least the larger's diameter and
        // 2 px apart; where the spread was too tight, the notes are gathered again at the distance
        // the scale needs (the hulls grow) and fitted again: a fixed point of at most three passes.
        if (settledPositions === null || !atRest || apartPasses >= 3) return;
        const state = camera.getState();
        const origin = renderer.graphToViewport({ x: 0, y: 0 }, { cameraState: state });
        const step = renderer.graphToViewport({ x: 1, y: 0 }, { cameraState: state });
        const perUnit = Math.hypot(step.x - origin.x, step.y - origin.y);
        let widest = 0;
        for (const id of allNotes) {
          const display = renderer.getNodeDisplayData(id);
          if (display) widest = Math.max(widest, renderer.scaleSize(display.size));
        }
        if (!(perUnit > 0) || widest === 0) return;
        const need = (2 * (widest + branchConfig.dotDrawnExtra) + branchConfig.dotGapPx) / perUnit;
        if (need <= apart * 1.0001) return;
        apart = need * 1.03;
        apartPasses += 1;
        place(settledPositions);
      };
      const scheduleFit = () => {
        if (!interacted && fitFrame === null)
          fitFrame = requestAnimationFrame(() => {
            fitFrame = null;
            if (!interacted && currentView === "notes") fit();
          });
      };

      // The wheel zooms around the pointer, as far as the person's sensitivity says; over the topic
      // view a step in is the way to the notes.
      let wheelMotion = new GraphWheelMotion(sensitivity.current);
      let wheelFrame: number | null = null;
      let wheelAnchor = { x: 0, y: 0 };
      disposer.add(() => {
        if (wheelFrame !== null) cancelAnimationFrame(wheelFrame);
        wheelMotion.cancel();
      });
      const stepWheel = (now: number) => {
        wheelFrame = null;
        const minimum = 0.08;
        const maximum = 8;
        const delta = wheelMotion.advance(now, { ratio: camera.ratio, minimum, maximum });
        if (delta !== 0) {
          const ratio = boundedGraphWheelRatio(camera.ratio, delta, minimum, maximum);
          if (ratio !== camera.ratio)
            camera.setState(renderer.getViewportZoomedState(wheelAnchor, ratio));
        }
        if (wheelMotion.active) wheelFrame = requestAnimationFrame(stepWheel);
      };
      const onWheel = (event: WheelEvent) => {
        captureGraphWheelEvent(event);
        if (event.deltaY === 0) return;
        if (currentView === "topics") {
          // A step in leaves the topics for the notes; a step out has nowhere to go.
          if (event.deltaY < 0) switchView("notes");
          return;
        }
        interacted = true;
        hoverIntent.clear();
        const bounds = container.getBoundingClientRect();
        wheelAnchor = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        wheelMotion.push(event, performance.now());
        if (wheelFrame === null) wheelFrame = requestAnimationFrame(stepWheel);
      };
      container.addEventListener("wheel", onWheel, { capture: true, passive: false });
      disposer.add(() => container.removeEventListener("wheel", onWheel, { capture: true }));

      // Pointing writes the readout after a short dwell (no card, no second timer).
      const hoverIntent = new GraphHoverIntent((next: GraphHoverTarget | null) => {
        hovered = next ? { type: next.type, key: next.key } : null;
        inspect(next ? { type: next.type, id: next.key } : null);
        renderer.scheduleRefresh();
      });
      disposer.add(() => hoverIntent.dispose());
      renderer.on("enterNode", ({ node, event }) => {
        if (!hand) hoverIntent.enter({ type: "node", key: node, x: event.x, y: event.y });
      });
      renderer.on("leaveNode", ({ node }) => hoverIntent.leave("node", node));
      renderer.on("enterEdge", ({ edge, event }) => {
        if (hand) return;
        hoverIntent.enter({ type: "edge", key: relationOf(graph, edge), x: event.x, y: event.y });
      });
      renderer.on("leaveEdge", ({ edge }) => hoverIntent.leave("edge", relationOf(graph, edge)));
      renderer.getMouseCaptor().on("mousemove", (event) => hoverIntent.move(event));
      renderer.getMouseCaptor().on("mouseleave", () => hoverIntent.clear());
      // A click chooses a note (the readout and the table follow); a double click opens it.
      renderer.on("clickNode", ({ node, event }) => {
        if (underHand()) return;
        if (swallowClick) {
          swallowClick = false;
          return;
        }
        // Option-click frees a note left in place (F7); it chooses nothing.
        if ((event.original as MouseEvent).altKey && pins.has(node)) {
          unpin(node);
          return;
        }
        const item: BranchCursorItem = { type: "node", id: node };
        chosen = { type: "node", key: node };
        renderer.scheduleRefresh();
        cursorItem.current = item;
        select(item);
        setAnnouncement(describe(item));
      });
      renderer.on("doubleClickNode", ({ node, event }) => {
        event.preventSigmaDefault();
        if (underHand()) return;
        // A click right after a drag is counted with the drag's own: it opens nothing.
        if (performance.now() - dragEndedAt < branchConfig.elastic.afterDragMs) return;
        openNote(node);
      });
      renderer.on("doubleClickStage", ({ event }) => {
        if (performance.now() - dragEndedAt < branchConfig.elastic.afterDragMs)
          event.preventSigmaDefault();
      });
      // A right click on a note centres the Grafo on it, the menu of the page left closed.
      renderer.on("rightClickNode", ({ node, event }) => {
        event.preventSigmaDefault();
        event.original.preventDefault();
        if (underHand()) return;
        hoverIntent.clear();
        centreNote(node);
      });
      renderer.on("clickEdge", ({ edge }) => {
        if (underHand()) return;
        hoverIntent.clear();
        const relation = relationOf(graph, edge);
        const item: BranchCursorItem = { type: "edge", id: relation };
        chosen = { type: "edge", key: relation };
        renderer.scheduleRefresh();
        cursorItem.current = item;
        select(item);
        setAnnouncement(describe(item));
      });
      renderer.on("clickStage", () => {
        if (underHand()) return;
        if (swallowClick) {
          swallowClick = false;
          return;
        }
        hoverIntent.clear();
        if (chosen === null) return;
        chosen = null;
        cursorItem.current = null;
        setCursor(null);
        renderer.scheduleRefresh();
        select(null);
      });
      renderer.on("downStage", () => {
        swallowClick = false;
        press = null;
        interacted = true;
        hoverIntent.clear();
      });

      // The topic view's pointer: hover writes the readout, a click chooses, a double click shows the notes.
      const local = (event: MouseEvent) => {
        const bounds = container.getBoundingClientRect();
        return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      };
      const onTopicMove = (event: MouseEvent) => {
        if (currentView !== "topics" || hand) return;
        const at = local(event);
        const found = topicAt(at.x, at.y);
        container.style.cursor = found ? "pointer" : "";
        if (found === hoveredTopic) return;
        hoveredTopic = found;
        inspectTopic(found);
        renderer.scheduleRefresh();
      };
      const onTopicLeave = () => {
        if (hoveredTopic === null) return;
        hoveredTopic = null;
        inspectTopic(null);
        container.style.cursor = "";
        renderer.scheduleRefresh();
      };
      const onTopicClick = (event: MouseEvent) => {
        if (currentView !== "topics" || underHand()) return;
        const at = local(event);
        const found = topicAt(at.x, at.y);
        topicId = found;
        selectTopic(found);
        if (found) setAnnouncement(describeTopic(found));
        renderer.scheduleRefresh();
      };
      const onTopicDouble = (event: MouseEvent) => {
        if (currentView !== "topics" || underHand()) return;
        const at = local(event);
        const found = topicAt(at.x, at.y);
        if (found) showTopic(found);
      };
      container.addEventListener("mousemove", onTopicMove);
      container.addEventListener("mouseleave", onTopicLeave);
      container.addEventListener("click", onTopicClick);
      container.addEventListener("dblclick", onTopicDouble);
      disposer.add(() => {
        container.removeEventListener("mousemove", onTopicMove);
        container.removeEventListener("mouseleave", onTopicLeave);
        container.removeEventListener("click", onTopicClick);
        container.removeEventListener("dblclick", onTopicDouble);
      });
      // Space held: the cursor is a hand, what was hovered lets go, and each press pans (Sigma's own
      // drag of the stage, as no note is pressed under the hand).
      const onHandDown = () => {
        handPress = hand;
        if (hand) container.style.cursor = "grabbing";
      };
      const onHandUp = () => {
        if (hand) container.style.cursor = "grab";
      };
      // In the capture phase: before Sigma's own handlers read the press.
      container.addEventListener("mousedown", onHandDown, true);
      window.addEventListener("mouseup", onHandUp);
      const stopHand = watchHandKey(container, (held) => {
        hand = held;
        if (held) {
          hoverIntent.clear();
          onTopicLeave();
        }
        if (!press?.drag) container.style.cursor = held ? "grab" : "";
      });
      disposer.add(() => {
        stopHand();
        container.removeEventListener("mousedown", onHandDown, true);
        window.removeEventListener("mouseup", onHandUp);
      });

      // The frame the picture was last fitted to: a hidden canvas (a note opened beside the Map, a
      // spine) has none, and one shown again at the size it had keeps its picture and camera.
      let frameSize = "";
      const resizeObserver = new ResizeObserver(() => {
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (width === 0 || height === 0) return;
        const size = `${width}x${height}`;
        if (size === frameSize) {
          // Drawn again as it was: a render while hidden shrank the canvas, and the browser may have
          // dropped its pixels. Nothing is placed or fitted again.
          renderer.refresh();
          return;
        }
        frameSize = size;
        renderer.resize();
        fittedFor = "";
        // A new size is a new fit (A3), unless the person has moved the camera.
        if (currentView === "notes") respace();
        renderer.scheduleRefresh();
      });
      disposer.add(() => resizeObserver.disconnect());
      resizeObserver.observe(container);
      disposer.add(
        watchGraphPalette(container, (next) => {
          // A theme change repaints with the new colours; nothing is built again.
          palette = next;
          renderer.refresh();
        })
      );

      const notes = graph.nodes();
      const index = new Map(notes.map((id, position) => [id, position]));
      let turn: number | null = carried?.turn ?? null;
      const seeds = carryBranchLayout(graph, notes, carried);
      let settledPositions: ArrayLike<number> | null = null;
      // Where the notes stand: gathered into their topics' discs when the branch has topics (the
      // same map as the topic view), else turned along the frame's long side.
      // A branch of one topic (or none) is one disc: its notes, lone ones too, stand together in the
      // middle of the frame and not as a knot with stray dots flung to its corners (T233 round 4, Q4).
      const oneDisc: TopicDisc[] = [{ id: "", x: 0, y: 0, r: unitDisc.max }];
      const lone = new Set(model.nodes.filter((node) => node.degree === 0).map((node) => node.id));
      // The least distance between two notes of one topic, in graph space: set from the fit's scale
      // so that no two dots overlap on the screen at rest (Q4 item 2), and the passes it took.
      let apart = 0;
      let apartPasses = 0;
      // Only the settled layout sets the distance: the frames of the settling never do, so the picture
      // at rest does not depend on how the settling's frames fell.
      let atRest = carried !== null;
      const place = (settled: ArrayLike<number>) => {
        settledPositions = settled;
        const positions: ArrayLike<number> = gatherNotes({
          ids: notes,
          groupOf: gathers ? (id) => graph.getNodeAttribute(id, "group") : () => "",
          positions: settled,
          discs: gathers ? unitDiscs : oneDisc,
          unit,
          apart,
          isolated: (id) => lone.has(id)
        });
        turn = null;
        // New homes: the net (if any) goes, and the next drag starts one over them; each note left
        // in place keeps its shift from its own home.
        dropElastic();
        // The layout takes the frame's shape (B1), at the frame's size when the camera is fitted.
        gathered = positions;
        shapedFor = "";
        layoutTicks += 1;
        reshape();
        cameraMovedAt = performance.now();
        scheduleFit();
      };
      /**
       * A new frame is a new fit and a new spacing (Q4 item 2): the distance between the dots is set
       * again from nothing for this frame, so a picture is a function of its frame and not of the
       * frames before it (the full window opened and closed gives back the same picture).
       */
      const respace = () => {
        if (interacted || settledPositions === null || apart === 0) {
          scheduleFit();
          return;
        }
        apart = 0;
        apartPasses = 0;
        place(settledPositions);
      };
      capture = () => ({
        key: branchCarryKey(model),
        settled: new Map(
          notes.map((id, position) => [
            id,
            settledPositions
              ? { x: settledPositions[position * 2]!, y: settledPositions[position * 2 + 1]! }
              : { x: seeds[position]!.x, y: seeds[position]!.y }
          ])
        ),
        turn,
        radius,
        camera: camera.getState(),
        interacted,
        pins: new Map(pins)
      });
      if (carried) {
        const flat = new Float32Array(seeds.length * 2);
        seeds.forEach((seed, position) => {
          flat[position * 2] = seed.x;
          flat[position * 2 + 1] = seed.y;
        });
        place(flat);
      }
      const layout = createLayout(
        seeds,
        model.edges
          .filter((edge) => index.has(edge.a) && index.has(edge.b))
          .map((edge) => ({ source: edge.a, target: edge.b, weight: edge.suggested ? 0.6 : 1 })),
        branchForces,
        (settled, running) => {
          // Someone who prefers less motion sees the settled graph, never the settling.
          if (reducedMotion && running) return;
          atRest = !running;
          place(settled);
        },
        () => {
          if (!released) setFailure("layout");
        }
      );
      disposer.add(() => layout.kill());

      // The elastic branch (F7, the owner's request of 2026-12-10): a note pulled with the pointer
      // moves the finished picture as an elastic net (`branch-elastic.ts`); it stays where it is left.
      const elasticEdges = model.edges.filter((edge) => index.has(edge.a) && index.has(edge.b));
      const scopeKey = branchCarryKey(model);
      setPinnedCount(pins.size);
      /** Px of the fit per gathered unit: the net runs in about a pixel a unit, as the physics was tuned. */
      const elasticScale = () => {
        const cameraState = camera.getState();
        const origin = renderer.graphToViewport({ x: 0, y: 0 }, { cameraState });
        const step = renderer.graphToViewport({ x: 1, y: 0 }, { cameraState });
        const perGraphUnit =
          Math.hypot(step.x - origin.x, step.y - origin.y) * (cameraState.ratio / fitRatio);
        const scale = perGraphUnit * (stretch ? Math.sqrt(stretch.fx * stretch.fy) : 1);
        return Number.isFinite(scale) && scale > 0 ? scale : 1;
      };
      const noteTitle = (position: number) => nodesById.get(notes[position] ?? "")?.title ?? "";
      /** Notes freed while a frame that still holds them pinned may be on its way. */
      const freeing = new Set<number>();
      const onElasticFrame = (session: ElasticSession, frame: LivingLayoutFrame) => {
        if (elastic !== session || disposer.disposed) return;
        let moved = 0;
        const last = session.last;
        for (let i = 0; i < frame.positions.length; i += 1)
          moved = Math.max(moved, Math.abs(frame.positions[i]! - last[i]!));
        last.set(frame.positions);
        const pinnedNow = Array.from(frame.pinned);
        for (const position of [...freeing])
          if (!pinnedNow.includes(position)) freeing.delete(position);
        const next = shiftsOf({
          ids: notes,
          positions: frame.positions,
          homes: session.homes,
          pinned: pinnedNow.filter((position) => !freeing.has(position)),
          space: session.space
        });
        const added = [...next.keys()].filter((id) => !pins.has(id));
        const countChanged = next.size !== pins.size;
        pins = next;
        if (countChanged) setPinnedCount(pins.size);
        if (added.length === 1)
          setAnnouncement(
            t("mapRelations.elastic.pinned", { values: { note: noteTitle(index.get(added[0]!)!) } })
          );
        drawNotes();
        if (moved > branchConfig.elastic.stillPx) {
          // The picture moves: names and bands follow their marks and are planned once it is still.
          cameraMovedAt = performance.now();
          if (!elasticMoved) {
            elasticMoved = true;
            layoutTicks += 1;
          }
        }
        if (!frame.running) {
          writeBranchPins(pinStorage, scopeKey, pins);
          layoutTicks += 1;
        }
        renderer.scheduleRefresh();
      };
      /** The net over the homes as they stand, started at the first drag; null before the notes are placed. */
      const ensureElastic = () => {
        if (elastic) return elastic;
        if (gathered === null || stretch === null) return null;
        const homes = Float32Array.from(gathered);
        const space: ElasticSpace = { scale: elasticScale(), unit };
        const drawn = displacedHomes(homes, notes, pins, unit);
        const last = new Float32Array(notes.length * 3);
        notes.forEach((_, position) => {
          last[position * 3] = drawn[position * 2]! * space.scale;
          last[position * 3 + 1] = drawn[position * 2 + 1]! * space.scale;
        });
        let session: ElasticSession | null = null;
        // Someone who prefers less motion: the same net, settled at once, never swinging.
        const factory = reducedMotion ? createSettledLayout : createElastic;
        const layout = factory(
          elasticInit({ ids: notes, homes, edges: elasticEdges, pins, space }),
          (frame) => {
            if (session) onElasticFrame(session, frame);
          },
          () => {
            // The net failed: the picture stays as it was drawn, and the next drag tries again.
            if (!session || elastic !== session) return;
            elastic = null;
            drawNotes();
            renderer.scheduleRefresh();
          }
        );
        freeing.clear();
        session = {
          layout,
          space,
          homes,
          last,
          held: null
        };
        elastic = session;
        return session;
      };
      /** The pointer (viewport px) in the net's space: through the camera, the frame's stretch and the scale. */
      const pointerAt = (session: ElasticSession, point: { x: number; y: number }) => {
        const inGraph = renderer.viewportToGraph(point);
        const inGathered = stretch ? unstretchPoint(stretch, inGraph.x, inGraph.y) : inGraph;
        return toElastic(session.space, inGathered.x, inGathered.y);
      };
      const startDrag = (current: NonNullable<typeof press>, point: { x: number; y: number }) => {
        const session = ensureElastic();
        if (!session) return false;
        const note = {
          x: session.last[current.index * 3]!,
          y: session.last[current.index * 3 + 1]!
        };
        const start = pointerAt(session, point);
        current.drag = { session, start, note, samples: [{ t: performance.now(), ...start }] };
        hoverIntent.suspend();
        container.style.cursor = "grabbing";
        if (reducedMotion) session.held = { index: current.index, ...note };
        // Taken where it is drawn: the first frame of the drag is the picture before it.
        session.layout.grab(current.index, note.x, note.y, 0);
        return true;
      };
      const moveDrag = (current: NonNullable<typeof press>, point: { x: number; y: number }) => {
        const drag = current.drag!;
        const at = pointerAt(drag.session, point);
        const now = performance.now();
        drag.samples.push({ t: now, ...at });
        while (
          drag.samples.length > 2 &&
          now - drag.samples[0]!.t > branchConfig.elastic.throwWindowMs * 2
        )
          drag.samples.shift();
        const x = drag.note.x + at.x - drag.start.x;
        const y = drag.note.y + at.y - drag.start.y;
        if (reducedMotion) drag.session.held = { index: current.index, x, y };
        drag.session.layout.drag(current.index, x, y, 0);
      };
      const endDrag = () => {
        const current = press;
        press = null;
        if (!current?.drag) return;
        swallowClick = true;
        dragEndedAt = performance.now();
        container.style.cursor = "";
        hoverIntent.resume();
        const { session } = current.drag;
        if (elastic !== session) return;
        const target = session.held;
        if (target) {
          // Less motion: the note is left where it is drawn, at once (the hand catches up first).
          for (let step = 0; step < 24; step += 1) {
            const at = session.last;
            if (
              Math.hypot(at[target.index * 3]! - target.x, at[target.index * 3 + 1]! - target.y) <
              0.5
            )
              break;
            session.layout.drag(target.index, target.x, target.y, 0);
          }
          session.held = null;
          session.layout.release(current.index, { x: 0, y: 0, z: 0 }, true);
          return;
        }
        const velocity = pointerVelocity(current.drag.samples, performance.now());
        session.layout.release(current.index, { x: velocity.x, y: velocity.y, z: 0 }, true);
      };
      renderer.on("downNode", ({ node, event }) => {
        swallowClick = false;
        press = null;
        const original = event.original as MouseEvent;
        const position = index.get(node);
        // Under the hand a pressed note is the stage: the press pans.
        if (hand) return;
        if (currentView !== "notes" || original.button !== 0 || original.altKey) return;
        if (position !== undefined)
          press = { index: position, from: { x: event.x, y: event.y }, drag: null };
      });
      renderer.getMouseCaptor().on("mousemovebody", (event) => {
        const current = press;
        if (!current) return;
        // A pressed note never pans the camera: the press is a click or a drag.
        event.preventSigmaDefault();
        if (!current.drag) {
          if (
            Math.hypot(event.x - current.from.x, event.y - current.from.y) <
            branchConfig.elastic.dragPx
          )
            return;
          if (!startDrag(current, event)) {
            press = null;
            return;
          }
        } else if (elastic !== current.drag.session) {
          // The homes changed under the drag (a new frame's spacing): the note is drawn there.
          press = null;
          container.style.cursor = "";
          hoverIntent.resume();
          return;
        }
        moveDrag(current, event);
      });
      renderer.getMouseCaptor().on("mouseup", endDrag);
      // A window that loses the pointer lets the note go where it is.
      window.addEventListener("blur", endDrag);
      disposer.add(() => window.removeEventListener("blur", endDrag));
      /** Frees the notes left in place (all, or one): they swing back home and the net settles. */
      const unpin = (id: string | null) => {
        const freed = id === null ? [...pins.keys()] : pins.has(id) ? [id] : [];
        if (freed.length === 0) return;
        const positions = freed.map((note) => index.get(note)!);
        // The net over the homes with the freed notes still pinned in it (started now if none runs):
        // a note's home is its seed, never its pin (`physics.ts`), so it swings home from where it
        // stands in every case.
        const session = ensureElastic();
        for (const note of freed) pins.delete(note);
        setPinnedCount(pins.size);
        writeBranchPins(pinStorage, scopeKey, pins);
        setAnnouncement(
          id === null
            ? t("mapRelations.elastic.freedAll")
            : t("mapRelations.elastic.freed", { values: { note: noteTitle(positions[0]!) } })
        );
        if (session) {
          for (const position of positions) freeing.add(position);
          session.layout.unpin(id === null ? null : positions[0]!);
          return;
        }
        // The notes are not placed yet: they will be drawn at home.
        drawNotes();
        layoutTicks += 1;
        renderer.scheduleRefresh();
      };

      api.current = {
        fit: () => {
          interacted = false;
          if (currentView === "notes") fit();
        },
        refit: () => {
          interacted = false;
          fittedFor = "";
          // After the frame's new size is read (the resize observer's), not before.
          requestAnimationFrame(() => {
            renderer.resize();
            respace();
          });
        },
        save: () => ({ camera: camera.getState(), interacted }),
        restore: (saved) => {
          if (!saved.interacted) {
            interacted = false;
            fittedFor = "";
            requestAnimationFrame(() => {
              renderer.resize();
              scheduleFit();
            });
            return;
          }
          // Set at once, so the resize observer's fit for the frame's new size leaves it alone.
          interacted = true;
          requestAnimationFrame(() => {
            renderer.resize();
            camera.setState(saved.camera);
            renderer.scheduleRefresh();
          });
        },
        zoom: (factor) => {
          if (currentView === "topics") {
            if (factor > 1) switchView("notes");
            return;
          }
          interacted = true;
          if (factor > 1)
            void camera.animatedZoom({ duration: reducedMotion ? 0 : branchConfig.zoomMs });
          else void camera.animatedUnzoom({ duration: reducedMotion ? 0 : branchConfig.zoomMs });
        },
        emphasise: (next) => {
          chosen = next;
          renderer.scheduleRefresh();
        },
        setSensitivity: (value) => {
          wheelMotion.cancel();
          wheelMotion = new GraphWheelMotion(value);
        },
        setView: (next) => switchView(next),
        setFilter: (next) => {
          filterTarget = next;
          renderer.scheduleRefresh();
        },
        setTopic: (next) => {
          const changed = next !== topicId;
          topicId = next;
          renderer.scheduleRefresh();
          if (!changed || currentView !== "notes") return;
          // Another topic chosen while its notes are open (from the readout) is a new picture: the
          // camera fits its notes (V8a); leaving the drill-down fits the whole branch again.
          if (next === null) {
            interacted = false;
            fit();
            return;
          }
          interacted = true;
          renderer.refresh();
          fitTo(
            allNotes.filter((note) => graph.getNodeAttribute(note, "group") === next),
            branchConfig.topicFitMargin * 2,
            true
          );
        },
        setCursorTopic: (next) => {
          cursorTopic = next;
          renderer.scheduleRefresh();
        },
        unpin,
        showTopic: (id) => {
          topicId = id;
          switchView("notes");
          interacted = true;
          fitTo(
            allNotes.filter((note) => graph.getNodeAttribute(note, "group") === id),
            branchConfig.topicFitMargin * 2,
            true
          );
        }
      };
      if (selected) api.current.emphasise({ type: selected.type, key: selected.id });
      if (currentView === "notes") scheduleFit();
      renderer.refresh();
    }
    // `selected` is applied by its own effect; the canvas is built again only for a new model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, retry, openNote, unavailable, createLayout, createElastic]);

  const stand = (next: number | null) => {
    setCursor(next);
    const item = next === null ? null : items[next];
    cursorItem.current = item ?? null;
    api.current?.emphasise(item ? { type: item.type, key: item.id } : null);
    select(item ?? null);
    if (item) setAnnouncement(describe(item));
  };
  /** A topic under the topic view's keyboard cursor: the readout reads it (Enter chooses it). */
  const standTopic = (next: number | null) => {
    setTopicCursor(next);
    const group = next === null ? undefined : topicsBySize[next];
    inspectTopic(group?.id ?? null);
    api.current?.setCursorTopic(group?.id ?? null);
    if (group) setAnnouncement(describeTopic(group.id));
  };

  // After the way back to the topics the chip that was focused is gone: the canvas takes the focus
  // with its topic cursor on the topic that was open (W1).
  const [seenReturn, setSeenReturn] = useState(returnFocus);
  if (returnFocus !== seenReturn) {
    setSeenReturn(returnFocus);
    const at = returnFocus ? topicsBySize.findIndex((group) => group.id === returnFocus.topic) : -1;
    if (view === "topics" && at >= 0) setTopicCursor(at);
  }
  useLayoutEffect(() => {
    if (!returnFocus || view !== "topics") return;
    containerRef.current?.focus();
    api.current?.setCursorTopic(returnFocus.topic);
    inspectTopic(returnFocus.topic);
    // The request is the nonce; the canvas and its cursor read the state they have now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnFocus]);

  const hintId = `${useId()}-hint`;

  return (
    <div
      className={cn("relative min-h-80 overflow-hidden rounded-lg border border-border", className)}
      onKeyDown={(event) => {
        if (event.target !== containerRef.current) return;
        if (view === "topics" && hasTopics) {
          if (event.key === "Enter") {
            const group = topicCursor === null ? undefined : topicsBySize[topicCursor];
            if (!group) return;
            event.preventDefault();
            if (topic === group.id) onShowTopic?.(group.id);
            else onSelectTopic?.(group.id);
            return;
          }
          const next = moveEgoCursor(topicsBySize.length, topicCursor, event.key);
          if (next === null) return;
          event.preventDefault();
          standTopic(next);
          return;
        }
        if (event.key === "Enter") {
          const item = cursor !== null ? items[cursor] : selected;
          if (item?.type === "node") {
            event.preventDefault();
            openNote(item.id);
          }
          return;
        }
        const next = moveEgoCursor(items.length, cursor, event.key);
        if (next === null) return;
        event.preventDefault();
        stand(next);
      }}
    >
      <div
        ref={containerRef}
        className="focus-ring-keys-inset absolute inset-0"
        data-full-window-first=""
        role="application"
        aria-label={canvasLabel}
        aria-describedby={hintId}
        tabIndex={0}
        onKeyDown={keyboardRing.onKeyDown}
        onPointerDown={keyboardRing.onPointerDown}
        onFocus={(event) => {
          keyboardRing.onFocus(event);
          setFocused(focusedByKeyboard());
        }}
        onBlur={(event) => {
          keyboardRing.onBlur(event);
          setFocused(false);
          if (cursor !== null) stand(null);
          if (topicCursor !== null) standTopic(null);
        }}
      />
      <p id={hintId} className="sr-only">
        {t(view === "topics" ? "mapRelations.canvas.hintTopics" : "mapRelations.canvas.hint")}
      </p>
      {focused && cursor === null && topicCursor === null ? (
        // The same words the keyboard user hears, as a quiet line at the foot of the canvas.
        <p
          data-canvas-hint=""
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 left-2 m-0 max-w-[calc(100%-4rem)] rounded-md bg-background px-2 py-1 text-xs text-muted-foreground [text-wrap:pretty]"
        >
          {t(view === "topics" ? "mapRelations.canvas.hintTopics" : "mapRelations.canvas.hint")}
        </p>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        {view === "notes" ? (
          <CanvasControl label={t("mapRelations.controls.fit")} onClick={() => api.current?.fit()}>
            <LocateFixed aria-hidden="true" />
          </CanvasControl>
        ) : null}
        <CanvasControl
          label={t("mapRelations.controls.zoomIn")}
          onClick={() => api.current?.zoom(2)}
        >
          <Plus aria-hidden="true" />
        </CanvasControl>
        <CanvasControl
          label={t("mapRelations.controls.zoomOut")}
          onClick={() => api.current?.zoom(0.5)}
        >
          <Minus aria-hidden="true" />
        </CanvasControl>
        {view === "notes" && pinnedCount > 0 ? (
          <CanvasControl
            label={t("mapRelations.controls.unpin")}
            onClick={() => api.current?.unpin(null)}
          >
            <PinOff aria-hidden="true" />
          </CanvasControl>
        ) : null}
      </div>
      {failure ? (
        <div className="absolute inset-0 grid place-content-center bg-background p-6">
          <ErrorState
            t={t}
            message={t(
              failure === "context" ? "mapRelations.failure.context" : "mapRelations.failure.layout"
            )}
            kept={t("mapRelations.error.kept")}
            retryLabel={t("shell.actions.retry")}
            onRetry={() => setRetry((value) => value + 1)}
          />
        </div>
      ) : null}
    </div>
  );
}

function CanvasControl({
  label,
  onClick,
  children
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      size="icon"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
