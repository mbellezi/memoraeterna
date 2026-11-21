import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { ChangesDiffSchema, changeSetReadLimits, type TopicDiffNode } from "@app/domain";
import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import type { StructureEvent, TopicRenamePayload } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import { changeSetSql, createChangeSetRepository } from "./changeSetRepository.js";
import { createTopicTreeRepository } from "./topicTreeRepository.js";

// `changes.diff` of a topic change-set on a real PostgreSQL (F6 T185, spec 3.2): the moved items as
// flows by (from, to) pair, the primary counts before and after on every listed topic (a pending
// change-set against the tree as it is, an applied one read back to its own time), the unchanged
// siblings behind `includeSiblings`, and the notes whose path changes in each subtree. Every
// scenario is built through the topic tree's own writer, so the events are the ones the engine
// records; the cap of 400 pairs is read on events written beside it.
const workspace = resolve(import.meta.dirname, "../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("the topic diff's flows and counts on PostgreSQL", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;
  const db = () => pool!;
  const changes = () => createChangeSetRepository(db());
  const trees = () => createTopicTreeRepository(db());

  const topic = {
    science: randomUUID(),
    biology: randomUUID(),
    physics: randomUUID(),
    art: randomUUID(),
    sleep: randomUUID(),
    wake: randomUUID()
  };
  const note = {
    n1: randomUUID(),
    n2: randomUUID(),
    n3: randomUUID(),
    n4: randomUUID(),
    n5: randomUUID(),
    n6: randomUUID(),
    n7: randomUUID(),
    n8: randomUUID(),
    n9: randomUUID(),
    n10: randomUUID(),
    n11: randomUUID(),
    n12: randomUUID(),
    n13: randomUUID(),
    n14: randomUUID()
  };
  /** A second set of topics under the root (the second scenario: net moves, undo, a proposal that was dismissed, a clamp). */
  const lab = {
    holder: randomUUID(),
    x: randomUUID(),
    y: randomUUID(),
    y2: randomUUID(),
    z: randomUUID(),
    k: randomUUID(),
    late: randomUUID(),
    parentOne: randomUUID(),
    parentTwo: randomUUID()
  };
  const keptSource = randomUUID();
  let treeId = "";
  let rootId = "";
  const cs: Record<string, string> = {};

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-change-set-flows-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_change_set_flows_test",
        user: "memora_change_set_flows_test",
        password: `change-set-flows-${randomUUID()}`,
        startupTimeoutMs: 30_000,
        shutdownTimeoutMs: 10_000
      });
      try {
        connection = await manager.start();
      } catch (error) {
        await manager.stop().catch(() => undefined);
        if (attempt >= 3) throw error;
      }
    }
    pool = createPgPool({ connectionString: connection.connectionString, max: 4 });
    await runMigrations(pool, join(workspace, "packages/db/drizzle"), {
      seedFolder: join(workspace, "packages/db/seed")
    });
    await seedNotes();
    await seedTree();
  }, 120_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    if (manager) await manager.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  async function seedNotes() {
    const sourceId = randomUUID();
    const documentId = randomUUID();
    const chunkId = randomUUID();
    await db().query(
      `insert into source_items (id, type, title, language, content_hash, created_at, updated_at)
       values ($1, 'Book', 'Sleep', 'en', $2, now(), now()), ($3, 'Book', 'Kept', 'en', $4, now(), now())`,
      [sourceId, `content-${sourceId}`, keptSource, `content-${keptSource}`]
    );
    await db().query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, 'Doc', 'seed', $3)`,
      [documentId, sourceId, `doc-${documentId}`]
    );
    await db().query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'A passage.', $4)`,
      [chunkId, documentId, sourceId, `hash-${chunkId}`]
    );
    for (const [name, id] of Object.entries(note))
      await db().query(
        `insert into atomic_notes (id, title, body_markdown, idea_statement, status, supersession_status,
           ownership, created_from_source_item_id, owning_source_item_id, evidence_chunk_id,
           generation_provider, generation_model, generation_runtime, generation_prompt_version,
           generation_key, language, created_at, updated_at)
         values ($1, $2, 'Body.', 'Idea.', 'active', 'current', 'source', $3, $3, $4, 'seed', 'seed',
           'local', 'seed', $1::uuid::text, 'en', now(), now())`,
        [id, `Note ${name}`, sourceId, chunkId]
      );
  }

  async function seedTree() {
    rootId = randomUUID();
    const tree = await trees().createTree({
      id: randomUUID(),
      rootId,
      spaceKey: "test:flows:256",
      embeddingProvider: "test",
      embeddingModel: "test",
      embeddingRuntime: "none",
      dimensions: 256,
      config: {},
      configHash: "test",
      seed: 1
    });
    treeId = tree.id;
    const named = (id: string, parent: string, title: string, position = 0) =>
      topicRecord(id, parent, {
        role: "topic",
        title,
        nameState: "named",
        nameSource: "llm",
        nameLanguage: "en",
        position
      });
    // Science > Biology > Sleep, Wake; Science > Physics; Art. Notes 1-3 in Sleep, 4 in Biology,
    // 5 in Physics, 6 in Art, 8 in Wake; note 7 is unplaced; a source and note 6 share Art; note
    // 1 also has a secondary placement in Physics (rank 1: never counted).
    const built = await trees().bootstrapSnapshot({
      treeId,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics: [
        named(topic.science, rootId, "Science", 0),
        named(topic.art, rootId, "Art", 1),
        named(topic.biology, topic.science, "Biology", 0),
        named(topic.physics, topic.science, "Physics", 1),
        named(topic.sleep, topic.biology, "Sleep", 0),
        named(topic.wake, topic.biology, "Wake", 1)
      ],
      placements: [
        { item: itemKey("note", note.n1), placement: placementRecord(topic.sleep) },
        { item: itemKey("note", note.n1), placement: placementRecord(topic.physics, { rank: 1 }) },
        { item: itemKey("note", note.n2), placement: placementRecord(topic.sleep) },
        { item: itemKey("note", note.n3), placement: placementRecord(topic.sleep) },
        { item: itemKey("note", note.n4), placement: placementRecord(topic.biology) },
        { item: itemKey("note", note.n5), placement: placementRecord(topic.physics) },
        { item: itemKey("note", note.n6), placement: placementRecord(topic.art) },
        { item: itemKey("note", note.n8), placement: placementRecord(topic.wake) },
        { item: itemKey("source", keptSource), placement: placementRecord(topic.art) }
      ]
    });
    expect(built.kind).toBe("applied");
    cs.build = (built as { changeSetId: string }).changeSetId;
    // The scenario in apply order. A: a place, two moves, an unplace and a move and back.
    // B: one move. R: a rename of Biology. P: a proposal (never applied).
    cs.a = await apply("rebalance", [
      place(note.n7, topic.physics),
      move(note.n1, topic.sleep, topic.art),
      unplace(note.n6, topic.art),
      move(note.n2, topic.sleep, topic.physics),
      move(note.n2, topic.physics, topic.sleep, topic.sleep)
    ]);
    cs.b = await apply("rebalance", [move(note.n4, topic.biology, topic.physics)]);
    cs.r = await apply("rebalance", [await rename(topic.biology, "Life sciences")]);
    cs.p = await apply(
      "rebalance",
      [
        move(note.n3, topic.sleep, topic.art),
        unplace(note.n8, topic.wake),
        place(note.n6, topic.biology)
      ],
      "pending_review"
    );
    await seedLab();
  }

  const withoutId = <T extends { id: string }>(record: T): Omit<T, "id"> => {
    const copy: Partial<T> = { ...record };
    delete copy.id;
    return copy as Omit<T, "id">;
  };
  const created = (id: string, parent: string, title: string, position = 0): StructureEvent => ({
    op: "topic.create",
    topicId: id,
    before: null,
    after: withoutId(
      topicRecord(id, parent, {
        role: "topic",
        title,
        nameState: "named",
        nameSource: "llm",
        nameLanguage: "en",
        position
      })
    )
  });

  async function seedLab() {
    // Lab: Holder > Y (n9 n10), Y2 (n13), and Z (n11) under Holder, X (empty) under Holder.
    cs.labBuild = await apply("rebalance", [
      created(lab.holder, rootId, "Lab", 9),
      created(lab.x, lab.holder, "X", 0),
      created(lab.y, lab.holder, "Y", 1),
      created(lab.y2, lab.y, "Y2", 0),
      created(lab.z, lab.y, "Z", 1),
      created(lab.k, lab.holder, "K", 2),
      place(note.n9, lab.y),
      place(note.n10, lab.y),
      place(note.n11, lab.z),
      place(note.n13, lab.y2)
    ]);
    // W: an item unplaced and placed again in one change-set is one net move, Y to X.
    cs.w = await apply("rebalance", [unplace(note.n9, lab.y), place(note.n9, lab.x)]);
    // U: a move that is undone later: the undo is an applied change-set after it.
    cs.u = await apply("rebalance", [move(note.n10, lab.y, lab.x)]);
    const tree = (await trees().tree(treeId))!;
    const undone = await trees().undoChangeSet({
      treeId,
      changeSetId: cs.u!,
      titleKey: "topics.changeSets.undo"
    });
    expect(undone.kind).toBe("applied");
    cs.undo = (undone as { changeSetId: string }).changeSetId;
    expect(tree.generation).toBeGreaterThan(0);
    // D: a proposal the owner dismissed.
    cs.d = await apply("rebalance", [move(note.n11, lab.z, lab.x)], "pending_review");
    const dismissed = await trees().resolvePendingChangeSet({
      treeId,
      changeSetId: cs.d!,
      decision: "dismiss",
      expectedGeneration: (await trees().tree(treeId))!.generation
    });
    expect(dismissed.kind).toBe("dismissed");
    // V: Z moves from under Y to under X (the parent it left, Y, is no ancestor of X); then a sibling
    // appears later, in Lab, which the diff of V shows as today's tree has it.
    cs.v = await apply("rebalance", [
      {
        op: "topic.move",
        topicId: lab.z,
        before: { parentId: lab.y, position: 1 },
        after: { parentId: lab.x, position: 0 }
      }
    ]);
    cs.late = await apply("rebalance", [created(lab.late, lab.y, "Late", 5)]);
    // C: a note placed in K, deleted afterwards: its placement left without an event.
    cs.c = await apply("rebalance", [place(note.n12, lab.k)]);
    await db().query("delete from atomic_notes where id = $1", [note.n12]);
  }

  const place = (id: string, to: string): StructureEvent => ({
    op: "item.place",
    item: itemKey("note", id),
    topicId: to,
    before: null,
    after: placementRecord(to)
  });
  const unplace = (id: string, from: string): StructureEvent => ({
    op: "item.unplace",
    item: itemKey("note", id),
    topicId: from,
    before: placementRecord(from),
    after: null
  });
  /** A move; `fromMoved` is the topic the item had come from when this move starts (its stored hint). */
  const move = (
    id: string,
    from: string,
    to: string,
    fromMoved: string | null = null
  ): StructureEvent => ({
    op: "item.move",
    item: itemKey("note", id),
    topicId: to,
    before: placementRecord(from, { movedFromTopicId: fromMoved }),
    after: placementRecord(to, { movedFromTopicId: from })
  });

  async function rename(topicId: string, title: string): Promise<StructureEvent> {
    const records = await trees().readTreeRecords(treeId);
    const current = records.topics.find((entry) => entry.id === topicId)!;
    const before: TopicRenamePayload = {
      title: current.title,
      nameState: current.nameState,
      nameSource: current.nameSource,
      nameLanguage: current.nameLanguage,
      namedChangeSetId: current.namedChangeSetId,
      aliases: current.aliases
    };
    return { op: "topic.rename", topicId, before, after: { ...before, title } };
  }

  async function apply(
    origin: "rebalance",
    events: StructureEvent[],
    status: "applied" | "pending_review" = "applied"
  ): Promise<string> {
    const tree = (await trees().tree(treeId))!;
    const result = await trees().applyChangeSet({
      treeId,
      expectedGeneration: tree.generation,
      origin,
      titleKey: `topics.changeSets.${origin}`,
      status,
      events
    });
    expect(["applied", "pending"], JSON.stringify(result)).toContain(result.kind);
    return (result as { changeSetId: string }).changeSetId;
  }

  async function diff(name: string, includeSiblings = false) {
    const answer = ChangesDiffSchema.parse(
      await changes().diff("topic", cs[name]!, { includeSiblings })
    );
    if (answer.kind !== "topic") throw new Error("not a topic diff");
    const byId = new Map(answer.nodes.map((node) => [node.id, node]));
    const counts = (id: string) => {
      const node = byId.get(id) as TopicDiffNode;
      return [node.itemsBefore, node.itemsAfter];
    };
    return { answer, byId, counts };
  }

  const key = (flow: { from: string | null; to: string | null }) =>
    `${flow.from ?? "-"}>${flow.to ?? "-"}`;

  it("lists each moved item once by (from, to), the first before and the last after of its events", async () => {
    const { answer } = await diff("a");
    // Place (nothing -> Physics), a move (Sleep -> Art) and an unplace (Art -> nothing); note 2 moved
    // away and came back, so it contributes nothing, and note 1's secondary placement is no item.
    const expected = [
      { from: null, to: topic.physics, items: 1 },
      { from: topic.sleep, to: topic.art, items: 1 },
      { from: topic.art, to: null, items: 1 }
    ].sort((a, b) => (key(a) < key(b) ? -1 : 1));
    expect(answer.flows).toEqual(expected);
    expect(answer.flowsHidden).toBe(0);
    for (const flow of answer.flows) expect(flow.from).not.toBe(flow.to);
  });

  it("holds the flow invariant on every listed topic: in minus out is itemsAfter minus itemsBefore", async () => {
    for (const name of ["a", "b", "r", "p"]) {
      const { answer } = await diff(name);
      for (const node of answer.nodes) {
        const into = answer.flows.filter((flow) => flow.to === node.id);
        const out = answer.flows.filter((flow) => flow.from === node.id);
        const net =
          into.reduce((sum, flow) => sum + flow.items, 0) -
          out.reduce((sum, flow) => sum + flow.items, 0);
        expect(node.itemsAfter - node.itemsBefore, `${name} ${node.id}`).toBe(net);
      }
    }
  });

  it("reads an applied change-set back to its own time, not the tree as it is now", async () => {
    // A ran first: note 7 entered Physics, note 1 left Sleep; B then moved note 4 into Physics and
    // out of Biology, which A's counts must not show.
    const { counts } = await diff("a");
    expect(counts(topic.sleep)).toEqual([3, 2]);
    expect(counts(topic.physics)).toEqual([1, 2]);
    expect(counts(topic.art)).toEqual([2, 2]);
    expect(counts(topic.biology)).toEqual([1, 1]);
    const later = await diff("b");
    expect(later.counts(topic.physics)).toEqual([2, 3]);
    expect(later.counts(topic.biology)).toEqual([1, 0]);
  });

  it("reads a pending change-set against the tree as it is, adding what flows in and out", async () => {
    const { answer, counts } = await diff("p");
    // Now: Sleep holds notes 2 and 3, Art note 6's old place and the source, Wake note 8, Biology none.
    expect(counts(topic.sleep)).toEqual([2, 1]);
    expect(counts(topic.art)).toEqual([2, 3]);
    expect(counts(topic.wake)).toEqual([1, 0]);
    expect(counts(topic.biology)).toEqual([0, 1]);
    expect(answer.flows.map(key).sort()).toEqual(
      [`${topic.sleep}>${topic.art}`, `${topic.wake}>-`, `->${topic.biology}`].sort()
    );
    // Nothing of the proposal was applied.
    const tree = await trees().readTreeRecords(treeId);
    expect(tree.placements.some((entry) => entry.item === itemKey("note", note.n8))).toBe(true);
  });

  it("answers the same rows in the same order twice", async () => {
    for (const name of ["a", "p"]) {
      const first = await changes().diff("topic", cs[name]!, { includeSiblings: true });
      const second = await changes().diff("topic", cs[name]!, { includeSiblings: true });
      expect(second).toEqual(first);
    }
  });

  it("lists no sibling rows unless asked, and the unchanged siblings as context when asked", async () => {
    const plain = await diff("a");
    expect(plain.byId.has(topic.wake)).toBe(false);
    const wide = await diff("a", true);
    // Wake stands beside the changed Sleep and was left alone: a context node with equal counts.
    expect(wide.byId.get(topic.wake)).toMatchObject({
      change: "context",
      itemsIn: 0,
      itemsOut: 0,
      pathChanged: 0,
      parentBefore: topic.biology,
      parentAfter: topic.biology,
      titleAfter: "Wake"
    });
    expect(wide.counts(topic.wake)).toEqual([1, 1]);
    // Everything the plain read lists is still there, with the same numbers.
    for (const node of plain.answer.nodes) expect(wide.byId.get(node.id)).toEqual(node);
    // Wake stands beside Sleep; Lab, created after the change-set, beside Art and Science, as
    // today's tree has it.
    expect(
      wide.answer.nodes
        .filter((node) => !plain.byId.has(node.id))
        .map((node) => node.titleAfter)
        .sort()
    ).toEqual(["Lab", "Wake"]);
    expect(wide.answer.flows).toEqual(plain.answer.flows);
    // The shallowest first, ancestors before what hangs from them.
    const order = wide.answer.nodes.map((node) => node.id);
    expect(order.indexOf(topic.biology)).toBeLessThan(order.indexOf(topic.wake));
  });

  it("counts, on each listed topic, the notes of its subtree whose path changes", async () => {
    // A: note 7 gets a place under Physics and note 1 moves to Art; nothing was renamed.
    const a = await diff("a");
    const paths = (id: string) => a.byId.get(id)?.pathChanged;
    expect(paths(topic.physics)).toBe(1);
    expect(paths(topic.art)).toBe(1);
    expect(paths(topic.sleep)).toBe(0);
    expect(paths(topic.biology)).toBe(0);
    expect(paths(topic.science)).toBe(1);
    expect(paths(rootId)).toBe(2);
    // R renamed Biology: every note below it (Sleep's two and Wake's one) has a new path, counted in
    // Biology and in the ancestors that hang it from the root, though no note moved.
    const r = await diff("r");
    expect(r.answer.flows).toEqual([]);
    expect(r.byId.get(topic.biology)).toMatchObject({ change: "renamed", pathChanged: 3 });
    expect(r.byId.get(topic.science)?.pathChanged).toBe(3);
    expect(r.byId.get(rootId)?.pathChanged).toBe(3);
    const wide = await diff("r", true);
    expect(wide.byId.get(topic.physics)).toMatchObject({ change: "context", pathChanged: 0 });
    // A proposal rolls its notes up through the parents it would give.
    const p = await diff("p");
    expect(p.byId.get(topic.art)?.pathChanged).toBe(1);
    expect(p.byId.get(topic.biology)?.pathChanged).toBe(1);
  });

  /** A change-set written straight into the tables, with events that name topics and items by ID alone (events keep no foreign keys). */
  async function directSet(
    generationOffset: number,
    events: Array<{ op: string; topic: string; before?: unknown; after?: unknown; item?: string }>
  ): Promise<string> {
    const setId = randomUUID();
    const tree = (await trees().tree(treeId))!;
    await db().query(
      `insert into topic_change_sets (id, tree_id, origin, status, title_key, risk, generation, created_at, applied_at)
       values ($1, $2, 'rebalance', 'applied', 'topics.changeSets.rebalance', 'low', $3, now(), now())`,
      [setId, treeId, tree.generation + generationOffset]
    );
    for (const [seq, event] of events.entries())
      await db().query(
        `insert into topic_structure_events (change_set_id, seq, op, topic_id, item_kind, item_id, ref_topic_ids, before, after)
         values ($1, $2, $3, $4, $5, $6, $7::uuid[], $8::jsonb, $9::jsonb)`,
        [
          setId,
          seq,
          event.op,
          event.topic,
          event.item ? "note" : null,
          event.item ?? null,
          [event.topic],
          event.before ? JSON.stringify(event.before) : null,
          event.after ? JSON.stringify(event.after) : null
        ]
      );
    return setId;
  }

  const moved = (from: string | null, to: string | null, item = randomUUID()) => ({
    op: "item.move",
    topic: (to ?? from)!,
    item,
    before: from ? { topicId: from, rank: 0 } : null,
    after: to ? { topicId: to, rank: 0 } : null
  });

  it("caps the flows at 400 pairs, most items first, and counts the items beyond", async () => {
    // 20 source topics by 21 target topics, one item in each of the 420 pairs and a second item in
    // the first pair: 421 items, 41 listed topics, 400 pairs listed hold 401 items.
    const sources = Array.from({ length: 20 }, () => randomUUID());
    const targets = Array.from({ length: 21 }, () => randomUUID());
    const events = sources.flatMap((from) => targets.map((to) => moved(from, to)));
    events.push(moved(sources[0]!, targets[0]!));
    const setId = await directSet(1000, events);
    const answer = ChangesDiffSchema.parse(await changes().diff("topic", setId));
    if (answer.kind !== "topic") throw new Error("not a topic diff");
    expect(answer.flows).toHaveLength(changeSetReadLimits.diffFlowsMax);
    expect(answer.flows[0]).toEqual({ from: sources[0], to: targets[0], items: 2 });
    expect(answer.flowsHidden).toBe(20);
    const items = answer.flows.map((flow) => flow.items);
    expect([...items].sort((a, b) => b - a)).toEqual(items);
    for (let n = 2; n < answer.flows.length; n += 1) {
      const [left, right] = [answer.flows[n - 1]!, answer.flows[n]!];
      expect(key(left) < key(right)).toBe(true);
    }
    expect(answer.nodes.length).toBeLessThanOrEqual(changeSetReadLimits.diffNodesMax);
  });

  it("lists only flows whose ends are listed topics, and counts the rest in flowsHidden", async () => {
    // One source and 250 targets: 251 topics, 200 of them listed; the flows into the 51 that are not
    // listed are cut and counted.
    const source = randomUUID();
    const targets = Array.from({ length: 250 }, () => randomUUID());
    const setId = await directSet(
      1001,
      targets.map((to) => moved(source, to))
    );
    const answer = ChangesDiffSchema.parse(await changes().diff("topic", setId));
    if (answer.kind !== "topic") throw new Error("not a topic diff");
    const listed = new Set(answer.nodes.map((node) => node.id));
    expect(answer.nodes).toHaveLength(changeSetReadLimits.diffNodesMax);
    expect(answer.hidden).toBe(51);
    for (const flow of answer.flows) {
      expect(flow.from === null || listed.has(flow.from)).toBe(true);
      expect(flow.to === null || listed.has(flow.to)).toBe(true);
    }
    const listedItems = answer.flows.reduce((sum, flow) => sum + flow.items, 0);
    expect(listedItems + answer.flowsHidden).toBe(250);
    expect(answer.flowsHidden).toBeGreaterThan(0);
  });

  it("says when the flow invariant does not hold: flowsHidden above zero, or a count held at zero", async () => {
    // Items that were never placed (a synthetic change-set): the targets would have had -1 items.
    const synthetic = ChangesDiffSchema.parse(
      await changes().diff("topic", await directSet(1002, [moved(randomUUID(), randomUUID())]))
    );
    if (synthetic.kind !== "topic") throw new Error("not a topic diff");
    expect(synthetic.flowsHidden).toBe(0);
    expect(synthetic.countsClamped).toBe(true);
    // The note placed in K and deleted since: K would have had -1 items before, held at 0.
    const clamped = await diff("c");
    expect(clamped.answer.countsClamped).toBe(true);
    expect(clamped.counts(lab.k)).toEqual([0, 0]);
    // Every other scenario keeps its numbers exact.
    for (const name of ["a", "b", "r", "p", "w", "u", "d", "v"])
      expect((await diff(name)).answer.countsClamped, name).toBe(false);
  });

  it("reads an undone change-set back to its own time: the undo is a later applied change-set", async () => {
    const { answer, counts } = await diff("u");
    expect(answer.summary.status).toBe("undone");
    expect(answer.flows).toEqual([{ from: lab.y, to: lab.x, items: 1 }]);
    // Y holds note 9's old place no more (W moved it to X) and note 10, which U moved and its undo
    // brought back: at U's time Y held 1 note before and 0 after; X held 1 (note 9) before and 2 after.
    expect(counts(lab.y)).toEqual([1, 0]);
    expect(counts(lab.x)).toEqual([1, 2]);
  });

  it("reads a dismissed change-set as a proposal: the tree as it is plus its net flow", async () => {
    const { answer, counts } = await diff("d");
    expect(answer.summary.status).toBe("dismissed");
    expect(answer.flows).toEqual([{ from: lab.z, to: lab.x, items: 1 }]);
    const now = async (topicId: string) =>
      Number(
        (
          await db().query<{ n: string }>(
            "select count(*) n from topic_placements where topic_id = $1 and role = 'primary'",
            [topicId]
          )
        ).rows[0]!.n
      );
    expect(counts(lab.z)).toEqual([await now(lab.z), (await now(lab.z)) - 1]);
    expect(counts(lab.x)).toEqual([await now(lab.x), (await now(lab.x)) + 1]);
  });

  it("collapses an unplace and a place of one note inside one change-set into one net move", async () => {
    const { answer } = await diff("w");
    expect(answer.flows).toEqual([{ from: lab.y, to: lab.x, items: 1 }]);
    expect(answer.countsClamped).toBe(false);
  });

  it("gives the stay blocks of the parent a moved topic left, and shows a sibling created later as today's tree has it", async () => {
    const plain = await diff("v");
    // The plain diff is the diff it always was: neither the parent Z left nor its other child.
    expect(plain.byId.has(lab.y)).toBe(false);
    expect(plain.byId.has(lab.y2)).toBe(false);
    const wide = await diff("v", true);
    // Z left Y for X: Y is listed as context (the parent it left) with its other child Y2 as a stay
    // block; X holds no other topic; Late, created after V, stands beside X as today's tree has it.
    expect(wide.byId.get(lab.y)).toMatchObject({ change: "context" });
    expect(wide.byId.get(lab.y2)).toMatchObject({
      change: "context",
      parentAfter: lab.y,
      existedBefore: true,
      itemsBefore: 1,
      itemsAfter: 1
    });
    expect(wide.byId.get(lab.late)).toMatchObject({
      change: "context",
      parentAfter: lab.y,
      existedBefore: true
    });
    expect(wide.answer.siblingsHidden).toEqual({ topics: 0, items: 0 });
  });

  it("cuts siblings by room fairly across parents, and counts those left out with their items", async () => {
    // Two parents with 120 children each; one child of each is renamed by the change-set.
    const parentOne = lab.parentOne;
    const parentTwo = lab.parentTwo;
    const children: string[][] = [[], []];
    const events: StructureEvent[] = [
      created(parentOne, rootId, "Parent one", 20),
      created(parentTwo, rootId, "Parent two", 21)
    ];
    for (const [index, parent] of [parentOne, parentTwo].entries())
      for (let position = 0; position < 120; position += 1) {
        const child = randomUUID();
        children[index]!.push(child);
        events.push(created(child, parent, `Child ${index}-${position}`, position));
      }
    // A note in the last child of the first parent, which is among those left out.
    events.push(place(note.n14, children[0]![119]!));
    await apply("rebalance", events);
    const rename = (topicId: string) => ({
      op: "topic.rename",
      topic: topicId,
      before: { title: "Old" },
      after: { title: "New" }
    });
    const setId = await directSet(1003, [rename(children[0]![0]!), rename(children[1]![0]!)]);
    const wide = ChangesDiffSchema.parse(
      await changes().diff("topic", setId, { includeSiblings: true })
    );
    if (wide.kind !== "topic") throw new Error("not a topic diff");
    expect(wide.nodes).toHaveLength(changeSetReadLimits.diffNodesMax);
    const byParent = (parent: string) =>
      wide.nodes.filter((node) => node.change === "context" && node.parentAfter === parent);
    // 238 siblings, the room left under the bound (200 less the 5 nodes the change-set lists) is
    // 195: round robin gives each parent its first 97 and the parent that sorts first one more.
    const [one, two] = [byParent(parentOne).length, byParent(parentTwo).length];
    expect(one + two).toBe(195);
    expect(Math.abs(one - two)).toBe(1);
    expect(byParent(parentOne).some((node) => node.id === children[0]![1])).toBe(true);
    expect(byParent(parentOne).some((node) => node.id === children[0]![119])).toBe(false);
    expect(wide.siblingsHidden).toEqual({ topics: 43, items: 1 });
    // The same rows in the same order twice.
    expect(await changes().diff("topic", setId, { includeSiblings: true })).toEqual(
      await changes().diff("topic", setId, { includeSiblings: true })
    );
  });

  /** Notes beyond the fixed ones, copied from note 1's source and passage. */
  async function extraNotes(count: number): Promise<string[]> {
    const rows = await db().query<{ id: string }>(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status, supersession_status,
         ownership, created_from_source_item_id, owning_source_item_id, evidence_chunk_id,
         generation_provider, generation_model, generation_runtime, generation_prompt_version,
         generation_key, language, created_at, updated_at)
       select gen_random_uuid(), 'Extra ' || n, 'Body.', 'Idea.', 'active', 'current', 'source',
              s.created_from_source_item_id, s.owning_source_item_id, s.evidence_chunk_id,
              'seed', 'seed', 'local', 'seed', 'extra-' || gen_random_uuid() || n, 'en', now(), now()
         from atomic_notes s, generate_series(1, $2::int) n where s.id = $1
       returning id`,
      [note.n1, count]
    );
    return rows.rows.map((row) => row.id);
  }

  const renamePayload = (title: string) => ({
    title,
    nameState: "named" as const,
    nameSource: "llm" as const,
    nameLanguage: "en",
    namedChangeSetId: null,
    aliases: []
  });
  const renamed = (id: string, from: string, to: string): StructureEvent => ({
    op: "topic.rename",
    topicId: id,
    before: renamePayload(from),
    after: renamePayload(to)
  });

  it("gives every context row the depth below the root, ancestors first, through a retired topic and the left-parent seeds", async () => {
    // Root > A > B (retired) > C > D, A > E, A > LP. Seeds C and E share A; LP is a left parent.
    const [a, b, c, d, e, lp] = Array.from({ length: 6 }, () => randomUUID());
    await apply("rebalance", [
      created(a!, rootId, "Chain A", 30),
      created(b!, a!, "Chain B", 0),
      created(c!, b!, "Chain C", 0),
      created(d!, c!, "Chain D", 0),
      created(e!, a!, "Chain E", 1),
      created(lp!, a!, "Chain LP", 2)
    ]);
    await db().query("update topics set retired_at = now() where id = $1", [b]);
    const rows = (
      await db().query<{
        id: string;
        parentId: string | null;
        touched: boolean;
        retired: boolean;
        depth: number;
      }>(changeSetSql.topicContext, [[c, e], 16, [lp]])
    ).rows;
    const byId = new Map(rows.map((row) => [row.id, row]));
    // D is neither a seed nor an ancestor of one; the retired B still hangs C from A.
    expect([...byId.keys()].sort()).toEqual([rootId, a, b, c, e, lp].sort());
    expect(Object.fromEntries(rows.map((row) => [row.id, row.depth]))).toEqual({
      [rootId]: 0,
      [a!]: 1,
      [b!]: 2,
      [c!]: 3,
      [e!]: 2,
      [lp!]: 2
    });
    expect(byId.get(b!)).toMatchObject({ retired: true, touched: false });
    expect(byId.get(c!)).toMatchObject({ touched: true });
    expect(byId.get(lp!)).toMatchObject({ touched: false });
    // Ancestors come before what hangs from them in depth order, so the 200-node cap keeps them.
    const ordered = [...rows].sort((left, right) => left.depth - right.depth);
    for (const row of ordered)
      if (row.parentId) expect(byId.get(row.parentId)!.depth).toBe(row.depth - 1);
    // A chain deeper than the depth ceiling (corrupt data only) reads depth 0 here: the walk stops at
    // the ceiling and the node is not reached from the root (the earlier count read ceiling + 1).
  });

  it("counts a topic past the node cap's moves in the listed topic's numbers and in flowsHidden", async () => {
    // 210 renamed topics under the root (the cap lists 199 of them after the root) and a topic S below
    // the first, which sends 50 notes to T; T sorts first among the renamed (it takes in 50), S is deeper.
    const target = randomUUID();
    const first = randomUUID();
    const others = Array.from({ length: 208 }, () => randomUUID());
    const source = randomUUID();
    const notes = await extraNotes(50);
    const all = [target, first, ...others];
    await apply("rebalance", [
      ...all.map((id, index) => created(id, rootId, `Old ${index}`, 40 + index)),
      created(source, first, "Source", 0),
      ...notes.map((id) => place(id, source))
    ]);
    const setId = await apply("rebalance", [
      ...notes.map((id) => move(id, source, target)),
      ...all.map((id, index) => renamed(id, `Old ${index}`, `New ${index}`))
    ]);
    cs.capMove = setId;
    const { answer, byId } = await diff("capMove");
    expect(answer.nodes).toHaveLength(changeSetReadLimits.diffNodesMax);
    expect(byId.has(source)).toBe(false);
    expect(answer.hidden).toBeGreaterThan(0);
    // The listed topic counts all 50 notes; the flow from the unlisted topic is cut and counted.
    expect(byId.get(target)).toMatchObject({ itemsBefore: 0, itemsAfter: 50, itemsIn: 50 });
    expect(answer.flows).toEqual([]);
    expect(answer.flowsHidden).toBe(50);
    expect(answer.countsClamped).toBe(false);
  });

  it("counts the items the hidden siblings hold today, though a later change-set touched a shown one", async () => {
    // Q has 210 children; the change-set renames the first, so 197 siblings fit and 12 are left out.
    const parent = randomUUID();
    const children = Array.from({ length: 210 }, () => randomUUID());
    await apply("rebalance", [
      created(parent, rootId, "Siblings", 99),
      ...children.map((id, position) => created(id, parent, `Child ${position}`, position))
    ]);
    const setId = await apply("rebalance", [renamed(children[0]!, "Child 0", "Renamed child")]);
    cs.siblingBase = setId;
    // Later: one note into a shown sibling (position 1), three into the last, which is left out.
    const later = await extraNotes(4);
    await apply("rebalance", [
      place(later[0]!, children[1]!),
      place(later[1]!, children[209]!),
      place(later[2]!, children[209]!),
      place(later[3]!, children[209]!)
    ]);
    const { answer, byId } = await diff("siblingBase", true);
    expect(byId.get(children[1]!)).toMatchObject({ itemsBefore: 0, itemsAfter: 0 });
    expect(byId.has(children[209]!)).toBe(false);
    // Today the hidden siblings hold the three notes; the shown sibling's one note is not among them.
    expect(answer.siblingsHidden).toEqual({ topics: 12, items: 3 });
  });

  it("reads a change-set of a retired tree as it reads one of the active tree", async () => {
    const before = await changes().diff("topic", cs.a!, { includeSiblings: true });
    await db().query(
      "update topic_trees set status = 'retired', retired_at = now() where id = $1",
      [treeId]
    );
    const after = await changes().diff("topic", cs.a!, { includeSiblings: true });
    expect(after).toEqual(before);
  });
});
