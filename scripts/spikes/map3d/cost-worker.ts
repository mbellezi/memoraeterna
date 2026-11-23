// The timed parts of (d), run in a worker thread by cost.ts (the main thread keeps the load record).
// Each part reads an input file, prepares untimed state, then times only the step named:
//  - layout: the full layout (a seeded sample of `sample` notes with the tree pruned to the topics that
//    hold a sampled note, when given), `repeats` times;
//  - note-insert: the full layout without `count` seeded notes, then each note inserted alone with U
//    (its delta: the event, the 1.5 × check and the rebalance);
//  - topic-insert: the full layout without `count` seeded leaves at depth >= 2 (with their notes), then
//    each put back alone with U's new-topic event;
//  - relief: the within-topic semantic densities, their rank normalisation and the 512² grid;
//  - reported-events: `count` seeded leaf splits, 1.5 × re-places, level-1 local re-layouts and root
//    re-adaptations, each on a fresh copy of the full layout (the copy is not timed).
import { parentPort, workerData } from "node:worker_threads";

import { depthOf, fullLayout, treeOf } from "./layout/atlas.js";
import type { AtlasLayout } from "./layout/atlas.js";
import { compareIds, mulberry32, seededSample } from "./layout/prng.js";
import { heightVariable, reliefField } from "./layout/relief.js";
import {
  applyDelta,
  cloneLayout,
  readaptPartition,
  relayoutScope,
  respreadTopic
} from "./layout/update.js";
import type { CostPart, CostTimes } from "./cost.js";
import { readInputFile, layoutRows } from "./export-input.js";
import { balancedSphericalKMeans } from "./growth.js";

