// The zero-config end-to-end test (F2 T32, exit criterion E6). One pass makes a fresh scratch
// workspace and an empty PostgreSQL database, starts the product's own services without Electron,
// configures one writer profile plus the default local embedding model the way the first run does,
// imports one paper through the product's IPC handlers with the default plan and waits for the
// light lane. The AI calls run through a cassette (record, or replay with 0 misses), the topic jobs
// are held while the imported source's heavy work runs (D23) and released when it completes, and no ranker
// exists on purpose (`e2eRanker`: the product's first-run ranker install stays off), so every
// ambiguous note takes the gate's no-decider fallback (owner decision 19). Then E6 is evaluated
// (`assertions.ts`).
//
// Import this module only after `electron` resolves to the stub (`electron-stub.ts`).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AiCassette, readAiCassetteLocalMisses, setAiAdapterDecorator } from "@app/ai";
import type { AiModelAdapter } from "@app/ai";
import {
  closePgPool,
  createPgPool,
  PostgresSidecarManager,
  resolvePostgresSidecarPaths,
  runMigrations
} from "@app/db";
import type { PgPool } from "@app/db";
import type { TopicsStatus } from "@app/domain";
import type { TopicTreeConfig } from "@app/domain/topic-tree";

import { registerIpcHandlers } from "../../ipc.js";
import { ipcChannels } from "../../../shared/ipc.js";
import { AiService } from "../ai-service.js";
import {
  holdCatalogHeaderRefresh,
  readCatalogHeaderFacts,
  type CatalogHeaderFacts
} from "../catalog-header-policy.js";
import {
  goldenPinKnob,
  readE2ePinConfig,
  setExtractionPin,
  type GoldenPinConfig
} from "../extraction-pin.js";
import { FirstRunRanker, settingsFirstRunRankerStore } from "../first-run-ranker.js";
import { goldenManifestSchema, selectGoldenSources, verifyGoldenFile } from "../golden-runner.js";
import { HierarchicalIngestionService } from "../hierarchical-ingestion-service.js";
import { IngestionService } from "../ingestion-service.js";
import { createJobEmbeddingGenerators } from "../job-embedding.js";
import { JobSupervisor } from "../job-supervisor.js";
import { KnowledgeService } from "../knowledge-service.js";
import { LocalModelService } from "../local-model-service.js";
import { registerPromptIpc } from "../prompt-ipc.js";
import {
  goldenLinkRuntime,
  resetRelationLinkRuntime,
  setRelationLinkRuntime
} from "../relations/link-runtime.js";
import { PromptService } from "../prompt-service.js";
import { SettingsService } from "../settings-service.js";
import { SimilarityDebugService } from "../similarity-debug-service.js";
import { seedArticle } from "../topic-tree/corpus-library.js";
import { createTopicTreeServices } from "../topic-tree/index.js";
import type { ClusterTopics } from "../topic-tree/topic-build.js";
import { createStoredVectorSpaceResolver } from "../topic-tree/topic-space.js";
import type { OpenAiCodexCredential } from "../openai-codex-oauth.js";
import { evaluateE6, renderE6Markdown } from "./assertions.js";
import {
  credentialLiterals,
  placeholderCodexCredential,
  readCodexCredential,
  redactError,
  redactText,
  redactValue,
  redactingLogger
} from "./codex-writer.js";
import type { CodexWriter } from "./codex-writer.js";
import type { E6Report, RunFacts } from "./assertions.js";
import {
  UsageError,
  defaultCassetteName,
  defaultEmbeddingCatalogId,
  generationCapabilities,
  recordedRoute,
  routeFileName,
  topicsCodexMinimumRemainingMs
} from "./config.js";
import type { E2eConfig, RecordedRoute, RouteSpec } from "./config.js";
import { collectStoreFacts } from "./facts.js";
import type { StoreFacts } from "./facts.js";
import { importPaper, paperFromManifest } from "./import-flow.js";
import { RecordingIpc } from "./ipc-counters.js";
import { RecordRetry, firstRunLaneRuntime } from "./record-retry.js";
import { harnessTokenCap } from "./token-cap.js";
import {
  checkReplayModelPaths,
  readApiKey,
  readRecordedRoute,
  replayRoute,
  resolveRoute,
  seedFirstRun
} from "./route.js";
import type { ElectronStub } from "./electron-stub.js";
import { waitQuiet } from "./wait.js";
import type { WaitStop } from "./wait.js";
import {
  syntheticArticle,
  syntheticCorpus,
  syntheticLanguage,
  syntheticProvider
} from "./synthetic.js";

