import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { ChangesDiffSchema } from "@app/domain";
import { itemKey, placementRecord, topicRecord } from "@app/domain/topic-tree";
import type { StructureEvent } from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import { changeSetSql, createChangeSetRepository } from "./changeSetRepository.js";
import { createTopicTreeRepository } from "./topicTreeRepository.js";

// What the topic diff costs with its flows, counts, siblings and path changes (F6 T185), on a tree
// of realistic size: 30,000 notes placed in about 2,400 topics, a build that is one change-set of
// 32,000 events, and a rebuild-sized change-set of 3,000 item moves. The machine is shared and its
// load swings ten-fold, so each read is timed beside the floor of the diff's own older parts (the
// events, the per-event counts and the ancestors it always read), and the bar is how many floors
// the new parts add. `CHANGE_SET_FLOWS_REPORT=<file>` collects the lines; the plans' indexes are
// asserted for the rebuild-sized change-set and listed for the build.
//
// This file runs alone, after the parallel suite (`npm test` leaves it out and ends with
// `npm run test:timed`): beside a sidecar per worker the long statement slows more than its short
// floor, and the build read 40.7, then 60, 42 and 47 floors in three tries, against 20 alone (the
// exit proof's rehearsals, 2026-11-28). A ratio of two times is only a bound on a machine that is
// not running fifteen other databases.
const workspace = resolve(import.meta.dirname, "../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("the topic diff's cost on a library of 30,000 notes", () => {
  let workDir = "";
  let manager: PostgresSidecarManager | undefined;
  let pool: PgPool | undefined;
  const db = () => pool!;
  const trees = () => createTopicTreeRepository(db());
  let treeId = "";
  let rootId = "";
  let buildId = "";
  let rebuildId = "";
  let proposalId = "";
  const leaves: string[] = [];
  const areas: string[] = [];
  const noteIds: string[] = [];

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-change-set-flows-cost-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_change_set_flows_cost_test",
        user: "memora_change_set_flows_cost_test",
        password: `change-set-flows-cost-${randomUUID()}`,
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
    // 30,000 notes on one source passage (the diff never reads them; the placements need them).
    const sourceId = randomUUID();
    const documentId = randomUUID();
    const chunkId = randomUUID();
    await db().query(
      `insert into source_items (id, type, title, language, content_hash, created_at, updated_at)
       values ($1, 'Book', 'Cost', 'en', $2, now(), now())`,
      [sourceId, `content-${sourceId}`]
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
    const inserted = await db().query<{ id: string }>(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status, supersession_status,
         ownership, created_from_source_item_id, owning_source_item_id, evidence_chunk_id,
         generation_provider, generation_model, generation_runtime, generation_prompt_version,
         generation_key, language, created_at, updated_at)
       select gen_random_uuid(), 'Note ' || n, 'Body.', 'Idea.', 'active', 'current', 'source', $1, $1, $2,
              'seed', 'seed', 'local', 'seed', 'key-' || n, 'en', now(), now()
         from generate_series(1, 30000) n
       returning id`,
      [sourceId, chunkId]
    );
    noteIds.push(...inserted.rows.map((row) => row.id).sort());

    rootId = randomUUID();
    const tree = await trees().createTree({
      id: randomUUID(),
      rootId,
      spaceKey: "test:cost:256",
      embeddingProvider: "test",
      embeddingModel: "test",
      embeddingRuntime: "none",
      dimensions: 256,
      config: {},
      configHash: "test",
      seed: 1
    });
    treeId = tree.id;
    const topics = [];
    const named = (parent: string, title: string, position: number) => {
      const id = randomUUID();
      topics.push(
        topicRecord(id, parent, {
          role: "topic",
          title,
          nameState: "named",
          nameSource: "llm",
          nameLanguage: "en",
          position
        })
      );
      return id;
    };
    // 10 areas, 12 subtopics each, 19 leaves each: 10 + 120 + 2,280 topics.
    for (let area = 0; area < 10; area += 1) {
      const areaId = named(rootId, `Area ${area}`, area);
      areas.push(areaId);
      for (let sub = 0; sub < 12; sub += 1) {
        const subId = named(areaId, `Subject ${area}.${sub}`, sub);
        for (let leaf = 0; leaf < 19; leaf += 1)
          leaves.push(named(subId, `Topic ${area}.${sub}.${leaf}`, leaf));
      }
    }
    const built = await trees().bootstrapSnapshot({
      treeId,
      expectedGeneration: tree.generation,
      titleKey: "topics.changeSets.build",
      topics,
      placements: noteIds.map((id, index) => ({
        item: itemKey("note", id),
        placement: placementRecord(leaves[(index * 7919) % leaves.length]!)
      }))
    });
    expect(built.kind).toBe("applied");
    buildId = (built as { changeSetId: string }).changeSetId;
    // A rebuild-sized change-set: 3,000 notes move to the next leaf.
    const placementOf = new Map(
      noteIds.slice(0, 3000).map((id, index) => [id, leaves[(index * 7919) % leaves.length]!])
    );
    const moves: StructureEvent[] = [...placementOf].map(([id, from]) => ({
      op: "item.move",
      item: itemKey("note", id),
      topicId: leaves[(leaves.indexOf(from) + 1) % leaves.length]!,
      before: placementRecord(from),
      after: placementRecord(leaves[(leaves.indexOf(from) + 1) % leaves.length]!, {
        movedFromTopicId: from
      })
    }));
    rebuildId = await apply(moves, "applied");
    // A proposal of the same size, waiting for the owner.
    const proposal: StructureEvent[] = noteIds.slice(3000, 6000).map((id, index) => {
      const from = leaves[((index + 3000) * 7919) % leaves.length]!;
      const to = leaves[(leaves.indexOf(from) + 5) % leaves.length]!;
      return {
        op: "item.move",
        item: itemKey("note", id),
        topicId: to,
        before: placementRecord(from),
        after: placementRecord(to, { movedFromTopicId: from })
      };
    });
    proposalId = await apply(proposal, "pending_review");
    await db().query("analyze");
  }, 900_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    if (manager) await manager.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  async function apply(events: StructureEvent[], status: "applied" | "pending_review") {
    const tree = (await trees().tree(treeId))!;
    const result = await trees().applyChangeSet({
      treeId,
      expectedGeneration: tree.generation,
      origin: "rebalance",
      titleKey: "topics.changeSets.rebalance",
      status,
      events
    });
    expect(["applied", "pending"], JSON.stringify(result)).toContain(result.kind);
    return (result as { changeSetId: string }).changeSetId;
  }

  const median = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const p95Of = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!;
  const report = (line: string) => {
    console.info(line);
    if (process.env.CHANGE_SET_FLOWS_REPORT)
      appendFileSync(process.env.CHANGE_SET_FLOWS_REPORT, `${line}\n`);
  };

  /** The index names and scans of a statement's plan (EXPLAIN ANALYZE), and its time. */
  async function plan(text: string, values: unknown[]) {
    const rows = (
      await db().query<{ "QUERY PLAN": Array<{ Plan: Record<string, unknown> }> }>(
        `explain (analyze, format json) ${text}`,
        values
      )
    ).rows;
    const walk = (node: Record<string, unknown>, into: string[]) => {
      const relation = node["Relation Name"] ? ` on ${String(node["Relation Name"])}` : "";
      const index = node["Index Name"] ? ` using ${String(node["Index Name"])}` : "";
      into.push(`${String(node["Node Type"])}${relation}${index}`);
      for (const child of (node.Plans as Array<Record<string, unknown>> | undefined) ?? [])
        walk(child, into);
      return into;
    };
    return walk(rows[0]!["QUERY PLAN"][0]!.Plan, []);
  }

  /** Times the diff against the floor of the parts it always read. */
  async function measure(label: string, changeSetId: string, includeSiblings: boolean, runs = 7) {
    const repository = createChangeSetRepository(db());
    // The floor is the diff as it was before T185: the events, the per-event counts and the
    // ancestors of every touched topic.
    const floor = async () => {
      const events = (await db().query(changeSetSql.topicEvents, [changeSetId, 2000])).rows;
      const items = (await db().query(changeSetSql.topicItems, [changeSetId])).rows;
      const touched = [
        ...new Set([
          ...events.flatMap((event) => (event.topicId ? [event.topicId as string] : [])),
          ...items.flatMap((item) => (item.topicId ? [item.topicId as string] : []))
        ])
      ];
      if (touched.length > 0) await db().query(changeSetSql.topicContext, [touched, 16, []]);
    };
    await floor();
    await repository.diff("topic", changeSetId, { includeSiblings });
    const times: number[] = [];
    const floors: number[] = [];
    const ratios: number[] = [];
    for (let attempt = 0; attempt < runs; attempt += 1) {
      const floorStarted = performance.now();
      await floor();
      floors.push(performance.now() - floorStarted);
      const started = performance.now();
      ChangesDiffSchema.parse(await repository.diff("topic", changeSetId, { includeSiblings }));
      times.push(performance.now() - started);
      ratios.push(times.at(-1)! / floors.at(-1)!);
    }
    // Each run times the floor and the diff back to back, so the quietest run is the statements' own
    // cost: a busy machine (check:changed runs many PostgreSQL sidecars at once) inflates some runs,
    // a slower diff inflates them all. Alone it measured 5 floors; in parallel, a median of 64.
    const quietest = Math.min(...ratios);
    report(
      `changes.diff ${label}: p50 ${median(times).toFixed(1)} ms, p95 ${p95Of(times).toFixed(1)} ms (${runs} runs); floor median ${median(floors).toFixed(1)} ms; ${median(ratios).toFixed(1)} floors (quietest ${quietest.toFixed(1)})`
    );
    return { times, floors, ratio: quietest };
  }

  it("answers the rebuild-sized change-set and the proposal in a few floors, with the siblings", async () => {
    const applied = await measure("3,000 moves, applied, with flows and siblings", rebuildId, true);
    const pending = await measure(
      "3,000 moves, proposal, with flows and siblings",
      proposalId,
      true
    );
    const plain = await measure("3,000 moves, applied, no siblings", rebuildId, false);
    // The old parts (a scan of the change-set's events twice and the ancestors of every touched
    // topic) are the floor; the new parts are a handful of statements of the same shape.
    for (const result of [applied, pending, plain]) expect(result.ratio).toBeLessThan(25);
    const diff = ChangesDiffSchema.parse(
      await createChangeSetRepository(db()).diff("topic", rebuildId, { includeSiblings: true })
    );
    if (diff.kind !== "topic") throw new Error("not a topic diff");
    report(
      `changes.diff 3,000 moves: ${diff.nodes.length} nodes (${diff.hidden} hidden), ${diff.flows.length} flows (${diff.flowsHidden} hidden), siblings hidden ${JSON.stringify(diff.siblingsHidden)}`
    );
  }, 300_000);

  it("answers the build, a change-set of every placement, in bounded time", async () => {
    const build = await measure(
      "build of 30,000 placements, applied, with siblings",
      buildId,
      true
    );
    expect(build.ratio).toBeLessThan(40);
  }, 300_000);

  it("splits the time by statement, and names the plans' indexes", async () => {
    const touched = leaves.slice(0, 150);
    const listed = [...areas, ...touched, rootId];
    const spans: Array<[string, () => Promise<unknown>]> = [
      [
        "topicEvents + topicItems (the floor)",
        async () => {
          await db().query(changeSetSql.topicEvents, [rebuildId, 2000]);
          await db().query(changeSetSql.topicItems, [rebuildId]);
        }
      ],
      [
        "topicFlows (flows and the per-topic net)",
        () => db().query(changeSetSql.topicFlows, [rebuildId, 400, listed])
      ],
      ["topicPrimary", () => db().query(changeSetSql.topicPrimary, [listed])],
      ["topicLaterDelta", () => db().query(changeSetSql.topicLaterDelta, [rebuildId, listed])],
      [
        "topicLaterDelta of the build (all the later history)",
        () => db().query(changeSetSql.topicLaterDelta, [buildId, listed])
      ],
      [
        "topicPathChanged (no renamed topic)",
        () =>
          db().query(changeSetSql.topicPathChanged, [
            rebuildId,
            listed,
            [],
            16,
            listed,
            listed.map(() => null)
          ])
      ],
      [
        "topicSiblings",
        () => db().query(changeSetSql.topicSiblings, [rebuildId, areas, listed, 50])
      ],
      [
        "topicSiblingTotals",
        () => db().query(changeSetSql.topicSiblingTotals, [rebuildId, areas, listed])
      ]
    ];
    const shares: string[] = [];
    for (const [label, run] of spans) {
      await run();
      const times: number[] = [];
      for (let attempt = 0; attempt < 7; attempt += 1) {
        const started = performance.now();
        await run();
        times.push(performance.now() - started);
      }
      shares.push(
        `${label}: p50 ${median(times).toFixed(2)} ms, p95 ${p95Of(times).toFixed(2)} ms`
      );
    }
    report(
      `changes.diff by statement, 3,000-move change-set, ${listed.length} listed topics:\n  ${shares.join("\n  ")}`
    );

    // The plans: the rebuild-sized change-set reads its own events by the primary key, never the table.
    const eventsPk = "topic_structure_events_change_set_id_seq_pk";
    const flowsPlan = await plan(changeSetSql.topicFlows, [rebuildId, 400, listed]);
    const pathPlan = await plan(changeSetSql.topicPathChanged, [
      rebuildId,
      listed,
      [areas[0]!],
      16,
      listed,
      listed.map(() => null)
    ]);
    const laterPlan = await plan(changeSetSql.topicLaterDelta, [rebuildId, listed]);
    const siblingPlan = await plan(changeSetSql.topicSiblings, [rebuildId, areas, listed, 50]);
    const primaryPlan = await plan(changeSetSql.topicPrimary, [listed]);
    for (const [label, lines] of Object.entries({
      topicFlows: flowsPlan,
      topicPathChanged: pathPlan,
      topicLaterDelta: laterPlan,
      topicSiblings: siblingPlan,
      topicPrimary: primaryPlan
    }))
      report(
        `plan ${label}: ${[...new Set(lines.filter((line) => /Scan/u.test(line)))].join("; ")}`
      );
    expect(flowsPlan.some((line) => line.includes(eventsPk))).toBe(true);
    expect(pathPlan.some((line) => line.includes(eventsPk))).toBe(true);
    expect(siblingPlan.some((line) => line.includes("topics_children_idx"))).toBe(true);
    expect(flowsPlan.some((line) => line.startsWith("Seq Scan on topic_structure_events"))).toBe(
      false
    );
  }, 300_000);
});
