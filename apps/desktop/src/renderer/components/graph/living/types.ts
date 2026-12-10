import type { Stance } from "../../../lib/relation-stance";
import type { LivingForces, LivingLayoutFactory } from "./contract";

/**
 * The living graph's scene as its host sees it (the Map › Grafo's "Todos os ramos" and "Globo 3D",
 * F7, the owner's request of 2026-12-10). The host hands over data by index and hears what the
 * person did; the scene owns the WebGL canvas, the cameras, the labels, the layout worker and every
 * listener, and gives them all back on `dispose`.
 */

/** A first-level topic (a "ramo"): the unit of colour. */
export interface LivingArea {
  id: string;
  label: string;
  /** `--graph-topic-<hue + 1>` and its ink, or -1 for the neutral group (notes with no place). */
  hue: number;
}

/** A topic that holds notes itself: the unit the layout gathers. */
export interface LivingCluster {
  id: string;
  label: string;
  /** Index into `areas`. */
  area: number;
  /** Notes drawn in it. */
  size: number;
}

export interface LivingNode {
  id: string;
  label: string;
  /** Index into `clusters`, or -1. */
  cluster: number;
  /** Its relations in the whole library: the size of its dot and its rank for a name. */
  degree: number;
}

export interface LivingEdge {
  id: string;
  /** Indices into `nodes`. */
  a: number;
  b: number;
  kind: Stance;
  /** A suggestion still waiting: dashed and softer than a connection. */
  suggested: boolean;
  /** 1: a to b; -1: b to a; 0: no arrow (symmetric or unknown). */
  arrow: -1 | 0 | 1;
}

export interface LivingData {
  /** Changes when the set of notes or relations does: a layout is carried only for the same key. */
  key: string;
  areas: readonly LivingArea[];
  clusters: readonly LivingCluster[];
  nodes: readonly LivingNode[];
  edges: readonly LivingEdge[];
}

/** `flat`: the plane seen from above, pan and zoom. `globe`: the ball, orbit and zoom. */
export type LivingMode = "flat" | "globe";

/** What recedes or leaves the picture; everything not named stays as it is. */
export interface LivingFilter {
  /** Kinds of relation drawn; null draws every kind. */
  kinds: ReadonlySet<Stance> | null;
  /** Suggestions drawn. */
  suggested: boolean;
  /** Notes with no relation drawn. */
  orphans: boolean;
  /** Only the relations between two different areas are drawn (the bridges between ramos). */
  crossAreas: boolean;
  /**
   * The notes drawn; null draws every note. A note left out fades away with its relations and its
   * name and cannot be pointed at; the layout does not move, so the picture keeps its shape.
   */
  visible: ReadonlySet<number> | null;
}

/** How the picture is drawn, at the person's taste (the sliders of the panel's display group). */
export interface LivingDisplay {
  /**
   * The share of the name budget in use, 0 to 2 (1 is the default). At 0 only the ramos' names and
   * the chosen note's stay: no topic, no hub, no neighbour, no spotlight's note is named.
   */
  names: number;
  /** A factor on every note's drawn size, 0.5 to 2. */
  noteSize: number;
  /** A factor on the relations' strength at rest (alpha and width within bounds), 0.3 to 2.5. */
  relationStrength: number;
  /** Arrowheads on the emphasised relations whose direction is known. */
  arrows: boolean;
}

/** What the scene reports while it lives. */
export interface LivingStatus {
  /** The layout is still moving. */
  running: boolean;
  /** Notes the person left in place. */
  pinned: number;
  /** Globe only: the eye is inside the ball (the host says so and offers the way out). */
  inside: boolean;
  /** Globe only, while inside: the area whose centre is nearest the eye (an index), else null. */
  nearArea: number | null;
}

export interface LivingGraphCallbacks {
  /** A click chose a note, or cleared the choice (a click on nothing, Esc is the host's). */
  onSelect: (node: number | null) => void;
  /**
   * The pointer rests on a note (after a short dwell), or left it. `at` is the note's place in the
   * container, in CSS pixels, for the host's tooltip (null with a null note).
   */
  onHover: (node: number | null, at: { x: number; y: number } | null) => void;
  /** A double click, or Enter on the chosen note. */
  onOpen: (node: number) => void;
  /** A right click on a note. */
  onContext: (node: number) => void;
  /** The pointer rests on an area's name or glow, or left it. */
  onHoverArea: (area: number | null) => void;
  /** A click on an area's name: the host decides (it focuses the area). */
  onSelectArea: (area: number) => void;
  onStatus: (status: LivingStatus) => void;
  /** The canvas cannot draw (no WebGL, a lost context) or the layout failed. */
  onFailure: (reason: "context" | "layout") => void;
}

