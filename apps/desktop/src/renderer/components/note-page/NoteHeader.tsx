import type { RefObject } from "react";
import { Check, Pencil, RefreshCw, User } from "lucide-react";
import type { NotePage } from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { shortDate } from "../../lib/date-format";
import { AiNoteBadge } from "../relations/AiNoteBadge";
import { Button } from "../ui/button";
import { NoteEditForm, type EditError } from "./NoteEditForm";
import { PlaceInTopic } from "./PlaceInTopic";
import {
  formatNoteDate,
  interpolateNodes,
  noteActions,
  noteHeaderState,
  noteHandover,
  noteHeading,
  provenanceMessage,
  type NoteDraft,
  type NoteEditBase
} from "./note-page-model";

const pill =
  "inline-flex h-5 items-center gap-1 rounded-full border border-border px-2 text-xs font-medium text-secondary-foreground";
const linkClass = "text-left text-accent hover:underline";

export interface NoteEditing {
  /** The version the draft started from: changes and the write token are taken against it. */
  base: NoteEditBase;
  draft: NoteDraft;
  canSave: boolean;
  saving: boolean;
  error: EditError;
}

export interface NoteHeaderProps {
  t: Translator;
  page: NotePage;
  headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  editRef?: RefObject<HTMLButtonElement | null> | undefined;
  editing: NoteEditing | null;
  review: { pending: boolean; failed: boolean };
  onMarkReviewed: () => void;
  onStartEdit: () => void;
  onDraftChange: (draft: NoteDraft) => void;
  onSave: () => void;
  onCancelEdit: () => void;
  onDiscardAndReload: () => void;
  onEscapeEdit: () => void;
  onOpenNote: (noteId: string) => void;
  /** "Place in topic" (T26): whether the page shows, and what to do once the note was placed. */
  place?: { active: boolean; onPlaced: () => void } | undefined;
  /** In a panel of the workspace: the protection sentence is left out, the status row says it. */
  embedded?: boolean | undefined;
}

