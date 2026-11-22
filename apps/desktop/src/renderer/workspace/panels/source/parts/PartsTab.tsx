import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, ChevronRight, ListOrdered, RotateCw } from "lucide-react";
import { formatObjectAddress } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { ErrorState } from "../../../../components/ui/error-state";
import { Input } from "../../../../components/ui/input";
import { Kbd } from "../../../../components/ui/kbd";
import { LoadingState, Skeleton } from "../../../../components/ui/skeleton";
import { cn } from "../../../../lib/cn";
import type { PartUnit } from "../../import/composer/part-rules";
import {
  changedOrder,
  pagesText,
  rowName,
  tabKeys,
  type OrderEdit,
  type OrderStop,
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
 * One row's grid: number, title, pages (72 px), state (140 px), the chevron. In a narrow panel
 * (under 440 px) the pages column goes and a written row's state is its glyph alone; the row's
 * name still says it in full.
 */
const rowGrid =
  "grid min-h-10 w-full grid-cols-[1.75rem_minmax(0,1fr)_auto_1rem] items-center gap-x-2 px-2 @min-[440px]:grid-cols-[2rem_minmax(0,1fr)_4.5rem_8.75rem_1rem] @min-[440px]:gap-x-2.5";
/** The pages cell, which a narrow panel leaves out. */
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
        counts={<CountLine t={t} counts={counts} />}
        progress={<ProgressLine rows={rows} className="max-w-[26rem]" />}
        onSave={workbench.saveOrder}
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
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <CountLine t={t} counts={counts} />
        <ProgressLine rows={rows} className="max-w-[13.5rem] flex-1" />
        <WriteButton
          t={t}
          target={target}
          unit={unit}
          onWrite={workbench.write}
          className="ml-auto"
        />
      </div>
      <ul aria-label={t(tabKeys[unit])} className="m-0 list-none border-t border-border p-0">
        {rows.map((row) => (
          <li key={row.kind === "part" ? row.id : row.key} className="min-w-0">
            {row.kind === "part" ? (
              <WrittenRowView t={t} unit={unit} row={row} onOpen={onOpen} />
            ) : (
              <PlannedRowView t={t} unit={unit} row={row} onWrite={workbench.write} />
            )}
          </li>
        ))}
      </ul>
      {canOrder ? (
        <div className="mt-2 flex flex-wrap gap-x-2">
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
  return (
    <FittedTitle
      title={row.title}
      className="font-reading text-reading leading-snug text-foreground"
    >
      {(title) => (
        <button
          type="button"
          data-part-row={row.id}
          aria-label={rowName(row, unit, t)}
          onClick={() => onOpen(formatObjectAddress({ kind: "source", id: row.id }))}
          className={cn(
            rowGrid,
            "border-b border-border text-left hover:bg-surface-hover",
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          )}
        >
          <span
            aria-hidden="true"
            className="truncate text-right text-sm text-muted-foreground tabular-nums"
          >
            {row.number ?? ""}
          </span>
          {title}
          <span aria-hidden="true" className={pagesCell}>
            {pagesText(row, t)}
          </span>
          <span aria-hidden="true" className="min-w-0">
            <RowState t={t} row={row} />
          </span>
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
  onWrite
}: {
  t: Translator;
  unit: PartUnit;
  row: Extract<WorkbenchRow, { kind: "planned" }>;
  onWrite: () => void;
}) {
  const title = row.title || row.number || "";
  return (
    <div
      data-planned-row={row.key}
      data-next={row.next ? "" : undefined}
      className={cn(rowGrid, "border-b border-dashed border-border")}
    >
      <span className="sr-only">{rowName(row, unit, t)}</span>
      <span
        aria-hidden="true"
        className="truncate text-right font-reading text-sm text-muted-foreground italic tabular-nums"
      >
        {row.number ?? ""}
      </span>
      <span
        aria-hidden="true"
        className="min-w-0 truncate font-reading text-reading leading-snug text-secondary-foreground italic"
        title={title}
      >
        {title}
      </span>
      <span aria-hidden="true" className={pagesCell}>
        {pagesText(row, t)}
      </span>
      <span className="flex min-w-0 items-center justify-between gap-2">
        <span aria-hidden="true" className="min-w-0">
          <RowState t={t} row={row} />
        </span>
        {/* The part composer opens on the page's target only: the next row is the one it writes. */}
        {row.next ? (
          <Button type="button" variant="link" size="sm" className="-mr-2" onClick={onWrite}>
            {t(row.draft ? "sourcePage.parts.row.continue" : "sourcePage.parts.row.write")}
          </Button>
        ) : null}
      </span>
      <span aria-hidden="true" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// "Ordenar capítulos"

type RowOutcome = { kind: "saved" } | { kind: "stopped"; reason: OrderStop };

const stopKeys: Record<OrderStop, MessageKey> = {
  changed: "sourcePage.parts.order.stopped.changed",
  processing: "sourcePage.parts.order.stopped.processing",
  failed: "sourcePage.parts.order.stopped.failed"
};

/** "7, 9" in the person's language. */
function numbersText(numbers: readonly string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(numbers);
  } catch {
    return numbers.join(", ");
  }
}

/**
 * Frame 1d: each written row's number becomes a field (planned rows stay out until written);
 * "Salvar ordem" (⌘↵) sends one `editSource` per changed row and stops at the first refused one,
 * saying which rows were saved and which was refused; "Cancelar" (Esc) leaves without a change.
 */
function OrderEditor({
  t,
  unit,
  rows,
  counts,
  progress,
  onSave,
  onReload,
  onClose
}: {
  t: Translator;
  unit: PartUnit;
  rows: readonly WorkbenchRow[];
  counts: ReactNode;
  progress: ReactNode;
  onSave: (changes: readonly OrderEdit[]) => Promise<OrderResult>;
  onReload: () => void;
  onClose: (savedAll: boolean) => void;
}) {
  const id = useId();
  const written = useMemo(
    () => rows.filter((row): row is Extract<WorkbenchRow, { kind: "part" }> => row.kind === "part"),
    [rows]
  );
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(written.map((row) => [row.id, row.number ?? ""]))
  );
  const [outcomes, setOutcomes] = useState<Record<string, RowOutcome>>({});
  const [stop, setStop] = useState<{ title: string; reason: OrderStop; saved: string[] } | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { changes, empty } = changedOrder(written, fields);
  const canSave = !saving && changes.length > 0 && empty.length === 0;

  // The first field takes the focus when the editor opens.
  useEffect(() => {
    root.current?.querySelector<HTMLInputElement>("[data-order-field]")?.focus();
  }, []);
  useEffect(() => {
    if (done) onClose(true);
  }, [done, onClose]);

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    const result = await onSave(changes);
    setSaving(false);
    const next: Record<string, RowOutcome> = {};
    for (const edit of result.saved) next[edit.id] = { kind: "saved" };
    if (result.stopped) {
      next[result.stopped.edit.id] = { kind: "stopped", reason: result.stopped.reason };
      setOutcomes(next);
      setStop({
        title: result.stopped.edit.title,
        reason: result.stopped.reason,
        saved: result.saved.map((edit) => edit.after)
      });
      return;
    }
    setDone(true);
  };

  const pending = changes.map((edit) => edit.after);
  const status = stop
    ? t(stopKeys[stop.reason], { values: { title: stop.title } })
    : empty.length > 0
      ? t("sourcePage.parts.order.empty")
      : null;

  return (
    <div
      ref={root}
      className="max-w-[37.5rem]"
      data-parts-ordering=""
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          onClose(false);
        } else if (event.key === "Enter" && event.metaKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          void save();
        }
      }}
    >
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-2">
        {counts}
        {progress}
      </div>
      <p className="m-0 mb-3 text-sm text-secondary-foreground [text-wrap:pretty]">
        {t("sourcePage.parts.order.hint")}
      </p>
      <ul aria-label={t(tabKeys[unit])} className="m-0 list-none border-t border-border p-0">
        {written.map((row) => {
          const value = fields[row.id] ?? "";
          const changed = value.trim() !== (row.number ?? "").trim();
          const outcome = outcomes[row.id];
          const stopped = outcome?.kind === "stopped";
          return (
            <li
              key={row.id}
              data-order-row={row.id}
              className={cn(
                "grid min-h-10 grid-cols-[3.5rem_minmax(0,1fr)_4.5rem_4.75rem] items-center gap-x-3 border-b border-border px-2 py-1",
                stopped && "bg-warning-soft [box-shadow:inset_2px_0_0_var(--state-warning)]"
              )}
            >
              <Input
                data-order-field={row.id}
                aria-label={t("sourcePage.parts.order.fieldName", { values: { title: row.title } })}
                aria-describedby={changed ? `${id}-${row.id}-was` : undefined}
                value={value}
                maxLength={100}
                disabled={saving}
                onChange={(event) => {
                  const next = event.target.value;
                  setFields((current) => ({ ...current, [row.id]: next }));
                }}
                className={cn(
                  "h-8 w-12 px-1.5 text-center tabular-nums",
                  changed && "border-accent"
                )}
              />
              <span className="min-w-0">
                <span
                  className="block truncate font-reading text-reading leading-snug text-foreground"
                  title={row.title}
                >
                  {row.title}
                </span>
                {changed ? (
                  <span
                    id={`${id}-${row.id}-was`}
                    className="flex items-center gap-2 text-xs text-secondary-foreground"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
                      {t("sourcePage.parts.order.was", { values: { number: row.number ?? "—" } })}
                    </span>
                    {stopped ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setOutcomes((current) => {
                            const rest = { ...current };
                            delete rest[row.id];
                            return rest;
                          });
                          setStop(null);
                          onReload();
                        }}
                      >
                        <RotateCw aria-hidden="true" />
                        {t("sourcePage.parts.order.reload")}
                      </Button>
                    ) : null}
                  </span>
                ) : null}
              </span>
              <span className="truncate text-xs text-muted-foreground tabular-nums">
                {pagesText(row, t)}
              </span>
              <span className="flex items-center gap-1 text-xs">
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
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 grid gap-3 border-t border-border pt-3">
        <p
          role="status"
          aria-live="polite"
          className="m-0 flex min-h-5 flex-wrap items-start justify-between gap-x-4 gap-y-1 text-sm"
        >
          {status ? (
            <span className="flex min-w-0 items-start gap-2 text-foreground">
              {stop ? (
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              ) : null}
              <span className="min-w-0 [text-wrap:pretty]">{status}</span>
            </span>
          ) : (
            <span />
          )}
          {stop && stop.saved.length > 0 ? (
            <span className="text-secondary-foreground">
              {stop.saved.length === 1
                ? t("sourcePage.parts.order.savedOne", { values: { number: stop.saved[0]! } })
                : t("sourcePage.parts.order.savedMany", {
                    values: { numbers: numbersText(stop.saved, t.locale) }
                  })}
            </span>
          ) : null}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-secondary-foreground">
            {pending.length === 0
              ? t("sourcePage.parts.order.nothing")
              : pending.length === 1
                ? t("sourcePage.parts.order.pendingOne", { values: { number: pending[0]! } })
                : t("sourcePage.parts.order.pending", {
                    values: { count: pending.length, numbers: numbersText(pending, t.locale) }
                  })}
          </span>
          <span className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => onClose(false)}
            >
              {t("sourcePage.parts.order.cancel")}
              <Kbd aria-hidden="true">Esc</Kbd>
            </Button>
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
          </span>
        </div>
      </div>
    </div>
  );
}