/**
 * Where the notes the person left in place are kept between openings, by note id and per mode
 * (presentation state: the host keeps it in the browser's storage, never in the library).
 */
export interface LivingPinStore {
  read(mode: LivingMode): Readonly<Record<string, readonly [number, number, number]>>;
  write(mode: LivingMode, pins: Readonly<Record<string, readonly [number, number, number]>>): void;
}

export interface LivingGraphOptions {
  /** The scene fills it and reads the theme's tokens from it. */
  container: HTMLElement;
  data: LivingData;
  mode: LivingMode;
  forces: LivingForces;
  filter: LivingFilter;
  display: LivingDisplay;
  /** `graphWheelZoomSensitivity` (Settings › Advanced). */
  wheelZoomSensitivity: number;
  /** The label of the neutral group and of an unnamed topic, already localized. */
  words: { unnamed: string };
  callbacks: LivingGraphCallbacks;
  /** Absent, the pins live only as long as the scene. */
  pinStore?: LivingPinStore;
  /** The layout engine: the worker unless a capture or a test settles it another way. */
  createLayout?: LivingLayoutFactory;
  /**
   * The host shows its own card for the hovered note (`onHover`): the scene then does not name the
   * hovered note itself (its neighbours' names stay, its relations light up as before). Absent or
   * false, the scene names it, as before.
   */
  hostHoverCard?: boolean;
}

/**
 * Bands of the container the host keeps for its own controls (CSS px): the fit keeps the picture
 * inside the rest. The scene's default leaves the corner controls' column at the right free.
 */
export interface LivingInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface LivingGraph {
  setMode(mode: LivingMode): void;
  /**
   * The bands the host reserves (a strip or status line along the bottom, the corner controls):
   * the sides not given keep their value. An untouched view re-fits into the rest at once, and
   * every later fit (and a resize while the camera is untouched) keeps to it. Optional for a host's
   * fake; the scene always has it (`graph.setInsets?.(…)`).
   */
  setInsets?(insets: Partial<LivingInsets>): void;
  setForces(forces: LivingForces): void;
  setFilter(filter: LivingFilter): void;
  setDisplay(display: LivingDisplay): void;
  setWheelZoomSensitivity(value: number): void;
  /** The chosen note: it, its relations and its neighbours stay; the rest recedes. `fly` brings them into the frame. */
  select(node: number | null, options?: { fly?: boolean }): void;
  /**
   * How far the chosen note's emphasis reaches: 1 keeps its neighbours, 2 also theirs (quieter than
   * the first ring). The default is 1.
   */
  setDepth(depth: 1 | 2): void;
  /**
   * A set of notes the host points at (the bridges between areas, the notes without a relation, a
   * search's matches): they stay at full strength with their names (and the relations among them) while
   * the rest recedes exactly as it does around a chosen note (the owner's rule of 2026-12-10 for the
   * search); a chosen note's emphasis wins over it. With `frame` the camera eases
   * until the set fills the middle of the picture (a search's results; never while the person is
   * dragging or has a note chosen). Null clears.
   */
  spotlight(nodes: ReadonlySet<number> | null, options?: { frame?: boolean }): void;
  /** The area in focus (from the key): its notes stay, the rest recedes, the camera frames it. Null clears. */
  focusArea(area: number | null): void;
  /** The area the pointer is over in the key: marked, nothing recedes hard, no camera move. */
  hintArea(area: number | null): void;
  /** Names every note there is room for (Shift held), as the Grafo's branch scope does. */
  nameAll(on: boolean): void;
  /**
   * The hand (Space held): every press moves the view (a pan in the plane, a turn of the globe) and
   * touches no note: no hover, no choice, no drag of a note, nothing opened. A press that began
   * under the hand stays a move of the view until its button is let go.
   */
  setHand(held: boolean): void;
  /** The whole picture in the frame. */
  fit(): void;
  /** One step in (`factor > 1`) or out. */
  zoom(factor: number): void;
  /** Frees every note the person had left in place and lets the layout settle again. */
  unpinAll(): void;
  /** Frees one note the person had left in place. */
  unpin(node: number): void;
  /** Whether the person left this note in place. */
  isPinned(node: number): boolean;
  /** Warms the layout up again. */
  reheat(): void;
  /** A hidden view neither ticks nor draws. */
  setActive(active: boolean): void;
  /** The neighbours of a note (indices), the nearest on screen first: the keyboard walks them. */
  neighbours(node: number): readonly number[];
  dispose(): void;
}

export type LivingGraphFactory = (options: LivingGraphOptions) => LivingGraph;
