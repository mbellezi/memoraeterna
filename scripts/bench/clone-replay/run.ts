/**
 * Sends frozen request files (`export.ts`) to the local writer through the product's `MlxAdapter`
 * (SOAK24B repairs, card R0) and keeps every raw answer. One `--arm` per run; an arm is a name and
 * its knobs: the schema source, the helper binary, temperature, presence penalty, seed and other
 * parameter overrides. No product flow runs here (no validation, salvage or repair): each request is
 * its one first call, and the card's own analysis reads the answers.
 *
 *   npx tsx scripts/bench/clone-replay/run.ts <inputs dir> --arm <name> --out <dir>
 *       [--schema product|none|<module.ts>] [--helper <binary>] [--model-dir <dir>] [--catalog m9b4|m4b]
 *       [--temperature x] [--presence-penalty x] [--seed n] [--param key=value]... [--repeat n]
 *       [--ids a,b] [--groups a,b] [--limit n] [--owner <task id>] [--lock <file>] [--wait]
 *       [--data-root <.cache>]
 *
 * `--schema product` (the default) sends the grammar schema the product's MLX adapter derives for the
 * request's contract (`grammarSchemaForContract`): today's static grammar, or none for the source
 * judge (`grammar: false`), as the soak decoded. A schema module exports
 * `schemaForContract(contractName, answerContract, request)` and may build a per-call contract from
 * the request's `callInputs` (the modules of `scripts/bench/grammar-schema*.ts` also fit).
 *
 * A call is **faithful** only when the helper reports exactly the soak row's input tokens, else
 * **indicative**; output tokens are compared too (R7 asks both). The machine-wide local-model lock
 * (`<data-root>/f2/LOCAL_MODEL_BUSY`) is held for the whole run through
 * `scripts/relations/local-model-lock.ts`; without `--wait` the run refuses to start while the lock
 * exists or another local-model process runs (the slot plan decides when a run starts). The run is
 * resumable: a call already in `calls.ndjson` is not sent again, and a resume is refused when the
 * arm's stored manifest names another input folder, schema (module hash), writer, helper (sha256)
 * or override.
 */
import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { aiTaskRequestSchema, type AiTaskRequest, type AiTaskResult } from "@app/ai";
import {
  AtomicNoteGenerationOutputSchema,
  grammarSchemaForContract,
  KnowledgeGraphGenerationOutputSchema,
  type AiOutputContract,
  type AiOutputSchema
} from "@app/domain";

import { parseJsonOutput } from "../../../apps/desktop/src/main/services/knowledge-processing.js";
import { sourceJudgeOutputContract } from "../../../apps/desktop/src/main/services/source-relation-processing.js";
import { topicAreasOutputContract } from "../../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import { otherLocalModelJobs } from "../../spikes/topic-tree/local-model-slot.ts";
import {
  waitForModelsOutsideTheLock,
  withLocalModelLock
} from "../../relations/local-model-lock.ts";
import { arms, type ArmSpec } from "../replay-arms.ts";
import type { WriterHandle } from "../replay-runner.ts";
import { openRealWriter, type OpenedWriter } from "../writer-replay.ts";
import {
  fidelityOf,
  requestFileSchema,
  type Fidelity,
  type RequestContract,
  type RequestFile
} from "./request.ts";

// --- options -------------------------------------------------------------------------------------

export interface RunOptions {
  inputs: string;
  arm: string;
  out: string;
  schema: "product" | "none" | { module: string };
  helper: string;
  modelDir: string | null;
  catalog: string;
  overrides: Record<string, unknown>;
  repeat: number;
  ids: string[] | null;
  /** Only requests of these groups (`failed-job`, `lt-source`, `control`, `soak-job`, `random`...). */
  groups: string[] | null;
  limit: number | null;
  owner: string;
  lock: string;
  wait: boolean;
  dataRoot: string;
}

