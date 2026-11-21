import { readFile, writeFile } from "node:fs/promises";

import { z } from "zod";

import { barIsPercent, evaluateBar, formatBar, parseBar } from "./bar.js";

/**
 * KPI lines (spec 3.8, KpiReport v2): one line per KPI with its id, value, unit, bar, whether it
 * gates and the step of `scripts/nightly/plan.json` that produces it. A KPI whose input is missing
 * is a `missing` line, never a pass and never a 0: its value is null, `within` is null and the
 * line names the step that should have produced it and why it has nothing.
 *
 * Bars and gating are decided here, by `kpiTable` (spec 4.2), and nowhere else: a read passes the
 * id, the step and the profile, and takes the rest from the table. The only override is the one
 * the spec itself allows: shape and Unsorted on the soak-style end state gate when the plan says so
 * (`soakStyleShapeGating`, set once by the rehearsal), which a read passes as `gating`.
 */

export const kpiUnits = [
  "count",
  "percent",
  "minutes",
  "milliseconds",
  "depth",
  "pass",
  "exit-code"
] as const;
export type KpiUnit = (typeof kpiUnits)[number];

export interface KpiTableRow {
  readonly unit: KpiUnit;
  readonly bar: string;
  readonly gating: boolean;
  /** What it measures and where the spec registers it. */
  readonly title: string;
}

const percent = "percent" as const;
const count = "count" as const;
const ms = "milliseconds" as const;

/**
 * Section 4.2's table, one row per line id. `*.replay` ids read the seeded weekly replay's end
 * trees (median over the six evaluation seeds), `*.tree` ids a database's active topic tree.
 * A `{kind}` suffix stands for the kinds the soak records (`naming.rejectedFirst.<kind>`).
 */
