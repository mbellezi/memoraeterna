import { describe, expect, it } from "vitest";

import {
  couldRead,
  ellipsis,
  fitAmong,
  fitBesideCount,
  fitDistinct,
  fitEnd,
  fitLabel,
  fitLines,
  fitLinesBesideCount,
  fitUrl,
  isFunctionWord,
  type Measure
} from "./label-fit";

/** One px per character: the rules do not depend on the font, only on the widths. */
const chars: Measure = (text) => [...text].length;

const titles = [
  "Microbiologia dos alimentos, cap. 3",
  "Temperatura controla a acidez final",
  "Bactérias láticas toleram meio ácido",
  "Fermentação lática alcoólica",
  "O ácido lático inibe patógenos ao baixar o pH",
  "Conservação por barreiras múltiplas",
  "Imunologia",
  "Teoria musical e harmonia funcional no século XIX"
];

describe("fitting a label into a width", () => {
  it("keeps a label that fits, and one in a row that is not laid out yet", () => {
    expect(fitLabel("Imunologia", chars, 10)).toEqual({ text: "Imunologia", cut: false });
    expect(fitLabel(titles[1]!, chars, 0)).toEqual({ text: titles[1], cut: false });
    expect(fitLabel("  two   words ", chars, 40)).toEqual({ text: "two words", cut: false });
  });

  it("keeps whole head words, an ellipsis and whole tail words", () => {
    expect(fitLabel("Temperatura controla a acidez final", chars, 17).text).toBe(
      `Temperatura${ellipsis}final`
    );
    expect(fitLabel("Bactérias láticas toleram meio ácido", chars, 17).text).toBe(
      `Bactérias${ellipsis}ácido`
    );
  });

  it("takes the word before a tail word too short to tell labels apart", () => {
    expect(fitLabel("Microbiologia dos alimentos, cap. 3", chars, 20).text).toBe(
      `Microbiologia${ellipsis}cap. 3`
    );
  });

  it("gives a leading ellipsis to the tail words when no head word fits", () => {
    expect(fitLabel("Fermentação lática alcoólica", chars, 12).text).toBe(`${ellipsis}alcoólica`);
  });

  it("keeps the start, whole words and an ellipsis, when the tail would be a lone thin word", () => {
    const title = "History of science and of the scientific method from the Renaissance on";
    // The two tail words fit with a leading ellipsis; the thin "on" is never left alone.
    expect(fitLabel(title, chars, 15).text).toBe(`${ellipsis}Renaissance on`);
    expect(fitLabel(title, chars, 10).text).toBe(`History${ellipsis}`);
    expect(fitLabel(title, chars, 22).text).toBe(`History${ellipsis}Renaissance on`);
  });

  it("leaves the end to the caller's tail ellipsis only when not even a whole word fits", () => {
    expect(fitLabel("Fermentação lática alcoólica", chars, 5)).toEqual({
      text: "Fermentação lática alcoólica",
      cut: true
    });
    expect(fitLabel("Anticonstitucionalissimamente", chars, 8)).toEqual({
      text: "Anticonstitucionalissimamente",
      cut: true
    });
  });

  it("never cuts inside a word while a whole-word form fits", () => {
    for (const title of titles)
      for (let width = 1; width <= 60; width += 1) {
        const { text, cut } = fitLabel(title, chars, width);
        if (!cut) {
          expect(text, `${title} @${width}`).toBe(title);
          continue;
        }
        const original = new Set(title.split(/\s+/u));
        const shown = text
          .split(ellipsis)
          .flatMap((part) => part.split(/\s+/u))
          .filter(Boolean);
        const shortest = `${title.split(/\s+/u)[0]}${ellipsis}`;
        // A cut label is made of whole words of the title, unless even its last word does not fit.
        if (width >= chars(shortest))
          for (const word of shown)
            expect(original.has(word), `${title} @${width}: ${word}`).toBe(true);
        expect(chars(text) <= width || width < chars(shortest), `${title} @${width}`).toBe(true);
      }
  });
});

