import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentsPlanSchema, SourceDescriptorSchema } from "@app/domain";

import type { IngestionResult } from "../../../../../shared/ipc";
import { bookDetail, bookParts, workbenchBookId } from "../../source/source-workbench-fixtures";
import type { PartContainer } from "../composer/part-context";
import { draftStorageKey, readDraft, writeDraft } from "../composer/draft-store";
import {
  bulkRows,
  bulkTally,
  chooseNumbers,
  duplicateCheckLimit,
  duplicateOf,
  duplicateScope,
  findDuplicates,
  rowDescriptor,
  saveBulk,
  type BulkRow,
  type RowStatus
} from "./bulk-model";
import { splitByHeadings } from "./heading-split";

const now = Date.parse("2026-11-22T20:00:00.000Z");
const detail = bookDetail("pt-BR", now);
const descriptor = detail.metadata.descriptor as Record<string, unknown>;
const container: PartContainer = {
  id: workbenchBookId,
  title: detail.title,
  type: "Book",
  language: detail.language,
  updatedAt: detail.updatedAt,
  descriptor,
  plan: ContentsPlanSchema.parse(descriptor.tableOfContents)
};
// The parts as `library.parts` returns them (microsecond `updatedAt`): 1-5, 7 and 9 written.
const parts = bookParts("pt-BR", now).map((part) => ({
  id: part.id,
  title: part.title,
  number: part.number,
  firstPage: part.firstPage
}));

const pasted = [
  "Notas da leitura de ontem, antes dos capítulos.",
  "",
  "# Buracos de minhoca e viagem no tempo",
  "Gödel, 1949: uma solução em que se volta no tempo.",
  "",
  "# A unificação da física",
  "Juntar a relatividade geral e a mecânica quântica.",
  "",
  "# Conclusão",
  "Por que o universo se dá ao trabalho de existir?"
].join("\n");

function rowsOf(text: string, joinLead = false) {
  return bulkRows({
    split: splitByHeadings(text),
    joinLead,
    kind: "BookChapter",
    plan: container.plan,
    parts
  });
}

describe("bulkRows: a plan row is chosen by the row's final number (V1)", () => {
  const plan = [
    { number: "7", title: "Sete" },
    { number: "8", title: "Interlúdio", pages: { start: "80", end: "85" } },
    { number: "12", title: "Interlúdio", pages: { start: "120", end: "125" } }
  ];
  const of = (
    text: string,
    written: { id: string; title: string; number: string; firstPage: null }[] = [],
    typed?: Record<number, string>
  ) =>
    bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan,
      parts: written,
      ...(typed ? { typed } : {})
    }).map((row) => [
      row.number,
      row.numberFrom,
      row.pages?.start ?? null,
      row.clash?.kind ?? null
    ]);
  const two = "# Interlúdio\na\n\n# Interlúdio\nb";

  it("(a) two unnumbered rows of one title take its plan rows in order, never clashing", () => {
    expect(of(two)).toEqual([
      ["8", "plan", "80", null],
      ["12", "plan", "120", null]
    ]);
  });

  it("(a') a typed number re-chooses the plan row and its pages at once", () => {
    expect(of(two, [], { 1: "12" })[1]).toEqual(["12", "typed", "120", null]);
    // No plan row of that title at 9: no plan pages.
    expect(of(two, [], { 1: "9" })[1]).toEqual(["9", "typed", null, null]);
  });

  it("(b) with 8 written, the next row of that title takes 12", () => {
    const written = [{ id: "w8", title: "Interlúdio", number: "8", firstPage: null }];
    // The first pasted “Interlúdio” is the written chapter itself (a written part answers one row).
    expect(of(two, written)).toEqual([
      ["8", "written", "80", null],
      ["12", "plan", "120", null]
    ]);
  });

  it("(c) a heading's own number picks the plan row of that value", () => {
    expect(of("# 12. Interlúdio\nb")).toEqual([["12", "heading", "120", null]]);
  });
});

describe("bulkRows: a row answered “Não criar” holds no number (V2)", () => {
  it("never makes a row that will be created clash, and takes no slot", () => {
    const text = "# Capítulo 10 — X\na\n\n# Capítulo 10 — Y\nb";
    const first = rowsOf(text);
    expect(first.map((row) => row.clash?.kind ?? null)).toEqual(["row", "row"]);
    const skipped = new Set([first[0]!.key]);
    const rows = bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan: container.plan,
      parts,
      skipped
    });
    expect(rows.map((row) => row.clash)).toEqual([null, null]);
  });
});

