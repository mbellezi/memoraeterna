import { cssFont, type VizFont } from "../../viz/font-metrics";
import type { GraphPalette } from "../graph-tokens";
import {
  BoxGrid,
  fitLabel,
  LabelFader,
  LabelKind,
  LabelState,
  placeLabels,
  slotBox,
  type Box,
  type DotCount,
  type FittedLabel,
  type LabelCandidate,
  type Placement
} from "./labels";
import {
  areaNameStrength,
  clamp,
  clusterNameStrength,
  depthNameShare,
  mix,
  noteNameStrength,
  smoothstep
} from "./lod";
import type { LivingModel } from "./model";
import { drawnInk } from "./area-colours";
import { hexRgb, type Rgb } from "./gpu";
import { livingSceneConfig as config } from "./scene-config";
import type { LivingData } from "./types";

/**
 * The names over the living graph, on a 2D canvas above the WebGL one: which notes, topics and
 * areas are named this frame (`labels.ts` places them, all in one collision space), and how each is
 * drawn. The level of detail decides which names are eligible; every drawn name is whole (alpha 1
 * at rest, a fade of `labels.fade` ms in or out): a quieter name (a receded one, one far back in the
 * globe, an area's waypoint from inside) is quieter by its ink (toward `--text-secondary`), never
 * by a partial alpha. Note names stand on a thin halo of the canvas colour so a line under them
 * never runs through a letter; area and topic names on a soft glow of it.
 */

const font = (
  spec: { size: number; weight: number; tracking?: number },
  caps = false
): VizFont => ({
  family: "ui",
  size: spec.size,
  weight: spec.weight as VizFont["weight"],
  ...(spec.tracking ? { tracking: spec.tracking } : {}),
  ...(caps ? { caps: true } : {})
});

export const noteFont = font(config.labels.noteFont);
export const focusFont = font(config.labels.focusFont);
export const areaFont = font(config.labels.areaFont, true);
export const clusterFont = font(config.labels.clusterFont);
/** A ramo's name at the screen's edge from inside the globe (`scene.ts` waypoints). */
export const edgeLabelFont = font(config.labels.edgeFont, true);

/** What the names need of a frame. */
export interface NameFrame {
  width: number;
  height: number;
  x: Float32Array;
  y: Float32Array;
  radius: Float32Array;
  /** Per note: 1 a stray (far from its ramo): it does not shape its ramo's name's places. */
  stray?: Uint8Array;
  /** Per note: its dot's radius, when its name stands farther out (`radius`) on a leader. */
  dot?: Float32Array;
  live: Uint8Array;
  /** Per note: the relation's on-screen length at the note's depth. */
  spacing: Float32Array;
  /** Per note: 0 near side, 1 far side of the ball. */
  far: Float32Array;
  /** Per note: its eased emphasis strength. */
  strength: Float32Array;
  /** Per note: its name's scale (a little larger as it nears, inside the globe). */
  scale: Float32Array;
  /** 0 outside the globe's ball, 1 well inside it: fewer names, more room between them, waypoints. */
  inside: number;
  forced: Uint8Array;
  nameAll: boolean;
  /** Topic and area middles on screen, their radius in px, their emphasis strength; NaN x when off. */
  clusterX: Float32Array;
  clusterY: Float32Array;
  clusterRadius: Float32Array;
  /** Per topic: 0 its middle on the near side of the ball, 1 the far side (absent: all near). */
  clusterFar?: Float32Array;
  areaX: Float32Array;
  areaY: Float32Array;
  areaRadius: Float32Array;
  areaStrength: Float32Array;
  /** Per area: 0 its middle on the near side of the ball, 1 the far side (its name quieter). */
  areaFar: Float32Array;
  obstacles: readonly Box[];
  /** Room names keep clear of when they can: the emphasised lines' near ends and their glyphs. */
  soft: readonly Box[];
  /** How many notes may be named by rank (`nameBudget`; Infinity names all that fit). */
  budget: number;
  /** Per note (emphasis `named`): 1 named regardless of the zoom, -1 never, 0 by the level of detail. */
  named: Int8Array;
  /** Per note: the direction its name keeps to (away from the chosen note), or 0, 0. */
  awayX: Float32Array;
  awayY: Float32Array;
  /** 1 while the plane and the globe morph into each other: every name leaves, and comes back after. */
  frozen: boolean;
  /**
   * The person's share of the names (`LivingDisplay.names`): at 0 only the ramos' names and the
   * chosen note's are drawn (no topic, no other note). Absent counts as 1.
   */
  level?: number;
  /** 0 the plane, 1 the globe (between them during the morph): back ramos' names leave in the globe. */
  globe?: number;
  /**
   * Per note: its rank in a spotlight (larger first: the host's order, the strongest result
   * first), or 0. Absent: none.
   */
  rank?: Float32Array;
  /** The chosen note, whose name stands outside its ring (`ringReach` px from its centre), or -1. */
  ring: number;
  ringReach: number;
  elapsed: number;
  instant: boolean;
}

