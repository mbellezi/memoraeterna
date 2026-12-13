import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CircleSlash,
  Clock,
  Combine,
  PencilLine,
  Split
} from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { Tooltip } from "../../../components/ui/tooltip";
import { QuietTag } from "./page-parts";
import { AiGlyph, DifferenceChip, TakenMark, type TakeAction } from "./StructureReading";
import type { RowTagKind } from "./structure-reading";
import {
  lowConfidence,
  pageRange,
  type Division,
  type RowProblem,
  type StructureRow as Row
} from "./structure-model";

/** What a problem says on its row, and the words of its fix (frame 3a, P19). */
export function problemCopy(
  t: Translator,
  division: Division,
  problem: RowProblem
): { sentence: string; tag: string | null; fix: string | null } {
  if (problem.code === "overlap") {
    const parent = problem.inside.title;
    const range = pageRange(problem.inside);
    const sentence =
      division.startPage !== undefined && range
        ? t("import.structureEditor.problem.overlap", {
            values: { start: division.startPage, parent, range }
          })
        : t("import.structureEditor.problem.overlapNoPage", { values: { parent } });
    const fix =
      problem.fix.kind === "skip"
        ? t("import.structureEditor.problem.overlapFixSkip")
        : problem.fix.startPage !== undefined
          ? t("import.structureEditor.problem.overlapFix", {
              values: { page: problem.fix.startPage }
            })
          : t("import.structureEditor.problem.overlapFixNoPage", { values: { parent } });
    return {
      sentence,
      tag: t("import.structureEditor.problem.overlapTag", { values: { parent } }),
      fix
    };
  }
  if (problem.code === "duplicate_position")
    return {
      sentence: t("import.structureEditor.problem.duplicate"),
      tag: null,
      fix: t("import.structureEditor.problem.renumber")
    };
  return {
    sentence: t(
      problem.code === "cycle"
        ? "import.structureEditor.problem.cycle"
        : "import.structureEditor.problem.missingParent",
      { values: { title: division.title } }
    ),
    tag: null,
    fix: t("import.structureEditor.problem.toTop")
  };
}

