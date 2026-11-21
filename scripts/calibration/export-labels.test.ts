import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  closePgPool,
  createAtomicNoteRelationRepository,
  createGardenerFindingRepository,
  createInboxRepository,
  createPgPool,
  createRelationDecisionRepository,
  createRelationEventRepository,
  createRelationMatchRunRepository,
  createTopicTreeRepository,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  changeSetVerdict,
  exportLabels,
  exportLabelsFromConnection,
  findingVerdict,
  inboxKindOfVerdict,
  parseExportArgs
} from "./export-labels.js";
import { parseLabels, type LabelsDocument } from "./labels-format.js";

const root = resolve(import.meta.dirname, "../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: root, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const options = {
  profile: "fixture",
  commit: "abc123",
  now: () => new Date("2026-11-21T12:00:00Z")
};

describe("the export's own rules", () => {
  it("maps the change-set view's statuses", () => {
    expect(changeSetVerdict("applied")).toBe("applied");
    expect(changeSetVerdict("dismissed")).toBe("declined");
    expect(changeSetVerdict("undone")).toBe("reverted");
    expect(changeSetVerdict("pending_review")).toBe("open");
    expect(changeSetVerdict("rejected")).toBeNull();
  });

  it("maps the findings' statuses and leaves open ones out", () => {
    expect(findingVerdict("dismissed")).toBe("declined");
    expect(findingVerdict("resolved")).toBe("resolved");
    expect(findingVerdict("open")).toBeNull();
  });

  it("files a verdict under the Inbox kind the relation was listed in (D33, resolvedSql)", () => {
    const base = {
      status: "pending_review",
      band: "suggest",
      vetoSource: null,
      type: "supports",
      probability: 0.64
    };
    expect(inboxKindOfVerdict(base)).toBe("suggestion");
    expect(inboxKindOfVerdict({ ...base, probability: null })).toBe("suggestion");
    expect(inboxKindOfVerdict({ ...base, probability: 0.92 })).toBeNull();
    expect(inboxKindOfVerdict({ ...base, type: "contradicts", probability: 0.99 })).toBe(
      "contradiction"
    );
    expect(inboxKindOfVerdict({ ...base, band: "apply", vetoSource: "explainer" })).toBe(
      "withdrawn"
    );
    // A row from before migration 0056 has no band: never an Inbox item.
    expect(inboxKindOfVerdict({ ...base, band: null, probability: null })).toBeNull();
    expect(inboxKindOfVerdict({ ...base, status: "accepted" })).toBeNull();
  });

  it("parses the command line", () => {
    expect(parseExportArgs(["--db", "x.json", "--out", "o.json", "--profile", "env-f"])).toEqual({
      kind: "run",
      db: "x.json",
      out: "o.json",
      profile: "env-f",
      commit: null
    });
    expect(parseExportArgs(["--help"])).toEqual({ kind: "help" });
    expect(() => parseExportArgs([])).toThrow(/--db is required/u);
  });
});

