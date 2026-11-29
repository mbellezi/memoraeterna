import {
  forwardRef,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from "react";

import { StanceGlyph } from "../../../../components/ui/glyphs";
import {
  baselineOf,
  kind as kindScale,
  round1,
  SvgFocusRing,
  vizTextStyle,
  type RelationKind
} from "../../../../components/viz";
import type { RamoTargetKind } from "./ramo-model";
import { restScroll, rowBottom, snapRowClear, topFadeHeight } from "./ramo-snap";
import {
  arcMarksInView,
  ramoBandStrip,
  ramoFade,
  ramoFadeShort,
  ramoView,
  type RamoLayout,
  type RamoLayoutRow,
  type RamoLine,
  type RamoTone,
  type RamoView,
  ramoRingBox
} from "./ramo-layout";

/**
 * Ramo's drawing (F6 T216, design §5.3 and the accepted 40-topic frame): the sticky heads (the
 * crumb line, the column names and the rule), then the branch in an SVG that scrolls inside the
 * sheet, the fade bands, the stuck parents over them, the merged trunks' counts pinned in view,
 * the edge strips and a 4 px thumb (a mark of where the view is, not a control). A strip lies over
 * the rows only while it has something to say ("↑ 5 conexões acima", opaque, right-aligned under
 * "Conexões"); with nothing above, the rows start right under the heads (round 3 item 5). Every
 * position is the layout's (`layoutRamo`); the scroll only decides which parents stick, which
 * ends the strips name and where the counts stand (`ramoView`).
 *
 * The connections are drawn in two passes (round 3 item 7): every trunk first, then every tick
 * over a halo of the sheet (so a tick that crosses another lane leaves a gap in it) with a dot
 * where it meets its own lane. A suggested member's tick and end dot are dashed and hollow; a
 * trunk is dashed only when all its members are. A trunk of mixed kinds is a neutral double
 * hairline, and its count carries the neutral "mixed" glyph (round 3 item 2).
 *
 * One tab stop (`role="tree"`, design §4.3): ↑↓ the previous and next row, → opens a closed topic
 * or goes to its first child, ← closes an open topic or goes to the parent, Home and End; Enter
 * opens the note or the topic beside; Space picks the note, or opens and closes the topic; Esc goes
 * to the parent row, and from the first level back to the tree, the note kept (`onEscape`).
 */

export interface RamoCrumb {
  key: string;
  text: string;
  /** "405 notas" after the drawn root's name. */
  count?: string;
  /** "você está aqui" after the drawn root, while no note is picked. */
  here?: string;
  onClick?: () => void;
}

export interface RamoChartHandle {
  /** Scrolls a row into the viewport's readable part. */
  scrollTo: (key: string) => void;
}

export interface RamoChartProps {
  layout: RamoLayout;
  /** Each topic's hue token by id (`topicHueToken`): marks only, never text (T233 round 3c). */
  hues?: ReadonlyMap<string, string>;
  label: string;
  crumbLabel: string;
  crumb: readonly RamoCrumb[];
  /** The viewport's height (the scroll area under the heads). */
  height: number;
  selectedKey: string | null;
  /** The accessible name of a row. */
  rowLabel: (row: RamoLayoutRow) => string;
  /** The edge bands' words, from the view. */
  bands: (view: RamoView) => { top: ReactNode | null; bottom: ReactNode | null };
  onBand: (edge: "top" | "bottom", view: RamoView) => void;
  onToggle: (topicId: string) => void;
  onPick: (noteId: string) => void;
  onOpenNote: (noteId: string) => void;
  onOpenTopic: (topicId: string) => void;
  /** The view changed (which ends are out of view), for the readout's ↑ / ↓. */
  onView?: (view: RamoView) => void;
  onFocusRow?: (key: string) => void;
  /** Esc on a row of the first level: back to the tree (the selected note stays the Map's). */
  onEscape?: () => void;
  /** A re-read is under way: the picture stays, with a quiet mark (round 2 item C). */
  busy?: boolean;
  busyLabel?: string;
  /** A read failed while the picture stays (round 3 item B): its words and a retry, on the crumb line. */
  error?: { text: string; retryLabel: string; onRetry: () => void } | null;
  /** "carregar" on a "+k" row the page cap left unread (round 3 D). */
  onLoad?: (topicId: string) => void;
}

export { ramoBandStrip };

const toneToken: Readonly<Record<Exclude<RamoTone, "kind">, string>> = {
  primary: "--text-primary",
  secondary: "--text-secondary",
  tertiary: "--text-tertiary",
  accent: "--accent"
};

/**
 * A kind's hue; a mixed trunk is neutral, `--text-secondary`: a step lighter (dark) or darker
 * (light) than "relacionada"'s `--stance-related`, so the two differ by value as well as by form
 * (the mixed one is a double hairline, round 4 item 4).
 */
const kindColour = (kind: RamoTargetKind) =>
  kind === "mixed" ? "var(--text-secondary)" : kindScale(kind).color;

/** The neutral "mixed" glyph (12 px): a hollow diamond with a centre dot, for a mixed trunk's count. */
export function MixedGlyph({ x = 0, y = 0 }: { x?: number; y?: number }) {
  return (
    <g
      aria-hidden="true"
      transform={`translate(${round1(x)} ${round1(y)})`}
      data-mark="mixed-glyph"
    >
      <path
        d="M6 1.25L10.75 6L6 10.75L1.25 6Z"
        style={{
          fill: "none",
          stroke: "var(--text-secondary)",
          strokeWidth: 1.25,
          strokeLinejoin: "round"
        }}
      />
      <circle cx={6} cy={6} r={1.25} style={{ fill: "var(--text-secondary)" }} />
    </g>
  );
}

function TextLine({ line, kind }: { line: RamoLine; kind?: RamoTargetKind }) {
  const font = line.runs[0]?.font;
  if (!font) return null;
  return (
    <text
      x={round1(line.x)}
      y={round1(baselineOf(line.top, line.lh, font))}
      textAnchor={line.anchor}
      data-w={round1(line.width)}
      xmlSpace="preserve"
    >
      {line.runs.map((run, index) => (
        <tspan
          key={index}
          style={{
            ...vizTextStyle(run.font),
            fill:
              run.tone === "kind"
                ? kind
                  ? kindColour(kind)
                  : "var(--text-secondary)"
                : `var(${toneToken[run.tone]})`
          }}
        >
          {run.text}
        </tspan>
      ))}
    </text>
  );
}

function Chevron({
  x,
  cy,
  open,
  hue = null
}: {
  x: number;
  cy: number;
  open: boolean;
  /** The topic's hue token: the plate's ground is its area tint (option B), never the words. */
  hue?: string | null;
}) {
  return (
    <g aria-hidden="true" data-mark={open ? "open" : "collapsed"}>
      <rect
        x={x + 1}
        y={round1(cy - 8)}
        width={16}
        height={16}
        rx={4}
        className="[stroke:var(--border-strong)] group-hover:[stroke:var(--text-secondary)]"
        style={{
          fill: hue ? `var(${hue})` : "var(--surface-canvas)",
          strokeWidth: 1
        }}
        {...(hue ? { "data-topic-hue": hue } : {})}
      />
      <path
        d={open ? `M${x + 5} ${round1(cy - 2)}l4 4 4-4` : `M${x + 7} ${round1(cy - 4)}l4 4-4 4`}
        style={{
          fill: "none",
          stroke: "var(--text-primary)",
          strokeWidth: 1.5,
          strokeLinecap: "round",
          strokeLinejoin: "round"
        }}
      />
    </g>
  );
}

function DirectBox({ x, cy }: { x: number; cy: number }) {
  return (
    <rect
      aria-hidden="true"
      data-mark="direct"
      x={x + 1.5}
      y={round1(cy - 6.5)}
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
  );
}

function KindGlyph({ kind, x, y }: { kind: RelationKind; x: number; y: number }) {
  return (
    <g
      aria-hidden="true"
      transform={`translate(${round1(x)} ${round1(y)})`}
      style={{ color: kindScale(kind).color }}
      data-mark="kind-glyph"
    >
      <StanceGlyph stance={kind} size={12} />
    </g>
  );
}

/** A row's own marks and words (no hit area): the band, the elbow's end, the text and the phrase. */
function RowMarks({
  entry,
  arcX,
  reached,
  hue = null
}: {
  entry: RamoLayoutRow;
  arcX: number;
  /** A topic row's hue token: its plate's edge, or its dot (T233 round 3c). */
  hue?: string | null;
  /** Its connection reaches it in this view: a row not in view gets no end dot (round 4b). */
  reached: boolean;
}) {
  const { row, phrase } = entry;
  return (
    <>
      {entry.band ? (
        <g aria-hidden="true" data-mark="selected">
          <rect
            x={round1(entry.band.x)}
            y={round1(entry.band.y)}
            width={round1(entry.band.w)}
            height={round1(entry.band.h)}
            rx={4}
            style={{ fill: "var(--surface-selected)" }}
          />
          <rect
            x={round1(entry.band.x)}
            y={round1(entry.band.y)}
            width={3}
            height={round1(entry.band.h)}
            style={{ fill: "var(--accent)" }}
          />
        </g>
      ) : null}
      {entry.chevron ? (
        row.expandable || row.open ? (
          <Chevron x={entry.chevron.x} cy={entry.chevron.cy} open={entry.chevron.open} hue={hue} />
        ) : hue ? (
          // Option B: the leaf topic's tinted tile with its ink dot (a topic is an AREA).
          <g aria-hidden="true" data-topic-hue={hue}>
            <rect
              x={entry.chevron.x + 3.5}
              y={round1(entry.chevron.cy - 5.5)}
              width={11}
              height={11}
              rx={2.5}
              style={{ fill: `var(${hue})`, stroke: "var(--border-strong)", strokeWidth: 1 }}
            />
            <circle
              data-contrast-mark="topic-ink"
              cx={entry.chevron.x + 9}
              cy={round1(entry.chevron.cy)}
              r={2.5}
              style={{ fill: `var(${hue}-ink)` }}
            />
          </g>
        ) : (
          <circle
            aria-hidden="true"
            cx={entry.chevron.x + 9}
            cy={round1(entry.chevron.cy)}
            r={2.5}
            style={{ fill: "var(--border-strong)" }}
          />
        )
      ) : null}
      {entry.box ? <DirectBox x={entry.box.x} cy={entry.box.cy} /> : null}
      {entry.dot ? (
        <circle
          aria-hidden="true"
          cx={round1(entry.dot.cx)}
          cy={round1(entry.dot.cy)}
          r={entry.dot.r}
          style={{ fill: row.selected ? "var(--accent)" : "var(--text-secondary)" }}
        />
      ) : null}
      {entry.cut ? <title>{row.title}</title> : null}
      {entry.lines.map((line, index) => (
        <TextLine key={index} line={line} />
      ))}
      {entry.tag ? <TextLine line={entry.tag} /> : null}
      {phrase ? (
        <g data-phrase={phrase.kind} {...(phrase.dashed ? { "data-suggested": "" } : {})}>
          {phrase.leader ? (
            <line
              aria-hidden="true"
              data-mark="leader"
              data-contrast-mark="phrase leader"
              x1={phrase.leader.x1}
              y1={phrase.leader.y}
              x2={phrase.leader.x2}
              y2={phrase.leader.y}
              style={{
                // The chart's own line token: a mark judged at 3:1 on the sheet and the selected band (D21's
                // 2:1 exception is the dial's 13-40 leaders alone).
                stroke: "var(--border-strong)",
                strokeWidth: 1,
                strokeDasharray: "1 4",
                strokeLinecap: "round"
              }}
            />
          ) : null}
          {phrase.glyph && phrase.kind !== "mixed" ? (
            <KindGlyph kind={phrase.kind} x={phrase.glyph.x} y={phrase.glyph.y} />
          ) : null}
          {phrase.mix ? (
            <g data-mark="mix">
              {phrase.mix.items.map((item) => (
                <g key={item.kind}>
                  <KindGlyph kind={item.kind} x={item.gx} y={round1(phrase.mix!.top + 2)} />
                  <text
                    x={item.tx}
                    y={round1(baselineOf(phrase.mix!.top, 16, mixFont))}
                    style={{ ...vizTextStyle(mixFont), fill: kindScale(item.kind).color }}
                  >
                    {item.text}
                  </text>
                </g>
              ))}
              {phrase.mix.dots.map((x) => (
                <text
                  key={x}
                  x={x}
                  y={round1(baselineOf(phrase.mix!.top, 16, mixFont))}
                  textAnchor="middle"
                  style={{ ...vizTextStyle(mixFont), fill: "var(--text-tertiary)" }}
                >
                  ·
                </text>
              ))}
            </g>
          ) : null}
          {phrase.lead.map((line, index) => (
            <TextLine key={index} line={line} kind={phrase.kind} />
          ))}
          <TextLine line={phrase.line} kind={phrase.kind} />
          {phrase.suggested ? <TextLine line={phrase.suggested} /> : null}
          {/* The tie to the gutter: only while the connection reaches the row (round 4b). */}
          {reached ? (
            <line
              aria-hidden="true"
              x1={round1(phrase.line.x + 6)}
              y1={round1(phrase.y)}
              x2={round1(arcX - 4)}
              y2={round1(phrase.y)}
              style={{ stroke: "var(--thread)", strokeWidth: 1 }}
            />
          ) : null}
          {/* The end dot: hollow for a suggestion; none while the row is not in view. */}
          {reached ? (
            <circle
              aria-hidden="true"
              data-mark="end"
              cx={round1(arcX)}
              cy={round1(phrase.y)}
              r={phrase.dashed ? 2.25 : 2.5}
              style={
                phrase.dashed
                  ? {
                      fill: "var(--surface-canvas)",
                      stroke: kindColour(phrase.kind),
                      strokeWidth: 1.25
                    }
                  : { fill: kindColour(phrase.kind) }
              }
            />
          ) : null}
        </g>
      ) : null}
    </>
  );
}

/** Whether the focus is the keyboard's (a page without the selector says no). */
function focusVisible(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return false;
  }
}

