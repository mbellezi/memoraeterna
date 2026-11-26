import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { buildArvTree, topicKey } from "./map-icicle";
import { oneLevelShape, sample, sampleShape, shapeId } from "./shape-fixtures";
import {
  arvKicker,
  arvLevel,
  arvWholeReadout,
  isArea,
  levelCounts,
  levelWord,
  nodeName
} from "./shape-model";

/**
 * A flat tree (topics under the root, none holding topics) is "6 tópicos", as Home names it, never
 * "6 áreas, 0 tópicos, 0 subtópicos" (T233 V2, the orchestrator's ruling of 11-26): an area is a
 * first-level topic that holds topics, and a level with none is not said.
 */
const pt = createTranslator("pt-BR");
const en = createTranslator("en");
const build = (nodes = oneLevelShape().nodes, t = pt) =>
  buildArvTree(nodes, (node) => nodeName(t, node, true))!;

describe("the Árvore's levels on a flat tree", () => {
  it("counts first-level topics that hold none as topics, and says no empty level", () => {
    const flat = build();
    expect(flat.children.some((node) => isArea(node))).toBe(false);
    expect(levelCounts(flat)).toEqual({ areas: 0, topics: 6, subtopics: 0 });
    const kicker = arvKicker(pt, flat, true);
    // The locale strings join a count to its word with a no-break space, hence `\s`.
    expect(kicker).toMatch(/· 6\stópicos ·/u);
    expect(kicker).not.toMatch(/áreas|subtópicos|(^|\s)0\s/u);
    expect(arvKicker(en, build(oneLevelShape().nodes, en), true)).not.toMatch(
      /areas|subtopics|(^|\s)0\s/iu
    );
  });

  it("names a first-level leaf a topic, and drops the empty figures from the readout", () => {
    const flat = build();
    const first = flat.children[0]!;
    expect(arvLevel(first)).toBe("topic");
    expect(levelWord(pt, first)).toBe(pt("map.shape.level.topic"));
    const readout = arvWholeReadout(pt, flat, true, []);
    expect(readout.facts.map((fact) => fact.id)).not.toContain("subtopics");
    expect(readout.facts.find((fact) => fact.id === "topics")?.value).toBe("6");
    expect(readout.barsByArea).toBe(false);
  });

  it("keeps areas where a first-level topic holds topics", () => {
    const deep = build(sampleShape().nodes);
    const memory = deep.children.find((node) => node.key === topicKey(shapeId(sample.memory)))!;
    expect(arvLevel(memory)).toBe("area");
    expect(levelCounts(deep)).toEqual({ areas: 3, topics: 10, subtopics: 4 });
    // "tópicos" with a number is every topic at every level, as Home says it (T233 V2 round 2):
    // 3 areas + 10 topics + 4 subtopics are "17 tópicos", in the kicker and in the readout alike.
    expect(arvKicker(pt, deep, true)).toMatch(/· 17\stópicos ·/u);
    expect(arvKicker(pt, deep, true)).not.toMatch(/áreas|subtópicos/u);
    const readout = arvWholeReadout(pt, deep, true, []);
    expect(readout.facts.find((fact) => fact.id === "topics")?.value).toBe("17");
    expect(readout.facts.map((fact) => fact.id)).not.toContain("subtopics");
    expect(readout.barsByArea).toBe(true);
  });
});
