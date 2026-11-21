/**
 * The arm runner (spec 4.3 "Arms and order", "Per-arm cap", "Helper and credential"; F6 T182): one command per arm. It
 * builds the golden runner's environment, checks everything that can be checked before the arm spends a token, makes
 * the arm's cassette, holds the machine lock, runs the app once and files the arm's record under
 * `<root>/.cache/f6/ab/<run>/<arm>/` (a rerun after a void is `<arm>.2`):
 *
 *   arm.json            the commit, the env lines, the cap, the cassette, the helper's sha256, the attestations
 *   app.log             the app's output (breaker moves are read from it)
 *   golden-summary.json the golden runner's `summary.json`, copied
 *   cassette/           the arm's cassette: empty for A1, a stripped copy of A1's (extraction mode) for the others
 *   export.json         written afterwards by `ab:ingestion --export`, from the arm's scratch database
 *
 * It refuses, with a named reason and a non-zero exit, rather than guess: a run with no registered commit or a worktree
 * on another commit, an arm that already has a valid attempt or two attempts, a stripped arm whose A1 is missing or
 * void, a cassette or a scratch folder that already exists (every arm starts from a fresh copy), a profile outside the
 * scratch folder of the run, a helper whose sha256 is not named, a ranker re-validation or a credential sync nobody
 * attests, a cumulative stop already reached, and a lock held by anyone else. It never reads `.env` or a credential
 * file, never touches a profile under `.cache/profiles/`, and the only thing it starts is the DEV app of the checkout it
 * runs in, with a scratch `MEMORA_USER_DATA_DIR`. Planning (the default) writes and starts nothing.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { z } from "zod";

import {
  createNonRegressionCassette,
  type NonRegressionReport
} from "../golden/cassette-nonreg.ts";
import {
  armNames,
  armSpecs,
  cumulativeStopTokens,
  goldenArmEnvironment,
  type ArmName
} from "./ingestion-ab-registration.ts";

export class ArmRunnerError extends Error {
  public readonly exitCode: number;
  public constructor(message: string, exitCode = 1) {
    super(message);
    this.name = "ArmRunnerError";
    this.exitCode = exitCode;
  }
}

/** Exit codes of `--arm`: 0 the arm ran and its record is filed; 1 refused; 3 the cumulative stop; 4 the run failed; 5 the lock. */
export const armExitCodes = {
  ok: 0,
  refused: 1,
  cumulativeStop: 3,
  appFailed: 4,
  lockHeld: 5
} as const;

export const runRecordSchema = z.object({
  format: z.literal("memora-ab-run"),
  version: z.literal(1),
  run: z.string(),
  /** The one build commit of every arm (the merge holding T183 and, if O1 called for it, T184). */
  commit: z.string().regex(/^[0-9a-f]{40}$/u),
  createdAt: z.string(),
  helperSha256: z.string().regex(/^[0-9a-f]{64}$/u),
  /** The floor threshold in force (O1's output) and where it came from. */
  floorThreshold: z.number().min(0).max(1),
  floorSource: z.string(),
  /** F4's recorded golden-small run's no-lever R30 (O1's dry run), for 4.3's no-control rule. */
  noLeverDryRun: z.number().nullable(),
  cumulativeStopTokens: z.number().int().positive(),
  /** CA1's folder, relative to the root. */
  ca1: z.string()
});
export type RunRecord = z.infer<typeof runRecordSchema>;

