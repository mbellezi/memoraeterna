import { useEffect, useRef } from "react";
import { ChevronDown, ChevronRight, Undo2 } from "lucide-react";
import type { InboxItem, InboxResolvedItem } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { isSingular } from "../../lib/plural";
import { useWholeRows, wholeRowsFadeClass } from "../../lib/use-whole-rows";
import { SeparatedRow } from "../../workspace/context/context-parts";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { keyOf } from "./inbox-state";
import type { InboxItemAction, InboxResolvedLoad } from "./inbox-state";
import { PairWords, connectionPair } from "./InboxList";
import { kindIcon } from "./inbox-marks";
import { ageText, itemSubject, itemTitle, kindWords } from "./inbox-model";

/** A decision this young wears the accent new-dot and "agora" (design record 5.2). */
export const freshWithinMs = 60_000;

/** The open item a closed one was, so its words come from the same message keys. */
const asOpen = (item: InboxResolvedItem): InboxItem => ({
  kind: item.kind,
  id: item.id,
  risk: "low",
  variant: item.variant,
  at: item.at,
  params: item.params,
  objects: item.objects,
  changeSet: null,
  actions: []
});

const verdictWords = {
  kept: "inbox.resolved.by.kept",
  removed: "inbox.resolved.by.removed",
  dismissed: "inbox.resolved.by.dismissed"
} as const satisfies Record<"kept" | "removed" | "dismissed", MessageKey>;

/**
 * Who decided and what, one sentence pattern: the owner's verdicts read "Você manteve", "Você
 * removeu", "Você dispensou"; a finding the store only records as closed reads "Foi encerrado",
 * because the store does not know who closed it (it never says the Gardener did).
 */
export function resolutionWords(t: Translator, item: InboxResolvedItem): string {
  if (item.by === "owner" && item.resolution !== "resolved")
    return t(verdictWords[item.resolution]);
  return t("inbox.resolved.by.closed");
}

/** The rows after `key` that offer Undo, then the toggle: where the focus goes when `key` is gone. */
export function focusAfterUndo(
  items: readonly InboxResolvedItem[],
  key: string
): { row: string } | { row: null } {
  const index = items.findIndex((item) => keyOf(item) === key);
  const next = items.slice(index + 1).find((item) => item.undoable);
  const before = items.slice(0, Math.max(0, index)).findLast((item) => item.undoable);
  const target = next ?? before;
  return { row: target ? keyOf(target) : null };
}

export interface ResolvedTodayProps {
  t: Translator;
  resolved: InboxResolvedLoad;
  open: boolean;
  /** The clock the ages are measured to (the list's read time: a render is not a clock). */
  now: number;
  /** Per item key: an Undo under way or refused. */
  actions: Readonly<Record<string, InboxItemAction>>;
  /** The id of the region the toggle controls. */
  panelId: string;
  /** The panel stands open on its own (the empty Inbox's "Ver resolvidas"): no toggle row. */
  bare?: boolean;
  onToggle: () => void;
  onUndo: (item: InboxResolvedItem) => void;
  onRetry: () => void;
}

/**
 * "Resolvidas hoje" (design record 7.4): what was decided today, newest first, each with who decided
 * and, where the store allows it, "Desfazer". A relation's Keep and Remove are final, so those rows
 * carry no Undo. Never struck through: a decision is a fact, not a deletion. The foot of the list
 * column, so the open items above it keep the height; closed until the person opens it. Its rows
 * scroll inside it and end on a whole row.
 */
