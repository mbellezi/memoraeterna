import { useCallback, useEffect, useRef, useState } from "react";
import type { SourceItemType } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type {
  DuplicateCandidate,
  DuplicatePolicy,
  FileImportProgress,
  FileMetadataExtractionResult,
  FileStructurePreview,
  IngestionResult
} from "../../../../shared/ipc";
import { watchImportProgress } from "../../../lib/bus-followers";
import { useWriterRouteReady } from "../../../lib/writer-route";
import { descriptorFromFile } from "../../add/add-descriptor";
import { modeCopy } from "../../add/add-model";
import { Composer, type ComposerDraft } from "./Composer";
import { ConfirmStep } from "./ConfirmStep";
import {
  buildDescriptor,
  errorMessageKey,
  isContainerType,
  suggestedFileType
} from "./descriptor-values";
import { FileReadError, FileReading } from "./FileReading";
import { useImportOptions } from "./import-options";
import { readErrorOf, type ReadError } from "./import-model";
import { ImportStart, type StartOrigin } from "./ImportStart";
import { MoreOptions } from "./MoreOptions";
import { SideSheet } from "./page-parts";
import { StructureEditor } from "./StructureEditor";
import { toCandidate, type Division } from "./structure-model";

/** What a save says to the host that lands on the source. */
export function savedStatus(result: Pick<IngestionResult, "duplicate" | "jobId">): MessageKey {
  return result.duplicate
    ? "import.status.duplicateHandled"
    : result.jobId
      ? "import.status.queued"
      : "import.status.saved";
}

/** Outcome of confirming a structure: queued when any part started a job. */
export function confirmedStatus(
  queued: ReadonlyArray<{ jobId?: string | null | undefined }>
): MessageKey {
  return queued.some((item) => item.jobId)
    ? "import.status.queuedChildren"
    : "import.status.savedChildren";
}

type Phase =
  | { name: "start" }
  | { name: "reading"; progress: FileImportProgress | null }
  | { name: "readError"; reason: ReadError }
  | { name: "fileDetails"; file: FileMetadataExtractionResult }
  | {
      name: "structure";
      structure: FileStructurePreview;
      draft: ComposerDraft;
      /** A file's preview (imported on confirm) or a stored structure (confirmed by id). */
      origin:
        | { kind: "file"; file: FileMetadataExtractionResult }
        | { kind: "stored"; structureId: string; rootId: string };
    }
  | { name: "compose" }
  | { name: "confirm"; draft: ComposerDraft };

export interface ImportPanelNextProps {
  t: Translator;
  /** Embedded in a view that stays mounted while hidden: a hidden import asks for nothing. */
  active?: boolean;
  metadataEnrichmentEnabled: boolean;
  /**
   * Opens the composer on this kind instead of the start page (T236 wires it from Add's "Colar
   * link" and "Escrever uma nota", ⌘⇧N and Cmd-K, D46).
   */
  initialKind?: SourceItemType;
  onSaved: (sourceItemId: string, status?: MessageKey) => void;
  onCancel?: () => void;
  /** Whether leaving now would lose what was entered (the host's leave guard reads it). */
  onDirtyChange?: (dirty: boolean) => void;
  onOpenSettings?: () => void;
  /** Tests and the screens tool render dialogs in place. */
  portal?: boolean;
  /**
   * The panel's own state for its frame: a chosen file with nothing to read is empty, one that
   * could not be read is an error (both retryable with "Escolher outro arquivo…").
   */
  onReadState?: (state: "ready" | "empty" | "error") => void;
  /** Screens only: start by choosing a file, as ⌘N would. */
  autoChooseFile?: boolean;
}

/**
 * The rebuilt import (D20, T202): a file import that starts on the choice with "Mais opções"
 * behind it, the structure editor, the catalogue with its cover, manual entry and container
 * sources, all on the design system. It never edits a source (that is `SourceEditForm`). The host
 * (T208 swaps the panel and the first run to it) keeps its leave guard: this panel reports
 * whether it is dirty and never asks after a save.
 */
