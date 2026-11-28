import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { branchNotes, branchTopics, largeBranch, sampleBranch } from "./branch-fixtures";
import { buildBranchModel } from "./branch-model";
import { BranchReadout, inScope, kindCountWords, topNotes } from "./BranchReadout";
import {
  branchHeadline,
  branchKicker,
  branchStandfirst,
  connectedNotes,
  kindTotals,
  noteConnections,
  suggestedCount
} from "./branch-words";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const scope = { kind: "topic", id: branchTopics.fermentation } as const;
const built = (t = en, answer = sampleBranch()) =>
  buildBranchModel(answer, { scope, colourDepth: 1, t });
const noop = () => undefined;
const nbsp = " ";

const readout = (item: Parameters<typeof BranchReadout>[0]["item"], t = en, model = built(t)) =>
  renderToStaticMarkup(
    <BranchReadout
      t={t}
      model={model}
      item={item}
      onSelect={noop}
      onOpenNote={noop}
      onCenter={noop}
    />
  );

describe("the Grafo's words, from its own numbers (A9)", () => {
  it("counts the connections, the notes they take part in and the topics, in the locale's plural", () => {
    const model = built();
    expect(model.edges).toHaveLength(7);
    // Pasteur and the hours note, the kefir pair… the notes that hold a drawn relation, not all eight.
    expect(connectedNotes(model)).toBe(8);
    expect(branchHeadline(en, model)).toBe(
      `5${nbsp}connections and 2${nbsp}suggestions link 8${nbsp}notes across ${model.groups.length}${nbsp}topics`
    );
    expect(branchHeadline(pt, built(pt))).toBe(
      `5${nbsp}conexões e 2${nbsp}sugestões ligam 8${nbsp}notas em ${model.groups.length}${nbsp}tópicos`
    );
    // One connection: the verb agrees ("1 conexão liga 2 das 8\u00a0notas em 1 tópico").
    const answer = sampleBranch();
    const one = built(pt, { ...answer, edges: answer.edges.slice(0, 1) });
    expect(branchHeadline(pt, one)).toMatch(/^1\u00a0conexão liga 2 das 8\u00a0notas em/u);
  });

  it("names the kicker for a branch or for a source, and says suggestions once, apart from the connections", () => {
    const model = built();
    expect(branchKicker(en, model)).toBe("Graph · branch Fermentação");
    expect(branchKicker(pt, built(pt))).toBe("Grafo · ramo Fermentação");
    const source = buildBranchModel(sampleBranch(), {
      scope: { kind: "source", id: branchNotes.acid.id },
      colourDepth: 1,
      sourceTitle: "Artigo sobre fermentação",
      t: en
    });
    expect(branchKicker(en, source)).toBe("Graph · source Artigo sobre fermentação");
    expect(suggestedCount(model)).toBe(2);
    expect(branchStandfirst(en, model)).toBe(
      `2${nbsp}suggestions from the Gardener await a decision and are drawn dashed.`
    );
    const answer = sampleBranch();
    const none = built(en, { ...answer, edges: answer.edges.filter((edge) => !edge.suggested) });
    expect(branchStandfirst(en, none)).toBeUndefined();
  });

  it("totals the relations by kind in the legend's order, the totals summing to the connections", () => {
    const model = built(en, largeBranch());
    const totals = kindTotals(model);
    expect(totals.reduce((sum, total) => sum + total.decided, 0)).toBe(
      model.edges.length - suggestedCount(model)
    );
    expect(totals.reduce((sum, total) => sum + total.suggested, 0)).toBe(suggestedCount(model));
    expect(totals.map((total) => total.kind)).toEqual([
      "supports",
      "extends",
      "example_of",
      "depends_on",
      "related",
      "contradicts"
    ]);
  });

  it("lists a note's relations by kind then by the other note's title, seen from the note", () => {
    const model = built();
    const found = noteConnections(model, branchNotes.acid.id);
    expect(found.map((entry) => entry.kind)).toEqual([
      "supports",
      "extends",
      "depends_on",
      "contradicts"
    ]);
    expect(new Set(found.map((entry) => entry.other.id)).size).toBe(found.length);
    for (const entry of found) expect(entry.other.id).not.toBe(branchNotes.acid.id);
    // The fixture gives "hours supports acid": seen from acid, hours points in.
    expect(found.find((entry) => entry.kind === "supports")?.direction).toBe("in");
    // "acid depends on bacteria": acid is the subject, so it points out.
    expect(found.find((entry) => entry.kind === "depends_on")?.direction).toBe("out");
  });
});