describe("wrapping a label that must show its name", () => {
  it("fits in the lines it has and says nothing was left out", () => {
    expect(fitLines("O ácido lático inibe patógenos", chars, 16, 2)).toEqual({
      lines: ["O ácido lático", "inibe patógenos"],
      cut: false
    });
  });

  it("ends the last line after its last whole word, with an ellipsis", () => {
    const { lines, cut } = fitLines(
      "O ácido lático inibe patógenos ao baixar o pH do alimento fermentado",
      chars,
      16,
      2
    );
    expect(cut).toBe(true);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(new RegExp(`${ellipsis}$`, "u"));
    for (const line of lines) expect(chars(line)).toBeLessThanOrEqual(16);
    const original = new Set(
      "O ácido lático inibe patógenos ao baixar o pH do alimento fermentado".split(" ")
    );
    for (const word of lines.join(" ").replace(ellipsis, "").split(" ").filter(Boolean))
      expect(original.has(word), word).toBe(true);
  });

  it("never lets the ellipsis push the last word past the edge (no 'experime…')", () => {
    // "experimental…" is one character wider than the line: the label ends after "Replicação".
    const { lines, cut } = fitLines("Replicação experimental do esquecimento", chars, 12, 2);
    expect(cut).toBe(true);
    expect(lines).toEqual([`Replicação${ellipsis}`]);
    // From the width of the first word and the ellipsis: below it the caller's CSS cuts, the last resort.
    for (let width = 11; width <= 40; width += 1)
      for (const line of fitLines("Replicação experimental do esquecimento", chars, width, 2).lines)
        expect(chars(line), `@${width}: ${line}`).toBeLessThanOrEqual(width);
  });

  it("keeps a word longer than a line whole, on its own line", () => {
    const { lines } = fitLines("Anticonstitucionalissimamente rápido", chars, 10, 2);
    expect(lines[0]).toBe("Anticonstitucionalissimamente");
  });
});

/** The six areas of the test library: three end in "do esquecimento" (gate U2, 11-17). */
const areas = [
  "Modelagem matemática do esquecimento",
  "Método da economia na memória",
  "Dinâmica temporal e serial do esquecimento",
  "Procedimentos de aprendizagem e reprodução",
  "Desenho experimental da retenção",
  "Replicação experimental do esquecimento"
];
/** About the 13 px interface font: 7 px a character. */
const px: Measure = (text) => [...text].length * 7;

describe("siblings that end alike", () => {
  it("are never drawn the same: the head tells them apart when the tail cannot", () => {
    // Before the guard, three rows read "…esquecimento" at this width.
    expect(
      areas.filter((title) => fitLabel(title, px, 100).text.endsWith("…esquecimento"))
    ).toHaveLength(3);
    expect(new Set(areas.map((title) => fitLabel(title, px, 100).text)).size).toBeLessThan(6);
    for (let width = 60; width <= 280; width += 4) {
      const drawn = areas.map((title) => fitDistinct(title, areas, px, width).text);
      expect(new Set(drawn).size, `@${width}: ${drawn.join(" | ")}`).toBe(areas.length);
    }
    expect(fitDistinct(areas[0]!, areas, px, 100).text).toBe(`Modelagem${ellipsis}`);
  });

  it("leave a label that does not collide as the plain fit has it", () => {
    expect(fitDistinct(areas[1]!, areas, px, 130)).toEqual(
      fitLabel(areas[1]!, px, 130, { contentHead: true })
    );
    expect(fitDistinct("Imunologia", areas, px, 200)).toEqual({ text: "Imunologia", cut: false });
  });

  it("wrap on two lines in the navigator's widths, so no two topics read alike", () => {
    // The name's room in a row of the 224 px (compact) and 272 px navigators.
    for (const width of [140, 188]) {
      const drawn = areas.map((title) => fitLines(title, px, width, 2));
      expect(new Set(drawn.map((label) => label.lines.join(" "))).size, `@${width}`).toBe(6);
      for (const line of drawn.flatMap((label) => label.lines))
        expect(px(line), `@${width}: ${line}`).toBeLessThanOrEqual(width);
    }
    // In the wide navigator every one of them shows whole.
    expect(areas.every((title) => !fitLines(title, px, 188, 2).cut)).toBe(true);
  });

  it("drop a count before a word of a wrapped name is left out", () => {
    const title = "Procedimentos de aprendizagem e reprodução";
    expect(fitLines(title, px, 140, 2).cut).toBe(true);
    expect(fitLinesBesideCount(title, px, 140, 2, 0).countDropped).toBe(false);
    const beside = fitLinesBesideCount(title, px, 160, 2, 28);
    expect(beside.cut).toBe(false);
    expect(beside.countDropped).toBe(true);
    expect(fitLinesBesideCount("Imunologia", px, 140, 2, 28)).toEqual({
      lines: ["Imunologia"],
      cut: false,
      countDropped: false
    });
  });
});

