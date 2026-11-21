import { describe, expect, it } from "vitest";

import { danglingWords } from "./__fixtures__/dangling-words";
import {
  round3Geometry,
  round3Groups,
  round3Neighbours11,
  round3Neighbours40,
  round3TitlesEn
} from "./__fixtures__/round3-dial";
import { tableMeasure, type MeasureText, type VizFont } from "./font-metrics";
import {
  danglingLineEnds,
  LabelBoard,
  labelClearance,
  sweepDialLabels,
  sweepStyles,
  textForms,
  textWords,
  wrapText,
  wrapTextBalanced,
  type Box,
  type LabelRequest,
  type Segment,
  type SweepStyle
} from "./label-board";

// The T200 review's cases: C1-2 / C2-01 (function words in five languages), M2, M3, M4, N3, S1,
// S2, S5 and M5 on the board.

const ui12: VizFont = { family: "ui", size: 12, weight: 400 };
const ui13: VizFont = { family: "ui", size: 13, weight: 400 };
/** About Inter's average advance at 12 px. */
const fake: MeasureText = (value) => value.length * 6.4;

/** The one-line cut of a title at the width of `prefix` + "…" (the fake measure). */
function cutAt(title: string, prefix: string, locale: string): string {
  return wrapText(title, fake(`${prefix}…`, ui12), {
    measure: fake,
    font: ui12,
    locale,
    maxLines: 1
  }).lines[0]!;
}

