import type { Translator } from "@app/i18n";

import { withArrowSlot, type MeasureText, type VizFont } from "../font-metrics";
import { confidenceWord } from "../scales";
import {
  boxesOverlap,
  labelClearance,
  placeRingWord,
  round1,
  sweepDialLabels,
  sweepOrder,
  sweepStyles,
  type Box,
  type PlacedRingWord,
  type Segment,
  type SweepGroup,
  type SweepLayout,
  type SweepStyle
} from "../label-board";
import {
  fullRegimeMax,
  headerIsDirected,
  metaLine,
  otherBranchTail,
  sectorHeader,
  sectorSuggested,
  sectors,
  type DialBand,
  type DialModel,
  type DialNeighbour
} from "./dial-model";

/**
 * The dial's layout (F6 T212, D7; design §5.1 "Layout", "Density", round 3-4): a pure function from
 * the model, the words and the committed metrics table to SVG coordinates. Labels are placed first
 * (the LabelBoard's sweep), each mark sits where its label's ray meets its ring and is spread along
 * that ring; then the kind arcs span each kind's rays, the spokes run from the centre card to the
 * marks, and the confidence words find their spot at 12 o'clock. Two calls with the same input give
 * the same numbers, so two renders are the same SVG (A7).
 *
 * Two sizes: `wide` (a figure 832 px across, the record's 1440 frame) and `compact` (a figure
 * `compactFigureWidth` across at 960: rings and RL × 0.85 at ≤12; the record's rings at density).
 * Two regimes: `full` (≤12: 16 px discs with glyphs, spokes, three-line names and a meta line) and
 * `dense` (13-40: 8 px dots, no spokes but the selected one's, one or two lines).
 */

export type DialSize = "wide" | "compact";
export type DialRegime = "full" | "dense";

export interface DialRings {
  high: number;
  medium: number;
  low: number;
}

export interface DialGeometry {
  size: DialSize;
  regime: DialRegime;
  /** The figure's own frame: labels stay inside x 0-width, y 0-height. */
  width: number;
  height: number;
  cx: number;
  cy: number;
  rings: DialRings;
  /** The band edges: alta inside the first, média to the second; baixa on the sheet. */
  bands: readonly [number, number];
  /** The disc's radius: the sheet's edge, 12 px past the outer ring. */
  disc: number;
  arcRadius: number;
  arcWidth: number;
  labelRadius: number;
  corridor: number;
  maxWidth: number;
}

/** The figure's width at which the dial takes its wide geometry (the record's 832 px figure). */
export const wideFigureWidth = 832;

/**
 * The compact figure's width: the chart slot of the narrowest window (960 px, the app's minimum) with
 * the rail and the closed context strip beside the Map, about 788 px, less a margin. It was 800, read
 * on the screens' stand (an 896 px card); live, at 960, the slot was 12 px narrower, so the figure
 * scrolled and cut the right column's last word mid-word (T233 V2, live `map-dial` at 960).
 */
export const compactFigureWidth = 784;

/**
 * How far a full window may grow the figure above its natural size, text with it (FULLW). Never
 * below it: the figure is drawn at its own size or larger, so no chart text falls under 12 px.
 */
export const figureMaxGrow = 1.25;

/**
 * The narrowest chart host that draws the wide figure at its own size (T212 round 3): the widest
 * wide view (labels, headers and ring words, padded) of the record's sets in every locale is under
 * it, so the SVG is never scaled down and no chart text falls under 12 px. Below it, compact.
 */
export const wideHostFrom = 872;

const scaled = (value: number, factor: number) => Math.round(value * factor * 2) / 2;

/**
 * The label band's height: the record's 557 px (to the 4 px grid) at 1440; at compact width the
 * dense columns get 32 px more, since their labels are 16 px narrower (fewer cut names).
 */
export const denseHeight = 560;
export const compactDenseHeight = 560;

