// Launching Memora in a journey (F5 T137, spec 5.3): the built, unpackaged app
// (`apps/desktop/out/main/index.js`, from `npm run build -w @app/desktop`) through Playwright's
// `_electron.launch`, on one scratch profile, with the IPC trace on, `NODE_ENV=production` and, by
// default, the AI cassette `journeys-f6` in replay (a call it does not hold fails, never runs
// live); MEMORA_JOURNEYS_CASSETTE names another one, and a record run (`record.ts`) launches every
// profile in record mode on the run's take. A replay launch fails its test (softly, when it closes)
// on any cassette miss it left, naming the task types (`launchMissFailure`). Local models install only from the DEV seed folder: the product falls back to a download
// for a file the seed lacks, so the global setup refuses before the first launch unless the seed
// holds every pinned file of both first-run models (`assertModelsSeeded`). Every inherited
// `MEMORA_*` knob is dropped first, so a journey runs only with what it states. Step screenshots are taken in both themes and scanned for contrast (X12).
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";

import { assertLocalModelSeeded, findLocalModelCatalogEntry, LocalModelSeedError } from "@app/ai";
import { machineRunsMlx, presetCatalogIds } from "@app/domain";
import { _electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";

import {
  readDrawnTheme,
  scanContrast,
  settleAnimations,
  themeMismatch,
  waitForStillColours,
  type ContrastResult,
  type StillOutcome
} from "./contrast.js";
import { createAppLogSink, pipeToLog, redactSecrets } from "./app-log.js";
import { stubOpenDialog } from "./dialog.js";
import {
  assertJourneysScratchPath,
  cloneProfile,
  profileDir,
  type JourneysRun
} from "./profile.js";
import {
  assertCassetteName,
  credentialLiterals,
  journeysCassette,
  loadRecordRun,
  recordLaunchRefusal,
  recordMode
} from "./record.js";
import { capStopMessage, checkRecordCap } from "./record-cap.js";
import { cassetteResponseCounts, recordedSince, startLaunchRecord } from "./record-summary.js";
import {
  describePlacement,
  journeysWindowMode,
  placementProblems,
  windowModeKnobs,
  type JourneysWindowMode,
  type WindowPlacement
} from "./window-mode.js";

export { defaultCassette } from "./record.js";
/** FR2's second source (`defaultSecondSourceKey` of the first-run harness): J0 checks the cassette serves it. */
export const secondSourceKey = "wikibooks-en-memory-and-language";
export const defaultLocale = "pt-BR";
/** The built main entry, relative to the checkout. */
export const builtMain = join("apps", "desktop", "out", "main", "index.js");
/**
 * Knobs a journey never inherits nor sets itself: a cassette miss fails, never runs live. Only the
 * harness's fill pass lets a miss on a local model run (`launchKnobs`).
 */
const forbiddenKnobs = ["MEMORA_AI_CASSETTE_LOCAL_MISSES", "MEMORA_ALLOW_DEFAULT_PROFILE_UPGRADE"];
/** Inherited `MEMORA_*` variables a journey keeps: where the vendored PostgreSQL lives. */
const keptKnobs = ["MEMORA_POSTGRES_SIDECAR_ROOT"];

/** The DEV seed folder the app installs local models from (`MEMORA_LOCAL_MODEL_SEED_DIR`). */
export function modelSeedDir(run: Pick<JourneysRun, "repoRoot">): string {
  return join(run.repoRoot, ".cache", "models");
}

/** The first run's two models on a machine: the embedder and the ranker, MLX where MLX runs. */
export function firstRunModelIds(
  machine: { platform: string; arch: string } = { platform: process.platform, arch: process.arch }
): { embedding: string; ranker: string } {
  return {
    embedding: presetCatalogIds.embedding,
    ranker: machineRunsMlx(machine) ? presetCatalogIds.rankerMlx : presetCatalogIds.rankerGguf
  };
}

/**
 * The environment that makes a launch install the first-run ranker from the seed folder. With a
 * cassette on, the app disables `FirstRunRanker` (`enabled: aiCassette === null`), so it never asks
 * for the ranker itself; the DEV knob `MEMORA_LOCAL_MODEL_INSTALL` installs it at start instead.
 */
export function firstRunRankerEnv(ranker = firstRunModelIds().ranker): Record<string, string> {
  return { MEMORA_LOCAL_MODEL_INSTALL: ranker };
}

export interface ListedLocalModel {
  catalogId: string;
  status: string;
  capabilities: readonly string[];
  lastError: string | null;
}

/**
 * Where the first-run ranker stands in `localModels.list`: `ready` once it is installed and validated
 * for reranking, null while it is on its way, and a thrown error when its install failed.
 */
export function firstRunRankerState(
  models: readonly ListedLocalModel[],
  ranker = firstRunModelIds().ranker
): "ready" | null {
  const model = models.find((entry) => entry.catalogId === ranker);
  if (model?.status === "failed") throw new Error(`${ranker} failed: ${model.lastError}`);
  return model?.status === "ready" && model.capabilities.includes("reranking") ? "ready" : null;
}

/**
 * Refuses unless the seed folder holds every pinned file of each model at its declared size (the
 * install verifies the bytes). Without it the app's download would fetch what the seed lacks from
 * the model host: a journey never downloads a model.
 */
export async function assertModelsSeeded(
  seedDir: string,
  catalogIds: readonly string[] = Object.values(firstRunModelIds()),
  check: typeof assertLocalModelSeeded = assertLocalModelSeeded
): Promise<void> {
  for (const catalogId of catalogIds) {
    const entry = findLocalModelCatalogEntry(catalogId);
    if (!entry) throw new Error(`The local model catalog has no entry ${catalogId}`);
    try {
      await check(entry, seedDir);
    } catch (error) {
      if (!(error instanceof LocalModelSeedError)) throw error;
      throw new Error(
        `The seed folder ${seedDir} cannot install ${catalogId} (${error.message}); ` +
          "a journey never downloads a model: seed it first (the first-run harness's seed folder)",
        { cause: error }
      );
    }
  }
}

export interface LaunchOptions {
  run: JourneysRun;
  /** An absolute folder inside the run (`profileDir(run, name)`). */
  userDataDir: string;
  /**
   * The cassette replayed (a folder of `.cache/topics/cassettes/`), or false for none; the run's
   * (`journeysCassette`) when absent. A record run records it instead and refuses any other.
   */
  cassette?: string | false;
  /**
   * The DEV fake remote providers for Ask and explanations (`MEMORA_FAKE_REMOTE`, plan
   * `e2e/support/fake-remote-plan.json`). The app refuses them while the profile's writer is a
   * real remote route and wraps them in the cassette when one is on; see the harness's notes.
   */
  fakeRemote?: boolean;
  /** Chromium's `--lang` (the desktop locale the app reads). */
  locale?: string;
  /** More DEV knobs a spec needs; a forbidden one is refused. */
  env?: Record<string, string>;
  /** How long the first window may take. */
  timeoutMs?: number;
}

export interface MemoraSession {
  electronApp: ElectronApplication;
  page: Page;
  userDataDir: string;
  run: JourneysRun;
  /** Quits through the app's own shutdown (PostgreSQL stops cleanly); idempotent. */
  close(): Promise<void>;
}

export function electronBinary(): string {
  const binary: unknown = createRequire(import.meta.url)("electron");
  if (typeof binary !== "string") throw new Error("The electron package gave no binary path");
  return binary;
}

/**
 * The environment of a launch: the inherited one without `MEMORA_*` knobs, the harness's own
 * (`launchKnobs`, not checked), then the journey's (a forbidden one is refused).
 */
export function journeyEnvironment(
  inherited: Readonly<Record<string, string | undefined>>,
  journey: Record<string, string>,
  harness: Record<string, string> = {}
): Record<string, string> {
  for (const name of Object.keys(journey))
    if (forbiddenKnobs.includes(name)) throw new Error(`A journey never sets ${name}`);
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(inherited)) {
    if (value === undefined) continue;
    if (name.startsWith("MEMORA_") && !keptKnobs.includes(name)) continue;
    if (name === "ELECTRON_RUN_AS_NODE" || name === "ELECTRON_RENDERER_URL") continue;
    environment[name] = value;
  }
  return { ...environment, ...harness, ...journey };
}

