import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { RematchSummarySchema } from "../../apps/desktop/src/main/services/dev/relations-rematch-summary.js";

import { measured, missing, type KpiLine, type LineContext } from "./lines.js";

/**
 * The reads over the report files of the steps that are not a database: the matching fixture
 * (ENV-F, S0), TP-G's timing, the quality ratchet, the omni bench (Ask and locate) and the Cmd-K
 * latency journey. Each has a pure function over the parsed content and an async one over a path;
 * a file that is not there, or not what it should be, makes its lines MISSING with the reason.
 *
 * Every file but the ratchet's is checked for its identity: the profile it was read from must be
 * the expected one, and it must be newer than the run's start (`notBefore`): the file's own time
 * stamp where it has one (matching `context.generatedAt`, the re-match `startedAt`, the bench `at`),
 * its modification time where it has none (the Cmd-K journey's files). An older or foreign file
 * gives MISSING lines, never a figure.
 */

/** What identifies a report as this run's: where it was read from, and since when it may date. */
export interface FileIdentity {
  readonly step: string;
  /** The profile the file must have been read from. */
  readonly profile: string;
  /** Files older than the run's start are not its. */
  readonly notBefore: Date;
}

/** Why a file of this time and profile is not this run's, or null when it is. */
function notThisRun(
  identity: FileIdentity,
  found: { profile: string | null | undefined; at: Date | null; what: string }
): string | null {
  if (found.profile !== identity.profile)
    return `${found.what} was read from ${found.profile ? `"${found.profile}"` : "no named profile"}, not "${identity.profile}"`;
  if (found.at === null || Number.isNaN(found.at.getTime()))
    return `${found.what} has no time stamp to tell it from an earlier run's`;
  if (found.at.getTime() < identity.notBefore.getTime())
    return `${found.what} dates from ${found.at.toISOString()}, before the run started`;
  return null;
}

type Json = { ok: true; value: unknown } | { ok: false; reason: string };

async function readJson(path: string, what: string): Promise<Json> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { ok: false, reason: `${what} not found` };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, reason: `${what} is not valid JSON` };
  }
}

const context = (step: string, profile: string | null = null): LineContext => ({ step, profile });

const allMissing = (ids: readonly string[], ctx: LineContext, reason: string): KpiLine[] =>
  ids.map((id) => missing(id, ctx, reason));

// --- The matching fixture (ENV-F, S0) -----------------------------------------------------------

const matchingIds = ["matching.heldOutFound", "matching.forbiddenFound"] as const;
/** The fixture's held-out and forbidden pairs: another total is another fixture. */
export const matchingTotals = { expected: 28, forbidden: 35 } as const;

const gateSchema = z
  .object({ pass: z.boolean().nullable(), total: z.number(), evaluable: z.number() })
  .passthrough();
const matchingSchema = z
  .object({
    format: z.literal("memora-golden-matching-evaluation"),
    context: z
      .object({ label: z.string().nullable().optional(), generatedAt: z.string().optional() })
      .passthrough()
      .optional(),
    exit: z
      .object({
        expected: gateSchema.extend({ found: z.number() }),
        forbidden: gateSchema.extend({ accepted: z.number() })
      })
      .passthrough()
  })
  .passthrough();

/**
 * The held-out pairs found (27 of 28) and the forbidden ones found (0 of 35) of
 * `evaluate-matching.ts`, run with `--label <the profile>`: the file's `context.label` is its
 * identity and `context.generatedAt` its time.
 */
