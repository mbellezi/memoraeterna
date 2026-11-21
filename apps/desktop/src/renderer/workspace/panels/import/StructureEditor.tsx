import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Combine,
  ListTree,
  PencilLine,
  Redo2,
  RotateCcw,
  Split,
  Undo2
} from "lucide-react";
import type { DocumentDivisionKind } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { FileStructurePreview } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { Tooltip } from "../../../components/ui/tooltip";
import {
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageTitle,
  PlaceLine,
  QuietTag,
  SideSheet
} from "./page-parts";
import { Select } from "./primitives";
import {
  applyCutoff,
  blockingProblems,
  boundariesInside,
  currentCutoff,
  cutoffLevels,
  importedCount,
  isSkipped,
  lowConfidence,
  mergeWithPrevious,
  move,
  pageRange,
  problemRowIds,
  rename,
  setSkipped,
  skippedCount,
  splitAt,
  toCandidate,
  visibleRows,
  type Division
} from "./structure-model";

/** The word a count of imported divisions takes, by the kind the cut-off names. */
export function unitKey(kind: DocumentDivisionKind, count: number): MessageKey {
  const unit =
    kind === "chapter" || kind === "part"
      ? "chapter"
      : kind === "article"
        ? "article"
        : kind === "section" || kind === "subsection"
          ? "section"
          : "part";
  return `import.structureEditor.units.${unit}${count === 1 ? "One" : ""}` as MessageKey;
}

const excerptLength = 420;

/**
 * "Revisar estrutura" (frames 3a, 3b): the detected structure as one tree. Parts nest and fold;
 * the chosen row shows its actions with their keys; confidence is shown only when low; a problem
 * that blocks the import is named on its row and in the status, and the primary waits until it is
 * solved. The "Trecho" sheet shows the real text at the chosen row's first possible boundary, with
 * "Dividir aqui". Keys on a row (never in a text field): ↑ ↓ choose, ← → fold and unfold a part,
 * ⌘↑ ⌘↓ move the row, ↵ renames, Espaço skips or includes, ⌘Z and ⌘⇧Z undo and redo.
 */
