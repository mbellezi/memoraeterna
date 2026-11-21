/**
 * O1 (spec 4.3 "Before A1", `docs/kpi-f6.md` section 4; F6 T182): the two outputs the A/B's registration needs before
 * A1, both at $0 and with no live call.
 *
 *   1. The R30 forecast of L1 + L2b on the recorded per-call sizes of a recorded golden-small run (T184's condition: the
 *      identity regroup runs only if it is above 14.5, D15). Per chapter: the recorded calls outside the summaries and
 *      the graph extraction stay; the summary calls become one per chapter (L1, summaries in one call within the
 *      writer's budget); the graph calls become the windows of 10,500 characters at chunk boundaries, plus repairs at the
 *      recorded repair rate. The forecast then goes through the same fit and the same reading at 30 as an arm's R30.
 *      The dry run on the recorded run itself gives the no-lever R30 and X7N that 4.3's no-control rule reads.
 *   2. The floor pre-estimate: two existing live, unpinned golden-small recordings with equal graph prompt fingerprints,
 *      replayed into scratch databases in replay mode, rec between them by the arms' rule (the later against the
 *      earlier), or "none". A cassette-only figure (no identity folding) is reported and never used. The threshold in
 *      force is 0.85, or the pre-estimate minus 0.05 when the pre-estimate is below 0.85.
 */
import {
  R30InputError,
  attributeCalls,
  buildTree,
  computeR30,
  fitCallsPerChunk,
  fitPoints,
  readFit,
  type R30Result
} from "../golden/r30.ts";
import {
  cassetteOnlyRecall,
  scoreAgainstReference,
  type ExtractedName
} from "../golden/mention-recall.ts";
import type { ArmExport } from "./ingestion-ab-export.ts";
import { summaryBudget } from "../../apps/desktop/src/main/services/summary-batching.ts";
import { entitiesByPath, leafPaths } from "./ingestion-ab-verdict.ts";
import {
  graphExtractionOperation,
  graphRepairOperation,
  r30Registration,
  recallRegistration,
  subject
} from "./ingestion-ab-registration.ts";
import { ArmInputError, type GoldenSummaryFacts } from "./ingestion-ab-validity.ts";

/** Operations L1 replaces: the per-source summary calls (the hierarchy summary is one call per root already). */
const l1Operations = ["summary", "summary_map", "summary_reduce"];
const graphOperations = [graphExtractionOperation, graphRepairOperation];

export interface ForecastOptions {
  /** The window of L2b in characters (`MEMORA_GRAPH_WINDOW=10500`). */
  windowCharacters?: number;
  /** Today's batch (pinned and remote: 3,500), the model's own check against the recorded calls. */
  todayCharacters?: number;
  /**
   * The most characters one L1 summary call may take. Left out, the product's own `summaryBudget(null)` (the
   * conservative fallback of a route that states no window, in bytes, used as characters) applies, so the forecast is
   * not optimistic by default (T182 review N7); a figure overrides it, and null says no source is cut (one call each).
   */
  summaryBudgetCharacters?: number | null;
}

const defaults = { windowCharacters: 10_500, todayCharacters: 3_500 } as const;

/** The product's own default summary budget (bytes of the prompt of a route with no stated window). */
export const defaultSummaryBudgetCharacters = summaryBudget(null).bytes;

/** Greedy windows at chunk boundaries: a chunk larger than the window is a window of its own. */
export function windowsOf(chunkChars: readonly number[], limit: number): number {
  if (!(limit > 0)) throw new R30InputError("a window must be a positive number of characters");
  let windows = 0;
  let filled = 0;
  for (const chars of chunkChars) {
    if (filled > 0 && filled + chars > limit) {
      windows += 1;
      filled = 0;
    }
    filled += chars;
  }
  return filled > 0 ? windows + 1 : windows;
}

export interface Forecast {
  /** fit(30) of the forecast calls per chapter. */
  r30: number;
  fit: ReturnType<typeof fitCallsPerChunk>;
  /** T184's condition. */
  identityRegroup: { threshold: number; needed: boolean };
  perSource: Array<{
    path: string;
    chunks: number;
    recorded: number;
    forecast: number;
    windows: number;
    summaryCalls: number;
    repairCalls: number;
  }>;
  /** The model's reading of today's calls against the recorded ones: how far it can be trusted. */
  modelCheck: {
    todayCharacters: number;
    modelledFirstCalls: number;
    recordedFirstCalls: number;
    recordedRepairRate: number | null;
  };
  assumptions: string[];
}

