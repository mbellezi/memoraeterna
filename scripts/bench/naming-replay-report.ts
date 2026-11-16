/**
 * The naming replay's rules and bars (SOAK24B repair R5): reads the run folders `writer-replay.ts`
 * left for each input set and stage, replays the product's naming flow (the bench's pure loop) on
 * each item's recorded answers under the arm's components, so every count is recomputed from the
 * raw answers, and applies the card's pre-registered rules (stage 1) and bars (stage 2).
 *
 *   npx tsx scripts/bench/naming-replay-report.ts \
 *     --a-cassette .cache/golden/cassettes/golden-small-f2 --b-cassette .cache/golden/cassettes/corpus-f2 \
 *     --stage1 A=<run> --stage1 A=<run> --stage1 A=<run> --stage1 B=<run> --stage1 C=<run> \
 *     [--stage2 A=<run>... --stage2 B=<run> --stage2 C=<run> --components2 bound,parent[,shape]] \
 *     --out .cache/f5/repairs/R5-replay/report.json
 *
 * Sets: (A) golden-small-f2's naming first calls, (B) corpus-f2's first calls, (C) corpus-f2's
 * re-asks for a held parent (`MEMORA_REPLAY_NAMING_HELD_PARENT`). Stage 1 is the N1-only arm (no
 * component); stage 2 has `--components2`. A set's passes pair in the order given.
 *
 * Stage-1 rules, on the pooled (A)+(B) first-try rejections: N2-shape ships if any shape kind occurs
 * other than `malformed` on a max-tokens stop; N2c goes to the owner if `language_heuristic` is at
 * least 1 % of topics. N2-bound ships by the owner's yes (2026-11-15); its old share is recorded.
 * Stage-2 bars, in topic terms: no `missing`, `duplicate_answer` or `language_mismatch`; `malformed`
 * only on a max-tokens stop; strings at a grammar guard at most 0.5 % of topics; with `bound`, length
 * kinds at most 1 per (A) pass and `description_length` at most 0.5 % of (B)'s topics, and (B)'s
 * first-try topic rejection share at most half of stage 1's; (C) first answers repeat a held parent
 * in at most 10 % of its cases and no final title equals one; final validity 100 % and not below
 * stage 1; the pooled paired `titleOverlap` difference (A)+(B) has its lower 95 % bound at -0.04 or
 * above; and stage 2 holds every set with stage 1's passes and items (a set missing or cut by the
 * hard stop fails, never passes by an empty count). Compile p95, a projected soak re-ask rate and
 * R0's `naming-exposure` totals (`--exposure`) are recorded, never gating.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  namingRejectionBucketOf,
  type NamingRejection,
  type NamingRejectionCounts
} from "@app/domain/topic-tree";

import { classifyRecordedCall, type PreparedItem, type ReplayCaller } from "./contracts/index.ts";
import {
  namingComponentsOf,
  type NamingComponent,
  type NamingFlowFacts
} from "./contracts/topic-names.ts";
import { readCassette } from "./replay-cassette.ts";
import { parseItemLines, type ItemRecord } from "./replay-records.ts";

export const namingSets = ["A", "B", "C"] as const;
export type NamingSet = (typeof namingSets)[number];

/** One item of one run, recomputed from its recorded answers. */
export interface NamingAttempt {
  set: NamingSet;
  run: string;
  /** The pass's place among the set's runs of its stage (pairs stage 1 with stage 2). */
  pass: number;
  key: string;
  ok: boolean;
  error: string | null;
  rejectedFirstBy: NamingRejectionCounts;
  rejectedFinalBy: NamingRejectionCounts;
  facts: NamingFlowFacts;
  titleOverlap: number | null;
  schemaModes: Array<string | null>;
  grammarCompileMs: number[];
}

