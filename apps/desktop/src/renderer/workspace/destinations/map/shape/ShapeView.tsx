import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  LayoutDashboard,
  LayoutPanelLeft,
  Table2,
  ZoomIn
} from "lucide-react";
import type { TopicShape, TopicShapeNode } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { EmptyState } from "../../../../components/ui/empty-state";
import { ErrorState } from "../../../../components/ui/error-state";
import { Meter } from "../../../../components/ui/meter";
import { LoadingState, Skeleton, SkeletonRows } from "../../../../components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import {
  ChartFrame,
  formatCount,
  FullWindow,
  FullWindowButton,
  fullWindowCorner,
  chartPhase,
  countPhrase,
  HowToRead,
  Readout,
  ReadoutList,
  ReadoutSection,
  Sparkline,
  SwatchBox,
  tableMeasure,
  useFullWindow,
  useVizMeasureState,
  type HowToReadItem
} from "../../../../components/viz";
import { useViewportWidth } from "../../../use-workspace";
import { useAddSource } from "../../../workspace-bridge";
import { TopicSwatch } from "../../../../components/graph/topic-swatch";
import { useTopicHues } from "../../../../components/graph/topic-hue-store";
import { layoutConfig } from "../../../layout-config";
import { columnWidth } from "../../columns";
import { buildIcicle } from "./icicle-layout";
import { arvoreHoistNodes, tableFooter, zoomBand } from "./zoom-band";
export { arvoreHoistNodes, arvoreHoistWidth, tableFooter, zoomBand } from "./zoom-band";
import { ReadoutScroll } from "./ReadoutScroll";
import { useHostBottom } from "./use-host-bottom";
import {
  arvChosenTopic,
  arvoreLoudShare,
  arvPath,
  buildArvTree,
  countTopicsBelow,
  findArvNode,
  hoistArea,
  layoutArvore,
  topicKey,
  topicsByDepth,
  type ArvLayout,
  type ArvNode
} from "./map-icicle";
import { MapChart } from "./MapChart";
import { MapTable } from "./MapTable";
import type { ShapeSnapshot } from "./shape-controller";
import {
  arvHeadline,
  arvHeadlineKeys,
  arvKeyNotes,
  arvKicker,
  arvLevel,
  arvNodeReadout,
  arvPartLabel,
  arvTableRows,
  arvGroupHues,
  arvPartHue,
  arvUniformStep,
  arvWholeReadout,
  arvWords,
  isArea,
  nodeName,
  percentText,
  warningViews,
  type ArvNodeReadout,
  type ArvWholeReadout
} from "./shape-model";
import { ShapeChanges } from "./ShapeChanges";
import { ShapeWarnings } from "./ShapeWarnings";

const uniformKey = [
  "map.shape.key.uniformNone",
  "map.shape.key.uniformQuiet",
  "map.shape.key.uniformLoud"
] as const;

/** "Gráfico e tabela" shows the chart with its table beside it; "Só tabela" gives the table the room. */
export type ShapeDisplay = "chart" | "table";

/** Where the person was before they opened the Map: the topic that holds it, marked "aqui". */
export interface ShapeOrigin {
  topicId: string;
  title: string | null;
}

export interface ShapeViewProps {
  t: Translator;
  snapshot: ShapeSnapshot;
  display: ShapeDisplay;
  onDisplay: (display: ShapeDisplay) => void;
  onRetry: () => void;
  onSelect: (key: string) => void;
  /** Hears the topic the person has chosen in the tree (`arvChosenTopic`), for the other lenses. */
  onChosenTopic?: ((topicId: string | null) => void) | undefined;
  /** Shows a branch alone (a new read); `depth` is the topic's absolute level. */
  onZoomInto: (topicId: string, title: string | null, depth: number) => void;
  /** Goes back up the zoom path to a step (0 is the whole tree). */
  onZoomTo: (index: number) => void;
  onOpenTopic: (topicId: string) => void;
  /** Opens the Inbox: the next step of a topic with a proposal that waits. */
  onOpenInbox?: (() => void) | undefined;
  /** The topic the person came from, when they came from an object. */
  origin?: ShapeOrigin | null | undefined;
  /** The root is the previous panel: its table of topics alone, the open topic marked. */
  compact?: boolean | undefined;
  currentTopicId?: string | null | undefined;
  /** Leaves the Map for where the person was (Esc once the whole tree shows). */
  onBack?: (() => void) | undefined;
  onReview: (changeSetId: string, decision: "apply" | "dismiss") => void;
  onUndo: (changeSetId: string) => void;
  onToggleDetails: (changeSetId: string) => void;
  onRetryDetails: (changeSetId: string) => void;
}

/** Up to this many topics every row may open its subtopics; above it only the focused area's. */
export const arvoreOpenAllTopics = 60;
/** A frame narrower than this draws two columns (40 / 60 %): a 25 % first column cuts its names. */
export const arvoreTwoLevelWidth = 640;
/** The chart's height: the viewport less the page around it, within these bounds. */
const chartHeightMin = 320;
const chartHeightMax = 900;
/**
 * The page around the drawing before it is measured (a server render, a test): the Map's header, the
 * frame's kicker and headline, the key's first line. 1440×900 draws 580 px.
 */
export const chartReserve = 320;
/**
 * Below the drawing's top, besides its height and the key (measured, round 4, §3): the column heads
 * (24), the gap to the key (12), the frame's padding and border (21) and the page's margin (16).
 */
export const chartTail = 73;
/**
 * The page's margin under the card in a window the lens is not bounded by (a server render, a test,
 * before the host is measured): the card ends this far above the window's edge. Bounded by its
 * host, the card ends at the host's bottom and the margin is already inside it.
 */
const chartPageMargin = 16;
/** The key's lines at 20 px (round 6, §3): the shared key's 24 px rows and 4 px gaps tightened. */
const keyDense =
  "[&>span:first-child]:leading-5 [&_[data-viz-how-to-read-item]]:min-h-5 [&>span:last-child>span]:gap-y-0";
/** The key's first line before it is measured: one line of the key's type. */
const keyLineDefault = 20;

/**
 * The Map lens "Árvore" (F6 D9, design §5.2): the topic tree as an icicle (depth left to right, one
 * note scale, the fill of each part from its own share new in 7 days) inside the chart frame, with
 * the readout and the same numbers as a table beside it, and the day's changes below. Props in,
 * callbacks out; the four states keep the frame's height.
 */
export function ShapeView(props: ShapeViewProps) {
  const { t, snapshot } = props;
  const { load } = snapshot;
  const width = useViewportWidth();
  const style = {
    "--map-inspector-w": `${columnWidth("mapInspector", width)}px`
  } as CSSProperties;
  const ready = load.status === "ready" ? load.shape : null;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  if (props.compact) return <CompactShape {...props} shape={ready} />;
  return (
    <div
      ref={setRoot}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-4"
      style={style}
      onKeyDown={(event) => onEscape(event, props)}
    >
      {(ready && ready.summary.notes > 0) || load.status === "loading" ? (
        <HeaderSlot from={root}>
          <ToggleGroup
            label={t("map.display.label")}
            value={props.display}
            disabled={load.status === "loading"}
            onValueChange={props.onDisplay}
          >
            <ToggleGroupItem value="chart">
              <LayoutPanelLeft aria-hidden="true" />
              {t("map.display.both")}
            </ToggleGroupItem>
            <ToggleGroupItem value="table">
              <Table2 aria-hidden="true" />
              {t("map.display.table")}
            </ToggleGroupItem>
          </ToggleGroup>
        </HeaderSlot>
      ) : null}
      {load.status === "missing" && snapshot.zoom.length > 1 ? (
        <EmptyState
          headline={t("topics.shape.missing")}
          action={
            <Button type="button" onClick={() => props.onZoomTo(0)}>
              {t("topics.shape.backToTree")}
            </Button>
          }
        />
      ) : load.status === "missing" ? (
        <MapEmpty t={t} />
      ) : (
        <ShapeArvore {...props} shape={ready} />
      )}
    </div>
  );
}

