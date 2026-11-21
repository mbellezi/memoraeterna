// A borrowed BASE-J's ranker (RNKV): MEMORA_JOURNEYS_BASE_FROM clones an earlier run's base, whose
// ranker validation names the MLX helper build of that run. A replay never runs a local model (the
// cassette answers every rank call, and the borrowed row's `managed_path` names the record run's
// folder), yet `executeRank` refuses every call whose stored validation names another helper build
// than the one the launch runs. So the global setup re-stamps the run's own BASE-J, before any
// journey clones it and without launching the app: it starts BASE-J's database on its scratch path
// (`startProfileServer`), and when the stored validation names another build it writes the same
// validation back with only `runtimeBuild` replaced, through the product's repository. That says
// nothing about the new helper's scores: the log line and `base-j.json` (`rankerRestamp`) say so.
// It is for a strict replay only: it refuses a record run and a fill pass (local misses live, which
// would run the ranker for real on a helper whose scores no parity check saw), then a GGUF ranker, a
// missing helper, a ranker that is not ready and an unvalidated or uncalibrated ranker
// (`restampVerdict`). `base-empty` is left alone: its library is empty, so nothing on it ever ranks.
//
// Only the validation's top-level `runtimeBuild` changes (`decideValidationSchema` is strict, so no
// marker field can go inside it); its `parity.runtimeBuild` keeps the build the parity check ran on.
// The relation decider's cache key includes the runtime build, so the decision-cache rows the
// borrowed base recorded under the old build miss after the stamp and those pairs are asked again
// from the cassette: a replay may show more ranker calls than the record did.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  decideValidationForCatalogEntry,
  decideValidationParityFailed,
  findLocalModelCatalogEntry
} from "@app/ai";
import { closePgPool, createLocalModelRepository, createPgPool } from "@app/db";

import { startProfileServer } from "../../scripts/lib/profile-server.js";
import { firstRunModelIds } from "./app.js";
import type { JourneysRun } from "./profile.js";
import { journeysCassette } from "./record.js";

/** The `base-j.json` field of a borrowed base whose ranker validation was re-stamped. */
export interface RankerRestampRecord {
  catalogId: string;
  /** The helper build this run's launches use, now named by the stored validation. */
  helper: string;
  /** The build the borrowed validation named. */
  was: string;
  /** When the setup re-stamped it (ISO). */
  at: string;
  /** The cassette the run replays, which answers every ranker call. */
  cassette: string;
  /** Always a strict replay: a record run or a fill pass is refused. */
  mode: "replay";
}

/** How the run uses its cassette, as far as the re-stamp is concerned. */
export interface RestampRunMode {
  /** A record run (`MEMORA_JOURNEYS_RECORD`). */
  recording: boolean;
  /** A fill pass (`MEMORA_JOURNEYS_LOCAL_MISSES=live`): local misses run live. */
  localMissesLive: boolean;
}

/** The MLX helper the built app runs from a checkout (`resolveMlxHelperPath`, unpackaged). */
export function mlxHelperPath(repoRoot: string): string {
  return join(repoRoot, "native", "mlx-helper", ".build", "release", "memora-mlx-helper");
}