/** The record's rings, bands, disc and arcs for a regime and size (design §5.1 "Density"). */
export function dialGeometry(size: DialSize, regime: DialRegime): DialGeometry {
  // Compact (design §5.1): rings and RL × 0.75 with names in full. At density the rings stay the
  // record's: on rings × 0.75 (or × 0.9) 40 dots touch and leaders cross (the sweep's own checks,
  // 1.9-2.2 px apart), and the compact figure still leaves each label column about 180 px.
  // Measured in round 3 at a 685 px column: rings × 0.75 at density leave 40 marks touching
  // (19-28 defects), × 0.85 still 9-10; so density keeps the record's rings.
  // Round 4: the full regime holds to 12 at compact width too; rings × 0.75 leave an alta mark at
  // 3 o'clock no room for its spoke past the centre card, so compact full is × 0.85 on a 540 px band.
  const factor = size === "compact" && regime === "full" ? 0.85 : 1;
  const base =
    regime === "full"
      ? { rings: [128, 164, 200], bands: [146, 182], disc: 212, arc: 217, rl: 230, max: 224 }
      : { rings: [112, 144, 176], bands: [128, 160], disc: 188, arc: 194, rl: 210, max: 244 };
  const width = size === "wide" ? wideFigureWidth : compactFigureWidth;
  const height =
    regime === "dense"
      ? size === "wide"
        ? denseHeight
        : compactDenseHeight
      : size === "wide"
        ? 560
        : 540;
  const [high, medium, low] = base.rings.map((r) => scaled(r, factor)) as [number, number, number];
  return {
    size,
    regime,
    width,
    height,
    cx: width / 2,
    cy: height / 2,
    rings: { high, medium, low },
    bands: [scaled(base.bands[0]!, factor), scaled(base.bands[1]!, factor)],
    disc: scaled(base.disc, factor),
    arcRadius: scaled(base.arc, factor),
    arcWidth: 6,
    labelRadius: scaled(base.rl, factor),
    corridor: scaled(64, factor),
    // Compact density keeps every label inside its compact frame (round 4: the English 40).
    maxWidth: size === "compact" && regime === "dense" ? base.max - 8 : base.max
  };
}

/**
 * The regime for a count: ≤12 full (every neighbour named in full), 13-40 dense, at every width
 * from 960 (T212 round 4: the count alone decides; the size only scales the full rings).
 */
export function dialRegime(count: number): DialRegime {
  return count > fullRegimeMax ? "dense" : "full";
}

/**
 * The least distance between two neighbouring leaders, at their label ends where the geometry
 * allows (T200 review, Annex E P6): 12 px in the full regime; at density the sweep's own test shows
 * 12 cannot hold at 40 with the record's geometry (the primitives' note), so 6 holds there, and the
 * sweep's defect list says when even that fails.
 */
export function leaderGapFor(regime: DialRegime, count: number): number {
  if (regime === "full") return 12;
  return count <= 24 ? 8 : 6;
}

/** The sweep's style for a regime: the record's, with the leader gap and one label face. */
export function dialStyle(regime: DialRegime, count: number): SweepStyle {
  const base = sweepStyles[regime];
  return {
    ...base,
    // The selected label keeps the regular face: a selection never re-wraps a name, so labels do
    // not move when the person selects (design §4.4: labels never move after rest).
    labelSelected: base.label,
    leaderGap: leaderGapFor(regime, count),
    // Above 30 neighbours a label gap of 2 px (the record's 1, T200's 3): the room lets the names
    // whose one line would keep fewer than five words take two (round 2's truncation rule).
    ...(regime === "dense" && count > 30 ? { gapItem: 2, lineHeight: 15 } : {}),
    // Two stacked two-line names read as one paragraph: 5 px apart at least (round 3).
    ...(regime === "dense" ? { gapTwoLine: 5 } : {}),
    headerAnchor: "curve"
  };
}

/** The ring a neighbour's mark sits on: its band's; an unknown band sits on baixa as a square. */
export function ringOf(geometry: DialGeometry, value: DialBand): number {
  return value === "unknown" ? geometry.rings.low : geometry.rings[value];
}