/**
 * The R30 forecast of L1 + L2b on a recorded run. Refuses a run whose chunk sizes the export lacks (the forecast would
 * be a guess), and one that is not golden-small's shape.
 */
export function forecastR30(exported: ArmExport, options: ForecastOptions = {}): Forecast {
  const window = options.windowCharacters ?? defaults.windowCharacters;
  const today = options.todayCharacters ?? defaults.todayCharacters;
  const tree = buildTree(exported.tree);
  const attribution = attributeCalls(tree, exported.calls);
  const missing = tree.leaves.filter((id) => {
    const node = tree.nodes.get(id)!;
    return !node.chunkChars || node.chunkChars.length !== node.chunks;
  });
  if (missing.length > 0)
    throw new R30InputError(
      `the export carries no chunk sizes for ${missing.length} sources: the forecast needs the recorded per-call sizes`
    );
  const firstCalls = exported.calls.filter(
    (call) => call.operation === graphExtractionOperation && !call.isRepair
  );
  const repairs = exported.calls.filter(
    (call) =>
      call.operation === graphRepairOperation ||
      (call.isRepair && (call.operation ?? "").startsWith("graph_source"))
  );
  const repairRate = firstCalls.length > 0 ? repairs.length / firstCalls.length : null;
  let modelledFirst = 0;
  const perSource = tree.leaves.map((id) => {
    const node = tree.nodes.get(id)!;
    const entry = attribution.perSource.get(node.path)!;
    const chars = node.chunkChars!;
    const total = chars.reduce((sum, value) => sum + value, 0);
    modelledFirst += windowsOf(chars, today);
    const windows = windowsOf(chars, window);
    const budget =
      options.summaryBudgetCharacters === undefined
        ? defaultSummaryBudgetCharacters
        : options.summaryBudgetCharacters;
    const summaryCalls = budget === null || total <= budget ? 1 : Math.ceil(total / budget) + 1;
    const repairCalls = (repairRate ?? 0) * windows;
    const kept = Object.entries(entry.byOperation)
      .filter(
        ([operation]) => !l1Operations.includes(operation) && !graphOperations.includes(operation)
      )
      .reduce((sum, [, calls]) => sum + calls, 0);
    return {
      path: node.path,
      chunks: node.chunks,
      recorded: entry.calls,
      forecast: kept + summaryCalls + windows + repairCalls,
      windows,
      summaryCalls,
      repairCalls
    };
  });
  const fit = fitCallsPerChunk(
    fitPoints(perSource.map((row) => ({ chunks: row.chunks, calls: row.forecast })))
  );
  const r30 = readFit(fit, subject.referenceChapterChunks);
  return {
    r30,
    fit,
    identityRegroup: {
      threshold: r30Registration.identityRegroupAbove,
      needed: r30 > r30Registration.identityRegroupAbove
    },
    perSource,
    modelCheck: {
      todayCharacters: today,
      modelledFirstCalls: modelledFirst,
      recordedFirstCalls: firstCalls.length,
      recordedRepairRate: repairRate
    },
    assumptions: [
      `graph calls: windows of ${window} characters at chunk boundaries over the recorded chunk sizes`,
      `coverage repairs: the recorded repair rate (${repairRate === null ? "none recorded" : repairRate.toFixed(4)}) on each window`,
      options.summaryBudgetCharacters === null
        ? "summaries: one call per chapter (stated: no chapter exceeds the writer's budget)"
        : `summaries: one call per chapter within ${options.summaryBudgetCharacters ?? defaultSummaryBudgetCharacters} characters${options.summaryBudgetCharacters === undefined ? " (the product's summaryBudget fallback, summary-batching.ts)" : " (given)"}, else map and reduce`,
      "every other recorded call (notes, typing, judge, identity, hierarchy summary) is kept as recorded",
      "the identity regroup of T184 is not applied (that is the lever this forecast decides)"
    ]
  };
}

// --- The floor pre-estimate -------------------------------------------------------------------------------------------

/** A recording a floor pair may be taken from: its record's summary and its replayed scratch database's export. */
export interface FloorCandidate {
  id: string;
  summary: GoldenSummaryFacts;
  export: ArmExport;
  /** The recording's cassette folder, for the cassette-only figure. */
  cassette?: string;
}