describe("bulkRows: only the person's act on a row changes that row (N1, N2)", () => {
  const plan = [
    { number: "7", title: "Sete" },
    { number: "8", title: "Interlúdio", pages: { start: "80", end: "85" } },
    { number: "9", title: "Outro", pages: { start: "90", end: "95" } },
    { number: "12", title: "Interlúdio", pages: { start: "120", end: "125" } }
  ];
  const outro8 = { id: "w8", title: "Outro", number: "8", firstPage: null };
  type State = {
    text: string;
    written: (typeof outro8)[];
    typed?: Record<number, string>;
    skip?: number[];
  };
  // As the panel does: the app's numbers chosen once from the text, then passed on every read.
  const read = ({ text, written, typed = {}, skip = [] }: State) => {
    const base = {
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter" as const,
      plan,
      parts: written
    };
    const chosen = chooseNumbers(base);
    const keys = bulkRows({ ...base, chosen }).map((row) => row.key);
    return bulkRows({
      ...base,
      chosen,
      typed,
      skipped: new Set(skip.map((index) => keys[index]!))
    });
  };
  const show = (row: BulkRow) => [
    row.number,
    row.numberFrom,
    row.title,
    row.pages?.start ?? null,
    row.clash ? `${row.clash.kind}:${row.clash.free}` : null
  ];
  const two = "# Interlúdio\na\n\n# Interlúdio\nb";

  it("(a) typing on one row never moves the other: both clash, visibly", () => {
    expect(read({ text: two, written: [] }).map(show)).toEqual([
      ["8", "plan", "Interlúdio", "80", null],
      ["12", "plan", "Interlúdio", "120", null]
    ]);
    // The second sequence: 8 typed on the second row, the first keeps 8; the k-th clash the k-th free.
    expect(read({ text: two, written: [], typed: { 1: "8" } }).map(show)).toEqual([
      ["8", "plan", "Interlúdio", "80", "row:13"],
      ["8", "typed", "Interlúdio", "80", "row:14"]
    ]);
    // 12 typed on the first row: the second keeps 12 and its pages; both clash.
    const typed = read({ text: two, written: [], typed: { 0: "12" } });
    expect(typed.map(show)).toEqual([
      ["12", "typed", "Interlúdio", "120", "row:13"],
      ["12", "plan", "Interlúdio", "120", "row:14"]
    ]);
    expect(bulkTally(typed, {}).clashes).toHaveLength(2);
  });

  it("the verifier's case: typing 12 on A never turns B into 7", () => {
    const text = "# 8. Interlúdio\na\n\n# Interlúdio\nb";
    expect(read({ text, written: [outro8] }).map(show)).toEqual([
      ["8", "heading", "Interlúdio", "80", "written:13"],
      ["12", "plan", "Interlúdio", "120", null]
    ]);
    expect(read({ text, written: [outro8], typed: { 0: "12" } }).map(show)).toEqual([
      ["12", "typed", "Interlúdio", "120", "row:13"],
      ["12", "plan", "Interlúdio", "120", "row:14"]
    ]);
  });

  it("a skipped row keeps its number, gets it back on the flip, and clashes if it was taken meanwhile", () => {
    const text = "# A\na\n\n# B\nb\n\n# C\nc";
    expect(read({ text, written: [] }).map((row) => row.number)).toEqual(["13", "14", "15"]);
    // "Não criar" on A: B and C never shift down.
    const skipped = read({ text, written: [], skip: [0] });
    expect(skipped.map((row) => [row.number, row.clash])).toEqual([
      ["13", null],
      ["14", null],
      ["15", null]
    ]);
    // B takes 13 while A is skipped; A answered "Criar" again: both hold 13 and clash.
    expect(read({ text, written: [], skip: [0], typed: { 1: "13" } })[1]!.clash).toBeNull();
    expect(
      read({ text, written: [], typed: { 1: "13" } }).map((row) => [row.number, row.clash?.kind])
    ).toEqual([
      ["13", "row"],
      ["13", "row"],
      ["15", undefined]
    ]);
  });

  it("a third “Interlúdio” takes the first number past every plan slot, never 7 (N2)", () => {
    const text = "# Interlúdio\na\n\n# Interlúdio\nb\n\n# Interlúdio\nc\n\n# Outro\nd";
    expect(read({ text, written: [] }).map(show)).toEqual([
      ["8", "plan", "Interlúdio", "80", null],
      ["12", "plan", "Interlúdio", "120", null],
      ["13", "free", "Interlúdio", null, null],
      ["9", "plan", "Outro", "90", null]
    ]);
  });

  it("(d) with a written 8 “Outro”, “Interlúdio” takes plan row 12; a second one a free number past the plan", () => {
    expect(read({ text: "# Interlúdio\na", written: [outro8] }).map(show)).toEqual([
      ["12", "plan", "Interlúdio", "120", null]
    ]);
    expect(read({ text: two, written: [outro8] }).map(show)).toEqual([
      ["12", "plan", "Interlúdio", "120", null],
      ["13", "free", "Interlúdio", null, null]
    ]);
  });

  it("invariant: after any act, every row the act did not touch is as it was, and saves as shown", () => {
    // Seeded (mulberry32): the same sequences on every run.
    const seed = 242;
    let state = seed;
    const random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let value = Math.imul(state ^ (state >>> 15), 1 | state);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const headings = [
      "Interlúdio",
      "8. Interlúdio",
      "12. Interlúdio",
      "Outro",
      "Sete",
      "Novo A",
      "Novo B",
      "3. Três",
      "Capítulo 13 — Fim"
    ];
    const writtenPool = [
      outro8,
      { id: "w7", title: "Sete", number: "7", firstPage: null },
      { id: "w1", title: "Um", number: "1", firstPage: null }
    ];
    const typedPool = ["", "7", "8", "9", "12", "13", "14", "2", "VIII"];
    const sequences = 300;
    const acts = 8;
    const look = (row: BulkRow) => [row.number, row.title, row.fromPlan, row.pages];
    let checked = 0;
    let built = 0;
    for (let sequence = 0; sequence < sequences; sequence += 1) {
      const count = 4 + Math.floor(random() * 3);
      const text = Array.from(
        { length: count },
        (_, index) => `# ${pick(headings)}\ntexto ${sequence}-${index}`
      ).join("\n\n");
      const written = writtenPool.filter(() => random() < 0.5);
      const typed: Record<number, string> = {};
      const skip = new Set<number>();
      let before = read({ text, written, typed, skip: [...skip] });
      for (let act = 0; act < acts; act += 1) {
        const at = Math.floor(random() * count);
        const kind = random();
        // Round 9's acts too: "mudar" on a number the app chose (the field opens on it), and an
        // emptied field left (the row goes back to the app's choice).
        const chosenByApp = before[at]!.numberFrom === "free" || before[at]!.numberFrom === "plan";
        const changing = kind < 0.2 && chosenByApp;
        if (changing) typed[at] = before[at]!.number ?? "";
        else if (kind < 0.3) delete typed[at];
        else if (kind < 0.7) typed[at] = pick(typedPool);
        else if (skip.has(at)) skip.delete(at);
        else skip.add(at);
        const after = read({ text, written, typed, skip: [...skip] });
        after.forEach((row, index) => {
          // "mudar" changes nothing yet, not even on its own row: the number, title, plan row and
          // pages stay as the app chose them.
          if (index !== at || changing)
            expect(look(row), `sequence ${sequence}, act ${act}`).toEqual(look(before[index]!));
          // What the row shows is what is saved.
          const descriptor = rowDescriptor(container, written, row);
          if (descriptor.success)
            expect(descriptor.data).toMatchObject({
              title: row.title,
              chapterNumber: row.number ?? undefined,
              ...(row.pages ? { pages: row.pages } : {})
            });
          checked += 1;
          if (descriptor.success) built += 1;
        });
        before = after;
      }
    }
    expect(checked).toBeGreaterThan(sequences * acts * 4 - 1);
    // Every row's descriptor builds: the comparison above ran on each one.
    expect(built).toBe(checked);
  });
});

