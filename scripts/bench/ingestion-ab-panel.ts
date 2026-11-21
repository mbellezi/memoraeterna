/**
 * The summary panel's tools (spec 4.3 "Summary panel"; `docs/kpi-f6.md` "Summary panel", "The panel prompt (frozen)";
 * F6 T182). No AI call happens here: the tool writes blind pages for the orchestrator's three Opus 5.5 (high) judges
 * and reads their one-word answers back.
 *
 *   - Pages: for each item (a source or hierarchy summary) with a summary in A1, A2 and B1, one page for B1's summary
 *     and one for A2's, each the frozen prompt with A1's summary as the reference (shown first, labelled) and the
 *     candidate's. B1's and A2's pages are mixed in one order, seeded by the arms' build commit, so the order is fixed
 *     before any arm runs and never drawn again. A page carries no arm, run, model or file name.
 *   - The key (page number to item and arm) is written to a separate file the judges never see.
 *   - Answers: three judges, one word per page (worse, same, better); a page the three do not all answer is a refusal.
 *   - The pair's verdict is the majority of the three; a 1-1-1 split counts as "same". w = 1 when the majority says
 *     "worse". d_i = w_i(B1) - w_i(A2) over the items judged in both arms; m is the mean of d_i and
 *     hw = 1.96 x sd(d) / sqrt(n) (the sample sd). Pass: m <= 0.05. Fail: m - hw > 0.05. Inconclusive: m > 0.05 and
 *     m - hw <= 0.05. After B2/A3 the same rule on the pooled d_i.
 */
import { createHash } from "node:crypto";

import {
  epsilon,
  panelPromptCandidateTag,
  panelPromptReferenceTag,
  panelPromptTemplate,
  panelRegistration,
  type ArmName,
  type PanelAnswer
} from "./ingestion-ab-registration.ts";

export class PanelInputError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "PanelInputError";
  }
}

export interface SummaryOf {
  path: string;
  text: string;
}

export interface PanelPage {
  /** 1-based page number in the shuffled order; the only name a judge sees. */
  page: number;
  /** The whole page: the frozen prompt with the two texts in. */
  prompt: string;
}

export interface PanelKeyEntry {
  page: number;
  item: string;
  arm: ArmName;
}

export interface PanelPages {
  seed: string;
  pages: PanelPage[];
  key: PanelKeyEntry[];
  /** Items that could not be judged and why (an item missing from A1, A2 or B1). */
  skipped: Array<{ item: string; missingIn: ArmName[] }>;
  /** Items one arm of the pair has and the other lacks, in either direction (D53 R3): the panel is then inconclusive. */
  unpaired: UnpairedItem[];
}

export interface UnpairedItem {
  item: string;
  missingIn: ArmName;
}

/** A seeded stream of integers: sha256 of `seed:counter`, so the order depends on nothing but the seed. */
function* seededStream(seed: string): Generator<number> {
  for (let counter = 0; ; counter += 1) {
    const digest = createHash("sha256").update(`${seed}:${counter}`).digest();
    yield digest.readUInt32BE(0);
  }
}

/** A Fisher-Yates shuffle that depends only on the seed (the arms' build commit sha). */
export function seededOrder<T>(items: readonly T[], seed: string): T[] {
  const result = [...items];
  const stream = seededStream(seed);
  for (let index = result.length - 1; index > 0; index -= 1) {
    const pick = stream.next().value % (index + 1);
    [result[index], result[pick]] = [result[pick]!, result[index]!];
  }
  return result;
}

export function renderPanelPrompt(reference: string, candidate: string): string {
  return panelPromptTemplate
    .replace(panelPromptReferenceTag, () => reference)
    .replace(panelPromptCandidateTag, () => candidate);
}

/**
 * The blind pages of one round: a lever arm (B1, B2 or L2a) against a control (A2, A3 or A2), each over A1's summary.
 * `seed` is the arms' build commit sha, held in the report before the first arm.
 */
