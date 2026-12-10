import { livingSceneConfig as config } from "./scene-config";

/**
 * The living graph's levels of detail (the owner, 2026-12-10: "A transição dos LOD deve ser
 * bastante suave"). Every function here is continuous in its inputs, so a zoom moves every mark's
 * size and strength by a little and nothing pops; the GLSL in `shaders.ts` repeats the ones the GPU
 * applies, and a test holds the pairs to the same numbers.
 */

export function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/** Hermite smoothstep, as GLSL's: 0 below `edge0`, 1 above `edge1`, C¹ between. */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** How much a note's dot grows with the zoom at the target's depth: gently, (spacing / reference) ^ ½. */
export function noteZoomScale(spacing: number): number {
  const { spacingReference, zoomExponent } = config.notes;
  return Math.pow(Math.max(spacing, 1e-6) / spacingReference, zoomExponent);
}

/** A note's size before the zoom: base + sqrt(degree). */
export function noteBase(degree: number): number {
  return config.notes.base + Math.sqrt(Math.max(0, degree));
}

/**
 * A note's radius on screen, as the shader draws it: its base × the zoom scale (in the globe also
 * × the perspective at its depth, with the same gentle exponent), clamped, and on the far side of
 * the ball shrunk by the depth cue.
 */
export function noteScreenRadius(
  base: number,
  zoomScale: number,
  perspective = 1,
  globe = 0,
  far = 0,
  minRadius: number = config.notes.minRadius,
  inside = 0
): number {
  const { minScale, maxScale, maxRadius, zoomExponent } = config.notes;
  const scale = clamp(
    zoomScale * mix(1, Math.pow(Math.max(perspective, 1e-6), zoomExponent), globe),
    minScale,
    maxScale
  );
  // The depth cue comes before the clamp: a deep note stays a readable dot, never a speck.
  // Inside the globe the notes are smaller lights (`insideShrink`).
  const shrink = mix(1, config.notes.insideShrink, clamp(inside, 0, 1));
  return clamp(base * scale * depthScale(far, globe) * shrink, minRadius, maxRadius);
}

/**
 * The globe's size cue: a note on the near side of the ball is drawn `nearGrow` times its size, one
 * on the far side `farShrink` times (continuous in between); the plane draws every note as it is.
 */
export function depthScale(far: number, globe: number): number {
  const { nearGrow, farShrink } = config.notes;
  return mix(1, mix(nearGrow, farShrink, clamp(far, 0, 1)), clamp(globe, 0, 1));
}

/**
 * A small library's marks are a little larger (fewer notes: bigger dots and names), within bounds:
 * (reference / notes) ^ exponent, never below 1 nor above `max`.
 */
export function densityScale(notes: number): number {
  const { reference, exponent, max } = config.density;
  return clamp(Math.pow(reference / Math.max(1, notes), exponent), 1, max);
}

/**
 * How many notes may be named by rank in a frame (the forced ones always are): a smooth function of
 * the zoom (`ratio`: the camera's distance over the fitted one, below 1 nearer), of the frame's
 * area and of its shape (a tall narrow pane holds fewer names, which run across), and of how far
 * the eye is inside the globe (`inside`, 0..1). At the whole-picture overview only a handful of hubs;
 * none at the farthest; more as one zooms in, up to one name per `noteArea` px².
 */
export function nameBudget(ratio: number, width: number, height: number, inside = 0): number {
  const { noteArea, farShare, nearRatio, farRatio, goneFrom, goneTo, insideMax, wide } =
    config.budget;
  const aspect = width / Math.max(1, height);
  const shape = clamp(Math.sqrt(aspect / wide), 0.55, 1);
  const units = (Math.max(0, width) * Math.max(0, height) * shape) / noteArea;
  const zoomIn = 1 - smoothstep(nearRatio, farRatio, ratio);
  const gone = 1 - smoothstep(goneFrom, goneTo, ratio);
  const budget = units * mix(farShare, 1, zoomIn) * gone;
  return mix(budget, Math.min(budget, insideMax), clamp(inside, 0, 1));
}

/** The relations' alpha at rest, before their own length fade: quieter the more there are on screen. */
export function relationAlpha(onScreen: number, spacing: number): number {
  const { alphaK, alphaMin, alphaMax, farSpacing, nearSpacing, farAlpha } = config.relations;
  const density = clamp(alphaK / Math.sqrt(Math.max(1, onScreen)), alphaMin, alphaMax);
  return density * mix(farAlpha, 1, smoothstep(farSpacing, nearSpacing, spacing));
}

