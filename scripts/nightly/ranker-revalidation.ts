// The no-app re-validation of a run base's ranker (T194c; exit-runs.md 7 duty 1, C8). When a base's
// MLX ranker is validated on another helper build than the provisioned one, provisioning runs the
// PRODUCT'S OWN validation of that ranker on the provisioned helper against the base's clone: the
// main process's `AiService.testLocalModel` (apps/desktop/src/main/services/ai-service.ts:3042),
// which for a ranker is `executeRankerValidation` (ai-service.ts:3204-3381: artifact against the
// catalog pins, the smoke test, the 64-pair parity run against the install's stored baseline, the
// `decideValidation` record and its audit rows). Nothing of the validation is written here: the
// service is constructed outside Electron the way the product's own proofs do it
// (`verify-ai-ranker.ts:175`, `verify-embedding-stage.ts:110`, with `installElectronStub`), and the
// choice of what to re-validate mirrors the app's startup re-validation
// (`LocalModelService.revalidateRankers`, local-model-service.ts:164-202).
//
// What differs from the app, and why it does not change the stored result:
// - the row's `managed_path` points, for the validation only, at the worktree's `.cache/models` copy
//   of the catalog entry (its seed folder, `localModelSeedDirectories`), and is written back after:
//   the artifact check verifies every pinned file's size and sha256 there (ranker-validation.ts:
//   59-91), and the stored `artifactSha256` is the catalog manifest's, whatever the folder;
// - the prompt pin is installed from the base's active prompt rows the way `PromptService.initialize`
//   does (prompt-service.ts:88-92) without its `publish` write;
// - no monitoring capture is written (the app's `MonitoringService`; not part of the validation);
// - the catalog sync that follows the app's model test (local-model-service.ts:379-385) is not run:
//   it re-derives the `reranking` capability from the stored validation, which a passing
//   re-validation leaves as it was (`exposedCapabilities(entry, validation !== null)`);
// - a failed or cancelled validation leaves the base's row as it was (the app deletes the
//   validation, ai-service.ts:3356-3363): the base is refused instead.
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, fsyncSync, openSync, writeSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  decideValidationForCatalogEntry,
  decideValidationParityFailed,
  findLocalModelCatalogEntry,
  isRankerCatalogEntry,
  localModelSeedDirectories,
  rankerParityBaselineApplies,
  type DecideValidation
} from "@app/ai";
import { createLocalModelRepository, createPromptRepository, type PgPool } from "@app/db";
import { PromptRevisionSchema } from "@app/domain";

import { lockLine } from "../../e2e/support/slots.ts";
import { parsePsRows, realIsAlive } from "./host.ts";
import { releaseLine } from "./lock.ts";
import { ProvisionError } from "./provision-error.ts";

/** The product's name for an MLX helper build (`mlxHelperBuild`, packages/ai local-ranker-adapters.ts:679): what a validation stores. */
export const mlxHelperBuildPrefix = "memora-mlx-helper@sha256:";
/** The product's name for the GGUF runtime's build (`NodeLlamaRankingRuntime.runtimeBuild`, same file:507-512). */
export const ggufRuntimeBuildPrefix = "node-llama-cpp@";

/** `runtimeBuild` as the product writes it for the helper whose executable has this sha256. */
export function mlxHelperBuildName(helperSha256: string): string {
  return `${mlxHelperBuildPrefix}${helperSha256}`;
}

/** A base's `local_models` row as the rule reads it (`createLocalModelRepository(...).listModels()`). */
export interface StoredRanker {
  id: string;
  catalogId: string;
  status: string;
  managedPath: string | null;
  lastError: string | null;
  /** The row's whole metadata as stored: a restore writes it back. */
  metadata: Record<string, unknown>;
}

