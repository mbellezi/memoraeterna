import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ContentsPlanSchema,
  SourceDescriptorSchema,
  stripControlCharacters,
  type ContentsPlanEntry
} from "@app/domain";

import type { IngestionResult } from "../../../../../shared/ipc";
import {
  bookDetail,
  bookParts,
  issueDetail,
  workbenchBookId,
  workbenchIssueId
} from "../../source/source-workbench-fixtures";
import type { PartContainer } from "../composer/part-context";
import { draftStorageKey, readDraft, writeDraft } from "../composer/draft-store";
import {
  answerRow as answerOn,
  atNewSplit,
  bulkRows,
  bulkTally,
  chooseNumbers,
  joinLeadTo,
  leadApart,
  leadInput,
  leadOf,
  noChoices,
  releasedBy,
  settleLead,
  duplicateCheckLimit,
  duplicateOf,
  duplicateScope,
  anchoredOn,
  findDuplicates,
  freedNumbers,
  isLeftOut,
  isOpen,
  isSkipped,
  leadCandidate,
  rowDescriptor,
  saveBulk,
  setAnswer,
  titleKey,
  type BulkRow,
  type FrozenAnswer,
  type LibraryDuplicate,
  type PasteChoices,
  type RowStatus
} from "./bulk-model";
import { keptSaying } from "../../source/parts/paste-sessions";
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
// A periodical issue: its parts are articles, a kind with no number field (Z1).
const issue = issueDetail("pt-BR", now);
const issueContainer: PartContainer = {
  id: workbenchIssueId,
  title: issue.title,
  type: "PeriodicalIssue",
  language: issue.language,
  updatedAt: issue.updatedAt,
  descriptor: issue.metadata.descriptor as Record<string, unknown>,
  plan: null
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
    expect(of(two, [], { 0: "12" })[0]).toEqual(["12", "typed", "120", "row"]);
    // X2: the app's own number typed back ("mudar" alone) changes nothing, hint included.
    expect(of(two, [], { 1: "12" })[1]).toEqual(["12", "plan", "120", null]);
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

  // X3, Y3, Z3: six plans (numbered; numbering none; one row kept "sem número" among numbered ones;
  // one title twice in a plan that numbers none; two rows equal in every field; an issue's articles,
  // a kind with no number field, one title three times), each with the headings that reach its rows
  // and the row the plan read again puts first.
  const commonHeadings = [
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
  const notasHeadings = [
    "Notas",
    "Notas",
    "Notas",
    "Corpo",
    "Fim",
    "Novo A",
    "3. Três",
    "Capítulo 13 — Fim"
  ];
  const prefacio = { title: "Prefácio", pages: { start: "1" } };
  type Case = {
    name: string;
    plan: ContentsPlanEntry[];
    headings: string[];
    kind: "BookChapter" | "StandaloneArticle";
    front: ContentsPlanEntry;
  };
  const plans: Case[] = [
    { name: "a numbered plan", plan, headings: commonHeadings },
    {
      name: "a plan that numbers no row",
      plan: plan.map((row) => ({ title: row.title, ...(row.pages ? { pages: row.pages } : {}) })),
      headings: commonHeadings
    },
    {
      name: "a plan with one row kept with no number",
      plan: plan.map((row, at) => (at === 1 ? { title: row.title, pages: row.pages! } : row)),
      headings: commonHeadings
    },
    {
      name: "a plan that numbers no row, one title twice",
      plan: [
        { title: "Notas", pages: { start: "1" } },
        { title: "Corpo", pages: { start: "10" } },
        { title: "Notas", pages: { start: "20" } },
        { title: "Fim", pages: { start: "30" } }
      ],
      headings: notasHeadings
    },
    {
      // Z3 (ii): content alone cannot tell these two apart; only the place can.
      name: "a plan holding two rows equal in every field",
      plan: [
        { title: "Notas", pages: { start: "5" } },
        { title: "Corpo", pages: { start: "10" } },
        { title: "Notas", pages: { start: "5" } },
        { title: "Fim", pages: { start: "30" } }
      ],
      headings: notasHeadings
    },
    {
      // Z3 (i): articles have no number; the plan read again puts another "Editorial" first.
      name: "an issue's articles, one title three times",
      plan: [
        { title: "Editorial", pages: { start: "1" } },
        { title: "Ensaio", pages: { start: "10" } },
        { title: "Editorial", pages: { start: "20" } },
        { title: "Resenha", pages: { start: "30" } },
        { title: "Editorial", pages: { start: "40" } }
      ],
      headings: ["Editorial", "Editorial", "Editorial", "Ensaio", "Resenha", "Novo A"],
      kind: "StandaloneArticle",
      front: { title: "Editorial", pages: { start: "0" } }
    }
  ].map((each) => ({ kind: "BookChapter" as const, front: prefacio, ...each }) as Case);
  // The plan read again: a row first, the others one place later, the last one gone.
  const changedPlan = (
    rows: readonly ContentsPlanEntry[],
    front: ContentsPlanEntry
  ): ContentsPlanEntry[] => {
    const numbered = rows.some((row) => row.number);
    return [
      { ...(numbered ? { number: "6" } : {}), ...front },
      ...rows
        .slice(0, -1)
        .map((row) => (row.number ? { ...row, number: String(Number(row.number) + 1) } : row))
    ];
  };
  const ownTitleOf: Record<string, string> = {
    "8. Interlúdio": "Interlúdio",
    "12. Interlúdio": "Interlúdio",
    "3. Três": "Três",
    "Capítulo 13 — Fim": "Fim"
  };
  const headingNumberOf: Record<string, number> = {
    "8. Interlúdio": 8,
    "12. Interlúdio": 12,
    "3. Três": 3,
    "Capítulo 13 — Fim": 13
  };
  // A number's value as the test writes them: digits, or the one roman numeral of the typing pool.
  const valueIn = (text: string | null | undefined) =>
    text === "VIII" ? 8 : text && /^\d+$/u.test(text.trim()) ? Number(text) : Number.NaN;
  const sameValue = (left: string, right: string | null) =>
    left.trim() === (right ?? "").trim() || valueIn(left) === valueIn(right);
  const contentOf = (row: ContentsPlanEntry) =>
    JSON.stringify([
      row.number ?? null,
      row.title,
      row.pages?.start ?? null,
      row.pages?.end ?? null
    ]);
  for (const { name, plan: startPlan, headings, kind: partKind, front } of plans)
    it(`invariant on ${name}: only the person's act on a row changes that row, and it saves as shown`, async () => {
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
      const writtenPool = [
        outro8,
        { id: "w7", title: "Sete", number: "7", firstPage: null },
        { id: "w1", title: "Um", number: "1", firstPage: null },
        { id: "wn", title: "Notas", number: "2", firstPage: null },
        // Z2: an article written before this paste: with no number, order decides its plan row.
        { id: "we", title: "Editorial", number: "", firstPage: null }
      ];
      const numbered = partKind === "BookChapter";
      const typedPool = ["", "7", "8", "9", "12", "13", "14", "2", "VIII"];
      const sequences = 300;
      const acts = 10;
      const look = (row: BulkRow) => [row.number, row.title, row.fromPlan, row.pages];
      const tally = {
        rows: 0,
        attempts: 0,
        retries: 0,
        planChanges: 0,
        planChangesAfterAttempt: 0,
        mudar: 0,
        chosenPlanRows: 0,
        byPlace: 0,
        byUniqueContent: 0,
        lost: 0,
        leftOut: 0,
        leftOutAfterAttempt: 0,
        takenBack: 0,
        takenBackAfterAttempt: 0,
        repeatSkips: 0,
        anchorsLeftOut: 0,
        joins: 0,
        separates: 0,
        joinsUndone: 0,
        levelSwitches: 0,
        realLevelSwitches: 0,
        libraryFound: 0,
        librarySkips: 0,
        createAgain: 0,
        releasedShown: 0,
        releasedGone: 0,
        partsReread: 0,
        pinnedRowWritten: 0,
        anchorsSkipped: 0,
        threeCopies: 0,
        leadSent: 0,
        releasedStillRepeat: 0,
        clashes: 0,
        freeNumbers: 0,
        sent: 0
      };
      // T243, the oracle's own numbers: digits, or a roman numeral (the typing pool's "VIII"). Two
      // numbers are one slot when their values are equal, unless the plan (or, with no numbered
      // plan, the written parts) holds both sequences: then a roman one is a slot of its own.
      const romanDigits: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
      const numeral = (text: string | null | undefined) => {
        const label = (text ?? "").trim();
        if (/^\d+$/u.test(label)) return { value: Number(label), roman: false };
        if (!/^[IVXLC]+$/u.test(label)) return null;
        let value = 0;
        for (let at = 0; at < label.length; at += 1) {
          const digit = romanDigits[label[at]!]!;
          const next = romanDigits[label[at + 1] ?? ""] ?? 0;
          value += digit < next ? -digit : digit;
        }
        return { value, roman: true };
      };
      const bothSequences = (labels: ReadonlyArray<string | null | undefined>) => {
        const read = labels.map(numeral).filter((each) => each !== null);
        return read.some((each) => each.roman) && read.some((each) => !each.roman);
      };
      // r3b: a text "in the Library" (K1c), decided by the text alone, so a re-read finds the same.
      const inLibrary = (text: string) => {
        let hash = 7;
        for (let index = 0; index < text.length; index += 1)
          hash = (hash * 31 + text.charCodeAt(index)) | 0;
        return (hash >>> 0) % 4 === 0;
      };
      for (let sequence = 0; sequence < sequences; sequence += 1) {
        let count = 4 + Math.floor(random() * 3);
        // r3b, m1: a third of the pastes hold two heading levels ("## …" under some "# …"), so a
        // heading-level switch makes another split; those always open with a lead, so the lead of
        // either split is a text no part holds.
        const twoLevel = random() < 0.35;
        // T243: some rows repeat an earlier one, heading and text (K1d); half the pastes have a lead.
        let heads: string[] = [];
        const bodies: string[] = [];
        for (let index = 0; index < count; index += 1) {
          if (index > 0 && random() < 0.2) {
            const copy = Math.floor(random() * index);
            heads.push(heads[copy]!);
            bodies.push(bodies[copy]!);
          } else {
            heads.push(pick(headings));
            // A part's body; in a two-level paste, often a "## …" under it (at times right under the
            // "# …", so a part has one text, and one key, in both splits), at times a copy of one.
            const body = `texto ${sequence}-${index}`;
            if (!twoLevel || (index > 1 && random() < 0.3)) bodies.push(body);
            else {
              const sub =
                index > 0 && random() < 0.25
                  ? (bodies[Math.floor(random() * index)]!.split("## ")[1] ??
                    `${pick(headings)}\nsub ${sequence}-${index}`)
                  : `${pick(headings)}\nsub ${sequence}-${index}`;
              bodies.push(`${random() < 0.3 ? "" : `${body}\n\n`}## ${sub}`);
            }
          }
        }
        // V2: a third of the pastes hold one text three times, so a middle copy can anchor the
        // last one's "Não criar" and then be answered "Não criar" itself.
        // Half of those open with the acts that reach it: the first copy left out, the last one
        // answered "Não criar" (on the middle one), the first taken back, the middle one answered
        // "Não criar": the last one's answer goes, said on its row, asked again on the first.
        const script: Array<{ index: number; act: "out" | "skip" | "back" | "create" }> = [];
        if (random() < 0.35) {
          const first = Math.floor(random() * (count - 2));
          const second = first + 1 + Math.floor(random() * (count - first - 2));
          for (const at of [second, count - 1]) {
            heads[at] = heads[first]!;
            bodies[at] = bodies[first]!;
          }
          tally.threeCopies += 1;
          if (random() < 0.5)
            script.push(
              { index: first, act: "out" },
              { index: count - 1, act: "skip" },
              { index: first, act: "back" },
              { index: second, act: "skip" },
              // r3b, M1: the middle copy answered "Criar aqui mesmo assim": it will be created, so
              // the last one's line goes; it is the middle one's repeat again, with no answer.
              { index: second, act: "create" }
            );
        }
        const leadLine = random() < 0.5 || twoLevel ? `Uma nota antes de tudo, ${sequence}.` : null;
        const text = [leadLine, ...heads.map((heading, index) => `# ${heading}\n${bodies[index]}`)]
          .filter((part): part is string => part !== null)
          .join("\n\n");
        let level = 1;
        let split = splitByHeadings(text, level);
        let lead = split.lead?.text ?? null;
        // r3b: what the preview found in the Library, by the text saved (`textKey`), as the panel
        // keeps it: each row checked once, before any attempt (`duplicateScope`).
        const found: Record<string, LibraryDuplicate | null> = {};
        const check = (rows: readonly BulkRow[]) => {
          if (tried) return;
          for (const row of duplicateScope(rows).checkable) {
            if (row.textKey in found) continue;
            found[row.textKey] = inLibrary(row.text)
              ? { id: `lib-${row.textKey}`, title: "Na Biblioteca", parentTitle: null }
              : null;
            if (found[row.textKey]) tally.libraryFound += 1;
          }
        };
        let parts = writtenPool.filter(() => random() < 0.5);
        let current: ContentsPlanEntry[] = startPlan;
        const base = () => ({
          split,
          joinLead: false,
          kind: partKind,
          plan: current,
          parts
        });
        // As the panel does: chosen once, again only for another plan before any attempt (`tried`,
        // set at the first attempt, for every kind). The plan the choice was made from is kept
        // beside it: the choice's places point into that plan.
        let chosen = chooseNumbers(base());
        let choicePlan = current;
        let tried = false;
        let frozen: Record<string, string> = {};
        const typed: Record<number, string> = {};
        // The panel's state (T243 V1): ONE value of choices (answers, released rows, the lead's
        // join), changed only by the model's own functions, as the panel does; and the row states.
        let choices: PasteChoices = noChoices;
        let statuses: Record<string, RowStatus> = {};
        const answersNow = () => choices.answers;
        const choicesAnswers = answersNow;
        let keys = bulkRows({ ...base(), chosen }).map((row) => row.key);
        // The panel's `skipped` (BulkPaste): answered "skip", or kept out by a save.
        const skippedSet = () =>
          new Set([
            ...Object.entries(choices.answers).flatMap(([key, each]) =>
              each.answer === "skip" ? [key] : []
            ),
            ...Object.entries(statuses).flatMap(([key, each]) =>
              each.kind === "kept" ? [key] : []
            )
          ]);
        // The model's `answerRow` (V1), as the panel calls it: R1 (answers anchored on a row that
        // stops being created go, a "Não criar" as much as a leave-out, V2), R2 (a join made to it
        // is undone), R4 (taking a row back after an attempt opens it again).
        let released: string[];
        const answerRow = (row: BulkRow, next: FrozenAnswer | null) => {
          const pinned = choices.lead.pin === row.key;
          const before = choices.answers;
          const change = answerOn(choices, row, next, statuses);
          choices = change.choices;
          released = Object.keys(before).filter(
            (key) => key !== row.key && before[key]!.answer === "skip" && !(key in choices.answers)
          );
          statuses = Object.fromEntries(
            Object.entries(statuses).filter(([key]) => !change.opened.includes(key))
          );
          if (pinned && next?.answer === "skip") tally.joinsUndone += 1;
        };
        // Y3, the oracle, made apart from the model: in document order, each row with no number of
        // its own takes the first plan row of its title that no earlier row took and whose number
        // no written part, no heading and no earlier row holds. The choice's place must be that row.
        // Not checked, because nothing is chosen for them: a row a written part answers, and a row
        // whose heading carries its number. A kind with no number field: every row, written ones
        // included, in order (Z2: nothing else tells a written article's plan row).
        const oracle = (where: string) => {
          if (!numbered) {
            const taken = new Set<number>();
            heads.forEach((heading, index) => {
              const at = current.findIndex(
                (entry, place) => !taken.has(place) && titleKey(entry.title) === titleKey(heading)
              );
              if (at >= 0) taken.add(at);
              expect(chosen[index], where).toBeDefined();
              expect(chosen[index]?.plan?.at ?? -1, where).toBe(at);
            });
            return;
          }
          const claimed = new Map<string, number>();
          for (const part of parts)
            claimed.set(titleKey(part.title), (claimed.get(titleKey(part.title)) ?? 0) + 1);
          const answered = heads.map((heading) => {
            const own = titleKey(ownTitleOf[heading] ?? heading);
            const left = claimed.get(own) ?? 0;
            if (left > 0) claimed.set(own, left - 1);
            return left > 0;
          });
          const held = new Set<number>(parts.map((part) => valueIn(part.number)));
          heads.forEach((heading, index) => {
            if (!answered[index] && headingNumberOf[heading] !== undefined)
              held.add(headingNumberOf[heading]);
          });
          const taken = new Set<number>();
          heads.forEach((heading, index) => {
            if (answered[index] || headingNumberOf[heading] !== undefined) {
              expect(chosen[index], where).toBeUndefined();
              return;
            }
            const at = current.findIndex(
              (entry, place) =>
                !taken.has(place) &&
                titleKey(entry.title) === titleKey(heading) &&
                (entry.number === undefined || !held.has(valueIn(entry.number)))
            );
            if (at >= 0) {
              taken.add(at);
              if (current[at]!.number !== undefined) held.add(valueIn(current[at]!.number));
            }
            expect(chosen[index]?.plan?.at ?? -1, where).toBe(at);
          });
        };
        oracle(`${name}, sequence ${sequence}, the first choice`);
        // The panel's `saved`: the source each row saved, by key.
        const savedOf = () =>
          Object.fromEntries(
            Object.entries(statuses).flatMap(([key, each]) =>
              each.kind === "saved" ? [[key, each.id]] : []
            )
          );
        const read = () =>
          bulkRows({
            ...base(),
            ...leadInput(choices.lead),
            chosen,
            frozen,
            typed: { ...typed },
            skipped: skippedSet(),
            saved: savedOf()
          });
        const saves = (rows: readonly BulkRow[]) =>
          rows.forEach((row) => {
            const descriptor = rowDescriptor(numbered ? container : issueContainer, parts, row);
            expect(descriptor.success).toBe(true);
            if (descriptor.success)
              expect(descriptor.data).toMatchObject({
                title: row.title,
                ...(numbered ? { chapterNumber: row.number ?? undefined } : {}),
                ...(row.pages ? { pages: row.pages } : {})
              });
            tally.rows += 1;
          });
        // The panel's read: the rows, then the join settled on them (V1), then the rows again.
        const settledRead = () => {
          const rows = read();
          const settled = settleLead(choices.lead, rows);
          if (settled === choices.lead) return rows;
          choices = { ...choices, lead: settled };
          return read();
        };
        let leadSavedCount = 0;
        let before = settledRead();
        check(before);
        for (let act = 0; act < acts; act += 1) {
          const where = `${name}, sequence ${sequence}, act ${act}`;
          const scripted = script.shift();
          const at = scripted?.index ?? Math.floor(random() * count);
          // r3b: the rows that say "released" before the act, to count the lines that went.
          const linesBefore = new Set(
            before.flatMap((row) => (releasedBy(choices, before, row) ? [row.key] : []))
          );
          const kind = scripted ? 0.6 : random();
          const attempted = tried;
          const answers = answersNow();
          released = [];
          let joinAct = false;
          let leadReset = false;
          const chosenByApp =
            before[at]!.numberFrom === "free" || before[at]!.numberFrom === "plan";
          // The rows to compare after the act: all, but the one it touched.
          let untouched = (index: number) => index !== at;
          let lookBefore = before;
          if (kind < 0.15 && chosenByApp) {
            // "mudar" with no change: nothing moves, not even its own row (X2).
            typed[at] = before[at]!.number ?? "";
            untouched = () => true;
            tally.mudar += 1;
          } else if (kind < 0.25) delete typed[at];
          else if (kind < 0.5) typed[at] = pick(typedPool);
          else if (kind < 0.7) {
            // T243: "Não criar" on a repeat, "Deixar de fora" (a clash; after an attempt, any row
            // still missing), "Incluir de novo"; each before and after an attempt.
            // V2: half the time, a repeat that anchors another row's "Não criar", when one exists.
            const anchoring = before.find(
              (each) =>
                anchoredOn(answers, each.key).length > 0 &&
                duplicateOf(each, {}, answers)?.kind === "repeat" &&
                answers[each.key] === undefined &&
                isOpen(each, statuses[each.key])
            );
            const row = !scripted && anchoring && random() < 0.5 ? anchoring : before[at]!;
            untouched = (index) => index !== row.index;
            if (row.existing || statuses[row.key]?.kind === "saved") continue;
            const answered = answers[row.key];
            if (answered?.answer === "skip" && answered.of !== null) {
              // r3b: a "Não criar" row has the two choices only: "Criar aqui mesmo assim".
              if (!isOpen(row, statuses[row.key])) continue;
              answerRow(row, { answer: "create", of: answered.of });
              tally.createAgain += 1;
            } else if (answered?.answer === "skip") {
              tally.takenBack += 1;
              if (attempted) tally.takenBackAfterAttempt += 1;
              answerRow(row, null);
            } else {
              const duplicate = duplicateOf(row, found, answers);
              const asRepeat = scripted ? scripted.act === "skip" : random() < 0.6;
              if (duplicate !== null && asRepeat) {
                if (anchoredOn(answers, row.key).length > 0) tally.anchorsSkipped += 1;
                answerRow(row, { answer: "skip", of: duplicate });
                if (duplicate.kind === "repeat") tally.repeatSkips += 1;
                else tally.librarySkips += 1;
              } else {
                if (row.clash) tally.leftOut += 1;
                if (attempted) tally.leftOutAfterAttempt += 1;
                if (anchoredOn(answers, row.key).length > 0) tally.anchorsLeftOut += 1;
                answerRow(row, { answer: "skip", of: null });
              }
            }
          } else if (kind < 0.85) {
            // An attempt through `saveBulk` (C6, T243 iv): the first freezes every number and the
            // lead's row; the api stops at a random row; the rows saved are read back as written
            // parts. A retry sends only what is missing.
            const open = bulkTally(before, statuses, found, answers);
            if (open.clashes.length > 0 || open.missing.length === 0) continue;
            if (!attempted) {
              tried = true;
              frozen = Object.fromEntries(
                before.flatMap((row) => (row.number ? [[row.key, row.number]] : []))
              );
              tally.attempts += 1;
            } else tally.retries += 1;
            // V1, the oracle: what the screen says of the lead, read before the click.
            const said = leadOf(choices.lead, before, answers, lead !== null);
            const stop = Math.floor(random() * (open.missing.length + 1));
            const main = fakeApi(
              stop < open.missing.length ? { [stop + 1]: "errors.common.unknown" } : {}
            );
            const result = await saveBulk(main.api as never, {
              container: numbered ? container : issueContainer,
              parts,
              rows: before,
              mode: "storeOnly",
              statuses,
              answers
            });
            // (iv) What is sent is what the header counted, in its order: the missing rows, up to
            // the one main refused; nothing else, never a row left out or kept.
            const sent = main.createManual.mock.calls.map(
              ([input]) => (input as { content: string }).content
            );
            const sentRows = open.missing.slice(0, Math.min(stop + 1, open.missing.length));
            expect(sent, `${where}, what is sent`).toEqual(sentRows.map((row) => row.text));
            tally.sent += sent.length;
            // V1: the lead text is in what is sent if and only if the screen says it goes in, and
            // into exactly the row it names; it is saved once at most over the whole paste.
            const leadText = lead;
            if (leadText !== null)
              sentRows.forEach((row, place) => {
                const carries = sent[place]!.includes(leadText);
                expect(
                  carries,
                  `${where}, the lead in “${row.title}” (${said.kind}) as the screen says`
                ).toBe(said.kind === "joined" && said.row.key === row.key);
                if (carries) tally.leadSent += 1;
              });
            const savedNow = new Set<number>();
            for (const row of before)
              if (
                result.statuses[row.key]?.kind === "saved" &&
                statuses[row.key]?.kind !== "saved"
              ) {
                savedNow.add(row.index);
                // Main never returns one id twice; each attempt's fake counts from 1, so the id is
                // made unique over the paste (a part deleted meanwhile must not come back as another).
                const id = `${(result.statuses[row.key] as { id: string }).id}-${act}`;
                result.statuses[row.key] = { kind: "saved", id };
                parts = [
                  ...parts,
                  {
                    id,
                    title: row.title,
                    number: row.number ?? "",
                    firstPage: null
                  }
                ];
              }
            if (lead !== null)
              for (const row of before)
                if (
                  result.statuses[row.key]?.kind === "saved" &&
                  statuses[row.key]?.kind !== "saved" &&
                  row.text.includes(lead)
                )
                  leadSavedCount += 1;
            expect(leadSavedCount, `${where}, the lead saved once at most`).toBeLessThanOrEqual(1);
            statuses = result.statuses;
            const skippedNow = skippedSet();
            untouched = (index) =>
              !savedNow.has(index) && !skippedNow.has(keys[index]!) && !before[index]!.existing;
          } else if (lead !== null && !attempted && random() < 0.5) {
            // T243 R2, V1: "Juntar" pins the join to the first row that will be created
            // (`joinLeadTo`); "Separar" forgets it. Nothing else moves: every row keeps its key,
            // answers and number; R7: no repeat, no answer and no count of repeats changes.
            if (choices.lead.pin !== null) {
              choices = { ...choices, lead: leadApart };
              tally.separates += 1;
            } else {
              const lead = joinLeadTo({
                ...base(),
                joinLead: true,
                skipped: skippedSet(),
                saved: savedOf()
              });
              if (lead.pin === null) continue;
              choices = { ...choices, lead };
              tally.joins += 1;
            }
            joinAct = true;
            untouched = () => true;
            lookBefore = before;
          } else if (!attempted && random() < (twoLevel ? 0.5 : 0.2)) {
            // V1: a heading-level switch (and back): the panel clears the row states and the typed
            // numbers, chooses again, and the model's `atNewSplit` drops the join. r3b, m1: in a
            // two-level paste the split changes for real (other rows, other keys, another lead),
            // and every answer, release and leave-out goes with the old split.
            choices = atNewSplit();
            statuses = {};
            for (const index of Object.keys(typed)) delete typed[Number(index)];
            if (twoLevel && split.levels.includes(2)) {
              level = level === 1 ? 2 : 1;
              split = splitByHeadings(text, level);
              heads = split.parts.map((part) => part.heading);
              count = split.parts.length;
              lead = split.lead?.text ?? null;
              script.length = 0;
              tally.realLevelSwitches += 1;
            }
            chosen = chooseNumbers(base());
            choicePlan = current;
            keys = bulkRows({ ...base(), chosen }).map((row) => row.key);
            oracle(`${where}, a new split`);
            leadReset = true;
            untouched = () => false;
            tally.levelSwitches += 1;
          } else if (random() < 0.3) {
            // V1: the book's parts read again: one written meanwhile (often a pasted row's title,
            // the pinned one's too), one deleted. A row may stop being created under the join.
            const pinnedRow = before.find((row) => row.key === choices.lead.pin) ?? null;
            const heading = pick(heads);
            const title =
              pinnedRow && random() < 0.5 ? pinnedRow.title : (ownTitleOf[heading] ?? heading);
            if (pinnedRow && title === pinnedRow.title) tally.pinnedRowWritten += 1;
            const gone = parts.length > 0 ? pick(parts) : null;
            parts = [
              ...parts.filter((part) => part !== gone),
              {
                id: `wr-${sequence}-${act}`,
                title,
                number: numbered ? pick(["16", "17", "3"]) : "",
                firstPage: null
              }
            ];
            untouched = () => false;
            tally.partsReread += 1;
          } else if (!attempted) {
            // The plan read again before any attempt: the choice is made again (X1 b).
            current = changedPlan(current, front);
            chosen = chooseNumbers(base());
            choicePlan = current;
            oracle(`${where}, the plan read again`);
            untouched = () => false;
            tally.planChanges += 1;
          } else {
            // The plan read again after an attempt: the choice stays, its places point into the
            // plan it was made from (as the panel keeps it once an attempt started).
            current = changedPlan(current, front);
            untouched = () => false;
            tally.planChangesAfterAttempt += 1;
          }
          const joinedBefore = before.some((row) => row.leadJoined);
          const after = settledRead();
          check(after);
          const skipped = skippedSet();
          if (leadReset) {
            // m1: nothing frozen survives a new split.
            expect(choices, `${where}, the choices after a new split`).toEqual(noChoices);
          }
          // r3b, M1: a released line is true whenever it shows: the row it names will not be
          // created (answered "Não criar" or left out, not a written part), and the row itself has
          // no answer. Read over time: a line that went is counted.
          for (const row of after) {
            const line = releasedBy(choices, after, row);
            if (line === null) {
              if (linesBefore.has(row.key) && choicesAnswers()[row.key] === undefined)
                tally.releasedGone += 1;
              continue;
            }
            tally.releasedShown += 1;
            expect(
              line.existing === null && skipped.has(line.key),
              `${where}, “${row.title}” says “${line.title}” is left out, and it will be created`
            ).toBe(true);
            expect(choicesAnswers()[row.key], `${where}, a released line on an answered row`).toBe(
              undefined
            );
          }
          // V1: the join's one truth is the model's: the screen's account (`leadOf`) and the rows
          // agree; a join is never made again by itself; a new split leaves it apart.
          const view = leadOf(choices.lead, after, choicesAnswers(), lead !== null);
          const joinedNow = after.filter((row) => row.leadJoined);
          if (view.kind === "joined") {
            expect(
              joinedNow.map((row) => row.key),
              `${where}, the joined row`
            ).toEqual([view.row.key]);
            expect(view.row.joinable, `${where}, joined to a row that takes it`).toBe(true);
            expect(choices.lead.pin, `${where}, the pin`).toBe(view.row.key);
          } else expect(joinedNow, `${where}, no row carries the lead (${view.kind})`).toEqual([]);
          if (view.kind === "undone" && view.row !== null)
            expect(view.row.joinable, `${where}, undone on a row that takes it`).toBe(false);
          if (!joinAct && !joinedBefore)
            expect(joinedNow, `${where}, a join made again by itself`).toEqual([]);
          if (leadReset) expect(choices.lead, `${where}, a new split`).toEqual(leadApart);
          // R7: a join or a separate changes no repeat flag, no answer and no count of repeats.
          if (joinAct) {
            expect(
              after.map((row) => row.repeatOf?.key ?? null),
              `${where}, the repeats across a join`
            ).toEqual(before.map((row) => row.repeatOf?.key ?? null));
            expect(choicesAnswers(), `${where}, the answers across a join`).toBe(answers);
            expect(
              bulkTally(after, statuses, {}, choicesAnswers()).duplicates.map((row) => row.key),
              `${where}, the repeat count across a join`
            ).toEqual(bulkTally(before, statuses, {}, answers).duplicates.map((row) => row.key));
          }
          // V2: a "Não criar" released with its anchor says so on its row, also while the row is
          // still a repeat of another row; there it is asked again, at the default.
          for (const key of released) {
            const row = after.find((each) => each.key === key)!;
            expect(
              releasedBy(choices, after, row),
              `${where}, the line of a released row`
            ).not.toBe(null);
            if (row.repeatOf) {
              tally.releasedStillRepeat += 1;
              expect(duplicateOf(row, found, choicesAnswers())?.kind, where).toBe(
                found[row.textKey] ? "library" : "repeat"
              );
              expect(isSkipped(row, choicesAnswers()), where).toBe(false);
            }
          }
          // (i) T243 R2: a row's key is its place and its own text: no act, a join or a separation
          // least of all, changes it; so its answers, its leave-out and its frozen number stay.
          expect(
            after.map((row) => row.key),
            `${where}, the keys`
          ).toEqual(keys);
          // R2: the lead is in a row that will be created, the one it was pinned to, or nowhere.
          const joinedRows = after.filter((row) => row.leadJoined);
          expect(joinedRows.length, `${where}, one joined row at most`).toBeLessThanOrEqual(1);
          for (const row of joinedRows) {
            expect(skipped.has(row.key), `${where}, the lead in a row not created`).toBe(false);
            expect(row.key, `${where}, the pinned row`).toBe(choices.lead.pin);
          }
          if (choices.lead.pin === null)
            expect(joinedRows, `${where}, a lead not joined`).toEqual([]);
          // (iii) T243 R1: a text the screen says exists somewhere does: a repeat kept out ("Não
          // criar", or kept by a save) has its anchor, the same text, written or to be created; a
          // row is called a repeat only of such a row.
          const exists = (anchor: BulkRow) =>
            anchor.existing !== null ||
            statuses[anchor.key]?.kind === "saved" ||
            !skipped.has(anchor.key);
          for (const row of after) {
            const answer = choicesAnswers()[row.key];
            const of = answer?.of;
            if (answer?.answer === "skip" && of?.kind === "repeat") {
              const anchor = after.find((each) => each.key === of.anchor);
              expect(anchor, `${where}, the anchor of “${row.title}”`).toBeDefined();
              expect(exists(anchor!), `${where}, “${row.title}” kept as a copy of nothing`).toBe(
                true
              );
              expect(split.parts[anchor!.index]!.text, where).toBe(split.parts[row.index]!.text);
            }
            if (row.repeatOf) {
              const anchor = after.find((each) => each.key === row.repeatOf!.key)!;
              expect(exists(anchor), `${where}, “${row.title}” a repeat of nothing`).toBe(true);
            }
          }
          // (ii) T243, the clash oracle, made apart from the model: a row left out, kept out or
          // answered by a written part holds no number and never clashes; any other row clashes
          // when a written part (kind "written", the first such part) or another row to be created
          // (kind "row", the first such row) holds its number's slot; the k-th clashing row is
          // offered the k-th free number: past the plan's last slot, held by no written part, no
          // row to be created and no plan slot (D76, N2).
          const planNumbered = current.some((entry) => numeral(entry.number) !== null);
          const mixed = planNumbered
            ? bothSequences(current.map((entry) => entry.number))
            : bothSequences(parts.map((part) => part.number));
          const slot = (label: string | null | undefined) => {
            const read = numeral(label);
            return read === null ? null : mixed && read.roman ? `r${read.value}` : `${read.value}`;
          };
          const planSlots = current.flatMap((entry, place) => {
            const own = planNumbered ? slot(entry.number) : `${place + 1}`;
            return own === null ? [] : [own];
          });
          const beyond = Math.max(
            0,
            ...current.flatMap((entry, place) => {
              const own = planNumbered ? numeral(entry.number) : { value: place + 1, roman: false };
              return own !== null && !(mixed && own.roman) ? [own.value] : [];
            })
          );
          const holds = after.map((row) =>
            row.existing || skipped.has(row.key) ? null : slot(row.number)
          );
          const heldSlots = new Set([
            ...parts.flatMap((part) => {
              const own = slot(part.number);
              return own === null ? [] : [own];
            }),
            ...holds.filter((own): own is string => own !== null),
            ...planSlots
          ]);
          let nextValue = beyond;
          const nextFree = () => {
            for (;;) {
              nextValue += 1;
              if (!heldSlots.has(`${nextValue}`)) {
                heldSlots.add(`${nextValue}`);
                return nextValue;
              }
            }
          };
          after.forEach((row, index) => {
            const own = holds[index]!;
            const writtenHolder =
              own === null ? undefined : parts.find((part) => slot(part.number) === own);
            const rowHolder =
              own === null || writtenHolder
                ? undefined
                : after.find((other, place) => place !== index && holds[place] === own);
            const expected = writtenHolder
              ? { kind: "written", title: writtenHolder.title }
              : rowHolder
                ? { kind: "row", title: rowHolder.title }
                : null;
            expect(
              row.clash ? { kind: row.clash.kind, title: row.clash.title } : null,
              `${where}, the clash of row ${index}`
            ).toEqual(expected);
            if (!row.clash) return;
            tally.clashes += 1;
            expect(
              numeral(row.clash.free)?.value,
              `${where}, the free number of row ${index}`
            ).toBe(nextFree());
            tally.freeNumbers += 1;
          });
          after.forEach((row, index) => {
            if (untouched(index))
              expect(
                look(row),
                `${where} kind ${kind.toFixed(2)} at ${at} index ${index} numberFrom ${lookBefore[index]!.numberFrom}->${row.numberFrom} status ${JSON.stringify(statuses[row.key])} answer ${JSON.stringify(answers[row.key])} rows ${JSON.stringify(lookBefore.map((each) => [each.title, each.number, each.existing?.id ?? null, statuses[each.key]?.kind ?? null]))} parts ${JSON.stringify(parts.map((p) => [p.title, p.number]))}`
              ).toEqual(look(lookBefore[index]!));
            const heading = heads[index]!;
            const own = titleKey(ownTitleOf[heading] ?? heading);
            // X1 d: never a plan row of another title.
            if (row.fromPlan) expect(titleKey(row.title), where).toBe(own);
            // A row the choice had no number for (a written part answered it then) and that is to be
            // created now (the part was deleted): the model chooses it as it reads; not this oracle's.
            if (
              numbered &&
              !row.existing &&
              chosen[index] === undefined &&
              headingNumberOf[heading] === undefined
            )
              return;
            const choice = row.existing && numbered ? undefined : chosen[index];
            const given = numbered ? typed[index]?.trim() || frozen[keys[index]!] || "" : "";
            if (choice && (given === "" || sameValue(given, choice.number))) {
              // Y3: a row that keeps the app's choice shows the plan row at the choice's PLACE in
              // the plan the choice was made from, while the plan read now holds it there or holds
              // exactly one row equal to it in every field; else none, in the spelling it showed.
              if (!choice.plan) {
                expect(row.fromPlan, where).toBe(false);
                return;
              }
              tally.chosenPlanRows += 1;
              const stored = choicePlan[choice.plan.at]!;
              const there = current[choice.plan.at];
              const equal = current.filter((entry) => contentOf(entry) === contentOf(stored));
              const held = (there && contentOf(there) === contentOf(stored)) || equal.length === 1;
              if (there && contentOf(there) === contentOf(stored)) tally.byPlace += 1;
              else if (held) tally.byUniqueContent += 1;
              else tally.lost += 1;
              expect([row.fromPlan, row.title, row.pages], where).toEqual([
                held,
                stored.title,
                held ? (stored.pages ?? null) : null
              ]);
              return;
            }
            // A number of its own (typed, frozen, the heading's, a written part's) that is not the
            // choice: the one plan row of its title with that value, when exactly one has it.
            const named = current.filter(
              (entry) =>
                titleKey(entry.title) === own && valueIn(entry.number) === valueIn(row.number)
            );
            expect(row.fromPlan, where).toBe(named.length === 1);
            if (named.length === 1)
              expect([row.title, row.pages], where).toEqual([
                named[0]!.title,
                named[0]!.pages ?? null
              ]);
          });
          saves(after);
          before = after;
        }
      }
      expect(tally.rows).toBeGreaterThan(sequences * 4);
      expect(tally.attempts).toBeGreaterThan(50);
      expect(tally.retries).toBeGreaterThan(20);
      expect(tally.planChanges).toBeGreaterThan(20);
      expect(tally.planChangesAfterAttempt).toBeGreaterThan(20);
      if (numbered) expect(tally.mudar).toBeGreaterThan(50);
      expect(tally.leftOut + tally.leftOutAfterAttempt).toBeGreaterThan(20);
      expect(tally.leftOutAfterAttempt).toBeGreaterThan(10);
      expect(tally.takenBack).toBeGreaterThan(20);
      expect(tally.takenBackAfterAttempt).toBeGreaterThan(5);
      expect(tally.repeatSkips).toBeGreaterThan(20);
      expect(tally.anchorsLeftOut).toBeGreaterThan(1);
      expect(tally.anchorsSkipped).toBeGreaterThan(0);
      expect(tally.threeCopies).toBeGreaterThan(50);
      expect(tally.joins).toBeGreaterThan(20);
      expect(tally.separates).toBeGreaterThan(5);
      expect(tally.joinsUndone).toBeGreaterThan(0);
      expect(tally.levelSwitches).toBeGreaterThan(10);
      // r3b: the generator reaches what the verifier's census found unreached.
      expect(tally.realLevelSwitches).toBeGreaterThan(10);
      expect(tally.libraryFound).toBeGreaterThan(50);
      expect(tally.librarySkips).toBeGreaterThan(10);
      expect(tally.createAgain).toBeGreaterThan(10);
      expect(tally.releasedShown).toBeGreaterThan(10);
      expect(tally.releasedGone).toBeGreaterThan(0);
      expect(tally.partsReread).toBeGreaterThan(20);
      expect(tally.pinnedRowWritten).toBeGreaterThan(0);
      expect(tally.leadSent).toBeGreaterThan(5);
      expect(tally.sent).toBeGreaterThan(100);
      if (numbered) expect(tally.clashes).toBeGreaterThan(100);
      if (numbered) expect(tally.freeNumbers).toBeGreaterThan(100);
      expect(tally.byPlace).toBeGreaterThan(50);
      expect(tally.byUniqueContent + tally.lost).toBeGreaterThan(20);
    });
});