export function matchingLines(raw: unknown, identity: FileIdentity): KpiLine[] {
  const ctx = context(identity.step, "env-f");
  const parsed = matchingSchema.safeParse(raw);
  if (!parsed.success)
    return allMissing(
      matchingIds,
      ctx,
      "the file is not a matching evaluation (memora-golden-matching-evaluation)"
    );
  const stamp = parsed.data.context?.generatedAt;
  const foreign = notThisRun(identity, {
    profile: parsed.data.context?.label,
    at: stamp === undefined ? null : new Date(stamp),
    what: "the matching evaluation"
  });
  if (foreign) return allMissing(matchingIds, ctx, foreign);
  const { expected, forbidden } = parsed.data.exit;
  if (expected.total !== matchingTotals.expected || forbidden.total !== matchingTotals.forbidden)
    return allMissing(
      matchingIds,
      ctx,
      `the fixture has ${expected.total} held-out and ${forbidden.total} forbidden pairs, not ${matchingTotals.expected} and ${matchingTotals.forbidden}`
    );
  const undecided = (gate: { pass: boolean | null; note?: unknown }) =>
    typeof gate.note === "string" && gate.note !== ""
      ? gate.note
      : "the evaluation did not decide it";
  return [
    expected.pass === null
      ? missing("matching.heldOutFound", ctx, undecided(expected))
      : measured("matching.heldOutFound", expected.found, ctx, {
          total: expected.total,
          evaluable: expected.evaluable
        }),
    forbidden.pass === null
      ? missing("matching.forbiddenFound", ctx, undecided(forbidden))
      : measured("matching.forbiddenFound", forbidden.accepted, ctx, {
          total: forbidden.total,
          evaluable: forbidden.evaluable
        })
  ];
}

export async function readMatchingLines(path: string, identity: FileIdentity): Promise<KpiLine[]> {
  const file = await readJson(path, "the matching evaluation");
  return file.ok
    ? matchingLines(file.value, identity)
    : allMissing(matchingIds, context(identity.step, "env-f"), file.reason);
}

// --- TP-G ---------------------------------------------------------------------------------------

/**
 * W, the span of 200 notes in minutes, from the `summary.json` a relation re-match wrote, parsed
 * through the producer's own schema. The timing is the bar's only when it is a real one: a live
 * run, a recording, or a replay with the recorded timing; a replay without it is not a latency.
 * The run must be of the expected profile (`profile.name` or `profile.kind`) and start after the
 * run's start.
 */
export function tpgLines(raw: unknown, identity: FileIdentity): KpiLine[] {
  const ctx = context(identity.step, "env-g");
  const id = "tpg.minutes";
  const parsed = RematchSummarySchema.safeParse(raw);
  if (!parsed.success) return [missing(id, ctx, "the file is not a relation re-match summary")];
  const summary = parsed.data;
  const named = [summary.profile.name, summary.profile.kind].includes(identity.profile)
    ? identity.profile
    : summary.profile.name;
  const foreign = notThisRun(identity, {
    profile: named,
    at: new Date(summary.startedAt),
    what: "the re-match summary"
  });
  if (foreign) return [missing(id, ctx, foreign)];
  if (summary.outcome !== "completed")
    return [missing(id, ctx, `the re-match ended "${summary.outcome}", not completed`)];
  const { cassette, clock } = summary;
  const real = cassette === null || cassette.mode === "record" || cassette.timing === "recorded";
  if (!real)
    return [
      missing(
        id,
        ctx,
        "the re-match replayed a cassette without its recorded timing: the durations are not latencies"
      )
    ];
  if (clock.normalized200Ms === null)
    return [missing(id, ctx, "the summary has no timed span (no relation was committed)")];
  return [
    measured(id, Number((clock.normalized200Ms / 60_000).toFixed(4)), ctx, {
      rawMinutes: clock.rawMs === null ? null : Number((clock.rawMs / 60_000).toFixed(4)),
      notesReleased: clock.notesReleased,
      timing: cassette === null ? "live" : (cassette.timing ?? cassette.mode)
    })
  ];
}

export async function readTpgLines(path: string, identity: FileIdentity): Promise<KpiLine[]> {
  const file = await readJson(path, "the re-match summary");
  return file.ok
    ? tpgLines(file.value, identity)
    : [missing("tpg.minutes", context(identity.step, "env-g"), file.reason)];
}

