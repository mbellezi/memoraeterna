import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ChangesDiff } from "@app/domain";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Button } from "../../ui/button";
import { Skeleton } from "../../ui/skeleton";
import type { VizAnnouncement } from "../announcer";
import { ChartFrame, type ChartState } from "../chart-frame";
import { tableMeasure, useVizMeasure } from "../font-metrics";
import {
  chartPhase,
  FullWindow,
  FullWindowButton,
  fullWindowCorner,
  useFullWindow
} from "../full-window";
import { HowToRead } from "../how-to-read";
import { Readout } from "../readout";
import {
  alluvialHeadline,
  alluvialKicker,
  alluvialLabel,
  alluvialTexts,
  blockName,
  blockSentence,
  definitionLine,
  impactFacts,
  impactSentence,
  truncationLines
} from "./alluvial-copy";
import { alluvialGeometry, layoutAlluvial } from "./alluvial-layout";
import { alluvialModel, type AlluvialModel } from "./alluvial-model";
import { AlluvialChart } from "./AlluvialChart";
import { AlluvialTable, alluvialKeyItems } from "./alluvial-parts";

type TopicDiff = Extract<ChangesDiff, { kind: "topic" }>;

/** What a host has read: the figure draws the four states (design §4.5) from it. */
export type AlluvialLoad =
  | { status: "loading" }
  | { status: "error"; onRetry: () => void }
  | { status: "missing" }
  | { status: "ready"; diff: TopicDiff };

export interface AlluvialFigureProps {
  t: Translator;
  load: AlluvialLoad;
  /** Opens a topic that still stands after the change (the readout's "Abrir tópico"). */
  onOpenTopic?: ((topicId: string) => void) | undefined;
  /** Where the focus goes when the full window ends with what opened it gone (never `body`). */
  fallbackFocus?: RefObject<HTMLElement | null>;
  /**
   * `chart` (the Inbox): the drawing on the card. `summary` (Map › Árvore's history, a 300 px
   * column): the words and the table, and one button that opens the drawing in the window.
   */
  mode?: "chart" | "summary";
  className?: string;
}

/**
 * The element's content width, followed as it changes (null before the first measure). Drawn with
 * no document (a static render: the record, the tests' markup) it takes the Inbox detail's width.
 */
export const staticAlluvialWidth = 640;

function useContentWidth(): [number | null, (element: HTMLElement | null) => void] {
  const [width, setWidth] = useState<number | null>(() =>
    typeof document === "undefined" ? staticAlluvialWidth : null
  );
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element) return;
    const read = () => setWidth(Math.floor(element.clientWidth));
    read();
    if (typeof ResizeObserver !== "undefined") {
      observer.current = new ResizeObserver(read);
      observer.current.observe(element);
    }
  }, []);
  return [width, ref];
}

/**
 * The plot height the full window offers: from the chart's top to the window's foot, less the room
 * the key, the notes and the layer's own margin take. Closed, none: the chart keeps its natural
 * height (it never shrinks; the page scrolls).
 */
function useLayerRoom(open: boolean, chart: RefObject<HTMLElement | null>, below: number) {
  const [room, setRoom] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open) return;
    const read = () => {
      const top = chart.current?.getBoundingClientRect().top ?? 0;
      const free =
        window.innerHeight -
        top -
        below -
        alluvialGeometry.headHeight -
        alluvialGeometry.headGap -
        alluvialGeometry.overhang;
      setRoom(Math.max(0, Math.floor(free)));
    };
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, [open, chart, below]);
  // Closed, the last reading is kept but not used: the next opening reads again before painting.
  return open ? room : undefined;
}

function AlluvialSkeleton() {
  const left = [72, 54, 40, 30, 22];
  const right = [60, 30, 66, 48, 36];
  return (
    <div className="grid grid-cols-[1fr_auto_2fr_auto_1fr] items-start gap-3" aria-hidden="true">
      {[left, null, null, null, right].map((column, index) =>
        column ? (
          <div key={index} className="grid gap-3">
            {column.map((height, row) => (
              <Skeleton key={row} className="w-full" style={{ height }} />
            ))}
          </div>
        ) : (
          <Skeleton key={index} className={index === 2 ? "h-72 w-full" : "h-72 w-3.5"} />
        )
      )}
    </div>
  );
}

/**
 * The Inbox alluvial as a figure on its own card (F6 T215, D11, D59): the kicker, the headline from
 * its numbers, the impact numbers as the readout (the definition line under them, or the block the
 * pointer or the cursor is on), the drawing, "Como ler", what the drawing leaves out, and the "O que
 * muda" table below it. The card's top right keeps the full-window button; in the window the chart
 * takes the free height. Two hosts draw it: the Inbox's structure item and Map › Árvore's history.
 */