interface Drawn {
  key: number;
  kind: LabelKind;
  box: Box;
  alpha: number;
  forced: number;
  area: number;
  /** 0 the kind's full ink, 1 the muted ink. */
  quiet: number;
  scale: number;
  /** A ramo's name over dots: drawn on a plate of the canvas. */
  plate: boolean;
  /** A note's name standing out from its dot on a leader: the dot's centre and radius. */
  leader?: { x: number; y: number; r: number };
}

/**
 * The dots on screen in a grid of `cell` px, for a ramo's name to keep off (`DotTest`): built
 * once per frame, only when a ramo's name is placed.
 */
class DotGrid {
  private readonly cells = new Map<number, number[]>();
  private frame: NameFrame | null = null;
  constructor(
    private readonly areaOf: Int32Array,
    private readonly cell = 24
  ) {}

  build(frame: NameFrame, floor: number) {
    for (const list of this.cells.values()) list.length = 0;
    this.frame = frame;
    const c = this.cell;
    for (let i = 0; i < frame.x.length; i += 1) {
      if (!frame.live[i] || frame.strength[i]! < floor) continue;
      const x = frame.x[i]!;
      const y = frame.y[i]!;
      if (x < -20 || y < -20 || x > frame.width + 20 || y > frame.height + 20) continue;
      const r = frame.radius[i]!;
      for (let cy = Math.floor((y - r) / c); cy <= Math.floor((y + r) / c); cy += 1)
        for (let cx = Math.floor((x - r) / c); cx <= Math.floor((x + r) / c); cx += 1) {
          const key = cy * 4096 + cx;
          let list = this.cells.get(key);
          if (!list) this.cells.set(key, (list = []));
          list.push(i);
        }
    }
  }

  test(box: Box, area: number): DotCount {
    const count: DotCount = { own: 0, foreign: 0, theirs: false };
    const frame = this.frame;
    if (!frame) return count;
    // A place nearer another ramo's body than its own (each distance in its body's spread) is
    // that ramo's: the name would read as its.
    if (area >= 0 && area < frame.areaX.length) {
      const mx = (box.x0 + box.x1) / 2;
      const my = (box.y0 + box.y1) / 2;
      const away = (a: number) =>
        Math.hypot(mx - frame.areaX[a]!, my - frame.areaY[a]!) / Math.max(frame.areaRadius[a]!, 1);
      const own = away(area);
      for (let a = 0; a < frame.areaX.length; a += 1)
        if (
          a !== area &&
          frame.areaStrength[a]! > 0.01 &&
          !Number.isNaN(frame.areaX[a]!) &&
          away(a) < own
        ) {
          count.theirs = true;
          return count;
        }
    }
    const c = this.cell;
    const seen = this.seen;
    seen.clear();
    for (let cy = Math.floor(box.y0 / c); cy <= Math.floor(box.y1 / c); cy += 1)
      for (let cx = Math.floor(box.x0 / c); cx <= Math.floor(box.x1 / c); cx += 1) {
        const list = this.cells.get(cy * 4096 + cx);
        if (!list) continue;
        for (const i of list) {
          if (seen.has(i)) continue;
          const x = frame.x[i]!;
          const y = frame.y[i]!;
          const r = frame.radius[i]! + 2;
          const dx = x - Math.min(Math.max(x, box.x0), box.x1);
          const dy = y - Math.min(Math.max(y, box.y0), box.y1);
          if (dx * dx + dy * dy >= r * r) continue;
          seen.add(i);
          if (this.areaOf[i] !== area) count.foreign += 1;
          else count.own += 1;
        }
      }
    return count;
  }
  private readonly seen = new Set<number>();
}

const rgba = ([r, g, b]: Rgb, alpha: number) =>
  `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha.toFixed(3)})`;

