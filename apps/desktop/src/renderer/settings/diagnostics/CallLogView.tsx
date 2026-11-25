import { Fragment, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { ErrorState } from "../../components/ui/error-state";
import { RunningRing, SolidCheck, SolidTriangle } from "../../components/ui/solid-glyphs";
import { LoadingState, Skeleton } from "../../components/ui/skeleton";
import { TableRow, useRovingRows } from "../../components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "../../components/ui/toggle-group";
import { cn } from "../../lib/cn";
import { CallDetail } from "./CallDetail";
import { openCallAfter } from "./call-detail-model";
import {
  callLogState,
  callRowsOf,
  nextCallLimit,
  type CallFilter,
  type CallResult
} from "./call-log-model";
import { WhenCell } from "./WhenCell";
import { PruneDialog } from "./PruneDialog";
import type { CallLogState } from "./use-call-log";
import { isSingular } from "../../lib/plural";

const headClass = "py-2 pr-3 text-left text-xs font-semibold text-secondary-foreground";
const cellClass = "py-2 pr-3 align-top text-sm text-foreground";
/** A technical name stays on one line (it is read and copied whole); one too long ends in an ellipsis, full text on hover. */
const nameCell = "overflow-hidden text-ellipsis whitespace-nowrap";
/**
 * The open call is one block: its row, and its panel, take one tint and the accent bar on their
 * first cell (the kit's selected row, `table.tsx`), so the two read as one thing.
 */
const blockClass = "bg-accent-soft [&>:first-child]:[box-shadow:inset_3px_0_0_var(--accent)]";

/** The glyph and colour of a call's result: a state is a solid shape plus a word (design record §4.1). */
function ResultMark({ result }: { result: CallResult }) {
  if (result === "succeeded") return <SolidCheck className="text-success" />;
  if (result === "running") return <RunningRing />;
  return <SolidTriangle className={result === "failed" ? "text-danger" : "text-warning"} />;
}

/**
 * The AI call log (design record §7.6, Advanced › Diagnostics): the latest calls to a model, local
 * or in the cloud, read-only, with the way to delete old records. Four states in place: loading
 * (rows shaped like the table), empty (what the log is and when it fills), error (one sentence, what
 * is kept, one retry) and the table itself.
 */
export function CallLogView({ t, state }: { t: Translator; state: CallLogState }) {
  const { read, filter } = state;
  const [pruning, setPruning] = useState(false);
  const [deleted, setDeleted] = useState<number | null>(null);
  const rows = useMemo(
    () => (read.status === "ready" ? callRowsOf(read.value, t, new Date()) : []),
    [read, t]
  );
  // One row is open at a time. A table read again keeps it open while its call is still listed. A
  // call that is no longer listed (deleted, or filtered out) is forgotten at once, so it never
  // reopens by itself when it comes back: it opens again only by the person's act. A new filter or a
  // deletion closes it too.
  const root = useId();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = openCallAfter(openId, rows);
  if (openId !== null && open === null) setOpenId(null);
  const roving = useRovingRows(rows.length);
  const rowNodes = useRef(new Map<string, HTMLTableRowElement>());
  const closeOpen = (focusId: string) => {
    setOpenId(null);
    rowNodes.current.get(focusId)?.focus();
  };

  const filters: ReadonlyArray<{ id: CallFilter; label: string }> = [
    { id: "all", label: t("diagnostics.callLog.filterAll") },
    { id: "failed", label: t("diagnostics.callLog.filterFailed") }
  ];
  const chips = (
    <ToggleGroup
      label={t("diagnostics.callLog.filterLabel")}
      value={filter}
      onValueChange={(next) => {
        setOpenId(null);
        state.setFilter(next);
      }}
    >
      {filters.map((option) => (
        <ToggleGroupItem key={option.id} value={option.id}>
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
  const skeleton = (
    <LoadingState t={t} className="max-w-[45rem]">
      <div className="grid gap-3 pt-1">
        {[0, 1, 2, 3, 4].map((row) => (
          <div
            key={row}
            className="grid grid-cols-[6.25rem_7rem_10.5rem_3.75rem_3.75rem_minmax(0,1fr)] gap-3"
          >
            {["w-full", "w-full", "w-4/5", "w-full", "w-full", "w-full"].map((width, cell) => (
              <Skeleton key={cell} className={cn("h-3.5", width)} />
            ))}
          </div>
        ))}
      </div>
    </LoadingState>
  );

  // A new filter is being read: the chips stay (the person is on one) and the rows come.
  if (read.status === "loading" && state.switching)
    return (
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">{chips}</div>
        {skeleton}
      </div>
    );

  if (read.status === "loading") return skeleton;

  if (read.status === "error")
    return (
      <ErrorState
        t={t}
        message={t("diagnostics.callLog.errorTitle")}
        kept={t("diagnostics.callLog.errorKept")}
        retryLabel={t("shell.actions.retry")}
        onRetry={state.retry}
      />
    );

  const { totals } = read.value;
  const total = new Intl.NumberFormat(t.locale).format(totals.count);
  const next = nextCallLimit(state.limit, totals.count);

  if (callLogState(read, filter) === "empty")
    return (
      <EmptyState headline={t("diagnostics.callLog.emptyTitle")}>
        {t("diagnostics.callLog.emptyBody")}
      </EmptyState>
    );

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {chips}
        <p className="m-0 text-xs text-secondary-foreground" aria-live="polite">
          {t(
            isSingular(t.locale, totals.count)
              ? "diagnostics.callLog.countOne"
              : "diagnostics.callLog.countMany",
            {
              values: { count: total }
            }
          )}
        </p>
      </div>

      {rows.length === 0 ? (
        <EmptyState variant="compact" headline={t("diagnostics.callLog.noneFailed")} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[38rem] table-fixed border-collapse">
            <caption className="sr-only">{t("diagnostics.callLog.caption")}</caption>
            <colgroup>
              <col className="w-[6.25rem]" />
              <col className="w-28" />
              <col className="w-[10.5rem]" />
              <col className="w-[3.75rem]" />
              <col className="w-[3.75rem]" />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={headClass}>
                  {t("diagnostics.callLog.columns.when")}
                </th>
                <th scope="col" className={headClass}>
                  {t("diagnostics.callLog.columns.job")}
                </th>
                <th scope="col" className={headClass}>
                  {t("diagnostics.callLog.columns.model")}
                </th>
                <th scope="col" className={cn(headClass, "text-right")}>
                  {t("diagnostics.callLog.columns.time")}
                </th>
                <th scope="col" className={cn(headClass, "text-right")}>
                  {t("diagnostics.callLog.columns.tokens")}
                </th>
                <th scope="col" className={cn(headClass, "pr-0")}>
                  {t("diagnostics.callLog.columns.result")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const isOpen = row.id === open;
                const panelId = `${root}-detail-${row.id}`;
                // The reason a call failed reads across the table under its row, not in the narrow
                // Result column where it would wrap word by word. An open call says it in its panel.
                const reason = row.error !== null && !isOpen;
                const cell = reason ? cn(cellClass, "pb-1") : cellClass;
                // The rule under a call sits under its last line: the error, or the open detail.
                const ruled = !reason && !isOpen;
                const rowProps = roving.getRowProps(index);
                return (
                  <Fragment key={row.id}>
                    <TableRow
                      {...rowProps}
                      ref={(node) => {
                        rowProps.ref(node);
                        if (node) rowNodes.current.set(row.id, node);
                        else rowNodes.current.delete(row.id);
                      }}
                      data-call-id={row.id}
                      aria-expanded={isOpen}
                      aria-controls={isOpen ? panelId : undefined}
                      onActivate={() => setOpenId(isOpen ? null : row.id)}
                      onKeyDown={(event: KeyboardEvent<HTMLTableRowElement>) => {
                        rowProps.onKeyDown(event);
                        if (
                          event.key === "Escape" &&
                          isOpen &&
                          event.target === event.currentTarget
                        ) {
                          event.preventDefault();
                          event.stopPropagation();
                          setOpenId(null);
                        }
                      }}
                      className={cn(
                        "focus-ring-inset",
                        ruled ? undefined : "border-b-0!",
                        isOpen && cn(blockClass, "hover:bg-accent-soft!")
                      )}
                    >
                      <WhenCell
                        className={cell}
                        row={row}
                        marker={
                          <>
                            <ChevronRight
                              aria-hidden="true"
                              className={cn(
                                "mt-0.5 size-4 shrink-0 text-secondary-foreground transition-transform",
                                isOpen && "rotate-90"
                              )}
                            />
                            <span className="sr-only">
                              {t(isOpen ? "diagnostics.detail.hide" : "diagnostics.detail.show")}
                            </span>
                          </>
                        }
                      />
                      <td className={cn(cell, nameCell, "font-mono text-xs")} title={row.job}>
                        {row.job}
                      </td>
                      <td className={cn(cell, nameCell, "text-xs")} title={row.model ?? undefined}>
                        {row.model ?? <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className={cn(cell, "whitespace-nowrap text-right tabular-nums")}>
                        {row.duration ?? <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className={cn(cell, "whitespace-nowrap text-right tabular-nums")}>
                        {row.tokens ?? <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className={cn(cell, "pr-0")}>
                        <span className="flex items-start gap-1.5">
                          <span className="mt-0.5">
                            <ResultMark result={row.result} />
                          </span>
                          <span className="min-w-0">{row.resultLabel}</span>
                        </span>
                      </td>
                    </TableRow>
                    {reason ? (
                      <tr className="border-b border-border last:border-b-0">
                        <td
                          colSpan={6}
                          className="pb-2 pr-0 pt-0 text-xs text-secondary-foreground [overflow-wrap:anywhere]"
                        >
                          {row.error}
                        </td>
                      </tr>
                    ) : null}
                    {isOpen ? (
                      <tr
                        id={panelId}
                        data-call-detail={row.id}
                        className={cn("border-b border-border last:border-b-0", blockClass)}
                        onKeyDown={(event) => {
                          if (event.key !== "Escape") return;
                          event.preventDefault();
                          event.stopPropagation();
                          closeOpen(row.id);
                        }}
                      >
                        <td colSpan={6} className="pb-5 pl-5 pr-3 pt-3">
                          <div
                            role="region"
                            aria-label={t("diagnostics.detail.region", {
                              values: { job: row.job, time: row.when }
                            })}
                          >
                            <CallDetail t={t} row={row} />
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {next !== null ? (
          <Button onClick={() => state.showMore(next)}>{t("diagnostics.callLog.showMore")}</Button>
        ) : totals.count > rows.length ? (
          <p className="m-0 text-xs text-muted-foreground">
            {t("diagnostics.callLog.limitNote", {
              values: { count: new Intl.NumberFormat(t.locale).format(rows.length) }
            })}
          </p>
        ) : null}
        <Button
          variant="ghost"
          className={next === null && totals.count <= rows.length ? "-ml-[13px]" : undefined}
          onClick={() => setPruning(true)}
        >
          {t("diagnostics.callLog.prune")}
        </Button>
        {deleted !== null ? (
          <p role="status" className="m-0 text-xs text-secondary-foreground">
            {t(
              isSingular(t.locale, deleted)
                ? "diagnostics.prune.deletedOne"
                : "diagnostics.prune.deletedMany",
              {
                values: { count: new Intl.NumberFormat(t.locale).format(deleted) }
              }
            )}
          </p>
        ) : null}
      </div>
      <PruneDialog
        t={t}
        open={pruning}
        onOpenChange={setPruning}
        onDeleted={(count) => {
          setDeleted(count);
          // What was open may have lost its stored text or its record: it closes, the table is read again.
          setOpenId(null);
          state.refresh();
        }}
      />
    </div>
  );
}
