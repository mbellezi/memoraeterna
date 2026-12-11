import { describe, expect, it } from "vitest";

import { supportedLanguageCodes } from "../../../packages/i18n/src/index";
import { buildDensity, type DensityVariantName } from "./density";
import { buildDiff, type DiffVariantName } from "./diff";
import { createRandom, fixtureLanguage } from "./lang";
import { buildNeighbours, relationKinds, type NeighboursVariantName } from "./neighbours";
import { buildRamo, type RamoVariantName } from "./ramo";
import { maxTitleLength, minTitleLength } from "./titles";
import { buildTree, countNodes, type TreeNode } from "./tree";
import {
  buildVariant,
  expandVariants,
  families,
  isVariantName,
  recordFrames,
  variantNames
} from "./variants";

const languages = ["pt-BR", "en"] as const;

describe("the variant names", () => {
  it("are the ones the card lists, and an unknown name is refused", () => {
    expect([...variantNames].sort()).toEqual(
      [
        "neighbours-5",
        "neighbours-11",
        "neighbours-24",
        "neighbours-40",
        "neighbours-unknown",
        "neighbours-directed",
        "panel-8",
        "panel-20",
        "topics-30",
        "topics-300",
        "topics-1975",
        "ramo-19",
        "ramo-40topics",
        "ramo-300rows",
        "diff-6",
        "diff-12",
        "density-10",
        "density-100",
        "density-1000",
        "relation-both",
        "relation-one-passage",
        "relation-no-explanation",
        "relation-unknown",
        "relation-unknown-directed",
        "relation-no-direction",
        "relation-narrow",
        "settings-repaired-2",
        "settings-repaired-object",
        "settings-structure-local",
        "inbox-sample-typed",
        "inbox-sample-untyped",
        "inbox-sample-contradiction",
        "inbox-sample-mixed"
      ].sort()
    );
    expect(isVariantName("neighbours-12")).toBe(false);
    expect(() => expandVariants(["neighbours-12"])).toThrow("Unknown variant neighbours-12");
    expect(() => expandVariants(["nope-*"])).toThrow("Unknown variant nope-*");
    expect(() => buildVariant("topics-31", "en")).toThrow("Unknown variant topics-31");
  });

  it("expands a family wildcard in the family's order and drops duplicates", () => {
    expect(expandVariants(["panel-*"])).toEqual(["panel-8", "panel-20"]);
    expect(expandVariants(["diff-12", "diff-*", "diff-6"])).toEqual(["diff-12", "diff-6"]);
    expect(families.density).toEqual(["density-10", "density-100", "density-1000"]);
  });

  it("only name a record frame for a dataset the record has", () => {
    for (const name of Object.keys(recordFrames)) expect(isVariantName(name)).toBe(true);
  });
});

describe("every variant is deterministic and carries both languages", () => {
  it.each(variantNames.map((name) => [name] as const))("%s", (name) => {
    for (const language of languages) {
      const first = JSON.stringify(buildVariant(name, language === "en" ? "en" : "pt-BR"));
      const second = JSON.stringify(buildVariant(name, language === "en" ? "en" : "pt-BR"));
      expect(second, `${name} ${language}`).toBe(first);
    }
    expect(JSON.stringify(buildVariant(name, "pt-BR").data)).not.toBe(
      JSON.stringify(buildVariant(name, "en").data)
    );
  });

  it("gives es, fr and it the English text and says so", () => {
    for (const locale of supportedLanguageCodes) {
      const payload = buildVariant("neighbours-11", locale);
      expect(payload.language).toBe(fixtureLanguage(locale));
      expect(payload.language).toBe(locale === "pt-BR" ? "pt-BR" : "en");
      expect(payload.locale).toBe(locale);
    }
    expect(JSON.stringify(buildVariant("topics-30", "es").data)).toBe(
      JSON.stringify(buildVariant("topics-30", "en").data)
    );
  });

  it("is seeded: the generator never reads a clock or Math.random", () => {
    const a = createRandom(1);
    const b = createRandom(1);
    expect([a.next(), a.next(), a.int(0, 9)]).toEqual([b.next(), b.next(), b.int(0, 9)]);
    expect(createRandom(2).next()).not.toBe(createRandom(1).next());
  });
});

