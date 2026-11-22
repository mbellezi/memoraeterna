// (a4): a growth trajectory with the tree's operations (§3 (a4), judged on ENV-C). Route S only:
//  - S0: the notes of the library's sources in source creation order (ties by source id; inside a source
//    by note creation time, then id) until at least 10 % of the placed notes; the tree is the final tree
//    pruned to the topics that hold an S0 note (with their ancestors). S0's full layout is the first
//    stored layout.
//  - The batches: the following sources in the same order, each batch adding at least 10 % of the current
//    note count. Each note goes to its final topic; a topic appears when its first note arrives: the
//    new-topic event (a new leaf with its notes, or a new inner topic as its parent's new child), emitted
//    top-down. U applies each batch, then the rebalance.
//  - The registered operation mix, once per seed (targets chosen by the seed among the candidates):
//    batch 6, 200 synthetic notes (§2.1's mix on the leaf's direction) in the largest leaf, which then
//    splits into ⌈n / 15⌉ children by seeded balanced spherical k-means, taking its notes; batch 10, a
//    merge of the two smallest sibling leaves under one parent (the larger id retires as a redirect);
//    batch 14, an Area change (the level-2 topic of the largest Area whose centroid is nearest another
//    Area's centroid moves to that Area); batch 18, a dissolve of a depth-3 topic with 2-6 children;
//    batch 20, a push-down of the three most similar children of the parent with the most children (>= 8).
//    An operation with no candidate is recorded as not applied (never replaced by another).
//  - Later notes whose final topic retired by the mix go to its redirect (a merged topic's keeper, a
//    dissolved topic's parent); later topics whose final parent retired hang from the redirect.
// Route R (the replay of the clone's own change-sets) is first on the cut list and is not run here: the
// export records the change-set history's shape so the record can say why.
import { fullLayout, depthOf, treeOf } from "./layout/atlas.js";
import type { AtlasLayout, AtlasNoteInput, AtlasTopicInput } from "./layout/atlas.js";
import { cosine, normalise, subtreeCounts, topicCentroids } from "./layout/centroids.js";
import type { VectorSource } from "./layout/centroids.js";
import { compareIds, mulberry32, seededPermutation } from "./layout/prng.js";
import { applyDelta } from "./layout/update.js";
import type { DeltaEvent, DeltaReport } from "./layout/update.js";
import { map3dCriterion } from "./criterion.js";
import { syntheticNoteVector, topicDirections } from "./synthetic.js";

/** What the trajectory reads of an input file's header. */
export interface TrajectoryHeader {
  topics: readonly { id: string; parentId: string | null; title: string }[];
  notes: readonly {
    id: string;
    topicId: string;
    createdAt: string;
    sourceId: string;
    sourceCreatedAt: string;
  }[];
}

export interface TrajectoryPlan {
  totalNotes: number;
  startNotes: number;
  s0Topics: AtlasTopicInput[];
  s0Notes: AtlasNoteInput[];
  batches: { index: number; sources: number; noteIds: string[] }[];
}