/** Replays the naming flow of one item on the answers a run recorded for it. */
export async function namingAttemptOf(
  item: PreparedItem,
  record: ItemRecord,
  where: { set: NamingSet; run: string; pass: number }
): Promise<NamingAttempt> {
  let next = 0;
  const caller: ReplayCaller = async () => {
    const call = record.calls[next];
    next += 1;
    if (!call) throw new Error("replay_answer_missing");
    if (call.error !== null) throw new Error("replay_call_failed");
    return {
      output: call.output,
      durationMs: call.wallMs,
      outputTokens: call.outputTokens ?? undefined,
      schemaMode: call.schemaMode
    };
  };
  const outcome = await item.run(caller, record.promptSource);
  const digest = (outcome.digest ?? {}) as {
    rejectedFirstBy?: NamingRejectionCounts;
    rejectedBy?: NamingRejectionCounts;
    naming?: NamingFlowFacts;
  };
  if (!digest.naming) throw new Error(`${where.run}: item ${record.key} gave no naming facts.`);
  return {
    ...where,
    key: record.key,
    ok: outcome.ok,
    error: outcome.error,
    rejectedFirstBy: digest.rejectedFirstBy ?? {},
    rejectedFinalBy: digest.rejectedBy ?? {},
    facts: digest.naming,
    titleOverlap: record.yield?.titleOverlap ?? null,
    schemaModes: record.calls.map((call) => call.schemaMode),
    grammarCompileMs: record.calls.flatMap((call) =>
      typeof call.grammarCompileMs === "number" ? [call.grammarCompileMs] : []
    )
  };
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const kindCount = (counts: NamingRejectionCounts, kind: NamingRejection) => counts[kind] ?? 0;
const totalOf = (counts: NamingRejectionCounts) => sum(Object.values(counts) as number[]);
const share = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

/** Per set, the items of each pass, in pass order (a pass with no item counts 0). */
export function inputsOf(attempts: readonly NamingAttempt[]): Record<NamingSet, number[]> {
  const passes = { A: [], B: [], C: [] } as Record<NamingSet, number[]>;
  for (const attempt of attempts) {
    const list = passes[attempt.set];
    while (list.length < attempt.pass) list.push(0);
    list[attempt.pass - 1]! += 1;
  }
  return passes;
}

const missingSets = (inputs: Record<NamingSet, number[]>) =>
  namingSets.filter((set) => sum(inputs[set]) === 0);

function addCounts(into: NamingRejectionCounts, from: NamingRejectionCounts): void {
  for (const [kind, count] of Object.entries(from) as Array<[NamingRejection, number]>)
    into[kind] = (into[kind] ?? 0) + count;
}

/** First-try rejections by kind and per topic, over a set of attempts. */
export function firstTry(attempts: readonly NamingAttempt[]) {
  const byKind: NamingRejectionCounts = {};
  for (const attempt of attempts) addCounts(byKind, attempt.rejectedFirstBy);
  const topics = sum(attempts.map((attempt) => attempt.facts.topics));
  const rejected = totalOf(byKind);
  return { topics, rejected, share: share(rejected, topics), byKind };
}

/** A malformed answer is excused only by a max-tokens stop. */
function malformedNotAtLimit(attempt: NamingAttempt): number {
  let count = 0;
  if (kindCount(attempt.rejectedFirstBy, "malformed") > 0 && attempt.facts.atTokenLimit[0] !== true)
    count += kindCount(attempt.rejectedFirstBy, "malformed");
  const last = attempt.facts.atTokenLimit.length - 1;
  if (
    last > 0 &&
    kindCount(attempt.rejectedFinalBy, "malformed") > 0 &&
    attempt.facts.atTokenLimit[last] !== true
  )
    count += kindCount(attempt.rejectedFinalBy, "malformed");
  return count;
}

/**
 * The soak's re-ask rate projected from a per-topic first-try rejection share, at its call size
 * (1.4 topics per call): information only, never a verdict.
 */
export function projectedReaskRate(topicShare: number, topicsPerCall = 1.4): number {
  return 1 - Math.pow(1 - topicShare, topicsPerCall);
}

/** The stage-1 rules (pre-registered), on the pooled (A)+(B) first tries of the N1-only arm. */
export function stageOneRules(attempts: readonly NamingAttempt[]) {
  const pooled = attempts.filter((attempt) => attempt.set !== "C");
  const first = firstTry(pooled);
  const shapeKinds: NamingRejectionCounts = {};
  for (const [kind, count] of Object.entries(first.byKind) as Array<[NamingRejection, number]>)
    if (namingRejectionBucketOf[kind] === "shape" && kind !== "malformed") shapeKinds[kind] = count;
  const malformedOff = sum(
    pooled.map((attempt) =>
      kindCount(attempt.rejectedFirstBy, "malformed") > 0 && attempt.facts.atTokenLimit[0] !== true
        ? kindCount(attempt.rejectedFirstBy, "malformed")
        : 0
    )
  );
  if (malformedOff > 0) shapeKinds.malformed = malformedOff;
  const languageHeuristicShare = share(kindCount(first.byKind, "language_heuristic"), first.topics);
  const setB = firstTry(attempts.filter((attempt) => attempt.set === "B"));
  const inputs = inputsOf(attempts);
  return {
    /** Items per pass of each set; a set with none is missing (the rules then read less). */
    inputs: { passes: inputs, missing: missingSets(inputs) },
    pooledTopics: first.topics,
    firstTryByKind: first.byKind,
    /** Shape kinds other than a malformed answer on a max-tokens stop (what ships N2-shape). */
    shapeKinds,
    shipShape: totalOf(shapeKinds) > 0,
    languageHeuristicShare,
    askOwnerN2c: languageHeuristicShare >= 0.01,
    descriptionLengthShare: share(kindCount(first.byKind, "description_length"), first.topics),
    setBFirstTryShare: setB.share,
    projectedSoakReaskRate: projectedReaskRate(setB.share)
  };
}

/** Mean and the lower 95 % bound of paired differences (normal approximation). */
export function pairedLower95(differences: readonly number[]) {
  const n = differences.length;
  if (n === 0) return { n, mean: 0, lower95: Number.NEGATIVE_INFINITY };
  const mean = sum(differences) / n;
  const variance = n < 2 ? 0 : sum(differences.map((d) => (d - mean) ** 2)) / (n - 1);
  return { n, mean, lower95: mean - 1.959964 * Math.sqrt(variance / n) };
}

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? null;
}

