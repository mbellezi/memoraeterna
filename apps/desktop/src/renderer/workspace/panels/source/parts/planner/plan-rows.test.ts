import { describe, expect, it } from "vitest";
import { ContentsPlanSchema, type ContentsPlanEntry } from "@app/domain";

import { planText } from "./contents-parser";
import { pdfContents } from "./contents-fixtures";
import { noChoices, planOutcome, planRows, type PlanChoices } from "./plan-rows";

const keyOf = (text: string, line: string) =>
  planRows(text, null).find((row) => row.line.raw === line)!.key;

describe("planRows: Editar plano carries the saved rows verbatim (C3)", () => {
  // The verifier's stored plan: numbers the parser would read otherwise, a letter, a page "s/n".
  const saved: ContentsPlanEntry[] = [
    { number: "1", title: "Fahrenheit 451" },
    { number: "2", title: "1984" },
    { number: "A", title: "Apêndice" },
    { number: "3", title: "Os 300", pages: { start: "29" } },
    { title: "300 de Esparta" },
    { number: "1.2", title: "Sub" },
    { number: "4", title: "Fim", pages: { start: "s/n" } },
    { number: "5", title: "E então..." }
  ];

  it("opened and saved unchanged, writes the stored plan byte for byte", () => {
    const rows = planRows(planText(saved), saved);
    expect(rows.every((row) => row.stored !== null && !row.doubtful)).toBe(true);
    const outcome = planOutcome(rows, noChoices);
    expect(outcome.problem).toBeNull();
    expect(JSON.stringify(outcome.entries)).toBe(JSON.stringify(saved));
    expect(outcome.leftOut).toEqual([]);
  });

  it("a line the person edits is read again; the others stay as saved", () => {
    const lines = planText(saved).split("\n");
    lines[1] = "2. Mil novecentos e oitenta e quatro";
    const outcome = planOutcome(planRows(lines.join("\n"), saved), noChoices);
    expect(outcome.entries[1]).toEqual({ number: "2", title: "Mil novecentos e oitenta e quatro" });
    expect(outcome.entries.filter((_, index) => index !== 1)).toEqual(
      saved.filter((_, index) => index !== 1)
    );
  });

  it("an edited saved line the parser doubts stays in the plan, with its number (T242 K3)", () => {
    const lines = planText(saved).split("\n");
    // A typo fixed in three rows the parser would doubt: a letter, an unnumbered row, a level.
    lines[2] = lines[2]!.replace("Apêndice", "Apêndices");
    lines[4] = lines[4]!.replace("Esparta", "Esparta!");
    lines[5] = lines[5]!.replace("Sub", "Subseção");
    const rows = planRows(lines.join("\n"), saved);
    expect(rows.filter((row) => row.doubtful).map((row) => row.was)).toEqual([
      saved[2],
      saved[4],
      saved[5]
    ]);
    const outcome = planOutcome(rows, noChoices);
    expect(outcome.problem).toBeNull();
    expect(outcome.untouched).toBe(0);
    expect(outcome.leftOut).toEqual([]);
    expect(outcome.entries[2]).toEqual({ number: "A", title: "Apêndices" });
    expect(outcome.entries[4]).toEqual({ title: "300 de Esparta!" });
    expect(outcome.entries[5]).toEqual({ number: "1.2", title: "Subseção" });
    // The person may still leave it out.
    const out = planOutcome(rows, {
      choices: { [rows[2]!.key]: { kind: "out" } },
      fixes: {}
    });
    expect(out.leftOut).toEqual(["A. Apêndices"]);
  });

  it("only a new line starts left out; a line added beside an edit pairs by likeness (K3)", () => {
    const lines = planText(saved).split("\n");
    lines.splice(3, 0, "Prefácio da edição");
    lines[2] = lines[2]!.replace("Apêndice", "Apêndices");
    const rows = planRows(lines.join("\n"), saved);
    const added = rows.find((row) => row.line.raw === "Prefácio da edição")!;
    expect(added.was).toBeNull();
    expect(rows.find((row) => row.line.raw.includes("Apêndices"))!.was).toEqual(saved[2]);
    const outcome = planOutcome(rows, noChoices);
    expect(outcome.untouched).toBe(1);
    expect(outcome.leftOut).toEqual(["Prefácio da edição"]);
  });

  it("pairs a changed line only with a row it reads like, the best first; a new line inherits nothing (L3)", () => {
    const outcome = (stored: ContentsPlanEntry[], lines: string[]) => {
      const rows = planRows(lines.join("\n"), stored);
      return { rows, outcome: planOutcome(rows, noChoices) };
    };
    // A numbered row deleted and a new doubtful line in its place: the new line is not chapter 2.
    const deleted = outcome(
      [
        { number: "1", title: "A" },
        { number: "2", title: "Bê", pages: { start: "9" } },
        { number: "3", title: "C" }
      ],
      ["1. A", "Notas do tradutor", "3. C"]
    );
    expect(deleted.rows[1]!.was).toBeNull();
    expect(deleted.outcome.leftOut).toEqual(["Notas do tradutor"]);
    expect(deleted.outcome.entries.map((entry) => entry.number)).toEqual(["1", "3"]);
    // A new line that reads a little like a row, before the row's real edit: the edit wins.
    const intro = outcome(
      [{ title: "Introdução" }, { number: "1", title: "O começo" }],
      ["Introdução à segunda edição", "Introdução.", "1. O começo"]
    );
    expect(intro.rows.map((row) => row.was?.title ?? null)).toEqual([null, "Introdução", null]);
    expect(intro.outcome.leftOut).toEqual(["Introdução à segunda edição"]);
    // A row replaced by an unrelated line: nothing inherited.
    const replaced = outcome(
      [{ title: "Introdução" }, { number: "1", title: "O começo" }],
      ["Agradecimentos", "1. O começo"]
    );
    expect(replaced.rows[0]!.was).toBeNull();
    // Two rows edited and swapped: each pairs with its own.
    const swapped = outcome(
      [{ title: "Prefácio" }, { number: "1", title: "X" }, { title: "Posfácio" }],
      ["Posfácio.", "1. X", "Prefácio."]
    );
    expect(swapped.rows.map((row) => row.was?.title ?? null)).toEqual([
      "Posfácio",
      null,
      "Prefácio"
    ]);
  });

  it("two saved rows on the same line are two rows, each carried once", () => {
    const twice: ContentsPlanEntry[] = [
      { title: "Interlúdio" },
      { number: "1", title: "Um" },
      { title: "Interlúdio" }
    ];
    expect(planOutcome(planRows(planText(twice), twice), noChoices).entries).toEqual(twice);
  });
});

