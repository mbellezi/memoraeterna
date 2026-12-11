// Global setup of `npm run journeys` (F5 T137, spec 5.1 and 5.3). It takes both slots (refusing
// while another Memora Electron runs or another task holds LOCAL_MODEL_BUSY), builds the app, and
// makes BASE-J, the profile every spec clones:
//
//   an empty userData at `.cache/<phase>/scratch/journeys/<run>/profiles/base`, the first run in Hybrid
//   played in the built app through `window.app` (the onboarding's own calls, in the order of
//   `S/first-run-sequence.ts`), the writer signed in with the DEV Codex credential stub (the one
//   step a harness cannot play: a browser sign-in), the two first-run models installed from the DEV
//   seed folder (checked complete before the first launch: no model is ever downloaded; the local
//   formula reader is not installed, so the Hybrid preset's OCR route falls back to the remote
//   writer), then the E6 PLOS paper imported with the default plan, every AI call served by the cassette
//   `journeys-f6`. When the work settles (no job running or queued, debounced ones
//   included, `waitForSettled`) the Knowledge controls are paused with autonomy Off, so every
//   clone starts quiet, and the app quits.
//
// A cassette miss fails the setup and names the task types that missed: the orchestrator then records
// `journeys-f6` (R4). MEMORA_JOURNEYS_LOCAL_MISSES=live makes the run a fill pass (`launchKnobs`): a
// miss on a local model runs live, is written to the run's copy and is counted in `base-j.json`
// (`localLive`), to be added to the cassette by hand; a fill pass proves nothing. The returned
// teardown gives the slots back.
//
// Knobs: MEMORA_JOURNEYS_RUN (run id), MEMORA_JOURNEYS_BUILD=skip (use the existing build),
// MEMORA_JOURNEYS_BASE_FROM=<an earlier run's profiles/base, or a record run's stub/profiles/base>
// (clone it instead of building one; never a record run's own base, which holds a real credential,
// nor a base whose `base-j.json` names another cassette than the run's: an older record that names
// none is accepted with a warning only for the default cassette; the path is absolute, resolved with
// `realpath`, and has its `base-empty` twin beside it; a ranker validation of another MLX helper build is
// re-stamped on the clone, `support/base-ranker.ts`), MEMORA_JOURNEYS_CASSETTE=<name> (the cassette of
// `.cache/topics/cassettes/` the run replays or records; `journeys-f6` when unset), and the
// record knobs below.
//
// Recording `journeys-f6` (F5 spec R4, JF5; `support/record.ts`). One command builds BASE-J in record
// mode and then runs, on the same take and on clones of that base, the source figures journey, the
// structure reading journey, J1, J2, J3's walk, J4, J8 and J0's second test (the journeys whose AI
// calls the gate replays: the first run, the imports, the Topic panels' overviews, J4's edited note and
// relation explanation, FR2's second source; and the figure descriptions and formula readings the
// figures journey replays, the AI's reading of a paper's divisions and its import's work the
// structure reading journey replays), through the real built app and the real ChatGPT / Codex writer
// (from the proof worktree, under the slot rules; detach it with os.setsid):
//
//   MEMORA_JOURNEYS_RUN=$(date -u +%Y%m%dT%H%M%SZ)-rec MEMORA_JOURNEYS_RECORD=1 MEMORA_JOURNEYS_CASSETTE=journeys-f6 MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE=/absolute/path/outside/every/checkout/codex.json npm run journeys -- --grep "F7 source figures|F7 structure reading|J1|J2|J3 read|J4|J8|J0 second source"
//
// Every journey of that grep must leave its launch, or the take is void (`expectedLaunches`): a narrower
// grep records a seed for the next pass, never a take to promote. On a cassette that already holds the
// other journeys' calls the full grep costs only the new calls: the held ones are served.
//
// The credential file is what `export-codex-cred.cjs` writes (mode 600, outside the repository and its
// worktrees, access token valid for 24 h more); MEMORA_JOURNEYS_CASSETTE may name the source cassette
// (default `journeys-f6`); MEMORA_JOURNEYS_BASE_FROM is refused. Every launch records on the
// run's clone of that cassette; the source is never written, and a name with no folder yet (the first
// record of `journeys-f6`) starts from an empty take, so nothing is created by hand (`prepareCassette`).
// It leaves, under
// `.cache/<phase>/scratch/journeys/<run>/`: `cassettes/<name>/`, the take (the calls the source held plus
// every new one); `record.json`, what each launch served and recorded per task type, the live tokens,
// failed AI calls, failed or repeated jobs and its `void` list (promote the take only when it is
// empty); `profiles/` (they hold the real credential, encrypted: never reuse them, delete them after
// the replay); `stub/`, the stub base the teardown makes (`support/stub-base.ts`): `stub/profiles/base`
// and `stub/profiles/base-empty`, clones of the run's own base and its empty twin whose writer
// credential is the DEV stub, with `stub/base-j.json` (not `recording`, naming the cassette and this
// record). Promote by hand: `cp -cR <run>/cassettes/<name> .cache/topics/cassettes/journeys-f6`
// (without `misses/`), then prove it with the gate's replays on the stub base, never a replay-built
// one (a base built in a replay differs from a recorded one, which changes later requests):
// `MEMORA_JOURNEYS_BASE_FROM=<run>/stub/profiles/base MEMORA_JOURNEYS_CASSETTE=journeys-f6 npm run journeys -- --grep "J1|J2|J3|J-idle"`
// and `... --grep "J4|J5|J6|J7|J8|J0 second source"` (J0's second test is the replay of the record's own last launch),
// and the figures journey with its own `... --grep "F7 source figures"` (not gating; it needs `.cache/ocr-bench/corpus`),
// and the structure reading journey with its own `... --grep "F7 structure reading"` (not gating; it needs the golden
// paper `transinformacao-esquecimento-destruicao-2025` in `.cache/golden/sources`).
//
// A record run may be capped (F6 D54, TCAP2; `support/record-cap.ts`): MEMORA_JOURNEYS_MAX_TOKENS=<n> is the start cap
// on the record's live remote tokens, and MEMORA_JOURNEYS_MAX_TOKENS_FILE=<absolute path> a file holding one whole
// number, re-read before every launch, that can only raise it (each raise logged on stderr and listed in
// `record.json`). The cap is checked between launches, never inside one: a launch past it is not made, nor any later
// one, `record.json` says so (`tokenCap.stop` and a reason to void), and the take is the next pass's seed. Neither knob
// set: no cap, as before; a replay refuses both.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  assertModelsSeeded,
  cassetteMisses,
  firstRunModelIds,
  firstRunRankerEnv,
  firstRunRankerState,
  importGoldenSource,
  invokeApp,
  launchMemora,
  localLiveCalls,
  modelSeedDir,
  recordedWriterModel,
  runCassetteDir,
  waitForDatabase,
  type ListedLocalModel,
  type MemoraSession
} from "./support/app.js";
import { devCodexCredential } from "./support/codex-sign-in.js";
import {
  journeysCassette,
  loadRecordRun,
  recordTimeout,
  storedCodexCredential,
  type RecordRun
} from "./support/record.js";
import { writeRecordSummary } from "./support/record-summary.js";
import { readBaseFrom, type BaseFrom, type BaseJRecord } from "./support/base-record.js";
import { restampBorrowedRanker } from "./support/base-ranker.js";
import { makeStubBase } from "./support/stub-base.js";
import {
  aiConfigRepositoryOn,
  countNotesBelowLevelOne,
  countRows,
  openProfileDb,
  waitForSettled,
  type ProfileDb
} from "./support/db.js";
import {
  cloneProfile,
  emptyProfile,
  journeysRun,
  profileDir,
  type JourneysRun
} from "./support/profile.js";
import { acquireJourneySlots, busyLockPath, mainCheckoutRoot } from "./support/slots.js";