export const kpiTable = {
  "reachability.tree": {
    unit: percent,
    bar: "=100%",
    gating: true,
    title: "Every placed item reachable from a root (a database's active tree)"
  },
  "topicsOnPath.tree": {
    unit: count,
    bar: "=0",
    gating: true,
    title: "Topics not on a path from the root (a database's active tree)"
  },
  "reachability.replay": {
    unit: percent,
    bar: "=100%",
    gating: false,
    title: "Reachability on the weekly replay's end trees, the lowest of the six seeds"
  },
  "unsorted.replay": {
    unit: percent,
    bar: "<=2%",
    gating: true,
    title: "Unsorted share from 50 items, weekly replay end trees, median over the six seeds"
  },
  "shape.replay.meanDepth": {
    unit: "depth",
    bar: "<=4.5",
    gating: true,
    title: "Mean item depth, weekly replay end trees, median over the six seeds"
  },
  "shape.replay.fanOutInTarget": {
    unit: percent,
    bar: ">=80%",
    gating: true,
    title: "Internal nodes at 4-9 children, weekly replay end trees, median over the six seeds"
  },
  "shape.replay.singleChildChains": {
    unit: count,
    bar: "=0",
    gating: true,
    title: "Single-child chains, weekly replay end trees, the most of any seed"
  },
  "churn.replay": {
    unit: percent,
    bar: "<=3%",
    gating: true,
    title: "Maximum weekly churn at the median seed (`aggregateWeekly`)"
  },
  "unsorted.tree": {
    unit: percent,
    bar: "<=2%",
    gating: false,
    title:
      "Unsorted share of a database's active tree (reported; the soak-style end gates on a flag)"
  },
  "shape.tree.meanDepth": {
    unit: "depth",
    bar: "<=4.5",
    gating: false,
    title: "Mean item depth of a database's active tree (reported)"
  },
  "shape.tree.fanOutInTarget": {
    unit: percent,
    bar: ">=80%",
    gating: false,
    title: "Internal nodes at 4-9 children of a database's active tree (reported)"
  },
  "shape.tree.singleChildChains": {
    unit: count,
    bar: "=0",
    gating: false,
    title: "Single-child chains of a database's active tree (reported)"
  },
  "undo.tree.rate": {
    unit: percent,
    bar: "reported",
    gating: false,
    title: "Undone share of automatic change-sets in the audit window (proxy; real in F7)"
  },
  "undo.replay.exactShare": {
    unit: percent,
    bar: "reported",
    gating: false,
    title: "Change-sets of the `--undo-check` replay whose undo restored the dump exactly"
  },
  "renameDrift.replay": {
    unit: percent,
    bar: "reported",
    gating: false,
    title: "Topics renamed per week at the configured drift, median seed (F2: 7.4 %, target 2 %)"
  },
  undoDrill: {
    unit: "pass",
    bar: "pass",
    gating: true,
    title: "Exact-undo drill: apply, undo, compare digests (soak-style)"
  },
  "matching.heldOutFound": {
    unit: count,
    bar: ">=27",
    gating: true,
    title: "Held-out pairs found, of 28 (ENV-F, S0)"
  },
  "matching.forbiddenFound": {
    unit: count,
    bar: "=0",
    gating: true,
    title: "Forbidden pairs found, of 35 (ENV-F, S0)"
  },
  "tpg.minutes": {
    unit: "minutes",
    bar: "<=4",
    gating: true,
    title: "200 notes related, TP-G, MLX ranker, recorded timing (ENV-G)"
  },
  "e1.blocked": {
    unit: count,
    bar: "=0",
    gating: true,
    title: "Tasks blocked by another task over the soak-style day"
  },
  "e1.exposure": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "E1 contention exposure, lane-minutes over the soak-style day"
  },
  "jobs.stuck": {
    unit: count,
    bar: "=0",
    gating: true,
    title: "Jobs stuck at the soak-style end (running or queued overdue past the threshold)"
  },
  "quarantine.share": {
    unit: percent,
    bar: "<=1%",
    gating: true,
    title: "Quarantined share of the inputs with a non-skipped attempt, soak-style end"
  },
  pollers: {
    unit: count,
    bar: "=0",
    gating: true,
    title: "rendererSetIntervals + rendererPollLoops, by value"
  },
  rawPaletteClasses: {
    unit: count,
    bar: "<=200",
    gating: true,
    title: "Raw palette classes in the renderer (quality ratchet)"
  },
  "ratchet.exitCode": {
    unit: "exit-code",
    bar: "reported",
    gating: false,
    title: "The quality ratchet's exit code (it fails on any metric's growth)"
  },
  "omni.ask.p95": {
    unit: ms,
    bar: "reported",
    gating: false,
    title: "Ask: p95 of the question queries of the omni bench on the ENV-C clone"
  },
  "omni.locate.p95": {
    unit: ms,
    bar: "reported",
    gating: false,
    title: "Locate: the worst p95 of the source, topic, note and entity queries of the omni bench"
  },
  "cmdk.p95": {
    unit: ms,
    bar: "reported",
    gating: false,
    title:
      "Cmd-K service p95 from a key to its paint (the e2e's own bar of 100 ms is not a run bar)"
  },
  "cmdk.longestInterKeyWait": {
    unit: ms,
    bar: "reported",
    gating: false,
    title: "Cmd-K: the longest wait between two keys of one query (FU-19; the diagnosis goes to F7)"
  },
  "cmdk.keysWaitedOver1s": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "Cmd-K: keys that waited over 1 s for the one before them (FU-19)"
  },
  "inbox.countMs": {
    unit: ms,
    bar: "reported",
    gating: false,
    title: "Inbox count cost on ENV-C, median of the timed reads (Q38)"
  },
  "naming.firstCalls": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "R4: first calls of the topic-naming jobs"
  },
  "naming.reasks": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "R4: re-asks of first calls (shape, bounds and quality together)"
  },
  "naming.reasksBy.shape": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "R4: re-asks because the answer's shape was wrong"
  },
  "naming.reasksBy.bounds": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "R4: re-asks because a name broke the length bounds"
  },
  "naming.reasksBy.quality": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "R4: re-asks because a name failed the quality check"
  },
  "naming.sameAsParentHidden": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "R4: names equal to their parent's, hidden from the owner"
  },
  "naming.rejectedFirst": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "R4: first-try rejections of one kind (the id ends in the kind)"
  },
  "naming.rejectedFinal": {
    unit: count,
    bar: "reported",
    gating: false,
    title: "R4: rejections of one kind kept after the repair (the id ends in the kind)"
  }
} as const satisfies Record<string, KpiTableRow>;

export type KpiTableId = keyof typeof kpiTable;

const kpiLineBase = {
  id: z.string().min(1),
  /** The profile or tree the figure was read from (`env-c`, `soak-style`, `replay`), or null. */
  profile: z.string().min(1).nullable(),
  /** The step of `scripts/nightly/plan.json` that produces the figure. */
  step: z.string().min(1),
  unit: z.enum(kpiUnits),
  /** A bar string, canonical: `parseBar` reads it, `formatBar` writes it. */
  bar: z.string(),
  gating: z.boolean(),
  /** Small facts behind the value: counts and shares only, never an identifier or a text. */
  detail: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()]))
};

