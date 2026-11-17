import type { ChangeSetSummary } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { isSingular } from "../../lib/plural";

/**
 * The titles a change-set can carry, as the stores write them (`titleKey` is stored text, so it is
 * looked up in this closed table and never used as a key itself). Every entry is a typed message
 * key: a key the table does not know reads as the plain "a change was made" sentence.
 */
const titleMessages = {
  "topics.changeSets.place": "topics.changeSets.place",
  "topics.changeSets.build": "topics.changeSets.build",
  "topics.changeSets.rebuild": "topics.changeSets.rebuild",
  "topics.changeSets.space": "topics.changeSets.space",
  "topics.changeSets.rebalance": "topics.changeSets.rebalance",
  "topics.changeSets.proposal": "topics.changeSets.proposal",
  "topics.changeSets.redirects": "topics.changeSets.redirects",
  "topics.changeSets.naming": "topics.changeSets.naming",
  "topics.changeSets.humanRename": "topics.changeSets.humanRename",
  "topics.changeSets.humanMove": "topics.changeSets.humanMove",
  "topics.changeSets.humanCreate": "topics.changeSets.humanCreate",
  "topics.changeSets.humanPin": "topics.changeSets.humanPin",
  "topics.changeSets.humanUnpin": "topics.changeSets.humanUnpin",
  "topics.changeSets.humanPlace": "topics.changeSets.humanPlace",
  "topics.changeSets.gate": "topics.changeSets.gate",
  "topics.changeSets.areas": "topics.changeSets.areas",
  "topics.changeSets.undo": "topics.changeSets.undo",
  "changes.titles.relation.match": "changes.titles.relation.match",
  "changes.titles.relation.link": "changes.titles.relation.link",
  "changes.titles.relation.type": "changes.titles.relation.type",
  "changes.titles.relation.promote": "changes.titles.relation.promote",
  "changes.titles.relation.discover": "changes.titles.relation.discover",
  "changes.titles.relation.reconcile": "changes.titles.relation.reconcile",
  "changes.titles.relation.retype": "changes.titles.relation.retype",
  "changes.titles.relationMatched": "changes.titles.relationMatched",
  "changes.titles.relationSuggested": "changes.titles.relationSuggested",
  "changes.titles.overview.write": "changes.titles.overview.write",
  "changes.titles.overview.patch": "changes.titles.overview.patch",
  "changes.titles.overview.rewrite": "changes.titles.overview.rewrite",
  "changes.titles.overview.undo": "changes.titles.overview.undo"
} as const satisfies Record<string, MessageKey>;

type TitleKey = keyof typeof titleMessages;

const isTitleKey = (value: string): value is TitleKey => Object.hasOwn(titleMessages, value);

/** The count phrases a title puts in its slots: "1 item moved" or "12 items moved", by the plural rule. */
const countPhrases = {
  areas: ["changes.counts.areasOne", "changes.counts.areasOther"],
  items: ["changes.counts.itemsOne", "changes.counts.itemsOther"],
  movedItems: ["changes.counts.movedItemsOne", "changes.counts.movedItemsOther"],
  movedTopics: ["changes.counts.movedTopicsOne", "changes.counts.movedTopicsOther"],
  oldTopics: ["changes.counts.oldTopicsOne", "changes.counts.oldTopicsOther"],
  operations: ["changes.counts.operationsOne", "changes.counts.operationsOther"],
  placedItems: ["changes.counts.placedItemsOne", "changes.counts.placedItemsOther"],
  suggestedConnections: [
    "changes.counts.suggestedConnectionsOne",
    "changes.counts.suggestedConnectionsOther"
  ],
  topics: ["changes.counts.topicsOne", "changes.counts.topicsOther"],
  uncertainPlacements: [
    "changes.counts.uncertainPlacementsOne",
    "changes.counts.uncertainPlacementsOther"
  ]
} as const satisfies Record<string, readonly [MessageKey, MessageKey]>;

/**
 * The parameters of a title that are counts: each fills its slot with its noun, singular or plural
 * by the locale's rule ("1 alteração", never "1 alterações"). A title's other numbers stay bare.
 */
const countedParams: Partial<
  Record<TitleKey, Readonly<Record<string, keyof typeof countPhrases>>>
