// The verdicts of stage 1 (§7): M1's early stop from the geometry block's metrics, and the stage verdict
// from every file of a run folder. Every bar is judged by criterion.ts's thresholds; a bar with no
// number is "not measured", which counts as missed for a whole-spike bar (§7.1).
//
// What a verdict requires (T249 round 2, B2): the registered datasets (golden-small, ENV-C judged, the
// 30k seed, plus every further reference dataset the start count of §3 (a) added: references.json),
// every registered seed (1, 2, 3) on every seeded experiment, and (d)'s timings taken under the load
// rule as registered (the 10-minute wait, `--other-agents` stated). Anything missing, a NaN or a null
// is "not measured", and a not-measured judged bar never passes.
//
// Files read from a run folder:
//  - metrics-<dataset>.json (run.ts, the M1 block), cost.json (run.ts, (d)'s timed parts),
//    references.json (run.ts's export: the start count of rank-0 placements on each reference clone);
//  - app-block.json (the worktree's Playwright block at M2/M3), with this shape (all optional):
//      { "b4": { "goldenSmall": <max diff × D>, "envC": <max diff × D> },
//        "frames": { "flatP95Ms": n, "reliefP95Ms": n }, "memory": { "deltaBytes": n },
//        "network": { "requests": n },
//        "legibility": { "<width>": { "<tilt>": { "overlaps": n, "levelOneAllNamed": bool,
//            "coverage": n, "minGlyphPx": n, "minVisibility": n, "contrastPass": bool } } },
//        "reducedMotion": { "flat": bool, "relief": bool } }
//    (under cut 3 the app block judges reduced motion without the search trigger);
//  - critics.json (the orchestrator, from the two critics' answers):
//      { "critics": [ { "id": "...", "scores": { "<capture>": { "intuitive": n, "beautiful": n,
//            "professional": n, "uau": n } } } ] }
//  - cuts.json (the orchestrator, when §7.2's cut order was applied): { "cuts": [3, 5] }. Cut 3 takes
//    capture 7 out of the scored set; cut 5 takes the 960 width out of (e). Their bars read "cut".
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  atLeast,
  atMost,
  exactly,
  map3dCriterion,
  milestonePassed,
  reported,
  stage1Verdict
} from "./criterion.js";
import type { BarResult, Stage1Verdict } from "./criterion.js";

type Json = Record<string, unknown>;

const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const get = (value: unknown, ...path: (string | number)[]): unknown => {
  let current: unknown = value;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
};
/** The worst (largest) value; null when the list is empty or any value is missing (not measured). */
const worstMax = (values: (number | null)[]): number | null => {
  const finite = values.filter((v): v is number => v !== null);
  return finite.length === 0 || finite.length < values.length ? null : Math.max(...finite);
};
const worstMin = (values: (number | null)[]): number | null => {
  const finite = values.filter((v): v is number => v !== null);
  return finite.length === 0 || finite.length < values.length ? null : Math.min(...finite);
};
const bool = (value: unknown): number | null =>
  typeof value === "boolean" ? (value ? 1 : 0) : null;
const seconds = (ms: number | null): number | null => (ms === null ? null : ms / 1000);

/** The datasets the gate registers (§4). */
export const registeredDatasets: readonly { name: string; role: string; judged: boolean }[] = [
  { name: "golden-small", role: "golden-small", judged: false },
  { name: "env-c", role: "reference", judged: true },
  { name: "seed30k", role: "seed", judged: false }
];

export interface M1Expectations {
  datasets: readonly { name: string; role: string; judged: boolean }[];
  seeds: readonly number[];
  /**
   * False when the start count of §3 (a) is absent, incomplete or failed (a NaN, a failed count, no
   * ENV-C count): the verdict then cannot know the dataset set, so the count is not measured.
   */
  referenceCount: boolean;
}

