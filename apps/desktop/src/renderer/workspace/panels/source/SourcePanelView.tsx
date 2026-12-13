import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref
} from "react";
import { Eye, Network, RefreshCw } from "lucide-react";
import { parseObjectAddress } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { SourceDetail } from "../../../../shared/ipc";
import { ObjectKindGlyph, objectKindTextClass } from "../../../components/ui/glyphs";
import { Button } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty-state";
import { Kbd } from "../../../components/ui/kbd";
import { SkeletonLines } from "../../../components/ui/skeleton";
import { cn } from "../../../lib/cn";
import { resolvePassage } from "../../../lib/object-navigation";
import { useContextShowTab } from "../../context-dock";
import { formatView } from "../../route";
import { openInMapAddress } from "./open-in-map";
import type { CitationOrigin } from "./citation-origin";
import { SourceNoteRows } from "./source-note-rows";
import { PreviousNotes, PreviousNotesPointer } from "./previous-notes";
import type { SourceSnapshot } from "./source-controller";
import { SourceMenu } from "./source-menu";
import {
  connectionsTabCount,
  deleteAvailability,
  metaItems,
  noteRows,
  notesPageSize,
  notesUpdateCounts,
  overviewNotes,
  passageOf,
  previousNoteRows,
  splitSentence,
  tabForAnchor,
  workTitleOf,
  type SourceTab
} from "./source-panel-model";
import { headerContextAttribute } from "../../PanelFrame";
import { ConnectionsTab, ContentTab, DetailsTab, Quiet, Section } from "./source-tab-bodies";
import { SourceTabRow } from "./source-tab-row";
import { MetaLine, SourceStrip, SourceStripError, SourceStripSkeleton } from "./SourceStrip";
import { stripModel, type StripModel } from "./source-strip-model";
import { isContainerKind, partUnitOf } from "../import/composer/part-rules";
import { usePageKey, usePartKey } from "./parts/part-key";
import { NoteLeaveDialog } from "../../../components/note-page/NoteLeaveDialog";
import { claimEdit, clearEdit, watchEdit } from "./edit/edit-intent";
import { descriptorFor, staleText } from "./edit/edit-model";
import { EditBar, EditForm } from "./edit/EditForm";
import { EditFooter } from "./edit/EditFooter";
import { AfterSaveStrip, StaleLine } from "./edit/EditStrips";
import { EditText } from "./edit/EditText";
import {
  TranscriptTidyButton,
  useTranscriptTidy,
  type TidyTranscriptCall
} from "./edit/TranscriptTidy";
import { EditTitle, RenameAsk } from "./edit/EditTitle";
import {
  SourceReconvertButton,
  useSourceReconvert,
  type ReconvertSourceCall
} from "./edit/SourceReconvert";
import { sourceDiscardCopy, sourceLeaveCopy } from "./edit/leave-copy";
import { useSourceEdit, type EditApi, type EditSession } from "./edit/use-source-edit";
import { partsTabLabel, showsPartsWorkbench } from "./parts/parts-model";
import { PartsTab } from "./parts/PartsTab";
import { useWorkbench, type Workbench } from "./parts/use-workbench";
import { BookCard, BookLine, ContainerMargin, PartLine, PlanLine } from "./parts/WorkbenchMargin";

/**
 * The Source panel's page (design record 6.2): ribbon (the frame draws it) → title → meta → the
 * live generation strip → the tabs. It draws a snapshot of the controller and calls what it is
 * given; it reads nothing itself, so the same page is the real panel and the screen module's.
 */

export interface SourcePanelHandlers {
  onOpen: (address: string, options?: { replace?: boolean }) => void;
  onRetryStrip: () => void;
  /**
   * `parts`: the source is a container with parts, so its notes are its parts' (a book's own text
   * holds every chapter again and is never read whole from here).
   */
  onRun: (request: "notes" | "retry", options?: { parts?: boolean }) => void;
  /** The places of the notes on screen. */
  want: (noteIds: readonly string[]) => void;
  /** Opens the confirmation to delete the source; without it the page has no overflow. */
  onDelete?: () => void;
  /** Back for this panel (⌘[): from a citation's landing, back to the answer. */
  onBack?: () => void;
  /** "Atualizar resumo do livro" (D47 A2): a container's summary written again from its parts. */
  onRefreshSummary?: () => void;
  /** A read the page made after a save or a reload (T241): the controller shows it. */
  onFresh?: (detail: SourceDetail) => void;
  /** "Atualizar notas com o texto novo" (T241): the notes made again from the edited text. */
  onUpdateNotes?: () => void;
  /** A save was refused because a run started: the strip is read again. */
  onProbeRuns?: () => void;
  /** An edit is open: the page follows the jobs for the run guard. */
  onWatchRuns?: (on: boolean) => void;
  /** "Atualizar notas" is on screen: the route it would use is read once (M3). */
  onReadNotesRoute?: () => void;
  /** "Tentar de novo" on a route that could not be read (N3). */
  onRetryNotesRoute?: () => void;
}

/**
 * The page's content grid (design record 5.4, "Focus mode"): 600 of text, a 48 gap and a 264
 * margin, 912 in all. The Source has nothing for the margin, but the page sits in the same grid as
 * the other object pages, so focus mode, which centres the grid, puts the text where theirs is. The
 * loading, error and gone states use it too, so the page does not move when it arrives.
 */
export function SourceGrid({ children }: { children: ReactNode }) {
  return (
    <div className="min-w-0 max-w-[57rem]" data-source-grid="">
      {children}
    </div>
  );
}

/**
 * The workbench's page (D47): the text column and, from 760 px of panel, the 264 px margin that
 * holds a container's cover, record and plan or a part's book card. Below 760 px the margin folds.
 */
function WorkbenchGrid({ children, margin }: { children: ReactNode; margin: ReactNode }) {
  return (
    <div className="@container min-w-0">
      <div className="grid min-w-0 gap-8 @min-[760px]:grid-cols-[minmax(0,600px)_264px] @min-[760px]:gap-x-12">
        {children}
        <aside className="hidden min-w-0 @min-[760px]:block" data-source-margin="">
          {margin}
        </aside>
      </div>
    </div>
  );
}