/**
 * The knobs a journey launch sets: the profile, the checkout, the IPC trace, the window's mode
 * (`window-mode.ts`), the seed folder, the cassette (replayed, or recorded by a record run, always on
 * the run's copy) and the fake remote.
 */
export function launchKnobs(input: {
  userDataDir: string;
  repoRoot: string;
  seedDir: string;
  /** Background (top-left, below every window, the default) or front (`MEMORA_JOURNEYS_WINDOW`). */
  window: JourneysWindowMode;
  cassette: { mode: "replay" | "record"; dir: string } | null;
  /** A fill pass: a replay's misses on a local model run live (never in a proof). */
  localMissesLive?: boolean;
  /** The fakes start only on a profile inside `<dataRoot>/profiles/`: the run folder. */
  fakeRemote: { plan: string; dataRoot: string } | null;
}): Record<string, string> {
  const knobs: Record<string, string> = {
    MEMORA_USER_DATA_DIR: input.userDataDir,
    MEMORA_WORKSPACE_ROOT: input.repoRoot,
    MEMORA_IPC_TRACE: "1",
    ...windowModeKnobs(input.window),
    MEMORA_LOCAL_MODEL_SEED_DIR: input.seedDir,
    NODE_ENV: "production"
  };
  if (input.cassette) {
    knobs.MEMORA_AI_CASSETTE = input.cassette.mode;
    knobs.MEMORA_AI_CASSETTE_DIR = input.cassette.dir;
    // Link jobs one at a time in admission order (`relations/link-runtime.ts`), in a record and in a
    // replay alike: with the product's coalescing the pairs of a relation-typing call depend on when
    // the link jobs arrive, and one base in three missed every typing call of its import.
    knobs.MEMORA_RELATIONS_DRAIN = "1";
    // Topic naming waits for the tree to settle after an import (`topic-tree/topic-naming.ts`), in a
    // record and in a replay alike: a hierarchical source brings its notes section by section, and
    // J2's naming of its new topic sent the topic's size as it stood (12 in one run, 13 in another).
    // The cost: a new topic stays unnamed until the import settles, where a person sees a name ~30 s
    // after the topic appears.
    knobs.MEMORA_TOPIC_NAMING_DRAIN = "1";
    // A fill pass (MEMORA_JOURNEYS_LOCAL_MISSES=live, the orchestrator's): a replay whose misses on a
    // LOCAL model (the ranker, the embedder) run live and are written to the run's copy, to be added
    // to the cassette by hand. A recorded run and a replay do not rank exactly the same pairs (a
    // record's live calls shift the order of work), and the live call's own delay shifts the replay
    // in turn, so a fill pass is never a proof: the proof is a replay with no miss of any kind.
    if (input.cassette.mode === "replay" && input.localMissesLive)
      knobs.MEMORA_AI_CASSETTE_LOCAL_MISSES = "live";
    // A replay never refreshes catalog headers (`catalog-header-policy.ts`, off under `replay` only):
    // a record must not either, or its library and its later calls differ from the replay's.
    if (input.cassette.mode === "record") knobs.MEMORA_CATALOG_HEADERS = "off";
  }
  if (input.fakeRemote) {
    knobs.MEMORA_FAKE_REMOTE = input.fakeRemote.plan;
    knobs.MEMORA_SOAK_PROFILE = "journeys";
    knobs.MEMORA_SOAK_DATA_ROOT = input.fakeRemote.dataRoot;
  }
  return knobs;
}

