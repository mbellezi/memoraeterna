/**
 * The ingestion A/B's tools (spec 4.3; `docs/kpi-f6.md` section 4; F6 T182): the arm runner, the O1 pre-checks, the
 * export, the panel and the report. They are gate instruments: the verdict of O-AB is read from what they print, every
 * bar comes from `ingestion-ab-registration.ts` (the registration in typed constants), and each mode refuses (a named
 * reason on stderr, a non-zero exit) instead of guessing when an input is missing, stale or of another shape. No mode
 * calls an AI provider; the only mode that starts anything is `--arm ... --launch`, which starts the DEV app of the
 * checkout it runs in on a scratch profile.
 *
 *   npm run ab:ingestion -- --help
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { link, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { listGraphAnswerEntities } from "../golden/graph-salvage-share.ts";
import {
  ArmRunnerError,
  abFolder,
  armExitCodes,
  armFolderName,
  defaultMaxWallMinutes,
  finishArm,
  planArm,
  raiseArmCap,
  runArm,
  type ArmRequest,
  type RunDeps
} from "./ingestion-ab-arm-runner.ts";
import {
  ArmExportError,
  parseArmExport,
  readArmExport,
  type ArmExportTool,
  type Db
} from "./ingestion-ab-export.ts";
import {
  buildO1Report,
  checkReferenceSummary,
  floorEstimate,
  pickFloorPair,
  renderO1Markdown,
  type FloorCandidate
} from "./ingestion-ab-o1.ts";
import { armNames, type ArmName } from "./ingestion-ab-registration.ts";
import {
  initRun,
  parseRound,
  renderArmMarkdown,
  writeArmReport,
  writeFinalReport,
  writePanelRound,
  writePanelVerdict
} from "./ingestion-ab-run.ts";
import { PaidRouteError, parseGoldenSummary } from "./ingestion-ab-validity.ts";

export const ingestionAbUsage = `Usage: npm run ab:ingestion -- <mode> [options]

Every mode refuses, with a named reason and a non-zero exit, an input that is missing, stale or of another shape.
Folders: <root>/.cache/f6/ab/<run>/<arm>/ (a rerun after a void is <arm>.2). --root defaults to the working directory.

  --o1 --reference-export <export.json> --reference-summary <summary.json>
       [--recording <summary.json>:<export.json>[:<cassette>]]... [--out <dir>] [--window <chars>]
       [--summary-budget-characters <n>]
        O1 ($0): the R30 forecast of L1 + L2b on the recorded per-call sizes, the dry run on that recorded run (the
        no-lever R30 and X7N), and the floor pre-estimate between two replayed recordings (or "none"). The reference
        summary must be of golden-small recorded with MEMORA_GOLDEN_PIN=extraction; its path and start are named in
        the report, in run.json and in the E2 text.
        The summary calls are forecast within the product's own summary budget (summary-batching.ts fallback) unless
        --summary-budget-characters overrides it.

  --init-run --run <id> --commit <40 hex> --helper-sha256 <64 hex>
       (--o1-report <o1.json> | --floor-threshold 0.85)
        Writes run.json before the first arm: the build commit, the helper, the floor threshold, the dry run. The
        threshold and the no-lever dry run come from O1's report (the threshold is checked against the registered formula);
        without a report only the registered 0.85 is accepted and there is no dry run. The commit's tree must hold
        apps/desktop/src/main/config/ingestion-levers.ts naming MEMORA_GRAPH_WINDOW (a build with T183), with
        apps/desktop/src/main/index.ts applying it (ingestionSetupForApp: an unpackaged app only, since T211), and
        apps/desktop/src/main/services/topics-e2e/record-retry.ts holding goldenRecordLanes (the record's breaker).

  --arm <A1|A2|B1|B2|A3|L2a> --run <id> --profile <clone> --helper-sha256 <64 hex>
       --ranker-validated --credential-synced [--launch] [--cumulative-stop <n>] [--lock-file <path>]
       [--max-wall-minutes <n>]
        Plans the arm (default: starts and writes nothing) or, with --launch, runs it. Exit 0 filed, 1 refused,
        3 the cumulative stop is reached, 4 the app left no summary, 5 the machine lock is held or another local-model
        process or Memora app runs, 6 the paid Decisions route was used (a hard stop of the whole A/B, D53 R8: every arm
        refuses while <run>/paid-route.json exists or a filed attempt shows the spend; no flag clears it). The app gets an allowlisted environment (PATH, HOME, USER, LOGNAME, SHELL, TMPDIR,
        TMP, TEMP, TERM, LANG, LANGUAGE, LC_*, __CF_USER_TEXT_ENCODING) plus the arm's own lines; a shell holding a
        MEMORA_*, OPENAI* or OPENAPI* name the arm does not set refuses the plan. The clone must be a real folder with no
        symbolic link on the way. The app runs in its own process group: SIGINT, SIGTERM and SIGHUP to this command stop
        it (SIGKILL after 30 s) and file the record; a wall-clock stop (default ${defaultMaxWallMinutes} minutes) and a summary that stands for 30 s
        without the app exiting stop it too. The arm's life is tied to this command: launch it under nohup or setsid when
        its terminal may close. A SIGKILL of this command leaves the app running: use --arm-finish once it ended.

  --arm-finish <arm> --run <id> [--attempt 1|2] [--lock-file <path>]
        Files an arm whose runner died: copies the golden summary the app left since it started (or files the arm void,
        no summary), sets its end and moves its own lock line aside. Refuses while the runner's process is alive.

  --raise-cap <arm> --run <id> --tokens <n> [--attempt 1|2]
        Raises a running arm's live-token cap (F6 D54): writes <arm>/cap atomically (the app re-reads it at every check
        through MEMORA_GOLDEN_MAX_TOKENS_FILE and logs token_limit_raised) and appends the raise to <arm>/cap-raises.json,
        under an exclusive lock (<arm>/cap-raises.lock); it never writes arm.json. Refuses a value not above the cap in
        force, an arm that is not running (a stop already taken is final; a rerun after a token_limit starts at 2 x the
        registered cap and can itself be raised), a run whose build cannot read a cap file, an arm launched without one,
        a lock another raise holds (one older than 60 s is reported, never taken over) and any run under the paid-route
        stop (exit 6). The cumulative stop is unchanged: a raise that could pass it prints a WARNING line.

  --export <arm> --run <id> --db <connection.json|postgres url> [--attempt 1|2] [--replace]
        Reads the arm's scratch database (read-only SQL) into its export.json (written once, never overwritten). A
        --db file must lie inside the arm's own clone. The export names the checkout that read it (its commit).
        --replace reads an arm that already has an export again (a later tool): the old export.json is moved to
        export.<n>.json beside it, never deleted, and the new one and the arm's report say which export it replaced and
        the two tools' commits.
  --export <label> --summary <golden summary.json> --db <connection.json|postgres url> --out <export.json>
        The same for a recorded run outside an A/B run (F4's GOLDN2, a floor recording), for --o1.

  --arm-report <arm> --run <id> [--attempt 1|2]
        Classifies the arm (valid or void, and why), writes validity.json, report.json and report.md, prints it.

  --panel-pages --run <id> --round <candidate>:<control>
        Writes the blind pages (hand panel/<round>/pages/ to the judges) and the key (not for them).
  --panel-verdict --run <id> --round <candidate>:<control> --answers <a.json>,<b.json>,<c.json>
        Combines three judges' answers ({"judge": "...", "answers": {"1": "worse", ...}}) into the round.

  --report [--run <id>]
        (the run may be left out when exactly one is registered under the root)
        The verdict or what is still pending: green, red, inconclusive or the next arm/panel, with the tables.

  --help
`;

export interface IngestionAbIo {
  /** Opens a read-only session on an arm's database; tests replace it. */
  openDb?: (connection: string) => Promise<{
    db: Db;
    close: () => Promise<void>;
    info: { host: string; port: number | null; name: string };
  }>;
  runDeps?: RunDeps;
  /** The launching shell's environment (process.env unless a test names another). */
  env?: Readonly<Record<string, string | undefined>>;
  /** Whether a build commit holds T183's levers, for --init-run (tests replace it). */
  commitHasLevers?: (root: string, commit: string) => Promise<boolean>;
  commitHasLanes?: (root: string, commit: string) => Promise<boolean>;
  /** Whether the run's build commit holds the cap-file module, for --arm and --raise-cap (tests replace it). */
  commitHasCapFile?: (root: string, commit: string) => Promise<boolean>;
  /** Whether a process lives, for --arm-finish (tests replace it). */
  alive?: (pid: number) => boolean;
  /** Whether the app's process group lives, and other Memora apps, for --arm-finish (tests replace them). */
  groupAlive?: (pgid: number) => boolean;
  otherJobs?: () => string[];
  /** The worktree's HEAD, injected by tests. */
  head?: string;
  now?: () => Date;
  /** The commit of the checkout this tool runs from, and whether it has uncommitted changes (tests replace it). */
  toolCommit?: () => Promise<ArmExportTool>;
}

