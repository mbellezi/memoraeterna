/**
 * The Areas replay's verdict (SOAK24B repair R1): reads the run folders `writer-replay.ts` left (one
 * per round of an arm), replays the product's Areas flow on each item's recorded answers (no model:
 * the same pure functions, so a run's outcome is recomputed exactly, with the issues of each answer),
 * and checks the card's bars on the treatment arm. The baseline arm is recorded: what its first
 * answers wrote as `alias` (topic aliases `T…`, Area aliases `A…`, or other text).
 *
 *   MEMORA_REPLAY_AREAS_KEPT=<clone inputs>/kept.json npx tsx scripts/bench/areas-replay-report.ts \
 *     --cassette .cache/golden/cassettes/corpus-f2 --cassette <subsets> --cassette <clone inputs> \
 *     --baseline <run>... --treatment <run>... --out .cache/f5/repairs/R1-replay/report.json
 *
 * Bars (card R1, treatment): every attempt ends with a usable grouping; no `unknown-area` and no
 * `unknown-topic` in any answer; `empty-area` and `area-count` only in an answer that also holds a
 * `duplicate-topic`; every call decoded under the grammar; one-topic Areas at most 25 % of the first
 * answers' Areas; at most 3 repair calls in 63 attempts, each for `missing-share`.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { classifyRecordedCall, type PreparedItem, type ReplayCaller } from "./contracts/index.ts";
import { readCassette } from "./replay-cassette.ts";
import { parseItemLines, type ItemRecord } from "./replay-records.ts";

/** One product attempt of one item, recomputed from the run's recorded answers. */
export interface AreasAttempt {
  run: string;
  key: string;
  ok: boolean;
  error: string | null;
  calls: number;
  repairReason: string;
  firstIssues: Record<string, number>;
  secondIssues: Record<string, number>;
  /** New-Area entries of the first answer (alias entries, pinned or not, are no new Area). */
  firstAreas: number;
  /** Those of them with exactly one member. */
  firstOneTopicAreas: number;
  firstModelPlacedShare: number;
  schemaModes: Array<string | null>;
  /** The `alias` values the first answer wrote. */
  firstAliases: string[];
}

/** The `alias` values an answer wrote, read leniently (nothing when it is not JSON). */
export function aliasesWritten(output: string): string[] {
  try {
    const parsed = JSON.parse(output) as { areas?: unknown };
    if (!Array.isArray(parsed.areas)) return [];
    return parsed.areas.flatMap((entry) =>
      entry && typeof entry === "object" && typeof (entry as { alias?: unknown }).alias === "string"
        ? [(entry as { alias: string }).alias]
        : []
    );
  } catch {
    return [];
  }
}

/** Replays the flow of one item on the answers a run recorded for it. */
export async function attemptOf(
  item: PreparedItem,
  record: ItemRecord,
  run: string
): Promise<AreasAttempt> {
  let next = 0;
  const caller: ReplayCaller = async () => {
    const call = record.calls[next];
    next += 1;
    if (!call) throw new Error("replay_answer_missing");
    if (call.error !== null) throw new Error("replay_call_failed");
    return { output: call.output, durationMs: call.wallMs, schemaMode: call.schemaMode };
  };
  const outcome = await item.run(caller, record.promptSource);
  const digest = (outcome.digest ?? {}) as Partial<AreasAttempt>;
  return {
    run,
    key: record.key,
    ok: outcome.ok,
    error: outcome.error,
    calls: record.calls.length,
    repairReason: typeof digest.repairReason === "string" ? digest.repairReason : "unknown",
    firstIssues: digest.firstIssues ?? {},
    secondIssues: digest.secondIssues ?? {},
    firstAreas: digest.firstAreas ?? 0,
    firstOneTopicAreas: digest.firstOneTopicAreas ?? 0,
    firstModelPlacedShare: digest.firstModelPlacedShare ?? 0,
    schemaModes: record.calls.map((call) => call.schemaMode),
    firstAliases: aliasesWritten(record.calls[0]?.output ?? "")
  };
}

/** Wilson score interval (95 %) of `x` in `n`. */
export function wilson(x: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const z = 1.959964;
  const p = x / n;
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z / (1 + (z * z) / n)) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