// --- The quality ratchet ------------------------------------------------------------------------

const ratchetLine = /^\s+(?:ok|FAIL|improved|MISSING|recorded)\s+(\w+):\s+(?:current\s+)?(\d+)/gmu;
/** `--update` prints `lowered   name: 30 -> 26`: the count now is the last one. */
const ratchetLowered = /^\s+lowered\s+(\w+):\s+\d+\s+->\s+(\d+)/gmu;

/** What `node scripts/quality-ratchet.mjs` printed: metric name to its current count. */
export function parseRatchetOutput(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const pattern of [ratchetLine, ratchetLowered])
    for (const match of text.matchAll(pattern)) counts.set(match[1] as string, Number(match[2]));
  return counts;
}

/**
 * Pollers (`rendererSetIntervals` + `rendererPollLoops`, by value), the raw palette classes and the
 * ratchet's exit code, from its output and its exit status (null: the status was not recorded).
 */
export function ratchetLines(
  output: string | null,
  exitCode: number | null,
  step: string
): KpiLine[] {
  const ctx = context(step, "tree");
  const exit =
    exitCode === null
      ? missing("ratchet.exitCode", ctx, "the ratchet's exit status was not recorded")
      : measured("ratchet.exitCode", exitCode, ctx);
  if (output === null)
    return [
      missing("pollers", ctx, "the ratchet's output was not recorded"),
      missing("rawPaletteClasses", ctx, "the ratchet's output was not recorded"),
      exit
    ];
  const counts = parseRatchetOutput(output);
  const need = (names: readonly string[]): string | null => {
    const absent = names.filter((name) => !counts.has(name));
    return absent.length === 0 ? null : `the ratchet's output has no line for ${absent.join(", ")}`;
  };
  const pollerNames = ["rendererSetIntervals", "rendererPollLoops"] as const;
  const pollersMissing = need(pollerNames);
  const palette = need(["rawPaletteClasses"]);
  return [
    pollersMissing
      ? missing("pollers", ctx, pollersMissing)
      : measured(
          "pollers",
          (counts.get("rendererSetIntervals") as number) +
            (counts.get("rendererPollLoops") as number),
          ctx,
          {
            rendererSetIntervals: counts.get("rendererSetIntervals") as number,
            rendererPollLoops: counts.get("rendererPollLoops") as number
          }
        ),
    palette
      ? missing("rawPaletteClasses", ctx, palette)
      : measured("rawPaletteClasses", counts.get("rawPaletteClasses") as number, ctx),
    exit
  ];
}

export async function readRatchetLines(
  paths: { output: string; exitCode?: string },
  step: string
): Promise<KpiLine[]> {
  const read = async (path: string): Promise<string | null> => {
    try {
      return await readFile(path, "utf8");
    } catch {
      return null;
    }
  };
  const output = await read(paths.output);
  const statusText = paths.exitCode === undefined ? null : await read(paths.exitCode);
  const status = statusText === null ? Number.NaN : Number(statusText.trim());
  return ratchetLines(output, Number.isInteger(status) ? status : null, step);
}

// --- The omni bench: Ask and locate -------------------------------------------------------------

const omniIds = ["omni.question.p95", "omni.search.worstKind.p95"] as const;
/** The query kinds that locate an object by its title; `question` is Ask's. */
const locateKinds = ["source", "topic", "note", "entity"] as const;

const spreadSchema = z
  .object({ count: z.number().nullable().optional(), p95: z.number().nullable() })
  .passthrough();
const omniSchema = z
  .object({
    bench: z.literal("omni"),
    profile: z.string().optional(),
    at: z.string().optional(),
    runs: z.number().optional(),
    latencyMs: z
      .object({ all: spreadSchema, byKind: z.record(z.string(), spreadSchema) })
      .passthrough()
  })
  .passthrough();