/** The registered set, plus each reference dataset the start count added (references.json). */
export function m1Expectations(references: Json | null): M1Expectations {
  const added = ((get(references, "added") as unknown[] | undefined) ?? []).map(String);
  return {
    datasets: [
      ...registeredDatasets,
      ...added.map((name) => ({ name, role: "reference", judged: false }))
    ],
    seeds: map3dCriterion.seeds,
    referenceCount:
      references !== null &&
      num(get(references, "envC")) !== null &&
      Array.isArray(get(references, "counts")) &&
      (get(references, "counts") as unknown[]).every(
        (count) => get(count, "failed") === undefined && num(get(count, "placedNotes")) !== null
      )
  };
}

const sameSeeds = (a: unknown, b: readonly number[]) =>
  Array.isArray(a) && a.length === b.length && [...a].sort().every((v, i) => v === b[i]);

/**
 * The per-seed entries of an experiment that carry numbers, and a bar that is met only when exactly the
 * required seeds ran without a failure (a failed seed is recorded as { seed, error }).
 */
function seededEntries(
  id: string,
  list: unknown,
  seeds: readonly number[],
  out: BarResult[]
): Json[] {
  const entries = Array.isArray(list) ? (list as Json[]) : [];
  const ok = entries.filter((entry) => get(entry, "error") === undefined);
  const failed = entries.filter((entry) => get(entry, "error") !== undefined);
  const ran = ok.map((entry) => num(get(entry, "seed")));
  const complete = failed.length === 0 && sameSeeds(ran, seeds);
  out.push(
    exactly(
      `${id}.seeds`,
      "whole",
      complete ? 1 : null,
      1,
      complete
        ? undefined
        : `seeds ${seeds.join(", ")} are required; ran ${ran.join(", ") || "none"}` +
            (failed.length > 0
              ? `; failed: ${failed.map((f) => `seed ${String(get(f, "seed"))}: ${String(get(f, "error"))}`).join("; ")}`
              : "")
    )
  );
  return ok;
}

function localBars(
  prefix: string,
  seeds: Json[],
  bars: {
    localDisplacementMedian: number;
    localDisplacementP95: number;
    rhoMedian: number;
    rhoP5: number;
  },
  /** (a1) only (gate lines 309-310): a seed with fewer judged topics than this is reported. */
  reportBelow: number | null,
  out: BarResult[]
): void {
  // A null, missing or NaN pool is not measured everywhere; only (a1) demotes a small pool to
  // "reported". For (a2) and (a4) a pool of fewer than one topic is not measured.
  const topicsOf = (seed: Json) => num(get(seed, "local", "topics"));
  const small =
    reportBelow === null
      ? []
      : seeds.filter((seed) => {
          const topics = topicsOf(seed);
          return topics !== null && topics < reportBelow;
        });
  for (const seed of small)
    out.push(
      reported(
        `${prefix}.local.topics(seed ${String(get(seed, "seed"))})`,
        topicsOf(seed),
        `fewer than ${reportBelow} judged topics: reported`
      )
    );
  const judged = seeds.filter((seed) => !small.includes(seed));
  if (seeds.length > 0 && judged.length === 0) return;
  const list: (Json | null)[] = judged.length === 0 ? [null] : judged;
  const value = (seed: Json | null, ...path: string[]) => {
    const topics = seed === null ? null : topicsOf(seed);
    return topics === null || topics < 1 ? null : num(get(seed, "local", ...path));
  };
  out.push(
    atMost(
      `${prefix}.local.displacement.median`,
      "whole",
      worstMax(list.map((s) => value(s, "localDisplacement", "median"))),
      bars.localDisplacementMedian
    )
  );
  out.push(
    atMost(
      `${prefix}.local.displacement.p95`,
      "whole",
      worstMax(list.map((s) => value(s, "localDisplacement", "p95"))),
      bars.localDisplacementP95
    )
  );
  out.push(
    atLeast(
      `${prefix}.local.rho.median`,
      "whole",
      worstMin(list.map((s) => value(s, "rho", "median"))),
      bars.rhoMedian
    )
  );
  out.push(
    atLeast(
      `${prefix}.local.rho.p5`,
      "whole",
      worstMin(list.map((s) => value(s, "rho", "p5"))),
      bars.rhoP5
    )
  );
}

