// The prompts of the Topic Tree Engine (F2 T18): topic names, the repair that re-asks only the
// rejected topics, the Areas grouping (T24 calls it) and the placement gate's ranker instruction
// (T23) and the overview with its support check (T31). Every prompt lives in the catalog
// (`rules/ai.md`); these builders only supply declared, bounded data. Prompts are a function of
// content, never of IDs (D22): the data they receive is already in content-key order and carries
// aliases, not IDs.
import {
  TopicOverviewOutputSchema,
  TopicOverviewPatchOutputSchema,
  overviewPatchCitedExcerpt,
  topicLimits,
  topicOverviewLimits,
  type AiOutputContract
} from "@app/domain";
import {
  NamingItemSchema,
  namingCallTopics,
  namingPromptGroups,
  parseModelJson,
  statesContentLanguage
} from "@app/domain/topic-tree";
import type { NamingCall, TopicNamingConfig } from "@app/domain/topic-tree";
import { z } from "zod";

import { topicNameOperation, topicOverviewOperation } from "../ai-task-parameters.js";
import { joinPrompts, renderPrompt } from "../prompt-runtime.js";

export { topicNameOperation, topicOverviewOperation };

export const topicNamePromptVersion = "topic-name-v2";
export const topicAreasPromptVersion = "topic-areas-v1";

// The naming operation (`op:topic_name` may route it; `class:write-fast` is the default) is declared
// beside the other operations that change a task's parameter defaults.
/** The AI operation of the Areas call. */
export const topicAreasOperation = "topic_areas";
/** The AI operation of label embeddings. */
export const topicLabelOperation = "topic_label_embedding";

export interface TopicNamePromptInput {
  /** The library's content language as configured (`pt-BR`); the renderer writes its full name. */
  contentLanguage: string;
  config: TopicNamingConfig;
}

/** The naming prompt for one call: groups of sibling topics with their central notes. */
export function buildTopicNamePrompt(call: NamingCall, input: TopicNamePromptInput): string {
  return renderPrompt("topic.name", {
    content_language: input.contentLanguage,
    title_max_chars: input.config.titleMaxChars,
    description_max_chars: input.config.descriptionMaxChars,
    max_aliases: input.config.maxAliases,
    topics: namingPromptGroups(call)
  });
}

/** The same prompt for the rejected topics, with what was wrong with each answer. */
export function buildTopicNameRepairPrompt(
  retry: NamingCall,
  input: TopicNamePromptInput,
  validationErrors: string
): string {
  return joinPrompts(
    buildTopicNamePrompt(retry, input),
    "\n\n",
    renderPrompt("topic.name.repair", { validation_errors: validationErrors })
  );
}

// ---------------------------------------------------------------------------
// Areas (T24 calls this; the grouping is validated in code, D12)

export interface TopicAreasPromptInput {
  contentLanguage: string;
  /** Typed configuration `areas.target`, `areas.min`, `areas.max`. */
  areas: { target: number; min: number; max: number };
  /** Pinned Areas, which stay fixed: an alias (`A1`..) for the answer to refer to. */
  pinned: ReadonlyArray<{ alias: string; title: string; description: string | null }>;
  /** Level-2 topics in content-key order, each with a few central note titles. */
  topics: ReadonlyArray<{ alias: string; titles: readonly string[] }>;
}

export function buildTopicAreasPrompt(input: TopicAreasPromptInput): string {
  return renderPrompt("topic.areas", {
    content_language: input.contentLanguage,
    areas_target: input.areas.target,
    areas_min: input.areas.min,
    areas_max: input.areas.max,
    pinned_areas: input.pinned.map((area) => ({
      alias: area.alias,
      title: area.title,
      ...(area.description === null ? {} : { description: area.description })
    })),
    area_topics: input.topics.map((topic) => ({ alias: topic.alias, titles: [...topic.titles] }))
  });
}

/**
 * The one repair of an Areas answer that code could not mend: the grouping prompt followed by what
 * was wrong with the answer (aliases and counts, never IDs) and the language the titles stay in.
 */
export function buildTopicAreasRepairPrompt(
  prompt: string,
  contentLanguage: string,
  validationErrors: string
): string {
  return joinPrompts(
    prompt,
    "\n\n",
    renderPrompt("topic.areas.repair", {
      content_language: contentLanguage,
      validation_errors: validationErrors
    })
  );
}

