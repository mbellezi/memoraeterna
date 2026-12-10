import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";
import { relationTypeView } from "../../../../lib/relation-stance";

import { branchTopics, largeBranch, sampleBranch } from "./branch-fixtures";
import { branchUnplacedId, buildBranchModel } from "./branch-model";
import {
  BranchKey,
  KindKey,
  TopicKey,
  branchKeyItems,
  packKeyLines,
  type KeyItemWidth
} from "./branch-key";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const scope = { kind: "topic", id: branchTopics.fermentation } as const;
const built = (t = en, answer = sampleBranch()) =>
  buildBranchModel(answer, { scope, colourDepth: 1, t });

const item = (id: string, text: number, mark = 12): KeyItemWidth => ({ id, mark, text });
/** The key's own state: the markup before the room it keeps for its other state (F7 finding 6). */
const shown = (html: string) => {
  const at = html.indexOf("data-branch-key-room");
  return at < 0 ? html : html.slice(0, html.lastIndexOf("<div", at));
};

describe("packing a key into lines", () => {
  it("keeps every item once, in order, and fills a line before it starts the next", () => {
    const items = [item("a", 60), item("b", 60), item("c", 60), item("d", 60)];
    // Each item takes 16 + 12 + 6 + 62.4 = 96.4 px, the first without its separator room.
    expect(packKeyLines(items, 400)).toEqual([["a", "b", "c", "d"]]);
    expect(packKeyLines(items, 250)).toEqual([
      ["a", "b"],
      ["c", "d"]
    ]);
    expect(packKeyLines([], 100)).toEqual([[]].slice(0, 0));
  });

  it("never ends in a lone item when the line before can give one up", () => {
    // Four items fit a line, the fifth would stand alone: the last line takes one from the line before.
    const items = ["a", "b", "c", "d", "e"].map((id) => item(id, 60));
    expect(packKeyLines(items, 400)).toEqual([
      ["a", "b", "c"],
      ["d", "e"]
    ]);
    // A line of two cannot spare one: the lone last item stays (there is nothing better to do).
    expect(
      packKeyLines(
        ["a", "b", "c"].map((id) => item(id, 60)),
        200
      )
    ).toEqual([["a", "b"], ["c"]]);
  });

  it("holds for any widths and rooms: all items once in order, no empty line, no lone last item after a long line", () => {
    let seed = 17;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let round = 0; round < 300; round += 1) {
      const count = 1 + Math.floor(next() * 14);
      const items = Array.from({ length: count }, (_, index) =>
        item(`i${index}`, 20 + next() * 160, next() < 0.2 ? 0 : 12 + next() * 20)
      );
      const room = 120 + next() * 700;
      const lines = packKeyLines(items, room);
      expect(lines.flat(), `round ${round}`).toEqual(items.map((entry) => entry.id));
      for (const line of lines) expect(line.length).toBeGreaterThan(0);
      if (lines.length > 1 && lines.at(-1)!.length === 1)
        expect(lines.at(-2)!.length, `round ${round}: a lone last item`).toBeLessThanOrEqual(2);
    }
  });
});

