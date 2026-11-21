import { readFile, writeFile } from "node:fs/promises";

import { z } from "zod";

import { barIsPercent, evaluateBar, formatBar, parseBar } from "./bar.js";

/**
 * KPI lines (spec 3.8, KpiReport v2): one line per KPI with its id, value, unit, bar, whether it
 * gates and the step of `scripts/nightly/plan.json` that produces it. A gating line is `measured`
 * only when its input was read, belongs to this run and was decided; everything else is `missing`:
 * its value is null, `within` is null and the line says which step should have produced it and why
 * it has nothing. There are no default values: a missing input is never a pass and never a 0.
 *
 * Bars and gating are decided here, by `kpiTable` (spec 4.2), and nowhere else. A read passes the
 * id, the profile, the step and the value, and takes bar and gating from the table. A line file is
 * checked against the table when it is read, so a line cannot carry another bar or another gating
 * flag than the table's. The only overrides are the ones the spec allows (see `gatingMayDiffer`).
 *
 * A percent KPI's value is given to `measured` as a share (0 to 1) and stored in percent points,
 * in this one place; a value outside 0 to 1 is not a share and makes a `missing` line.
 */

export const kpiUnits = [
  "count",
  "percent",
  "minutes",
  "milliseconds",
  "depth",
  "pass",
  "exit-code",
  "dollars"
] as const;
export type KpiUnit = (typeof kpiUnits)[number];

export interface KpiTableRow {
  readonly unit: KpiUnit;
  readonly bar: string;
  readonly gating: boolean;
  /** The card whose code produces the line (T193 reads files and databases; the others emit it). */
  readonly producer: string;
  /** What it measures. */
  readonly title: string;
}

const percent = "percent" as const;
const count = "count" as const;
const ms = "milliseconds" as const;
const minutes = "minutes" as const;

const row = (
  unit: KpiUnit,
  bar: string,
  gating: boolean,
  producer: string,
  title: string
): KpiTableRow => ({ unit, bar, gating, producer, title });

const t193 = "T193";
const t194b = "T194b";

/**
 * Section 4.2's table, one row per line id. `*.replay` ids read the seeded weekly replay's end
 * trees (median over the six evaluation seeds), `*.tree` ids a database's active topic tree (the
 * profiles with no soak report), `*.soak` ids the soak-style report's end-state checks. A kind
 * suffix stands for the kinds the soak records (`naming.rejectedFirst.<kind>`).
 */
