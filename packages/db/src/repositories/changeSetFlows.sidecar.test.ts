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
import { createChangeSetRepository } from "./changeSetRepository.js";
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
    n8: randomUUID()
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
    expect(wide.answer.nodes.length).toBe(plain.answer.nodes.length + 1);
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

  it("caps the flows at 400 pairs, most items first, and counts the items beyond", async () => {
    const setId = randomUUID();
    const tree = (await trees().tree(treeId))!;
    await db().query(
      `insert into topic_change_sets (id, tree_id, origin, status, title_key, risk, generation, created_at, applied_at)
       values ($1, $2, 'rebalance', 'applied', 'topics.changeSets.rebalance', 'low', $3, now(), now())`,
      [setId, treeId, tree.generation + 1000]
    );
    const rows: Array<[number, string | null, string | null, number]> = [];
    // 450 pairs of one item and one pair of three, each item a distinct note.
    for (let n = 0; n < 450; n += 1) rows.push([1, randomUUID(), randomUUID(), n]);
    const crowded = { from: randomUUID(), to: randomUUID() };
    for (let n = 0; n < 3; n += 1) rows.push([1, crowded.from, crowded.to, 450 + n]);
    for (const [, from, to, seq] of rows) {
      const itemId = randomUUID();
      const image = (topicId: string | null) =>
        topicId ? JSON.stringify({ topicId, rank: 0 }) : null;
      await db().query(
        `insert into topic_structure_events (change_set_id, seq, op, topic_id, item_kind, item_id, ref_topic_ids, before, after)
         values ($1, $2, 'item.move', $3, 'note', $4, $5::uuid[], $6::jsonb, $7::jsonb)`,
        [setId, seq, to, itemId, [from, to], image(from), image(to)]
      );
    }
    const answer = ChangesDiffSchema.parse(await changes().diff("topic", setId));
    if (answer.kind !== "topic") throw new Error("not a topic diff");
    expect(answer.flows).toHaveLength(changeSetReadLimits.diffFlowsMax);
    // The pair with three items leads; 451 pairs are 453 items, 400 pairs listed hold 402.
    expect(answer.flows[0]).toEqual({ from: crowded.from, to: crowded.to, items: 3 });
    expect(answer.flowsHidden).toBe(51);
    const items = answer.flows.map((flow) => flow.items);
    expect([...items].sort((a, b) => b - a)).toEqual(items);
    for (let n = 2; n < answer.flows.length; n += 1) {
      const [left, right] = [answer.flows[n - 1]!, answer.flows[n]!];
      expect(key(left) < key(right)).toBe(true);
    }
    expect(answer.nodes.length).toBeLessThanOrEqual(changeSetReadLimits.diffNodesMax);
  });
});
