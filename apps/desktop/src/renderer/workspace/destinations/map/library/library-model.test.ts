import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  RelationsLibraryResultSchema,
  type RelationsLibraryResult
} from "../../../../../shared/ipc-relations-library";
import tiny from "./__fixtures__/library-tiny.json";
import {
  bridgeNotes,
  buildLibraryModel,
  connectionGroups,
  connectionsOf,
  countLine,
  crossAreaLinks,
  foldText,
  libraryHeadline,
  neighboursOf,
  noPlaceId,
  noteCounts,
  orphanNotes,
  placeOf,
  sameLibraryAnswer,
  hubNotes,
  minConnectionsMax,
  recentNotes,
  searchHits,
  suggestedNotes,
  visibleNotes,
  truncationWords,
  type LibraryWords
} from "./library-model";

const words: LibraryWords = {
  unnamedTopic: "Unnamed",
  untitledNote: "Untitled",
  noPlace: "No place"
};
const read = (): RelationsLibraryResult => RelationsLibraryResultSchema.parse(tiny);
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
/** A note of the read: made `daysAgo` before 2026-11-23 noon, from source `source` (none: null). */
const note = (
  n: number,
  title: string,
  topicId: string | null,
  degree: number,
  daysAgo = 60,
  source: number | null = 90
) => ({
  id: uuid(n),
  title,
  topicId,
  degree,
  createdAt: new Date(Date.parse("2026-11-23T12:00:00Z") - daysAgo * 86_400_000).toISOString(),
  sourceId: source === null ? null : uuid(source)
});

/** A small library: two areas (the second the larger), a topic under the first, one unplaced note. */
function small(): RelationsLibraryResult {
  const [areaA, areaB, topicA] = [uuid(1), uuid(2), uuid(3)];
  return {
    topics: [
      { id: areaA, parentId: null, depth: 1, title: "Árvores", hue: 0, areaId: areaA, notes: 2 },
      { id: areaB, parentId: null, depth: 1, title: "Bebidas", hue: 1, areaId: areaB, notes: 3 },
      { id: topicA, parentId: areaA, depth: 2, title: "", hue: 2, areaId: areaA, notes: 1 }
    ],
    notes: [
      note(10, "Café coado", areaB, 2, 2, 91),
      note(11, "Chá verde", areaB, 1, 10, 91),
      note(12, "Chá preto", areaB, 0, 40),
      note(13, "Ipê-amarelo", topicA, 1, 5),
      note(14, "", areaA, 0, 200, null),
      note(15, "Pergunta solta", null, 0)
    ],
    edges: [
      {
        id: uuid(20),
        a: uuid(10),
        b: uuid(11),
        direction: "lo_to_hi",
        type: "supports",
        stance: "supports",
        band: "apply",
        suggested: false
      },
      {
        id: uuid(21),
        a: uuid(10),
        b: uuid(13),
        direction: "unknown",
        type: "related",
        stance: "related",
        band: "suggest",
        suggested: true
      }
    ],
    noteTotal: 6,
    relationTotal: 2,
    truncated: false
  };
}

