import type { LivingForces } from "./contract";
import type { LivingMode } from "./types";

/**
 * The living graph's numbers (F7, the owner's request of 2026-12-10: graphs that feel physical).
 * Every number the simulation, its seeds and its worker read lives here, pinned by
 * `physics-config.test.ts`; the feel tests in `physics.test.ts` are what they were tuned against.
 * Units: layout units (about a pixel at the scene's 1:1 zoom) and ticks (one tick is ~16 ms of the
 * worker's clock).
 */

/**
 * The sliders' starting places, per mode, inside `livingForcesSchema`'s ranges. The globe is a
 * filled ball (the owner's ruling of 2026-12-10: a globular cluster, not notes on a sphere): no
 * shell pull, a firmer gravity (there, the ramos' pull toward the middle, `globe.areaGravity`), a
 * firmer cluster pull so areas stay lumps.
 */
export const livingForceDefaults = {
  flat: {
    repulsion: 40,
    linkDistance: 30,
    linkStrength: 0.8,
    gravity: 0.03,
    cluster: 0.5,
    shell: 0,
    collide: 5,
    anchor: 0,
    damping: 0.25
  },
  globe: {
    repulsion: 40,
    linkDistance: 30,
    linkStrength: 0.8,
    gravity: 0.05,
    cluster: 0.6,
    shell: 0,
    collide: 5,
    anchor: 0,
    damping: 0.25
  }
} as const satisfies Record<LivingMode, LivingForces>;