export interface IngestionAbResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const options = {
  o1: { type: "boolean" },
  "init-run": { type: "boolean" },
  arm: { type: "string" },
  "arm-finish": { type: "string" },
  "raise-cap": { type: "string" },
  tokens: { type: "string" },
  "max-wall-minutes": { type: "string" },
  export: { type: "string" },
  replace: { type: "boolean" },
  "arm-report": { type: "string" },
  "panel-pages": { type: "boolean" },
  "panel-verdict": { type: "boolean" },
  report: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  run: { type: "string" },
  root: { type: "string" },
  attempt: { type: "string" },
  round: { type: "string" },
  answers: { type: "string" },
  db: { type: "string" },
  profile: { type: "string" },
  launch: { type: "boolean" },
  "helper-sha256": { type: "string" },
  "ranker-validated": { type: "boolean" },
  "credential-synced": { type: "boolean" },
  "cumulative-stop": { type: "string" },
  "lock-file": { type: "string" },
  commit: { type: "string" },
  "o1-report": { type: "string" },
  "floor-threshold": { type: "string" },
  "reference-summary": { type: "string" },
  "reference-export": { type: "string" },
  summary: { type: "string" },
  recording: { type: "string", multiple: true },
  out: { type: "string" },
  window: { type: "string" },
  "summary-budget-characters": { type: "string" }
} as const;

