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
  notes.setAttribute("position", new BufferAttribute(new Float32Array(n * 3), 3));
  notes.setAttribute("aIndex", new BufferAttribute(index, 1));
  notes.setAttribute("aBase", new BufferAttribute(base, 1));
  notes.setAttribute("aColour", colourAttribute);
  notes.setAttribute("aPinned", pinnedAttribute);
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
    aState: relationStateAttribute
  };
  const relationGeometry = quad(
    new InstancedBufferGeometry(),
    [0, -1, 0, 1, 1, -1, 1, 1],
    [0, 1, 2, 2, 1, 3]
  );
  const arrowGeometry = quad(new InstancedBufferGeometry(), [0, 0, 1, -1, 1, 1], [0, 1, 2]);
  for (const [name, attribute] of Object.entries(shared)) {
    relationGeometry.setAttribute(name, attribute);
    arrowGeometry.setAttribute(name, attribute);
  }
  const relations = new Mesh(
    relationGeometry,
    material(relationVertex, relationFragment, {
      uHot: { value: 0 },
      uWidth: { value: config.relations.width }
    })
  );
  const hot = new Mesh(
    relationGeometry,
    material(relationVertex, relationFragment, {
      uHot: { value: 1 },
      uWidth: { value: config.relations.hotWidth }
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

  const layers = [composite, relations, hot, arrows, halos, discs, ring];
  layers.forEach((layer, rank) => {
    layer.frustumCulled = false;
    layer.renderOrder = rank;
    scene.add(layer);
  });
  relations.visible = hot.visible = arrows.visible = m > 0;
  discs.visible = halos.visible = n > 0;

  const setPalette = (palette: GraphPalette, areaColours: readonly string[]): boolean => {
    const canvas = hexRgb(palette.canvas);
    const dark = luminance(canvas) < 0.2;
    const neutral = hexRgb(palette.noteDot);
    const areaRgb = areaColours.map(hexRgb);
    const of = (area: number) => (area >= 0 ? (areaRgb[area] ?? neutral) : neutral);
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
    for (const layer of [composite, relations])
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
  };
  const clearColour = new Color();
  const render = (renderer: WebGLRenderer, camera: Camera, emphasis: boolean) => {
    (composite.material as ShaderMaterial).uniforms.uUseStrength!.value = emphasis ? 1 : 0;
    const wash = uniforms.uWash!.value as number;
    composite.visible = wash > 0.001 && n > 0;
    if (composite.visible) {
      renderer.getClearColor(clearColour);
      const clearAlpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(fieldTarget);
      renderer.clear(true, false, false);
      splats.material = splatMaterial;
      renderer.render(fieldScene, camera);
      if (emphasis) {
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
    halos,
    grow,
    growAttribute,
    setPalette,
    setSize,
    render,
    setRelationStyle(width, showArrows) {
      (relations.material as ShaderMaterial).uniforms.uWidth!.value = width;
      arrows.visible = showArrows && m > 0;
    },
    dispose() {
      for (const item of disposables) item.dispose();
    }
  };
}