export const kpiTable = {
  // First run, gestures, journeys and the tally: the runner and the journeys produce these lines
  // (T194b); the table gives their id, bar and gating so a producer cannot invent another.
  "firstrun.replay1.minutes": row(
    minutes,
    "<=10",
    true,
    t194b,
    "First run, replay 1, T1 - T0 + D (FR2)"
  ),
  "firstrun.replay2.minutes": row(
    minutes,
    "<=10",
    true,
    t194b,
    "First run, replay 2, T1 - T0 + D (FR2)"
  ),
  "import.gestures": row(
    count,
    "<=2",
    true,
    t194b,
    "Import to notes, path gestures: the larger of J1's first run and J2's Add (BASE-J)"
  ),
  "j5.verdict": row(
    "pass",
    "pass",
    true,
    t194b,
    "J5 verdict journey, without the read-back (BASE-J)"
  ),
  "jidle.uncaused": row(
    count,
    "=0",
    true,
    t194b,
    "Idle invocations without a cause (J-idle, BASE-J)"
  ),
  "tally.misses": row(
    count,
    "=0",
    true,
    t194b,
    "Cassette misses of every started step (the tally)"
  ),
  "tally.liveLocalMisses": row(
    count,
    "=0",
    true,
    t194b,
    "Live local misses of every started step (the tally)"
  ),
  "tally.liveRemoteTokens": row(
    count,
    "=0",
    true,
    t194b,
    "Live remote tokens of every started step (the tally)"
  ),
  "tally.realRemoteRows": row(
    count,
    "=0",
    true,
    t194b,
    "Real remote rows of every started step (the tally)"
  ),
  "tally.dollars": row(
    "dollars",
    "=0",
    true,
    t194b,
    "Dollars of every started step, and measured (the tally)"
  ),

  "reachability.tree": row(
    percent,
    "=100%",
    true,
    t193,
    "Every placed item reachable from a root (a database's active tree)"
  ),
  "topicsOnPath.tree": row(
    count,
    "=0",
    true,
    t193,
    "Topics not on a path from the root (a database's active tree)"
  ),
  "reachability.replay": row(
    percent,
    "=100%",
    false,
    t193,
    "Reachability on the weekly replay's end trees, the lowest of the six seeds"
  ),
  "unsorted.replay": row(
    percent,
    "<=2%",
    true,
    t193,
    "Unsorted share from 50 items, weekly replay end trees, median over the six seeds"
  ),
  "shape.replay.meanDepth": row(
    "depth",
    "<=4.5",
    true,
    t193,
    "Mean item depth, weekly replay end trees, median over the six seeds"
  ),
  "shape.replay.fanOutInTarget": row(
    percent,
    ">=80%",
    true,
    t193,
    "Internal nodes at 4-9 children, weekly replay end trees, median over the six seeds"
  ),
  "shape.replay.fanOutLowestSeed": row(
    percent,
    ">=75%",
    true,
    t193,
    "Internal nodes at 4-9 children, the lowest of the six seeds (F2's floor)"
  ),
  "shape.replay.singleChildChains": row(
    count,
    "=0",
    true,
    t193,
    "Single-child chains, weekly replay end trees, the most of any seed"
  ),
  "churn.replay": row(
    percent,
    "<=3%",
    true,
    t193,
    "Maximum weekly churn at the median seed (`aggregateWeekly`)"
  ),
  "unsorted.tree": row(
    percent,
    "<=2%",
    false,
    t193,
    "Unsorted share of a database's active tree (reported)"
  ),
  "shape.tree.meanDepth": row(
    "depth",
    "<=4.5",
    false,
    t193,
    "Mean item depth of a database's active tree (reported)"
  ),
  "shape.tree.fanOutInTarget": row(
    percent,
    ">=80%",
    false,
    t193,
    "Internal nodes at 4-9 children of a database's active tree (reported)"
  ),
  "shape.tree.singleChildChains": row(
    count,
    "=0",
    false,
    t193,
    "Single-child chains of a database's active tree (reported)"
  ),
  "unsorted.soak": row(
    percent,
    "<=2%",
    false,
    t193,
    "Unsorted share at the soak-style end (gating when the plan's soakStyleShapeGating says so)"
  ),
  "shape.soak.meanDepth": row(
    "depth",
    "<=4.5",
    false,
    t193,
    "Mean item depth at the soak-style end (gating by the same flag)"
  ),
  "shape.soak.fanOutInTarget": row(
    percent,
    ">=80%",
    false,
    t193,
    "Internal nodes at 4-9 children at the soak-style end (gating by the same flag)"
  ),
  "shape.soak.singleChildChains": row(
    count,
    "=0",
    false,
    t193,
    "Single-child chains at the soak-style end (gating by the same flag)"
  ),
  "undo.tree.rate": row(
    percent,
    "reported",
    false,
    t193,
    "Undone share of automatic change-sets in the audit window (proxy; real in F7)"
  ),
  "undo.replay.exactShare": row(
    percent,
    "reported",
    false,
    t193,
    "Change-sets of the `--undo-check` replay whose undo restored the dump exactly"
  ),
  "renameDrift.replay": row(
    percent,
    "reported",
    false,
    t193,
    "Topics renamed per week at the configured drift, median seed (F2: 7.4 %, target 2 %)"
  ),
  undoDrill: row(
    "pass",
    "pass",
    true,
    t193,
    "Exact-undo drill: apply, undo, compare digests (soak-style `style-undo-drill`)"
  ),
  "undoDrill.exactShare": row(
    percent,
    "reported",
    false,
    t193,
    "Drills that read exact, of the exact and the failed (soak-style)"
  ),
  "matching.heldOutFound": row(
    count,
    ">=27",
    true,
    t193,
    "Held-out pairs found, of 28 (ENV-F, S0)"
  ),
  "matching.forbiddenFound": row(
    count,
    "=0",
    true,
    t193,
    "Forbidden pairs found, of 35 (ENV-F, S0)"
  ),
  "tpg.minutes": row(
    minutes,
    "<=4",
    true,
    t193,
    "200 notes related, TP-G, MLX ranker, recorded timing (ENV-G)"
  ),
  "e1.blocked": row(
    count,
    "=0",
    true,
    t193,
    "Tasks blocked by another task over the soak-style day (`style-e1`)"
  ),
  "e1.exposure": row(
    count,
    "reported",
    false,
    t193,
    "E1 contention exposure, lane-minutes over the soak-style day"
  ),
  "jobs.stuck": row(
    count,
    "=0",
    true,
    t193,
    "Jobs stuck at the soak-style end (`style-stuck`, 60 minutes)"
  ),
  "jobs.stuck.db": row(
    count,
    "=0",
    false,
    t193,
    "Jobs stuck in a kept database, blocked ones excluded, 60 minutes (reported)"
  ),
  "quarantine.share": row(
    percent,
    "<=1%",
    true,
    t193,
    "Quarantined share of the inputs with a non-skipped attempt, soak-style end"
  ),
  "soakStyle.hostSleeps": row(
    count,
    "reported",
    false,
    t193,
    "Sleep lines of the Mac inside the soak-style run (the runner registers the host event)"
  ),
  pollers: row(count, "=0", true, t193, "rendererSetIntervals + rendererPollLoops, by value"),
  rawPaletteClasses: row(
    count,
    "<=200",
    true,
    t193,
    "Raw palette classes in the renderer (quality ratchet)"
  ),
  "ratchet.exitCode": row(
    "exit-code",
    "reported",
    false,
    t193,
    "The quality ratchet's exit code (it fails on any metric's growth)"
  ),
  "omni.question.p95": row(
    ms,
    "reported",
    false,
    t193,
    "Ask: p95 of the question queries of the omni bench on the ENV-C clone"
  ),
  "omni.search.worstKind.p95": row(
    ms,
    "reported",
    false,
    t193,
    "Locate: the worst p95 of the source, topic, note and entity queries of the omni bench"
  ),
  "cmdk.p95": row(
    ms,
    "reported",
    false,
    t193,
    "Cmd-K service p95 from a key to its paint (the e2e's own bar of 100 ms is not a run bar)"
  ),
  "cmdk.longestInterKeyWait": row(
    ms,
    "reported",
    false,
    t193,
    "Cmd-K: the longest wait between two keys of one query (FU-19; the diagnosis goes to F7)"
  ),
  "cmdk.keysWaitedOver1s": row(
    count,
    "reported",
    false,
    t193,
    "Cmd-K: keys that waited over 1 s for the one before them (FU-19)"
  ),
  "inbox.countMs": row(
    ms,
    "reported",
    false,
    t193,
    "Inbox count cost on ENV-C, median of the timed reads (Q38)"
  ),
  "naming.firstCalls": row(
    count,
    "reported",
    false,
    t193,
    "R4: first calls of the topic-naming jobs"
  ),
  "naming.reasks": row(
    count,
    "reported",
    false,
    t193,
    "R4: re-asks of first calls (shape, bounds and quality together)"
  ),
  "naming.reasksBy.shape": row(
    count,
    "reported",
    false,
    t193,
    "R4: re-asks because the answer's shape was wrong"
  ),
  "naming.reasksBy.bounds": row(
    count,
    "reported",
    false,
    t193,
    "R4: re-asks because a name broke the length bounds"
  ),
  "naming.reasksBy.quality": row(
    count,
    "reported",
    false,
    t193,
    "R4: re-asks because a name failed the quality check"
  ),
  "naming.sameAsParentHidden": row(
    count,
    "reported",
    false,
    t193,
    "R4: names equal to their parent's, hidden from the owner"
  ),
  "naming.rejectedFirst": row(
    count,
    "reported",
    false,
    t193,
    "R4: first-try rejections of one kind (the id ends in the kind)"
  ),
  "naming.rejectedFinal": row(
    count,
    "reported",
    false,
    t193,
    "R4: rejections of one kind kept after the repair (the id ends in the kind)"
  )
} as const satisfies Record<string, KpiTableRow>;

