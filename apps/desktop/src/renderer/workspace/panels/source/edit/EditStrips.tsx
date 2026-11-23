import { useId } from "react";
import { Clock, Info, RefreshCw } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { shortDate } from "../../../../lib/date-format";
import type { RunActionState } from "../source-controller";

/**
 * What a text save says after it (D47, frames 9b and 9c). The strip in the page's strip slot: the
 * notes and citations still follow the earlier text; "Atualizar notas com o texto novo" runs the
 * "Gerar notas" plan again on this source alone (its description always in view), "Agora não"
 * leaves it. Then, until a run makes the notes again, a quiet line in the same slot, on every tab
 * and after a reload, read from the source's own marks (`summaryStale`, `contentChangedAt`).
 */

export function AfterSaveStrip({
  t,
  action,
  onUpdate,
  onLater
}: {
  t: Translator;
  action: RunActionState;
  onUpdate: () => void;
  onLater: () => void;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  return (
    <section
      role="region"
      aria-labelledby={id}
      data-after-save=""
      className="mb-5 grid max-w-(--measure) gap-2.5 rounded-lg border-l-2 border-info bg-info-soft px-4 py-3"
    >
      <p
        id={id}
        className="m-0 flex items-start gap-2 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-info"
      >
        <Info aria-hidden="true" />
        <span className="[text-wrap:pretty]">
          <strong className="font-semibold">{t("sourcePage.inPlaceEdit.textSavedTitle")}</strong>{" "}
          {t("sourcePage.inPlaceEdit.textSavedBody")}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          data-update-notes=""
          busy={action.status === "pending"}
          aria-describedby={descriptionId}
          onClick={onUpdate}
        >
          <RefreshCw aria-hidden="true" />
          {t("sourcePage.inPlaceEdit.updateNotes")}
        </Button>
        <Button variant="ghost" data-update-later="" onClick={onLater}>
          {t("sourcePage.inPlaceEdit.notNow")}
        </Button>
      </div>
      <p id={descriptionId} className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
        {t("sourcePage.inPlaceEdit.updateDescription")}
      </p>
      {action.status !== "idle" ? (
        <p role="status" className="m-0 text-xs text-secondary-foreground">
          {t(
            action.status === "pending"
              ? "sourcePage.inPlaceEdit.updating"
              : "sourcePage.inPlaceEdit.updateFailed"
          )}
        </p>
      ) : null}
    </section>
  );
}

export function StaleLine({
  t,
  changedAt,
  action,
  now,
  onUpdate
}: {
  t: Translator;
  changedAt: string | null;
  action: RunActionState;
  /** When the page was read: the date is said against it. */
  now: number;
  onUpdate: () => void;
}) {
  const id = useId();
  return (
    <div className="mb-5 grid max-w-(--measure) gap-1" data-text-stale="">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-soft px-3 py-2">
        <p
          id={id}
          className="m-0 flex min-w-0 flex-1 items-start gap-2 text-sm text-secondary-foreground [text-wrap:pretty] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0"
        >
          <Clock aria-hidden="true" />
          <span>
            {changedAt
              ? t("sourcePage.inPlaceEdit.staleLine", {
                  values: { date: shortDate(t.locale, new Date(changedAt), new Date(now)) }
                })
              : t("sourcePage.inPlaceEdit.staleLineUndated")}
          </span>
        </p>
        <Button
          variant="secondary"
          size="compact"
          data-update-notes=""
          busy={action.status === "pending"}
          aria-describedby={id}
          onClick={onUpdate}
        >
          <RefreshCw aria-hidden="true" />
          {t("sourcePage.inPlaceEdit.updateNotes")}
        </Button>
      </div>
      {action.status !== "idle" ? (
        <p role="status" className="m-0 text-xs text-secondary-foreground">
          {t(
            action.status === "pending"
              ? "sourcePage.inPlaceEdit.updating"
              : "sourcePage.inPlaceEdit.updateFailed"
          )}
        </p>
      ) : null}
    </div>
  );
}
