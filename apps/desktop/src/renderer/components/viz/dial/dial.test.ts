import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";
import type {
  ObjectNeighborhood,
  ObjectNeighborhoodEdge,
  ObjectNeighborhoodNode
} from "@app/domain";

import { tableMeasure } from "../font-metrics";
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
  directionFromFocus,
  kicker,
  metaLine,
  openingSelection,
  relationPhrase,
  sectorHeader,
  sectors,
  standfirst,
  truncationNote
} from "./dial-model";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const focus = id(1);

const node = (n: number, depth: 0 | 1 = 1): ObjectNeighborhoodNode => ({
  id: id(n),
  kind: "note",
  title: `Nota ${n}`,
  ideaStatement: `Nota ${n}`,
  language: "pt-BR",
  depth,
  place: null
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
  neighbourTotal = edges.length
): ObjectNeighborhood => ({
  focus,
  depth: 1,
  nodes: [node(1, 0), ...edges.map((each) => node(Number(each.hi.slice(-12))))],
  edges,
  neighbourTotal,
  truncated: neighbourTotal > edges.length
});

const setModel = (name: DialSetName, language: "pt-BR" | "en" = "pt-BR") =>
  buildDialModel(dialNeighbourhood(dialSet(name, language)));

describe("the dial's model", () => {
  it("reads each edge's direction from the focus: in, out, or none when it was not given", () => {
    // lo_to_hi: the focus (lo) is the subject, so the focus points at the neighbour.
    expect(directionFromFocus(edge(2), focus)).toBe("out");
    expect(directionFromFocus(edge(2, { direction: "hi_to_lo" }), focus)).toBe("in");
    expect(directionFromFocus(edge(2, { direction: "symmetric" }), focus)).toBe("none");
    expect(directionFromFocus(edge(2, { direction: "unknown" }), focus)).toBe("none");
  });

  it("says the kind words in the edge's direction, and never a direction for related or contradicts", () => {
    expect(relationPhrase(pt, "supports", "in")).not.toBe(relationPhrase(pt, "supports", "out"));
    expect(relationPhrase(pt, "supports", "none")).not.toBe(relationPhrase(pt, "supports", "in"));
    expect(relationPhrase(en, "related", "in")).toBe(relationPhrase(en, "related", "out"));
    const model = buildDialModel(
      answer([
        edge(2, { type: "contradicts", direction: "lo_to_hi" }),
        edge(3, { type: "related", direction: "hi_to_lo" })
      ])
    );
    expect(model.neighbours.map((each) => each.direction)).toEqual(["none", "none"]);
  });

  it("names a sector by its direction when its edges agree, else by its kind and count", () => {
    const out = [{ direction: "out" as const }, { direction: "out" as const }];
    const mixed = [{ direction: "out" as const }, { direction: "in" as const }];
    expect(sectorHeader(en, "supports", out)).toBe("supported by this note · 2");
    expect(sectorHeader(en, "supports", mixed)).toMatch(/· 2$/u);
    expect(sectorHeader(en, "supports", mixed)).not.toBe(sectorHeader(en, "supports", out));
    // An unknown direction does not split a directed header.
    expect(sectorHeader(en, "supports", [...out, { direction: "none" as const }])).toBe(
      "supported by this note · 3"
    );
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

  it("orders the sectors clockwise by kind, alta first inside each", () => {
    const model = setModel("neighbours-40");
    const kinds = sectors(model).map((sector) => sector.kind);
    expect(kinds).toEqual([...new Set(model.neighbours.map((each) => each.kind))]);
    expect(new Set(kinds).size).toBe(kinds.length);
  });

  it("says how many related notes are not drawn: 41 related, 40 drawn", () => {
    const edges = Array.from({ length: 40 }, (_, index) => edge(index + 2));
    const model = buildDialModel(answer(edges, 41));
    expect(model.total).toBe(41);
    expect(truncationNote(en, model)).toContain("40");
    expect(truncationNote(en, model)).toContain("41");
    expect(truncationNote(en, buildDialModel(answer(edges)))).toBe("");
  });

  it("writes the standfirst for none, one and many, and counts no connection in both clauses", () => {
    expect(standfirst(en, buildDialModel(answer([])))).toBe("No support or contradiction decided.");
    expect(standfirst(en, buildDialModel(answer([edge(2, { direction: "hi_to_lo" })])))).toBe(
      "Supported by 1 note."
    );
    const many = buildDialModel(
      answer([
        edge(2, { direction: "hi_to_lo" }),
        edge(3, { direction: "hi_to_lo" }),
        edge(4, { direction: "hi_to_lo", state: "suggested" })
      ])
    );
    const text = standfirst(en, many);
    expect(text.startsWith("Supported by 2 notes; 1 suggestion awaits a decision")).toBe(true);
    expect(standfirst(pt, many)).toContain("2 notas");
  });

  it("puts 'sugerida' first in a suggestion's meta line, and no 'sem direção dada' on one", () => {
    const model = buildDialModel(
      answer([
        edge(2, { direction: "unknown", state: "suggested" }),
        edge(3, { direction: "unknown" })
      ])
    );
    const [suggested, decided] = [
      model.neighbours.find((each) => each.suggested)!,
      model.neighbours.find((each) => !each.suggested)!
    ];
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

  it("writes the kicker with the connections counted", () => {
    // The count and its noun are held together by a no-break space.
    expect(kicker(pt, setModel("neighbours-11"))).toBe(
      "Grafo · nota em Medida de savings · 11\u00a0conexões"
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
          const selectedId = openingSelection(model);
          const first = layoutDial({ t, model, size, measure: tableMeasure, selectedId });
          const second = layoutDial({ t, model, size, measure: tableMeasure, selectedId });
          expect(first.defects).toEqual([]);
          expect(JSON.stringify(second)).toBe(JSON.stringify(first));
          // The keyboard's order is the sweep's, one stop per neighbour.
          expect([...first.order].sort()).toEqual(model.neighbours.map((each) => each.id).sort());
          // Every label starts inside the figure and is inside the drawn extent (the viewBox).
          for (const label of first.sweep.labels) {
            expect(label.box.x0).toBeGreaterThanOrEqual(first.view.x0);
            expect(label.box.x1).toBeLessThanOrEqual(first.view.x1);
            expect(label.box.y0).toBeGreaterThanOrEqual(first.view.y0);
            expect(label.box.y1).toBeLessThanOrEqual(first.view.y1);
          }
        });

  it("keeps leaders 12 px apart at their label ends at 11 and 6 px at 40", () => {
    const at = (name: DialSetName) =>
      layoutDial({
        t: pt,
        model: setModel(name),
        size: "wide",
        measure: tableMeasure,
        selectedId: null
      }).sweep.stats.leaderGapMin;
    expect(at("neighbours-11")).toBeGreaterThanOrEqual(12);
    expect(at("neighbours-40")).toBeGreaterThanOrEqual(6);
  });

  it("does not move a label when a neighbour is selected", () => {
    const model = setModel("neighbours-11");
    const boxes = (selectedId: string | null) =>
      layoutDial({
        t: pt,
        model,
        size: "wide",
        measure: tableMeasure,
        selectedId
      }).sweep.labels.map((label) => label.box);
    expect(boxes(model.neighbours[3]!.id)).toEqual(boxes(null));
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
    expect(forty.marks.every((mark) => !mark.item.suggested || mark.item.band === "high")).toBe(
      true
    );
    expect(eleven.defects).toEqual([]);
    expect(forty.defects).toEqual([]);
  });
});
