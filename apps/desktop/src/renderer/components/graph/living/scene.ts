import { PerspectiveCamera, WebGLRenderer } from "three";

import { createDisposer } from "../disposal";
import { drawnInk, livingAreaColours } from "./area-colours";
import { bridgeBundles, bridgeSingles, type BridgeBundle } from "./bundles";
import { readGraphPalette, watchGraphPalette, type GraphPalette } from "../graph-tokens";
import {
  captureGraphWheelEvent,
  GraphHoverIntent,
  GraphWheelMotion,
  type GraphHoverTarget
} from "../interaction";
import {
  drawGlyphAt,
  midpointGlyph
} from "../../../workspace/destinations/map/relations/branch-sigma";
import { stances } from "../../../lib/relation-stance";
import {
  bodySphere,
  cameraBasis,
  cameraPosition,
  CameraTween,
  copyCamera,
  distanceForPixels,
  fitFlatInset,
  fitBallInset,
  fitSetInset,
  flatPolar,
  insetFrame,
  type Insets,
  keepOnResize,
  viewFromOutside,
  orbitAbout,
  orbitBy,
  panBy,
  pixelsPerUnit,
  pointOnTargetPlane,
  robustBounds,
  zoomAbout,
  type CameraState,
  type Vec3
} from "./camera";
import type { LivingLayout, LivingLayoutFactory, LivingLayoutFrame } from "./contract";
import {
  computeEmphasis,
  createEmphasisTargets,
  relationShown,
  type EmphasisState
} from "./emphasis";
import { createGpu, hexRgb, type LivingGpu, type Rgb } from "./gpu";
import { boxesOverlap, fitLabel, type Box } from "./labels";
import { cssFont } from "../../viz/font-metrics";
import {
  clamp,
  coverageGain,
  densityScale,
  depthFar,
  dominantArea,
  glowWeight,
  mix,
  nameBudget,
  nearFade,
  noteBase,
  noteScreenRadius,
  noteZoomScale,
  relationAlpha,
  showTurnAngle,
  relationLengthFade,
  smoothstep
} from "./lod";
import { buildModel, type LivingModel } from "./model";
import { edgeLabelFont, Names } from "./names";
import { livingPhysicsConfig } from "./physics-config";
import { livingSeeds } from "./seeds";
import {
  neighboursByDistance,
  pickNote,
  throwVelocity,
  type DragSample,
  type ScreenMarks
} from "./picking";
import { livingSceneConfig as config } from "./scene-config";
import { recallLayout, rememberLayout } from "./session";
import type {
  LivingDisplay,
  LivingGraph,
  LivingGraphOptions,
  LivingMode,
  LivingStatus
} from "./types";

/**
 * The living graph's scene (F7, the owner's request of 2026-12-10): one three.js scene and one
 * perspective camera for the plane and the globe, the layout in a worker, the names on a 2D canvas
 * above. Frames are drawn while something moves (the layout, the camera, a fade, the globe's idle
 * turn) and not otherwise; everything is released on `dispose`, which is idempotent.
 */

/** What a capture script reads and drives (the lab, `scripts/graph-lab/`); the host never needs it. */
export interface LivingProbe {
  /** The layout is at rest, the display has caught up and nothing eases. */
  atRest(): boolean;
  /** A note's dot on screen (CSS px inside the container), or null. */
  screenOf(node: number): { x: number; y: number; r: number } | null;
  /** An area's middle on screen, or null. */
  areaOf(area: number): { x: number; y: number } | null;
  hub(): number;
  /** A note near the ball's middle with a few relations: the lab's "selected deep inside". */
  deep(): number;
  /** Draws a frame now and returns the composite of the WebGL canvas and the names as a PNG data URL. */
  capture(): string;
  /** Per-frame work (ms, the GPU finished when `measureGpu`) and the intervals between frames. */
  stats(reset: boolean): { work: number[]; intervals: number[] };
  /** Draws every frame, moving or not (to time a still picture). */
  forceFrames(on: boolean): void;
  measureGpu(on: boolean): void;
  /** Counts as the person's input: the globe's idle turn waits its delay again. */
  nudge(): void;
  /** Turns the orbit (radians), as a drag does: rigidly about the pivot. */
  orbit(azimuth: number, polar: number): void;
  /** The ball's centre on screen and its radius in px, or null. */
  ballOf(): { x: number; y: number; r: number } | null;
  /** The camera at this share of the fitted distance (1 fits), eased over `duration` ms. */
  zoomTo(ratio: number, duration: number): void;
  /**
   * How the picture's body (the placed notes' dots, the middle 99 % on each axis, and on the plane
   * their territories' edge) fills the free area (the frame less the insets): its box, its share
   * of each side, the larger of the two (the limiting side), and its middle's offset from the free
   * area's middle (CSS px).
   */
  fill(): {
    free: { x0: number; y0: number; x1: number; y1: number };
    body: { x0: number; y0: number; x1: number; y1: number };
    x: number;
    y: number;
    limiting: number;
    dx: number;
    dy: number;
  } | null;
  info(): {
    mode: LivingMode;
    spacing: number;
    distance: number;
    names: number;
    running: boolean;
    frames: number;
    /** How far the eye is from the ball's centre, in ball radii (below 1: inside). */
    inside: number;
    /** Notes in the frame, and those drawn there above the luminance floor (`visibleFloor`). */
    inFrame: number;
    visible: number;
    /** Note names drawn now. */
    noteNames: number;
  };
}

/** The share of its full strength under which a note in the frame counts as not visible (the lab's check). */
export const visibleFloor = 0.15;

const now = () => performance.now();

/** The renderer could not draw: an inert handle that only removes what it added. */
function inert(wrapper: HTMLElement, report: () => void): LivingGraph & { probe: LivingProbe } {
  let disposed = false;
  queueMicrotask(() => {
    if (!disposed) report();
  });
  const nothing = () => undefined;
  return {
    setMode: nothing,
    setForces: nothing,
    setInsets: nothing,
    setFilter: nothing,
    setWheelZoomSensitivity: nothing,
    select: nothing,
    setDepth: nothing,
    spotlight: nothing,
    setDisplay: nothing,
    unpin: nothing,
    isPinned: () => false,
    focusArea: nothing,
    hintArea: nothing,
    nameAll: nothing,
    setHand: nothing,
    fit: nothing,
    zoom: nothing,
    unpinAll: nothing,
    reheat: nothing,
    setActive: nothing,
    neighbours: () => [],
    dispose() {
      if (disposed) return;
      disposed = true;
      wrapper.remove();
    },
    probe: {
      atRest: () => true,
      screenOf: () => null,
      areaOf: () => null,
      hub: () => 0,
      deep: () => 0,
      capture: () => "",
      stats: () => ({ work: [], intervals: [] }),
      forceFrames: nothing,
      measureGpu: nothing,
      nudge: nothing,
      orbit: nothing,
      ballOf: () => null,
      zoomTo: nothing,
      fill: () => null,
      info: () => ({
        mode: "flat",
        spacing: 0,
        distance: 0,
        names: 0,
        running: false,
        frames: 0,
        inside: 0,
        inFrame: 0,
        visible: 0,
        noteNames: 0
      })
    }
  };
}

function prefersLessMotion(): MediaQueryList | null {
  return typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
}

