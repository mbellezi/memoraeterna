import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator, type Translator } from "@app/i18n";

import { toTopicDiff } from "../__fixtures__/diff-fixtures";
import { tableMeasure } from "../font-metrics";
import { loadDiffInput } from "./__fixtures__/diff-input-fixture";
import { alluvialTexts } from "./alluvial-copy";
import {
  alluvialForm,
  alluvialGeometry,
  layoutAlluvial,
  type AlluvialLayout
} from "./alluvial-layout";
import { alluvialModel, ribbonsAt } from "./alluvial-model";
import { AlluvialChart } from "./AlluvialChart";

const translators: Record<"pt-BR" | "en", Translator> = {
  "pt-BR": createTranslator("pt-BR"),
  en: createTranslator("en")
};
const inputs = {
  "diff-6": { "pt-BR": await loadDiffInput("diff-6"), en: await loadDiffInput("diff-6", "en") },
  "diff-12": { "pt-BR": await loadDiffInput("diff-12"), en: await loadDiffInput("diff-12", "en") }
};

type Variant = keyof typeof inputs;

function build(
  variant: Variant,
  width: number,
  language: "pt-BR" | "en" = "pt-BR",
  plotHeight?: number
) {
  const t = translators[language];
  const model = alluvialModel(toTopicDiff(inputs[variant][language]), {
    unnamed: t("topics.page.unnamed")
  });
  const layout = layoutAlluvial({
    model,
    width,
    measure: tableMeasure,
    locale: t.locale,
    text: alluvialTexts(t, model),
    ...(plotHeight === undefined ? {} : { plotHeight })
  });
  return { model, layout, t };
}

/** The Inbox detail at 1440 (990), the record's figure (896), the Inbox at 960 (510), an inspector (290). */
const widths = [990, 896, 510, 290] as const;
const variants: Variant[] = ["diff-6", "diff-12"];

const fontsOf = (layout: AlluvialLayout) =>
  [
    ...layout.heads,
    ...layout.blocks.flatMap((block) => [
      ...block.lines,
      ...(block.delta ? [block.delta.number] : [])
    ])
  ].flatMap((line) => line.runs.map((run) => run.font));