/** The run's copy of a cassette (`prepareCassette`), the take of a record run. */
export function runCassetteDir(
  run: Pick<JourneysRun, "scratchDir">,
  name: string = journeysCassette()
): string {
  return join(run.scratchDir, "cassettes", assertCassetteName(name));
}

/**
 * The run's copy of a cassette: an APFS clone of `.cache/topics/cassettes/<name>` made once per run
 * under `<run>/cassettes/`, without the source's `misses/`, so the misses a run leaves are its own
 * and the recorded cassette is never written (a record run appends to this copy only). A record run of a
 * name with no source yet (the first record of `journeys-f6`) starts from an empty copy: the cassette
 * writes its own manifest on the first call it records; a replay of it fails here, naming the folder.
 */
export async function prepareCassette(
  run: Pick<JourneysRun, "repoRoot" | "scratchDir" | "phase">,
  name: string,
  recording: boolean = recordMode()
): Promise<string> {
  const target = runCassetteDir(run, name);
  if (existsSync(target)) return target;
  const source = join(run.repoRoot, ".cache", "topics", "cassettes", name);
  if (resolve(source) === resolve(target))
    throw new Error(`The run's copy of ${name} would be its source`);
  if (!existsSync(join(source, "cassette.json"))) {
    if (!recording)
      throw new Error(
        `No cassette at ${source}: a replay needs a recorded one (record ${name} first, e2e/global-setup.ts)`
      );
    await mkdir(target, { recursive: true });
    return target;
  }
  await cloneProfile(source, target, run.repoRoot, run.phase);
  await rm(join(target, "misses"), { recursive: true, force: true });
  return target;
}

/**
 * The local-model calls a fill pass ran live (misses on the ranker or the embedder, `launchKnobs`):
 * the responses the run's copy of the cassette gained over its source, per task type; none in a plain
 * replay, which writes nothing to its copy but the requests it missed (`misses/`).
 */
export async function localLiveCalls(
  run: Pick<JourneysRun, "repoRoot" | "scratchDir">,
  name: string = journeysCassette()
): Promise<{ total: number; byTask: Record<string, number> }> {
  const source = join(run.repoRoot, ".cache", "topics", "cassettes", assertCassetteName(name));
  const byTask = recordedSince(
    await cassetteResponseCounts(source),
    await cassetteResponseCounts(runCassetteDir(run, name))
  );
  return { total: Object.values(byTask).reduce((sum, count) => sum + count, 0), byTask };
}

/**
 * What a run's cassette missed: the count per task type (no prompt, no output); with `only`, just
 * those miss files (`missesWrittenSince`).
 */
export async function cassetteMisses(
  cassetteDir: string,
  only?: readonly string[]
): Promise<{ total: number; byTask: Record<string, number> }> {
  const folder = join(cassetteDir, "misses");
  const listed = existsSync(folder)
    ? (await readdir(folder)).filter((n) => n.endsWith(".json"))
    : [];
  const names = only ? listed.filter((name) => only.includes(name)) : listed;
  const byTask: Record<string, number> = {};
  for (const name of names) {
    let task = "unknown";
    try {
      const miss = JSON.parse(await readFile(join(folder, name), "utf8")) as { taskType?: unknown };
      if (typeof miss.taskType === "string") task = miss.taskType;
    } catch {
      // Counted as unknown.
    }
    byTask[task] = (byTask[task] ?? 0) + 1;
  }
  return { total: names.length, byTask };
}