/** The wire contract of the Areas answer: a pinned Area to add to, or a new Area, with members. */
export const TopicAreasOutputSchema = z.object({
  areas: z.array(
    z.union([
      z.object({ alias: z.string().min(1), members: z.array(z.string().min(1)) }),
      z.object({
        new: z.object({ title: z.string().min(1), description: z.string().min(1) }),
        members: z.array(z.string().min(1))
      })
    ])
  )
});
export type TopicAreasOutput = z.output<typeof TopicAreasOutputSchema>;

/**
 * The contracts the topic tree's structured calls state (F4 D23). The service derives the schema each
 * runtime is sent: the overview and the Areas grouping qualify for a strict one; the naming answer
 * (an optional `aliases` member) is sent a remote provider in strict terms (owner, 10-25), where
 * `aliases` is required and empty when the subject has no other name (the validation reads a
 * missing list as empty), and keeps the contract's own grammar on a local runtime.
 */
export const topicNamingOutputContract: AiOutputContract = {
  name: "topic_naming",
  contract: z.object({ topics: z.array(NamingItemSchema) }),
  strictContract: z.object({
    topics: z.array(NamingItemSchema.extend({ aliases: z.array(z.string()) }))
  })
};
/** The language codes the naming prompt lists for `language` ("one of en, pt-BR, es, fr, it"). */
const namingLanguageCodes = ["en", "pt-BR", "es", "fr", "it"] as const;

/**
 * The `language` a naming answer states for a content language: the code the prompt lists for it
 * (`pt` and `pt-BR` both give `pt-BR`), else the content language as configured. Either one is a
 * value the validator's `statesContentLanguage` accepts.
 */
export function topicNamingLanguageCode(contentLanguage: string): string {
  return (
    namingLanguageCodes.find((code) => statesContentLanguage(code, contentLanguage)) ??
    contentLanguage
  );
}

/**
 * The naming contract narrowed to one call (SOAK24B repair R5, N2-shape): a runtime that constrains
 * decoding is sent a closed tuple with one item per asked alias, in call order, each alias a
 * literal, `language` the one value the validator accepts, and the aliases list within its bounds.
 * Title and description stop at the storage limits (120 and 400): runaway guards only, never the
 * prompt's 80 and 200, because the grammar cuts a string at its bound mid-word and the validator
 * would keep the cut text. Every other rule (lengths asked, generic or identifier titles, the
 * parent, siblings, languages mixed) stays with the validator. Contract, name and remote strict
 * schema are the static ones; a call with no topic keeps them alone.
 */
export function topicNamingCallContract(
  call: NamingCall,
  contentLanguage: string,
  config: Pick<TopicNamingConfig, "maxAliases">
): AiOutputContract {
  const topics = namingCallTopics(call);
  if (topics.length === 0) return topicNamingOutputContract;
  const language = z.literal(topicNamingLanguageCode(contentLanguage));
  const aliases = z
    .array(z.string().min(1).max(topicLimits.aliasMaxLength))
    .max(config.maxAliases)
    .optional();
  const items = topics.map((topic) =>
    z.strictObject({
      alias: z.literal(topic.alias),
      title: z.string().min(1).max(topicLimits.titleMaxLength),
      description: z.string().min(1).max(topicLimits.descriptionMaxLength),
      aliases,
      language
    })
  );
  return {
    ...topicNamingOutputContract,
    callContract: z.strictObject({
      topics: z.tuple(items as [(typeof items)[number], ...(typeof items)[number][]])
    })
  };
}

export const topicAreasOutputContract: AiOutputContract = {
  name: "topic_areas",
  contract: TopicAreasOutputSchema
};

/** What the Areas call's own grammar reads of its grouping input (`AreaGroupingInput` fits). */
export interface TopicAreasCallInput {
  /** The units the model regroups, by alias (`T1`..). */
  units: ReadonlyArray<{ alias: string }>;
  /**
   * The fixed Areas (`A1`..) with the children each keeps. One with no title is not in the prompt
   * (`TopicAreasService` lists only titled ones), so the model cannot name it.
   */
  fixed: ReadonlyArray<{ alias: string; title: string | null; kept: readonly unknown[] }>;
}

/** The bounds the Areas call's own grammar reads (`TopicTreeConfig` fits). */
export interface TopicAreasCallConfig {
  areas: { min: number; max: number };
  fanOut: { hardMax: number };
}

