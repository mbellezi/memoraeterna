import {
  forwardRef,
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
import {
  ramoFade,
  ramoView,
  scrollToRow,
  type RamoLayout,
  type RamoLayoutRow,
  type RamoLine,
  type RamoTone,
  type RamoView
} from "./ramo-layout";

/**
 * Ramo's drawing (F6 T216, design §5.3 and the accepted 40-topic frame): the sticky heads (the
 * crumb line, the column names and the rule), then the branch in an SVG that scrolls inside the
 * sheet, the stuck parents above it, the 24 px fade bands, and a 4 px thumb (a mark of where the
 * view is, not a control). When the branch scrolls, the edge bands' counts own a strip above and
 * below the rows (opaque, right-aligned under "Conexões"): nothing is printed over a faded row
 * (round 2 item 3). Every position is the layout's (`layoutRamo`); the scroll only decides which
 * parents stick and which ends the bands name (`ramoView`).
 *
 * One tab stop (`role="tree"`, design §4.3): ↑↓ the previous and next row, → opens a closed topic
 * or goes to its first child, ← closes an open topic or goes to the parent, Home and End; Enter
 * opens the note or the topic beside; Space picks the note, or opens and closes the topic; Esc goes
 * to the parent row, and from the first level up one level or back to the tree (`onEscape`).
 */

export interface RamoCrumb {
  key: string;
  text: string;
  /** "405 notas" after the drawn root's name. */
  count?: string;
  onClick?: () => void;
}

export interface RamoChartHandle {
  /** Scrolls a row into the viewport's readable part. */
  scrollTo: (key: string) => void;
}

export interface RamoChartProps {
  layout: RamoLayout;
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
  /** Esc on a row of the first level: up one level, or back to where the person was. */
  onEscape?: () => void;
  /** A re-read is under way: the picture stays, with a quiet mark (round 2 item C). */
  busy?: boolean;
  busyLabel?: string;
}

/** The edge bands' strip above and below the rows, when the branch scrolls. */
export const ramoBandStrip = 20;

const toneToken: Readonly<Record<Exclude<RamoTone, "kind">, string>> = {
  primary: "--text-primary",
  secondary: "--text-secondary",
  tertiary: "--text-tertiary",
  accent: "--accent"
};

const kindColour = (kind: RamoTargetKind) =>
  kind === "mixed" ? "var(--border-strong)" : kindScale(kind).color;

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

function Chevron({ x, cy, open }: { x: number; cy: number; open: boolean }) {
  return (
    <g aria-hidden="true" data-mark={open ? "open" : "collapsed"}>
      <rect
        x={x + 1}
        y={round1(cy - 8)}
        width={16}
        height={16}
        rx={4}
        className="[stroke:var(--border-strong)] group-hover:[stroke:var(--text-secondary)]"
        style={{ fill: "var(--surface-raised)", strokeWidth: 1 }}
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
function RowMarks({ entry, arcX }: { entry: RamoLayoutRow; arcX: number }) {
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
          <Chevron x={entry.chevron.x} cy={entry.chevron.cy} open={entry.chevron.open} />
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
              x1={phrase.leader.x1}
              y1={phrase.leader.y}
              x2={phrase.leader.x2}
              y2={phrase.leader.y}
              style={{
                stroke: "var(--viz-leader)",
                strokeWidth: 1,
                strokeDasharray: "1 4",
                strokeLinecap: "round"
              }}
            />
          ) : null}
          {phrase.glyph && phrase.kind !== "mixed" ? (
            <KindGlyph kind={phrase.kind} x={phrase.glyph.x} y={phrase.glyph.y} />
          ) : null}
          {phrase.lead.map((line, index) => (
            <TextLine key={index} line={line} kind={phrase.kind} />
          ))}
          <TextLine line={phrase.line} kind={phrase.kind} />
          {phrase.suggested ? <TextLine line={phrase.suggested} /> : null}
          <line
            aria-hidden="true"
            x1={round1(phrase.line.x + 6)}
            y1={round1(phrase.y)}
            x2={round1(arcX - 4)}
            y2={round1(phrase.y)}
            style={{ stroke: "var(--thread)", strokeWidth: 1 }}
          />
          <circle
            aria-hidden="true"
            cx={round1(arcX)}
            cy={round1(phrase.y)}
            r={2.5}
            style={{ fill: kindColour(phrase.kind) }}
          />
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

export const RamoChart = forwardRef<RamoChartHandle, RamoChartProps>(
  function RamoChart(props, ref) {
    const { layout, selectedKey } = props;
    // The bands' strips take their room from the viewport only when the branch scrolls.
    const strips = layout.height > props.height;
    const height = strips ? Math.max(120, props.height - 2 * ramoBandStrip) : props.height;
    const scroller = useRef<HTMLDivElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const [cursor, setCursor] = useState<string | null>(null);
    const [ring, setRing] = useState(false);
    const maxScroll = Math.max(0, layout.height - height);
    const top = Math.min(scrollTop, maxScroll);
    const view = useMemo(
      () => ramoView(layout, top, height, selectedKey),
      [layout, top, height, selectedKey]
    );
    const onView = props.onView;
    const viewKey = `${[...view.where.entries()].map(([k, v]) => `${k}:${v}`).join(",")}|${view.selected}`;
    useLayoutEffect(() => {
      onView?.(view);
      // The readout follows which ends are in view, not every scroll pixel.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [viewKey, onView]);

    const scrollToKey = (key: string) => {
      const node = scroller.current;
      if (!node) return;
      const next = scrollToRow(layout, key, height);
      node.scrollTop = next;
      setScrollTop(next);
    };
    useImperativeHandle(ref, () => ({ scrollTo: scrollToKey }));

    // A selected note below the fold is brought into view when the drawing first shows it.
    const shownFor = useRef<string | null>(null);
    useLayoutEffect(() => {
      if (!selectedKey || shownFor.current === selectedKey) return;
      shownFor.current = selectedKey;
      const entry = layout.byKey.get(selectedKey);
      if (!entry) return;
      if (entry.y + entry.h > (scroller.current?.scrollTop ?? 0) + height - ramoFade)
        scrollToKey(selectedKey);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedKey, layout]);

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
      // Keep the row inside the viewport's readable part (under the stuck parents, above the fade).
      const upper = box.scrollTop + ramoFade + view.stuckHeight;
      const lower = box.scrollTop + height - ramoFade;
      if (entry.y < upper) box.scrollTop = Math.max(0, entry.y - ramoFade - view.stuckHeight - 4);
      else if (entry.y + entry.h > lower) box.scrollTop = entry.y + entry.h - height + ramoFade + 4;
      setScrollTop(box.scrollTop || 0);
    };

    const activate = (key: string, how: "enter" | "space" | "click") => {
      const row = layout.byKey.get(key)?.row;
      if (!row) return;
      if (row.kind === "note") {
        if (how === "enter") props.onOpenNote(row.id);
        else props.onPick(row.id);
      } else if (row.kind === "more") props.onOpenTopic(row.id);
      else if (row.kind === "topic") {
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
    const thumb =
      maxScroll > 0
        ? (() => {
            const th = Math.max(32, (height * height) / layout.height);
            return { top: (top / maxScroll) * (height - th), h: th };
          })()
        : null;
    const bands = props.bands(view);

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
            </span>
          ))}
          {props.busy ? (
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
          data-ramo-heads=""
        >
          {layout.heads.map((head) => (
            <text
              key={head.text + head.x}
              x={round1(head.x)}
              y={round1(baselineOf(4, 16, headFont))}
              textAnchor={head.anchor}
              style={{ ...vizTextStyle(headFont), fill: "var(--text-tertiary)" }}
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
        {strips ? (
          <div
            className="relative bg-surface-raised"
            style={{ height: ramoBandStrip }}
            data-band-strip="top"
          >
            {bands.top ? (
              <button
                type="button"
                className="absolute right-2.5 bottom-0 text-xs leading-5 text-secondary-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                data-edge="top"
                onClick={() => props.onBand("top", view)}
              >
                {bands.top}
              </button>
            ) : null}
          </div>
        ) : null}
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
          >
            <svg
              ref={svgRef}
              role="tree"
              aria-label={props.label}
              width={layout.width}
              height={layout.height}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              className="block select-none"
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
                      <RowMarks entry={entry} arcX={layout.arcX} />
                    </g>
                  );
                })}
              </g>
              <g aria-hidden="true" data-arcs="">
                {layout.ports ? (
                  <>
                    <line
                      x1={round1(layout.wordRight + 6)}
                      y1={round1(layout.ports.y)}
                      x2={round1(layout.arcX - 3)}
                      y2={round1(layout.ports.y)}
                      style={{ stroke: "var(--accent)", strokeWidth: 1 }}
                    />
                  </>
                ) : null}
                {layout.arcs.map((arc) => (
                  <g
                    key={arc.key}
                    data-arc={arc.kind}
                    {...(arc.dashed ? { "data-suggested": "" } : {})}
                  >
                    <path
                      d={arc.d}
                      style={{
                        fill: "none",
                        stroke: kindColour(arc.kind),
                        strokeWidth: 1.75,
                        strokeDasharray: arc.dashed ? "4 3" : "none"
                      }}
                    />
                    {/* A merged trunk ticks into each other member's end dot, over a sheet halo. */}
                    {arc.ticks.map((y) => (
                      <g key={y} data-mark="tick">
                        <path
                          d={`M${round1(layout.arcX + 2)} ${y}H${round1(layout.arcX + arc.bulge)}`}
                          style={{ stroke: "var(--surface-raised)", strokeWidth: 4.5 }}
                        />
                        <path
                          d={`M${round1(layout.arcX)} ${y}H${round1(layout.arcX + arc.bulge)}`}
                          style={{
                            stroke: kindColour(arc.kind),
                            strokeWidth: 1.75,
                            strokeDasharray: arc.dashed ? "4 3" : "none"
                          }}
                        />
                      </g>
                    ))}
                  </g>
                ))}
                {/* "⊕ ×12": the kind glyph and the connections, on a 1.5 px halo of the sheet. */}
                {layout.arcs.map((arc) =>
                  arc.count ? (
                    <g key={`count:${arc.key}`} data-arc-count={arc.kind}>
                      {arc.kind !== "mixed" ? (
                        <>
                          <circle
                            cx={round1(arc.count.x + 6)}
                            cy={arc.count.y}
                            r={7.5}
                            style={{ fill: "var(--surface-raised)" }}
                          />
                          <KindGlyph kind={arc.kind} x={arc.count.x} y={round1(arc.count.y - 6)} />
                        </>
                      ) : null}
                      <text
                        x={round1(arc.count.x + 15)}
                        y={round1(baselineOf(arc.count.y - 8, 16, countFont))}
                        style={{
                          ...vizTextStyle(countFont),
                          // A mixed trunk's line is neutral; its count reads in the secondary ink.
                          fill:
                            arc.kind === "mixed" ? "var(--text-secondary)" : kindColour(arc.kind),
                          stroke: "var(--surface-raised)",
                          strokeWidth: 3,
                          strokeLinejoin: "round",
                          paintOrder: "stroke"
                        }}
                      >
                        {arc.count.text}
                      </text>
                    </g>
                  ) : null
                )}
                {layout.ports ? (
                  <path
                    d={`M${round1(layout.arcX)} ${round1(layout.ports.y1)}V${round1(layout.ports.y2)}`}
                    style={{ stroke: "var(--accent)", strokeWidth: 3, strokeLinecap: "round" }}
                    data-mark="ports"
                  />
                ) : null}
              </g>
              {focused ? (
                <SvgFocusRing
                  shape={{
                    kind: "rect",
                    x: focused.hit.x,
                    y: focused.hit.y,
                    width: focused.hit.w,
                    height: focused.hit.h,
                    rx: 4
                  }}
                />
              ) : null}
            </svg>
          </div>
          {/* Open parents whose label scrolled away stick under the heads while a child is in view. */}
          {view.stuck.length > 0 ? (
            <svg
              aria-hidden="true"
              width={layout.width}
              height={height}
              className="pointer-events-none absolute top-0 left-0 block"
              data-ramo-stuck=""
            >
              {view.stuck.map(({ key, top: at, height: plate }) => {
                const entry = layout.byKey.get(key)!;
                const dy = at - (entry.y - top);
                const right = Math.max(...entry.lines.map((line) => line.x + line.width)) + 8;
                const plateH = Math.min(plate, height - at);
                return (
                  <g key={key} transform={`translate(0 ${round1(dy - top)})`}>
                    <rect
                      x={round1(entry.x - 4)}
                      y={round1(entry.y - 2)}
                      width={round1(right - entry.x + 4)}
                      height={round1(plateH)}
                      style={{ fill: "var(--surface-raised)" }}
                    />
                    <line
                      x1={round1(entry.x - 4)}
                      x2={round1(right)}
                      y1={round1(entry.y - 2 + plateH) - 0.5}
                      y2={round1(entry.y - 2 + plateH) - 0.5}
                      style={{ stroke: "var(--border-subtle)", strokeWidth: 1 }}
                      data-mark="stuck-hairline"
                    />
                    <RowMarks entry={entry} arcX={layout.arcX} />
                  </g>
                );
              })}
            </svg>
          ) : null}
          {view.fadeTop ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-6 bg-[linear-gradient(to_bottom,var(--surface-raised),transparent)]"
              data-fade="top"
            />
          ) : null}
          {view.fadeBottom ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-[linear-gradient(to_top,var(--surface-raised),transparent)]"
              data-fade="bottom"
            />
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
        {strips ? (
          <div
            className="relative bg-surface-raised"
            style={{ height: ramoBandStrip }}
            data-band-strip="bottom"
          >
            {bands.bottom ? (
              <button
                type="button"
                className="absolute right-2.5 top-0 text-xs leading-5 text-secondary-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                data-edge="bottom"
                onClick={() => props.onBand("bottom", view)}
              >
                {bands.bottom}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }
);

const headFont = { family: "ui", size: 12, weight: 550 } as const;
const countFont = { family: "ui", size: 12, weight: 550 } as const;
