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
 *   cap                 the arm's cap file (F6 D54, `MEMORA_GOLDEN_MAX_TOKENS_FILE`): absent until `--raise-cap` writes it;
 *                       the app re-reads it at every check and it only raises the cap (named only on a build that holds
 *                       golden-token-cap.ts)
 *   cap-raises.json     every raise `--raise-cap` filed, written only by it, under cap-raises.lock (never in arm.json)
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
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { defaultDecisionsLimits } from "@app/ai";
import { z } from "zod";

import { parseLiveTokenCap } from "../../apps/desktop/src/main/services/golden-token-cap.ts";
import { goldenRecordLanesName } from "../../apps/desktop/src/main/services/topics-e2e/record-retry.ts";
import { otherLocalModelJobs } from "../spikes/topic-tree/local-model-slot.ts";
import {
  createNonRegressionCassette,
  type NonRegressionReport
} from "../golden/cassette-nonreg.ts";
import { parseArmExport } from "./ingestion-ab-export.ts";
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

/**
 * Exit codes of `--arm` (and of every mode that meets the same stop): 0 the arm ran and its record is filed; 1 refused
 * (a named reason, no state changed); 3 the cumulative stop; 4 the run failed (no summary); 5 the machine lock or another
 * local-model process; 6 the paid Decisions route was used: a hard stop of the whole A/B (D53 R8), nothing clears it by a flag.
 */
export const armExitCodes = {
  ok: 0,
  refused: 1,
  cumulativeStop: 3,
  appFailed: 4,
  lockHeld: 5,
  paidRoute: 6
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
  /** Where the no-lever R30 came from (O1's naming of the recorded golden-small run); null when there is none. */
  noLeverSource: z.string().nullable().default(null),
  cumulativeStopTokens: z.number().int().positive()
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
  /** Every name in the child's environment (values only for `env`, the arm's own lines): nothing else reached it. */
  childEnvironment: z.array(z.string()).optional(),
  /** The lanes the record runs under (index.ts `goldenRecordLanes`): the product's with the breaker at its top. */
  lanes: z.string().optional(),
  /** The wall-clock stop in force, and how the app ended: exit, done, wall-clock, signal:<name>, arm-finish. */
  maxWallMinutes: z.number().positive().optional(),
  stoppedBy: z.string().nullable().optional(),
  /** The app's process group (the child is its own group leader), filed at launch: --arm-finish refuses while it lives. */
  pgid: z.number().int().positive().nullable().optional(),
  /** The machine's boot time (seconds, `sysctl kern.boottime`) when the group was filed: a pgid of an earlier boot is gone. */
  bootTime: z.number().int().positive().nullable().optional(),
  /**
   * The group leader as `ps` reported it just after the spawn: its start time (`ps -o lstart=`, stable whatever title npm
   * gives the process) and its command line. --arm-finish compares the live leader's start time with this one.
   */
  leaderStart: z.string().nullable().optional(),
  leaderCommand: z.string().nullable().optional(),
  cumulativeBefore: z.number().int().nonnegative(),
  cumulativeStopTokens: z.number().int().positive(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  exitCode: z.number().nullable(),
  summary: z.string().nullable()
});
export type ArmRecord = z.infer<typeof armRecordSchema>;

/** The arm's cap file, in its record folder (`MEMORA_GOLDEN_MAX_TOKENS_FILE` of the child). */
export const capFileName = "cap";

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

/** The names a child inherits from the launching shell; everything else is dropped (review M2). */
export const inheritedEnvironment: readonly string[] = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TMP",
  "TEMP",
  "TERM",
  "LANG",
  "LANGUAGE",
  "__CF_USER_TEXT_ENCODING"
];
export const inheritedPrefixes: readonly string[] = ["LC_"];
/** A name the launching shell may not hold unless the arm sets it itself: a knob, a key, a route. */
export const refusedEnvironmentPattern = /^(MEMORA_|OPENAI|OPENAPI)/u;

/**
 * The child's whole environment: the allowlist from the launching shell plus the arm's own lines. It refuses, naming
 * them (never their values), a `MEMORA_*`, `OPENAI*` or `OPENAPI*` variable the shell holds that the arm does not set.
 */
export function childEnvironment(
  parent: Readonly<Record<string, string | undefined>>,
  own: Readonly<Record<string, string>>
): Record<string, string> {
  const strays = Object.keys(parent)
    .filter((name) => refusedEnvironmentPattern.test(name) && !(name in own))
    .sort();
  if (strays.length > 0)
    throw new ArmRunnerError(
      `the launching shell holds ${strays.join(", ")} (names only, no value is read out), which this arm does not set: an arm takes no MEMORA_*, OPENAI* or OPENAPI* variable except its own lines, because one stray knob (MEMORA_RELATIONS_DECISIONS=on, a key file, a fake remote) would change the arm without a record or spend on a paid route that neither token cap counts. Unset them (for example env -u ${strays[0]} npm run ab:ingestion ...) and plan again`
    );
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(parent)) {
    if (value === undefined) continue;
    if (
      inheritedEnvironment.includes(name) ||
      inheritedPrefixes.some((prefix) => name.startsWith(prefix))
    )
      result[name] = value;
  }
  return { ...result, ...own };
}

const forbiddenRealPaths = [
  `${sep}.cache${sep}profiles${sep}`,
  `${sep}Library${sep}Application Support${sep}`
];

/**
 * The clone must be real (review M1): not one symlink on the way from the root to it (`.cache`, `scratch`, `ab`, the
 * run, the arm), none at the top of the clone or of its `database/`, its real path exactly the arm's scratch folder
 * under the real root, and never under `.cache/profiles/` or the application's data folder.
 */