/**
 * The p95 of the question queries (`omni.question.p95`, Ask's) and the worst p95 of the four
 * locating kinds (`omni.search.worstKind.p95`; a p95 cannot be merged across kinds, and the worst
 * one is what a person meets), both in milliseconds, from the JSON `scripts/bench/omni-bench.ts`
 * wrote on the ENV-C clone (`profile` is the clone's folder name, `at` its time).
 */
export function omniLines(raw: unknown, identity: FileIdentity): KpiLine[] {
  const ctx = context(identity.step, "env-c");
  const parsed = omniSchema.safeParse(raw);
  if (!parsed.success) return allMissing(omniIds, ctx, "the file is not an omni bench report");
  const foreign = notThisRun(identity, {
    profile: parsed.data.profile,
    at: parsed.data.at === undefined ? null : new Date(parsed.data.at),
    what: "the omni bench report"
  });
  if (foreign) return allMissing(omniIds, ctx, foreign);
  const { byKind, all } = parsed.data.latencyMs;
  const detail = { allP95: all.p95, runs: parsed.data.runs ?? null };
  const question = byKind.question?.p95;
  const locating = locateKinds.flatMap((kind) => {
    const p95 = byKind[kind]?.p95;
    return typeof p95 === "number" ? [{ kind, p95 }] : [];
  });
  const worst = locating.toSorted((a, b) => b.p95 - a.p95)[0];
  return [
    typeof question === "number"
      ? measured("omni.question.p95", question, ctx, detail)
      : missing("omni.question.p95", ctx, "the bench has no question queries", detail),
    worst
      ? measured("omni.search.worstKind.p95", worst.p95, ctx, { ...detail, worstKind: worst.kind })
      : missing("omni.search.worstKind.p95", ctx, "the bench has no locating queries", detail)
  ];
}

export async function readOmniLines(path: string, identity: FileIdentity): Promise<KpiLine[]> {
  const file = await readJson(path, "the omni bench report");
  return file.ok
    ? omniLines(file.value, identity)
    : allMissing(omniIds, context(identity.step, "env-c"), file.reason);
}

// --- Cmd-K latency (e2e/cmdk-latency.spec.ts) ---------------------------------------------------

const cmdkIds = ["cmdk.p95", "cmdk.longestInterKeyWait", "cmdk.keysWaitedOver1s"] as const;
/** A key that waited longer than this for the one before it stalled (FU-19). */
export const interKeyStallMs = 1_000;

const cmdkReportSchema = z
  .object({
    profile: z.string().optional(),
    report: z
      .object({
        keys: z.number(),
        latency: z.object({ p95: z.number().nullable() }).passthrough()
      })
      .passthrough(),
    idleKeys: z.number().optional()
  })
  .passthrough();

const marksSchema = z
  .object({
    marks: z.array(
      z
        .object({ name: z.string(), startTime: z.number(), detail: z.unknown().optional() })
        .passthrough()
    )
  })
  .passthrough();

export interface InterKeyWaits {
  /** Keys that followed another key of the same query. */
  readonly gaps: number;
  readonly longestMs: number | null;
  readonly over1s: number;
}

/**
 * The waits between consecutive keys of one query, from the raw marks the spec keeps in
 * `marks.json`: a query starts at a key whose box was empty (`omni:key`'s `detail.query` is the
 * box value before the key), and the wait of a later key is its time stamp minus the previous
 * key's. The journey types a key every 80 ms; a wait over a second is the app not taking it.
 */
export function interKeyWaits(
  marks: readonly { name: string; startTime: number; detail?: unknown }[]
): InterKeyWaits {
  const keys = marks
    .filter((mark) => mark.name === "omni:key")
    .toSorted((a, b) => a.startTime - b.startTime);
  let previous: number | null = null;
  let longest: number | null = null;
  let gaps = 0;
  let over = 0;
  for (const key of keys) {
    const box =
      typeof key.detail === "object" && key.detail !== null
        ? (key.detail as { query?: unknown }).query
        : undefined;
    if (box === "") previous = null;
    if (previous !== null) {
      const wait = key.startTime - previous;
      gaps += 1;
      longest = longest === null ? wait : Math.max(longest, wait);
      if (wait > interKeyStallMs) over += 1;
    }
    previous = key.startTime;
  }
  return { gaps, longestMs: longest, over1s: over };
}