export function ResolvedToday(props: ResolvedTodayProps) {
  const { t, resolved, open, bare = false, panelId } = props;
  const total = resolved.status === "ready" ? resolved.total : null;
  const shownOpen = open || bare;
  const section = useRef<HTMLElement>(null);
  // Where the focus goes when the row that held it is gone (an Undo took the item out).
  const pending = useRef<{ key: string; next: string | null } | null>(null);
  const items = resolved.status === "ready" ? resolved.items : null;
  useEffect(() => {
    const wanted = pending.current;
    if (!wanted || items === null) return;
    const refused = props.actions[wanted.key]?.status === "refused";
    const gone = !items.some((item) => keyOf(item) === wanted.key);
    if (!gone && !refused) return;
    pending.current = null;
    if (refused) return;
    const active = document.activeElement;
    // The focus is still on something: only a focus that dropped to the page is carried on.
    if (active && active !== document.body && document.contains(active)) return;
    const root = section.current;
    const target =
      (wanted.next
        ? [...(root?.querySelectorAll<HTMLElement>("[data-resolved-undo]") ?? [])].find(
            (button) => button.getAttribute("data-resolved-undo") === wanted.next
          )
        : null) ??
      root?.querySelector<HTMLElement>("[data-resolved-toggle]") ??
      root;
    target?.focus({ preventScroll: true });
  });
  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={t("inbox.resolved.title")}
      data-inbox-resolved=""
      data-state={resolved.status}
      className={cn(
        "grid min-w-0 gap-1 outline-none",
        bare ? "" : "flex-none border-t border-border pt-2"
      )}
    >
      {bare ? (
        <h3 className="m-0 text-xs font-medium text-secondary-foreground">
          {t("inbox.resolved.title")}
        </h3>
      ) : (
        <button
          type="button"
          data-resolved-toggle=""
          aria-expanded={open}
          {...(open ? { "aria-controls": panelId } : {})}
          onClick={props.onToggle}
          className={cn(
            "flex min-h-7 w-full cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1 text-left",
            "text-xs font-medium text-secondary-foreground hover:bg-surface-hover hover:text-foreground",
            "focus-ring-inset"
          )}
        >
          {open ? (
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          {t("inbox.resolved.title")}
          {total === null || total === 0 ? null : (
            <span className="tabular-nums text-muted-foreground">
              {new Intl.NumberFormat(t.locale).format(total)}
            </span>
          )}
        </button>
      )}
      {shownOpen ? (
        <div id={panelId} className="grid min-w-0 gap-1">
          <ResolvedBody
            {...props}
            onUndo={(item) => {
              pending.current = {
                key: keyOf(item),
                next: focusAfterUndo(resolved.status === "ready" ? resolved.items : [], keyOf(item))
                  .row
              };
              props.onUndo(item);
            }}
          />
        </div>
      ) : null}
    </section>
  );
}

function ResolvedBody({ t, resolved, now, actions, bare, onUndo, onRetry }: ResolvedTodayProps) {
  const scroller = useRef<HTMLUListElement>(null);
  const rowCap = bare ? 384 : 232;
  useWholeRows(
    scroller,
    "[data-resolved-item]",
    [
      resolved.status === "ready" ? resolved.items : null,
      // A refusal or a busy label changes a row's height.
      Object.entries(actions)
        .map(([key, action]) => `${key}:${action.status}`)
        .join("|")
    ],
    () => rowCap
  );
  if (resolved.status === "idle" || resolved.status === "loading")
    return (
      <div role="status" aria-busy="true" className="relative grid gap-2 px-1 py-1">
        <span className="sr-only">{t("inbox.resolved.loading")}</span>
        <Skeleton className="h-3.5 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    );
  if (resolved.status === "error")
    return (
      <div role="alert" className="grid justify-items-start gap-1 px-1 py-1">
        <p className="m-0 text-xs text-secondary-foreground">{t("inbox.resolved.error")}</p>
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          {t("shell.actions.retry")}
        </Button>
      </div>
    );
  if (resolved.items.length === 0)
    return (
      <p className="m-0 px-1 py-1 text-xs text-secondary-foreground [text-wrap:pretty]">
        {t("inbox.resolved.empty")}
      </p>
    );
  const shown = resolved.items.length + resolved.omitted;
  const hidden = Math.max(0, resolved.total - shown);
  return (
    <>
      {/* What can be undone, said once under the header (every undoable row shows its Desfazer). */}
      <p data-resolved-undo-note="" className="m-0 px-1 text-xs text-muted-foreground">
        {t("inbox.resolved.undoNote")}
      </p>
      <ul
        ref={scroller}
        className={cn("relative m-0 grid list-none gap-0 overflow-y-auto p-0", wholeRowsFadeClass)}
      >
        {resolved.items.map((item) => {
          const key = keyOf(item);
          const open = asOpen(item);
          const pair = connectionPair(t, open);
          const Icon = kindIcon[item.kind];
          const action = actions[key];
          const busy = action?.status === "pending";
          const fresh = now - Date.parse(item.at) < freshWithinMs;
          const title = pair ? pair.join(" ↔ ") : itemTitle(t, open);
          return (
            <li
              key={key}
              data-resolved-item={key}
              className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 border-t border-border px-1 py-1.5 first:border-t-0"
            >
              <Icon aria-hidden="true" className="mt-0.5 size-3.5 text-muted-foreground" />
              <div className="grid min-w-0 gap-0.5">
                <p className="m-0 text-sm text-foreground [overflow-wrap:anywhere] [text-wrap:pretty]">
                  {pair ? <PairWords pair={pair} /> : itemTitle(t, open)}
                </p>
                {pair ? null : (
                  <p className="m-0 text-xs text-secondary-foreground [overflow-wrap:anywhere]">
                    {itemSubject(t, open)}
                  </p>
                )}
                {/* One separated row: the kind, the decision, when. A "·" never starts or ends a line. */}
                <SeparatedRow
                  className="text-xs leading-5 text-muted-foreground"
                  items={[
                    t(kindWords[item.kind]),
                    <span key="who" className="text-secondary-foreground">
                      {resolutionWords(t, item)}
                    </span>,
                    fresh ? (
                      <span key="when" className="inline-flex items-center gap-1 text-foreground">
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
                        {ageText(t, item.at, now)}
                      </span>
                    ) : (
                      ageText(t, item.at, now)
                    )
                  ]}
                />
                {item.undoable ? (
                  // The ghost button's own padding is pulled back: its glyph stands on the text edge.
                  <div className="-ml-2.5 mt-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-resolved-undo={key}
                      aria-label={t("inbox.resolved.undoLabel", { values: { title } })}
                      busy={busy}
                      onClick={() => {
                        if (!busy) onUndo(item);
                      }}
                    >
                      <Undo2 aria-hidden="true" />
                      {busy ? t("activity.done.undoing") : t("activity.done.undo")}
                    </Button>
                  </div>
                ) : null}
                {action?.status === "refused" ? (
                  <p role="status" className="m-0 text-xs text-secondary-foreground">
                    {t(action.message)}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {hidden > 0 ? (
        <p className="m-0 px-1 text-xs text-muted-foreground">
          {t(isSingular(t.locale, hidden) ? "inbox.resolved.moreOne" : "inbox.resolved.moreOther", {
            values: { count: new Intl.NumberFormat(t.locale).format(hidden) }
          })}
        </p>
      ) : null}
    </>
  );
}