export async function assertRealClone(
  root: string,
  scratch: string,
  profile: string
): Promise<void> {
  const here = relative(root, scratch);
  let current = root;
  for (const part of here.split(sep)) {
    current = join(current, part);
    const info = await lstat(current).catch(() => null);
    if (info === null)
      throw new ArmRunnerError(
        `${relative(root, current)} does not exist: clone env-g there and migrate it first`
      );
    if (info.isSymbolicLink())
      throw new ArmRunnerError(
        `${relative(root, current)} is a symbolic link: a clone is a real folder, never a link to another profile`
      );
  }
  const realRoot = await realpath(root);
  const real = await realpath(profile);
  const expected = join(realRoot, here);
  if (real !== expected)
    throw new ArmRunnerError(
      `the clone's real path ${real} is not the arm's scratch folder ${expected}: each arm on its own real clone`
    );
  for (const forbidden of forbiddenRealPaths)
    if (`${real}${sep}`.includes(forbidden))
      throw new ArmRunnerError(
        `the clone's real path ${real} is under ${forbidden.replaceAll(sep, "/")}: never an arm's`
      );
  for (const folder of [profile, join(profile, "database")]) {
    const entries = await readdir(folder).catch(() => [] as string[]);
    for (const entry of entries) {
      const info = await lstat(join(folder, entry)).catch(() => null);
      if (info?.isSymbolicLink())
        throw new ArmRunnerError(
          `${relative(root, join(folder, entry))} is a symbolic link inside the clone: a link there can point the database at another profile`
        );
    }
  }
  // PostgreSQL rewrites its data files in place: a hard-linked file writes into the source profile (an APFS clone, cp -c,
  // has a link count of 1 and is safe), and a symlinked WAL folder writes the log into another profile (round 2, item 8).
  const database = join(profile, "database");
  for (const entry of await readdir(database).catch(() => [] as string[])) {
    const dataDir = join(database, entry);
    const control = await lstat(join(dataDir, "global", "pg_control")).catch(() => null);
    if (control && control.nlink > 1)
      throw new ArmRunnerError(
        `${relative(root, join(dataDir, "global", "pg_control"))} has ${control.nlink} hard links: the database was hard-linked from another profile, and PostgreSQL would write into it (clone with cp -c or a full copy)`
      );
    const wal = await lstat(join(dataDir, "pg_wal")).catch(() => null);
    if (wal?.isSymbolicLink())
      throw new ArmRunnerError(
        `${relative(root, join(dataDir, "pg_wal"))} is a symbolic link: the WAL would be written into another folder`
      );
  }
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
export interface ArmAttemptFiles {
  dir: string;
  /** The attempt's cassette folder, wherever the attempt now lives (a moved-aside attempt keeps its cassette). */
  cassetteDir: string;
  record: ArmRecord;
  summaryStatus: string | null;
  liveTokens: number;
  decisionsTokens: number;
  /** A `config-refused.json` marker stands in the folder: the attempt was refused for its configuration. */
  configRefused: boolean;
  /** The folder is `<arm>.refused-<n>`: a configuration-refused attempt the tool moved aside (never deleted). */
  movedAside: boolean;
}

export const configRefusedFileName = "config-refused.json";
/** At most this many configuration refusals per arm; the next plan refuses for the orchestrator. */
export const maxConfigRefusalsPerArm = 2;

export async function readArmAttempts(
  root: string,
  run: string,
  arm: ArmName,
  options: { includeMovedAside?: boolean } = {}
): Promise<ArmAttemptFiles[]> {
  const result: ArmAttemptFiles[] = [];
  const folders: Array<{ dir: string; movedAside: boolean }> = ([1, 2] as const).map((attempt) => ({
    dir: join(abFolder(root, run), armFolderName(arm, attempt)),
    movedAside: false
  }));
  if (options.includeMovedAside) {
    const parent = abFolder(root, run);
    const names = existsSync(parent) ? await readdir(parent) : [];
    for (const name of names.sort())
      if (new RegExp(`^${arm}\\.refused-\\d+$`, "u").test(name))
        folders.push({ dir: join(parent, name), movedAside: true });
  }
  for (const { dir, movedAside } of folders) {
    if (!existsSync(join(dir, "arm.json"))) continue;
    const record = armRecordSchema.parse(JSON.parse(await readFile(join(dir, "arm.json"), "utf8")));
    let summaryStatus: string | null = null;
    let liveTokens = 0;
    let decisionsTokens = 0;
    const summaryPath = join(dir, "golden-summary.json");
    if (existsSync(summaryPath)) {
      const summary = JSON.parse(await readFile(summaryPath, "utf8")) as {
        status?: string;
        cassette?: { liveTokens?: number; liveDecisionsTokens?: number };
      };
      summaryStatus = summary.status ?? null;
      liveTokens = Number(summary.cassette?.liveTokens ?? 0);
      decisionsTokens = Number(summary.cassette?.liveDecisionsTokens ?? 0);
    }
    result.push({
      dir,
      cassetteDir: join(dir, "cassette"),
      record,
      summaryStatus,
      liveTokens,
      decisionsTokens,
      configRefused: existsSync(join(dir, configRefusedFileName)),
      movedAside
    });
  }
  return result;
}

/**
 * The remote tokens an attempt's cassette recorded since it started: input plus output of every remote response
 * recorded at or after `since`, the paid Decisions route's apart. A stripped arm's copy holds A1's older responses,
 * which are not counted. The cassette misses what a retried failure cost, so this is a floor beside the summary's figure.
 */
export async function cassetteSpent(
  cassetteDir: string,
  since: Date
): Promise<{ live: number; decisions: number }> {
  const spent = { live: 0, decisions: 0 };
  const entries = join(cassetteDir, "entries");
  if (!existsSync(entries)) return spent;
  for (const file of await readdir(entries, { recursive: true })) {
    if (!file.endsWith(".json")) continue;
    let entry: { responses?: Array<Record<string, unknown>> };
    try {
      entry = JSON.parse(await readFile(join(entries, file), "utf8")) as typeof entry;
    } catch {
      continue;
    }
    for (const response of entry.responses ?? []) {
      if (response.runtime !== "remote") continue;
      if (Date.parse(String(response.recordedAt)) < since.getTime()) continue;
      const tokens = Number(response.inputTokens ?? 0) + Number(response.outputTokens ?? 0);
      if (response.providerId === defaultDecisionsLimits.providerId) spent.decisions += tokens;
      else spent.live += tokens;
    }
  }
  return spent;
}

/**
 * Live tokens spent so far by every attempt of every arm of the run, the paid Decisions route included (the cumulative
 * stop reads it): the larger of the summary's figure and the cassette's own record, so an attempt with no summary (a
 * crash, a killed runner) still counts what it recorded (review S3).
 */
export async function cumulativeTokens(root: string, run: string): Promise<number> {
  let total = 0;
  for (const arm of armNames)
    // A configuration-refused attempt moved aside still counts: its tokens were spent.
    for (const attempt of await readArmAttempts(root, run, arm, { includeMovedAside: true })) {
      const recorded = await cassetteSpent(
        attempt.cassetteDir,
        new Date(attempt.record.startedAt || 0)
      );
      total +=
        Math.max(attempt.liveTokens, recorded.live) +
        Math.max(attempt.decisionsTokens, recorded.decisions);
    }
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
  /** The launching shell's environment (process.env unless a test names another): only an allowlist reaches the app. */
  parentEnv?: Readonly<Record<string, string | undefined>> | undefined;
  /** The wall-clock stop of the arm in minutes (default {@link defaultMaxWallMinutes}). */
  maxWallMinutes?: number | undefined;
  /** Whether the run's build commit holds the cap-file module (`git cat-file -e`); tests replace it. */
  commitHasCapFile?: ((root: string, commit: string) => Promise<boolean>) | undefined;
}

/** Six hours: longer than any registered arm's recorded run, short enough that a hung app never holds the lock for ever. */
export const defaultMaxWallMinutes = 360;

/** The knobs every arm sets off explicitly, so a route that spends outside both caps cannot be on by inheritance. */
export const explicitOffEnvironment: Readonly<Record<string, string>> = {
  MEMORA_RELATIONS_DECISIONS: "off"
};

export interface ArmPlan {
  run: RunRecord;
  record: ArmRecord;
  folder: string;
  cassetteDir: string;
  cassetteAbsolute: string;
  scratch: string;
  /** A configuration-refused attempt folder of this very attempt number, moved aside (never deleted) when the arm starts. */
  moveAside: string[];
  /** The arm's own lines (recorded with their values). */
  env: Record<string, string>;
  /** What the child gets: the allowlist from the launching shell plus `env`. */
  childEnv: Record<string, string>;
  /** The command line the runner will start (it starts nothing in a plan). */
  command: string;
  strip: NonRegressionReport | null;
  /** Everything checked, in words, for the plan's print-out. */
  checks: string[];
}

/** The six extraction operations of the strip, by the names the export's rows carry (spec 4.3). */
export const extractionKinds = [
  "graph_source_chunks",
  "graph_source_chunks_repair",
  "summary",
  "summary_map",
  "summary_reduce",
  "hierarchy_summary"
] as const;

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

export const paidRouteFileName = "paid-route.json";

/**
 * The paid Decisions route was used (D53 R8): the report files this (names, counts and tokens only, never a key) and every
 * arm of the run refuses while it exists. Nothing clears it by a flag; the orchestrator moves it aside by hand after looking.
 */
export async function writePaidRoute(
  root: string,
  run: string,
  input: { arm: ArmName; attempt: 1 | 2; rows: number; tokens: number }
): Promise<string> {
  const path = join(abFolder(root, run), paidRouteFileName);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    `${JSON.stringify({ format: "memora-ab-paid-route", version: 1, ...input, filedAt: new Date().toISOString() }, null, 2)}\n`,
    { flag: "wx" }
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  return path;
}

/** What shows that the paid route was used under a run, or null: the file, a summary, a cassette or an export. */
export async function findPaidRoute(root: string, run: string): Promise<string | null> {
  const file = join(abFolder(root, run), paidRouteFileName);
  if (existsSync(file)) return `${paidRouteFileName} is filed (${file})`;
  for (const arm of armNames)
    for (const attempt of await readArmAttempts(root, run, arm, { includeMovedAside: true })) {
      const name = basename(attempt.dir);
      if (attempt.decisionsTokens > 0)
        return `${name}'s golden summary counts ${attempt.decisionsTokens} Decisions tokens`;
      const recorded = await cassetteSpent(
        attempt.cassetteDir,
        new Date(attempt.record.startedAt || 0)
      );
      if (recorded.decisions > 0)
        return `${name}'s cassette recorded ${recorded.decisions} Decisions tokens`;
      const exportPath = join(attempt.dir, "export.json");
      if (existsSync(exportPath)) {
        let calls: Array<{ provider?: unknown; lane?: unknown }> = [];
        try {
          calls =
            (JSON.parse(await readFile(exportPath, "utf8")) as { calls?: typeof calls }).calls ??
            [];
        } catch {
          // An export that does not parse is the export mode's to refuse, not this stop's.
        }
        const rows = calls.filter(
          (call) =>
            call.provider === defaultDecisionsLimits.providerId ||
            call.lane === `remote:${defaultDecisionsLimits.providerId}`
        ).length;
        if (rows > 0) return `${name}'s export holds ${rows} rows on the Decisions route`;
      }
    }
  return null;
}

/** Refuses, exit 6, every arm of a run that used the paid route: a hard stop with no flag that clears it. */
export async function assertNoPaidRoute(root: string, run: string): Promise<void> {
  const found = await findPaidRoute(root, run);
  if (found)
    throw new ArmRunnerError(
      `the paid Decisions route was used under run ${run} (${found}): this is a HARD STOP of the whole A/B (D53 R8). No arm runs and no flag clears it: the orchestrator must look at how it was switched on (a knob, a stored opt-in); the file ${paidRouteFileName} is moved aside by hand only after that`,
      armExitCodes.paidRoute
    );
}

/** Plans an arm: every precondition, the env lines, the cassette (a dry run of the strip) and the command. Writes nothing. */
export async function planArm(request: ArmRequest): Promise<ArmPlan> {
  const checks: string[] = [];
  const root = resolve(request.root);
  const run = await readRunRecord(root, request.run);
  await assertNoPaidRoute(root, request.run);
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

  const env: Record<string, string> = {
    // The later lines are placeholders here, so the shell's own copy of a name the arm sets is never called a stray.
    MEMORA_USER_DATA_DIR: "",
    MEMORA_AI_CASSETTE_DIR: "",
    MEMORA_GOLDEN_RUN: "",
    MEMORA_GOLDEN_MAX_TOKENS: "",
    MEMORA_GOLDEN_MAX_TOKENS_FILE: "",
    MEMORA_GRAPH_WINDOW: "",
    MEMORA_WORKSPACE_ROOT: root,
    MEMORA_WINDOW_BACKGROUND: "1",
    ...goldenArmEnvironment,
    ...explicitOffEnvironment
  };
  // The child's environment is decided here, before anything else is checked, so a stray knob in the shell refuses the
  // plan as well as the launch.
  const probe = childEnvironment(request.parentEnv ?? process.env, env);
  checks.push(
    `the launching shell holds no MEMORA_*, OPENAI* or OPENAPI* name the arm does not set (${Object.keys(probe).length - Object.keys(env).length} inherited names)`
  );

  const head = request.head ?? (await headOf(root));
  if (head !== run.commit)
    throw new ArmRunnerError(
      `the worktree is on ${head.slice(0, 8)}, not the run's build commit ${run.commit.slice(0, 8)}: one commit for every arm`
    );
  checks.push(`the worktree is on the run's build commit ${run.commit.slice(0, 8)}`);
  // A build before TCAP never reads a cap file: naming one would promise a raise the app cannot take (D54).
  const capFileReadable = await (request.commitHasCapFile ?? gitCommitHasCapFile)(root, run.commit);
  if (capFileReadable)
    checks.push(
      `the build commit holds ${capFileModule}: the arm's cap file is named and --raise-cap can raise the cap while it runs`
    );
  else {
    delete env.MEMORA_GOLDEN_MAX_TOKENS_FILE;
    checks.push(
      `the build commit ${run.commit.slice(0, 8)} does not hold ${capFileModule}: no cap file is named (MEMORA_GOLDEN_MAX_TOKENS_FILE omitted), the cap cannot be raised while the arm runs and the registered doubling rule applies`
    );
  }

  const every = await readArmAttempts(root, request.run, request.arm, { includeMovedAside: true });
  // A configuration-refused attempt is not an attempt that ran: its number is planned again (the tool moves its folder
  // aside when the arm starts), up to two refusals per arm.
  const pendingRefused = every.filter((item) => item.configRefused && !item.movedAside);
  const refusals = every.filter((item) => item.movedAside || item.configRefused).length;
  if (refusals >= maxConfigRefusalsPerArm)
    throw new ArmRunnerError(
      `${request.arm} was refused for its configuration ${refusals} times (${every
        .filter((item) => item.movedAside || item.configRefused)
        .map((item) => basename(item.dir))
        .join(
          ", "
        )}): the build or the launch is wrong in a way two tries did not fix; the orchestrator must look before anything runs again`
    );
  const previous = every.filter((item) => !item.movedAside && !item.configRefused);
  let attempt: 1 | 2 = 1;
  let capDoubled = false;
  let failedCap = "";
  if (previous.length > 0) {
    const first = previous[0]!;
    if (previous.length > 1)
      throw new ArmRunnerError(`${request.arm} has run twice: an arm runs again once at most`);
    if (first.record.finishedAt === null)
      throw new ArmRunnerError(
        `${request.arm}'s first attempt has no finished record: finish it (--arm-finish) before a rerun`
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
    const base = (validity.reasons ?? []).find((reason) => reason.kind === "refused_base");
    if (base)
      throw new ArmRunnerError(
        `${request.arm}'s first attempt is void because the base is not the registered subject (${(base as { detail?: string }).detail ?? "refused_base"}): a rerun cannot fix it`
      );
    attempt = 2;
    capDoubled = (validity.reasons ?? []).some((reason) => reason.kind === "token_limit");
    if (capDoubled) {
      // The cap the failed attempt stopped under: its launch cap, raised by --raise-cap or not (D54).
      const inForce = await armCapInForce(root, first.dir, first.record);
      failedCap =
        inForce > first.record.cap
          ? `the failed attempt had its registered cap ${first.record.cap}, raised to ${inForce}`
          : `the failed attempt had its registered cap ${first.record.cap}`;
    }
  }
  const cap = capDoubled ? spec.maxLiveTokens * 2 : spec.maxLiveTokens;
  checks.push(
    `${request.arm} attempt ${attempt}${capDoubled ? `, the cap doubled after a token_limit: ${failedCap}; this rerun starts at ${cap} (2 × the registered ${spec.maxLiveTokens})` : ""}`
  );

  // An attempt whose runner died leaves a lock, a record without an end and tokens nobody counted (review S2, S3).
  for (const other of armNames)
    for (const unfinished of await readArmAttempts(root, request.run, other))
      if (unfinished.record.finishedAt === null)
        throw new ArmRunnerError(
          `${basename(unfinished.dir)} never finished (its runner died or was killed): file it with --arm-finish ${other} --run ${request.run}${unfinished.record.attempt === 2 ? " --attempt 2" : ""} before another arm starts, so its tokens count against the stop`
        );

  // CA1 is the cassette of A1's valid attempt (A1 may have run again after a void, then it is under A1.2).
  let ca1: string | null = null;
  let a1Dir: string | null = null;
  if (request.arm !== "A1") {
    const a1 = await readArmAttempts(root, request.run, "A1");
    const classified = await Promise.all(
      a1.map(async (candidate) => ({
        candidate,
        validity: existsSync(join(candidate.dir, "validity.json"))
          ? (JSON.parse(await readFile(join(candidate.dir, "validity.json"), "utf8")) as {
              valid?: boolean;
              reasons?: Array<{ kind: string; detail?: string }>;
            })
          : null
      }))
    );
    if (!classified.some((item) => item.validity !== null))
      throw new ArmRunnerError("A1 has no classified record: a stripped arm needs A1's cassette");
    const valid = classified.find((item) => item.validity?.valid === true);
    if (!valid) {
      const why = classified
        .flatMap((item) => item.validity?.reasons ?? [])
        .map((reason) => reason.detail ?? reason.kind)
        .join("; ");
      throw new ArmRunnerError(
        `A1 is not valid (CA1 must pass the replayable check): a stripped arm needs a valid A1${why ? ` (${why})` : ""}`
      );
    }
    // A1's report is the proof that every input guard could read it; a validity file alone does not carry that (round 2).
    if (!existsSync(join(valid.candidate.dir, "report.json")))
      throw new ArmRunnerError(
        `A1 has no report.json: run --arm-report A1 first (a stripped arm is planned only on an A1 whose report was built)`
      );
    ca1 = join(root, valid.candidate.record.cassette);
    a1Dir = valid.candidate.dir;
    checks.push(`A1 is valid: CA1 (${valid.candidate.record.cassette}) is replayable`);
  }

  const folder = join(abFolder(root, request.run), armFolderName(request.arm, attempt));
  const moveAside = pendingRefused.map((item) => item.dir).filter((dir) => dir === folder);
  if (moveAside.length > 0)
    checks.push(
      `${relative(root, folder)} was refused for its configuration: it is moved aside to ${request.arm}.refused-<n> when the arm starts, its tokens still count against the stop`
    );
  if (existsSync(folder) && moveAside.length === 0)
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
  await assertRealClone(root, scratch, profile);
  checks.push(
    `the clone is ${relative(root, profile)}, a real folder under real folders (no link on the way)`
  );

  const stop = Math.max(request.cumulativeStop ?? run.cumulativeStopTokens, cumulativeStopTokens);
  const before = await cumulativeTokens(root, request.run);
  if (before >= stop)
    throw new ArmRunnerError(
      `the cumulative stop is reached: ${before} live tokens spent against ${stop}; the orchestrator raises the stop (--cumulative-stop) and resumes`,
      armExitCodes.cumulativeStop
    );
  checks.push(`cumulative live tokens ${before} are under the stop ${stop}`);

  let strip: NonRegressionReport | null = null;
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
    // Every kind A1 made live must be stripped, and nothing else: a prompt whose opening drifted would otherwise replay
    // A1's text in the arm unnoticed (review S5).
    const exportPath = join(a1Dir!, "export.json");
    if (!existsSync(exportPath))
      throw new ArmRunnerError(
        "A1 has no export.json: --export A1 first (the strip is cross-checked against A1's rows by operation)"
      );
    const rows = parseArmExport(
      JSON.parse(await readFile(exportPath, "utf8")),
      "A1's export"
    ).calls.filter((call) => call.status === "succeeded" && call.replayed !== true);
    const disagree = extractionKinds.filter(
      (kind) => rows.some((call) => call.operation === kind) !== (strip!.stripped[kind] ?? 0) > 0
    );
    if (disagree.length > 0)
      throw new ArmRunnerError(
        `CA1's strip and A1's export disagree on ${disagree.join(", ")} (${disagree.map((kind) => `${kind}: ${rows.filter((call) => call.operation === kind).length} rows, ${strip!.stripped[kind] ?? 0} entries stripped`).join("; ")}): a prompt no longer matches its rule, or a kind is missing from the cassette`
      );
    checks.push("the stripped kinds are the kinds A1's export made live (succeeded, not replayed)");
  }

  env.MEMORA_USER_DATA_DIR = profile;
  env.MEMORA_AI_CASSETTE_DIR = cassetteDir;
  env.MEMORA_GOLDEN_RUN = "scripts/golden/manifest.json";
  env.MEMORA_GOLDEN_MAX_TOKENS = String(cap);
  // The cap file is absent until --raise-cap writes it: the app keeps the cap above until then (D54).
  if (capFileReadable)
    env.MEMORA_GOLDEN_MAX_TOKENS_FILE = relative(root, join(folder, capFileName));
  env.MEMORA_GRAPH_WINDOW = spec.graphWindow;
  const childEnv = childEnvironment(request.parentEnv ?? process.env, env);
  const maxWallMinutes = request.maxWallMinutes ?? defaultMaxWallMinutes;
  if (!(maxWallMinutes > 0))
    throw new ArmRunnerError("--max-wall-minutes must be a positive number");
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
    childEnvironment: Object.keys(childEnv).sort(),
    lanes: goldenRecordLanesName,
    maxWallMinutes,
    stoppedBy: null,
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
    moveAside,
    env,
    childEnv,
    command: `cd ${root} && env -i ${Object.entries(childEnv)
      .map(([name, value]) => `${name}=${name in env ? value : "<inherited>"}`)
      .join(" ")} npm run dev -w @app/desktop`,
    strip,
    checks
  };
}

