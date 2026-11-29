import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz";
import { buildDialModel, type DialNeighbour } from "../../../../components/viz/dial/dial-model";
import { generatedBranch, ramoModelOf } from "./__fixtures__/ramo-seeded-fixtures";
import { ramoFrame40, toRamoReads, type RamoFixtureInput } from "./__fixtures__/ramo-fixtures";
import { sample, sampleNodes, shapeId } from "../shape/shape-fixtures";
import { layoutRamo, ramoView } from "./ramo-layout";
import {
  buildRamoModel,
  columnHead,
  defaultOpen,
  drawnRootOf,
  keptListing,
  keptNotes,
  listedNotes,
  mixBreakdown,
  mixWords,
  phraseRuns,
  plainPhrase,
  ramoAmount,
  ramoHeadline,
  ramoKicker,
  ramoLeafListed,
  ramoLevels,
  ramoListedFloor,
  ramoMinListed,
  ramoPhrase,
  ramoReadoutGroups,
  ramoTopicsOf,
  restText,
  suggestionWords,
  targetOf,
  type RamoNoteLeaf,
  type RamoSelected,
  type RamoTopic
} from "./ramo-model";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");
/** A count held to its noun (the messages' no-break space). */
const nb = (text: string) => text.replace(/(\d) /gu, "$1 ");

/** The accepted 40-topic frame, read as the lens reads it. */
const frame = toRamoReads(ramoFrame40("pt-BR"), "pt-BR");
const model = ramoModelOf(frame, pt);
const titleOf = (key: string) => model.byKey.get(key)?.title;

describe("the accepted 40-topic frame (.cache/f6/design/ramo-40/notes.md)", () => {
  it("draws 7 topics, 29 subtopics and 4 at the third level below the area, the root in the crumb", () => {
    expect(model.drawnRootId).toBe(frame.areaId);
    expect(model.crumb.map((topic) => topic.title)).toEqual(["Memória e aprendizagem"]);
    expect(model.levels).toBe(3);
    expect(model.branch).toEqual({ notes: 405, topics: 7, subtopics: 33 });
    const topicRows = model.flat.filter((row) => row.kind === "topic");
    expect(topicRows).toHaveLength(40);
    // Every topic below the root at every level, as Home and the Árvore count them (T233 V2 round 2);
    // below an area they are its sub-topics (T233 round 4 item 4).
    expect(ramoKicker(pt, model)).toBe(nb("Ramo · 405 notas em 40 subtópicos"));
    expect(ramoKicker(pt, { ...model, rootDepth: 0 })).toBe(nb("Ramo · 405 notas em 40 tópicos"));
  });

  it("counts the state in the headline: 3 listed, 11 collapsed, 1 outside = 15 (repair 1)", () => {
    expect(model.counts).toEqual({
      listed: 3,
      unlisted: 0,
      collapsed: 11,
      outside: 1,
      total: 15,
      suggested: 1,
      unread: 0
    });
    // A count, its preposition and its noun are held together (round 3 item 9). Decided relations
    // are "conexões", proposed ones "sugestões"; the split is the Grafo's (ruling 2, round 3b).
    expect(ramoHeadline(pt, model)).toBe(
      "Esta nota tem 14 conexões e 1 sugestão: 14 com notas deste ramo e 1 fora dele"
    );
    expect(ramoHeadline(en, ramoModelOf(toRamoReads(ramoFrame40("en"), "en"), en))).toContain(
      "14 connections and 1 suggestion"
    );
  });

  it("never counts a suggestion under the word for a decided connection (ruling 2, round 3b)", () => {
    const counts = { listed: 7, unlisted: 0, collapsed: 0, outside: 2, total: 9, unread: 0 };
    const selected = { id: "s", title: "Nota", place: null };
    const all = ramoHeadline(pt, { selected, counts: { ...counts, suggested: 9 } });
    expect(all).toBe("Esta nota tem 9 sugestões: 7 com notas deste ramo e 2 fora dele");
    expect(all).not.toContain("conex");
    expect(ramoHeadline(pt, { selected, counts: { ...counts, suggested: 0 } })).toContain(
      "9 conexões:"
    );
    expect(ramoAmount(pt, 1, 1)).toBe("1 conexão e 1 sugestão");
    expect(ramoAmount(en, 0, 3)).toBe("3 suggestions");
  });

  it("splits the readout's list as the headline does, in its order and with its numbers (T233 V2 round 2)", () => {
    const groups = ramoReadoutGroups(model);
    expect(groups.map((group) => [group.id, group.count])).toEqual([
      ["listed", 3],
      ["collapsed", 11]
    ]);
    // Every row the list held before is in exactly one group.
    expect(groups.flatMap((group) => group.rows.map((row) => row.key)).sort()).toEqual(
      model.targets.map((row) => row.key).sort()
    );
    for (const group of groups)
      expect(group.rows.reduce((sum, row) => sum + row.target!.members.length, 0)).toBe(
        group.count
      );
    // The groups add up to the headline's "deste ramo" part (ruling 2, round 3b).
    const said = ramoHeadline(pt, model).replace(/\u00a0/gu, " ");
    const inBranch = groups.reduce((sum, group) => sum + group.count, 0);
    expect(said).toContain(`${inBranch} com notas deste ramo`);
  });

  it("ends each connection on the deepest drawn row of its way: notes listed, else the collapsed topic", () => {
    const ends = model.targets.map((row) => [
      row.title,
      row.target!.kind,
      row.target!.members.length
    ]);
    expect(ends).toEqual([
      ["Ebbinghaus reaprendeu listas de sílabas sem sentido", "depends_on", 1],
      ["Listas reaprendidas após 24 horas pouparam um terço das repetições", "example_of", 1],
      ["Savings superestima a retenção em listas curtas", "contradicts", 1],
      ["Savings em textos com sentido", "extends", 2],
      ["Sílabas sem sentido", "depends_on", 2],
      ["Flashcards e Anki", "related", 3],
      ["Efeito de teste", "supports", 2],
      ["Estudo para concursos", "example_of", 2]
    ]);
    // "fora deste ramo": the one note of another area, named by its place.
    expect(model.outside.map((each) => each.placeTitle)).toEqual(["Machado de Assis"]);
  });

  it("marks the selected note's way to the root, and only it", () => {
    const path = model.flat.filter((row) => row.onPath).map((row) => row.title);
    expect(path).toEqual([
      "Modelos da curva do esquecimento",
      "Medida de savings",
      "Savings em listas de sílabas",
      "A medida de savings estima quanto a aprendizagem anterior facilita a reaprendizagem"
    ]);
    expect(model.selectedKey).toBe(`note:${frame.selectedId}`);
    expect(titleOf(model.selectedKey!)).toMatch(/^A medida de savings/u);
  });

  it('lists the remainder of an open topic as one row: "+10 notas" or the direct-notes box', () => {
    const listsTopic = model.flat.find((row) => row.title === "Savings em listas de sílabas")!;
    expect(listsTopic.children.map((row) => row.kind)).toEqual([
      "note",
      "note",
      "note",
      "note",
      "more"
    ]);
    expect(listsTopic.children.at(-1)!.count).toBe(10);
    const savings = model.flat.find((row) => row.title === "Medida de savings")!;
    expect(savings.children.at(-1)).toMatchObject({ kind: "direct", count: 6 });
  });
});