const staleKeys = {
  Book: "sourcePage.parts.stale.Book",
  AcademicPaper: "sourcePage.parts.stale.AcademicPaper",
  PeriodicalIssue: "sourcePage.parts.stale.PeriodicalIssue",
  other: "sourcePage.parts.stale.other"
} as const;
const refreshKeys = {
  Book: "sourcePage.parts.refresh.Book",
  AcademicPaper: "sourcePage.parts.refresh.AcademicPaper",
  PeriodicalIssue: "sourcePage.parts.refresh.PeriodicalIssue",
  other: "sourcePage.parts.refresh.other"
} as const;

/**
 * The stale line of a source with parts (D47, split by cause; A2's outcome): its summary is older
 * than its newest parts. Where the source has its own text, "Atualizar resumo do livro" asks the
 * summary again from the parts' summaries; a source with no text of its own has no action (its
 * summary is never rolled up, `parts/summary-refresh.ts`). A source without parts says its changed
 * text in the strip slot instead (T241's persistent line, `edit/EditStrips.tsx`).
 */
function PartsStaleLine({
  t,
  kind,
  refresh,
  onRefresh
}: {
  t: Translator;
  kind: keyof typeof staleKeys;
  refresh: SourceSnapshot["summaryRefresh"];
  onRefresh: (() => void) | undefined;
}) {
  const pending = refresh?.status === "pending";
  return (
    <div className="mt-1 grid max-w-(--measure) gap-1" data-parts-stale="">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-soft px-3 py-2">
        <p className="m-0 min-w-0 flex-1 text-sm text-secondary-foreground [text-wrap:pretty]">
          {t(staleKeys[kind])}
        </p>
        {onRefresh ? (
          <Button
            type="button"
            variant="secondary"
            size="compact"
            busy={pending}
            data-refresh-summary=""
            onClick={onRefresh}
          >
            <RefreshCw aria-hidden="true" />
            {t(refreshKeys[kind])}
          </Button>
        ) : null}
      </div>
      <p role="status" className="m-0 text-xs text-secondary-foreground">
        {pending
          ? t("sourcePage.parts.refreshing")
          : refresh?.status === "failed"
            ? t("sourcePage.parts.refreshFailed")
            : null}
      </p>
    </div>
  );
}

/**
 * Whether the source has parts, and so which stale line its summary takes: a container with parts
 * read, or another source whose notes rest on parts of its own. A source without parts says its
 * edited text in the strip slot instead (T241's persistent line).
 */
export function hasOwnParts(
  detail: SourceDetail,
  snapshot: SourceSnapshot,
  workbench: Workbench
): boolean {
  return isContainerKind(detail.type)
    ? workbench.read.status === "ready" && workbench.read.parts.length > 0
    : snapshot.parts.size > 0 || detail.atomicNotes.some((note) => note.sourceItemId !== detail.id);
}

export function staleWithParts(
  detail: SourceDetail,
  snapshot: SourceSnapshot,
  workbench: Workbench,
  t: Translator,
  onRefresh: (() => void) | undefined
): ReactNode {
  if (detail.metadata.summaryStale !== true) return null;
  const container = isContainerKind(detail.type) ? detail.type : null;
  if (!hasOwnParts(detail, snapshot, workbench)) return null;
  return (
    <PartsStaleLine
      t={t}
      kind={container ?? "other"}
      refresh={snapshot.summaryRefresh}
      onRefresh={detail.documents.length > 0 ? onRefresh : undefined}
    />
  );
}

/** A sentence with one inline keycap: the translator gets a token and the caller draws the key. */
function WithKey({ sentence, keyName }: { sentence: string; keyName: string }) {
  const parts = splitSentence(sentence, "{key}");
  if (!parts) return <>{sentence}</>;
  return (
    <>
      {parts[0]}
      <Kbd>{keyName}</Kbd>
      {parts[1]}
    </>
  );
}

function Hint({ t, firstSource }: { t: Translator; firstSource: boolean }) {
  return (
    <div className="mb-6 flex items-start gap-3 rounded-lg bg-soft px-3 py-2.5 text-sm text-secondary-foreground">
      <Eye aria-hidden="true" className="mt-0.5 size-4 flex-none" />
      <p className="m-0 [text-wrap:pretty]">
        {firstSource ? (
          t("sourcePage.hint.firstSource")
        ) : (
          <WithKey
            sentence={t("sourcePage.hint.notes", { values: { key: "{key}" } })}
            keyName={t("sourcePage.hint.key")}
          />
        )}
      </p>
    </div>
  );
}

function Summary({
  t,
  detail,
  model,
  stale
}: {
  t: Translator;
  detail: SourceDetail;
  model: StripModel;
  /**
   * The line a stale summary of a source with parts says under it. A source without parts says its
   * changed text once, in the strip slot (T241), not here.
   */
  stale?: ReactNode;
}) {
  const writing = model.steps.find((step) => step.id === "summary")?.state === "running";
  const paragraphs = (detail.summary ?? "").split(/\n{2,}/u).filter((part) => part.trim() !== "");
  return (
    <Section title={t("sourcePage.summary.title")}>
      {paragraphs.length > 0 ? (
        <>
          <div className="max-w-(--measure) font-reading text-reading text-foreground [text-wrap:pretty]">
            {paragraphs.map((paragraph) => (
              <p key={paragraph} className="m-0 mb-4 whitespace-pre-wrap">
                {paragraph}
              </p>
            ))}
          </div>
          {detail.metadata.summaryStale === true ? stale : null}
        </>
      ) : writing ? (
        <div role="status">
          <span className="sr-only">{t("sourcePage.summary.writing")}</span>
          <SkeletonLines lines={3} className="max-w-(--measure)" />
        </div>
      ) : model.kind === "running" ? (
        <Quiet>{t("sourcePage.summary.later")}</Quiet>
      ) : (
        <Quiet>{t("sourcePage.summary.none")}</Quiet>
      )}
    </Section>
  );
}

