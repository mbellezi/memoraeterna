/**
 * Topic names (`topic.name`, repaired by `topic.name.repair`): the naming service needs a database and
 * the tree, so this is its `nameCall` loop over its own pure functions: `validateNamingOutput`,
 * `retryCall`, `describeRejections` and `buildTopicNameRepairPrompt`, with the rejected topics asked
 * again up to `naming.repairAttempts` times. The call is put back from the JSON the prompt shows.
 *
 * SOAK24B repair R5's arms choose its components by environment (as R1's replay reads its pinned
 * rooms), so `writer-replay.ts` stays as it is:
 * - `MEMORA_REPLAY_NAMING_COMPONENTS`: a comma list of `parent` (a held parent title is shown),
 *   `bound` (descriptions accepted up to 300 characters) and `shape` (the call's own grammar, read by
 *   `grammar-schema-per-call.ts`), or `none` for the naming before R5 (the N1-only arm). Unset, the
 *   product's own: `parent` and `bound`, with `shape` when `topicNamingCallGrammar` ships it.
 * - `MEMORA_REPLAY_NAMING_HELD_PARENT=1`: the (C) inputs. Only the recorded re-asks whose reason line
 *   names a parent the first prompt showed as null are read, each as a first call over the topics
 *   it re-asks, with that parent's title held (`parentHeldTitle`); every first prompt is set aside.
 */
import { z } from "zod";
import {
  countNamingRejections,
  defaultTopicTreeConfig,
  describeRejections,
  namingCallTopics,
  namingPromptGroups,
  retryCall,
  sameTopicTitle,
  validateNamingOutput,
  type NamingCall,
  type NamingGroup,
  type NamingMember,
  type NamingTopic,
  type NamingValidation,
  type NamingValidationContext
} from "@app/domain/topic-tree";
import { topicLimits, type AiOutputContract } from "@app/domain";

import { topicNameOperation } from "../../../apps/desktop/src/main/services/ai-task-parameters.js";
import {
  buildTopicNamePrompt,
  buildTopicNameRepairPrompt,
  topicNamingCallContract
} from "../../../apps/desktop/src/main/services/topic-tree/topic-prompts.js";
import {
  topicNamingCallGrammar,
  topicNamingLimits
} from "../../../apps/desktop/src/main/services/topic-tree/topic-naming.js";
import { errorCode, normalizeName, share, wordOverlap } from "./text.ts";
import type { Digest, FlowOutcome, Prepared, ReplayCaller, YieldMetrics } from "./types.ts";
import { syntheticId, type RecordedCall } from "../replay-cassette.ts";

const firstPromptStart = "Name the numbered topics of a personal knowledge library";
const repairMarker = "\n\nThe answer you gave for the topics above was rejected.";

/** The parts of SOAK24B repair R5 a replay arm turns on. */
export const namingComponents = ["bound", "parent", "shape"] as const;
export type NamingComponent = (typeof namingComponents)[number];

/** The components an arm names (`MEMORA_REPLAY_NAMING_COMPONENTS`), sorted; see the file comment. */
export function namingComponentsOf(
  value: string | undefined = process.env.MEMORA_REPLAY_NAMING_COMPONENTS
): NamingComponent[] {
  const text = value?.trim() ?? "";
  if (text === "")
    return topicNamingCallGrammar ? ["bound", "parent", "shape"] : ["bound", "parent"];
  if (text === "none") return [];
  const names = [...new Set(text.split(",").map((name) => name.trim()))].sort();
  for (const name of names)
    if (!(namingComponents as readonly string[]).includes(name))
      throw new Error(
        `MEMORA_REPLAY_NAMING_COMPONENTS: unknown "${name}" (known: ${namingComponents.join(", ")}, none).`
      );
  return names as NamingComponent[];
}

/** Whether the run reads the (C) inputs (`MEMORA_REPLAY_NAMING_HELD_PARENT=1`). */
export function heldParentInputs(
  value: string | undefined = process.env.MEMORA_REPLAY_NAMING_HELD_PARENT
): boolean {
  return value?.trim() === "1";
}

/** The call as the naming before R5 showed it: a held parent title left out of the prompt. */
export function withoutHeldParents(call: NamingCall): NamingCall {
  return {
    groups: call.groups.map((group) => {
      const shown = { ...group };
      delete shown.parentHeldTitle;
      return shown;
    })
  };
}

/**
 * The held parents a recorded re-ask names: `alias -> parent title` from its reason lines of the
 * form `T3: the title "…" repeats the parent title "…"` (`describeRejections`).
 */