function qualityBars(prefix: string, reports: unknown[], out: BarResult[], note?: string): void {
  const c = map3dCriterion.c;
  const list = reports.length === 0 ? [null] : reports;
  out.push(
    atLeast(
      `${prefix}.levelOneContiguity`,
      "whole",
      worstMin(list.map((r) => num(get(r, "levelOneContiguity")))),
      c.levelOneContiguity,
      note
    )
  );
  out.push(
    atMost(
      `${prefix}.islandsPerArea.max`,
      "whole",
      worstMax(list.map((r) => num(get(r, "maxIslandsPerArea")))),
      c.islandsPerArea,
      note ?? "exactly 1 for every area"
    )
  );
  out.push(
    exactly(
      `${prefix}.polygons.share`,
      "whole",
      worstMin(list.map((r) => num(get(r, "polygons", "share")))),
      c.polygonsNestedShare,
      note
    )
  );
  out.push(
    atLeast(
      `${prefix}.topicIslands.singleShare`,
      "whole",
      worstMin(list.map((r) => num(get(r, "topicIslands", "singleIslandShare")))),
      c.topicSingleIslandShare,
      note
    )
  );
  out.push(
    atLeast(
      `${prefix}.thinness.share`,
      "whole",
      worstMin(list.map((r) => num(get(r, "thinness", "share")))),
      c.thinnessShare,
      note
    )
  );
}

/** Why (d)'s timings cannot be judged, or null when they were taken under the registered load rule. */
export function costRefusal(cost: Json | null): string | null {
  if (cost === null) return "no cost.json";
  const rule = map3dCriterion.d.loadRule;
  const wait = num(get(cost, "waitMinutes"));
  if (wait !== rule.rerunAfterMinutes)
    return `timings taken with --wait-minutes ${wait ?? "unknown"} (the rule waits ${rule.rerunAfterMinutes} min)`;
  if (get(cost, "otherAgentsStated") !== true)
    return "timings taken without --other-agents stated (the load rule needs the operator's count)";
  return null;
}

