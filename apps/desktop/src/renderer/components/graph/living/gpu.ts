import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  FloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  HalfFloatType,
  LinearFilter,
  MaxEquation,
  Mesh,
  NearestFilter,
  NormalBlending,
  OneFactor,
  Points,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type IUniform,
  type WebGLRenderer
} from "three";

import { stances } from "../../../lib/relation-stance";
import type { GraphPalette } from "../graph-tokens";
import { drawnInk } from "./area-colours";
import { noteBase } from "./lod";
import type { LivingModel } from "./model";
import { livingSceneConfig as config } from "./scene-config";
import {
  arrowFragment,
  arrowVertex,
  bundleFragment,
  bundleVertex,
  glowCompositeFragment,
  glowFragment,
  glowVertex,
  haloFragment,
  noteFragment,
  noteVertex,
  relationFragment,
  relationVertex,
  ringFragment,
  ringVertex,
  territoryCompositeFragment,
  territoryCompositeVertex,
  territoryFragment,
  territoryVertex
} from "./shaders";

/**
 * The living graph's GPU objects, built once per library and never rebuilt: a theme change writes
 * uniforms and blend modes, a selection writes per-mark strengths, a frame writes the positions
 * texture. Every geometry is sized at build for every note and relation, so three's cached instance
 * counts (`_maxInstanceCount`) never cut a draw short.
 */

export type Rgb = [number, number, number];

export function hexRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** Relative luminance (WCAG) of an sRGB colour: the canvas tells a dark theme from a light one. */
export function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export interface LivingGpu {
  scene: Scene;
  texture: DataTexture;
  textureData: Float32Array;
  uniforms: Record<string, IUniform>;
  /** The note order drawn: back to front in the globe. */
  order: Uint32Array;
  orderAttribute: BufferAttribute;
  pinned: Float32Array;
  pinnedAttribute: BufferAttribute;
  relationState: Float32Array;
  relationStateAttribute: InstancedBufferAttribute;
  /** Per relation: how far the chosen note's line has grown out of it (1 whole). */
  grow: Float32Array;
  growAttribute: InstancedBufferAttribute;
  ringIndex: BufferAttribute;
  ringBase: BufferAttribute;
  /** Per note: how far a spotlight holds it (eased 0..1): a little larger, with a thin ring. */
  spot: Float32Array;
  spotAttribute: BufferAttribute;
  /**
   * The globe's clouds (`glowVertex`), one per topic and one per ramo (`glowCount` of them, topics
   * first): written each frame by the scene, then `glowsChanged()`.
   */
  glow: {
    centre: Float32Array;
    radius: Float32Array;
    colour: Float32Array;
    weight: Float32Array;
  };
  glowCount: number;
  glowsChanged(): void;
  /**
   * The bridges between ramos at the overview, one arc per linked pair (`bundleCount` of them):
   * ends in CSS px (y down), colours (sRGB 0..1), width (px), dashed (1) or not, alpha; written
   * each frame by the scene, then `bundlesChanged()`.
   */
  bundle: {
    from: Float32Array;
    to: Float32Array;
    colourA: Float32Array;
    colourB: Float32Array;
    width: Float32Array;
    dash: Float32Array;
    alpha: Float32Array;
  };
  bundleCount: number;
  bundlesChanged(): void;
  /** An area's colour as its territory and cloud draw it (sRGB 0..1), or the neutral one for -1. */
  areaRgb(area: number): Rgb;
  halos: Points;
  /** Writes the theme's colours; `areaColours` is `livingAreaColours`' answer. True when dark. */
  setPalette(palette: GraphPalette, areaColours: readonly string[]): boolean;
  /** The territories' field follows the drawing buffer's size (device px). */
  setSize(width: number, height: number): void;
  /**
   * Draws the frame: the territories' field into its target, then the scene. `emphasis`: some
   * notes are receded, so the field's strength is summed too (a second pass, skipped otherwise).
   */
  render(renderer: WebGLRenderer, camera: Camera, emphasis: boolean): void;
  /** Which notes make no territory (1: a stray, far from its ramo). */
  setTerritory(stray: Uint8Array): void;
  /** The relations' width at rest (px) and whether arrowheads are drawn. */
  setRelationStyle(width: number, arrows: boolean): void;
  dispose(): void;
}