describe("bulkRows: what the preview shows is what is saved", () => {
  it("planned titles take the plan's numbers and pages, marked as from the plan (frame 6a)", () => {
    const rows = rowsOf(pasted);
    expect(rows.map((row) => [row.number, row.title, row.fromPlan, row.pages])).toEqual([
      ["10", "Buracos de minhoca e viagem no tempo", true, { start: "175", end: "186" }],
      ["11", "A unificação da física", true, { start: "187", end: "204" }],
      ["12", "Conclusão", true, { start: "205", end: "212" }]
    ]);
    expect(rows[0]?.text).toBe(
      "# Buracos de minhoca e viagem no tempo\nGödel, 1949: uma solução em que se volta no tempo."
    );
    expect(rows.every((row) => row.existing === null)).toBe(true);
  });

  it("the lead stays out unless joined to the first part, then it is in that part's text", () => {
    expect(rowsOf(pasted)[0]?.text.startsWith("# Buracos")).toBe(true);
    const joined = rowsOf(pasted, true)[0]!;
    expect(joined.text.startsWith("Notas da leitura de ontem")).toBe(true);
    expect(joined.text).toContain("# Buracos de minhoca");
  });

  it("a heading's own number wins; an unplanned title takes a free number past the plan (N2)", () => {
    const rows = rowsOf("# Capítulo 13 — Epílogo\nfim\n\n# Apêndice sobre buracos\ntexto");
    expect(rows.map((row) => [row.number, row.title, row.fromPlan])).toEqual([
      ["13", "Epílogo", false],
      // N2: never a slot the plan keeps for another title (6 is planned): past the plan and past 13.
      ["14", "Apêndice sobre buracos", false]
    ]);
  });

  it("numbers given in the paste count: two unplanned rows never take the same free number", () => {
    const rows = rowsOf("# Primeiro extra\na\n# Segundo extra\nb\n# Terceiro extra\nc");
    expect(rows.map((row) => row.number)).toEqual(["13", "14", "15"]);
  });

  it("a title a written part already has is marked and never created again", () => {
    const rows = rowsOf("# Espaço e tempo\nDe novo.\n# Conclusão\nFim.");
    expect(rows[0]?.existing).toEqual({ id: parts[1]!.id });
    expect(rows[1]?.existing).toBeNull();
  });

  it("numbers are frozen at the first attempt: a saved row keeps its number, the others never move (C6)", () => {
    const text = "# Alfa\na\n# Beta\nb\n# Gama\nc";
    const first = rowsOf(text);
    expect(first.map((row) => row.number)).toEqual(["13", "14", "15"]);
    const frozen = Object.fromEntries(first.map((row) => [row.key, row.number!]));
    const alfa = { id: "alfa", title: "Alfa", number: "13", firstPage: null };
    const reread = (written: typeof parts) =>
      bulkRows({
        split: splitByHeadings(text),
        joinLead: false,
        kind: "BookChapter",
        plan: container.plan,
        parts: written,
        frozen
      });
    // Alfa saved as chapter 6; the list reads it back as a written part: it consumes no slot.
    expect(
      reread([...parts, alfa]).map((row) => [row.number, row.existing?.id ?? null, row.clash])
    ).toEqual([
      ["13", "alfa", null],
      ["14", null, null],
      ["15", null, null]
    ]);
    // Another panel wrote chapter 14 meanwhile: Beta keeps 14 and says it is taken, never renumbered.
    const other = { id: "x", title: "Outro", number: "14", firstPage: null };
    expect(reread([...parts, alfa, other])[1]).toMatchObject({
      number: "14",
      clash: { kind: "written", title: "Outro" }
    });
  });

  it("a heading that is only its number is that chapter, with no title of its own (C7)", () => {
    const rows = rowsOf("# Capítulo 6\ntexto\n\n# CAPÍTULO VIII\nmais");
    expect(rows.map((row) => [row.number, row.title, row.ownTitle])).toEqual([
      ["6", "Capítulo 6", false],
      ["VIII", "CAPÍTULO VIII", false]
    ]);
  });

  it("a number at the end of a title is the title's, never a page or a chapter (C8)", () => {
    const rows = rowsOf("# Apollo 13\na\n# Fahrenheit 451\nb");
    expect(rows.map((row) => [row.number, row.title, row.pages])).toEqual([
      ["13", "Apollo 13", null],
      ["14", "Fahrenheit 451", null]
    ]);
  });

  it("the lead joins the first row that will be created, never a written part, and stays there (C9)", () => {
    const text = "Notas antes.\n\n# Espaço e tempo\nDe novo.\n# Conclusão\nFim.";
    const rows = rowsOf(text, true);
    expect(rows[0]).toMatchObject({ existing: { id: parts[1]!.id }, leadJoined: false });
    expect(rows[1]!.leadJoined).toBe(true);
    expect(rows[1]!.text.startsWith("Notas antes.")).toBe(true);
    // Frozen at the first attempt: the same row keeps it after the list changes.
    const frozen = bulkRows({
      split: splitByHeadings(text),
      joinLead: true,
      kind: "BookChapter",
      plan: container.plan,
      parts: parts.filter((part) => part.id !== parts[1]!.id),
      leadAt: rows[1]!.index
    });
    expect(frozen.map((row) => row.leadJoined)).toEqual([false, true]);
  });

  it("a taken number is flagged and blocks until changed: a written part's, or another row's (C12)", () => {
    const seven = parts.find((part) => part.number === "7")!;
    const text = "# Capítulo 7 — Repetido\na\n# Capítulo 10 — X\nb\n# Capítulo 10 — Y\nc";
    const rows = rowsOf(text);
    // W2, N2: each clash offers a free number no written part, row or plan slot holds (the plan's
    // slots are 1 to 12), the k-th clashing row the k-th one.
    expect(rows.map((row) => row.clash)).toEqual([
      { kind: "written", title: seven.title, number: "7", otherStyle: false, free: "13" },
      { kind: "row", title: "Y", number: "10", otherStyle: false, free: "14" },
      { kind: "row", title: "X", number: "10", otherStyle: false, free: "15" }
    ]);
    expect(bulkTally(rows, {}).clashes).toHaveLength(3);
    const fixed = bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan: container.plan,
      parts,
      typed: { 0: "6", 2: "11" }
    });
    expect(fixed.map((row) => [row.number, row.clash])).toEqual([
      ["6", null],
      ["10", null],
      ["11", null]
    ]);
  });

  it("splits and numbers a 5 MB paste quickly", () => {
    const chapter = `${"Uma frase de leitura com palavras. ".repeat(60)}\n`;
    const text = Array.from(
      { length: 2400 },
      (_, index) => `# Parte ${index + 1}\n${chapter}`
    ).join("\n");
    expect(text.length).toBeGreaterThan(5_000_000);
    const started = performance.now();
    const rows = rowsOf(text);
    expect(rows).toHaveLength(2400);
    expect(performance.now() - started).toBeLessThan(4000);
  });

  it("roman and digits are two sequences only in a plan that holds both (K5, L4c)", () => {
    const text = "# I. Prefácio\num\n\n# II. Advertência\ndois\n\n# 3. Outro\ntrês";
    // The book's plan numbers only in digits and chapters 1-5 are written: "I" is chapter 1 written
    // in another style, so it clashes as "1" would.
    const single = rowsOf(text);
    expect(single.map((row) => [row.number, row.clash?.kind ?? null])).toEqual([
      ["I", "written"],
      ["II", "written"],
      ["3", "written"]
    ]);
    // A plan with roman front matter before its digit chapters: "I." and "II." are its own rows.
    const mixed = bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan: [
        { number: "I", title: "Prefácio" },
        { number: "II", title: "Advertência" },
        ...(container.plan ?? [])
      ],
      parts
    });
    expect(mixed.map((row) => [row.number, row.clash?.kind ?? null])).toEqual([
      ["I", null],
      ["II", null],
      ["3", "written"]
    ]);
  });

  it("the paste never decides the mixing: without a numbered plan the written parts do (P1)", () => {
    const written = (numbers: string[]) =>
      numbers.map((number, index) => ({
        id: `w${index}`,
        title: `W${index}`,
        number,
        firstPage: null
      }));
    const of = (
      text: string,
      parts: ReturnType<typeof written>,
      plan: { number: string; title: string }[] | null = null
    ) =>
      bulkRows({
        split: splitByHeadings(text),
        joinLead: false,
        kind: "BookChapter",
        plan,
        parts
      }).map((row) => [row.number, row.clash?.kind ?? null]);
    // An all-roman book and an arabic paste: chapter 1 is chapter I.
    expect(of("# 1. Alfa\naaa\n\n# 3. Gama\nccc", written(["I", "II"]))).toEqual([
      ["1", "written"],
      ["3", null]
    ]);
    // An all-arabic book and a roman paste: chapter I is chapter 1.
    expect(of("# I. Alfa\naaa\n\n# III. Gama\nccc", written(["1", "2"]))).toEqual([
      ["I", "written"],
      ["III", null]
    ]);
    // A plan that holds both keeps two sequences, whatever the paste.
    expect(
      of("# 1. Alfa\naaa", written(["I", "II"]), [
        { number: "I", title: "Prefácio" },
        { number: "II", title: "Nota" },
        { number: "1", title: "Alfa" }
      ])
    ).toEqual([["1", null]]);
  });

  it("a written “9” beside a planned “IX” in a plan of one style fills the row and clashes (L4c)", () => {
    const plan = [
      { number: "VIII", title: "Oito" },
      { number: "IX", title: "Nove" }
    ];
    const written = [{ id: "p8", title: "Oito", number: "VIII", firstPage: null }];
    const rows = bulkRows({
      split: splitByHeadings("# 8. Outro oito\noito\n\n# 9. Nove\nnove\n\n# IX. De novo\nnove"),
      joinLead: false,
      kind: "BookChapter",
      plan,
      parts: written
    });
    expect(rows.map((row) => [row.number, row.clash?.kind ?? null])).toEqual([
      ["8", "written"],
      ["9", "row"],
      ["IX", "row"]
    ]);
    // And the reverse: a plan of digits, a written "IX" fills its "9".
    const reverse = bulkRows({
      split: splitByHeadings("# IX. Nove\nnove"),
      joinLead: false,
      kind: "BookChapter",
      plan: [{ number: "9", title: "Nove" }],
      parts: [{ id: "p9", title: "Nove antigo", number: "9", firstPage: null }]
    });
    expect(reverse.map((row) => [row.number, row.clash?.kind ?? null])).toEqual([
      ["IX", "written"]
    ]);
  });

  it("saves the plan's spelling for a row the plan answers (H4, Q3)", () => {
    const rows = rowsOf("# a unificação da física\nJuntar.\n\n# Conclusão\nFim.");
    expect(rows.map((row) => [row.title, row.fromPlan])).toEqual([
      ["A unificação da física", true],
      ["Conclusão", true]
    ]);
  });

  describe("a plan row answers a pasted one by title and number together (Q2)", () => {
    const plan = [
      { number: "3", title: "Outro" },
      { number: "10", title: "Buracos de minhoca", pages: { start: "200", end: "220" } }
    ];
    const of = (text: string, written: typeof parts = []) =>
      bulkRows({
        split: splitByHeadings(text),
        joinLead: false,
        kind: "BookChapter",
        plan,
        parts: written
      });
    const show = (row: BulkRow) => [row.number, row.numberFrom, row.title, row.fromPlan, row.pages];

    it("the same title under another number is no match: the title as pasted, its number, no pages", () => {
      expect(of("# 3. Buracos De Minhoca\nx").map(show)).toEqual([
        ["3", "heading", "Buracos De Minhoca", false, null]
      ]);
      // It then clashes, or not, by the ordinary number rule: a written chapter 3 holds it.
      const written = [{ id: "w3", title: "Outro", number: "3", firstPage: null }];
      expect(of("# 3. Buracos de minhoca\nx", written).map((row) => row.clash)).toMatchObject([
        { kind: "written", title: "Outro", number: "3", otherStyle: false }
      ]);
    });

    it("the same title and the same number take the plan's spelling and pages", () => {
      expect(of("# 10. buracos de MINHOCA\nx").map(show)).toEqual([
        ["10", "heading", "Buracos de minhoca", true, { start: "200", end: "220" }]
      ]);
      // The same value in the plan's other style still matches in a plan of one style.
      expect(of("# X. Buracos de minhoca\nx").map((row) => row.fromPlan)).toEqual([true]);
    });

    it("“08” against “8” is the same style; “1” against “I” is not (V5)", () => {
      const written = [{ id: "w8", title: "Outro", number: "8", firstPage: null }];
      expect(of("# 08. Novo\nx", written)[0]!.clash).toMatchObject({ otherStyle: false });
      const roman = [{ id: "w1", title: "Um", number: "I", firstPage: null }];
      expect(of("# 1. Novo\nx", roman)[0]!.clash).toMatchObject({ otherStyle: true });
    });

    it("the same title with no number takes the plan's number and pages", () => {
      expect(of("# Buracos de minhóca\nx").map(show)).toEqual([
        ["10", "plan", "Buracos de minhoca", true, { start: "200", end: "220" }]
      ]);
    });
  });

  it("says where each number comes from: an unnumbered heading takes a free one, said (minor)", () => {
    const rows = rowsOf(
      "# Um título novo\ntexto\n\n# Capítulo 20 — Outro\nmais\n\n# Conclusão\nfim"
    );
    expect(rows.map((row) => [row.number, row.numberFrom])).toEqual([
      ["13", "free"],
      ["20", "heading"],
      ["12", "plan"]
    ]);
  });

  it("an issue's articles take no number", () => {
    const rows = bulkRows({
      split: splitByHeadings("# Um ensaio\na\n# Outro ensaio\nb"),
      joinLead: false,
      kind: "StandaloneArticle",
      plan: null,
      parts: []
    });
    expect(rows.map((row) => row.number)).toEqual([null, null]);
  });
});