describe("the Grafo's key", () => {
  it("draws the line at rest and the notes' own marks in one run; the kinds stand in their own group", () => {
    const model = built(en, largeBranch());
    const items = branchKeyItems(en, model, null, true, "notes");
    const words = items.map((item) => item.text);
    expect(words).toContain(en("mapRelations.key.line"));
    // Each kind's glyph and word and the dashed suggestion are said once, in "Tipos de conexão".
    const kinds = renderToStaticMarkup(<KindKey t={en} model={model} />);
    for (const stance of model.stances)
      expect(kinds).toContain(en(`notePage.stance.${stance}` as never));
    expect(kinds).toContain(en("mapRelations.key.dashed"));
    // The notes view's own marks: the arrowhead, the size of a dot (B3, B5), and the one clause that
    // says the colour systems take turns (A4).
    expect(words).toContain(en("mapRelations.key.arrow"));
    expect(words).toContain(en("mapRelations.key.size"));
    expect(words).toContain(en("mapRelations.key.views"));
    expect(words).toContain(en("mapRelations.key.colours"));
    // The key is behind "Como ler ›" at every width in this view, the topics and kinds with it.
    const html = renderToStaticMarkup(<BranchKey t={en} model={model} folds={false} />);
    expect(html).toContain('data-ramo-key-disclosure="closed"');
    expect(html).not.toContain("data-branch-topic-key");
    const open = renderToStaticMarkup(<BranchKey t={en} model={model} folds={false} defaultOpen />);
    expect(open).toContain('data-ramo-key-disclosure="open"');
    expect(open).toContain("data-branch-topic-key");
    // A kind's hue is on its glyph; the line sample at rest is the boundary token (no hue).
    const marks = renderToStaticMarkup(<>{items.map((item) => item.mark)}</>);
    expect(kinds).toContain("var(--stance-supports)");
    expect(marks).not.toContain("var(--stance-supports)");
    expect(marks).toContain("var(--border-strong)");
  });

  it("says in the topic view that the discs count the notes shown, when the branch was drawn in part (C4)", () => {
    const model = built(en, largeBranch());
    const words = (capped: boolean) =>
      branchKeyItems(en, { ...model, capped }, null, true, "topics").map((item) => item.text);
    expect(words(true)).toContain(en("mapRelations.key.shown"));
    expect(words(false)).not.toContain(en("mapRelations.key.shown"));
  });

  it("keeps the topic swatches in a group apart from the kind key, each topic named beside its colour", () => {
    const model = built(en, largeBranch());
    const html = renderToStaticMarkup(
      <BranchKey t={en} model={model} folds={false} view="topics" />
    );
    const kind = html.indexOf("data-viz-how-to-read");
    const topics = html.indexOf("data-branch-topic-key");
    expect(kind).toBeGreaterThan(-1);
    expect(topics).toBeGreaterThan(kind);
    // The topic group is its own section, not an item of the kind key's list.
    const kindEnd = html.indexOf("</p>", kind);
    expect(topics).toBeGreaterThan(kindEnd);
    const group = html.slice(topics);
    expect(group).toContain(en("mapRelations.key.topicsTitle"));
    for (const entry of model.groups) {
      expect(group).toContain(entry.legendLabel);
      if (entry.colourIndex !== null)
        expect(group).toContain(`var(--graph-topic-${(entry.colourIndex % 6) + 1})`);
    }
    // And the kind key carries no topic colour.
    expect(html.slice(kind, kindEnd)).not.toContain("--graph-topic-");
    // Relation hues stay out of the topic group.
    expect(group).not.toContain("--stance-");
  });

  it("says the kinds in a titled group of their own, by glyph and word, never as a filled dot", () => {
    const model = built(en, largeBranch());
    const html = shown(
      renderToStaticMarkup(
        <BranchKey t={en} model={model} folds={false} view="notes" defaultOpen />
      )
    );
    const topics = html.indexOf("data-branch-topic-key");
    const kinds = html.indexOf("data-branch-kind-key");
    expect(topics).toBeGreaterThan(-1);
    // Two groups, the topics first, the kinds under them behind a rule.
    expect(kinds).toBeGreaterThan(topics);
    const group = html.slice(kinds);
    expect(group).toContain(en("mapRelations.key.kinds"));
    expect(group).toContain("border-t");
    for (const stance of model.stances) {
      expect(group).toContain(`data-branch-kind-key-item="${stance}"`);
      expect(group).toContain(en(relationTypeView(stance).wordKey));
    }
    if (model.hasSuggestions) expect(group).toContain(en("mapRelations.key.dashed"));
    // A kind is a glyph on the neutral ground: no topic colour, no round swatch.
    expect(group).not.toContain("--graph-topic-");
    expect(group).not.toContain("rounded-full");
    // The topic view draws no kind on its lines: no kind group there.
    const topicsView = renderToStaticMarkup(
      <BranchKey t={en} model={model} folds={false} view="topics" />
    );
    expect(topicsView).not.toContain("data-branch-kind-key");
  });

  it("names the notes the tree has not placed with the ink, never with a hue", () => {
    const base = sampleBranch();
    const model = built(en, {
      ...base,
      nodes: base.nodes.map((node, index) => (index < 2 ? { ...node, topicId: null } : node))
    });
    // A real, named group, last, with a reserved id (V9).
    const group = model.groups.at(-1)!;
    expect(group.unplaced).toBe(true);
    expect(group.id).toBe(branchUnplacedId);
    expect(group.title).toBe(en("mapRelations.group.unplaced"));
    expect(group.colourIndex).toBeNull();
    const html = renderToStaticMarkup(<TopicKey t={en} model={model} width={null} />);
    expect(html).toContain(en("mapRelations.group.unplaced"));
    // Option B: the neutral tile with the neutral note dot, never a topic's tint or ink.
    expect(html).toContain("background:var(--graph-note-dot)");
  });

  it("is the Ramo's disclosure under 1200 px, closed at first, the topics and kinds inside it", () => {
    const model = built(pt, largeBranch());
    const html = renderToStaticMarkup(<BranchKey t={pt} model={model} folds />);
    expect(html).toContain('data-ramo-key-disclosure="closed"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("data-viz-how-to-read");
    // The topics and the kinds open and close with the marks (the owner's finding of 2026-12-03);
    // the shortcuts stay in view.
    expect(html).not.toContain("data-branch-topic-key");
    expect(html).not.toContain("data-branch-kind-key");
    expect(html).toContain("data-branch-shortcut-key");
    const open = shown(renderToStaticMarkup(<BranchKey t={pt} model={model} folds defaultOpen />));
    const disclosure = open.indexOf("data-ramo-key-disclosure");
    const shortcuts = open.indexOf("data-branch-shortcut-key");
    for (const group of ["data-branch-topic-key", "data-branch-kind-key"]) {
      expect(open.indexOf(group)).toBeGreaterThan(disclosure);
      expect(open.indexOf(group)).toBeLessThan(shortcuts);
    }
  });

  it("starts a line where the packer breaks it, so a wrapped key never ends in a lone item", () => {
    const model = built(en, largeBranch());
    const loose = branchKeyItems(en, model, null);
    expect(loose.some((entry) => entry.breakBefore)).toBe(false);
    for (const width of [300, 360, 420, 520, 640, 760]) {
      const items = branchKeyItems(en, model, width);
      const breaks = items.flatMap((entry, index) => (entry.breakBefore ? [index] : []));
      const starts = [0, ...breaks];
      const sizes = starts.map((start, index) => (starts[index + 1] ?? items.length) - start);
      // The rule of `packKeyLines`: a lone last item only after a line too short to spare one.
      if (sizes.length > 1 && sizes.at(-1) === 1)
        expect(sizes.at(-2)!, `at ${width} px: ${sizes.join("+")}`).toBeLessThanOrEqual(2);
    }
    expect(branchKeyItems(en, model, 360).some((entry) => entry.breakBefore)).toBe(true);
    // A wide room needs no break.
    expect(branchKeyItems(en, model, 4000).some((entry) => entry.breakBefore)).toBe(false);
  });
});

describe("the key follows the state (round 4, item 3)", () => {
  it("steps the topic swatches to ink and says what the canvas now shows while connections are emphasised", () => {
    const model = built(en, largeBranch());
    const at = renderToStaticMarkup(<TopicKey t={en} model={model} width={null} />);
    expect(at).toContain("--graph-topic-");
    const on = renderToStaticMarkup(<TopicKey t={en} model={model} width={null} emphasised />);
    expect(on).not.toContain("--graph-topic-");
    // The names stay: the readout and the clusters still say which topic is which.
    for (const group of model.groups) expect(on).toContain(group.legendLabel);
    // What the canvas shows now is said in view, with "Como ler" closed.
    const key = (emphasised: boolean) =>
      shown(
        renderToStaticMarkup(
          <BranchKey t={en} model={model} folds view="notes" emphasised={emphasised} />
        )
      );
    expect(key(true)).toContain(en("mapRelations.key.emphasis"));
    expect(key(true)).toContain('data-ramo-key-disclosure="closed"');
    expect(key(false)).not.toContain("data-branch-key-emphasis");
  });

  it("keeps the room of its other state, so a hover never resizes the canvas above it (F7 finding 6)", () => {
    const model = built(en, largeBranch());
    const key = (emphasised: boolean) =>
      renderToStaticMarkup(
        <BranchKey
          t={en}
          model={model}
          folds={false}
          view="notes"
          emphasised={emphasised}
          bundled
          bandPairs={3}
          bandsPrinted={3}
        />
      );
    const room = 'aria-hidden="true" inert="" class="invisible';
    for (const emphasised of [false, true]) {
      const html = key(emphasised);
      // Both states are laid out in one cell: the band line of the rest and the emphasis line.
      expect(html).toContain("data-branch-key-notes");
      expect(html).toContain("data-branch-key-emphasis");
      // The other state is unseen, unread and out of the tab order; the state's own comes first.
      expect(html).toContain(room);
      const own = html.slice(0, html.indexOf(room));
      expect(own.includes("data-branch-key-emphasis")).toBe(emphasised);
      expect(own.includes("data-branch-key-notes")).toBe(!emphasised);
    }
  });

  it("speaks of a topic's area only where the canvas draws one: two topics or more (live flat 960, Sat 2026-11-28)", () => {
    const many = built(en, largeBranch());
    expect(many.groups.length).toBeGreaterThanOrEqual(2);
    expect(renderToStaticMarkup(<TopicKey t={en} model={many} width={null} />)).toContain(
      "data-branch-key-area"
    );
    // A branch of one topic: the canvas draws no hull (its `hasTopics` is false), so no "area" line.
    const base = sampleBranch();
    const only = base.nodes.find((node) => node.topicId !== null)!.topicId;
    const one = built(en, {
      ...base,
      nodes: base.nodes.map((node) => ({ ...node, topicId: only }))
    });
    expect(one.groups).toHaveLength(1);
    // Nor a "Tópicos" group: one topic has nothing to tell apart (the owner's finding of 2026-12-03).
    expect(renderToStaticMarkup(<TopicKey t={en} model={one} width={null} />)).toBe("");
    const open = renderToStaticMarkup(
      <BranchKey t={en} model={one} folds view="notes" defaultOpen />
    );
    expect(open).not.toContain("data-branch-topic-key");
    expect(open).not.toContain(en("mapRelations.key.topicsTitle"));
  });

  it("says what a number in brackets is, only while a label with one is on screen (R7)", () => {
    const model = built(en, largeBranch());
    const words = (twins: boolean) =>
      branchKeyItems(en, model, null, true, "notes", { twins }).map((item) => item.text);
    expect(words(true)).toContain(en("mapRelations.key.twin"));
    expect(words(false)).not.toContain(en("mapRelations.key.twin"));
    expect(en("mapRelations.key.twin")).toBe("a number in brackets = notes with the same title");
  });
});

describe("the key says each thing once (the owner's finding of 2026-11-30)", () => {
  const model = built(en, largeBranch());
  const marks = (emphasised: boolean) =>
    branchKeyItems(en, model, null, true, "notes", { twins: false, emphasised }).map(
      (item) => item.text
    );

  it("keeps the kinds and the dashed line out of the marks' key: they are the kinds group's", () => {
    for (const stance of model.stances)
      expect(marks(false)).not.toContain(en(`notePage.stance.${stance}` as never));
    expect(marks(false)).not.toContain(en("mapRelations.legend.suggested"));
    const kinds = renderToStaticMarkup(<KindKey t={en} model={model} />);
    for (const stance of model.stances)
      expect(kinds).toContain(en(`notePage.stance.${stance}` as never));
    // The line stays a mark of the picture.
    expect(marks(false)).toContain(en("mapRelations.key.line"));
  });

  it("says what a choice does at rest, and what it shows once made, never both", () => {
    expect(marks(false)).toContain(en("mapRelations.key.colours"));
    expect(marks(true)).not.toContain(en("mapRelations.key.colours"));
    expect(marks(true)).not.toContain(en("mapRelations.key.emphasis"));
    const chosen = shown(
      renderToStaticMarkup(<BranchKey t={en} model={model} folds view="notes" emphasised />)
    );
    expect(chosen).toContain(en("mapRelations.key.emphasis"));
  });

  it("reminds of Shift, the right click, the drag, Option-click and Space in a group of their own, on the notes view only", () => {
    const key = (view: "notes" | "topics") =>
      renderToStaticMarkup(<BranchKey t={en} model={model} folds={false} view={view} />);
    expect(marks(false)).not.toContain(en("mapRelations.key.shift"));
    // Twice in the markup: the key lays its other state out unseen in the same cell.
    expect(key("notes").split("data-branch-shortcut-key").length - 1).toBe(2);
    expect(key("notes").split(en("mapRelations.key.centre")).length - 1).toBe(2);
    expect(key("topics")).not.toContain("data-branch-shortcut-key");
    // Each is its keycap and a few words, as the app's other key hints draw them (2026-12-03).
    const notes = shown(key("notes"));
    expect(notes).toContain(`aria-label="${en("mapRelations.key.shiftKey")}"`);
    expect(notes).toContain(">⇧</kbd>");
    expect(notes).toContain(`aria-label="${en("mapRelations.key.rightClick")}"`);
    // A note dragged stays where it is let go; Option-click frees it (F7).
    expect(notes).toContain(`aria-label="${en("mapRelations.key.dragKey")}"`);
    expect(notes).toContain(en("mapRelations.key.drag"));
    expect(notes).toContain(`aria-label="${en("mapRelations.key.optionKey")}"`);
    expect(notes).toContain(">⌥</kbd>");
    expect(notes).toContain(en("mapRelations.key.optionClick"));
    // Space held makes every drag a pan that touches no note (the owner's request of 2026-12-10).
    expect(notes).toContain(`>${en("mapRelations.key.spaceKey")}</kbd>`);
    expect(notes).toContain(en("mapRelations.key.spaceDrag"));
    expect(notes.split("<kbd").length - 1).toBe(5);
    expect(notes.split("data-key-unit").length - 1).toBe(5);
  });
});

describe("the key says which lines and which notes are drawn (V8c, V10)", () => {
  const model = built(en, largeBranch());

  it("says what the topic view's numbers count while a kind or the suggestions are toggled", () => {
    const words = (lines: { type: "kind" | "suggested"; key: string } | null) =>
      branchKeyItems(en, model, null, true, "topics", { twins: false, lines }).map(
        (item) => item.text
      );
    expect(words(null).some((text) => text.startsWith("the numbers on the lines"))).toBe(false);
    expect(words({ type: "suggested", key: "suggested" })).toContain(
      en("mapRelations.key.linesSuggested")
    );
    expect(words({ type: "kind", key: "supports" })).toContain(
      en("mapRelations.key.linesKind", { values: { kind: en("notePage.stance.supports") } })
    );
  });

  it("says in one topic's notes view that only its notes are drawn and how many connections reach out of it", () => {
    const words = branchKeyItems(en, model, null, true, "notes", {
      twins: false,
      drill: { topic: "Fermentação", others: 1234 }
    }).map((item) => item.text);
    const sentence = words.find((text) => text.includes("Fermentação"));
    expect(sentence).toContain("only the notes of Fermentação");
    expect(sentence).toContain("1,234");
    // Not in the topic view, where every topic is drawn.
    expect(
      branchKeyItems(en, model, null, true, "topics", {
        twins: false,
        drill: { topic: "Fermentação", others: 1 }
      }).some((item) => item.text.includes("only the notes of"))
    ).toBe(false);
  });
});

describe('what is said in view, not behind "Como ler" (round 6, G1, G6, G8)', () => {
  const model = built(en, largeBranch());
  const html = (props: Partial<Parameters<typeof BranchKey>[0]>) =>
    shown(renderToStaticMarkup(<BranchKey t={en} model={model} folds view="notes" {...props} />));

  it("states only the fact, with plural forms, only while the bands are drawn, left out when every band has a number (M2b)", () => {
    const fact = (t: typeof en, count: number, total: number) =>
      t(count === 1 ? "mapRelations.key.bandsCountedOne" : "mapRelations.key.bandsCountedOther", {
        values: { count, total }
      });
    expect(fact(en, 10, 28)).toBe("10 of 28 lines between topics have a number");
    expect(fact(en, 1, 28)).toBe("1 of 28 lines between topics has a number");
    expect(fact(pt, 1, 28)).toBe("1 de 28 linhas entre tópicos tem número");
    expect(fact(pt, 8, 10)).toBe("8 de 10 linhas entre tópicos têm número");
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 10 })).toContain(
      "10 of 28 lines between topics have a number"
    );
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 1 })).toContain(
      "1 of 28 lines between topics has a number"
    );
    // Every band has a number, or none could: nothing to say.
    expect(html({ bundled: true, bandPairs: 10, bandsPrinted: 10 })).not.toContain(
      "lines between topics"
    );
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 0 })).not.toContain(
      "of 28 lines between topics"
    );
    // Bands drawn and none with a number: one line says where the numbers are, instead of the clause (N2).
    const where = "the numbers are in Topics";
    expect(en("mapRelations.key.bandsUncounted")).toBe(where);
    expect(pt("mapRelations.key.bandsUncounted")).toBe("os números estão em Tópicos");
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 0 })).toContain(where);
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 0 })).not.toContain("have a number");
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 10 })).not.toContain(where);
    expect(html({ bundled: true, bandPairs: 0, bandsPrinted: 0 })).not.toContain(where);
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 0, view: "topics" })).not.toContain(
      where
    );
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 0, emphasised: true })).not.toContain(
      where
    );
    // Not under a pressed kind, the suggestions or a chosen note (emphasis: the bands are not drawn).
    expect(
      html({ bundled: true, bandPairs: 28, bandsPrinted: 10, emphasised: true })
    ).not.toContain("of 28 lines between topics");
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 10, view: "topics" })).not.toContain(
      "of 28 lines between topics"
    );
    expect(
      html({
        bundled: true,
        bandPairs: 28,
        bandsPrinted: 10,
        drilled: true,
        drillTopic: model.groups[0]!.id
      })
    ).not.toContain("of 28 lines between topics");
  });

  it("says what a band is in the key while bands are drawn, out of the plot's way (T233 V2 round 2)", () => {
    expect(en("mapRelations.canvas.caption")).toBe(
      "thick line between two topics = how many links there are between them · choose a note or a kind to see each one"
    );
    const said = "choose a note or a kind";
    expect(html({ bundled: true, bandPairs: 28, bandsPrinted: 10 })).toContain(said);
    // No band drawn (none, a topic drilled into, connections emphasised): nothing to explain.
    expect(html({ bundled: true, bandPairs: 0, bandsPrinted: 0 })).not.toContain(said);
    expect(
      html({ bundled: true, bandPairs: 28, bandsPrinted: 10, emphasised: true })
    ).not.toContain(said);
    expect(html({ bundled: false, bandPairs: 28, bandsPrinted: 10 })).not.toContain(said);
  });

  it("says in view what the number after a title is, while such a label is on screen (G8)", () => {
    expect(html({ twins: true })).toContain(en("mapRelations.key.twin"));
    expect(html({ twins: false })).not.toContain(en("mapRelations.key.twin"));
  });

  it("says in the topic view that a line's number is the decided connections between the two topics (G6)", () => {
    const line = en("mapRelations.key.topicLine");
    expect(line).toContain("decided connections between the two topics");
    expect(line).toContain("those inside each topic are in the panel");
    const items = branchKeyItems(en, model, null, true, "topics").map((item) => item.text);
    expect(items).toContain(line);
  });
});