/**
 * The leaves of "Replicação experimental do esquecimento" in the live test library (gate U2's second
 * reading, 11-17), in the tree's order: four of them start "Replicação d…" and seven end on
 * "Ebbinghaus".
 */
const leaves = [
  "Replication and Analysis of Ebbinghaus' Forgetting Curve",
  "Replicação da curva do esquecimento de Ebbinghaus",
  "Replicação da curva clássica do esquecimento de Ebbinghaus",
  "Objetivo da replicação do experimento de Ebbinghaus",
  "Replicação da curva do esquecimento",
  "A medida de 24 horas foi replicada",
  "Objetivo e duração da replicação",
  "Robustez da curva clássica do esquecimento",
  "Diferenças metodológicas em replicações anteriores",
  "Limitação da generalização do estudo de Ebbinghaus",
  "As curvas clássicas mostram um possível impulso após um ou dois dias",
  "Variação do horário das sessões",
  "Diferenças nos cronogramas experimentais",
  "Padrões metodológicos de Ebbinghaus",
  "Correção dos intervalos atribuídos a Ebbinghaus",
  "O tamanho do aumento varia entre indivíduos",
  "Replicação do estudo de Ebbinghaus sobre o esquecimento",
  "Número de replicações por intervalo",
  "Função das replicações de estudos clássicos"
];
/** About the 13 px interface font as the live captures draw it: 6.5 px a character. */
const live: Measure = (text) => [...text].length * 6.5;
/** A leaf name's room at 960 px (the compact navigator) and at 1440 px. */
const leafWidths = [136, 192];

