/**
 * The A/B's run folder (`<root>/.cache/f6/ab/<run>/`): its record, its arms' evidence, the panel's files and the
 * reports (spec 4.3; F6 T182). Everything here reads files the arm runner and the export wrote and writes only inside
 * the run folder; nothing starts a process or reads a database.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import { measureGraphShare } from "../golden/graph-salvage-share.ts";
import type { R30Result } from "../golden/r30.ts";
import {
  ArmRunnerError,
  abFolder,
  armFolderName,
  armRecordSchema,
  readRunRecord,
  runRecordSchema,
  type ArmRecord,
  type RunRecord
} from "./ingestion-ab-arm-runner.ts";
import { parseArmExport } from "./ingestion-ab-export.ts";
import {
  buildPanelPages,
  pageVerdicts,
  panelRound,
  PanelInputError,
  type JudgeAnswers,
  type PanelKeyEntry,
  type PanelRound
} from "./ingestion-ab-panel.ts";
import { armNames, cumulativeStopTokens, type ArmName } from "./ingestion-ab-registration.ts";
import {
  ArmInputError,
  classifyArm,
  describeVoid,
  parseGoldenSummary,
  type ArmFacts,
  type ArmValidity
} from "./ingestion-ab-validity.ts";
import {
  decideAb,
  metricsOf,
  resolveSlot,
  type AbDecision,
  type AbEvidence,
  type ArmAttempt
} from "./ingestion-ab-verdict.ts";

const sha1 = /^[0-9a-f]{40}$/u;

export interface InitRunInput {
  root: string;
  run: string;
  commit: string;
  helperSha256: string;
  floorThreshold?: number | undefined;
  floorSource?: string | undefined;
  noLeverDryRun?: number | null | undefined;
  /** O1's report (`o1.json`): its floor threshold and no-lever dry run fill the two fields above. */
  o1?:
    | {
        floor: { threshold: number };
        toRecord: { floor: string };
        dryRun: { r30: number; e2Reading: { value: number } };
      }
    | undefined;
  now?: () => Date;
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
  const floorThreshold = input.floorThreshold ?? input.o1?.floor.threshold;
  if (floorThreshold === undefined)
    throw new ArmRunnerError(
      "the floor threshold is needed: pass --o1-report (O1's output) or --floor-threshold"
    );
  const noLever = input.noLeverDryRun ?? input.o1?.dryRun.e2Reading.value ?? null;
  const record = runRecordSchema.parse({
    format: "memora-ab-run",
    version: 1,
    run: input.run,
    commit: input.commit,
    createdAt: (input.now ?? (() => new Date()))().toISOString(),
    helperSha256: input.helperSha256,
    floorThreshold,
    floorSource: input.floorSource ?? input.o1?.toRecord.floor ?? "given on the command line",
    noLeverDryRun: noLever,
    cumulativeStopTokens,
    ca1: "A1/cassette"
  });
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "run.json"), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

// --- Evidence -------------------------------------------------------------------------------------------------------------

export interface LoadedAttempt {
  dir: string;
  record: ArmRecord;
  attempt: ArmAttempt;
}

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
  const summary = parseGoldenSummary(
    await readJson(
      join(dir, "golden-summary.json"),
      `${arm}'s golden summary (the app left none?)`
    ),
    `${arm}'s golden summary`
  );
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
  const validity = classifyArm(facts);
  const cassette = join(resolve(root), record.cassette);
  if (!existsSync(join(cassette, "cassette.json")))
    throw new ArmInputError(`${arm}'s cassette is missing: ${record.cassette}`);
  const share = await measureGraphShare(cassette);
  return {
    dir,
    record,
    attempt: {
      facts,
      validity,
      share: {
        cassetteFirstAnswers: share.totals.firstAnswers,
        salvageKeptFirstAnswers: share.totals.firstSalvageKept,
        unrecognized: share.unrecognized.count
      }
    }
  };
}

export interface RunEvidence {
  run: RunRecord;
  slots: Partial<Record<ArmName, LoadedAttempt[]>>;
  panelRounds: PanelRound[];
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
      const valid = attempts.find((item) => item.attempt.validity.valid);
      if (valid) {
        const metrics = metricsOf(valid.attempt);
        reference = { noteRelations: metrics.noteRelations };
      }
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
    noLeverDryRun: evidence.run.noLeverDryRun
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
  candidateMissing: number;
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
    `${JSON.stringify({ round, seed: built.seed, key: built.key, skipped: built.skipped, candidateMissing: built.candidateMissing }, null, 2)}\n`
  );
  return {
    folder,
    pages: built.pages.length,
    skipped: built.skipped.length,
    candidateMissing: built.candidateMissing.length,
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
    candidateMissing: string[];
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
  const built = panelRound(verdicts, round.candidate, round.control, key.candidateMissing);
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
  graphWindow: string;
  validity: ArmValidity;
  liveTokens: number;
  r30: {
    fit: number;
    e2Reading: number;
    direct: number;
    scaled: number;
    within: boolean;
    x7n: number | null;
    unresolved: number;
  };
  notesDigest: string;
  entities: number;
  share: { firstCalls: number; repairCalls: number; salvageKept: number; value: number | null };
}