async function runPart(task: CostPart): Promise<CostTimes> {
  const input = await readInputFile(task.input);
  const rows = layoutRows(input);
  const facts: Record<string, number | string> = { dataset: input.header.dataset };
  const ms: number[] = [];
  const time = (fn: () => void) => {
    const started = performance.now();
    fn();
    ms.push(performance.now() - started);
  };
  if (task.part === "layout") {
    let topics = rows.topics;
    let notes = rows.notes;
    if (task.sample !== undefined && task.sample < notes.length) {
      const chosen = seededSample(notes.length, task.sample, 1);
      notes = [...chosen].map((i) => notes[i]!);
      const parentOf = new Map(topics.map((t) => [t.id, t.parentId] as const));
      const keep = new Set<string>();
      for (const note of notes) {
        let current: string | null = note.topicId;
        while (current !== null && !keep.has(current)) {
          keep.add(current);
          current = parentOf.get(current) ?? null;
        }
      }
      for (const t of topics) if (t.parentId === null) keep.add(t.id);
      topics = topics.filter((t) => keep.has(t.id));
    }
    facts.notes = notes.length;
    facts.topics = topics.length;
    for (let r = 0; r < task.repeats; r += 1) time(() => fullLayout(topics, notes, rows.source));
    return { ms, facts };
  }
  if (task.part === "note-insert") {
    const chosen = new Set(
      [...seededSample(rows.notes.length, task.count, 1)].map((i) => rows.notes[i]!.id)
    );
    const base = fullLayout(
      rows.topics,
      rows.notes.filter((n) => !chosen.has(n.id)),
      rows.source
    ).layout;
    const topicOf = new Map(rows.notes.map((n) => [n.id, n.topicId] as const));
    for (const id of [...chosen].sort(compareIds)) {
      time(() =>
        applyDelta(base, [{ kind: "note", noteId: id, topicId: topicOf.get(id)! }], rows.source)
      );
    }
    facts.notes = rows.notes.length;
    return { ms, facts };
  }
  if (task.part === "topic-insert") {
    const full = fullLayout(rows.topics, rows.notes, rows.source).layout;
    const tree = treeOf(full);
    const leaves = [...full.topics.keys()]
      .filter((id) => (tree.children.get(id) ?? []).length === 0 && depthOf(full, id) >= 2)
      .sort(compareIds);
    const chosen = new Set(
      [...seededSample(leaves.length, Math.min(task.count, leaves.length), 1)].map(
        (i) => leaves[i]!
      )
    );
    const layout = fullLayout(
      rows.topics.filter((t) => !chosen.has(t.id)),
      rows.notes.filter((n) => !chosen.has(n.topicId)),
      rows.source
    ).layout;
    for (const id of [...chosen].sort(compareIds)) {
      const topic = full.topics.get(id)!;
      time(() =>
        applyDelta(
          layout,
          [
            {
              kind: "topic",
              topicId: id,
              parentId: topic.parentId!,
              title: topic.title,
              noteIds: topic.directNotes
            }
          ],
          rows.source
        )
      );
    }
    facts.topics = chosen.size;
    return { ms, facts };
  }
  if (task.part === "relief") {
    const layout = fullLayout(rows.topics, rows.notes, rows.source).layout;
    for (let r = 0; r < task.repeats; r += 1)
      time(() => reliefField(layout, heightVariable(layout, rows.source)));
    return { ms, facts };
  }
  // reported-events
  const full = fullLayout(rows.topics, rows.notes, rows.source).layout;
  const tree = treeOf(full);
  const rng = mulberry32(4242);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rng() * list.length)] as T;
  const leaves = [...full.topics.values()]
    .filter((t) => (tree.children.get(t.id) ?? []).length === 0 && t.directNotes.length >= 4)
    .map((t) => t.id)
    .sort(compareIds);
  const areas = (tree.children.get(full.rootId) ?? []).slice();
  const splitMs: number[] = [];
  const respreadMs: number[] = [];
  const relayoutMs: number[] = [];
  const rebalanceMs: number[] = [];
  const timed = (list: number[], fn: () => void) => {
    const started = performance.now();
    fn();
    list.push(performance.now() - started);
  };
  for (let e = 0; e < task.count; e += 1) {
    if (leaves.length > 0) {
      const leaf = pick(leaves);
      const copy: AtlasLayout = cloneLayout(full);
      const notes = copy.topics.get(leaf)!.directNotes;
      const k = Math.max(2, Math.ceil(notes.length / 15));
      const groups = balancedSphericalKMeans(notes, rows.source, k, e + 1);
      timed(splitMs, () =>
        applyDelta(
          copy,
          [
            {
              kind: "split",
              topicId: leaf,
              children: groups.map((noteIds, g) => ({
                id: `ffffffff-eeee-${e.toString(16).padStart(4, "0")}-0000-${g.toString(16).padStart(12, "0")}`,
                title: "s",
                noteIds
              }))
            }
          ],
          rows.source
        )
      );
      const second = cloneLayout(full);
      timed(respreadMs, () => respreadTopic(second, pick(leaves)));
    }
    if (areas.length > 0) {
      const copy = cloneLayout(full);
      timed(relayoutMs, () => relayoutScope(copy, pick(areas)));
    }
    const copy = cloneLayout(full);
    timed(rebalanceMs, () => readaptPartition(copy, full.rootId));
  }
  const p95 = (list: number[]) => {
    const sorted = [...list].sort((a, b) => a - b);
    if (sorted.length === 0) return Number.NaN;
    const position = (sorted.length - 1) * 0.95;
    const lo = Math.floor(position);
    return sorted[lo]! + (sorted[Math.ceil(position)]! - sorted[lo]!) * (position - lo);
  };
  facts.leafSplitP95Ms = p95(splitMs);
  facts.respreadP95Ms = p95(respreadMs);
  facts.levelOneRelayoutP95Ms = p95(relayoutMs);
  facts.rootRebalanceP95Ms = p95(rebalanceMs);
  ms.push(...splitMs);
  return { ms, facts };
}

const task = workerData as CostPart;
runPart(task).then(
  (times) => parentPort!.postMessage(times),
  (error: unknown) => {
    throw error;
  }
);
