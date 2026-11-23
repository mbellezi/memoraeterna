import { Fragment, useRef, type ReactNode, type Ref } from "react";
import type { InboxItem } from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { relationTypeView } from "../../lib/relation-stance";
import { useWholeRows, wholeRowsFadeClass } from "../../lib/use-whole-rows";
import { Button } from "../ui/button";
import type { InboxItemAction } from "./inbox-state";
import { keyOf } from "./inbox-state";
import { isConnection } from "./inbox-keys";
import { kindIcon, RiskMark, SampleGroupMark, SampleTag } from "./inbox-marks";
import {
  ageText,
  confidenceWord,
  inboxGroupOf,
  isSample,
  itemSubject,
  itemTitle,
  kindWords,
  objectName,
  probabilityOf,
  riskLabels
} from "./inbox-model";

export interface InboxListProps {
  t: Translator;
  items: readonly InboxItem[];
  selectedKey: string | null;
  actions: Readonly<Record<string, InboxItemAction>>;
  /** The time ages are measured to (a number, so the list renders the same twice). */
  now: number;
  /** Prefix of the option IDs: the list names its selected option with `aria-activedescendant`. */
  idPrefix: string;
  listRef: Ref<HTMLUListElement>;
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  onSelect: (key: string) => void;
  onLoadMore: () => void;
  /** Stands under the scrolling items, in the list's column ("Resolvidas hoje"). */
  footer?: ReactNode;
}

export const optionId = (prefix: string, index: number): string => `${prefix}-option-${index}`;

/**
 * A row that asks "keep this connection?" of a relation a decider proposed: a suggestion, or a
 * contradiction between two notes (not a Divergence an overview patch kept). Each says how sure the
 * decider was, with the same words.
 */
const isRelationSuggestion = (item: InboxItem): boolean =>
  item.kind === "suggestion" || (item.kind === "contradiction" && item.variant !== "divergence");

/** The relation type a suggestion proposes (a word the stance table knows, else "related"). */
const relationTypeOf = (item: InboxItem): string =>
  typeof item.params.relationType === "string" ? item.params.relationType : "related";

/**
 * The attribute the screen puts on the list while it holds the focus only because the view was
 * shown (`InboxScreen`): the keys work, but no ring is drawn until the person uses them.
 */
export const quietFocusAttribute = "data-quiet-focus";

/**
 * The rows the list may end on (whole-rows fit): the items, never a group's heading, so a heading
 * shows with at least one row of its group under it, or not at all.
 */
export const inboxListStops = "ul > li:not([data-inbox-group])";

/**
 * The selected row (design record §7.4): a raised sheet (`--shadow-sheet`) with the selected tint
 * and the 2 px accent bar, as the palette and the Map table mark their current row. The full inset
 * ring is the list's keyboard focus only (§4.8), and not while the focus is the one the view took
 * when it was shown: a ring at load read as a selection drawn like focus (gate U2, fifth reading).
 */
const selectedRowClass = cn(
  "relative bg-surface-selected [box-shadow:inset_2px_0_0_0_var(--accent),var(--shadow-sheet)]",
  "[.group:focus-visible:not([data-quiet-focus])_&]:outline-2",
  "[.group:focus-visible:not([data-quiet-focus])_&]:-outline-offset-2",
  "[.group:focus-visible:not([data-quiet-focus])_&]:outline-accent"
);

/**
 * The two notes a verdict on a connection joins, or null for any other item. Every such item asks
 * the same question ("Keep this connection?"), so a row leads with what differs: the pair.
 */
export function connectionPair(t: Translator, item: InboxItem): readonly [string, string] | null {
  const [first, second] = item.objects;
  if (!isConnection(item) || !first || !second) return null;
  return [objectName(t, first), objectName(t, second)];
}

/**
 * The words of a connection's lead, "A ↔ B": a real space before the muted arrow and a no-break
 * space after it, so a long pair breaks before the arrow, which then leads the second note's line.
 * The Inbox list and Home's "Precisa de você" column both lead a connection with it.
 */
export function PairWords({ pair }: { pair: readonly [string, string] }) {
  return (
    <>
      {pair[0]}{" "}
      <span aria-hidden="true" className="font-normal text-muted-foreground">
        ↔
      </span>
      <span className="sr-only">·</span>
      {"\u00a0"}
      {pair[1]}
    </>
  );
}

/**
 * A row's header: the kind's glyph, then a wrapping group of the kind's words and how long ago the
 * item arose. One rule for every row: the kind stays on one line whenever it fits the row by itself
 * (its flex basis is its words on one line, capped at the group's width by `max-w-full`), the age sits on that line when both fit with a gap of
 * 0.5rem that never closes, and otherwise the whole age drops to its own line, which starts at the
 * kind's text because the glyph stands outside the group. The kind wraps at word boundaries only
 * when it alone is wider than the row. The wide Inbox keeps one line.
 */
export function InboxItemHeader({ t, item, now }: { t: Translator; item: InboxItem; now: number }) {
  const Icon = kindIcon[item.kind];
  return (
    <div data-inbox-item-header="" className="flex items-start gap-1.5">
      <Icon className="mt-[3px] size-3.5 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2">
        <span className="max-w-full min-w-0 flex-auto text-xs leading-5 text-secondary-foreground">
          {t(kindWords[item.kind])}
        </span>
        <span className="shrink-0 text-xs leading-5 whitespace-nowrap text-muted-foreground">
          {ageText(t, item.at, now)}
        </span>
      </div>
    </div>
  );
}