export function ImportPanelNext({
  t,
  active = true,
  metadataEnrichmentEnabled,
  initialKind,
  onSaved,
  onCancel,
  onDirtyChange,
  onOpenSettings,
  portal = true,
  onReadState,
  autoChooseFile = false
}: ImportPanelNextProps) {
  const writerRouteReady = useWriterRouteReady(active);
  const {
    options,
    plan: modePlan,
    chooseMode,
    setReviewStructure
  } = useImportOptions(writerRouteReady);
  const [customPlan, setCustomPlan] =
    useState<Parameters<typeof MoreOptions>[0]["customPlan"]>(null);
  const plan = customPlan ?? modePlan;
  const readiness =
    writerRouteReady === null
      ? ({ status: "loading" } as const)
      : ({ status: "ready", writer: writerRouteReady } as const);
  const modeName = customPlan
    ? t("import.options.customPlanName")
    : t(modeCopy(options.mode, readiness).name);

  const [phase, setPhase] = useState<Phase>(initialKind ? { name: "compose" } : { name: "start" });
  const [composeKind, setComposeKind] = useState<{
    kind: SourceItemType;
    focus: "text" | "link" | "catalogue";
  } | null>(
    initialKind
      ? {
          kind: initialKind,
          focus: initialKind === "WebArticle" || initialKind === "Video" ? "link" : "text"
        }
      : null
  );
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const [composerDirty, setComposerDirty] = useState(false);
  const [duplicate, setDuplicate] = useState<DuplicateCandidate | null>(null);
  const [checking, setChecking] = useState(false);
  const [policy, setPolicy] = useState<DuplicatePolicy>("version");
  const reviewRequested = useRef(false);
  const [reviewPressed, setReviewPressed] = useState(false);
  const runId = useRef<string | null>(null);

  useEffect(
    () =>
      watchImportProgress(
        () => window.app,
        active,
        () => runId.current,
        (event) =>
          setPhase((current) =>
            current.name === "reading"
              ? {
                  name: "reading",
                  progress: {
                    requestId: runId.current ?? "",
                    stage: event.stage ?? current.progress?.stage ?? "inspecting_file",
                    progress: event.fraction,
                    ...(event.completedPages === undefined
                      ? {}
                      : { completedPages: event.completedPages }),
                    ...(event.totalPages === undefined ? {} : { totalPages: event.totalPages })
                  }
                }
              : current
          )
      ),
    [active]
  );

  const dirty =
    phase.name === "fileDetails" ||
    phase.name === "structure" ||
    phase.name === "confirm" ||
    phase.name === "reading" ||
    (composeKind !== null && composerDirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const readState =
    phase.name === "readError" ? (phase.reason === "noText" ? "empty" : "error") : "ready";
  useEffect(() => {
    onReadState?.(readState);
  }, [readState, onReadState]);
  useEffect(() => {
    if (autoChooseFile) void chooseFile();
    // Once, where the screen starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saved = useCallback(
    (sourceItemId: string, status?: MessageKey) => {
      onDirtyChange?.(false);
      onSaved(sourceItemId, status);
    },
    [onDirtyChange, onSaved]
  );

  async function chooseFile() {
    const requestId = window.crypto.randomUUID();
    runId.current = requestId;
    reviewRequested.current = options.reviewStructure;
    setReviewPressed(options.reviewStructure);
    setFailure(null);
    setPhase({ name: "reading", progress: { requestId, stage: "selecting_file", progress: 0.01 } });
    let file: FileMetadataExtractionResult | null;
    try {
      file = await window.app.ingestion.extractFileMetadata({
        sourceType: "GenericDocument",
        requestId
      });
    } catch (error) {
      runId.current = null;
      setPhase({ name: "readError", reason: readErrorOf(error) });
      return;
    }
    runId.current = null;
    if (!file) {
      setPhase({ name: "start" });
      return;
    }
    if (reviewRequested.current) {
      setPhase({ name: "fileDetails", file });
      return;
    }
    // The default path (D20): the import starts on the choice and does not stop.
    try {
      const result = await window.app.ingestion.importFile({
        fileToken: file.fileToken,
        descriptor: descriptorFromFile(file),
        duplicatePolicy: "ignore",
        processingPlan: plan
      });
      if (result) saved(result.sourceItemId, savedStatus(result));
      else setPhase({ name: "start" });
    } catch (error) {
      setPhase({ name: "readError", reason: readErrorOf(error) });
    }
  }

  function openComposer(origin: StartOrigin) {
    setComposeKind(
      origin === "note"
        ? { kind: "PersonalNote", focus: "text" }
        : origin === "link"
          ? { kind: "WebArticle", focus: "link" }
          : { kind: "Book", focus: "catalogue" }
    );
    setPhase({ name: "compose" });
  }

  async function continueFile(file: FileMetadataExtractionResult, draft: ComposerDraft) {
    if (!isContainerType(draft.kind)) {
      void toConfirm(draft, file);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const structure = await window.app.ingestion.previewFileStructure({
        fileToken: file.fileToken,
        sourceType: draft.kind
      });
      if (structure.divisions.length === 0) {
        // Nothing to divide: the file goes in as one document, after the confirmation.
        void toConfirm(draft, file);
        return;
      }
      setPhase({ name: "structure", structure, draft, origin: { kind: "file", file } });
    } catch (error) {
      setFailure(errorMessageKey(error));
    } finally {
      setBusy(false);
    }
  }

  const fileOfConfirm = useRef<FileMetadataExtractionResult | null>(null);
  async function toConfirm(draft: ComposerDraft, file: FileMetadataExtractionResult | null = null) {
    const descriptor = buildDescriptor(
      draft.kind,
      draft.values,
      draft.coverAssetId,
      draft.provenance
    );
    if (!descriptor.success) {
      setFailure("errors.common.validationFailed");
      return;
    }
    fileOfConfirm.current = file;
    setFailure(null);
    setDuplicate(null);
    setPolicy("version");
    setChecking(true);
    setPhase({ name: "confirm", draft });
    try {
      setDuplicate(
        await window.app.ingestion.findDuplicate({
          descriptor: descriptor.data,
          ...(file ? { fileToken: file.fileToken } : { content: draft.content })
        })
      );
    } catch {
      setDuplicate(null);
    } finally {
      setChecking(false);
    }
  }

  async function save(draft: ComposerDraft) {
    const descriptor = buildDescriptor(
      draft.kind,
      draft.values,
      draft.coverAssetId,
      draft.provenance
    );
    if (!descriptor.success) return;
    const duplicatePolicy: DuplicatePolicy = duplicate ? policy : "version";
    const file = fileOfConfirm.current;
    setBusy(true);
    setFailure(null);
    try {
      const result = file
        ? await window.app.ingestion.importFile({
            fileToken: file.fileToken,
            descriptor: descriptor.data,
            duplicatePolicy,
            processingPlan: plan
          })
        : isContainerType(draft.kind) && !draft.content.trim()
          ? await window.app.ingestion.createContainerSource({
              descriptor: descriptor.data,
              duplicatePolicy
            })
          : await window.app.ingestion.createManual({
              descriptor: descriptor.data,
              content: draft.content,
              duplicatePolicy,
              processingPlan: plan
            });
      if (!result) {
        setPhase({ name: "start" });
        return;
      }
      if (result.requiresStructureReview && result.structureId) {
        const stored = await window.app.ingestion.getStructure(result.structureId);
        if (!stored) throw new Error("errors.common.unknown");
        setPhase({
          name: "structure",
          structure: { ...stored, divisions: stored.divisions.map(toCandidate) },
          draft,
          origin: { kind: "stored", structureId: result.structureId, rootId: result.sourceItemId }
        });
        return;
      }
      saved(result.sourceItemId, savedStatus(result));
    } catch (error) {
      setFailure(errorMessageKey(error));
    } finally {
      setBusy(false);
    }
  }

  async function importStructure(
    current: Extract<Phase, { name: "structure" }>,
    divisions: Division[]
  ) {
    setBusy(true);
    setFailure(null);
    try {
      let structureId: string;
      let rootId: string;
      if (current.origin.kind === "stored") {
        structureId = current.origin.structureId;
        rootId = current.origin.rootId;
      } else {
        const descriptor = buildDescriptor(
          current.draft.kind,
          current.draft.values,
          current.draft.coverAssetId,
          current.draft.provenance
        );
        if (!descriptor.success) throw new Error("errors.common.validationFailed");
        const result = await window.app.ingestion.importFile({
          fileToken: current.origin.file.fileToken,
          descriptor: descriptor.data,
          duplicatePolicy: "ignore",
          processingPlan: plan
        });
        if (!result) {
          setPhase({ name: "start" });
          return;
        }
        if (!result.requiresStructureReview || !result.structureId) {
          saved(result.sourceItemId, savedStatus(result));
          return;
        }
        structureId = result.structureId;
        rootId = result.sourceItemId;
      }
      const confirmed = await window.app.ingestion.confirmStructure({
        structureId,
        divisions,
        plan
      });
      saved(rootId, confirmedStatus(confirmed.queued));
    } catch (error) {
      setFailure(errorMessageKey(error));
    } finally {
      setBusy(false);
    }
  }

  const optionsSheet = optionsOpen ? (
    <SideSheet
      t={t}
      title={t("import.options.title")}
      labelledBy="import-options"
      onClose={() => setOptionsOpen(false)}
    >
      <MoreOptions
        t={t}
        mode={options.mode}
        writerRouteReady={writerRouteReady}
        onMode={chooseMode}
        reviewStructure={options.reviewStructure}
        onReviewStructure={setReviewStructure}
        customPlan={customPlan}
        onCustomPlan={setCustomPlan}
        portal={portal}
      />
    </SideSheet>
  ) : null;

  const composer = composeKind ? (
    <div className={phase.name === "compose" ? "contents" : "hidden"}>
      <Composer
        t={t}
        initialKind={composeKind.kind}
        initialFocus={composeKind.focus}
        enrichmentEnabled={metadataEnrichmentEnabled}
        modeName={modeName}
        busy={busy}
        failure={phase.name === "compose" ? failure : null}
        onContinue={(draft) => void toConfirm(draft)}
        onCancel={() => {
          if (initialKind) onCancel?.();
          else {
            setComposeKind(null);
            setPhase({ name: "start" });
          }
        }}
        onDirtyChange={setComposerDirty}
        {...(onOpenSettings ? { onOpenSettings } : {})}
      />
    </div>
  ) : null;

  switch (phase.name) {
    case "start":
      return (
        <ImportStart
          t={t}
          modeName={modeName}
          optionsDetail={t("import.flow.optionsDetail", { values: { mode: modeName } })}
          optionsOpen={optionsOpen}
          onToggleOptions={() => setOptionsOpen(!optionsOpen)}
          onChooseFile={() => void chooseFile()}
          onOrigin={openComposer}
          {...(onCancel ? { onCancel } : {})}
          sheet={optionsSheet}
        />
      );
    case "reading":
      return (
        <FileReading
          t={t}
          progress={phase.progress}
          modeName={modeName}
          reviewRequested={reviewPressed}
          onReview={() => {
            reviewRequested.current = !reviewRequested.current;
            setReviewPressed(reviewRequested.current);
          }}
        />
      );
    case "readError":
      return (
        <FileReadError
          t={t}
          reason={phase.reason}
          fileName={null}
          onChooseAgain={() => void chooseFile()}
          {...(onCancel ? { onClose: onCancel } : {})}
        />
      );
    case "fileDetails":
      return (
        <Composer
          t={t}
          file={phase.file}
          initialKind={suggestedFileType(phase.file)}
          enrichmentEnabled={metadataEnrichmentEnabled}
          modeName={modeName}
          busy={busy}
          failure={failure}
          continueLabel={t("import.flow.continue")}
          onContinue={(draft) => void continueFile(phase.file, draft)}
          onCancel={() => setPhase({ name: "start" })}
          {...(onOpenSettings ? { onOpenSettings } : {})}
        />
      );
    case "structure":
      return (
        <StructureEditor
          t={t}
          structure={phase.structure}
          sourceTitle={phase.draft.values.title ?? ""}
          {...(phase.origin.kind === "file" ? { fileName: phase.origin.file.fileName } : {})}
          modeName={modeName}
          busy={busy}
          failure={failure ? t(failure) : null}
          onImport={(divisions) => void importStructure(phase, divisions)}
          {...(phase.origin.kind === "file"
            ? {
                onBack: () =>
                  setPhase({
                    name: "fileDetails",
                    file: (phase.origin as { kind: "file"; file: FileMetadataExtractionResult })
                      .file
                  })
              }
            : {})}
        />
      );
    case "confirm": {
      const descriptor = buildDescriptor(
        phase.draft.kind,
        phase.draft.values,
        phase.draft.coverAssetId,
        phase.draft.provenance
      );
      const text = phase.draft.content.trim();
      return (
        <>
          {composer}
          {descriptor.success ? (
            <ConfirmStep
              t={t}
              descriptor={descriptor.data}
              words={text ? text.split(/\s+/).length : 0}
              duplicate={duplicate}
              checking={checking}
              policy={policy}
              onPolicy={setPolicy}
              modeName={modeName}
              busy={busy}
              failure={failure ? t(failure) : null}
              onBack={() => {
                setFailure(null);
                if (fileOfConfirm.current)
                  setPhase({ name: "fileDetails", file: fileOfConfirm.current });
                else setPhase({ name: "compose" });
              }}
              onSave={() => void save(phase.draft)}
            />
          ) : null}
        </>
      );
    }
    case "compose":
      return composer;
  }
}
