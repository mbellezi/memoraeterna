import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import {
  aggregateDirections,
  bandThresholds,
  fitIsotonic,
  frozenRelationCalibrations,
  relationsConfig,
  type LocalRelationCalibrationIdentity,
  type RelationAggregationRule,
  type RelationCalibrationBlock,
  type RelationCalibrationEntry
} from "@app/domain";
import { z } from "zod";

import {
  areaUnderCurve,
  assignFolds,
  bandBars,
  brierScore,
  chooseBands,
  crossValidatedProbabilities,
  expectedCalibrationError,
  foldCount,
  foldSeed,
  scoreAtLevel
} from "../relations/bakeoff.js";
import { readCalibration } from "../relations/reconcile.js";
import { parseLabels, type LabelDecision, type LabelsDocument } from "./labels-format.js";
import { parseSeedDocument, type SeedDocument, type SeedRecord } from "./seed-labels.js";

/**
 * The dry-run recalibration of F6 (D28, spec 3.9, card T227): fits the relation decider's isotonic
 * map again on LABEL DOCUMENTS (T226's `memora-labels-seed/v1` and/or T225's `memora-labels/v1`),
 * reads the band rule on them, counts the routing the new bands would produce beside the frozen
 * ones, and writes one `memora-recal/v1` report plus, per clone, one `memora-f3-bakeoff-proposal`
 * file that `scripts/relations/reconcile.ts --dry-run --proposal` reads.
 *
 *   npm run recal:dry-run -- --seed <seed.json> [--seed ...] [--labels <export.json> ...] \
 *     [--decider <deciderKey>=mlx|gguf ...] [--fit-class panel|owner] \
 *     [--reconcile <profile>=<reconcile.json> ...] [--out-dir .cache/f6/recal/<run>]
 *
 * REPORTED ONLY (plan decision 29, D28): nothing in the product changes, no threshold moves, no
 * database is opened. The inputs are files; the outputs are files under `--out-dir`.
 *
 * How labels are kept apart (the reviews of T225/T226 fixed these):
 * - Classes are never pooled in one fit: `panel` (decision-21 labels), `synthetic` (the matching
 *   fixture's forbidden tuning root pairs, all "not related") and `owner` (an exported verdict no seed
 *   record claims: in F6 the J5 journey's, in F7 the owner's real Keep and Remove). Each class has its
 *   own fit; the synthetic class, all negatives, only vetoes band levels (as F3's forbidden tuning root
 *   pairs did, `chooseBands`) and is routed for the report.
 * - A record whose `partition` is `holdout` is never fitted on and never evaluated: it is counted
 *   under `holdout_partition`. One the writer did NOT exclude refuses the whole run (a broken writer).
 * - Panel roles follow F3 (spec 5.2): the `fit` split is fitted; the `eval` split and the R_v9 sample
 *   (`rv9-sample`, all positives) are evaluated only.
 * - A seed record joins its export row by `relationId` within the same profile; the two verdicts must
 *   agree (else `verdict_disagrees_with_export`). Source and root pairs carry no decider score.
 * - Output holds ids, hashes, scores, counts and enumerations only (the inputs hold no text either).
 */

const execFileAsync = promisify(execFile);

export const recalTask = "T227";
export const recalSchemaId = "memora-recal/v1";
export const proposalFormat = "memora-f3-bakeoff-proposal";

/** Fit settings: F3's (D18, R18) where F3 had one; the dry run's own otherwise. */
export const recalSettings = {
  /** Smallest isotonic block (labels), F3's `fitIsotonic` default. */
  minBlock: 15,
  /** A class is fitted only with at least this many labels (two blocks) and both outcomes. */
  minFitLabels: 30,
  bandBars,
  foldSeed,
  foldCount
} as const;

export const labelClasses = ["panel", "synthetic", "owner"] as const;
export type LabelClass = (typeof labelClasses)[number];
export type Role = "fit" | "evaluation" | "veto";
export type Runtime = "mlx" | "gguf";
type Band = "apply" | "suggest" | null;

/** Why a label is left out. Stable codes, counted in the report. */
export const recalExclusionReasons = {
  holdout_partition:
    "a fixture pair that touches a held-out root (sealed, D3): never fitted or evaluated",
  source_pair: "a source pair: no decider score (and not hash-checked)",
  root_pair: "a fixture root pair: a label about two roots, not two notes",
  no_decision: "the pair has no stored decision (no score to fit or route)",
  verdict_disagrees_with_export:
    "the seed's verdict and the export's verdict of the same relation differ",
  duplicate_pair: "the pair is labelled twice in one document",
  synthetic_not_forbidden: "a synthetic note label that is not a forbidden 'not related' pair"
} as const;
export type RecalExclusionReason = keyof typeof recalExclusionReasons;

/** Reading choices the card and D28 leave open, recorded in every report. */
export const recalReadings = [
  "Reported only (plan decision 29, D28): no product value, threshold or calibration changes; the proposal files feed reconcile.ts --dry-run only.",
  "Each label class is fitted alone (panel, synthetic, owner); the synthetic class is used only as the band rule's forbidden veto and in the routing counts.",
  "Panel roles as F3 (spec 5.2): the fit split is fitted; the eval split and the R_v9 sample are evaluated only; held-out fixture pairs are excluded.",
  "Weights are 1 (F3's population weights belong to F3's label selection); folds are F3's (seed 20261022, 5 folds) with each pair its own group, stratified by pool and stratum.",
  "The pair score is the aggregation of both stored directions by the decider's rule (the frozen entry's for a mapped runtime, else relationsConfig.decide.rule); a pair with one direction is not scored.",
  "Band rule: D18's levels on the out-of-fold probabilities (chooseBands, synthetic scores as the forbidden veto); decision 29 keeps no apply band, so the proposal carries the suggest edge only.",
  "Suggest edge, first rule that gives one: D18's accept level as a score; else the lowest panel-positive fit score above every synthetic veto score (decision 29 on labels); else the frozen edge kept.",
  "Routing shares are counted over the labelled pairs (frozen bands vs the proposal); reconcile.ts --dry-run counts them over a clone's relations."
] as const;

export const edgeRules = {
  "d18-accept-level":
    "D18's accept level (p_suggest, else p_apply) on out-of-fold probabilities, as a score edge",
  "d29-label-analog":
    "the lowest panel-positive fit score above every synthetic veto score (decision 29 on labels)",
  "frozen-kept": "no rule on these labels gives an edge: the frozen suggest edge is kept"
} as const;
export type EdgeRule = keyof typeof edgeRules;

