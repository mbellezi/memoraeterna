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
  isSkipped,
  mergeTarget,
  mergeWithPrevious,
  move,
  ordinals,
  pageRange,
  rename,
  rowProblems,
  setSkipped,
  skippedCount,
  splitAt,
  toCandidate,
  visibleRows,
  type Division
} from "./structure-model";
import {
  compareReadings,
  comparisonSentence,
  differingUnits,
  readByAi,
  unitKindOf,
  useStructureReading,
  type ReadingKey,
  type StructureReadingSource
} from "./structure-reading";
import { AiGlyph, ReadingNote, ReadingTabs, StructureReadingBar } from "./StructureReading";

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
  busy = false,
  onImport,
  onBack,
  onLater,
  onEdited,
  failure,
  reading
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
  /** The cost line of a file's import (`ImportEstimate`): the review is where its amount shows. */
  estimate?: ReactNode;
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
  const { history, index, selectedId, folded, renaming, notices, fixed } = state;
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

  const [announcement, setAnnouncement] = useState("");
  // Nothing to read in a file with no divisions: it goes in as one document (`EmptyStructure`).
  const source =
    reading && original.length > 0 ? { origin: reading.origin, plan: reading.plan } : null;
  const ai = useStructureReading(source, {
    active: reading?.active ?? true,
    onArrived: (result) => {
      const arrived = result.divisions.map(toCandidate);
      if (compareReadings(autoNow, arrived).identical) {
        setAnnouncement(
          comparisonSentence(t, compareReadings(autoNow, arrived), t(firstInline), (_, n) =>
            t(unitKey(unitKindOf(autoNow), n))
          )
        );
        return false;
      }
      setAiReading({
        structure: {
          rootMarkdown: structure.rootMarkdown,
          boundaries: result.boundaries,
          divisions: arrived
        },
        original: arrived,
        result,
        model:
          result.usage.model ??
          (ai.offer.status === "available" ? ai.offer.description.reader.model : null)
      });
      // Its tab opens on what differs: those parts unfolded, the first such row chosen.
      const differing = differingUnits(autoNow, arrived);
      setStates((current) => ({ ...current, ai: readingState(arrived, differing[0], differing) }));
      setActiveKey("ai");
      const aiCount = importedCount(arrived);
      setAnnouncement(
        t("import.structureEditor.aiReading.arrived", {
          values: { count: aiCount, unit: t(unitKey(unitKindOf(arrived), aiCount)) }
        })
      );
      return true;
    }
  });
  const leave = ai.cancelRunning;

  // Edited: an edit in either reading, or the AI's reading itself (leaving would lose it).
  const edited = states.auto!.index > 0 || states.ai !== null;
  useEffect(() => {
    onEdited?.(edited);
  }, [edited, onEdited]);

  function commit(next: Division[], message?: string) {
    if (next === divisions) return;
    patch((current) => ({
      ...current,
      history: [...current.history.slice(0, current.index + 1), next],
      index: current.index + 1,
      notices: message ? [...current.notices, message].slice(-2) : []
    }));
  }
  const undo = () =>
    index > 0 && patch((current) => ({ ...current, index: current.index - 1, notices: [] }));
  const redo = () =>
    index < history.length - 1 &&
    patch((current) => ({ ...current, index: current.index + 1, notices: [] }));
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
    window.requestAnimationFrame(() => {
      const node = rowRefs.current.get(id);
      node?.scrollIntoView?.({ block: "nearest" });
      node?.focus();
    });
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

  const status = failure ? (
    <>
      <AlertTriangle aria-hidden="true" />
      <span>{failure}</span>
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

  const shownByAi = key === "ai";
  const twoReadings = aiReading !== null && states.ai !== null;
  const unitOf = (reading: ReadingKey, n: number) =>
    t(unitKey(unitKindOf(reading === "ai" && aiNow ? aiNow : autoNow), n));
  const readingChoice =
    twoReadings && aiNow ? (
      <div className="mt-4 grid gap-3">
        <ReadingTabs
          t={t}
          id={tabsId}
          active={key}
          labels={{
            auto: {
              name: t(firstName),
              count: `${importedCount(autoNow)} ${unitOf("auto", importedCount(autoNow))}`,
              ai: firstByAi
            },
            ai: {
              name: t("import.structureEditor.aiReading.tabAi"),
              count: `${importedCount(aiNow)} ${unitOf("ai", importedCount(aiNow))}`,
              ai: true
            }
          }}
          onChoose={(next) => {
            setActiveKey(next);
            setRenaming(null);
          }}
        />
        <ReadingNote
          t={t}
          result={aiReading.result}
          sentence={comparisonSentence(t, compareReadings(autoNow, aiNow), t(firstInline), unitOf)}
        />
      </div>
    ) : null;

  return (
    <ImportPageFrame
      surface="import-structure"
      onSubmit={() => {
        if (!canImport) return;
        leave();
        onImport(divisions);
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
                {t("import.structureEditor.nextAfter", {
                  values: { title: sourceTitle, mode: modeName }
                })}
              </span>
            );
            return estimate ? (
              <div className="grid gap-1.5">
                {sentence}
                {estimate}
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
                  onClick={() => {
                    leave();
                    onLater(divisions);
                  }}
                >
                  {t("import.structureEditor.later")}
                </Button>
              ) : null}
              <FooterPrimary
                disabled={!canImport}
                onClick={() => {
                  leave();
                  onImport(divisions);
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
      <div ref={pageRef} className="relative max-w-[37.5rem]">
        <PlaceLine icon={shownByAi ? <AiGlyph /> : <BookOpen aria-hidden="true" />}>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {[
              sourceTitle,
              ...byline,
              fileName,
              shownByAi && aiReading
                ? aiReading.model
                  ? t("import.structureEditor.aiReading.readBy", {
                      values: { model: aiReading.model }
                    })
                  : t("import.structureEditor.aiReading.readByAi")
                : t("import.structureEditor.detected")
            ]
              .filter(Boolean)
              .join(" · ")}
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
          <div className="mt-3">
            <StructureReadingBar
              t={t}
              offer={ai.offer}
              run={ai.run}
              busy={busy}
              panelId={readingPanelId}
              onOpen={ai.open}
              onClose={ai.close}
              onSend={() => void ai.send()}
              onCancel={ai.cancel}
              onRecheck={() => void ai.recheck()}
              onOpenSetting={reading.onOpenSetting}
            />
            {ai.run.status === "same" ? (
              <p className="m-0 flex items-start gap-1.5 text-sm text-foreground [text-wrap:pretty]">
                <AiGlyph className="mt-0.5 text-secondary-foreground" />
                <span>{announcement}</span>
              </p>
            ) : null}
          </div>
        ) : null}
        {/* What arrives is said once, for a screen reader; the tabs and the sentence show it. */}
        <span role="status" aria-live="polite" className="sr-only">
          {ai.run.status === "arrived" ? announcement : ""}
        </span>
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
                  commit(
                    readingOriginal,
                    t(
                      shownByAi
                        ? "import.structureEditor.aiReading.restored"
                        : "import.structureEditor.restored"
                    )
                  );
                  setSelectedId(readingOriginal[0]?.id ?? null);
                }}
              >
                <RotateCcw aria-hidden="true" />
                {t(
                  shownByAi
                    ? "import.structureEditor.aiReading.restore"
                    : "import.structureEditor.restore"
                )}
              </Button>
            </MetaLine>
          </div>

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
                  tabbable={active || (!selectedId && division === rows[0]?.division)}
                  folded={folded.has(division.id)}
                  fixed={fixed.has(division.id)}
                  problem={problems.get(division.id)}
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
