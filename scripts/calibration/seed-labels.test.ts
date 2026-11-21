import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  closePgPool,
  createAtomicNoteRelationRepository,
  createPgPool,
  createRelationDecisionRepository,
  createRelationMatchRunRepository,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations,
  type PgPool
} from "@app/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { RelationReviewService } from "../../apps/desktop/src/main/services/relation-review-service.js";
import type { MatchingMapping } from "../golden/matching-fixture.js";
import { contextFormat, type LibraryContext } from "../relations/labels/common.js";
import { contentHash, displayedItem, type RenderSources } from "../relations/labels/render.js";
import { labelFixtureSchema, type LabelFixture } from "../relations/labels/tally.js";
import { storedBody } from "../relations/note-texts.js";
import { openReadOnlyClient, runExportCli } from "./export-labels.js";
import {
  assertScratchTarget,
  exclusionReasons,
  isSeedTargetPath,
  parseSeedArgs,
  parseSeedDocument,
  runSeedCli,
  seedLabels,
  seedLabelsOnPool,
  seedUsage,
  summarize,
  summaryLines,
  type SeedDocument,
  type SeedOptions,
  type SeedRecord,
  type SeedResult
} from "./seed-labels.js";

const root = resolve(import.meta.dirname, "../..");
const sidecar = resolvePostgresSidecarPaths({ cwd: root, env: process.env });
const sidecarInstalled = existsSync(join(sidecar.binDir, "postgres"));

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fixedNow = () => new Date("2026-11-21T12:00:00Z");
const options: SeedOptions = {
  profile: "clone",
  commit: "abc123",
  library: "fixture",
  now: fixedNow
};

