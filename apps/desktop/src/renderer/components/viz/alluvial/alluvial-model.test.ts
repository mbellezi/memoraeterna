import { describe, expect, it } from "vitest";
import { ChangesDiffSchema, type TopicDiffNode } from "@app/domain";
import { createTranslator } from "@app/i18n";

import { toTopicDiff, type DiffFixtureInput } from "../__fixtures__/diff-fixtures";
import { cappedFlowsDiff, clampedCountDiff } from "../__fixtures__/contract-edge-fixtures";
import { defaultDiffInput } from "./__fixtures__/alluvial-screen-fixtures";
import { loadDiffInput } from "./__fixtures__/diff-input-fixture";
import {
  alluvialHeadline,
  blockSentence,
  definitionLine,
  impactFacts,
  impactLine,
  impactSentence,
  provenanceForms
} from "./alluvial-copy";
import { alluvialLimits, alluvialModel, ribbonsAt, type AlluvialModel } from "./alluvial-model";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");
const unnamed = "Tópico sem nome";

const inputs = {
  "diff-6": { "pt-BR": await loadDiffInput("diff-6"), en: await loadDiffInput("diff-6", "en") },
  "diff-12": { "pt-BR": await loadDiffInput("diff-12"), en: await loadDiffInput("diff-12", "en") }
};
const buildDiff = (variant: "diff-6" | "diff-12", language: "pt-BR" | "en"): DiffFixtureInput =>
  inputs[variant][language];
const diffOf = (variant: "diff-6" | "diff-12", language: "pt-BR" | "en" = "pt-BR") =>
  toTopicDiff(buildDiff(variant, language));
