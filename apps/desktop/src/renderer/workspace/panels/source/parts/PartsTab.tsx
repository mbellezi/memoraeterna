import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  ClipboardPaste,
  ListOrdered,
  ListTree,
  RotateCw
} from "lucide-react";
import { formatObjectAddress } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { ErrorState } from "../../../../components/ui/error-state";
import { Input } from "../../../../components/ui/input";
import { Kbd } from "../../../../components/ui/kbd";
import { LoadingState, Skeleton } from "../../../../components/ui/skeleton";
import { Tooltip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/cn";
import { takeContainerLanding } from "../../../add/container-landing";
import { BulkPaste, BulkSeedContext } from "../../import/bulk/BulkPaste";
import type { PartUnit } from "../../import/composer/part-rules";
import { focusIsTheirs } from "../../import/composer/workbench-status";
import { keptPaste, keptSaying, type KeptRow } from "./paste-sessions";
import { Planner, PlannerSeedContext } from "./planner/Planner";
import {
  changedOrder,
  listText,
  orderOutcomeText,
  pagesText,
  rowName,
  sharedNumbers,
  sharedText,
  tabKeys,
  typedChanges,
  type OrderEdit,
  type OrderProblem,
  type OrderStop,
  type PartTarget,
  type WorkbenchRow
} from "./parts-model";
import type { OrderResult, Workbench } from "./use-workbench";
import {
  CountLine,
  FittedTitle,
  focusQuietly,
  ProgressLine,
  RowState,
  WriteButton
} from "./WorkbenchBits";

/**
 * The "Capítulos" tab of a container's Source page (D47 "The workbench", frames 1a-1g): the count
 * and progress line with the page's action, the parts in order with the planned rows on the same
 * grid, "Ordenar capítulos" below, and the empty, loading and error states. The list is labelled by
 * its kicker (the tab's name); each written row is a button named in full and marked
 * `data-part-row="<id>"`, which the part composer focuses after ⌘↵ (`focusPartRow`).
 */

/**
 * The list's columns, shared by every row (each row is a subgrid of the list): number, title, pages,
 * state, the chevron. The number, the pages and the state take their longest content's width and
 * the title takes the rest, so a title is cut only when the row truly has no room (and then at a
 * word, `FittedTitle`). A narrow panel drops the pages first (under 440 px) and the notes count
 * (under 560 px); the state keeps its word at every width. An issue's articles have no number.
 */
function listGrid(unit: PartUnit): string {
  return unit === "articles"
    ? cn(
        "grid grid-cols-[minmax(0,1fr)_auto_1rem] gap-x-2",
        "@min-[440px]:grid-cols-[minmax(0,1fr)_auto_auto_1rem] @min-[560px]:gap-x-2.5"
      )
    : cn(
        "grid grid-cols-[auto_minmax(0,1fr)_auto_1rem] gap-x-2",
        "@min-[440px]:grid-cols-[auto_minmax(0,1fr)_auto_auto_1rem] @min-[560px]:gap-x-2.5"
      );
}
/** A row (and the item that holds it) spans the list and takes its columns. */
const subgridRow = "col-span-full grid grid-cols-subgrid";
/** The pages cell, which a narrow panel leaves out first. */
const pagesCell =
  "hidden whitespace-nowrap text-xs text-muted-foreground tabular-nums @min-[440px]:block";

const emptyTitleKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.empty.title.chapters",
  sections: "sourcePage.parts.empty.title.sections",
  articles: "sourcePage.parts.empty.title.articles"
};
const emptyBodyKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.empty.body.chapters",
  sections: "sourcePage.parts.empty.body.sections",
  articles: "sourcePage.parts.empty.body.articles"
};
const errorKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.error.chapters",
  sections: "sourcePage.parts.error.sections",
  articles: "sourcePage.parts.error.articles"
};
const staleDraftKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.staleDraft.chapters",
  sections: "sourcePage.parts.staleDraft.sections",
  articles: "sourcePage.parts.staleDraft.articles"
};
const whyKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.whyNoAction.chapters",
  sections: "sourcePage.parts.whyNoAction.sections",
  articles: "sourcePage.parts.whyNoAction.articles"
};
const writeNameKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.row.writeName.chapters",
  sections: "sourcePage.parts.row.writeName.sections",
  articles: "sourcePage.parts.row.writeName.articles"
};

