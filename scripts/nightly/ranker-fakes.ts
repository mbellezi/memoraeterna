// Test support for the ranker re-validation (T194c): a base's `local_models` rows and a fake
// `RevalidationRuntime` whose "product validation" is written from the real code, not invented.
// The fake `validate` follows `AiService.executeRankerValidation`
// (apps/desktop/src/main/services/ai-service.ts:3204-3381) step by step with the product's own
// functions: the smoke test (`runRankerSmoke`, ai-service.ts:3307) and the parity run
// (`scoreRankerParityReference`, :3311) through a fake helper that returns log-odds; the baseline
// chosen like `parityBaseline` (:3389-3409; the app passes no calibration baseline, index.ts:545,
// so only the stored validation's own baseline can apply); the record from `createRankerParityRecord`
// (:3323-3330) and `createDecideValidation` (:3331-3341) with the runtime build of the helper it ran
// on (`mlxHelperBuild`, packages/ai local-ranker-adapters.ts:679); on success the row's metadata and
// last error as `updateModel` writes them (:3343-3346); on a failure the validation deleted and the
// error key stored (:3356-3363). Nothing here runs a model or a database.
import {
  createDecideValidation,
  createRankerParityRecord,
  findLocalModelCatalogEntry,
  rankerCatalogArtifactSha256,
  rankerParityBaselineApplies,
  rankerParityPlan,
  rankerParityReferenceHash,
  rankerSmokeCases,
  runRankerSmoke,
  scoreRankerParityReference,
  type DecideValidation,
  type RankResult
} from "@app/ai";

import type { ReleaseResult } from "./lock.ts";
import {
  mlxHelperBuildName,
  type RevalidationRuntime,
  type StoredRanker
} from "./ranker-revalidation.ts";

export const rankerCatalogId = "mlx-qwen3-reranker-0.6b";

export function rankerEntry() {
  const entry = findLocalModelCatalogEntry(rankerCatalogId);
  if (!entry) throw new Error(`the catalog has no ${rankerCatalogId}`);
  return entry;
}

/** A helper's sha256 for tests (64 hex characters). */
export const hex = (char: string) => char.repeat(64);

/** Log-odds the fake helper gives the 64 parity pairs: deterministic, shifted by `drift`. */
export const parityScores = (drift = 0) =>
  Array.from({ length: 64 }, (_, index) => ((index * 37) % 23) / 2 - 5 + drift);

/** A passing smoke report, as `runRankerSmoke` builds it for a helper that scores the card pair right. */
async function passingSmoke() {
  return runRankerSmoke(async (request) => fakeRank(request.query, request.documents.length));
}

function fakeRank(query: string, count: number): RankResult {
  const logOdds =
    query === rankerSmokeCases.modelCard.query
      ? [7.5, -11.25]
      : Array.from({ length: count }, (_, index) => (index === 0 ? 4 : -4));
  return {
    logOdds,
    scores: logOdds.map((value) => 1 / (1 + Math.exp(-value))),
    tokenCounts: logOdds.map(() => 40),
    truncated: logOdds.map(() => false)
  };
}

/**
 * A stored validation of the catalog ranker on the helper `helperSha256`, as the product writes one
 * (`createDecideValidation`): with a parity record whose baseline is that run's own scores
 * (`parity: "own"`, ranker-parity.ts:216-233), or none (`parity: "none"`: a validation from before the
 * parity check, as env-g's of 2026-10-16), or a failed one.
 */
export async function storedValidation(
  helperSha256: string,
  parity: "none" | "own" | "failed" = "none"
): Promise<DecideValidation> {
  const entry = rankerEntry();
  const runtimeBuild = mlxHelperBuildName(helperSha256);
  const record =
    parity === "none"
      ? undefined
      : createRankerParityRecord({
          runtime: "mlx",
          scores: parity === "failed" ? parityScores(1) : parityScores(),
          runtimeBuild,
          baseline:
            parity === "failed"
              ? {
                  source: "validation",
                  referenceHash: rankerParityReferenceHash(),
                  plan: rankerParityPlan("mlx"),
                  runtimeBuild: mlxHelperBuildName(hex("9")),
                  scores: parityScores()
                }
              : null,
          checkedAt: new Date("2026-10-18T12:00:00.000Z")
        });
  return createDecideValidation(
    {
      runtime: "mlx",
      revision: entry.revision,
      artifactSha256: rankerCatalogArtifactSha256(entry),
      runtimeBuild
    },
    await passingSmoke(),
    new Date("2026-10-16T12:00:00.000Z"),
    record
  );
}

/** The base's ranker row (status ready, its own `local-models` folder) holding `validation`. */
export function rankerRow(
  validation: unknown,
  overrides: Partial<StoredRanker> = {}
): StoredRanker {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    catalogId: rankerCatalogId,
    status: "ready",
    managedPath: "/profiles/env-g/local-models/mlx-qwen3-reranker-0.6b",
    lastError: null,
    metadata: validation === undefined ? {} : { decideValidation: validation, kept: "yes" },
    ...overrides
  };
}