describe.skipIf(!sidecarInstalled)("the label export on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let connectionString = "";
  let doc: LabelsDocument;

  /** Relations by name: the decided pair, its relation and the notes. */
  const relation: Record<string, { id: string; pair: [string, string] }> = {};

  beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), "memora-labels-"));
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, "data"),
      database: "labels_fixture",
      user: "labels_fixture",
      password: `labels-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    connectionString = (await manager.start()).connectionString;
    pool = createPgPool({ connectionString, max: 3 });
    await runMigrations(pool, join(root, "packages/db/drizzle"), {
      seedFolder: join(root, "packages/db/seed")
    });
    await seedNotes(pool);
    await seedRelations(pool, relation);
    await seedChangeSets(pool);
    await seedFindings(pool);
    await seedQuarantines(pool);
    await seedObsidian(pool);
    doc = await exportLabelsFromConnection(connectionString, options);
  }, 180_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    if (manager) await manager.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it("is a memora-labels/v1 document that parses and carries no text", () => {
    expect(doc.schema).toBe("memora-labels/v1");
    expect(doc.profile).toBe("fixture");
    expect(doc.commit).toBe("abc123");
    expect(doc.exportedAt).toBe("2026-11-21T12:00:00.000Z");
    expect(doc.gaps).toEqual([]);
    expect(parseLabels(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    // Explanations, titles and finding parameters never leave the database.
    expect(JSON.stringify(doc)).not.toMatch(/SECRET/u);
  });

  it("exports Keep and Remove with the relation as it stood and every decision of the pair", () => {
    const byId = (id: string) => doc.noteRelations.find((entry) => entry.relationId === id);
    const kept = byId(relation.kept!.id)!;
    expect(kept).toMatchObject({
      pair: relation.kept!.pair,
      verdict: "kept",
      inboxKind: "suggestion",
      before: { band: "suggest", probability: expect.closeTo(0.64, 5), type: "supports" }
    });
    expect(kept.before.deciderKey).toBe("decider-a");
    expect(kept.decisions).toEqual([
      {
        deciderKey: "decider-a",
        scoreScale: "probability",
        scoreLoHi: 0.7,
        scoreHiLo: null,
        loHash: "hash-lo",
        hiHash: "hash-hi"
      },
      {
        deciderKey: "ranker-r",
        scoreScale: "log_odds",
        scoreLoHi: 1.25,
        scoreHiLo: -0.5,
        loHash: "rank-lo",
        hiHash: "rank-hi"
      }
    ]);
    const removed = byId(relation.removed!.id)!;
    expect(removed).toMatchObject({
      verdict: "removed",
      inboxKind: "suggestion",
      before: { band: "suggest", probability: null, type: "extends" },
      decisions: []
    });
  });

  it("holds each verdict once, and nothing for a suggestion that was only dismissed with x", () => {
    const ids = doc.noteRelations.map((entry) => entry.relationId);
    expect(new Set(ids).size).toBe(ids.length);
    // `x` on a suggestion offers nothing (D34): the relation stays undecided and writes no row.
    expect(ids).not.toContain(relation.dismissedWithX!.id);
    expect(JSON.stringify(doc.inbox)).not.toContain(relation.dismissedWithX!.id);
    expect(ids.sort()).toEqual(
      [
        relation.kept,
        relation.removed,
        relation.withdrawn,
        relation.contradiction,
        relation.inline,
        relation.legacy
      ]
        .map((entry) => entry!.id)
        .sort()
    );
  });

  it("files each relation verdict under its Inbox kind", () => {
    const keys = (kind: keyof LabelsDocument["inbox"]) =>
      doc.inbox[kind].map((entry) => `${entry.key}=${entry.verdict}`).sort();
    expect(keys("suggestion")).toEqual(
      [`suggestion:${relation.kept!.id}=kept`, `suggestion:${relation.removed!.id}=removed`].sort()
    );
    expect(keys("withdrawn")).toEqual([`withdrawn:${relation.withdrawn!.id}=removed`]);
    expect(doc.inbox.withdrawn[0]!.detail).toMatchObject({ vetoSource: "explainer" });
    expect(keys("contradiction")).toContain(`contradiction:${relation.contradiction!.id}=kept`);
    // Above the band (inline only) and a pre-0056 row (no band): labels, never Inbox items.
    const inline = doc.noteRelations.find((entry) => entry.relationId === relation.inline!.id);
    const legacy = doc.noteRelations.find((entry) => entry.relationId === relation.legacy!.id);
    expect(inline).toMatchObject({ verdict: "kept", inboxKind: null });
    expect(legacy).toMatchObject({
      verdict: "kept",
      inboxKind: null,
      before: { band: null, probability: null, deciderKey: null }
    });
  });

  it("maps the change-set view and leaves pending_review out", () => {
    const verdicts = (store: string) =>
      doc.changeSets
        .filter((entry) => entry.store === store)
        .map((entry) => `${entry.kind}:${entry.verdict}`)
        .sort();
    expect(verdicts("topic")).toEqual(
      ["human:applied", "naming:declined", "place:applied", "rebalance:reverted"].sort()
    );
    expect(verdicts("relation")).toEqual(
      ["match:applied", "match:applied", "match:declined", "match:reverted"].sort()
    );
    expect(doc.changeSets.every((entry) => entry.verdict !== ("pending_review" as never))).toBe(
      true
    );
    expect(doc.excluded).toContainEqual({
      source: "change_sets",
      reason: "pending_review: open, not decided",
      count: 2
    });
    const declinedTopic = doc.changeSets.find(
      (entry) => entry.store === "topic" && entry.verdict === "declined"
    )!;
    expect(declinedTopic.risk).toBe("medium");
  });

  it("files the dismissed change-sets and the kept pass under review", () => {
    const review = doc.inbox.review.map((entry) => `${entry.key.split(":")[1]}=${entry.verdict}`);
    expect(review.sort()).toEqual(["relation=applied", "relation=declined", "topic=declined"]);
    expect(doc.inbox.review.every((entry) => entry.source === "change_sets")).toBe(true);
  });

  it("exports the findings, divergence included, with their Inbox kinds", () => {
    const byKind = (kind: string) =>
      doc.findings.filter((entry) => entry.kind === kind).map((entry) => entry.verdict);
    expect(byKind("duplicate").sort()).toEqual(["declined", "resolved"]);
    expect(byKind("divergence")).toEqual(["declined"]);
    expect(byKind("backlog")).toEqual(["declined"]);
    expect(byKind("budget")).toEqual(["declined"]);
    expect(byKind("broken_link")).toEqual(["declined"]);
    expect(doc.findings.find((entry) => entry.verdict === "resolved")?.by).toBeNull();
    expect(doc.findings.find((entry) => entry.verdict === "declined")?.by).toBe("owner");
    expect(doc.inbox.duplicate).toHaveLength(2);
    expect(doc.inbox.backlog).toHaveLength(1);
    expect(doc.inbox.budget).toHaveLength(1);
    // A Divergence is the Inbox's contradiction (its key carries `divergence:`).
    expect(doc.inbox.contradiction.map((entry) => entry.key)).toContainEqual(
      expect.stringMatching(/^divergence:/u)
    );
    // An open finding is not a label.
    expect(doc.findings).toHaveLength(6);
  });

  it("exports a quarantine dismissal as non-durable, latest per subject, and drops a superseded one", () => {
    expect(doc.inbox.quarantined.map((entry) => entry.key)).toEqual(["place|note:dismissed"]);
    expect(doc.inbox.quarantined[0]).toMatchObject({
      verdict: "declined",
      source: "jobs",
      durable: false,
      detail: { taskKind: "place" }
    });
    // Neither the open quarantine nor the one a newer quarantine superseded appears.
    expect(JSON.stringify(doc.inbox.quarantined)).not.toContain("note:open");
    expect(JSON.stringify(doc.inbox.quarantined)).not.toContain("note:superseded");
  });

  it("exports closed vault conflicts and counts the open ones apart", () => {
    const keys = doc.inbox.obsidian_conflict.map((entry) => entry.key).sort();
    expect(keys).toEqual([`editorial:${uid(701)}`, `projection:${uid(711)}`].sort());
    const editorial = doc.inbox.obsidian_conflict.find((entry) =>
      entry.key.startsWith("editorial")
    )!;
    expect(editorial).toMatchObject({
      verdict: "resolved",
      source: "obsidian_editorial_operations",
      durable: true,
      detail: { choice: "app", receiptStatus: "synced", variant: "conflict", resolvedBy: uid(702) }
    });
    const projection = doc.inbox.obsidian_conflict.find((entry) =>
      entry.key.startsWith("projection")
    )!;
    expect(projection.detail).toMatchObject({ renderedHash: "rendered-1", resolvedBy: uid(712) });
    expect(doc.excluded).toContainEqual({
      source: "obsidian_editorial_operations",
      reason: "an open conflict: no resolving operation yet",
      count: 1
    });
    expect(doc.excluded).toContainEqual({
      source: "obsidian_projection_revisions",
      reason: "an open conflict: no later written revision",
      count: 1
    });
  });

  it("is deterministic: two exports of the same state are byte-identical", async () => {
    const again = await exportLabelsFromConnection(connectionString, options);
    expect(JSON.stringify(again)).toBe(JSON.stringify(doc));
  });

  it("reads through a read-only session: a write is refused", async () => {
    const pg = (await import("pg")).default;
    const client = new pg.Client({
      connectionString,
      options: "-c default_transaction_read_only=on"
    });
    await client.connect();
    try {
      await expect(client.query("delete from gardener_findings")).rejects.toThrow(/read-only/u);
      // The export works on the same kind of session.
      await expect(exportLabels(client, options)).resolves.toMatchObject({ gaps: [] });
    } finally {
      await client.end();
    }
  });

  it("records a gap, not a failure, for a table an older schema lacks", async () => {
    const legacy = {
      async query<T>(text: string, values?: readonly unknown[]) {
        // A database whose obsidian tables are not there: the schema read hides them.
        const result = await pool.query(text, values as unknown[]);
        if (text.includes("information_schema.columns"))
          return {
            rows: (result.rows as { table_name: string }[]).filter(
              (row) => !row.table_name.startsWith("obsidian_")
            ) as unknown as T[]
          };
        return { rows: result.rows as T[] };
      }
    };
    const document = await exportLabels(legacy, options);
    expect(document.gaps.some((gap) => gap.includes("obsidian_editorial_operations"))).toBe(true);
    expect(document.inbox.obsidian_conflict).toEqual([]);
    expect(document.noteRelations.length).toBeGreaterThan(0);
  });
});

async function seedNotes(pool: PgPool): Promise<void> {
  await pool.query(
    `insert into source_items (id, type, title) values ($1, 'Book', 'SECRET-TITLE one')`,
    [uid(1)]
  );
  await pool.query(
    `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
     values ($1, $2, 'SECRET-TITLE doc', 'SECRET-BODY', 'doc-hash')`,
    [uid(90), uid(1)]
  );
  await pool.query(
    `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
     values ($1, $2, $3, 0, 'SECRET-BODY', 'chunk-hash')`,
    [uid(91), uid(90), uid(1)]
  );
  for (let n = 11; n <= 24; n += 1)
    await pool.query(
      `insert into atomic_notes (id, title, body_markdown, idea_statement, created_from_source_item_id,
         evidence_chunk_id, generation_provider, generation_model, generation_runtime,
         generation_prompt_version, generation_key, status, supersession_status)
       values ($1, 'SECRET-TITLE note', 'SECRET-BODY', 'SECRET-BODY', $2, $3, 'p', 'm', 'remote', 'v', $4, 'active', 'current')`,
      [uid(n), uid(1), uid(91), `key-${n}`]
    );
}

/** Seven relations decided by one pass, each given the verdict its name says (or none). */
async function seedRelations(
  pool: PgPool,
  into: Record<string, { id: string; pair: [string, string] }>
): Promise<void> {
  const relations = createAtomicNoteRelationRepository(pool);
  const runs = createRelationMatchRunRepository(pool);
  const decisions = createRelationDecisionRepository(pool);
  const decided = await runs.start({ kind: "match", deciderKey: "decider-a" });
  const decide = async (
    name: string,
    pairNotes: [number, number],
    input: {
      type: string | null;
      band: "apply" | "suggest" | null;
      probability: number | null;
      deciderKey?: string | null;
    }
  ) => {
    const pair: [string, string] = [uid(pairNotes[0]), uid(pairNotes[1])];
    const written = await relations.upsertDecided({
      subjectAtomicNoteId: pair[0],
      objectAtomicNoteId: pair[1],
      relationType: input.type,
      band: input.band,
      probability: input.probability,
      deciderKey: input.deciderKey === undefined ? "decider-a" : input.deciderKey,
      finalScore: input.probability ?? 0.5,
      explanation: "SECRET-EXPLANATION",
      runId: decided.id
    });
    into[name] = { id: written.relation.id, pair };
  };
  await decide("kept", [11, 12], { type: "supports", band: "suggest", probability: 0.64 });
  await decide("removed", [13, 14], { type: "extends", band: "suggest", probability: null });
  await decide("dismissedWithX", [15, 16], { type: "supports", band: "suggest", probability: 0.7 });
  await decide("withdrawn", [17, 18], { type: "supports", band: "apply", probability: 0.9 });
  await decide("contradiction", [19, 20], {
    type: "contradicts",
    band: "suggest",
    probability: 0.9
  });
  await decide("inline", [21, 22], { type: "supports", band: "suggest", probability: 0.92 });
  // A row as migration 0056 left it: no band, probability or decider.
  await decide("legacy", [23, 24], {
    type: "supports",
    band: null,
    probability: null,
    deciderKey: null
  });
  if (!(await relations.veto(into.withdrawn!.id, "explainer", decided.id)))
    throw new Error("The relation could not be withdrawn");
  await runs.finish(decided.id, { outcome: "seed" });

  // Two deciders judged the first pair: a generative one and a ranker's raw log-odds.
  await decisions.record({
    sourceAtomicNoteId: uid(11),
    targetAtomicNoteId: uid(12),
    sourceContentHash: "hash-lo",
    targetContentHash: "hash-hi",
    deciderKey: "decider-a",
    score: 0.7,
    relationType: "supports",
    aiTaskRunId: null
  });
  await decisions.recordRankerScores({
    loAtomicNoteId: uid(11),
    hiAtomicNoteId: uid(12),
    loInputHash: "rank-lo",
    hiInputHash: "rank-hi",
    deciderKey: "ranker-r",
    loToHi: 1.25,
    hiToLo: -0.5,
    aiTaskRunId: null
  });

  // The owner's verdicts, each in a run of its own (the review writer's shape).
  const review = async (name: string, verdict: "keep" | "remove") => {
    const run = await runs.start({ kind: "review" });
    const written = await relations.review(into[name]!.id, verdict, run.id);
    if (!written || written.change !== "updated") throw new Error(`${name} was not reviewed`);
    await runs.finish(run.id, { outcome: "succeeded" });
  };
  await review("kept", "keep");
  await review("removed", "remove");
  await review("withdrawn", "remove");
  await review("contradiction", "keep");
  await review("inline", "keep");
  await review("legacy", "keep");
  // `x` on a suggestion writes nothing (D34): "dismissedWithX" has no verdict and no event.
  const events = createRelationEventRepository(pool);
  expect(await events.listByRelation("note", into.dismissedWithX!.id)).toHaveLength(1);
}

/** Relation passes and topic change-sets in each state the view maps. */
async function seedChangeSets(pool: PgPool): Promise<void> {
  const relations = createAtomicNoteRelationRepository(pool);
  const runs = createRelationMatchRunRepository(pool);
  const events = createRelationEventRepository(pool);
  // Passes over one relation each, in notes the verdicts above did not touch.
  const pass = async (pending: boolean, pairNotes: [number, number]) => {
    const run = await runs.start({
      kind: "match",
      deciderKey: "decider-a",
      pendingReview: pending
    });
    await relations.upsertDecided({
      subjectAtomicNoteId: uid(pairNotes[0]),
      objectAtomicNoteId: uid(pairNotes[1]),
      relationType: "supports",
      band: "apply",
      probability: 0.95,
      deciderKey: "decider-a",
      finalScore: 0.95,
      explanation: "SECRET-EXPLANATION",
      runId: run.id
    });
    await runs.finish(run.id, { outcome: "seed", ...(pending ? { pendingReview: true } : {}) });
    return run.id;
  };
  const dismissed = await pass(true, [11, 13]);
  const keptPass = await pass(true, [11, 14]);
  await pass(true, [12, 13]); // left pending: not exported
  const reverted = await pass(false, [12, 14]);
  expect((await events.reviewRun(dismissed, "dismiss")).kind).toBe("dismissed");
  expect((await events.reviewRun(keptPass, "keep")).kind).toBe("kept");
  expect((await events.revertRun(reverted)).kind).toBe("reverted");

  // Topic change-sets: one of each status the store holds.
  const tree = await createTopicTreeRepository(pool).createTree({
    rootId: uid(301),
    spaceKey: "local:test:256",
    embeddingProvider: "test",
    embeddingModel: "test",
    embeddingRuntime: "none",
    dimensions: 256,
    config: {},
    configHash: "hash",
    seed: 1
  });
  const insert = async (origin: string, status: string, risk: string, generation: number | null) =>
    pool.query(
      `insert into topic_change_sets (tree_id, origin, status, title_key, risk, generation, applied_at, undone_at)
       values ($1, $2, $3, 'topics.test', $4, $5::bigint,
               case when $5::bigint is not null then now() end,
               case when $3 = 'undone' then now() end)`,
      [tree.id, origin, status, risk, generation]
    );
  await insert("place", "applied", "low", 1);
  await insert("human", "applied", "high", 2);
  await insert("rebalance", "undone", "medium", 3);
  await insert("naming", "dismissed", "medium", null);
  await insert("naming", "pending_review", "medium", null);
}

async function seedFindings(pool: PgPool): Promise<void> {
  const findings = createGardenerFindingRepository(pool);
  const note = (n: number) => `memora://note/${uid(n)}`;
  const finding = (kind: string, fingerprint: string, params: Record<string, string | number>) => ({
    kind: kind as "duplicate",
    fingerprint,
    objectRefs: [note(11), note(12)],
    params: { ...params, text: "SECRET-PARAM" },
    risk: "low" as const
  });
  await findings.record([
    finding("duplicate", "dup:dismissed", { cosine: 0.9 }),
    finding("duplicate", "dup:resolved", { cosine: 0.9 }),
    finding("duplicate", "dup:open", { cosine: 0.9 }),
    finding("backlog", "backlog:1", { count: 3 }),
    finding("budget", "budget:1", { month: "2026-11" }),
    finding("divergence", "divergence:1", { count: 1 }),
    finding("broken_link", "broken:1", { count: 1 })
  ]);
  const list = (await findings.list({ limit: 50 })).findings;
  const idOf = (fingerprint: string) => list.find((entry) => entry.fingerprint === fingerprint)!.id;
  for (const fingerprint of ["dup:dismissed", "backlog:1", "budget:1", "divergence:1", "broken:1"])
    await findings.dismiss(idOf(fingerprint));
  await findings.resolve("duplicate", ["dup:resolved"]);
}