export function PartsTab({
  t,
  workbench,
  unit,
  onOpen,
  planLine
}: {
  t: Translator;
  workbench: Workbench;
  /** The unit by the container's own type, known before the parts are read. */
  unit: PartUnit;
  onOpen: (address: string) => void;
  /** The plan's line, drawn above the list when the margin is folded (below 760 px). */
  planLine?: ReactNode;
}) {
  const [ordering, setOrdering] = useState(false);
  // "Ordem salva." once the whole batch is saved: the editor closes and the list reads again.
  const [announced, setAnnounced] = useState<{ serial: number } | null>(null);
  // "Plano guardado: 7 capítulos." after "Guardar plano", "3 capítulos criados." after a paste of
  // many, until the person acts again.
  const [notice, setNotice] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { read, rows, target, counts } = workbench;
  // After a saved plan the focus goes to the page's action, "Escrever capítulo 1" (frame 5c).
  const focusWrite = useRef(false);
  // A book the container entry just created lands here the same way (frame 1b).
  useEffect(() => {
    if (workbench.panel !== null) return;
    const write = listRef.current?.querySelector<HTMLElement>("[data-part-write]");
    // One visible panel claims the mark: a hidden one (another tab, a panel behind) leaves it.
    if (!write || write.closest("[hidden]")) return;
    const landed = workbench.container ? takeContainerLanding(workbench.container.id) : false;
    if (!focusWrite.current && !landed) return;
    focusWrite.current = false;
    // The person's focus (a field, a menu, a dialog, the command palette) is never taken (the
    // focusPartRow rule); the page's own focus opens no tip and shows the kit's one ring (G7).
    if (focusIsTheirs(globalThis.document?.activeElement ?? null)) return;
    focusQuietly(write);
  });
  // Screens only (no provider in the app): a page seeded with contents or a paste opens on it.
  const planSeed = useContext(PlannerSeedContext);
  const bulkSeed = useContext(BulkSeedContext);
  const seededOpen = useRef(false);
  useEffect(() => {
    if (seededOpen.current || workbench.panel !== null || !workbench.container || !target) return;
    const panel = planSeed?.open ? "plan" : bulkSeed?.open ? "bulk" : null;
    if (!panel) return;
    seededOpen.current = true;
    workbench.openPanel(panel);
  });

  if (workbench.panel === "plan" && workbench.container)
    return (
      <Planner
        t={t}
        containerId={workbench.container.id}
        unit={unit}
        containerType={workbench.container.type}
        // The plan as stored when the planner opened (C1), not the page's later reads.
        plan={workbench.planBase?.plan ?? null}
        written={rows.filter((row) => row.kind === "part").length}
        onSave={workbench.savePlan}
        onReload={workbench.reloadContainer}
        onClose={(saved) => {
          setNotice(saved);
          focusWrite.current = saved !== null;
          workbench.closePanel();
        }}
      />
    );
  if (workbench.panel === "bulk" && workbench.container && target && counts)
    return (
      <BulkPaste
        t={t}
        unit={unit}
        container={workbench.container}
        rows={rows}
        head={
          <>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <CountLine t={t} counts={counts} />
            </div>
            <ProgressLine t={t} unit={unit} rows={rows} className="mb-3" />
          </>
        }
        onSaved={() => workbench.retry()}
        onClose={(created) => {
          setNotice(
            created > 0
              ? t(created === 1 ? bulkDoneOneKeys[unit] : bulkDoneKeys[unit], {
                  values: { count: created }
                })
              : null
          );
          focusWrite.current = created > 0;
          workbench.closePanel();
        }}
      />
    );

  if (read.status === "loading" || read.status === "none")
    return (
      <LoadingState t={t} className="max-w-[37.5rem]">
        <span data-workbench-state="loading" hidden />
        <Skeleton className="h-5 w-2/5" />
        {[0, 1, 2, 3, 4].map((index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </LoadingState>
    );
  if (read.status === "error")
    return (
      <ErrorState
        t={t}
        className="max-w-[37.5rem]"
        message={<span data-workbench-state="error">{t(errorKeys[unit])}</span>}
        kept={t("sourcePage.parts.errorKept")}
        retryLabel={t("shell.actions.retry")}
        onRetry={workbench.retry}
      />
    );
  if (!target || !counts) return null;

  const starts = (
    <OtherStarts
      t={t}
      unit={unit}
      hasPlan={Boolean(workbench.container?.plan?.entries.length)}
      onPlan={() => {
        setNotice(null);
        workbench.openPanel("plan");
      }}
      onBulk={() => {
        setNotice(null);
        workbench.openPanel("bulk");
      }}
    />
  );
  // T243: a paste kept half done is said where the paste opens, with the way back in.
  const keptLeft = workbench.container ? keptPaste(workbench.container.id) : [];
  const keptLine =
    keptLeft.length > 0 ? (
      <KeptPasteLine
        t={t}
        unit={unit}
        left={keptLeft}
        written={rows.flatMap((row) =>
          row.kind === "part" ? [{ number: row.number, title: row.title }] : []
        )}
        plan={workbench.container?.plan?.entries.map((entry) => entry.number) ?? []}
        onOpen={() => {
          setNotice(null);
          workbench.openPanel("bulk");
        }}
      />
    ) : null;
  const plannedLine = notice ? (
    <p
      className="m-0 mb-3 flex items-center gap-2 text-sm text-foreground [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-success"
      data-workbench-notice=""
    >
      <Check aria-hidden="true" />
      <span className="[text-wrap:pretty]">{notice}</span>
    </p>
  ) : null;

  if (rows.length === 0)
    return (
      <section
        ref={listRef}
        className="max-w-[37.5rem]"
        data-parts-empty=""
        data-workbench-state="empty"
      >
        <div className="rounded-lg border border-border bg-surface p-5">
          <h3 className="m-0 mb-1.5 font-reading text-lg font-semibold text-foreground [text-wrap:balance]">
            {t(emptyTitleKeys[unit])}
          </h3>
          <p className="m-0 mb-4 text-sm text-secondary-foreground [text-wrap:pretty]">
            {t(emptyBodyKeys[unit])}
          </p>
          <WriteButton t={t} target={target} unit={unit} onWrite={workbench.write} />
          <div className="mt-3">{starts}</div>
          {keptLine}
        </div>
      </section>
    );

  const written = rows.filter((row) => row.kind === "part").length;
  const canOrder = unit !== "articles" && written > 0;

  if (ordering)
    return (
      <OrderEditor
        t={t}
        unit={unit}
        rows={rows}
        onSave={workbench.saveOrder}
        attach={workbench.attachOrderEditor}
        onReload={workbench.retry}
        onClose={(savedAll) => {
          setOrdering(false);
          if (savedAll) setAnnounced((current) => ({ serial: (current?.serial ?? 0) + 1 }));
        }}
      />
    );

  return (
    <section
      ref={listRef}
      className="max-w-[37.5rem]"
      data-parts-list=""
      data-workbench-state="success"
    >
      <p role="status" aria-live="polite" className="sr-only">
        {announced ? <span key={announced.serial}>{t("sourcePage.parts.order.done")}</span> : null}
      </p>
      {planLine}
      <div role="status" aria-live="polite">
        {plannedLine}
      </div>
      {/* The count and the page's action on one line, the strip under them across the list. */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <CountLine t={t} counts={counts} />
        <WriteButton t={t} target={target} unit={unit} onWrite={workbench.write} />
      </div>
      <ProgressLine t={t} unit={unit} rows={rows} className="mb-3" />
      {target.staleDraft ? (
        <StaleDraftLine t={t} unit={unit} target={target} onOpen={workbench.write} />
      ) : null}
      <ul
        aria-label={t(tabKeys[unit])}
        className={cn(listGrid(unit), "m-0 list-none border-t border-border p-0")}
      >
        {rows.map((row) => (
          <li key={row.kind === "part" ? row.id : row.key} className={subgridRow}>
            {row.kind === "part" ? (
              <WrittenRowView t={t} unit={unit} row={row} onOpen={onOpen} />
            ) : (
              <PlannedRowView
                t={t}
                unit={unit}
                row={row}
                target={target}
                onWrite={workbench.write}
              />
            )}
          </li>
        ))}
      </ul>
      <div className="mt-2 mb-1 flex flex-wrap gap-x-2">
        {canOrder ? (
          <Button
            type="button"
            variant="ghost"
            size="compact"
            data-parts-order=""
            onClick={() => {
              setNotice(null);
              setOrdering(true);
            }}
          >
            <ListOrdered aria-hidden="true" />
            {t(
              unit === "sections"
                ? "sourcePage.parts.order.open.sections"
                : "sourcePage.parts.order.open.chapters"
            )}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="compact"
          data-bulk-open=""
          onClick={() => {
            setNotice(null);
            workbench.openPanel("bulk");
          }}
        >
          <ClipboardPaste aria-hidden="true" />
          {t(bulkOpenKeys[unit])}
        </Button>
      </div>
      {keptLine}
    </section>
  );
}

const keptLineKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.bulk.keptLine.chapters",
  sections: "import.bulk.keptLine.sections",
  articles: "import.bulk.keptLine.articles"
};
const keptCountKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.bulk.keptCount.chapters",
  sections: "import.bulk.keptCount.sections",
  articles: "import.bulk.keptCount.articles"
};
const keptCountOneKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.bulk.keptCountOne.chapters",
  sections: "import.bulk.keptCountOne.sections",
  articles: "import.bulk.keptCountOne.articles"
};
const keptLineOneKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.bulk.keptLineOne.chapters",
  sections: "import.bulk.keptLineOne.sections",
  articles: "import.bulk.keptLineOne.articles"
};

/**
 * A paste a partial save kept (T243): one quiet line under the paste's own button, naming the rows
 * still to create, and "Continuar a colagem", which opens it as it was left.
 */
function KeptPasteLine({
  t,
  unit,
  left,
  written,
  plan,
  onOpen
}: {
  t: Translator;
  unit: PartUnit;
  left: readonly KeptRow[];
  /** The book's parts as they are now (R5): a name is said only while its number is still free. */
  written: ReadonlyArray<{ number: string | null; title: string }>;
  /** The plan's numbers: with the written parts, they say whether roman and digits are two (V5). */
  plan: ReadonlyArray<string | null | undefined>;
  onOpen: () => void;
}) {
  const saying = keptSaying(left, written, plan);
  return (
    <p
      className="m-0 mt-2 flex items-start gap-2 text-sm text-secondary-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0"
      data-bulk-kept-line=""
    >
      <ClipboardPaste aria-hidden="true" />
      <span className="min-w-0 [text-wrap:pretty]">
        {saying.names
          ? t((saying.names.length === 1 ? keptLineOneKeys : keptLineKeys)[unit], {
              values: { parts: listText(saying.names, t.locale) }
            })
          : t((saying.count === 1 ? keptCountOneKeys : keptCountKeys)[unit], {
              values: { count: saying.count }
            })}{" "}
        <Button
          type="button"
          variant="link"
          size="sm"
          className="-my-1 align-baseline"
          data-bulk-resume=""
          onClick={onOpen}
        >
          {t("import.bulk.keptOpen")}
        </Button>
      </span>
    </p>
  );
}

const bulkOpenKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.bulk.open.chapters",
  sections: "import.bulk.open.sections",
  articles: "import.bulk.open.articles"
};
const bulkDoneKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.bulk.done.chapters",
  sections: "import.bulk.done.sections",
  articles: "import.bulk.done.articles"
};
const bulkDoneOneKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.bulk.doneOne.chapters",
  sections: "import.bulk.doneOne.sections",
  articles: "import.bulk.doneOne.articles"
};

