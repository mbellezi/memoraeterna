import { useId } from "react";
import {
  ChevronRight,
  Clock,
  Cloud,
  Coins,
  Info,
  Laptop,
  Loader,
  RefreshCw,
  type LucideIcon
} from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { cn } from "../../../../lib/cn";
import { shortDate } from "../../../../lib/date-format";
import type { NotesRoute, NotesUpdateState } from "../source-controller";
import { inlineLink } from "../SourceStrip";

/**
 * What a text save says after it (D47, frames 9b and 9c; T241 rounds 2 to 5: D9, M3, E2, E3, S2).
 * The strip in the page's strip slot right after the save: a headline and one sentence (Ask and
 * search keep the previous text until the notes are updated: MNOTES, the superseded text stays the
 * one they read until a run makes the new notes current); the buttons, "Agora não" outlined, then
 * the route the update would use as a muted label with its glyph (P3); what the update does to the
 * notes under "Ao atualizar:", one line per group (A4: the generated ones, the person's own, the
 * others, each counted with its one act); where "Agora não" leaves the offer (A6, after the list
 * since T243 r3, so the list never reads as its effect); then "Saiba mais", which holds the
 * rest (that a small correction needs no update, the way to the previous text). While an edit of
 * this source is open the update waits, its reason in sight. Then, until a run makes the notes
 * again, one slim line in the same
 * slot, on every tab and after a reload, read from the source's own marks (`summaryStale`,
 * `contentChangedAt`): when the text changed, "Atualizar notas", the label and the same "Saiba
 * mais". Without a ready writing route (the readiness an import's processing choice reads) the
 * button is unavailable and a line says why and where the route is chosen; a route that could not
 * be read says so, with a retry, never "no writer" (N3).
 */

const day = 24 * 3_600_000;
const sameLocalDay = (left: number, right: number) =>
  new Date(left).toDateString() === new Date(right).toDateString();

/** The update's state for the route it would use (M3, N3). */
function routeState(t: Translator, route: NotesRoute | undefined) {
  const ready = route?.status === "ready" ? route : null;
  const label: RouteLabelText | null =
    !route || route.status === "loading"
      ? { icon: Loader, text: t("sourcePage.inPlaceEdit.routeChecking") }
      : !ready?.writer
        ? null
        : ready.billing === "local"
          ? { icon: Laptop, text: t("sourcePage.strip.cost.local") }
          : ready.billing === "subscription"
            ? { icon: Cloud, text: t("sourcePage.strip.cost.subscription") }
            : ready.billing === "per_token"
              ? {
                  // A metered route names its model and that it has a cost (P3).
                  icon: Coins,
                  text: ready.model
                    ? t("sourcePage.inPlaceEdit.routeMetered", { values: { model: ready.model } })
                    : t("sourcePage.inPlaceEdit.routeMeteredUnnamed")
                }
              : null;
  return {
    /** The click can be made: the route is known and has a writer. */
    ready: ready?.writer === true,
    /** The route is known and has no writer: the reason and the way to Ajustes › IA are shown. */
    noWriter: ready?.writer === false,
    /** The route could not be read: "could not check", with a retry. */
    error: route?.status === "error",
    label
  };
}

interface RouteLabelText {
  icon: LucideIcon;
  text: string;
}

/**
 * Where a strip's body starts (C1): at the x of its sentence's text, past the 16-px glyph and its
 * 8-px gap. The after-save strip and the slim line share it, so their buttons, their lines and
 * "Saiba mais" (summary and opened lines alike) start where their sentence's text does.
 */
const textColumn = "pl-6";

/** What the update does to the source's current notes, counted (`notesUpdateCounts`). */
export interface UpdateCounts {
  archived: number;
  kept: number;
  /**
   * The notes on the tab the update leaves as they are (T243): a part's, one the knowledge owns, one
   * already archived; with the two others it adds up to the tab's count.
   */
  others?: number;
}

/** One group of the update's list: which notes, counted, and the one act that happens to them. */
export interface UpdateLine {
  group: "archived" | "moved" | "others" | "whole";
  text: string;
}

const counted = (t: Translator, count: number, one: MessageKey, many: MessageKey): string =>
  count === 1 ? t(one) : t(many, { values: { count } });

/**
 * What the update does to the source's current notes (T243, A4), as a list of at most three lines,
 * one per group, each "the count, which notes: what happens to them", with one verb per act: the
 * generated notes are archived (main archives them in the transaction that makes the new ones
 * current), the person's own (edited or approved) pass to "Notas do texto anterior", the others
 * stay as they are. The three counts add up to the tab's count. Without counts, the sentence of T241.
 */
