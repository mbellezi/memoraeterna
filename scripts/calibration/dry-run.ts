import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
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
import {
  parseLabels,
  type LabelDecision,
  type LabelsDocument,
  type NoteRelationLabel
} from "./labels-format.js";
import { parseSeedDocument, type SeedDocument, type SeedRecord } from "./seed-labels.js";

/**
 * The dry-run recalibration of F6 (D28, spec 3.9, card T227): fits the relation decider's isotonic
 * map again on LABEL DOCUMENTS (T226's `memora-labels-seed/v1` and/or T225's `memora-labels/v1`),
 * reads D18's band levels on them, counts the routing beside the product's current bands (a local
 * ranker's frozen entry, or the generative decider's uncalibrated pass), and writes one
 * `memora-recal/v2` report plus, per clone and only for a log-odds decider whose evidence is
 * sufficient, one `memora-f3-bakeoff-proposal` file that `scripts/relations/reconcile.ts --dry-run
 * --proposal` reads. A probability-scale (Hybrid) decider is fitted and routed but never proposed.
 *
 *   npm run recal:dry-run -- --seed <seed.json> [--seed ...] [--labels <export.json> ...] \
 *     [--decider <logOddsDeciderKey>=mlx|gguf ...] [--pool] [--fit-class panel|owner] \
 *     [--assume-owner <profile> ...] [--reconcile <profile>=<reconcile.json> ...] \
 *     [--out-dir .cache/f6/recal/<run>] [--force]
 *
 * REPORTED ONLY (plan decision 29, D28): nothing in the product changes, no threshold moves, no
 * database is opened. The inputs are files; the outputs are files under `--out-dir`.
 *
 * What the numbers are NOT: they come from panel and synthetic labels written into clones, not from
 * the owner's verdicts. The suggest edge is D18's level read on labels, not decision 29's rule (which
 * needs the fixture tuning partition's expected root pairs, absent from label files). A frozen
 * entry came from decision 29 and the uncalibrated pass is a fixed config value, so "candidate vs
 * current" compares two rules.
 *
 * How labels are kept apart:
 * - Classes are never pooled in one fit: `panel`, `synthetic` (forbidden tuning root pairs, all "not
 *   related": the band rule's veto only) and `owner` (an exported verdict no seed record claims, in a
 *   profile whose seed is given, or named by `--assume-owner`). Rows of an export whose profile has no
 *   seed are `unattributed`: counted, never fitted or routed.
 * - Held-out pairs (`partition: "holdout"`) are never fitted or evaluated, also when the same pair
 *   comes back through an export; a held-out record the writer did not exclude refuses the run.
 * - The same pair of one class in two profiles refuses the run (a clone and its sibling, two names
 *   for one base); profiles are not pooled unless `--pool` is passed, and a pooled proposal says so.
 * - Folds group fit rows by the connected components of shared note ids.
 * - Output holds ids, hashes, scores, counts and enumerations only.
 */

const execFileAsync = promisify(execFile);

export const recalTask = "T227";
/** v2 (RECAL-HYBRID): `current`/`candidate` replace `frozen`/`proposed` routing, per-unit direction counts, attribution. */
export const recalSchemaId = "memora-recal/v2";
export const proposalFormat = "memora-f3-bakeoff-proposal";

/** Fit and proposal settings, reported in every run. */
export const recalSettings = {
  /** Smallest isotonic block (labels), F3's `fitIsotonic` default. */
  minBlock: 15,
  /** A class is fitted only with at least this many labels and both outcomes. */
  minFitLabels: 30,
  /** A proposal FILE needs D18's level and at least these counts in its unit (else a diagnostic). */
  proposalMinimums: { vetoes: 5, positives: 10, negatives: 10 },
  bandBars,
  foldSeed,
  foldCount,
  foldGrouping:
    "connected components of shared note ids over the unit's fit rows (F3 grouped by root pair, which label files do not carry)"
} as const;

export const labelClasses = ["panel", "synthetic", "owner"] as const;
export type LabelClass = (typeof labelClasses)[number];
export type CountedClass = LabelClass | "unattributed";
export type Role = "fit" | "evaluation" | "veto";
export type Runtime = "mlx" | "gguf";
type Band = "apply" | "suggest" | null;

/** Why a label is left out. Stable codes, counted in the report. */
export const recalExclusionReasons = {
  holdout_partition:
    "a pair that touches a held-out fixture root (sealed, D3), from a seed or an export: never fitted or evaluated",
  source_pair: "a source pair: no decider score (and not hash-checked)",
  root_pair: "a fixture root pair: a label about two roots, not two notes",
  no_decision: "the pair has no stored decision (no score to fit or route)",
  verdict_disagrees_with_export:
    "the seed's verdict and the export's verdict of the same relation differ",
  duplicate_pair: "the pair is labelled twice in one profile",
  synthetic_not_forbidden: "a synthetic note label that is not a forbidden 'not related' pair",
  unattributed_export:
    "an exported verdict of a profile with no seed document: who decided it is unknown (never fitted or routed)",
  decision_of_other_decider:
    "an exported verdict on a relation whose decider key has no decision of that key on the pair: the stored scores are another decider's, which the owner never saw (never fitted)"
} as const;
export type RecalExclusionReason = keyof typeof recalExclusionReasons;

/** Reading choices and limits, recorded in every report. */
export const recalReadings = [
  "Reported only (plan decision 29, D28): no product value, threshold or calibration changes; a proposal file feeds reconcile.ts --dry-run only.",
  "The labels are panel and synthetic labels written into clones (and J5's verdicts), not the owner's: the numbers say nothing about his behaviour.",
  "D18 and decision 29 are different regimes: D18 reads precision levels on labels, decision 29 (which amends D18 and made the frozen entry) takes the edge finding the most expected fixture-tuning root pairs at 0 forbidden, ties to the higher edge. Candidate vs current compares two rules (the current bands are a frozen entry from decision 29, or the uncalibrated pass of the generative decider).",
  "Decision 29's rule cannot be reproduced from label files: it needs every decided tuning candidate's score and the expected root pairs, which the seed and the export do not carry. No rule here is decision 29's.",
  "A proposal file is written only when the edge is D18's accept level and the unit has at least 5 synthetic vetoes, 10 related and 10 unrelated fit labels, and a runtime given with --decider; every other edge is a diagnostic in the report.",
  "lowest-positive-above-veto (the lowest related fit score above every synthetic veto score) is a diagnostic of this dry run, not decision 29's rule; it never writes a proposal.",
  "Each label class is fitted alone (panel, synthetic, owner); unattributed export rows are counted only; profiles are fitted apart unless --pool.",
  "Panel roles as F3 (spec 5.2): the fit split is fitted; the eval split and the R_v9 sample are evaluated only; held-out fixture pairs are excluded.",
  "Weights are 1 (F3's population weights belong to F3's label selection); folds are F3's (seed 20261022, 5 folds), grouped by connected components of shared note ids and stratified by pool and stratum.",
  "rawScoreAuc is the AUC of the raw scores of the fit rows (in sample); cv holds the out-of-fold ECE, Brier and AUC.",
  "The pair score: with both directions stored, their aggregation by the decider's rule (the frozen entry's for a mapped runtime, else relationsConfig.decide.rule); with one direction stored, that direction's score (the generative decider judges an unordered pair once and the product reuses the verdict for the reverse direction); with none, the pair is not scored (noStoredDirection). Each unit counts its pairs scored from one and from two directions and its pairs with none.",
  "Attribution of an exported (owner) verdict: when the export's `before.deciderKey` names the relation's decider, the verdict joins only that key's decision; when it is null (a relation older than migration 0056), it joins every decision of the pair and is counted per unit as attributedByPairOnly; a named key with no decision of that key is excluded (decision_of_other_decider). Seed records carry the panel's label of the pair, not a verdict on a shown score, and the seed format holds no relation decider key, so they join by pair.",
  "A probability-scale decider (the generative, Hybrid route) is fitted, folded, read by D18 and routed as a log-odds one; its current bands are the product's uncalibrated pass (suggested at or above decide.uncalibratedPass.probability, never applied), not a frozen entry; it never gets a proposal file: reconcile reads log-odds only, and applying a probability edge is F7's.",
  "Routing is counted over the labelled pairs under the current bands and, for a proposal or a probability-scale edge with sufficient evidence (status probability-scale-routed, against probability-scale-diagnostic), under the candidate edge; the fit role's candidate routing is in sample; reconcile.ts --dry-run counts a clone's relations.",
  "Not produced here: the duplicate and topic-gate thresholds of the spec's wish list (the card names only this report)."
] as const;

