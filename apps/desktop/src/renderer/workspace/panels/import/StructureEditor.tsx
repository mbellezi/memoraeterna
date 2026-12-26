import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from "react";
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ListTree,
  Redo2,
  RotateCcw,
  Split,
  Undo2
} from "lucide-react";
import type { DocumentDivisionKind } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { FileStructurePreview, StructureReadingResult } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Kbd } from "../../../components/ui/kbd";
import { Tooltip } from "../../../components/ui/tooltip";
import {
  FooterPrimary,
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageTitle,
  PlaceLine,
  QuietTag,
  SideSheet
} from "./page-parts";
import { StructureTreeRow } from "./StructureRow";
import {
  ancestorIds,
  applyCutoff,
  boundariesInside,
  canSkip,
  currentCutoff,
  cutoffLevels,
  fixProblem,
  importedCount,
  initialFolded,
  isImported,
  isNotesLater,
  isSkipped,
  mergeTarget,
  mergeWithPrevious,
  move,
  notesLaterCount,
  notesNowText,
  ordinals,
  pageRange,
  rename,
  rowProblems,
  setAllNotesLater,
  setNotesLater,
  setSkipped,
  skippedCount,
  splitAt,
  toCandidate,
  visibleRows,
  type Division
} from "./structure-model";
import {
  differenceLine,
  differencesInside,
  differenceStops,
  identicalSentence,
  pointSentence,
  positionOf,
  readByAi,
  readingDifferences,
  unitFamilyOf,
  unitKindOf,
  useStructureReading,
  type DifferenceStop,
  type ReadingKey,
  type StructureReadingSource
} from "./structure-reading";
import {
  AiGlyph,
  differencesLeft,
  failureSentence,
  ReadingNote,
  ReadingTabs,
  StructureReadingBar,
  tagWords,
  takeLabel,
  takenSentence,
  takeRefusal,
  takeRefusalShort,
  takeTip,
  type TakeAction
} from "./StructureReading";
import { settledTakes, takeOffer, takePoint, takesIn } from "./structure-take";

/** The word a count of imported divisions takes, by the kind the cut-off names. */
export function unitKey(kind: DocumentDivisionKind, count: number): MessageKey {
  const unit =
    kind === "chapter"
      ? "chapter"
      : kind === "article"
        ? "article"
        : kind === "section" || kind === "subsection"
          ? "section"
          : "part";
  return `import.structureEditor.units.${unit}${count === 1 ? "One" : ""}` as MessageKey;
}

/** How long the live region stays empty before a message, so a repeated one is said again. */
const announceDelayMs = 50;

const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement && Boolean(target.closest("input, textarea, select"));

/**
 * One reading's editor state: its edits (the history undo and redo walk), the chosen row, the
 * folded parts, the row being renamed, the notices of its last edits and the rows a fix touched.
 * The automatic reading and the AI's each keep one, so switching tabs loses nothing of either.
 */
interface ReadingState {
  history: Division[][];
  index: number;
  selectedId: string | null;
  folded: Set<string>;
  renaming: string | null;
  notices: string[];
  /** The newest edit was a take: what it did, said alone (the footer joins a problem it made). */
  takenSaid: string | null;
  fixed: ReadonlySet<string>;
}

function readingState(
  start: Division[],
  selectedId?: string,
  keepOpen: readonly string[] = []
): ReadingState {
  return {
    history: [start],
    index: 0,
    selectedId: selectedId ?? start[0]?.id ?? null,
    folded: initialFolded(start, [
      ...(selectedId ? [selectedId] : []),
      ...keepOpen,
      ...rowProblems(start).keys()
    ]),
    renaming: null,
    notices: [],
    takenSaid: null,
    fixed: new Set()
  };
}

/**
 * The structure reading the review may ask for (`structure-reading.ts`): where the structure comes
 * from and the import's plan, whether the panel is shown, and how a Settings entry opens.
 */
export interface StructureEditorReading extends StructureReadingSource {
  /** False while the panel is hidden: the offer is checked again when it shows. */
  active?: boolean;
  /**
   * The stored draft was already edited and kept by the person ("Continuar depois"): its tab is
   * "Atual", not "Automática".
   */
  current?: boolean;
  onOpenSetting?: (address: string) => void;
}

/**
 * "Revisar estrutura" (frames 3a, 3b): the detected structure as one tree. Parts nest and fold
 * (the ones that hold neither the chosen row nor a problem start folded); the chosen row shows its
 * actions with their keys; confidence is shown only when low; a problem that blocks the import is
 * named on its row with the fix it proposes, and the status shows it. The "Trecho" sheet shows the
 * chosen row's text and its first possible boundary, with "Dividir aqui". Keys on a row: ↑ ↓
 * choose, ← → fold and unfold, ↵ renames, Espaço skips or includes; anywhere in the editor outside
 * a text field: ⌘↑ ⌘↓ move the chosen row, ⌘Z and ⌘⇧Z undo and redo, ⌘↵ imports.
 *
 * With `reading`, the person may ask the AI for its own reading (F7): it arrives as a second tab
 * beside the automatic one, each with its own edits, undo, selection and folds; the tab shown is
 * the one "Importar" and "Continuar depois" use.
 */
