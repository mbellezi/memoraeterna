import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { toAnnouncement, VizAnnouncer } from "./announcer";
import { cursorStep, useChartCursor } from "./chart-cursor";
import { ChartFrame, type ChartState } from "./chart-frame";
import {
  contextMeasure,
  layoutMeasure,
  tableMeasure,
  type MeasureText,
  type VizFont,
  type VizMeasureState
} from "./font-metrics";
import { growShape, SvgFocusRing } from "./focus-ring";
import { countPhrase } from "./headline";
import { HowToRead, SwatchDot, SwatchKindMark } from "./how-to-read";
import { boxesOverlap, distanceToBox, segmentLengthInBox } from "./label-board";
import { Readout, ReadoutBars, ReadoutList } from "./readout";
import { bandWords, delta, kind, kindOrder } from "./scales";
import { Sparkline, sparklinePaths } from "./sparkline";
import {
  DialSample,
  emptySample,
  fullSample,
  labelDrift,
  ringWordsOf,
  sampleFrameHeight,
  sampleLayout,
  standfirstOf,
  VizPrimitivesSheet,
  type VizSample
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

  it("a how-to-read separator starts its item and sits in the clipped gutter, never ending a line (round 4, item 9)", () => {
    const html = renderToStaticMarkup(
      <HowToRead
        label="Como ler"
        items={[
          { id: "a", text: "um" },
          { id: "b", text: "dois" }
        ]}
      />
    );
    // No item's words end on a separator.
    expect(html).not.toMatch(/(um|dois) ·/u);
    // Each item draws its dot in its own left padding; the row is shifted into a clipping box by
    // that padding, so the dot of an item that starts a line is cut off.
    const items = html.match(
      /data-viz-how-to-read-item=""><span aria-hidden="true" class="absolute left-1\.5" data-viz-separator="">·<\/span>/gu
    );
    expect(items).toHaveLength(2);
    expect(html).toContain(
      'class="min-w-0 flex-1 overflow-hidden"><span class="-ml-4 flex flex-wrap'
    );
    expect(html).toContain("pl-4");
  });

  it("a lead sentence is its own wrapping item and the swatch after it is joined without a dot (T233 V2)", () => {
    const html = renderToStaticMarkup(
      <HowToRead
        label="Como ler"
        items={[
          { id: "lead", text: "altura = notas · cor = % nova em 7 dias:" },
          { id: "none", joined: true, mark: <span>▢</span>, text: "nenhuma" },
          { id: "next", mark: <span>■</span>, text: "15% ou mais" }
        ]}
      />
    );
    // Two dots: the lead's (clipped at the line's start) and the third item's; none before "▢".
    expect(html.match(/data-viz-separator=""/gu)).toHaveLength(2);
    // Every item wraps in the box instead of running past its edge: the lead, and an item with a
    // mark whose words alone are wider than the line (T233 V2 round 2: the Grafo's topic line was
    // cut at 1440 px); the mark itself never shrinks.
    expect(
      html.match(
        /max-w-full min-w-0 items-center[^"]*\[text-wrap:pretty\]" data-viz-how-to-read-item=""/gu
      )
    ).toHaveLength(3);
    expect(html).not.toContain("whitespace-nowrap");
    expect(html.match(/inline-flex shrink-0 items-center/gu)).toHaveLength(2);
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

describe("the primitives sheet, round 3 of the review", () => {
  const sheet = (translator = pt, preloaded: VizSample | Error = fullSample) =>
    renderToStaticMarkup(
      <VizPrimitivesSheet
        translator={translator}
        load={() => new Promise(() => undefined)}
        preloaded={preloaded}
      />
    );
  const stanceOfKind = {
    sup: "supports",
    ext: "extends",
    exa: "example_of",
    dep: "depends_on",
    rel: "related",
    con: "contradicts"
  } as const;

  it("every mark of the 11-neighbour sample carries its kind glyph; the dense board draws dots (item 1)", () => {
    for (const translator of [pt, en]) {
      const list = fullSample.neighbours11;
      const html = renderToStaticMarkup(
        <DialSample
          layout={sampleLayout(translator, list, tableMeasure)}
          list={list}
          label="dial"
          measure={tableMeasure}
        />
      );
      const marks = [...html.matchAll(/data-viz-mark="([a-z_]+)"/gu)].map((match) => match[1]);
      const glyphs = [...html.matchAll(/data-viz-mark-glyph="([a-z_]+)"/gu)].map(
        (match) => match[1]
      );
      expect(marks).toHaveLength(list.length);
      expect(glyphs).toEqual(marks);
      expect([...marks].sort()).toEqual(list.map((item) => stanceOfKind[item.kind]).sort());
      expect(html.match(/data-viz-mark-hollow=""/gu) ?? []).toHaveLength(
        list.filter((item) => item.suggested).length
      );
      const dense = fullSample.neighbours40;
      const board = renderToStaticMarkup(
        <DialSample
          layout={sampleLayout(translator, dense, tableMeasure)}
          list={dense}
          label="board"
          measure={tableMeasure}
        />
      );
      expect(board).not.toContain("data-viz-mark=");
    }
    // The primitive knocks the glyph out in the sheet colour, and draws it in the hue when hollow.
    const solid = renderToStaticMarkup(<SwatchKindMark kind="extends" />);
    expect(solid).toContain("color:var(--surface-raised)");
    const hollow = renderToStaticMarkup(<SwatchKindMark kind="extends" hollow />);
    expect(hollow).toMatch(/color:var\(--stance-[a-z-]+\)/u);
  });

  it("stands each header on its column's text edge, at 11 and at 40 (item 2)", () => {
    for (const translator of [pt, en])
      for (const list of [fullSample.neighbours11, fullSample.neighbours40]) {
        const layout = sampleLayout(translator, list, tableMeasure);
        expect(layout.defects).toEqual([]);
        for (const header of layout.headers) {
          const first = layout.labels.find(
            (label) => label.groupId === header.groupId && label.side === header.side
          )!;
          expect(header.x).toBe(first.x);
          // The words' edge meets the labels' edge: left on the right side, right on the left.
          if (header.side === "R") expect(header.box.x0).toBe(first.box.x0);
          else expect(header.box.x1).toBe(first.box.x1);
        }
      }
  });

  it("the reading panel shows what its count says: five rows and 'e mais 6 · Ver como lista' (item 3)", () => {
    for (const translator of [pt, en]) {
      const html = sheet(translator);
      const label = translator("viz.sample.listLabel");
      const start = html.indexOf(`<ul aria-label="${label}"`);
      expect(start).toBeGreaterThan(0);
      const list = html.slice(start, html.indexOf("</ul>", start));
      const shown = (list.match(/<li /gu) ?? []).length;
      const more = /data-viz-readout-more="">(.*?)<\/p>/su.exec(html)?.[1] ?? "";
      const rest = fullSample.neighbours11.length - shown;
      expect(shown).toBe(5);
      expect(more).toContain(countPhrase(translator, "andMore", rest));
      expect(more).toContain(translator("viz.chart.showList"));
      expect(html).toContain(`${label} · ${fullSample.neighbours11.length}<`);
    }
  });

  it("the standfirst adds to the headline in five languages, zero parts dropped (item 4)", () => {
    const list = fullSample.neighbours11;
    const decidedOnly = list.filter((item) => !item.suggested);
    const sameBranch = list.filter((item) => item.path[0] === list[0]!.path[0]);
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale, { missingKeyBehavior: "throw" });
      const full = standfirstOf(t, list);
      const pendingWord = t("viz.sample.pending", { values: { kinds: "" } }).trim();
      expect(full, locale).toContain(pendingWord);
      // It never repeats the headline's "N sugestões aguardam decisão".
      expect(full).not.toContain(countPhrase(t, "suggestions", 3));
      expect(full).toMatch(/\.$/u);
      // No suggestion pending: no "pendentes" part.
      expect(standfirstOf(t, decidedOnly)).not.toContain(pendingWord);
      expect(standfirstOf(t, decidedOnly).length).toBeGreaterThan(1);
      // No other branch: no "ligada a 0 outros ramos".
      const noBranch = standfirstOf(t, sameBranch);
      expect(noBranch).not.toMatch(/(^|\s)0(\s|$)/u);
      expect(noBranch).not.toBe(full);
      expect(standfirstOf(t, [])).toBe("");
    }
    expect(standfirstOf(pt, list)).toBe(
      "Apoiada por 3 notas e ligada a 2 outros ramos; pendentes: 1 apoio, 1 exemplo, 1 contradição."
    );
  });

  it("in empty and error no card claims a drawing it does not show (item 6)", () => {
    for (const translator of [pt, en]) {
      const empty = sheet(translator, emptySample);
      const failed = sheet(translator, new Error("offline"));
      expect(empty).toContain('data-state="empty"');
      expect(failed).toContain('data-state="error"');
      for (const [html, key] of [
        [empty, "viz.sample.stateEmpty"],
        [failed, "viz.sample.stateError"]
      ] as const) {
        expect(html).not.toContain(translator("viz.sample.boardNote"));
        // The board card and the reading card each say it.
        expect(html.split(translator(key)).length - 1).toBe(2);
      }
      const ready = sheet(translator);
      expect(ready).toContain(translator("viz.sample.boardNote"));
      expect(ready).not.toContain("data-viz-state-line");
    }
  });
});

describe("the primitives sheet, round 4 of the review: a newcomer's key", () => {
  const sheet = (translator = pt, preloaded?: VizSample | Error) =>
    renderToStaticMarkup(
      <VizPrimitivesSheet
        translator={translator}
        load={() => new Promise(() => undefined)}
        {...(preloaded === undefined ? {} : { preloaded })}
      />
    );
  /** The frame's own "Como ler" line (the first one on the sheet). */
  const frameKey = (html: string) => {
    const start = html.indexOf("data-viz-how-to-read");
    return html.slice(start, html.indexOf("</p>", start));
  };

  it("keys decided as the solid disc with its glyph and suggested as an open ring (item 1)", () => {
    for (const translator of [pt, en]) {
      const key = frameKey(sheet(translator, fullSample));
      const marks = key.match(/data-viz-mark="[a-z_]+"/gu) ?? [];
      expect(marks).toHaveLength(2);
      // One glyph only (the decided disc's), and one hollow mark (the suggestion) without one.
      expect(key.match(/data-viz-mark-glyph=/gu) ?? []).toHaveLength(1);
      expect(key.match(/data-viz-mark-hollow=""/gu) ?? []).toHaveLength(1);
      expect(key).toContain(translator("viz.sample.decided"));
      expect(key).toContain(translator("viz.sample.suggested"));
    }
    const ring = renderToStaticMarkup(<SwatchKindMark kind="supports" hollow glyph={false} />);
    expect(ring).not.toContain("data-viz-mark-glyph");
    // An open ring: no fill of its own, so the ring is what is read, in a key as in a list row (T233 V2).
    expect(ring).toContain("fill:none;stroke:var(--stance-supports)");
  });

  it("names the confidence bands in the key and on the dial, clear of every mark and leader (item 2)", () => {
    for (const translator of [pt, en]) {
      const html = sheet(translator, fullSample);
      const words = bandWords(translator);
      // ONE strip of three joined cells, each holding its word, in both keys of the sheet.
      const strips = html.split('data-viz-band-strip=""').slice(1);
      expect(strips).toHaveLength(2);
      for (const strip of strips) {
        const cells = [...strip.matchAll(/background:var\((--[a-z0-9-]+)\)[^>]*>([^<]*)</gu)]
          .slice(0, 3)
          .map((match) => [match[1], match[2]]);
        expect(cells).toEqual([
          ["--viz-band-1", words[0]],
          ["--viz-band-2", words[1]],
          ["--surface-raised", words[2]]
        ]);
      }
      // A screen reader hears the three words with the key item (round 5, B6).
      expect(html).toContain(`<span class="sr-only">${words.join(", ")}: </span>`);
    }
    // On the dial, in every interface language: near 12 o'clock and clear of everything drawn;
    // one form at both densities, "confiança" over the disc (round 5, C3).
    for (const code of supportedLanguageCodes) {
      const translator = createTranslator(code, { missingKeyBehavior: "throw" });
      const words = bandWords(translator);
      for (const list of [fullSample.neighbours11, fullSample.neighbours40]) {
        const dense = list.length > 12;
        const layout = sampleLayout(translator, list, tableMeasure);
        const ringWords = ringWordsOf(translator, dense, tableMeasure, layout);
        expect(ringWords.map((word) => word.text)).toEqual([
          ...words,
          translator("viz.bands.confidenceWord")
        ]);
        expect(ringWords.map((word) => word.fill)).toEqual([
          "--viz-band-1",
          "--viz-band-2",
          "--surface-raised",
          "--surface-raised"
        ]);
        expect(ringWords.map((word) => word.defect)).toEqual([null, null, null, null]);
        // In the captured languages every word's ink keeps 12 px from the nearest mark.
        if (code === "pt-BR" || code === "en")
          for (const word of ringWords)
            for (const mark of layout.marks)
              expect(
                distanceToBox(mark, word.ink) - mark.outer,
                `${code} ${word.text} / ${mark.id}`
              ).toBeGreaterThanOrEqual(12);
        for (const word of ringWords) {
          expect(Math.abs(word.x - 544), `${code} ${word.text}`).toBeLessThanOrEqual(48);
          for (const mark of layout.marks)
            expect(distanceToBox(mark, word.box), `${word.text} / ${mark.id}`).toBeGreaterThan(
              mark.outer + 2
            );
          for (const leader of layout.leaders)
            expect(segmentLengthInBox(leader, word.box, 2), `${word.text} / ${leader.id}`).toBe(0);
          for (const other of [...layout.labels, ...layout.headers])
            expect(boxesOverlap(word.box, other.box, 2)).toBe(false);
        }
        const drawn = renderToStaticMarkup(
          <DialSample
            layout={layout}
            list={list}
            label="dial"
            measure={tableMeasure}
            ringWords={ringWords}
          />
        );
        expect(drawn.match(/data-viz-ring-word=""/gu)).toHaveLength(ringWords.length);
        expect(drawn).toContain("fill:var(--text-tertiary)");
      }
    }
  });

  it("reserves the frame's height in all four states, the same number (item 3)", () => {
    const states: ChartState[] = [
      { status: "loading" },
      { status: "empty", headline: "Nada", body: "Ainda nada." },
      { status: "error", message: "Falhou.", kept: "Seus dados ficam.", onRetry: () => undefined },
      { status: "ready" }
    ];
    for (const state of states) {
      const html = renderToStaticMarkup(
        <ChartFrame
          t={pt}
          label="Conexões"
          kicker="k"
          headline="h"
          state={state}
          chart={<svg data-chart="" />}
          table={<ul data-twin="" />}
          twin="list"
          view="chart"
          onViewChange={() => undefined}
          reservedHeight={700}
        />
      );
      expect(/<figure[^>]*style="min-height:700px"/u.test(html), state.status).toBe(true);
    }
    // Without the prop nothing is reserved (other callers unchanged).
    expect(frame({ status: "ready" })).not.toContain("min-height");
    // The sheet reserves the same height in its four states.
    for (const preloaded of [undefined, emptySample, new Error("offline"), fullSample]) {
      const html = sheet(pt, preloaded);
      expect(html).toContain(`style="min-height:${sampleFrameHeight}px"`);
    }
  });

  it("draws a change in the record's delta tokens, never a relation kind's hue (item 6)", () => {
    // Round 5, B3: a French thousands group is a no-break space, never U+202F.
    expect(delta(12345, { locale: "fr" }).text).toBe("+12 345");
    const kindTokens = new Set(kindOrder.map((k) => kind(k).token));
    for (const value of [5, -5]) {
      const token = delta(value, { locale: "pt-BR" }).token!;
      expect(kindTokens.has(token)).toBe(false);
      expect(token).toMatch(/^--viz-(seq|loss)-\d$/u);
    }
    // Design §5.5 table (f6-visualizations.md:713): "seq-4 gain / loss-2 loss".
    expect(delta(1, { locale: "en" }).token).toBe("--viz-seq-4");
    expect(delta(-1, { locale: "en" }).token).toBe("--viz-loss-2");
  });
});

describe("round 5 of the review: the table decides, one live region, states that look intended", () => {
  const sheet = (translator = pt, preloaded?: VizSample | Error, measureState?: VizMeasureState) =>
    renderToStaticMarkup(
      <VizPrimitivesSheet
        translator={translator}
        load={() => new Promise(() => undefined)}
        {...(preloaded === undefined ? {} : { preloaded })}
        {...(measureState === undefined ? {} : { measureState })}
      />
    );
  /** A canvas 3 % off the table, whose cache can be warmed. */
  const offCanvas = () =>
    contextMeasure({
      font: "",
      measureText(text: string) {
        // The context's font is "<weight> <size>px <family>": measure as the table at 3 % more.
        const [weight, size] = this.font.split(" ");
        const font: VizFont = {
          family: this.font.includes("Serif") ? "reading" : "ui",
          size: Number.parseFloat(size!),
          weight: Number(weight) as VizFont["weight"]
        };
        return { width: tableMeasure(text, font) * 1.03 };
      }
    });
  const layoutsWith = (measure: MeasureText, translator = pt) =>
    [fullSample.neighbours11, fullSample.neighbours40].map((list) => {
      const layout = sampleLayout(translator, list, measure);
      return JSON.stringify({
        layout,
        words: ringWordsOf(translator, list.length > 12, measure, layout)
      });
    });

  it("lays out the 11 and 40 samples by the table whatever the canvas measures (A1)", () => {
    for (const translator of [pt, en]) {
      const table = layoutsWith(tableMeasure, translator);
      // The canvas is 3 % off: the layout is the table's, byte for byte.
      expect(layoutsWith(layoutMeasure(offCanvas()), translator)).toEqual(table);
      // A cold and a warm canvas cache give the same layout.
      const warm = offCanvas();
      for (const item of fullSample.neighbours40)
        warm(item.title, { family: "ui", size: 12, weight: 400 });
      expect(layoutsWith(layoutMeasure(warm), translator)).toEqual(table);
      // Not one string of the sample reaches the canvas, the arrow's wrap candidates included.
      const refuse: MeasureText = (text) => {
        throw new Error(`the canvas measured "${text}"`);
      };
      expect(layoutsWith(layoutMeasure(refuse), translator)).toEqual(table);
      // The same neighbours in another input order give the same placed labels (the fixture's ids
      // carry the input index, so a label is compared by what it draws and where).
      const placed = (list: readonly (typeof fullSample.neighbours11)[number][]) =>
        JSON.stringify(
          sampleLayout(translator, list, tableMeasure).labels.map((label) => ({
            ...label,
            id: null
          }))
        );
      for (const list of [fullSample.neighbours11, fullSample.neighbours40])
        expect(placed([...list].reverse())).toBe(placed(list));
    }
  });

  it("says 'unmeasured' and reports the error state when the canvas failed (B7)", () => {
    const html = sheet(pt, fullSample, { measure: tableMeasure, probe: null, source: "failed" });
    expect(html).toContain('data-label-drift-px="unmeasured"');
    expect(html).toContain('data-state="error"');
    expect(html).toContain(pt("viz.sample.driftUnmeasured"));
    // A server render (no canvas by design) is measured: 0.00 against the table.
    expect(sheet(pt, fullSample)).toContain('data-label-drift-px="0.00"');
  });

  it("mounts one live region in a frame: a Readout inside it mounts none (B5)", () => {
    const html = renderToStaticMarkup(
      <ChartFrame
        t={pt}
        label="Conexões"
        kicker="k"
        headline="h"
        state={{ status: "ready" }}
        chart={<Readout label="Leitura" title="Uma nota" announcement="Uma nota, apoio" />}
        table={<ul />}
        twin="list"
        view="chart"
        onViewChange={() => undefined}
        announcement="Uma nota, apoio"
      />
    );
    expect(html.match(/data-viz-announcer=""/gu)).toHaveLength(1);
    // Outside a frame the readout speaks for itself.
    expect(
      renderToStaticMarkup(<Readout label="Leitura" announcement="Uma nota" />).match(
        /data-viz-announcer=""/gu
      )
    ).toHaveLength(1);
  });

  it("centres empty and error over the bare dial, and the reading card's line over bare rows (C1)", () => {
    for (const preloaded of [emptySample, new Error("offline")]) {
      const html = sheet(pt, preloaded);
      expect(html).toContain("data-viz-state-body");
      expect(html).toMatch(/data-viz-backdrop=""[^>]*>.*data-viz-dial-backdrop/u);
      expect(html).toContain(
        'aria-hidden="true" class="pointer-events-none absolute inset-0 grid place-items-center'
      );
      expect(html).toContain("data-viz-list-backdrop");
      // The dial's bare shape uses the skeleton's fills, never a band's.
      const backdrop = html.slice(html.indexOf("data-viz-dial-backdrop"));
      expect(backdrop.slice(0, backdrop.indexOf("</svg>"))).not.toContain("--viz-band");
    }
    expect(sheet(pt, fullSample)).not.toContain("data-viz-dial-backdrop");
    // Without a backdrop a frame keeps its state at the body's left, as before.
    expect(frame({ status: "empty", headline: "Nada" })).not.toContain("data-viz-state-body");
  });

  it("says what the headline models are for (C5), in every language", () => {
    for (const code of supportedLanguageCodes) {
      const translator = createTranslator(code, { missingKeyBehavior: "throw" });
      expect(sheet(translator, fullSample)).toContain(translator("viz.sample.headlinesNote"));
    }
  });
});
