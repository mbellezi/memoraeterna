import {
  ClipboardCheck,
  Coins,
  Copy,
  FileWarning,
  FlaskConical,
  History,
  Info,
  Link2,
  RotateCcw,
  Scale,
  Unlink
} from "lucide-react";
import type { ChangeSetRisk, InboxKind } from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { riskLabels } from "./inbox-model";
import { riskBars, riskOutline, riskSegments } from "./risk-meter";

export { riskBars };

/**
 * The record's risk glyph (§5.11): a 3 / 2 / 1 bar meter, always beside its word (Alto / Médio /
 * Baixo), so a risk never wears a warning triangle, which is a state glyph (gate U2). Filled bars
 * are solid and the others their outline, both in the level's tone (`riskSegments`), so every bar
 * keeps the glyph contrast of 3:1 (X12).
 */
export function RiskMeter({ risk, className }: { risk: ChangeSetRisk; className?: string }) {
  return (
    <svg
      viewBox="0 0 14 14"
      aria-hidden="true"
      data-risk-bars={riskBars[risk]}
      className={cn("size-3.5 shrink-0", className)}
    >
      {riskSegments(risk).map((segment, bar) => (
        <rect
          key={bar}
          x={segment.x}
          y={segment.y}
          width={segment.width}
          height={segment.height}
          rx={0.75}
          {...(segment.paint === "fill"
            ? { fill: "currentColor" }
            : { fill: "none", stroke: "currentColor", strokeWidth: riskOutline })}
        />
      ))}
    </svg>
  );
}

/**
 * The calibration sample's mark (CALSAMP): "amostra de baixa confiança" as a quiet outlined tag with
 * a small flask, the kit's tag shape (`TagBadges`) at a lower voice (the hairline border and the
 * secondary ink, no louder than the kind's word beside it). The row and the detail's meta line wear
 * the same tag. Tokens only.
 */
export function SampleTag({ t, className }: { t: Translator; className?: string }) {
  return (
    <span
      data-sample-tag=""
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface px-2 text-xs leading-[18px] font-normal whitespace-nowrap text-secondary-foreground",
        className
      )}
    >
      <FlaskConical className="size-3 shrink-0" aria-hidden="true" />
      {t("inbox.confidence.sample")}
    </span>
  );
}

/** The heading of the samples' own group, which closes the list: the flask and "Amostras de calibração". */
export function SampleGroupMark({ t }: { t: Translator }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap text-secondary-foreground">
      <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
      {t("inbox.sampleGroup")}
    </span>
  );
}

/** Risk as the meter and a word, so colour is never the only signal (state tokens, AA in both themes). */
export const riskTone: Record<ChangeSetRisk, string> = {
  high: "text-danger",
  medium: "text-warning",
  low: "text-secondary-foreground"
};

export function RiskMark({
  t,
  risk,
  className
}: {
  t: Translator;
  risk: ChangeSetRisk;
  className?: string | undefined;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap",
        riskTone[risk],
        className
      )}
    >
      <RiskMeter risk={risk} />
      {t(riskLabels[risk])}
    </span>
  );
}

export const kindIcon: Record<InboxKind, typeof Info> = {
  review: ClipboardCheck,
  quarantined: RotateCcw,
  contradiction: Scale,
  suggestion: Link2,
  withdrawn: Unlink,
  duplicate: Copy,
  obsidian_conflict: FileWarning,
  budget: Coins,
  backlog: History
};
