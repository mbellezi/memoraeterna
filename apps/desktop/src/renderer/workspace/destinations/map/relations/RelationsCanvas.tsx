import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type Sigma from "sigma";
import { Maximize2, Minus, Plus } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { useStableCallback } from "../../../../lib/stable-callback";
import { Button } from "../../../../components/ui/button";
import { ErrorState } from "../../../../components/ui/error-state";
import { tableMeasure } from "../../../../components/viz";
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
import { moveEgoCursor } from "../../../../components/graph/keyboard-cursor";
import {
  drawPlacedLabel,
  graphLabelFocusFont,
  graphLabelFont
} from "../../../../components/graph/labels";
import { KnowledgeGraphLayout } from "../../../../components/graph/layout";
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
  type BranchCursorItem,
  type BranchModel
} from "./branch-model";
import {
  branchEdgeDisplay,
  branchCarryKey,
  branchForces,
  branchNodeDisplay,
  branchZoom,
  buildBranchSigmaGraph,
  carryBranchLayout,
  drawMidpointGlyph,
  groupNodeKey,
  landscapeTurn,
  nodeEmphasis,
  placeGroupNodes,
  relationOf,
  showsGroups,
  superNodeRatio,
  turnPositions,
  type BranchCarry,
  type BranchGraph,
  type BranchTarget
} from "./branch-sigma";
import { layoutBranchLabels, rememberPlaces, type BranchLabelMark } from "./branch-labels";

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

export interface RelationsCanvasProps {
  t: Translator;
  model: BranchModel;
  /** `graphWheelZoomSensitivity` (Settings › Advanced): how far one wheel step zooms. */
  wheelZoomSensitivity: number;
  /** A double click, or Enter on the keyboard cursor, opens a note beside the Map. */
  onOpenNote: (noteId: string) => void;
  /** This window cannot draw WebGL: the host says so, and the table carries the connections. */
  onUnavailable: () => void;
  /** The note or relation chosen elsewhere (the table, T152); the canvas emphasises it. */
  selected?: BranchCursorItem | null;
  /** The person chose a note or a relation on the canvas, or cleared the choice. */
  onSelect?: (item: BranchCursorItem | null) => void;
  /**
   * The pointer is over a note or a relation, or left it (D8: the readout beside the canvas says
   * what it is; no card floats over the drawing). A pointer over a topic group inspects nothing.
   */
  onInspect?: (item: BranchCursorItem | null) => void;
  /** The layout engine; the worker unless a screen module settles it another way. */
  createLayout?: BranchLayoutFactory;
  className?: string;
}

type Failure = "layout" | "context";

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

/** The zoom buttons' column, in CSS pixels from the canvas's top right: labels keep out of it. */
export const canvasControlsBox = { width: 48, height: 124 } as const;

/** The ring that marks the chosen note: 2 px accent outside a 2 px gap of the canvas colour. */
const ringGap = 2;
const ringWidth = 2;

/**
 * The Map › Grafo canvas (F5 D19, design record 7.5; F6 D8): one branch's notes as dots in their
 * topic's colour, relations as lines at rest in the boundary token and in the kind's hue while
 * emphasised, with the kind glyph at the midpoint. Labels are the LabelBoard's (no two overlap, none
 * covers a dot); zoomed out, each topic becomes one disc named in ink and joined to the others by one
 * line as thick as the connections between them. Pointing at a mark writes the readout beside the
 * canvas, a click chooses it, a double click opens the note. The layout runs in a Web Worker; the
 * wheel zooms by the person's `graphWheelZoomSensitivity`; the buttons fit and zoom; the keyboard
 * walks the notes and the relations, Enter opens a note. The renderer, the worker and every listener
 * live exactly as long as the model they draw.
 */