export function buildArmReport(loaded: LoadedAttempt): ArmReport {
  const metrics = metricsOf(loaded.attempt);
  const r30: R30Result = metrics.r30;
  return {
    arm: loaded.attempt.facts.arm,
    attempt: loaded.attempt.facts.attempt,
    commit: loaded.record.commit,
    helperSha256: loaded.record.helperSha256,
    cap: loaded.record.cap,
    graphWindow: loaded.record.graphWindow,
    validity: loaded.attempt.validity,
    liveTokens: loaded.attempt.facts.summary.cassette.liveTokens,
    r30: {
      fit: r30.r30,
      e2Reading: r30.e2Reading.value,
      direct: r30.direct.calls,
      scaled: r30.direct.scaledTo30,
      within: r30.check.within,
      x7n: r30.x7n.generative.perChapter,
      unresolved: r30.attribution.unresolved.length
    },
    notesDigest: metrics.notes.sha256,
    entities: metrics.entityTotal,
    share: metrics.share
  };
}

export function renderArmMarkdown(report: ArmReport): string {
  const v = report.validity;
  const lines = [
    `# ${report.arm}${report.attempt === 2 ? " (rerun)" : ""}: ${v.valid ? "valid" : "VOID"}`,
    "",
    `Build commit ${report.commit.slice(0, 8)}; helper sha256 ${report.helperSha256}; window ${report.graphWindow}; cap ${report.cap}; live tokens ${report.liveTokens}.`,
    ...(v.valid
      ? []
      : ["", "Void because:", ...v.reasons.map((reason) => `- ${describeVoid(reason)}`)]),
    "",
    `R30 ${fixed(report.r30.fit, 2)} (E2 reads ${fixed(report.r30.e2Reading, 2)}); direct check ${fixed(report.r30.direct, 2)} calls, ${fixed(report.r30.scaled, 2)} scaled, ${report.r30.within ? "within" : "OUTSIDE"}; X7N ${fixed(report.r30.x7n, 1)}; unresolved rows ${report.r30.unresolved}`,
    `Notes digest ${report.notesDigest}; entities ${report.entities}; repair and salvage share ${fixed(report.share.value)} (${report.share.repairCalls} repairs + ${report.share.salvageKept} salvaged over ${report.share.firstCalls} first calls)`,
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
  const evidence = await loadEvidence(root, run);
  const loaded = evidence.slots[arm]?.find((item) => item.attempt.facts.attempt === attempt);
  if (!loaded) throw new ArmInputError(`${arm} attempt ${attempt} is not filed under ${run}`);
  const report = buildArmReport(loaded);
  await writeFile(
    join(loaded.dir, "validity.json"),
    `${JSON.stringify(report.validity, null, 2)}\n`
  );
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
  decision: AbDecision;
  panelRounds: Array<{ candidate: ArmName; control: ArmName; items: number }>;
}

export function buildFinalReport(evidence: RunEvidence): FinalReport {
  const decision = decideAb(toAbEvidence(evidence));
  return {
    format: "memora-ab-report",
    version: 1,
    run: evidence.run.run,
    commit: evidence.run.commit,
    floorThreshold: evidence.run.floorThreshold,
    floorSource: evidence.run.floorSource,
    helperSha256: evidence.run.helperSha256,
    arms: Object.values(evidence.slots).flatMap((loaded) => loaded!.map(buildArmReport)),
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
    "| Arm | Attempt | Valid | R30 (E2 reads) | Direct x30/32 | X7N | Live tokens | Share | Entities |",
    "| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...report.arms.map(
      (arm) =>
        `| ${arm.arm} | ${arm.attempt} | ${arm.validity.valid ? "yes" : `VOID: ${arm.validity.reasons.map(describeVoid).join("; ")}`} | ${fixed(arm.r30.fit, 2)} (${fixed(arm.r30.e2Reading, 2)}) | ${fixed(arm.r30.scaled, 2)} | ${fixed(arm.r30.x7n, 1)} | ${arm.liveTokens} | ${fixed(arm.share.value)} | ${arm.entities} |`
    ),
    "",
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
