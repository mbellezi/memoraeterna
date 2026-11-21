import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";

import { StanceGlyph } from "../ui/glyphs";
import { Skeleton } from "../ui/skeleton";
import {
  round3Centre,
  round3Geometry,
  round3Groups,
  round3Neighbours11,
  round3Neighbours40,
  round3PlacesEn,
  round3Rings,
  round3TitlesEn,
  fixtureId,
  type FixtureKind,
  type FixtureNeighbour
} from "./__fixtures__/round3-dial";
import { ChartFrame, type ChartState, type ChartView } from "./chart-frame";
import { SvgFocusRing } from "./focus-ring";
import {
  baselineOf,
  tableMeasure,
  useVizMeasure,
  vizTextStyle,
  type MeasureText,
  type VizFont
} from "./font-metrics";
import {
  countPhrase,
  formatCount,
  pluralize,
  sentenceCase,
  vizHeadlineTemplates,
  type VizCountName
} from "./headline";
import { HowToRead, SwatchBox, SwatchDot, SwatchLine } from "./how-to-read";
import { round1, sweepDialLabels, sweepStyles, type SweepLayout } from "./label-board";
import { Readout, ReadoutList, ReadoutSection, type ReadoutRow } from "./readout";
import { allKinds, cell, delta, kind, kindWord, seq, type RelationKind } from "./scales";
import { Sparkline } from "./sparkline";

/**
 * The primitives screen (F6 T200): every visualization primitive on the tokens, for the screens
 * tool and for the cards that build charts on them. The sample chart frame is live: it loads the
 * record's round-3 neighbours (11 and 40) through the fake `window.app` and shows the loading,
 * empty, error or success state of that load, which is what the sheet reports. Its labels are
 * measured by the canvas once the bundled faces are loaded, and the sheet writes the largest gap
 * between the canvas and the committed table, over every label it drew, to `data-label-drift-px`
 * (T201 logs it; the bar is 2 px). The screen module (`viz-primitives.screen.tsx`) only supplies
 * the fixtures and the load.
 */

export interface VizSample {
  neighbours11: readonly FixtureNeighbour[];
  neighbours40: readonly FixtureNeighbour[];
  /** A 90-day series for the sparkline. */
  sparkline: readonly number[];
}

/** A fixed 90-day series (no random numbers): a slow rise with a weekly rhythm. */
export const sampleSparkline: readonly number[] = Array.from(
  { length: 90 },
  (_, day) => 2 + Math.round(day / 18) + ((day * 5) % 7 === 0 ? 3 : (day * 3) % 4)
);

/** The record's round-3 neighbours and the series: what the success fixture answers. */
export const fullSample: VizSample = {
  neighbours11: round3Neighbours11,
  neighbours40: round3Neighbours40,
  sparkline: sampleSparkline
};

export const emptySample: VizSample = { neighbours11: [], neighbours40: [], sparkline: [] };

export const stanceOf: Readonly<Record<FixtureKind, RelationKind>> = {
  sup: "supports",
  ext: "extends",
  exa: "example_of",
  dep: "depends_on",
  rel: "related",
  con: "contradicts"
};

const english = (locale: string) => locale !== "pt-BR";
const titleIn = (locale: string, title: string) =>
  english(locale) ? (round3TitlesEn[title] ?? title) : title;
const placeIn = (locale: string, place: string) =>
  english(locale) ? (round3PlacesEn[place] ?? place) : place;

function metaFor(translator: Translator, item: FixtureNeighbour): string {
  const same = item.path.join("›") === round3Centre.path.join("›");
  const cross = item.path[0] !== round3Centre.path[0];
  const place = same
    ? null
    : cross
      ? `↗ ${placeIn(translator.locale, item.path[0] ?? "")}`
      : translator("viz.sample.inPlace", {
          values: { place: placeIn(translator.locale, item.path.at(-1) ?? "") }
        });
  return [item.suggested ? translator("viz.sample.suggested") : null, place]
    .filter(Boolean)
    .join(" · ");
}

