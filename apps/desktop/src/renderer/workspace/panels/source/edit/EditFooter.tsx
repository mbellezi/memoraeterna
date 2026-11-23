import type { ReactNode } from "react";
import { AlertTriangle, Clock, Copy, Info, RefreshCw } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Kbd } from "../../../../components/ui/kbd";
import { cn } from "../../../../lib/cn";
import { fieldLabelKey, fieldSpecs } from "../../import/field-registry";
import type { SaveProblem, StoredLoss } from "./edit-model";
import { isProblem, type SourceEdit } from "./use-source-edit";

/**
 * The editing footer on the panel's bottom edge (frames 8b, 8g, 9a, 9d-9g): the conflict's band
 * when a save was refused, the status row (what saving does, or why "Salvar alterações" waits), and
 * the actions row: the unsaved count on the left, "Cancelar Esc" and "Salvar alterações ⌘↵" on the
 * right. It stays in view while the page scrolls.
 */

type Status = { tone: "info" | "warning" | "neutral"; text: ReactNode } | null;

/**
 * A save the schema refuses, by the field's name (M4): on the form, what to fill in or correct; on
 * the text, that the stored details hold it (the text editor cannot fix a field).
 */
export function problemText(t: Translator, problem: SaveProblem, where: "form" | "stored"): string {
  if (where === "form" && problem.field === "title" && problem.reason === "required")
    return t("import.edit.titleRequired");
  const field = t(fieldLabelKey(problem.field));
  if (where === "stored") return t("sourcePage.inPlaceEdit.storedProblem", { values: { field } });
  return t(
    problem.reason === "required"
      ? "sourcePage.inPlaceEdit.fieldRequired"
      : "sourcePage.inPlaceEdit.fieldInvalid",
    { values: { field } }
  );
}

/** A field as a line names it: its label, or the stored key when the form has none. */
export function fieldName(t: Translator, field: string): string {
  if (field === "title" || field in fieldSpecs) return t(fieldLabelKey(field));
  if (field === "cover") return t("sourcePage.inPlaceEdit.coverField");
  return field;
}

const shownItems = 5;

/**
 * The stored values a save would drop or change (N1), in one line: "Esta fonte guarda valores em
 * formato antigo que não podem ser mantidos: ISBN “978…”, data “199”, papel “ilustrador” (vira
 * “colaborador”). Salvar remove ou ajusta esses valores."
 */
export function lossText(t: Translator, losses: readonly StoredLoss[]): string {
  const items = losses.slice(0, shownItems).map((loss) => {
    const field = fieldName(t, loss.field);
    if (loss.reason === "role")
      return t("sourcePage.inPlaceEdit.lossRole", {
        values: { value: loss.value, role: t("sourcePage.inPlaceEdit.roleContributor") }
      });
    if (loss.reason === "overflow")
      return t("sourcePage.inPlaceEdit.lossOverflow", {
        values: { field, count: loss.count ?? 0, cap: loss.cap ?? 0, value: loss.value }
      });
    return t("sourcePage.inPlaceEdit.lossValue", { values: { field, value: loss.value } });
  });
  const more = losses.length - shownItems;
  if (more > 0) items.push(t("sourcePage.inPlaceEdit.lossMore", { values: { count: more } }));
  // "a, b e c" in the page's language.
  const list = new Intl.ListFormat(t.locale, { type: "conjunction" }).format(items);
  return t("sourcePage.inPlaceEdit.lossLine", { values: { items: list } });
}

