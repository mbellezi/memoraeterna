import { useId } from "react";
import { Clock, Info, RefreshCw } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { shortDate } from "../../../../lib/date-format";
import type { NotesRoute, NotesUpdateState } from "../source-controller";
import { inlineLink } from "../SourceStrip";

/**
 * What a text save says after it (D47, frames 9b and 9c; T241 round 2, D9 and M3). The strip in
 * the page's strip slot: Ask and search keep using the earlier text and its notes until the notes
 * are updated (MNOTES: the superseded text stays the one they read until a run makes the new notes
 * current). The update's button says what it does and what it does not delete, with the route it
 * would use, before the click. Without a ready writing route (the readiness an import's processing
 * choice reads) the button is unavailable and the line under it says where the route is chosen.
 * Then, until a run makes the notes again, a quiet line in the same slot, on every tab and after a
 * reload, read from the source's own marks (`summaryStale`, `contentChangedAt`), with the same
 * button and the same caption.
 */

/** The button's state and its caption for the route it would use (M3). */
function updateWords(t: Translator, route: NotesRoute | undefined) {
  const ready = route?.status === "ready" ? route : null;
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
    /** The click can be made: the route is known and has a writer. */
    ready: ready?.writer === true,
    /** The route is known and has no writer: the reason and the way to Ajustes › IA are shown. */
    noWriter: ready?.writer === false,
    label: t("sourcePage.inPlaceEdit.updateNotes"),
    description: t("sourcePage.inPlaceEdit.updateDescription"),
    routeLine
  };
}

/** No writing route: why the button waits, and the way to choose one (MNOTES). */
function NoWriterLine({
  t,
  id,
  onChooseModel
}: {
  t: Translator;
  id: string;
  onChooseModel: () => void;
}) {
  return (
    <p id={id} data-no-writer="" className="m-0 text-sm text-foreground [text-wrap:pretty]">
      {t("sourcePage.inPlaceEdit.noWriter")}{" "}
      {/* The strip's own inline link ("Ver no Histórico"), so the way to Ajustes reads in the line. */}
      <button type="button" data-choose-model="" onClick={onChooseModel} className={inlineLink}>
        {t("sourcePage.inPlaceEdit.chooseModel")}
      </button>
    </p>
  );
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

const actionLine = {
  pending: "sourcePage.inPlaceEdit.updating",
  already: "sourcePage.inPlaceEdit.updateAlready",
  failed: "sourcePage.inPlaceEdit.updateFailed"
} as const;

function ActionStatus({ t, action }: { t: Translator; action: NotesUpdateState }) {
  return action.status !== "idle" ? (
    <p
      role="status"
      data-update-status={action.status}
      className={
        action.status === "pending"
          ? "m-0 text-xs text-secondary-foreground"
          : "m-0 text-sm text-foreground"
      }
    >
      {t(actionLine[action.status])}
    </p>
  ) : null;
}

/** Pending from the click until the strip shows the run, or while main says one is active. */
const isBusy = (action: NotesUpdateState) =>
  action.status === "pending" || action.status === "already";

export function AfterSaveStrip({
  t,
  action,
  route,
  onUpdate,
  onLater,
  onChooseModel
}: {
  t: Translator;
  action: NotesUpdateState;
  route: NotesRoute | undefined;
  onUpdate: () => void;
  onLater: () => void;
  onChooseModel: () => void;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  const reasonId = `${id}-reason`;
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
          busy={isBusy(action)}
          unavailable={!words.ready}
          aria-describedby={words.noWriter ? `${reasonId} ${descriptionId}` : descriptionId}
          onClick={onUpdate}
        >
          <RefreshCw aria-hidden="true" />
          {words.label}
        </Button>
        <Button variant="ghost" data-update-later="" onClick={onLater}>
          {t("sourcePage.inPlaceEdit.notNow")}
        </Button>
      </div>
      {words.noWriter ? <NoWriterLine t={t} id={reasonId} onChooseModel={onChooseModel} /> : null}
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
  onUpdate,
  onChooseModel
}: {
  t: Translator;
  changedAt: string | null;
  action: NotesUpdateState;
  route: NotesRoute | undefined;
  /** When the page was read: the date is said against it. */
  now: number;
  onUpdate: () => void;
  onChooseModel: () => void;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  const reasonId = `${id}-reason`;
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
              busy={isBusy(action)}
              unavailable={!words.ready}
              aria-describedby={
                words.noWriter ? `${id} ${reasonId} ${descriptionId}` : `${id} ${descriptionId}`
              }
              onClick={onUpdate}
            >
              <RefreshCw aria-hidden="true" />
              {words.label}
            </Button>
          </div>
          {words.noWriter ? (
            <NoWriterLine t={t} id={reasonId} onChooseModel={onChooseModel} />
          ) : null}
          <Caption id={descriptionId} description={words.description} routeLine={words.routeLine} />
        </div>
      </div>
      <ActionStatus t={t} action={action} />
    </div>
  );
}