export function heldParentsNamed(repairText: string): Map<string, string> {
  const named = new Map<string, string>();
  for (const line of repairText.split("\n")) {
    const match = /^(T\d+): the title ".*" repeats the parent title "(.*)"$/u.exec(line);
    if (match) named.set(match[1]!, match[2]!);
  }
  return named;
}

/** Strings of an answer that end at a grammar guard (the storage limits), read leniently. */
export function guardBoundStrings(output: string): number {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return 0;
  }
  const topics = (parsed as { topics?: unknown }).topics;
  if (!Array.isArray(topics)) return 0;
  let hits = 0;
  for (const item of topics) {
    if (typeof item !== "object" || item === null) continue;
    const { title, description, aliases } = item as Record<string, unknown>;
    if (typeof title === "string" && title.length >= topicLimits.titleMaxLength) hits += 1;
    if (typeof description === "string" && description.length >= topicLimits.descriptionMaxLength)
      hits += 1;
    if (Array.isArray(aliases))
      for (const alias of aliases)
        if (typeof alias === "string" && alias.length >= topicLimits.aliasMaxLength) hits += 1;
  }
  return hits;
}

const answerShape = z.object({
  topics: z.array(
    z.object({
      alias: z.string(),
      title: z.string(),
      description: z.string(),
      aliases: z.array(z.string()).optional(),
      language: z.string()
    })
  )
});
export const topicNamesAnswerContract = { name: "topic_names", contract: answerShape } as const;

interface PromptNote {
  title: string;
  idea?: string;
}
interface PromptTopic {
  alias: string;
  current_title?: string;
  size: number;
  subtopics?: Array<{ title: string | null; size: number; notes?: PromptNote[] }>;
  notes?: PromptNote[];
}
interface PromptGroup {
  parent: string | null;
  named_siblings: string[];
  topics: PromptTopic[];
}

function members(notes: readonly PromptNote[] | undefined, seed: string): NamingMember[] {
  return (notes ?? []).map((note, index) => ({
    key: `${seed}:${index}` as NamingMember["key"],
    kind: "note" as const,
    title: note.title,
    idea: note.idea ?? null,
    rootSource: null
  }));
}

/**
 * The call a `topics` block shows: its groups, topics, subtopics and the notes of each. `heldTitles`
 * gives, by group index, the title a parent shown as null held (R5's (C) inputs): the group keeps
 * `parentTitle: null` and gets `parentHeldTitle`, as the service builds a parent named later.
 */
export function namingCallOf(
  groups: readonly PromptGroup[],
  heldTitles: ReadonlyMap<number, string> = new Map()
): NamingCall {
  return {
    groups: groups.map((group, groupIndex): NamingGroup => ({
      parentId: syntheticId(300_000 + groupIndex),
      parentTitle: group.parent,
      ...(group.parent === null && heldTitles.has(groupIndex)
        ? { parentHeldTitle: heldTitles.get(groupIndex)! }
        : {}),
      namedSiblings: [...group.named_siblings],
      topics: group.topics.map((topic): NamingTopic => {
        const subtopics = (topic.subtopics ?? []).map((subtopic, index) => ({
          title: subtopic.title,
          size: subtopic.size,
          members: members(subtopic.notes, `${topic.alias}:s${index}`)
        }));
        return {
          topicId: syntheticId(400_000 + Number(topic.alias.replace(/\D+/gu, ""))),
          alias: topic.alias,
          size: topic.size,
          members: members(topic.notes, topic.alias),
          subtopics,
          childTitles: subtopics.flatMap((subtopic) =>
            subtopic.title === null ? [] : [subtopic.title]
          ),
          currentTitle: topic.current_title ?? null
        };
      })
    }))
  };
}

function digestOfValidation(validation: NamingValidation): Digest {
  return {
    titles: Object.fromEntries(
      [...validation.accepted]
        .sort((a, b) => a.alias.localeCompare(b.alias))
        .map((name) => [name.alias, normalizeName(name.title)])
    ),
    rejected: validation.rejected.length,
    // The kinds of what stays rejected (R4); counts only, no proposed title.
    rejectedBy: countNamingRejections(validation.rejected)
  };
}