export function buildPanelPages(input: {
  seed: string;
  reference: readonly SummaryOf[];
  candidates: ReadonlyArray<{ arm: ArmName; summaries: readonly SummaryOf[] }>;
}): PanelPages {
  if (!/^[0-9a-f]{7,64}$/u.test(input.seed))
    throw new PanelInputError(
      "the panel's order is seeded by the arms' build commit sha: give it as 7 to 64 hex characters"
    );
  const reference = new Map(input.reference.map((item) => [item.path, item.text] as const));
  const sets = input.candidates.map((candidate) => ({
    arm: candidate.arm,
    summaries: new Map(candidate.summaries.map((item) => [item.path, item.text] as const))
  }));
  const items = [...reference.keys()].sort();
  const entries: Array<{ item: string; arm: ArmName; prompt: string }> = [];
  const skipped: PanelPages["skipped"] = [];
  const unpaired: UnpairedItem[] = [];
  for (const item of items) {
    const missing = sets.filter((set) => !set.summaries.has(item)).map((set) => set.arm);
    if (missing.length === 0) {
      for (const set of sets)
        entries.push({
          item,
          arm: set.arm,
          prompt: renderPanelPrompt(reference.get(item)!, set.summaries.get(item)!)
        });
    } else {
      skipped.push({ item, missingIn: missing });
      // A summary in one arm of the pair and missing in the other, in either direction, is listed (D53 R3).
      if (missing.length < sets.length)
        for (const arm of missing) unpaired.push({ item, missingIn: arm });
    }
  }
  for (const set of sets)
    for (const item of set.summaries.keys())
      if (!reference.has(item) && !skipped.some((entry) => entry.item === item))
        skipped.push({ item, missingIn: ["A1"] });
  if (entries.length === 0)
    throw new PanelInputError(
      "no summary is present in A1 and in every candidate arm: there is nothing to judge"
    );
  const order = seededOrder(entries, input.seed);
  return {
    seed: input.seed,
    pages: order.map((entry, index) => ({ page: index + 1, prompt: entry.prompt })),
    key: order.map((entry, index) => ({ page: index + 1, item: entry.item, arm: entry.arm })),
    skipped,
    unpaired: unpaired.sort((a, b) => (a.item < b.item ? -1 : a.item > b.item ? 1 : 0))
  };
}

/** One judge's answers: the page number to its one word. */
export interface JudgeAnswers {
  judge: string;
  answers: Record<string, string>;
}

const answerOf = (text: string): PanelAnswer | null => {
  const word = text.trim().toLowerCase();
  return (panelRegistration.answers as readonly string[]).includes(word)
    ? (word as PanelAnswer)
    : null;
};

/** The majority of the answers, or "same" for a split with no majority (1-1-1); refuses a short or odd panel. */
export function majorityVerdict(answers: readonly PanelAnswer[]): PanelAnswer {
  if (answers.length !== panelRegistration.judges)
    throw new PanelInputError(
      `a page needs ${panelRegistration.judges} answers, not ${answers.length}`
    );
  const counts = new Map<PanelAnswer, number>();
  for (const answer of answers) counts.set(answer, (counts.get(answer) ?? 0) + 1);
  for (const [answer, count] of counts) if (count * 2 > answers.length) return answer;
  return "same";
}

export interface PageVerdict {
  page: number;
  item: string;
  arm: ArmName;
  answers: PanelAnswer[];
  verdict: PanelAnswer;
}

/** Combines the judges' answers with the key: every page answered by every judge, with a valid word. */
export function pageVerdicts(
  key: readonly PanelKeyEntry[],
  judges: readonly JudgeAnswers[]
): PageVerdict[] {
  if (judges.length !== panelRegistration.judges)
    throw new PanelInputError(
      `the panel has ${panelRegistration.judges} judges, not ${judges.length}`
    );
  const names = new Set(judges.map((judge) => judge.judge));
  if (names.size !== judges.length)
    throw new PanelInputError("two answer files name the same judge");
  return key.map((entry) => {
    const answers = judges.map((judge) => {
      const raw = judge.answers[String(entry.page)];
      if (raw === undefined)
        throw new PanelInputError(`judge ${judge.judge} did not answer page ${entry.page}`);
      const answer = answerOf(raw);
      if (!answer)
        throw new PanelInputError(
          `judge ${judge.judge} answered page ${entry.page} with "${raw.trim().slice(0, 20)}": one of worse, same or better`
        );
      return answer;
    });
    return { ...entry, answers, verdict: majorityVerdict(answers) };
  });
}

