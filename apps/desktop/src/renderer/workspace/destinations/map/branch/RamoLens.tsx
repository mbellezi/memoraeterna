import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, CornerDownLeft, LayoutPanelLeft, Table2 } from "lucide-react";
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
  HowToRead,
  kind as kindScale,
  pluralize,
  Readout,
  ReadoutSection,
  SwatchOtherBranch,
  tableMeasure,
  useVizMeasure,
  wrapText,
  type ChartState,
  type HowToReadItem,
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
import { useChartTop } from "../shape/ShapeView";
import { MixedGlyph, RamoChart, type RamoChartHandle, type RamoCrumb } from "./RamoChart";
import { layoutRamo, type RamoLayout, type RamoLayoutRow } from "./ramo-layout";
import {
  buildRamoModel,
  columnHead,
  defaultOpen,
  drawnRootOf,
  mixBreakdown,
  mixWords,
  phraseRuns,
  plainPhrase,
  ramoHeadline,
  ramoKicker,
  ramoMinListed,
  ramoPhrase,
  restText,
  suggestionWords,
  type PhraseRun,
  type RamoModel,
  type RamoRow,
  type RamoSelected,
  type RamoTarget,
  type RamoTopic
} from "./ramo-model";
import { useRamoRefresh, useRamoTree, useTopicPages } from "./ramo-reads";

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
 * The bottom of the lens's host, in the same frame as `useChartTop` (the nearest scrolling
 * ancestor's content, or the page): the lens is bounded by its host, never by the window alone
 * (round 3b). Null before the first measure and where nothing is laid out (a DOM test).
 */
function useHostBottom(): [number | null, (node: HTMLDivElement | null) => void] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [bottom, setBottom] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!node) return undefined;
    // From the host's parent, as `useChartTop` searches from the chart's: the host's own scroll
    // (a narrow host scrolls) never moves its bottom edge (round 4 item 8).
    let scroller: HTMLElement | null = node.parentElement;
    while (scroller && scroller !== document.body) {
      const overflow = getComputedStyle(scroller).overflowY;
      if (overflow === "auto" || overflow === "scroll") break;
      scroller = scroller.parentElement;
    }
    const read = () => {
      const rect = node.getBoundingClientRect();
      if (rect.height <= 0) return;
      const scrolled =
        scroller && scroller !== document.body ? scroller.scrollTop : (window.scrollY ?? 0);
      const next = Math.floor(rect.bottom + scrolled);
      setBottom((before) => (before === next ? before : next));
    };
    read();
    window.addEventListener("resize", read);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(node);
    return () => {
      window.removeEventListener("resize", read);
      observer?.disconnect();
    };
  }, [node]);
  return [bottom, setNode];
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