describe("the Ramo's notes (V2, 2026-11-26)", () => {
  it("reads the shape's notes, never its items: a source placed in a topic is not a note", () => {
    const topics = ramoTopicsOf(sampleNodes());
    const forgetting = topics.get(shapeId(sample.forgetting))!;
    // The read's items there are 27 and 7 (one placed source); its notes 26 and 6.
    expect([forgetting.notes, forgetting.directNotes]).toEqual([26, 6]);
    expect(topics.get(shapeId(sample.memory))!.notes).toBe(90);
    expect(topics.get(shapeId(sample.root))!.notes).toBe(161);
  });
});

describe("the hoist rule", () => {
  /** The frame with one more level: the selected note in a fourth-level topic. */
  const deeper = (): RamoFixtureInput => {
    const input = ramoFrame40("pt-BR");
    const lists = input.root.children[0]!.children[0]!.children[0]!;
    const notes = lists.children;
    const fourth = {
      ...lists,
      id: "00000000-0000-4000-8000-000000079999",
      name: "Listas de treze sílabas",
      notes: 6,
      children: notes
    };
    (lists as { children: unknown }).children = [fourth];
    return input;
  };

  it("keeps the area as the drawn root while the note's topic is within three levels", () => {
    const topics = ramoTopicsOf(frame.shape.nodes);
    const selected = {
      id: frame.selectedId,
      title: "",
      place: frame.neighbourhood.nodes[0]!.place
    };
    expect(drawnRootOf(topics, frame.areaId, selected)).toBe(frame.areaId);
  });

  it("re-roots three levels above a deeper note's topic; the crumb names the way from the area", () => {
    const reads = toRamoReads(deeper(), "pt-BR");
    const hoisted = ramoModelOf(reads, pt);
    expect(hoisted.crumb.map((topic) => topic.title)).toEqual([
      "Memória e aprendizagem",
      "Modelos da curva do esquecimento"
    ]);
    expect(hoisted.rootDepth).toBe(2);
    expect(hoisted.levels).toBe(ramoLevels);
    expect(columnHead(pt, hoisted.rootDepth + 1)).toBe("Subtópicos");
    expect(columnHead(pt, hoisted.rootDepth + 3)).toBe("4º nível");
    // The selected note is drawn; the other topics of the area are outside the drawn root.
    expect(hoisted.selectedKey).not.toBeNull();
    expect(hoisted.outside.length).toBeGreaterThan(model.outside.length);
  });

  it("never hides the selected note, at any depth, over 200 generated branches", () => {
    let hoisted = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const branch = generatedBranch(seed);
      const each = ramoModelOf(branch.reads, pt, branch.useDefaultOpen ? null : undefined);
      expect(each.selectedKey, `seed ${seed}`).not.toBeNull();
      if (each.drawnRootId !== each.rootId) hoisted += 1;
      // The drawn branch holds three levels at most.
      expect(each.levels).toBeLessThanOrEqual(ramoLevels);
      // Every connection is counted once: on a row, or outside.
      const onRows = each.targets.reduce((sum, row) => sum + row.target!.members.length, 0);
      expect(onRows + each.outside.length).toBe(each.counts.total);
    }
    expect(hoisted).toBeGreaterThan(10);
  });
});

