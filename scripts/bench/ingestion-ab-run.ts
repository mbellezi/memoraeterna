/**
 * The A/B's run folder (`<root>/.cache/f6/ab/<run>/`): its record, its arms' evidence, the panel's files and the
 * reports (spec 4.3; F6 T182). Everything here reads files the arm runner and the export wrote and writes only inside
 * the run folder; nothing starts a process or reads a database.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import { measureGraphShare, windowedPromptIds } from "../golden/graph-salvage-share.ts";
import { R30InputError, type R30Result } from "../golden/r30.ts";
import {
  ArmRunnerError,
  abFolder,
  armExitCodes,
  armFolderName,
  configRefusedFileName,
  armRecordSchema,
  capRaisesFileName,
  cassetteSpent,
  readCapRaises,
  readRunRecord,
  writePaidRoute,
  runRecordSchema,
  type ArmCapRaise,
  type ArmRecord,
  type RunRecord
} from "./ingestion-ab-arm-runner.ts";
import { parseArmExport, type ArmExport, type ArmExportTool } from "./ingestion-ab-export.ts";
import { floorThresholdFor } from "./ingestion-ab-o1.ts";
import {
  buildPanelPages,
  pageVerdicts,
  panelRound,
  PanelInputError,
  type JudgeAnswers,
  type PanelKeyEntry,
  type PanelRound
} from "./ingestion-ab-panel.ts";
import {
  armNames,
  armSpecs,
  cumulativeStopTokens,
  recallRegistration,
  type ArmName
} from "./ingestion-ab-registration.ts";
import {
  ArmInputError,
  classifyArm,
  describeVoid,
  parseGoldenSummary,
  ArmConfigurationError,
  PaidRouteError,
  UnrecordedCallsError,
  voidValidity,
  withBase,
  withRefusal,
  type ArmFacts,
  type ArmValidity,
  type InputVoidReason
} from "./ingestion-ab-validity.ts";
import {
  decideAb,
  isPlaceholder,
  metricsOf,
  resolveSlot,
  type AbDecision,
  type AbEvidence,
  type ArmAttempt,
  type SlotAttempt
} from "./ingestion-ab-verdict.ts";

const sha1 = /^[0-9a-f]{40}$/u;

export interface InitRunInput {
  root: string;
  run: string;
  commit: string;
  helperSha256: string;
  /**
   * Only the registered 0.85 may be given without O1's report; any other threshold is O1's (the pre-estimate minus 0.05,
   * with its pair), checked against the formula. The no-lever dry run comes from O1's report only (review S3).
   */
  floorThreshold?: number | undefined;
  /** O1's report (`o1.json`): its floor threshold and no-lever dry run fill the fields. */
  o1?:
    | {
        floor: { threshold: number; preEstimate?: number | null; pair?: unknown };
        toRecord: { floor: string };
        dryRun: { r30: number; e2Reading: { value: number }; named?: string };
      }
    | undefined;
  /** Whether the build commit's tree holds T183's levers; the command reads the repository, tests replace it. */
  commitHasLevers?: ((root: string, commit: string) => Promise<boolean>) | undefined;
  /** Whether the build commit's tree holds `goldenRecordLanes`; the command reads the repository, tests replace it. */
  commitHasLanes?: ((root: string, commit: string) => Promise<boolean>) | undefined;
  now?: () => Date;
}

export const leversFile = "apps/desktop/src/main/config/ingestion-levers.ts";

export const compositionRootFile = "apps/desktop/src/main/index.ts";

/**
 * True when `commit`'s tree holds the levers file naming `MEMORA_GRAPH_WINDOW` (T183's merge is in the
 * build) and the composition root applies it (`ingestionSetupForApp`, since T211): a build whose root
 * never reads the knob would run every arm with the typed defaults.
 */
export async function gitCommitHasLevers(root: string, commit: string): Promise<boolean> {
  return (
    (await gitCommitHolds(root, commit, leversFile, "MEMORA_GRAPH_WINDOW")) &&
    (await gitCommitHolds(root, commit, compositionRootFile, "ingestionSetupForApp("))
  );
}

export const lanesFile = "apps/desktop/src/main/services/topics-e2e/record-retry.ts";

/** True when `commit`'s tree holds the golden record's lanes decision (`goldenRecordLanes`, the breaker patch). */
export async function gitCommitHasLanes(root: string, commit: string): Promise<boolean> {
  return gitCommitHolds(root, commit, lanesFile, "goldenRecordLanes");
}

async function gitCommitHolds(
  root: string,
  commit: string,
  file: string,
  needle: string
): Promise<boolean> {
  const { execFile } = await import("node:child_process");
  return new Promise<boolean>((resolveHas) => {
    execFile(
      "git",
      ["show", `${commit}:${file}`],
      { cwd: root, maxBuffer: 2_000_000 },
      (error, stdout) => resolveHas(!error && stdout.includes(needle))
    );
  });
}

