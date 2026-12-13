import { useId, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { ChevronDown, Inbox, Keyboard } from "lucide-react";
import type {
  ChangeSetRisk,
  InboxKind,
  InboxObject,
  InboxResolvedItem,
  InboxVerb
} from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from "../ui/dropdown-menu";
import { EmptyState } from "../ui/empty-state";
import { ErrorState } from "../ui/error-state";
import { InboxDetail, UndoBanner } from "./InboxDetail";
import { KeyBar, KeySheet } from "./InboxKeys";
import { InboxList } from "./InboxList";
import { InboxLoading } from "./InboxLoading";
import { ResolvedToday } from "./InboxResolved";
import { keyRows } from "./inbox-keys";
import { kindIcon } from "./inbox-marks";
import { kindLabels, kindOrder, riskLabels } from "./inbox-model";
import { selectedItem, type InboxState } from "./inbox-state";

export interface InboxViewProps {
  t: Translator;
  state: InboxState;
  /** Prefix of the list's option IDs (`aria-activedescendant`). */
  idPrefix: string;
  /** An object the detail tried to open could not be located. */
  openFailed: boolean;
  /** The screen itself holds the focus when the list is not there (empty, loading, failed). */
  rootRef?: Ref<HTMLDivElement>;
  listRef: Ref<HTMLUListElement>;
  detailRef: Ref<HTMLElement>;
  /** The keyboard of the whole screen (the host maps keys to the controller and moves the focus). */
  onKey: (event: KeyboardEvent<HTMLElement>) => void;
  onRetry: () => void;
  onFilter: (filter: { kind?: InboxKind | null; risk?: ChangeSetRisk | null }) => void;
  onSelect: (key: string) => void;
  onLoadMore: () => void;
  onVerb: (verb: InboxVerb) => void;
  onUndo: () => void;
  onHideUndo: () => void;
  onToggleHelp: () => void;
  onRetryDiff: () => void;
  onRetryNote: (noteId: string) => void;
  onRetryWhy: () => void;
  /** "Resolvidas hoje": opens or closes it, takes an item back, reads it again after a failure. */
  onToggleResolved: () => void;
  onUndoResolved: (item: InboxResolvedItem) => void;
  onRetryResolved: () => void;
  onOpenObject: (object: InboxObject) => void;
  onOpenSettings: () => void;
  /** Opens the calibration sample's setting, from a sample's "why" line (CALSAMP). */
  onOpenSampleSetting?: () => void;
  /**
   * The Inbox is the previous panel of a stack (design record §8): its item list alone, the item
   * that opened the panel beside it marked.
   */
  compact?: boolean;
  /** The item list's width in px (design record §3: 360, or 300 in the compact tier). */
  listWidth?: number;
  /**
   * The destination's 40 px key bar at the foot of the screen (design record §7.4), which also
   * opens the key sheet; without it a "Keyboard shortcuts" button in the header does.
   */
  keyBar?: boolean;
}

const riskFilters: readonly ChangeSetRisk[] = ["high", "medium", "low"];

/**
 * The Inbox screen: filters with their counts, the open items by risk and age, the selected item's
 * detail, an Undo for the last verb and the keyboard help. It covers loading, empty, error and
 * ready states, and every refusal stays visible as text; the controller owns the state.
 */
export function InboxView({ rootRef, ...props }: InboxViewProps) {
  const { t, state } = props;
  const helpId = useId();
  const resolvedId = `${helpId}-resolved`;
  const resolvedToday = (bare: boolean) => (
    <ResolvedToday
      t={t}
      resolved={state.resolved}
      open={state.resolvedOpen}
      bare={bare}
      now={state.readAt}
      actions={state.resolvedActions}
      panelId={resolvedId}
      onToggle={props.onToggleResolved}
      onUndo={props.onUndoResolved}
      onRetry={props.onRetryResolved}
    />
  );
  const item = selectedItem(state);
  const counts = state.counts;
  // A kind with nothing waiting is not offered, unless it is the one being shown.
  const offeredKinds = kindOrder.filter(
    (kind) => (counts?.byKind[kind] ?? 0) > 0 || state.filter.kind === kind
  );
  const empty = state.load.status === "ready" && state.items.length === 0;
  const loading = state.load.status === "loading";
  const rows = keyRows(item, loading);
  const filtered = state.filter.kind !== null || state.filter.risk !== null;
  // Nothing waits and no filter is set, or the read failed: nothing to filter and no key to press.
  const idle = (empty && !filtered) || state.load.status === "error";
  // Many kinds make a second row of chips: past five they fold into the "Tipo" menu at any width.
  // While the counts are read the control is the menu too (disabled), so it keeps its shape.
  const kindsAsSelect = offeredKinds.length > 5 || loading;
  if (props.compact)
    return (
      <div
        ref={rootRef}
        tabIndex={-1}
        aria-label={t("inbox.title")}
        role="region"
        className="flex h-full min-h-0 flex-col gap-2 outline-none"
        onKeyDown={props.onKey}
      >
        {state.load.status === "loading" ? (
          <InboxLoading t={t} compact listWidth={props.listWidth ?? 240} />
        ) : state.load.status === "error" ? (
          <ErrorState
            t={t}
            message={t("inbox.states.error")}
            kept={t("inbox.states.errorKept")}
            retryLabel={t("shell.actions.retry")}
            onRetry={props.onRetry}
          />
        ) : empty ? (
          <div role="status">
            <EmptyState
              variant="compact"
              headline={t("inbox.states.empty.title")}
              className="[&>div]:text-xs"
            >
              {t("inbox.states.empty.body")}
            </EmptyState>
          </div>
        ) : (
          <InboxList
            t={t}
            items={state.items}
            selectedKey={state.selectedKey}
            actions={state.actions}
            now={state.readAt}
            idPrefix={props.idPrefix}
            listRef={props.listRef}
            hasMore={state.nextCursor !== null}
            loadingMore={state.loadingMore}
            moreFailed={state.moreFailed}
            onSelect={props.onSelect}
            onLoadMore={props.onLoadMore}
          />
        )}
      </div>
    );
  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      aria-label={t("inbox.title")}
      role="region"
      className="flex h-full min-h-96 flex-col gap-3 outline-none"
      onKeyDown={props.onKey}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-sm text-secondary-foreground">
          {counts !== null && counts.total > 0
            ? counts.total === 1
              ? t("inbox.summaryOne")
              : t("inbox.summary", {
                  values: { count: new Intl.NumberFormat(t.locale).format(counts.total) }
                })
            : t("inbox.description")}
        </p>
        {/* The help floats over the screen, so opening it never pushes the list out of view. With
            nothing waiting, or nothing read, there is no key to press, so the help is not offered. */}
        {props.keyBar || idle ? null : (
          <div className="relative">
            <Button
              type="button"
              variant="ghost"
              aria-expanded={state.helpOpen}
              aria-controls={helpId}
              aria-keyshortcuts="?"
              onClick={props.onToggleHelp}
            >
              <Keyboard aria-hidden="true" />
              {t("inbox.keys.toggle")}
            </Button>
            {state.helpOpen ? (
              <KeySheet t={t} id={helpId} rows={rows} className="right-0 top-full mt-1" />
            ) : null}
          </div>
        )}
      </header>

      {idle ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {/* The kinds are chips from 1180 px; below it one "Tipo" menu holds them, so the bar is one row. */}
          <div
            role="group"
            aria-label={t("inbox.filters.label")}
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-2",
              kindsAsSelect ? "hidden" : "max-[1179px]:hidden"
            )}
          >
            <FilterChip
              pressed={state.filter.kind === null}
              label={t("inbox.filters.all")}
              count={counts?.total ?? null}
              t={t}
              onClick={() => props.onFilter({ kind: null })}
            />
            {offeredKinds.map((kind) => {
              const Icon = kindIcon[kind];
              return (
                <FilterChip
                  key={kind}
                  pressed={state.filter.kind === kind}
                  label={t(kindLabels[kind])}
                  count={counts?.byKind[kind] ?? 0}
                  icon={<Icon aria-hidden="true" />}
                  t={t}
                  onClick={() => props.onFilter({ kind })}
                />
              );
            })}
          </div>
          <FilterMenu
            t={t}
            label={t("inbox.filters.kind")}
            className={cn(!kindsAsSelect && "min-[1180px]:hidden")}
            disabled={loading}
            value={state.filter.kind ?? ""}
            options={[
              { value: "", label: t("inbox.filters.all"), count: counts?.total ?? null },
              ...offeredKinds.map((kind) => ({
                value: kind,
                label: t(kindLabels[kind]),
                count: counts?.byKind[kind] ?? 0
              }))
            ]}
            onChange={(value) => props.onFilter({ kind: (value || null) as InboxKind | null })}
          />
          <FilterMenu
            t={t}
            label={t("inbox.filters.risk.label")}
            className="ml-auto"
            disabled={loading}
            value={state.filter.risk ?? ""}
            options={[
              { value: "", label: t("inbox.filters.risk.any"), count: null },
              ...riskFilters.map((risk) => ({
                value: risk,
                label: t(riskLabels[risk]),
                count: null
              }))
            ]}
            onChange={(value) => props.onFilter({ risk: (value || null) as ChangeSetRisk | null })}
          />
        </div>
      )}

      {state.undo ? (
        <UndoBanner t={t} undo={state.undo} onUndo={props.onUndo} onHide={props.onHideUndo} />
      ) : null}

      {props.openFailed ? (
        <p role="alert" className="text-xs text-danger">
          {t("inbox.detail.openFailed")}
        </p>
      ) : null}

      <p role="status" aria-live="polite" className="sr-only">
        {state.announcement ? t(state.announcement, { values: state.announcementParams }) : ""}
      </p>

      {loading ? (
        <InboxLoading t={t} compact={false} listWidth={props.listWidth ?? 320} />
      ) : state.load.status === "error" ? (
        <ErrorState
          t={t}
          message={t("inbox.states.error")}
          kept={t("inbox.states.errorKept")}
          retryLabel={t("shell.actions.retry")}
          onRetry={props.onRetry}
        />
      ) : empty ? (
        <div className="grid max-w-xl self-start gap-4">
          <div role="status">
            {filtered ? (
              <EmptyState className="max-w-xl" headline={t("inbox.states.emptyFiltered")} />
            ) : (
              // The destination is empty as a whole: the page form its siblings use (Library, Map).
              <EmptyState
                variant="page"
                className="max-w-xl bg-surface"
                icon={<Inbox />}
                headline={t("inbox.states.empty.title")}
                action={
                  <Button
                    type="button"
                    variant="secondary"
                    aria-expanded={state.resolvedOpen}
                    {...(state.resolvedOpen ? { "aria-controls": resolvedId } : {})}
                    onClick={props.onToggleResolved}
                  >
                    {t(state.resolvedOpen ? "inbox.resolved.hide" : "inbox.resolved.show")}
                  </Button>
                }
              >
                {t("inbox.states.empty.body")}
              </EmptyState>
            )}
          </div>
          {!filtered && state.resolvedOpen ? resolvedToday(true) : null}
        </div>
      ) : (
        <div
          className="grid min-h-0 flex-1 grid-cols-[var(--inbox-list-w)_minmax(0,1fr)] gap-4"
          style={{ "--inbox-list-w": `${props.listWidth ?? 320}px` } as CSSProperties}
        >
          <InboxList
            t={t}
            items={state.items}
            selectedKey={state.selectedKey}
            actions={state.actions}
            now={state.readAt}
            idPrefix={props.idPrefix}
            listRef={props.listRef}
            hasMore={state.nextCursor !== null}
            loadingMore={state.loadingMore}
            moreFailed={state.moreFailed}
            onSelect={props.onSelect}
            onLoadMore={props.onLoadMore}
            footer={resolvedToday(false)}
          />
          <InboxDetail
            t={t}
            item={item}
            action={item ? state.actions[`${item.kind}:${item.id}`] : undefined}
            diff={item?.changeSet ? state.diffs[item.changeSet.id] : undefined}
            notes={state.notes}
            why={item ? state.whys[item.id] : undefined}
            now={state.readAt}
            regionRef={props.detailRef}
            onVerb={props.onVerb}
            onOpenObject={props.onOpenObject}
            onOpenSettings={props.onOpenSettings}
            {...(props.onOpenSampleSetting
              ? { onOpenSampleSetting: props.onOpenSampleSetting }
              : {})}
            onRetryDiff={props.onRetryDiff}
            onRetryNote={props.onRetryNote}
            onRetryWhy={props.onRetryWhy}
          />
        </div>
      )}
      {props.keyBar && !idle ? (
        <div className="relative -mx-6 -mb-5 mt-auto max-[1179px]:-mx-4">
          {state.helpOpen ? (
            <KeySheet t={t} id={helpId} rows={rows} className="bottom-full right-6 mb-1" />
          ) : null}
          <KeyBar
            t={t}
            rows={rows}
            helpOpen={state.helpOpen}
            helpId={helpId}
            onToggleHelp={props.onToggleHelp}
          />
        </div>
      ) : null}
    </div>
  );
}