export function RelationsCanvas({
  t,
  model,
  wheelZoomSensitivity,
  onOpenNote,
  onUnavailable,
  selected = null,
  onSelect,
  onInspect,
  createLayout = workerLayout,
  className
}: RelationsCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const api = useRef<{
    fit: () => void;
    zoom: (factor: number) => void;
    emphasise: (target: BranchTarget | null) => void;
    setSensitivity: (value: number) => void;
  } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [retry, setRetry] = useState(0);
  const [cursor, setCursor] = useState<number | null>(null);
  // Focus is on the canvas: with no cursor yet it shows where the keys start.
  const [focused, setFocused] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const openNote = useStableCallback(onOpenNote);
  const unavailable = useStableCallback(onUnavailable);
  const select = useStableCallback((item: BranchCursorItem | null) => onSelect?.(item));
  const inspect = useStableCallback((item: BranchCursorItem | null) => onInspect?.(item));
  const items = useMemo(() => branchCursorItems(model), [model]);
  const counts = useMemo(() => connectionCounts(model), [model]);
  const nodesById = useMemo(() => new Map(model.nodes.map((node) => [node.id, node])), [model]);
  const edgesById = useMemo(() => new Map(model.edges.map((edge) => [edge.id, edge])), [model]);
  const groupsById = useMemo(
    () => new Map(model.groups.map((group) => [groupNodeKey(group.id), group])),
    [model]
  );
  const sensitivity = useRef(wheelZoomSensitivity);
  // A model read again for the same branch rebuilds the canvas where the last one left off.
  const carry = useRef<BranchCarry | null>(null);
  const cursorItem = useRef<BranchCursorItem | null>(null);
  const titleOf = (id: string) => nodesById.get(id)?.title ?? "";

  const describe = (item: BranchCursorItem): string => {
    if (item.type === "node") {
      const node = nodesById.get(item.id);
      return node ? branchNodeDescription(model, node, counts.get(node.id) ?? 0, t) : "";
    }
    const edge = edgesById.get(item.id);
    return edge ? branchEdgeDescription(edge, titleOf, t) : "";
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
      let zoomedOut = false;
      // What the pointer is over wins over what was chosen; neither is a card, both write the readout.
      let hovered: BranchTarget | null = null;
      let chosen: BranchTarget | null = null;
      const effective = (): BranchTarget | null => hovered ?? chosen;
      const reducedMotion =
        typeof window.matchMedia === "function" && window.matchMedia(reducedMotionQuery).matches;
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
              dashed: programs.GraphDashedEdgeProgram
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
              const data = edge as { glyphColor?: string; key?: string; hidden?: boolean };
              if (zoomedOut || !data.key || !graph.hasEdge(data.key)) return;
              const attributes = graph.getEdgeAttributes(data.key);
              if (attributes.kind !== "note" || attributes.interactionTarget !== null) return;
              drawMidpointGlyph(
                context,
                source,
                target,
                attributes.stance,
                data.glyphColor ?? palette.stance[attributes.stance ?? "related"],
                palette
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
              ...branchNodeDisplay(graph, node, effective(), zoomedOut, palette)
            }),
            edgeReducer: (edge, attributes) => {
              const display = branchEdgeDisplay(graph, edge, effective(), zoomedOut, palette);
              return {
                ...attributes,
                ...display,
                size: zoomCompensatedEdgeSize(cameraRatio, display.size ?? attributes.size)
              };
            }
          })
      );
      built = true;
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

      // The labels: after each frame the board places what there is room for, over the dots.
      const labelLayer = renderer.getCanvases().labels;
      let places: ReturnType<typeof rememberPlaces> | null = null;
      const drawLabels = () => {
        const context = labelLayer?.getContext("2d");
        if (!context) return;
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
          const node = attributes.kind === "note" ? nodesById.get(key) : undefined;
          marks.push({
            id: key,
            text: attributes.kind === "group" ? attributes.label : (node?.title ?? ""),
            x: point.x,
            y: point.y,
            r: renderer.scaleSize(display.size),
            weight:
              attributes.kind === "group" ? (groupsById.get(key)?.notes ?? 0) : (node?.degree ?? 0),
            focus: state === "focus",
            near: state === "near"
          });
        });
        const result = layoutBranchLabels({
          width,
          height,
          locale: t.locale,
          measure: tableMeasure,
          marks: marks.filter((mark) => mark.text !== ""),
          zones: [
            { x0: width - canvasControlsBox.width, y0: 0, x1: width, y1: canvasControlsBox.height }
          ],
          previous: places
        });
        places = rememberPlaces(result.placed);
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
        for (const label of result.placed) {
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

      const radius =
        carried?.radius ?? graphLayoutRadius(graph.order, branchForces.linkDistance) * 1.4;
      renderer.setCustomBBox({ x: [-radius, radius], y: [-radius, radius] });
      const camera = renderer.getCamera();
      camera.on("updated", ({ ratio }) => {
        cameraRatio = ratio;
        const next = showsGroups(model, ratio);
        if (next !== zoomedOut) {
          zoomedOut = next;
          hovered = null;
          inspect(null);
        }
        renderer.scheduleRefresh();
      });

      let interacted = carried?.interacted ?? false;
      if (carried) camera.setState(carried.camera);
      let fitFrame: number | null = null;
      disposer.add(() => {
        if (fitFrame !== null) cancelAnimationFrame(fitFrame);
      });
      const fit = () => {
        renderer.refresh();
        const cameraState = camera.getState();
        const points = graph
          .filterNodes((_key, attributes) => attributes.kind === "note")
          .map((id) => renderer.graphToViewport(graph.getNodeAttributes(id), { cameraState }));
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
        const ratio =
          camera.ratio *
          Math.max(
            (right - left) / Math.max(1, width - 200),
            (bottom - top) / Math.max(1, height - 120)
          );
        // Fitting never jumps to the groups' view: the notes are what a fit shows.
        const groupsFrom = superNodeRatio(model);
        const ceiling = groupsFrom === null ? 8 : groupsFrom * 0.95;
        camera.setState({ ...center, ratio: Math.max(0.08, Math.min(ceiling, ratio || 0.5)) });
      };
      const scheduleFit = () => {
        if (!interacted && fitFrame === null)
          fitFrame = requestAnimationFrame(() => {
            fitFrame = null;
            if (!interacted) fit();
          });
      };

      // The wheel zooms around the pointer, as far as the person's sensitivity says.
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
        // A topic group is not a note: the readout keeps what it had.
        inspect(
          next && !(next.type === "node" && graph.getNodeAttribute(next.key, "kind") === "group")
            ? { type: next.type, id: next.key }
            : null
        );
        renderer.scheduleRefresh();
      });
      disposer.add(() => hoverIntent.dispose());
      renderer.on("enterNode", ({ node, event }) =>
        hoverIntent.enter({ type: "node", key: node, x: event.x, y: event.y })
      );
      renderer.on("leaveNode", ({ node }) => hoverIntent.leave("node", node));
      renderer.on("enterEdge", ({ edge, event }) => {
        if (graph.getEdgeAttribute(edge, "kind") === "super") return;
        hoverIntent.enter({ type: "edge", key: relationOf(graph, edge), x: event.x, y: event.y });
      });
      renderer.on("leaveEdge", ({ edge }) => hoverIntent.leave("edge", relationOf(graph, edge)));
      renderer.getMouseCaptor().on("mousemove", (event) => hoverIntent.move(event));
      renderer.getMouseCaptor().on("mouseleave", () => hoverIntent.clear());
      // A click chooses a note (the readout and the table follow); a double click opens it.
      renderer.on("clickNode", ({ node }) => {
        const attributes = graph.getNodeAttributes(node);
        if (attributes.kind === "note") {
          const item: BranchCursorItem = { type: "node", id: node };
          chosen = { type: "node", key: node };
          renderer.scheduleRefresh();
          cursorItem.current = item;
          select(item);
          setAnnouncement(describe(item));
          return;
        }
        // A topic disc opens its notes: the camera comes in on it, below the groups' view.
        interacted = true;
        hoverIntent.clear();
        const point = renderer.graphToViewport(attributes);
        camera.setState(
          renderer.getViewportZoomedState(
            point,
            (superNodeRatio(model) ?? branchZoom.superNodes) * 0.6
          )
        );
      });
      renderer.on("doubleClickNode", ({ node, event }) => {
        if (graph.getNodeAttribute(node, "kind") !== "note") return;
        event.preventSigmaDefault();
        openNote(node);
      });
      renderer.on("clickEdge", ({ edge }) => {
        if (graph.getEdgeAttribute(edge, "kind") === "super") return;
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
        hoverIntent.clear();
        if (chosen === null) return;
        chosen = null;
        cursorItem.current = null;
        setCursor(null);
        renderer.scheduleRefresh();
        select(null);
      });
      renderer.on("downStage", () => {
        interacted = true;
        hoverIntent.clear();
      });

      const resizeObserver = new ResizeObserver(() => {
        renderer.resize();
        scheduleFit();
      });
      disposer.add(() => resizeObserver.disconnect());
      resizeObserver.observe(container);
      disposer.add(
        watchGraphPalette(container, (next) => {
          // A theme change repaints with the new colours; nothing is built again.
          palette = next;
          graph.forEachNode((key, attributes) => {
            if (attributes.kind === "group")
              graph.setNodeAttribute(
                key,
                "color",
                topicColour(palette, attributes.colourIndex ?? 0)
              );
          });
          renderer.refresh();
        })
      );

      const notes = graph.filterNodes((_key, attributes) => attributes.kind === "note");
      const index = new Map(notes.map((id, position) => [id, position]));
      let turn: number | null = carried?.turn ?? null;
      const seeds = carryBranchLayout(graph, notes, carried);
      let settledPositions: ArrayLike<number> | null = null;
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
        interacted
      });
      const layout = createLayout(
        seeds,
        model.edges
          .filter((edge) => index.has(edge.a) && index.has(edge.b))
          .map((edge) => ({ source: edge.a, target: edge.b, weight: edge.suggested ? 0.6 : 1 })),
        branchForces,
        (settled, running) => {
          // Someone who prefers less motion sees the settled graph, never the settling.
          if (reducedMotion && running) return;
          settledPositions = settled;
          // The branch runs along the canvas's long side, turned continuously as it settles.
          const { width, height } = renderer.getDimensions();
          turn = landscapeTurn(settled, width >= height, turn);
          const positions = turnPositions(settled, turn);
          notes.forEach((id, position) => {
            graph.mergeNodeAttributes(id, {
              x: positions[position * 2]!,
              y: positions[position * 2 + 1]!
            });
          });
          placeGroupNodes(graph);
          scheduleFit();
        },
        () => {
          if (!released) setFailure("layout");
        }
      );
      disposer.add(() => layout.kill());

      api.current = {
        fit: () => {
          interacted = false;
          fit();
        },
        zoom: (factor) => {
          interacted = true;
          if (factor > 1) void camera.animatedZoom({ duration: reducedMotion ? 0 : 160 });
          else void camera.animatedUnzoom({ duration: reducedMotion ? 0 : 160 });
        },
        emphasise: (next) => {
          chosen = next;
          renderer.scheduleRefresh();
        },
        setSensitivity: (value) => {
          wheelMotion.cancel();
          wheelMotion = new GraphWheelMotion(value);
        }
      };
      if (selected) api.current.emphasise({ type: selected.type, key: selected.id });
      scheduleFit();
    }
    // `selected` is applied by its own effect; the canvas is built again only for a new model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, retry, openNote, unavailable, createLayout]);

  const stand = (next: number | null) => {
    setCursor(next);
    const item = next === null ? null : items[next];
    cursorItem.current = item ?? null;
    api.current?.emphasise(item ? { type: item.type, key: item.id } : null);
    select(item ?? null);
    if (item) setAnnouncement(describe(item));
  };

  const hintId = `${useId()}-hint`;

  return (
    <div
      className={cn(
        "relative min-h-80 overflow-hidden rounded-lg border border-border bg-surface-raised",
        className
      )}
      onKeyDown={(event) => {
        if (event.target !== containerRef.current) return;
        if (event.key === "Escape" && (selected || cursor !== null)) {
          event.preventDefault();
          event.stopPropagation();
          stand(null);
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
        className="absolute inset-0 outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-accent"
        role="application"
        aria-label={t("mapRelations.canvas.label", {
          values: {
            scope: model.scopeTitle,
            notes: model.nodes.length,
            relations: model.edges.length
          }
        })}
        aria-describedby={hintId}
        tabIndex={0}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          if (cursor !== null) stand(null);
        }}
      />
      <p id={hintId} className="sr-only">
        {t("mapRelations.canvas.hint")}
      </p>
      {focused && cursor === null ? (
        // The same words the keyboard user hears, as a quiet line at the foot of the canvas.
        <p
          data-canvas-hint=""
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 left-2 m-0 max-w-[calc(100%-4rem)] rounded-md bg-surface-raised px-2 py-1 text-xs text-muted-foreground [text-wrap:pretty]"
        >
          {t("mapRelations.canvas.hint")}
        </p>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <CanvasControl label={t("mapRelations.controls.fit")} onClick={() => api.current?.fit()}>
          <Maximize2 aria-hidden="true" />
        </CanvasControl>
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
      </div>
      {failure ? (
        <div className="absolute inset-0 grid place-content-center bg-surface-raised p-6">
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