export const usage = `Usage: npx tsx scripts/bench/clone-replay/run.ts <inputs dir> --arm <name> --out <dir> [options]

  --schema product|none|<module.ts>  Grammar schema source (default product: grammarSchemaForContract)
  --helper <binary>        MLX helper (default <data-root>/../native/mlx-helper/.build/release/memora-mlx-helper)
  --model-dir <dir>        Model folder (default: the catalog arm's folder under the data root)
  --catalog m9b4|m4b       The writer (default m9b4, the soak's Qwen3.5-9B 4-bit)
  --temperature <x>        Override; so do --presence-penalty <x>, --seed <n>, --param key=value
  --repeat <n>             Calls per request (default 1)
  --ids <a,b>              Only these request ids;  --limit <n>  only the first n requests
  --groups <a,b>           Only these groups (failed-job, lt-source, control, soak-job, random, ...)
  --owner <task id>        Written in the lock file (default R0-run)
  --lock <file>            Lock file (default <data-root>/f2/LOCAL_MODEL_BUSY)
  --wait                   Wait for the lock and for other local-model processes instead of refusing
  --data-root <dir>        The main checkout's .cache (default ./.cache)`;

function coerce(value: string): unknown {
  if (value === "true") return true;
  if (value === "false") return false;
  const number = Number(value);
  return value.trim() !== "" && Number.isFinite(number) ? number : value;
}

