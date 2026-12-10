/**
 * The Grafo's branch scope in numbers (F6 T214 round 2): the typed configuration its views, labels
 * and layout read, so no rule of the picture is a literal in a component (`RULES.md`: numbers live
 * in typed configuration with tests; `branch-config.test.ts` pins them).
 */

/** A branch with more notes than this opens on the topic view; at or under it, on the notes view. */
export const branchTopicsFirstAbove = 48;

/**
 * `memora.grafo.branchPins.v1`: a device-local layout key, not a setting (like `memora.workspace.v1`),
 * versioned with its shape.
 */
const branchPinsVersion = 1;

export const branchConfig = {
  topicsFirstAbove: branchTopicsFirstAbove,
  /** The most connected notes of a frame are named at rest, wherever they can be read (B2). */
  hubLabels: 8,
  /**
   * At rest (nothing emphasised) this share of the notes on screen is named, the most connected
   * first, and only a title that fits whole (T233 round 3c: no "…" at rest). The owner's rule of
   * 2026-11-30 ("deixe as 20% com mais conexões"; it was the three most connected).
   */
  restShare: 0.2,
  /** A cut label keeps at least this many words, so no two-word stub stands where a third fits. */
  minCutWords: 3,
  /** Both views fit their content to at least this share of the frame's limiting dimension (A3). */
  fitShare: 0.7,
  /** The topic view's discs: the biggest one's radius as a share of the frame's shorter side, the least in px, and the least radius at which a disc may carry its own name in its middle. */
  disc: { maxShare: 0.13, minPx: 10, insideMinPx: 56 },
  /** Padding kept around the topic view's drawing, in CSS pixels. */
  topicsPadding: 44,
  /** A line between two topics shows its count at its midpoint when the gap between the discs is this long. */
  countMinGapPx: 44,
  /** Zooming out of the notes view past this multiple of its fit crosses to the topic view; zooming in the other way, below this share. */
  crossOut: 1.8,
  /** The camera is settled after this long without a move: the names are placed then, never per frame (D). */
  settleMs: 90,
  /** At rest the topic view counts only this many lines, the thickest (C3). */
  countsAtRest: 8,
  /** A branch with this many connections or fewer keeps its names off the lines (B1); a larger one only off the chosen line. */
  edgeObstacleMax: 120,
  /** Keeping names off a small branch's lines holds only while it still names this share of the notes asked for. */
  softLineShare: 0.85,
  /** The notes view stretches the layout to the frame's shape by at most this factor along the long side (B1). */
  stretchMax: 2.6,
  /** The stance glyphs at the middle of the lines rest only in a branch with this many connections or fewer. */
  glyphsAtRestMax: 40,
  /** A topic's name touches its cluster (a gap up to this, in px, no leader) or stands a leader's length away (G2). */
  nameTouchGap: 4,
  nameLeaderGap: [12, 16],
  /** No two topic names come nearer than this, in px (G2). */
  nameApart: 8,
  /** The boxes weighed for each topic name at most: the search is bounded (W7). */
  nameCandidates: 1600,
  /** The first notes of the ranked list are named wherever a place exists (H5), on rings this far out (px) and led back by a leader longer than this. */
  rankedFirst: 3,
  rankedRings: [18, 30, 44, 58],
  /** A leader of a ranked note's label is at most this long, in px (round 8, J2). */
  rankedLeaderMax: 60,
  rankedLeaderMin: 8,
  /**
   * A count's plate keeps this far from any dot and from another count, in px; in a frame narrower
   * than 600 px at most `countsNarrow` are printed, and none when the picture is crowded as well
   * (round 8, J3; round 10).
   */
  countDotGap: 4,
  countApart: 20,
  countsNarrow: 8,
  /** No band bends in a frame narrower than this (round 9, M1); a cluster this near the graph's centre (a share of the frame's shorter side) is enclosed: no band bends round it. */
  bendMinWidth: 600,
  centralShare: 0.1,
  /** A dot is drawn this much larger than its measured radius when a count keeps clear of it (antialiasing), and a count keeps this far from another band's stroke (M2). */
  dotDrawnExtra: 1,
  countStrokeGap: 6,
  /**
   * On a crowded picture (more pairs than `bandsCounted`) the bands' largest width is this share of
   * the usual one, and never under the hairline's width plus `bandMinOverHairline` px (round 10, N1).
   */
  bandCrowdedMax: 0.4,
  bandMinOverHairline: 1,
  /** A band ends this far before a name's plate (N3). */
  bandPlateGap: 3,
  /** The thickest pairs drawn as bands and counted; the rest are hairlines with no count (round 7, H2). */
  bandsCounted: 12,
  /** A band's stroke is an obstacle to note labels, widened by this many px (round 7, H1). */
  bandPad: 3,
  /** The one bend of a band goes out at most this share of the band's length (H4): a loop wider than that is no detour. */
  bandBendMax: 0.3,
  /** A band keeps this far outside a third cluster's clipped disc (H4). */
  bandBendGap: 4,
  /** A band starts beyond this share of its cluster's dots along its direction (G1). */
  bandClipShare: 0.85,
  /** A band between two clusters shorter than this, in px, is not drawn: the clusters touch (G1). */
  bandMinPx: 6,
  /** The camera's step for the zoom buttons, in ms (none for someone who prefers less motion). */
  zoomMs: 160,
  /** The dash and gap, in px, of a topic-view line that holds suggestions only (V10). */
  topicDash: [6, 4],
  /** A topic's notes fit the frame with this much margin, in px, on every side (B4). */
  topicFitMargin: 80,
  /**
   * A note's dot in the notes view, in px (T233 round 3: a dense topic overplotted into one blob at
   * the ego graph's sizes): at least `min`, growing by `perDoubling` with each doubling of its
   * connections, at most `max`.
   */
  dot: { min: 3, perDoubling: 1.3, max: 8 },
  /**
   * The notes of one topic are spread inside its disc so that no two stand nearer than `spacing`
   * times the disc's radius over the square root of their count (an even share of the disc), in
   * `spreadPasses` deterministic passes (T233 round 3).
   */
  spacing: 1.55,
  spreadPasses: 48,
  /**
   * The room a topic's disc grows to when its notes must stand a dot's diameter and 2 px apart on the
   * screen (T233 round 4): `perRoot` times the square root of their count, plus `base`, in units of
   * that distance; the least on-screen gap between two dots of one topic is `dotGapPx`.
   */
  spreadRoom: { perRoot: 0.7, base: 0.5 },
  dotGapPx: 2,
  /**
   * The notes view as an elastic net (F7, the owner's request of 2026-12-10: pull a note, it stays
   * where it is left). The physics runs in px at the fit's scale (`branch-elastic.ts`).
   */
  elastic: {
    /** A press on a note becomes a drag past this travel, in px; under it, it is a click. */
    dragPx: 4,
    /** The pointer's velocity at the release is read over this last stretch of its path, in ms. */
    throwWindowMs: 72,
    /** One tick of the physics, in ms: the release's velocity is in px per tick. */
    tickMs: 16,
    /** A frame that moves no note further than this, in px, is still: the names stay planned. */
    stillPx: 0.15,
    /** A double click within this long of a drag's end is the drag's, not an opening. */
    afterDragMs: 400,
    /**
     * The net's forces (`LivingForces`): only the anchor (a spring to each note's home), the
     * relations at their drawn lengths and a small collision. No repulsion, gravity or cluster pull,
     * so the picture as drawn is the net's rest and nothing moves until a note is pulled. The
     * collision is kept under half the nearest two notes' distance (no note moves at a grab).
     * Both springs act at constant strength (`physics.ts`, the elastic net), so their ratio is the
     * lean a note left far from home keeps in its neighbours: a one-relation neighbour rests about
     * 10–25 % of the way, a well-connected one less, two hops ~1 %, three hops nothing visible
     * (`branch-elastic.test.ts`); the damping leaves one or two swings on the way to rest.
     */
    forces: {
      repulsion: 0,
      linkDistance: 30,
      linkStrength: 0.025,
      gravity: 0,
      cluster: 0,
      shell: 0,
      collide: 4,
      anchor: 0.6,
      damping: 0.2
    },
    /** The ring a note left in place wears, in px outside its dot, and its stroke. */
    pinRing: { gap: 1.5, width: 1.5 },
    /** What is kept between openings: the branches (newest first) and the notes of each, and a shift's largest size in layout units. */
    storage: {
      key: `memora.grafo.branchPins.v${branchPinsVersion}`,
      scopes: 24,
      notes: 400,
      maxShift: 6
    }
  }
} as const;

/** The radius of a note's dot in the notes view, from its connections (`branchConfig.dot`). */
export function branchDotSize(degree: number): number {
  const { min, perDoubling, max } = branchConfig.dot;
  return Math.min(max, min + Math.log2(Math.max(0, degree) + 1) * perDoubling);
}

/** The camera of one topic's notes: the share of the frame the cluster fills (A2's "Ver as notas deste tópico"). */
export const branchTopicClusterShare = 0.72;