export const armRecordSchema = z.object({
  format: z.literal("memora-ab-arm"),
  version: z.literal(1),
  run: z.string(),
  arm: z.enum(armNames),
  attempt: z.union([z.literal(1), z.literal(2)]),
  capDoubled: z.boolean(),
  commit: z.string(),
  root: z.string(),
  profile: z.string(),
  /** The env lines of the golden runner (nothing secret among them). */
  env: z.record(z.string(), z.string()),
  cap: z.number().int().positive(),
  graphWindow: z.enum(["off", "10500", "7000"]),
  cassette: z.string(),
  ca1: z.string().nullable(),
  helperSha256: z.string().regex(/^[0-9a-f]{64}$/u),
  attestations: z.object({ rankerValidated: z.boolean(), credentialSynced: z.boolean() }),
  cumulativeBefore: z.number().int().nonnegative(),
  cumulativeStopTokens: z.number().int().positive(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  exitCode: z.number().nullable(),
  summary: z.string().nullable()
});
export type ArmRecord = z.infer<typeof armRecordSchema>;

const runIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/u;

export function abFolder(root: string, run: string): string {
  if (!runIdPattern.test(run)) throw new ArmRunnerError(`--run must match ${runIdPattern}`);
  return join(resolve(root), ".cache", "f6", "ab", run);
}

export const armFolderName = (arm: ArmName, attempt: 1 | 2): string =>
  attempt === 1 ? arm : `${arm}.2`;

/** The scratch folder an arm's profile clone must be: `.cache/f6/scratch/ab/<run>/<arm>[.2]` of the root. */
export function scratchFolder(root: string, run: string, arm: ArmName, attempt: 1 | 2): string {
  return join(resolve(root), ".cache", "f6", "scratch", "ab", run, armFolderName(arm, attempt));
}

export async function readRunRecord(root: string, run: string): Promise<RunRecord> {
  const path = join(abFolder(root, run), "run.json");
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new ArmRunnerError(
      `the run ${run} has no run.json: write the commit, the helper and the floor threshold first (--init-run)`
    );
  }
  const parsed = runRecordSchema.safeParse(JSON.parse(text));
  if (!parsed.success)
    throw new ArmRunnerError(`${path} is not a run record: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

/** The arm attempts already filed under a run: their records, in attempt order. */
export async function readArmAttempts(
  root: string,
  run: string,
  arm: ArmName
): Promise<
  Array<{ dir: string; record: ArmRecord; summaryStatus: string | null; liveTokens: number }>
> {
  const result: Array<{
    dir: string;
    record: ArmRecord;
    summaryStatus: string | null;
    liveTokens: number;
  }> = [];
  for (const attempt of [1, 2] as const) {
    const dir = join(abFolder(root, run), armFolderName(arm, attempt));
    if (!existsSync(join(dir, "arm.json"))) continue;
    const record = armRecordSchema.parse(JSON.parse(await readFile(join(dir, "arm.json"), "utf8")));
    let summaryStatus: string | null = null;
    let liveTokens = 0;
    const summaryPath = join(dir, "golden-summary.json");
    if (existsSync(summaryPath)) {
      const summary = JSON.parse(await readFile(summaryPath, "utf8")) as {
        status?: string;
        cassette?: { liveTokens?: number };
      };
      summaryStatus = summary.status ?? null;
      liveTokens = Number(summary.cassette?.liveTokens ?? 0);
    }
    result.push({ dir, record, summaryStatus, liveTokens });
  }
  return result;
}

/** Live tokens spent so far by every attempt of every arm of the run (the cumulative stop reads it). */
export async function cumulativeTokens(root: string, run: string): Promise<number> {
  let total = 0;
  for (const arm of armNames)
    for (const attempt of await readArmAttempts(root, run, arm)) total += attempt.liveTokens;
  return total;
}

export interface ArmRequest {
  root: string;
  run: string;
  arm: ArmName;
  /** The arm's scratch profile clone (its `MEMORA_USER_DATA_DIR`), made by the orchestrator. */
  profile: string;
  helperSha256: string;
  attestRankerValidated: boolean;
  attestCredentialSynced: boolean;
  /** Raises the cumulative stop (the orchestrator's decision, never lower than the registered 3.5M). */
  cumulativeStop?: number | undefined;
  /** The worktree's HEAD, injected by tests; the command reads it with git. */
  head?: string | undefined;
  /** The machine lock file; the main checkout's `.cache/f2/LOCAL_MODEL_BUSY` unless a test names another. */
  lockFile?: string | undefined;
}

export interface ArmPlan {
  run: RunRecord;
  record: ArmRecord;
  folder: string;
  cassetteDir: string;
  cassetteAbsolute: string;
  scratch: string;
  env: Record<string, string>;
  /** The command line the runner will start (it starts nothing in a plan). */
  command: string;
  strip: NonRegressionReport | null;
  /** Everything checked, in words, for the plan's print-out. */
  checks: string[];
}

const hex64 = /^[0-9a-f]{64}$/u;

async function isInside(parent: string, child: string): Promise<boolean> {
  const inside = relative(parent, child);
  return inside !== "" && inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

async function headOf(root: string): Promise<string> {
  const output = await new Promise<string>((resolveOutput, reject) => {
    const child = spawn("git", ["rev-parse", "HEAD"], { cwd: root });
    let text = "";
    child.stdout.on("data", (chunk: Buffer) => (text += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolveOutput(text.trim()) : reject(new Error("git rev-parse HEAD failed"))
    );
  });
  return output;
}

/** Plans an arm: every precondition, the env lines, the cassette (a dry run of the strip) and the command. Writes nothing. */
export async function planArm(request: ArmRequest): Promise<ArmPlan> {
  const checks: string[] = [];
  const root = resolve(request.root);
  const run = await readRunRecord(root, request.run);
  const spec = armSpecs[request.arm];

  if (!hex64.test(request.helperSha256))
    throw new ArmRunnerError(
      "--helper-sha256 must name the helper of record (64 hex characters): the arm report names it"
    );
  if (run.helperSha256 !== request.helperSha256)
    throw new ArmRunnerError(
      `the helper ${request.helperSha256.slice(0, 8)} is not the run's registered ${run.helperSha256.slice(0, 8)}`
    );
  checks.push(`helper ${request.helperSha256.slice(0, 8)} is the run's`);
  if (!request.attestRankerValidated)
    throw new ArmRunnerError(
      "--ranker-validated is required: the clone's ranker is re-validated on the helper of record (D25) before every arm"
    );
  if (!request.attestCredentialSynced)
    throw new ArmRunnerError(
      "--credential-synced is required: the Codex entry is synced from env-g-m2b (D18) before every arm"
    );
  checks.push("ranker re-validation and credential sync attested");

  const head = request.head ?? (await headOf(root));
  if (head !== run.commit)
    throw new ArmRunnerError(
      `the worktree is on ${head.slice(0, 8)}, not the run's build commit ${run.commit.slice(0, 8)}: one commit for every arm`
    );
  checks.push(`the worktree is on the run's build commit ${run.commit.slice(0, 8)}`);

  const previous = await readArmAttempts(root, request.run, request.arm);
  let attempt: 1 | 2 = 1;
  let capDoubled = false;
  if (previous.length > 0) {
    const first = previous[0]!;
    if (previous.length > 1)
      throw new ArmRunnerError(`${request.arm} has run twice: an arm runs again once at most`);
    if (first.record.finishedAt === null || first.summaryStatus === null)
      throw new ArmRunnerError(
        `${request.arm}'s first attempt has no finished record: finish or classify it before a rerun`
      );
    // Only a void arm runs again; the classification is the report's, read from the arm folder's own classification.
    const classification = join(first.dir, "validity.json");
    if (!existsSync(classification))
      throw new ArmRunnerError(
        `${request.arm}'s first attempt is not classified: run --arm-report first (a rerun is for a void arm only)`
      );
    const validity = JSON.parse(await readFile(classification, "utf8")) as {
      valid?: boolean;
      reasons?: Array<{ kind: string }>;
    };
    if (validity.valid !== false)
      throw new ArmRunnerError(`${request.arm}'s first attempt is valid: it does not run again`);
    attempt = 2;
    capDoubled = (validity.reasons ?? []).some((reason) => reason.kind === "token_limit");
  }
  checks.push(
    `${request.arm} attempt ${attempt}${capDoubled ? ", the cap doubled after a token_limit" : ""}`
  );
  const cap = capDoubled ? spec.maxLiveTokens * 2 : spec.maxLiveTokens;

  if (request.arm !== "A1") {
    const a1 = await readArmAttempts(root, request.run, "A1");
    const validA1 = a1.find((candidate) => existsSync(join(candidate.dir, "validity.json")));
    if (!validA1)
      throw new ArmRunnerError("A1 has no classified record: a stripped arm needs A1's cassette");
    const verdicts = await Promise.all(
      a1.map(async (candidate) =>
        existsSync(join(candidate.dir, "validity.json"))
          ? (JSON.parse(await readFile(join(candidate.dir, "validity.json"), "utf8")) as {
              valid?: boolean;
            })
          : { valid: false }
      )
    );
    if (!verdicts.some((verdict) => verdict.valid === true))
      throw new ArmRunnerError(
        "A1 is not valid (CA1 must pass the replayable check): a stripped arm needs a valid A1"
      );
    checks.push("A1 is valid: CA1 is replayable");
  } else if (existsSync(join(abFolder(root, request.run), run.ca1)))
    throw new ArmRunnerError(`${run.ca1} already exists: A1 records into an empty CA1`);

  const folder = join(abFolder(root, request.run), armFolderName(request.arm, attempt));
  if (existsSync(folder))
    throw new ArmRunnerError(
      `${relative(root, folder)} already exists: every arm starts from a fresh folder`
    );
  const cassetteAbsolute = join(folder, "cassette");
  const cassetteDir = relative(root, cassetteAbsolute);
  const scratch = scratchFolder(root, request.run, request.arm, attempt);
  const profile = resolve(request.profile);
  if (profile !== scratch)
    throw new ArmRunnerError(
      `the profile must be the arm's own scratch clone ${relative(root, scratch)}, not ${request.profile}: each arm on its own fresh clone of env-g, migrated`
    );
  if (!(await isInside(join(root, ".cache", "f6", "scratch", "ab"), profile)))
    throw new ArmRunnerError("the profile is outside .cache/f6/scratch/ab/");
  if (profile.includes(`${sep}.cache${sep}profiles${sep}`))
    throw new ArmRunnerError("a profile under .cache/profiles/ is never an arm's");
  let profileStat;
  try {
    profileStat = await stat(profile);
  } catch {
    throw new ArmRunnerError(
      `the clone ${relative(root, profile)} does not exist: clone env-g there and migrate it first`
    );
  }
  if (!profileStat.isDirectory())
    throw new ArmRunnerError(`${relative(root, profile)} is not a folder`);
  checks.push(`the clone is ${relative(root, profile)}`);

  const stop = Math.max(request.cumulativeStop ?? run.cumulativeStopTokens, cumulativeStopTokens);
  const before = await cumulativeTokens(root, request.run);
  if (before >= stop)
    throw new ArmRunnerError(
      `the cumulative stop is reached: ${before} live tokens spent against ${stop}; the orchestrator raises the stop (--cumulative-stop) and resumes`,
      armExitCodes.cumulativeStop
    );
  checks.push(`cumulative live tokens ${before} are under the stop ${stop}`);

  let strip: NonRegressionReport | null = null;
  const ca1 = request.arm === "A1" ? null : join(abFolder(root, request.run), run.ca1);
  if (ca1) {
    // A dry run: the same classification as the copy the launch makes; `--strict` refuses an entry no rule names.
    strip = await createNonRegressionCassette({
      base: ca1,
      out: cassetteAbsolute,
      workspaceRoot: root,
      strict: true,
      dryRun: true,
      mode: "extraction"
    });
    if (strip.entries.stripped === 0)
      throw new ArmRunnerError(
        "CA1 holds none of the six extraction operations: it is not a recording the arms can strip"
      );
    checks.push(
      `CA1 strips by the extraction family: ${strip.entries.stripped} entries out, ${strip.entries.kept} kept`
    );
  }

  const env: Record<string, string> = {
    MEMORA_USER_DATA_DIR: profile,
    MEMORA_WORKSPACE_ROOT: root,
    MEMORA_WINDOW_BACKGROUND: "1",
    ...goldenArmEnvironment,
    MEMORA_AI_CASSETTE_DIR: cassetteDir,
    MEMORA_GOLDEN_RUN: "scripts/golden/manifest.json",
    MEMORA_GOLDEN_MAX_TOKENS: String(cap),
    MEMORA_GRAPH_WINDOW: spec.graphWindow
  };
  const record: ArmRecord = {
    format: "memora-ab-arm",
    version: 1,
    run: request.run,
    arm: request.arm,
    attempt,
    capDoubled,
    commit: run.commit,
    root,
    profile,
    env,
    cap,
    graphWindow: spec.graphWindow,
    cassette: cassetteDir,
    ca1: ca1 ? relative(root, ca1) : null,
    helperSha256: request.helperSha256,
    attestations: { rankerValidated: true, credentialSynced: true },
    cumulativeBefore: before,
    cumulativeStopTokens: stop,
    startedAt: "",
    finishedAt: null,
    exitCode: null,
    summary: null
  };
  return {
    run,
    record,
    folder,
    cassetteDir,
    cassetteAbsolute,
    scratch,
    env,
    command: `cd ${root} && env ${Object.entries(env)
      .map(([name, value]) => `${name}=${value}`)
      .join(" ")} npm run dev -w @app/desktop`,
    strip,
    checks
  };
}