// --- Inputs ---------------------------------------------------------------------------------------

export type InputDocument =
  | { kind: "seed"; sha256: string; document: SeedDocument }
  | { kind: "export"; sha256: string; document: LabelsDocument };

/** Thrown for an input the dry run refuses (never silently pooled or fixed). */
export class RefusedInput extends Error {}

/** Parses a document by its `schema` field (seed or export); throws on anything else. */
export function parseInputDocument(value: unknown, sha256: string): InputDocument {
  const schema = (value as { schema?: unknown } | null)?.schema;
  if (schema === "memora-labels-seed/v1")
    return { kind: "seed", sha256, document: parseSeedDocument(value) };
  if (schema === "memora-labels/v1")
    return { kind: "export", sha256, document: parseLabels(value) };
  throw new RefusedInput(`Not a label document (schema ${JSON.stringify(schema ?? null)}).`);
}

/** The reconcile dry run's JSON (`reconcile.ts --json`): its counts only, never its ids. */
const reconcileJsonSchema = z
  .object({
    plan: z
      .object({
        calibration: z
          .object({ applyFrom: z.number().nullable(), suggestFrom: z.number().nullable() })
          .passthrough(),
        considered: z.number().int(),
        legacy: z.number().int(),
        noScore: z.number().int(),
        inputChanged: z.number().int(),
        kept: z.number().int(),
        heldByHysteresis: z.number().int(),
        byKind: z.record(z.string(), z.number().int()),
        entering: z
          .object({
            apply: z.number().int(),
            suggest: z.number().int(),
            inputChanged: z.number().int()
          })
          .strict()
      })
      .passthrough(),
    applied: z.null()
  })
  .passthrough();
export type ReconcileJson = z.infer<typeof reconcileJsonSchema>;

export function parseReconcileJson(value: unknown): ReconcileJson {
  return reconcileJsonSchema.parse(value);
}

// --- Labels ---------------------------------------------------------------------------------------

export interface LabelRow {
  /** `<profile>:<id>`: unique over the run. */
  key: string;
  profile: string;
  class: LabelClass;
  role: Role;
  pair: [string, string];
  related: boolean;
  /** Fold stratification cell. */
  cell: string;
  decisions: LabelDecision[];
}

export interface TyperRow {
  profile: string;
  tier: "applied" | "suggested" | "withdrawn" | "unknown";
  related: boolean;
  storedType: string | null;
  panelType: string | null;
  typeMismatch: boolean;
  directionMismatch: boolean;
}

export interface Exclusion {
  profile: string;
  class: LabelClass;
  reason: string;
  count: number;
}

const codeUnitOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const pairKey = (pair: readonly [string, string]) =>
  pair[0] < pair[1] ? `${pair[0]}:${pair[1]}` : `${pair[1]}:${pair[0]}`;

/**
 * Turns the documents into label rows, one role each, and counts what is left out. Refuses two
 * documents of one kind for one profile, and a held-out record the writer did not exclude.
 */
export function assembleLabels(documents: readonly InputDocument[]): {
  rows: LabelRow[];
  typer: TyperRow[];
  excluded: Exclusion[];
  warnings: string[];
} {
  const seeds = new Map<string, SeedDocument>();
  const exports = new Map<string, LabelsDocument>();
  for (const input of documents) {
    const target = input.kind === "seed" ? seeds : exports;
    if (target.has(input.document.profile))
      throw new RefusedInput(
        `Two ${input.kind} documents name the profile "${input.document.profile}": one per clone.`
      );
    target.set(input.document.profile, input.document as never);
  }
  const rows: LabelRow[] = [];
  const typer: TyperRow[] = [];
  const counts = new Map<string, Exclusion>();
  const exclude = (profile: string, labelClass: LabelClass, reason: string) => {
    const key = `${profile}\u0000${labelClass}\u0000${reason}`;
    const row = counts.get(key) ?? { profile, class: labelClass, reason, count: 0 };
    row.count++;
    counts.set(key, row);
  };
  const warnings: string[] = [];
  const profiles = [...new Set([...seeds.keys(), ...exports.keys()])].sort(codeUnitOrder);
  for (const profile of profiles) {
    const seed = seeds.get(profile) ?? null;
    const exported = exports.get(profile) ?? null;
    const exportByRelation = new Map(
      (exported?.noteRelations ?? []).flatMap((row) =>
        row.relationId ? [[row.relationId, row] as const] : []
      )
    );
    const claimed = new Set<string>();
    const seenPairs = new Set<string>();
    for (const record of seed?.labels ?? []) {
      const labelClass: LabelClass = record.class;
      if (record.partition === "holdout") {
        if (record.outcome !== "excluded")
          throw new RefusedInput(
            `Profile "${profile}": the held-out record ${record.id} is ${record.outcome}; a held-out pair is never labelled (D3). Fix the writer's output.`
          );
        exclude(profile, labelClass, "holdout_partition");
        continue;
      }
      if (record.outcome === "excluded") {
        exclude(profile, labelClass, `seed:${record.reason ?? "unknown"}`);
        continue;
      }
      if (record.scope === "source") {
        exclude(profile, labelClass, "source_pair");
        continue;
      }
      if (record.scope === "root") {
        exclude(profile, labelClass, "root_pair");
        continue;
      }
      const exportRow = record.relationId ? exportByRelation.get(record.relationId) : undefined;
      if (exportRow) {
        claimed.add(record.relationId!);
        if ((exportRow.verdict === "kept") !== record.related) {
          exclude(profile, labelClass, "verdict_disagrees_with_export");
          continue;
        }
      }
      const key = `${labelClass}:${pairKey(record.pair)}`;
      if (seenPairs.has(key)) {
        exclude(profile, labelClass, "duplicate_pair");
        continue;
      }
      seenPairs.add(key);
      if (labelClass === "panel" && record.outcome === "applied" && record.stored)
        typer.push(typerRow(profile, record));
      const role = roleOf(record);
      if (role === null) {
        exclude(profile, labelClass, "synthetic_not_forbidden");
        continue;
      }
      const decisions = record.decisions.length ? record.decisions : (exportRow?.decisions ?? []);
      if (decisions.length === 0) {
        exclude(profile, labelClass, "no_decision");
        continue;
      }
      rows.push({
        key: `${profile}:${record.id}`,
        profile,
        class: labelClass,
        role,
        pair: record.pair,
        related: record.related,
        cell:
          labelClass === "panel"
            ? `${record.panel?.pool ?? "-"}:${record.panel?.stratum ?? "-"}`
            : labelClass,
        decisions
      });
    }
    if (exported && !seed && exported.noteRelations.length)
      warnings.push(
        `Profile "${profile}": an export with no seed document; its ${exported.noteRelations.length} verdicts are read as the owner class. Pass the clone's seed document to keep panel and synthetic labels apart.`
      );
    for (const row of exported?.noteRelations ?? []) {
      if (row.relationId && claimed.has(row.relationId)) continue;
      const key = `owner:${pairKey(row.pair)}`;
      if (seenPairs.has(key)) {
        exclude(profile, "owner", "duplicate_pair");
        continue;
      }
      seenPairs.add(key);
      if (row.decisions.length === 0) {
        exclude(profile, "owner", "no_decision");
        continue;
      }
      rows.push({
        key: `${profile}:export:${row.relationId ?? pairKey(row.pair)}`,
        profile,
        class: "owner",
        role: "fit",
        pair: row.pair,
        related: row.verdict === "kept",
        cell: "owner",
        decisions: row.decisions
      });
    }
  }
  rows.sort((a, b) => codeUnitOrder(a.key, b.key));
  typer.sort(
    (a, b) =>
      codeUnitOrder(a.profile, b.profile) ||
      codeUnitOrder(a.tier, b.tier) ||
      Number(a.related) - Number(b.related)
  );
  const excluded = [...counts.values()].sort(
    (a, b) =>
      codeUnitOrder(a.profile, b.profile) ||
      codeUnitOrder(a.class, b.class) ||
      codeUnitOrder(a.reason, b.reason)
  );
  return { rows, typer, excluded, warnings };
}

