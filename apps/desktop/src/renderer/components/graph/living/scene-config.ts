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
    /**
     * The whole picture's margin when it is fitted: the body fills `1 / fitMargin` of the free
     * area's limiting side (the frame less the insets), ≈ 6 % of room on each side.
     */
    fitMargin: 1.05,
    /**
     * The plane's fit frames the middle share of the notes on each axis, widened by `flatReach` of
     * that width on each side (never past the farthest note): stragglers far out may be cut.
     */
    flatShare: 0.985,
    flatReach: 0.02,
    /** The plane's fit keeps this many link distances round the notes (the territories' edge). */
    flatPad: 0.85,
    /**
     * The notes without a place stand just beyond the body (`physics-config.ts` `loose`): the
     * plane's fit takes them in (each with `looseDot` link distances of room) up to `looseReach`
     * link distances beyond its pad (the globe's stand at its rim, inside the margin), so they never
     * shrink the body by more than a few percent; one further out may sit at the frame's edge.
     */
    looseReach: 0.45,
    looseDot: 0.3,
    /** The globe's: inside this share of the frame's narrower side, moving the camera back ≤ `looseShrink`. */
    looseEdge: 0.96,
    looseShrink: 1.03,
    /**
     * The bands the fit leaves free until the host says otherwise (`setInsets`, CSS px): the
     * corner controls' column at the right, and as much at the left so the picture stays centred.
     */
    insets: { top: 8, right: 52, bottom: 8, left: 52 },
    /** The globe's ball: the radius holding this share of the notes about their centre. */
    ballShare: 0.95,
    /** The globe's fit: the notes' spread across the view (this share of them) fills the frame. */
    ballFitShare: 0.985,
    /** The ball's centre and radius follow the layout with this time constant, so they never jitter. */
    ballTau: 260,
    /** Inside the ball the point ahead stays within this share of its radius from the centre. */
    aheadReach: 0.8,
    /**
     * A chosen note with its first ring, a framed spotlight and a focused ramo fill this share of
     * the free area (each point with `framePad` link distances of room), never nearer than a
     * relation `frameSpacing` px long on screen (a readable neighbourhood) nor farther than the fit.
     */
    frameFill: 0.7,
    /** A chosen note's ring framed: its neighbours within this many times the 3rd quartile's distance. */
    ringReach: 1.6,
    framePad: 0.35,
    frameSpacing: 150,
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
    idleRamp: 2_400,
    /**
     * The globe's first-show turn: radians over ms, easing out into the idle turn (none under
     * reduced motion), so the parallax tells the eye it is a volume.
     */
    showTurn: 0.87,
    showTurnMs: 4_000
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
    /** The light theme's ink on paper fades faster to the eye: its receded context keeps more. */
    selectionLight: { flat: 0.3, globe: 0.32 },
    /** A spotlight of at most this many notes names every one of them first (more: by rank). */
    spotlightNamed: 30,
    /** A spotlight while a ramo is in focus: the ramo's other notes keep this (its lit context). */
    spotContext: 0.5,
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
     * The globe's depth cue (continuous from the ball's front to its back): a note on the near side
     * is drawn `nearGrow` times its size, one on the far side `farShrink` times; its alpha falls to
     * `farAlpha` and its ink sinks toward the canvas by `farDim` (dark) or `farDimLight`; its edge
     * softens by `farSoft` of its radius (near notes crisp with their halo, far ones soft).
     */
    nearGrow: 1.6,
    farShrink: 0.6,
    farAlpha: 0.35,
    farDim: 0.3,
    farDimLight: 0.3,
    farSoft: 0.55,
    /** The dark theme's halo: radius over the disc's, and its strength (max-blended: never a wash). */
    haloScale: 2.7,
    haloStrength: 0.62,
    /** The halos' share of the screen beyond which their gain falls (`coverageGain`). */
    haloKnee: 0.18,
    /** The dark theme's lighter core: share of the label ink mixed in at the centre. */
    coreLift: 0.55,
    /** The globe's near side: this much more of the label ink in the core (near notes brighter). */
    nearLift: 0.25,
    /** Inside the globe the notes are drawn this much smaller (a starfield one flies through). */
    insideShrink: 0.68,
    /** A spotlight's note: this much larger, with the pinned note's thin ring of the label ink. */
    spotGrow: 1.25,
    /** How much of the saturated colour lifts the token ink in the dark theme (full chroma). */
    darkLift: 0.55,
    /** The light theme's rim in the canvas colour, px. */
    lightRim: 1,
    /** A pinned note's mark: a ring this far outside the dot, this wide (px), in the label ink. */
    pinGap: 1.6,
    pinWidth: 1.3,
    /** …dashed, in this many dashes round it (a solid ring reads as "chosen"). */
    pinDashes: 8,
    /** A pinned stray's tether to its ramo's edge: its width (px) and alpha. */
    tetherWidth: 1,
    tetherAlpha: 0.45,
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
    lightGain: 1.5,
    /** A relation between two ramos: this share of an inner one's alpha. */
    crossShare: 0.5,
    /**
     * Its floor (the bridges between ramos stay visible at the overview): clamp(k / sqrt(bridges on
     * screen), min, max), dark; the light theme's is `crossLight` of it. Long ones keep
     * `crossLongAlpha` (an inner relation `longAlpha`).
     */
    crossK: 1.8,
    crossMin: 0.045,
    crossMax: 0.15,
    crossLight: 1,
    crossLongAlpha: 0.6,
    /**
     * Its bow: a parabola whose height is `bow` of its length on screen (at most `bowMax` px), to the
     * side the two ramos' order gives; drawn as a strip of `bowSegments` pieces.
     */
    bow: 0.12,
    bowMax: 70,
    bowSegments: 10,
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
    hotInset: 2.5,
    /** A chosen note's relation carries its kind's glyph only when at least this long on screen (px). */
    glyphMin: 60
  },
  /** Each ramo's colour (`area-colours.ts`). */
  areaColours: {
    /** Dark: a later area of a hue moves its OKLCH lightness by one of these (0..1 scale)… */
    lightnessSteps: [-0.2, -0.16, -0.12, -0.08, -0.04, 0, 0.04, 0.08, 0.12, 0.16],
    /** …its chroma by one of these shares of the token's (never washed toward grey)… */
    chromaSteps: [0.8, 0.9, 1, 1.15, 1.3, 1.45],
    /** …and turns its hue at most this many degrees either way, in this many steps. */
    hueTurn: 30,
    hueSteps: 13,
    /** Every area colour keeps this contrast against the canvas. */
    minContrast: 3,
    /** Dark: CIEDE2000 from every other colour beyond which a variant stays as near its token as it can. */
    enough: 20,
    /**
     * Light: every ramo's ink in this band of OKLCH lightness, at a chroma in this range, tried in
     * `lightSteps` steps of each; the first of a hue turns at most `firstTurn` degrees from its
     * token's hue, a later one `lightHueTurn`, in `lightHueSteps` steps; `enoughLight` as `enough`.
     */
    lightBand: [0.45, 0.55],
    lightChroma: [0.12, 0.2],
    /** A hue sRGB cannot carry at that chroma in the band (teal) keeps what it can, never below this. */
    lightChromaFloor: 0.07,
    lightSteps: 5,
    firstTurn: 16,
    lightHueTurn: 48,
    lightHueSteps: 25,
    enoughLight: 22
  },
  /**
   * The bridges between ramos at the overview (`bundles.ts`): one arc per linked pair, `width`
   * px (√count within the range), at `alpha` (dark, light), a gradient between the two ramos'
   * colours, bowed by `bow` of its length (at most `bowMax` px), from one territory's near edge
   * to the other's; dashed (`dash`, `gap` px) when every relation in it is a suggestion. The
   * singles fade in and the bundle out as the zoom goes from `crossFade[0]` × the fitted distance
   * to `crossFade[1]`.
   */
  bundles: {
    width: [1, 4],
    alpha: [0.18, 0.25],
    bow: 0.14,
    bowMax: 60,
    dash: 6,
    gap: 5,
    segments: 16,
    crossFade: [0.85, 0.45],
    /** An end stands this many px clear of its territory's edge; an arc is never shorter than `minLength`. */
    clearance: 6,
    minLength: 36
  },
  /** The ramos' territories: a soft, even wash shaped by each ramo's notes (never summed). */
  territory: {
    /** Each note's gaussian splat: this many link distances in radius. */
    radius: 1.7,
    /** A lone note's territory reaches this many link distances from it (the fit's measure). */
    reach: 0.85,
    /**
     * A note with none of its ramo's notes within this many link distances is a stray: it makes no
     * territory of its own and does not pull its ramo's middle (a pinned one is tethered instead).
     */
    strayReach: 1.75,
    /** The territory is the field above `edge[0]` (a lone note's peak is 1), whole above `edge[1]`. */
    edge: [0.3, 0.85],
    /** A dense ramo's territory glows up to this much more. */
    coreGlow: 0.35,
    /** Drawn into a target this share of the device pixels on each side (a soft field). */
    resolution: 0.25,
    /** The wash's alpha per theme, while far; near, it keeps `nearShare` of it. */
    dark: 0.13,
    light: 0.055,
    /** A ramo in focus: its wash this light (its dots read over it), the contour kept. */
    focusWash: 0.06,
    nearFrom: 40,
    nearTo: 170,
    nearShare: 0.45,
    /** A faint iso-line round each territory (0 draws none), its alpha (dark, light) and level. */
    contour: 0.16,
    contourLight: 0.35,
    contourLevel: 0.36,
    /** The globe's far side: its territory at this share. */
    farShare: 0.45,
    /**
     * The territory's edge follows its field smoothed over this share of half a splat, so it never
     * loops round a small gap between a few notes.
     */
    smooth: 0.6,
    /** …and never over more than this many of the field's texels (a ramo's edge stays its own). */
    smoothMax: 5
  },
  /**
   * The globe's ramos as volumes (`glowVertex`): a soft gaussian cloud per topic and a broader,
   * fainter one per ramo, at the 3D middle of their notes, in place of the plane's territories.
   */
  glow: {
    /** Drawn into a target this share of the device pixels on each side (a soft field). */
    resolution: 0.25,
    /** A cloud's sigma: its notes' spread (3D rms) × this; never under `minSigma` link distances. */
    clusterSigma: 0.62,
    areaSigma: 0.7,
    minSigma: 0.9,
    /** A topic with fewer notes has no cloud of its own (its ramo's covers it). */
    clusterMin: 3,
    /** A cloud's weight: sqrt(notes / `weightNotes`) within [lo, hi]; a ramo's × `areaWeight`. */
    weightNotes: 14,
    weightRange: [0.45, 1.5],
    areaWeight: 0.5,
    /** The composite: alpha = gain × (1 − e^(−density × sum)); gain per theme. */
    density: 0.9,
    dark: 0.44,
    light: 0.3,
    /** The dark theme lifts the hue this far toward full chroma, and its densest cores toward the label ink. */
    chroma: 0.55,
    coreLift: 0.2,
    /** A cloud on the ball's far side keeps this share (the depth fog). */
    farShare: 0.2,
    /** Where three or more clouds overlap evenly, the glow keeps this share (never a muddy mix). */
    overlapFloor: 0.4,
    /** The eye inside a cloud: it keeps this share (from `insideFrom` to `insideTo` sigmas away, whole). */
    insideShare: 0.15,
    insideFrom: 0.6,
    insideTo: 2.2,
    /** The ball's limb: the glow keeps 1 − this at the rim (its middle whole); the limb's radius × the ball's. */
    limb: 0.5,
    limbReach: 1.12,
    /** Inside the ball the whole glow keeps this share (the nebulae one flies through, faint). */
    insideGain: 0.85,
    /** As the eye nears the ball (the distance over the fitted one, `nearFrom` to `nearTo`) the glow keeps `nearGain`. */
    nearFrom: 0.9,
    nearTo: 0.3,
    nearGain: 0.5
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
    wide: 1.6,
    /** A ramo in focus: its own overview's budget (the zoom counted from the view that framed it), × this. */
    focusBonus: 1.3
  },
  /**
   * A spotlight's names: a lit note with others within `crowd` px turns its name away from them;
   * with more than `crowdMax` lit notes on screen they are named by rank as usual.
   */
  spotlightNames: { crowd: 140, crowdMax: 400 },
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
    /** In the globe from outside, a topic's name needs this many times the spread on screen. */
    clusterGlobe: 2.6,
    /** From inside the globe: at most this many topics named (the strongest, ahead of the eye). */
    insideTopics: 5,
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
    emphasisFloor: 0.35,
    /** From inside the globe: an area's name as a waypoint (its level of detail, its quiet ink). */
    waypoint: 0.8,
    waypointQuiet: 0.55,
    /**
     * From inside the globe, a ramo whose middle is off the screen shows its name at the screen's
     * edge in its direction: at most `edgeMax` of them (the nearest), `edgeMargin` px inside the
     * free area, in `edgeFont`, its ink this far toward the muted one, at this alpha.
     */
    edgeMax: 6,
    edgeMargin: 14,
    edgeFont: { size: 11, weight: 650, tracking: 0.12 },
    edgeQuiet: 0.3,
    edgeAlpha: 0.85,
    /** From inside the globe: at most one note's name per cell of this size (px). */
    insideCell: [120, 40],
    /** The ramo seen most (`dominantArea`) changes only when another outweighs it this much. */
    nearAreaHysteresis: 1.35,
    /**
     * The globe from outside: a ramo's name stands at the middle of its notes as the eye sees them
     * (each weighted toward the near side by this share of its depth), within `areaPin` px.
     */
    areaNearWeight: 0.85,
    areaPin: 26,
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
    /** An area's name: a crisp outline of the canvas this wide (px) under the letters… */
    areaStroke: 2,
    /** …over a soft halo of it this wide (px), at this alpha. */
    areaHalo: 3,
    areaHaloAlpha: 0.85,
    /**
     * Round a chosen note, a neighbour whose relation is shorter than this on screen (px) names
     * itself this far out along its direction, on a thin leader (the knot fans out).
     */
    knotRoom: 40,
    /** A leader is drawn once a name stands this far (px) beyond its dot. */
    leaderFrom: 7,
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
    behindQuiet: 0.6,
    /**
     * The globe from outside: a ramo whose middle lies this far back (0 front, 1 back) loses its name
     * (`areaBack[0]` to `[1]`), so the names never pile up at the ball's middle; with fewer than
     * `areaBackFrom` ramos the back ones stay, quiet.
     */
    areaBack: [0.56, 0.7],
    /**
     * A ramo's name looks for a place with no dot under it: its middle, inside its body, then
     * just outside, its box's near edge `areaGap` px beyond `areaRim` × the body's spread (its
     * notes' RMS distance on screen); a name that must stand over dots wears a plate of the canvas
     * (`areaPlate`: its alpha, dark and light; `areaPlatePad` px round the letters).
     */
    areaRim: 1.5,
    /** A ramo's name keeps its place unless another is cheaper by this much (`areaPlaceCost`). */
    areaStay: 3,
    /** A dot this strong or more (emphasis) is one a ramo's name keeps off. */
    dotFloor: 0.12,
    areaGap: 8,
    areaPlate: [0.78, 0.82],
    areaPlatePad: [6, 2],
    /** A receded ramo's name keeps at least this level of detail (it stays, quieter in ink). */
    areaKept: 0.65,
    areaBackFrom: 7
  },
  picking: {
    /** A note is under the pointer within its radius and this reach. */
    reach: 6,
    /** Travel below this is a click, not a drag. */
    clickTravel: 4
  },
  /**
   * A released note's throw (`throwVelocity`): read over the pointer's last `samples` moves within
   * `window` ms; none when the release comes `stale` ms after the last move or the end of the drag
   * was slower than `stillSpeed` px/ms (a drop lands exactly under the pointer); a flick carries
   * the note at most `maxGlidePx` beyond the pointer (the physics clamps it too).
   */
  drag: {
    samples: 3,
    window: 40,
    stale: 40,
    stillSpeed: 0.35,
    maxGlidePx: 48
  },
  /** The session's remembered layouts: this many (library × mode). */
  sessionLayouts: 8
} as const;

export type LivingSceneConfig = typeof livingSceneConfig;
