import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Clock, Copy, Info, Lock, Network, RefreshCw } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { SourceDetail } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Kbd } from "../../../components/ui/kbd";
import {
  buildDescriptor,
  draftToValues,
  errorMessageKey,
  expandProvenance,
  isRecord,
  preserveDescriptorDetails,
  type FieldProvenance,
  type FormValues
} from "./descriptor-values";
import { FieldGrid } from "./FieldGrid";
import { detailFields, fieldLabelKey } from "./field-registry";
import { changedFields } from "./import-model";
import { PasteStatus, pasteOtherForm } from "./composer/PasteStatus";
import type { PasteReport } from "./composer/use-editor-keys";
import { ImportTextEditor, type ImportTextEditorHandle } from "./ImportTextEditor";
import { LockedKindChip } from "./KindChip";
import {
  FooterPrimary,
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageGrid,
  PlaceLine,
  SectionLabel
} from "./page-parts";

/**
 * "Editar fonte" (D20, D47; frames 9a-9d): one form with the Source page's anatomy, built from the
 * field registry so the same form mounts here at `import?source=` and, from T241, in place on the
 * Source page. Its names are fixed: the field "Título", the button "Salvar alterações", and no
 * step after the form (no step 4). The kind is locked; the dots mark each changed field and the
 * footer counts the same fields. A save that meets a newer version stops with three exits; a
 * source whose notes are being made is read-only until they finish.
 */

export type EditBlock = "conflict" | "processing" | null;

export interface SourceEditFormProps {
  t: Translator;
  source: SourceDetail;
  /** The save went through: the host shows the source (never asks to leave after a save). */
  onSaved: (sourceItemId: string) => void;
  onCancel?: () => void;
  /** Whether leaving now would lose what was changed (the host's leave guard reads it). */
  onDirtyChange?: (dirty: boolean) => void;
  /** A screen or a test starts the form blocked, as a save would have left it. */
  initialBlock?: EditBlock;
  /** A screen or a test starts with these values changed (the frames' "2 alterações"). */
  initialChanges?: FormValues;
  /** Tests and the screens tool render the leave question in place. */
  portal?: boolean;
}

function startValues(source: SourceDetail): FormValues {
  const descriptor = isRecord(source.metadata.descriptor) ? source.metadata.descriptor : {};
  return {
    language: "und",
    ...draftToValues(descriptor),
    title: source.title,
    ...(source.parentSourceItemId ? { parentSourceItemId: source.parentSourceItemId } : {})
  };
}

/**
 * "Recarregar e manter minhas alterações" (spec, the form's conflict): the newer version is the
 * base, and only what the person changed goes back over it; the text stays theirs only when they
 * changed it. `textOverNewer` says when both sides changed the text, so the page can say the
 * person's text will replace the newer one.
 */
export function rebaseOnReload(input: {
  base: FormValues;
  values: FormValues;
  order: readonly string[];
  content: string;
  baseContent: string;
  fresh: FormValues;
  freshContent: string;
}): { values: FormValues; content: string; textOverNewer: boolean } {
  const mine = changedFields(input.base, input.values, input.order);
  const textChanged = input.content !== input.baseContent;
  return {
    values: {
      ...input.fresh,
      ...Object.fromEntries(mine.map((key) => [key, input.values[key] ?? ""]))
    },
    content: textChanged ? input.content : input.freshContent,
    textOverNewer: textChanged && input.freshContent !== input.baseContent
  };
}

const formatDate = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(iso)
  );