/** M1's bars from the geometry block's metrics and cost files. */
export function m1Bars(
  metrics: Json[],
  cost: Json | null,
  expectations: M1Expectations = {
    datasets: registeredDatasets,
    seeds: map3dCriterion.seeds,
    referenceCount: true
  }
): BarResult[] {
  const out: BarResult[] = [];
  const a1 = map3dCriterion.a1;
  const a2 = map3dCriterion.a2;
  const a4 = map3dCriterion.a4;
  const seeds = expectations.seeds;
  out.push(
    exactly(
      "a.referenceCount",
      "whole",
      expectations.referenceCount ? 1 : null,
      1,
      expectations.referenceCount
        ? undefined
        : "no complete start count of rank-0 placements on the reference clones (references.json absent, a count failed or NaN, or no ENV-C count)"
    )
  );
  for (const expected of expectations.datasets) {
    const found = metrics.find((m) => String(m.dataset) === expected.name);
    const matches =
      found !== undefined &&
      String(found.role) === expected.role &&
      (found.judged === true) === expected.judged;
    out.push(
      exactly(
        `datasets.${expected.name}.present`,
        "whole",
        found === undefined ? null : matches ? 1 : 0,
        1,
        found === undefined
          ? `the registered dataset ${expected.name} has no metrics file`
          : matches
            ? undefined
            : `found with role ${String(found.role)}, judged ${String(found.judged)}`
      )
    );
  }
  for (const dataset of metrics) {
    const name = String(dataset.dataset);
    const role = String(dataset.role);
    if (get(dataset, "error") !== undefined) {
      out.push(
        exactly(`datasets.${name}.completed`, "whole", null, 1, String(get(dataset, "error")))
      );
      continue;
    }
    // (b1), (b2) on every dataset.
    out.push(exactly(`b1.${name}.identical`, "whole", bool(get(dataset, "b1", "identical")), 1));
    out.push(
      atMost(
        `b2.${name}.maxDifference`,
        "whole",
        num(get(dataset, "b2", "worst")),
        map3dCriterion.b.shuffledMaxDifference
      )
    );
    if (role === "golden-small") {
      out.push(
        reported(
          `c.${name}.levelOneContiguity`,
          num(get(dataset, "full", "quality", "levelOneContiguity"))
        )
      );
      continue;
    }
    out.push(
      exactly(
        `seeds.${name}`,
        "whole",
        sameSeeds(get(dataset, "seeds"), seeds) ? 1 : null,
        1,
        sameSeeds(get(dataset, "seeds"), seeds)
          ? undefined
          : `the run's seeds ${JSON.stringify(get(dataset, "seeds"))}, not ${JSON.stringify(seeds)}`
      )
    );
    // (a1), (a2) on ENV-C, the seed and any further reference dataset.
    const p = `a1.${name}`;
    const a1Seeds = seededEntries(p, get(dataset, "a1"), seeds, out);
    out.push(
      atMost(
        `${p}.median`,
        "whole",
        worstMax(a1Seeds.map((s) => num(get(s, "displacement", "touched", "median")))),
        a1.medianDisplacement
      )
    );
    out.push(
      atMost(
        `${p}.p95`,
        "whole",
        worstMax(a1Seeds.map((s) => num(get(s, "displacement", "touched", "p95")))),
        a1.p95Displacement
      )
    );
    out.push(
      reported(
        `${p}.max`,
        worstMax(a1Seeds.map((s) => num(get(s, "displacement", "touched", "max"))))
      )
    );
    out.push(
      atMost(
        `${p}.disparity`,
        "whole",
        worstMax(a1Seeds.map((s) => num(get(s, "displacement", "disparity")))),
        a1.disparity
      )
    );
    out.push(
      exactly(
        `${p}.levelOneNeighbourChanges`,
        "whole",
        worstMax(a1Seeds.map((s) => num(get(s, "neighbours", "levelOneChanged")))),
        a1.levelOneNeighbourChanges
      )
    );
    out.push(
      atMost(
        `${p}.topicNeighbourShare`,
        "whole",
        worstMax(a1Seeds.map((s) => num(get(s, "neighbours", "share")))),
        a1.topicNeighbourChangeShare
      )
    );
    out.push(
      exactly(
        `${p}.reinsertedInside`,
        "whole",
        worstMin(a1Seeds.map((s) => num(get(s, "reinsertedInside")))),
        a1.reinsertedInsideShare
      )
    );
    localBars(p, a1Seeds, a1, a1.localMinTopics, out);
    out.push(
      reported(
        `${p}.whole.p95`,
        worstMax(a1Seeds.map((s) => num(get(s, "displacement", "whole", "p95"))))
      )
    );
    out.push(
      reported(
        `${p}.polygonTouched.p95`,
        worstMax(
          a1Seeds.map((s) => num(get(s, "polygonTouched", "displacement", "touched", "p95")))
        ),
        "reported only: the closure through polygon changes (the registered statistic is the record's closure)"
      )
    );
    const q = `a2.${name}`;
    const a2Seeds = seededEntries(q, get(dataset, "a2"), seeds, out);
    out.push(
      atMost(
        `${q}.median`,
        "whole",
        worstMax(a2Seeds.map((s) => num(get(s, "displacement", "touched", "median")))),
        a2.medianDisplacement
      )
    );
    out.push(
      atMost(
        `${q}.p95`,
        "whole",
        worstMax(a2Seeds.map((s) => num(get(s, "displacement", "touched", "p95")))),
        a2.p95Displacement
      )
    );
    out.push(
      atMost(
        `${q}.disparity`,
        "whole",
        worstMax(a2Seeds.map((s) => num(get(s, "displacement", "disparity")))),
        a2.disparity
      )
    );
    out.push(
      exactly(
        `${q}.levelOneNeighbourChanges`,
        "whole",
        worstMax(a2Seeds.map((s) => num(get(s, "neighbours", "levelOneChanged")))),
        a2.levelOneNeighbourChanges
      )
    );
    out.push(
      atMost(
        `${q}.topicNeighbourShare`,
        "whole",
        worstMax(a2Seeds.map((s) => num(get(s, "neighbours", "share")))),
        a2.topicNeighbourChangeShare
      )
    );
    out.push(
      exactly(
        `${q}.newTopicsNested`,
        "whole",
        worstMin(a2Seeds.map((s) => num(get(s, "newTopicsNested")))),
        a2.newTopicsNestedShare
      )
    );
    localBars(q, a2Seeds, a2, null, out);
    out.push(
      reported(
        `${q}.polygonTouched.p95`,
        worstMax(
          a2Seeds.map((s) => num(get(s, "polygonTouched", "displacement", "touched", "p95")))
        ),
        "reported only: the closure through polygon changes"
      )
    );
    if (role === "seed") {
      out.push(
        reported(
          `a4.${name}.heldBack.p95`,
          num(get(dataset, "heldBack", "displacement", "touched", "p95")),
          "the held-back notes as one batch, (a1)'s statistics, reported"
        )
      );
      continue;
    }
    // ENV-C: (a4), (b3), (c) on its three layouts.
    if (dataset.judged !== true) continue;
    const synthetic = num(get(dataset, "input", "counts", "syntheticVectors"));
    const flag =
      synthetic === null || synthetic > 0
        ? `flagged: ${synthetic ?? "an unknown number of"} notes carry synthetic vectors on a judged dataset`
        : undefined;
    out.push(reported(`c.${name}.syntheticVectors`, synthetic, flag));
    const r = `a4.${name}`;
    const a4Seeds = seededEntries(r, get(dataset, "a4", "seeds"), seeds, out);
    const batches = a4Seeds.flatMap((s) => (get(s, "batches") as Json[] | undefined) ?? []);
    const batchList = batches.length === 0 ? [null] : batches;
    out.push(
      atMost(
        `${r}.batch.median`,
        "whole",
        worstMax(batchList.map((b) => num(get(b, "displacement", "touched", "median")))),
        a4.medianDisplacement
      )
    );
    out.push(
      atMost(
        `${r}.batch.p95`,
        "whole",
        worstMax(batchList.map((b) => num(get(b, "displacement", "touched", "p95")))),
        a4.p95Displacement
      )
    );
    out.push(
      atMost(
        `${r}.batch.topicNeighbourShare`,
        "whole",
        worstMax(batchList.map((b) => num(get(b, "neighbours", "share")))),
        a4.topicNeighbourChangeShare
      )
    );
    const judgedL1 = batches.filter((b) => get(b, "levelOneJudged") === true);
    out.push(
      exactly(
        `${r}.batch.levelOneNeighbourChanges(judged batches)`,
        "whole",
        worstMax(
          (judgedL1.length === 0 ? [null] : judgedL1).map((b) =>
            num(get(b, "neighbours", "levelOneChanged"))
          )
        ),
        a4.levelOneNeighbourChanges
      )
    );
    const operationBatches = batches.filter((b) => get(b, "levelOneJudged") !== true);
    out.push(
      reported(
        `${r}.batch.levelOneNeighbourChanges(operation batches)`,
        worstMax(operationBatches.map((b) => num(get(b, "neighbours", "levelOneChanged"))))
      )
    );
    out.push(
      exactly(
        `${r}.polygonsNested.everyStep`,
        "whole",
        worstMin(batchList.map((b) => num(get(b, "polygonsNested")))),
        a4.polygonsNestedShare
      )
    );
    localBars(
      r,
      a4Seeds.map((s) => ({ seed: get(s, "seed"), local: get(s, "localPooled") }) as Json),
      a4,
      null,
      out
    );
    out.push(
      reported(
        `${r}.localAllTouched.displacement.p95`,
        worstMax(a4Seeds.map((s) => num(get(s, "localAllTouched", "localDisplacement", "p95")))),
        "reported only: every touched topic's pool (the judged pool is each operation's touched topics and each rebalanced topic, as the record says)"
      )
    );
    out.push(
      atMost(
        `${r}.end.areaDrift.p95`,
        "whole",
        worstMax(a4Seeds.map((s) => num(get(s, "end", "areaDrift", "p95")))),
        a4.areaDriftP95
      )
    );
    out.push(
      reported(
        `${r}.end.areaDrift.max`,
        worstMax(a4Seeds.map((s) => num(get(s, "end", "areaDrift", "max"))))
      )
    );
    out.push(
      atLeast(
        `${r}.end.noteSpacingRatio`,
        "whole",
        worstMin(a4Seeds.map((s) => num(get(s, "end", "spacingRatio")))),
        a4.noteSpacingRatio
      )
    );
    for (const s of a4Seeds)
      for (const op of (get(s, "operations") as Json[] | undefined) ?? [])
        if (op.applied !== true)
          out.push(
            reported(
              `${r}.operation.${String(op.kind)}(seed ${String(get(s, "seed"))})`,
              null,
              `not applied: ${String(op.reason)}`
            )
          );
    const b3 = (get(dataset, "b3") as Json[] | undefined) ?? [];
    out.push(
      exactly(
        `b3.${name}.identical`,
        "whole",
        b3.length === 0 ? null : worstMin(b3.map((b) => bool(get(b, "identical")))),
        1
      )
    );
    out.push(
      exactly(
        `b3.${name}.matchesTrajectory`,
        "whole",
        b3.length === 0 ? null : worstMin(b3.map((b) => bool(get(b, "matchesTrajectory")))),
        1,
        "the stored-and-reloaded result equals the in-memory trajectory's step"
      )
    );
    qualityBars(`c.${name}.full`, [get(dataset, "full", "quality")], out, flag);
    qualityBars(
      `c.${name}.a2L100`,
      a2Seeds.map((s) => get(s, "quality")),
      out,
      flag
    );
    qualityBars(
      `c.${name}.a4End`,
      a4Seeds.map((s) => get(s, "end", "quality")),
      out,
      flag
    );
  }
  // (d): the layout and update costs (whole) and the relief's cost (relief only).
  const d = map3dCriterion.d;
  const refusal = costRefusal(cost);
  const part = (name: string) => (refusal === null ? get(cost, "parts", name) : undefined);
  const why = refusal ?? undefined;
  out.push(
    atMost(
      "d.layout3k.medianSeconds",
      "whole",
      seconds(num(get(part("layout-3k"), "distribution", "median"))),
      d.layout3kSeconds,
      why
    )
  );
  out.push(
    atMost(
      "d.layout30k.medianSeconds",
      "whole",
      seconds(num(get(part("layout-30k"), "distribution", "median"))),
      d.layout30kSeconds,
      why
    )
  );
  out.push(
    atMost(
      "d.noteInsert30k.p95Ms",
      "whole",
      num(get(part("note-insert-30k"), "distribution", "p95")),
      d.noteInsertP95Ms,
      why
    )
  );
  out.push(
    atMost(
      "d.topicInsert30k.p95Ms",
      "whole",
      num(get(part("topic-insert-30k"), "distribution", "p95")),
      d.topicInsertP95Ms,
      why
    )
  );
  out.push(
    atMost(
      "d.relief30k.seconds",
      "relief",
      seconds(num(get(part("relief-30k"), "distribution", "median"))),
      d.relief30kSeconds,
      why ?? "the median of 3 (the record's row names no statistic; read like the layout rows)"
    )
  );
  out.push(
    reported(
      "d.relief30k.maxSeconds",
      seconds(num(get(part("relief-30k"), "distribution", "max"))),
      "the slowest of the 3 runs, beside the judged median"
    )
  );
  return out;
}

