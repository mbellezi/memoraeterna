/**
 * Topic Areas (`topic.areas`, repaired by `topic.areas.repair`; SOAK24B repair R1): the Areas job needs
 * a database and the tree, so this is its `ask` loop over its own pure functions: the call's own
 * contract (`topicAreasCallContract`) on both attempts, `checkAreaAnswer` (the code repair, here with
 * no vectors: a topic left out joins the smallest Area), one repair call when the product would make it
 * (`describeAreaIssues`, `buildTopicAreasRepairPrompt`), and the answer that needed less repair. The
 * units and pinned Areas are put back from the JSON the prompt shows; a pinned Area's kept children
 * are not in the prompt, so a caller that knows them (a clone export) passes their counts: the
 * registry's preparer reads them from `MEMORA_REPLAY_AREAS_KEPT`, a JSON file of counts by cassette key
 * (`areas-inputs.ts requests` writes it).
 *
 * `areasSubsetBodies` builds the card's I6/I7 inputs: two 40-topic subsets of one recorded prompt
 * (odd and even aliases, re-aliased T1..T40) through today's prompt builder.
 */
import { readFileSync } from "node:fs";

import {
  areaUnreadableAnswerLine,
  checkAreaAnswer,
  defaultTopicTreeConfig,
  describeAreaIssues,
  repairedTopics,
  topicTreeConfigWith,
  type AreaAnswerCheck,
  type AreaGroupingInput,
  type AreaProposal,
  type TopicTreeConfig
} from "@app/domain/topic-tree";

import { topicAreasLimits } from "../../../apps/desktop/src/main/services/topic-tree/topic-areas.js";
import {
  buildTopicAreasPrompt,
  buildTopicAreasRepairPrompt,
  parseTopicAreasOutput,
  topicAreasCallContract,
  topicAreasOperation,
  type TopicAreasPromptInput
} from "../../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import { syntheticId, type RecordedCall } from "../replay-cassette.ts";
import { errorCode, share } from "./text.ts";
import type { Digest, FlowOutcome, Prepared, ReplayCaller, YieldMetrics } from "./types.ts";

const firstPromptStart = "Group the numbered topics of a personal knowledge library into Areas";
const repairMarker = "\n\nThe grouping you gave for the topics above was rejected.";
const pinnedLabel = "\nPinned areas:\n";
const topicsLabel = "\nTopics:\n";
const boundsPattern =
  /Create about (\d+) Areas, never fewer than (\d+) and never more than (\d+),/u;

interface PromptPinned {
  alias: string;
  title: string;
  description?: string;
}
interface PromptTopic {
  alias: string;
  titles: string[];
}

/** What a first Areas prompt shows: its bounds, pinned Areas and topics, as the builder took them. */
export interface AreasPromptParts {
  bounds: TopicAreasPromptInput["areas"];
  pinned: PromptPinned[];
  topics: PromptTopic[];
}

/** Takes a first Areas prompt apart; a string is the reason it could not be. */
export function areasPromptParts(body: string): AreasPromptParts | string {
  const bounds = boundsPattern.exec(body);
  if (!bounds) return "no_bounds";
  const pinnedAt = body.lastIndexOf(pinnedLabel);
  const topicsAt = body.lastIndexOf(topicsLabel);
  if (pinnedAt < 0 || topicsAt < pinnedAt) return "no_topics_block";
  try {
    const pinned = JSON.parse(body.slice(pinnedAt + pinnedLabel.length, topicsAt)) as unknown;
    const topics = JSON.parse(body.slice(topicsAt + topicsLabel.length)) as unknown;
    if (!Array.isArray(pinned) || !Array.isArray(topics) || topics.length === 0)
      return "topics_not_parsed";
    return {
      bounds: { target: Number(bounds[1]), min: Number(bounds[2]), max: Number(bounds[3]) },
      pinned: pinned as PromptPinned[],
      topics: topics as PromptTopic[]
    };
  } catch {
    return "topics_not_parsed";
  }
}

/** Today's prompt for those parts. */
function promptOf(parts: AreasPromptParts, language: string): string {
  return buildTopicAreasPrompt({
    contentLanguage: language,
    areas: parts.bounds,
    pinned: parts.pinned.map((area) => ({
      alias: area.alias,
      title: area.title,
      description: area.description ?? null
    })),
    topics: parts.topics.map((topic) => ({ alias: topic.alias, titles: [...topic.titles] }))
  });
}

/** The grouping input the parts stand for: synthetic IDs, the aliases as shown. */
/**
 * The grouping input a recorded prompt shows. Its fixed Areas are the prompt's pinned list, which
 * holds only titled ones: a product input with an untitled fixed Area (the prompt then skips its
 * alias, `A1, A3`) counts it in the band and in validation, and the replay cannot. The call grammar
 * is the same either way except for that band (the product's tuple never names an untitled Area).
 */