export interface PanelItem {
  item: string;
  candidateWorse: boolean;
  controlWorse: boolean;
}

/** One round of the panel: a lever arm's pages against its control's, over the items both have. */
export interface PanelRound {
  candidate: ArmName;
  control: ArmName;
  items: PanelItem[];
  /** Items whose summary one arm of the pair lacks and the other has (D53 R3). */
  unpaired: UnpairedItem[];
}

/** w_i for each item of each arm from the page verdicts; the round pairs the two arms. */
export function panelRound(
  verdicts: readonly PageVerdict[],
  candidate: ArmName,
  control: ArmName,
  unpaired: readonly UnpairedItem[] = []
): PanelRound {
  const worse = (arm: ArmName) =>
    new Map(
      verdicts
        .filter((entry) => entry.arm === arm)
        .map((entry) => [entry.item, entry.verdict === "worse"] as const)
    );
  const left = worse(candidate);
  const right = worse(control);
  if (left.size === 0 || right.size === 0)
    throw new PanelInputError(
      `the answers hold no page of ${left.size === 0 ? candidate : control}`
    );
  const items = [...left.keys()]
    .filter((item) => right.has(item))
    .sort()
    .map((item) => ({ item, candidateWorse: left.get(item)!, controlWorse: right.get(item)! }));
  return { candidate, control, items, unpaired: [...unpaired] };
}

export interface PanelOutcome {
  state: "pass" | "fail" | "inconclusive";
  n: number;
  /** The mean of d_i. */
  m: number;
  /** The paired half-width: z x sd(d) / sqrt(n). */
  hw: number;
  sd: number;
  /** m - hw. */
  lower: number;
  /** The lever's items judged worse and the control's, as counts. */
  candidateWorse: number;
  controlWorse: number;
  reason: string | null;
}

/** The registered paired rule over the pooled d_i of the rounds; refuses fewer than two items (no sd). */
export function panelOutcome(rounds: readonly PanelRound[]): PanelOutcome {
  const diffs = rounds.flatMap((round) =>
    round.items.map((item) => Number(item.candidateWorse) - Number(item.controlWorse))
  );
  const n = diffs.length;
  if (n < 2)
    throw new PanelInputError(
      `the panel judged ${n} items in both arms: the paired rule needs at least two to have a spread`
    );
  const m = diffs.reduce((sum, value) => sum + value, 0) / n;
  const variance = diffs.reduce((sum, value) => sum + (value - m) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(variance);
  const hw = (panelRegistration.z * sd) / Math.sqrt(n);
  const lower = m - hw;
  const candidateWorse = rounds.reduce(
    (s, r) => s + r.items.filter((i) => i.candidateWorse).length,
    0
  );
  const controlWorse = rounds.reduce((s, r) => s + r.items.filter((i) => i.controlWorse).length, 0);
  const base = { n, m, hw, sd, lower, candidateWorse, controlWorse };
  // D53 R3: a summary in one arm of a pair and missing in the other, in either direction, makes the panel inconclusive
  // and is listed; otherwise the registered rule (m and its half-width only).
  const unpaired = rounds.flatMap((round) => round.unpaired);
  if (unpaired.length > 0)
    return {
      ...base,
      state: "inconclusive",
      reason: `${unpaired.length} summaries are missing from one arm of a pair: ${unpaired
        .slice(0, 5)
        .map((entry) => `${entry.item} (${entry.missingIn})`)
        .join(", ")}${unpaired.length > 5 ? ", ..." : ""}`
    };
  if (m <= panelRegistration.passMax + epsilon) return { ...base, state: "pass", reason: null };
  if (lower > panelRegistration.passMax + epsilon) return { ...base, state: "fail", reason: null };
  return { ...base, state: "inconclusive", reason: null };
}
