import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from "react";
import { notesLaterPlan, type SourceItemType } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type {
  ChapterReview,
  DuplicateCandidate,
  DuplicatePolicy,
  FileImportProgress,
  FileMetadataExtractionResult,
  FileStructurePreview,
  IngestionResult
} from "../../../../shared/ipc";
import {
  chunksOfText,
  importChunkBasis,
  planUsesWriter,
  type ChunkBasis
} from "../../../components/onboarding/import-estimate";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { watchImportProgress } from "../../../lib/bus-followers";
import { useWriterRoute } from "../../../lib/writer-route";
import { descriptorFromFile } from "../../add/add-descriptor";
import { modeCopy } from "../../add/add-model";
import { markContainerLanding } from "../../add/container-landing";
import { AddFlowContext } from "../../add/use-add-flow";
import { chapterReviewHandoff, type ChapterReviewRequest } from "./chapter-review-handoff";
import { Composer, draftOfFile, type ComposerDraft } from "./Composer";
import { fieldIn, scopedId, useComposerScope } from "./composer/composer-ids";
import { entryFocusOf } from "./composer/composer-model";
import type { ComposerNotice, PartPanel, SaveIntent, SaveOutcome } from "./composer/composer-save";
import { composerSession, panelIdOf } from "./composer/composer-session";
import {
  isManualDraftKey,
  manualDraftKeyOf,
  newManualDraftKey,
  readDraft,
  removeDraft,
  type ComposerDraftValue
} from "./composer/draft-store";
import { ModeChip } from "./composer/ModeChip";
import { languageOffered } from "./composer/part-context";
import { nextPartSlot } from "./composer/part-rules";
import { savedKeys, savedRunningKeys } from "./composer/PartFields";
import { declineLanguage, languageDeclined, rememberContainer } from "./composer/recents";
import { ConfirmStep } from "./ConfirmStep";
import {
  buildDescriptor,
  errorMessageKey,
  isContainerType,
  suggestedFileType
} from "./descriptor-values";
import { FileImportFailed, FileReadError, FileReading } from "./FileReading";
import { ImportEstimate } from "./ImportEstimate";
import { useImportOptions, useSettledPlan } from "./import-options";
import { readErrorOf, type ReadError } from "./import-model";
import { ImportStart, type StartOrigin } from "./ImportStart";
import { MoreOptions } from "./MoreOptions";
import { SideSheet } from "./page-parts";
import { useRecentImports } from "./RecentImports";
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

type StructureOrigin =
  | { kind: "file"; file: FileMetadataExtractionResult }
  | {
      kind: "stored";
      structureId: string;
      rootId: string;
      /** The person kept it for later ("Continuar depois"): it holds their edits, not the detector's. */
      current: boolean;
    };

type Phase =
  | { name: "start" }
  | {
      name: "reading";
      progress: FileImportProgress | null;
      /** The file's metadata once read: the page names what it creates. */
      file?: FileMetadataExtractionResult;
      /** The import is under way: "Revisar estrutura" can no longer change what happens. */
      committed?: boolean;
    }
  | { name: "readError"; reason: ReadError }
  | {
      name: "importFailed";
      message: MessageKey;
      file: FileMetadataExtractionResult;
      /** What the Library holds for the file after the failure (main may have stored it). */
      stored: { id: string; title: string } | null;
      /** The import's last stage main reported before it failed; null when it reported none. */
      stage: FileImportProgress["stage"] | null;
    }
  | { name: "fileDetails"; file: FileMetadataExtractionResult; draft?: ComposerDraft }
  | {
      name: "structure";
      structure: FileStructurePreview;
      draft: ComposerDraft;
      /** A file's preview (imported on confirm) or a stored structure (confirmed by id). */
      origin: StructureOrigin;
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
  /** A row of "Adicionadas hoje e ontem" opens its source. */
  onOpenSource?: (sourceItemId: string) => void;
  /** Whether leaving now would lose what was entered (the host's leave guard reads it). */
  onDirtyChange?: (dirty: boolean) => void;
  onOpenSettings?: () => void;
  /** Opens Settings › IA (the cost line offers it when no writing model is ready). */
  onOpenAiSettings?: () => void;
  /** Opens a Settings entry by its address (the structure reading's reader, the instructions). */
  onOpenSetting?: (address: string) => void;
  /** Tests and the screens tool render dialogs in place. */
  portal?: boolean;
  /**
   * The panel's own state for its frame: a chosen file with nothing to read is empty, one that
   * could not be read is an error (both retryable with "Escolher outro arquivo…").
   */
  onReadState?: (state: "ready" | "empty" | "error") => void;
  /** Screens only: start by choosing a file, as ⌘N would. */
  autoChooseFile?: boolean;
  /**
   * A new part of a container (`import?parent=<id>`, D47): the composer opens on the part, filled
   * in from its book, keeps the container's draft and saves under it.
   */
  part?: PartPanel;
  /**
   * F7: the kept manual draft this panel continues (`import?draft=<value>`: `none` or its uuid); the
   * composer opens on what it holds.
   */
  draft?: string;
}

/**
 * The rebuilt import (D20, T202): a file import that starts on the choice with "Mais opções"
 * behind it, the structure editor, the catalogue with its cover, manual entry and container
 * sources, all on the design system. It never edits a source (the Source page does, D47). The host
 * (T208 swaps the panel and the first run to it) keeps its leave guard: this panel reports
 * whether it is dirty and never asks after a save.
 */
