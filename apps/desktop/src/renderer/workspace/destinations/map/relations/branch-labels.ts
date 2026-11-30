import {
  LabelBoard,
  anchorsAround,
  distanceToBox,
  distanceToSegment,
  segmentLengthInBox,
  fitText,
  isFunctionWord,
  textWords,
  type Box,
  type LabelAnchor,
  type LabelRequest,
  type LabelSide,
  type PlacedLabel,
  type Segment,
  type TextSpec,
  type WorkCounter
} from "../../../../components/viz/label-board";
import type { MeasureText, VizFont } from "../../../../components/viz/font-metrics";
import {
  graphLabelFocusFont,
  graphLabelFont,
  graphLabelLayout
} from "../../../../components/graph/labels";
import { branchConfig } from "./branch-config";
import { nameLeader, placeClusterNames, type NameDot, type NamesPlaced } from "./branch-names";

/**
 * Which labels the Map › Grafo's canvas names, and where (F6 D8, D17, FU-13; T214 round 2): the
 * LabelBoard places them, with the committed font metrics, from the marks as they stand on screen
 * this frame, so no two labels overlap, none covers a dot, none is cut inside a word, a title cut
 * for want of room never ends on a function word before its "…" nor leaves a stub of fewer than
 * `branchConfig.minCutWords` words, and no two different notes show the same visible text.
 * Sigma's own label grid is off; this decides.
 *
 * A pure function of the frame: no DOM, no timer, no random choice (ties break by ID), so the same
 * frame gives the same labels. Importance decides who is named: the note in focus first (always,
 * whole where it can be: three lines), the topics' names at their clusters, the notes connected to
 * the focus, then the most connected notes (the first `hubLabels` of them wherever they can be
 * read, the rest where there is room): an isolated rim note never takes a label before a hub does.
 * The topic view's discs are all named, with their counts, with a leader when the name stands apart.
 */

/** The note labels asked for each frame at most: what a canvas can hold is far fewer. */
export const branchLabelCandidates = 100;
/** Space kept clear along the canvas's edges, in CSS pixels. */
export const branchLabelMargin = 4;
/** The gap kept between two labels, and between a label and a dot: plates never butt (round 4, item 8). */
export const branchLabelClearance = 4;
/**
 * The gap kept between a topic's name and a note's label: wider than two labels' gap, so a note's
 * label never reads as one more line of the name above it (T233 V2 round 2: "Evolução do uso…" under
 * "REPLICAÇÃO DA CURVA DO ESQUECIMENTO" at 1440 px, 4 px apart and aligned on the same edge).
 */
export const branchNameClearance = 12;
/** A note label keeps this far from any dot it does not belong to, held or not (round 7, H1). */
export const branchLabelDotFloor = 2;

export interface BranchLabelMark {
  id: string;
  /** What is written: a note's title. */
  text: string;
  /** The mark's centre on the canvas, in CSS pixels, and its radius. */
  x: number;
  y: number;
  r: number;
  /** Connections of a note (its rank when nothing is emphasised). */
  weight: number;
  /** The topic's name: told apart from a note of the same title in another topic. */
  topic?: string;
  /** The emphasised note itself (hover, cursor or choice). */
  focus?: boolean;
  /** Stands as an obstacle but is not named (a note that recedes under a topic's emphasis). */
  quiet?: boolean;
  /** A note connected to the emphasised one. */
  near?: boolean;
  /** An end of the chosen connection: named in two lines at most. */
  end?: boolean;
  /**
   * Its place among the notes of the branch that share its title, by note id (0 for the first): the
   * same in every state, so "Ano 3 (2)" is always the same note. Absent for a title nobody shares.
   */
  twin?: number;
  /** The topic (group) the note belongs to; the topic's name stands at one of its notes. */
  group?: string | null;
}

/**
 * A topic's name in the notes view: it stands beside the topic's MEDOID note, the note with the
 * least total distance to the topic's other notes, so it is always at a note of its own topic and
 * never between clusters (round 4). Its leader, when it must stand apart, is at most `topicLeaderMax`.
 */
export interface BranchClusterMark {
  id: string;
  text: string;
  /** The medoid note's dot, in CSS pixels. */
  x: number;
  y: number;
  r: number;
  /** The medoid's own id (the test reads which note a name stands at). */
  medoid: string;
  /**
   * The notes of the topic nearest the medoid in total distance, the medoid first: where the
   * medoid's neighbourhood is full the name tries the next, so it still stands at a note of its own.
   */
  alternatives: { id: string; x: number; y: number; r: number }[];
  /** The middle of the topic's notes. */
  centre: { x: number; y: number };
  /** The topic's outermost notes, farthest from the middle first: a name stands outside the mass, led to one of them (R4). */
  outer: { id: string; x: number; y: number; r: number; group?: string | null }[];
  /** The unit vector from the graph's centre to this cluster's middle: the outer side (G2). */
  away: { x: number; y: number };
  /** The cluster sits at the graph's centre: no side faces away. */
  central: boolean;
}

/** How many of a topic's outermost notes its name may be led to. */
const clusterOuter = 60;

/** How many notes of a topic are kept as alternatives to the medoid. */
const clusterAlternatives = 16;

/** A cluster this near the graph's centre (a share of the frame's shorter side) has no side facing away. */
const centralShare = 0.1;

