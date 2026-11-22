import { useId } from "react";
import { ListTree } from "lucide-react";
import type { TopicChangeSetSummary } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { AlluvialFigure } from "../../../../components/viz/alluvial/AlluvialFigure";
import { useAlluvialRead } from "../../../../components/viz/alluvial/use-alluvial-read";
import { CompareToggle, compareRegionId } from "./ChangeCompare";
import type { ChangeAction, ChangeDetail } from "./shape-controller";
import { changeText, timeText } from "./shape-model";

export interface ShapeChangesProps {
  t: Translator;
  changes: readonly TopicChangeSetSummary[];
  actions: Readonly<Record<string, ChangeAction>>;
  /** An opened change has an entry (the disclosure's state); the alluvial reads its own diff. */
  details: Readonly<Record<string, ChangeDetail>>;
  onUndo: (changeSetId: string) => void;
  onToggleDetails: (changeSetId: string) => void;
  /** The textual before and after's retry: the alluvial retries its own read, so it is unused here. */
  onRetryDetails?: (changeSetId: string) => void;
}

/**
 * What the engine changed today, newest first, each with an Undo and, opened, its before and after
 * as the alluvial (F6 T215, the Árvore's history host): its notes on one scale with the impact
 * numbers and the "O que muda" table; at the inspector's width the drawing is its thumbnail and
 * opens whole in the window (its full-window button).
 */
export function ShapeChanges({
  t,
  changes,
  actions,
  details,
  onUndo,
  onToggleDetails
}: ShapeChangesProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h3 id={headingId} className="text-xs font-semibold text-secondary-foreground">
        {t("topics.shape.changed.title")}
      </h3>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("topics.shape.changed.none")}</p>
      ) : (
        <ul>
          {changes.map((change) => {
            const action = actions[change.id];
            const pending = action?.status === "pending";
            return (
              <li key={change.id} className="flex gap-2.5 border-t border-border py-2.5">
                <ListTree
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <p className="text-sm text-foreground">
                    {changeText(t, change).replace(/[.。]\s*$/u, "")}
                    <span className="text-muted-foreground">{` · ${timeText(t, change.at)}`}</span>
                  </p>
                  {/* The link buttons carry their own padding: pulled back, their text meets the sentence's. */}
                  <div className="-ml-3 flex flex-wrap items-center gap-x-1 gap-y-1">
                    <CompareToggle
                      t={t}
                      changeSetId={change.id}
                      open={details[change.id] !== undefined}
                      onToggle={() => onToggleDetails(change.id)}
                    />
                    {change.undo === "available" ? (
                      <Button
                        type="button"
                        variant="link"
                        disabled={pending}
                        onClick={() => onUndo(change.id)}
                      >
                        {pending
                          ? t("topics.shape.changed.undoing")
                          : t("topics.shape.changed.undo")}
                      </Button>
                    ) : null}
                  </div>
                  {action?.status === "failed" ? (
                    <p role="alert" className="text-xs text-danger">
                      {t(action.messageKey)}
                    </p>
                  ) : null}
                  {action?.status === "blocked" ||
                  (change.undo === "blocked" && action === undefined) ? (
                    <p className="text-xs text-muted-foreground">
                      {t("topics.shape.changed.blocked")}
                    </p>
                  ) : null}
                  {details[change.id] !== undefined ? (
                    <HistoryAlluvial t={t} changeSetId={change.id} />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** One opened change of the history: its diff read with the siblings, drawn as the alluvial. */
function HistoryAlluvial({ t, changeSetId }: { t: Translator; changeSetId: string }) {
  const load = useAlluvialRead(changeSetId);
  return (
    <div id={compareRegionId(changeSetId)} className="min-w-0" data-shape-history-diff="">
      {load ? <AlluvialFigure t={t} load={load} /> : null}
    </div>
  );
}
