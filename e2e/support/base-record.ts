// BASE-J's record, `<run>/base-j.json` (F5 T137, R4): what the global setup built or cloned, the
// cassette it was built or recorded with, and whether its profile holds a record run's real
// credential. MEMORA_JOURNEYS_BASE_FROM reads the record beside an earlier base
// (`<from>/../../base-j.json`) and refuses a base it must not clone (`baseFromVerdict`). A record
// run's teardown writes the record of its stub base (`stubBaseRecord`, `stub-base.ts`).
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { baseFromKnob } from "./record.js";

export interface BaseJRecord {
  run: string;
  builtAt: string;
  from: string | null;
  writer: { providerConfigId: string; modelId: string };
  classTests: { route: string; state: string }[];
  ranker: string;
  counts: { sources: number; notes: number; topics: number; relations: number };
  misses: { total: number; byTask: Record<string, number> };
  /** A fill pass's misses on a local model, run live (`localLiveCalls`); absent on older records. */
  localLive?: { total: number; byTask: Record<string, number> };
  /** The cassette the base was built (replayed) or recorded with; absent on older records. */
  cassette?: string;
  /** Present on a record run's base: its profile holds the real credential, never to be cloned. */
  recording?: true;
  /**
   * Present on a stub base: the record run whose own base it is a copy of, with the writer's real
   * credential replaced by the DEV stub (`stub-base.ts`).
   */
  madeFromRecord?: { run: string; madeAt: string };
}

/** The record beside a base folder `<run>/profiles/base` (or `<run>/stub/profiles/base`). */
export function baseRecordPath(baseDir: string): string {
  return join(baseDir, "..", "..", "base-j.json");
}

/**
 * Whether MEMORA_JOURNEYS_BASE_FROM may clone the base this record describes for a run on
 * `cassette`: a record run's base never (it holds a real credential); a base built or recorded with
 * another cassette never (its later requests are not the ones this cassette holds); an older record
 * that names no cassette is accepted with a warning to log.
 */
export function baseFromVerdict(
  record: Pick<BaseJRecord, "recording" | "cassette">,
  cassette: string,
  from: string
): { refusal: string | null; warning: string | null } {
  if (record.recording)
    return {
      refusal: `${from} is a record run's base: it holds a real credential and is never cloned (use the run's stub/profiles/base)`,
      warning: null
    };
  if (record.cassette === undefined)
    return {
      refusal: null,
      warning: `${from}: its base-j.json names no cassette (an older record); accepted for ${cassette}`
    };
  if (record.cassette !== cassette)
    return {
      refusal: `${from} was built with the cassette ${record.cassette}, not ${cassette}: its later requests are not this cassette's`,
      warning: null
    };
  return { refusal: null, warning: null };
}

/**
 * The record of a stub base made from a record run's own base: the same counts, writer row and
 * cassette, not marked `recording`, saying which record it was made from. Refuses a record that is
 * not a record run's.
 */
export function stubBaseRecord(
  record: BaseJRecord,
  input: { cassette: string; madeAt: string }
): BaseJRecord {
  if (!record.recording)
    throw new Error(`base-j.json of ${record.run} is not a record run's: no stub is made from it`);
  const stub: BaseJRecord = {
    ...record,
    cassette: input.cassette,
    madeFromRecord: { run: record.run, madeAt: input.madeAt }
  };
  delete stub.recording;
  return stub;
}

/** The base MEMORA_JOURNEYS_BASE_FROM names, read and judged: its record, and a warning to log. */
export interface BaseFrom {
  from: string;
  record: BaseJRecord;
  warning: string | null;
}

/**
 * Reads the record beside the base MEMORA_JOURNEYS_BASE_FROM names and judges it for a run on
 * `cassette` (`baseFromVerdict`); null when the knob is unset. Throws, naming the base and both
 * cassettes, when the base must not be cloned. Global setup calls it first, before the slots and the
 * build, so a mismatch fails in seconds.
 */
export async function readBaseFrom(
  env: Readonly<Record<string, string | undefined>>,
  cassette: string
): Promise<BaseFrom | null> {
  const from = env[baseFromKnob]?.trim();
  if (!from) return null;
  let content: string;
  try {
    content = await readFile(baseRecordPath(from), "utf8");
  } catch {
    throw new Error(`${from} has no base-j.json beside its run`);
  }
  let record: BaseJRecord;
  try {
    record = JSON.parse(content) as BaseJRecord;
  } catch {
    throw new Error(`${from}: its base-j.json is not JSON`);
  }
  const verdict = baseFromVerdict(record, cassette, from);
  if (verdict.refusal) throw new Error(verdict.refusal);
  return { from, record, warning: verdict.warning };
}
