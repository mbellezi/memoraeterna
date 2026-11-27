import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type {
  ObjectNeighborhood,
  ObjectNeighborhoodEdge,
  ObjectNeighborhoodNode,
  ObjectNeighborhoodPlace
} from "@app/domain";

import { tableMeasure } from "../font-metrics";
import { kindOrder } from "../scales";
import { dialNeighbourhood, dialSet, type DialSetName } from "./__fixtures__/dial-fixtures";
import {
  dialGeometry,
  dialRegime,
  dialStyle,
  layoutDial,
  layoutSmallDial,
  leaderGapFor,
  ringOf,
  ringWordFont,
  viewMaxWidth,
  wideHostFrom
} from "./dial-layout";
import {
  buildDialModel,
  confidenceText,
  connectionsCount,
  connectionsLine,
  directionFromFocus,
  kicker,
  metaLine,
  openingSelection,
  plainKicker,
  relationPhrase,
  sectorHeader,
  selectionPhrase,
  sectorSuggested,
  sectors,
  standfirst,
  truncationNote,
  type DialModel
} from "./dial-model";
import { centreCardFonts, sectorJump, shownSelection, verdictLine } from "./Dial";
import { smallDialFonts } from "./SmallDial";

// Layout loops over every set, size and language: 0.9 s for the file alone (0.4 s the longest
// test); the default five seconds failed the five-language test under load 100.
vi.setConfig({ testTimeout: 30_000 });

const pt = createTranslator("pt-BR");
const en = createTranslator("en");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const focus = id(1);

const place = (area: number, topic = area): ObjectNeighborhoodPlace => ({
  topicId: id(9000 + topic),
  topicTitle: `Tópico ${topic}`,
  areaId: id(8000 + area),
  areaTitle: `Área ${area}`,
  pathIds: area === topic ? [id(8000 + area)] : [id(8000 + area), id(9000 + topic)]
});

const node = (
  n: number,
  depth: 0 | 1 = 1,
  where: ObjectNeighborhoodPlace | null = null,
  title = `Nota ${n}`
): ObjectNeighborhoodNode => ({
  id: id(n),
  kind: "note",
  title,
  ideaStatement: title.trim() || "x",
  language: "pt-BR",
  depth,
  place: where
});

/** An edge between the focus (`id(1)`, always `lo`) and note `n`. */
const edge = (
  n: number,
  over: Partial<Pick<ObjectNeighborhoodEdge, "direction" | "type" | "state" | "confidence">> = {}
): ObjectNeighborhoodEdge => ({
  id: id(1000 + n),
  lo: focus,
  hi: id(n),
  direction: "lo_to_hi",
  type: "supports",
  state: "applied",
  band: "apply",
  confidence: "high",
  ...over
});

const answer = (
  edges: ObjectNeighborhoodEdge[],
  neighbourTotal = edges.length,
  places: Readonly<Record<number, ObjectNeighborhoodPlace>> = {},
  focusPlace: ObjectNeighborhoodPlace | null = null
): ObjectNeighborhood => ({
  focus,
  depth: 1,
  nodes: [
    node(1, 0, focusPlace),
    ...edges.map((each) => {
      const n = Number(each.hi.slice(-12));
      return node(n, 1, places[n] ?? null);
    })
  ],
  edges,
  neighbourTotal,
  truncated: neighbourTotal > edges.length
});

const setModel = (name: DialSetName, language: "pt-BR" | "en" = "pt-BR") =>
  buildDialModel(dialNeighbourhood(dialSet(name, language)));

/** A model of `count` neighbours of one kind (all in, alta unless said). */
const oneKind = (
  count: number,
  type: string,
  over: Partial<Pick<ObjectNeighborhoodEdge, "direction" | "confidence">> = {}
) =>
  buildDialModel(
    answer(Array.from({ length: count }, (_, index) => edge(index + 2, { type, ...over })))
  );

