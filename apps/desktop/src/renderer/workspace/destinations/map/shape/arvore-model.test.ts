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
  areaLimits,
  fanOutLimits,
  nodeName
} from "./shape-model";

/** The Árvore's words (F6 D9, design §5.2): forms with plural and zero in every language. */
const pt = createTranslator("pt-BR");
const shape = sampleShape();
// Growth is each node's own `newNotesThisWeek` (B1); `quiet` reads the same tree with none.
const quietShape = sampleShape({
  nodes: shape.nodes.map((node) => ({ ...node, newThisWeek: 0, newNotesThisWeek: 0 }))
});
const tree = (t = pt, source = shape) =>
  buildArvTree(source.nodes, (node) => nodeName(t, node, true))!;

describe("the fan-out band the renderer mirrors (S5)", () => {
  it("is the topic-tree configuration's own", () => {
    const { min, max, hardMax } = defaultTopicTreeConfig.fanOut;
    expect(fanOutLimits).toEqual({ min, max, hardMax });
  });

  it("mirrors the areas band (the root's fan-out) from the same configuration", () => {
    const { min, max } = defaultTopicTreeConfig.areas;
    expect(areaLimits).toEqual({ min, max });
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
      /^Árvore · 161\snotas · 17\stópicos · \+44\sem 7\sdias$/u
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
    // The label "em 7 dias" on one line, the share under the value (round 3, §4).
    expect(readout.facts[2]!.label).toBe("em 7 dias");
    expect(readout.facts[2]!.note).toMatch(/^\(31\s?%\)$/u);
    const quiet = findArvNode(root, topicKey(shapeId(sample.science)))!;
    const still = arvNodeReadout(pt, quiet, arvPath(root, quiet.key), {
      warnings: [],
      nodes: shape.nodes,
      daily: null
    });
    expect(still.facts[2]).toMatchObject({ value: "nada novo", label: "em 7 dias" });
    expect(still.facts[2]!.note).toBeUndefined();
  });

  it("gives a subtopic no subtopic line or figure", () => {
    const root = tree();
    const leaf = findArvNode(root, topicKey(shapeId(sample.decay)))!;
    expect(leaf.depth).toBeGreaterThanOrEqual(3);
    const readout = arvNodeReadout(pt, leaf, arvPath(root, leaf.key), {
      warnings: [],
      nodes: shape.nodes,
      daily: null
    });
    expect(readout.facts.map((fact) => fact.id)).toEqual(["notes", "growth"]);
    expect(readout.line).not.toMatch(/\d\ssubtópico/u);
  });

  it("draws the Meter in its minimum form, and says the next step with the part's own numbers", () => {
    const root = tree();
    const node = findArvNode(root, topicKey(shapeId(sample.memory)))!;
    const lone = {
      ...node,
      health: "attention" as const,
      subtopics: 1,
      children: [
        node.children.find((child) => child.kind === "topic")!,
        { ...node.children[0]!, key: "direct:x", kind: "direct" as const, name: "", notes: 12 }
      ]
    };
    const readout = arvNodeReadout(pt, lone, arvPath(root, node.key), {
      warnings: [
        {
          topicId: node.topicId,
          code: "fan-out-outside-range",
          params: { value: 1, severity: "soft" },
          changeSetId: null,
          pendingReview: false
        }
      ],
      nodes: shape.nodes,
      daily: null
    });
    expect(readout.warning?.text).toBe("1 tópico direto; o mínimo é 2.");
    expect(readout.meter).toMatchObject({ value: 1, limit: 2, valueText: "1 · mínimo 2" });
    expect(readout.nextStep?.replace(/\u00a0/gu, " ")).toBe(
      `${node.name} tem 1 tópico e 12 notas diretas. Veja se as notas diretas formam um segundo tópico.`
    );
    const en = createTranslator("en");
    const english = arvNodeReadout(en, lone, arvPath(root, node.key), {
      warnings: [
        {
          topicId: node.topicId,
          code: "fan-out-outside-range",
          params: { value: 1, severity: "soft" },
          changeSetId: null,
          pendingReview: false
        }
      ],
      nodes: shape.nodes,
      daily: null
    });
    expect(english.warning?.text.replace(/\u00a0/gu, " ")).toBe(
      "1 direct topic; the minimum is 2."
    );
  });

  it("takes the sparkline's +N from the line's own read", () => {
    const root = tree();
    const node = findArvNode(root, topicKey(shapeId(sample.forgetting)))!;
    const days = Array.from({ length: 90 }, (_, day) => (day >= 85 ? 1 : 0));
    const readout = arvNodeReadout(pt, node, arvPath(root, node.key), {
      warnings: [],
      nodes: shape.nodes,
      daily: new Map([[node.topicId, days]])
    });
    // Five arrivals in the line's last week, whatever the block's own "+N" says.
    expect(readout.spark?.week).toBe(5);
    expect(readout.spark?.range.replace(/\u00a0/gu, " ")).toBe(
      `há 90 dias: ${node.notes - 5} · hoje: ${node.notes} (+5 em 7 dias)`
    );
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
    expect(whole.meter).toBeNull();
  });

  it("measures the root's fan-out on the areas band, in the plural forms, and only fan-out codes (round 4, §5)", () => {
    const fan = {
      topicId: null,
      code: "fan-out-outside-range",
      params: { value: 1, severity: "soft" },
      changeSetId: null,
      pendingReview: false
    } as const;
    const one = arvWholeReadout(pt, tree(), true, [fan]);
    expect(one.warnings[0]!.measure).toBe("1 área; o mínimo é 7.");
    expect(one.meter).toMatchObject({ value: 1, limit: 7, band: { min: 7, max: 16 } });
    const many = arvWholeReadout(pt, tree(), true, [
      { ...fan, params: { value: 3, severity: "soft" } }
    ]);
    expect(many.warnings[0]!.measure).toBe("3 áreas; o mínimo é 7.");
    // Another code on the root says its own reason, never the fan-out sentence.
    const other = arvWholeReadout(pt, tree(), true, [
      { ...fan, code: "single-child", params: { invariant: "I6", severity: "soft" } }
    ]);
    expect(other.warnings[0]!.measure).not.toMatch(/mínimo|limite/u);
    expect(other.meter).toBeNull();
  });
});
