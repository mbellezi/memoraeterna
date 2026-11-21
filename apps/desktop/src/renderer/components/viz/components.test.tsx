import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { toAnnouncement, VizAnnouncer } from "./announcer";
import { cursorStep, useChartCursor } from "./chart-cursor";
import { ChartFrame, type ChartState } from "./chart-frame";
import { tableMeasure } from "./font-metrics";
import { growShape, SvgFocusRing } from "./focus-ring";
import { HowToRead, SwatchDot } from "./how-to-read";
import { Readout, ReadoutBars, ReadoutList } from "./readout";
import { Sparkline, sparklinePaths } from "./sparkline";
import {
  DialSample,
  fullSample,
  labelDrift,
  sampleLayout,
  VizPrimitivesSheet
} from "./viz-primitives-sheet";

const pt = createTranslator("pt-BR", { missingKeyBehavior: "throw" });
const en = createTranslator("en", { missingKeyBehavior: "throw" });

function frame(state: ChartState, view: "chart" | "table" = "chart") {
  return renderToStaticMarkup(
    <ChartFrame
      t={pt}
      label="Conexões"
      kicker="11 conexões"
      headline="3 sugestões aguardam decisão"
      standfirst="Mais perto do centro, mais forte."
      state={state}
      chart={<svg data-chart="" />}
      table={<ul data-twin="" />}
      twin="list"
      view={view}
      onViewChange={() => undefined}
      howToRead={<HowToRead label="Como ler" items={[{ id: "a", text: "decidida" }]} />}
      footer="11 conexões"
    />
  );
}