export class Names {
  private readonly fader: LabelFader;
  private readonly grid = new BoxGrid();
  private readonly pool: LabelCandidate[] = [];
  private readonly quietOf: number[] = [];
  private placement: Placement = { slot: new Int8Array(256), state: new Uint8Array(256) };
  private readonly softGrid = new BoxGrid();
  private readonly fitted = new Map<number, FittedLabel>();
  private readonly topicLod: Float32Array;
  private drawn: Drawn[] = [];
  private areaBounds = new Float32Array(0);
  private readonly clusterKey: number;
  private readonly areaKey: number;
  private readonly dots: DotGrid;
  private colours = {
    label: [1, 1, 1] as Rgb,
    muted: [1, 1, 1] as Rgb,
    faint: [1, 1, 1] as Rgb,
    canvas: [0, 0, 0] as Rgb,
    areas: [] as Rgb[]
  };

  constructor(
    private readonly model: LivingModel,
    private readonly data: LivingData,
    private readonly unnamed: string
  ) {
    this.clusterKey = model.nodes;
    this.areaKey = model.nodes + data.clusters.length;
    this.fader = new LabelFader(this.areaKey + data.areas.length);
    this.topicLod = new Float32Array(data.clusters.length);
    this.dots = new DotGrid(model.nodeArea);
  }

  /** `areaColours`: each area's colour (`livingAreaColours`), the one its notes are drawn in. */
  private dark = true;

  setPalette(palette: GraphPalette, dark: boolean, areaColours: readonly string[]) {
    this.dark = dark;
    const label = hexRgb(palette.label);
    this.colours = {
      label,
      muted: hexRgb(palette.labelMuted),
      faint: hexRgb(palette.quiet),
      canvas: hexRgb(palette.canvas),
      // An area's name in its own colour as its notes are drawn, a step toward the label ink so it
      // reads as text.
      areas: areaColours.map((colour) => {
        const ink = hexRgb(drawnInk(colour, palette, dark));
        const share = dark ? config.labels.areaInk[0] : config.labels.areaInk[1];
        return ink.map((c, k) => c + (label[k]! - c) * share) as Rgb;
      })
    };
  }

  private text(key: number, kind: LabelKind, focus: boolean): FittedLabel {
    const cacheKey = focus ? -1 - key : key;
    const cached = this.fitted.get(cacheKey);
    if (cached) return cached;
    let raw: string;
    if (kind === LabelKind.Note) raw = this.data.nodes[key]!.label;
    else if (kind === LabelKind.Cluster) raw = this.data.clusters[key - this.clusterKey]!.label;
    else raw = this.data.areas[key - this.areaKey]!.label;
    raw = raw.trim() || this.unnamed;
    const fitted =
      kind === LabelKind.Note
        ? fitLabel(
            raw,
            focus ? focusFont : noteFont,
            focus ? config.labels.focusMaxWidth : config.labels.maxWidth,
            focus ? 2 : 1
          )
        : fitLabel(
            raw,
            kind === LabelKind.Area ? areaFont : clusterFont,
            config.labels.focusMaxWidth,
            1
          );
    if (kind === LabelKind.Area)
      fitted.lines = fitted.lines.map((line) => line.toLocaleUpperCase("pt-BR"));
    this.fitted.set(cacheKey, fitted);
    return fitted;
  }

  private candidate(index: number): LabelCandidate {
    return (this.pool[index] ??= {
      key: 0,
      kind: LabelKind.Note,
      x: 0,
      y: 0,
      r: 0,
      width: 0,
      height: 0,
      priority: 0,
      eligible: false,
      scale: 1,
      forced: 0,
      slot: -1,
      shown: false
    });
  }