/** The idea statement, where the note comes from, then the status row and the actions. */
export function NoteHeader({
  t,
  page,
  headingRef,
  editRef,
  editing,
  review,
  onMarkReviewed,
  onStartEdit,
  onDraftChange,
  onSave,
  onCancelEdit,
  onDiscardAndReload,
  onEscapeEdit,
  onOpenNote,
  place,
  embedded = false
}: NoteHeaderProps) {
  const { note } = page;
  const state = noteHeaderState(note);
  const actions = noteActions(note);
  const provenance = provenanceMessage(page, t.locale);
  const heading = noteHeading(note, embedded);
  const showEditHint = note.authorship === "ai" && actions.edit;
  const handover = noteHandover(page);
  const lang = note.language ?? undefined;
  return (
    <header className="flex flex-col gap-4">
      {handover ? (
        // The note was merged into a live one: where it went and when, and the way there.
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>
            {interpolateNodes(t("notePage.gone.merged"), {
              link: (
                <button
                  type="button"
                  className={linkClass}
                  onClick={() => onOpenNote(handover.noteId)}
                >
                  {handover.title ?? t("notePage.gone.otherNote")}
                </button>
              ),
              date: shortDate(t.locale, new Date(handover.mergedAt), new Date())
            })}
          </span>
          <button type="button" className={linkClass} onClick={() => onOpenNote(handover.noteId)}>
            {t("notePage.gone.openCurrent")}
          </button>
        </p>
      ) : note.superseded ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{t("notePage.superseded")}</span>
          {page.successors.length === 1 ? (
            <button
              type="button"
              className={linkClass}
              onClick={() => onOpenNote(page.successors[0]!.id)}
            >
              {t("notePage.openCurrent")}
            </button>
          ) : (
            page.successors.map((successor) => (
              <button
                key={successor.id}
                type="button"
                className={linkClass}
                onClick={() => onOpenNote(successor.id)}
              >
                {t("notePage.openSuccessor", { values: { title: successor.title } })}
              </button>
            ))
          )}
        </p>
      ) : null}
      {editing ? (
        <NoteEditForm
          t={t}
          draft={editing.draft}
          language={note.language}
          canSave={editing.canSave}
          saving={editing.saving}
          error={editing.error}
          onChange={onDraftChange}
          onSave={onSave}
          onCancel={onCancelEdit}
          onDiscardAndReload={onDiscardAndReload}
          onEscape={onEscapeEdit}
        />
      ) : (
        <div className="flex flex-col gap-2">
          {/* The heading takes focus when the page opens (for a screen reader), and draws no ring
              for it: nobody moved there with the keyboard, and a heading is no control. */}
          <h1
            ref={headingRef}
            tabIndex={-1}
            lang={lang}
            className={cn(
              "m-0 font-reading font-semibold text-pretty tracking-normal text-foreground outline-none",
              embedded ? "text-xl @min-[760px]:text-2xl" : "text-2xl"
            )}
          >
            {heading.title}
          </h1>
          {heading.lead ? (
            <p
              lang={lang}
              className="m-0 max-w-(--measure) font-reading text-reading leading-7 text-pretty text-secondary-foreground"
            >
              {heading.lead}
            </p>
          ) : null}
        </div>
      )}
      <p className="m-0 max-w-(--measure) text-sm text-muted-foreground">
        {interpolateNodes(t(provenance.key), {
          ...Object.fromEntries(
            Object.entries(provenance.values).map(([name, value]) => [name, String(value)])
          ),
          // In a panel the writer is "IA", its model's ID the tooltip: an ID is no chrome.
          model: embedded ? (
            <span title={note.generationModel}>{t("notePage.provenance.ai")}</span>
          ) : (
            <strong className="font-semibold text-secondary-foreground">
              {note.generationModel}
            </strong>
          )
        })}
        {/* The meta line ends on its date with no stop: the hint, a sentence of its own, follows
            after one (gate U2, 11-17). */}
        {showEditHint && !embedded ? `. ${t("notePage.provenance.editHint")}` : null}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {state.kind === "ai" ? (
          <>
            {/* In a panel the meta already says "Escrita por IA": no chip says it again, and the
                status and the three actions share one row at 960 (gate U2 b, 28/42). */}
            {embedded ? null : (
              <AiNoteBadge
                t={t}
                status={note.status}
                humanProtected={note.humanProtected}
                variant="full"
              />
            )}
            {state.pending ? (
              <span className="text-xs text-muted-foreground">
                {t("notePage.status.pending_review")}
              </span>
            ) : embedded ? (
              // One plain status in a panel: the note is in use, and the person has not read it yet.
              <span className="text-xs text-muted-foreground">
                {t("notePage.badge.notReviewed")}
              </span>
            ) : (
              <>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                  <Check className="size-3" aria-hidden="true" />
                  {t("notePage.badge.activeSinceCreation")}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t("notePage.badge.reviewOptional")}
                </span>
              </>
            )}
          </>
        ) : null}
        {state.kind === "reviewed" ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
            <Check className="size-3" aria-hidden="true" />
            {t("notePage.badge.reviewedOn", {
              values: { date: formatNoteDate(note.reviewedAt ?? note.updatedAt, t.locale) }
            })}
          </span>
        ) : null}
        {state.kind === "edited" || state.kind === "evolution" ? (
          <>
            <span className={pill}>
              {state.kind === "edited" ? (
                <User className="size-3" aria-hidden="true" />
              ) : (
                <Check className="size-3" aria-hidden="true" />
              )}
              {t(state.kind === "edited" ? "notePage.badge.yours" : "notePage.badge.evolution")}
            </span>
            <span className="text-xs text-muted-foreground">{t("notePage.badge.protected")}</span>
          </>
        ) : null}
        {state.kind === "discarded" || state.kind === "archived" ? (
          <span className="text-xs text-muted-foreground">
            {t(
              state.kind === "discarded" ? "notePage.status.rejected" : "notePage.status.archived"
            )}
          </span>
        ) : null}
        <span className="flex-1" />
        {!editing && (actions.markReviewed || actions.edit) ? (
          // Quiet text actions in a panel start on the text's edge, not on their own padding.
          <div className={cn("flex flex-wrap items-center gap-2", embedded && "-ml-3")}>
            {actions.markReviewed ? (
              <Button
                type="button"
                variant={embedded ? "link" : "secondary"}
                disabled={review.pending}
                aria-busy={review.pending || undefined}
                onClick={onMarkReviewed}
              >
                <Check aria-hidden="true" />
                {t("notePage.actions.markReviewed")}
              </Button>
            ) : null}
            {actions.edit && place ? (
              <PlaceInTopic
                t={t}
                noteId={note.id}
                noteTitle={note.title}
                active={place.active}
                onPlaced={place.onPlaced}
                quiet={embedded}
                placed={
                  embedded &&
                  page.placement.primaryPath.some(
                    (step) => step.kind === "topic" && step.title !== ""
                  )
                }
              />
            ) : null}
            {actions.edit ? (
              <Button ref={editRef} type="button" variant="link" onClick={onStartEdit}>
                <Pencil aria-hidden="true" />
                {t("notePage.actions.edit")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {review.failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-foreground">{t("notePage.review.failed")}</p>
          <Button type="button" onClick={onMarkReviewed}>
            <RefreshCw aria-hidden="true" />
            {t("shell.actions.retry")}
          </Button>
        </div>
      ) : null}
    </header>
  );
}
