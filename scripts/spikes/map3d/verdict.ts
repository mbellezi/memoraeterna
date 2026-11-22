// The verdicts of stage 1 (§7): M1's early stop from the geometry block's metrics, and the stage verdict
// from every file of a run folder. Every bar is judged by criterion.ts's thresholds; a bar with no
// number is "not measured", which counts as missed for a whole-spike bar (§7.1).
//
// Files read from a run folder:
//  - metrics-<dataset>.json (run.ts, the M1 block), cost.json (run.ts, (d)'s timed parts);
//  - app-block.json (the worktree's Playwright block at M2/M3), with this shape (all optional):
//      { "b4": { "goldenSmall": <max diff × D>, "envC": <max diff × D> },
//        "frames": { "flatP95Ms": n, "reliefP95Ms": n }, "memory": { "deltaBytes": n },
//        "network": { "requests": n },
//        "legibility": { "<width>": { "<tilt>": { "overlaps": n, "levelOneAllNamed": bool,
//            "coverage": n, "minGlyphPx": n, "minVisibility": n, "contrastPass": bool } } },
//        "reducedMotion": { "flat": bool, "relief": bool } }
//  - critics.json (the orchestrator, from the two critics' answers):
//      { "critics": [ { "id": "...", "scores": { "<capture>": { "intuitive": n, "beautiful": n,
//            "professional": n, "uau": n } } } ] }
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

function localBars(
  prefix: string,
  seeds: Json[],
  bars: {
    localDisplacementMedian: number;
    localDisplacementP95: number;
    rhoMedian: number;
    rhoP5: number;
  },
  minTopics: number,
  out: BarResult[]
): void {
  const judged = seeds.filter((seed) => (num(get(seed, "local", "topics")) ?? 0) >= minTopics);
  if (judged.length < seeds.length) {
    for (const seed of seeds.filter((s) => !judged.includes(s)))
      out.push(
        reported(
          `${prefix}.local.topics(seed ${String(get(seed, "seed"))})`,
          num(get(seed, "local", "topics")),
          `fewer than ${minTopics} judged topics: reported`
        )
      );
  }
  if (judged.length === 0) return;
  out.push(
    atMost(
      `${prefix}.local.displacement.median`,
      "whole",
      worstMax(judged.map((s) => num(get(s, "local", "localDisplacement", "median")) ?? 0)),
      bars.localDisplacementMedian
    )
  );
  out.push(
    atMost(
      `${prefix}.local.displacement.p95`,
      "whole",
      worstMax(judged.map((s) => num(get(s, "local", "localDisplacement", "p95")) ?? 0)),
      bars.localDisplacementP95
    )
  );
  out.push(
    atLeast(
      `${prefix}.local.rho.median`,
      "whole",
      worstMin(judged.map((s) => num(get(s, "local", "rho", "median")))),
      bars.rhoMedian
    )
  );
  out.push(
    atLeast(
      `${prefix}.local.rho.p5`,
      "whole",
      worstMin(judged.map((s) => num(get(s, "local", "rho", "p5")))),
      bars.rhoP5
    )
  );
}

function qualityBars(prefix: string, reports: Json[], out: BarResult[]): void {
  const c = map3dCriterion.c;
  out.push(
    atLeast(
      `${prefix}.levelOneContiguity`,
      "whole",
      worstMin(reports.map((r) => num(get(r, "levelOneContiguity")))),
      c.levelOneContiguity
    )
  );
  out.push(
    atMost(
      `${prefix}.islandsPerArea.max`,
      "whole",
      worstMax(reports.map((r) => num(get(r, "maxIslandsPerArea")))),
      c.islandsPerArea,
      "exactly 1 for every area"
    )
  );
  out.push(
    exactly(
      `${prefix}.polygons.share`,
      "whole",
      worstMin(reports.map((r) => num(get(r, "polygons", "share")))),
      c.polygonsNestedShare
    )
  );
  out.push(
    atLeast(
      `${prefix}.topicIslands.singleShare`,
      "whole",
      worstMin(reports.map((r) => num(get(r, "topicIslands", "singleIslandShare")))),
      c.topicSingleIslandShare
    )
  );
  out.push(
    atLeast(
      `${prefix}.thinness.share`,
      "whole",
      worstMin(reports.map((r) => num(get(r, "thinness", "share")))),
      c.thinnessShare
    )
  );
}