export type KpiTableId = keyof typeof kpiTable;

/** The table row of a line id; ids with a kind suffix (`naming.rejectedFirst.shape`) use their stem. */
export function tableRow(id: string): KpiTableRow {
  const rows = kpiTable as Record<string, KpiTableRow | undefined>;
  const direct = rows[id];
  if (direct) return direct;
  const stem = id.slice(0, id.lastIndexOf("."));
  const byStem = rows[stem];
  if (byStem && (stem === "naming.rejectedFirst" || stem === "naming.rejectedFinal")) return byStem;
  throw new RangeError(`"${id}" is not a KPI of the table (spec 4.2)`);
}

/** Shape and Unsorted of a tree or of the soak-style end: they gate when the plan's flag says so. */
const shapeOverrideIds = new Set<string>([
  "unsorted.tree",
  "shape.tree.meanDepth",
  "shape.tree.fanOutInTarget",
  "shape.tree.singleChildChains",
  "unsorted.soak",
  "shape.soak.meanDepth",
  "shape.soak.fanOutInTarget",
  "shape.soak.singleChildChains"
]);
/** A target that does not apply (under 50 items, no item) is `missing` and does not gate. */
const notApplicableIds = new Set<string>(["reachability.tree", "unsorted.replay"]);

/** Whether a line may carry another gating flag than the table's: the registered overrides only. */
function gatingMayDiffer(line: { id: string; status: string; gating: boolean }): boolean {
  if (shapeOverrideIds.has(line.id)) return true;
  return notApplicableIds.has(line.id) && line.status === "missing" && !line.gating;
}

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
    const issue = (message: string, path: string) =>
      context.addIssue({ code: "custom", message, path: [path] });
    let table: KpiTableRow;
    try {
      table = tableRow(line.id);
    } catch (error) {
      issue((error as Error).message, "id");
      return;
    }
    let bar;
    try {
      bar = parseBar(line.bar);
    } catch (error) {
      issue((error as Error).message, "bar");
      return;
    }
    if (formatBar(bar) !== line.bar)
      issue(`The bar "${line.bar}" is not canonical (${formatBar(bar)})`, "bar");
    if (line.bar !== table.bar)
      issue(`The bar "${line.bar}" is not the table's "${table.bar}" for ${line.id}`, "bar");
    if (line.unit !== table.unit)
      issue(`The unit "${line.unit}" is not the table's "${table.unit}" for ${line.id}`, "unit");
    if (barIsPercent(bar) && line.unit !== "percent")
      issue("A percent bar needs the percent unit", "unit");
    if (line.gating !== table.gating && !gatingMayDiffer(line))
      issue(`${line.id} is ${table.gating ? "gating" : "reported"} in the table`, "gating");
    if (line.gating && bar.kind === "none")
      issue("A gating line needs a bar that judges, not `reported`", "bar");
    if (line.status === "measured" && line.within !== evaluateBar(bar, line.value))
      issue("`within` is not the bar's verdict on the value", "within");
  });