/** The sample's sweep, in the translator's language, measured by `measure`. */
export function sampleLayout(
  translator: Translator,
  list: readonly FixtureNeighbour[],
  measure: MeasureText
): SweepLayout {
  const dense = list.length > 12;
  const groups = round3Groups(list, {
    header: (k, count) =>
      `${kindWord(translator, stanceOf[k], 1)} · ${formatCount(translator.locale, count)}`,
    meta: (item) => metaFor(translator, item),
    title: (item) => titleIn(translator.locale, item.title)
  });
  return sweepDialLabels({
    groups,
    geometry: round3Geometry(dense),
    style: sweepStyles[dense ? "dense" : "full"],
    measure,
    locale: translator.locale
  });
}

/** Every text the sample drew, with its font: what the drift check measures twice. */
function drawnTexts(layout: SweepLayout, dense: boolean): { text: string; font: VizFont }[] {
  const style = sweepStyles[dense ? "dense" : "full"];
  return [
    ...layout.headers.map((header) => ({ text: header.text, font: style.header })),
    ...layout.labels.flatMap((label) => [
      ...label.lines.map((text) => ({
        text,
        font: label.selected ? style.labelSelected : style.label
      })),
      ...label.meta.map((text) => ({ text, font: style.meta }))
    ])
  ];
}

/** The largest gap, in CSS pixels, between `measure` and the committed table over the texts. */
export function labelDrift(
  measure: MeasureText,
  texts: readonly { text: string; font: VizFont }[]
): number {
  return texts.reduce(
    (most, { text, font }) =>
      Math.max(most, Math.abs(measure(text, font) - tableMeasure(text, font))),
    0
  );
}

/**
 * The sample dial: bands, rings, leaders, marks and the sweep's labels, in SVG. A pure function of
 * the layout (one decimal), so two renders of the same input are the same string (A7). `debug`
 * draws the LabelBoard's boxes over it.
 */