const firstSourceKey = "plos-one-murre-dros-2015";
const contentLanguage = "pt-BR";
const classTests = ["embed", "write-fast", "write-quality", "answer", "judge"] as const;
/** The capabilities Settings gives a Codex writer (`codexCapabilities` of the first-run harness). */
const codexCapabilities = [
  "text-generation",
  "structured-output",
  "summarization",
  "knowledge-graph-generation",
  "atomic-note-generation",
  "requires-network"
];
const minutes = (count: number) => count * 60_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function log(message: string) {
  console.log(`journeys setup: ${message}`);
}

export type { BaseJRecord } from "./support/base-record.js";

async function until<T>(
  what: string,
  timeoutMs: number,
  pollMs: number,
  probe: () => Promise<T | null>
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() >= deadline)
      throw new Error(`${what} did not happen within ${timeoutMs / 1000} s`);
    await sleep(pollMs);
  }
}

/**
 * The writer: the credential where the sign-in leaves it, then the product's own save calls. The DEV
 * stub in a replay (with the cassette in replay no writer call leaves the machine); in a record run the
 * real credential (`storedCodexCredential`), which crosses to main only as `evaluate`'s argument and is
 * stored only encrypted, in the profile's own credential file.
 */
async function signInWriter(
  session: MemoraSession,
  db: ProfileDb,
  modelId: string,
  recordRun: RecordRun | null
) {
  const credential = recordRun ? storedCodexCredential(recordRun.credential) : devCodexCredential;
  const encrypted = await session.electronApp.evaluate(({ safeStorage }, secret) => {
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.encryptString(secret).toString("base64");
  }, JSON.stringify(credential));
  if (!encrypted)
    throw new Error("safeStorage is not available: the credential stub cannot be stored");
  const reference = `ai:${randomUUID()}`;
  const file = join(session.userDataDir, "credentials", "ai-secrets.json");
  if (existsSync(file)) throw new Error("The empty profile already holds credentials");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(
    file,
    `${JSON.stringify({ version: 1, secrets: { [reference]: encrypted } }, null, 2)}\n`,
    {
      mode: 0o600
    }
  );
  // The row a browser sign-in leaves, written through the repository (no SQL here, D38's guard).
  const { id: providerConfigId } = await aiConfigRepositoryOn(db).upsertProvider({
    provider: "openai-codex",
    displayName: "ChatGPT / Codex",
    credentialRef: reference,
    metadata: { modelId, capabilities: codexCapabilities }
  });
  await invokeApp(session.page, "ai.saveProvider", {
    id: providerConfigId,
    provider: "openai-codex",
    displayName: "ChatGPT / Codex",
    modelId,
    capabilities: codexCapabilities
  });
  const profile = await invokeApp<{ id: string }>(session.page, "ai.createProfile", {
    name: "Writer",
    isDefault: true,
    outputLanguage: "ui"
  });
  await invokeApp(session.page, "ai.updateProfile", {
    id: profile.id,
    providerConfigId,
    modelId,
    runtime: "remote",
    capabilities: codexCapabilities
  });
  return providerConfigId;
}

