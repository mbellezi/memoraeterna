/**
 * The A/B's guards and verdict (spec 4.3 "Guards", "Verdict"; `docs/kpi-f6.md` section 4; D14-D16; F6 T182). Pure: it
 * reads arm records (the classified, exported arms) and the panel's rounds, and returns what the registration says:
 *
 *   pass         E2 and E3 hold at a step (B1, the mean of B1 and B2, L2a, or L1 alone);
 *   fail         E3 does not hold (or R30 is above 15 with E3 holding), which sends the ladder on;
 *   inconclusive a floor below its threshold, recall within one point of its bar, or a panel that is neither pass nor
 *                fail: B2 and A3 run once and the means decide;
 *   pending      an arm still to run or rerun, a panel still to judge: the decision is not made, never guessed;
 *   resolution   the automatic resolution of D16: E2 "not met at 15, re-based" at the R30 of the best E3-holding step,
 *                or "no valid control" at the no-lever R30 when A1 is void twice.
 *
 * THE PRECEDENCE (the registration lists the conditions, not their order; this is the reading, pinned by the test):
 *   1. a guard that is not about recall fails the comparison: the notes digests differ across the arms, a failed graph
 *      stage, a remote deadline failure without an incident, the repair and salvage share above A1's + 2 points, the
 *      entity count outside [0.8, 1.25] x the control's, precision below the control's - 0.05;
 *   2. a panel fail fails it;
 *   3. a control that does not reproduce itself (rec(A2|A1) below the floor threshold) makes the comparison
 *      inconclusive, whatever else it says;
 *   4. recall within one point of its bar (rec(A2|A1) - 0.05), on either side, is inconclusive; recall more than a
 *      point below it fails; more than a point above it holds;
 *   5. a panel that is neither pass nor fail (or a lever arm that lacks summaries its control has) is inconclusive;
 *   6. E3 holds only when none of the above applies, and the comparison passes only if R30 is then at most 15.
 */
import { createHash } from "node:crypto";

import {
  buildTree,
  computeL1Alone,
  computeR30,
  checkSummaryIndependence,
  type L1Alone,
  type R30Result,
  type SummaryIndependence
} from "../golden/r30.ts";
import {
  entityCount,
  meanOf,
  scoreAgainstReference,
  type EntityIdentity,
  type SourceEntities
} from "../golden/mention-recall.ts";
import { repairSalvageShare } from "../golden/graph-salvage-share.ts";
import type { ArmExport } from "./ingestion-ab-export.ts";
import { panelOutcome, type PanelOutcome, type PanelRound } from "./ingestion-ab-panel.ts";
import {
  epsilon,
  graphExtractionOperation,
  armSpecs,
  graphRepairOperation,
  maxUnresolvedGenerativeRows,
  registeredWriterProvider,
  r30Registration,
  recallRegistration,
  salvageShareMargin,
  type ArmName
} from "./ingestion-ab-registration.ts";
import { ArmInputError, type ArmFacts, type ArmValidity } from "./ingestion-ab-validity.ts";

/** What the arm's cassette says of its extraction answers (`measureGraphShare` over the arm's cassette). */
export interface ShareInputs {
  cassetteFirstAnswers: number;
  salvageKeptFirstAnswers: number;
  /** Extraction entries no prompt id claimed: the share cannot be computed with any. */
  unrecognized: number;
  /** First answers to the windowed prompt (`graph.source_window`) in the arm's cassette. */
  windowAnswers: number;
}

export interface ArmAttempt {
  facts: ArmFacts;
  validity: ArmValidity;
  share: ShareInputs;
}

/**
 * An attempt that has no calls to read: the app left no golden summary, or an input guard refused it before it was
 * classified. It holds its place in the arm's slot as a void (review round 2, item 1), never as a gap.
 */
export interface VoidPlaceholder {
  placeholder: true;
  facts: { arm: ArmName; attempt: 1 | 2 };
  validity: ArmValidity;
  /** The live tokens the attempt spent, from its summary or its cassette, so the final table states the real spend. */
  liveTokens?: number;
}

/** What a slot holds: a read attempt (valid or void) or a placeholder void. */
export type SlotAttempt = ArmAttempt | VoidPlaceholder;

export const isPlaceholder = (attempt: SlotAttempt): attempt is VoidPlaceholder =>
  "placeholder" in attempt;

export type SlotState =
  | { state: "absent" }
  | { state: "valid"; attempt: ArmAttempt }
  | { state: "void_once" }
  | { state: "void_twice" };

/** An arm's attempts (one, or two after a void) as a state; refuses an arm record that contradicts itself. */
export function resolveSlot(
  name: ArmName,
  attempts: readonly SlotAttempt[] | undefined
): SlotState {
  if (!attempts || attempts.length === 0) return { state: "absent" };
  if (attempts.length > 2)
    throw new ArmInputError(
      `${name} has ${attempts.length} attempts: an arm runs again once at most`
    );
  attempts.forEach((attempt, index) => {
    if (attempt.facts.arm !== name || attempt.validity.arm !== name)
      throw new ArmInputError(`an attempt filed under ${name} is ${attempt.facts.arm}'s`);
    if (attempt.facts.attempt !== index + 1)
      throw new ArmInputError(`${name}'s attempts are not numbered 1, 2 in order`);
  });
  const [first, second] = attempts;
  // A placeholder is always void, so a valid attempt is always a read one.
  if (first!.validity.valid) {
    if (second) throw new ArmInputError(`${name} has a rerun although its first attempt was valid`);
    return { state: "valid", attempt: first as ArmAttempt };
  }
  if (!second) return { state: "void_once" };
  return second.validity.valid
    ? { state: "valid", attempt: second as ArmAttempt }
    : { state: "void_twice" };
}