/** Three quarantined subjects: dismissed, left open, and dismissed then quarantined again. */
async function seedQuarantines(pool: PgPool): Promise<void> {
  const inbox = createInboxRepository(pool);
  const quarantine = async (subject: string, jobId: string, at: string) => {
    await pool.query(
      `insert into jobs (id, type, status, payload) values ($1, 'place', 'failed', '{}'::jsonb)`,
      [jobId]
    );
    await pool.query(
      `insert into gardener_outcomes (kind, subject_key, last_outcome, consecutive_failures,
         last_error_class, last_job_id, quarantined_at)
       values ('place', $1, 'failed', 2, 'matching', $2, $3::timestamptz)
       on conflict (kind, subject_key) do update
         set last_job_id = excluded.last_job_id, quarantined_at = excluded.quarantined_at`,
      [subject, jobId, at]
    );
  };
  await quarantine("note:dismissed", uid(801), "2026-11-01T10:00:00Z");
  await quarantine("note:open", uid(802), "2026-11-01T10:00:00Z");
  await quarantine("note:superseded", uid(803), "2026-11-01T10:00:00Z");
  expect(await inbox.dismissQuarantine("place", "note:dismissed")).toBe("stamped");
  expect(await inbox.dismissQuarantine("place", "note:superseded")).toBe("stamped");
  // A newer quarantine of the same subject, on a newer job: the dismissal no longer holds.
  await quarantine("note:superseded", uid(804), new Date(Date.now() + 60_000).toISOString());
}