/** Writes `run.json`: the build commit, the helper, the floor threshold and the no-lever dry run, before the first arm. */
export async function initRun(input: InitRunInput): Promise<RunRecord> {
  if (!sha1.test(input.commit))
    throw new ArmRunnerError("--commit must be the full 40-character build commit");
  const folder = abFolder(input.root, input.run);
  if (existsSync(join(folder, "run.json")))
    throw new ArmRunnerError(
      `${input.run} already has a run.json: the commit, the helper and the threshold are written once, before the first arm`
    );
  if (!(await (input.commitHasLevers ?? gitCommitHasLevers)(input.root, input.commit)))
    throw new ArmRunnerError(
      `the build commit ${input.commit.slice(0, 8)} does not hold ${leversFile} naming MEMORA_GRAPH_WINDOW with ${compositionRootFile} applying it (ingestionSetupForApp): it is a build before T183's merge, or one whose app ignores the knob, on which every lever arm would run as a control`
    );
  if (!(await (input.commitHasLanes ?? gitCommitHasLanes)(input.root, input.commit)))
    throw new ArmRunnerError(
      `the build commit ${input.commit.slice(0, 8)} does not hold goldenRecordLanes in ${lanesFile}: it is a build before the golden record's lanes patch, on which one retried stall could open the product's breaker and every arm's record would be refused`
    );
  let floorThreshold: number;
  let floorSource: string;
  if (input.o1) {
    const formula = floorThresholdFor(input.o1.floor.preEstimate ?? null);
    if (Math.abs(input.o1.floor.threshold - formula) > 1e-9)
      throw new ArmRunnerError(
        `O1's floor threshold ${input.o1.floor.threshold} is not the registered formula's ${formula.toFixed(4)} for its pre-estimate ${input.o1.floor.preEstimate ?? "none"}`
      );
    if (input.o1.floor.threshold < recallRegistration.floorThreshold && !input.o1.floor.pair)
      throw new ArmRunnerError(
        "O1's floor threshold is below the registered 0.85 but names no recorded pair behind its pre-estimate"
      );
    if (
      input.floorThreshold !== undefined &&
      Math.abs(input.floorThreshold - input.o1.floor.threshold) > 1e-9
    )
      throw new ArmRunnerError(
        `--floor-threshold ${input.floorThreshold} is not O1's ${input.o1.floor.threshold}: the threshold is O1's, never typed`
      );
    floorThreshold = input.o1.floor.threshold;
    floorSource = input.o1.toRecord.floor;
  } else {
    floorThreshold = input.floorThreshold ?? recallRegistration.floorThreshold;
    if (floorThreshold !== recallRegistration.floorThreshold)
      throw new ArmRunnerError(
        `a floor threshold other than the registered ${recallRegistration.floorThreshold} needs --o1-report: it is the pre-estimate minus ${recallRegistration.floorPreEstimateMargin}, with the pair behind it`
      );
    floorSource = `${recallRegistration.floorThreshold} (registered; no O1 report was given)`;
  }
  const noLever = input.o1?.dryRun.e2Reading.value ?? null;
  const record = runRecordSchema.parse({
    format: "memora-ab-run",
    version: 1,
    run: input.run,
    commit: input.commit,
    createdAt: (input.now ?? (() => new Date()))().toISOString(),
    helperSha256: input.helperSha256,
    floorThreshold,
    floorSource,
    noLeverDryRun: noLever,
    noLeverSource: input.o1?.dryRun.named ?? null,
    cumulativeStopTokens
  });
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "run.json"), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

// --- Evidence -------------------------------------------------------------------------------------------------------------

/** A raise the app read from its cap file, as its golden summary lists it (`tokenCap.capRaises`, F6 D54). */
export type AppCapRaise = ArmCapRaise & { liveTokens: number };

export interface LoadedAttempt {
  dir: string;
  record: ArmRecord;
  /** A read attempt (valid, or void with its metrics unread) or a void placeholder that holds its place in the slot. */
  attempt: SlotAttempt;
  /** The raises `--raise-cap` filed in `cap-raises.json` (none when the file is absent). */
  capRaisesFiled?: ArmCapRaise[];
  /** The raises the app recorded in its summary's `tokenCap`; absent when the summary has no cap record. */
  capRaisesRead?: AppCapRaise[];
}

/** The two lists of raises of an attempt: what `--raise-cap` filed and what the app recorded it read. */
async function capRaisesOf(
  dir: string,
  summary: { tokenCap?: { capRaises: AppCapRaise[] } | undefined } | null
): Promise<Pick<LoadedAttempt, "capRaisesFiled" | "capRaisesRead">> {
  return {
    capRaisesFiled: await readCapRaises(dir),
    ...(summary?.tokenCap
      ? {
          capRaisesRead: summary.tokenCap.capRaises.map(({ at, from, to, liveTokens }) => ({
            at,
            from,
            to,
            liveTokens
          }))
        }
      : {})
  };
}

const placeholderOf = (
  arm: ArmName,
  attempt: 1 | 2,
  reason: InputVoidReason,
  liveTokens = 0
): SlotAttempt => ({
  placeholder: true,
  facts: { arm, attempt },
  validity: voidValidity(arm, attempt, [reason]),
  liveTokens
});

/** The attempt behind a loaded one when it was read and is valid; null for a void or a placeholder. */
const validRead = (loaded: LoadedAttempt | null | undefined): ArmAttempt | null =>
  loaded && !isPlaceholder(loaded.attempt) && loaded.attempt.validity.valid ? loaded.attempt : null;

async function readJson(path: string, what: string): Promise<unknown> {
  if (!existsSync(path)) throw new ArmInputError(`${what} is missing: ${path}`);
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new ArmInputError(`${what} is not JSON: ${path}`);
  }
}

