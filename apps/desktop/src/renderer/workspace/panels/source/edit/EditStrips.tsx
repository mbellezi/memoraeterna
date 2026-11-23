import { useId } from "react";
import { Clock, Info, RefreshCw } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Tooltip } from "../../../../components/ui/tooltip";
import { shortDate } from "../../../../lib/date-format";
import type { NotesRoute, NotesUpdateState } from "../source-controller";
import { inlineLink } from "../SourceStrip";

/**
 * What a text save says after it (D47, frames 9b and 9c; T241 rounds 2 and 3: D9, M3, E2, E3). The
 * strip in the page's strip slot right after the save: Ask and search keep the previous text and its
 * notes until the notes are updated (MNOTES: the superseded text stays the one they read until a run
 * makes the new notes current); the update's button with the route it would use as a muted chip
 * beside it; one caption line, what the update archives and keeps, with the way to the previous
 * text ("Ver o texto anterior"). Then, until a run makes the notes again, one slim line in the same
 * slot, on every tab and after a reload, read from the source's own marks (`summaryStale`,
 * `contentChangedAt`): when the text changed, "Atualizar notas" and the chip; the caption is the
 * button's hint. Without a ready writing route (the readiness an import's processing choice reads)
 * the button is unavailable and a line says why and where the route is chosen; a route that could
 * not be read says so, with a retry, never "no writer" (N3).
 */

const day = 24 * 3_600_000;
const sameLocalDay = (left: number, right: number) =>
  new Date(left).toDateString() === new Date(right).toDateString();

/** The update's state for the route it would use (M3, N3). */
function routeState(t: Translator, route: NotesRoute | undefined) {
  const ready = route?.status === "ready" ? route : null;
  const chip =
    !route || route.status === "loading"
      ? t("sourcePage.inPlaceEdit.routeChecking")
      : !ready?.writer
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
    /** The route could not be read: "could not check", with a retry. */
    error: route?.status === "error",
    chip
  };
}

/** What the update archives and keeps, in one line (E3). The edited-notes clause is its own key. */
function captionText(t: Translator): string {
  return t("sourcePage.inPlaceEdit.updateCaption", {
    values: { edited: t("sourcePage.inPlaceEdit.updateEditedClause") }
  });
}

/** The route the update would use, as a muted chip beside its button (E3). */
function RouteChip({ text }: { text: string | null }) {
  return text ? (
    <span
      data-route-line=""
      className="inline-flex items-center rounded-full bg-soft px-2 py-0.5 text-xs text-secondary-foreground"
    >
      {text}
    </span>
  ) : null;
}

/** Why the update waits on its route: no writer (and where to choose one), or a failed read. */
function RouteProblem({
  t,
  id,
  state,
  onChooseModel,
  onRetryRoute
}: {
  t: Translator;
  id: string;
  state: ReturnType<typeof routeState>;
  onChooseModel: () => void;
  onRetryRoute: () => void;
}) {
  if (!state.noWriter && !state.error) return null;
  return (
    <p
      id={id}
      data-no-writer={state.noWriter ? "" : undefined}
      data-route-error={state.error ? "" : undefined}
      className="m-0 text-sm text-foreground [text-wrap:pretty]"
    >
      {t(state.noWriter ? "sourcePage.inPlaceEdit.noWriter" : "sourcePage.inPlaceEdit.routeError")}{" "}
      {/* The strip's own inline link ("Ver no Histórico"), so the way out reads in the line. */}
      <button
        type="button"
        data-choose-model={state.noWriter ? "" : undefined}
        data-route-retry={state.error ? "" : undefined}
        onClick={state.noWriter ? onChooseModel : onRetryRoute}
        className={inlineLink}
      >
        {t(
          state.noWriter
            ? "sourcePage.inPlaceEdit.chooseModel"
            : "sourcePage.inPlaceEdit.routeRetry"
        )}
      </button>
    </p>
  );
}

