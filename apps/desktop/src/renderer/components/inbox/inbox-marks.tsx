import {
  ClipboardCheck,
  Coins,
  Copy,
  FileWarning,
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