describe("the dial's model", () => {
  it("reads each edge's direction from the focus: in, out, or none when it was not given", () => {
    // lo_to_hi: the focus (lo) is the subject, so the focus points at the neighbour.
    expect(directionFromFocus(edge(2), focus)).toBe("out");
    expect(directionFromFocus(edge(2, { direction: "hi_to_lo" }), focus)).toBe("in");
    expect(directionFromFocus(edge(2, { direction: "symmetric" }), focus)).toBe("none");
    expect(directionFromFocus(edge(2, { direction: "unknown" }), focus)).toBe("none");
  });

  it("keeps a contradiction's direction and never gives related one", () => {
    const model = buildDialModel(
      answer([
        edge(2, { type: "contradicts", direction: "hi_to_lo" }),
        edge(3, { type: "contradicts", direction: "lo_to_hi" }),
        edge(4, { type: "contradicts", direction: "symmetric" }),
        edge(5, { type: "related", direction: "hi_to_lo" })
      ])
    );
    const way = (n: number) => model.neighbours.find((each) => each.id === id(n))!.direction;
    expect([way(2), way(3), way(4), way(5)]).toEqual(["in", "out", "none", "none"]);
    expect(relationPhrase(pt, "contradicts", "in")).toBe("contradiz esta nota");
    expect(relationPhrase(pt, "contradicts", "out")).toBe("esta nota contradiz");
    expect(relationPhrase(pt, "contradicts", "none")).toBe("em contradição com esta nota");
    expect(relationPhrase(en, "related", "in")).toBe(relationPhrase(en, "related", "out"));
  });

  it("says the kind words in each edge's direction", () => {
    expect(relationPhrase(pt, "supports", "in")).toBe("apoia esta nota");
    expect(relationPhrase(pt, "supports", "out")).toBe("apoiada por esta nota");
    expect(relationPhrase(pt, "supports", "none")).toBe("ligada por apoio a esta nota");
    expect(relationPhrase(en, "contradicts", "none")).toBe("in contradiction with this note");
    expect(relationPhrase(pt, "depends_on", "out")).toBe("esta nota depende desta");
    expect(relationPhrase(pt, "depends_on", "in")).toBe("depende desta nota");
  });

  it("names a sector by its direction when its edges agree, else by its kind and count", () => {
    const out = [{ direction: "out" as const }, { direction: "out" as const }];
    const into = [{ direction: "in" as const }, { direction: "in" as const }];
    const mixed = [{ direction: "out" as const }, { direction: "in" as const }];
    expect(sectorHeader(en, "supports", out)).toBe("supported by this note · 2");
    expect(sectorHeader(en, "supports", mixed)).toBe("support · 2");
    // An unknown direction does not split a directed header.
    expect(sectorHeader(en, "supports", [...out, { direction: "none" as const }])).toBe(
      "supported by this note · 3"
    );
    expect(sectorHeader(pt, "contradicts", into)).toBe("contradizem esta nota · 2");
    expect(sectorHeader(pt, "contradicts", out)).toBe("esta nota contradiz · 2");
    expect(sectorHeader(pt, "related", [{ direction: "none" as const }])).toBe("relacionada · 1");
  });

  it("writes English headers as participles, never a bare plural verb", () => {
    const into = (n: number) => Array.from({ length: n }, () => ({ direction: "in" as const }));
    const out = (n: number) => Array.from({ length: n }, () => ({ direction: "out" as const }));
    expect(sectorHeader(en, "supports", into(4))).toBe("supporting this note · 4");
    expect(sectorHeader(en, "extends", into(2))).toBe("extending this note · 2");
    expect(sectorHeader(en, "contradicts", into(3))).toBe("contradicting this note · 3");
    expect(sectorHeader(en, "example_of", into(4))).toBe("examples of this note · 4");
    expect(sectorHeader(en, "depends_on", out(2))).toBe("this note depends on 2");
    expect(sectorHeader(en, "related", [{ direction: "none" as const }])).toBe("related · 1");
  });

  it("heads a sector with its whole count, its suggestions on a second line", () => {
    const members = [
      { direction: "in" as const, suggested: false },
      { direction: "in" as const, suggested: false },
      { direction: "in" as const, suggested: false },
      { direction: "none" as const, suggested: true }
    ];
    expect(sectorHeader(pt, "supports", members)).toBe("apoiam esta nota · 4");
    expect(sectorSuggested(pt, members)).toBe("1 sugerida");
    expect(sectorSuggested(en, members)).toBe("1 suggested");
    expect(sectorSuggested(pt, members.slice(0, 3))).toBe("");
    // A sector of suggestions only still shows its total on the first line (round 4).
    const only = [{ direction: "none" as const, suggested: true }];
    expect(sectorHeader(pt, "contradicts", only)).toBe("em contradição com esta nota · 1");
    expect(sectorHeader(pt, "example_of", only)).toBe("exemplo · 1");
    expect(sectorSuggested(pt, [...only, ...only])).toBe("2 sugeridas");
  });

  it("puts a kept relation on the alta ring and an unknown confidence on the baixa ring", () => {
    const model = buildDialModel(
      answer([
        edge(2, { state: "kept", confidence: "low" }),
        edge(3, { confidence: "medium" }),
        edge(4, { confidence: "unknown" })
      ])
    );
    const band = (n: number) => model.neighbours.find((each) => each.id === id(n))!.band;
    expect([band(2), band(3), band(4)]).toEqual(["high", "medium", "unknown"]);
    const geometry = dialGeometry("wide", "full");
    expect(ringOf(geometry, "unknown")).toBe(geometry.rings.low);
    expect(ringOf(geometry, "high")).toBeLessThan(ringOf(geometry, "medium"));
  });

  it("skips a self-edge and names a title of spaces", () => {
    const self: ObjectNeighborhoodEdge = { ...edge(2), hi: focus, id: id(1999) };
    const blank: ObjectNeighborhood = {
      ...answer([edge(3)]),
      nodes: [node(1, 0), node(3, 1, null, "   ")]
    };
    expect(
      buildDialModel({ ...answer([edge(4)]), edges: [self, edge(4)] }).neighbours
    ).toHaveLength(1);
    expect(buildDialModel(blank, "Nota sem título").neighbours[0]!.title).toBe("Nota sem título");
  });

  it("orders the sectors clockwise by kind, alta first inside each", () => {
    const model = setModel("neighbours-40");
    const kinds = sectors(model).map((sector) => sector.kind);
    expect(kinds).toEqual(kindOrder.filter((k) => kinds.includes(k)));
    for (const sector of sectors(model)) {
      const ranks = sector.members.map((each) =>
        ["high", "medium", "low", "unknown"].indexOf(each.band)
      );
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }
  });

  it("says how many related notes are not drawn: 41 related, 40 drawn", () => {
    const edges = Array.from({ length: 40 }, (_, index) => edge(index + 2));
    const model = buildDialModel(answer(edges, 41));
    expect(model.total).toBe(41);
    expect(truncationNote(pt, model)).toBe(
      "As 40 ligações mais fortes de 41. A mais fraca não entra no desenho; está em Conexões."
    );
    expect(connectionsCount(pt, model)).toBe("40 de 41 ligações");
    expect(truncationNote(en, buildDialModel(answer(edges)))).toBe("");
  });

  it("puts 'sugerida' first in a suggestion's meta line, and no 'sem direção dada' on one", () => {
    const model = buildDialModel(
      answer([
        edge(2, { direction: "unknown", state: "suggested" }),
        edge(3, { direction: "unknown" })
      ])
    );
    const suggested = model.neighbours.find((each) => each.suggested)!;
    const decided = model.neighbours.find((each) => !each.suggested)!;
    expect(metaLine(pt, suggested, false).startsWith("sugerida")).toBe(true);
    expect(metaLine(pt, suggested, false)).not.toContain("sem direção dada");
    expect(metaLine(pt, decided, false)).toContain("sem direção dada");
  });

  it("opens with the first neighbour selected up to 12, and none from 13 to 40", () => {
    const eleven = setModel("neighbours-11");
    expect(openingSelection(eleven)).toBe(eleven.neighbours[0]!.id);
    expect(openingSelection(setModel("neighbours-24"))).toBeNull();
    expect(openingSelection(buildDialModel(answer([])))).toBeNull();
  });

  it("writes the kicker with the topic and the count, '40 de 57' when truncated", () => {
    const model = setModel("neighbours-11");
    expect(kicker(pt, model)).toBe(
      "Grafo · nota do tópico Medida de savings · 8\u00a0conexões e 3\u00a0sugestões"
    );
    expect(kicker(en, setModel("neighbours-11", "en"))).toMatch(
      /^Graph · note in topic .+ · 8\sconnections and 3\ssuggestions$/u
    );
    expect(kicker(pt, setModel("neighbours-40"))).toMatch(/· 40 de 57 ligações$/u);
    expect(plainKicker(pt, model.focus.place)).toBe("Grafo · nota do tópico Medida de savings");
    expect(plainKicker(pt, null)).toBe("Grafo · nota sem lugar");
  });
});

