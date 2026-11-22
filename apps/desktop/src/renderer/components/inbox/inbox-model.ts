import {
  confidenceBand,
  inboxKinds,
  type ChangeSetRisk,
  type InboxItem,
  type InboxKind,
  type InboxObject,
  type InboxVerb
} from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { relationTypeView } from "../../lib/relation-stance";
import { fitLines } from "../../workspace/destinations/explore/label-fit";
import { changeSetTitle } from "../activity/change-title";

/** The lines a note card's excerpt is drawn on at most. */
export const excerptLines = 3;

/**
 * One rule for the end of a cut excerpt (gate U2): the ellipsis comes straight after the last whole
 * word, with no space and no punctuation before it ("memória…", never "memória …" or
 * "Posteriormente,…"). A text the read already cut ends the same way.
 */
export function excerptEnd(text: string): string {
  return text.replace(/[\s\p{P}]*…$/u, "…");
}

/**
 * An excerpt in at most `excerptLines` lines of `width` px, cut after a whole word with
 * `excerptEnd`'s ending; null while the width is not known (the CSS clamp shows it meanwhile).
 */
export function fitExcerpt(
  text: string,
  measure: (text: string) => number,
  width: number
): string[] | null {
  if (width <= 0) return null;
  const { lines } = fitLines(text, measure, width, excerptLines);
  const last = lines.length - 1;
  return lines.map((line, at) => (at === last ? excerptEnd(line) : line));
}

/**
 * How the Inbox words what the stores hold. Every sentence is a fixed message key chosen from a
 * closed table by the item's kind and variant, with the variable parts (names, counts, amounts) as
 * parameters; a stored key or value that a table does not know reads as the plain sentence of its
 * kind, and a raw ID or stored text never reaches the screen as a key.
 */

export const kindLabels = {
  review: "inbox.kinds.review",
  quarantined: "inbox.kinds.quarantined",
  contradiction: "inbox.kinds.contradiction",
  suggestion: "inbox.kinds.suggestion",
  withdrawn: "inbox.kinds.withdrawn",
  duplicate: "inbox.kinds.duplicate",
  obsidian_conflict: "inbox.kinds.obsidianConflict",
  budget: "inbox.kinds.budget",
  backlog: "inbox.kinds.backlog"
} as const satisfies Record<InboxKind, MessageKey>;

/** One item's kind in the singular ("Conexão sugerida"); `kindLabels` are the filter's plural groups. */
export const kindWords = {
  review: "inbox.kind.review",
  quarantined: "inbox.kind.quarantined",
  contradiction: "inbox.kind.contradiction",
  suggestion: "inbox.kind.suggestion",
  withdrawn: "inbox.kind.withdrawn",
  duplicate: "inbox.kind.duplicate",
  obsidian_conflict: "inbox.kind.obsidianConflict",
  budget: "inbox.kind.budget",
  backlog: "inbox.kind.backlog"
} as const satisfies Record<InboxKind, MessageKey>;

export const riskLabels = {
  high: "inbox.risk.high",
  medium: "inbox.risk.medium",
  low: "inbox.risk.low"
} as const satisfies Record<ChangeSetRisk, MessageKey>;

/** The kinds in the order of the filter bar. */
export const kindOrder: readonly InboxKind[] = inboxKinds;

export const verbLabels = {
  review: { apply: "inbox.verbs.apply", dismiss: "inbox.verbs.dismiss" },
  contradiction: { apply: "inbox.verbs.keep", dismiss: "inbox.verbs.remove" },
  // A suggestion offers keep and remove and no plain dismiss: its `dismiss` is the removal (D34).
  suggestion: { apply: "inbox.verbs.keep", dismiss: "inbox.verbs.remove" },
  withdrawn: { apply: "inbox.verbs.keep", dismiss: "inbox.verbs.remove" },
  quarantined: { retry: "inbox.verbs.retry", dismiss: "inbox.verbs.dismiss" },
  duplicate: { dismiss: "inbox.verbs.notDuplicate" },
  obsidian_conflict: {},
  budget: { apply: "inbox.verbs.continue", dismiss: "inbox.verbs.dismiss" },
  backlog: { apply: "inbox.verbs.rematch", dismiss: "inbox.verbs.dismiss" }
} as const satisfies Record<InboxKind, Partial<Record<InboxVerb, MessageKey>>>;

/**
 * The verbs of a Divergence an overview patch kept (D17): keeping it beside the text, or dismissing
 * the item. Nothing is removed from the overview, unlike a suggested `contradicts` relation.
 */