export function StructureEditor({
  t,
  structure,
  initialDivisions,
  initialSelectedId,
  sourceTitle,
  fileName,
  byline = [],
  modeName,
  estimate,
  notesChoice = false,
  busy = false,
  onImport,
  onBack,
  onLater,
  onEdited,
  failure,
  reading,
  portal = true
}: {
  t: Translator;
  structure: FileStructurePreview;
  initialDivisions?: Division[];
  /** A screen or a test starts on this row (the design's chosen row). */
  initialSelectedId?: string;
  sourceTitle: string;
  fileName?: string;
  /** What the place line says after the title: authorship, page count. */
  byline?: readonly string[];
  /** The import mode's name, for the footer's sentence. */
  modeName: string;
  /**
   * The cost line of a file's import (`ImportEstimate`): the review is where its amount shows. As
   * a function it prices what the AI reads now: the text of the units whose notes are not kept for
   * later (null when a unit's range is unknown: the file's own size then), and whether none is.
   */
  estimate?: ReactNode | ((now: { text: string | null; none: boolean }) => ReactNode);
  /**
   * The import writes notes and relations (its plan asks a writing model): each unit may keep its
   * own for later ("Notas depois"), made and indexed for search all the same.
   */
  notesChoice?: boolean;
  busy?: boolean;
  onImport: (divisions: Division[]) => void;
  onBack?: () => void;
  /** "Continuar depois": the structure waits on the source for review. */
  onLater?: (divisions: Division[]) => void;
  /** Whether the person changed the detected structure (the host's leave guard reads it). */
  onEdited?: (edited: boolean) => void;
  /** What failed, said in the footer; it may carry an action ("Abrir" on a source already saved). */
  failure?: ReactNode;
  /** The AI's reading may be asked for (a book's or a paper's review). */
  reading?: StructureEditorReading;
  /** Tests and the screens tool render the confirmation in place. */
  portal?: boolean;
}) {
  const original = useMemo(() => structure.divisions.map(toCandidate), [structure]);
  const start = initialDivisions ?? original;
  const [states, setStates] = useState<Record<ReadingKey, ReadingState | null>>(() => ({
    auto: readingState(start, initialSelectedId),
    ai: null
  }));
  const [aiReading, setAiReading] = useState<{
    structure: FileStructurePreview;
    original: Division[];
    result: Extract<StructureReadingResult, { ok: true }>;
    /** The model that read it, as the call reports it (else as the offer named it). */
    model: string | null;
  } | null>(null);
  const [activeKey, setActiveKey] = useState<ReadingKey>("auto");
  const key: ReadingKey = activeKey === "ai" && states.ai ? "ai" : "auto";
  const state = states[key]!;
  const { history, index, selectedId, folded, renaming, notices, takenSaid, fixed } = state;
  /** Changes the shown reading's state only. */
  const patch = useCallback(
    (change: (current: ReadingState) => ReadingState) =>
      setStates((current) => ({ ...current, [key]: change(current[key]!) })),
    [key]
  );
  const readingStructure = key === "ai" && aiReading ? aiReading.structure : structure;
  const readingOriginal = key === "ai" && aiReading ? aiReading.original : original;
  const divisions = history[index] ?? readingOriginal;
  const [sheetOpen, setSheetOpen] = useState(true);
  // What the last edits did, said together (3b: "Dividido na p. 79; … agora começa na p. 598."):
  // the two latest, until an edit says nothing or an undo.
  const notice = notices.join(" ");
  const pageRef = useRef<HTMLDivElement>(null);
  // Below 57rem the "Trecho" sheet is a drawer over the list's bottom half: it opens when asked
  // for ("Mostrar trecho", "Dividir"), so the rows and the problem to fix stay in view.
  useLayoutEffect(() => {
    const frame = pageRef.current?.closest<HTMLElement>("[data-import-page]");
    if (frame && frame.clientWidth > 0 && frame.clientWidth < 57 * 16) setSheetOpen(false);
  }, []);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const tabsId = useId();
  const readingPanelId = useId();

  const rows = visibleRows(divisions, folded);
  const numbers = ordinals(divisions);
  const selected = divisions.find((division) => division.id === selectedId) ?? null;
  const problems = rowProblems(divisions);
  const firstProblem = divisions.find((division) => problems.has(division.id)) ?? null;
  const count = importedCount(divisions);
  const skipped = skippedCount(divisions);
  // The units whose notes wait; without the choice (the import writes none) the marks say nothing.
  const notesLater = notesChoice ? notesLaterCount(divisions) : 0;
  const notesNow = count - notesLater;
  const levels = cutoffLevels(divisions);
  const cutoff = currentCutoff(divisions);
  const unitKind = levels.find((level) => level.level === cutoff)?.kind ?? "chapter";
  const unit = t(unitKey(unitKind, count));
  const boundaries = selected ? boundariesInside(readingStructure, selected) : [];
  const canImport = !busy && problems.size === 0;

  // The automatic reading as it stands now (its own edits included): what the AI's is compared to.
  const autoNow = states.auto!.history[states.auto!.index] ?? original;
  const aiNow = states.ai ? (states.ai.history[states.ai.index] ?? aiReading?.original) : null;
  // A stored draft the person already kept is what was there, not the detector's reading.
  const firstName = reading?.current
    ? "import.structureEditor.aiReading.tabCurrent"
    : "import.structureEditor.aiReading.tabAuto";
  const firstInline = reading?.current
    ? "import.structureEditor.aiReading.nameCurrent"
    : "import.structureEditor.aiReading.nameAuto";
  const firstByAi = useMemo(() => readByAi(original), [original]);
  const firstTab = t(firstName);
  const firstInlineName = t(firstInline);

  // One live region says every outcome once (started, ready, same, failed, cancelled); the lines on
  // screen carry no role of their own, so nothing is read twice. It is emptied before each message,
  // so the same message twice in a row (a second failure alike) is said again.
  const [announcement, setAnnouncement] = useState("");
  const announceTimer = useRef<number | null>(null);
  const announce = useCallback((message: string) => {
    setAnnouncement("");
    if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    announceTimer.current = window.setTimeout(() => {
      announceTimer.current = null;
      setAnnouncement(message);
    }, announceDelayMs);
  }, []);
  useEffect(
    () => () => {
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    },
    []
  );
  const [sameSentence, setSameSentence] = useState("");
  const [confirmReplace, setConfirmReplace] = useState(false);
  /** What the bar says of the AI's last reading until the AI tab is opened (null: nothing). */
  const [arrival, setArrival] = useState<string | null>(null);
  /** A new reading the AI tab did not take, in words (it was the same as the first one). */
  const [readingNotice, setReadingNotice] = useState<string | null>(null);
  /**
   * What a key pressed where it does nothing says in the footer ("Vá à diferença com ⌘G…"), for
   * the row chosen then: choosing another row, or any edit or step, takes it away.
   */
  const [keyHintAt, setKeyHint] = useState<{ text: string; at: string | null } | null>(null);
  /** The point the last step went to, by where it starts, in the tab it was taken in. */
  const [stepAt, setStepAt] = useState<{ key: ReadingKey; at: number } | null>(null);
  /** The AI tab holds a reading the person has not opened yet ("nova"). */
  const [aiFresh, setAiFresh] = useState(false);
  /** The rows of the point "Próxima diferença" went to, marked while the chosen row is one of them. */
  const [highlight, setHighlight] = useState<{
    key: ReadingKey;
    ids: ReadonlySet<string>;
  } | null>(null);
  /**
   * A new reading that came back while the AI tab was being edited: it waits beside the tab, and
   * replaces it only once the person says so ("Substituir a aba IA"); "Descartar" drops it.
   */
  const [pending, setPending] = useState<Extract<StructureReadingResult, { ok: true }> | null>(
    null
  );
  const pendingRef = useRef(pending);
  /** The AI tab's edits when the last reading was asked: an edit since then is never lost unasked. */
  const sentAt = useRef<{ history: Division[][]; index: number } | null>(null);
  /** The chosen row's place on screen before an arrival grows the block above it. */
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  // Nothing to read in a file with no divisions: it goes in as one document (`EmptyStructure`).
  const source =
    reading && original.length > 0 ? { origin: reading.origin, plan: reading.plan } : null;
  const offerModel = (offer: { status: string; description?: { reader: { model: string } } }) =>
    offer.status === "available" ? (offer.description?.reader.model ?? null) : null;

  /**
   * An answer the editor takes: one identical to the first reading makes no AI tab ("same"), and
   * leaves an AI tab that is already there as it is (a line says so); another becomes the AI tab,
   * chosen at its first difference. The tab that is open stays open and keeps its folds; its
   * chosen row keeps its place on screen.
   */
  function applyArrival(result: Extract<StructureReadingResult, { ok: true }>): "same" | "arrived" {
    const arrived = result.divisions.map(toCandidate);
    const found = readingDifferences(autoNow, arrived);
    if (found.points.length === 0 && aiReading && states.ai) {
      const said = t("import.structureEditor.aiReading.sameKept", {
        values: { name: firstInlineName }
      });
      setReadingNotice(said);
      setArrival(null);
      announce(said);
      return "arrived";
    }
    if (found.points.length === 0) {
      const sentence = identicalSentence(t, autoNow, {
        inline: firstInlineName,
        unit: (n) => t(unitKey(unitKindOf(autoNow), n))
      });
      setAiReading(null);
      setStates((current) => ({ ...current, ai: null }));
      setActiveKey("auto");
      setSameSentence(sentence);
      setArrival(null);
      setAiFresh(false);
      setHighlight(null);
      announce(sentence);
      return "same";
    }
    const onAiTab = key === "ai";
    const shownRow = selectedId ? rowRefs.current.get(selectedId) : undefined;
    if (!onAiTab && shownRow && selectedId)
      anchor.current = { id: selectedId, top: shownRow.getBoundingClientRect().top };
    setAiReading({
      structure: {
        rootMarkdown: structure.rootMarkdown,
        boundaries: result.boundaries,
        divisions: arrived
      },
      original: arrived,
      result,
      model: result.usage.model ?? offerModel(ai.offer)
    });
    const first = found.points.find((point) => point.ai !== null);
    setStates((current) => ({
      ...current,
      ai: readingState(arrived, first?.ai ?? undefined, first?.rows.ai ?? [])
    }));
    setHighlight(first?.ai ? { key: "ai", ids: new Set(first.rows.ai) } : null);
    const aiCount = importedCount(arrived);
    const words = { count: aiCount, unit: t(unitKey(unitKindOf(arrived), aiCount)) };
    const said = onAiTab
      ? t("import.structureEditor.aiReading.arrivedHere", { values: words })
      : t("import.structureEditor.aiReading.arrived", { values: words });
    setArrival(said);
    setReadingNotice(null);
    setStepAt(null);
    setAiFresh(!onAiTab);
    announce(said);
    return "arrived";
  }

  const ai = useStructureReading(source, {
    active: reading?.active ?? true,
    // The model named is the one the offer named when it was asked.
    onFailed: (reason, cause) => announce(failureSentence(t, reason, offerModel(ai.offer), cause)),
    onArrived: (result) => {
      const sent = sentAt.current;
      sentAt.current = null;
      const tab = states.ai;
      // A title being typed in the AI tab is an edit: it is kept, and counts as one.
      const typing = key === "ai" && tab !== null && tab.renaming !== null;
      if (typing) commitOpenRename();
      // The AI tab was edited while this reading ran: the new one waits beside it, and nothing is
      // dropped until the person chooses.
      if (tab && (typing || (sent && (tab.history !== sent.history || tab.index !== sent.index)))) {
        pendingRef.current = result;
        setPending(result);
        announce(t("import.structureEditor.aiReading.postponed"));
        return true;
      }
      return applyArrival(result) === "arrived";
    }
  });
  const leave = ai.cancelRunning;

  // Where the two readings differ, as each stands now (its own edits included): the rows' tags,
  // the sentence and "Próxima diferença" follow every edit.
  const differences = useMemo(
    () => (aiNow ? readingDifferences(autoNow, aiNow) : null),
    [autoNow, aiNow]
  );
  /** The open tab's rows where the readings still differ (a take on one of them does not hold). */
  const differing = useMemo(
    () => (differences ? new Set(differences.points.flatMap((point) => point.rows[key])) : null),
    [differences, key]
  );

  const runStatus = ai.run.status;

  // Focus never falls to the page (C1): each change of the bar puts it on the control that follows
  // from it, unless it is somewhere else the person chose (the tree, the footer).
  const lastStatus = useRef(runStatus);
  /** "Cancelar leitura" was pressed: the bar goes back to where it was, the focus to its offer. */
  const cancelled = useRef(false);
  useEffect(() => {
    const previous = lastStatus.current;
    lastStatus.current = runStatus;
    const byCancel = cancelled.current;
    cancelled.current = false;
    if (previous === runStatus) return;
    const bar = barRef.current;
    const focused = document.activeElement;
    const inBar = !focused || focused === document.body || Boolean(bar?.contains(focused));
    const pick = (selector: string) => bar?.querySelector<HTMLElement>(selector) ?? null;
    let target: HTMLElement | null;
    if (runStatus === "reading") target = pick("[data-ai-reading-cancel]");
    else if (!inBar) return;
    else if (runStatus === "failed")
      target = pick("[data-ai-reading-retry]") ?? pick("[data-ai-reading-trigger]");
    else if (runStatus === "disclosure")
      target = previous === "failed" ? pick("[data-ai-reading-send]") : null;
    else if (runStatus === "arrived" && previous === "reading" && !byCancel)
      target = pendingRef.current
        ? pick("[data-ai-reading-replace]")
        : (bar?.querySelector<HTMLElement>("[role='tab'][aria-selected='true']") ?? null);
    else target = pick("[data-ai-reading-trigger]");
    if (!target) return;
    target.focus();
    // A dialog that closed in the same turn (the replace confirmation) hands its focus back a beat
    // later, to a control that is gone: the target takes it again.
    const node = target;
    window.requestAnimationFrame(() => {
      if (node.isConnected && document.activeElement === document.body) node.focus();
    });
  }, [runStatus]);

  // The offer turned unavailable while its disclosure was open (a reader changed in Settings): the
  // focus goes to the line that says why, or its link, never to the page.
  const offerStatus = ai.offer.status;
  const lastOffer = useRef(offerStatus);
  useEffect(() => {
    const previous = lastOffer.current;
    lastOffer.current = offerStatus;
    if (previous === offerStatus || runStatus !== "disclosure") return;
    if (offerStatus !== "unavailable" && offerStatus !== "checkFailed") return;
    const bar = barRef.current;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !bar?.contains(focused)) return;
    const line = bar?.querySelector<HTMLElement>(`[data-ai-reading="${offerStatus}"]`);
    (line?.querySelector<HTMLElement>("button") ?? line)?.focus();
  }, [offerStatus, runStatus]);

  // The chosen row stays where it was on screen when the arrival grows the block above it, as far
  // as the page's title allows.
  useLayoutEffect(() => {
    const saved = anchor.current;
    anchor.current = null;
    if (!saved) return;
    const node = rowRefs.current.get(saved.id);
    const viewport = node?.closest<HTMLElement>("[data-radix-scroll-area-viewport]");
    if (!node || !viewport) return;
    const moved = node.getBoundingClientRect().top - saved.top;
    if (Math.abs(moved) < 1) return;
    // Never past the page's head (its place line and title), at a short window too: the heading,
    // and what the place line says of the reading, stay on screen.
    const title = pageRef.current;
    const titleAt = title
      ? title.getBoundingClientRect().top -
        viewport.getBoundingClientRect().top +
        viewport.scrollTop
      : Infinity;
    viewport.scrollTop = Math.min(
      viewport.scrollTop + moved,
      Math.max(viewport.scrollTop, titleAt)
    );
  }, [aiReading]);

  // Edited: an edit in either reading, or the AI's reading itself (leaving would lose it).
  const edited = states.auto!.index > 0 || states.ai !== null;
  useEffect(() => {
    onEdited?.(edited);
  }, [edited, onEdited]);

  /**
   * One edit of the open tab. Its notice joins the last one ("Dividido na p. 79; …"); a take's
   * (`taken`: what it did, said alone) replaces it, as its count of what is left would be stale.
   */
  function commit(next: Division[], message?: string, taken?: string) {
    if (next === divisions) return;
    setHighlight(null);
    setKeyHint(null);
    patch((current) => ({
      ...current,
      history: [...current.history.slice(0, current.index + 1), next],
      index: current.index + 1,
      notices: message ? (taken ? [message] : [...current.notices, message].slice(-2)) : [],
      takenSaid: taken ?? null
    }));
  }
  /**
   * Undo and redo. When the chosen row is not in the list they restore (a take or a split made it,
   * or removed it), the row at its place is chosen and focused instead: the one the step brings
   * back that starts where it did, else the nearest by start. The focus never falls to the page,
   * so ⌘⇧Z, ⌘G and ⌘J keep working.
   */
  function stepHistory(to: number) {
    if (to < 0 || to >= history.length) return;
    const restored = history[to] ?? readingOriginal;
    const gone =
      selectedId && !restored.some((division) => division.id === selectedId)
        ? divisions.find((division) => division.id === selectedId)
        : undefined;
    let land: string | null = null;
    if (gone) {
      const at = positionOf(gone);
      const back = restored.filter(
        (item) => !divisions.some((division) => division.id === item.id)
      );
      const nearest = (list: readonly Division[]) =>
        list.reduce<Division | undefined>(
          (best, item) =>
            !best || Math.abs(positionOf(item) - at) < Math.abs(positionOf(best) - at)
              ? item
              : best,
          undefined
        );
      land =
        (back.find((item) => positionOf(item) === at) ?? nearest(back) ?? nearest(restored))?.id ??
        null;
    }
    // A step pressed outside the tree (the footer's "Desfazer", whose line goes with the notice)
    // puts the focus back on the chosen row; one from a row keeps it where it is unless it went.
    const fromRow = document.activeElement?.getAttribute("role") === "treeitem";
    patch((current) => ({ ...current, index: to, notices: [], takenSaid: null }));
    setKeyHint(null);
    const target = land ?? (fromRow ? null : selectedId);
    if (target) focusRow(target);
  }
  const undo = () => stepHistory(index - 1);
  const redo = () => stepHistory(index + 1);
  const setSelectedId = (id: string | null) => patch((current) => ({ ...current, selectedId: id }));
  const setRenaming = (id: string | null) => patch((current) => ({ ...current, renaming: id }));
  const setFolded = (change: (current: Set<string>) => Set<string>) =>
    patch((current) => ({ ...current, folded: change(current.folded) }));

  /** Selects a row and opens the parts above it; `focusRow` also moves the focus to it. */
  function revealRow(id: string) {
    patch((current) => {
      const list = current.history[current.index] ?? [];
      const parents = ancestorIds(list, id);
      return {
        ...current,
        selectedId: id,
        folded: parents.some((parent) => current.folded.has(parent))
          ? new Set([...current.folded].filter((item) => !parents.includes(item)))
          : current.folded
      };
    });
  }
  function focusRow(id: string) {
    revealRow(id);
    focusOnNextFrame(id);
  }

  function focusOnNextFrame(id: string) {
    window.requestAnimationFrame(() => {
      const node = rowRefs.current.get(id);
      // Enter may already have opened the rename field. Blurring it commits the edit.
      if (node?.contains(document.activeElement) && isTextField(document.activeElement)) return;
      node?.scrollIntoView?.({ block: "nearest" });
      node?.focus();
    });
  }

  /**
   * The title typed in an open rename, kept as an edit of the shown reading (A3: a tab change never
   * drops it). Its field's own blur would do the same; this runs when the field goes without one.
   */
  function commitOpenRename() {
    if (!renaming) return;
    const field = rowRefs.current.get(renaming)?.querySelector("input");
    const title = field?.value;
    const id = renaming;
    patch((current) => {
      const list = current.history[current.index] ?? [];
      const next = title === undefined ? list : rename(list, id, title);
      return next === list
        ? { ...current, renaming: null }
        : {
            ...current,
            history: [...current.history.slice(0, current.index + 1), next],
            index: current.index + 1,
            renaming: null,
            notices: [],
            takenSaid: null
          };
    });
  }

  function chooseReading(next: ReadingKey) {
    if (next === key) return;
    commitOpenRename();
    setActiveKey(next);
    // A tab opened is what the arrival line waited for: the tabs and "nova" say the rest.
    setArrival(null);
    setReadingNotice(null);
    setKeyHint(null);
    if (next === "ai") setAiFresh(false);
  }

  /** The places "Próxima diferença" walks in the open tab, in document order. */
  const walk = useMemo(
    () => (differences ? differenceStops(differences.points, divisions, key) : null),
    [differences, divisions, key]
  );
  /** The stop the chosen row is at: the one the last step went to, else one it is a row of. */
  const here = (() => {
    if (!walk || !selectedId) return -1;
    if (stepAt && stepAt.key === key) {
      const at = walk.stops.findIndex(
        (stop) => stop.point.at === stepAt.at && stop.rows.includes(selectedId)
      );
      if (at >= 0) return at;
    }
    return walk.stops.findIndex((stop) => stop.rows.includes(selectedId));
  })();

  /**
   * Goes to one place where the readings differ: its row in the open tab is chosen and focused,
   * the parts over every row of it unfold (only now, never on arrival), and every row of it is
   * marked while the chosen row is one of them.
   */
  function goToStop(stop: DifferenceStop) {
    const { land, rows: ids } = stop;
    patch((current) => {
      const list = current.history[current.index] ?? [];
      const parents = new Set(ids.flatMap((id) => ancestorIds(list, id)));
      return {
        ...current,
        selectedId: land,
        folded: [...parents].some((parent) => current.folded.has(parent))
          ? new Set([...current.folded].filter((item) => !parents.has(item)))
          : current.folded
      };
    });
    setHighlight({ key, ids: new Set(ids) });
    setStepAt({ key, at: stop.point.at });
    focusOnNextFrame(land);
  }

  /**
   * "Próxima diferença" (⌘G, ⌘⇧G back): the next place in the open tab, cycling; the live region
   * says which one it is ("Diferença 2 de 4"), and when the walk went round.
   */
  function stepDifference(step: 1 | -1) {
    if (!walk) return;
    const { stops } = walk;
    const total = stops.length;
    if (total === 0) return;
    let next: number;
    let wrapped = false;
    if (here >= 0) {
      next = (here + step + total) % total;
      wrapped = total > 1 && (step === 1 ? next < here : next > here);
    } else {
      const order = new Map(divisions.map((division, at) => [division.id, at]));
      const at = selectedId ? (order.get(selectedId) ?? -1) : -1;
      const place = (stop: DifferenceStop) => order.get(stop.land) ?? 0;
      const found =
        step === 1
          ? stops.findIndex((stop) => place(stop) > at)
          : stops.findLastIndex((stop) => place(stop) < at);
      next = found >= 0 ? found : step === 1 ? 0 : total - 1;
    }
    goToStop(stops[next]!);
    setKeyHint(null);
    const values = { at: next + 1, count: total };
    announce(
      t(
        walk.tabOnly
          ? "import.structureEditor.aiReading.stepTab"
          : "import.structureEditor.aiReading.step",
        { values }
      ) +
        (wrapped
          ? t(
              step === 1
                ? "import.structureEditor.aiReading.wrappedFirst"
                : "import.structureEditor.aiReading.wrappedLast"
            )
          : "")
    );
  }

  /**
   * The difference a take acts on: the one the chosen row is at, and only that one (with the
   * selection elsewhere nothing is offered, by the line or by ⌘J). Taking the other reading's
   * version there is one edit of the open tab: ⌘Z undoes it, and the other tab stays as it is.
   */
  const takeTarget = walk && here >= 0 ? (walk.stops[here]?.point ?? null) : null;
  const theirsNow = key === "ai" ? autoNow : aiNow;
  const offer = takeTarget && theirsNow ? takeOffer(takeTarget, key, theirsNow) : null;
  // The take is tried as soon as it is offered: one that would be refused is never offered, its
  // reason is said where the action would be (and by ⌘J).
  const tried = useMemo(
    () =>
      takeTarget && theirsNow
        ? takePoint({
            open: divisions,
            theirs: theirsNow,
            point: takeTarget,
            key,
            newId: () => crypto.randomUUID(),
            takeId: crypto.randomUUID()
          })
        : null,
    [takeTarget, theirsNow, divisions, key]
  );
  const takeWords = offer ? takeLabel(t, offer, firstInlineName) : "";
  // A point that mixes several changes has no take: said where the action would be, and by ⌘J.
  const takeBlocked = !takeTarget
    ? null
    : !offer
      ? t("import.structureEditor.aiReading.takeNone")
      : tried && !tried.ok
        ? takeRefusal(t, tried)
        : null;
  const takeBlockedShort = !takeTarget
    ? null
    : !offer
      ? t("import.structureEditor.aiReading.takeNoneShort")
      : tried && !tried.ok
        ? takeRefusalShort(t, tried)
        : null;
  function takeNow() {
    if (!offer || !tried || !aiNow) return;
    if (!tried.ok) {
      announce(takeRefusal(t, tried));
      return;
    }
    const titles = tried.rows
      .map((id) => tried.divisions.find((division) => division.id === id)?.title ?? "")
      .filter(Boolean);
    const left = readingDifferences(
      key === "auto" ? tried.divisions : autoNow,
      key === "ai" ? tried.divisions : aiNow
    ).points.length;
    // The footer's notice says what it did and what is left, with "Desfazer ⌘Z" (its own status
    // line is read out: the live region says nothing more).
    const said = takenSentence(t, offer, firstInlineName, titles);
    commit(tried.divisions, `${said} ${differencesLeft(t, left)}`, said);
    setStepAt(null);
    // The tab now holds the other reading's point: the arrival line and "nova" have done their part
    // (as a first visit to the AI tab does).
    setArrival(null);
    setAiFresh(false);
    // The focus stays on the row that now holds the point (⌘G goes on from there).
    const focus = tried.rows[0];
    if (focus) focusRow(focus);
  }
  const titlesOf = (list: readonly Division[] | null | undefined, ids: readonly string[]) =>
    ids.flatMap((id) => list?.find((division) => division.id === id)?.title ?? []);
  const takeAction: TakeAction | null =
    offer && takeTarget && tried?.ok
      ? {
          label: takeWords,
          short:
            offer.from === "ai"
              ? t("import.structureEditor.aiReading.takeShort.ai")
              : t("import.structureEditor.aiReading.takeShort.first", {
                  values: { name: firstInlineName }
                }),
          tip: takeTip(
            t,
            offer,
            firstInlineName,
            titlesOf(divisions, takeTarget.rows[key]),
            titlesOf(theirsNow, takeTarget.rows[key === "ai" ? "auto" : "ai"])
          ),
          kind: offer.kind,
          from: offer.from,
          onTake: takeNow
        }
      : null;

  /** "Enviar e pedir leitura": a new reading replaces an edited AI tab only once the person agrees. */
  function requestReading() {
    if (states.ai && states.ai.index > 0) setConfirmReplace(true);
    else sendReading();
  }
  function sendReading() {
    sentAt.current = states.ai ? { history: states.ai.history, index: states.ai.index } : null;
    setArrival(null);
    setReadingNotice(null);
    announce(t("import.structureEditor.aiReading.reading"));
    void ai.send();
  }

  /**
   * The answer held while the AI tab was edited: "Substituir a aba IA" takes it, "Descartar" drops
   * it. The focus, on the line's link that goes, moves to the open tab.
   */
  function settlePending(replace: boolean) {
    const result = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    if (!result) return;
    const fromLine = Boolean(
      document.activeElement?.closest("[data-ai-reading-postponed]") ?? false
    );
    if (fromLine)
      window.requestAnimationFrame(() =>
        barRef.current?.querySelector<HTMLElement>("[role='tab'][aria-selected='true']")?.focus()
      );
    if (!replace) {
      announce(t("import.structureEditor.aiReading.keptTab"));
      return;
    }
    if (applyArrival(result) === "same") ai.settleSame();
  }

  function splitHere() {
    const boundary = boundaries[0];
    if (!selected || !boundary) return;
    const result = splitAt(divisions, selected.id, boundary, crypto.randomUUID());
    commit(
      result.divisions,
      boundary.page !== undefined
        ? t("import.structureEditor.splitDone", { values: { page: boundary.page } })
        : t("import.structureEditor.splitDoneNoPage")
    );
    // The new row is named by the boundary's label: it opens for renaming in place (3b). Its field
    // keeps the focus: a row focus a frame later would blur it and end the rename unchanged.
    if (result.newId !== selected.id) {
      revealRow(result.newId);
      setRenaming(result.newId);
    } else focusRow(result.newId);
  }

  function fix(id: string) {
    const problem = problems.get(id);
    const division = divisions.find((item) => item.id === id);
    if (!problem || !division) return;
    const next = fixProblem(divisions, problem);
    const overlap = problem.code === "overlap" ? problem : null;
    const page =
      overlap?.fix.kind === "start" && overlap.fix.startPage !== undefined
        ? overlap.fix.startPage
        : null;
    commit(
      next,
      overlap?.fix.kind === "skip"
        ? t("import.structureEditor.problem.fixedSkip", {
            values: { title: division.title, parent: overlap.inside.title }
          })
        : page !== null
          ? t("import.structureEditor.problem.fixedOverlap", {
              values: { title: division.title, page }
            })
          : t("import.structureEditor.problem.fixedOther", { values: { title: division.title } })
    );
    patch((current) => ({ ...current, fixed: new Set([...current.fixed, id]) }));
    focusRow(id);
  }

  function moveSelected(id: string, offset: -1 | 1) {
    commit(move(divisions, id, offset));
    focusRow(id);
  }

  function onEditorKey(event: KeyboardEvent<HTMLDivElement>) {
    if (renaming || isTextField(event.target)) return;
    const command = event.metaKey || event.ctrlKey;
    if (!command) return;
    const key = event.key.toLowerCase();
    if (key === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && selectedId) {
      event.preventDefault();
      moveSelected(selectedId, event.key === "ArrowUp" ? -1 : 1);
    } else if (key === "g" && differences && differences.points.length > 0) {
      // As the platform's "find next" (⌘G, ⌘⇧G): the next place the readings differ.
      event.preventDefault();
      stepDifference(event.shiftKey ? -1 : 1);
    } else if (key === "j" && !event.shiftKey && !event.altKey && differences?.points.length) {
      // ⌘J: the other reading's version at the chosen row's difference (no menu, editing or
      // platform key); where it cannot be taken it says why, and away from a difference it says
      // how to get there. Nothing changes in either case.
      event.preventDefault();
      if (offer) takeNow();
      else
        setKeyHint({
          text: takeBlocked ?? t("import.structureEditor.aiReading.takeWhere"),
          at: selectedId
        });
    }
  }

  function onRowKey(event: KeyboardEvent<HTMLDivElement>, id: string) {
    if (renaming || event.metaKey || event.ctrlKey) return;
    const at = rows.findIndex((row) => row.division.id === id);
    const row = rows[at];
    if (event.key === "ArrowUp" && at > 0) {
      event.preventDefault();
      focusRow(rows[at - 1]!.division.id);
    } else if (event.key === "ArrowDown" && at < rows.length - 1) {
      event.preventDefault();
      focusRow(rows[at + 1]!.division.id);
    } else if (event.key === "ArrowLeft" && row?.hasChildren && !folded.has(id)) {
      event.preventDefault();
      setFolded((current) => new Set([...current, id]));
    } else if (event.key === "ArrowRight" && row?.hasChildren && folded.has(id)) {
      event.preventDefault();
      setFolded((current) => new Set([...current].filter((item) => item !== id)));
    } else if (event.key === "Home" && rows[0]) {
      event.preventDefault();
      focusRow(rows[0].division.id);
    } else if (event.key === "End" && rows.length) {
      event.preventDefault();
      focusRow(rows[rows.length - 1]!.division.id);
    } else if (event.key === "Enter") {
      event.preventDefault();
      setRenaming(id);
    } else if (event.key === " ") {
      event.preventDefault();
      const division = divisions.find((item) => item.id === id);
      if (division && canSkip(divisions, division))
        commit(setSkipped(divisions, id, !isSkipped(divisions, division)));
    } else if (notesChoice && !event.altKey && event.key.toLowerCase() === "n") {
      // N: this unit's notes now or later. On a row that is no unit the key does nothing.
      const division = divisions.find((item) => item.id === id);
      if (!division || !isImported(division)) return;
      event.preventDefault();
      commit(setNotesLater(divisions, id, !isNotesLater(division)));
    }
  }

  if (divisions.length === 0 && original.length === 0)
    return (
      <EmptyStructure
        t={t}
        sourceTitle={sourceTitle}
        fileName={fileName}
        modeName={modeName}
        busy={busy}
        onImport={() => onImport([])}
        onBack={onBack}
      />
    );

  const keyHint = keyHintAt && keyHintAt.at === selectedId ? keyHintAt.text : null;
  // The newest edit is a take that made problems (an include whose text another unit holds, on
  // purpose): the footer says both in one line, with "Mostrar" and its undo.
  const madeProblems =
    takenSaid && firstProblem && index > 0
      ? problems.size - rowProblems(history[index - 1] ?? readingOriginal).size
      : 0;
  const status = failure ? (
    <>
      <AlertTriangle aria-hidden="true" />
      <span>{failure}</span>
    </>
  ) : keyHint ? (
    <span>{keyHint}</span>
  ) : firstProblem && madeProblems > 0 ? (
    <>
      <AlertTriangle aria-hidden="true" />
      <span>
        {takenSaid}{" "}
        {madeProblems === 1
          ? t("import.structureEditor.aiReading.takeMadeProblem")
          : t("import.structureEditor.aiReading.takeMadeProblems", {
              values: { count: madeProblems }
            })}
      </span>
      <Button variant="link" size="sm" onClick={() => focusRow(firstProblem.id)}>
        {t("import.structureEditor.showProblem")}
      </Button>
      <span aria-hidden="true">·</span>
      <Button variant="link" size="sm" onClick={undo}>
        {t("import.structureEditor.undo")}
        <Kbd>⌘Z</Kbd>
      </Button>
    </>
  ) : firstProblem ? (
    <>
      <AlertTriangle aria-hidden="true" />
      <span>
        {t(
          problems.size === 1
            ? "import.structureEditor.problemsOne"
            : "import.structureEditor.problems",
          { values: { count: problems.size } }
        )}
      </span>
      <Button variant="link" size="sm" onClick={() => focusRow(firstProblem.id)}>
        {t("import.structureEditor.showProblem")}
      </Button>
    </>
  ) : notice ? (
    <>
      <span>{notice}</span>
      <Button variant="link" size="sm" onClick={undo}>
        {t("import.structureEditor.undo")}
        <Kbd>⌘Z</Kbd>
      </Button>
    </>
  ) : null;

  const twoReadings = aiReading !== null && states.ai !== null;
  // The divisions shown are an AI proposal (its tab, or a draft kept from one and reopened): the
  // place line says the AI read them, with the AI's glyph (A5).
  const shownByAi = key === "ai" || firstByAi;
  const keptModel =
    original
      .flatMap((division) => division.evidence)
      .find((evidence) => evidence.kind === "ai-proposal")?.source ?? null;
  const shownModel = key === "ai" ? (aiReading?.model ?? null) : keptModel;
  /** The first tab is a draft kept from the AI's reading (its own automatic one was not kept). */
  const keptAi = firstByAi && key === "auto";
  const unitOf = (reading: ReadingKey, n: number) =>
    t(unitKey(unitKindOf(reading === "ai" && aiNow ? aiNow : autoNow), n));
  const tagNames = { first: firstTab, firstInline: firstInlineName };
  // Points taken from the other reading that still hold: the place line and the footer say so in
  // words, their rows show it, and the saved divisions keep saying it, each by its own evidence.
  const takes = takesIn(divisions, differing);
  /** What "Continuar depois" and the import take: the open tab, less takes that no longer hold. */
  const kept = () => settledTakes(divisions, differing);
  const takenName = twoReadings ? firstInlineName : t("import.structureEditor.aiReading.nameAuto");
  const mixed =
    [
      takes.ai > 0
        ? takes.ai === 1
          ? t("import.structureEditor.aiReading.mixedAiOne")
          : t("import.structureEditor.aiReading.mixedAi", { values: { count: takes.ai } })
        : null,
      takes.first > 0
        ? takes.first === 1
          ? t("import.structureEditor.aiReading.mixedFirstOne", { values: { name: takenName } })
          : t("import.structureEditor.aiReading.mixedFirst", {
              values: { count: takes.first, name: takenName }
            })
        : null
    ]
      .filter(Boolean)
      .join(", ") || null;
  const footerAi = mixed
    ? t("import.structureEditor.aiReading.footerAiWith", { values: { with: mixed } })
    : t("import.structureEditor.aiReading.footerAi");
  const footerFirst = mixed
    ? t(
        reading?.current
          ? "import.structureEditor.aiReading.footerCurrentWith"
          : "import.structureEditor.aiReading.footerAutoWith",
        { values: { with: mixed } }
      )
    : t(
        reading?.current
          ? "import.structureEditor.aiReading.footerCurrent"
          : "import.structureEditor.aiReading.footerAuto"
      );
  const readingName = !twoReadings
    ? firstByAi
      ? footerAi
      : mixed
        ? footerFirst
        : null
    : key === "ai"
      ? footerAi
      : footerFirst;
  const differenceWords = {
    inline: firstInlineName,
    family: unitFamilyOf(unitKindOf(autoNow))
  };
  // The line names the place a step went to (never before a step: the count and the link only).
  const stepped =
    walk && here >= 0 && stepAt?.key === key && walk.stops[here]?.point.at === stepAt.at
      ? walk.stops[here]!
      : null;
  const position = stepped && walk ? walk.stops.indexOf(stepped) + 1 : null;
  /** How many differences each folded part holds in the open tab. */
  const inside = walk ? differencesInside(walk.stops, divisions) : new Map<string, number>();
  const tabs =
    twoReadings && aiNow ? (
      <ReadingTabs
        t={t}
        id={tabsId}
        active={key}
        labelledBy={`${tabsId}-label`}
        labels={{
          auto: {
            name: firstTab,
            count: `${importedCount(autoNow)} ${unitOf("auto", importedCount(autoNow))}`,
            ai: firstByAi
          },
          ai: {
            name: t("import.structureEditor.aiReading.tabAi"),
            count: `${importedCount(aiNow)} ${unitOf("ai", importedCount(aiNow))}`,
            ai: true,
            fresh: aiFresh
          }
        }}
        onChoose={chooseReading}
      />
    ) : null;
  /** The parts above a row with a problem: folded, such a part shows the problem's mark. */
  const partsWithProblems = new Set(
    [...problems.keys()].flatMap((id) => ancestorIds(divisions, id))
  );
  /** The chosen row is in the tree as shown (else its first row takes the Tab stop). */
  const selectedShown = rows.some((row) => row.division.id === selectedId);
  /** One point left, and the chosen row is not at it (or it is folded out of sight). */
  const away =
    differences?.points.length === 1 &&
    (here < 0 ||
      (() => {
        const land = walk?.stops[0]?.land ?? null;
        return land !== null && !rows.some((row) => row.division.id === land);
      })());
  const readingChoice =
    twoReadings && aiNow && differences ? (
      <div className="mt-2">
        <ReadingNote
          t={t}
          result={aiReading.result}
          points={differences.points.length}
          position={position}
          walk={{ count: walk?.stops.length ?? 0, tabOnly: walk?.tabOnly ?? false }}
          current={stepped ? pointSentence(t, stepped.point.said, differenceWords) : null}
          take={takeAction}
          refused={takeBlocked}
          named={differences.single !== null}
          away={away}
          kind={differences.single?.kind}
          portal={portal}
          onNextDifference={() => {
            const only = differences.points.length === 1 ? walk?.stops[0] : undefined;
            if (only) goToStop(only);
            else stepDifference(1);
          }}
          sentence={
            // Away from the one point, the line keeps its count and names it ("As leituras
            // diferem em 1 ponto: a IA divide …"); at it, the point alone, with its take.
            away && differences.single
              ? t("import.structureEditor.aiReading.compare.onePointNamed", {
                  values: {
                    point: lowerFirst(t, pointSentence(t, differences.single, differenceWords))
                  }
                })
              : differenceLine(t, differences, differenceWords)
          }
        />
      </div>
    ) : null;
  const laterNoteId = `${tabsId}-later`;
  const restoreKeys = (): [MessageKey, MessageKey] =>
    key === "ai"
      ? ["import.structureEditor.aiReading.restore", "import.structureEditor.aiReading.restored"]
      : keptAi
        ? [
            "import.structureEditor.aiReading.restoreKept",
            "import.structureEditor.aiReading.restoredKept"
          ]
        : !twoReadings
          ? ["import.structureEditor.restore", "import.structureEditor.restored"]
          : reading?.current
            ? [
                "import.structureEditor.aiReading.restoreCurrent",
                "import.structureEditor.aiReading.restoredCurrent"
              ]
            : [
                "import.structureEditor.aiReading.restoreAuto",
                "import.structureEditor.aiReading.restoredAuto"
              ];
  const [restoreLabel, restoredNotice] = restoreKeys();

  return (
    <ImportPageFrame
      surface="import-structure"
      onSubmit={() => {
        if (!canImport) return;
        leave();
        onImport(kept());
      }}
      onKeyDown={onEditorKey}
      sheet={
        selected && sheetOpen && selected.markdownStart !== undefined ? (
          <SideSheet
            t={t}
            title={t("import.structureEditor.excerpt")}
            detail={[
              selected.title,
              pageRange(selected) &&
                t("import.structureEditor.pages", { values: { range: pageRange(selected)! } })
            ]
              .filter(Boolean)
              .join(" · ")}
            labelledBy="structure-excerpt"
            onClose={() => setSheetOpen(false)}
          >
            <Excerpt
              t={t}
              text={readingStructure.rootMarkdown}
              division={selected}
              boundary={boundaries[0] ?? null}
              onSplit={splitHere}
            />
          </SideSheet>
        ) : null
      }
      footer={
        <ImportFooter
          {...(status
            ? {
                status,
                statusTone: firstProblem || failure ? ("warning" as const) : ("neutral" as const)
              }
            : {})}
          note={(() => {
            const sentence = (
              <span>
                {t("import.structureEditor.nextBefore")}{" "}
                <strong>
                  {count} {unit}
                </strong>{" "}
                {readingName ? <>{readingName} </> : null}
                <span
                  data-structure-next={notesLater === 0 ? "all" : notesNow > 0 ? "some" : "none"}
                >
                  {notesLater === 0
                    ? t("import.structureEditor.nextAfter", {
                        values: { title: sourceTitle, mode: modeName }
                      })
                    : notesNow > 0
                      ? t("import.structureEditor.nextAfterSome", {
                          values: {
                            title: sourceTitle,
                            mode: modeName,
                            now: notesNow,
                            later: notesLater
                          }
                        })
                      : t("import.structureEditor.nextAfterNone", {
                          values: { title: sourceTitle }
                        })}
                </span>
              </span>
            );
            // Two readings: "Continuar depois" keeps the open one only, said where it can be read.
            const brought = key === "ai" ? takes.first : takes.ai;
            const laterKey = (): MessageKey => {
              const current = Boolean(reading?.current);
              if (brought === 0)
                return key === "ai"
                  ? current
                    ? "import.structureEditor.aiReading.laterTwoCurrent"
                    : "import.structureEditor.aiReading.laterTwo"
                  : current
                    ? "import.structureEditor.aiReading.laterCurrent"
                    : "import.structureEditor.aiReading.laterAuto";
              const one = brought === 1;
              if (key === "ai")
                return current
                  ? one
                    ? "import.structureEditor.aiReading.laterTwoCurrentWithOne"
                    : "import.structureEditor.aiReading.laterTwoCurrentWith"
                  : one
                    ? "import.structureEditor.aiReading.laterTwoWithOne"
                    : "import.structureEditor.aiReading.laterTwoWith";
              return current
                ? one
                  ? "import.structureEditor.aiReading.laterCurrentWithOne"
                  : "import.structureEditor.aiReading.laterCurrentWith"
                : one
                  ? "import.structureEditor.aiReading.laterAutoWithOne"
                  : "import.structureEditor.aiReading.laterAutoWith";
            };
            // With points taken, it says what of the other reading goes with the open one.
            const later =
              twoReadings && onLater ? (
                <span id={laterNoteId} className="block">
                  {t(laterKey(), { values: { count: brought } })}
                </span>
              ) : null;
            const cost =
              typeof estimate === "function"
                ? estimate({
                    text: notesLater > 0 ? notesNowText(structure.rootMarkdown, divisions) : null,
                    none: count > 0 && notesNow === 0
                  })
                : estimate;
            return cost || later ? (
              <div className="grid gap-1.5">
                {sentence}
                {later}
                {cost}
              </div>
            ) : (
              sentence
            );
          })()}
          actions={
            <>
              {onBack ? (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    leave();
                    onBack();
                  }}
                >
                  {t("import.flow.back")}
                </Button>
              ) : null}
              {onLater ? (
                <Button
                  variant="secondary"
                  disabled={busy}
                  className="shrink-0 whitespace-nowrap"
                  {...(twoReadings ? { "aria-describedby": laterNoteId } : {})}
                  onClick={() => {
                    leave();
                    onLater(kept());
                  }}
                >
                  {t("import.structureEditor.later")}
                </Button>
              ) : null}
              <FooterPrimary
                disabled={!canImport}
                onClick={() => {
                  leave();
                  onImport(kept());
                }}
              >
                {t(busy ? "import.flow.importing" : "import.structureEditor.import", {
                  values: { count, unit }
                })}
              </FooterPrimary>
            </>
          }
        />
      }
    >
      {/* Room under the key legend (pb-6): its last line clears the footer at the scroll's end. */}
      <div ref={pageRef} className="relative max-w-[37.5rem] pb-6">
        <PlaceLine icon={shownByAi ? <AiGlyph /> : <BookOpen aria-hidden="true" />}>
          <span
            className="min-w-0 [overflow-wrap:anywhere]"
            data-structure-place=""
            data-read-by={shownByAi ? "ai" : "detector"}
            {...(shownByAi && shownModel ? { "data-model": shownModel } : {})}
          >
            {[
              sourceTitle,
              ...byline,
              fileName,
              shownByAi
                ? keptAi && reading?.current
                  ? shownModel
                    ? t("import.structureEditor.aiReading.readByKept", {
                        values: { model: shownModel }
                      })
                    : t("import.structureEditor.aiReading.readByKeptNoModel")
                  : shownModel
                    ? t("import.structureEditor.aiReading.readBy", {
                        values: { model: shownModel }
                      })
                    : t("import.structureEditor.aiReading.readByAi")
                : t("import.structureEditor.detected")
            ]
              .filter(Boolean)
              .join(" · ")}
            {mixed ? `, ${mixed}` : null}
          </span>
        </PlaceLine>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <PageTitle>{t("import.structureEditor.title")}</PageTitle>
          <QuietTag>
            {t("import.structureEditor.summary", { values: { count, unit } })}
            {skipped > 0
              ? ` · ${t(
                  skipped === 1
                    ? "import.structureEditor.skippedOne"
                    : "import.structureEditor.skipped",
                  { values: { count: skipped } }
                )}`
              : ""}
          </QuietTag>
        </div>
        {reading ? (
          <div ref={barRef} className="mt-2">
            <StructureReadingBar
              t={t}
              offer={ai.offer}
              run={ai.run}
              asked={ai.asked}
              sameSentence={sameSentence}
              kept={firstByAi && !twoReadings ? { model: keptModel } : null}
              arrival={arrival}
              notice={readingNotice}
              postponed={
                pending
                  ? { onReplace: () => settlePending(true), onDiscard: () => settlePending(false) }
                  : null
              }
              tabsLabelId={`${tabsId}-label`}
              tabs={tabs}
              busy={busy}
              panelId={readingPanelId}
              onOpen={ai.open}
              onClose={ai.close}
              onSend={requestReading}
              onCancel={() => {
                cancelled.current = true;
                sentAt.current = null;
                ai.cancel();
                announce(t("import.structureEditor.aiReading.cancelled"));
              }}
              onRecheck={() => void ai.recheck()}
              onOpenSetting={reading.onOpenSetting}
            />
          </div>
        ) : null}
        {/* Every outcome of the reading is said here once, for a screen reader. */}
        <span role="status" aria-live="polite" className="sr-only" data-ai-reading-live="">
          {announcement}
        </span>
        {reading && states.ai ? (
          <ConfirmDialog
            t={t}
            open={confirmReplace}
            onOpenChange={setConfirmReplace}
            title={t("import.structureEditor.aiReading.replaceTitle")}
            description={t("import.structureEditor.aiReading.replaceBody", {
              values: { name: firstTab }
            })}
            confirmLabel={t("import.structureEditor.aiReading.replaceConfirm")}
            portal={portal}
            onConfirm={() => {
              sendReading();
              return null;
            }}
          />
        ) : null}
        {readingChoice}
        <div
          {...(twoReadings
            ? { role: "tabpanel", id: `${tabsId}-panel`, "aria-labelledby": `${tabsId}-${key}` }
            : {})}
        >
          <div className="mt-4">
            <MetaLine>
              <label
                className={cn(
                  "relative inline-flex h-8 items-center gap-2 rounded-md border border-border-strong bg-surface pl-3 pr-8 text-sm",
                  "text-secondary-foreground focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
                )}
              >
                {t("import.structureEditor.onePer")}
                <select
                  value={cutoff}
                  disabled={busy}
                  onChange={(event) => commit(applyCutoff(divisions, Number(event.target.value)))}
                  className="appearance-none border-0 bg-transparent font-medium text-foreground outline-none"
                >
                  {levels.map((level) => (
                    <option key={level.level} value={level.level}>
                      {t(`structure.kinds.${level.kind}` as MessageKey)}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 size-3.5 text-secondary-foreground"
                />
              </label>
              <Tooltip label={t("import.structureEditor.undo")} shortcut="⌘Z">
                <Button
                  variant="ghost"
                  aria-label={t("import.structureEditor.undo")}
                  disabled={busy || index === 0}
                  onClick={undo}
                >
                  <Undo2 aria-hidden="true" />
                  <Kbd>⌘Z</Kbd>
                </Button>
              </Tooltip>
              <Tooltip label={t("import.structureEditor.redo")} shortcut="⌘⇧Z">
                <Button
                  variant="ghost"
                  aria-label={t("import.structureEditor.redo")}
                  disabled={busy || index >= history.length - 1}
                  onClick={redo}
                >
                  <Redo2 aria-hidden="true" />
                  <Kbd>⌘⇧Z</Kbd>
                </Button>
              </Tooltip>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  commit(readingOriginal, t(restoredNotice));
                  setSelectedId(readingOriginal[0]?.id ?? null);
                }}
              >
                <RotateCcw aria-hidden="true" />
                {t(restoreLabel)}
              </Button>
            </MetaLine>
          </div>

          {notesChoice && count > 0 ? (
            // The question the review asks of a long file: whose notes the AI writes now. Every
            // unit is made and indexed either way.
            <div
              role="group"
              aria-label={t("import.structureEditor.notesLine", {
                values: { now: notesNow, total: count, unit }
              })}
              data-notes-line={notesLater === 0 ? "all" : notesNow > 0 ? "some" : "none"}
              className="mt-4 grid gap-1"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="m-0 text-sm font-medium text-foreground">
                  {t("import.structureEditor.notesLine", {
                    values: { now: notesNow, total: count, unit }
                  })}
                </p>
                <span className="inline-flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy || notesLater === 0}
                    onClick={() => commit(setAllNotesLater(divisions, false))}
                  >
                    {t("import.structureEditor.notesAllNow")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy || notesNow === 0}
                    onClick={() => commit(setAllNotesLater(divisions, true))}
                  >
                    {t("import.structureEditor.notesAllLater")}
                  </Button>
                </span>
              </div>
              <p className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
                {t("import.structureEditor.notesLineHint")}
              </p>
            </div>
          ) : null}
          <div
            role="tree"
            aria-label={t("import.structureEditor.title")}
            className="mt-4 border-t border-border"
          >
            {rows.map((row) => {
              const { division } = row;
              const active = division.id === selectedId;
              return (
                <StructureTreeRow
                  key={division.id}
                  t={t}
                  row={row}
                  ordinal={numbers.get(division.id) ?? ""}
                  active={active}
                  tabbable={active || (!selectedShown && division === rows[0]?.division)}
                  folded={folded.has(division.id)}
                  fixed={fixed.has(division.id)}
                  problem={problems.get(division.id)}
                  difference={(() => {
                    const tag = differences?.tags[key].get(division.id);
                    return tag ? tagWords(t, tag, tagNames) : undefined;
                  })()}
                  inside={
                    row.hasChildren && folded.has(division.id) ? (inside.get(division.id) ?? 0) : 0
                  }
                  problemInside={
                    row.hasChildren && folded.has(division.id) && partsWithProblems.has(division.id)
                  }
                  take={active && takeTarget ? takeAction : null}
                  takeRefused={active && takeTarget ? takeBlockedShort : null}
                  taken={(() => {
                    const from = takes.rows.get(division.id);
                    return from ? { from, name: firstInlineName } : null;
                  })()}
                  // The chosen row is of the group too (its own tint wins): the journey reads it so.
                  grouped={
                    highlight !== null &&
                    highlight.key === key &&
                    highlight.ids.has(division.id) &&
                    selectedId !== null &&
                    highlight.ids.has(selectedId)
                  }
                  renaming={renaming === division.id}
                  canSplit={boundaries.length > 0}
                  canMerge={mergeTarget(divisions, division.id) !== null}
                  canSkip={canSkip(divisions, division)}
                  rowRef={(node) => {
                    if (node) rowRefs.current.set(division.id, node);
                    else rowRefs.current.delete(division.id);
                  }}
                  onSelect={() => setSelectedId(division.id)}
                  onKeyDown={(event) => onRowKey(event, division.id)}
                  onToggleFold={() =>
                    setFolded((current) => {
                      const next = new Set(current);
                      if (next.has(division.id)) next.delete(division.id);
                      else next.add(division.id);
                      return next;
                    })
                  }
                  onRenameStart={() => setRenaming(division.id)}
                  onRename={(title) => {
                    commit(rename(divisions, division.id, title));
                    setRenaming(null);
                    focusRow(division.id);
                  }}
                  onRenameCancel={() => {
                    setRenaming(null);
                    focusRow(division.id);
                  }}
                  onSplit={splitHere}
                  onMerge={() => {
                    const target = mergeTarget(divisions, division.id);
                    commit(mergeWithPrevious(divisions, division.id));
                    if (target) focusRow(target.id);
                  }}
                  onMove={(offset) => moveSelected(division.id, offset)}
                  onSkip={(skip) => commit(setSkipped(divisions, division.id, skip))}
                  {...(notesChoice && row.role === "unit"
                    ? {
                        notesLater: isNotesLater(division),
                        onNotesLater: (later: boolean) =>
                          commit(setNotesLater(divisions, division.id, later))
                      }
                    : {})}
                  onFix={() => fix(division.id)}
                />
              );
            })}
          </div>
        </div>
        <p className="m-0 mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-secondary-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            {t("import.structureEditor.keysWalk")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>←</Kbd>
            <Kbd>→</Kbd>
            {t("import.structureEditor.keysFold")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>⌘↑</Kbd>
            <Kbd>⌘↓</Kbd>
            {t("import.structureEditor.keysMove")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↵</Kbd>
            {t("import.structureEditor.keysRename")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>{t("import.structureEditor.spaceKey")}</Kbd>
            {t("import.structureEditor.keysSkip")}
          </span>
          {notesChoice ? (
            <span className="inline-flex items-center gap-1.5">
              <Kbd>N</Kbd>
              {t("import.structureEditor.keysNotes")}
            </span>
          ) : null}
          {differences && differences.points.length > 1 ? (
            <span className="inline-flex items-center gap-1.5">
              <Kbd>⌘G</Kbd>
              <Kbd>⌘⇧G</Kbd>
              {t("import.structureEditor.keysDifference")}
            </span>
          ) : null}
          {twoReadings && differences && differences.points.length > 0 ? (
            <span className="inline-flex items-center gap-1.5">
              <Kbd>⌘J</Kbd>
              {t("import.structureEditor.keysTake")}
            </span>
          ) : null}
        </p>
        {!sheetOpen && selected?.markdownStart !== undefined ? (
          <Button variant="link" className="mt-2" onClick={() => setSheetOpen(true)}>
            <ListTree aria-hidden="true" />
            {t("import.structureEditor.showExcerpt")}
          </Button>
        ) : null}
      </div>
    </ImportPageFrame>
  );
}

/** A sentence put after a colon: its first letter lower-cased ("A IA divide…" → "a IA divide…"). */
const lowerFirst = (t: Translator, sentence: string) =>
  sentence.charAt(0).toLocaleLowerCase(t.locale) + sentence.slice(1);

const headLength = 240;
const tailLength = 320;

/** Cuts text to about `length` characters at the last word boundary, with "…" when it cut. */
function cutAtWord(text: string, length: number): string {
  if (text.length <= length) return text;
  const cut = text.slice(0, length);
  const space = cut.lastIndexOf(" ");
  return `${(space > length * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The "Trecho" sheet's body: the row's first lines and, when the text before its first possible
 * boundary is long, the lines right before the boundary; then the boundary, the text after it,
 * "Dividir aqui" and what it does. A row with no boundary shows its first lines only (3b).
 */
function Excerpt({
  t,
  text,
  division,
  boundary,
  onSplit
}: {
  t: Translator;
  text: string;
  division: Division;
  boundary: { offset: number; page?: number | undefined; label: string } | null;
  onSplit: () => void;
}) {
  const start = division.markdownStart ?? 0;
  const end = boundary?.offset ?? division.markdownEnd ?? start + headLength;
  const before = text.slice(start, end).trim();
  const head =
    before.length <= headLength * 2
      ? cutAtWord(before, headLength * 2)
      : `${cutAtWord(before, headLength)} […] ${before.slice(before.length - headLength).replace(/^\S*\s/, "")}`;
  // The text after the boundary ends where the row ends: never the next row's lines.
  const tailEnd = Math.min(
    boundary ? boundary.offset + tailLength * 2 : 0,
    division.markdownEnd ?? Number.POSITIVE_INFINITY
  );
  const tail = boundary ? cutAtWord(text.slice(boundary.offset, tailEnd).trim(), tailLength) : "";
  return (
    <div className="grid gap-4">
      <p className="m-0 text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground">
        {division.startPage !== undefined
          ? t("import.structureEditor.excerptStartPage", { values: { page: division.startPage } })
          : t("import.structureEditor.excerptStart")}
      </p>
      <p className="m-0 font-reading text-base leading-7 text-foreground [overflow-wrap:anywhere]">
        {head}
      </p>
      {boundary ? (
        <>
          <p
            className={cn(
              "m-0 flex items-center gap-2 text-xs text-accent before:h-px before:flex-1",
              "before:border-t before:border-dashed before:border-border-strong after:h-px after:flex-1 after:border-t after:border-dashed after:border-border-strong"
            )}
          >
            {boundary.page !== undefined
              ? t("import.structureEditor.boundaryPage", { values: { page: boundary.page } })
              : t("import.structureEditor.boundary")}
          </p>
          <p className="m-0 line-clamp-3 font-reading text-base leading-7 text-foreground @min-[57rem]/import:line-clamp-6">
            {tail}
          </p>
          <div>
            <Button variant="secondary" onClick={onSplit}>
              <Split aria-hidden="true" />
              {t("import.structureEditor.splitHere")}
            </Button>
          </div>
          <p className="m-0 text-sm leading-6 text-secondary-foreground">
            {t("import.structureEditor.splitHint", { values: { label: boundary.label } })}
          </p>
        </>
      ) : null}
    </div>
  );
}

/** A file with nothing to divide: it goes in as one document, with the footer that does that. */
function EmptyStructure({
  t,
  sourceTitle,
  fileName,
  modeName,
  busy,
  onImport,
  onBack
}: {
  t: Translator;
  sourceTitle: string;
  fileName: string | undefined;
  modeName: string;
  busy: boolean;
  onImport: () => void;
  onBack: (() => void) | undefined;
}) {
  return (
    <ImportPageFrame
      surface="import-structure"
      onSubmit={() => !busy && onImport()}
      footer={
        <ImportFooter
          note={
            <span>
              {t("import.structureEditor.noneNext")} <strong>{modeName}</strong>
            </span>
          }
          actions={
            <>
              {onBack ? (
                <Button variant="ghost" disabled={busy} onClick={onBack}>
                  {t("import.flow.back")}
                </Button>
              ) : null}
              <FooterPrimary disabled={busy} onClick={onImport}>
                {t("import.structureEditor.noneImport")}
              </FooterPrimary>
            </>
          }
        />
      }
    >
      <div className="grid max-w-[37.5rem] gap-3">
        <PlaceLine icon={<BookOpen aria-hidden="true" />}>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {[sourceTitle, fileName].filter(Boolean).join(" · ")}
          </span>
        </PlaceLine>
        <PageTitle>{t("import.structureEditor.noneTitle")}</PageTitle>
        <p className="m-0 max-w-(--measure) text-base leading-7 text-secondary-foreground">
          {t("import.structureEditor.noneBody")}
        </p>
      </div>
    </ImportPageFrame>
  );
}