/**
 * The medoid of each group of marks: the member with the least total distance to the others (ties by
 * more connections, then by id); the groups in id order, a group of none is left out. Only marks
 * inside the frame count, so a name never stands at a note that is not on screen.
 */
export function clusterMarks(
  marks: readonly BranchLabelMark[],
  frame: { width: number; height: number },
  textOf: (group: string) => string
): BranchClusterMark[] {
  const members = new Map<string, BranchLabelMark[]>();
  for (const mark of marks) {
    if (mark.group === null || mark.group === undefined || mark.quiet === true) continue;
    if (mark.x < 0 || mark.y < 0 || mark.x > frame.width || mark.y > frame.height) continue;
    const list = members.get(mark.group);
    if (list) list.push(mark);
    else members.set(mark.group, [mark]);
  }
  const groups = [...members.keys()].sort();
  // The graph's centre: the middle of the clusters' middles.
  const middles = groups.map((group) => {
    const own = members.get(group)!;
    return {
      x: own.reduce((sum, mark) => sum + mark.x, 0) / own.length,
      y: own.reduce((sum, mark) => sum + mark.y, 0) / own.length
    };
  });
  const graphCentre = {
    x: middles.reduce((sum, middle) => sum + middle.x, 0) / Math.max(1, middles.length),
    y: middles.reduce((sum, middle) => sum + middle.y, 0) / Math.max(1, middles.length)
  };
  return groups.map((group) => {
    const own = members.get(group)!;
    const ranked = own
      .map((mark) => ({
        mark,
        total: own.reduce((sum, other) => sum + Math.hypot(mark.x - other.x, mark.y - other.y), 0)
      }))
      .sort(
        (a, b) =>
          a.total - b.total || b.mark.weight - a.mark.weight || (a.mark.id < b.mark.id ? -1 : 1)
      );
    const best = ranked[0]!.mark;
    const centre = {
      x: own.reduce((sum, mark) => sum + mark.x, 0) / own.length,
      y: own.reduce((sum, mark) => sum + mark.y, 0) / own.length
    };
    const outer = [...own]
      .map((mark) => ({ mark, far: Math.hypot(mark.x - centre.x, mark.y - centre.y) }))
      .sort((a, b) => b.far - a.far || (a.mark.id < b.mark.id ? -1 : 1))
      .slice(0, clusterOuter)
      .map(({ mark }) => ({ id: mark.id, x: mark.x, y: mark.y, r: mark.r, group }));
    const out = { x: centre.x - graphCentre.x, y: centre.y - graphCentre.y };
    const reach = Math.hypot(out.x, out.y);
    const central = reach < centralShare * Math.min(frame.width, frame.height);
    return {
      centre,
      outer,
      away: central || reach === 0 ? { x: 0, y: -1 } : { x: out.x / reach, y: out.y / reach },
      central,
      id: group,
      text: textOf(group),
      x: best.x,
      y: best.y,
      r: best.r,
      medoid: best.id,
      alternatives: [
        ...ranked.slice(0, clusterAlternatives),
        ...ranked
          .slice(Math.max(clusterAlternatives, ranked.length - clusterAlternatives))
          .reverse()
      ].map(({ mark }) => ({ id: mark.id, x: mark.x, y: mark.y, r: mark.r }))
    };
  });
}

export interface BranchLabelFrame {
  width: number;
  height: number;
  locale: string;
  measure: MeasureText;
  /** The notes drawn this frame. */
  marks: readonly BranchLabelMark[];
  /** The topics' clusters, named at their notes (the notes view of a branch with topics). */
  clusters?: readonly BranchClusterMark[];
  /** How a note of a shared title is written: the title and its number (through the catalog; the default is "Title (2)"). */
  twinLabel?: (title: string, number: number) => string;
  /** Boxes already taken by what the canvas drew (the bands' counts): labels and leaders keep clear of them like of a name. */
  fixed?: readonly Box[];
  /** The topics' names already placed for this camera and frame (the canvas keeps them while a hover comes and goes). */
  names?: readonly PlacedLabel[];
  /** A counter of the work done, for a test. */
  work?: WorkCounter;
  /** Areas labels keep out of (the controls). */
  zones?: readonly Box[];
  /** Lines no label covers: the chosen connection is the one coloured line, so nothing hides it. */
  lines?: readonly Segment[];
  /**
   * Lines names keep off where free room is beside their dot (a small branch's connections, B1):
   * dropped for the whole frame when keeping off them leaves too many notes unnamed.
   */
  softLines?: readonly Segment[];
  /** Last frame's places by mark ID, kept while they still hold (no flicker while the camera moves). */
  previous?: ReadonlyMap<string, { anchor: string; form: number }> | null;
  /**
   * Every note on screen is asked a name, as many as find a place (the person holds Shift): no
   * candidate limit, and a title may be cut as under a hover.
   */
  all?: boolean;
}

export interface BranchLabelResult {
  placed: readonly PlacedLabel[];
  /** Marks asked for that no place could hold: they stay unnamed on the canvas (named in the readout and the table). */
  refused: readonly string[];
  /** Every overlap or label outside the frame, as sentences; empty for a clean board. */
  audit: readonly string[];
  /** How many marks were asked for (the visible ones, at most `branchLabelCandidates`). */
  asked: number;
}

const noteSides: readonly LabelSide[] = ["below", "above", "right", "left"];
/** The topic names' font: the interface face, one weight above a note's. */
export const graphClusterFont: VizFont = { family: "ui", size: 12, weight: 650 };