export function StructureEditor({
  t,
  structure,
  initialDivisions,
  initialSelectedId,
  sourceTitle,
  fileName,
  modeName,
  busy = false,
  onImport,
  onBack,
  failure
}: {
  t: Translator;
  structure: FileStructurePreview;
  initialDivisions?: Division[];
  /** A screen or a test starts on this row (the design's chosen row). */
  initialSelectedId?: string;
  sourceTitle: string;
  fileName?: string;
  /** The import mode's name, for the footer's sentence. */
  modeName: string;
  busy?: boolean;
  onImport: (divisions: Division[]) => void;
  onBack?: () => void;
  failure?: string | null;
}) {
  const original = useMemo(() => structure.divisions.map(toCandidate), [structure]);
  const [history, setHistory] = useState<Division[][]>(() => [initialDivisions ?? original]);
  const [index, setIndex] = useState(0);
  const divisions = history[index] ?? original;
  const [selectedId, setSelectedId] = useState<string | null>(
    () => initialSelectedId ?? (initialDivisions ?? original)[0]?.id ?? null
  );
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());

  const rows = visibleRows(divisions, folded);
  const selected = divisions.find((division) => division.id === selectedId) ?? null;
  const problems = blockingProblems(divisions);
  const problemIds = problemRowIds(divisions);
  const count = importedCount(divisions);
  const skipped = skippedCount(divisions);
  const levels = cutoffLevels(divisions);
  const cutoff = currentCutoff(divisions);
  const unitKind = levels.find((level) => level.level === cutoff)?.kind ?? "chapter";
  const unit = t(unitKey(unitKind, count));
  const boundaries = selected ? boundariesInside(structure, selected) : [];
  const canImport = !busy && problems.length === 0;

  function commit(next: Division[], message?: string) {
    setHistory((current) => [...current.slice(0, index + 1), next]);
    setIndex((current) => current + 1);
    setNotice(message ?? null);
  }
  const undo = () => index > 0 && (setIndex(index - 1), setNotice(null));
  const redo = () => index < history.length - 1 && (setIndex(index + 1), setNotice(null));

  function focusRow(id: string) {
    setSelectedId(id);
    window.requestAnimationFrame(() => rowRefs.current.get(id)?.focus());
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
    focusRow(result.newId);
  }

  function onRowKey(event: KeyboardEvent<HTMLDivElement>, id: string) {
    if (renaming) return;
    const at = rows.findIndex((row) => row.division.id === id);
    const command = event.metaKey || event.ctrlKey;
    const row = rows[at];
    if (command && event.key === "ArrowUp") {
      event.preventDefault();
      commit(move(divisions, id, -1));
      focusRow(id);
    } else if (command && event.key === "ArrowDown") {
      event.preventDefault();
      commit(move(divisions, id, 1));
      focusRow(id);
    } else if (command && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (event.key === "ArrowUp" && at > 0) {
      event.preventDefault();
      focusRow(rows[at - 1]!.division.id);
    } else if (event.key === "ArrowDown" && at < rows.length - 1) {
      event.preventDefault();
      focusRow(rows[at + 1]!.division.id);
    } else if (event.key === "ArrowLeft" && row?.hasChildren && !folded.has(id)) {
      event.preventDefault();
      setFolded(new Set([...folded, id]));
    } else if (event.key === "ArrowRight" && row?.hasChildren && folded.has(id)) {
      event.preventDefault();
      setFolded(new Set([...folded].filter((item) => item !== id)));
    } else if (event.key === "Home" && rows[0]) {
      event.preventDefault();
      focusRow(rows[0].division.id);
    } else if (event.key === "End" && rows.length) {
      event.preventDefault();
      focusRow(rows[rows.length - 1]!.division.id);
    } else if (event.key === "Enter" && !command) {
      event.preventDefault();
      setRenaming(id);
    } else if (event.key === " ") {
      event.preventDefault();
      const division = divisions.find((item) => item.id === id);
      if (division) commit(setSkipped(divisions, id, !isSkipped(division)));
    }
  }

  const status =
    failure ??
    (problems.length > 0
      ? t(
          problems.length === 1
            ? "import.structureEditor.problemsOne"
            : "import.structureEditor.problems",
          { values: { count: problems.length } }
        )
      : notice);

  return (
    <ImportPageFrame
      surface="import-structure"
      sheet={
        selected && sheetOpen && boundaries.length > 0 ? (
          <SideSheet
            t={t}
            title={t("import.structureEditor.excerpt")}
            detail={[selected.title, pageRange(selected)].filter(Boolean).join(" · ")}
            labelledBy="structure-excerpt"
            onClose={() => setSheetOpen(false)}
          >
            <Excerpt
              t={t}
              text={structure.rootMarkdown}
              division={selected}
              boundary={boundaries[0]!}
              onSplit={splitHere}
            />
          </SideSheet>
        ) : null
      }
      footer={
        <ImportFooter
          {...(status
            ? {
                status: (
                  <>
                    {problems.length > 0 || failure ? <AlertTriangle aria-hidden="true" /> : null}
                    <span>{status}</span>
                    {notice && problems.length === 0 && !failure ? (
                      <Button variant="link" size="sm" onClick={undo}>
                        {t("import.structureEditor.undo")}
                        <Kbd>⌘Z</Kbd>
                      </Button>
                    ) : null}
                  </>
                ),
                statusTone:
                  problems.length > 0 || failure ? ("warning" as const) : ("neutral" as const)
              }
            : {})}
          note={
            <span>
              {t("import.structureEditor.next", {
                values: { count, unit, title: sourceTitle, mode: modeName }
              })}
            </span>
          }
          actions={
            <>
              {onBack ? (
                <Button variant="secondary" disabled={busy} onClick={onBack}>
                  {t("import.flow.back")}
                </Button>
              ) : null}
              <Button variant="primary" disabled={!canImport} onClick={() => onImport(divisions)}>
                {t(busy ? "import.flow.importing" : "import.structureEditor.import", {
                  values: { count, unit }
                })}
                <Kbd tone="on-solid">⌘↵</Kbd>
              </Button>
            </>
          }
        />
      }
    >
      <div
        className="max-w-[37.5rem]"
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey) &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            if (canImport) onImport(divisions);
          }
        }}
      >
        <PlaceLine icon={<BookOpen aria-hidden="true" />}>
          <span>
            {[sourceTitle, fileName, t("import.structureEditor.detected")]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </PlaceLine>
        <div className="mt-2 flex flex-wrap items-baseline gap-3">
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
        <div className="mt-4">
          <MetaLine>
            <label className="inline-flex items-center gap-2 text-sm text-secondary-foreground">
              {t("import.structureEditor.onePer")}
              <Select
                value={cutoff}
                disabled={busy}
                onChange={(event) => commit(applyCutoff(divisions, Number(event.target.value)))}
              >
                {levels.map((level) => (
                  <option key={level.level} value={level.level}>
                    {t(`structure.kinds.${level.kind}` as MessageKey)}
                  </option>
                ))}
              </Select>
            </label>
            <Tooltip label={t("import.structureEditor.undo")} shortcut="⌘Z">
              <Button
                variant="ghost"
                aria-label={t("import.structureEditor.undo")}
                disabled={busy || index === 0}
                onClick={undo}
              >
                <Undo2 aria-hidden="true" />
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
              </Button>
            </Tooltip>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                commit(original, t("import.structureEditor.restored"));
                setSelectedId(original[0]?.id ?? null);
              }}
            >
              <RotateCcw aria-hidden="true" />
              {t("import.structureEditor.restore")}
            </Button>
          </MetaLine>
        </div>

        <div
          role="tree"
          aria-label={t("import.structureEditor.title")}
          className="mt-4 border-t border-border"
        >
          {rows.map(({ division, depth, hasChildren, childCount }) => {
            const active = division.id === selectedId;
            const skip = isSkipped(division);
            const problem = problemIds.has(division.id);
            const part = division.kind === "part" && hasChildren;
            const range = pageRange(division);
            return (
              <div key={division.id} role="none">
                <div
                  ref={(node) => {
                    if (node) rowRefs.current.set(division.id, node);
                    else rowRefs.current.delete(division.id);
                  }}
                  role="treeitem"
                  aria-level={depth + 1}
                  aria-selected={active}
                  {...(hasChildren ? { "aria-expanded": !folded.has(division.id) } : {})}
                  tabIndex={active || (!selectedId && division === rows[0]?.division) ? 0 : -1}
                  onClick={() => setSelectedId(division.id)}
                  onKeyDown={(event) => onRowKey(event, division.id)}
                  className={cn(
                    "relative grid min-h-10 cursor-default grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-2 border-b border-border px-2 outline-none",
                    "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
                    active &&
                      !problem &&
                      "bg-surface-selected before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-accent",
                    problem &&
                      "bg-warning-soft before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-warning"
                  )}
                  style={{ paddingLeft: `${0.5 + depth * 1.5}rem` }}
                >
                  <span className="flex items-center justify-center text-secondary-foreground">
                    {hasChildren ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={t(
                          folded.has(division.id)
                            ? "import.structureEditor.unfold"
                            : "import.structureEditor.fold"
                        )}
                        onClick={(event) => {
                          event.stopPropagation();
                          setFolded((current) => {
                            const next = new Set(current);
                            if (next.has(division.id)) next.delete(division.id);
                            else next.add(division.id);
                            return next;
                          });
                        }}
                        className="inline-flex size-6 items-center justify-center rounded hover:bg-surface-hover [&>svg]:size-3.5"
                      >
                        {folded.has(division.id) ? (
                          <ChevronRight aria-hidden="true" />
                        ) : (
                          <ChevronDown aria-hidden="true" />
                        )}
                      </button>
                    ) : problem ? (
                      <AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />
                    ) : null}
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    {renaming === division.id ? (
                      <input
                        autoFocus
                        defaultValue={division.title}
                        aria-label={t("import.structureEditor.renameLabel")}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === "Enter") {
                            commit(rename(divisions, division.id, event.currentTarget.value));
                            setRenaming(null);
                            focusRow(division.id);
                          } else if (event.key === "Escape") {
                            setRenaming(null);
                            focusRow(division.id);
                          }
                        }}
                        onBlur={(event) => {
                          if (renaming === division.id) {
                            commit(rename(divisions, division.id, event.currentTarget.value));
                            setRenaming(null);
                          }
                        }}
                        className="h-8 min-w-0 flex-1 rounded-md border border-accent bg-surface px-2 font-reading text-base text-foreground outline-none"
                      />
                    ) : (
                      <span
                        className={cn(
                          "min-w-0 font-reading text-base [overflow-wrap:anywhere]",
                          part ? "font-semibold" : "",
                          skip
                            ? "text-secondary-foreground line-through decoration-1"
                            : "text-foreground"
                        )}
                      >
                        {division.title}
                      </span>
                    )}
                    {skip ? (
                      <QuietTag>
                        <CircleSlash aria-hidden="true" className="size-3" />
                        {t("import.structureEditor.skippedTag")}
                      </QuietTag>
                    ) : null}
                    {!skip && lowConfidence(division) ? (
                      <QuietTag tone="warning">
                        {t("import.structureEditor.lowConfidence")}
                      </QuietTag>
                    ) : null}
                  </span>
                  <span className="flex items-center gap-3 whitespace-nowrap text-xs tabular-nums text-secondary-foreground">
                    {part
                      ? [`${childCount} ${t(unitKey("chapter", childCount))}`, range]
                          .filter(Boolean)
                          .join(" · ")
                      : range}
                    {skip ? (
                      <Button
                        variant="link"
                        size="sm"
                        tabIndex={-1}
                        onClick={(event) => {
                          event.stopPropagation();
                          commit(setSkipped(divisions, division.id, false));
                        }}
                      >
                        {t("import.structureEditor.include")}
                      </Button>
                    ) : null}
                  </span>
                </div>
                {active && renaming !== division.id ? (
                  <div
                    role="group"
                    aria-label={t("import.structureEditor.rowActions")}
                    className={cn(
                      "relative flex flex-wrap items-center gap-0 border-b border-border",
                      "bg-surface-selected py-1 pr-2 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-accent"
                    )}
                    style={{ paddingLeft: `${2.25 + depth * 1.5}rem` }}
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2"
                      onClick={() => setRenaming(division.id)}
                    >
                      <PencilLine aria-hidden="true" />
                      {t("import.structureEditor.rename")}
                      <Kbd>↵</Kbd>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2"
                      disabled={boundaries.length === 0}
                      onClick={splitHere}
                    >
                      <Split aria-hidden="true" />
                      {t("import.structureEditor.split")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2"
                      disabled={divisions[0]?.id === division.id}
                      onClick={() => {
                        const before = divisions.findIndex((item) => item.id === division.id) - 1;
                        commit(mergeWithPrevious(divisions, division.id));
                        const previous = divisions[before];
                        if (previous) focusRow(previous.id);
                      }}
                    >
                      <Combine aria-hidden="true" />
                      {t("import.structureEditor.merge")}
                    </Button>
                    <Tooltip label={t("import.structureEditor.moveUp")} shortcut="⌘↑">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="px-1.5"
                        aria-label={t("import.structureEditor.moveUp")}
                        onClick={() => commit(move(divisions, division.id, -1))}
                      >
                        <ArrowUp aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    <Tooltip label={t("import.structureEditor.moveDown")} shortcut="⌘↓">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="px-1.5"
                        aria-label={t("import.structureEditor.moveDown")}
                        onClick={() => commit(move(divisions, division.id, 1))}
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2"
                      onClick={() => commit(setSkipped(divisions, division.id, !skip))}
                    >
                      <CircleSlash aria-hidden="true" />
                      {t(skip ? "import.structureEditor.include" : "import.structureEditor.skip")}
                      <Kbd>{t("import.structureEditor.spaceKey")}</Kbd>
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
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
        {!sheetOpen && boundaries.length > 0 ? (
          <Button variant="link" className="mt-2 px-0" onClick={() => setSheetOpen(true)}>
            <ListTree aria-hidden="true" />
            {t("import.structureEditor.showExcerpt")}
          </Button>
        ) : null}
      </div>
    </ImportPageFrame>
  );
}

/** The "Trecho" sheet's body: the start of the row's text, the boundary, and the text after it. */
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
  boundary: { offset: number; page?: number | undefined; label: string };
  onSplit: () => void;
}) {
  const start = division.markdownStart ?? 0;
  const head = text.slice(start, Math.min(boundary.offset, start + excerptLength)).trim();
  const tail = text.slice(boundary.offset, boundary.offset + excerptLength).trim();
  return (
    <div className="grid gap-4">
      <p className="m-0 text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground">
        {division.startPage !== undefined
          ? t("import.structureEditor.excerptStartPage", { values: { page: division.startPage } })
          : t("import.structureEditor.excerptStart")}
      </p>
      <p className="m-0 line-clamp-6 font-reading text-base leading-7 text-foreground">{head}</p>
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
      <p className="m-0 line-clamp-6 font-reading text-base leading-7 text-foreground">{tail}</p>
      <div>
        <Button variant="secondary" onClick={onSplit}>
          <Split aria-hidden="true" />
          {t("import.structureEditor.splitHere")}
        </Button>
      </div>
      <p className="m-0 text-sm leading-6 text-secondary-foreground">
        {t("import.structureEditor.splitHint", { values: { label: boundary.label } })}
      </p>
    </div>
  );
}
