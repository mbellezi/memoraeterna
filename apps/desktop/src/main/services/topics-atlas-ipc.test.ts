import { describe, expect, it } from "vitest";
import type { TopicAtlasRows } from "@app/db";

import { TopicsAtlasAnswerSchema } from "../../shared/ipc-topics-atlas";
import { computeAtlasLayout } from "../workers/atlas-layout.worker";
import { pointInPolygon } from "./atlas/layout/geometry";
import { assembleAtlas, createTopicsAtlasService } from "./topics-atlas-ipc";

// A synthetic tree: three areas, the first with two subtopics; every vector is drawn from a seeded
// generator around its topic's own direction, so the read is the same on every run.
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const dim = 16;

function rows(): TopicAtlasRows {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  };
  const topics: TopicAtlasRows["topics"] = [
    { id: uuid(1), parentId: null, title: null, hue: null },
    { id: uuid(2), parentId: uuid(1), title: "Memory", hue: 0 },
    { id: uuid(3), parentId: uuid(1), title: "Cooking", hue: 1 },
    { id: uuid(4), parentId: uuid(1), title: "Music", hue: 2 },
    { id: uuid(5), parentId: uuid(2), title: "Spaced repetition", hue: 1 },
    { id: uuid(6), parentId: uuid(2), title: "Testing effect", hue: 2 }
  ];
  const leaves = [uuid(3), uuid(4), uuid(5), uuid(6), uuid(2)];
  const notes: TopicAtlasRows["notes"] = [];
  const vectors = new Float32Array(60 * dim);
  for (let i = 0; i < 60; i += 1) {
    const leaf = i % leaves.length;
    notes.push({
      id: uuid(100 + i),
      topicId: leaves[leaf]!,
      title: `Note ${i}`,
      isNew: i % 7 === 0
    });
    let norm = 0;
    for (let d = 0; d < dim; d += 1) {
      const value = (d === leaf ? 1 : 0) + 0.4 * rnd();
      vectors[i * dim + d] = value;
      norm += value * value;
    }
    for (let d = 0; d < dim; d += 1) vectors[i * dim + d]! /= Math.sqrt(norm);
  }
  return {
    treeId: uuid(900),
    generation: 12,
    dimensions: dim,
    topics,
    notes,
    vectorIds: notes.map((note) => note.id),
    vectors
  };
}

const layoutOf = (read: TopicAtlasRows) =>
  computeAtlasLayout({
    topics: read.topics.map((topic) => ({ ...topic, title: topic.title ?? "" })),
    notes: read.notes.map((note) => ({ id: note.id, topicId: note.topicId })),
    dim: read.dimensions,
    vectorIds: read.vectorIds,
    vectors: read.vectors
  });

describe("the Atlas read", () => {
  it("draws every topic as a territory with its notes inside, parents first", () => {
    const read = rows();
    const atlas = TopicsAtlasAnswerSchema.parse(assembleAtlas(read, layoutOf(read)))!;
    expect(atlas.generation).toBe(12);
    expect(atlas.topics.map((topic) => topic.id)).toEqual([2, 5, 6, 3, 4].map(uuid));
    const memory = atlas.topics[0]!;
    expect(memory).toMatchObject({ depth: 1, parentId: null, areaId: uuid(2), notes: 36 });
    expect(atlas.topics[1]).toMatchObject({ depth: 2, parentId: uuid(2), areaId: uuid(2) });
    expect(
      atlas.topics.reduce((sum, topic) => sum + (topic.depth === 1 ? topic.notes : 0), 0)
    ).toBe(60);
    expect(memory.newNotes).toBeGreaterThan(0);
    expect(atlas.notes.length).toBe(60);
    const byId = new Map(atlas.topics.map((topic) => [topic.id, topic]));
    for (const note of atlas.notes) {
      const polygon = Float64Array.from(byId.get(note.topicId)!.polygon);
      expect(pointInPolygon(polygon, note.x, note.y, 1e-4)).toBe(true);
    }
    for (const topic of atlas.topics) {
      expect(topic.reach).toBeGreaterThan(0);
      expect(pointInPolygon(Float64Array.from(topic.polygon), ...topic.anchor)).toBe(true);
    }
    expect(atlas.relief.heights.length).toBe(atlas.relief.size ** 2);
    // The grid is halved by averaging, so the peak reads a little under the layout's 1.
    expect(Math.max(...atlas.relief.heights)).toBeGreaterThan(0.9);
  });

  it("is the same map on a second read of the same tree", () => {
    expect(layoutOf(rows())).toEqual(layoutOf(rows()));
  });

  it("answers null for a library with no tree, and asks for no layout", async () => {
    let asked = 0;
    const service = createTopicsAtlasService({
      getPool: () =>
        ({
          query: async () => ({ rows: [] })
        }) as never,
      layout: async () => {
        asked += 1;
        throw new Error("no layout without a tree");
      }
    });
    expect(await service.atlas()).toBeNull();
    expect(asked).toBe(0);
  });
});