/** The row a key moves to from `key` (WAI-ARIA tree; design §4.3). */
export function ramoMove(
  layout: RamoLayout,
  key: string,
  pressed: string
): { move: string } | { toggle: string } | null {
  const order = layout.order;
  const at = order.indexOf(key);
  if (at < 0) return order[0] ? { move: order[0] } : null;
  const entry = layout.byKey.get(key)!;
  const row = entry.row;
  switch (pressed) {
    case "ArrowDown":
      return at + 1 < order.length ? { move: order[at + 1]! } : null;
    case "ArrowUp":
      return at > 0 ? { move: order[at - 1]! } : null;
    case "Home":
      return { move: order[0]! };
    case "End":
      return { move: order.at(-1)! };
    case "ArrowRight":
      if (row.kind === "topic" && row.expandable && !row.open) return { toggle: row.id };
      if (row.kind === "topic" && row.open) {
        const first = row.children.find((kid) => kid.kind !== "direct");
        return first ? { move: first.key } : null;
      }
      return null;
    case "ArrowLeft":
      if (row.kind === "topic" && row.open) return { toggle: row.id };
      return row.parentKey !== null ? { move: row.parentKey } : null;
    default:
      return null;
  }
}

/** How long a pick holds its row in place while the drawings its read brings land (F7 finding 7). */
export const ramoHoldMs = 2500;