/**
 * The display control in the Map's header row, right-aligned (round 2, §3): the root leaves an empty
 * `data-map-header-slot` there and the lens portals into it. Without one (a test, a screen that
 * draws the lens alone) the control stays above the lens, right-aligned.
 */
function HeaderSlot({ from, children }: { from: HTMLElement | null; children: ReactNode }) {
  // `from` is the lens's own node, set once mounted: the slot is read from the page then.
  const slot =
    from?.closest("[data-surface]")?.querySelector<HTMLElement>("[data-map-header-slot]") ?? null;
  if (slot) return createPortal(children, slot);
  return <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">{children}</div>;
}

/** The Map as the previous panel (design record §8): its table, one row per topic, the open one marked. */
function CompactShape(props: ShapeViewProps & { shape: TopicShape | null }) {
  const { t, snapshot, shape } = props;
  const tree = useMemo(
    () => (shape ? buildArvTree(shape.nodes, (node) => nodeName(t, node, true)) : null),
    [shape, t]
  );
  if (snapshot.load.status === "loading")
    return (
      <LoadingState t={t}>
        <SkeletonRows rows={12} className="-mx-2" />
      </LoadingState>
    );
  if (snapshot.load.status === "error")
    return (
      <ErrorState
        t={t}
        message={t("map.states.error")}
        kept={t("map.states.errorKept")}
        retryLabel={t("shell.actions.retry")}
        onRetry={props.onRetry}
      />
    );
  if (!tree || tree.notes === 0 || countTopicsBelow(tree) === 0)
    return <MapEmpty t={t} variant="compact" />;
  return (
    <MapTable
      t={t}
      compact
      rows={arvTableRows(tree, { selectedKey: null, originKey: null, all: true })}
      selectedKey={null}
      currentKey={props.currentTopicId ? topicKey(props.currentTopicId) : null}
      onSelect={(key) => {
        if (key.startsWith("topic:")) props.onOpenTopic(key.slice("topic:".length));
      }}
    />
  );
}

/**
 * No topics yet: what the Map is for and the one thing to do, add a source (the app's own Add). The
 * Map is empty as a whole, so this is the page form its siblings use (Library, Inbox); the Grafo
 * tab says the same in its own words (`headline` and `body`). As the 240 px previous panel it is
 * the narrow-column form, with no icon and a small Add.
 */
export function MapEmpty({
  t,
  headline = t("map.states.empty"),
  body = t("map.states.emptyBody"),
  variant = "page"
}: {
  t: Translator;
  headline?: string;
  body?: string;
  variant?: "page" | "compact";
}) {
  const addSource = useAddSource();
  const page = variant === "page";
  return (
    <EmptyState
      variant={variant}
      icon={page ? <LayoutDashboard /> : undefined}
      headline={headline}
      className={page ? "max-w-xl bg-surface" : "bg-surface"}
      action={
        <Button
          type="button"
          variant="primary"
          size={page ? "default" : "sm"}
          disabled={!addSource}
          onClick={addSource ?? undefined}
        >
          {t("map.states.emptyAdd")}
        </Button>
      }
    >
      {body}
    </EmptyState>
  );
}

/**
 * What Esc does in the Map (design record §7.5): zoom out one step while a branch shows, then leave
 * for where the person was when they came from an object; otherwise nothing.
 */
export function escapeStep(zoomSteps: number, cameFromObject: boolean): "zoomOut" | "leave" | null {
  if (zoomSteps > 1) return "zoomOut";
  return cameFromObject ? "leave" : null;
}

function onEscape(event: KeyboardEvent<HTMLElement>, props: ShapeViewProps): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target as HTMLElement;
  // A menu, a field or a dialog takes Esc for itself.
  if (target.closest('input, textarea, select, [role="dialog"], [role="menu"]')) return;
  const { zoom } = props.snapshot;
  const step = escapeStep(zoom.length, Boolean(props.onBack && props.origin));
  if (step === "zoomOut") {
    event.preventDefault();
    props.onZoomTo(zoom.length - 2);
  } else if (step === "leave") {
    event.preventDefault();
    props.onBack?.();
  }
}

/** S4: the level a zoom adds below the current view's root (the controller adds it to the root's). */
export const relativeDepth = (depth: number, baseDepth: number): number =>
  Math.max(1, depth - baseDepth);

/** The width of an element, followed as it changes (null before the first measure). */
function useElementWidth(): [number | null, (node: HTMLDivElement | null) => void] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!node) return undefined;
    const read = () => {
      const next = Math.floor(node.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [width, setNode];
}

/**
 * Where the drawing starts in the page, at the page's top (null before the first measure): the
 * header above it is one or two headline lines and the band when shown (round 4, §3). Latched per
 * view (`view`: its root and width), as the key line is (round 5, C): it only grows within one view,
 * since the headline's words follow the layout and so the chart's height, and a top that followed
 * them both ways could swing the drawing between two heights.
 */
export function useChartTop(view: string): [number | null, (node: HTMLDivElement | null) => void] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState<{ view: string; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!node) return undefined;
    let scroller: HTMLElement | null = node.parentElement;
    while (scroller && scroller !== document.body) {
      const overflow = getComputedStyle(scroller).overflowY;
      if (overflow === "auto" || overflow === "scroll") break;
      scroller = scroller.parentElement;
    }
    const read = () => {
      const scrolled =
        scroller && scroller !== document.body ? scroller.scrollTop : (window.scrollY ?? 0);
      const next = Math.round(node.getBoundingClientRect().top + scrolled);
      // A move of a pixel is noise (a rounding of the header's lines): only a real one lays out again.
      if (next > 0)
        setSeen((before) =>
          before === null || before.view !== view
            ? { view, top: next }
            : next > before.top + 1
              ? { view, top: next }
              : before
        );
    };
    read();
    // The header above the drawing wraps with the frame's width: follow the frame's size.
    const frame = node.closest("figure") ?? node.parentElement;
    if (typeof ResizeObserver === "undefined" || !frame) return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [node, view]);
  return [seen !== null && seen.view === view ? seen.top : null, setNode];
}

/**
 * The key's first line's height, for one view (`view`: its root and width). It only grows within a
 * view: the key lists the marks drawn, so a shorter drawing could drop an item and the line again,
 * and the drawing must not swing between two heights.
 */