/** The miss files of a run's cassette, each with when it was last written (name -> mtime in ms). */
export async function missFileTimes(cassetteDir: string): Promise<Map<string, number>> {
  const folder = join(cassetteDir, "misses");
  const times = new Map<string, number>();
  if (!existsSync(folder)) return times;
  for (const name of await readdir(folder)) {
    if (!name.endsWith(".json")) continue;
    try {
      times.set(name, (await stat(join(folder, name))).mtimeMs);
    } catch {
      // Gone between the listing and the stat: not a miss of this reading.
    }
  }
  return times;
}

/**
 * The miss files written between two readings of `missFileTimes`: a new one, or one written again
 * (the cassette names a miss by its request key, so the same request missed by a later launch
 * rewrites the file an earlier launch left).
 */
export function missesWrittenSince(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>
): string[] {
  return [...after]
    .filter(([name, time]) => before.get(name) !== time)
    .map(([name]) => name)
    .sort();
}

/** `embedding 1, structured-output 2`: counts per task type, by name. */
export function formatByTask(byTask: Readonly<Record<string, number>>): string {
  return Object.entries(byTask)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([task, count]) => `${task} ${count}`)
    .join(", ");
}

/**
 * Why a launch fails for the cassette misses it left, or null when it left none. Every miss counts,
 * not only those a journey's own checks read: a call the cassette does not hold failed in the app,
 * and what the journey saw after it is not what a person sees.
 */
export function launchMissFailure(
  profile: string,
  misses: { total: number; byTask: Record<string, number> }
): string | null {
  if (misses.total === 0) return null;
  return (
    `The ${profile} launch missed ${misses.total} cassette calls (${formatByTask(misses.byTask)}): ` +
    "the cassette does not hold them; record them (the record run of support/record.ts)"
  );
}

/**
 * Fails the running test softly with `message`, so it never hides the error a journey's own body
 * threw before its launch closed; outside a test (the global setup, which checks BASE-J's misses
 * itself) the message is printed.
 */
function reportLaunchMisses(message: string): void {
  try {
    test.info();
  } catch {
    console.log(`journeys: ${message}`);
    return;
  }
  expect.soft(false, message).toBe(true);
}

/** The plan of the fake remote providers a journey may start (zero faults, fixed latency). */
/**
 * BASE-J's signed-in Codex writer (a stub credential) from the run's `base-j.json`: the one real
 * configuration the DEV fake remote's "no real provider is reachable" check is told to admit
 * (`MEMORA_JOURNEYS_ADMIT_WRITER`). A journey that uses the fake remote runs on a clone of BASE-J with
 * `cassette: false`, `fakeRemote: true` and `env: { MEMORA_JOURNEYS_ADMIT_WRITER: <this> }`.
 */
export async function journeysWriterConfigId(scratchDir: string): Promise<string> {
  const record = JSON.parse(await readFile(join(scratchDir, "base-j.json"), "utf8")) as {
    writer?: { providerConfigId?: string };
  };
  const id = record.writer?.providerConfigId;
  if (!id) throw new Error("base-j.json names no writer configuration");
  return id;
}

export const fakeRemotePlan = join("e2e", "support", "fake-remote-plan.json");

/** The writer the cassette was recorded with (its `firstrun-record.json`): a replay must use the same model. */
export async function recordedWriterModel(
  run: Pick<JourneysRun, "repoRoot">,
  name: string = journeysCassette()
): Promise<string> {
  const path = join(
    run.repoRoot,
    ".cache",
    "topics",
    "cassettes",
    assertCassetteName(name),
    "firstrun-record.json"
  );
  const record = JSON.parse(await readFile(path, "utf8")) as {
    writer?: { kind?: string; modelId?: string };
  };
  if (record.writer?.kind !== "codex" || !record.writer.modelId)
    throw new Error(`${name} was not recorded with a Codex writer`);
  return record.writer.modelId;
}

/** How long `reportPlacement` waits for the window to be shown (its ready-to-show). */
const shownWithinMs = 15_000;