/** The role of a seed note record that is not excluded; null for a synthetic label of no use. */
function roleOf(record: SeedRecord): Role | null {
  if (record.class === "synthetic")
    return record.expectation === "forbidden" && !record.related ? "veto" : null;
  if (!record.panel) throw new RefusedInput(`The panel record ${record.id} has no panel answer.`);
  if (record.panel.sets.includes("rv9-sample")) return "evaluation";
  return record.panel.split === "fit" ? "fit" : "evaluation";
}

function typerRow(profile: string, record: SeedRecord): TyperRow {
  return {
    profile,
    tier: record.priorState ?? "unknown",
    related: record.related,
    storedType: record.stored?.type ?? null,
    panelType: record.panel?.type ?? null,
    typeMismatch: record.typeMismatch,
    directionMismatch: record.directionMismatch
  };
}

// --- Fit and bands --------------------------------------------------------------------------------

export interface ScoredRow {
  key: string;
  profile: string;
  class: LabelClass;
  role: Role;
  related: boolean;
  cell: string;
  score: number;
}

export interface BandMeasureOut {
  level: number;
  labels: number;
  precision: number;
  wilsonLower: number;
  effectiveCount: number;
  recall: number | null;
}

export interface ClassFit {
  labels: number;
  positives: number;
  blocks: RelationCalibrationBlock[];
  /** Out-of-fold quality of the fit labels. */
  cv: { ece: number; brier: number; auc: number | null };
  /** D18's levels on the out-of-fold probabilities (reported; decision 29 sets no apply band). */
  d18: {
    pApply: number | null;
    pSuggest: number | null;
    acceptLevel: number | null;
    apply: BandMeasureOut | null;
    suggest: BandMeasureOut | null;
    bestPrecision: number | null;
    vetoAtAcceptLevel: number;
  };
}

export type ClassFitResult =
  | { fitted: true; fit: ClassFit }
  | { fitted: false; reason: string; labels: number; positives: number };

const measureOut = (
  measure: {
    level: number;
    labels: number;
    precision: number;
    wilsonLower: number;
    effectiveCount: number;
    recall: number | null;
  } | null
): BandMeasureOut | null =>
  measure
    ? {
        level: measure.level,
        labels: measure.labels,
        precision: measure.precision,
        wilsonLower: measure.wilsonLower,
        effectiveCount: measure.effectiveCount,
        recall: measure.recall
      }
    : null;

/**
 * F3's weighted isotonic fit (`fitIsotonic`, weights 1) on one class's fit labels, its out-of-fold
 * probabilities (`assignFolds` + `crossValidatedProbabilities`) and D18's band levels on them
 * (`chooseBands`, with the veto scores as the forbidden pairs).
 */
export function fitClass(
  rows: readonly ScoredRow[],
  vetoScores: readonly number[]
): ClassFitResult {
  const positives = rows.filter((row) => row.related).length;
  if (rows.length < recalSettings.minFitLabels)
    return { fitted: false, reason: "too_few_labels", labels: rows.length, positives };
  if (positives === 0 || positives === rows.length)
    return { fitted: false, reason: "single_outcome", labels: rows.length, positives };
  const points = rows.map((row) => ({ score: row.score, positive: row.related, weight: 1 }));
  const blocks = fitIsotonic(points, { minBlock: recalSettings.minBlock });
  const folds = assignFolds(rows.map((row) => ({ group: row.key, cell: row.cell })));
  const oofValues = crossValidatedProbabilities(
    points.map((point, index) => ({ ...point, fold: folds.get(rows[index]!.key)! }))
  );
  const oof = points.map((point, index) => ({ ...point, probability: oofValues[index]! }));
  const bands = chooseBands({ oof, blocks, forbiddenBestScores: vetoScores });
  return {
    fitted: true,
    fit: {
      labels: rows.length,
      positives,
      blocks,
      cv: {
        ece: expectedCalibrationError(oof).ece,
        brier: brierScore(oof),
        auc: areaUnderCurve(points)
      },
      d18: {
        pApply: bands.pApply,
        pSuggest: bands.pSuggest,
        acceptLevel: bands.acceptLevel,
        apply: measureOut(bands.apply),
        suggest: measureOut(bands.suggest),
        bestPrecision: bands.scan.length
          ? Math.max(...bands.scan.map((row) => row.precision))
          : null,
        vetoAtAcceptLevel:
          bands.acceptLevel === null
            ? 0
            : bands.forbiddenProbabilities.filter((value) => value >= bands.acceptLevel!).length
      }
    }
  };
}

/**
 * The proposal's suggest edge (decision 29: no apply band), by the first rule that gives one:
 * D18's accept level as a score (a level met by the first block means every fitted score: the
 * lowest one); else the lowest positive fit score above every veto score; else the frozen edge.
 */
