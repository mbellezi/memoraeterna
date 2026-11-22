import type { Translator } from "@app/i18n";

import { Skeleton } from "../../components/ui/skeleton";
import { impactLine } from "../../components/viz/alluvial/alluvial-copy";
import { alluvialModel } from "../../components/viz/alluvial/alluvial-model";
import { useAlluvialRead } from "../../components/viz/alluvial/use-alluvial-read";
import type { PanelLoadState } from "../PanelFrame";
import { formatView } from "../route";
import { ContextFrame } from "./context-parts";

/** The link look of the shape block's own links (its words start where the line's do). */
const linkClass = [
  "cursor-pointer rounded-sm border-0 bg-transparent p-0 text-xs font-medium text-accent",
  "hover:text-accent-hover hover:underline",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
].join(" ");

const inboxReview = formatView({ view: "inbox", kind: "review" });

/**
 * The structure change waiting for review, in one line: "Uma reorganização espera por você", its
 * impact numbers once the diff is read ("64 notas com caminho novo · 33 trocam de tópico · 0 conexões
 * perdidas"), and the way to the Inbox's review items, in this window (no "↗", as the Map's links).
 * A failed or gone read leaves the lead and the link: the Inbox says the rest. The topic panel's
 * shape block draws it (chain link 2 of T213's block); on its own surface it reports its state.
 */
export function PendingLine({
  t,
  changeSetId,
  onOpen,
  surface
}: {
  t: Translator;
  changeSetId: string;
  onOpen: (address: string) => void;
  /** Set on the line's own surface (the screens tool): it then reports its state as a frame. */
  surface?: string;
}) {
  const load = useAlluvialRead(changeSetId);
  const unnamed = t("topics.page.unnamed");
  const impact =
    load?.status === "ready" ? impactLine(t, alluvialModel(load.diff, { unnamed })) : null;
  const line = (
    <div
      role="note"
      aria-label={t("inbox.structure.pending.label")}
      className="grid min-w-0 gap-1 rounded-sm border border-dashed border-border-strong px-2 py-1.5 text-xs"
      data-topic-shape-pending=""
    >
      <p className="m-0 text-sm text-foreground">{t("inbox.structure.pending.lead")}</p>
      {load?.status === "loading" ? (
        <Skeleton className="h-4 w-4/5 rounded-sm" />
      ) : impact ? (
        <p className="m-0 text-secondary-foreground [text-wrap:pretty]">{impact}</p>
      ) : null}
      <p className="m-0">
        <button type="button" onClick={() => onOpen(inboxReview)} className={linkClass}>
          {t("inbox.structure.pending.open")}
        </button>
      </p>
    </div>
  );
  const state: PanelLoadState =
    load?.status === "ready"
      ? "success"
      : load?.status === "error"
        ? "error"
        : load?.status === "missing"
          ? "empty"
          : "loading";
  return surface ? (
    <ContextFrame surface={surface} state={state}>
      {line}
    </ContextFrame>
  ) : (
    line
  );
}