export function DialSample({
  layout,
  list,
  label,
  debug = false
}: {
  layout: SweepLayout;
  list: readonly FixtureNeighbour[];
  label: string;
  debug?: boolean;
}) {
  const dense = list.length > 12;
  const geometry = round3Geometry(dense);
  const style = sweepStyles[dense ? "dense" : "full"];
  const rings = dense ? round3Rings.dense : round3Rings.full;
  const zones = dense ? [128, 160] : [146, 182];
  const disc = dense ? 188 : 212;
  const kinds = new Map(list.map((item, index) => [fixtureId(item, index), item] as const));
  const x0 = geometry.left - 8;
  const y0 = geometry.top - 8;
  const width = geometry.right - geometry.left + 16;
  const height = geometry.bottom - geometry.top + 16;
  const { cx, cy } = geometry;
  const ink = (token: string) => `var(${token})`;
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`${x0} ${y0} ${width} ${height}`}
      className="block h-auto max-w-full"
    >
      <circle
        cx={cx}
        cy={cy}
        r={disc}
        style={{ fill: ink("--surface-raised"), stroke: ink("--thread"), strokeWidth: 1 }}
      />
      <circle cx={cx} cy={cy} r={zones[1]} style={{ fill: ink("--viz-band-2") }} />
      <circle cx={cx} cy={cy} r={zones[0]} style={{ fill: ink("--viz-band-1") }} />
      {Object.values(rings).map((r) => (
        <circle
          key={r}
          cx={cx}
          cy={cy}
          r={r}
          style={{ fill: "none", stroke: ink("--thread"), strokeWidth: 1 }}
        />
      ))}
      {layout.leaders.map((leader) => (
        <line
          key={leader.id}
          x1={round1(leader.x1)}
          y1={round1(leader.y1)}
          x2={round1(leader.x2)}
          y2={round1(leader.y2)}
          style={{ stroke: ink(dense ? "--viz-leader" : "--thread"), strokeWidth: 1 }}
        />
      ))}
      {layout.marks.map((mark) => {
        const item = kinds.get(mark.id);
        const hue = kind(stanceOf[item?.kind ?? "rel"]).color;
        const selected = layout.labels.find((each) => each.id === mark.id)?.selected ?? false;
        const r = style.markRadius;
        return (
          <g key={mark.id}>
            {selected ? (
              <circle
                cx={round1(mark.x)}
                cy={round1(mark.y)}
                r={r + 3}
                style={{ fill: ink("--surface-raised"), stroke: ink("--accent"), strokeWidth: 2 }}
              />
            ) : null}
            {item?.suggested ? (
              <circle
                cx={round1(mark.x)}
                cy={round1(mark.y)}
                r={r - 1}
                style={{
                  fill: ink("--surface-raised"),
                  stroke: hue,
                  strokeWidth: dense ? 1.75 : 2
                }}
              />
            ) : (
              <circle cx={round1(mark.x)} cy={round1(mark.y)} r={r} style={{ fill: hue }} />
            )}
          </g>
        );
      })}
      {layout.headers.map((header) => {
        const hue = kind(stanceOf[header.groupId as FixtureKind]).color;
        const right = header.side === "R";
        return (
          <text
            key={`${header.groupId}${header.side}`}
            x={round1(right ? header.x + style.headerGlyph : header.x)}
            y={round1(baselineOf(header.top, header.height, style.header))}
            textAnchor={right ? "start" : "end"}
            style={{ ...vizTextStyle(style.header), fill: hue }}
          >
            {header.text}
          </text>
        );
      })}
      {layout.labels.map((each) => {
        const right = each.side === "R";
        const item = kinds.get(each.id);
        const cross = item ? item.path[0] !== round3Centre.path[0] : false;
        return (
          <g key={each.id}>
            {each.selected ? (
              <rect
                x={round1(right ? each.x - 5 : each.x + 3)}
                y={round1(each.top)}
                width={2}
                height={round1(each.height)}
                rx={1}
                style={{ fill: ink("--accent") }}
              />
            ) : null}
            {each.lines.map((line, index) => (
              <text
                key={`t${index}`}
                x={round1(each.x)}
                y={round1(
                  baselineOf(each.top + index * style.lineHeight, style.lineHeight, style.label)
                )}
                textAnchor={each.align}
                style={{
                  ...vizTextStyle(each.selected ? style.labelSelected : style.label),
                  fill: ink("--text-primary")
                }}
              >
                {line}
              </text>
            ))}
            {each.meta.map((line, index) => (
              <text
                key={`m${index}`}
                x={round1(each.x)}
                y={round1(
                  baselineOf(
                    each.top + each.lines.length * style.lineHeight + index * style.metaLineHeight,
                    style.metaLineHeight,
                    style.meta
                  )
                )}
                textAnchor={each.align}
                style={{
                  ...vizTextStyle(style.meta),
                  fill: ink(cross ? "--text-secondary" : "--text-tertiary")
                }}
              >
                {line}
              </text>
            ))}
          </g>
        );
      })}
      {debug ? (
        <g aria-hidden="true" data-label-board-debug="">
          {layout.labels.map((each) => (
            <rect
              key={`l${each.id}`}
              x={round1(each.box.x0)}
              y={round1(each.box.y0)}
              width={round1(each.box.x1 - each.box.x0)}
              height={round1(each.box.y1 - each.box.y0)}
              style={{
                fill: "none",
                stroke: ink("--accent"),
                strokeWidth: 1,
                strokeDasharray: "3 2"
              }}
            />
          ))}
          {layout.headers.map((header) => (
            <rect
              key={`h${header.groupId}${header.side}`}
              x={round1(header.box.x0)}
              y={round1(header.box.y0)}
              width={round1(header.box.x1 - header.box.x0)}
              height={round1(header.box.y1 - header.box.y0)}
              style={{
                fill: "none",
                stroke: ink("--text-tertiary"),
                strokeWidth: 1,
                strokeDasharray: "2 2"
              }}
            />
          ))}
          {layout.marks.map((mark) => (
            <rect
              key={`k${mark.id}`}
              x={round1(mark.x - mark.outer)}
              y={round1(mark.y - mark.outer)}
              width={round1(mark.outer * 2)}
              height={round1(mark.outer * 2)}
              style={{ fill: "none", stroke: ink("--border-strong"), strokeWidth: 1 }}
            />
          ))}
        </g>
      ) : null}
    </svg>
  );
}