export function parseRunOptions(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): RunOptions {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      arm: { type: "string" },
      out: { type: "string" },
      schema: { type: "string" },
      helper: { type: "string" },
      "model-dir": { type: "string" },
      catalog: { type: "string" },
      temperature: { type: "string" },
      "presence-penalty": { type: "string" },
      seed: { type: "string" },
      param: { type: "string", multiple: true },
      repeat: { type: "string" },
      ids: { type: "string" },
      groups: { type: "string" },
      limit: { type: "string" },
      owner: { type: "string" },
      lock: { type: "string" },
      wait: { type: "boolean", default: false },
      "data-root": { type: "string" }
    },
    strict: true
  });
  const inputs = positionals[0];
  if (!inputs || positionals.length !== 1) throw new Error(`Name one inputs folder.\n${usage}`);
  if (!values.arm || !/^[A-Za-z0-9._-]{1,40}$/u.test(values.arm))
    throw new Error(`--arm needs a short name (letters, digits, . _ -).\n${usage}`);
  if (!values.out) throw new Error(`--out is required.\n${usage}`);
  const number = (name: string, value: string | undefined): number | undefined => {
    if (value === undefined) return undefined;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a number.`);
    return parsed;
  };
  const whole = (name: string, value: string | undefined, fallback: number | null) => {
    if (value === undefined) return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1)
      throw new Error(`--${name} must be a positive whole number.`);
    return parsed;
  };
  const overrides: Record<string, unknown> = {};
  for (const entry of values.param ?? []) {
    const at = entry.indexOf("=");
    if (at <= 0) throw new Error(`--param needs key=value, got "${entry}".`);
    overrides[entry.slice(0, at)] = coerce(entry.slice(at + 1));
  }
  const temperature = number("temperature", values.temperature);
  if (temperature !== undefined) overrides.temperature = temperature;
  const presencePenalty = number("presence-penalty", values["presence-penalty"]);
  if (presencePenalty !== undefined) overrides.presencePenalty = presencePenalty;
  const seed = whole("seed", values.seed, null);
  if (seed !== null) overrides.seed = seed;
  const dataRoot = resolve(values["data-root"] ?? join(process.cwd(), ".cache"));
  const schemaValue = values.schema ?? "product";
  const catalog = values.catalog ?? "m9b4";
  if (!arms[catalog]) throw new Error(`--catalog must be one of ${Object.keys(arms).join(", ")}.`);
  return {
    inputs: resolve(inputs),
    arm: values.arm,
    out: resolve(values.out),
    schema:
      schemaValue === "product" || schemaValue === "none"
        ? schemaValue
        : { module: resolve(schemaValue) },
    helper: resolve(
      values.helper ??
        (env.MEMORA_MLX_HELPER_PATH?.trim() ||
          join(dataRoot, "..", "native", "mlx-helper", ".build", "release", "memora-mlx-helper"))
    ),
    modelDir: values["model-dir"] ? resolve(values["model-dir"]) : null,
    catalog,
    overrides,
    repeat: whole("repeat", values.repeat, 1) ?? 1,
    ids: values.ids
      ? values.ids
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean)
      : null,
    groups: values.groups
      ? values.groups
          .split(",")
          .map((group) => group.trim())
          .filter(Boolean)
      : null,
    limit: whole("limit", values.limit, null),
    owner: values.owner ?? "R0-run",
    lock: resolve(values.lock ?? join(dataRoot, "f2", "LOCAL_MODEL_BUSY")),
    wait: values.wait ?? false,
    dataRoot
  };
}

// --- requests and schemas ------------------------------------------------------------------------

/** The product's contract object for each contract a request file names. */
export const contractObjects: Record<RequestContract, AiOutputContract> = {
  topic_areas: topicAreasOutputContract,
  source_judge: sourceJudgeOutputContract,
  knowledge_graph: { name: "knowledge_graph", contract: KnowledgeGraphGenerationOutputSchema },
  atomic_notes: { name: "atomic_notes", contract: AtomicNoteGenerationOutputSchema }
};

/** What a schema module exports (the bench's `SchemaSource` modules fit: they ignore the extra argument). */
export type CloneSchemaSource = (
  contract: string,
  answer: AiOutputContract,
  request: RequestFile
) => AiOutputSchema | null;

export async function loadSchemaSource(schema: RunOptions["schema"]): Promise<CloneSchemaSource> {
  if (schema === "none") return () => null;
  if (schema === "product") return (_contract, answer) => grammarSchemaForContract(answer);
  const module = (await import(pathToFileURL(schema.module).href)) as {
    schemaForContract?: unknown;
    default?: unknown;
  };
  const source = module.schemaForContract ?? module.default;
  if (typeof source !== "function")
    throw new Error(`${schema.module} must export schemaForContract(contract, answer, request).`);
  return source as CloneSchemaSource;
}

/**
 * The request files of a folder (`index.json` and the `*.vectors.json` side files left out). An
 * export writes `index.json` last, so a folder without it is a kind that failed half-written: it is
 * refused rather than sent in part.
 */
export async function readRequestFiles(directory: string): Promise<RequestFile[]> {
  const entries = await readdir(directory);
  if (!entries.includes("index.json"))
    throw new Error(
      `${directory} has no index.json: its export did not finish. Re-export that kind with --replace.`
    );
  const names = entries
    .filter(
      (name) => name.endsWith(".json") && name !== "index.json" && !name.endsWith(".vectors.json")
    )
    .sort();
  const requests: RequestFile[] = [];
  for (const name of names) {
    const parsed = requestFileSchema.safeParse(
      JSON.parse(await readFile(join(directory, name), "utf8"))
    );
    if (!parsed.success)
      throw new Error(`${name} is not a request file: ${parsed.error.message.slice(0, 300)}`);
    requests.push(parsed.data);
  }
  return requests;
}

/** The request the adapter is sent: the soak's parameters under the arm's overrides. */
export function adapterRequest(
  request: RequestFile,
  overrides: Record<string, unknown>,
  outputSchema: AiOutputSchema | null
): AiTaskRequest {
  return aiTaskRequestSchema.parse({
    taskType: request.taskType,
    input: request.input,
    parameters: { ...request.parameters, ...overrides },
    operation: request.operation,
    ...(request.workloadClass ? { workloadClass: request.workloadClass } : {}),
    ...(outputSchema ? { outputSchema } : {})
  });
}

// --- the lock ------------------------------------------------------------------------------------

export class RunRefusal extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "RunRefusal";
  }
}

/**
 * Refuses while the local-model lock exists (another run holds the slot) or another local-model
 * process runs; the run never waits unless `--wait` says so.
 */
export async function assertSlotFree(lock: string, others: () => string[]): Promise<void> {
  let holder: string | null = null;
  try {
    holder = (await readFile(lock, "utf8")).split("\n", 1)[0]?.trim() ?? "";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (holder !== null)
    throw new RunRefusal(`The local-model lock ${lock} is held (${holder || "no owner line"}).`);
  const running = others();
  if (running.length > 0)
    throw new RunRefusal(`Other local-model processes run:\n  ${running.join("\n  ")}`);
}

// --- records -------------------------------------------------------------------------------------

export interface CallRecord {
  key: string;
  requestId: string;
  kind: RequestFile["kind"];
  group: string;
  repeat: number;
  arm: string;
  parameters: Record<string, unknown>;
  schemaOffered: boolean;
  schemaMode: string | null;
  grammar: unknown;
  inputTokens: number | null;
  outputTokens: number | null;
  soakRowId: string | null;
  soakInputTokens: number | null;
  soakOutputTokens: number | null;
  /** The rebuilt input hashed to the soak row's (from the export). */
  soakInputHashMatch: boolean | null;
  fidelity: Fidelity;
  outputTokensMatch: boolean | null;
  output: string;
  /** The answer is one JSON document as it stands. */
  jsonParses: boolean;
  /** The product's lenient reading (`parseJsonOutput`) finds a JSON value. */
  productParses: boolean;
  error: string | null;
  wallMs: number;
  ttftMs: number | null;
  at: string;
}

const answerText = (output: unknown): string =>
  typeof output === "string" ? output : (JSON.stringify(output) ?? "");

function parses(read: () => unknown): boolean {
  try {
    read();
    return true;
  } catch {
    return false;
  }
}

export const callKey = (requestId: string, repeat: number) => `${requestId}#${repeat}`;

/** One call: the request sent, the answer kept, the fidelity read. Never throws (errors are recorded). */
export async function replayCall(args: {
  writer: Pick<WriterHandle, "call" | "supportsSchema">;
  request: RequestFile;
  repeat: number;
  arm: string;
  overrides: Record<string, unknown>;
  schemaSource: CloneSchemaSource;
  clock?: () => number;
  now?: () => Date;
}): Promise<CallRecord> {
  const { writer, request, repeat } = args;
  const clock = args.clock ?? (() => performance.now());
  const answer = contractObjects[request.contract];
  const offered = writer.supportsSchema()
    ? args.schemaSource(request.contract, answer, request)
    : null;
  const sent = adapterRequest(request, args.overrides, offered);
  const started = clock();
  let firstTextAt: number | null = null;
  const base = {
    key: callKey(request.id, repeat),
    requestId: request.id,
    kind: request.kind,
    group: request.group,
    repeat,
    arm: args.arm,
    parameters: sent.parameters,
    schemaOffered: offered !== null,
    soakRowId: request.soak?.rowId ?? null,
    soakInputTokens: request.soak?.inputTokens ?? null,
    soakOutputTokens: request.soak?.outputTokens ?? null,
    soakInputHashMatch: request.soak?.inputHashMatch ?? null,
    at: (args.now?.() ?? new Date()).toISOString()
  };
  let result: AiTaskResult;
  try {
    result = await writer.call(sent, () => {
      firstTextAt ??= clock();
    });
  } catch (error) {
    return {
      ...base,
      schemaMode: null,
      grammar: null,
      inputTokens: null,
      outputTokens: null,
      fidelity: "indicative",
      outputTokensMatch: null,
      output: "",
      jsonParses: false,
      productParses: false,
      error: error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : "error",
      wallMs: clock() - started,
      ttftMs: null
    };
  }
  const output = answerText(result.output);
  const inputTokens = result.inputTokens ?? null;
  const outputTokens = result.outputTokens ?? null;
  return {
    ...base,
    schemaMode: result.schemaMode ?? null,
    grammar: result.requestOptions?.grammar ?? null,
    inputTokens,
    outputTokens,
    fidelity: fidelityOf(inputTokens, base.soakInputTokens),
    outputTokensMatch:
      outputTokens === null || base.soakOutputTokens === null
        ? null
        : outputTokens === base.soakOutputTokens,
    output,
    jsonParses: parses(() => JSON.parse(output)),
    productParses: parses(() => parseJsonOutput(output)),
    error: null,
    wallMs: clock() - started,
    ttftMs: firstTextAt === null ? null : firstTextAt - started
  };
}

/** The counts `summary.json` holds. */
export function summarizeCalls(records: readonly CallRecord[]) {
  const count = (test: (record: CallRecord) => boolean) => records.filter(test).length;
  const modes: Record<string, number> = {};
  for (const record of records) {
    const mode = record.schemaMode ?? "error";
    modes[mode] = (modes[mode] ?? 0) + 1;
  }
  return {
    calls: records.length,
    errors: count((record) => record.error !== null),
    faithful: count((record) => record.fidelity === "faithful"),
    indicative: count((record) => record.fidelity === "indicative"),
    outputTokensMatch: count((record) => record.outputTokensMatch === true),
    jsonParses: count((record) => record.jsonParses),
    productParses: count((record) => record.productParses),
    schemaModes: modes
  };
}

async function readDone(path: string): Promise<CallRecord[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as CallRecord);
}