const strengthOf: Readonly<Record<DialBand, number>> = { high: 0, medium: 1, low: 2, unknown: 3 };

/** The sweep's groups: the model's sectors, their headers, their labels and meta lines. */
export function dialGroups(
  t: Translator,
  model: Pick<DialModel, "neighbours">,
  geometry: DialGeometry,
  nounHeaders: ReadonlySet<string> = new Set()
): SweepGroup[] {
  return sectors(model).map(({ kind, members }) => {
    // A noun header says no direction, so its labels say theirs.
    const directed = !nounHeaders.has(kind) && headerIsDirected(kind, members);
    const subheader = sectorSuggested(t, members);
    return {
      id: kind,
      header: sectorHeader(t, kind, members, nounHeaders.has(kind) ? "noun" : "phrase"),
      ...(subheader ? { subheader } : {}),
      items: members.map((each) => {
        const meta = geometry.regime === "full" ? metaLine(t, each, directed) : "";
        return {
          id: each.id,
          // At density there is no meta line: a neighbour in another branch keeps its ↗ after the
          // name, never cut with it (drawn as the arrow path; the measure gives it its slot).
          title: each.title,
          ...(geometry.regime === "dense" && each.otherBranch ? { tail: otherBranchTail } : {}),
          ring: ringOf(geometry, each.band),
          strength: strengthOf[each.band] + (each.suggested ? 0.5 : 0),
          ...(meta ? { meta } : {})
        };
      })
    };
  });
}

export interface DialArc {
  kind: string;
  side: "R" | "L";
  /** Clockwise degrees from 12 o'clock. */
  from: number;
  to: number;
  d: string;
}

export interface DialSpoke extends Segment {
  id: string;
  width: number;
  dashed: boolean;
}

export interface RingWord extends PlacedRingWord {
  /** The band the word's knock-out is filled with. */
  fill: string;
}

export interface DialLayout {
  geometry: DialGeometry;
  sweep: SweepLayout;
  arcs: DialArc[];
  spokes: DialSpoke[];
  ringWords: RingWord[];
  /** The mark ids clockwise from 12 o'clock: the keyboard's order and the list twin's. */
  order: string[];
  /** The drawn extent, padded: the SVG's viewBox. */
  view: Box;
  /** Every defect: the sweep's, the ring words' and the dial's own checks. */
  defects: string[];
}

/** How far past a mark's radius its selection or focus ring reaches (focus ring r + 5, 2 px). */
export const selectionRingReach = 6;

/** The centre card (design §5.1 round 3): 136 × 60, rx 14, a 6 px halo. */
export const centreCard = { width: 136, height: 60, radius: 14, halo: 6 } as const;

/** Where a ray from the centre leaves the card's halo, plus `gap`. */
function cardEdge(cos: number, sin: number, gap: number): number {
  const hw = centreCard.width / 2 + centreCard.halo;
  const hh = centreCard.height / 2 + centreCard.halo;
  const tx = Math.abs(cos) < 1e-9 ? Infinity : hw / Math.abs(cos);
  const ty = Math.abs(sin) < 1e-9 ? Infinity : hh / Math.abs(sin);
  return Math.min(tx, ty) + gap;
}

const turn = 360;
/** A mark's angle (radians, y down, 0 at 3 o'clock) as clockwise degrees from 12 o'clock. */
export const clockwise = (angle: number) => ((((angle * 180) / Math.PI + 90) % turn) + turn) % turn;

export function arcPath(cx: number, cy: number, r: number, from: number, to: number): string {
  const at = (deg: number) => [
    round1(cx + r * Math.sin((deg * Math.PI) / 180)),
    round1(cy - r * Math.cos((deg * Math.PI) / 180))
  ];
  const [x0, y0] = at(from);
  const [x1, y1] = at(to);
  return `M${x0} ${y0}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x1} ${y1}`;
}

