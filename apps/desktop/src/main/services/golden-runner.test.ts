import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processingPresetStages } from "@app/domain";
import type { SourceRelationChunk } from "@app/db";
import {
  AiCassette,
  AiModelRegistry,
  AiProviderError,
  setAiAdapterDecorator,
  type AiCassetteStats,
  type AiModelAdapter,
  type AiModelDescriptor,
  type AiTaskRequest,
  type AiTaskResult
} from "@app/ai";

import {
  buildGoldenSummary,
  classifyGoldenLibrary,
  mergeGoldenManifests,
  contentDigest,
  distribution,
  goldenManifestFiles,
  goldenManifestSchema,
  goldenRunStages,
  goldenSourcePath,
  goldenUserAgent,
  importSources,
  installGoldenRecordRetry,
  isDeciderSkip,
  prepareGoldenRun,
  readGoldenRunEnvironment,
  readLimitedBody,
  selectGoldenSources,
  stableUuid,
  summarizeStages,
  trimGoldenText,
  verifyGoldenFile,
  waitForBatch,
  waitForTopicLane,
  type GoldenLibrarySource,
  type GoldenManifest,
  type GoldenRunOptions
} from "./golden-runner.js";
import { isExtractionPinned, setExtractionPin } from "./extraction-pin.js";
import { createLiveTokenCap } from "./golden-token-cap.js";
import { relationLinkRuntime, resetRelationLinkRuntime } from "./relations/link-runtime.js";
import { createTopicTreeServices } from "./topic-tree/index.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const bytes = (text: string) => Buffer.byteLength(text);

const files = {
  web: "<html><body><p>Forgetting curve text.</p></body></html>",
  paper: "%PDF-1.7 fake paper",
  chapter: "<p>Capítulo I.</p>"
};

function testManifest(pinned = true): GoldenManifest {
  const pin = (text: string) => (pinned ? { sha256: sha(text), bytes: bytes(text) } : {});
  return goldenManifestSchema.parse({
    format: "memora-golden-manifest",
    version: 1,
    name: "test",
    description: "Test library",
    capturedAt: "2026-10-14T00:00:00.000Z",
    sources: [
      {
        key: "web",
        kind: "document",
        import: "webCapture",
        title: "Forgetting curve",
        language: "en",
        license: "CC-BY-SA-4.0",
        attribution: "Wikipedia",
        format: "html",
        url: "https://example.org/render",
        pageUrl: "https://example.org/page",
        sha256: null,
        bytes: null,
        ...pin(files.web)
      },
      {
        key: "paper",
        kind: "document",
        import: "file",
        title: "A paper",
        language: "en",
        license: "CC-BY-4.0",
        attribution: "Authors",
        format: "pdf",
        url: "https://example.org/paper.pdf",
        sha256: null,
        bytes: null,
        ...pin(files.paper),
        descriptor: { type: "AcademicPaper", doi: "10.1371/journal.pone.0120644" }
      },
      {
        key: "book",
        kind: "container",
        title: "O Alienista",
        language: "pt-BR",
        license: "public-domain",
        attribution: "Machado de Assis",
        descriptor: { type: "Book", creators: [{ name: "Machado de Assis", role: "author" }] },
        children: [
          {
            key: "book-01",
            kind: "document",
            import: "file",
            title: "I. Capítulo",
            language: "pt-BR",
            license: "public-domain",
            attribution: "Machado de Assis",
            format: "html",
            url: "https://example.org/1",
            sha256: null,
            bytes: null,
            ...pin(files.chapter),
            descriptor: { type: "BookChapter", chapterNumber: "I" }
          }
        ]
      }
    ]
  });
}

let workspace: string;
let userData: string;
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "memora-golden-"));
  userData = join(workspace, "userData");
  await mkdir(join(userData, "database"), { recursive: true });
  await writeFile(
    join(userData, "database", "dev-connection.json"),
    JSON.stringify({ developmentOnly: true })
  );
});
afterEach(async () => {
  // A recording's preparation installs the process-wide adapter decorator (the record retry).
  setAiAdapterDecorator(null);
  await rm(workspace, { recursive: true, force: true });
});

async function writeSources(manifest: GoldenManifest) {
  const content: Record<string, string> = {
    web: files.web,
    paper: files.paper,
    "book-01": files.chapter
  };
  for (const file of goldenManifestFiles(manifest)) {
    const path = goldenSourcePath(workspace, file);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, content[file.key]!);
  }
  const manifestPath = join(workspace, "manifest.json");
  await writeFile(manifestPath, JSON.stringify(manifest));
  return manifestPath;
}

function stats(mode: "record" | "replay", misses = 0, liveTokens = 0): AiCassetteStats {
  return {
    mode,
    directory: "/cassette",
    served: 0,
    recorded: 0,
    misses,
    liveTokens,
    maxLiveTokens: null,
    byTask: {},
    missDetails: misses
      ? [{ key: "k", taskType: "summarization", occurrence: 0, requestPath: "/m" }]
      : []
  };
}

function fakeServices(
  input: {
    sources?: number;
    /** The sources the reset guard reads; when set they also make up the library count. */
    librarySources?: GoldenLibrarySource[];
    pendingJobs?: Array<{ type: string; count: number }>;
    dump?: boolean;
    /** What the reset does: empty the library (default), throw, or leave the rows behind. */
    reset?: "empties" | "fails" | "keeps";
    /** The root sources the pair verdicts resolve against. */
    roots?: Array<{ id: string; title: string; type: string }>;
  } = {}
) {
  const queries: string[] = [];
  const calls: Array<[string, unknown]> = [];
  const library = {
    rows: input.librarySources ?? [],
    sources: input.sources ?? input.librarySources?.length ?? 0,
    pendingJobs: input.pendingJobs ?? []
  };
  const pool = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("parent_source_item_id is null")) return { rows: input.roots ?? [] };
      if (sql.includes("as sources")) return { rows: [{ sources: library.sources, notes: 0 }] };
      if (sql.includes("from jobs")) return { rows: library.pendingJobs };
      if (sql.includes("originalSha256")) return { rows: library.rows };
      return { rows: [] };
    }
  };
  const libraryReset = {
    reset: async () => {
      calls.push(["reset", null]);
      if (input.reset === "fails") throw new Error("errors.common.permissionDenied");
      const deletedSources = library.sources;
      if (input.reset !== "keeps") {
        library.rows = [];
        library.sources = 0;
        library.pendingJobs = [];
      }
      return { deletedSources, deletedAtomicNotes: 0, deletedFiles: 0, failedFiles: 0 };
    }
  };
  const backup = {
    create: async (root: string) => {
      calls.push(["backup", root]);
      const path = join(root, "memora-backup-test");
      await mkdir(path, { recursive: true });
      if (input.dump !== false) await writeFile(join(path, "database.dump"), "PGDMP");
      return {
        path,
        createdAt: "2026-10-14T00:00:00.000Z",
        included: ["database"] as Array<"database">,
        verified: true
      };
    }
  };
  const limits: Array<number | null> = [];
  const cassette = {
    stats: () => stats("record"),
    limitLiveTokens: (max: number | null) => {
      calls.push(["limitLiveTokens", max]);
      limits.push(max);
    },
    wrap: (adapter: AiModelAdapter) => adapter
  };
  return {
    calls,
    pool,
    backup,
    cassette,
    limits,
    libraryReset,
    queries
  };
}

function prepareInput(
  manifestPath: string,
  services: ReturnType<typeof fakeServices>,
  overrides: Partial<Parameters<typeof prepareGoldenRun>[0]> = {}
): Parameters<typeof prepareGoldenRun>[0] {
  return {
    env: { MEMORA_GOLDEN_RUN: manifestPath, MEMORA_GOLDEN_MAX_TOKENS: "1000000" },
    isPackaged: false,
    userDataPath: userData,
    workspaceRoot: workspace,
    pool: services.pool as unknown as GoldenRunOptions["pool"],
    cassette: services.cassette,
    backup: services.backup,
    libraryReset: services.libraryReset,
    ingestion: {} as GoldenRunOptions["ingestion"],
    hierarchy: {} as GoldenRunOptions["hierarchy"],
    jobs: {} as GoldenRunOptions["jobs"],
    settings: { getApp: async () => ({}) as never },
    quit: () => undefined,
    log: () => undefined,
    readRoutes: async () => [{ task: "embedding" }],
    ...overrides
  };
}

describe("golden run environment", () => {
  it("is off without MEMORA_GOLDEN_RUN and refused in packaged builds", () => {
    const options = { isPackaged: false, workspaceRoot: "/repo" };
    expect(readGoldenRunEnvironment({}, options)).toBeNull();
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_RUN: "  " }, options)).toBeNull();
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "scripts/golden/manifest.json" },
        { ...options, isPackaged: true }
      )
    ).toThrow("packaged");
  });

  it("reads MEMORA_GOLDEN_RESET strictly: only 1 turns the destructive reset on", () => {
    const options = { isPackaged: false, workspaceRoot: "/repo" };
    const read = (reset: string | undefined, extra: Record<string, string> = {}) =>
      readGoldenRunEnvironment(
        {
          MEMORA_GOLDEN_RUN: "m.json",
          ...(reset === undefined ? {} : { MEMORA_GOLDEN_RESET: reset }),
          ...extra
        },
        options
      );
    expect(read(undefined)).toMatchObject({ resetLibrary: false });
    expect(read("")).toMatchObject({ resetLibrary: false });
    expect(read("0")).toMatchObject({ resetLibrary: false });
    expect(read("1")).toMatchObject({ resetLibrary: true });
    expect(() => read("true")).toThrow("MEMORA_GOLDEN_RESET must be 1");
    expect(() => read("1", { MEMORA_GOLDEN_ALLOW_NONEMPTY: "1" })).toThrow("contradict");
    expect(read("1", { MEMORA_GOLDEN_RESET_ALSO: " a.json, ,b/c.json" })).toMatchObject({
      resetAlsoManifestPaths: ["/repo/a.json", "/repo/b/c.json"]
    });
    expect(() => read(undefined, { MEMORA_GOLDEN_RESET_ALSO: "a.json" })).toThrow(
      "MEMORA_GOLDEN_RESET_ALSO only applies"
    );
    // Not requested without a golden run, but never honored in a packaged build either.
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_RESET: "1" }, options)).toBeNull();
    expect(() =>
      readGoldenRunEnvironment({ MEMORA_GOLDEN_RESET: "1" }, { ...options, isPackaged: true })
    ).toThrow("MEMORA_GOLDEN_RESET is refused in packaged builds");
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_RESET: "1" },
        { ...options, isPackaged: true }
      )
    ).toThrow("packaged");
  });

  it("resolves the manifest against the repository and reads the flags", () => {
    expect(
      readGoldenRunEnvironment(
        {
          MEMORA_GOLDEN_RUN: "scripts/golden/manifest.json",
          MEMORA_GOLDEN_ALLOW_NONEMPTY: "1",
          MEMORA_GOLDEN_EXIT: "1",
          MEMORA_GOLDEN_MAX_TOKENS: "500000"
        },
        { isPackaged: false, workspaceRoot: "/repo" }
      )
    ).toEqual({
      manifestPath: "/repo/scripts/golden/manifest.json",
      allowNonEmpty: true,
      resetLibrary: false,
      resetAlsoManifestPaths: [],
      exitWhenDone: true,
      maxLiveTokens: 500000,
      only: null,
      sourcePairsPath: null,
      topics: { golden: true, mode: "deterministic", arrival: "per-source" },
      pin: { read: true, mode: "extraction" },
      relations: "live",
      schemaProbeCalls: null
    });
    expect(
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_ONLY: " a-b, c ,," },
        { isPackaged: false, workspaceRoot: "/repo" }
      )
    ).toMatchObject({ only: ["a-b", "c"] });
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_ONLY: "Not A Key" },
        { isPackaged: false, workspaceRoot: "/repo" }
      )
    ).toThrow("MEMORA_GOLDEN_ONLY");
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_MAX_TOKENS: "-1" },
        { isPackaged: false, workspaceRoot: "/repo" }
      )
    ).toThrow("MEMORA_GOLDEN_MAX_TOKENS");
  });
});

describe("golden source pair environment (MEMORA_GOLDEN_SOURCE_PAIRS)", () => {
  const options = { isPackaged: false, workspaceRoot: "/repo" };

  it("is off by default and resolves the pair list against the repository", () => {
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_RUN: "m.json" }, options)).toMatchObject({
      sourcePairsPath: null
    });
    expect(
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_SOURCE_PAIRS: "  " },
        options
      )
    ).toMatchObject({ sourcePairsPath: null });
    expect(
      readGoldenRunEnvironment(
        {
          MEMORA_GOLDEN_RUN: "m.json",
          MEMORA_GOLDEN_SOURCE_PAIRS: " scripts/golden/source-pairs/spike-f3-gold.json "
        },
        options
      )
    ).toMatchObject({ sourcePairsPath: "/repo/scripts/golden/source-pairs/spike-f3-gold.json" });
  });

  it("is accepted only with a golden run, and never in a packaged build", () => {
    expect(() =>
      readGoldenRunEnvironment({ MEMORA_GOLDEN_SOURCE_PAIRS: "pairs.json" }, options)
    ).toThrow("MEMORA_GOLDEN_SOURCE_PAIRS needs MEMORA_GOLDEN_RUN");
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_SOURCE_PAIRS: "pairs.json" },
        { ...options, isPackaged: true }
      )
    ).toThrow("MEMORA_GOLDEN_SOURCE_PAIRS is refused in packaged builds");
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_SOURCE_PAIRS: "pairs.json" },
        { ...options, isPackaged: true }
      )
    ).toThrow("packaged");
    // Without either variable a build that is not asked for it stays off.
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_SOURCE_PAIRS: "" }, options)).toBeNull();
  });
});