function statusOf(t: Translator, edit: SourceEdit, running: boolean): Status {
  const session = edit.session;
  if (session.kind === "form" || session.kind === "text") {
    const refusal = session.refusal;
    // The conflict's band says what each of its buttons does: no second line here.
    if (refusal === "conflict") return null;
    if (refusal === "processing")
      return { tone: "warning", text: t("sourcePage.inPlaceEdit.processingRefused") };
    if (isProblem(refusal))
      return {
        tone: "warning",
        text: problemText(t, refusal.problem, session.kind === "form" ? "form" : "stored")
      };
    if (refusal) return { tone: "warning", text: t(refusal) };
    // A save asked while stored values would go (N1): named here, above "Salvar mesmo assim".
    if (session.lossAsked && edit.losses.length > 0)
      return { tone: "warning", text: lossText(t, edit.losses) };
  }
  // The run guard (9e) is said once, on the actions row ("Disponível para salvar quando…").
  if (running) return null;
  if (session.kind === "form") {
    if (edit.problem) return { tone: "warning", text: problemText(t, edit.problem, "form") };
    if (session.escaped)
      return {
        tone: "warning",
        // The actions row under it names the fields.
        text: t("sourcePage.inPlaceEdit.unsavedEsc")
      };
    if (session.reloaded && session.ringed.length > 0)
      return {
        tone: "warning",
        text: t(
          session.ringed.length === 1
            ? "sourcePage.inPlaceEdit.reloadedOne"
            : "sourcePage.inPlaceEdit.reloaded",
          { values: { count: session.ringed.length } }
        )
      };
    if (session.reloaded) return { tone: "info", text: t("sourcePage.inPlaceEdit.reloadedNone") };
    if (session.applied > 0)
      return {
        tone: "info",
        text: t(
          session.applied === 1
            ? "sourcePage.inPlaceEdit.appliedOne"
            : "sourcePage.inPlaceEdit.applied",
          { values: { count: session.applied } }
        )
      };
  }
  if (session.kind === "text") {
    if (edit.textChanged && !edit.shownText.trim())
      return { tone: "warning", text: t("import.edit.textEmpty") };
    if (session.escaped)
      return {
        tone: "warning",
        text: t("sourcePage.inPlaceEdit.unsavedEsc")
      };
    if (session.copied === "failed")
      return { tone: "warning", text: t("sourcePage.inPlaceEdit.copyFailed") };
    if (session.overNewer && edit.textChanged)
      return { tone: "warning", text: t("sourcePage.inPlaceEdit.textOverNewer") };
  }
  // What a save does: the details generate nothing; the text asks afterwards (D8).
  return {
    tone: "info",
    text: t(
      session.kind === "form"
        ? "sourcePage.inPlaceEdit.beforeForm"
        : "sourcePage.inPlaceEdit.before"
    )
  };
}