describe("the whole library as the living graph's data", () => {
  it("orders areas by their notes then id, the group with no place last; clusters by area; notes by cluster then connections", () => {
    const model = buildLibraryModel(small(), words);
    expect(model.data.areas.map((area) => area.label)).toEqual(["Bebidas", "Árvores", "No place"]);
    expect(model.data.areas.map((area) => area.hue)).toEqual([1, 0, -1]);
    expect(
      model.data.clusters.map((cluster) => [cluster.label, cluster.area, cluster.size])
    ).toEqual([
      ["Bebidas", 0, 3],
      ["Árvores", 1, 1],
      ["Unnamed", 1, 1],
      ["No place", 2, 1]
    ]);
    expect(model.data.nodes.map((node) => node.label)).toEqual([
      "Café coado",
      "Chá verde",
      "Chá preto",
      "Untitled",
      "Ipê-amarelo",
      "Pergunta solta"
    ]);
    expect(model.data.clusters[3]!.id).toBe(noPlaceId);
    expect(model.counts).toMatchObject({
      notes: 6,
      connections: 1,
      suggestions: 1,
      areas: 2,
      orphans: 3
    });
    // The area's own notes sit on it; a note in a topic says its topic too.
    expect(placeOf(model, model.byId.get(uuid(13))!)).toMatchObject({
      area: { title: "Árvores" },
      topic: { id: uuid(3), title: "Unnamed" }
    });
    expect(placeOf(model, model.byId.get(uuid(14))!).topic).toBeNull();
  });

  it("is deterministic: the same answer, shuffled or not, gives the same data and key", () => {
    const answer = read();
    const first = buildLibraryModel(answer, words);
    const again = buildLibraryModel(read(), words);
    expect(again.data).toEqual(first.data);
    const shuffled = { ...answer, topics: [...answer.topics].reverse() };
    expect(buildLibraryModel(shuffled, words).data.nodes).toEqual(first.data.nodes);
    expect(first.data.nodes).toHaveLength(74);
    expect(first.data.areas.filter((area) => area.hue >= 0)).toHaveLength(6);
  });

  it("keeps its key across a read again of the same library and changes it when a note or a relation does", () => {
    const answer = read();
    const key = buildLibraryModel(answer, words).data.key;
    expect(buildLibraryModel(read(), words).data.key).toBe(key);
    // A title renamed is the same set: the layout carries.
    const renamed = {
      ...answer,
      notes: answer.notes.map((note, at) => (at === 0 ? { ...note, title: "x" } : note))
    };
    expect(buildLibraryModel(renamed, words).data.key).toBe(key);
    expect(sameLibraryAnswer(answer, renamed)).toBe(false);
    expect(sameLibraryAnswer(answer, read())).toBe(true);
    const fewer = { ...answer, edges: answer.edges.slice(1) };
    expect(buildLibraryModel(fewer, words).data.key).not.toBe(key);
    const lessNotes = {
      ...answer,
      notes: answer.notes.slice(0, -1),
      edges: answer.edges.filter(
        (edge) => edge.a !== answer.notes.at(-1)!.id && edge.b !== answer.notes.at(-1)!.id
      )
    };
    expect(buildLibraryModel(lessNotes, words).data.key).not.toBe(key);
  });

  it("indexes each note's relations, and draws an arrow only where a direction was given", () => {
    const model = buildLibraryModel(small(), words);
    const coffee = model.byId.get(uuid(10))!;
    expect(model.incident[coffee]).toHaveLength(2);
    expect(model.data.edges.map((edge) => edge.arrow)).toEqual([1, 0]);
    expect(neighboursOf(model, coffee).map((node) => model.data.nodes[node]!.label)).toEqual([
      "Chá verde",
      "Ipê-amarelo"
    ]);
    // Every relation's ends are notes drawn.
    const full = buildLibraryModel(read(), words);
    for (const edge of full.data.edges) {
      expect(full.incident[edge.a]).toContain(full.data.edges.indexOf(edge));
      expect(full.incident[edge.b]).toContain(full.data.edges.indexOf(edge));
    }
  });

  it("lists a chosen note's connections by kind, then title, each seen from the note", () => {
    const model = buildLibraryModel(small(), words);
    const coffee = model.byId.get(uuid(10))!;
    const rows = connectionsOf(model, coffee);
    expect(rows.map((row) => [row.kind, row.direction, row.suggested])).toEqual([
      ["supports", "out", false],
      ["related", "none", true]
    ]);
    const tea = model.byId.get(uuid(11))!;
    expect(connectionsOf(model, tea)[0]!.direction).toBe("in");
    const full = buildLibraryModel(read(), words);
    const hub = 0;
    const groups = connectionGroups(connectionsOf(full, hub));
    expect(new Set(groups.map((group) => group.kind)).size).toBe(groups.length);
    for (const group of groups) {
      const titles = group.rows.map((row) => full.data.nodes[row.other]!.label);
      expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
    }
  });

  it("folds text for comparison: no accents, no case, one space between words", () => {
    expect(foldText("  Chá   PRETO ")).toBe("cha preto");
  });

  it("says the counts in the headline, and what the read left out", () => {
    const pt = createTranslator("pt-BR");
    const model = buildLibraryModel(small(), words);
    expect(libraryHeadline(pt, model)).toBe(
      "6\u00a0notas · 1\u00a0conexão · 1\u00a0sugestão · 2\u00a0ramos"
    );
    // No suggestion: the part is left out, never "0 sugestões".
    const decided = buildLibraryModel(
      { ...small(), edges: small().edges.filter((edge) => !edge.suggested) },
      words
    );
    expect(libraryHeadline(pt, decided)).toBe("6\u00a0notas · 1\u00a0conexão · 2\u00a0ramos");
    expect(truncationWords(pt, model)).toBeNull();
    const cut = buildLibraryModel(
      { ...small(), noteTotal: 8412, relationTotal: 30, truncated: true },
      words
    );
    expect(truncationWords(pt, cut)).toBe("Mostrando as 6\u00a0notas mais conectadas de 8.412");
    const relationsCut = buildLibraryModel(
      { ...small(), relationTotal: 24_500, truncated: true },
      words
    );
    expect(truncationWords(pt, relationsCut)).toBe(
      "Mostrando as 2\u00a0relações mais fortes de 24.500"
    );
  });
});

