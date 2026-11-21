import { readFile } from "node:fs/promises";

import { z } from "zod";

import { measured, missing, tableRow, type KpiLine, type LineContext } from "./lines.js";

/**
 * The reads over the soak-style step's report (`scripts/soak/report.ts`, with the end-state checks
 * of card T195 in `report-style.ts`).
 *
 * `soakStyleReportSchema` is the ONE local schema of that report, and `parseSoakStyleReport` the ONE
 * function that maps its field names onto `SoakStyleFacts`; nothing else in this folder knows a
 * field name. When T195's exported schema replaces the local one, only these two change.
 *
 * Rules, for every check of the report:
 * - Only the status `pass` or `fail` decides a gating line. Any other status (`review`, `n/a`, an
 *   unknown one) makes the line `missing`, with the check's own `value` text as the reason. A reported
 *   line needs its data, not a status.
 * - A check's `gating` flag is cross-checked against the table (and the plan's
 *   `soakStyleShapeGating` for shape and Unsorted); a disagreement is `missing` ("registration
 *   mismatch"): the table is the authority.
 * - A number the report does not carry is `missing`, never 0.
 * - The report must be this run's: its `run`, its `profile`, and a `generatedAt` not before the
 *   run's start.
 * - A gating line that would pass becomes `missing` when the day was not complete
 *   (`style-complete` not `pass`) and when it was not conclusive (`styleVerdict` `inconclusive`, or
 *   no `host-sleep` pass: a sleep voids what follows). A failing value stays measured.
 */

const dataValue = z.union([z.number(), z.string(), z.boolean(), z.null()]);
const checkSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    gating: z.boolean().optional(),
    value: z.string().optional(),
    data: z.record(z.string(), dataValue).optional()
  })
  .passthrough();

/**
 * The soak-style report: the `checks` by id (`style-complete`, `style-stuck`, `style-quarantine`,
 * `style-e1`, `style-undo-drill`, `style-unsorted`, `style-shape`, `host-sleep`, and `repairs` for
 * R4's naming counts) and the header T195 writes with them.
 */
export const soakStyleReportSchema = z
  .object({
    run: z.string().min(1),
    profile: z.string().min(1),
    generatedAt: z.string().min(1),
    styleVerdict: z.enum(["pass", "fail", "inconclusive"]),
    checks: z.array(checkSchema)
  })
  .passthrough();

type Check = z.infer<typeof checkSchema>;

/** A check as the lines read it: whether it is there, its flag, its status and its own words. */
export interface CheckFacts {
  readonly present: boolean;
  readonly gating: boolean | null;
  readonly status: string | null;
  readonly value: string;
}

export interface SoakStyleFacts {
  readonly run: string;
  readonly profile: string;
  readonly generatedAt: Date;
  readonly styleVerdict: "pass" | "fail" | "inconclusive";
  /** `style-complete`: the day ended by its duration with an end state. */
  readonly complete: CheckFacts;
  /** `host-sleep`: `sleepLines` Sleep lines in the run (`firstSleepAt`, `recordEndsAt`). */
  readonly hostSleep: CheckFacts & {
    readonly sleepLines: number | null;
    readonly firstSleepAt: string | null;
    readonly recordEndsAt: string | null;
  };
  /** `style-stuck`: `count` jobs stuck for more than `thresholdMinutes`. */
  readonly stuck: CheckFacts & {
    readonly count: number | null;
    readonly thresholdMinutes: number | null;
  };
  /** `style-quarantine`: `quarantined` of `inputs`. */
  readonly quarantine: CheckFacts & {
    readonly quarantined: number | null;
    readonly inputs: number | null;
  };
  /**
   * `style-e1`: `blocked` tasks, `lockEvents` lock waits (the check fails on either), `exposure`
   * lane-minutes, `firstFailureAt` the first time one happened.
   */
  readonly e1: CheckFacts & {
    readonly firstFailureAt: string | null;
    readonly blocked: number | null;
    readonly lockEvents: number | null;
    readonly exposure: number | null;
  };
  /** `style-undo-drill`: the drills scheduled, recorded, exact, failed and inconclusive. */
  readonly undo: CheckFacts & {
    readonly firstFailureAt: string | null;
    readonly scheduled: number | null;
    readonly recorded: number | null;
    readonly exact: number | null;
    readonly failed: number | null;
    readonly inconclusive: number | null;
  };
  /** `style-unsorted`: the `share` (0 to 1) of `items` placed items. */
  readonly unsorted: CheckFacts & { readonly share: number | null; readonly items: number | null };
  /** `style-shape`: `meanDepth`, `fanOutInTarget` (a share, 0 to 1), `singleChildChains`, `internalNodes`. */
  readonly shape: CheckFacts & {
    readonly meanDepth: number | null;
    readonly fanOutInTarget: number | null;
    readonly singleChildChains: number | null;
    readonly internalNodes: number | null;
  };
  /** R4's counts by their short key, from the `repairs` check's `naming.*` data; null when it has none. */
  readonly naming: Readonly<Record<string, number>> | null;
}