export interface RunDeps {
  /** The stub `electron` resolves to; the harness picks the import file through its dialog. */
  electron: ElectronStub;
  env: Readonly<Record<string, string | undefined>>;
  log?: (event: string, data?: Record<string, unknown>) => void;
  /** Polling of the job queues (default 500 ms). */
  pollIntervalMs?: number;
  /** Quiet polls in a row that count as a drained queue (default 6). */
  quietPolls?: number;
  /** How long the imported source's heavy work may take (default 6 hours). */
  heavyTimeoutMs?: number;
  /** Clusters builds in process (tests); the app's clustering worker otherwise. */
  clusterTopics?: ClusterTopics;
  /** The configuration of the new tree (tests shorten the debounce); the engine's defaults otherwise. */
  newTreeConfig?: () => TopicTreeConfig;
  /** Waits for other local-model work to end (record mode only; tests skip it). */
  waitForLocalModelSlot?: () => Promise<void>;
  /**
   * Tests: the synthetic self-test's writer is this Codex route (a loopback Codex-wire fake) instead
   * of the stand-in: its record reads the credential file and its replay signs in with a placeholder.
   */
  syntheticCodexWriter?: CodexWriter;
}

export interface PassResult {
  mode: "record" | "replay";
  report: E6Report;
  store: StoreFacts;
  markdown: string;
  workDir: string;
  kept: boolean;
  /** The catalog-header refresh is off in an E6 run (T53h): the policy and the refresh jobs it saw. */
  catalogHeaders: CatalogHeaderFacts;
}

/** Local inference runs one call at a time per machine: wait until no other local-model job runs. */
export async function waitForLocalModelSlot(): Promise<void> {
  const job = /memora-mlx-helper|node-llama-cpp|scripts\/spikes\/.*(score|embed)/u;
  for (;;) {
    const others = execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" })
      .split("\n")
      .filter((line) => job.test(line) && !line.includes("grep"))
      .filter((line) => !line.trim().startsWith(`${process.pid} `));
    if (others.length === 0) return;
    console.info(`Waiting for other local-model jobs:\n  ${others.join("\n  ")}`);
    await new Promise((done) => setTimeout(done, 30_000));
  }
}

/** The whole test: one pass, or (synthetic `both`) a recording and then its replay. */
export async function runTopicsE2e(config: E2eConfig, deps: RunDeps): Promise<PassResult[]> {
  const results: PassResult[] = [];
  const modes: Array<"record" | "replay"> =
    config.mode === "both" ? ["record", "replay"] : [config.mode];
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  // The synthetic cassette is throwaway and outlives only the two passes; the real one is kept.
  let scratchCassette: string | null = null;
  if (config.synthetic && !config.cassetteDir) {
    await mkdir(config.workDir ?? tmpdir(), { recursive: true });
    scratchCassette = await mkdtemp(
      join(config.workDir ?? tmpdir(), "memora-topics-e2e-cassette-")
    );
  }
  const cassetteDir =
    config.cassetteDir ??
    scratchCassette ??
    join(config.repositoryRoot, ".cache", "topics", "cassettes", defaultCassetteName);
  try {
    for (const mode of modes) {
      const pass = await runPass(config, deps, mode, cassetteDir, stamp);
      results.push(pass);
      // A recording that failed is not replayed.
      if (!pass.report.passed) break;
    }
  } finally {
    if (scratchCassette && !config.keep)
      await rm(scratchCassette, { recursive: true, force: true });
  }
  return results;
}