/** One filed attempt: record, golden summary, export, app log and cassette, classified. */
export async function loadAttempt(
  root: string,
  run: string,
  arm: ArmName,
  attempt: 1 | 2,
  reference: { noteRelations: number } | undefined
): Promise<LoadedAttempt | null> {
  const dir = join(abFolder(root, run), armFolderName(arm, attempt));
  if (!existsSync(join(dir, "arm.json"))) return null;
  const record = armRecordSchema.parse(await readJson(join(dir, "arm.json"), `${arm}'s record`));
  // A finished attempt with no golden summary is void and has nothing to read; it keeps its place in the slot as a
  // void placeholder, so a valid rerun is attempt 2 of a slot that holds attempt 1 (review round 2, item 1).
  if (record.finishedAt !== null && record.summary === null)
    return {
      dir,
      record,
      ...(await capRaisesOf(dir, null)),
      attempt: placeholderOf(
        arm,
        attempt,
        {
          kind: "no_golden_summary",
          detail: `the app ended by ${record.stoppedBy ?? "an unknown stop"} (exit ${record.exitCode ?? "none"}) and left none`
        },
        // No summary: what the attempt's cassette recorded since it started is the spend that is known.
        (await cassetteSpent(join(resolve(root), record.cassette), new Date(record.startedAt || 0)))
          .live
      )
    };
  const summary = parseGoldenSummary(
    await readJson(
      join(dir, "golden-summary.json"),
      `${arm}'s golden summary (the app left none?)`
    ),
    `${arm}'s golden summary`
  );
  const raises = await capRaisesOf(dir, summary);
  const exported = parseArmExport(
    await readJson(join(dir, "export.json"), `${arm}'s export (run --export)`),
    `${arm}'s export`
  );
  const log = existsSync(join(dir, "app.log"))
    ? await readFile(join(dir, "app.log"), "utf8")
    : null;
  const facts: ArmFacts = {
    arm,
    attempt,
    cap: record.cap,
    capDoubled: record.capDoubled,
    summary,
    export: exported,
    log,
    ...(arm === "A1" ? {} : { reference })
  };
  let validity: ArmValidity;
  try {
    validity = classifyArm(facts);
  } catch (error) {
    // The refusals that a rerun cannot cure stay refusals: the paid route (a hard stop of the whole A/B, D53 R8), a
    // configuration the build or the launch got wrong, and a monitoring gap. Any other input problem files a void.
    if (
      !(error instanceof ArmInputError) ||
      error instanceof UnrecordedCallsError ||
      error instanceof PaidRouteError ||
      error instanceof ArmConfigurationError
    )
      throw error;
    return {
      dir,
      record,
      ...raises,
      attempt: placeholderOf(
        arm,
        attempt,
        { kind: "refused_input", detail: error.message },
        summary.cassette.liveTokens
      )
    };
  }
  const cassette = join(resolve(root), record.cassette);
  if (!existsSync(join(cassette, "cassette.json")))
    throw new ArmInputError(`${arm}'s cassette is missing: ${record.cassette}`);
  // A windowed arm needs a build whose catalog holds T183's window ids; a build without them is refused here.
  const share = await measureGraphShare(cassette, {
    requireIds: armSpecs[arm].graphWindow === "off" ? [] : windowedPromptIds
  });
  const read: ArmAttempt = {
    facts,
    validity,
    share: {
      cassetteFirstAnswers: share.totals.firstAnswers,
      salvageKeptFirstAnswers: share.totals.firstSalvageKept,
      unrecognized: share.unrecognized.count,
      windowAnswers: share.byPrompt["graph.source_window"]?.firstAnswers ?? 0
    }
  };
  // The input guards run here, before anything is filed: a lever arm whose knob was silently off, an unresolved
  // generative row or an unrecognised extraction answer makes the arm void (it runs again once), never "valid" with a
  // report that can no longer be built (review round 2, item 2).
  if (validity.valid) {
    try {
      metricsOf(read);
    } catch (error) {
      // The base's own shape (subject, duplicate ids) is not the arm's: no rerun fixes it, so it is a named void the
      // verdict reads as inconclusive (round 3, item 3).
      if (error instanceof R30InputError) read.validity = withBase(validity, error.message);
      else if (error instanceof ArmInputError) read.validity = withRefusal(validity, error.message);
      else throw error;
    }
  }
  return { dir, record, ...raises, attempt: read };
}

export interface RunEvidence {
  run: RunRecord;
  slots: Partial<Record<ArmName, LoadedAttempt[]>>;
  panelRounds: PanelRound[];
}

/** An attempt's note relations (the export's count or the golden summary's digest, the larger). */
const noteRelationsOf = (attempt: ArmAttempt): number =>
  Math.max(attempt.facts.export.noteRelations, attempt.facts.summary.outputs.noteRelations.count);

/**
 * One attempt of one arm, loaded alone (A1's valid attempt first when the arm is not A1, for its note relations): an
 * arm report never waits on, or fails with, another arm's files (review S1).
 */
export async function loadSingleAttempt(
  root: string,
  run: string,
  arm: ArmName,
  attempt: 1 | 2
): Promise<LoadedAttempt | null> {
  let reference: { noteRelations: number } | undefined;
  if (arm !== "A1") {
    for (const first of [1, 2] as const) {
      const a1 = await loadAttempt(root, run, "A1", first, undefined);
      const valid = validRead(a1);
      if (valid) reference = { noteRelations: noteRelationsOf(valid) };
    }
  }
  return loadAttempt(root, run, arm, attempt, reference);
}

/** Everything filed under a run: each arm's attempts (A1 first, so the others read its note relations). */
export async function loadEvidence(root: string, run: string): Promise<RunEvidence> {
  const record = await readRunRecord(root, run);
  const slots: Partial<Record<ArmName, LoadedAttempt[]>> = {};
  let reference: { noteRelations: number } | undefined;
  for (const arm of ["A1", ...armNames.filter((name) => name !== "A1")] as ArmName[]) {
    const attempts: LoadedAttempt[] = [];
    for (const attempt of [1, 2] as const) {
      const loaded = await loadAttempt(root, run, arm, attempt, reference);
      if (loaded) attempts.push(loaded);
    }
    if (attempts.length > 0) slots[arm] = attempts;
    if (arm === "A1") {
      const valid = attempts.map(validRead).find((item) => item !== null);
      if (valid) reference = { noteRelations: noteRelationsOf(valid) };
    }
    if (arm === "A1" && !reference && Object.keys(slots).length === 1) {
      // A1 void (or absent): a stripped arm cannot be read against it.
      for (const other of armNames.filter((name) => name !== "A1"))
        if (existsSync(join(abFolder(root, run), other)))
          throw new ArmInputError(
            `${other} is filed but A1 has no valid attempt: a stripped arm is not judged without it`
          );
    }
  }
  return { run: record, slots, panelRounds: await readPanelRounds(root, run) };
}