function groupingInputOf(
  parts: AreasPromptParts,
  kept: Readonly<Record<string, number>>
): AreaGroupingInput {
  const areaId = syntheticId(499_999);
  return {
    rootId: syntheticId(499_998),
    units: parts.topics.map((topic, index) => ({
      alias: topic.alias,
      topicId: syntheticId(500_000 + index),
      areaId,
      depth: 2 as const,
      title: null
    })),
    fixed: parts.pinned.map((area, index) => ({
      alias: area.alias,
      topicId: syntheticId(600_000 + index),
      title: area.title,
      description: area.description ?? null,
      kept: Array.from({ length: kept[area.alias] ?? 0 }, (_, child) =>
        syntheticId(700_000 + index * 1_000 + child)
      ),
      reason: "protected" as const
    })),
    areas: [areaId]
  };
}

/** An answer read as the product reads it, or null when it is not JSON of the required shape. */
function readProposal(output: string): AreaProposal | null {
  try {
    return parseTopicAreasOutput(output);
  } catch {
    return null;
  }
}

/** The groups of an answer: each entry's members in alias order, entries by their first member. */
function groupsOf(proposal: AreaProposal): string[][] {
  const number = (alias: string) => Number(alias.replace(/\D+/gu, "")) || 0;
  return proposal.areas
    .map((entry) => [...entry.members].sort((a, b) => number(a) - number(b)))
    .filter((members) => members.length > 0)
    .sort((a, b) => number(a[0]!) - number(b[0]!));
}

function issueCounts(check: AreaAnswerCheck | null): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const issue of check?.issues ?? []) counts[issue.code] = (counts[issue.code] ?? 0) + 1;
  return counts;
}

/** Whether two aliases share an Area, for every pair of the recorded answer's aliases. */
function pairAgreement(local: string[][], recorded: string[][]): number {
  const areaOf = (groups: string[][]) =>
    new Map(groups.flatMap((members, area) => members.map((alias) => [alias, area] as const)));
  const mine = areaOf(local);
  const theirs = areaOf(recorded);
  const aliases = [...theirs.keys()];
  let pairs = 0;
  let agree = 0;
  for (let i = 0; i < aliases.length; i += 1)
    for (let j = i + 1; j < aliases.length; j += 1) {
      pairs += 1;
      const a = aliases[i]!;
      const b = aliases[j]!;
      const same = theirs.get(a) === theirs.get(b);
      const mineA = mine.get(a);
      const mineB = mine.get(b);
      const mineSame = mineA !== undefined && mineA === mineB;
      if (same === mineSame) agree += 1;
    }
  return share(agree, pairs);
}

function compare(local: Digest, recorded: Digest): YieldMetrics {
  const mine = local.groups as string[][];
  const theirs = recorded.groups as string[][];
  return {
    pairAgreement: pairAgreement(mine, theirs),
    areaCountRatio: theirs.length === 0 ? 1 : mine.length / theirs.length
  };
}

export interface AreasItemOptions {
  /** Children each pinned Area keeps, by alias (absent: none); they set its room. */
  kept?: Readonly<Record<string, number>>;
}

/**
 * The replay item of a first Areas prompt (a recording's body, or an exported request's): its flow
 * is the product's ask loop on a local writer, with the call's own contract on both attempts.
 */