const lastWordOf = (line: string) =>
  line
    .replace(/…["”»“’]*$/u, "")
    .split(" ")
    .at(-1)!
    .toLowerCase();

describe("a cut never ends on a function word, in each interface language", () => {
  // locale, title, a prefix that reaches the function word, the expected cut
  const cases: readonly (readonly [string, string, string, string])[] = [
    [
      "pt-BR",
      "Reaprender o caminho de casa após uma mudança",
      "Reaprender o caminho de casa após",
      "Reaprender o caminho de casa…"
    ],
    [
      "pt-BR",
      "A economia aparece entre as tarefas motoras",
      "A economia aparece entre",
      "A economia aparece…"
    ],
    [
      "pt-BR",
      "O efeito de espaçamento é maior que o esperado",
      "O efeito de espaçamento é",
      "O efeito de espaçamento…"
    ],
    [
      "en",
      "Savings shows up to 30 days after repeated rounds",
      "Savings shows up to 30 days after",
      "Savings shows up to 30 days…"
    ],
    [
      "en",
      "Relearning is faster even without conscious recall",
      "Relearning is faster even without",
      "Relearning is faster even…"
    ],
    [
      "en",
      "FAIR data allow the 1885 curves to be reanalysed",
      "FAIR data allow the 1885 curves to be",
      "FAIR data allow the 1885 curves…"
    ],
    [
      "es",
      "La economía del reaprendizaje cae rápido tras las primeras horas",
      "La economía del reaprendizaje cae rápido tras",
      "La economía del reaprendizaje cae rápido…"
    ],
    [
      "es",
      "Las curvas de potencia ajustan mejor sobre datos antiguos",
      "Las curvas de potencia ajustan mejor sobre",
      "Las curvas de potencia ajustan mejor…"
    ],
    [
      "fr",
      "Le réapprentissage reste plus rapide même sans souvenir conscient",
      "Le réapprentissage reste plus rapide même sans",
      "Le réapprentissage reste plus rapide même…"
    ],
    [
      "fr",
      "La courbe de 1885 est confirmée après une réplication",
      "La courbe de 1885 est confirmée après",
      "La courbe de 1885 est confirmée…"
    ],
    [
      "it",
      "Il risparmio nel riapprendimento cala dopo le prime ore",
      "Il risparmio nel riapprendimento cala dopo",
      "Il risparmio nel riapprendimento cala…"
    ],
    [
      "it",
      "Le curve di potenza si adattano meglio senza ripetizioni",
      "Le curve di potenza si adattano meglio senza",
      "Le curve di potenza si adattano meglio…"
    ]
  ];
  it.each(cases)("%s: %s", (locale, title, prefix, expected) => {
    const line = cutAt(title, prefix, locale);
    expect(line).toBe(expected);
    expect(danglingWords[locale]!.has(lastWordOf(line))).toBe(false);
  });

  it("drops a dash and the function word before it (M4)", () => {
    const pt = wrapText("Notas de — revisão final do capítulo", 120, {
      measure: tableMeasure,
      font: ui13,
      locale: "pt-BR",
      maxLines: 1
    }).lines[0]!;
    const en = wrapText("Notes of — the final review chapter", 70, {
      measure: tableMeasure,
      font: ui13,
      locale: "en",
      maxLines: 1
    }).lines[0]!;
    for (const [line, locale] of [
      [pt, "pt-BR"],
      [en, "en"]
    ] as const) {
      expect(line.endsWith("…")).toBe(true);
      expect(line).not.toContain("—");
      expect(danglingWords[locale]!.has(lastWordOf(line)), line).toBe(false);
    }
  });

  it("closes a quotation a cut leaves open (N3)", () => {
    // The closing quote is part of the cut line's width.
    const line = cutAt(
      "O conto “A cartomante de Machado” volta sempre",
      "O conto “A cartomante”",
      "pt-BR"
    );
    expect(line).toBe("O conto “A cartomante…”");
    expect(line.split("“").length).toBe(line.split("”").length);
    const straight = cutAt(
      'The story "Silent memory of the town" returns',
      'The story "Silent memory',
      "en"
    );
    expect((straight.split('"').length - 1) % 2).toBe(0);
  });

  it("keeps a number with its unit and a currency sign with its number; splits at any white space (N3)", () => {
    expect(textWords("Livro de 300 px de largura")).toEqual([
      "Livro",
      "de",
      "300 px",
      "de",
      "largura"
    ]);
    expect(textWords("Custa R$ 1.500 por mês")).toEqual(["Custa", "R$ 1.500", "por", "mês"]);
    expect(textWords("Duas\tlinhas\ncoladas")).toEqual(["Duas", "linhas", "coladas"]);
    const wrapped = wrapText("Custa R$ 1.500 por mês de assinatura", fake("Custa R$", ui12), {
      measure: fake,
      font: ui12,
      locale: "pt-BR"
    });
    expect(wrapped.lines).toContain("R$ 1.500");
    expect(wrapped.lines.join(" ")).toBe("Custa R$ 1.500 por mês de assinatura");
    // A cut never leaves a number without its unit.
    expect(cutAt("Uma tela de 300 px mostra pouco", "Uma tela de 300", "pt-BR")).not.toMatch(
      /300…$/u
    );
  });

  it("gives a title one word wider than the room a form cut inside that word, when asked (S5)", () => {
    const spec = {
      text: "Pneumoultramicroscopicossilicovulcanoconiótico",
      font: ui12,
      lineHeight: 16,
      maxLines: 2,
      maxWidth: 100
    };
    expect(textForms(spec, 100, tableMeasure, "pt-BR")).toEqual([]);
    const [broken] = textForms({ ...spec, breakLongWords: true }, 100, tableMeasure, "pt-BR");
    expect(broken?.broken).toBe(true);
    expect(broken?.cut).toBe(true);
    expect(broken!.boxWidth).toBeLessThanOrEqual(100 + 0.1);
    expect(broken!.lines[0]!.runs[0]!.text.endsWith("…")).toBe(true);
    // A required label with a URL for a title is placed, never refused.
    const board = new LabelBoard({ width: 300, height: 100, measure: tableMeasure, locale: "en" });
    const placed = board.place({
      id: "centre",
      required: true,
      text: { ...spec, text: "https://example.org/a-very-long-path-without-spaces" },
      anchors: [{ x: 10, y: 10, align: "start", vertical: "top" }]
    });
    expect(placed).not.toBeNull();
    expect(placed!.text.broken).toBe(true);
    expect(board.refused).toEqual([]);
  });
});

describe("the board's review fixes", () => {
  const request = (
    id: string,
    x: number,
    y: number,
    extra: Partial<LabelRequest> = {}
  ): LabelRequest => ({
    id,
    text: { text: "Fermentação lática", font: ui12, lineHeight: 16, maxLines: 1, maxWidth: 200 },
    anchors: [{ x, y, align: "start", vertical: "top", name: "right" }],
    ...extra
  });
  const board = () =>
    new LabelBoard({ width: 600, height: 300, measure: tableMeasure, locale: "pt-BR" });

  it("never lets a held label cut into a foreign dot; a tangent hold is kept (M2)", () => {
    const probe = board().place(request("a", 10, 10))!;
    const y = (probe.box.y0 + probe.box.y1) / 2;
    for (const [distance, heldPlaced] of [
      [3.4, false],
      [4.0, true]
    ] as const) {
      const run = (previous: NonNullable<LabelRequest["previous"]> | null) => {
        const b = board();
        b.addMark("f", { x: probe.box.x1 + distance, y, r: 4 }, "f");
        return { placed: b.place(request("a", 10, 10, { previous })), audit: b.audit() };
      };
      const held = run({ anchor: "right", form: 0 });
      expect(held.placed !== null, `held at ${distance}`).toBe(heldPlaced);
      expect(held.audit).toEqual([]);
      // Without the hold the 2 px clearance applies.
      expect(run(null).placed, `fresh at ${distance}`).toBeNull();
    }
  });

  it("puts a required label clear of a zone when an anchor is clear (M3)", () => {
    const anchors = [
      { x: 310, y: 10, align: "start" as const, vertical: "top" as const, name: "over" },
      { x: 20, y: 100, align: "start" as const, vertical: "top" as const, name: "clear" }
    ];
    const b = board();
    b.addZone("controls", { x0: 300, y0: 0, x1: 400, y1: 60 });
    expect(b.place(request("subject", 0, 0, { required: true, anchors }))?.anchorName).toBe(
      "clear"
    );
    expect(b.audit()).toEqual([]);
    // With no clear anchor it is still placed, and the audit says where it harms.
    const only = board();
    only.addZone("controls", { x0: 300, y0: 0, x1: 400, y1: 60 });
    expect(
      only.place(request("subject", 0, 0, { required: true, anchors: [anchors[0]!] }))
    ).not.toBeNull();
    expect(only.audit()).toEqual(["subject overlaps zone controls"]);
  });

  it("audits a dot by its circle, as it places by it (S1)", () => {
    const clear = board();
    clear.addMark("dot", { x: 100, y: 100, r: 8 });
    clear.addLabel("lab", { x0: 107.2, y0: 107.2, x1: 200, y1: 130 });
    expect(clear.audit()).toEqual([]);
    const over = board();
    over.addMark("dot", { x: 100, y: 100, r: 8 });
    over.addLabel("lab", { x0: 105, y0: 105, x1: 200, y1: 130 });
    expect(over.audit()).toEqual(["lab overlaps mark dot"]);
  });

  it("refuses an option whose leader crosses a foreign label and registers the leader it keeps (S2)", () => {
    const b = board();
    b.addLabel("other", { x0: 150, y0: 40, x1: 250, y1: 60 });
    const target = { x: 200, y: 20, r: 4 };
    b.addMark("target", target, "far");
    const leader = (box: Box): Segment => ({
      x1: target.x,
      y1: target.y + target.r,
      x2: (box.x0 + box.x1) / 2,
      y2: box.y0
    });
    const placed = b.place(
      request("far", 0, 0, {
        anchors: [
          { x: 150, y: 120, align: "start", vertical: "top", name: "below" },
          { x: 300, y: 40, align: "start", vertical: "top", name: "right" }
        ],
        leader
      })
    );
    expect(placed?.anchorName).toBe("right");
    expect(placed?.leader).toEqual(leader(placed!.box));
    // A later label keeps off that leader.
    const lead = placed!.leader!;
    const later = request("late", (lead.x1 + lead.x2) / 2 - 20, (lead.y1 + lead.y2) / 2 - 8);
    expect(b.place(later)).toBeNull();
    expect(b.audit()).toEqual([]);
  });

  it("measures a CJK title wide enough that its box holds it beside its neighbours (M5)", () => {
    const b = board();
    const cjk = b.place(
      request("cjk", 10, 10, {
        text: { text: "会议笔记", font: ui12, lineHeight: 16, maxLines: 1, maxWidth: 200 }
      })
    )!;
    expect(cjk.text.width).toBeCloseTo(48, 6);
    expect(b.place(request("next", cjk.box.x1 + 1, 10))).toBeNull();
    expect(b.place(request("after", cjk.box.x1 + labelClearance, 10))).not.toBeNull();
    expect(b.audit()).toEqual([]);
  });
});

describe("round 3: dangling line ends and header anchors", () => {
  const sweepIn = (
    locale: "pt-BR" | "en",
    list: typeof round3Neighbours11,
    extra: Partial<SweepStyle> = {}
  ) => {
    const dense = list.length > 12;
    return sweepDialLabels({
      groups: round3Groups(
        list,
        locale === "en" ? { title: (item) => round3TitlesEn[item.title] ?? item.title } : {}
      ),
      geometry: round3Geometry(dense),
      style: { ...sweepStyles[dense ? "dense" : "full"], ...extra },
      measure: tableMeasure,
      locale
    });
  };

  it("takes another break of the same line count over a line ending on a function word (item 7)", () => {
    const options = { measure: tableMeasure, font: ui13, locale: "pt-BR", maxLines: 3 };
    const title = "Savings superestima a retenção em listas curtas";
    const width = tableMeasure("Savings superestima a retenção", ui13);
    const lines = wrapTextBalanced(title, width, options).lines;
    expect(lines).toHaveLength(2);
    expect(danglingLineEnds(lines, "pt-BR")).toBe(0);
    expect(lines.join(" ")).toBe(title);
    expect(danglingLineEnds(["Savings superestima a", "retenção"], "pt-BR")).toBe(1);
  });

  it("leaves no wrapped line on a function word in the round-3 sweeps, pt-BR and en, at 11 and 40", () => {
    for (const locale of ["pt-BR", "en"] as const)
      for (const list of [round3Neighbours11, round3Neighbours40]) {
        const layout = sweepIn(locale, list, { headerAnchor: "column" });
        expect(layout.defects).toEqual([]);
        const dangling = layout.labels
          .filter((label) => danglingLineEnds(label.lines, locale) > 0)
          .map((label) => label.lines.join(" / "));
        // One is left where every other break of three lines strands a word alone on a line; one
        // more where three even lines read as one name (T212 round 4: "rápido mesmo sem").
        expect(dangling).toEqual(
          locale === "pt-BR" && list === round3Neighbours11
            ? [
                "Reaprender é mais / rápido mesmo sem / lembrança consciente",
                "Sílabas sem sentido / controlam o / conhecimento prévio"
              ]
            : []
        );
        expect(layout.stats.oneWordLast).toBe(0);
        for (const label of layout.labels)
          expect(label.lines.filter((line) => textWords(line).length === 1)).toEqual([]);
      }
    // The fit holds: no cut at 11, the round-2 numbers at 40.
    expect(sweepIn("pt-BR", round3Neighbours11).stats.cut).toBe(0);
    expect(sweepIn("pt-BR", round3Neighbours40).stats).toMatchObject({ cut: 23, twoLine: 13 });
    expect(sweepIn("en", round3Neighbours40).stats).toMatchObject({ cut: 15, twoLine: 13 });
  });

  it("puts a header on its column's text edge with headerAnchor column, on the curve by default (item 2)", () => {
    const curve = sweepIn("pt-BR", round3Neighbours11);
    const column = sweepIn("pt-BR", round3Neighbours11, { headerAnchor: "column" });
    expect(sweepStyles.full.headerAnchor).toBeUndefined();
    let moved = 0;
    for (const header of column.headers) {
      const first = column.labels.find(
        (label) => label.groupId === header.groupId && label.side === header.side
      )!;
      expect(header.x).toBe(first.x);
      const before = curve.headers.find(
        (each) => each.groupId === header.groupId && each.side === header.side
      )!;
      if (before.x !== header.x) moved += 1;
    }
    expect(moved).toBeGreaterThan(0);
    expect(column.defects).toEqual([]);
    // Labels, marks and leaders stay: only the headers move.
    expect(column.labels).toEqual(curve.labels);
    expect(column.marks).toEqual(curve.marks);
  });
});