describe("the default open rule", () => {
  it("opens the selected note's way and the first level's topics that have subtopics", () => {
    const topics = ramoTopicsOf(frame.shape.nodes);
    const selected = {
      id: frame.selectedId,
      title: "",
      place: frame.neighbourhood.nodes[0]!.place
    };
    const open = defaultOpen(topics, frame.areaId, selected);
    // The frame's own open topics are this rule's.
    expect([...open].sort()).toEqual([...frame.open].sort());
  });
});

describe("listed notes", () => {
  const note = (id: string, title: string) => ({ id, title });
  it("lists the connected ones by title, then fills from the page up to two", () => {
    expect(
      listedNotes(
        [note("b", "Beta")],
        [note("a", "Alfa"), note("c", "Gama"), note("b", "Beta")],
        9,
        "pt-BR"
      )
    ).toEqual([note("b", "Beta"), note("a", "Alfa")]);
    expect(
      listedNotes([note("z", "Zeta"), note("y", "Ípsilon")], [note("a", "Alfa")], 9, "pt-BR")
    ).toEqual([note("y", "Ípsilon"), note("z", "Zeta")]);
    // A topic with one note lists one.
    expect(listedNotes([], [note("a", "Alfa"), note("c", "Gama")], 1, "pt-BR")).toEqual([
      note("a", "Alfa")
    ]);
  });
});

describe("one arc per row", () => {
  const member = (
    kind: DialNeighbour["kind"],
    direction: DialNeighbour["direction"],
    suggested = false
  ) => ({ kind, direction, suggested }) as DialNeighbour;
  it("is mixed when kinds differ, directed only when every member agrees, suggested when all are", () => {
    expect(targetOf([member("supports", "in"), member("supports", "in")])).toMatchObject({
      kind: "supports",
      direction: "in",
      suggested: false
    });
    expect(targetOf([member("supports", "in"), member("contradicts", "in", true)])).toMatchObject({
      kind: "mixed",
      direction: "none",
      suggestions: 1,
      suggested: false
    });
    expect(targetOf([member("extends", "in", true), member("extends", "out", true)])).toMatchObject(
      {
        kind: "extends",
        direction: "none",
        suggested: true
      }
    );
  });
});