describe("the writer's own rules", () => {
  it("accepts a connection file only under this repository's .cache/f<N>/scratch/<clone>/, and never a backup or a profile", () => {
    const ok = (path: string) => isSeedTargetPath(path, "/repo");
    expect(ok("/repo/.cache/f6/scratch/env-f/database/dev-connection.json")).toBe(true);
    // T225's reader also opens F0's flat files; this writer does not.
    expect(ok("/repo/.cache/f0/scratch-env-c.json")).toBe(false);
    expect(ok("/repo/.cache/profiles/env-c/database/dev-connection.json")).toBe(false);
    expect(ok("/repo/.cache/f6/scratch/")).toBe(false);
    expect(ok("/repo/.cache/f6/scratch/env-f")).toBe(false);
    expect(ok("/Users/x/Library/Application Support/Memora/c.json")).toBe(false);
    // Anchored: the same shape anywhere else on disk is not scratch.
    expect(ok("/elsewhere/.cache/f6/scratch/x/c.json")).toBe(false);
    expect(ok("/repo-copy/.cache/f6/scratch/x/c.json")).toBe(false);
    expect(ok("/repo/sub/.cache/f6/scratch/x/c.json")).toBe(false);
    expect(ok("/tmp/x/repo/.cache/f6/scratch/x/c.json")).toBe(false);
  });

  it("refuses the backup, A/B and nightly folders by prefix and without regard to case", () => {
    const ok = (name: string) =>
      isSeedTargetPath(`/repo/.cache/f6/scratch/${name}/c.json`, "/repo");
    for (const name of [
      "backup",
      "Backup",
      "BACKUP-env-c",
      "ab",
      "AB",
      "ab-arm1",
      "ab_x",
      "nightly",
      "nightly-bases",
      "nightly-foo",
      "Nightly"
    ])
      expect(ok(name), name).toBe(false);
    // Clone names that only look alike are fine.
    for (const name of ["env-f", "abc", "about", "cab", "my-backup-clone", "o1"])
      expect(ok(name), name).toBe(true);
  });

  it("parses the command line and says in --help that there is no way outside scratch", () => {
    expect(
      parseSeedArgs([
        "--db",
        "c.json",
        "--panel",
        "p.json",
        "--library",
        "golden",
        "--out",
        "o.json"
      ])
    ).toEqual({
      kind: "run",
      db: "c.json",
      panel: "p.json",
      library: "golden",
      fixtureMapping: null,
      out: "o.json",
      dryRun: false,
      profile: null,
      commit: null
    });
    expect(
      parseSeedArgs([
        "--db",
        "c",
        "--panel",
        "p",
        "--library",
        "fixture",
        "--fixture-mapping",
        "m.json",
        "--dry-run"
      ])
    ).toMatchObject({ dryRun: true, out: null, library: "fixture", fixtureMapping: "m.json" });
    expect(parseSeedArgs(["--help"])).toEqual({ kind: "help" });
    expect(() => parseSeedArgs([])).toThrow(/--db is required/u);
    expect(() => parseSeedArgs(["--db", "c", "--out", "o"])).toThrow(
      /--panel and --fixture-mapping/u
    );
    expect(() => parseSeedArgs(["--db", "c", "--panel", "p", "--out", "o"])).toThrow(
      /--library is required with --panel/u
    );
    expect(() => parseSeedArgs(["--db", "c", "--panel", "p", "--library", "fixture"])).toThrow(
      /--out is required/u
    );
    expect(() =>
      parseSeedArgs(["--db", "c", "--panel", "p", "--out", "o", "--library", "x"])
    ).toThrow(/--library must be one of/u);
    // The mapping belongs to the fixture library only.
    for (const library of [[], ["--library", "golden"], ["--library", "corpus"]])
      expect(() =>
        parseSeedArgs(["--db", "c", "--fixture-mapping", "m", "--out", "o", ...library])
      ).toThrow(/--fixture-mapping applies only with --library fixture/u);
    // No flag opens the gate.
    expect(() =>
      parseSeedArgs([
        "--db",
        "c",
        "--panel",
        "p",
        "--library",
        "golden",
        "--out",
        "o",
        "--allow-outside-scratch"
      ])
    ).toThrow();
    expect(seedUsage).toMatch(/no\s+--allow-outside-scratch/u);
    expect(seedUsage).toMatch(/\.cache\/f<N>\/scratch\//u);
    expect(seedUsage).toMatch(/REQUIRED with --panel/u);
  });

  it("counts a document's labels per class and per reason, and totals mismatches and flips", () => {
    const base: SeedRecord = {
      id: "x",
      class: "panel",
      scope: "note",
      library: "fixture",
      pair: ["a", "b"],
      related: true,
      partition: null,
      expectation: null,
      panel: null,
      outcome: "applied",
      reason: null,
      relationId: null,
      hashChecked: false,
      decisions: [],
      stored: null,
      priorState: null,
      typeMismatch: false,
      directionMismatch: false
    };
    const decision = {
      deciderKey: "d",
      scoreScale: "probability" as const,
      scoreLoHi: 0.5,
      scoreHiLo: null,
      loHash: "l",
      hiHash: "h"
    };
    const summary = summarize(
      [
        base,
        { ...base, typeMismatch: true, directionMismatch: true },
        { ...base, related: false, priorState: "applied" },
        { ...base, related: false, priorState: "suggested" },
        { ...base, related: false, priorState: "suggested" },
        { ...base, related: false, priorState: "withdrawn" },
        // A Keep is not a flip, whatever it was.
        { ...base, priorState: "suggested" },
        { ...base, outcome: "joined_offline", reason: "no_relation_row", decisions: [decision] },
        { ...base, outcome: "joined_offline", reason: "no_relation_row" },
        { ...base, outcome: "excluded", reason: "hash_changed" },
        { ...base, class: "synthetic", outcome: "excluded", reason: "hash_changed" },
        { ...base, class: "synthetic", outcome: "excluded", reason: "hash_changed" }
      ],
      4
    );
    expect(summary.panel).toEqual({
      total: 10,
      applied: 7,
      joinedOffline: 2,
      joinedOfflineWithDecisions: 1,
      excluded: 1,
      typeMismatch: 1,
      directionMismatch: 1,
      removedFromApplied: 1,
      removedFromSuggested: 2,
      removedFromWithdrawn: 1
    });
    expect(summary.synthetic.excluded).toBe(2);
    expect(summary.promoteJobsWaiting).toBe(4);
    expect(summary.excluded).toEqual([
      { class: "panel", reason: "hash_changed", count: 1 },
      { class: "synthetic", reason: "hash_changed", count: 2 }
    ]);
  });
});

describe("the scratch gate", () => {
  let dir = "";
  let other = "";
  const connection = JSON.stringify({ connectionString: "postgresql://u:p@127.0.0.1:1/x" });
  const emptyPanel = JSON.stringify({
    format: "memora-f3-relation-labels",
    version: 1,
    seed: 1,
    labelSetSha256: "ab".repeat(32),
    panel: 3,
    agreement: {},
    items: []
  });

  beforeAll(async () => {
    // Real paths: the gate judges where a file really is, and /var is a link to /private/var here.
    dir = await realpath(await mkdtemp(join(tmpdir(), "memora-seed-gate-")));
    other = await realpath(await mkdtemp(join(tmpdir(), "memora-seed-other-")));
  });
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    if (other) await rm(other, { recursive: true, force: true });
  });

  const file = async (relative: string, text = connection, base = dir) => {
    const path = join(base, relative);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
    return path;
  };

  it("refuses a URL, a path outside scratch, a backup, a flat F0 file and a link out of scratch", async () => {
    await expect(assertScratchTarget("postgresql://u:p@127.0.0.1:5432/x", dir)).rejects.toThrow(
      /Refusing a postgres:\/\/ URL/u
    );
    for (const outside of [
      await file("elsewhere/database/dev-connection.json"),
      await file(".cache/profiles/env-c/database/dev-connection.json"),
      await file(".cache/f0/scratch-env-c.json"),
      await file(".cache/f6/scratch/backup/env-c/dev-connection.json"),
      await file(".cache/f6/scratch/Backup/env-c/dev-connection.json"),
      await file(".cache/f6/scratch/nightly-foo/dev-connection.json"),
      await file(".cache/f6/scratch/ab/x/dev-connection.json")
    ])
      await expect(assertScratchTarget(outside, dir)).rejects.toThrow(
        /outside this repository's \.cache\/f<N>\/scratch\//u
      );
    // A link inside scratch to a file outside it is judged by where it leads.
    const target = await file("profiles/real/dev-connection.json");
    const link = join(dir, ".cache/f6/scratch/link/dev-connection.json");
    await mkdir(dirname(link), { recursive: true });
    await symlink(target, link);
    await expect(assertScratchTarget(link, dir)).rejects.toThrow(
      /outside this repository's \.cache\/f<N>\/scratch\//u
    );
    await expect(assertScratchTarget(join(dir, "missing.json"), dir)).rejects.toThrow(
      /Cannot read/u
    );
  });

  it("anchors the scratch folder to the repository: the same shape in another tree is refused", async () => {
    const foreign = await file(
      ".cache/f6/scratch/x/database/dev-connection.json",
      connection,
      other
    );
    await expect(assertScratchTarget(foreign, dir)).rejects.toThrow(
      /outside this repository's \.cache\/f<N>\/scratch\//u
    );
    // ... and it is accepted where it is anchored.
    await expect(assertScratchTarget(foreign, other)).resolves.toBeUndefined();
  });

  it("accepts a connection file under .cache/f<N>/scratch/<clone>/", async () => {
    await expect(
      assertScratchTarget(await file(".cache/f6/scratch/env-f/database/dev-connection.json"), dir)
    ).resolves.toBeUndefined();
  });

  it("stops the command line at the gate, before it reads a label file or opens a connection", async () => {
    const outside = await file("elsewhere/dev-connection.json");
    await expect(
      runSeedCli(
        [
          "--db",
          outside,
          "--panel",
          join(dir, "no-such-panel.json"),
          "--library",
          "golden",
          "--out",
          join(dir, "o.json")
        ],
        { repoRoot: dir }
      )
    ).rejects.toThrow(/Refusing a target outside/u);
    await expect(
      runSeedCli(
        [
          "--db",
          "postgresql://u:p@127.0.0.1:5432/x",
          "--panel",
          "p",
          "--library",
          "golden",
          "--out",
          "o"
        ],
        { repoRoot: dir }
      )
    ).rejects.toThrow(/Refusing a postgres:\/\/ URL/u);
  });

  it("refuses a loopback connection whose query string sends pg elsewhere, before it connects", async () => {
    const panel = await file("panel.json", emptyPanel);
    for (const query of ["host=remote.example.com", "hostaddr=10.1.2.3", "port=5999"]) {
      const scratch = await file(
        `.cache/f6/scratch/redirect-${query.slice(0, 4)}/database/dev-connection.json`,
        JSON.stringify({ connectionString: `postgresql://u:p@127.0.0.1:1/x?${query}` })
      );
      await expect(
        runSeedCli(
          ["--db", scratch, "--panel", panel, "--library", "golden", "--out", join(dir, "o.json")],
          { repoRoot: dir }
        )
      ).rejects.toThrow(/Refusing a connection string with a "(host|hostaddr|port)" parameter/u);
    }
  });
});