describe("golden manifest", () => {
  it("accepts the repository manifest: small, mixed and licensed for local copies", async () => {
    const manifest = goldenManifestSchema.parse(
      JSON.parse(await readFile(join(process.cwd(), "scripts/golden/manifest.json"), "utf8"))
    );
    const all = goldenManifestFiles(manifest);
    expect(manifest.sources.length).toBeGreaterThanOrEqual(10);
    expect(manifest.sources.length).toBeLessThanOrEqual(12);
    expect(new Set(all.map((file) => file.format))).toEqual(
      new Set(["pdf", "html", "markdown", "text"])
    );
    expect(new Set(manifest.sources.map((source) => source.language.slice(0, 2)))).toEqual(
      new Set(["en", "pt"])
    );
    expect(manifest.sources.some((source) => source.kind === "container")).toBe(true);
    expect(all.filter((file) => file.url.includes("wikipedia.org"))).toHaveLength(2);
    for (const file of all)
      expect(file.license).toMatch(/^(CC-BY-4\.0|CC-BY-SA-4\.0|public-domain)$/);
    // Every Portuguese source uses one locale, and plain-text sources drop their boilerplate.
    expect(
      new Set(
        manifest.sources.filter((source) => source.language.startsWith("pt")).map((s) => s.language)
      )
    ).toEqual(new Set(["pt-BR"]));
    expect(all.filter((file) => file.format === "text").every((file) => "trim" in file)).toBe(true);
  });

  it("accepts a trim only on text files", () => {
    const base = testManifest(false);
    const paper = { ...base.sources[1], trim: { start: "a", end: "b" } };
    expect(goldenManifestSchema.safeParse({ ...base, sources: [paper] }).success).toBe(false);
    const text = { ...paper, format: "text", url: "https://example.org/a.txt" };
    expect(goldenManifestSchema.safeParse({ ...base, sources: [text] }).success).toBe(true);
  });

  it("rejects duplicate keys, plain HTTP, invalid descriptors and non-container roots", () => {
    const base = testManifest(false);
    const variants: unknown[] = [
      { ...base, sources: [...base.sources, base.sources[0]] },
      { ...base, sources: [{ ...base.sources[1], url: "http://example.org/paper.pdf" }] },
      {
        ...base,
        sources: [{ ...base.sources[1], descriptor: { type: "AcademicPaper", title: "x" } }]
      },
      { ...base, sources: [{ ...base.sources[1], descriptor: { type: "Nope" } }] },
      { ...base, sources: [{ ...base.sources[0], format: "pdf" }] },
      {
        ...base,
        sources: [{ ...base.sources[2], descriptor: { type: "WebArticle" } }]
      }
    ];
    for (const variant of variants)
      expect(goldenManifestSchema.safeParse(variant).success, JSON.stringify(variant)).toBe(false);
  });

  it("processes the full knowledge plan without organizeKnowledge", () => {
    expect(goldenRunStages).toEqual(processingPresetStages.full_knowledge);
    expect(goldenRunStages).not.toContain("organizeKnowledge");
    expect(goldenRunStages).toEqual(
      expect.arrayContaining(["embedding", "summarization", "atomicNoteMatching", "sourceMatching"])
    );
  });
});

describe("golden source files", () => {
  it("are verified by size and SHA-256", async () => {
    const path = join(workspace, "file.txt");
    expect(await verifyGoldenFile(path, { sha256: null, bytes: null })).toEqual({
      status: "unpinned"
    });
    expect(await verifyGoldenFile(path, { sha256: sha("x"), bytes: 1 })).toEqual({
      status: "missing"
    });
    await writeFile(path, "x");
    expect(await verifyGoldenFile(path, { sha256: sha("x"), bytes: 1 })).toEqual({ status: "ok" });
    await writeFile(path, "y");
    expect(await verifyGoldenFile(path, { sha256: sha("x"), bytes: 1 })).toEqual({
      status: "mismatch",
      sha256: sha("y"),
      bytes: 1
    });
  });

  it("derive stable UUID-shaped capture IDs", () => {
    expect(stableUuid("golden:web")).toBe(stableUuid("golden:web"));
    expect(stableUuid("golden:web")).not.toBe(stableUuid("golden:other"));
    expect(stableUuid("golden:web")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
  });
});

describe("golden run preparation", () => {
  it("backs up first, arms the live token cap and touches no legacy automation", async () => {
    const manifest = testManifest();
    const services = fakeServices();
    const events: Array<[string, Record<string, unknown> | undefined]> = [];
    const run = await prepareGoldenRun(
      prepareInput(await writeSources(manifest), services, {
        log: (event, data) => events.push([event, data])
      })
    );
    expect(run.backup).toEqual({
      path: join(workspace, ".cache", "f0", "backups", "memora-backup-test"),
      createdAt: "2026-10-14T00:00:00.000Z",
      bytes: 5
    });
    // The backup is the first change and the live token cap the second: nothing else is called,
    // and neither the run nor its log carries a legacy automation pause.
    expect(services.calls.map(([name]) => name)).toEqual(["backup", "limitLiveTokens"]);
    expect(services.limits).toEqual([1000000]);
    expect(run).not.toHaveProperty("automation");
    const prepared = events.find(([event]) => event === "prepared")?.[1] ?? {};
    expect(prepared).not.toHaveProperty("pausedPolicies");
    expect(prepared).not.toHaveProperty("pausedSchedules");
  });

  it("refuses a non-empty library unless explicitly allowed, changing nothing", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({ sources: 3 });
    await expect(prepareGoldenRun(prepareInput(manifestPath, services))).rejects.toThrow(
      "not empty"
    );
    expect(services.calls).toEqual([]);
    const allowed = fakeServices({ sources: 3 });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, allowed, {
          env: {
            MEMORA_GOLDEN_RUN: manifestPath,
            MEMORA_GOLDEN_ALLOW_NONEMPTY: "1",
            MEMORA_GOLDEN_MAX_TOKENS: "10"
          }
        })
      )
    ).resolves.toMatchObject({ manifest: { name: "test" } });
  });

  it("refuses queued or running jobs, which the supervisor would claim, changing nothing", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({
      pendingJobs: [
        { type: "maintenance", count: 1 },
        { type: "organization", count: 2 }
      ]
    });
    await expect(prepareGoldenRun(prepareInput(manifestPath, services))).rejects.toThrow(
      "3 jobs are queued or running (maintenance 1, organization 2)"
    );
    expect(services.calls).toEqual([]);
  });

  it("needs a cap on live tokens to record, and none to replay", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices();
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, { env: { MEMORA_GOLDEN_RUN: manifestPath } })
      )
    ).rejects.toThrow("MEMORA_GOLDEN_MAX_TOKENS");
    expect(services.calls).toEqual([]);

    const replay = fakeServices();
    replay.cassette.stats = () => stats("replay");
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, replay, { env: { MEMORA_GOLDEN_RUN: manifestPath } })
      )
    ).resolves.toMatchObject({ manifest: { name: "test" } });
    expect(replay.limits).toEqual([]);
  });

  it("runs only the requested top-level sources", async () => {
    const manifestPath = await writeSources(testManifest());
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, fakeServices(), {
        env: {
          MEMORA_GOLDEN_RUN: manifestPath,
          MEMORA_GOLDEN_MAX_TOKENS: "10",
          MEMORA_GOLDEN_ONLY: "web,book"
        }
      })
    );
    expect(run.manifest.sources.map((source) => source.key)).toEqual(["web", "book"]);
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, fakeServices(), {
          env: {
            MEMORA_GOLDEN_RUN: manifestPath,
            MEMORA_GOLDEN_MAX_TOKENS: "10",
            MEMORA_GOLDEN_ONLY: "web,nope"
          }
        })
      )
    ).rejects.toThrow("unknown sources: nope");
    const manifest = testManifest();
    expect(selectGoldenSources(manifest, null)).toBe(manifest);
  });

  it("needs a cassette, the DEV database, verified files and a configured route", async () => {
    const manifestPath = await writeSources(testManifest());
    await expect(
      prepareGoldenRun(prepareInput(manifestPath, fakeServices(), { cassette: null }))
    ).rejects.toThrow("MEMORA_AI_CASSETTE");
    await expect(
      prepareGoldenRun(prepareInput(manifestPath, fakeServices(), { isPackaged: true }))
    ).rejects.toThrow("packaged");
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, fakeServices(), { userDataPath: join(workspace, "other") })
      )
    ).rejects.toThrow("DEV PostgreSQL");

    const unpinned = await writeSources(testManifest(false));
    const services = fakeServices();
    await expect(prepareGoldenRun(prepareInput(unpinned, services))).rejects.toThrow(
      "web: unpinned"
    );
    expect(services.calls).toEqual([]);

    await writeSources(testManifest());
    const noRoute = fakeServices();
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, noRoute, {
          readRoutes: async () => {
            throw new Error("The golden run needs a configured reranking route");
          }
        })
      )
    ).rejects.toThrow("reranking route");
    expect(noRoute.calls).toEqual([]);
  });

  it("stops before arming the token cap when the backup holds no dump", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({ dump: false });
    await expect(prepareGoldenRun(prepareInput(manifestPath, services))).rejects.toThrow(
      "no database dump"
    );
    expect(services.calls.map(([name]) => name)).toEqual(["backup"]);
    expect(services.limits).toEqual([]);
  });
});

const goldenSource = (
  overrides: Partial<GoldenLibrarySource> & Pick<GoldenLibrarySource, "id">
): GoldenLibrarySource => ({
  parentId: null,
  type: "StandaloneArticle",
  title: "Some source",
  origin: "file_upload",
  captureRequestId: null,
  originalSha256: [],
  // Imported sources hold a document and its original; a bare row is built with `bareLeftover`.
  documents: 1,
  assets: 1,
  ...overrides
});
/** The row a failed import left behind: no document and no asset. */
const bareLeftover = (
  overrides: Partial<GoldenLibrarySource> & Pick<GoldenLibrarySource, "id">
): GoldenLibrarySource => goldenSource({ documents: 0, assets: 0, ...overrides });
const goldenPaper = (id = "paper-1") =>
  goldenSource({ id, type: "AcademicPaper", title: "A paper", originalSha256: [sha(files.paper)] });
const goldenWeb = (id = "web-1") =>
  goldenSource({
    id,
    type: "WebArticle",
    title: "Forgetting curve",
    origin: "web_capture",
    captureRequestId: stableUuid("golden:web")
  });
const goldenBook = (id = "book-1") =>
  goldenSource({ id, type: "Book", title: "O Alienista", origin: "manual" });
const goldenChapter = (id = "chapter-1", parentId = "book-1") =>
  goldenSource({
    id,
    parentId,
    type: "BookChapter",
    title: "I. Capítulo",
    originalSha256: [sha(files.chapter)]
  });
const foreignSource = (id = "mine-1") =>
  goldenSource({
    id,
    title: "My own reading notes",
    originalSha256: [sha("something the owner imported")]
  });

describe("golden library classification", () => {
  it("proves file imports by the SHA-256 of their original bytes, whatever their title", () => {
    const result = classifyGoldenLibrary(testManifest(), [
      { ...goldenPaper(), title: "Renamed by the owner afterwards" }
    ]);
    expect(result.golden.map((source) => source.id)).toEqual(["paper-1"]);
    expect(result.foreign).toEqual([]);
  });

  it("treats sources of any merged golden manifest as golden, and nothing else", () => {
    const full = testManifest();
    const withoutWeb = {
      sources: full.sources.filter(
        (source) => !(source.kind === "document" && source.import === "webCapture")
      )
    };
    expect(classifyGoldenLibrary(withoutWeb, [goldenWeb()]).foreign).toHaveLength(1);
    const merged = mergeGoldenManifests([withoutWeb, full]);
    expect(classifyGoldenLibrary(merged, [goldenWeb(), goldenPaper()]).foreign).toEqual([]);
    expect(classifyGoldenLibrary(merged, [foreignSource("mine")]).foreign).toHaveLength(1);
  });

  it("proves web captures by the capture ID derived from the manifest key", () => {
    const manifest = testManifest();
    expect(classifyGoldenLibrary(manifest, [goldenWeb()]).foreign).toEqual([]);
    const lookalikes = [
      { ...goldenWeb("a"), captureRequestId: "11111111-1111-4111-8111-111111111111" },
      { ...goldenWeb("b"), origin: "manual" },
      { ...goldenWeb("c"), captureRequestId: null }
    ];
    expect(classifyGoldenLibrary(manifest, lookalikes).foreign.map((item) => item.id)).toEqual([
      "a",
      "b",
      "c"
    ]);
  });

  it("proves a container by its type and title and by every direct child being its pinned file", () => {
    const manifest = testManifest();
    expect(classifyGoldenLibrary(manifest, [goldenBook(), goldenChapter()]).foreign).toEqual([]);
    // An interrupted import left the container empty: nothing in it can be lost.
    expect(classifyGoldenLibrary(manifest, [goldenBook()]).foreign).toEqual([]);
    const mixed = classifyGoldenLibrary(manifest, [
      goldenBook(),
      goldenChapter(),
      { ...foreignSource("stray"), parentId: "book-1", title: "My chapter" }
    ]);
    expect(mixed.golden).toEqual([]);
    expect(mixed.foreign).toEqual([
      expect.objectContaining({
        id: "book-1",
        reason: expect.stringContaining('its child "My chapter" is not a pinned file')
      })
    ]);
    // The chapter's SHA is pinned, but another container's chapter does not belong to this book.
    const other = classifyGoldenLibrary(manifest, [
      { ...goldenBook(), title: "Another book" },
      goldenChapter()
    ]);
    expect(other.foreign.map((item) => item.id)).toEqual(["book-1"]);
  });

  it("covers what is materialized under a golden root and flags what no root reaches", () => {
    const manifest = testManifest();
    const section = goldenSource({
      id: "section-1",
      parentId: "paper-1",
      type: "DocumentSection",
      title: "Methods"
    });
    expect(classifyGoldenLibrary(manifest, [goldenPaper(), section]).foreign).toEqual([]);
    const cycle = classifyGoldenLibrary(manifest, [
      goldenSource({ id: "x", parentId: "y" }),
      goldenSource({ id: "y", parentId: "x" })
    ]);
    expect(cycle.foreign.map((item) => item.id)).toEqual(["x", "y"]);
  });

  it("never matches an unpinned manifest entry or a source without original bytes", () => {
    const unpinned = testManifest(false);
    expect(classifyGoldenLibrary(unpinned, [goldenPaper()]).foreign).toHaveLength(1);
    expect(
      classifyGoldenLibrary(testManifest(), [goldenSource({ id: "manual-note", origin: "manual" })])
        .foreign
    ).toHaveLength(1);
  });
});

