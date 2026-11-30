import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import { createRelationMatchBacklogRepository } from "./relationMatchBacklogRepository.js";
import { createTopicTreeRepository } from "./topicTreeRepository.js";

// The unmatched sweep's query (F7) on a real database: the current notes with no match state in
// the active tree's space, minus those an import still carries, those with a MATCH job queued or
// running, and those whose sweep attempts are spent or still waiting out their backoff.
const workspace = resolve(import.meta.dirname, "../../../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

const flowTypes = ["atomic-note-generation", "atomic-note-matching", "ingestion"];
const matchType = "relation-match";
const hour = 3_600_000;
const bounds = { flowTypes, matchType, maxAttempts: 3, retryBaseMs: hour };

describe.skipIf(!sidecarInstalled)(
  "the unmatched sweep's notes on a real PostgreSQL database",
  () => {
    let workDir = "";
    let manager: PostgresSidecarManager | undefined;
    let pool: PgPool | undefined;
    const db = () => pool!;
    const space = "test:sweep:256";

    const seedSource = async (parentId: string | null = null) => {
      const id = randomUUID();
      await db().query(
        `insert into source_items (id, type, title, parent_source_item_id)
       values ($1, 'PersonalNote', 'Source', $2)`,
        [id, parentId]
      );
      return id;
    };

    const seedNote = async (
      sourceId: string,
      options: { status?: string; supersession?: string } = {}
    ) => {
      const documentId = randomUUID(),
        chunkId = randomUUID(),
        id = randomUUID();
      await db().query(
        `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, 'Doc', 'seed', $3)`,
        [documentId, sourceId, `hash-${documentId}`]
      );
      await db().query(
        `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'passage', $4)`,
        [chunkId, documentId, sourceId, `chunk-${chunkId}`]
      );
      await db().query(
        `insert into atomic_notes (id, title, body_markdown, idea_statement, status,
         supersession_status, ownership, created_from_source_item_id, owning_source_item_id,
         evidence_chunk_id, generation_provider, generation_model, generation_runtime,
         generation_prompt_version, generation_key, updated_at)
       values ($1, 'Title', 'Body.', 'Idea.', $2, $3, 'source', $4, $4, $5, 'seed', 'seed',
         'local', 'seed', $6, now() - interval '10 days')`,
        [
          id,
          options.status ?? "active",
          options.supersession ?? "current",
          sourceId,
          chunkId,
          `key-${id}`
        ]
      );
      return id;
    };

    const matched = (noteId: string, spaceKey = space) =>
      db().query(
        `insert into note_match_state (note_id, decider_key, space_key) values ($1, 'decider', $2)`,
        [noteId, spaceKey]
      );

    const insertJob = (input: {
      type: string;
      status: "queued" | "running" | "succeeded" | "failed" | "canceled";
      payload: Record<string, unknown>;
      subjectKey?: string | null;
      endedHoursAgo?: number;
    }) => {
      const ended = input.endedHoursAgo;
      return db().query(
        `insert into jobs (type, status, lane, payload, subject_key, finished_at, created_at)
       values ($1, $2::job_status, 'light', $3::jsonb, $4,
               case when $5::float8 is null then null
                    else now() - make_interval(secs => $5::float8 * 3600) end,
               now() - interval '1 day')`,
        [
          input.type,
          input.status,
          JSON.stringify(input.payload),
          input.subjectKey ?? null,
          ended ?? null
        ]
      );
    };

    const sweepAttempt = (noteId: string, status: "succeeded" | "failed", endedHoursAgo: number) =>
      insertJob({
        type: matchType,
        status,
        payload: { noteId, sweep: true, backlog: true },
        subjectKey: `note:${noteId}`,
        endedHoursAgo
      });

    const listed = async (limit = 100, afterNoteId: string | null = null) =>
      (
        await createRelationMatchBacklogRepository(db()).listUnmatched({
          ...bounds,
          afterNoteId,
          limit
        })
      ).map((row) => row.noteId);

    beforeAll(async () => {
      workDir = await mkdtemp(join(tmpdir(), "memora-match-sweep-"));
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, "data"),
        database: "memora_match_sweep",
        user: "memora_match_sweep",
        password: `match-sweep-${randomUUID()}`,
        startupTimeoutMs: 30_000,
        shutdownTimeoutMs: 10_000
      });
      const connection = await manager.start();
      pool = createPgPool({ connectionString: connection.connectionString, max: 4 });
      await runMigrations(pool, join(workspace, "packages/db/drizzle"), {
        seedFolder: join(workspace, "packages/db/seed")
      });
    }, 120_000);

    afterAll(async () => {
      if (pool) await closePgPool(pool);
      await manager?.stop();
      if (workDir) await rm(workDir, { recursive: true, force: true });
    });

    beforeEach(async () => {
      await db().query(
        `truncate jobs, note_match_state, atomic_notes, chunks, documents, source_items, topic_trees
       cascade`
      );
    });

    const activeTree = async (spaceKey = space) =>
      createTopicTreeRepository(db()).createTree({
        id: randomUUID(),
        rootId: randomUUID(),
        spaceKey,
        embeddingProvider: "test",
        embeddingModel: "test",
        embeddingRuntime: "none",
        dimensions: 256,
        config: {},
        configHash: "test",
        seed: 1
      });

    it("lists nothing while no tree is active", async () => {
      await seedNote(await seedSource());
      const repository = createRelationMatchBacklogRepository(db());
      await expect(repository.activeTreeSpaceKey()).resolves.toBeNull();
      await expect(listed()).resolves.toEqual([]);
    });

    it("lists the current notes with no state in the active space, each with its root", async () => {
      await activeTree();
      const root = await seedSource();
      const child = await seedSource(root);
      const unmatched = await seedNote(child);
      const otherSpace = await seedNote(root);
      const done = await seedNote(root);
      await seedNote(root, { status: "rejected" });
      await seedNote(root, { status: "archived" });
      await seedNote(root, { supersession: "superseded" });
      await matched(otherSpace, "test:old:256");
      await matched(done);

      await expect(createRelationMatchBacklogRepository(db()).activeTreeSpaceKey()).resolves.toBe(
        space
      );
      const rows = await createRelationMatchBacklogRepository(db()).listUnmatched({
        ...bounds,
        afterNoteId: null,
        limit: 100
      });
      expect(rows.map((row) => row.noteId).sort()).toEqual([unmatched, otherSpace].sort());
      expect(rows.every((row) => row.rootId === root)).toBe(true);
    });

    it("leaves a note to the import that still carries its source", async () => {
      await activeTree();
      const importing = await seedSource();
      const imported = await seedSource();
      const waiting = await seedNote(importing);
      const left = await seedNote(imported);
      await insertJob({
        type: "atomic-note-matching",
        status: "queued",
        payload: { sourceItemId: importing }
      });
      // A finished import job, and a running job of a kind outside the import's flow, hold nothing.
      await insertJob({
        type: "ingestion",
        status: "succeeded",
        payload: { sourceItemId: imported },
        endedHoursAgo: 1
      });
      await insertJob({
        type: "topic-place",
        status: "running",
        payload: { sourceItemId: imported }
      });

      expect(await listed()).toEqual([left]);
      await db().query(`update jobs set status = 'failed' where payload ->> 'sourceItemId' = $1`, [
        importing
      ]);
      expect((await listed()).sort()).toEqual([waiting, left].sort());
    });

    it("does not list a note whose MATCH job is queued or running", async () => {
      await activeTree();
      const source = await seedSource();
      const queued = await seedNote(source);
      const running = await seedNote(source);
      const free = await seedNote(source);
      await insertJob({
        type: matchType,
        status: "queued",
        payload: { noteId: queued },
        subjectKey: `note:${queued}`
      });
      await insertJob({
        type: matchType,
        status: "running",
        payload: { noteId: running },
        subjectKey: `note:${running}`
      });
      expect(await listed()).toEqual([free]);
    });

    it("spaces a note's sweep attempts by a doubling wait and stops after the last", async () => {
      await activeTree();
      const source = await seedSource();
      const fresh = await seedNote(source);
      const justFailed = await seedNote(source);
      const failedLongAgo = await seedNote(source);
      const twiceRecent = await seedNote(source);
      const twiceDue = await seedNote(source);
      const spent = await seedNote(source);
      const edited = await seedNote(source);
      await sweepAttempt(justFailed, "failed", 0.5);
      await sweepAttempt(failedLongAgo, "failed", 1.5);
      // The second attempt waits two hours after it ended; a success without a state counts too.
      await sweepAttempt(twiceRecent, "failed", 5);
      await sweepAttempt(twiceRecent, "succeeded", 1.5);
      await sweepAttempt(twiceDue, "failed", 5);
      await sweepAttempt(twiceDue, "succeeded", 2.5);
      for (const ago of [30, 20, 10]) await sweepAttempt(spent, "failed", ago);
      // An edit after the spent attempts starts them again.
      for (const ago of [30, 20, 10]) await sweepAttempt(edited, "failed", ago);
      await db().query(
        `update atomic_notes set updated_at = now() - interval '2 hours' where id = $1`,
        [edited]
      );
      await db().query(
        `update jobs set created_at = now() - interval '3 hours' where subject_key = $1`,
        [`note:${edited}`]
      );
      // A MATCH job the sweep did not queue (an edit's) is no attempt of the sweep.
      await insertJob({
        type: matchType,
        status: "failed",
        payload: { noteId: fresh },
        subjectKey: `note:${fresh}`,
        endedHoursAgo: 0.1
      });

      expect((await listed()).sort()).toEqual([fresh, failedLongAgo, twiceDue, edited].sort());
    });

    it("pages in note ID order after the cursor", async () => {
      await activeTree();
      const source = await seedSource();
      const ids = [];
      for (let n = 0; n < 5; n += 1) ids.push(await seedNote(source));
      ids.sort();
      expect(await listed(2)).toEqual(ids.slice(0, 2));
      expect(await listed(2, ids[1]!)).toEqual(ids.slice(2, 4));
      expect(await listed(2, ids[3]!)).toEqual(ids.slice(4));
    });
  }
);
