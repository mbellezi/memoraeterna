import { readFile } from "node:fs/promises";

import { z } from "zod";

import { measured, missing, type Detail, type KpiLine, type LineContext } from "./lines.js";

/**
 * The reads over the soak-style step's report (`scripts/soak/report.ts` writes `report.json`: a
 * `checks` list, each check with an `id`, a `status`, a `value` line and, where the check keeps
 * its numbers, a flat `data` record).
 *
 * `parseSoakStyleReport` is the ONE place that knows the report's field names: when the soak-style
 * report (card T195) moves a field, this function is what changes. It reads, by check id:
 *
 *   `undo-drill`      `status`                  pass | fail (anything else: the drill did not decide)
 *   `e1-blocked`      `data.events`             blocked tasks (else 0 unless `status` is `fail`, then
 *                                               the count in `value`, "N blocked task(s)...")
 *                     `data.lockEvents`         lock waits (reported in the detail)
 *                     `data.exposureLaneMinutes`  the contention exposure, lane-minutes over the run
 *   `jobs-stuck`      `data.count`              jobs stuck over an hour
 *   `e2-quarantine`   `data.quarantined`, `data.inputs`  (else the two counts in `value`,
 *                                               "N quarantined of M input(s)")
 *   `repairs`         `data["naming.*"]`        R4's naming counts (`naming.firstCalls`,
 *                                               `naming.reasks`, `naming.reasks.shape|bounds|quality`,
 *                                               `naming.hiddenParent`, `naming.rejectedFirst.<kind>`,
 *                                               `naming.rejectedFinal.<kind>`)
 */

const checkSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    value: z.string().optional(),
    data: z.record(z.string(), z.union([z.number(), z.string()])).optional()
  })
  .passthrough();
const reportSchema = z.object({ checks: z.array(checkSchema) }).passthrough();

type Check = z.infer<typeof checkSchema>;

export interface SoakStyleFacts {
  readonly undoDrill: "pass" | "fail" | "undecided" | null;
  readonly e1: {
    readonly blocked: number | null;
    readonly lockWaits: number | null;
    readonly exposureLaneMinutes: number | null;
  } | null;
  readonly stuckJobs: number | null;
  readonly quarantine: { readonly quarantined: number; readonly inputs: number } | null;
  /** R4's counts by their short key (`firstCalls`, `reasks`, `reasksBy.shape`, `rejectedFirst.<kind>` ...). */
  readonly naming: Readonly<Record<string, number>> | null;
}

const numberOf = (data: Check["data"], key: string): number | null => {
  const value = data?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

/** Reads the facts of a soak-style report; null when the file is not a soak report. */
export function parseSoakStyleReport(raw: unknown): SoakStyleFacts | null {
  const parsed = reportSchema.safeParse(raw);
  if (!parsed.success) return null;
  const check = (id: string): Check | undefined =>
    parsed.data.checks.find((entry) => entry.id === id);

  const drill = check("undo-drill");
  const e1 = check("e1-blocked");
  const stuck = check("jobs-stuck");
  const quarantine = check("e2-quarantine");
  const repairs = check("repairs");

  let blocked = numberOf(e1?.data, "events");
  if (e1 && blocked === null) {
    if (e1.status === "fail") {
      const text = /^(\d+) blocked task/u.exec(e1.value ?? "");
      blocked = text ? Number(text[1]) : null;
    } else blocked = 0;
  }

  let quarantined = numberOf(quarantine?.data, "quarantined");
  let inputs = numberOf(quarantine?.data, "inputs");
  if (quarantine && (quarantined === null || inputs === null)) {
    const text = /^(\d+) quarantined of (\d+) input/u.exec(quarantine.value ?? "");
    quarantined = text ? Number(text[1]) : null;
    inputs = text ? Number(text[2]) : null;
  }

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
    undoDrill: drill
      ? drill.status === "pass"
        ? "pass"
        : drill.status === "fail"
          ? "fail"
          : "undecided"
      : null,
    e1: e1
      ? {
          blocked,
          lockWaits: numberOf(e1.data, "lockEvents"),
          exposureLaneMinutes: numberOf(e1.data, "exposureLaneMinutes")
        }
      : null,
    stuckJobs: stuck ? numberOf(stuck.data, "count") : null,
    quarantine: quarantined !== null && inputs !== null ? { quarantined, inputs } : null,
    naming
  };
}