describe("golden library leftovers of a failed import", () => {
  it("treats a root without document, asset or content under it as golden when type and title match", () => {
    const manifest = testManifest();
    const paper = bareLeftover({ id: "paper-1", type: "AcademicPaper", title: "A paper" });
    const web = bareLeftover({
      id: "web-1",
      type: "WebArticle",
      title: "Forgetting curve",
      origin: "web_capture"
    });
    const book = bareLeftover({ id: "book-1", type: "Book", title: "O Alienista" });
    const emptyChild = bareLeftover({
      id: "child-1",
      parentId: "paper-1",
      type: "DocumentSection",
      title: "Methods"
    });
    const result = classifyGoldenLibrary(manifest, [paper, web, book, emptyChild]);
    expect(result.foreign).toEqual([]);
    expect(result.golden.map((source) => source.id)).toEqual(["paper-1", "web-1", "book-1"]);
  });

  it("still refuses a content-less root whose title or type is not in the manifest", () => {
    const manifest = testManifest();
    const result = classifyGoldenLibrary(manifest, [
      bareLeftover({ id: "other-title", type: "AcademicPaper", title: "Another paper" }),
      bareLeftover({ id: "other-type", type: "StandaloneArticle", title: "A paper" }),
      bareLeftover({ id: "case", type: "AcademicPaper", title: "a paper" }),
      bareLeftover({ id: "spaces", type: "AcademicPaper", title: "A paper " })
    ]);
    expect(result.golden).toEqual([]);
    expect(result.foreign.map((item) => item.id)).toEqual([
      "other-title",
      "other-type",
      "case",
      "spaces"
    ]);
  });

  it("still refuses a matching root that has a document, an asset or content under it", () => {
    const manifest = testManifest();
    const paper = { id: "paper-1", type: "AcademicPaper", title: "A paper", originalSha256: [] };
    const withDocument = bareLeftover({ ...paper, id: "with-document", documents: 1 });
    const withAsset = bareLeftover({ ...paper, id: "with-asset", assets: 1 });
    const parent = bareLeftover({ ...paper, id: "parent" });
    const contentChild = bareLeftover({
      id: "child",
      parentId: "parent",
      type: "DocumentSection",
      title: "Methods"
    });
    const grandchild = goldenSource({
      id: "grandchild",
      parentId: "child",
      type: "DocumentSection",
      title: "Deep"
    });
    const result = classifyGoldenLibrary(manifest, [
      withDocument,
      withAsset,
      parent,
      contentChild,
      grandchild
    ]);
    expect(result.golden).toEqual([]);
    expect(result.foreign.map((item) => item.id).sort()).toEqual(
      ["parent", "with-asset", "with-document"].sort()
    );
  });
});

describe("golden library reset (MEMORA_GOLDEN_RESET=1)", () => {
  const resetEnvironment = (manifestPath: string) => ({
    MEMORA_GOLDEN_RUN: manifestPath,
    MEMORA_GOLDEN_MAX_TOKENS: "1000000",
    MEMORA_GOLDEN_RESET: "1"
  });
  const names = (services: ReturnType<typeof fakeServices>) => services.calls.map(([name]) => name);

  it("resets a library of golden sources after the backup, then continues as on an empty library", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({
      librarySources: [goldenWeb(), goldenPaper(), goldenBook(), goldenChapter()],
      pendingJobs: [{ type: "ingestion", count: 2 }]
    });
    const events: Array<[string, Record<string, unknown> | undefined]> = [];
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: resetEnvironment(manifestPath),
        log: (event, data) => events.push([event, data])
      })
    );
    const backupPath = join(workspace, ".cache", "f0", "backups", "memora-backup-test");
    expect(run.reset).toEqual({ performed: true, removedSources: 4, backupPath });
    // One backup, taken before the reset; then the cap, as in any other run, and nothing else.
    expect(names(services)).toEqual(["backup", "reset", "limitLiveTokens"]);
    expect(run.backup.path).toBe(backupPath);
    expect(events.find(([event]) => event === "reset")?.[1]).toEqual({
      performed: true,
      removedSources: 4,
      backupPath,
      roots: 3,
      droppedPendingJobs: 2
    });
    expect(events.find(([event]) => event === "prepared")?.[1]).toMatchObject({
      library: { sources: 0, notes: 0 },
      pendingJobs: [],
      reset: { performed: true }
    });
  });

  it("refuses a library with a non-golden source, changing nothing", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({
      librarySources: [goldenPaper(), foreignSource("mine-1"), foreignSource("mine-2")]
    });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, { env: resetEnvironment(manifestPath) })
      )
    ).rejects.toThrow("library holds non-golden sources (2)");
    expect(services.calls).toEqual([]);
    // The refusal names the sources so the owner can see what blocked it.
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, { env: resetEnvironment(manifestPath) })
      )
    ).rejects.toThrow('mine-1 StandaloneArticle "My own reading notes"');
  });

  it("resets a library whose only trace of a failed golden import is the bare source row", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({
      librarySources: [
        bareLeftover({ id: "paper-1", type: "AcademicPaper", title: "A paper" }),
        goldenWeb()
      ]
    });
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, services, { env: resetEnvironment(manifestPath) })
    );
    expect(run.reset).toMatchObject({ performed: true, removedSources: 2 });
    expect(names(services).slice(0, 2)).toEqual(["backup", "reset"]);
  });

  it("refuses a content-less source whose title is not in the manifest, changing nothing", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({
      librarySources: [
        bareLeftover({ id: "paper-1", type: "AcademicPaper", title: "A paper" }),
        bareLeftover({ id: "mine-1", type: "AcademicPaper", title: "My unfinished import" })
      ]
    });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, { env: resetEnvironment(manifestPath) })
      )
    ).rejects.toThrow('library holds non-golden sources (1): mine-1 AcademicPaper "My unfinished');
    expect(services.calls).toEqual([]);
  });

  it("refuses a golden container that holds a foreign chapter", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({
      librarySources: [
        goldenBook(),
        goldenChapter(),
        { ...foreignSource("stray"), parentId: "book-1" }
      ]
    });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, { env: resetEnvironment(manifestPath) })
      )
    ).rejects.toThrow("library holds non-golden sources (1)");
    expect(services.calls).toEqual([]);
  });

  it("does nothing to an empty library and takes the run's single backup as usual", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices();
    const events: string[] = [];
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: resetEnvironment(manifestPath),
        log: (event) => events.push(event)
      })
    );
    expect(run.reset).toEqual({ performed: false, removedSources: 0, backupPath: null });
    expect(names(services)).not.toContain("reset");
    expect(names(services).filter((name) => name === "backup")).toHaveLength(1);
    expect(events).toContain("reset");
  });

  it("does not touch a library without the flag: a golden library is still refused as not empty", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({ librarySources: [goldenPaper()] });
    await expect(prepareGoldenRun(prepareInput(manifestPath, services))).rejects.toThrow(
      "not empty"
    );
    expect(services.calls).toEqual([]);
    const run = await prepareGoldenRun(
      prepareInput(await writeSources(testManifest()), fakeServices())
    );
    expect(run.reset).toBeUndefined();
  });

  it("guards against the whole manifest, not only the MEMORA_GOLDEN_ONLY subset", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({ librarySources: [goldenPaper(), goldenWeb()] });
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: { ...resetEnvironment(manifestPath), MEMORA_GOLDEN_ONLY: "web" }
      })
    );
    expect(run.reset).toMatchObject({ performed: true, removedSources: 2 });
  });

  it("checks the routes and the files before it touches anything", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({ librarySources: [goldenPaper()] });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, {
          env: resetEnvironment(manifestPath),
          readRoutes: async () => {
            throw new Error("The golden run needs a configured reranking route");
          }
        })
      )
    ).rejects.toThrow("reranking route");
    expect(services.calls).toEqual([]);
    await expect(
      prepareGoldenRun(
        prepareInput(await writeSources(testManifest(false)), services, {
          env: resetEnvironment(manifestPath)
        })
      )
    ).rejects.toThrow("web: unpinned");
    expect(services.calls).toEqual([]);
  });

  it("does not reset when the backup holds no dump", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({ librarySources: [goldenPaper()], dump: false });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, { env: resetEnvironment(manifestPath) })
      )
    ).rejects.toThrow("no database dump");
    expect(names(services)).toEqual(["backup"]);
  });

  it("stops with the backup path when the reset fails or leaves sources behind", async () => {
    const manifestPath = await writeSources(testManifest());
    const failing = fakeServices({ librarySources: [goldenPaper()], reset: "fails" });
    await expect(
      prepareGoldenRun(prepareInput(manifestPath, failing, { env: resetEnvironment(manifestPath) }))
    ).rejects.toThrow(/reset failed \(errors\.common\.permissionDenied\).*memora-backup-test/);
    expect(names(failing)).toEqual(["backup", "reset"]);
    const keeping = fakeServices({ librarySources: [goldenPaper()], reset: "keeps" });
    await expect(
      prepareGoldenRun(prepareInput(manifestPath, keeping, { env: resetEnvironment(manifestPath) }))
    ).rejects.toThrow(/not empty after the reset \(1 sources, 0 notes\).*memora-backup-test/);
    expect(names(keeping)).toEqual(["backup", "reset"]);
  });

  it("needs the library reset service, and with nothing to reset still refuses queued jobs", async () => {
    const manifestPath = await writeSources(testManifest());
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, fakeServices(), {
          env: resetEnvironment(manifestPath),
          libraryReset: undefined as never
        })
      )
    ).rejects.toThrow("needs the library reset service");
    // No source to reset: queued jobs are still refused exactly as without the flag.
    const queued = fakeServices({ pendingJobs: [{ type: "maintenance", count: 1 }] });
    await expect(
      prepareGoldenRun(prepareInput(manifestPath, queued, { env: resetEnvironment(manifestPath) }))
    ).rejects.toThrow("1 jobs are queued or running");
    expect(queued.calls).toEqual([]);
  });
});

describe("golden imports", () => {
  it("imports in manifest order through the normal ingestion services", async () => {
    const manifest = testManifest();
    await writeSources(manifest);
    const calls: Array<[string, unknown]> = [];
    let next = 0;
    const result = (extra: Record<string, unknown> = {}) => ({
      sourceItemId: `00000000-0000-4000-8000-00000000000${++next}`,
      documentId: null,
      ingestionRunId: null,
      jobId: null,
      batchId: null,
      structureId: null,
      requiresStructureReview: false,
      duplicate: false,
      ...extra
    });
    const division = {
      id: "10000000-0000-4000-8000-000000000001",
      parentId: null,
      kind: "section",
      title: "Introduction",
      level: 1,
      position: 0,
      startSelector: {},
      endSelector: {},
      markdownStart: 0,
      markdownEnd: 10,
      confidence: 0.9,
      evidence: [],
      reviewStatus: "proposed",
      isProcessable: true,
      metadata: {},
      rowId: "row",
      structureId: "20000000-0000-4000-8000-000000000001",
      childSourceItemId: null,
      childDocumentId: null,
      createdAt: new Date(),
      updatedAt: new Date()
    };
    const imported = await importSources(
      {
        workspaceRoot: workspace,
        log: () => undefined,
        ingestion: {
          captureWebPage: async (input: unknown) => {
            calls.push(["captureWebPage", input]);
            return result();
          },
          importFile: async (path: string, input: unknown) => {
            calls.push(["importFile", { path, input }]);
            return path.endsWith(".pdf")
              ? result({
                  requiresStructureReview: true,
                  structureId: "20000000-0000-4000-8000-000000000001"
                })
              : result();
          },
          createContainerSource: async (input: unknown) => {
            calls.push(["createContainerSource", input]);
            return result();
          }
        } as unknown as GoldenRunOptions["ingestion"],
        hierarchy: {
          getStructure: async () => ({ divisions: [division] }),
          confirmStructure: async (input: unknown) => {
            calls.push(["confirmStructure", input]);
            return {};
          }
        } as unknown as GoldenRunOptions["hierarchy"]
      },
      manifest
    );
    expect(calls.map(([name]) => name)).toEqual([
      "captureWebPage",
      "importFile",
      "confirmStructure",
      "createContainerSource",
      "importFile"
    ]);
    expect(calls[0]![1]).toMatchObject({
      requestId: stableUuid("golden:web"),
      url: "https://example.org/page",
      title: "Forgetting curve",
      capturedAt: "2026-10-14T00:00:00.000Z",
      metadata: { language: "en" },
      html: files.web
    });
    expect(calls[1]![1]).toMatchObject({
      path: goldenSourcePath(workspace, { key: "paper", format: "pdf" }),
      input: {
        descriptor: { type: "AcademicPaper", title: "A paper", language: "en" },
        duplicatePolicy: "ignore",
        processingPlan: { preset: "import_only", requestedStages: [] }
      }
    });
    const confirmed = calls[2]![1] as { divisions: Array<Record<string, unknown>> };
    expect(confirmed.divisions).toEqual([
      expect.objectContaining({ id: division.id, title: "Introduction", kind: "section" })
    ]);
    expect(confirmed.divisions[0]).not.toHaveProperty("rowId");
    expect(calls[4]![1]).toMatchObject({
      input: {
        descriptor: {
          type: "BookChapter",
          title: "I. Capítulo",
          parentSourceItemId: imported[2]!.sourceItemId
        }
      }
    });
    expect(imported.map((source) => [source.key, source.kind])).toEqual([
      ["web", "document"],
      ["paper", "document"],
      ["book", "container"]
    ]);
    expect(imported[1]!.structure).toEqual({
      id: "20000000-0000-4000-8000-000000000001",
      divisions: 1
    });
  });
});