export function proposeEdge(input: {
  fit: ClassFit;
  fitRows: readonly ScoredRow[];
  vetoScores: readonly number[];
  frozenSuggestFrom: number | null;
}): { edge: number; rule: EdgeRule } | null {
  const { fit } = input;
  if (fit.d18.acceptLevel !== null) {
    const edge = scoreAtLevel(fit.blocks, fit.d18.acceptLevel);
    if (edge !== null)
      return {
        edge: edge === Number.NEGATIVE_INFINITY ? fit.blocks[0]!.fromScore : edge,
        rule: "d18-accept-level"
      };
  }
  if (input.vetoScores.length) {
    const ceiling = Math.max(...input.vetoScores);
    const above = input.fitRows.filter((row) => row.related && row.score > ceiling);
    if (above.length)
      return { edge: Math.min(...above.map((row) => row.score)), rule: "d29-label-analog" };
  }
  if (input.frozenSuggestFrom !== null)
    return { edge: input.frozenSuggestFrom, rule: "frozen-kept" };
  return null;
}

// --- Routing --------------------------------------------------------------------------------------

export interface Bands {
  applyFrom: number | null;
  suggestFrom: number | null;
}

export const bandOfScore = (score: number, bands: Bands): Band =>
  bands.applyFrom !== null && score >= bands.applyFrom
    ? "apply"
    : bands.suggestFrom !== null && score >= bands.suggestFrom
      ? "suggest"
      : null;

export interface RoutingSide {
  apply: number;
  suggest: number;
  none: number;
  /** Shares of `total`: applied automatically, routed to the Inbox as a suggestion, not shown. */
  autoShare: number | null;
  inboxShare: number | null;
  hiddenShare: number | null;
  /** Related labels among those shown (apply + suggest); null when nothing is shown. */
  shownPrecision: number | null;
  /** Related labels shown, over all related labels. */
  recall: number | null;
}

export interface Routing {
  total: number;
  related: number;
  frozen: RoutingSide | null;
  proposed: RoutingSide;
  /** `frozen band -> proposed band` counts (`none` for no band); empty without a frozen entry. */
  transitions: Record<string, number>;
}

const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);

function routingSide(
  rows: ReadonlyArray<{ score: number; related: boolean }>,
  bands: Bands
): RoutingSide {
  let apply = 0,
    suggest = 0,
    shownRelated = 0,
    related = 0;
  for (const row of rows) {
    const band = bandOfScore(row.score, bands);
    if (band === "apply") apply++;
    if (band === "suggest") suggest++;
    if (row.related) related++;
    if (band !== null && row.related) shownRelated++;
  }
  const none = rows.length - apply - suggest;
  return {
    apply,
    suggest,
    none,
    autoShare: share(apply, rows.length),
    inboxShare: share(suggest, rows.length),
    hiddenShare: share(none, rows.length),
    shownPrecision: share(shownRelated, apply + suggest),
    recall: share(shownRelated, related)
  };
}

/** Where labelled pairs land under the frozen bands and under the proposal, and how they move. */
export function routing(
  rows: ReadonlyArray<{ score: number; related: boolean }>,
  frozen: Bands | null,
  proposed: Bands
): Routing {
  const transitions: Record<string, number> = {};
  if (frozen)
    for (const row of rows) {
      const key = `${bandOfScore(row.score, frozen) ?? "none"}->${bandOfScore(row.score, proposed) ?? "none"}`;
      transitions[key] = (transitions[key] ?? 0) + 1;
    }
  return {
    total: rows.length,
    related: rows.filter((row) => row.related).length,
    frozen: frozen ? routingSide(rows, frozen) : null,
    proposed: routingSide(rows, proposed),
    transitions: Object.fromEntries(
      Object.entries(transitions).sort(([a], [b]) => codeUnitOrder(a, b))
    )
  };
}

// --- Typer ----------------------------------------------------------------------------------------

export interface TyperTier {
  tier: TyperRow["tier"];
  /** Panel verdicts on relations that carry a stored type. */
  typed: number;
  /** Of `typed`: Keeps whose panel type equals the stored type. */
  typeAgrees: number;
  /** Of `typed`: Keeps the panel gave no type (left out of the precision). */
  panelTypeMissing: number;
  /** Of `typed`: Removes (the typed relation was not related: a typer miss). */
  removed: number;
  /** typeAgrees / (typed - panelTypeMissing). */
  precision: number | null;
  /** Of the Keeps with a panel direction: the share whose shown direction agrees. */
  directionAgrees: number;
}

/** Typer precision by the tier the relation had before the verdict (`priorState`). */
export function typerPrecision(rows: readonly TyperRow[]): TyperTier[] {
  const tiers: TyperRow["tier"][] = ["applied", "suggested", "withdrawn", "unknown"];
  return tiers.flatMap((tier) => {
    const own = rows.filter((row) => row.tier === tier && row.storedType !== null);
    if (own.length === 0) return [];
    const keeps = own.filter((row) => row.related);
    const panelTypeMissing = keeps.filter((row) => row.panelType === null).length;
    const typeAgrees = keeps.filter((row) => row.panelType !== null && !row.typeMismatch).length;
    const judged = own.length - panelTypeMissing;
    return [
      {
        tier,
        typed: own.length,
        typeAgrees,
        panelTypeMissing,
        removed: own.length - keeps.length,
        precision: share(typeAgrees, judged),
        directionAgrees: keeps.filter((row) => !row.directionMismatch).length
      }
    ];
  });
}

// --- The run --------------------------------------------------------------------------------------

export interface DeciderReport {
  deciderKey: string;
  scoreScale: "probability" | "log_odds";
  runtime: Runtime | null;
  /** True when the runtime was not given and the only log-odds decider was taken as MLX (decisions 3, 12). */
  runtimeAssumed: boolean;
  rule: RelationAggregationRule;
  profiles: string[];
  /** Rows of this decider with one direction only (not scored). */
  oneDirectionMissing: number;
  frozen: {
    applyFrom: number | null;
    suggestFrom: number | null;
    blocks: RelationCalibrationBlock[];
  } | null;
  fits: Record<LabelClass, ClassFitResult>;
  veto: { labels: number; maxScore: number | null };
  proposed: {
    fitClass: LabelClass;
    edge: number;
    edgeRule: EdgeRule;
    applyFrom: null;
    blocks: RelationCalibrationBlock[];
  } | null;
  /** Why there is no proposal for this decider. */
  noProposal: string | null;
  /** Routing by class and role, under the frozen bands and the proposal (when there is one). */
  routing: Array<{ class: LabelClass; role: Role; routing: Routing }>;
}

