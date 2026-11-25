import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";

import { Button } from "../../components/ui/button";
import { Disclosure } from "../../components/ui/disclosure";
import { ErrorState } from "../../components/ui/error-state";
import { LoadingState, Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import {
  callDetailView,
  payloadSlice,
  payloadStep,
  type DetailFact,
  type PayloadView
} from "./call-detail-model";
import type { CallRowView } from "./call-log-model";
import { useCallDetail } from "./use-call-log";

/** A group's heading: stronger than the labels under it (the facts' labels are 12 px, the heading 14 px semibold). */
const groupTitle = "m-0 text-sm font-semibold text-foreground";

/**
 * The label column of a fact list: with the 12 px gap it ends where the table's Job column ends (the
 * table's own columns, 6.25 rem and 7 rem, less the panel's 20 px inset), so a value starts under
 * the Model column. Inside "Technical data" the disclosure's own indent (22 px) comes off too.
 */
const factColumns = "grid-cols-[11.25rem_minmax(0,1fr)]";
const technicalFactColumns = "grid-cols-[9.875rem_minmax(0,1fr)]";

/** A list of facts: the label on the left, the value on the right, wrapped where it must be to be read whole. */
function Facts({
  facts,
  columns = factColumns
}: {
  facts: readonly DetailFact[];
  columns?: string;
}) {
  return (
    <dl className={cn("m-0 grid gap-x-3 gap-y-1.5 text-sm", columns)}>
      {facts.map((item) => (
        <div
          key={item.id}
          data-fact={item.id}
          className="col-span-2 grid grid-cols-subgrid items-baseline"
        >
          <dt className="min-w-0 text-xs text-secondary-foreground [overflow-wrap:anywhere]">
            {item.label}
          </dt>
          <dd
            className={cn(
              "m-0 min-w-0 text-foreground [overflow-wrap:anywhere]",
              item.technical && "font-mono text-xs leading-5"
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A stored prompt, answer or block of technical data: the whole text, wrapped, in a box that scrolls
 * and takes the keyboard (so it is read without a pointer). A text over one step shows its first part
 * with the way to the rest, 32,000 characters at a time.
 */
function PayloadBlock({
  t,
  id,
  title,
  payload
}: {
  t: Translator;
  id: string;
  title: string;
  payload: PayloadView;
}) {
  const [limit, setLimit] = useState(payloadStep);
  const shown = payloadSlice(payload.text, limit);
  // Whether the box has more text below what it shows: said by a shade along its bottom edge (a
  // scrollbar is no sign on a Mac that hides it until the pointer scrolls).
  const box = useRef<HTMLPreElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const measure = useCallback(() => {
    const node = box.current;
    if (node) setMoreBelow(node.scrollHeight - node.scrollTop - node.clientHeight > 1);
  }, []);
  useLayoutEffect(measure, [measure, shown]);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measure]);
  const number = new Intl.NumberFormat(t.locale);
  const total = number.format(payload.text.length);
  const remaining = payload.text.length - shown.length;
  const next = Math.min(payloadStep, remaining);
  return (
    <section data-payload={id} className="grid min-w-0 gap-1.5">
      <h5 className="m-0 text-xs font-medium text-secondary-foreground">{title}</h5>
      <pre
        ref={box}
        onScroll={measure}
        data-more-below={moreBelow ? "" : undefined}
        tabIndex={0}
        role="region"
        aria-label={title}
        className={cn(
          // The box scrolls: a shade along its bottom edge says there is more, and the keyboard ring
          // shows only for the keyboard (the kit's ring).
          "focus-ring m-0 max-h-72 min-w-0 overflow-auto whitespace-pre-wrap rounded-md p-3",
          "border border-border-strong bg-background font-mono text-xs leading-5 text-foreground",
          "[overflow-wrap:anywhere] data-[more-below]:[box-shadow:inset_0_-1.25rem_0.75rem_-0.75rem_var(--border-strong)]"
        )}
      >
        {shown}
      </pre>
      {shown.length < payload.text.length ? (
        <div className="flex flex-wrap items-center gap-3 pt-3">
          <Button size="sm" variant="secondary" onClick={() => setLimit(limit + payloadStep)}>
            {t(
              remaining <= payloadStep
                ? "diagnostics.detail.text.showRest"
                : "diagnostics.detail.text.showNext",
              { values: { count: number.format(next) } }
            )}
          </Button>
          <span className="text-xs text-secondary-foreground tabular-nums">
            {t("diagnostics.detail.text.shown", {
              values: {
                shown: number.format(shown.length),
                total
              }
            })}
          </span>
        </div>
      ) : null}
    </section>
  );
}

/**
 * One call's facts, opened under its row of the call log (F6 T203 part b; D30 keeps the old
 * dashboard's per-call detail). The read is `monitoring.detail` when the row opens, in four states
 * said in place: loading (bars in the shape of the facts), found, missing (the record was deleted
 * after the list was read) and error (one sentence, what is kept, one retry). A prompt and an answer
 * appear only when main returns them, which it does only for a call made while "Prompts e respostas
 * completos" was on; otherwise the detail says so.
 */
export function CallDetail({ t, row }: { t: Translator; row: CallRowView }) {
  const { read, retry } = useCallDetail(row.id, `${row.result}|${row.duration ?? ""}`);
  // A failed call's message is a fact of the found detail; until it is read (or when it cannot be)
  // the line the row had stays here, in the same block.
  const message = (node: ReactNode) => (
    <div className="grid min-w-0 gap-3">
      {row.error ? (
        <p
          data-detail-message
          className="m-0 text-sm text-secondary-foreground [overflow-wrap:anywhere]"
        >
          {row.error}
        </p>
      ) : null}
      {node}
    </div>
  );

  if (read.status === "loading")
    return message(
      <div data-detail-state="loading">
        <LoadingState t={t} className="max-w-[34rem]">
          <div className="grid gap-2">
            {["w-full", "w-4/5", "w-full", "w-3/5", "w-full"].map((width, index) => (
              <div key={index} className={cn("grid gap-x-3", factColumns)}>
                <Skeleton className="h-3.5 w-3/4" />
                <Skeleton className={cn("h-3.5", width)} />
              </div>
            ))}
          </div>
        </LoadingState>
      </div>
    );

  if (read.status === "error")
    return message(
      <div data-detail-state="error">
        <ErrorState
          t={t}
          message={t("diagnostics.detail.errorTitle")}
          kept={t("diagnostics.callLog.errorKept")}
          retryLabel={t("shell.actions.retry")}
          onRetry={retry}
        />
      </div>
    );

  if (read.status === "missing")
    return message(
      <div data-detail-state="missing" role="status" className="grid max-w-(--measure) gap-1">
        <p className="m-0 text-sm font-semibold text-foreground">
          {t("diagnostics.detail.missingTitle")}
        </p>
        <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
          {t("diagnostics.detail.missingBody")}
        </p>
      </div>
    );

  const view = callDetailView(read.value, t);
  return (
    <div data-detail-state="found" className="grid min-w-0 gap-6">
      <section className="grid min-w-0 content-start gap-2">
        <h4 className={groupTitle}>{t("diagnostics.detail.groups.call")}</h4>
        <Facts facts={view.call} />
      </section>

      {view.usage.length > 0 ? (
        <section data-detail-usage className="grid min-w-0 content-start gap-2">
          <h4 className={groupTitle}>{t("diagnostics.detail.groups.usage")}</h4>
          <Facts facts={view.usage} />
          {view.usageNote ? (
            <p className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
              {view.usageNote}
            </p>
          ) : null}
        </section>
      ) : null}

      {view.sources.length > 0 ? (
        <section data-detail-sources className="grid min-w-0 content-start gap-2">
          <h4 className={groupTitle}>{t("diagnostics.detail.groups.sources")}</h4>
          <ul className="m-0 grid list-none gap-1.5 p-0 text-sm">
            {view.sources.map((source) => (
              <li key={source.id} className="min-w-0 text-foreground [overflow-wrap:anywhere]">
                {source.title}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section data-detail-text className="grid min-w-0 gap-3">
        <div className="grid gap-1">
          <h4 className={groupTitle}>{t("diagnostics.detail.groups.text")}</h4>
          {view.textKept ? (
            <p
              data-detail-text-kept
              className="m-0 max-w-(--measure) text-xs text-secondary-foreground [text-wrap:pretty]"
            >
              {view.textKept}
            </p>
          ) : null}
        </div>
        {view.input ? (
          <PayloadBlock
            t={t}
            id="input"
            title={t("diagnostics.detail.text.prompt")}
            payload={view.input}
          />
        ) : null}
        {view.output ? (
          <PayloadBlock
            t={t}
            id="output"
            title={t("diagnostics.detail.text.answer")}
            payload={view.output}
          />
        ) : null}
        {view.textNotes.map((note) => (
          <p
            key={note}
            data-detail-text-note
            className="m-0 max-w-(--measure) text-sm text-secondary-foreground [text-wrap:pretty]"
          >
            {note}
          </p>
        ))}
      </section>

      <Disclosure
        data-detail-technical
        summary={t("diagnostics.detail.groups.technical")}
        contentClassName="gap-4"
      >
        <Facts facts={view.technicalFacts} columns={technicalFactColumns} />
        {view.technical.map((block) => (
          <PayloadBlock
            key={block.id}
            t={t}
            id={block.id}
            title={block.label}
            payload={block.payload}
          />
        ))}
      </Disclosure>
    </div>
  );
}