export const edgeRules = {
  "d18-accept-level":
    "D18's accept level (p_suggest, else p_apply) on out-of-fold probabilities, as a score edge",
  "lowest-positive-above-veto":
    "the lowest related fit score above every synthetic veto score (a diagnostic, not decision 29's rule)"
} as const;
export type EdgeRule = keyof typeof edgeRules;

export const frozenRuleNote =
  "decision 29: the fixture tuning partition's edge with the most expected root pairs at 0 forbidden (F3, T58)";

export const uncalibratedPassNote =
  "the product's uncalibrated pass for a generative decider: suggested at or above relationsConfig.decide.uncalibratedPass.probability, never applied";

export const probabilityScaleNote =
  "no proposal: reconcile reads log-odds only; applying a probability edge is F7's";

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
  /**
   * How an exported verdict found its decisions: by the relation's decider key, or by the pair only
   * (a relation with no key, older than migration 0056); null for a seed record (a pair label).
   */
  attribution: "decider-key" | "pair-only" | null;
}

/**
 * The decisions an exported verdict may be fitted against: only its relation's decider's, when the
 * relation names one; every decision of the pair when it names none; null when the named decider
 * has no decision on the pair (the scores stored are another decider's).
 */
export function attributeVerdict(
  deciderKey: string | null,
  decisions: readonly LabelDecision[]
): { decisions: LabelDecision[]; attribution: "decider-key" | "pair-only" } | null {
  if (deciderKey === null) return { decisions: [...decisions], attribution: "pair-only" };
  const own = decisions.filter((decision) => decision.deciderKey === deciderKey);
  return own.length ? { decisions: own, attribution: "decider-key" } : null;
}

export interface TyperRow {
  profile: string;
  tier: "applied" | "suggested" | "withdrawn" | "unknown";
  related: boolean;
  storedType: string | null;
  panelType: string | null;
  panelDirection: string | null;
  typeMismatch: boolean;
  directionMismatch: boolean;
}

export interface Exclusion {
  profile: string;
  class: CountedClass;
  reason: string;
  count: number;
}

const codeUnitOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const pairKey = (pair: readonly [string, string]) =>
  pair[0] < pair[1] ? `${pair[0]}:${pair[1]}` : `${pair[1]}:${pair[0]}`;

/**
 * Turns the documents into label rows, one role each, and counts what is left out. Refuses two
 * documents of one kind for one profile, a held-out record the writer did not exclude, the same pair
 * of one class in two profiles, and an `--assume-owner` that names a profile with a seed or no export.
 */