describe("bulkRows: the choice holds plan rows, never their places (X1, X2)", () => {
  const paste = "# Intro\na\n\n# Corpo\nb\n\n# Fim\nc";
  const base = {
    split: splitByHeadings(paste),
    joinLead: false,
    kind: "BookChapter" as const,
    parts: [] as { id: string; title: string; number: string; firstPage: null }[]
  };
  const show = (row: BulkRow) => [
    row.number,
    row.numberFrom,
    row.title,
    row.pages?.start ?? null,
    row.fromPlan
  ];
  const planA = [
    { number: "1", title: "Intro", pages: { start: "1" } },
    { number: "2", title: "Corpo", pages: { start: "10" } },
    { number: "3", title: "Fim", pages: { start: "20" } }
  ];
  const planB = [
    { number: "1", title: "Prefácio", pages: { start: "1" } },
    { number: "2", title: "Intro", pages: { start: "5" } },
    { number: "3", title: "Corpo", pages: { start: "10" } },
    { number: "4", title: "Fim", pages: { start: "20" } }
  ];

  it("a plan read again never moves a row onto another plan row (X1)", () => {
    const chosen = chooseNumbers({ ...base, plan: planA });
    expect(bulkRows({ ...base, plan: planA, chosen }).map(show)).toEqual([
      ["1", "plan", "Intro", "1", true],
      ["2", "plan", "Corpo", "10", true],
      ["3", "plan", "Fim", "20", true]
    ]);
    // Before any attempt the panel chooses again (X1 b): each title takes its own row of the new plan.
    expect(
      bulkRows({ ...base, plan: planB, chosen: chooseNumbers({ ...base, plan: planB }) }).map(show)
    ).toEqual([
      ["2", "plan", "Intro", "5", true],
      ["3", "plan", "Corpo", "10", true],
      ["4", "plan", "Fim", "20", true]
    ]);
    // After an attempt (frozen) the choice stays: a row keeps its plan row only while the plan holds
    // an equal one (X1 c); else its number and title, with no plan pages. Never "Prefácio".
    const frozen = Object.fromEntries(
      bulkRows({ ...base, plan: planA, chosen }).map((row) => [row.key, row.number!])
    );
    expect(bulkRows({ ...base, plan: planB, chosen, frozen }).map(show)).toEqual([
      ["1", "frozen", "Intro", null, false],
      ["2", "frozen", "Corpo", null, false],
      ["3", "frozen", "Fim", null, false]
    ]);
    // A plan that still holds the rows as chosen gives them back.
    expect(bulkRows({ ...base, plan: [...planA].reverse(), chosen, frozen }).map(show)).toEqual([
      ["1", "plan", "Intro", "1", true],
      ["2", "plan", "Corpo", "10", true],
      ["3", "plan", "Fim", "20", true]
    ]);
  });

  it("never shows a plan row of another title, whatever the choice says (X1 d)", () => {
    const wrong = {
      0: { number: "1", plan: { at: 0, row: { number: "1", title: "Prefácio" } }, fromPlan: true }
    };
    const [row] = bulkRows({ ...base, plan: planB, chosen: wrong });
    expect(row!.title).toBe("Intro");
    expect(row!.fromPlan).toBe(false);
    expect(row!.pages).toBeNull();
  });

  it("“mudar” with no change keeps the plan row, in every kind of plan (X2)", () => {
    const unnumbered = planA.map((row) => ({ title: row.title, pages: row.pages }));
    const oneKept = [
      { number: "1", title: "Intro" },
      { title: "Corpo", pages: { start: "10" } },
      { number: "3", title: "Fim" }
    ];
    const held = [{ id: "w", title: "Outro", number: "2", firstPage: null as null }];
    for (const [plan, parts, expected] of [
      [unnumbered, [], ["2", "plan", "Corpo", "10", true]],
      [oneKept, [], ["4", "free", "Corpo", "10", true]],
      [planA, held, ["4", "free", "Corpo", null, false]]
    ] as const) {
      const input = { ...base, plan: [...plan], parts: [...parts] };
      const chosen = chooseNumbers(input);
      const rows = bulkRows({ ...input, chosen });
      expect(show(rows[1]!)).toEqual(expected);
      const changed = bulkRows({ ...input, chosen, typed: { 1: rows[1]!.number! } });
      expect(changed.map(show)).toEqual(rows.map(show));
    }
  });

  it("a retry keeps the plan's spelling and pages on every row not yet saved (X2)", () => {
    const pasted = { ...base, split: splitByHeadings("# intro\na\n\n# corpo\nb") };
    for (const [plan, expected] of [
      [
        [
          { title: "Intro", pages: { start: "1" } },
          { title: "Corpo", pages: { start: "10" } }
        ],
        [
          ["1", "plan", "Intro", "1", true],
          ["2", "plan", "Corpo", "10", true]
        ]
      ],
      [
        [
          { number: "1", title: "Intro" },
          { title: "Corpo", pages: { start: "10" } }
        ],
        [
          ["1", "plan", "Intro", null, true],
          ["2", "free", "Corpo", "10", true]
        ]
      ]
    ] as const) {
      const input = { ...pasted, plan: [...plan] };
      const chosen = chooseNumbers(input);
      const first = bulkRows({ ...input, chosen });
      expect(first.map(show)).toEqual(expected);
      const frozen = Object.fromEntries(first.map((row) => [row.key, row.number!]));
      expect(bulkRows({ ...input, chosen, frozen }).map(show)).toEqual(expected);
    }
  });
});