const modelOf = (variant: "diff-6" | "diff-12", language: "pt-BR" | "en" = "pt-BR") =>
  alluvialModel(diffOf(variant, language), { unnamed });

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** Σ out of every block = its notes before; Σ into every block = its notes after (the flows' sums). */
function expectReconciles(model: AlluvialModel) {
  for (const block of model.before)
    expect(sum(ribbonsAt(model, block).map((r) => r.notes)), block.key).toBe(block.notes);
  for (const block of model.after)
    expect(sum(ribbonsAt(model, block).map((r) => r.notes)), block.key).toBe(block.notes);
  expect(model.notes.before).toBe(model.notes.after);
}

describe("alluvialModel on the record's proposal (diff-6)", () => {
  const model = modelOf("diff-6");

  it("draws the six topics before and five after, in tree and barycentre order", () => {
    expect(model.before.map((b) => b.name)).toEqual([
      "Modelos da curva do esquecimento",
      "Procedimentos experimentais de memória",
      "Repetição espaçada",
      "Linguagem e memória",
      "Tópico sem nome",
      "Efeito de testagem"
    ]);
    expect(model.after.map((b) => b.name)).toEqual([
      "Modelos da curva do esquecimento",
      "Medidas de retenção",
      "Procedimentos experimentais de memória",
      "Espaçamento e revisão",
      "Linguagem e memória"
    ]);
    expect(model.before.filter((b) => b.kind === "leaves").map((b) => b.name)).toEqual([
      "Tópico sem nome",
      "Efeito de testagem"
    ]);
    expect(model.after.find((b) => b.kind === "new")?.name).toBe("Medidas de retenção");
    expect(model.scope).toBe("Memória e aprendizagem");
  });

  it("reconciles every block with its ribbons, on both sides", () => {
    expectReconciles(model);
    expect(model.notes.before).toBe(168);
  });

  it("marks the moved notes, the stays and the renamed topic's stays", () => {
    const kinds = (kind: string) => model.ribbons.filter((r) => r.kind === kind);
    expect(sum(kinds("moved").map((r) => r.notes))).toBe(33);
    expect(kinds("path").map((r) => [r.key, r.notes])).toEqual([[expect.any(String), 31]]);
    const renamed = model.after.find((b) => b.path?.renamed)!;
    expect(renamed.wasName).toBe("Repetição espaçada");
    expect(renamed.delta).toBe(8);
  });

  it("counts the impact numbers from the read (pathChanged, flows) and states no lost connection", () => {
    expect(model.impact).toEqual({
      newPath: 64,
      moved: 33,
      outOfTree: 0,
      pathOnly: 31,
      newTopics: 1,
      leaving: 2,
      renamed: 1,
      relocated: 0,
      lostConnections: 0
    });
    // One sentence says both counts (round 2, B3); the other figures follow it.
    expect(impactSentence(pt, model)?.replace(/\u00a0/gu, " ")).toBe(
      "64 notas ganham caminho novo: 33 trocam de tópico e 31 só acompanham um tópico renomeado"
    );
    expect(impactFacts(pt, model).map((f) => `${f.value} ${f.label}`)).toEqual([
      "1 tópico novo",
      "2 tópicos saem",
      "1 renomeado",
      "0 conexões perdidas"
    ]);
    expect(definitionLine(pt, model)).toBe(
      "Caminho novo: a nota passa a ter outro endereço na árvore; 31 das 64 só porque Repetição espaçada vira Espaçamento e revisão."
    );
    expect(impactLine(pt, model).replace(/\u00a0/gu, " ")).toBe(
      "64 notas ganham caminho novo: 33 trocam de tópico e 31 só acompanham um tópico renomeado · 0 conexões perdidas"
    );
  });

  it("states a headline its own numbers make true, in each language", () => {
    expect(alluvialHeadline(pt, model).replace(/\u00a0/gu, " ")).toBe(
      "33 das 168 notas trocam de tópico, e 6 tópicos viram 5"
    );
    const english = modelOf("diff-6", "en");
    expect(alluvialHeadline(en, english).replace(/\u00a0/gu, " ")).toBe(
      "33 of 168 notes change topic, and 6 topics become 5"
    );
    for (const locale of ["es", "fr", "it"] as const)
      expect(alluvialHeadline(createTranslator(locale), english)).toMatch(/33.*168.*6.*5/u);
  });

  it("says where each topic's notes come from and go (provenance lines)", () => {
    const row = (name: string) => model.rows.find((r) => r.name === name)!;
    expect(provenanceForms(pt, row("Medidas de retenção"))[0]).toBe(
      "6 de Modelos da curva do esquecimento e 3 de Tópico sem nome, que sai"
    );
    expect(provenanceForms(pt, row("Modelos da curva do esquecimento"))[0]).toBe(
      "6 vão para Medidas de retenção"
    );
    expect(provenanceForms(pt, row("Espaçamento e revisão"))[0]).toBe(
      "era Repetição espaçada; 8 de Tópico sem nome, que sai"
    );
    expect(provenanceForms(pt, row("Linguagem e memória"))).toEqual(["sem mudança"]);
    // The table holds every row: the six topics before and the new one.
    expect(model.rows).toHaveLength(7);
    const medidas = model.after.find((b) => b.kind === "new")!;
    expect(blockSentence(pt, model, medidas).replace(/\u00a0/gu, " ")).toBe(
      "Medidas de retenção: novo, 9 notas; 6 de Modelos da curva do esquecimento e 3 de Tópico sem nome, que sai"
    );
  });

  it("is deterministic and ignores the read's node order", () => {
    const diff = diffOf("diff-6");
    const shuffled = { ...diff, nodes: [...diff.nodes].reverse() };
    expect(alluvialModel(shuffled, { unnamed })).toEqual(model);
  });
});

describe("the fold beyond eight topics (diff-12)", () => {
  const model = modelOf("diff-12");

  it("folds the unchanged siblings into one block a side, the changed topics always drawn", () => {
    const fold = model.before.at(-1)!;
    expect(fold.kind).toBe("fold");
    expect(model.after.at(-1)!.kind).toBe("fold");
    expect(fold.topics).toBe(4);
    expect(fold.notes).toBe(116 + 91 + 82 + 74);
    expect(model.before.filter((b) => b.kind !== "fold")).toHaveLength(8);
    expect(model.after.filter((b) => b.kind !== "fold")).toHaveLength(8);
    expect(model.topics).toEqual({ before: 12, after: 12 });
    expectReconciles(model);
    // The table still holds every topic: 12 before, the new one (13 rows).
    expect(model.rows).toHaveLength(13);
    expect(model.rows.filter((r) => r.blockKeys.includes("a:fold"))).toHaveLength(4);
  });

  it("draws the unchanged topics when they fit", () => {
    // Without two changed topics there is room for the unchanged ones.
    const diff = diffOf("diff-12");
    const few = {
      ...diff,
      nodes: diff.nodes.filter((n) => n.change === "context" || n.change === "items"),
      flows: diff.flows.filter(
        (f) =>
          diff.nodes.find((n) => n.id === f.from)?.change === "items" &&
          diff.nodes.find((n) => n.id === f.to)?.change === "items"
      )
    };
    const drawn = alluvialModel(few, { unnamed });
    expect(drawn.before.some((b) => b.kind === "fold")).toBe(false);
    expect(drawn.before.length).toBeLessThanOrEqual(alluvialLimits.topicsPerSide);
  });

  it("adds the siblings the read left out to the fold", () => {
    const diff = { ...diffOf("diff-12"), siblingsHidden: { topics: 5, items: 40 } };
    const folded = alluvialModel(diff, { unnamed });
    const fold = folded.before.at(-1)!;
    expect(fold.topics).toBe(9);
    expect(fold.notes).toBe(116 + 91 + 82 + 74 + 40);
    expect(folded.topics.before).toBe(17);
    expectReconciles(folded);
  });
});

describe("edges of the read", () => {
  const library: DiffFixtureInput = buildDiff("diff-6", "en");

  it("gives notes new in the tree and notes out of it a block of their own", () => {
    const diff = toTopicDiff(library);
    const target = diff.nodes.find((n) => n.change === "added")!;
    const source = diff.nodes.find((n) => n.change === "items")!;
    const bump = (node: TopicDiffNode, field: "itemsBefore" | "itemsAfter", by: number) => ({
      ...node,
      [field]: node[field] + by
    });
    const edited = {
      ...diff,
      nodes: diff.nodes.map((n) =>
        n.id === target.id
          ? bump(n, "itemsAfter", 4)
          : n.id === source.id
            ? bump(n, "itemsBefore", 2)
            : n
      ),
      flows: [
        ...diff.flows,
        { from: null, to: target.id, items: 4 },
        { from: source.id, to: null, items: 2 }
      ]
    };
    expect(ChangesDiffSchema.safeParse(edited).success).toBe(true);
    const model = alluvialModel(edited, { unnamed });
    expect(model.before.at(-1)).toMatchObject({ kind: "none", notes: 4 });
    expect(model.after.at(-1)).toMatchObject({ kind: "none", notes: 2 });
    expectReconciles(model);
  });

  it("keeps notes that leave the tree out of the path-only count (pathChanged never counts them)", () => {
    const diff = toTopicDiff(defaultDiffInput("pt-BR"));
    const source = diff.nodes.find((n) => n.titleBefore === "Tópico sem nome")!;
    const edited = {
      ...diff,
      nodes: diff.nodes.map((n) =>
        n.id === source.id ? { ...n, itemsBefore: n.itemsBefore + 10 } : n
      ),
      flows: [...diff.flows, { from: source.id, to: null, items: 10 }]
    };
    expect(ChangesDiffSchema.safeParse(edited).success).toBe(true);
    const { impact } = alluvialModel(edited, { unnamed });
    expect(impact).toMatchObject({ newPath: 64, moved: 43, outOfTree: 10, pathOnly: 31 });
  });

  it("counts the moves a capped read leaves out, and says a clamped read does not add up", () => {
    const capped = alluvialModel(cappedFlowsDiff(), { unnamed });
    expect(capped.hiddenMoves).toBeGreaterThan(0);
    expect(capped.impact.moved).toBeGreaterThanOrEqual(capped.hiddenMoves);
    expect(alluvialModel(clampedCountDiff(), { unnamed }).clamped).toBe(true);
  });

  it("never folds a changed topic, even past eight a side", () => {
    const ids = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const input: DiffFixtureInput = {
      variant: "diff-6",
      scope: "Many",
      before: ids.map((id, i) => ({ id, name: `Topic ${i}`, notes: 10 + i, tag: null })),
      after: ids.map((id, i) => ({ id, name: `Topic ${i}`, notes: 10 + i, tag: null })),
      flows: ids.flatMap((id, i) => [
        { from: id, to: id, notes: 8 + i, moved: false },
        { from: id, to: ids[(i + 1) % ids.length]!, notes: 2, moved: true }
      ])
    };
    const model = alluvialModel(toTopicDiff(input), { unnamed });
    expect(model.before.filter((b) => b.kind === "topic")).toHaveLength(10);
    expect(model.after.filter((b) => b.kind === "topic")).toHaveLength(10);
    expect([...model.before, ...model.after].some((b) => b.kind === "fold")).toBe(false);
    expectReconciles(model);
  });

  it("draws a moved topic's staying notes as a path ribbon and counts it as relocated", () => {
    const diff = toTopicDiff(library);
    const stays = diff.nodes.find(
      (n) => n.change === "context" && n.itemsBefore > 0 && n.itemsBefore === n.itemsAfter
    )!;
    const otherParent = diff.nodes.find(
      (n) => n.id !== stays.id && n.id !== stays.parentAfter && n.existsAfter
    )!;
    const edited = {
      ...diff,
      nodes: diff.nodes.map((n) =>
        n.id === stays.id
          ? {
              ...n,
              change: "moved" as const,
              parentAfter: otherParent.id,
              pathChanged: n.itemsAfter
            }
          : n
      )
    };
    const model = alluvialModel(edited, { unnamed });
    const after = model.after.find((b) => b.topicId === stays.id)!;
    expect(after.path).toEqual({ renamed: false, moved: true });
    expect(model.ribbons.find((r) => r.to === after.key)?.kind).toBe("path");
    expect(model.impact.relocated).toBe(1);
  });

  it("names an unnamed topic with the caller's word", () => {
    const diff = toTopicDiff(library);
    const unnamedDiff = {
      ...diff,
      nodes: diff.nodes.map((n) => (n.change === "added" ? { ...n, titleAfter: null } : n))
    };
    const model = alluvialModel(unnamedDiff, { unnamed: "Unnamed topic" });
    expect(model.after.find((b) => b.kind === "new")?.name).toBe("Unnamed topic");
  });
});