/**
 * What a stored validation's parity check says (ranker-parity.ts:176-191, ranker-validation.ts:413-417):
 * `unchecked` when it holds none (a validation from before the check); `baseline` when no earlier
 * baseline applied and the run's own scores became the install's baseline (ranker-parity.ts:216-233:
 * distance 0, nothing compared); `passed` when it was compared with an earlier baseline (a
 * calibration's or an earlier validation's) within the tolerance; `failed` beyond it (uncalibrated).
 *
 * For a validation this provisioning ran, `previous` is the one it replaced, and the class follows
 * the app's own choice of baseline exactly (`parityBaseline`, ai-service.ts:3389-3409: the earlier
 * validation's baseline when it applies; the app passes no calibration baseline, index.ts:545). For
 * a stored one alone it is read from the record: a baseline measured on the validation's own build
 * with the validation's own scores is that run's (an exact repeat of an earlier baseline would read
 * the same; only the re-run case can tell them apart).
 */
export type RankerParityClass = "unchecked" | "baseline" | "passed" | "failed";

export function parityClassOf(
  validation: DecideValidation,
  previous?: DecideValidation | null
): RankerParityClass {
  const parity = validation.parity;
  if (parity === undefined) return "unchecked";
  if (!parity.passed) return "failed";
  if (previous !== undefined)
    return rankerParityBaselineApplies(previous?.parity?.baseline, validation.runtime)
      ? "passed"
      : "baseline";
  const own =
    parity.baseline.source === "validation" &&
    parity.baseline.runtimeBuild === validation.runtimeBuild &&
    parity.baseline.scores.length === parity.scores.length &&
    parity.baseline.scores.every((score, index) => score === parity.scores[index]);
  return own ? "baseline" : "passed";
}

/** The ranker of a base, as the provisioning record keeps it (`BasePreparation.ranker`). */
export interface RankerPreparation {
  catalogId: string;
  /** The product's build name its validation names after provisioning: `mlxHelperBuildName(helper.sha256)`. */
  runtimeBuild: string;
  /** The build its validation named when provisioning found it. */
  runtimeBuildBefore: string;
  /** True when this provisioning ran the product's validation on the provisioned helper. */
  revalidated: boolean;
  /** The parity class of the validation stored after provisioning (never `failed`: that refuses). */
  parity: Exclude<RankerParityClass, "failed">;
  /** The parity pairs this provisioning scored (null when it did not re-validate). */
  pairs: number | null;
  /** The product validation's wall time in ms (null when it did not re-validate). */
  durationMs: number | null;
  /** The model folder the re-validation read (null when it did not re-validate). */
  modelPath: string | null;
}

export interface RankerJudgement {
  /** The one ranker of the base validated on an MLX helper. */
  ranker: StoredRanker;
  validation: DecideValidation;
  /** Its validation names the provisioned helper; otherwise the product's validation runs again. */
  current: boolean;
}

const shortBuild = (build: string | null) =>
  build === null
    ? "no build"
    : build.startsWith(mlxHelperBuildPrefix)
      ? `helper ${build.slice(mlxHelperBuildPrefix.length, mlxHelperBuildPrefix.length + 12)}`
      : build.slice(0, 60);

/**
 * C8's base rule on what a base holds (refresh 2026-11-20), before and after a re-validation: the
 * base holds exactly one ranker validated on an MLX helper, its validation is one the product reads
 * for its catalog entry (`decideValidationForCatalogEntry`: runtime, revision, artifact), and its
 * parity did not fail. It is `current` when it names the provisioned helper; otherwise it must be a
 * ranker the app's startup re-validation would re-run (status ready with a managed path,
 * local-model-service.ts:174). Refused, fail closed: no validated ranker; a validation of any other
 * build shape or none; a validation bound to the GGUF runtime (`node-llama-cpp@…`), whose build this
 * rule does not check (it is known only by loading the llama.cpp runtime, e2e/support/base-ranker.ts
 * `restampPreflight`), so it is never let through unchecked; two rankers on helpers.
 */
