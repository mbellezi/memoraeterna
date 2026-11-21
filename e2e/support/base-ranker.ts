// A borrowed BASE-J's ranker (RNKV): MEMORA_JOURNEYS_BASE_FROM clones an earlier run's base, whose
// ranker validation was recorded on the MLX helper of that run. When it names another helper build
// than the one this run's launches use, every rank call is refused (the app's cassette launches never
// re-validate at start), so the global setup re-validates the ranker ON BASE-J once, before any journey
// clones it, through the product's own model test (`localModels.test`) under the run's cassette, logs
// one line and writes the outcome into the run's `base-j.json`. A `failed` outcome refuses the run.
// The judging is pure (`borrowedRankerCheck`, `rankerRevalidationOutcome`); the launch is in
// `revalidateBorrowedRanker`, which runs inside the journeys' slots like the record path's validation.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  decideValidationForCatalogEntry,
  decideValidationParityFailed,
  findLocalModelCatalogEntry
} from "@app/ai";

import { firstRunModelIds, invokeApp, launchMemora, waitForDatabase } from "./app.js";
import { openProfileDb, type ProfileDb } from "./db.js";
import type { JourneysRun } from "./profile.js";

/** What a borrowed base's ranker re-validation ended with (written into `base-j.json`). */
export type RankerRevalidationOutcome = "revalidated" | "uncalibrated" | "failed";

/** The `base-j.json` field of a borrowed base whose ranker was re-validated for this run's helper. */
export interface RankerRevalidationRecord {
  catalogId: string;
  /** The helper build this run's launches use. */
  helper: string;
  /** The build the borrowed validation named, or null when it held none. */
  was: string | null;
  outcome: RankerRevalidationOutcome;
  /** The test's error key when it threw. */
  error?: string;
}

/** The MLX helper the built app runs from a checkout (`resolveMlxHelperPath`, unpackaged). */
export function mlxHelperPath(repoRoot: string): string {
  return join(repoRoot, "native", "mlx-helper", ".build", "release", "memora-mlx-helper");
}

