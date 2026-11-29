import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject
} from "react";
import { createPortal } from "react-dom";
import { ChevronRight, CornerDownLeft, LayoutPanelLeft, Table2 } from "lucide-react";
import type { Translator } from "@app/i18n";

import type { PanelLoadState } from "../../../PanelFrame";
import { Button } from "../../../../components/ui/button";
import { StanceGlyph } from "../../../../components/ui/glyphs";
import { Skeleton } from "../../../../components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import {
  ChartFrame,
  countPhrase,
  formatCount,
  FullWindow,
  FullWindowButton,
  fullWindowCorner,
  chartPhase,
  HowToRead,
  kind as kindScale,
  Readout,
  ReadoutSection,
  SwatchOtherBranch,
  tableMeasure,
  useFullWindow,
  useVizMeasure,
  wrapText,
  type ChartState,
  type VizAnnouncement
} from "../../../../components/viz";
import {
  buildDialModel,
  relationPhrase,
  type DialModel
} from "../../../../components/viz/dial/dial-model";
import { useNeighbourhood } from "../../../../components/viz/dial/dial-reads";
import { useObjectChanged } from "../../../../lib/object-events";
import { columnWidth } from "../../columns";
import { useViewportWidth } from "../../../use-workspace";
import { useAddSource } from "../../../workspace-bridge";
import { topicHueToken } from "../../../../components/graph/topic-hue";
import { ReadoutScroll } from "../shape/ReadoutScroll";
import { useChartTop } from "../shape/ShapeView";
import { useHostBottom } from "../shape/use-host-bottom";
import { MixedGlyph, RamoChart, type RamoChartHandle, type RamoCrumb } from "./RamoChart";
import { layoutRamo, ramoBandStrip, type RamoLayout, type RamoLayoutRow } from "./ramo-layout";
import { snapToRows } from "./ramo-snap";
import {
  buildRamoModel,
  columnHead,
  defaultOpen,
  drawnRootOf,
  keptListing,
  mixBreakdown,
  mixWords,
  phraseRuns,
  plainPhrase,
  ramoAmount,
  ramoHeadline,
  ramoSplit,
  ramoKicker,
  ramoReadoutGroups,
  ramoListedFloor,
  ramoPhrase,
  restText,
  suggestionWords,
  type PhraseRun,
  type RamoModel,
  type RamoNoteLeaf,
  type RamoRow,
  type RamoSelected,
  type RamoTarget,
  type RamoTopic
} from "./ramo-model";
import { useRamoRefresh, useRamoTree, useTopicPages } from "./ramo-reads";
import {
  KeyFirstLine,
  keyMoreRoom,
  RamoRailLegend,
  ramoKeyItems,
  ramoKeyLines,
  ramoRailKinds
} from "./ramo-key";
export { KeyDisclosure, ramoKeyLines } from "./ramo-key";

/**
 * Map › Ramo (F6 T216, D10; design §5.3, the accepted 40-topic frame): one branch of the topic
 * tree as a one-sided outline, the selected note's way to the root as an accent elbow, and its
 * connections as arcs in a margin gutter to the rows that end them, each named by a phrase about
 * "esta nota". The readout beside it lists the connections in the branch (with ↑ / ↓ for those out
 * of view) and outside it; "Só tabela" shows the same rows as a table.
 *
 * The scope is the Map's: a note (the branch is its area, the note selected), a topic (the branch
 * is that topic, no note selected until the person picks one) or none (the largest area). The
 * reads are `topics.shape`, `topics.notes` and `objects.neighborhood` only.
 */

export const surfaceId = "map-ramo";

export type RamoScope = { kind: "topic" | "note"; id: string };

export interface RamoLensProps {
  t: Translator;
  active: boolean;
  scope: RamoScope | null;
  onOpenNote: (noteId: string) => void;
  onOpenTopic: (topicId: string) => void;
  /** "Centrar no Grafo": the note at the dial's centre. */
  onCenter?: (noteId: string) => void;
  /** "↑ Árvore inteira": the Árvore lens. */
  onShowTree: () => void;
  /** A crumb's topic: the Ramo of that topic. */
  onScopeChange?: (scope: RamoScope) => void;
  onState?: (state: PanelLoadState) => void;
  /** The screens tool: the surface id, the topics the person opened, the window height. */
  frame?: { surface?: string; open?: readonly string[]; windowHeight?: number };
}

/** The display control in the Map's header row (as the Árvore's). */
function HeaderSlot({ from, children }: { from: HTMLElement | null; children: ReactNode }) {
  // The lens carries its own `data-surface`: the Map's page is the next one up.
  const slot =
    from?.parentElement
      ?.closest("[data-surface]")
      ?.querySelector<HTMLElement>("[data-map-header-slot]") ?? null;
  if (slot) return createPortal(children, slot);
  return <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">{children}</div>;
}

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