// --- Per-arm measures -----------------------------------------------------------------------------------------------

export interface ArmMetrics {
  name: ArmName;
  attempt: 1 | 2;
  r30: R30Result;
  notes: { count: number; sha256: string };
  failedGraphStages: number;
  deadlineFailures: number;
  share: { firstCalls: number; repairCalls: number; salvageKept: number; value: number | null };
  entities: ReadonlyMap<string, SourceEntities>;
  entityTotal: number;
  noteRelations: number;
}

/** Per leaf path: the arm's distinct entities (by mention) and its relations. */
export function entitiesByPath(exported: ArmExport): Map<string, SourceEntities> {
  const entity = new Map<string, EntityIdentity>(
    exported.entities.map((item) => [item.id, item] as const)
  );
  const result = new Map<
    string,
    { entities: Map<string, EntityIdentity>; relations: SourceEntities["relations"][number][] }
  >();
  const at = (path: string) => {
    const known = result.get(path);
    if (known) return known;
    const created = { entities: new Map<string, EntityIdentity>(), relations: [] };
    result.set(path, created);
    return created;
  };
  for (const mention of exported.mentions) {
    const found = entity.get(mention.entityId);
    if (!found)
      throw new ArmInputError(
        `a mention names the entity ${mention.entityId}, which the export does not hold`
      );
    at(mention.path).entities.set(found.id, found);
  }
  for (const relation of exported.entityRelations) {
    const slot = at(relation.path);
    // Rule 1 of mention-match-v1: a relation endpoint is not a mention of the source it is filed under; it is
    // resolved through the whole database's entities (`endpoints`) when relations are matched.
    slot.relations.push({
      subjectEntityId: relation.subjectEntityId,
      predicate: relation.predicate,
      objectEntityId: relation.objectEntityId
    });
  }
  return new Map(
    [...result].map(([path, value]) => [
      path,
      { entities: [...value.entities.values()], relations: value.relations, endpoints: entity }
    ])
  );
}

const failedStage = (stage: { stage: string; status: string }) =>
  stage.stage === "knowledgeGraph" && ["failed", "canceled"].includes(stage.status);

/**
 * Proof that a lever arm ran windowed, at its registered size, and that a control did not (review S6): T183's receipts on
 * the graph generations, the coverage block each of them carries (summed windows equal the windowed prompt's answers
 * in the cassette; every receipt carries one) and those answers. Without it a build
 * that ignores MEMORA_GRAPH_WINDOW would make B1 a second A2 and the ladder would re-base E2 for nothing.
 */
/** T183's prompt version on every window receipt (merged at 39a8c823). */
export const windowPromptVersion = "knowledge-graph-window-v1";

export function proveWindow(attempt: ArmAttempt): void {
  const { arm } = attempt.facts;
  const registered = armSpecs[arm].graphWindow;
  const exported = attempt.facts.export;
  const receipts = exported.windowReceipts;
  if (registered === "off") {
    if (
      receipts.length > 0 ||
      attempt.share.windowAnswers > 0 ||
      exported.windowCoverage.operations > 0
    )
      throw new ArmInputError(
        `${arm} is a control (MEMORA_GRAPH_WINDOW=off) but shows windowed extraction (${receipts.length} window receipts, ${attempt.share.windowAnswers} window answers, ${exported.windowCoverage.operations} coverage operations)`
      );
    return;
  }
  if (receipts.length === 0 || attempt.share.windowAnswers === 0)
    throw new ArmInputError(
      `${arm} should have run windowed (MEMORA_GRAPH_WINDOW=${registered}) but shows ${receipts.length} window receipts and ${attempt.share.windowAnswers} window answers: the build may not know the knob`
    );
  const versions = [...new Set(receipts.map((receipt) => receipt.promptVersion))];
  if (versions.length !== 1 || versions[0] !== windowPromptVersion)
    throw new ArmInputError(
      `${arm}'s window receipts name the prompt version ${versions.join(", ")}, not ${windowPromptVersion}: another build's windows`
    );
  const sizes = [...new Set(receipts.map((receipt) => receipt.maxInputCharacters))];
  if (sizes.length !== 1 || sizes[0] !== Number(registered))
    throw new ArmInputError(
      `${arm} ran windows of ${sizes.join(", ")} characters, not the registered ${registered}`
    );
  // The coverage contract's own record is the coverage block on each window receipt (the monitoring operation exists
  // only while the profile's debug mode is on, which an A/B profile leaves off).
  const coverage = exported.windowCoverage;
  if (coverage.receiptsWithoutCoverage > 0)
    throw new ArmInputError(
      `${arm} has ${coverage.receiptsWithoutCoverage} of ${receipts.length} window receipts without a coverage block: the coverage contract left no record on them`
    );
  if (coverage.windows === 0)
    throw new ArmInputError(
      `${arm}'s window receipts sum to 0 windows in their coverage blocks: the coverage contract did not run (or the export predates reading the coverage from the receipts: export the arm again with --replace)`
    );
  if (coverage.windows !== attempt.share.windowAnswers)
    throw new ArmInputError(
      `${arm}'s window receipts sum to ${coverage.windows} windows but its cassette holds ${attempt.share.windowAnswers} window answers: the coverage and the extraction disagree`
    );
}

/** R30 over the succeeded, non-repair requests only (the summary-independence premise reads its summary rows). */
export function succeededR30(attempt: ArmAttempt): R30Result {
  const exported = attempt.facts.export;
  return computeR30(
    buildTree(exported.tree),
    exported.calls.filter((call) => call.status === "succeeded" && !call.isRepair)
  );
}

/**
 * Every generative remote call of every attempt is on the registered writer provider and on the model A1 used (review
 * S6): a stale credential that falls back to another route or model would otherwise mix models silently.
 */