export interface RecalReport {
  schema: typeof recalSchemaId;
  task: typeof recalTask;
  generatedAt: string;
  commit: string;
  reported: string;
  inputs: Array<{ kind: "seed" | "export"; profile: string; sha256: string; records: number }>;
  readings: string[];
  settings: {
    fitClass: "panel" | "owner";
    minBlock: number;
    minFitLabels: number;
    bandBars: typeof bandBars;
    foldSeed: number;
    foldCount: number;
    deciderRuntimes: Record<string, Runtime>;
  };
  labels: Array<{
    profile: string;
    class: LabelClass;
    role: Role;
    labels: number;
    related: number;
  }>;
  excluded: Exclusion[];
  warnings: string[];
  deciders: DeciderReport[];
  typer: { all: TyperTier[]; byProfile: Array<{ profile: string; tiers: TyperTier[] }> };
  proposals: Array<{
    profile: string;
    file: string | null;
    deciders: Array<{ runtime: Runtime; deciderKey: string; edge: number; edgeRule: EdgeRule }>;
    reason: string | null;
  }>;
  reconcile: Array<
    | {
        profile: string;
        pending: false;
        suggestFrom: number | null;
        considered: number;
        legacy: number;
        noScore: number;
        inputChanged: number;
        kept: number;
        heldByHysteresis: number;
        byKind: Record<string, number>;
        entering: { apply: number; suggest: number; inputChanged: number };
      }
    | { profile: string; pending: true }
  >;
}

export interface ProposalFile {
  format: typeof proposalFormat;
  version: 1;
  task: typeof recalTask;
  computedAt: string;
  profile: string;
  reported: string;
  inputs: Record<string, string>;
  deciders: Array<{
    runtime: Runtime;
    deciderKey: string;
    scoreScale: "log_odds";
    fitClass: LabelClass;
    identity: LocalRelationCalibrationIdentity;
    blocks: RelationCalibrationBlock[];
    threshold: { edge: number; basis: string; rule: EdgeRule };
    fitLabels: { labels: number; positives: number };
  }>;
}

export interface RecalInput {
  documents: readonly InputDocument[];
  /** deciderKey -> runtime; a log-odds key with no entry gets no proposal (unless it is the only one). */
  deciderRuntimes?: Readonly<Record<string, Runtime>>;
  fitClass?: "panel" | "owner";
  /** profile -> reconcile.ts --json output of the dry run on that clone's UNSEEDED sibling. */
  reconcile?: Readonly<Record<string, ReconcileJson>>;
  commit: string;
  now: Date;
}

export const reportedNote =
  "reported only (plan decision 29, D28): nothing in the product changes and no threshold moves";

const frozenOf = (runtime: Runtime): Extract<RelationCalibrationEntry, { kind: "isotonic" }> => {
  const entry = frozenRelationCalibrations.find(
    (candidate) => candidate.identity.runtimeKind === runtime
  );
  if (!entry || entry.kind !== "isotonic")
    throw new Error(`No frozen isotonic calibration for ${runtime}.`);
  return entry;
};

const proposalFileName = (profile: string) =>
  `proposal-${profile.replace(/[^A-Za-z0-9._-]+/gu, "-")}.json`;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The whole dry run, pure: the report and the proposal files (not yet written). */