export function consequenceLines(
  t: Translator,
  counts: UpdateCounts | undefined,
  /**
   * T243 R6: the person's notes move to "Notas do texto anterior" only when a text supersession is
   * pending (a text saved); a summary marked stale by a part's change supersedes no text, so they
   * stay as the others do.
   */
  notesMove = true
): UpdateLine[] {
  if (!counts)
    return [
      {
        group: "whole",
        text: t(
          notesMove
            ? "sourcePage.inPlaceEdit.updateConsequence"
            : "sourcePage.inPlaceEdit.updateMakesNew"
        )
      }
    ];
  const moved = notesMove ? counts.kept : 0;
  const others = (counts.others ?? 0) + (notesMove ? 0 : counts.kept);
  const lines: UpdateLine[] = [];
  if (counts.archived > 0)
    lines.push({
      group: "archived",
      text: counted(
        t,
        counts.archived,
        "sourcePage.inPlaceEdit.updateGroupArchivedOne",
        "sourcePage.inPlaceEdit.updateGroupArchived"
      )
    });
  if (moved > 0)
    lines.push({
      group: "moved",
      text: counted(
        t,
        moved,
        "sourcePage.inPlaceEdit.updateGroupMovedOne",
        "sourcePage.inPlaceEdit.updateGroupMoved"
      )
    });
  if (others > 0)
    lines.push({
      group: "others",
      text: counted(
        t,
        others,
        "sourcePage.inPlaceEdit.updateGroupOthersOne",
        "sourcePage.inPlaceEdit.updateGroupOthers"
      )
    });
  return lines.length > 0
    ? lines
    : [{ group: "whole", text: t("sourcePage.inPlaceEdit.updateMakesNew") }];
}

/**
 * The update's list (A4): one line per group, no paragraph repeating it, under its lead-in "Ao
 * atualizar:" (T243 r3), so the lines read as what the update does, never as the effect of the
 * sentence above them. The lead and the lines are the update button's description.
 */
