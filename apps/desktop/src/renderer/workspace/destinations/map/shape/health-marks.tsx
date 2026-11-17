import type { ReactNode } from "react";
import type { TopicHealth } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { SolidCheck, SolidTriangle } from "../../../../components/ui/solid-glyphs";
import type { HealthTone } from "../../../../components/topic-page/topic-page-model";
import { shapeHealth } from "./shape-model";

/** The Map's health words: the same as the legend's "needs attention", never a size verdict. */
export const mapHealthKeys = {
  good: "map.health.good",
  attention: "map.health.attention",
  violation: "map.health.violation"
} as const satisfies Record<TopicHealth, MessageKey>;

export const toneClass: Record<HealthTone, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger"
};

/**
 * The solid state glyphs of the record (§4.1; §7.5 "the solid warning triangle"): an outline icon is
 * a kind, so a state never wears one (gate U2). The colour and the word tell warning from danger.
 */
export const toneIcon: Record<HealthTone, (props: { className?: string }) => ReactNode> = {
  success: SolidCheck,
  warning: SolidTriangle,
  danger: SolidTriangle
};

/** Health as a glyph and a word, so colour is never the only signal. */
export function HealthMark({
  t,
  health,
  short = false,
  capitalized = false,
  glyphOnly = false,
  className
}: {
  t: Translator;
  health: TopicHealth;
  /** The Map's size words ("equilibrado", "grande demais") instead of the health words. */
  short?: boolean;
  /** Starts the word with a capital: the inspector says it as a sentence, the table as a cell. */
  capitalized?: boolean;
  /** Only the glyph shows: the word is the glyph's title and a screen reader's text. */
  glyphOnly?: boolean;
  className?: string | undefined;
}) {
  const view = shapeHealth[health];
  const Icon = toneIcon[view.tone];
  const word = t(short ? mapHealthKeys[health] : view.key);
  if (glyphOnly)
    return (
      <span title={word} className={cn("inline-flex", toneClass[view.tone], className)}>
        <Icon />
        <span className="sr-only">{word}</span>
      </span>
    );
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap",
        toneClass[view.tone],
        className
      )}
    >
      <Icon />
      {capitalized ? word.charAt(0).toLocaleUpperCase(t.locale) + word.slice(1) : word}
    </span>
  );
}
