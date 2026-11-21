import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { defaultTopicTreeConfig, distribution } from "@app/domain/topic-tree";

import { evaluationSeeds } from "../topics/datasets.js";
import { ReplayReportSchema, type WeeklyReport } from "../topics/report-data.js";

import { measured, missing, type KpiLine, type LineContext } from "./lines.js";

/**
 * The reads over the seeded weekly replay's reports (`topics:replay weekly ...`, one
 * `weekly-replay-<dataset>-<seed>-<order>.json` per seed under the run's report directory).
 *
 * The weekly report's `final.shape` is the end tree's own figures (mean item depth, internal
 * non-root topics at 4-9 children, single-child topics, reachability, Unsorted share), so the
 * shape, Unsorted and churn bars gate on it directly, with no audit of the tree added to the
 * replay (D26). Medians are `distribution(...).p50`, the replay's own `aggregateWeekly` median
 * (the upper median of an even count), so a figure here is the figure the replay prints.
 *
 * A report is this run's only when it was written by the product engine with the baseline gate
 * for an evaluation seed, after the run started, with the configuration the run expects. The
 * read needs all six evaluation seeds so identified: a median of fewer would be another number,
 * and an older or foreign file would be another run's. Otherwise every line of the read is
 * `missing`, naming what differed.
 */

/** The product engine of the replay (`real-engine.ts`) with the baseline gate: F2's gate C command. */
export const replayEngine = "t07-t08/gate-baseline";
export const replayGate = "baseline";

export interface ReplayReadOptions {
  /** The step of `plan.json` that ran the replay. */
  readonly step: string;
  /** The report directory of this replay (a replay keeps its own: the file names do not differ). */
  readonly dir: string;
  /** Reports written before this instant are not this run's. */
  readonly notBefore: Date;
  /** The `configHash` the run's configuration has (the replay prints it at its start). */
  readonly configHash: string;
  readonly dataset?: string;
  readonly order?: string;
  readonly seeds?: readonly number[];
}

export interface LoadedReplay {
  readonly reports: readonly WeeklyReport[];
  readonly missingSeeds: readonly number[];
  /** What differed in the reports that exist but are not this run's, one entry per seed. */
  readonly differences: readonly string[];
  /** Why nothing could be read, when the directory itself is the problem. */
  readonly problem: string | null;
}

const median = (values: readonly number[]): number => distribution(values).p50;

function differencesOf(report: WeeklyReport, options: ReplayReadOptions): string[] {
  return [
    ...(report.engine === replayEngine ? [] : [`engine ${report.engine}, not ${replayEngine}`]),
    ...(report.gate === replayGate ? [] : [`gate ${report.gate}, not ${replayGate}`]),
    ...(report.seedRole === "evaluation" ? [] : [`seed role ${report.seedRole}, not evaluation`]),
    ...(Date.parse(report.createdAt) >= options.notBefore.getTime()
      ? []
      : [`written ${report.createdAt}, before the run started`]),
    ...(report.configHash === options.configHash
      ? []
      : [`config ${report.configHash.slice(0, 12)}, not ${options.configHash.slice(0, 12)}`])
  ];
}

/** The weekly reports of a directory for one dataset and arrival order, one per wanted seed. */
export async function loadWeeklyReports(options: ReplayReadOptions): Promise<LoadedReplay> {
  const dataset = options.dataset ?? "corpus-notitle";
  const order = options.order ?? "chronological";
  const seeds = options.seeds ?? evaluationSeeds;
  let names: string[];
  try {
    names = (await readdir(options.dir)).filter(
      (name) => name.startsWith("weekly-replay-") && name.endsWith(".json")
    );
  } catch {
    return {
      reports: [],
      missingSeeds: [...seeds],
      differences: [],
      problem: "the replay's report directory is not there"
    };
  }
  const candidates = new Map<number, WeeklyReport[]>();
  for (const name of names.sort()) {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(join(options.dir, name), "utf8"));
    } catch {
      continue;
    }
    const parsed = ReplayReportSchema.safeParse(raw);
    if (!parsed.success || parsed.data.kind !== "weekly-replay") continue;
    const report = parsed.data;
    if (report.dataset.name !== dataset || report.arrival !== order) continue;
    if (!seeds.includes(report.seed)) continue;
    candidates.set(report.seed, [...(candidates.get(report.seed) ?? []), report]);
  }
  const reports: WeeklyReport[] = [];
  const differences: string[] = [];
  for (const seed of seeds) {
    const own = candidates.get(seed) ?? [];
    const valid = own.find((report) => differencesOf(report, options).length === 0);
    if (valid) reports.push(valid);
    else if (own[0]) differences.push(`seed ${seed}: ${differencesOf(own[0], options).join("; ")}`);
  }
  return {
    reports: differences.length === 0 ? reports : [],
    missingSeeds: seeds.filter((seed) => !candidates.has(seed)),
    differences,
    problem: null
  };
}

function incomplete(loaded: LoadedReplay, options: ReplayReadOptions): string | null {
  if (loaded.problem) return loaded.problem;
  const order = options.order ?? "chronological";
  const reasons = [
    ...(loaded.missingSeeds.length > 0
      ? [`no weekly report (${order}) for seed(s) ${loaded.missingSeeds.join(", ")}`]
      : []),
    ...loaded.differences
  ];
  return reasons.length === 0 ? null : reasons.join("; ");
}

function allMissing(ids: readonly string[], context: LineContext, reason: string): KpiLine[] {
  return ids.map((id) => missing(id, context, reason));
}

