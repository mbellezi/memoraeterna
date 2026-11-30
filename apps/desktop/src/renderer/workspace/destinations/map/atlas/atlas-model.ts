// The Atlas lens's own arithmetic (F7): the read's map coordinates as a world the camera flies over,
// the relief as land with a shore, what lies under a point, and the colours of the land. Pure: no
// DOM and no WebGL, so the tests need neither.
import type {
  TopicsAtlas,
  TopicsAtlasNote,
  TopicsAtlasTopic
} from "../../../../../shared/ipc-topics-atlas";

/** The map's square is drawn `worldSide` units wide, centred on the origin; map y runs along world z. */
export const worldSide = 1000;
/** The highest land, in world units (0.15 of the map's side: enough to read as relief when tilted). */
export const reliefHeight = 150;
/** Land with no note near it still stands this share of the full height above the sea. */
const landBase = 0.07;
/** The shore: the land rises from the sea over this share of the map's side. */
const shoreShare = 0.055;

export type Rgb = readonly [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t
];

export function rgbToHex(colour: Rgb): string {
  const byte = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${byte(colour[0])}${byte(colour[1])}${byte(colour[2])}`;
}

export interface AtlasWorld {
  /** World units per map unit. */
  scale: number;
  /** The map point at the world's origin. */
  centre: readonly [number, number];
  /** The coast's radius in world units (the map's outline is a near circle). */
  coast: number;
  grid: number;
  /** Land heights in world units on `grid` × `grid` points over the world's square, row-major (z rows). */
  heights: Float32Array;
}

export const toWorld = (world: AtlasWorld, x: number, y: number): [number, number] => [
  (x - world.centre[0]) * world.scale,
  (y - world.centre[1]) * world.scale
];

export const toMap = (world: AtlasWorld, wx: number, wz: number): [number, number] => [
  wx / world.scale + world.centre[0],
  wz / world.scale + world.centre[1]
];

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

function blur(source: Float32Array, size: number, radius: number): Float32Array {
  const pass = (from: Float32Array, stepX: number, stepY: number) => {
    const out = new Float32Array(from.length);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        let sum = 0;
        let count = 0;
        for (let k = -radius; k <= radius; k += 1) {
          const px = x + k * stepX;
          const py = y + k * stepY;
          if (px < 0 || py < 0 || px >= size || py >= size) continue;
          sum += from[py * size + px]!;
          count += 1;
        }
        out[y * size + x] = sum / count;
      }
    }
    return out;
  };
  return pass(pass(source, 1, 0), 0, 1);
}

const quantile = (sorted: readonly number[], q: number) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;

/**
 * The world of a read: the relief as land, at two scales. The read's field (the mean density of
 * the notes around a point, a broad shape) is stretched between its own low and high, so a tight
 * topic stands clear of a loose one; on it each note raises a hill of its own, as high as the note
 * is close to its siblings, so a cluster of notes that say the same thing builds a ridge. Every
 * point inside the coast stands on a low base (a small library would otherwise be islets in the
 * sea), and the land comes out of the sea over a shore.
 */
export function buildWorld(atlas: TopicsAtlas): AtlasWorld {
  const [minX, minY, side] = atlas.frame;
  const scale = worldSide / side;
  const centre: [number, number] = [minX + side / 2, minY + side / 2];
  let coast = 0;
  const vertices = atlas.outline.length / 2;
  for (let i = 0; i < atlas.outline.length; i += 2)
    coast += Math.hypot(atlas.outline[i]! - centre[0], atlas.outline[i + 1]! - centre[1]);
  coast = vertices > 0 ? (coast / vertices) * scale : worldSide / 2;
  const size = atlas.relief.size;
  const cell = worldSide / size;
  const radial = (index: number) => {
    const wx = ((index % size) + 0.5) * cell - worldSide / 2;
    const wz = (Math.floor(index / size) + 0.5) * cell - worldSide / 2;
    return coast - Math.hypot(wx, wz);
  };
  // The broad shape, stretched between the 10th and the 95th centile of the land that has one.
  const known: number[] = [];
  for (let i = 0; i < size * size; i += 1) {
    const value = atlas.relief.heights[i] ?? 0;
    if (value > 0 && radial(i) > 0) known.push(value);
  }
  known.sort((x, y) => x - y);
  const low = quantile(known, 0.1);
  const high = Math.max(low + 1e-6, quantile(known, 0.95));
  const broad = new Float32Array(size * size);
  for (let i = 0; i < broad.length; i += 1) {
    const value = atlas.relief.heights[i] ?? 0;
    if (value > 0 && radial(i) > 0)
      broad[i] = Math.min(1, Math.max(0, (value - low) / (high - low))) ** 1.4;
  }
  // Each note's own hill: as wide as the notes are apart, never narrower than the grid can draw.
  const spacing = Math.sqrt((Math.PI * coast * coast) / Math.max(1, atlas.notes.length));
  const sigma = Math.max(1.6 * cell, 0.6 * spacing);
  const reach = Math.ceil((2.5 * sigma) / cell);
  const hills = new Float32Array(size * size);
  for (const note of atlas.notes) {
    const wx = (note.x - centre[0]) * scale + worldSide / 2;
    const wz = (note.y - centre[1]) * scale + worldSide / 2;
    const cx = Math.floor(wx / cell);
    const cz = Math.floor(wz / cell);
    for (let gz = Math.max(0, cz - reach); gz <= Math.min(size - 1, cz + reach); gz += 1) {
      for (let gx = Math.max(0, cx - reach); gx <= Math.min(size - 1, cx + reach); gx += 1) {
        const dx = (gx + 0.5) * cell - wx;
        const dz = (gz + 0.5) * cell - wz;
        hills[gz * size + gx]! +=
          note.density ** 3 * Math.exp(-(dx * dx + dz * dz) / (2 * sigma * sigma));
      }
    }
  }
  const top = Math.max(
    1e-6,
    quantile(
      [...hills].filter((v) => v > 0).sort((x, y) => x - y),
      0.99
    )
  );
  const raw = new Float32Array(size * size);
  for (let i = 0; i < raw.length; i += 1) {
    if (radial(i) <= 0) continue;
    const hill = Math.min(1, hills[i]! / top);
    raw[i] = landBase + (1 - landBase) * (0.5 * broad[i]! + 0.5 * hill * (0.35 + 0.65 * broad[i]!));
  }
  const smooth = blur(blur(raw, size, 1), size, 1);
  const shore = shoreShare * worldSide;
  const heights = new Float32Array(size * size);
  for (let i = 0; i < heights.length; i += 1)
    heights[i] = reliefHeight * smooth[i]! * smoothstep(0, shore, radial(i));
  return { scale, centre, coast, grid: size, heights };
}

/** The land's height at a world point (bilinear between the grid's points), 0 outside the square. */
export function heightAt(world: AtlasWorld, wx: number, wz: number): number {
  const cell = worldSide / world.grid;
  const gx = (wx + worldSide / 2) / cell - 0.5;
  const gz = (wz + worldSide / 2) / cell - 0.5;
  if (gx < -0.5 || gz < -0.5 || gx > world.grid - 0.5 || gz > world.grid - 0.5) return 0;
  const x0 = Math.min(world.grid - 1, Math.max(0, Math.floor(gx)));
  const z0 = Math.min(world.grid - 1, Math.max(0, Math.floor(gz)));
  const x1 = Math.min(world.grid - 1, x0 + 1);
  const z1 = Math.min(world.grid - 1, z0 + 1);
  const tx = Math.min(1, Math.max(0, gx - x0));
  const tz = Math.min(1, Math.max(0, gz - z0));
  const at = (x: number, z: number) => world.heights[z * world.grid + x]!;
  return (
    (at(x0, z0) * (1 - tx) + at(x1, z0) * tx) * (1 - tz) +
    (at(x0, z1) * (1 - tx) + at(x1, z1) * tx) * tz
  );
}

function inside(polygon: readonly number[], x: number, y: number): boolean {
  let within = false;
  for (let i = 0, j = polygon.length - 2; i < polygon.length; j = i, i += 2) {
    const xi = polygon[i]!;
    const yi = polygon[i + 1]!;
    const xj = polygon[j]!;
    const yj = polygon[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

export interface AtlasIndex {
  byId: ReadonlyMap<string, TopicsAtlasTopic>;
  notes: ReadonlyMap<string, TopicsAtlasNote>;
  areas: readonly TopicsAtlasTopic[];
  children: ReadonlyMap<string, readonly TopicsAtlasTopic[]>;
  /** The deepest territory that holds a map point; null in the sea. */
  topicAt(x: number, y: number): TopicsAtlasTopic | null;
  /** The note nearest to a map point within `reach` map units; null when none is that near. */
  noteNear(x: number, y: number, reach: number): TopicsAtlasNote | null;
}

export function buildIndex(atlas: TopicsAtlas): AtlasIndex {
  const byId = new Map(atlas.topics.map((topic) => [topic.id, topic]));
  const children = new Map<string, TopicsAtlasTopic[]>();
  const areas: TopicsAtlasTopic[] = [];
  for (const topic of atlas.topics) {
    if (topic.parentId === null) areas.push(topic);
    else children.set(topic.parentId, [...(children.get(topic.parentId) ?? []), topic]);
  }
  const boxes = new Map<string, [number, number, number, number]>();
  for (const topic of atlas.topics) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < topic.polygon.length; i += 2) {
      minX = Math.min(minX, topic.polygon[i]!);
      maxX = Math.max(maxX, topic.polygon[i]!);
      minY = Math.min(minY, topic.polygon[i + 1]!);
      maxY = Math.max(maxY, topic.polygon[i + 1]!);
    }
    boxes.set(topic.id, [minX, minY, maxX, maxY]);
  }
  const holds = (topic: TopicsAtlasTopic, x: number, y: number) => {
    const box = boxes.get(topic.id)!;
    return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && inside(topic.polygon, x, y);
  };
  // Notes in a grid of buckets about as many as there are notes, so a hover reads a few cells.
  const [minX, minY, side] = atlas.frame;
  const cells = Math.max(1, Math.min(256, Math.round(Math.sqrt(atlas.notes.length))));
  const buckets = new Map<number, TopicsAtlasNote[]>();
  const cellOf = (value: number, min: number) =>
    Math.min(cells - 1, Math.max(0, Math.floor(((value - min) / side) * cells)));
  for (const note of atlas.notes) {
    const key = cellOf(note.y, minY) * cells + cellOf(note.x, minX);
    const list = buckets.get(key);
    if (list) list.push(note);
    else buckets.set(key, [note]);
  }
  return {
    byId,
    notes: new Map(atlas.notes.map((note) => [note.id, note])),
    areas,
    children,
    topicAt(x, y) {
      let found: TopicsAtlasTopic | null = null;
      let level: readonly TopicsAtlasTopic[] = areas;
      for (;;) {
        const hit = level.find((topic) => holds(topic, x, y));
        if (!hit) return found;
        found = hit;
        level = children.get(hit.id) ?? [];
      }
    },
    noteNear(x, y, reach) {
      const span = Math.ceil((reach / side) * cells);
      const cx = cellOf(x, minX);
      const cy = cellOf(y, minY);
      let best: TopicsAtlasNote | null = null;
      let bestDistance = reach;
      for (let gy = Math.max(0, cy - span); gy <= Math.min(cells - 1, cy + span); gy += 1) {
        for (let gx = Math.max(0, cx - span); gx <= Math.min(cells - 1, cx + span); gx += 1) {
          for (const note of buckets.get(gy * cells + gx) ?? []) {
            const distance = Math.hypot(note.x - x, note.y - y);
            if (distance <= bestDistance) {
              best = note;
              bestDistance = distance;
            }
          }
        }
      }
      return best;
    }
  };
}

export interface AtlasInks {
  /** The page's ground: the sea. */
  canvas: Rgb;
  label: Rgb;
  accent: Rgb;
  /** `--graph-topic-1..6`: each hue's tint. */
  tint: readonly Rgb[];
  /** `--graph-topic-1..6-ink`: the same hue at mark strength. */
  ink: readonly Rgb[];
  /** `--stance-*`: the hue of each relation kind, for the arcs of a selection. */
  stance: Readonly<Record<string, Rgb>>;
  /** `--text-secondary`: an arc that carries no kind (a topic's neighbour). */
  quiet: Rgb;
}

/**
 * The land of a territory: its area's hue (the tint lifted toward its ink, so it reads as a colour
 * under the light), and inside an area each child a step lighter or darker than its siblings, never
 * another hue (the area is the colour; `docs/spikes/map3d-f6.md` §2.2 step 7).
 */
export function landColour(inks: AtlasInks, areaHue: number, depth: number, order: number): Rgb {
  const base = mix(
    inks.tint[areaHue % inks.tint.length]!,
    inks.ink[areaHue % inks.ink.length]!,
    0.42
  );
  if (depth <= 1) return base;
  const step = ((order % 5) - 2) * 0.055;
  return step >= 0 ? mix(base, inks.label, step) : mix(base, inks.canvas, -step);
}

/** A note's dot: its area's ink, a little toward the text colour so it stands on its own land. */
export const noteColour = (inks: AtlasInks, areaHue: number): Rgb =>
  mix(inks.ink[areaHue % inks.ink.length]!, inks.label, 0.55);

export interface LabelBox {
  id: string;
  /** Screen position of the label's centre, CSS px. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The mark the name stands beside (its screen point and the gap to keep): it may take another side. */
  beside?: { x: number; y: number; gap: number };
}

/**
 * Which names are drawn, and where: in the order given (the caller's priority), each one that overlaps none
 * already drawn, with `gap` px between boxes, inside the view.
 */
export function placeLabels(
  boxes: readonly LabelBox[],
  view: { width: number; height: number },
  gap = 6
): Map<string, LabelBox> {
  const shown: LabelBox[] = [];
  const placed = new Map<string, LabelBox>();
  const fits = (box: LabelBox) => {
    const left = box.x - box.width / 2;
    const top = box.y - box.height / 2;
    if (left < 0 || top < 0 || left + box.width > view.width || top + box.height > view.height)
      return false;
    return !shown.some(
      (other) =>
        Math.abs(other.x - box.x) < (other.width + box.width) / 2 + gap &&
        Math.abs(other.y - box.y) < (other.height + box.height) / 2 + gap
    );
  };
  for (const box of boxes) {
    // A name beside a mark may stand on its other sides when its own is taken: left, above, below.
    const mark = box.beside;
    const tries: LabelBox[] = mark
      ? [
          box,
          { ...box, x: mark.x - mark.gap - box.width / 2 },
          { ...box, x: mark.x, y: mark.y - mark.gap - box.height / 2 },
          { ...box, x: mark.x, y: mark.y + mark.gap + box.height / 2 }
        ]
      : [box];
    const place = tries.find(fits);
    if (!place) continue;
    shown.push(place);
    placed.set(box.id, place);
  }
  return placed;
}