export function toAbEvidence(evidence: RunEvidence): AbEvidence {
  return {
    slots: Object.fromEntries(
      Object.entries(evidence.slots).map(([arm, loaded]) => [
        arm,
        loaded!.map((item) => item.attempt)
      ])
    ),
    floorThreshold: evidence.run.floorThreshold,
    panelRounds: evidence.panelRounds,
    noLeverDryRun: evidence.run.noLeverDryRun,
    noLeverSource: evidence.run.noLeverSource
  };
}

// --- The panel's files -----------------------------------------------------------------------------------------------------

const panelFolder = (root: string, run: string, round: string) =>
  join(abFolder(root, run), "panel", round);

export const roundId = (candidate: ArmName, control: ArmName) => `${candidate}-${control}`;

export function parseRound(value: string): { candidate: ArmName; control: ArmName } {
  const [candidate, control, ...rest] = value.split(":");
  if (
    rest.length > 0 ||
    !(armNames as readonly string[]).includes(candidate ?? "") ||
    !(armNames as readonly string[]).includes(control ?? "")
  )
    throw new PanelInputError(
      `--round must be <candidate>:<control>, as B1:A2 (arms ${armNames.join(", ")})`
    );
  return { candidate: candidate as ArmName, control: control as ArmName };
}

const validAttempt = (evidence: RunEvidence, arm: ArmName): ArmAttempt => {
  const slot = resolveSlot(
    arm,
    evidence.slots[arm]?.map((item) => item.attempt)
  );
  if (slot.state !== "valid")
    throw new PanelInputError(`${arm} has no valid attempt: its summaries are not judged`);
  return slot.attempt;
};

/** Writes the blind pages (`pages/`) and the key (`key.json`) of one round; the judges get `pages/` only. */
export async function writePanelRound(
  root: string,
  run: string,
  round: { candidate: ArmName; control: ArmName }
): Promise<{
  folder: string;
  pages: number;
  skipped: number;
  unpaired: number;
  seed: string;
}> {
  const evidence = await loadEvidence(root, run);
  const a1 = validAttempt(evidence, "A1").facts.export.summaries;
  const candidate = validAttempt(evidence, round.candidate).facts.export.summaries;
  const control = validAttempt(evidence, round.control).facts.export.summaries;
  const built = buildPanelPages({
    seed: evidence.run.commit,
    reference: a1,
    candidates: [
      { arm: round.candidate, summaries: candidate },
      { arm: round.control, summaries: control }
    ]
  });
  const folder = panelFolder(root, run, roundId(round.candidate, round.control));
  if (existsSync(join(folder, "key.json")))
    throw new PanelInputError(
      `the round ${roundId(round.candidate, round.control)} already has pages: the order is never drawn again`
    );
  await mkdir(join(folder, "pages"), { recursive: true });
  for (const page of built.pages)
    await writeFile(
      join(folder, "pages", `${String(page.page).padStart(3, "0")}.txt`),
      page.prompt
    );
  await writeFile(
    join(folder, "key.json"),
    `${JSON.stringify({ round, seed: built.seed, key: built.key, skipped: built.skipped, unpaired: built.unpaired }, null, 2)}\n`
  );
  return {
    folder,
    pages: built.pages.length,
    skipped: built.skipped.length,
    unpaired: built.unpaired.length,
    seed: built.seed
  };
}

/** Reads the three judges' answer files, combines them with the key and writes the round (`round.json`). */
export async function writePanelVerdict(
  root: string,
  run: string,
  round: { candidate: ArmName; control: ArmName },
  answerFiles: readonly string[]
): Promise<PanelRound> {
  const folder = panelFolder(root, run, roundId(round.candidate, round.control));
  const key = (await readJson(
    join(folder, "key.json"),
    "the round's key (write the pages first)"
  )) as {
    key: PanelKeyEntry[];
    unpaired: Array<{ item: string; missingIn: ArmName }>;
  };
  const judges: JudgeAnswers[] = [];
  for (const file of answerFiles) {
    const parsed = (await readJson(file, "an answer file")) as Partial<JudgeAnswers>;
    if (
      typeof parsed.judge !== "string" ||
      typeof parsed.answers !== "object" ||
      parsed.answers === null
    )
      throw new PanelInputError(`${basename(file)} is not {judge, answers}`);
    judges.push({ judge: parsed.judge, answers: parsed.answers });
  }
  const verdicts = pageVerdicts(key.key, judges);
  const built = panelRound(verdicts, round.candidate, round.control, key.unpaired);
  await writeFile(
    join(folder, "round.json"),
    `${JSON.stringify({ round: built, verdicts: verdicts.map((v) => ({ page: v.page, item: v.item, arm: v.arm, answers: v.answers, verdict: v.verdict })) }, null, 2)}\n`
  );
  return built;
}

export async function readPanelRounds(root: string, run: string): Promise<PanelRound[]> {
  const base = join(abFolder(root, run), "panel");
  if (!existsSync(base)) return [];
  const rounds: PanelRound[] = [];
  for (const name of (await readdir(base)).sort()) {
    const file = join(base, name, "round.json");
    if (!existsSync(file)) continue;
    const parsed = JSON.parse(await readFile(file, "utf8")) as { round?: PanelRound };
    if (!parsed.round)
      throw new PanelInputError(`${join("panel", name, "round.json")} holds no round`);
    rounds.push(parsed.round);
  }
  return rounds;
}

// --- The reports -------------------------------------------------------------------------------------------------------------

const fixed = (value: number | null | undefined, digits = 4) =>
  value === null || value === undefined ? "n/a" : value.toFixed(digits);