describe("leaves under the open object's topic", () => {
  it("cannot be told apart on one line at 960, so a leaf takes a second line", () => {
    // The window of screen 13 (the source open, its two neighbours): no one-line form of either
    // "Replicação da curva…" title holds the words that differ, so one line draws them alike.
    const window = leaves.slice(0, 3);
    const one = window.slice(1).map((title) => fitDistinct(title, window, live, 136).text);
    expect(one[0]).toBe(one[1]);
    const two = window.slice(1).map((title) => fitAmong(title, window, live, 136, 2).lines);
    expect(two[0]).not.toEqual(two[1]);
  });

  it("never draw two siblings alike, in the window or in the whole list", () => {
    for (const width of leafWidths)
      for (const group of [leaves.slice(0, 3), leaves.slice(1, 4), leaves]) {
        const drawn = group.map((title) => fitAmong(title, group, live, width, 2));
        const texts = drawn.map((label) => label.lines.join(" "));
        expect(new Set(texts).size, `@${width}: ${texts.join(" | ")}`).toBe(group.length);
        drawn.forEach((label, index) => {
          for (const line of label.lines)
            expect(live(line), `@${width}: ${line}`).toBeLessThanOrEqual(width);
          // Each drawn form could stand for its own title only.
          const joined = label.lines.reduce(
            (text, line) =>
              text === "" ? line : line.startsWith(ellipsis) ? text + line : `${text} ${line}`,
            ""
          );
          const readAs = group.filter((title) => couldRead(joined, title));
          expect(readAs, `@${width}: ${joined}`).toEqual([group[index]]);
        });
      }
  });

  it("keep one line when it tells the leaf apart, and keep the distinguishing end on a second", () => {
    const window = leaves.slice(0, 3);
    // "Replicação da curva…" fits both; the second line keeps the words that differ.
    expect(fitAmong(leaves[2]!, window, live, 136, 2).lines).toEqual([
      "Replicação da curva",
      `clássica${ellipsis}Ebbinghaus`
    ]);
    expect(fitAmong(leaves[1]!, window, live, 136, 2).lines).toEqual([
      "Replicação da curva",
      // Not "do…Ebbinghaus": a head never ends on a function word (gate U2, 11-18); the words
      // that tell it from "clássica…" are kept instead.
      `do esquecimento${ellipsis}`
    ]);
    // A leaf no sibling could be read as keeps the plain one-line fit when its head keeps two
    // content words or more; with one, it takes its second line instead (gate U2, 11-20).
    const strong = "As curvas clássicas do esquecimento ao longo de trinta e um dias";
    const plain = fitLabel(strong, live, 192, { contentHead: true }).text;
    expect(plain.startsWith(`As curvas clássicas${ellipsis}`)).toBe(true);
    expect(fitAmong(strong, [strong], live, 192, 2)).toEqual({ lines: [plain], cut: true });
    expect(fitAmong(leaves[17]!, leaves, live, 192, 2)).toEqual({
      lines: ["Número de replicações por", "intervalo"],
      cut: false
    });
  });

  it("take the second line rather than a one-word head (gate U2, sixth reading)", () => {
    // 'Questões…estudo' and 'Sono…esquecimento' read as riddles in a window with room to spare.
    const two = (title: string, width: number) => fitAmong(title, [title], live, width, 2).lines;
    expect(two("Questões analíticas previstas no estudo", 150)).toEqual([
      "Questões analíticas",
      "previstas no estudo"
    ]);
    expect(two("Sono e irregularidade na curva do esquecimento", 170)).toEqual([
      "Sono e irregularidade na",
      "curva do esquecimento"
    ]);
  });

  it("fill the room left beside the head with tail words", () => {
    // 'Número de…intervalo' left about 60 px empty at 1440 (screen 10).
    expect(fitLabel("Número de replicações por intervalo", live, 192).text).toBe(
      `Número de${ellipsis}por intervalo`
    );
  });

  it("never end their head on a function word, and give its room to tail words (gate U2, 11-18)", () => {
    // 'Número de…intervalo', 'Função das…clássicos' and 'Replication and…Curve' read as fragments.
    const one = (title: string, width: number) => fitAmong(title, [title], live, width, 2).lines;
    // On one line (a leaf's head that keeps a single content word now takes its second line, gate
    // U2 11-20, so these read on one line only where the row has no second).
    const once = (title: string, width: number) => fitDistinct(title, [title], live, width).text;
    expect(once("Replication and Analysis of Ebbinghaus' Forgetting Curve", 192)).toBe(
      `Replication${ellipsis}Forgetting Curve`
    );
    expect(once("Número de replicações por intervalo", 192)).toBe(`Número${ellipsis}por intervalo`);
    expect(once("Função das replicações de estudos clássicos", 192)).toBe(
      `Função${ellipsis}estudos clássicos`
    );
    expect(one("Replication and Analysis of Ebbinghaus' Forgetting Curve", 192)).toEqual([
      "Replication and Analysis of",
      "Ebbinghaus' Forgetting Curve"
    ]);
    for (const width of leafWidths)
      for (const group of [leaves.slice(0, 3), leaves.slice(1, 4), leaves])
        for (const title of group)
          for (const line of fitAmong(title, group, live, width, 2).lines) {
            const head = line.split(ellipsis)[0]!.trim().split(" ").at(-1) ?? "";
            if (line.includes(ellipsis) && head !== "")
              expect(isFunctionWord(head), `@${width}: ${line}`).toBe(false);
          }
  });
});

describe("a topic that does not fit in its two lines", () => {
  it("keeps its end on the second line: 'aprendizagem…reprodução', not 'aprendizagem e…'", () => {
    const title = "Procedimentos de aprendizagem e reprodução";
    expect(fitLines(title, live, 150, 2).lines).toEqual([
      "Procedimentos de",
      `aprendizagem e${ellipsis}`
    ]);
    expect(fitLines(title, live, 150, 2, true)).toEqual({
      lines: ["Procedimentos de", `aprendizagem${ellipsis}reprodução`],
      cut: true
    });
    // A name that fits is left as it is.
    expect(fitLines(title, live, 200, 2, true)).toEqual(fitLines(title, live, 200, 2));
    // No second line starts on "…" (the pinned area of the Explore screen at 960 read "Modelagem /
    // …esquecimento"): where no head word fits beside the end, the first line ends on "…" after
    // its head words and the second keeps the end (gate U2, 11-17: "Procedimentos de /
    // aprendizagem e…" lost the word that tells it apart at 960).
    const narrow = fitLines(title, live, 140, 2, true);
    // The head does not end on a word of two letters either (review of U2H-WORK: "de…").
    expect(narrow).toEqual({ lines: [`Procedimentos${ellipsis}`, "reprodução"], cut: true });
    expect(fitLines("Modelagem matemática do esquecimento", live, 120, 2, true).lines).toEqual([
      `Modelagem${ellipsis}`,
      "esquecimento"
    ]);
    // Neither line starts on "…" or on a word of two letters ("e reprodução").
    for (const width of [100, 120, 140, 160]) {
      for (const line of fitLines(title, live, width, 2, true).lines) {
        expect(line.startsWith(ellipsis), `${width}: ${line}`).toBe(false);
        expect([...(line.split(" ")[0] ?? "")].length > 2, `${width}: ${line}`).toBe(true);
        if (line.endsWith(ellipsis) && line.includes(" "))
          expect([...(line.slice(0, -1).split(" ").at(-1) ?? "")].length > 2, line).toBe(true);
      }
    }
  });
});