export function areasItemFromPrompt(
  body: string,
  language: string,
  options: AreasItemOptions = {}
): Prepared {
  const parts = areasPromptParts(body);
  const unreconstructable = (reason: string): Prepared => ({
    kind: "unreconstructable",
    contract: "areas",
    reason
  });
  if (typeof parts === "string") return unreconstructable(parts);
  let config: TopicTreeConfig;
  try {
    config = topicTreeConfigWith({ areas: parts.bounds });
  } catch {
    return unreconstructable("bounds_invalid");
  }
  const current = promptOf(parts, language);
  // The data blocks rebuilt from the parts are the recorded ones (the instructions may have moved).
  const blocks = (text: string) => text.slice(text.lastIndexOf(pinnedLabel));
  if (blocks(current) !== blocks(body)) return unreconstructable("inputs_differ_when_rebuilt");
  const input = groupingInputOf(parts, options.kept ?? {});
  const contract = topicAreasCallContract(input, config);
  const noVectors = new Map();
  const maxOutputTokens = Math.min(
    topicAreasLimits.outputTokensMax,
    topicAreasLimits.outputTokensBase + topicAreasLimits.outputTokensPerTopic * input.units.length
  );
  const check = (proposal: AreaProposal | null): AreaAnswerCheck | null =>
    proposal === null ? null : checkAreaAnswer(input, proposal, config, noVectors);
  return {
    kind: "item",
    item: {
      contract: "areas",
      fidelity: "product-pure",
      taskType: "structured-output",
      operation: topicAreasOperation,
      language,
      body,
      current,
      answerContract: contract,
      digestOf: (output) => {
        const proposal = readProposal(output);
        return proposal === null ? null : { groups: groupsOf(proposal) };
      },
      compare,
      async run(caller: ReplayCaller, prompts): Promise<FlowOutcome> {
        const ask = (prompt: string, attempt: number) =>
          caller({
            contract: "areas",
            taskType: "structured-output",
            prompt,
            language,
            operation: topicAreasOperation,
            attempt,
            isRepair: attempt > 0,
            maxOutputTokens,
            answerContract: contract
          });
        try {
          const first = await ask(prompts === "recorded" ? body : current, 0);
          const firstProposal = readProposal(first.output);
          const firstCheck = check(firstProposal);
          const reason = firstCheck === null ? "unreadable" : firstCheck.callReason;
          let secondCheck: AreaAnswerCheck | null = null;
          let calls = 1;
          if (reason !== null) {
            const problems =
              firstProposal !== null && firstCheck !== null
                ? describeAreaIssues(input, firstProposal, firstCheck.issues, config)
                : areaUnreadableAnswerLine;
            // The product builds the repair on the prompt it made (`prepared.prompt`).
            const second = await ask(buildTopicAreasRepairPrompt(current, language, problems), 1);
            calls = 2;
            secondCheck = check(readProposal(second.output));
          }
          // The product's choice: of the answers that validate, the one that needed fewer topics
          // repaired, the repair call's answer winning a tie.
          let chosen: AreaAnswerCheck | null = null;
          for (const candidate of [firstCheck, secondCheck]) {
            if (candidate === null || !candidate.validation.ok) continue;
            const repaired = repairedTopics(candidate.report);
            if (chosen === null || repaired <= repairedTopics(chosen.report)) chosen = candidate;
          }
          // The one-topic bar reads new Areas only: the call grammar writes every pinned Area with
          // room on every call (R1b), even with no member, and a pinned Area given one topic is no
          // one-topic Area.
          const firstNew = firstProposal?.areas.filter((entry) => "new" in entry) ?? [];
          const digest: Digest = {
            groups: chosen === null ? [] : groupsOf(chosen.proposal),
            calls,
            repairReason: reason ?? "none",
            firstIssues: issueCounts(firstCheck),
            secondIssues: issueCounts(secondCheck),
            firstAreas: firstNew.length,
            firstOneTopicAreas: firstNew.filter((entry) => entry.members.length === 1).length,
            firstModelPlacedShare: firstCheck === null ? 0 : 1 - firstCheck.missingShare
          };
          if (chosen === null)
            return {
              ok: false,
              error: (secondCheck ?? firstCheck) === null ? "invalid_output" : "invalid",
              digest,
              salvagedItems: 0
            };
          return { ok: true, error: null, digest, salvagedItems: repairedTopics(chosen.report) };
        } catch (error) {
          return { ok: false, error: errorCode(error), digest: null, salvagedItems: 0 };
        }
      }
    }
  };
}

const keptFiles = new Map<string, Record<string, Record<string, number>>>();

/** The kept-children counts of a cassette key, from the file `MEMORA_REPLAY_AREAS_KEPT` names. */
export function keptFor(
  key: string,
  file: string | undefined = process.env.MEMORA_REPLAY_AREAS_KEPT
): Record<string, number> {
  if (!file) return {};
  let byKey = keptFiles.get(file);
  if (!byKey) {
    byKey = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, number>>;
    keptFiles.set(file, byKey);
  }
  return byKey[key] ?? {};
}

/** The registry's preparer: a recorded first Areas prompt, or a recorded repair (not replayed). */
export function prepareAreas(
  call: RecordedCall,
  split: { language: string; body: string }
): Prepared | null {
  if (call.taskType !== "structured-output") return null;
  if (!split.body.startsWith(firstPromptStart)) return null;
  if (split.body.includes(repairMarker)) return { kind: "recorded_repair", contract: "areas" };
  return areasItemFromPrompt(split.body, split.language, { kept: keptFor(call.key) });
}

/**
 * Two subsets of a recorded first prompt's topics (odd and even aliases, the first `size` of each),
 * re-aliased T1.. and rebuilt with today's builder; null when the prompt cannot be taken apart or
 * either subset is short.
 */
export function areasSubsetBodies(
  body: string,
  language: string,
  size = 40
): Array<{ name: "odd" | "even"; body: string }> | null {
  const parts = areasPromptParts(body);
  if (typeof parts === "string") return null;
  const number = (alias: string) => Number(alias.replace(/\D+/gu, ""));
  const subsets: Array<{ name: "odd" | "even"; body: string }> = [];
  for (const [name, parity] of [
    ["odd", 1],
    ["even", 0]
  ] as const) {
    const topics = parts.topics
      .filter((topic) => number(topic.alias) % 2 === parity)
      .slice(0, size);
    if (topics.length < size) return null;
    const subset: AreasPromptParts = {
      bounds: parts.bounds,
      pinned: parts.pinned,
      topics: topics.map((topic, index) => ({ alias: `T${index + 1}`, titles: topic.titles }))
    };
    subsets.push({ name, body: promptOf(subset, language) });
  }
  return subsets;
}

/** The default bounds, for a caller that builds a prompt with no recording. */
export const defaultAreasBounds: TopicAreasPromptInput["areas"] = {
  target: defaultTopicTreeConfig.areas.target,
  min: defaultTopicTreeConfig.areas.min,
  max: defaultTopicTreeConfig.areas.max
};
