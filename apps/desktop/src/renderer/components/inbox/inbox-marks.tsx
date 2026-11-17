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

/** How many of the meter's three bars a risk fills. */
export const riskBars: Record<ChangeSetRisk, 1 | 2 | 3> = { high: 3, medium: 2, low: 1 };

/**
 * The record's risk glyph (§5.11): a 3 / 2 / 1 bar meter, always beside its word (Alto / Médio /
 * Baixo), so a risk never wears a warning triangle, which is a state glyph (gate U2). The unfilled
 * bars stay as a faint outline of the scale.
 */
export function RiskMeter({ risk, className }: { risk: ChangeSetRisk; className?: string }) {
  const filled = riskBars[risk];
  return (
    <svg
      viewBox="0 0 14 14"
      aria-hidden="true"
      data-risk-bars={filled}
      className={cn("size-3.5 shrink-0", className)}
    >
      {[0, 1, 2].map((bar) => (
        <rect
          key={bar}
          x={1 + bar * 4.5}
          y={9 - bar * 3.5}
          width={3}
          height={4 + bar * 3.5}
          rx={0.75}
          fill="currentColor"
          fillOpacity={bar < filled ? 1 : 0.25}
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