const namingFixed = [
  ["naming.firstCalls", "firstCalls"],
  ["naming.reasks", "reasks"],
  ["naming.reasksBy.shape", "reasksBy.shape"],
  ["naming.reasksBy.bounds", "reasksBy.bounds"],
  ["naming.reasksBy.quality", "reasksBy.quality"],
  ["naming.sameAsParentHidden", "sameAsParentHidden"]
] as const;

/**
 * Everything the soak-style report gives: the undo drill, E1's blocked count and exposure, stuck
 * jobs, the quarantine share and R4's naming counts. `facts` null means no readable report.
 */
export function soakStyleLines(
  facts: SoakStyleFacts | null,
  step: string,
  problem = "the soak-style report was not found"
): KpiLine[] {
  const ctx: LineContext = { step, profile: "soak-style" };
  const none = (id: string, reason: string) => missing(id, ctx, reason);
  const why = (what: string) => (facts === null ? problem : `the soak-style report has no ${what}`);
  const lines: KpiLine[] = [];

  lines.push(
    facts?.undoDrill === "pass" || facts?.undoDrill === "fail"
      ? measured("undoDrill", facts.undoDrill === "pass" ? 1 : 0, ctx)
      : none(
          "undoDrill",
          facts?.undoDrill === "undecided"
            ? "the undo drill check did not decide (neither pass nor fail)"
            : why("undo-drill check")
        )
  );

  const e1Detail = (e1: NonNullable<SoakStyleFacts["e1"]>): Detail => ({
    lockWaits: e1.lockWaits
  });
  lines.push(
    facts?.e1 && facts.e1.blocked !== null
      ? measured("e1.blocked", facts.e1.blocked, ctx, e1Detail(facts.e1))
      : none("e1.blocked", why("e1-blocked check with a blocked count")),
    facts?.e1 && facts.e1.exposureLaneMinutes !== null
      ? measured("e1.exposure", facts.e1.exposureLaneMinutes, ctx)
      : none("e1.exposure", why("e1-blocked exposure (data.exposureLaneMinutes)"))
  );

  lines.push(
    facts?.stuckJobs !== null && facts?.stuckJobs !== undefined
      ? measured("jobs.stuck", facts.stuckJobs, ctx, { source: "soak report" })
      : none("jobs.stuck", why("jobs-stuck check")),
    facts?.quarantine
      ? facts.quarantine.inputs === 0
        ? none("quarantine.share", "the soak-style day made no input with a non-skipped attempt")
        : measured(
            "quarantine.share",
            Number(((facts.quarantine.quarantined / facts.quarantine.inputs) * 100).toFixed(6)),
            ctx,
            { quarantined: facts.quarantine.quarantined, inputs: facts.quarantine.inputs }
          )
      : none("quarantine.share", why("e2-quarantine check with its counts"))
  );

  if (facts?.naming) {
    const naming = facts.naming;
    for (const [id, key] of namingFixed) lines.push(measured(id, naming[key] ?? 0, ctx));
    for (const [key, value] of Object.entries(naming).sort(([a], [b]) => a.localeCompare(b))) {
      if (key.startsWith("rejectedFirst.") || key.startsWith("rejectedFinal."))
        lines.push(measured(`naming.${key}`, value, ctx));
    }
  } else {
    lines.push(
      none(
        "naming.reasks",
        facts === null
          ? problem
          : "the soak-style report has no naming counts (no topic-name job recorded them)"
      )
    );
  }
  return lines;
}

export async function readSoakStyleLines(path: string, step: string): Promise<KpiLine[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    const reason =
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? "the soak-style report was not found"
        : "the soak-style report is not valid JSON";
    return soakStyleLines(null, step, reason);
  }
  const facts = parseSoakStyleReport(raw);
  return soakStyleLines(facts, step, "the file is not a soak report (no checks list)");
}
