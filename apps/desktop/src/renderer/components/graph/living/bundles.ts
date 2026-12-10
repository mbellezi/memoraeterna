import { clamp, smoothstep } from "./lod";
import type { LivingModel } from "./model";
import { livingSceneConfig as config } from "./scene-config";

/**
 * The bridges between ramos at the overview (the owner's round 4 of 2026-12-10): one bundled arc
 * per pair of ramos that are linked, in place of their many single relations, which fade in (and
 * the bundle out) as the zoom passes from the overview to the middle distance. Pure: the scene
 * draws them (`gpu.ts`, `bundleVertex`).
 */
export interface BridgeBundle {
  /** The two ramos (indices into `areas`), `a < b`. */
  a: number;
  b: number;
  /** Relations drawn between them. */
  count: number;
  /** Every one of them a suggestion still waiting: the bundle is dashed. */
  suggestedOnly: boolean;
  /** Its width on screen (px): `clamp(√count, 1, 4)`. */
  width: number;
}

/** A bundle's width (px) for this many relations: √count within [1, 4]. */
export function bundleWidth(count: number): number {
  const [low, high] = config.bundles.width;
  return clamp(Math.sqrt(Math.max(0, count)), low, high);
}

/**
 * Every linked pair of ramos with its count, ordered by the pair (a, then b); `shown(edge)` says
 * whether a relation is drawn (the filter). Notes without a place make no bundle.
 */
export function bridgeBundles(
  model: Pick<LivingModel, "edges" | "edgeA" | "edgeB" | "edgeSuggested" | "nodeArea">,
  shown: (edge: number) => boolean
): BridgeBundle[] {
  const pairs = new Map<number, BridgeBundle>();
  const stride = 65536;
  for (let e = 0; e < model.edges; e += 1) {
    const x = model.nodeArea[model.edgeA[e]!]!;
    const y = model.nodeArea[model.edgeB[e]!]!;
    if (x < 0 || y < 0 || x === y || !shown(e)) continue;
    const a = Math.min(x, y);
    const b = Math.max(x, y);
    const key = a * stride + b;
    let bundle = pairs.get(key);
    if (!bundle) pairs.set(key, (bundle = { a, b, count: 0, suggestedOnly: true, width: 1 }));
    bundle.count += 1;
    if (!model.edgeSuggested[e]) bundle.suggestedOnly = false;
  }
  const list = [...pairs.values()].sort((p, q) => p.a - q.a || p.b - q.b);
  for (const bundle of list) bundle.width = bundleWidth(bundle.count);
  return list;
}

/**
 * How much of the single relations between ramos is drawn at a zoom (`ratio`: the camera's
 * distance over the fitted one): none at the overview (the bundles stand for them), all from the
 * middle distance in, continuous between; the bundles take the rest (1 − this).
 */
export function bridgeSingles(ratio: number): number {
  const [overview, middle] = config.bundles.crossFade;
  return smoothstep(overview, middle, ratio);
}