  /** Chooses, places and fades this frame's names; true while a fade is still moving. */
  update(frame: NameFrame): boolean {
    const { model } = this;
    const labels = config.labels;
    const lineHeight = labels.lineHeight;
    const margin = 40;
    const inside = clamp(frame.inside, 0, 1);
    const frozen = frame.frozen;
    let count = 0;
    /**
     * A name for this frame. `lod` is its level of detail (0..1): it is eligible above `enter`, or
     * above `stay` while it is shown (hysteresis); `quiet` mixes its ink toward the muted one.
     */
    const push = (
      key: number,
      kind: LabelKind,
      x: number,
      y: number,
      r: number,
      lod: number,
      importance: number,
      forced: number,
      quiet: number,
      scale: number
    ) => {
      const shown = this.fader.alpha[key]! > 0;
      if (frozen) forced = 0;
      if (lod < labels.minStrength && !shown && forced === 0) return;
      const fitted = this.text(key, kind, forced === 2);
      const candidate = this.candidate(count);
      candidate.key = key;
      candidate.kind = kind;
      candidate.x = x;
      candidate.y = y;
      candidate.r = r;
      const [padX, padY] = kind === LabelKind.Note ? [2 * labels.halo, 0] : labels.groupPadding;
      candidate.width = fitted.width + padX;
      candidate.height = fitted.lines.length * lineHeight + padY;
      candidate.priority = Math.max(0, lod) * importance;
      candidate.eligible = !frozen && (forced > 0 || lod >= (shown ? labels.stay : labels.enter));
      candidate.ax = 0;
      candidate.ay = 0;
      candidate.anyway = false;
      candidate.scale = scale;
      candidate.forced = forced;
      candidate.slot = shown ? this.fader.slot[key]! : -1;
      candidate.shown = shown;
      this.quietOf[count] = forced > 0 ? Math.min(quiet, 0.5) : quiet;
      count += 1;
    };

    const shortSide = Math.min(frame.width, frame.height);
    // At 0 the person keeps only the ramos' names and the chosen note's.
    const bare = (frame.level ?? 1) <= 0.001;
    const globe = clamp(frame.globe ?? 0, 0, 1);
    const areaCount = this.data.areas.length;
    // On the plane, the box of each ramo's dots (strays aside): its name's places just outside hug it.
    const bounds = this.areaBounds;
    if (bounds.length !== areaCount * 4) this.areaBounds = new Float32Array(areaCount * 4);
    this.areaBounds.fill(NaN);
    if (globe < 0.5)
      for (let i = 0; i < model.nodes; i += 1) {
        const a = model.nodeArea[i]!;
        if (a < 0 || !frame.live[i] || frame.strength[i]! < labels.dotFloor || frame.stray?.[i])
          continue;
        const r = frame.radius[i]!;
        const b = this.areaBounds;
        const x = frame.x[i]!;
        const y = frame.y[i]!;
        if (Number.isNaN(b[a * 4]!)) {
          b[a * 4] = x - r;
          b[a * 4 + 1] = y - r;
          b[a * 4 + 2] = x + r;
          b[a * 4 + 3] = y + r;
        } else {
          b[a * 4] = Math.min(b[a * 4]!, x - r);
          b[a * 4 + 1] = Math.min(b[a * 4 + 1]!, y - r);
          b[a * 4 + 2] = Math.max(b[a * 4 + 2]!, x + r);
          b[a * 4 + 3] = Math.max(b[a * 4 + 3]!, y + r);
        }
      }
    for (let a = 0; a < areaCount; a += 1) {
      const x = frame.areaX[a]!;
      if (Number.isNaN(x)) continue;
      const share = frame.areaStrength[a]!;
      // A receded ramo keeps its name (quieter in ink): the map's places stay named round a choice;
      // a ramo with nothing drawn has none.
      const kept = share > 0.01 ? Math.max(share, labels.areaKept) : 0;
      const own = areaNameStrength(frame.areaRadius[a]!, shortSide) * kept;
      // From inside the ball an area's name stays as a quiet waypoint near its middle when in view.
      const inView =
        x > 0 && x < frame.width && frame.areaY[a]! > 0 && frame.areaY[a]! < frame.height;
      const waypoint = inView ? inside * labels.waypoint * Math.min(1, share * 2) : 0;
      // In the globe from outside, a ramo at the back leaves its name to the front ones (it comes
      // back as the ball turns); with few ramos it stays, quiet.
      const [backFrom, backTo] = labels.areaBack;
      const back =
        areaCount >= labels.areaBackFrom
          ? globe *
            (1 - inside) *
            smoothstep(backFrom, backTo, frame.areaFar[a]! / Math.max(globe, 1e-3))
          : 0;
      const lod = Math.max(own * (1 - back), waypoint);
      const behind = (1 - depthNameShare(frame.areaFar[a]!)) / (1 - labels.behindShare);
      const quiet = clamp(
        Math.max(1 - share, behind * labels.behindQuiet, waypoint > own ? labels.waypointQuiet : 0),
        0,
        1
      );
      const grow = smoothstep(0.05, labels.areaFrom, frame.areaRadius[a]! / Math.max(1, shortSide));
      push(
        this.areaKey + a,
        LabelKind.Area,
        x,
        frame.areaY[a]!,
        // In the globe a ramo's name stays pinned near its middle (a few px of room to move).
        globe >= 0.5 ? Math.min(frame.areaRadius[a]!, labels.areaPin) : frame.areaRadius[a]!,
        lod,
        1000,
        0,
        quiet,
        1 + (labels.areaGrow - 1) * grow
      );
      const last = this.pool[count - 1];
      if (last && last.key === this.areaKey + a) {
        const b = this.areaBounds;
        last.bounds = Number.isNaN(b[a * 4]!)
          ? null
          : { x0: b[a * 4]!, y0: b[a * 4 + 1]!, x1: b[a * 4 + 2]!, y1: b[a * 4 + 3]! };
      }
    }
    // Topics: in the globe from outside named only once well spread on screen, behind the ball's
    // middle not at all; from inside only the strongest few (`insideTopics`), ahead of the eye.
    const topics = this.topicLod;
    let topicCount = 0;
    for (let c = 0; c < this.data.clusters.length && !bare; c += 1) {
      topics[c] = 0;
      const x = frame.clusterX[c]!;
      if (Number.isNaN(x) || model.clusterSize[c]! < labels.clusterMinSize) continue;
      const area = model.clusterArea[c]!;
      const share = area >= 0 ? frame.areaStrength[area]! : 1;
      const spread =
        frame.clusterRadius[c]! / (1 + (labels.clusterGlobe - 1) * globe * (1 - inside));
      const depth = depthNameShare(frame.clusterFar?.[c] ?? 0);
      topics[c] = clusterNameStrength(spread, shortSide) * share * depth;
      if (topics[c]! >= labels.stay) topicCount += 1;
    }
    let topicFloor = 0;
    const topicMax = Math.round(mix(this.data.clusters.length, labels.insideTopics, inside));
    if (!bare && topicCount > topicMax) {
      const ranked = Array.from(topics.subarray(0, this.data.clusters.length)).sort(
        (p, q) => q - p
      );
      topicFloor = ranked[topicMax - 1] ?? 0;
    }
    for (let c = 0; c < this.data.clusters.length && !bare; c += 1) {
      const lod = topics[c]!;
      if (lod <= 0) continue;
      const area = model.clusterArea[c]!;
      const share = area >= 0 ? frame.areaStrength[area]! : 1;
      push(
        this.clusterKey + c,
        LabelKind.Cluster,
        frame.clusterX[c]!,
        frame.clusterY[c]!,
        0,
        lod >= topicFloor ? lod : 0,
        5 + Math.sqrt(model.clusterSize[c]!),
        0,
        clamp(1 - share, 0, 1),
        1
      );
    }
    const first = count;
    for (let i = 0; i < model.nodes; i += 1) {
      const x = frame.x[i]!;
      const y = frame.y[i]!;
      if (
        !frame.live[i] ||
        x < -margin ||
        y < -margin ||
        x > frame.width + margin ||
        y > frame.height + margin
      ) {
        if (this.fader.alpha[i]! > 0) this.fader.drop(i);
        continue;
      }
      const forced = bare && frame.forced[i]! < 2 ? 0 : frame.forced[i]!;
      if (bare && forced < 2) {
        if (this.fader.alpha[i]! > 0) this.fader.drop(i);
        continue;
      }
      const emphasis = frame.strength[i]!;
      const depth = depthNameShare(frame.far[i]!);
      const named = frame.named[i]!;
      const rank =
        frame.nameAll || named === 1 ? 1 : noteNameStrength(model.degree[i]!, frame.spacing[i]!);
      // A receded note (another chosen) has no name; a hovered-away one keeps it, muted; one a
      // spotlight leaves out none at all.
      const lod = named === -1 || emphasis < labels.emphasisFloor ? 0 : rank * depth;
      const quiet = clamp(Math.max((1 - emphasis) / 0.55, (1 - depth) / 0.75), 0, 1);
      const r = i === frame.ring ? frame.ringReach : frame.radius[i]!;
      // A spotlight's notes rank by the host's order (the strongest result first), else by degree.
      const order = frame.rank?.[i] ?? 0;
      push(
        i,
        LabelKind.Note,
        x,
        y,
        r,
        lod,
        order > 0 ? 1 + order : 1 + Math.sqrt(model.degree[i]!),
        forced,
        quiet,
        frame.scale[i]!
      );
      const last = this.pool[count - 1];
      if (last && last.key === i) {
        last.ax = frame.awayX[i]!;
        last.ay = frame.awayY[i]!;
        last.anyway = order > 0;
      }
    }
    // Only the strongest notes are weighed: the forced and shown first, then by rank.
    if (count - first > labels.candidates) {
      const notes = this.pool
        .slice(first, count)
        .map((c, k) => ({ c, q: this.quietOf[first + k]! }));
      notes.sort(
        (p, q) =>
          q.c.forced - p.c.forced ||
          Number(q.c.shown) - Number(p.c.shown) ||
          q.c.priority - p.c.priority
      );
      notes.forEach(({ c, q }, k) => {
        this.pool[first + k] = c;
        this.quietOf[first + k] = q;
      });
      // Those left out leave at once: unplaced, they hold no room, so they may not be drawn.
      for (let k = labels.candidates; k < notes.length; k += 1) this.fader.drop(notes[k]!.c.key);
      count = first + labels.candidates;
    }

    // From inside the ball: more room round each name.
    const budget = frame.nameAll ? Infinity : Math.round(frame.budget);
    // On the plane a ramo's name keeps off the dots (the globe's ball is dots all through: its
    // names stand over them, as before).
    const plane = (frame.globe ?? 0) < 0.5;
    if (plane) this.dots.build(frame, labels.dotFloor);
    const areaKey = this.areaKey;
    this.placement = placeLabels(
      this.pool,
      count,
      frame,
      frame.obstacles,
      this.grid,
      this.placement,
      budget,
      labels.padding + inside * labels.insideGap,
      frame.soft,
      this.softGrid,
      plane ? (box, area) => this.dots.test(box, area) : undefined,
      (key) => key - areaKey,
      (area) => this.outward(frame, area)
    );
    this.thinNotes(count, inside);
    let moving = false;
    this.drawn.length = 0;
    for (let k = 0; k < count; k += 1) {
      const candidate = this.pool[k]!;
      const state = this.placement.state[k]!;
      if (state === LabelState.Dropped) {
        this.fader.drop(candidate.key);
        continue;
      }
      if (state === LabelState.Absent) continue;
      const slot = state === LabelState.Placed ? this.placement.slot[k]! : -1;
      if (this.fader.step(candidate.key, slot, frame.elapsed, frame.instant)) moving = true;
      const alpha = smoothstep(0, 1, this.fader.alpha[candidate.key]!);
      const at = this.fader.slot[candidate.key]!;
      if (alpha <= 0 || at < 0) continue;
      const dot = candidate.kind === LabelKind.Note ? frame.dot?.[candidate.key] : undefined;
      const leader =
        dot !== undefined && candidate.r - dot > config.labels.leaderFrom
          ? { x: candidate.x, y: candidate.y, r: dot }
          : undefined;
      this.drawn.push({
        ...(leader ? { leader } : {}),
        key: candidate.key,
        kind: candidate.kind,
        box: slotBox(candidate, at, { x0: 0, y0: 0, x1: 0, y1: 0 }, frame),
        alpha,
        forced: candidate.forced,
        area: candidate.kind === LabelKind.Area ? candidate.key - this.areaKey : -1,
        quiet: this.quietOf[k]!,
        scale: candidate.scale,
        plate: candidate.kind === LabelKind.Area && this.placement.plate?.[k] === 1
      });
    }
    return moving;
  }