export function EditFooter({
  t,
  edit,
  running,
  waitLine,
  canSave,
  onSave,
  onCancel
}: {
  t: Translator;
  edit: SourceEdit;
  running: boolean;
  /** Why saving waits while a run of the source is unfinished (N2: generating, paused, waiting). */
  waitLine: string;
  canSave: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const session = edit.session;
  if (session.kind !== "form" && session.kind !== "text") return null;
  const status = statusOf(t, edit, running);
  const names =
    session.kind === "form"
      ? edit.changed.map((name) => t(fieldLabelKey(name)).toLocaleLowerCase(t.locale))
      : edit.textChanged
        ? [t("sourcePage.inPlaceEdit.textWord")]
        : [];
  const conflict = session.refusal === "conflict";
  // After the page named the stored values a save would drop, the save is a second act (N1).
  const asked = Boolean(session.lossAsked) && edit.losses.length > 0;
  const icon =
    status?.tone === "warning" ? (
      <AlertTriangle aria-hidden="true" className="text-warning" />
    ) : status?.tone === "info" ? (
      <Info aria-hidden="true" className="text-info" />
    ) : null;
  return (
    <footer
      data-edit-footer={session.kind}
      // The panel body's own padding (its side gutter and its 48 px foot) is taken back, so the
      // footer spans the panel and sits on its bottom edge: a sticky box stops at the scroll
      // container's padding, hence the negative inset.
      className="sticky -bottom-12 z-[2] -mx-(--top-pl) -mb-12 mt-8 border-t border-border bg-surface"
    >
      {conflict ? (
        <ConflictBand
          t={t}
          kind={session.kind}
          copied={session.kind === "text" && session.copied === true}
          onReload={() => void edit.reload()}
          onCopy={() => void edit.copyText()}
          onDiscard={() => void edit.discard()}
        />
      ) : null}
      {status ? (
        <p
          role="status"
          className={cn(
            "m-0 flex min-w-0 items-start gap-2 border-b border-border px-(--top-pl) py-2 text-sm [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0",
            status.tone === "warning" ? "text-foreground" : "text-secondary-foreground"
          )}
        >
          {icon}
          <span className="min-w-0 flex-1 [text-wrap:pretty]">{status.text}</span>
          {/* A text refused because a run started can be kept outside the app meanwhile (M2). */}
          {session.kind === "text" && session.refusal === "processing" ? (
            <Button
              variant="secondary"
              size="compact"
              data-processing-copy=""
              className="-my-1 shrink-0"
              onClick={() => void edit.copyText()}
            >
              <Copy aria-hidden="true" />
              {t(
                session.copied === true
                  ? "sourcePage.inPlaceEdit.copied"
                  : "sourcePage.inPlaceEdit.copy"
              )}
            </Button>
          ) : null}
        </p>
      ) : null}
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-(--top-pl) py-2.5">
        <p className="m-0 flex min-w-0 flex-1 items-center gap-2 text-sm text-secondary-foreground [text-wrap:pretty]">
          {running && !conflict ? (
            <>
              <Clock aria-hidden="true" className="size-4 shrink-0" />
              {waitLine}
            </>
          ) : names.length > 0 ? (
            <>
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-accent" />
              {t(names.length === 1 ? "import.edit.unsavedOne" : "import.edit.unsaved", {
                values: { count: names.length, fields: names.join(t("import.edit.listJoin")) }
              })}
            </>
          ) : (
            t("import.edit.noChanges")
          )}
        </p>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" disabled={session.saving} onClick={onCancel}>
            {t("shell.actions.cancel")}
            <Kbd>Esc</Kbd>
          </Button>
          {asked && session.kind === "text" ? (
            <Button
              variant="secondary"
              data-fix-details=""
              disabled={session.saving}
              onClick={edit.fixInDetails}
            >
              {t("sourcePage.inPlaceEdit.fixInDetails")}
            </Button>
          ) : null}
          <Button
            variant="primary"
            data-edit-save={asked ? "anyway" : ""}
            unavailable={!canSave}
            busy={session.saving}
            aria-keyshortcuts="Meta+Enter"
            onClick={onSave}
          >
            {t(
              session.saving
                ? "import.edit.saving"
                : asked
                  ? "sourcePage.inPlaceEdit.saveAnyway"
                  : "import.edit.save"
            )}
            <Kbd tone={canSave || session.saving ? "on-solid" : "default"}>⌘↵</Kbd>
          </Button>
        </div>
      </div>
    </footer>
  );
}

const conflictBody: Record<"form" | "text", MessageKey> = {
  form: "sourcePage.inPlaceEdit.conflictFormBody",
  text: "sourcePage.inPlaceEdit.conflictTextBody"
};

/**
 * What each of the band's buttons does, one line each, said before the click (D5, E5): on the text,
 * that a save after "Recarregar" puts the person's text over the newer one, which stays under
 * "Versões anteriores".
 */
const conflictDoes: Record<"form" | "text", Array<[MessageKey, MessageKey]>> = {
  form: [
    ["sourcePage.inPlaceEdit.reload", "sourcePage.inPlaceEdit.conflictReloadForm"],
    ["sourcePage.inPlaceEdit.discard", "sourcePage.inPlaceEdit.conflictDiscardForm"]
  ],
  text: [
    ["sourcePage.inPlaceEdit.reload", "sourcePage.inPlaceEdit.conflictReloadText"],
    ["sourcePage.inPlaceEdit.copy", "sourcePage.inPlaceEdit.conflictCopy"],
    ["sourcePage.inPlaceEdit.discard", "sourcePage.inPlaceEdit.conflictDiscardText"]
  ]
};

/**
 * The conflict (9d, 9f): the version moved after the edit started. Nothing was saved and nothing
 * typed is lost; the person chooses: reload and keep their changes, copy their text (the text
 * only), or discard their changes.
 */
function ConflictBand({
  t,
  kind,
  copied,
  onReload,
  onCopy,
  onDiscard
}: {
  t: Translator;
  kind: "form" | "text";
  copied: boolean;
  onReload: () => void;
  onCopy: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={t("sourcePage.inPlaceEdit.conflictTitle")}
      data-edit-conflict={kind}
      className="grid gap-2.5 border-b border-border border-l-2 border-l-warning bg-warning-soft px-(--top-pl) py-3"
    >
      <p className="m-0 flex items-start gap-2 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning">
        <AlertTriangle aria-hidden="true" />
        <span>
          <strong className="font-semibold">{t("sourcePage.inPlaceEdit.conflictTitle")}</strong>{" "}
          {t(conflictBody[kind])}
        </span>
      </p>
      <ul
        className="m-0 grid list-none gap-1 p-0 pl-6 text-sm text-foreground"
        data-conflict-line=""
      >
        {conflictDoes[kind].map(([button, does]) => (
          <li key={button} className="[text-wrap:pretty]">
            <span className="font-semibold">{t(button)}</span>
            {t("sourcePage.inPlaceEdit.conflictDoesJoin")}
            {t(does)}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 pl-6">
        <Button variant="secondary" data-conflict-reload="" onClick={onReload}>
          <RefreshCw aria-hidden="true" />
          {t("sourcePage.inPlaceEdit.reload")}
        </Button>
        {kind === "text" ? (
          <Button variant="secondary" data-conflict-copy="" onClick={onCopy}>
            <Copy aria-hidden="true" />
            {t(copied ? "sourcePage.inPlaceEdit.copied" : "sourcePage.inPlaceEdit.copy")}
          </Button>
        ) : null}
        <Button variant="danger-outline" data-conflict-discard="" onClick={onDiscard}>
          {t("sourcePage.inPlaceEdit.discard")}
        </Button>
      </div>
    </div>
  );
}
