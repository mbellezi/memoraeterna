import { useId, useState } from "react";
import { ListTree } from "lucide-react";
import type { TopicChangeSetSummary } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { AlluvialFigure } from "../../../../components/viz/alluvial/AlluvialFigure";
import { useAlluvialRead } from "../../../../components/viz/alluvial/use-alluvial-read";
import type { ChangeAction } from "./shape-controller";
import { changeText, timeText } from "./shape-model";

export interface ShapeChangesProps {
  t: Translator;
  changes: readonly TopicChangeSetSummary[];
  actions: Readonly<Record<string, ChangeAction>>;
  onUndo: (changeSetId: string) => void;
  /** The changes opened when it mounts (the screens tool opens one). */
  initiallyOpen?: readonly string[];
}

const historyRegionId = (changeSetId: string) => `shape-history-${changeSetId}`;

/**
 * What the engine changed today, newest first, each with an Undo and, opened, what it did (F6 T215,
 * the Árvore's history host): the headline, the impact line, the "O que muda" table and one button,
 * "Ver antes e depois", that opens the alluvial whole in the window. The inspector's column draws
 * no picture (round 2, B1). An opened change reads its diff once (`changes.diff`), here, and nothing
 * else: the controller's textual details are the proposals' (ShapeWarnings), not the history's.
 */
export function ShapeChanges({
  t,
  changes,
  actions,
  onUndo,
  initiallyOpen = []
}: ShapeChangesProps) {
  const headingId = useId();
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(initiallyOpen));
  const toggle = (id: string) =>
    setOpened((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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
            const open = opened.has(change.id);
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
                    <Button
                      type="button"
                      variant="link"
                      aria-expanded={open}
                      aria-controls={historyRegionId(change.id)}
                      onClick={() => toggle(change.id)}
                    >
                      {open ? t("inbox.structure.history.hide") : t("inbox.structure.history.show")}
                    </Button>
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
                  {open ? <HistoryAlluvial t={t} changeSetId={change.id} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** One opened change of the history: its diff read with the siblings, its words and its table. */
function HistoryAlluvial({ t, changeSetId }: { t: Translator; changeSetId: string }) {
  const load = useAlluvialRead(changeSetId);
  return (
    <div id={historyRegionId(changeSetId)} className="min-w-0" data-shape-history-diff="">
      {load ? <AlluvialFigure t={t} load={load} mode="summary" /> : null}
    </div>
  );
}