/** The ring words' face: Inter 12 (no chart text under 12 px, T212 round 3), regular, `--text-tertiary` (the primitives' sheet, ≥4.78:1). */
export const ringWordFont: VizFont = { family: "ui", size: 12, weight: 400 };

const spokeWidth: Readonly<Record<DialBand, number>> = {
  high: 2.5,
  medium: 2,
  low: 1.5,
  unknown: 1.5
};

/**
 * The whole dial for a model: the sweep (labels first), the arcs, the spokes and the ring words.
 * It knows no selection (T212 round 2): marks, labels and leaders never move when the person
 * selects or hovers; the figure draws the selection's ring and spoke over this layout.
 */
/**
 * The widest view any figure may take (T212 round 5): the narrowest host that draws the wide size,
 * for both sizes, so the SVG never scrolls inside its card.
 */
export const viewMaxWidth = wideHostFrom;

/**
 * The whole dial for a model. A sector phrase that would push the view past `viewMaxWidth`, or
 * past its column and the overhang a header may take, falls back to its noun form ("contraddizione
 * · 5"), widest first, until the view fits (T212 round 5).
 */
export function layoutDial(input: {
  t: Translator;
  model: Pick<DialModel, "neighbours">;
  size: DialSize;
  measure: MeasureText;
}): DialLayout {
  const noun = new Set<string>();
  for (;;) {
    const layout = placeDial({ ...input, nounHeaders: noun });
    const tooWide = layout.defects
      .filter((each) => each.startsWith("header too wide: "))
      .map((each) => each.slice("header too wide: ".length));
    const overflow = layout.view.x1 - layout.view.x0 > viewMaxWidth;
    const candidates = layout.sweep.headers
      .filter((header) => header.groupId !== "related" && !noun.has(header.groupId))
      .filter((header) => tooWide.length === 0 || tooWide.includes(header.groupId))
      .sort((a, b) => b.box.x1 - b.box.x0 - (a.box.x1 - a.box.x0));
    if ((tooWide.length === 0 && !overflow) || candidates.length === 0) {
      if (overflow)
        layout.defects.push(`view wider than its host: ${layout.view.x1 - layout.view.x0}`);
      return layout;
    }
    noun.add(candidates[0]!.groupId);
  }
}

