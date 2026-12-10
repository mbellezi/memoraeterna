/**
 * Every number of the living graph's look and feel (`rules/frontend.md`: numbers live in typed
 * configuration with a test, never in rules). Lengths are CSS pixels unless a name says otherwise;
 * times are milliseconds. "Spacing" is the on-screen length of a relation at rest
 * (`forces.linkDistance` layout units seen from the camera): every level of detail is a smooth
 * function of it, so a zoom never makes a mark pop.
 */
export const livingSceneConfig = {
  camera: {
    /** Vertical field of view, degrees: narrow enough that the globe's depth reads without a fish-eye. */
    fov: 34,
    /** The whole picture's margin when it is fitted. */
    fitMargin: 1.15,
    /**
     * The plane's fit frames the middle share of the notes on each axis, widened by `flatReach` of
     * that width on each side (never past the farthest note): stragglers far out may be cut.
     */
    flatShare: 0.9,
    flatReach: 0.25,
    /** The globe's ball: the radius holding this share of the notes about their centre. */
    ballShare: 0.95,
    /** The ball's centre and radius follow the layout with this time constant, so they never jitter. */
    ballTau: 260,
    /** Inside the ball the point ahead stays within this share of its radius from the centre. */
    aheadReach: 0.8,
    /** Fly-to frames the chosen note and its neighbours with this margin (`r / sin(fov/2) × margin`). */
    flyMargin: 1.15,
    /** The nearest the camera comes: a relation this long on screen. */
    maxSpacing: 520,
    /** The farthest: this many times the fitted distance. */
    maxFitFactor: 3,
    flyDuration: 820,
    /** A note chosen while off the screen is flown to briskly. */
    flyAwayDuration: 480,
    fitDuration: 640,
    zoomStepDuration: 260,
    modeDuration: 1100,
    /** Pan and orbit inertia: velocity decays with this time constant after release. */
    inertiaDecay: 260,
    /** Orbit: radians per CSS pixel of drag. */
    /** Past the nearest distance in the globe, the wheel's travel as a share of the zoom it would be. */
    dollyShare: 0.45,
    /** The lens inside the globe, reached as the eye goes from insideFrom to insideTo ball radii. */
    insideFov: 62,
    insideFrom: 1.05,
    insideTo: 0.55,
    orbitSpeed: 0.0058,
    /** The polar angle stays this far from the poles (no roll, no flip). */
    polarMargin: 0.12,
    /** The globe's first view: a little above the equator and turned, so the ball reads round. */
    globePolar: 1.28,
    globeAzimuth: 0.42,
    /** Idle rotation: one turn in this many seconds, after this much quiet. */
    idleTurnSeconds: 200,
    idleDelay: 10_000,
    /** The idle turn eases in over this long, so it never starts with a jolt. */
    idleRamp: 2_400
  },
  follow: {
    /** Display positions follow the layout's with this time constant (critically damped, first order). */
    tau: 70,
    /** The grabbed note follows faster, so it stays under the pointer. */
    grabbedTau: 22,
    /** A morph's goal follows the new layout's frames with this time constant. */
    morphTau: 140,
    /** Below this distance (layout units) a note counts as arrived. */
    epsilon: 0.02
  },
  emphasis: {
    /** Eases between emphasis states. */
    duration: 200,
    /**
     * Under a choice the rest keeps this share of its strength (notes, relations, territories): the
     * library stays perceivable as the place the note lives in; a little more in the globe.
     */
    selection: { flat: 0.22, globe: 0.28 },
    /** Depth 2: the second ring's notes and the relations out to it, clearly quieter than ring 1. */
    depth2: { note: 0.55, relation: 0.3 },
    hover: { note: 0.45, relation: 0.22, area: 0.5 },
    focusArea: { note: 0.18, relation: 0.18, area: 0.18 },
    hintArea: { note: 0.6, relation: 0.45, area: 0.55 },
    /** A chosen note's relations draw outward from it over this long, each kind this much later. */
    arrival: 380,
    arrivalStagger: 45
  },
  notes: {
    /** Radius = (base + sqrt(degree)) × the zoom scale, clamped. */
    base: 2,
    minRadius: 1.5,
    /** The light theme's dots are ink on paper: never smaller than this. */
    lightMinRadius: 2.5,
    maxRadius: 18,
    /** The zoom scale is (spacing / reference) ^ exponent, clamped. */
    spacingReference: 42,
    zoomExponent: 0.5,
    minScale: 0.42,
    maxScale: 2.1,
    /**
     * The globe's depth cue: a note on the ball's near side is drawn `nearGrow` times its size, one on
     * the far side `farShrink` times, and fogged toward the canvas by `farDim` (dark) or `farDimLight`.
     */
    nearGrow: 1.25,
    farShrink: 0.55,
    farDim: 0.62,
    farDimLight: 0.5,
    /** The dark theme's halo: radius over the disc's, and its strength (max-blended: never a wash). */
    haloScale: 2.7,
    haloStrength: 0.62,
    /** The halos' share of the screen beyond which their gain falls (`coverageGain`). */
    haloKnee: 0.18,
    /** The dark theme's lighter core: share of the label ink mixed in at the centre. */
    coreLift: 0.55,
    /** How much of the saturated colour lifts the token ink in the dark theme (full chroma). */
    darkLift: 0.55,
    /** The light theme's rim in the canvas colour, px. */
    lightRim: 1,
    /**
     * The light theme's dots are ink on paper: the token's OKLCH lightness lowered by `lightInk`
     * (the 0.6 inks land near 0.45), never below `lightInkFloor`; differences between areas kept.
     */
    lightInk: 0.14,
    lightInkFloor: 0.3,
    /** A pinned note's mark: a ring this far outside the dot, this wide (px), in the label ink. */
    pinGap: 1.6,
    pinWidth: 1.3,
    /** A receded note is never a big disc: at most this radius (px) while receded, and smaller. */
    recededMax: 5,
    recededShrink: 0.7,
    /**
     * Inside the globe a depth-of-field proxy: notes nearer than `dofNear` or farther than `dofFar`
     * ball radii from the eye are soft-edged and at `dofAlpha`.
     */
    dofNear: [0.1, 0.18],
    dofFar: [1.1, 1.45],
    dofAlpha: 0.4,
    /**
     * Inside the globe a note fades out as the camera nears it: from × link distance (gone) to
     * to × link distance (whole), so nothing pops or fills the view with a disc.
     */
    nearFrom: 0.2,
    nearTo: 0.75
  },
  ring: {
    /** The chosen note's ring: a gap in the canvas colour, then the accent. */
    gap: 2,
    width: 2
  },
  relations: {
    width: 1.1,
    /** Alpha = clamp(k / sqrt(relations on screen), lo, hi). */
    alphaK: 4.3,
    alphaMin: 0.05,
    /** The lines' summed ink as a share of the screen beyond which their alpha falls (`coverageGain`). */
    inkKnee: 0.35,
    alphaMax: 0.55,
    /** The light theme draws its lines in a cool grey, a little stronger. */
    lightGain: 0.8,
    /** A relation between two ramos: this share of an inner one's alpha. */
    crossShare: 0.5,
    /** The globe: a relation on the ball's far side keeps this share of its alpha. */
    farShare: 0.33,
    /** The fade by on-screen length: 1 below `short`, `longAlpha` beyond `long`. */
    short: 50,
    long: 150,
    longAlpha: 0.25,
    /** The fade by zoom: relations this short on screen are at `farAlpha`. */
    farSpacing: 6,
    nearSpacing: 34,
    farAlpha: 0.38,
    /** A suggestion: dashed, at this share of the alpha. */
    suggestedShare: 0.6,
    dash: 5,
    gap: 4,
    /** The emphasised relations (selection): width, dashes, arrowheads. */
    hotWidth: 2.2,
    hotDash: 7,
    hotGap: 5,
    arrowLength: 9,
    arrowWidth: 8,
    /** The emphasised line stops this far outside the dots it joins. */
    hotInset: 2.5
  },
  /** Areas that share a hue (`area-colours.ts`): the variants tried for the second and later. */
  areaColours: {
    /** OKLCH lightness moves (0..1 scale). */
    lightnessSteps: [-0.15, -0.12, -0.09, -0.06, -0.03, 0, 0.03, 0.06, 0.09, 0.12],
    /** Chroma, as a share of the token's: never washed toward grey (a pastel reads white on dark). */
    chromaSteps: [0.8, 0.9, 1, 1.15, 1.3, 1.45],
    /** The hue turns at most this many degrees either way, in this many steps. */
    hueTurn: 14,
    hueSteps: 9,
    /** Every area colour keeps this contrast against the canvas. */
    minContrast: 3,
    /** The light theme's variants keep their OKLCH lightness in this range (never near-black). */
    lightVariant: [0.38, 0.8],
    /** CIEDE2000 from every other colour beyond which a variant stays as near its token as it can. */
    enough: 18
  },
  /** The ramos' territories: a soft, even wash shaped by each ramo's notes (never summed). */
  territory: {
    /** Each note's gaussian splat: this many link distances in radius. */
    radius: 1.7,
    /** The territory is the field above `edge[0]` (a lone note's peak is 1), whole above `edge[1]`. */
    edge: [0.3, 0.85],
    /** A dense ramo's territory glows up to this much more. */
    coreGlow: 0.35,
    /** Drawn into a target this share of the device pixels on each side (a soft field). */
    resolution: 0.25,
    /** The wash's alpha per theme, while far; near, it keeps `nearShare` of it. */
    dark: 0.13,
    light: 0.09,
    nearFrom: 40,
    nearTo: 170,
    nearShare: 0.45,
    /** A faint iso-line round each territory (0 draws none), its alpha and level. */
    contour: 0.16,
    contourLevel: 0.36,
    /** The globe's far side: its territory at this share. */
    farShare: 0.45
  },
  /** A small library's marks are larger: (reference / notes) ^ exponent, at most max. */
  density: { reference: 320, exponent: 0.2, max: 1.35, names: 0.4 },
  /** The names' budget (`nameBudget`): one name per `noteArea` px² near, `farShare` of it at the fit. */
  budget: {
    noteArea: 26000,
    farShare: 0.16,
    /** The budget grows from the fit (ratio `farRatio`) to whole at `nearRatio` × the fitted distance. */
    nearRatio: 0.3,
    farRatio: 1,
    /** And leaves between these ratios (zoomed far out: no note names at all). */
    goneFrom: 1.35,
    goneTo: 2.2,
    /** Inside the globe: at most this many. */
    insideMax: 12,
    /** The frame's shape: a frame narrower than this aspect holds fewer (names run across). */
    wide: 1.6
  },
  labels: {
    noteFont: { size: 12, weight: 500 },
    focusFont: { size: 13.5, weight: 650 },
    areaFont: { size: 13, weight: 700, tracking: 0.14 },
    clusterFont: { size: 11, weight: 550, tracking: 0.02 },
    maxWidth: 180,
    focusMaxWidth: 260,
    lineHeight: 15,
    gap: 3,
    /** The halo of the canvas colour round the letters, px. */
    halo: 2.5,
    /** A note's name fades in from `noteFrom` / (1 + boost × sqrt(degree)) to `noteSpan` times that. */
    noteFrom: 44,
    noteSpan: 1.7,
    degreeBoost: 0.7,
    /** An area's name fades out as the area grows from `areaFrom` to `areaTo` of the short side. */
    areaFrom: 0.3,
    areaTo: 0.62,
    /** A topic's name fades in as its notes spread from `clusterIn` to `clusterFull` px, and out as it outgrows the view. */
    clusterIn: 26,
    clusterFull: 62,
    clusterOutFrom: 0.28,
    clusterOutTo: 0.55,
    clusterMinSize: 3,
    /** A shown name keeps its place unless a newcomer is this many times more important. */
    hysteresis: 1.8,
    /** Individual fades, from nothing to whole. */
    fade: 200,
    /** Names below this strength are not candidates. */
    minStrength: 0.04,
    /**
     * The level of detail makes a name eligible above `enter`, and keeps a shown one above `stay`
     * (hysteresis); an eligible name is drawn whole, never at a partial strength.
     */
    enter: 0.5,
    stay: 0.3,
    /** A note receded below this emphasis (another note chosen, an area in focus) has no name. */
    emphasisFloor: 0.3,
    /** From inside the globe: an area's name as a waypoint (its level of detail, its quiet ink). */
    waypoint: 0.8,
    waypointQuiet: 0.55,
    /** From inside: one name per (1 + this) × `noteArea`, and this much more room between names. */
    insideArea: 1.6,
    insideGap: 12,
    /** A note's name grows up to this much as the camera nears it inside the globe. */
    nearGrow: 1.25,
    /** An area's name grows to this scale as the area grows on screen. */
    areaGrow: 1.25,
    /** The soft canvas glow round an area's or topic's name: its blur (px) and strength. */
    groupHalo: 10,
    groupHaloAlpha: 0.9,
    /** An area's name: a crisp outline of the canvas this wide (px) under the letters. */
    areaStroke: 3,
    /** The chosen note's name stands on a pill of the canvas: its padding (px). */
    pill: [6, 3],
    /** An area's name in its own colour, this far toward the label ink (dark, light). */
    areaInk: [0.18, 0.1],
    /** The most names weighed per frame. */
    candidates: 700,
    /** The grid the placement checks room on. */
    cell: 64,
    /** Space kept between two names; a topic's or area's name keeps more round it. */
    padding: 3,
    groupPadding: [16, 8],
    /** The globe: names of notes behind the ball's middle plane keep this share. */
    behindShare: 0.25,
    /** An area's name behind the ball's middle: its ink this far toward the muted one. */
    behindQuiet: 0.6
  },
  picking: {
    /** A note is under the pointer within its radius and this reach. */
    reach: 6,
    /** Travel below this is a click, not a drag. */
    clickTravel: 4
  },
  drag: {
    /** The release velocity is measured over the pointer's last this-many ms (the physics clamps it). */
    velocityWindow: 90
  },
  /** The session's remembered layouts: this many (library × mode). */
  sessionLayouts: 8
} as const;

export type LivingSceneConfig = typeof livingSceneConfig;