export interface ArmReport {
  arm: ArmName;
  attempt: 1 | 2;
  commit: string;
  helperSha256: string;
  cap: number;
  /** The raises of the cap the APP recorded it read while the arm ran (summary `tokenCap`, F6 D54); only when any. */
  capRaises?: AppCapRaise[];
  /** The raises `--raise-cap` filed (`cap-raises.json`); only when any. */
  capRaisesFiled?: ArmCapRaise[];
  /** Set when the two lists differ (the caps raised to, in order): what differs, in words. */
  capRaisesDiffer?: string;
  graphWindow: string;
  validity: ArmValidity;
  /** Only when a later tool read the arm again (`--export --replace`): the export it replaced and both tools. */
  exportReread?: {
    replaced: NonNullable<ArmExport["replaces"]>;
    exportedAt: string;
    tool: ArmExportTool | null;
  };
  liveTokens: number;
  /** The measures below are null for a void attempt: a void arm's numbers are never computed or read (round 2, item 6). */
  r30: {
    fit: number;
    e2Reading: number;
    direct: number;
    scaled: number;
    within: boolean;
    x7n: number | null;
    unresolved: number;
    /** Rows that name chapters with a single-document root, attributed to the chapters (D53 R7). */
    mixedRows: number;
  } | null;
  notesDigest: string | null;
  entities: number | null;
  share: {
    firstCalls: number;
    repairCalls: number;
    salvageKept: number;
    value: number | null;
  } | null;
  /** The record's retries of transient failures (D53 R4): calls, retries, recovered, exhausted, by task. */
  recordRetries: ArmValidity["recordRetries"];
  /** Live embeddings that are not the note layer's, per operation (D53 R1). */
  liveOtherEmbeddings: Record<string, number>;
  /** The distinct writer providers and models of the remote generative calls. */
  remoteRoutes: string[];
  /** Rows on a local lane (reranking, embeddings), by task: not in R30, listed beside it (D53 R6). */
  localRowsByTask: Record<string, number>;
  /**
   * T183's proof: receipts, the sizes they name, answers to the windowed prompt, and the coverage blocks the receipts
   * carry (`coverageOperations` counts the receipts that carry one; `coverageWindows` is the windows they sum to).
   */
  window: {
    receipts: number;
    sizes: Array<number | null>;
    answers: number;
    coverageOperations: number;
    coverageWindows: number;
    /** T183's coverage totals: repair calls sent, those that failed, passages left unaccounted for, items dropped at the merge bounds. */
    coverageRepairs: number;
    failedCoverageRepairs: number;
    unaccountedPassages: number;
    droppedAtBounds: { entities: number; relations: number };
  };
}

/** The export's rows on a local lane, by task type (D53 R6: not in R30, as in X7). */
const localRowsOf = (attempt: ArmAttempt): Record<string, number> => {
  const rows: Record<string, number> = {};
  for (const call of attempt.facts.export.calls)
    if ((call.lane ?? "").startsWith("local")) rows[call.taskType] = (rows[call.taskType] ?? 0) + 1;
  return rows;
};

const noWindow: ArmReport["window"] = {
  receipts: 0,
  sizes: [],
  answers: 0,
  coverageOperations: 0,
  coverageWindows: 0,
  coverageRepairs: 0,
  failedCoverageRepairs: 0,
  unaccountedPassages: 0,
  droppedAtBounds: { entities: 0, relations: 0 }
};

/**
 * The raises of an attempt for its report: the app's own list is the record (it lists every raise it read); the filed
 * list is shown beside it, and any difference in the caps raised to is flagged. A raise filed after the stop, or two
 * raises between two of the app's checks, are the usual causes; both are information, never a token_limit.
 */
function capRaisesReport(
  loaded: LoadedAttempt
): Pick<ArmReport, "capRaises" | "capRaisesFiled" | "capRaisesDiffer"> {
  const read = loaded.capRaisesRead ?? [];
  const filed = loaded.capRaisesFiled ?? [];
  const caps = (raises: ArmCapRaise[]) => raises.map((raise) => raise.to).join(", ") || "none";
  const differ = caps(read) !== caps(filed);
  return {
    ...(read.length > 0 ? { capRaises: read } : {}),
    ...(filed.length > 0 ? { capRaisesFiled: filed } : {}),
    ...(differ
      ? {
          capRaisesDiffer: `the app recorded raises to ${caps(read)}${loaded.capRaisesRead ? "" : " (its summary has no cap record)"}, ${capRaisesFileName} files raises to ${caps(filed)}`
        }
      : {})
  };
}

export function buildArmReport(loaded: LoadedAttempt): ArmReport {
  const read = loaded.attempt;
  const base = {
    arm: read.facts.arm,
    attempt: read.facts.attempt,
    commit: loaded.record.commit,
    helperSha256: loaded.record.helperSha256,
    cap: loaded.record.cap,
    ...capRaisesReport(loaded),
    graphWindow: loaded.record.graphWindow,
    validity: read.validity,
    recordRetries: read.validity.recordRetries,
    liveOtherEmbeddings: read.validity.liveOtherEmbeddings,
    remoteRoutes: read.validity.remoteRoutes,
    localRowsByTask: isPlaceholder(read) ? {} : localRowsOf(read)
  };
  // A placeholder holds no calls; a void attempt keeps its counts but no measure: its input guards may be the very
  // reason it is void, and computing them would refuse the whole report (round 2, item 6).
  if (isPlaceholder(read))
    return {
      ...base,
      liveTokens: read.liveTokens ?? 0,
      r30: null,
      notesDigest: null,
      entities: null,
      share: null,
      window: noWindow
    };
  const coverage = read.facts.export.windowCoverage;
  const reread = rereadOf(read.facts.export);
  const window: ArmReport["window"] = {
    receipts: read.facts.export.windowReceipts.length,
    sizes: [
      ...new Set(read.facts.export.windowReceipts.map((receipt) => receipt.maxInputCharacters))
    ],
    answers: read.share.windowAnswers,
    coverageOperations: coverage.operations,
    coverageWindows: coverage.windows,
    coverageRepairs: coverage.coverageRepairs,
    failedCoverageRepairs: coverage.failedCoverageRepairs,
    unaccountedPassages: coverage.unaccountedPassages,
    droppedAtBounds: {
      entities: coverage.droppedEntitiesAtBounds,
      relations: coverage.droppedRelationsAtBounds
    }
  };
  const liveTokens = read.facts.summary.cassette.liveTokens;
  if (!read.validity.valid)
    return {
      ...base,
      liveTokens,
      r30: null,
      notesDigest: null,
      entities: null,
      share: null,
      window,
      ...(reread ? { exportReread: reread } : {})
    };
  const metrics = metricsOf(read);
  const r30: R30Result = metrics.r30;
  return {
    ...base,
    ...(reread ? { exportReread: reread } : {}),
    liveTokens,
    r30: {
      fit: r30.r30,
      e2Reading: r30.e2Reading.value,
      direct: r30.direct.calls,
      scaled: r30.direct.scaledTo30,
      within: r30.check.within,
      x7n: r30.x7n.generative.perChapter,
      unresolved: r30.attribution.unresolved.length,
      mixedRows: r30.attribution.mixedRows
    },
    notesDigest: metrics.notes.sha256,
    entities: metrics.entityTotal,
    share: metrics.share,
    window
  };
}