function useKeyLineHeight(view: string): [number, (node: HTMLDivElement | null) => void] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState<{ view: string; height: number }>({
    view,
    height: keyLineDefault
  });
  useLayoutEffect(() => {
    if (!node) return undefined;
    const read = () => {
      const height = Math.ceil(node.getBoundingClientRect().height);
      if (height > 0)
        setSeen((before) =>
          before.view !== view
            ? { view, height }
            : height > before.height
              ? { view, height }
              : before
        );
    };
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, view]);
  return [seen.view === view ? seen.height : keyLineDefault, setNode];
}

function useViewportHeight(): number {
  const [height, setHeight] = useState(() =>
    typeof window === "undefined" ? 900 : window.innerHeight
  );
  useEffect(() => {
    const read = () => setHeight(window.innerHeight);
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return height;
}

/**
 * "Áreas · 5", "Tópicos · 17", "Subtópicos · 8": a column's head by the depth it draws. The first
 * level says "Áreas" when every topic there holds topics, "Tópicos" when none does and "Áreas e
 * tópicos" when it is both (`areas`: how many of the `count` are areas; T233 V2). Every deeper
 * column holds an area's children, so it says "Subtópicos" (T233 round 4: "Tópicos · 4" beside a
 * kicker counting every level read as a second count of the same thing); a flat tree has no
 * deeper column and keeps "Tópicos".
 */
function columnHead(t: Translator, depth: number, count: number, areas = 0): string {
  const word =
    depth <= 1
      ? areas === 0
        ? t("map.chart.columns.topics")
        : areas === count
          ? t("map.chart.columns.areas")
          : t("map.chart.columns.areasAndTopics")
      : t("map.chart.columns.subtopics");
  return `${word} · ${formatCount(t.locale, count)}`;
}

function ArvoreSkeleton({ height }: { height: number }) {
  const columns = [
    { share: "25%", blocks: [6, 4] },
    { share: "37.5%", blocks: [3, 2.5, 2, 1.5, 1, 4, 1.5, 1.5] },
    { share: "37.5%", blocks: [2, 2, 1, 5, 4, 1] }
  ] as const;
  return (
    <div className="flex min-w-0 gap-0.5 pl-12" style={{ height }}>
      {columns.map((column, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-0.5" style={{ width: column.share }}>
          {column.blocks.map((weight, block) => (
            <Skeleton
              key={block}
              className="min-h-3 w-full rounded-sm"
              style={{ flex: `${weight} 1 0` }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

interface ArvoreData {
  tree: ArvNode;
  whole: boolean;
}

function ShapeArvore(props: ShapeViewProps & { shape: TopicShape | null }) {
  const { t, snapshot, shape, display } = props;
  const zoomed = snapshot.zoom.length > 1;
  const baseDepth = snapshot.zoom.at(-1)?.depth ?? 0;
  const growth = snapshot.growth.status === "ready" ? snapshot.growth : null;
  const viewportWidth = useViewportWidth();
  const viewportHeight = useViewportHeight();
  const measureState = useVizMeasureState(tableMeasure);
  const measure = measureState.measure;
  const [measuredWidth, chartRef] = useElementWidth();
  // Without a page (a server render, a test) the drawing takes the record's 832 px.
  const chartWidth = measuredWidth ?? (typeof document === "undefined" ? 832 : null);
  /** A keyboard action changed the view (Enter, Esc): the chart takes the focus once redrawn (S9). */
  const focusIntent = useRef(false);
  const takeFocus = useCallback(() => {
    const intent = focusIntent.current;
    focusIntent.current = false;
    return intent;
  }, []);
  // The frame's region is the view's only one: it says the selection and the actions (never the
  // focus, round 3, §5), and what the controller reports (an undo) once that is newer.
  const [spoken, setSpoken] = useState<{ id: string; text: string; base: string } | null>(null);
  const setAnnouncement = (next: { id: string; text: string }) =>
    setSpoken({ ...next, base: snapshot.announcement });
  const announcement =
    spoken && spoken.base === snapshot.announcement
      ? { id: spoken.id, text: spoken.text }
      : snapshot.announcement || null;
  /** The part of the tree opened alone in the page (null: the default; the root's key: the whole tree). */
  const [viewKey, setViewKey] = useState<string | null>(null);

  const data = useMemo<ArvoreData | null>(() => {
    if (!shape) return null;
    // Growth is each node's own `newNotesThisWeek` (B1); the 90-day history only draws the sparkline.
    const tree = buildArvTree(shape.nodes, (node) => nodeName(t, node, !zoomed), {
      wholeTree: !zoomed,
      baseDepth
    });
    // Notes with no topic yet is the empty state, as the compact table has it (S8).
    return tree && tree.notes > 0 && countTopicsBelow(tree) > 0 ? { tree, whole: !zoomed } : null;
  }, [shape, t, zoomed, baseDepth]);

  const originId = props.origin?.topicId ?? null;
  // `topicKey` spelled out: a template string reads to the React compiler as a primitive.
  const originKey: string | null = originId === null ? null : `topic:${originId}`;
  const tree = data?.tree ?? null;
  // The root's own key is the whole tree: no part is selected then.
  const selectedKey =
    tree &&
    snapshot.selectedKey &&
    snapshot.selectedKey !== tree.key &&
    findArvNode(tree, snapshot.selectedKey)
      ? snapshot.selectedKey
      : null;
  const topicCount = tree ? countTopicsBelow(tree) : 0;
  // Only a busy tree opens at one area (T233 round 3): at a narrow width the whole tree is drawn,
  // two levels deep (`maxLevels`), so the first view shows every area and the library's total; a
  // cold reader took a hoisted area's 40 notes for the library's 72.
  const hoist = tree !== null && !zoomed && topicCount > arvoreHoistNodes;
  const area = tree ? hoistArea(tree, originKey, selectedKey) : null;
  const viewRoot: ArvNode | null = !tree
    ? null
    : viewKey !== null
      ? (findArvNode(tree, viewKey) ?? tree)
      : hoist && area
        ? area
        : tree;
  const atRoot = viewRoot === tree;
  const chosenTopic = arvChosenTopic(tree, selectedKey, viewKey, zoomed);
  const onChosenTopic = props.onChosenTopic;
  // Nothing is said before the tree is read: a choice carried in from elsewhere stays until then.
  useEffect(() => {
    if (tree) onChosenTopic?.(chosenTopic);
  }, [tree, chosenTopic, onChosenTopic]);
  const viewPath = tree && viewRoot ? arvPath(tree, viewRoot.key) : [];
  const pathKeys = useMemo(() => {
    const root = data?.tree;
    return new Set(root && originKey ? arvPath(root, originKey).map((node) => node.key) : []);
  }, [data, originKey]);
  const openAll = viewRoot ? countTopicsBelow(viewRoot) <= arvoreOpenAllTopics : true;
  const openArea = atRoot && !openAll ? area : null;
  const openKids = useMemo(
    () => new Set((openArea?.children ?? []).map((node) => node.key)),
    [openArea]
  );
  const viewOf = `${viewKey ?? ""}:${chartWidth ?? 0}:${hoist}`;
  const [chartTop, chartTopRef] = useChartTop(viewOf);
  const [keyLine, keyLineRef] = useKeyLineHeight(viewOf);
  const [keyAll, keyAllRef] = useKeyLineHeight(viewOf);
  // The drawing is sized to the host's bottom (the grid's: one row bounded by the height chain), not
  // the window's: the page around the lens (title, header, padding) is then part of the sum.
  const [hostBottom, hostRef] = useHostBottom();
  const chartHeight = arvoreChartHeight(viewportHeight, chartTop, keyLine, keyAll, hostBottom);

  const headlineKeys = useMemo(
    () => (viewRoot ? arvHeadlineKeys(viewRoot) : new Set<string>()),
    [viewRoot]
  );
  const layoutInput = useMemo(
    () =>
      viewRoot && measure && chartWidth !== null
        ? {
            roots: viewRoot.children,
            width: chartWidth,
            height: chartHeight,
            open: (node: ArvNode, column: number) =>
              openAll || column === 0 || openKids.has(node.key),
            originKey,
            pathKeys,
            alsoKeep: headlineKeys,
            measure,
            words: arvWords(t),
            maxLevels: chartWidth < arvoreTwoLevelWidth ? 2 : 3
          }
        : null,
    [
      viewRoot,
      measure,
      chartWidth,
      chartHeight,
      openAll,
      openKids,
      originKey,
      pathKeys,
      headlineKeys,
      t
    ]
  );
  // The layout without a selection; a selection only lays the tree out again when it would sit in
  // a roll there (a selected part is never rolled), so clicking a drawn row costs no layout.
  const baseLayout = useMemo<ArvLayout | null>(
    () => (layoutInput ? layoutArvore({ ...layoutInput, selectedKey: null }) : null),
    [layoutInput]
  );
  const baseKind = selectedKey !== null ? baseLayout?.byId.get(selectedKey)?.kind : undefined;
  const selectedDrawn = selectedKey === null || (baseKind !== undefined && baseKind !== "roll");
  const selectionLayout = useMemo<ArvLayout | null>(
    () => (selectedDrawn || !layoutInput ? null : layoutArvore({ ...layoutInput, selectedKey })),
    [selectedDrawn, selectedKey, layoutInput]
  );
  const layout = selectionLayout ?? baseLayout;
  // One fill step on every block: the scale says nothing, so the parts take their group's colour
  // (T233 round 3); the key and the readout's swatches say so.
  const uniform = layout ? arvUniformStep(layout) : null;
  // The one hue map (finding 1): the version re-paints when it answers or the tree changes.
  const hueVersion = useTopicHues();
  const hues = useMemo(
    () => (uniform !== null && viewRoot && shape ? arvGroupHues(viewRoot, shape.nodes) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the hue map is read through the store
    [uniform, viewRoot, shape, hueVersion]
  );

  const readoutInput = useMemo(
    () => ({
      warnings: shape?.warnings ?? [],
      nodes: shape?.nodes ?? ([] as TopicShapeNode[]),
      daily: growth?.daily ?? null
    }),
    [shape, growth]
  );

  const select = (id: string) => {
    const part = layout?.byId.get(id);
    if (part?.kind === "roll") return;
    props.onSelect(id);
    const node = tree ? findArvNode(tree, id) : null;
    const text = part ? arvPartLabel(t, part) : node?.name;
    if (text) setAnnouncement({ id: `select:${id}`, text });
  };
  /** Opens a part; only an open from the chart's keyboard moves the focus into the chart (§5). */
  const open = (id: string, keyboard = false) => {
    const part = layout?.byId.get(id);
    if (part?.kind === "roll" && tree) {
      // S10: Enter on a roll opens the part that holds its members, where they get rows of their own;
      // a roll of the first column (its holder is the view) opens the table at its first member.
      const member = part.members.find((each) => each.kind === "topic") ?? part.members[0];
      const holder = member ? arvPath(tree, member.key).at(-2) : undefined;
      if (holder && holder !== viewRoot && holder.kind === "topic") open(holder.key, keyboard);
      else if (member) {
        props.onSelect(member.key);
        props.onDisplay("table");
        setAnnouncement({ id: `table:${member.key}`, text: arvPartLabel(t, part) });
      }
      return;
    }
    const node = tree ? findArvNode(tree, id) : null;
    if (!node || node.kind !== "topic" || !node.children.some((child) => child.kind === "topic"))
      return;
    focusIntent.current = keyboard;
    if (node.complete) {
      setViewKey(node.key);
      // S3: the selection stays when it is inside the opened part, else its first row is selected.
      const inside = selectedKey !== null && arvPath(node, selectedKey).length > 1;
      if (!inside) {
        const first = node.children.find((child) => child.kind === "topic") ?? node;
        props.onSelect(first.key);
      }
    } else {
      // S4: the controller adds the level below the current view's root, never the absolute one.
      props.onZoomInto(node.topicId, node.name, relativeDepth(node.depth, baseDepth));
    }
  };
  const viewUp = () => {
    const parent = viewPath.at(-2);
    // From a hoisted default the way up is the whole tree.
    setViewKey(parent && parent !== tree ? parent.key : (tree?.key ?? null));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || atRoot) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // S12: a field, a menu or a dialog takes Esc for itself, as the page's own handler has it.
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, select, [role="dialog"], [role="menu"], [role="listbox"]'))
      return;
    event.preventDefault();
    focusIntent.current = target.closest("[data-arvore]") !== null;
    viewUp();
  };

  // The readout says the selection only: hover and focus never write it (round 3, §3).
  const shownNode = tree && selectedKey ? findArvNode(tree, selectedKey) : null;
  const readout: ArvNodeReadout | ArvWholeReadout | null =
    tree && viewRoot
      ? shownNode && shownNode.kind === "topic"
        ? arvNodeReadout(t, shownNode, arvPath(tree, shownNode.key), readoutInput)
        : arvWholeReadout(t, viewRoot, atRoot && data!.whole, shape?.warnings ?? [])
      : null;

  const warnings = useMemo(() => {
    if (!shape) return [];
    const icicle = buildIcicle(shape.nodes, { wholeTree: !zoomed, sortBySize: true });
    return warningViews(t, shape.warnings, icicle, !zoomed).filter(
      (warning) => warning.proposal !== null
    );
  }, [shape, t, zoomed]);
  const wideInspector = viewportWidth >= layoutConfig.compactBelow;

  const state =
    snapshot.load.status === "loading" ||
    (data !== null && layout === null && measureState.source !== "failed")
      ? ({ status: "loading" } as const)
      : snapshot.load.status === "error"
        ? ({
            status: "error",
            message: t("map.states.error"),
            kept: t("map.states.errorKept"),
            onRetry: props.onRetry
          } as const)
        : data === null
          ? ({
              status: "empty",
              headline: t("map.states.empty"),
              body: t("map.states.emptyBody")
            } as const)
          : ({ status: "ready" } as const);

  // The full window is the chart's: a table alone, a loading, empty or failed tree, or a tree put
  // away, ends it, and the focus goes to the lens's own root (FULLW).
  const full = useFullWindow(chartPhase(state.status, display === "chart"));
  // The lens's own root: where the focus goes when what opened the full window is gone.
  const root = useRef<HTMLDivElement>(null);
  // Going anywhere else closes the full window first, so the page that opens keeps the focus.
  const openTopic = full.leave(props.onOpenTopic);
  const goBack = props.onBack ? full.leave(props.onBack) : undefined;
  const openInbox = props.onOpenInbox ? full.leave(props.onOpenInbox) : undefined;
  // What Esc undoes inside the chart (a branch opened alone, a zoom), asked of the layer's own
  // container and its close button too; leaving for the page the Map was opened from is not one.
  const undoOnce = (): boolean => {
    if (!atRoot) {
      viewUp();
      return true;
    }
    if (snapshot.zoom.length > 1) {
      props.onZoomTo(snapshot.zoom.length - 2);
      return true;
    }
    return false;
  };

  // The table scrolls inside the card; with the full-window button the header leaves room for it.
  const cardScroll = display === "table" ? "@3xl:overflow-y-auto" : "";
  const cardCorner = full.corner ? "[&_header]:pr-10" : "";

  const whole = atRoot && (data?.whole ?? true);
  // The view's own warning: ⚠ right after its name in the kicker (round 3, §2).
  const kicker = viewRoot
    ? arvKicker(t, viewRoot, whole, !atRoot && viewRoot.health !== "good")
    : t("map.shape.kicker.tree");
  const headline =
    viewRoot && layout ? arvHeadline(t, viewRoot, layout, whole ? null : viewRoot.name) : "";
  const parentName = (() => {
    const parent = viewPath.at(-2);
    return !parent || parent === tree ? t("map.shape.zoom.whole") : parent.name;
  })();
  // One band, inside the frame under the headline, saying the level shown and what Esc does from
  // it; Esc pops exactly one level (round 2, §3).
  const originName = props.origin ? (props.origin.title ?? t("topics.page.unnamed")) : null;
  const hoistedDefault = viewKey === null && hoist && !atRoot && viewRoot === area;
  const hereInView = viewRoot !== null && pathKeys.has(viewRoot.key);
  const serverParent = snapshot.zoom.at(-2);
  const band =
    viewRoot && tree && state.status === "ready"
      ? zoomBand(
          t,
          {
            name: viewRoot.name,
            hoisted: hoistedDefault,
            here: hereInView,
            topics: topicCount,
            atRoot,
            parentName,
            serverParent: zoomed
              ? !serverParent || serverParent.id === null
                ? t("map.shape.zoom.whole")
                : (serverParent.title ?? "")
              : null,
            originName: props.onBack ? originName : null
          },
          full.open
        )
      : null;
  const onBand =
    band?.kind === "server"
      ? () => props.onZoomTo(snapshot.zoom.length - 2)
      : band?.kind === "whole"
        ? goBack
        : viewUp;
  const zoomOut =
    band && band.kind !== "whole" && onBand
      ? { text: band.text, action: band.action, onAction: onBand }
      : undefined;
  const kickerAside =
    band?.kind === "whole" && onBand ? (
      <Button type="button" variant="link" onClick={onBand} data-band="whole">
        <ArrowLeft aria-hidden="true" />
        {band.text}
      </Button>
    ) : null;

  const allRows = useMemo(
    () => (viewRoot ? arvTableRows(viewRoot, { selectedKey, originKey, all: true }) : []),
    [viewRoot, selectedKey, originKey]
  );
  const inspectorRows = useMemo(
    () =>
      viewRoot ? arvTableRows(viewRoot, { selectedKey, originKey, all: false, limit: 12 }) : [],
    [viewRoot, selectedKey, originKey]
  );
  // The table's first row is the level shown: the whole tree, or the branch opened alone (S7).
  const rootRow =
    tree && viewRoot
      ? atRoot && data?.whole
        ? { key: tree.key, name: t("map.selected.wholeTree"), notes: tree.notes, grow: tree.grow }
        : { key: viewRoot.key, name: viewRoot.name, notes: viewRoot.notes, grow: viewRoot.grow }
      : null;

  const heads =
    layout && viewRoot
      ? layout.columns
          .filter((column) => column.used)
          .map((column) => {
            const byDepth = topicsByDepth(viewRoot);
            let count = byDepth.get(column.depth) ?? 0;
            if (column.depth >= 3 && layout.columns.at(-1)?.depth === column.depth)
              for (const [depth, n] of byDepth) if (depth > column.depth) count += n;
            // The first level: areas where they hold topics, topics where none does (T233 V2).
            const areas =
              column.depth <= 1 ? viewRoot.children.filter((node) => isArea(node)).length : 0;
            return columnHead(t, column.depth, count, areas);
          })
      : [];

  // The key in three lines of 20 px (round 6, §3): height and fills; the marks drawn (strip, direct
  // notes, the path bar, aviso); one sentence for what shares a line, with where subtopics open.
  const keyItems: HowToReadItem[] = [];
  const keyMarks: HowToReadItem[] = [];
  const keyMore: HowToReadItem[] = [];
  if (layout) {
    // The lead words are an item of their own, so they wrap in a narrow frame (T233 V2: inside the
    // first swatch's mark they ran past the chart's edge at 1280 px); the swatch after them is
    // joined, so no " · " follows "7 dias:".
    const share = { share: percentText(t, arvoreLoudShare) };
    if (uniform !== null && viewRoot && hues) {
      // One step on every block: the scale would promise what the drawing does not show. The parts
      // take their group's colour, and the key says what colour means now and why (T233 round 3).
      const shown = [
        ...new Set(layout.parts.map((part) => arvPartHue(part, hues)).filter((hue) => hue !== null))
      ].slice(0, 3);
      const allNew = uniform === 2 && viewRoot.notes > 0 && viewRoot.grow >= viewRoot.notes;
      keyItems.push(
        // No block draws a "+N" when every note is new (it would repeat the count) or none is: the
        // key does not explain one (T233 round 4).
        {
          id: "height",
          text: t(
            allNew || viewRoot.grow === 0 ? "map.shape.key.heightOnly" : "map.shape.key.height"
          )
        },
        {
          id: "hue",
          mark: (
            <span className="inline-flex gap-0.5" data-key-hue="">
              {shown.map((hue) => (
                <TopicSwatch key={hue} hue={topicHueOfToken(hue)} size="sm" />
              ))}
            </span>
          ),
          // Each topic in its own hue (finding 1): colour names the topic, an area included.
          text: t("map.shape.key.hueTopic")
        },
        {
          id: "uniform",
          text: allNew
            ? t("map.shape.key.uniformAll", {
                values: { notes: countPhrase(t, "notes", viewRoot.notes) }
              })
            : t(uniformKey[uniform], { values: share })
        }
      );
    } else
      keyItems.push(
        { id: "lead", text: t("map.shape.key.lead") },
        {
          id: "none",
          joined: true,
          mark: <SwatchBox token="--viz-cell-0" outlined />,
          text: t("map.shape.key.none")
        },
        {
          id: "quiet",
          mark: <SwatchBox token="--viz-cell-1" />,
          text: t("map.shape.key.quiet", { values: share })
        },
        {
          id: "loud",
          mark: <SwatchBox token="--viz-cell-2" />,
          text: t("map.shape.key.loud", { values: share })
        }
      );
    // S11: the key lists only the marks drawn (a direct part dashed, inline direct notes too).
    if (layout.parts.some((part) => part.strip))
      keyMarks.push({
        id: "strip",
        mark: (
          <StripSwatch
            hue={
              hues
                ? (layout.parts
                    .filter((part) => part.strip)
                    .map((part) => arvPartHue(part, hues))
                    .find((hue) => hue !== null) ?? null)
                : null
            }
          />
        ),
        text: t(hues ? "map.shape.key.stripHue" : "map.shape.key.strip")
      });
    if (
      layout.parts.some(
        (part) => part.kind === "direct" || part.lines.some((line) => line.swatches?.length)
      )
    )
      keyMarks.push({ id: "direct", mark: <DashedSwatch />, text: t("map.shape.key.direct") });
    if (layout.parts.some((part) => part.path))
      keyMarks.push({ id: "here", mark: <PathSwatch />, text: t("map.shape.key.here") });
    if (layout.parts.some((part) => part.marks.some((mark) => mark.kind === "warn")))
      keyMarks.push({ id: "warn", mark: <WarnSwatch />, text: t("map.shape.key.warn") });
    const notes = arvKeyNotes(t, layout, openArea ? { name: openArea.name } : null);
    if (notes.length > 0) keyMore.push({ id: "notes", text: notes.join(" · ") });
  }

  const chart =
    layout && viewRoot ? (
      <div className="min-w-0" ref={chartTopRef}>
        <MapChart
          layout={layout}
          label={t("map.shape.chartLabel")}
          heads={heads}
          rulerHead={t("map.shape.ruler")}
          here={t("map.chart.here")}
          partLabel={(part) => arvPartLabel(t, part)}
          partTitle={(part) => part.node?.name ?? arvPartLabel(t, part)}
          selectedId={selectedKey}
          onSelect={select}
          onOpen={(id) => open(id, true)}
          rollTip={(part) => arvRollTip(t, part)}
          originKey={originKey}
          takeFocus={takeFocus}
          hueOf={hues ? (part) => arvPartHue(part, hues) : undefined}
        />
        {layout.unnamed.length > 0 ? (
          <p className="m-0 mt-1 text-xs text-muted-foreground" data-arvore-unnamed="">
            {t("map.shape.unnamed", {
              // Six names at most, then "e mais N" (round 5, D).
              values: {
                names: [
                  ...layout.unnamed.slice(0, 6).map((node) => node.name),
                  ...(layout.unnamed.length > 6
                    ? [arvWords(t).andMore(layout.unnamed.length - 6)]
                    : [])
                ].join(", ")
              }
            })}
          </p>
        ) : null}
      </div>
    ) : null;

  const table = (
    <MapTable
      t={t}
      rows={allRows}
      rootRow={rootRow}
      selectedKey={selectedKey ?? rootRow?.key ?? null}
      onSelect={props.onSelect}
    />
  );

  return (
    // Bounded by its host (F6 OVF): the lens, its grid's one row and the inspector are one height
    // chain, so the page never outgrows its window; the card and the inspector's table scroll inside.
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4" onKeyDown={onKeyDown}>
      <FullWindow
        t={t}
        {...full.layer}
        fallbackFocus={root}
        onEscape={undoOnce}
        title={headline || t("map.shape.chartLabel")}
        className="@container"
      >
        <div
          ref={root}
          tabIndex={-1}
          className="@container flex min-h-0 min-w-0 flex-1 flex-col outline-none"
          style={
            {
              "--map-inspector-w": `${columnWidth("mapInspector", viewportWidth)}px`
            } as CSSProperties
          }
        >
          <div
            ref={hostRef}
            className="grid min-h-0 min-w-0 flex-1 gap-6 overflow-y-auto @3xl:grid-cols-[minmax(0,1fr)_var(--map-inspector-w)] @3xl:grid-rows-[minmax(0,1fr)] @3xl:overflow-visible"
          >
            <div className="flex min-h-0 min-w-0 flex-col gap-6">
              <div
                className={`relative min-w-0 rounded-lg border border-border bg-surface p-5 @3xl:max-h-full ${cardScroll} ${cardCorner}`}
              >
                {full.corner ? (
                  <div className={fullWindowCorner}>
                    <FullWindowButton t={t} {...full.button} />
                  </div>
                ) : null}
                {/* The headline wraps at the frame's width, not balanced to half of it (round 2, §3). */}
                <div ref={chartRef} className="min-w-0 [&_h2]:[text-wrap:pretty]">
                  <ChartFrame
                    t={t}
                    label={t("map.shape.chartLabel")}
                    kicker={state.status === "loading" ? "" : kicker}
                    headline={state.status === "ready" ? headline : ""}
                    state={
                      state.status === "empty"
                        ? { ...state, action: <AddSourceButton t={t} /> }
                        : state
                    }
                    chart={chart}
                    table={table}
                    twin="table"
                    view={display}
                    onViewChange={props.onDisplay}
                    switchLink={false}
                    howToRead={
                      keyItems.length > 0 ? (
                        <div ref={keyAllRef} className="grid min-w-0" data-arvore-key="">
                          <div ref={keyLineRef} className="min-w-0">
                            <HowToRead
                              label={t("viz.howToRead.label")}
                              items={keyItems}
                              className={keyDense}
                            />
                          </div>
                          {[keyMarks, keyMore].map((items, index) =>
                            items.length > 0 ? (
                              <HowToRead
                                key={index}
                                label={t("viz.howToRead.label")}
                                items={items}
                                className={`${keyDense} [&>span:first-child]:hidden`}
                              />
                            ) : null
                          )}
                        </div>
                      ) : undefined
                    }
                    {...(zoomOut ? { zoomOut } : {})}
                    {...(kickerAside ? { kickerAside } : {})}
                    skeleton={<ArvoreSkeleton height={chartHeight} />}
                    className="gap-3 [&>[aria-hidden]:empty]:hidden"
                    announcement={announcement}
                    reservedHeight={chartHeight + 150}
                  />
                </div>
              </div>
            </div>
            <aside
              aria-label={t("topics.shape.panel.label")}
              className="relative flex min-h-0 min-w-0 flex-col border-t border-border pt-5 @3xl:border-t-0 @3xl:border-l @3xl:pt-0 @3xl:pl-5"
            >
              {/* The inspector scrolls whole when its readout leaves the table less than 12 rem: the same
              4 px thumb as the lens's other scrollers and a fade at the foot while more lies below. */}
              <ReadoutScroll
                label={t("topics.shape.panel.label")}
                fade
                gutter="scrolling"
                className="flex h-full min-w-0 flex-col gap-6"
              >
                {readout ? (
                  <ArvReadout
                    t={t}
                    readout={readout}
                    viewKey={viewRoot?.key ?? null}
                    originKey={originKey}
                    hues={hues}
                    onOpenTopic={openTopic}
                    onOpen={(id) => open(id)}
                    onOpenInbox={warnings.length > 0 ? openInbox : undefined}
                    onSelect={select}
                    changes={
                      shape ? (
                        <ShapeChanges
                          t={t}
                          changes={shape.changedToday}
                          actions={snapshot.actions}
                          onUndo={props.onUndo}
                        />
                      ) : null
                    }
                  />
                ) : state.status === "loading" ? (
                  <div className="grid content-start gap-3" aria-hidden="true">
                    <Skeleton className="h-6 w-2/3" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="mt-4 h-48 w-full rounded-lg" />
                  </div>
                ) : null}
                {display === "chart" && viewRoot && state.status === "ready" ? (
                  // The heading stays; the rows scroll under it, in the room the readout leaves (never less
                  // than 12 rem: the aside itself scrolls then).
                  <ReadoutSection
                    title={t("map.inspector.table")}
                    className="min-h-48 flex-1 grid-rows-[auto_minmax(0,1fr)]"
                  >
                    <ReadoutScroll label={t("map.inspector.table")}>
                      <MapTable
                        t={t}
                        rows={inspectorRows}
                        rootRow={rootRow}
                        selectedKey={selectedKey ?? rootRow?.key ?? null}
                        growthColumn={wideInspector}
                        stickyHead
                        onSelect={props.onSelect}
                        footer={tableFooter(
                          t,
                          allRows.length + (rootRow ? 1 : 0),
                          atRoot && data?.whole ? null : viewRoot.name
                        )}
                      />
                    </ReadoutScroll>
                  </ReadoutSection>
                ) : null}
                {warnings.length > 0 ? (
                  <ShapeWarnings
                    t={t}
                    warnings={warnings}
                    actions={snapshot.actions}
                    details={snapshot.details}
                    onSelect={props.onSelect}
                    onReview={props.onReview}
                    onToggleDetails={props.onToggleDetails}
                    onRetryDetails={props.onRetryDetails}
                  />
                ) : null}
              </ReadoutScroll>
            </aside>
          </div>
        </div>
      </FullWindow>
    </div>
  );
}

function DashedSwatch() {
  return (
    <svg width={14} height={10} viewBox="0 0 14 10" className="block" data-contrast-key="">
      <rect
        x={0.5}
        y={0.5}
        width={13}
        height={9}
        rx={2}
        style={{
          fill: "var(--viz-cell-0)",
          stroke: "var(--text-secondary)",
          strokeWidth: 1,
          strokeDasharray: "3 2"
        }}
      />
    </svg>
  );
}

/** The subtopic strip in the key: its track and three segments by size, one per fill. */
function StripSwatch({ hue = null }: { hue?: string | null }) {
  return (
    // As drawn (round 5, §1): filled segments 2 px apart on a row's fill, widths by notes; in the
    // one-step state (option B) on the topic's tint, in the neutral boundary ink.
    <svg width={22} height={12} viewBox="0 0 22 12" className="block" data-contrast-key="">
      <rect
        x={0.5}
        y={0.5}
        width={21}
        height={11}
        rx={2}
        style={
          hue
            ? { fill: `var(${hue})`, stroke: "var(--thread)", strokeWidth: 1 }
            : { fill: "var(--viz-cell-1)" }
        }
      />
      <rect
        x={2}
        y={4}
        width={10}
        height={6}
        rx={1}
        style={{ fill: hue ? "var(--border-strong)" : "var(--viz-cell-2)" }}
      />
      <rect
        x={14}
        y={4}
        width={6}
        height={6}
        rx={1}
        style={{ fill: hue ? "var(--border-strong)" : "var(--viz-cell-0)" }}
      />
    </svg>
  );
}

function PathSwatch() {
  return (
    <svg width={14} height={10} viewBox="0 0 14 10" className="block" data-contrast-key="">
      <rect x={0} y={0} width={14} height={10} rx={2} style={{ fill: "var(--viz-cell-0)" }} />
      <rect x={0} y={0} width={3} height={10} style={{ fill: "var(--accent)" }} />
    </svg>
  );
}

function WarnSwatch() {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 12 12"
      className="block"
      style={{ color: "var(--state-warning)" }}
    >
      <path
        d="M6 1.2 L11 10.4 L1 10.4 Z"
        style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinejoin: "round" }}
      />
      <path
        d="M6 4.6 V7.2"
        style={{ stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round" }}
      />
      <circle cx={6} cy={8.8} r={0.8} style={{ fill: "currentColor" }} />
    </svg>
  );
}

/** The readout beside the chart (design §5.2): the part under the pointer or selected, or the view. */
function ArvReadout({
  t,
  readout,
  viewKey,
  originKey,
  hues,
  onOpenTopic,
  onOpen,
  onOpenInbox,
  onSelect,
  changes
}: {
  t: Translator;
  readout: ArvNodeReadout | ArvWholeReadout;
  /** The groups' colours when the chart draws them (one fill step): each row's swatch takes its own. */
  hues: ReadonlyMap<string, string> | null;
  /** The part the chart shows: its own "Ver só" is hidden. */
  viewKey: string | null;
  originKey: string | null;
  onOpenTopic: (topicId: string) => void;
  onOpen: (key: string) => void;
  onOpenInbox: (() => void) | undefined;
  onSelect: (key: string) => void;
  /** The day's changes with Undo, under the whole tree's warnings. */
  changes: ReactNode;
}) {
  const [width, widthRef] = useElementWidth();
  // The figures in one row, each as wide as its words: labels on one line, values on one baseline.
  const factsRow =
    "[&_dl]:flex [&_dl]:flex-wrap [&_dl]:items-start [&_dl]:justify-between [&_dl]:gap-x-4 [&_dl]:gap-y-2";
  if (readout.kind === "whole") {
    const title = t(readout.barsByArea ? "map.shape.readout.byArea" : "map.shape.readout.byTopic");
    const allNew = readout.bars.length > 1 && readout.bars.every((bar) => bar.allNew);
    return (
      <Readout
        label={t("map.shape.readout.label")}
        kicker={t("map.inspector.selected")}
        title={readout.title}
        facts={readout.facts}
        className={factsRow}
        nowrapLabels
      >
        {readout.meter ? (
          <Meter
            label={readout.meter.label}
            value={readout.meter.value}
            min={0}
            max={readout.meter.max}
            limit={readout.meter.limit}
            band={readout.meter.band}
            valueText={readout.meter.valueText}
            kind="measure"
          />
        ) : null}
        {readout.bars.length > 0 ? (
          <ReadoutSection title={title}>
            {/* Every row 100 % new (a first import): said once above the list, not on every row. */}
            {allNew ? (
              <p className="m-0 mb-1 text-xs text-secondary-foreground" data-readout-all-new="">
                {t("map.shape.readout.shareAll")}
              </p>
            ) : null}
            <table className="w-full border-collapse text-sm" aria-label={title}>
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="pb-1 text-left font-normal">
                    <span className="sr-only">{t("map.shape.table.name")}</span>
                  </th>
                  <th scope="col" className="pb-1 pl-3 text-right font-normal whitespace-nowrap">
                    {t("map.shape.table.growth")}
                  </th>
                  {allNew ? null : (
                    <th scope="col" className="pb-1 pl-3 text-right font-normal whitespace-nowrap">
                      {t("map.shape.readout.share")}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {readout.bars.map((bar) => (
                  <tr key={bar.key}>
                    <th scope="row" className="py-0.5 text-left font-normal text-foreground">
                      <span className="flex min-w-0 items-center gap-2">
                        {/* The group's colour when the chart draws it (one fill step), else the step's. */}
                        {hues?.has(bar.key) ? (
                          // Option B: the topic's tinted swatch with its ink dot, as everywhere.
                          <TopicSwatch hue={topicHueOfToken(hues.get(bar.key)!)} />
                        ) : (
                          <SwatchBox token={`--viz-cell-${bar.step}`} outlined />
                        )}

                        <span className="min-w-0 [overflow-wrap:break-word]">
                          {bar.name}
                          {bar.key === originKey ? <HerePill t={t} /> : null}
                        </span>
                      </span>
                    </th>
                    <td className="py-0.5 pl-3 text-right tabular-nums text-secondary-foreground">
                      {bar.grow > 0
                        ? `+${formatCount(t.locale, bar.grow)}`
                        : formatCount(t.locale, 0)}
                    </td>
                    {allNew ? null : (
                      <td className="py-0.5 pl-3 text-right tabular-nums text-secondary-foreground">
                        {bar.share}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </ReadoutSection>
        ) : null}
        {readout.warnings.length > 0 ? (
          <ReadoutSection
            title={t("topics.shape.warnings.title", {
              values: { count: formatCount(t.locale, readout.warnings.length) }
            })}
          >
            <ReadoutList
              label={t("topics.shape.warnings.title", {
                values: { count: formatCount(t.locale, readout.warnings.length) }
              })}
              rows={readout.warnings.map((row) => ({
                id: row.cellKey,
                title: row.name,
                meta: `${row.where} · ${row.measure}`,
                lead: <WarnSwatch />
              }))}
              onSelect={onSelect}
              chevron
            />
            {onOpenInbox ? (
              <Button type="button" variant="link" className="justify-start" onClick={onOpenInbox}>
                {t("map.shape.readout.proposals")}
                <ArrowRight aria-hidden="true" />
              </Button>
            ) : null}
          </ReadoutSection>
        ) : null}
        {changes}
      </Readout>
    );
  }
  const { node } = readout;
  // "Abrir área" / "Abrir tópico" / "Abrir subtópico" (`arvLevel`: a first-level leaf is a topic).
  const level = arvLevel(node);
  // A leaf has nothing below it to show alone, nor the part already shown (round 3, §3).
  const canOpen = node.children.some((child) => child.kind === "topic") && node.key !== viewKey;
  return (
    <Readout
      label={t("map.shape.readout.label")}
      kicker={t("map.inspector.selected")}
      title={readout.title}
      lines={[readout.line]}
      facts={readout.facts}
      className={factsRow}
      nowrapLabels
    >
      {/* The order: the warning, its Meter, the next step, then the buttons (round 3, §4). */}
      {readout.warning ? (
        <p className="m-0 flex items-start gap-2 text-sm text-foreground">
          <span className="mt-1 shrink-0">
            <WarnSwatch />
          </span>
          <span>
            <span className="font-semibold text-warning">{readout.warning.word}</span>
            {` · ${readout.warning.text}`}
          </span>
        </p>
      ) : null}
      {readout.meter ? (
        <Meter
          label={readout.meter.label}
          value={readout.meter.value}
          min={0}
          max={readout.meter.max}
          limit={readout.meter.limit}
          band={readout.meter.band}
          valueText={readout.meter.valueText}
          kind="measure"
        />
      ) : null}
      {readout.nextStep ? (
        <ReadoutSection title={t("map.inspector.next")}>
          <p className="m-0 text-sm text-foreground">{readout.nextStep}</p>
          {onOpenInbox ? (
            <Button type="button" variant="link" className="justify-start" onClick={onOpenInbox}>
              {t("map.inspector.nextInbox")}
              <ArrowRight aria-hidden="true" />
            </Button>
          ) : null}
        </ReadoutSection>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="primary" onClick={() => onOpenTopic(node.topicId)}>
          {t(`map.shape.readout.open.${level}`)}
        </Button>
        {canOpen ? (
          <Button type="button" onClick={() => onOpen(node.key)}>
            <ZoomIn aria-hidden="true" />
            {t(level === "area" ? "map.shape.readout.only.area" : "map.shape.readout.only.topic")}
          </Button>
        ) : null}
      </div>
      {readout.spark ? (
        <ReadoutSection title={t("map.shape.readout.sparkTitle")}>
          <div ref={widthRef} className="grid min-w-0 gap-1">
            <p className="m-0 text-sm tabular-nums text-foreground">{readout.spark.range}</p>
            <Sparkline
              values={readout.spark.values}
              label={readout.spark.label}
              width={width ?? 240}
              height={40}
            />
          </div>
        </ReadoutSection>
      ) : null}
      {/* The day's changes and their Undo, whatever is selected (round 4, §5). */}
      {changes}
    </Readout>
  );
}

/**
 * The drawing's height (round 5, §3; bounded by its host, F6 OVF): the host's bottom (the grid's, one
 * row the height chain bounds; the window's less the page's margin before it is measured) less the
 * page above the drawing (measured, `chartTop`) and the tail below it down to the whole key (`keyAll`,
 * all its lines), within bounds. Before a measure of `chartTop`, the window less the fixed reserve.
 * The page never scrolls, so the key's second line is no longer cut at the window's edge: it fits
 * under the drawing, whose least height is what gives (320 px; the window is 640 px at the least).
 */
export function arvoreChartHeight(
  viewportHeight: number,
  chartTop: number | null = null,
  keyLine = keyLineDefault,
  keyAll = keyLine,
  hostBottom: number | null = null
): number {
  const bound = (room: number) =>
    Math.round(Math.min(chartHeightMax, Math.max(chartHeightMin, room)));
  if (chartTop === null) return bound(viewportHeight - chartReserve);
  const edge = hostBottom ?? viewportHeight - chartPageMargin;
  return bound(edge - chartTop - (chartTail - chartPageMargin) - Math.max(keyLine, keyAll));
}

/** A roll's tooltip (round 4, §4): one member a line, its count and its own "+N". */
export function arvRollTip(t: Translator, part: ArvLayout["parts"][number]): string[] {
  // Twelve members at most, then "e mais N" (round 6, §4): a 500-member roll fits no side.
  const shown = part.members.length > arvoreTipMembers ? arvoreTipMembers - 1 : part.members.length;
  const lines = part.members.slice(0, shown).map((member) => {
    const said =
      member.kind === "direct"
        ? arvWords(t).direct(member.notes)
        : `${member.name} ${formatCount(t.locale, member.notes)}`;
    return member.grow > 0 ? `${said} +${formatCount(t.locale, member.grow)}` : said;
  });
  if (shown < part.members.length) lines.push(arvWords(t).andMore(part.members.length - shown));
  return lines;
}
/** The most lines a roll's tooltip lists. */
const arvoreTipMembers = 12;

/** "aqui" after the origin's own name in a list (round 3, §3). */
function HerePill({ t }: { t: Translator }) {
  return (
    <span className="ml-1.5 inline-flex rounded-full bg-accent px-1.5 text-xs font-semibold text-accent-foreground">
      {t("map.chart.here")}
    </span>
  );
}

/** The empty state's one action: add a source, through the app's own Add when the Map can reach it. */
function AddSourceButton({ t }: { t: Translator }) {
  const addSource = useAddSource();
  return (
    <Button type="button" variant="primary" disabled={!addSource} onClick={addSource ?? undefined}>
      {t("map.states.emptyAdd")}
    </Button>
  );
}

/** The colour index of a `--graph-topic-N` token (the one hue map's tokens), null for any other. */
function topicHueOfToken(token: string): number | null {
  const match = /^--graph-topic-(\d+)$/u.exec(token);
  return match ? Number(match[1]) - 1 : null;
}