/** Steps 0-2 of the first run in Hybrid, as the onboarding calls them. */
async function playFirstRun(
  session: MemoraSession,
  db: ProfileDb,
  writerModel: string,
  recordRun: RecordRun | null
) {
  const { page } = session;
  const embedderCatalogId = firstRunModelIds().embedding;
  const state = await invokeApp<{ show: boolean }>(page, "onboarding.state");
  if (!state.show) throw new Error("The first-run view is not due on the empty profile");
  const settings = await invokeApp<{ language: string }>(page, "settings.getApp");
  await invokeApp(page, "settings.updateApp", { language: settings.language, contentLanguage });
  await invokeApp(page, "hardware.profile");
  await invokeApp(page, "localModels.list");
  const providerConfigId = await signInWriter(session, db, writerModel, recordRun);
  log(
    `writer signed in with ${recordRun ? "the record run's credential" : "the DEV credential stub"}`
  );
  await invokeApp(page, "localModels.download", {
    catalogId: embedderCatalogId,
    acceptLicense: false
  });
  await until(`${embedderCatalogId} ready`, minutes(20), 2_000, async () => {
    const models = await invokeApp<
      { catalogId: string; status: string; lastError: string | null }[]
    >(page, "localModels.list");
    const model = models.find((entry) => entry.catalogId === embedderCatalogId);
    if (model?.status === "failed")
      throw new Error(`${embedderCatalogId} failed: ${model.lastError}`);
    return model?.status === "ready" ? true : null;
  });
  log("embedder installed from the seed folder");
  const preset = await invokeApp<{
    applied: boolean;
    blocked: { route?: string; reason: string }[];
  }>(page, "ai.applyPreset", { preset: "hybrid", test: false });
  if (!preset.applied || preset.blocked.length > 0)
    throw new Error(`The Hybrid preset was not applied: ${JSON.stringify(preset.blocked)}`);
  const tests: { route: string; state: string }[] = [];
  for (const route of classTests) {
    const view = await invokeApp<{
      judge: { test?: { state: string } };
      classes: { id: string; test?: { state: string } }[];
    }>(page, "ai.testClassRoute", route);
    const test =
      route === "judge" ? view.judge.test : view.classes.find((entry) => entry.id === route)?.test;
    tests.push({ route, state: test?.state ?? "untested" });
  }
  log(`class tests: ${tests.map((test) => `${test.route} ${test.state}`).join(", ")}`);
  // With a cassette on the app never asks for the ranker (`FirstRunRanker` is disabled, so its
  // setting is never written); both setup launches install it from the seed folder instead.
  const ranker = await until("the first-run ranker", minutes(30), 3_000, async () =>
    firstRunRankerState(await invokeApp<ListedLocalModel[]>(page, "localModels.list"))
  );
  if (ranker !== "ready") throw new Error(`The first-run ranker ended ${ranker}, not ready`);
  await invokeApp(page, "onboarding.finish", { outcome: "completed" });
  return { providerConfigId, tests, ranker };
}