describe("the dial's count words (T233 round 3b, ruling 2)", () => {
  const neighbours = (decided: number, suggested: number) =>
    buildDialModel(
      answer(
        [
          ...Array.from({ length: decided }, (_, index) => edge(index + 2)),
          ...Array.from({ length: suggested }, (_, index) =>
            edge(decided + index + 2, { state: "suggested" })
          )
        ],
        decided + suggested
      )
    );

  it("says a decided link a connection and a proposed one a suggestion, never one sum", () => {
    const pair = (decided: number, suggested: number) => {
      const model = neighbours(decided, suggested);
      const clean = (text: string) => text.replace(/\u00a0/gu, " ");
      return [
        clean(connectionsCount(pt, model)),
        clean(connectionsLine(pt, model.neighbours)),
        clean(connectionsCount(en, model))
      ];
    };
    expect(pair(0, 0)).toEqual(["0 conexões", "0 conexões", "0 connections"]);
    expect(pair(3, 0)).toEqual(["3 conexões", "3 conexões", "3 connections"]);
    expect(pair(0, 14)).toEqual(["14 sugestões", "14 sugestões", "14 suggestions"]);
    expect(pair(8, 3)).toEqual([
      "8 conexões e 3 sugestões",
      "8 conexões e 3 sugestões",
      "8 connections and 3 suggestions"
    ]);
    expect(pair(1, 1)).toEqual([
      "1 conexão e 1 sugestão",
      "1 conexão e 1 sugestão",
      "1 connection and 1 suggestion"
    ]);
    expect(pair(0, 1)[0]).toBe("1 sugestão");
  });

  it("never counts the unknown states of the notes it does not draw", () => {
    const model = buildDialModel(answer([edge(2), edge(3, { state: "suggested" })], 57));
    expect(connectionsCount(pt, model)).toBe("2 de 57 ligações");
  });
});