/** The record's retries as a line: calls that failed transiently, retries, recovered, exhausted, and by task. */
export function retriesText(retries: ArmReport["recordRetries"]): string {
  if (!retries) return "none recorded";
  const byTask = Object.entries(retries.byTask ?? {})
    .map(([task, count]) => `${task} ${count}`)
    .join(", ");
  return `${retries.calls} calls failed transiently, ${retries.retries} retries, ${retries.recovered} recovered, ${retries.exhausted} exhausted${byTask ? ` (by task: ${byTask})` : ""}`;
}

/**
 * A lever whose retried graph calls exceed its control's is flagged (D53 R4: information, no gate): the windows may
 * provoke stalls the record's retry absorbs, and nothing else would say so.
 */
export function retryFlags(arms: readonly ArmReport[]): string[] {
  const pairs: Array<[ArmName, ArmName]> = [
    ["B1", "A2"],
    ["B2", "A3"],
    ["L2a", "A2"]
  ];
  const graphRetries = (arm: ArmReport | undefined) =>
    Number(arm?.recordRetries?.byTask?.["knowledge-graph-generation"] ?? 0);
  // The valid attempt only: a void attempt's retries say nothing of the arm the verdict reads.
  const last = (name: ArmName) =>
    arms.filter((arm) => arm.arm === name && arm.validity.valid).at(-1);
  return pairs.flatMap(([lever, control]) =>
    last(lever) && last(control) && graphRetries(last(lever)) > graphRetries(last(control))
      ? [
          `${lever} retried ${graphRetries(last(lever))} graph calls against ${control}'s ${graphRetries(last(control))}: the windows may provoke stalls the record's retry absorbs (information, no gate)`
        ]
      : []
  );
}

const toolText = (tool: ArmExportTool | null | undefined, none: string) =>
  tool ? `tool commit ${tool.commit}${tool.dirty ? " (with uncommitted changes)" : ""}` : none;

/** The note a re-read export carries into its arm's report: what it replaced, and both tools. */
function rereadOf(exported: ArmExport): ArmReport["exportReread"] {
  if (!exported.replaces) return undefined;
  return {
    replaced: exported.replaces,
    exportedAt: exported.exportedAt,
    tool: exported.tool ?? null
  };
}

export function renderArmMarkdown(report: ArmReport): string {
  const v = report.validity;
  const lines = [
    `# ${report.arm}${report.attempt === 2 ? " (rerun)" : ""}: ${v.valid ? "valid" : "VOID"}`,
    "",
    `Build commit ${report.commit.slice(0, 8)}; helper sha256 ${report.helperSha256}; window ${report.graphWindow}; cap ${report.cap}; live tokens ${report.liveTokens}.`,
    ...(report.capRaises?.length
      ? [
          `Cap raised while the arm ran, as the app recorded it (D54, not a token_limit): ${report.capRaises
            .map(
              (raise) =>
                `${raise.from} -> ${raise.to} at ${raise.at} (${raise.liveTokens} live tokens spent)`
            )
            .join("; ")}.`
        ]
      : []),
    ...(report.capRaisesDiffer
      ? [
          `WARNING: the raises filed by --raise-cap differ from the app's: ${report.capRaisesDiffer} (a raise filed after the stop or between two checks is not read; look before trusting either).`
        ]
      : []),
    ...(v.valid
      ? []
      : ["", "Void because:", ...v.reasons.map((reason) => `- ${describeVoid(reason)}`)]),
    "",
    ...(report.r30 && report.share
      ? [
          `R30 ${fixed(report.r30.fit, 2)} (E2 reads ${fixed(report.r30.e2Reading, 2)}); direct check ${fixed(report.r30.direct, 2)} calls, ${fixed(report.r30.scaled, 2)} scaled, ${report.r30.within ? "within" : "OUTSIDE"}; X7N ${fixed(report.r30.x7n, 1)}; unresolved rows ${report.r30.unresolved}; mixed rows ${report.r30.mixedRows}`,
          `Notes digest ${report.notesDigest}; entities ${report.entities}; repair and salvage share ${fixed(report.share.value)} (${report.share.repairCalls} repairs + ${report.share.salvageKept} salvaged over ${report.share.firstCalls} first calls)`
        ]
      : [
          "No measures: a void attempt's R30, digest, entities and share are neither computed nor read."
        ]),
    `Record retries: ${retriesText(report.recordRetries)}`,
    `Writer route: ${report.remoteRoutes.join(", ") || "no remote call"}; window proof: ${report.window.receipts} receipts of ${report.window.sizes.join("/") || "none"} characters, ${report.window.answers} window answers; coverage read from the receipts' coverage blocks (not from monitoring operations): ${report.window.coverageOperations} receipts carry one, summing ${report.window.coverageWindows} windows; coverage repairs ${report.window.coverageRepairs} (${report.window.failedCoverageRepairs} failed), ${report.window.unaccountedPassages} unaccounted passages, dropped at the merge bounds ${report.window.droppedAtBounds.entities} entities and ${report.window.droppedAtBounds.relations} relations (batch arms cannot drop at bounds: subtract before comparing any salvage figure, never add the two records)`,
    ...(report.exportReread
      ? [
          `Export read again (--export --replace): the export of ${report.exportReread.replaced.exportedAt}, kept as ${report.exportReread.replaced.file}, was read by ${toolText(report.exportReread.replaced.tool, `an earlier tool that recorded no commit; the run's build commit is ${report.commit}`)}; this one was read at ${report.exportReread.exportedAt} by ${toolText(report.exportReread.tool, "a tool that recorded no commit")}`
        ]
      : []),
    `Live embeddings that are not the note layer's (expected, D53 R1): ${
      Object.entries(report.liveOtherEmbeddings)
        .map(([operation, calls]) => `${operation} ${calls}`)
        .join(", ") || "none"
    }`,
    `Rows on a local lane, not in R30 (D53 R6): ${
      Object.entries(report.localRowsByTask)
        .map(([task, calls]) => `${task} ${calls}`)
        .join(", ") || "none"
    }`,
    `Failed rows by task and lane: ${v.failedRows.map((row) => `${row.task} on ${row.lane} ${row.calls}`).join(", ") || "none"}`,
    `Failed AI calls ${JSON.stringify(v.failedCalls)}; replayable ${v.replayable}; incidents ${v.incidents.length === 0 ? "none" : v.incidents.map((i) => `${i.kind} x${i.count}`).join(", ")}; clean deadline failures ${v.deadlineFailuresWithoutIncident}`,
    "",
    "## Live calls by operation",
    "",
    "| Operation | Calls | Total ms | p50 | p95 | Max |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...Object.entries(v.live.calls).map(([operation, calls]) => {
      const t = v.live.timings[operation]!;
      return `| ${operation} | ${calls} | ${t.totalMs} | ${t.p50Ms} | ${t.p95Ms} | ${t.maxMs} |`;
    }),
    "",
    `Wall time of the live calls: ${v.live.wallMs === null ? "n/a" : `${v.live.wallMs} ms`}.`,
    ""
  ];
  return lines.join("\n");
}