/**
 * The open items as a listbox with one tab stop: arrows (and `j`, `k`) move the selection, which
 * the detail follows. The list is ordered by risk, so a header with the risk's glyph and word opens
 * each run of items (a screen reader hears the risk in each option instead); an item says its kind
 * and how long ago it arose, its title and what it is about (a connection leads with its two notes
 * instead). Nothing here is an ID. The selected row is a raised sheet with the accent bar; the
 * keyboard ring is drawn inside it, so no parent can clip it.
 */
export function InboxList({
  t,
  items,
  selectedKey,
  actions,
  now,
  idPrefix,
  listRef,
  hasMore,
  loadingMore,
  moreFailed,
  onSelect,
  onLoadMore,
  footer
}: InboxListProps) {
  const selectedIndex = items.findIndex((item) => keyOf(item) === selectedKey);
  // The list ends on a whole row above the footer, the next one under a fade.
  const scroller = useRef<HTMLDivElement>(null);
  useWholeRows(
    scroller,
    inboxListStops,
    [items, hasMore, moreFailed, loadingMore, footer !== undefined],
    // The column's height less the footer under the list and the gap between them: read from the
    // layout, never from the scroller, so a trim is never undone to measure.
    (element) => {
      const footerBox = element.nextElementSibling as HTMLElement | null;
      return (
        (element.parentElement?.clientHeight ?? 0) - (footerBox ? footerBox.offsetHeight + 8 : 0)
      );
    },
    (element) => (element.nextElementSibling ? [element.nextElementSibling] : [])
  );
  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-2">
      {/* The scroller is `relative`, so the screen-reader labels inside it never lengthen the page. */}
      <div
        ref={scroller}
        className={cn(
          "relative flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto",
          wholeRowsFadeClass
        )}
      >
        <ul
          ref={listRef}
          role="listbox"
          tabIndex={0}
          aria-label={t("inbox.list.label")}
          aria-activedescendant={selectedIndex >= 0 ? optionId(idPrefix, selectedIndex) : undefined}
          className={cn(
            "group flex flex-col rounded-lg border border-border-strong bg-surface outline-none",
            // The list is the tab stop and the options are its active descendants: the list shows the focus.
            "focus-ring-inset"
          )}
        >
          {items.map((item, index) => {
            const key = keyOf(item);
            const selected = key === selectedKey;
            const pending = actions[key]?.status === "pending";
            // The runs follow the list's order: each risk, then the calibration samples' own group.
            const group = inboxGroupOf(item);
            const firstOfGroup = index === 0 || inboxGroupOf(items[index - 1]!) !== group;
            const sample = isSample(item.variant);
            const pair = connectionPair(t, item);
            const relationRow = isRelationSuggestion(item);
            const confidence =
              relationRow && !sample ? confidenceWord(t, probabilityOf(item), item.variant) : null;
            return (
              <Fragment key={key}>
                {firstOfGroup ? (
                  <li
                    role="presentation"
                    aria-hidden="true"
                    data-inbox-group={group}
                    className="flex items-center border-b border-border bg-soft px-3 py-1.5 first:rounded-t-lg"
                  >
                    {group === "sample" ? (
                      <SampleGroupMark t={t} />
                    ) : (
                      <RiskMark t={t} risk={item.risk} />
                    )}
                  </li>
                ) : null}
                <li
                  id={optionId(idPrefix, index)}
                  role="option"
                  aria-selected={selected}
                  aria-current={selected ? "true" : undefined}
                  aria-busy={pending || undefined}
                  onClick={() => onSelect(key)}
                  className={cn(
                    "flex cursor-pointer flex-col gap-1 border-b border-border px-3 py-2.5 last:border-b-0",
                    selected ? selectedRowClass : "hover:bg-surface-hover",
                    pending && "opacity-60"
                  )}
                >
                  <span className="sr-only">
                    {sample ? t("inbox.sampleGroup") : t(riskLabels[item.risk])}
                  </span>
                  <InboxItemHeader t={t} item={item} now={now} />
                  {pair ? (
                    <>
                      <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                        <PairWords pair={pair} />
                      </p>
                      {/* What the suggestion says of the two notes and how sure the decider was, as
                        the detail's risk line says it: a word, and the percentage where the decider
                        wrote one, never a number made up (D33). */}
                      {relationRow ? (
                        <p
                          data-confidence=""
                          className={cn(
                            "text-xs text-secondary-foreground [overflow-wrap:anywhere]",
                            sample && "flex flex-wrap items-center gap-x-2 gap-y-1"
                          )}
                        >
                          {sample ? (
                            <>
                              <span>{t(relationTypeView(relationTypeOf(item)).wordKey)}</span>
                              <SampleTag t={t} />
                            </>
                          ) : (
                            <>
                              {t(relationTypeView(relationTypeOf(item)).wordKey)}
                              {confidence === null ? null : ` · ${confidence}`}
                            </>
                          )}
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                        {itemTitle(t, item)}
                      </p>
                      <p className="text-xs text-secondary-foreground [overflow-wrap:anywhere]">
                        {itemSubject(t, item)}
                      </p>
                    </>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ul>
        {hasMore ? (
          <div className="flex flex-col items-start gap-1">
            <Button type="button" disabled={loadingMore} onClick={onLoadMore}>
              {loadingMore ? t("inbox.states.loadingMore") : t("inbox.states.loadMore")}
            </Button>
            {moreFailed ? (
              <p role="alert" className="text-xs text-danger">
                {t("inbox.states.moreFailed")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      {footer ? <div className="flex-none">{footer}</div> : null}
    </div>
  );
}
