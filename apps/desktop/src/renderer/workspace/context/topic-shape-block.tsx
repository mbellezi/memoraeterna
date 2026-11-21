import type { TopicShape } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cell, countPhrase, formatCount } from "../../components/viz";
import { buildArvTree, cellStepOf, type ArvNode } from "../destinations/map/shape/map-icicle";
import { nodeName } from "../destinations/map/shape/shape-model";
import type { PanelLoadState } from "../PanelFrame";
import { useContextRead } from "./context-reads";
import { ContextFrame } from "./context-parts";

/**
 * The topic context panel's shape block (F6 T213, design §5.2 "Topic panel"): the topic's own
 * subtopics as a list-icicle, one row each, the bar as long as its share of the topic's notes and
 * filled with the step of its share new in 7 days when the read carries it, the notes filed on the
 * topic itself last in the dashed outline. "Abrir na Árvore ↗" opens the Map at the topic; "Abrir
 * no Ramo ↗" only where the Map has that lens (`branchAddress`). Chain link 1: T215 follows.
 */
export interface TopicShapeBlockProps {
  t: Translator;
  id: string;
  active: boolean;
  /** The topic's address: a change to it reads again. */
  address: string;
  treeAddress: string;
  branchAddress?: string | null;
  onOpen: (address: string) => void;
  /** Set on the block's own surface: it then reports its state as a context frame. */
  surface?: string;
}

/** Up to this many rows; the rest are counted on the last one. */
const blockRows = 8;

export function TopicShapeBlock({
  t,
  id,
  active,
  address,
  treeAddress,
  branchAddress = null,
  onOpen,
  surface
}: TopicShapeBlockProps) {
  const { read, retry } = useContextRead<TopicShape | null>({
    key: `topic-shape:${id}`,
    active,
    follow: [address],
    load: (app) => app.topics.shape({ rootId: id, depth: 2, nodeLimit: 200 })
  });
  const tree =
    read.status === "ready" && read.value
      ? buildArvTree(read.value.nodes, null, (node) => nodeName(t, node, false), {
          wholeTree: false
        })
      : null;
  const state: PanelLoadState =
    read.status === "loading"
      ? "loading"
      : read.status === "error" || !tree
        ? "error"
        : tree.children.some((child) => child.kind === "topic")
          ? "success"
          : "empty";
  const block = (
    <section
      aria-label={t("map.shape.panel.title")}
      className="mb-4 grid min-w-0 gap-2"
      data-topic-shape=""
    >
      <h3 className="m-0 text-xs font-semibold text-secondary-foreground">
        {t("map.shape.panel.title")}
      </h3>
      {read.status === "loading" ? (
        <div className="grid gap-1" aria-busy="true">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-6 w-full rounded-sm" />
          ))}
        </div>
      ) : read.status === "error" || (read.status === "ready" && !read.value) ? (
        <p
          className="m-0 flex flex-wrap items-center gap-2 text-sm text-secondary-foreground"
          role="alert"
        >
          {t("map.shape.panel.error")}
          <Button variant="link" size="sm" className="px-0" onClick={retry}>
            {t("shell.actions.retry")}
          </Button>
        </p>
      ) : tree ? (
        <ShapeRows t={t} tree={tree} />
      ) : null}
      <p className="m-0 flex flex-wrap gap-x-3 text-xs">
        <Button variant="link" size="sm" className="px-0" onClick={() => onOpen(treeAddress)}>
          {`${t("map.shape.panel.openTree")} ↗`}
        </Button>
        {branchAddress ? (
          <Button variant="link" size="sm" className="px-0" onClick={() => onOpen(branchAddress)}>
            {`${t("map.shape.panel.openBranch")} ↗`}
          </Button>
        ) : null}
      </p>
    </section>
  );
  // On its own surface (the screens tool) the block is its own frame and reports its state.
  return surface ? (
    <ContextFrame surface={surface} state={state}>
      {block}
    </ContextFrame>
  ) : (
    block
  );
}

function ShapeRows({ t, tree }: { t: Translator; tree: ArvNode }) {
  const kids = tree.children;
  const topics = kids.filter((child) => child.kind === "topic");
  if (topics.length === 0)
    return (
      <p className="m-0 text-sm text-secondary-foreground">
        {t("map.shape.panel.empty", { values: { notes: countPhrase(t, "notes", tree.notes) } })}
      </p>
    );
  const shown = kids.length > blockRows ? [...topics.slice(0, blockRows - 1)] : kids;
  const rest = kids.filter((child) => !shown.includes(child));
  const restNotes = rest.reduce((sum, child) => sum + child.notes, 0);
  const max = Math.max(1, ...kids.map((child) => child.notes));
  const row = (key: string, name: string, notes: number, step: 0 | 1 | 2, dashed: boolean) => (
    <li
      key={key}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-sm"
    >
      <span className="relative min-w-0 py-0.5 pl-2">
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full"
          width="100%"
          preserveAspectRatio="none"
        >
          <rect
            x={0.5}
            y={0.5}
            rx={2}
            height="100%"
            width={`${Math.max(4, (notes / max) * 100)}%`}
            style={{
              fill: `var(${cell(step)})`,
              stroke: dashed ? "var(--text-secondary)" : "none",
              strokeDasharray: dashed ? "4 3" : "none"
            }}
          />
        </svg>
        <span className="relative text-foreground [overflow-wrap:anywhere]">{name}</span>
      </span>
      <span className="text-xs tabular-nums text-secondary-foreground">
        {formatCount(t.locale, notes)}
      </span>
    </li>
  );
  return (
    <ul className="m-0 grid min-w-0 list-none gap-0.5 p-0" aria-label={t("map.shape.panel.title")}>
      {shown.map((child) =>
        row(
          child.key,
          child.kind === "direct" ? t("map.shape.key.direct") : child.name,
          child.notes,
          cellStepOf(child.grow, child.notes),
          child.kind === "direct"
        )
      )}
      {rest.length > 0
        ? row("rest", countPhrase(t, "andMore", rest.length), restNotes, 0, false)
        : null}
    </ul>
  );
}