async function sha256File(path: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

/** What makes an arm's calls comparable: every call of one `calls.ndjson` was made under it. */
export interface ArmIdentity {
  inputs: string;
  schema: string;
  /** The schema module's sha256 (null for `product` and `none`). */
  schemaSha256: string | null;
  catalog: string;
  modelDir: string;
  helperSha256: string;
  overrides: Record<string, unknown>;
}

async function readManifest(path: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Refuses to resume an arm whose stored manifest differs from this run's identity (or is missing):
 * the kept calls were made under another helper, schema, writer, input folder or override.
 */
export function assertSameArm(
  arm: string,
  stored: Record<string, unknown> | null,
  identity: ArmIdentity
): void {
  // Key order does not matter (`--param a=1 --param b=2` and the reverse are one arm).
  const canonical = (value: unknown): string =>
    JSON.stringify(value ?? null, (_key, item: unknown) =>
      typeof item === "object" && item !== null && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).toSorted(([a], [b]) => a.localeCompare(b)))
        : item
    );
  const differs = stored
    ? (Object.keys(identity) as Array<keyof ArmIdentity>).filter(
        (key) => canonical(stored[key]) !== canonical(identity[key])
      )
    : ["manifest.json"];
  if (differs.length > 0)
    throw new RunRefusal(
      `The arm "${arm}" already holds calls made under another configuration (${differs.join(", ")} ` +
        "differ): name a new --arm, or move the old arm's folder aside."
    );
}