describe("golden duplicate imports", () => {
  function duplicateServices(duplicateAt: "container" | "capture" | "file") {
    const answer = (name: string, extra: Record<string, unknown> = {}) => ({
      sourceItemId: `00000000-0000-4000-8000-${name.padEnd(12, "0")}`,
      documentId: null,
      ingestionRunId: null,
      jobId: null,
      batchId: null,
      structureId: null,
      requiresStructureReview: false,
      duplicate: false,
      ...extra
    });
    return {
      workspaceRoot: workspace,
      log: () => undefined,
      ingestion: {
        captureWebPage: async () => answer("1", { duplicate: duplicateAt === "capture" }),
        importFile: async () => answer("2", { duplicate: duplicateAt === "file" }),
        createContainerSource: async () => answer("3", { duplicate: duplicateAt === "container" })
      } as unknown as GoldenRunOptions["ingestion"],
      hierarchy: {} as GoldenRunOptions["hierarchy"]
    };
  }

  it.each([
    ["capture", "web"],
    ["file", "paper"],
    ["container", "book"]
  ] as const)("fail when the %s is already in the library", async (kind, key) => {
    const manifest = testManifest();
    await writeSources(manifest);
    await expect(importSources(duplicateServices(kind), manifest)).rejects.toThrow(
      `${key} is already in the library`
    );
  });

  it("fail for a child file of a container too", async () => {
    const manifest = testManifest();
    await writeSources(manifest);
    const services = duplicateServices("file");
    // The paper fails first; keep only the book to reach its child.
    const book = {
      ...manifest,
      sources: manifest.sources.filter((source) => source.key === "book")
    };
    await expect(importSources(services, book)).rejects.toThrow(
      "book-01 is already in the library"
    );
  });
});

describe("golden source helpers", () => {
  const gutenberg = [
    "\uFEFFThe Project Gutenberg eBook of A Story\r\n",
    "\r\n*** START OF THE PROJECT GUTENBERG EBOOK A STORY ***\r\n",
    "\r\nProduced by Someone\r\n\r\nOne dollar.\r\n\r\nThe end.\r\n\r\n",
    "*** END OF THE PROJECT GUTENBERG EBOOK A STORY ***\r\n",
    "\r\nLicense text ... *** START: FULL LICENSE ***\r\n"
  ].join("");

  it("trim a text to the lines between the markers, with LF line ends", () => {
    expect(trimGoldenText(gutenberg, { start: "*** START OF", end: "*** END OF" })).toBe(
      "Produced by Someone\n\nOne dollar.\n\nThe end.\n"
    );
  });

  it("refuse a text whose markers are missing or empty instead of keeping boilerplate", () => {
    const markers = { start: "*** START OF", end: "*** END OF" };
    expect(() => trimGoldenText("no markers", markers)).toThrow("start marker");
    expect(() => trimGoldenText("*** START OF X ***\nbody", markers)).toThrow("end marker");
    expect(() => trimGoldenText("*** END OF X ***\n*** START OF Y ***\nbody", markers)).toThrow(
      "end marker"
    );
    expect(() => trimGoldenText("*** START OF X ***\n*** END OF X ***\n", markers)).toThrow(
      "empty"
    );
  });

  it("read a response body but stop the transfer past the byte limit", async () => {
    expect((await readLimitedBody(new Response("hello"), 10)).toString("utf8")).toBe("hello");
    await expect(
      readLimitedBody(new Response("x", { headers: { "content-length": "999" } }), 10)
    ).rejects.toThrow("too large (999 bytes)");
    // No content-length: an endless body must be cut off, not buffered.
    let pulled = 0;
    const endless = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          controller.enqueue(new Uint8Array(4));
        }
      })
    );
    await expect(readLimitedBody(endless, 10)).rejects.toThrow("too large");
    expect(pulled).toBeLessThan(10);
  });

  it("build a User-Agent that names a contact", () => {
    expect(goldenUserAgent(" https://example.org/contact ")).toBe(
      "MemoraEterna-golden/0.1 (https://example.org/contact; local reference library, no redistribution)"
    );
    expect(() => goldenUserAgent(undefined)).toThrow("MEMORA_GOLDEN_CONTACT");
    expect(() => goldenUserAgent("  ")).toThrow("MEMORA_GOLDEN_CONTACT");
    expect(() => goldenUserAgent("a@b.c)\r\nX: y")).toThrow("line breaks");
  });
});

describe("golden batch waiting", () => {
  function waitOptions(input: {
    active: number[];
    mode?: "record" | "replay";
    misses?: number;
    liveTokens?: number;
    maxLiveTokens?: number | null;
  }) {
    const canceled: string[] = [];
    const counts: string[] = [];
    let poll = 0;
    const options = {
      environment: {
        manifestPath: "m",
        allowNonEmpty: false,
        exitWhenDone: false,
        maxLiveTokens: input.maxLiveTokens ?? null
      },
      pool: {
        query: async (sql: string) => {
          if (!sql.includes("as active")) return { rows: [] };
          counts.push(sql);
          return { rows: [{ active: input.active[poll++] ?? 0 }] };
        }
      },
      cassette: {
        stats: () => stats(input.mode ?? "record", input.misses ?? 0, input.liveTokens ?? 0)
      },
      jobs: {
        wake: () => undefined,
        cancelBatch: async (id: string) => {
          canceled.push(id);
          return null;
        }
      },
      log: () => undefined,
      sleep: async () => undefined
    } as unknown as GoldenRunOptions;
    return { options, canceled, counts, polls: () => poll };
  }

  it("settles after two polls without queued or running jobs", async () => {
    const { options, polls, counts } = waitOptions({ active: [2, 1, 0, 1, 0, 0] });
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("settled");
    expect(polls()).toBe(6);
    // A job a blocker set aside waits for its blocker, not for the batch (F4 D5).
    expect(counts[0]).toContain("j.status::text = 'queued' and j.blocked_class is null");
  });

  it("stops a replay at its first cassette miss", async () => {
    const { options, canceled } = waitOptions({ active: [1], mode: "replay", misses: 1 });
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("diverged");
    expect(canceled).toEqual(["batch"]);
  });

  it("ignores the live token limit in a replay, which never calls a provider", async () => {
    const { options, canceled } = waitOptions({
      active: [0, 0],
      mode: "replay",
      liveTokens: 900,
      maxLiveTokens: 500
    });
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("settled");
    expect(canceled).toEqual([]);
  });

  it("stops at the live token limit", async () => {
    const { options, canceled } = waitOptions({ active: [1], liveTokens: 900, maxLiveTokens: 500 });
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("token_limit");
    expect(canceled).toEqual(["batch"]);
  });
});

describe("golden summaries", () => {
  it("summarize stage outcomes and executed wall times", () => {
    const row = {
      sourceItemId: "s",
      stage: "summarization",
      status: "completed",
      attempts: 1,
      reused: false,
      wallMs: 1000,
      error: null
    };
    expect(
      summarizeStages([
        row,
        { ...row, wallMs: 3000, attempts: 2 },
        { ...row, reused: true, wallMs: 99 },
        { ...row, status: "failed", wallMs: null },
        { ...row, status: "waiting_for_review", wallMs: null }
      ])
    ).toEqual({
      summarization: {
        statuses: { completed: 3, failed: 1, "stalled:waiting_for_review": 1 },
        reused: 1,
        retried: 1,
        wallMs: { n: 2, p50: 2000, p95: 2900, max: 3000, total: 4000 }
      }
    });
    expect(distribution([])).toBeNull();
  });

  it("digest content independently of row order", () => {
    expect(contentDigest(["b", "a"])).toEqual(contentDigest(["a", "b"]));
    expect(contentDigest(["a"]).sha256).not.toBe(contentDigest(["a", "a"]).sha256);
    expect(contentDigest([])).toMatchObject({ count: 0 });
  });
});

describe("golden source pair verdicts", () => {
  const libraryRoots = [
    { id: "root-web", title: "Forgetting curve", type: "WebArticle" },
    { id: "root-paper", title: "A paper", type: "AcademicPaper" },
    { id: "root-book", title: "O Alienista", type: "Book" }
  ];
  const chunk = (id: string, rootId: string, title: string): SourceRelationChunk => ({
    id,
    sourceItemId: `src-${id}`,
    documentId: `doc-${id}`,
    sourceSpanId: null,
    content: `Passage ${id}.`,
    contentHash: `hash-${id}`,
    title,
    summary: null,
    rootId,
    rootTitle: title,
    chunkIndex: 0
  });
  const reader = () => ({
    pairNotes: async () => [],
    pairChunks: async () => [
      chunk("w", "root-web", "Forgetting curve"),
      chunk("p", "root-paper", "A paper")
    ],
    existing: async () => []
  });
  const decider = () => {
    const calls: unknown[][] = [];
    return {
      calls,
      ai: {
        runDefaultTask: async (...args: unknown[]) => {
          calls.push(args);
          return {
            taskType: "reranking",
            output: { relations: [["s1", "s2", "supports", 90, 85, ["c1"], ["c2"]]] },
            providerId: "openai-codex",
            modelId: "gpt-test",
            runtime: "remote",
            durationMs: 1200,
            inputTokens: 900,
            outputTokens: 40,
            profileId: "profile",
            aiTaskRunId: "run-1",
            outputLanguage: "en"
          };
        }
      } as unknown as NonNullable<GoldenRunOptions["ai"]>
    };
  };
  const writePairs = async (pairs: unknown) => {
    const path = join(workspace, "pairs.json");
    await writeFile(path, JSON.stringify(pairs));
    return path;
  };
  const pairs = [
    { left: "web", right: "paper", label: "web/paper" },
    { left: "book", right: "No such work" }
  ];
  const environment = (manifestPath: string, pairsPath: string, extra = {}) => ({
    MEMORA_GOLDEN_RUN: manifestPath,
    MEMORA_GOLDEN_SOURCE_PAIRS: pairsPath,
    MEMORA_GOLDEN_MAX_TOKENS: "1000",
    ...extra
  });
  const nonEmpty = { MEMORA_GOLDEN_ALLOW_NONEMPTY: "1" };

  it("judges the pairs of a library that already holds the roots, without importing, processing or writing", async () => {
    const manifestPath = await writeSources(testManifest());
    const pairsPath = await writePairs(pairs);
    const services = fakeServices({ sources: 3, roots: libraryRoots });
    const asked = decider();
    let quit = 0;
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: environment(manifestPath, pairsPath, { ...nonEmpty, MEMORA_GOLDEN_EXIT: "1" }),
        ai: asked.ai,
        sourcePairReader: reader() as never,
        now: () => new Date("2026-10-15T12:00:00.000Z"),
        quit: () => {
          quit++;
        }
      })
    );
    expect(run.sourcePairs).toEqual({ mode: "verdict_only", pairs: 2 });
    // Nothing is imported or queued: the ingestion and hierarchy fakes would fail the run if called.
    const summary = await run.start();
    expect(summary).toMatchObject({
      status: "completed",
      mode: "source_pair_verdicts",
      sourcePairs: {
        mode: "verdict_only",
        status: "completed",
        totals: { pairs: 2, judged: 1, related: 1, unresolved: 1, calls: 1 }
      }
    });
    expect(asked.calls).toHaveLength(1);
    const directory = join(workspace, ".cache", "golden", "runs", "2026-10-15T12-00-00-000Z");
    const verdicts = JSON.parse(
      await readFile(join(directory, "source-pair-verdicts.json"), "utf8")
    );
    expect(verdicts).toMatchObject({
      format: "memora-golden-source-pair-verdicts",
      state: "finished",
      mode: "verdict_only",
      // The shipped judge: F3's per-pair one (C2 missed, F4 D21).
      contract: "source-relations-v5"
    });
    expect(verdicts.pairs.map((pair: { status: string }) => pair.status)).toEqual([
      "judged",
      "unresolved"
    ]);
    expect(verdicts.pairs[0]).toMatchObject({
      label: "web/paper",
      verdict: "related",
      kept: [{ type: "supports", importance: 90, confidence: 85 }]
    });
    const written = JSON.parse(await readFile(join(directory, "summary.json"), "utf8"));
    // The run's effective discovery neighbours and judge mode, in the summary and the report (D21).
    const relations = {
      discoveryNeighbours: 1,
      sourceJudge: { mode: "perPair", maxPairsPerCall: 12 }
    };
    expect(written).toMatchObject({
      relations,
      sourcePairs: { verdicts: join(directory, "source-pair-verdicts.json"), relations }
    });
    expect(verdicts.relations).toEqual(relations);
    // The summary no longer lists a paused legacy automation: the runner never pauses one.
    expect(written).not.toHaveProperty("automation");
    // A golden run pins its extraction: the catalog-header refresh is off in it, and none was queued.
    expect(written.catalogHeaders).toEqual({ refresh: "off", reason: "golden_run", jobs: 0 });
    // The library is only read: every statement the run issued is a select.
    for (const sql of services.queries) expect(sql.trim()).toMatch(/^(select|with)\b/i);
    expect(quit).toBe(1);
  });

  it("judges the pairs after the batch on an empty library, and only on one", async () => {
    const manifestPath = await writeSources(testManifest());
    const pairsPath = await writePairs(pairs);
    const empty = await prepareGoldenRun(
      prepareInput(manifestPath, fakeServices(), {
        env: environment(manifestPath, pairsPath),
        ai: decider().ai
      })
    );
    expect(empty.sourcePairs).toEqual({ mode: "after_batch", pairs: 2 });
    // ALLOW_NONEMPTY on an empty library is no reason to skip the import.
    const allowed = await prepareGoldenRun(
      prepareInput(manifestPath, fakeServices(), {
        env: environment(manifestPath, pairsPath, nonEmpty),
        ai: decider().ai
      })
    );
    expect(allowed.sourcePairs).toEqual({ mode: "after_batch", pairs: 2 });
    const plain = await prepareGoldenRun(prepareInput(manifestPath, fakeServices()));
    expect(plain.sourcePairs).toBeUndefined();
  });

  it("refuses a non-empty library without ALLOW_NONEMPTY, changing nothing", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({ sources: 3, roots: libraryRoots });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, {
          env: environment(manifestPath, await writePairs(pairs)),
          ai: decider().ai
        })
      )
    ).rejects.toThrow("not empty");
    expect(services.calls).toEqual([]);
  });

  it("refuses MEMORA_GOLDEN_ONLY, missing roots and a missing AI service, changing nothing", async () => {
    const manifestPath = await writeSources(testManifest());
    const pairsPath = await writePairs(pairs);
    const refusal = async (
      services: ReturnType<typeof fakeServices>,
      pattern: RegExp,
      extra: Record<string, string> = {},
      overrides: Partial<Parameters<typeof prepareGoldenRun>[0]> = { ai: decider().ai }
    ) => {
      await expect(
        prepareGoldenRun(
          prepareInput(manifestPath, services, {
            env: environment(manifestPath, pairsPath, { ...nonEmpty, ...extra }),
            ...overrides
          })
        )
      ).rejects.toThrow(pattern);
      expect(services.calls).toEqual([]);
    };
    await refusal(
      fakeServices({ sources: 3, roots: libraryRoots }),
      /MEMORA_GOLDEN_ONLY cannot be set/,
      { MEMORA_GOLDEN_ONLY: "web" }
    );
    await refusal(
      fakeServices({ sources: 2, roots: libraryRoots.slice(0, 2) }),
      /does not hold 1 of the manifest's 3 roots \(book\)/
    );
    await refusal(fakeServices(), /needs the AI service/, {}, {});
  });

  it("does not mind jobs left in the library: the app starts no job supervisor for it", async () => {
    const manifestPath = await writeSources(testManifest());
    const run = await prepareGoldenRun(
      prepareInput(
        manifestPath,
        fakeServices({
          sources: 3,
          roots: libraryRoots,
          pendingJobs: [{ type: "maintenance", count: 2 }]
        }),
        {
          env: environment(manifestPath, await writePairs(pairs), nonEmpty),
          ai: decider().ai
        }
      )
    );
    expect(run.sourcePairs).toEqual({ mode: "verdict_only", pairs: 2 });
  });

  it("refuses an unreadable pair list before anything is changed", async () => {
    const manifestPath = await writeSources(testManifest());
    for (const bad of [{ left: "web", right: "paper" }, []]) {
      const services = fakeServices();
      await expect(
        prepareGoldenRun(
          prepareInput(manifestPath, services, {
            env: environment(manifestPath, await writePairs(bad)),
            ai: decider().ai
          })
        )
      ).rejects.toThrow("MEMORA_GOLDEN_SOURCE_PAIRS");
      expect(services.calls).toEqual([]);
    }
    const services = fakeServices();
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, {
          env: environment(manifestPath, join(workspace, "absent.json")),
          ai: decider().ai
        })
      )
    ).rejects.toThrow("cannot read");
    expect(services.calls).toEqual([]);
  });
});

