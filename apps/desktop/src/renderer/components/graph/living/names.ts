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
  type FittedLabel,
  type LabelCandidate,
  type Placement
} from "./labels";
import {
  areaNameStrength,
  clamp,
  clusterNameStrength,
  depthNameShare,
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

/** What the names need of a frame. */
export interface NameFrame {
  width: number;
  height: number;
  x: Float32Array;
  y: Float32Array;
  radius: Float32Array;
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
  private drawn: Drawn[] = [];
  private readonly clusterKey: number;
  private readonly areaKey: number;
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
  }

  /** `areaColours`: each area's colour (`livingAreaColours`), the one its notes are drawn in. */
  setPalette(palette: GraphPalette, dark: boolean, areaColours: readonly string[]) {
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
      candidate.scale = scale;
      candidate.forced = forced;
      candidate.slot = shown ? this.fader.slot[key]! : -1;
      candidate.shown = shown;
      this.quietOf[count] = forced > 0 ? Math.min(quiet, 0.5) : quiet;
      count += 1;
    };

    const shortSide = Math.min(frame.width, frame.height);
    for (let a = 0; a < this.data.areas.length; a += 1) {
      const x = frame.areaX[a]!;
      if (Number.isNaN(x)) continue;
      const share = frame.areaStrength[a]!;
      const own = areaNameStrength(frame.areaRadius[a]!, shortSide) * share;
      // From inside the ball an area's name stays as a quiet waypoint near its middle when in view.
      const inView =
        x > 0 && x < frame.width && frame.areaY[a]! > 0 && frame.areaY[a]! < frame.height;
      const waypoint = inView ? inside * labels.waypoint * Math.min(1, share * 2) : 0;
      const lod = Math.max(own, waypoint);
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
        0,
        lod,
        1000,
        0,
        quiet,
        1 + (labels.areaGrow - 1) * grow
      );
    }
    for (let c = 0; c < this.data.clusters.length; c += 1) {
      const x = frame.clusterX[c]!;
      if (Number.isNaN(x) || model.clusterSize[c]! < labels.clusterMinSize) continue;
      const area = model.clusterArea[c]!;
      const share = area >= 0 ? frame.areaStrength[area]! : 1;
      push(
        this.clusterKey + c,
        LabelKind.Cluster,
        x,
        frame.clusterY[c]!,
        0,
        clusterNameStrength(frame.clusterRadius[c]!, shortSide) * share,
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
      const forced = frame.forced[i]!;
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
      push(
        i,
        LabelKind.Note,
        x,
        y,
        r,
        lod,
        1 + Math.sqrt(model.degree[i]!),
        forced,
        quiet,
        frame.scale[i]!
      );
      const last = this.pool[count - 1];
      if (last && last.key === i) {
        last.ax = frame.awayX[i]!;
        last.ay = frame.awayY[i]!;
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
      this.softGrid
    );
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
      this.drawn.push({
        key: candidate.key,
        kind: candidate.kind,
        box: slotBox(candidate, at, { x0: 0, y0: 0, x1: 0, y1: 0 }),
        alpha,
        forced: candidate.forced,
        area: candidate.kind === LabelKind.Area ? candidate.key - this.areaKey : -1,
        quiet: this.quietOf[k]!,
        scale: candidate.scale
      });
    }
    return moving;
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
        // An area's or topic's name: a soft glow of the canvas round the letters (it reads over any
        // crowd of dots or wash), a crisp outline of it, then the letters in their ink.
        context.shadowColor = rgba(canvas, item.alpha * config.labels.groupHaloAlpha);
        context.shadowBlur = config.labels.groupHalo * ratio;
        context.fillStyle = rgba(canvas, item.alpha * 0.6);
        for (const [line, y] of rows) context.fillText(line, x, y);
        context.shadowColor = "rgba(0, 0, 0, 0)";
        context.shadowBlur = 0;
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
  shown(): readonly { key: number; kind: LabelKind; box: Box; alpha: number }[] {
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
