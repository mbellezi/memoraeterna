import type { TopicShape } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cell, countPhrase, formatCount } from "../../components/viz";
import { buildArvTree, cellStepOf, type ArvNode } from "../destinations/map/shape/map-icicle";
import { HealthMark } from "../destinations/map/shape/health-marks";
import { nodeName } from "../destinations/map/shape/shape-model";
import { isSingular } from "../../lib/plural";
import type { PanelLoadState } from "../PanelFrame";
import { useContextRead } from "./context-reads";
import { ContextFrame } from "./context-parts";

/**
 * The topic context panel's shape block (F6 T213, design §5.2 "Topic panel"): the topic's own
 * subtopics as a list-icicle, one row each, the bar as long as its share of the topic's notes and
 * filled with the step of its own share new in 7 days (`newThisWeek`), the direct notes last in the
 * dashed outline. "Abrir na Árvore" opens the Map at the topic, in this window; "Abrir no Ramo" only
 * where the Map has that lens (`branchAddress`). Chain link 1: T215 follows.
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
      ? buildArvTree(read.value.nodes, (node) => nodeName(t, node, false), {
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
        // The rows' own layout (name and count over a 4 px bar), so nothing moves when they arrive.
        <ul className="m-0 grid min-w-0 list-none gap-1.5 p-0" aria-busy="true">
          {[0.9, 0.6, 0.4].map((share, row) => (
            <li key={row} className="grid min-w-0 gap-1">
              <span className="flex items-center justify-between gap-2">
                <Skeleton className="h-4 rounded-sm" style={{ width: `${share * 70}%` }} />
                <Skeleton className="h-3 w-6 rounded-sm" />
              </span>
              <Skeleton className="h-1 rounded-sm" style={{ width: `${share * 100}%` }} />
            </li>
          ))}
        </ul>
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
      {/* The Map opens in this window: no "↗" (that mark means another window). */}
      <p className="m-0 flex flex-wrap gap-x-3 text-xs">
        <Button variant="link" size="sm" className="px-0" onClick={() => onOpen(treeAddress)}>
          {t("map.shape.panel.openTree")}
        </Button>
        {branchAddress ? (
          <Button variant="link" size="sm" className="px-0" onClick={() => onOpen(branchAddress)}>
            {t("map.shape.panel.openBranch")}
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

/**
 * One row per subtopic: its name (whole, wrapping) with the health glyph, its count and "+N" at the
 * right, and under the name a 4 px bar as long as its share of the topic's notes, filled with its own
 * step of new notes; the direct notes last, in the dashed outline. Past `blockRows` the smallest
 * subtopics are counted on one row ("e mais 3"); the direct row is never counted as a subtopic.
 */
function ShapeRows({ t, tree }: { t: Translator; tree: ArvNode }) {
  const topics = tree.children.filter((child) => child.kind === "topic");
  const direct = tree.children.find((child) => child.kind === "direct") ?? null;
  if (topics.length === 0)
    return (
      <p className="m-0 text-sm text-secondary-foreground">
        {t(
          isSingular(t.locale, tree.notes)
            ? "map.shape.panel.emptyOne"
            : "map.shape.panel.emptyOther",
          {
            values: { notes: countPhrase(t, "notes", tree.notes) }
          }
        )}
      </p>
    );
  const room = blockRows - (direct ? 1 : 0);
  const shown = topics.length > room ? topics.slice(0, room - 1) : topics;
  const rest = topics.slice(shown.length);
  const restNotes = rest.reduce((sum, child) => sum + child.notes, 0);
  const restGrow = rest.reduce((sum, child) => sum + child.grow, 0);
  const total = Math.max(1, tree.notes);
  const row = (
    key: string,
    name: string,
    notes: number,
    grow: number,
    options: { dashed?: boolean; health?: ArvNode["health"]; muted?: boolean }
  ) => (
    <li key={key} className="grid min-w-0 gap-1">
      <span className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 text-sm">
        <span
          className={
            options.muted
              ? "min-w-0 text-secondary-foreground [overflow-wrap:break-word]"
              : "min-w-0 text-foreground [overflow-wrap:break-word]"
          }
        >
          {name}
          {options.health && options.health !== "good" ? (
            <HealthMark
              t={t}
              health={options.health}
              short
              glyphOnly
              className="ml-1 align-[-2px]"
            />
          ) : null}
        </span>
        <span className="flex items-baseline gap-2 text-xs tabular-nums text-secondary-foreground">
          <span>{formatCount(t.locale, notes)}</span>
          {grow > 0 ? (
            <span className="font-semibold text-foreground">{`+${formatCount(t.locale, grow)}`}</span>
          ) : null}
        </span>
      </span>
      <svg aria-hidden="true" className="block h-1.5 w-full" preserveAspectRatio="none">
        <rect
          x={0.5}
          y={0.5}
          rx={1}
          height={5}
          width={`${Math.max(2, (notes / total) * 100)}%`}
          style={{
            fill: `var(${cell(cellStepOf(grow, notes))})`,
            stroke: options.dashed ? "var(--text-secondary)" : "var(--thread)",
            strokeWidth: 1,
            strokeDasharray: options.dashed ? "3 2" : "none"
          }}
        />
      </svg>
    </li>
  );
  return (
    <div className="grid min-w-0 gap-2">
      <ul
        className="m-0 grid min-w-0 list-none gap-1.5 p-0"
        aria-label={t("map.shape.panel.title")}
      >
        {shown.map((child) =>
          row(child.key, child.name, child.notes, child.grow, { health: child.health })
        )}
        {rest.length > 0
          ? row("rest", countPhrase(t, "andMore", rest.length), restNotes, restGrow, {
              muted: true
            })
          : null}
        {direct
          ? row(direct.key, t("map.shape.key.direct"), direct.notes, direct.grow, { dashed: true })
          : null}
      </ul>
      {tree.health !== "good" ? <HealthMark t={t} health={tree.health} capitalized /> : null}
    </div>
  );
}
