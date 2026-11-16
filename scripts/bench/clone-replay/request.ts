/**
 * The frozen request files of the clone replay kit (SOAK24B repairs, card R0): what `export.ts`
 * writes under `.cache/f5/repairs/replay-inputs/<kind>/` and `run.ts` sends to the local writer.
 *
 * A request file is one call as the product sent it during the soak: the caller's prompt, the input
 * the model received (the output-language instruction composed in), the contract the answer states,
 * the effective parameters of the soak's own audit row and that row's token counts. A call replays
 * **faithfully** only when the helper reports exactly the soak row's input tokens; any other call is
 * **indicative** (the rebuild drifted, or the request was never a soak call).
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { z } from "zod";

export const requestKinds = ["areas", "judge", "graph", "notes"] as const;
export type RequestKind = (typeof requestKinds)[number];

export const exportKinds = [...requestKinds, "naming-exposure", "persisted-loss"] as const;
export type ExportKind = (typeof exportKinds)[number];

/** The contracts a request file may name; `run.ts` maps each to the product's contract object. */
export const requestContracts = [
  "topic_areas",
  "source_judge",
  "knowledge_graph",
  "atomic_notes"
] as const;
export type RequestContract = (typeof requestContracts)[number];

/** The soak's audit row of the call a request rebuilds (`ai_task_runs`), when there is one. */
export const soakRowSchema = z
  .object({
    rowId: z.string(),
    jobId: z.string().nullable(),
    operation: z.string().nullable(),
    attempt: z.number().int().nullable(),
    isRepair: z.boolean(),
    inputTokens: z.number().int().nullable(),
    outputTokens: z.number().int().nullable(),
    /** `sha256` of the input the soak sent (`ai_task_runs.input_hash`). */
    inputHash: z.string().nullable(),
    /** True when the rebuilt input hashes to the soak's: the rebuild is byte-identical. */
    inputHashMatch: z.boolean().nullable(),
    schemaMode: z.string().nullable(),
    startedAt: z.string().nullable()
  })
  .strict();
export type SoakRow = z.infer<typeof soakRowSchema>;

export const requestFileSchema = z
  .object({
    version: z.literal(1),
    kind: z.enum(requestKinds),
    /** The file's stem: unique within its kind. */
    id: z.string().regex(/^[A-Za-z0-9._-]{1,120}$/u),
    /** Why the request was chosen (`soak-call`, `lt-source`, `control`, `subset`...). */
    group: z.string().min(1),
    contract: z.enum(requestContracts),
    taskType: z.string().min(1),
    operation: z.string().min(1),
    workloadClass: z.string().nullable(),
    language: z.string().min(1),
    /** The prompt the product's caller built (before the output-language instruction). */
    prompt: z.string(),
    /** What the model was sent: `prompt` with the output-language instruction composed in. */
    input: z.string(),
    inputSha256: z.string().regex(/^[0-9a-f]{64}$/u),
    /** The effective parameters of the call (the soak row's when known). */
    parameters: z.record(z.string(), z.unknown()),
    parameterSource: z.enum(["soak-row", "catalog"]),
    maxOutputTokens: z.number().int().positive().nullable(),
    soak: soakRowSchema.nullable(),
    /** Which builders made the prompt (`head`, or the legacy module's path for the soak's own). */
    builder: z.string().min(1),
    /** Kind-specific data a per-call schema module or an analysis reads (aliases, ids, counts). */
    callInputs: z.record(z.string(), z.unknown()),
    notes: z.array(z.string())
  })
  .strict();
export type RequestFile = z.infer<typeof requestFileSchema>;

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The parameter keys `AiModelParametersSchema` accepts; the audit row also holds `requestOptions`. */
const parameterKeys = [
  "contextWindow",
  "temperature",
  "maxTokens",
  "reasoningLevel",
  "reasoningMaxTokens",
  "topP",
  "topK",
  "presencePenalty",
  "dimensions",
  "seed"
] as const;

/** The generation parameters of an audit row's `parameters` (the grammar report and the rest dropped). */
export function pickParameters(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const key of parameterKeys) if (record[key] !== undefined) picked[key] = record[key];
  return picked;
}

export type Fidelity = "faithful" | "indicative";

/**
 * A call is faithful only when the helper reported exactly the soak row's input tokens; a request
 * with no soak row, or a count that is missing on either side, is indicative.
 */