describe("golden pin: MEMORA_GOLDEN_PIN (F3 D5)", () => {
  const options = { isPackaged: false, workspaceRoot: "/repo" };

  afterEach(() => setExtractionPin(false));

  it("pins extraction by default in a golden run, and `off` runs the product path", () => {
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_RUN: "m.json" }, options)?.pin).toEqual({
      read: true,
      mode: "extraction"
    });
    expect(
      readGoldenRunEnvironment({ MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_PIN: "off" }, options)
        ?.pin
    ).toEqual({ read: true, mode: "off" });
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_PIN: "everything" },
        options
      )
    ).toThrow("MEMORA_GOLDEN_PIN must be extraction or off");
    // No golden run, no pin: the knob is not even parsed.
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_PIN: "everything" }, options)).toBeNull();
  });

  it("reads MEMORA_GOLDEN_RELATIONS: relation remote calls off under local (F3 5.6)", () => {
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_RUN: "m.json" }, options)?.relations).toBe(
      "live"
    );
    expect(
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_RELATIONS: "local" },
        options
      )?.relations
    ).toBe("local");
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_RELATIONS: "remote" },
        options
      )
    ).toThrow("MEMORA_GOLDEN_RELATIONS must be live or local");
  });

  it("sets the pin once the run is prepared, and not when the preparation is refused", async () => {
    resetRelationLinkRuntime();
    const manifestPath = await writeSources(testManifest());
    const refused = fakeServices({ pendingJobs: [{ type: "ingestion", count: 1 }] });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, refused, {
          env: {
            MEMORA_GOLDEN_RUN: manifestPath,
            MEMORA_GOLDEN_MAX_TOKENS: "1000000",
            MEMORA_GOLDEN_TOPICS: "full"
          },
          topicBarrier: { hold: () => undefined, release: () => undefined }
        })
      )
    ).rejects.toThrow("idle job queue");
    expect(isExtractionPinned()).toBe(false);
    expect(relationLinkRuntime()).toEqual({ drain: false, remoteCallsOff: false });

    const services = fakeServices();
    await prepareGoldenRun(prepareInput(manifestPath, services));
    expect(isExtractionPinned()).toBe(true);
    // Link jobs drain first in, first out from then on (D24).
    expect(relationLinkRuntime()).toEqual({ drain: true, remoteCallsOff: false });
    resetRelationLinkRuntime();

    const unpinned = fakeServices();
    await prepareGoldenRun(
      prepareInput(manifestPath, unpinned, {
        env: {
          MEMORA_GOLDEN_RUN: manifestPath,
          MEMORA_GOLDEN_MAX_TOKENS: "1000000",
          MEMORA_GOLDEN_PIN: "off"
        }
      })
    );
    expect(isExtractionPinned()).toBe(false);
  });
});

describe("golden schema probe: MEMORA_GOLDEN_SCHEMA_PROBE (F3 T55)", () => {
  const probeEnv = (manifestPath: string, extra: Record<string, string> = {}) => ({
    MEMORA_GOLDEN_RUN: manifestPath,
    MEMORA_GOLDEN_MAX_TOKENS: "50000",
    MEMORA_GOLDEN_EXIT: "1",
    MEMORA_GOLDEN_SCHEMA_PROBE: "3",
    ...extra
  });
  const answer = {
    output: '{"verdict":"same","reason":"They match."}',
    schemaMode: "strict",
    inputTokens: 90,
    outputTokens: 9
  };

  it("reads the call count only inside a golden run and rejects a bad one", () => {
    const options = { isPackaged: false, workspaceRoot: "/repo" };
    expect(
      readGoldenRunEnvironment({ MEMORA_GOLDEN_RUN: "m.json" }, options)?.schemaProbeCalls
    ).toBeNull();
    expect(
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_SCHEMA_PROBE: "3" },
        options
      )?.schemaProbeCalls
    ).toBe(3);
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_SCHEMA_PROBE: "99" },
        options
      )
    ).toThrow("must be an integer from 1 to 20");
  });

  it("runs the probe instead of the manifest, as a verdict-only run, and writes its summary", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices();
    const runDefaultTask = vi.fn(async () => answer as never);
    const quit = vi.fn();
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: probeEnv(manifestPath),
        ai: { runDefaultTask },
        quit
      })
    );
    // The app reads this to start neither the job supervisor nor the topic engine.
    expect(run.sourcePairs).toEqual({ mode: "verdict_only", pairs: 3 });
    // The library was not read and no backup was taken: the probe only adds AI audit rows.
    expect(services.calls).toEqual([["limitLiveTokens", 50_000]]);

    const summary = await run.start();
    expect(summary).toMatchObject({
      format: "memora-golden-run",
      mode: "schema_probe",
      status: "completed",
      probe: { calls: 3, answered: 3, valid: 3, invalid: 0, schemaModes: { strict: 3 } }
    });
    expect(runDefaultTask).toHaveBeenCalledTimes(3);
    expect(quit).toHaveBeenCalledTimes(1);
    const runs = join(workspace, ".cache", "golden", "runs");
    const [name] = await readdir(runs);
    const written = JSON.parse(await readFile(join(runs, name!, "summary.json"), "utf8"));
    expect(written).toMatchObject({ mode: "schema_probe", probe: { valid: 3 } });
    expect(JSON.stringify(written)).not.toContain("They match.");
  });

  it("reports a probe with an invalid or failed call as completed with failures", async () => {
    const manifestPath = await writeSources(testManifest());
    const runDefaultTask = vi
      .fn()
      .mockResolvedValueOnce({ ...answer, output: "not json" })
      .mockRejectedValueOnce(new Error("AI provider request failed (400)."))
      .mockResolvedValueOnce(answer);
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, fakeServices(), {
        env: probeEnv(manifestPath, { MEMORA_GOLDEN_EXIT: "0" }),
        ai: { runDefaultTask }
      })
    );
    await expect(run.start()).resolves.toMatchObject({
      status: "completed_with_failures",
      probe: { answered: 2, valid: 1, invalid: 1, failed: 1 }
    });
  });

  it("runs alone: a reset or a pair list beside it is refused before anything changes", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices();
    for (const extra of [
      { MEMORA_GOLDEN_RESET: "1" },
      { MEMORA_GOLDEN_SOURCE_PAIRS: "pairs.json" }
    ])
      await expect(
        prepareGoldenRun(
          prepareInput(manifestPath, services, {
            env: probeEnv(manifestPath, extra),
            ai: { runDefaultTask: vi.fn() }
          })
        )
      ).rejects.toThrow("MEMORA_GOLDEN_SCHEMA_PROBE runs alone");
    expect(services.calls).toEqual([]);
  });

  it("needs the AI service and is refused before anything changes without it", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices();
    await expect(
      prepareGoldenRun(prepareInput(manifestPath, services, { env: probeEnv(manifestPath) }))
    ).rejects.toThrow("MEMORA_GOLDEN_SCHEMA_PROBE needs the AI service");
    expect(services.calls).toEqual([]);
  });
});

describe("golden structure proposals: MEMORA_GOLDEN_STRUCTURE_PROPOSALS (F7 import lab)", () => {
  const structureEnv = (manifestPath: string, extra: Record<string, string> = {}) => ({
    MEMORA_GOLDEN_RUN: manifestPath,
    MEMORA_GOLDEN_MAX_TOKENS: "50000",
    MEMORA_GOLDEN_EXIT: "1",
    MEMORA_GOLDEN_STRUCTURE_PROPOSALS: join(workspace, ".cache", "lab", "out"),
    MEMORA_GOLDEN_STRUCTURE_ANSWERS: join(workspace, ".cache", "lab", "answers"),
    ...extra
  });

  it("is read only inside a golden run and runs alone beside the other probes", () => {
    const options = { isPackaged: false, workspaceRoot: "/repo" };
    const knobs = {
      MEMORA_GOLDEN_RUN: "m.json",
      MEMORA_GOLDEN_STRUCTURE_PROPOSALS: "/repo/.cache/lab/out",
      MEMORA_GOLDEN_STRUCTURE_ANSWERS: "/repo/.cache/lab/answers"
    };
    expect(readGoldenRunEnvironment(knobs, options)?.structureProposals).toMatchObject({
      proposals: "/repo/.cache/lab/out",
      answers: "/repo/.cache/lab/answers",
      workloadClass: "write-fast"
    });
    expect(
      readGoldenRunEnvironment({ MEMORA_GOLDEN_RUN: "m.json" }, options)?.structureProposals
    ).toBeUndefined();
    for (const other of [{ MEMORA_GOLDEN_SCHEMA_PROBE: "3" }, { MEMORA_GOLDEN_STRICT_PROBE: "1" }])
      expect(() => readGoldenRunEnvironment({ ...knobs, ...other }, options)).toThrow(
        "each run alone"
      );
  });

  it("answers the prompt files instead of the manifest, as a verdict-only run, and writes its summary", async () => {
    const manifestPath = await writeSources(testManifest());
    const { structureProposalWireSchema } = await import("./structure-proposal-contract.js");
    const sheet = 'Document: book.\n\nNavigation:\n1 navigation L1 @0 "Synthetic chapter"\n';
    const folder = join(workspace, ".cache", "lab", "out", "doc-one");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "proposal-prompt.json"),
      JSON.stringify({
        id: "doc-one",
        instructions: "Choose the divisions.",
        sheet,
        schema: structureProposalWireSchema,
        meta: { kind: "book", format: "epub" },
        evidenceLines: 1,
        sheetCharacters: sheet.length,
        trigger: { weak: true, reasons: [] }
      })
    );
    const services = fakeServices();
    const runDefaultTask = vi.fn(
      async () =>
        ({
          output: JSON.stringify({
            divisions: [{ line: 1, level: 1, kind: "chapter", unit: true }],
            confidence: "high",
            note: "A synthetic note."
          }),
          providerId: "openai-codex",
          modelId: "gpt-test",
          schemaMode: "strict",
          inputTokens: 90,
          outputTokens: 9
        }) as never
    );
    const quit = vi.fn();
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: structureEnv(manifestPath),
        ai: { runDefaultTask },
        quit
      })
    );
    expect(run.sourcePairs).toEqual({ mode: "verdict_only", pairs: 0 });
    expect(services.calls).toEqual([["limitLiveTokens", 50_000]]);
    const summary = await run.start();
    expect(summary).toMatchObject({
      mode: "structure_proposals",
      status: "completed",
      probe: { counts: { called: 1, ok: 1 }, tokens: { input: 90, output: 9 } }
    });
    expect(quit).toHaveBeenCalledTimes(1);
    const answers = join(workspace, ".cache", "lab", "answers");
    expect((await readdir(answers)).sort()).toEqual([
      "doc-one.json",
      "doc-one.meta.json",
      "run-report.json"
    ]);
    const runs = join(workspace, ".cache", "golden", "runs");
    const [name] = await readdir(runs);
    const written = await readFile(join(runs, name!, "summary.json"), "utf8");
    expect(written).not.toContain("A synthetic note.");
    expect(written).not.toContain("Synthetic chapter");
  });

  it("runs alone: a reset beside it is refused before anything changes", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices();
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, services, {
          env: structureEnv(manifestPath, { MEMORA_GOLDEN_RESET: "1" }),
          ai: { runDefaultTask: vi.fn() }
        })
      )
    ).rejects.toThrow("MEMORA_GOLDEN_STRUCTURE_PROPOSALS runs alone");
    expect(services.calls).toEqual([]);
  });
});