async function buildBaseJ(
  run: JourneysRun,
  recordRun: RecordRun | null,
  baseFrom: BaseFrom | null
): Promise<BaseJRecord> {
  const base = profileDir(run, "base");
  const recordPath = join(run.scratchDir, "base-j.json");
  const cassette = journeysCassette();
  // A record run never gets here with BASE_FROM (`recordPlan` refuses it before the slots).
  if (baseFrom) {
    // An earlier run's `<run>/profiles/base` or a record run's `<run>/stub/profiles/base`; its record
    // and its empty-library twin sit beside it. Read and judged before the slots (`readBaseFrom`).
    const { from, record: earlierRecord } = baseFrom;
    await cloneProfile(from, base, run.repoRoot);
    await cloneProfile(
      join(dirname(from), "base-empty"),
      profileDir(run, "base-empty"),
      run.repoRoot
    );
    // A ranker validation of another MLX helper build is re-stamped on BASE-J (`base-ranker.ts`).
    const rankerRestamp = await restampBorrowedRanker(run, base, {
      recording: recordRun !== null,
      log
    });
    const record: BaseJRecord = { ...earlierRecord, from };
    delete record.rankerRestamp; // what an earlier borrow did is not this run's
    if (rankerRestamp) record.rankerRestamp = rankerRestamp;
    await writeFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
    log(
      `BASE-J cloned from ${from}` +
        (earlierRecord.madeFromRecord
          ? ` (the stub base of ${earlierRecord.madeFromRecord.run})`
          : "")
    );
    return record;
  }
  // Both first-run models come from the seed folder or the setup stops here, before anything is
  // created: the product would download a file the seed lacks.
  await assertModelsSeeded(modelSeedDir(run));
  log("both first-run models are seeded");
  await emptyProfile(base, run.repoRoot);
  const writerModel = await recordedWriterModel(run);
  let session = await launchMemora({ run, userDataDir: base, env: firstRunRankerEnv() });
  let db: ProfileDb | null = null;
  try {
    await waitForDatabase(session.page, minutes(3));
    db = await openProfileDb(base);
    const firstRun = await playFirstRun(session, db, writerModel, recordRun);
    // The empty-library twin (live screens' empty states): onboarded, paused, no source. A live
    // cluster is never cloned, so the app quits first and starts again on BASE-J.
    await invokeApp(session.page, "knowledgeControls.update", { paused: true, autonomy: "off" });
    await db.close();
    db = null;
    await session.close();
    await cloneProfile(base, profileDir(run, "base-empty"), run.repoRoot);
    session = await launchMemora({ run, userDataDir: base, env: firstRunRankerEnv() });
    await waitForDatabase(session.page, minutes(3));
    db = await openProfileDb(base);
    await invokeApp(session.page, "knowledgeControls.update", { paused: false, autonomy: "auto" });
    await importGoldenSource(session, firstSourceKey);
    log("the PLOS paper is importing");
    // Live calls (a record run) are slower than served ones: the wait grows, never the work.
    const settled = await waitForSettled(db, { timeoutMs: recordTimeout(minutes(60)) });
    log(`settled (left aside: ${JSON.stringify(settled.setAside)})`);
    const counts = {
      sources: await countRows(db, "source_items"),
      notes: await countRows(db, "atomic_notes"),
      topics: await countRows(db, "topics"),
      relations: await countRows(db, "atomic_note_relations")
    };
    const notesBelowLevelOne = await countNotesBelowLevelOne(db);
    await invokeApp(session.page, "knowledgeControls.update", { paused: true, autonomy: "off" });
    const misses = await cassetteMisses(runCassetteDir(run, cassette));
    const localLive = recordRun ? null : await localLiveCalls(run, cassette);
    const record: BaseJRecord = {
      run: run.id,
      builtAt: new Date().toISOString(),
      from: null,
      writer: { providerConfigId: firstRun.providerConfigId, modelId: writerModel },
      classTests: firstRun.tests,
      ranker: firstRun.ranker,
      counts,
      notesBelowLevelOne,
      misses,
      ...(localLive ? { localLive } : {}),
      cassette,
      ...(recordRun ? { recording: true as const } : {})
    };
    await writeFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
    log(
      `BASE-J: ${JSON.stringify(counts)}; ${notesBelowLevelOne} notes below level 1; cassette misses ${misses.total}` +
        (localLive ? `; local calls run live ${JSON.stringify(localLive.byTask)}` : "")
    );
    if (misses.total > 0)
      throw new Error(
        `BASE-J missed ${misses.total} cassette calls (${JSON.stringify(misses.byTask)}): ` +
          `${cassette} does not serve the built app's import; record journeys-f6 (R4)`
      );
    if (counts.notes === 0 || counts.topics === 0)
      throw new Error(
        `BASE-J has ${counts.notes} notes and ${counts.topics} topics after the import`
      );
    // A tree is not built the same way twice (the areas level appears on some builds of the same paper and not on
    // others): a flat one is said here and in the record, and X2 reads its two-segment clause only where a note below
    // level 1 exists (`j3-read-topic.spec.ts`).
    if (notesBelowLevelOne === 0)
      log(
        `BASE-J's tree is flat (${counts.topics} topic rows, no note below level 1): X2 reads one-segment paths on it`
      );
    return record;
  } finally {
    await db?.close();
    await session.close();
  }
}

