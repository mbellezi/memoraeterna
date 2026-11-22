// A library's topic tree and note placements as they stand at one generation, and the structure
// events that move it backwards (revert, to rebuild S0) and forwards (the replay of bar 2).
import type { Snapshot, SnapshotEvent } from "./snapshot.js";

export interface TopicNode {
  id: string;
  parentId: string | null;
  position: number;
  role: "root" | "topic";
  /** The row exists at this generation (a topic created later does not). */
  exists: boolean;
  /** Exists and is not retired. */
  live: boolean;
}

const placementKey = (noteId: string, rank: number) => `${noteId}\u0000${rank}`;

export class TreeState {
  readonly topics: Map<string, TopicNode>;
  /** `noteId \0 rank` → topic. */
  readonly placements: Map<string, string>;
  /** Events whose recorded "current" value did not match the state they were applied to. */
  mismatches = 0;

  constructor(topics: Map<string, TopicNode>, placements: Map<string, string>) {
    this.topics = topics;
    this.placements = placements;
  }

  static fromSnapshot(snapshot: Snapshot): TreeState {
    const topics = new Map<string, TopicNode>();
    for (const t of snapshot.topics)
      topics.set(t.id, {
        id: t.id,
        parentId: t.parentId,
        position: t.position,
        role: t.role,
        exists: true,
        live: !t.retired
      });
    const placements = new Map<string, string>();
    for (const p of snapshot.placements) placements.set(placementKey(p.noteId, p.rank), p.topicId);
    return new TreeState(topics, placements);
  }

  clone(): TreeState {
    const topics = new Map<string, TopicNode>();
    for (const [id, t] of this.topics) topics.set(id, { ...t });
    return new TreeState(topics, new Map(this.placements));
  }

  /** The note's primary topic, when it has one. */
  primary(noteId: string): string | undefined {
    return this.placements.get(placementKey(noteId, 0));
  }

  /** Every note with a primary placement on a live topic → that topic. */
  primaries(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [key, topicId] of this.placements) {
      const sep = key.indexOf("\u0000");
      if (key.slice(sep + 1) !== "0") continue;
      if (!this.topics.get(topicId)?.live) continue;
      out.set(key.slice(0, sep), topicId);
    }
    return out;
  }

  private expect(ok: boolean): void {
    if (!ok) this.mismatches += 1;
  }

  private topic(id: string | null): TopicNode | undefined {
    return id === null ? undefined : this.topics.get(id);
  }

  /** Undo one event (the state must be the one right after it). */
  revert(event: SnapshotEvent): void {
    this.step(event, "revert");
  }

  /** Redo one event (the state must be the one right before it). */
  apply(event: SnapshotEvent): void {
    this.step(event, "apply");
  }

  private step(event: SnapshotEvent, direction: "apply" | "revert"): void {
    const from = direction === "apply" ? event.before : event.after;
    const to = direction === "apply" ? event.after : event.before;
    switch (event.op) {
      case "item.place":
      case "item.unplace":
      case "item.move": {
        const noteId = event.itemId!;
        if (from) {
          const key = placementKey(noteId, Number(from.rank));
          this.expect(this.placements.get(key) === from.topicId);
          this.placements.delete(key);
        }
        if (to) {
          const key = placementKey(noteId, Number(to.rank));
          this.expect(!this.placements.has(key));
          this.placements.set(key, String(to.topicId));
        }
        return;
      }
      case "topic.create": {
        const t = this.topic(event.topicId);
        if (!t) {
          this.mismatches += 1;
          return;
        }
        if (direction === "revert") {
          this.expect(t.exists);
          t.exists = false;
          t.live = false;
        } else {
          this.expect(!t.exists);
          const after = event.after ?? {};
          t.exists = true;
          t.live = after.retiredAt === null || after.retiredAt === undefined;
          if (typeof after.parentId === "string" || after.parentId === null)
            t.parentId = after.parentId;
          if (typeof after.position === "number") t.position = after.position;
        }
        return;
      }
      case "topic.retire":
      case "topic.restore": {
        const t = this.topic(event.topicId);
        if (!t) {
          this.mismatches += 1;
          return;
        }
        const liveAfter = (to?.retiredAt ?? null) === null;
        const liveBefore = (from?.retiredAt ?? null) === null;
        this.expect(t.live === liveBefore);
        t.live = t.exists && liveAfter;
        return;
      }
      case "topic.move": {
        const t = this.topic(event.topicId);
        if (!t) {
          this.mismatches += 1;
          return;
        }
        this.expect(t.parentId === (from?.parentId ?? null));
        t.parentId = (to?.parentId as string | null | undefined) ?? null;
        if (typeof to?.position === "number") t.position = to.position;
        return;
      }
      default:
        return;
    }
  }
}

export interface Structure {
  rootId: string;
  /** Live topics in depth-first order (siblings by position, then id). */
  order: string[];
  index: Map<string, number>;
  parent: Map<string, string | null>;
  children: Map<string, string[]>;
  /** The level-1 ancestor (or self) of each live topic; null for the root. */
  area: Map<string, string | null>;
  depth: Map<string, number>;
}

export function structureOf(state: TreeState): Structure {
  let rootId: string | null = null;
  const children = new Map<string, string[]>();
  const live = [...state.topics.values()].filter((t) => t.live);
  for (const t of live) {
    if (t.role === "root") {
      if (rootId !== null && rootId !== t.id) throw new Error("two live roots");
      rootId = t.id;
    }
    children.set(t.id, []);
  }
  if (rootId === null) throw new Error("no live root");
  for (const t of live) {
    if (t.role === "root" || t.parentId === null) continue;
    const list = children.get(t.parentId);
    if (list) list.push(t.id);
  }
  for (const [, list] of children)
    list.sort((a, b) => {
      const pa = state.topics.get(a)!.position;
      const pb = state.topics.get(b)!.position;
      return pa - pb || (a < b ? -1 : a > b ? 1 : 0);
    });
  const order: string[] = [];
  const parent = new Map<string, string | null>();
  const area = new Map<string, string | null>();
  const depth = new Map<string, number>();
  const stack: { id: string; parentId: string | null; areaId: string | null; d: number }[] = [
    { id: rootId, parentId: null, areaId: null, d: 0 }
  ];
  while (stack.length > 0) {
    const { id, parentId, areaId, d } = stack.pop()!;
    order.push(id);
    parent.set(id, parentId);
    area.set(id, areaId);
    depth.set(id, d);
    const kids = children.get(id) ?? [];
    for (let k = kids.length - 1; k >= 0; k -= 1) {
      const kid = kids[k]!;
      stack.push({ id: kid, parentId: id, areaId: d === 0 ? kid : areaId, d: d + 1 });
    }
  }
  const index = new Map(order.map((id, i) => [id, i] as const));
  return { rootId, order, index, parent, children, area, depth };
}
