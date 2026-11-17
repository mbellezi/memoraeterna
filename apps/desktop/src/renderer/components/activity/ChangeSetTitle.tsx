import type { ChangeSetSummary } from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { changeSetTitleParts } from "./change-title";

/**
 * A change-set's title in a thread row (design record §5.7): the 13 px sentence, then its counts on
 * their own 12 px muted line with no leading "·", so neither line ever starts with the separator.
 * Home's Jardineiro column and the Activity drawer draw it; the one-string title stays
 * `changeSetTitle` for the places that need a sentence.
 */
export function ChangeSetTitle({
  t,
  change,
  className
}: {
  t: Translator;
  change: Pick<ChangeSetSummary, "titleKey" | "titleParams">;
  className?: string;
}) {
  const { headline, counts } = changeSetTitleParts(t, change);
  return (
    <div className={cn("grid min-w-0 gap-0.5", className)}>
      <p className="m-0 text-sm text-foreground [text-wrap:pretty]">{headline}</p>
      {counts === null ? null : (
        <p className="m-0 text-xs text-muted-foreground [text-wrap:pretty]">{counts}</p>
      )}
    </div>
  );
}