/**
 * A record run's end: `<run>/record.json` from the launches' fragments, then (when its base was
 * built: `withStub`) the stub base the gate replays on (`support/stub-base.ts`), and the take's
 * folder, printed last. It never throws (the slots are given back after it whatever happens).
 */
async function finishRecord(
  run: JourneysRun,
  recordRun: RecordRun | null,
  withStub: boolean
): Promise<void> {
  if (!recordRun) return;
  const take = runCassetteDir(run, recordRun.plan.cassette);
  try {
    const summary = await writeRecordSummary({
      run: run.id,
      scratchDir: run.scratchDir,
      cassette: recordRun.plan.cassette,
      take
    });
    log(
      `record summary ${summary.path}: ${summary.launches.length} launches, live tokens ` +
        `${summary.totals.liveTokens}, ${summary.void.length} reasons to void the take`
    );
    for (const reason of summary.void) log(`  void: ${reason}`);
    if (summary.tokenCap) {
      const cap = summary.tokenCap;
      log(
        `live-token cap: start ${cap.start}, in force ${cap.final}, ${cap.capRaises.length} raises, ` +
          `${cap.liveTokens} live tokens at the last check` +
          (cap.stop
            ? `; STOPPED before the ${cap.stop.beforeLaunch} launch at ${cap.stop.liveTokens} of ${cap.stop.cap}`
            : "")
      );
      if (cap.stop)
        console.error(
          `journeys record cap: the record stopped at ${cap.stop.liveTokens} live tokens of a cap of ${cap.stop.cap} ` +
            `before the ${cap.stop.beforeLaunch} launch (record.json tokenCap.stop)`
        );
    }
  } catch (error) {
    log(
      `the record summary could not be written (${error instanceof Error ? error.message : "unknown"})`
    );
  }
  if (withStub)
    try {
      const stub = await makeStubBase(run, { cassette: recordRun.plan.cassette });
      log(
        `stub base (the DEV credential stub, for the gate's MEMORA_JOURNEYS_BASE_FROM): ${stub.base}`
      );
    } catch (error) {
      log(
        `the stub base could not be made (${error instanceof Error ? error.message : "unknown"}): ` +
          "it has no base-j.json, so MEMORA_JOURNEYS_BASE_FROM refuses it"
      );
    }
  log(`record take: ${take}`);
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const run = journeysRun();
  // A record run is checked before anything starts: its knobs, then its credential file.
  const recordRun = await loadRecordRun(run.repoRoot);
  if (recordRun)
    log(
      `record run: ${recordRun.plan.cassette} is recorded on ${runCassetteDir(run, recordRun.plan.cassette)}`
    );
  // MEMORA_JOURNEYS_BASE_FROM is judged before the slots and the build: a base of another cassette
  // (or a record run's own base) fails here, naming both cassettes; an older record that names none
  // is accepted with one warning line, for the default cassette only.
  const baseFrom = await readBaseFrom(process.env, journeysCassette());
  if (baseFrom?.warning) log(`warning: ${baseFrom.warning}`);
  await mkdir(run.evidenceDir, { recursive: true });
  const release = await acquireJourneySlots({
    lockPath: busyLockPath(mainCheckoutRoot(run.repoRoot)),
    owner: `journeys:${run.id}`,
    run: run.id
  });
  log(`run ${run.id}: both slots held`);
  try {
    if (process.env.MEMORA_JOURNEYS_BUILD?.trim() !== "skip") {
      log("building the app (npm run build -w @app/desktop)");
      execFileSync("npm", ["run", "build", "-w", "@app/desktop"], {
        cwd: run.repoRoot,
        stdio: "inherit"
      });
    }
    const record = await buildBaseJ(run, recordRun, baseFrom);
    log(`BASE-J ready (${record.counts.notes} notes)`);
  } catch (error) {
    await finishRecord(run, recordRun, false);
    await release();
    throw error;
  }
  return async () => {
    await finishRecord(run, recordRun, true);
    await release();
  };
}