function useWindowHeight(fixed?: number): number {
  const [height, setHeight] = useState(
    () => fixed ?? (typeof window === "undefined" ? 900 : window.innerHeight)
  );
  useEffect(() => {
    if (fixed !== undefined) return undefined;
    const read = () => setHeight(window.innerHeight);
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, [fixed]);
  return fixed ?? height;
}

/**
 * What the card keeps under the drawing: the footer's gap, the key's lines, the truncation notes'
 * lines (round 4 item 8), the card's padding and border, and a little slack for a line's rounding.
 */
export const ramoTail = (keyLines: number, noteLines = 0) =>
  54 + keyLines * 28 + (noteLines > 0 ? 8 + noteLines * 18 : 0);
/** The page's padding under the lens where no host is measured (the window's edge then). */
const windowPad = 16;
/** The crumb line and the column heads above the scroll area. */
const headsHeight = 52;
/** The folded key's order: what the coloured lines mean first. */
const foldedKeyOrder = [
  "connection",
  "suggested",
  "merged",
  "mixed",
  "path",
  "chevrons",
  "direct"
] as const as readonly string[];
/** The scroll area's least height. */
const viewportMin = 240;

const toneClass = (run: PhraseRun) => (run.tone === "note" ? "text-secondary-foreground" : "");

function PhraseText({ runs, kind }: { runs: readonly PhraseRun[]; kind: string }) {
  const colour = kind === "mixed" ? undefined : kindScale(kind as never).color;
  return (
    <span className="font-semibold">
      {runs.map((run, index) => (
        <span
          key={index}
          className={toneClass(run)}
          style={run.tone === "kind" && colour ? { color: colour } : undefined}
        >
          {run.text}
        </span>
      ))}
    </span>
  );
}

function KindIcon({ kind }: { kind: string }) {
  if (kind === "mixed")
    return (
      <span aria-hidden="true" className="mt-0.5 flex shrink-0">
        <svg width={12} height={12} viewBox="0 0 12 12" className="block">
          <MixedGlyph />
        </svg>
      </span>
    );
  const scale = kindScale(kind as never);
  return (
    <span aria-hidden="true" className="mt-0.5 flex shrink-0" style={{ color: scale.color }}>
      <StanceGlyph stance={scale.glyph} size={12} />
    </span>
  );
}

/**
 * A mixed row's kinds and total, as the chart says them (round 3 item 2): "⊕ 2 · ⟋ 1 · ⊂⊃ 1"
 * then "4 conexões" in the secondary ink; the words for a screen reader.
 */
function MixText({ t, target }: { t: Translator; target: RamoTarget }) {
  const parts = mixBreakdown(target);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5" data-ramo-mix="">
      {/* One run that never breaks; the total goes whole to the next line, at its left edge. */}
      <span aria-hidden="true" className="inline-flex items-center gap-x-1.5 whitespace-nowrap">
        {parts.map((part, index) => (
          <span key={part.kind} className="inline-flex items-center gap-1">
            {index > 0 ? <span className="mr-0.5 text-muted-foreground">·</span> : null}
            <span className="inline-flex" style={{ color: kindScale(part.kind).color }}>
              <StanceGlyph stance={part.kind} size={12} />
            </span>
            <span
              className="font-semibold tabular-nums"
              style={{ color: kindScale(part.kind).color }}
            >
              {formatCount(t.locale, part.count)}
            </span>
          </span>
        ))}
      </span>
      <span
        aria-hidden="true"
        className="font-semibold whitespace-nowrap text-secondary-foreground"
      >
        {plainPhrase(ramoPhrase(t, target, true))}
      </span>
      <span className="sr-only">{mixWords(t, target)}</span>
    </span>
  );
}

/**
 * Parts of a line, each after a " · " that never starts a wrapped line (§4.6, round 4 item 5):
 * the parts sit 12 px left of a clipping box and each draws its separator in the 12 px before it,
 * so the separator of a part that starts a line falls outside the box. A part wraps whole first.
 */
function Parts({ parts }: { parts: readonly ReactNode[] }) {
  const shown = parts.filter((part) => part !== null && part !== false && part !== undefined);
  return (
    <span className="block min-w-0 overflow-hidden">
      <span className="-ml-3 flex flex-wrap items-baseline">
        {shown.map((part, index) => (
          <span key={index} className="relative min-w-0 pl-3">
            {index > 0 ? (
              <>
                <span aria-hidden="true" className="absolute left-1 text-muted-foreground">
                  ·
                </span>
                <span className="sr-only">, </span>
              </>
            ) : null}
            {part}
          </span>
        ))}
      </span>
    </span>
  );
}

/** A row's phrase as the readout and the table say it: the kinds of a mixed row, the suggestions. */
function TargetText({ t, target }: { t: Translator; target: RamoTarget }) {
  const suggestions = suggestionWords(t, target);
  return (
    <Parts
      parts={[
        target.kind === "mixed" ? (
          <MixText t={t} target={target} />
        ) : (
          <PhraseText runs={ramoPhrase(t, target, false)} kind={target.kind} />
        ),
        suggestions ? <span className="text-muted-foreground">{suggestions}</span> : null
      ]}
    />
  );
}

/** A note's place as names, from the area down to its topic (the readout's path). */
function placeNames(
  topics: ReadonlyMap<string, RamoTopic>,
  place: RamoSelected["place"],
  untitled: string
): string[] {
  if (!place) return [];
  return place.pathIds.map((id) => {
    const title = topics.get(id)?.title;
    return title && title.trim() !== "" ? title : untitled;
  });
}

export function RamoLens(props: RamoLensProps) {
  const { scope } = props;
  // The lens's own root outlives a new scope (the part below starts over): where the focus goes when
  // the full window was open over a chart that is gone (FULLW).
  const root = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
      data-ramo-root=""
    >
      {/* A new scope starts over: its selection, its open topics, its root. */}
      <RamoScoped key={scope ? `${scope.kind}:${scope.id}` : "none"} {...props} fallback={root} />
    </div>
  );
}