describe("a suggestion with and without a direction (round 4)", () => {
  /** The record's eleven with every suggestion's direction given by the decider. */
  const directed = (language: "pt-BR" | "en" = "pt-BR") => {
    const input = dialSet("neighbours-11", language);
    return buildDialModel(
      dialNeighbourhood({
        ...input,
        neighbours: input.neighbours.map((each) =>
          each.suggested ? { ...each, directed: true as const } : each
        )
      })
    );
  };
  const supportsSuggestion = (model: DialModel) =>
    model.neighbours.find((each) => each.kind === "supports" && each.suggested)!;

  it("reads a directed suggestion like a decided relation, prefixed 'sugerida'", () => {
    const model = directed();
    const item = supportsSuggestion(model);
    expect(item.direction).toBe("in");
    expect(selectionPhrase(pt, item)).toEqual({ prefix: "sugerida · ", phrase: "apoia esta nota" });
    // The header is directed, so the label's meta says only "sugerida" and its place.
    const sector = sectors(model).find((each) => each.kind === "supports")!;
    expect(sectorHeader(pt, "supports", sector.members)).toBe("apoiam esta nota · 4");
    expect(sectorSuggested(pt, sector.members)).toBe("1 sugerida");
    expect(metaLine(pt, item, true).startsWith("sugerida")).toBe(true);
    expect(metaLine(pt, item, true)).not.toContain("apoio");
    // The standfirst counts it once, in the suggestion clause, by kind.
    expect(standfirst(pt, model)).toContain("3 sugestões aguardam decisão: 1 apoio");
    expect(standfirst(en, directed("en"))).toContain(
      "3 suggestions await a decision: 1\u00a0support, 1\u00a0example (↗), 1\u00a0contradiction."
    );
  });

  it("keeps a directed suggestion's direction on its label in a mixed sector (round 5)", () => {
    const model = buildDialModel(
      answer([
        edge(2, { direction: "hi_to_lo" }),
        edge(3, { direction: "lo_to_hi" }),
        edge(4, { direction: "hi_to_lo", state: "suggested" })
      ])
    );
    const sector = sectors(model).find((each) => each.kind === "supports")!;
    expect(sectorHeader(pt, "supports", sector.members)).toBe("apoio · 3");
    const suggestion = model.neighbours.find((each) => each.suggested)!;
    expect(metaLine(pt, suggestion, false)).toBe("sugerida · apoia esta nota");
    // Under a directed header it says "sugerida" alone.
    expect(metaLine(pt, suggestion, true)).toBe("sugerida");
  });

  it("says what an undirected suggestion was suggested as, never 'ligada por apoio'", () => {
    const item = supportsSuggestion(setModel("neighbours-11"));
    expect(item.direction).toBe("none");
    expect(selectionPhrase(pt, item)).toEqual({ prefix: "", phrase: "sugerida como apoio" });
    expect(selectionPhrase(en, item)).toEqual({ prefix: "", phrase: "suggested as support" });
    expect(confidenceText(pt, "low", 0.41)).toBe("confiança baixa (41%)");
  });
});

