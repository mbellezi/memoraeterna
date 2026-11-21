import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Copy, Info, Lock, PencilLine, RefreshCw } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { SourceDetail } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { MarkdownEditor } from "../../../components/reading/MarkdownEditor";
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
import { changedFields, isSubmitKey } from "./import-model";
import { ImportFooter, ImportPageFrame, MetaLine, PageGrid, SectionLabel } from "./page-parts";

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
  initialChanges
}: SourceEditFormProps) {
  const [source, setSource] = useState(opened);
  const initial = useMemo(() => startValues(source), [source]);
  const originalContent = source.documents[0]?.canonicalMarkdown ?? "";
  const [values, setValues] = useState<FormValues>(() => ({ ...initial, ...initialChanges }));
  const [content, setContent] = useState(originalContent);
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
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const [copied, setCopied] = useState(false);
  const fields = detailFields(source.type);
  const order = ["title", ...fields.map((field) => field.name)];
  const changed = changedFields(initial, values, order);
  const contentChanged = content !== originalContent;
  const dirty = changed.length > 0 || contentChanged;
  const readOnly = block === "processing" || saving;
  const coverAssetId =
    isRecord(descriptorRecord.cover) && typeof descriptorRecord.cover.assetId === "string"
      ? descriptorRecord.cover.assetId
      : null;
  const descriptor = useMemo(
    () => buildDescriptor(source.type, values, coverAssetId, { ...provenance, ...touched }),
    [source.type, values, coverAssetId, provenance, touched]
  );
  const titleMissing = !values.title?.trim();
  const canSave = dirty && !block && !saving && descriptor.success && !titleMissing;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const set = (name: string, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setTouched((current) => ({ ...current, [name]: { source: "manual" } }));
  };

  async function save() {
    if (!canSave || !descriptor.success) return;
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
      setSource(fresh);
      if (!keep) {
        setValues(startValues(fresh));
        setContent(fresh.documents[0]?.canonicalMarkdown ?? "");
        setTouched({});
      }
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
    block === "conflict"
      ? t("import.edit.conflictChoose")
      : failure
        ? t(failure)
        : titleMissing
          ? t("import.edit.titleRequired")
          : null;

  return (
    <ImportPageFrame
      surface="import-edit"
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
              block === "processing" ? null : dirty ? (
                <span className="inline-flex items-center gap-2">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
                  {t(changedNames.length === 1 ? "import.edit.unsavedOne" : "import.edit.unsaved", {
                    values: {
                      count: changedNames.length,
                      fields: changedNames.join(t("import.edit.listJoin"))
                    }
                  })}
                </span>
              ) : (
                t("import.edit.noChanges")
              )
            }
            actions={
              block === "processing" ? (
                <Button variant="secondary" onClick={onCancel}>
                  {t("shell.actions.close")}
                </Button>
              ) : (
                <>
                  {onCancel ? (
                    <Button variant="secondary" disabled={saving} onClick={onCancel}>
                      {t("shell.actions.cancel")}
                      <Kbd>Esc</Kbd>
                    </Button>
                  ) : null}
                  <Button variant="primary" disabled={!canSave} onClick={() => void save()}>
                    {t(saving ? "import.edit.saving" : "import.edit.save")}
                    <Kbd tone="on-solid">⌘↵</Kbd>
                  </Button>
                </>
              )
            }
          />
        </>
      }
    >
      <div
        onKeyDown={(event) => {
          if (isSubmitKey(event.nativeEvent)) {
            event.preventDefault();
            void save();
          } else if (event.key === "Escape" && onCancel && !event.defaultPrevented) {
            onCancel();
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
              <label htmlFor="edit-title" className="flex items-center gap-1.5">
                <SectionLabel>{t("import.metadataFields.title")}</SectionLabel>
                {changed.includes("title") ? (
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
                  "-mt-1 w-full min-w-0 border-0 border-b border-border-strong bg-transparent pb-1.5 font-reading text-2xl font-semibold leading-snug text-foreground",
                  "outline-none focus-visible:border-accent read-only:border-border"
                )}
              />
              <MetaLine>
                <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong px-3 text-sm text-foreground [&>svg]:size-3.5">
                  <PencilLine aria-hidden="true" />
                  {t(`import.sourceTypes.${source.type}` as MessageKey)}
                  <Lock aria-label={t("import.edit.kindLocked")} />
                </span>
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
              <div className={cn("mt-4 grid gap-2", readOnly && "pointer-events-none")}>
                <MarkdownEditor
                  id="edit-content"
                  t={t}
                  label={t("import.edit.content")}
                  value={content}
                  onChange={readOnly ? () => undefined : setContent}
                  minHeightClass="min-h-96"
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
                changed={new Set(changed)}
                disabled={readOnly}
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