describe.skipIf(!sidecarInstalled)("the label writer on a real PostgreSQL database", () => {
  let workDir = "";
  let manager: PostgresSidecarManager;
  let pool: PgPool;
  let connectionString = "";
  /** The connection file of clone 1, where the gate expects one. */
  let scratchFile = "";

  /** The notes: id n has these words (SECRET markers must never reach an output). */
  const noteText = (n: number) => ({
    title: `SECRET-TITLE note ${n}`,
    idea: `SECRET-IDEA ${n}`,
    body: `SECRET-BODY ${n} ${"word [link](http://example.com/x) more text. ".repeat(60)}`
  });
  const sourceNumber = (n: number) => Number(sourceOf(n).slice(-12));
  /** The source of each note: a chapter of root A, root B, C, D, a held-out root E, a root F the mapping lacks, or A. */
  const sourceOf = (n: number) =>
    n <= 12
      ? uid(5)
      : n <= 14
        ? uid(2)
        : n === 41 || n === 42
          ? uid(3)
          : n === 43 || n === 44
            ? uid(4)
            : n === 45 || n === 46
              ? uid(7)
              : n === 49 || n === 50
                ? uid(6)
                : uid(1);

  /** The panel's hash of a note pair, from the same words, by the panel's own code and no database read. */
  const panelHash = (lo: number, hi: number): string => {
    const sources = [
      {
        id: uid(1),
        parentId: null,
        rootId: uid(1),
        title: "SECRET-TITLE root A",
        language: "pt-BR"
      },
      { id: uid(5), parentId: uid(1), rootId: uid(1), title: "SECRET-CHAPTER", language: "pt-BR" },
      {
        id: uid(2),
        parentId: null,
        rootId: uid(2),
        title: "SECRET-TITLE root B",
        language: "pt-BR"
      },
      {
        id: uid(3),
        parentId: null,
        rootId: uid(3),
        title: "SECRET-TITLE root C",
        language: "pt-BR"
      },
      {
        id: uid(4),
        parentId: null,
        rootId: uid(4),
        title: "SECRET-TITLE root D",
        language: "pt-BR"
      },
      {
        id: uid(6),
        parentId: null,
        rootId: uid(6),
        title: "SECRET-TITLE root E",
        language: "pt-BR"
      },
      {
        id: uid(7),
        parentId: null,
        rootId: uid(7),
        title: "SECRET-TITLE root F",
        language: "pt-BR"
      }
    ];
    const numbers = Array.from({ length: 40 }, (_, index) => index + 11);
    const context: LibraryContext = {
      format: contextFormat,
      version: 1,
      profile: "fixture",
      libraryDigest: "",
      rootVectorBasis: "",
      sources,
      notes: numbers.map((n) => ({
        id: uid(n),
        sourceItemId: sourceOf(n),
        rootId: sources.find((source) => source.id === sourceOf(n))!.rootId,
        language: "pt-BR",
        leafTopicId: null
      })),
      roots: []
    };
    const render: RenderSources = {
      contexts: { fixture: context },
      evidence: {},
      texts: {
        fixture: new Map(
          numbers.map((n): [string, { title: string; idea: string; body: string }] => {
            const text = noteText(n);
            return [uid(n), { ...text, body: storedBody(text.body) }];
          })
        )
      },
      spikeRoots: new Map(),
      spikeRootTitles: new Map()
    };
    return contentHash(
      displayedItem(
        {
          pairId: "x",
          kind: "note",
          library: "fixture",
          lo: uid(lo),
          hi: uid(hi),
          loRoot: uid(lo),
          hiRoot: uid(hi),
          group: "g",
          sets: [],
          pool: null,
          stratum: null,
          score: null,
          split: null,
          partitions: null
        },
        render
      )
    );
  };

  const item = (
    pairId: string,
    lo: string,
    hi: string,
    overrides: Partial<LabelFixture["items"][number]> = {}
  ): LabelFixture["items"][number] => ({
    pairId,
    kind: "note",
    library: "fixture",
    lo,
    hi,
    group: `fixture:${lo}|${hi}`,
    sets: ["pool-A"],
    pool: "A",
    stratum: 1,
    split: "fit",
    contentSha256: "0".repeat(64),
    related: true,
    type: "supports",
    direction: "symmetric",
    votes: { yes: 3, no: 0 },
    unanimous: true,
    ...overrides
  });
  const noteItem = (
    pairId: string,
    lo: number,
    hi: number,
    related: boolean | null,
    overrides: Partial<LabelFixture["items"][number]> = {}
  ) =>
    item(pairId, uid(lo), uid(hi), {
      contentSha256: panelHash(lo, hi),
      related,
      type: related ? "supports" : null,
      direction: related ? "symmetric" : null,
      votes: related === false ? { yes: 0, no: 3 } : { yes: 3, no: 0 },
      ...overrides
    });
  const fixtureOf = (items: LabelFixture["items"]): LabelFixture =>
    labelFixtureSchema.parse({
      format: "memora-f3-relation-labels",
      version: 1,
      seed: 20261018,
      labelSetSha256: "ab".repeat(32),
      panel: 3,
      agreement: {},
      items
    });

  const relation: Record<string, string> = {};
  let editedHashLabel: LabelFixture["items"][number];

  const panelItems = (): LabelFixture["items"] => [
    noteItem("keep", 11, 12, true),
    noteItem("remove", 13, 14, false),
    noteItem("invA", 31, 32, true, { type: "extends" }),
    noteItem("invR", 35, 36, false),
    noteItem("same", 15, 16, true),
    noteItem("other", 17, 18, false),
    editedHashLabel,
    item("missing", uid(901), uid(902), { contentSha256: "0".repeat(64) }),
    noteItem("offline", 21, 22, true),
    noteItem("offlineEmpty", 23, 24, false),
    item("sourcePair", uid(1), uid(2), { kind: "source", contentSha256: "1".repeat(64) }),
    item("sourceMissing", uid(1), uid(903), { kind: "source", contentSha256: "1".repeat(64) }),
    item("spike", uid(904), uid(905), { library: "spike-a" }),
    noteItem("otherLibrary", 25, 26, true, { library: "golden" }),
    noteItem("noMajority", 47, 48, null),
    noteItem("legacy", 27, 28, true),
    noteItem("withdrawn", 29, 30, false),
    noteItem("forbiddenAlso", 41, 43, false),
    // The same pair as "keep" under another id.
    noteItem("keepAgain", 11, 12, true),
    // D3: two notes under a held-out root, one under it and a tuning root, and a root the mapping lacks.
    noteItem("holdoutPair", 49, 50, true),
    noteItem("mixedPair", 41, 49, false),
    noteItem("unresolvedRoot", 45, 46, true)
  ];

  const mapping = (): MatchingMapping => {
    const rootOf = (id: string, title: string, partition: "tuning" | "holdout" = "tuning") => ({
      id,
      manifestKey: `mf-${id}`,
      title,
      partition,
      family: "f",
      kind: "document" as const,
      nonconceptual: false,
      records: []
    });
    return {
      format: "memora-golden-matching-mapping",
      version: 1,
      fixture: {
        path: "scripts/fixtures/matching-benchmark.json",
        version: "matching-benchmark-v1",
        sha256: "cd".repeat(32)
      },
      manifest: { name: "golden-matching-fixture", path: "manifest.json" },
      roots: [
        rootOf("P01", "SECRET-TITLE root A"),
        rootOf("P02", "SECRET-TITLE root B"),
        rootOf("P03", "SECRET-TITLE root C"),
        rootOf("P04", "SECRET-TITLE root D"),
        rootOf("P05", "SECRET-TITLE not in the clone"),
        rootOf("P06", "SECRET-TITLE root E", "holdout")
      ],
      expectedRootPairs: [
        { pair: ["P01", "P03"], partition: "tuning", rationale: "SECRET-RATIONALE" },
        { pair: ["P02", "P04"], partition: "holdout", rationale: "SECRET-RATIONALE" }
      ],
      forbiddenRootPairs: [
        { pair: ["P03", "P04"], partition: "tuning", rationale: "SECRET-RATIONALE" },
        { pair: ["P01", "P02"], partition: "holdout", rationale: "SECRET-RATIONALE" },
        { pair: ["P01", "P05"], partition: "tuning", rationale: "SECRET-RATIONALE" },
        // Filed as tuning, but P06 is a held-out root: the roots decide, not the entry.
        { pair: ["P03", "P06"], partition: "tuning", rationale: "SECRET-RATIONALE" }
      ],
      ambiguousRootPairs: [],
      subsets: { tuning: [], holdout: [] }
    };
  };

  beforeAll(async () => {
    workDir = await realpath(await mkdtemp(join(tmpdir(), "memora-seed-labels-")));
    // The clone's own folder, as the gate expects it: <repo>/.cache/f6/scratch/clone1/database/postgres-data.
    await mkdir(join(workDir, ".cache/f6/scratch/clone1/database"), { recursive: true });
    manager = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: join(workDir, ".cache/f6/scratch/clone1/database/postgres-data"),
      database: "seed_fixture",
      user: "seed_fixture",
      password: `seed-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    connectionString = (await manager.start()).connectionString;
    scratchFile = join(workDir, ".cache/f6/scratch/clone1/database/dev-connection.json");
    await writeFile(scratchFile, JSON.stringify({ connectionString, slug: "clone1" }));
    pool = createPgPool({ connectionString, max: 3 });
    await runMigrations(pool, join(root, "packages/db/drizzle"), {
      seedFolder: join(root, "packages/db/seed")
    });
    await seedLibrary();
    await seedRelations();
    // The panel's hash of pair 19-20 is taken before note 20's title changes.
    editedHashLabel = noteItem("hashChanged", 19, 20, true);
    await pool.query(`update atomic_notes set title = 'SECRET-TITLE changed' where id = $1`, [
      uid(20)
    ]);
  }, 180_000);

  afterAll(async () => {
    if (pool) await closePgPool(pool);
    if (manager) await manager.stop().catch(() => undefined);
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function seedLibrary(): Promise<void> {
    const sources: [number, string, number | null][] = [
      [1, "SECRET-TITLE root A", null],
      [5, "SECRET-CHAPTER", 1],
      [2, "SECRET-TITLE root B", null],
      [3, "SECRET-TITLE root C", null],
      [4, "SECRET-TITLE root D", null],
      [6, "SECRET-TITLE root E", null],
      [7, "SECRET-TITLE root F", null]
    ];
    for (const [n, title, parent] of sources)
      await pool.query(
        `insert into source_items (id, type, title, language, parent_source_item_id)
         values ($1, 'Book', $2, 'pt-BR', $3)`,
        [uid(n), title, parent === null ? null : uid(parent)]
      );
    // Each source has a document and a chunk: a note's evidence must be a chunk of its own source.
    for (const [n] of sources) {
      await pool.query(
        `insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
         values ($1, $2, 'SECRET-TITLE doc', 'SECRET-BODY', $3)`,
        [uid(80 + n), uid(n), `doc-hash-${n}`]
      );
      await pool.query(
        `insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
         values ($1, $2, $3, 0, 'SECRET-BODY', $4)`,
        [uid(90 + n), uid(80 + n), uid(n), `chunk-hash-${n}`]
      );
    }
    for (let n = 11; n <= 50; n += 1) {
      const text = noteText(n);
      await pool.query(
        `insert into atomic_notes (id, title, body_markdown, idea_statement, language,
           created_from_source_item_id, evidence_chunk_id, generation_provider, generation_model,
           generation_runtime, generation_prompt_version, generation_key, status, supersession_status)
         values ($1, $2, $3, $4, 'pt-BR', $5, $6, 'p', 'm', 'remote', 'v', $7, 'active', 'current')`,
        [
          uid(n),
          text.title,
          text.body,
          text.idea,
          sourceOf(n),
          uid(90 + sourceNumber(n)),
          `key-${n}`
        ]
      );
    }
  }

  async function seedRelations(): Promise<void> {
    const relations = createAtomicNoteRelationRepository(pool);
    const runs = createRelationMatchRunRepository(pool);
    const decisions = createRelationDecisionRepository(pool);
    const run = await runs.start({ kind: "match", deciderKey: "decider-a" });
    const decide = async (
      name: string,
      pair: [number, number],
      input: {
        band: "apply" | "suggest" | null;
        probability: number | null;
        deciderKey?: string | null;
      } = { band: "suggest", probability: 0.64 }
    ) => {
      const written = await relations.upsertDecided({
        subjectAtomicNoteId: uid(pair[0]),
        objectAtomicNoteId: uid(pair[1]),
        relationType: "supports",
        band: input.band,
        probability: input.probability,
        deciderKey: input.deciderKey === undefined ? "decider-a" : input.deciderKey,
        finalScore: input.probability ?? 0.5,
        explanation: "SECRET-EXPLANATION",
        metadata: { note: "SECRET-METADATA" },
        runId: run.id
      });
      relation[name] = written.relation.id;
    };
    await decide("keep", [11, 12]);
    await decide("remove", [13, 14], { band: "apply", probability: 0.9 });
    await decide("same", [15, 16]);
    await decide("other", [17, 18]);
    await decide("hashChanged", [19, 20]);
    await decide("legacy", [27, 28], { band: null, probability: null, deciderKey: null });
    await decide("withdrawn", [29, 30], { band: "apply", probability: 0.9 });
    // Four relations of one shape: two for the writer, two for the Inbox's verb (the equality check).
    await decide("invA", [31, 32]);
    await decide("invAViaService", [33, 34]);
    await decide("invR", [35, 36]);
    await decide("invRViaService", [37, 38]);
    await decide("forbiddenAlso", [41, 43]);
    await decide("forbidden", [42, 44]);
    await relations.veto(relation.withdrawn!, "explainer", run.id);
    await runs.finish(run.id, { outcome: "seed" });

    // Pair 21-22 has no relation row but two deciders' scores; 41-44 has one decision, no relation.
    await decisions.record({
      sourceAtomicNoteId: uid(21),
      targetAtomicNoteId: uid(22),
      sourceContentHash: "hash-lo",
      targetContentHash: "hash-hi",
      deciderKey: "decider-a",
      score: 0.7,
      relationType: "supports",
      aiTaskRunId: null
    });
    await decisions.recordRankerScores({
      loAtomicNoteId: uid(21),
      hiAtomicNoteId: uid(22),
      loInputHash: "rank-lo",
      hiInputHash: "rank-hi",
      deciderKey: "ranker-r",
      loToHi: 1.25,
      hiToLo: -0.5,
      aiTaskRunId: null
    });
    await decisions.recordRankerScores({
      loAtomicNoteId: uid(41),
      hiAtomicNoteId: uid(44),
      loInputHash: "rank-41",
      hiInputHash: "rank-44",
      deciderKey: "ranker-r",
      loToHi: -2,
      hiToLo: -3,
      aiTaskRunId: null
    });
    // The owner already decided two relations (through the Inbox's own verb).
    const service = new RelationReviewService({ getPool: () => pool });
    await service.review({ relationId: relation.same!, verdict: "keep" });
    await service.review({ relationId: relation.other!, verdict: "keep" });
  }

  const reviewCount = async () =>
    Number(
      (
        await pool.query<{ n: string }>(
          `select count(*) as n from relation_events where kind in ('kept', 'removed')`
        )
      ).rows[0]!.n
    );
  const runCount = async () =>
    Number(
      (
        await pool.query<{ n: string }>(
          `select count(*) as n from relation_match_runs where kind = 'review'`
        )
      ).rows[0]!.n
    );
  const stateOf = async (id: string) =>
    (
      await pool.query<{ status: string }>(
        `select status::text as status from atomic_note_relations where id = $1`,
        [id]
      )
    ).rows[0]!.status;

  let first: SeedResult;
  let doc: SeedDocument;
  const byId = (id: string) => doc.labels.find((label) => label.id === id)!;
  const inputs = () => ({ panel: fixtureOf(panelItems()), mapping: mapping() });

  it("classifies on a dry run in a read-only session and writes nothing", async () => {
    const eventsBefore = await reviewCount();
    const runsBefore = await runCount();
    const dry = await seedLabelsOnPool(pool, inputs(), { ...options, dryRun: true });
    expect(dry.document).toBeNull();
    expect(dry.wouldWrite).toBe(8);
    expect(dry.writtenNow).toBe(0);
    expect(await reviewCount()).toBe(eventsBefore);
    expect(await runCount()).toBe(runsBefore);
    expect(await stateOf(relation.keep!)).toBe("pending_review");
    const lines = summaryLines(dry, true);
    expect(lines.join("\n")).toMatch(/dry run: 8 verdicts would be written, 1 already stand/u);
    // A would-be Remove of what the engine applied is told on a dry run too.
    expect(lines.join("\n")).toMatch(
      /would remove what the engine had applied 1, suggested 2, withdrawn 1/u
    );

    // The session a dry run uses is read-only: the server refuses a write, and the run works in it.
    const client = await openReadOnlyClient(connectionString);
    try {
      await expect(client.query("delete from relation_events")).rejects.toThrow(/read-only/u);
      const viaClient = await seedLabels({ reader: client, writer: null }, inputs(), options);
      expect(viaClient.wouldWrite).toBe(8);
      expect(viaClient.document).toBeNull();
    } finally {
      await client.end();
    }

    // From the command line (--dry-run): the same, and no document is written.
    const printed: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      printed.push(args.join(" "));
    });
    const panelFile = join(workDir, "panel-dry.json");
    await writeFile(panelFile, JSON.stringify(fixtureOf(panelItems())));
    const mappingFile = join(workDir, "mapping-dry.json");
    await writeFile(mappingFile, JSON.stringify(mapping()));
    expect(
      await runSeedCli(
        [
          "--db",
          scratchFile,
          "--panel",
          panelFile,
          "--library",
          "fixture",
          "--fixture-mapping",
          mappingFile,
          "--dry-run"
        ],
        { repoRoot: workDir }
      )
    ).toBe(0);
    expect(printed.join("\n")).toMatch(/classifying 127\.0\.0\.1/u);
    expect(printed.join("\n")).toMatch(/dry run: 8 verdicts would be written, 1 already stand/u);
    expect(printed.join("\n")).not.toMatch(/\[seed\] wrote /u);
    expect(await reviewCount()).toBe(eventsBefore);
  });

  it("refuses the fixture panel without the mapping, and the mapping outside the fixture library", async () => {
    // D3: without the mapping a pair that touches a held-out root cannot be told, so the run is refused.
    await expect(
      seedLabelsOnPool(pool, { panel: fixtureOf(panelItems()), mapping: null }, options)
    ).rejects.toThrow(/--fixture-mapping is required/u);
    await expect(
      seedLabelsOnPool(
        pool,
        { panel: fixtureOf(panelItems()), mapping: null },
        {
          ...options,
          library: null
        }
      )
    ).rejects.toThrow(/--fixture-mapping is required/u);
    await expect(
      seedLabelsOnPool(pool, inputs(), { ...options, library: "golden" })
    ).rejects.toThrow(/--fixture-mapping only applies to --library fixture/u);
    // Another library needs no mapping: the fixture pairs are simply another library's.
    const golden = await seedLabelsOnPool(
      pool,
      { panel: fixtureOf(panelItems()), mapping: null },
      { ...options, library: "golden", dryRun: true }
    );
    expect(
      golden.plan.filter(
        (item) => item.action.kind === "excluded" && item.action.reason === "library_other"
      )
    ).toHaveLength(
      panelItems().filter((entry) => entry.library === "fixture" && entry.related !== null).length
    );
  });

  it("writes panel and synthetic labels through the review path and reports each outcome", async () => {
    first = await seedLabelsOnPool(pool, inputs(), options);
    doc = first.document!;
    expect(parseSeedDocument(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(doc.schema).toBe("memora-labels-seed/v1");
    expect(doc.inputs).toEqual({
      panelLabelSetSha256: "ab".repeat(32),
      fixtureSha256: "cd".repeat(32),
      library: "fixture"
    });
    // Eight verdicts written now; the owner's own (same) verdict stood.
    expect(first.writtenNow).toBe(8);
    expect(first.alreadyApplied).toBe(1);

    // A panel label applied as kept and as removed.
    expect(byId("keep")).toMatchObject({
      outcome: "applied",
      relationId: relation.keep,
      related: true,
      hashChecked: true,
      panel: { type: "supports", split: "fit", pool: "A", unanimous: true }
    });
    expect(await stateOf(relation.keep!)).toBe("accepted");
    expect(byId("remove")).toMatchObject({
      outcome: "applied",
      relationId: relation.remove,
      related: false
    });
    expect(await stateOf(relation.remove!)).toBe("rejected");
    // A pre-0056 row (no band, probability or decider) and a withdrawn one are reviewed like the rest.
    expect(byId("legacy")).toMatchObject({ outcome: "applied", relationId: relation.legacy });
    expect(await stateOf(relation.legacy!)).toBe("accepted");
    expect(byId("withdrawn")).toMatchObject({ outcome: "applied", relationId: relation.withdrawn });
    expect(await stateOf(relation.withdrawn!)).toBe("rejected");
    // Each applied label has one event of its verdict, in a run of kind `review`.
    const events = await pool.query<{ kind: string; runKind: string }>(
      `select e.kind, r.kind as "runKind" from relation_events e join relation_match_runs r on r.id = e.run_id
        where e.relation_id = $1 and e.kind in ('kept', 'removed')`,
      [relation.keep]
    );
    expect(events.rows).toEqual([{ kind: "kept", runKind: "review" }]);

    // A synthetic label: the forbidden tuning pair across roots C and D, written as removed.
    expect(byId("synthetic:forbidden:" + `${uid(42)}:${uid(44)}`)).toMatchObject({
      class: "synthetic",
      scope: "note",
      related: false,
      expectation: "forbidden",
      outcome: "applied",
      relationId: relation.forbidden,
      hashChecked: false,
      panel: null
    });
    expect(await stateOf(relation.forbidden!)).toBe("rejected");
    // The pair the panel also labelled keeps the panel's verdict; the synthetic one is set aside.
    expect(byId("forbiddenAlso")).toMatchObject({ outcome: "applied", class: "panel" });
    expect(byId(`synthetic:forbidden:${uid(41)}:${uid(43)}`)).toMatchObject({
      outcome: "excluded",
      reason: "already_labelled_by_panel"
    });
  });

  it("leaves a verdict that already stands, and never overwrites a different one", async () => {
    // The same verdict: counted as applied, nothing written for it.
    expect(byId("same")).toMatchObject({ outcome: "applied", relationId: relation.same });
    // The other verdict: excluded, and the owner's Keep is still there.
    expect(byId("other")).toMatchObject({ outcome: "excluded", reason: "reviewed_other_verdict" });
    expect(byId("other").relationId).toBeNull();
    expect(await stateOf(relation.other!)).toBe("accepted");
    const removedEvents = await pool.query(
      `select 1 from relation_events where relation_id = $1 and kind = 'removed'`,
      [relation.other]
    );
    expect(removedEvents.rowCount).toBe(0);
  });

  it("counts a pair whose content changed since the panel, and does not apply it", () => {
    expect(byId("hashChanged")).toMatchObject({
      outcome: "excluded",
      reason: "hash_changed",
      hashChecked: true,
      relationId: null,
      decisions: []
    });
  });

  it("excludes a pair that is not in the clone, a missing source, a library with no clone and an unresolved label", () => {
    expect(byId("missing")).toMatchObject({ outcome: "excluded", reason: "note_missing" });
    expect(byId("sourceMissing")).toMatchObject({ outcome: "excluded", reason: "source_missing" });
    expect(byId("spike")).toMatchObject({ outcome: "excluded", reason: "library_without_clone" });
    expect(byId("otherLibrary")).toMatchObject({ outcome: "excluded", reason: "library_other" });
    expect(byId("noMajority")).toMatchObject({ outcome: "excluded", reason: "panel_unresolved" });
    // The same pair twice in the input: the first is applied, the second set aside.
    expect(doc.labels.filter((label) => label.id === "keepAgain")).toEqual([
      expect.objectContaining({ outcome: "excluded", reason: "duplicate_pair" })
    ]);
  });

  it("joins the rest offline, with the decisions of the pair", () => {
    // A note pair with no relation row: the clone's decisions, both deciders.
    expect(byId("offline")).toMatchObject({
      outcome: "joined_offline",
      reason: "no_relation_row",
      relationId: null,
      related: true,
      hashChecked: true
    });
    expect(byId("offline").decisions).toEqual([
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
    expect(byId("offlineEmpty")).toMatchObject({
      outcome: "joined_offline",
      reason: "no_relation_row",
      decisions: []
    });
    // A source pair (no review verb) and the fixture's root pairs.
    expect(byId("sourcePair")).toMatchObject({
      outcome: "joined_offline",
      reason: "source_pair",
      scope: "source",
      hashChecked: false
    });
    expect(byId("synthetic:root:forbidden:P03:P04")).toMatchObject({
      scope: "root",
      outcome: "joined_offline",
      reason: "root_pair",
      related: false,
      expectation: "forbidden",
      pair: [uid(3), uid(4)]
    });
    expect(byId("synthetic:root:expected:P01:P03")).toMatchObject({
      scope: "root",
      outcome: "joined_offline",
      related: true,
      expectation: "expected"
    });
    // A synthetic note pair across a forbidden tuning pair with a decision but no relation.
    const offlineNote = byId(`synthetic:forbidden:${uid(41)}:${uid(44)}`);
    expect(offlineNote).toMatchObject({ outcome: "joined_offline", reason: "no_relation_row" });
    expect(offlineNote.decisions).toEqual([
      {
        deciderKey: "ranker-r",
        scoreScale: "log_odds",
        scoreLoHi: -2,
        scoreHiLo: -3,
        loHash: "rank-41",
        hiHash: "rank-44"
      }
    ]);
  });

  it("keeps the held-out fixture pairs sealed, in the panel class too, and counts unresolved roots", () => {
    expect(byId("synthetic:root:forbidden:P01:P02")).toMatchObject({
      outcome: "excluded",
      reason: "holdout_partition",
      partition: "holdout"
    });
    expect(byId("synthetic:root:expected:P02:P04")).toMatchObject({
      outcome: "excluded",
      reason: "holdout_partition"
    });
    // P05 is a tuning root of the mapping that the clone does not hold.
    expect(byId("synthetic:root:forbidden:P01:P05")).toMatchObject({
      outcome: "excluded",
      reason: "root_unresolved",
      partition: "tuning"
    });
    // A pair filed as tuning that names a held-out root is held out: the roots say, not the entry.
    expect(byId("synthetic:root:forbidden:P03:P06")).toMatchObject({
      outcome: "excluded",
      reason: "holdout_partition",
      partition: "holdout"
    });
    // Nothing is derived from a held-out pair: no note pair of roots A and B is a label.
    expect(
      doc.labels.filter((label) => label.class === "synthetic" && label.scope === "note")
    ).toHaveLength(3);
    // D3 for the PANEL class: a fixture pair that touches a held-out root is not written, whatever its split.
    for (const id of ["holdoutPair", "mixedPair"])
      expect(byId(id), id).toMatchObject({
        class: "panel",
        outcome: "excluded",
        reason: "holdout_partition",
        partition: "holdout",
        relationId: null,
        decisions: [],
        hashChecked: false
      });
    // A pair under a root the mapping does not know cannot be shown to be tuning.
    expect(byId("unresolvedRoot")).toMatchObject({
      outcome: "excluded",
      reason: "root_unresolved",
      partition: null
    });
    // The partition is recorded on the labels that are written or joined.
    expect(byId("keep").partition).toBe("tuning");
    expect(byId("sourcePair").partition).toBe("tuning");
    expect(byId("synthetic:root:forbidden:P03:P04").partition).toBe("tuning");
    expect(byId("synthetic:forbidden:" + `${uid(42)}:${uid(44)}`).partition).toBe("tuning");
    // Another library's pairs carry none.
    expect(byId("otherLibrary").partition).toBeNull();
  });

  it("records the stored type and shown direction, what the relation was before, and the mismatches", () => {
    // `keep`: the typer's guessed direction is not shown, the panel said "symmetric": a mismatch.
    expect(byId("keep")).toMatchObject({
      stored: { type: "supports", direction: "unknown" },
      priorState: "suggested",
      typeMismatch: false,
      directionMismatch: true
    });
    expect(byId("invA")).toMatchObject({ typeMismatch: true, directionMismatch: true });
    // The owner's own Keep stands with the event's before image; a pre-0056 row reads as applied.
    expect(byId("same")).toMatchObject({ priorState: "suggested" });
    expect(byId("legacy")).toMatchObject({
      priorState: "applied",
      stored: { direction: "lo_to_hi" }
    });
    // Removes of what the engine had applied, suggested and withdrawn.
    expect(byId("remove")).toMatchObject({ priorState: "applied", typeMismatch: false });
    expect(byId("invR").priorState).toBe("suggested");
    expect(byId("withdrawn").priorState).toBe("withdrawn");
    // Nothing is told of a label that is not applied.
    for (const id of ["other", "hashChanged", "offline", "holdoutPair"])
      expect(byId(id), id).toMatchObject({
        stored: null,
        priorState: null,
        typeMismatch: false,
        directionMismatch: false
      });
  });

  it("reports the relation-promote jobs the reviews queued", async () => {
    const waiting = Number(
      (
        await pool.query<{ n: string }>(
          `select count(*) as n from jobs where type = 'relation-promote' and status = 'queued'`
        )
      ).rows[0]!.n
    );
    expect(first.promoteQueuedNow).toBeGreaterThan(0);
    expect(first.promoteQueuedNow).toBeLessThanOrEqual(waiting);
    expect(doc.summary.promoteJobsWaiting).toBe(waiting);
    expect(summaryLines(first, false)).toContain(
      `[seed] relation-promote jobs queued by this run: ${first.promoteQueuedNow}; waiting in the clone: ${waiting} (an app started on this clone would run them)`
    );
  });

  it("reports the two classes apart, with the exclusion reasons and their counts", () => {
    expect(doc.summary.panel).toEqual({
      total: 22,
      applied: 8,
      joinedOffline: 3,
      joinedOfflineWithDecisions: 1,
      excluded: 11,
      typeMismatch: 1,
      directionMismatch: 4,
      removedFromApplied: 1,
      removedFromSuggested: 2,
      removedFromWithdrawn: 1
    });
    expect(doc.summary.synthetic).toEqual({
      total: 9,
      applied: 1,
      joinedOffline: 3,
      joinedOfflineWithDecisions: 1,
      excluded: 5,
      typeMismatch: 0,
      directionMismatch: 0,
      removedFromApplied: 0,
      removedFromSuggested: 1,
      removedFromWithdrawn: 0
    });
    expect(doc.summary.excluded).toEqual([
      { class: "panel", reason: "duplicate_pair", count: 1 },
      { class: "panel", reason: "hash_changed", count: 1 },
      { class: "panel", reason: "holdout_partition", count: 2 },
      { class: "panel", reason: "library_other", count: 1 },
      { class: "panel", reason: "library_without_clone", count: 1 },
      { class: "panel", reason: "note_missing", count: 1 },
      { class: "panel", reason: "panel_unresolved", count: 1 },
      { class: "panel", reason: "reviewed_other_verdict", count: 1 },
      { class: "panel", reason: "root_unresolved", count: 1 },
      { class: "panel", reason: "source_missing", count: 1 },
      { class: "synthetic", reason: "already_labelled_by_panel", count: 1 },
      { class: "synthetic", reason: "holdout_partition", count: 3 },
      { class: "synthetic", reason: "root_unresolved", count: 1 }
    ]);
    for (const entry of doc.summary.excluded)
      expect(Object.keys(exclusionReasons)).toContain(entry.reason);
    const lines = summaryLines(first, false);
    expect(lines).toContain(
      "[seed] panel: 22 labels: applied 8, joined offline 3 (1 with decisions), excluded 11"
    );
    expect(lines).toContain(
      "[seed] panel: kept where the panel's type differs from the stored one: 1; where its direction differs from the one shown: 4 (the stored relation is not changed)"
    );
    expect(lines).toContain(
      "[seed] panel: removed what the engine had applied 1, suggested 2, withdrawn 1"
    );
    expect(lines).toContain(
      "[seed] synthetic: removed what the engine had applied 0, suggested 1, withdrawn 0"
    );
    expect(lines).toContain("[seed] verdicts written now: 8; already applied: 1");
    expect(lines.some((line) => line.includes("excluded panel hash_changed: 1"))).toBe(true);
    expect(lines.some((line) => line.includes("excluded panel holdout_partition: 2"))).toBe(true);
  });

  it("leaves what the Inbox's own verb leaves: the same relation state and the same events", async () => {
    // The writer reviewed `invA` (Keep) and `invR` (Remove); the Inbox's path (RelationReviewService.review,
    // the call behind its Keep and Remove verbs) reviews the twins of the same shape directly.
    const service = new RelationReviewService({ getPool: () => pool });
    await service.review({ relationId: relation.invAViaService!, verdict: "keep" });
    await service.review({ relationId: relation.invRViaService!, verdict: "remove" });
    const scrub = (value: unknown) =>
      JSON.stringify(value)
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu, "<id>")
        .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})?/gu, "<time>");
    const picture = async (id: string) => {
      const row = (
        await pool.query(
          `select status::text as status, relation_type, band, direction, direction_source, probability,
                  final_score, vetoed_at is null as "notVetoed", decider_key
             from atomic_note_relations where id = $1`,
          [id]
        )
      ).rows[0];
      const events = (
        await pool.query(
          `select e.kind, e.before, e.after, r.kind as "runKind", r.outcome as "runOutcome", r.counts as "runCounts"
             from relation_events e join relation_match_runs r on r.id = e.run_id
            where e.relation_id = $1 order by e.seq`,
          [id]
        )
      ).rows;
      return scrub({ row, events });
    };
    for (const [written, viaService, verdict] of [
      ["invA", "invAViaService", "kept"],
      ["invR", "invRViaService", "removed"]
    ] as const) {
      expect(byId(written)).toMatchObject({ outcome: "applied" });
      const mine = await picture(relation[written]!);
      const theirs = await picture(relation[viaService]!);
      expect(mine.length).toBeGreaterThan(300);
      expect(mine).toBe(theirs);
      // And it is a real review: one event of the verdict, in a review run, after the match run's own events.
      expect(mine).toContain(`"kind":"${verdict}"`);
      expect(mine).toContain('"runKind":"review"');
    }
  });

  it("is idempotent: a second run writes nothing and reports the same document", async () => {
    const events = await reviewCount();
    const runs = await runCount();
    const jobs = Number(
      (await pool.query<{ n: string }>(`select count(*) as n from jobs`)).rows[0]!.n
    );
    const second = await seedLabelsOnPool(pool, inputs(), options);
    expect(second.writtenNow).toBe(0);
    // Every applied label now stands: the 8 written before and the owner's own.
    expect(second.alreadyApplied).toBe(9);
    expect(second.document).toEqual(first.document);
    expect(await reviewCount()).toBe(events);
    expect(await runCount()).toBe(runs);
    expect(
      Number((await pool.query<{ n: string }>(`select count(*) as n from jobs`)).rows[0]!.n)
    ).toBe(jobs);
  });

  it("carries no text of the library: ids, hashes, scores and enumerations only", () => {
    const text = JSON.stringify(doc) + summaryLines(first, false).join("\n");
    expect(text).not.toMatch(/SECRET/u);
    expect(text).not.toMatch(/example\.com/u);
  });

  it("runs from the command line on a scratch connection file and refuses one outside scratch", async () => {
    const panelFile = join(workDir, "panel.json");
    await writeFile(panelFile, JSON.stringify(fixtureOf(panelItems())));
    const mappingFile = join(workDir, "mapping.json");
    await writeFile(mappingFile, JSON.stringify(mapping()));
    const out = join(workDir, "out", "seed-labels.json");
    const printed: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      printed.push(args.join(" "));
    });
    const events = await reviewCount();

    expect(
      await runSeedCli(
        [
          "--db",
          scratchFile,
          "--panel",
          panelFile,
          "--library",
          "fixture",
          "--fixture-mapping",
          mappingFile,
          "--out",
          out,
          "--commit",
          "abc123"
        ],
        { repoRoot: workDir }
      )
    ).toBe(0);
    const written = parseSeedDocument(JSON.parse(await readFile(out, "utf8")));
    expect(written.profile).toBe("clone1");
    expect(written.labels.map((label) => [label.id, label.outcome])).toEqual(
      doc.labels.map((label) => [label.id, label.outcome])
    );
    expect(await reviewCount()).toBe(events);
    const output = printed.join("\n");
    expect(output).toMatch(/\[seed\] verdicts written now: 0; already applied: 9/u);
    expect(output).toMatch(
      /\[seed\] relation-promote jobs queued by this run: 0; waiting in the clone: \d+/u
    );
    expect(output).toMatch(/\[seed\] wrote /u);
    expect(output).not.toMatch(/SECRET|postgresql:|seed-[0-9a-f]{8}-/u);

    // The same connection outside scratch: refused before anything is read, nothing written.
    const outside = join(workDir, "profiles", "env-c", "database", "dev-connection.json");
    await mkdir(dirname(outside), { recursive: true });
    await writeFile(outside, JSON.stringify({ connectionString }));
    await expect(
      runSeedCli(
        [
          "--db",
          outside,
          "--panel",
          panelFile,
          "--library",
          "golden",
          "--out",
          join(workDir, "out2.json")
        ],
        { repoRoot: workDir }
      )
    ).rejects.toThrow(/Refusing a target outside this repository's \.cache\/f<N>\/scratch\//u);
    expect(await reviewCount()).toBe(events);
  });

  it("writes only on the clone's own cluster: a file that points at another cluster's port is refused before the first write", async () => {
    // Two clusters. Clone 2's connection file carries clone 1's connection string (a stale port that now
    // serves another cluster, or a file under scratch that names a live profile's port).
    const dataDir2 = join(workDir, ".cache/f6/scratch/clone2/database/postgres-data");
    await mkdir(dirname(dataDir2), { recursive: true });
    const manager2 = new PostgresSidecarManager({
      binDir: sidecar.binDir,
      dataDir: dataDir2,
      database: "seed_other",
      user: "seed_other",
      password: `seed-${randomUUID()}`,
      startupTimeoutMs: 30_000,
      shutdownTimeoutMs: 10_000
    });
    const connection2 = (await manager2.start()).connectionString;
    try {
      const panelFile = join(workDir, "panel-own.json");
      await writeFile(panelFile, JSON.stringify(fixtureOf(panelItems())));
      const mappingFile = join(workDir, "mapping-own.json");
      await writeFile(mappingFile, JSON.stringify(mapping()));
      const argv = (db: string, ...extra: string[]) => [
        "--db",
        db,
        "--panel",
        panelFile,
        "--library",
        "fixture",
        "--fixture-mapping",
        mappingFile,
        ...extra
      ];
      const own = { repoRoot: workDir };
      const file = async (relative: string, body: Record<string, unknown>) => {
        const path = join(workDir, relative);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, JSON.stringify(body));
        return path;
      };
      const events = await reviewCount();
      const jobs = Number(
        (await pool.query<{ n: string }>(`select count(*) as n from jobs`)).rows[0]!.n
      );
      const unchanged = async () => {
        expect(await reviewCount()).toBe(events);
        expect(
          Number((await pool.query<{ n: string }>(`select count(*) as n from jobs`)).rows[0]!.n)
        ).toBe(jobs);
      };

      // Clone 2's file names clone 1's server: refused, for a write and for a dry run.
      const crossed = await file(".cache/f6/scratch/clone2/database/dev-connection.json", {
        connectionString,
        slug: "clone2"
      });
      await expect(
        runSeedCli(argv(crossed, "--out", join(workDir, "crossed.json")), own)
      ).rejects.toThrow(/not the cluster of the connection file's clone folder/u);
      await expect(runSeedCli(argv(crossed, "--dry-run"), own)).rejects.toThrow(
        /not the cluster of the connection file's clone folder/u
      );
      await unchanged();
      // Its own file for its own cluster passes the gate (the cluster has no schema: the run then fails
      // later, on its own terms, not on the gate).
      const ownFile2 = await file(".cache/f6/scratch/clone2/database/own.json", {
        connectionString: connection2
      });
      await expect(runSeedCli(argv(ownFile2, "--dry-run"), own)).rejects.not.toThrow(/Refusing/u);

      // A dataDir in the file: the cluster that answers must be that one, and inside the clone's folder.
      const explicit = await file(".cache/f6/scratch/clone1/database/explicit.json", {
        connectionString,
        dataDir: join(workDir, ".cache/f6/scratch/clone1/database/postgres-data")
      });
      expect(await runSeedCli(argv(explicit, "--dry-run"), own)).toBe(0);
      const elsewhere = await file(".cache/f6/scratch/clone1/database/elsewhere.json", {
        connectionString,
        dataDir: dataDir2
      });
      await expect(runSeedCli(argv(elsewhere, "--dry-run"), own)).rejects.toThrow(
        /data directory is outside its clone folder/u
      );
      const missing = await file(".cache/f6/scratch/clone3/database/dev-connection.json", {
        connectionString
      });
      await expect(runSeedCli(argv(missing, "--dry-run"), own)).rejects.toThrow(
        /data directory does not exist/u
      );
      await unchanged();

      // The reader holds the same line: refused, and a warning only with --allow-outside-scratch.
      const out = join(workDir, "export.json");
      await expect(runExportCli(["--db", crossed, "--out", out], own)).rejects.toThrow(
        /not the cluster of the connection file's clone folder/u
      );
      const printed: string[] = [];
      vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
        printed.push(args.join(" "));
      });
      expect(
        await runExportCli(["--db", crossed, "--out", out, "--allow-outside-scratch"], own)
      ).toBe(0);
      expect(printed.join("\n")).toMatch(
        /\[labels\] warning: Refusing: the server that answers is not the cluster/u
      );
      expect(await runExportCli(["--db", explicit, "--out", out], own)).toBe(0);
    } finally {
      await manager2.stop().catch(() => undefined);
    }
  }, 120_000);

  it("does not turn a second, different verdict into an overwrite when the label flips", async () => {
    // Flip the panel's verdict on the pair the writer removed: the relation keeps the Remove.
    const flipped = panelItems().map((entry) =>
      entry.pairId === "remove" ? { ...entry, related: true, type: "supports" } : entry
    );
    const before = await reviewCount();
    const result = await seedLabelsOnPool(
      pool,
      { panel: fixtureOf(flipped), mapping: mapping() },
      options
    );
    expect(result.writtenNow).toBe(0);
    const entry = result.document!.labels.find((label) => label.id === "remove")!;
    expect(entry).toMatchObject({ outcome: "excluded", reason: "reviewed_other_verdict" });
    expect(await stateOf(relation.remove!)).toBe("rejected");
    expect(await reviewCount()).toBe(before);
  });
});