export function judgeRankers(
  base: string,
  rows: readonly StoredRanker[],
  helperBuild: string
): RankerJudgement {
  const validated = rows.filter((row) => Object.hasOwn(row.metadata, "decideValidation"));
  if (validated.length === 0)
    throw new ProvisionError(
      `${base}: no validated ranker in the base (local_models.metadata.decideValidation); set rankerRevalidation false for it in plan.json, or install and validate the ranker on the base first`
    );
  const buildOf = (row: StoredRanker): string | null => {
    const value = (row.metadata.decideValidation as { runtimeBuild?: unknown } | null)
      ?.runtimeBuild;
    return typeof value === "string" ? value : null;
  };
  const gguf = validated.filter((row) => buildOf(row)?.startsWith(ggufRuntimeBuildPrefix));
  if (gguf.length > 0)
    throw new ProvisionError(
      `${base}: ranker ${gguf.map((row) => `${row.catalogId} validated on ${shortBuild(buildOf(row))}`).join(", ")}: a validation bound to the GGUF runtime is refused, because this rule does not check the GGUF runtime's build (it is known only by loading llama.cpp); it is never let through unchecked`
    );
  const unknown = validated.filter((row) => !buildOf(row)?.startsWith(mlxHelperBuildPrefix));
  if (unknown.length > 0)
    throw new ProvisionError(
      `${base}: ranker ${unknown.map((row) => `${row.catalogId} validated on ${shortBuild(buildOf(row))}`).join(", ")}: not a build name this rule knows (an MLX helper)`
    );
  if (validated.length > 1)
    throw new ProvisionError(
      `${base}: rankers ${validated.map((row) => row.catalogId).join(", ")} are each validated on a helper; the provisioning record keeps one ranker per base`
    );
  const ranker = validated[0]!;
  const entry = findLocalModelCatalogEntry(ranker.catalogId);
  if (!entry || !isRankerCatalogEntry(entry))
    throw new ProvisionError(
      `${base}: ${ranker.catalogId} holds a ranker validation but is not a ranker of the local model catalog`
    );
  const validation = decideValidationForCatalogEntry(ranker.metadata.decideValidation, entry);
  if (validation === null)
    throw new ProvisionError(
      `${base}: ${ranker.catalogId}'s stored validation is not one the product reads for its catalog entry (another runtime, revision or artifact, or a malformed record): the rule cannot judge it`
    );
  const current = validation.runtimeBuild === helperBuild;
  if (current && decideValidationParityFailed(ranker.metadata.decideValidation))
    throw new ProvisionError(
      `${base}: ${ranker.catalogId}'s validation on the provisioned helper reads parity failed (maxDelta ${validation.parity?.maxDelta.toFixed(3) ?? "?"} > ${validation.parity?.tolerance ?? "?"}): the ranker is uncalibrated`
    );
  if (!current && (ranker.status !== "ready" || ranker.managedPath === null))
    throw new ProvisionError(
      `${base}: ${ranker.catalogId} is validated on ${shortBuild(validation.runtimeBuild)}, not the provisioned ${shortBuild(helperBuild)}, and cannot be re-validated: status ${ranker.status}${ranker.managedPath === null ? ", no managed path" : ""} (the app re-validates only a ready install)`
    );
  return { ranker, validation, current };
}

/** What the re-validation needs from the machine; the real one is `realRevalidationRuntime`, tests pass a fake. */
export interface RevalidationRuntime {
  /** The base's `local_models` rows (`createLocalModelRepository(pool).listModels()`). */
  readRankers(): Promise<StoredRanker[]>;
  /** Takes the machine lock (`LOCAL_MODEL_BUSY` of the main checkout); throws when it is held. Returns its release. */
  takeLock(): Promise<() => Promise<unknown>>;
  /** Points the row at the worktree's model folder for the validation; returns the folder. */
  pointAtModels(ranker: StoredRanker): Promise<string>;
  /** The product's validation of the ranker on the provisioned helper (`AiService.testLocalModel`). */
  validate(ranker: StoredRanker): Promise<void>;
  /** Ends every helper process the validation started; returns the pids still alive after its bound. */
  endHelpers(): Promise<number[]>;
  /** Writes the row back as it was: its managed path only, or also its metadata and last error. */
  restore(ranker: StoredRanker, fields: "path" | "all"): Promise<void>;
  /** Installs the signal guard of the validation (SIGINT, SIGTERM, SIGHUP); returns its removal. */
  guardSignals(onSignal: (signal: string) => void): () => void;
  now(): number;
  log(message: string): void;
}

