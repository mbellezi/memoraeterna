import { describe, expect, it } from "vitest";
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
  layoutDial,
  layoutSmallDial,
  leaderGapFor,
  ringOf
} from "./dial-layout";
import {
  buildDialModel,
  connectionsCount,
  directionFromFocus,
  kicker,
  metaLine,
  openingSelection,
  plainKicker,
  relationPhrase,
  sectorHeader,
  sectors,
  standfirst,
  truncationNote,
  type DialModel
} from "./dial-model";
import { sectorJump, shownSelection, verdictLine } from "./Dial";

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
    expect(relationPhrase(pt, "contradicts", "none")).toBe("contradição");
    expect(relationPhrase(en, "related", "in")).toBe(relationPhrase(en, "related", "out"));
  });

  it("says the kind words in each edge's direction", () => {
    expect(relationPhrase(pt, "supports", "in")).toBe("apoia esta nota");
    expect(relationPhrase(pt, "supports", "out")).toBe("apoiada por esta nota");
    expect(relationPhrase(pt, "supports", "none")).toBe("apoio");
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
    expect(sectorHeader(en, "depends_on", out(2))).toBe("this note depends on · 2");
    expect(sectorHeader(en, "related", [{ direction: "none" as const }])).toBe("related · 1");
  });

  it("says how many of a sector are suggestions in its header", () => {
    const members = [
      { direction: "in" as const, suggested: false },
      { direction: "in" as const, suggested: false },
      { direction: "in" as const, suggested: false },
      { direction: "none" as const, suggested: true }
    ];
    expect(sectorHeader(pt, "supports", members)).toBe("apoiam esta nota · 4 (1 sugerida)");
    expect(sectorHeader(en, "supports", members)).toBe("supporting this note · 4 (1 suggested)");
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
      "As 40 conexões mais fortes de 41. A mais fraca não entra no desenho; está em Conexões."
    );
    expect(connectionsCount(pt, model)).toBe("40 de 41 conexões");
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
    expect(kicker(pt, model)).toBe("Grafo · nota do tópico Medida de savings · 11 conexões");
    expect(kicker(en, setModel("neighbours-11", "en"))).toMatch(
      /^Graph · note in the topic .+ · 11\sconnections$/u
    );
    expect(kicker(pt, setModel("neighbours-40"))).toMatch(/· 40 de 57 conexões$/u);
    expect(plainKicker(pt, model.focus.place)).toBe("Grafo · nota do tópico Medida de savings");
    expect(plainKicker(pt, null)).toBe("Grafo · nota sem lugar");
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
      "1 apoio sem direção dada."
    );
  });

  it("says contradictions in, out and with no direction", () => {
    const model = buildDialModel(
      answer([
        edge(2, { type: "contradicts", direction: "hi_to_lo" }),
        edge(3, { type: "contradicts", direction: "lo_to_hi" }),
        edge(4, { type: "contradicts", direction: "symmetric" })
      ])
    );
    expect(sf(model)).toBe("Contradita por 1, contradiz 1 e 1 contradição sem direção dada.");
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

  it("picks the regime and the leader gap by count and width", () => {
    expect(dialRegime(12, "wide")).toBe("full");
    expect(dialRegime(13, "wide")).toBe("dense");
    expect(dialRegime(9, "compact")).toBe("dense");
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

  it("keeps leaders 12 px apart at their label ends at 11 and 6 px at 40", () => {
    const at = (name: DialSetName) =>
      layoutDial({ t: pt, model: setModel(name), size: "wide", measure: tableMeasure }).sweep.stats
        .leaderGapMin;
    expect(at("neighbours-11")).toBeGreaterThanOrEqual(12);
    expect(at("neighbours-40")).toBeGreaterThanOrEqual(6);
  });

  it("is one layout whatever is selected: the selection draws over it", () => {
    // layoutDial takes no selection; the marks' positions are a function of the model alone.
    const model = setModel("neighbours-11");
    const a = layoutDial({ t: pt, model, size: "wide", measure: tableMeasure });
    const b = layoutDial({ t: pt, model, size: "wide", measure: tableMeasure });
    expect(a.sweep.marks.map((mark) => [mark.x, mark.y])).toEqual(
      b.sweep.marks.map((mark) => [mark.x, mark.y])
    );
    // The DOM test (dial.dom.test.tsx) moves the selection and checks the drawn marks stay put.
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
      "sugerida pelo Jardineiro; ninguém decidiu ainda"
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