/** `small()` and a third area whose note the coffee also reaches, and a relation to the unplaced note. */
function bridged(): RelationsLibraryResult {
  const base = small();
  const areaC = uuid(4);
  const edge = (id: number, a: number, b: number, suggested: boolean) => ({
    id: uuid(id),
    a: uuid(a),
    b: uuid(b),
    direction: "unknown" as const,
    type: "related",
    stance: "related" as const,
    band: suggested ? ("suggest" as const) : ("apply" as const),
    suggested
  });
  return {
    ...base,
    topics: [
      ...base.topics,
      { id: areaC, parentId: null, depth: 1, title: "Cidades", hue: 3, areaId: areaC, notes: 1 }
    ],
    notes: [...base.notes, note(16, "Bonde", areaC, 2)],
    edges: [
      ...base.edges,
      edge(22, 10, 16, false),
      edge(23, 10, 15, false),
      edge(24, 13, 16, false),
      edge(25, 11, 16, true)
    ]
  };
}

describe("the panel's questions about the library", () => {
  const pt = createTranslator("pt-BR");

  it("says a note's counts on one line, the suggestions apart and only when there are some", () => {
    const model = buildLibraryModel(small(), words);
    const coffee = model.byId.get(uuid(10))!;
    expect(noteCounts(model, coffee)).toEqual({ connections: 1, suggestions: 1 });
    expect(countLine(pt, 19, 2)).toBe("19\u00a0conexões · 2\u00a0sugestões");
    expect(countLine(pt, 1, 0)).toBe("1\u00a0conexão");
    expect(countLine(pt, 0, 0)).toBe("0\u00a0conexões");
    expect(countLine(pt, 0, 3)).toBe("0\u00a0conexões · 3\u00a0sugestões");
  });

  it("counts an area's links with each other area, the most first, suggestions apart", () => {
    const model = buildLibraryModel(bridged(), words);
    const area = (title: string) => model.areas.find((row) => row.title === title)!.index;
    const rows = (title: string) =>
      crossAreaLinks(model, area(title)).map((row) => [
        model.areas[row.area]!.title,
        row.connections,
        row.suggestions
      ]);
    // Bebidas: two to Cidades (one a suggestion), one to the unplaced note, one suggestion to
    // Árvores; at the same total the decided ones first.
    expect(rows("Bebidas")).toEqual([
      ["Cidades", 1, 1],
      ["No place", 1, 0],
      ["Árvores", 0, 1]
    ]);
    expect(rows("Cidades")).toEqual([
      ["Bebidas", 1, 1],
      ["Árvores", 1, 0]
    ]);
    // A relation inside an area is no link with another.
    expect(rows("No place")).toEqual([["Bebidas", 1, 0]]);
  });

  it("finds the bridges: notes that reach two or more other ramos, the widest first", () => {
    const model = buildLibraryModel(bridged(), words);
    const titles = (min: number) =>
      bridgeNotes(model, min).map((row) => [
        model.data.nodes[row.node]!.label,
        row.areas,
        row.cross
      ]);
    // The tram reaches Bebidas (twice) and Árvores; the coffee Árvores and Cidades (the unplaced
    // note is no ramo); the ipê Bebidas and Cidades, less connected than the coffee.
    expect(titles(2)).toEqual([
      ["Bonde", 2, 3],
      ["Café coado", 2, 2],
      ["Ipê-amarelo", 2, 2]
    ]);
    expect(titles(1).map(([title]) => title)).toEqual([
      "Bonde",
      "Café coado",
      "Ipê-amarelo",
      "Chá verde",
      // An unplaced note reaches the ramos too.
      "Pergunta solta"
    ]);
    expect(bridgeNotes(buildLibraryModel(small(), words), 2)).toEqual([]);
  });

  it("lists the notes with no connection by ramo, then title", () => {
    const model = buildLibraryModel(small(), words);
    expect(orphanNotes(model).map((node) => model.data.nodes[node]!.label)).toEqual([
      "Chá preto",
      "Untitled",
      "Pergunta solta"
    ]);
    expect(orphanNotes(model)).toHaveLength(model.counts.orphans);
    const full = buildLibraryModel(read(), words);
    const areas = orphanNotes(full).map((node) => placeOf(full, node).area.index);
    expect(areas).toEqual([...areas].sort((a, b) => a - b));
  });
});