export function SourceEditForm({
  t,
  source: opened,
  onSaved,
  onCancel,
  onDirtyChange,
  initialBlock = null,
  initialChanges,
  portal = true
}: SourceEditFormProps) {
  const [source, setSource] = useState(opened);
  const initial = useMemo(() => startValues(source), [source]);
  const originalContent = source.documents[0]?.canonicalMarkdown ?? "";
  const [values, setValues] = useState<FormValues>(() => ({ ...initial, ...initialChanges }));
  const [content, setContent] = useState(originalContent);
  /** The editor's paste conversion (D46 "Editing an existing source"): its line and its way back. */
  const editor = useRef<ImportTextEditorHandle>(null);
  const [pasted, setPasted] = useState<
    { kind: "report"; report: PasteReport } | { kind: "said"; key: MessageKey } | null
  >(null);
  const descriptorRecord = useMemo(
    () => (isRecord(source.metadata.descriptor) ? source.metadata.descriptor : {}),
    [source]
  );
  const provenance = useMemo<FieldProvenance>(
    () =>
      expandProvenance(
        (isRecord(descriptorRecord.provenance)
          ? descriptorRecord.provenance
          : {}) as FieldProvenance
      ),
    [descriptorRecord]
  );
  const [touched, setTouched] = useState<FieldProvenance>({});
  const [block, setBlock] = useState<EditBlock>(initialBlock);
  const [saving, setSaving] = useState(false);
  /** A save under way: a second one asked for in the same moment (a click and ⌘↵) does nothing. */
  const savingNow = useRef(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [textOverNewer, setTextOverNewer] = useState(false);
  const [place, setPlace] = useState<string[]>([]);
  const [leaving, setLeaving] = useState(false);
  const fields = detailFields(source.type);
  const order = ["title", ...fields.map((field) => field.name)];
  const changed = changedFields(initial, values, order);
  const contentChanged = content !== originalContent;
  const dirty = changed.length > 0 || contentChanged;
  const locked = block === "processing";
  const readOnly = locked || saving;
  const coverAssetId =
    isRecord(descriptorRecord.cover) && typeof descriptorRecord.cover.assetId === "string"
      ? descriptorRecord.cover.assetId
      : null;
  const descriptor = useMemo(
    () => buildDescriptor(source.type, values, coverAssetId, { ...provenance, ...touched }),
    [source.type, values, coverAssetId, provenance, touched]
  );
  const titleMissing = !values.title?.trim();
  // A source keeps text: clearing all of it is a field error with its reason, never a save that
  // main refuses with an unknown error.
  const textEmpty = contentChanged && !content.trim();
  const canSave = dirty && !block && !saving && descriptor.success && !titleMissing && !textEmpty;
  /**
   * Leaving with changes asks first (frame 9b), locked or not: a form a save left locked holds edits
   * that cannot be saved now, and leaving discards them. With none, or after a save, it just closes.
   */
  const leave = () => {
    if (!onCancel) return;
    if (dirty) setLeaving(true);
    else onCancel();
  };
  /** "Descartar e sair": the host's guard hears the form is clean first, so it does not ask again. */
  const discard = () => {
    onDirtyChange?.(false);
    onCancel?.();
  };
  const firstChanged = changed.find((name) => name !== "title");
  const showChanged = () => {
    const field = document.getElementById(`edit-${firstChanged}`);
    field?.scrollIntoView?.({ block: "center" });
    field?.focus();
  };

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  // The source's place in the tree (9a's place line), read once; a source not placed yet has none.
  useEffect(() => {
    let live = true;
    window.app.objects
      .locate({ address: `memora://source/${opened.id}` })
      .then((located) => {
        if (!live || !located) return;
        setPlace(
          located.primaryPath
            .filter((item) => item.kind === "topic" && item.title.trim())
            .map((item) => item.title)
        );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [opened.id]);

  const set = (name: string, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setTouched((current) => ({ ...current, [name]: { source: "manual" } }));
  };

  async function save() {
    if (!canSave || !descriptor.success || savingNow.current) return;
    savingNow.current = true;
    setSaving(true);
    setFailure(null);
    try {
      const result = await window.app.ingestion.editSource({
        sourceItemId: source.id,
        expectedUpdatedAt: source.updatedAt,
        descriptor: preserveDescriptorDetails(descriptor.data, descriptorRecord, values),
        ...(contentChanged
          ? { content: { documentId: source.documents[0]?.id ?? null, markdown: content } }
          : {})
      });
      onDirtyChange?.(false);
      onSaved(result.sourceItemId);
    } catch (error) {
      const key = errorMessageKey(error);
      if (key === "sourceWorkspace.conflict") setBlock("conflict");
      else if (key === "sourceWorkspace.processing") setBlock("processing");
      else setFailure(key);
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
  }

  /** "Recarregar e manter minhas alterações": the newer version is the base, the changes stay. */
  async function reloadKeeping(keep: boolean) {
    try {
      const fresh = await window.app.knowledge.getSourceDetail(source.id);
      if (!fresh) {
        setFailure("addFlow.importPanel.gone.title");
        return;
      }
      const freshContent = fresh.documents[0]?.canonicalMarkdown ?? "";
      if (keep) {
        const rebased = rebaseOnReload({
          base: initial,
          values,
          order,
          content,
          baseContent: originalContent,
          fresh: startValues(fresh),
          freshContent
        });
        setValues(rebased.values);
        setContent(rebased.content);
        setTextOverNewer(rebased.textOverNewer);
      } else {
        setValues(startValues(fresh));
        setContent(freshContent);
        setTouched({});
        setTextOverNewer(false);
      }
      setSource(fresh);
      setBlock(null);
    } catch {
      setFailure("errors.common.unknown");
    }
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
    } catch {
      setFailure("errors.common.unknown");
    }
  }

  const words = content.trim() ? content.trim().split(/\s+/).length : 0;
  const changedNames = [
    ...changed.map((name) => t(fieldLabelKey(name)).toLocaleLowerCase(t.locale)),
    ...(contentChanged ? [t("import.edit.contentWord")] : [])
  ];
  const statusLine =
    block === "conflict" ? (
      t("import.composer.conflictLine")
    ) : failure ? (
      t(failure)
    ) : titleMissing ? (
      t("import.edit.titleRequired")
    ) : textEmpty ? (
      t("import.edit.textEmpty")
    ) : textOverNewer && contentChanged ? (
      t("import.edit.textOverNewer")
    ) : pasted ? (
      pasted.kind === "report" ? (
        <PasteStatus
          t={t}
          report={pasted.report}
          onOtherForm={() => {
            const key = pasteOtherForm(editor.current, pasted.report);
            setPasted(key ? { kind: "said", key } : null);
          }}
        />
      ) : (
        t(pasted.key)
      )
    ) : null;

  const page = (
    <ImportPageFrame
      surface="import-edit"
      onSubmit={() => void save()}
      footer={
        <>
          {block === "conflict" ? (
            <ConflictBand
              t={t}
              updatedAt={formatDate(source.updatedAt, t.locale)}
              copied={copied}
              onReload={() => void reloadKeeping(true)}
              onCopy={() => void copyText()}
              onDiscard={() => void reloadKeeping(false)}
            />
          ) : null}
          <ImportFooter
            {...(statusLine ? { status: statusLine } : {})}
            note={
              locked ? (
                <span className="inline-flex items-center gap-2 [&>svg]:size-4 [&>svg]:shrink-0">
                  <Clock aria-hidden="true" />
                  {t("import.edit.lockedFooter")}
                </span>
              ) : dirty ? (
                <span className="inline-flex flex-wrap items-center gap-x-2">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
                  {t(changedNames.length === 1 ? "import.edit.unsavedOne" : "import.edit.unsaved", {
                    values: {
                      count: changedNames.length,
                      fields: changedNames.join(t("import.edit.listJoin"))
                    }
                  })}
                  {firstChanged ? (
                    // Below 62.5rem the details sit under the text: this reaches the changed field.
                    <Button
                      variant="link"
                      size="sm"
                      className="@min-[62.5rem]/import:hidden"
                      onClick={showChanged}
                    >
                      {t("import.edit.showChanged")}
                    </Button>
                  ) : null}
                </span>
              ) : (
                t("import.edit.noChanges")
              )
            }
            actions={
              <>
                {onCancel ? (
                  <Button variant="secondary" disabled={saving} onClick={leave}>
                    {t(locked ? "shell.actions.close" : "shell.actions.cancel")}
                    <Kbd>Esc</Kbd>
                  </Button>
                ) : null}
                <FooterPrimary disabled={!canSave} onClick={() => void save()}>
                  {t(saving ? "import.edit.saving" : "import.edit.save")}
                </FooterPrimary>
              </>
            }
          />
        </>
      }
    >
      <div
        onKeyDown={(event) => {
          if (event.key === "Escape" && onCancel && !event.defaultPrevented) {
            event.preventDefault();
            leave();
          }
        }}
      >
        {block === "processing" ? (
          <p
            role="status"
            className={cn(
              "m-0 mb-5 flex max-w-[37.5rem] items-start gap-2 rounded-lg border border-border",
              "bg-soft px-4 py-3 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-secondary-foreground"
            )}
          >
            <Lock aria-hidden="true" />
            <span>
              <strong className="font-semibold">{t("import.edit.lockedTitle")}</strong>{" "}
              {t("import.edit.lockedBody")}
            </span>
          </p>
        ) : null}
        <PageGrid
          main={
            <div className="grid gap-3">
              {place.length > 0 ? (
                <PlaceLine icon={<Network aria-hidden="true" />}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{place.join(" › ")}</span>
                </PlaceLine>
              ) : null}
              <label htmlFor="edit-title" className="-mb-1 flex items-center gap-1.5">
                <SectionLabel>{t("import.metadataFields.title")}</SectionLabel>
                {changed.includes("title") && !locked ? (
                  <span
                    aria-label={t("import.edit.changedField")}
                    className="size-1.5 rounded-full bg-accent"
                  />
                ) : null}
              </label>
              <input
                id="edit-title"
                value={values.title ?? ""}
                readOnly={readOnly}
                required
                aria-invalid={titleMissing || undefined}
                onChange={(event) => set("title", event.target.value)}
                className={cn(
                  // As the composer's title (D46): no rule at rest, the strong one on hover, the accent
                  // on focus, which then reads against the page (3:1) instead of a grey rule.
                  "-mt-1 w-full min-w-0 border-0 border-b border-transparent bg-transparent pb-1.5 font-reading text-2xl font-semibold leading-snug text-foreground",
                  "outline-none hover:border-border-strong focus-visible:border-accent read-only:border-transparent",
                  locked && "border-transparent read-only:border-transparent"
                )}
              />
              <MetaLine>
                <LockedKindChip t={t} kind={source.type} />
                <span className="tabular-nums">
                  {t(words === 1 ? "import.edit.wordsOne" : "import.edit.words", {
                    values: { count: words }
                  })}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t("import.edit.updated", {
                    values: { date: formatDate(source.updatedAt, t.locale) }
                  })}
                </span>
              </MetaLine>
              <div className="mt-4">
                <ImportTextEditor
                  id="edit-content"
                  t={t}
                  label={t("import.edit.content")}
                  showLabel
                  value={content}
                  readOnly={readOnly}
                  locked={locked}
                  onChange={setContent}
                  convertPaste
                  handle={editor}
                  onPasted={(report) => setPasted({ kind: "report", report })}
                />
              </div>
            </div>
          }
          margin={
            <div className="grid gap-4">
              <SectionLabel>{t("import.form.details")}</SectionLabel>
              <FieldGrid
                t={t}
                idPrefix="edit"
                fields={fields}
                values={values}
                onChange={set}
                changed={new Set(locked ? [] : changed)}
                disabled={readOnly}
                locked={locked}
              />
              <p className="m-0 flex items-start gap-2 rounded-lg bg-soft px-3 py-2.5 text-sm text-secondary-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
                <Info aria-hidden="true" />
                {t("import.edit.saveNote")}
              </p>
            </div>
          }
        />
      </div>
    </ImportPageFrame>
  );
  // Outside the page's frame: no key pressed in the question ever reaches the page (⌘↵ saving the
  // edits the person chose to discard).
  const leaveDialog = (
    <ConfirmDialog
      t={t}
      open={leaving}
      onOpenChange={setLeaving}
      title={t("import.leave.title")}
      description={t(locked ? "import.leave.lockedBody" : "import.leave.editBody")}
      confirmLabel={t("import.leave.confirm")}
      danger
      portal={portal}
      onConfirm={() => {
        discard();
        return null;
      }}
    />
  );
  return (
    <>
      {page}
      {leaveDialog}
    </>
  );
}

/** The conflict's band (9c): warning tone, nothing lost, three exits; the primary waits for one. */
function ConflictBand({
  t,
  updatedAt,
  copied,
  onReload,
  onCopy,
  onDiscard
}: {
  t: Translator;
  updatedAt: string;
  copied: boolean;
  onReload: () => void;
  onCopy: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      role="alert"
      className="grid shrink-0 gap-2.5 border-t-2 border-warning bg-warning-soft px-(--top-pl) py-3"
    >
      <p className="m-0 flex items-start gap-2 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning">
        <AlertTriangle aria-hidden="true" />
        <span>
          <strong className="font-semibold">{t("import.edit.conflictTitle")}</strong>{" "}
          {t("import.edit.conflictBody", { values: { time: updatedAt } })}
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onReload}>
          <RefreshCw aria-hidden="true" />
          {t("import.edit.conflictReload")}
        </Button>
        <Button variant="secondary" onClick={onCopy}>
          <Copy aria-hidden="true" />
          {t(copied ? "import.edit.conflictCopied" : "import.edit.conflictCopy")}
        </Button>
        <Button variant="danger-outline" onClick={onDiscard}>
          {t("import.edit.conflictDiscard")}
        </Button>
      </div>
    </div>
  );
}