// --- Running an arm ----------------------------------------------------------------------------------------------------

export interface RunDeps {
  now: () => Date;
  pid: () => number;
  /** Starts the DEV app with this env and waits for it to exit; its output goes to `logPath`. */
  startApp: (input: { cwd: string; env: Record<string, string>; logPath: string }) => Promise<{
    exitCode: number | null;
  }>;
}

export const realRunDeps: RunDeps = {
  now: () => new Date(),
  pid: () => process.pid,
  startApp: async ({ cwd, env, logPath }) => {
    const { openSync, closeSync } = await import("node:fs");
    const log = openSync(logPath, "a");
    try {
      return await new Promise<{ exitCode: number | null }>((resolveExit, reject) => {
        // A new session (detached), so the arm's life does not hang on this command's terminal.
        const child = spawn("npm", ["run", "dev", "-w", "@app/desktop"], {
          cwd,
          env: { ...process.env, ...env },
          detached: true,
          stdio: ["ignore", log, log]
        });
        child.on("error", reject);
        child.on("close", (code) => resolveExit({ exitCode: code }));
      });
    } finally {
      closeSync(log);
    }
  }
};

/**
 * The one machine lock is the main checkout's (`.cache/f2/LOCAL_MODEL_BUSY`), also from a worktree: the parent of the
 * repository's common git directory.
 */