describe("the panel's filters and search over the library", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");

  it("ranks the presets: the most connected, the notes with suggestions, the new ones", () => {
    const model = buildLibraryModel(bridged(), words);
    const label = (node: number) => model.data.nodes[node]!.label;
    expect(hubNotes(model, 2).map((row) => [label(row.node), row.value])).toEqual([
      ["Café coado", 4],
      ["Bonde", 3]
    ]);
    expect(suggestedNotes(model).map((row) => [label(row.node), row.value])).toEqual([
      ["Bonde", 1],
      ["Café coado", 1],
      ["Chá verde", 1],
      ["Ipê-amarelo", 1]
    ]);
    // Made in the last 7 days, the newest first; 30 days reaches one more.
    expect(recentNotes(model, now, 7).map((row) => label(row.node))).toEqual([
      "Café coado",
      "Ipê-amarelo"
    ]);
    expect(recentNotes(model, now, 30).map((row) => label(row.node))).toEqual([
      "Café coado",
      "Ipê-amarelo",
      "Chá verde"
    ]);
  });

  it("keeps the notes every narrowing allows, and none at all when nothing narrows", () => {
    const model = buildLibraryModel(bridged(), words);
    const labels = (set: Set<number> | null) =>
      set === null ? null : [...set].map((node) => model.data.nodes[node]!.label).sort();
    const none = { minConnections: 0, hiddenAreas: new Set<number>(), only: null };
    expect(visibleNotes(model, none)).toBeNull();
    expect(labels(visibleNotes(model, { ...none, minConnections: 3 }))).toEqual([
      "Bonde",
      "Café coado"
    ]);
    const bebidas = model.areas.find((area) => area.title === "Bebidas")!.index;
    expect(
      labels(visibleNotes(model, { ...none, minConnections: 1, hiddenAreas: new Set([bebidas]) }))
    ).toEqual(["Bonde", "Ipê-amarelo", "Pergunta solta"]);
    const coffee = model.byId.get(uuid(10))!;
    const tram = model.byId.get(uuid(16))!;
    expect(
      labels(visibleNotes(model, { ...none, minConnections: 4, only: new Set([coffee, tram]) }))
    ).toEqual(["Café coado"]);
    expect(minConnectionsMax(model, 20)).toBe(4);
    expect(minConnectionsMax(model, 3)).toBe(3);
  });

  it("turns the search's answer into hits: notes first, a passage once for its source, each with its notes drawn", () => {
    const model = buildLibraryModel(bridged(), words);
    const item = (address: string, title: string, kind: "note" | "topic" | "source") => ({
      address,
      kind,
      title,
      arms: [],
      score: 1
    });
    const hits = searchHits(model, [
      item(`memora://topic/${uuid(1)}`, "Árvores", "topic"),
      item(`memora://note/${uuid(10)}`, "Café coado", "note"),
      item(`memora://source/${uuid(91)}#passage=p1`, "Guia do chá", "source"),
      item(`memora://source/${uuid(91)}`, "Guia do chá", "source"),
      item(`memora://note/${uuid(999)}`, "Fora do desenho", "note")
    ]);
    expect(hits.map((hit) => [hit.kind, hit.title])).toEqual([
      ["note", "Café coado"],
      ["note", "Fora do desenho"],
      ["topic", "Árvores"],
      ["source", "Guia do chá"]
    ]);
    const label = (node: number) => model.data.nodes[node]!.label;
    expect(hits[0]!.node).toBe(model.byId.get(uuid(10)));
    expect(hits[1]!.node).toBeNull();
    // The topic holds its subtopic's notes too, and says its ramo.
    expect(hits[2]!.notes.map(label).sort()).toEqual(["Ipê-amarelo", "Untitled"]);
    expect(model.areas[hits[2]!.area!]!.title).toBe("Árvores");
    expect(hits[3]!.notes.map(label).sort()).toEqual(["Café coado", "Chá verde"]);
  });
});