function Block({
  title,
  children,
  className,
  id
}: {
  title: string;
  children: ReactNode;
  className?: string;
  /** A target the screens tool's `--focus` can scroll to (focusable by script only). */
  id?: string;
}) {
  return (
    <section
      {...(id === undefined ? {} : { id, tabIndex: -1 })}
      className={`grid min-w-0 content-start gap-3 rounded-lg border border-border bg-surface p-4 [box-shadow:var(--shadow-sheet)] focus:outline-none ${className ?? ""}`}
    >
      <h2 className="m-0 text-xs font-semibold text-secondary-foreground">{title}</h2>
      {children}
    </section>
  );
}

/** Loading in the dial's own shape: two label columns around a disc. */
function DialSkeleton() {
  const column = (side: string) => (
    <div className={`grid w-40 content-center gap-3 ${side}`}>
      {["w-32", "w-24", "w-36", "w-28", "w-32"].map((width, index) => (
        <Skeleton key={index} className={width} />
      ))}
    </div>
  );
  return (
    <div className="flex h-72 items-center justify-center gap-8">
      {column("justify-items-end")}
      <Skeleton className="h-56 w-56" style={{ borderRadius: "50%" }} />
      {column("justify-items-start")}
    </div>
  );
}

/** The list twin's rows, in the dial's order (kind, then band, then title). */
function rowsOf(translator: Translator, list: readonly FixtureNeighbour[]): ReadoutRow[] {
  const order = round3Groups(list).flatMap((group) => group.items.map((item) => item.id));
  const indexed = list.map((item, index) => ({ item, index }));
  indexed.sort(
    (a, b) => order.indexOf(fixtureId(a.item, a.index)) - order.indexOf(fixtureId(b.item, b.index))
  );
  return indexed.map(({ item, index }) => {
    const hue = kind(stanceOf[item.kind]).token;
    const row: ReadoutRow = {
      id: fixtureId(item, index),
      title: titleIn(translator.locale, item.title),
      lead: <SwatchDot token={hue} hollow={item.suggested} />,
      meta: kindWord(translator, stanceOf[item.kind], 1)
    };
    return item.suggested ? { ...row, trailing: translator("viz.sample.suggested") } : row;
  });
}