export type KpiLine = z.infer<typeof KpiLineSchema>;
export type MeasuredKpiLine = Extract<KpiLine, { status: "measured" }>;
export type MissingKpiLine = Extract<KpiLine, { status: "missing" }>;

export type Detail = Record<string, number | string | boolean | null>;

export interface LineContext {
  /** The step of `plan.json` that produces the figure. */
  readonly step: string;
  readonly profile?: string | null;
  /**
   * Overrides the table's gating: the soak-style shape and Unsorted (`soakStyleShapeGating`), and a
   * target that does not apply (`false`, with a `missing` line).
   */
  readonly gating?: boolean;
}

function skeleton(id: string, context: LineContext) {
  const row = tableRow(id);
  return {
    id,
    profile: context.profile ?? null,
    step: context.step,
    unit: row.unit,
    bar: formatBar(parseBar(row.bar)),
    gating: context.gating ?? row.gating
  };
}

/** A line with no value: the input was not there, or not this run's, or not decided. */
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

/**
 * A measured line: `within` is the bar's verdict, computed here by the one bar parser. A percent
 * KPI takes a share (0 to 1) and stores percent points; a value that is not finite, or not a share
 * for a percent KPI, gives a `missing` line instead of a thrown error or a wrong pass.
 */
export function measured(
  id: string,
  value: number,
  context: LineContext,
  detail: Detail = {}
): KpiLine {
  const base = skeleton(id, context);
  if (!Number.isFinite(value))
    return missing(id, context, "the value is not a finite number", detail);
  let stored = value;
  if (base.unit === "percent") {
    if (value < 0 || value > 1)
      return missing(id, context, `${value} is not a share between 0 and 1`, detail);
    stored = Number((value * 100).toFixed(6));
  }
  return {
    ...base,
    status: "measured",
    value: stored,
    within: evaluateBar(parseBar(base.bar), stored),
    reason: null,
    detail
  };
}