function placeDial({
  t,
  model,
  size,
  measure,
  nounHeaders
}: {
  t: Translator;
  model: Pick<DialModel, "neighbours">;
  size: DialSize;
  measure: MeasureText;
  nounHeaders: ReadonlySet<string>;
}): DialLayout {
  const count = model.neighbours.length;
  const regime = dialRegime(count);
  const geometry = dialGeometry(size, regime);
  const { cx, cy } = geometry;
  const style = dialStyle(regime, count);
  const sweep = sweepDialLabels({
    groups: dialGroups(t, model, geometry, nounHeaders),
    geometry: {
      cx,
      cy,
      top: 0,
      bottom: geometry.height,
      left: 0,
      right: geometry.width,
      labelRadius: geometry.labelRadius,
      corridor: geometry.corridor,
      maxWidth: geometry.maxWidth
    },
    style,
    measure: withArrowSlot(measure),
    locale: t.locale
  });
  const defects = [...sweep.defects];
  const byId = new Map(model.neighbours.map((each) => [each.id, each] as const));
  const marks = sweep.marks.map((mark) => ({ mark, item: byId.get(mark.id)! }));

  // Kind arcs: each kind's arc runs to the midpoints with its neighbours on the same side
  // (gen-relations.mjs:403-427): 1.2° short of the midpoint, 5° past an end.
  const arcs: DialArc[] = [];
  for (const side of ["R", "L"] as const) {
    const onSide = sweep.labels
      .filter((label) => label.side === side)
      .map((label) => {
        const found = marks.find((each) => each.mark.id === label.id)!;
        return { kind: found.item.kind as string, deg: clockwise(found.mark.angle) };
      })
      .sort((a, b) => a.deg - b.deg);
    const kinds = [...new Set(onSide.map((each) => each.kind))];
    for (const k of kinds) {
      const indexes = onSide.flatMap((each, index) => (each.kind === k ? [index] : []));
      const first = indexes[0]!;
      const last = indexes.at(-1)!;
      const from =
        first > 0
          ? (onSide[first]!.deg + onSide[first - 1]!.deg) / 2 + 1.2
          : onSide[first]!.deg - 5;
      const to =
        last < onSide.length - 1
          ? (onSide[last]!.deg + onSide[last + 1]!.deg) / 2 - 1.2
          : onSide[last]!.deg + 5;
      arcs.push({
        kind: k,
        side,
        from: round1(from),
        to: round1(to),
        d: arcPath(cx, cy, geometry.arcRadius, round1(from), round1(to))
      });
    }
  }

  // Spokes: one per neighbour, from the card's halo to just short of the mark's selection ring (band
  // weight, dashed for a suggestion). The figure draws all of them at ≤12 and only the selected
  // one at density, so at density they are no obstacle for the ring words.
  const spokes: DialSpoke[] = [];
  const ringRoom = style.markRadius + 4;
  for (const { mark, item } of marks) {
    const cos = Math.cos(mark.angle);
    const sin = Math.sin(mark.angle);
    const from = cardEdge(cos, sin, 4);
    const to = mark.ring - Math.max(mark.outer, ringRoom) - 2;
    if (to - from < 4) {
      if (regime === "full") defects.push(`spoke too short: ${item.id}`);
      continue;
    }
    spokes.push({
      id: item.id,
      x1: round1(cx + from * cos),
      y1: round1(cy + from * sin),
      x2: round1(cx + to * cos),
      y2: round1(cy + to * sin),
      width: spokeWidth[item.band],
      dashed: item.suggested
    });
  }
  const drawnSpokes = regime === "full" ? spokes : [];

  // The confidence words at 12 o'clock, clear of marks, leaders, spokes, labels, headers and arcs.
  const arcBoxes = arcs.flatMap((arc) => {
    const boxes: Box[] = [];
    for (let deg = arc.from; deg <= arc.to; deg += 3) {
      const x = cx + geometry.arcRadius * Math.sin((deg * Math.PI) / 180);
      const y = cy - geometry.arcRadius * Math.cos((deg * Math.PI) / 180);
      const half = geometry.arcWidth / 2;
      boxes.push({ x0: x - half, y0: y - half, x1: x + half, y1: y + half });
    }
    return boxes;
  });
  // Every mark may be drawn selected, hovered or focused: its ring (radius + 3, the focus ring + 5,
  // stroke included) is occupied, so no ring word sits where a selection would cover it (round 3).
  const ringed = (regime === "dense" ? 4 : 8) + selectionRingReach;
  const obstacles = {
    marks: sweep.marks.map((mark) => ({ ...mark, outer: Math.max(mark.outer, ringed) })),
    leaders: [...sweep.leaders, ...drawnSpokes.map((spoke) => ({ ...spoke, length: 0 }))],
    labels: sweep.labels,
    headers: [
      ...sweep.headers,
      ...arcBoxes.map((box) => ({ box }) as unknown as (typeof sweep.headers)[number])
    ]
  };
  const options = { font: ringWordFont, clearance: labelClearance, markClearance: 12 };
  const fills = {
    high: "--viz-band-1",
    medium: "--viz-band-2",
    low: "--surface-raised"
  } as const;
  // A band word slides up to the primitive's 48 px from 12 o'clock; where 40 leaders crowd the top
  // (English at compact width) it may slide on to 80 px, still on its own ring. Only where no spot
  // keeps clear of every mark's selection ring does it settle for clearing the marks themselves.
  const bandWord = (value: "high" | "medium" | "low") => {
    const place = (maxShift: number, around: typeof obstacles) =>
      placeRingWord(
        t(`viz.bands.${value}`),
        { cx, cy, r: geometry.rings[value] },
        around,
        measure,
        { ...options, maxShift }
      );
    for (const around of [obstacles, { ...obstacles, marks: sweep.marks }])
      for (const shift of [48, 80]) {
        const spot = place(shift, around);
        if (!spot.defect) return spot;
      }
    return place(80, obstacles);
  };
  const ringWords: RingWord[] = (["high", "medium", "low"] as const).map((value) => ({
    ...bandWord(value),
    fill: fills[value]
  }));
  // "confiança" heads the rings: above the disc, a few px nearer than on the primitives' sheet
  // (8 instead of 12), clear of the kind arcs; where leaders cross 12 o'clock (density in English,
  // "confidence" is longer) it steps up the 12 o'clock corridor, 4 px at a time, to the first
  // clear row, so it still stands over the rings it names.
  // It keeps 8 px more from the kind arcs' ends than the ring words do (round 2).
  const headingObstacles = {
    ...obstacles,
    headers: [
      ...sweep.headers,
      ...arcBoxes.map(
        (box) =>
          ({
            box: { x0: box.x0 - 8, y0: box.y0 - 8, x1: box.x1 + 8, y1: box.y1 + 8 }
          }) as unknown as (typeof sweep.headers)[number]
      )
    ]
  };
  const heading = (y: number) =>
    placeRingWord(confidenceWord(t), { cx, y }, headingObstacles, measure, {
      ...options,
      maxShift: 32
    });
  let head = heading(cy - geometry.disc - 8);
  for (let y = cy - geometry.disc - 12; head.defect && y >= 8; y -= 4) {
    const next = heading(y);
    if (!next.defect) head = next;
  }
  ringWords.push({ ...head, fill: "--surface-raised" });
  for (const word of ringWords) if (word.defect) defects.push(word.defect);
  for (const word of ringWords)
    for (const other of ringWords)
      if (word !== other && boxesOverlap(word.box, other.box, 0))
        defects.push(`ring words touch: ${word.text} / ${other.text}`);

  // The drawn extent: labels, headers, the disc, the arcs and the ring words, padded 8 px.
  const half = geometry.arcRadius + geometry.arcWidth;
  const boxes = [
    ...sweep.headers.map((header) => header.box),
    ...sweep.labels.map((label) => label.box),
    { x0: cx - half, y0: cy - half, x1: cx + half, y1: cy + half },
    ...ringWords.map((word) => word.box)
  ];
  const view: Box = {
    x0: Math.floor(Math.min(...boxes.map((box) => box.x0)) - 8),
    y0: Math.floor(Math.min(...boxes.map((box) => box.y0)) - 8),
    x1: Math.ceil(Math.max(...boxes.map((box) => box.x1)) + 8),
    y1: Math.ceil(Math.max(...boxes.map((box) => box.y1)) + 8)
  };
  return {
    geometry,
    sweep,
    arcs,
    spokes,
    ringWords,
    order: sweepOrder(sweep),
    view,
    defects
  };
}