describe("the standfirst", () => {
  const sf = (model: DialModel) => standfirst(pt, model);

  it("says none, one and many decided supports", () => {
    expect(sf(buildDialModel(answer([])))).toBe("Nenhum apoio ou contradição decidido.");
    expect(sf(buildDialModel(answer([edge(2, { direction: "hi_to_lo" })])))).toBe(
      "Apoiada por 1 nota."
    );
    expect(sf(buildDialModel(answer([edge(2), edge(3)])))).toBe("Apoia 2 notas.");
    expect(sf(buildDialModel(answer([edge(2, { direction: "unknown" })])))).toBe(
      "Ligada por apoio a 1 nota."
    );
  });

  it("reads the record's 40 and 11 as predicates of the note, the ↗ on a suggestion's noun", () => {
    expect(sf(setModel("neighbours-40"))).toBe(
      "Apoiada por 11 notas e em contradição com 1 nota; 5 sugestões aguardam decisão: 2 apoios, 1 exemplo, 2 contradições."
    );
    // At 11 the suggested example lies in another branch: its noun carries the ↗.
    expect(sf(setModel("neighbours-11"))).toContain("1 exemplo (↗)");
    // The separator before the suggestions is the language's (French spaces it).
    expect(standfirst(createTranslator("fr"), setModel("neighbours-11"))).toContain(" ; ");
  });

  it("says contradictions in, out and with no direction", () => {
    const model = buildDialModel(
      answer([
        edge(2, { type: "contradicts", direction: "hi_to_lo" }),
        edge(3, { type: "contradicts", direction: "lo_to_hi" }),
        edge(4, { type: "contradicts", direction: "symmetric" })
      ])
    );
    expect(sf(model)).toBe("Contradita por 1, contradiz 1 e em contradição com 1 nota.");
    expect(sf(model)).not.toContain("sem direção dada");
  });

  it("counts other branches at 12 or fewer, never at 13-40", () => {
    const here = place(1);
    const few = answer([edge(2), edge(3)], 2, { 2: place(2), 3: place(3) }, here);
    expect(sf(buildDialModel(few))).toBe("Apoia 2 notas e ligada a 2 outros ramos (↗).");
    const edges = Array.from({ length: 13 }, (_, index) => edge(index + 2));
    const places = Object.fromEntries(edges.map((_, index) => [index + 2, place(2)]));
    expect(sf(buildDialModel(answer(edges, 13, places, here)))).toBe("Apoia 13 notas.");
  });

  it("counts a suggestion only in the pending clause, by kind", () => {
    const model = buildDialModel(
      answer([
        edge(2, { direction: "hi_to_lo" }),
        edge(3, { direction: "hi_to_lo", state: "suggested" }),
        edge(4, { type: "example_of", state: "suggested" }),
        edge(5, { type: "contradicts", direction: "hi_to_lo", state: "suggested" })
      ])
    );
    expect(sf(model)).toBe(
      "Apoiada por 1 nota; 3 sugestões aguardam decisão: 1 apoio, 1 exemplo, 1 contradição."
    );
  });
});