export async function defaultLockFile(root: string): Promise<string> {
  const common = await new Promise<string>((resolveOutput, reject) => {
    const child = spawn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: root
    });
    let text = "";
    child.stdout.on("data", (chunk: Buffer) => (text += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolveOutput(text.trim())
        : reject(new Error("git rev-parse --git-common-dir failed"))
    );
  });
  return join(dirname(common), ".cache", "f2", "LOCAL_MODEL_BUSY");
}

/**
 * The machine lock (`.cache/f2/LOCAL_MODEL_BUSY`): taken when absent with `<id> pid <pid> run <id>`, never waited for,
 * released only if it still holds this arm's line. A lock held by anyone else refuses the arm.
 */
export async function takeLock(
  path: string,
  id: string,
  pid: number
): Promise<() => Promise<void>> {
  if (existsSync(path)) {
    const held = (await readFile(path, "utf8")).trim();
    throw new ArmRunnerError(
      `the machine lock is held (${held}): never waited for, report`,
      armExitCodes.lockHeld
    );
  }
  const line = `${id} pid ${pid} run ${id}`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${line}\n`, { flag: "wx" });
  return async () => {
    try {
      if ((await readFile(path, "utf8")).trim() === line)
        await rename(path, `${path}.released-${Date.now()}`);
    } catch {
      // Nothing to release.
    }
  };
}

/** The newest golden run folder whose summary started at or after `since`. */
export async function findGoldenSummary(root: string, since: Date): Promise<string | null> {
  const runs = join(resolve(root), ".cache", "golden", "runs");
  if (!existsSync(runs)) return null;
  const found: Array<{ path: string; at: number }> = [];
  for (const name of await readdir(runs)) {
    const path = join(runs, name, "summary.json");
    if (!existsSync(path)) continue;
    const startedAt = Date.parse(
      (JSON.parse(await readFile(path, "utf8")) as { startedAt?: string }).startedAt ?? ""
    );
    if (Number.isFinite(startedAt) && startedAt >= since.getTime() - 1_000)
      found.push({ path, at: startedAt });
  }
  found.sort((a, b) => b.at - a.at);
  return found[0]?.path ?? null;
}

export interface ArmRunResult {
  plan: ArmPlan;
  exitCode: number;
  summaryPath: string | null;
  message: string;
}

/**
 * Runs one arm: plan, folder, cassette, lock, app, summary, record. The arm's validity is the report's to say
 * (`--arm-report`); a run whose app failed or left no summary is exit 4 and its record says so.
 */
export async function runArm(
  request: ArmRequest,
  deps: RunDeps = realRunDeps
): Promise<ArmRunResult> {
  const plan = await planArm(request);
  const root = resolve(request.root);
  const id = `AB-${request.run}-${request.arm}${plan.record.attempt === 2 ? ".2" : ""}`;
  const release = await takeLock(request.lockFile ?? (await defaultLockFile(root)), id, deps.pid());
  try {
    await mkdir(plan.folder, { recursive: true });
    if (plan.record.ca1)
      await createNonRegressionCassette({
        base: join(root, plan.record.ca1),
        out: plan.cassetteAbsolute,
        workspaceRoot: root,
        strict: true,
        mode: "extraction"
      });
    const startedAt = deps.now();
    const record: ArmRecord = { ...plan.record, startedAt: startedAt.toISOString() };
    await writeFile(join(plan.folder, "arm.json"), `${JSON.stringify(record, null, 2)}\n`);
    const logPath = join(plan.folder, "app.log");
    const { exitCode } = await deps.startApp({ cwd: root, env: plan.env, logPath });
    const summaryPath = await findGoldenSummary(root, startedAt);
    let copied: string | null = null;
    if (summaryPath) {
      const target = join(plan.folder, "golden-summary.json");
      await writeFile(target, await readFile(summaryPath));
      copied = basename(target);
    }
    await writeFile(
      join(plan.folder, "arm.json"),
      `${JSON.stringify({ ...record, finishedAt: deps.now().toISOString(), exitCode, summary: copied }, null, 2)}\n`
    );
    if (!copied)
      return {
        plan,
        exitCode: armExitCodes.appFailed,
        summaryPath: null,
        message: `${request.arm}: the app exited (${exitCode}) and left no golden summary since ${startedAt.toISOString()}; see ${relative(root, logPath)}`
      };
    return {
      plan,
      exitCode: armExitCodes.ok,
      summaryPath: join(plan.folder, "golden-summary.json"),
      message: `${request.arm}: filed under ${relative(root, plan.folder)}; next: ab:ingestion -- --export, then --arm-report`
    };
  } finally {
    await release();
  }
}