describe("planOutcome: what the preview saves", () => {
  it("leaves a doubtful line out unless kept, with a number or without", () => {
    const rows = planRows(pdfContents, null);
    const plain = planOutcome(rows, noChoices);
    expect(plain.problem).toBeNull();
    expect(plain.untouched).toBe(2);
    // Named by their titles, as the saved notice quotes them (G2).
    expect(plain.leftOut).toEqual(["Prefácio — Antonio Candido", "Notas"]);
    expect(plain.entries.map((entry) => entry.number)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(ContentsPlanSchema.safeParse(plain.entries).success).toBe(true);

    const choices: PlanChoices = {
      choices: {
        [keyOf(pdfContents, "Prefácio — Antonio Candido .......... 9")]: {
          kind: "keep",
          number: ""
        },
        [keyOf(pdfContents, "Notas .......... 187")]: { kind: "keep", number: "8" }
      },
      fixes: {}
    };
    const kept = planOutcome(rows, choices);
    expect(kept.untouched).toBe(0);
    expect(kept.unnumbered).toBe(1);
    expect(kept.entries[0]).toEqual({ title: "Prefácio — Antonio Candido", pages: { start: "9" } });
    expect(kept.entries.at(-1)).toEqual({ number: "8", title: "Notas", pages: { start: "187" } });
  });

  it("keeps the choices of the lines a text edit left alone (keyed by text and occurrence)", () => {
    const key = keyOf(pdfContents, "Notas .......... 187");
    const choices: PlanChoices = { choices: { [key]: { kind: "keep", number: "" } }, fixes: {} };
    const edited = `${pdfContents.replace("3. Herança rural", "3. Herança rural (revista)")}`;
    expect(planOutcome(planRows(edited, null), choices).entries.at(-1)).toEqual({
      title: "Notas",
      pages: { start: "187" }
    });
  });

  it("corrects any row in place: number, title and pages (C8)", () => {
    const text = "1. Fahrenheit\n2. Apollo";
    const choices: PlanChoices = {
      choices: {},
      fixes: {
        [keyOf(text, "1. Fahrenheit")]: { number: "1", title: "Fahrenheit 451", pages: "9-20" }
      }
    };
    expect(planOutcome(planRows(text, null), choices).entries[0]).toEqual({
      number: "1",
      title: "Fahrenheit 451",
      pages: { start: "9", end: "20" }
    });
    const bad: PlanChoices = {
      choices: {},
      fixes: { [keyOf(text, "1. Fahrenheit")]: { number: "1", title: "Fahrenheit", pages: "nove" } }
    };
    expect(planOutcome(planRows(text, null), bad).problem).toEqual({
      kind: "invalid",
      title: "Fahrenheit",
      field: "pages"
    });
  });

  it("stops on two rows with one number, naming it, and on an empty plan", () => {
    const rows = planRows(pdfContents, null);
    const choices: PlanChoices = {
      choices: { [keyOf(pdfContents, "Notas .......... 187")]: { kind: "keep", number: "3" } },
      fixes: {}
    };
    expect(planOutcome(rows, choices).problem).toEqual({ kind: "sharedNumber", number: "3" });
    // "III" and "iii" are one number; "III" and "3" are two sequences (T242 K5).
    expect(planOutcome(planRows("III. Um\niii. Dois", null), noChoices).problem).toEqual({
      kind: "sharedNumber",
      number: "iii"
    });
    expect(planOutcome(planRows("3. Um\nIII. Dois", null), noChoices).problem).toBeNull();
    expect(planOutcome(planRows("Sumário\nNotas .... 3", null), noChoices).problem).toEqual({
      kind: "empty"
    });
  });

  it("stops past the plan's 500 rows, with the count", () => {
    const text = Array.from({ length: 501 }, (_, index) => `${index + 1}. Capítulo`).join("\n");
    expect(planOutcome(planRows(text, null), noChoices).problem).toEqual({
      kind: "tooMany",
      count: 501
    });
  });

  it("a kept title over 1,000 characters is cut to 1,000, as its row said", () => {
    const text = `1. ${"x".repeat(1200)}`;
    const choices: PlanChoices = {
      choices: { [keyOf(text, text)]: { kind: "keep", number: "1" } },
      fixes: {}
    };
    expect(planOutcome(planRows(text, null), choices).entries[0]?.title).toHaveLength(1000);
  });
});