function compare(local: Digest, recorded: Digest): YieldMetrics {
  const mine = local.titles as Record<string, string>;
  const theirs = recorded.titles as Record<string, string>;
  const aliases = Object.keys(theirs);
  const named = aliases.filter((alias) => mine[alias] !== undefined);
  return {
    namedShare: share(named.length, aliases.length),
    exactTitle: share(
      named.filter((alias) => mine[alias] === theirs[alias]).length,
      aliases.length
    ),
    titleOverlap:
      aliases.length === 0
        ? 1
        : named.reduce((sum, alias) => sum + wordOverlap(mine[alias]!, theirs[alias]!), 0) /
          aliases.length
  };
}

/** A naming call's output allowance, as the service sets it. */
export function namingOutputLimit(call: NamingCall): number {
  return (
    topicNamingLimits.outputTokensBase +
    topicNamingLimits.outputTokensPerTopic * namingCallTopics(call).length
  );
}

/**
 * What R5's replay report reads of one flow, beside the R4 digest: the arm's components, the
 * topics asked and those under a held parent, whether an answer stopped at its token allowance (a
 * `malformed` there is a max-tokens stop), the strings that end at a grammar guard, the first
 * answer's rejections of a held parent's title, and final titles equal to one (never expected).
 */
export interface NamingFlowFacts {
  components: NamingComponent[];
  topics: number;
  heldTopics: number;
  /** Per answer, in order: its output tokens reached the call's allowance (null: not reported). */
  atTokenLimit: Array<boolean | null>;
  guardBoundStrings: number;
  heldParentRejectedFirst: number;
  /** (C): the topics the recorded re-ask rejected for its held parent, and those the first answer still did. */
  heldCases: number;
  heldCasesRejectedFirst: number;
  finalSameAsHeld: number;
}

function heldTopicsOf(call: NamingCall): number {
  return call.groups.reduce(
    (sum, group) => sum + (group.parentHeldTitle ? group.topics.length : 0),
    0
  );
}