/** The stage-2 bars against stage 1, in topic terms. */
export function stageTwoBars(
  stage1: readonly NamingAttempt[],
  stage2: readonly NamingAttempt[],
  components: readonly NamingComponent[]
) {
  const bySet = (attempts: readonly NamingAttempt[], set: NamingSet) =>
    attempts.filter((attempt) => attempt.set === set);
  const everyAnswer: NamingRejectionCounts = {};
  for (const attempt of stage2) {
    addCounts(everyAnswer, attempt.rejectedFirstBy);
    addCounts(everyAnswer, attempt.rejectedFinalBy);
  }
  const forbidden = {
    missing: kindCount(everyAnswer, "missing"),
    duplicate_answer: kindCount(everyAnswer, "duplicate_answer"),
    language_mismatch: kindCount(everyAnswer, "language_mismatch")
  };
  const topics2 = sum(stage2.map((attempt) => attempt.facts.topics));
  const guardStrings = sum(stage2.map((attempt) => attempt.facts.guardBoundStrings));
  const guardShare = share(guardStrings, topics2);
  const passesA = [...new Set(bySet(stage2, "A").map((attempt) => attempt.run))];
  const lengthKindsPerPassA = passesA.map((run) =>
    sum(
      bySet(stage2, "A")
        .filter((attempt) => attempt.run === run)
        .map(
          (attempt) =>
            kindCount(attempt.rejectedFirstBy, "title_length") +
            kindCount(attempt.rejectedFirstBy, "description_length")
        )
    )
  );
  const b1 = firstTry(bySet(stage1, "B"));
  const b2 = firstTry(bySet(stage2, "B"));
  const c2 = bySet(stage2, "C");
  const heldCases = sum(c2.map((attempt) => attempt.facts.heldCases));
  const heldRejected = sum(c2.map((attempt) => attempt.facts.heldCasesRejectedFirst));
  const finalHeldRepeats = sum(stage2.map((attempt) => attempt.facts.finalHeldRepeats));
  // Every set with stage 1's passes and items: a set missing or cut short measures nothing.
  const inputs1 = inputsOf(stage1);
  const inputs2 = inputsOf(stage2);
  const missing = missingSets(inputs2);
  const differs = namingSets.filter(
    (set) => !missing.includes(set) && JSON.stringify(inputs2[set]) !== JSON.stringify(inputs1[set])
  );
  const finalOk = (attempts: readonly NamingAttempt[]) =>
    share(attempts.filter((attempt) => attempt.ok).length, attempts.length);
  const pairs = new Map<string, number>();
  for (const attempt of stage1)
    if (attempt.set !== "C" && attempt.titleOverlap !== null)
      pairs.set(`${attempt.set}:${attempt.pass}:${attempt.key}`, attempt.titleOverlap);
  const differences: number[] = [];
  for (const attempt of stage2) {
    if (attempt.set === "C" || attempt.titleOverlap === null) continue;
    const before = pairs.get(`${attempt.set}:${attempt.pass}:${attempt.key}`);
    if (before !== undefined) differences.push(attempt.titleOverlap - before);
  }
  const overlap = pairedLower95(differences);
  const bound = components.includes("bound");
  const passed: Record<string, boolean> = {
    inputsComplete: missing.length === 0 && differs.length === 0,
    forbiddenKinds:
      forbidden.missing + forbidden.duplicate_answer + forbidden.language_mismatch === 0,
    malformedOnlyAtTokenLimit: sum(stage2.map(malformedNotAtLimit)) === 0,
    guardBoundStrings: guardShare <= 0.005,
    heldParent: heldCases > 0 && share(heldRejected, heldCases) <= 0.1 && finalHeldRepeats === 0,
    finalValidity: finalOk(stage2) === 1 && finalOk(stage2) >= finalOk(stage1),
    titleOverlap: overlap.lower95 >= -0.04
  };
  if (bound) {
    passed.lengthKindsA =
      lengthKindsPerPassA.length > 0 && lengthKindsPerPassA.every((count) => count <= 1);
    passed.descriptionLengthB =
      b2.topics > 0 && share(kindCount(b2.byKind, "description_length"), b2.topics) <= 0.005;
    passed.firstTryShareB = b1.topics > 0 && b2.topics > 0 && b2.share <= 0.5 * b1.share;
  }
  const compileMs = stage2.flatMap((attempt) => attempt.grammarCompileMs);
  const schemaModes: Record<string, number> = {};
  for (const attempt of stage2)
    for (const mode of attempt.schemaModes)
      schemaModes[String(mode)] = (schemaModes[String(mode)] ?? 0) + 1;
  return {
    components: [...components],
    inputs: { stage1: inputs1, stage2: inputs2, missing, differs, complete: passed.inputsComplete },
    topics: topics2,
    forbidden,
    malformedNotAtLimit: sum(stage2.map(malformedNotAtLimit)),
    guardBoundStrings: guardStrings,
    guardBoundShare: guardShare,
    /** Above 0.5 %: lower nothing; the card takes it to the orchestrator (a cut text is worse). */
    guardBoundAboveBar: guardShare > 0.005,
    lengthKindsPerPassA,
    setB: { stage1: b1, stage2: b2 },
    heldParent: {
      cases: heldCases,
      rejectedFirst: heldRejected,
      share: share(heldRejected, heldCases),
      /** Final answers still repeating a held parent (the validator refuses them: no stored title). */
      finalHeldRepeats
    },
    finalValidity: { stage1: finalOk(stage1), stage2: finalOk(stage2) },
    titleOverlap: overlap,
    recorded: {
      compileMsP95: percentile(compileMs, 0.95),
      schemaModes,
      projectedSoakReaskRate: {
        stage1: projectedReaskRate(b1.share),
        stage2: projectedReaskRate(b2.share)
      }
    },
    passed,
    pass: Object.values(passed).every(Boolean)
  };
}