/**
 * The empty book's two other starts (frame 1b), quiet, on one line under its action: plan from the
 * contents ("Editar plano" when the book has one) and paste many parts at once.
 */
function OtherStarts({
  t,
  unit,
  hasPlan,
  onPlan,
  onBulk
}: {
  t: Translator;
  unit: PartUnit;
  hasPlan: boolean;
  onPlan: () => void;
  onBulk: () => void;
}) {
  return (
    <div className="-ml-2.5 flex flex-wrap gap-x-1 gap-y-1">
      <Button type="button" variant="ghost" size="compact" data-plan-open="" onClick={onPlan}>
        <ListTree aria-hidden="true" />
        {t(hasPlan ? "sourcePage.plan.open.edit" : "sourcePage.plan.open.none")}
      </Button>
      <Button type="button" variant="ghost" size="compact" data-bulk-open="" onClick={onBulk}>
        <ClipboardPaste aria-hidden="true" />
        {t(bulkOpenKeys[unit])}
      </Button>
    </div>
  );
}

/** "Há um rascunho antigo do capítulo 6." with "Abrir": a draft whose slot was written since. */
function StaleDraftLine({
  t,
  unit,
  target,
  onOpen
}: {
  t: Translator;
  unit: PartUnit;
  target: PartTarget;
  onOpen: () => void;
}) {
  return (
    <p
      className="m-0 mb-3 flex flex-wrap items-baseline gap-x-2 text-sm text-secondary-foreground"
      data-stale-draft=""
    >
      <span className="[text-wrap:pretty]">
        {t(staleDraftKeys[unit], { values: { number: target.staleDraft?.number ?? "" } })}
      </span>
      {/* The composer restores the container's draft whatever opens it. */}
      <Button type="button" variant="link" size="sm" onClick={() => onOpen()}>
        {t("sourcePage.parts.staleDraft.open")}
      </Button>
    </p>
  );
}

