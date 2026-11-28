import type { TopicShape } from "@app/domain";
import type { Translator } from "@app/i18n";

import { graphTopicTokenName } from "../../components/graph/graph-tokens";
import { TopicSwatch } from "../../components/graph/topic-swatch";
import { topicHueIndices } from "../../components/graph/topic-hue";
import { useTopicHues } from "../../components/graph/topic-hue-store";
import { Skeleton } from "../../components/ui/skeleton";
import { cell, countPhrase, formatCount } from "../../components/viz";
import { buildArvTree, cellStepOf, type ArvNode } from "../destinations/map/shape/map-icicle";
import { HealthMark } from "../destinations/map/shape/health-marks";
import { nodeName } from "../destinations/map/shape/shape-model";
import { isSingular } from "../../lib/plural";
import type { PanelLoadState } from "../PanelFrame";
import { useContextRead } from "./context-reads";
import { ContextFrame } from "./context-parts";
import { PendingLine } from "./topic-pending-line";

/**
 * The topic context panel's shape block (F6 T213, design §5.2 "Topic panel"): the topic's own
 * subtopics as a list-icicle, one row each, the bar as long as its share of the topic's notes and
 * filled with the step of its own share new in 7 days (`newNotesThisWeek`), the direct notes last in the
 * dashed outline. "Abrir na Árvore" opens the Map at the topic, in this window; "Abrir no Ramo" only
 * where the Map has that lens (`branchAddress`). Chain link 1: T215 follows.
 *
 * Chain link 2 (T215, design §5.5 "Context panel"): when a structure change waiting for review
 * touches the topic or its subtopics (a `pendingReview` warning of the same read), one line says so
 * with its impact numbers and "Ver na Caixa de entrada"; no chart at the panel's width.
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
  /** The topic's level, for the heading ("Dentro desta área", "Dentro deste tópico"). */
  level?: "area" | "topic";
  /** The subtopics the topic is known to have: the loading rows are as many (8 at most). */
  childCount?: number;
}

/**
 * The quiet ink of a row's counts on its cell step. The two quiet steps (0, 1) hold the secondary rank
 * (`vizCellCounts`); the loud step 2 takes primary, the ink its tokens are held to at 7:1 (secondary is
 * 4.06:1 on it in light).
 */
const quietInk = (step: number) => (step === 2 ? "text-foreground" : "text-secondary-foreground");

/**
 * A link-style control that needs no padding class: its words sit where the rows' words start, so
 * the block's links align with its rows (round 3, §5).
 */
const blockLinkClass = [
  "cursor-pointer rounded-sm border-0 bg-transparent p-0 text-xs font-medium text-accent",
  "hover:text-accent-hover hover:underline",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
].join(" ");

