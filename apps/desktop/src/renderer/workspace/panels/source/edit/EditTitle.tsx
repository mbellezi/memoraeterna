import type { ReactNode, Ref } from "react";
import { AlertTriangle, Clock, Pencil } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Kbd } from "../../../../components/ui/kbd";
import { Tooltip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/cn";
import { AcceptButton, LossList, problemText } from "./EditFooter";
import { isProblem, type SourceEdit } from "./use-source-edit";

/**
 * The page's title (D47, frames 8a and 8b): the `h1` with "Renomear" beside it, outside the
 * heading, so the heading's text is the title alone. "Renomear" turns the title into a field inside
 * the `h1` (↵ saves, Esc cancels, the focus comes back to "Renomear"); "Editar fonte" turns it into
 * the form's "Título" field. While the source's notes are made, "Renomear" is the kit's unavailable
 * button with its reason on hover and focus (A3: the page says why editing waits once, where the
 * form or "Editar fonte" is); while another edit is open, its reason is a line under it.
 */

// The title fills the width it has before it wraps (E6): `pretty`, never `balance`, which broke it
// at about half the row.
const titleClass =
  "m-0 min-w-0 flex-1 font-reading text-xl font-semibold text-foreground [text-wrap:pretty]";
// The field keeps the heading's face and size on the strong rule of a field; the keyboard focus is
// the kit's one ring (9f). While the notes are made it is unavailable as the form's fields are.
const fieldClass = cn(
  "block w-full min-w-0 rounded-sm border-0 border-b border-border-strong bg-transparent px-0 pb-1 pt-0",
  "font-reading text-xl font-semibold leading-snug text-foreground outline-none focus-ring",
  "aria-invalid:border-danger disabled:cursor-not-allowed disabled:border-dashed disabled:text-secondary-foreground"
);

export function EditTitle({
  t,
  title,
  edit,
  running,
  reason,
  otherReason,
  reasonId,
  ids,
  menu,
  headingProps,
  renameRef,
  fieldRef,
  onEscape
}: {
  t: Translator;
  title: string;
  edit: SourceEdit;
  running: boolean;
  reason: string;
  /** Why "Renomear" waits while another edit is open (M1). */
  otherReason: string;
  reasonId: string;
  ids: { title: string; rename: string; renameLine: string; newer: string };
  /** The overflow menu at the row's end ("Excluir fonte…"). */
  menu: ReactNode;
  headingProps: Record<string, string | undefined>;
  renameRef: Ref<HTMLButtonElement>;
  fieldRef: Ref<HTMLInputElement>;
  /** Esc in the rename field: what "Cancelar" does (S1), so a changed title asks first. */
  onEscape: () => void;
}) {
  const { form, rename } = edit;
  if (form) {
    const value = edit.values.title ?? "";
    const ringed = form.ringed.includes("title");
    const empty = !value.trim();
    return (
      <div className="mb-1 grid gap-1" data-edit-title="">
        <label
          htmlFor={ids.title}
          className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.08em] text-secondary-foreground uppercase"
        >
          {t("import.metadataFields.title")}
          {edit.changed.includes("title") ? (
            <span
              aria-label={t("import.edit.changedField")}
              className="size-1.5 rounded-full bg-accent"
            />
          ) : null}
        </label>
        <h1 {...headingProps} className={cn(titleClass, "w-full")}>
          <input
            ref={fieldRef}
            id={ids.title}
            value={value}
            readOnly={form.saving}
            disabled={running}
            aria-invalid={empty || undefined}
            aria-describedby={ringed ? ids.newer : undefined}
            onChange={(event) => edit.typeField("title", event.target.value)}
            className={cn(fieldClass, ringed && "border-b-2 border-warning")}
          />
        </h1>
        {ringed ? <NewerLine t={t} id={ids.newer} value={form.base.title} /> : null}
      </div>
    );
  }
  if (rename) {
    const empty = !rename.draft.trim();
    const refusal = rename.refusal;
    const line: string | null = empty
      ? t("sourcePage.rename.empty")
      : refusal === "conflict"
        ? t("sourcePage.rename.conflict")
        : refusal === "processing"
          ? t("sourcePage.inPlaceEdit.processingRefused")
          : isProblem(refusal)
            ? problemText(t, refusal.problem, "stored")
            : refusal
              ? t(refusal as MessageKey)
              : null;
    // After a refused rename, "Salvar" writes the person's title over the newer one: a line says so
    // above the buttons (D5, E3).
    const over = refusal === "conflict";
    // The stored values the rename would drop, named before it is sent (N1). After a conflict the
    // ask is of the newer version, asked again on the next save (T243 r3): it shows under the
    // conflict's line, as nothing goes over a version whose losses were not shown and accepted.
    const asked = edit.lossAsked && (!line || over);
    return (
      <div className="mb-1 grid gap-1" data-edit-title="rename">
        <h1 {...headingProps} className={cn(titleClass, "w-full")}>
          <input
            ref={fieldRef}
            id={ids.rename}
            value={rename.draft}
            readOnly={rename.saving}
            aria-label={t("sourcePage.rename.field")}
            aria-invalid={empty || undefined}
            aria-describedby={ids.renameLine}
            aria-keyshortcuts="Enter Escape"
            onChange={(event) => edit.typeTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                void edit.saveRename();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onEscape();
              }
            }}
            // The conflict's field has the warning edge the form's has (E6). While the ask lists
            // what the save drops, the field shows one outline (A5): the focus ring alone, never
            // the ring over a warning underline; focused, the ring replaces the underline.
            className={cn(
              fieldClass,
              "focus-visible:border-b-transparent",
              over && !asked && "border-b-2 border-warning"
            )}
          />
        </h1>
        <div id={ids.renameLine} role="status" className="grid gap-1">
          {line ? (
            <p className="m-0 flex items-start gap-1.5 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning">
              <AlertTriangle aria-hidden="true" />
              <span className="min-w-0 [text-wrap:pretty]">{line}</span>
            </p>
          ) : null}
          {rename.newer ? <NewerLine t={t} id={ids.newer} value={rename.newer} /> : null}
          {over ? (
            <p className="m-0 text-sm text-foreground [text-wrap:pretty]">
              {t("sourcePage.rename.saveOverLine")}
            </p>
          ) : null}
        </div>
        {!asked ? (
          // A5: the kit's button pair, as the edit footer has it ("Cancelar Esc", then the primary
          // "Salvar ↵"), at the field's right edge, outside the field's description (M3): their
          // names are "Cancelar" and "Salvar", the keycaps are shown, not read.
          <div className="flex flex-wrap items-center justify-end gap-2" data-rename-actions="">
            <Button
              variant="secondary"
              size="compact"
              data-rename-cancel=""
              aria-keyshortcuts="Escape"
              onClick={onEscape}
            >
              {t("shell.actions.cancel")}
              <Kbd aria-hidden="true">Esc</Kbd>
            </Button>
            <Button
              variant="primary"
              size="compact"
              data-rename-save=""
              aria-keyshortcuts="Enter"
              busy={rename.saving}
              onClick={() => void edit.saveRename()}
            >
              {t("shell.actions.save")}
              <Kbd aria-hidden="true" tone="on-solid">
                ↵
              </Kbd>
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  // "Renomear" is always beside the title, so the title keeps one width (D10): unavailable, with
  // its reason, while the notes are made or while the text is being edited (M1). Off, it takes the
  // kit's one disabled look (the well, the dashed edge). Under a run its reason is its hover and its
  // description (A3); beside an open edit, a visible line right under it.
  const blocked = running ? reason : edit.text ? otherReason : null;
  // A3: under a run the reason is said where the page says why editing waits (the form's box, the
  // "Editar fonte" line); here it is the button's hover, focus and description, not one more line.
  const quiet = running;
  return (
    <div className="mb-1 flex items-start justify-between gap-3" data-edit-title="read">
      <h1 {...headingProps} className={titleClass}>
        {title}
      </h1>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <div className="flex items-center gap-1">
          {quiet && blocked ? (
            <Tooltip label={blocked} tone="raised" side="bottom" align="end">
              <Button
                ref={renameRef}
                variant="ghost"
                size="compact"
                unavailable
                data-rename=""
                aria-describedby={reasonId}
              >
                <Pencil aria-hidden="true" />
                {t("sourcePage.rename.action")}
              </Button>
            </Tooltip>
          ) : (
            <Button
              ref={renameRef}
              variant="ghost"
              size="compact"
              unavailable={blocked !== null}
              data-rename=""
              {...(blocked ? { "aria-describedby": reasonId } : { onClick: edit.openRename })}
            >
              <Pencil aria-hidden="true" />
              {t("sourcePage.rename.action")}
            </Button>
          )}
          {menu}
        </div>
        {quiet && blocked ? (
          <span id={reasonId} data-rename-reason="" hidden>
            {blocked}
          </span>
        ) : blocked ? (
          <p
            id={reasonId}
            data-rename-reason=""
            className="m-0 max-w-48 text-right text-xs leading-4 text-secondary-foreground [text-wrap:pretty]"
          >
            {/* T243: the clock only while a run holds it (time will free it), set in the line's
                first row so it never floats apart from right-aligned words; another edit open is
                the person's own act, so no glyph. */}
            {running ? (
              <Clock aria-hidden="true" className="mr-1 inline size-3 align-[-2px]" />
            ) : null}
            {blocked}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The rename's ask (N1, P1): the stored values the rename would drop, named before it is sent, and
 * the ways on. It stands under the page's meta line (A5), never between the title and its meta:
 * both ways on outlined, the fix first (neither is the page's default act), then a quiet way back,
 * Esc's act (M1), and a line on what the fix keeps.
 */
export function RenameAsk({
  t,
  edit,
  onEscape
}: {
  t: Translator;
  edit: SourceEdit;
  onEscape: () => void;
}) {
  const { rename } = edit;
  if (!rename || !edit.lossAsked || !rename.draft.trim()) return null;
  // A conflict's newer version is the base now: its losses are asked for again (T243 r3).
  if (rename.refusal && rename.refusal !== "conflict") return null;
  return (
    <div
      role="status"
      data-rename-ask=""
      className="mb-5 rounded-lg border-l-2 border-warning bg-warning-soft px-3 py-2.5"
    >
      <LossList
        t={t}
        losses={edit.losses}
        why="rename"
        note={t("sourcePage.inPlaceEdit.fixInDetailsNote")}
      >
        <Button
          variant="secondary"
          size="compact"
          data-fix-details=""
          disabled={rename.saving}
          onClick={edit.fixInDetails}
        >
          {t("sourcePage.inPlaceEdit.fixInDetails")}
        </Button>
        <AcceptButton
          variant="secondary"
          size="compact"
          data-save-anyway=""
          busy={rename.saving}
          onAccept={() => void edit.saveRename(true)}
        >
          {t("sourcePage.inPlaceEdit.saveAnyway")}
        </AcceptButton>
        <Button
          variant="ghost"
          size="compact"
          data-rename-cancel=""
          aria-keyshortcuts="Escape"
          onClick={onEscape}
        >
          {t("shell.actions.cancel")}
          <Kbd aria-hidden="true">Esc</Kbd>
        </Button>
      </LossList>
    </div>
  );
}

/** "Na versão mais nova: {value}" under a field the other side changed too (9g). */
export function NewerLine({ t, id, value }: { t: Translator; id: string; value: string }) {
  return (
    // Full ink at the body size, with the warning glyph (D5): the value the person must compare.
    <p
      id={id}
      className="m-0 flex items-start gap-1.5 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning"
    >
      <AlertTriangle aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {value.trim()
          ? t("sourcePage.inPlaceEdit.newer", { values: { value } })
          : t("sourcePage.inPlaceEdit.newerEmpty")}
      </span>
    </p>
  );
}