describe("fitting a label beside its count", () => {
  const long = "History of science and of the scientific method in Europe, from the Renaissance on";

  it("drops the count before it cuts a word, so a long topic keeps its head and its tail", () => {
    // Beside the count the label would end on its tail alone ("…Renaissance on", the finding of gate U1).
    expect(fitLabel(long, chars, 15).text).toBe(`${ellipsis}Renaissance on`);
    // The count goes to hover and focus, and its room goes back to the name.
    expect(fitBesideCount(long, chars, 15, 7)).toEqual({
      text: `History${ellipsis}Renaissance on`,
      cut: true,
      countDropped: true
    });
  });

  it("keeps the count whenever the whole name fits beside it", () => {
    expect(fitBesideCount("Imunologia", chars, 10, 7)).toEqual({
      text: "Imunologia",
      cut: false,
      countDropped: false
    });
    // A row without a count has nothing to drop.
    expect(fitBesideCount(long, chars, 15, 0).countDropped).toBe(false);
  });
});

describe("one rhythm in a small window (seventh reading)", () => {
  const leaves = [
    "As curvas clássicas mostram um possível platô depois de dois dias",
    "Sono e memória",
    "O esquecimento depende do intervalo entre as repetições feitas"
  ];

  it("gives a one-line stub its two-line form when a sibling is too long for one line", () => {
    const stub = fitAmong(leaves[0]!, leaves, chars, 30, 2);
    expect(stub.lines.length).toBe(2);
    expect(stub.lines.at(-1)?.endsWith("dias")).toBe(true);
    expect(stub.lines.at(-1)?.startsWith(ellipsis)).toBe(false);
  });

  it("leaves a lone leaf and a window of more than five leaves on their one-line form", () => {
    const one = (siblings: readonly string[]) => fitAmong(leaves[0]!, siblings, chars, 30, 2).lines;
    // The rhythm needs a sibling too long for one line in a small window: without it, one line.
    const lone = one([leaves[0]!]);
    expect(lone).toHaveLength(1);
    const crowd = one([...leaves, "Quatro", "Cinco", "Seis"]);
    expect(crowd).toEqual(lone);
    // And a window of short siblings has no rhythm to follow either.
    expect(one([leaves[0]!, "Sono e memória", "Imunologia"])).toEqual(lone);
    // The same leaf in a window of three with a long sibling takes its second line.
    const windowed = one(leaves);
    expect(windowed).toHaveLength(2);
    expect(windowed).not.toEqual(lone);
  });
});

describe("a title with no space in it breaks at its '-', '_' and '.' (seventh reading)", () => {
  const file = "wikibooks-en-memory-and-language";

  it("draws the title whole, with no space the title did not have", () => {
    expect(fitLabel(file, chars, 40)).toEqual({ text: file, cut: false });
    expect(fitLines(file, chars, 40, 2)).toEqual({ lines: [file], cut: false });
  });

  it("wraps at the break and ends the first line on the '-'", () => {
    expect(fitLines(file, chars, 26, 2).lines).toEqual(["wikibooks-en-memory-and-", "language"]);
    expect(fitLines("Memory_and_Language.pdf", chars, 16, 2).lines).toEqual([
      "Memory_and_",
      "Language.pdf"
    ]);
  });

  it("cuts a one-line label between whole pieces, never inside one", () => {
    const fitted = fitLabel(file, chars, 24);
    expect(fitted.cut).toBe(true);
    for (const piece of fitted.text.split(ellipsis))
      expect(piece === "" || /(^|-)[a-z]+(-|$)/u.test(piece)).toBe(true);
  });

  it("does not break a number or a sentence's period", () => {
    expect(fitLines("version 2.0 final", chars, 40, 2)).toEqual({
      lines: ["version 2.0 final"],
      cut: false
    });
    expect(fitLines("Fim. Começo do texto", chars, 12, 2).lines[0]).toBe("Fim. Começo");
  });
});