describe("the phrases", () => {
  const target = (
    kind: DialNeighbour["kind"] | "mixed",
    direction: DialNeighbour["direction"],
    count = 1
  ) => ({
    kind,
    direction,
    suggested: false,
    suggestions: 0,
    members: Array.from({ length: count }, () => ({}) as DialNeighbour)
  });
  const say =
    (t: typeof pt, ...args: Parameters<typeof target>) =>
    (compact: boolean) =>
      plainPhrase(ramoPhrase(t, target(...args), compact));

  it("names the subject by direction, wide and compact (960)", () => {
    expect(say(pt, "supports", "in")(false)).toBe("apoia esta nota");
    expect(say(pt, "depends_on", "out")(false)).toBe("esta nota depende desta");
    expect(say(pt, "depends_on", "out", 2)(false)).toBe("esta nota depende de 2");
    expect(say(pt, "extends", "in", 2)(false)).toBe(nb("2 estendem esta nota"));
    expect(say(pt, "depends_on", "out")(true)).toBe("esta depende desta");
    expect(say(pt, "depends_on", "out", 2)(true)).toBe("esta depende de 2");
    expect(say(pt, "contradicts", "in")(true)).toBe("contradiz");
    expect(say(pt, "example_of", "in")(true)).toBe("é exemplo");
    expect(say(pt, "extends", "in", 2)(true)).toBe(nb("2 estendem"));
    expect(say(pt, "supports", "in", 2)(true)).toBe(nb("2 apoiam"));
    expect(say(en, "depends_on", "out")(true)).toBe("this one depends on it");
    expect(say(en, "depends_on", "out", 2)(true)).toBe("this one depends on 2");
  });

  it('marks "esta nota" as its own run, in the secondary tone', () => {
    expect(phraseRuns("apoia [esta nota]")).toEqual([
      { text: "apoia ", tone: "kind" },
      { text: "esta nota", tone: "note" }
    ]);
    expect(ramoPhrase(pt, target("supports", "in"), false).at(-1)).toEqual({
      text: "esta nota",
      tone: "note"
    });
  });

  it("holds every count to its noun with a no-break space", () => {
    for (const compact of [false, true])
      for (const kind of [
        "supports",
        "extends",
        "example_of",
        "depends_on",
        "related",
        "contradicts",
        "mixed"
      ] as const)
        for (const direction of ["in", "out", "none"] as const)
          for (const t of [pt, en]) {
            const text = say(t, kind, direction, 3)(compact);
            expect(text, `${t.locale} ${kind} ${direction}`).not.toMatch(/\b3 /u);
          }
  });
});

// ---------------------------------------------------------------------------------------------
// The verifier's cases (round 2, `t216-min.probe.ts` a-e), each as small as the defect.

/** A tree from [id, parent, direct notes]; a topic's notes are its subtopics' plus its own. */
function tree(spec: readonly (readonly [string, string | null, number])[]): Map<string, RamoTopic> {
  const topics = new Map<string, RamoTopic>();
  topics.set("lib", {
    id: "lib",
    parentId: null,
    title: null,
    depth: 0,
    notes: 0,
    directNotes: 0,
    children: []
  });
  for (const [id, parent, direct] of spec) {
    const above = topics.get(parent ?? "lib")!;
    topics.set(id, {
      id,
      parentId: above.id,
      title: `Tópico ${id}`,
      depth: above.depth + 1,
      notes: 0,
      directNotes: direct,
      children: []
    });
    above.children.push(id);
  }
  const fill = (id: string): number => {
    const topic = topics.get(id)!;
    topic.notes = topic.directNotes + topic.children.reduce((sum, kid) => sum + fill(kid), 0);
    return topic.notes;
  };
  fill("lib");
  return topics;
}
function placeOf(topics: Map<string, RamoTopic>, id: string): NonNullable<RamoSelected["place"]> {
  const pathIds: string[] = [];
  for (
    let at = topics.get(id);
    at && at.depth >= 1;
    at = at.parentId ? topics.get(at.parentId) : undefined
  )
    pathIds.unshift(at.id);
  return {
    topicId: id,
    topicTitle: topics.get(id)!.title,
    areaId: pathIds[0]!,
    areaTitle: null,
    pathIds
  };
}
const neighbour = (
  topics: Map<string, RamoTopic>,
  id: string,
  at: string,
  kind: DialNeighbour["kind"] = "supports",
  title = `Nota ${id}`
) =>
  ({
    id,
    edgeId: `e${id}`,
    kind,
    direction: "in",
    band: "high",
    suggested: false,
    kept: false,
    title,
    place: placeOf(topics, at),
    otherBranch: false,
    sameTopic: false
  }) as unknown as DialNeighbour;
const build = (
  topics: Map<string, RamoTopic>,
  selected: RamoSelected | null,
  neighbours: DialNeighbour[],
  pages: ReadonlyMap<string, readonly RamoNoteLeaf[]> = new Map(),
  open: ReadonlySet<string> | null = null
) =>
  buildRamoModel({
    topics,
    rootId: "A",
    selected,
    neighbours,
    neighbourTotal: neighbours.length,
    pages,
    open,
    untitled: pt("map.grafo.center.untitled"),
    locale: "pt-BR"
  });
const layOut = (built: ReturnType<typeof build>, width = 893) =>
  layoutRamo({
    model: built,
    width,
    t: pt,
    measure: tableMeasure,
    head: (depth) => columnHead(pt, depth)
  });

