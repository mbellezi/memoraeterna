import { describe, expect, it } from "vitest";
import { defaultTopicTreeConfig } from "@app/domain/topic-tree";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { buildArvTree, findArvNode, arvPath, topicKey } from "./map-icicle";
import { sample, sampleShape, shapeId } from "./shape-fixtures";
import {
  arvKicker,
  arvNodeReadout,
  arvWholeReadout,
  arvWords,
  fanOutLimits,
  nodeName
} from "./shape-model";

/** The Árvore's words (F6 D9, design §5.2): forms with plural and zero in every language. */
const pt = createTranslator("pt-BR");
const shape = sampleShape();
// Growth is each node's own `newThisWeek` (B1); `quiet` reads the same tree with none.
const quietShape = sampleShape({
  nodes: shape.nodes.map((node) => ({ ...node, newThisWeek: 0 }))
});
const tree = (t = pt, source = shape) =>
  buildArvTree(source.nodes, (node) => nodeName(t, node, true))!;

describe("the fan-out band the renderer mirrors (S5)", () => {
  it("is the topic-tree configuration's own", () => {
    const { min, max, hardMax } = defaultTopicTreeConfig.fanOut;
    expect(fanOutLimits).toEqual({ min, max, hardMax });
  });
});

describe("the Árvore's words", () => {
  it("says the direct notes in one form, without a separator, and the roll's group growth", () => {
    const words = arvWords(pt);
    expect(words.direct(9)).toBe("notas diretas 9");
    expect(words.plusGroup(2)).toBe("+2 no grupo");
    expect(words.andMore(3)).toMatch(/^e mais\s3$/u);
    expect(words.andMore(0)).toBe("");
    expect(words.fold(1, 3)).toMatch(/^1\ssubtópico$/u);
    expect(words.fold(4, 2)).toMatch(/^4\stópicos$/u);
  });

  it("states the kicker's counts and its zero growth in words", () => {
    expect(arvKicker(pt, tree(), true)).toMatch(
      /^Árvore · 161\snotas · 3\sáreas, .* · \+44\sem 7\sdias$/u
    );
    expect(arvKicker(pt, tree(pt, quietShape), true)).toMatch(/nada novo em 7\sdias$/u);
    for (const code of supportedLanguageCodes) {
      const t = createTranslator(code);
      expect(arvKicker(t, tree(t), true)).not.toMatch(/\{|\}|\[\[/u);
    }
  });

  it("reads a topic with its growth share, or nothing new in words", () => {
    const root = tree();
    const node = findArvNode(root, topicKey(shapeId(sample.forgetting)))!;
    const readout = arvNodeReadout(pt, node, arvPath(root, node.key), {
      warnings: [],
      nodes: shape.nodes,
      daily: null
    });
    expect(readout.facts.map((fact) => fact.value)).toEqual(["26", "2", "+8"]);
    expect(readout.facts[2]!.label).toMatch(/^em 7\sdias \(31\s?%\)$/u);
    const quiet = findArvNode(root, topicKey(shapeId(sample.science)))!;
    const still = arvNodeReadout(pt, quiet, arvPath(root, quiet.key), {
      warnings: [],
      nodes: shape.nodes,
      daily: null
    });
    expect(still.facts[2]).toMatchObject({ value: "0", label: "nada novo em 7 dias" });
  });

  it("measures a fan-out warning against the configuration's limit (S5: never the read's)", () => {
    const root = tree();
    const node = findArvNode(root, topicKey(shapeId(sample.memory)))!;
    const warned = { ...node, health: "attention" as const };
    const readout = arvNodeReadout(pt, warned, arvPath(root, node.key), {
      warnings: [
        {
          topicId: node.topicId,
          code: "fan-out-outside-range",
          params: { value: 13, severity: "soft" },
          changeSetId: null,
          pendingReview: false
        }
      ],
      nodes: shape.nodes,
      daily: null
    });
    expect(readout.warning).toEqual({
      word: "grande demais",
      text: "13 tópicos diretos; o limite é 12."
    });
    expect(readout.meter).toMatchObject({ value: 13, limit: 12, valueText: "13 · limite 12" });
  });

  it("reads the whole tree with its new notes by area, busiest first", () => {
    const whole = arvWholeReadout(pt, tree(), true, []);
    expect(whole.title).toBe("Árvore inteira");
    expect(whole.bars[0]).toMatchObject({ grow: 36, step: 2 });
    expect(whole.warnings).toEqual([]);
  });
});