/** The key's marks, as the chart draws them. */
/** Open and collapsed, one key item (round 4 item 3): the two chevrons 4 px apart. */
function KeyChevrons() {
  return (
    <span className="inline-flex items-center gap-1">
      <KeyChevron open />
      <KeyChevron open={false} />
    </span>
  );
}
function KeyChevron({ open }: { open: boolean }) {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" className="block">
      <rect
        x={0.5}
        y={0.5}
        width={15}
        height={15}
        rx={4}
        style={{ fill: "var(--surface-canvas)", stroke: "var(--border-strong)", strokeWidth: 1 }}
      />
      <path
        d={open ? "M4 6l4 4 4-4" : "M6 4l4 4-4 4"}
        style={{
          fill: "none",
          stroke: "var(--text-primary)",
          strokeWidth: 1.5,
          strokeLinecap: "round",
          strokeLinejoin: "round"
        }}
      />
    </svg>
  );
}
function KeyDirect() {
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" className="block">
      <rect
        x={0.5}
        y={0.5}
        width={13}
        height={13}
        rx={3}
        style={{
          fill: "none",
          stroke: "var(--border-strong)",
          strokeWidth: 1,
          strokeDasharray: "2 2"
        }}
      />
    </svg>
  );
}
function KeyPath() {
  return (
    <svg width={14} height={10} viewBox="0 0 14 10" className="block">
      <path d="M0 5h14" style={{ stroke: "var(--accent)", strokeWidth: 2 }} />
    </svg>
  );
}
/** A connection: its line and the dot where it arrives; dashed and hollow for a suggestion. */
function KeyLine({ dashed = false }: { dashed?: boolean }) {
  return (
    <svg width={18} height={10} viewBox="0 0 18 10" className="block">
      <path
        d="M1 5H12"
        style={{
          stroke: "var(--text-secondary)",
          strokeWidth: 1.75,
          strokeDasharray: dashed ? "4 3" : "none"
        }}
      />
      {dashed ? (
        <circle
          cx={14.5}
          cy={5}
          r={2.25}
          style={{
            fill: "var(--surface-canvas)",
            stroke: "var(--text-secondary)",
            strokeWidth: 1.25
          }}
        />
      ) : (
        <circle cx={14.5} cy={5} r={2.5} style={{ fill: "var(--text-secondary)" }} />
      )}
    </svg>
  );
}
/** A merged trunk's count: a neutral kind glyph (its colour is the kind's in the chart). */
function KeyMerged() {
  return (
    <span className="inline-flex items-center text-secondary-foreground">
      <StanceGlyph stance="related" size={12} />
    </span>
  );
}
/** A lane of mixed kinds: the neutral double hairline and the "mixed" glyph its count carries. */
function KeyMixed() {
  return (
    <svg width={28} height={12} viewBox="0 0 28 12" className="block">
      <path d="M1 6H13" style={{ stroke: "var(--text-secondary)", strokeWidth: 4 }} />
      <path d="M1 6H13" style={{ stroke: "var(--surface-canvas)", strokeWidth: 2 }} />
      <MixedGlyph x={16} y={0} />
    </svg>
  );
}

/**
 * "Como ler" for the drawn branch (round 3 item 1): the marks the picture uses, each said once, in
 * this order: open, collapsed, direct notes, the path, a connection and its suggested form, "×N"
 * (only with a merged lane of one kind), the mixed lane (only when one is drawn).
 */
function ramoKeyItems(t: Translator, layout: RamoLayout): HowToReadItem[] {
  const keyItems: HowToReadItem[] = [];
  keyItems.push({ id: "chevrons", mark: <KeyChevrons />, text: t("map.ramo.key.openCollapsed") });
  if (layout.rows.some((entry) => entry.box))
    keyItems.push({ id: "direct", mark: <KeyDirect />, text: t("map.ramo.key.direct") });
  if (layout.segments.some((segment) => segment.path))
    keyItems.push({ id: "path", mark: <KeyPath />, text: t("map.ramo.key.path") });
  if (layout.arcs.length > 0)
    keyItems.push({ id: "connection", mark: <KeyLine />, text: t("map.ramo.key.connection") });
  const suggested =
    layout.arcs.some((arc) => arc.dashed || arc.endDashed || arc.ticksDashed.some(Boolean)) ||
    layout.rows.some((entry) => entry.phrase?.dashed);
  if (suggested)
    keyItems.push({ id: "suggested", mark: <KeyLine dashed />, text: t("map.ramo.key.suggested") });
  if (layout.arcs.some((arc) => arc.count && arc.kind !== "mixed"))
    keyItems.push({ id: "merged", mark: <KeyMerged />, text: t("map.ramo.key.merged") });
  if (layout.arcs.some((arc) => arc.kind === "mixed"))
    keyItems.push({ id: "mixed", mark: <KeyMixed />, text: t("map.ramo.key.mixed") });
  return keyItems;
}

/** The key's marks' widths (their SVGs), for the line rule. */
const keyMarkWidth: Readonly<Record<string, number>> = {
  chevrons: 36,
  direct: 14,
  path: 14,
  connection: 18,
  suggested: 18,
  merged: 12,
  mixed: 28
};

/**
 * The key's lines in a frame `width` wide, as the page wraps them (round 4 item 3): "Como ler",
 * then the items, each 16 px of separator room, its mark, 6 px and its words (the committed
 * metrics, 4 % margin). A key that wraps never ends in a lone item: the last line takes one more
 * from the line before. Returns the item ids per line.
 */