const shapeIds = [
  "reachability.replay",
  "unsorted.replay",
  "shape.replay.meanDepth",
  "shape.replay.fanOutInTarget",
  "shape.replay.fanOutLowestSeed",
  "shape.replay.singleChildChains",
  "churn.replay"
] as const;

/** Reachability, Unsorted, the shape bars and weekly churn of the seeded weekly replay. */
export function replayShapeLines(loaded: LoadedReplay, options: ReplayReadOptions): KpiLine[] {
  const context: LineContext = { step: options.step, profile: "replay" };
  const problem = incomplete(loaded, options);
  if (problem) return allMissing(shapeIds, context, problem);
  const { reports } = loaded;
  const shapes = reports.map((report) => report.final.shape);
  const seedsDetail = { seeds: reports.length };

  const lines: KpiLine[] = [
    measured(
      "reachability.replay",
      Math.min(...shapes.map((shape) => shape.reachability)),
      context,
      { ...seedsDetail, scope: "lowest seed" }
    )
  ];

  const smallest = Math.min(...shapes.map((shape) => shape.items));
  lines.push(
    smallest < 50
      ? missing(
          "unsorted.replay",
          { ...context, gating: false },
          `target does not apply under 50 items: a seed's end tree has ${smallest}`
        )
      : measured("unsorted.replay", median(shapes.map((shape) => shape.unsortedShare)), context, {
          ...seedsDetail,
          scope: "median of seeds",
          minItems: smallest
        })
  );
  const fanOuts = shapes.map((shape) => shape.fanOutInTarget);
  lines.push(
    measured("shape.replay.meanDepth", median(shapes.map((shape) => shape.depthMean)), context, {
      ...seedsDetail,
      scope: "median of seeds"
    }),
    // F2's bar for E2 is both: the median at 80 % or more AND no seed under 75 %.
    measured("shape.replay.fanOutInTarget", median(fanOuts), context, {
      ...seedsDetail,
      scope: "median of seeds"
    }),
    measured("shape.replay.fanOutLowestSeed", Math.min(...fanOuts), context, {
      ...seedsDetail,
      scope: "lowest seed"
    }),
    measured(
      "shape.replay.singleChildChains",
      Math.max(...shapes.map((shape) => shape.singleChildTopics)),
      context,
      {
        ...seedsDetail,
        scope: "most of any seed",
        seedsWithChains: shapes.filter((shape) => shape.singleChildTopics > 0).length
      }
    )
  );

  const churns = reports.map((report) => report.maxChurn);
  const medianChurn = median(churns);
  lines.push(
    measured("churn.replay", medianChurn, context, {
      ...seedsDetail,
      scope: "median seed's maximum weekly churn",
      medianSeed: reports.find((report) => report.maxChurn === medianChurn)?.seed ?? null,
      lowestSeed: Number((Math.min(...churns) * 100).toFixed(6)),
      highestSeed: Number((Math.max(...churns) * 100).toFixed(6))
    })
  );
  return lines;
}

/** The share of change-sets whose undo restored the dump exactly, from a replay run with `--undo-check`. */
export function undoReplayLines(loaded: LoadedReplay, options: ReplayReadOptions): KpiLine[] {
  const context: LineContext = { step: options.step, profile: "replay" };
  const id = "undo.replay.exactShare";
  const problem = incomplete(loaded, options);
  if (problem) return [missing(id, context, problem)];
  const checks = loaded.reports.map((report) => report.engineChecks ?? null);
  if (checks.some((entry) => entry === null))
    return [
      missing(id, context, "a report has no engine checks: the replay ran without --undo-check")
    ];
  const checked = checks.reduce((sum, entry) => sum + (entry?.undoChecked ?? 0), 0);
  const exact = checks.reduce((sum, entry) => sum + (entry?.undoExact ?? 0), 0);
  if (checked === 0)
    return [
      missing(id, context, "no change-set was undo-checked: the replay ran without --undo-check")
    ];
  return [
    measured(id, exact / checked, context, {
      seeds: loaded.reports.length,
      undoChecked: checked,
      undoExact: exact
    })
  ];
}

/**
 * Topics renamed per week as a share of the topics, at the configured `naming.renameDrift`: the
 * largest week of each seed, then the median seed. Needs the simulated naming the replay writes
 * with `--naming`.
 */
export function renameDriftLines(
  loaded: LoadedReplay,
  options: ReplayReadOptions & { readonly threshold?: number }
): KpiLine[] {
  const context: LineContext = { step: options.step, profile: "replay" };
  const id = "renameDrift.replay";
  const problem = incomplete(loaded, options);
  if (problem) return [missing(id, context, problem)];
  const threshold = String(options.threshold ?? defaultTopicTreeConfig.naming.renameDrift);
  const perSeed: number[] = [];
  for (const report of loaded.reports) {
    const weeks = report.weeks.flatMap((week) => (week.naming ? [week.naming] : []));
    if (weeks.length === 0)
      return [
        missing(id, context, "a report has no simulated naming: the replay ran without --naming")
      ];
    if (weeks.some((naming) => naming.renamed[threshold] === undefined))
      return [missing(id, context, `the simulated naming has no threshold ${threshold}`)];
    const rates = weeks.map((naming) =>
      naming.topics === 0 ? 0 : (naming.renamed[threshold] ?? 0) / naming.topics
    );
    perSeed.push(Math.max(0, ...rates));
  }
  return [
    measured(id, median(perSeed), context, {
      seeds: loaded.reports.length,
      threshold,
      scope: "median seed's largest week",
      highestSeed: Number((Math.max(...perSeed) * 100).toFixed(6))
    })
  ];
}