function fakeApi(
  fail: Record<number, string> = {},
  duplicates: Record<number, { id: string; title: string }> = {}
) {
  let call = 0;
  let check = 0;
  const findDuplicate = vi.fn(async () => {
    check += 1;
    return duplicates[check] ?? null;
  });
  const createManual = vi.fn<(input: unknown) => Promise<IngestionResult>>(async () => {
    call += 1;
    const message = fail[call];
    if (message) throw new Error(message);
    return {
      sourceItemId: `00000000-0000-4000-8000-0000000009${String(call).padStart(2, "0")}`,
      documentId: null,
      ingestionRunId: "run",
      jobId: null,
      batchId: null,
      structureId: null,
      requiresStructureReview: false,
      duplicate: false
    } as unknown as IngestionResult;
  });
  const process = vi.fn<(input: unknown) => Promise<{ batchId: string; queued: never[] }>>(
    async () => ({ batchId: "b", queued: [] })
  );
  return {
    api: { ingestion: { createManual, process, findDuplicate } },
    createManual,
    process,
    findDuplicate
  };
}

/**
 * A fake main that behaves as `ingestion-service` does (the probe's, K1): `findDuplicate` matches by
 * content, or by type, title and parent; `createManual` under `version` stores a new source and
 * answers `duplicate: true` whenever a match existed; under `ignore` it returns the match.
 */