export function buildRecalibration(input: RecalInput): {
  report: RecalReport;
  proposals: Array<{ profile: string; fileName: string; proposal: ProposalFile }>;
} {
  const fitClassName = input.fitClass ?? "panel";
  const assembled = assembleLabels(input.documents);
  const { rows } = assembled;
  // Decider groups: every (key, scale) a row carries.
  const groups = new Map<string, { deciderKey: string; scoreScale: "probability" | "log_odds" }>();
  for (const row of rows)
    for (const decision of row.decisions)
      groups.set(`${decision.deciderKey}\u0000${decision.scoreScale}`, {
        deciderKey: decision.deciderKey,
        scoreScale: decision.scoreScale
      });
  const runtimes: Record<string, Runtime> = { ...(input.deciderRuntimes ?? {}) };
  for (const [key, runtime] of Object.entries(runtimes)) {
    const group = [...groups.values()].find((candidate) => candidate.deciderKey === key);
    if (group && group.scoreScale !== "log_odds")
      throw new RefusedInput(
        `--decider ${key}=${runtime}: that decider stores probabilities; reconcile reads log-odds only.`
      );
  }
  const logOddsKeys = [...groups.values()].filter((group) => group.scoreScale === "log_odds");
  const assumed =
    Object.keys(runtimes).length === 0 && logOddsKeys.length === 1
      ? logOddsKeys[0]!.deciderKey
      : null;
  if (assumed) runtimes[assumed] = "mlx";

  const deciders: DeciderReport[] = [];
  const sortedGroups = [...groups.values()].sort(
    (a, b) => codeUnitOrder(a.deciderKey, b.deciderKey) || codeUnitOrder(a.scoreScale, b.scoreScale)
  );
  const scoredByDecider = new Map<string, ScoredRow[]>();
  for (const group of sortedGroups) {
    const runtime = group.scoreScale === "log_odds" ? (runtimes[group.deciderKey] ?? null) : null;
    const frozen = runtime ? frozenOf(runtime) : null;
    const rule = frozen?.identity.rule ?? relationsConfig.decide.rule;
    let oneDirectionMissing = 0;
    const scored: ScoredRow[] = [];
    for (const row of rows) {
      const decision = row.decisions.find(
        (candidate) =>
          candidate.deciderKey === group.deciderKey && candidate.scoreScale === group.scoreScale
      );
      if (!decision) continue;
      if (
        decision.scoreLoHi === null ||
        decision.scoreHiLo === null ||
        !Number.isFinite(decision.scoreLoHi) ||
        !Number.isFinite(decision.scoreHiLo)
      ) {
        oneDirectionMissing++;
        continue;
      }
      scored.push({
        key: row.key,
        profile: row.profile,
        class: row.class,
        role: row.role,
        related: row.related,
        cell: row.cell,
        score: aggregateDirections(decision.scoreLoHi, decision.scoreHiLo, rule)
      });
    }
    scoredByDecider.set(`${group.deciderKey}\u0000${group.scoreScale}`, scored);
    const vetoScores = scored.filter((row) => row.role === "veto").map((row) => row.score);
    const fitRowsOf = (labelClass: LabelClass) =>
      scored.filter((row) => row.class === labelClass && row.role === "fit");
    const fits = Object.fromEntries(
      labelClasses.map((labelClass) => [
        labelClass,
        labelClass === "synthetic"
          ? fitClass(
              scored.filter((row) => row.class === "synthetic"),
              []
            )
          : fitClass(fitRowsOf(labelClass), vetoScores)
      ])
    ) as Record<LabelClass, ClassFitResult>;
    const chosen = fits[fitClassName];
    const frozenBands = frozen ? bandThresholds(frozen) : null;
    let proposed: DeciderReport["proposed"] = null;
    let noProposal: string | null = null;
    if (!chosen.fitted) noProposal = `the ${fitClassName} class is not fitted (${chosen.reason})`;
    else {
      const edge = proposeEdge({
        fit: chosen.fit,
        fitRows: fitRowsOf(fitClassName),
        vetoScores,
        frozenSuggestFrom: frozenBands?.suggest ?? null
      });
      if (!edge) noProposal = "no rule gives a suggest edge and there is no frozen edge to keep";
      else
        proposed = {
          fitClass: fitClassName,
          edge: edge.edge,
          edgeRule: edge.rule,
          applyFrom: null,
          blocks: chosen.fit.blocks
        };
      if (proposed && !runtime)
        noProposal =
          group.scoreScale === "log_odds"
            ? "no runtime for this decider key (pass --decider <key>=mlx|gguf): no proposal file"
            : "a probability-scale decider: reconcile reads local rankers' log-odds only";
    }
    const routes: DeciderReport["routing"] = [];
    if (proposed) {
      const proposedBands: Bands = { applyFrom: null, suggestFrom: proposed.edge };
      const frozenRoute: Bands | null = frozenBands
        ? { applyFrom: frozenBands.apply, suggestFrom: frozenBands.suggest }
        : null;
      for (const labelClass of labelClasses)
        for (const role of ["fit", "evaluation", "veto"] as const) {
          const own = scored.filter((row) => row.class === labelClass && row.role === role);
          if (own.length)
            routes.push({
              class: labelClass,
              role,
              routing: routing(own, frozenRoute, proposedBands)
            });
        }
    }
    deciders.push({
      deciderKey: group.deciderKey,
      scoreScale: group.scoreScale,
      runtime,
      runtimeAssumed: assumed === group.deciderKey,
      rule,
      profiles: [...new Set(scored.map((row) => row.profile))].sort(codeUnitOrder),
      oneDirectionMissing,
      frozen: frozen
        ? { applyFrom: frozen.applyFrom, suggestFrom: frozen.suggestFrom, blocks: frozen.blocks }
        : null,
      fits,
      veto: {
        labels: vetoScores.length,
        maxScore: vetoScores.length ? Math.max(...vetoScores) : null
      },
      proposed,
      noProposal,
      routing: routes
    });
  }

  // The fit label set, hashed for the proposal's labelSetSha256.
  const labelSetSha256 = sha256(
    rows
      .filter((row) => row.class === fitClassName && row.role === "fit")
      .map((row) => `${row.key}:${row.related ? 1 : 0}`)
      .join("\n")
  );
  const computedAt = input.now.toISOString();
  const profiles = [...new Set(input.documents.map((doc) => doc.document.profile))].sort(
    codeUnitOrder
  );
  const proposals: Array<{ profile: string; fileName: string; proposal: ProposalFile }> = [];
  const proposalRows: RecalReport["proposals"] = [];
  for (const profile of profiles) {
    const byRuntime = new Map<Runtime, { decider: DeciderReport; rows: number }>();
    for (const decider of deciders) {
      if (!decider.proposed || !decider.runtime || decider.scoreScale !== "log_odds") continue;
      const own = (scoredByDecider.get(`${decider.deciderKey}\u0000log_odds`) ?? []).filter(
        (row) => row.profile === profile
      ).length;
      if (own === 0) continue;
      const current = byRuntime.get(decider.runtime);
      // One decider per runtime (reconcile reads the first): the one with the most rows in the clone.
      if (!current || own > current.rows) byRuntime.set(decider.runtime, { decider, rows: own });
    }
    if (byRuntime.size === 0) {
      proposalRows.push({
        profile,
        file: null,
        deciders: [],
        reason:
          "no decider of this clone has a proposal with a local runtime (see deciders[].noProposal)"
      });
      continue;
    }
    const entries = [...byRuntime.entries()].sort(([a], [b]) => codeUnitOrder(a, b));
    const inputHashes: Record<string, string> = { labelSetSha256, recal: recalSchemaId };
    for (const doc of [...input.documents].sort((a, b) => codeUnitOrder(a.kind, b.kind)))
      if (doc.document.profile === profile) inputHashes[`${doc.kind}:${profile}`] = doc.sha256;
    const proposal: ProposalFile = {
      format: proposalFormat,
      version: 1,
      task: recalTask,
      computedAt,
      profile,
      reported: reportedNote,
      inputs: inputHashes,
      deciders: entries.map(([runtime, { decider }]) => {
        const fit = decider.fits[decider.proposed!.fitClass];
        return {
          runtime,
          deciderKey: decider.deciderKey,
          scoreScale: "log_odds" as const,
          fitClass: decider.proposed!.fitClass,
          identity: frozenOf(runtime).identity as LocalRelationCalibrationIdentity,
          blocks: decider.proposed!.blocks,
          threshold: {
            edge: decider.proposed!.edge,
            basis: `T227 dry run (reported only): ${decider.proposed!.edgeRule} on the ${decider.proposed!.fitClass} class; no apply band (decision 29)`,
            rule: decider.proposed!.edgeRule
          },
          fitLabels: fit.fitted
            ? { labels: fit.fit.labels, positives: fit.fit.positives }
            : { labels: fit.labels, positives: fit.positives }
        };
      })
    };
    const fileName = proposalFileName(profile);
    proposals.push({ profile, fileName, proposal });
    proposalRows.push({
      profile,
      file: fileName,
      deciders: proposal.deciders.map((decider) => ({
        runtime: decider.runtime,
        deciderKey: decider.deciderKey,
        edge: decider.threshold.edge,
        edgeRule: decider.threshold.rule
      })),
      reason: null
    });
  }

  const reconcile: RecalReport["reconcile"] = profiles.map((profile) => {
    const json = input.reconcile?.[profile];
    if (!json) return { profile, pending: true as const };
    const own = proposals.find((entry) => entry.profile === profile);
    const edges = own?.proposal.deciders.map((decider) => decider.threshold.edge) ?? [];
    if (
      json.plan.calibration.applyFrom !== null ||
      !edges.includes(json.plan.calibration.suggestFrom ?? Number.NaN)
    )
      throw new RefusedInput(
        `The reconcile output for "${profile}" was not made with this run's proposal (its suggest edge is ${json.plan.calibration.suggestFrom}).`
      );
    const plan = json.plan;
    return {
      profile,
      pending: false as const,
      suggestFrom: plan.calibration.suggestFrom,
      considered: plan.considered,
      legacy: plan.legacy,
      noScore: plan.noScore,
      inputChanged: plan.inputChanged,
      kept: plan.kept,
      heldByHysteresis: plan.heldByHysteresis,
      byKind: Object.fromEntries(
        Object.entries(plan.byKind).sort(([a], [b]) => codeUnitOrder(a, b))
      ),
      entering: plan.entering
    };
  });
  for (const profile of Object.keys(input.reconcile ?? {}))
    if (!profiles.includes(profile))
      throw new RefusedInput(`--reconcile names "${profile}", which no label document names.`);

  const labelCounts = new Map<string, RecalReport["labels"][number]>();
  for (const row of rows) {
    const key = `${row.profile}\u0000${row.class}\u0000${row.role}`;
    const entry = labelCounts.get(key) ?? {
      profile: row.profile,
      class: row.class,
      role: row.role,
      labels: 0,
      related: 0
    };
    entry.labels++;
    if (row.related) entry.related++;
    labelCounts.set(key, entry);
  }
  const report: RecalReport = {
    schema: recalSchemaId,
    task: recalTask,
    generatedAt: computedAt,
    commit: input.commit,
    reported: reportedNote,
    inputs: input.documents
      .map((doc) => ({
        kind: doc.kind,
        profile: doc.document.profile,
        sha256: doc.sha256,
        records:
          doc.kind === "seed" ? doc.document.labels.length : doc.document.noteRelations.length
      }))
      .sort((a, b) => codeUnitOrder(a.profile, b.profile) || codeUnitOrder(a.kind, b.kind)),
    readings: [...recalReadings],
    settings: {
      fitClass: fitClassName,
      minBlock: recalSettings.minBlock,
      minFitLabels: recalSettings.minFitLabels,
      bandBars: recalSettings.bandBars,
      foldSeed: recalSettings.foldSeed,
      foldCount: recalSettings.foldCount,
      deciderRuntimes: Object.fromEntries(
        Object.entries(runtimes).sort(([a], [b]) => codeUnitOrder(a, b))
      )
    },
    labels: [...labelCounts.values()].sort(
      (a, b) =>
        codeUnitOrder(a.profile, b.profile) ||
        codeUnitOrder(a.class, b.class) ||
        codeUnitOrder(a.role, b.role)
    ),
    excluded: assembled.excluded,
    warnings: assembled.warnings,
    deciders,
    typer: {
      all: typerPrecision(assembled.typer),
      byProfile: profiles.flatMap((profile) => {
        const tiers = typerPrecision(assembled.typer.filter((row) => row.profile === profile));
        return tiers.length ? [{ profile, tiers }] : [];
      })
    },
    proposals: proposalRows,
    reconcile
  };
  return { report, proposals };
}

