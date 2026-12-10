import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  RelationsLibraryResultSchema,
  type RelationsLibraryResult
} from "../../../../../shared/ipc-relations-library";
import tiny from "./__fixtures__/library-tiny.json";
import {
  activeFilters,
  areaOf,
  bridgeNotes,
  buildLibraryModel,
  filterConflicts,
  hitPlace,
  pairNotes,
  repeatsTitle,
  restingFilters,
  snippetAdds,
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
    // The key keeps the group with no place as its last row; the scene has no area for it.
    expect(model.areas.map((area) => [area.title, area.hue, area.index])).toEqual([
      ["Bebidas", 1, 0],
      ["Árvores", 0, 1],
      ["No place", null, 2]
    ]);
    expect(model.data.areas.map((area) => area.label)).toEqual(["Bebidas", "Árvores"]);
    expect(model.data.areas.map((area) => area.hue)).toEqual([1, 0]);
    expect(
      model.data.clusters.map((cluster) => [cluster.label, cluster.area, cluster.size])
    ).toEqual([
      ["Bebidas", 0, 3],
      ["Árvores", 1, 1],
      ["Unnamed", 1, 1]
    ]);
    expect(model.data.nodes.map((node) => node.label)).toEqual([
      "Café coado",
      "Chá verde",
      "Chá preto",
      "Untitled",
      "Ipê-amarelo",
      "Pergunta solta"
    ]);
    // A note with no place is in no cluster: the scene scatters it round the outside, no ramo.
    const loose = model.byId.get(uuid(15))!;
    expect(model.data.nodes[loose]!.cluster).toBe(-1);
    expect(model.unplaced).toEqual([loose]);
    expect(model.data.clusters.some((cluster) => cluster.id === noPlaceId)).toBe(false);
    expect(placeOf(model, loose)).toEqual({ area: model.areas[2], topic: null });
    expect(areaOf(model, loose)).toBe(2);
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

describe("the panel's conflicts, pairs and words over the library", () => {
  const titleOf = (model: ReturnType<typeof buildLibraryModel>) => (area: number) =>
    model.areas[area]!.title;
  const labelsOf = (model: ReturnType<typeof buildLibraryModel>, nodes: Iterable<number>) =>
    [...nodes].map((node) => model.data.nodes[node]!.label).sort();

  it("says which ramos each bridge reaches, in the key's order", () => {
    const model = buildLibraryModel(bridged(), words);
    const reach = (label: string) =>
      bridgeNotes(model, 2)
        .find((row) => model.data.nodes[row.node]!.label === label)!
        .reached.map(titleOf(model));
    // The key: Bebidas (3 notes), Árvores (2), Cidades (1), then the notes with no place.
    expect(reach("Bonde")).toEqual(["Bebidas", "Árvores"]);
    expect(reach("Café coado")).toEqual(["Árvores", "Cidades"]);
    for (const row of bridgeNotes(model, 1)) expect(row.reached).toHaveLength(row.areas);
  });

  it("holds up a pair's bridges: both ramos' notes that take part in the links between them", () => {
    const model = buildLibraryModel(bridged(), words);
    const area = (title: string) => model.areas.find((row) => row.title === title)!.index;
    expect(labelsOf(model, pairNotes(model, area("Bebidas"), area("Cidades")))).toEqual([
      "Bonde",
      "Café coado",
      "Chá verde"
    ]);
    // Either way round, and a suggestion counts as a link.
    expect(pairNotes(model, area("Cidades"), area("Bebidas"))).toEqual(
      pairNotes(model, area("Bebidas"), area("Cidades"))
    );
    expect(labelsOf(model, pairNotes(model, area("Bebidas"), area("Árvores")))).toEqual([
      "Café coado",
      "Ipê-amarelo"
    ]);
    // A relation inside one ramo joins no pair.
    expect(pairNotes(model, area("Bebidas"), area("Bebidas"))).toEqual([]);
  });

  it("finds the settings that cancel each other", () => {
    const model = buildLibraryModel(bridged(), words);
    expect(filterConflicts(model, restingFilters, null, null)).toEqual({
      orphansCovered: false,
      noBridges: false,
      orphanPresetHidden: false
    });
    // "Conexões mínimas" at 1 or more already leaves out the notes with none: that switch cannot apply,
    // and the preset "Sem conexão" holds up notes that are not drawn.
    const least = { ...restingFilters, minConnections: 1 };
    expect(filterConflicts(model, least, null, "orphans")).toEqual({
      orphansCovered: true,
      noBridges: false,
      orphanPresetHidden: true
    });
    expect(
      filterConflicts(model, { ...restingFilters, orphans: false }, null, "orphans")
        .orphanPresetHidden
    ).toBe(true);
    expect(filterConflicts(model, restingFilters, null, "hubs").orphanPresetHidden).toBe(false);
    // "Só pontes entre ramos" with the notes of one ramo drawn (the notes with no place are no ramo).
    const bebidas = model.areas.find((row) => row.title === "Bebidas")!.index;
    const one = new Set(
      model.data.nodes.flatMap((_, node) =>
        areaOf(model, node) === bebidas || model.data.nodes[node]!.cluster < 0 ? [node] : []
      )
    );
    expect(filterConflicts(model, restingFilters, one, null).noBridges).toBe(true);
    expect(filterConflicts(model, restingFilters, new Set<number>(), null).noBridges).toBe(true);
    const two = new Set([...one, model.byId.get(uuid(16))!]);
    expect(filterConflicts(model, restingFilters, two, null).noBridges).toBe(false);
  });

  it("counts only the filters that do something, in the panel's order", () => {
    const none = { orphansCovered: false };
    expect(activeFilters(restingFilters, 0, null, none)).toEqual([]);
    expect(
      activeFilters(
        {
          kinds: new Set(["supports" as const]),
          suggested: false,
          crossAreas: true,
          orphans: false,
          minConnections: 0
        },
        2,
        "bridges",
        none
      )
    ).toEqual(["preset", "hiddenAreas", "kinds", "suggested", "crossAreas", "orphans"]);
    // The notes with none hidden while "Conexões mínimas" already leaves them out: one filter, not two.
    const both = { ...restingFilters, orphans: false, minConnections: 2 };
    expect(activeFilters(both, 0, null, { orphansCovered: true })).toEqual(["minConnections"]);
  });

  it("says why a note found is not in the picture", () => {
    const model = buildLibraryModel(bridged(), words);
    const shown = { visible: null, hiddenAreas: new Set<number>(), orphans: true };
    const coffee = model.byId.get(uuid(10))!;
    const blackTea = model.byId.get(uuid(12))!;
    expect(hitPlace(model, coffee, shown)).toBe("drawn");
    expect(hitPlace(model, null, shown)).toBe("noPlace");
    expect(hitPlace(buildLibraryModel({ ...bridged(), truncated: true }, words), null, shown)).toBe(
      "cut"
    );
    expect(
      hitPlace(model, coffee, { ...shown, hiddenAreas: new Set([areaOf(model, coffee)]) })
    ).toBe("hiddenArea");
    expect(hitPlace(model, coffee, { ...shown, visible: new Set([blackTea]) })).toBe("filtered");
    // A note with no connection, while those are hidden.
    expect(hitPlace(model, blackTea, { ...shown, orphans: false })).toBe("filtered");
    expect(hitPlace(model, coffee, { ...shown, orphans: false })).toBe("drawn");
  });

  it("shows a snippet only when it adds to the title, and a summary only when it is not the title again", () => {
    expect(snippetAdds("… Café coado …", "Café coado")).toBe(false);
    expect(snippetAdds("café", "Café coado")).toBe(false);
    expect(snippetAdds("  ", "Café coado")).toBe(false);
    expect(snippetAdds(null, "Café coado")).toBe(false);
    expect(snippetAdds("… o que as fontes dizem sobre café coado …", "Café coado")).toBe(true);
    expect(repeatsTitle("Café coado.", "cafe COADO")).toBe(true);
    expect(repeatsTitle("Café coado: por que funciona", "Café coado")).toBe(false);
  });
});