function WrittenRowView({
  t,
  unit,
  row,
  onOpen
}: {
  t: Translator;
  unit: PartUnit;
  row: Extract<WorkbenchRow, { kind: "part" }>;
  onOpen: (address: string) => void;
}) {
  const helpId = useId();
  return (
    <FittedTitle
      title={row.title}
      className="font-reading text-reading leading-snug text-foreground"
    >
      {(title) => (
        <button
          type="button"
          data-part-row={row.id}
          data-number={row.number ?? undefined}
          aria-label={rowName(row, unit, t)}
          aria-describedby={helpId}
          onClick={() => onOpen(formatObjectAddress({ kind: "source", id: row.id }))}
          className={cn(
            subgridRow,
            "min-h-10 w-full items-center border-b border-border px-2 text-left hover:bg-surface-hover",
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          )}
        >
          {unit === "articles" ? null : (
            <span
              aria-hidden="true"
              className="min-w-6 text-right text-sm whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {row.number ?? ""}
            </span>
          )}
          {title}
          <span aria-hidden="true" className={pagesCell}>
            {pagesText(row, t)}
          </span>
          <RowState t={t} unit={unit} row={row} helpId={helpId} />
          <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </button>
      )}
    </FittedTitle>
  );
}

/**
 * A planned row: its number in the dashed "not yet" outline, its title in italics, "a escrever".
 * The next one shows its action ("Escrever", "Abrir rascunho"); every other one shows "Escrever" on
 * hover and on focus, which opens the composer on that row's slot (its number, planned title and
 * pages). While the container holds a draft the composer opens on the draft whatever opens it, so
 * the other rows then say why they wait (finish or discard the draft first).
 */