/** S0 and the batches of a library (pure: source order only). */
export function planTrajectory(header: TrajectoryHeader): TrajectoryPlan {
  const notes = [...header.notes].sort(
    (a, b) =>
      Date.parse(a.sourceCreatedAt) - Date.parse(b.sourceCreatedAt) ||
      compareIds(a.sourceId, b.sourceId) ||
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      compareIds(a.id, b.id)
  );
  const sources: { id: string; notes: typeof notes }[] = [];
  for (const note of notes) {
    const last = sources[sources.length - 1];
    if (last && last.id === note.sourceId) last.notes.push(note);
    else sources.push({ id: note.sourceId, notes: [note] });
  }
  const total = notes.length;
  let cursor = 0;
  const s0: typeof notes = [];
  while (cursor < sources.length && s0.length < map3dCriterion.a4.startShare * total) {
    s0.push(...sources[cursor]!.notes);
    cursor += 1;
  }
  const batches: TrajectoryPlan["batches"] = [];
  let present = s0.length;
  while (cursor < sources.length) {
    const ids: string[] = [];
    let used = 0;
    while (cursor < sources.length && ids.length < map3dCriterion.a4.batchGrowth * present) {
      ids.push(...sources[cursor]!.notes.map((note) => note.id));
      cursor += 1;
      used += 1;
    }
    batches.push({ index: batches.length + 1, sources: used, noteIds: ids });
    present += ids.length;
  }
  const parentOf = new Map(header.topics.map((topic) => [topic.id, topic.parentId] as const));
  const keep = new Set<string>();
  for (const note of s0) {
    let current: string | null = note.topicId;
    while (current !== null && !keep.has(current)) {
      keep.add(current);
      current = parentOf.get(current) ?? null;
    }
  }
  const root = header.topics.find((topic) => topic.parentId === null);
  if (root) keep.add(root.id);
  return {
    totalNotes: total,
    startNotes: s0.length,
    s0Topics: header.topics
      .filter((topic) => keep.has(topic.id))
      .map((topic) => ({ id: topic.id, parentId: topic.parentId, title: topic.title })),
    s0Notes: s0.map((note) => ({ id: note.id, topicId: note.topicId })),
    batches
  };
}

export interface OperationRecord {
  batch: number;
  kind: "source-split" | "merge" | "area-change" | "dissolve" | "push-down";
  applied: boolean;
  reason?: string;
  targets?: Record<string, unknown>;
}

const syntheticId = (tag: number, seed: number, k: number) =>
  `ffffffff-${tag.toString(16).padStart(4, "0")}-${seed.toString(16).padStart(4, "0")}-0000-${k.toString(16).padStart(12, "0")}`;

/** Seeded balanced spherical k-means: groups of at most ⌈n / k⌉, deterministic. */
export function balancedSphericalKMeans(
  ids: readonly string[],
  vectors: VectorSource,
  k: number,
  seed: number,
  iterations = 20
): string[][] {
  const n = ids.length;
  const capacity = Math.ceil(n / k);
  const rows = ids.map((id) => vectors.get(id));
  const start = seededPermutation(n, seed).slice(0, k);
  let centroids: Float64Array[] = [...start].map((index) =>
    Float64Array.from(rows[index] ?? new Float32Array(vectors.dim))
  );
  let assignment = new Int32Array(n).fill(-1);
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const pairs: [number, number, number][] = [];
    for (let i = 0; i < n; i += 1)
      for (let c = 0; c < k; c += 1)
        pairs.push([rows[i] ? cosine(rows[i]!, centroids[c]!) : 0, i, c]);
    pairs.sort((a, b) => b[0] - a[0] || a[1] - b[1] || a[2] - b[2]);
    const next = new Int32Array(n).fill(-1);
    const load = new Int32Array(k);
    for (const [, i, c] of pairs) {
      if (next[i] !== -1 || load[c]! >= capacity) continue;
      next[i] = c;
      load[c] = load[c]! + 1;
    }
    const same = next.every((c, i) => c === assignment[i]);
    assignment = next;
    centroids = centroids.map((_, c) => {
      const sum = new Float64Array(vectors.dim);
      for (let i = 0; i < n; i += 1) {
        if (assignment[i] !== c || !rows[i]) continue;
        for (let d = 0; d < vectors.dim; d += 1) sum[d] = sum[d]! + rows[i]![d]!;
      }
      return normalise(sum);
    });
    if (same) break;
  }
  const groups: string[][] = Array.from({ length: k }, () => []);
  ids.forEach((id, i) => groups[assignment[i]!]!.push(id));
  return groups.filter((group) => group.length > 0).map((group) => group.sort(compareIds));
}

function leaves(layout: AtlasLayout): string[] {
  const tree = treeOf(layout);
  return [...layout.topics.keys()]
    .filter((id) => (tree.children.get(id) ?? []).length === 0 && id !== layout.rootId)
    .sort(compareIds);
}