function BlockLink({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={blockLinkClass}>
      {children}
    </button>
  );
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
  surface,
  level = "topic",
  childCount
}: TopicShapeBlockProps) {
  const heading = t(level === "area" ? "map.shape.panel.titleArea" : "map.shape.panel.title");
  const loadingRows = Math.max(1, Math.min(blockRows, childCount ?? 3));
  // The one hue map (finding 1): held here, so the rows re-paint when it answers.
  useTopicHues();
  const { read, retry } = useContextRead<TopicShape | null>({
    key: `topic-shape:${id}`,
    active,
    follow: [address],
    load: (app) => app.topics.shape({ rootId: id, depth: 2, nodeLimit: 200 })
  });
  const pending =
    read.status === "ready" && read.value
      ? (read.value.warnings.find((warning) => warning.pendingReview && warning.changeSetId)
          ?.changeSetId ?? null)
      : null;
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
    <section aria-label={heading} className="mb-4 grid min-w-0 gap-2" data-topic-shape="">
      <h3 className="m-0 text-xs font-semibold text-secondary-foreground">{heading}</h3>
      {read.status === "loading" ? (
        // The rows' own layout (name and count over a 4 px bar), so nothing moves when they arrive.
        <ul className="m-0 grid min-w-0 list-none gap-1 p-0" aria-busy="true">
          {Array.from({ length: loadingRows }, (_, row) => 0.9 * 0.72 ** row).map((share, row) => (
            <li key={row} className="grid min-w-0 gap-1 rounded-sm bg-soft px-2 py-1.5">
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
          {t(level === "area" ? "map.shape.panel.errorArea" : "map.shape.panel.error")}
          <BlockLink onClick={retry}>{t("shell.actions.retry")}</BlockLink>
        </p>
      ) : tree ? (
        <ShapeRows
          t={t}
          tree={tree}
          label={heading}
          level={level}
          hues={read.status === "ready" && read.value ? topicHueIndices(read.value.nodes) : null}
        />
      ) : null}
      {pending && active ? <PendingLine t={t} changeSetId={pending} onOpen={onOpen} /> : null}
      {/* The Map opens in this window: no "↗" (that mark means another window). */}
      {/* Under the rows the links start where the rows' words do; under a sentence, where it does. */}
      <p
        className={
          state === "success"
            ? "m-0 flex flex-wrap gap-x-4 px-2 text-xs"
            : "m-0 flex flex-wrap gap-x-4 text-xs"
        }
      >
        <BlockLink onClick={() => onOpen(treeAddress)}>{t("map.shape.panel.openTree")}</BlockLink>
        {branchAddress ? (
          <BlockLink onClick={() => onOpen(branchAddress)}>
            {t("map.shape.panel.openBranch")}
          </BlockLink>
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
function ShapeRows({
  t,
  tree,
  label,
  level,
  hues = null
}: {
  t: Translator;
  tree: ArvNode;
  label: string;
  level: "area" | "topic";
  /** Each topic's own hue index (`topicHueIndices`, ruling 1): a dot before a subtopic's name. */
  hues?: ReadonlyMap<string, number> | null;
}) {
  const topics = tree.children.filter((child) => child.kind === "topic");
  const direct = tree.children.find((child) => child.kind === "direct") ?? null;
  if (topics.length === 0)
    return (
      <p className="m-0 text-sm text-secondary-foreground">
        {t(
          level === "area"
            ? isSingular(t.locale, tree.notes)
              ? "map.shape.panel.emptyAreaOne"
              : "map.shape.panel.emptyAreaOther"
            : isSingular(t.locale, tree.notes)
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
  // One step on every row (a first import: all new): the fill says nothing, so each row's ground is
  // its subtopic's own area tint (option B: a topic is an AREA) with a thin edge, as the Árvore's
  // blocks are (finding 1): the swatch and the ground come from the same lookup, never a step's colour.
  const uniform =
    hues !== null && new Set(topics.map((child) => cellStepOf(child.grow, child.notes))).size === 1;
  const rest = topics.slice(shown.length);
  const restNotes = rest.reduce((sum, child) => sum + child.notes, 0);
  const restGrow = rest.reduce((sum, child) => sum + child.grow, 0);
  const total = Math.max(1, tree.notes);
  const row = (
    key: string,
    name: string,
    notes: number,
    grow: number,
    options: { dashed?: boolean; health?: ArvNode["health"]; muted?: boolean; hue?: number }
  ) => {
    const step = uniform ? 0 : cellStepOf(grow, notes);
    return (
      // The row's own background carries its step of new notes (round 3, §5); the bar its share.
      <li
        key={key}
        className="grid min-w-0 gap-1 rounded-sm px-2 py-1.5"
        data-step={step}
        style={{
          background:
            uniform && options.hue !== undefined
              ? `var(${graphTopicTokenName(options.hue)})`
              : `var(${cell(step)})`,
          ...(uniform && options.hue !== undefined
            ? { boxShadow: "inset 0 0 0 1px var(--border-subtle)" }
            : {}),
          ...(options.dashed
            ? { outline: "1px dashed var(--text-secondary)", outlineOffset: -1 }
            : {})
        }}
      >
        <span className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 text-sm">
          <span
            className={
              options.muted
                ? `min-w-0 ${quietInk(step)} [overflow-wrap:break-word]`
                : "min-w-0 text-foreground [overflow-wrap:break-word]"
            }
          >
            {options.hue === undefined ? null : (
              // The subtopic's own hue (ruling 1), a tinted swatch with its ink dot before the name,
              // never on its words (option B); its outline keeps it visible on every row ground.
              <TopicSwatch hue={options.hue} size="sm" className="mr-1.5" />
            )}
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
          <span className={`flex items-baseline gap-2 text-xs tabular-nums ${quietInk(step)}`}>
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
            style={{ fill: "var(--text-tertiary)", stroke: "none" }}
          />
        </svg>
      </li>
    );
  };
  return (
    <div className="grid min-w-0 gap-2">
      <ul className="m-0 grid min-w-0 list-none gap-1 p-0" aria-label={label}>
        {shown.map((child) =>
          row(child.key, child.name, child.notes, child.grow, {
            health: child.health,
            ...(hues?.has(child.topicId) ? { hue: hues.get(child.topicId)! } : {})
          })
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
      {/* What the bar and the fill say, under the rows (T233 V2 round 2: the bar had no key), in
          plain words (round 4); with one step on every row the ground is the topic's own tint, so
          the key speaks of the bar alone. */}
      <p className="m-0 px-2 text-xs text-secondary-foreground" data-topic-shape-key="">
        {t(
          uniform
            ? level === "area"
              ? "map.shape.panel.keyBarArea"
              : "map.shape.panel.keyBar"
            : level === "area"
              ? "map.shape.panel.keyArea"
              : "map.shape.panel.key"
        )}
      </p>
      {tree.health !== "good" ? <HealthMark t={t} health={tree.health} capitalized /> : null}
    </div>
  );
}