function PlannedRowView({
  t,
  unit,
  row,
  target,
  onWrite
}: {
  t: Translator;
  unit: PartUnit;
  row: Extract<WorkbenchRow, { kind: "planned" }>;
  target: PartTarget;
  onWrite: (slot?: number) => void;
}) {
  const helpId = useId();
  const title = row.title || row.number || "";
  const draft = target.draft ?? target.staleDraft ?? null;
  const waits = !row.next && draft !== null;
  const action = row.next ? (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="-mr-2 whitespace-nowrap"
      data-planned-action=""
      onClick={() => onWrite()}
    >
      {t(row.draft ? "sourcePage.parts.row.continue" : "sourcePage.parts.row.write")}
    </Button>
  ) : !waits && row.planIndex !== null ? (
    <Button
      type="button"
      variant="link"
      size="sm"
      // Shown on the row's hover and on its own focus; always in the flow, so nothing moves.
      className="-mr-2 whitespace-nowrap opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      data-planned-write={row.planIndex}
      aria-label={t(writeNameKeys[unit], { values: { number: row.number ?? "", title } })}
      onClick={() => onWrite(row.planIndex ?? undefined)}
    >
      {t("sourcePage.parts.row.write")}
    </Button>
  ) : null;
  // The row is the title's tooltip trigger, as a written row is: a cut title opens beside the list,
  // over neither neighbour's title nor the row's own "Escrever".
  return (
    <FittedTitle
      title={title}
      className="font-reading text-reading leading-snug text-secondary-foreground italic"
    >
      {(node) => (
        <div
          data-planned-row={row.key}
          data-next={row.next ? "" : undefined}
          className={cn(
            subgridRow,
            "group min-h-10 items-center border-b border-dashed border-border px-2 hover:bg-surface-hover"
          )}
        >
          <span className="sr-only">{rowName(row, unit, t)}</span>
          {unit === "articles" ? null : (
            <span aria-hidden="true" className="flex justify-end">
              {/* Not written yet: the number sits in the kit's dashed "not yet" outline. */}
              <span className="inline-flex min-w-6 justify-center rounded-sm border border-dashed border-border-strong px-1 text-sm leading-5 text-muted-foreground tabular-nums">
                {row.number ?? ""}
              </span>
            </span>
          )}
          <span aria-hidden="true" className="flex min-w-0">
            {node}
          </span>
          <span aria-hidden="true" className={pagesCell}>
            {pagesText(row, t)}
          </span>
          {/* The state and the action span the state and chevron columns. */}
          <span className="col-span-2 flex min-w-0 items-center justify-between gap-2">
            <RowState
              t={t}
              unit={unit}
              row={row}
              helpId={helpId}
              {...(waits
                ? {
                    why: t(whyKeys[unit], {
                      values: { number: draft?.number ?? "", title: draft?.title ?? "" }
                    })
                  }
                : {})}
            />
            {action}
          </span>
        </div>
      )}
    </FittedTitle>
  );
}