/** Writes `validity.json`, `report.json` and `report.md` into one arm's folder (the runner's rerun rule reads the first). */
export async function writeArmReport(
  root: string,
  run: string,
  arm: ArmName,
  attempt: 1 | 2
): Promise<{ report: ArmReport; folder: string }> {
  await readRunRecord(root, run);
  const armPath = join(abFolder(root, run), armFolderName(arm, attempt), "arm.json");
  if (existsSync(armPath)) {
    const filed = armRecordSchema.parse(await readJson(armPath, `${arm}'s record`));
    if (filed.finishedAt === null)
      throw new ArmInputError(
        `${arm} attempt ${attempt} never finished: file it with --arm-finish ${arm} --run ${run} first`
      );
  }
  let loaded: LoadedAttempt | null;
  try {
    loaded = await loadSingleAttempt(root, run, arm, attempt);
  } catch (error) {
    // The paid route is a hard stop of the whole A/B (D53 R8): filed for every arm to see, exit 6, no validity filed.
    if (error instanceof PaidRouteError) {
      const file = await writePaidRoute(root, run, {
        arm,
        attempt,
        rows: error.rows,
        tokens: error.tokens
      });
      throw new ArmRunnerError(`${error.message}; filed as ${file}`, armExitCodes.paidRoute);
    }
    // A configuration refusal leaves a marker the next plan reads: the same attempt number is planned again, the
    // refused folder is moved aside by the tool (never deleted), and its tokens keep counting (round 4, item 2).
    if (error instanceof ArmConfigurationError) {
      const dir = join(abFolder(root, run), armFolderName(arm, attempt));
      let tokens = 0;
      try {
        tokens = Number(
          (
            JSON.parse(await readFile(join(dir, "golden-summary.json"), "utf8")) as {
              cassette?: { liveTokens?: number };
            }
          ).cassette?.liveTokens ?? 0
        );
      } catch {
        // No summary to read: the attempt's cassette is counted by the cumulative stop anyway.
      }
      await writeFile(
        join(dir, configRefusedFileName),
        `${JSON.stringify({ format: "memora-ab-config-refused", version: 1, arm, attempt, reason: error.message, tokens, filedAt: new Date().toISOString() }, null, 2)}\n`
      );
      throw new ArmRunnerError(
        `${error.message}. Fix that in the build or the launch; the next --arm plans ${arm} attempt ${attempt} again (this attempt's folder is moved to ${arm}.refused-<n> inside the run, never deleted, and its ${tokens} tokens keep counting against the cumulative stop; a second refusal of the same arm stops for the orchestrator)`
      );
    }
    throw error;
  }
  if (!loaded) throw new ArmInputError(`${arm} attempt ${attempt} is not filed under ${run}`);
  // The classification already holds the input guards (loadAttempt runs them): an arm they refuse is filed void with a
  // refused_input reason, so it runs again once, as any void, and no later arm is planned on it.
  await writeFile(
    join(loaded.dir, "validity.json"),
    `${JSON.stringify(loaded.attempt.validity, null, 2)}\n`
  );
  const report = buildArmReport(loaded);
  await writeFile(join(loaded.dir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(loaded.dir, "report.md"), renderArmMarkdown(report));
  return { report, folder: loaded.dir };
}

export interface FinalReport {
  format: "memora-ab-report";
  version: 1;
  run: string;
  commit: string;
  floorThreshold: number;
  floorSource: string;
  helperSha256: string;
  arms: ArmReport[];
  /** Information flags, no gate: a lever whose record retries on graph calls exceed its control's (D53 R4). */
  flags: string[];
  decision: AbDecision;
  panelRounds: Array<{ candidate: ArmName; control: ArmName; items: number }>;
}

export function buildFinalReport(evidence: RunEvidence): FinalReport {
  const decision = decideAb(toAbEvidence(evidence));
  const arms = Object.values(evidence.slots).flatMap((loaded) => loaded!.map(buildArmReport));
  return {
    format: "memora-ab-report",
    version: 1,
    run: evidence.run.run,
    commit: evidence.run.commit,
    floorThreshold: evidence.run.floorThreshold,
    floorSource: evidence.run.floorSource,
    helperSha256: evidence.run.helperSha256,
    arms,
    flags: retryFlags(arms),
    decision,
    panelRounds: evidence.panelRounds.map((round) => ({
      candidate: round.candidate,
      control: round.control,
      items: round.items.length
    }))
  };
}

/** The verdict line the orchestrator reads first, then the tables. */
export function renderFinalMarkdown(report: FinalReport): string {
  const d = report.decision;
  const headline =
    d.status === "pending"
      ? `PENDING: ${d.needs.map((need) => (need.kind === "panel" ? `judge ${need.candidate}:${need.control}` : `${need.kind} ${need.arm}`)).join(", ")}`
      : `VERDICT: ${d.verdict ?? "n/a"}`;
  const lines = [
    headline,
    ...(d.e2 ? [`E2: ${d.e2.text}`] : []),
    ...(d.e3 ? [`E3: ${d.e3}`] : []),
    ...(d.ownerTold ? ["The owner is told (Q1c): the exit is not held."] : []),
    "",
    `# Ingestion A/B ${report.run}`,
    "",
    `Build commit ${report.commit}; helper ${report.helperSha256}; floor threshold ${report.floorThreshold} (${report.floorSource}).`,
    "",
    "## Arms",
    "",
    "| Arm | Attempt | Valid | R30 (E2 reads) | Direct x30/32 | X7N | Live tokens | Share | Entities | Record retries (calls/recovered/exhausted) |",
    "| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    ...report.arms.map(
      (arm) =>
        `| ${arm.arm} | ${arm.attempt} | ${arm.validity.valid ? "yes" : `VOID: ${arm.validity.reasons.map(describeVoid).join("; ")}`} | ${fixed(arm.r30?.fit, 2)} (${fixed(arm.r30?.e2Reading, 2)}) | ${fixed(arm.r30?.scaled, 2)} | ${fixed(arm.r30?.x7n, 1)} | ${arm.liveTokens} | ${fixed(arm.share?.value)} | ${arm.entities ?? "n/a"} | ${arm.recordRetries ? `${arm.recordRetries.calls}/${arm.recordRetries.recovered}/${arm.recordRetries.exhausted}` : "none"} |`
    ),
    "",
    ...(report.flags.length > 0
      ? ["Flags (information, no gate):", ...report.flags.map((flag) => `- ${flag}`), ""]
      : []),
    "## Comparisons",
    ""
  ];
  for (const c of d.comparisons) {
    lines.push(
      `### ${c.label}: ${c.outcome}`,
      "",
      `- floor: rec(A|A1) ${fixed(c.floor.recControl)} against ${c.floor.threshold} (${c.floor.low ? "LOW" : "ok"})`,
      `- recall: rec(B|A1) ${fixed(c.recall.lever)} against the bar ${fixed(c.recall.bar)}: margin ${fixed(c.recall.margin)} (${c.recall.state})`,
      `- precision: ${fixed(c.precision.lever)} against ${fixed(c.precision.control)} - 0.05 (${c.precision.holds ? "holds" : "FAILS"}); relation recall ${fixed(c.relationRecall.lever)} against ${fixed(c.relationRecall.control)} (reported)`,
      `- entities per source: ${fixed(c.entities.ratio, 3)} x the control's (${c.entities.holds ? "holds" : "FAILS"})`,
      `- repair and salvage share: ${fixed(c.salvage.lever)} against A1's ${fixed(c.salvage.a1)} + 2 points (${c.salvage.holds ? "holds" : "FAILS"})`,
      `- guards: notes digests ${c.guards.notesDigest.equal ? "equal" : "DIFFER"}; failed graph stages ${c.guards.failedGraphStages.total}; remote deadline failures ${c.guards.deadlineFailures.total}`,
      `- panel: ${c.panel ? `${c.panel.state}, n ${c.panel.n}, m ${fixed(c.panel.m)}, hw ${fixed(c.panel.hw)}, m - hw ${fixed(c.panel.lower)}${c.panel.reason ? ` (${c.panel.reason})` : ""}` : "not judged"}`,
      `- R30 ${fixed(c.r30.value, 2)} against ${c.r30.bar} (${c.r30.holds ? "holds" : "above"})`,
      `- E3 ${c.e3.state}${c.e3.reasons.length ? `: ${c.e3.reasons.join("; ")}` : ""}`,
      ""
    );
  }
  if (d.l1Alone)
    lines.push(
      `### L1 alone (${d.l1Alone.label})`,
      "",
      `R30 ${fixed(d.l1Alone.r30, 2)}; premise "B1's summary calls do not depend on the window": ${d.summaryIndependence?.checked ? (d.summaryIndependence.independent ? `checked against ${d.summaryIndependence.against}` : "VIOLATED") : "not checked (no second windowed arm)"}`,
      ""
    );
  lines.push("## Log", "", ...d.log.map((line) => `- ${line}`), "");
  return lines.join("\n");
}

export async function writeFinalReport(
  root: string,
  run: string
): Promise<{ report: FinalReport; markdown: string; folder: string }> {
  const evidence = await loadEvidence(root, run);
  const report = buildFinalReport(evidence);
  const markdown = renderFinalMarkdown(report);
  const folder = abFolder(root, run);
  await writeFile(join(folder, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(folder, "report.md"), markdown);
  return { report, markdown, folder };
}
