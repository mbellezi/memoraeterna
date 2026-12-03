// The Atlas lens's WebGL scene (F7; three.js): the land as a lit height mesh painted with the
// territories, borders draped on it, one dot per note, and a map-like camera (drag moves, the wheel
// zooms, Shift + drag turns and tilts). "Plano" and "Relevo" are the same geography: the relief only
// rises and the camera tilts. Frames are drawn on demand, never in an idle loop, and everything is
// released on `dispose` (rules/frontend.md, Visualizations).
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Spherical,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer
} from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import type { TopicsAtlas, TopicsAtlasTopic } from "../../../../../shared/ipc-topics-atlas";
import {
  heightAt,
  landColour,
  mix,
  noteColour,
  reliefHeight,
  rgbToHex,
  toMap,
  toWorld,
  worldSide,
  type AtlasIndex,
  type AtlasInks,
  type AtlasWorld,
  type Rgb
} from "./atlas-model";

export type AtlasMode = "flat" | "relief";

export interface AtlasView {
  /** World units one CSS pixel covers at the point the camera looks at. */
  unitsPerPixel: number;
  /** 0 flat, 1 risen. */
  rise: number;
}

/** An arc between two map points, in one colour. */
export interface AtlasLink {
  from: readonly [number, number];
  to: readonly [number, number];
  colour: Rgb;
}

export interface AtlasScene {
  setMode(mode: AtlasMode, animate: boolean): void;
  /** Flies to a territory, or to the whole map for null. */
  flyTo(topic: TopicsAtlasTopic | null, animate: boolean): void;
  zoomBy(factor: number): void;
  /** Moves the view by a share of what it shows: (1, 0) a whole view to the right. */
  panBy(right: number, down: number): void;
  /** Flies to a map point, seen from `span` map units across (the tilt and the turn kept). */
  flyToPoint(x: number, y: number, span: number, animate: boolean): void;
  /** The territory drawn with the accent outline; null for none. */
  outline(topic: TopicsAtlasTopic | null): void;
  /** The arcs drawn over the land (a chosen note's relations, a chosen topic's neighbours). */
  links(list: readonly AtlasLink[], animate: boolean): void;
  /**
   * The note whose dot is under a pointer position (CSS px inside the canvas), as its place in the
   * read's `notes`; null when no dot is within `reach` px of its edge. Read on the screen, where the
   * dots are drawn, so a note on a slope or far from the camera is as easy to point at as any other.
   */
  noteAt(px: number, py: number, reach: number): number | null;
  /** A map point on the land as CSS px inside the canvas; null when it is behind the camera. */
  project(x: number, y: number): { x: number; y: number } | null;
  /** The map point under a pointer position (CSS px inside the canvas); null in the sky. */
  pick(px: number, py: number): { x: number; y: number } | null;
  view(): AtlasView;
  /** Called after every frame whose camera or rise differs from the frame before. */
  onView(listener: () => void): void;
  dispose(): void;
}

const fieldOfView = 30;
const tilt = (50 * Math.PI) / 180;
const maxTilt = (64 * Math.PI) / 180;
const textureSize = 2048;
/** Draped marks stand this far above the land so the depth test never ties. */
const lift = 1.4;
const flatRise = 0.001;

const colourOf = (rgb: Rgb) => new Color().setRGB(rgb[0], rgb[1], rgb[2], SRGBColorSpace);
const ease = (t: number) => t * t * (3 - 2 * t);