describe("the neighbour sets", () => {
  const counts: Record<NeighboursVariantName, number> = {
    "neighbours-5": 5,
    "neighbours-11": 11,
    "neighbours-24": 24,
    "neighbours-40": 40,
    "panel-8": 8,
    "panel-20": 20,
    "neighbours-unknown": 11,
    "neighbours-directed": 11
  };
  const byKind = (name: NeighboursVariantName) =>
    Object.fromEntries(
      relationKinds.map((kind) => [
        kind,
        buildNeighbours(name, "pt-BR").neighbours.filter((item) => item.kind === kind).length
      ])
    );

  it.each(Object.entries(counts) as [NeighboursVariantName, number][])(
    "%s has %i neighbours, none repeated, in both languages",
    (name, count) => {
      for (const language of languages) {
        const set = buildNeighbours(name, language);
        expect(set.neighbours).toHaveLength(count);
        expect(set.total).toBe(count);
        expect(new Set(set.neighbours.map((item) => item.title)).size).toBe(count);
        expect(new Set(set.neighbours.map((item) => item.id)).size).toBe(count);
        for (const item of set.neighbours) expect(item.title.length).toBeGreaterThan(0);
      }
    }
  );

  it("reproduces the record's 11 and 40 (kinds, suggestions, bands, titles)", () => {
    expect(byKind("neighbours-11")).toEqual({
      supports: 4,
      extends: 2,
      exampleOf: 1,
      dependsOn: 2,
      related: 1,
      contradicts: 1
    });
    expect(byKind("neighbours-40")).toEqual({
      supports: 13,
      extends: 7,
      exampleOf: 4,
      dependsOn: 5,
      related: 8,
      contradicts: 3
    });
    const eleven = buildNeighbours("neighbours-11", "pt-BR");
    expect(eleven.neighbours.filter((item) => item.suggested)).toHaveLength(3);
    expect(eleven.neighbours[0]?.title).toBe("Ebbinghaus reaprendeu listas de sílabas sem sentido");
    expect(eleven.neighbours[1]?.quote).toBe(
      "“No dia seguinte, reaprender a lista exigiu um terço a menos de repetições.”"
    );
    expect(eleven.center.title).toBe(
      "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem"
    );
    expect(eleven.center.path).toEqual([
      "Memória e aprendizagem",
      "Modelos da curva do esquecimento",
      "Medida de savings"
    ]);
    const forty = buildNeighbours("neighbours-40", "pt-BR");
    expect(forty.neighbours.filter((item) => item.suggested)).toHaveLength(5);
    expect(forty.neighbours.filter((item) => item.band === "high")).toHaveLength(6);
    expect(forty.neighbours[39]?.title).toBe("A curva de 1885 não vale para material com sentido");
  });

  it("makes each smaller set a subset of a bigger one, with one id per note", () => {
    const titles = (name: NeighboursVariantName) =>
      new Set(buildNeighbours(name, "pt-BR").neighbours.map((item) => item.title));
    const within = (small: Set<string>, big: Set<string>) =>
      [...small].every((title) => big.has(title));
    expect(within(titles("neighbours-5"), titles("neighbours-11"))).toBe(true);
    expect(within(titles("neighbours-11"), titles("neighbours-40"))).toBe(true);
    expect(within(titles("neighbours-24"), titles("neighbours-40"))).toBe(true);
    expect(within(titles("panel-8"), titles("neighbours-11"))).toBe(true);
    expect(within(titles("panel-20"), titles("neighbours-40"))).toBe(true);
    const ids = new Map<string, string>();
    for (const name of Object.keys(counts) as NeighboursVariantName[])
      for (const item of buildNeighbours(name, "pt-BR").neighbours) {
        expect(ids.get(item.title) ?? item.id).toBe(item.id);
        ids.set(item.title, item.id);
      }
  });

  it("gives the 5-set all three bands and a suggestion, and the panel sets a layout of their own", () => {
    const five = buildNeighbours("neighbours-5", "en");
    expect(new Set(five.neighbours.map((item) => item.band))).toEqual(
      new Set(["high", "medium", "low"])
    );
    expect(five.neighbours.some((item) => item.suggested)).toBe(true);
    expect(buildNeighbours("panel-8", "en").layout).toBe("panel");
    expect(buildNeighbours("neighbours-24", "en").layout).toBe("map");
  });
});