describe("hyphenated siblings tell each other apart (seventh reading, review)", () => {
  const read = (titles: readonly string[], width: number, lines = 1) =>
    titles.map((title) => fitAmong(title, titles, chars, width, lines).lines.join(" / "));

  it("never draws two hyphenated siblings the same, at one line or two", () => {
    const titles = [
      "wikibooks-en-memory-and-language-there",
      "wikibooks-en-memory-and-recall-there",
      "wikibooks-en-memory-other-things-there"
    ];
    for (const lines of [1, 2]) {
      const forms = read(titles, 20, lines);
      expect(new Set(forms).size, forms.join(" | ")).toBe(titles.length);
    }
    // What a head says is compared word by word, with its mark: a head cut after a "-" could stand
    // for every sibling that begins with the same pieces.
    expect(couldRead("wikibooks-en-…there", titles[0]!)).toBe(true);
    expect(couldRead("wikibooks-en-…there", titles[1]!)).toBe(true);
    expect(couldRead("wikibooks-en-memory-…there", titles[2]!)).toBe(true);
    expect(couldRead("wikibooks-en-memory-and-language-there", titles[1]!)).toBe(false);
  });

  it("does the same for '_' and '.' forms", () => {
    const underscored = [
      "memory_and_language_there_x",
      "memory_and_recall_there_x",
      "memory_other_things_there_x"
    ];
    const dotted = [
      "report.final.language.there.pdf",
      "report.final.recall.there.pdf",
      "report.draft.things.there.pdf"
    ];
    for (const [titles, width] of [
      [underscored, 20],
      [dotted, 24]
    ] as const) {
      const forms = read(titles, width);
      expect(new Set(forms).size, forms.join(" | ")).toBe(titles.length);
    }
  });
});

describe("a head never ends on a '.' (seventh reading, review)", () => {
  it("keeps 'Node.js' and 'J.R.R.' whole and never cuts after a dot", () => {
    const cases: Array<[string, number]> = [
      ["https://example.org/a/file.name.pdf", 16],
      ["Node.js internals", 10],
      ["J.R.R. Tolkien and the Two Towers", 10],
      ["example.com/page and more", 9]
    ];
    for (const [title, width] of cases) {
      const fitted = fitLabel(title, chars, width);
      const head = fitted.text.split(ellipsis)[0] ?? "";
      expect(head.endsWith("."), `${title} -> ${fitted.text}`).toBe(false);
      expect(fitted.text, title).not.toMatch(/\.…/u);
    }
    // A short initial is no break: "J.R.R." stays one word, "Node.js" breaks nowhere.
    expect(fitLines("J.R.R. Tolkien", chars, 7, 2).lines[0]).toBe("J.R.R.");
    expect(fitLines("Node.js internals", chars, 9, 2).lines).toEqual(["Node.js", "internals"]);
  });
});