class UsageError extends Error {}

const need = (value: string | undefined, flag: string): string => {
  if (value === undefined || value === "")
    throw new UsageError(`${flag} is required for this mode`);
  return value;
};

function positive(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0)
    throw new UsageError(`${flag} must be a positive number`);
  return parsed;
}

function armOf(value: string, flag: string): ArmName {
  if (!(armNames as readonly string[]).includes(value))
    throw new UsageError(`${flag} must be one of ${armNames.join(", ")}`);
  return value as ArmName;
}

async function readJsonFile(path: string, what: string): Promise<unknown> {
  if (!existsSync(path)) throw new ArmExportError(`${what} is missing: ${path}`);
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new ArmExportError(`${what} is not JSON: ${path}`);
  }
}

/**
 * The registered E2 command is `npm run ab:ingestion -- --report` with no run named: it reads the run when exactly one is
 * registered under the root, and refuses (naming them) when there are none or several, never picking one.
 */
async function soleRun(root: string): Promise<string> {
  const base = join(root, ".cache", "f6", "ab");
  const runs = existsSync(base)
    ? (await readdir(base, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && existsSync(join(base, entry.name, "run.json")))
        .map((entry) => entry.name)
        .sort()
    : [];
  if (runs.length === 1) return runs[0]!;
  throw new ArmRunnerError(
    runs.length === 0
      ? "no run is registered under .cache/f6/ab/: name one with --run (or --init-run first)"
      : `${runs.length} runs are registered (${runs.join(", ")}): name one with --run`
  );
}

/** The attempt to act on: the one named, else the highest filed. */
async function attemptOf(
  root: string,
  run: string,
  arm: ArmName,
  given: string | undefined
): Promise<1 | 2> {
  if (given !== undefined) {
    if (given !== "1" && given !== "2") throw new UsageError("--attempt must be 1 or 2");
    return Number(given) as 1 | 2;
  }
  return existsSync(join(abFolder(root, run), armFolderName(arm, 2))) ? 2 : 1;
}

async function realOpenDb(connection: string): Promise<{
  db: Db;
  close: () => Promise<void>;
  info: { host: string; port: number | null; name: string };
}> {
  const { default: pg } = await import("pg");
  const { resolveConnection } = await import("../kpi/connection.ts");
  const resolved = await resolveConnection(connection);
  const client = new pg.Client({
    connectionString: resolved.connectionString,
    options: "-c default_transaction_read_only=on -c statement_timeout=120000",
    connectionTimeoutMillis: 10_000
  });
  await client.connect();
  return {
    db: client as unknown as Db,
    close: () => client.end(),
    info: { host: resolved.info.host, port: resolved.info.port, name: resolved.info.name }
  };
}

/** Runs one mode; never throws: a refusal is the result's stderr and exit code. */
export async function runIngestionAb(
  argv: readonly string[],
  io: IngestionAbIo = {}
): Promise<IngestionAbResult> {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options,
      strict: true,
      allowPositionals: false
    });
    if (values.help) return { stdout: ingestionAbUsage, stderr: "", exitCode: 0 };
    const modes = [
      values.o1,
      values["init-run"],
      values.arm !== undefined,
      values["arm-finish"] !== undefined,
      values["raise-cap"] !== undefined,
      values.export !== undefined,
      values["arm-report"] !== undefined,
      values["panel-pages"],
      values["panel-verdict"],
      values.report
    ].filter(Boolean).length;
    if (modes !== 1) throw new UsageError("give exactly one mode (see --help)");
    const root = resolve(values.root ?? process.cwd());

    if (values.o1) return ok(await o1Mode(values, root, io));
    // A recorded run outside any A/B run (F4's GOLDN2, a floor recording): its summary and its replayed database.
    if (values.export !== undefined && values.summary !== undefined)
      return ok(await standaloneExportMode(values, io));
    const run =
      values.report && values.run === undefined ? await soleRun(root) : need(values.run, "--run");
    if (values["init-run"]) {
      const o1Path = values["o1-report"];
      const o1 = o1Path ? await readJsonFile(o1Path, "the O1 report") : undefined;
      const record = await initRun({
        root,
        run,
        commit: need(values.commit, "--commit"),
        helperSha256: need(values["helper-sha256"], "--helper-sha256"),
        floorThreshold: positive(values["floor-threshold"], "--floor-threshold"),
        commitHasLevers: io.commitHasLevers,
        commitHasLanes: io.commitHasLanes,
        o1: o1 as never,
        ...(io.now ? { now: io.now } : {})
      });
      return ok(
        `Run ${run} registered at ${join(abFolder(root, run), "run.json")}\n` +
          `  build commit ${record.commit}\n  helper sha256 ${record.helperSha256}\n` +
          `  floor threshold ${record.floorThreshold} (${record.floorSource})\n` +
          `  no-lever dry run ${record.noLeverDryRun ?? "none"}\n  cumulative stop ${record.cumulativeStopTokens}`
      );
    }
    if (values.arm !== undefined) return await armMode(values, root, run, io);
    if (values["arm-finish"] !== undefined) {
      const arm = armOf(values["arm-finish"], "--arm-finish");
      const finished = await finishArm({
        root,
        run,
        arm,
        attempt: await attemptOf(root, run, arm, values.attempt),
        lockFile: values["lock-file"],
        now: io.now,
        alive: io.alive,
        groupAlive: io.groupAlive,
        otherJobs: io.otherJobs
      });
      return ok(finished.message);
    }
    if (values["raise-cap"] !== undefined) {
      const arm = armOf(values["raise-cap"], "--raise-cap");
      const tokens = Number(need(values.tokens, "--tokens"));
      if (!Number.isSafeInteger(tokens) || tokens <= 0)
        throw new UsageError("--tokens must be a positive integer (live tokens)");
      const raised = await raiseArmCap({
        root,
        run,
        arm,
        attempt: await attemptOf(root, run, arm, values.attempt),
        tokens,
        now: io.now,
        commitHasCapFile: io.commitHasCapFile
      });
      // A warning never refuses the raise: it is printed above the message.
      return ok([...raised.warnings, raised.message].join("\n"));
    }
    if (values.export !== undefined) return ok(await exportMode(values, root, run, io));
    if (values["arm-report"] !== undefined) {
      const arm = armOf(values["arm-report"], "--arm-report");
      const { report, folder } = await writeArmReport(
        root,
        run,
        arm,
        await attemptOf(root, run, arm, values.attempt)
      );
      return ok(`${renderArmMarkdown(report)}\nFiled: ${join(folder, "report.md")}`);
    }
    if (values["panel-pages"]) {
      const round = parseRound(need(values.round, "--round"));
      const written = await writePanelRound(root, run, round);
      return ok(
        `Wrote ${written.pages} blind pages, ordered by the build commit ${written.seed.slice(0, 8)}, to ${join(written.folder, "pages")}.\n` +
          `Items skipped (missing from A1 or an arm): ${written.skipped}; summaries missing from one arm of the pair (the panel is then inconclusive): ${written.unpaired}.\n` +
          `Give the judges pages/ only; ${join(written.folder, "key.json")} names the arms and stays with the orchestrator.`
      );
    }
    if (values["panel-verdict"]) {
      const round = parseRound(need(values.round, "--round"));
      const files = need(values.answers, "--answers")
        .split(",")
        .map((file) => resolve(file.trim()));
      const built = await writePanelVerdict(root, run, round, files);
      return ok(
        `Round ${round.candidate}:${round.control}: ${built.items.length} items judged by 3 judges; ` +
          `${built.items.filter((item) => item.candidateWorse).length} worse for ${round.candidate}, ` +
          `${built.items.filter((item) => item.controlWorse).length} for ${round.control}.`
      );
    }
    const { markdown } = await writeFinalReport(root, run);
    return ok(markdown);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (
      error instanceof UsageError ||
      (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS"))
    )
      return {
        stdout: "",
        stderr: `[ab:ingestion] ${(error as Error).message}\nRun with --help for usage.\n`,
        exitCode: 2
      };
    const message = error instanceof Error ? error.message : String(error);
    const exitCode =
      error instanceof ArmRunnerError
        ? error.exitCode
        : error instanceof PaidRouteError
          ? armExitCodes.paidRoute
          : 1;
    return {
      stdout: "",
      stderr: `[ab:ingestion] refused: ${message.replace(/postgres(ql)?:\/\/\S+/giu, "postgres://***")}\n`,
      exitCode
    };
  }
}