const goldenSmallName = subject.manifestName;

/** Why a recording is not eligible: golden-small, a live record, not pinned, one graph prompt fingerprint. */
export function floorIneligibility(candidate: FloorCandidate): string[] {
  const reasons: string[] = [];
  const name = candidate.summary.manifest?.name;
  if (name !== goldenSmallName) reasons.push(`not ${goldenSmallName} (${String(name)})`);
  if (candidate.summary.cassette.mode !== "record" || candidate.summary.cassette.recorded <= 0)
    reasons.push("not a live recording (no recorded call)");
  const pin = candidate.summary.pin;
  if (pin === undefined) reasons.push("its pin is not recorded");
  else if (pin !== "off") reasons.push(`pinned (${String(pin)})`);
  if (candidate.export.graphPromptFingerprints.length !== 1)
    reasons.push(`${candidate.export.graphPromptFingerprints.length} graph prompt fingerprints`);
  return reasons;
}

export type FloorPair =
  | { kind: "pair"; earlier: FloorCandidate; later: FloorCandidate; fingerprint: string }
  | { kind: "none"; reason: string; rejected: Array<{ id: string; reasons: string[] }> };

/**
 * The pair: two eligible recordings whose graph prompt fingerprints are equal. With several, the fingerprint group of
 * the most recent recording, and in it the two most recent (the later is the candidate, the earlier the reference).
 */
export function pickFloorPair(candidates: readonly FloorCandidate[]): FloorPair {
  const rejected: Array<{ id: string; reasons: string[] }> = [];
  const eligible = candidates.filter((candidate) => {
    const reasons = floorIneligibility(candidate);
    if (reasons.length > 0) rejected.push({ id: candidate.id, reasons });
    return reasons.length === 0;
  });
  const started = (candidate: FloorCandidate) => Date.parse(candidate.summary.startedAt);
  const groups = new Map<string, FloorCandidate[]>();
  for (const candidate of eligible) {
    const fingerprint = candidate.export.graphPromptFingerprints[0]!;
    groups.set(fingerprint, [...(groups.get(fingerprint) ?? []), candidate]);
  }
  const usable = [...groups.entries()]
    .filter(([, members]) => members.length >= 2)
    .map(([fingerprint, members]) => ({
      fingerprint,
      members: [...members].sort((a, b) => started(b) - started(a) || (a.id < b.id ? -1 : 1))
    }))
    .sort((a, b) => started(b.members[0]!) - started(a.members[0]!));
  const best = usable[0];
  if (!best)
    return {
      kind: "none",
      reason:
        eligible.length < 2
          ? `${eligible.length} eligible recordings: a pair needs two`
          : "no two eligible recordings share a graph prompt fingerprint",
      rejected
    };
  const [later, earlier] = best.members;
  return { kind: "pair", earlier: earlier!, later: later!, fingerprint: best.fingerprint };
}

export interface FloorEstimate {
  pair: { earlier: string; later: string; fingerprint: string } | null;
  /** rec(later|earlier) with the arms' rule; null when there is no pair. */
  preEstimate: number | null;
  precision: number | null;
  /** The reverse direction, reported. */
  reverseRecall: number | null;
  relationRecall: number | null;
  /** The cassette-only figure: reported, never used. */
  cassetteOnly: { recall: number | null; reference: number; candidate: number } | null;
  /** The threshold in force. */
  threshold: number;
  note: string;
}

/** 0.85 unless the pre-estimate is below it, then the pre-estimate minus 0.05; "none" keeps 0.85. */
export function floorThresholdFor(preEstimate: number | null): number {
  return preEstimate !== null && preEstimate < recallRegistration.floorThreshold
    ? preEstimate - recallRegistration.floorPreEstimateMargin
    : recallRegistration.floorThreshold;
}