// --- Running an arm ----------------------------------------------------------------------------------------------------

export interface AppOutcome {
  exitCode: number | null;
  /** How the app ended: exit, done (a summary and a grace period passed), wall-clock, signal:<name>, error:<text>. */
  stoppedBy?: string;
}

export interface RunDeps {
  now: () => Date;
  pid: () => number;
  /**
   * Starts the DEV app with exactly this environment and waits for it to end; its output goes to `logPath`. The
   * supervisor stops it at the wall-clock limit, once a summary has stood for the grace period, and on a signal to this
   * command.
   */
  startApp: (input: {
    cwd: string;
    env: Record<string, string>;
    logPath: string;
    maxWallMs: number;
    summaryReady: () => Promise<boolean>;
    /** Called with the child's pid (its process group id) as soon as it is spawned. */
    onSpawn?: (pid: number) => Promise<void> | void;
  }) => Promise<AppOutcome>;
  /** Other local-model processes and Memora apps on the machine (default none: tests; the real deps probe `ps`). */
  otherModelJobs?: () => string[];
  /** The group leader's start time and command as `ps` reports them (default: `ps`; tests name theirs). */
  leaderInfo?: (pgid: number) => { start: string; command: string } | null;
}

export interface SuperviseOptions {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  logPath: string;
  maxWallMs: number;
  summaryReady: () => Promise<boolean>;
  /** Called with the child's pid as soon as it is spawned (the runner files it as the group id). */
  onSpawn?: ((pid: number) => Promise<void> | void) | undefined;
  pollMs?: number;
  /** How long a summary stands before the app is told to stop (the app should exit by itself: MEMORA_GOLDEN_EXIT=1). */
  doneGraceMs?: number;
  /** How long after a stop request the process group is killed. */
  killGraceMs?: number;
  /** Where the signal handlers go (process unless a test names another emitter). */
  host?: Pick<NodeJS.Process, "once" | "off">;
}

const supervisedSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Runs the app in its own process group, so that one signal reaches npm, electron-vite and Electron alike, and
 * supervises it (review S2): a SIGINT, SIGTERM or SIGHUP to this command is passed to the group (SIGKILL after the grace
 * period) and the command goes on to file the record and release the lock; the wall-clock limit stops it the same way;
 * and once a golden summary exists and stands for the grace period without the app exiting, the group is stopped.
 * The group is detached on purpose: it is the runner's to stop, and a SIGKILL of the runner itself leaves it running
 * (then `--arm-finish` files the arm). Launch the runner under `nohup`/`setsid` when its terminal may close.
 */
export async function superviseChild(options: SuperviseOptions): Promise<AppOutcome> {
  const { openSync, closeSync } = await import("node:fs");
  const host = options.host ?? process;
  const pollMs = options.pollMs ?? 5_000;
  const doneGraceMs = options.doneGraceMs ?? 30_000;
  const killGraceMs = options.killGraceMs ?? 30_000;
  const log = openSync(options.logPath, "a");
  const startedAt = Date.now();
  try {
    return await new Promise<AppOutcome>((resolveOutcome, reject) => {
      const child = spawn(options.file, options.args, {
        cwd: options.cwd,
        env: options.env,
        detached: true,
        stdio: ["ignore", log, log]
      });
      // The record of the group id is awaited before the outcome is returned, so the final record never races it.
      const spawnWrite: Promise<void> =
        child.pid !== undefined
          ? Promise.resolve(options.onSpawn?.(child.pid)).catch(() => undefined)
          : Promise.resolve();
      let stoppedBy: string | null = null;
      let killTimer: NodeJS.Timeout | null = null;
      let doneSince: number | null = null;
      let polling = false;
      const killGroup = (signal: NodeJS.Signals): void => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, signal);
        } catch {
          // The group is already gone.
        }
      };
      const stop = (signal: NodeJS.Signals, why: string): void => {
        if (stoppedBy !== null) return;
        stoppedBy = why;
        killGroup(signal);
        killTimer = setTimeout(() => killGroup("SIGKILL"), killGraceMs);
      };
      const handlers = supervisedSignals.map((signal) => {
        const handler = (): void => stop(signal, `signal:${signal}`);
        host.once(signal, handler);
        return [signal, handler] as const;
      });
      const poll = setInterval(() => {
        if (polling || stoppedBy !== null) return;
        polling = true;
        void (async () => {
          try {
            if (Date.now() - startedAt >= options.maxWallMs) return stop("SIGTERM", "wall-clock");
            if (await options.summaryReady()) {
              doneSince ??= Date.now();
              if (Date.now() - doneSince >= doneGraceMs) stop("SIGTERM", "done");
            }
          } catch {
            // A poll that fails (a file system hiccup) is tried again at the next tick; it never ends the runner.
          } finally {
            polling = false;
          }
        })();
      }, pollMs);
      const finish = (): void => {
        clearInterval(poll);
        if (killTimer) clearTimeout(killTimer);
        for (const [signal, handler] of handlers) host.off(signal, handler);
      };
      child.on("error", (error) => {
        finish();
        reject(error);
      });
      child.on("close", (code) => {
        finish();
        void spawnWrite.then(() =>
          resolveOutcome({ exitCode: code, stoppedBy: stoppedBy ?? "exit" })
        );
      });
    });
  } finally {
    closeSync(log);
  }
}