// ---------------------------------------------------------------------------------------------
// The small dial (design §5.1 "Context-panel variant")

export const smallDial = {
  rings: { high: 52, medium: 72, low: 92 } as DialRings,
  bands: [62, 82] as const,
  disc: 101,
  arcRadius: 105,
  arcWidth: 4,
  /** A 20 px numbered disc (round 3: 10-12 were cramped in 18 px). */
  markRadius: 10,
  /** The "esta nota" pill. */
  pill: { width: 76, height: 28 },
  /** The corridor at 12 o'clock, each side. */
  gapDegrees: 24,
  /** Numbered marks at most (the twelve strongest above 12). */
  numbered: 12
} as const;

export interface SmallMark {
  item: DialNeighbour;
  /** 1-12. */
  number: number;
  /** Radians, y down. */
  angle: number;
  ring: number;
  x: number;
  y: number;
}

export interface SmallDialLayout {
  size: number;
  cx: number;
  cy: number;
  marks: SmallMark[];
  arcs: DialArc[];
  spokes: DialSpoke[];
  /** Neighbours not drawn (above 12): "e mais N". */
  rest: number;
  defects: string[];
}

/**
 * The twelve strongest of a model (decided before suggested, then alta to baixa, then the dial's
 * order), back in the dial's order: what the small dial numbers.
 */
