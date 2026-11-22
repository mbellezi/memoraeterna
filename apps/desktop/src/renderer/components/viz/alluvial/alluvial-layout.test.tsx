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

/** Every label overlaps its block's vertical extent widened by 12 px (round 2, B5). */
function expectLabelsOnTheirBlocks(layout: AlluvialLayout) {
  for (const block of layout.blocks) {
    if (!block.labelBox) continue;
    expect(block.labelBox.y1, block.key).toBeGreaterThanOrEqual(block.y - 12);
    expect(block.labelBox.y0, block.key).toBeLessThanOrEqual(block.y + block.drawn + 12);
  }
}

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
    // At least the record's 348 px of ribbon between the rails; the right labels' slack adds to it.
    expect(right.x - (left.x + left.width)).toBeGreaterThanOrEqual(alluvialGeometry.ribbonRecord);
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
          expectLabelsOnTheirBlocks(layout);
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
      // A row with no change prints "0" and draws no stub (round 2, B6).
      if (value === 0) {
        expect(bar).toBeNull();
        expect(tick).toBeNull();
      } else {
        expect(tick!.x).toBe(axis.x);
        expect(bar!.width).toBeCloseTo(Math.abs(value) * axis.unit, 1);
        if (value > 0) expect(bar!.x).toBe(axis.x);
        else expect(bar!.x + bar!.width).toBeCloseTo(axis.x, 1);
        // Gain and loss in their own tokens, apart in lightness; not the ribbon's step.
        expect(bar!.token).toBe(value > 0 ? "--viz-seq-5" : "--viz-loss-1");
      }
      expect(number.runs[0]!.text).toMatch(/^[+−]?\d/u);
    }
    // diff-12's larger changes share one smaller unit: the longest bar keeps to 56 px.
    const twelve = build("diff-12", 990).layout;
    const longest = Math.max(...twelve.blocks.map((b) => b.delta?.bar?.width ?? 0));
    expect(longest).toBeLessThanOrEqual(alluvialGeometry.deltaMaxBar + 0.1);
  });

  it("prints the provenance beside a block of 30 px or more, in one line when it fits", () => {
    const { layout, model } = build("diff-6", 990);
    const textOf = (key: string) =>
      layout.blocks
        .find((b) => b.key === key)!
        .lines.map((line) =>
          line.runs
            .map((run) => run.text)
            .join("")
            .replace(/\u00a0/gu, " ")
        );
    const proc = model.after.find((b) => b.name === "Procedimentos experimentais de memória")!;
    expect(proc.notes * layout.k).toBeGreaterThanOrEqual(30);
    expect(textOf(proc.key)).toEqual([
      "Procedimentos experimentais de memória",
      "54 notas",
      "10 de Tópico sem nome, que sai",
      "e 6 de Efeito de testagem, que sai"
    ]);
    // A provenance that fits the column takes one line, never an early wrap.
    const modelos = model.after.find((b) => b.name === "Modelos da curva do esquecimento")!;
    expect(textOf(modelos.key)).toEqual([
      "Modelos da curva do esquecimento",
      "40 notas",
      "6 vão para Medidas de retenção"
    ]);
    // "Medidas de retenção" is 9 notes, under 30 px: its provenance is on focus and in the table.
    const medidas = model.after.find((b) => b.kind === "new")!;
    expect(medidas.notes * layout.k).toBeLessThan(30);
    expect(textOf(medidas.key)).toEqual(["Medidas de retenção  novo", "9 notas"]);
    // Compact: the count rides on the name, no Δ column, no provenance; a name that two lines
    // would cut takes a third ("Procedimentos experimentais de memória  38"), never "…" (round 3).
    const compact = build("diff-6", 510).layout;
    expect(compact.deltaAxis).toBeNull();
    for (const block of compact.blocks) {
      expect(block.lines.length).toBeLessThanOrEqual(3);
      expect(block.cut, block.key).toBe(false);
      for (const line of block.lines)
        for (const run of line.runs) expect(run.text).not.toContain("…");
    }
    const procCompact = compact.blocks.find((b) =>
      b.lines.some((line) => line.runs.some((run) => run.text.startsWith("Procedimentos")))
    )!;
    expect(procCompact.lines).toHaveLength(3);
  });

  it("spreads the full form to the frame's right edge (round 2, B9)", () => {
    for (const width of [896, 990, 1300]) {
      const { layout } = build("diff-6", width);
      const right = Math.max(
        ...layout.blocks.filter((b) => b.side === "after").map((b) => b.labelBox!.x1)
      );
      expect(right).toBeGreaterThan(width - 4);
      expect(right).toBeLessThanOrEqual(width + 0.5);
    }
  });

  it("puts 24 px between two small adjacent blocks, and grows gaps only (the scale stays one)", () => {
    for (const variant of variants)
      for (const width of [990, 510]) {
        const { layout } = build(variant, width);
        for (const side of ["before", "after"] as const) {
          const blocks = layout.blocks.filter((b) => b.side === side);
          for (let i = 1; i < blocks.length; i += 1) {
            const gap = blocks[i]!.y - (blocks[i - 1]!.y + blocks[i - 1]!.drawn);
            expect(gap).toBeGreaterThanOrEqual(alluvialGeometry.blockGap - 0.1);
            if (blocks[i]!.drawn < 12 && blocks[i - 1]!.drawn < 12)
              expect(gap).toBeGreaterThanOrEqual(23.9);
          }
        }
      }
  });

  it("keeps the Δ column on the counts that carry a change: no overflow with notes leaving the tree (A3)", () => {
    for (const locale of ["pt-BR", "en", "es", "fr", "it"] as const)
      for (const width of [440, 480, 520, 760]) {
        const t = createTranslator(locale);
        const diff = toTopicDiff(inputs["diff-6"][locale === "pt-BR" ? "pt-BR" : "en"]);
        const source = diff.nodes.find((n) => n.change !== "context" && n.itemsBefore > 20)!;
        const leaving = {
          ...diff,
          nodes: diff.nodes.map((n) =>
            n.id === source.id ? { ...n, itemsBefore: n.itemsBefore + 7 } : n
          ),
          flows: [...diff.flows, { from: source.id, to: null, items: 7 }]
        };
        const model = alluvialModel(leaving, { unnamed: t("topics.page.unnamed") });
        expect(model.after.some((b) => b.kind === "none")).toBe(true);
        const layout = layoutAlluvial({
          model,
          width,
          measure: tableMeasure,
          locale,
          text: alluvialTexts(t, model)
        });
        expect(layout.defects, `${locale} ${width}`).toEqual([]);
        for (const block of layout.blocks)
          if (block.labelBox) expect(block.labelBox.x1).toBeLessThanOrEqual(width + 0.5);
        expectLabelsOnTheirBlocks(layout);
      }
  });

  it("fits a 120-character name with no space and its tag inside the frame, uncut (A4, round 3)", () => {
    const t = translators["pt-BR"];
    const diff = toTopicDiff(inputs["diff-6"]["pt-BR"]);
    const renamed = diff.nodes.find((n) => n.change === "renamed")!;
    const long = "Espaçamento".repeat(11).slice(0, 120);
    const edited = {
      ...diff,
      nodes: diff.nodes.map((n) => (n.id === renamed.id ? { ...n, titleAfter: long } : n))
    };
    const model = alluvialModel(edited, { unnamed: t("topics.page.unnamed") });
    // The full form at 960, 880 (the window at 960) and 720, the compact at 520 (round 3, item 7).
    for (const width of [960, 880, 720, 520]) {
      const layout = layoutAlluvial({
        model,
        width,
        measure: tableMeasure,
        locale: t.locale,
        text: alluvialTexts(t, model)
      });
      expect(layout.form).toBe(width >= 720 ? "full" : "compact");
      for (const block of layout.blocks) {
        if (block.labelBox) expect(block.labelBox.x1, `${width}`).toBeLessThanOrEqual(width + 0.5);
        // Every run as drawn, tail and all, ends inside the frame; the name is never cut.
        for (const line of block.lines) {
          const drawn = line.runs.reduce((sum, run) => sum + tableMeasure(run.text, run.font), 0);
          if (line.anchor === "start")
            expect(line.x + drawn, `${width} ${block.key}`).toBeLessThanOrEqual(width + 0.5);
        }
        expect(block.cut, `${width} ${block.key}`).toBe(false);
      }
      expect(layout.defects).toEqual([]);
    }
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
    // More than eight blocks a side: the window gives what it has, the chart takes what it needs.
    const twelve = build("diff-12", 990, "pt-BR", 200).layout;
    expect(twelve.plotBottom - twelve.plotTop).toBeGreaterThan(200);
    expectLabelsOnTheirBlocks(twelve);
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