/** Where the window stands once shown: main's view of it and the page's. */
async function readPlacement(electronApp: ElectronApplication, page: Page) {
  const deadline = Date.now() + shownWithinMs;
  for (;;) {
    const native = await electronApp.evaluate(({ app, BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (!window) return null;
      const { x, y } = screen.getPrimaryDisplay().workArea;
      return {
        bounds: window.getBounds(),
        workArea: { x, y },
        visible: window.isVisible(),
        focused: window.isFocused(),
        levelChanged: window.isAlwaysOnTop(),
        dockVisible: app.dock ? app.dock.isVisible() : null
      };
    });
    if (native && (native.visible || Date.now() >= deadline)) {
      const inPage = await page.evaluate(() => ({
        pageHasFocus: document.hasFocus(),
        visibility: document.visibilityState as string
      }));
      return { ...native, ...inPage } satisfies WindowPlacement;
    }
    if (Date.now() >= deadline) return null;
    await new Promise((done) => setTimeout(done, 200));
  }
}

/**
 * Logs (and, inside a test, annotates) where the launched window stands: `journeys: <profile> window
 * background: bounds 0,30 1600x1200 (work area origin 0,30), level normal-1, focused false, ...`. A
 * background window out of place is named (`window placement`), never a failure: the journey's own
 * checks do not depend on it. Page focus is Playwright's emulation (`Emulation.setFocusEmulationEnabled`,
 * on for every Electron page), so `document.hasFocus()` is true although the window is never key.
 */
async function reportPlacement(
  electronApp: ElectronApplication,
  page: Page,
  profile: string,
  mode: JourneysWindowMode
): Promise<void> {
  const placement = await readPlacement(electronApp, page).catch(() => null);
  const line = placement
    ? describePlacement(mode, placement)
    : `window ${mode}: not shown within ${shownWithinMs / 1000} s`;
  const problems = placement ? placementProblems(mode, placement, process.platform) : [];
  console.log(`journeys: ${profile} ${line}`);
  if (problems.length > 0)
    console.log(`journeys: ${profile} window placement: ${problems.join("; ")}`);
  try {
    test.info().annotations.push({ type: "window", description: `${profile} ${line}` });
    if (problems.length > 0)
      test.info().annotations.push({
        type: "window placement",
        description: `${profile} ${problems.join("; ")}`
      });
  } catch {
    // Outside a test (the global setup): the log line is the record.
  }
}

export async function launchMemora(options: LaunchOptions): Promise<MemoraSession> {
  const { run } = options;
  const userDataDir = await assertJourneysScratchPath(options.userDataDir, run.repoRoot, run.phase);
  const main = join(run.repoRoot, builtMain);
  if (!existsSync(main))
    throw new Error(`${builtMain} is missing: run npm run build -w @app/desktop first`);
  const recording = recordMode();
  const selected = journeysCassette();
  const cassette = options.cassette ?? selected;
  const profile = basename(userDataDir);
  if (recording) {
    const refusal = recordLaunchRefusal({
      profile,
      cassette,
      selected,
      fakeRemote: Boolean(options.fakeRemote)
    });
    if (refusal) throw new Error(refusal);
  }
  // A record run's credential was checked by global setup; its values are hidden from the app log.
  const recordRun = recording ? await loadRecordRun(run.repoRoot) : null;
  // A record run's live-token cap (TCAP2, `record-cap.ts`) is checked between launches, from the launches recorded so
  // far: a launch past the cap in force is not made, and neither is any later one of the run.
  if (recordRun?.plan.cap) {
    const { stop } = await checkRecordCap({
      scratchDir: run.scratchDir,
      plan: recordRun.plan.cap,
      profile
    });
    if (stop) {
      const message = capStopMessage(stop, runCassetteDir(run, recordRun.plan.cassette));
      console.error(`journeys record cap: ${message}`);
      throw new Error(message);
    }
  }
  const cassetteDir = cassette === false ? null : await prepareCassette(run, cassette);
  const windowMode = journeysWindowMode(process.env);
  const journey = launchKnobs({
    userDataDir,
    repoRoot: run.repoRoot,
    seedDir: modelSeedDir(run),
    window: windowMode,
    cassette: cassetteDir ? { mode: recording ? "record" : "replay", dir: cassetteDir } : null,
    localMissesLive: process.env.MEMORA_JOURNEYS_LOCAL_MISSES?.trim() === "live",
    fakeRemote: options.fakeRemote ? { plan: fakeRemotePlan, dataRoot: run.scratchDir } : null
  });
  const env = journeyEnvironment(process.env, options.env ?? {}, journey);
  // What the app prints (its database status and errors go to the console) is kept beside the run's
  // evidence, `<evidence>/<profile name>/app.log`, redacted line by line. The listeners are attached
  // the moment the launch resolves: a line printed before that is not in the file.
  const logPath = join(run.evidenceDir, profile, "app.log");
  // A record run reads what this launch adds to its take, its audit and its log (`record-summary.ts`).
  const take =
    recording && cassetteDir
      ? await startLaunchRecord({ scratchDir: run.scratchDir, profile, cassetteDir, logPath })
      : null;
  const appLog = await createAppLogSink(logPath, credentialLiterals(recordRun?.credential ?? null));
  // A replay launch fails on any cassette miss it leaves (`launchMissFailure`), read once it closed.
  const missesAtLaunch = cassetteDir && !recording ? await missFileTimes(cassetteDir) : null;
  const checkMisses = async () => {
    if (!cassetteDir || !missesAtLaunch) return;
    try {
      const written = missesWrittenSince(missesAtLaunch, await missFileTimes(cassetteDir));
      const failure = launchMissFailure(profile, await cassetteMisses(cassetteDir, written));
      if (failure) reportLaunchMisses(failure);
    } catch (error) {
      reportLaunchMisses(
        `The ${profile} launch's cassette misses could not be read (${error instanceof Error ? error.message : "unknown"})`
      );
    }
  };
  let electronApp: ElectronApplication;
  try {
    electronApp = await _electron.launch({
      executablePath: electronBinary(),
      args: [main, `--lang=${options.locale ?? defaultLocale}`],
      cwd: run.repoRoot,
      env,
      timeout: options.timeoutMs ?? 120_000
    });
  } catch (error) {
    await appLog.end();
    await take?.finish();
    await checkMisses();
    throw error;
  }
  const child = electronApp.process();
  pipeToLog({ stdout: child.stdout, stderr: child.stderr }, appLog);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      if (child.exitCode !== null || child.signalCode !== null) return;
      await take?.readAudit(userDataDir);
      // `app.quit()` runs the app's graceful shutdown (services, local runtimes, PostgreSQL).
      const exited = new Promise<void>((done) => child.once("exit", () => done()));
      await electronApp.evaluate(({ app }) => app.quit()).catch(() => undefined);
      const timer = new Promise<"timeout">((done) => setTimeout(() => done("timeout"), 90_000));
      if ((await Promise.race([exited, timer])) === "timeout") await electronApp.close();
    } finally {
      await appLog.end();
      await take?.finish();
      await checkMisses();
    }
  };
  try {
    const page = await electronApp.firstWindow({ timeout: options.timeoutMs ?? 120_000 });
    await page.waitForLoadState("domcontentloaded");
    await reportPlacement(electronApp, page, profile, windowMode);
    return { electronApp, page, userDataDir, run, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Clones BASE-J (`<run>/profiles/base`) into `<run>/profiles/<name>` and launches it. */
export async function openClone(
  run: JourneysRun,
  name: string,
  options: Omit<LaunchOptions, "run" | "userDataDir"> = {}
): Promise<MemoraSession> {
  const userDataDir = await cloneProfile(
    profileDir(run, "base"),
    profileDir(run, name),
    run.repoRoot,
    run.phase
  );
  return launchMemora({ ...options, run, userDataDir });
}

export type Theme = "light" | "dark";

/**
 * How long `setTheme` waits for the page to be drawn in the theme asked for. A page whose theme setting
 * is not "system" never moves: the wait ends here and the scan records the mismatch (`themeMismatch`).
 */
export const themeDrawnWithinMs = 2_000;

/** Where a theme switch ended: the theme the page is drawn in and whether its colours were still. */
export interface ThemeSwitch extends StillOutcome {
  drawn: Theme;
}

/**
 * Switches the window's theme: the colour scheme is emulated on the page and the native theme follows.
 * `nativeTheme.themeSource` alone is not enough: a window shown inactive (or covered by another app)
 * keeps `prefers-color-scheme: light` in the renderer although `nativeTheme.shouldUseDarkColors` is
 * true, so a "dark" capture would be a light page.
 *
 * The media query flips at once, but the page's colours move only when the renderer has followed it:
 * the app moves the root's theme class in a React effect after the query's change event
 * (`useResolvedTheme`, renderer `lib/theme.ts`), and the controls' 120 ms colour transitions start on
 * the style update after that. So the switch waits three times, each bounded:
 * 1. for the drawn theme (`readDrawnTheme`, at most `drawnWithinMs`), so the transitions have begun;
 * 2. for every finite transition or animation running then to end (`settleAnimations`, 2 s), whatever
 *    it moves: a chevron mid-rotation or a switch thumb mid-slide is not a picture of a state;
 * 3. for still colours (`waitForStillColours`): a quiet window that catches a colour transition
 *    starting late, never a guessed delay. It counts only what can move a colour, so a progress bar
 *    restarting its width on every tick costs at most step 2's bound and writes no false "colours
 *    still moving".
 * The result says where the first and the last ended.
 */
export async function setTheme(
  session: Pick<MemoraSession, "electronApp" | "page">,
  theme: Theme,
  options: { drawnWithinMs?: number } = {}
): Promise<ThemeSwitch> {
  await session.electronApp.evaluate(({ nativeTheme }, source) => {
    nativeTheme.themeSource = source;
  }, theme);
  await session.page.emulateMedia({ colorScheme: theme });
  await session.page.waitForFunction(
    (dark) => window.matchMedia("(prefers-color-scheme: dark)").matches === dark,
    theme === "dark",
    { polling: 100 }
  );
  const drawn = await waitForDrawnTheme(
    session.page,
    theme,
    options.drawnWithinMs ?? themeDrawnWithinMs,
    16
  );
  await settleAnimations(session.page);
  return { drawn, ...(await waitForStillColours(session.page)) };
}

/**
 * Makes the app's own theme follow the window's colour scheme ("system"), so that `setTheme` decides
 * the theme each scan is drawn in. The app's default is dark (Q39), whose root class no colour-scheme
 * switch moves: a journey that scans both themes calls this once, explicitly, before its first step,
 * and so never depends on the default or on what the profile stored. Then it proves both switches
 * reach the page.
 *
 * The renderer follows a change made outside it only once it has loaded its settings
 * (`useFollowSavedSettings` is enabled then): a change announced before that is dropped, and saving
 * "system" again announces nothing, since no value moved. So when the page has not followed within
 * `askAgainMs`, the theme is stored as the scheme asked for and then as "system" again: two real
 * changes, each drawn in the wanted theme, until it follows or `timeoutMs` runs out.
 */
export async function followSystemTheme(
  session: Pick<MemoraSession, "electronApp" | "page">,
  timeoutMs = 15_000,
  askAgainMs = 3_000
) {
  await invokeApp(session.page, "settings.updateApp", { themeMode: "system" });
  for (const theme of ["light", "dark"] as const) {
    const deadline = Date.now() + timeoutMs;
    const slice = () => Math.max(0, Math.min(askAgainMs, deadline - Date.now()));
    let { drawn } = await setTheme(session, theme, { drawnWithinMs: slice() });
    while (drawn !== theme && Date.now() < deadline) {
      await invokeApp(session.page, "settings.updateApp", { themeMode: theme });
      await invokeApp(session.page, "settings.updateApp", { themeMode: "system" });
      drawn = await waitForDrawnTheme(session.page, theme, slice());
    }
    if (drawn !== theme)
      throw new Error(`The app did not follow the colour scheme to ${theme}: it is drawn ${drawn}`);
  }
}

/** Polls the theme the page is drawn in until it is `wanted` or the time is up; returns the last. */
async function waitForDrawnTheme(
  page: Page,
  wanted: Theme,
  timeoutMs: number,
  pollMs = 100
): Promise<Theme> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const drawn = await page.evaluate(readDrawnTheme);
    if (drawn === wanted || Date.now() >= deadline) return drawn;
    await new Promise((done) => setTimeout(done, pollMs));
  }
}