/** The mix's events at a batch (none on other batches), chosen on the current layout. */
export function operationEvents(
  layout: AtlasLayout,
  batch: number,
  seed: number,
  vectors: Map<string, Float32Array>,
  dim: number,
  redirects: Map<string, string>,
  growth: readonly DeltaEvent[] = []
): { events: DeltaEvent[]; record: OperationRecord | null } {
  const ops = map3dCriterion.a4.operations;
  const source: VectorSource = { dim, get: (id) => vectors.get(id) };
  const rng = mulberry32(seed * 1_000_003 + batch);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rng() * list.length)] as T;
  const tree = treeOf(layout);
  if (batch === ops.sourceSplit.batch) {
    const candidates = leaves(layout);
    if (candidates.length === 0)
      return {
        events: [],
        record: { batch, kind: "source-split", applied: false, reason: "no leaf" }
      };
    const largest = candidates.reduce((best, id) =>
      layout.topics.get(id)!.directNotes.length > layout.topics.get(best)!.directNotes.length
        ? id
        : best
    );
    const topics = [...layout.topics.values()].map((topic) => ({
      id: topic.id,
      parentId: topic.parentId
    }));
    const direction = topicDirections(topics, dim).get(largest)!;
    const events: DeltaEvent[] = [];
    const newIds: string[] = [];
    for (let k = 0; k < ops.sourceSplit.notes; k += 1) {
      const id = syntheticId(0x6, seed, k);
      vectors.set(id, syntheticNoteVector(id, direction));
      events.push({ kind: "note", noteId: id, topicId: largest });
      newIds.push(id);
    }
    const all = [...layout.topics.get(largest)!.directNotes, ...newIds].sort(compareIds);
    if (all.length <= ops.sourceSplit.splitAbove)
      return {
        events,
        record: {
          batch,
          kind: "source-split",
          applied: false,
          reason: `${all.length} notes do not pass the split threshold`
        }
      };
    const k = Math.ceil(all.length / ops.sourceSplit.notesPerChild);
    const groups = balancedSphericalKMeans(all, source, k, seed);
    events.push({
      kind: "split",
      topicId: largest,
      children: groups.map((noteIds, g) => ({
        id: syntheticId(0x60, seed, g),
        title: `split ${g + 1}`,
        noteIds
      }))
    });
    return {
      events,
      record: {
        batch,
        kind: "source-split",
        applied: true,
        targets: { leaf: largest, notes: all.length, children: groups.length }
      }
    };
  }
  if (batch === ops.merge.batch) {
    // A leaf that receives a new child topic in this batch's growth is no longer a leaf when the merge runs.
    const gainsChild = new Set(
      growth.flatMap((event) => (event.kind === "topic" ? [event.parentId] : []))
    );
    const leafSet = new Set(leaves(layout).filter((id) => !gainsChild.has(id)));
    const parents = [...layout.topics.keys()]
      .filter(
        (id) => (tree.children.get(id) ?? []).filter((child) => leafSet.has(child)).length >= 2
      )
      .sort(compareIds);
    if (parents.length === 0)
      return {
        events: [],
        record: { batch, kind: "merge", applied: false, reason: "no parent with two leaves" }
      };
    const parent = pick(parents);
    const pair = (tree.children.get(parent) ?? [])
      .filter((child) => leafSet.has(child))
      .sort(
        (a, b) =>
          layout.topics.get(a)!.directNotes.length - layout.topics.get(b)!.directNotes.length ||
          compareIds(a, b)
      )
      .slice(0, 2)
      .sort(compareIds);
    const [keepId, retireId] = pair as [string, string];
    redirects.set(retireId, keepId);
    return {
      events: [{ kind: "merge", keepId, retireId }],
      record: { batch, kind: "merge", applied: true, targets: { parent, keepId, retireId } }
    };
  }
  if (batch === ops.areaChange.batch) {
    const counts = subtreeCounts(tree);
    const areas = (tree.children.get(layout.rootId) ?? []).slice();
    if (areas.length < 2)
      return {
        events: [],
        record: { batch, kind: "area-change", applied: false, reason: "fewer than two Areas" }
      };
    const largest = areas.reduce((best, id) =>
      (counts.get(id) ?? 0) > (counts.get(best) ?? 0) ? id : best
    );
    const children = tree.children.get(largest) ?? [];
    if (children.length === 0)
      return {
        events: [],
        record: {
          batch,
          kind: "area-change",
          applied: false,
          reason: "the largest Area has no level-2 topic"
        }
      };
    const centroids = topicCentroids(tree, source);
    let best: { child: string; area: string; score: number } | null = null;
    for (const child of children)
      for (const area of areas) {
        if (area === largest) continue;
        const score = cosine(centroids.get(child)!, centroids.get(area)!);
        if (!best || score > best.score) best = { child, area, score };
      }
    return {
      events: [{ kind: "reparent", topicId: best!.child, newParentId: best!.area }],
      record: {
        batch,
        kind: "area-change",
        applied: true,
        targets: { topic: best!.child, from: largest, to: best!.area }
      }
    };
  }
  if (batch === ops.dissolve.batch) {
    const candidates = [...layout.topics.keys()]
      .filter((id) => {
        const n = (tree.children.get(id) ?? []).length;
        return (
          depthOf(layout, id) === ops.dissolve.depth &&
          n >= ops.dissolve.minChildren &&
          n <= ops.dissolve.maxChildren
        );
      })
      .sort(compareIds);
    if (candidates.length === 0)
      return {
        events: [],
        record: {
          batch,
          kind: "dissolve",
          applied: false,
          reason: "no depth-3 topic with 2-6 children"
        }
      };
    const target = pick(candidates);
    redirects.set(target, layout.topics.get(target)!.parentId!);
    return {
      events: [{ kind: "dissolve", topicId: target }],
      record: { batch, kind: "dissolve", applied: true, targets: { topic: target } }
    };
  }
  if (batch === ops.pushDown.batch) {
    let parent: string | null = null;
    for (const id of [...layout.topics.keys()].sort(compareIds)) {
      const n = (tree.children.get(id) ?? []).length;
      if (
        n >= ops.pushDown.minChildren &&
        (parent === null || n > (tree.children.get(parent) ?? []).length)
      )
        parent = id;
    }
    if (parent === null)
      return {
        events: [],
        record: { batch, kind: "push-down", applied: false, reason: "no parent with 8 children" }
      };
    const children = tree.children.get(parent) ?? [];
    const centroids = topicCentroids(tree, source);
    let best: { triple: string[]; score: number } | null = null;
    for (let a = 0; a < children.length; a += 1)
      for (let b = a + 1; b < children.length; b += 1)
        for (let c = b + 1; c < children.length; c += 1) {
          const [x, y, z] = [children[a]!, children[b]!, children[c]!];
          const score =
            cosine(centroids.get(x)!, centroids.get(y)!) +
            cosine(centroids.get(x)!, centroids.get(z)!) +
            cosine(centroids.get(y)!, centroids.get(z)!);
          if (!best || score > best.score) best = { triple: [x, y, z], score };
        }
    const newId = syntheticId(0x20, seed, 0);
    return {
      events: [
        { kind: "push-down", parentId: parent, newId, title: "pushed down", childIds: best!.triple }
      ],
      record: {
        batch,
        kind: "push-down",
        applied: true,
        targets: { parent, children: best!.triple, newId }
      }
    };
  }
  return { events: [], record: null };
}