/** The commit of the checkout this file lives in: what a re-read export names as its tool. */
async function realToolCommit(): Promise<ArmExportTool> {
  const cwd = dirname(fileURLToPath(import.meta.url));
  const git = (args: string[]) =>
    new Promise<string>((resolveOutput, reject) =>
      execFile("git", args, { cwd }, (error, stdout) =>
        error ? reject(error) : resolveOutput(stdout.trim())
      )
    );
  try {
    return {
      commit: await git(["rev-parse", "HEAD"]),
      dirty: (await git(["status", "--porcelain", "--untracked-files=no"])) !== ""
    };
  } catch {
    throw new ArmExportError(
      "the checkout this tool runs from is not a git work tree: an export names the commit that read it"
    );
  }
}

/** An export is written once: the flag refuses a second writer that raced the existence check. */
async function writeOnce(target: string, text: string): Promise<void> {
  try {
    await writeFile(target, text, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new ArmExportError(`${target} already exists: an export is never overwritten`);
    throw error;
  }
}

const ok = (stdout: string): IngestionAbResult => ({ stdout, stderr: "", exitCode: 0 });

type Values = ReturnType<typeof parseArgs<{ options: typeof options }>>["values"];

async function o1Mode(values: Values, root: string, io: IngestionAbIo): Promise<string> {
  const referencePath = need(values["reference-export"], "--reference-export");
  const reference = parseArmExport(
    await readJsonFile(referencePath, "the reference export"),
    "the reference export"
  );
  // The no-lever dry run is only that of a golden-small run recorded with pinned extraction (review S4).
  const referenceSummaryPath = resolve(need(values["reference-summary"], "--reference-summary"));
  const referenceSummary = parseGoldenSummary(
    await readJsonFile(referenceSummaryPath, "the reference summary"),
    referenceSummaryPath
  );
  const referenceChecked = checkReferenceSummary(referenceSummary);
  const candidates: FloorCandidate[] = [];
  for (const spec of values.recording ?? []) {
    const [summaryPath, exportPath, cassette] = spec.split(":");
    if (!summaryPath || !exportPath)
      throw new UsageError("--recording is <summary.json>:<export.json>[:<cassette dir>]");
    candidates.push({
      id: summaryPath,
      summary: parseGoldenSummary(
        await readJsonFile(summaryPath, "a recording's golden summary"),
        summaryPath
      ),
      export: parseArmExport(await readJsonFile(exportPath, "a recording's export"), exportPath),
      ...(cassette ? { cassette } : {})
    });
  }
  const pair = pickFloorPair(candidates);
  const cassettes =
    pair.kind === "pair" && pair.earlier.cassette && pair.later.cassette
      ? {
          earlier: await listGraphAnswerEntities(resolve(pair.earlier.cassette)),
          later: await listGraphAnswerEntities(resolve(pair.later.cassette))
        }
      : undefined;
  const floor = floorEstimate(pair, cassettes);
  const window = positive(values.window, "--window");
  const budget = positive(values["summary-budget-characters"], "--summary-budget-characters");
  const report = buildO1Report({
    referenceId: referencePath,
    referenceSummary: {
      id: referenceSummaryPath,
      startedAt: referenceSummary.startedAt,
      manifest: referenceChecked.manifest,
      pin: referenceChecked.pin
    },
    reference,
    floor,
    forecast: {
      ...(window === undefined ? {} : { windowCharacters: window }),
      ...(budget === undefined ? {} : { summaryBudgetCharacters: budget })
    },
    ...(io.now ? { now: io.now } : {})
  });
  const out = resolve(values.out ?? join(root, ".cache", "f6", "ab", "o1"));
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "o1.json"), `${JSON.stringify(report, null, 2)}\n`);
  const markdown = renderO1Markdown(report);
  await writeFile(join(out, "o1.md"), markdown);
  return `${markdown}\nFiled: ${join(out, "o1.json")}, ${join(out, "o1.md")}`;
}