export const RamoChart = forwardRef<RamoChartHandle, RamoChartProps>(
  function RamoChart(props, ref) {
    const { layout, selectedKey } = props;
    // The strips take their own room above and below the rows (T233 round 3c): a branch that scrolls
    // gives them `ramoBandStrip` each, and the rows' viewport is what is left between them.
    const scrolls = layout.height > props.height + 0.5;
    const height = scrolls ? Math.max(1, props.height - 2 * ramoBandStrip) : props.height;
    const scroller = useRef<HTMLDivElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const clipId = `ramo-readable-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const [cursor, setCursor] = useState<string | null>(null);
    const [ring, setRing] = useState(false);
    const maxScroll = Math.max(0, layout.height - height);
    const top = Math.min(scrollTop, maxScroll);
    const view = useMemo(
      () => ramoView(layout, top, height, selectedKey, true),
      [layout, top, height, selectedKey]
    );
    const onView = props.onView;
    const viewKey = `${[...view.where.entries()].map(([k, v]) => `${k}:${v}`).join(",")}|${view.selected}`;
    useLayoutEffect(() => {
      onView?.(view);
      // The readout follows which ends are in view, not every scroll pixel.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [viewKey, onView]);

    // The rows rest on whole rows (T233 round 4 item 2): a jump or a pick lands where no row is cut
    // under the "acima" strip's fade or by the bottom cover, the row itself whole in view.
    const scrollToKey = (key: string, target?: number) => {
      const node = scroller.current;
      if (!node) return;
      const next = restScroll(layout, key, height, target);
      node.scrollTop = next;
      setScrollTop(next);
    };
    useImperativeHandle(ref, () => ({ scrollTo: (key: string) => scrollToKey(key) }));

    // A picked note is brought into view when the drawing first shows it, and the rows settle on
    // whole rows again when the drawing changes under it (its neighbourhood arrives, the viewport
    // is measured) while it is in view.
    const shownFor = useRef<{ key: string; stamp: string } | null>(null);
    // A pick on a row keeps that row where the pointer left it on the screen (F7 finding 7: "não
    // deveria mudar de posição"), across the drawings its read brings (the connections, the
    // phrases, the words above the chart), until the person scrolls or the moment has passed.
    const held = useRef<{ key: string; screenY: number } | null>(null);
    const holdInPlace = (key: string) => {
      const box = scroller.current;
      const entry = layout.byKey.get(key);
      if (!box || !entry) {
        held.current = null;
        return;
      }
      const hold = { key, screenY: box.getBoundingClientRect().top + entry.y - box.scrollTop };
      held.current = hold;
      setTimeout(() => {
        if (held.current === hold) held.current = null;
      }, ramoHoldMs);
    };
    useLayoutEffect(() => {
      const hold = held.current;
      const box = scroller.current;
      const heldEntry = hold ? layout.byKey.get(hold.key) : undefined;
      if (hold && box && heldEntry) {
        const wanted = box.getBoundingClientRect().top + heldEntry.y - hold.screenY;
        const next = Math.min(Math.max(0, wanted), Math.max(0, layout.height - height));
        if (box.scrollTop !== next) box.scrollTop = next;
        setScrollTop(next);
        if (selectedKey)
          shownFor.current = { key: selectedKey, stamp: `${layout.height}|${height}` };
        return;
      }
      if (!selectedKey) return;
      const stamp = `${layout.height}|${height}`;
      const last = shownFor.current;
      if (last?.key === selectedKey && last.stamp === stamp) return;
      shownFor.current = { key: selectedKey, stamp };
      const entry = layout.byKey.get(selectedKey);
      if (!entry) return;
      const now = scroller.current?.scrollTop ?? 0;
      const inView = entry.y >= now && rowBottom(entry) <= now + height - ramoFade;
      // Scrolled away from it on purpose: a later change of the drawing leaves the scroll alone.
      if (last?.key === selectedKey && !inView) return;
      if (inView && now === 0) return;
      scrollToKey(selectedKey, inView ? now : undefined);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedKey, layout, height]);

    // The drift between each measured line and its drawn width (the screens tool reads it).
    useLayoutEffect(() => {
      const svg = svgRef.current;
      if (!svg) return;
      let drift = 0;
      for (const text of svg.querySelectorAll<SVGTextElement>("text[data-w]")) {
        const measured = Number(text.dataset.w);
        const drawn =
          typeof text.getComputedTextLength === "function" ? text.getComputedTextLength() : 0;
        if (drawn > 0) drift = Math.max(drift, drawn - measured);
      }
      svg.setAttribute("data-label-drift-px", String(round1(Math.max(0, drift))));
    }, [layout]);

    const current =
      cursor !== null && layout.byKey.has(cursor)
        ? cursor
        : selectedKey !== null && layout.byKey.has(selectedKey)
          ? selectedKey
          : (layout.order[0] ?? null);

    const focusRow = (key: string) => {
      const node = [...(svgRef.current?.querySelectorAll<SVGGElement>("[data-row]") ?? [])].find(
        (each) => each.dataset.row === key
      );
      node?.focus({ preventScroll: true });
      const entry = layout.byKey.get(key);
      const box = scroller.current;
      if (!entry || !box) return;
      // Keep the row inside the viewport's readable part: under a strip and the stuck parents,
      // above the bottom strip (each counted as if it showed).
      const cover = ramoFadeShort;
      const upper = box.scrollTop + cover + view.stuckHeight;
      const lower = box.scrollTop + height - cover;
      if (entry.y < upper) box.scrollTop = Math.max(0, entry.y - cover - view.stuckHeight - 4);
      else if (entry.y + entry.h > lower) box.scrollTop = entry.y + entry.h - height + cover + 4;
      setScrollTop(box.scrollTop || 0);
    };

    const activate = (key: string, how: "enter" | "space" | "click") => {
      const row = layout.byKey.get(key)?.row;
      if (!row) return;
      if (row.kind === "note") {
        if (how === "enter") props.onOpenNote(row.id);
        else {
          holdInPlace(key);
          props.onPick(row.id);
        }
      } else if (row.kind === "more") {
        if (row.load && how !== "enter" && props.onLoad) props.onLoad(row.id);
        else props.onOpenTopic(row.id);
      } else if (row.kind === "topic") {
        if (how === "enter") props.onOpenTopic(row.id);
        else if (row.expandable || row.open) props.onToggle(row.id);
      }
    };

    const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
      if (current === null || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate(current, event.key === "Enter" ? "enter" : "space");
        return;
      }
      if (event.key === "Escape") {
        const parentKey = layout.byKey.get(current)?.row.parentKey ?? null;
        if (parentKey !== null && layout.byKey.has(parentKey)) {
          event.preventDefault();
          setCursor(parentKey);
          setRing(true);
          focusRow(parentKey);
          props.onFocusRow?.(parentKey);
        } else if (props.onEscape) {
          event.preventDefault();
          props.onEscape();
        }
        return;
      }
      const step = ramoMove(layout, current, event.key);
      if (step === null) return;
      event.preventDefault();
      if ("toggle" in step) props.onToggle(step.toggle);
      else {
        setCursor(step.move);
        setRing(true);
        focusRow(step.move);
        props.onFocusRow?.(step.move);
      }
    };

    const aria = useMemo(() => {
      const out = new Map<string, { level: number; setsize: number; posinset: number }>();
      const visit = (rows: readonly RamoLayoutRow["row"][], level: number) => {
        const focusable = rows.filter((row) => row.kind !== "direct");
        focusable.forEach((row, index) => {
          out.set(row.key, { level, setsize: focusable.length, posinset: index + 1 });
          if (row.open) visit(row.children, level + 1);
        });
      };
      const roots = layout.rows.filter((entry) => entry.row.parentKey === null).map((e) => e.row);
      visit(roots, 1);
      return out;
    }, [layout]);

    const focused = current !== null && ring ? layout.byKey.get(current) : undefined;
    const ringBox = focused ? ramoRingBox(layout, focused, selectedKey) : null;
    const thumb =
      maxScroll > 0
        ? (() => {
            const th = Math.max(32, (height * height) / layout.height);
            return { top: (top / maxScroll) * (height - th), h: th };
          })()
        : null;
    const bands = props.bands(view);
    // A strip's own room (it never lies over a row): its words only when it has something to say.
    const strip = (edge: "top" | "bottom") => {
      const words = view.strip[edge] ? bands[edge] : null;
      return (
        <div
          className="relative min-w-0"
          style={{ height: ramoBandStrip }}
          data-band-strip={edge}
          {...(words ? {} : { "data-band-empty": "" })}
        >
          {words ? (
            <button
              type="button"
              className="absolute right-2.5 top-0 text-xs leading-5 text-secondary-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent"
              data-edge={edge}
              onClick={() => props.onBand(edge, view)}
            >
              {words}
            </button>
          ) : null}
        </div>
      );
    };

    return (
      <div className="grid min-w-0" data-ramo-chart="" style={{ width: layout.width }}>
        {/* The sticky heads: the crumb line (the root named once), the column names and the rule. */}
        <nav aria-label={props.crumbLabel} className="flex min-w-0 items-baseline gap-1.5 text-xs">
          {props.crumb.map((item, index) => (
            <span key={item.key} className="flex min-w-0 items-baseline gap-1.5">
              {index > 0 ? (
                <span aria-hidden="true" className="text-muted-foreground">
                  ›
                </span>
              ) : null}
              {item.onClick ? (
                <button
                  type="button"
                  onClick={item.onClick}
                  title={item.text}
                  className={`min-w-0 truncate rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-accent ${
                    index === props.crumb.length - 1
                      ? "font-semibold text-foreground"
                      : "text-secondary-foreground"
                  }`}
                >
                  {item.text}
                </button>
              ) : (
                <span
                  title={item.text}
                  className={`min-w-0 truncate ${
                    index === props.crumb.length - 1
                      ? "font-semibold text-foreground"
                      : "text-secondary-foreground"
                  }`}
                >
                  {item.text}
                </span>
              )}
              {item.count ? (
                <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                  {item.count}
                </span>
              ) : null}
              {item.here ? (
                // "Você está aqui": the topic the branch was opened on, before a note is picked.
                <span
                  className="shrink-0 whitespace-nowrap rounded-sm bg-accent-soft px-1.5 font-semibold text-accent"
                  data-ramo-here=""
                >
                  {item.here}
                </span>
              ) : null}
            </span>
          ))}
          {props.error ? (
            <span
              role="alert"
              className="ml-auto flex min-w-0 shrink items-baseline gap-2 text-secondary-foreground"
              data-ramo-error=""
            >
              <span className="min-w-0">{props.error.text}</span>
              <button
                type="button"
                onClick={props.error.onRetry}
                className="shrink-0 rounded-sm font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
              >
                {props.error.retryLabel}
              </button>
            </span>
          ) : props.busy ? (
            <span
              role="status"
              className="ml-auto shrink-0 text-muted-foreground"
              data-ramo-busy=""
            >
              {props.busyLabel}
            </span>
          ) : null}
        </nav>
        <svg
          aria-hidden="true"
          width={layout.width}
          height={30}
          viewBox={`0 0 ${layout.width} 30`}
          className="mt-1.5 block"
          data-contrast-drawing=""
          data-ramo-heads=""
        >
          {layout.heads.map((head) => (
            <text
              key={head.text + head.x}
              x={round1(head.x)}
              y={round1(baselineOf(4, 16, headFont))}
              textAnchor={head.anchor}
              style={{
                ...vizTextStyle(headFont),
                fill: head.hint ? "var(--accent)" : "var(--text-tertiary)"
              }}
              {...(head.hint ? { "data-ramo-hint": "" } : {})}
            >
              {head.text}
            </text>
          ))}
          <line
            x1={0}
            x2={layout.width}
            y1={29.5}
            y2={29.5}
            style={{ stroke: "var(--border-subtle)", strokeWidth: 1 }}
          />
        </svg>
        {scrolls ? strip("top") : null}
        <div
          className="relative min-w-0"
          style={{ height }}
          {...(props.busy ? { "aria-busy": true, "data-busy": "" } : {})}
        >
          <div
            ref={scroller}
            className="h-full overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            data-ramo-scroll=""
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            // The person's own scroll ends a pick's hold.
            onWheel={() => {
              held.current = null;
            }}
          >
            <svg
              ref={svgRef}
              role="tree"
              data-full-window-first=""
              aria-label={props.label}
              width={layout.width}
              height={layout.height}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              className="block select-none"
              data-contrast-drawing=""
              data-ramo=""
              data-ramo-mode={layout.mode}
              onKeyDown={onKeyDown}
              onFocus={(event) => {
                const key = (event.target as Element).closest<SVGGElement>("[data-row]")?.dataset
                  .row;
                if (key && key !== current) setCursor(key);
                setRing(focusVisible(event.target as Element));
              }}
              onBlur={(event) => {
                if (!svgRef.current?.contains(event.relatedTarget as Node | null)) setRing(false);
              }}
            >
              <g aria-hidden="true" data-elbows="">
                {layout.segments.map((segment, index) => (
                  <line
                    key={index}
                    x1={segment.x1}
                    y1={segment.y1}
                    x2={segment.x2}
                    y2={segment.y2}
                    {...(segment.path ? { "data-path": "" } : {})}
                    style={{
                      stroke: segment.path ? "var(--accent)" : "var(--border-strong)",
                      strokeWidth: segment.path ? 2 : 1
                    }}
                  />
                ))}
              </g>
              <g role="group">
                {layout.rows.map((entry) => {
                  const focusable = entry.row.kind !== "direct";
                  const info = aria.get(entry.key);
                  return (
                    <g
                      key={entry.key}
                      data-row={entry.key}
                      data-kind={entry.row.kind}
                      {...(entry.row.selected ? { "data-selected": "" } : {})}
                      {...(focusable
                        ? {
                            role: "treeitem",
                            "aria-label": props.rowLabel(entry),
                            "aria-selected": entry.row.selected,
                            ...(info
                              ? {
                                  "aria-level": info.level,
                                  "aria-setsize": info.setsize,
                                  "aria-posinset": info.posinset
                                }
                              : {}),
                            ...(entry.row.kind === "topic" &&
                            (entry.row.expandable || entry.row.open)
                              ? { "aria-expanded": entry.row.open }
                              : {}),
                            tabIndex: entry.key === current ? 0 : -1,
                            className: "group cursor-pointer outline-none",
                            onClick: () => {
                              setCursor(entry.key);
                              activate(entry.key, "click");
                            }
                          }
                        : { "aria-hidden": true })}
                    >
                      <rect
                        x={round1(entry.hit.x)}
                        y={round1(entry.hit.y)}
                        width={round1(entry.hit.w)}
                        height={round1(entry.hit.h)}
                        style={{ fill: "none", pointerEvents: "all" }}
                        data-hit=""
                      />
                      <RowMarks
                        entry={entry}
                        arcX={layout.arcX}
                        reached={view.where.get(entry.key) === "in"}
                        hue={
                          entry.row.kind === "topic"
                            ? (props.hues?.get(entry.row.id) ?? null)
                            : null
                        }
                      />
                    </g>
                  );
                })}
              </g>
              {/* Nothing of the ties is drawn under the "acima" / "abaixo" strips or the fades
                  (T233 round 4 item 1): the arcs are clipped to the readable part. */}
              <clipPath id={clipId}>
                <rect
                  x={0}
                  y={round1(top + view.readable.top)}
                  width={layout.width}
                  height={round1(Math.max(0, view.readable.bottom - view.readable.top))}
                />
              </clipPath>
              <g aria-hidden="true" data-arcs="" clipPath={`url(#${clipId})`}>
                {layout.ports ? (
                  <line
                    x1={round1(layout.wordRight + 6)}
                    y1={round1(layout.ports.y)}
                    x2={round1(layout.arcX - 3)}
                    y2={round1(layout.ports.y)}
                    style={{ stroke: "var(--accent)", strokeWidth: 1 }}
                  />
                ) : null}
                {/* Pass 1: every trunk; an end that is not in view gets no run (round 4b). */}
                {layout.arcs.map((arc) => {
                  const marks = arcMarksInView(arc, view.where);
                  const whole = marks.end ? arc.d : arc.dLane;
                  return (
                    <g
                      key={arc.key}
                      data-arc={arc.kind}
                      {...(arc.dashed ? { "data-suggested": "" } : {})}
                    >
                      {arc.kind === "mixed" ? (
                        // The spine (T233 round 4 item 1): one thin neutral line from the picked
                        // note to its farthest row in view; dashed only when every row it ties is
                        // a suggestion. Each row's kind stays on its own glyph and word.
                        <path
                          d={whole}
                          data-mark="spine"
                          style={{
                            fill: "none",
                            stroke: kindColour(arc.kind),
                            strokeWidth: 1.25,
                            strokeDasharray: arc.dashed ? "4 3" : "none"
                          }}
                        />
                      ) : arc.endDashed ? (
                        <>
                          <path d={arc.dLane} style={trunkStyle(arc.kind, false)} />
                          {marks.end ? (
                            <path
                              d={arc.dEnd}
                              style={trunkStyle(arc.kind, true)}
                              data-suggested=""
                            />
                          ) : null}
                        </>
                      ) : (
                        <path d={whole} style={trunkStyle(arc.kind, arc.dashed)} />
                      )}
                    </g>
                  );
                })}
                {/* Pass 2: every tick over a halo of the sheet, a dot where it meets its lane. */}
                {layout.arcs.map((arc) => {
                  const marks = arcMarksInView(arc, view.where);
                  return arc.ticks.map((y, index) => {
                    // A row that is not in view gets no tick: nothing reaches a blank (round 4b).
                    if (!marks.ticks[index]) return null;
                    const lane = round1(layout.arcX + arc.bulge);
                    const dashed = arc.dashed || arc.ticksDashed[index] === true;
                    return (
                      <g
                        key={`${arc.key}:${y}`}
                        data-mark="tick"
                        {...(dashed ? { "data-suggested": "" } : {})}
                      >
                        <path
                          d={`M${round1(layout.arcX + 3)} ${y}H${lane}`}
                          style={{ stroke: "var(--surface-canvas)", strokeWidth: 4.5 }}
                        />
                        <path
                          d={`M${round1(layout.arcX)} ${y}H${lane}`}
                          style={{
                            ...trunkStyle(arc.kind, dashed),
                            strokeWidth: arc.kind === "mixed" ? 1.25 : 1.75
                          }}
                        />
                        <circle
                          cx={lane}
                          cy={y}
                          r={2.25}
                          data-mark="junction"
                          style={{ fill: kindColour(arc.kind) }}
                        />
                      </g>
                    );
                  });
                })}
                {layout.ports ? (
                  <path
                    d={`M${round1(layout.arcX)} ${round1(layout.ports.y1)}V${round1(layout.ports.y2)}`}
                    style={{ stroke: "var(--accent)", strokeWidth: 3, strokeLinecap: "round" }}
                    data-mark="ports"
                  />
                ) : null}
              </g>
              {ringBox ? (
                <SvgFocusRing
                  shape={{
                    kind: "rect",
                    x: ringBox.x,
                    y: ringBox.y,
                    width: ringBox.w,
                    height: ringBox.h,
                    rx: 4
                  }}
                />
              ) : null}
            </svg>
          </div>
          {/* The fades: under a strip a short one, else 24 px (round 3 item 5); at rest on whole
              rows, only over the gap above the first one (T233 round 4 item 2: never over its words). */}
          {view.fadeTop ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bg-[linear-gradient(to_bottom,var(--surface-canvas),transparent)]"
              style={{
                top: 0,
                height: topFadeHeight(layout, top, view.strip.top ? ramoFadeShort : ramoFade)
              }}
              data-fade="top"
            />
          ) : null}
          {/* At the bottom the fade lies over padding, never over letters (T233 V2 round 3: the leaf
              Ramo's last row was cut in half): the viewport ends on a whole row (`snapToRows`) and
              what lies under it, the strip's room and the short fade's, is covered whole in the
              card's own ground (it reads as the card's padding, not a band). Opaque to its top edge
              (T233 round 4 item 2): the last whole row ends at that edge, and an easing top let the
              next row's first pixels show through under it. */}
          {view.fadeBottom ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bg-[linear-gradient(to_top,var(--surface-raised),var(--surface-raised))]"
              style={{
                bottom: 0,
                height: ramoFadeShort + snapRowClear
              }}
              data-fade="bottom"
            />
          ) : null}
          {/* Open parents whose label scrolled away stick over the fade, in their own column. */}
          {view.stuck.length > 0 ? (
            <svg
              aria-hidden="true"
              width={layout.width}
              height={height}
              className="pointer-events-none absolute top-0 left-0 block"
              data-contrast-drawing=""
              data-ramo-stuck=""
            >
              {view.covers.map((cover, index) => (
                <rect
                  key={`cover:${index}`}
                  x={round1(cover.x0)}
                  y={round1(cover.top)}
                  width={round1(cover.x1 - cover.x0)}
                  height={round1(cover.height)}
                  style={{ fill: "var(--surface-canvas)" }}
                  data-mark="stuck-cover"
                />
              ))}
              {(layout.mode === "compact" ? [...view.stuck].reverse() : view.stuck).map((plate) => {
                const entry = layout.byKey.get(plate.key)!;
                const own = plate.short ? entry.plate!.short : entry.plate!;
                const y0 = entry.y - 2;
                return (
                  <g
                    key={plate.key}
                    transform={`translate(0 ${round1(plate.top - y0)})`}
                    data-plate={plate.key}
                  >
                    <rect
                      x={round1(plate.x0)}
                      y={round1(y0)}
                      width={round1(plate.x1 - plate.x0)}
                      height={round1(plate.height)}
                      style={{ fill: "var(--surface-canvas)" }}
                    />
                    {layout.mode === "wide" ? (
                      <line
                        x1={round1(plate.x0)}
                        x2={round1(plate.x1)}
                        y1={round1(y0 + plate.height) - 0.5}
                        y2={round1(y0 + plate.height) - 0.5}
                        style={{ stroke: "var(--border-subtle)", strokeWidth: 1 }}
                        data-mark="stuck-hairline"
                      />
                    ) : null}
                    {entry.chevron ? (
                      <Chevron
                        x={entry.chevron.x}
                        cy={own.cy}
                        open={entry.chevron.open}
                        hue={props.hues?.get(entry.row.id) ?? null}
                      />
                    ) : null}
                    {own.lines.map((line, index) => (
                      <TextLine key={index} line={line} />
                    ))}
                  </g>
                );
              })}
            </svg>
          ) : null}
          {/* The merged trunks' counts, pinned in the readable part (round 3 item 4). */}
          {view.counts.size > 0 ? (
            <svg
              aria-hidden="true"
              width={layout.width}
              height={height}
              className="pointer-events-none absolute top-0 left-0 block"
              data-contrast-drawing=""
              data-ramo-counts=""
            >
              {layout.arcs.map((arc) => {
                const y = view.counts.get(arc.key);
                if (!arc.count || y === undefined) return null;
                return (
                  <g key={`count:${arc.key}`} data-arc-count={arc.kind}>
                    {arc.kind === "mixed" ? (
                      <MixedGlyph x={arc.count.x} y={round1(y - 6)} />
                    ) : (
                      <KindGlyph kind={arc.kind} x={arc.count.x} y={round1(y - 6)} />
                    )}
                    <text
                      x={round1(arc.count.x + 15)}
                      y={round1(baselineOf(y - 8, 16, countFont))}
                      style={{
                        ...vizTextStyle(countFont),
                        fill: arc.kind === "mixed" ? "var(--text-secondary)" : kindColour(arc.kind)
                      }}
                    >
                      {arc.count.text}
                    </text>
                  </g>
                );
              })}
            </svg>
          ) : null}
          {thumb ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute right-0 w-1 rounded-sm bg-border-strong"
              style={{ top: thumb.top, height: thumb.h }}
              data-thumb=""
            />
          ) : null}
        </div>
        {scrolls ? strip("bottom") : null}
      </div>
    );
  }
);

const headFont = { family: "ui", size: 12, weight: 550 } as const;
const countFont = { family: "ui", size: 12, weight: 550 } as const;
const mixFont = { family: "ui", size: 12, weight: 550 } as const;

/** A trunk's (or a tick's) stroke: its kind's hue, dashed for a suggestion. */
function trunkStyle(kind: RamoTargetKind, dashed: boolean) {
  return {
    fill: "none",
    stroke: kindColour(kind),
    strokeWidth: 1.75,
    strokeDasharray: dashed ? "4 3" : "none"
  };
}