export const divergenceVerbLabels = {
  apply: "inbox.verbs.keep",
  dismiss: "inbox.verbs.dismiss"
} as const satisfies Partial<Record<InboxVerb, MessageKey>>;

/** The label of a verb on an item of a kind (and variant, where the verbs differ). */
export function verbLabel(
  t: Translator,
  kind: InboxKind,
  verb: InboxVerb,
  variant?: string
): string {
  const labels: Partial<Record<InboxVerb, MessageKey>> =
    kind === "contradiction" && variant === "divergence" ? divergenceVerbLabels : verbLabels[kind];
  return t(labels[verb] ?? "inbox.verbs.dismiss");
}

export function objectName(t: Translator, object: InboxObject): string {
  if (object.title !== null && object.title.trim() !== "") return object.title;
  return object.kind === "topic" ? t("topics.page.unnamed") : t("inbox.detail.unnamed");
}

function namesOf(t: Translator, item: InboxItem): { first: string; second: string } {
  return {
    first: item.objects[0] ? objectName(t, item.objects[0]) : t("inbox.detail.unnamed"),
    second: item.objects[1] ? objectName(t, item.objects[1]) : t("inbox.detail.unnamed")
  };
}

/** A suggestion's stored probability; null when the decider that wrote it had none (D33, Q37). */
export const probabilityOf = (item: InboxItem): number | null => {
  const value = item.params.probability;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const confidenceKeys = {
  high: "inbox.confidence.high",
  medium: "inbox.confidence.medium",
  low: "inbox.confidence.low",
  unknown: "inbox.confidence.unknown"
} as const satisfies Record<ReturnType<typeof confidenceBand>, MessageKey>;

/**
 * A calibration sample (CALSAMP, variant `sample`): a pair the decider scored below the point of
 * suggesting it. Where an ordinary suggestion says how sure the decider was, a sample says it is a
 * low-confidence sample, never a percentage and never "unknown" (D60).
 */
export const isSample = (variant: string | undefined): boolean => variant === "sample";

/**
 * The run of the list an item belongs to: its risk, or for a calibration sample the samples' own
 * group, which closes the list (the service ranks samples after every risk; their risk stays low).
 */
export function inboxGroupOf(
  item: Pick<InboxItem, "risk" | "variant">
): InboxItem["risk"] | "sample" {
  return isSample(item.variant) ? "sample" : item.risk;
}

/**
 * What Keep and Remove store for a calibration sample, by kind: a suggestion's connection, or a
 * contradiction between the two notes (CALSAMP).
 */
export function sampleConsequence(kind: InboxItem["kind"]): {
  apply: MessageKey;
  dismiss: MessageKey;
} {
  return kind === "contradiction"
    ? {
        apply: "inbox.consequence.keepSampleContradiction",
        dismiss: "inbox.consequence.removeSampleContradiction"
      }
    : { apply: "inbox.consequence.keepSample", dismiss: "inbox.consequence.removeSample" };
}

/**
 * How sure the decider was, as a word with its number ("confidence medium (64%)"); with no
 * probability only the word "unknown", never a number made up for it. A calibration sample's
 * `variant` makes it "low-confidence sample".
 */
export function confidenceText(
  t: Translator,
  probability: number | null,
  variant?: string
): string {
  if (isSample(variant)) return t("inbox.confidence.sample");
  const band = confidenceBand(probability);
  if (band === "unknown" || probability === null) return t(confidenceKeys.unknown);
  // Rounded down (the epsilon absorbs 0.57 * 100 = 56.99...), so the number never crosses the
  // edge of the band the word names: 0.849 is "medium (84%)", never "medium (85%)".
  const whole = Math.min(100, Math.max(0, Math.floor(probability * 100 + 1e-6)));
  const percent = new Intl.NumberFormat(t.locale, {
    style: "percent",
    maximumFractionDigits: 0
  }).format(whole / 100);
  return t(confidenceKeys[band], { values: { percent } });
}

const confidenceWordKeys = {
  high: "contextPanel.connections.meta.confidenceHigh",
  medium: "contextPanel.connections.meta.confidenceMedium",
  low: "contextPanel.connections.meta.confidenceLow",
  unknown: "contextPanel.connections.meta.confidenceUnknown"
} as const satisfies Record<ReturnType<typeof confidenceBand>, MessageKey>;

/**
 * The confidence as the word alone ("confiança média"), which is what a list row says: the
 * percentage stays out of normal rows (F3 D42, the F5 vocabulary); cards and the detail pane add it
 * through `confidenceText`. A row says the word only when it is known: with no probability this is
 * null and the row names the relation alone (the detail and the cards say "unknown"). A
 * calibration sample's row says "low-confidence sample" in its place.
 */
export function confidenceWord(
  t: Translator,
  probability: number | null,
  variant?: string
): string | null {
  if (isSample(variant)) return t("inbox.confidence.sample");
  const band = confidenceBand(probability);
  return band === "unknown" ? null : t(confidenceWordKeys[band]);
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const finite = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

// ---------------------------------------------------------------------------
// Sentences

const quarantineTasks = {
  place: "inbox.items.quarantined.task.place",
  rebalance: "inbox.items.quarantined.task.rebalance",
  audit: "inbox.items.quarantined.task.audit",
  match: "inbox.items.quarantined.task.match",
  refresh: "inbox.items.quarantined.task.refresh",
  derived: "inbox.items.quarantined.task.derived",
  other: "inbox.items.quarantined.task.other"
} as const satisfies Record<string, MessageKey>;

const quarantineReasons = {
  invalid_output: "inbox.items.quarantined.reasons.invalidOutput",
  call_failed: "inbox.items.quarantined.reasons.callFailed",
  invalid: "inbox.items.quarantined.reasons.invalid"
} as const satisfies Record<string, MessageKey>;

const known = <T extends Record<string, MessageKey>>(table: T, key: unknown): T[keyof T] | null =>
  typeof key === "string" && Object.hasOwn(table, key) ? (table[key] as T[keyof T]) : null;

/** Why a quarantined task failed, as a clause ("the model's answer could not be used"). */
export function quarantineReason(t: Translator, errorClass: unknown): string {
  return t(known(quarantineReasons, errorClass) ?? "inbox.items.quarantined.reasons.unknown");
}

const reviewVariants = {
  topic: "inbox.items.review.variant.topic",
  relation: "inbox.items.review.variant.relation",
  overview: "inbox.items.review.variant.overview"
} as const satisfies Record<string, MessageKey>;

/** What a review item is about, as a short label ("Topic overview"). */
export function reviewVariantLabel(t: Translator, variant: string): string | null {
  const key = known(reviewVariants, variant);
  return key ? t(key) : null;
}

/** The headline of an item. */
export function itemTitle(t: Translator, item: InboxItem): string {
  switch (item.kind) {
    case "review":
      return item.changeSet
        ? changeSetTitle(t, item.changeSet, "inbox.items.review.title")
        : t("inbox.items.review.title");
    case "quarantined":
      return t("inbox.items.quarantined.title", {
        values: {
          task: t(known(quarantineTasks, item.variant) ?? "inbox.items.quarantined.task.other")
        }
      });
    case "contradiction":
      return t(
        item.variant === "divergence"
          ? "inbox.items.contradiction.divergenceTitle"
          : "inbox.items.contradiction.title"
      );
    case "suggestion":
      // The title names what is at stake; the confidence is in the detail's risk line.
      return t("inbox.items.suggestion.title");
    case "withdrawn":
      return t("inbox.items.withdrawn.title");
    case "duplicate":
      return t("inbox.items.duplicate.title");
    case "obsidian_conflict":
      return t("inbox.items.obsidianConflict.title");
    case "budget":
      return t(
        item.variant === "money_100"
          ? "inbox.items.budget.title.money100"
          : "inbox.items.budget.title.money80"
      );
    case "backlog":
      return t(
        settingsBacklog(item) ? "inbox.items.backlog.titleSettings" : "inbox.items.backlog.title"
      );
  }
}

/** A MATCH backlog offered because the matching values changed (F4 Q4, T98), not the decider. */
const settingsBacklog = (item: InboxItem): boolean =>
  item.variant === "match" && item.params.reason === "settings_changed";

function money(t: Translator, value: unknown): string {
  return new Intl.NumberFormat(t.locale, { style: "currency", currency: "USD" }).format(
    finite(value)
  );
}

/** The sentence under the headline: what it is and what the person can do. */
export function itemBody(t: Translator, item: InboxItem): string {
  const { first, second } = namesOf(t, item);
  switch (item.kind) {
    case "review":
      return t("inbox.items.review.body");
    case "quarantined": {
      const reason = t("inbox.items.quarantined.reason", {
        values: { reason: quarantineReason(t, item.params.errorClass) }
      });
      return `${t("inbox.items.quarantined.body")} ${reason}`;
    }
    case "contradiction":
      if (item.variant === "divergence")
        return t("inbox.items.contradiction.divergenceBody", {
          values: {
            topic: first,
            count: new Intl.NumberFormat(t.locale).format(finite(item.params.divergences))
          }
        });
      if (isSample(item.variant))
        return t("inbox.items.contradiction.sampleBody", { values: { first, second } });
      return t("inbox.items.contradiction.body", { values: { first, second } });
    case "suggestion":
      return t(
        isSample(item.variant)
          ? "inbox.items.suggestion.sampleBody"
          : "inbox.items.suggestion.body",
        {
          values: {
            first,
            second,
            relation: t(relationTypeView(text(item.params.relationType)).verbKey)
          }
        }
      );
    case "withdrawn":
      return t(
        item.variant === "explainer"
          ? "inbox.items.withdrawn.body.explainer"
          : item.variant === "typer"
            ? "inbox.items.withdrawn.body.typer"
            : "inbox.items.withdrawn.body.unknown",
        { values: { first, second } }
      );
    case "duplicate":
      return t(
        item.variant === "vector"
          ? "inbox.items.duplicate.body.vector"
          : item.variant === "title"
            ? "inbox.items.duplicate.body.title"
            : "inbox.items.duplicate.body.both",
        { values: { first, second } }
      );
    case "obsidian_conflict":
      return t(
        item.variant === "deleted"
          ? "inbox.items.obsidianConflict.body.deleted"
          : item.variant === "projection"
            ? "inbox.items.obsidianConflict.body.projection"
            : "inbox.items.obsidianConflict.body.editorial",
        { values: { path: text(item.params.path) } }
      );
    case "budget":
      return t("inbox.items.budget.body", {
        values: { spent: money(t, item.params.spentUsd), cap: money(t, item.params.capUsd) }
      });
    case "backlog": {
      const numbers = new Intl.NumberFormat(t.locale);
      if (settingsBacklog(item))
        return t("inbox.items.backlog.bodySettings", {
          values: {
            notes: numbers.format(finite(item.params.notes)),
            pairs: numbers.format(finite(item.params.pairs))
          }
        });
      return item.variant === "match"
        ? t("inbox.items.backlog.body", {
            values: { count: numbers.format(finite(item.params.notes)) }
          })
        : t("inbox.items.backlog.bodyOther");
    }
  }
}

/** A further line some kinds carry (what a dismissal does, where a conflict is solved). */
export function itemHint(t: Translator, item: InboxItem): string | null {
  switch (item.kind) {
    case "suggestion":
      return t("inbox.items.suggestion.hint");
    case "duplicate":
      return t("inbox.items.duplicate.hint");
    case "obsidian_conflict":
      return t("inbox.items.obsidianConflict.where");
    case "budget":
      return t(
        item.variant === "money_100"
          ? "inbox.items.budget.hint.money100"
          : "inbox.items.budget.hint.money80"
      );
    default:
      return null;
  }
}

/** A short second line for the list: the objects it names, or what kind of change it is. */
export function itemSubject(t: Translator, item: InboxItem): string {
  if (item.kind === "obsidian_conflict") return text(item.params.path);
  if (item.objects.length > 0)
    return item.objects.map((object) => `“${objectName(t, object)}”`).join(" · ");
  if (item.kind === "review") return reviewVariantLabel(t, item.variant) ?? t(kindWords[item.kind]);
  return t(kindWords[item.kind]);
}

// ---------------------------------------------------------------------------
// Time

const units: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ["month", 30 * 24 * 3_600_000],
  ["day", 24 * 3_600_000],
  ["hour", 3_600_000],
  ["minute", 60_000]
];

/** How long ago an item arose ("3 hours ago"); "just now" within the minute. */
export function ageText(t: Translator, at: string, now: number): string {
  const elapsed = Math.max(0, now - Date.parse(at));
  if (!Number.isFinite(elapsed) || elapsed < 60_000) return t("inbox.age.now");
  const [unit, size] = units.find(([, size]) => elapsed >= size) ?? units[units.length - 1]!;
  return new Intl.RelativeTimeFormat(t.locale, { numeric: "auto" }).format(
    -Math.floor(elapsed / size),
    unit
  );
}

/**
 * What choosing a row of the item list opens beside the Inbox when it is the previous panel
 * (design record §8, rule 1): the first object the item names, or Settings for an Obsidian
 * conflict, which is solved there. An item that names no object has nothing to open.
 */
export type PreviousPanelTarget =
  { type: "object"; object: InboxObject } | { type: "settings" } | null;

export function previousPanelTarget(
  item: Pick<InboxItem, "kind" | "objects"> | undefined
): PreviousPanelTarget {
  if (!item) return null;
  const [first] = item.objects;
  if (first) return { type: "object", object: first };
  return item.kind === "obsidian_conflict" ? { type: "settings" } : null;
}
