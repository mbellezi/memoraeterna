import type { InterpolationValue, MessageKey, Translator } from "@app/i18n";

import { isSingular } from "../../lib/plural";

/**
 * Headline templates (F6 T200, D17; owner Q7: templates, no model call). A chart's kicker, headline
 * and standfirst are sentences filled by the chart's own numbers, the same numbers its marks, its
 * list twin and its readout show, so the sentence is true for the data (A9). A template is a pair of
 * messages (`…One` / `…Other`) chosen by the governing count with the locale's plural rule (Brazilian
 * Portuguese says "0 notas"); numbers are written in the locale's digits ("3.000"), a count and its
 * noun are held together by a no-break space in the messages, lists are joined the locale's way
 * ("a, b e c") and the first letter of a sentence is capitalised in code.
 *
 * The shared count phrases live here (`viz.headline.*`); a chart's own sentences live in its
 * namespace and use the same helpers (`pluralize`, `joinPhrases`, `sentenceCase`).
 */

/** A message pair chosen by a count, with an optional form for zero. */
export interface PluralTemplate {
  one: MessageKey;
  other: MessageKey;
  /**
   * What zero says when the plural form would read as invalid copy ("+0 em 7 dias", "e mais 0"):
   * a message ("nenhuma nova em 7 dias"), or null for nothing at all. Absent, zero takes the
   * locale's plural rule ("0 notas").
   */
  zero?: MessageKey | null;
}

/** The count phrases every chart shares: "1 nota", "40 notas", "e mais 3", "+9 em 7 dias". */
export const vizHeadlineTemplates = {
  andMore: { one: "viz.headline.andMoreOne", other: "viz.headline.andMoreOther", zero: null },
  connections: { one: "viz.headline.connectionsOne", other: "viz.headline.connectionsOther" },
  newThisWeek: {
    one: "viz.headline.newThisWeekOne",
    other: "viz.headline.newThisWeekOther",
    zero: "viz.headline.newThisWeekZero"
  },
  notes: { one: "viz.headline.notesOne", other: "viz.headline.notesOther" },
  subtopics: { one: "viz.headline.subtopicsOne", other: "viz.headline.subtopicsOther" },
  suggestions: { one: "viz.headline.suggestionsOne", other: "viz.headline.suggestionsOther" },
  topics: { one: "viz.headline.topicsOne", other: "viz.headline.topicsOther" }
} as const satisfies Readonly<Record<string, PluralTemplate>>;

export type VizCountName = keyof typeof vizHeadlineTemplates;

/**
 * A number in the locale's digits ("3.000" in pt-BR, "3,000" in en). French groups with U+202F,
 * which the bundled faces lack (a system font would draw it): it becomes a no-break space.
 */
export function formatCount(locale: string, value: number): string {
  return new Intl.NumberFormat(locale).format(value).replace(/\u202f/gu, "\u00a0");
}

/**
 * The message of `template` for `count`, filled: `{count}` takes the formatted count, and every
 * number among `values` is formatted too. Zero takes the template's `zero` form when it has one
 * (null: the empty string).
 */
export function pluralize(
  t: Translator,
  template: PluralTemplate,
  count: number,
  values: Readonly<Record<string, InterpolationValue>> = {}
): string {
  if (count === 0 && template.zero !== undefined)
    return template.zero === null ? "" : t(template.zero);
  const filled: Record<string, InterpolationValue> = { count: formatCount(t.locale, count) };
  for (const [name, value] of Object.entries(values))
    filled[name] = typeof value === "number" ? formatCount(t.locale, value) : value;
  return t(isSingular(t.locale, count) ? template.one : template.other, { values: filled });
}

/** A shared count phrase: `countPhrase(t, "notes", 40)` → "40 notas". */
export function countPhrase(t: Translator, name: VizCountName, count: number): string {
  return pluralize(t, vizHeadlineTemplates[name], count);
}

/** Phrases joined the locale's way: "a, b e c" (pt-BR), "a, b, and c" (en). Empty phrases drop. */
export function joinPhrases(locale: string, phrases: readonly string[]): string {
  const kept = phrases.filter((phrase) => phrase.length > 0);
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(kept);
}

/** The sentence with its first letter in capitals (the rest untouched). */
export function sentenceCase(text: string, locale: string): string {
  const first = text.codePointAt(0);
  if (first === undefined) return text;
  const head = String.fromCodePoint(first);
  return head.toLocaleUpperCase(locale) + text.slice(head.length);
}
