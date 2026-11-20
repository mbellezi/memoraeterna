import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { fitMapLabel } from "./icicle-fit";
import { buildIcicle, mapBlockFill, topicCellKey } from "./icicle-layout";
import {
  fillOf,
  legendKeys,
  mapColumnNames,
  mapNameLines,
  mapTopicTint,
  topicEdge
} from "./MapChart";
import {
  drawnTrail,
  mapBoxes,
  mapColumnShares,
  mapColumnSharesFor,
  mapLevels,
  mapTopicColours
} from "./map-icicle";
import { bigNodes, oneLevelShape, sample, sampleNodes, shapeId, shapeNode } from "./shape-fixtures";

const key = (n: number) => topicCellKey(shapeId(n));
const size = { widthPx: 640, heightPx: 480 };

describe("the Map chart's geometry", () => {
  const layout = buildIcicle(sampleNodes(), { wholeTree: true, sortBySize: true });
  const { boxes, reachable } = mapBoxes(layout, size);
  const find = (n: number) => boxes.find((box) => box.id === key(n))!;

  it("runs depth left to right in columns of 25, 37.5 and 37.5 per cent", () => {
    expect(mapColumnShares).toEqual([0.25, 0.375, 0.375]);
    expect(find(sample.memory).column).toBe(0);
    expect(find(sample.memory).x).toBe(0);
    expect(find(sample.memory).w).toBe(160);
    expect(find(sample.forgetting).column).toBe(1);
    expect(find(sample.forgetting).x).toBe(160);
    expect(find(sample.forgetting).w).toBe(240);
    expect(find(sample.decay).column).toBe(2);
    expect(find(sample.decay).x).toBe(400);
  });

  it("makes a block's height proportional to its notes, largest first", () => {
    const memory = find(sample.memory);
    expect(memory.h).toBeCloseTo((90 / 161) * 480, 6);
    expect(memory.y).toBe(0);
    // Siblings are sorted by size: Memory (90), Literature (58), then Open science (10).
    expect(find(sample.literature).y).toBeGreaterThan(memory.y);
    expect(find(sample.science).y).toBeGreaterThan(find(sample.literature).y);
  });

  it("does not draw the root", () => {
    expect(boxes.some((box) => box.id === key(sample.root))).toBe(false);
  });

  it("reaches only blocks drawn on their own", () => {
    expect(reachable.has(key(sample.memory))).toBe(true);
    expect(reachable.has(key(sample.root))).toBe(false);
  });
});

describe("the merging of small blocks", () => {
  // A root with one large topic and ten topics of one note each, in a 400 px tall chart.
  const nodes = [
    shapeNode(1, null, 0, null, 150, { directItems: 0, children: 11 }),
    shapeNode(2, 1, 1, "Large", 100),
    ...Array.from({ length: 10 }, (_, index) => shapeNode(10 + index, 1, 1, `Small ${index}`, 5))
  ];
  const layout = buildIcicle(nodes, { wholeTree: true, sortBySize: true });

  it("puts a run of blocks under 18 px into one dashed block that counts them", () => {
    const { boxes, reachable } = mapBoxes(layout, { widthPx: 640, heightPx: 400 });
    const merged = boxes.filter((box) => box.kind === "merged");
    expect(merged).toHaveLength(1);
    expect(merged[0]!.members).toHaveLength(10);
    expect(merged[0]!.items).toBe(50);
    expect(merged[0]!.h).toBeGreaterThanOrEqual(16);
    // A block inside the run is in the table, not under an arrow key.
    expect(reachable.has(topicCellKey(shapeId(10)))).toBe(false);
    expect(reachable.has(key(2))).toBe(true);
  });

  it("keeps a single small block, with its own label", () => {
    const one = buildIcicle(
      [
        shapeNode(1, null, 0, null, 101, { directItems: 0, children: 2 }),
        shapeNode(2, 1, 1, "Large", 100),
        shapeNode(3, 1, 1, "Small", 1)
      ],
      { wholeTree: true, sortBySize: true }
    );
    const { boxes } = mapBoxes(one, { widthPx: 640, heightPx: 400 });
    expect(boxes.filter((box) => box.kind === "merged")).toHaveLength(0);
    expect(boxes.find((box) => box.id === topicCellKey(shapeId(3)))).toBeDefined();
  });

  it("merges nothing when every block is tall enough", () => {
    const { boxes } = mapBoxes(layout, { widthPx: 640, heightPx: 4000 });
    expect(boxes.some((box) => box.kind === "merged")).toBe(false);
  });
});

