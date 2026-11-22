import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { suggestionWords } from "../../../../lib/connection-words";
import { branchId, branchNotes, branchTopics, largeBranch, sampleBranch } from "./branch-fixtures";
import {
  branchUnplacedId,
  buildBranchModel,
  edgesTouching,
  linksOutOf,
  topicLines,
  type BranchCursorItem
} from "./branch-model";
import { escapeStep, survivingPicture, type PictureState } from "./branch-state";
import { BranchReadout } from "./BranchReadout";
import { branchCutNotice, branchHeadline, topicSummary } from "./branch-words";
import { groupLinks } from "./table-model";

const en = createTranslator("en");
const scope = { kind: "topic", id: branchTopics.fermentation } as const;
const model = (answer = sampleBranch()) =>
  buildBranchModel(answer, { scope, colourDepth: 1, t: en });

const across = (built: ReturnType<typeof model>) => {
  const groupOf = new Map(built.nodes.map((node) => [node.id, node.groupId]));
  return built.edges.filter((edge) => groupOf.get(edge.a) !== groupOf.get(edge.b));
};

describe("the lines between topics are counted from the drawn relations (V1)", () => {
  for (const [name, answer] of [
    ["a small branch", sampleBranch()],
    ["a branch the read cut", largeBranch({ noteTotal: 5000 })]
  ] as const) {
    it(`say what the table lists and the headline counts: ${name}`, () => {
      const built = model(answer);
      const lines = topicLines(built, null);
      const drawn = across(built);
      // Every drawn relation between two topics is in exactly one line, connections and suggestions apart.
      expect(lines.reduce((sum, line) => sum + line.decided + line.suggested, 0)).toBe(
        drawn.length
      );
      expect(lines.reduce((sum, line) => sum + line.suggested, 0)).toBe(
        drawn.filter((edge) => edge.suggested).length
      );
      // A line's number is its connections only: a suggestion is never in the same sum.
      for (const line of lines) expect(line.count).toBe(line.decided);
      // The table's list is the same numbers.
      const listed = groupLinks(built);
      expect(listed.map((link) => link.weight - link.suggested).sort()).toEqual(
        lines.map((line) => line.decided).sort()
      );
      // And the model's own pairs are these.
      expect(built.superEdges.map((pair) => pair.weight).sort()).toEqual(
        lines.map((line) => line.decided + line.suggested).sort()
      );
    });
  }

  it("draws a pair of suggestions only as a dashed line with no number", () => {
    const built = model();
    const only = topicLines(built, null).filter((line) => line.decided === 0);
    expect(only.length).toBeGreaterThan(0);
    for (const line of only) {
      expect(line.dashed).toBe(true);
      expect(line.count).toBe(0);
    }
    for (const line of topicLines(built, null).filter((entry) => entry.decided > 0))
      expect(line.dashed).toBe(false);
  });
});

describe("the topic view honours the kind and the suggestions filters (V10)", () => {
  it("counts only the suggestions under the suggestions filter, every line dashed, and drops pairs without one", () => {
    const built = model();
    const all = topicLines(built, null);
    const lines = topicLines(built, { type: "suggested", key: "suggested" });
    const suggested = across(built).filter((edge) => edge.suggested);
    expect(lines.reduce((sum, line) => sum + line.count, 0)).toBe(suggested.length);
    expect(lines.every((line) => line.dashed && line.decided === 0)).toBe(true);
    expect(lines.length).toBeLessThanOrEqual(all.length);
    expect(lines.every((line) => line.suggested > 0)).toBe(true);
  });

  it("counts only one kind under a kind filter, and draws no line for a pair with none of it", () => {
    const built = model(largeBranch());
    for (const stance of built.stances) {
      const lines = topicLines(built, { type: "kind", key: stance });
      const of = across(built).filter((edge) => edge.stance === stance);
      expect(lines.reduce((sum, line) => sum + line.decided + line.suggested, 0)).toBe(of.length);
      expect(lines.every((line) => line.decided + line.suggested > 0)).toBe(true);
    }
    expect(topicLines(built, { type: "kind", key: "no-such-kind" })).toEqual([]);
  });
});