export function fidelityOf(
  reportedInputTokens: number | null | undefined,
  soakInputTokens: number | null | undefined
): Fidelity {
  return typeof reportedInputTokens === "number" &&
    typeof soakInputTokens === "number" &&
    reportedInputTokens === soakInputTokens
    ? "faithful"
    : "indicative";
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

/** An id prefix the card names (`c232cb5f`): lowercase hex, 4 to 36 characters with dashes. */
export function assertIdPrefix(prefix: string): string {
  if (!/^[0-9a-f-]{4,36}$/u.test(prefix)) throw new Error(`Not an id prefix: "${prefix}".`);
  return prefix;
}

/** Every uuid-valued string in a JSON value (depth-first, at most `limit`), for job payloads. */
export function uuidsIn(value: unknown, limit = 64): string[] {
  const found = new Set<string>();
  const visit = (node: unknown, depth: number): void => {
    if (found.size >= limit || depth > 8) return;
    if (isUuid(node)) found.add(node);
    else if (Array.isArray(node)) for (const item of node) visit(item, depth + 1);
    else if (typeof node === "object" && node !== null)
      for (const item of Object.values(node)) visit(item, depth + 1);
  };
  visit(value, 0);
  return [...found];
}

/** Mulberry32: a small seeded generator, so an export draws the same sample every time. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The items in a seeded order (Fisher-Yates over a copy); the input order must itself be stable. */
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const random = seededRandom(seed);
  const pool = [...items];
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [pool[index], pool[other]] = [pool[other]!, pool[index]!];
  }
  return pool;
}

/** A file stem from free parts: lowercase, dashes, at most 120 characters. */
export function requestId(...parts: Array<string | number>): string {
  return parts
    .map((part) => String(part).toLowerCase())
    .join("-")
    .replace(/[^a-z0-9._-]+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-|-$/gu, "")
    .slice(0, 120);
}

/** Where `--replace` moves an old export: the user's Trash (nothing is deleted). */
export const defaultTrash = join(homedir(), ".Trash");

/**
 * Creates an export folder. Inputs are frozen once written: a folder that already holds files is
 * refused unless `replace` is set, which moves the whole old folder to `trash` first (renamed
 * `<kind>-replaced-<utc>`), so no stale request file of an earlier export is ever sent with the new
 * ones. Returns where the old folder went, or null.
 */
export async function prepareExportFolder(
  directory: string,
  replace: boolean,
  trash: string = defaultTrash
): Promise<string | null> {
  let existing: string[] = [];
  try {
    existing = await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let moved: string | null = null;
  if (existing.length > 0) {
    if (!replace)
      throw new Error(
        `${directory} already holds ${existing.length} file(s): exports are frozen once written ` +
          "(move the folder aside, or pass --replace to move it to the Trash first)."
      );
    const stamp = new Date().toISOString().replace(/[-:.]/gu, "");
    moved = join(trash, `${basename(directory)}-replaced-${stamp}`);
    await mkdir(trash, { recursive: true });
    await rename(directory, moved);
  }
  await mkdir(directory, { recursive: true });
  return moved;
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Validates and writes request files, one `<id>.json` each. Every file is checked first, so a
 * duplicate id or an invalid request writes nothing.
 */
export async function writeRequestFiles(
  directory: string,
  requests: readonly RequestFile[]
): Promise<void> {
  const seen = new Set<string>();
  const parsed = requests.map((request) => {
    const valid = requestFileSchema.parse(request);
    if (seen.has(valid.id)) throw new Error(`Duplicate request id ${valid.id}.`);
    seen.add(valid.id);
    return valid;
  });
  for (const request of parsed) await writeJson(join(directory, `${request.id}.json`), request);
}

/** What every export records about itself in `<kind>/index.json` and the README. */
export interface ExportIndex {
  kind: ExportKind;
  writtenAt: string;
  clone: string;
  /** The working copy the export read (left in place; the orchestrator deletes it). */
  copy: string | null;
  requests: number;
  /** Requests whose rebuilt input hashes to the soak row's (byte-identical rebuild). */
  inputHashMatches: number | null;
  /** Rows left out, by reason. */
  excluded: Record<string, number>;
  /** Free lines: what was matched, what was assumed, what the reader must know. */
  facts: string[];
}

/** The README line of one export (the README lists every export written so far). */
export function readmeLine(index: ExportIndex): string {
  const matched =
    index.inputHashMatches === null
      ? ""
      : `, ${index.inputHashMatches} with the soak's exact input`;
  const excluded = Object.entries(index.excluded)
    .map(([reason, count]) => `${reason} ${count}`)
    .join(", ");
  return (
    `- \`${index.kind}/\` (${index.writtenAt}): ${index.requests} file(s)${matched}` +
    `${excluded ? `; excluded: ${excluded}` : ""}. ${index.facts.join(" ")}`
  );
}