function binomialCdf(x: number, n: number, p: number): number {
  let term = Math.pow(1 - p, n);
  let sum = term;
  for (let k = 1; k <= x; k += 1) {
    term *= ((n - k + 1) / k) * (p / (1 - p));
    sum += term;
  }
  return sum;
}

/** Exact (Clopper-Pearson) two-sided 95 % upper bound of a rate seen `x` times in `n`. */
export function exactUpper(x: number, n: number): number {
  if (n === 0 || x >= n) return 1;
  let low = x / n;
  let high = 1;
  for (let step = 0; step < 60; step += 1) {
    const mid = (low + high) / 2;
    if (binomialCdf(x, n, mid) > 0.025) low = mid;
    else high = mid;
  }
  return high;
}

const count = (issues: Record<string, number>, code: string) => issues[code] ?? 0;

export interface AreasBars {
  attempts: number;
  usable: number;
  failures: Record<string, number>;
  failureUpper95: number;
  unknownArea: number;
  unknownTopic: number;
  /** Answers holding `empty-area` or `area-count` with no `duplicate-topic`. */
  countIssuesAlone: number;
  callsNotGrammar: number;
  firstAreas: number;
  firstOneTopicAreas: number;
  /** One-topic new Areas over the first answers' new Areas (bar: at most 25 %). */
  oneTopicShare: number;
  repairCalls: number;
  repairReasons: Record<string, number>;
  repairWilson95: [number, number];
  modelPlacedShares: number[];
  passed: Record<string, boolean>;
  pass: boolean;
}

/** The card's bars over a set of attempts (the treatment's 63). */
export function areasBars(attempts: readonly AreasAttempt[], expected = 63): AreasBars {
  const failures: Record<string, number> = {};
  let unknownArea = 0;
  let unknownTopic = 0;
  let countIssuesAlone = 0;
  let callsNotGrammar = 0;
  let firstAreas = 0;
  let firstOneTopicAreas = 0;
  let repairCalls = 0;
  const repairReasons: Record<string, number> = {};
  for (const attempt of attempts) {
    if (!attempt.ok) {
      const error = attempt.error ?? "unknown";
      failures[error] = (failures[error] ?? 0) + 1;
    }
    const answers =
      attempt.calls > 1 ? [attempt.firstIssues, attempt.secondIssues] : [attempt.firstIssues];
    for (const issues of answers) {
      unknownArea += count(issues, "unknown-area");
      unknownTopic += count(issues, "unknown-topic");
      const countIssue = count(issues, "empty-area") + count(issues, "area-count") > 0;
      if (countIssue && count(issues, "duplicate-topic") === 0) countIssuesAlone += 1;
    }
    callsNotGrammar += attempt.schemaModes.filter((mode) => mode !== "grammar").length;
    firstAreas += attempt.firstAreas;
    firstOneTopicAreas += attempt.firstOneTopicAreas;
    if (attempt.calls > 1) {
      repairCalls += 1;
      repairReasons[attempt.repairReason] = (repairReasons[attempt.repairReason] ?? 0) + 1;
    }
  }
  const failed = Object.values(failures).reduce((sum, n) => sum + n, 0);
  const oneTopicShare = firstAreas === 0 ? 0 : firstOneTopicAreas / firstAreas;
  const passed = {
    allAttempts: attempts.length === expected,
    usable: failed === 0,
    noUnknownAliases: unknownArea === 0 && unknownTopic === 0,
    countIssuesOnlyWithDuplicates: countIssuesAlone === 0,
    grammarEveryCall: callsNotGrammar === 0,
    oneTopicAreas: oneTopicShare <= 0.25,
    repairCalls:
      repairCalls <= 3 && Object.keys(repairReasons).every((reason) => reason === "missing-share")
  };
  return {
    attempts: attempts.length,
    usable: attempts.length - failed,
    failures,
    failureUpper95: exactUpper(failed, attempts.length),
    unknownArea,
    unknownTopic,
    countIssuesAlone,
    callsNotGrammar,
    firstAreas,
    firstOneTopicAreas,
    oneTopicShare,
    repairCalls,
    repairReasons,
    repairWilson95: wilson(repairCalls, attempts.length),
    modelPlacedShares: attempts.map((attempt) => attempt.firstModelPlacedShare),
    passed,
    pass: Object.values(passed).every(Boolean)
  };
}