// --- Summary --------------------------------------------------------------------------------------

const num = (value: number | null | undefined, digits = 3) =>
  value === null || value === undefined ? "-" : value.toFixed(digits);

/** A few plain lines for the terminal: ids, counts and numbers only. */
export function summaryLines(report: RecalReport): string[] {
  const lines = [`[recal] ${report.schema} (${report.reported})`];
  for (const row of report.labels)
    lines.push(
      `[recal] labels ${row.profile} ${row.class}/${row.role}: ${row.labels} (${row.related} related)`
    );
  for (const row of report.excluded)
    lines.push(`[recal] excluded ${row.profile} ${row.class} ${row.reason}: ${row.count}`);
  for (const warning of report.warnings) lines.push(`[recal] warning: ${warning}`);
  for (const decider of report.deciders) {
    const id = `${decider.deciderKey.slice(0, 12)} ${decider.scoreScale} ${decider.runtime ?? "no runtime"}${decider.runtimeAssumed ? " (assumed)" : ""}`;
    const fit = decider.fits[report.settings.fitClass];
    lines.push(
      fit.fitted
        ? `[recal] decider ${id}: ${report.settings.fitClass} fit ${fit.fit.labels} labels, ${fit.fit.blocks.length} blocks, CV AUC ${num(fit.fit.cv.auc)}, ECE ${num(fit.fit.cv.ece)}; D18 p_suggest ${num(fit.fit.d18.pSuggest)}, p_apply ${num(fit.fit.d18.pApply)}`
        : `[recal] decider ${id}: ${report.settings.fitClass} not fitted (${fit.reason}, ${fit.labels} labels)`
    );
    if (decider.proposed)
      lines.push(
        `[recal]   proposed suggest edge ${num(decider.proposed.edge, 4)} (${decider.proposed.edgeRule}); frozen ${num(decider.frozen?.suggestFrom ?? null, 4)}`
      );
    if (decider.noProposal) lines.push(`[recal]   no proposal: ${decider.noProposal}`);
    for (const route of decider.routing)
      lines.push(
        `[recal]   ${route.class}/${route.role} n=${route.routing.total}: Inbox share frozen ${num(route.routing.frozen?.inboxShare ?? null)} -> proposed ${num(route.routing.proposed.inboxShare)}; shown precision ${num(route.routing.frozen?.shownPrecision ?? null)} -> ${num(route.routing.proposed.shownPrecision)}`
      );
  }
  for (const tier of report.typer.all)
    lines.push(
      `[recal] typer ${tier.tier}: ${tier.typeAgrees}/${tier.typed - tier.panelTypeMissing} (precision ${num(tier.precision)})`
    );
  for (const row of report.proposals)
    lines.push(
      row.file
        ? `[recal] proposal ${row.profile}: ${row.file} (${row.deciders.map((d) => `${d.runtime} edge ${num(d.edge, 4)}`).join(", ")})`
        : `[recal] proposal ${row.profile}: none (${row.reason})`
    );
  for (const row of report.reconcile)
    lines.push(
      row.pending
        ? `[recal] reconcile ${row.profile}: pending`
        : `[recal] reconcile ${row.profile}: considered ${row.considered}, ${Object.entries(
            row.byKind
          )
            .map(([k, v]) => `${k} ${v}`)
            .join(", ")}, entering suggest ${row.entering.suggest}`
    );
  return lines;
}