export const livingPhysicsConfig = {
  /** The worker's clock: one tick per interval, never a catch-up burst. */
  tickMs: 16,
  /** The simulation's heat (d3's alpha): every force but the anchor, collisions and the hand scales with it (in the elastic net, `anchor > 0`, the relations do not either). */
  heat: {
    /** Where a `live` or `settled` opening starts: warm enough to settle, never an explosion. */
    start: 0.5,
    /** After a slider moved. */
    forces: 0.3,
    /** "Reorganizar". */
    reheat: 0.6,
    /** After notes were set free. */
    unpin: 0.3,
    /**
     * Held while a note is in the hand, so its neighbours keep answering it: low, so the hand's
     * neighbourhood is a soft, slow net that swings visibly (its relations are `hand.linkBoost`
     * firmer, so they still lead).
     */
    held: 0.08,
    /** Ticks the held heat outlives a release (or a landing) before it cools, so the neighbours swing. */
    afterglow: 25,
    /** Lost per tick toward the target (d3's alphaDecay): from `start` to `floor` in ~3.5 s. */
    decay: 0.022,
    /** The same after a drag's afterglow: the swing is done in a second, the rest follows soon. */
    releaseDecay: 0.045,
    /** Below it, with nothing held or gliding and nothing moving, the layout is at rest. */
    floor: 0.004
  },
  /** The pointer's hand: a stiff, slightly under-damped spring from the held note to its target. */
  grab: {
    /** Velocity gained per tick per unit of distance to the target. */
    stiffness: 0.55,
    /** Velocity the held note keeps per tick (its own damping, apart from the graph's). */
    retain: 0.5
  },
  /**
   * The free simulation (`anchor` 0) from a grab to the rest after it: the relations pull this many
   * times firmer and velocity is lost at `damping` instead of the slider's, so the neighbours come
   * along, trail and swing past their places once or twice (the owner's "efeito elástico e físico,
   * com inércia"); the topics and areas keep their centres meanwhile, and only the notes within
   * `reach` relations of the hand, or `room` link distances of where its note travels, move: the
   * rest of the picture holds still (`physics.ts`, the hand's heat is local).
   */
  hand: {
    linkBoost: 3,
    damping: 0.08,
    /** The velocity lost per tick from the release to the end of the afterglow (the swing)… */
    swingDamping: 0.15,
    /** …and after it, until the rest (no ringing). */
    settleDamping: 0.5,
    reach: 3,
    room: 3
  },
  /** A released note. */
  release: {
    /** The longest velocity it takes from the pointer, in layout units per tick. */
    throwMax: 14,
    /**
     * A pinned note lands this many ticks of its (clamped) throw beyond the pointer's last target
     * (the scene's throw is already none for a drop and capped on screen, `livingSceneConfig.drag`).
     */
    glide: 2,
    /** A landing note this near its landing point and this slow (units, units a tick) is set on it. */
    landNear: 0.25,
    /** A landing is set on its point after this many ticks however it moves (about 1 s). */
    landTicks: 60,
    /** The landing's spring (as `grab`): under-damped, a fast drop passes its point by ~12 % once. */
    landing: { stiffness: 0.55, retain: 0.45 },
    /** Under this speed (units per tick) a note counts as still. */
    restSpeed: 0.05,
    /** Ticks in a row it must stay still before it is pinned (a swing's turn is not a stop). */
    restTicks: 6,
    /** A glide ends after this many ticks however it moves (about 4 s). */
    maxTicks: 240
  },
  /** Once the heat is under the floor, ticks granted for the last motion (the anchor) to die out. */
  coldTicks: 120,
  manyBody: {
    /** Barnes–Hut accuracy: higher is coarser and faster. */
    theta: 1,
    distanceMin: 1,
    /** Repulsion reaches this many link distances, no further. */
    distanceMaxLinks: 5,
    /** It fades smoothly to nothing from this share of its reach out (no hard edge on the tree's cells). */
    fadeStart: 0.4
  },
  link: {
    /** A relation's stiffness is clamped to this, so a light leaf never overshoots. */
    maxStrength: 1,
    /**
     * A relation's pull by where its ends belong: inside one topic, across topics of one area,
     * across areas (the owner's library has a third of its relations across ramos; they must not
     * melt the ramos into one blob). Ends without a topic keep `sameCluster`.
     */
    membership: { sameCluster: 1, sameArea: 0.4, otherArea: 0.08 },
    /** A relation's rest length is the link distance times a fixed share of its pair in this range. */
    restSpread: [0.7, 1.4]
  },
  /**
   * A note's charge: `1 - degree + degree × √(relations + 1)` (a hub claims room for its
   * satellites), times a fixed share in `1 ± spread / 2` (no two equal notes repel alike).
   */
  charge: { degree: 0.25, spread: 0.3 },
  cluster: {
    /** `forces.cluster` × this is the pull per tick per unit of distance to the cluster's centre. */
    scale: 0.1,
    /** The pull toward the area's centre, as a share of the cluster's. */
    areaShare: 0.7,
    /** Each note's share of the pull, fixed per note in this range: no ring of equal radii. */
    spread: [0.6, 1.5],
    /** A note with no relation is pulled this many times harder: into its topic, not around it. */
    lone: 2.5,
    /** The pull grows as (distance / (`reach` link distances))^`falloff`: 1 is linear (rings of dots at a topic's rim). */
    falloff: 0.5,
    reach: 4
  },
  /**
   * The areas as bodies (`physics.ts`, `bodyForce`): an area's radius is `spreadShare` × its notes'
   * RMS distance from its centre (+ half a link); two areas closer than `reach` × their radii's sum
   * are pushed apart at `strength` × the heat per unit of overlap.
   */
  areas: { strength: 0.6, reach: 1.3, spreadShare: 1.3 },
  /** The same for the topics of one area, gentler: lumps inside the lump, nearly touching. */
  topics: { strength: 0.4, reach: 1.1, spreadShare: 1.2 },
  /** Three dimensions, optional (the globe's default `shell` is 0): the pull per tick per unit off the shell, × `forces.shell`. */
  shellScale: 0.08,
  /**
   * The globe (three dimensions, free simulation): one round ball whose whole volume holds the
   * notes, its ramos packed in it as adjacent lumps (the owner's ruling of 2026-12-10, "um espaço
   * esférico tridimensional (todo o volume)"). In place of the flat picture's pull of every note
   * to the middle (which piles notes up in the centre) and its ramos kept apart as islands:
   * - R, the ball's radius (`livingGlobeRadius`): link distances × `radius` × ∛(notes with a place);
   * - the ball filled evenly: each note with a place is drawn along its radius, at `fill` × the
   *   heat per unit, toward where its rank outward would sit in a uniformly filled ball of radius
   *   R (filled to its core, as dense at its rim as inside, the order outward kept), and along
   *   `slices` directions a tick (more for a small library: at least `sliceNotes` notes' worth),
   *   at `slice` × the heat in all, toward where its rank would sit in that ball's profile seen
   *   from that side (as wide from every side);
   * - the ramos as cells: a note nearer another ramo than its own (by distance squared less each
   *   ramo's room, `power` × the square of the radius its share of the ball would have) or within
   *   `margin` link distances of the plane between them is pushed back across, at `strength` × the
   *   heat per unit, eased in over `margin` (a hard onset presses a seam's notes into a flat sheet):
   *   they meet along a thin seam, neither mixing nor apart;
   * - topics and ramos hold their notes (`hold`) only beyond `reach` × the radius their share of
   *   the ball would have, and at `core` of that pull inside: soft lumps, not packed ones; the flat
   *   picture's bodies (`areas`, `topics`) are off (pushed apart in a ball, a ramo's topics at its
   *   rim are squeezed flat against the ball's edge);
   * - each ramo pulled whole toward the middle (every note alike, so none piles up):
   *   `forces.gravity` × `areaGravity` × (its notes / the mean ramo's)^`sizeWeight`, the bigger
   *   ramos nearer the middle;
   * - the notes' repulsion reaches `repulsionReach` link distances (the fill holds the ball, so a
   *   short, local push suffices, and it is cheaper);
   * - the notes without a place seeded in a thin layer outside, between R and R × (1 + `layer`);
   *   the physics then keeps each in its slot beyond the ramos (`loose`).
   * While a note is in the hand the ball's forces rest: its neighbourhood swings on its relations.
   */
  globe: {
    radius: 1.05,
    fill: 2,
    slice: 2.5,
    slices: 4,
    sliceNotes: 1500,
    cells: { strength: 2.5, margin: 0.55, power: 1 },
    hold: { reach: 1, core: 0.15 },
    areaGravity: 0.3,
    sizeWeight: 0.5,
    repulsionReach: 3,
    layer: 0.12
  },
  /**
   * The notes without a place (`cluster -1` in a library that has clusters: the lens's "Sem lugar")
   * stand outside the map's body, in both modes (`physics.ts`, `looseForce`), never inside or
   * between ramos:
   * - each has a slot of its own, fixed at the opening: evenly spaced round the body (the plane: a
   *   ring of angles, a further row once a row holds notes `minArc` link distances apart; the globe:
   *   directions spread evenly over the sphere), a note with relations to placed notes taking the
   *   free slot nearest their middle (its lean), the others the slots left;
   * - its slot lies along that direction just beyond the hull of the ramos: each ramo a disc (2D) or
   *   a ball (3D) about its centre, as wide as its farthest note + `clearance` link distances (the
   *   territory's edge and a gap; the globe: the ball's rim × (1 + `shell`) at least) and never under
   *   `keepOut` × the radius holding 80 % of its notes; the hull is the support function sampled
   *   along `directions` directions, so it never cuts into a ramo or the gap between two;
   * - it is drawn there at `pull` per tick per unit (heat-independent, so it settles with the rest),
   *   and after every tick it is moved out of any ramo's `hardKeepOut` × R80 if it stands inside;
   * - its relations pull at `linkShare` of a relation's strength, so it never drags a ramo outward;
   * - in the plane a fixed hash moves it up to ± `jitter` / 2 link distances off its row (no
   *   drawn circle); rows lie `rowGap` link distances apart.
   */
  loose: {
    pull: 0.12,
    clearance: 1,
    shell: 0.06,
    keepOut: 1.26,
    hardKeepOut: 1.22,
    directions: 48,
    linkShare: 0.08,
    minArc: 1.25,
    rowGap: 1.1,
    jitter: 0.5,
    /** The ramos' spreads (R80, farthest) are measured every this many ticks. */
    statTicks: 4
  },
  /**
   * While nothing is held, pinned or landing, the picture the scene is given slides toward the
   * middle by this share a tick of its placed notes' centre's offset (a view-only translation: the
   * forces never feel it), so a library whose biggest ramo or loose notes sit to one side is not
   * drawn lopsided.
   */
  centring: 0.1,
  /** `forces.anchor` × this is the pull per tick per unit of distance to home (heat-independent). */
  anchorScale: 0.1,
  /**
   * The elastic net (`forces.anchor > 0`) while a note is in the hand or landing: the anchors of the
   * notes within `heldReach` relations of it soften to `heldAnchorShare` of their strength within
   * `easeInTicks`, so its neighbourhood comes along and the rest stays; from the landing they
   * return to full strength over `easeOutTicks` (smoothstep), and the net swings to its lean.
   */
  elastic: {
    heldAnchorShare: 0.25,
    heldReach: 2,
    /** The anchors of the notes beyond the neighbourhood meanwhile, as a share (firmer: they stay). */
    restAnchorShare: 5,
    /** The relations inside the softened neighbourhood pull this many times firmer, eased alike. */
    heldLinkBoost: 4,
    easeInTicks: 8,
    easeOutTicks: 26
  },
  collide: {
    strength: 0.7,
    /** Above this many notes collisions are skipped: their cost outgrows what they add at that scale. */
    maxCount: 6000
  },
  /** The opening's head start, before the first frame of a `live` start. */
  headStart: {
    /** The whole head start's time box. */
    budgetMs: 400,
    /** One slice of ticks before the worker reads its messages again. */
    sliceMs: 32,
    /** No more ticks than this, however fast they are. */
    maxTicks: 90
  },
  /** A `settled` start runs to rest within these caps, then shows one frame. */
  settled: { maxTicks: 900, budgetMs: 6000 },
  /** Buffers the worker keeps for its frames instead of allocating one per tick. */
  framePool: 4,
  seeds: {
    /** The distance between neighbouring notes of a flat seed, in link distances. */
    spacing: 0.5,
    /** A globe seed's place is moved off its spiral by up to ± half this share of a note's room on each axis (a hash). */
    ballJitter: 0.5,
    /** Space kept between clusters, and between areas, as a factor of their footprint. */
    clusterGap: 1.0,
    areaGap: 1.15,
    /** A note's seed is moved off its spiral by up to ± half this many spacings on each axis (a hash). */
    jitter: 0.9,
    /** The notes without a cluster (flat): a ring out to this × the outermost note (the globe's: `globe.layer`). */
    orphanRing: 1.2,
    /** The optional shell force's radius (only when `forces.shell > 0`): link distances × this × √count. */
    shellRadius: 0.55
  }
} as const;