describe("what a read cut says, truthfully (V3, V4)", () => {
  it("keeps the true total of the scope's notes, additive: an answer without it holds what it drew", () => {
    expect(model(sampleBranch()).capped).toBe(false);
    expect(model(sampleBranch()).totalNotes).toBe(8);
    const cut = model(sampleBranch({ noteTotal: 1000 }));
    expect(cut.capped).toBe(true);
    expect(cut.totalNotes).toBe(1000);
    expect(cut.nodes).toHaveLength(8);
  });

  it("leads a cut read's headline with what is shown, then the same counts; the line under it keeps the advice (G5)", () => {
    const plain = model(sampleBranch());
    const cut = model(sampleBranch({ noteTotal: 1000 }));
    expect(branchHeadline(en, plain)).toMatch(/link 8\s+notes across 3\s+topics$/u);
    // The limit for each topic when the whole branch is under the global limit.
    expect(cut.capReason).toBe("perTopic");
    expect(branchHeadline(en, cut)).toMatch(
      /^The 80 most connected notes of each topic, 8 of 1,000: 5\s+connections and 2\s+suggestions across 3\s+topics$/u
    );
    expect(branchCutNotice(en, plain)).toBeUndefined();
    expect(branchCutNotice(en, cut)).toBe(
      "The graph shows the most connected notes of each topic. Choose a smaller branch to see it all."
    );
    // No number is repeated under the headline.
    expect(branchCutNotice(en, cut)).not.toMatch(/\d/u);
  });

  const thousand = (topicOf: (index: number) => string | null) => {
    const base = largeBranch();
    const nodes = Array.from({ length: 400 }, (_, index) => ({
      ...base.nodes[index % base.nodes.length]!,
      id: branchId(`global:${index}`),
      topicId: topicOf(index)
    }));
    const topics = base.topics.map((topic) => ({ ...topic, noteCount: 500 }));
    return model({ ...base, nodes, topics, edges: [], noteTotal: 1000 });
  };

  it("names the whole branch's limit when only it applied", () => {
    const cut = thousand(() => null);
    expect(cut.capReason).toBe("global");
    expect(branchHeadline(en, cut)).toMatch(/^The 400 most connected notes of 1,000: /u);
    expect(branchCutNotice(en, cut)).toBe(
      "The graph shows the most connected notes. Choose a smaller branch to see it all."
    );
  });

  it("says both limits when a topic was held back at its own inside a branch held back at the whole one (W8)", () => {
    const base = largeBranch();
    const homes = [...new Set(base.nodes.map((node) => node.topicId))];
    const cut = thousand((index) => homes[index % homes.length]!);
    expect(cut.capReason).toBe("both");
    expect(branchHeadline(en, cut)).toMatch(
      /^The 400 most connected notes of 1,000, at most 80 for each topic: /u
    );
  });

  it("counts the topics of the headline without the group of unplaced notes", () => {
    const base = sampleBranch();
    const built = model({
      ...base,
      nodes: base.nodes.map((node, index) => (index < 2 ? { ...node, topicId: null } : node))
    });
    expect(built.groups.at(-1)?.id).toBe(branchUnplacedId);
    expect(built.groups.at(-1)?.unplaced).toBe(true);
    expect(branchHeadline(en, built)).toMatch(/across 3\s+topics$/u);
  });
});

describe("the notes of one topic and the lines that leave it (V8c)", () => {
  it("counts the drawn relations with one end in the topic and the other outside", () => {
    const built = model();
    const groupOf = new Map(built.nodes.map((node) => [node.id, node.groupId]));
    for (const group of built.groups) {
      const out = built.edges.filter(
        (edge) => (groupOf.get(edge.a) === group.id) !== (groupOf.get(edge.b) === group.id)
      );
      expect(linksOutOf(built, group.id)).toBe(out.length);
    }
  });
});

describe("each line between topics is the readout's row of the same pair (W8)", () => {
  /** 80 notes in each of four topics, relations across and inside them: the per-topic limit's size. */
  const eighty = () => {
    const base = largeBranch();
    const homes = [...new Set(base.nodes.map((node) => node.topicId))].slice(0, 4);
    const nodes = Array.from({ length: 320 }, (_, index) => ({
      ...base.nodes[index % base.nodes.length]!,
      id: branchId(`eighty:${index}`),
      topicId: homes[index % homes.length]!,
      degree: 3
    }));
    const edges = Array.from({ length: 300 }, (_, index) => {
      const from = nodes[index]!;
      const to = nodes[(index * 7 + 3) % nodes.length]!;
      const [a, b] = from.id < to.id ? [from.id, to.id] : [to.id, from.id];
      return {
        id: branchId(`eighty-edge:${index}`),
        a,
        b,
        direction: "symmetric" as const,
        type: index % 2 === 0 ? "supports" : "related",
        stance: index % 2 === 0 ? ("supports" as const) : ("related" as const),
        band: index % 9 === 4 ? ("suggest" as const) : ("apply" as const),
        suggested: index % 9 === 4
      };
    }).filter((edge) => edge.a !== edge.b);
    return model({ ...base, nodes, edges, noteTotal: 600 });
  };

  for (const [name, build] of [
    ["the sample", () => model()],
    ["a large branch", () => model(largeBranch())],
    ["an 80-per-topic read", eighty]
  ] as const)
    it(`agrees on connections and suggestions, pair by pair: ${name}`, () => {
      const built = build();
      for (const line of topicLines(built, null)) {
        const row = topicSummary(built, line.a)!.links.find((link) => link.id === line.b);
        expect(row, `${line.a} to ${line.b}`).toBeDefined();
        expect({ decided: row!.decided, suggested: row!.suggested }).toEqual({
          decided: line.decided,
          suggested: line.suggested
        });
        // The same pair seen from the other topic.
        const back = topicSummary(built, line.b)!.links.find((link) => link.id === line.a)!;
        expect({ decided: back.decided, suggested: back.suggested }).toEqual({
          decided: line.decided,
          suggested: line.suggested
        });
      }
    });

  it("reads the 80-per-topic fixture as cut by the per-topic limit", () => {
    expect(eighty().capReason).toBe("perTopic");
  });
});