// ---------------------------------------------------------------------------
// "Ordenar capítulos"

type RowOutcome = { kind: "saved" } | { kind: "stopped"; reason: OrderStop };

/**
 * Screens and DOM tests only: the numbers the editor opens with, by part id, as if typed (the
 * screens tool presses keys but types no text). Given by the screen around its own page, so it
 * never reaches another screen; no provider in the app.
 */
export const OrderSeedContext = createContext<Readonly<Record<string, string>> | null>(null);

const problemKeys: Record<OrderProblem, MessageKey> = {
  empty: "sourcePage.parts.order.empty",
  invalid: "sourcePage.parts.order.invalid",
  duplicate: "sourcePage.parts.order.duplicate"
};
const reloadHelpKeys: Record<"changed" | "other", Record<"chapters" | "sections", MessageKey>> = {
  changed: {
    chapters: "sourcePage.parts.order.reloadHelp.changed.chapters",
    sections: "sourcePage.parts.order.reloadHelp.changed.sections"
  },
  other: {
    chapters: "sourcePage.parts.order.reloadHelp.other.chapters",
    sections: "sourcePage.parts.order.reloadHelp.other.sections"
  }
};
/** What "Recarregar linha" does, for the reason the save stopped at that row. */
const reloadHelp = (t: Translator, unit: PartUnit, reason: OrderStop) =>
  t(
    reloadHelpKeys[reason === "changed" ? "changed" : "other"][
      unit === "sections" ? "sections" : "chapters"
    ]
  );

/** The order editor's columns: the field, the title, the pages (from 640 px), "era 7". */
const orderGrid = cn(
  "grid grid-cols-[3.5rem_minmax(0,1fr)_auto] gap-x-3",
  "@min-[640px]:grid-cols-[3.5rem_minmax(0,1fr)_auto_auto]"
);

/**
 * Frame 1d: each written row's number becomes a field (planned rows stay out until written). The
 * fields hold only what the person typed: a row they did not touch shows the number as read, so a
 * change made elsewhere meanwhile is never saved back over. "Salvar ordem" (⌘↵) is enabled only
 * when every field is a part number no other row takes; when two parts already share a number the
 * editor opens on them, outlined and named, and saving waits until one changes. It sends one
 * `editSource` per changed row, a chain from its free end (a cycle, a swap, has none: while it
 * saves two parts can share a number), and stops at the first refused one, saying which rows were
 * renumbered, which was refused and, when two parts now share a number, which. "Cancelar" (Esc)
 * leaves without a change. The batch runs to its end even when the editor leaves: the page then
 * says the outcome on its status line.
 */