/**
 * The palette's key-to-paint p95 and, from the raw marks, the longest inter-key wait and the
 * stalled keys. The journey's files carry no time stamp: `modifiedAt` is the older of the two
 * files' modification times (null: unknown, and the lines are missing).
 */
export function cmdkLines(
  report: unknown,
  marks: unknown | null,
  identity: FileIdentity & { readonly modifiedAt: Date | null },
  marksProblem = "marks.json not found beside report.json"
): KpiLine[] {
  const ctx = context(identity.step, "base-j");
  const parsed = cmdkReportSchema.safeParse(report);
  if (!parsed.success) return allMissing(cmdkIds, ctx, "the file is not a Cmd-K latency report");
  const foreign = notThisRun(identity, {
    profile: parsed.data.profile,
    at: identity.modifiedAt,
    what: "the Cmd-K report"
  });
  if (foreign) return allMissing(cmdkIds, ctx, foreign);
  const { keys, latency } = parsed.data.report;
  const lines: KpiLine[] =
    latency.p95 === null || keys === 0
      ? [missing("cmdk.p95", ctx, "the report has no resolved key")]
      : [
          measured("cmdk.p95", latency.p95, ctx, {
            keys,
            idleKeys: parsed.data.idleKeys ?? null
          })
        ];
  const parsedMarks = marks === null ? null : marksSchema.safeParse(marks);
  if (parsedMarks === null || !parsedMarks.success) {
    const why = parsedMarks === null ? marksProblem : "marks.json is not a list of marks";
    return [
      ...lines,
      missing("cmdk.longestInterKeyWait", ctx, why),
      missing("cmdk.keysWaitedOver1s", ctx, why)
    ];
  }
  const waits = interKeyWaits(parsedMarks.data.marks);
  if (waits.longestMs === null)
    return [
      ...lines,
      missing("cmdk.longestInterKeyWait", ctx, "the marks hold no two consecutive keys of a query"),
      missing("cmdk.keysWaitedOver1s", ctx, "the marks hold no two consecutive keys of a query")
    ];
  return [
    ...lines,
    measured("cmdk.longestInterKeyWait", Number(waits.longestMs.toFixed(3)), ctx, {
      gaps: waits.gaps
    }),
    measured("cmdk.keysWaitedOver1s", waits.over1s, ctx, {
      gaps: waits.gaps,
      stallMs: interKeyStallMs
    })
  ];
}

/** `dir` is the journey's evidence folder (`cmdk-latency/`): `report.json` and, beside it, `marks.json`. */
export async function readCmdkLines(dir: string, identity: FileIdentity): Promise<KpiLine[]> {
  const ctx = context(identity.step, "base-j");
  const report = await readJson(join(dir, "report.json"), "the Cmd-K report");
  if (!report.ok) return allMissing(cmdkIds, ctx, report.reason);
  const marks = await readJson(join(dir, "marks.json"), "marks.json");
  const modified = async (name: string): Promise<number | null> =>
    stat(join(dir, name)).then(
      (info) => info.mtimeMs,
      () => null
    );
  const times = [await modified("report.json"), await modified("marks.json")].filter(
    (value): value is number => value !== null
  );
  const modifiedAt = marks.ok && times.length === 2 ? new Date(Math.min(...times)) : null;
  // Without the marks the p95 line still needs the report's own time.
  const reportTime = await modified("report.json");
  return cmdkLines(
    report.value,
    marks.ok ? marks.value : null,
    { ...identity, modifiedAt: modifiedAt ?? (reportTime === null ? null : new Date(reportTime)) },
    marks.ok ? undefined : marks.reason
  );
}
