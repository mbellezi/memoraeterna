import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { measured, missing, type KpiLine, type LineContext } from "./lines.js";

/**
 * The reads over the report files of the steps that are not a database: the matching fixture
 * (ENV-F, S0), TP-G's timing, the quality ratchet, the omni bench (Ask and locate) and the Cmd-K
 * latency journey. Each has a pure function over the parsed content and an async one over a path;
 * a file that is not there, or not what it should be, makes its lines MISSING with the reason.
 */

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

// --- The matching fixture (ENV-F, S0) -----------------------------------------------------------

const matchingIds = ["matching.heldOutFound", "matching.forbiddenFound"] as const;

const gateSchema = z
  .object({ pass: z.boolean().nullable(), total: z.number(), evaluable: z.number() })
  .passthrough();
const matchingSchema = z
  .object({
    format: z.literal("memora-golden-matching-evaluation"),
    exit: z
      .object({
        expected: gateSchema.extend({ found: z.number() }),
        forbidden: gateSchema.extend({ accepted: z.number() })
      })
      .passthrough()
  })
  .passthrough();

/** The held-out pairs found (27 of 28) and the forbidden ones found (0 of 35) of `evaluate-matching.ts`. */
export function matchingLines(raw: unknown, step: string): KpiLine[] {
  const ctx = context(step, "env-f");
  const parsed = matchingSchema.safeParse(raw);
  if (!parsed.success)
    return matchingIds.map((id) =>
      missing(id, ctx, "the file is not a matching evaluation (memora-golden-matching-evaluation)")
    );
  const { expected, forbidden } = parsed.data.exit;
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

export async function readMatchingLines(path: string, step: string): Promise<KpiLine[]> {
  const file = await readJson(path, "the matching evaluation");
  return file.ok
    ? matchingLines(file.value, step)
    : matchingIds.map((id) => missing(id, context(step, "env-f"), file.reason));
}

// --- TP-G ---------------------------------------------------------------------------------------

const rematchSchema = z
  .object({
    format: z.literal("memora-relations-rematch"),
    outcome: z.string(),
    clock: z
      .object({
        rawMs: z.number().nullable(),
        notesReleased: z.number(),
        normalized200Ms: z.number().nullable()
      })
      .passthrough(),
    cassette: z.object({ timing: z.string().nullable() }).passthrough().nullable().optional()
  })
  .passthrough();

/** W, the span of 200 notes in minutes, from the `summary.json` a relation re-match wrote. */
export function tpgLines(raw: unknown, step: string): KpiLine[] {
  const ctx = context(step, "env-g");
  const id = "tpg.minutes";
  const parsed = rematchSchema.safeParse(raw);
  if (!parsed.success) return [missing(id, ctx, "the file is not a relation re-match summary")];
  const { outcome, clock, cassette } = parsed.data;
  if (outcome !== "completed")
    return [missing(id, ctx, `the re-match ended "${outcome}", not completed`)];
  if (clock.normalized200Ms === null)
    return [missing(id, ctx, "the summary has no timed span (no relation was committed)")];
  return [
    measured(id, Number((clock.normalized200Ms / 60_000).toFixed(4)), ctx, {
      rawMinutes: clock.rawMs === null ? null : Number((clock.rawMs / 60_000).toFixed(4)),
      notesReleased: clock.notesReleased,
      timing: cassette?.timing ?? "live"
    })
  ];
}

export async function readTpgLines(path: string, step: string): Promise<KpiLine[]> {
  const file = await readJson(path, "the re-match summary");
  return file.ok
    ? tpgLines(file.value, step)
    : [missing("tpg.minutes", context(step, "env-g"), file.reason)];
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

const omniIds = ["omni.ask.p95", "omni.locate.p95"] as const;
/** The query kinds that locate an object by its title; `question` is Ask's. */
const locateKinds = ["source", "topic", "note", "entity"] as const;

const spreadSchema = z
  .object({ count: z.number().nullable().optional(), p95: z.number().nullable() })
  .passthrough();
const omniSchema = z
  .object({
    bench: z.literal("omni"),
    profile: z.string().optional(),
    runs: z.number().optional(),
    latencyMs: z
      .object({ all: spreadSchema, byKind: z.record(z.string(), spreadSchema) })
      .passthrough()
  })
  .passthrough();

/**
 * Ask's p95 is the question queries' and locate's the worst of the four locating kinds' (a p95
 * cannot be merged across kinds, and the worst one is what a person meets), both in milliseconds,
 * from the JSON `scripts/bench/omni-bench.ts` wrote on the ENV-C clone.
 */
export function omniLines(raw: unknown, step: string): KpiLine[] {
  const ctx = context(step, "env-c");
  const parsed = omniSchema.safeParse(raw);
  if (!parsed.success)
    return omniIds.map((id) => missing(id, ctx, "the file is not an omni bench report"));
  const { byKind, all } = parsed.data.latencyMs;
  const detail = {
    allP95: all.p95,
    runs: parsed.data.runs ?? null,
    profile: parsed.data.profile ?? null
  };
  const ask = byKind.question?.p95;
  const locating = locateKinds.flatMap((kind) => {
    const p95 = byKind[kind]?.p95;
    return typeof p95 === "number" ? [{ kind, p95 }] : [];
  });
  const worst = locating.toSorted((a, b) => b.p95 - a.p95)[0];
  return [
    typeof ask === "number"
      ? measured("omni.ask.p95", ask, ctx, detail)
      : missing("omni.ask.p95", ctx, "the bench has no question queries", detail),
    worst
      ? measured("omni.locate.p95", worst.p95, ctx, { ...detail, worstKind: worst.kind })
      : missing("omni.locate.p95", ctx, "the bench has no locating queries", detail)
  ];
}

export async function readOmniLines(path: string, step: string): Promise<KpiLine[]> {
  const file = await readJson(path, "the omni bench report");
  return file.ok
    ? omniLines(file.value, step)
    : omniIds.map((id) => missing(id, context(step, "env-c"), file.reason));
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

/** The palette's key-to-paint p95 and, from the raw marks, the longest inter-key wait and the stalled keys. */
export function cmdkLines(
  report: unknown,
  marks: unknown | null,
  step: string,
  marksProblem = "marks.json not found beside report.json"
): KpiLine[] {
  const ctx = context(step, "base-j");
  const parsed = cmdkReportSchema.safeParse(report);
  if (!parsed.success)
    return cmdkIds.map((id) => missing(id, ctx, "the file is not a Cmd-K latency report"));
  const { keys, latency } = parsed.data.report;
  const lines: KpiLine[] =
    latency.p95 === null || keys === 0
      ? [missing("cmdk.p95", ctx, "the report has no resolved key")]
      : [
          measured("cmdk.p95", latency.p95, ctx, {
            keys,
            idleKeys: parsed.data.idleKeys ?? null,
            profile: parsed.data.profile ?? null
          })
        ];
  const parsedMarks = marks === null ? null : marksSchema.safeParse(marks);
  if (parsedMarks === null || !parsedMarks.success)
    return [
      ...lines,
      missing(
        "cmdk.longestInterKeyWait",
        ctx,
        parsedMarks === null ? marksProblem : "marks.json is not a list of marks"
      ),
      missing(
        "cmdk.keysWaitedOver1s",
        ctx,
        parsedMarks === null ? marksProblem : "marks.json is not a list of marks"
      )
    ];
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
export async function readCmdkLines(dir: string, step: string): Promise<KpiLine[]> {
  const report = await readJson(join(dir, "report.json"), "the Cmd-K report");
  if (!report.ok) return cmdkIds.map((id) => missing(id, context(step, "base-j"), report.reason));
  const marks = await readJson(join(dir, "marks.json"), "marks.json");
  return cmdkLines(
    report.value,
    marks.ok ? marks.value : null,
    step,
    marks.ok ? undefined : marks.reason
  );
}