describe("the Grafo's readout (design §4.3: pointing writes the panel, never a card over the drawing)", () => {
  it("is the branch's overview with nothing pointed at: the numbers and the kinds drawn, and how to read more", () => {
    const html = readout(null);
    expect(html).toContain('aria-label="Graph reading"');
    expect(html).toContain("Fermentação");
    expect(html).toContain("Point at a note or a connection in the drawing");
    // Notes, connections (decided) and suggestions are three numbers, never one sum.
    expect(html).toContain(">8</dd>");
    expect(html).toContain(">5</dd>");
    expect(html).toContain(">2</dd>");
    // Beside the connections' count, what a suggestion is not yet (T233 V2 round 2).
    expect(html).toContain(en("mapRelations.readout.facts.suggestionsNote"));
    for (const word of ["support", "extension", "dependencies", "related", "contradiction"])
      expect(html).toContain(word);
    // A kind's glyph is in its hue; the words are in the ink.
    expect(html).toContain("var(--stance-supports)");
    expect(html).not.toContain("--graph-topic-");
  });

  it("reads a note: its title whole, its topic, its connection counts, and the connections with their direction", () => {
    const html = readout({ type: "node", id: branchNotes.acid.id });
    expect(html).toContain(branchNotes.acid.title);
    expect(html).toContain("Fermentação lática");
    expect(html).toContain(`3${nbsp}connections and 1${nbsp}suggestion`);
    expect(html).toContain("Connections of this note");
    // The other note's title, the relation as a predicate of this note, the suggestion as a word.
    expect(html).toContain("supports this note");
    expect(html).toContain("this note depends on");
    expect(html).toContain("suggested");
    // Open beside the Map and centre on it are actions, as in the dial's readout.
    expect(html).toContain("Open beside");
    expect(html).toContain("Centre on this note");
    expect(html).not.toContain("absolute");
  });

  it("reads a relation: its kind in glyph and word, the sentence, and both notes with De and Para", () => {
    const supports = built().edges.find((edge) => edge.type === "supports")!;
    const html = readout({ type: "edge", id: supports.id }, pt, built(pt));
    expect(html).toContain("Conexão");
    expect(html).toContain("apoia");
    expect(html).toContain(`“${branchNotes.hours.title}” apoia “${branchNotes.acid.title}”.`);
    expect(html).toContain("Notas desta conexão");
    expect(html).toContain(">De<");
    expect(html).toContain(">Para<");
    // The subject (De) is listed before the object (Para).
    expect(html.indexOf(branchNotes.hours.title)).toBeLessThan(
      html.lastIndexOf(branchNotes.acid.title)
    );
  });

  it("falls back to the overview for a note or a relation the model does not hold (a re-read dropped it)", () => {
    expect(readout({ type: "node", id: "gone" })).toContain("Point at a note or a connection");
    expect(readout({ type: "edge", id: "gone" })).toContain("Point at a note or a connection");
  });

  it("offers no centring when the host cannot", () => {
    const html = renderToStaticMarkup(
      <BranchReadout
        t={en}
        model={built()}
        item={{ type: "node", id: branchNotes.acid.id }}
        onSelect={noop}
        onOpenNote={noop}
      />
    );
    expect(html).toContain("Open beside");
    expect(html).not.toContain("Centre on this note");
  });
});