function OrderEditor({
  t,
  unit,
  rows,
  onSave,
  attach,
  onReload,
  onClose
}: {
  t: Translator;
  unit: PartUnit;
  rows: readonly WorkbenchRow[];
  onSave: (changes: readonly OrderEdit[]) => Promise<OrderResult>;
  attach: () => () => void;
  onReload: () => void;
  onClose: (savedAll: boolean) => void;
}) {
  const id = useId();
  const seed = useContext(OrderSeedContext);
  const written = useMemo(
    () => rows.filter((row): row is Extract<WorkbenchRow, { kind: "part" }> => row.kind === "part"),
    [rows]
  );
  // Only what the person typed and still means (a screen's seed counts as typed): the rest falls
  // back to the read, and a field equal to its row's number as read is dropped (`typedChanges`).
  const [fields, setFields] = useState<Readonly<Record<string, string>>>(() =>
    typedChanges(written, { ...(seed ?? {}) })
  );
  // A re-read that brings a row to its typed number drops that field too (adjusted while drawing).
  const [readRows, setReadRows] = useState(written);
  if (readRows !== written) {
    setReadRows(written);
    setFields((current) => typedChanges(written, current));
  }
  const [outcomes, setOutcomes] = useState<Record<string, RowOutcome>>({});
  const [result, setResult] = useState<OrderResult | null>(null);
  // A row whose save stopped because it changed elsewhere: its typed number waits until the person
  // reloads the row or types in it again, so a second press never writes it over that change.
  const [held, setHeld] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const closed = useRef(false);
  const { changes, problems } = changedOrder(written, fields);
  const problemIds = written.filter((row) => problems[row.id]).map((row) => row.id);
  const heldRow = held && changes.some((edit) => edit.id === held) ? held : null;
  const canSave = !saving && changes.length > 0 && problemIds.length === 0 && heldRow === null;
  // Two parts on one number as read: after a stopped save, or already when the editor opens.
  const shared = sharedNumbers(written);
  const sharedIds = new Set(shared.flatMap((group) => group.rows.map((row) => row.id)));
  const stillShared = shared.filter((group) =>
    group.rows.every((row) => problems[row.id] === "duplicate")
  );

  useEffect(() => attach(), [attach]);
  // The first field takes the focus when the editor opens.
  useEffect(() => {
    root.current?.querySelector<HTMLInputElement>("[data-order-field]")?.focus();
  }, []);
  const close = (savedAll: boolean) => {
    if (closed.current) return;
    closed.current = true;
    onClose(savedAll);
  };

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setResult(null);
    const outcome = await onSave(changes);
    setSaving(false);
    const next: Record<string, RowOutcome> = {};
    for (const edit of outcome.saved) next[edit.id] = { kind: "saved" };
    if (outcome.stopped) {
      next[outcome.stopped.edit.id] = { kind: "stopped", reason: outcome.stopped.reason };
      setOutcomes(next);
      setResult(outcome);
      setHeld(outcome.stopped.reason === "changed" ? outcome.stopped.edit.id : null);
      return;
    }
    close(true);
  };

  // The status line: Save is never off without a visible reason. The outcome of the last save;
  // the numbers that save made shared, a row it renumbered among them ("Agora há dois capítulos
  // 2"); a number shared otherwise (before it, or by a re-read), standing ("Dois capítulos com o
  // número 3"); a field's own problem; a stopped row's wait.
  const firstProblem = problemIds[0];
  const problemRow = firstProblem ? written.find((row) => row.id === firstProblem) : undefined;
  const renumbered = new Set(result?.saved.map((edit) => edit.id) ?? []);
  const madeShared = result?.stopped
    ? shared.filter((group) => group.rows.some((row) => renumbered.has(row.id)))
    : [];
  const standing = stillShared.find((group) => !madeShared.includes(group));
  const named = new Set(
    [...madeShared, ...(standing ? [standing] : [])].flatMap((group) =>
      group.rows.map((row) => row.id)
    )
  );
  const heldTitle = heldRow ? written.find((row) => row.id === heldRow)?.title : undefined;
  const lines = [
    result ? orderOutcomeText(t, result) : null,
    ...madeShared.map((group) => sharedText(t, unit, group, "now")),
    standing ? sharedText(t, unit, standing, "open") : null,
    problemRow && !named.has(problemRow.id)
      ? t(problemKeys[problems[problemRow.id]!], {
          values: {
            title: problemRow.title,
            value: (fields[problemRow.id] ?? "").trim(),
            number: (fields[problemRow.id] ?? problemRow.number ?? "").trim()
          }
        })
      : null,
    heldTitle ? t("sourcePage.parts.order.held", { values: { title: heldTitle } }) : null
  ].filter((line): line is string => Boolean(line));
  const status = lines.length > 0 ? lines.join(" ") : null;
  const pending = changes.map((edit) => edit.after);
  const stoppedReason = result?.stopped?.reason ?? null;

  return (
    <div
      ref={root}
      className="max-w-[37.5rem]"
      data-parts-ordering=""
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          close(false);
        } else if (event.key === "Enter" && event.metaKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          void save();
        }
      }}
    >
      <p className="m-0 mb-3 text-sm text-secondary-foreground" data-order-hint="">
        {t(
          unit === "sections"
            ? "sourcePage.parts.order.hint.sections"
            : "sourcePage.parts.order.hint.chapters"
        )}
      </p>
      <ul
        aria-label={t(tabKeys[unit])}
        className={cn(orderGrid, "m-0 list-none border-t border-border p-0")}
      >
        {written.map((row) => {
          // A row the person did not type in shows its number as read (a re-read included).
          const value = fields[row.id] ?? row.number ?? "";
          const changed = value.trim() !== (row.number ?? "").trim();
          const outcome = outcomes[row.id];
          const stopped = outcome?.kind === "stopped";
          const problem = problems[row.id];
          const sharing = sharedIds.has(row.id);
          return (
            <li
              key={row.id}
              data-order-row={row.id}
              data-order-shared={sharing ? "" : undefined}
              className={cn(
                subgridRow,
                "min-h-10 items-center border-b border-border px-2",
                (stopped || sharing) &&
                  "bg-warning-soft [box-shadow:inset_2px_0_0_var(--state-warning)]"
              )}
            >
              <Input
                data-order-field={row.id}
                aria-label={t("sourcePage.parts.order.fieldName", { values: { title: row.title } })}
                aria-describedby={changed ? `${id}-${row.id}-was` : undefined}
                aria-invalid={problem ? true : undefined}
                value={value}
                maxLength={100}
                disabled={saving}
                onChange={(event) => {
                  const next = event.target.value;
                  setResult(null);
                  // Typing in the stopped row is the person's answer to the stop: it may save again.
                  if (held === row.id) setHeld(null);
                  setFields((current) => typedChanges(written, { ...current, [row.id]: next }));
                }}
                className={cn(
                  "h-8 w-12 px-1.5 text-center tabular-nums",
                  changed && !problem && "border-accent",
                  problem && "border-danger"
                )}
              />
              <FittedTitle
                title={row.title}
                className="font-reading text-reading leading-snug text-foreground"
              >
                {(node) => <span className="flex min-w-0">{node}</span>}
              </FittedTitle>
              <span className="hidden whitespace-nowrap text-xs text-muted-foreground tabular-nums @min-[640px]:block">
                {pagesText(row, t)}
              </span>
              <span className="flex items-center justify-end gap-1 text-xs whitespace-nowrap">
                {outcome?.kind === "saved" ? (
                  <>
                    <Check aria-hidden="true" className="size-3.5 text-success" />
                    <span className="text-secondary-foreground">
                      {t("sourcePage.parts.order.saved")}
                    </span>
                  </>
                ) : stopped ? (
                  <>
                    <AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />
                    <span className="text-foreground">{t("sourcePage.parts.order.changed")}</span>
                  </>
                ) : changed ? (
                  <span id={`${id}-${row.id}-was`} className="text-secondary-foreground">
                    {t("sourcePage.parts.order.was", { values: { number: row.number ?? "—" } })}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 grid gap-3">
        <p
          role="status"
          aria-live="polite"
          data-order-status=""
          className="m-0 flex min-h-5 flex-wrap items-baseline gap-x-3 gap-y-1 text-sm"
        >
          {status ? (
            <span className="flex min-w-0 items-start gap-2 text-foreground">
              {result?.stopped || problemRow || stillShared.length > 0 ? (
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              ) : null}
              <span className="min-w-0 [text-wrap:pretty]">{status}</span>
            </span>
          ) : null}
          {result?.stopped && stoppedReason ? (
            <Tooltip label={reloadHelp(t, unit, stoppedReason)} tone="raised" side="right">
              <Button
                type="button"
                variant="link"
                size="sm"
                data-order-reload=""
                onClick={() => {
                  const stoppedId = result.stopped?.edit.id;
                  setOutcomes({});
                  setResult(null);
                  setHeld(null);
                  // The refused row goes back to its number as read, whatever it is now.
                  if (stoppedId)
                    setFields((current) => {
                      const next = { ...current };
                      delete next[stoppedId];
                      return next;
                    });
                  onReload();
                }}
              >
                <RotateCw aria-hidden="true" />
                {t("sourcePage.parts.order.reload")}
              </Button>
            </Tooltip>
          ) : null}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex gap-2">
            <Button
              type="button"
              variant="primary"
              data-order-save=""
              aria-keyshortcuts="Meta+Enter"
              disabled={!canSave && !saving}
              busy={saving}
              onClick={() => void save()}
            >
              {t("sourcePage.parts.order.save")}
              <Kbd aria-hidden="true" tone={canSave || saving ? "on-solid" : "default"}>
                ⌘↵
              </Kbd>
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => close(false)}
            >
              {t("sourcePage.parts.order.cancel")}
              <Kbd aria-hidden="true">Esc</Kbd>
            </Button>
          </span>
          <span className="text-sm text-secondary-foreground" data-order-pending="">
            {pending.length === 0
              ? t("sourcePage.parts.order.nothing")
              : pending.length === 1
                ? t("sourcePage.parts.order.pendingOne", { values: { number: pending[0]! } })
                : t("sourcePage.parts.order.pending", {
                    values: { count: pending.length, numbers: listText(pending, t.locale) }
                  })}
          </span>
        </div>
      </div>
    </div>
  );
}