describe("the verifier's cases (round 2)", () => {
  it("(a) ends a connection below the last column on its drawn ancestor, in the branch", () => {
    const topics = tree([
      ["A", null, 0],
      ["B1", "A", 0],
      ["B2", "B1", 0],
      ["C", "B2", 5],
      ["D", "C", 3],
      ["Z", null, 2]
    ]);
    const selected = { id: "s", title: "A nota escolhida", place: placeOf(topics, "C") };
    const built = build(topics, selected, [
      neighbour(topics, "n1", "D"),
      neighbour(topics, "n2", "B1", "extends")
    ]);
    expect(built.outside).toEqual([]);
    expect(built.counts).toMatchObject({ outside: 0, total: 2 });
    // The note in D (below the third column) ends on C's "+3 notas em subtópicos" row.
    const deep = built.byKey.get("deep:C")!;
    expect(deep.target?.members.map((each) => each.id)).toEqual(["n1"]);
    expect(restText(pt, deep)).toBe(nb("+3 notas em subtópicos ›"));
    expect(layOut(built).byKey.get("deep:C")!.phrase).not.toBeNull();
  });

  it("(b) lists a note once, under its primary place, and counts it once", () => {
    const topics = tree([
      ["A", null, 0],
      ["B", "A", 3],
      ["C", "A", 2]
    ]);
    const selected = { id: "s", title: "A nota escolhida", place: placeOf(topics, "B") };
    const pages = new Map([
      [
        "C",
        [
          { id: "s", title: "A nota escolhida" },
          { id: "n1", title: "Nota n1" }
        ]
      ]
    ]);
    const built = build(
      topics,
      selected,
      [neighbour(topics, "n1", "B")],
      pages,
      new Set(["B", "C"])
    );
    const keys = built.flat.map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(built.flat.filter((row) => row.selected)).toHaveLength(1);
    expect(built.counts).toMatchObject({ listed: 1, total: 1 });
    expect(layOut(built).rows.filter((entry) => entry.band)).toHaveLength(1);
  });

  it("(c) reads a blank title as the placeholder, the selected note's too, and lays it out", () => {
    const topics = tree([
      ["A", null, 0],
      ["B", "A", 3]
    ]);
    const selected = { id: "s", title: "   ", place: placeOf(topics, "B") };
    const built = build(topics, selected, [neighbour(topics, "n1", "B", "supports", " ")]);
    expect(built.selected?.title).toBe(pt("map.grafo.center.untitled"));
    expect(built.byKey.get("note:n1")?.title).toBe(pt("map.grafo.center.untitled"));
    expect(() => layOut(built)).not.toThrow();
    expect(() => layOut(built, 420)).not.toThrow();
  });

  it("(d) counts connections in the edge bands, not rows", () => {
    const spec: [string, string | null, number][] = [
      ["A", null, 0],
      ["S", "A", 2]
    ];
    for (let k = 0; k < 40; k += 1) spec.push([`F${k}`, "A", 3]);
    spec.push(["Q", "A", 0], ["Q1", "Q", 4]);
    const topics = tree(spec);
    const selected = { id: "s", title: "A nota escolhida", place: placeOf(topics, "S") };
    const built = build(topics, selected, [
      neighbour(topics, "n1", "Q1"),
      neighbour(topics, "n2", "Q1", "extends"),
      neighbour(topics, "n3", "Q1", "contradicts")
    ]);
    const view = ramoView(layOut(built), 0, 300, built.selectedKey);
    expect(view.below).toBe(3);
  });

  it("(e) keeps the arcs when the person closes a topic of the way: they start at that topic", () => {
    const topics = tree([
      ["A", null, 0],
      ["B", "A", 0],
      ["C", "B", 4],
      ["E", "A", 3]
    ]);
    const selected = { id: "s", title: "A nota escolhida", place: placeOf(topics, "C") };
    const built = build(
      topics,
      selected,
      [neighbour(topics, "n1", "E"), neighbour(topics, "n2", "E", "extends")],
      new Map(),
      new Set(["B", "E"])
    );
    expect(built.selectedKey).toBe("C");
    const layout = layOut(built);
    expect(layout.byKey.get("C")!.tag?.runs[0]!.text).toBe("esta nota");
    // Both ends lie on one side: one spine ties them (T233 round 4 item 1).
    expect(layout.arcs).toHaveLength(1);
    expect(layout.arcs[0]!.rows).toHaveLength(2);
    expect(layout.rows.filter((entry) => entry.phrase)).toHaveLength(2);
  });

  it("says the remainder rows one way with the Árvore, and plurals at one", () => {
    const row = (kind: "more" | "direct", count: number, key = `${kind}:x`) =>
      ({ key, kind, count }) as Parameters<typeof restText>[1];
    expect(restText(pt, row("direct", 9))).toBe(pt("map.shape.direct", { values: { count: "9" } }));
    expect(restText(pt, row("more", 1))).toBe(nb("+1 nota ›"));
    expect(restText(en, row("more", 1))).toBe(nb("+1 note ›"));
    expect(restText(pt, row("more", 1, "deep:x"))).toBe(nb("+1 nota em subtópicos ›"));
    // A cut read that counts none below says no number, never "+1" (round 4 item 8).
    expect(restText(pt, row("more", 0, "deep:x"))).toBe(pt("map.ramo.rows.deeperSome"));
    expect(restText(pt, row("more", 0, "deep:x"))).not.toMatch(/\d/u);
  });
});