export interface M1Verdict {
  milestone: "M1";
  passed: boolean;
  verdictIfStopped: Stage1Verdict | null;
  bars: BarResult[];
  missed: string[];
  notMeasured: string[];
}

export function m1Verdict(
  metrics: Json[],
  cost: Json | null,
  references: Json | null = null
): M1Verdict {
  const bars = m1Bars(metrics, cost, m1Expectations(references));
  const passed = milestonePassed(bars);
  return {
    milestone: "M1",
    passed,
    verdictIfStopped: passed ? null : "NO-GO",
    bars,
    missed: bars.filter((b) => b.outcome === "missed").map((b) => b.id),
    notMeasured: bars.filter((b) => b.outcome === "not-measured").map((b) => b.id)
  };
}

/** A bar taken out by a named cut of §7.2: it leaves the judged set and reads "cut". */
function cutBar(bar: BarResult, cut: number): BarResult {
  return { ...bar, outcome: "cut", note: `cut ${cut} of §7.2` };
}

/**
 * The app block's and the critics' bars (M2, M3), from their files; absent numbers are not measured.
 * `cuts` lists the applied cuts of §7.2: cut 3 takes capture 7 out of the critics' groups, cut 5 the
 * 960 width out of (e).
 */
export function appBars(
  app: Json | null,
  critics: Json | null,
  cuts: readonly number[] = []
): BarResult[] {
  const out: BarResult[] = [];
  const d = map3dCriterion.d;
  const e = map3dCriterion.e;
  out.push(
    atMost(
      "b4.goldenSmall",
      "whole",
      num(get(app, "b4", "goldenSmall")),
      map3dCriterion.b.rendererMaxDifference
    )
  );
  out.push(
    atMost("b4.envC", "whole", num(get(app, "b4", "envC")), map3dCriterion.b.rendererMaxDifference)
  );
  out.push(
    atMost("d.frames.flatP95Ms", "whole", num(get(app, "frames", "flatP95Ms")), d.frameP95Ms)
  );
  out.push(
    atMost("d.frames.reliefP95Ms", "relief", num(get(app, "frames", "reliefP95Ms")), d.frameP95Ms)
  );
  out.push(
    atMost("d.memory.deltaBytes", "whole", num(get(app, "memory", "deltaBytes")), d.memoryBytes)
  );
  out.push(
    exactly("d.network.requests", "whole", num(get(app, "network", "requests")), d.networkRequests)
  );
  for (const width of e.widths) {
    const widthBars: BarResult[] = [];
    for (const tilt of e.tilts) {
      const cell = get(app, "legibility", String(width), String(tilt));
      if (tilt === 60) {
        widthBars.push(reported(`e.${width}.${tilt}.overlaps`, num(get(cell, "overlaps"))));
        continue;
      }
      const scope = tilt === 0 ? "whole" : "relief";
      const id = `e.${width}.${tilt}`;
      widthBars.push(
        exactly(`${id}.overlaps`, scope, num(get(cell, "overlaps")), e.overlappingLabels)
      );
      if (tilt === 0 || tilt === 45)
        widthBars.push(
          exactly(`${id}.levelOneAllNamed`, scope, bool(get(cell, "levelOneAllNamed")), 1)
        );
      else widthBars.push(reported(`${id}.levelOneAllNamed`, bool(get(cell, "levelOneAllNamed"))));
      if (tilt === 0 || tilt === 45)
        widthBars.push(
          atLeast(`${id}.coverage`, scope, num(get(cell, "coverage")), e.level2CoverageShare)
        );
      widthBars.push(
        atLeast(`${id}.minGlyphPx`, scope, num(get(cell, "minGlyphPx")), e.minGlyphHeightPx)
      );
      widthBars.push(
        atLeast(`${id}.minVisibility`, scope, num(get(cell, "minVisibility")), e.visibilityShare)
      );
      widthBars.push(exactly(`${id}.contrastPass`, scope, bool(get(cell, "contrastPass")), 1));
    }
    const cutWidth = width === 960 && cuts.includes(5);
    out.push(...(cutWidth ? widthBars.map((bar) => cutBar(bar, 5)) : widthBars));
  }
  out.push(exactly("e.reducedMotion.flat", "whole", bool(get(app, "reducedMotion", "flat")), 1));
  out.push(
    exactly("e.reducedMotion.relief", "relief", bool(get(app, "reducedMotion", "relief")), 1)
  );
  if (cuts.includes(3)) out.push(cutBar(reported("e.reducedMotion.searchTrigger", null), 3));
  const list = (get(critics, "critics") as Json[] | undefined) ?? [];
  const f = map3dCriterion.f;
  const scored = (captures: readonly number[]) =>
    cuts.includes(3) ? captures.filter((capture) => capture !== 7) : captures;
  const groupMin = (critic: Json, captures: readonly number[], axis: string) =>
    worstMin(scored(captures).map((capture) => num(get(critic, "scores", String(capture), axis))));
  for (let k = 0; k < f.critics; k += 1) {
    const critic = list[k] ?? null;
    for (const axis of f.axes) {
      out.push(
        atLeast(
          `f.critic${k + 1}.flat.${axis}`,
          "whole",
          critic ? groupMin(critic, f.flatCaptures, axis) : null,
          f.minScore,
          cuts.includes(3) ? "capture 7 out (cut 3 of §7.2)" : undefined
        )
      );
      out.push(
        atLeast(
          `f.critic${k + 1}.relief.${axis}`,
          "relief",
          critic ? groupMin(critic, f.reliefCaptures, axis) : null,
          f.minScore
        )
      );
    }
    out.push(
      atLeast(
        `f.critic${k + 1}.uau`,
        "relief",
        critic ? groupMin(critic, f.uauCaptures, "uau") : null,
        f.minUau
      )
    );
  }
  return out;
}