describe("the topic trees", () => {
  const sizes = (nodes: readonly TreeNode[]) => ({
    areas: nodes.length,
    topics: nodes.flatMap((area) => area.children.filter((child) => !child.direct)).length
  });

  function consistent(nodes: readonly TreeNode[], path: string): void {
    for (const node of nodes) {
      if (node.children.length > 0)
        expect(
          node.children.reduce((sum, child) => sum + child.notes, 0),
          `${path}/${node.name}: notes of its children`
        ).toBe(node.notes);
      consistent(node.children, `${path}/${node.name}`);
    }
  }

  it("topics-30: 30 nodes, 412 notes, +25 in 7 days (5 areas, 17 topics, 8 subtopics)", () => {
    const tree = buildTree("topics-30", "pt-BR");
    expect(tree).toMatchObject({ nodeCount: 30, noteCount: 412, growthCount: 25 });
    expect(sizes(tree.areas)).toEqual({ areas: 5, topics: 17 });
    expect(countNodes(tree.areas) - 5 - 17).toBe(8);
    consistent(tree.areas, "");
    expect(tree.areas[0]?.name).toBe("Memória e aprendizagem");
    expect(tree.areas[0]?.children[0]?.children[0]).toMatchObject({
      name: "Medida de savings",
      notes: 14,
      growth: 9,
      here: true
    });
    expect(tree.areas[2]).toMatchObject({ name: "Ciência aberta", selected: true, warn: true });
  });

  it("topics-300: 300 nodes, 3,000 notes, +212 in 7 days (8 areas, 38 topics)", () => {
    const tree = buildTree("topics-300", "pt-BR");
    expect(tree).toMatchObject({ nodeCount: 300, noteCount: 3000, growthCount: 212 });
    expect(sizes(tree.areas)).toEqual({ areas: 8, topics: 38 });
    const methods = tree.areas.find((area) => area.name === "Métodos de pesquisa");
    expect(methods).toMatchObject({ notes: 340, growth: 60 });
    expect(methods?.children[0]).toMatchObject({ name: "Métodos bayesianos", growth: 24 });
    expect(Math.max(...tree.areas.map((area) => area.growth))).toBe(methods?.growth);
    consistent(tree.areas, "");
  });

  it("topics-1975: ENV-C's size (14 areas, 211 topics, 1,750 subtopics, 18,632 notes)", () => {
    const tree = buildTree("topics-1975", "en");
    expect(tree.nodeCount).toBe(1975);
    expect(tree.noteCount).toBe(18632);
    expect(sizes(tree.areas)).toEqual({ areas: 14, topics: 211 });
    consistent(tree.areas, "");
    expect(tree.growthCount).toBeGreaterThan(0);
    const ids = new Set<string>();
    const walk = (nodes: readonly TreeNode[]) =>
      nodes.forEach((node) => {
        ids.add(node.id);
        walk(node.children);
      });
    walk(tree.areas);
    expect(ids.size).toBe(1975);
  });

  it("names every node in English too (no Portuguese name is left untranslated by accident)", () => {
    const pt = buildTree("topics-300", "pt-BR");
    const en = buildTree("topics-300", "en");
    const collect = (nodes: readonly TreeNode[]): string[] =>
      nodes.flatMap((node) => [node.name, ...collect(node.children)]);
    const same = collect(pt.areas).filter((name, index) => name === collect(en.areas)[index]);
    // Proper names (Newton, Kimchi, Qualia, Levain...) are the same in both; a sentence never is.
    for (const name of same) expect(name.split(" ").length, name).toBeLessThanOrEqual(3);
  });
});