const messageOf = (error: unknown) => {
  if (!(error instanceof Error)) return String(error);
  const detail = (error as { detail?: unknown }).detail;
  return `${error.message}${typeof detail === "string" && detail !== "" ? ` (${detail.slice(0, 300)})` : ""}`;
};

/**
 * The re-validation of one base (`ProvisionPorts.revalidateRanker`): judges the stored rows; a
 * ranker already validated on the provisioned helper is not re-run; otherwise, under the machine
 * lock and a signal guard, it points the row at the worktree's model folder, runs the product's
 * validation, reads the rows again and judges them (the validation must now name the provisioned
 * helper, its parity not failed). On every path the helper processes are ended, the row's managed
 * path is written back (and, on a failure, a cancel or a helper left alive, the whole row), the guard
 * removed and the lock released, in that order; then a failure refuses the base.
 */
export async function revalidateBaseRanker(
  base: string,
  helperSha256: string,
  runtime: RevalidationRuntime
): Promise<RankerPreparation> {
  const helperBuild = mlxHelperBuildName(helperSha256);
  const before = judgeRankers(base, await runtime.readRankers(), helperBuild);
  const parityBefore = parityClassOf(before.validation);
  if (before.current) {
    runtime.log(
      `${base}: ${before.ranker.catalogId} is validated on the provisioned helper already (parity ${parityBefore}): not re-run`
    );
    return {
      catalogId: before.ranker.catalogId,
      runtimeBuild: before.validation.runtimeBuild,
      runtimeBuildBefore: before.validation.runtimeBuild,
      revalidated: false,
      parity: parityBefore as Exclude<RankerParityClass, "failed">,
      pairs: null,
      durationMs: null,
      modelPath: null
    };
  }
  const row = before.ranker;
  runtime.log(
    `${base}: ${row.catalogId} is validated on ${shortBuild(before.validation.runtimeBuild)}, not the provisioned ${shortBuild(helperBuild)}: the product's validation runs on the provisioned helper`
  );
  const release = await runtime.takeLock();
  let signal: string | null = null;
  let unguard: () => void = () => undefined;
  let failure: unknown = null;
  let outcome: RankerPreparation | null = null;
  let pointed = false;
  try {
    unguard = runtime.guardSignals((received) => {
      if (signal !== null) return;
      signal = received;
      runtime.log(`${base}: ${received}: ending the ranker validation`);
      // Ending the helper makes the validation's call fail; the cleanup below runs as on any failure.
      void runtime.endHelpers().catch(() => undefined);
    });
    pointed = true;
    const modelPath = await runtime.pointAtModels(row);
    const started = runtime.now();
    await runtime.validate(row);
    const durationMs = runtime.now() - started;
    if (signal !== null) throw new ProvisionError(`cancelled by ${String(signal)}`);
    const after = judgeRankers(base, await runtime.readRankers(), helperBuild);
    if (after.ranker.id !== row.id || !after.current)
      throw new ProvisionError(
        `the validation stored after the run names ${shortBuild(after.validation.runtimeBuild)}, not the provisioned ${shortBuild(helperBuild)}`
      );
    const parity = parityClassOf(after.validation, before.validation);
    outcome = {
      catalogId: row.catalogId,
      runtimeBuild: after.validation.runtimeBuild,
      runtimeBuildBefore: before.validation.runtimeBuild,
      revalidated: true,
      parity: parity as Exclude<RankerParityClass, "failed">,
      pairs: after.validation.parity?.scores.length ?? null,
      durationMs,
      modelPath
    };
  } catch (error) {
    failure = error;
  }
  const cleanup: string[] = [];
  let alive: number[] = [];
  try {
    alive = await runtime.endHelpers();
  } catch (error) {
    cleanup.push(`ending the helper failed: ${messageOf(error)}`);
  }
  if (alive.length > 0) cleanup.push(`helper process(es) ${alive.join(", ")} still alive`);
  const whole = failure !== null || signal !== null || cleanup.length > 0;
  if (pointed)
    try {
      await runtime.restore(row, whole ? "all" : "path");
    } catch (error) {
      cleanup.push(
        `the row could not be written back (${messageOf(error)}): provision again with --refresh, which clones the base afresh`
      );
    }
  try {
    unguard();
  } catch {
    /* removing listeners does not fail */
  }
  try {
    await release();
  } catch (error) {
    cleanup.push(`the machine lock was not released: ${messageOf(error)}`);
  }
  const kept = whole && cleanup.every((item) => !item.startsWith("the row could not"));
  const rowState = kept ? "; the base's stored row is as it was" : "";
  if (signal !== null)
    throw new ProvisionError(
      `${base}: the ranker re-validation was cancelled by ${String(signal)}${rowState}${cleanup.length > 0 ? `; ${cleanup.join("; ")}` : ""}`
    );
  if (failure !== null)
    throw new ProvisionError(
      `${base}: the product's validation of ${row.catalogId} on helper ${helperSha256.slice(0, 12)} did not pass: ${messageOf(failure)}${rowState}${cleanup.length > 0 ? `; ${cleanup.join("; ")}` : ""}`
    );
  if (cleanup.length > 0 || outcome === null)
    throw new ProvisionError(
      `${base}: the ranker re-validation passed but its cleanup did not: ${cleanup.join("; ")}${rowState}`
    );
  runtime.log(
    `${base}: ${row.catalogId} re-validated on helper ${helperSha256.slice(0, 12)} in ${outcome.durationMs} ms: parity ${outcome.parity}, ${outcome.pairs ?? 0} pairs`
  );
  return outcome;
}