/** One row of the structure tree, with its actions when chosen and its problem's line under it. */
export function StructureTreeRow({
  t,
  row,
  ordinal,
  active,
  tabbable,
  folded,
  fixed,
  problem,
  difference,
  grouped = false,
  inside = 0,
  problemInside = false,
  take,
  takeRefused,
  taken,
  renaming,
  canSplit,
  canMerge,
  canSkip,
  notesLater,
  rowRef,
  onSelect,
  onKeyDown,
  onToggleFold,
  onRenameStart,
  onRename,
  onRenameCancel,
  onSplit,
  onMerge,
  onMove,
  onSkip,
  onNotesLater,
  onFix
}: {
  t: Translator;
  row: Row;
  ordinal: string;
  active: boolean;
  tabbable: boolean;
  folded: boolean;
  fixed: boolean;
  problem: RowProblem | undefined;
  /** What the other reading does here, in words ("a IA divide", "vem de …"), with its glyph. */
  difference?:
    { kind: RowTagKind; label: string; ai: boolean; other?: string | undefined } | undefined;
  /** The row is one of the point "Próxima diferença" went to: every row of it is marked. */
  grouped?: boolean;
  /** Folded, the part holds this many differences: its own row says so ("2 diferenças dentro"). */
  inside?: number;
  /** Folded, the part holds a row with a problem: its own row shows the problem's mark. */
  problemInside?: boolean;
  /** The chosen row is of a difference: taking the other reading's version there (⌘J). */
  take?: TakeAction | null | undefined;
  /** Why that version cannot be taken here, in a few words: it stands where the take would. */
  takeRefused?: string | null | undefined;
  /**
   * The row holds a point taken from the other reading that still agrees with it: the reading it
   * came from, and the first reading's name for its tooltip.
   */
  taken?: { from: "ai" | "first"; name: string } | null | undefined;
  renaming: boolean;
  canSplit: boolean;
  canMerge: boolean;
  canSkip: boolean;
  /**
   * The import writes notes, so a unit may keep its own for later: whether this row does. Absent
   * when the import writes none, or the row is no unit: the row then offers no such choice.
   */
  notesLater?: boolean | undefined;
  rowRef: (node: HTMLDivElement | null) => void;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onToggleFold: () => void;
  onRenameStart: () => void;
  onRename: (title: string) => void;
  onRenameCancel: () => void;
  onSplit: () => void;
  onMerge: () => void;
  onMove: (offset: -1 | 1) => void;
  onSkip: (skipped: boolean) => void;
  onNotesLater?: ((later: boolean) => void) | undefined;
  onFix: () => void;
}) {
  const { division, depth, role, hasChildren, childCount } = row;
  const skip = role === "skipped";
  const heading = role === "heading";
  const range = pageRange(division);
  const copy = problem ? problemCopy(t, division, problem) : null;
  const sentenceId = `structure-problem-${division.id}`;
  const indent = { paddingLeft: `${depth * 1.125}rem` };
  // How the open rename ended (↵ or Esc), so the blur that follows does not decide it again; each
  // new rename starts undecided.
  const done = useRef<"save" | "cancel" | null>(null);
  useEffect(() => {
    if (renaming) done.current = null;
  }, [renaming]);
  // With the take or the notes verb in it, the strip keeps one line: the edit verbs leave their
  // keys to the legend under the tree, and "Unir ao anterior" says "Unir" (its name and tooltip
  // say it whole).
  const compact = Boolean(take || takeRefused) || notesLater !== undefined;
  const notesVerb = t(
    notesLater ? "import.structureEditor.notesNow" : "import.structureEditor.notesLater"
  );
  const unitWord = t(
    `import.structureEditor.units.chapter${childCount === 1 ? "One" : ""}` as MessageKey
  );
  const tint = problem
    ? "bg-warning-soft before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-warning"
    : active
      ? "bg-surface-selected before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-accent"
      : grouped
        ? "bg-accent-soft/50 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-accent/60"
        : "";

  return (
    <div role="none">
      <div
        ref={rowRef}
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={active}
        {...(copy ? { "aria-describedby": sentenceId } : {})}
        {...(hasChildren ? { "aria-expanded": !folded } : {})}
        data-reveal={active ? "true" : undefined}
        data-difference-group={grouped ? "" : undefined}
        tabIndex={tabbable ? 0 : -1}
        onClick={onSelect}
        onKeyDown={onKeyDown}
        className={cn(
          "relative grid min-h-9 scroll-mb-(--import-drawer) cursor-default grid-cols-[1.75rem_2.25rem_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-border pr-2 outline-none",
          "focus-ring-inset",
          tint
        )}
      >
        <span className="flex items-center justify-center text-secondary-foreground">
          {hasChildren ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label={t(
                folded ? "import.structureEditor.unfold" : "import.structureEditor.fold"
              )}
              onClick={(event) => {
                event.stopPropagation();
                onToggleFold();
              }}
              className="inline-flex size-6 items-center justify-center rounded hover:bg-surface-hover [&>svg]:size-3.5"
            >
              {folded ? <ChevronRight aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
            </button>
          ) : null}
        </span>
        <span className="flex justify-end whitespace-nowrap font-reading text-xs tabular-nums text-secondary-foreground">
          {problem ? (
            <AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />
          ) : problemInside ? (
            <span data-problem-inside="">
              <AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />
              <span className="sr-only">{t("import.structureEditor.problemInside")}</span>
            </span>
          ) : (
            ordinal
          )}
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" style={indent}>
          {renaming ? (
            <input
              autoFocus
              defaultValue={division.title}
              aria-label={t("import.structureEditor.renameLabel")}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter") {
                  done.current = "save";
                  onRename(event.currentTarget.value);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  done.current = "cancel";
                  onRenameCancel();
                }
              }}
              onBlur={(event) => {
                // Esc and ↵ already decided; a blur from the input leaving the page must not undo that.
                if (done.current) return;
                onRename(event.currentTarget.value);
              }}
              className="h-8 min-w-0 flex-1 rounded-md border border-accent bg-surface px-2 font-reading text-base text-foreground outline-none"
            />
          ) : null}
          {renaming ? (
            // The field's own keys, as frame 3b prints them beside it.
            <span className="inline-flex flex-none items-center gap-1 text-xs text-secondary-foreground">
              <Kbd>↵</Kbd>
              {t("import.structureEditor.renameSaves")}
              <Kbd>Esc</Kbd>
            </span>
          ) : (
            <span
              className={cn(
                "min-w-0 font-reading text-base [overflow-wrap:anywhere]",
                heading && "font-semibold",
                skip ? "text-secondary-foreground" : "text-foreground"
              )}
            >
              {division.title}
            </span>
          )}
          {taken && !renaming ? <TakenMark t={t} from={taken.from} name={taken.name} /> : null}
          {difference ? (
            <DifferenceChip
              kind={difference.kind}
              label={difference.label}
              ai={difference.ai}
              other={difference.other}
            />
          ) : null}
          {inside > 0 ? (
            <DifferenceChip
              kind="inside"
              label={
                inside === 1
                  ? t("import.structureEditor.aiReading.insideOne")
                  : t("import.structureEditor.aiReading.inside", { values: { count: inside } })
              }
              ai={false}
            />
          ) : null}
          {skip ? (
            <QuietTag>
              <CircleSlash aria-hidden="true" className="size-3" />
              {t("import.structureEditor.skippedTag")}
            </QuietTag>
          ) : null}
          {notesLater ? (
            <span className="contents" data-notes-later="">
              <QuietTag>
                <Clock aria-hidden="true" className="size-3" />
                {t("import.structureEditor.notesLaterTag")}
              </QuietTag>
            </span>
          ) : null}
          {!skip && !heading && lowConfidence(division) ? (
            <QuietTag tone="warning">{t("import.structureEditor.lowConfidence")}</QuietTag>
          ) : null}
          {copy?.tag ? <QuietTag tone="warning">{copy.tag}</QuietTag> : null}
          {fixed && !problem ? <QuietTag>{t("import.structureEditor.fixedTag")}</QuietTag> : null}
        </span>
        <span className="flex items-center whitespace-nowrap text-xs tabular-nums text-secondary-foreground">
          <span>
            {heading ? [`${childCount} ${unitWord}`, range].filter(Boolean).join(" · ") : range}
          </span>
          {skip && canSkip ? (
            <Button
              variant="link"
              size="sm"
              tabIndex={-1}
              className="ml-1.5 underline"
              onClick={(event) => {
                event.stopPropagation();
                onSkip(false);
              }}
            >
              {t("import.structureEditor.include")}
            </Button>
          ) : null}
          {notesLater && onNotesLater ? (
            <Button
              variant="link"
              size="sm"
              tabIndex={-1}
              className="ml-1.5 underline"
              onClick={(event) => {
                event.stopPropagation();
                onNotesLater(false);
              }}
            >
              {t("import.structureEditor.notesNow")}
            </Button>
          ) : null}
        </span>
      </div>
      {copy ? (
        <div
          className={cn(
            "relative grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-border py-1.5 pr-2",
            "bg-warning-soft before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-warning"
          )}
        >
          <span />
          <p
            id={sentenceId}
            className="m-0 text-sm text-foreground [text-wrap:pretty]"
            style={indent}
          >
            {copy.sentence}
          </p>
          {copy.fix ? (
            <Button variant="secondary" size="sm" onClick={onFix}>
              {copy.fix}
            </Button>
          ) : null}
        </div>
      ) : null}
      {active && !renaming ? (
        // Compact (see `compact`), the buttons also sit a little closer.
        <RowActions t={t} depth={depth} tight={compact}>
          {take ? (
            // The other reading's version is not an edit verb: its own group, first, set apart.
            <span
              className="mr-1 inline-flex items-center border-r border-border pr-1"
              data-reading-take-group=""
            >
              <Tooltip label={take.tip} shortcut="⌘J">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={take.onTake}
                  aria-keyshortcuts="Meta+J"
                  aria-label={take.label}
                  data-reading-take=""
                  data-kind={take.kind}
                  data-from={take.from}
                >
                  {take.from === "ai" ? <AiGlyph /> : <ArrowLeftRight aria-hidden="true" />}
                  {/* Short here, so the strip keeps one line: its name and tooltip say it whole. */}
                  {take.short}
                  <Kbd>⌘J</Kbd>
                </Button>
              </Tooltip>
            </span>
          ) : takeRefused ? (
            <span
              className="mr-1.5 inline-flex items-center gap-1.5 border-r border-border py-1 pl-2 pr-3 text-sm text-secondary-foreground"
              data-reading-take-group=""
              data-reading-take-refused-short=""
            >
              <AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />
              {takeRefused}
            </span>
          ) : null}
          <Button variant="ghost" size="sm" onClick={onRenameStart}>
            <PencilLine aria-hidden="true" />
            {t("import.structureEditor.rename")}
            {compact ? null : <Kbd>↵</Kbd>}
          </Button>
          <Button variant="ghost" size="sm" disabled={!canSplit} onClick={onSplit}>
            <Split aria-hidden="true" />
            {t("import.structureEditor.split")}
          </Button>
          <Tooltip
            label={t(canMerge ? "import.structureEditor.merge" : "import.structureEditor.mergeOff")}
          >
            <span className="inline-flex">
              <Button
                variant="ghost"
                size="sm"

                disabled={!canMerge}
                onClick={onMerge}
                {...(compact ? { "aria-label": t("import.structureEditor.merge") } : {})}
              >
                <Combine aria-hidden="true" />
                {t(compact ? "import.structureEditor.mergeShort" : "import.structureEditor.merge")}
              </Button>
            </span>
          </Tooltip>
          {/* The two arrows are one control: they never part across lines. */}
          <span className="inline-flex flex-nowrap items-center gap-0.5">
            <Tooltip label={t("import.structureEditor.moveUp")} shortcut="⌘↑">
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={t("import.structureEditor.moveUp")}
                onClick={() => onMove(-1)}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            </Tooltip>
            <Tooltip label={t("import.structureEditor.moveDown")} shortcut="⌘↓">
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={t("import.structureEditor.moveDown")}
                onClick={() => onMove(1)}
              >
                <ArrowDown aria-hidden="true" />
              </Button>
            </Tooltip>
          </span>
          <Tooltip
            label={t(canSkip ? "import.structureEditor.skip" : "import.structureEditor.skipOff")}
          >
            <span className="inline-flex">
              <Button
                variant="ghost"
                size="sm"

                disabled={!canSkip}
                onClick={() => onSkip(!skip)}
              >
                <CircleSlash aria-hidden="true" />
                {t(skip ? "import.structureEditor.include" : "import.structureEditor.skip")}
                {compact ? null : <Kbd>{t("import.structureEditor.spaceKey")}</Kbd>}
              </Button>
            </span>
          </Tooltip>
          {notesLater !== undefined && onNotesLater ? (
            <Tooltip
              label={`${notesVerb}: ${t(
                notesLater
                  ? "import.structureEditor.notesNowTip"
                  : "import.structureEditor.notesLaterTip"
              )}`}
              shortcut="N"
            >
              {/* Beside the other reading's version the strip has no room for the words: the
                  clock alone, named whole for a screen reader and in its tooltip. */}
              <Button
                variant="ghost"
                size={take || takeRefused ? "iconSm" : "sm"}
                aria-keyshortcuts="N"
                aria-label={notesVerb}
                data-notes-choice={notesLater ? "later" : "now"}
                onClick={() => onNotesLater(!notesLater)}
              >
                <Clock aria-hidden="true" />
                {take || takeRefused ? null : notesVerb}
              </Button>
            </Tooltip>
          ) : null}
        </RowActions>
      ) : null}
    </div>
  );
}

function RowActions({
  t,
  depth,
  tight,
  children
}: {
  t: Translator;
  depth: number;
  tight: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={t("import.structureEditor.rowActions")}
      className={cn(
        "relative flex flex-wrap items-center gap-0.5 border-b border-border bg-surface-selected py-1 pr-2",
        "[&>*]:shrink-0 [&_button]:shrink-0 [&_button]:whitespace-nowrap",
        tight ? "[&_button]:px-1.5" : "[&_button]:px-2",
        "before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-accent"
      )}
      style={{ paddingLeft: `${(tight ? 1.25 : 1.75) + depth * 1.125}rem` }}
    >
      {children}
    </div>
  );
}