const number = (check: Check | undefined, key: string): number | null => {
  const value = check?.data?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const text = (check: Check | undefined, key: string): string | null => {
  const value = check?.data?.[key];
  return typeof value === "string" && value !== "" ? value : null;
};

/** Reads the report: null (with the reason) when it is not a soak-style report. */
export function parseSoakStyleReport(
  raw: unknown
): { readonly facts: SoakStyleFacts } | { readonly problem: string } {
  const parsed = soakStyleReportSchema.safeParse(raw);
  if (!parsed.success)
    return {
      problem:
        "the file is not a soak-style report (no styleVerdict, run, profile and generatedAt with checks)"
    };
  const report = parsed.data;
  const generatedAt = new Date(report.generatedAt);
  if (Number.isNaN(generatedAt.getTime()))
    return { problem: "the soak-style report's generatedAt is not a time" };
  const find = (id: string): Check | undefined => report.checks.find((entry) => entry.id === id);
  const facts = (check: Check | undefined): CheckFacts => ({
    present: check !== undefined,
    gating: check?.gating ?? null,
    status: check?.status ?? null,
    value: check?.value ?? ""
  });

  const stuck = find("style-stuck");
  const quarantine = find("style-quarantine");
  const e1 = find("style-e1");
  const undo = find("style-undo-drill");
  const unsorted = find("style-unsorted");
  const shape = find("style-shape");
  const sleep = find("host-sleep");
  const repairs = find("repairs");

  let naming: Record<string, number> | null = null;
  if (repairs?.data && "naming.jobs" in repairs.data) {
    naming = {};
    for (const [key, value] of Object.entries(repairs.data)) {
      if (!key.startsWith("naming.") || typeof value !== "number") continue;
      const short = key.slice("naming.".length);
      naming[
        short === "hiddenParent" ? "sameAsParentHidden" : short.replace(/^reasks\./u, "reasksBy.")
      ] = value;
    }
  }

  return {
    facts: {
      run: report.run,
      profile: report.profile,
      generatedAt,
      styleVerdict: report.styleVerdict,
      complete: facts(find("style-complete")),
      hostSleep: {
        ...facts(sleep),
        sleepLines: number(sleep, "sleepLines"),
        firstSleepAt: text(sleep, "firstSleepAt"),
        recordEndsAt: text(sleep, "recordEndsAt")
      },
      stuck: {
        ...facts(stuck),
        count: number(stuck, "count"),
        thresholdMinutes: number(stuck, "thresholdMinutes")
      },
      quarantine: {
        ...facts(quarantine),
        quarantined: number(quarantine, "quarantined"),
        inputs: number(quarantine, "inputs")
      },
      e1: {
        ...facts(e1),
        blocked: number(e1, "blocked"),
        lockEvents: number(e1, "lockEvents"),
        firstFailureAt: text(e1, "firstFailureAt"),
        exposure: number(e1, "exposure")
      },
      undo: {
        ...facts(undo),
        firstFailureAt: text(undo, "firstFailureAt"),
        scheduled: number(undo, "scheduled"),
        recorded: number(undo, "recorded"),
        exact: number(undo, "exact"),
        failed: number(undo, "failed"),
        inconclusive: number(undo, "inconclusive")
      },
      unsorted: {
        ...facts(unsorted),
        share: number(unsorted, "share"),
        items: number(unsorted, "items")
      },
      shape: {
        ...facts(shape),
        meanDepth: number(shape, "meanDepth"),
        fanOutInTarget: number(shape, "fanOutInTarget"),
        singleChildChains: number(shape, "singleChildChains"),
        internalNodes: number(shape, "internalNodes")
      },
      naming
    }
  };
}

export interface SoakStyleOptions {
  /** The step of `plan.json` that ran the soak-style day. */
  readonly step: string;
  /** The soak run the report must be of (its `run`). */
  readonly run: string;
  /** The profile the report must be of (its `profile`). */
  readonly profile: string;
  /** The report must have been generated at or after this instant. */
  readonly notBefore: Date;
  /** The plan's `soakStyleShapeGating`: whether shape and Unsorted gate at the soak-style end. */
  readonly shapeGating: boolean;
}

const lineIds = [
  "undoDrill",
  "undoDrill.exactShare",
  "e1.blocked",
  "e1.exposure",
  "jobs.stuck",
  "quarantine.share",
  "unsorted.soak",
  "shape.soak.meanDepth",
  "shape.soak.fanOutInTarget",
  "shape.soak.singleChildChains",
  "soakStyle.hostSleeps",
  "naming.reasks"
] as const;

const shapeIds = new Set<string>([
  "unsorted.soak",
  "shape.soak.meanDepth",
  "shape.soak.fanOutInTarget",
  "shape.soak.singleChildChains"
]);

const namingFixed = [
  ["naming.firstCalls", "firstCalls"],
  ["naming.reasks", "reasks"],
  ["naming.reasksBy.shape", "reasksBy.shape"],
  ["naming.reasksBy.bounds", "reasksBy.bounds"],
  ["naming.reasksBy.quality", "reasksBy.quality"],
  ["naming.sameAsParentHidden", "sameAsParentHidden"]
] as const;

/** Every line the report gives, or the same lines all `missing` with the reason when it cannot be read. */
export function soakStyleLines(
  parsed: ReturnType<typeof parseSoakStyleReport>,
  options: SoakStyleOptions
): KpiLine[] {
  const base: LineContext = { step: options.step, profile: "soak-style" };
  const ctxOf = (id: string): LineContext =>
    shapeIds.has(id) ? { ...base, gating: options.shapeGating } : base;
  const allMissing = (reason: string): KpiLine[] =>
    lineIds.map((id) => missing(id, ctxOf(id), reason));

  if ("problem" in parsed) return allMissing(parsed.problem);
  const f = parsed.facts;
  if (f.run !== options.run)
    return allMissing(`the soak-style report is of run "${f.run}", not "${options.run}"`);
  if (f.profile !== options.profile)
    return allMissing(
      `the soak-style report is of profile "${f.profile}", not "${options.profile}"`
    );
  if (f.generatedAt.getTime() < options.notBefore.getTime())
    return allMissing(
      `the soak-style report was generated ${f.generatedAt.toISOString()}, before the run started`
    );

  // What stops a gating line from passing: an incomplete day, and one a host sleep made inconclusive.
  const reasons: string[] = [];
  if (f.complete.status !== "pass")
    reasons.push(
      f.complete.present
        ? "soak-style day incomplete (style-complete is not a pass)"
        : "soak-style day incomplete (the report has no style-complete check)"
    );
  if (f.styleVerdict === "inconclusive" || f.hostSleep.status !== "pass")
    reasons.push(
      f.hostSleep.present
        ? `soak-style day inconclusive: host-sleep ${f.hostSleep.status ?? "unknown"}${f.hostSleep.sleepLines ? ` (${f.hostSleep.sleepLines} sleep line(s))` : ""}`
        : "soak-style day inconclusive: the report has no host-sleep check"
    );
  const demotion = reasons.length > 0 ? reasons.join("; ") : null;
  // `style-complete` and `host-sleep` are themselves registered as gating.
  const registration = (name: string, check: CheckFacts, expected: boolean): string | null =>
    !check.present || check.gating === expected
      ? null
      : `registration mismatch: ${name} says gating ${String(check.gating)}, the table says ${String(expected)}`;
  const guard =
    registration("style-complete", f.complete, true) ??
    registration("host-sleep", f.hostSleep, true);

  const lines: KpiLine[] = [];
  const emit = (line: KpiLine, check: CheckFacts): void => {
    // A gating line that would pass is not read as a pass when the day cannot vouch for it, or when
    // its own check failed: no failure of the producer can read as a pass.
    const passes = line.status === "measured" && line.gating && line.within === true;
    const failed =
      check.status === "fail" ? `check failed: ${check.value || "no value recorded"}` : null;
    const why = guard ?? demotion ?? failed;
    lines.push(
      passes && why ? missing(line.id, { ...base, gating: true }, why, line.detail) : line
    );
  };

  /**
   * Why a line cannot be read from its check, or null. The check must be there and registered as
   * the table says (`checkGating`); a line that gates (`decides`) also needs the check to have
   * decided, which only `pass` and `fail` do.
   */
  const unreadable = (
    name: string,
    check: CheckFacts,
    checkGating: boolean,
    decides: boolean
  ): string | null => {
    if (!check.present) return `the soak-style report has no ${name} check`;
    const mismatch = registration(name, check, checkGating);
    if (mismatch) return mismatch;
    if (decides && check.status !== "pass" && check.status !== "fail")
      return `${name} did not decide (${check.status}): ${check.value || "no value recorded"}`;
    return null;
  };
  const gates = (id: string): boolean => tableRow(id).gating;
  const need = (
    reason: string | null,
    id: string,
    check: CheckFacts,
    build: () => KpiLine | string
  ): void => {
    if (reason) {
      lines.push(missing(id, ctxOf(id), reason));
      return;
    }
    const made = build();
    if (typeof made === "string") lines.push(missing(id, ctxOf(id), made));
    else emit(made, check);
  };

  // The exact-undo drill: the gating line passes when the check's status is pass.
  need(unreadable("style-undo-drill", f.undo, gates("undoDrill"), true), "undoDrill", f.undo, () =>
    measured("undoDrill", f.undo.status === "pass" ? 1 : 0, base, {
      firstFailureAt: f.undo.firstFailureAt,
      exact: f.undo.exact,
      failed: f.undo.failed,
      scheduled: f.undo.scheduled
    })
  );
  need(
    unreadable("style-undo-drill", f.undo, gates("undoDrill"), false),
    "undoDrill.exactShare",
    f.undo,
    () => {
      if (f.undo.exact === null || f.undo.failed === null)
        return "the style-undo-drill check has no exact and failed counts";
      return f.undo.exact + f.undo.failed === 0
        ? "no drill was read exact or failed"
        : measured("undoDrill.exactShare", f.undo.exact / (f.undo.exact + f.undo.failed), base, {
            exact: f.undo.exact,
            failed: f.undo.failed,
            inconclusive: f.undo.inconclusive
          });
    }
  );

  // E1: blocked tasks gate, the exposure is reported.
  need(unreadable("style-e1", f.e1, gates("e1.blocked"), true), "e1.blocked", f.e1, () =>
    // The check fails on a blocked task or a lock wait, so the line counts both.
    f.e1.blocked === null || f.e1.lockEvents === null
      ? "the style-e1 check has no blocked and lockEvents counts"
      : measured("e1.blocked", f.e1.blocked + f.e1.lockEvents, base, {
          blocked: f.e1.blocked,
          lockEvents: f.e1.lockEvents,
          firstFailureAt: f.e1.firstFailureAt
        })
  );
  need(unreadable("style-e1", f.e1, gates("e1.blocked"), false), "e1.exposure", f.e1, () =>
    f.e1.exposure === null
      ? "the style-e1 check has no exposure"
      : measured("e1.exposure", f.e1.exposure, base)
  );

  // Stuck jobs and the quarantine share.
  need(unreadable("style-stuck", f.stuck, gates("jobs.stuck"), true), "jobs.stuck", f.stuck, () => {
    if (f.stuck.count === null) return "the style-stuck check has no count";
    if (f.stuck.thresholdMinutes !== 60)
      return `the style-stuck threshold is ${f.stuck.thresholdMinutes ?? "unknown"} minutes, not 60`;
    return measured("jobs.stuck", f.stuck.count, base, {
      source: "soak report",
      thresholdMinutes: 60
    });
  });
  need(
    unreadable("style-quarantine", f.quarantine, gates("quarantine.share"), true),
    "quarantine.share",
    f.quarantine,
    () => {
      const { quarantined, inputs } = f.quarantine;
      if (quarantined === null || inputs === null)
        return "the style-quarantine check has no quarantined and inputs counts";
      if (inputs === 0) return "the soak-style day made no input with a non-skipped attempt";
      return measured("quarantine.share", quarantined / inputs, base, { quarantined, inputs });
    }
  );

  // Unsorted and shape: reported unless the plan says they gate, and Unsorted does not apply under
  // 50 items (a `missing` line that does not gate).
  const { shapeGating } = options;
  need(
    unreadable(
      "style-unsorted",
      f.unsorted,
      shapeGating,
      // Under 50 items the target does not apply, whatever the check decided.
      shapeGating && !(f.unsorted.items !== null && f.unsorted.items < 50)
    ),
    "unsorted.soak",
    f.unsorted,
    () => {
      // The producer omits `share` under the minimum: the target not applying comes first.
      if (f.unsorted.items !== null && f.unsorted.items < 50)
        return missing(
          "unsorted.soak",
          { ...base, gating: false },
          "target does not apply under 50 items",
          { items: f.unsorted.items }
        );
      if (f.unsorted.share === null || f.unsorted.items === null)
        return "the style-unsorted check has no share and items";
      return measured("unsorted.soak", f.unsorted.share, ctxOf("unsorted.soak"), {
        items: f.unsorted.items
      });
    }
  );
  const shapeReason = (): string | null =>
    unreadable("style-shape", f.shape, shapeGating, shapeGating);
  need(shapeReason(), "shape.soak.meanDepth", f.shape, () =>
    f.shape.meanDepth === null
      ? "the style-shape check has no meanDepth"
      : measured("shape.soak.meanDepth", f.shape.meanDepth, ctxOf("shape.soak.meanDepth"), {
          internalNodes: f.shape.internalNodes
        })
  );
  need(shapeReason(), "shape.soak.fanOutInTarget", f.shape, () =>
    f.shape.fanOutInTarget === null
      ? "the style-shape check has no fanOutInTarget (no internal node below the root)"
      : measured(
          "shape.soak.fanOutInTarget",
          f.shape.fanOutInTarget,
          ctxOf("shape.soak.fanOutInTarget"),
          { internalNodes: f.shape.internalNodes }
        )
  );
  need(shapeReason(), "shape.soak.singleChildChains", f.shape, () =>
    f.shape.singleChildChains === null
      ? "the style-shape check has no singleChildChains"
      : measured(
          "shape.soak.singleChildChains",
          f.shape.singleChildChains,
          ctxOf("shape.soak.singleChildChains")
        )
  );

  // The host's sleeps, for the runner to register as a host event.
  need(
    f.hostSleep.present ? null : "the soak-style report has no host-sleep check",
    "soakStyle.hostSleeps",
    f.hostSleep,
    () =>
      f.hostSleep.sleepLines === null
        ? "the host-sleep check has no sleepLines count"
        : measured("soakStyle.hostSleeps", f.hostSleep.sleepLines, base, {
            firstSleepAt: f.hostSleep.firstSleepAt,
            recordEndsAt: f.hostSleep.recordEndsAt
          })
  );

  // R4's naming counts: a key the report does not carry is missing, not 0.
  if (f.naming) {
    const naming = f.naming;
    for (const [id, key] of namingFixed) {
      const value = naming[key];
      lines.push(
        value === undefined
          ? missing(id, base, `the soak-style report has no naming.${key}`)
          : measured(id, value, base)
      );
    }
    for (const [key, value] of Object.entries(naming).sort(([a], [b]) => a.localeCompare(b))) {
      if (key.startsWith("rejectedFirst.") || key.startsWith("rejectedFinal."))
        lines.push(measured(`naming.${key}`, value, base));
    }
  } else {
    lines.push(
      missing(
        "naming.reasks",
        base,
        "the soak-style report has no naming counts (no topic-name job recorded them)"
      )
    );
  }
  return lines;
}

export async function readSoakStyleLines(
  path: string,
  options: SoakStyleOptions
): Promise<KpiLine[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    const reason =
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? "the soak-style report was not found"
        : "the soak-style report is not valid JSON";
    return soakStyleLines({ problem: reason }, options);
  }
  return soakStyleLines(parseSoakStyleReport(raw), options);
}