export function AlluvialFigure({
  t,
  load,
  onOpenTopic,
  fallbackFocus,
  mode = "chart",
  className
}: AlluvialFigureProps) {
  const diff = load.status === "ready" ? load.diff : null;
  const unnamed = t("topics.page.unnamed");
  const model: AlluvialModel | null = useMemo(
    () => (diff ? alluvialModel(diff, { unnamed }) : null),
    [diff, unnamed]
  );
  const texts = useMemo(() => (model ? alluvialTexts(t, model) : null), [model, t]);
  const measure = useVizMeasure(tableMeasure);
  const [width, widthRef] = useContentWidth();
  // The card's own width (its padding included, so the padding it picks never feeds back): an
  // inspector's column takes the narrow padding.
  const [cardWidth, cardWidthRef] = useContentWidth();
  const narrow = cardWidth !== null && cardWidth < 400;
  const empty = model !== null && model.notes.before === 0 && model.notes.after === 0;
  const state: ChartState =
    load.status === "error"
      ? {
          status: "error",
          message: t("inbox.diff.error"),
          onRetry: load.onRetry
        }
      : load.status === "missing"
        ? { status: "empty", headline: t("inbox.diff.missing") }
        : empty
          ? {
              status: "empty",
              headline: t("inbox.structure.empty.headline"),
              body: t("inbox.structure.empty.body")
            }
          : !model || !texts || !measure || width === null
            ? { status: "loading" }
            : { status: "ready" };
  const full = useFullWindow(chartPhase(state.status), diff?.summary.id ?? "");
  const own = useRef<HTMLDivElement | null>(null);
  const cardRef = useCallback(
    (element: HTMLDivElement | null) => {
      own.current = element;
      cardWidthRef(element);
    },
    [cardWidthRef]
  );
  const chartTop = useRef<HTMLDivElement | null>(null);
  const truncation = model ? truncationLines(t, model) : [];
  // Two balanced lines under 960 px of drawing (the Inbox at 960 and the window at 960), one wider.
  const keyItems = model ? alluvialKeyItems(t, model, width !== null && width < 960) : [];
  const room = useLayerRoom(full.open, chartTop, 140 + truncation.length * 20);
  const layout = useMemo(
    () =>
      model && texts && measure && width !== null && !empty
        ? layoutAlluvial({
            model,
            width,
            measure,
            locale: t.locale,
            text: texts,
            ...(room === undefined ? {} : { plotHeight: room })
          })
        : null,
    [model, texts, measure, width, empty, t.locale, room]
  );

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<VizAnnouncement | null>(null);
  // A new change-set starts with nothing selected.
  const [seen, setSeen] = useState(diff?.summary.id ?? null);
  if ((diff?.summary.id ?? null) !== seen) {
    setSeen(diff?.summary.id ?? null);
    setSelectedKey(null);
    setHoverKey(null);
    setFocusKey(null);
  }
  const blockOf = (key: string | null) =>
    key && model ? ([...model.before, ...model.after].find((b) => b.key === key) ?? null) : null;
  const sentenceOf = (key: string) => {
    const block = blockOf(key);
    return block && model ? blockSentence(t, model, block) : "";
  };
  const select = (key: string | null) => {
    setSelectedKey(key);
    if (key) setAnnouncement({ id: `select:${key}`, text: sentenceOf(key) });
  };
  const shown = blockOf(hoverKey ?? focusKey ?? selectedKey);
  const selected = blockOf(selectedKey);
  const openTopic = onOpenTopic ? full.leave(onOpenTopic) : undefined;

  const tableRef = useRef<HTMLTableElement | null>(null);
  const headline = model && state.status === "ready" ? alluvialHeadline(t, model) : "";
  const sentence = model ? impactSentence(t, model) : null;
  const facts = model ? impactFacts(t, model) : [];
  // The narrow host (Map › Árvore's history) draws no picture: its words, its table and one
  // labelled button that opens the whole chart in the window (B1, round 2).
  const pictureless = mode === "summary" && !full.open;
  const readoutLine =
    shown && model ? blockSentence(t, model, shown) : model ? definitionLine(t, model) : "";
  const impact =
    model && state.status === "ready" ? (
      <div className="grid min-w-0 gap-1" data-alluvial-impact="">
        {sentence ? (
          <p className="m-0 max-w-(--measure) text-sm text-foreground [text-wrap:pretty]">
            {sentence}
          </p>
        ) : null}
        {/* The other figures: no dot between them, so no wrapped line starts or ends on one. */}
        <ul className="m-0 flex min-w-0 list-none flex-wrap items-baseline gap-x-4 gap-y-0.5 p-0 text-xs text-secondary-foreground">
          {facts.map((fact) => (
            <li key={fact.id} className="whitespace-nowrap">
              <span className="font-semibold tabular-nums text-foreground">{fact.value}</span>{" "}
              {fact.label}
            </li>
          ))}
        </ul>
        {pictureless ? (
          <p className="m-0 mt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-expanded={full.open}
              data-full-window-toggle=""
              onClick={full.button.onClick}
            >
              {t("inbox.structure.openFull")}
            </Button>
          </p>
        ) : null}
      </div>
    ) : undefined;

  const chart =
    layout && model && !pictureless ? (
      <div ref={chartTop} className="grid min-w-0 gap-3">
        {/* The key above the drawing (round 3): in the Inbox the chart runs on below the fold, so
            a key under it would be out of view while the chart is first read. */}
        {keyItems.length > 0 ? (
          <HowToRead label={t("viz.howToRead.label")} items={keyItems} />
        ) : null}
        <AlluvialChart
          layout={layout}
          label={`${alluvialLabel(t, model)}. ${t("inbox.structure.chartHelp")}`}
          describe={sentenceOf}
          fullName={(key) => {
            const block = blockOf(key);
            return block ? blockName(t, block) : "";
          }}
          selectedKey={selectedKey}
          onSelect={select}
          activeKey={hoverKey ?? focusKey}
          deltaDescription={t("inbox.structure.heads.deltaDescription")}
          onActive={(key, via) => {
            if (via === "pointer") setHoverKey(key);
            else {
              setFocusKey(key);
              if (key) setAnnouncement({ id: `focus:${key}`, text: sentenceOf(key) });
            }
          }}
        />
        {/* Under the drawing: at rest what "caminho novo" means, on a block its sentence (B2: the
            header keeps only the headline and the impact line, so the drawing starts high). */}
        <Readout label={t("inbox.structure.impact.label")} className="gap-2">
          <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
            <p
              className="m-0 min-h-8 min-w-0 max-w-(--measure) flex-1 basis-60 text-xs text-secondary-foreground [text-wrap:pretty]"
              data-alluvial-readout-line=""
            >
              {readoutLine}
            </p>
            {selected?.topicId && selected.side === "after" && openTopic ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => openTopic(selected.topicId!)}
              >
                {t("inbox.structure.readout.open")}
              </Button>
            ) : null}
          </div>
        </Readout>
      </div>
    ) : null;

  return (
    <FullWindow
      t={t}
      {...full.layer}
      title={headline || alluvialKicker(t)}
      fallbackFocus={fallbackFocus ?? own}
      onEscape={() => {
        if (selectedKey === null) return false;
        setSelectedKey(null);
        return true;
      }}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        data-alluvial-card=""
        data-alluvial-mode={pictureless ? "summary" : "chart"}
        className={cn(
          "relative min-w-0 rounded-lg border border-border bg-surface outline-none",
          narrow ? "p-3" : "p-5",
          full.corner && !pictureless && "[&_header]:pr-10",
          className
        )}
      >
        {full.corner && !pictureless ? (
          <div className={fullWindowCorner}>
            <FullWindowButton t={t} {...full.button} />
          </div>
        ) : null}
        <div ref={widthRef} className="min-w-0">
          <ChartFrame
            t={t}
            label={model ? alluvialLabel(t, model) : alluvialKicker(t)}
            kicker={state.status === "loading" ? "" : alluvialKicker(t)}
            headline={headline}
            state={state}
            chart={chart}
            table={null}
            twin="table"
            view="chart"
            onViewChange={() => undefined}
            switchLink={false}
            kickerAside={
              // On the kicker's line only where it fits there; narrower, the table follows the
              // chart one tab stop on.
              layout?.form === "full" && !pictureless ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0"
                  onClick={() => {
                    tableRef.current?.scrollIntoView({ block: "start" });
                    tableRef.current?.focus({ preventScroll: true });
                  }}
                >
                  {t("inbox.structure.seeTable")}
                </Button>
              ) : null
            }
            {...(impact ? { subhead: impact } : {})}
            {...(truncation.length > 0 ? { truncation: truncation.join(" ") } : {})}
            skeleton={<AlluvialSkeleton />}
            announcement={announcement}
            // The frame keeps an empty row for a zoom-out it never has here: 8 px a gap makes the
            // two around it the 16 px above "Antes" (round 2, B2).
            className="gap-x-4 gap-y-2"
          />
        </div>
        {/* The table stays with an empty drawing too: it lists the renames the drawing cannot show. */}
        {model && (state.status === "ready" || empty) ? (
          // Pictureless, the frame's empty rows already stand between the button and the table.
          <div className={cn("min-w-0", !pictureless && "mt-6")}>
            <AlluvialTable
              t={t}
              model={model}
              selectedKey={selectedKey}
              onSelect={select}
              tableRef={tableRef}
            />
          </div>
        ) : null}
      </div>
    </FullWindow>
  );
}