export interface FakeRuntimeOptions {
  rows: StoredRanker[];
  /** The helper the fake validation runs on (the provisioned one). */
  helperSha256: string;
  /** Drift of the parity scores this helper gives (0: the same scores as the stored baseline). */
  drift?: number;
  /** The smoke test fails (a helper that scores the model card pair wrong). */
  smokeFails?: boolean;
  /** The machine lock is held by someone else. */
  lockHeld?: boolean;
  /** What the lock's release says (default `removed`). */
  releaseResult?: ReleaseResult;
  /** Pids `endHelpers` reports still alive. */
  aliveAfter?: number[];
  /** Fires the signal guard while the validation runs. */
  signalDuring?: string;
  /** `validate` itself throws this before scoring (a helper that does not start). */
  validateThrows?: Error;
}

export interface FakeRuntime extends RevalidationRuntime {
  rows: StoredRanker[];
  /** What happened, in order; `lock` and `release` carry `(guarded)` when the guard was on then. */
  events: string[];
  lockHeldNow(): boolean;
  helperRunning(): boolean;
  guardInstalled(): boolean;
}

const clone = <T>(value: T): T => structuredClone(value);

export function fakeRevalidationRuntime(options: FakeRuntimeOptions): FakeRuntime {
  const rows = clone(options.rows);
  const events: string[] = [];
  let locked = false;
  let running = false;
  let guard: ((signal: string) => void) | null = null;
  let clock = 1_000;
  // The parity calls arrive in order; `scored` counts the pairs already answered in this validation.
  let scored = 0;
  const find = (id: string) => {
    const row = rows.find((candidate) => candidate.id === id);
    if (!row) throw new Error(`no row ${id}`);
    return row;
  };
  return {
    rows,
    events,
    lockHeldNow: () => locked,
    helperRunning: () => running,
    guardInstalled: () => guard !== null,
    readRankers: async () => clone(rows),
    takeLock: async () => {
      if (options.lockHeld) throw new Error("the machine lock is held (other pid 1 run other)");
      locked = true;
      events.push(guard === null ? "lock" : "lock (guarded)");
      return async () => {
        locked = false;
        events.push(guard === null ? "release" : "release (guarded)");
        return options.releaseResult ?? "removed";
      };
    },
    pointAtModels: async (ranker) => {
      const path = "/w/.cache/models/qwen3-reranker-0.6b-mlx";
      find(ranker.id).managedPath = path;
      events.push("point");
      return path;
    },
    validate: async (ranker) => {
      events.push("validate");
      const row = find(ranker.id);
      if (options.validateThrows) throw options.validateThrows;
      running = true;
      scored = 0;
      clock += 4_000;
      if (options.signalDuring) guard?.(options.signalDuring);
      const entry = rankerEntry();
      const runtimeBuild = mlxHelperBuildName(options.helperSha256);
      try {
        // ai-service.ts:3306-3314: the smoke, then the parity run of a build that passed it.
        const smoke = await runRankerSmoke(async (request) => {
          if (running === false) throw new Error("errors.localModels.runtimeFailed: disposed");
          if (options.smokeFails && request.query === rankerSmokeCases.modelCard.query)
            return fakeRank("not the card", request.documents.length);
          return fakeRank(request.query, request.documents.length);
        });
        const scores = smoke.passed
          ? await scoreRankerParityReference("mlx", async (request) => {
              if (running === false) throw new Error("errors.localModels.runtimeFailed: disposed");
              const all = parityScores(options.drift ?? 0);
              const start = scored;
              scored += request.pairs.length;
              const logOdds = all.slice(start, start + request.pairs.length);
              return {
                logOdds,
                scores: logOdds.map((value) => 1 / (1 + Math.exp(-value))),
                tokenCounts: logOdds.map(() => 60),
                truncated: logOdds.map(() => false)
              };
            })
          : null;
        // ai-service.ts:3389-3409: the stored validation's baseline when it applies (no calibration's).
        const previous = (row.metadata.decideValidation as DecideValidation | undefined)?.parity
          ?.baseline;
        const parity = scores
          ? createRankerParityRecord({
              runtime: "mlx",
              scores,
              runtimeBuild,
              baseline: rankerParityBaselineApplies(previous, "mlx") ? previous : null
            })
          : undefined;
        const validation = createDecideValidation(
          {
            runtime: "mlx",
            revision: entry.revision,
            artifactSha256: rankerCatalogArtifactSha256(entry),
            runtimeBuild
          },
          smoke,
          new Date("2026-11-27T01:00:00.000Z"),
          parity
        );
        // ai-service.ts:3343-3346.
        row.lastError = parity && !parity.passed ? "errors.localModels.rankerUncalibrated" : null;
        row.metadata = { ...row.metadata, decideValidation: validation };
      } catch (error) {
        // ai-service.ts:3356-3363: anything but an inconclusive error voids the validation.
        const metadata = { ...row.metadata };
        delete metadata.decideValidation;
        row.metadata = metadata;
        row.lastError =
          (error as Error).message.split(":")[0] ?? "errors.localModels.runtimeFailed";
        throw error;
      }
    },
    endHelpers: async () => {
      running = false;
      events.push("end");
      return options.aliveAfter ?? [];
    },
    restore: async (ranker, fields) => {
      const row = find(ranker.id);
      row.managedPath = ranker.managedPath;
      if (fields === "all") {
        row.metadata = clone(ranker.metadata);
        row.lastError = ranker.lastError;
      }
      events.push(`restore ${fields}`);
    },
    guardSignals: (onSignal) => {
      guard = onSignal;
      events.push("guard");
      return () => {
        guard = null;
        events.push("unguard");
      };
    },
    now: () => clock,
    log: () => undefined
  };
}