function UpdateList({ t, id, lines }: { t: Translator; id: string; lines: readonly UpdateLine[] }) {
  const grouped = lines.some((line) => line.group !== "whole");
  return (
    <div id={id} className="grid gap-0.5">
      {grouped ? (
        <p data-update-lead="" className="m-0 text-sm text-foreground">
          {t("sourcePage.inPlaceEdit.updateLead")}
        </p>
      ) : null}
      <ul data-update-consequence="" className="m-0 grid list-none gap-0.5 p-0">
        {lines.map((line) => (
          <li
            key={line.group}
            data-update-group={line.group}
            className="flex items-start gap-2 text-sm text-foreground [text-wrap:pretty]"
          >
            <span
              aria-hidden="true"
              className="mt-2 size-1 shrink-0 rounded-full bg-border-strong"
            />
            <span className="min-w-0">{line.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Saiba mais" (S2): what the strip leaves out of its first read, folded: that a small correction
 * needs no update, and the way to the previous text. What the update archives is the consequence
 * line, in sight beside the button on both the strip and the stale line (T243: never said twice).
 */
function LearnMore({ t, onShowEarlier }: { t: Translator; onShowEarlier: () => void }) {
  return (
    <details data-learn-more="" className="group text-sm text-foreground">
      <summary
        className={cn(
          "inline-flex cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden",
          inlineLink
        )}
      >
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        {t("sourcePage.inPlaceEdit.learnMore")}
      </summary>
      <div className="mt-1.5 grid gap-1 [text-wrap:pretty]">
        {/* The honest advice for the common case (MNOTES). */}
        <p className="m-0" data-small-correction="">
          {t("sourcePage.inPlaceEdit.smallCorrection")}
        </p>
        <p className="m-0">
          <button type="button" data-show-earlier="" onClick={onShowEarlier} className={inlineLink}>
            {t("sourcePage.inPlaceEdit.showEarlier")}
          </button>
        </p>
      </div>
    </details>
  );
}

/**
 * The route the update would use (E3, P3): a label, not a control, so no pill: a small glyph and
 * muted text after the buttons, the same on the strip and on the stale line.
 */
function RouteLabel({ label }: { label: RouteLabelText | null }) {
  if (!label) return null;
  const Icon = label.icon;
  return (
    <span
      data-route-line=""
      className="inline-flex min-w-0 items-center gap-1.5 text-xs text-secondary-foreground [&>svg]:size-3.5 [&>svg]:shrink-0"
    >
      <Icon aria-hidden="true" />
      <span className="min-w-0 [text-wrap:pretty]">{label.text}</span>
    </span>
  );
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

/**
 * Why "Atualizar notas" waits while an edit of this source is open (the open edit's own act comes
 * first): said in sight beside the button, where the route's label would be, and as its
 * description. Without it the update would run on the stored text while the open edit's save is
 * then refused until the run ends.
 */
function BlockedLine({ id, text }: { id: string; text: string }) {
  return (
    <span
      id={id}
      data-update-blocked=""
      className="min-w-0 text-xs text-secondary-foreground [text-wrap:pretty]"
    >
      {text}
    </span>
  );
}

export function AfterSaveStrip({
  t,
  counts,
  action,
  route,
  blocked = null,
  onUpdate,
  onLater,
  onChooseModel,
  onRetryRoute,
  onShowEarlier
}: {
  t: Translator;
  /** What the update does to the current notes, counted (T243). */
  counts?: UpdateCounts;
  action: NotesUpdateState;
  route: NotesRoute | undefined;
  /** Why the update waits: an edit of this source is open ("Salve ou cancele a edição aberta."). */
  blocked?: string | null;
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
  const blockedId = `${id}-blocked`;
  const laterId = `${id}-later`;
  const state = routeState(t, route);
  return (
    <section
      role="region"
      aria-labelledby={id}
      data-after-save=""
      // The page's main column has one right edge (S5): the strip spans it, as the status line does.
      className="mb-5 grid gap-2 rounded-lg border-l-2 border-info bg-info-soft px-4 py-2.5"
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
      <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1.5", textColumn)}>
        <Button
          variant="primary"
          data-update-notes=""
          busy={isBusy(action)}
          unavailable={!state.ready || blocked !== null}
          aria-describedby={describedBy(
            blocked !== null && blockedId,
            (state.noWriter || state.error) && reasonId,
            captionId
          )}
          onClick={onUpdate}
        >
          <RefreshCw aria-hidden="true" />
          {t("sourcePage.inPlaceEdit.updateNotes")}
        </Button>
        {/* Outlined (S2): the other way out, never a bare word beside the primary. Where the offer
            returns is said in sight under the row (A6), and is its description. */}
        <Button
          variant="secondary"
          data-update-later=""
          aria-describedby={laterId}
          onClick={onLater}
        >
          {t("sourcePage.inPlaceEdit.notNow")}
        </Button>
        {blocked !== null ? (
          <BlockedLine id={blockedId} text={blocked} />
        ) : (
          <RouteLabel label={state.label} />
        )}
      </div>
      <div className={cn("grid gap-1.5", textColumn)}>
        {/* A4: what the update does, one line per group of notes, in the body's ink (S2), right
            under the buttons; then where "Agora não" leaves the offer (T243 r3). */}
        <UpdateList t={t} id={captionId} lines={consequenceLines(t, counts)} />
        <p id={laterId} data-later-line="" className="m-0 text-xs text-secondary-foreground">
          {t("sourcePage.inPlaceEdit.notNowHint")}
        </p>
        <RouteProblem
          t={t}
          id={reasonId}
          state={state}
          onChooseModel={onChooseModel}
          onRetryRoute={onRetryRoute}
        />
        <LearnMore t={t} onShowEarlier={onShowEarlier} />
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
  counts,
  changedAt,
  textPending = true,
  action,
  route,
  now,
  blocked = null,
  onUpdate,
  onChooseModel,
  onRetryRoute,
  onShowEarlier
}: {
  t: Translator;
  /** What the update does to the current notes, counted (T243). */
  counts?: UpdateCounts;
  changedAt: string | null;
  /** A saved text the notes do not follow yet (R6): only then do the person's notes move. */
  textPending?: boolean;
  action: NotesUpdateState;
  route: NotesRoute | undefined;
  /** When the page was read: the date is said against it. */
  now: number;
  /** Why the update waits: an edit of this source is open ("Salve ou cancele a edição aberta."). */
  blocked?: string | null;
  onUpdate: () => void;
  onChooseModel: () => void;
  onRetryRoute: () => void;
  /** "Ver o texto anterior", inside "Saiba mais" (S2). */
  onShowEarlier: () => void;
}) {
  const id = useId();
  const captionId = `${id}-caption`;
  const reasonId = `${id}-reason`;
  const blockedId = `${id}-blocked`;
  const state = routeState(t, route);
  return (
    // The page's main column has one right edge (S5).
    // One structure at every width (C4): the sentence on its own line, the buttons under it.
    <div data-text-stale="" className="mb-5 grid gap-1.5 rounded-lg bg-soft px-3 py-2">
      <p
        id={id}
        className="m-0 flex min-w-0 items-start gap-2 text-sm text-foreground [text-wrap:pretty] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-secondary-foreground"
      >
        <Clock aria-hidden="true" />
        <span>{staleWords(t, changedAt, now)}</span>
      </p>
      <div className={cn("grid gap-1.5", textColumn)}>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="compact"
            data-update-notes=""
            busy={isBusy(action)}
            unavailable={!state.ready || blocked !== null}
            aria-describedby={describedBy(
              id,
              blocked !== null && blockedId,
              (state.noWriter || state.error) && reasonId,
              captionId
            )}
            onClick={onUpdate}
          >
            <RefreshCw aria-hidden="true" />
            {t("sourcePage.inPlaceEdit.updateNotesShort")}
          </Button>
          {blocked !== null ? (
            <BlockedLine id={blockedId} text={blocked} />
          ) : (
            <RouteLabel label={state.label} />
          )}
        </div>
        {/* A4: what the update does, in sight under its button: one line per group of notes. */}
        <UpdateList t={t} id={captionId} lines={consequenceLines(t, counts, textPending)} />
        <RouteProblem
          t={t}
          id={reasonId}
          state={state}
          onChooseModel={onChooseModel}
          onRetryRoute={onRetryRoute}
        />
        <LearnMore t={t} onShowEarlier={onShowEarlier} />
        <ActionStatus t={t} action={action} />
      </div>
    </div>
  );
}