export interface RunDependencies {
  openWriter(arm: ArmSpec, modelDir: string, helperPath: string): Promise<OpenedWriter>;
  /** Holds the local-model lock while `work` runs (refusing or waiting first, per the options). */
  withSlot<T>(options: RunOptions, work: () => Promise<T>): Promise<T>;
  log(message: string): void;
}

export const defaultRunDependencies: RunDependencies = {
  openWriter: (arm, modelDir, helperPath) => openRealWriter(arm, modelDir, helperPath),
  async withSlot<T>(options: RunOptions, work: () => Promise<T>): Promise<T> {
    if (!options.wait) await assertSlotFree(options.lock, otherLocalModelJobs);
    return withLocalModelLock(
      {
        path: options.lock,
        owner: options.owner,
        onWait: (path) => console.info(`Waiting for ${path} to disappear`)
      },
      async () => {
        await waitForModelsOutsideTheLock(otherLocalModelJobs, {
          onWait: (jobs) =>
            console.info(`Waiting for other local-model processes:\n  ${jobs.join("\n  ")}`)
        });
        return work();
      }
    );
  },
  log: (message) => console.info(`[clone-replay run] ${message}`)
};

export async function runReplay(
  options: RunOptions,
  deps: RunDependencies = defaultRunDependencies
): Promise<{ directory: string; sent: number; skipped: number }> {
  let requests = await readRequestFiles(options.inputs);
  if (options.ids) {
    const wanted = new Set(options.ids);
    requests = requests.filter((request) => wanted.has(request.id));
  }
  if (options.groups) {
    const wanted = new Set(options.groups);
    requests = requests.filter((request) => wanted.has(request.group));
  }
  if (options.limit !== null) requests = requests.slice(0, options.limit);
  if (requests.length === 0) throw new Error(`No request file to send in ${options.inputs}.`);
  const arm = arms[options.catalog]!;
  const modelDir = options.modelDir ?? join(options.dataRoot, arm.directory);
  await stat(modelDir).catch(() => {
    throw new Error(`The model folder ${modelDir} does not exist.`);
  });
  await stat(options.helper).catch(() => {
    throw new Error(`The helper ${options.helper} does not exist.`);
  });
  const schemaSource = await loadSchemaSource(options.schema);
  const directory = join(options.out, options.arm);
  await mkdir(directory, { recursive: true });
  const callsPath = join(directory, "calls.ndjson");
  const done = new Set((await readDone(callsPath)).map((record) => record.key));
  const pending = requests.flatMap((request) =>
    Array.from({ length: options.repeat }, (_, repeat) => ({ request, repeat })).filter(
      ({ request: item, repeat }) => !done.has(callKey(item.id, repeat))
    )
  );
  const identity: ArmIdentity = {
    inputs: options.inputs,
    schema: typeof options.schema === "string" ? options.schema : options.schema.module,
    schemaSha256:
      typeof options.schema === "string" ? null : await sha256File(options.schema.module),
    catalog: options.catalog,
    modelDir,
    helperSha256: await sha256File(options.helper),
    overrides: options.overrides
  };
  const manifestPath = join(directory, "manifest.json");
  // A resumed arm keeps its calls only under the configuration that made them: summary.json totals
  // every record under one manifest, so a changed helper, schema, writer or override is refused.
  if (done.size > 0) assertSameArm(options.arm, await readManifest(manifestPath), identity);
  const manifest = {
    arm: options.arm,
    requests: requests.length,
    repeat: options.repeat,
    helper: options.helper,
    ...identity,
    startedAt: new Date().toISOString()
  };
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  deps.log(`${pending.length} call(s) to send, ${done.size} already done: ${directory}`);
  if (pending.length > 0)
    await deps.withSlot(options, async () => {
      const writer = await deps.openWriter(arm, modelDir, options.helper);
      try {
        for (const { request, repeat } of pending) {
          const record = await replayCall({
            writer,
            request,
            repeat,
            arm: options.arm,
            overrides: options.overrides,
            schemaSource
          });
          await appendFile(callsPath, `${JSON.stringify(record)}\n`);
          deps.log(
            `${record.key}: ${
              record.error ??
              `${record.schemaMode} in ${String(record.inputTokens)} (soak ${String(record.soakInputTokens)}) ` +
                `out ${String(record.outputTokens)}, ${record.fidelity}, json ${record.productParses ? "ok" : "invalid"}`
            }`
          );
        }
      } finally {
        await writer.dispose();
      }
    });
  const records = await readDone(callsPath);
  await writeFile(
    join(directory, "summary.json"),
    `${JSON.stringify({ ...manifest, finishedAt: new Date().toISOString(), ...summarizeCalls(records) }, null, 2)}\n`
  );
  return { directory, sent: pending.length, skipped: done.size };
}

export async function main(argv: readonly string[]): Promise<void> {
  const result = await runReplay(parseRunOptions(argv));
  console.info(`Sent ${result.sent} call(s) (${result.skipped} already done): ${result.directory}`);
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(`[clone-replay run] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