/** M1's bars from the geometry block's metrics and cost files. */
export function m1Bars(metrics: Json[], cost: Json | null): BarResult[] {
  const out: BarResult[] = [];
  const a1 = map3dCriterion.a1;
  const a2 = map3dCriterion.a2;
  const a4 = map3dCriterion.a4;
  for (const dataset of metrics) {
    const name = String(dataset.dataset);
    const role = String(dataset.role);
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
    // (a1), (a2) on ENV-C, the seed and any further reference dataset.
    const a1Seeds = (get(dataset, "a1") as Json[] | undefined) ?? [];
    const p = `a1.${name}`;
    if (a1Seeds.length === 0) out.push(atMost(`${p}.median`, "whole", null, a1.medianDisplacement));
    else {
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
          worstMax(a1Seeds.map((s) => num(get(s, "displacement", "disparity")) ?? 0)),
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
    }
    const a2Seeds = (get(dataset, "a2") as Json[] | undefined) ?? [];
    const q = `a2.${name}`;
    if (a2Seeds.length === 0) out.push(atMost(`${q}.median`, "whole", null, a2.medianDisplacement));
    else {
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
          worstMax(a2Seeds.map((s) => num(get(s, "displacement", "disparity")) ?? 0)),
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
      localBars(q, a2Seeds, a2, 1, out);
    }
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
    const a4Seeds = (get(dataset, "a4", "seeds") as Json[] | undefined) ?? [];
    const r = `a4.${name}`;
    if (a4Seeds.length === 0) out.push(atMost(`${r}.median`, "whole", null, a4.medianDisplacement));
    else {
      const batches = a4Seeds.flatMap((s) => (get(s, "batches") as Json[] | undefined) ?? []);
      out.push(
        atMost(
          `${r}.batch.median`,
          "whole",
          worstMax(batches.map((b) => num(get(b, "displacement", "touched", "median")) ?? 0)),
          a4.medianDisplacement
        )
      );
      out.push(
        atMost(
          `${r}.batch.p95`,
          "whole",
          worstMax(batches.map((b) => num(get(b, "displacement", "touched", "p95")) ?? 0)),
          a4.p95Displacement
        )
      );
      out.push(
        atMost(
          `${r}.batch.topicNeighbourShare`,
          "whole",
          worstMax(batches.map((b) => num(get(b, "neighbours", "share")) ?? 0)),
          a4.topicNeighbourChangeShare
        )
      );
      const judgedL1 = batches.filter((b) => get(b, "levelOneJudged") === true);
      out.push(
        exactly(
          `${r}.batch.levelOneNeighbourChanges(judged batches)`,
          "whole",
          judgedL1.length === 0
            ? 0
            : worstMax(judgedL1.map((b) => num(get(b, "neighbours", "levelOneChanged")))),
          a4.levelOneNeighbourChanges
        )
      );
      out.push(
        reported(
          `${r}.batch.levelOneNeighbourChanges(operation batches)`,
          worstMax(
            batches
              .filter((b) => get(b, "levelOneJudged") !== true)
              .map((b) => num(get(b, "neighbours", "levelOneChanged")) ?? 0)
          )
        )
      );
      out.push(
        exactly(
          `${r}.polygonsNested.everyStep`,
          "whole",
          worstMin(batches.map((b) => num(get(b, "polygonsNested")))),
          a4.polygonsNestedShare
        )
      );
      localBars(
        r,
        a4Seeds.map((s) => ({ seed: get(s, "seed"), local: get(s, "localPooled") }) as Json),
        a4,
        1,
        out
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
      qualityBars(`c.${name}.full`, [get(dataset, "full", "quality") as Json], out);
      qualityBars(
        `c.${name}.a2L100`,
        a2Seeds.map((s) => get(s, "quality") as Json),
        out
      );
      qualityBars(
        `c.${name}.a4End`,
        a4Seeds.map((s) => get(s, "end", "quality") as Json),
        out
      );
    }
  }
  // (d): the layout and update costs (whole) and the relief's cost (relief only).
  const d = map3dCriterion.d;
  const part = (name: string) => get(cost, "parts", name);
  out.push(
    atMost(
      "d.layout3k.medianSeconds",
      "whole",
      (num(get(part("layout-3k"), "distribution", "median")) ?? Number.NaN) / 1000 || null,
      d.layout3kSeconds
    )
  );
  out.push(
    atMost(
      "d.layout30k.medianSeconds",
      "whole",
      (num(get(part("layout-30k"), "distribution", "median")) ?? Number.NaN) / 1000 || null,
      d.layout30kSeconds
    )
  );
  out.push(
    atMost(
      "d.noteInsert30k.p95Ms",
      "whole",
      num(get(part("note-insert-30k"), "distribution", "p95")),
      d.noteInsertP95Ms
    )
  );
  out.push(
    atMost(
      "d.topicInsert30k.p95Ms",
      "whole",
      num(get(part("topic-insert-30k"), "distribution", "p95")),
      d.topicInsertP95Ms
    )
  );
  out.push(
    atMost(
      "d.relief30k.seconds",
      "relief",
      (num(get(part("relief-30k"), "distribution", "median")) ?? Number.NaN) / 1000 || null,
      d.relief30kSeconds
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

export function m1Verdict(metrics: Json[], cost: Json | null): M1Verdict {
  const bars = m1Bars(metrics, cost);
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

/** The app block's and the critics' bars (M2, M3), from their files; absent numbers are not measured. */
export function appBars(app: Json | null, critics: Json | null): BarResult[] {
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
    for (const tilt of e.tilts) {
      const cell = get(app, "legibility", String(width), String(tilt));
      if (tilt === 60) {
        out.push(reported(`e.${width}.${tilt}.overlaps`, num(get(cell, "overlaps"))));
        continue;
      }
      const scope = tilt === 0 ? "whole" : "relief";
      const id = `e.${width}.${tilt}`;
      out.push(exactly(`${id}.overlaps`, scope, num(get(cell, "overlaps")), e.overlappingLabels));
      if (tilt === 0 || tilt === 45)
        out.push(exactly(`${id}.levelOneAllNamed`, scope, bool(get(cell, "levelOneAllNamed")), 1));
      else out.push(reported(`${id}.levelOneAllNamed`, bool(get(cell, "levelOneAllNamed"))));
      if (tilt === 0 || tilt === 45)
        out.push(
          atLeast(`${id}.coverage`, scope, num(get(cell, "coverage")), e.level2CoverageShare)
        );
      out.push(
        atLeast(`${id}.minGlyphPx`, scope, num(get(cell, "minGlyphPx")), e.minGlyphHeightPx)
      );
      out.push(
        atLeast(`${id}.minVisibility`, scope, num(get(cell, "minVisibility")), e.visibilityShare)
      );
      out.push(exactly(`${id}.contrastPass`, scope, bool(get(cell, "contrastPass")), 1));
    }
  }
  out.push(exactly("e.reducedMotion.flat", "whole", bool(get(app, "reducedMotion", "flat")), 1));
  out.push(
    exactly("e.reducedMotion.relief", "relief", bool(get(app, "reducedMotion", "relief")), 1)
  );
  const list = (get(critics, "critics") as Json[] | undefined) ?? [];
  const f = map3dCriterion.f;
  const groupMin = (critic: Json, captures: readonly number[], axis: string) =>
    worstMin(captures.map((capture) => num(get(critic, "scores", String(capture), axis))));
  for (let k = 0; k < f.critics; k += 1) {
    const critic = list[k] ?? null;
    for (const axis of f.axes) {
      out.push(
        atLeast(
          `f.critic${k + 1}.flat.${axis}`,
          "whole",
          critic ? groupMin(critic, f.flatCaptures, axis) : null,
          f.minScore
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
export async function stageVerdict(runDir: string): Promise<Json> {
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
  const app = await readJson(join(runDir, "app-block.json"));
  const critics = await readJson(join(runDir, "critics.json"));
  const m1 = m1Verdict(metrics, cost);
  let milestone: "M1" | "M2" | "M3";
  let verdict: string;
  const bars = [...m1.bars];
  if (!m1.passed) {
    milestone = "M1";
    verdict = "NO-GO (at M1)";
  } else {
    bars.push(...appBars(app, critics));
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
    missed: bars.filter((b) => b.outcome === "missed").map((b) => `${b.id} (${b.scope})`),
    notMeasured: bars
      .filter((b) => b.outcome === "not-measured")
      .map((b) => `${b.id} (${b.scope})`),
    bars
  };
  await writeFile(join(runDir, "verdict.json"), `${JSON.stringify(out, null, 2)}\n`);
  return out;
}