/** The runtime build the app reads off that helper (`MlxRerankerAdapter.runtimeBuild`). */
export function mlxHelperBuild(bytes: Uint8Array): string {
  return `memora-mlx-helper@sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** The first 8 hex digits of a build's SHA-256, its first 8 characters otherwise, or `none`. */
export function buildSha8(build: string | null): string {
  if (build === null) return "none";
  return /sha256:([0-9a-f]{8})/u.exec(build)?.[1] ?? build.slice(0, 8);
}

/** The stored decide validation, as far as the check reads it. */
export interface StoredRankerValidation {
  runtimeBuild: string;
  parityFailed: boolean;
}

/** The ranker's stored decide validation for its catalog entry, or null when none applies. */
export function storedRankerValidation(
  catalogId: string,
  value: unknown
): StoredRankerValidation | null {
  const entry = findLocalModelCatalogEntry(catalogId);
  if (!entry) return null;
  const validation = decideValidationForCatalogEntry(value, entry);
  return validation
    ? { runtimeBuild: validation.runtimeBuild, parityFailed: decideValidationParityFailed(value) }
    : null;
}

/**
 * Whether the borrowed ranker must be re-validated for this run's helper: when the helper is known
 * and the stored validation names another build or none. A GGUF ranker (its build is known only once
 * the model loads) and a missing helper are not checked; a matching build is current.
 */
export function borrowedRankerCheck(input: {
  runtime: "mlx" | "gguf";
  helper: string | null;
  stored: StoredRankerValidation | null;
}):
  | { action: "revalidate"; helper: string; was: string | null }
  | { action: "none"; reason: "current" | "gguf" | "no_helper" } {
  if (input.runtime !== "mlx") return { action: "none", reason: "gguf" };
  if (input.helper === null) return { action: "none", reason: "no_helper" };
  if (input.stored?.runtimeBuild === input.helper) return { action: "none", reason: "current" };
  return { action: "revalidate", helper: input.helper, was: input.stored?.runtimeBuild ?? null };
}

/**
 * What the model test left: `revalidated` when the stored validation now names the helper and its
 * parity check held, `uncalibrated` when it names the helper and the parity check failed (the ranker
 * still serves pairs, not the topic gate's calibrated scores), `failed` when the test threw or left
 * no validation of the helper.
 */
export function rankerRevalidationOutcome(input: {
  threw: boolean;
  helper: string;
  stored: StoredRankerValidation | null;
}): RankerRevalidationOutcome {
  if (input.threw || input.stored?.runtimeBuild !== input.helper) return "failed";
  return input.stored.parityFailed ? "uncalibrated" : "revalidated";
}

/** The setup's line (after its `journeys setup: ` prefix). */
export function rankerRevalidationLine(
  record: Pick<RankerRevalidationRecord, "helper" | "was" | "outcome">
): string {
  return `ranker re-validated for helper ${buildSha8(record.helper)} (was ${buildSha8(record.was)}): ${record.outcome}`;
}

/** The refusal of a run whose borrowed ranker could not be re-validated, or null. */
export function rankerRevalidationRefusal(record: RankerRevalidationRecord | null): string | null {
  if (record?.outcome !== "failed") return null;
  return (
    `${rankerRevalidationLine(record)}${record.error ? ` (${record.error})` : ""}: ` +
    "a run whose ranker cannot rank does not replay what its cassette recorded; " +
    "rebuild the helper or borrow a base validated on it"
  );
}

async function readStored(db: ProfileDb, catalogId: string) {
  const rows = await db.query<{ validation: unknown }>(
    "select metadata -> 'decideValidation' as validation from local_models where catalog_id = $1",
    [catalogId]
  );
  return storedRankerValidation(catalogId, rows[0]?.validation ?? null);
}

/**
 * Re-validates the borrowed BASE-J's ranker for this run's MLX helper when its stored validation
 * names another build (`borrowedRankerCheck`): one launch of BASE-J under the run's cassette (its
 * Knowledge controls are paused, so nothing else runs), the product's model test, the outcome read
 * back from the profile. Returns the record to write into `base-j.json`, or null when nothing was
 * re-validated; logs one line either way. Never runs outside the journeys' slots.
 */
export async function revalidateBorrowedRanker(
  run: JourneysRun,
  base: string,
  log: (message: string) => void
): Promise<RankerRevalidationRecord | null> {
  const catalogId = firstRunModelIds().ranker;
  const entry = findLocalModelCatalogEntry(catalogId);
  if (!entry) throw new Error(`The local model catalog has no entry ${catalogId}`);
  if (entry.runtime !== "mlx") {
    log(`ranker validation not checked: ${catalogId} is a GGUF ranker (its build needs a load)`);
    return null;
  }
  const helperPath = mlxHelperPath(run.repoRoot);
  const helper = await readFile(helperPath).then(mlxHelperBuild, () => null);
  if (helper === null) {
    log(`ranker validation not checked: no MLX helper at ${helperPath}`);
    return null;
  }
  const session = await launchMemora({ run, userDataDir: base });
  let db: ProfileDb | null = null;
  try {
    await waitForDatabase(session.page, 3 * 60_000);
    db = await openProfileDb(base);
    const check = borrowedRankerCheck({
      runtime: entry.runtime,
      helper,
      stored: await readStored(db, catalogId)
    });
    if (check.action === "none") {
      log(`ranker validation current for helper ${buildSha8(helper)}`);
      return null;
    }
    let error: string | undefined;
    try {
      await invokeApp(session.page, "localModels.test", catalogId);
    } catch (caught) {
      error = (caught instanceof Error ? caught.message : "unknown").slice(0, 300);
    }
    const record: RankerRevalidationRecord = {
      catalogId,
      helper: check.helper,
      was: check.was,
      outcome: rankerRevalidationOutcome({
        threw: error !== undefined,
        helper: check.helper,
        stored: await readStored(db, catalogId)
      }),
      ...(error !== undefined ? { error } : {})
    };
    log(rankerRevalidationLine(record));
    return record;
  } finally {
    await db?.close();
    await session.close();
  }
}