describe("the dial's layout", () => {
  const sets: DialSetName[] = ["neighbours-5", "neighbours-11", "neighbours-24", "neighbours-40"];

  it("picks the regime and the leader gap by count", () => {
    // The count alone, at every width from 960 (round 4).
    expect(dialRegime(9)).toBe("full");
    expect(dialRegime(12)).toBe("full");
    expect(dialRegime(13)).toBe("dense");
    expect([
      leaderGapFor("full", 11),
      leaderGapFor("dense", 24),
      leaderGapFor("dense", 40)
    ]).toEqual([12, 8, 6]);
  });

  for (const language of ["pt-BR", "en"] as const)
    for (const name of sets)
      for (const size of ["wide", "compact"] as const)
        it(`lays out ${name} (${language}, ${size}) with no defect, the same twice`, () => {
          const t = createTranslator(language);
          const model = setModel(name, language);
          const first = layoutDial({ t, model, size, measure: tableMeasure });
          const second = layoutDial({ t, model, size, measure: tableMeasure });
          expect(first.defects).toEqual([]);
          expect(JSON.stringify(second)).toBe(JSON.stringify(first));
          // The keyboard's order is the sweep's, one stop per neighbour.
          expect([...first.order].sort()).toEqual(model.neighbours.map((each) => each.id).sort());
          // Leaders: none longer than 140 px.
          expect(first.sweep.stats.leaderMax).toBeLessThanOrEqual(140);
          // Every label inside the figure's own frame (its width; the frame's height).
          for (const label of first.sweep.labels) {
            expect(label.box.x0).toBeGreaterThanOrEqual(-12);
            expect(label.box.x1).toBeLessThanOrEqual(first.geometry.width + 12);
            expect(label.box.y0).toBeGreaterThanOrEqual(0);
            expect(label.box.y1).toBeLessThanOrEqual(first.geometry.height);
          }
        });

  for (const language of ["pt-BR", "en"] as const)
    for (const name of ["neighbours-5", "neighbours-11"] as const)
      for (const size of ["wide", "compact"] as const)
        it(`names every neighbour of ${name} in full (${language}, ${size}: 1200 and 960 px)`, () => {
          const t = createTranslator(language);
          const layout = layoutDial({
            t,
            model: setModel(name, language),
            size,
            measure: tableMeasure
          });
          expect(layout.geometry.regime).toBe("full");
          expect(layout.sweep.labels.filter((label) => label.cut).map((label) => label.id)).toEqual(
            []
          );
          expect(layout.sweep.stats.cut).toBe(0);
        });

  it("keeps leaders 12 px apart at their label ends at 11 and 6 px at 40", () => {
    const at = (name: DialSetName) =>
      layoutDial({ t: pt, model: setModel(name), size: "wide", measure: tableMeasure }).sweep.stats
        .leaderGapMin;
    expect(at("neighbours-11")).toBeGreaterThanOrEqual(12);
    expect(at("neighbours-40")).toBeGreaterThanOrEqual(6);
  });

  it("keeps every view inside its host in five languages, a long phrase falling back to its noun", () => {
    // The verifier's inputs (round 5): 5 and 12 of one undirected kind, half suggested; 12
    // outgoing examples; and the record's sets.
    const undirected = (count: number, type: string) =>
      buildDialModel(
        answer(
          Array.from({ length: count }, (_, index) =>
            edge(index + 2, {
              type,
              direction: "unknown",
              ...(index % 2 === 0 ? { state: "suggested" as const } : {})
            })
          )
        )
      );
    const outgoing = (count: number, type: string) =>
      buildDialModel(
        answer(
          Array.from({ length: count }, (_, index) =>
            edge(index + 2, { type, direction: "lo_to_hi" })
          )
        )
      );
    const models: [string, (language: "pt-BR" | "en") => DialModel][] = [
      ...(["neighbours-5", "neighbours-11", "neighbours-24", "neighbours-40"] as const).map(
        (name): [string, (language: "pt-BR" | "en") => DialModel] => [
          name,
          (language) => setModel(name, language)
        ]
      ),
      ...[5, 12].flatMap((count) =>
        ["contradicts", "supports", "extends", "example_of", "depends_on"].map(
          (type): [string, () => DialModel] => [
            `${count} undirected ${type}`,
            () => undirected(count, type)
          ]
        )
      ),
      ["12 outgoing examples", () => outgoing(12, "example_of")],
      ["12 contradictions", () => outgoing(12, "contradicts")]
    ];
    for (const locale of ["pt-BR", "en", "es", "fr", "it"] as const) {
      const t = createTranslator(locale);
      for (const [name, model] of models)
        for (const size of ["wide", "compact"] as const) {
          const layout = layoutDial({
            t,
            model: model(locale === "pt-BR" ? "pt-BR" : "en"),
            size,
            measure: tableMeasure
          });
          const width = layout.view.x1 - layout.view.x0;
          expect([name, locale, size, layout.defects]).toEqual([name, locale, size, []]);
          expect(width).toBeLessThanOrEqual(viewMaxWidth);
        }
    }
  });

  it("draws no chart text under 12 px in either width class, the figure never scaled down", () => {
    // Every face the figure draws is 12 px or more, and every view fits the narrowest host that
    // takes its size, so the SVG is drawn at its own size (round 3: 1200 px drew 9.5 px labels).
    for (const size of ["wide", "compact"] as const)
      for (const regime of ["full", "dense"] as const) {
        const style = dialStyle(regime, regime === "dense" ? 40 : 11);
        for (const font of [style.label, style.meta, style.header, ringWordFont])
          expect(font.size).toBeGreaterThanOrEqual(12);
        // The small dial's numerals (10-12 included) and pill, and the centre card (round 4).
        for (const font of [...smallDialFonts, ...centreCardFonts])
          expect(font.size).toBeGreaterThanOrEqual(12);
        expect(dialGeometry(size, regime).width).toBeLessThanOrEqual(wideHostFrom);
      }
    for (const language of ["pt-BR", "en"] as const)
      for (const name of [
        "neighbours-5",
        "neighbours-11",
        "neighbours-24",
        "neighbours-40"
      ] as const)
        for (const size of ["wide", "compact"] as const) {
          const t = language === "en" ? en : pt;
          const layout = layoutDial({
            t,
            model: setModel(name, language),
            size,
            measure: tableMeasure
          });
          // Compact is the stacked layout's figure at a 960 px window (an 880 px host).
          expect(layout.view.x1 - layout.view.x0).toBeLessThanOrEqual(
            size === "wide" ? wideHostFrom : 880
          );
        }
  });

  const balanced = (model: DialModel, size: "wide" | "compact" = "wide") => {
    const layout = layoutDial({ t: pt, model, size, measure: tableMeasure });
    const right = layout.sweep.labels.filter((label) => label.side === "R").length;
    const left = layout.sweep.labels.length - right;
    return { layout, right, left };
  };

  for (const [count, type] of [
    [12, "supports"],
    [24, "extends"],
    [40, "related"]
  ] as const)
    it(`splits a single kind of ${count} across both columns, its header on both sides`, () => {
      const { layout, right, left } = balanced(oneKind(count, type));
      expect(Math.abs(right - left)).toBeLessThanOrEqual(1);
      expect(new Set(layout.sweep.headers.map((header) => header.side))).toEqual(
        new Set(["R", "L"])
      );
      expect(layout.defects).toEqual([]);
    });

  it("splits a dominant kind (39 + 1) and leaves an even pair (20 + 20) whole", () => {
    const dominant = buildDialModel(
      answer([
        ...Array.from({ length: 39 }, (_, index) => edge(index + 2)),
        edge(60, { type: "related" })
      ])
    );
    const split = balanced(dominant);
    expect(Math.abs(split.right - split.left)).toBeLessThanOrEqual(1);
    expect(split.layout.defects).toEqual([]);
    const even = buildDialModel(
      answer([
        ...Array.from({ length: 20 }, (_, index) => edge(index + 2)),
        ...Array.from({ length: 20 }, (_, index) => edge(index + 30, { type: "related" }))
      ])
    );
    const pair = balanced(even);
    expect([pair.right, pair.left]).toEqual([20, 20]);
    expect(pair.layout.sweep.headers).toHaveLength(2);
  });

  it("lays out 12 related notes of unknown confidence inside the frame", () => {
    const model = oneKind(12, "related", { confidence: "unknown" });
    const { layout } = balanced(model);
    expect(layout.defects).toEqual([]);
    expect(layout.view.y0).toBeGreaterThanOrEqual(-8);
    expect(layout.view.y1).toBeLessThanOrEqual(layout.geometry.height + 8);
  });
});