async function armMode(
  values: Values,
  root: string,
  run: string,
  io: IngestionAbIo
): Promise<IngestionAbResult> {
  const arm = armOf(values.arm!, "--arm");
  const request: ArmRequest = {
    root,
    run,
    arm,
    profile: need(values.profile, "--profile"),
    helperSha256: need(values["helper-sha256"], "--helper-sha256"),
    attestRankerValidated: values["ranker-validated"] === true,
    attestCredentialSynced: values["credential-synced"] === true,
    cumulativeStop: positive(values["cumulative-stop"], "--cumulative-stop"),
    head: io.head,
    lockFile: values["lock-file"],
    parentEnv: io.env ?? process.env,
    maxWallMinutes: positive(values["max-wall-minutes"], "--max-wall-minutes"),
    commitHasCapFile: io.commitHasCapFile
  };
  if (!values.launch) {
    const plan = await planArm(request);
    return ok(
      [
        `Plan for ${arm} (attempt ${plan.record.attempt}), nothing written, nothing started:`,
        ...plan.checks.map((line) => `  ok: ${line}`),
        `  cap ${plan.record.cap} live tokens; window ${plan.record.graphWindow}; cassette ${plan.cassetteDir}${plan.record.ca1 ? ` (stripped copy of ${plan.record.ca1}: ${plan.strip?.entries.stripped} out, ${plan.strip?.entries.kept} kept)` : " (empty: A1 records CA1)"}`,
        "  env:",
        ...Object.entries(plan.env).map(([name, value]) => `    ${name}=${value}`),
        `  command: ${plan.command}`,
        "Add --launch to run it."
      ].join("\n")
    );
  }
  const result = await runArm(request, io.runDeps);
  return {
    stdout: result.message,
    stderr: result.exitCode === armExitCodes.ok ? "" : `[ab:ingestion] ${result.message}\n`,
    exitCode: result.exitCode
  };
}