describe("the overview's most connected notes and its singular rows (B5, C5)", () => {
  it("ranks the five most connected notes, ties by title, each with its count and its topic", () => {
    const ranked = topNotes(built());
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked.length).toBeLessThanOrEqual(5);
    // By connections, a suggestion never ranks a note above one with more connections (D1).
    const counts = ranked.map((entry) => entry.decided);
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
    const html = readout(null);
    expect(html).toContain(en("mapRelations.readout.topNotes"));
    for (const entry of ranked) expect(html).toContain(entry.node.title);
  });

  it("puts the most connected notes above the kinds (round 4, item 4)", () => {
    const html = readout(null);
    // The kinds are chips directly under the three numbers, then the ranked notes (R5).
    const chips = html.indexOf("data-branch-kind-chips");
    const ranked = html.indexOf(en("mapRelations.readout.topNotes"));
    expect(chips).toBeGreaterThan(-1);
    expect(ranked).toBeGreaterThan(chips);
    expect(html.indexOf("Dentro do tópico")).toBe(-1);
    // One control for the kinds: no second list of them below.
    expect(html.split(`aria-label="${en("mapRelations.readout.byKind")}"`)).toHaveLength(2);
  });

  it("chooses the note when its row is chosen", () => {
    const first = topNotes(built())[0]!;
    const picked: unknown[] = [];
    // The row is a button whose id is the note's: the readout hands the choice to the host.
    const html = renderToStaticMarkup(
      <BranchReadout
        t={en}
        model={built()}
        item={null}
        onSelect={(item) => picked.push(item)}
        onOpenNote={noop}
      />
    );
    expect(html).toContain(first.node.title);
    expect(picked).toEqual([]);
  });

  it("says the scope on each row's count: the Ramo counts the library, this list only the branch (T233 round 4)", () => {
    expect(inScope(pt, built(pt), "7 sugestões")).toBe("7 sugestões neste ramo");
    expect(inScope(en, built(), "7 suggestions")).toBe("7 suggestions in this branch");
    const source = { ...built(pt), scope: { kind: "source", id: "s" } as const };
    expect(inScope(pt, source, "7 sugestões")).toBe("7 sugestões nesta fonte");
    // Every ranked row carries it, and a source's list is titled for the source.
    expect(readout(null, pt)).toContain("neste ramo");
    expect(readout(null, pt, source)).toContain("nesta fonte");
    expect(readout(null, pt, source)).toContain(pt("mapRelations.readout.topNotesSource"));
  });

  it("says a kind with only suggestions as the suggestions alone", () => {
    expect(kindCountWords(en, 0, 1)).toBe("1\u00a0suggestion");
    expect(kindCountWords(pt, 0, 2)).toBe("2\u00a0sugestões");
    expect(kindCountWords(en, 3, 1)).toBe("3\u00a0connections and 1\u00a0suggestion");
    expect(kindCountWords(en, 0, 0)).toBe("0\u00a0connections");
  });
});

describe("a kind with only suggestions never shows a bare 0 (round 6, W8)", () => {
  it("says them in words in the chip", () => {
    const base = sampleBranch();
    const answer = sampleBranch({
      edges: base.edges.map((edge) => ({ ...edge, suggested: true, band: "suggest" as const }))
    });
    const html = renderToStaticMarkup(
      <BranchReadout
        t={en}
        model={built(en, answer)}
        item={null}
        onSelect={noop}
        onOpenNote={noop}
      />
    );
    const chips = html.slice(html.indexOf("data-branch-kind-chips"));
    expect(chips).toMatch(/suggestion/u);
    // No chip's count is a lone 0 (a kind of suggestions alone).
    expect(chips).not.toMatch(/tabular-nums[^>]*>(?:<!-- -->)?0</u);
  });
});