describe("golden topics: G1 and the topic barrier (D23)", () => {
  const options = { isPackaged: false, workspaceRoot: "/repo" };

  it("reads MEMORA_GOLDEN_TOPICS only inside a golden run", () => {
    // Deterministic by default; full and its arrival are read as written.
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_RUN: "m.json" }, options)?.topics).toEqual({
      golden: true,
      mode: "deterministic",
      arrival: "per-source"
    });
    expect(
      readGoldenRunEnvironment(
        {
          MEMORA_GOLDEN_RUN: "m.json",
          MEMORA_GOLDEN_TOPICS: "full",
          MEMORA_GOLDEN_TOPICS_ARRIVAL: "batch"
        },
        options
      )?.topics
    ).toEqual({ golden: true, mode: "full", arrival: "batch" });
    // Without MEMORA_GOLDEN_RUN there is no golden run and the knobs are not even parsed.
    expect(
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_TOPICS: "nonsense", MEMORA_GOLDEN_TOPICS_ARRIVAL: "nonsense" },
        options
      )
    ).toBeNull();
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_TOPICS: "nonsense" },
        options
      )
    ).toThrow("MEMORA_GOLDEN_TOPICS must be deterministic or full");
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_TOPICS_ARRIVAL: "batch" },
        options
      )
    ).toThrow("only applies with MEMORA_GOLDEN_TOPICS=full");
  });

  it("refuses full without the topic service's barrier or with jobs in the queue, changing nothing", async () => {
    const manifestPath = await writeSources(testManifest());
    const env = {
      MEMORA_GOLDEN_RUN: manifestPath,
      MEMORA_GOLDEN_MAX_TOKENS: "1000000",
      MEMORA_GOLDEN_TOPICS: "full"
    };
    const services = fakeServices();
    await expect(prepareGoldenRun(prepareInput(manifestPath, services, { env }))).rejects.toThrow(
      "MEMORA_GOLDEN_TOPICS=full needs the topic service"
    );
    // The per-source barrier stops the supervisor to queue the batch: a job left behind would be aborted.
    const busy = fakeServices({ pendingJobs: [{ type: "ingestion", count: 2 }] });
    await expect(
      prepareGoldenRun(
        prepareInput(manifestPath, busy, {
          env: { ...env, MEMORA_GOLDEN_ALLOW_NONEMPTY: "1" },
          topicBarrier: { hold: () => undefined, release: () => undefined }
        })
      )
    ).rejects.toThrow("needs an idle job queue, but 2 jobs are queued or running (ingestion 2)");
    expect([services.calls, busy.calls]).toEqual([[], []]);
  });

  it("accepts full once the topic service supplies its barrier, and that barrier is the service's hold", async () => {
    const manifestPath = await writeSources(testManifest());
    const topics = createTopicTreeServices({
      getPool: () => null,
      spaceResolver: {
        resolve: async () => ({ kind: "blocked", reason: "waiting_for_embeddings" })
      },
      env: { MEMORA_GOLDEN_RUN: manifestPath, MEMORA_GOLDEN_TOPICS: "full" },
      isPackaged: false,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined }
    });
    try {
      const services = fakeServices();
      const run = await prepareGoldenRun(
        prepareInput(manifestPath, services, {
          env: {
            MEMORA_GOLDEN_RUN: manifestPath,
            MEMORA_GOLDEN_MAX_TOKENS: "1000000",
            MEMORA_GOLDEN_TOPICS: "full"
          },
          topicBarrier: topics.goldenBarrier
        })
      );
      expect(run).toBeDefined();
      expect(services.calls.length).toBeGreaterThan(0);
      await topics.goldenBarrier.hold();
      expect(topics.service.isHeld()).toBe(true);
      await topics.goldenBarrier.release();
      expect(topics.service.isHeld()).toBe(false);
    } finally {
      topics.dispose();
    }
  });

  /**
   * A whole golden run on fakes. `events` is one timeline: the barrier's hold and release, the
   * imports, the supervisor's stop, start and wake, the batch the hierarchy queues, and the jobs
   * the runner holds back and releases (named by the source they belong to).
   */
  function world(
    topics: { mode?: "deterministic" | "full"; arrival?: "per-source" | "batch" } = {},
    behavior: {
      replayMissesAfterRelease?: boolean;
      missesAtStart?: boolean;
      /** The hold-back finds fewer queued jobs than it holds back. */
      lostRace?: boolean;
    } = {}
  ) {
    const events: string[] = [];
    let held = false;
    let drainPolls = 0;
    let released = false;
    let next = 0;
    let batches = 0;
    let jobs = 0;
    const uuid = (prefix: string) => `${prefix}-4000-8000-${String(++next).padStart(12, "0")}`;
    const names = new Map<string, string>();
    const rootOf = new Map<string, string>();
    const children = new Map<string, string[]>();
    const jobLabel = new Map<string, string>();
    const imported = (name: string, root?: string) => {
      const sourceItemId = uuid("00000000");
      names.set(sourceItemId, name);
      rootOf.set(sourceItemId, root ?? sourceItemId);
      if (root) children.set(root, [...(children.get(root) ?? []), sourceItemId]);
      events.push(`import:${name}`);
      return {
        sourceItemId,
        documentId: null,
        ingestionRunId: null,
        jobId: null,
        batchId: null,
        structureId: null,
        requiresStructureReview: false,
        duplicate: false
      };
    };
    const labelsOf = (jobIds: string[]) =>
      [...new Set(jobIds.map((id) => jobLabel.get(id)))].join("+");
    const barrier = {
      hold: () => {
        held = true;
        events.push("hold");
      },
      release: () => {
        held = false;
        released = true;
        drainPolls = 2;
        events.push("release");
      }
    };
    const rootJobPolls = new Map<string, number>();
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes("with recursive up(origin_id")) {
          return {
            rows: (params[0] as string[]).map((id) => ({
              originId: id,
              rootId: rootOf.get(id)
            }))
          };
        }
        if (sql.includes("interval '100 years'")) {
          const ids = params[0] as string[];
          events.push(`hold-back:${labelsOf(ids)}`);
          return { rows: (behavior.lostRace ? ids.slice(1) : ids).map((id) => ({ id })) };
        }
        if (sql.includes("with ordinality")) {
          events.push(`release-jobs:${labelsOf(params[0] as string[])}`);
          return { rows: [] };
        }
        if (sql.includes("id = any($1::uuid[]) and status::text in")) {
          // One busy poll for the jobs of a source, then quiet.
          const key = (params[0] as string[]).join();
          const seen = rootJobPolls.get(key) ?? 0;
          rootJobPolls.set(key, seen + 1);
          return { rows: [{ active: seen === 0 ? 1 : 0 }] };
        }
        if (sql.includes("like $1") && sql.includes("as active")) {
          // Held jobs stay queued and run only after the release: two busy polls, then idle.
          if (held) return { rows: [{ active: 3 }] };
          return { rows: [{ active: drainPolls > 0 ? (drainPolls--, 1) : 0 }] };
        }
        if (sql.includes("like $1")) {
          return { rows: [{ type: "topic-place", status: "succeeded", count: 3 }] };
        }
        if (sql.includes("as sources")) return { rows: [{ sources: 0, notes: 0 }] };
        if (sql.includes("as active")) return { rows: [{ active: 0 }] };
        return { rows: [] };
      }
    };
    const cassette = {
      stats: () =>
        behavior.missesAtStart || (behavior.replayMissesAfterRelease && released)
          ? stats("replay", 1)
          : behavior.replayMissesAfterRelease
            ? stats("replay")
            : stats("record"),
      limitLiveTokens: () => undefined,
      wrap: (adapter: AiModelAdapter) => adapter
    };
    const ingestion = {
      captureWebPage: async () => imported("web"),
      importFile: async (path: string, input: { descriptor: { parentSourceItemId?: string } }) =>
        path.includes("book-01")
          ? imported("book-01", input.descriptor.parentSourceItemId)
          : imported("paper"),
      createContainerSource: async () => imported("book")
    };
    const hierarchy = {
      getStructure: async () => ({ divisions: [] }),
      confirmStructure: async () => ({}),
      process: async (input: { plan: { targetSourceItemIds: string[] } }) => {
        const batchId = `00000000-0000-4000-9000-${String(++batches).padStart(12, "0")}`;
        const targets = input.plan.targetSourceItemIds;
        events.push(`process:${targets.map((target) => names.get(target)).join("+")}`);
        // Roots first, then their children, as the real queueing orders them.
        const sources = [...targets, ...targets.flatMap((target) => children.get(target) ?? [])];
        const queued = sources.map((sourceItemId) => {
          const jobId = `00000000-0000-4000-a000-${String(++jobs).padStart(12, "0")}`;
          jobLabel.set(jobId, names.get(rootOf.get(sourceItemId)!)!);
          return { sourceItemId, documentId: "d", ingestionRunId: "r", jobId };
        });
        return { batchId, queued };
      }
    };
    const supervisor = {
      wake: () => {
        events.push("wake");
      },
      stop: async () => {
        events.push("stop");
      },
      start: async () => {
        events.push("start");
      },
      cancelBatch: async (batchId: string) => {
        events.push(`cancel:${batchId.slice(-1)}`);
        return null;
      }
    };
    const env = {
      ...(topics.mode ? { MEMORA_GOLDEN_TOPICS: topics.mode } : {}),
      ...(topics.arrival ? { MEMORA_GOLDEN_TOPICS_ARRIVAL: topics.arrival } : {})
    };
    return {
      events,
      barrier,
      pool,
      cassette,
      ingestion,
      hierarchy,
      supervisor,
      env,
      isHeld: () => held
    };
  }

  async function startWorld(w: ReturnType<typeof world>) {
    const manifestPath = await writeSources(testManifest());
    const run = await prepareGoldenRun(
      prepareInput(manifestPath, fakeServices(), {
        env: { MEMORA_GOLDEN_RUN: manifestPath, MEMORA_GOLDEN_MAX_TOKENS: "1000000", ...w.env },
        pool: w.pool as unknown as GoldenRunOptions["pool"],
        cassette: w.cassette,
        ingestion: w.ingestion as unknown as GoldenRunOptions["ingestion"],
        hierarchy: w.hierarchy as unknown as GoldenRunOptions["hierarchy"],
        jobs: w.supervisor as unknown as GoldenRunOptions["jobs"],
        topicBarrier: w.barrier,
        sleep: async () => undefined,
        pollIntervalMs: 1,
        now: () => new Date("2026-10-15T12:00:00.000Z")
      })
    );
    return run.start();
  }

  const imports = ["import:web", "import:paper", "import:book", "import:book-01"];

  it("a deterministic run never holds topic jobs and stays one plain batch", async () => {
    const w = world();
    const summary = await startWorld(w);
    expect(w.events).toEqual([...imports, "process:web+paper+book", "wake"]);
    expect(summary).toMatchObject({
      status: "completed",
      topics: { mode: "deterministic", arrival: null }
    });
    expect(summary.topics).not.toHaveProperty("boundaries");
    expect(summary).not.toHaveProperty("batchIds");
  });

  it("per-source: one batch whose jobs are paced, a source at a time, with a drain between them", async () => {
    const w = world({ mode: "full" });
    const summary = await startWorld(w);
    expect(w.events).toEqual([
      "hold",
      ...imports,
      // The supervisor is stopped while the batch is queued, so no job starts before the later
      // sources' jobs (the book's two included) are held back.
      "stop",
      "process:web+paper+book",
      "hold-back:paper+book",
      "start",
      // The first source ran: drain, re-arm the hold, release the next source's jobs.
      "release",
      "hold",
      "release-jobs:paper",
      "wake",
      "release",
      "hold",
      "release-jobs:book",
      "wake",
      // The last source and the collective matching ran as part of the batch; the last drain does
      // not re-arm the hold: the app then runs as it normally does.
      "release"
    ]);
    expect(w.isHeld()).toBe(false);
    expect(summary).toMatchObject({
      status: "completed",
      topics: {
        mode: "full",
        arrival: "per-source",
        held: false,
        boundaries: [
          { source: "web", polls: 4 },
          { source: "paper", polls: 4 },
          { source: "book", polls: 4 }
        ],
        jobs: [{ type: "topic-place", status: "succeeded", count: 3 }]
      }
    });
    // One batch, as recorded: the collective matching sees every source.
    expect(summary).not.toHaveProperty("batchIds");
    expect(summary.sources).toHaveLength(3);
  });

  it("batch: one batch for the whole manifest, drained once after it", async () => {
    const w = world({ mode: "full", arrival: "batch" });
    const summary = await startWorld(w);
    expect(w.events).toEqual(["hold", ...imports, "process:web+paper+book", "wake", "release"]);
    expect(summary).toMatchObject({
      topics: { arrival: "batch", held: false, boundaries: [{ source: "*" }] }
    });
  });

  it("stops at a source that diverges and leaves the topic jobs held", async () => {
    const w = world({ mode: "full" }, { missesAtStart: true });
    const summary = await startWorld(w);
    expect(w.events).toEqual([
      "hold",
      ...imports,
      "stop",
      "process:web+paper+book",
      "hold-back:paper+book",
      "start",
      "cancel:1"
    ]);
    expect(w.isHeld()).toBe(true);
    expect(summary).toMatchObject({ status: "diverged", topics: { held: true, boundaries: [] } });
  });

  it("holds the topic jobs again when a drain diverges", async () => {
    const w = world({ mode: "full" }, { replayMissesAfterRelease: true });
    const summary = await startWorld(w);
    expect(w.events).toEqual([
      "hold",
      ...imports,
      "stop",
      "process:web+paper+book",
      "hold-back:paper+book",
      "start",
      "release",
      "hold"
    ]);
    expect(w.isHeld()).toBe(true);
    expect(summary).toMatchObject({ status: "diverged", topics: { held: true } });
  });

  it("cancels the half held-back batch and restarts the supervisor when the hold-back fails", async () => {
    const w = world({ mode: "full" }, { lostRace: true });
    const summary = await startWorld(w);
    expect(w.events).toEqual([
      "hold",
      ...imports,
      "stop",
      "process:web+paper+book",
      "hold-back:paper+book",
      "cancel:1",
      "start"
    ]);
    expect(w.isHeld()).toBe(true);
    expect(summary).toMatchObject({ status: "failed" });
    expect(String(summary.error)).toContain("were not queued when they were to be held back");
  });

  it("leaves the jobs held and fails the run when an import throws", async () => {
    const w = world({ mode: "full" });
    w.ingestion.importFile = async () => {
      throw new Error("disk full");
    };
    const summary = await startWorld(w);
    // Nothing was queued yet: no stop, no batch.
    expect(w.events).toEqual(["hold", "import:web"]);
    expect(w.isHeld()).toBe(true);
    expect(summary).toMatchObject({ status: "failed", error: "disk full" });
  });
});