function ScalesBlock({ translator }: { translator: Translator }) {
  return (
    <Block title={translator("viz.sample.blocks.scales")}>
      <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 text-sm">
        {allKinds.map((k) => {
          const scale = kind(k);
          return (
            <li key={k} className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-flex" style={{ color: scale.color }}>
                <StanceGlyph stance={scale.glyph} />
              </span>
              <span style={{ color: scale.color }}>{kindWord(translator, k, 1)}</span>
              <SwatchLine token={scale.token} />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-4 text-xs text-secondary-foreground">
        <span className="inline-flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((step) => (
            <SwatchBox key={step} token={seq(step)} outlined={step < 3} width={22} height={14} />
          ))}
        </span>
        <span className="inline-flex items-center gap-1">
          {([0, 1, 2] as const).map((step) => (
            <SwatchBox key={step} token={cell(step)} outlined width={22} height={14} />
          ))}
        </span>
      </div>
      <ul className="m-0 grid list-none gap-1 p-0">
        {[3, -2, 0].map((value) => {
          const change = delta(value, { locale: translator.locale });
          const zero = 40;
          return (
            <li
              key={value}
              className="flex items-center gap-2 text-xs tabular-nums text-secondary-foreground"
            >
              <svg aria-hidden="true" width={80} height={12} className="block">
                <line
                  x1={zero}
                  y1={0}
                  x2={zero}
                  y2={12}
                  style={{ stroke: "var(--text-tertiary)", strokeWidth: 1 }}
                />
                {change.token ? (
                  <rect
                    x={change.sign > 0 ? zero : zero - change.length}
                    y={3}
                    width={change.length}
                    height={6}
                    style={{ fill: `var(${change.token})` }}
                  />
                ) : null}
              </svg>
              <span>{change.text}</span>
            </li>
          );
        })}
      </ul>
    </Block>
  );
}

function HeadlinesBlock({ translator }: { translator: Translator }) {
  const names: VizCountName[] = [
    "notes",
    "connections",
    "suggestions",
    "topics",
    "subtopics",
    "andMore",
    "newThisWeek"
  ];
  return (
    <Block title={translator("viz.sample.blocks.headlines")}>
      <table className="w-full border-collapse text-xs text-secondary-foreground">
        <tbody>
          {names.map((name) => (
            <tr key={name} className="border-b border-border last:border-b-0">
              {[0, 1, 2, 40].map((count) => (
                <td key={count} className="py-1 pr-3 tabular-nums">
                  {pluralize(translator, vizHeadlineTemplates[name], count)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Block>
  );
}

type SampleState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; sample: VizSample };

/** The sheet. `load` answers the sample (the screen module's fake `window.app`). */
export function VizPrimitivesSheet({
  translator,
  load: loadSample
}: {
  translator: Translator;
  load: () => Promise<VizSample>;
}) {
  const [state, setState] = useState<SampleState>({ status: "loading" });
  const [view, setView] = useState<ChartView>("chart");
  const measure = useVizMeasure(tableMeasure);
  const fetchSample = useCallback(() => {
    loadSample().then(
      (sample) => setState({ status: "ready", sample }),
      (error: unknown) =>
        setState({
          status: "error",
          message: error instanceof Error ? error.message : String(error)
        })
    );
  }, [loadSample]);
  useEffect(() => {
    fetchSample();
  }, [fetchSample]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    fetchSample();
  }, [fetchSample]);

  const sample = state.status === "ready" ? state.sample : null;
  const layouts = useMemo(() => {
    if (!sample || !measure || sample.neighbours11.length === 0) return null;
    return {
      full: sampleLayout(translator, sample.neighbours11, measure),
      dense: sampleLayout(translator, sample.neighbours40, measure)
    };
  }, [sample, measure, translator]);
  const drift = useMemo(
    () =>
      layouts && measure
        ? labelDrift(measure, [
            ...drawnTexts(layouts.full, false),
            ...drawnTexts(layouts.dense, true)
          ])
        : null,
    [layouts, measure]
  );

  const chartState: ChartState =
    state.status === "error"
      ? {
          status: "error",
          message: translator("viz.states.error"),
          kept: translator("viz.states.errorKept"),
          details: state.message,
          onRetry: retry
        }
      : !sample || !measure
        ? { status: "loading" }
        : sample.neighbours11.length === 0
          ? {
              status: "empty",
              headline: translator("viz.states.emptyHeadline"),
              body: translator("viz.states.emptyBody")
            }
          : { status: "ready" };
  const sheetState = chartState.status === "ready" ? "success" : chartState.status;
  const list = sample?.neighbours11 ?? [];
  const suggestions = list.filter((item) => item.suggested).length;
  const kicker = list.length
    ? translator("viz.sample.kicker", {
        values: { connections: countPhrase(translator, "connections", list.length) }
      })
    : "";
  const headline = list.length
    ? sentenceCase(
        pluralize(
          translator,
          { one: "viz.sample.headlineOne", other: "viz.sample.headlineOther" },
          suggestions,
          {
            suggestions: countPhrase(translator, "suggestions", suggestions),
            connections: countPhrase(translator, "connections", list.length)
          }
        ),
        translator.locale
      )
    : "";
  const rows = rowsOf(translator, list);
  const selectedId = layouts?.full.labels.find((each) => each.selected)?.id ?? null;
  const selected = list.find((item, index) => fixtureId(item, index) === selectedId);

  return (
    <div
      data-surface="viz-primitives"
      data-state={sheetState}
      {...(drift === null ? {} : { "data-label-drift-px": drift.toFixed(2) })}
      className="grid min-w-0 gap-4 bg-background p-6 text-foreground"
    >
      <h1 className="m-0 font-reading text-2xl font-semibold">{translator("viz.sample.title")}</h1>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Block title={translator("viz.sample.blocks.chart")}>
          <ChartFrame
            t={translator}
            label={translator("viz.sample.blocks.chart")}
            kicker={kicker}
            headline={headline}
            standfirst={layouts ? translator("viz.sample.standfirst") : ""}
            state={chartState}
            chart={
              layouts ? <DialSample layout={layouts.full} list={list} label={headline} /> : null
            }
            table={<ReadoutList label={translator("viz.sample.listLabel")} rows={rows} />}
            twin="list"
            view={view}
            onViewChange={setView}
            howToRead={
              <HowToRead
                label={translator("viz.howToRead.label")}
                items={[
                  {
                    id: "decided",
                    mark: <SwatchDot token={kind("supports").token} />,
                    text: translator("viz.sample.decided")
                  },
                  {
                    id: "suggested",
                    mark: <SwatchDot token={kind("supports").token} hollow />,
                    text: translator("viz.sample.suggested")
                  },
                  {
                    id: "ring",
                    mark: <SwatchBox token="--viz-band-1" outlined width={30} height={11} />,
                    text: translator("viz.sample.ring")
                  }
                ]}
              />
            }
            footer={countPhrase(translator, "connections", list.length)}
            skeleton={<DialSkeleton />}
          />
        </Block>
        <Block title={translator("viz.sample.blocks.details")}>
          {selected && layouts ? (
            <Readout
              label={translator("viz.readout.label")}
              kicker={kindWord(translator, stanceOf[selected.kind], 1)}
              title={titleIn(translator.locale, selected.title)}
              path={selected.path.map((place) => placeIn(translator.locale, place))}
              facts={[
                {
                  id: "decided",
                  label: translator("viz.sample.decided"),
                  value: formatCount(translator.locale, list.length - suggestions)
                },
                {
                  id: "suggestions",
                  label: translator("viz.sample.suggested"),
                  value: formatCount(translator.locale, suggestions)
                }
              ]}
            >
              <ReadoutSection
                title={translator("viz.sample.listLabel")}
                count={formatCount(translator.locale, rows.length)}
              >
                <ReadoutList
                  label={translator("viz.sample.listLabel")}
                  rows={rows.slice(0, 5)}
                  selectedId={selectedId}
                />
              </ReadoutSection>
            </Readout>
          ) : null}
          {sample && sample.sparkline.length > 0 ? (
            <Sparkline
              values={sample.sparkline}
              label={translator("viz.sample.sparkline", {
                values: {
                  first: formatCount(translator.locale, sample.sparkline[0] ?? 0),
                  last: formatCount(translator.locale, sample.sparkline.at(-1) ?? 0)
                }
              })}
              lastText={formatCount(translator.locale, sample.sparkline.at(-1) ?? 0)}
              width={240}
            />
          ) : null}
          <figure className="m-0 flex items-center gap-3 text-xs text-secondary-foreground">
            <svg aria-hidden="true" width={48} height={48} viewBox="0 0 48 48" className="block">
              <circle cx={24} cy={24} r={8} style={{ fill: kind("extends").color }} />
              <SvgFocusRing shape={{ kind: "circle", cx: 24, cy: 24, r: 8 }} />
            </svg>
            <figcaption>{translator("viz.sample.focus")}</figcaption>
          </figure>
        </Block>
      </div>
      <Block id="viz-label-board" title={translator("viz.sample.blocks.board")}>
        {layouts ? (
          <>
            <DialSample
              layout={layouts.dense}
              list={sample?.neighbours40 ?? []}
              label={translator("viz.sample.blocks.board")}
              debug
            />
            <HowToRead
              label={translator("viz.howToRead.label")}
              items={[
                {
                  id: "labels",
                  mark: <SwatchLine token="--accent" dashed strokeWidth={1} />,
                  text: translator("viz.sample.debugLabels")
                },
                {
                  id: "marks",
                  mark: <SwatchLine token="--border-strong" strokeWidth={1} />,
                  text: translator("viz.sample.debugMarks")
                },
                {
                  id: "lines",
                  mark: <SwatchLine token="--viz-leader" strokeWidth={1} />,
                  text: translator("viz.sample.debugLines")
                }
              ]}
            />
            {drift !== null ? (
              <p className="m-0 text-xs tabular-nums text-secondary-foreground">
                {translator("viz.sample.drift", {
                  values: {
                    px: new Intl.NumberFormat(translator.locale, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2
                    }).format(drift)
                  }
                })}
              </p>
            ) : null}
          </>
        ) : null}
      </Block>
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <ScalesBlock translator={translator} />
        <HeadlinesBlock translator={translator} />
      </div>
    </div>
  );
}