export function createLivingScene(
  options: LivingGraphOptions & { createLayout: LivingLayoutFactory }
): LivingGraph & { probe: LivingProbe } {
  const { container, data, callbacks } = options;
  const wrapper = document.createElement("div");
  wrapper.style.cssText = "position:relative;width:100%;height:100%;overflow:hidden";
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none";
  const overlay = document.createElement("canvas");
  overlay.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none";
  overlay.setAttribute("aria-hidden", "true");
  wrapper.append(canvas, overlay);
  container.append(wrapper);

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance"
    });
  } catch {
    return inert(wrapper, () => callbacks.onFailure("context"));
  }
  const labels = overlay.getContext("2d");
  if (!labels) {
    renderer.dispose();
    return inert(wrapper, () => callbacks.onFailure("context"));
  }

  const disposer = createDisposer();
  disposer.add(() => wrapper.remove());
  disposer.add(() => {
    renderer.dispose();
    renderer.forceContextLoss();
  });

  const model: LivingModel = buildModel(data);
  const n = model.nodes;
  const m = model.edges;
  const areaCount = data.areas.length;
  const clusterCount = data.clusters.length;
  /** A small library's marks are a little larger (`densityScale`). */
  const density = densityScale(n);
  const gpu: LivingGpu = createGpu(model);
  disposer.add(() => gpu.dispose());
  const names = new Names(model, data, options.words.unnamed);
  const camera = new PerspectiveCamera(config.camera.fov, 1, 0.1, 1e6);

  const motionQuery = prefersLessMotion();
  let reduced = motionQuery?.matches ?? false;
  const onMotion = () => {
    reduced = motionQuery?.matches ?? false;
  };
  motionQuery?.addEventListener("change", onMotion);
  disposer.add(() => motionQuery?.removeEventListener("change", onMotion));

  let palette: GraphPalette = readGraphPalette(container);
  /** Each ramo's colour as its dots are drawn (the bundles' gradient ends). */
  let bundleInk: Rgb[] = [];
  let darkTheme = true;
  let look: LivingDisplay = options.display ?? {
    names: 1,
    noteSize: 1,
    relationStrength: 1,
    arrows: true
  };
  const applyPalette = (next: GraphPalette) => {
    palette = next;
    // One colour per area, the same function the lens's key uses, so the key matches the canvas.
    const colours = livingAreaColours(next, data.areas);
    const dark = gpu.setPalette(next, colours);
    bundleInk = colours.map((colour) => hexRgb(drawnInk(colour, next, dark)));
    if (dark !== darkTheme) {
      darkTheme = dark;
      // The light theme's receded context keeps more (`contextShare`).
      emphasisState.light = !dark;
      computeEmphasis(model, emphasisState, targets);
      emphasisMoving = true;
    }
    renderer.setClearColor(next.canvas, 1);
    names.setPalette(next, dark, colours);
    request();
  };
  disposer.add(watchGraphPalette(container, (next) => applyPalette(next)));

  // ---------------------------------------------------------------- state
  let mode: LivingMode = options.mode;
  let forces = options.forces;
  let disposed = false;
  let active = true;
  let raf = 0;
  let lastFrameAt = 0;
  let frames = 0;

  const display = new Float32Array(n * 3);
  const target = new Float32Array(n * 3);
  /** A fly asked for before the first layout frame: it happens once there are places to fly to. */
  let pendingFly: number | null = null;
  /** That early fly framed the seeds: it frames the neighbourhood again once the layout rests. */
  let flyAtRest: number | null = null;
  const morphFrom = new Float32Array(n * 3);
  /** Where a morph heads: the new layout's places, followed smoothly so its first frames never jolt it. */
  const morphGoal = new Float32Array(n * 3);
  let morph: { start: number; duration: number } | null = null;
  let globe = mode === "globe" ? 1 : 0;
  let globeTween: { from: number; to: number; start: number; duration: number } | null = null;
  let haveFrame = false;
  let layout: LivingLayout | null = null;
  let layoutRunning = false;
  let displayMoving = false;
  let pinnedSet = new Uint32Array(0);
  let pinnedChanged = false;
  let lastStatus = "";

  const emphasisState: EmphasisState = {
    selected: null,
    hovered: null,
    focusArea: null,
    hintArea: null,
    filter: options.filter,
    depth: 1,
    spotlight: null,
    globe: options.mode === "globe",
    light: false
  };
  /** The chosen note's relations draw outward from it: when the arrival started, for which note. */
  let arrival: { node: number; start: number } | null = null;
  /** Per note this frame: its forced name and its named mark, with the arrival's gate applied. */
  const forcedNow = new Uint8Array(n);
  const namedNow = new Int8Array(n);
  const awayX = new Float32Array(n);
  const awayY = new Float32Array(n);
  /** Per note this frame: the room its name keeps from its centre (a spotlight's ring included). */
  const nameRadius = new Float32Array(n);
  /** The distance the focus on a ramo framed it at (its names' budget counts from there), or null. */
  let focusFitDistance: number | null = null;
  const softObstacles: Box[] = [];
  const glyphs: { x: number; y: number; kind: number; alpha: number }[] = [];
  let lastHoverAt: { x: number; y: number; t: number } | null = null;
  const targets = createEmphasisTargets(model, areaCount);
  const noteStrength = new Float32Array(n);
  const areaStrength = new Float32Array(areaCount);
  let emphasisMoving = true;
  let nameAll = false;
  let straysMeasured = false;

  const cam: CameraState = {
    tx: 0,
    ty: 0,
    tz: 0,
    distance: 1000,
    azimuth: mode === "globe" ? config.camera.globeAzimuth : 0,
    polar: mode === "globe" ? config.camera.globePolar : flatPolar
  };
  let tween: CameraTween | null = null;
  /** The globe's first-show turn: waiting for the ball, turning (since `start`), or done. */
  let showTurn: "pending" | "done" | { start: number; last: number } =
    mode === "globe" ? "pending" : "done";
  /** Until the person moves the camera, the fit follows the settling layout and the frame's size. */
  let autoFit = true;
  let insets: Insets = { ...config.camera.insets };
  let fitDistance = 1000;
  /** The globe's fitted distance once its layout rests (cleared by a resize, the insets, a filter). */
  let restFit: number | null = null;
  let wheel = new GraphWheelMotion(options.wheelZoomSensitivity);
  let wheelAt = { x: 0, y: 0 };
  let inertia: { kind: "pan" | "orbit"; vx: number; vy: number } | null = null;
  let lastInput = now();
  let ringAlpha = 0;
  let forced = false;
  let measureGpu = false;
  const work: number[] = [];
  const intervals: number[] = [];

  // Screen-space marks, written every frame.
  const marks: ScreenMarks = {
    x: new Float32Array(n),
    y: new Float32Array(n),
    depth: new Float32Array(n),
    radius: new Float32Array(n),
    live: new Uint8Array(n)
  };
  const spacingOf = new Float32Array(n);
  const farOf = new Float32Array(n);
  /** A note's strength for its name: its emphasis, faded as the camera nears it inside the globe. */
  const nameStrength = new Float32Array(n);
  /** A note's name's scale: a little larger as it nears, inside the globe. */
  const nameScale = new Float32Array(n).fill(1);
  const onScreen = new Uint8Array(n);
  /** Per topic and area: Σx, Σy, Σz, Σ|p|², notes, Σ strength (the notes drawn or still fading). */
  const clusterSums = new Float64Array(clusterCount * 6);
  const areaSums = new Float64Array(areaCount * 6);
  /** Per relation: 1 when its ends lie in two ramos (a bridge). */
  const crossEdge = new Uint8Array(m);
  for (let e = 0; e < m; e += 1)
    crossEdge[e] = model.nodeArea[model.edgeA[e]!] !== model.nodeArea[model.edgeB[e]!] ? 1 : 0;
  const clusterX = new Float32Array(clusterCount);
  const clusterY = new Float32Array(clusterCount);
  const clusterRadius = new Float32Array(clusterCount);
  const clusterFarOf = new Float32Array(clusterCount);
  const areaX = new Float32Array(areaCount);
  const areaY = new Float32Array(areaCount);
  const areaRadius = new Float32Array(areaCount);
  const areaShown = new Float32Array(areaCount);
  const areaFarOf = new Float32Array(areaCount);
  let relationAlphaNow = 0;
  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let spacing = 1;

  // ---------------------------------------------------------------- layout
  const indexOf = new Map(data.nodes.map((node, index) => [node.id, index]));
  const clusterArea = new Int32Array(model.clusterArea);
  const edges = new Uint32Array(m * 2);
  const weights = new Float32Array(m);
  for (let e = 0; e < m; e += 1) {
    edges[2 * e] = model.edgeA[e]!;
    edges[2 * e + 1] = model.edgeB[e]!;
    weights[e] = model.edgeSuggested[e] ? 0.5 : 1;
  }
  const readPins = (forMode: LivingMode) => {
    const stored = options.pinStore?.read(forMode) ?? {};
    const pins: number[] = [];
    for (const [id, place] of Object.entries(stored)) {
      const index = indexOf.get(id);
      if (index === undefined || !place.every(Number.isFinite)) continue;
      pins.push(index, place[0], place[1], forMode === "flat" ? 0 : place[2]);
    }
    return new Float32Array(pins);
  };
  let writtenPins = "";
  const writePins = () => {
    if (!options.pinStore || !haveFrame) return;
    const record: Record<string, [number, number, number]> = {};
    for (const index of pinnedSet)
      record[data.nodes[index]!.id] = [
        target[index * 3]!,
        target[index * 3 + 1]!,
        target[index * 3 + 2]!
      ];
    const written = JSON.stringify(record);
    if (written === writtenPins) return;
    writtenPins = written;
    options.pinStore.write(mode, record);
  };

  const onFrame = (frame: LivingLayoutFrame, forMode: LivingMode, owner: LivingLayout) => {
    if (disposed || owner !== layout || forMode !== mode || frame.positions.length !== n * 3)
      return;
    target.set(frame.positions);
    layoutRunning = frame.running;
    if (
      frame.pinned.length !== pinnedSet.length ||
      frame.pinned.some((value, k) => value !== pinnedSet[k])
    ) {
      pinnedSet = frame.pinned.slice();
      gpu.pinned.fill(0);
      for (const index of pinnedSet) if (index < n) gpu.pinned[index] = 1;
      gpu.pinnedAttribute.needsUpdate = true;
      pinnedChanged = true;
    }
    if (!haveFrame) {
      haveFrame = true;
      display.set(target);
      if (autoFit) fitNow(0);
      if (pendingFly !== null) {
        flyAtRest = pendingFly;
        select(pendingFly, { fly: true });
      }
    }
    if (!frame.running && flyAtRest !== null) {
      const again = flyAtRest;
      flyAtRest = null;
      if (emphasisState.selected === again) select(again, { fly: true });
    }
    if (!frame.running) {
      rememberLayout(data.key, mode, target);
      if (pinnedChanged || pinnedSet.length > 0) writePins();
      pinnedChanged = false;
    }
    status();
    request();
  };

  /** Starts the layout of a mode; returns where its notes begin (the remembered rest, or the seeds). */
  const startLayout = (forMode: LivingMode): Float32Array => {
    layout?.kill();
    layout = null;
    const remembered = recallLayout(data.key, forMode, n);
    const cluster = new Int32Array(model.nodeCluster);
    const dims = forMode === "globe" ? (3 as const) : (2 as const);
    const begin =
      remembered ??
      livingSeeds({ dims, count: n, cluster, clusterArea, linkDistance: forces.linkDistance });
    const init = {
      dims,
      count: n,
      seeds: remembered,
      cluster,
      clusterArea,
      edges,
      weights,
      restLengths: null,
      pins: readPins(forMode),
      forces,
      start: remembered ? ("rest" as const) : reduced ? ("settled" as const) : ("live" as const)
    };
    layoutRunning = true;
    let made: LivingLayout | null = null;
    try {
      made = options.createLayout(
        init,
        (frame) => {
          if (made) onFrame(frame, forMode, made);
        },
        () => {
          if (!disposed && made === layout) callbacks.onFailure("layout");
        }
      );
    } catch {
      callbacks.onFailure("layout");
      return begin;
    }
    layout = made;
    if (!active) made.pause(true);
    return begin;
  };
  disposer.add(() => {
    layout?.kill();
    layout = null;
  });

  let insideNow = false;
  let nearAreaNow: number | null = null;
  const status = () => {
    const next: LivingStatus = {
      running: layoutRunning,
      pinned: pinnedSet.length,
      inside: insideNow,
      nearArea: insideNow ? nearAreaNow : null
    };
    const key = `${next.running}|${next.pinned}|${next.inside}|${next.nearArea}`;
    if (key === lastStatus) return;
    lastStatus = key;
    callbacks.onStatus(next);
  };

  // ---------------------------------------------------------------- camera
  const aspect = () => width / Math.max(1, height);
  const minDistance = () =>
    distanceForPixels(config.camera.maxSpacing / forces.linkDistance, height, config.camera.fov);
  const maxDistance = () => fitDistance * config.camera.maxFitFactor;
  const clampDistance = (state: CameraState) => {
    state.distance = Math.min(maxDistance(), Math.max(minDistance(), state.distance));
    return state;
  };

  const shownIndices = () => {
    const list: number[] = [];
    for (let i = 0; i < n; i += 1) if (targets.note[i]! > 0) list.push(i);
    return list.length > 0 ? list : Array.from({ length: n }, (_, i) => i);
  };
  /** A note without a place in a library with places: it stands outside the body (the physics). */
  const looseNote = (i: number) => clusterCount > 0 && model.nodeCluster[i]! < 0;

  /** The fitted view of what is drawn, for the mode's angles, inside the frame less its insets. */
  const fitted = (source: Float32Array, forGlobe: boolean): CameraState => {
    // The container's size now, not the last one the observer reported.
    syncSize();
    const shown = shownIndices();
    // The body is the notes with a place; those without stand round it and widen the plane's frame
    // by a modest margin at most (`camera.looseReach`).
    const body = shown.filter((i) => !looseNote(i));
    const indices = body.length > 0 ? body : shown;
    const outside = body.length > 0 ? shown.filter(looseNote) : [];
    if (!forGlobe) {
      // The body of the picture fills the frame; a few stragglers far out may be cut. The body
      // keeps room round it for the territories' edge and the names.
      const bounds = robustBounds(
        source,
        indices,
        config.camera.flatShare,
        config.camera.flatReach
      );
      if (!bounds) return { ...cam };
      const pad = config.camera.flatPad * forces.linkDistance;
      for (let k = 0; k < 2; k += 1) {
        bounds.min[k]! -= pad;
        bounds.max[k]! += pad;
      }
      const reach = config.camera.looseReach * forces.linkDistance;
      const dot = config.camera.looseDot * forces.linkDistance;
      const body = { min: [...bounds.min], max: [...bounds.max] };
      for (const i of outside)
        for (let k = 0; k < 2; k += 1) {
          const at = source[i * 3 + k]!;
          bounds.min[k] = Math.min(bounds.min[k]!, Math.max(at - dot, body.min[k]! - reach));
          bounds.max[k] = Math.max(bounds.max[k]!, Math.min(at + dot, body.max[k]! + reach));
        }
      const view = fitFlatInset(bounds, width, height, insets, config.camera.fov);
      return { ...view, azimuth: 0, polar: flatPolar };
    }
    // The ball's own centre (the one the orbit turns about) in the middle of the inner frame, the
    // body as the eye sees it (its notes' spread across the view, perspective included) filling
    // the free area's narrower side. The notes without a place stand just beyond it.
    const sphere = bodySphere(source, indices, config.camera.ballShare);
    return fitBallInset(
      source,
      indices,
      sphere.centre,
      {
        azimuth: mode === "globe" && globe > 0.5 ? cam.azimuth : config.camera.globeAzimuth,
        polar: mode === "globe" && globe > 0.5 ? cam.polar : config.camera.globePolar
      },
      width,
      height,
      insets,
      config.camera.fov,
      1 / config.camera.fitMargin,
      config.camera.ballFitShare,
      outside,
      config.camera.looseEdge,
      config.camera.looseShrink
    );
  };

  const fitNow = (duration: number) => {
    const view = fitted(morph ? target : display, mode === "globe");
    fitDistance = view.distance;
    moveCamera(view, duration);
  };

  const moveCamera = (to: CameraState, duration: number) => {
    clampDistance(to);
    tween = new CameraTween(cam, to, reduced ? 0 : duration, now());
    inertia = null;
    request();
  };

  /**
   * The lens widens as the eye enters the globe, so from inside one sees around as well as ahead; the
   * fit and the fly keep the base lens, which is what frames the ball from outside.
   */
  let viewFov: number = config.camera.fov;
  /** How far the eye is inside the ball: 0 outside, 1 well inside (the lens and the pivot follow it). */
  let insideShare = 0;
  const updateFov = () => {
    let inside = 0;
    if (globe > 0 && ballRadius > 0) {
      const eye = cameraPosition(cam);
      const away =
        Math.hypot(eye[0] - ballCentre[0], eye[1] - ballCentre[1], eye[2] - ballCentre[2]) /
        ballRadius;
      inside = globe * smoothstep(config.camera.insideFrom, config.camera.insideTo, away);
    }
    insideShare = inside;
    viewFov = config.camera.fov + (config.camera.insideFov - config.camera.fov) * inside;
  };

  /**
   * What the globe turns about: the chosen note; else the ball's own centre while the eye is
   * outside, blending (with the lens's inside measure) into the point ahead once it is inside.
   */
  const pivotNow: Vec3 = [0, 0, 0];
  const pivot = (): Vec3 => {
    const chosen = emphasisState.selected;
    if (chosen !== null && haveFrame) {
      pivotNow[0] = display[chosen * 3]!;
      pivotNow[1] = display[chosen * 3 + 1]!;
      pivotNow[2] = display[chosen * 3 + 2]!;
      return pivotNow;
    }
    pivotNow[0] = ballCentre[0] + (cam.tx - ballCentre[0]) * insideShare;
    pivotNow[1] = ballCentre[1] + (cam.ty - ballCentre[1]) * insideShare;
    pivotNow[2] = ballCentre[2] + (cam.tz - ballCentre[2]) * insideShare;
    return pivotNow;
  };

  const applyCamera = () => {
    updateFov();
    camera.fov = viewFov;
    const position = cameraPosition(cam);
    camera.position.set(position[0], position[1], position[2]);
    camera.up.set(0, 1, 0);
    camera.lookAt(cam.tx, cam.ty, cam.tz);
    camera.near = Math.max(cam.distance * 0.002, 0.01);
    camera.far = cam.distance * 20 + 1e5;
    camera.aspect = aspect();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  };

  const touched = () => {
    lastInput = now();
    autoFit = false;
    tween = null;
    if (showTurn !== "pending") showTurn = "done";
  };

  // ---------------------------------------------------------------- frame
  const request = () => {
    if (!raf && !disposed && active) raf = requestAnimationFrame(frame);
  };

  const syncSize = () => {
    if (wrapper.clientWidth !== width || wrapper.clientHeight !== height) resize();
  };
  const resize = () => {
    const nextWidth = wrapper.clientWidth;
    const nextHeight = wrapper.clientHeight;
    if (nextWidth === 0 || nextHeight === 0) return;
    restFit = null;
    // A view the person moved stays where it is on the page while the frame changes size (the
    // status line coming under the canvas with a first pin): the notes do not jump. An untouched
    // view fits the new frame instead (`frame`); a camera already flying lands where it was sent.
    if (!autoFit && !tween && haveFrame)
      keepOnResize(cam, { width, height }, { width: nextWidth, height: nextHeight }, viewFov);
    width = nextWidth;
    height = nextHeight;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    overlay.width = Math.round(width * pixelRatio);
    overlay.height = Math.round(height * pixelRatio);
    gpu.setSize(width * pixelRatio, height * pixelRatio);
    request();
  };
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  observer?.observe(wrapper);
  disposer.add(() => observer?.disconnect());

  const followPositions = (elapsed: number, time: number): boolean => {
    if (!haveFrame) return false;
    if (morph) {
      const t = reduced ? 1 : Math.min(1, (time - morph.start) / morph.duration);
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const follow = 1 - Math.exp(-elapsed / config.follow.morphTau);
      for (let k = 0; k < n * 3; k += 1) {
        morphGoal[k]! += (target[k]! - morphGoal[k]!) * follow;
        display[k] = morphFrom[k]! + (morphGoal[k]! - morphFrom[k]!) * eased;
      }
      if (t >= 1) morph = null;
      return true;
    }
    const grabbed = drag?.grabbed ? drag.node : -1;
    const keep = reduced ? 0 : Math.exp(-elapsed / config.follow.tau);
    const keepGrabbed = reduced ? 0 : Math.exp(-elapsed / config.follow.grabbedTau);
    let moving = false;
    const epsilon = config.follow.epsilon;
    for (let i = 0; i < n; i += 1) {
      const k = i === grabbed ? keepGrabbed : keep;
      for (let c = 0; c < 3; c += 1) {
        const at = i * 3 + c;
        const gap = target[at]! - display[at]!;
        if (gap > epsilon || gap < -epsilon) {
          display[at] = target[at]! - gap * k;
          moving = true;
        } else display[at] = target[at]!;
      }
    }
    return moving;
  };

  const easeEmphasis = (elapsed: number): boolean => {
    const step = reduced ? 1 : elapsed / config.emphasis.duration;
    let moving = false;
    const toward = (current: number, goal: number) => {
      if (current === goal) return goal;
      moving = true;
      return goal > current ? Math.min(goal, current + step) : Math.max(goal, current - step);
    };
    for (let i = 0; i < n; i += 1) noteStrength[i] = toward(noteStrength[i]!, targets.note[i]!);
    const state = gpu.relationState;
    for (let e = 0; e < m; e += 1) {
      state[2 * e] = toward(state[2 * e]!, targets.relation[e]!);
      state[2 * e + 1] = toward(state[2 * e + 1]!, targets.hot[e]!);
    }
    for (let a = 0; a < areaCount; a += 1)
      areaStrength[a] = toward(areaStrength[a]!, targets.area[a]!);
    let spotMoving = false;
    for (let i = 0; i < n; i += 1) {
      const before = gpu.spot[i]!;
      const after = toward(before, targets.spot[i]!);
      if (after !== before) {
        gpu.spot[i] = after;
        spotMoving = true;
      }
    }
    if (spotMoving) gpu.spotAttribute.needsUpdate = true;
    ringAlpha = toward(ringAlpha, emphasisState.selected !== null ? 1 : 0);
    if (moving || emphasisMoving) gpu.relationStateAttribute.needsUpdate = true;
    emphasisMoving = moving;
    return moving;
  };

  const writeTexture = () => {
    const data4 = gpu.textureData;
    for (let i = 0; i < n; i += 1) {
      data4[i * 4] = display[i * 3]!;
      data4[i * 4 + 1] = display[i * 3 + 1]!;
      data4[i * 4 + 2] = display[i * 3 + 2]!;
      data4[i * 4 + 3] = noteStrength[i]!;
    }
    gpu.texture.needsUpdate = true;
  };

  /**
   * Per note: 1 a stray, a note with a place but none of its ramo's notes within
   * `territory.strayReach` link distances (one left far from its ramo, by the layout or by the
   * person's pin). A stray makes no territory and does not pull its ramo's middle (its name, its
   * cloud) toward it; a pinned stray is tethered to its ramo's edge.
   */
  const strayNow = new Uint8Array(n);
  const strayCells = new Map<number, number[]>();
  const measureStrays = () => {
    const reach = config.territory.strayReach * forces.linkDistance;
    for (const list of strayCells.values()) list.length = 0;
    const cellOf = (x: number, y: number, z: number) =>
      (Math.floor(x / reach) + 512) * 1048576 +
      (Math.floor(y / reach) + 512) * 1024 +
      (Math.floor(z / reach) + 512);
    for (let i = 0; i < n; i += 1) {
      if (model.nodeArea[i]! < 0 || targets.note[i]! <= 0) continue;
      const key = cellOf(display[i * 3]!, display[i * 3 + 1]!, display[i * 3 + 2]!);
      let list = strayCells.get(key);
      if (!list) strayCells.set(key, (list = []));
      list.push(i);
    }
    let changed = false;
    for (let i = 0; i < n; i += 1) {
      let stray = 0;
      const area = model.nodeArea[i]!;
      if (area >= 0 && targets.note[i]! > 0) {
        stray = 1;
        const x = display[i * 3]!;
        const y = display[i * 3 + 1]!;
        const z = display[i * 3 + 2]!;
        const cx = Math.floor(x / reach);
        const cy = Math.floor(y / reach);
        const cz = Math.floor(z / reach);
        search: for (let dx = -1; dx <= 1; dx += 1)
          for (let dy = -1; dy <= 1; dy += 1)
            for (let dz = -1; dz <= 1; dz += 1) {
              const list = strayCells.get(
                (cx + dx + 512) * 1048576 + (cy + dy + 512) * 1024 + (cz + dz + 512)
              );
              if (!list) continue;
              for (const j of list) {
                if (j === i || model.nodeArea[j] !== area) continue;
                const d2 =
                  (display[j * 3]! - x) ** 2 +
                  (display[j * 3 + 1]! - y) ** 2 +
                  (display[j * 3 + 2]! - z) ** 2;
                if (d2 <= reach * reach) {
                  stray = 0;
                  break search;
                }
              }
            }
      }
      if (strayNow[i] !== stray) {
        strayNow[i] = stray;
        changed = true;
      }
    }
    if (changed) gpu.setTerritory(strayNow);
  };

  const ballCentre: Vec3 = [0, 0, 0];
  let ballRadius = 0;
  /** Each topic's and area's middle and spread, and the whole picture's ball. */
  const measureGroups = () => {
    clusterSums.fill(0);
    areaSums.fill(0);
    for (let i = 0; i < n; i += 1) {
      // Only what is drawn (or still fading out): a filtered ramo's middle follows the notes left.
      const strength = noteStrength[i]!;
      if (targets.note[i]! <= 0 && strength < 0.01) continue;
      const x = display[i * 3]!;
      const y = display[i * 3 + 1]!;
      const z = display[i * 3 + 2]!;
      const squared = x * x + y * y + z * z;
      // A stray (far from its ramo) does not pull its topic's or ramo's middle toward it.
      if (strayNow[i]) continue;
      const c = model.nodeCluster[i]!;
      if (c >= 0) {
        clusterSums[c * 6]! += x;
        clusterSums[c * 6 + 1]! += y;
        clusterSums[c * 6 + 2]! += z;
        clusterSums[c * 6 + 3]! += squared;
        clusterSums[c * 6 + 4]! += 1;
        clusterSums[c * 6 + 5]! += strength;
      }
      const a = model.nodeArea[i]!;
      if (a >= 0) {
        areaSums[a * 6]! += x;
        areaSums[a * 6 + 1]! += y;
        areaSums[a * 6 + 2]! += z;
        areaSums[a * 6 + 3]! += squared;
        areaSums[a * 6 + 4]! += 1;
        areaSums[a * 6 + 5]! += strength;
      }
    }
    // The ball: its body's centre and radius (stragglers aside), eased so it never jitters while
    // the layout settles. The fit, the rim, the depth cue and the orbit all use this one ball.
    let shown = 0;
    for (let i = 0; i < n; i += 1)
      if (targets.note[i]! > 0 && !looseNote(i)) ballMembers[shown++] = i;
    const members = shown > 0 ? ballMembers.subarray(0, shown) : allMembers;
    const ball = bodySphere(display, members, config.camera.ballShare, ballScratch);
    const k = ballRadius === 0 ? 1 : 1 - Math.exp(-frameElapsed / config.camera.ballTau);
    for (let c = 0; c < 3; c += 1)
      ballCentre[c] = ballCentre[c]! + (ball.centre[c]! - ballCentre[c]!) * k;
    ballRadius += (ball.radius - ballRadius) * k;
  };
  const ballMembers = new Uint32Array(n);
  const allMembers = Uint32Array.from({ length: n }, (_, i) => i);
  const ballScratch = new Uint32Array(256);
  let frameElapsed = 16;

  const spread = (sums: Float64Array, k: number): [number, number, number, number] => {
    const count = sums[k * 6 + 4]!;
    if (count === 0) return [NaN, NaN, NaN, 0];
    const x = sums[k * 6]! / count;
    const y = sums[k * 6 + 1]! / count;
    const z = sums[k * 6 + 2]! / count;
    const variance = Math.max(0, sums[k * 6 + 3]! / count - x * x - y * y - z * z);
    return [x, y, z, Math.sqrt(variance)];
  };

  /** Projects every note to the screen (CSS px) with three's matrices, without allocating. */
  const project = (ppu: number) => {
    const view = camera.matrixWorldInverse.elements;
    const proj = camera.projectionMatrix.elements;
    const zoomScale = noteZoomScale(spacing);
    const sizeScale = density * look.noteSize;
    let shown = 0;
    haloCover = 0;
    inFrame = 0;
    visibleNow = 0;
    for (let i = 0; i < n; i += 1) {
      const x = display[i * 3]!;
      const y = display[i * 3 + 1]!;
      const z = display[i * 3 + 2]!;
      const vx = view[0]! * x + view[4]! * y + view[8]! * z + view[12]!;
      const vy = view[1]! * x + view[5]! * y + view[9]! * z + view[13]!;
      const vz = view[2]! * x + view[6]! * y + view[10]! * z + view[14]!;
      const depth = -vz;
      if (depth <= 1e-3 || noteStrength[i]! < 0.002) {
        marks.live[i] = 0;
        nameStrength[i] = 0;
        onScreen[i] = 0;
        continue;
      }
      const cx = proj[0]! * vx + proj[8]! * vz;
      const cy = proj[5]! * vy + proj[9]! * vz;
      const w = -vz;
      const sx = ((cx / w + 1) / 2) * width;
      const sy = ((1 - cy / w) / 2) * height;
      const perspective = cam.distance / depth;
      const far = globe > 0 ? globe * depthFar(depth, ballDepth, ballRadius) : 0;
      marks.x[i] = sx;
      marks.y[i] = sy;
      marks.depth[i] = depth;
      marks.radius[i] =
        noteScreenRadius(
          noteBase(model.degree[i]!) * sizeScale,
          zoomScale,
          perspective,
          globe,
          far,
          darkTheme ? config.notes.minRadius : config.notes.lightMinRadius,
          insideShare
        ) *
        (1 + (config.notes.spotGrow - 1) * gpu.spot[i]!);
      const whole = noteStrength[i]! * nearFade(depth, forces.linkDistance, globe);
      nameStrength[i] = whole;
      marks.live[i] = whole > 0.05 ? 1 : 0;
      spacingOf[i] = ppu * forces.linkDistance * (globe > 0 ? 1 + (perspective - 1) * globe : 1);
      farOf[i] = far;
      nameScale[i] =
        1 +
        (config.labels.nearGrow - 1) * insideShare * smoothstep(1, 2.5, spacingOf[i]! / spacing);
      const visible = sx > -20 && sy > -20 && sx < width + 20 && sy < height + 20;
      onScreen[i] = visible ? 1 : 0;
      if (sx >= 0 && sy >= 0 && sx <= width && sy <= height && targets.note[i]! > 0) {
        inFrame += 1;
        if (noteStrength[i]! * nearFade(depth, forces.linkDistance, globe) >= visibleFloor)
          visibleNow += 1;
      }
      if (visible) {
        shown += 1;
        const halo = marks.radius[i]! * config.notes.haloScale;
        haloCover += halo * halo * noteStrength[i]!;
      }
    }
    haloCover = (haloCover * Math.PI) / Math.max(1, width * height);
    return shown;
  };

  let ballDepth = 0;
  let inFrame = 0;
  let visibleNow = 0;
  /** The halos' summed share of the screen this frame. */
  let haloCover = 0;
  const projectPoint = (
    x: number,
    y: number,
    z: number
  ): { x: number; y: number; depth: number } | null => {
    const view = camera.matrixWorldInverse.elements;
    const proj = camera.projectionMatrix.elements;
    const vx = view[0]! * x + view[4]! * y + view[8]! * z + view[12]!;
    const vy = view[1]! * x + view[5]! * y + view[9]! * z + view[13]!;
    const vz = view[2]! * x + view[6]! * y + view[10]! * z + view[14]!;
    if (-vz <= 1e-3) return null;
    const cx = proj[0]! * vx + proj[8]! * vz;
    const cy = proj[5]! * vy + proj[9]! * vz;
    return { x: ((cx / -vz + 1) / 2) * width, y: ((1 - cy / -vz) / 2) * height, depth: -vz };
  };

  /** Back to front in the globe, so a near dot is drawn over a far one; one pass of buckets. */
  const bucketCount = 256;
  const buckets = new Uint32Array(bucketCount + 1);
  const bucketOf = new Uint16Array(n);
  let ordered = false;
  const sortByDepth = () => {
    if (globe <= 0) {
      if (ordered) {
        for (let i = 0; i < n; i += 1) gpu.order[i] = i;
        gpu.orderAttribute.needsUpdate = true;
        ordered = false;
      }
      return;
    }
    let near = Infinity;
    let far = -Infinity;
    for (let i = 0; i < n; i += 1) {
      const depth = marks.depth[i]!;
      if (depth < near) near = depth;
      if (depth > far) far = depth;
    }
    const span = Math.max(far - near, 1e-6);
    buckets.fill(0);
    for (let i = 0; i < n; i += 1) {
      const bucket = Math.min(
        bucketCount - 1,
        Math.floor(((far - marks.depth[i]!) / span) * bucketCount)
      );
      bucketOf[i] = bucket;
      buckets[bucket + 1]! += 1;
    }
    for (let b = 0; b < bucketCount; b += 1) buckets[b + 1]! += buckets[b]!;
    for (let i = 0; i < n; i += 1) gpu.order[buckets[bucketOf[i]!]!++] = i;
    gpu.orderAttribute.needsUpdate = true;
    ordered = true;
  };

  /** The ramos' territories' wash for this zoom and theme. */
  const updateTerritories = () => {
    const t = config.territory;
    const near = mix(1, t.nearShare, smoothstep(t.nearFrom, t.nearTo, spacing));
    const gone = 1 - smoothstep(260, 420, spacing);
    // The plane's territories are a projection: the globe draws its ramos as clouds instead, and
    // the morph cross-fades one into the other.
    const flat = 1 - globe;
    // A ramo in focus keeps a light wash, so its dots read over it (its contour stays).
    const level =
      emphasisState.focusArea !== null && emphasisState.spotlight === null
        ? t.focusWash
        : darkTheme
          ? t.dark
          : t.light;
    const wash = level * near * gone * (1 - 0.75 * insideShare) * flat;
    gpu.uniforms.uWash!.value = areaCount > 0 ? wash : 0;
    gpu.uniforms.uContour!.value =
      (darkTheme ? t.contour : t.contourLight) * near * gone * (1 - insideShare) * flat;
    gpu.uniforms.uSplat!.value = t.radius * forces.linkDistance;
    // The edge follows the field smoothed over half a splat (in the field's texels).
    gpu.uniforms.uBlur!.value = Math.min(
      t.smoothMax,
      0.5 * t.radius * spacing * pixelRatio * t.resolution * t.smooth
    );
  };

  /**
   * The globe's ramos as volumes: a cloud per topic and a broader one per ramo at the 3D middle of
   * the notes drawn, as large as their spread, fogged on the ball's far side, faint once the eye is
   * inside it, at the notes' mean emphasis, and in at the globe's share of the morph.
   */
  const updateGlows = () => {
    const g = config.glow;
    const nearing = smoothstep(g.nearFrom, g.nearTo, cam.distance / Math.max(fitDistance, 1e-6));
    const gain =
      (darkTheme ? g.dark : g.light) *
      globe *
      mix(1, g.nearGain, nearing) *
      mix(1, g.insideGain, insideShare);
    gpu.uniforms.uGlowGain!.value = gain;
    if (gain <= 0.001) {
      gpu.glowCount = 0;
      return;
    }
    const eye = cameraPosition(cam);
    const forward = cameraBasis(cam).forward;
    const { centre, radius, colour, weight } = gpu.glow;
    let count = 0;
    const put = (
      sums: Float64Array,
      k: number,
      area: number,
      sigmaShare: number,
      scale: number
    ) => {
      const notes = sums[k * 6 + 4]!;
      const [x, y, z, rms] = spread(sums, k);
      if (Number.isNaN(x)) return;
      const sigma = Math.max(rms * sigmaShare, g.minSigma * forces.linkDistance);
      const dx = x - eye[0];
      const dy = y - eye[1];
      const dz = z - eye[2];
      const depth = dx * forward[0] + dy * forward[1] + dz * forward[2];
      const far = depthFar(depth, ballDepth, ballRadius);
      const away = Math.hypot(dx, dy, dz) / sigma;
      weight[count] = glowWeight(notes, sums[k * 6 + 5]! / notes, far, away) * scale;
      centre[count * 3] = x;
      centre[count * 3 + 1] = y;
      centre[count * 3 + 2] = z;
      radius[count] = 3 * sigma;
      colour.set(gpu.areaRgb(area), count * 3);
      count += 1;
    };
    for (let c = 0; c < clusterCount; c += 1)
      if (clusterSums[c * 6 + 4]! >= g.clusterMin)
        put(clusterSums, c, model.clusterArea[c]!, g.clusterSigma, 1);
    for (let a = 0; a < areaCount; a += 1) put(areaSums, a, a, g.areaSigma, g.areaWeight);
    gpu.glowCount = count;
    gpu.glowsChanged();
    // The ball's limb (none from inside it).
    const at = projectPoint(ballCentre[0], ballCentre[1], ballCentre[2]);
    const screen = gpu.uniforms.uBallScreen!.value as Float32Array;
    if (at) {
      const ppu = pixelsPerUnit(cam.distance, height, viewFov);
      screen[0] = at.x * pixelRatio;
      screen[1] = (height - at.y) * pixelRatio;
      screen[2] = ballRadius * g.limbReach * ppu * (cam.distance / at.depth) * pixelRatio;
    }
    gpu.uniforms.uLimb!.value = at ? g.limb * (1 - insideShare) : 0;
  };

  const updateGroupsOnScreen = (ppu: number) => {
    for (let c = 0; c < clusterCount; c += 1) {
      const [x, y, z, rms] = spread(clusterSums, c);
      const at = Number.isNaN(x) ? null : projectPoint(x, y, z);
      clusterX[c] = at ? at.x : NaN;
      clusterY[c] = at ? at.y : NaN;
      clusterRadius[c] = at ? rms * ppu * (cam.distance / at.depth) : 0;
      clusterFarOf[c] = at && globe > 0 ? globe * depthFar(at.depth, ballDepth, ballRadius) : 0;
    }
    for (let a = 0; a < areaCount; a += 1) {
      const [x, y, z, rms] = spread(areaSums, a);
      const at = Number.isNaN(x) ? null : projectPoint(x, y, z);
      areaX[a] = at ? at.x : NaN;
      areaY[a] = at ? at.y : NaN;
      areaRadius[a] = at ? rms * ppu * (cam.distance / at.depth) : 0;
      const far = at && globe > 0 ? globe * depthFar(at.depth, ballDepth, ballRadius) : 0;
      // Behind the ball's middle an area keeps its name, quieter in ink (`areaFar`).
      areaShown[a] = areaStrength[a]!;
      areaFarOf[a] = far;
    }
    // In the globe from outside, a ramo's name stands at the middle of its notes as the eye sees
    // them, weighted toward the near side: over its own dots, never over a cluster in front of it.
    const blend = globe * (1 - insideShare);
    if (blend <= 0.001) return;
    anchorSums.fill(0);
    for (let i = 0; i < n; i += 1) {
      const a = model.nodeArea[i]!;
      if (a < 0 || !marks.live[i] || strayNow[i]) continue;
      const w = (1 - config.labels.areaNearWeight * farOf[i]!) * noteStrength[i]!;
      anchorSums[a * 3]! += marks.x[i]! * w;
      anchorSums[a * 3 + 1]! += marks.y[i]! * w;
      anchorSums[a * 3 + 2]! += w;
    }
    for (let a = 0; a < areaCount; a += 1) {
      const w = anchorSums[a * 3 + 2]!;
      if (w <= 1e-6) continue;
      const x = anchorSums[a * 3]! / w;
      const y = anchorSums[a * 3 + 1]! / w;
      areaX[a] = Number.isNaN(areaX[a]!) ? x : mix(areaX[a]!, x, blend);
      areaY[a] = Number.isNaN(areaY[a]!) ? y : mix(areaY[a]!, y, blend);
    }
  };
  const anchorSums = new Float64Array(areaCount * 3);

  // ---------------------------------------------------------------- bridges' bundles
  /** Each ramo's notes (the bundles' ends measure them). */
  const areaMembers: number[][] = Array.from({ length: areaCount }, () => []);
  for (let i = 0; i < n; i += 1)
    if (model.nodeArea[i]! >= 0) areaMembers[model.nodeArea[i]!]!.push(i);
  const bundlesNow = (): BridgeBundle[] =>
    bridgeBundles(
      model,
      (edge) =>
        relationShown(model, edge, emphasisState.filter) &&
        targets.note[model.edgeA[edge]!]! > 0 &&
        targets.note[model.edgeB[edge]!]! > 0
    );
  let bundleList: BridgeBundle[] = [];
  /** The single bridges' share now (eased): 0 at the overview (the bundles stand for them), 1 near. */
  let crossShowNow = -1;

  /**
   * How far a ramo's territory reaches from its middle (`ax`, `ay`) toward a direction (`ux`, `uy`),
   * on screen: its notes near that ray (within its spread), the farthest along it, plus the
   * territory's own reach.
   */
  const edgeToward = (area: number, ax: number, ay: number, ux: number, uy: number): number => {
    const across = Math.max(areaRadius[area]! * 0.75, 6);
    let reach = 0;
    for (const i of areaMembers[area]!) {
      if (!marks.live[i] || strayNow[i] || noteStrength[i]! < 0.05) continue;
      const dx = marks.x[i]! - ax;
      const dy = marks.y[i]! - ay;
      const along = dx * ux + dy * uy;
      if (along <= reach || Math.abs(dx * uy - dy * ux) > across) continue;
      reach = along;
    }
    return reach + config.territory.reach * spacing + config.bundles.clearance;
  };

  /** Lays this frame's bundles out (ends, colours, alpha); true while their fade still moves. */
  const updateBundles = (elapsed: number): boolean => {
    const ratio = cam.distance / Math.max(fitDistance, 1e-6);
    // A chosen note, a ramo in focus or a spotlight shows its single bridges at once.
    const revealed =
      emphasisState.selected !== null ||
      emphasisState.focusArea !== null ||
      emphasisState.spotlight !== null;
    const wanted = revealed || globe > 0 ? 1 : bridgeSingles(ratio);
    crossShowNow =
      crossShowNow < 0 || reduced
        ? wanted
        : crossShowNow +
          (wanted - crossShowNow) * (1 - Math.exp(-elapsed / config.emphasis.duration));
    const moving = Math.abs(crossShowNow - wanted) > 1e-3;
    if (!moving) crossShowNow = wanted;
    gpu.uniforms.uCrossShow!.value = crossShowNow;
    const show = (1 - crossShowNow) * (1 - globe) * (1 - insideShare);
    if (show <= 0.002 || bundleList.length === 0) {
      gpu.bundleCount = 0;
      return moving;
    }
    const { from, to, colourA, colourB, width: widths, dash, alpha } = gpu.bundle;
    const level = config.bundles.alpha[darkTheme ? 0 : 1] * clamp(look.relationStrength, 0.3, 2.5);
    let count = 0;
    for (const bundle of bundleList) {
      const { a, b } = bundle;
      const ax = areaX[a]!;
      const ay = areaY[a]!;
      const bx = areaX[b]!;
      const by = areaY[b]!;
      if (Number.isNaN(ax) || Number.isNaN(bx)) continue;
      const distance = Math.hypot(bx - ax, by - ay);
      if (distance < 1) continue;
      const ux = (bx - ax) / distance;
      const uy = (by - ay) / distance;
      let ea = edgeToward(a, ax, ay, ux, uy);
      let eb = edgeToward(b, bx, by, -ux, -uy);
      // Two ramos that touch: a short arc across the place where their territories meet.
      const room = distance - ea - eb;
      const shortest = config.bundles.minLength;
      if (room < shortest) {
        const meet = ea / Math.max(ea + eb, 1e-6);
        ea = Math.max(0, distance * meet - shortest / 2);
        eb = Math.max(0, distance * (1 - meet) - shortest / 2);
      }
      from[count * 2] = ax + ux * ea;
      from[count * 2 + 1] = ay + uy * ea;
      to[count * 2] = bx - ux * eb;
      to[count * 2 + 1] = by - uy * eb;
      colourA.set(bundleInk[a] ?? [0.5, 0.5, 0.5], count * 3);
      colourB.set(bundleInk[b] ?? [0.5, 0.5, 0.5], count * 3);
      widths[count] = bundle.width;
      dash[count] = bundle.suggestedOnly ? 1 : 0;
      alpha[count] = level * show * Math.min(areaStrength[a]!, areaStrength[b]!);
      count += 1;
    }
    gpu.bundleCount = count;
    gpu.bundlesChanged();
    return moving;
  };

  const ringObstacles: Box[] = [];

  const frame = (time: number) => {
    raf = 0;
    if (disposed || !active) return;
    const started = now();
    // A capture draws between animation frames, whose clock can lag `now()`: never a negative step.
    const elapsed = lastFrameAt === 0 ? 16 : Math.min(64, Math.max(0, time - lastFrameAt));
    if (lastFrameAt !== 0) intervals.push(time - lastFrameAt);
    lastFrameAt = Math.max(lastFrameAt, time);
    frames += 1;
    frameElapsed = elapsed;
    let busy = false;

    // The camera: a tween, the wheel, inertia, the globe's idle turn, the fit that follows settling.
    if (globeTween) {
      const t = reduced ? 1 : Math.min(1, (time - globeTween.start) / globeTween.duration);
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      globe = globeTween.from + (globeTween.to - globeTween.from) * eased;
      if (t >= 1) globeTween = null;
      busy = true;
    }
    if (tween) {
      if (tween.step(time, cam)) tween = null;
      busy = true;
    }
    if (wheel.active) {
      // In the globe the wheel never stops at the nearest distance: the camera travels on, into the ball.
      const through = mode === "globe" && globe >= 1;
      const delta = wheel.advance(time, {
        ratio: cam.distance / fitDistance,
        minimum: through ? 1e-6 : minDistance() / fitDistance,
        maximum: config.camera.maxFitFactor
      });
      if (delta !== 0) {
        const about = pointOnTargetPlane(
          cam,
          (wheelAt.x / width) * 2 - 1,
          1 - (wheelAt.y / height) * 2,
          aspect(),
          viewFov
        );
        const factor = Math.exp(delta);
        const floor = minDistance();
        const wanted = cam.distance * factor;
        if (through && factor > 1 && insideShare < 0.5 && emphasisState.selected === null) {
          // Out, from outside the ball: the target walks back onto the ball's centre as the
          // distance returns to the fit, so a zoom in about the pointer never strands the ball.
          const before = cam.distance;
          const after = before * factor;
          const back =
            before >= fitDistance || after >= fitDistance
              ? 0
              : (fitDistance - after) / (fitDistance - before);
          cam.tx = ballCentre[0] + (cam.tx - ballCentre[0]) * back;
          cam.ty = ballCentre[1] + (cam.ty - ballCentre[1]) * back;
          cam.tz = ballCentre[2] + (cam.tz - ballCentre[2]) * back;
          cam.distance = after;
        } else if (through && factor < 1 && wanted < floor) {
          // Down to the nearest distance about the pointer, then the rest as a dolly along its ray:
          // the target travels with the camera, so orbiting still turns about what is ahead.
          zoomAbout(cam, Math.min(1, floor / cam.distance), about);
          const eye = cameraPosition(cam);
          const ray: Vec3 = [about[0] - eye[0], about[1] - eye[1], about[2] - eye[2]];
          const length = Math.hypot(ray[0], ray[1], ray[2]) || 1;
          const travel = (floor - wanted) * config.camera.dollyShare;
          cam.tx += (ray[0] / length) * travel;
          cam.ty += (ray[1] / length) * travel;
          cam.tz += (ray[2] / length) * travel;
          // The point ahead stays inside the ball: the eye never passes out through its far side
          // into the empty dark beyond.
          const ox = cam.tx - ballCentre[0];
          const oy = cam.ty - ballCentre[1];
          const oz = cam.tz - ballCentre[2];
          const away = Math.hypot(ox, oy, oz);
          const reach = ballRadius * config.camera.aheadReach;
          if (away > reach && away > 0) {
            cam.tx = ballCentre[0] + (ox / away) * reach;
            cam.ty = ballCentre[1] + (oy / away) * reach;
            cam.tz = ballCentre[2] + (oz / away) * reach;
          }
        } else zoomAbout(cam, factor, about);
      }
      busy = true;
    }
    if (inertia && !pointer) {
      const decay = Math.exp(-elapsed / config.camera.inertiaDecay);
      if (inertia.kind === "pan")
        panBy(cam, inertia.vx * elapsed, inertia.vy * elapsed, height, viewFov);
      else orbitBy(cam, inertia.vx * elapsed, inertia.vy * elapsed, pivot());
      inertia.vx *= decay;
      inertia.vy *= decay;
      if (Math.hypot(inertia.vx, inertia.vy) < 0.005) inertia = null;
      busy = true;
    }
    // The globe's first-show turn: once the ball is shown (and after the plane's morph into it) it
    // turns `showTurn` over `showTurnMs`, easing out into the idle turn's own speed, so its
    // parallax tells the eye at once that it is a volume. Any input stops it.
    if (showTurn === "pending" && mode === "globe" && globe >= 1 && haveFrame && !morph) {
      showTurn = reduced ? "done" : { start: time, last: 0 };
      if (reduced) lastInput = time;
    }
    const idleSpeed = (2 * Math.PI) / (config.camera.idleTurnSeconds * 1000);
    if (showTurn !== "pending" && showTurn !== "done") {
      if (mode !== "globe" || pointer || emphasisState.selected !== null) showTurn = "done";
      else {
        const t = Math.min(1, (time - showTurn.start) / config.camera.showTurnMs);
        const angle =
          showTurnAngle(t) * config.camera.showTurn + idleSpeed * t * config.camera.showTurnMs;
        orbitAbout(cam, angle - showTurn.last, 0, ballCentre);
        showTurn.last = angle;
        busy = true;
        if (t >= 1) {
          showTurn = "done";
          // The idle turn carries on at once, at the speed the first turn eased into.
          lastInput = time - config.camera.idleDelay - config.camera.idleRamp;
        }
      }
    }
    if (
      mode === "globe" &&
      globe >= 1 &&
      !reduced &&
      showTurn === "done" &&
      emphasisState.selected === null &&
      emphasisState.focusArea === null &&
      !pointer
    ) {
      const quiet = time - lastInput - config.camera.idleDelay;
      if (quiet > 0) {
        const ramp = smoothstep(0, config.camera.idleRamp, quiet);
        const turn = ((ramp * 2 * Math.PI) / (config.camera.idleTurnSeconds * 1000)) * elapsed;
        // The turn is a rigid one about the ball's vertical axis, wherever the target was left.
        orbitAbout(cam, turn, 0, ballCentre);
      }
      busy = true;
    }
    if (autoFit && haveFrame && !tween && !morph) {
      // Until the person moves the camera, it keeps the settling picture framed, and lands on it.
      // The globe at rest keeps the distance it landed on while it turns: its body is not a
      // perfect ball, and a fit taken at each angle would breathe.
      const view = fitted(display, mode === "globe");
      if (mode === "globe" && !layoutRunning) {
        if (restFit === null) restFit = view.distance;
        else view.distance = restFit;
      } else restFit = null;
      fitDistance = view.distance;
      const k = 1 - Math.exp(-elapsed / 280);
      const off =
        Math.abs(Math.log(view.distance / cam.distance)) +
        Math.hypot(view.tx - cam.tx, view.ty - cam.ty, view.tz - cam.tz) / view.distance;
      if (layoutRunning || off > 1e-4) {
        cam.tx += (view.tx - cam.tx) * k;
        cam.ty += (view.ty - cam.ty) * k;
        cam.tz += (view.tz - cam.tz) * k;
        cam.distance *= Math.pow(view.distance / cam.distance, k);
        busy = true;
      }
    }
    applyCamera();

    displayMoving = followPositions(elapsed, time);
    if (displayMoving) busy = true;
    if (easeEmphasis(elapsed)) busy = true;
    writeTexture();
    if (displayMoving || !straysMeasured || emphasisMoving) {
      measureStrays();
      straysMeasured = true;
    }

    // What the frame shows from where the camera stands.
    const ppu = pixelsPerUnit(cam.distance, height, viewFov);
    spacing = ppu * forces.linkDistance;
    measureGroups();
    const back = cameraBasis(cam).forward;
    const position = cameraPosition(cam);
    ballDepth =
      (ballCentre[0] - position[0]) * back[0] +
      (ballCentre[1] - position[1]) * back[1] +
      (ballCentre[2] - position[2]) * back[2];
    const shown = project(ppu);
    let relationsOnScreen = 0;
    let bridgesOnScreen = 0;
    let ink = 0;
    for (let e = 0; e < m; e += 1) {
      const a = model.edgeA[e]!;
      const b = model.edgeB[e]!;
      if ((!onScreen[a] && !onScreen[b]) || targets.relation[e]! === 0) continue;
      relationsOnScreen += 1;
      bridgesOnScreen += crossEdge[e]!;
      const length = Math.hypot(marks.x[a]! - marks.x[b]!, marks.y[a]! - marks.y[b]!);
      ink += Math.min(length, Math.max(width, height)) * relationLengthFade(length);
    }
    // The lines' summed ink over the screen: a hairball is quieter line by line, never a white sheet.
    const inkCover = (ink * config.relations.width) / Math.max(1, width * height);
    const strengthFactor = clamp(look.relationStrength, 0.3, 2.5);
    const wanted = Math.min(
      0.85,
      relationAlpha(relationsOnScreen, spacing) *
        coverageGain(inkCover, config.relations.inkKnee) *
        (darkTheme ? 1 : config.relations.lightGain) *
        strengthFactor
    );
    gpu.setRelationStyle(
      config.relations.width * clamp(Math.sqrt(strengthFactor), 0.8, 1.6),
      look.arrows
    );
    relationAlphaNow =
      relationAlphaNow === 0 || reduced
        ? wanted
        : relationAlphaNow + (wanted - relationAlphaNow) * (1 - Math.exp(-elapsed / 160));
    if (Math.abs(relationAlphaNow - wanted) > 1e-4) busy = true;
    sortByDepth();
    updateTerritories();
    updateGroupsOnScreen(ppu);
    updateGlows();
    if (updateBundles(elapsed)) busy = true;
    // The bridges' floor: quieter the more there are, never a hairball (`relations.crossK`).
    const r = config.relations;
    gpu.uniforms.uCrossFloor!.value =
      clamp(r.crossK / Math.sqrt(Math.max(1, bridgesOnScreen)), r.crossMin, r.crossMax) *
      (darkTheme ? 1 : r.crossLight) *
      strengthFactor;

    const u = gpu.uniforms;
    u.uPixelRatio!.value = pixelRatio;
    u.uNoteScale!.value = noteZoomScale(spacing);
    u.uDensity!.value = density * look.noteSize;
    u.uInside!.value = insideShare;
    u.uChosen!.value = emphasisState.selected ?? -1;
    u.uGlobe!.value = globe;
    u.uTargetDepth!.value = cam.distance;
    (u.uBall!.value as { set(x: number, y: number): void }).set(ballDepth, ballRadius);
    (u.uNear!.value as { set(x: number, y: number): void }).set(
      config.notes.nearFrom * forces.linkDistance,
      config.notes.nearTo * forces.linkDistance
    );
    (u.uViewport!.value as { set(x: number, y: number): void }).set(
      width * pixelRatio,
      height * pixelRatio
    );
    u.uAlpha!.value = relationAlphaNow;
    u.uHaloGain!.value = config.notes.haloStrength * coverageGain(haloCover, config.notes.haloKnee);
    u.uRingAlpha!.value = ringAlpha;
    const chosen = emphasisState.selected;
    if (chosen !== null) {
      gpu.ringIndex.setX(0, chosen);
      gpu.ringBase.setX(0, noteBase(model.degree[chosen]!));
      gpu.ringIndex.needsUpdate = true;
      gpu.ringBase.needsUpdate = true;
    }
    const arriving = advanceArrival(time);
    if (arriving) busy = true;
    gpu.render(
      renderer,
      camera,
      emphasisMoving ||
        emphasisState.selected !== null ||
        emphasisState.hovered !== null ||
        emphasisState.focusArea !== null ||
        emphasisState.hintArea !== null ||
        emphasisState.spotlight !== null ||
        emphasisState.filter.visible !== null
    );
    if (measureGpu) {
      const gl = renderer.getContext();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }

    // Names.
    ringObstacles.length = 0;
    const ringReach =
      chosen !== null ? marks.radius[chosen]! + config.ring.gap + config.ring.width + 1 : 0;
    if (chosen !== null && marks.live[chosen]) {
      const reach = ringReach - 1;
      ringObstacles.push({
        x0: marks.x[chosen]! - reach,
        y0: marks.y[chosen]! - reach,
        x1: marks.x[chosen]! + reach,
        y1: marks.y[chosen]! + reach
      });
    }
    prepareNames(chosen);
    placeWaypoints();
    for (const point of waypoints) ringObstacles.push(point.box);
    const namesMoving = names.update({
      width,
      height,
      x: marks.x,
      y: marks.y,
      radius: nameRadius,
      dot: marks.radius,
      stray: strayNow,
      live: marks.live,
      spacing: spacingOf,
      far: farOf,
      strength: nameStrength,
      scale: nameScale,
      inside: insideShare,
      forced: forcedNow,
      named: namedNow,
      awayX,
      awayY,
      soft: softObstacles,
      budget: namesBudget(),
      rank: targets.spotRank,
      frozen: globeTween !== null || morph !== null,
      level: look.names,
      globe,
      nameAll,
      clusterX,
      clusterY,
      clusterRadius,
      clusterFar: clusterFarOf,
      areaX,
      areaY,
      areaRadius,
      areaStrength: areaShown,
      areaFar: areaFarOf,
      obstacles: ringObstacles,
      ring: chosen ?? -1,
      ringReach,
      elapsed,
      instant: reduced
    });
    if (namesMoving) busy = true;
    labels.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    labels.clearRect(0, 0, width, height);
    drawTethers();
    drawGlyphs();
    names.draw(labels);
    drawWaypoints();
    void shown;
    insideAndNear();
    trackHover(time);

    work.push(now() - started);
    if (work.length > 2000) work.splice(0, 1000);
    if (intervals.length > 2000) intervals.splice(0, 1000);
    if (busy || layoutRunning || forced || wheel.active) request();
    else lastFrameAt = 0;
  };

  // ---------------------------------------------------------------- selection's arrival, names, glyphs
  /** Grows the chosen note's relations outward; true while one still grows. */
  const advanceArrival = (time: number): boolean => {
    if (!arrival) return false;
    const node = arrival.node;
    const { arrival: duration, arrivalStagger } = config.emphasis;
    const elapsed = reduced ? Infinity : time - arrival.start;
    // Each kind of relation a little later than the one before (in the legend's order).
    const kinds = new Set<number>();
    for (let k = model.start[node]!; k < model.start[node + 1]!; k += 1)
      kinds.add(model.edgeKind[model.via[k]!]!);
    const order = [...kinds].sort((a, b) => a - b);
    let growing = false;
    for (let k = model.start[node]!; k < model.start[node + 1]!; k += 1) {
      const edge = model.via[k]!;
      const delay = order.indexOf(model.edgeKind[edge]!) * arrivalStagger;
      const t = clamp((elapsed - delay) / duration, 0, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      gpu.grow[edge] = eased;
      if (eased < 1) growing = true;
    }
    gpu.growAttribute.needsUpdate = true;
    if (!growing) arrival = null;
    return growing;
  };

  const resetArrival = (next: number | null) => {
    if (arrival) {
      const node = arrival.node;
      for (let k = model.start[node]!; k < model.start[node + 1]!; k += 1)
        gpu.grow[model.via[k]!] = 1;
    }
    arrival = null;
    if (next !== null) {
      for (let k = model.start[next]!; k < model.start[next + 1]!; k += 1)
        gpu.grow[model.via[k]!] = 0;
      arrival = { node: next, start: now() };
    }
    gpu.growAttribute.needsUpdate = true;
  };

  /**
   * This frame's names: a neighbour of the chosen note is named once its line has arrived, on the
   * side away from it; the emphasised lines' near ends and their glyphs are room names keep clear of.
   */
  const prepareNames = (chosen: number | null) => {
    forcedNow.set(targets.forced);
    namedNow.set(targets.named);
    awayX.fill(0);
    awayY.fill(0);
    nameRadius.set(marks.radius);
    softObstacles.length = 0;
    glyphs.length = 0;
    const hovered = emphasisState.hovered;
    // The host's own card names the hovered note: the scene does not repeat it.
    if (options.hostHoverCard && hovered !== null && hovered !== chosen && !drag) {
      forcedNow[hovered] = 0;
      namedNow[hovered] = -1;
    }
    const centre = chosen ?? hovered;
    if (centre === null) prepareSpotlight();
    if (centre === null || !marks.live[centre]) return;
    const cx = marks.x[centre]!;
    const cy = marks.y[centre]!;
    const state = gpu.relationState;
    const placed: { x: number; y: number }[] = [];
    let samples = 0;
    for (let k = model.start[centre]!; k < model.start[centre + 1]!; k += 1) {
      const edge = model.via[k]!;
      const other = model.neighbour[k]!;
      const hot = state[2 * edge + 1]!;
      if (hot < 0.5 || !marks.live[other]) continue;
      const grown = centre === chosen ? gpu.grow[edge]! : 1;
      // A neighbour's name waits for its line to arrive (then fades in), not named by rank before.
      if (grown < 0.98 && forcedNow[other] === 1) {
        forcedNow[other] = 0;
        namedNow[other] = -1;
      }
      const ox = marks.x[other]!;
      const oy = marks.y[other]!;
      const dx = ox - cx;
      const dy = oy - cy;
      const length = Math.hypot(dx, dy);
      if (length < 1e-3) continue;
      awayX[other] = dx / length;
      awayY[other] = dy / length;
      // A short relation (a knot round the chosen note): the neighbour's name stands farther out
      // along its direction, on a thin leader, so the names fan out instead of piling up.
      const room = config.labels.knotRoom;
      if (centre === chosen && length < room)
        nameRadius[other] = Math.max(nameRadius[other]!, room - length + marks.radius[other]!);
      // The line itself, from outside the chosen note's ring to outside the neighbour's dot.
      const from = marks.radius[centre]! + 6;
      const to = length - marks.radius[other]! - 3;
      for (let d = from; d < to && samples < 900; d += 9, samples += 1) {
        const px = cx + (dx / length) * d;
        const py = cy + (dy / length) * d;
        softObstacles.push({ x0: px - 3, y0: py - 3, x1: px + 3, y1: py + 3 });
      }
      // Its kind's glyph at its middle, where the line is long enough to carry it.
      if (grown >= 1 && hot >= 0.99 && length >= config.relations.glyphMin) {
        const mx = cx + dx / 2;
        const my = cy + dy / 2;
        const room = midpointGlyph.radius * 2 + 2;
        if (placed.some((p) => Math.abs(p.x - mx) < room && Math.abs(p.y - my) < room)) continue;
        placed.push({ x: mx, y: my });
        glyphs.push({ x: mx, y: my, kind: model.edgeKind[edge]!, alpha: Math.min(1, hot) });
        const r = midpointGlyph.radius + 1;
        softObstacles.push({ x0: mx - r, y0: my - r, x1: mx + r, y1: my + r });
      }
    }
  };

  /**
   * A spotlight's names (a search's results): each stands outside its note's ring, keeps off the
   * other lit dots, and where lit notes crowd it turns away from its near neighbours (as round the
   * chosen note), so close results fan out instead of stacking.
   */
  const litScratch: number[] = [];
  const prepareSpotlight = () => {
    const lit = emphasisState.spotlight;
    if (!lit || lit.size === 0) return;
    const { pinGap, pinWidth } = config.notes;
    const { crowd, crowdMax } = config.spotlightNames;
    litScratch.length = 0;
    for (const i of lit) {
      if (i < 0 || i >= n || !marks.live[i] || gpu.spot[i]! < 0.5) continue;
      const x = marks.x[i]!;
      const y = marks.y[i]!;
      if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
      litScratch.push(i);
    }
    if (litScratch.length > crowdMax) return;
    for (const i of litScratch) {
      const r = marks.radius[i]!;
      nameRadius[i] = r + pinGap + pinWidth + 1;
      // The dot under its ring: no name stands on it.
      ringObstacles.push({
        x0: marks.x[i]! - r,
        y0: marks.y[i]! - r,
        x1: marks.x[i]! + r,
        y1: marks.y[i]! + r
      });
      let ax = 0;
      let ay = 0;
      for (const j of litScratch) {
        if (j === i) continue;
        const dx = marks.x[i]! - marks.x[j]!;
        const dy = marks.y[i]! - marks.y[j]!;
        const d2 = dx * dx + dy * dy;
        if (d2 > crowd * crowd || d2 < 1e-6) continue;
        ax += dx / d2;
        ay += dy / d2;
      }
      const length = Math.hypot(ax, ay);
      if (length < 1e-9) continue;
      awayX[i] = ax / length;
      awayY[i] = ay / length;
    }
  };

  /**
   * How many notes may be named by rank: by the zoom against the fitted view, or, with a ramo in
   * focus, against the view that framed it (its own overview, `budget.focusBonus` more).
   */
  const namesBudget = () => {
    const whole = cam.distance / Math.max(fitDistance, 1e-6);
    const focused = emphasisState.focusArea !== null && focusFitDistance !== null;
    const ratio = focused
      ? Math.min(cam.distance / Math.max(focusFitDistance!, 1e-6), Math.max(1, whole))
      : whole;
    return (
      nameBudget(ratio, width, height, insideShare) *
      (focused ? config.budget.focusBonus : 1) *
      clamp(look.names, 0, 2)
    );
  };

  /**
   * A pinned stray (a note the person left far from its ramo) is joined to its ramo's edge by a
   * thin quiet line in the ramo's colour: the nearest of its ramo's other notes on screen, moved
   * out to that note's territory edge.
   */
  const drawTethers = () => {
    if (pinnedSet.length === 0 || globe > 0.5) return;
    const reach = config.territory.reach * spacing;
    for (const i of pinnedSet) {
      if (i >= n || !strayNow[i] || !marks.live[i]) continue;
      const area = model.nodeArea[i]!;
      const x = marks.x[i]!;
      const y = marks.y[i]!;
      let best = -1;
      let nearest = Infinity;
      for (let j = 0; j < n; j += 1) {
        if (j === i || model.nodeArea[j] !== area || strayNow[j] || !marks.live[j]) continue;
        const d = Math.hypot(marks.x[j]! - x, marks.y[j]! - y);
        if (d < nearest) [best, nearest] = [j, d];
      }
      if (best < 0) continue;
      const from = marks.radius[i]! + config.notes.pinGap + config.notes.pinWidth + 2;
      const to = nearest - reach * (1 - globe);
      if (to <= from + 4) continue;
      const ux = (marks.x[best]! - x) / nearest;
      const uy = (marks.y[best]! - y) / nearest;
      const [r, g, b] = gpu.areaRgb(area);
      labels.strokeStyle = `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${(config.notes.tetherAlpha * Math.min(noteStrength[i]!, noteStrength[best]!)).toFixed(3)})`;
      labels.lineWidth = config.notes.tetherWidth;
      labels.beginPath();
      labels.moveTo(x + ux * from, y + uy * from);
      labels.lineTo(x + ux * to, y + uy * to);
      labels.stroke();
    }
  };

  const drawGlyphs = () => {
    for (const glyph of glyphs) {
      const stance = stances[glyph.kind]!;
      labels.globalAlpha = glyph.alpha;
      drawGlyphAt(labels, glyph, stance, palette.stance[stance], palette);
    }
    labels.globalAlpha = 1;
  };

  /**
   * Whether the eye is inside the ball, and the ramo the person sees most of (`dominantArea`: the
   * largest weight of notes in the frame, each by its nearness), else the one whose middle is
   * nearest the eye (emitted on change).
   */
  const seenWeights = new Float64Array(areaCount);
  const insideAndNear = () => {
    const inside = mode === "globe" && globe >= 1 && insideShare > (insideNow ? 0.35 : 0.5);
    let near: number | null = null;
    if (inside) {
      seenWeights.fill(0);
      for (let i = 0; i < n; i += 1) {
        const a = model.nodeArea[i]!;
        if (a < 0 || !marks.live[i]) continue;
        const x = marks.x[i]!;
        const y = marks.y[i]!;
        if (x < 0 || y < 0 || x > width || y > height) continue;
        seenWeights[a]! += nameStrength[i]! * (1 - farOf[i]!) * Math.max(marks.radius[i]!, 1);
      }
      near = dominantArea(seenWeights, nearAreaNow);
      if (near === null) {
        const eye = cameraPosition(cam);
        let best = Infinity;
        for (let a = 0; a < areaCount; a += 1) {
          const count = areaSums[a * 6 + 4]!;
          if (count === 0) continue;
          const d = Math.hypot(
            areaSums[a * 6]! / count - eye[0],
            areaSums[a * 6 + 1]! / count - eye[1],
            areaSums[a * 6 + 2]! / count - eye[2]
          );
          if (d < best) [best, near] = [d, a];
        }
      }
    }
    if (inside !== insideNow || near !== nearAreaNow) {
      insideNow = inside;
      nearAreaNow = near;
      status();
    }
  };

  /**
   * From inside the globe, each ramo whose middle is off the screen (behind the eye or out of the
   * frame) names itself at the screen's edge in its direction, small and quiet, in its colour: at
   * most `labels.edgeMax`, the nearest first, inside the free area (never over the host's controls).
   */
  const waypoints: {
    area: number;
    text: string;
    x: number;
    y: number;
    dx: number;
    dy: number;
    box: Box;
  }[] = [];
  const placeWaypoints = () => {
    waypoints.length = 0;
    const show = smoothstep(0.5, 0.8, insideShare) * globe;
    if (show <= 0.01) return;
    const { edgeMax, edgeMargin } = config.labels;
    const view = camera.matrixWorldInverse.elements;
    const eye = cameraPosition(cam);
    const free = {
      x0: insets.left + edgeMargin,
      y0: insets.top + edgeMargin,
      x1: width - insets.right - edgeMargin,
      y1: height - insets.bottom - edgeMargin
    };
    if (free.x1 - free.x0 < 80 || free.y1 - free.y0 < 60) return;
    const mx = (free.x0 + free.x1) / 2;
    const my = (free.y0 + free.y1) / 2;
    const list: { area: number; away: number; dx: number; dy: number }[] = [];
    for (let a = 0; a < areaCount; a += 1) {
      const count = areaSums[a * 6 + 4]!;
      if (count === 0 || areaStrength[a]! < 0.05) continue;
      const x = areaSums[a * 6]! / count;
      const y = areaSums[a * 6 + 1]! / count;
      const z = areaSums[a * 6 + 2]! / count;
      const vx = view[0]! * x + view[4]! * y + view[8]! * z + view[12]!;
      const vy = view[1]! * x + view[5]! * y + view[9]! * z + view[13]!;
      const vz = view[2]! * x + view[6]! * y + view[10]! * z + view[14]!;
      const at = projectPoint(x, y, z);
      const onScreen =
        vz < 0 && at && at.x > free.x0 && at.x < free.x1 && at.y > free.y0 && at.y < free.y1;
      if (onScreen) continue;
      let dx = vx;
      let dy = -vy;
      const length = Math.hypot(dx, dy);
      if (length < 1e-6) [dx, dy] = [0, 1];
      else [dx, dy] = [dx / length, dy / length];
      list.push({ area: a, away: Math.hypot(x - eye[0], y - eye[1], z - eye[2]), dx, dy });
    }
    list.sort((p, q) => p.away - q.away);
    for (const item of list.slice(0, edgeMax)) {
      const label = data.areas[item.area]!.label.trim() || options.words.unnamed;
      const fitted = fitLabel(label.toLocaleUpperCase("pt-BR"), edgeLabelFont, 200, 1);
      const w = fitted.width + 14;
      const h = config.labels.lineHeight;
      // Where the ray from the free area's middle leaves it.
      const tx =
        item.dx > 0
          ? (free.x1 - w / 2 - mx) / item.dx
          : item.dx < 0
            ? (free.x0 + w / 2 - mx) / item.dx
            : Infinity;
      const ty =
        item.dy > 0
          ? (free.y1 - h / 2 - my) / item.dy
          : item.dy < 0
            ? (free.y0 + h / 2 - my) / item.dy
            : Infinity;
      const t = Math.min(tx, ty);
      let x = mx + item.dx * t;
      let y = my + item.dy * t;
      const box = (cx: number, cy: number): Box => ({
        x0: cx - w / 2,
        y0: cy - h / 2,
        x1: cx + w / 2,
        y1: cy + h / 2
      });
      // Kept apart from the ones already placed: slid along its edge.
      for (let step = 0; step < 12; step += 1) {
        const candidate = box(x, y);
        if (!waypoints.some((other) => boxesOverlap(candidate, other.box, 4))) break;
        if (tx < ty)
          y = Math.min(
            free.y1 - h / 2,
            Math.max(free.y0 + h / 2, y + (step % 2 ? -1 : 1) * (step + 1) * (h + 4))
          );
        else
          x = Math.min(
            free.x1 - w / 2,
            Math.max(free.x0 + w / 2, x + (step % 2 ? -1 : 1) * (step + 1) * (w / 2 + 6))
          );
      }
      waypoints.push({
        area: item.area,
        text: fitted.lines[0]!,
        x,
        y,
        dx: item.dx,
        dy: item.dy,
        box: box(x, y)
      });
    }
  };

  const drawWaypoints = () => {
    if (waypoints.length === 0) return;
    const show = smoothstep(0.5, 0.8, insideShare) * globe;
    const ink = names.areaInk();
    labels.font = cssFont(edgeLabelFont);
    (labels as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
      `${config.labels.edgeFont.tracking}em`;
    labels.textAlign = "center";
    labels.textBaseline = "middle";
    labels.lineJoin = "round";
    const alpha = config.labels.edgeAlpha * show;
    for (const point of waypoints) {
      const colour = ink(point.area, config.labels.edgeQuiet);
      labels.lineWidth = 4;
      labels.strokeStyle = names.canvasInk(alpha * 0.85);
      labels.fillStyle = colour(alpha);
      labels.strokeText(point.text, point.x, point.y);
      labels.fillText(point.text, point.x, point.y);
      // A small chevron on its outer side, pointing toward the ramo.
      const half = (point.box.x1 - point.box.x0) / 2;
      const reach = Math.abs(point.dx) * (half + 2) + Math.abs(point.dy) * 11;
      const cx = point.x + point.dx * reach;
      const cy = point.y + point.dy * reach;
      const nx = -point.dy;
      const ny = point.dx;
      labels.beginPath();
      labels.moveTo(cx + point.dx * 4, cy + point.dy * 4);
      labels.lineTo(cx + nx * 3.5, cy + ny * 3.5);
      labels.lineTo(cx - nx * 3.5, cy - ny * 3.5);
      labels.closePath();
      labels.fill();
    }
    (labels as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "0em";
  };

  /** The hovered note's place for the host's tooltip follows the note while the layout moves. */
  const trackHover = (time: number) => {
    const node = emphasisState.hovered;
    if (node === null || drag || !lastHoverAt) return;
    if (!marks.live[node]) return;
    const x = marks.x[node]!;
    const y = marks.y[node]!;
    if (Math.hypot(x - lastHoverAt.x, y - lastHoverAt.y) < 3 || time - lastHoverAt.t < 80) return;
    lastHoverAt = { x, y, t: time };
    callbacks.onHover(node, { x, y });
  };

  // ---------------------------------------------------------------- emphasis
  const recompute = () => {
    computeEmphasis(model, emphasisState, targets);
    bundleList = bundlesNow();
    emphasisMoving = true;
    request();
  };

  // ---------------------------------------------------------------- pointer
  interface DragState {
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    node: number | null;
    area: number | null;
    moved: boolean;
    grabbed: boolean;
    /** The plane a dragged note moves on: through the note, facing the camera. */
    planeDepth: number;
    samples: DragSample[];
    shift: boolean;
    /** Pressed under the hand (Space held): the press moves the view and touches nothing. */
    hand: boolean;
    panSamples: { t: number; x: number; y: number }[];
  }
  let pointer: DragState | null = null;
  // The hand (Space held): presses move the view and touch no note.
  let hand = false;
  /** The canvas's cursor with nothing under the pointer and no button held. */
  const restCursor = () => (hand ? "grab" : "default");
  let drag: DragState | null = null;

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = wrapper.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  /** The world point under the pointer on the plane `depth` along the view. */
  const worldAt = (x: number, y: number, depth: number): Vec3 => {
    const { right, up, forward } = cameraBasis(cam);
    const position = cameraPosition(cam);
    const h = Math.tan((viewFov * Math.PI) / 360);
    const nx = (x / width) * 2 - 1;
    const ny = 1 - (y / height) * 2;
    const dir: Vec3 = [
      forward[0] + right[0] * nx * h * aspect() + up[0] * ny * h,
      forward[1] + right[1] * nx * h * aspect() + up[1] * ny * h,
      forward[2] + right[2] * nx * h * aspect() + up[2] * ny * h
    ];
    return [
      position[0] + dir[0] * depth,
      position[1] + dir[1] * depth,
      position[2] + dir[2] * depth
    ];
  };

  const noteAt = (x: number, y: number) =>
    haveFrame ? pickNote(marks, n, x, y, config.picking.reach) : null;

  let hoveredArea: number | null = null;
  const setHoveredArea = (area: number | null) => {
    if (area === hoveredArea) return;
    hoveredArea = area;
    callbacks.onHoverArea(area);
  };

  const hover = new GraphHoverIntent((target: GraphHoverTarget | null) => {
    const next = target ? Number(target.key) : null;
    if (next === emphasisState.hovered) return;
    emphasisState.hovered = next;
    recompute();
    if (next !== null && marks.live[next]) {
      lastHoverAt = { x: marks.x[next]!, y: marks.y[next]!, t: now() };
      callbacks.onHover(next, { x: lastHoverAt.x, y: lastHoverAt.y });
    } else {
      lastHoverAt = null;
      callbacks.onHover(null, null);
    }
  });
  disposer.add(() => hover.dispose());

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || pointer) return;
    const at = local(event);
    touched();
    inertia = null;
    const node = hand ? null : noteAt(at.x, at.y);
    pointer = {
      pointerId: event.pointerId,
      startX: at.x,
      startY: at.y,
      lastX: at.x,
      lastY: at.y,
      node,
      area: node === null && !hand ? names.areaAt(at.x, at.y) : null,
      moved: false,
      grabbed: false,
      planeDepth: 0,
      samples: [],
      shift: event.shiftKey,
      hand,
      panSamples: [{ t: now(), x: at.x, y: at.y }]
    };
    if (hand) canvas.style.cursor = "grabbing";
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer (a capture script) has nothing to capture.
    }
    request();
  };

  const onPointerMove = (event: PointerEvent) => {
    const at = local(event);
    if (!pointer) {
      if (hand) {
        canvas.style.cursor = "grab";
        return;
      }
      const node = noteAt(at.x, at.y);
      if (node !== null) {
        hover.enter({ type: "node", key: String(node), x: at.x, y: at.y });
        setHoveredArea(null);
      } else {
        if (emphasisState.hovered !== null) hover.leave("node", String(emphasisState.hovered));
        else hover.clear();
        setHoveredArea(names.areaAt(at.x, at.y));
      }
      canvas.style.cursor = node !== null || hoveredArea !== null ? "pointer" : "default";
      return;
    }
    if (event.pointerId !== pointer.pointerId) return;
    const dx = at.x - pointer.lastX;
    const dy = at.y - pointer.lastY;
    pointer.lastX = at.x;
    pointer.lastY = at.y;
    if (
      !pointer.moved &&
      Math.hypot(at.x - pointer.startX, at.y - pointer.startY) < config.picking.clickTravel
    )
      return;
    pointer.moved = true;
    lastInput = now();
    const time = now();
    if (pointer.node !== null && layout) {
      const node = pointer.node;
      if (!pointer.grabbed) {
        pointer.grabbed = true;
        drag = pointer;
        hover.suspend();
        // The held note shows its relations in their kinds' hues while it swings them.
        emphasisState.hovered = node;
        recompute();
        const position = cameraPosition(cam);
        const { forward } = cameraBasis(cam);
        pointer.planeDepth =
          (display[node * 3]! - position[0]) * forward[0] +
          (display[node * 3 + 1]! - position[1]) * forward[1] +
          (display[node * 3 + 2]! - position[2]) * forward[2];
        const world = worldAt(at.x, at.y, pointer.planeDepth);
        if (mode === "flat") world[2] = 0;
        layout.grab(node, world[0], world[1], world[2]);
        pointer.samples.push({
          t: time,
          x: world[0],
          y: world[1],
          z: world[2],
          sx: at.x,
          sy: at.y
        });
      }
      const world = worldAt(at.x, at.y, pointer.planeDepth);
      if (mode === "flat") world[2] = 0;
      layout.drag(node, world[0], world[1], world[2]);
      pointer.samples.push({ t: time, x: world[0], y: world[1], z: world[2], sx: at.x, sy: at.y });
      // Only the end of the drag makes its throw.
      if (pointer.samples.length > config.drag.samples + 2) pointer.samples.shift();
      canvas.style.cursor = "grabbing";
    } else {
      if (mode === "globe" && !pointer.shift) orbitBy(cam, dx, dy, pivot());
      else panBy(cam, dx, dy, height, viewFov);
      pointer.panSamples.push({ t: time, x: at.x, y: at.y });
      while (pointer.panSamples.length > 2 && time - pointer.panSamples[0]!.t > 80)
        pointer.panSamples.shift();
      canvas.style.cursor = "grabbing";
    }
    request();
  };

  const finishPointer = (event: PointerEvent, cancelled: boolean) => {
    if (!pointer || event.pointerId !== pointer.pointerId) return;
    const ended = pointer;
    pointer = null;
    drag = null;
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
      // Released already.
    }
    canvas.style.cursor = restCursor();
    if (ended.grabbed && ended.node !== null && layout) {
      hover.resume();
      emphasisState.hovered = null;
      recompute();
      // The throw: the pointer's speed at the very end, none once the hand had stopped; the
      // physics clamps it again.
      const velocity = throwVelocity(
        ended.samples,
        now(),
        config.drag,
        livingPhysicsConfig.tickMs,
        livingPhysicsConfig.release.glide,
        pixelsPerUnit(ended.planeDepth, height, viewFov)
      );
      layout.release(ended.node, velocity, true);
      pinnedChanged = true;
    } else if (ended.moved && !cancelled) {
      const samples = ended.panSamples;
      const first = samples[0]!;
      const last = samples[samples.length - 1]!;
      const span = last.t - first.t;
      if (span > 0 && now() - last.t < 60 && !reduced)
        inertia = {
          kind: mode === "globe" && !ended.shift ? "orbit" : "pan",
          vx: (last.x - first.x) / span,
          vy: (last.y - first.y) / span
        };
    } else if (!ended.moved && !cancelled && !ended.hand) {
      if (ended.node !== null) {
        select(ended.node);
        callbacks.onSelect(ended.node);
      } else if (ended.area !== null) {
        callbacks.onSelectArea(ended.area);
      } else {
        if (emphasisState.selected !== null) callbacks.onSelect(null);
        select(null);
      }
    }
    request();
  };
  const onPointerUp = (event: PointerEvent) => finishPointer(event, false);
  const onPointerCancel = (event: PointerEvent) => finishPointer(event, true);
  const onPointerLeave = () => {
    if (pointer) return;
    hover.clear();
    setHoveredArea(null);
  };
  const onDoubleClick = (event: MouseEvent) => {
    if (hand) return;
    const at = local(event);
    const node = noteAt(at.x, at.y);
    if (node !== null) callbacks.onOpen(node);
  };
  const onContextMenu = (event: MouseEvent) => {
    if (hand) return;
    const at = local(event);
    const node = noteAt(at.x, at.y);
    if (node === null) return;
    event.preventDefault();
    callbacks.onContext(node);
  };
  const onWheel = (event: WheelEvent) => {
    captureGraphWheelEvent(event);
    touched();
    // A hover would dim the rest while the view travels: it waits for the pointer to rest again.
    hover.clear();
    inertia = null;
    wheelAt = local(event);
    wheel.push(event, now());
    request();
  };
  const listen = <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions
  ) => {
    canvas.addEventListener(type, listener, options);
    disposer.add(() => canvas.removeEventListener(type, listener, options));
  };
  listen("pointerdown", onPointerDown);
  listen("pointermove", onPointerMove);
  listen("pointerup", onPointerUp);
  listen("pointercancel", onPointerCancel);
  listen("pointerleave", onPointerLeave);
  // A button let go where the canvas's capture does not reach (outside the window) still ends
  // the press: otherwise the held note would keep following the pointer.
  const view = canvas.ownerDocument.defaultView;
  if (view) {
    view.addEventListener("pointerup", onPointerUp);
    disposer.add(() => view.removeEventListener("pointerup", onPointerUp));
  }
  listen("dblclick", onDoubleClick);
  listen("contextmenu", onContextMenu);
  listen("wheel", onWheel, { passive: false });
  const onContextLost = (event: Event) => {
    event.preventDefault();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    active = false;
    callbacks.onFailure("context");
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  disposer.add(() => canvas.removeEventListener("webglcontextlost", onContextLost));

  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  void fonts?.ready.then(() => request());

  // ---------------------------------------------------------------- the handle
  const select = (node: number | null, selectOptions?: { fly?: boolean }) => {
    const chosen = node !== null && node >= 0 && node < n && targets.note[node]! > 0 ? node : null;
    if (chosen !== emphasisState.selected) {
      emphasisState.selected = chosen;
      resetArrival(chosen);
      recompute();
    }
    pendingFly = chosen !== null && selectOptions?.fly && !haveFrame ? chosen : null;
    if (chosen !== null && selectOptions?.fly && haveFrame) {
      autoFit = false;
      // Its first ring, robustly: a hub's few long bridges across the map do not pull the frame
      // out to the whole library (their lines run on out of it; the host lists them).
      const ring: { node: number; away: number }[] = [];
      for (let k = model.start[chosen]!; k < model.start[chosen + 1]!; k += 1) {
        if (targets.relation[model.via[k]!]! <= 0) continue;
        const other = model.neighbour[k]!;
        const away = Math.hypot(
          target[other * 3]! - target[chosen * 3]!,
          target[other * 3 + 1]! - target[chosen * 3 + 1]!,
          target[other * 3 + 2]! - target[chosen * 3 + 2]!
        );
        ring.push({ node: other, away });
      }
      ring.sort((p, q) => p.away - q.away);
      const typical = ring.length > 0 ? ring[Math.floor((ring.length - 1) * 0.75)]!.away : 0;
      const limit = Math.max(typical * config.camera.ringReach, 2 * forces.linkDistance);
      const group = [chosen, ...ring.filter((item) => item.away <= limit).map((item) => item.node)];
      // A note off the screen (behind the eye inside the globe, or out of the frame) is flown to
      // at once and briskly: the person never waits in a dimmed picture for it to come.
      const away =
        !marks.live[chosen] ||
        marks.x[chosen]! < 0 ||
        marks.y[chosen]! < 0 ||
        marks.x[chosen]! > width ||
        marks.y[chosen]! > height;
      // The note and its first ring fill the middle of the free area, seen from where the eye
      // stands (the globe keeps its orientation; its orbit turns about the chosen note).
      moveCamera(framed(group), away ? config.camera.flyAwayDuration : config.camera.flyDuration);
    }
  };

  /**
   * The view that frames a set of notes (a chosen note and its first ring, a spotlight, a ramo):
   * the set fills `camera.frameFill` of the free area from the camera's angles (or `angles`),
   * never nearer than a readable neighbourhood (`camera.frameSpacing`) nor farther than the fit.
   */
  const framed = (
    members: readonly number[],
    angles: Pick<CameraState, "azimuth" | "polar"> = cam
  ): CameraState => {
    const view = fitSetInset(
      target,
      members,
      { azimuth: angles.azimuth, polar: angles.polar },
      width,
      height,
      insets,
      config.camera.fov,
      config.camera.frameFill,
      config.camera.framePad * forces.linkDistance
    );
    if (mode === "flat") view.tz = 0;
    const readable = distanceForPixels(
      config.camera.frameSpacing / forces.linkDistance,
      height,
      config.camera.fov
    );
    view.distance = Math.min(Math.max(view.distance, Math.min(readable, fitDistance)), fitDistance);
    return view;
  };

  /** A spotlight the host asked to frame (kept while it stands, so a later focus frames it too). */
  let spotFramed = false;
  const frameSpotlight = (duration: number): boolean => {
    const lit = emphasisState.spotlight;
    if (!lit || !haveFrame || drag || emphasisState.selected !== null) return false;
    const members: number[] = [];
    for (const i of lit) if (i >= 0 && i < n && targets.note[i]! > 0) members.push(i);
    if (members.length === 0) return false;
    autoFit = false;
    moveCamera(framed(members), duration);
    return true;
  };

  const handle: LivingGraph & { probe: LivingProbe } = {
    setMode(next) {
      if (next === mode || disposed) return;
      mode = next;
      emphasisState.globe = next === "globe";
      showTurn = next === "globe" ? "pending" : "done";
      recompute();
      globeTween = {
        from: globe,
        to: next === "globe" ? 1 : 0,
        start: now(),
        duration: config.camera.modeDuration
      };
      autoFit = true;
      tween = null;
      inertia = null;
      lastInput = now();
      const begin = startLayout(next);
      if (haveFrame) {
        // The morph starts now, toward where the other mode's notes begin, and follows its layout there.
        morphFrom.set(display);
        morphGoal.set(begin);
        target.set(begin);
        morph = { start: now(), duration: config.camera.modeDuration };
        fitNow(config.camera.modeDuration);
      }
      request();
    },
    setForces(next) {
      forces = next;
      layout?.setForces(next);
      request();
    },
    setFilter(next) {
      emphasisState.filter = next;
      restFit = null;
      recompute();
    },
    setWheelZoomSensitivity(value) {
      wheel = new GraphWheelMotion(value);
    },
    setInsets(next) {
      const clean = (value: number | undefined, fallback: number) =>
        value !== undefined && Number.isFinite(value) ? Math.max(0, value) : fallback;
      const merged: Insets = {
        top: clean(next.top, insets.top),
        right: clean(next.right, insets.right),
        bottom: clean(next.bottom, insets.bottom),
        left: clean(next.left, insets.left)
      };
      if (
        merged.top === insets.top &&
        merged.right === insets.right &&
        merged.bottom === insets.bottom &&
        merged.left === insets.left
      )
        return;
      insets = merged;
      restFit = null;
      // An untouched view re-fits into the new frame (eased by the follow in `frame`).
      request();
    },
    select,
    setDepth(depth) {
      const next = depth === 2 ? 2 : 1;
      if (next === emphasisState.depth) return;
      emphasisState.depth = next;
      recompute();
    },
    spotlight(nodes, spotOptions) {
      emphasisState.spotlight = nodes && nodes.size > 0 ? new Set(nodes) : null;
      spotFramed = emphasisState.spotlight !== null && spotOptions?.frame === true;
      recompute();
      if (spotFramed) frameSpotlight(config.camera.flyDuration);
    },
    setDisplay(next) {
      look = { ...next };
      request();
    },
    unpin(node) {
      if (node < 0 || node >= n) return;
      layout?.unpin(node);
      pinnedChanged = true;
    },
    isPinned(node) {
      for (const index of pinnedSet) if (index === node) return true;
      return false;
    },
    focusArea(area) {
      const chosen = area !== null && area >= 0 && area < areaCount ? area : null;
      emphasisState.focusArea = chosen;
      focusFitDistance = null;
      recompute();
      if (chosen === null || !haveFrame) return;
      // A spotlight the host framed (a pair of ramos' bridges) stays framed: the ramo is its context.
      if (spotFramed && frameSpotlight(config.camera.flyDuration)) {
        focusFitDistance = cam.distance;
        return;
      }
      autoFit = false;
      const members: number[] = [];
      for (let i = 0; i < n; i += 1)
        if (model.nodeArea[i] === chosen && targets.note[i]! > 0 && !strayNow[i]) members.push(i);
      if (members.length === 0) return;
      let view: CameraState;
      if (mode === "globe") {
        // In the globe the ramo is seen from outside the ball, on its near side: never from inside,
        // where it would lie deep in the fog.
        const sphere = bodySphere(target, members, config.camera.ballShare);
        const side = viewFromOutside(
          { centre: ballCentre, radius: ballRadius },
          sphere,
          cam.distance,
          cam
        );
        const inFrame = framed(members, side);
        view = viewFromOutside(
          { centre: ballCentre, radius: ballRadius },
          { centre: [inFrame.tx, inFrame.ty, inFrame.tz], radius: sphere.radius },
          inFrame.distance,
          side
        );
      } else view = framed(members);
      moveCamera(view, config.camera.flyDuration);
      // `moveCamera` clamped it: the ramo's own overview, where its names' budget starts.
      focusFitDistance = view.distance;
    },
    hintArea(area) {
      const chosen = area !== null && area >= 0 && area < areaCount ? area : null;
      if (chosen === emphasisState.hintArea) return;
      emphasisState.hintArea = chosen;
      recompute();
    },
    nameAll(on) {
      nameAll = on;
      request();
    },
    setHand(held) {
      if (hand === held) return;
      hand = held;
      if (held) {
        // What the pointer was over lets go: under the hand nothing is hovered.
        hover.clear();
        setHoveredArea(null);
      }
      // A press in progress keeps what it began as, and its cursor, until its button is let go.
      if (!pointer) canvas.style.cursor = restCursor();
      request();
    },
    fit() {
      // The fit is the untouched view again: it follows the frame's size until the next move.
      autoFit = true;
      if (haveFrame) {
        const view = fitted(display, mode === "globe");
        fitDistance = view.distance;
        moveCamera(view, config.camera.fitDuration);
      }
    },
    zoom(factor) {
      if (!(factor > 0)) return;
      autoFit = false;
      lastInput = now();
      moveCamera(
        { ...copyCamera(cam), distance: cam.distance / factor },
        config.camera.zoomStepDuration
      );
    },
    unpinAll() {
      layout?.unpin(null);
      pinnedChanged = true;
    },
    reheat() {
      layout?.reheat();
      request();
    },
    setActive(next) {
      if (next === active || disposed) return;
      active = next;
      layout?.pause(!next);
      if (!next) {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        lastFrameAt = 0;
        hover.clear();
      } else {
        lastInput = now();
        request();
      }
    },
    neighbours(node) {
      if (node < 0 || node >= n) return [];
      const list: number[] = [];
      for (let k = model.start[node]!; k < model.start[node + 1]!; k += 1)
        if (targets.relation[model.via[k]!]! > 0) list.push(model.neighbour[k]!);
      return neighboursByDistance(marks, node, list);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      disposer.dispose();
    },
    probe: {
      atRest: () =>
        haveFrame &&
        !layoutRunning &&
        !displayMoving &&
        !emphasisMoving &&
        !arrival &&
        !tween &&
        !morph &&
        !globeTween &&
        !wheel.active &&
        !inertia &&
        (showTurn === "done" || mode !== "globe"),
      screenOf(node) {
        if (node < 0 || node >= n || !marks.live[node]) return null;
        return { x: marks.x[node]!, y: marks.y[node]!, r: marks.radius[node]! };
      },
      areaOf(area) {
        const x = areaX[area];
        return x === undefined || Number.isNaN(x) ? null : { x, y: areaY[area]! };
      },
      hub: () => model.hub,
      deep() {
        let best = model.hub;
        let nearest = Infinity;
        for (let i = 0; i < n; i += 1) {
          const degree = model.degree[i]!;
          if (degree < 4 || degree > 12) continue;
          const away = Math.hypot(
            display[i * 3]! - ballCentre[0],
            display[i * 3 + 1]! - ballCentre[1],
            display[i * 3 + 2]! - ballCentre[2]
          );
          if (away < nearest) [best, nearest] = [i, away];
        }
        return best;
      },
      capture() {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        frame(now());
        const composite = document.createElement("canvas");
        composite.width = canvas.width;
        composite.height = canvas.height;
        const context = composite.getContext("2d")!;
        context.drawImage(canvas, 0, 0);
        context.drawImage(overlay, 0, 0);
        return composite.toDataURL("image/png");
      },
      stats(reset) {
        const result = { work: work.slice(), intervals: intervals.slice() };
        if (reset) {
          work.length = 0;
          intervals.length = 0;
        }
        return result;
      },
      forceFrames(on) {
        forced = on;
        request();
      },
      measureGpu(on) {
        measureGpu = on;
      },
      nudge() {
        lastInput = now();
      },
      orbit(azimuth, polar) {
        touched();
        // As a drag turns it: rigidly about the pivot.
        orbitAbout(cam, azimuth, polar, pivot());
        request();
      },
      ballOf() {
        applyCamera();
        const at = projectPoint(ballCentre[0], ballCentre[1], ballCentre[2]);
        if (!at) return null;
        const ppu = pixelsPerUnit(cam.distance, height, viewFov);
        return { x: at.x, y: at.y, r: ballRadius * ppu * (cam.distance / at.depth) };
      },
      zoomTo(ratio, duration) {
        autoFit = false;
        lastInput = now();
        moveCamera({ ...copyCamera(cam), distance: fitDistance * ratio }, duration);
      },
      fill() {
        const xs: number[] = [];
        const ys: number[] = [];
        const pad = (1 - globe) * config.territory.reach * spacing;
        for (let i = 0; i < n; i += 1) {
          if (!marks.live[i] || targets.note[i]! <= 0 || looseNote(i)) continue;
          const r = marks.radius[i]! + pad;
          xs.push(marks.x[i]! - r, marks.x[i]! + r);
          ys.push(marks.y[i]! - r, marks.y[i]! + r);
        }
        if (xs.length === 0) return null;
        xs.sort((a, b) => a - b);
        ys.sort((a, b) => a - b);
        const at = (list: number[], share: number) =>
          list[Math.min(list.length - 1, Math.max(0, Math.round(share * (list.length - 1))))]!;
        const body = { x0: at(xs, 0.005), y0: at(ys, 0.005), x1: at(xs, 0.995), y1: at(ys, 0.995) };
        const inner = insetFrame(width, height, insets);
        const cx = width / 2 + inner.dx;
        const cy = height / 2 + inner.dy;
        const free = {
          x0: cx - inner.width / 2,
          y0: cy - inner.height / 2,
          x1: cx + inner.width / 2,
          y1: cy + inner.height / 2
        };
        const x = (body.x1 - body.x0) / inner.width;
        const y = (body.y1 - body.y0) / inner.height;
        return {
          free,
          body,
          x,
          y,
          limiting: Math.max(x, y),
          dx: (body.x0 + body.x1) / 2 - cx,
          dy: (body.y0 + body.y1) / 2 - cy
        };
      },
      info: () => ({
        mode,
        spacing,
        distance: cam.distance,
        names: names.count,
        running: layoutRunning,
        frames,
        inFrame,
        visible: visibleNow,
        noteNames: names.noteCount,
        inside: (() => {
          const eye = cameraPosition(cam);
          const away = Math.hypot(
            eye[0] - ballCentre[0],
            eye[1] - ballCentre[1],
            eye[2] - ballCentre[2]
          );
          return ballRadius > 0 ? away / ballRadius : 0;
        })()
      })
    }
  };

  applyPalette(palette);
  computeEmphasis(model, emphasisState, targets);
  bundleList = bundlesNow();
  noteStrength.set(targets.note);
  for (let e = 0; e < m; e += 1) {
    gpu.relationState[2 * e] = targets.relation[e]!;
    gpu.relationState[2 * e + 1] = targets.hot[e]!;
  }
  areaStrength.set(targets.area);
  gpu.spot.set(targets.spot);
  gpu.spotAttribute.needsUpdate = true;
  resize();
  applyCamera();
  startLayout(mode);
  status();
  request();
  return handle;
}
