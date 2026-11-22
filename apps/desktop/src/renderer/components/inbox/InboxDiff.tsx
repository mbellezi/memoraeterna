import { useId } from "react";
import type { ChangesDiff } from "@app/domain";
import type { Translator } from "@app/i18n";

import { AlluvialFigure } from "../viz/alluvial/AlluvialFigure";
import { Button } from "../ui/button";
import { overviewDiffView, relationDiffRows } from "./inbox-diff-model";
import type { InboxDiffLoad } from "./inbox-state";

export interface InboxDiffProps {
  t: Translator;
  load: InboxDiffLoad | undefined;
  onRetry: () => void;
  /** Opens a topic the structural diff names (one that still exists). */
  onOpenTopic?: ((topicId: string) => void) | undefined;
}

/**
 * What a change-set would change, read from `changes.diff`: a structure change as the alluvial of
 * its notes before and after on one scale, with its impact numbers and its "O que muda" table (F6
 * T215, D11), the connections a pass touched, an overview before and after with the Divergences
 * kept beside it.
 */
export function InboxDiff({ t, load, onRetry, onOpenTopic }: InboxDiffProps) {
  const headingId = useId();
  // A structure change's card has its own kicker: the heading stays for the section's name only,
  // so the drawing starts higher in the first screen (round 2, B2).
  const card = load?.status === "ready" && load.diff.kind === "topic";
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3
        id={headingId}
        className={card ? "sr-only" : "text-xs font-semibold text-secondary-foreground"}
      >
        {t("inbox.diff.title")}
      </h3>
      <DiffBody t={t} load={load} onRetry={onRetry} onOpenTopic={onOpenTopic} />
    </section>
  );
}

function DiffBody({ t, load, onRetry, onOpenTopic }: InboxDiffProps) {
  if (!load || load.status === "loading")
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t("inbox.diff.loading")}
      </p>
    );
  if (load.status === "missing")
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t("inbox.diff.missing")}
      </p>
    );
  if (load.status === "error")
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-danger">
        <p>{t("inbox.diff.error")}</p>
        <Button type="button" onClick={onRetry}>
          {t("shell.actions.retry")}
        </Button>
      </div>
    );
  return <DiffContent t={t} diff={load.diff} onOpenTopic={onOpenTopic} />;
}

function hiddenNote(t: Translator, hidden: number) {
  if (hidden <= 0) return null;
  return (
    <p className="text-xs text-muted-foreground">
      {t("inbox.diff.hidden", {
        values: { count: new Intl.NumberFormat(t.locale).format(hidden) }
      })}
    </p>
  );
}

function DiffContent({
  t,
  diff,
  onOpenTopic
}: {
  t: Translator;
  diff: ChangesDiff;
  onOpenTopic: ((topicId: string) => void) | undefined;
}) {
  // A new change-set starts on the chart with nothing selected (the figure's own rule).
  if (diff.kind === "topic")
    return <AlluvialFigure t={t} load={{ status: "ready", diff }} onOpenTopic={onOpenTopic} />;
  if (diff.kind === "relation") {
    const rows = relationDiffRows(t, diff.relations);
    return (
      <>
        <table className="w-full border-collapse text-left text-xs">
          <caption className="sr-only">{t("inbox.diff.relation.caption")}</caption>
          <thead>
            <tr className="text-secondary-foreground">
              <th scope="col" className="py-1 pr-3 font-semibold">
                {t("inbox.diff.relation.connection")}
              </th>
              <th scope="col" className="py-1 pr-3 font-semibold">
                {t("inbox.diff.relation.change")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-t border-border align-top">
                <td className="py-1.5 pr-3 text-foreground [overflow-wrap:anywhere]">
                  {row.between}
                  <span className="block text-muted-foreground">{row.type}</span>
                </td>
                <td className="py-1.5 pr-3 text-foreground">{row.changeLabel}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {hiddenNote(t, diff.hidden)}
      </>
    );
  }
  const view = overviewDiffView(t, diff);
  const sides = [
    { id: "before", title: t("inbox.diff.overview.before"), side: view.before },
    { id: "after", title: t("inbox.diff.overview.after"), side: view.after }
  ] as const;
  return (
    <>
      <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{view.topic}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {sides.map(({ id, title, side }) => (
          <section key={id} className="flex min-w-0 flex-col gap-1 rounded-md bg-soft p-3">
            <h4 className="text-xs font-semibold text-secondary-foreground">{title}</h4>
            {side && side.paragraphs.length > 0 ? (
              side.paragraphs.map((paragraph, index) => (
                <p key={index} className="text-xs text-foreground [overflow-wrap:anywhere]">
                  {paragraph}
                </p>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">{t("inbox.diff.overview.empty")}</p>
            )}
          </section>
        ))}
      </div>
      {view.divergences.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h4 className="text-xs font-semibold text-secondary-foreground">
            {t("inbox.diff.overview.divergences")}
          </h4>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-foreground">
            {view.divergences.map((sentence, index) => (
              <li key={index} className="[overflow-wrap:anywhere]">
                {sentence}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
