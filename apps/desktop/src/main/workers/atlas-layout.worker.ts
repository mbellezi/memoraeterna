// The Atlas layout worker (F7): pure compute over a transferred matrix of unit rows. It runs the
// layout `map3d-atlas/v1` whole (territories, note positions) and its relief, and answers plain
// arrays. The grid is halved for the page (the mesh the lens draws needs no more).
import { fullLayout } from "../services/atlas/layout/atlas.js";
import type { VectorSource } from "../services/atlas/layout/centroids.js";
import { boundingBox, poleOfInaccessibility } from "../services/atlas/layout/geometry.js";
import { rankNormalise, reliefField, semanticDensity } from "../services/atlas/layout/relief.js";

export interface AtlasLayoutPayload {
  topics: { id: string; parentId: string | null; title: string }[];
  notes: { id: string; topicId: string }[];
  dim: number;
  vectorIds: string[];
  vectors: Float32Array;
}

export interface AtlasLayoutResult {
  frame: [number, number, number];
  outline: number[];
  topics: { id: string; polygon: number[]; anchor: [number, number]; reach: number }[];
  notes: { id: string; x: number; y: number; density: number }[];
  relief: { size: number; heights: number[] };
}

const round = (value: number) => Math.round(value * 1e6) / 1e6;

export function computeAtlasLayout(payload: AtlasLayoutPayload): AtlasLayoutResult {
  const { dim, vectors } = payload;
  const rows = new Map(payload.vectorIds.map((id, row) => [id, row]));
  const source: VectorSource = {
    dim,
    get: (noteId) => {
      const row = rows.get(noteId);
      return row === undefined ? undefined : vectors.subarray(row * dim, (row + 1) * dim);
    }
  };
  const { layout } = fullLayout(payload.topics, payload.notes, source);
  const density = rankNormalise(semanticDensity(layout, source));
  const field = reliefField(layout, density);
  const half = field.size / 2;
  const heights = new Array<number>(half * half);
  for (let y = 0; y < half; y += 1) {
    for (let x = 0; x < half; x += 1) {
      const at = (dx: number, dy: number) =>
        field.heights[(2 * y + dy) * field.size + 2 * x + dx] as number;
      heights[y * half + x] =
        Math.round(((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4) * 1e4) / 1e4;
    }
  }
  const root = layout.topics.get(layout.rootId)!;
  const [minX, minY, maxX, maxY] = boundingBox(root.polygon);
  const topics: AtlasLayoutResult["topics"] = [];
  for (const topic of layout.topics.values()) {
    if (topic.parentId === null || topic.polygon.length < 6) continue;
    const pole = poleOfInaccessibility(topic.polygon, 0.01);
    topics.push({
      id: topic.id,
      polygon: Array.from(topic.polygon, round),
      anchor: [round(pole.x), round(pole.y)],
      reach: round(pole.radius)
    });
  }
  const notes: AtlasLayoutResult["notes"] = [];
  for (const note of layout.notes.values()) {
    if (Number.isFinite(note.x) && Number.isFinite(note.y))
      notes.push({
        id: note.id,
        x: round(note.x),
        y: round(note.y),
        density: Math.round((density.get(note.id) ?? 0) * 1e3) / 1e3
      });
  }
  return {
    frame: [minX, minY, Math.max(maxX - minX, maxY - minY)],
    outline: Array.from(root.polygon, round),
    topics,
    notes,
    relief: { size: half, heights }
  };
}

export async function runAtlasLayout(
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return computeAtlasLayout(payload as unknown as AtlasLayoutPayload) as unknown as Record<
    string,
    unknown
  >;
}