const actionLine = {
  pending: "sourcePage.inPlaceEdit.updating",
  already: "sourcePage.inPlaceEdit.updateAlready",
  failed: "sourcePage.inPlaceEdit.updateFailed",
  unfinished: "sourcePage.inPlaceEdit.updateUnfinished"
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

const describedBy = (...ids: Array<string | false>) => ids.filter(Boolean).join(" ");

export function AfterSaveStrip({
  t,
  action,
  route,
  onUpdate,
  onLater,
  onChooseModel,
  onRetryRoute,
  onShowEarlier
}: {
  t: Translator;
  action: NotesUpdateState;
  route: NotesRoute | undefined;
  onUpdate: () => void;
  onLater: () => void;
  onChooseModel: () => void;
  onRetryRoute: () => void;
  /** "Ver o texto anterior": "Detalhes", at "Versões anteriores" (E3). */
  onShowEarlier: () => void;
}) {
  const id = useId();
  const captionId = `${id}-caption`;
  const reasonId = `${id}-reason`;
  const state = routeState(t, route);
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
          {t("sourcePage.inPlaceEdit.textSavedBody")}{" "}
          {/* The honest advice for the common case (MNOTES). */}
          <span data-small-correction="">{t("sourcePage.inPlaceEdit.smallCorrection")}</span>
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          data-update-notes=""
          busy={isBusy(action)}
          unavailable={!state.ready}
          aria-describedby={describedBy((state.noWriter || state.error) && reasonId, captionId)}
          onClick={onUpdate}
        >
          <RefreshCw aria-hidden="true" />
          {t("sourcePage.inPlaceEdit.updateNotes")}
        </Button>
        <RouteChip text={state.chip} />
        <Button variant="ghost" data-update-later="" onClick={onLater}>
          {t("sourcePage.inPlaceEdit.notNow")}
        </Button>
      </div>
      <div className="grid gap-1.5">
        <RouteProblem
          t={t}
          id={reasonId}
          state={state}
          onChooseModel={onChooseModel}
          onRetryRoute={onRetryRoute}
        />
        <p id={captionId} className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
          {captionText(t)}{" "}
          <button type="button" data-show-earlier="" onClick={onShowEarlier} className={inlineLink}>
            {t("sourcePage.inPlaceEdit.showEarlier")}
          </button>
        </p>
        <ActionStatus t={t} action={action} />
      </div>
    </section>
  );
}

/** When the text changed, in the app's date words: "hoje", "ontem", then the date (E2). */
export function staleWords(t: Translator, changedAt: string | null, now: number): string {
  if (!changedAt) return t("sourcePage.inPlaceEdit.staleUndated");
  const at = Date.parse(changedAt);
  if (sameLocalDay(at, now)) return t("sourcePage.inPlaceEdit.staleToday");
  if (sameLocalDay(at, now - day)) return t("sourcePage.inPlaceEdit.staleYesterday");
  return t("sourcePage.inPlaceEdit.staleOn", {
    values: { date: shortDate(t.locale, new Date(at), new Date(now)) }
  });
}

export function StaleLine({
  t,
  changedAt,
  action,
  route,
  now,
  onUpdate,
  onChooseModel,
  onRetryRoute
}: {
  t: Translator;
  changedAt: string | null;
  action: NotesUpdateState;
  route: NotesRoute | undefined;
  /** When the page was read: the date is said against it. */
  now: number;
  onUpdate: () => void;
  onChooseModel: () => void;
  onRetryRoute: () => void;
}) {
  const id = useId();
  const captionId = `${id}-caption`;
  const reasonId = `${id}-reason`;
  const state = routeState(t, route);
  const caption = captionText(t);
  return (
    <div
      data-text-stale=""
      className="mb-5 grid max-w-(--measure) gap-1.5 rounded-lg bg-soft px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p
          id={id}
          className="m-0 flex min-w-0 flex-1 basis-64 items-start gap-2 text-sm text-foreground [text-wrap:pretty] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-secondary-foreground"
        >
          <Clock aria-hidden="true" />
          <span>{staleWords(t, changedAt, now)}</span>
        </p>
        <div className="flex shrink-0 items-center gap-2">
          {/* What the update does is the button's hint (E2), and its description for a reader. */}
          <Tooltip label={caption} tone="raised" side="bottom" align="start">
            <Button
              variant="secondary"
              size="compact"
              data-update-notes=""
              busy={isBusy(action)}
              unavailable={!state.ready}
              aria-describedby={describedBy(
                id,
                (state.noWriter || state.error) && reasonId,
                captionId
              )}
              onClick={onUpdate}
            >
              <RefreshCw aria-hidden="true" />
              {t("sourcePage.inPlaceEdit.updateNotesShort")}
            </Button>
          </Tooltip>
          <RouteChip text={state.chip} />
        </div>
      </div>
      <span id={captionId} className="sr-only">
        {caption}
      </span>
      <RouteProblem
        t={t}
        id={reasonId}
        state={state}
        onChooseModel={onChooseModel}
        onRetryRoute={onRetryRoute}
      />
      <ActionStatus t={t} action={action} />
    </div>
  );
}
