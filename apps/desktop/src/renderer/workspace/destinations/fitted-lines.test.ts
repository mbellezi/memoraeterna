import { describe, expect, it } from "vitest";

import { dropFunctionWordEnd, nameLines, partLines } from "./fitted-lines";
import { segmentLines } from "./home/HomeShape";
import { oneLevelTopics } from "./map/shape/shape-fixtures";

const measure = (text: string) => text.length * 7;

describe("a cut label's end (gate U2)", () => {
  it("never ends on a function word before its ellipsis", () => {
    expect(dropFunctionWordEnd("Procedimentos de aprendizagem e…")).toBe(
      "Procedimentos de aprendizagem…"
    );
    expect(dropFunctionWordEnd("serial do…")).toBe("serial…");
    expect(dropFunctionWordEnd("aprendizagem e…reprodução")).toBe("aprendizagem…reprodução");
    expect(dropFunctionWordEnd("Desenho experimental da…")).toBe("Desenho experimental…");
    // A line whose only word is one, and a line with no ellipsis, stay as they are.
    expect(dropFunctionWordEnd("do…")).toBe("do…");
    expect(dropFunctionWordEnd("Dinâmica temporal e")).toBe("Dinâmica temporal e");
    // A second line that starts on one (the capture's "Dinâmica temporal / e…esquecimento").
    expect(dropFunctionWordEnd("e…esquecimento", true)).toBe("…esquecimento");
    expect(dropFunctionWordEnd("e…esquecimento")).toBe("e…esquecimento");
  });

  it("never starts the second line of a cut name on a function word before its ellipsis", () => {
    const lines = ["Dinâmica temporal", "e…esquecimento"];
    const width = 17 * 7;
    const measured = (text: string) => (lines.includes(text) ? width : measure(text));
    const fitted = segmentLines("Dinâmica temporal e serial do esquecimento", measured, width)!;
    expect(fitted.at(-1)).not.toMatch(/^(e|de|do|da)…/u);
  });

  it("never starts a line on the ellipsis: the line above ends on it and the tail stays whole", () => {
    // Home's strip drew "Dinâmica temporal / …esquecimento" (gate U2, fourth reading).
    expect(segmentLines("Dinâmica temporal e serial do esquecimento", measure, 18 * 7)).toEqual([
      "Dinâmica temporal…",
      "esquecimento"
    ]);
    const names = [
      ...oneLevelTopics.map(([name]) => name),
      "Dinâmica temporal e serial do esquecimento"
    ];
    // From the width of the longest word beside its ellipsis ("Procedimentos…"): a narrower box
    // leaves that word to the CSS tail ellipsis, the last resort.
    for (const name of names)
      for (let width = 14 * 7; width <= 420; width += 7) {
        const lines = nameLines(name, measure, width)!;
        for (const line of lines) expect(line, `${name} at ${width}`).not.toMatch(/^…/u);
      }
  });

  it("lists a source's part in Recentes with its part's name whole, cutting the work instead", () => {
    // Recentes drew "Replication and Analysis of / Ebbinghaus' Forgetting Curve ›…": the part's
    // name, the one thing that told the row from its paper's, was what the cut left out.
    const part = "The forgetting curve";
    const label = `Replication and Analysis of Ebbinghaus' Forgetting Curve › ${part}`;
    expect(partLines(label, measure, 30 * 7, 2)).toEqual({
      lines: ["Replication and Analysis… ›", part],
      cut: true
    });
    for (let width = 20 * 7; width <= 420; width += 7) {
      const { lines } = partLines(label, measure, width, 2);
      const at = `at ${width}: ${lines.join(" / ")}`;
      expect(lines.length, at).toBeLessThanOrEqual(2);
      expect(lines.join(" "), at).toMatch(new RegExp(`› ${part}$`, "u"));
      for (const line of lines) {
        expect(measure(line), at).toBeLessThanOrEqual(width);
        expect(line, at).not.toMatch(/^…|›…|(^|\s)(and|of|the)…/u);
      }
    }
    // Whole when it fits; a label with no part is fitted as any wrapped name.
    expect(partLines(label, measure, 600, 2)).toEqual({ lines: [label], cut: false });
    expect(partLines("Replication and Analysis", measure, 14 * 7, 2).lines).toEqual([
      "Replication",
      "and Analysis"
    ]);
  });

  it("draws a topic's name (Home's strip, the Map's table) on two lines of whole words, keeping the end and no dangling word", () => {
    // The Map's table drew "Replicação / experimental do…" and "Procedimentos de / aprendizagem e…".
    const names = oneLevelTopics.map(([name]) => name);
    for (const name of names)
      for (const width of [70, 100, 120, 140, 160, 400]) {
        const lines = nameLines(name, measure, width)!;
        expect(lines.length, `${name} at ${width}`).toBeLessThanOrEqual(2);
        const last = lines.at(-1)!;
        expect(last, `${name} at ${width}`).not.toMatch(/(^|\s)(e|de|do|da)…/u);
        for (const word of lines
          .join(" ")
          .split(/[\s…]+/u)
          .filter(Boolean))
          expect(name.split(" "), `${name} at ${width}: ${lines.join(" / ")}`).toContain(word);
      }
    expect(segmentLines("Desenho experimental da retenção", measure, 400)).toEqual([
      "Desenho experimental da retenção"
    ]);
    expect(segmentLines("Any", measure, 0)).toBeNull();
  });
});