export function SourcePanelView({
  t,
  address,
  mode,
  current,
  detail,
  snapshot,
  handlers,
  deleting,
  menuRef,
  origin = null,
  active = true,
  onDirtyChange,
  dropToken = 0,
  editApi,
  tidyTranscript,
  reconvertSource,
  editInitial
}: {
  t: Translator;
  address: string;
  mode: "full" | "compact";
  current?: string | undefined;
  detail: SourceDetail;
  snapshot: SourceSnapshot;
  handlers: SourcePanelHandlers;
  /** A deletion is running: "Excluir fonte…" waits. */
  deleting?: boolean;
  /** The overflow's trigger, so the panel can return the focus to it. */
  menuRef?: Ref<HTMLButtonElement>;
  /** The Question whose citation landed this panel on its passage, when one did. */
  origin?: CitationOrigin | null;
  /** The panel is shown: the workbench reads only then. */
  active?: boolean;
  /** Whether leaving now would drop an edit (the panel's leave guard reads it, T241). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Moves when the leave guard discarded the edit ("Descartar e sair"): the edit closes. */
  dropToken?: number;
  /** Tests: the editing calls (the app's by default). */
  editApi?: () => EditApi;
  /** "Ajustar transcrição"'s call (F7); the app's by default. */
  tidyTranscript?: TidyTranscriptCall;
  /** "Reconverter do original"'s call (F7); the app's by default. */
  reconvertSource?: ReconvertSourceCall;
  /** Screens and tests: the edit the page opens with (as the A5 intent would). */
  editInitial?: EditSession | "form" | "text";
}) {
  const parsed = parseObjectAddress(address);
  const anchor = parsed?.anchor;
  const container = isContainerKind(detail.type) ? detail.type : null;
  // `import?source=<id>` opened this page (D47 A5): it opens once on "Detalhes" with the form open.
  // One page claims it (m5): a second panel of the same source mounting meanwhile finds nothing.
  const claimant = useId();
  const [intent] = useState(() => editInitial ?? claimEdit(detail.id, claimant));
  useEffect(() => clearEdit(detail.id), [detail.id]);
  // A whole session (a screen's) is restored as it was; the address's "form" waits for the strip
  // and respects the run guard like the button (m5): it opens only once the runs were read and
  // none is making this source's notes.
  const waitsForRuns = intent === "form" || intent === "text";
  // A container made by hand opens on its parts (D47); one imported with its own text (a whole
  // book or paper from a file) opens on the Overview, where its notes arrive, as every import does.
  const opensOnParts = container !== null && detail.documents.length === 0;
  const [tab, setTab] = useState<SourceTab>(() =>
    intent === "form" || (typeof intent === "object" && intent?.kind === "form")
      ? "details"
      : intent === "text" || (typeof intent === "object" && intent?.kind === "text")
        ? "content"
        : tabForAnchor(anchor, opensOnParts)
  );
  const [notesShown, setNotesShown] = useState(notesPageSize);
  // A new address (another passage, another relation) opens its tab, while rendering, so the page
  // never paints the previous tab first.
  const [seen, setSeen] = useState(address);
  if (seen !== address) {
    setSeen(address);
    setTab(tabForAnchor(anchor, opensOnParts));
  }
  // The workbench (D47): a container's parts, or a part's container and siblings.
  const workbench = useWorkbench({
    t,
    detail,
    active: active && mode === "full",
    onOpen: handlers.onOpen
  });
  const pageRef = useRef<HTMLElement>(null);
  const subject = workbench.subject;

  const { strip, paths, parts, cost, action, readAt } = snapshot;
  // "Ver no Histórico" on the done line (design record 6.2): the context panel's Histórico.
  const showTab = useContextShowTab();
  const model = useMemo(
    () =>
      strip.status === "ready" ? stripModel(strip.progress, readAt) : stripModel(null, readAt),
    [strip, readAt]
  );
  const generating = model.kind === "running";
  // The run guard (N2): any unfinished run of the source holds editing, as the main process refuses
  // a save while one is pending or running: generating, paused, or waiting for the person. The
  // lines say which.
  const runUnfinished =
    strip.status === "ready" &&
    (strip.progress.run?.status === "pending" || strip.progress.run?.status === "running");
  const hold: "running" | "paused" | "needsYou" | null =
    !generating && !runUnfinished
      ? null
      : model.kind === "paused"
        ? "paused"
        : model.kind === "needsYou"
          ? "needsYou"
          : "running";
  const held = hold !== null;

  // Editing where the source is shown (D47, T241): the rename, the form and the text, one at a time.
  const uid = useId();
  const ids = useMemo(
    () => ({
      title: `${uid}-title`,
      rename: `${uid}-rename`,
      renameLine: `${uid}-rename-line`,
      newerTitle: `${uid}-newer-title`,
      runReason: `${uid}-run-reason`,
      renameReason: `${uid}-rename-reason`,
      textReason: `${uid}-text-reason`,
      formHeading: `${uid}-form-heading`,
      editor: `${uid}-text`,
      field: (name: string) => `${uid}-field-${name}`,
      newer: (name: string) => `${uid}-newer-${name}`,
      flag: (name: string) => `${uid}-flag-${name}`,
      earlier: `${uid}-earlier`
    }),
    [uid]
  );
  const [announcement, setAnnouncement] = useState<{ key: MessageKey; at: number } | null>(null);
  const [afterSave, setAfterSave] = useState<string | null>(null);
  // The leave dialog (S1, A5): "close" closes the edit, "discard" is the conflict's "Descartar".
  const [cancelling, setCancelling] = useState<false | "close" | "discard">(false);
  const edit = useSourceEdit({
    detail,
    running: held,
    runsRead: strip.status === "error" ? null : (snapshot.runsReads ?? 0),
    onFresh: (fresh) => handlers.onFresh?.(fresh),
    onRunsChanged: () => handlers.onProbeRuns?.(),
    onTextSaved: () => setAfterSave(detail.id),
    announce: (key) => setAnnouncement((now) => ({ key, at: (now?.at ?? 0) + 1 })),
    ...(editApi ? { api: editApi } : {}),
    ...(intent && !waitsForRuns ? { initial: intent } : {})
  });
  const tidy = useTranscriptTidy({
    detail,
    edit,
    ...(tidyTranscript ? { call: tidyTranscript } : {})
  });
  const intentDone = useRef(!waitsForRuns);
  const { openForm: openFormNow, openText: openTextNow } = edit;
  useEffect(() => {
    if (intentDone.current || strip.status === "loading") return;
    intentDone.current = true;
    if (held) return;
    if (intent === "form") openFormNow();
    else if (intent === "text") openTextNow();
  }, [strip.status, held, intent, openFormNow, openTextNow]);
  // An intent asked while this page of the source is already open (no new page mounts to claim
  // it): this page takes it at once, under the same run guard, so it never waits for another.
  const heldNow = useRef(held);
  useEffect(() => {
    heldNow.current = held;
  });
  useEffect(
    () =>
      watchEdit(detail.id, address, (asked) => {
        if (heldNow.current) return;
        if (asked === "form") openFormNow();
        else if (asked === "text") openTextNow();
      }),
    [detail.id, address, openFormNow, openTextNow]
  );
  const editButton = useRef<HTMLButtonElement>(null);
  const textButton = useRef<HTMLButtonElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const editing = edit.session.kind !== "none";
  const { onWatchRuns } = handlers;
  useEffect(() => {
    onWatchRuns?.(editing);
    return () => onWatchRuns?.(false);
  }, [editing, onWatchRuns]);
  useEffect(() => onDirtyChange?.(edit.dirty), [edit.dirty, onDirtyChange]);
  // The leave guard discarded the edit: nothing is saved, the page reads as it is.
  const [dropped, setDropped] = useState(dropToken);
  if (dropped !== dropToken) {
    setDropped(dropToken);
    edit.drop();
  }
  // The focus goes where the last move says (D47: to "Título" on open, back to the control that
  // opened an edit when it closes, to the first ringed field after a reload).
  const { focus, clearFocus } = edit;
  useEffect(() => {
    if (!focus) return;
    const byId = (id: string) => document.getElementById(id);
    const target =
      focus === "edit"
        ? editButton.current
        : focus === "text"
          ? textButton.current
          : focus === "rename"
            ? renameButton.current
            : focus === "title" || focus === "renameField" || focus === "renameEnd"
              ? titleField.current
              : focus === "editor"
                ? byId(ids.editor)
                : byId(ids.field(focus.slice("field:".length)));
    if (target) {
      target.focus();
      if (target.tagName === "INPUT") {
        // A rename opens with the title selected; after a conflict the caret sits at the end (S6).
        const input = target as HTMLInputElement;
        if (focus === "renameField") input.select?.();
        else if (focus === "renameEnd")
          input.setSelectionRange?.(input.value.length, input.value.length);
      }
    }
    clearFocus();
  }, [focus, clearFocus, ids]);
  const openForm = () => {
    setTab("details");
    edit.openForm();
  };
  // A2: a field named in the footer's unsaved line, brought into view and focused (its own id, or
  // the first control of its row, under this page's own root).
  const showField = (name: string) => {
    const target =
      document.getElementById(name === "title" ? ids.title : ids.field(name)) ??
      pageRef.current?.querySelector<HTMLElement>(
        `[data-field="edit-${name}"] input, [data-field="edit-${name}"] textarea, [data-field="edit-${name}"] button`
      );
    target?.scrollIntoView?.({ block: "center" });
    target?.focus({ preventScroll: true });
  };
  // ⌘↵ saves the open edit, after the render the key caused (a tag typed with it goes in first).
  const [submits, setSubmits] = useState(0);
  const { saveForm, saveText } = edit;
  useEffect(() => {
    if (submits === 0) return;
    const session = edit.session;
    // After the page named the stored values a save drops, ⌘↵ does nothing more (S3): only a click
    // on "Salvar mesmo assim" saves; a new set of losses is named again (Q3).
    if (session.kind === "form") void saveForm();
    else if (session.kind === "text") void saveText();
    // Only a new ⌘↵ saves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submits]);
  const formValid = useMemo(
    () => (edit.form ? descriptorFor(edit.form.base, edit.values, edit.changed).ok : true),
    [edit.form, edit.values, edit.changed]
  );
  const canSave =
    edit.form !== null
      ? edit.changed.length > 0 &&
        Boolean((edit.values.title ?? "").trim()) &&
        formValid &&
        !edit.form.refusal &&
        !edit.form.saving &&
        !held
      : edit.text !== null
        ? edit.textChanged &&
          Boolean(edit.shownText.trim()) &&
          !edit.text.refusal &&
          !edit.text.saving &&
          !held
        : false;
  const cancel = () => {
    // A text put aside by "Corrigir em Detalhes" is not lost by cancelling the form: it comes back.
    const unsaved = edit.form ? edit.changed.length > 0 : edit.dirty;
    if (unsaved) setCancelling("close");
    else edit.close(edit.form ? "edit" : "text");
  };
  const onEditKeys = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!edit.form && !edit.text) return;
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const target = event.target as Element | null;
    // A dialog, a picker's list or a menu answers its own keys (m8: Esc in the language list closes
    // the list, never the form).
    if (target?.closest?.('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]'))
      return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.altKey) {
      event.preventDefault();
      setSubmits((count) => count + 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      escapeEdit();
    }
  };
  // Esc does what "Cancelar" does (S1): a changed edit asks first, a pristine one closes.
  const escapeEdit = () => {
    if (edit.escape() === "dirty") setCancelling("close");
  };
  // What the run guard says, by the run's state (N2, E4).
  const runReason = t(
    hold === "paused"
      ? "sourcePage.inPlaceEdit.runReasonPaused"
      : hold === "needsYou"
        ? "sourcePage.inPlaceEdit.runReasonNeedsYou"
        : "sourcePage.inPlaceEdit.runReason"
  );
  const lockedLine = t(
    hold === "paused"
      ? "sourcePage.inPlaceEdit.lockedPaused"
      : hold === "needsYou"
        ? "sourcePage.inPlaceEdit.lockedNeedsYou"
        : "sourcePage.inPlaceEdit.lockedTop"
  );
  // T243 A3: the reason and when editing returns are said once, in the box where the form starts
  // (`lockedLine`); the footer says only what that box does not: that typed changes stay. With
  // nothing typed it says nothing more ("Nenhuma alteração" is the count line's).
  const waitLine = edit.dirty ? t("sourcePage.inPlaceEdit.waitKept") : null;
  const otherReason = t("sourcePage.inPlaceEdit.otherOpen");
  // T243: one true sentence per run state, for what waits beside the title ("Renomear", the menu's
  // planner): a paused run never ends by itself.
  const waitReason = t(
    hold === "paused"
      ? "sourcePage.inPlaceEdit.renameReasonPaused"
      : hold === "needsYou"
        ? "sourcePage.inPlaceEdit.renameReasonNeedsYou"
        : "sourcePage.inPlaceEdit.renameReasonRun"
  );
  // One edit at a time (M1): while one is open, the others' buttons wait and say why.
  const textBlocked = edit.session.kind !== "none" && edit.session.kind !== "text";
  const formBlocked = edit.session.kind !== "none" && edit.session.kind !== "form";
  const ownText = detail.documents.length > 0;
  // A container's mark may be its summary's, stale because a part changed: the text's line waits
  // until its parts are read, so it never flashes (nor reads the update's route) over a book.
  const partsKnown = !isContainerKind(detail.type) || workbench.read.status !== "loading";
  const staleInfo = partsKnown ? staleText(detail, hasOwnParts(detail, snapshot, workbench)) : null;
  const notesUpdate = snapshot.notesUpdate ?? { status: "idle" as const };
  // Where a writing route is chosen (the strip's "Escolher modelo", the update's no-writer line).
  const chooseModel = () => handlers.onOpen(formatView({ view: "settings", section: "ai" }));
  const updateNotes = () => {
    setAfterSave(null);
    handlers.onUpdateNotes?.();
  };
  const updateShown = !held && (afterSave === detail.id || staleInfo !== null);
  // What the update does to the current notes, said with its numbers on the strip (T243).
  const updateCounts = useMemo(() => notesUpdateCounts(detail), [detail]);
  // "Ver o texto anterior" (E3): "Detalhes", at "Versões anteriores".
  const [earlierAsked, setEarlierAsked] = useState(0);
  // The earlier text a previous note cites, opened there (T243); null: the list alone.
  const [earlierVersion, setEarlierVersion] = useState<string | null>(null);
  const showEarlier = (documentId: string | null = null) => {
    setTab("details");
    setEarlierVersion(documentId);
    setEarlierAsked((count) => count + 1);
  };
  const earlierVersions = useMemo(
    () => new Set(detail.history.filter((item) => !item.isCurrent).map((item) => item.id)),
    [detail.history]
  );
  useEffect(() => {
    if (earlierAsked === 0) return;
    const heading = document.getElementById(ids.earlier);
    heading?.scrollIntoView?.({ block: "start" });
    heading?.focus({ preventScroll: true });
  }, [earlierAsked, ids.earlier]);
  // The tab follows the edit that opens (N1): "Corrigir em Detalhes" opens the form on "Detalhes",
  // and a text put aside comes back on "Conteúdo".
  const [kindSeen, setKindSeen] = useState(edit.session.kind);
  if (kindSeen !== edit.session.kind) {
    setKindSeen(edit.session.kind);
    if (edit.session.kind === "form" && tab !== "details") setTab("details");
    else if (edit.session.kind === "text" && tab !== "content") setTab("content");
  }
  const { onReadNotesRoute } = handlers;
  useEffect(() => {
    if (updateShown) onReadNotesRoute?.();
  }, [updateShown, onReadNotesRoute]);
  // A container shows its workbench only where it means something (D1): with a part, a plan, or
  // no text of its own. An imported article with its own text reaches its first section through
  // the page's "…" menu instead.
  const partCount =
    workbench.read.status === "ready"
      ? workbench.read.parts.length + (workbench.read.truncated ? 1 : 0)
      : null;
  // "Gerar notas" on a book that has chapters asks for the chapters that still lack them, each as
  // its own source: never one reading of the whole book's text over them.
  const run = (request: "notes" | "retry") =>
    handlers.onRun(request, container !== null && (partCount ?? 0) > 0 ? { parts: true } : {});
  const reconvert = useSourceReconvert({
    detail,
    edit,
    // A container's parts are unknown while they are read: offered once it is known to have none.
    hasParts: container !== null && partCount !== 0,
    ...(reconvertSource ? { call: reconvertSource } : {})
  });
  // While the parts are read, a page asked on its parts keeps the tab (an address anchored there);
  // once they are read, the predicate decides. The planner, opened from the "…" menu (T242), holds
  // the tab while it is open: a saved plan keeps it (the predicate), a closed planner gives it back.
  const workbenchShown =
    container !== null &&
    ((tab === "parts" && workbench.read.status === "loading") ||
      workbench.panel === "plan" ||
      showsPartsWorkbench({
        partCount,
        hasPlan: (workbench.container?.plan?.entries.length ?? 0) > 0,
        hasOwnText: detail.documents.length > 0
      }));
  // The parts tab went away under the person (its last part deleted, N4): the overview takes its
  // place, and the focus goes with it when it was in the page.
  const [tabLost, setTabLost] = useState(0);
  if (tab === "parts" && !(container !== null && workbenchShown)) {
    setTab("overview");
    setTabLost((count) => count + 1);
  }
  useEffect(() => {
    if (tabLost === 0) return;
    const active = document.activeElement;
    if (active && active !== document.body && !pageRef.current?.contains(active)) return;
    pageRef.current?.querySelector<HTMLElement>('[role="tab"][data-tab="overview"]')?.focus();
  }, [tabLost]);
  // N works only where its button is on screen (its keycap names the key): a part's page, whose
  // book card or line is on every tab, and the container's own parts tab; never while the order
  // editor is open (its fields and buttons hold the page) or while an edit is.
  usePartKey(
    pageRef,
    mode === "full" &&
      !editing &&
      workbench.target !== null &&
      !workbench.ordering &&
      (subject.kind === "part" || (subject.kind === "container" && tab === "parts")),
    workbench.write
  );
  // E¹ (D47 "Keys"): "Editar fonte", where its button and keycap are on screen.
  usePageKey(pageRef, mode === "full" && !editing && !held && tab === "details", "e", openForm);
  const rows = useMemo(
    () => noteRows(detail, readAt, generating, parts),
    [detail, readAt, generating, parts]
  );
  const expectsMore = strip.status === "loading" ? false : model.expectsNotes && generating;
  const visibleOnTab = tab === "overview" ? overviewNotes : tab === "notes" ? notesShown : 0;
  // The notes an update left with the previous text (MNOTES), listed apart on "Notas".
  const previous = useMemo(() => previousNoteRows(detail, parts), [detail, parts]);
  // Each click on the tab's pointer line opens the group and scrolls to it (P4).
  const [revealPrevious, setRevealPrevious] = useState(0);
  const wantedIds = useMemo(
    () =>
      mode === "compact"
        ? []
        : [
            ...rows.slice(0, visibleOnTab).map((row) => row.id),
            ...(tab === "notes" ? previous.rows.map((row) => row.id) : [])
          ],
    [rows, visibleOnTab, mode, tab, previous]
  );
  const wantedKey = wantedIds.join(",");
  const { want } = handlers;
  useEffect(() => want(wantedIds), [wantedKey, want]); // eslint-disable-line react-hooks/exhaustive-deps

  const meta = metaItems(detail, readAt, t);
  const passage = passageOf(anchor);
  const cited = passage ? resolvePassage(detail.documents, passage) : null;

  if (mode === "compact")
    return (
      <article className="min-w-0" data-compact="">
        <h1 className="m-0 mb-1 font-reading text-lg leading-snug font-semibold text-foreground [text-wrap:balance]">
          {detail.title}
        </h1>
        <MetaLine items={meta.slice(0, 2)} className="mb-3 text-xs text-secondary-foreground" />
        <ul className="m-0 grid list-none gap-0.5 p-0">
          {rows.slice(0, 12).map((row) => (
            <li key={row.id}>
              <button
                type="button"
                data-address={row.address}
                data-quick-look={row.address}
                aria-current={row.address === current ? "true" : undefined}
                onClick={() => handlers.onOpen(row.address)}
                className={cn(
                  "relative flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm text-foreground hover:bg-surface-hover",
                  row.address === current &&
                    "bg-surface-selected before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-accent"
                )}
              >
                <ObjectKindGlyph
                  kind="note"
                  size={14}
                  className={cn("mt-[3px] flex-none", objectKindTextClass.note)}
                />
                <span className="min-w-0">{row.title}</span>
              </button>
            </li>
          ))}
        </ul>
      </article>
    );

  const notesCount = rows.length;
  const notesHeading = (
    <h3 className="m-0 text-sm font-semibold text-foreground">
      {t("sourcePage.tabs.notes")}{" "}
      {generating || notesCount > 1 ? (
        <span className="text-xs font-normal text-muted-foreground">
          {generating
            ? t(notesCount === 1 ? "sourcePage.notes.countLiveOne" : "sourcePage.notes.countLive", {
                values: { count: notesCount }
              })
            : t("sourcePage.notes.newestFirst")}
        </span>
      ) : null}
    </h3>
  );
  const empty =
    notesCount === 0 && !expectsMore && strip.status !== "loading" && !generating ? (
      <EmptyState
        className="max-w-(--measure)"
        headline={t("sourcePage.notes.emptyHeadline")}
        {...(model.kind === "none"
          ? {
              action: (
                <Button
                  variant="secondary"
                  disabled={action.status === "pending"}
                  onClick={() => run("notes")}
                >
                  {t("sourcePage.actions.generateNotes")}
                </Button>
              )
            }
          : {})}
      >
        {t("sourcePage.notes.emptyBody")}
      </EmptyState>
    ) : null;
  const rowsView = (
    <SourceNoteRows
      t={t}
      rows={rows.slice(0, visibleOnTab)}
      paths={paths}
      generating={generating}
      expectsMore={generating && (expectsMore || notesCount === 0)}
      onOpen={handlers.onOpen}
    />
  );

  // The workbench's list takes the 600 px text column of the object pages (frame 1a); the editing
  // footer's content keeps to the same column, so its buttons sit under the form (T243).
  const pageColumn = subject.kind === "none" ? "max-w-(--measure)" : "max-w-[37.5rem]";
  const page = (
    <article ref={pageRef} className={cn("min-w-0", pageColumn)} data-source-page="">
      {subject.kind === "part" ? (
        <PartLine
          t={t}
          workbench={workbench}
          partId={subject.partId}
          partNumber={partNumberOf(detail)}
          onOpen={handlers.onOpen}
        />
      ) : null}
      <EditTitle
        t={t}
        title={detail.title}
        edit={edit}
        running={held}
        // A short reason: it is a line under the button, in the header's narrow right column.
        reason={waitReason}
        otherReason={otherReason}
        reasonId={ids.renameReason}
        ids={{
          title: ids.title,
          rename: ids.rename,
          renameLine: ids.renameLine,
          newer: ids.newerTitle
        }}
        headingProps={{ [headerContextAttribute]: workTitleOf(detail) ?? undefined }}
        renameRef={renameButton}
        fieldRef={titleField}
        onEscape={escapeEdit}
        menu={
          handlers.onDelete ? (
            <SourceMenu
              t={t}
              triggerRef={menuRef}
              availability={deleteAvailability({
                deleting: deleting === true,
                starting: action.status === "pending"
              })}
              onDelete={handlers.onDelete}
              running={held}
              waitReason={waitReason}
              {...(container && !workbenchShown && mode === "full"
                ? {
                    addPart: {
                      label: t(addPartKeys[partUnitOf(container)]),
                      onSelect: () => workbench.write()
                    },
                    // T242: the planner of a container with no workbench, in the parts tab.
                    plan: {
                      label: t("sourcePage.plan.open.none"),
                      onSelect: () => {
                        setTab("parts");
                        workbench.openPanel("plan");
                      }
                    }
                  }
                : {})}
            />
          ) : null
        }
      />
      {detail.subtitle ? (
        <p className="m-0 mb-1 text-sm text-secondary-foreground [text-wrap:pretty]">
          {detail.subtitle}
        </p>
      ) : null}
      <MetaLine items={meta} className="mb-5 text-sm text-secondary-foreground" />
      {/* A5: the rename's ask under the meta line, never between the title and its meta. */}
      <RenameAsk t={t} edit={edit} onEscape={escapeEdit} />
      {subject.kind === "part" ? (
        <div className="@min-[760px]:hidden">
          <BookLine t={t} workbench={workbench} />
        </div>
      ) : null}
      {strip.status === "loading" ? (
        <SourceStripSkeleton />
      ) : strip.status === "error" ? (
        <SourceStripError t={t} onRetry={handlers.onRetryStrip} />
      ) : (
        <SourceStrip
          t={t}
          model={model}
          cost={cost}
          action={action}
          actions={{
            onAsk: () =>
              handlers.onOpen(
                formatView({ view: "ask", scope: { kind: "source", id: detail.id } })
              ),
            onRun: run,
            onChooseModel: chooseModel,
            onHistory: showTab ? () => showTab("history") : undefined
          }}
        />
      )}
      {held ? null : afterSave === detail.id ? (
        <AfterSaveStrip
          t={t}
          counts={updateCounts}
          action={notesUpdate}
          route={snapshot.notesRoute}
          // While an edit of this source is open the update waits, with its reason in sight.
          blocked={editing ? otherReason : null}
          onUpdate={updateNotes}
          onLater={() => setAfterSave(null)}
          onChooseModel={chooseModel}
          onRetryRoute={() => handlers.onRetryNotesRoute?.()}
          onShowEarlier={() => showEarlier()}
        />
      ) : staleInfo ? (
        <StaleLine
          t={t}
          counts={updateCounts}
          changedAt={staleInfo.changedAt}
          textPending={staleInfo.textPending}
          action={notesUpdate}
          route={snapshot.notesRoute}
          now={readAt}
          blocked={editing ? otherReason : null}
          onUpdate={updateNotes}
          onChooseModel={chooseModel}
          onRetryRoute={() => handlers.onRetryNotesRoute?.()}
          onShowEarlier={() => showEarlier()}
        />
      ) : null}
      <p role="status" aria-live="polite" className="sr-only" data-edit-announce="">
        {announcement ? t(announcement.key) : ""}
      </p>
      <SourceTabRow
        label={t("sourcePage.tabs.label")}
        value={tab}
        onChange={setTab}
        items={[
          ...(container && workbenchShown
            ? [
                {
                  id: "parts" as const,
                  label: partsTabLabel(container, t),
                  ...(workbench.counts
                    ? {
                        count: workbench.counts.truncated
                          ? `${new Intl.NumberFormat(t.locale).format(workbench.counts.written)}+`
                          : workbench.counts.written
                      }
                    : {})
                }
              ]
            : []),
          { id: "overview", label: t("sourcePage.overview") },
          { id: "notes", label: t("sourcePage.tabs.notes"), count: notesCount },
          {
            id: "connections",
            label: t("sourcePage.tabs.connections"),
            ...connectionsTabCount(t, detail.relations)
          },
          // A container shows "Conteúdo" only when it has its own text (D47).
          ...(container && detail.documents.length === 0
            ? []
            : [{ id: "content" as const, label: t("sourcePage.content") }]),
          { id: "details", label: t("sourcePage.tabs.details") }
        ]}
      >
        {tab === "overview" ? (
          <>
            {generating ? <Hint t={t} firstSource={snapshot.firstSource} /> : null}
            <section className="mb-8">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                {notesHeading}
                <Button
                  variant="secondary"
                  onClick={() => handlers.onOpen(openInMapAddress(detail.id))}
                >
                  <Network aria-hidden="true" />
                  {t("sourcePage.actions.openInMap")}
                </Button>
              </div>
              {empty ?? rowsView}
              {notesCount > overviewNotes ? (
                <Button variant="link" className="mt-2 -ml-3" onClick={() => setTab("notes")}>
                  {t("sourcePage.notes.seeAll", { values: { count: notesCount } })}
                </Button>
              ) : null}
            </section>
            <Summary
              t={t}
              detail={detail}
              model={model}
              stale={staleWithParts(detail, snapshot, workbench, t, handlers.onRefreshSummary)}
            />
          </>
        ) : null}
        {tab === "parts" && container && workbenchShown ? (
          <PartsTab
            t={t}
            workbench={workbench}
            unit={partUnitOf(container)}
            onOpen={handlers.onOpen}
            planLine={
              workbench.container ? (
                <PlanLine
                  t={t}
                  container={workbench.container}
                  unit={partUnitOf(container)}
                  className="mb-3 @min-[760px]:hidden"
                  planOpen={workbench.panel === "plan"}
                  onPlan={() => workbench.openPanel("plan")}
                />
              ) : null
            }
          />
        ) : null}
        {tab === "notes" ? (
          <section className="mb-8">
            <div className="mb-1">{notesHeading}</div>
            <PreviousNotesPointer
              t={t}
              count={previous.rows.length}
              onReveal={() => setRevealPrevious((count) => count + 1)}
            />
            {empty ?? rowsView}
            {notesCount > notesShown ? (
              <Button
                variant="link"
                className="mt-2 -ml-3"
                onClick={() => setNotesShown((count) => count + notesPageSize)}
              >
                {t("sourcePage.notes.showMore", {
                  values: { count: Math.min(notesPageSize, notesCount - notesShown) }
                })}
              </Button>
            ) : null}
            <PreviousNotes
              t={t}
              rows={previous.rows}
              now={readAt}
              open={notesCount === 0}
              reveal={revealPrevious}
              paths={paths}
              onOpen={handlers.onOpen}
              versions={earlierVersions}
              onShowVersion={(documentId) => showEarlier(documentId)}
            />
          </section>
        ) : null}
        {tab === "connections" ? (
          <ConnectionsTab
            t={t}
            detail={detail}
            relationId={anchor?.relation}
            onOpen={handlers.onOpen}
            relationsEpoch={snapshot.relationsEpoch}
          />
        ) : null}
        {tab === "content" ? (
          <>
            {ownText && !edit.text ? (
              <EditBar
                t={t}
                data="text"
                label={t("sourcePage.inPlaceEdit.editText")}
                running={held || textBlocked}
                reason={held ? runReason : otherReason}
                reasonId={ids.textReason}
                onEdit={edit.openText}
                buttonRef={textButton}
              >
                <TranscriptTidyButton
                  t={t}
                  tidy={tidy}
                  unavailable={held || textBlocked}
                  reasonId={ids.textReason}
                />
                <SourceReconvertButton
                  t={t}
                  reconvert={reconvert}
                  unavailable={held || textBlocked}
                  reasonId={ids.textReason}
                />
              </EditBar>
            ) : null}
            {edit.text ? (
              <EditText t={t} edit={edit} running={held} id={ids.editor} />
            ) : (
              <ContentTab
                t={t}
                detail={detail}
                cited={cited}
                asked={passage ? address : null}
                origin={origin}
                onBack={handlers.onBack}
              />
            )}
          </>
        ) : null}
        {tab === "details" ? (
          edit.form ? (
            <EditForm
              t={t}
              edit={edit}
              running={held}
              lockedLine={lockedLine}
              ids={{
                field: ids.field,
                newer: ids.newer,
                flag: ids.flag,
                heading: ids.formHeading
              }}
            />
          ) : (
            <DetailsTab
              t={t}
              detail={detail}
              earlierId={ids.earlier}
              {...(earlierVersion
                ? { openVersion: { id: earlierVersion, asked: earlierAsked } }
                : {})}
              bar={
                <EditBar
                  t={t}
                  data="details"
                  label={t("sourcePage.edit")}
                  // The keycap names E only while E opens the form (not during a rename).
                  {...(editing ? {} : { keyName: "e" })}
                  running={held || formBlocked}
                  reason={held ? runReason : otherReason}
                  reasonId={ids.runReason}
                  onEdit={openForm}
                  buttonRef={editButton}
                  saved={edit.saved}
                />
              }
            />
          )
        ) : null}
      </SourceTabRow>
    </article>
  );
  const footer = (
    <EditFooter
      t={t}
      column={pageColumn}
      edit={edit}
      running={held}
      waitLine={waitLine}
      saveReason={waitReason}
      canSave={canSave}
      onSave={() => setSubmits((count) => count + 1)}
      onSaveAnyway={() => void (edit.form ? saveForm(true) : saveText(true))}
      // The conflict's "Descartar minhas mudanças" asks first, as Cancelar does (A5).
      onDiscard={() =>
        (edit.form ? edit.changed.length > 0 : edit.dirty)
          ? setCancelling("discard")
          : void edit.discard()
      }
      onCancel={cancel}
      onShowField={showField}
    />
  );
  const cancelDialog = cancelling ? (
    <NoteLeaveDialog
      t={t}
      copy={cancelling === "discard" ? sourceDiscardCopy : sourceLeaveCopy}
      onKeepEditing={() => setCancelling(false)}
      onDiscard={() => {
        setCancelling(false);
        if (cancelling === "discard") void edit.discard();
        else edit.close(edit.form ? "edit" : edit.text ? "text" : "rename");
      }}
    />
  ) : null;
  const framed =
    subject.kind === "none" ? (
      <SourceGrid>{page}</SourceGrid>
    ) : (
      <SourceGrid>
        <WorkbenchGrid
          margin={
            subject.kind === "container" ? (
              workbench.container ? (
                <ContainerMargin
                  t={t}
                  container={workbench.container}
                  unit={partUnitOf(workbench.container.type)}
                  showPlan={workbenchShown}
                  planOpen={workbench.panel === "plan"}
                  // The planner opens in the parts tab (T242); an empty book's card has its own door.
                  {...(workbench.rows.length > 0
                    ? {
                        onPlan: () => {
                          setTab("parts");
                          workbench.openPanel("plan");
                        }
                      }
                    : {})}
                />
              ) : null
            ) : (
              <BookCard t={t} workbench={workbench} onOpen={handlers.onOpen} />
            )
          }
        >
          {page}
        </WorkbenchGrid>
      </SourceGrid>
    );
  return (
    <div onKeyDown={onEditKeys} data-source-edit={edit.session.kind}>
      {framed}
      {footer}
      {cancelDialog}
    </div>
  );
}

const addPartKeys = {
  chapters: "sourcePage.actions.addPart.chapters",
  sections: "sourcePage.actions.addPart.sections",
  articles: "sourcePage.actions.addPart.articles"
} as const;

/** A part's own number as its descriptor holds it ("7", "IX"), for the line over its title. */
function partNumberOf(detail: SourceDetail): string | null {
  const descriptor = detail.metadata.descriptor;
  if (!descriptor || typeof descriptor !== "object") return null;
  const values = descriptor as Record<string, unknown>;
  const number = values.chapterNumber ?? values.sectionNumber;
  return typeof number === "string" && number.trim() ? number.trim() : null;
}
