import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, ChevronRight, ListOrdered, RotateCw } from "lucide-react";
import { formatObjectAddress } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { ErrorState } from "../../../../components/ui/error-state";
import { Input } from "../../../../components/ui/input";
import { Kbd } from "../../../../components/ui/kbd";
import { LoadingState, Skeleton } from "../../../../components/ui/skeleton";
import { Tooltip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/cn";
import type { PartUnit } from "../../import/composer/part-rules";
import {
  changedOrder,
  listText,
  orderOutcomeText,
  pagesText,
  rowName,
  tabKeys,
  type OrderEdit,
  type OrderProblem,
  type OrderStop,
  type PartTarget,
  type WorkbenchRow
} from "./parts-model";
import type { OrderResult, Workbench } from "./use-workbench";
import { CountLine, FittedTitle, ProgressLine, RowState, WriteButton } from "./WorkbenchBits";

/**
 * The "Capítulos" tab of a container's Source page (D47 "The workbench", frames 1a-1g): the count
 * and progress line with the page's action, the parts in order with the planned rows on the same
 * grid, "Ordenar capítulos" below, and the empty, loading and error states. The list is labelled by
 * its kicker (the tab's name); each written row is a button named in full and marked
 * `data-part-row="<id>"`, which the part composer focuses after ⌘↵ (`focusPartRow`).
 */

/**
 * One row's grid: number, title, pages, state, the chevron. The state keeps its word at every
 * width; a narrow panel drops the pages first (under 440 px) and the notes count (under 560 px).
 * An issue's articles have no number column.
 */
function rowGrid(unit: PartUnit): string {
  return unit === "articles"
    ? cn(
        "grid min-h-10 w-full grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-2 px-2",
        "@min-[440px]:grid-cols-[minmax(0,1fr)_4.5rem_auto_1rem]",
        "@min-[560px]:grid-cols-[minmax(0,1fr)_4.5rem_10.5rem_1rem] @min-[560px]:gap-x-2.5"
      )
    : cn(
        "grid min-h-10 w-full grid-cols-[1.75rem_minmax(0,1fr)_auto_1rem] items-center gap-x-2 px-2",
        "@min-[440px]:grid-cols-[2rem_minmax(0,1fr)_4.5rem_auto_1rem]",
        "@min-[560px]:grid-cols-[2rem_minmax(0,1fr)_4.5rem_10.5rem_1rem] @min-[560px]:gap-x-2.5"
      );
}
/** The pages cell, which a narrow panel leaves out first. */
const pagesCell = "hidden truncate text-xs text-muted-foreground tabular-nums @min-[440px]:block";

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
  const { read, rows, target, counts } = workbench;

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

  if (rows.length === 0)
    return (
      <section className="max-w-[37.5rem]" data-parts-empty="" data-workbench-state="empty">
        <div className="rounded-lg border border-border bg-surface p-5">
          <h3 className="m-0 mb-1.5 font-reading text-lg font-semibold text-foreground [text-wrap:balance]">
            {t(emptyTitleKeys[unit])}
          </h3>
          <p className="m-0 mb-4 text-sm text-secondary-foreground [text-wrap:pretty]">
            {t(emptyBodyKeys[unit])}
          </p>
          <WriteButton t={t} target={target} unit={unit} onWrite={workbench.write} />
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
    <section className="max-w-[37.5rem]" data-parts-list="" data-workbench-state="success">
      <p role="status" aria-live="polite" className="sr-only">
        {announced ? <span key={announced.serial}>{t("sourcePage.parts.order.done")}</span> : null}
      </p>
      {planLine}
      {/* The count and the page's action on one line, the strip under them across the list. */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <CountLine t={t} counts={counts} />
        <WriteButton t={t} target={target} unit={unit} onWrite={workbench.write} />
      </div>
      <ProgressLine t={t} unit={unit} rows={rows} className="mb-3" />
      {target.staleDraft ? (
        <StaleDraftLine t={t} unit={unit} target={target} onOpen={workbench.write} />
      ) : null}
      <ul aria-label={t(tabKeys[unit])} className="m-0 list-none border-t border-border p-0">
        {rows.map((row) => (
          <li key={row.kind === "part" ? row.id : row.key} className="min-w-0">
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
      {canOrder ? (
        <div className="mt-2 mb-1 flex flex-wrap gap-x-2">
          <Button
            type="button"
            variant="ghost"
            size="compact"
            data-parts-order=""
            onClick={() => setOrdering(true)}
          >
            <ListOrdered aria-hidden="true" />
            {t(
              unit === "sections"
                ? "sourcePage.parts.order.open.sections"
                : "sourcePage.parts.order.open.chapters"
            )}
          </Button>
        </div>
      ) : null}
    </section>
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
      <Button type="button" variant="link" size="sm" className="min-h-0 px-1 py-0" onClick={onOpen}>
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
      className="pr-3 font-reading text-reading leading-snug text-foreground"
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
            rowGrid(unit),
            "border-b border-border text-left hover:bg-surface-hover",
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          )}
        >
          {unit === "articles" ? null : (
            <span
              aria-hidden="true"
              className="truncate text-right text-sm text-muted-foreground tabular-nums"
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
  onWrite: () => void;
}) {
  const helpId = useId();
  const title = row.title || row.number || "";
  const view = (
    <div
      data-planned-row={row.key}
      data-next={row.next ? "" : undefined}
      className={cn(rowGrid(unit), "border-b border-dashed border-border")}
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
      <span
        aria-hidden="true"
        className="min-w-0 truncate pr-3 font-reading text-reading leading-snug text-secondary-foreground italic"
        title={title}
      >
        {title}
      </span>
      <span aria-hidden="true" className={pagesCell}>
        {pagesText(row, t)}
      </span>
      <span className="flex min-w-0 items-center justify-between gap-2">
        <RowState t={t} unit={unit} row={row} helpId={helpId} />
        {/* The part composer opens on the page's target only: the next row is the one it writes. */}
        {row.next ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="-mr-2 min-h-0 py-0 whitespace-nowrap"
            data-planned-action=""
            onClick={onWrite}
          >
            {t(row.draft ? "sourcePage.parts.row.continue" : "sourcePage.parts.row.write")}
          </Button>
        ) : null}
      </span>
      <span aria-hidden="true" />
    </div>
  );
  if (row.next) return view;
  // A planned row that is not the next says on hover why it has no action of its own.
  return (
    <Tooltip
      tone="raised"
      side="top"
      align="start"
      label={t(whyKeys[unit], {
        values: { number: target.number ?? "", title: target.title ?? "" }
      })}
    >
      {view}
    </Tooltip>
  );
}

// ---------------------------------------------------------------------------
// "Ordenar capítulos"

type RowOutcome = { kind: "saved" } | { kind: "stopped"; reason: OrderStop };

/**
 * Screens and DOM tests only: the numbers the editor opens with, by part id, as if typed (the
 * screens tool presses keys but types no text). Null in the app.
 */
export const orderEditorSeed: { fields: Record<string, string> | null } = { fields: null };

const problemKeys: Record<OrderProblem, MessageKey> = {
  empty: "sourcePage.parts.order.empty",
  invalid: "sourcePage.parts.order.invalid",
  duplicate: "sourcePage.parts.order.duplicate"
};

/**
 * Frame 1d: each written row's number becomes a field (planned rows stay out until written);
 * "Salvar ordem" (⌘↵) is enabled only when every changed field is a part number no other row
 * takes. It sends one `editSource` per changed row, in an order that never puts two parts on one
 * number when it can help it, and stops at the first refused one, saying which rows were
 * renumbered and which was refused; "Cancelar" (Esc) leaves without a change. The batch runs to
 * its end even when the editor leaves: the page then says the outcome on its status line.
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
  const written = useMemo(
    () => rows.filter((row): row is Extract<WorkbenchRow, { kind: "part" }> => row.kind === "part"),
    [rows]
  );
  const [fields, setFields] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(written.map((row) => [row.id, row.number ?? ""])),
    ...orderEditorSeed.fields
  }));
  const [outcomes, setOutcomes] = useState<Record<string, RowOutcome>>({});
  const [result, setResult] = useState<OrderResult | null>(null);
  const [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const closed = useRef(false);
  const { changes, problems } = changedOrder(written, fields);
  const problemIds = written.filter((row) => problems[row.id]).map((row) => row.id);
  const canSave = !saving && changes.length > 0 && problemIds.length === 0;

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
      return;
    }
    close(true);
  };

  const firstProblem = problemIds[0];
  const problemRow = firstProblem ? written.find((row) => row.id === firstProblem) : undefined;
  const status = result
    ? orderOutcomeText(t, result)
    : problemRow
      ? t(problemKeys[problems[problemRow.id]!], {
          values: {
            title: problemRow.title,
            value: (fields[problemRow.id] ?? "").trim(),
            number: (fields[problemRow.id] ?? "").trim()
          }
        })
      : null;
  const pending = changes.map((edit) => edit.after);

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
      <ul aria-label={t(tabKeys[unit])} className="m-0 list-none border-t border-border p-0">
        {written.map((row) => {
          // A part that arrived while ordering starts from its own number.
          const value = fields[row.id] ?? row.number ?? "";
          const changed = value.trim() !== (row.number ?? "").trim();
          const outcome = outcomes[row.id];
          const stopped = outcome?.kind === "stopped";
          const problem = problems[row.id];
          return (
            <li
              key={row.id}
              data-order-row={row.id}
              className={cn(
                // The title takes the free width; the pages come only where there is room.
                "grid min-h-10 grid-cols-[3.25rem_minmax(0,1fr)_minmax(5rem,auto)] items-center gap-x-3 border-b border-border px-2",
                "@min-[640px]:grid-cols-[3.25rem_minmax(0,1fr)_4.5rem_minmax(5rem,auto)]",
                stopped && "bg-warning-soft [box-shadow:inset_2px_0_0_var(--state-warning)]"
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
                  setFields((current) => ({ ...current, [row.id]: next }));
                }}
                className={cn(
                  "h-8 w-12 px-1.5 text-center tabular-nums",
                  changed && !problem && "border-accent",
                  problem && "border-danger"
                )}
              />
              <span
                className="min-w-0 truncate font-reading text-reading leading-snug text-foreground"
                title={row.title}
              >
                {row.title}
              </span>
              <span className="hidden truncate text-xs text-muted-foreground tabular-nums @min-[640px]:block">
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
              {result?.stopped || problemRow ? (
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              ) : null}
              <span className="min-w-0 [text-wrap:pretty]">{status}</span>
            </span>
          ) : null}
          {result?.stopped ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="min-h-0 px-1 py-0"
              onClick={() => {
                const stoppedId = result.stopped?.edit.id;
                setOutcomes({});
                setResult(null);
                if (stoppedId) {
                  const row = written.find((item) => item.id === stoppedId);
                  setFields((current) => ({ ...current, [stoppedId]: row?.number ?? "" }));
                }
                onReload();
              }}
            >
              <RotateCw aria-hidden="true" />
              {t("sourcePage.parts.order.reload")}
            </Button>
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