/** Other local-model jobs (the app's helper, a spike scorer, node-llama-cpp) and any other Memora Electron app. */
export function realOtherModelJobs(): string[] {
  const memoraApp =
    /memoraeterna.*(Electron|electron-vite)|(Electron|electron-vite).*memoraeterna/iu;
  const rows = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(.*)$/u.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .filter((match) => Number(match[1]) !== process.pid && memoraApp.test(match[2] ?? ""))
    .map((match) => `${match[1]} ${(match[2] ?? "").slice(0, 160)}`);
  return [...otherLocalModelJobs(), ...rows];
}

export const realRunDeps: RunDeps = {
  now: () => new Date(),
  pid: () => process.pid,
  otherModelJobs: realOtherModelJobs,
  startApp: (input) =>
    superviseChild({
      file: "npm",
      args: ["run", "dev", "-w", "@app/desktop"],
      cwd: input.cwd,
      env: input.env,
      logPath: input.logPath,
      maxWallMs: input.maxWallMs,
      summaryReady: input.summaryReady,
      onSpawn: input.onSpawn
    })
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

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The machine lock (`.cache/f2/LOCAL_MODEL_BUSY`): taken when absent with `<id> pid <pid> run <id>`, never waited for,
 * released (moved aside, never removed) only if it still holds this arm's line. A lock held by anyone else refuses the
 * arm; the refusal says whether the holder's process is alive, and never breaks the lock itself.
 */
export async function takeLock(
  path: string,
  id: string,
  pid: number
): Promise<() => Promise<void>> {
  if (existsSync(path)) {
    const held = (await readFile(path, "utf8")).trim();
    const holder = /\bpid (\d+)/u.exec(held);
    const state = holder
      ? pidAlive(Number(holder[1]))
        ? "its process is alive"
        : "its process is gone: a stale lock, for the owner of the machine to move aside"
      : "no pid is named";
    throw new ArmRunnerError(
      `the machine lock is held (${held}; ${state}): never waited for, report`,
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

export const armLockId = (run: string, arm: ArmName, attempt: 1 | 2): string =>
  `AB-${run}-${arm}${attempt === 2 ? ".2" : ""}`;

/** The newest golden run folder whose summary started at or after `since`. */
export async function findGoldenSummary(root: string, since: Date): Promise<string | null> {
  const runs = join(resolve(root), ".cache", "golden", "runs");
  if (!existsSync(runs)) return null;
  const found: Array<{ path: string; at: number }> = [];
  for (const name of await readdir(runs)) {
    const path = join(runs, name, "summary.json");
    if (!existsSync(path)) continue;
    // The golden runner writes its summary without a rename: a file that does not parse yet is not there yet.
    let startedAt: number;
    try {
      startedAt = Date.parse(
        (JSON.parse(await readFile(path, "utf8")) as { startedAt?: string }).startedAt ?? ""
      );
    } catch {
      continue;
    }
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

/** An attempt that left no golden summary is void and says why; the rerun rule reads this file. */
async function fileNoSummary(folder: string, detail: string): Promise<void> {
  await writeFile(
    join(folder, "validity.json"),
    `${JSON.stringify({ valid: false, noSummary: true, reasons: [{ kind: "no_golden_summary", detail }] }, null, 2)}\n`
  );
}

/**
 * Runs one arm: plan, folder, cassette, lock, app, summary, record. The arm's validity is the report's to say
 * (`--arm-report`); an app that left no summary is exit 4, and its record and a void classification say so.
 */
export async function runArm(
  request: ArmRequest,
  deps: RunDeps = realRunDeps
): Promise<ArmRunResult> {
  const plan = await planArm(request);
  const root = resolve(request.root);
  const others = (deps.otherModelJobs ?? (() => []))();
  if (others.length > 0)
    throw new ArmRunnerError(
      `another local-model process or Memora app is running (${others.join("; ")}): one local-model job per machine; never waited for, report`,
      armExitCodes.lockHeld
    );
  const id = armLockId(request.run, request.arm, plan.record.attempt);
  const release = await takeLock(request.lockFile ?? (await defaultLockFile(root)), id, deps.pid());
  try {
    for (const dir of plan.moveAside) {
      const parent = dirname(dir);
      const taken = (await readdir(parent)).filter((name) =>
        new RegExp(`^${request.arm}\\.refused-\\d+$`, "u").test(name)
      ).length;
      await rename(dir, join(parent, `${request.arm}.refused-${taken + 1}`));
    }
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
    let outcome: AppOutcome;
    let pgid: number | null = null;
    let leader = null as { start: string; command: string } | null;
    let spawnWrite: Promise<void> = Promise.resolve();
    const bootTime = machineBootTime();
    try {
      outcome = await deps.startApp({
        cwd: root,
        env: plan.childEnv,
        logPath,
        maxWallMs: (plan.record.maxWallMinutes ?? defaultMaxWallMinutes) * 60_000,
        summaryReady: async () => (await findGoldenSummary(root, startedAt)) !== null,
        // The group id is filed the moment the app exists, so --arm-finish can tell a live app from a dead one.
        onSpawn: (pid) => {
          pgid = pid;
          // The leader as `ps` reports it now: its start time is stable whatever title npm gives the process.
          leader = (deps.leaderInfo ?? groupLeaderInfo)(pid);
          spawnWrite = writeFile(
            join(plan.folder, "arm.json"),
            `${JSON.stringify({ ...record, pgid: pid, bootTime, leaderStart: leader?.start ?? null, leaderCommand: leader?.command ?? null }, null, 2)}\n`
          );
          return spawnWrite;
        }
      });
    } catch (error) {
      outcome = {
        exitCode: null,
        stoppedBy: `error:${error instanceof Error ? error.message : String(error)}`
      };
    }
    // The group id's write is finished before the final record is written over it.
    await spawnWrite.catch(() => undefined);
    const stoppedBy = outcome.stoppedBy ?? "exit";
    const summaryPath = await findGoldenSummary(root, startedAt);
    let copied: string | null = null;
    if (summaryPath) {
      const target = join(plan.folder, "golden-summary.json");
      await writeFile(target, await readFile(summaryPath));
      copied = basename(target);
    }
    await writeFile(
      join(plan.folder, "arm.json"),
      `${JSON.stringify({ ...record, pgid, bootTime, leaderStart: leader?.start ?? null, leaderCommand: leader?.command ?? null, finishedAt: deps.now().toISOString(), exitCode: outcome.exitCode, summary: copied, stoppedBy }, null, 2)}\n`
    );
    // The paid route is a hard stop of the whole A/B (D53 R8): filed and exit 6, before anything else is said of the arm.
    // Looked at with or without a summary: an app that ended with none can still have recorded the spend.
    {
      const summaryFacts = copied
        ? (JSON.parse(await readFile(join(plan.folder, copied), "utf8")) as {
            cassette?: { liveDecisionsTokens?: number };
          })
        : {};
      const recorded = await cassetteSpent(plan.cassetteAbsolute, startedAt);
      const tokens = Math.max(
        Number(summaryFacts.cassette?.liveDecisionsTokens ?? 0),
        recorded.decisions
      );
      if (tokens > 0) {
        const file = await writePaidRoute(root, request.run, {
          arm: request.arm,
          attempt: plan.record.attempt,
          rows: 0,
          tokens
        });
        return {
          plan,
          exitCode: armExitCodes.paidRoute,
          summaryPath: copied ? join(plan.folder, copied) : null,
          message: `${request.arm}: the paid Decisions route was used (${tokens} tokens${copied ? "" : ", the app left no summary"}): HARD STOP of the whole A/B (D53 R8), filed as ${file}; no arm runs and no flag clears it, the orchestrator must look`
        };
      }
    }
    if (!copied) {
      await fileNoSummary(plan.folder, `the app ended by ${stoppedBy} (exit ${outcome.exitCode})`);
      return {
        plan,
        exitCode: armExitCodes.appFailed,
        summaryPath: null,
        message: `${request.arm}: the app ended by ${stoppedBy} (exit ${outcome.exitCode}) and left no golden summary since ${startedAt.toISOString()}; see ${relative(root, logPath)}; the arm is void (no summary) and runs again with --arm`
      };
    }
    return {
      plan,
      exitCode: armExitCodes.ok,
      summaryPath: join(plan.folder, "golden-summary.json"),
      message: `${request.arm}: filed under ${relative(root, plan.folder)} (the app ended by ${stoppedBy}); next: ab:ingestion -- --export, then --arm-report`
    };
  } finally {
    await release();
  }
}

export interface FinishRequest {
  root: string;
  run: string;
  arm: ArmName;
  attempt: 1 | 2;
  lockFile?: string | undefined;
  now?: (() => Date) | undefined;
  /** Whether a process lives (tests replace it). */
  alive?: ((pid: number) => boolean) | undefined;
  /** Whether a process group has a live process (tests replace it). */
  groupAlive?: ((pgid: number) => boolean) | undefined;
  /** Other Memora apps and local-model jobs, for a record without a group id (tests replace it). */
  otherJobs?: (() => string[]) | undefined;
  /** The machine's boot time in seconds (tests replace it). */
  bootTime?: (() => number | null) | undefined;
  /** The command of a process group's leader, or null when it is gone (tests replace it). */
  leaderCommand?: ((pgid: number) => string | null) | undefined;
  /** The start time of a process group's leader as `ps -o lstart=` says it, or null (tests replace it). */
  leaderStart?: ((pgid: number) => string | null) | undefined;
}

/** The machine's boot time in seconds (`sysctl -n kern.boottime`), or null when it cannot be read. */
export function machineBootTime(): number | null {
  try {
    const text = execFileSync("sysctl", ["-n", "kern.boottime"], { encoding: "utf8" });
    const seconds = /sec = (\d+)/u.exec(text)?.[1];
    return seconds ? Number(seconds) : null;
  } catch {
    return null;
  }
}

/** A process group's leader (the leader's pid is the group id): its start time and command, or null when it is gone. */
export function groupLeaderInfo(pgid: number): { start: string; command: string } | null {
  const command = groupLeaderCommand(pgid);
  if (command === null) return null;
  try {
    const start = execFileSync("ps", ["-o", "lstart=", "-p", String(pgid)], {
      encoding: "utf8"
    }).trim();
    return start === "" ? null : { start, command };
  } catch {
    return null;
  }
}

/** The command line of a process group's leader (the leader's pid is the group id), or null when it is gone. */
export function groupLeaderCommand(pgid: number): string | null {
  try {
    const text = execFileSync("ps", ["-o", "command=", "-p", String(pgid)], {
      encoding: "utf8"
    }).trim();
    return text === "" ? null : text;
  } catch {
    return null;
  }
}

/**
 * What the leader of this runner's app group looks like, for a record that filed no start time: npm rewrites its process
 * title, so `ps` shows `npm run dev` and not the whole command line. The filed start time is the proof; this is a fallback.
 */
export const ownAppLeader = /\brun dev\b/u;

/** True while the process group has a member (signal 0 to the negative id). */
export function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Files an arm whose runner died (a SIGKILL, a power cut): copies the golden summary found since it started and sets
 * `finishedAt`, or, with no summary, files it void (no summary). Refuses while the runner's process lives, and moves the
 * arm's own lock line aside; another holder's lock is never touched (review S2).
 */
export async function finishArm(
  request: FinishRequest
): Promise<{ message: string; summary: boolean }> {
  const root = resolve(request.root);
  const dir = join(abFolder(root, request.run), armFolderName(request.arm, request.attempt));
  const armPath = join(dir, "arm.json");
  if (!existsSync(armPath))
    throw new ArmRunnerError(
      `${request.arm} attempt ${request.attempt} is not filed under ${request.run}`
    );
  const record = armRecordSchema.parse(JSON.parse(await readFile(armPath, "utf8")));
  if (record.finishedAt !== null)
    throw new ArmRunnerError(`${request.arm} attempt ${request.attempt} is already finished`);
  const lockFile = request.lockFile ?? (await defaultLockFile(root));
  const id = armLockId(request.run, request.arm, request.attempt);
  let ownLock = false;
  if (existsSync(lockFile)) {
    const held = (await readFile(lockFile, "utf8")).trim();
    const pid = /\bpid (\d+)/u.exec(held);
    if (held.startsWith(`${id} `)) {
      if (pid && (request.alive ?? pidAlive)(Number(pid[1])))
        throw new ArmRunnerError(
          `${request.arm}'s runner (pid ${pid[1]}) is still alive: stop it with a signal, never finish a running arm`
        );
      ownLock = true;
    }
  }
  // The runner's death does not stop the app: refuse while its process group still has a member (a filed void arm that
  // keeps spending would be the worst case), or, for a record without a group id, while another Memora app runs.
  if (record.pgid) {
    // A group id filed under an earlier boot is gone: the number may belong to anything now.
    const boot = (request.bootTime ?? machineBootTime)();
    const sameBoot = record.bootTime == null || boot === null || record.bootTime === boot;
    if (sameBoot && (request.groupAlive ?? groupAlive)(record.pgid)) {
      const leader = (request.leaderCommand ?? groupLeaderCommand)(record.pgid);
      const liveStart =
        leader === null
          ? null
          : (request.leaderStart ?? ((pgid: number) => groupLeaderInfo(pgid)?.start ?? null))(
              record.pgid
            );
      // The start time decides when it was filed: the same start time is our app, whatever title npm gave it.
      const ours =
        record.leaderStart != null && liveStart !== null
          ? liveStart === record.leaderStart
          : ownAppLeader.test(leader ?? "");
      if (leader === null)
        throw new ArmRunnerError(
          `${request.arm}'s process group ${record.pgid} still has a live member and its leader is gone, so nothing says whose it is: look at it (ps -g ${record.pgid}) before finishing the arm; no stop command is offered`
        );
      if (ours)
        throw new ArmRunnerError(
          `${request.arm}'s app (process group ${record.pgid}, leader "${leader.slice(0, 120)}") is still running and spending: stop it (kill -TERM -${record.pgid}) before finishing the arm`
        );
      // A leader that is not this app's: the number was reused by another process, and the app is gone.
    }
  } else {
    const others = (request.otherJobs ?? realOtherModelJobs)();
    if (others.length > 0)
      throw new ArmRunnerError(
        `${request.arm}'s record names no process group and another Memora app or local-model job runs (${others.join("; ")}): stop it before finishing the arm`
      );
  }
  const startedAt = new Date(record.startedAt);
  const found = await findGoldenSummary(root, startedAt);
  let copied: string | null = null;
  if (found) {
    await writeFile(join(dir, "golden-summary.json"), await readFile(found));
    copied = "golden-summary.json";
  }
  await writeFile(
    armPath,
    `${JSON.stringify({ ...record, finishedAt: (request.now ?? (() => new Date()))().toISOString(), exitCode: null, summary: copied, stoppedBy: "arm-finish" }, null, 2)}\n`
  );
  if (!copied)
    await fileNoSummary(dir, "filed by --arm-finish: the runner died and no summary was left");
  if (ownLock) await rename(lockFile, `${lockFile}.released-${Date.now()}`);
  return {
    summary: copied !== null,
    message: copied
      ? `${request.arm}: finished from ${relative(root, found!)}; next: ab:ingestion -- --export, then --arm-report`
      : `${request.arm}: finished with no golden summary: void (no summary); it runs again with --arm`
  };
}

// --- Raising a running arm's cap (F6 D54) ---------------------------------------------------------------------------

/** The module that reads a cap file; a build commit without it cannot raise a cap while an arm runs. */
export const capFileModule = "apps/desktop/src/main/services/golden-token-cap.ts";

/** True when `commit`'s tree holds {@link capFileModule} (`git cat-file -e`), so the arm's app reads a cap file. */
export async function gitCommitHasCapFile(root: string, commit: string): Promise<boolean> {
  return new Promise<boolean>((resolveHas) => {
    const child = spawn("git", ["cat-file", "-e", `${commit}:${capFileModule}`], {
      cwd: root,
      stdio: "ignore"
    });
    child.on("error", () => resolveHas(false));
    child.on("close", (code) => resolveHas(code === 0));
  });
}

/** One raise of an arm's cap: when, from the cap in force, to the new one. */
const capRaiseSchema = z.object({
  at: z.string(),
  from: z.number().int().positive(),
  to: z.number().int().positive()
});
export type ArmCapRaise = z.infer<typeof capRaiseSchema>;

/**
 * `<arm folder>/cap-raises.json`: the raises `--raise-cap` filed, oldest first. Only `--raise-cap` writes it (whole, by a
 * temporary file renamed over it, under {@link capRaisesLockName}); the arm runner never reads it back into `arm.json`.
 */
export const capRaisesSchema = z.object({
  format: z.literal("memora-ab-cap-raises"),
  version: z.literal(1),
  raises: z.array(capRaiseSchema)
});
export type CapRaises = z.infer<typeof capRaisesSchema>;
export const capRaisesFileName = "cap-raises.json";
/** The exclusive lock of `--raise-cap` (created with `wx`, removed when the raise ends). */
export const capRaisesLockName = "cap-raises.lock";
/** A lock older than this is reported as stale (its holder probably died); it is never taken over silently. */
export const staleCapLockSeconds = 60;

/** The raises filed for an arm attempt (none when the file is absent); a file that does not parse is refused. */
export async function readCapRaises(dir: string): Promise<ArmCapRaise[]> {
  const path = join(dir, capRaisesFileName);
  if (!existsSync(path)) return [];
  try {
    return capRaisesSchema.parse(JSON.parse(await readFile(path, "utf8"))).raises;
  } catch (error) {
    throw new ArmRunnerError(
      `${basename(dir)}/${capRaisesFileName} is not a cap raises file (${error instanceof Error ? error.message.slice(0, 160) : "unreadable"}): look at it before anything reads the arm's raises`
    );
  }
}

/** Writes a file whole or not at all: a temporary file beside it, renamed over it. */
async function writeAtomically(path: string, text: string): Promise<void> {
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, text);
  await rename(temporary, path);
}

/** The cap in force for an arm attempt: its launch cap, the raises filed for it, and a larger value in its cap file. */
export async function armCapInForce(root: string, dir: string, record: ArmRecord): Promise<number> {
  const file = record.env.MEMORA_GOLDEN_MAX_TOKENS_FILE;
  const written =
    file && existsSync(resolve(root, file))
      ? parseLiveTokenCap(await readFile(resolve(root, file), "utf8").catch(() => ""))
      : null;
  const raises = await readCapRaises(dir);
  return Math.max(record.cap, ...raises.map((raise) => raise.to), written ?? 0);
}

/** Holds `--raise-cap`'s lock for `work`: refuses a second caller, reports a stale lock and never takes it over. */
async function withCapRaisesLock<T>(dir: string, now: Date, work: () => Promise<T>): Promise<T> {
  const lockPath = join(dir, capRaisesLockName);
  let handle;
  try {
    handle = await open(lockPath, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const age = await stat(lockPath).then(
      (info) => Math.max(0, Math.round((now.getTime() - info.mtimeMs) / 1000)),
      () => null
    );
    if (age !== null && age > staleCapLockSeconds)
      throw new ArmRunnerError(
        `${basename(dir)}'s ${capRaisesLockName} has been held for ${age} s (more than ${staleCapLockSeconds} s): its holder probably died. Nothing written and the lock is not taken over: look at the cap file and ${capRaisesFileName}, then remove ${lockPath} by hand and raise again`
      );
    throw new ArmRunnerError(
      `another --raise-cap holds ${basename(dir)}'s ${capRaisesLockName}${age === null ? "" : ` (taken ${age} s ago)`}: nothing written; raise again once it ends`
    );
  }
  try {
    await handle.writeFile(`${process.pid} ${now.toISOString()}\n`);
    return await work();
  } finally {
    await handle.close();
    await rm(lockPath, { force: true });
  }
}

export interface RaiseCapRequest {
  root: string;
  run: string;
  arm: ArmName;
  attempt: 1 | 2;
  /** The new cap in live tokens: above the cap in force. */
  tokens: number;
  now?: (() => Date) | undefined;
  /** Whether the run's build commit holds {@link capFileModule}; the command reads the repository, tests replace it. */
  commitHasCapFile?: ((root: string, commit: string) => Promise<boolean>) | undefined;
}

export interface RaiseCapResult {
  from: number;
  to: number;
  file: string;
  message: string;
  /** Printed beside the message; none refuses the raise. */
  warnings: string[];
}

const rerunRule = (registered: number): string =>
  `a rerun after a token_limit starts at 2 × the registered cap (${registered * 2} live tokens) and can itself be raised with --raise-cap`;

/** The app's own token_limit stop line (`GOLDEN_RUN {"event":"token_limit",...}`), not token_limit_raised or _near. */
const tokenLimitStopLine = /"event":"token_limit"[,}]/u;

/**
 * Raises a running arm's cap (`--raise-cap`, F6 D54): under an exclusive lock, writes the arm's cap file atomically, which
 * the app re-reads at every check, and appends the raise to `cap-raises.json` beside it. It never writes `arm.json`: the
 * arm runner owns that file. Refuses a value not above the cap in force, an arm that is not filed or has finished (a stop
 * already taken is final: a raise resumes nothing), a run whose build cannot read a cap file, an arm launched without a
 * cap file, and any run under the paid-route stop (exit 6: no cap file lifts it). The cumulative stop is not touched: a
 * raise that could pass it is filed with a warning.
 */
export async function raiseArmCap(request: RaiseCapRequest): Promise<RaiseCapResult> {
  const root = resolve(request.root);
  await readRunRecord(root, request.run);
  await assertNoPaidRoute(root, request.run);
  if (!Number.isSafeInteger(request.tokens) || request.tokens <= 0)
    throw new ArmRunnerError("--tokens must be a positive integer (live tokens)");
  const dir = join(abFolder(root, request.run), armFolderName(request.arm, request.attempt));
  const armPath = join(dir, "arm.json");
  if (!existsSync(armPath))
    throw new ArmRunnerError(
      `${request.arm} attempt ${request.attempt} is not filed under ${request.run}: a cap is raised on a running arm`
    );
  const record = armRecordSchema.parse(JSON.parse(await readFile(armPath, "utf8")));
  const registered = armSpecs[request.arm].maxLiveTokens;
  if (!(await (request.commitHasCapFile ?? gitCommitHasCapFile)(root, record.commit)))
    throw new ArmRunnerError(
      `this run's build cannot read a cap file; the registered doubling rule applies (${record.commit.slice(0, 8)} does not hold ${capFileModule}): nothing written`
    );
  if (record.finishedAt !== null)
    throw new ArmRunnerError(
      `${request.arm} attempt ${request.attempt} is finished: a raise does not resume a stopped arm; ${rerunRule(registered)}`
    );
  const named = record.env.MEMORA_GOLDEN_MAX_TOKENS_FILE;
  if (!named)
    throw new ArmRunnerError(
      `${request.arm} attempt ${request.attempt} was launched without a cap file (a build before TCAP): its cap cannot be raised while it runs; ${rerunRule(registered)}`
    );
  const file = resolve(root, named);
  if (file !== join(dir, capFileName))
    throw new ArmRunnerError(
      `${request.arm}'s record names the cap file ${named}, not its own ${relative(root, join(dir, capFileName))}: nothing written`
    );
  const now = (request.now ?? (() => new Date()))();
  return withCapRaisesLock(dir, now, async () => {
    const raises = await readCapRaises(dir);
    const inForce = await armCapInForce(root, dir, record);
    if (request.tokens <= inForce)
      throw new ArmRunnerError(
        `--tokens ${request.tokens} is not above ${request.arm}'s cap in force ${inForce}: a cap file only raises the cap`
      );
    const raise: ArmCapRaise = { at: now.toISOString(), from: inForce, to: request.tokens };
    // The file first: the app's own summary lists every raise it read, so a raises file that fails loses no raise.
    await writeAtomically(file, `${request.tokens}\n`);
    const filed: CapRaises = {
      format: "memora-ab-cap-raises",
      version: 1,
      raises: [...raises, raise]
    };
    await writeAtomically(join(dir, capRaisesFileName), `${JSON.stringify(filed, null, 2)}\n`);
    const warnings: string[] = [];
    const reach = record.cumulativeBefore + request.tokens;
    if (reach > record.cumulativeStopTokens)
      warnings.push(
        `WARNING: ${record.cumulativeBefore} live tokens spent before this arm plus its new cap ${request.tokens} is ${reach}, above the run's cumulative stop ${record.cumulativeStopTokens}: the arm may spend past the stop, which is checked only before the next arm`
      );
    const log = await readFile(join(dir, "app.log"), "utf8").catch(() => "");
    const tooLate = tokenLimitStopLine.test(log);
    const name = `${request.arm}${request.attempt === 2 ? ".2" : ""}`;
    return {
      from: inForce,
      to: request.tokens,
      file,
      warnings,
      message: tooLate
        ? `${name}: cap file raised from ${inForce} to ${request.tokens} live tokens (${relative(root, file)}, filed in ${capRaisesFileName}), but the raise comes too late: app.log already shows a token_limit stop, which is final; ${rerunRule(registered)}`
        : `${name}: cap raised from ${inForce} to ${request.tokens} live tokens (${relative(root, file)}, filed in ${capRaisesFileName}); the app takes it at its next check and logs token_limit_raised`
    };
  });
}