  /** A ramo's outward direction on screen: from the middle of the ramos drawn to its own. */
  private outward(frame: NameFrame, area: number): readonly [number, number] {
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (let a = 0; a < frame.areaX.length; a += 1) {
      if (Number.isNaN(frame.areaX[a]!) || frame.areaStrength[a]! <= 0.01) continue;
      sx += frame.areaX[a]!;
      sy += frame.areaY[a]!;
      count += 1;
    }
    if (count === 0 || Number.isNaN(frame.areaX[area]!)) return [0, 0];
    const dx = frame.areaX[area]! - sx / count;
    const dy = frame.areaY[area]! - sy / count;
    const length = Math.hypot(dx, dy);
    return length < 1e-6 ? [0, 0] : [dx / length, dy / length];
  }

  /**
   * Never the same title twice in view (two notes may share one), and from inside the globe at most
   * one note's name per `insideCell`: the stronger keeps its place (the forced always do), the
   * other leaves (fading out where it stood, if it was shown).
   */
  private readonly seenTitles = new Set<string>();
  private readonly seenCells = new Set<number>();
  private thinNotes(count: number, inside: number) {
    const { placement, pool } = this;
    const order: number[] = [];
    for (let k = 0; k < count; k += 1)
      if (pool[k]!.kind === LabelKind.Note && placement.state[k] === LabelState.Placed)
        order.push(k);
    if (order.length < 2) return;
    order.sort(
      (p, q) =>
        pool[q]!.forced - pool[p]!.forced ||
        Number(pool[q]!.shown) - Number(pool[p]!.shown) ||
        pool[q]!.priority - pool[p]!.priority ||
        pool[p]!.key - pool[q]!.key
    );
    this.seenTitles.clear();
    this.seenCells.clear();
    const [cellWidth, cellHeight] = config.labels.insideCell;
    const cells = inside >= 0.5;
    const box: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };
    for (const k of order) {
      const candidate = pool[k]!;
      const title = this.text(candidate.key, LabelKind.Note, candidate.forced === 2).lines.join(
        " "
      );
      slotBox(candidate, placement.slot[k]!, box);
      const cell =
        Math.floor((box.x0 + box.x1) / 2 / cellWidth) * 4096 +
        Math.floor((box.y0 + box.y1) / 2 / cellHeight);
      const taken = this.seenTitles.has(title) || (cells && this.seenCells.has(cell));
      if (taken && candidate.forced === 0) {
        placement.state[k] = candidate.shown ? LabelState.Leaving : LabelState.Absent;
        if (!candidate.shown) placement.slot[k] = -1;
        continue;
      }
      this.seenTitles.add(title);
      if (cells) this.seenCells.add(cell);
    }
  }

  draw(context: CanvasRenderingContext2D) {
    const { label, muted, faint, canvas, areas } = this.colours;
    const lineHeight = config.labels.lineHeight;
    const ratio = context.getTransform().a || 1;
    const text = context as CanvasRenderingContext2D & {
      letterSpacing: string;
      fontKerning: string;
    };
    context.textBaseline = "middle";
    context.textAlign = "center";
    context.lineJoin = "round";
    text.fontKerning = "none";
    const mixed = (from: Rgb, to: Rgb, t: number): Rgb =>
      [0, 1, 2].map((k) => from[k]! + (to[k]! - from[k]!) * t) as Rgb;
    // Topics, then notes, then the areas' names on top: the ramos' names are the strongest text.
    for (const pass of [LabelKind.Cluster, LabelKind.Note, LabelKind.Area]) {
      for (const item of this.drawn) {
        if (item.kind !== pass) continue;
        const focus = item.kind === LabelKind.Note && item.forced === 2;
        const fitted = this.text(item.key, item.kind, focus);
        const base =
          item.kind === LabelKind.Area
            ? areaFont
            : item.kind === LabelKind.Cluster
              ? clusterFont
              : focus
                ? focusFont
                : noteFont;
        const shownFont = item.scale === 1 ? base : { ...base, size: base.size * item.scale };
        context.font = cssFont(shownFont);
        text.letterSpacing = `${shownFont.tracking ?? 0}em`;
        const ink =
          item.kind === LabelKind.Area
            ? mixed(areas[item.area] ?? label, muted, item.quiet * 0.8)
            : item.kind === LabelKind.Cluster
              ? mixed(muted, faint, item.quiet)
              : mixed(label, muted, item.quiet);
        const x = (item.box.x0 + item.box.x1) / 2;
        const step = lineHeight * item.scale;
        const top = (item.box.y0 + item.box.y1) / 2 - (fitted.lines.length * step) / 2;
        const rows = fitted.lines.map((line, row) => [line, top + row * step + step / 2] as const);
        if (item.kind === LabelKind.Note) {
          if (item.leader) {
            // From the dot's edge to the near side of the name's box.
            const { x: lx, y: ly, r } = item.leader;
            const bx = Math.min(Math.max(lx, item.box.x0), item.box.x1);
            const by = Math.min(Math.max(ly, item.box.y0), item.box.y1);
            const length = Math.hypot(bx - lx, by - ly);
            if (length > r + 4) {
              const ux = (bx - lx) / length;
              const uy = (by - ly) / length;
              context.strokeStyle = rgba(muted, item.alpha * 0.7);
              context.lineWidth = 1;
              context.beginPath();
              context.moveTo(lx + ux * (r + 2), ly + uy * (r + 2));
              context.lineTo(bx - ux * 2, by - uy * 2);
              context.stroke();
            }
          }
          if (focus) {
            // The chosen note's name on a small pill of the canvas: no line ever crosses it.
            const [padX, padY] = config.labels.pill;
            const w = item.box.x1 - item.box.x0 + 2 * padX - 2 * config.labels.halo;
            const h = item.box.y1 - item.box.y0 + 2 * padY;
            context.fillStyle = rgba(canvas, item.alpha * 0.94);
            context.beginPath();
            context.roundRect(x - w / 2, item.box.y0 - padY, w, h, Math.min(h / 2, 9));
            context.fill();
          }
          // A thin, even halo of the canvas: a line under the name never runs through a letter.
          context.fillStyle = rgba(ink, item.alpha);
          context.lineWidth = config.labels.halo * 2;
          context.strokeStyle = rgba(canvas, item.alpha * 0.92);
          for (const [line, y] of rows) {
            context.strokeText(line, x, y);
            context.fillText(line, x, y);
          }
          continue;
        }
        if (item.plate) {
          // Over dots (no clean place was near): a soft plate of the canvas under the letters.
          const [padX, padY] = config.labels.areaPlatePad;
          const w = item.box.x1 - item.box.x0 - config.labels.groupPadding[0] + 2 * padX;
          const h = item.box.y1 - item.box.y0 - config.labels.groupPadding[1] + 2 * padY;
          const alpha = config.labels.areaPlate[this.dark ? 0 : 1];
          context.fillStyle = rgba(canvas, item.alpha * alpha);
          context.beginPath();
          context.roundRect(x - w / 2, (item.box.y0 + item.box.y1) / 2 - h / 2, w, h, h / 2);
          context.fill();
        }
        // An area's or topic's name: a soft glow of the canvas round the letters (it reads over any
        // crowd of dots or wash), a crisp outline of it, then the letters in their ink.
        context.shadowColor = rgba(canvas, item.alpha * config.labels.groupHaloAlpha);
        context.shadowBlur = config.labels.groupHalo * ratio;
        context.fillStyle = rgba(canvas, item.alpha * 0.6);
        for (const [line, y] of rows) context.fillText(line, x, y);
        context.shadowColor = "rgba(0, 0, 0, 0)";
        context.shadowBlur = 0;
        if (item.kind === LabelKind.Area) {
          // A soft halo of the canvas (`areaHalo` px round the letters, at `areaHaloAlpha`): the
          // name reads over any dot or line under it.
          context.shadowColor = rgba(canvas, item.alpha * config.labels.areaHaloAlpha);
          context.shadowBlur = config.labels.areaHalo * ratio;
          context.lineWidth = config.labels.areaHalo * 2;
          context.strokeStyle = rgba(canvas, item.alpha * config.labels.areaHaloAlpha);
          for (const [line, y] of rows) context.strokeText(line, x, y);
          context.shadowColor = "rgba(0, 0, 0, 0)";
          context.shadowBlur = 0;
        }
        context.lineWidth = item.kind === LabelKind.Area ? config.labels.areaStroke * 2 : 4;
        context.strokeStyle = rgba(canvas, item.alpha * 0.85);
        context.fillStyle = rgba(ink, item.alpha);
        for (const [line, y] of rows) {
          context.strokeText(line, x, y);
          context.fillText(line, x, y);
        }
      }
    }
    text.letterSpacing = "0em";
  }

  /** A ramo's ink as its name is drawn, `quiet` of the way toward the muted ink, as a CSS colour at an alpha. */
  areaInk(): (area: number, quiet: number) => (alpha: number) => string {
    const { areas, label, muted } = this.colours;
    return (area, quiet) => {
      const base = areas[area] ?? label;
      const ink = base.map((c, k) => c + (muted[k]! - c) * quiet) as Rgb;
      return (alpha) => rgba(ink, alpha);
    };
  }

  /** The canvas colour at an alpha (a name's halo). */
  canvasInk(alpha: number): string {
    return rgba(this.colours.canvas, alpha);
  }

  /** The area whose name is under a point (CSS px), or null. */
  areaAt(x: number, y: number): number | null {
    for (const item of this.drawn)
      if (
        item.kind === LabelKind.Area &&
        item.alpha > 0.3 &&
        x >= item.box.x0 &&
        x <= item.box.x1 &&
        y >= item.box.y0 &&
        y <= item.box.y1
      )
        return item.area;
    return null;
  }

  /** What is drawn now: each name's kind, box (CSS px) and alpha (a test and the lab read it). */
  shown(): readonly {
    key: number;
    kind: LabelKind;
    box: Box;
    alpha: number;
    /** A ramo's name: its ramo, and whether it stands on its plate (over dots). */
    area: number;
    plate: boolean;
  }[] {
    return this.drawn;
  }

  /** How many notes' names are drawn now (the lab's check). */
  get noteCount(): number {
    let count = 0;
    for (const item of this.drawn) if (item.kind === LabelKind.Note && item.alpha > 0.5) count += 1;
    return count;
  }

  /** How many names are drawn now (for the lab's readout). */
  get count(): number {
    return this.drawn.length;
  }
}