/** What the baseline's first answers wrote as `alias`: topic aliases, Area aliases or other text. */
export function aliasKinds(attempts: readonly AreasAttempt[]) {
  const kinds = { topic: 0, area: 0, other: 0, answersWithAlias: 0, answers: attempts.length };
  for (const attempt of attempts) {
    if (attempt.firstAliases.length > 0) kinds.answersWithAlias += 1;
    for (const alias of attempt.firstAliases)
      if (/^T\d+$/u.test(alias)) kinds.topic += 1;
      else if (/^A\d+$/u.test(alias)) kinds.area += 1;
      else kinds.other += 1;
  }
  return kinds;
}

async function itemsByKey(cassettes: readonly string[]): Promise<Map<string, PreparedItem>> {
  const items = new Map<string, PreparedItem>();
  for (const directory of cassettes)
    for (const call of await readCassette(directory, {
      taskTypes: new Set(["structured-output"]),
      runtime: "remote"
    })) {
      const classified = classifyRecordedCall(call);
      if (classified.kind === "item" && classified.item.contract === "areas")
        items.set(call.key, classified.item);
    }
  return items;
}

async function attemptsOf(
  runs: readonly string[],
  items: ReadonlyMap<string, PreparedItem>
): Promise<AreasAttempt[]> {
  const attempts: AreasAttempt[] = [];
  for (const run of runs) {
    const records = parseItemLines(await readFile(join(run, "items.ndjson"), "utf8"));
    for (const record of records) {
      if (record.contract !== "areas") continue;
      const item = items.get(record.key);
      if (!item) throw new Error(`${run}: item ${record.key} is in no cassette given.`);
      attempts.push(await attemptOf(item, record, run));
    }
  }
  return attempts;
}

async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      cassette: { type: "string", multiple: true },
      baseline: { type: "string", multiple: true },
      treatment: { type: "string", multiple: true },
      expected: { type: "string" },
      out: { type: "string" }
    }
  });
  if (!values.cassette?.length || !values.out)
    throw new Error(
      "Usage: areas-replay-report.ts --cassette <dir>... [--baseline <run>...] [--treatment <run>...] " +
        "[--expected 63] --out <file>"
    );
  const items = await itemsByKey(values.cassette.map((path) => resolve(path)));
  const baseline = await attemptsOf(
    (values.baseline ?? []).map((path) => resolve(path)),
    items
  );
  const treatment = await attemptsOf(
    (values.treatment ?? []).map((path) => resolve(path)),
    items
  );
  const bars = areasBars(treatment, Number(values.expected ?? 63));
  const report = {
    createdAt: new Date().toISOString(),
    items: items.size,
    baseline: {
      attempts: baseline.length,
      bars: areasBars(baseline, baseline.length),
      aliases: aliasKinds(baseline)
    },
    treatment: { attempts: treatment.length, bars, aliases: aliasKinds(treatment) },
    attempts: { baseline, treatment }
  };
  await writeFile(resolve(values.out), `${JSON.stringify(report, null, 2)}\n`);
  const percent = (value: number) => `${(value * 100).toFixed(1)} %`;
  console.info(
    `baseline: ${baseline.length} attempts, aliases ${JSON.stringify(report.baseline.aliases)}`
  );
  console.info(
    `treatment: ${bars.usable}/${bars.attempts} usable (failures ${JSON.stringify(bars.failures)}, ` +
      `exact upper ${percent(bars.failureUpper95)}); unknown-area ${bars.unknownArea}, unknown-topic ` +
      `${bars.unknownTopic}; count issues alone ${bars.countIssuesAlone}; calls not grammar ` +
      `${bars.callsNotGrammar}; one-topic Areas ${percent(bars.oneTopicShare)}; repair calls ` +
      `${bars.repairCalls} ${JSON.stringify(bars.repairReasons)} (Wilson ${percent(bars.repairWilson95[0])}-` +
      `${percent(bars.repairWilson95[1])})`
  );
  console.info(`bars: ${JSON.stringify(bars.passed)} -> ${bars.pass ? "PASS" : "FAIL"}`);
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `[areas-replay-report] ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 1;
  }
}