describe("golden topic lane waiting", () => {
  function laneOptions(input: {
    active: number[];
    mode?: "record" | "replay";
    misses?: number;
    liveTokens?: number;
    maxLiveTokens?: number | null;
    topicDrainTimeoutMs?: number;
  }) {
    const queries: Array<{ sql: string; params: unknown }> = [];
    let poll = 0;
    const options = {
      environment: { maxLiveTokens: input.maxLiveTokens ?? null },
      pool: {
        query: async (sql: string, params: unknown) => {
          queries.push({ sql, params });
          return { rows: [{ active: input.active[poll++] ?? 0 }] };
        }
      },
      cassette: {
        stats: () => stats(input.mode ?? "record", input.misses ?? 0, input.liveTokens ?? 0)
      },
      log: () => undefined,
      sleep: async () => undefined,
      pollIntervalMs: 10,
      ...(input.topicDrainTimeoutMs ? { topicDrainTimeoutMs: input.topicDrainTimeoutMs } : {})
    } as unknown as GoldenRunOptions;
    return { options, queries, polls: () => poll };
  }

  it("settles after two quiet polls, counting only topic jobs", async () => {
    const { options, queries, polls } = laneOptions({ active: [2, 1, 0, 1, 0, 0] });
    expect(await waitForTopicLane(options)).toEqual({ outcome: "settled", polls: 6 });
    expect(polls()).toBe(6);
    expect(queries[0]!.params).toEqual(["topic-%"]);
    expect(queries[0]!.sql).toContain("type::text like $1");
    // A job a blocker set aside waits for its blocker, not for the lane (F4 D5).
    expect(queries[0]!.sql).toContain("status::text = 'queued' and blocked_class is null");
  });

  it("stops a replay at its first cassette miss and a recording at the live token limit", async () => {
    expect(
      await waitForTopicLane(laneOptions({ active: [1], mode: "replay", misses: 1 }).options)
    ).toMatchObject({ outcome: "diverged" });
    expect(
      await waitForTopicLane(
        laneOptions({ active: [1], liveTokens: 900, maxLiveTokens: 500 }).options
      )
    ).toMatchObject({ outcome: "token_limit" });
    // A replay never calls a provider, so the cap does not apply to it.
    expect(
      await waitForTopicLane(
        laneOptions({ active: [0, 0], mode: "replay", liveTokens: 900, maxLiveTokens: 500 }).options
      )
    ).toMatchObject({ outcome: "settled" });
  });

  it("fails when topic jobs never drain", async () => {
    const { options } = laneOptions({
      active: Array.from({ length: 50 }, () => 1),
      topicDrainTimeoutMs: 100
    });
    await expect(waitForTopicLane(options)).rejects.toThrow(
      "still had queued or running topic jobs"
    );
  });
});

describe("the record's retry of the golden runner (F6 T182, FRMISS)", () => {
  const descriptor: AiModelDescriptor = {
    providerId: "openai-codex",
    modelId: "gpt-test",
    runtime: "remote",
    capabilities: ["knowledge-graph-generation"],
    parameterCapabilities: {},
    limits: {},
    requirements: { network: true }
  };
  const request = (input: string): AiTaskRequest => ({
    taskType: "knowledge-graph-generation",
    input,
    modelId: "gpt-test",
    requiredCapabilities: ["knowledge-graph-generation"],
    parameters: {},
    metadata: {}
  });
  const stalled = () =>
    new AiProviderError("AI provider stream stalled for 20000 ms.", {
      kind: "stalled",
      transient: true
    });

  /** A remote provider that fails its first calls with the given errors, then answers. */
  class Flaky implements AiModelAdapter {
    public calls = 0;
    public constructor(private readonly failures: Array<() => Error> = []) {}
    public describe() {
      return descriptor;
    }
    public canHandle() {
      return true;
    }
    public async run(call: AiTaskRequest): Promise<AiTaskResult> {
      this.calls += 1;
      const failure = this.failures[this.calls - 1];
      if (failure) throw failure();
      return {
        taskType: call.taskType,
        output: { entities: [call.input] },
        providerId: descriptor.providerId,
        modelId: descriptor.modelId,
        runtime: "remote",
        durationMs: 5,
        inputTokens: 10,
        outputTokens: 4
      };
    }
  }

  const fastTiming = { delaysMs: [1, 1, 1], sleep: async () => undefined };
  const keysOf = async (directory: string) =>
    (await readdir(join(directory, "entries"), { recursive: true }))
      .filter((name) => name.endsWith(".json"))
      .sort();

  it("answers a transient failure below the cassette, so the record holds the call a replay serves", async () => {
    const directory = join(workspace, "cassette");
    const cassette = new AiCassette({ mode: "record", directory });
    const events: Array<[string, Record<string, unknown>]> = [];
    const retry = installGoldenRecordRetry(
      cassette,
      null,
      (event, data) => events.push([event, data]),
      fastTiming
    );
    const flaky = new Flaky([stalled, stalled]);
    const held = new AiModelRegistry().register(flaky);
    const result = await held.run(request("Introduction"));
    expect(result.output).toEqual({ entities: ["Introduction"] });
    // Three tries, one recorded answer: the product saw one slow call.
    expect(flaky.calls).toBe(3);
    expect(cassette.stats()).toMatchObject({ recorded: 1, misses: 0 });
    expect(retry.stats()).toMatchObject({ calls: 1, retries: 2, recovered: 1, exhausted: 0 });
    expect(events.map(([event]) => event)).toEqual(["record_retry", "record_retry"]);
    expect(events[0]![1]).toMatchObject({
      taskType: "knowledge-graph-generation",
      attempt: 2,
      error: "AI provider stream stalled for 20000 ms."
    });
    // The recorded entry replays with no provider and no miss.
    const replay = new AiCassette({ mode: "replay", directory });
    const offline = new Flaky();
    expect((await replay.wrap(offline).run(request("Introduction"))).output).toEqual({
      entities: ["Introduction"]
    });
    expect(offline.calls).toBe(0);
    expect(replay.stats()).toMatchObject({ served: 1, misses: 0 });
  });

  it("moves no cassette key: the record through the retry holds the entries of a plain record", async () => {
    const calls = ["Introduction", "Method", "Results"].map(request);
    const plainDirectory = join(workspace, "plain");
    const plain = new AiCassette({ mode: "record", directory: plainDirectory });
    for (const call of calls) await plain.wrap(new Flaky()).run(call);

    const retriedDirectory = join(workspace, "retried");
    const retried = new AiCassette({ mode: "record", directory: retriedDirectory });
    installGoldenRecordRetry(retried, null, () => undefined, fastTiming);
    const registry = new AiModelRegistry();
    // Every call fails once first: the retry answers it, the entry is the same.
    for (const call of calls) await registry.register(new Flaky([stalled])).run(call);

    expect(await keysOf(retriedDirectory)).toEqual(await keysOf(plainDirectory));
    expect(await keysOf(plainDirectory)).toHaveLength(3);
    for (const name of await keysOf(plainDirectory)) {
      const read = async (directory: string) =>
        JSON.parse(await readFile(join(directory, "entries", name), "utf8")) as {
          key: string;
          request: unknown;
        };
      const [a, b] = [await read(plainDirectory), await read(retriedDirectory)];
      expect(b.key).toBe(a.key);
      expect(b.request).toEqual(a.request);
    }
    // And the plain recording replays through the retry's decorator-free path with no miss.
    const replay = new AiCassette({ mode: "replay", directory: retriedDirectory });
    for (const call of calls) await replay.wrap(new Flaky()).run(call);
    expect(replay.stats()).toMatchObject({ served: 3, misses: 0 });
  });

  it("gives up at the live token cap and when the delays run out, and the product sees the failure", async () => {
    const cassette = new AiCassette({ mode: "record", directory: join(workspace, "capped") });
    const retry = installGoldenRecordRetry(cassette, null, () => undefined, {
      delaysMs: [1],
      sleep: async () => undefined
    });
    const flaky = new Flaky([stalled, stalled, stalled]);
    await expect(new AiModelRegistry().register(flaky).run(request("x"))).rejects.toThrow(
      "stalled"
    );
    expect(retry.stats()).toMatchObject({ calls: 1, retries: 1, exhausted: 1 });
    expect(flaky.calls).toBe(2);
    // Past the cap no retry starts: the call's first failure reaches the product.
    const spent = installGoldenRecordRetry(
      { stats: () => ({ ...stats("record"), liveTokens: 99 }), wrap: (adapter) => adapter },
      10,
      () => undefined,
      fastTiming
    );
    const again = new Flaky([stalled]);
    await expect(new AiModelRegistry().register(again).run(request("y"))).rejects.toThrow(
      "stalled"
    );
    expect(again.calls).toBe(1);
    expect(spent.stats()).toMatchObject({ calls: 1, retries: 0, exhausted: 1 });
  });

  it("is installed by a recording's preparation and never by a replay's", async () => {
    const manifestPath = await writeSources(testManifest());
    // A replay installs nothing: an adapter registers as it is.
    const replay = fakeServices();
    replay.cassette.stats = () => stats("replay");
    await prepareGoldenRun(
      prepareInput(manifestPath, replay, { env: { MEMORA_GOLDEN_RUN: manifestPath } })
    );
    const plain = new Flaky();
    expect(new AiModelRegistry().register(plain)).toBe(plain);

    // A recording wraps remote adapters with the cassette over the retry; the cassette here is the fake's identity.
    const record = fakeServices();
    const run = await prepareGoldenRun(prepareInput(manifestPath, record));
    expect(run.manifest.name).toBe("test");
    const wrapped = new AiModelRegistry().register(plain);
    expect(wrapped).not.toBe(plain);
    expect(wrapped.describe()).toEqual(descriptor);
    // A local adapter is left alone by the retry: it is not a remote call.
    const local = new Flaky();
    local.describe = () => ({ ...descriptor, runtime: "local" });
    expect(new AiModelRegistry().register(local)).toBe(local);
  });

  it("is not installed when the preparation is refused, and the cap is still armed first", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices({ sources: 3 });
    await expect(prepareGoldenRun(prepareInput(manifestPath, services))).rejects.toThrow(
      "not empty"
    );
    const plain = new Flaky();
    expect(new AiModelRegistry().register(plain)).toBe(plain);
  });
});

describe("the run summary's skipped stages and its decider check (F6 T182, FU-20)", () => {
  const stage = (
    stage: string,
    status: string,
    skipReason: string | null = null,
    sourceItemId = "item"
  ) => ({
    sourceItemId,
    stage,
    status,
    attempts: 1,
    reused: false,
    wallMs: 10,
    error: null,
    skipReason
  });

  it("knows a decider skip: waiting_for_decider anywhere, a reason naming a decider on a matching stage", () => {
    expect(isDeciderSkip(stage("atomicNoteMatching", "skipped", "waiting_for_decider"))).toBe(true);
    expect(isDeciderSkip(stage("sourceMatching", "skipped", "waiting_for_decider"))).toBe(true);
    expect(isDeciderSkip(stage("sourceMatching", "skipped", "no_decider_available"))).toBe(true);
    // Another reason, another stage, or a stage that ran is not one.
    expect(isDeciderSkip(stage("atomicNoteMatching", "skipped", "not_requested"))).toBe(false);
    expect(isDeciderSkip(stage("summarization", "skipped", "decider unavailable"))).toBe(false);
    expect(isDeciderSkip(stage("atomicNoteMatching", "completed", null))).toBe(false);
    expect(isDeciderSkip(stage("atomicNoteMatching", "skipped", null))).toBe(false);
  });

  /** A database that answers the summary's queries from the rows the case gives. */
  async function summaryOf(input: {
    stages?: ReturnType<typeof stage>[];
    ai?: Array<{ taskType: string; status: string; calls: number }>;
    cassette?: AiCassetteStats;
  }) {
    const pool = {
      query: async (sql: string) => {
        if (sql.includes("with recursive tree"))
          return {
            rows: [
              {
                rootId: "root",
                id: "root",
                title: "Root",
                type: "Document",
                parentTitle: null,
                chunks: 4,
                notes: 2
              }
            ]
          };
        if (sql.includes("from ingestion_runs r where r.batch_id"))
          return {
            rows: [
              {
                id: "run",
                sourceItemId: "root",
                batchId: "b",
                status: "succeeded",
                error: null,
                wallMs: 5,
                queueMs: 1
              }
            ]
          };
        if (sql.includes("from ingestion_run_stages st"))
          return { rows: (input.stages ?? []).map((row) => ({ ...row, sourceItemId: "root" })) };
        if (sql.includes("from ai_task_runs r"))
          return { rows: input.ai ?? [{ taskType: "embedding", status: "succeeded", calls: 3 }] };
        return { rows: [] };
      }
    };
    const options = {
      environment: { manifestPath: "m", maxLiveTokens: null },
      pool,
      cassette: input.cassette ? { stats: () => input.cassette } : null
    } as unknown as GoldenRunOptions;
    return buildGoldenSummary(options, {
      manifest: testManifest(),
      imported: [{ key: "web", kind: "document", sourceItemId: "root" }],
      batchId: "b",
      startedAt: new Date("2026-11-21T00:00:00Z"),
      importedAt: new Date("2026-11-21T00:00:10Z"),
      finishedAt: new Date("2026-11-21T00:01:00Z"),
      outcome: "settled",
      context: {}
    });
  }

  it("calls a settled batch token_limit when the cassette refused a call at the cap, even after a raise (D54)", async () => {
    // The raise came too late: the cap in force is now above the live tokens, but a call was refused before it.
    const late = await summaryOf({
      cassette: { ...stats("record", 0, 1200), maxLiveTokens: 5000, tokenLimitRefusals: 2 }
    });
    expect(late.status).toBe("token_limit");
    expect(late.cassette).toMatchObject({ tokenLimitRefusals: 2 });
    // The same run with no refusal is the clean run it was.
    const clean = await summaryOf({
      cassette: { ...stats("record", 0, 1200), maxLiveTokens: 5000 }
    });
    expect(clean.status).toBe("completed");
    expect(clean.cassette).not.toHaveProperty("tokenLimitRefusals");
  });

  it("lists every skipped stage with its skip_reason and keeps a clean run completed", async () => {
    const summary = await summaryOf({
      stages: [
        stage("summarization", "completed"),
        stage("obsidianProjection", "skipped", "not_requested")
      ]
    });
    expect(summary.skippedStages).toEqual([
      { title: "Root", stage: "obsidianProjection", skipReason: "not_requested" }
    ]);
    expect(summary.status).toBe("completed");
    expect(summary.failures).toMatchObject({ deciderSkips: [], aiCalls: [] });
  });

  it("fails a run whose matching was skipped for want of a decider", async () => {
    const summary = await summaryOf({
      stages: [
        stage("atomicNoteMatching", "skipped", "waiting_for_decider"),
        stage("sourceMatching", "skipped", "waiting_for_decider")
      ]
    });
    expect(summary.status).toBe("completed_with_failures");
    expect(summary.skippedStages).toHaveLength(2);
    expect((summary.failures as { deciderSkips: unknown[] }).deciderSkips).toHaveLength(2);
  });

  it("fails a recording that holds a failed AI call, and lists it by task, but not a canceled one", async () => {
    const failed = await summaryOf({
      ai: [
        { taskType: "knowledge-graph-generation", status: "succeeded", calls: 9 },
        { taskType: "knowledge-graph-generation", status: "failed", calls: 2 }
      ]
    });
    expect(failed.status).toBe("completed_with_failures");
    expect(failed.failures).toMatchObject({
      aiCalls: [{ taskType: "knowledge-graph-generation", status: "failed", calls: 2 }]
    });
    const canceled = await summaryOf({
      ai: [{ taskType: "summarization", status: "canceled", calls: 1 }]
    });
    expect(canceled.status).toBe("completed");
  });

  it("keeps a run that did not settle at its own status, whatever it skipped", async () => {
    const pool = { query: async () => ({ rows: [] }) };
    const summary = await buildGoldenSummary(
      {
        environment: { manifestPath: "m", maxLiveTokens: null },
        pool,
        cassette: null
      } as unknown as GoldenRunOptions,
      {
        manifest: testManifest(),
        imported: [],
        batchId: "b",
        startedAt: new Date(0),
        importedAt: new Date(1),
        finishedAt: new Date(2),
        outcome: "token_limit",
        context: {}
      }
    );
    expect(summary.status).toBe("token_limit");
  });
});

