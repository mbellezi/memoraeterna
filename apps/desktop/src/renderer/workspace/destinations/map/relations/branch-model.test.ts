import { afterEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { topicHueStore } from "../../../../components/graph/topic-hue-store";
import { branchId, branchNotes, branchTopics, sampleBranch } from "./branch-fixtures";
import {
  assignHues,
  branchLevels,
  branchCursorItems,
  branchEdgeDescription,
  branchNodeDescription,
  buildBranchModel,
  colourGroups,
  connectionCounts,
  directionFrom,
  branchUnplacedId,
  hasConnections,
  keptCursor,
  readingOrder,
  topicLabel
} from "./branch-model";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const scope = { kind: "topic", id: branchTopics.fermentation } as const;
/**
 * The one hue map of the sample's tree (finding 1): Fermentação is its parent's third child, its
 * two children the first and second of theirs, Kefir the second of Fermentação lática's.
 */
const sampleHues = () =>
  topicHueStore().set([
    { topicId: branchTopics.fermentation, hue: 2 },
    { topicId: branchTopics.alcoholic, hue: 0 },
    { topicId: branchTopics.lactic, hue: 1 },
    { topicId: branchTopics.kefir, hue: 1 }
  ]);
afterEach(() => topicHueStore().set([]));
const model = (answer = sampleBranch(), t = en) =>
  buildBranchModel(answer, { scope, colourDepth: 1, t });

describe("the branch model", () => {
  it("colours each note by its topic group: the ancestor at the colour depth, or the topic itself", () => {
    const built = model();
    const byId = new Map(built.nodes.map((node) => [node.id, node]));
    // Kefir sits under lática, so its note takes lática's colour.
    expect(byId.get(branchNotes.kefir.id)?.groupId).toBe(branchTopics.lactic);
    // The fallback rule (no store read): the scope is first-level (hue 0), lática its second child: (0 + 1 + 1) % 6.
    expect(byId.get(branchNotes.kefir.id)?.colourIndex).toBe(2);
    expect(byId.get(branchNotes.kombucha.id)?.groupId).toBe(branchTopics.alcoholic);
    // The scope's own notes are a group of their own.
    expect(byId.get(branchNotes.hours.id)?.groupId).toBe(branchTopics.fermentation);
    // Deeper colours: kefir is its own group at depth 2.
    const deeper = buildBranchModel(sampleBranch(), { scope, colourDepth: 2, t: en });
    expect(deeper.nodes.find((node) => node.id === branchNotes.kefir.id)?.groupId).toBe(
      branchTopics.kefir
    );
  });

  it("follows the read model's depths: a scope topic starts at 0, a source's top topics at 1", () => {
    const topics = [
      { id: "a", parentId: "root" },
      { id: "b", parentId: "a" },
      { id: "c", parentId: "b" }
    ];
    expect([...colourGroups(topics, 1, 0)]).toEqual([
      ["a", "a"],
      ["b", "b"],
      ["c", "b"]
    ]);
    expect([...colourGroups(topics, 1, 1)]).toEqual([
      ["a", "a"],
      ["b", "a"],
      ["c", "a"]
    ]);
  });

  it("names every drawn group in the legend, by colour index, the scope's own notes as such", () => {
    // The scope's own notes take the scope topic's own hue from the one map, no exception.
    sampleHues();
    const built = model(sampleBranch(), pt);
    expect(
      built.groups.map((group) => [group.legendLabel, group.colourIndex, group.notes])
    ).toEqual([
      ["Fermentação alcoólica", 0, 2],
      ["Fermentação lática", 1, 4],
      ["Fermentação (notas diretas)", 2, 2]
    ]);
    expect(built.scopeTitle).toBe("Fermentação");
    expect(built.children.map((child) => child.title)).toEqual([
      "Fermentação alcoólica",
      "Fermentação lática"
    ]);
    expect(built.parentId).toBe(branchId("topic:nutrition"));
  });

  it("draws a suggestion dashed, lists the stances drawn in legend order and the super-edges among drawn groups", () => {
    const built = model();
    expect(built.edges.filter((edge) => edge.suggested)).toHaveLength(2);
    expect(built.hasSuggestions).toBe(true);
    expect(built.stances).toEqual(["supports", "contradicts", "extends", "depends_on", "related"]);
    // A stored contrast keeps its own word in the legend, under the contradicts stance.
    expect(built.stanceTypes.contradicts).toBe("contrasts");
    expect(built.superEdges).toHaveLength(2);
    expect(hasConnections(built)).toBe(true);
  });

  it("drops what the answer should not hold: a repeated note, a relation to a note not drawn, a loop", () => {
    const answer = sampleBranch();
    const acid = branchNotes.acid;
    const built = model({
      ...answer,
      nodes: [...answer.nodes, acid],
      edges: [
        ...answer.edges,
        {
          id: branchId("edge:loop"),
          a: acid.id,
          b: acid.id,
          direction: "symmetric" as const,
          type: "related",
          stance: "related",
          band: null,
          suggested: false
        },
        {
          id: branchId("edge:outside"),
          a: acid.id,
          b: branchId("note:not-drawn"),
          direction: "lo_to_hi" as const,
          type: "supports",
          stance: "supports",
          band: "apply",
          suggested: false
        }
      ],
      superEdges: [
        ...answer.superEdges,
        { a: branchTopics.lactic, b: branchTopics.history, weight: 9, suggested: 0 }
      ]
    });
    expect(built.nodes).toHaveLength(8);
    expect(built.edges).toHaveLength(7);
    expect(built.superEdges).toHaveLength(2);
  });

  it("says a note, a relation and a group in words, never by colour", () => {
    const built = model(sampleBranch(), pt);
    const counts = connectionCounts(built);
    const acid = built.nodes.find((node) => node.id === branchNotes.acid.id)!;
    expect(branchNodeDescription(built, acid, counts.get(acid.id)!, pt)).toMatch(
      /^O ácido lático inibe patógenos\. Tópico: Fermentação lática\. \d+\u00a0conexões/u
    );
    const titleOf = (id: string) => built.nodes.find((node) => node.id === id)?.title ?? "";
    const supports = built.edges.find((edge) => edge.type === "supports")!;
    const sentence = branchEdgeDescription(supports, titleOf, pt);
    expect(sentence).toContain("apoia");
    expect(sentence).toContain("“A fermentação começa em horas”");
    const suggested = built.edges.find((edge) => edge.suggested)!;
    expect(branchEdgeDescription(suggested, titleOf, pt)).toContain("Sugerida");
  });

  it("walks the most connected notes first, then the relations", () => {
    const items = branchCursorItems(model());
    expect(items[0]).toEqual({ type: "node", id: branchNotes.acid.id });
    expect(items.filter((item) => item.type === "edge")).toHaveLength(7);
  });

  it("names an unnamed topic and a source scope in the interface's words", () => {
    expect(topicLabel(pt, "  ")).toBe("Tópico sem nome");
    const answer = sampleBranch({
      nodes: [{ ...branchNotes.acid, topicId: null }, branchNotes.kombucha],
      edges: []
    });
    const source = buildBranchModel(answer, {
      scope: { kind: "source", id: branchId("source") },
      colourDepth: 1,
      sourceTitle: null,
      t: pt
    });
    expect(source.scopeTitle).toBe("esta fonte");
    expect(source.unplaced).toBe(1);
    // The unplaced note is a member of the reserved group "Sem tópico", never of an empty id (V9).
    expect(source.nodes.find((node) => node.title === branchNotes.acid.title)?.groupId).toBe(
      branchUnplacedId
    );
    expect(source.groups.find((group) => group.id === branchUnplacedId)?.colourIndex).toBeNull();
    expect(source.children).toEqual([]);
    expect(hasConnections(source)).toBe(false);
  });
});

describe("the keyboard cursor across a re-read", () => {
  it("stays on the note or relation it stood on, wherever it now sits, and leaves a gone one", () => {
    const before = branchCursorItems(model());
    const answer = sampleBranch();
    const edge = before.find((item) => item.type === "edge")!;
    const after = branchCursorItems(
      model({ ...answer, edges: answer.edges.filter((other) => other.id !== edge.id) })
    );
    const note = before[0]!;
    expect(after[keptCursor(after, note)!]).toEqual(note);
    expect(keptCursor(after, edge)).toBeNull();
    expect(keptCursor(after, null)).toBeNull();
  });
});

describe("the grouping levels of a branch (gate U2)", () => {
  it("counts down to the deepest topic, the scope at 0 and a source's topics from 1, at least 1", () => {
    const topics = sampleBranch().topics;
    // Fermentação (0) › Fermentação lática (1) › Kefir (2).
    expect(branchLevels(topics, 0)).toBe(2);
    // The scope topic alone: one level, as on a one-level tree.
    expect(branchLevels(topics.slice(0, 1), 0)).toBe(1);
    // A source's root topics stand at 1.
    expect(branchLevels([{ id: branchTopics.lactic, parentId: null }], 1)).toBe(1);
    expect(branchLevels([], 0)).toBe(1);
  });
});

describe("the direction of a relation (F6 ND17)", () => {
  const withDirection = (
    id: string,
    direction: "lo_to_hi" | "hi_to_lo" | "symmetric" | "unknown"
  ) => {
    const answer = sampleBranch();
    return model({
      ...answer,
      edges: answer.edges.map((edge) => (edge.id === id ? { ...edge, direction } : edge))
    });
  };
  const supports = sampleBranch().edges.find((edge) => edge.type === "supports")!;
  const titleOf = (built: ReturnType<typeof model>) => (id: string) =>
    built.nodes.find((node) => node.id === id)?.title ?? "";
  const edgeOf = (built: ReturnType<typeof model>) =>
    built.edges.find((entry) => entry.id === supports.id)!;

  it("reads from the subject to the object when a direction was given, and in the stored order when none was", () => {
    for (const direction of ["lo_to_hi", "hi_to_lo"] as const) {
      const edge = edgeOf(withDirection(supports.id, direction));
      expect(edge.directed).toBe(true);
      expect(edge.from).toBe(direction === "lo_to_hi" ? edge.a : edge.b);
      expect(edge.to).toBe(direction === "lo_to_hi" ? edge.b : edge.a);
      expect(readingOrder(edge)).toEqual({ from: edge.from, to: edge.to, directed: true });
    }
    for (const direction of ["symmetric", "unknown"] as const) {
      const edge = edgeOf(withDirection(supports.id, direction));
      expect(edge.directed).toBe(false);
      expect([edge.from, edge.to]).toEqual([edge.a, edge.b]);
    }
  });

  it("flips the sentence with the direction and never states one that was not given", () => {
    const forward = withDirection(supports.id, "lo_to_hi");
    const edge = edgeOf(forward);
    const sentence = (built: ReturnType<typeof model>, t = en) =>
      branchEdgeDescription(edgeOf(built), titleOf(built), t);
    const first = titleOf(forward)(edge.a);
    const second = titleOf(forward)(edge.b);
    expect(sentence(forward)).toBe(`“${first}” supports “${second}”.`);
    expect(sentence(withDirection(supports.id, "hi_to_lo"))).toBe(
      `“${second}” supports “${first}”.`
    );
    // No direction given (the typer's guess is never shown): neither subject nor verb.
    const unknown = withDirection(supports.id, "unknown");
    expect(sentence(unknown)).toBe(`“${first}” and “${second}”: one supports the other.`);
    expect(sentence(unknown, pt)).toContain("uma apoia a outra");
    expect(sentence(unknown)).not.toContain("” supports “");
    // A relation that reads both ways keeps its plain verb.
    const related = sampleBranch().edges.find((entry) => entry.type === "related")!;
    const built = model();
    expect(
      branchEdgeDescription(
        built.edges.find((entry) => entry.id === related.id)!,
        titleOf(built),
        en
      )
    ).toMatch(/is related to/u);
  });

  it("seen from one of its notes, points in, out or nowhere", () => {
    const edge = edgeOf(withDirection(supports.id, "lo_to_hi"));
    expect(directionFrom(edge, edge.a)).toBe("out");
    expect(directionFrom(edge, edge.b)).toBe("in");
    const none = edgeOf(withDirection(supports.id, "unknown"));
    expect(directionFrom(none, none.a)).toBe("none");
  });
});

describe("one colour token for each drawn topic (E1)", () => {
  const groups = (indices: number[]) =>
    indices.map((colourIndex, index) => ({
      id: `g${String(index).padStart(2, "0")}`,
      colourIndex
    }));

  it("keeps the read's token when it is free, and gives a topic that collides the lowest unused one", () => {
    const { hues, shared } = assignHues(groups([0, 0, 1, 1, 5]));
    expect([...hues.values()]).toEqual([0, 1, 2, 3, 5]);
    expect(shared).toBe(false);
  });

  it("never draws two topics in one colour while a token remains, for every count up to six", () => {
    for (let count = 1; count <= 6; count += 1)
      for (const spread of [1, 3, 12]) {
        const indices = Array.from({ length: count }, (_, index) => (index * spread) % 4);
        const { hues, shared } = assignHues(groups(indices));
        expect(new Set(hues.values()).size, `${count} topics, spread ${spread}`).toBe(count);
        expect(shared).toBe(false);
      }
  });

  it("is the same for the same branch, and says so when there are more topics than tokens", () => {
    const many = groups(Array.from({ length: 15 }, (_, index) => index % 12));
    const first = assignHues(many);
    expect(assignHues(many)).toEqual(first);
    expect(first.shared).toBe(true);
    expect(new Set(first.hues.values()).size).toBe(6);
  });

  it("keeps two topics of one colour apart in the key once colours repeat, from 7 to 12 topics (D84 (1))", () => {
    for (let count = 7; count <= 12; count += 1) {
      const scopeId = branchId("topic:many-scope");
      const topics = Array.from({ length: count }, (_, index) => ({
        id: branchId(`topic:many-${index}`),
        title: `Tópico ${String.fromCharCode(65 + index)}`,
        colourIndex: index,
        parentId: scopeId,
        noteCount: 1
      }));
      const answer = sampleBranch({
        topics: [
          { id: scopeId, title: "Escopo", colourIndex: 0, parentId: null, noteCount: 0 },
          ...topics
        ],
        nodes: topics.map((topic, index) => ({
          id: branchId(`note:many-${index}`),
          title: `Nota ${index}`,
          topicId: topic.id,
          degree: 0
        })),
        edges: [],
        superEdges: []
      });
      const built = buildBranchModel(answer, {
        scope: { kind: "topic", id: scopeId },
        colourDepth: 1,
        t: en
      });
      const hues = built.groups.flatMap((group) =>
        group.colourIndex === null ? [] : [group.colourIndex]
      );
      expect(hues, `${count} topics`).toHaveLength(count);
      expect(built.hueShared, `${count} topics`).toBe(true);
      // Siblings under one parent share the five hues that differ from the parent's (T233 round 4).
      expect(new Set(hues).size).toBe(5);
      for (let index = 1; index < hues.length; index += 1)
        expect(hues[index], `${count} topics, key rows ${index} and ${index + 1}`).not.toBe(
          hues[index - 1]
        );
    }
  });

  it("draws the sample branch's topics, all of them, in different tokens", () => {
    sampleHues();
    const built = model();
    const tokens = built.groups.map((group) => group.colourIndex);
    expect(new Set(tokens).size).toBe(tokens.length);
    expect(built.hueShared).toBe(false);
  });
});
