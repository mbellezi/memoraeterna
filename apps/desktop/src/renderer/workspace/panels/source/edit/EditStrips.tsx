import { useId } from "react";
import { Clock, Info, RefreshCw } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { shortDate } from "../../../../lib/date-format";
import type { NotesRoute, RunActionState } from "../source-controller";

/**
 * What a text save says after it (D47, frames 9b and 9c; T241 round 2, D9 and M3). The strip in
 * the page's strip slot: the notes still come from the earlier text, and until they are made again
 * the source's text and notes are out of Ask and search (the main process leaves the superseded
 * document's passages and the notes resting on them out of both). The update's button says what it
 * does and what it does not delete, with the route it would use, before the click; the plan follows
 * the writing route's readiness as an import's does. Then, until a run makes the notes again, a
 * quiet line in the same slot, on every tab and after a reload, read from the source's own marks
 * (`summaryStale`, `contentChangedAt`), with the same button and the same caption.
 */

/** The button's words and its caption for the route it would use (M3). */
function updateWords(t: Translator, route: NotesRoute | undefined) {
  const ready = route?.status === "ready" ? route : null;
  const writer = ready?.writer ?? true;
  const routeLine = !ready
    ? t("sourcePage.inPlaceEdit.routeChecking")
    : !ready.writer
      ? null
      : ready.billing === "local"
        ? t("sourcePage.strip.cost.local")
        : ready.billing === "subscription"
          ? t("sourcePage.strip.cost.subscription")
          : ready.billing === "per_token"
            ? ready.model
              ? t("sourcePage.inPlaceEdit.routeMetered", { values: { model: ready.model } })
              : t("sourcePage.inPlaceEdit.routeMeteredUnnamed")
            : null;
  return {
    ready: ready !== null,
    label: t(writer ? "sourcePage.inPlaceEdit.updateNotes" : "sourcePage.inPlaceEdit.indexText"),
    description: t(
      writer
        ? "sourcePage.inPlaceEdit.updateDescription"
        : "sourcePage.inPlaceEdit.indexDescription"
    ),
    routeLine
  };
}

/** The caption under the button: what it does and does not delete, then the route (M3, D9). */
function Caption({
  id,
  description,
  routeLine
}: {
  id: string;
  description: string;
  routeLine: string | null;
}) {
  return (
    <p id={id} className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
      {description}
      {routeLine ? (
        <span className="whitespace-nowrap" data-route-line="">
          {" · "}
          {routeLine}
        </span>
      ) : null}
    </p>
  );
}

function ActionStatus({ t, action }: { t: Translator; action: RunActionState }) {
  return action.status !== "idle" ? (
    <p role="status" className="m-0 text-xs text-secondary-foreground">
      {t(
        action.status === "pending"
          ? "sourcePage.inPlaceEdit.updating"
          : "sourcePage.inPlaceEdit.updateFailed"
      )}
    </p>
  ) : null;
}

export function AfterSaveStrip({
  t,
  action,
  route,
  onUpdate,
  onLater
}: {
  t: Translator;
  action: RunActionState;
  route: NotesRoute | undefined;
  onUpdate: () => void;
  onLater: () => void;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  const words = updateWords(t, route);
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
          unavailable={!words.ready}
          aria-describedby={descriptionId}
          onClick={onUpdate}
        >
          <RefreshCw aria-hidden="true" />
          {words.label}
        </Button>
        <Button variant="ghost" data-update-later="" onClick={onLater}>
          {t("sourcePage.inPlaceEdit.notNow")}
        </Button>
      </div>
      <Caption id={descriptionId} description={words.description} routeLine={words.routeLine} />
      <ActionStatus t={t} action={action} />
    </section>
  );
}

export function StaleLine({
  t,
  changedAt,
  action,
  route,
  now,
  onUpdate
}: {
  t: Translator;
  changedAt: string | null;
  action: RunActionState;
  route: NotesRoute | undefined;
  /** When the page was read: the date is said against it. */
  now: number;
  onUpdate: () => void;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  const words = updateWords(t, route);
  return (
    <div className="mb-5 grid max-w-(--measure) gap-1.5" data-text-stale="">
      <div className="grid gap-2 rounded-lg bg-soft px-3 py-2.5">
        <p
          id={id}
          className="m-0 flex min-w-0 items-start gap-2 text-sm text-foreground [text-wrap:pretty] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-secondary-foreground"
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
        <div className="grid gap-1.5 pl-6">
          <div>
            <Button
              variant="secondary"
              size="compact"
              data-update-notes=""
              busy={action.status === "pending"}
              unavailable={!words.ready}
              aria-describedby={`${id} ${descriptionId}`}
              onClick={onUpdate}
            >
              <RefreshCw aria-hidden="true" />
              {words.label}
            </Button>
          </div>
          <Caption id={descriptionId} description={words.description} routeLine={words.routeLine} />
        </div>
      </div>
      <ActionStatus t={t} action={action} />
    </div>
  );
}