describe("layoutAlluvial", () => {
  it("chooses its form by width, and the record's geometry in the full form", () => {
    expect(alluvialForm(990)).toBe("full");
    expect(alluvialForm(510)).toBe("compact");
    expect(alluvialForm(290)).toBe("mini");
    const { layout } = build("diff-6", 896);
    const left = layout.blocks.find((b) => b.side === "before")!;
    const right = layout.blocks.find((b) => b.side === "after")!;
    expect(left.x).toBe(alluvialGeometry.leftColumn + alluvialGeometry.labelGap);
    expect(left.width).toBe(14);
    // 348 px of ribbon between the rails, as the record draws them.
    expect(right.x - (left.x + left.width)).toBe(alluvialGeometry.ribbonRecord);
  });

  for (const variant of variants)
    for (const width of widths)
      for (const language of ["pt-BR", "en"] as const)
        it(`${variant} at ${width} (${language}): one scale, every ribbon end on its block, no overlap`, () => {
          const { model, layout } = build(variant, width, language);
          // One scale on both sides: each block's height is its notes times the same k.
          for (const block of layout.blocks) {
            const notes = [...model.before, ...model.after].find((b) => b.key === block.key)!.notes;
            expect(block.height).toBeCloseTo(notes * layout.k, 0);
          }
          // The ribbons that leave or reach a block fill it exactly (the flows sum to it).
          for (const block of [...model.before, ...model.after]) {
            const total = ribbonsAt(model, block).reduce((sum, ribbon) => sum + ribbon.notes, 0);
            expect(total, block.key).toBe(block.notes);
          }
          // No label under a ribbon, over a rail, a bar, a leader or another label (A2, §5.5).
          expect(layout.defects).toEqual([]);
          // No text under 12 px anywhere in the chart.
          for (const font of fontsOf(layout)) expect(font.size).toBeGreaterThanOrEqual(12);
          // Labels stay inside the drawing.
          for (const block of layout.blocks)
            if (block.labelBox) {
              expect(block.labelBox.x0).toBeGreaterThanOrEqual(-0.5);
              expect(block.labelBox.x1).toBeLessThanOrEqual(layout.width + 0.5);
            }
        });

  it("draws Δ bars from a zero tick, on one unit, with the signed number", () => {
    const { layout, model } = build("diff-6", 990);
    const axis = layout.deltaAxis!;
    // 4 px a note while the longest bar keeps to 56 px: diff-6's +16 takes 3.5.
    const largest = Math.max(...model.after.map((b) => Math.abs(b.delta ?? 0)));
    expect(axis.unit).toBe(Math.min(4, alluvialGeometry.deltaMaxBar / largest));
    for (const block of layout.blocks.filter((b) => b.delta)) {
      const value = model.after.find((b) => b.key === block.key)!.delta!;
      const { tick, bar, number } = block.delta!;
      expect(tick.x).toBe(axis.x);
      if (value === 0) expect(bar).toBeNull();
      else {
        expect(bar!.width).toBeCloseTo(Math.abs(value) * axis.unit, 1);
        if (value > 0) expect(bar!.x).toBe(axis.x);
        else expect(bar!.x + bar!.width).toBeCloseTo(axis.x, 1);
        expect(bar!.token).toBe(value > 0 ? "--viz-seq-4" : "--viz-loss-2");
      }
      expect(number.runs[0]!.text).toMatch(/^[+−]?\d/u);
    }
    // diff-12's larger changes share one smaller unit: the longest bar keeps to 56 px.
    const twelve = build("diff-12", 990).layout;
    const longest = Math.max(...twelve.blocks.map((b) => b.delta?.bar?.width ?? 0));
    expect(longest).toBeLessThanOrEqual(alluvialGeometry.deltaMaxBar + 0.1);
  });

  it("prints the provenance in the full form only (compact: the table has it)", () => {
    const full = build("diff-6", 990).layout;
    const medidas = full.blocks.find((b) => b.kind === "new")!;
    const text = medidas.lines.map((line) =>
      line.runs
        .map((run) => run.text)
        .join("")
        .replace(/\u00a0/gu, " ")
    );
    expect(text).toEqual([
      "Medidas de retenção  novo",
      "9 notas",
      "6 de Modelos da curva do esquecimento",
      "e 3 de Tópico sem nome, que sai"
    ]);
    const compact = build("diff-6", 510).layout;
    const small = compact.blocks.find((b) => b.kind === "new")!;
    expect(small.lines).toHaveLength(2);
  });

  it("draws no label in the mini form, and every block keeps a 24 px hit area", () => {
    const { layout } = build("diff-12", 290);
    expect(layout.form).toBe("mini");
    expect(layout.blocks.every((b) => b.lines.length === 0)).toBe(true);
    for (const block of build("diff-6", 990).layout.blocks)
      for (const hit of block.hits.slice(-1)) {
        expect(hit.y1 - hit.y0).toBeGreaterThanOrEqual(alluvialGeometry.hitMin);
        expect(hit.x1 - hit.x0).toBeGreaterThanOrEqual(alluvialGeometry.hitMin);
      }
  });

  it("takes the height the full window offers, never less than its natural height", () => {
    const natural = build("diff-6", 990).layout;
    const tall = build("diff-6", 990, "pt-BR", 640).layout;
    const short = build("diff-6", 990, "pt-BR", 100).layout;
    expect(tall.plotBottom - tall.plotTop).toBe(640);
    expect(short.plotBottom - short.plotTop).toBe(natural.plotBottom - natural.plotTop);
    expect(tall.k).toBeGreaterThan(natural.k);
  });

  it("is deterministic: the same input gives the same layout and the same SVG, byte for byte", () => {
    const a = build("diff-12", 990);
    const b = build("diff-12", 990);
    expect(JSON.stringify(a.layout)).toBe(JSON.stringify(b.layout));
    const svg = () =>
      renderToStaticMarkup(
        <AlluvialChart
          layout={a.layout}
          label="x"
          describe={(key) => key}
          fullName={(key) => key}
          selectedKey={null}
          onSelect={() => undefined}
          onActive={() => undefined}
          activeKey={null}
        />
      );
    const first = svg();
    expect(svg()).toBe(first);
    // The moved ribbons are drawn last, over the quiet ones.
    const order = [...first.matchAll(/data-ribbon="(\w+)"/gu)].map((m) => m[1]);
    expect(order.lastIndexOf("stay")).toBeLessThan(order.indexOf("moved"));
    expect(first).toContain('data-block="fold"');
  });
});