/**
 * The Areas contract narrowed to one call (SOAK24B repairs R1, R1b): a runtime that constrains
 * decoding is sent the grammar of this call's own aliases instead of the static one, under which
 * the soak's answers wrote alias entries with no pinned Area. Every member is one of the call's
 * unit aliases. With a fixed Area that the prompt lists (it has a title) and that still has room,
 * the list is a tuple: first one entry per such Area, in alias order, each written once with that
 * alias as a constant and at most its room in members (none is fine: it then only keeps its
 * children), then the new Areas. So a pinned Area cannot be repeated (`duplicate-area`) and repeats
 * cannot stand in for the new Areas the band asks for. The new Areas number at least what the band
 * (beside every fixed Area, listed or not) and the fan-out cap ask, counting only the room the
 * model can name, and at most what the band leaves, clamped to the call's unit count; with no such
 * fixed Area the list is new Areas only, at least one. A new Area holds at least a floor of topics
 * (R1c: the topics over the most, and the topics past the named rooms over the least), so small
 * Areas cannot use up the entries before every topic is placed. The positions of a tuple are
 * compiled one by one, so their different `members` bounds are no union of different arrays
 * (which the helper's grammar refuses). The grammar keeps the entry count inside the band; the
 * validator still judges a topic given twice, and the band an answer misses when such a repeat leaves a new Area empty
 * (or when no answer can meet it). The contract, its name and its remote strict schema are the
 * static ones; a call with no unit keeps them alone.
 */
export function topicAreasCallContract(
  input: TopicAreasCallInput,
  config: TopicAreasCallConfig
): AiOutputContract {
  const unitAliases = input.units.map((unit) => unit.alias);
  const units = unitAliases.length;
  if (units === 0) return topicAreasOutputContract;
  const hardMax = config.fanOut.hardMax;
  const unit = z.enum(unitAliases);
  // A fixed Area with no title is not in the prompt: no entry for it, and its room is not counted
  // where the model must place every topic (the code repair may still put a missing topic there).
  const pinned = input.fixed
    .filter((area) => area.title !== null)
    .map((area) => ({ alias: area.alias, room: hardMax - area.kept.length }))
    .filter((area) => area.room > 0);
  const pinnedRoom = pinned.reduce((sum, area) => sum + area.room, 0);
  // New Areas: what the band leaves beside every fixed Area, never more than the units; with no
  // pinned entry the list still holds one, so the grammar can be satisfied whatever the band says.
  const oneAtLeast = pinned.length === 0 ? 1 : 0;
  const most = Math.min(units, Math.max(config.areas.max - input.fixed.length, oneAtLeast));
  const least = Math.min(
    most,
    Math.max(
      config.areas.min - input.fixed.length,
      Math.ceil((units - pinnedRoom) / hardMax),
      oneAtLeast
    )
  );
  // R1c: a new Area holds at least `membersFloor` topics, so the model cannot spend the band's
  // entries on Areas of one or two topics before every topic is placed (82 topics: 5, so 16 Areas
  // at their minimum still place 80). The model must write `least` new Areas: least x floor <=
  // U - R keeps those possible without a repeated topic even when every pinned room is filled
  // first. Beyond `least` it may close the list, and an Area made only of repeats is dropped by the
  // code repair with the count still inside the band. most x floor <= U keeps a full-length answer
  // possible when the pinned Areas take nothing. A decoding aid only: the validator takes a
  // shorter Area.
  const membersFloor =
    most === 0
      ? 1
      : Math.min(
          hardMax,
          Math.max(
            1,
            Math.min(
              Math.floor(units / most),
              Math.floor((units - pinnedRoom) / Math.max(least, 1))
            )
          )
        );
  const newArea = z.strictObject({
    new: z.strictObject({ title: z.string().min(1), description: z.string().min(1) }),
    members: z.array(unit).min(membersFloor).max(hardMax)
  });
  const [first, ...rest] = pinned.map((area) =>
    z.strictObject({
      alias: z.literal(area.alias),
      members: z.array(unit).max(Math.min(area.room, units))
    })
  );
  const areas = first
    ? z
        .tuple([first, ...rest], newArea)
        .check(z.minLength(pinned.length + least), z.maxLength(pinned.length + most))
    : z.array(newArea).min(least).max(most);
  return { ...topicAreasOutputContract, callContract: z.strictObject({ areas }) };
}
export const topicOverviewOutputContract: AiOutputContract = {
  name: "topic_overview",
  contract: TopicOverviewOutputSchema
};
/** REFRESH's additive patch (F4 D17): strict, every member required. */
export const topicOverviewPatchOutputContract: AiOutputContract = {
  name: "topic_overview_patch",
  contract: TopicOverviewPatchOutputSchema
};

