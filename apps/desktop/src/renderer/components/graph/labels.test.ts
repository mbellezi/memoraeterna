import { describe, expect, it } from "vitest";

import { LabelBoard, tableMeasure } from "../viz";
import { fallbackGraphPalette } from "./graph-tokens";
import {
  drawPlacedLabel,
  graphLabelHalo,
  graphLabelCss,
  graphLabelFocusFont,
  graphLabelFont,
  graphLabelLayout,
  type LabelContext
} from "./labels";

const sources = import.meta.glob<string>(["./labels.ts", "./interaction.ts"], {
  query: "?raw",
  import: "default",
  eager: true
});

/** A board's placed label for a title, as the canvas asks for it. */
function place(text: string, anchor: "below" | "right" = "below") {
  const board = new LabelBoard({ width: 400, height: 200, measure: tableMeasure, locale: "pt-BR" });
  const dot = { x: 200, y: 80, r: 5 };
  board.addMark("dot", dot);
  const placed = board.place({
    id: "dot",
    text: {
      text,
      font: graphLabelFont,
      lineHeight: graphLabelLayout.lineHeight,
      maxLines: graphLabelLayout.maxLines,
      maxWidth: graphLabelLayout.maxWidth
    },
    anchors:
      anchor === "below"
        ? [
            {
              x: dot.x,
              y: dot.y + dot.r + graphLabelLayout.gap,
              align: "middle",
              vertical: "top",
              name: "below"
            }
          ]
        : [
            {
              x: dot.x + dot.r + graphLabelLayout.gap,
              y: dot.y,
              align: "start",
              vertical: "middle",
              name: "right"
            }
          ],
    target: dot
  });
  return placed!;
}

/** A recording canvas context: every call is a line. */
function recorder() {
  const calls: string[] = [];
  const context: LabelContext = {
    font: "",
    fillStyle: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    strokeStyle: "",
    lineWidth: 1,
    lineJoin: "miter",
    strokeText(text, x, y) {
      calls.push(
        `halo ${String(this.strokeStyle)} ${this.lineWidth} ${this.lineJoin} ${x} ${y} ${text}`
      );
    },
    fillText(text, x, y) {
      calls.push(`fill ${String(this.fillStyle)} ${this.textAlign} ${x} ${y} ${text}`);
    },
    beginPath() {
      calls.push("path");
    },
    roundRect(x, y, width, height, radius) {
      calls.push(`plate ${x} ${y} ${width} ${height} ${radius}`);
    },
    fill() {
      calls.push(`plate fill ${String(this.fillStyle)}`);
    }
  };
  return { calls, context };
}

describe("graph labels", () => {
  it("draw an opaque plate of the canvas colour, then each line in the ink they are given", () => {
    const placed = place("Temperatura controla a acidez e muda o sabor do iogurte caseiro");
    const { calls, context } = recorder();
    const lines = drawPlacedLabel(
      context,
      placed,
      fallbackGraphPalette.label,
      fallbackGraphPalette
    );
    expect(lines).toHaveLength(placed.text.lines.length);
    const { box } = placed;
    expect(calls[0]).toBe("path");
    expect(calls[1]).toBe(
      `plate ${box.x0} ${box.y0} ${box.x1 - box.x0} ${box.y1 - box.y0} ${graphLabelLayout.plateRadius}`
    );
    // The plate is the canvas colour and nothing fainter: no alpha anywhere (D6).
    expect(calls[2]).toBe(`plate fill ${fallbackGraphPalette.canvas}`);
    // Under each line's letters a halo in the surface colour, 2 px all round (round 6, G4).
    const halos = calls.filter((call) => call.startsWith("halo"));
    expect(halos).toHaveLength(placed.text.lines.length);
    for (const call of halos)
      expect(
        call.startsWith(`halo ${fallbackGraphPalette.canvas} ${graphLabelHalo * 2} round `)
      ).toBe(true);
    const fills = calls.slice(3).filter((call) => call.startsWith("fill"));
    expect(fills.every((call) => call.includes(`fill ${fallbackGraphPalette.label} center`))).toBe(
      true
    );
    // The halo comes first under its line, the ink over it.
    expect(calls.slice(3).map((call) => call.split(" ")[0])).toEqual(
      placed.text.lines.flatMap(() => ["halo", "fill"])
    );
    expect(context.font).toBe(graphLabelCss(graphLabelFont));
    expect(context.textBaseline).toBe("middle");
    // Lines stand a line height apart, centred on the box's middle line.
    const ys = fills.map((call) => Number(call.split(" ")[4]));
    ys.forEach((y, index) =>
      expect(y).toBe(placed.top + index * placed.text.lineHeight + placed.text.lineHeight / 2)
    );
  });

  it("align the text as the board anchored it", () => {
    const placed = place("Kefir reúne bactérias", "right");
    const { calls, context } = recorder();
    drawPlacedLabel(context, placed, fallbackGraphPalette.label, fallbackGraphPalette);
    expect(context.textAlign).toBe("left");
    expect(calls.at(-1)).toContain(` left ${placed.textX} `);
  });

  it("cut a title that does not fit at a word, never inside one and never after a function word", () => {
    const title =
      "Bactérias láticas toleram meio ácido durante semanas inteiras e por isso resistem a todos os germes de fora";
    const placed = place(title);
    const lines = placed.text.lines.map((line) => line.runs.map((run) => run.text).join(""));
    expect(placed.text.cut).toBe(true);
    expect(lines).toHaveLength(graphLabelLayout.maxLines);
    const last = lines.at(-1)!;
    expect(last.endsWith("…")).toBe(true);
    // The last line keeps whole words of the title and does not end on "e", "a", "de"…
    const words = last.replace(/…$/u, "").trim().split(" ");
    expect(title).toContain(words.join(" "));
    expect(["e", "a", "o", "de", "do", "da", "por", "em"]).not.toContain(words.at(-1));
    for (const line of lines)
      expect(tableMeasure(line, graphLabelFont)).toBeLessThanOrEqual(graphLabelLayout.maxWidth);
  });

  it("use the interface face at 12 px or more, the note in focus one weight heavier", () => {
    expect(graphLabelFont.size).toBeGreaterThanOrEqual(12);
    expect(graphLabelFocusFont.size).toBeGreaterThanOrEqual(12);
    expect(graphLabelFocusFont.weight).toBeGreaterThan(graphLabelFont.weight);
    expect(graphLabelFont.family).toBe("ui");
  });

  it("carry no translucent form: neither the drawer nor the interaction helpers blend or assign an alpha", () => {
    expect(Object.keys(sources)).toHaveLength(2);
    for (const [file, source] of Object.entries(sources)) {
      // Comments blanked: a file may say "alpha" in words, never in code.
      const code = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/\/\/.*$/gmu, "");
      expect(code, file).not.toMatch(/globalAlpha|rgba\(|Opacity|blendGraphColor/u);
    }
  });
});