/** The growth events of a batch: new topics top-down (each with its notes), then the other notes. */
export function batchEvents(
  layout: AtlasLayout,
  noteIds: readonly string[],
  finalTopicOf: ReadonlyMap<string, string>,
  finalParentOf: ReadonlyMap<string, string | null>,
  titleOf: ReadonlyMap<string, string>,
  redirects: ReadonlyMap<string, string>
): DeltaEvent[] {
  const resolve = (id: string): string => {
    let current = id;
    for (let hop = 0; hop < 64 && redirects.has(current); hop += 1)
      current = redirects.get(current)!;
    return current;
  };
  const parentOf = (id: string): string | null => {
    const parent = finalParentOf.get(id) ?? null;
    return parent === null ? null : resolve(parent);
  };
  const newTopics = new Map<string, string[]>();
  const later: { noteId: string; topicId: string }[] = [];
  const needed = new Set<string>();
  for (const noteId of noteIds) {
    const topicId = resolve(finalTopicOf.get(noteId)!);
    if (layout.topics.has(topicId)) later.push({ noteId, topicId });
    else {
      const list = newTopics.get(topicId) ?? [];
      list.push(noteId);
      newTopics.set(topicId, list);
    }
    let current: string | null = topicId;
    while (current !== null && !layout.topics.has(current)) {
      needed.add(current);
      current = parentOf(current);
    }
  }
  const depth = (id: string): number => {
    let d = 0;
    let current = parentOf(id);
    while (current !== null) {
      d += 1;
      current = parentOf(current);
    }
    return d;
  };
  const events: DeltaEvent[] = [...needed]
    .sort((a, b) => depth(a) - depth(b) || compareIds(a, b))
    .map((topicId): DeltaEvent => {
      const parentId = parentOf(topicId)!;
      const title = titleOf.get(topicId) ?? "";
      const topicNotes = (newTopics.get(topicId) ?? []).sort(compareIds);
      // §2.2: a new level-1 Area is a local re-layout of the root (operation depth 1), not a new leaf.
      return parentId === layout.rootId
        ? { kind: "area", topicId, title, noteIds: topicNotes }
        : { kind: "topic", topicId, parentId, title, noteIds: topicNotes };
    });
  for (const { noteId, topicId } of later) events.push({ kind: "note", noteId, topicId });
  return events;
}