export function strongest(list: readonly DialNeighbour[], limit: number): DialNeighbour[] {
  const rank = (each: DialNeighbour) => (each.suggested ? 10 : 0) + strengthOf[each.band];
  const chosen = new Set(
    list
      .map((each, index) => ({ each, index }))
      .sort((a, b) => rank(a.each) - rank(b.each) || a.index - b.index)
      .slice(0, limit)
      .map(({ each }) => each.id)
  );
  return list.filter((each) => chosen.has(each.id));
}

/**
 * The small dial: the twelve strongest neighbours (all when there are 12 or fewer), spread evenly
 * clockwise in the dial's order with a corridor at 12 o'clock, each on its band's ring and numbered.
 */
export function layoutSmallDial(
  model: Pick<DialModel, "neighbours"> & Partial<Pick<DialModel, "total">>
): SmallDialLayout {
  const s = smallDial;
  const size = (s.arcRadius + s.arcWidth) * 2 + 8;
  const cx = size / 2;
  const cy = size / 2;
  const drawn = strongest(model.neighbours, s.numbered);
  const gap = (s.gapDegrees * Math.PI) / 180;
  const span = 2 * Math.PI - 2 * gap;
  const marks: SmallMark[] = drawn.map((item, index) => {
    const angle = -Math.PI / 2 + gap + (span * (index + 0.5)) / drawn.length;
    const ring = ringOf({ rings: s.rings } as DialGeometry, item.band);
    return {
      item,
      number: index + 1,
      angle,
      ring,
      x: round1(cx + ring * Math.cos(angle)),
      y: round1(cy + ring * Math.sin(angle))
    };
  });
  const defects: string[] = [];
  marks.forEach((mark, i) => {
    for (const other of marks.slice(i + 1))
      if (Math.hypot(mark.x - other.x, mark.y - other.y) < 2 * s.markRadius + 2)
        defects.push(`small marks touch: ${mark.number} / ${other.number}`);
  });
  const arcs: DialArc[] = [];
  const kinds = [...new Set(marks.map((mark) => mark.item.kind))];
  for (const k of kinds) {
    const own = marks.filter((mark) => mark.item.kind === k).map((mark) => clockwise(mark.angle));
    const from = round1(Math.min(...own) - 6.3);
    const to = round1(Math.max(...own) + 6.3);
    arcs.push({ kind: k, side: "R", from, to, d: arcPath(cx, cy, s.arcRadius, from, to) });
  }
  const widths: Readonly<Record<DialBand, number>> = {
    high: 2,
    medium: 1.75,
    low: 1.5,
    unknown: 1.5
  };
  const spokes: DialSpoke[] = marks.flatMap((mark) => {
    const cos = Math.cos(mark.angle);
    const sin = Math.sin(mark.angle);
    const tx = Math.abs(cos) < 1e-9 ? Infinity : (s.pill.width / 2 + 4) / Math.abs(cos);
    const ty = Math.abs(sin) < 1e-9 ? Infinity : (s.pill.height / 2 + 4) / Math.abs(sin);
    const from = Math.min(tx, ty);
    const to = mark.ring - s.markRadius - 2;
    // A mark beside the pill (3 and 9 o'clock on the alta ring) leaves no room: no spoke.
    if (to <= from) return [];
    return [
      {
        id: mark.item.id,
        x1: round1(cx + from * cos),
        y1: round1(cy + from * sin),
        x2: round1(cx + to * cos),
        y2: round1(cy + to * sin),
        width: widths[mark.item.band],
        dashed: mark.item.suggested
      }
    ];
  });
  return {
    size,
    cx,
    cy,
    marks,
    arcs,
    spokes,
    // Every related note not drawn: the ones past the twelve and the ones the read left out.
    rest: Math.max(model.total ?? 0, model.neighbours.length) - drawn.length,
    defects
  };
}