describe("an open topic lists only the connections that touch it (V8c)", () => {
  it("keeps the relations with an end in the topic, the ones inside it and the ones that leave it", () => {
    const built = model();
    for (const group of built.groups) {
      const touching = edgesTouching(built, group.id);
      const groupOf = new Map(built.nodes.map((node) => [node.id, node.groupId]));
      expect(
        touching.every((edge) => [edge.a, edge.b].some((end) => groupOf.get(end) === group.id))
      ).toBe(true);
      // Inside plus out of it is all of it: nothing the topic touches is left out of its list.
      const inside = touching.filter(
        (edge) => groupOf.get(edge.a) === group.id && groupOf.get(edge.b) === group.id
      );
      expect(inside.length + linksOutOf(built, group.id)).toBe(touching.length);
    }
  });
});

describe("what the picture keeps when the model is read again (V2)", () => {
  const built = model();
  const note: BranchCursorItem = { type: "node", id: branchNotes.acid.id };
  const state: PictureState = {
    selected: note,
    hovered: { type: "edge", id: built.edges[0]!.id },
    filter: { type: "kind", key: built.stances[0]! },
    topic: branchTopics.lactic,
    hoveredTopic: branchTopics.alcoholic
  };

  it("keeps what the new model holds, as the same object", () => {
    expect(survivingPicture(state, built)).toBe(state);
  });

  it("drops a note, a relation, a kind, the suggestions and a topic the new model no longer holds", () => {
    const emptied = model(sampleBranch({ nodes: [], edges: [], topics: [] }));
    const kept = survivingPicture(
      { ...state, filter: { type: "suggested", key: "suggested" } },
      emptied
    );
    expect(kept).toEqual({
      selected: null,
      hovered: null,
      filter: null,
      topic: null,
      hoveredTopic: null
    });
  });
});

describe("one Esc undoes one thing, and never waits on nothing (V7)", () => {
  const rest: PictureState & { drilled: boolean } = {
    selected: null,
    hovered: null,
    filter: null,
    topic: null,
    hoveredTopic: null,
    drilled: false
  };
  const note: BranchCursorItem = { type: "node", id: "n" };

  it("goes from the choice, to the pressed kind or the suggestions, to the open topic, to the chosen topic", () => {
    const all = {
      ...rest,
      selected: note,
      filter: { type: "suggested" as const, key: "suggested" },
      topic: "t",
      drilled: true
    };
    expect(escapeStep(all)).toBe("selection");
    expect(escapeStep({ ...all, selected: null })).toBe("filter");
    expect(escapeStep({ ...all, selected: null, filter: null })).toBe("drill");
    expect(escapeStep({ ...all, selected: null, filter: null, drilled: false })).toBe("topic");
  });

  it("is nothing when nothing is chosen, so the key reaches the full window; a hover is not a choice", () => {
    expect(escapeStep(rest)).toBeNull();
    expect(escapeStep({ ...rest, hovered: note, hoveredTopic: "t" })).toBeNull();
  });
});

describe("the readout of a topic says its connections and its suggestions apart (minor list)", () => {
  const built = model();
  const readout = (topic: string, t = en) =>
    renderToStaticMarkup(
      <BranchReadout
        t={t}
        model={model()}
        item={null}
        topic={topic}
        onSelect={() => undefined}
        onOpenNote={() => undefined}
        onCenter={() => undefined}
      />
    );

  it("counts the links to each other topic by kind, connections and suggestions in two numbers", () => {
    for (const group of built.groups) {
      const summary = topicSummary(built, group.id)!;
      for (const link of summary.links) {
        expect(link.byKind.reduce((sum, kind) => sum + kind.decided, 0)).toBe(link.decided);
        expect(link.byKind.reduce((sum, kind) => sum + kind.suggested, 0)).toBe(link.suggested);
      }
      // Most connections first; a suggestion never ranks a link above one with more connections.
      const decided = summary.links.map((link) => link.decided);
      expect(decided).toEqual([...decided].sort((a, b) => b - a));
    }
  });

  it("prints the connections as the row's number, the suggestions in words, and no kind with a 0", () => {
    // The topic the sample's suggestions touch: its row says them in words, apart from its number.
    const topic = built.groups.find((group) =>
      topicSummary(built, group.id)!.links.some((link) => link.suggested > 0)
    )!;
    expect(topic).toBeDefined();
    const html = readout(topic.id);
    // No "0 supports", "0 depends on": a kind with no connection is not listed.
    expect(html).not.toMatch(
      /(^|[^\d.,])0\s(supports|contradicts|extends|depends|example|related)/u
    );
    const withSuggestions = topicSummary(built, topic.id)!.links.find(
      (link) => link.suggested > 0
    )!;
    expect(html).toContain(suggestionWords(en, withSuggestions.suggested));
  });
});