export interface TrajectoryStep {
  batch: number;
  before: AtlasLayout;
  after: AtlasLayout;
  report: DeltaReport;
  operation: OperationRecord | null;
  events: DeltaEvent[];
  ms: number;
  /** The vectors U read at this step (the trajectory's synthetic notes included). */
  source: VectorSource;
}

/**
 * Runs the trajectory for one seed: S0's full layout, then each batch through U. `onStep` sees every
 * step (the caller measures and stores it; `before` is a clone the step may keep).
 */
export function runTrajectory(
  header: TrajectoryHeader,
  baseVectors: ReadonlyMap<string, Float32Array>,
  dim: number,
  seed: number,
  onStep: (step: TrajectoryStep) => void,
  clone: (layout: AtlasLayout) => AtlasLayout
): {
  plan: TrajectoryPlan;
  start: AtlasLayout;
  end: AtlasLayout;
  operations: OperationRecord[];
  vectors: Map<string, Float32Array>;
} {
  const plan = planTrajectory(header);
  const vectors = new Map(baseVectors);
  const source: VectorSource = { dim, get: (id) => vectors.get(id) };
  const start = fullLayout(plan.s0Topics, plan.s0Notes, source).layout;
  let layout = clone(start);
  const finalTopicOf = new Map(header.notes.map((note) => [note.id, note.topicId] as const));
  const finalParentOf = new Map(header.topics.map((topic) => [topic.id, topic.parentId] as const));
  const titleOf = new Map(header.topics.map((topic) => [topic.id, topic.title] as const));
  const redirects = new Map<string, string>();
  const operations: OperationRecord[] = [];
  for (const batch of plan.batches) {
    const events = batchEvents(
      layout,
      batch.noteIds,
      finalTopicOf,
      finalParentOf,
      titleOf,
      redirects
    );
    const { events: opEvents, record } = operationEvents(
      layout,
      batch.index,
      seed,
      vectors,
      dim,
      redirects,
      events
    );
    if (record) operations.push(record);
    events.push(...opEvents);
    const before = clone(layout);
    const started = performance.now();
    const report = applyDelta(layout, events, source);
    const ms = performance.now() - started;
    onStep({
      batch: batch.index,
      before,
      after: layout,
      report,
      operation: record,
      events,
      ms,
      source
    });
    layout = clone(layout);
  }
  return { plan, start, end: layout, operations, vectors };
}