describe("the widened generator", () => {
  it("exercises closed ways, heavy branches, secondary placements, blank titles and long tokens", () => {
    const seen = {
      collapsedPath: 0,
      heavy: 0,
      secondary: 0,
      selectedSecondary: 0,
      blank: 0,
      longToken: 0,
      connections: 0
    };
    for (let seed = 1; seed <= 200; seed += 1) {
      const branch = generatedBranch(seed);
      const built = ramoModelOf(branch.reads, pt, branch.useDefaultOpen ? null : undefined);
      if (branch.traits.collapsedPath) seen.collapsedPath += 1;
      if (branch.traits.heavy) seen.heavy += 1;
      if (branch.traits.selectedSecondary) seen.selectedSecondary += 1;
      seen.secondary += branch.traits.secondary;
      seen.blank += branch.traits.blank;
      seen.longToken += branch.traits.longToken;
      seen.connections = Math.max(seen.connections, built.counts.total);
      // One row per note, whatever the placements.
      const keys = built.flat.map((row) => row.key);
      expect(new Set(keys).size, `seed ${seed}`).toBe(keys.length);
      expect(built.flat.filter((row) => row.selected).length, `seed ${seed}`).toBeLessThanOrEqual(
        1
      );
    }
    expect(seen.collapsedPath).toBeGreaterThan(10);
    expect(seen.heavy).toBeGreaterThan(20);
    expect(seen.secondary).toBeGreaterThan(40);
    expect(seen.selectedSecondary).toBeGreaterThan(5);
    expect(seen.blank).toBeGreaterThan(20);
    expect(seen.longToken).toBeGreaterThan(20);
    expect(seen.connections).toBeGreaterThan(150);
  });
});