describe("the live-token cap raised while the run is alive (F6 D54, TCAP)", () => {
  /** A batch wait whose cassette spends `step` live tokens a poll; `raiseAt` writes the cap file at that poll. */
  function growingRun(input: {
    start: number;
    step: number;
    raiseAt?: { poll: number; to: string };
    /** From this poll on, the cassette reports a call it refused at the cap. */
    refusedFrom?: number;
    file?: boolean;
    mode?: "record" | "replay";
  }) {
    const capFile = join(workspace, "cap");
    const events: Array<[string, Record<string, unknown>]> = [];
    const canceled: string[] = [];
    let poll = 0;
    const log = (event: string, data: Record<string, unknown> = {}) => events.push([event, data]);
    const options = {
      environment: { manifestPath: "m", maxLiveTokens: input.start },
      tokenCap: createLiveTokenCap({
        start: input.start,
        filePath: input.file === false ? null : capFile,
        log
      }),
      pool: {
        query: async (sql: string) => {
          if (!sql.includes("as active")) return { rows: [] };
          poll += 1;
          if (input.raiseAt && poll === input.raiseAt.poll)
            writeFileSync(capFile, input.raiseAt.to);
          return { rows: [{ active: 1 }] };
        }
      },
      cassette: {
        stats: () => ({
          ...stats(input.mode ?? "record", 0, poll * input.step),
          ...(input.refusedFrom !== undefined && poll >= input.refusedFrom
            ? { tokenLimitRefusals: 1 }
            : {})
        })
      },
      jobs: {
        wake: () => undefined,
        cancelBatch: async (id: string) => {
          canceled.push(id);
          return null;
        }
      },
      log,
      sleep: async () => undefined,
      pollIntervalMs: 1
    } as unknown as GoldenRunOptions;
    return { options, events, canceled, polls: () => poll };
  }

  const stopOf = (events: Array<[string, Record<string, unknown>]>) =>
    events.find(([event]) => event === "token_limit")?.[1];

  it("without a cap file stops at the start cap and logs only what it always logged", async () => {
    const { options, events, canceled } = growingRun({ start: 1000, step: 300, file: false });
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("token_limit");
    expect(stopOf(events)).toMatchObject({ limit: 1000, liveTokens: 1200 });
    expect(canceled).toEqual(["batch"]);
    expect(new Set(events.map(([event]) => event))).toEqual(new Set(["progress", "token_limit"]));
  });

  it("with a cap file that never appears stops at the start cap too", async () => {
    const { options, events } = growingRun({ start: 1000, step: 300 });
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("token_limit");
    expect(stopOf(events)).toMatchObject({ limit: 1000, liveTokens: 1200 });
  });

  it("goes on past the old cap after a raise and stops at the new one", async () => {
    const { options, events, canceled } = growingRun({
      start: 1000,
      step: 300,
      raiseAt: { poll: 2, to: "2000\n" }
    });
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("token_limit");
    // 1200 and 1500 passed the old cap of 1000; 2100 stopped at the new 2000.
    expect(stopOf(events)).toMatchObject({ limit: 2000, liveTokens: 2100 });
    expect(canceled).toEqual(["batch"]);
    expect(events.filter(([event]) => event === "token_limit_raised")).toEqual([
      ["token_limit_raised", { from: 1000, to: 2000, liveTokens: 600 }]
    ]);
    expect(
      events.filter(([event]) => event === "token_limit_near").map(([, data]) => data)
    ).toEqual([
      { percent: 80, cap: 2000, liveTokens: 1800 },
      { percent: 90, cap: 2000, liveTokens: 1800 }
    ]);
    expect(options.tokenCap!.record()).toMatchObject({
      start: 1000,
      final: 2000,
      capRaises: [{ from: 1000, to: 2000, liveTokens: 600 }]
    });
  });

  it("keeps a stop the cassette took: refused, then raised before the next poll, is still token_limit", async () => {
    // Between two polls the live tokens crossed the cap of 1000, the cassette refused a call and the operator raised
    // the cap to 5000: the next poll sees 1200 < 5000, and the refusal still stops the run.
    const { options, events, canceled } = growingRun({
      start: 1000,
      step: 600,
      raiseAt: { poll: 2, to: "5000" },
      refusedFrom: 2
    });
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("token_limit");
    expect(stopOf(events)).toMatchObject({ limit: 5000, liveTokens: 1200, tokenLimitRefusals: 1 });
    expect(canceled).toEqual(["batch"]);
    // The topic lane and the job waits read the same stop.
    const lane = growingRun({
      start: 1000,
      step: 600,
      raiseAt: { poll: 1, to: "5000" },
      refusedFrom: 1
    });
    expect(await waitForTopicLane(lane.options)).toMatchObject({ outcome: "token_limit" });
  });

  it("the topic lane wait follows the raise the same way", async () => {
    const { options, events } = growingRun({
      start: 1000,
      step: 300,
      raiseAt: { poll: 1, to: "3000" }
    });
    expect(await waitForTopicLane(options)).toMatchObject({ outcome: "token_limit", polls: 11 });
    expect(stopOf(events)).toMatchObject({ limit: 3000, liveTokens: 3000 });
  });

  it("a replay never reads the cap: it does not stop on live tokens", async () => {
    const { options } = growingRun({ start: 1000, step: 3000, mode: "replay" });
    let polled = 0;
    (options.pool as { query: unknown }).query = async (sql: string) =>
      sql.includes("as active") ? { rows: [{ active: polled++ < 3 ? 1 : 0 }] } : { rows: [] };
    await mkdir(join(workspace, "run"));
    expect(await waitForBatch(options, "batch", join(workspace, "run"))).toBe("settled");
  });

  it("the record's retry stops at the cap in force, not at the start cap", async () => {
    let cap = 10;
    const retry = installGoldenRecordRetry(
      { stats: () => ({ ...stats("record"), liveTokens: 50 }), wrap: (adapter) => adapter },
      () => cap,
      () => undefined,
      { delaysMs: [1], sleep: async () => undefined }
    );
    const failing: AiModelAdapter = {
      describe: () => ({
        providerId: "openai-codex",
        modelId: "gpt-test",
        runtime: "remote",
        capabilities: ["knowledge-graph-generation"],
        parameterCapabilities: {},
        limits: {},
        requirements: { network: true }
      }),
      canHandle: () => true,
      run: async () => {
        throw new AiProviderError("AI provider stream stalled for 20000 ms.", {
          kind: "stalled",
          transient: true
        });
      }
    };
    const request = {
      taskType: "knowledge-graph-generation",
      input: "x",
      modelId: "gpt-test",
      requiredCapabilities: ["knowledge-graph-generation"],
      parameters: {},
      metadata: {}
    } satisfies AiTaskRequest;
    await expect(new AiModelRegistry().register(failing).run(request)).rejects.toThrow("stalled");
    expect(retry.stats()).toMatchObject({ retries: 0 });
    cap = 100;
    await expect(new AiModelRegistry().register(failing).run(request)).rejects.toThrow("stalled");
    expect(retry.stats()).toMatchObject({ retries: 1 });
  });

  it("a recording's preparation arms the cassette with a reader of the file and names it", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices();
    const events: Array<[string, Record<string, unknown>]> = [];
    await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: {
          MEMORA_GOLDEN_RUN: manifestPath,
          MEMORA_GOLDEN_MAX_TOKENS: "1000",
          MEMORA_GOLDEN_MAX_TOKENS_FILE: "cap"
        },
        log: (event, data) => events.push([event, data ?? {}])
      })
    );
    const armed = services.limits.at(-1) as unknown;
    expect(typeof armed).toBe("function");
    const reader = armed as (liveTokens: number) => number | null;
    expect(reader(0)).toBe(1000);
    writeFileSync(join(workspace, "cap"), "4000");
    expect(reader(10)).toBe(4000);
    expect(events.find(([event]) => event === "prepared")?.[1]).toMatchObject({
      capFile: join(workspace, "cap")
    });
    expect(events.map(([event]) => event)).toContain("token_limit_raised");
  });

  it("a replay's preparation ignores the file and arms nothing", async () => {
    const manifestPath = await writeSources(testManifest());
    const services = fakeServices();
    services.cassette.stats = () => stats("replay");
    const events: Array<[string, Record<string, unknown>]> = [];
    await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: {
          MEMORA_GOLDEN_RUN: manifestPath,
          MEMORA_GOLDEN_MAX_TOKENS: "1000",
          MEMORA_GOLDEN_MAX_TOKENS_FILE: "cap"
        },
        log: (event, data) => events.push([event, data ?? {}])
      })
    );
    expect(services.limits).toEqual([]);
    expect(events.find(([event]) => event === "prepared")?.[1]).not.toHaveProperty("capFile");
  });

  it("reads the knob beside a start cap in a golden run, ignores it outside one, and the reader refuses it for a packaged build", () => {
    const options = { isPackaged: false, workspaceRoot: "/repo" };
    expect(
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_MAX_TOKENS: "10" },
        options
      )
    ).not.toHaveProperty("maxLiveTokensFile");
    expect(
      readGoldenRunEnvironment(
        {
          MEMORA_GOLDEN_RUN: "m.json",
          MEMORA_GOLDEN_MAX_TOKENS: "10",
          MEMORA_GOLDEN_MAX_TOKENS_FILE: ".cache/cap"
        },
        options
      )
    ).toMatchObject({ maxLiveTokens: 10, maxLiveTokensFile: "/repo/.cache/cap" });
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_RUN: "m.json", MEMORA_GOLDEN_MAX_TOKENS_FILE: "cap" },
        options
      )
    ).toThrow("only applies with MEMORA_GOLDEN_MAX_TOKENS");
    // Not requested without a golden run, but never honored in a packaged build either.
    expect(readGoldenRunEnvironment({ MEMORA_GOLDEN_MAX_TOKENS_FILE: "cap" }, options)).toBeNull();
    expect(() =>
      readGoldenRunEnvironment(
        { MEMORA_GOLDEN_MAX_TOKENS_FILE: "cap" },
        { ...options, isPackaged: true }
      )
    ).toThrow("MEMORA_GOLDEN_MAX_TOKENS_FILE is refused in packaged builds");
  });

  it("a summary carries the cap record only when a cap file was given", async () => {
    const manifestPath = await writeSources(testManifest());
    const probeEnv = {
      MEMORA_GOLDEN_RUN: manifestPath,
      MEMORA_GOLDEN_MAX_TOKENS: "50000",
      MEMORA_GOLDEN_SCHEMA_PROBE: "1"
    };
    const answer = {
      output: '{"verdict":"same","reason":"They match."}',
      schemaMode: "strict",
      inputTokens: 90,
      outputTokens: 9
    };
    const plain = await prepareGoldenRun(
      prepareInput(manifestPath, fakeServices(), {
        env: probeEnv,
        ai: { runDefaultTask: vi.fn(async () => answer as never) }
      })
    );
    expect(await plain.start()).not.toHaveProperty("tokenCap");

    const services = fakeServices();
    const withFile = await prepareGoldenRun(
      prepareInput(manifestPath, services, {
        env: { ...probeEnv, MEMORA_GOLDEN_MAX_TOKENS_FILE: "cap" },
        ai: {
          runDefaultTask: vi.fn(async () => {
            writeFileSync(join(workspace, "cap"), "90000");
            // A real cassette reads its guard before the call: the fake reads the reader the run armed it with.
            (services.limits.at(-1) as unknown as (liveTokens: number) => number)(10);
            return answer as never;
          })
        }
      })
    );
    expect(await withFile.start()).toMatchObject({
      tokenCap: {
        file: join(workspace, "cap"),
        start: 50000,
        final: 90000,
        capRaises: [{ from: 50000, to: 90000, liveTokens: 10 }]
      }
    });
  });
});