async function seedObsidian(pool: PgPool): Promise<void> {
  const operation = async (
    id: string,
    receipt: Record<string, unknown>,
    request: Record<string, unknown>,
    createdAt: string
  ) =>
    pool.query(
      `insert into obsidian_editorial_operations
         (id, client_id, vault_id, binding_hash, target_id, request_hash, request, receipt, created_at)
       values ($1, $2, $3, 'binding', $4, $5, $6::jsonb, $7::jsonb, $8::timestamptz)`,
      [
        id,
        uid(900),
        uid(901),
        uid(902),
        `request-${id}`,
        JSON.stringify(request),
        JSON.stringify(receipt),
        createdAt
      ]
    );
  // A conflict the vault then resolved in favour of the app, and a conflict still open.
  await operation(uid(701), { status: "conflict" }, { baseHash: "base-1" }, "2026-11-02T10:00:00Z");
  await operation(
    uid(702),
    { status: "synced" },
    { resolution: { operationId: uid(701), currentRevision: "r1", choice: "app" } },
    "2026-11-02T11:00:00Z"
  );
  await operation(uid(703), { status: "deleted" }, { baseHash: "base-3" }, "2026-11-03T10:00:00Z");

  const revision = async (id: string, memoraId: string, status: string, createdAt: string) =>
    pool.query(
      `insert into obsidian_projection_revisions (id, memora_id, revision_id, binding_hash,
         relative_path, content, editable_hash, generated_hash, rendered_hash, status, created_at)
       values ($1, $2, $3, 'binding', 'Topic.md', 'SECRET-CONTENT', 'editable-1', 'generated-1',
               $4, $5, $6::timestamptz)`,
      [id, memoraId, `rev-${id}`, `rendered-${id === uid(711) ? 1 : 2}`, status, createdAt]
    );
  // A projection conflict replaced by a written revision, and one with nothing after it.
  await revision(uid(711), uid(950), "conflict", "2026-11-04T10:00:00Z");
  await revision(uid(712), uid(950), "written", "2026-11-04T11:00:00Z");
  await revision(uid(713), uid(951), "error", "2026-11-05T10:00:00Z");
}
