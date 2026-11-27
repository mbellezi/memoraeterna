import type { MessageKey, Translator } from "@app/i18n";

import { isSingular } from "./plural";

/**
 * The app's one way to say how a thing is connected: its connections (applied or kept relations)
 * and its suggestions apart, never one sum (design record §5.6 "5 conexões · 1 sugestão"; §11 one
 * name per concept). Every surface that counts them says it through here: the source's strip, its
 * Conexões tab and the tab's heading, the topic page's rows, the context panel and the note body.
 * The number follows the interface's grouping ("1.234") and is bound to its noun by the catalog's
 * no-break space; the plural is the app's one rule (`isSingular`, "0 conexões" in Portuguese).
 */
const nouns = {
  connections: ["contextPanel.count.connectionsOne", "contextPanel.count.connectionsOther"],
  suggestions: ["contextPanel.count.suggestionsOne", "contextPanel.count.suggestionsOther"]
} as const satisfies Record<string, readonly [MessageKey, MessageKey]>;

/** "5 conexões", "1 sugestão": one counted noun in the locale's plural and number format. */
export function countedWords(
  t: Translator,
  [one, other]: readonly [MessageKey, MessageKey],
  count: number
): string {
  return t(isSingular(t.locale, count) ? one : other, {
    values: { count: new Intl.NumberFormat(t.locale).format(count) }
  });
}

/**
 * The parts a strip or a tab shows apart ("Conexões 0" with "19 sugestões" beside it); a line of
 * words says the pair through `connectionCountWords` instead.
 */
export function connectionCountParts(
  t: Translator,
  connections: number,
  suggestions: number
): string[] {
  const parts = [countedWords(t, nouns.connections, connections)];
  if (suggestions > 0) parts.push(countedWords(t, nouns.suggestions, suggestions));
  return parts;
}

/**
 * The one phrase for the two numbers (T233 round 3, ruling 2): a "conexão" is a DECIDED relation
 * and a "sugestão" one that still awaits its decision, never counted under the other's word.
 * Decided only: "5 conexões"; none decided: "19 sugestões"; both: "5 conexões e 19 sugestões";
 * neither: "0 conexões".
 */
export function connectionCountWords(t: Translator, connections: number, suggestions: number) {
  if (suggestions <= 0) return countedWords(t, nouns.connections, connections);
  if (connections <= 0) return countedWords(t, nouns.suggestions, suggestions);
  return t("contextPanel.count.connectionsAndSuggestions", {
    values: {
      connections: countedWords(t, nouns.connections, connections),
      suggestions: countedWords(t, nouns.suggestions, suggestions)
    }
  });
}

/** "19 sugestões" alone (a summary chip beside the stance chips). */
export function suggestionWords(t: Translator, suggestions: number): string {
  return countedWords(t, nouns.suggestions, suggestions);
}