describe("bulkRows: the choice is the plan row's place and content, never its title (Y1)", () => {
  const show = (row: BulkRow) => [
    row.number,
    row.numberFrom,
    row.title,
    row.pages?.start ?? null,
    row.fromPlan
  ];
  const input = (
    paste: string,
    plan: ContentsPlanEntry[],
    kind: "BookChapter" | "StandaloneArticle" = "BookChapter"
  ) => ({
    split: splitByHeadings(paste),
    joinLead: false,
    kind,
    plan,
    parts: [] as { id: string; title: string; number: string; firstPage: null }[]
  });
  const notas = (start: string) => ({ title: "Notas", pages: { start } });
  const rowsOf = (paste: string, plan: ContentsPlanEntry[]) => {
    const given = input(paste, plan);
    return bulkRows({ ...given, chosen: chooseNumbers(given) });
  };

  it("a plan that numbers no row, one title twice: the second takes its own row (probe U)", () => {
    const plan = [notas("1"), { title: "Corpo", pages: { start: "10" } }, notas("20")];
    expect(rowsOf("# Notas\na\n\n# Corpo\nb\n\n# Notas\nc", plan).map(show)).toEqual([
      ["1", "plan", "Notas", "1", true],
      ["2", "plan", "Corpo", "10", true],
      ["3", "plan", "Notas", "20", true]
    ]);
  });

  it("a numbered plan with two rows of one title kept with no number: each its own (probe M)", () => {
    const plan = [
      { number: "1", title: "Intro" },
      notas("5"),
      { number: "2", title: "Corpo", pages: { start: "10" } },
      notas("30")
    ];
    expect(rowsOf("# Notas\na\n\n# Corpo\nb\n\n# Notas\nc", plan).map(show)).toEqual([
      ["3", "free", "Notas", "5", true],
      ["2", "plan", "Corpo", "10", true],
      ["4", "free", "Notas", "30", true]
    ]);
  });

  const three = [
    notas("1"),
    { title: "Corpo", pages: { start: "10" } },
    notas("20"),
    { title: "Fim", pages: { start: "30" } },
    notas("40")
  ];

  it("one title three times in a plan that numbers none, pasted in order: each row its own pages", () => {
    expect(
      rowsOf("# Notas\na\n\n# Corpo\nb\n\n# Notas\nc\n\n# Fim\nd\n\n# Notas\ne", three).map(show)
    ).toEqual([
      ["1", "plan", "Notas", "1", true],
      ["2", "plan", "Corpo", "10", true],
      ["3", "plan", "Notas", "20", true],
      ["4", "plan", "Fim", "30", true],
      ["5", "plan", "Notas", "40", true]
    ]);
  });

  it("pasted in another order: the rows of that title take its plan rows in order", () => {
    // Order, not content, decides: three rows of one title, three plan rows of it with no number,
    // and a plan row holds no text to match against, so nothing else can.
    expect(
      rowsOf("# Notas\na\n\n# Notas\nb\n\n# Fim\nc\n\n# Notas\nd\n\n# Corpo\ne", three).map(show)
    ).toEqual([
      ["1", "plan", "Notas", "1", true],
      ["3", "plan", "Notas", "20", true],
      ["4", "plan", "Fim", "30", true],
      ["5", "plan", "Notas", "40", true],
      ["2", "plan", "Corpo", "10", true]
    ]);
  });

  it("after an attempt, the plan read with a row first: one equal row is found, two equal none", () => {
    const paste = "# Notas\na\n\n# Corpo\nb\n\n# Notas\nc\n\n# Fim\nd\n\n# Notas\ne";
    const prefacio = { title: "Prefácio", pages: { start: "0" } };
    const attempt = (plan: ContentsPlanEntry[]) => {
      const given = input(paste, plan);
      const chosen = chooseNumbers(given);
      const first = bulkRows({ ...given, chosen });
      const frozen = Object.fromEntries(first.map((row) => [row.key, row.number!]));
      // The plan is read again: `plan[place]` no longer equals any row's chosen content.
      return bulkRows({ ...given, plan: [prefacio, ...plan], chosen, frozen }).map(show);
    };
    // Distinct pages: each chosen row is the only one of its content, found where it moved.
    expect(attempt(three)).toEqual([
      ["1", "plan", "Notas", "1", true],
      ["2", "plan", "Corpo", "10", true],
      ["3", "plan", "Notas", "20", true],
      ["4", "plan", "Fim", "30", true],
      ["5", "plan", "Notas", "40", true]
    ]);
    // Three "Notas" equal in every field: none can be told apart, so none is shown; each row keeps
    // its number and its spelling, with no plan pages. "Corpo" and "Fim" are found.
    const same = three.map((row) => (row.title === "Notas" ? notas("5") : row));
    expect(attempt(same)).toEqual([
      ["1", "frozen", "Notas", null, false],
      ["2", "plan", "Corpo", "10", true],
      ["3", "frozen", "Notas", null, false],
      ["4", "plan", "Fim", "30", true],
      ["5", "frozen", "Notas", null, false]
    ]);
  });

  it("two rows equal in every field: the place tells them apart while the plan is unchanged", () => {
    const plan = [notas("5"), { title: "Corpo", pages: { start: "10" } }, notas("5")];
    expect(rowsOf("# Notas\na\n\n# Corpo\nb\n\n# Notas\nc", plan).map(show)).toEqual([
      ["1", "plan", "Notas", "5", true],
      ["2", "plan", "Corpo", "10", true],
      ["3", "plan", "Notas", "5", true]
    ]);
  });

  it("articles: an attempt, then the plan read with another “Editorial” first, moves no row (Z1)", () => {
    const editorial = (start: string) => ({ title: "Editorial", pages: { start } });
    const plan = [editorial("1"), editorial("20"), editorial("40")];
    const given = input(
      "# Editorial\na\n\n# Editorial\nb\n\n# Editorial\nc",
      plan,
      "StandaloneArticle"
    );
    const chosen = chooseNumbers(given);
    const pages = (rows: BulkRow[]) => rows.map((row) => [row.pages?.start ?? null, row.fromPlan]);
    expect(pages(bulkRows({ ...given, chosen }))).toEqual([
      ["1", true],
      ["20", true],
      ["40", true]
    ]);
    // The attempt saved the first row and stopped; the plan is read again with a row first.
    const parts = [{ id: "s0", title: "Editorial", number: "", firstPage: null }];
    const later = { ...given, parts, plan: [editorial("0"), ...plan] };
    expect(pages(bulkRows({ ...later, chosen }))).toEqual([
      ["1", true],
      ["20", true],
      ["40", true]
    ]);
    // The first plan row gone: the rows still find theirs; the saved one has none left.
    expect(pages(bulkRows({ ...later, plan: plan.slice(1), chosen }))).toEqual([
      [null, false],
      ["20", true],
      ["40", true]
    ]);
  });

  it("a number typed as the app's in value but not in spelling is a typed one (Z4)", () => {
    const plan = [
      { number: "I", title: "Intro" },
      { number: "II", title: "Corpo", pages: { start: "10" } }
    ];
    const given = input("# Corpo\na", plan);
    const chosen = chooseNumbers(given);
    expect(show(bulkRows({ ...given, chosen })[0]!)).toEqual(["II", "plan", "Corpo", "10", true]);
    expect(show(bulkRows({ ...given, chosen, typed: { 0: "II" } })[0]!)).toEqual([
      "II",
      "plan",
      "Corpo",
      "10",
      true
    ]);
    // Saved as typed, "2": its plan row and pages kept, no "do plano".
    expect(show(bulkRows({ ...given, chosen, typed: { 0: "2" } })[0]!)).toEqual([
      "2",
      "typed",
      "Corpo",
      "10",
      true
    ]);
  });

  it("a typed number two plan rows of the title have names neither (Y1, by value)", () => {
    const plan = [
      { number: "1", title: "Intro" },
      { number: "2", title: "Notas", pages: { start: "5" } },
      { number: "2", title: "Notas", pages: { start: "30" } }
    ];
    const given = input("# Notas\na\n\n# Intro\nb", plan);
    const chosen = chooseNumbers(given);
    expect(bulkRows({ ...given, chosen }).map(show)[0]).toEqual(["2", "plan", "Notas", "5", true]);
    // The second "Notas" is chosen a free number (2 is held by the first); typed "2", it names two
    // plan rows of its title with that value: none, never the first.
    const other = input("# Intro\na\n\n# Notas\nb\n\n# Notas\nc", plan);
    const rows = bulkRows({ ...other, chosen: chooseNumbers(other), typed: { 2: "2" } });
    expect(show(rows[2]!)).toEqual(["2", "typed", "Notas", null, false]);
  });

  it("a kind with no number: two rows of one title take its two plan rows in order", () => {
    const given = input("# Notas\na\n\n# Corpo\nb\n\n# Notas\nc", three, "StandaloneArticle");
    expect(bulkRows(given).map((row) => [row.title, row.pages?.start ?? null])).toEqual([
      ["Notas", "1"],
      ["Corpo", "10"],
      ["Notas", "20"]
    ]);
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
    // Pinned to its row by key (V1): the same row keeps it after the list changes.
    const frozen = bulkRows({
      split: splitByHeadings(text),
      joinLead: true,
      kind: "BookChapter",
      plan: container.plan,
      parts: parts.filter((part) => part.id !== parts[1]!.id),
      leadKey: rows[1]!.key
    });
    expect(frozen.map((row) => row.leadJoined)).toEqual([false, true]);
  });

  it("a taken number is flagged and blocks until changed: a written part's, or another row's (C12)", () => {
    const seven = parts.find((part) => part.number === "7")!;
    const text = "# Capítulo 7 — Repetido\na\n# Capítulo 10 — X\nb\n# Capítulo 10 — Y\nc";
    const rows = rowsOf(text);
    // W2, N2: each clash offers a free number no written part, row or plan slot holds (the plan's
    // slots are 1 to 12), the k-th clashing row the k-th one.
    // N1: a row holder is named with its key, so a sentence tells it from a row of its title.
    expect(rows.map((row) => row.clash)).toEqual([
      {
        kind: "written",
        title: seven.title,
        key: null,
        number: "7",
        otherStyle: false,
        free: "13"
      },
      { kind: "row", title: "Y", key: rows[2]!.key, number: "10", otherStyle: false, free: "14" },
      { kind: "row", title: "X", key: rows[1]!.key, number: "10", otherStyle: false, free: "15" }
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
 * A fake main written FROM main's code (T243 V9), each step citing the line it mirrors:
 * - content as main hashes it: `normalizeMarkdown` (packages/conversion/src/markdown-normalizer.ts:7-14,
 *   called at apps/desktop/src/main/services/ingestion-service.ts:171 and :307), compared as the
 *   normalized text (two equal sha256 of it, ingestion-service.ts:245 and :310); an empty text proves
 *   nothing (packages/db/src/repositories/sourceItemRepository.ts:170-174);
 * - `findDuplicate` (ingestion-service.ts:304-321): by content first (sourceItemRepository.ts:166-186,
 *   any type and parent), else by descriptor (sourceItemRepository.ts:207-240): the same type, the same
 *   parent when one is given (`is not distinct from`), and the title as `unaccent(lower(title))`
 *   (:222-227), newest first (`order by updated_at desc`);
 * - `createManual` (ingestion-service.ts:230-260, the persist at :905-940): the title in NFC (:906-908),
 *   the same match; `ignore` returns the match, `version` stores a new source and answers
 *   `duplicate: true` whenever a match existed.
 * Where the fake is kinder than main, said here: `unaccent` is Postgres' rules table (it also folds
 * ligatures such as "æ" and "ß"); the fake strips combining marks after NFD and lowers with
 * `toLowerCase`, so a title differing only in such a ligature matches in main and not here. An
 * identifier match (:228-232) is not mirrored: a part carries none (`descriptorIdentifierMap`,
 * ingestion-service.ts:1576-1590, names only books, issues, papers and articles). A source URI
 * (`descriptorSourceUri`, :1568-1570) is not mirrored: a pasted part has no `url`.
 */
function persistLikeMain() {
  // packages/conversion/src/markdown-normalizer.ts:7-14, as written there.
  const normalizeMarkdown = (markdown: string) => {
    const normalized = stripControlCharacters(markdown)
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{4,}/g, "\n\n\n")
      .trim();
    return normalized.length === 0 ? "" : `${normalized}\n`;
  };
  // sourceItemRepository.ts:222-227: unaccent(lower(title)).
  const foldTitle = (title: string) =>
    title
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{M}+/gu, "");
  const store: Array<{ id: string; title: string; text: string; parent: string; type?: string }> =
    [];
  const match = (
    descriptor: { type?: string; title: string; parentSourceItemId?: string },
    content: string
  ) => {
    const newestFirst = [...store].reverse();
    const hash = normalizeMarkdown(content);
    const byContent =
      hash === "" ? undefined : newestFirst.find((entry) => normalizeMarkdown(entry.text) === hash);
    return (
      byContent ??
      newestFirst.find(
        (entry) =>
          (entry.type ?? "BookChapter") === (descriptor.type ?? "BookChapter") &&
          entry.parent === (descriptor.parentSourceItemId ?? "") &&
          foldTitle(entry.title) === foldTitle(descriptor.title)
      ) ??
      null
    );
  };
  const findDuplicate = vi.fn(
    async ({ descriptor, content }: { descriptor: never; content: string }) => {
      const found = match(descriptor, content);
      return found ? { id: found.id, title: found.title, type: found.type ?? "BookChapter" } : null;
    }
  );
  const createManual = vi.fn(
    async (input: {
      descriptor: { type?: string; title: string; parentSourceItemId?: string };
      content: string;
      duplicatePolicy: string;
    }) => {
      // ingestion-service.ts:241: no text after normalizing is refused.
      if (!normalizeMarkdown(input.content).trim())
        throw new Error("errors.common.validationFailed");
      const descriptor = { ...input.descriptor, title: input.descriptor.title.normalize("NFC") };
      const found = match(descriptor, input.content);
      if (found && input.duplicatePolicy === "ignore")
        return { sourceItemId: found.id, duplicate: true } as unknown as IngestionResult;
      const id = `00000000-0000-4000-8000-0000000008${String(store.length + 1).padStart(2, "0")}`;
      store.push({
        id,
        title: descriptor.title,
        text: input.content.trim(),
        parent: descriptor.parentSourceItemId ?? "",
        ...(descriptor.type ? { type: descriptor.type } : {})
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

describe("the fake main matches as main does (T243 V9)", () => {
  it("content by normalizeMarkdown, titles folded by unaccent(lower()), type and parent kept", async () => {
    const main = persistLikeMain();
    main.store.push({
      id: "a",
      title: "Capítulo Único",
      text: "# Um\nTexto  \r\n\n\n\n\nfim",
      parent: "p"
    });
    // The same text up to the spaces before a line end, CRLF and blank runs: one content.
    expect(
      await main.findDuplicate({ descriptor: {} as never, content: "# Um\nTexto\n\n\nfim\n" })
    ).toMatchObject({ id: "a" });
    // Another text, the title differing only in case and accents, same type and parent: a match.
    expect(
      await main.findDuplicate({
        descriptor: {
          type: "BookChapter",
          title: "CAPITULO unico",
          parentSourceItemId: "p"
        } as never,
        content: "outro"
      })
    ).toMatchObject({ id: "a" });
    // Another parent, or another type: none.
    expect(
      await main.findDuplicate({
        descriptor: {
          type: "BookChapter",
          title: "Capítulo Único",
          parentSourceItemId: "q"
        } as never,
        content: "outro"
      })
    ).toBeNull();
    expect(
      await main.findDuplicate({
        descriptor: {
          type: "DocumentSection",
          title: "Capítulo Único",
          parentSourceItemId: "p"
        } as never,
        content: "outro"
      })
    ).toBeNull();
  });
});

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
    expect(duplicateOf(rows[1]!, {})).toEqual({ kind: "repeat", of: "Um", anchor: rows[0]!.key });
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
      [rows[1]!.key]: {
        answer: "skip" as const,
        of: { kind: "repeat" as const, of: "Um", anchor: rows[0]!.key }
      }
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

  it("a row left out on its clash creates nothing, holds no number, and is counted as kept (T243)", async () => {
    const main = persistLikeMain();
    const text = "# Capítulo 10 — X\na\n\n# Capítulo 10 — Y\nb\n\n# Capítulo 11 — Z\nc";
    const clashing = rowsOf(text);
    expect(clashing.map((row) => row.clash?.kind ?? null)).toEqual(["row", "row", null]);
    // "Deixar de fora" on the second: a skip with no duplicate behind it.
    const answers = { [clashing[1]!.key]: { answer: "skip" as const, of: null } };
    expect(isLeftOut(clashing[1]!, answers)).toBe(true);
    expect(isLeftOut(clashing[0]!, answers)).toBe(false);
    expect(duplicateOf(clashing[1]!, {}, answers)).toBeNull();
    const rows = bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan: container.plan,
      parts,
      skipped: new Set([clashing[1]!.key])
    });
    expect(rows.map((row) => row.clash)).toEqual([null, null, null]);
    const tally = bulkTally(rows, {}, {}, answers);
    expect(tally.toCreate.map((row) => row.index)).toEqual([0, 2]);
    expect(tally.clashes).toEqual([]);
    const result = await saveBulk(main.api as never, {
      container,
      parts,
      rows,
      mode: "storeOnly",
      statuses: {},
      answers
    });
    expect(main.store.map((entry) => entry.title)).toEqual(["X", "Z"]);
    expect(result.statuses[rows[1]!.key]).toEqual({ kind: "kept", id: null });
    expect(bulkTally(rows, result.statuses, {}, answers).missing).toEqual([]);
  });

  it("a repeat answered “Não criar” stays not created across a re-read and a retry (L1, the probe)", async () => {
    const main = persistLikeMain();
    const text = "# Zeta nova\ntexto igual\n\n# Beta nova\noutro\n\n# Zeta nova\ntexto igual";
    let rows = rowsOf(text);
    expect(rows[2]!.repeatOf).toEqual({ index: 0, title: "Zeta nova", key: rows[0]!.key });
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
      title: "Zeta nova",
      key: rows[0]!.key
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

/**
 * T243 round 2: the verifier's probes P1, P1b and P2 (round 1), each turned into the rule it broke.
 * Every one of them fails on the round-1 model (an answer kept on a left-out anchor, a repeat counted
 * of a row not created, a join that changed the row's key and dropped its leave-out).
 */
describe("bulkRows: a repeat's anchor is a row that will exist; a join changes no row (T243 R1, R2)", () => {
  /** A main that stores every createManual (version policy), as ingestion-service does. */
  const storing = () => {
    const store: Array<{ title: string; text: string }> = [];
    const createManual = vi.fn(
      async (input: { descriptor: { title: string }; content: string }) => {
        store.push({ title: input.descriptor.title, text: input.content.trim() });
        return {
          sourceItemId: `00000000-0000-4000-8000-0000000007${String(store.length).padStart(2, "0")}`,
          duplicate: false
        } as unknown as IngestionResult;
      }
    );
    const process = vi.fn(async () => ({ batchId: "b", queued: [] }));
    return { store, api: { ingestion: { createManual, process } } };
  };
  const skippedOf = (answers: Readonly<Record<string, FrozenAnswer>>) =>
    new Set(
      Object.entries(answers).flatMap(([key, each]) => (each.answer === "skip" ? [key] : []))
    );
  const written5 = [{ id: "w5", title: "Outro", number: "5", firstPage: null }];

  it("P1: leaving out the anchor drops the repeat's “Não criar”: the text is created, never kept as a copy of nothing (R1 c)", async () => {
    const text =
      "# Capítulo 5 — Notas\nX igual\n\n# Capítulo 5 — Notas\nX igual\n\n# Capítulo 6 — Fim\nY";
    const read = (answers: Readonly<Record<string, FrozenAnswer>>, typed = {}) =>
      bulkRows({
        split: splitByHeadings(text),
        joinLead: false,
        kind: "BookChapter",
        plan: null,
        parts: written5,
        typed,
        skipped: skippedOf(answers)
      });
    let rows = read({});
    expect(rows[1]!.repeatOf).toEqual({ index: 0, title: "Notas", key: rows[0]!.key });
    // "Não criar" on the repeat: frozen on its anchor, the first row, by key.
    const repeat = duplicateOf(rows[1]!, {}, {})!;
    expect(repeat).toEqual({ kind: "repeat", of: "Notas", anchor: rows[0]!.key });
    let change = setAnswer({}, rows[1]!, { answer: "skip", of: repeat });
    expect(change.released).toEqual([]);
    // Before the click the anchor's leave-out says what it does to the repeat (R1 d).
    expect(anchoredOn(change.answers, rows[0]!.key)).toEqual([rows[1]!.key]);
    // "Deixar de fora" on the anchor: the repeat's answer goes; it is an ordinary row, named as
    // released for the line that says why.
    change = setAnswer(change.answers, rows[0]!, { answer: "skip", of: null });
    expect(change.released).toEqual([rows[1]!.key]);
    expect(Object.keys(change.answers)).toEqual([rows[0]!.key]);
    rows = read(change.answers);
    expect(rows[1]!.repeatOf).toBeNull();
    expect(duplicateOf(rows[1]!, {}, change.answers)).toBeNull();
    expect(isSkipped(rows[1]!, change.answers)).toBe(false);
    // Now created, it clashes with the written 5 as any row would; given 7, it is sent.
    expect(rows[1]!.clash?.kind).toBe("written");
    rows = read(change.answers, { 1: "7" });
    expect(bulkTally(rows, {}, {}, change.answers).toCreate.map((row) => row.index)).toEqual([
      1, 2
    ]);
    const main = storing();
    await saveBulk(main.api as never, {
      container,
      parts: written5,
      rows,
      mode: "storeOnly",
      statuses: {},
      answers: change.answers
    });
    expect(main.store.map((entry) => entry.text)).toEqual([
      "# Capítulo 5 — Notas\nX igual",
      "# Capítulo 6 — Fim\nY"
    ]);
    // "Incluir de novo" on the anchor restores no answer: the repeat is a repeat again, at the default.
    const back = setAnswer(change.answers, rows[0]!, null);
    expect(back.answers).toEqual({});
    const again = read(back.answers);
    expect(again[1]!.repeatOf?.key).toBe(again[0]!.key);
    expect(isSkipped(again[1]!, back.answers)).toBe(false);
  });

  it("P1b: a row is a repeat only of a row that will be created; the status counts no other (R1 b)", () => {
    const text = "# Capítulo 5 — Notas\nX igual\n\n# Capítulo 5 — Notas\nX igual";
    const first = bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan: null,
      parts: written5
    });
    const answers = setAnswer({}, first[0]!, { answer: "skip", of: null }).answers;
    const rows = bulkRows({
      split: splitByHeadings(text),
      joinLead: false,
      kind: "BookChapter",
      plan: null,
      parts: written5,
      skipped: skippedOf(answers)
    });
    expect(rows[1]!.repeatOf).toBeNull();
    expect(duplicateOf(rows[1]!, {}, answers)).toBeNull();
    const tally = bulkTally(rows, {}, {}, answers);
    expect(tally.duplicates).toEqual([]);
    expect(tally.toCreate.map((row) => row.index)).toEqual([1]);
    expect(rows[1]!.clash?.kind).toBe("written");
  });

  it("P2: joining the lead keeps every row's key, its leave-out and its number; the lead goes to the first row created (R2)", async () => {
    const text = "Texto antes.\n\n# Capítulo 10 — X\na\n\n# Capítulo 10 — Y\nb";
    const split = splitByHeadings(text);
    const base = { split, kind: "BookChapter" as const, plan: null, parts: [] as never[] };
    const typed = { 1: "11" };
    let rows = bulkRows({ ...base, joinLead: false, typed });
    const answers = setAnswer({}, rows[0]!, { answer: "skip", of: null }).answers;
    rows = bulkRows({ ...base, joinLead: false, typed, skipped: skippedOf(answers) });
    // "Juntar": the first row that will be created is Y (X is left out), pinned by its key.
    const leadKey = leadCandidate({ ...base, joinLead: true, skipped: skippedOf(answers) });
    expect(leadKey).toBe(rows[1]!.key);
    const joined = bulkRows({
      ...base,
      joinLead: true,
      typed,
      leadKey,
      skipped: skippedOf(answers)
    });
    expect(joined.map((row) => row.key)).toEqual(rows.map((row) => row.key));
    expect(isLeftOut(joined[0]!, answers)).toBe(true);
    expect(joined.map((row) => [row.number, row.leadJoined])).toEqual([
      ["10", false],
      ["11", true]
    ]);
    const main = storing();
    await saveBulk(main.api as never, {
      container,
      parts: [],
      rows: joined,
      mode: "storeOnly",
      statuses: {},
      answers
    });
    expect(main.store.map((entry) => [entry.title, entry.text])).toEqual([
      ["Y", "Texto antes.\n\n# Capítulo 10 — Y\nb"]
    ]);
  });

  it("a join whose row is then left out is undone, never moved to the next row (R2)", () => {
    const text = "Texto antes.\n\n# Capítulo 10 — X\na\n\n# Capítulo 11 — Y\nb";
    const split = splitByHeadings(text);
    const base = { split, kind: "BookChapter" as const, plan: null, parts: [] as never[] };
    const leadKey = leadCandidate({ ...base, joinLead: true });
    const rows = bulkRows({ ...base, joinLead: true, leadKey });
    expect(rows.map((row) => row.leadJoined)).toEqual([true, false]);
    const answers = setAnswer({}, rows[0]!, { answer: "skip", of: null }).answers;
    const after = bulkRows({ ...base, joinLead: true, leadKey, skipped: skippedOf(answers) });
    expect(after.map((row) => row.leadJoined)).toEqual([false, false]);
    expect(after.map((row) => row.key)).toEqual(rows.map((row) => row.key));
  });

  it("a part this paste saved answers the row that saved it, not the first row of its title (T243)", () => {
    // Two rows "Notas"; the first is answered "Não criar", the second is saved as 6. Read back, the
    // part is the second row's: the first stays not created, the second keeps its number.
    const text = "# Notas\num\n\n# Notas\ndois";
    const split = splitByHeadings(text);
    const first = bulkRows({ split, joinLead: false, kind: "BookChapter", plan: null, parts: [] });
    const saved = { [first[1]!.key]: "s2" };
    const parts = [{ id: "s2", title: "Notas", number: "6", firstPage: null }];
    const rows = bulkRows({
      split,
      joinLead: false,
      kind: "BookChapter",
      plan: null,
      parts,
      saved,
      skipped: new Set([first[0]!.key])
    });
    expect(rows.map((row) => row.existing?.id ?? null)).toEqual([null, "s2"]);
    expect(rows[1]!.number).toBe("6");
  });
});

describe("the parts tab's line for a kept paste (T243 R5)", () => {
  it("names the chapters still missing while their numbers are free; once one is taken, only counts", () => {
    const left = [
      { number: "3", title: "Três" },
      { number: "4", title: "Quatro" }
    ];
    expect(keptSaying(left, [{ number: "2", title: "Dois" }])).toEqual({
      names: ["3", "4"],
      count: 2
    });
    // Chapter 3 written meanwhile (another paste, the single composer): no name is said any more.
    expect(
      keptSaying(left, [
        { number: "2", title: "Dois" },
        { number: "03", title: "Outro" }
      ])
    ).toEqual({ names: null, count: 2 });
    // An article (no number) is named while no written part has its title.
    const article = [{ number: null, title: "Editorial" }];
    expect(keptSaying(article, [])).toEqual({ names: ["Editorial"], count: 1 });
    expect(keptSaying(article, [{ number: null, title: "editorial" }])).toEqual({
      names: null,
      count: 1
    });
  });
});

/**
 * T243 round 3: the verifier's findings on 59a17799 (V1, V2, V3, V5) and the ruling R7, each a rule
 * of the model's own functions; every test here fails on the round-2 model.
 */
describe("the lead's join, the repeats and the kept line (T243 V1, V2, V3, R7, V5)", () => {
  const split = (text: string) => splitByHeadings(text);
  const skippedOf = (answers: Readonly<Record<string, FrozenAnswer>>) =>
    new Set(
      Object.entries(answers).flatMap(([key, each]) => (each.answer === "skip" ? [key] : []))
    );

  it("V1: a written part answering the pinned row undoes the join, said; the row back, nothing is joined again", () => {
    const text = "Antes de tudo.\n\n# Alfa\nTexto alfa.\n\n# Beta\nTexto beta.";
    const base = { split: split(text), kind: "BookChapter" as const, plan: null };
    let lead = joinLeadTo({ ...base, joinLead: true, parts: [] });
    let rows = bulkRows({ ...base, parts: [], ...leadInput(lead) });
    expect(leadOf(lead, rows, {}, true)).toMatchObject({ kind: "joined", row: { title: "Alfa" } });
    // Another panel writes "Alfa": the list read again answers the pinned row.
    const alfa = [{ id: "w-alfa", title: "Alfa", number: "1", firstPage: null }];
    rows = bulkRows({ ...base, parts: alfa, ...leadInput(lead) });
    expect(rows.some((row) => row.leadJoined)).toBe(false);
    expect(leadOf(lead, rows, {}, true)).toMatchObject({
      kind: "undone",
      why: "written",
      row: { title: "Alfa" }
    });
    lead = settleLead(lead, rows);
    expect(lead).toEqual({ pin: null, undone: rows[0]!.key });
    // The part deleted: "Alfa" is to be created again; the join is not made again by itself.
    rows = bulkRows({ ...base, parts: [], ...leadInput(lead) });
    expect(rows.some((row) => row.leadJoined)).toBe(false);
    lead = settleLead(lead, rows);
    expect(lead).toEqual(leadApart);
    expect(leadOf(lead, rows, {}, true)).toMatchObject({
      kind: "apart",
      candidate: { title: "Alfa" }
    });
  });

  it("V1: a row left out under the join undoes it in the same step; taken back, nothing more is said or joined", () => {
    const text = "Antes.\n\n# Alfa\nA.\n\n# Beta\nB.";
    const base = { split: split(text), kind: "BookChapter" as const, plan: null, parts: [] };
    let choices: PasteChoices = { ...noChoices, lead: joinLeadTo({ ...base, joinLead: true }) };
    let rows = bulkRows({ ...base, ...leadInput(choices.lead) });
    choices = answerOn(choices, rows[0]!, { answer: "skip", of: null }).choices;
    expect(choices.lead).toEqual({ pin: null, undone: rows[0]!.key });
    rows = bulkRows({ ...base, ...leadInput(choices.lead), skipped: skippedOf(choices.answers) });
    expect(leadOf(choices.lead, rows, choices.answers, true)).toMatchObject({
      kind: "undone",
      why: "leftOut"
    });
    choices = answerOn(choices, rows[0]!, null).choices;
    rows = bulkRows({ ...base, ...leadInput(choices.lead), skipped: skippedOf(choices.answers) });
    expect(choices.lead).toEqual(leadApart);
    expect(rows.some((row) => row.leadJoined)).toBe(false);
    // A new split drops a join outright.
    expect(atNewSplit().lead).toEqual(leadApart);
  });

  it("V1: a row this paste saved with the lead keeps it when read back as written", () => {
    const text = "Antes.\n\n# Alfa\nA.\n\n# Beta\nB.";
    const base = { split: split(text), kind: "BookChapter" as const, plan: null };
    const lead = joinLeadTo({ ...base, joinLead: true, parts: [] });
    const first = bulkRows({ ...base, parts: [], ...leadInput(lead) });
    const saved = { [first[0]!.key]: "s-alfa" };
    const parts = [{ id: "s-alfa", title: "Alfa", number: "1", firstPage: null }];
    const rows = bulkRows({ ...base, parts, saved, ...leadInput(lead) });
    expect(rows[0]).toMatchObject({ leadJoined: true, joinable: true, existing: { id: "s-alfa" } });
    expect(settleLead(lead, rows)).toBe(lead);
  });

  it("V2: “Não criar” on a row that anchors another's “Não criar” releases it, said on its row, asked again on its new anchor", () => {
    const text = "# Notas\nX igual.\n\n# Notas\nX igual.\n\n# Notas\nX igual.";
    const base = {
      split: split(text),
      joinLead: false,
      kind: "BookChapter" as const,
      plan: null,
      parts: []
    };
    const read = (choices: PasteChoices) =>
      bulkRows({ ...base, skipped: skippedOf(choices.answers) });
    let choices = noChoices;
    let rows = read(choices);
    // A left out: B anchors the text; "Não criar" on C, anchored on B.
    choices = answerOn(choices, rows[0]!, { answer: "skip", of: null }).choices;
    rows = read(choices);
    expect(rows[2]!.repeatOf?.key).toBe(rows[1]!.key);
    choices = answerOn(choices, rows[2]!, {
      answer: "skip",
      of: duplicateOf(rows[2]!, {}, choices.answers)
    }).choices;
    // A taken back: B repeats A, C's answer still on B.
    choices = answerOn(choices, rows[0]!, null).choices;
    rows = read(choices);
    expect(anchoredOn(choices.answers, rows[1]!.key)).toEqual([rows[2]!.key]);
    // "Não criar" on B: C's answer goes (B will not exist), C says why, and is a repeat of A.
    choices = answerOn(choices, rows[1]!, {
      answer: "skip",
      of: duplicateOf(rows[1]!, {}, choices.answers)
    }).choices;
    rows = read(choices);
    expect(choices.answers[rows[2]!.key]).toBeUndefined();
    expect(releasedBy(choices, rows, rows[2]!)?.key).toBe(rows[1]!.key);
    expect(rows[2]!.repeatOf?.key).toBe(rows[0]!.key);
    expect(duplicateOf(rows[2]!, {}, choices.answers)).toMatchObject({
      kind: "repeat",
      anchor: rows[0]!.key
    });
    expect(isSkipped(rows[2]!, choices.answers)).toBe(false);
    // Answered again, the line goes.
    choices = answerOn(choices, rows[2]!, {
      answer: "create",
      of: duplicateOf(rows[2]!, {}, choices.answers)!
    }).choices;
    expect(releasedBy(choices, rows, rows[2]!)).toBeNull();
  });

  it("V3: a row taken back after an attempt repeats the copy the attempt saved, with the ordinary choice", () => {
    const text = "# Notas\nX igual.\n\n# Notas\nX igual.\n\n# Fim\nY.";
    const base = { split: split(text), joinLead: false, kind: "BookChapter" as const, plan: null };
    const first = bulkRows({ ...base, parts: [] });
    // The second copy was saved by this paste (the first was left out then taken back).
    const saved = { [first[1]!.key]: "s-2" };
    for (const parts of [[], [{ id: "s-2", title: "Notas", number: "2", firstPage: null }]]) {
      const rows = bulkRows({ ...base, parts, saved });
      expect(rows[0]!.repeatOf?.key, `read back: ${parts.length > 0}`).toBe(rows[1]!.key);
      expect(rows[1]!.repeatOf).toBeNull();
      expect(duplicateOf(rows[0]!, {}, {})).toMatchObject({ kind: "repeat", anchor: rows[1]!.key });
    }
  });

  it("R7: repeats compare a row's own text: joining or separating the lead changes no repeat, no answer, no count", () => {
    const text = "Antes.\n\n# Notas\nX igual.\n\n# Notas\nX igual.";
    const base = { split: split(text), kind: "BookChapter" as const, plan: null, parts: [] };
    const apart = bulkRows({ ...base, joinLead: false });
    const lead = joinLeadTo({ ...base, joinLead: true });
    const joined = bulkRows({ ...base, ...leadInput(lead) });
    expect(joined[0]!.leadJoined).toBe(true);
    expect(joined[0]!.text).not.toBe(apart[0]!.text);
    expect(joined.map((row) => row.repeatOf?.key ?? null)).toEqual(
      apart.map((row) => row.repeatOf?.key ?? null)
    );
    expect(joined[1]!.repeatOf?.key).toBe(joined[0]!.key);
    expect(bulkTally(joined, {}).duplicates.map((row) => row.key)).toEqual(
      bulkTally(apart, {}).duplicates.map((row) => row.key)
    );
  });

  it("V5: the kept line decides “this number is free” by the plan's slot rule, not by digits", () => {
    // The verifier's probe (R5-ROMAN): one sequence here, so "IV" and "iv" are one slot.
    const written = [
      { number: "III", title: "Três" },
      { number: "iv", title: "Outro" }
    ];
    expect(keptSaying([{ number: "IV", title: "Quatro" }], written)).toEqual({
      names: null,
      count: 1
    });
    // A plan with both sequences: roman front matter "iv" and chapter 4 are two slots.
    expect(
      keptSaying(
        [{ number: "4", title: "Quatro" }],
        [{ number: "iv", title: "Prefácio" }],
        ["i", "iv", "1", "4"]
      )
    ).toEqual({ names: ["4"], count: 1 });
    expect(
      keptSaying([{ number: "4", title: "Quatro" }], [{ number: "iv", title: "Prefácio" }])
    ).toEqual({ names: null, count: 1 });
  });

  it("M1 (r3b): a released line is said only while its anchor will not be created; created again, the row is an ordinary repeat, asked again", () => {
    // The verifier's RELEASED-STALE: B “Não criar” on A; A “Não criar” on the Library (B released,
    // said); A “Criar aqui mesmo assim”: A is created, so the line goes and B is A's repeat again,
    // with no answer (its old “Não criar” is not restored).
    const text = "# Notas\nX igual.\n\n# Notas\nX igual.\n\n# Fim\nY.";
    const base = {
      split: split(text),
      joinLead: false,
      kind: "BookChapter" as const,
      plan: null,
      parts: []
    };
    const read = (choices: PasteChoices) =>
      bulkRows({ ...base, skipped: skippedOf(choices.answers) });
    const library = {
      kind: "library" as const,
      found: { id: "lib", title: "Notas antigas", parentTitle: null }
    };
    let choices = noChoices;
    let rows = read(choices);
    choices = answerOn(choices, rows[1]!, {
      answer: "skip",
      of: duplicateOf(rows[1]!, {}, {})
    }).choices;
    choices = answerOn(choices, rows[0]!, { answer: "skip", of: library }).choices;
    rows = read(choices);
    expect(releasedBy(choices, rows, rows[1]!)?.key).toBe(rows[0]!.key);
    choices = answerOn(choices, rows[0]!, { answer: "create", of: library }).choices;
    rows = read(choices);
    expect(choices.released).toEqual({});
    expect(releasedBy(choices, rows, rows[1]!)).toBeNull();
    expect(choices.answers[rows[1]!.key]).toBeUndefined();
    expect(rows[1]!.repeatOf?.key).toBe(rows[0]!.key);
    // Not created again by the old release: A “Não criar” once more releases nothing (B has no answer).
    choices = answerOn(choices, rows[0]!, { answer: "skip", of: library }).choices;
    rows = read(choices);
    expect(releasedBy(choices, rows, rows[1]!)).toBeNull();
  });

  it("M1 (r3b): a row answered again keeps no release, and a line is never read against the row's own answer (mutants x1, x5)", () => {
    const text = "# Notas\nX igual.\n\n# Notas\nX igual.\n\n# Notas\nX igual.";
    const base = {
      split: split(text),
      joinLead: false,
      kind: "BookChapter" as const,
      plan: null,
      parts: []
    };
    const read = (choices: PasteChoices) =>
      bulkRows({ ...base, skipped: skippedOf(choices.answers) });
    let choices = noChoices;
    let rows = read(choices);
    // C “Não criar” on B... B is a repeat of A: C repeats A first; leave A out so C repeats B.
    choices = answerOn(choices, rows[0]!, { answer: "skip", of: null }).choices;
    rows = read(choices);
    choices = answerOn(choices, rows[2]!, {
      answer: "skip",
      of: duplicateOf(rows[2]!, {}, choices.answers)
    }).choices;
    choices = answerOn(choices, rows[1]!, { answer: "skip", of: null }).choices;
    rows = read(choices);
    expect(choices.released).toEqual({ [rows[2]!.key]: rows[1]!.key });
    // C answered again (left out itself): its release is consumed, not kept for later.
    choices = answerOn(choices, rows[2]!, { answer: "skip", of: null }).choices;
    expect(choices.released).toEqual({});
    // The line reads the row's own answer first, whatever the record holds.
    rows = read(choices);
    const stale: PasteChoices = { ...choices, released: { [rows[2]!.key]: rows[1]!.key } };
    expect(releasedBy(stale, rows, rows[2]!)).toBeNull();
  });

  it("m1 (r3b): a heading-level switch takes every answer, release, leave-out and the join with the old split", () => {
    const text = "# P\n# P\n## B\n# P\n## C\nx\n# P\n## C\nx";
    const at = (level: number) => splitByHeadings(text, level);
    const read = (level: number, choices: PasteChoices) =>
      bulkRows({
        split: at(level),
        joinLead: false,
        kind: "BookChapter",
        plan: null,
        parts: [],
        skipped: skippedOf(choices.answers)
      });
    let choices = noChoices;
    let rows = read(2, choices);
    choices = answerOn(choices, rows[2]!, {
      answer: "skip",
      of: duplicateOf(rows[2]!, {}, {})
    }).choices;
    choices = answerOn(choices, rows[0]!, { answer: "skip", of: null }).choices;
    expect(Object.keys(choices.answers)).toHaveLength(2);
    // The key of “## C” (2nd copy) survives the switch; the row it repeated does not.
    const keysAfter = read(1, noChoices).map((row) => row.key);
    expect(keysAfter).toContain(rows[2]!.key);
    const answered = choices.answers[rows[2]!.key]!.of;
    expect(answered?.kind).toBe("repeat");
    expect(keysAfter).not.toContain(answered?.kind === "repeat" ? answered.anchor : null);
    choices = atNewSplit();
    expect(choices).toEqual(noChoices);
    rows = read(1, choices);
    // Nothing frozen names a key the new split does not have; no row is kept as a copy of nothing.
    for (const row of rows) expect(isSkipped(row, choices.answers)).toBe(false);
  });

  it("x4 (r3b): “Juntar a …” names the row the click joins, never a row left out", () => {
    const text = "Antes.\n\n# Alfa\nA.\n\n# Beta\nB.\n\n# Gama\nG.";
    const base = { split: split(text), kind: "BookChapter" as const, plan: null, parts: [] };
    let choices = noChoices;
    let rows = bulkRows({ ...base, joinLead: false });
    choices = answerOn(choices, rows[0]!, { answer: "skip", of: null }).choices;
    const skipped = skippedOf(choices.answers);
    rows = bulkRows({ ...base, joinLead: false, skipped });
    const view = leadOf(choices.lead, rows, choices.answers, true);
    expect(view).toMatchObject({ kind: "apart", candidate: { title: "Beta" } });
    const pin = joinLeadTo({ ...base, joinLead: true, skipped }).pin;
    expect(view.kind === "apart" ? view.candidate?.key : null).toBe(pin);
  });

  it("x7 (r3b): “Juntar” never pins a row a written part answers; it names and joins the next one", () => {
    const text = "Antes.\n\n# Alfa\nA.\n\n# Beta\nB.";
    const parts = [{ id: "w-alfa", title: "Alfa", number: "1", firstPage: null }];
    const base = { split: split(text), kind: "BookChapter" as const, plan: null, parts };
    const rows = bulkRows({ ...base, joinLead: false });
    const lead = joinLeadTo({ ...base, joinLead: true });
    expect(lead.pin).toBe(rows[1]!.key);
    expect(leadOf(leadApart, rows, {}, true)).toMatchObject({
      kind: "apart",
      candidate: { key: lead.pin }
    });
    const joined = bulkRows({ ...base, ...leadInput(lead) });
    expect(joined.map((row) => row.leadJoined)).toEqual([false, true]);
  });

  it("point 6 (r3b): a row not created whose number the others skip leaves it free, named; no number moves", () => {
    const parts = Array.from({ length: 12 }, (_, at) => ({
      id: `w${at + 1}`,
      title: `Escrito ${at + 1}`,
      number: String(at + 1),
      firstPage: null
    }));
    const base = {
      split: split("# A\na.\n\n# B\nb.\n\n# C\nc.\n\n# D\nd."),
      joinLead: false,
      kind: "BookChapter" as const,
      plan: null,
      parts
    };
    const chosen = chooseNumbers(base);
    const plain = bulkRows({ ...base, chosen });
    expect(freedNumbers({ ...base, chosen }, plain)).toEqual(new Map());
    // B (14) not created: 13, 15, 16 are created, 14 is free.
    const skipB = new Set([plain[1]!.key]);
    const rows = bulkRows({ ...base, chosen, skipped: skipB });
    expect(rows.map((row) => row.number)).toEqual(["13", "14", "15", "16"]);
    expect(freedNumbers({ ...base, chosen, skipped: skipB }, rows)).toEqual(
      new Map([[plain[1]!.key, "14"]])
    );
    // D (16), the last, not created: no hole, nothing said.
    const skipD = new Set([plain[3]!.key]);
    expect(
      freedNumbers(
        { ...base, chosen, skipped: skipD },
        bulkRows({ ...base, chosen, skipped: skipD })
      )
    ).toEqual(new Map());
    // B's 14 typed on C: 14 is held, not free.
    const typed = bulkRows({ ...base, chosen, skipped: skipB, typed: { 2: "14" } });
    expect(freedNumbers({ ...base, chosen, skipped: skipB, typed: { 2: "14" } }, typed)).toEqual(
      new Map()
    );
  });
});