// ---------------------------------------------------------------------------------------------
// The machine lock, the way the scripts take it (`ingestion-ab-arm-runner.ts` `takeLock`): created
// only when absent, with `<owner> pid <pid> run <run>`, never waited for, released (`lock.ts`
// `releaseLine`) only while it is still exactly that line.

export const provisionLockOwner = "nightly-provision";

export async function takeMachineLock(
  lockPath: string,
  pid: number
): Promise<() => Promise<unknown>> {
  const line = lockLine(provisionLockOwner, provisionLockOwner, pid);
  await mkdir(dirname(lockPath), { recursive: true });
  let fd: number;
  try {
    fd = openSync(lockPath, "wx", 0o644);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const held = (await readFile(lockPath, "utf8").catch(() => "")).split("\n", 1)[0]?.trim();
    throw new ProvisionError(
      `the machine lock ${lockPath} is held (${held || "empty"}): a ranker re-validation runs a local model and never waits for it; provision when it is free`
    );
  }
  try {
    const buffer = Buffer.from(`${line}\n`, "utf8");
    if (writeSync(fd, buffer) !== buffer.length) throw new Error(`short write to ${lockPath}`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return () => releaseLine(lockPath, line);
}

// ---------------------------------------------------------------------------------------------
// The real runtime (run at night by the orchestrator; never by the tests).

export interface RealRevalidationInput {
  base: string;
  /** The base clone's database (started by the caller on the clone, under the worktree). */
  pool: PgPool;
  /** The runner worktree: its helper (`native/mlx-helper/.build/release`) and its `.cache/models`. */
  worktree: string;
  /** The base clone (the app's userData for it). */
  userDataPath: string;
  /** The main checkout's `.cache/f2/LOCAL_MODEL_BUSY`. */
  lockPath: string;
  log(message: string): void;
  /** How long the helper's disposal may take before its pids are signalled (default 30 s). */
  disposeBoundMs?: number;
}

/** The slice of the product the runtime uses, loaded once behind the Electron stub. */
interface ProductModules {
  AiService: typeof import("../../apps/desktop/src/main/services/ai-service.ts").AiService;
  resolvePromptLayers: typeof import("../../apps/desktop/src/main/services/prompt-service.ts").resolvePromptLayers;
  installPromptPin: typeof import("../../apps/desktop/src/main/services/prompt-runtime.ts").installPromptPin;
}

let productModules: Promise<ProductModules> | null = null;

/**
 * The main-process services, imported behind the product's own Electron stub (`installElectronStub`,
 * apps/desktop/src/main/services/topics-e2e/electron-stub.ts:88), as `verify-embedding-stage.ts:33`
 * does: the stub stays for the process (the services import `electron` once, at load).
 */
function loadProduct(): Promise<ProductModules> {
  productModules ??= (async () => {
    const stub = await import("../../apps/desktop/src/main/services/topics-e2e/electron-stub.ts");
    stub.installElectronStub(stub.createElectronStub());
    const [ai, prompts, runtime] = await Promise.all([
      import("../../apps/desktop/src/main/services/ai-service.ts"),
      import("../../apps/desktop/src/main/services/prompt-service.ts"),
      import("../../apps/desktop/src/main/services/prompt-runtime.ts")
    ]);
    return {
      AiService: ai.AiService,
      resolvePromptLayers: prompts.resolvePromptLayers,
      installPromptPin: runtime.installPromptPin
    };
  })();
  return productModules;
}

const helperPathOf = (worktree: string) =>
  join(worktree, "native", "mlx-helper", ".build", "release", "memora-mlx-helper");

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function bounded<T>(work: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<"timeout">((done) => {
        timer = setTimeout(() => done("timeout"), ms);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** This process's children that run the worktree's helper (`ps`), so none is missed by the sampler. */
function helperChildren(helperPath: string): number[] {
  try {
    return parsePsRows(
      execFileSync("ps", ["-axo", "pid=,ppid=,command="], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: 10_000
      })
    )
      .filter((row) => row.ppid === process.pid && row.command.startsWith(helperPath))
      .map((row) => row.pid);
  } catch {
    return [];
  }
}

/** Whether pid still runs the helper (its command names the helper's path): never signal anything else. */
function runsHelper(pid: number, helperPath: string): boolean {
  if (!realIsAlive(pid)) return false;
  try {
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 10_000
    })
      .trim()
      .startsWith(helperPath);
  } catch {
    return false;
  }
}

/** The real runtime: the product's repositories and `AiService` on the clone's database. */
export function realRevalidationRuntime(input: RealRevalidationInput): RevalidationRuntime {
  const models = createLocalModelRepository(input.pool);
  const helperPath = helperPathOf(input.worktree);
  const disposeBoundMs = input.disposeBoundMs ?? 30_000;
  let service: InstanceType<ProductModules["AiService"]> | null = null;
  const pids = new Set<number>();
  let sampler: ReturnType<typeof setInterval> | null = null;
  const sample = () => {
    const pid = service?.mlxHelperStats()?.pid;
    if (pid !== undefined) pids.add(pid);
  };
  return {
    readRankers: async () =>
      (await models.listModels()).map((model) => ({
        id: model.id,
        catalogId: model.catalogId,
        status: model.status,
        managedPath: model.managedPath,
        lastError: model.lastError,
        metadata: model.metadata as Record<string, unknown>
      })),
    takeLock: () => takeMachineLock(input.lockPath, process.pid),
    pointAtModels: async (ranker) => {
      const folder = localModelSeedDirectories[ranker.catalogId];
      if (folder === undefined)
        throw new ProvisionError(
          `${ranker.catalogId} has no seed folder (localModelSeedDirectories): its files cannot be taken from .cache/models`
        );
      const path = join(input.worktree, ".cache", "models", folder);
      if (!existsSync(path))
        throw new ProvisionError(
          `${path} is missing: the worktree's .cache/models (input:models) holds no ${ranker.catalogId}`
        );
      await models.updateModel(ranker.id, { managedPath: path });
      return path;
    },
    validate: async (ranker) => {
      if (!existsSync(helperPath)) throw new ProvisionError(`${helperPath} is missing`);
      const product = await loadProduct();
      // The base's prompts, as the app's start installs them (prompt-service.ts:88-92), read only.
      const rows = PromptRevisionSchema.array().parse(
        await createPromptRepository(input.pool).active()
      );
      product.installPromptPin(product.resolvePromptLayers(rows));
      // As the app constructs it (apps/desktop/src/main/index.ts:545) for what a model test reads:
      // unpackaged, so the helper is `<workspaceRoot>/native/mlx-helper/.build/release` (ai-service.ts:3929).
      service = new product.AiService({
        userDataPath: input.userDataPath,
        getPool: () => input.pool,
        workspaceRoot: input.worktree,
        resourcesPath: input.worktree,
        isPackaged: false,
        logger: {
          error: (...values: unknown[]) =>
            input.log(`ai: ${values.map((value) => messageOf(value)).join(" ")}`),
          info: (...values: unknown[]) => input.log(`ai: ${values.map(String).join(" ")}`)
        }
      });
      sampler = setInterval(sample, 100);
      try {
        const summary = await service.testLocalModel(ranker.id);
        input.log(`${input.base}: the model test answered: ${summary.split("\n").join(" | ")}`);
      } finally {
        sample();
      }
    },
    endHelpers: async () => {
      if (sampler !== null) clearInterval(sampler);
      sampler = null;
      sample();
      for (const pid of helperChildren(helperPath)) pids.add(pid);
      if (service !== null) {
        const ended = await bounded(
          service.dispose().then(() => "done" as const),
          disposeBoundMs
        ).catch(() => "failed" as const);
        if (ended !== "done") input.log(`${input.base}: the AI runtime's disposal ${ended}`);
      }
      for (const pid of helperChildren(helperPath)) pids.add(pid);
      const left = () => [...pids].filter((pid) => runsHelper(pid, helperPath));
      for (const [signal, waitMs] of [
        ["SIGTERM", 5_000],
        ["SIGKILL", 2_000]
      ] as const) {
        const alive = left();
        if (alive.length === 0) break;
        for (const pid of alive) {
          input.log(`${input.base}: helper pid ${pid} still runs: ${signal}`);
          try {
            process.kill(pid, signal);
          } catch {
            /* gone meanwhile */
          }
        }
        await sleep(waitMs);
      }
      return left();
    },
    restore: async (ranker, fields) => {
      await models.updateModel(
        ranker.id,
        fields === "all"
          ? {
              managedPath: ranker.managedPath,
              lastError: ranker.lastError,
              metadata: ranker.metadata as NonNullable<
                Parameters<typeof models.updateModel>[1]["metadata"]
              >
            }
          : { managedPath: ranker.managedPath }
      );
    },
    guardSignals: (onSignal) => {
      const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
      let first = true;
      const handler = (signal: NodeJS.Signals) => {
        if (!first) {
          input.log(`${input.base}: ${signal} during the cleanup: ignored`);
          return;
        }
        first = false;
        onSignal(signal);
        // The cleanup is bounded: past two minutes the helpers are killed and the process ends.
        setTimeout(() => {
          for (const pid of pids)
            if (runsHelper(pid, helperPath))
              try {
                process.kill(pid, "SIGKILL");
              } catch {
                /* gone */
              }
          input.log(`${input.base}: the cleanup after ${signal} overran two minutes: exiting`);
          process.exit(signal === "SIGINT" ? 130 : 143);
        }, 120_000).unref();
      };
      for (const signal of signals) process.on(signal, handler);
      return () => {
        for (const signal of signals) process.off(signal, handler);
      };
    },
    now: () => Date.now(),
    log: input.log
  };
}
