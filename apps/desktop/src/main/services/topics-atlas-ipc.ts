import type { IpcMain } from "electron";

import { createTopicAtlasRepository, type PgPool, type TopicAtlasRows } from "@app/db";

import {
  TopicsAtlasAnswerSchema,
  topicsAtlasChannels,
  type TopicsAtlasAnswer,
  type TopicsAtlasTopic
} from "../../shared/ipc-topics-atlas.js";
import type { AtlasLayoutPayload, AtlasLayoutResult } from "../workers/atlas-layout.worker.js";

export interface TopicsAtlasService {
  atlas(): Promise<TopicsAtlasAnswer>;
}

/** The layout's own time: 30 s plus 5 ms a note (2.9 s measured at 30,000 notes on this Mac). */
export const atlasLayoutTimeoutMs = (notes: number) => 30_000 + 5 * notes;

/**
 * Joins the layout's geometry to the rows it was computed from: titles, hues, depths, counts and
 * the area each topic belongs to. Topics come parents first. A topic the layout gave no territory
 * (none should lack one) is left out with its notes.
 */
export function assembleAtlas(rows: TopicAtlasRows, layout: AtlasLayoutResult): TopicsAtlasAnswer {
  const root = rows.topics.find((topic) => topic.parentId === null);
  if (!root) return null;
  const geometry = new Map(layout.topics.map((topic) => [topic.id, topic]));
  const children = new Map<string, string[]>();
  for (const topic of rows.topics) {
    if (topic.parentId === null) continue;
    const list = children.get(topic.parentId) ?? [];
    list.push(topic.id);
    children.set(topic.parentId, list);
  }
  const byId = new Map(rows.topics.map((topic) => [topic.id, topic]));
  const direct = new Map<string, { notes: number; newNotes: number }>();
  for (const note of rows.notes) {
    const tally = direct.get(note.topicId) ?? { notes: 0, newNotes: 0 };
    tally.notes += 1;
    if (note.isNew) tally.newNotes += 1;
    direct.set(note.topicId, tally);
  }
  const topics: TopicsAtlasTopic[] = [];
  const totals = new Map<string, { notes: number; newNotes: number }>();
  const count = (id: string): { notes: number; newNotes: number } => {
    const own = direct.get(id) ?? { notes: 0, newNotes: 0 };
    const total = { ...own };
    for (const child of children.get(id) ?? []) {
      const below = count(child);
      total.notes += below.notes;
      total.newNotes += below.newNotes;
    }
    totals.set(id, total);
    return total;
  };
  count(root.id);
  const drawn = new Set<string>();
  const visit = (id: string, depth: number, areaId: string | null) => {
    const row = byId.get(id)!;
    const shape = geometry.get(id);
    if (!shape) return;
    const area = areaId ?? id;
    const total = totals.get(id) ?? { notes: 0, newNotes: 0 };
    drawn.add(id);
    topics.push({
      id,
      parentId: depth === 1 ? null : row.parentId,
      depth,
      title: row.title,
      hue: row.hue ?? 0,
      areaId: area,
      notes: total.notes,
      newNotes: total.newNotes,
      polygon: shape.polygon,
      anchor: shape.anchor,
      reach: shape.reach
    });
    for (const child of children.get(id) ?? []) visit(child, depth + 1, area);
  };
  for (const child of children.get(root.id) ?? []) visit(child, 1, null);
  const placed = new Map(layout.notes.map((note) => [note.id, note]));
  const notes = rows.notes.flatMap((note) => {
    const at = placed.get(note.id);
    return at && drawn.has(note.topicId)
      ? [{ ...note, x: at.x, y: at.y, density: at.density }]
      : [];
  });
  if (topics.length === 0 || notes.length === 0) return null;
  return {
    generation: rows.generation,
    frame: layout.frame,
    outline: layout.outline,
    topics,
    notes,
    relief: layout.relief
  };
}

/** Reads the tree, lays it out in a worker thread and validates the answer. It only reads. */
export function createTopicsAtlasService(options: {
  getPool: () => PgPool | null;
  layout: (payload: AtlasLayoutPayload, notes: number) => Promise<AtlasLayoutResult>;
  clock?: () => Date;
}): TopicsAtlasService {
  return {
    async atlas() {
      const pool = options.getPool();
      if (!pool) throw new Error("topics.errors.unavailable");
      const rows = await createTopicAtlasRepository(pool).readAtlasRows({
        now: (options.clock ?? (() => new Date()))()
      });
      if (!rows || rows.notes.length === 0 || rows.topics.length < 2) return null;
      const layout = await options.layout(
        {
          topics: rows.topics.map((topic) => ({
            id: topic.id,
            parentId: topic.parentId,
            title: topic.title ?? ""
          })),
          notes: rows.notes.map((note) => ({ id: note.id, topicId: note.topicId })),
          dim: rows.dimensions,
          vectorIds: rows.vectorIds,
          vectors: rows.vectors
        },
        rows.notes.length
      );
      return TopicsAtlasAnswerSchema.parse(assembleAtlas(rows, layout));
    }
  };
}

/** The read takes no input. */
export function registerTopicsAtlasIpc(ipc: IpcMain, service: TopicsAtlasService) {
  ipc.handle(topicsAtlasChannels.topicsAtlas, () => service.atlas());
}
