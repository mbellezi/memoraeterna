import { PerspectiveCamera, WebGLRenderer } from "three";

import { createDisposer } from "../disposal";
import { livingAreaColours } from "./area-colours";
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
  boundingSphere,
  sphereAbout,
  cameraBasis,
  cameraPosition,
  CameraTween,
  copyCamera,
  distanceForPixels,
  fitFlat,
  flatPolar,
  orbitAbout,
  orbitBy,
  panBy,
  pixelsPerUnit,
  pointOnTargetPlane,
  robustBounds,
  sphereDistance,
  zoomAbout,
  type CameraState,
  type Vec3
} from "./camera";
import type { LivingLayout, LivingLayoutFactory, LivingLayoutFrame } from "./contract";
import { computeEmphasis, createEmphasisTargets, type EmphasisState } from "./emphasis";
import { createGpu, type LivingGpu } from "./gpu";
import type { Box } from "./labels";
import {
  clamp,
  coverageGain,
  densityScale,
  depthFar,
  mix,
  nameBudget,
  nearFade,
  noteBase,
  noteScreenRadius,
  noteZoomScale,
  relationAlpha,
  relationLengthFade,
  smoothstep
} from "./lod";
import { buildModel, type LivingModel } from "./model";
import { Names } from "./names";
import { livingPhysicsConfig } from "./physics-config";
import { livingSeeds } from "./seeds";
import { neighboursByDistance, pickNote, type ScreenMarks } from "./picking";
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
    darkTheme = dark;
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
    globe: options.mode === "globe"
  };
  /** The chosen note's relations draw outward from it: when the arrival started, for which note. */
  let arrival: { node: number; start: number } | null = null;
  /** Per note this frame: its forced name and its named mark, with the arrival's gate applied. */
  const forcedNow = new Uint8Array(n);
  const namedNow = new Int8Array(n);
  const awayX = new Float32Array(n);
  const awayY = new Float32Array(n);
  const softObstacles: Box[] = [];
  const glyphs: { x: number; y: number; kind: number; alpha: number }[] = [];
  let lastHoverAt: { x: number; y: number; t: number } | null = null;
  const targets = createEmphasisTargets(model, areaCount);
  const noteStrength = new Float32Array(n);
  const areaStrength = new Float32Array(areaCount);
  let emphasisMoving = true;
  let nameAll = false;

  const cam: CameraState = {
    tx: 0,
    ty: 0,
    tz: 0,
    distance: 1000,
    azimuth: mode === "globe" ? config.camera.globeAzimuth : 0,
    polar: mode === "globe" ? config.camera.globePolar : flatPolar
  };
  let tween: CameraTween | null = null;
  let autoFit = true;
  let fitDistance = 1000;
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
  const clusterSums = new Float64Array(clusterCount * 5);
  const areaSums = new Float64Array(areaCount * 5);
  const clusterX = new Float32Array(clusterCount);
  const clusterY = new Float32Array(clusterCount);
  const clusterRadius = new Float32Array(clusterCount);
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

  /** The fitted view of what is drawn, for the mode's angles. */
  const fitted = (source: Float32Array, forGlobe: boolean): CameraState => {
    const indices = shownIndices();
    if (!forGlobe) {
      // The body of the picture fills the frame; a few stragglers far out may be cut.
      const bounds = robustBounds(
        source,
        indices,
        config.camera.flatShare,
        config.camera.flatReach
      );
      if (!bounds) return { ...cam };
      const view = fitFlat(bounds, aspect(), config.camera.fov);
      return { ...view, azimuth: 0, polar: flatPolar };
    }
    // The ball's own centre (the one the orbit turns about) in the middle of the frame.
    const sphere = bodySphere(source, indices, config.camera.ballShare);
    return {
      tx: sphere.centre[0],
      ty: sphere.centre[1],
      tz: sphere.centre[2],
      distance: sphereDistance(sphere.radius, aspect(), config.camera.fov, config.camera.fitMargin),
      azimuth: mode === "globe" && globe > 0.5 ? cam.azimuth : config.camera.globeAzimuth,
      polar: mode === "globe" && globe > 0.5 ? cam.polar : config.camera.globePolar
    };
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
  };

  // ---------------------------------------------------------------- frame
  const request = () => {
    if (!raf && !disposed && active) raf = requestAnimationFrame(frame);
  };

  const resize = () => {
    const nextWidth = wrapper.clientWidth;
    const nextHeight = wrapper.clientHeight;
    if (nextWidth === 0 || nextHeight === 0) return;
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

  const ballCentre: Vec3 = [0, 0, 0];
  let ballRadius = 0;
  /** Each topic's and area's middle and spread, and the whole picture's ball. */
  const measureGroups = () => {
    clusterSums.fill(0);
    areaSums.fill(0);
    for (let i = 0; i < n; i += 1) {
      const x = display[i * 3]!;
      const y = display[i * 3 + 1]!;
      const z = display[i * 3 + 2]!;
      const c = model.nodeCluster[i]!;
      if (c >= 0) {
        clusterSums[c * 5]! += x;
        clusterSums[c * 5 + 1]! += y;
        clusterSums[c * 5 + 2]! += z;
        clusterSums[c * 5 + 3]! += x * x + y * y + z * z;
        clusterSums[c * 5 + 4]! += 1;
      }
      const a = model.nodeArea[i]!;
      if (a >= 0) {
        areaSums[a * 5]! += x;
        areaSums[a * 5 + 1]! += y;
        areaSums[a * 5 + 2]! += z;
        areaSums[a * 5 + 3]! += x * x + y * y + z * z;
        areaSums[a * 5 + 4]! += 1;
      }
    }
    // The ball: its body's centre and radius (stragglers aside), eased so it never jitters while
    // the layout settles. The fit, the rim, the depth cue and the orbit all use this one ball.
    let shown = 0;
    for (let i = 0; i < n; i += 1) if (targets.note[i]! > 0) ballMembers[shown++] = i;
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
    const count = sums[k * 5 + 4]!;
    if (count === 0) return [NaN, NaN, NaN, 0];
    const x = sums[k * 5]! / count;
    const y = sums[k * 5 + 1]! / count;
    const z = sums[k * 5 + 2]! / count;
    const variance = Math.max(0, sums[k * 5 + 3]! / count - x * x - y * y - z * z);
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
      marks.radius[i] = noteScreenRadius(
        noteBase(model.degree[i]!) * sizeScale,
        zoomScale,
        perspective,
        globe,
        far,
        darkTheme ? config.notes.minRadius : config.notes.lightMinRadius
      );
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
    const wash = (darkTheme ? t.dark : t.light) * near * gone * (1 - 0.75 * insideShare);
    gpu.uniforms.uWash!.value = areaCount > 0 ? wash : 0;
    gpu.uniforms.uContour!.value =
      t.contour * near * gone * (1 - insideShare) * (darkTheme ? 1 : 0.8);
    gpu.uniforms.uSplat!.value = t.radius * forces.linkDistance;
  };

  const updateGroupsOnScreen = (ppu: number) => {
    for (let c = 0; c < clusterCount; c += 1) {
      const [x, y, z, rms] = spread(clusterSums, c);
      const at = Number.isNaN(x) ? null : projectPoint(x, y, z);
      clusterX[c] = at ? at.x : NaN;
      clusterY[c] = at ? at.y : NaN;
      clusterRadius[c] = at ? rms * ppu * (cam.distance / at.depth) : 0;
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
    if (
      mode === "globe" &&
      globe >= 1 &&
      !reduced &&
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
      const view = fitted(display, mode === "globe");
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
    let ink = 0;
    for (let e = 0; e < m; e += 1) {
      const a = model.edgeA[e]!;
      const b = model.edgeB[e]!;
      if ((!onScreen[a] && !onScreen[b]) || targets.relation[e]! === 0) continue;
      relationsOnScreen += 1;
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
    const namesMoving = names.update({
      width,
      height,
      x: marks.x,
      y: marks.y,
      radius: marks.radius,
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
      budget:
        nameBudget(cam.distance / Math.max(fitDistance, 1e-6), width, height, insideShare) *
        clamp(look.names, 0, 2),
      frozen: globeTween !== null || morph !== null,
      nameAll,
      clusterX,
      clusterY,
      clusterRadius,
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
    drawGlyphs();
    names.draw(labels);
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
    softObstacles.length = 0;
    glyphs.length = 0;
    const centre = chosen ?? emphasisState.hovered;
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
      // The line itself, from outside the chosen note's ring to outside the neighbour's dot.
      const from = marks.radius[centre]! + 6;
      const to = length - marks.radius[other]! - 3;
      for (let d = from; d < to && samples < 900; d += 9, samples += 1) {
        const px = cx + (dx / length) * d;
        const py = cy + (dy / length) * d;
        softObstacles.push({ x0: px - 3, y0: py - 3, x1: px + 3, y1: py + 3 });
      }
      // Its kind's glyph at its middle, where the line is long enough to carry it.
      if (grown >= 1 && hot >= 0.99 && length >= midpointGlyph.minimumLine) {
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

  const drawGlyphs = () => {
    for (const glyph of glyphs) {
      const stance = stances[glyph.kind]!;
      labels.globalAlpha = glyph.alpha;
      drawGlyphAt(labels, glyph, stance, palette.stance[stance], palette);
    }
    labels.globalAlpha = 1;
  };

  /** Whether the eye is inside the ball, and the area whose middle is nearest it (emitted on change). */
  const insideAndNear = () => {
    const inside = mode === "globe" && globe >= 1 && insideShare > (insideNow ? 0.35 : 0.5);
    let near: number | null = null;
    if (inside) {
      const eye = cameraPosition(cam);
      let best = Infinity;
      for (let a = 0; a < areaCount; a += 1) {
        const count = areaSums[a * 5 + 4]!;
        if (count === 0) continue;
        const d = Math.hypot(
          areaSums[a * 5]! / count - eye[0],
          areaSums[a * 5 + 1]! / count - eye[1],
          areaSums[a * 5 + 2]! / count - eye[2]
        );
        if (d < best) [best, near] = [d, a];
      }
    }
    if (inside !== insideNow || near !== nearAreaNow) {
      insideNow = inside;
      nearAreaNow = near;
      status();
    }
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
    samples: { t: number; x: number; y: number; z: number }[];
    shift: boolean;
    panSamples: { t: number; x: number; y: number }[];
  }
  let pointer: DragState | null = null;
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
    const node = noteAt(at.x, at.y);
    pointer = {
      pointerId: event.pointerId,
      startX: at.x,
      startY: at.y,
      lastX: at.x,
      lastY: at.y,
      node,
      area: node === null ? names.areaAt(at.x, at.y) : null,
      moved: false,
      grabbed: false,
      planeDepth: 0,
      samples: [],
      shift: event.shiftKey,
      panSamples: [{ t: now(), x: at.x, y: at.y }]
    };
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
        pointer.samples.push({ t: time, x: world[0], y: world[1], z: world[2] });
      }
      const world = worldAt(at.x, at.y, pointer.planeDepth);
      if (mode === "flat") world[2] = 0;
      layout.drag(node, world[0], world[1], world[2]);
      pointer.samples.push({ t: time, x: world[0], y: world[1], z: world[2] });
      while (
        pointer.samples.length > 2 &&
        time - pointer.samples[0]!.t > config.drag.velocityWindow
      )
        pointer.samples.shift();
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
    canvas.style.cursor = "default";
    if (ended.grabbed && ended.node !== null && layout) {
      hover.resume();
      emphasisState.hovered = null;
      recompute();
      const samples = ended.samples;
      const first = samples[0]!;
      const last = samples[samples.length - 1]!;
      const seconds = Math.max((last.t - first.t) / 1000, 1e-3);
      const perTick = (value: number) => (value / seconds) * (livingPhysicsConfig.tickMs / 1000);
      let velocity = {
        x: perTick(last.x - first.x),
        y: perTick(last.y - first.y),
        z: perTick(last.z - first.z)
      };
      if (now() - last.t > config.drag.velocityWindow) velocity = { x: 0, y: 0, z: 0 };
      const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
      if (speed > livingPhysicsConfig.release.throwMax) {
        const k = livingPhysicsConfig.release.throwMax / speed;
        velocity = { x: velocity.x * k, y: velocity.y * k, z: velocity.z * k };
      }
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
    } else if (!ended.moved && !cancelled) {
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
    const at = local(event);
    const node = noteAt(at.x, at.y);
    if (node !== null) callbacks.onOpen(node);
  };
  const onContextMenu = (event: MouseEvent) => {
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
      const group = [chosen];
      for (let k = model.start[chosen]!; k < model.start[chosen + 1]!; k += 1)
        if (targets.relation[model.via[k]!]! > 0) group.push(model.neighbour[k]!);
      // On the plane the neighbourhood is framed; in the globe the pivot lands on the note itself,
      // so orbiting turns about it, with its neighbours around it.
      const sphere =
        mode === "globe" ? sphereAbout(target, chosen, group) : boundingSphere(target, group);
      const distance = sphereDistance(
        Math.max(sphere.radius, forces.linkDistance),
        aspect(),
        config.camera.fov,
        config.camera.flyMargin
      );
      // A note off the screen (behind the eye inside the globe, or out of the frame) is flown to
      // at once and briskly: the person never waits in a dimmed picture for it to come.
      const away =
        !marks.live[chosen] ||
        marks.x[chosen]! < 0 ||
        marks.y[chosen]! < 0 ||
        marks.x[chosen]! > width ||
        marks.y[chosen]! > height;
      moveCamera(
        {
          ...cam,
          tx: sphere.centre[0],
          ty: sphere.centre[1],
          tz: mode === "flat" ? 0 : sphere.centre[2],
          distance: Math.min(distance, fitDistance)
        },
        away ? config.camera.flyAwayDuration : config.camera.flyDuration
      );
    }
  };

  const handle: LivingGraph & { probe: LivingProbe } = {
    setMode(next) {
      if (next === mode || disposed) return;
      mode = next;
      emphasisState.globe = next === "globe";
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
      recompute();
    },
    setWheelZoomSensitivity(value) {
      wheel = new GraphWheelMotion(value);
    },
    select,
    setDepth(depth) {
      const next = depth === 2 ? 2 : 1;
      if (next === emphasisState.depth) return;
      emphasisState.depth = next;
      recompute();
    },
    spotlight(nodes) {
      emphasisState.spotlight = nodes && nodes.size > 0 ? new Set(nodes) : null;
      recompute();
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
      recompute();
      if (chosen === null || !haveFrame) return;
      autoFit = false;
      const members: number[] = [];
      for (let i = 0; i < n; i += 1) if (model.nodeArea[i] === chosen) members.push(i);
      if (members.length === 0) return;
      const sphere = boundingSphere(target, members);
      const distance = sphereDistance(
        sphere.radius,
        aspect(),
        config.camera.fov,
        config.camera.fitMargin
      );
      moveCamera(
        {
          ...cam,
          tx: sphere.centre[0],
          ty: sphere.centre[1],
          tz: mode === "flat" ? 0 : sphere.centre[2],
          distance
        },
        config.camera.flyDuration
      );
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
    fit() {
      autoFit = false;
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
        !inertia,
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
  noteStrength.set(targets.note);
  for (let e = 0; e < m; e += 1) {
    gpu.relationState[2 * e] = targets.relation[e]!;
    gpu.relationState[2 * e + 1] = targets.hot[e]!;
  }
  areaStrength.set(targets.area);
  resize();
  applyCamera();
  startLayout(mode);
  status();
  request();
  return handle;
}