> = {
  "topics.changeSets.place": { items: "placedItems" },
  "topics.changeSets.build": { topics: "topics", items: "items" },
  "topics.changeSets.rebuild": { items: "movedItems" },
  "topics.changeSets.space": { items: "movedItems" },
  "topics.changeSets.rebalance": { operations: "operations", items: "movedItems" },
  "topics.changeSets.proposal": { items: "items" },
  "topics.changeSets.redirects": { topics: "oldTopics" },
  "topics.changeSets.naming": { topics: "topics" },
  "topics.changeSets.gate": { items: "uncertainPlacements" },
  "topics.changeSets.areas": { areas: "areas", topics: "movedTopics" },
  "changes.titles.relationSuggested": { n: "suggestedConnections" }
};

const nbsp = "\u00a0";
/** The pattern's separator, " · " in every locale's titles. */
const separator = " · ";
/**
 * The separator as drawn: a break may come before the dot, never after it, so a wrapped title's
 * second line starts "· 42 itens movidos" and no line ends on a lone "·".
 */
const keptSeparator = ` ·${nbsp}`;

/** The parameters a message names, as `{name}` tokens. */
const parameterTokens = /\{([A-Za-z0-9_.-]+)\}/gu;

/**
 * The sentence of one change-set ("Placed 12 items in topics"): its stored key looked up in the
 * closed table, its parameters formatted for the locale (numbers) or kept as stored (names). A key
 * the table does not know, or a title with a parameter missing, reads as `fallback`: a plain change
 * in Activity, a plain review in the Inbox.
 */
export function changeSetTitle(
  t: Translator,
  change: Pick<ChangeSetSummary, "titleKey" | "titleParams">,
  fallback: MessageKey = "activity.done.unknownChange"
): string {
  if (!isTitleKey(change.titleKey)) return t(fallback);
  const numbers = new Intl.NumberFormat(t.locale);
  const counted = countedParams[change.titleKey] ?? {};
  const values: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(change.titleParams)) {
    if (typeof value === "number") {
      const noun = Object.hasOwn(counted, name) ? counted[name] : undefined;
      const count = numbers.format(value);
      if (noun === undefined) values[name] = count;
      else {
        const [one, other] = countPhrases[noun];
        // The count never ends a line away from its noun: "22 itens", never "22 / itens".
        values[name] = t(isSingular(t.locale, value) ? one : other, {
          values: { count }
        }).replace(`${count} `, `${count}${nbsp}`);
      }
    } else if (typeof value === "string") values[name] = value;
  }
  const key = titleMessages[change.titleKey];
  // A title whose parameters were not all stored would show a bare `{name}`: it reads as a plain change.
  const needed = [...t(key).matchAll(parameterTokens)].map((match) => match[1]!);
  if (needed.some((name) => !Object.hasOwn(values, name))) return t(fallback);
  return t(key, { values }).replaceAll(separator, keptSeparator);
}

/**
 * A title without its counts ("Reorganização de tópicos proposta"), for running prose such as Home's
 * briefing, where "· 85 itens" inside a quote reads as a slip: the part before the separator of
 * the "what happened · counts" pattern, or the whole title when it has none.
 */
export function changeSetHeadline(
  t: Translator,
  change: Pick<ChangeSetSummary, "titleKey" | "titleParams">,
  fallback: MessageKey = "activity.done.unknownChange"
): string {
  return changeSetTitleParts(t, change, fallback).headline;
}

/**
 * A title as a thread row draws it (design record §5.7: the sentence, then its meta): the headline,
 * and the counts after the pattern's separator on their own muted line, without the dot ("Tópicos
 * reorganizados" over "1 alteração, 42 itens movidos"). So a wrapped title never starts a line with
 * "·" (gate U2). `counts` is null for a title with none; `changeSetTitle` stays the one sentence for
 * places that need a single string (an accessible name, a quote).
 */
export function changeSetTitleParts(
  t: Translator,
  change: Pick<ChangeSetSummary, "titleKey" | "titleParams">,
  fallback: MessageKey = "activity.done.unknownChange"
): { headline: string; counts: string | null } {
  const title = changeSetTitle(t, change, fallback);
  const at = title.indexOf(keptSeparator);
  if (at <= 0) return { headline: title, counts: null };
  // Within the meta line a dot stays with the words before it, so a wrap never starts on "·".
  const counts = title
    .slice(at + keptSeparator.length)
    .replaceAll(keptSeparator, `${nbsp}· `)
    .trim();
  return { headline: title.slice(0, at), counts: counts === "" ? null : counts };
}