describe("the Ramo branches", () => {
  it("ramo-19 is the record's branch: 19 rows, 4 topics, 2 connections outside, the same library as topics-30", () => {
    const ramo = buildRamo("ramo-19", "pt-BR");
    expect(ramo.rowCount).toBe(19);
    expect(ramo.topicCount).toBe(4);
    expect(ramo.outside).toHaveLength(2);
    expect(ramo.root.name).toBe("Memória e aprendizagem");
    expect(ramo.root.children.map((child) => [child.name, child.notes])).toEqual([
      ["Modelos da curva do esquecimento", 46],
      ["Procedimentos experimentais de memória", 38],
      ["Repetição espaçada", 31],
      ["Linguagem e memória", 26],
      ["", 27]
    ]);
    const library = buildTree("topics-30", "pt-BR").areas[0]!;
    expect(ramo.root.notes).toBe(library.notes);
    expect(library.children.map((child) => child.notes)).toEqual(
      ramo.root.children.map((child) => child.notes)
    );
    const selected: string[] = [];
    const walk = (node: (typeof ramo)["root"]): void => {
      if (node.selected) selected.push(node.name);
      node.children.forEach(walk);
    };
    walk(ramo.root);
    expect(selected).toEqual([
      "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem"
    ]);
  });

  it("ramo-40topics has 40 topics and ramo-300rows exactly 300 rows", () => {
    for (const language of languages) {
      expect(buildRamo("ramo-40topics", language).topicCount).toBe(40);
      expect(buildRamo("ramo-300rows", language).rowCount).toBe(300);
    }
    const names = (variant: RamoVariantName) =>
      buildRamo(variant, "pt-BR").root.children.map((child) => child.name);
    expect(new Set(names("ramo-40topics").filter(Boolean)).size).toBe(40);
  });

  it("has one selected note on the path to the root in each synthetic branch", () => {
    for (const variant of ["ramo-40topics", "ramo-300rows"] as const) {
      let selected = 0;
      const walk = (node: ReturnType<typeof buildRamo>["root"]): void => {
        if (node.selected) selected += 1;
        node.children.forEach(walk);
      };
      walk(buildRamo(variant, "en").root);
      expect(selected, variant).toBe(1);
    }
  });
});