/** Sets the window's content size (the minimum width is 960 px). */
export async function setContentSize(session: MemoraSession, width: number, height = 900) {
  await session.electronApp.evaluate(
    ({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height);
    },
    { width, height }
  );
  await session.page.waitForFunction((wanted) => window.innerWidth === wanted, width);
}

export interface StepRecord {
  step: string;
  screenshots: string[];
  contrast: Record<
    Theme,
    Pick<ContrastResult, "checked" | "failures" | "unverifiable" | "skipped" | "drawnTheme">
  >;
  /**
   * Only when a theme's colours were still moving at the wait's deadline (`setTheme`), a sentence per
   * such theme: its screenshot may show a colour between two states. The scan settles again and lists
   * a colour still in transition as unverifiable.
   */
  unsettled?: Partial<Record<Theme, string>>;
}

/**
 * One journey step's evidence: a screenshot in light and in dark
 * (`.cache/<phase>/journeys/<run>/<spec>/<nn>-<step>-<theme>.png`) and the contrast scan of each, written
 * next to them as JSON. Returns the record; the caller asserts on `stepFailures(record)`.
 */
export async function captureStep(
  session: MemoraSession,
  spec: string,
  /** The step's place in the journey: a number ("05"), or a label for a step added after one ("05b"). */
  index: number | string,
  step: string,
  themes: readonly Theme[] = ["light", "dark"]
): Promise<StepRecord> {
  const folder = join(session.run.evidenceDir, spec);
  await mkdir(folder, { recursive: true });
  const place = typeof index === "number" ? String(index).padStart(2, "0") : index;
  const base = `${place}-${step.replace(/[^a-z0-9-]+/giu, "-")}`;
  const record: StepRecord = {
    step,
    screenshots: [],
    contrast: {} as StepRecord["contrast"]
  };
  for (const theme of themes) {
    // setTheme waits for the drawn theme and for still colours before the screenshot and the scan.
    const settled = await setTheme(session, theme);
    if (!settled.still) (record.unsettled ??= {})[theme] = unsettledSentence(settled);
    const path = join(folder, `${base}-${theme}.png`);
    await session.page.screenshot({ path });
    record.screenshots.push(path);
    record.contrast[theme] = await scanContrast(session.page);
  }
  await writeFile(join(folder, `${base}.json`), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

/** What `StepRecord.unsettled` says of a theme whose wait for still colours reached its deadline. */
export function unsettledSentence(outcome: Pick<StillOutcome, "running" | "waitedMs">): string {
  const waited = Math.round(outcome.waitedMs);
  return outcome.running > 0
    ? `colours still moving after ${waited} ms (${outcome.running} finite transitions or animations running)`
    : `the last colours were not painted yet after ${waited} ms (a transition ended at the deadline and no frame was drawn since)`;
}

/**
 * The deadline hits of one captured step, each named `<step> <theme>: ...` like `stepFailures`. They
 * are not X12 failures (the gate is the scan's); the journeys and the live-screens report show them.
 */
export function unsettledNotes(record: Pick<StepRecord, "step" | "unsettled">): string[] {
  return (["light", "dark"] as const).flatMap((theme) => {
    const sentence = record.unsettled?.[theme];
    return sentence === undefined ? [] : [`${record.step} ${theme}: ${sentence}`];
  });
}

/**
 * The X12 failures of one captured step, each named `<step> <theme>: ...`: a scan drawn in another
 * theme than it was asked for (a "light" scan of a page that stayed dark proves nothing about light),
 * then every contrast finding of that theme. Every consumer of `captureStep` asserts on this list.
 */
export function stepFailures(record: Pick<StepRecord, "step" | "contrast">): string[] {
  const failures: string[] = [];
  for (const theme of ["light", "dark"] as const) {
    const scan = record.contrast[theme];
    if (!scan) continue;
    const mismatch = themeMismatch(theme, scan.drawnTheme);
    if (mismatch) failures.push(`${record.step} ${theme}: ${mismatch}`);
    for (const failure of scan.failures)
      failures.push(
        `${record.step} ${theme}: "${failure.text}" ${failure.ratio}:1 < ${failure.required}:1`
      );
  }
  return failures;
}

/**
 * Calls `window.app.<path>(...args)` in the page, as the renderer would (arguments and answer are
 * structured-cloned). The harness drives setup steps this way; a journey's own steps use gestures.
 */
export async function invokeApp<T = unknown>(
  page: Page,
  path: string,
  ...args: unknown[]
): Promise<T> {
  return (await page.evaluate(
    async ({ path: wanted, args: values }) => {
      let owner: unknown = undefined;
      let target: unknown = (window as unknown as { app?: unknown }).app;
      for (const part of wanted.split(".")) {
        owner = target;
        target = (target as Record<string, unknown> | undefined)?.[part];
      }
      if (typeof target !== "function") throw new Error(`window.app.${wanted} is not a function`);
      return (target as (...input: unknown[]) => unknown).apply(owner, values);
    },
    { path, args }
  )) as T;
}

/** Waits for the preload's `window.app` and for the database to be ready. */
export async function waitForDatabase(page: Page, timeoutMs: number): Promise<void> {
  await page.waitForFunction(
    () => typeof (window as unknown as { app?: unknown }).app === "object",
    null,
    {
      timeout: timeoutMs
    }
  );
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = await invokeApp<{ state: string; error?: string }>(page, "database.getStatus");
    if (status.state === "ready") return;
    if (status.state === "failed")
      // `error` is the product's own redacted text (`redactError`); the harness redacts it again.
      throw new Error(
        `The profile's database failed to start${
          status.error ? `: ${redactSecrets(status.error).slice(0, 600)}` : ""
        }`
      );
    if (Date.now() >= deadline)
      throw new Error(`The database was not ready within ${timeoutMs / 1000} s`);
    await new Promise((done) => setTimeout(done, 1_000));
  }
}

/** The default processing plan of `fileImportInputSchema` (a structure review sends it back). */
const defaultProcessingPlan = {
  preset: "full_knowledge",
  requestedStages: [],
  scope: "source_only",
  targetSourceItemIds: [],
  forceRegeneration: false,
  previousArtifactPolicy: "reuse_valid"
};

/** A golden source's file and the descriptor a person would have filled in. */
export async function goldenSource(repoRoot: string, key: string) {
  const manifest = JSON.parse(
    await readFile(join(repoRoot, "scripts", "golden", "manifest.json"), "utf8")
  ) as {
    sources: {
      key: string;
      import?: string;
      format: string;
      title: string;
      language: string;
      descriptor: object;
    }[];
  };
  const entry = manifest.sources.find((source) => source.key === key);
  if (!entry || entry.import !== "file") throw new Error(`${key} is not a golden file source`);
  const extension = { pdf: ".pdf", html: ".html", markdown: ".md", text: ".txt" }[entry.format];
  const path = join(repoRoot, ".cache", "golden", "sources", `${key}${extension ?? ""}`);
  if (!existsSync(path))
    throw new Error(`The golden source ${key} is not in .cache/golden/sources`);
  return {
    path,
    descriptor: { ...entry.descriptor, title: entry.title, language: entry.language }
  };
}

/**
 * Imports a golden file source with the default plan, as a person would: the stubbed picker answers
 * its file; a structure review is confirmed as detected.
 */
export async function importGoldenSource(session: MemoraSession, key: string): Promise<void> {
  const source = await goldenSource(session.run.repoRoot, key);
  await stubOpenDialog(session.electronApp, [source.path]);
  const result = await invokeApp<{
    duplicate?: unknown;
    requiresStructureReview?: boolean;
    structureId?: string | null;
  } | null>(session.page, "ingestion.importFile", { descriptor: source.descriptor });
  if (!result) throw new Error(`The stubbed dialog did not return ${key}`);
  if (result.duplicate) throw new Error(`${key} is already in the library`);
  if (result.requiresStructureReview && result.structureId) {
    const structure = await invokeApp<{ id: string; divisions: Record<string, unknown>[] }>(
      session.page,
      "ingestion.getStructure",
      result.structureId
    );
    const fields = [
      "id",
      "parentId",
      "kind",
      "title",
      "level",
      "position",
      "startSelector",
      "endSelector",
      "startPage",
      "endPage",
      "markdownStart",
      "markdownEnd",
      "confidence",
      "evidence",
      "reviewStatus",
      "isProcessable",
      "metadata"
    ];
    const divisions = structure.divisions.map((division) =>
      Object.fromEntries(
        fields
          .filter((field) => division[field] !== undefined)
          .map((field) => [field, division[field]])
      )
    );
    await invokeApp(session.page, "ingestion.confirmStructure", {
      structureId: structure.id,
      divisions,
      plan: defaultProcessingPlan
    });
  }
}