function RamoScoped(props: RamoLensProps & { fallback: RefObject<HTMLDivElement | null> }) {
  const { t, active, scope, frame } = props;
  const [selectedId, setSelectedId] = useState<string | null>(
    scope?.kind === "note" ? scope.id : null
  );
  const [revision, setRevision] = useState(0);
  useObjectChanged(
    selectedId ? [`memora://note/${selectedId}`] : [],
    () => setRevision((value) => value + 1),
    active
  );
  const hood = useNeighbourhood(selectedId ?? "", active && selectedId !== null, revision);
  const hoodAnswer = selectedId !== null && hood.load.status === "ready" ? hood.load.answer : null;
  // A re-read (another note picked, a change pushed) keeps the last answer drawn until the new one
  // arrives, and a failed one keeps it with an error on the crumb line: the chart never unmounts
  // after its first picture (round 2 item C, round 3 item B).
  const [lastHood, setLastHood] = useState<typeof hoodAnswer>(null);
  if (hoodAnswer !== null && hoodAnswer !== lastHood) setLastHood(hoodAnswer);
  const hoodReady = hoodAnswer ?? (selectedId !== null ? lastHood : null);
  const focusNode = hoodReady?.nodes.find((node) => node.id === hoodReady.focus) ?? null;

  // The branch's root: the topic of the scope, the scope note's area, or (no scope) the largest area.
  // The scope note's area is kept once read: picking another note does not move the branch.
  const [noteRoot, setNoteRoot] = useState<string | null | "none">(null);
  if (noteRoot === null && scope?.kind === "note" && focusNode?.id === scope.id)
    setNoteRoot(focusNode.place?.areaId ?? "none");
  const scopedRoot = scope?.kind === "topic" ? scope.id : scope?.kind === "note" ? noteRoot : null;
  const refresh = useRamoRefresh(active);
  const tree = useRamoTree(
    scopedRoot !== null && scopedRoot !== "none" ? scopedRoot : null,
    active,
    refresh
  );
  const topics = tree.load.status === "ready" ? tree.load.topics : null;
  const rootId = useMemo(() => {
    if (scopedRoot === "none") return null;
    if (scopedRoot !== null) return topics?.has(scopedRoot) ? scopedRoot : null;
    if (scope !== null || !topics) return null;
    let best: RamoTopic | null = null;
    for (const topic of topics.values())
      if (topic.depth === 1 && (best === null || topic.notes > best.notes)) best = topic;
    return best?.id ?? null;
  }, [scopedRoot, scope, topics]);

  const dial: DialModel | null = useMemo(
    () => (hoodReady ? buildDialModel(hoodReady, t("map.grafo.center.untitled")) : null),
    [hoodReady, t]
  );
  const selected: RamoSelected | null = useMemo(
    () =>
      dial && selectedId !== null
        ? { id: dial.focus.id, title: dial.focus.title, place: dial.focus.place }
        : null,
    [dial, selectedId]
  );

  // Open topics: the default rule until the person opens or closes one.
  const [open, setOpen] = useState<Set<string> | null>(() =>
    frame?.open ? new Set(frame.open) : null
  );
  // What a pick keeps still (F7 finding 7): the listing and the drawn root on screen when the person
  // picked, until the library changes under it (a pushed change draws the branch afresh).
  const [kept, setKept] = useState<{
    listing: ReadonlyMap<string, readonly RamoNoteLeaf[]>;
    root: string;
    revision: number;
  } | null>(null);
  const keptNow = kept && kept.revision === refresh.revision ? kept : null;
  // A picked note's path opens when the person had opened topics by hand, once per pick (the
  // person may close a topic on the path afterwards); the default rule opens it by itself.
  const [pathOpenedFor, setPathOpenedFor] = useState<string | null>(null);
  if (selected && topics && rootId !== null && pathOpenedFor !== selected.id) {
    setPathOpenedFor(selected.id);
    if (open !== null) {
      const below = selected.place?.pathIds ?? [];
      const keptAt = keptNow ? below.indexOf(keptNow.root) : -1;
      const at = keptAt >= 0 ? keptAt : below.indexOf(drawnRootOf(topics, rootId, selected));
      const path = at >= 0 ? below.slice(at + 1) : [];
      if (!path.every((id) => open.has(id))) setOpen(new Set([...open, ...path]));
    }
  }
  const untitled = t("map.grafo.center.untitled");
  const [pagesWanted, setPagesWanted] = useState<readonly string[]>([]);
  const pages = useTopicPages(pagesWanted, active, refresh.revision);

  const model: RamoModel | null = useMemo(() => {
    if (!topics || rootId === null) return null;
    return buildRamoModel({
      topics,
      rootId,
      selected,
      neighbours: dial?.neighbours ?? [],
      neighbourTotal: dial?.total ?? 0,
      pages: pages.pages,
      open,
      untitled,
      locale: t.locale,
      capped: pages.capped,
      ...(keptNow ? { kept: keptNow.listing, keptRoot: keptNow.root } : {})
    });
  }, [topics, rootId, selected, dial, pages.pages, pages.capped, open, untitled, t, keptNow]);

  // An open topic that lists fewer notes than it has reads a short page of its own notes; the
  // wanted list is the open topics' only (a closed one is forgotten, its page kept). A render that
  // asks a new topic is still loading.
  let askingMore = false;
  if (model && topics) {
    const wanted: string[] = [];
    for (const row of model.flat) {
      if (row.kind !== "topic" || !row.open) continue;
      const topic = topics.get(row.id);
      const listed = row.children.filter((kid) => kid.kind === "note").length;
      if (topic && listed < ramoListedFloor(topic, model.drawnRootId, model.firstView))
        wanted.push(row.id);
    }
    const root = topics.get(model.drawnRootId);
    const rootListed = model.rows.filter((row) => row.kind === "note").length;
    if (root && rootListed < ramoListedFloor(root, model.drawnRootId)) wanted.push(root.id);
    const next = [...new Set(wanted)];
    if (next.length !== pagesWanted.length || next.some((id, i) => pagesWanted[i] !== id)) {
      askingMore = next.some((id) => !pagesWanted.includes(id) && !pages.capped.has(id));
      setPagesWanted(next);
    }
  }

  const toggle = useCallback(
    (topicId: string) => {
      if (!model) return;
      setOpen((previous) => {
        const base = new Set(previous ?? defaultOpen(topics!, model.drawnRootId, selected));
        if (base.has(topicId)) base.delete(topicId);
        else base.add(topicId);
        return base;
      });
    },
    [model, topics, selected]
  );

  const [announcement, setAnnouncement] = useState<VizAnnouncement | null>(null);
  // A pick is announced when its note's read lands, not while the last one is still drawn.
  const [announceFor, setAnnounceFor] = useState<string | null>(null);
  if (announceFor !== null && selected?.id === announceFor) {
    setAnnounceFor(null);
    setAnnouncement({
      id: `pick:${announceFor}`,
      text: t("map.ramo.announce.selected", { values: { title: selected.title } })
    });
  }
  const retryHood = hood.retry;
  const pick = useCallback(
    (noteId: string) => {
      if (noteId === selectedId) {
        // The same note again after a failed read: read it again.
        if (hood.load.status === "error") retryHood();
        return;
      }
      // The outline on screen stays as it is (F7 finding 7): its open topics, its listed notes and
      // its drawn root; the new note's path opens with them (above) when it was closed.
      if (model) {
        setKept({
          listing: keptListing(model),
          root: model.drawnRootId,
          revision: refresh.revision
        });
        if (open === null)
          setOpen(
            new Set(
              model.flat.filter((row) => row.kind === "topic" && row.open).map((row) => row.id)
            )
          );
      }
      setSelectedId(noteId);
      setAnnounceFor(noteId);
    },
    [selectedId, hood.load.status, retryHood, model, open, refresh.revision]
  );

  const measure = useVizMeasure(tableMeasure);
  const [display, setDisplay] = useState<"chart" | "table">("chart");
  const [width, widthRef] = useElementWidth();
  const viewportWidth = useViewportWidth();
  const windowHeight = useWindowHeight(frame?.windowHeight);

  const layout: RamoLayout | null = useMemo(() => {
    if (!model || !measure || width === null) return null;
    return layoutRamo({
      model,
      width,
      t,
      measure,
      head: (depth) => columnHead(t, depth)
    });
  }, [model, measure, width, t]);

  const [chartTop, chartTopRef] = useChartTop(`${model?.drawnRootId ?? ""}:${width ?? 0}`);
  // Under 1200 px of window the key is a one-line disclosure, closed at first. Open, its lines
  // shorten the drawing's window from below (the chart's top stays), so the card keeps inside its
  // host (round 3b).
  const keyFolds = viewportWidth < 1200;
  // Folded, the first line says first what the coloured lines are (a connection, a suggested one),
  // then the way to the root, then the outline's marks (T233 V2 round 3).
  const keyItems = layout
    ? keyFolds
      ? [...ramoKeyItems(t, layout)].sort(
          (a, b) => foldedKeyOrder.indexOf(a.id) - foldedKeyOrder.indexOf(b.id)
        )
      : ramoKeyItems(t, layout)
    : [];
  const [keyOpen, setKeyOpen] = useState(false);
  // Folded, the key's first line shows whole and "+N" keeps its room at the line's end (T233 V2
  // round 3): the lines are ruled on the width left beside it when one line does not hold them all.
  const keyWhole = layout && width ? ramoKeyLines(t, keyItems, width, true) : [[]];
  const keyRows =
    layout && width
      ? keyFolds && keyWhole.length > 1
        ? ramoKeyLines(t, keyItems, Math.max(1, width - keyMoreRoom), true)
        : keyWhole
      : [[]];
  const keyWrapped = keyRows.length;
  // Each line after the first starts at its first item (the page breaks there, never earlier).
  const keyStarts = new Set(keyRows.slice(1).map((line) => line[0]));
  const keyShown = keyItems.map((item) =>
    keyStarts.has(item.id) ? { ...item, breakBefore: true } : item
  );
  const keyFirst = keyRows[0]?.length ?? 0;
  const keyLines = keyFolds && !keyOpen ? 1 : keyWrapped;
  // A cut tree read (the branch too large to read whole) says so first; then a cut neighbourhood.
  const truncation =
    [
      tree.load.status === "ready" && tree.load.truncated ? t("map.ramo.states.treeCut") : "",
      model && model.counts.unread > 0
        ? t("map.ramo.states.truncation", {
            values: {
              count: formatCount(t.locale, model.counts.total),
              total: formatCount(t.locale, model.counts.total + model.counts.unread)
            }
          })
        : ""
    ]
      .filter((part) => part !== "")
      .join(" ") || null;

  // Its lines are kept under the drawing too (round 4 item 8).
  const noteLines =
    truncation && width
      ? wrapText(truncation, Math.max(1, width), {
          measure: tableMeasure,
          font: { family: "ui", size: 12, weight: 400 },
          locale: t.locale
        }).lines.length
      : 0;
  const [hostBottom, hostRef] = useHostBottom();
  const bottom = hostBottom ?? windowHeight - windowPad;
  // A branch that scrolls keeps a strip's room above its rows (T233 round 3c: the strips take their
  // own room, the rows never lie under one); the bottom strip's room is in the snap's cover.
  const viewportHeight = layout
    ? Math.max(
        Math.min(viewportMin, layout.height),
        (() => {
          const room = bottom - (chartTop ?? 260) - headsHeight - ramoTail(keyLines, noteLines);
          const snapped = snapToRows(layout, room - ramoBandStrip);
          return snapped < layout.height ? snapped + ramoBandStrip : snapped;
        })()
      )
    : viewportMin;

  const chartRef = useRef<RamoChartHandle | null>(null);
  // One topic, one hue (T233 round 3c): the topics the lens holds, through the app-wide rule.
  const hues = useMemo(() => {
    const out = new Map<string, string>();
    if (!topics) return out;
    const list = [...topics.values()].map((topic) => ({
      id: topic.id,
      parentId: topic.parentId,
      title: topic.title
    }));
    for (const topic of list) {
      const token = topicHueToken(list, topic.id);
      if (token) out.set(topic.id, token);
    }
    return out;
  }, [topics]);
  const [where, setWhere] = useState<ReadonlyMap<string, "in" | "above" | "below">>(new Map());

  // States.
  const noPlace = scope?.kind === "note" && noteRoot === "none";
  const waitingHood = selectedId !== null && hood.load.status === "loading";
  // A failed read is the error state only when nothing was drawn yet (round 3 item B).
  const failed =
    tree.load.status === "error" ||
    (selectedId !== null && hood.load.status === "error" && lastHood === null);
  const pickFailed = selectedId !== null && hood.load.status === "error" && lastHood !== null;
  const emptyTree = topics !== null && rootId === null && scopedRoot !== null && !noPlace;
  const noTopics = topics !== null && [...topics.values()].every((topic) => topic.depth !== 1);
  const addSource = useAddSource();
  // The skeleton is the first load's only: once drawn, a re-read keeps the picture and marks it
  // busy (round 2 item C).
  const [drawn, setDrawn] = useState(false);
  const rereading = waitingHood || pages.waiting > 0 || askingMore;
  if (!drawn && model && layout && !rereading && !failed) setDrawn(true);
  const busy = drawn && model !== null && layout !== null && rereading;
  const state: ChartState = failed
    ? {
        status: "error",
        message: t("map.states.error"),
        kept: t("map.states.errorKept"),
        onRetry: () => {
          tree.retry();
          hood.retry();
        }
      }
    : noPlace
      ? {
          status: "empty",
          headline: t("map.ramo.states.noPlace"),
          body: t("map.ramo.states.noPlaceBody"),
          ...(props.onCenter && selectedId
            ? {
                action: (
                  <Button type="button" onClick={() => props.onCenter!(selectedId)}>
                    {t("map.ramo.readout.center")}
                  </Button>
                )
              }
            : {})
        }
      : noTopics
        ? {
            // Nothing imported yet (no tree, or a tree with no area): what the Ramo is and the
            // first thing to do, in the Árvore's and the Grafo's words (T233 round 3b), never an
            // error.
            status: "empty",
            headline: t("map.ramo.states.noTopics"),
            body: t("map.ramo.states.noTopicsBody"),
            action: (
              <Button
                type="button"
                variant="primary"
                disabled={!addSource}
                onClick={addSource ?? undefined}
              >
                {t("map.states.emptyAdd")}
              </Button>
            )
          }
        : emptyTree
          ? {
              status: "empty",
              headline: t("map.ramo.states.empty"),
              body: t("map.ramo.states.emptyBody"),
              action: (
                <Button type="button" variant="secondary" onClick={props.onShowTree}>
                  {t("map.ramo.states.openTree")}
                </Button>
              )
            }
          : !model || !layout || (rereading && !busy)
            ? { status: "loading" }
            : { status: "ready" };
  const panelState: PanelLoadState = state.status === "ready" ? "success" : state.status;
  // The full window is the chart's: with a table alone, a loading, empty or failed branch or a scope
  // that changed, it is over and the focus goes to the lens's own root (FULLW).
  const full = useFullWindow(chartPhase(state.status, display === "chart"));
  // Going anywhere else closes the full window first, so the page that opens keeps the focus.
  const openNote = full.leave(props.onOpenNote);
  const openTopic = full.leave(props.onOpenTopic);
  const showTree = full.leave(props.onShowTree);
  const centre = props.onCenter ? full.leave(props.onCenter) : undefined;
  const changeScope = props.onScopeChange ? full.leave(props.onScopeChange) : undefined;
  const onState = props.onState;
  useEffect(() => {
    onState?.(panelState);
  }, [onState, panelState]);

  // Words.
  const frameWidth = width ?? 0;
  const headline = model
    ? (() => {
        const full = ramoHeadline(t, model);
        const cut = wrapText(full, Math.max(1, frameWidth), {
          measure: tableMeasure,
          font: { family: "reading", size: 20, weight: 550 },
          locale: t.locale,
          maxLines: 2
        }).cut;
        return cut ? ramoHeadline(t, model, true) : full;
      })()
    : "";
  const kicker = model ? ramoKicker(t, model) : "";
  // Under 1200 px the standfirst keeps its second half only (round 3 item 1).
  // With the picked note's ties drawn, the kinds in words take the standfirst's place, right under
  // the headline (T233 round 4 item 1): one line of words, never a third system of marks.
  const tiedKinds = layout && model?.selected ? ramoRailKinds(layout).length > 0 : false;
  const standfirst = tiedKinds
    ? undefined
    : model?.selected && model.counts.total > 0
      ? t(keyFolds ? "map.ramo.standfirstShort" : "map.ramo.standfirst")
      : model?.selected
        ? t("map.ramo.standfirstNone")
        : undefined;

  const rowLabel = (entry: RamoLayoutRow): string => {
    const row = entry.row;
    const parts: string[] = [];
    if (row.kind === "more" || row.kind === "direct") parts.push(restText(t, row));
    else parts.push(row.title);
    if (row.kind === "topic") parts.push(countPhrase(t, "notes", row.count));
    if (row.selected || entry.key === model?.selectedKey) parts.push(t("map.ramo.thisNote"));
    if (row.target) {
      // A mixed row in words: "4 conexões com esta nota: 2 apoiam, 1 relacionada, …".
      parts.push(
        row.target.kind === "mixed"
          ? mixWords(t, row.target)
          : plainPhrase(ramoPhrase(t, row.target, false))
      );
      const suggestions = suggestionWords(t, row.target);
      if (suggestions) parts.push(suggestions);
    }
    if (row.load) parts.push(t("map.ramo.rows.load"));
    return parts.join(", ");
  };

  const bandRuns = (message: string) =>
    phraseRuns(message).map((run, index) => (
      <span key={index} className={run.tone === "note" ? "text-accent" : undefined}>
        {run.text}
      </span>
    ));
  const crumb: RamoCrumb[] = model
    ? [
        { key: "whole", text: t("map.ramo.crumb.whole"), onClick: showTree },
        ...model.crumb.map((topic, index) => ({
          key: topic.id,
          text: topic.title && topic.title.trim() !== "" ? topic.title : untitled,
          ...(index === model.crumb.length - 1
            ? {
                count: countPhrase(t, "notes", topic.notes),
                // Before a note is picked the drawn root is where the person stands (round 3).
                ...(model.selected ? {} : { here: t("map.ramo.crumb.here") })
              }
            : {}),
          ...(index < model.crumb.length - 1 && changeScope
            ? { onClick: () => changeScope({ kind: "topic", id: topic.id }) }
            : {})
        }))
      ]
    : [];

  const chart =
    layout && model ? (
      <div ref={chartTopRef} className="min-w-0">
        {/* The kinds' line keeps its room before a pick too, so a pick never moves the drawing
            down under the pointer (F7 finding 7). */}
        <div className="min-h-5" data-ramo-rail-slot="">
          {model.selected ? <RamoRailLegend t={t} layout={layout} /> : null}
        </div>
        <RamoChart
          ref={chartRef}
          layout={layout}
          hues={hues}
          label={`${t("map.ramo.chart.label", { values: { root: crumb.at(-1)?.text ?? "" } })}. ${t("map.ramo.chart.help")}`}
          crumbLabel={t("map.ramo.crumb.label")}
          crumb={crumb}
          height={viewportHeight}
          selectedKey={model.selectedKey}
          rowLabel={rowLabel}
          bands={(view) => {
            // What lies past an edge in ruling 2's words: "↓ 3 sugestões abaixo" (T233 round 3b).
            const amountAt = (place: "above" | "below") => {
              const members = [...view.where.entries()]
                .filter(([, at]) => at === place)
                .flatMap(([key]) => model.byKey.get(key)?.target?.members ?? []);
              const split = ramoSplit(members);
              return ramoAmount(t, split.decided, split.suggested);
            };
            let topText: ReactNode | null = null;
            if (view.selected === "above")
              topText = bandRuns(
                view.above > 0
                  ? t("map.ramo.edge.selectedAboveWith", { values: { amount: amountAt("above") } })
                  : t("map.ramo.edge.selectedAbove")
              );
            else if (view.above > 0)
              topText = t("map.ramo.edge.above", { values: { amount: amountAt("above") } });
            let bottomText: ReactNode | null = null;
            if (view.selected === "below")
              bottomText = bandRuns(
                view.below > 0
                  ? t("map.ramo.edge.selectedBelowWith", { values: { amount: amountAt("below") } })
                  : t("map.ramo.edge.selectedBelow")
              );
            else if (view.below > 0)
              bottomText = t("map.ramo.edge.below", { values: { amount: amountAt("below") } });
            return { top: topText, bottom: bottomText };
          }}
          onBand={(edge, view) => {
            if (
              (edge === "top" && view.selected === "above") ||
              (edge === "bottom" && view.selected === "below")
            ) {
              if (model.selectedKey) chartRef.current?.scrollTo(model.selectedKey);
              return;
            }
            const wanted = edge === "top" ? "above" : "below";
            const keys = [...view.where.entries()]
              .filter(([, place]) => place === wanted)
              .map(([key]) => key);
            const next = edge === "top" ? keys.at(-1) : keys[0];
            if (next) chartRef.current?.scrollTo(next);
          }}
          onToggle={toggle}
          onPick={pick}
          onOpenNote={openNote}
          onOpenTopic={openTopic}
          onView={(view) => setWhere(view.where)}
          // Esc at the first level goes back to the tree; the selected note stays the Map's. In the
          // full window it is the layer's to close instead, never a navigation.
          {...(full.open ? {} : { onEscape: showTree })}
          busy={busy}
          busyLabel={t("map.ramo.busy")}
          error={
            pickFailed
              ? {
                  text: t("map.ramo.states.pickFailed"),
                  retryLabel: t("ui.retry"),
                  onRetry: hood.retry
                }
              : pages.failed.size > 0
                ? {
                    // A topic's page that failed to load says so; "carregar" stays (round 4 item 8).
                    text: t("map.ramo.states.loadFailed"),
                    retryLabel: t("ui.retry"),
                    onRetry: () => pages.load([...pages.failed][0]!)
                  }
                : null
          }
          onLoad={pages.load}
        />
      </div>
    ) : null;

  const table = model ? <RamoTable t={t} model={model} onPick={pick} /> : null;

  const [root, setRoot] = useState<HTMLElement | null>(null);
  // The table scrolls inside the card; with the full-window button the header leaves room for it.
  const cardScroll = display === "table" ? "@3xl:overflow-y-auto" : "";
  const cardCorner = full.corner ? "[&_header]:pr-10" : "";
  // The readout beside the chart only when it has something to say: no lone divider (round 3 item 8).
  const hasAside = state.status === "ready" || state.status === "loading";
  const style = {
    // At 960 the side panel keeps 288 px so the branch keeps its phrases (round 2 item 8).
    "--map-inspector-w": `${viewportWidth < 1180 ? 288 : columnWidth("mapInspector", viewportWidth)}px`
  } as CSSProperties;

  return (
    <section
      ref={setRoot}
      data-surface={frame?.surface ?? surfaceId}
      data-state={panelState}
      aria-label={t("map.lens.branch")}
      // Bounded by its host (round 3b): the sheet and the readout scroll inside, the page never.
      className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-4"
      style={style}
    >
      {/* The toggle row stays in every state, so the card never moves (round 3 item 8). */}
      <HeaderSlot from={root}>
        <ToggleGroup
          label={t("map.display.label")}
          value={display}
          disabled={state.status !== "ready"}
          onValueChange={(value) => setDisplay(value as "chart" | "table")}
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
      {/* One row as tall as the host: the card hugs its drawing (sized to fit), the readout fills
          the row and scrolls its lists under its heading. Stacked (a narrow host), the two scroll
          together inside the lens. */}
      <FullWindow
        t={t}
        {...full.layer}
        fallbackFocus={props.fallback}
        title={headline || t("map.lens.branch")}
        className="@container"
      >
        <div className="@container flex min-h-0 min-w-0 flex-1 flex-col" style={style}>
          <div
            ref={hostRef}
            className={`relative grid min-h-0 min-w-0 flex-1 gap-6 overflow-y-auto @3xl:grid-rows-[minmax(0,1fr)] @3xl:overflow-visible ${hasAside ? "@3xl:grid-cols-[minmax(0,1fr)_var(--map-inspector-w)]" : ""}`}
            data-ramo-host=""
          >
            <div
              // The Árvore's card, class for class (one sheet for both lenses, round 3b): its ground is the
              // page's, so the drawing's halos, fades, plates and strips are drawn in the page's colour.
              className={`min-w-0 rounded-lg border border-border bg-surface p-5 relative @3xl:max-h-full @3xl:self-start ${cardScroll} ${cardCorner}`}
            >
              {full.corner ? (
                <div className={fullWindowCorner}>
                  <FullWindowButton t={t} {...full.button} />
                </div>
              ) : null}
              <div ref={widthRef} className="min-w-0 [&_h2]:[text-wrap:balance]">
                <ChartFrame
                  t={t}
                  label={t("map.lens.branch")}
                  kicker={state.status === "loading" ? "" : kicker}
                  headline={state.status === "ready" ? headline : ""}
                  {...(state.status === "ready" && standfirst ? { standfirst } : {})}
                  state={state}
                  chart={chart}
                  table={table}
                  twin="table"
                  view={display}
                  onViewChange={setDisplay}
                  switchLink={false}
                  howToRead={
                    keyItems.length === 0 ? undefined : keyFolds ? (
                      <KeyFirstLine
                        label={t("viz.howToRead.label")}
                        items={keyShown}
                        shown={keyFirst}
                        open={keyOpen}
                        onOpenChange={setKeyOpen}
                        moreText={t("map.ramo.key.more", {
                          values: { count: formatCount(t.locale, keyItems.length - keyFirst) }
                        })}
                        moreLabel={t("map.ramo.key.moreLabel", {
                          values: { count: formatCount(t.locale, keyItems.length - keyFirst) }
                        })}
                        lessText={t("map.ramo.key.less")}
                      />
                    ) : (
                      <HowToRead label={t("viz.howToRead.label")} items={keyShown} />
                    )
                  }
                  {...(truncation ? { truncation } : {})}
                  skeleton={<RamoSkeleton />}
                  className="gap-3"
                  announcement={announcement}
                />
              </div>
            </div>
            {hasAside ? (
              <aside
                aria-label={t("map.ramo.readout.label")}
                className="flex min-h-0 min-w-0 flex-col gap-6 border-t border-border pt-5 @3xl:border-t-0 @3xl:border-l @3xl:pt-0 @3xl:pl-5"
              >
                {state.status === "ready" && model && topics ? (
                  <RamoReadout
                    t={t}
                    model={model}
                    topics={topics}
                    where={where}
                    untitled={untitled}
                    onOpenNote={openNote}
                    onPick={pick}
                    onOpenRow={toggle}
                    onCenter={centre}
                    onShow={(key) => chartRef.current?.scrollTo(key)}
                    showsChart={display === "chart"}
                  />
                ) : state.status === "loading" ? (
                  <div className="grid content-start gap-3" aria-hidden="true">
                    <Skeleton className="h-6 w-2/3" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="mt-4 h-48 w-full rounded-lg" />
                  </div>
                ) : null}
              </aside>
            ) : null}
          </div>
        </div>
      </FullWindow>
    </section>
  );
}

