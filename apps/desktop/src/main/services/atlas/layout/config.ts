// The free parameters of the layout `map3d-atlas/v1` (F6 T249, D49; the frozen record
// `docs/spikes/map3d-f6.md` §2.2, "Free parameters"). Fixed in the commit that freezes the criterion,
// before any run of an instrument. Changing any of them after the first run is the stage's single
// re-registration (§7.3), reported beside the first result; the thresholds (criterion.ts) never change.
//
// The first block is the record's own list. The second block holds the parameters the record needs
// but does not number; each is fixed here, before any run, and named in T249's report as an item the
// reviewer of the freeze commit reads.

export type HeightVariable = "within-topic-semantic-density" | "recency" | "topic-depth";

export type MovingSiteStop = "lloyd" | "literal";

/** "literal" only when the diagnostic's environment variable says so (no `process` in a browser). */
function movingSiteStopFromEnvironment(): MovingSiteStop {
  const env = typeof process === "undefined" ? undefined : process.env["MAP3D_MOVING_SITE_STOP"];
  return env === "literal" ? "literal" : "lloyd";
}

export const atlasLayoutConfig = Object.freeze({
  version: "map3d-atlas/v1",

  // ---- The record's free parameters (§2.2) ----
  /** The root region: a regular polygon of this many sides... */
  rootPolygonSides: 128,
  /** ...of unit area (the layout's frame, which the view fits). */
  rootArea: 1,
  /** Every cell's area within this share of its target (|area / target - 1|). */
  areaTolerance: 0.01,
  /** Iterations of a full adaptation (the full layout, a local re-layout, a leaf split). */
  fullIterations: 60,
  /** Iterations of a warm, weights-only adaptation (a new topic, the rebalance). */
  warmIterations: 20,
  /** Synthetic vectors: a topic's direction mixes its own seeded vector and its parent's 1 : 0.5. */
  syntheticTopicMix: Object.freeze({ own: 1, parent: 0.5 }),
  /** Synthetic vectors: a note mixes its topic's direction and its own seeded vector 0.7 : 0.3. */
  syntheticNoteMix: Object.freeze({ topic: 0.7, own: 0.3 }),
  /** Steps of centroidal relaxation of a "notas diretas" cell. */
  relaxationSteps: 30,
  /** Similar placed siblings a new note's position is averaged over. */
  insertionNeighbours: 5,
  /** A "notas diretas" cell holding more than this × its count at its last placement is re-spread. */
  replaceGrowthFactor: 1.5,
  /** A parent is re-adapted when some child's |note share / area share - 1| exceeds this. */
  rebalanceTrigger: 0.25,
  /** The relief's height grid is this many cells per side. */
  reliefGrid: 512,
  /** The relief's Gaussian bandwidth: this × the median territory's equivalent radius. */
  reliefBandwidthFactor: 0.5,
  /** The relief's highest point, as a share of D (the map's diameter). */
  reliefMaxHeight: 0.08,
  /** A grid cell whose kernel weight is under this share of the median cell's has height 0. */
  reliefEmptyCellWeight: 0.01,
  /** The registered height variable; the two named alternatives are "recency" and "topic-depth". */
  heightVariable: "within-topic-semantic-density" as HeightVariable,
  /** k of the within-topic semantic density: min(k, n - 1) nearest direct-note vectors. */
  semanticDensityNeighbours: 5,
  /** A cell with 1 or 2 notes puts them at its pole of inaccessibility, then this × its inradius away. */
  smallCellOffset: 0.25,

  // ---- Parameters the record needs and does not number (fixed here, before any run) ----
  /**
   * "Clamped inside it at the minimum spacing" (§2.2): a point outside its cell is moved to the
   * nearest point of the cell shrunk inward by δ = this × √(cell area / notes in the cell), never more
   * than half the cell's inradius.
   */
  minSpacingFactor: 0.25,
  /**
   * Synthetic vectors take the dimension of the tree's space when any note holds a stored vector in it;
   * otherwise this one (the record's "about 1,024 dimensions", the size (d)'s memory bar assumes).
   */
  syntheticDimensions: 1024,
  /** A new site goes to the polygon's point farthest from the existing sites, sought on this grid... */
  farthestPointGrid: 48,
  /** ...and at this many points along each edge (vertices included). */
  farthestPointEdgeSamples: 8,
  /**
   * The weight update inside each Nocaj-Brandes iteration (sites to centroids where the event moves
   * them, then one weight update, until every cell is within the area tolerance or the iterations run
   * out). "newton" is one damped Newton step on the power weights (Kitagawa-Mérigot-Thibert): the
   * solver used, accepted by the orchestrator on 2026-11-22 as a deviation from §2.2 step 2's named
   * method, made before any data (for fixed sites the target power diagram is unique, so Newton reaches
   * the map the record specifies; the record's "Deviations and disclosures" section).
   * "nocaj-brandes-ratio" is DEFECTIVE AND NOT USED (freeze review, round 2): it applies w × target /
   * area with no clamp (the published form and d3-voronoi-map 2.1.1 clamp each step to [0.9, 1.1] and
   * damp site moves), it lowers the heavier weight where the reference raises the lighter one, and it
   * starts at half the target, so it fails even on 20 equal shares. The worst errors of 1.6-2.3 once
   * quoted here measured that defect, not the published method. A faithful Nocaj-Brandes also misses
   * 1 % per cell within 60 iterations on skewed shares (the reviewer's table in the record's
   * disclosures). The branch stays only so the archived code reads as it ran; never select it.
   */
  weightRule: "newton" as "newton" | "nocaj-brandes-ratio",
  /**
   * With the Newton rule and moving sites, each iteration solves the weights of the moved sites with up
   * to this many Newton steps (the iteration ends when the moved sites' cells already hold their areas).
   */
  newtonStepsPerIteration: 20,
  /**
   * The moving-site stop (a declared DIAGNOSTIC switch, added after the measured M1 block; not a
   * re-registration). "lloyd", the default and the registered run's behaviour: solve the weights, then
   * keep moving the sites to their centroids until a full move holds the areas. "literal": the record's
   * "until within 1 %" loop: stop as soon as every cell is within the tolerance, with the sites
   * untouched when the start already is; each iteration is one move to the centroids, then the weights.
   * Set only through MAP3D_MOVING_SITE_STOP=literal, which child processes and workers inherit.
   */
  movingSiteStop: movingSiteStopFromEnvironment(),
  /** The initial weight of a site with no warm start: this × its target area (Nocaj-Brandes's "half"). */
  initialWeightFactor: 0.5,
  /** Lowest weight a site keeps (as a share of the region's area). */
  minWeightShare: 1e-12,
  /** Centroidal relaxation clips each note's Voronoi cell by its nearest this many cell-mates. */
  relaxationNeighbours: 24,
  /** Power iterations of a principal axis (step 4). */
  principalAxisIterations: 100,
  /** Up to this many notes the principal axes come from the n × n Gram matrix (cheaper when n < dim). */
  gramLimit: 256,
  /** The pole of inaccessibility is sought to this share of the polygon's size. */
  polePrecision: 1e-6,
  /** Two points closer than this (in layout units) are the same point. */
  epsilon: 1e-12
});

export type AtlasLayoutConfig = typeof atlasLayoutConfig;