// --- CLI ------------------------------------------------------------------------------------------

export const recalUsage = `Usage: npm run recal:dry-run -- --seed <seed.json> [options]

  --seed <file>             A memora-labels-seed/v1 document (T226), one per clone; repeatable.
  --labels <file>           A memora-labels/v1 export (T225), one per clone; repeatable. Its verdicts
                            join the clone's seed records by relationId; the rest are the owner class.
  --decider <key>=<rt>      The local runtime (mlx or gguf) of a log-odds decider key; repeatable.
                            Without it, a run with exactly one log-odds key takes it as mlx (assumed).
  --fit-class <name>        The class the proposal is fitted on: panel (default, F6) or owner (F7).
  --reconcile <p>=<file>    reconcile.ts --dry-run --json output for profile <p>'s proposal, run on
                            an UNSEEDED sibling clone; folds its counts into the report; repeatable.
  --out-dir <dir>           Where report.json and proposal-<profile>.json go
                            (default .cache/f6/recal/<UTC time>/).
  --commit <sha>            The commit of the run (default: git rev-parse HEAD).
  --help                    Show this text.

Reads files only, opens no database and changes nothing in the product (reported, decision 29).`;

export interface RecalCommand {
  seeds: string[];
  labels: string[];
  deciders: Record<string, Runtime>;
  fitClass: "panel" | "owner";
  reconcile: Record<string, string>;
  outDir: string | null;
  commit: string | null;
}

export function parseRecalArgs(argv: readonly string[]): RecalCommand | "help" {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      seed: { type: "string", multiple: true },
      labels: { type: "string", multiple: true },
      decider: { type: "string", multiple: true },
      "fit-class": { type: "string" },
      reconcile: { type: "string", multiple: true },
      "out-dir": { type: "string" },
      commit: { type: "string" },
      help: { type: "boolean" }
    },
    strict: true
  });
  if (values.help) return "help";
  const seeds = values.seed ?? [];
  const labels = values.labels ?? [];
  if (seeds.length + labels.length === 0) throw new Error("--seed or --labels is required.");
  const deciders: Record<string, Runtime> = {};
  for (const entry of values.decider ?? []) {
    const match = /^(.+)=(mlx|gguf)$/u.exec(entry);
    if (!match) throw new Error(`--decider takes <deciderKey>=mlx|gguf, not "${entry}".`);
    if (deciders[match[1]!]) throw new Error(`--decider names ${match[1]} twice.`);
    deciders[match[1]!] = match[2] as Runtime;
  }
  const reconcile: Record<string, string> = {};
  for (const entry of values.reconcile ?? []) {
    const at = entry.indexOf("=");
    if (at <= 0 || at === entry.length - 1)
      throw new Error(`--reconcile takes <profile>=<file>, not "${entry}".`);
    reconcile[entry.slice(0, at)] = entry.slice(at + 1);
  }
  const fitClass = values["fit-class"] ?? "panel";
  if (fitClass !== "panel" && fitClass !== "owner")
    throw new Error("--fit-class is panel or owner.");
  return {
    seeds,
    labels,
    deciders,
    fitClass,
    reconcile,
    outDir: values["out-dir"] ?? null,
    commit: values.commit ?? null
  };
}

async function readJsonFile(
  path: string,
  what: string
): Promise<{ value: unknown; sha256: string }> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`Cannot read the ${what} "${path}".`);
  }
  try {
    return { value: JSON.parse(text), sha256: sha256(text) };
  } catch {
    throw new Error(`The ${what} "${path}" is not valid JSON.`);
  }
}

async function headCommit(): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
      cwd: resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
    });
    return stdout.trim() || "unknown";
  } catch {
    return "unknown";
  }
}

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Runs the command line; writes report.json and the proposals; resolves to the exit code. */
export async function runRecalCli(
  argv: readonly string[],
  now: () => Date = () => new Date()
): Promise<number> {
  const command = parseRecalArgs(argv);
  if (command === "help") {
    console.info(recalUsage);
    return 0;
  }
  const documents: InputDocument[] = [];
  for (const path of command.seeds) {
    const { value, sha256: hash } = await readJsonFile(path, "seed document");
    const parsed = parseInputDocument(value, hash);
    if (parsed.kind !== "seed")
      throw new RefusedInput(`--seed "${path}" is not a memora-labels-seed/v1 document.`);
    documents.push(parsed);
  }
  for (const path of command.labels) {
    const { value, sha256: hash } = await readJsonFile(path, "label export");
    const parsed = parseInputDocument(value, hash);
    if (parsed.kind !== "export")
      throw new RefusedInput(`--labels "${path}" is not a memora-labels/v1 document.`);
    documents.push(parsed);
  }
  const reconcile: Record<string, ReconcileJson> = {};
  for (const [profile, path] of Object.entries(command.reconcile))
    reconcile[profile] = parseReconcileJson((await readJsonFile(path, "reconcile output")).value);
  const at = now();
  const { report, proposals } = buildRecalibration({
    documents,
    deciderRuntimes: command.deciders,
    fitClass: command.fitClass,
    reconcile,
    commit: command.commit ?? (await headCommit()),
    now: at
  });
  const outDir = resolve(
    command.outDir ??
      join(
        repositoryRoot,
        ".cache",
        "f6",
        "recal",
        at
          .toISOString()
          .replace(/[-:]/gu, "")
          .replace(/\.\d+Z$/u, "Z")
      )
  );
  await mkdir(outDir, { recursive: true });
  for (const { fileName, proposal } of proposals) {
    const path = join(outDir, fileName);
    await writeFile(path, `${JSON.stringify(proposal, null, 2)}\n`);
    // The proof the card asks for, on every run: reconcile's own reader accepts each runtime.
    for (const decider of proposal.deciders)
      await readCalibration({ proposal: path, runtime: decider.runtime });
  }
  await writeFile(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const line of summaryLines(report)) console.info(line);
  console.info(
    `[recal] wrote ${join(outDir, "report.json")} and ${proposals.length} proposal file(s)`
  );
  return 0;
}

if (import.meta.main) {
  runRecalCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      const text =
        error instanceof z.ZodError
          ? `invalid input (${error.issues
              .slice(0, 3)
              .map((issue) => `${issue.path.join(".")}: ${issue.code}`)
              .join("; ")})`
          : error instanceof Error
            ? error.message
            : String(error);
      console.error(`[recal] ${text}`);
      console.error("Run with --help for usage.");
      process.exitCode = 1;
    }
  );
}