async function readJson(path: string): Promise<Json | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Json;
  } catch {
    return null;
  }
}

/** `--verdict <dir>`: reads the run folder, writes verdict.json and returns it. */
export async function stageVerdict(runDir: string, cutsGiven?: readonly number[]): Promise<Json> {
  const files = await readdir(runDir);
  const metrics = (
    await Promise.all(
      files
        .filter((f) => /^metrics-.+\.json$/u.test(f))
        .sort()
        .map((f) => readJson(join(runDir, f)))
    )
  ).filter((m): m is Json => m !== null);
  const cost = await readJson(join(runDir, "cost.json"));
  const references = await readJson(join(runDir, "references.json"));
  const app = await readJson(join(runDir, "app-block.json"));
  const critics = await readJson(join(runDir, "critics.json"));
  const cutsFile = await readJson(join(runDir, "cuts.json"));
  const cuts = (cutsGiven ?? (get(cutsFile, "cuts") as unknown[] | undefined) ?? [])
    .map(Number)
    .filter((cut) => Number.isInteger(cut));
  const m1 = m1Verdict(metrics, cost, references);
  let milestone: "M1" | "M2" | "M3";
  let verdict: string;
  const bars = [...m1.bars];
  if (!m1.passed) {
    milestone = "M1";
    verdict = "NO-GO (at M1)";
  } else {
    bars.push(...appBars(app, critics, cuts));
    milestone = app === null ? "M1" : critics === null ? "M2" : "M3";
    const rule = stage1Verdict(bars);
    const unmeasuredWhole = bars.some((b) => b.scope === "whole" && b.outcome === "not-measured");
    verdict =
      rule === "NO-GO" && unmeasuredWhole
        ? `NO-GO (stopped by the time box at ${milestone})`
        : rule;
  }
  const out: Json = {
    spike: "map3d-f6",
    stage: 1,
    decision: map3dCriterion.decision,
    recordSha256: map3dCriterion.recordSha256,
    milestone,
    verdict,
    m1Passed: m1.passed,
    t250MayLaunch: m1.passed,
    cuts,
    missed: bars.filter((b) => b.outcome === "missed").map((b) => `${b.id} (${b.scope})`),
    notMeasured: bars
      .filter((b) => b.outcome === "not-measured")
      .map((b) => `${b.id} (${b.scope})`),
    cut: bars.filter((b) => b.outcome === "cut").map((b) => `${b.id} (${b.scope})`),
    bars
  };
  await writeFile(join(runDir, "verdict.json"), `${JSON.stringify(out, null, 2)}\n`);
  return out;
}
