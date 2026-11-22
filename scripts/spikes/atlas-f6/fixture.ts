// A small synthetic library for the tests: a root, two areas with subtopics, notes with 4-d unit
// vectors clustered by topic, and a short history (a place, a move, a topic created and split into).
import type { LoadedSnapshot, Snapshot, SnapshotEvent } from "./snapshot.js";

const uuid = (prefix: string, n: number) =>
  `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export function fixtureSnapshot(): LoadedSnapshot {
  const root = uuid("0", 1);
  const a = uuid("a", 1);
  const a1 = uuid("a", 2);
  const a2 = uuid("a", 3);
  const b = uuid("b", 1);
  const b1 = uuid("b", 2);
  const later = uuid("c", 1);
  const topics: Snapshot["topics"] = [
    { id: root, parentId: null, position: 0, role: "root", title: null, retired: false },
    { id: a, parentId: root, position: 0, role: "topic", title: "Área alfa", retired: false },
    { id: a1, parentId: a, position: 0, role: "topic", title: "Alfa um", retired: false },
    { id: a2, parentId: a, position: 1, role: "topic", title: "Alfa dois", retired: false },
    { id: b, parentId: root, position: 1, role: "topic", title: "Área beta", retired: false },
    { id: b1, parentId: b, position: 0, role: "topic", title: "Beta um", retired: false },
    { id: later, parentId: b, position: 1, role: "topic", title: "Beta novo", retired: false }
  ];
  const leaves = [a1, a2, b1, later];
  const dim = 4;
  const notes: Snapshot["notes"] = [];
  const placements: Snapshot["placements"] = [];
  const vectors: number[] = [];
  let n = 0;
  leaves.forEach((topicId, t) => {
    const size = t === 3 ? 4 : 12;
    for (let k = 0; k < size; k += 1) {
      const id = uuid("e", n + 1);
      notes.push({ id, groupId: uuid("f", Math.floor(n / 2) + 1), vectorRow: n });
      placements.push({ noteId: id, rank: 0, topicId });
      const v = [0, 0, 0, 0];
      v[t] = 1;
      v[(t + 1) % 4] = Math.sin(k * 0.7) * 0.5;
      v[(t + 2) % 4] = Math.cos(k * 1.3) * 0.3;
      const norm = Math.hypot(...v);
      vectors.push(...v.map((x) => x / norm));
      n += 1;
    }
  });
  // History after the "rebuild" (generation 2): at 3, the topic `later` is created under b and
  // the last four notes are placed in it; at 4, one note moves from a1 to a2.
  const lastFour = notes.slice(-4).map((x) => x.id);
  const moved = notes[0]!.id;
  const events: SnapshotEvent[] = [
    {
      generation: 3,
      seq: 0,
      op: "topic.create",
      topicId: later,
      itemId: null,
      before: null,
      after: { parentId: b, position: 1, retiredAt: null }
    },
    ...lastFour.map((id, i) => ({
      generation: 3,
      seq: i + 1,
      op: "item.place",
      topicId: later,
      itemId: id,
      before: null,
      after: { topicId: later, rank: 0 }
    })),
    {
      generation: 4,
      seq: 0,
      op: "item.move",
      topicId: a2,
      itemId: moved,
      before: { topicId: a1, rank: 0 },
      after: { topicId: a2, rank: 0 }
    }
  ];
  const finalPlacements = placements.map((p) => (p.noteId === moved ? { ...p, topicId: a2 } : p));
  return {
    snapshot: {
      name: "fixture",
      treeId: uuid("9", 1),
      treeGeneration: 4,
      spaceKey: "test",
      dimensions: dim,
      rebuildGeneration: 2,
      topics,
      placements: finalPlacements,
      notes,
      changeSets: [
        { generation: 1, origin: "build" },
        { generation: 2, origin: "rebuild" },
        { generation: 3, origin: "rebalance" },
        { generation: 4, origin: "gate" }
      ],
      events
    },
    vectors: Float32Array.from(vectors)
  };
}