function persistLikeMain() {
  const store: Array<{ id: string; title: string; text: string; parent: string }> = [];
  const match = (descriptor: { title: string; parentSourceItemId?: string }, content: string) =>
    store.find((entry) => entry.text === content.trim()) ??
    store.find(
      (entry) =>
        entry.title.toLowerCase() === descriptor.title.toLowerCase() &&
        entry.parent === descriptor.parentSourceItemId
    ) ??
    null;
  const findDuplicate = vi.fn(
    async ({ descriptor, content }: { descriptor: never; content: string }) => {
      const found = match(descriptor, content);
      return found ? { id: found.id, title: found.title, type: "BookChapter" } : null;
    }
  );
  const createManual = vi.fn(
    async (input: {
      descriptor: { title: string; parentSourceItemId?: string };
      content: string;
      duplicatePolicy: string;
    }) => {
      const found = match(input.descriptor, input.content);
      if (found && input.duplicatePolicy === "ignore")
        return { sourceItemId: found.id, duplicate: true } as unknown as IngestionResult;
      const id = `00000000-0000-4000-8000-0000000008${String(store.length + 1).padStart(2, "0")}`;
      store.push({
        id,
        title: input.descriptor.title,
        text: input.content.trim(),
        parent: input.descriptor.parentSourceItemId ?? ""
      });
      return { sourceItemId: id, duplicate: Boolean(found) } as unknown as IngestionResult;
    }
  );
  const process = vi.fn(async (input: unknown) => (input ? { batchId: "b", queued: [] } : null));
  const getSourceDetail = vi.fn(async (id: string) => {
    const entry = store.find((each) => each.id === id);
    if (!entry) return null;
    return {
      id,
      title: entry.title,
      parentSourceItemId: entry.parent || null,
      breadcrumbs: entry.parent ? [{ id: entry.parent, title: "Cadernos de física" }] : []
    };
  });
  return {
    store,
    createManual,
    process,
    findDuplicate,
    api: { ingestion: { createManual, process, findDuplicate }, knowledge: { getSourceDetail } },
    policies: () =>
      (createManual.mock.calls as unknown as Array<[{ duplicatePolicy: string }]>).map(
        ([call]) => call.duplicatePolicy
      )
  };
}