describe("levels under the third", () => {
  it("counts the topics only the table and a zoom show", () => {
    const chain = [
      shapeNode(1, null, 0, null, 10, { directItems: 0, children: 1 }),
      shapeNode(2, 1, 1, "A", 10, { directItems: 0, children: 1 }),
      shapeNode(3, 2, 2, "B", 10, { directItems: 0, children: 1 }),
      shapeNode(4, 3, 3, "C", 10, { directItems: 0, children: 1 }),
      shapeNode(5, 4, 4, "D", 10, { directItems: 0, children: 1 }),
      shapeNode(6, 5, 5, "E", 10)
    ];
    const layout = buildIcicle(chain, { wholeTree: false, sortBySize: true });
    const { boxes, deeper } = mapBoxes(layout, size);
    expect(boxes.map((box) => box.column).sort()).toEqual([0, 1, 2]);
    expect(deeper).toBe(2);
    expect(drawnTrail(layout, topicCellKey(shapeId(3)))).toEqual([
      topicCellKey(shapeId(2)),
      topicCellKey(shapeId(3))
    ]);
  });

  it("stays fast on a large tree", () => {
    const layout = buildIcicle(bigNodes(2000, 6), { wholeTree: true, sortBySize: true });
    const started = performance.now();
    mapBoxes(layout, size);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe("a tree with fewer levels than three (gate U2)", () => {
  // The live library: one level of six topics under the root, every name long.
  const names = [
    "Replicação experimental do esquecimento",
    "Procedimentos de aprendizagem e reprodução",
    "Desenho experimental da retenção",
    "Dinâmica temporal e serial do esquecimento",
    "Modelagem matemática do esquecimento",
    "Método da economia na memória"
  ];
  const sizes = [24, 17, 14, 14, 11, 6];
  const nodes = [
    shapeNode(1, null, 0, null, 86, { directItems: 0, children: 6 }),
    ...names.map((title, index) => shapeNode(10 + index, 1, 1, title, sizes[index]!))
  ];
  const layout = buildIcicle(nodes, { wholeTree: true, sortBySize: true });

  it("draws one column across the whole width, not a 25 per cent one beside two empty ones", () => {
    expect(mapLevels(layout)).toBe(1);
    const { boxes, shares } = mapBoxes(layout, size);
    expect(shares).toEqual([1]);
    for (const box of boxes) {
      expect(box.x).toBe(0);
      expect(box.w).toBe(size.widthPx);
    }
    expect(mapColumnSharesFor(2)).toEqual([0.4, 0.6]);
    expect(mapColumnSharesFor(3)).toEqual([0.25, 0.375, 0.375]);
  });

  it("names its one column by what it holds", () => {
    const en = createTranslator("en");
    expect(mapColumnNames(en, 1, true)).toEqual(["Topics"]);
    expect(mapColumnNames(en, 2, true)).toEqual(["Areas", "Topics"]);
    expect(mapColumnNames(en, 3, true)).toEqual(["Areas", "Topics", "Subtopics"]);
    expect(mapColumnNames(en, 2, false)).toEqual([null, null]);
  });

  it("fits a block's name between words, never inside one, in any room it is given", () => {
    const measure = (text: string) => text.length * 6.6;
    const count = "24 itens";
    for (const widthPx of [80, 130, 200, 540])
      for (const heightPx of [20, 30, 60, 120])
        for (const name of names) {
          const form = fitMapLabel({ widthPx, heightPx, name, count, measure });
          const lines = mapNameLines({
            form,
            name,
            count,
            widthPx,
            heightPx,
            outlinePx: 0,
            besidePx: 0,
            measure
          });
          const known = new Set(name.split(" "));
          for (const line of lines)
            for (const word of line.split(/[\s…]+/u).filter(Boolean))
              expect(known, `${name} at ${widthPx}×${heightPx}: "${line}"`).toContain(word);
          // Room for the whole name: it is drawn whole, on as many lines as it needs.
          if (heightPx >= 60 && widthPx >= 200) expect(lines.join(" ")).toBe(name);
        }
  });
});

describe("the Map chart's topic colours and legend (gate U2, fifth reading)", () => {
  const layout = buildIcicle(sampleNodes(), { wholeTree: true, sortBySize: true });
  const colours = mapTopicColours(layout);

  it("colours each first-level topic in the Grafo's order (by title) and its subtopics alike", () => {
    // Literature, Memory and learning, Open science: by title, as the Grafo numbers its groups.
    expect(colours.get(key(sample.literature))).toBe(0);
    expect(colours.get(key(sample.memory))).toBe(1);
    expect(colours.get(key(sample.science))).toBe(2);
    expect(colours.get(key(sample.forgetting))).toBe(1);
    expect(colours.get(key(sample.decay))).toBe(1);
    expect(colours.get(key(sample.alienist))).toBe(0);
    // The root and the pseudo blocks take no colour.
    expect(colours.has(key(sample.root))).toBe(false);
    expect([...colours.keys()].every((cellKey) => cellKey.startsWith("topic:"))).toBe(true);
  });

  it("tints a block with its topic's token over its column's fill, with an edge in the full colour", () => {
    expect(fillOf(1, false, 2)).toBe(
      `color-mix(in srgb, var(--graph-topic-3) ${mapTopicTint}%, ${mapBlockFill(1)})`
    );
    expect(fillOf(1, false)).toBe(mapBlockFill(1));
    expect(fillOf(1, true, 2)).toBe("var(--surface-selected)");
    expect(topicEdge(13)).toBe("inset 2px 0 0 0 var(--graph-topic-2)");
  });

  it("keys only the marks the chart draws", () => {
    const { boxes } = mapBoxes(layout, size);
    expect(legendKeys(boxes, key(sample.memory))).toEqual({
      attention: true,
      selected: true,
      direct: true
    });
    // The whole tree selected is the undrawn root: no "selected" key.
    expect(legendKeys(boxes, key(sample.root)).selected).toBe(false);
    const oneLevel = buildIcicle(oneLevelShape().nodes, { wholeTree: true, sortBySize: true });
    expect(legendKeys(mapBoxes(oneLevel, size).boxes, oneLevel.rootKey)).toEqual({
      attention: false,
      selected: false,
      direct: false
    });
  });
});