function RamoSkeleton() {
  const rows = [
    [0, 50],
    [1, 60],
    [2, 72],
    [2, 64],
    [1, 55],
    [0, 48],
    [1, 70],
    [1, 52],
    [0, 44]
  ] as const;
  return (
    <div className="grid gap-2.5" aria-hidden="true">
      {rows.map(([level, share], index) => (
        <Skeleton
          key={index}
          className="h-4"
          style={{ marginLeft: `${level * 16 + 4}%`, width: `${share - level * 8}%` }}
        />
      ))}
    </div>
  );
}

/** The titles of the readout's groups, in the headline's words ("com notas listadas"). */
const readoutGroupTitle = {
  listed: "map.ramo.readout.listed",
  collapsed: "map.ramo.readout.collapsed",
  unlisted: "map.ramo.readout.unlisted"
} as const;

/** How many of the branch's listed notes the readout offers to start with, before a pick. */
const ramoStartNotes = 3;

/** The readout beside the chart: the selected note, the connections in the branch and outside. */
function RamoReadout({
  t,
  model,
  topics,
  where,
  untitled,
  onOpenNote,
  onPick,
  onOpenRow,
  onCenter,
  onShow,
  showsChart
}: {
  t: Translator;
  model: RamoModel;
  topics: ReadonlyMap<string, RamoTopic>;
  where: ReadonlyMap<string, "in" | "above" | "below">;
  untitled: string;
  onOpenNote: (noteId: string) => void;
  onPick: (noteId: string) => void;
  /** Opens a closed topic of the outline, as its chevron does. */
  onOpenRow: (topicId: string) => void;
  onCenter: ((noteId: string) => void) | undefined;
  onShow: (key: string) => void;
  showsChart: boolean;
}) {
  const selected = model.selected;
  if (!selected) {
    // One obvious next action (T233 V2 round 3): the first notes the branch lists, each a button
    // that picks it as a click on its row does, then one line for the rest.
    // A branch whose open topics list no note yet offers its largest closed topics instead, each
    // opening as a click on its chevron does.
    const notes = model.flat.filter((row) => row.kind === "note");
    const byTopic = notes.length === 0;
    const starts = (
      byTopic
        ? model.flat
            .filter((row) => row.kind === "topic" && row.expandable && !row.open)
            .sort((a, b) => b.count - a.count)
        : notes
    ).slice(0, ramoStartNotes);
    return (
      <Readout
        label={t("map.ramo.readout.label")}
        kicker={t("map.ramo.readout.selected")}
        title={t("map.ramo.readout.pickTitle")}
        lines={[t("map.ramo.readout.pickBody")]}
      >
        {starts.length > 0 ? (
          <ReadoutSection
            title={t(byTopic ? "map.ramo.readout.pickStartTopic" : "map.ramo.readout.pickStart")}
          >
            <ul
              className="m-0 grid min-w-0 list-none gap-1 p-0"
              data-ramo-starts={byTopic ? "topics" : "notes"}
            >
              {starts.map((row) => (
                <li key={row.key} className="min-w-0">
                  {/* A title wraps whole, so the row is the readout's own button, not the kit's
                      fixed-height one; its edge says it acts. */}
                  <button
                    type="button"
                    className={
                      "flex w-full min-w-0 items-start gap-2 rounded-md border border-border-strong px-3 py-2 " +
                      "text-left text-sm text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
                    }
                    onClick={() => (byTopic ? onOpenRow(row.id) : onPick(row.id))}
                  >
                    <span className="min-w-0 flex-1 [overflow-wrap:break-word]">{row.title}</span>
                    {byTopic ? (
                      <span className="shrink-0 text-xs leading-5 text-secondary-foreground">
                        {countPhrase(t, "notes", row.count)}
                      </span>
                    ) : null}
                    <ChevronRight
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-secondary-foreground"
                    />
                  </button>
                </li>
              ))}
            </ul>
            <p className="m-0 mt-2 text-xs text-secondary-foreground">
              {t(byTopic ? "map.ramo.readout.pickHintTopic" : "map.ramo.readout.pickHint")}
            </p>
          </ReadoutSection>
        ) : null}
      </Readout>
    );
  }
  // The list says the headline's split in its words (T233 V2 round 2: "9 com notas listadas, 2 com
  // notas em tópicos recolhidos e 3 fora deste ramo" stood over one list "Conexões neste ramo · 11").
  const groups = ramoReadoutGroups(model);
  return (
    <Readout
      // The heading, the title, the path and the actions stay put; the lists scroll under them.
      className="flex min-h-0 flex-1 flex-col"
      label={t("map.ramo.readout.label")}
      kicker={t("map.ramo.readout.selected")}
      title={selected.title}
      path={placeNames(topics, selected.place, untitled)}
      actions={
        // One block that wraps whole, left-aligned: the link drops under the button at its left
        // edge, its words where the button's start (both keep 12 px of padding; round 4 item 5).
        <div
          className="flex w-full min-w-0 flex-wrap items-center justify-start gap-x-2 gap-y-2"
          data-ramo-actions=""
        >
          <Button type="button" onClick={() => onOpenNote(selected.id)}>
            {t("map.ramo.readout.open")}
            <CornerDownLeft aria-hidden="true" />
          </Button>
          {onCenter ? (
            <Button type="button" variant="link" onClick={() => onCenter(selected.id)}>
              {t("map.ramo.readout.center")}
            </Button>
          ) : null}
        </div>
      }
    >
      <ReadoutScroll label={t("map.ramo.readout.lists")}>
        {groups.length === 0 ? (
          <ReadoutSection title={t("map.ramo.readout.inBranch")} count={formatCount(t.locale, 0)}>
            <p className="m-0 text-sm text-secondary-foreground">{t("map.ramo.readout.none")}</p>
          </ReadoutSection>
        ) : null}
        {groups.map((group) => (
          <ReadoutSection
            key={group.id}
            title={t(readoutGroupTitle[group.id])}
            count={formatCount(t.locale, group.count)}
          >
            <ul
              className="m-0 grid min-w-0 list-none gap-0.5 p-0"
              data-ramo-connections=""
              data-ramo-group={group.id}
            >
              {group.rows.map((row) => (
                <ConnectionRow
                  key={row.key}
                  t={t}
                  row={row}
                  where={showsChart ? (where.get(row.key) ?? "in") : "in"}
                  onShow={showsChart ? () => onShow(row.key) : undefined}
                />
              ))}
            </ul>
          </ReadoutSection>
        ))}
        {model.outside.length > 0 ? (
          <ReadoutSection
            title={t("map.ramo.readout.outside")}
            count={formatCount(t.locale, model.outside.length)}
          >
            <ul className="m-0 grid min-w-0 list-none gap-0.5 p-0" data-ramo-outside="">
              {model.outside.map(({ neighbour, placeTitle }) => (
                <li key={neighbour.id} className="min-w-0">
                  <button
                    type="button"
                    className="group flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
                    onClick={() => onOpenNote(neighbour.id)}
                  >
                    <KindIcon kind={neighbour.kind} />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-sm text-foreground [overflow-wrap:break-word] group-hover:underline">
                        {neighbour.title}
                      </span>
                      <span className="text-xs">
                        <Parts
                          parts={[
                            <span
                              key="phrase"
                              className="font-semibold"
                              style={{ color: kindScale(neighbour.kind).color }}
                            >
                              {relationPhrase(t, neighbour.kind, neighbour.direction)}
                            </span>,
                            neighbour.suggested ? (
                              <span key="suggested" className="text-muted-foreground">
                                {t("map.ramo.suggested")}
                              </span>
                            ) : null,
                            <span key="place" className="text-secondary-foreground">
                              {placeTitle
                                ? t("map.ramo.readout.place", { values: { place: placeTitle } })
                                : t("map.ramo.readout.noPlace")}
                              <span aria-hidden="true" className="ml-1 inline-block align-middle">
                                <SwatchOtherBranch />
                              </span>
                            </span>
                          ]}
                        />
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </ReadoutSection>
        ) : null}
      </ReadoutScroll>
    </Readout>
  );
}

function ConnectionRow({
  t,
  row,
  where,
  onShow
}: {
  t: Translator;
  row: RamoRow;
  where: "in" | "above" | "below";
  onShow: (() => void) | undefined;
}) {
  const target = row.target!;
  const whereText =
    where === "above"
      ? t("map.ramo.readout.above")
      : where === "below"
        ? t("map.ramo.readout.below")
        : null;
  const body = (
    <>
      <KindIcon kind={target.kind} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-sm text-foreground [overflow-wrap:break-word]">{row.title}</span>
        <span className="text-xs">
          <TargetText t={t} target={target} />
        </span>
      </span>
      {whereText ? (
        <span className="ml-2 shrink-0 text-xs whitespace-nowrap text-secondary-foreground">
          {whereText}
        </span>
      ) : null}
    </>
  );
  return (
    <li className="min-w-0">
      {onShow ? (
        <button
          type="button"
          className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
          aria-label={t("map.ramo.readout.scrollTo", { values: { name: row.title } })}
          onClick={onShow}
          data-where={where}
        >
          {body}
        </button>
      ) : (
        <div className="flex w-full min-w-0 items-start gap-2 px-2 py-1">{body}</div>
      )}
    </li>
  );
}

/** "Só tabela": the drawn rows as a table, the same numbers and phrases. */
function RamoTable({
  t,
  model,
  onPick
}: {
  t: Translator;
  model: RamoModel;
  onPick: (noteId: string) => void;
}) {
  const head = "px-2 py-1.5 text-left text-xs font-semibold text-secondary-foreground";
  const levelOf = (row: RamoRow) => row.level - 1;
  // A column with no value in any row is not drawn (T233 V2 round 3): "Notas" on a leaf's branch
  // (its rows are notes), "Conexão com esta nota" before a note is picked.
  const hasNotes = model.flat.some((row) => row.kind === "topic");
  const hasConnection = model.flat.some((row) => row.selected || row.target);
  return (
    <table className="w-full border-collapse text-sm" aria-label={t("map.ramo.table.label")}>
      <thead>
        <tr className="border-b border-border-strong">
          <th scope="col" className={head}>
            {t("map.ramo.table.name")}
          </th>
          {hasNotes ? (
            <th scope="col" className={`${head} text-right`}>
              {t("map.ramo.table.notes")}
            </th>
          ) : null}
          {hasConnection ? (
            <th scope="col" className={head}>
              {t("map.ramo.table.connection")}
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {model.flat.map((row) => {
          const name = row.kind === "topic" || row.kind === "note" ? row.title : restText(t, row);
          return (
            <tr
              key={row.key}
              className={`border-b border-border last:border-b-0 ${row.selected ? "bg-surface-selected [box-shadow:inset_3px_0_0_var(--accent)]" : ""}`}
              {...(row.selected ? { "aria-current": "true" as const } : {})}
            >
              <th
                scope="row"
                className={`py-1 pr-2 text-left font-normal ${row.kind === "topic" ? "text-foreground" : "text-secondary-foreground"}`}
                style={{ paddingLeft: 8 + 16 * levelOf(row) }}
              >
                {row.kind === "note" ? (
                  <button
                    type="button"
                    className="rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                    onClick={() => onPick(row.id)}
                  >
                    {row.title}
                  </button>
                ) : (
                  name
                )}
              </th>
              {hasNotes ? (
                <td className="px-2 py-1 text-right tabular-nums text-secondary-foreground">
                  {row.kind === "topic" ? formatCount(t.locale, row.count) : ""}
                </td>
              ) : null}
              {hasConnection ? <RamoTableConnection t={t} row={row} /> : null}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** The table's "Conexão com esta nota" cell: "esta nota", or the kind's glyph and its words. */
function RamoTableConnection({ t, row }: { t: Translator; row: RamoRow }) {
  return (
    <td className="px-2 py-1 text-xs">
      {row.selected ? (
        <span className="font-semibold text-accent">{t("map.ramo.thisNote")}</span>
      ) : row.target ? (
        // The kind's glyph beside its words, as the readout shows it (round 4 item 9).
        <span className="flex min-w-0 items-start gap-1.5" data-ramo-table-kind="">
          <KindIcon kind={row.target.kind} />
          <span className="min-w-0 flex-1">
            <TargetText t={t} target={row.target} />
          </span>
        </span>
      ) : null}
    </td>
  );
}