function paintLand(atlas: TopicsAtlas, world: AtlasWorld, inks: AtlasInks): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = textureSize;
  const context = canvas.getContext("2d")!;
  const k = textureSize / worldSide;
  const trace = (polygon: readonly number[]) => {
    context.beginPath();
    for (let i = 0; i < polygon.length; i += 2) {
      const [wx, wz] = toWorld(world, polygon[i]!, polygon[i + 1]!);
      const px = (wx + worldSide / 2) * k;
      const py = (wz + worldSide / 2) * k;
      if (i === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.closePath();
  };
  const hues = new Map(atlas.topics.filter((t) => t.depth === 1).map((t) => [t.id, t.hue]));
  const order = new Map<string, number>();
  const seen = new Map<string | null, number>();
  for (const topic of atlas.topics) {
    const rank = seen.get(topic.parentId) ?? 0;
    order.set(topic.id, rank);
    seen.set(topic.parentId, rank + 1);
  }
  // Parents first, so a child paints over its part of its parent's land.
  for (const topic of [...atlas.topics].sort((a, b) => a.depth - b.depth)) {
    trace(topic.polygon);
    context.fillStyle = rgbToHex(
      landColour(inks, hues.get(topic.areaId) ?? topic.hue, topic.depth, order.get(topic.id) ?? 0)
    );
    context.fill();
    // A hairline of the same colour closes the seams between neighbours' fills.
    context.strokeStyle = context.fillStyle;
    context.lineWidth = 1.5;
    context.stroke();
  }
  return canvas;
}

function terrainGeometry(world: AtlasWorld): BufferGeometry {
  const n = world.grid;
  const cell = worldSide / n;
  const position = new Float32Array(n * n * 3);
  const normal = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const colour = new Float32Array(n * n * 3);
  const at = (x: number, z: number) =>
    world.heights[Math.min(n - 1, Math.max(0, z)) * n + Math.min(n - 1, Math.max(0, x))]!;
  for (let z = 0; z < n; z += 1) {
    for (let x = 0; x < n; x += 1) {
      const i = z * n + x;
      position[i * 3] = (x + 0.5) * cell - worldSide / 2;
      position[i * 3 + 1] = at(x, z);
      position[i * 3 + 2] = (z + 0.5) * cell - worldSide / 2;
      const dx = (at(x + 1, z) - at(x - 1, z)) / (2 * cell);
      const dz = (at(x, z + 1) - at(x, z - 1)) / (2 * cell);
      const length = Math.hypot(dx, 1, dz);
      normal[i * 3] = -dx / length;
      normal[i * 3 + 1] = 1 / length;
      normal[i * 3 + 2] = -dz / length;
      uv[i * 2] = (x + 0.5) / n;
      uv[i * 2 + 1] = (z + 0.5) / n;
      // Higher land is lighter (the height repeated in lightness, §2.2 step 5).
      colour.fill(0.74 + 0.6 * (at(x, z) / reliefHeight), i * 3, i * 3 + 3);
    }
  }
  const index = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let z = 0; z < n - 1; z += 1) {
    for (let x = 0; x < n - 1; x += 1) {
      const a = z * n + x;
      index[k++] = a;
      index[k++] = a + n;
      index[k++] = a + 1;
      index[k++] = a + 1;
      index[k++] = a + n;
      index[k++] = a + n + 1;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setAttribute("color", new BufferAttribute(colour, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

/** A closed polygon as line segments that follow the land, one piece every `step` world units. */
function drape(world: AtlasWorld, polygon: readonly number[], step: number, into: number[]): void {
  const count = polygon.length / 2;
  for (let i = 0; i < count; i += 1) {
    const [ax, az] = toWorld(world, polygon[2 * i]!, polygon[2 * i + 1]!);
    const j = (i + 1) % count;
    const [bx, bz] = toWorld(world, polygon[2 * j]!, polygon[2 * j + 1]!);
    const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let s = 0; s < pieces; s += 1) {
      const x0 = ax + ((bx - ax) * s) / pieces;
      const z0 = az + ((bz - az) * s) / pieces;
      const x1 = ax + ((bx - ax) * (s + 1)) / pieces;
      const z1 = az + ((bz - az) * (s + 1)) / pieces;
      into.push(x0, heightAt(world, x0, z0), z0, x1, heightAt(world, x1, z1), z1);
    }
  }
}

/** The pieces an arc is drawn in. */
const arcPieces = 28;
const contourStep = 9;
const contourFragment = `
  if (vLandHeight > uContourStep * 0.6) {
    float level = vLandHeight / uContourStep;
    float width = fwidth(level);
    float line = 1.0 - min(abs(fract(level - 0.5) - 0.5) / max(width, 1e-4), 1.0);
    float fifth = 1.0 - step(0.5, mod(floor(level + 0.5), 5.0));
    float strength = mix(0.1, 0.24, fifth) * (1.0 - smoothstep(0.3, 0.7, width));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uContourInk, line * strength);
  }`;

/** A note's dot is this many px wide at one world unit from the camera (clamped by the shader). */
const noteSize = 2600;

const notesVertex = `
  uniform float uSize;
  uniform float uPixelRatio;
  attribute vec3 aColour;
  attribute float aNew;
  varying vec3 vColour;
  varying float vNew;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float size = clamp(uSize / -mv.z, 2.2, 7.5);
    vColour = aColour;
    vNew = aNew;
    gl_PointSize = (aNew > 0.5 ? size * 2.6 : size) * uPixelRatio;
    gl_Position = projectionMatrix * mv;
  }`;

// A note is a disc; a new one is a larger disc in the accent colour, rimmed in the page's ground so
// it stands on any land. Nothing is blended: what is outside the mark is discarded.
const notesFragment = `
  uniform vec3 uAccent;
  uniform vec3 uGround;
  varying vec3 vColour;
  varying float vNew;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    if (vNew > 0.5) {
      if (r > 1.0) discard;
      gl_FragColor = vec4(r > 0.68 ? uGround : uAccent, 1.0);
    } else {
      if (r > 1.0) discard;
      gl_FragColor = vec4(vColour, 1.0);
    }
    #include <colorspace_fragment>
  }`;

export function createAtlasScene(input: {
  canvas: HTMLCanvasElement;
  atlas: TopicsAtlas;
  world: AtlasWorld;
  index: AtlasIndex;
  inks: AtlasInks;
  mode: AtlasMode;
  reducedMotion: boolean;
}): AtlasScene {
  const { canvas, atlas, world, inks, reducedMotion } = input;
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance"
  });
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(colourOf(inks.canvas), 1);

  const scene = new Scene();
  const camera = new PerspectiveCamera(fieldOfView, 1, 5, 20_000);
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // The light of a shaded relief map: from the upper left, with a sky that fills the shadows.
  scene.add(new HemisphereLight(colourOf([1, 1, 1]), colourOf(inks.canvas), 1.0));
  const sun = new DirectionalLight(colourOf([1, 1, 1]), 3.4);
  sun.position.set(-0.72, 0.46, -0.52);
  scene.add(sun);

  const land = new Group();
  const marks = new Group();
  marks.position.y = lift;
  scene.add(land, marks);

  const texture = keep(new CanvasTexture(paintLand(atlas, world, inks)));
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const terrainMaterial = keep(
    new MeshStandardMaterial({
      map: texture,
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      // The sea is not drawn: what the texture leaves unpainted is cut out, with smooth edges.
      alphaTest: 0.5,
      alphaToCoverage: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1
    })
  );
  // Contour lines every `contourStep` of height, each fifth a little stronger: drawn in the
  // fragment, so they are crisp at any zoom, and they stay when the land lies flat.
  terrainMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uContourStep = { value: contourStep };
    shader.uniforms.uContourInk = { value: new Vector3(...inks.label) };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vLandHeight;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLandHeight = position.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vLandHeight;\nuniform float uContourStep;\nuniform vec3 uContourInk;"
      )
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>\n${contourFragment}`
      );
  };
  const terrain = new Mesh(keep(terrainGeometry(world)), terrainMaterial);
  terrain.frustumCulled = false;
  land.add(terrain);

  // Borders: the areas' in a heavier line, their topics' in hairlines, deeper ones only from near.
  const size = new Vector2(1, 1);
  const areaSegments: number[] = [];
  const topicSegments: number[] = [];
  const deepSegments: number[] = [];
  for (const topic of atlas.topics)
    drape(
      world,
      topic.polygon,
      6,
      topic.depth === 1 ? areaSegments : topic.depth === 2 ? topicSegments : deepSegments
    );
  const coastSegments: number[] = [];
  drape(world, atlas.outline, 6, coastSegments);
  const fat = (segments: number[], colour: Rgb, width: number) => {
    const geometry = keep(new LineSegmentsGeometry());
    geometry.setPositions(segments);
    const material = keep(new LineMaterial({ color: colourOf(colour), linewidth: width }));
    material.resolution = size;
    const line = new LineSegments2(geometry, material);
    line.frustumCulled = false;
    marks.add(line);
    return { line, geometry, material };
  };
  const thin = (segments: number[], colour: Rgb) => {
    const geometry = keep(new BufferGeometry());
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(segments), 3));
    const line = new LineSegments(
      geometry,
      keep(new LineBasicMaterial({ color: colourOf(colour) }))
    );
    line.frustumCulled = false;
    marks.add(line);
    return line;
  };
  const deepLines = thin(deepSegments, mix(inks.canvas, inks.label, 0.34));
  thin(topicSegments, mix(inks.canvas, inks.label, 0.5));
  fat(areaSegments, mix(inks.canvas, inks.label, 0.86), 1.8);
  fat(coastSegments, mix(inks.canvas, inks.label, 0.62), 1.4);
  // The sea: three fading lines around the coast, as a printed map lines its waters.
  [
    [1.035, 0.2],
    [1.085, 0.13],
    [1.15, 0.07]
  ].forEach(([grow, strength]) => {
    const ring: number[] = [];
    const count = atlas.outline.length / 2;
    for (let i = 0; i < count; i += 1) {
      const j = (i + 1) % count;
      const [ax, az] = toWorld(world, atlas.outline[2 * i]!, atlas.outline[2 * i + 1]!);
      const [bx, bz] = toWorld(world, atlas.outline[2 * j]!, atlas.outline[2 * j + 1]!);
      ring.push(ax * grow!, 0, az * grow!, bx * grow!, 0, bz * grow!);
    }
    const line = thin(ring, mix(inks.canvas, inks.label, strength!));
    marks.remove(line);
    scene.add(line);
  });
  /**
   * A line whose segments change with the selection gets a new geometry each time, the old one
   * disposed: three keeps an instanced geometry's first instance count (`_maxInstanceCount`) until
   * the geometry is disposed, so a longer list set on the same one later was cut short (the arcs of
   * a second note stopped in the air, F7 2026-12-03).
   */
  const refill = (line: LineSegments2, positions: number[], colours?: number[]) => {
    const old = line.geometry;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);
    if (colours) geometry.setColors(colours);
    line.geometry = geometry;
    old.dispose();
    return geometry;
  };
  const chosen = fat([0, 0, 0, 0, 0, 0], inks.accent, 2.6);
  chosen.line.visible = false;
  chosen.line.renderOrder = 3;
  // The arcs of the selection: each its own colour, above everything draped on the land.
  const arcGeometry = new LineSegmentsGeometry();
  arcGeometry.setPositions([0, 0, 0, 0, 0, 0]);
  arcGeometry.setColors([0, 0, 0, 0, 0, 0]);
  const arcMaterial = keep(new LineMaterial({ vertexColors: true, linewidth: 2.2 }));
  arcMaterial.resolution = size;
  const arcs = new LineSegments2(arcGeometry, arcMaterial);
  arcs.frustumCulled = false;
  arcs.visible = false;
  arcs.renderOrder = 4;
  marks.add(arcs);

  // Notes: one draw call.
  const hues = new Map(atlas.topics.filter((t) => t.depth === 1).map((t) => [t.id, t.hue]));
  const count = atlas.notes.length;
  const notePosition = new Float32Array(count * 3);
  const noteColours = new Float32Array(count * 3);
  const noteNew = new Float32Array(count);
  atlas.notes.forEach((note, i) => {
    const [wx, wz] = toWorld(world, note.x, note.y);
    notePosition.set([wx, heightAt(world, wx, wz), wz], i * 3);
    const topic = input.index.byId.get(note.topicId);
    const colour = colourOf(noteColour(inks, topic ? (hues.get(topic.areaId) ?? topic.hue) : 0));
    noteColours.set([colour.r, colour.g, colour.b], i * 3);
    noteNew[i] = note.isNew ? 1 : 0;
  });
  const notesGeometry = keep(new BufferGeometry());
  notesGeometry.setAttribute("position", new BufferAttribute(notePosition, 3));
  notesGeometry.setAttribute("aColour", new BufferAttribute(noteColours, 3));
  notesGeometry.setAttribute("aNew", new BufferAttribute(noteNew, 1));
  const notesMaterial = keep(
    new ShaderMaterial({
      uniforms: {
        uSize: { value: noteSize },
        uPixelRatio: { value: pixelRatio },
        uAccent: { value: colourOf(inks.accent) },
        uGround: { value: colourOf(inks.canvas) }
      },
      vertexShader: notesVertex,
      fragmentShader: notesFragment
    })
  );
  const notes = new Points(notesGeometry, notesMaterial);
  notes.frustumCulled = false;
  notes.renderOrder = 2;
  marks.add(notes);

  const controls = new MapControls(camera, canvas);
  controls.enableDamping = !reducedMotion;
  controls.dampingFactor = 0.14;
  controls.screenSpacePanning = false;
  controls.zoomToCursor = true;
  controls.rotateSpeed = 0.5;
  controls.minDistance = 60;

  let rise = input.mode === "relief" ? 1 : flatRise;
  let listener: (() => void) | null = null;
  let frame = 0;
  let disposed = false;
  let settle = 0;
  let tween: { from: number; step: (t: number) => void; duration: number } | null = null;
  let lastKey = "";
  // The arcs of a new selection are drawn out from the chosen end, all together.
  let growth: { from: number; duration: number; arcs: number } | null = null;

  // The distance from which the whole map fits: by its width, and by its height, which a tilted
  // view shows shorter.
  const fitDistance = (tilted = rise > flatRise) => {
    const half = Math.tan((fieldOfView * Math.PI) / 360);
    const byHeight = (world.coast * (tilted ? 1.0 : 1.1)) / half;
    const byWidth = (world.coast * 1.08) / (half * camera.aspect);
    return Math.max(byHeight, byWidth);
  };
  const applyRise = () => {
    land.scale.y = rise;
    marks.scale.y = rise;
  };
  const limits = (mode: AtlasMode) => {
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = mode === "relief" ? maxTilt : 0;
    controls.maxDistance = fitDistance(false) * 1.5;
  };
  const place = (target: Vector3, spherical: Spherical) => {
    controls.target.copy(target);
    camera.position.setFromSpherical(spherical).add(target);
    camera.lookAt(target);
  };
  const readSpherical = () =>
    new Spherical().setFromVector3(camera.position.clone().sub(controls.target));

  const draw = (now: number) => {
    frame = 0;
    if (disposed) return;
    if (tween) {
      const t = tween.duration === 0 ? 1 : Math.min(1, (now - tween.from) / tween.duration);
      tween.step(ease(t));
      if (t >= 1) tween = null;
    } else if (controls.update()) settle = 12;
    if (growth) {
      const t = Math.min(1, (now - growth.from) / growth.duration);
      // Fast at first, slowing as the arcs arrive.
      const shown = Math.ceil((1 - (1 - t) ** 3) * arcPieces);
      arcs.geometry.instanceCount = t >= 1 ? Infinity : shown * growth.arcs;
      if (t >= 1) growth = null;
    }
    renderer.render(scene, camera);
    const key = `${camera.position.toArray().join(",")}|${controls.target.toArray().join(",")}|${rise}`;
    if (key !== lastKey) {
      lastKey = key;
      const units = view().unitsPerPixel;
      deepLines.visible = units < 1.1;
      listener?.();
    }
    if (tween || growth || settle > 0) {
      settle = Math.max(0, settle - 1);
      request();
    }
  };
  const request = () => {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  };
  const view = (): AtlasView => {
    const distance = camera.position.distanceTo(controls.target);
    const height = canvas.clientHeight || 1;
    return {
      unitsPerPixel: (2 * distance * Math.tan((fieldOfView * Math.PI) / 360)) / height,
      rise: rise <= flatRise ? 0 : rise
    };
  };
  const animate = (duration: number, step: (t: number) => void) => {
    tween = { from: performance.now(), duration: reducedMotion ? 0 : duration, step };
    request();
  };

  const resize = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    size.set(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    controls.maxDistance = fitDistance(false) * 1.5;
    request();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  controls.addEventListener("change", request);

  // The first view: the whole map.
  camera.aspect = (canvas.clientWidth || 1) / (canvas.clientHeight || 1);
  camera.updateProjectionMatrix();
  applyRise();
  limits(input.mode);
  place(
    new Vector3(0, 0, 0),
    new Spherical(fitDistance(input.mode === "relief"), input.mode === "relief" ? tilt : 0.0001, 0)
  );
  resize();

  const ray = new Vector3();
  const origin = new Vector3();
  const point = new Vector3();
  const projection = new Matrix4();
  return {
    setMode(mode, animated) {
      const from = readSpherical();
      const fromRise = rise;
      const toRise = mode === "relief" ? 1 : flatRise;
      const toPhi = mode === "relief" ? Math.max(from.phi, tilt) : 0.0001;
      const target = controls.target.clone();
      // A view of the whole map stays one: the tilted map is shorter, so it is seen from nearer.
      const whole =
        Math.abs(from.radius - fitDistance(fromRise > flatRise)) < 1 && target.length() < 1;
      const toRadius = whole ? fitDistance(mode === "relief") : from.radius;
      controls.minPolarAngle = 0;
      controls.maxPolarAngle = maxTilt;
      animate(animated ? 900 : 0, (t) => {
        rise = fromRise + (toRise - fromRise) * t;
        applyRise();
        place(
          target,
          new Spherical(
            from.radius + (toRadius - from.radius) * t,
            from.phi + (toPhi - from.phi) * t,
            from.theta
          )
        );
        if (t >= 1) limits(mode);
      });
    },
    flyTo(topic, animated) {
      const from = readSpherical();
      const start = controls.target.clone();
      let end = new Vector3(0, 0, 0);
      let distance = fitDistance();
      if (topic) {
        let radius = 0;
        const [cx, cz] = toWorld(world, topic.anchor[0], topic.anchor[1]);
        for (let i = 0; i < topic.polygon.length; i += 2) {
          const [wx, wz] = toWorld(world, topic.polygon[i]!, topic.polygon[i + 1]!);
          radius = Math.max(radius, Math.hypot(wx - cx, wz - cz));
        }
        end = new Vector3(cx, 0, cz);
        distance = Math.max(
          controls.minDistance,
          (radius * 1.5) / Math.tan((fieldOfView * Math.PI) / 360)
        );
        distance = Math.min(distance, fitDistance());
      }
      animate(animated ? 700 : 0, (t) => {
        place(
          start.clone().lerp(end, t),
          new Spherical(from.radius + (distance - from.radius) * t, from.phi, from.theta)
        );
      });
    },
    zoomBy(factor) {
      const from = readSpherical();
      const target = controls.target.clone();
      const to = Math.min(
        controls.maxDistance,
        Math.max(controls.minDistance, from.radius * factor)
      );
      animate(220, (t) => {
        place(target, new Spherical(from.radius + (to - from.radius) * t, from.phi, from.theta));
      });
    },
    panBy(right, down) {
      const from = readSpherical();
      const start = controls.target.clone();
      const span = view().unitsPerPixel * (canvas.clientHeight || 1);
      const forward = new Vector3(-Math.sin(from.theta), 0, -Math.cos(from.theta));
      const side = new Vector3(forward.z * -1, 0, forward.x);
      const end = start
        .clone()
        .addScaledVector(side, right * span)
        .addScaledVector(forward, -down * span);
      const limit = world.coast;
      if (end.length() > limit) end.setLength(limit);
      animate(180, (t) => place(start.clone().lerp(end, t), from));
    },
    flyToPoint(x, y, span, animated) {
      const from = readSpherical();
      const start = controls.target.clone();
      const [wx, wz] = toWorld(world, x, y);
      const end = new Vector3(wx, 0, wz);
      const distance = Math.min(
        fitDistance(),
        Math.max(
          controls.minDistance,
          (span * world.scale) / (2 * Math.tan((fieldOfView * Math.PI) / 360))
        )
      );
      animate(animated ? 700 : 0, (t) => {
        place(
          start.clone().lerp(end, t),
          new Spherical(from.radius + (distance - from.radius) * t, from.phi, from.theta)
        );
      });
    },
    links(list, animated) {
      arcs.visible = list.length > 0;
      growth = null;
      if (list.length > 0) {
        const positions: number[] = [];
        const colours: number[] = [];
        const arc = list.map((link) => {
          const [ax, az] = toWorld(world, link.from[0], link.from[1]);
          const [bx, bz] = toWorld(world, link.to[0], link.to[1]);
          const ay = heightAt(world, ax, az);
          const by = heightAt(world, bx, bz);
          // An arc rises with its length, so a long relation clears the hills between its ends.
          const rises = Math.min(170, 12 + 0.3 * Math.hypot(bx - ax, bz - az));
          return {
            colour: colourOf(link.colour),
            at: (t: number): [number, number, number] => [
              ax + (bx - ax) * t,
              ay + (by - ay) * t + rises * Math.sin(Math.PI * t),
              az + (bz - az) * t
            ]
          };
        });
        // Piece by piece across every arc, so drawing the first pieces grows them all together
        // from the chosen end.
        for (let i = 0; i < arcPieces; i += 1) {
          for (const { colour, at } of arc) {
            positions.push(...at(i / arcPieces), ...at((i + 1) / arcPieces));
            colours.push(colour.r, colour.g, colour.b, colour.r, colour.g, colour.b);
          }
        }
        refill(arcs, positions, colours).instanceCount = animated && !reducedMotion ? 0 : Infinity;
        if (animated && !reducedMotion)
          growth = { from: performance.now(), duration: 650, arcs: list.length };
      }
      request();
    },
    outline(topic) {
      chosen.line.visible = topic !== null;
      if (topic) {
        const segments: number[] = [];
        drape(world, topic.polygon, 4, segments);
        refill(chosen.line, segments);
      }
      request();
    },
    project(x, y) {
      const [wx, wz] = toWorld(world, x, y);
      const point = new Vector3(wx, heightAt(world, wx, wz) * rise + lift, wz).project(camera);
      if (point.z < -1 || point.z > 1) return null;
      return {
        x: ((point.x + 1) / 2) * canvas.clientWidth,
        y: ((1 - point.y) / 2) * canvas.clientHeight
      };
    },
    pick(px, py) {
      origin.setFromMatrixPosition(camera.matrixWorld);
      ray
        .set((px / canvas.clientWidth) * 2 - 1, 1 - (py / canvas.clientHeight) * 2, 0.5)
        .unproject(camera)
        .sub(origin)
        .normalize();
      if (ray.y >= -1e-6) return null;
      // The ray is walked from where it comes under the highest land down to the sea's level, a few
      // world units at a time; the first step that is under the land is refined by halving. So the
      // land read is the first the ray meets (a hill in front hides what is behind it).
      const over = (t: number) =>
        origin.y + ray.y * t - heightAt(world, origin.x + ray.x * t, origin.z + ray.z * t) * rise;
      const enter = Math.max(0, (reliefHeight * rise - origin.y) / ray.y);
      const leave = -origin.y / ray.y;
      let before = enter;
      let after = leave;
      for (let t = enter; t <= leave; t += 3) {
        if (over(t) <= 0) {
          after = t;
          break;
        }
        before = t;
      }
      for (let i = 0; i < 10; i += 1) {
        const middle = (before + after) / 2;
        if (over(middle) <= 0) after = middle;
        else before = middle;
      }
      const [x, y] = toMap(world, origin.x + ray.x * after, origin.z + ray.z * after);
      return { x, y };
    },
    noteAt(px, py, reach) {
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const eye = origin.setFromMatrixPosition(camera.matrixWorld);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      let best: number | null = null;
      let nearest = Infinity;
      for (let i = 0; i < count; i += 1) {
        const wx = notePosition[i * 3]!;
        const wy = lift + notePosition[i * 3 + 1]! * rise;
        const wz = notePosition[i * 3 + 2]!;
        point.set(wx, wy, wz).applyMatrix4(projection);
        if (point.z < -1 || point.z > 1) continue;
        const dx = ((point.x + 1) / 2) * width - px;
        const dy = ((1 - point.y) / 2) * height - py;
        // Out of reach of even the largest dot: most notes end here.
        if (Math.abs(dx) > reach + 12 || Math.abs(dy) > reach + 12) continue;
        // The dot's own radius on screen, as the shader sizes it.
        const far = Math.hypot(wx - eye.x, wy - eye.y, wz - eye.z);
        const size = Math.min(7.5, Math.max(2.2, noteSize / far)) * (noteNew[i] ? 2.6 : 1);
        const distance = Math.hypot(dx, dy) - size / 2;
        if (distance <= reach && distance < nearest) {
          nearest = distance;
          best = i;
        }
      }
      return best;
    },
    view,
    onView(next) {
      listener = next;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      controls.removeEventListener("change", request);
      controls.dispose();
      for (const item of disposables) item.dispose();
      // The selection's lines hold the geometry `refill` gave them last.
      arcs.geometry.dispose();
      chosen.line.geometry.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    }
  };
}