export function assembleLabels(
  documents: readonly InputDocument[],
  options: { assumeOwner?: readonly string[] } = {}
): {
  rows: LabelRow[];
  typer: TyperRow[];
  excluded: Exclusion[];
  warnings: string[];
  /** Export profiles with no seed and no `--assume-owner`. */
  unattributedProfiles: string[];
  /** The owner's calibration-sample verdicts by cell, kept out of `rows` (never fitted). */
  ownerSamples: OwnerSampleCell[];
} {
  const seeds = new Map<string, SeedDocument>();
  const exports = new Map<string, LabelsDocument>();
  for (const input of documents) {
    const profile = input.document.profile;
    if (input.kind === "seed") {
      if (seeds.has(profile))
        throw new RefusedInput(`Two seed documents name the profile "${profile}": one per clone.`);
      seeds.set(profile, input.document);
    } else {
      if (exports.has(profile))
        throw new RefusedInput(
          `Two export documents name the profile "${profile}": one per clone.`
        );
      exports.set(profile, input.document);
    }
  }
  const assume = new Set(options.assumeOwner ?? []);
  for (const profile of assume) {
    if (seeds.has(profile))
      throw new RefusedInput(
        `--assume-owner ${profile}: that profile has a seed document; its unclaimed verdicts are the owner class already.`
      );
    if (!exports.has(profile))
      throw new RefusedInput(`--assume-owner ${profile}: no export document names that profile.`);
  }
  // Held-out pairs of every seed: an export row of such a pair is held out too.
  const heldOut = new Set<string>();
  for (const seed of seeds.values())
    for (const record of seed.labels)
      if (record.partition === "holdout") heldOut.add(pairKey(record.pair));

  const rows: LabelRow[] = [];
  const typer: TyperRow[] = [];
  const counts = new Map<string, Exclusion>();
  const samples = new Map<string, OwnerSampleCell>();
  const exclude = (profile: string, labelClass: CountedClass, reason: string) => {
    const key = `${profile}\u0000${labelClass}\u0000${reason}`;
    const row = counts.get(key) ?? { profile, class: labelClass, reason, count: 0 };
    row.count++;
    counts.set(key, row);
  };
  // One pair of one class belongs to one profile: a second profile refuses the run.
  const owners = new Map<string, string>();
  const claim = (labelClass: LabelClass, pair: [string, string], profile: string): boolean => {
    const key = `${labelClass}:${pairKey(pair)}`;
    const owner = owners.get(key);
    if (owner !== undefined && owner !== profile)
      throw new RefusedInput(
        `The ${labelClass} pair ${pairKey(pair)} is labelled in the profiles "${owner}" and "${profile}": a clone and its sibling, or two names for one base, would count it twice. Pass one document per base.`
      );
    if (owner === profile) return false;
    owners.set(key, profile);
    return true;
  };
  const warnings: string[] = [];
  const unattributedProfiles: string[] = [];
  const profiles = [...new Set([...seeds.keys(), ...exports.keys()])].sort(codeUnitOrder);
  for (const profile of profiles) {
    const seed = seeds.get(profile) ?? null;
    const exported = exports.get(profile) ?? null;
    // An export row joins the seed record of its relation, or the record standing on its pair.
    const seedByRelation = new Map<string, SeedRecord>();
    const seedStandingByPair = new Map<string, SeedRecord>();
    for (const record of seed?.labels ?? []) {
      if (record.relationId) seedByRelation.set(record.relationId, record);
      if (record.outcome === "applied") seedStandingByPair.set(pairKey(record.pair), record);
    }
    const exportOfSeed = new Map<SeedRecord, NoteRelationLabel>();
    const claimedExport = new Set<NoteRelationLabel>();
    for (const row of exported?.noteRelations ?? []) {
      const match =
        (row.relationId ? seedByRelation.get(row.relationId) : undefined) ??
        seedStandingByPair.get(pairKey(row.pair));
      if (!match) continue;
      claimedExport.add(row);
      if (!exportOfSeed.has(match)) exportOfSeed.set(match, row);
    }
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
      if (heldOut.has(pairKey(record.pair))) {
        exclude(profile, labelClass, "holdout_partition");
        continue;
      }
      const exportRow = exportOfSeed.get(record);
      if (exportRow && (exportRow.verdict === "kept") !== record.related) {
        exclude(profile, labelClass, "verdict_disagrees_with_export");
        continue;
      }
      if (!claim(labelClass, record.pair, profile)) {
        exclude(profile, labelClass, "duplicate_pair");
        continue;
      }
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
        decisions,
        attribution: null
      });
    }
    const attributed = seed !== null || assume.has(profile);
    const unclaimed = (exported?.noteRelations ?? []).filter((row) => !claimedExport.has(row));
    if (exported && !attributed) {
      unattributedProfiles.push(profile);
      if (unclaimed.length)
        warnings.push(
          `Profile "${profile}": an export with no seed document; its ${unclaimed.length} verdicts are unattributed (counted, never fitted). Pass the clone's seed document, or --assume-owner ${profile} if they are the owner's.`
        );
    }
    for (const row of unclaimed) {
      const labelClass: CountedClass = attributed ? "owner" : "unattributed";
      if (heldOut.has(pairKey(row.pair))) {
        exclude(profile, labelClass, "holdout_partition");
        continue;
      }
      if (labelClass === "unattributed") {
        exclude(profile, labelClass, "unattributed_export");
        continue;
      }
      // A calibration sample (CALSAMP) was listed below the pass by its own rule: reported apart.
      if (row.sample) {
        const cell = ownerSampleCell(row.sample);
        const key = `${profile}\u0000${cell}`;
        const held = samples.get(key) ?? { profile, cell, kept: 0, removed: 0 };
        held[row.verdict === "kept" ? "kept" : "removed"] += 1;
        samples.set(key, held);
        continue;
      }
      if (!claim("owner", row.pair, profile)) {
        exclude(profile, "owner", "duplicate_pair");
        continue;
      }
      if (row.decisions.length === 0) {
        exclude(profile, "owner", "no_decision");
        continue;
      }
      const joined = attributeVerdict(row.before.deciderKey, row.decisions);
      if (!joined) {
        exclude(profile, "owner", "decision_of_other_decider");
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
        decisions: joined.decisions,
        attribution: joined.attribution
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
  const ownerSamples = [...samples.values()].sort(
    (a, b) => codeUnitOrder(a.profile, b.profile) || codeUnitOrder(a.cell, b.cell)
  );
  return { rows, typer, excluded, warnings, unattributedProfiles, ownerSamples };
}

/** The owner's verdicts on calibration samples in one cell of one profile (CALSAMP). */
export interface OwnerSampleCell {
  profile: string;
  /** `owner-sample:<slice>`, the slice the sample was listed in (`unknown` when not recorded). */
  cell: string;
  kept: number;
  removed: number;
}

/** The cell of a calibration sample's verdict: the slice it was listed in. */
export function ownerSampleCell(sample: Readonly<Record<string, unknown>>): string {
  const slice = sample.listedSlice ?? sample.slice;
  return `owner-sample:${typeof slice === "number" && Number.isInteger(slice) ? slice : "unknown"}`;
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
    panelDirection: record.panel?.direction ?? null,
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
  pair: [string, string];
  score: number;
  /** How many stored directions the score came from. */
  directions?: 1 | 2;
  /** An exported verdict joined by the pair only (its relation has no decider key). */
  pairOnly?: boolean;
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
  negatives: number;
  blocks: RelationCalibrationBlock[];
  /** AUC of the raw scores of the fit rows (in sample, not out of fold). */
  rawScoreAuc: number | null;
  /** Fold groups: connected components of shared note ids. */
  grouping: { groups: number; largestGroup: number };
  /** Out-of-fold quality; null when the groups cannot fill the folds. */
  cv: { ece: number; brier: number; oofAuc: number | null } | null;
  cvUnavailable: string | null;
  /** D18's levels on the out-of-fold probabilities (reported; decision 29 sets no apply band). */
  d18: {
    pApply: number | null;
    pSuggest: number | null;
    acceptLevel: number | null;
    apply: BandMeasureOut | null;
    suggest: BandMeasureOut | null;
    bestPrecision: number | null;
    vetoes: number;
  } | null;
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

/** Connected components of rows that share a note id: the group of each row key (its smallest key). */
export function noteComponents(
  rows: ReadonlyArray<{ key: string; pair: readonly [string, string] }>
): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (node: string): string => {
    let root = node;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let current = node;
    while (parent.get(current) !== root) {
      const next = parent.get(current)!;
      parent.set(current, root);
      current = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    for (const node of [a, b]) if (!parent.has(node)) parent.set(node, node);
    const left = find(a),
      right = find(b);
    if (left !== right) parent.set(left < right ? right : left, left < right ? left : right);
  };
  for (const row of rows) union(`n:${row.pair[0]}`, `n:${row.pair[1]}`);
  const groupOfRoot = new Map<string, string>();
  for (const row of [...rows].sort((a, b) => codeUnitOrder(a.key, b.key))) {
    const root = find(`n:${row.pair[0]}`);
    if (!groupOfRoot.has(root)) groupOfRoot.set(root, row.key);
  }
  return new Map(rows.map((row) => [row.key, groupOfRoot.get(find(`n:${row.pair[0]}`))!]));
}

/**
 * F3's weighted isotonic fit (`fitIsotonic`, weights 1) on one class's fit labels, its out-of-fold
 * probabilities (`assignFolds` over note components + `crossValidatedProbabilities`) and D18's band
 * levels on them (`chooseBands`, with the veto scores as the forbidden pairs).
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
  const groupOf = noteComponents(rows);
  const sizes = new Map<string, number>();
  for (const group of groupOf.values()) sizes.set(group, (sizes.get(group) ?? 0) + 1);
  const grouping = { groups: sizes.size, largestGroup: Math.max(...sizes.values()) };
  const base = {
    labels: rows.length,
    positives,
    negatives: rows.length - positives,
    blocks,
    rawScoreAuc: areaUnderCurve(points),
    grouping
  };
  if (grouping.groups < recalSettings.foldCount)
    return {
      fitted: true,
      fit: {
        ...base,
        cv: null,
        cvUnavailable: `${grouping.groups} note groups cannot fill ${recalSettings.foldCount} folds`,
        d18: null
      }
    };
  const folds = assignFolds(rows.map((row) => ({ group: groupOf.get(row.key)!, cell: row.cell })));
  let oofValues: number[];
  try {
    oofValues = crossValidatedProbabilities(
      points.map((point, index) => ({ ...point, fold: folds.get(groupOf.get(rows[index]!.key)!)! }))
    );
  } catch (error) {
    return {
      fitted: true,
      fit: {
        ...base,
        cv: null,
        cvUnavailable: error instanceof Error ? error.message : "cross-validation failed",
        d18: null
      }
    };
  }
  const oof = points.map((point, index) => ({ ...point, probability: oofValues[index]! }));
  const bands = chooseBands({ oof, blocks, forbiddenBestScores: vetoScores });
  return {
    fitted: true,
    fit: {
      ...base,
      cv: {
        ece: expectedCalibrationError(oof).ece,
        brier: brierScore(oof),
        oofAuc: areaUnderCurve(
          oof.map((point) => ({ score: point.probability, positive: point.positive }))
        )
      },
      cvUnavailable: null,
      d18: {
        pApply: bands.pApply,
        pSuggest: bands.pSuggest,
        acceptLevel: bands.acceptLevel,
        apply: measureOut(bands.apply),
        suggest: measureOut(bands.suggest),
        bestPrecision: bands.scan.length
          ? Math.max(...bands.scan.map((row) => row.precision))
          : null,
        vetoes: vetoScores.length
      }
    }
  };
}

export interface EdgeEvidence {
  /** Synthetic veto scores of the unit, and the highest of them. */
  vetoes: number;
  vetoCeiling: number | null;
  vetoesAtOrAboveEdge: number;
  /** Related fit labels at or above the edge (in sample), and the fit's outcome counts. */
  positivesAtOrAboveEdge: number;
  /** Related fit labels above the veto ceiling (all related labels with no veto). */
  positivesAboveCeiling: number;
  fitPositives: number;
  fitNegatives: number;
}

/**
 * The candidate suggest edge (decision 29: no apply band): D18's accept level as a score (a level
 * met by the first block means every fitted score: the lowest one); else, with vetoes, the lowest
 * related fit score above every veto score (a diagnostic). With the counts that decided it.
 */
export function proposeEdge(input: {
  fit: ClassFit;
  fitRows: ReadonlyArray<{ score: number; related: boolean }>;
  vetoScores: readonly number[];
}): { edge: number; rule: EdgeRule; evidence: EdgeEvidence } | null {
  const { fit, fitRows, vetoScores } = input;
  const ceiling = vetoScores.length ? Math.max(...vetoScores) : null;
  const evidence = (edge: number): EdgeEvidence => ({
    vetoes: vetoScores.length,
    vetoCeiling: ceiling,
    vetoesAtOrAboveEdge: vetoScores.filter((score) => score >= edge).length,
    positivesAtOrAboveEdge: fitRows.filter((row) => row.related && row.score >= edge).length,
    positivesAboveCeiling: fitRows.filter(
      (row) => row.related && (ceiling === null || row.score > ceiling)
    ).length,
    fitPositives: fitRows.filter((row) => row.related).length,
    fitNegatives: fitRows.filter((row) => !row.related).length
  });
  if (fit.d18 && fit.d18.acceptLevel !== null) {
    const level = scoreAtLevel(fit.blocks, fit.d18.acceptLevel);
    if (level !== null) {
      const edge = level === Number.NEGATIVE_INFINITY ? fit.blocks[0]!.fromScore : level;
      return { edge, rule: "d18-accept-level", evidence: evidence(edge) };
    }
  }
  if (ceiling !== null) {
    const above = fitRows.filter((row) => row.related && row.score > ceiling);
    if (above.length) {
      const edge = Math.min(...above.map((row) => row.score));
      return { edge, rule: "lowest-positive-above-veto", evidence: evidence(edge) };
    }
  }
  return null;
}

/** Why a candidate edge is NOT written as a proposal file; empty: it is. */
export function proposalBlockers(input: {
  rule: EdgeRule;
  evidence: EdgeEvidence;
  runtime: Runtime | null;
  scoreScale: "probability" | "log_odds";
}): string[] {
  const minimums = recalSettings.proposalMinimums;
  const reasons: string[] = [];
  if (input.rule !== "d18-accept-level")
    reasons.push(`the edge comes from ${input.rule}, a diagnostic`);
  if (input.evidence.vetoes < minimums.vetoes)
    reasons.push(`${input.evidence.vetoes} synthetic vetoes (at least ${minimums.vetoes})`);
  if (input.evidence.fitPositives < minimums.positives)
    reasons.push(
      `${input.evidence.fitPositives} related fit labels (at least ${minimums.positives})`
    );
  if (input.evidence.fitNegatives < minimums.negatives)
    reasons.push(
      `${input.evidence.fitNegatives} unrelated fit labels (at least ${minimums.negatives})`
    );
  if (input.scoreScale !== "log_odds") reasons.push(probabilityScaleNote);
  else if (input.runtime === null)
    reasons.push("no runtime for this decider key (pass --decider <key>=mlx|gguf)");
  return reasons;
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
  /** Under the bands the product applies today (frozen entry or uncalibrated pass). */
  current: RoutingSide | null;
  /** Under the candidate edge: a proposal's, or a probability-scale edge with sufficient evidence. */
  candidate: RoutingSide | null;
  /** `current band -> candidate band` counts (`none` for no band); empty without both sides. */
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

/** Where labelled pairs land under the current bands and under the candidate edge, and how they move. */
export function routing(
  rows: ReadonlyArray<{ score: number; related: boolean }>,
  current: Bands | null,
  candidate: Bands | null
): Routing {
  const transitions: Record<string, number> = {};
  if (current && candidate)
    for (const row of rows) {
      const key = `${bandOfScore(row.score, current) ?? "none"}->${bandOfScore(row.score, candidate) ?? "none"}`;
      transitions[key] = (transitions[key] ?? 0) + 1;
    }
  return {
    total: rows.length,
    related: rows.filter((row) => row.related).length,
    current: current ? routingSide(rows, current) : null,
    candidate: candidate ? routingSide(rows, candidate) : null,
    transitions: Object.fromEntries(
      Object.entries(transitions).sort(([a], [b]) => codeUnitOrder(a, b))
    )
  };
}

// --- Typer ----------------------------------------------------------------------------------------

export interface TyperTier {
  tier: TyperRow["tier"];
  /** Panel Keeps of relations that carry a stored type. */
  keeps: number;
  /** Of `keeps`: the panel type equals the stored type. */
  typeAgrees: number;
  /** Of `keeps`: the panel gave no type (left out of the precision). */
  panelTypeMissing: number;
  /** typeAgrees / (keeps - panelTypeMissing). */
  precision: number | null;
  /** Of `keeps`: those with a panel direction, and of them the ones whose shown direction agrees. */
  keepsWithPanelDirection: number;
  directionAgrees: number;
  /** Panel Removes of typed relations: they say nothing about the type (reported apart). */
  removed: number;
}

/** Typer precision on Keeps, by the tier the relation had before the verdict (`priorState`). */
export function typerPrecision(rows: readonly TyperRow[]): TyperTier[] {
  const tiers: TyperRow["tier"][] = ["applied", "suggested", "withdrawn", "unknown"];
  return tiers.flatMap((tier) => {
    const own = rows.filter((row) => row.tier === tier && row.storedType !== null);
    if (own.length === 0) return [];
    const keeps = own.filter((row) => row.related);
    const panelTypeMissing = keeps.filter((row) => row.panelType === null).length;
    const typeAgrees = keeps.filter((row) => row.panelType !== null && !row.typeMismatch).length;
    const withDirection = keeps.filter((row) => row.panelDirection !== null);
    return [
      {
        tier,
        keeps: keeps.length,
        typeAgrees,
        panelTypeMissing,
        precision: share(typeAgrees, keeps.length - panelTypeMissing),
        keepsWithPanelDirection: withDirection.length,
        directionAgrees: withDirection.filter((row) => !row.directionMismatch).length,
        removed: own.length - keeps.length
      }
    ];
  });
}

// --- The run --------------------------------------------------------------------------------------

export interface DeciderReport {
  deciderKey: string;
  scoreScale: "probability" | "log_odds";
  runtime: Runtime | null;
  rule: RelationAggregationRule;
  /** The profiles this unit fits on: one, unless `--pool`. */
  profiles: string[];
  pooled: boolean;
  labelsByProfile: Array<{ profile: string; fit: number; evaluation: number; veto: number }>;
  /** This unit's labelled decisions of this decider key with NO stored direction (not scored). */
  noStoredDirection: number;
  /** This unit's scored rows: from one stored direction (that score) and from two (the rule). */
  scoredFrom: { oneDirection: number; twoDirections: number };
  /** This unit's scored owner verdicts joined by the pair only (their relation has no decider key). */
  attributedByPairOnly: number;
  /** The bands the product applies to this decider today (a frozen entry or the uncalibrated pass). */
  current: CurrentBands | null;
  fits: Record<LabelClass, ClassFitResult>;
  veto: { labels: number; maxScore: number | null };
  /**
   * The candidate edge with its evidence: a log-odds `proposal` or `diagnostic`; a probability-scale
   * edge is `probability-scale-routed` (evidence sufficient: routed beside the current bands, still
   * no proposal) or `probability-scale-diagnostic` (evidence short: not routed).
   */
  candidate: {
    fitClass: LabelClass;
    edge: number;
    edgeRule: EdgeRule;
    evidence: EdgeEvidence;
    status: "proposal" | "diagnostic" | "probability-scale-routed" | "probability-scale-diagnostic";
  } | null;
  /** Set only when a proposal file is written for this unit. */
  proposed: {
    fitClass: LabelClass;
    edge: number;
    edgeRule: "d18-accept-level";
    applyFrom: null;
    blocks: RelationCalibrationBlock[];
  } | null;
  /** Why there is no proposal file for this unit. */
  noProposal: string | null;
  /** Routing by class and role (evaluation first); the fit role's candidate side is in sample. */
  routing: Array<{ class: LabelClass; role: Role; inSample: boolean; routing: Routing }>;
}

/** The bands the product applies to a decider today. */
export interface CurrentBands {
  kind: "frozen-entry" | "uncalibrated-pass";
  applyFrom: number | null;
  suggestFrom: number | null;
  /** The frozen entry's isotonic map; empty for the uncalibrated pass. */
  blocks: RelationCalibrationBlock[];
  rule: string;
}

/**
 * The product's current bands: a local ranker's frozen entry (for a mapped runtime), or, for a
 * probability-scale (generative) decider, the uncalibrated pass: suggested at or above it, never
 * applied (`relation-matcher.ts` `decideGeneratively`, `relations-config.ts` decide.uncalibratedPass).
 */
export function currentBandsOf(
  scoreScale: "probability" | "log_odds",
  frozen: Extract<RelationCalibrationEntry, { kind: "isotonic" }> | null
): CurrentBands | null {
  if (scoreScale === "probability")
    return {
      kind: "uncalibrated-pass",
      applyFrom: null,
      suggestFrom: relationsConfig.decide.uncalibratedPass.probability,
      blocks: [],
      rule: uncalibratedPassNote
    };
  if (!frozen) return null;
  const bands = bandThresholds(frozen);
  return {
    kind: "frozen-entry",
    applyFrom: bands.apply,
    suggestFrom: bands.suggest,
    blocks: frozen.blocks,
    rule: frozenRuleNote
  };
}

/**
 * A pair's score from one decision: both stored directions aggregate by the rule; one stored
 * direction is the pair's score (the generative decider judges an unordered pair once and reuses
 * the verdict for the reverse direction, `relation-matcher.ts` `decideGeneratively`); none: null.
 */
export function pairScore(
  decision: Pick<LabelDecision, "scoreLoHi" | "scoreHiLo">,
  rule: RelationAggregationRule
): { score: number; directions: 1 | 2 } | null {
  const finite = (value: number | null) =>
    value !== null && Number.isFinite(value) ? value : null;
  const loHi = finite(decision.scoreLoHi);
  const hiLo = finite(decision.scoreHiLo);
  if (loHi !== null && hiLo !== null)
    return { score: aggregateDirections(loHi, hiLo, rule), directions: 2 };
  if (loHi !== null) return { score: loHi, directions: 1 };
  if (hiLo !== null) return { score: hiLo, directions: 1 };
  return null;
}

export interface FitClassAttestation {
  fitClass: "panel" | "owner";
  /** Profiles whose export verdicts the person declared the owner's (`--assume-owner`). */
  assumedOwnerProfiles: string[];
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
    pool: boolean;
    minBlock: number;
    minFitLabels: number;
    proposalMinimums: typeof recalSettings.proposalMinimums;
    bandBars: typeof bandBars;
    foldSeed: number;
    foldCount: number;
    foldGrouping: string;
    /** The --decider runtimes in use: log-odds keys only. */
    deciderRuntimes: Record<string, Runtime>;
    /** --decider entries that were not used (a probability-only key), with the warning given. */
    ignoredDeciderRuntimes: Array<{ deciderKey: string; runtime: Runtime; warning: string }>;
  };
  fitClassAttested: FitClassAttestation;
  labels: Array<{
    profile: string;
    class: LabelClass;
    role: Role;
    labels: number;
    related: number;
  }>;
  excluded: Exclusion[];
  /**
   * The owner's verdicts on calibration samples (CALSAMP), by profile and `owner-sample:<slice>`
   * cell: reported apart and never fitted (F6's fit reads the pairs the pipeline suggested).
   */
  ownerSamples: OwnerSampleCell[];
  /** The exports' own `gaps` and `excluded`, as they wrote them. */
  exportNotes: Array<{
    profile: string;
    gaps: string[];
    excluded: Array<{ source: string; reason: string; count: number }>;
  }>;
  warnings: string[];
  deciders: DeciderReport[];
  typer: { all: TyperTier[]; byProfile: Array<{ profile: string; tiers: TyperTier[] }> };
  proposals: Array<{
    profile: string;
    file: string | null;
    deciders: Array<{ runtime: Runtime; deciderKey: string; edge: number; pooled: boolean }>;
    reason: string | null;
  }>;
  reconcile: Array<
    | {
        profile: string;
        runtime: Runtime;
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
    | { profile: string; runtime: Runtime; pending: true }
  >;
}

export interface ProposalFile {
  format: typeof proposalFormat;
  version: 1;
  task: typeof recalTask;
  computedAt: string;
  profile: string;
  reported: string;
  fitClassAttested: FitClassAttestation;
  inputs: Record<string, string>;
  deciders: Array<{
    runtime: Runtime;
    deciderKey: string;
    scoreScale: "log_odds";
    fitClass: LabelClass;
    pooled: boolean;
    /** With `--pool`: every profile the fit read, and its fit labels. */
    pooledProfiles: string[];
    labelsByProfile: Array<{ profile: string; fit: number }>;
    identity: LocalRelationCalibrationIdentity;
    blocks: RelationCalibrationBlock[];
    threshold: { edge: number; basis: string; rule: "d18-accept-level"; evidence: EdgeEvidence };
    fitLabels: { labels: number; positives: number; negatives: number };
  }>;
}

export interface RecalInput {
  documents: readonly InputDocument[];
  /** deciderKey -> runtime; a log-odds key with no entry gets no proposal. */
  deciderRuntimes?: Readonly<Record<string, Runtime>>;
  fitClass?: "panel" | "owner";
  /** Fit one unit over every profile of a decider key (default: one unit per profile). */
  pool?: boolean;
  /** Export profiles with no seed whose verdicts the person declares the owner's. */
  assumeOwner?: readonly string[];
  /** profile -> reconcile.ts --json outputs of the dry run on that clone's UNSEEDED sibling. */
  reconcile?: Readonly<Record<string, readonly ReconcileJson[]>>;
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

export const proposalFileName = (profile: string) =>
  `proposal-${profile.replace(/[^A-Za-z0-9._-]+/gu, "-")}.json`;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const sep = "\u0000";

/** The whole dry run, pure: the report and the proposal files (not yet written). */
export function buildRecalibration(input: RecalInput): {
  report: RecalReport;
  proposals: Array<{ profile: string; fileName: string; proposal: ProposalFile }>;
} {
  const fitClassName = input.fitClass ?? "panel";
  const pool = input.pool === true;
  const assembled = assembleLabels(input.documents, { assumeOwner: input.assumeOwner ?? [] });
  if (fitClassName === "owner" && assembled.unattributedProfiles.length)
    throw new RefusedInput(
      `--fit-class owner: the exports of ${assembled.unattributedProfiles.map((p) => `"${p}"`).join(", ")} have no seed document, so who decided their verdicts is unknown. Pass their seeds, or --assume-owner <profile> for each.`
    );
  const attestation: FitClassAttestation = {
    fitClass: fitClassName,
    assumedOwnerProfiles: [...(input.assumeOwner ?? [])].sort(codeUnitOrder)
  };
  const { rows } = assembled;
  const profiles = [...new Set(input.documents.map((doc) => doc.document.profile))].sort(
    codeUnitOrder
  );
  const fileNames = new Map<string, string>();
  for (const profile of profiles) {
    const name = proposalFileName(profile);
    const other = fileNames.get(name);
    if (other !== undefined)
      throw new RefusedInput(
        `The profiles "${other}" and "${profile}" map to one proposal file, ${name}: rename one.`
      );
    fileNames.set(name, profile);
  }
  // Decider groups: every (key, scale) a row carries.
  const groups = new Map<string, { deciderKey: string; scoreScale: "probability" | "log_odds" }>();
  for (const row of rows)
    for (const decision of row.decisions)
      groups.set(`${decision.deciderKey}${sep}${decision.scoreScale}`, {
        deciderKey: decision.deciderKey,
        scoreScale: decision.scoreScale
      });
  const runtimes: Record<string, Runtime> = { ...(input.deciderRuntimes ?? {}) };
  const warnings = [...assembled.warnings];
  const ignoredDeciderRuntimes: RecalReport["settings"]["ignoredDeciderRuntimes"] = [];
  for (const [key, runtime] of Object.entries(runtimes).sort(([a], [b]) => codeUnitOrder(a, b))) {
    const matches = [...groups.values()].filter((candidate) => candidate.deciderKey === key);
    if (matches.length === 0)
      warnings.push(`--decider ${key}=${runtime} matches no decision in the label documents.`);
    else if (!matches.some((group) => group.scoreScale === "log_odds")) {
      // A probability-scale decider needs no runtime: the flag is ignored, never a refusal, and
      // the settings do not echo it as a runtime in use.
      const warning = `--decider ${key}=${runtime} is ignored: that decider stores probabilities and needs no runtime.`;
      warnings.push(warning);
      ignoredDeciderRuntimes.push({ deciderKey: key, runtime, warning });
      delete runtimes[key];
    }
  }

  const deciders: DeciderReport[] = [];
  const sortedGroups = [...groups.values()].sort(
    (a, b) => codeUnitOrder(a.deciderKey, b.deciderKey) || codeUnitOrder(a.scoreScale, b.scoreScale)
  );
  for (const group of sortedGroups) {
    const runtime = group.scoreScale === "log_odds" ? (runtimes[group.deciderKey] ?? null) : null;
    const frozen = runtime ? frozenOf(runtime) : null;
    const rule = frozen?.identity.rule ?? relationsConfig.decide.rule;
    const current = currentBandsOf(group.scoreScale, frozen);
    /** Profiles of the labelled decisions with no stored direction, one entry each. */
    const unscoredProfiles: string[] = [];
    const scored: ScoredRow[] = [];
    for (const row of rows) {
      const decision = row.decisions.find(
        (candidate) =>
          candidate.deciderKey === group.deciderKey && candidate.scoreScale === group.scoreScale
      );
      if (!decision) continue;
      const pair = pairScore(decision, rule);
      if (!pair) {
        unscoredProfiles.push(row.profile);
        continue;
      }
      scored.push({
        key: row.key,
        profile: row.profile,
        class: row.class,
        role: row.role,
        related: row.related,
        cell: row.cell,
        pair: row.pair,
        score: pair.score,
        directions: pair.directions,
        ...(row.attribution === "pair-only" ? { pairOnly: true } : {})
      });
    }
    const groupProfiles = [
      ...new Set([...scored.map((row) => row.profile), ...unscoredProfiles])
    ].sort(codeUnitOrder);
    const units = pool ? [groupProfiles] : groupProfiles.map((profile) => [profile]);
    for (const unitProfiles of units) {
      const unitRows = scored.filter((row) => unitProfiles.includes(row.profile));
      deciders.push(
        decideUnit({
          group,
          runtime,
          current,
          rule,
          unitProfiles,
          pooled: pool,
          rows: unitRows,
          noStoredDirection: unscoredProfiles.filter((profile) => unitProfiles.includes(profile))
            .length,
          fitClassName
        })
      );
    }
  }

  const labelSetSha256 = (unitProfiles: readonly string[]) =>
    sha256(
      rows
        .filter(
          (row) =>
            row.class === fitClassName && row.role === "fit" && unitProfiles.includes(row.profile)
        )
        .map((row) => `${row.key}:${row.related ? 1 : 0}`)
        .join("\n")
    );
  const computedAt = input.now.toISOString();
  const proposals: Array<{ profile: string; fileName: string; proposal: ProposalFile }> = [];
  const proposalRows: RecalReport["proposals"] = [];
  for (const profile of profiles) {
    const byRuntime = new Map<Runtime, DeciderReport>();
    for (const decider of deciders) {
      if (!decider.proposed || !decider.runtime || !decider.profiles.includes(profile)) continue;
      const own = (unit: DeciderReport) =>
        unit.labelsByProfile.find((row) => row.profile === profile)?.fit ?? 0;
      const current = byRuntime.get(decider.runtime);
      // One decider per runtime (reconcile reads the first): the one with the most fit labels here.
      if (!current || own(decider) > own(current)) byRuntime.set(decider.runtime, decider);
    }
    if (byRuntime.size === 0) {
      proposalRows.push({
        profile,
        file: null,
        deciders: [],
        reason: "no unit of this clone meets the proposal conditions (see deciders[].noProposal)"
      });
      continue;
    }
    const entries = [...byRuntime.entries()].sort(([a], [b]) => codeUnitOrder(a, b));
    const unitProfiles = [...new Set(entries.flatMap(([, decider]) => decider.profiles))].sort(
      codeUnitOrder
    );
    const inputHashes: Record<string, string> = {
      labelSetSha256: labelSetSha256(unitProfiles),
      recal: recalSchemaId
    };
    for (const doc of [...input.documents].sort(
      (a, b) =>
        codeUnitOrder(a.document.profile, b.document.profile) || codeUnitOrder(a.kind, b.kind)
    ))
      if (unitProfiles.includes(doc.document.profile))
        inputHashes[`${doc.kind}:${doc.document.profile}`] = doc.sha256;
    const proposal: ProposalFile = {
      format: proposalFormat,
      version: 1,
      task: recalTask,
      computedAt,
      profile,
      reported: reportedNote,
      fitClassAttested: {
        fitClass: attestation.fitClass,
        assumedOwnerProfiles: attestation.assumedOwnerProfiles.filter((p) =>
          unitProfiles.includes(p)
        )
      },
      inputs: inputHashes,
      deciders: entries.map(([runtime, decider]) => {
        const proposed = decider.proposed!;
        const fit = decider.fits[proposed.fitClass];
        const evidence = decider.candidate!.evidence;
        return {
          runtime,
          deciderKey: decider.deciderKey,
          scoreScale: "log_odds" as const,
          fitClass: proposed.fitClass,
          pooled: decider.pooled,
          pooledProfiles: decider.pooled ? decider.profiles : [],
          labelsByProfile: decider.pooled
            ? decider.labelsByProfile.map((row) => ({ profile: row.profile, fit: row.fit }))
            : [],
          identity: frozenOf(runtime).identity as LocalRelationCalibrationIdentity,
          blocks: proposed.blocks,
          threshold: {
            edge: proposed.edge,
            basis: `T227 dry run (reported only): D18's accept level on the ${proposed.fitClass} class${decider.pooled ? ", pooled" : ""}; not decision 29's rule; no apply band`,
            rule: proposed.edgeRule,
            evidence
          },
          fitLabels: fit.fitted
            ? { labels: fit.fit.labels, positives: fit.fit.positives, negatives: fit.fit.negatives }
            : {
                labels: fit.labels,
                positives: fit.positives,
                negatives: fit.labels - fit.positives
              }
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
        pooled: decider.pooled
      })),
      reason: null
    });
  }

  for (const profile of Object.keys(input.reconcile ?? {}))
    if (!proposals.some((entry) => entry.profile === profile))
      throw new RefusedInput(`--reconcile names "${profile}", which has no proposal file.`);
  const reconcile: RecalReport["reconcile"] = proposals.flatMap(({ profile, proposal }) => {
    const outputs = [...(input.reconcile?.[profile] ?? [])];
    const matched = new Map<Runtime, ReconcileJson>();
    for (const json of outputs) {
      const decider = proposal.deciders.find(
        (candidate) =>
          json.plan.calibration.applyFrom === null &&
          candidate.threshold.edge === json.plan.calibration.suggestFrom
      );
      if (!decider || matched.has(decider.runtime))
        throw new RefusedInput(
          `A reconcile output for "${profile}" was not made with this run's proposal (its suggest edge is ${json.plan.calibration.suggestFrom}).`
        );
      matched.set(decider.runtime, json);
    }
    return proposal.deciders.map((decider) => {
      const json = matched.get(decider.runtime);
      if (!json) return { profile, runtime: decider.runtime, pending: true as const };
      const plan = json.plan;
      return {
        profile,
        runtime: decider.runtime,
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
  });

  const labelCounts = new Map<string, RecalReport["labels"][number]>();
  for (const row of rows) {
    const key = `${row.profile}${sep}${row.class}${sep}${row.role}`;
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
      pool,
      minBlock: recalSettings.minBlock,
      minFitLabels: recalSettings.minFitLabels,
      proposalMinimums: recalSettings.proposalMinimums,
      bandBars: recalSettings.bandBars,
      foldSeed: recalSettings.foldSeed,
      foldCount: recalSettings.foldCount,
      foldGrouping: recalSettings.foldGrouping,
      deciderRuntimes: Object.fromEntries(
        Object.entries(runtimes).sort(([a], [b]) => codeUnitOrder(a, b))
      ),
      ignoredDeciderRuntimes
    },
    fitClassAttested: attestation,
    labels: [...labelCounts.values()].sort(
      (a, b) =>
        codeUnitOrder(a.profile, b.profile) ||
        codeUnitOrder(a.class, b.class) ||
        codeUnitOrder(a.role, b.role)
    ),
    excluded: assembled.excluded,
    ownerSamples: assembled.ownerSamples,
    exportNotes: input.documents
      .flatMap((doc) =>
        doc.kind === "export"
          ? [
              {
                profile: doc.document.profile,
                gaps: [...doc.document.gaps].sort(codeUnitOrder),
                excluded: [...doc.document.excluded].sort(
                  (a, b) => codeUnitOrder(a.source, b.source) || codeUnitOrder(a.reason, b.reason)
                )
              }
            ]
          : []
      )
      .sort((a, b) => codeUnitOrder(a.profile, b.profile)),
    warnings,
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

/** One fit unit (a decider key and scale over one profile, or every profile with `--pool`). */
function decideUnit(input: {
  group: { deciderKey: string; scoreScale: "probability" | "log_odds" };
  runtime: Runtime | null;
  current: CurrentBands | null;
  rule: RelationAggregationRule;
  unitProfiles: string[];
  pooled: boolean;
  rows: ScoredRow[];
  noStoredDirection: number;
  fitClassName: LabelClass;
}): DeciderReport {
  const { rows, fitClassName, runtime, current, group } = input;
  const vetoScores = rows.filter((row) => row.role === "veto").map((row) => row.score);
  const fitRowsOf = (labelClass: LabelClass) =>
    rows.filter((row) => row.class === labelClass && row.role === "fit");
  const fits = Object.fromEntries(
    labelClasses.map((labelClass) => [
      labelClass,
      labelClass === "synthetic"
        ? fitClass(
            rows.filter((row) => row.class === "synthetic"),
            []
          )
        : fitClass(fitRowsOf(labelClass), vetoScores)
    ])
  ) as Record<LabelClass, ClassFitResult>;
  const chosen = fits[fitClassName];
  let candidate: DeciderReport["candidate"] = null;
  let proposed: DeciderReport["proposed"] = null;
  let noProposal: string | null = null;
  /** A probability-scale edge with sufficient evidence is routed beside the current bands. */
  let routedEdge: number | null = null;
  const probabilityScale = group.scoreScale === "probability";
  // One text family for a probability unit in every path: the log-odds note first, then why.
  const whyNot = (reason: string) =>
    probabilityScale ? `${probabilityScaleNote}; ${reason}` : reason;
  if (!chosen.fitted)
    noProposal = whyNot(`the ${fitClassName} class is not fitted (${chosen.reason})`);
  else {
    const edge = proposeEdge({ fit: chosen.fit, fitRows: fitRowsOf(fitClassName), vetoScores });
    if (!edge)
      noProposal = whyNot(
        chosen.fit.d18
          ? "D18 finds no level and there is no veto to read a diagnostic edge from"
          : `no out-of-fold estimate (${chosen.fit.cvUnavailable}) and no veto`
      );
    else {
      const blockers = proposalBlockers({
        rule: edge.rule,
        evidence: edge.evidence,
        runtime,
        scoreScale: group.scoreScale
      });
      const evidenceBlockers = blockers.filter((reason) => reason !== probabilityScaleNote);
      candidate = {
        fitClass: fitClassName,
        edge: edge.edge,
        edgeRule: edge.rule,
        evidence: edge.evidence,
        status: probabilityScale
          ? evidenceBlockers.length
            ? "probability-scale-diagnostic"
            : "probability-scale-routed"
          : blockers.length
            ? "diagnostic"
            : "proposal"
      };
      if (probabilityScale)
        noProposal = evidenceBlockers.length
          ? whyNot(`the edge is also a diagnostic: ${evidenceBlockers.join("; ")}`)
          : probabilityScaleNote;
      else if (blockers.length) noProposal = `a diagnostic, not a proposal: ${blockers.join("; ")}`;
      else
        proposed = {
          fitClass: fitClassName,
          edge: edge.edge,
          edgeRule: "d18-accept-level",
          applyFrom: null,
          blocks: chosen.fit.blocks
        };
      if (blockers.length === 0 || (probabilityScale && evidenceBlockers.length === 0))
        routedEdge = edge.edge;
    }
  }
  const routes: DeciderReport["routing"] = [];
  const candidateBands: Bands | null =
    routedEdge === null ? null : { applyFrom: null, suggestFrom: routedEdge };
  const currentRoute: Bands | null = current
    ? { applyFrom: current.applyFrom, suggestFrom: current.suggestFrom }
    : null;
  if (candidateBands || currentRoute)
    for (const role of ["evaluation", "fit", "veto"] as const)
      for (const labelClass of labelClasses) {
        const own = rows.filter((row) => row.class === labelClass && row.role === role);
        if (own.length)
          routes.push({
            class: labelClass,
            role,
            inSample: role === "fit" && labelClass === fitClassName && candidateBands !== null,
            routing: routing(own, currentRoute, candidateBands)
          });
      }
  return {
    deciderKey: group.deciderKey,
    scoreScale: group.scoreScale,
    runtime,
    rule: input.rule,
    profiles: input.unitProfiles,
    pooled: input.pooled,
    labelsByProfile: input.unitProfiles.map((profile) => {
      const own = rows.filter((row) => row.profile === profile);
      return {
        profile,
        fit: own.filter((row) => row.role === "fit" && row.class === fitClassName).length,
        evaluation: own.filter((row) => row.role === "evaluation").length,
        veto: own.filter((row) => row.role === "veto").length
      };
    }),
    noStoredDirection: input.noStoredDirection,
    scoredFrom: {
      oneDirection: rows.filter((row) => row.directions === 1).length,
      twoDirections: rows.filter((row) => row.directions === 2).length
    },
    attributedByPairOnly: rows.filter((row) => row.pairOnly === true).length,
    current,
    fits,
    veto: {
      labels: vetoScores.length,
      maxScore: vetoScores.length ? Math.max(...vetoScores) : null
    },
    candidate,
    proposed,
    noProposal,
    routing: routes
  };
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
  for (const note of report.exportNotes)
    if (note.gaps.length)
      lines.push(`[recal] export ${note.profile} gaps: ${note.gaps.join(", ")}`);
  for (const warning of report.warnings) lines.push(`[recal] warning: ${warning}`);
  for (const decider of report.deciders) {
    const id = `${decider.deciderKey} ${decider.scoreScale} ${decider.runtime ?? "no runtime"} [${decider.profiles.join("+")}${decider.pooled ? ", pooled" : ""}]`;
    const fit = decider.fits[report.settings.fitClass];
    lines.push(
      fit.fitted
        ? `[recal] decider ${id}: ${report.settings.fitClass} fit ${fit.fit.labels} labels (${fit.fit.positives} related), ${fit.fit.blocks.length} blocks, ${fit.fit.grouping.groups} note groups; out-of-fold ${fit.fit.cv ? `AUC ${num(fit.fit.cv.oofAuc)}, ECE ${num(fit.fit.cv.ece)}` : `none (${fit.fit.cvUnavailable})`}; raw-score AUC ${num(fit.fit.rawScoreAuc)}; D18 p_suggest ${num(fit.fit.d18?.pSuggest)}, p_apply ${num(fit.fit.d18?.pApply)}`
        : `[recal] decider ${id}: ${report.settings.fitClass} not fitted (${fit.reason}, ${fit.labels} labels)`
    );
    lines.push(
      `[recal]   scored from one direction ${decider.scoredFrom.oneDirection}, from two ${decider.scoredFrom.twoDirections}; no stored direction ${decider.noStoredDirection}; owner verdicts joined by pair only ${decider.attributedByPairOnly}`
    );
    if (decider.candidate)
      lines.push(
        `[recal]   ${decider.candidate.status} edge ${num(decider.candidate.edge, 4)} (${decider.candidate.edgeRule}; ${decider.candidate.evidence.vetoes} vetoes, ${decider.candidate.evidence.positivesAtOrAboveEdge} related at or above); current ${num(decider.current?.suggestFrom ?? null, 4)} (${decider.current?.kind ?? "none"}, another rule)`
      );
    if (decider.noProposal)
      lines.push(
        `[recal]   ${decider.noProposal.startsWith("no proposal:") ? "" : "no proposal: "}${decider.noProposal}`
      );
    for (const route of decider.routing)
      lines.push(
        `[recal]   ${route.class}/${route.role}${route.inSample ? " (in sample)" : ""} n=${route.routing.total}: Inbox share current ${num(route.routing.current?.inboxShare ?? null)} -> candidate ${num(route.routing.candidate?.inboxShare ?? null)}; shown precision ${num(route.routing.current?.shownPrecision ?? null)} -> ${num(route.routing.candidate?.shownPrecision ?? null)}`
      );
  }
  for (const tier of report.typer.all)
    lines.push(
      `[recal] typer ${tier.tier}: ${tier.typeAgrees}/${tier.keeps - tier.panelTypeMissing} Keeps (precision ${num(tier.precision)}); ${tier.removed} Removes`
    );
  for (const row of report.proposals)
    lines.push(
      row.file
        ? `[recal] proposal ${row.profile}: ${row.file} (${row.deciders.map((d) => `${d.runtime} edge ${num(d.edge, 4)}${d.pooled ? " pooled" : ""}`).join(", ")})`
        : `[recal] proposal ${row.profile}: none (${row.reason})`
    );
  for (const row of report.reconcile)
    lines.push(
      row.pending
        ? `[recal] reconcile ${row.profile} ${row.runtime}: pending`
        : `[recal] reconcile ${row.profile} ${row.runtime}: considered ${row.considered}, ${Object.entries(
            row.byKind
          )
            .map(([k, v]) => `${k} ${v}`)
            .join(", ")}, entering suggest ${row.entering.suggest}`
    );
  return lines;
}

// --- CLI ------------------------------------------------------------------------------------------

export const recalUsage = `Usage: npm run recal:dry-run -- --seed <seed.json> --decider <key>=mlx|gguf [options]

  --seed <file>             A memora-labels-seed/v1 document (T226), one per clone; repeatable.
  --labels <file>           A memora-labels/v1 export (T225), one per clone; repeatable. Its verdicts
                            join the clone's seed records; the rest are the owner class when the
                            profile's seed is given, else unattributed (counted, never fitted).
  --decider <key>=<rt>      The local runtime (mlx or gguf) of a log-odds decider key; repeatable.
                            A key with no runtime gets no proposal (nothing is assumed).
  --pool                    Fit each decider key over every profile at once (default: per profile);
                            a pooled proposal lists its profiles.
  --fit-class <name>        The class the proposal is fitted on: panel (default, F6) or owner (F7).
  --assume-owner <profile>  Declare the verdicts of an export with no seed the owner's; repeatable;
                            recorded in the report and the proposal.
  --reconcile <p>=<file>    reconcile.ts --dry-run --json output for profile <p>'s proposal (one per
                            runtime), run on an UNSEEDED sibling clone; repeatable.
  --out-dir <dir>           Where report.json and proposal-<profile>.json go
                            (default .cache/f6/recal/<UTC time>/).
  --force                   Overwrite an existing report or proposal in --out-dir.
  --commit <sha>            The commit of the run (default: git rev-parse HEAD).
  --help                    Show this text.

Reads files only, opens no database and changes nothing in the product (reported, decision 29).
A proposal file is written only when D18's level decides the edge with enough labels and vetoes.`;

export interface RecalCommand {
  seeds: string[];
  labels: string[];
  deciders: Record<string, Runtime>;
  fitClass: "panel" | "owner";
  pool: boolean;
  assumeOwner: string[];
  reconcile: Array<[profile: string, file: string]>;
  outDir: string | null;
  force: boolean;
  commit: string | null;
}

export function parseRecalArgs(argv: readonly string[]): RecalCommand | "help" {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      seed: { type: "string", multiple: true },
      labels: { type: "string", multiple: true },
      decider: { type: "string", multiple: true },
      pool: { type: "boolean" },
      "fit-class": { type: "string" },
      "assume-owner": { type: "string", multiple: true },
      reconcile: { type: "string", multiple: true },
      "out-dir": { type: "string" },
      force: { type: "boolean" },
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
  const reconcile: Array<[string, string]> = [];
  for (const entry of values.reconcile ?? []) {
    const at = entry.indexOf("=");
    if (at <= 0 || at === entry.length - 1)
      throw new Error(`--reconcile takes <profile>=<file>, not "${entry}".`);
    reconcile.push([entry.slice(0, at), entry.slice(at + 1)]);
  }
  const fitClass = values["fit-class"] ?? "panel";
  if (fitClass !== "panel" && fitClass !== "owner")
    throw new Error("--fit-class is panel or owner.");
  return {
    seeds,
    labels,
    deciders,
    fitClass,
    pool: values.pool === true,
    assumeOwner: values["assume-owner"] ?? [],
    reconcile,
    outDir: values["out-dir"] ?? null,
    force: values.force === true,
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

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  );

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
  const reconcile: Record<string, ReconcileJson[]> = {};
  for (const [profile, path] of command.reconcile)
    (reconcile[profile] ??= []).push(
      parseReconcileJson((await readJsonFile(path, "reconcile output")).value)
    );
  const at = now();
  const { report, proposals } = buildRecalibration({
    documents,
    deciderRuntimes: command.deciders,
    fitClass: command.fitClass,
    pool: command.pool,
    assumeOwner: command.assumeOwner,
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
  const targets = [
    join(outDir, "report.json"),
    ...proposals.map(({ fileName }) => join(outDir, fileName))
  ];
  if (!command.force)
    for (const target of targets)
      if (await exists(target))
        throw new RefusedInput(`${target} exists: pick another --out-dir or pass --force.`);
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