/**
 * A topic's name in the notes view is set in the chart frame's kicker style (`text-xs`, semibold,
 * capitals, 0.06em tracking: no new size) so it can never be read as a note. The face is the
 * committed 12 px 650 of the topic view's names; the capitals and the tracking are this font's own
 * (a distinct object: `trackedMeasure` adds the tracking to whatever is measured in it).
 */
export const graphKickerFont: VizFont = { ...graphClusterFont };
export const kickerTracking = 0.06 * 12;

/** The board's measure, with the kicker font's tracking added per character. */
export function trackedMeasure(measure: MeasureText): MeasureText {
  return (text, font) =>
    measure(text, font) + (font === graphKickerFont ? text.length * kickerTracking : 0);
}

/** The ids of the marks asked for, in priority order: focus, its neighbours, then the most connected. */
export function rankMarks(marks: readonly BranchLabelMark[]): BranchLabelMark[] {
  return [...marks].sort(
    (a, b) =>
      Number(b.focus ?? false) - Number(a.focus ?? false) ||
      Number(b.near ?? false) - Number(a.near ?? false) ||
      b.weight - a.weight ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

const noteSpec = (text: string, focus: boolean, end = false): TextSpec => ({
  text,
  font: focus ? graphLabelFocusFont : graphLabelFont,
  lineHeight: graphLabelLayout.lineHeight,
  maxLines: end ? 2 : focus ? graphLabelLayout.focusMaxLines : graphLabelLayout.maxLines,
  maxWidth: focus ? graphLabelLayout.focusMaxWidth : graphLabelLayout.maxWidth,
  // A cut title keeps three words at least: a two-word stub says nothing where a third fits.
  minCutWords: branchConfig.minCutWords
});

const visibleTextOf = (spec: TextSpec, frame: BranchLabelFrame): string | null => {
  const form = fitText(spec, spec.maxWidth, frame.measure, frame.locale);
  return form
    ? form.lines.map((line) => line.runs.map((run) => run.text).join("")).join(" ")
    : null;
};

/** The whole title fits a resting label's lines: nothing of it is cut. */
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
function fitsWhole(text: string, frame: BranchLabelFrame): boolean {
  const shown = visibleTextOf(noteSpec(text, false), frame);
  return shown !== null && squash(shown) === squash(text);
}

/**
 * What each note is written as, so that no two different notes show the same text (B2): a title
 * that would read as another's (the same words up to the cut) keeps words until they differ, or
 * ends "…" and then the word that tells them apart; two notes with the same whole title are told
 * apart by their topic. A note that still reads as another's is not named (the one first in
 * priority is).
 */
export function distinctTexts(
  marks: readonly BranchLabelMark[],
  frame: Pick<BranchLabelFrame, "measure" | "locale" | "twinLabel">
): Map<string, string | null> {
  const twinned = (title: string, number: number) =>
    frame.twinLabel ? frame.twinLabel(title, number) : `${title} (${number})`;
  // A title the branch shares keeps its number whichever notes are in view: the first by id is the
  // plain title, the others "(2)", "(3)" (the key says what the number is).
  const wanted = new Map<string, string | null>(
    marks.map((mark) => [
      mark.id,
      mark.twin !== undefined && mark.twin > 0 ? twinned(mark.text, mark.twin + 1) : mark.text
    ])
  );
  // What a text is written as in a label, remembered for this call: the same words are asked again and again.
  const memo = new Map<string, string | null>();
  const visibleText = (spec: TextSpec, frame: BranchLabelFrame): string | null => {
    if (memo.has(spec.text)) return memo.get(spec.text) ?? null;
    const shown = visibleTextOf(spec, frame);
    memo.set(spec.text, shown);
    return shown;
  };
  const seen = (list: readonly BranchLabelMark[]) => {
    const groups = new Map<string, BranchLabelMark[]>();
    for (const mark of list) {
      const text = wanted.get(mark.id);
      if (text === null || text === undefined) continue;
      const shown = visibleText(noteSpec(text, false), frame as BranchLabelFrame) ?? text;
      const same = groups.get(shown);
      if (same) same.push(mark);
      else groups.set(shown, [mark]);
    }
    return [...groups.values()].filter((group) => group.length > 1);
  };
  for (const group of seen(marks)) {
    const words = new Map(group.map((mark) => [mark.id, textWords(mark.text)]));
    for (const mark of group) {
      // The note in focus is always named by its whole title; a numbered twin keeps its number.
      if (mark.focus || (mark.twin !== undefined && mark.twin > 0)) continue;
      const mine = words.get(mark.id)!;
      let need = 1;
      for (const other of group) {
        if (other.id === mark.id) continue;
        const theirs = words.get(other.id)!;
        let same = 0;
        while (same < mine.length && same < theirs.length && mine[same] === theirs[same]) same += 1;
        need = Math.max(need, same + 1);
      }
      if (need > mine.length) {
        // The whole title is another's and nobody numbered it (a caller with no twin numbers): the
        // order of the ids numbers them, never a topic's name (which reads as a topic's).
        const sameTitle = group
          .filter((other) => other.text === mark.text)
          .sort((p, q) => (p.id < q.id ? -1 : 1));
        const place = sameTitle.findIndex((other) => other.id === mark.id);
        wanted.set(mark.id, place > 0 ? twinned(mark.text, place + 1) : mark.text);
        continue;
      }
      // The word that tells it apart is never a function word standing alone at the end of the cut.
      while (need < mine.length && isFunctionWord(mine[need - 1]!, frame.locale)) need += 1;
      const prefix = mine.slice(0, need).join(" ");
      const fits = visibleText(noteSpec(prefix, false), frame as BranchLabelFrame);
      if (fits !== null && !fits.endsWith("…")) {
        wanted.set(mark.id, need < mine.length ? `${prefix}…` : prefix);
        continue;
      }
      // Too long to keep whole: the start, "…", and the word that differs, with as many words of
      // the start as leave the whole of it room (never a second ellipsis after the cut).
      const differing = mine[need - 1]!;
      let chosen: string | null = null;
      for (let keep = Math.min(mine.length - 1, 4); keep >= 1; keep -= 1) {
        const candidate = `${mine.slice(0, keep).join(" ")}… ${differing}`;
        const shown = visibleText(noteSpec(candidate, false), frame as BranchLabelFrame);
        if (shown !== null && shown.endsWith(differing)) {
          chosen = candidate;
          break;
        }
      }
      wanted.set(mark.id, chosen ?? mark.text);
    }
  }
  // Whatever still reads alike gives way to the one first in importance (the first of the group).
  const taken = new Set<string>();
  for (const mark of marks) {
    const text = wanted.get(mark.id);
    if (text === null || text === undefined) continue;
    const shown = visibleText(noteSpec(text, false), frame as BranchLabelFrame) ?? text;
    if (taken.has(shown) && !mark.focus) wanted.set(mark.id, null);
    else taken.add(shown);
  }
  return wanted;
}

/** The clipped disc of each topic on screen: the middle of its dots and the reach of all of them. */
export function clusterDiscs(
  marks: readonly BranchLabelMark[]
): Map<string, { x: number; y: number; r: number }> {
  const groups = new Map<string, BranchLabelMark[]>();
  for (const mark of marks) {
    if (mark.group === null || mark.group === undefined) continue;
    const list = groups.get(mark.group);
    if (list) list.push(mark);
    else groups.set(mark.group, [mark]);
  }
  const discs = new Map<string, { x: number; y: number; r: number }>();
  for (const [group, list] of groups) {
    const x = list.reduce((sum, mark) => sum + mark.x, 0) / list.length;
    const y = list.reduce((sum, mark) => sum + mark.y, 0) / list.length;
    discs.set(group, {
      x,
      y,
      r: Math.max(...list.map((mark) => Math.hypot(mark.x - x, mark.y - y) + mark.r)) + 2
    });
  }
  return discs;
}

/** The distance of a disc's middle from a segment. */
export function distanceToSegmentPoint(disc: { x: number; y: number }, segment: Segment): number {
  return distanceToSegment(disc, segment);
}

/** The topics' names for a frame: `placeClusterNames` over the marks on screen, and whether every rule held. */
export function namesPlanOf(
  frame: Pick<
    BranchLabelFrame,
    "width" | "height" | "locale" | "measure" | "zones" | "work" | "softLines"
  >,
  marks: readonly BranchLabelMark[],
  clusters: readonly BranchClusterMark[]
): NamesPlaced {
  if (clusters.length === 0) return { placed: [], strict: true, relaxed: [], exempt: [] };
  const dots: NameDot[] = marks.map((mark) => ({
    id: mark.id,
    x: mark.x,
    y: mark.y,
    r: mark.r,
    group: mark.group ?? null
  }));
  return placeClusterNames({
    width: frame.width,
    height: frame.height,
    locale: frame.locale,
    measure: trackedMeasure(frame.measure),
    font: graphKickerFont,
    lineHeight: graphLabelLayout.lineHeight,
    dots,
    clusters,
    ...(frame.zones ? { zones: frame.zones } : {}),
    // A name keeps off the connections drawn at rest where its level allows (T233 V2).
    ...(frame.softLines && frame.softLines.length > 0 ? { lines: frame.softLines } : {}),
    ...(frame.work ? { work: frame.work } : {})
  });
}

/** The topics' names for a frame, placed. */
export function namesOf(
  frame: Parameters<typeof namesPlanOf>[0],
  marks: readonly BranchLabelMark[],
  clusters: readonly BranchClusterMark[]
): PlacedLabel[] {
  return namesPlanOf(frame, marks, clusters).placed;
}

/**
 * The topics' names at rest, as the canvas places them: each name with its count first; a name that
 * finds no place with its count, or only one that breaks a rule (on another topic's area, say), is
 * placed again bare (T233 round 3: in a crowded frame the name comes first, the key still says the
 * count). The bare plan is taken when it leaves fewer names out, or as many and fewer breaking a rule.
 * Returns the names and the clusters with the text each carries.
 */
export function restNamesOf(
  frame: Parameters<typeof namesPlanOf>[0],
  marks: readonly BranchLabelMark[],
  clusters: readonly BranchClusterMark[],
  bareText: (group: string) => string
): { placed: PlacedLabel[]; clusters: BranchClusterMark[]; relaxed: string[] } {
  const counted = namesPlanOf(frame, marks, clusters);
  const short = (plan: NamesPlaced) => clusters.length - plan.placed.length;
  const crowded = new Set(crowdedIn(counted));
  if (crowded.size === 0)
    return { placed: counted.placed, clusters: [...clusters], relaxed: counted.relaxed };
  const bare = clusters.map((cluster) =>
    crowded.has(cluster.id) ? { ...cluster, text: bareText(cluster.id) } : cluster
  );
  const named = namesPlanOf(frame, marks, bare);
  const better =
    short(named) < short(counted) ||
    (short(named) === short(counted) && named.relaxed.length < counted.relaxed.length);
  return better
    ? { placed: named.placed, clusters: bare, relaxed: named.relaxed }
    : { placed: counted.placed, clusters: [...clusters], relaxed: counted.relaxed };

  /** The names left out or placed against a rule. */
  function crowdedIn(result: NamesPlaced): string[] {
    return clusters
      .filter(
        (cluster) =>
          result.relaxed.includes(cluster.id) ||
          !result.placed.some((label) => label.id === `cluster:${cluster.id}`)
      )
      .map((cluster) => cluster.id);
  }
}

export function layoutBranchLabels(frame: BranchLabelFrame): BranchLabelResult {
  let result = layoutPass(frame);
  // Keeping off the connections must not leave a small branch's notes unnamed: when it names fewer
  // than `softLineShare` of those asked for, the frame is placed again without that wish.
  if (frame.softLines && frame.softLines.length > 0) {
    const named = result.placed.filter((label) => !label.id.startsWith("cluster:")).length;
    if (named < result.asked * branchConfig.softLineShare) result = layoutPass(frame, true);
  }
  // No two notes may show the same text (B2): where the words did not tell two apart, the one
  // later in importance (placed later) gives way. One pass, never a second board run: a frame costs
  // what it did before the twins were counted.
  const seen = new Set<string>();
  const gaveWay: string[] = [];
  const placed = result.placed.filter((label) => {
    if (label.id.startsWith("cluster:")) return true;
    const text = label.text.lines
      .map((line) => line.runs.map((run) => run.text).join(""))
      .join(" ");
    if (seen.has(text)) {
      gaveWay.push(label.id);
      return false;
    }
    seen.add(text);
    return true;
  });
  // A note that gave way is not named on the canvas: the readout and the table name it, as any refused one.
  return gaveWay.length === 0
    ? result
    : { ...result, placed, refused: [...result.refused, ...gaveWay] };
}

function layoutPass(frame: BranchLabelFrame, dropSoft = false): BranchLabelResult {
  const { width, height } = frame;
  const board = new LabelBoard({
    width,
    height,
    measure: trackedMeasure(frame.measure),
    locale: frame.locale,
    margin: branchLabelMargin,
    clearance: branchLabelClearance,
    markFloor: branchLabelDotFloor,
    ...(frame.work ? { work: frame.work } : {})
  });
  const onScreen = frame.marks.filter(
    (mark) =>
      mark.x + mark.r >= 0 &&
      mark.x - mark.r <= width &&
      mark.y + mark.r >= 0 &&
      mark.y - mark.r <= height
  );
  for (const mark of onScreen) board.addMark(mark.id, { x: mark.x, y: mark.y, r: mark.r });
  frame.zones?.forEach((zone, index) => board.addZone(`zone:${index}`, zone));
  frame.lines?.forEach((line, index) => board.addLine(`line:${index}`, line));
  if (!dropSoft) frame.softLines?.forEach((line, index) => board.addLine(`soft:${index}`, line));
  const named = rankMarks(onScreen.filter((mark) => mark.quiet !== true));
  const asked = frame.all ? named : named.slice(0, branchLabelCandidates);
  const texts = distinctTexts(asked, frame);
  let notes = 0;
  const requests: LabelRequest[] = [];
  // The topics' names first after the focus (round 6, G2): each on the outer side of its cluster, or
  // on a side perpendicular to it, touching the cluster or a leader's length from it, never cut
  // (`branch-names.ts`). They are placed once for a camera, a model and a frame (the canvas hands the
  // plan in as `frame.names`), never again for a hover; a name is a fixed label of the notes' board.
  const clusterPlaced: PlacedLabel[] = [
    ...(frame.names ?? namesOf(frame, onScreen, frame.clusters ?? []))
  ];
  frame.fixed?.forEach((box, index) => board.addLabel(`fixed:${index}`, box));
  const discs = clusterDiscs(onScreen);
  // A name stands for its notes' board with its own margin (the board keeps `branchLabelClearance`
  // around it too), so a note's label keeps `branchNameClearance` from it.
  const nameMargin = branchNameClearance - branchLabelClearance;
  for (const label of clusterPlaced) {
    board.addLabel(label.id, {
      x0: label.box.x0 - nameMargin,
      y0: label.box.y0 - nameMargin,
      x1: label.box.x1 + nameMargin,
      y1: label.box.y1 + nameMargin
    });
    if (label.leader) board.addLine(`leader:${label.id}`, label.leader, label.id);
  }
  // At rest (nothing emphasised) the canvas names the clusters and the most connected fifth of the
  // notes, each whole or not at all (T233 round 3c: a dozen titles cut with "…" read as noise); a
  // hover or a choice names the rest, as before, and Shift held asks a name of every note.
  const atRest =
    frame.all !== true && !onScreen.some((mark) => mark.focus === true || mark.near === true);
  // A fifth of the notes on screen, the most connected first; a lone note is named too.
  const restLimit = Math.max(1, Math.ceil(named.length * branchConfig.restShare));
  let resting = 0;
  asked.forEach((mark, index) => {
    const text = texts.get(mark.id);
    if (text === null || text === undefined) return;
    if (atRest) {
      // The most connected notes in rank order, skipping a title that would be cut, up to the few.
      if (resting >= restLimit || !fitsWhole(text, frame)) return;
      resting += 1;
    }
    const focus = mark.focus === true;
    notes += 1;
    const dot = { x: mark.x, y: mark.y, r: mark.r };
    const previous = frame.previous?.get(mark.id) ?? null;
    // The most connected notes (and the chosen one) are placed first and get the diagonals too: a
    // name never lies over a dot or another name (B3); where there is no room the readout names it.
    const first = focus || index < branchConfig.hubLabels;
    const gap = dot.r + graphLabelLayout.gap;
    requests.push({
      id: mark.id,
      priority: index,
      ...(focus ? { required: true } : {}),
      // At rest a title is whole or not drawn: no narrower form may cut it (the dense fixture at 960
      // drew "Nota 1 sobre variações…" at rest, though the rule above had passed its whole title).
      text: { ...noteSpec(text, focus, mark.end === true), ...(atRest ? { noCut: true } : {}) },
      // The first of the ranked notes are named wherever a place exists under the rules (H5): beyond
      // the cells beside the dot, a few rings further out, led back to the dot by a leader.
      ...(index < branchConfig.rankedFirst && !focus
        ? {
            leaderMayCross: true,
            // The nearest dot to the box is a dot of the note's own topic: a label under another group
            // reads as that group's note (round 9, M3), so it is not placed there.
            boxAllows: (box: Box) => {
              let nearest: BranchLabelMark | null = null;
              let least = Infinity;
              for (const other of onScreen) {
                const gap = distanceToBox(other, box) - other.r;
                if (gap < least) {
                  least = gap;
                  nearest = other;
                }
              }
              return nearest !== null && nearest.group === mark.group;
            },
            // At most 60 px, and never across another topic's cluster (its disc); names, other labels
            // and counts are labels of the board and the board refuses a leader across them.
            leaderAllows: (segment: Segment) =>
              Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1) <=
                branchConfig.rankedLeaderMax &&
              // Nor across a control, the caption or a band's stroke: the zones.
              (frame.zones ?? []).every((zone) => segmentLengthInBox(segment, zone, 0) === 0) &&
              [...discs].every(
                ([group, disc]) =>
                  group === mark.group || distanceToSegmentPoint(disc, segment) >= disc.r
              ),
            leader: (box: Box) =>
              distanceToBox(dot, box) - dot.r > branchConfig.rankedLeaderMin
                ? nameLeader(dot, box)
                : { x1: dot.x, y1: dot.y, x2: dot.x, y2: dot.y }
          }
        : {}),
      anchors: [
        ...anchorsAround(dot, { sides: noteSides, gap: graphLabelLayout.gap }),
        ...(index < branchConfig.rankedFirst && !focus
          ? branchConfig.rankedRings.flatMap((ring) =>
              anchorsAround(dot, { sides: noteSides, gap: ring })
            )
          : []),
        ...(first
          ? ([
              {
                x: dot.x + gap,
                y: dot.y + gap,
                align: "start",
                vertical: "top",
                name: "belowRight"
              },
              { x: dot.x - gap, y: dot.y + gap, align: "end", vertical: "top", name: "belowLeft" },
              {
                x: dot.x + gap,
                y: dot.y - gap,
                align: "start",
                vertical: "bottom",
                name: "aboveRight"
              },
              {
                x: dot.x - gap,
                y: dot.y - gap,
                align: "end",
                vertical: "bottom",
                name: "aboveLeft"
              }
            ] as const)
          : [])
      ],
      // A leading note named a few rings out is led back by a leader, so it needs no nearest-dot ownership.
      ...(index < branchConfig.rankedFirst && !focus ? {} : { target: dot }),
      ...(previous ? { previous } : {})
    });
  });
  // The chosen note is named first, on a side where nothing is covered (B3); only when there is no
  // such side is it named where it harms least. The topic names keep their own required place.
  const ordered = [...requests].sort(
    (a, b) =>
      Number(b.required ?? false) - Number(a.required ?? false) ||
      (a.priority ?? 0) - (b.priority ?? 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
  for (const request of ordered) {
    if (request.required) {
      if (!board.place({ ...request, required: false })) board.place(request);
    } else board.place(request);
  }
  return {
    placed: [...clusterPlaced, ...board.placed],
    // A name refused beside its dot and then placed where it harms least is not refused.
    refused: board.refused.filter((id) => !board.placed.some((label) => label.id === id)),
    audit: board.audit(),
    asked: notes
  };
}

/** A topic of the topic view: a disc, named with its count. */
export interface TopicDiscMark {
  id: string;
  /** "Prática de recuperação · 96 notas". */
  text: string;
  x: number;
  y: number;
  r: number;
}

/** The most places tried one by one for a name (evenly spread over the places it has). */
const topicTrials = 48;

/** `count` items of `list`, evenly spread and in order (all of them when there are no more). */
function spread<T>(list: readonly T[], count: number): T[] {
  if (list.length <= count) return [...list];
  return Array.from(
    { length: count },
    (_, index) => list[Math.floor((index * list.length) / count)]!
  );
}

export interface TopicLabelFrame {
  width: number;
  height: number;
  locale: string;
  measure: MeasureText;
  discs: readonly TopicDiscMark[];
  /** The chosen disc's name comes first. */
  focus?: string | null;
  zones?: readonly Box[];
  /** Stop at the first name with no clean place (a plan asks only whether every name has one). */
  probe?: boolean;
}

export interface TopicLabelResult {
  placed: readonly PlacedLabel[];
  /** The leader of each label that stands apart from its disc, by id. */
  leaders: ReadonlyMap<string, Segment>;
  audit: readonly string[];
  /** The names that found no clean place and stand where they harm least (none, in a clean plan). */
  harmed: readonly string[];
}

/** The width of a topic's name in its narrow form (three lines at most). */
const topicNarrowWidths = [140, 112, 92] as const;

/** A topic's name stands where its own disc is nearer than any other by this factor. */
export const topicOwnership = 1.15;

/** The longest leader a topic's name may hang from (C2). */
export const topicLeaderMax = 24;

const farDirections = [
  { name: "right", angle: 0 },
  { name: "below", angle: Math.PI / 2 },
  { name: "left", angle: Math.PI },
  { name: "above", angle: -Math.PI / 2 },
  { name: "belowRight", angle: Math.PI / 4 },
  { name: "belowLeft", angle: (3 * Math.PI) / 4 },
  { name: "aboveLeft", angle: (-3 * Math.PI) / 4 },
  { name: "aboveRight", angle: -Math.PI / 4 }
] as const;

/**
 * Every disc of the topic view is named in ink with its count, none unnamed (A2): the name stands
 * beside its disc where there is room; where there is none it stands farther out with a leader to
 * the disc. A name is placed even where it must overlap, as the least harm (`required`), so a topic
 * never goes without one.
 */
export function layoutTopicLabels(frame: TopicLabelFrame): TopicLabelResult {
  const board = new LabelBoard({
    width: frame.width,
    height: frame.height,
    measure: frame.measure,
    locale: frame.locale,
    margin: branchLabelMargin,
    clearance: branchLabelClearance
  });
  for (const disc of frame.discs) board.addMark(disc.id, { x: disc.x, y: disc.y, r: disc.r });
  frame.zones?.forEach((zone, index) => board.addZone(`zone:${index}`, zone));
  const requests: LabelRequest[] = frame.discs.map((disc, index) => {
    const dot = { x: disc.x, y: disc.y, r: disc.r };
    const near = anchorsAround(dot, { sides: noteSides, gap: 6, slide: 40 });
    // A little farther out, all round the disc, each with a leader of at most `topicLeaderMax` px to
    // the disc: the name touches its own disc or is tied to it by a line this short, never adrift.
    const far: LabelAnchor[] = [
      topicLeaderMax * 0.25,
      topicLeaderMax * 0.6,
      topicLeaderMax
    ].flatMap((distance) =>
      farDirections.map(({ name, angle }): LabelAnchor => {
        const reach = disc.r + distance;
        return {
          x: disc.x + Math.cos(angle) * reach,
          y: disc.y + Math.sin(angle) * reach,
          align: Math.cos(angle) > 0.4 ? "start" : Math.cos(angle) < -0.4 ? "end" : "middle",
          vertical: Math.sin(angle) > 0.4 ? "top" : Math.sin(angle) < -0.4 ? "bottom" : "middle",
          name: `far${distance}${name}`
        };
      })
    );
    return {
      id: disc.id,
      priority: disc.id === frame.focus ? -1 : index,
      required: true,
      text: {
        text: disc.text,
        font: graphClusterFont,
        lineHeight: graphLabelLayout.lineHeight,
        maxLines: 4,
        maxWidth: 190,
        minCutWords: 2,
        // A topic's name is never cut: whole, or the plan shrinks the discs until it is.
        noCut: true
      },
      // A disc big enough to carry its own name keeps it as the last resort before a far one: the
      // name on its plate in the middle of the disc leaves no doubt whose it is (A2).
      anchors: [
        ...near,
        ...(disc.r >= branchConfig.disc.insideMinPx
          ? [
              {
                x: disc.x,
                y: disc.y,
                align: "middle",
                vertical: "middle",
                name: "inside",
                // The name stays inside the disc: it has no plate, so what leaves the fill is lost.
                maxWidth: Math.floor(disc.r * 1.8)
              } as const
            ]
          : []),
        ...far,
        // The same places with a narrower name (three lines): where the wide one has no room.
        ...topicNarrowWidths.flatMap((width) =>
          [...near, ...far].map((anchor) => ({
            ...anchor,
            name: `${anchor.name ?? "a"}-${width}`,
            maxWidth: width
          }))
        )
      ],
      target: dot,
      leader: (box: Box): Segment => {
        // From the disc's edge to the nearest point of the box.
        const tx = Math.max(box.x0, Math.min(box.x1, disc.x));
        const ty = Math.max(box.y0, Math.min(box.y1, disc.y));
        const length = Math.hypot(tx - disc.x, ty - disc.y) || 1;
        return {
          x1: disc.x + ((tx - disc.x) / length) * disc.r,
          y1: disc.y + ((ty - disc.y) / length) * disc.r,
          x2: tx,
          y2: ty
        };
      }
    };
  });
  // Each name first in a place that harms nothing (beside its disc, inside it, or farther out with a
  // leader); only a name with no such place is laid where it harms least, so none goes unnamed.
  const ordered = [...requests].sort(
    (a, b) => (a.priority ?? 0) - (b.priority ?? 0) || (a.id < b.id ? -1 : 1)
  );
  const harmed: string[] = [];
  // A name stands where its own disc is the nearest by half: not between two discs, where a reader
  // cannot tell whose it is (round 4, item 6). Tried anchor by anchor on a board of its own.
  const owns = (id: string, box: Box) => {
    const own = frame.discs.find((disc) => disc.id === id)!;
    const near = distanceToBox(own, box) - own.r;
    // Its own disc is the nearest by the box's edge and by the box's middle (a long name under a
    // disc and beside another reads as the other's).
    const cx = (box.x0 + box.x1) / 2;
    const cy = (box.y0 + box.y1) / 2;
    const centre = Math.max(0, Math.hypot(cx - own.x, cy - own.y) - own.r);
    let other = Infinity;
    let otherCentre = Infinity;
    for (const disc of frame.discs)
      if (disc.id !== id) {
        other = Math.min(other, distanceToBox(disc, box) - disc.r);
        otherCentre = Math.min(otherCentre, Math.hypot(cx - disc.x, cy - disc.y) - disc.r);
      }
    return (near <= 0 || near * topicOwnership <= other) && centre * topicOwnership <= otherCentre;
  };
  const fresh = () => {
    const copy = new LabelBoard({
      width: frame.width,
      height: frame.height,
      measure: frame.measure,
      locale: frame.locale,
      margin: branchLabelMargin,
      clearance: branchLabelClearance
    });
    for (const disc of frame.discs) copy.addMark(disc.id, { x: disc.x, y: disc.y, r: disc.r });
    frame.zones?.forEach((zone, index) => copy.addZone(`zone:${index}`, zone));
    for (const label of board.placed) {
      copy.addLabel(label.id, label.box);
      if (label.leader) copy.addLine(`leader:${label.id}`, label.leader, label.id);
    }
    return copy;
  };
  // The places a name may take, by their anchor's own distances: nearer its disc by the same margin
  // (a cheap test of the anchor point; the box is checked after).
  const anchorOwned = (id: string, anchor: LabelAnchor) => {
    const own = frame.discs.find((disc) => disc.id === id)!;
    const near = Math.max(0, Math.hypot(anchor.x - own.x, anchor.y - own.y) - own.r);
    if (near <= 0.5) return true;
    let other = Infinity;
    for (const disc of frame.discs)
      if (disc.id !== id)
        other = Math.min(other, Math.hypot(anchor.x - disc.x, anchor.y - disc.y) - disc.r);
    return near * topicOwnership <= other;
  };
  for (const request of ordered) {
    const mine = request.anchors.filter((anchor) => anchorOwned(request.id, anchor));
    const trial =
      mine.length > 0 ? fresh().place({ ...request, anchors: mine, required: false }) : null;
    // The first place that holds, else the first that holds and is its own (anchor by anchor).
    let owned: LabelAnchor[] = [];
    if (trial && owns(request.id, trial.box)) owned = mine;
    else {
      const anchor = spread(mine, topicTrials).find((candidate) => {
        const result = fresh().place({ ...request, anchors: [candidate], required: false });
        return result !== null && owns(request.id, result.box);
      });
      if (anchor) owned = [anchor];
    }
    if (owned.length > 0) {
      board.place({ ...request, anchors: owned, required: false });
    } else {
      if (!board.place({ ...request, required: false }))
        board.place({ ...request, text: { ...request.text, noCut: false } });
      harmed.push(request.id);
      // A plan only needs to know that a name has no clean place.
      if (frame.probe) break;
    }
  }
  const leaders = new Map<string, Segment>();
  for (const label of board.placed) {
    const disc = frame.discs.find((entry) => entry.id === label.id);
    if (!disc || !label.anchorName?.startsWith("far")) continue;
    if (label.leader) leaders.set(label.id, label.leader);
  }
  return { placed: board.placed, leaders, audit: board.audit(), harmed };
}

/** What the next frame keeps of this one: each label's anchor and form. */
export function rememberPlaces(
  placed: readonly PlacedLabel[]
): ReadonlyMap<string, { anchor: string; form: number }> {
  return new Map(
    placed.flatMap((label) =>
      label.anchorName === undefined
        ? []
        : [[label.id, { anchor: label.anchorName, form: label.form }] as const]
    )
  );
}

/**
 * Last settled frame's names moved with the camera (D): while the camera moves each name follows
 * its own mark by the mark's own movement, and the board is not run; it runs when the camera
 * settles. `moved` is each mark's movement in px by id (a name with no entry stays put).
 */
export function translateLabels(
  placed: readonly PlacedLabel[],
  moved: ReadonlyMap<string, { dx: number; dy: number }>
): PlacedLabel[] {
  return placed.map((label) => {
    const move = moved.get(label.id);
    if (!move || (move.dx === 0 && move.dy === 0)) return label;
    const { dx, dy } = move;
    const next: PlacedLabel = {
      ...label,
      box: {
        x0: label.box.x0 + dx,
        y0: label.box.y0 + dy,
        x1: label.box.x1 + dx,
        y1: label.box.y1 + dy
      },
      left: label.left + dx,
      top: label.top + dy,
      textX: label.textX + dx
    };
    if (label.leader)
      next.leader = {
        x1: label.leader.x1 + dx,
        y1: label.leader.y1 + dy,
        x2: label.leader.x2 + dx,
        y2: label.leader.y2 + dy
      };
    return next;
  });
}