/** Exports a recorded run's database beside its golden summary (no run folder): O1's reference and floor recordings. */
async function standaloneExportMode(values: Values, io: IngestionAbIo): Promise<string> {
  const summaryPath = resolve(values.summary!);
  const summary = parseGoldenSummary(
    await readJsonFile(summaryPath, "the golden summary"),
    summaryPath
  );
  if (values.replace) throw new UsageError("--replace applies to an arm's export, not to --out");
  const target = resolve(need(values.out, "--out"));
  if (existsSync(target))
    throw new ArmExportError(`${target} already exists: an export is never overwritten`);
  const session = await (io.openDb ?? realOpenDb)(need(values.db, "--db"));
  try {
    const exported = await readArmExport(session.db, {
      roots: summary.sources.map((source) => ({
        key: source.key,
        sourceItemId: source.sourceItemId
      })),
      startedAt: new Date(summary.startedAt),
      database: session.info,
      tool: await (io.toolCommit ?? realToolCommit)(),
      ...(io.now ? { now: io.now } : {})
    });
    await mkdir(dirname(target), { recursive: true });
    await writeOnce(target, `${JSON.stringify(exported)}\n`);
    return `Exported ${values.export} to ${target}: ${exported.tree.length} sources, ${exported.calls.length} calls, ${exported.entities.length} entities.`;
  } finally {
    await session.close();
  }
}