describe("wrapped lines never end on a '.', and a URL keeps its host and its file (review)", () => {
  it("drops an abbreviation's word with the ellipsis, in a one-line and a two-line clamp", () => {
    for (const [title, width, lines] of [
      ["see e.g. many things here", 12, 1],
      ["the U.S.A. policy changed again", 10, 1],
      ["use e.g. the new approach to X", 14, 2],
      ["compare i.e. the U.S.A. policy and more", 12, 2]
    ] as const) {
      for (const options of [{}, { contentEnd: true }]) {
        const fitted = fitLines(title, chars, width, lines, false, options);
        const last = fitted.lines.at(-1) ?? "";
        expect(
          last.endsWith(`.${ellipsis}`),
          `${title} @${width}: ${fitted.lines.join(" / ")}`
        ).toBe(false);
      }
    }
  });

  it("shows a URL as its host and the end of its file name, as far as it fits", () => {
    const url = "https://example.org/a/file.name.pdf";
    expect(fitLabel(url, chars, 27).text).toBe("example.org/…/file.name.pdf");
    expect(fitLabel(url, chars, 22).text).toBe("example.org/…/name.pdf");
    expect(fitLabel(url, chars, 16).text).toBe("example.org/…");
    expect(fitLines(url, chars, 22, 2).lines).toEqual(["example.org/…/name.pdf"]);
    expect(fitLines(url, chars, 16, 2).lines).toEqual(["example.org/…"]);
    for (const width of [12, 14, 17, 20, 24, 30]) {
      for (const text of [
        fitLabel(url, chars, width).text,
        fitLines(url, chars, width, 2).lines.join("")
      ]) {
        expect(text, `@${width}`).not.toMatch(/^…pdf$|^https?:\/\/example\.…?$|^…/u);
      }
    }
    // A URL that fits is left alone; a sentence is no URL; nothing fits only if the host does not.
    expect(fitLabel(url, chars, 40)).toEqual({ text: url, cut: false });
    expect(fitLabel("example.com/page and more", chars, 12).text).not.toMatch(/^example\.…?$/u);
    expect(fitUrl("not a url", chars, 20)).toBeNull();
    // A cut URL never keeps its "user:secret@" part, its query string or its fragment.
    const secret = "https://user:pass@example.org/a/b/file.name.pdf?token=abc&x=1#top";
    expect(fitUrl(secret, chars, 27)).toBe("example.org/…/file.name.pdf");
    expect(fitUrl(secret, chars, 22)).toBe("example.org/…/name.pdf");
    expect(fitUrl(secret, chars, 12)).toBe("example.org");
    for (const width of [11, 12, 16, 22, 27, 40])
      expect(fitUrl(secret, chars, width) ?? "").not.toMatch(/user|pass|token|top/u);
    expect(fitUrl("https://example.org/a/?q=1", chars, 14)).toBe("example.org/…");
    expect(fitUrl(url, chars, 5)).toBeNull();
  });
});

describe("a clamped open leaf (gate U2, sixth reading)", () => {
  it("never ends its last line on a function word before the ellipsis", () => {
    // 'Limitações e / vantagens do…', 'Replicação da curva do / esquecimento de…', 'Analysis of…'.
    const clamp = (title: string, width: number) =>
      fitLines(title, chars, width, 2, false, { contentEnd: true }).lines;
    expect(clamp("Limitações e vantagens do método de economia", 13)).toEqual([
      "Limitações e",
      `vantagens${ellipsis}`
    ]);
    expect(clamp("Replicação da curva do esquecimento de Ebbinghaus", 24)).toEqual([
      "Replicação da curva do",
      `esquecimento${ellipsis}`
    ]);
    expect(clamp("Replication and Analysis of Ebbinghaus' Forgetting Curve", 16)).toEqual([
      "Replication and",
      `Analysis${ellipsis}`
    ]);
    // Without the option the clamp is as before (other lists keep their rule).
    expect(
      fitLines("Replicação da curva do esquecimento de Ebbinghaus", chars, 24, 2).lines
    ).toEqual(["Replicação da curva do", `esquecimento de${ellipsis}`]);
  });
});

describe("fitEnd: a chapter's title cut at its end, at a word boundary", () => {
  // One px per character: the widths below are the character counts.
  const chars: Measure = (text) => [...text].length;

  it("keeps a title that fits whole", () => {
    expect(fitEnd("Espaço e tempo", chars, 40)).toEqual({ text: "Espaço e tempo", cut: false });
  });

  it("uses the room it has: as many head words as fit, then the ellipsis", () => {
    const title = "Buracos negros não são tão negros";
    expect(fitEnd(title, chars, 23)).toEqual({ text: "Buracos negros não são…", cut: true });
    expect(fitEnd(title, chars, 22)).toEqual({ text: "Buracos negros não…", cut: true });
  });

  it("never ends on a function word nor on a dot before the ellipsis", () => {
    const title = "As partículas elementares e as forças da natureza";
    expect(fitEnd(title, chars, 28)).toEqual({ text: "As partículas elementares…", cut: true });
    expect(fitEnd("Node.js internals explained well", chars, 7).text).not.toMatch(/\.…$/u);
  });

  it("never draws a head…tail form", () => {
    const fitted = fitEnd("A origem e o destino do universo", chars, 24);
    expect(fitted.text).toBe("A origem e o destino…");
    expect(fitted.text.endsWith(ellipsis)).toBe(true);
  });

  it("leaves the label whole while its width is not known, and to CSS when one word does not fit", () => {
    expect(fitEnd("Conclusão final", chars, 0)).toEqual({ text: "Conclusão final", cut: false });
    expect(fitEnd("Supercalifragilístico expialidoso", chars, 5)).toEqual({
      text: "Supercalifragilístico expialidoso",
      cut: true
    });
  });
});