type ManualCall = {
  descriptor: Record<string, unknown>;
  content: string;
  duplicatePolicy: string;
  processingPlan: { preset?: string; requestedStages?: string[] };
};

describe("saveBulk: the scheme A4 kept", () => {
  it("each row saved as a part with the import-only plan, then one process on the rows saved", async () => {
    const rows = rowsOf(pasted);
    const { api, createManual, process } = fakeApi();
    const result = await saveBulk(api as never, {
      container,
      parts,
      rows,
      mode: "secondBrain",
      statuses: {}
    });
    expect(createManual).toHaveBeenCalledTimes(3);
    const calls = createManual.mock.calls as unknown as Array<[ManualCall]>;
    calls.forEach(([call], index) => {
      const row = rows[index]!;
      // What the preview showed is what is sent.
      expect(call.content).toBe(row.text);
      // As the single composer sends it: a new source, never "ignore" unasked (D46, C2).
      expect(call.duplicatePolicy).toBe("version");
      expect(call.processingPlan.preset).toBe("import_only");
      const parsed = SourceDescriptorSchema.parse(call.descriptor);
      expect(parsed).toMatchObject({
        type: "BookChapter",
        title: row.title,
        parentSourceItemId: workbenchBookId,
        chapterNumber: row.number,
        pages: row.pages,
        // The book's authors and language are inherited, as the part composer's prefill.
        creators: [{ name: "Stephen Hawking", role: "author" }],
        language: "pt-BR"
      });
    });
    expect(process).toHaveBeenCalledTimes(1);
    expect(process.mock.calls[0]).toEqual([
      expect.objectContaining({
        runKind: "missing_stages",
        trigger: "interactive_import",
        plan: expect.objectContaining({
          preset: "full_knowledge",
          scope: "source_only",
          targetSourceItemIds: result.created
        })
      })
    ]);
    expect(result.created).toHaveLength(3);
    expect(result.processed).toBe("queued");
  });

  it("'Só guardar' makes no process call", async () => {
    const { api, createManual, process } = fakeApi();
    await saveBulk(api as never, {
      container,
      parts,
      rows: rowsOf(pasted),
      mode: "storeOnly",
      statuses: {}
    });
    expect(createManual).toHaveBeenCalledTimes(3);
    expect(process).not.toHaveBeenCalled();
  });

  it("a refusal stops the rest; the resume sends only what is missing, so no part is made twice", async () => {
    const rows = rowsOf(pasted);
    const first = fakeApi({ 3: "errors.import.diskFull" });
    const seen: Array<[string, RowStatus["kind"]]> = [];
    const partial = await saveBulk(
      first.api as never,
      { container, parts, rows, mode: "searchable", statuses: {} },
      (key, status) => seen.push([key, status.kind])
    );
    expect(partial.statuses[rows[0]!.key]?.kind).toBe("saved");
    expect(partial.statuses[rows[1]!.key]?.kind).toBe("saved");
    expect(partial.statuses[rows[2]!.key]).toMatchObject({ kind: "failed" });
    // The rows saved get their notes even though one failed.
    expect(first.process.mock.calls[0]?.[0]).toMatchObject({
      plan: { targetSourceItemIds: partial.created, scope: "source_only" }
    });
    expect(bulkTally(rows, partial.statuses)).toMatchObject({
      saved: [rows[0], rows[1]],
      missing: [rows[2]],
      stopped: rows[2]
    });
    expect(seen.map(([, kind]) => kind)).toEqual([
      "saving",
      "saved",
      "saving",
      "saved",
      "saving",
      "failed"
    ]);

    const again = fakeApi();
    const resumed = await saveBulk(again.api as never, {
      container,
      parts,
      rows,
      mode: "searchable",
      statuses: partial.statuses
    });
    expect(again.createManual).toHaveBeenCalledTimes(1);
    const call = (again.createManual.mock.calls as unknown as Array<[ManualCall]>)[0]![0];
    expect(call.content).toBe(rows[2]!.text);
    expect(resumed.created).toHaveLength(1);
    expect(again.process.mock.calls[0]?.[0]).toMatchObject({
      plan: { targetSourceItemIds: resumed.created }
    });
  });

  it("a paste saved before an interruption, pasted again, creates nothing: its rows are written parts", async () => {
    const rows: BulkRow[] = bulkRows({
      split: splitByHeadings(pasted),
      joinLead: false,
      kind: "BookChapter",
      plan: container.plan,
      parts: [
        ...parts,
        { id: "p10", title: "Buracos de minhoca e viagem no tempo", number: "10", firstPage: null },
        { id: "p11", title: "A unificação da física", number: "11", firstPage: null }
      ]
    });
    const { api, createManual } = fakeApi();
    await saveBulk(api as never, { container, parts, rows, mode: "storeOnly", statuses: {} });
    expect(createManual).toHaveBeenCalledTimes(1);
    expect(
      (createManual.mock.calls as unknown as Array<[ManualCall]>)[0]![0].descriptor.title
    ).toBe("Conclusão");
  });

  it("a result main marks duplicate under version was stored: saved, counted, never stored again on retry (K1a, the probe)", async () => {
    const main = persistLikeMain();
    const rows = rowsOf("# Interlúdio\num texto\n\n# Interlúdio\noutro texto");
    expect(rows.map((row) => [row.sameTitle, row.repeatOf])).toEqual([
      [true, null],
      [true, null]
    ]);
    let statuses: Record<string, RowStatus> = {};
    const created: string[] = [];
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const result = await saveBulk(main.api as never, {
        container,
        parts,
        rows,
        mode: "searchable",
        statuses
      });
      statuses = result.statuses;
      created.push(...result.created);
    }
    // Two rows, two parts: the second "Interlúdio" (main said duplicate: its title) is a part too.
    expect(main.store).toHaveLength(2);
    expect(created).toEqual(main.store.map((entry) => entry.id));
    expect(rows.map((row) => statuses[row.key]?.kind)).toEqual(["saved", "saved"]);
    expect(bulkTally(rows, statuses).saved).toHaveLength(2);
    expect(bulkTally(rows, statuses).missing).toHaveLength(0);
    // Processed with the row main marked duplicate.
    expect(main.process.mock.calls[0]?.[0]).toMatchObject({
      plan: { targetSourceItemIds: created }
    });
    expect(main.policies(), "never update, never ignore").toEqual(["version", "version"]);
  });

  it("the preview finds the duplicate before anything is created and names where it lives (K1c)", async () => {
    const main = persistLikeMain();
    main.store.push({
      id: "lib-1",
      title: "Notas sobre o tempo",
      text: "# A unificação da física\nJuntar a relatividade geral e a mecânica quântica.",
      parent: "00000000-0000-4000-8000-000000000777"
    });
    const rows = rowsOf(pasted);
    const found: Record<string, unknown> = {};
    await findDuplicates(
      main.api as never,
      { container, parts, rows, checked: {} },
      (key, duplicate) => void (found[key] = duplicate),
      () => false
    );
    expect(found[rows[0]!.key]).toBeNull();
    expect(found[rows[1]!.key]).toEqual({
      id: "lib-1",
      title: "Notas sobre o tempo",
      parentTitle: "Cadernos de física"
    });
    expect(main.createManual, "nothing created while checking").not.toHaveBeenCalled();
    // A row checked already is not asked again; a cancelled check stops at once.
    const again = vi.fn();
    await findDuplicates(
      main.api as never,
      { container, parts, rows, checked: found as never },
      again,
      () => false
    );
    expect(again).not.toHaveBeenCalled();
    const stopped = vi.fn();
    await findDuplicates(
      main.api as never,
      { container, parts, rows, checked: {} },
      stopped,
      () => true
    );
    expect(stopped).not.toHaveBeenCalled();
  });

  it("checks the first 500 rows that can be duplicates, by position, and counts the rest as not checked (L4a)", async () => {
    const text = Array.from(
      { length: duplicateCheckLimit + 3 },
      (_, index) => `# Parte ${index + 1}\ntexto ${index + 1}`
    ).join("\n\n");
    const rows = bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan: null,
      parts: []
    });
    const scope = duplicateScope(rows);
    expect(scope.checkable).toHaveLength(duplicateCheckLimit);
    expect(scope.beyond).toBe(3);
    // A second run (the first one cancelled half way) still stops at the same 500 rows.
    const { api } = fakeApi();
    const half: Record<string, null> = Object.fromEntries(
      rows.slice(0, 250).map((row) => [row.key, null])
    );
    const asked: string[] = [];
    await findDuplicates(
      api as never,
      { container, parts: [], rows, checked: half },
      (key) => asked.push(key),
      () => false
    );
    expect(asked).toHaveLength(duplicateCheckLimit - 250);
    expect(asked.at(-1)).toBe(rows[duplicateCheckLimit - 1]!.key);
  });

  it("answered “Não criar”, a row is never sent, reads not created, and is not counted (K1b, K1e)", async () => {
    const main = persistLikeMain();
    const rows = rowsOf(pasted);
    const found = {
      [rows[0]!.key]: null,
      [rows[1]!.key]: { id: "lib-1", title: "Notas sobre o tempo", parentTitle: null },
      [rows[2]!.key]: null
    };
    // The default creates here anyway.
    expect(bulkTally(rows, {}, found, {}).toCreate).toHaveLength(3);
    expect(bulkTally(rows, {}, found, {}).duplicates).toEqual([rows[1]]);
    const answers = {
      [rows[1]!.key]: {
        answer: "skip" as const,
        of: { kind: "library" as const, found: found[rows[1]!.key]! }
      }
    };
    expect(bulkTally(rows, {}, found, answers).missing).toEqual([rows[0], rows[2]]);
    const result = await saveBulk(main.api as never, {
      container,
      parts,
      rows,
      mode: "searchable",
      statuses: {},
      found,
      answers
    });
    expect(main.createManual).toHaveBeenCalledTimes(2);
    expect(result.statuses[rows[1]!.key]).toEqual({ kind: "kept", id: "lib-1" });
    const tally = bulkTally(rows, result.statuses, found, answers);
    // The notice's count is the parts really created.
    expect(tally.saved).toHaveLength(2);
    expect(tally.kept).toEqual([rows[1]]);
    expect(tally.missing).toHaveLength(0);
    expect(result.created).toHaveLength(2);
    expect(main.policies()).toEqual(["version", "version"]);
  });

  it("identical texts in one paste: the second is a repeat of the first, with the two choices (K1d)", async () => {
    const main = persistLikeMain();
    // The text saved holds its heading: identical texts are one heading and one body pasted twice.
    const rows = rowsOf("# Um\nmesmo texto\n\n# Um\nmesmo texto\n\n# Três\noutro");
    expect(rows.map((row) => row.repeatOf?.index ?? null)).toEqual([null, 0, null]);
    expect(duplicateOf(rows[1]!, {})).toEqual({ kind: "repeat", of: "Um" });
    // Repeats are never asked of main (the first row's check covers the text).
    const seen: string[] = [];
    await findDuplicates(
      main.api as never,
      { container, parts, rows, checked: {} },
      (key) => void seen.push(key),
      () => false
    );
    expect(seen).toEqual([rows[0]!.key, rows[2]!.key]);
    const answers = {
      [rows[1]!.key]: { answer: "skip" as const, of: { kind: "repeat" as const, of: "Um" } }
    };
    const result = await saveBulk(main.api as never, {
      container,
      parts,
      rows,
      mode: "storeOnly",
      statuses: {},
      answers
    });
    expect(main.store.map((entry) => entry.title)).toEqual(["Um", "Três"]);
    expect(main.store[0]!.text).toBe("# Um\nmesmo texto");
    expect(result.statuses[rows[1]!.key]).toEqual({ kind: "kept", id: null });
  });

  it("a repeat answered “Não criar” stays not created across a re-read and a retry (L1, the probe)", async () => {
    const main = persistLikeMain();
    const text = "# Zeta nova\ntexto igual\n\n# Beta nova\noutro\n\n# Zeta nova\ntexto igual";
    let rows = rowsOf(text);
    expect(rows[2]!.repeatOf).toEqual({ index: 0, title: "Zeta nova" });
    const answers = {
      [rows[2]!.key]: {
        answer: "skip" as const,
        of: duplicateOf(rows[2]!, {})!
      }
    };
    // Beta fails once.
    let refused = true;
    const create = main.createManual.getMockImplementation()!;
    main.createManual.mockImplementation(async (input) => {
      if (input.descriptor.title === "Beta nova" && refused) {
        refused = false;
        throw new Error("errors.common.unknown");
      }
      return create(input);
    });
    const first = await saveBulk(main.api as never, {
      container,
      parts,
      rows,
      mode: "storeOnly",
      statuses: {},
      found: {},
      answers
    });
    // The page reads its parts again, as the real one does: Zeta is now a written chapter.
    const reread = [
      ...parts,
      ...main.store.map((entry, index) => ({
        id: entry.id,
        title: entry.title,
        number: rows.find((row) => row.title === entry.title)?.number ?? String(20 + index),
        firstPage: null
      }))
    ];
    const frozen = Object.fromEntries(
      rows.flatMap((row) => (row.number ? [[row.key, row.number]] : []))
    );
    rows = bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan: container.plan,
      parts: reread,
      frozen
    });
    expect(rows[0]!.existing).not.toBeNull();
    expect(rows[2]!.repeatOf, "a written row still names its text").toEqual({
      index: 0,
      title: "Zeta nova"
    });
    const second = await saveBulk(main.api as never, {
      container,
      parts: reread,
      rows,
      mode: "storeOnly",
      statuses: first.statuses,
      found: { [rows[2]!.key]: null },
      answers
    });
    expect(main.store.map((entry) => entry.title)).toEqual(["Zeta nova", "Beta nova"]);
    expect(second.statuses[rows[2]!.key]).toEqual({ kind: "kept", id: null });
    const tally = bulkTally(rows, second.statuses, {}, answers);
    expect(tally.saved.map((row) => row.title)).toEqual(["Zeta nova", "Beta nova"]);
    expect(tally.kept.map((row) => row.index)).toEqual([2]);
    expect(tally.missing).toHaveLength(0);
  });

  it("two rows with one title are two rows: the second's text is stored too, and flagged", async () => {
    const rows = rowsOf("# Interlúdio\num\n\n# Interlúdio\ndois");
    expect(rows.map((row) => row.sameTitle)).toEqual([true, true]);
    const { api, createManual } = fakeApi();
    await saveBulk(api as never, { container, parts, rows, mode: "storeOnly", statuses: {} });
    expect(createManual).toHaveBeenCalledTimes(2);
  });
});

describe("saveBulk never touches a composer draft", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("the book's chapter draft is the same after the paste is saved", async () => {
    const items = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key)
      }
    });
    writeDraft(
      {
        kind: "BookChapter",
        title: "Buracos negros",
        titleEdited: false,
        text: "O termo buraco negro é de origem muito recente.",
        fields: { chapterNumber: "6", parentSourceItemId: workbenchBookId },
        savedAt: new Date(now).toISOString()
      },
      workbenchBookId
    );
    const before = items.get(draftStorageKey);
    const { api } = fakeApi();
    await saveBulk(api as never, {
      container,
      parts,
      rows: rowsOf("# Buracos negros\nOutro texto.\n# Conclusão\nFim."),
      mode: "storeOnly",
      statuses: {}
    });
    expect(items.get(draftStorageKey)).toBe(before);
    expect(readDraft(workbenchBookId)?.text).toBe(
      "O termo buraco negro é de origem muito recente."
    );
  });
});