describe("round 3", () => {
  it("(C) ends a neighbour under a topic a cut read left out on a drawn row with its phrase", () => {
    const topics = tree([
      ["A", null, 0],
      ["B1", "A", 0],
      ["B2", "B1", 2],
      ["C", "B2", 4]
    ]);
    const selected = { id: "s", title: "A nota escolhida", place: placeOf(topics, "B2") };
    const below = neighbour(topics, "n1", "C");
    // The read was cut: C is gone, its notes still counted in B2's items.
    topics.delete("C");
    topics.get("B2")!.children = [];
    const built = build(topics, selected, [below]);
    expect(built.outside).toEqual([]);
    expect(built.byKey.get("deep:B2")?.target?.members.map((each) => each.id)).toEqual(["n1"]);
    expect(built.counts).toMatchObject({ unlisted: 1, collapsed: 0, outside: 0, total: 1 });
    expect(ramoHeadline(pt, built)).toContain("1\u00a0com\u00a0nota deste ramo");
    expect(layOut(built).byKey.get("deep:B2")!.phrase).not.toBeNull();
  });

  it("says a mixed row's kinds most frequent first, in glyphs and in words", () => {
    const member = (kind: DialNeighbour["kind"], direction: DialNeighbour["direction"]) =>
      ({ kind, direction, suggested: false }) as DialNeighbour;
    const target = targetOf([
      member("related", "none"),
      member("supports", "in"),
      member("depends_on", "in"),
      member("supports", "in")
    ]);
    expect(mixBreakdown(target)).toEqual([
      { kind: "supports", count: 2 },
      { kind: "depends_on", count: 1 },
      { kind: "related", count: 1 }
    ]);
    expect(mixWords(pt, target)).toMatch(/^4[ \u00a0]conexões com esta nota: 2\u00a0apoiam, /u);
    // A mix of decided and proposed says both (T233 round 3c): a suggestion is never a "conexão".
    const mixed = targetOf([
      { ...member("supports", "in"), suggested: true } as DialNeighbour,
      member("supports", "in"),
      member("related", "none"),
      member("depends_on", "out")
    ]);
    expect(mixWords(pt, mixed)).toMatch(
      /^3[ \u00a0]conexões e 1[ \u00a0]sugestão com esta nota: /u
    );
    expect(suggestionWords(pt, mixed)).toBeNull();
  });

  it("counts the suggested members a row says after its phrase", () => {
    const member = (suggested: boolean) =>
      ({ kind: "supports", direction: "in", suggested }) as DialNeighbour;
    expect(suggestionWords(pt, targetOf([member(true), member(false), member(false)]))).toBe(
      nb("1 sugerida")
    );
    expect(suggestionWords(pt, targetOf([member(true)]))).toBe("sugerida");
    expect(suggestionWords(pt, targetOf([member(false)]))).toBeNull();
    // In the picture: "3 apoiam · 1 sugerida" on a collapsed topic.
    const topics = tree([
      ["A", null, 0],
      ["B", "A", 2],
      ["C", "A", 5]
    ]);
    const selected = { id: "s", title: "A nota escolhida", place: placeOf(topics, "B") };
    const built = build(topics, selected, [
      neighbour(topics, "n1", "C"),
      { ...neighbour(topics, "n2", "C"), suggested: true } as DialNeighbour,
      neighbour(topics, "n3", "C")
    ]);
    const phrase = layOut(built).byKey.get("C")!.phrase!;
    expect(phrase.line.runs.map((run) => run.text).join("")).toMatch(/ · 1\u00a0sugerida$/u);
    expect(phrase.dashed).toBe(false);
  });

  it("draws a leaf topic's branch as its notes: no zero count, no direct box, no empty column head (T233 V2)", () => {
    const topics = tree([["A", null, 17]]);
    const page = ["Intervalos", "O intervalo", "Repetições"].map((title, index) => ({
      id: `n${index}`,
      title
    }));
    const built = build(topics, null, [], new Map([["A", page]]));
    expect(built.branch).toEqual({ notes: 17, topics: 0, subtopics: 0 });
    expect(ramoKicker(pt, built)).toBe(nb("Ramo · 17 notas"));
    expect(ramoKicker(en, built)).toBe(nb("Branch · 17 notes"));
    // A branch that is only its notes lists what its page holds, up to a card's worth, before the
    // "+N" row (T233 V2 round 2: two of seventeen read as unfinished).
    expect(built.flat.map((row) => row.key)).toEqual(["note:n0", "note:n1", "note:n2", "more:A"]);
    expect(restText(pt, built.byKey.get("more:A")!)).toBe(nb("+14 notas ›"));
    expect(ramoListedFloor({ id: "A", children: [], directNotes: 17 }, "A")).toBe(ramoLeafListed);
    expect(ramoListedFloor({ id: "A", children: ["B"], directNotes: 17 }, "A")).toBe(ramoMinListed);
    expect(ramoListedFloor({ id: "A", children: [], directNotes: 17 }, "root")).toBe(ramoMinListed);
    // Before a pick, a root whose subtopics are all leaves opens its largest one, so the first view
    // lists notes to pick (round 3); a root with subtopics that have their own keeps the old rule.
    const leaves = tree([
      ["A", null, 0],
      ["B", "A", 4],
      ["C", "A", 20],
      ["D", "A", 9]
    ]);
    expect([...defaultOpen(leaves, "A", null)]).toEqual(["C"]);
    const nested = tree([
      ["A", null, 0],
      ["B", "A", 0],
      ["B1", "B", 3],
      ["C", "A", 20]
    ]);
    expect([...defaultOpen(nested, "A", null)]).toEqual(["B"]);
    // No note picked, no connection drawn: the connections column is not headed as if it held
    // values; its place says the next action instead (round 3), in the accent.
    const laid = layOut(built).heads;
    expect(laid.map((head) => head.text)).toEqual([
      pt("map.ramo.columns.notes"),
      pt("map.ramo.columns.connectionsPick")
    ]);
    expect(laid.at(-1)?.hint).toBe(true);
    // A narrow frame keeps the short form, then none, never over "Notas".
    // (A leaf's notes hang close to the crumb's spine since T233 round 4, so "narrow" is 200 px.)
    const narrow = layOut(built, 200).heads;
    expect(
      narrow.every((head) => !head.hint || head.text !== pt("map.ramo.columns.connectionsPick"))
    ).toBe(true);
    // A topic with subtopics keeps its own notes in the dashed box beside them.
    const deep = build(
      tree([
        ["A", null, 9],
        ["B", "A", 4]
      ]),
      null,
      [],
      new Map([["A", page]])
    );
    expect(deep.byKey.has("direct:A")).toBe(true);
    // Its branch root is a topic, so its children are sub-topics (T233 round 4 item 4).
    expect(ramoKicker(pt, deep)).toBe(nb("Ramo · 13 notas em 1 subtópico"));
  });

  it('offers "carregar" on the "+k" row of a topic the page cap left unread', () => {
    const topics = tree([
      ["A", null, 0],
      ["B", "A", 6]
    ]);
    const selected = { id: "s", title: "A nota escolhida", place: placeOf(topics, "B") };
    const built = buildRamoModel({
      topics,
      rootId: "A",
      selected,
      neighbours: [],
      neighbourTotal: 0,
      pages: new Map(),
      open: null,
      untitled: pt("map.grafo.center.untitled"),
      locale: "pt-BR",
      capped: new Set(["B"])
    });
    expect(built.byKey.get("more:B")?.load).toBe(true);
    const line = layOut(built).byKey.get("more:B")!.lines.at(-1)!;
    expect(line.runs.at(-1)).toMatchObject({
      text: ` · ${pt("map.ramo.rows.load")}`,
      tone: "accent"
    });
  });
});

