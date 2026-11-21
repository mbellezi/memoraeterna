import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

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
              debug={list.length > 12}
            />
          );
        const first = render();
        expect(first.length).toBeGreaterThan(2000);
        expect(render()).toBe(first);
        // Coordinates carry one decimal at most.
        expect(first).not.toMatch(/="-?\d+\.\d{2,}"/u);
      }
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