const textureWidth = (count: number) => Math.max(1, Math.min(2048, count));

/** The colours arrive with the palette (`setPalette`): nothing here depends on the theme. */
export function createGpu(model: LivingModel): LivingGpu {
  const n = model.nodes;
  const m = model.edges;
  const width = textureWidth(n);
  const height = Math.max(1, Math.ceil(n / width));
  const textureData = new Float32Array(width * height * 4);
  const texture = new DataTexture(textureData, width, height, RGBAFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.needsUpdate = true;

  const uniforms: Record<string, IUniform> = {
    uPositions: { value: texture },
    uTextureWidth: { value: width },
    uPixelRatio: { value: 1 },
    uNoteScale: { value: 1 },
    uGlobe: { value: 0 },
    uTargetDepth: { value: 1 },
    uBall: { value: new Vector2(0, 0) },
    uNear: { value: new Vector2(0, 0) },
    uViewport: { value: new Vector2(1, 1) },
    uStances: { value: new Float32Array(stances.length * 3) },
    uCanvas: { value: new Float32Array(3) },
    uLabel: { value: new Float32Array(3) },
    uAccent: { value: new Float32Array(3) },
    uDark: { value: 1 },
    uMinRadius: { value: config.notes.minRadius },
    uDensity: { value: 1 },
    uInside: { value: 0 },
    uChosen: { value: -1 },
    uRestLight: { value: new Float32Array(3) },
    uSplat: { value: 1 },
    uFieldScale: { value: config.territory.resolution },
    uWash: { value: 0 },
    uContour: { value: 0 },
    uAlpha: { value: 0.2 },
    uCrossFloor: { value: 0 },
    uCrossShow: { value: 1 },
    uTexel: { value: new Vector2(1, 1) },
    uBlur: { value: 1 },
    uGlowGain: { value: 0 },
    uLimb: { value: 0 },
    uBallScreen: { value: new Float32Array(3) },
    uHaloGain: { value: config.notes.haloStrength },
    uRingAlpha: { value: 0 }
  };
  const disposables: { dispose(): void }[] = [texture];
  const material = (
    vertexShader: string,
    fragmentShader: string,
    own: Record<string, IUniform> = {}
  ) => {
    const made = new ShaderMaterial({
      uniforms: { ...uniforms, ...own },
      vertexShader,
      fragmentShader,
      transparent: true,
      // A quad's winding turns with its relation's direction on screen: never cull it.
      side: DoubleSide,
      depthTest: false,
      depthWrite: false
    });
    disposables.push(made);
    return made;
  };
  const scene = new Scene();

  // Notes: one geometry, drawn twice (the dark theme's halo, then the discs), in `order`.
  const notes = new BufferGeometry();
  disposables.push(notes);
  const index = new Float32Array(n);
  const base = new Float32Array(n);
  // Each note's colour: its area's (`livingAreaColours`), written with the palette.
  const colour = new Float32Array(n * 3);
  const colourAttribute = new BufferAttribute(colour, 3);
  for (let i = 0; i < n; i += 1) {
    index[i] = i;
    base[i] = noteBase(model.degree[i]!);
  }
  const pinned = new Float32Array(n);
  const pinnedAttribute = new BufferAttribute(pinned, 1);
  const spot = new Float32Array(n);
  const spotAttribute = new BufferAttribute(spot, 1);
  notes.setAttribute("position", new BufferAttribute(new Float32Array(n * 3), 3));
  notes.setAttribute("aIndex", new BufferAttribute(index, 1));
  notes.setAttribute("aBase", new BufferAttribute(base, 1));
  notes.setAttribute("aColour", colourAttribute);
  notes.setAttribute("aPinned", pinnedAttribute);
  notes.setAttribute("aSpot", spotAttribute);
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i += 1) order[i] = i;
  const orderAttribute = new BufferAttribute(order, 1);
  notes.setIndex(orderAttribute);
  const halos = new Points(notes, material(noteVertex, haloFragment, { uHalo: { value: 1 } }));
  const discs = new Points(notes, material(noteVertex, noteFragment, { uHalo: { value: 0 } }));

  // Relations: one quad per relation, its ends read from the positions texture.
  const quad = (geometry: InstancedBufferGeometry, corners: number[], indices: number[]) => {
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array((corners.length / 2) * 3), 3)
    );
    geometry.setAttribute("aCorner", new BufferAttribute(new Float32Array(corners), 2));
    geometry.setIndex(indices);
    geometry.instanceCount = m;
    disposables.push(geometry);
    return geometry;
  };
  const ends = new Float32Array(m * 2);
  const colourA = new Float32Array(m * 3);
  const colourB = new Float32Array(m * 3);
  const colourAAttribute = new InstancedBufferAttribute(colourA, 3);
  const colourBAttribute = new InstancedBufferAttribute(colourB, 3);
  const bases = new Float32Array(m * 2);
  const style = new Float32Array(m * 3);
  // A relation between two ramos bows to the side their order gives (+ from the lower area's end).
  const curve = new Float32Array(m);
  for (let e = 0; e < m; e += 1) {
    const areaA = model.nodeArea[model.edgeA[e]!]!;
    const areaB = model.nodeArea[model.edgeB[e]!]!;
    curve[e] = areaA === areaB ? 0 : areaA < areaB ? config.relations.bow : -config.relations.bow;
  }
  for (let e = 0; e < m; e += 1) {
    const a = model.edgeA[e]!;
    const b = model.edgeB[e]!;
    ends[2 * e] = a;
    ends[2 * e + 1] = b;
    bases[2 * e] = base[a]!;
    bases[2 * e + 1] = base[b]!;
    style[3 * e] = model.edgeKind[e]!;
    style[3 * e + 1] = model.edgeSuggested[e]!;
    style[3 * e + 2] = model.edgeArrow[e]!;
  }
  const relationState = new Float32Array(m * 2);
  const relationStateAttribute = new InstancedBufferAttribute(relationState, 2);
  const grow = new Float32Array(m).fill(1);
  const growAttribute = new InstancedBufferAttribute(grow, 1);
  const shared = {
    aGrow: growAttribute,
    aEnds: new InstancedBufferAttribute(ends, 2),
    aColourA: colourAAttribute,
    aColourB: colourBAttribute,
    aBases: new InstancedBufferAttribute(bases, 2),
    aStyle: new InstancedBufferAttribute(style, 3),
    aState: relationStateAttribute,
    aCurve: new InstancedBufferAttribute(curve, 1)
  };
  const relationGeometry = quad(
    new InstancedBufferGeometry(),
    [0, -1, 0, 1, 1, -1, 1, 1],
    [0, 1, 2, 2, 1, 3]
  );
  const arrowGeometry = quad(new InstancedBufferGeometry(), [0, 0, 1, -1, 1, 1], [0, 1, 2]);
  // The bridges between ramos at rest: a strip of `bowSegments` pieces, so each can bow.
  const segments = config.relations.bowSegments;
  const stripCorners: number[] = [];
  const stripIndices: number[] = [];
  for (let k = 0; k <= segments; k += 1) stripCorners.push(k / segments, -1, k / segments, 1);
  for (let k = 0; k < segments; k += 1)
    stripIndices.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 2, 2 * k + 1, 2 * k + 3);
  const stripGeometry = quad(new InstancedBufferGeometry(), stripCorners, stripIndices);
  for (const [name, attribute] of Object.entries(shared)) {
    relationGeometry.setAttribute(name, attribute);
    arrowGeometry.setAttribute(name, attribute);
  }
  // The strip is instanced over the bridges alone (its own copy of their attributes; their state
  // is copied from the relations' whenever that changes), so the many relations inside a ramo cost
  // it nothing.
  const bridgeEdges = Uint32Array.from(
    Array.from({ length: m }, (_, e) => e).filter((e) => curve[e] !== 0)
  );
  const k = bridgeEdges.length;
  const subset = (source: Float32Array, size: number) => {
    const out = new Float32Array(Math.max(1, k) * size);
    bridgeEdges.forEach((e, j) => out.set(source.subarray(e * size, e * size + size), j * size));
    return out;
  };
  const bridgeColourA = new InstancedBufferAttribute(new Float32Array(Math.max(1, k) * 3), 3);
  const bridgeColourB = new InstancedBufferAttribute(new Float32Array(Math.max(1, k) * 3), 3);
  const bridgeState = new InstancedBufferAttribute(new Float32Array(Math.max(1, k) * 2), 2);
  const bridgeAttributes = {
    aGrow: new InstancedBufferAttribute(new Float32Array(Math.max(1, k)).fill(1), 1),
    aEnds: new InstancedBufferAttribute(subset(ends, 2), 2),
    aColourA: bridgeColourA,
    aColourB: bridgeColourB,
    aBases: new InstancedBufferAttribute(subset(bases, 2), 2),
    aStyle: new InstancedBufferAttribute(subset(style, 3), 3),
    aState: bridgeState,
    aCurve: new InstancedBufferAttribute(subset(curve, 1), 1)
  };
  for (const [name, attribute] of Object.entries(bridgeAttributes))
    stripGeometry.setAttribute(name, attribute);
  stripGeometry.instanceCount = k;
  let bridgeStateVersion = -1;
  const syncBridges = () => {
    if (relationStateAttribute.version === bridgeStateVersion) return;
    bridgeStateVersion = relationStateAttribute.version;
    const into = bridgeState.array as Float32Array;
    for (let j = 0; j < k; j += 1) {
      into[2 * j] = relationState[2 * bridgeEdges[j]!]!;
      into[2 * j + 1] = relationState[2 * bridgeEdges[j]! + 1]!;
    }
    bridgeState.needsUpdate = true;
  };
  const restUniforms = () => ({
    uHot: { value: 0 },
    uWidth: { value: config.relations.width }
  });
  const relations = new Mesh(
    relationGeometry,
    material(relationVertex, relationFragment, { ...restUniforms(), uCurved: { value: 0 } })
  );
  const bridges = new Mesh(
    stripGeometry,
    material(relationVertex, relationFragment, { ...restUniforms(), uCurved: { value: 1 } })
  );
  const hot = new Mesh(
    relationGeometry,
    material(relationVertex, relationFragment, {
      uHot: { value: 1 },
      uWidth: { value: config.relations.hotWidth },
      uCurved: { value: 0 }
    })
  );
  const arrows = new Mesh(arrowGeometry, material(arrowVertex, arrowFragment));

  // The chosen note's ring: one point.
  const ringGeometry = new BufferGeometry();
  disposables.push(ringGeometry);
  const ringIndex = new BufferAttribute(new Float32Array(1), 1);
  const ringBase = new BufferAttribute(new Float32Array(1), 1);
  ringGeometry.setAttribute("position", new BufferAttribute(new Float32Array(3), 3));
  ringGeometry.setAttribute("aIndex", ringIndex);
  ringGeometry.setAttribute("aBase", ringBase);
  const ring = new Points(ringGeometry, material(ringVertex, ringFragment));

  // The ramos' territories: every note a splat into a small target (`territoryVertex`), then one
  // full-screen pass lays the field over the canvas.
  const fieldScene = new Scene();
  const fieldOptions = {
    depthBuffer: false,
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter
  } as const;
  const fieldTarget = new WebGLRenderTarget(1, 1, fieldOptions);
  const strengthTarget = new WebGLRenderTarget(1, 1, fieldOptions);
  disposables.push(fieldTarget, strengthTarget);
  const additive = (made: ShaderMaterial) => {
    made.blending = CustomBlending;
    made.blendEquation = AddEquation;
    made.blendSrc = OneFactor;
    made.blendDst = OneFactor;
    made.blendSrcAlpha = OneFactor;
    made.blendDstAlpha = OneFactor;
    return made;
  };
  const splatMaterial = additive(
    material(territoryVertex, territoryFragment, { uStrengthPass: { value: 0 } })
  );
  const strengthMaterial = additive(
    material(territoryVertex, territoryFragment, { uStrengthPass: { value: 1 } })
  );
  const splats = new Points(notes, splatMaterial);
  splats.frustumCulled = false;
  splats.visible = n > 0;
  // The splats colour by area as the token gives it (the field's hue), not as the disc is inked.
  const fieldColour = new Float32Array(n * 3);
  const fieldColourAttribute = new BufferAttribute(fieldColour, 3);
  const splatGeometry = new BufferGeometry();
  disposables.push(splatGeometry);
  splatGeometry.setAttribute("position", notes.getAttribute("position"));
  splatGeometry.setAttribute("aIndex", notes.getAttribute("aIndex"));
  splatGeometry.setAttribute("aColour", fieldColourAttribute);
  // 0 for a stray (far from its ramo): no territory of its own (`setTerritory`).
  const territoryWeight = new Float32Array(n).fill(1);
  const territoryAttribute = new BufferAttribute(territoryWeight, 1);
  splatGeometry.setAttribute("aTerritory", territoryAttribute);
  // Only a note with a place makes territory: one without (its ramo -1) is a lone dot in the
  // neutral ink outside the map's body, never a grey patch of its own.
  const placedNotes: number[] = [];
  for (let i = 0; i < n; i += 1) if (model.nodeArea[i]! >= 0) placedNotes.push(i);
  if (placedNotes.length < n)
    splatGeometry.setIndex(new BufferAttribute(Uint32Array.from(placedNotes), 1));
  splats.visible = placedNotes.length > 0;
  splats.geometry = splatGeometry;
  fieldScene.add(splats);
  const compositeGeometry = new BufferGeometry();
  disposables.push(compositeGeometry);
  compositeGeometry.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
  compositeGeometry.setAttribute(
    "aCorner",
    new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2)
  );
  const composite = new Mesh(
    compositeGeometry,
    material(territoryCompositeVertex, territoryCompositeFragment, {
      uField: { value: fieldTarget.texture },
      uStrength: { value: strengthTarget.texture },
      uUseStrength: { value: 0 }
    })
  );

  // The globe's clouds: one instanced quad per topic and per ramo, summed into their own target.
  const glowMax = model.clusterArea.length + model.areaSize.length;
  const glow = {
    centre: new Float32Array(Math.max(1, glowMax) * 3),
    radius: new Float32Array(Math.max(1, glowMax)),
    colour: new Float32Array(Math.max(1, glowMax) * 3),
    weight: new Float32Array(Math.max(1, glowMax))
  };
  const glowAttributes = {
    aCentre: new InstancedBufferAttribute(glow.centre, 3),
    aRadius: new InstancedBufferAttribute(glow.radius, 1),
    aGlowColour: new InstancedBufferAttribute(glow.colour, 3),
    aWeight: new InstancedBufferAttribute(glow.weight, 1)
  };
  const glowGeometry = new InstancedBufferGeometry();
  disposables.push(glowGeometry);
  glowGeometry.setAttribute("position", new BufferAttribute(new Float32Array(12), 3));
  glowGeometry.setAttribute(
    "aCorner",
    new BufferAttribute(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2)
  );
  glowGeometry.setIndex([0, 1, 2, 2, 1, 3]);
  for (const [name, attribute] of Object.entries(glowAttributes))
    glowGeometry.setAttribute(name, attribute);
  glowGeometry.instanceCount = glowMax;
  const glowScene = new Scene();
  // Two sums of the clouds: their hue weighted by weight² (the strongest under a pixel leads), and
  // their summed weight with its peak (alpha max-blended): where several overlap evenly the peak is
  // a small share of the sum, and the composite thins the fog there instead of mixing mud.
  const hueMaterial = additive(material(glowVertex, glowFragment, { uGlowPass: { value: 0 } }));
  const peakMaterial = additive(material(glowVertex, glowFragment, { uGlowPass: { value: 1 } }));
  peakMaterial.blendEquationAlpha = MaxEquation;
  const clouds = new Mesh(glowGeometry, hueMaterial);
  clouds.frustumCulled = false;
  glowScene.add(clouds);
  const glowTarget = new WebGLRenderTarget(1, 1, fieldOptions);
  const glowPeakTarget = new WebGLRenderTarget(1, 1, fieldOptions);
  disposables.push(glowTarget, glowPeakTarget);
  const glowComposite = new Mesh(
    compositeGeometry,
    material(territoryCompositeVertex, glowCompositeFragment, {
      uGlow: { value: glowTarget.texture },
      uGlowPeak: { value: glowPeakTarget.texture }
    })
  );
  let glowCount = 0;

  // The bridges between ramos at the overview (`bundles.ts`): one bowed arc per linked pair, its
  // ends and colours written each frame by the scene in screen space.
  const bundleMax = Math.max(1, (model.areaSize.length * (model.areaSize.length - 1)) / 2);
  const bundle = {
    from: new Float32Array(bundleMax * 2),
    to: new Float32Array(bundleMax * 2),
    colourA: new Float32Array(bundleMax * 3),
    colourB: new Float32Array(bundleMax * 3),
    width: new Float32Array(bundleMax),
    dash: new Float32Array(bundleMax),
    alpha: new Float32Array(bundleMax)
  };
  const bundleAttributes = {
    aFrom: new InstancedBufferAttribute(bundle.from, 2),
    aTo: new InstancedBufferAttribute(bundle.to, 2),
    aColourA: new InstancedBufferAttribute(bundle.colourA, 3),
    aColourB: new InstancedBufferAttribute(bundle.colourB, 3),
    aWidth: new InstancedBufferAttribute(bundle.width, 1),
    aDash: new InstancedBufferAttribute(bundle.dash, 1),
    aAlpha: new InstancedBufferAttribute(bundle.alpha, 1)
  };
  const bundleSegments = config.bundles.segments;
  const bundleCorners: number[] = [];
  const bundleIndices: number[] = [];
  for (let k = 0; k <= bundleSegments; k += 1)
    bundleCorners.push(k / bundleSegments, -1, k / bundleSegments, 1);
  for (let k = 0; k < bundleSegments; k += 1)
    bundleIndices.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 2, 2 * k + 1, 2 * k + 3);
  const bundleGeometry = quad(new InstancedBufferGeometry(), bundleCorners, bundleIndices);
  for (const [name, attribute] of Object.entries(bundleAttributes))
    bundleGeometry.setAttribute(name, attribute);
  bundleGeometry.instanceCount = 0;
  const bundles = new Mesh(bundleGeometry, material(bundleVertex, bundleFragment));
  let bundleCount = 0;

  const layers = [
    composite,
    glowComposite,
    relations,
    bridges,
    bundles,
    hot,
    arrows,
    halos,
    discs,
    ring
  ];
  layers.forEach((layer, rank) => {
    layer.frustumCulled = false;
    layer.renderOrder = rank;
    scene.add(layer);
  });
  relations.visible = hot.visible = arrows.visible = m > 0;
  bridges.visible = k > 0;
  discs.visible = halos.visible = n > 0;

  const setPalette = (palette: GraphPalette, areaColours: readonly string[]): boolean => {
    const canvas = hexRgb(palette.canvas);
    const dark = luminance(canvas) < 0.2;
    const neutral = hexRgb(palette.noteDot);
    const areaRgb = areaColours.map(hexRgb);
    const of = (area: number) => (area >= 0 ? (areaRgb[area] ?? neutral) : neutral);
    areaRgbOf = of;
    // The dark theme lifts the token ink in the shader; the light one inks it on the CPU (≈ 40 % L).
    const inkRgb = areaColours.map((value) =>
      hexRgb(dark ? value : drawnInk(value, palette, false))
    );
    const neutralInk = hexRgb(dark ? palette.noteDot : drawnInk(palette.noteDot, palette, false));
    const inkOf = (area: number) => (area >= 0 ? (inkRgb[area] ?? neutralInk) : neutralInk);
    for (let i = 0; i < n; i += 1) {
      colour.set(inkOf(model.nodeArea[i]!), i * 3);
      fieldColour.set(of(model.nodeArea[i]!), i * 3);
    }
    fieldColourAttribute.needsUpdate = true;
    for (let e = 0; e < m; e += 1) {
      colourA.set(of(model.nodeArea[model.edgeA[e]!]!), e * 3);
      colourB.set(of(model.nodeArea[model.edgeB[e]!]!), e * 3);
    }
    colourAttribute.needsUpdate = true;
    colourAAttribute.needsUpdate = true;
    colourBAttribute.needsUpdate = true;
    (bridgeColourA.array as Float32Array).set(subset(colourA, 3));
    (bridgeColourB.array as Float32Array).set(subset(colourB, 3));
    bridgeColourA.needsUpdate = true;
    bridgeColourB.needsUpdate = true;
    stances.forEach((stance, k) =>
      (uniforms.uStances!.value as Float32Array).set(hexRgb(palette.stance[stance]), k * 3)
    );
    (uniforms.uCanvas!.value as Float32Array).set(canvas);
    (uniforms.uLabel!.value as Float32Array).set(hexRgb(palette.label));
    (uniforms.uAccent!.value as Float32Array).set(hexRgb(palette.accent));
    (uniforms.uRestLight!.value as Float32Array).set(hexRgb(palette.edge));
    uniforms.uDark!.value = dark ? 1 : 0;
    uniforms.uMinRadius!.value = dark ? config.notes.minRadius : config.notes.lightMinRadius;
    // The territories and the relations lay over what is under them (normal blending, in
    // both themes): where many pile up they tend to their own colours, never to white. The dark
    // theme's halos keep the brightest one under each pixel (max blending): every dot shines, a
    // crowd never washes out.
    for (const layer of [composite, glowComposite, relations, bridges, bundles])
      (layer.material as ShaderMaterial).blending = NormalBlending;
    const haloMaterial = halos.material as ShaderMaterial;
    haloMaterial.blending = CustomBlending;
    haloMaterial.blendEquation = MaxEquation;
    haloMaterial.blendEquationAlpha = MaxEquation;
    haloMaterial.blendSrc = OneFactor;
    haloMaterial.blendDst = OneFactor;
    haloMaterial.blendSrcAlpha = OneFactor;
    haloMaterial.blendDstAlpha = OneFactor;
    halos.visible = dark && n > 0;
    return dark;
  };

  let areaRgbOf = (area: number): Rgb => {
    void area;
    return [0.5, 0.5, 0.5];
  };
  let fieldWidth = 1;
  let fieldHeight = 1;
  const setSize = (width: number, height: number) => {
    const scale = config.territory.resolution;
    const w = Math.max(1, Math.ceil(width * scale));
    const h = Math.max(1, Math.ceil(height * scale));
    if (w === fieldWidth && h === fieldHeight) return;
    fieldWidth = w;
    fieldHeight = h;
    fieldTarget.setSize(w, h);
    strengthTarget.setSize(w, h);
    uniforms.uFieldScale!.value = w / Math.max(1, width);
    (uniforms.uTexel!.value as Vector2).set(1 / w, 1 / h);
    const gs = config.glow.resolution;
    glowTarget.setSize(Math.max(1, Math.ceil(width * gs)), Math.max(1, Math.ceil(height * gs)));
    glowPeakTarget.setSize(Math.max(1, Math.ceil(width * gs)), Math.max(1, Math.ceil(height * gs)));
  };
  const clearColour = new Color();
  const render = (renderer: WebGLRenderer, camera: Camera, emphasis: boolean) => {
    syncBridges();
    bundleGeometry.instanceCount = bundleCount;
    bundles.visible = bundleCount > 0;
    (composite.material as ShaderMaterial).uniforms.uUseStrength!.value = emphasis ? 1 : 0;
    const wash = uniforms.uWash!.value as number;
    composite.visible = wash > 0.001 && n > 0;
    glowComposite.visible = (uniforms.uGlowGain!.value as number) > 0.001 && glowCount > 0;
    if (composite.visible || glowComposite.visible) {
      renderer.getClearColor(clearColour);
      const clearAlpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      if (glowComposite.visible) {
        glowGeometry.instanceCount = glowCount;
        renderer.setRenderTarget(glowTarget);
        renderer.clear(true, false, false);
        clouds.material = hueMaterial;
        renderer.render(glowScene, camera);
        renderer.setRenderTarget(glowPeakTarget);
        renderer.clear(true, false, false);
        clouds.material = peakMaterial;
        renderer.render(glowScene, camera);
      }
      renderer.setRenderTarget(fieldTarget);
      renderer.clear(true, false, false);
      splats.material = splatMaterial;
      if (composite.visible) renderer.render(fieldScene, camera);
      if (emphasis && composite.visible) {
        renderer.setRenderTarget(strengthTarget);
        renderer.clear(true, false, false);
        splats.material = strengthMaterial;
        renderer.render(fieldScene, camera);
      }
      renderer.setRenderTarget(null);
      renderer.setClearColor(clearColour, clearAlpha);
    }
    renderer.render(scene, camera);
  };

  return {
    scene,
    texture,
    textureData,
    uniforms,
    order,
    orderAttribute,
    pinned,
    pinnedAttribute,
    relationState,
    relationStateAttribute,
    ringIndex,
    ringBase,
    spot,
    spotAttribute,
    glow,
    get glowCount() {
      return glowCount;
    },
    set glowCount(value: number) {
      glowCount = Math.max(0, Math.min(glowMax, value));
    },
    bundle,
    get bundleCount() {
      return bundleCount;
    },
    set bundleCount(value: number) {
      bundleCount = Math.max(0, Math.min(bundleMax, value));
    },
    bundlesChanged() {
      for (const attribute of Object.values(bundleAttributes)) attribute.needsUpdate = true;
    },
    glowsChanged() {
      for (const attribute of Object.values(glowAttributes)) attribute.needsUpdate = true;
    },
    areaRgb: (area: number) => areaRgbOf(area),
    halos,
    grow,
    growAttribute,
    setPalette,
    setSize,
    render,
    setTerritory(stray) {
      for (let i = 0; i < n; i += 1) territoryWeight[i] = stray[i] ? 0 : 1;
      territoryAttribute.needsUpdate = true;
    },
    setRelationStyle(width, showArrows) {
      (relations.material as ShaderMaterial).uniforms.uWidth!.value = width;
      (bridges.material as ShaderMaterial).uniforms.uWidth!.value = width;
      arrows.visible = showArrows && m > 0;
    },
    dispose() {
      for (const item of disposables) item.dispose();
    }
  };
}