/** The constructors a producer outside this folder calls: bar and gating come from the table. */
export function measuredLine(
  id: string,
  profile: string | null,
  step: string,
  value: number,
  detail: Detail = {}
): KpiLine {
  return measured(id, value, { step, profile }, detail);
}

export function missingLine(
  id: string,
  profile: string | null,
  step: string,
  reason: string,
  detail: Detail = {}
): MissingKpiLine {
  return missing(id, { step, profile }, reason, detail);
}

/** A line is `ok` for a verdict when it is measured and within its bar (or has no bar). */
export const lineHolds = (line: KpiLine): boolean =>
  line.status === "measured" && line.within !== false;

export interface LineKey {
  readonly id: string;
  readonly profile: string | null;
  readonly step: string;
}

export const lineKeyOf = (key: LineKey): string =>
  `${key.id}\u0000${key.profile ?? ""}\u0000${key.step}`;

export interface GatingProblems {
  /** Expected keys that no line answers. */
  readonly absent: readonly LineKey[];
  /** Expected lines that are not `measured` (and not a legitimate not-applicable line). */
  readonly missing: readonly KpiLine[];
  /** Expected, measured lines that are not within a bar that judges them. */
  readonly outOfBar: readonly KpiLine[];
  /** Gating lines nobody expected that are not measured and within their bar. */
  readonly unexpected: readonly KpiLine[];
  /** Shape and Unsorted lines measured as reported although the plan makes them gate. */
  readonly unregistered: readonly KpiLine[];
  /** Expected keys answered by a target that does not apply (a `missing` line that does not gate): no problem. */
  readonly notApplicable: readonly KpiLine[];
  readonly ok: boolean;
}

/**
 * Whether a line is a legitimate "target does not apply": a `missing` line that does not gate, for
 * the ids the schema lets differ from the table (Unsorted under 50 items, a tree with no item).
 */
export const isNotApplicable = (line: KpiLine): boolean =>
  line.status === "missing" &&
  !line.gating &&
  (notApplicableIds.has(line.id) || shapeOverrideIds.has(line.id));

/**
 * What stops a run from being green on its gating lines. `expected` names every gating line the
 * plan requires, by `(id, profile, step)` (ids repeat per profile). An expected line that is not
 * `measured` with `within === true` is a problem, unless it is a legitimate not-applicable line,
 * which is listed apart. A gating line nobody expected is a problem when it is not ok. Two lines
 * with one key are an error, not a choice. `shapeGating` is the plan's `soakStyleShapeGating`: when
 * true, a shape or Unsorted line measured as reported is a problem ("registered as gating by the
 * plan"), since the schema lets those ids carry either flag.
 */
export function gatingProblems(
  lines: readonly KpiLine[],
  expected: readonly LineKey[],
  shapeGating?: boolean
): GatingProblems {
  const byKey = new Map<string, KpiLine>();
  for (const line of lines) {
    const key = lineKeyOf(line);
    if (byKey.has(key))
      throw new Error(
        `Two KPI lines share the key ${line.id} / ${line.profile ?? "-"} / ${line.step}`
      );
    byKey.set(key, line);
  }
  const absent: LineKey[] = [];
  const missingLines: KpiLine[] = [];
  const outOfBar: KpiLine[] = [];
  const notApplicable: KpiLine[] = [];
  const expectedKeys = new Set(expected.map(lineKeyOf));
  for (const key of expected) {
    const line = byKey.get(lineKeyOf(key));
    if (!line) absent.push(key);
    else if (isNotApplicable(line)) notApplicable.push(line);
    else if (line.status !== "measured") missingLines.push(line);
    else if (line.within !== true) outOfBar.push(line);
  }
  const unexpected = lines.filter(
    (line) =>
      line.gating &&
      !expectedKeys.has(lineKeyOf(line)) &&
      (line.status !== "measured" || line.within !== true)
  );
  const unregistered =
    shapeGating === true
      ? lines.filter(
          (line) => shapeOverrideIds.has(line.id) && line.status === "measured" && !line.gating
        )
      : [];
  return {
    absent,
    missing: missingLines,
    outOfBar,
    unexpected,
    unregistered,
    notApplicable,
    ok:
      absent.length +
        missingLines.length +
        outOfBar.length +
        unexpected.length +
        unregistered.length ===
      0
  };
}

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