/** A relation's own fade by its length on screen: long lines across the picture are quieter. */
export function relationLengthFade(length: number): number {
  const { short, long, longAlpha } = config.relations;
  return mix(1, longAlpha, smoothstep(short, long, length));
}

/** The strength of a note's name at this spacing: hubs are named first, every name fades in. */
export function noteNameStrength(degree: number, spacing: number): number {
  const { noteFrom, noteSpan, degreeBoost } = config.labels;
  const from = noteFrom / (1 + degreeBoost * Math.sqrt(Math.max(0, degree)));
  return smoothstep(from, from * noteSpan, spacing);
}

/** An area's name: strong while the area is small on screen, gone once it fills the view. */
export function areaNameStrength(radius: number, shortSide: number): number {
  const share = radius / Math.max(1, shortSide);
  return 1 - smoothstep(config.labels.areaFrom, config.labels.areaTo, share);
}

/** A topic's name: in once its notes spread apart on screen, out once it outgrows the view. */
export function clusterNameStrength(radius: number, shortSide: number): number {
  const { clusterIn, clusterFull, clusterOutFrom, clusterOutTo } = config.labels;
  const share = radius / Math.max(1, shortSide);
  return (
    smoothstep(clusterIn, clusterFull, radius) *
    (1 - smoothstep(clusterOutFrom, clusterOutTo, share))
  );
}

/**
 * The globe's depth cue, 0 at the ball's front and 1 a diameter further, from a mark's depth (its
 * distance along the view), the ball's middle depth and its radius. The front never lies behind the
 * camera: from inside the ball the cue runs from the eye over a diameter of what lies ahead.
 */
export function depthFar(depth: number, middle: number, radius: number): number {
  if (radius <= 0) return 0;
  const front = Math.max(middle - radius, 0);
  return smoothstep(front, front + 2 * radius, depth);
}

/**
 * A globe cloud's weight (`glowVertex`): larger for more notes (√, within bounds), at the notes'
 * mean emphasis, fogged toward `farShare` on the ball's far side (`far` 0..1), and faint while the
 * eye is inside it (`away`: the eye's distance from its middle in sigmas).
 */
export function glowWeight(notes: number, strength: number, far: number, away: number): number {
  const g = config.glow;
  const [lo, hi] = g.weightRange;
  return (
    clamp(Math.sqrt(Math.max(0, notes) / g.weightNotes), lo, hi) *
    clamp(strength, 0, 1) *
    mix(1, g.farShare, clamp(far, 0, 1)) *
    mix(g.insideShare, 1, smoothstep(g.insideFrom, g.insideTo, away))
  );
}

/** How whole a note is at this depth from the camera, in the globe (the shaders' nearOf). */
export function nearFade(depth: number, linkDistance: number, globe: number): number {
  const whole = smoothstep(
    config.notes.nearFrom * linkDistance,
    config.notes.nearTo * linkDistance,
    depth
  );
  return mix(1, whole, globe);
}

/** The share a name keeps at a depth: whole in front, `behindShare` behind the ball's middle. */
export function depthNameShare(far: number): number {
  return mix(1, config.labels.behindShare, smoothstep(0.35, 0.65, far));
}

/**
 * The gain of an additive layer (halos, glows) by how much of the screen it covers: whole while it
 * covers up to `knee`, then falling as 1/√coverage, so a dense library glows without washing out
 * to white. Continuous at the knee.
 */
export function coverageGain(coverage: number, knee: number): number {
  return coverage <= knee ? 1 : Math.sqrt(knee / coverage);
}

/**
 * The ramo the person sees most of (the globe's "inside" status, `LivingStatus.nearArea`): the one
 * with the largest weight of visible notes (each weighted by its nearness), the one shown before
 * kept unless another outweighs it by `hysteresis`; null when no note is in view (the caller then
 * falls back to the nearest ramo's middle).
 */
export function dominantArea(
  weights: ArrayLike<number>,
  previous: number | null,
  hysteresis: number = config.labels.nearAreaHysteresis
): number | null {
  let best: number | null = null;
  let most = 0;
  for (let a = 0; a < weights.length; a += 1)
    if (weights[a]! > most) [best, most] = [a, weights[a]!];
  if (best === null) return null;
  if (previous !== null && previous !== best && previous >= 0 && previous < weights.length) {
    const kept = weights[previous]!;
    if (kept > 0 && most < kept * hysteresis) return previous;
  }
  return best;
}

/**
 * The share of the globe's first-show turn done at `t` (0..1) of its time: an ease-out whose speed
 * falls to 0 at the end (the idle turn's own speed is added to it), so the ball settles into its
 * slow turn without a jolt.
 */
export function showTurnAngle(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}