/**
 * One pass. Everything it prints (the log events, the services' warnings, the reports, a thrown
 * error) is redacted of a recording credential's values (defence in depth: none should carry one).
 */
async function runPass(
  config: E2eConfig,
  deps: RunDeps,
  mode: "record" | "replay",
  cassetteDir: string,
  stamp: string
): Promise<PassResult> {
  const secrets: string[] = [];
  try {
    return await runRedactedPass(config, deps, mode, cassetteDir, stamp, secrets);
  } catch (error) {
    throw redactError(error, secrets);
  }
}

async function runRedactedPass(
  config: E2eConfig,
  deps: RunDeps,
  mode: "record" | "replay",
  cassetteDir: string,
  stamp: string,
  secrets: string[]
): Promise<PassResult> {
  const sink = deps.log ?? (() => undefined);
  const log = (event: string, data?: Record<string, unknown>) =>
    sink(event, data === undefined ? undefined : redactValue(data, secrets));
  const quietLogger = redactingLogger(secrets);
  const now = () => new Date();
  const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  // The scratch workspace is only made once every check that needs no database has passed.
  const workDir = join(config.workDir ?? tmpdir(), `memora-topics-e2e-${randomUUID().slice(0, 8)}`);
  const userData = join(workDir, "userData");
  const modelsDirectory = join(workDir, "models");

  // The route: a recording configures what it was given; a replay rebuilds what was recorded.
  let route: RouteSpec;
  let apiKey: string | null;
  // A Codex writer's sign-in: the credential file's (refresh token dropped) for a recording, a
  // placeholder for a replay, which never reaches the provider (`cassetteMode` below).
  let codexCredential: OpenAiCodexCredential | null = null;
  let recorded: RecordedRoute | null = null;
  let locale = config.locale;
  if (mode === "replay") {
    // A replay rebuilds what was recorded, in the content language it was recorded with.
    recorded = await readRecordedRoute(cassetteDir);
    locale = recorded.contentLanguage;
    // A replay makes the requests it was recorded with: its extraction pin is the recording's, and
    // a pin set to another value would only miss.
    const stated = deps.env[goldenPinKnob]?.trim();
    if (stated && readE2ePinConfig(deps.env).mode !== recorded.pin)
      throw new UsageError(
        `The cassette was recorded with ${goldenPinKnob}=${recorded.pin}: replay it with ${goldenPinKnob}=${recorded.pin} or leave it unset`
      );
    const source = config.synthetic ? "synthetic" : config.sourceKey;
    if (recorded.source !== source)
      throw new UsageError(
        `The cassette was recorded with source ${recorded.source}, not ${source}: replay it with --source ${recorded.source}`
      );
    // A miss on a local runtime runs live (D41) only on a real model: the paths are checked first.
    if (!config.synthetic)
      checkReplayModelPaths(
        recorded,
        config.replayModelPaths,
        readAiCassetteLocalMisses(deps.env),
        existsSync
      );
  }
  if (config.synthetic) {
    route = syntheticRoute(modelsDirectory, deps.syntheticCodexWriter ?? null);
    apiKey = "synthetic-key";
  } else if (mode === "record") {
    route = await resolveRoute(config);
    apiKey = await readApiKey(route.writer, deps.env);
  } else {
    route = replayRoute(recorded!, modelsDirectory, config.replayModelPaths);
    apiKey = "replay-placeholder-key";
  }
  // A recording's sign-in must outlive the light lane's budget plus the heavy work of the import: the
  // harness never refreshes it. Read once now, so a bad file fails before anything waits, and again
  // after the wait for the local-model slot, which has no bound.
  const codexWriter = route.writer.kind === "codex" ? route.writer : null;
  const readRecordCredential = async (writer: CodexWriter) => {
    const credential = await readCodexCredential(writer, Date.now(), {
      root: config.repositoryRoot,
      minimumRemainingMs: topicsCodexMinimumRemainingMs(config.laneTimeoutMs)
    });
    secrets.push(...credentialLiterals(credential));
    return credential;
  };
  if (codexWriter)
    codexCredential =
      mode === "record"
        ? await readRecordCredential(codexWriter)
        : placeholderCodexCredential(Date.now());
  // The paper, checked before anything is created.
  let paper: ReturnType<typeof paperFromManifest> | null = null;
  if (!config.synthetic) {
    const manifest = selectGoldenSources(
      goldenManifestSchema.parse(JSON.parse(await readFile(config.manifestPath, "utf8"))),
      [config.sourceKey]
    );
    paper = paperFromManifest(manifest, config.sourceKey, config.repositoryRoot);
    const entry = manifest.sources[0];
    if (entry?.kind === "document" && entry.import === "file") {
      const check = await verifyGoldenFile(paper.path, entry);
      if (check.status !== "ok")
        throw new UsageError(
          `The golden source ${paper.key} is ${check.status} at ${paper.path} (run npx tsx scripts/golden/fetch.ts)`
        );
    }
  }

  if (mode === "record" && !config.synthetic)
    await (deps.waitForLocalModelSlot ?? waitForLocalModelSlot)();
  if (mode === "record" && codexWriter) codexCredential = await readRecordCredential(codexWriter);

  await mkdir(userData, { recursive: true });
  await mkdir(modelsDirectory, { recursive: true });
  // Placeholder model files: a replay loads nothing, but the profile needs an installed path.
  if (mode === "replay" || config.synthetic) {
    for (const path of [
      route.embedding.path,
      route.writer.kind === "local" ? route.writer.path : null
    ]) {
      if (path && !existsSync(path)) await writeFile(path, "");
    }
  }

  const sidecar = resolvePostgresSidecarPaths({ cwd: config.repositoryRoot, env: process.env });
  const manager = new PostgresSidecarManager({
    binDir: sidecar.binDir,
    dataDir: join(workDir, "database"),
    database: "memora_topics_e2e",
    user: "memora_topics_e2e",
    password: `topics-e2e-${Math.random().toString(36).slice(2)}`,
    startupTimeoutMs: 30_000,
    shutdownTimeoutMs: 10_000
  });
  let pool: PgPool | null = null;
  let jobs: JobSupervisor | null = null;
  let topicServices: ReturnType<typeof createTopicTreeServices> | null = null;
  let ai: AiService | null = null;
  let localModels: LocalModelService | null = null;
  let firstRunRanker: FirstRunRanker | null = null;
  let keep = config.keep;
  const errors: string[] = [];
  try {
    const connection = await manager.start();
    pool = createPgPool({ connectionString: connection.connectionString, max: 8 });
    const db = pool;
    await runMigrations(db, join(config.repositoryRoot, "packages/db/drizzle"), {
      seedFolder: join(config.repositoryRoot, "packages/db/seed")
    });
    const empty = await db.query<{ n: number }>(
      `select (select count(*) from source_items)::int + (select count(*) from atomic_notes)::int
         + (select count(*) from ai_profile_sets)::int + (select count(*) from ai_provider_configs)::int as n`
    );
    if (Number(empty.rows[0]?.n) !== 0) throw new Error("The scratch database is not empty");

    // MEMORA_GOLDEN_PIN (F3 D5, default `extraction`: the cassette is F2-era) and the local-miss replay
    // policy (D41) are DEV knobs of this runner, as they are of the golden runner. A replay takes the
    // pin its cassette was recorded with.
    const pin: GoldenPinConfig = recorded
      ? { read: true, mode: recorded.pin }
      : readE2ePinConfig(deps.env);
    setExtractionPin(pin);
    // The refresh calls the embedding and graph models for headers a replayed cassette does not
    // hold: this run never queues it (T53h), whatever its pin.
    holdCatalogHeaderRefresh("topics_e2e");
    log("pin", { mode: pin.mode });
    // Link jobs drain one at a time in admission order and the heavy lane waits for them (D24, 5.6),
    // so every prompt of the matching is a function of the arrival order and two replays of the
    // recording make the same requests, whether the writer is local or remote (the Codex writer of F5).
    setRelationLinkRuntime(goldenLinkRuntime("live"));
    log("relations", { linkPool: "drain" });
    const localMisses = readAiCassetteLocalMisses(deps.env);
    const cassette = new AiCassette({
      mode,
      directory: cassetteDir,
      ...(localMisses === "live" ? { localMisses } : {})
    });
    // The cap is enforced in this process (D54, TCAP2): the cassette's guard, the retry and the stop
    // check below read the cap in force, re-read from --max-tokens-file when one is given.
    const tokenCap = harnessTokenCap({
      mode,
      maxTokens: config.maxTokens,
      maxTokensFile: config.maxTokensFile,
      log: (event, data) => log(event, data),
      now
    });
    if (tokenCap.file) log("token_cap", { start: config.maxTokens, capFile: tokenCap.file });
    tokenCap.arm(cassette);
    const syntheticLang = config.synthetic ? syntheticLanguage(locale) : null;
    // A recording tries a transient remote failure again under the cassette, as `firstrun:e2e` does
    // (FRMISS, `record-retry.ts`): a failed call has no entry, and the job the product would run again
    // later is the order no replay follows. A local adapter is left as it is.
    const recordRetry =
      mode === "record"
        ? new RecordRetry({
            allow: () => tokenCap.allows(cassette.stats().liveTokens),
            onRetry: (event) => log("record_retry", { ...event })
          })
        : null;
    // The self-test's Codex writer (a test's loopback fake) answers for itself.
    const passThrough = (adapter: AiModelAdapter) =>
      codexWriter !== null && adapter.describe().runtime === "remote";
    setAiAdapterDecorator((adapter) => {
      const provider =
        syntheticLang && !passThrough(adapter)
          ? syntheticProvider(adapter, { language: syntheticLang, contentLanguage: locale })
          : adapter;
      return cassette.wrap(recordRetry ? recordRetry.wrap(provider) : provider);
    });

    // The product's services, wired as the main process wires them (no Electron window).
    const ipc = new RecordingIpc();
    const settings = new SettingsService(userData, {
      getDatabasePool: () => db,
      requireDatabase: true,
      desktopLocale: locale
    });
    const contentLanguage = (await settings.getApp()).contentLanguage;
    if (recorded && contentLanguage !== recorded.contentLanguage)
      throw new UsageError(
        `The profile starts in ${contentLanguage}, but the cassette was recorded in ${recorded.contentLanguage}`
      );
    const service = new AiService({
      userDataPath: userData,
      getPool: () => db,
      workspaceRoot: config.repositoryRoot,
      resourcesPath: config.repositoryRoot,
      isPackaged: false,
      logger: quietLogger,
      getContentLanguage: async () => (await settings.getApp()).contentLanguage,
      getUiLanguage: async () => (await settings.getApp()).language,
      getKeepLocalEmbeddingModelsLoaded: async () =>
        (await settings.getApp()).keepLocalEmbeddingModelsLoaded,
      // Wired as the product wires it; E6 keeps it off (`e2eRanker`).
      onRoutesSeeded: (tasks) => firstRunRanker?.onRoutesSeeded(tasks),
      // A replay never refreshes nor checks the Codex sign-in: the cassette answers every call.
      cassetteMode: mode,
      // Record and replay run the same lanes; the breaker cannot trip on a retried call (FRMISS).
      lanes: firstRunLaneRuntime
    });
    ai = service;
    const models = new LocalModelService({
      getPool: () => db,
      userDataPath: userData,
      logger: quietLogger,
      isPackaged: false,
      workspaceRoot: config.repositoryRoot,
      env: {},
      isModelInUse: (id) => service.isLocalModelInUse(id),
      testModel: (id) => service.testLocalModel(id),
      onModelSettled: (catalogId) => void firstRunRanker?.onModelSettled(catalogId)
    });
    localModels = models;
    firstRunRanker = new FirstRunRanker({
      models,
      ai: service,
      store: settingsFirstRunRankerStore(() => db),
      enabled: config.ranker !== "none",
      logger: quietLogger
    });
    const prompts = new PromptService({ getPool: () => db });
    const topics = createTopicTreeServices({
      getPool: () => db,
      spaceResolver: createStoredVectorSpaceResolver(() => db),
      env: {},
      isPackaged: false,
      wake: () => jobs?.wake("light"),
      logger: quietLogger,
      ipc: { main: ipc.main },
      ai: service,
      getContentLanguage: async () => (await settings.getApp()).contentLanguage,
      ...(deps.clusterTopics ? { clusterTopics: deps.clusterTopics } : {}),
      ...(deps.newTreeConfig ? { newTreeConfig: deps.newTreeConfig } : {})
    });
    topicServices = topics;
    const hierarchy = new HierarchicalIngestionService({
      getPool: () => db,
      topicHooks: topics.hooks
    });
    const ingestion = new IngestionService({
      getPool: () => db,
      getStorageSettings: () => settings.get(),
      userDataPath: userData,
      resourcesPath: config.repositoryRoot,
      workspaceRoot: config.repositoryRoot,
      isPackaged: false,
      hierarchicalIngestionService: hierarchy,
      fetchExternalPage: async () => new Response("", { status: 500 })
    });
    const knowledge = new KnowledgeService({
      getContentLanguage: async () => (await settings.getApp()).contentLanguage,
      getPool: () => db,
      aiService: service,
      userDataPath: userData,
      getStorageSettings: () => settings.get(),
      getUploadedFilesBasePath: async () => (await settings.get()).uploadCopiesFolderPath,
      isDebugEnabled: async () => (await settings.getApp()).debugMode,
      getAtomicNoteMatchingSettings: async () =>
        (await settings.getApp()).atomicNoteMatchingSettings,
      getCanonicalMatchingSettings: async () => (await settings.getApp()).canonicalMatchingSettings,
      getSourceRelationSettings: async () => (await settings.getApp()).sourceRelationSettings,
      getSummaryMinimumWordCount: async () => (await settings.getApp()).summaryMinimumWordCount,
      getEntityIdentitySimilarityThreshold: async () =>
        (await settings.getApp()).entityIdentitySimilarityThreshold,
      getRelationTypeSimilarityThreshold: async () =>
        (await settings.getApp()).relationTypeSimilarityThreshold,
      logger: quietLogger,
      topicHooks: topics.hooks
    });
    const supervisor = new JobSupervisor({
      getPool: () => db,
      logger: quietLogger,
      knowledgeService: knowledge,
      ...createJobEmbeddingGenerators(service),
      releaseAiRuntime: async () =>
        service.releaseLocalRuntime(
          false,
          (await settings.getApp()).keepLocalEmbeddingModelsLoaded
        ),
      lightJobs: topics.jobs,
      topicHooks: topics.hooks,
      pollIntervalMs: 100
    });
    jobs = supervisor;
    registerIpcHandlers(
      ipc.main,
      settings,
      {
        getStatus: () => ({ state: "ready" }) as never,
        start: async () => ({ state: "ready" }) as never
      },
      ingestion,
      {} as never,
      hierarchy,
      supervisor,
      service,
      knowledge,
      {} as never,
      models,
      {} as never,
      {} as never,
      new SimilarityDebugService(() => db),
      {} as never
    );
    registerPromptIpc(ipc.main, prompts);

    // The app starts on an empty database: prompts, the topic engine and the job queues.
    await prompts.initialize();
    await topics.start();
    await supervisor.start();

    // 1. First run: the Settings handlers configure the writer and the embedding model.
    ipc.phase("setup");
    const seeded = await seedFirstRun({
      ipc,
      pool: db,
      route,
      apiKey,
      codex: codexCredential ? { service, credential: codexCredential } : null
    });
    // The product's first run would install the ranker now; E6 keeps it off (`e2eRanker`).
    const firstRun = await firstRunRanker.ensure();
    log("seeded", { routes: seeded.routes, firstRunRanker: firstRun });

    // 2. The user: import the paper and wait. No Settings handler may be called from here on.
    ipc.phase("user");
    const stopReason = async (): Promise<WaitStop | null> => {
      const stats = cassette.stats();
      if (stats.mode === "replay" && stats.misses > 0) return "cassette_miss";
      if (stats.mode === "record" && tokenCap.reached(stats)) return "token_limit";
      return null;
    };
    const timing: RunFacts["timing"] = {
      importStartedAt: now(),
      heavyDoneAt: null,
      drainedAt: null
    };
    let stoppedBy: RunFacts["stoppedBy"] = null;
    let engine: TopicsStatus | null = null;
    topics.holdTopicJobs();
    try {
      timing.importStartedAt = now();
      if (paper) {
        const imported = await importPaper(ipc, (path) => deps.electron.chooseFile(path), paper);
        log("imported", { batch: imported.batchId, divisions: imported.divisions });
      } else {
        await seedArticle(db, syntheticCorpus, syntheticArticle(syntheticLang!));
        supervisor.wake();
      }
      const heavy = await waitQuiet({
        count: async () => (await activeJobs(db, false)) + (await unfinishedRuns(db)),
        stopReason,
        timeoutMs: deps.heavyTimeoutMs ?? 6 * 3_600_000,
        pollIntervalMs: deps.pollIntervalMs ?? 500,
        quietPolls: deps.quietPolls ?? 6,
        sleep
      });
      timing.heavyDoneAt = now();
      if (heavy !== "settled") stoppedBy = heavy === "timeout" ? "drain_timeout" : heavy;
      if (stoppedBy === null) {
        // D23: the topic jobs run once the imported source's heavy work completed.
        await topics.releaseTopicJobs();
        supervisor.wake("light");
        const lane = await waitQuiet({
          count: async () => activeJobs(db, true),
          stopReason,
          timeoutMs: config.laneTimeoutMs,
          pollIntervalMs: deps.pollIntervalMs ?? 500,
          quietPolls: deps.quietPolls ?? 6,
          sleep
        });
        timing.drainedAt = now();
        if (lane !== "settled") stoppedBy = lane === "timeout" ? "drain_timeout" : lane;
      }
      // What the screens read once the library is organized.
      engine = await ipc.invoke<TopicsStatus>(ipcChannels.topicsStatus);
      await ipc.invoke(ipcChannels.topicsTree, {});
    } catch (error) {
      errors.push(redactText(error instanceof Error ? error.message : String(error), secrets));
      stoppedBy = "error";
      log("failed", { error: errors.at(-1) });
    } finally {
      if (stoppedBy !== null) {
        // A stopped run must not let queued topic work reach the provider.
        topics.holdTopicJobs();
      }
    }

    const store = redactValue(await collectStoreFacts(db), secrets);
    const catalogHeaders = await readCatalogHeaderFacts(db, {
      env: deps.env,
      since: new Date(0)
    });
    const stats = cassette.stats();
    const capRecord = tokenCap.record();
    if (recordRetry) log("record_retries", { ...recordRetry.stats() });
    const facts: RunFacts = {
      mode,
      source: config.synthetic ? "synthetic" : config.sourceKey,
      contentLanguage,
      ipc: ipc.summary(),
      settingsCalls: { setup: ipc.calls("setup", "settings"), user: ipc.calls("user", "settings") },
      cassette: {
        mode: stats.mode,
        served: stats.served,
        recorded: stats.recorded,
        misses: stats.misses,
        liveTokens: stats.liveTokens,
        byTask: stats.byTask,
        missDetails: stats.missDetails,
        maxLiveTokens: stats.maxLiveTokens,
        // Only with a cap file (D54): the start cap, the cap in force and every raise.
        ...(capRecord ? { tokenCap: capRecord } : {})
      },
      routes: seeded.routes,
      timing,
      stoppedBy,
      errors,
      engine,
      recorded: recorded ? recorded.result : null,
      ranker: { setting: config.ranker, firstRun }
    };
    const report = redactValue(evaluateE6(store, facts), secrets);
    const markdown = redactText(renderE6Markdown(report, store), secrets);
    const directory =
      config.reportDir !== null
        ? config.mode === "both"
          ? join(config.reportDir, mode)
          : config.reportDir
        : join(config.repositoryRoot, ".cache", "topics", "e2e", stamp, mode);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, "report.json"),
      `${JSON.stringify({ report, store, catalogHeaders }, null, 2)}\n`
    );
    await writeFile(join(directory, "report.md"), markdown);
    if (mode === "record" && report.passed) {
      const description = recordedRoute(route, {
        contentLanguage,
        source: facts.source,
        notes: store.currentNotes,
        topics: store.topics.length,
        recordedAt: now(),
        pin: pin.mode
      });
      await mkdir(cassetteDir, { recursive: true });
      await writeFile(
        join(cassetteDir, routeFileName),
        `${JSON.stringify(description, null, 2)}\n`
      );
    }
    if (!report.passed) keep = true;
    log("report", { passed: report.passed, directory });
    return { mode, report, store, markdown, workDir, kept: keep, catalogHeaders };
  } finally {
    setAiAdapterDecorator(null);
    setExtractionPin(false);
    holdCatalogHeaderRefresh(null);
    resetRelationLinkRuntime();
    await jobs?.stop().catch(() => undefined);
    topicServices?.dispose();
    await ai?.dispose().catch(() => undefined);
    await localModels?.shutdown().catch(() => undefined);
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager.stop().catch(() => undefined);
    if (!keep) await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * The route of the synthetic proof: a remote writer that is never called (or a test's Codex writer)
 * and the embedding model.
 */
function syntheticRoute(modelsDirectory: string, codex: CodexWriter | null): RouteSpec {
  return {
    writer: codex ?? {
      kind: "remote",
      provider: "openai-compatible",
      baseUrl: "http://127.0.0.1:9/v1",
      modelId: "synthetic-writer",
      capabilities: [...generationCapabilities],
      apiKeyEnv: "MEMORA_E2E_API_KEY"
    },
    embedding: {
      catalogId: defaultEmbeddingCatalogId,
      path: join(modelsDirectory, "synthetic-embedding.gguf")
    }
  };
}

/**
 * Queued or running jobs: the topic ones (the light lane) or everything else (the heavy work). A
 * job a blocker set aside waits for its blocker, not for the lane (F4 D5): without a ranker every
 * gate job ends `no_decider` and waits for one. A job whose model answer was invalid, or whose call
 * failed, is queued again after a backoff (3.1b) with no blocker: the lane has not drained until
 * that retry ends, and only a job that spent its attempts is failed (E6 gates on those).
 */
async function activeJobs(pool: PgPool, topic: boolean): Promise<number> {
  const result = await pool.query<{ n: number }>(
    `select count(*)::int as n from jobs
     where (status::text = 'running' or (status::text = 'queued' and blocked_class is null))
       and (type::text like 'topic-%') = $1`,
    [topic]
  );
  return Number(result.rows[0]?.n ?? 0);
}

/** Ingestion runs that have not ended: the imported source's heavy work is over only when none is left. */
async function unfinishedRuns(pool: PgPool): Promise<number> {
  const result = await pool.query<{ n: number }>(
    "select count(*)::int as n from ingestion_runs where status::text in ('pending', 'running')"
  );
  return Number(result.rows[0]?.n ?? 0);
}