export function floorEstimate(
  pair: FloorPair,
  cassetteEntities?: { earlier: readonly ExtractedName[]; later: readonly ExtractedName[] }
): FloorEstimate {
  if (pair.kind === "none")
    return {
      pair: null,
      preEstimate: null,
      precision: null,
      reverseRecall: null,
      relationRecall: null,
      cassetteOnly: null,
      threshold: floorThresholdFor(null),
      note: `none: ${pair.reason}; the threshold stays ${recallRegistration.floorThreshold}`
    };
  const paths = leafPaths(pair.earlier.export);
  const later = leafPaths(pair.later.export);
  if (paths.length !== later.length || paths.some((path, index) => path !== later[index]))
    throw new ArmInputError(
      `${pair.earlier.id} and ${pair.later.id} do not list the same sources: their scratch databases are not of one library`
    );
  const earlierEntities = entitiesByPath(pair.earlier.export);
  const laterEntities = entitiesByPath(pair.later.export);
  const forward = scoreAgainstReference(earlierEntities, laterEntities, paths);
  const reverse = scoreAgainstReference(laterEntities, earlierEntities, paths);
  if (forward.mentions.recall === null)
    throw new ArmInputError(
      `${pair.earlier.id} holds no entity mention: the pre-estimate is undefined`
    );
  const only = cassetteEntities
    ? cassetteOnlyRecall(cassetteEntities.earlier, cassetteEntities.later)
    : null;
  return {
    pair: { earlier: pair.earlier.id, later: pair.later.id, fingerprint: pair.fingerprint },
    preEstimate: forward.mentions.recall,
    precision: forward.mentions.precision,
    reverseRecall: reverse.mentions.recall,
    relationRecall: forward.relations.recall,
    cassetteOnly: only
      ? { recall: only.recall, reference: only.reference, candidate: only.candidate }
      : null,
    threshold: floorThresholdFor(forward.mentions.recall),
    note:
      forward.mentions.recall < recallRegistration.floorThreshold
        ? `the pre-estimate ${forward.mentions.recall.toFixed(4)} is below ${recallRegistration.floorThreshold}: the threshold is the pre-estimate - ${recallRegistration.floorPreEstimateMargin}`
        : `the pre-estimate is not below ${recallRegistration.floorThreshold}: the threshold stays ${recallRegistration.floorThreshold}`
  };
}

// --- The O1 report ------------------------------------------------------------------------------------------------------

export interface O1Report {
  format: "memora-ab-o1";
  version: 1;
  createdAt: string;
  reference: {
    id: string;
    chunks: number;
    items: number;
    sources: number;
    /** The golden summary of the recorded run (review S4): which run it was, with which manifest and pin. */
    summary: { id: string; startedAt: string; manifest: string; pin: string };
  };
  /** The dry run on the recorded run: the no-lever R30 and X7N that 4.3's no-control rule reads. */
  dryRun: {
    r30: R30Result["r30"];
    e2Reading: R30Result["e2Reading"];
    check: R30Result["check"];
    x7n: number | null;
    unresolvedRows: number;
    /** Rows naming chapters together with a single-document root (D53 R7): 0 on the reference, else the orchestrator decides. */
    mixedRows: number;
    named: string;
  };
  forecast: Forecast;
  floor: FloorEstimate;
  /** What the orchestrator writes into `docs/kpi-f6.md` ("To fill") and into T184's decision. */
  toRecord: { t184: string; floor: string };
}

/** The recorded run's pin that makes it a no-lever run: its extraction is pinned (D5), so no lever acts on it. */
export const requiredReferencePin = "extraction";
export const requiredReferenceManifest = "golden-small";

/** Refuses a reference summary that is not a golden-small run recorded with pinned extraction. */
export function checkReferenceSummary(summary: {
  manifest?: { name: string } | undefined;
  pin?: string | undefined;
}): { manifest: string; pin: string } {
  if (summary.manifest?.name !== requiredReferenceManifest)
    throw new ArmInputError(
      `the reference summary is of manifest ${summary.manifest?.name ?? "none"}, not ${requiredReferenceManifest}: the dry run's no-lever R30 is that of F4's recorded golden-small run`
    );
  if (summary.pin !== requiredReferencePin)
    throw new ArmInputError(
      `the reference summary was recorded with pin ${summary.pin ?? "none"}, not ${requiredReferencePin}: only a run with pinned extraction is a no-lever run`
    );
  return { manifest: summary.manifest.name, pin: summary.pin };
}

