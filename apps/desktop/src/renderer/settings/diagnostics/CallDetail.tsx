import { useState } from "react";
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

const groupTitle = "m-0 text-xs font-semibold text-secondary-foreground";

/** A list of facts: the label on the left, the value on the right, wrapped where it must be to be read whole. */
function Facts({ facts }: { facts: readonly DetailFact[] }) {
  return (
    <dl className="m-0 grid grid-cols-[minmax(6rem,9rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      {facts.map((item) => (
        <div key={item.id} data-fact={item.id} className="col-span-2 grid grid-cols-subgrid">
          <dt className="min-w-0 text-secondary-foreground [overflow-wrap:anywhere]">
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
  const total = new Intl.NumberFormat(t.locale).format(payload.text.length);
  return (
    <section data-payload={id} className="grid min-w-0 gap-1.5">
      <h5 className="m-0 text-xs font-medium text-secondary-foreground">{title}</h5>
      <pre
        tabIndex={0}
        role="region"
        aria-label={title}
        className={cn(
          "focus-ring m-0 max-h-72 min-w-0 overflow-auto whitespace-pre-wrap rounded-md p-3",
          "border border-border-strong bg-background font-mono text-xs leading-5 text-foreground",
          "[overflow-wrap:anywhere]"
        )}
      >
        {shown}
      </pre>
      {shown.length < payload.text.length ? (
        <div className="flex items-center gap-3">
          <Button size="sm" variant="secondary" onClick={() => setLimit(limit + payloadStep)}>
            {t("diagnostics.detail.text.showMore")}
          </Button>
          <span className="text-xs text-secondary-foreground tabular-nums">
            {t("diagnostics.detail.text.shown", {
              values: {
                shown: new Intl.NumberFormat(t.locale).format(shown.length),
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

  if (read.status === "loading")
    return (
      <div data-detail-state="loading">
        <LoadingState t={t} className="max-w-[34rem]">
          <div className="grid gap-2">
            {["w-full", "w-4/5", "w-full", "w-3/5", "w-full"].map((width, index) => (
              <div key={index} className="grid grid-cols-[minmax(6rem,9rem)_minmax(0,1fr)] gap-3">
                <Skeleton className="h-3.5 w-3/4" />
                <Skeleton className={cn("h-3.5", width)} />
              </div>
            ))}
          </div>
        </LoadingState>
      </div>
    );

  if (read.status === "error")
    return (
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
    return (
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
    <div data-detail-state="found" className="grid min-w-0 gap-4">
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(24rem,1fr))] gap-x-8 gap-y-4">
        <section className="grid min-w-0 content-start gap-1.5">
          <h4 className={groupTitle}>{t("diagnostics.detail.groups.call")}</h4>
          <Facts facts={view.call} />
        </section>
        <div className="grid min-w-0 content-start gap-4">
          <section className="grid min-w-0 content-start gap-1.5">
            <h4 className={groupTitle}>{t("diagnostics.detail.groups.usage")}</h4>
            <Facts facts={view.usage} />
            {view.usageNote ? (
              <p className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
                {view.usageNote}
              </p>
            ) : null}
          </section>
          {view.sources.length > 0 ? (
            <section data-detail-sources className="grid min-w-0 content-start gap-1.5">
              <h4 className={groupTitle}>{t("diagnostics.detail.groups.sources")}</h4>
              <ul className="m-0 grid list-none gap-1.5 p-0 text-sm">
                {view.sources.map((source) => (
                  <li key={source.id} className="grid min-w-0 gap-0.5">
                    <span className="text-foreground [overflow-wrap:anywhere]">{source.title}</span>
                    <span className="font-mono text-xs leading-5 text-secondary-foreground [overflow-wrap:anywhere]">
                      {source.id}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>

      <section data-detail-text className="grid min-w-0 gap-2">
        <h4 className={groupTitle}>{t("diagnostics.detail.groups.text")}</h4>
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

      {view.technical.length > 0 ? (
        <Disclosure summary={t("diagnostics.detail.groups.technical")} contentClassName="gap-3">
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
      ) : null}
    </div>
  );
}