export function requireSameWriterRoute(
  slots: Partial<Record<ArmName, readonly SlotAttempt[]>>
): void {
  // Valid attempts only: a void attempt is not compared (it may be the very attempt that fell back to another route),
  // and the reference is the route of A1's valid attempt, first or rerun.
  const validOnly = (attempts: readonly SlotAttempt[] | undefined) =>
    (attempts ?? []).filter(
      (attempt): attempt is ArmAttempt => !isPlaceholder(attempt) && attempt.validity.valid
    );
  const reference = validOnly(slots.A1)[0]?.validity.remoteRoutes ?? null;
  for (const [name, attempts] of Object.entries(slots)) {
    for (const attempt of validOnly(attempts)) {
      const routes = attempt.validity.remoteRoutes;
      const wrong = routes.filter((route) => !route.startsWith(`${registeredWriterProvider}/`));
      if (wrong.length > 0)
        throw new ArmInputError(
          `${name} attempt ${attempt.facts.attempt}: generative remote calls on ${wrong.join(", ")}, not the registered ${registeredWriterProvider} sign-in route`
        );
      if (reference && name !== "A1" && routes.join("|") !== reference.join("|"))
        throw new ArmInputError(
          `${name} attempt ${attempt.facts.attempt} ran on ${routes.join(", ") || "no remote route"}, A1 on ${reference.join(", ")}: the arms must share one writer route and model`
        );
    }
  }
}

export function metricsOf(attempt: ArmAttempt): ArmMetrics {
  const { facts } = attempt;
  proveWindow(attempt);
  const exported = facts.export;
  const r30 = computeR30(buildTree(exported.tree), exported.calls);
  // Generative rows that resolve to no source leave the fit and make the arm look cheaper: the registration's [I] check.
  if (r30.attribution.unresolved.length > maxUnresolvedGenerativeRows) {
    const reasons = new Map<string, number>();
    for (const item of r30.attribution.unresolved)
      reasons.set(item.reason, (reasons.get(item.reason) ?? 0) + 1);
    throw new ArmInputError(
      `${facts.arm}: ${r30.attribution.unresolved.length} generative calls resolve to no source (${[...reasons].map(([reason, count]) => `${count} ${reason}`).join(", ")}), more than the ${maxUnresolvedGenerativeRows} allowed: its R30 is unreadable`
    );
  }
  const first = exported.calls.filter(
    (call) => call.operation === graphExtractionOperation && !call.isRepair
  );
  const repairs = exported.calls.filter(
    (call) =>
      call.operation === graphRepairOperation ||
      (call.isRepair && (call.operation ?? "").startsWith("graph_source"))
  );
  if (attempt.share.unrecognized > 0)
    throw new ArmInputError(
      `${facts.arm}: ${attempt.share.unrecognized} extraction answers in its cassette match no prompt id: the repair and salvage share cannot be computed`
    );
  const succeededFirst = first.filter((call) => call.status === "succeeded").length;
  if (attempt.share.cassetteFirstAnswers !== succeededFirst)
    throw new ArmInputError(
      `${facts.arm}: its cassette holds ${attempt.share.cassetteFirstAnswers} first extraction answers and its call rows ${succeededFirst} succeeded ones: the two are not of the same run`
    );
  const failedPaths = new Set(exported.stages.filter(failedStage).map((stage) => stage.path));
  const fromSummary = facts.summary.failures.stages.filter(
    (stage) => (stage as { stage: string }).stage === "knowledgeGraph"
  ).length;
  const entities = entitiesByPath(exported);
  return {
    name: facts.arm,
    attempt: facts.attempt,
    r30,
    notes: { count: facts.summary.outputs.notes.count, sha256: facts.summary.outputs.notes.sha256 },
    failedGraphStages: Math.max(failedPaths.size, fromSummary),
    deadlineFailures: attempt.validity.deadlineFailuresWithoutIncident,
    share: {
      firstCalls: first.length,
      repairCalls: repairs.length,
      salvageKept: attempt.share.salvageKeptFirstAnswers,
      value: repairSalvageShare({
        firstCalls: first.length,
        repairCalls: repairs.length,
        salvageKeptFirstAnswers: attempt.share.salvageKeptFirstAnswers
      })
    },
    entities,
    entityTotal: entityCount(entities, leafPaths(exported)).total,
    noteRelations: Math.max(exported.noteRelations, facts.summary.outputs.noteRelations.count)
  };
}

export const leafPaths = (exported: ArmExport): string[] => {
  const parents = new Set(exported.tree.map((node) => node.parentId).filter((id) => id !== null));
  return exported.tree
    .filter((node) => !parents.has(node.id))
    .map((node) => node.path)
    .sort();
};

// --- One comparison: lever arms against control arms -------------------------------------------------------------

export type ComparisonOutcome = "pass" | "fail" | "fail_r30_only" | "inconclusive";
export type E3State = "holds" | "fails" | "inconclusive";