/** The first `export.<n>.json` of an arm's folder that does not exist yet. */
async function nextExportName(folder: string): Promise<string> {
  for (let n = 1; ; n += 1)
    if (!existsSync(join(folder, `export.${n}.json`))) return `export.${n}.json`;
}

async function exportMode(
  values: Values,
  root: string,
  run: string,
  io: IngestionAbIo
): Promise<string> {
  const arm = armOf(values.export!, "--export");
  const attempt = await attemptOf(root, run, arm, values.attempt);
  const folder = join(abFolder(root, run), armFolderName(arm, attempt));
  const summaryPath = join(folder, "golden-summary.json");
  const summary = parseGoldenSummary(
    await readJsonFile(summaryPath, `${arm}'s golden summary`),
    summaryPath
  );
  const target = join(folder, "export.json");
  if (existsSync(target) && !values.replace)
    throw new ArmExportError(
      `${target} already exists: an export is never overwritten (--replace reads the arm again and keeps this one beside it as export.<n>.json)`
    );
  const db = need(values.db, "--db");
  // A connection file names the clone's own database: one from another folder reads another arm's data (review N2d).
  if (!/^postgres(ql)?:/iu.test(db)) {
    const record = (await readJsonFile(join(folder, "arm.json"), `${arm}'s record`)) as {
      profile?: unknown;
    };
    if (typeof record.profile !== "string")
      throw new ArmExportError(
        `${arm}'s record names no clone: the export cannot tell whose database --db is`
      );
    const inside = relative(resolve(record.profile), resolve(db));
    if (inside === "" || inside.startsWith("..") || isAbsolute(inside))
      throw new ArmExportError(
        `--db ${db} is not inside ${arm}'s clone ${record.profile}: the export reads the arm's own database`
      );
  }
  const tool = await (io.toolCommit ?? realToolCommit)();
  // The export being replaced is read first (it must parse), and moved only once the new one is read.
  const earlier = existsSync(target)
    ? parseArmExport(await readJsonFile(target, `${arm}'s export`), target)
    : null;
  const session = await (io.openDb ?? realOpenDb)(db);
  try {
    const exported = await readArmExport(session.db, {
      roots: summary.sources.map((source) => ({
        key: source.key,
        sourceItemId: source.sourceItemId
      })),
      startedAt: new Date(summary.startedAt),
      database: session.info,
      tool,
      ...(earlier
        ? {
            replaces: {
              file: await nextExportName(folder),
              exportedAt: earlier.exportedAt,
              tool: earlier.tool ?? null
            }
          }
        : {}),
      ...(io.now ? { now: io.now } : {})
    });
    let kept = "";
    if (earlier && exported.replaces) {
      kept = join(folder, exported.replaces.file);
      await link(target, kept).catch((error: NodeJS.ErrnoException) => {
        throw error.code === "EEXIST"
          ? new ArmExportError(`${kept} already exists: an export is never overwritten`)
          : error;
      });
      await unlink(target);
    }
    try {
      await writeOnce(target, `${JSON.stringify(exported)}\n`);
    } catch (error) {
      // The new export could not be written: the old one goes back, so the arm is never left without an export.
      if (kept) await link(kept, target).then(() => unlink(kept));
      throw error;
    }
    return (
      `Exported ${arm}${attempt === 2 ? ".2" : ""} to ${target}: ${exported.tree.length} sources, ${exported.calls.length} calls, ` +
      `${exported.entities.length} entities, ${exported.summaries.length} summaries.` +
      (kept ? `\nThe earlier export is kept as ${kept}.` : "") +
      `\nNext: --arm-report ${arm} --run ${run}`
    );
  } finally {
    await session.close();
  }
}

if (import.meta.main) {
  const result = await runIngestionAb(process.argv.slice(2));
  if (result.stdout) console.info(result.stdout);
  if (result.stderr) console.error(result.stderr.trimEnd());
  process.exitCode = result.exitCode;
}