describe("a pick keeps the outline still (F7 finding 7)", () => {
  // The 40-topic frame before any pick, then with its note picked: the same open topics and pages.
  const topics = ramoTopicsOf(frame.shape.nodes);
  const dial = buildDialModel(frame.neighbourhood, pt("map.grafo.center.untitled"));
  const pages = new Map<string, readonly RamoNoteLeaf[]>();
  for (const [topicId, page] of frame.notes)
    pages.set(
      topicId,
      page.slice(0, 12).map((item) => ({ id: item.id, title: item.title }))
    );
  const base = {
    topics,
    rootId: frame.areaId,
    pages,
    open: new Set(frame.open),
    untitled: pt("map.grafo.center.untitled"),
    locale: pt.locale
  };
  const rest = buildRamoModel({ ...base, selected: null, neighbours: [], neighbourTotal: 0 });
  const selected: RamoSelected = {
    id: dial.focus.id,
    title: dial.focus.title,
    place: dial.focus.place
  };
  const picking = { ...base, selected, neighbours: dial.neighbours, neighbourTotal: dial.total };
  const fresh = buildRamoModel(picking);
  const kept = buildRamoModel({
    ...picking,
    kept: keptListing(rest),
    keptRoot: rest.drawnRootId
  });
  const notes = (m: typeof rest) =>
    m.flat.filter((row) => row.kind === "note").map((row) => row.key);

  it("lists the notes it listed, in their order, the picked note after them only when it was not one", () => {
    const before = notes(rest);
    const after = notes(kept);
    const pickedKey = `note:${selected.id}`;
    expect(after.filter((key) => key !== pickedKey)).toEqual(
      before.filter((key) => key !== pickedKey)
    );
    expect(after).toContain(pickedKey);
    expect(kept.drawnRootId).toBe(rest.drawnRootId);
    // Every row is where it stood: the same rows in the same order, but the picked note's.
    expect(kept.flat.map((row) => row.key).filter((key) => key !== pickedKey)).toEqual(
      rest.flat.map((row) => row.key).filter((key) => key !== pickedKey)
    );
    // The rule without the kept listing adds the connected notes: the test tells them apart.
    expect(notes(fresh)).not.toEqual(after);
  });

  it("draws every connection all the same: one to a note not listed ends on its topic's remainder row", () => {
    expect(kept.counts.total).toBe(fresh.counts.total);
    expect(kept.counts.outside).toBe(fresh.counts.outside);
    const ended = kept.targets.reduce((sum, row) => sum + row.target!.members.length, 0);
    expect(ended + kept.counts.outside).toBe(kept.counts.total);
    expect(kept.counts.unlisted).toBeGreaterThan(fresh.counts.unlisted);
  });

  it("keeps every row's column: only the words' right edge steps in for the lanes", () => {
    for (let width = 560; width <= 1440; width += 8) {
      const draw = (m: typeof rest) =>
        layoutRamo({
          model: m,
          width,
          t: pt,
          measure: tableMeasure,
          head: (d) => columnHead(pt, d)
        });
      const before = draw(rest);
      const after = draw(kept);
      expect(after.mode).toBe(before.mode);
      for (const entry of before.rows) {
        const now = after.rows.find((each) => each.key === entry.key);
        if (!now) continue;
        expect(now.x, `${entry.key} at ${width}`).toBe(entry.x);
        expect(now.lines[0]?.x, `${entry.key} at ${width}`).toBe(entry.lines[0]?.x);
      }
    }
  });

  it("fills a listing caught before its page arrived, after the kept notes, up to the floor", () => {
    const a = { id: "a", title: "A" };
    const b = { id: "b", title: "B" };
    const c = { id: "c", title: "C" };
    expect(keptNotes([b], null, [a, b, c], 2)).toEqual([b, a]);
    expect(keptNotes([b], c, [a], 2)).toEqual([b, c]);
    expect(keptNotes([b, a], a, [c], 2)).toEqual([b, a]);
  });
});