export interface Comparison {
  label: string;
  levers: ArmName[];
  controls: ArmName[];
  floor: { threshold: number; recControl: number | null; low: boolean };
  recall: {
    lever: number | null;
    control: number | null;
    bar: number | null;
    margin: number | null;
    state: "holds" | "fails" | "near";
  };
  precision: { lever: number | null; control: number | null; holds: boolean };
  relationRecall: { lever: number | null; control: number | null };
  entities: { lever: number; control: number; ratio: number | null; holds: boolean };
  salvage: { lever: number | null; a1: number | null; limit: number | null; holds: boolean };
  guards: {
    notesDigest: { equal: boolean; byArm: Record<string, string> };
    failedGraphStages: {
      total: number;
      byArm: Record<string, number>;
      holds: boolean;
      referenceFaults: string[];
    };
    deadlineFailures: {
      total: number;
      byArm: Record<string, number>;
      holds: boolean;
      referenceFaults: string[];
    };
  };
  panel: PanelOutcome | null;
  r30: { value: number; byArm: Record<string, number>; bar: number; holds: boolean };
  e3: { state: E3State; reasons: string[] };
  outcome: ComparisonOutcome;
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

function requireNumber(value: number | null, what: string): number {
  if (value === null)
    throw new ArmInputError(`${what} is undefined: A1 holds no entity mention to measure against`);
  return value;
}

export interface ComparisonInput {
  label: string;
  a1: ArmMetrics;
  levers: readonly ArmMetrics[];
  controls: readonly ArmMetrics[];
  floorThreshold: number;
  rounds: readonly PanelRound[];
}

/** The registered guards, recall, precision and R30 of a lever set against a control set, over A1. */
export function compare(input: ComparisonInput): Comparison {
  const { a1, levers, controls } = input;
  if (levers.length === 0 || controls.length === 0)
    throw new ArmInputError(`${input.label}: a comparison needs a lever arm and a control arm`);
  const paths = a1.r30.perSource.map((row) => row.path).sort();
  const scoreOf = (arm: ArmMetrics) => scoreAgainstReference(a1.entities, arm.entities, paths);
  const leverScores = levers.map(scoreOf);
  const controlScores = controls.map(scoreOf);
  const recLever = meanOf(leverScores.map((score) => score.mentions.recall));
  const recControl = meanOf(controlScores.map((score) => score.mentions.recall));
  const precLever = meanOf(leverScores.map((score) => score.mentions.precision));
  const precControl = meanOf(controlScores.map((score) => score.mentions.precision));
  requireNumber(recControl, "rec(A2|A1)");
  requireNumber(recLever, "rec(B1|A1)");

  const floorLow = recControl! < input.floorThreshold - epsilon;
  const bar = recControl! - recallRegistration.recallTolerance;
  const margin = recLever! - bar;
  const recallState =
    Math.abs(margin) <= recallRegistration.nearBandPoints + epsilon
      ? "near"
      : margin < 0
        ? "fails"
        : "holds";

  const leverEntities = mean(levers.map((arm) => arm.entityTotal));
  const controlEntities = mean(controls.map((arm) => arm.entityTotal));
  const ratio = controlEntities > 0 ? leverEntities / controlEntities : null;
  const entitiesHold =
    ratio !== null &&
    ratio >= recallRegistration.entityCountBand.low - epsilon &&
    ratio <= recallRegistration.entityCountBand.high + epsilon;
  const precisionHolds =
    precLever !== null &&
    precControl !== null &&
    precLever >= precControl - recallRegistration.precisionTolerance - epsilon;

  const leverShare = meanOf(levers.map((arm) => arm.share.value));
  const a1Share = a1.share.value;
  const salvageLimit = a1Share === null ? null : a1Share + salvageShareMargin;
  const salvageHolds =
    leverShare !== null && salvageLimit !== null && leverShare <= salvageLimit + epsilon;

  const every = [a1, ...levers, ...controls];
  const byArm = <T>(pick: (arm: ArmMetrics) => T) =>
    Object.fromEntries(every.map((arm) => [arm.name, pick(arm)] as const));
  const digests = byArm((arm) => arm.notes.sha256);
  const failed = byArm((arm) => arm.failedGraphStages);
  const deadlines = byArm((arm) => arm.deadlineFailures);
  const sum = (record: Record<string, number>) => Object.values(record).reduce((a, b) => a + b, 0);
  // D53 R2: these two guards read the lever arms' own counts for a fail; a count above 0 in A1 or in a control makes
  // the comparison untrustworthy, not the lever guilty, so it is inconclusive and names the arm.
  const leverNames = new Set<string>(levers.map((arm) => arm.name));
  const countsOf = (record: Record<string, number>) => ({
    lever: Object.entries(record)
      .filter(([name]) => leverNames.has(name))
      .reduce((total, [, count]) => total + count, 0),
    reference: Object.entries(record)
      .filter(([name, count]) => !leverNames.has(name) && count > 0)
      .map(([name, count]) => `${name} ${count}`)
  });
  const failedSplit = countsOf(failed);
  const deadlineSplit = countsOf(deadlines);
  const guards = {
    notesDigest: { equal: new Set(Object.values(digests)).size === 1, byArm: digests },
    failedGraphStages: {
      total: sum(failed),
      byArm: failed,
      holds: failedSplit.lever === 0,
      referenceFaults: failedSplit.reference
    },
    deadlineFailures: {
      total: sum(deadlines),
      byArm: deadlines,
      holds: deadlineSplit.lever === 0,
      referenceFaults: deadlineSplit.reference
    }
  };

  const panel = input.rounds.length > 0 ? panelOutcome(input.rounds) : null;
  const r30ByArm = Object.fromEntries(
    levers.map((arm) => [arm.name, arm.r30.e2Reading.value] as const)
  );
  const r30Value = mean(Object.values(r30ByArm));
  const r30 = {
    value: r30Value,
    byArm: r30ByArm,
    bar: r30Registration.bar,
    holds: r30Value <= r30Registration.bar + epsilon
  };

  // The precedence (see the header): the lever's own two counts, then guards, panel fail, floor, recall, panel
  // inconclusive. D53 R2, round 2: when A1 or a control carries a fault and the lever's own two counts hold, nothing
  // else decides: the comparison is inconclusive, naming the arm, and the other guards are listed as information. A
  // broken control moves the entity total, the precision and the salvage share the lever is judged by.
  const reasons: string[] = [];
  const e3 = { state: "holds" as E3State };
  const failBecause = (reason: string) => {
    reasons.push(reason);
    e3.state = "fails";
  };
  const referenceFaults = [
    ...guards.failedGraphStages.referenceFaults.map((item) => `failed graph stages in ${item}`),
    ...guards.deadlineFailures.referenceFaults.map(
      (item) => `remote deadline failures without a provider incident in ${item}`
    )
  ];
  const leverOwnFault = !guards.failedGraphStages.holds || !guards.deadlineFailures.holds;
  const otherGuardFailures: string[] = [];
  const noteOther = (reason: string, failed: boolean) => {
    if (!failed) return;
    if (referenceFaults.length > 0 && !leverOwnFault) otherGuardFailures.push(reason);
    else failBecause(reason);
  };
  if (!guards.failedGraphStages.holds)
    failBecause(`${failedSplit.lever} failed graph stages in ${[...leverNames].join(" and ")}`);
  if (!guards.deadlineFailures.holds)
    failBecause(
      `${deadlineSplit.lever} remote deadline failures without a provider incident in ${[...leverNames].join(" and ")}`
    );
  noteOther("the notes digests differ across the arms", !guards.notesDigest.equal);
  noteOther(
    leverShare === null || salvageLimit === null
      ? "the repair and salvage share is undefined (no first extraction call)"
      : `repair and salvage share ${leverShare.toFixed(4)} above A1's + 2 points (${salvageLimit.toFixed(4)})`,
    !salvageHolds
  );
  noteOther(
    `entities per source ${ratio === null ? "undefined" : ratio.toFixed(3)} x the control's, outside [${recallRegistration.entityCountBand.low}, ${recallRegistration.entityCountBand.high}]`,
    !entitiesHold
  );
  noteOther(
    `precision ${precLever?.toFixed(4)} below the control's ${precControl?.toFixed(4)} - 0.05`,
    !precisionHolds
  );
  noteOther("the summary panel failed (m - hw above 0.05)", panel?.state === "fail");
  if (referenceFaults.length > 0 && !leverOwnFault) {
    e3.state = "inconclusive";
    reasons.push(
      `the reference or control arm is faulty, not the lever (${referenceFaults.join("; ")}): the comparison cannot be trusted`
    );
    if (otherGuardFailures.length > 0)
      reasons.push(
        `listed as information, not decisive because of that fault: ${otherGuardFailures.join("; ")}`
      );
  } else if (e3.state !== "fails") {
    if (floorLow) {
      e3.state = "inconclusive";
      reasons.push(
        `rec(A2|A1) ${recControl!.toFixed(4)} is under the floor threshold ${input.floorThreshold}`
      );
    } else if (recallState === "near") {
      e3.state = "inconclusive";
      reasons.push(`recall is within 1 point of its bar (margin ${margin.toFixed(4)})`);
    } else if (recallState === "fails") {
      failBecause(
        `rec(B|A1) ${recLever!.toFixed(4)} is below rec(A2|A1) - 0.05 = ${bar.toFixed(4)}`
      );
    } else if (panel === null) {
      throw new ArmInputError(`${input.label}: the summary panel has not been judged`);
    } else if (panel.state === "inconclusive") {
      e3.state = "inconclusive";
      reasons.push(panel.reason ?? "the summary panel is inconclusive");
    }
  }
  if (e3.state === "holds" && panel === null)
    throw new ArmInputError(`${input.label}: the summary panel has not been judged`);

  const outcome: ComparisonOutcome =
    e3.state === "holds"
      ? r30.holds
        ? "pass"
        : "fail_r30_only"
      : e3.state === "fails"
        ? "fail"
        : "inconclusive";
  return {
    label: input.label,
    levers: levers.map((arm) => arm.name),
    controls: controls.map((arm) => arm.name),
    floor: { threshold: input.floorThreshold, recControl, low: floorLow },
    recall: { lever: recLever, control: recControl, bar, margin, state: recallState },
    precision: { lever: precLever, control: precControl, holds: precisionHolds },
    relationRecall: {
      lever: meanOf(leverScores.map((score) => score.relations.recall)),
      control: meanOf(controlScores.map((score) => score.relations.recall))
    },
    entities: { lever: leverEntities, control: controlEntities, ratio, holds: entitiesHold },
    salvage: { lever: leverShare, a1: a1Share, limit: salvageLimit, holds: salvageHolds },
    guards,
    panel,
    r30,
    e3: { state: e3.state, reasons },
    outcome
  };
}

/** The registered colours: green passes, red fails, inconclusive sends B2 and A3 (a failure on R30 alone is red). */
export function verdictOf(
  comparison: Pick<Comparison, "outcome">
): "green" | "red" | "inconclusive" {
  return comparison.outcome === "pass"
    ? "green"
    : comparison.outcome === "inconclusive"
      ? "inconclusive"
      : "red";
}

// --- The decision ----------------------------------------------------------------------------------------------------

export interface AbEvidence {
  /** Each arm's attempts, in order (a no-summary attempt is a void placeholder). */
  slots: Partial<Record<ArmName, readonly SlotAttempt[]>>;
  /** The floor threshold in force: 0.85, or O1's pre-estimate - 0.05 when the pre-estimate is below 0.85. */
  floorThreshold: number;
  /** The panel's judged rounds so far. */
  panelRounds: readonly PanelRound[];
  /** F4's recorded golden-small run's no-lever R30 (pinned extraction), for "A1 void twice" (4.3 (a)). */
  noLeverDryRun: number | null;
  /** O1's naming of the recorded run behind it (path, start, pin); null when none. */
  noLeverSource?: string | null;
}

export type Need =
  | { kind: "run"; arm: ArmName; why: string }
  | { kind: "rerun"; arm: ArmName; why: string }
  | { kind: "panel"; candidate: ArmName; control: ArmName; why: string };

export type StepName = "B1" | "B1+B2" | "L2a" | "L1-alone" | "none" | "no-valid-control";

export interface E2Record {
  status: "met" | "not_met_rebased" | "not_met_no_valid_control";
  r30: number;
  step: StepName;
  /** "measured" by an arm, "computed (L1 alone)", or the no-lever figure. */
  basis: string;
  /** The words the report records. */
  text: string;
}

export interface AbDecision {
  status: "pending" | "final";
  needs: Need[];
  /** The verdict of the last comparison made (green, red, inconclusive), or null before one was made. */
  verdict: "green" | "red" | "inconclusive" | null;
  e2: E2Record | null;
  /** `holds` at the step the record names; `unresolved` only when A1 was void twice (no control to read it by). */
  e3: "holds" | "unresolved" | null;
  ownerTold: boolean;
  comparisons: Comparison[];
  l1Alone: L1Alone | null;
  summaryIndependence: SummaryIndependence | null;
  log: string[];
}

const rebased = "not met at 15, re-based (D16)";

function e2Of(step: StepName, r30: number, basis: string, e3Holds: boolean): E2Record {
  const met = e3Holds && r30 <= r30Registration.bar + epsilon;
  return {
    status: met ? "met" : "not_met_rebased",
    r30,
    step,
    basis,
    text: met
      ? `E2 met: R30 ${r30.toFixed(2)} at ${step} (${basis}), E3 holding`
      : `E2 ${rebased} at R30 ${r30.toFixed(2)}, ${step} (${basis})`
  };
}

const firstValid = (
  ev: AbEvidence,
  names: readonly ArmName[]
): { name: ArmName; attempt: ArmAttempt } | null => {
  for (const name of names) {
    const slot = resolveSlot(name, ev.slots[name]);
    if (slot.state === "valid") return { name, attempt: slot.attempt };
  }
  return null;
};

const validOf = (ev: AbEvidence, names: readonly ArmName[]) =>
  names.flatMap((name) => {
    const slot = resolveSlot(name, ev.slots[name]);
    return slot.state === "valid" ? [{ name, attempt: slot.attempt }] : [];
  });

/**
 * The panel's pairs for a set of lever arms: each lever against the control of its index (B1 with A2, B2 with A3), else
 * the first valid control. The CLI writes the pages for these pairs and `decideAb` asks for their rounds.
 */
export function panelPairs(
  levers: readonly ArmName[],
  controls: readonly ArmName[]
): Array<{ candidate: ArmName; control: ArmName }> {
  if (controls.length === 0) return [];
  return levers.map((candidate, index) => ({
    candidate,
    control: controls[index] ?? controls[0]!
  }));
}

function roundsFor(
  ev: AbEvidence,
  pairs: ReadonlyArray<{ candidate: ArmName; control: ArmName }>
): { rounds: PanelRound[]; needs: Need[] } {
  const rounds: PanelRound[] = [];
  const needs: Need[] = [];
  for (const pair of pairs) {
    const found = ev.panelRounds.find(
      (round) => round.candidate === pair.candidate && round.control === pair.control
    );
    if (found) rounds.push(found);
    else
      needs.push({
        kind: "panel",
        candidate: pair.candidate,
        control: pair.control,
        why: `the summary panel for ${pair.candidate} against ${pair.control} is not judged`
      });
  }
  return { rounds, needs };
}

const emptyDecision = (): AbDecision => ({
  status: "pending",
  needs: [],
  verdict: null,
  e2: null,
  e3: null,
  ownerTold: false,
  comparisons: [],
  l1Alone: null,
  summaryIndependence: null,
  log: []
});

/**
 * Where the A/B stands: the next arms and panels it needs, or its final reading. Deterministic and total: any input it
 * cannot read is a refusal, and a missing arm or panel is a `pending` need, never a guess.
 */
export function decideAb(ev: AbEvidence): AbDecision {
  const decision = emptyDecision();
  const log = decision.log;

  // 0. A property of the base that no rerun can fix (round 3, item 3): the comparison is inconclusive and names it.
  for (const [name, attempts] of Object.entries(ev.slots))
    for (const attempt of attempts ?? []) {
      const base = attempt.validity.reasons.find((reason) => reason.kind === "refused_base");
      if (base)
        return {
          ...decision,
          status: "final",
          verdict: "inconclusive",
          e3: "unresolved",
          ownerTold: true,
          log: [
            ...log,
            `${name} attempt ${attempt.facts.attempt} is void because the base is not the registered subject (${(base as { detail: string }).detail}): the comparison is inconclusive and the orchestrator must look at the base; a rerun cannot fix it`
          ]
        };
    }

  // 1. The control that records CA1.
  const a1Slot = resolveSlot("A1", ev.slots.A1);
  if (a1Slot.state === "void_twice") {
    if (ev.noLeverDryRun === null)
      throw new ArmInputError(
        "A1 is void twice: the no-lever R30 of F4's recorded golden-small run (the $0 dry run) is needed to record 'no valid control'"
      );
    log.push("A1 is void twice: the automatic resolution reads the dry run's no-lever R30");
    return {
      ...decision,
      status: "final",
      verdict: "inconclusive",
      e3: "unresolved",
      ownerTold: true,
      e2: {
        status: "not_met_no_valid_control",
        r30: ev.noLeverDryRun,
        step: "no-valid-control",
        basis: `no-lever R30 of ${ev.noLeverSource ?? "F4's recorded golden-small run (pinned extraction)"}`,
        text: `E2 ${rebased}: no valid control, at the no-lever R30 ${ev.noLeverDryRun.toFixed(2)} (${ev.noLeverSource ?? "F4's recorded golden-small run, pinned extraction"})`
      }
    };
  }
  if (a1Slot.state !== "valid")
    return {
      ...decision,
      needs: [
        a1Slot.state === "absent"
          ? { kind: "run", arm: "A1", why: "A1 has not run" }
          : { kind: "rerun", arm: "A1", why: "A1 was void: it runs again once" }
      ]
    };
  requireSameWriterRoute(ev.slots);
  const a1 = metricsOf(a1Slot.attempt);

  const metrics = (names: readonly ArmName[]) =>
    validOf(ev, names).map((arm) => metricsOf(arm.attempt));
  const needFor = (name: ArmName, why: string): Need | null => {
    const slot = resolveSlot(name, ev.slots[name]);
    if (slot.state === "absent") return { kind: "run", arm: name, why };
    if (slot.state === "void_once")
      return { kind: "rerun", arm: name, why: `${name} was void: it runs again once` };
    return null;
  };
  const noLever = (): number => {
    const controls = metrics(["A2", "A3"]);
    return controls.length > 0
      ? mean(controls.map((arm) => arm.r30.e2Reading.value))
      : a1.r30.e2Reading.value;
  };
  const finalise = (partial: Partial<AbDecision>): AbDecision => ({
    ...decision,
    status: "final",
    needs: [],
    ...partial
  });

  // 2. The first comparison: B1 against A2.
  const firstNeeds = [needFor("A2", "the control arm"), needFor("B1", "the lever arm")].filter(
    (need): need is Need => need !== null
  );
  if (firstNeeds.length > 0) return { ...decision, needs: firstNeeds };

  const a2Valid = resolveSlot("A2", ev.slots.A2).state === "valid";
  const b1Valid = resolveSlot("B1", ev.slots.B1).state === "valid";
  let last: Comparison | null = null;
  let outcome: ComparisonOutcome = "inconclusive";
  if (a2Valid && b1Valid) {
    const pairs = panelPairs(["B1"], ["A2"]);
    const { rounds, needs } = roundsFor(ev, pairs);
    if (needs.length > 0) return { ...decision, needs };
    last = compare({
      label: "B1 against A2",
      a1,
      levers: metrics(["B1"]),
      controls: metrics(["A2"]),
      floorThreshold: ev.floorThreshold,
      rounds
    });
    decision.comparisons.push(last);
    outcome = last.outcome;
    log.push(
      `B1 against A2: ${outcome}${last.e3.reasons.length ? ` (${last.e3.reasons.join("; ")})` : ""}`
    );
  } else {
    log.push(
      `${a2Valid ? "B1" : "A2"} is void twice: the comparison is inconclusive (4.3), the reserves run`
    );
  }
  decision.verdict = last ? verdictOf(last) : "inconclusive";

  if (outcome === "pass")
    return finalise({
      verdict: "green",
      e3: "holds",
      e2: e2Of("B1", last!.r30.value, "measured", true)
    });
  // (d) B1 holds E3 and fails only on R30: L2a is skipped and the resolution reads B1's R30.
  if (outcome === "fail_r30_only")
    return finalise({
      verdict: "red",
      e3: "holds",
      ownerTold: true,
      e2: e2Of(
        "B1",
        last!.r30.value,
        "measured; L2a skipped (smaller windows cannot lower R30)",
        true
      )
    });
  if (outcome === "fail") return ladder(ev, decision, a1, last!, noLever, metrics, finalise);

  // 3. Inconclusive: B2 and A3 once, decided on the means and the pooled pairs.
  const reserveNeeds = [
    needFor("B2", "the lever's reserve arm"),
    needFor("A3", "the control's reserve arm")
  ].filter((need): need is Need => need !== null);
  if (reserveNeeds.length > 0) return { ...decision, needs: reserveNeeds };
  const levers = validOf(ev, ["B1", "B2"]).map((arm) => arm.name);
  const controls = validOf(ev, ["A2", "A3"]).map((arm) => arm.name);
  if (levers.length === 0 || controls.length === 0) {
    log.push(
      "no lever or no control arm is valid after the reserves: the comparison stays inconclusive"
    );
    return resolve(ev, decision, null, noLever, finalise);
  }
  const pairs = panelPairs(levers, controls);
  const { rounds, needs } = roundsFor(ev, pairs);
  if (needs.length > 0) return { ...decision, needs };
  const pooled = compare({
    label: `${levers.join("+")} against ${controls.join("+")} (means, pooled pairs)`,
    a1,
    levers: metrics(levers),
    controls: metrics(controls),
    floorThreshold: ev.floorThreshold,
    rounds
  });
  decision.comparisons.push(pooled);
  decision.verdict = verdictOf(pooled);
  log.push(
    `${pooled.label}: ${pooled.outcome}${pooled.e3.reasons.length ? ` (${pooled.e3.reasons.join("; ")})` : ""}`
  );
  const step: StepName = levers.length > 1 ? "B1+B2" : (levers[0] as StepName);
  if (pooled.outcome === "pass")
    return finalise({
      verdict: "green",
      e3: "holds",
      e2: e2Of(step, pooled.r30.value, "measured, the mean of the lever arms", true)
    });
  if (pooled.outcome === "fail_r30_only")
    return finalise({
      verdict: "red",
      e3: "holds",
      ownerTold: true,
      e2: e2Of(step, pooled.r30.value, "measured, the mean of the lever arms; L2a skipped", true)
    });
  if (pooled.outcome === "fail")
    return ladder(ev, decision, a1, pooled, noLever, metrics, finalise);
  return resolve(ev, decision, pooled, noLever, finalise);
}

type Finalise = (partial: Partial<AbDecision>) => AbDecision;
type Metrics = (names: readonly ArmName[]) => ArmMetrics[];

/** The ladder after a lost comparison: L2a once, then L1 alone if a panel passed, else no lever. */
function ladder(
  ev: AbEvidence,
  decision: AbDecision,
  a1: ArmMetrics,
  lost: Comparison,
  noLever: () => number,
  metrics: Metrics,
  finalise: Finalise
): AbDecision {
  const slot = resolveSlot("L2a", ev.slots.L2a);
  if (slot.state === "absent")
    return {
      ...decision,
      needs: [{ kind: "run", arm: "L2a", why: "B lost: the ladder's L2a runs once" }]
    };
  if (slot.state === "void_once")
    return {
      ...decision,
      needs: [{ kind: "rerun", arm: "L2a", why: "L2a was void: it runs again once" }]
    };
  let l2a: Comparison | null = null;
  if (slot.state === "valid") {
    const controls = validOf(ev, ["A2", "A3"]).map((arm) => arm.name);
    const pairs = panelPairs(["L2a"], controls.slice(0, 1));
    const { rounds, needs } = roundsFor(ev, pairs);
    if (needs.length > 0) return { ...decision, needs };
    l2a = compare({
      label: `L2a against ${controls[0]}`,
      a1,
      levers: metrics(["L2a"]),
      controls: metrics(controls.slice(0, 1)),
      floorThreshold: ev.floorThreshold,
      rounds
    });
    decision.comparisons.push(l2a);
    decision.log.push(
      `L2a against ${controls[0]}: ${l2a.outcome}${l2a.e3.reasons.length ? ` (${l2a.e3.reasons.join("; ")})` : ""}`
    );
    if (l2a.outcome === "pass")
      return finalise({
        verdict: "green",
        e3: "holds",
        ownerTold: false,
        e2: e2Of("L2a", l2a.r30.value, "measured", true)
      });
    if (l2a.outcome === "fail_r30_only")
      return finalise({
        verdict: "red",
        e3: "holds",
        ownerTold: true,
        e2: e2Of("L2a", l2a.r30.value, "measured", true)
      });
    decision.log.push(
      l2a.outcome === "inconclusive"
        ? "an inconclusive L2a counts as not holding E3 (b)"
        : "L2a does not hold E3"
    );
  } else {
    decision.log.push("L2a is void twice: it counts as not holding E3 (b)");
  }
  const panelPassed = lost.panel?.state === "pass" || l2a?.panel?.state === "pass";
  return resolve(ev, decision, l2a ?? lost, noLever, finalise, panelPassed);
}

/**
 * The automatic resolution (OWNER Q1c): E2 "not met at 15, re-based" at the R30 of the best step that holds E3, never
 * holding the exit. The steps left are L1 alone, if a summary panel passed (c), and none.
 */
function resolve(
  ev: AbEvidence,
  decision: AbDecision,
  last: Comparison | null,
  noLever: () => number,
  finalise: Finalise,
  panelPassedOverride?: boolean
): AbDecision {
  const panelPassed = panelPassedOverride ?? last?.panel?.state === "pass";
  const candidates: Array<{ step: StepName; r30: number; basis: string }> = [];
  if (panelPassed) {
    const lever = firstValid(ev, ["B1", "B2"]);
    const control = firstValid(ev, ["A2", "A3"]);
    if (lever && control) {
      const l1 = computeL1Alone(metricsOf(control.attempt).r30, metricsOf(lever.attempt).r30);
      decision.l1Alone = l1;
      const other = firstValid(ev, ["L2a", lever.name === "B1" ? "B2" : "B1"]);
      // The premise compares the succeeded, non-repair summary requests: a retried or failed attempt is run-to-run
      // noise, not a dependence on the window (review S8).
      decision.summaryIndependence = checkSummaryIndependence(
        succeededR30(lever.attempt),
        other ? { label: other.name, result: succeededR30(other.attempt) } : null
      );
      if (
        decision.summaryIndependence.checked &&
        decision.summaryIndependence.independent === false
      )
        decision.log.push(
          `L1 alone is not usable: B1's summary calls depend on the window (${decision.summaryIndependence.differences.length} sources differ against ${decision.summaryIndependence.against})`
        );
      else {
        if (!decision.summaryIndependence.checked)
          decision.log.push(
            "L1 alone is computed, but its independence of the window flag could not be checked (no second windowed arm)"
          );
        // Read as every R30 is: the fit, or the larger of the fit and the direct count outside the registered check.
        decision.log.push(
          `L1 alone: fit ${l1.r30.toFixed(2)}, Transinformacao direct ${l1.direct.scaledTo30.toFixed(2)} scaled, ${l1.check.within ? "within" : "OUTSIDE"} ${l1.check.toleranceCalls}`
        );
        candidates.push({
          step: "L1-alone",
          r30: l1.e2Reading.value,
          basis:
            l1.e2Reading.basis === "fit"
              ? l1.label
              : `${l1.label}, the larger of the fit and the direct count`
        });
      }
    } else decision.log.push("L1 alone cannot be computed: no valid A2/A3 and B1/B2 pair");
  }
  candidates.push({ step: "none", r30: noLever(), basis: "no lever: the control's R30" });
  const best = candidates.reduce((a, b) => (b.r30 < a.r30 ? b : a));
  decision.log.push(`the best step that holds E3 is ${best.step} at R30 ${best.r30.toFixed(2)}`);
  return finalise({
    verdict: decision.verdict ?? "inconclusive",
    // A step that is reached holds E3 (L1 alone by its panel, no lever by changing nothing).
    e3: "holds",
    ownerTold: true,
    e2: e2Of(best.step, best.r30, best.basis, true)
  });
}

// --- Rendering -------------------------------------------------------------------------------------------------------

/** A stable digest of a decision's inputs for the report: which commit, cassette ids and arms it read. */
export function evidenceDigest(ev: AbEvidence): string {
  const parts = Object.entries(ev.slots)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(
      ([name, attempts]) =>
        `${name}:${(attempts ?? []).map((attempt) => `${attempt.facts.attempt}${attempt.validity.valid ? "v" : "x"}`).join(",")}`
    );
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 12);
}