interface FilterOption {
  value: string;
  label: string;
  /** Items of this kind; null where the option counts nothing (the risks). */
  count: number | null;
}

/**
 * A filter that folds its choices into the app's own menu ("Tipo: Tudo 235 ⌄"): the same chevron,
 * ring and surface as the rest of the chrome at every width, never the system's select. The chosen
 * option is a radio item, and the trigger names the filter and its current choice.
 */
function FilterMenu({
  t,
  label,
  value,
  options,
  disabled,
  className,
  onChange
}: {
  t: Translator;
  label: string;
  value: string;
  options: readonly FilterOption[];
  disabled: boolean;
  className?: string | false | undefined;
  onChange: (value: string) => void;
}) {
  const chosen = options.find((option) => option.value === value) ?? options[0]!;
  const count = (option: FilterOption) =>
    option.count === null ? null : new Intl.NumberFormat(t.locale).format(option.count);
  return (
    <div className={cn("flex items-center gap-2 text-xs text-secondary-foreground", className)}>
      <span aria-hidden="true">{label}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            aria-label={`${label}: ${chosen.label}`}
            data-filter-menu=""
            // The same width whichever choice is open, so the filters beside it never move.
            className="min-w-[14rem]"
          >
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span className="whitespace-nowrap">{chosen.label}</span>
              {count(chosen) === null ? null : (
                <span className="tabular-nums text-muted-foreground">{count(chosen)}</span>
              )}
            </span>
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.value || "all"} value={option.value}>
                <span className="flex items-baseline justify-between gap-4">
                  {option.label}
                  {count(option) === null ? null : (
                    <span className="tabular-nums text-muted-foreground">{count(option)}</span>
                  )}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function FilterChip({
  t,
  pressed,
  label,
  count,
  icon,
  onClick
}: {
  t: Translator;
  pressed: boolean;
  label: string;
  count: number | null;
  icon?: ReactNode;
  onClick: () => void;
}) {
  const shown = count === null ? null : new Intl.NumberFormat(t.locale).format(count);
  return (
    <Button
      type="button"
      aria-pressed={pressed}
      aria-label={
        shown === null ? label : t("inbox.filters.chip", { values: { kind: label, count: shown } })
      }
      onClick={onClick}
    >
      {icon}
      {label}
      {shown === null ? null : <span className="text-muted-foreground">{shown}</span>}
    </Button>
  );
}