export const KpiLineSchema = z
  .discriminatedUnion("status", [
    z
      .object({
        ...kpiLineBase,
        status: z.literal("measured"),
        value: z.number().finite(),
        within: z.boolean().nullable(),
        reason: z.null()
      })
      .strict(),
    z
      .object({
        ...kpiLineBase,
        status: z.literal("missing"),
        value: z.null(),
        within: z.null(),
        reason: z.string().min(1)
      })
      .strict()
  ])
  .superRefine((line, context) => {
    let bar;
    try {
      bar = parseBar(line.bar);
    } catch (error) {
      context.addIssue({ code: "custom", message: (error as Error).message, path: ["bar"] });
      return;
    }
    if (formatBar(bar) !== line.bar)
      context.addIssue({
        code: "custom",
        message: `The bar "${line.bar}" is not canonical (${formatBar(bar)})`,
        path: ["bar"]
      });
    if (barIsPercent(bar) && line.unit !== "percent")
      context.addIssue({
        code: "custom",
        message: "A percent bar needs the percent unit",
        path: ["unit"]
      });
    if (line.status === "measured" && line.within !== evaluateBar(bar, line.value))
      context.addIssue({
        code: "custom",
        message: "`within` is not the bar's verdict on the value",
        path: ["within"]
      });
  });

export type KpiLine = z.infer<typeof KpiLineSchema>;
export type MeasuredKpiLine = Extract<KpiLine, { status: "measured" }>;
export type MissingKpiLine = Extract<KpiLine, { status: "missing" }>;

export type Detail = Record<string, number | string | boolean | null>;

export interface LineContext {
  /** The step of `plan.json` that produces the figure. */
  readonly step: string;
  readonly profile?: string | null;
  /** Overrides the table's gating: only for the soak-style shape and Unsorted (see the header). */
  readonly gating?: boolean;
}

/** The table row of a line id; ids with a kind suffix (`naming.rejectedFirst.shape`) use their stem. */
export function tableRow(id: string): KpiTableRow {
  const direct = (kpiTable as Record<string, KpiTableRow | undefined>)[id];
  if (direct) return direct;
  const stem = id.slice(0, id.lastIndexOf("."));
  const byStem = (kpiTable as Record<string, KpiTableRow | undefined>)[stem];
  if (byStem && (stem === "naming.rejectedFirst" || stem === "naming.rejectedFinal")) return byStem;
  throw new RangeError(`"${id}" is not a KPI of the table (spec 4.2)`);
}

function skeleton(id: string, context: LineContext) {
  const row = tableRow(id);
  const bar = formatBar(parseBar(row.bar));
  return {
    id,
    profile: context.profile ?? null,
    step: context.step,
    unit: row.unit,
    bar,
    gating: context.gating ?? row.gating
  };
}

/** A measured line: `within` is the bar's verdict, computed here by the one bar parser. */
export function measured(
  id: string,
  value: number,
  context: LineContext,
  detail: Detail = {}
): MeasuredKpiLine {
  if (!Number.isFinite(value)) throw new RangeError(`${id}: the value is not a finite number`);
  const base = skeleton(id, context);
  return {
    ...base,
    status: "measured",
    value,
    within: evaluateBar(parseBar(base.bar), value),
    reason: null,
    detail
  };
}

/** A line with no value: the input was not there. Never a pass, never a 0. */
export function missing(
  id: string,
  context: LineContext,
  reason: string,
  detail: Detail = {}
): MissingKpiLine {
  return {
    ...skeleton(id, context),
    status: "missing",
    value: null,
    within: null,
    reason: reason.trim() === "" ? "no reason recorded" : reason,
    detail
  };
}

/** A line is `ok` for a verdict when it is measured and within its bar (or has no bar). */
export const lineHolds = (line: KpiLine): boolean =>
  line.status === "measured" && line.within !== false;

export function parseKpiLines(raw: unknown): KpiLine[] {
  return z.array(KpiLineSchema).parse(raw);
}

/** `{ "schema": "memora-kpi-lines/v1", "lines": [...] }`: what a step leaves for the run record. */
export const kpiLinesSchemaId = "memora-kpi-lines/v1";

export async function writeKpiLines(path: string, lines: readonly KpiLine[]): Promise<void> {
  parseKpiLines(lines);
  await writeFile(path, `${JSON.stringify({ schema: kpiLinesSchemaId, lines }, null, 2)}\n`);
}

export async function readKpiLines(path: string): Promise<KpiLine[]> {
  const file = z
    .object({ schema: z.literal(kpiLinesSchemaId), lines: z.array(z.unknown()) })
    .parse(JSON.parse(await readFile(path, "utf8")));
  return parseKpiLines(file.lines);
}