describe("the diff fixtures", () => {
  const variants: DiffVariantName[] = ["diff-6", "diff-12"];

  it.each(variants.map((name) => [name] as const))(
    "%s: every number comes from the flows",
    (name) => {
      for (const language of languages) {
        const diff = buildDiff(name, language);
        const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
        for (const block of diff.before)
          expect(
            sum(diff.flows.filter((flow) => flow.from === block.id).map((flow) => flow.notes)),
            block.id
          ).toBe(block.notes);
        for (const block of diff.after)
          expect(
            sum(diff.flows.filter((flow) => flow.to === block.id).map((flow) => flow.notes)),
            block.id
          ).toBe(block.notes);
        expect(sum(diff.after.map((block) => block.notes))).toBe(diff.totalNotes);
        expect(diff.newPathNotes).toBeGreaterThanOrEqual(diff.movedNotes);
        expect(diff.flows.some((flow) => flow.moved)).toBe(true);
        expect(diff.flows.some((flow) => !flow.moved)).toBe(true);
      }
    }
  );

  it("diff-6 derives its Antes from the topics-30 library (D3) and has the record's shape", () => {
    const diff = buildDiff("diff-6", "pt-BR");
    const area = buildTree("topics-30", "pt-BR").areas[0]!;
    expect(diff.totalNotes).toBe(area.notes);
    expect(diff.before).toHaveLength(6);
    expect(diff.after).toHaveLength(5);
    for (const child of area.children.filter((node) => !node.direct))
      expect(diff.before.find((block) => block.name === child.name)?.notes).toBe(child.notes);
    expect(diff.before.find((block) => block.name === "Tópico sem nome")?.notes).toBe(21);
    expect(diff.before.filter((block) => block.leaves).map((block) => block.name)).toEqual([
      "Tópico sem nome",
      "Efeito de testagem"
    ]);
    expect(diff.after.filter((block) => block.tag).map((block) => [block.name, block.tag])).toEqual(
      [
        ["Medidas de retenção", "new"],
        ["Espaçamento e revisão", "renamed"]
      ]
    );
    expect(diff.after.find((block) => block.name === "Medidas de retenção")?.delta).toBe(9);
    expect(
      diff.after.find((block) => block.name === "Modelos da curva do esquecimento")?.delta
    ).toBe(-6);
    expect(diff.movedNotes).toBe(33);
  });

  it("diff-12 has 12 blocks on each side and 1,140 notes of topics-300", () => {
    const diff = buildDiff("diff-12", "en");
    expect(diff.before).toHaveLength(12);
    expect(diff.after).toHaveLength(12);
    expect(diff.totalNotes).toBe(1140);
    const tree = buildTree("topics-300", "en");
    for (const block of diff.before) {
      const topic = tree.areas
        .flatMap((area) => area.children)
        .find((node) => node.name === block.name);
      expect(topic?.notes, block.name).toBe(block.notes);
    }
  });
});

describe("the density sets", () => {
  const shapes: [DensityVariantName, number, number][] = [
    ["density-10", 10, 3],
    ["density-100", 100, 5],
    ["density-1000", 1000, 8]
  ];

  it.each(shapes)(
    "%s: %i notes, %i topics, titles of 3-120 characters, hubs",
    (name, notes, topics) => {
      for (const language of languages) {
        const set = buildDensity(name, language);
        expect(set.notes).toHaveLength(notes);
        expect(set.total).toBe(notes);
        expect(set.topics).toHaveLength(topics);
        expect(set.relations).toHaveLength(notes * 2);
        for (const note of set.notes) {
          expect(note.title.length, note.title).toBeGreaterThanOrEqual(minTitleLength);
          expect(note.title.length, note.title).toBeLessThanOrEqual(maxTitleLength);
          expect(set.topics.some((topic) => topic.id === note.topicId)).toBe(true);
        }
        const longest = Math.max(...set.notes.map((note) => note.title.length));
        const shortest = Math.min(...set.notes.map((note) => note.title.length));
        expect(longest).toBeGreaterThanOrEqual(80);
        expect(shortest).toBeLessThanOrEqual(8);
        const pairs = new Set(
          set.relations.map((relation) => [relation.from, relation.to].sort().join("|"))
        );
        expect(pairs.size).toBe(set.relations.length);
        expect(set.relations.every((relation) => relation.from !== relation.to)).toBe(true);
        // Hubs: the top notes take far more relations than the median.
        const degrees = set.notes.map((note) => note.degree).sort((a, b) => a - b);
        const median = degrees[Math.floor(degrees.length / 2)] ?? 0;
        const top = set.notes.find((note) => note.id === set.hubs[0]);
        expect(top?.degree ?? 0).toBeGreaterThan(notes >= 100 ? median * 2 : median);
      }
    }
  );

  it("describes the same notes in both languages (same topics, same relations)", () => {
    const pt = buildDensity("density-100", "pt-BR");
    const en = buildDensity("density-100", "en");
    expect(pt.relations).toEqual(en.relations);
    expect(pt.notes.map((note) => note.topicId)).toEqual(en.notes.map((note) => note.topicId));
    expect(pt.notes.map((note) => note.title)).not.toEqual(en.notes.map((note) => note.title));
  });
});