/** The runtime build the app reads off that helper (`MlxRerankerAdapter.runtimeBuild`). */
export function mlxHelperBuild(bytes: Uint8Array): string {
  return `memora-mlx-helper@sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** The first 8 hex digits of a build's SHA-256, else its first 8 characters. */
export function buildSha8(build: string): string {
  return /sha256:([0-9a-f]{8})/u.exec(build)?.[1] ?? build.slice(0, 8);
}

/** What the verdict reads of the ranker's row (null: the base has no row for it). */
export interface RankerRowFacts {
  status: string;
  /** The row's `metadata.decideValidation`, as stored. */
  validation: unknown;
}

export type RestampVerdict =
  | { action: "current"; helper: string }
  | { action: "restamp"; helper: string; was: string }
  | { action: "refuse"; reason: string };

/**
 * The refusals reached before the base is read, in this order: a record run (it never borrows a
 * base); a fill pass (its ranker misses would run live on the stamped helper, from a `managed_path`
 * that names the record run's folder); a ranker outside the catalog; a GGUF ranker (its build,
 * `node-llama-cpp@<version>+llama.cpp@<release>/<gpu>/<build type>`, is known only by loading the
 * llama.cpp runtime, which the setup does not do, so it cannot tell whether the stored build
 * matches); a missing MLX helper. Null when none applies.
 */
export function restampPreflight(
  input: RestampRunMode & { catalogId: string; helper: string | null }
): string | null {
  if (input.recording)
    return "a record run never borrows a base (MEMORA_JOURNEYS_BASE_FROM is refused)";
  if (input.localMissesLive)
    return (
      "a fill pass (MEMORA_JOURNEYS_LOCAL_MISSES=live) runs the ranker's misses live, and a " +
      "re-stamp is for a strict replay only: such a run needs a base built in the run (unset " +
      "MEMORA_JOURNEYS_BASE_FROM), or a real model test after the ranker row's managed_path " +
      "points into the clone"
    );
  const entry = findLocalModelCatalogEntry(input.catalogId);
  if (!entry) return `the local model catalog has no entry ${input.catalogId}`;
  if (entry.runtime !== "mlx")
    return (
      `${input.catalogId} is a GGUF ranker: its runtime build (node-llama-cpp version, llama.cpp ` +
      "release, GPU and build type) is known only by loading the llama.cpp runtime, which the " +
      "setup does not do, so it cannot tell whether the borrowed validation matches"
    );
  if (input.helper === null) return "the MLX helper the launches use is missing";
  return null;
}

/**
 * Whether the borrowed base's ranker validation may be re-stamped for this run's helper: the
 * preflight refusals first, then a missing row or one that is not `ready`, then a missing validation
 * or one whose parity check failed (a re-stamp never turns an unvalidated or uncalibrated ranker
 * into a validated one). A validation that names the helper is current; another build is re-stamped.
 */
export function restampVerdict(
  input: RestampRunMode & { catalogId: string; helper: string | null; row: RankerRowFacts | null }
): RestampVerdict {
  const refuse = (reason: string): RestampVerdict => ({ action: "refuse", reason });
  const early = restampPreflight(input);
  if (early !== null) return refuse(early);
  const entry = findLocalModelCatalogEntry(input.catalogId)!;
  const helper = input.helper!;
  if (!input.row) return refuse(`the base has no ${input.catalogId} row`);
  if (input.row.status !== "ready")
    return refuse(`${input.catalogId} is ${input.row.status}, not ready`);
  const validation = decideValidationForCatalogEntry(input.row.validation, entry);
  if (!validation)
    return refuse(`${input.catalogId} holds no decide validation of its revision and artifact`);
  if (decideValidationParityFailed(input.row.validation))
    return refuse(`${input.catalogId}'s validation is uncalibrated (its parity check failed)`);
  if (validation.runtimeBuild === helper) return { action: "current", helper };
  return { action: "restamp", helper, was: validation.runtimeBuild };
}

/**
 * The stored validation, the same in every field but the top-level `runtimeBuild`: the schema is
 * strict (no marker field fits inside it), and `parity.runtimeBuild` keeps the build the parity check
 * ran on. The relation decider's cache key includes the runtime build, so decision-cache rows recorded
 * under the old build miss after the stamp and those pairs are asked again from the cassette.
 */
export function restampedValidation(
  validation: Readonly<Record<string, unknown>>,
  helper: string
): Record<string, unknown> {
  return { ...validation, runtimeBuild: helper };
}

/** The setup's line for a re-stamp (after its `journeys setup: ` prefix). */
export function restampLine(
  record: Pick<RankerRestampRecord, "helper" | "was" | "cassette" | "mode">
): string {
  return (
    `borrowed base's ranker validation re-stamped for helper ${buildSha8(record.helper)} ` +
    `(was ${buildSha8(record.was)}): replay answers the ranker's calls from the cassette, ` +
    `the helper's scores are NOT checked by this run (mode ${record.mode}, cassette ${record.cassette})`
  );
}

/** The setup's line when the borrowed validation already names the helper. */
export function currentLine(helper: string): string {
  return `ranker validation current for helper ${buildSha8(helper)}`;
}

const refusal = (reason: string) =>
  new Error(`journeys setup: the borrowed base's ranker is refused: ${reason}`);

type LocalModelQueryable = Parameters<typeof createLocalModelRepository>[0];

/**
 * Judges the ranker's row on an open profile database and, when it names another helper build,
 * writes the same validation back with only `runtimeBuild` replaced, through the product's own
 * repository writer (`updateModel`, which the model test stores a validation with). Throws the
 * refusal. Returns the record for `base-j.json`, or null when the validation was current.
 */
export async function restampRankerOn(
  db: LocalModelQueryable,
  input: RestampRunMode & {
    catalogId: string;
    helper: string | null;
    cassette: string;
    now?: () => Date;
  }
): Promise<RankerRestampRecord | null> {
  const models = createLocalModelRepository(db);
  const model = await models.findByCatalogId(input.catalogId);
  const verdict = restampVerdict({
    recording: input.recording,
    localMissesLive: input.localMissesLive,
    catalogId: input.catalogId,
    helper: input.helper,
    row: model ? { status: model.status, validation: model.metadata.decideValidation } : null
  });
  if (verdict.action === "refuse") throw refusal(verdict.reason);
  if (verdict.action === "current" || !model) return null;
  const stored = model.metadata.decideValidation as Record<string, unknown>;
  await models.updateModel(model.id, {
    metadata: {
      ...model.metadata,
      decideValidation: restampedValidation(stored, verdict.helper)
    } as typeof model.metadata
  });
  return {
    catalogId: input.catalogId,
    helper: verdict.helper,
    was: verdict.was,
    at: (input.now?.() ?? new Date()).toISOString(),
    cassette: input.cassette,
    mode: "replay"
  };
}

/**
 * Re-stamps the run's own BASE-J (`base`, a closed clone under the run's scratch folder; never the
 * borrowed source, which `startProfileServer` refuses outside this checkout's `.cache/f<N>/scratch/`)
 * for this run's MLX helper. Starts and stops its database itself; logs one line when it wrote or
 * found the validation current; throws the refusal otherwise. Runs inside the journeys' slots. A fill
 * pass is read from `MEMORA_JOURNEYS_LOCAL_MISSES` (as `launchMemora` reads it), the cassette from
 * `journeysCassette()`.
 */
export async function restampBorrowedRanker(
  run: JourneysRun,
  base: string,
  options: {
    recording: boolean;
    log: (message: string) => void;
    env?: Readonly<Record<string, string | undefined>>;
  }
): Promise<RankerRestampRecord | null> {
  const catalogId = firstRunModelIds().ranker;
  const mode: RestampRunMode = {
    recording: options.recording,
    localMissesLive: (options.env ?? process.env).MEMORA_JOURNEYS_LOCAL_MISSES?.trim() === "live"
  };
  const cassette = journeysCassette();
  // The refusals that need no file and no database come first, before PostgreSQL starts.
  const helper = await readFile(mlxHelperPath(run.repoRoot)).then(mlxHelperBuild, () => null);
  const early = restampPreflight({ ...mode, catalogId, helper });
  if (early !== null || helper === null) throw refusal(early ?? "no helper");
  const server = await startProfileServer(base, { repoRoot: run.repoRoot, allowIncomplete: true });
  const pool = createPgPool({ connectionString: server.connectionString, max: 2 });
  try {
    const record = await restampRankerOn(pool, { ...mode, catalogId, helper, cassette });
    options.log(record ? restampLine(record) : currentLine(helper));
    return record;
  } finally {
    await closePgPool(pool).catch(() => undefined);
    await server.stop();
  }
}