export function buildO1Report(input: {
  referenceId: string;
  referenceSummary: { id: string; startedAt: string; manifest: string; pin: string };
  reference: ArmExport;
  floor: FloorEstimate;
  forecast?: ForecastOptions;
  now?: () => Date;
}): O1Report {
  const tree = buildTree(input.reference.tree);
  const dry = computeR30(tree, input.reference.calls);
  const forecast = forecastR30(input.reference, input.forecast);
  const floorText =
    input.floor.pair === null
      ? `floor pre-estimate: none (${input.floor.note}); floor threshold in force ${input.floor.threshold}`
      : `floor pre-estimate: ${input.floor.preEstimate!.toFixed(4)} between ${input.floor.pair.earlier} and ${input.floor.pair.later} (equal graph prompt fingerprint ${input.floor.pair.fingerprint}); floor threshold in force ${input.floor.threshold.toFixed(4)}`;
  return {
    format: "memora-ab-o1",
    version: 1,
    createdAt: (input.now ?? (() => new Date()))().toISOString(),
    reference: {
      id: input.referenceId,
      chunks: tree.leaves.reduce((sum, id) => sum + tree.nodes.get(id)!.chunks, 0),
      items: tree.nodes.size,
      sources: tree.leaves.length,
      summary: input.referenceSummary
    },
    dryRun: {
      r30: dry.r30,
      e2Reading: dry.e2Reading,
      check: dry.check,
      x7n: dry.x7n.generative.perChapter,
      unresolvedRows: dry.attribution.unresolved.length,
      mixedRows: dry.attribution.mixedRows,
      named: `no-lever R30 of a recorded golden-small run (pin ${input.referenceSummary.pin}; ${input.referenceSummary.id}, started ${input.referenceSummary.startedAt}), not an arm`
    },
    forecast,
    floor: input.floor,
    toRecord: {
      t184: `R30 forecast of L1 + L2b: ${forecast.r30.toFixed(2)} (${forecast.identityRegroup.needed ? "above" : "not above"} ${forecast.identityRegroup.threshold}): T184 ${forecast.identityRegroup.needed ? "runs" : "is skipped"}`,
      floor: floorText
    }
  };
}

export function renderO1Markdown(report: O1Report): string {
  const f = report.forecast;
  const lines = [
    "# O1: R30 forecast and floor pre-estimate",
    "",
    `Reference: ${report.reference.id} (${report.reference.items} source items, ${report.reference.sources} holding chunks, ${report.reference.chunks} chunks). $0, no live call.`,
    "",
    "## Dry run on the recorded run (the no-lever R30)",
    "",
    `- R30 ${report.dryRun.r30.toFixed(2)}; E2 would read ${report.dryRun.e2Reading.value.toFixed(2)} (${report.dryRun.e2Reading.basis}); X7N ${report.dryRun.x7n === null ? "unknown" : report.dryRun.x7n.toFixed(1)}; unresolved rows ${report.dryRun.unresolvedRows}; mixed rows (chapters with a single-document root) ${report.dryRun.mixedRows}${report.dryRun.mixedRows === 0 ? "" : " - NOT 0: the orchestrator decides the attribution before A1 (D53 R7)"}`,
    `- ${report.dryRun.named}`,
    "",
    "## R30 forecast of L1 + L2b",
    "",
    `- **${f.r30.toFixed(2)}** per 30-chunk chapter: ${f.identityRegroup.needed ? `above ${f.identityRegroup.threshold}: T184 runs` : `not above ${f.identityRegroup.threshold}: T184 is skipped`}`,
    `- model check at ${f.modelCheck.todayCharacters} characters: ${f.modelCheck.modelledFirstCalls} modelled first graph calls against ${f.modelCheck.recordedFirstCalls} recorded`,
    ...f.assumptions.map((line) => `- assumes ${line}`),
    "",
    "## Floor pre-estimate",
    "",
    report.floor.pair
      ? `- pair: ${report.floor.pair.earlier} (reference) and ${report.floor.pair.later}; rec(later|earlier) **${report.floor.preEstimate!.toFixed(4)}**, precision ${report.floor.precision?.toFixed(4)}, reverse ${report.floor.reverseRecall?.toFixed(4)}, relation recall ${report.floor.relationRecall?.toFixed(4)}`
      : "- pair: **none**",
    `- cassette-only figure (no identity folding; reported, never used): ${report.floor.cassetteOnly?.recall === null || !report.floor.cassetteOnly ? "none" : report.floor.cassetteOnly.recall!.toFixed(4)}`,
    `- threshold in force: **${report.floor.threshold.toFixed(4)}** (${report.floor.note})`,
    "",
    "## To record",
    "",
    `- ${report.toRecord.t184}`,
    `- ${report.toRecord.floor}`,
    ""
  ];
  return lines.join("\n");
}