export function prepareTopicNames(
  call: RecordedCall,
  split: { language: string; body: string }
): Prepared | null {
  if (call.taskType !== "structured-output") return null;
  const { language } = split;
  let body = split.body;
  if (!body.startsWith(firstPromptStart)) return null;
  const heldMode = heldParentInputs();
  const repairAt = body.indexOf(repairMarker);
  let held = new Map<string, string>();
  if (heldMode) {
    // (C): a recorded re-ask is read as a first call over the topics it re-asks.
    if (repairAt < 0)
      return {
        kind: "unreconstructable",
        contract: "topic-names",
        reason: "not_a_held_parent_reask"
      };
    held = heldParentsNamed(body.slice(repairAt + 2));
    body = body.slice(0, repairAt);
  } else if (repairAt >= 0) return { kind: "recorded_repair", contract: "topic-names" };
  const topicsAt = body.lastIndexOf("\nTopics:\n");
  if (topicsAt < 0)
    return { kind: "unreconstructable", contract: "topic-names", reason: "no_topics_block" };
  const json = body.slice(topicsAt + "\nTopics:\n".length);
  let groups: PromptGroup[];
  try {
    groups = JSON.parse(json) as PromptGroup[];
  } catch {
    return { kind: "unreconstructable", contract: "topic-names", reason: "topics_not_parsed" };
  }
  if (!Array.isArray(groups) || groups.length === 0)
    return { kind: "unreconstructable", contract: "topic-names", reason: "topics_not_parsed" };
  const heldTitles = new Map<number, string>();
  const heldCases = new Set<string>();
  if (heldMode) {
    groups.forEach((group, index) => {
      if (group.parent !== null) return;
      const title = group.topics.map((topic) => held.get(topic.alias)).find((name) => name);
      if (!title) return;
      heldTitles.set(index, title);
      for (const topic of group.topics)
        if (held.get(topic.alias) === title) heldCases.add(topic.alias);
    });
    if (heldTitles.size === 0)
      return { kind: "unreconstructable", contract: "topic-names", reason: "no_held_parent" };
  }
  const naming = defaultTopicTreeConfig.naming;
  const promptInput = { contentLanguage: language, config: naming };
  const components = namingComponentsOf();
  const namingCall = namingCallOf(groups, heldTitles);
  // The recording showed every held parent as null (the naming before R5).
  if (JSON.stringify(namingPromptGroups(withoutHeldParents(namingCall))) !== JSON.stringify(groups))
    return {
      kind: "unreconstructable",
      contract: "topic-names",
      reason: "inputs_differ_when_rebuilt"
    };
  // What a prompt shows of a call under this arm: a held parent only with `parent`.
  const shown = (asked: NamingCall) =>
    components.includes("parent") ? asked : withoutHeldParents(asked);
  const current = buildTopicNamePrompt(shown(namingCall), promptInput);
  const context: NamingValidationContext = {
    contentLanguage: language,
    config: naming,
    ...(components.includes("bound")
      ? {}
      : { descriptionAcceptMaxChars: naming.descriptionMaxChars })
  };
  const answerContractFor = (asked: NamingCall): AiOutputContract => {
    const narrowed = components.includes("shape")
      ? topicNamingCallContract(asked, language, naming).callContract
      : undefined;
    return narrowed
      ? { ...topicNamesAnswerContract, callContract: narrowed }
      : topicNamesAnswerContract;
  };
  const limitFor = namingOutputLimit;
  const sameAsHeld = (validation: NamingValidation, asked: NamingCall) => {
    const heldOf = new Map<string, string>();
    for (const group of asked.groups)
      if (group.parentHeldTitle)
        for (const topic of group.topics) heldOf.set(topic.topicId, group.parentHeldTitle);
    return validation.accepted.filter((name) => {
      const title = heldOf.get(name.topicId);
      return title !== undefined && sameTopicTitle(title, name.title);
    }).length;
  };
  return {
    kind: "item",
    item: {
      contract: "topic-names",
      fidelity: "product-pure",
      taskType: "structured-output",
      operation: topicNameOperation,
      language,
      body,
      current,
      answerContract: topicNamesAnswerContract,
      digestOf: (output) => digestOfValidation(validateNamingOutput(output, namingCall, context)),
      compare,
      async run(caller: ReplayCaller, prompts): Promise<FlowOutcome> {
        const ask = (asked: NamingCall, prompt: string, attempt: number) =>
          caller({
            contract: "topic-names",
            taskType: "structured-output",
            prompt,
            language,
            operation: topicNameOperation,
            attempt,
            isRepair: attempt > 0,
            maxOutputTokens: limitFor(asked),
            answerContract: answerContractFor(asked)
          });
        const facts: NamingFlowFacts = {
          components,
          topics: namingCallTopics(namingCall).length,
          heldTopics: heldTopicsOf(namingCall),
          atTokenLimit: [],
          guardBoundStrings: 0,
          heldParentRejectedFirst: 0,
          heldCases: heldCases.size,
          heldCasesRejectedFirst: 0,
          finalSameAsHeld: 0
        };
        const answered = (
          asked: NamingCall,
          result: { output: string; outputTokens?: number | undefined }
        ) => {
          facts.atTokenLimit.push(
            typeof result.outputTokens === "number" ? result.outputTokens >= limitFor(asked) : null
          );
          facts.guardBoundStrings += guardBoundStrings(result.output);
        };
        try {
          const first = await ask(namingCall, prompts === "recorded" ? body : current, 0);
          answered(namingCall, first);
          let validation = validateNamingOutput(first.output, namingCall, context);
          // The kinds the first answer was refused for, kept for the repairs' analysis (R4).
          const rejectedFirstBy = countNamingRejections(validation.rejected);
          const heldRejected = validation.rejected.filter((item) => item.parentHidden);
          facts.heldParentRejectedFirst = heldRejected.length;
          facts.heldCasesRejectedFirst = heldRejected.filter((item) =>
            heldCases.has(item.alias)
          ).length;
          for (
            let attempt = 1;
            attempt <= naming.repairAttempts && validation.rejected.length > 0;
            attempt += 1
          ) {
            const retry = retryCall(namingCall, validation);
            if (!retry) break;
            // The reason lines name a held parent as the service's do; the prompt shows it per arm.
            const prompt = buildTopicNameRepairPrompt(
              shown(retry),
              promptInput,
              describeRejections(validation.rejected, retry, language)
            );
            const again = await ask(retry, prompt, attempt);
            answered(retry, again);
            const second = validateNamingOutput(again.output, retry, context);
            validation = {
              accepted: [...validation.accepted, ...second.accepted],
              rejected: second.rejected
            };
          }
          facts.finalSameAsHeld = sameAsHeld(validation, namingCall);
          return {
            ok: validation.rejected.length === 0,
            error: validation.rejected.length === 0 ? null : "naming_rejected",
            digest: { ...digestOfValidation(validation), rejectedFirstBy, naming: facts },
            salvagedItems: 0
          };
        } catch (error) {
          return { ok: false, error: errorCode(error), digest: null, salvagedItems: 0 };
        }
      }
    }
  };
}
