import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePgPool, createPgPool, type PgPool } from "../client.js";
import { runMigrations } from "../migrations.js";
import { PostgresSidecarManager, resolvePostgresSidecarPaths } from "../sidecar/index.js";
import {
  createLibraryRowsRepository,
  encodeLibraryPartsCursor,
  libraryPartLabelMax,
  libraryPartsStatement,
  libraryPartTitleMax,
  type LibraryPart
} from "./libraryRowsRepository.js";

// `library.parts` on a real PostgreSQL (F6 T247, D47): a book's numbered, unnumbered and unplaced
// chapters, a journal's articles, paging across equal keys, what is not a container, and 10k parts
// for the latency report.
const workspace = resolve(import.meta.dirname, "../../../..");
const migrationsFolder = join(workspace, "packages/db/drizzle");
const sidecar = resolvePostgresSidecarPaths({ cwd: workspace, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

describe.skipIf(!sidecarInstalled)("library.parts on a real database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let library: ReturnType<typeof createLibraryRowsRepository>;

  const book = randomUUID();
  const otherBook = randomUUID();
  const journal = randomUUID();
  const loneNote = randomUUID();
  const lengthy = randomUUID();
  const lengthyPart = randomUUID();
  const ids = {
    c1: randomUUID(),
    c2: randomUUID(),
    section: randomUUID(),
    c3: randomUUID(),
    tied: randomUUID(),
    dropped: randomUUID(),
    u1: randomUUID(),
    u2: randomUUID(),
    u3: randomUUID()
  };
  const articles = [randomUUID(), randomUUID(), randomUUID()];
  const documents = new Map<string, string>();
  const chunkOf = new Map<string, string>();

  async function source(
    id: string,
    title: string,
    type: string,
    options: {
      parent?: string;
      descriptor?: Record<string, unknown>;
      updated?: string;
      created?: string;
      title?: string;
    } = {}
  ) {
    await pool.query(
      `insert into source_items (id, type, title, language, content_hash, parent_source_item_id,
         metadata, created_at, updated_at)
       values ($1, $2::source_item_type, $3, 'en', $4, $5, $6::jsonb,
         coalesce($8::timestamptz, now()), coalesce($7::timestamptz, now()))`,
      [
        id,
        type,
        title,
        `hash-${id}`,
        options.parent ?? null,
        JSON.stringify(options.descriptor ? { descriptor: options.descriptor } : {}),
        options.updated ?? null,
        options.created ?? null
      ]
    );
    const document = randomUUID();
    const chunk = randomUUID();
    documents.set(id, document);
    chunkOf.set(id, chunk);
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values ($1, $2, $3, 'text', $4)`,
      [document, id, title, `doc-${id}`]
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'Passage text.', $4)`,
      [chunk, document, id, `chunk-${chunk}`]
    );
  }

  async function notes(sourceId: string, count: number, chunk = chunkOf.get(sourceId)!) {
    for (let index = 0; index < count; index += 1) {
      const id = randomUUID();
      await pool.query(
        `insert into atomic_notes (id, title, body_markdown, idea_statement, status,
           supersession_status, ownership, created_from_source_item_id, owning_source_item_id,
           evidence_chunk_id, generation_provider, generation_model, generation_runtime,
           generation_prompt_version, generation_key, language)
         values ($1::uuid, 'Note', 'Body.', 'Idea', 'active', 'current', 'source', $2, $2, $3,
           'seed', 'seed', 'local', 'seed', $1::uuid::text, 'en')`,
        [id, sourceId, chunk]
      );
    }
  }

  async function run(sourceId: string, status: string, created: string) {
    await pool.query(
      `insert into ingestion_runs (source_item_id, status, current_stage, stages_checkpoint,
         effective_stages, created_at)
       values ($1, $2::ingestion_run_status, 'atomicNotes', '{}'::jsonb, '[]'::jsonb, $3::timestamptz)`,
      [sourceId, status, created]
    );
  }

  /**
   * A structure of `root` at `revision`, with one division per `[child, position, parentChild?]`;
   * a division with a parent child sits under the division that child has in this structure.
   */
  async function structure(
    root: string,
    revision: number,
    status: string,
    placed: Array<[string, number] | [string, number, string]>
  ) {
    const structureId = randomUUID();
    await pool.query(
      `insert into document_structures (id, root_source_item_id, root_document_id, format,
         detector_version, status, overall_confidence, revision)
       values ($1, $2, $3, 'pdf', 'test', $4::document_structure_status, 1, $5)`,
      [structureId, root, documents.get(root), status, revision]
    );
    const divisionOf = new Map<string, string>();
    for (const [child, position, parentChild] of placed) {
      const { rows } = await pool.query<{ id: string }>(
        `insert into document_divisions (stable_id, structure_id, parent_division_id,
           child_source_item_id, kind, title, level, position, start_selector, end_selector, confidence)
         values (gen_random_uuid(), $1, $2, $3, 'chapter', 'Chapter', $4, $5, '{}'::jsonb, '{}'::jsonb, 1)
         returning id`,
        [
          structureId,
          parentChild ? divisionOf.get(parentChild)! : null,
          child,
          parentChild ? 1 : 0,
          position
        ]
      );
      divisionOf.set(child, rows[0]!.id);
    }
  }

  const pageIds = (page: { parts: LibraryPart[] }) => page.parts.map((part) => part.id);
  const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  // Placed parts by position, then the unplaced in the order they were created (equal instants by id).
  const bookOrder = () => [
    ids.c1,
    ids.c2,
    ids.c3,
    ids.u3,
    ids.tied,
    ...[ids.u1, ids.u2].sort(byId),
    ids.dropped
  ];

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-library-parts-"));
    let connection: Awaited<ReturnType<PostgresSidecarManager["start"]>> | undefined;
    for (let attempt = 1; !connection; attempt += 1) {
      manager = new PostgresSidecarManager({
        binDir: sidecar.binDir,
        dataDir: join(workDir, `data-${attempt}`),
        database: "memora_library_parts_test",
        user: "memora_library_parts_test",
        password: `library-parts-${randomUUID()}`,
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
    await runMigrations(pool, migrationsFolder);
    library = createLibraryRowsRepository(pool);

    await source(book, "A book", "Book");
    await source(otherBook, "Another book", "Book");
    await source(journal, "A journal issue", "PeriodicalIssue");
    await source(loneNote, "A note", "PersonalNote");
    const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, "0")}.000000Z`;
    const chapter = (
      id: string,
      title: string,
      created: string,
      descriptor?: Record<string, unknown>
    ) =>
      source(id, title, "BookChapter", {
        parent: book,
        created,
        ...(descriptor ? { descriptor } : {}),
        updated: "2026-02-03T04:05:06.123456Z"
      });
    await chapter(ids.c1, "Chapter one", at(10), {
      type: "BookChapter",
      chapterNumber: "1",
      pages: { start: "ix", end: "20" }
    });
    await chapter(ids.c2, "Chapter two", at(11), { type: "BookChapter", chapterNumber: "II" });
    await chapter(ids.c3, "An unnumbered chapter", at(12));
    // The unplaced parts, made in this order (`u1` and `u2` in the same instant): u3, tied, u1 and
    // u2, dropped. The ids say nothing about it.
    await chapter(ids.u3, "Unplaced three", at(20));
    await chapter(ids.tied, "A chapter placed only by another book's structure", at(21));
    await chapter(ids.u1, "Unplaced one", at(22));
    await chapter(ids.u2, "Unplaced two", at(22));
    await chapter(ids.dropped, "A chapter revision 2 dropped", at(23));
    await source(ids.section, "Section of chapter two", "DocumentSection", {
      parent: ids.c2,
      descriptor: { type: "DocumentSection", sectionNumber: "2.1" }
    });
    for (const [index, id] of articles.entries())
      await source(id, `Article ${id.slice(0, 4)}`, "StandaloneArticle", {
        parent: journal,
        created: at(30 + index),
        descriptor: { type: "StandaloneArticle", pages: { start: "12" } }
      });
    // A part whose stored strings are longer than the page hands out.
    await source(lengthy, "A container", "Book");
    await source(lengthyPart, "T".repeat(1500), "BookChapter", {
      parent: lengthy,
      descriptor: {
        type: "BookChapter",
        chapterNumber: "N".repeat(300),
        pages: { start: "P".repeat(300) }
      }
    });

    // Placement: only the book's own latest materialized structure places its parts. Revision 1 is
    // still `materialized` (re-materializing does not supersede it): the chapter revision 2 dropped
    // keeps no position, and neither revision 1's positions of the others nor a draft count. Another
    // book's structure that holds `tied` and `c2` at its top level places neither of them here.
    await structure(book, 1, "materialized", [
      [ids.c1, 5],
      [ids.c2, 9],
      [ids.dropped, 3]
    ]);
    await structure(book, 2, "materialized", [
      [ids.c1, 0],
      [ids.c2, 1],
      [ids.c3, 2]
    ]);
    await structure(book, 3, "draft", [[ids.c1, 99]]);
    // Chapter two's own parts: its section sits under chapter two's division of this structure.
    await structure(otherBook, 1, "materialized", [
      [ids.tied, 2],
      [ids.c2, 0],
      [ids.section, 4, ids.c2]
    ]);

    await run(ids.c1, "succeeded", "2026-01-01T00:00:00Z");
    await run(ids.c2, "succeeded", "2026-01-01T00:00:00Z");
    await run(ids.c2, "running", "2026-01-02T00:00:00Z");
    await run(ids.c3, "failed", "2026-01-01T00:00:00Z");

    await notes(ids.c1, 2);
    // A note of a superseded document no longer counts.
    const oldDocument = randomUUID();
    const oldChunk = randomUUID();
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash, metadata)
       values ($1, $2, 'Old', 'text', 'old-doc', jsonb_build_object('supersededByDocumentId', $3::text))`,
      [oldDocument, ids.c1, documents.get(ids.c1)]
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       values ($1, $2, $3, 0, 'Old passage.', 'old-chunk')`,
      [oldChunk, oldDocument, ids.c1]
    );
    await notes(ids.c1, 1, oldChunk);
    await notes(ids.c2, 1);
    await notes(ids.section, 3);
  }, 300_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    await manager?.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("reads a book's numbered, unnumbered and unplaced chapters in structure order", async () => {
    const page = await library.parts({ parentId: book });
    expect(pageIds(page)).toEqual(bookOrder());
    expect(page.next).toBeUndefined();
    const part = (id: string) => page.parts.find((entry) => entry.id === id)!;
    expect(part(ids.c1)).toEqual({
      id: ids.c1,
      title: "Chapter one",
      type: "BookChapter",
      structurePosition: 0,
      number: "1",
      firstPage: "ix",
      // The superseded document's note is not current.
      noteCount: 2,
      processingStatus: "succeeded",
      createdAt: "2026-01-01T00:00:10.000000Z",
      updatedAt: "2026-02-03T04:05:06.123456Z"
    });
    // The newest materialized revision places it, and its section's notes are its own.
    expect(part(ids.c2)).toMatchObject({
      structurePosition: 1,
      number: "II",
      firstPage: null,
      noteCount: 4,
      processingStatus: "running"
    });
    expect(part(ids.c3)).toMatchObject({
      structurePosition: 2,
      number: null,
      firstPage: null,
      noteCount: 0,
      processingStatus: "failed"
    });
    expect(part(ids.u1)).toMatchObject({
      structurePosition: null,
      number: null,
      noteCount: 0,
      processingStatus: "pending"
    });
    // A part of a part is not a part of the book.
    expect(page.parts.find((entry) => entry.id === ids.section)).toBeUndefined();
    expect(page.parts).toHaveLength(8);
    // Parts nobody places: another root's structure, a revision that dropped them, a draft.
    for (const id of [ids.tied, ids.dropped, ids.u1])
      expect(part(id).structurePosition, id).toBeNull();
  });

  it("reads a journal's articles, which have no number and no structure", async () => {
    const page = await library.parts({ parentId: journal });
    // Neither numbered nor placed: the articles come in the order they were created.
    expect(pageIds(page)).toEqual(articles);
    for (const part of page.parts)
      expect(part).toMatchObject({
        type: "StandaloneArticle",
        structurePosition: null,
        number: null,
        firstPage: "12",
        noteCount: 0,
        processingStatus: "pending"
      });
    // A section's own number is read for the section.
    // Its structure position comes from the structure that holds its container's division.
    expect((await library.parts({ parentId: ids.c2 })).parts[0]).toMatchObject({
      type: "DocumentSection",
      number: "2.1",
      structurePosition: 4,
      noteCount: 3
    });
  });

  it("clips a stored value longer than the page's bounds instead of failing the page", async () => {
    const [part] = (await library.parts({ parentId: lengthy })).parts;
    expect(part!.title).toBe("T".repeat(libraryPartTitleMax));
    expect(part!.number).toBe("N".repeat(libraryPartLabelMax));
    expect(part!.firstPage).toBe("P".repeat(libraryPartLabelMax));
  });

  it("pages in structure order then creation order, across equal keys and equal instants", async () => {
    const expected = bookOrder();
    expect(pageIds(await library.parts({ parentId: book }))).toEqual(expected);
    for (const limit of [1, 2, 3, 5, 7, 8, 100]) {
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await library.parts({ parentId: book, limit, ...(cursor ? { cursor } : {}) });
        expect(page.parts.length).toBeLessThanOrEqual(limit);
        seen.push(...pageIds(page));
        cursor = page.next;
        pages += 1;
      } while (cursor);
      expect(seen, `limit ${limit}`).toEqual(expected);
      expect(pages).toBe(Math.ceil(8 / limit));
    }
    // Page two of three starts among the unplaced parts, in the order they were made, and the
    // boundary of page three falls between `u1` and `u2`, which were made in the same instant.
    const first = await library.parts({ parentId: book, limit: 3 });
    const second = await library.parts({ parentId: book, limit: 3, cursor: first.next! });
    expect(first.parts.map((part) => part.structurePosition)).toEqual([0, 1, 2]);
    expect(pageIds(second)).toEqual(expected.slice(3, 6));
    expect(second.parts.map((part) => part.structurePosition)).toEqual([null, null, null]);
    const tail = await library.parts({
      parentId: book,
      limit: 1,
      cursor: encodeLibraryPartsCursor(
        book,
        2_147_483_647,
        "2026-01-01T00:00:22.000000Z",
        [ids.u1, ids.u2].sort(byId)[0]!
      )
    });
    expect(pageIds(tail)).toEqual([[ids.u1, ids.u2].sort(byId)[1]!]);
    // The cursor carries the part's key, creation instant and id.
    expect(JSON.parse(Buffer.from(first.next!, "base64url").toString("utf8"))).toEqual([
      "parts",
      book,
      2,
      "2026-01-01T00:00:12.000000Z",
      ids.c3
    ]);
  });

  it("answers an empty page for a part with no parts, a note and an id that names nothing", async () => {
    for (const parentId of [ids.c1, loneNote, randomUUID()])
      await expect(library.parts({ parentId })).resolves.toEqual({ parts: [] });
  });

  it("refuses a cursor that is malformed or made for another container", async () => {
    const first = await library.parts({ parentId: book, limit: 1 });
    await expect(library.parts({ parentId: journal, cursor: first.next! })).rejects.toThrow(
      "errors.common.validationFailed"
    );
    const lastId = ids.u1;
    const instant = "2026-01-01T00:00:00.000000Z";
    for (const cursor of [
      "***",
      Buffer.from("[]").toString("base64url"),
      Buffer.from("not json").toString("base64url"),
      encodeLibraryPartsCursor(book, -1, instant, lastId),
      encodeLibraryPartsCursor(book, 1.5, instant, lastId),
      encodeLibraryPartsCursor(book, 3_000_000_000, instant, lastId),
      encodeLibraryPartsCursor(book, 1, instant, "not-a-uuid"),
      // A forged instant: not an instant, no microseconds, not in UTC, a date only.
      encodeLibraryPartsCursor(book, 1, "yesterday", lastId),
      encodeLibraryPartsCursor(book, 1, "2026-01-01T00:00:00Z", lastId),
      encodeLibraryPartsCursor(book, 1, "2026-01-01T00:00:00.000000+02:00", lastId),
      encodeLibraryPartsCursor(book, 1, "2026-01-01", lastId),
      // The form of the first version, with no instant, and another read's cursor.
      Buffer.from(JSON.stringify(["parts", book, 1, lastId])).toString("base64url"),
      Buffer.from(JSON.stringify(["rows", book, 1, instant, lastId])).toString("base64url")
    ])
      await expect(library.parts({ parentId: book, cursor }), cursor).rejects.toThrow(
        "errors.common.validationFailed"
      );
  });

  it("reads 10k parts of one book a page at a time, and reports its latency", async () => {
    const huge = randomUUID();
    await source(huge, "A very large book", "Book");
    // Other root sources keep the parent index selective, as it is in a library of many sources.
    await pool.query(
      `insert into source_items (id, type, title, language, content_hash, metadata)
       select gen_random_uuid(), 'Book', 'Other ' || n, 'en', 'other-' || n, '{}'::jsonb
         from generate_series(1, 10000) n`
    );
    await pool.query(
      `insert into source_items (id, type, title, language, content_hash, parent_source_item_id,
         metadata, created_at, updated_at)
       select gen_random_uuid(), 'BookChapter', 'Part ' || n, 'en', 'part-' || n, $1,
              jsonb_build_object('descriptor', jsonb_build_object('chapterNumber', n::text)),
              timestamptz '2025-01-01' + (n || ' minutes')::interval,
              timestamptz '2025-01-01' + (n || ' minutes')::interval
         from generate_series(1, 10000) n`,
      [huge]
    );
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       select gen_random_uuid(), s.id, s.title, 'text', 'doc-' || s.content_hash
         from source_items s where s.content_hash like 'part-%'`
    );
    await pool.query(
      `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
       select gen_random_uuid(), d.id, d.source_item_id, 0, 'Passage.', 'chunk-' || d.content_hash
         from documents d where d.content_hash like 'doc-part-%'`
    );
    await pool.query(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, status, supersession_status,
         ownership, created_from_source_item_id, owning_source_item_id, evidence_chunk_id,
         generation_provider, generation_model, generation_runtime, generation_prompt_version,
         generation_key, language)
       select gen_random_uuid(), 'Note', 'Body.', 'Idea', 'active', 'current', 'source',
              c.source_item_id, c.source_item_id, c.id, 'seed', 'seed', 'local', 'seed',
              c.id::text || '-' || k, 'en'
         from chunks c cross join generate_series(1, 3) k where c.content_hash like 'chunk-doc-part-%'`
    );
    await pool.query(
      `insert into ingestion_runs (source_item_id, status, current_stage, stages_checkpoint, effective_stages)
       select s.id, 'succeeded', 'atomicNotes', '{}'::jsonb, '[]'::jsonb
         from source_items s where s.content_hash like 'part-%'`
    );
    // Three quarters of the parts are placed, the rest are not.
    await pool.query(
      `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
       values (gen_random_uuid(), $1, 'Structure root', 'text', 'doc-structure-root')`,
      [huge]
    );
    const structureId = randomUUID();
    await pool.query(
      `insert into document_structures (id, root_source_item_id, root_document_id, format,
         detector_version, status, overall_confidence, revision)
       select $1, $2, d.id, 'pdf', 'test', 'materialized', 1, 1
         from documents d where d.content_hash = 'doc-structure-root'`,
      [structureId, huge]
    );
    await pool.query(
      `insert into document_divisions (stable_id, structure_id, child_source_item_id, kind, title,
         level, position, start_selector, end_selector, confidence)
       select gen_random_uuid(), $1, s.id, 'chapter', 'Chapter', 0,
              (row_number() over (order by s.created_at))::int - 1, '{}'::jsonb, '{}'::jsonb, 1
         from source_items s
        where s.parent_source_item_id = $2 and right(s.content_hash, 1) <> '3'`,
      [structureId, huge]
    );
    await pool.query("analyze");

    // The children are found by the parent index, never by a pass over the sources, and the
    // positions by the child index of the divisions.
    // (A book holding half of the library's sources, as this one does, is read by a pass over it,
    // which is the cheaper plan there; a normal book is selective and uses the index.)
    const { rows: plan } = await pool.query<{ "QUERY PLAN": string }>(
      `explain ${libraryPartsStatement}`,
      [book, null, null, null, 100]
    );
    const text = plan.map((row) => row["QUERY PLAN"]).join("\n");
    expect(text).toContain("source_items_parent_source_item_id_idx");
    expect(text).toContain("document_divisions_child_source_idx");
    expect(text).toContain("ingestion_runs_source_item_id_idx");
    // The notes are probed by their source, member by member, never hashed from every note.
    expect(text).not.toMatch(/Seq Scan on atomic_notes/u);

    // The whole book, 100 at a time: each part once, in order.
    const walked: LibraryPart[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await library.parts({
        parentId: huge,
        limit: 100,
        ...(cursor ? { cursor } : {})
      });
      walked.push(...page.parts);
      cursor = page.next;
      pages += 1;
    } while (cursor);
    expect(walked).toHaveLength(10_000);
    expect(new Set(walked.map((part) => part.id)).size).toBe(10_000);
    expect(pages).toBe(100);
    expect(walked.every((part) => part.noteCount === 3)).toBe(true);
    const placed = walked.filter((part) => part.structurePosition !== null);
    expect(placed.map((part) => part.structurePosition)).toEqual(placed.map((_, index) => index));
    expect(walked.slice(0, placed.length)).toEqual(placed);

    // Time, beside the floor of any top-N over the same children with no position, status or note
    // count (the same yardstick as `library.rows`: the machine is shared and its load swings).
    const median = (values: number[]) =>
      [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
    const p95Of = (values: number[]) =>
      [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]!;
    const floor = () =>
      pool.query(
        `select c.id, c.title, c.type::text, c.updated_at from source_items c
          where c.parent_source_item_id = $1 order by c.id limit 101`,
        [huge]
      );
    const middle = (await library.parts({ parentId: huge, limit: 100 })).next!;
    const measure = async (label: string, work: () => Promise<unknown>, runs: number) => {
      await floor();
      await work();
      const times: number[] = [];
      const floors: number[] = [];
      const ratios: number[] = [];
      for (let attempt = 0; attempt < runs; attempt += 1) {
        const floorStarted = performance.now();
        await floor();
        floors.push(performance.now() - floorStarted);
        const started = performance.now();
        await work();
        times.push(performance.now() - started);
        ratios.push(times.at(-1)! / floors.at(-1)!);
      }
      const line = `library.parts 10k ${label}: p95 ${p95Of(times).toFixed(1)} ms (median ${median(times).toFixed(1)}, ${runs} runs); floor median ${median(floors).toFixed(1)} ms; ${median(ratios).toFixed(1)} floors`;
      console.info(line);
      if (process.env.LIBRARY_ROWS_REPORT)
        appendFileSync(process.env.LIBRARY_ROWS_REPORT, `${line}\n`);
      return median(ratios);
    };
    const first = await measure(
      "first page of 100",
      () => library.parts({ parentId: huge, limit: 100 }),
      15
    );
    const next = await measure(
      "page of 100 after the first",
      () => library.parts({ parentId: huge, limit: 100, cursor: middle }),
      15
    );
    // `library.rows`' bar for a default page is eight floors (a floor is a top-N over the rows with
    // nothing derived, about 0.3 ms here); this read orders the container's own 10k parts on every
    // page, because no index serves the order, so its bar is wider: it measured about 22 floors
    // (p95 under 10 ms, against the card's 30 ms) and fails at 40, a pass per note or per part.
    expect(first).toBeLessThan(40);
    expect(next).toBeLessThan(40);
  }, 900_000);
});