describe("the dial's interaction rules", () => {
  const model = setModel("neighbours-11");
  const dense = setModel("neighbours-24");

  it("shows the chosen neighbour while it exists, else the opening one; at ≤12 never none", () => {
    const first = model.neighbours[0]!.id;
    const third = model.neighbours[2]!.id;
    expect(shownSelection(model, undefined, first)).toBe(first);
    expect(shownSelection(model, third, first)).toBe(third);
    // A pushed revision removed the chosen neighbour: back to the opening selection.
    expect(shownSelection(model, id(777), first)).toBe(first);
    // Esc cannot empty the readout up to 12.
    expect(shownSelection(model, null, first)).toBe(first);
    // At 13-40 a cleared selection stands.
    expect(shownSelection(dense, null, null)).toBeNull();
    expect(shownSelection(dense, id(777), null)).toBeNull();
  });

  it("jumps by sector with Page Up and Page Down", () => {
    const layout = layoutDial({ t: pt, model: dense, size: "wide", measure: tableMeasure });
    const order = layout.order;
    const kindOf = (each: string) => dense.neighbours.find((n) => n.id === each)!.kind;
    const next = sectorJump(order, dense, order[0]!, "PageDown")!;
    expect(kindOf(next)).not.toBe(kindOf(order[0]!));
    expect(sectorJump(order, dense, next, "PageUp")).toBe(order[0]);
  });

  it("words the decider like the key: decidida, mantida por você, sugerida", () => {
    const detail = (over: object) =>
      ({
        decider: { kind: "model", key: "m" },
        ownerVerdictAt: null,
        ...over
      }) as never;
    expect(verdictLine(pt, { suggested: false }, detail({}))).toBe("decidida pelo Jardineiro");
    expect(
      verdictLine(pt, { suggested: false }, detail({ ownerVerdictAt: "2026-11-03T10:00:00.000Z" }))
    ).toBe("mantida por você em 3 de nov.");
    expect(verdictLine(en, { suggested: false }, detail({}))).toBe("decided by the Gardener");
    expect(verdictLine(pt, { suggested: true }, detail({}))).toBe(
      "O Jardineiro propôs; ainda sem decisão."
    );
    expect(verdictLine(pt, { suggested: true }, undefined)).toBeNull();
  });
});