export function ramoKeyLines(
  t: Translator,
  items: readonly { id: string; text: string }[],
  width: number,
  label = true
): string[][] {
  const font = { family: "ui", size: 12, weight: 400 } as const;
  const room = Math.max(
    1,
    width - (label ? tableMeasure(t("viz.howToRead.label"), { ...font, weight: 650 }) + 12 : 0)
  );
  const lines: string[][] = [[]];
  let x = -16;
  for (const item of items) {
    const w = 16 + (keyMarkWidth[item.id] ?? 16) + 6 + tableMeasure(item.text, font) * 1.04;
    if (x + w > room && lines.at(-1)!.length > 0) {
      lines.push([]);
      x = -16;
    }
    lines.at(-1)!.push(item.id);
    x += w;
  }
  if (lines.length > 1 && lines.at(-1)!.length === 1 && lines.at(-2)!.length > 2)
    lines.at(-1)!.unshift(lines.at(-2)!.pop()!);
  return lines;
}

/**
 * Under 1200 px of window the key is a one-line disclosure, "Como ler ▸": closed at first, it
 * opens in place, and its state is not kept (round 3 item 1).
 */
function KeyDisclosure({
  label,
  items,
  open,
  onOpenChange
}: {
  label: string;
  items: readonly HowToReadItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="grid min-w-0 gap-1" data-ramo-key-disclosure={open ? "open" : "closed"}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className="inline-flex min-h-6 w-fit items-center gap-1 rounded-sm text-xs font-semibold text-secondary-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {label}
        {open ? (
          <ChevronDown aria-hidden="true" className="size-3.5" />
        ) : (
          <ChevronRight aria-hidden="true" className="size-3.5" />
        )}
      </button>
      {open ? (
        <HowToRead label={label} items={items} className="[&>span:first-child]:sr-only" />
      ) : null}
    </div>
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
  // A new scope starts over: its selection, its open topics, its root.
  return <RamoScoped key={scope ? `${scope.kind}:${scope.id}` : "none"} {...props} />;
}

function RamoScoped(props: RamoLensProps) {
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
      if (topic.depth === 1 && (best === null || topic.items > best.items)) best = topic;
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
  // A picked note's path opens when the person had opened topics by hand, once per pick (the
  // person may close a topic on the path afterwards); the default rule opens it by itself.
  const [pathOpenedFor, setPathOpenedFor] = useState<string | null>(null);
  if (selected && topics && rootId !== null && pathOpenedFor !== selected.id) {
    setPathOpenedFor(selected.id);
    if (open !== null) {
      const below = selected.place?.pathIds ?? [];
      const at = below.indexOf(drawnRootOf(topics, rootId, selected));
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
      capped: pages.capped
    });
  }, [topics, rootId, selected, dial, pages.pages, pages.capped, open, untitled, t]);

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
      if (topic && listed < Math.min(ramoMinListed, topic.directItems)) wanted.push(row.id);
    }
    const root = topics.get(model.drawnRootId);
    const rootListed = model.rows.filter((row) => row.kind === "note").length;
    if (root && rootListed < Math.min(ramoMinListed, root.directItems)) wanted.push(root.id);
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
      // The person's open topics stay open; the new note's path opens with them (below).
      setSelectedId(noteId);
      setAnnounceFor(noteId);
    },
    [selectedId, hood.load.status, retryHood]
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
  const keyItems = layout ? ramoKeyItems(t, layout) : [];
  const [keyOpen, setKeyOpen] = useState(false);
  const keyRows = layout && width ? ramoKeyLines(t, keyItems, width, !keyFolds) : [[]];
  const keyWrapped = keyRows.length;
  // Each line after the first starts at its first item (the page breaks there, never earlier).
  const keyStarts = new Set(keyRows.slice(1).map((line) => line[0]));
  const keyShown = keyItems.map((item) =>
    keyStarts.has(item.id) ? { ...item, breakBefore: true } : item
  );
  const keyLines = keyFolds ? (keyOpen ? 1 + keyWrapped : 1) : keyWrapped;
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
  const viewportHeight = layout
    ? Math.max(
        Math.min(viewportMin, layout.height),
        Math.min(
          layout.height,
          bottom - (chartTop ?? 260) - headsHeight - ramoTail(keyLines, noteLines)
        )
      )
    : viewportMin;

  const chartRef = useRef<RamoChartHandle | null>(null);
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
      : noTopics || emptyTree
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
  const standfirst =
    model?.selected && model.counts.total > 0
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
  const plural = (
    one: Parameters<Translator>[0],
    other: Parameters<Translator>[0],
    count: number
  ) => pluralize(t, { one, other }, count);

  const crumb: RamoCrumb[] = model
    ? [
        { key: "whole", text: t("map.ramo.crumb.whole"), onClick: props.onShowTree },
        ...model.crumb.map((topic, index) => ({
          key: topic.id,
          text: topic.title && topic.title.trim() !== "" ? topic.title : untitled,
          ...(index === model.crumb.length - 1
            ? { count: countPhrase(t, "notes", topic.items) }
            : {}),
          ...(index < model.crumb.length - 1 && props.onScopeChange
            ? { onClick: () => props.onScopeChange!({ kind: "topic", id: topic.id }) }
            : {})
        }))
      ]
    : [];

  const chart =
    layout && model ? (
      <div ref={chartTopRef} className="min-w-0">
        <RamoChart
          ref={chartRef}
          layout={layout}
          label={`${t("map.ramo.chart.label", { values: { root: crumb.at(-1)?.text ?? "" } })}. ${t("map.ramo.chart.help")}`}
          crumbLabel={t("map.ramo.crumb.label")}
          crumb={crumb}
          height={viewportHeight}
          selectedKey={model.selectedKey}
          rowLabel={rowLabel}
          bands={(view) => {
            let topText: ReactNode | null = null;
            if (view.selected === "above")
              topText = bandRuns(
                view.above > 0
                  ? plural(
                      "map.ramo.edge.selectedAboveOne",
                      "map.ramo.edge.selectedAboveOther",
                      view.above
                    )
                  : t("map.ramo.edge.selectedAbove")
              );
            else if (view.above > 0)
              topText = plural("map.ramo.edge.aboveOne", "map.ramo.edge.aboveOther", view.above);
            let bottomText: ReactNode | null = null;
            if (view.selected === "below")
              bottomText = bandRuns(
                view.below > 0
                  ? plural(
                      "map.ramo.edge.selectedBelowOne",
                      "map.ramo.edge.selectedBelowOther",
                      view.below
                    )
                  : t("map.ramo.edge.selectedBelow")
              );
            else if (view.below > 0)
              bottomText = plural("map.ramo.edge.belowOne", "map.ramo.edge.belowOther", view.below);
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
          onOpenNote={props.onOpenNote}
          onOpenTopic={props.onOpenTopic}
          onView={(view) => setWhere(view.where)}
          // Esc at the first level goes back to the tree; the selected note stays the Map's.
          onEscape={props.onShowTree}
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
      <div
        ref={hostRef}
        className={`relative grid min-h-0 min-w-0 flex-1 gap-6 overflow-y-auto @3xl:grid-rows-[minmax(0,1fr)] @3xl:overflow-visible ${hasAside ? "@3xl:grid-cols-[minmax(0,1fr)_var(--map-inspector-w)]" : ""}`}
        data-ramo-host=""
      >
        <div
          // The Árvore's card, class for class (one sheet for both lenses, round 3b): its ground is the
          // page's, so the drawing's halos, fades, plates and strips are drawn in the page's colour.
          className={`min-w-0 rounded-lg border border-border bg-surface-raised p-5 relative @3xl:max-h-full @3xl:self-start ${display === "table" ? "@3xl:overflow-y-auto" : ""}`}
        >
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
                  <KeyDisclosure
                    label={t("viz.howToRead.label")}
                    items={keyShown}
                    open={keyOpen}
                    onOpenChange={setKeyOpen}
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
                onOpenNote={props.onOpenNote}
                onCenter={props.onCenter}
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

/**
 * The readout's lists in their own scroll (round 3b): the native bar hidden, the sheet's 4 px thumb
 * in its place (a mark of where the list is, not a control). Focusable only while it scrolls, so a
 * keyboard reaches what lies below without a row to land on. The scroller is positioned: the rows'
 * screen-reader words (`sr-only`, absolute) then scroll with it, never past the page's end.
 */
function ReadoutScroll({ label, children }: { label: string; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const [thumb, setThumb] = useState<{ top: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return undefined;
    const read = () => {
      const { scrollTop, scrollHeight, clientHeight } = node;
      const max = scrollHeight - clientHeight;
      if (clientHeight <= 0 || max <= 1) {
        setThumb((before) => (before === null ? before : null));
        return;
      }
      const h = Math.max(32, (clientHeight * clientHeight) / scrollHeight);
      const top = Math.round((scrollTop / max) * (clientHeight - h) * 10) / 10;
      setThumb((before) => (before && before.top === top && before.h === h ? before : { top, h }));
    };
    read();
    node.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(node);
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    return () => {
      node.removeEventListener("scroll", read);
      observer?.disconnect();
    };
  }, []);
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        className="relative h-full overflow-x-hidden overflow-y-auto overscroll-contain pr-3 [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-scrollbar]:hidden"
        data-ramo-readout-scroll=""
        // Named, so a keyboard that lands on it hears what it holds (round 4 item 8).
        role="group"
        aria-label={label}
        {...(thumb ? { tabIndex: 0 } : {})}
      >
        <div className="grid min-w-0 content-start gap-4">{children}</div>
      </div>
      {thumb ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 w-1 rounded-sm bg-border-strong"
          style={{ top: thumb.top, height: thumb.h }}
          data-thumb=""
        />
      ) : null}
    </div>
  );
}

/** The readout beside the chart: the selected note, the connections in the branch and outside. */
function RamoReadout({
  t,
  model,
  topics,
  where,
  untitled,
  onOpenNote,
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
  onCenter: ((noteId: string) => void) | undefined;
  onShow: (key: string) => void;
  showsChart: boolean;
}) {
  const selected = model.selected;
  if (!selected)
    return (
      <Readout
        label={t("map.ramo.readout.label")}
        kicker={t("map.ramo.readout.selected")}
        title={t("map.ramo.readout.pickTitle")}
        lines={[t("map.ramo.readout.pickBody")]}
      />
    );
  const inBranch = model.counts.listed + model.counts.unlisted + model.counts.collapsed;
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
        <ReadoutSection
          title={t("map.ramo.readout.inBranch")}
          count={formatCount(t.locale, inBranch)}
        >
          {model.targets.length === 0 ? (
            <p className="m-0 text-sm text-secondary-foreground">{t("map.ramo.readout.none")}</p>
          ) : (
            <ul className="m-0 grid min-w-0 list-none gap-0.5 p-0" data-ramo-connections="">
              {model.targets.map((row) => (
                <ConnectionRow
                  key={row.key}
                  t={t}
                  row={row}
                  where={showsChart ? (where.get(row.key) ?? "in") : "in"}
                  onShow={showsChart ? () => onShow(row.key) : undefined}
                />
              ))}
            </ul>
          )}
        </ReadoutSection>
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
  return (
    <table className="w-full border-collapse text-sm" aria-label={t("map.ramo.table.label")}>
      <thead>
        <tr className="border-b border-border-strong">
          <th scope="col" className={head}>
            {t("map.ramo.table.name")}
          </th>
          <th scope="col" className={`${head} text-right`}>
            {t("map.ramo.table.notes")}
          </th>
          <th scope="col" className={head}>
            {t("map.ramo.table.connection")}
          </th>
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
              <td className="px-2 py-1 text-right tabular-nums text-secondary-foreground">
                {row.kind === "topic" ? formatCount(t.locale, row.count) : ""}
              </td>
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
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