/** The shape of an Areas answer; T24 validates its meaning (every topic once, size bounds). */
export function parseTopicAreasOutput(output: unknown): TopicAreasOutput {
  return TopicAreasOutputSchema.parse(parseModelJson(output));
}

// ---------------------------------------------------------------------------
// The gate (T23)

/** The ranker instruction of the placement gate (F2 D10), rendered from the catalog. */
export function topicGateInstruction(): string {
  return renderPrompt("topic.gate.instruction");
}

// ---------------------------------------------------------------------------
// The overview (T31)

/** The version of the overview contract stored with every overview (with the catalog's revision). */
export const topicOverviewPromptVersion = "topic-overview-v1";

/** One evidence item as the prompt shows it; its number (E1..En) is its position. */
export interface TopicOverviewPromptEvidence {
  title: string;
  idea: string;
  /** The title of the source the passage comes from. */
  source: string;
  /** The note's whole primary passage: never cut (the evidence budget takes whole items). */
  passage: string;
}

export interface TopicOverviewPromptInput {
  /** The library's content language as configured (`pt-BR`); the renderer writes its full name. */
  contentLanguage: string;
  topic: { title: string | null; description: string | null };
  /** In evidence order (`orderOverviewCandidates`): content, never IDs. */
  evidence: readonly TopicOverviewPromptEvidence[];
}

/** The overview prompt: the topic and its numbered evidence, nothing that names an ID. */
export function buildTopicOverviewPrompt(input: TopicOverviewPromptInput): string {
  return renderPrompt("topic.overview", {
    content_language: input.contentLanguage,
    max_paragraphs: topicOverviewLimits.maxParagraphs,
    topic: {
      title: input.topic.title,
      ...(input.topic.description === null ? {} : { description: input.topic.description })
    },
    evidence: input.evidence.map((item, index) => ({
      n: index + 1,
      title: item.title,
      idea: item.idea,
      source: item.source,
      passage: item.passage
    }))
  });
}

/** One bounded repair: the first prompt followed by what was wrong with the answer. */
export function buildTopicOverviewRepairPrompt(prompt: string, validationErrors: string): string {
  return joinPrompts(
    prompt,
    "\n\n",
    renderPrompt("topic.overview.repair", { validation_errors: validationErrors })
  );
}

/** The version of the patch contract stored with a patched overview (with the catalog's revision). */
export const topicOverviewPatchPromptVersion = "topic-overview-patch-v1";

export interface TopicOverviewPatchPromptInput {
  /** The library's content language as configured (`pt-BR`); the renderer writes its full name. */
  contentLanguage: string;
  topic: { title: string | null; description: string | null };
  /** The stored paragraphs as stored (they stay byte-identical); their markers cite E1..Ek. */
  paragraphs: readonly string[];
  /** The stored citations E1..Ek in citation order: where each comes from and a short excerpt. */
  cited: ReadonlyArray<{ source: string; excerpt: string }>;
  /** The new evidence in evidence order (`orderOverviewCandidates`), numbered after the citations. */
  evidence: readonly TopicOverviewPromptEvidence[];
  /** New paragraphs asked for at most (`overviewPatchParagraphsMax`). */
  maxParagraphs: number;
}

/**
 * REFRESH's patch prompt (F4 D17): the topic, its stored paragraphs, the citations they make (E1..Ek)
 * and the new evidence numbered Ek+1.. Every part is content in stored or evidence order; nothing
 * names an ID.
 */
export function buildTopicOverviewPatchPrompt(input: TopicOverviewPatchPromptInput): string {
  const k = input.cited.length;
  return renderPrompt("topic.overview.patch", {
    content_language: input.contentLanguage,
    max_paragraphs: input.maxParagraphs,
    topic: {
      title: input.topic.title,
      ...(input.topic.description === null ? {} : { description: input.topic.description })
    },
    overview_paragraphs: [...input.paragraphs],
    cited_evidence: input.cited.map((item, index) => ({
      n: index + 1,
      source: item.source,
      excerpt: overviewPatchCitedExcerpt(item.excerpt)
    })),
    evidence: input.evidence.map((item, index) => ({
      n: k + index + 1,
      title: item.title,
      idea: item.idea,
      source: item.source,
      passage: item.passage
    }))
  });
}

/** The ranker instruction of the support check, rendered from the catalog. */
export function topicOverviewSupportInstruction(): string {
  return renderPrompt("topic.overview.support");
}

/** The overview answer as JSON (fenced or bare); `validateOverviewOutput` checks its meaning. */
export function parseTopicOverviewOutput(output: unknown): unknown {
  return parseModelJson(output);
}