describe("the small dial", () => {
  it("numbers every neighbour up to 12 and the twelve strongest above", () => {
    const eleven = layoutSmallDial(setModel("neighbours-11"));
    expect(eleven.marks.map((mark) => mark.number)).toEqual(
      Array.from({ length: 11 }, (_, index) => index + 1)
    );
    const forty = layoutSmallDial(setModel("neighbours-40"));
    expect(forty.marks).toHaveLength(12);
    expect(forty.marks.map((mark) => mark.number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 12 }, (_, index) => index + 1)
    );
    expect(eleven.defects).toEqual([]);
    expect(forty.defects).toEqual([]);
  });

  it("counts every related note it does not draw: 57 related, 12 drawn, 45 more", () => {
    const forty = setModel("neighbours-40");
    expect(forty.total).toBe(57);
    expect(layoutSmallDial(forty).rest).toBe(45);
    expect(layoutSmallDial(setModel("neighbours-11")).rest).toBe(0);
  });

  it("draws no spoke a mark leaves no room for", () => {
    for (const name of ["neighbours-5", "neighbours-11", "neighbours-40"] as const)
      for (const spoke of layoutSmallDial(setModel(name)).spokes)
        expect(Math.hypot(spoke.x2 - spoke.x1, spoke.y2 - spoke.y1)).toBeGreaterThan(0);
  });
});