export function ImportPanelNext({
  t,
  active = true,
  metadataEnrichmentEnabled,
  initialKind: entryKind,
  onSaved,
  onCancel,
  onOpenSource,
  onDirtyChange,
  onOpenSettings,
  onOpenAiSettings,
  onOpenSetting,
  portal = true,
  onReadState,
  autoChooseFile = false,
  part,
  draft: draftParam
}: ImportPanelNextProps) {
  // F7: a kept manual draft, named by the address, opens on what it holds.
  const [opened] = useState(() => {
    const key = !part && draftParam ? manualDraftKeyOf(draftParam) : null;
    const value = key ? readDraft(key) : null;
    return key && value ? { key, value } : null;
  });
  // A part composer opens on its part's kind and keeps its container's draft (one per key, D47).
  const initialKind = part?.context.kind ?? entryKind ?? opened?.value.kind;
  // Each new manual source keeps a draft of its own (F7); a part composer keeps its container's.
  const [manualKey, setManualKey] = useState(() => opened?.key ?? newManualDraftKey());
  const draftKey = part?.context.container.id ?? manualKey;
  /** The open composer's hold on its draft: a confirmed leave stops it from writing again. */
  const draftControl = useRef<{ settle: () => void } | null>(null);
  const onDraftControl = useCallback((control: { settle: () => void } | null) => {
    draftControl.current = control;
  }, []);
  const { ready: writerRouteReady, modelId: writerModel } = useWriterRoute(active);
  const addFlow = useContext(AddFlowContext);
  const {
    options,
    plan: modePlan,
    chooseMode,
    setReviewStructure
  } = useImportOptions(writerRouteReady, addFlow);
  const [customPlan, setCustomPlan] =
    useState<Parameters<typeof MoreOptions>[0]["customPlan"]>(null);
  const plan = customPlan ?? modePlan;
  const readiness =
    writerRouteReady === null
      ? ({ status: "loading" } as const)
      : ({ status: "ready", writer: writerRouteReady } as const);
  // "Segundo cérebro" without a writing model ready only makes the source searchable (the writing
  // stages complete with nothing written), so the footers name what the import does.
  const doesWrite = !(readiness.status === "ready" && !readiness.writer);
  const modeName = customPlan
    ? t("import.options.customPlanName")
    : t(
        modeCopy(
          options.mode === "secondBrain" && !doesWrite ? "searchable" : options.mode,
          readiness
        ).name
      );

  const [phase, setPhase] = useState<Phase>(initialKind ? { name: "compose" } : { name: "start" });
  const [composeKind, setComposeKind] = useState<{
    kind: SourceItemType;
    focus: "text" | "link" | "catalogue";
  } | null>(
    initialKind
      ? {
          kind: initialKind,
          // A book, an issue or a paper opens on the container entry (D47, frame 7a; T242).
          focus:
            !part && isContainerType(initialKind)
              ? "catalogue"
              : initialKind === "WebArticle" || initialKind === "Video"
                ? "link"
                : "text"
        }
      : null
  );
  /** A new key remounts the composer empty (⌘⇧↵, a discarded draft, an entry's kind). */
  const [composerKey, setComposerKey] = useState(0);
  /** What the next composer's status line says about the previous one. */
  const [notice, setNotice] = useState<ComposerNotice | null>(null);
  /** The stored draft the composer opens with, whatever the entry (D46 "Draft"). */
  const [restore, setRestore] = useState<ComposerDraftValue | null>(() =>
    part ? readDraft(draftKey) : (opened?.value ?? null)
  );
  /** The duplicate the composer was last shown, named by "Mantida a fonte existente". */
  const lastCandidate = useRef<DuplicateCandidate | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsScope = useComposerScope();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const [composerDirty, setComposerDirty] = useState(false);
  const [structureEdited, setStructureEdited] = useState(false);
  const [duplicate, setDuplicate] = useState<DuplicateCandidate | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [policy, setPolicy] = useState<DuplicatePolicy>("version");
  const reviewRequested = useRef(false);
  const [reviewPressed, setReviewPressed] = useState(false);
  const runId = useRef<string | null>(null);
  const mounted = useRef(true);
  /** A save that came back: a retry re-reads what it made and never creates again. */
  const savedResult = useRef<IngestionResult | null>(null);
  const [savedSource, setSavedSource] = useState<IngestionResult | null>(null);
  const remember = (result: IngestionResult | null) => {
    savedResult.current = result;
    setSavedSource(result);
  };
  /** The newest duplicate check; an older answer that lands later is dropped. */
  const confirmToken = useRef(0);
  /** A discard waiting for "Descartar e sair" (the panel's own leave question, frame 9b). */
  const [leaveTo, setLeaveTo] = useState<{ run: () => void } | null>(null);
  /** The stage main last reported for the import under way (the failed page names it). */
  const importStage = useRef<FileImportProgress["stage"] | null>(null);
  /** Whether a read file's details were changed (its Cancel asks only then). */
  const [fileDirty, setFileDirty] = useState(false);
  const recents = useRecentImports(active && phase.name === "start");

  // The plan (a custom one included) as it is when a file is chosen (F10).
  const settledPlan = useSettledPlan(plan, writerRouteReady);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(
    () =>
      watchImportProgress(
        () => window.app,
        active,
        () => runId.current,
        (event) => {
          if (event.stage) importStage.current = event.stage;
          setPhase((current) =>
            current.name === "reading"
              ? {
                  ...current,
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
          );
        }
      ),
    [active]
  );

  // Reading is not dirty: the import already started on the choice and closing discards nothing
  // (it goes on, and the activity pill reports it). A stored structure is dirty only once edited:
  // its source exists. A file's details page is dirty once a field changed, as its own Cancel asks.
  // The composer is never dirty: its draft is kept, so closing it loses nothing (D46).
  const dirty =
    (phase.name === "fileDetails" && fileDirty) ||
    (phase.name === "structure" && (phase.origin.kind === "file" || structureEdited)) ||
    phase.name === "confirm";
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

  // Esc on the start page and on a read error closes the panel, as their footers print; a sheet
  // or a dialog that took the key first keeps it.
  const escapeCloses =
    (phase.name === "start" || phase.name === "readError" || phase.name === "importFailed") &&
    !optionsOpen;
  useEffect(() => {
    if (!active || !onCancel || !escapeCloses) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, onCancel, escapeCloses]);

  const saved = useCallback(
    (sourceItemId: string, status?: MessageKey) => {
      // A person who closed the panel is not pulled back to the source: the pill reports it.
      if (!mounted.current) return;
      onDirtyChange?.(false);
      onSaved(sourceItemId, status);
    },
    [onDirtyChange, onSaved]
  );

  async function chooseFile() {
    const requestId = window.crypto.randomUUID();
    runId.current = requestId;
    remember(null);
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
      if (mounted.current) setPhase({ name: "readError", reason: readErrorOf(error) });
      return;
    }
    runId.current = null;
    if (!file) {
      if (mounted.current) setPhase({ name: "start" });
      return;
    }
    if (reviewRequested.current) {
      if (mounted.current) setPhase({ name: "fileDetails", file });
      return;
    }
    // The default path (D20): the import starts on the choice and does not stop. From here the
    // review can no longer be asked for, and the page names what it creates.
    importStage.current = null;
    setPhase({
      name: "reading",
      progress: { requestId, stage: "storing_cover", progress: 1 },
      file,
      committed: true
    });
    // Except a long file with chapters: its review opens first, so the person says which chapters
    // the AI reads now. Nothing is created before that.
    if (await openChapterReview(file)) return;
    try {
      const processingPlan = await settledPlan();
      const result = await window.app.ingestion.importFile({
        fileToken: file.fileToken,
        descriptor: descriptorFromFile(file),
        duplicatePolicy: "ignore",
        processingPlan
      });
      if (result) saved(result.sourceItemId, savedStatus(result));
      else if (mounted.current) setPhase({ name: "start" });
    } catch (error) {
      // The file was read: a failure now is the import's, with its own words. Main may have
      // stored the source before it failed, so the Library is asked: the page then says either
      // where the source is or that nothing was made.
      const message = errorMessageKey(error);
      const stored = await window.app.ingestion
        .findDuplicate({ descriptor: descriptorFromFile(file), fileToken: file.fileToken })
        .catch(() => null);
      if (mounted.current)
        setPhase({
          name: "importFailed",
          message,
          file,
          stored: stored ? { id: stored.id, title: stored.title } : null,
          stage: importStage.current
        });
    }
  }

  /**
   * A quick add's question (the default path here, Adicionar's picker, a drop): does this file stop
   * at the structure review? Main answers (`ingestion.chapterReview`: a long text with chapters).
   * A file already in the Library, a "no" and a question that could not be asked all answer false:
   * the import goes on as it always did.
   */
  async function openChapterReview(
    file: FileMetadataExtractionResult,
    known?: NonNullable<ChapterReview>["sourceType"]
  ): Promise<boolean> {
    try {
      let sourceType = known;
      if (!sourceType) {
        const existing = await window.app.ingestion
          .findDuplicate({ descriptor: descriptorFromFile(file), fileToken: file.fileToken })
          .catch(() => null);
        if (existing) return false;
        sourceType = (await window.app.ingestion.chapterReview({ fileToken: file.fileToken }))
          ?.sourceType;
      }
      if (!sourceType) return false;
      const structure = await window.app.ingestion.previewFileStructure({
        fileToken: file.fileToken,
        sourceType
      });
      if (structure.divisions.length === 0) return false;
      if (!mounted.current) return true;
      remember(null);
      setFailure(null);
      setStructureEdited(false);
      setPhase({
        name: "structure",
        structure,
        draft: draftOfFile(file, sourceType),
        origin: { kind: "file", file }
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * "Tentar de novo" on a failed import whose source stayed in the Library: the source page's own
   * action (`ingestion.process`, the stages it lacks) on that source, never a second import of the
   * file. A failure again shows the same page with its new cause.
   */
  async function retryStored(failed: Extract<Phase, { name: "importFailed" }>) {
    if (!failed.stored || busy) return;
    const sourceItemId = failed.stored.id;
    setBusy(true);
    try {
      const plan = await settledPlan();
      const result = await window.app.ingestion.process({
        plan: { ...plan, targetSourceItemIds: [sourceItemId], scope: "source_only" },
        runKind: "missing_stages",
        trigger: "interactive_import"
      });
      saved(sourceItemId, confirmedStatus(result.queued));
    } catch (error) {
      if (mounted.current) setPhase({ ...failed, message: errorMessageKey(error), stage: null });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function openComposer(origin: StartOrigin) {
    remember(null);
    // A new manual source starts empty under a key of its own; kept drafts are listed (F7).
    setRestore(null);
    setNotice(null);
    setComposeKind(
      origin === "note"
        ? { kind: "PersonalNote", focus: "text" }
        : origin === "link"
          ? { kind: "WebArticle", focus: "link" }
          : { kind: "Book", focus: "catalogue" }
    );
    setPhase({ name: "compose" });
  }

  // D46 "One composer": an entry (Add, ⌘⇧N, Cmd-K) while this panel is open. The start page turns
  // into the composer on the entry's kind; an empty composer takes the kind; one holding text keeps
  // its kind and text and only takes the focus. A file under way keeps its page.
  const entryState = useRef({ phase, composeKind, composerDirty });
  /** Where this panel is, so an entry meant for another import panel never reaches it. */
  const anchor = useRef<HTMLSpanElement>(null);
  /** This panel's own box: its composer's fields are found in it, never in another panel's. */
  const scopeRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    entryState.current = { phase, composeKind, composerDirty };
  });
  // A part composer takes no entry: a no-parent entry never re-kinds a part (D47); an entry for
  // the same container only focuses its panel (`partEntryActions`).
  const isPart = Boolean(part);
  useEffect(() => {
    if (!active || isPart) return undefined;
    return composerSession.onEntry(
      (entry) => {
        const current = entryState.current;
        const focus = isContainerType(entry.kind) ? "catalogue" : entryFocusOf(entry.kind);
        if (current.phase.name === "start") {
          remember(null);
          setRestore(null);
          setNotice(null);
          setComposeKind({ kind: entry.kind, focus });
          setPhase({ name: "compose" });
        } else if (current.phase.name === "compose" && current.composeKind) {
          if (!current.composerDirty && current.composeKind.kind !== entry.kind) {
            setNotice(null);
            setRestore(null);
            setComposeKind({ kind: entry.kind, focus });
            setComposerKey((key) => key + 1);
          } else
            fieldIn(
              scopeRef.current,
              focus === "link" && !current.composerDirty ? "compose-url" : "compose-text"
            )?.focus();
        }
      },
      () => anchor.current
    );
  }, [active, isPart]);

  // A quick add (Adicionar's picker, Cmd-N, a drop) that met a long file with chapters hands it
  // here. The panel takes it only where nothing of the person's is open (the start page, a read
  // or import that failed); otherwise the quick add says the panel is busy. Should the review not
  // open after all, the file's details do: nothing is ever imported unasked from here.
  const takeChapterReview = useRef<(request: ChapterReviewRequest) => boolean>(() => false);
  useLayoutEffect(() => {
    takeChapterReview.current = (request) => {
      const at = entryState.current.phase.name;
      if (busy || (at !== "start" && at !== "readError" && at !== "importFailed")) return false;
      setPhase({
        name: "reading",
        progress: {
          requestId: window.crypto.randomUUID(),
          stage: "storing_cover",
          progress: 1
        },
        file: request.file,
        committed: true
      });
      void openChapterReview(request.file, request.sourceType).then((opened) => {
        if (!opened && mounted.current) setPhase({ name: "fileDetails", file: request.file });
      });
      return true;
    };
  });
  useEffect(() => {
    if (isPart) return undefined;
    return chapterReviewHandoff.onOffer((request) => takeChapterReview.current(request));
  }, [isPart]);

  /**
   * D46's direct save: the duplicate is looked up first (nothing is saved while one is found and
   * no choice was made), then the note is made. ⌘↵ lands on the source; ⌘⇧↵ stays with an empty
   * composer of the same kind and mode, and the status line says what was saved. A container that
   * holds a structure to review goes to its review.
   */
  async function saveDirect(
    draft: ComposerDraft,
    policy: DuplicatePolicy | null,
    intent: SaveIntent
  ): Promise<SaveOutcome> {
    const descriptor = descriptorOf(draft);
    if (!descriptor.success) return { status: "failed", message: "errors.common.validationFailed" };
    // The composer's panel, read while the focus is in it (the save may come back much later).
    const panelId = part ? panelIdOf(globalThis.document?.activeElement ?? null) : null;
    try {
      // A save that came back and then failed (its structure could not be read) is never made
      // twice: the retry reads what it made.
      const made = savedResult.current;
      if (policy === null && !made) {
        // A check that fails saves a new source, which never loses anything.
        const found = await window.app.ingestion
          .findDuplicate({ descriptor: descriptor.data, content: draft.content })
          .catch(() => null);
        if (found) {
          lastCandidate.current = found;
          return { status: "duplicate", candidate: found };
        }
      }
      const duplicatePolicy: DuplicatePolicy = policy ?? "version";
      const result =
        made ??
        (isContainerType(draft.kind) && !draft.content.trim()
          ? await window.app.ingestion.createContainerSource({
              descriptor: descriptor.data,
              duplicatePolicy
            })
          : await window.app.ingestion.createManual({
              descriptor: descriptor.data,
              content: draft.content,
              duplicatePolicy,
              processingPlan: await settledPlan()
            }));
      if (!result) return { status: "failed", message: "errors.common.unknown" };
      removeDraft(draftKey);
      const kept = duplicatePolicy === "ignore" && result.duplicate;
      if (!kept && !made)
        composerSession.saved({
          id: result.sourceItemId,
          title: descriptor.data.title,
          values: draft.values
        });
      if (part && !kept)
        return partSaved(part, result, draft, descriptor.data.title, intent, panelId);
      if (result.requiresStructureReview && result.structureId && !result.duplicate) {
        remember(result);
        await openStoredStructure(result, draft);
        return { status: "left" };
      }
      remember(null);
      if (intent === "open" || !mounted.current) {
        // A container made without text lands on its parts, "Escrever capítulo 1" focused (T242).
        if (isContainerType(draft.kind) && !draft.content.trim() && !result.duplicate)
          markContainerLanding(result.sourceItemId);
        saved(result.sourceItemId, savedStatus(result));
        return { status: "left" };
      }
      setNotice(
        kept
          ? {
              kind: "kept",
              id: result.sourceItemId,
              title: lastCandidate.current?.title ?? descriptor.data.title
            }
          : {
              kind: "saved",
              id: result.sourceItemId,
              title: descriptor.data.title,
              note: draft.kind === "PersonalNote" || draft.kind === "DailyNote"
            }
      );
      setRestore(null);
      setComposeKind({ kind: draft.kind, focus: "text" });
      setComposerKey((key) => key + 1);
      return { status: "saved" };
    } catch (error) {
      return { status: "failed", message: errorMessageKey(error) };
    }
  }

  /**
   * A part saved (D47): its container becomes the newest recent one, with the part that comes next.
   * ⌘↵ goes back to the container (the host lands, announces "Capítulo 8 salvo. Gerando notas." and
   * focuses the new row); ⌘⇧↵ "Salvar e escrever o próximo" stays, the parent kept and the number
   * advanced, and the status line says "Capítulo 8 salvo · Abrir".
   */
  function partSaved(
    current: PartPanel,
    result: IngestionResult,
    draft: ComposerDraft,
    title: string,
    intent: SaveIntent,
    panelId: string | null = null
  ): SaveOutcome {
    remember(null);
    const { context } = current;
    const number = context.numberField ? draft.values[context.numberField]?.trim() || null : null;
    const sibling = {
      id: result.sourceItemId,
      title,
      number,
      firstPage: draft.values.pageStart?.trim() || null
    };
    const next = nextPartSlot({
      kind: context.kind,
      siblings: [...context.siblings, sibling],
      plan: context.container.plan
    });
    rememberContainer({
      id: context.container.id,
      title: context.container.title,
      type: context.container.type,
      next: {
        ...(next.number ? { number: next.number } : {}),
        ...(next.plan ? { title: next.plan.title } : {})
      }
    });
    const values = { number: number ?? "", title };
    if (intent === "open" || !mounted.current) {
      // A run starts unless the mode stores only: the announcement says so (D47's two words).
      const running = Boolean(result.jobId ?? result.ingestionRunId);
      current.onSaved(
        result.sourceItemId,
        t((running ? savedRunningKeys : savedKeys)[context.unit], { values }),
        panelId
      );
      return { status: "left" };
    }
    setNotice({ kind: "partSaved", id: result.sourceItemId, number, title });
    setRestore(null);
    current.advance({ ...sibling, lastPage: draft.values.pageEnd?.trim() || null });
    setComposerKey((key) => key + 1);
    return { status: "saved" };
  }

  /** A kept manual draft chosen on the entry's list (F7): it opens in this composer's place. */
  function continueDraft(key: string) {
    const kept = readDraft(key);
    if (!kept) return;
    remember(null);
    setManualKey(key);
    setRestore(kept);
    setNotice(null);
    // A container continues as it was written: the catalogue's entry stays behind (Composer).
    setComposeKind({
      kind: kept.kind,
      focus: isContainerType(kept.kind) ? "catalogue" : entryFocusOf(kept.kind)
    });
    setPhase({ name: "compose" });
    setComposerKey((value) => value + 1);
  }

  /**
   * "Salvar rascunho" (F7): the composer has written its draft; the panel leaves it for the lists.
   * Opened on an entry, the panel closes; from the start page, the start page comes back and the next
   * source gets a key of its own.
   */
  function keepDraft() {
    onDirtyChange?.(false);
    if (initialKind && onCancel) {
      onCancel();
      return;
    }
    setManualKey(newManualDraftKey());
    setRestore(null);
    setComposeKind(null);
    setPhase({ name: "start" });
  }

  /**
   * A confirmed "Descartar e sair" (the panel's own question: the entry's or a file's Cancel): what
   * was written goes, the stored draft with it ("o que você escreveu… se perde"), so it is not listed
   * as a draft (F7). A part's draft stays the container's (D47). Closing the panel never asks: the
   * composer's draft is kept and listed (D46).
   */
  function discardOnLeave() {
    draftControl.current?.settle();
    if (!part && isManualDraftKey(draftKey)) removeDraft(draftKey);
  }

  /** "Descartar" confirmed: the draft goes, and an empty composer of the entry's kind opens. */
  function discardDraft() {
    removeDraft(draftKey);
    setRestore(null);
    setNotice({ kind: "discarded" });
    setComposerKey((key) => key + 1);
    // The question's opener (the status row's "Descartar") goes with the remount, so the dialog has
    // nowhere to give the focus back: it goes to the new composer's text (or its link field), after
    // the dialog's own return on close.
    const field = composeKind?.focus === "link" ? "compose-url" : "compose-text";
    window.requestAnimationFrame(() =>
      fieldIn(scopeRef.current, field)?.focus({ preventScroll: true })
    );
  }

  const modeChip = (
    <ModeChip
      t={t}
      mode={options.mode}
      modeName={modeName}
      readiness={readiness}
      onMode={(mode) => {
        setCustomPlan(null);
        chooseMode(mode);
      }}
    />
  );
  const estimate = (content: string) => (
    <ImportEstimate
      t={t}
      variant="caption"
      note
      // A part's text is not a note: its line says "este texto" (B9).
      subject={part ? "text" : "note"}
      plan={plan}
      model={writerModel}
      basis={importChunkBasis({ origin: "manual", content, file: null })}
      {...(onOpenAiSettings ? { onOpenAiSettings } : {})}
    />
  );

  const descriptorOf = (draft: ComposerDraft) =>
    buildDescriptor(draft.kind, draft.values, draft.coverAssetId, draft.provenance);

  async function continueFile(file: FileMetadataExtractionResult, draft: ComposerDraft) {
    if (!isContainerType(draft.kind)) {
      void toConfirm(draft, file);
      return;
    }
    const descriptor = descriptorOf(draft);
    if (!descriptor.success) {
      setFailure("errors.common.validationFailed");
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      // A file already in the Library goes to the confirmation's duplicate choice first: the
      // review never confirms another source's structure.
      const existing = await window.app.ingestion
        .findDuplicate({ descriptor: descriptor.data, fileToken: file.fileToken })
        .catch(() => null);
      if (existing) {
        void toConfirm(draft, file);
        return;
      }
      const structure = await window.app.ingestion.previewFileStructure({
        fileToken: file.fileToken,
        sourceType: draft.kind
      });
      if (structure.divisions.length === 0) {
        // Nothing to divide: the file goes in as one document, after the confirmation.
        void toConfirm(draft, file);
        return;
      }
      setStructureEdited(false);
      setPhase({ name: "structure", structure, draft, origin: { kind: "file", file } });
    } catch (error) {
      setFailure(errorMessageKey(error));
    } finally {
      setBusy(false);
    }
  }

  const fileOfConfirm = useRef<FileMetadataExtractionResult | null>(null);
  /** What the confirmation's cost line prices: the text, or the file as far as its preview shows it. */
  const [confirmBasis, setConfirmBasis] = useState<ChunkBasis>({ kind: "unknown" });

  async function toConfirm(draft: ComposerDraft, file: FileMetadataExtractionResult | null = null) {
    const descriptor = descriptorOf(draft);
    if (!descriptor.success) {
      setFailure("errors.common.validationFailed");
      return;
    }
    fileOfConfirm.current = file;
    setConfirmBasis(
      importChunkBasis({
        origin: file ? "file" : "manual",
        content: draft.content,
        file
      })
    );
    const token = ++confirmToken.current;
    setFailure(null);
    setDuplicate(null);
    setCheckFailed(false);
    setPolicy("version");
    setChecking(true);
    setPhase({ name: "confirm", draft });
    try {
      const found = await window.app.ingestion.findDuplicate({
        descriptor: descriptor.data,
        ...(file ? { fileToken: file.fileToken } : { content: draft.content })
      });
      if (token !== confirmToken.current || !mounted.current) return;
      setDuplicate(found);
    } catch {
      if (token !== confirmToken.current || !mounted.current) return;
      setDuplicate(null);
      setCheckFailed(true);
    } finally {
      if (token === confirmToken.current && mounted.current) setChecking(false);
    }
  }

  async function openStoredStructure(result: IngestionResult, draft: ComposerDraft) {
    const stored = await window.app.ingestion.getStructure(result.structureId!);
    if (!stored) throw new Error("errors.common.unknown");
    setStructureEdited(false);
    setPhase({
      name: "structure",
      structure: { ...stored, divisions: stored.divisions.map(toCandidate) },
      draft,
      origin: {
        kind: "stored",
        structureId: result.structureId!,
        rootId: result.sourceItemId,
        current: stored.status === "in_review"
      }
    });
  }

  async function save(draft: ComposerDraft) {
    const descriptor = descriptorOf(draft);
    if (!descriptor.success) return;
    const duplicatePolicy: DuplicatePolicy = duplicate ? policy : "version";
    const file = fileOfConfirm.current;
    setBusy(true);
    setFailure(null);
    try {
      const result =
        savedResult.current ??
        (file
          ? await window.app.ingestion.importFile({
              fileToken: file.fileToken,
              descriptor: descriptor.data,
              duplicatePolicy,
              processingPlan: await settledPlan()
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
                processingPlan: await settledPlan()
              }));
      if (!result) {
        setPhase({ name: "start" });
        return;
      }
      remember(result);
      if (result.requiresStructureReview && result.structureId && !result.duplicate) {
        await openStoredStructure(result, draft);
        return;
      }
      saved(result.sourceItemId, savedStatus(result));
    } catch (error) {
      setFailure(errorMessageKey(error));
    } finally {
      setBusy(false);
    }
  }

  /**
   * The file's import before its structure is confirmed or kept for later. A duplicate is never
   * confirmed over: the panel lands on the existing source, which keeps its own review.
   */
  async function importForStructure(
    current: Extract<Phase, { name: "structure" }>
  ): Promise<{ structureId: string; rootId: string } | null> {
    if (current.origin.kind === "stored")
      return { structureId: current.origin.structureId, rootId: current.origin.rootId };
    const descriptor = descriptorOf(current.draft);
    if (!descriptor.success) throw new Error("errors.common.validationFailed");
    const result =
      savedResult.current ??
      (await window.app.ingestion.importFile({
        fileToken: current.origin.file.fileToken,
        descriptor: descriptor.data,
        duplicatePolicy: "ignore",
        processingPlan: await settledPlan()
      }));
    if (!result) {
      setPhase({ name: "start" });
      return null;
    }
    remember(result);
    if (result.duplicate || !result.requiresStructureReview || !result.structureId) {
      saved(result.sourceItemId, savedStatus(result));
      return null;
    }
    return { structureId: result.structureId, rootId: result.sourceItemId };
  }

  async function importStructure(
    current: Extract<Phase, { name: "structure" }>,
    divisions: Division[]
  ) {
    if (divisions.length === 0 && current.origin.kind === "file") {
      void toConfirm(current.draft, current.origin.file);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const target = await importForStructure(current);
      if (!target) return;
      const confirmed = await window.app.ingestion.confirmStructure({
        structureId: target.structureId,
        divisions,
        plan: await settledPlan()
      });
      saved(target.rootId, confirmedStatus(confirmed.queued));
    } catch (error) {
      setFailure(errorMessageKey(error));
    } finally {
      setBusy(false);
    }
  }

  /** "Continuar depois": the structure waits on its source, in review, as the person left it. */
  async function keepStructure(
    current: Extract<Phase, { name: "structure" }>,
    divisions: Division[]
  ) {
    setBusy(true);
    setFailure(null);
    try {
      const target = await importForStructure(current);
      if (!target) return;
      await window.app.ingestion.saveStructure({ structureId: target.structureId, divisions });
      saved(target.rootId, "import.status.reviewStructure");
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
      labelledBy={scopedId(optionsScope, "import-options")}
      takeFocus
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
        {...(onOpenAiSettings ? { onOpenAiSettings } : {})}
        writerModel={writerModel}
        portal={portal}
      />
    </SideSheet>
  ) : null;

  const composer = composeKind ? (
    <div className={phase.name === "compose" ? "contents" : "hidden"}>
      <Composer
        key={composerKey}
        t={t}
        initialKind={composeKind.kind}
        initialFocus={composeKind.focus}
        direct={{
          save: saveDirect,
          modeChip,
          estimate,
          notice,
          restore,
          onDiscardDraft: discardDraft,
          onDraftControl,
          ...(part
            ? {}
            : {
                draftKey: manualKey,
                onKeepDraft: keepDraft,
                onContinueDraft: continueDraft
              }),
          ...(onOpenSource ? { onOpenSource } : {}),
          portal
        }}
        enrichmentEnabled={metadataEnrichmentEnabled}
        modeName={modeName}
        busy={busy}
        failure={phase.name === "compose" ? failure : null}
        onContinue={(draft) => void toConfirm(draft)}
        onCancel={() => {
          const discard = () => {
            if (initialKind) onCancel?.();
            else {
              setComposeKind(null);
              setPhase({ name: "start" });
            }
          };
          if (composerDirty) setLeaveTo({ run: discard });
          else discard();
        }}
        onDirtyChange={setComposerDirty}
        {...(onOpenSettings ? { onOpenSettings } : {})}
        {...(part
          ? {
              part: {
                context: part.context,
                ...(part.onOpenSibling ? { onOpenSibling: part.onOpenSibling } : {}),
                ...(part.onUseLanguage ? { onUseLanguage: part.onUseLanguage } : {}),
                // Offered once per container and window; declined, never again (B4).
                languageOffered: () =>
                  languageOffered.has(part.context.container.id) ||
                  languageDeclined(part.context.container.id),
                onLanguageOffered: () => void languageOffered.add(part.context.container.id),
                onLanguageDeclined: () => declineLanguage(part.context.container.id)
              }
            }
          : {})}
      />
    </div>
  ) : null;

  /** "Abrir" on the source a save left in the Library. */
  const openSaved =
    savedSource && onOpenSource ? (
      <Button variant="link" size="sm" onClick={() => onOpenSource(savedSource.sourceItemId)}>
        {t("import.flow.open")}
      </Button>
    ) : null;

  const leaveDialog = (
    <ConfirmDialog
      t={t}
      open={leaveTo !== null}
      onOpenChange={(open) => !open && setLeaveTo(null)}
      title={t("import.leave.title")}
      description={t("import.leave.draftBody")}
      confirmLabel={t("import.leave.confirm")}
      danger
      portal={portal}
      onConfirm={() => {
        // The host's guard hears the panel is clean first, so it does not ask a second time.
        onDirtyChange?.(false);
        discardOnLeave();
        leaveTo?.run();
        return null;
      }}
    />
  );

  const page = ((): ReactNode => {
    switch (phase.name) {
      case "start":
        return (
          <ImportStart
            t={t}
            modeName={modeName}
            optionsDetail={t("import.flow.optionsDetail", { values: { mode: modeName } })}
            optionsOpen={optionsOpen}
            reviewStructure={options.reviewStructure}
            recents={recents}
            onToggleOptions={() => setOptionsOpen(!optionsOpen)}
            onChooseFile={() => void chooseFile()}
            onOrigin={openComposer}
            {...(onOpenSource ? { onOpenSource } : {})}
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
            file={phase.file ?? null}
            committed={phase.committed ?? false}
            reviewRequested={reviewPressed}
            onReview={() => {
              if (phase.committed) return;
              reviewRequested.current = !reviewRequested.current;
              setReviewPressed(reviewRequested.current);
            }}
            {...(onCancel ? { onClose: onCancel } : {})}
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
      case "importFailed":
        return (
          <FileImportFailed
            t={t}
            message={phase.message}
            file={phase.file}
            stored={phase.stored}
            stage={phase.stage}
            retrying={busy}
            onRetry={() => void retryStored(phase)}
            onChooseAgain={() => void chooseFile()}
            {...(onOpenSource ? { onOpenSource } : {})}
            {...(onCancel ? { onClose: onCancel } : {})}
          />
        );
      case "fileDetails":
        return (
          <Composer
            key={phase.file.fileToken}
            t={t}
            file={phase.file}
            initialKind={suggestedFileType(phase.file)}
            draft={phase.draft ?? null}
            enrichmentEnabled={metadataEnrichmentEnabled}
            modeName={modeName}
            busy={busy}
            failure={failure}
            onContinue={(draft) => void continueFile(phase.file, draft)}
            onCancel={() => {
              const back = () => setPhase({ name: "start" });
              if (fileDirty) setLeaveTo({ run: back });
              else back();
            }}
            onDirtyChange={setFileDirty}
            {...(onOpenSettings ? { onOpenSettings } : {})}
          />
        );
      case "structure": {
        const origin = phase.origin;
        // The AI's reading is offered for a book's or a paper's review (main says which it reads).
        const kind = phase.draft.kind;
        const readingOrigin =
          origin.kind === "stored"
            ? ({ kind: "stored", structureId: origin.structureId } as const)
            : kind === "Book" || kind === "AcademicPaper" || kind === "PeriodicalIssue"
              ? ({ kind: "file", fileToken: origin.file.fileToken, sourceType: kind } as const)
              : null;
        return (
          <StructureEditor
            t={t}
            portal={portal}
            structure={phase.structure}
            sourceTitle={phase.draft.values.title ?? ""}
            {...(origin.kind === "file" ? { fileName: origin.file.fileName } : {})}
            modeName={modeName}
            notesChoice={planUsesWriter(plan)}
            {...(origin.kind === "file"
              ? {
                  // What the AI reads now: with chapters kept for later, their text is left out
                  // of the amount; with every chapter kept, the line is the searchable plan's.
                  estimate: (now: { text: string | null; none: boolean }) => (
                    <ImportEstimate
                      t={t}
                      variant="row"
                      plan={now.none ? (notesLaterPlan(plan) ?? plan) : plan}
                      model={writerModel}
                      basis={
                        now.text === null
                          ? importChunkBasis({ origin: "file", content: "", file: origin.file })
                          : { kind: "known", chunks: chunksOfText(now.text) }
                      }
                      {...(onOpenAiSettings ? { onOpenAiSettings } : {})}
                    />
                  )
                }
              : {})}
            busy={busy}
            failure={
              failure ? (
                savedSource ? (
                  <>
                    {t(failure)}{" "}
                    {t("import.confirm.savedWhere", {
                      values: { title: phase.draft.values.title ?? "" }
                    })}
                    {openSaved}
                  </>
                ) : (
                  t(failure)
                )
              ) : null
            }
            onImport={(divisions) => void importStructure(phase, divisions)}
            onLater={(divisions) => void keepStructure(phase, divisions)}
            onEdited={setStructureEdited}
            {...(readingOrigin
              ? {
                  reading: {
                    origin: readingOrigin,
                    plan,
                    active,
                    current: origin.kind === "stored" && origin.current,
                    ...(onOpenSetting ? { onOpenSetting } : {})
                  }
                }
              : {})}
            {...(origin.kind === "file" && !savedSource
              ? {
                  onBack: () => {
                    setFailure(null);
                    setPhase({ name: "fileDetails", file: origin.file, draft: phase.draft });
                  }
                }
              : {})}
          />
        );
      }
      case "confirm": {
        const descriptor = descriptorOf(phase.draft);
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
                checkFailed={checkFailed}
                policy={policy}
                onPolicy={setPolicy}
                modeName={modeName}
                estimate={{ plan, basis: confirmBasis, model: writerModel }}
                {...(onOpenAiSettings ? { onOpenAiSettings } : {})}
                busy={busy}
                failure={failure ? t(failure) : null}
                saved={
                  savedSource
                    ? { title: descriptor.data.title, sourceItemId: savedSource.sourceItemId }
                    : null
                }
                {...(onOpenSource ? { onOpenSource } : {})}
                onBack={() => {
                  confirmToken.current += 1;
                  setFailure(null);
                  if (fileOfConfirm.current)
                    setPhase({
                      name: "fileDetails",
                      file: fileOfConfirm.current,
                      draft: phase.draft
                    });
                  else setPhase({ name: "compose" });
                }}
                onSave={() => void save(phase.draft)}
              />
            ) : null}
          </>
        );
      }
      case "compose":
        // The same shape as the confirmation's (the composer first): "Voltar" from the
        // confirmation finds the composer still mounted, with what was typed.
        return (
          <>
            {composer}
            {null}
          </>
        );
    }
  })();

  return (
    <div ref={scopeRef} className="contents">
      <span ref={anchor} hidden />
      {page}
      {leaveDialog}
    </div>
  );
}