// --- reading the runs ----------------------------------------------------------------------------

/** Prepares the naming items of a cassette under an arm's components and inputs. */
async function namingItems(
  cassette: string,
  env: { components: string; heldParent: boolean }
): Promise<Map<string, PreparedItem>> {
  const before = {
    components: process.env.MEMORA_REPLAY_NAMING_COMPONENTS,
    heldParent: process.env.MEMORA_REPLAY_NAMING_HELD_PARENT
  };
  process.env.MEMORA_REPLAY_NAMING_COMPONENTS = env.components;
  process.env.MEMORA_REPLAY_NAMING_HELD_PARENT = env.heldParent ? "1" : "0";
  try {
    const items = new Map<string, PreparedItem>();
    for (const call of await readCassette(cassette, {
      taskTypes: new Set(["structured-output"]),
      runtime: "remote"
    })) {
      const classified = classifyRecordedCall(call);
      if (classified.kind === "item" && classified.item.contract === "topic-names")
        items.set(call.key, classified.item);
    }
    return items;
  } finally {
    for (const [name, value] of [
      ["MEMORA_REPLAY_NAMING_COMPONENTS", before.components],
      ["MEMORA_REPLAY_NAMING_HELD_PARENT", before.heldParent]
    ] as const)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
}

/** The totals of R0's `naming-exposure` export (`exposure.json`), carried as information. */
export function exposureOf(json: unknown): Record<string, number> {
  const totals = (json as { totals?: unknown } | null)?.totals;
  if (typeof totals !== "object" || totals === null)
    throw new Error("The exposure file holds no `totals` (R0's naming-exposure/exposure.json).");
  return totals as Record<string, number>;
}

/** `A=<dir>` into its set and folder. */
export function parseRunArgument(value: string): { set: NamingSet; run: string } {
  const at = value.indexOf("=");
  const set = value.slice(0, at) as NamingSet;
  if (at <= 0 || !namingSets.includes(set))
    throw new Error(`A run is <A|B|C>=<folder>, got "${value}".`);
  return { set, run: resolve(value.slice(at + 1)) };
}

async function stageAttempts(
  runs: ReadonlyArray<{ set: NamingSet; run: string }>,
  cassettes: { A: string; B: string },
  components: string
): Promise<NamingAttempt[]> {
  const items = new Map<string, Map<string, PreparedItem>>();
  const passes: Record<NamingSet, number> = { A: 0, B: 0, C: 0 };
  const attempts: NamingAttempt[] = [];
  for (const { set, run } of runs) {
    if (!items.has(set))
      items.set(
        set,
        await namingItems(set === "A" ? cassettes.A : cassettes.B, {
          components,
          heldParent: set === "C"
        })
      );
    const prepared = items.get(set)!;
    const pass = (passes[set] += 1);
    const records = parseItemLines(await readFile(join(run, "items.ndjson"), "utf8"));
    for (const record of records) {
      if (record.contract !== "topic-names") continue;
      const item = prepared.get(record.key);
      if (!item)
        throw new Error(`${run}: item ${record.key} is not a ${set} item of its cassette.`);
      attempts.push(await namingAttemptOf(item, record, { set, run, pass }));
    }
  }
  return attempts;
}

async function main(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      "a-cassette": { type: "string" },
      "b-cassette": { type: "string" },
      stage1: { type: "string", multiple: true },
      stage2: { type: "string", multiple: true },
      components2: { type: "string" },
      exposure: { type: "string" },
      out: { type: "string" }
    }
  });
  if (!values["a-cassette"] || !values["b-cassette"] || !values.stage1?.length || !values.out)
    throw new Error(
      "Usage: naming-replay-report.ts --a-cassette <dir> --b-cassette <dir> --stage1 <A|B|C>=<run>... " +
        "[--stage2 <A|B|C>=<run>... --components2 <list>] [--exposure <exposure.json>] --out <file>"
    );
  const cassettes = { A: resolve(values["a-cassette"]), B: resolve(values["b-cassette"]) };
  const stage1 = await stageAttempts(values.stage1.map(parseRunArgument), cassettes, "none");
  const rules = stageOneRules(stage1);
  const exposure = values.exposure
    ? exposureOf(JSON.parse(await readFile(resolve(values.exposure), "utf8")))
    : null;
  const percent = (value: number) => `${(value * 100).toFixed(2)} %`;
  console.info(
    `stage 1: ${stage1.length} items, ${rules.pooledTopics} (A)+(B) topics; first-try kinds ${JSON.stringify(rules.firstTryByKind)}`
  );
  console.info(
    `rules: N2-shape ${rules.shipShape ? "SHIPS" : "not shipped"} (${JSON.stringify(rules.shapeKinds)}); ` +
      `language_heuristic ${percent(rules.languageHeuristicShare)} -> N2c ${rules.askOwnerN2c ? "TO THE OWNER" : "not built"}; ` +
      `description_length ${percent(rules.descriptionLengthShare)}; projected soak re-asks ${percent(rules.projectedSoakReaskRate)}`
  );
  if (rules.inputs.missing.length > 0)
    console.info(`stage 1 INCOMPLETE: no ${rules.inputs.missing.join(", ")} items`);
  console.info(
    `exposure (R0, information): ${exposure ? JSON.stringify(exposure) : "not given (--exposure)"}`
  );
  let bars: ReturnType<typeof stageTwoBars> | null = null;
  let stage2: NamingAttempt[] = [];
  if (values.stage2?.length) {
    if (!values.components2) throw new Error("--stage2 needs --components2.");
    const components = values.components2;
    stage2 = await stageAttempts(values.stage2.map(parseRunArgument), cassettes, components);
    bars = stageTwoBars(stage1, stage2, namingComponentsOf(components));
    console.info(
      `stage 2 (${components}): ${JSON.stringify(bars.passed)} -> ${bars.pass ? "PASS" : "FAIL"}`
    );
    if (!bars.inputs.complete)
      console.info(
        `  INCOMPLETE inputs: missing [${bars.inputs.missing.join(", ")}], passes or items differ [${bars.inputs.differs.join(", ")}]; ` +
          `stage 1 ${JSON.stringify(bars.inputs.stage1)}, stage 2 ${JSON.stringify(bars.inputs.stage2)}`
      );
    console.info(
      `  guard strings ${percent(bars.guardBoundShare)}${bars.guardBoundAboveBar ? " (above 0.5 %: lower nothing, take it to the orchestrator)" : ""}; ` +
        `held parent ${bars.heldParent.rejectedFirst}/${bars.heldParent.cases}; titleOverlap mean ${bars.titleOverlap.mean.toFixed(4)} lower ${bars.titleOverlap.lower95.toFixed(4)} (n ${bars.titleOverlap.n})`
    );
  }
  await writeFile(
    resolve(values.out),
    `${JSON.stringify({ createdAt: new Date().toISOString(), rules, bars, information: { exposure }, attempts: { stage1, stage2 } }, null, 2)}\n`
  );
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      `[naming-replay-report] ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 1;
  }
}