describe("the chart frame owns the chart's four states (D17)", () => {
  it("loading: a busy status region, no chart, no alert", () => {
    const html = frame({ status: "loading" });
    expect(html).toContain('data-viz-state="loading"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("data-chart");
    expect(html).not.toContain('role="alert"');
  });

  it("empty: the why and the what to do, no busy region", () => {
    const html = frame({ status: "empty", headline: "Nada ainda", body: "Importe uma fonte." });
    expect(html).toContain('data-viz-state="empty"');
    expect(html).toContain("Nada ainda");
    expect(html).not.toContain('aria-busy="true"');
    expect(html).not.toContain('role="alert"');
  });

  it("error: an alert with the retry", () => {
    const html = frame({ status: "error", message: "Não deu para ler.", onRetry: () => undefined });
    expect(html).toContain('data-viz-state="error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain(pt("shell.actions.retry"));
    expect(html).not.toContain("data-chart");
  });

  it("ready: the chart, the how-to-read line and the switch to the twin; the twin on demand", () => {
    const chart = frame({ status: "ready" });
    expect(chart).toContain("data-chart");
    expect(chart).toContain("data-viz-how-to-read");
    expect(chart).toContain(pt("viz.chart.showList"));
    expect(chart).toContain("11 CONEXÕES");
    const twin = frame({ status: "ready" }, "table");
    expect(twin).toContain("data-twin");
    expect(twin).not.toContain("data-chart");
    expect(twin).toContain(pt("viz.chart.showChart"));
    // The switch names its action; it is not also a pressed toggle (S6).
    expect(twin).not.toContain("aria-pressed");
  });

  it("keeps the kicker and headline in empty and error, and its live region in every state", () => {
    for (const state of [
      { status: "empty", headline: "Esta nota ainda não tem conexões" },
      { status: "error", message: "Não deu.", onRetry: () => undefined },
      { status: "loading" },
      { status: "ready" }
    ] as const satisfies readonly ChartState[]) {
      const html = frame(state);
      expect(html, state.status).toContain('data-viz-announcer=""');
      if (state.status === "empty" || state.status === "error") {
        expect(html).toContain("11 CONEXÕES");
        expect(html).toContain("3 sugestões aguardam decisão");
      }
    }
  });
});

describe("the live region speaks on mount and on a repeated sentence (S7)", () => {
  it("renders empty first, so a region mounted with a sentence still speaks it", () => {
    const html = renderToStaticMarkup(<VizAnnouncer announcement="apoia esta nota" />);
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain("apoia esta nota");
  });

  it("gives a repeated sentence a new event id", () => {
    expect(toAnnouncement("a")).toEqual({ id: "a", text: "a" });
    expect(toAnnouncement({ id: "n1:2", text: "a" })).toEqual({ id: "n1:2", text: "a" });
    expect(toAnnouncement("")).toBeNull();
    expect(toAnnouncement(null)).toBeNull();
  });
});

describe("the chart cursor: one tab stop, arrows, Home and End, Enter, Esc (N7)", () => {
  const ids = ["a", "b", "c"];
  it("moves along the reading order without wrapping", () => {
    expect(cursorStep(ids, null, "ArrowRight")).toEqual({ kind: "move", id: "a" });
    expect(cursorStep(ids, "a", "ArrowDown")).toEqual({ kind: "move", id: "b" });
    expect(cursorStep(ids, "c", "ArrowRight")).toEqual({ kind: "move", id: "c" });
    expect(cursorStep(ids, "b", "ArrowLeft")).toEqual({ kind: "move", id: "a" });
    expect(cursorStep(ids, "a", "ArrowUp")).toEqual({ kind: "move", id: "a" });
    expect(cursorStep(ids, "b", "Home")).toEqual({ kind: "move", id: "a" });
    expect(cursorStep(ids, "a", "End")).toEqual({ kind: "move", id: "c" });
  });

  it("selects with Enter or Space, clears with Esc, ignores other keys and stale ids", () => {
    expect(cursorStep(ids, "b", "Enter")).toEqual({ kind: "select", id: "b" });
    expect(cursorStep(ids, "b", " ")).toEqual({ kind: "select", id: "b" });
    expect(cursorStep(ids, "gone", "Enter")).toEqual({ kind: "select", id: "a" });
    expect(cursorStep(ids, "b", "Escape")).toEqual({ kind: "clear" });
    expect(cursorStep(ids, "b", "x")).toEqual({ kind: "none" });
    expect(cursorStep([], null, "ArrowRight")).toEqual({ kind: "none" });
  });

  it("makes the first mark the only tab stop before the chart is entered", () => {
    function Marks() {
      const cursor = useChartCursor({ ids, onSelect: () => undefined });
      return (
        <svg>
          {ids.map((id) => {
            const props = cursor.itemProps(id);
            return (
              <g
                key={id}
                data-id={id}
                tabIndex={props.tabIndex}
                data-cursor={props["data-cursor"]}
              />
            );
          })}
        </svg>
      );
    }
    const html = renderToStaticMarkup(<Marks />);
    expect(html.match(/tabindex="0"/gu)).toHaveLength(1);
    expect(html).toContain('data-id="a" tabindex="0"');
    expect(html.match(/tabindex="-1"/gu)).toHaveLength(2);
  });
});

describe("the readout, the how-to-read line, the focus ring and the sparkline", () => {
  it("the readout is a labelled region with a polite live region; the selected row is marked", () => {
    const html = renderToStaticMarkup(
      <Readout
        label="Leitura"
        kicker="apoio"
        title="Um título longo"
        path={["A", "B"]}
        announcement="selecionada"
      >
        <ReadoutList
          label="Lista"
          rows={[
            { id: "a", title: "Primeira", lead: <SwatchDot token="--stance-supports" /> },
            { id: "b", title: "Segunda", trailing: "sugerida" }
          ]}
          selectedId="b"
        />
        <ReadoutBars label="Barras" bars={[{ id: "x", label: "x", value: 3, text: "3" }]} />
      </Readout>
    );
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("A › B");
    expect(html).toContain("Primeira");
    expect(html).toContain('aria-current="true"');
    expect(html).toContain("var(--stance-supports)");
  });

  it("a how-to-read item keeps its separator with it", () => {
    const html = renderToStaticMarkup(
      <HowToRead
        label="Como ler"
        items={[
          { id: "a", text: "um" },
          { id: "b", text: "dois" }
        ]}
      />
    );
    expect(html).toContain("um ·");
    expect(html).not.toContain("dois ·");
  });

  it("the focus ring is the accent outside a gap, 2 px out from the shape", () => {
    const html = renderToStaticMarkup(
      <svg>
        <SvgFocusRing shape={{ kind: "circle", cx: 10, cy: 10, r: 4 }} />
      </svg>
    );
    expect(html).toContain("var(--accent)");
    expect(growShape({ kind: "circle", cx: 0, cy: 0, r: 4 }, 2)).toEqual({
      kind: "circle",
      cx: 0,
      cy: 0,
      r: 6
    });
  });

  it("the sparkline draws an area and a line, named in words", () => {
    const paths = sparklinePaths([1, 3, 2], 100, 20, 2);
    expect(paths.line.startsWith("M")).toBe(true);
    const html = renderToStaticMarkup(<Sparkline values={[1, 3, 2]} label="3 dias" lastText="2" />);
    expect(html).toContain('aria-label="3 dias"');
    expect(html).toContain("var(--viz-seq-4)");
    expect(html).toContain("var(--viz-seq-1)");
  });
});

describe("determinism (A7): two renders of the same input are the same bytes", () => {
  it("the sample dial, at 11 and at 40 with the debug overlay", () => {
    for (const translator of [pt, en])
      for (const list of [fullSample.neighbours11, fullSample.neighbours40]) {
        const render = () =>
          renderToStaticMarkup(
            <DialSample
              layout={sampleLayout(translator, list, tableMeasure)}
              list={list}
              label="dial"
              measure={tableMeasure}
              debug={list.length > 12}
            />
          );
        const first = render();
        expect(first.length).toBeGreaterThan(2000);
        expect(render()).toBe(first);
        // Layout coordinates carry one decimal at most (the shared 16-unit glyphs keep their own
        // drawing coordinates, so they are left out of this count).
        const layoutOnly = first.replace(/<svg[^>]*viewBox="0 0 16 16"[^>]*>.*?<\/svg>/gsu, "");
        expect(layoutOnly.match(/[a-zA-Z-]+="-?\d+\.\d{2,}"/gu) ?? []).toEqual([]);
        // The arrow is a path, never a character a system font draws (C2-06).
        expect(first).not.toContain("↗");
      }
  });

  it("draws every kind header with its glyph in the slot the sweep reserved (C1-3)", () => {
    for (const list of [fullSample.neighbours11, fullSample.neighbours40]) {
      const layout = sampleLayout(pt, list, tableMeasure);
      const html = renderToStaticMarkup(
        <DialSample layout={layout} list={list} label="dial" measure={tableMeasure} />
      );
      const headers = html.match(/data-viz-header="/gu) ?? [];
      const glyphs = html.match(/data-viz-header-glyph=""/gu) ?? [];
      expect(headers.length).toBe(layout.headers.length);
      expect(glyphs.length).toBe(layout.headers.length);
      for (const header of layout.headers) {
        const x = header.side === "R" ? header.x : header.box.x0;
        expect(html).toContain(`translate(${Math.round(x * 10) / 10} `);
      }
      // Leaders are --viz-leader at every density: the sample draws no spokes.
      expect(html).toContain("var(--viz-leader)");
      expect(html).not.toMatch(/<line[^>]*stroke:var\(--thread\)/u);
    }
  });

  it("names the headers with the record's relational phrases (C1-6)", () => {
    const layout = sampleLayout(pt, fullSample.neighbours11, tableMeasure);
    const texts = layout.headers.map((header) => header.text);
    expect(texts).toContain("apoiam esta nota · 4");
    expect(texts.some((text) => text.startsWith("esta nota depende de "))).toBe(true);
  });

  it("the sample has no defect in either language, and the table measures no drift against itself", () => {
    for (const translator of [pt, en]) {
      const layout = sampleLayout(translator, fullSample.neighbours11, tableMeasure);
      expect(layout.defects).toEqual([]);
      const dense = sampleLayout(translator, fullSample.neighbours40, tableMeasure);
      expect(dense.defects).toEqual([]);
    }
    expect(
      labelDrift(tableMeasure, [
        { text: "apoio · 4", font: { family: "ui", size: 13, weight: 400 } }
      ])
    ).toBe(0);
    expect(
      labelDrift(
        (text, font) => tableMeasure(text, font) + 1.5,
        [{ text: "a", font: { family: "ui", size: 13, weight: 400 } }]
      )
    ).toBeCloseTo(1.5, 9);
  });

  it("the sheet's first paint is the loading state, the same twice", () => {
    const render = () =>
      renderToStaticMarkup(
        <VizPrimitivesSheet translator={pt} load={() => new Promise(() => undefined)} />
      );
    const first = render();
    expect(first).toContain('data-surface="viz-primitives"');
    expect(first).toContain('data-state="loading"');
    expect(first).not.toContain("data-label-drift-px");
    expect(render()).toBe(first);
  });
});
