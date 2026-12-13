import { describe, expect, it, vi } from "vitest";
import type { ContentsPlanEntry } from "@app/domain";
import { createTranslator } from "@app/i18n";

import type { SourceDetail } from "../../../../../shared/ipc";
import type { LibraryPart } from "../../../../../shared/ipc-library";
import type { ContainerType } from "../../import/composer/part-rules";
import { workbenchPlanStorageKey } from "../../import/composer/recents";
import {
  changedOrder,
  orderParts,
  orderOutcomeText,
  orderStopOf,
  partNeighbours,
  partsTabLabel,
  partStateOf,
  partTarget,
  pagesText,
  rowName,
  rowStateWord,
  saveSequence,
  sharedNumbers,
  sharedText,
  showsPartsWorkbench,
  stateHelp,
  targetLabel,
  workbenchCounts,
  workbenchRows,
  type ContainerDraft,
  type OrderEdit,
  type WorkbenchRow
} from "./parts-model";
import { readContainerPlan } from "./plan-source";
import { summaryRefreshRequest } from "./summary-refresh";
import { saveOrderEdits } from "./use-workbench";
import { WorkbenchController, type WorkbenchApi } from "./workbench-controller";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 9, minute)).toISOString();

function part(n: number, overrides: Partial<LibraryPart> = {}): LibraryPart {
  return {
    id: uuid(n),
    title: `Part ${n}`,
    type: "BookChapter",
    structurePosition: null,
    number: String(n),
    firstPage: null,
    noteCount: 3,
    processingStatus: "succeeded",
    createdAt: at(n),
    updatedAt: at(n + 30),
    ...overrides
  };
}

const plan = (count: number): ContentsPlanEntry[] =>
  Array.from({ length: count }, (_, index) => ({
    number: String(index + 1),
    title: `Planned ${index + 1}`,
    pages: { start: String(index * 10 + 1), end: String(index * 10 + 9) }
  }));

function rowsOf(input: {
  type?: ContainerType;
  parts: LibraryPart[];
  plan?: ContentsPlanEntry[] | null;
  draft?: ContainerDraft | null;
  truncated?: boolean;
}) {
  const type = input.type ?? "Book";
  const target = partTarget({
    type,
    parts: input.parts,
    plan: input.plan ?? null,
    draft: input.draft ?? null,
    truncated: input.truncated ?? false
  });
  return {
    target,
    rows: workbenchRows({ type, parts: input.parts, plan: input.plan ?? null, target })
  };
}

const labels = (rows: readonly WorkbenchRow[]) =>
  rows.map((row) =>
    row.kind === "part" ? `w:${row.number ?? row.title}` : `p:${row.number ?? row.title}`
  );

describe("where a container shows its workbench (T241 round 2, D1)", () => {
  it("shows it with a part, with a plan, or without text of its own; never for an article imported whole", () => {
    expect(showsPartsWorkbench({ partCount: 1, hasPlan: false, hasOwnText: true })).toBe(true);
    expect(showsPartsWorkbench({ partCount: 0, hasPlan: true, hasOwnText: true })).toBe(true);
    expect(showsPartsWorkbench({ partCount: 0, hasPlan: false, hasOwnText: false })).toBe(true);
    expect(showsPartsWorkbench({ partCount: 0, hasPlan: false, hasOwnText: true })).toBe(false);
  });

  it("waits for the parts' read before showing it to a container with its own text and no plan", () => {
    expect(showsPartsWorkbench({ partCount: null, hasPlan: false, hasOwnText: true })).toBe(false);
    expect(showsPartsWorkbench({ partCount: null, hasPlan: true, hasOwnText: true })).toBe(true);
    expect(showsPartsWorkbench({ partCount: null, hasPlan: false, hasOwnText: false })).toBe(true);
  });
});

describe("the parts model: order", () => {
  it("orders by the number's value, roman numerals included, not by the text", () => {
    const parts = [part(1, { number: "10" }), part(2, { number: "9" }), part(3, { number: "2" })];
    expect(orderParts(parts, "chapters").map((row) => row.number)).toEqual(["2", "9", "10"]);
    const roman = [part(1, { number: "X" }), part(2, { number: "IX" }), part(3, { number: "II" })];
    expect(orderParts(roman, "chapters").map((row) => row.number)).toEqual(["II", "IX", "X"]);
  });

  it("puts roman front matter before the digit chapters: two sequences (T242 K5)", () => {
    const parts = [part(1, { number: "10" }), part(2, { number: "IX" }), part(3, { number: "2" })];
    expect(orderParts(parts, "chapters").map((row) => row.number)).toEqual(["IX", "2", "10"]);
  });

  it("shows a plan of i to iii then 1 to 5 whole, each sequence on its own slots (T242 K5)", () => {
    const plan = [
      { number: "i", title: "Prefácio" },
      { number: "ii", title: "Agradecimentos" },
      { number: "iii", title: "Introdução" },
      ...["1", "2", "3", "4", "5"].map((number) => ({ number, title: `Capítulo ${number}` }))
    ];
    const parts = [
      part(1, { number: "1", title: "Capítulo 1" }),
      part(2, { number: "i", title: "Prefácio" })
    ];
    const target = partTarget({ type: "Book", parts, plan, draft: null });
    expect(target.number).toBe("ii");
    const rows = workbenchRows({ type: "Book", parts, plan, target });
    expect(labels(rows)).toEqual(["w:i", "p:ii", "p:iii", "w:1", "p:2", "p:3", "p:4", "p:5"]);
    expect(rows.find((row) => row.kind === "planned" && row.next)?.number).toBe("ii");
  });

  it("in a plan of digits, a chapter written “IX” fills the plan's 9 and sorts as nine (T242 L4c)", () => {
    const plan = ["8", "9", "10"].map((number) => ({ number, title: `Capítulo ${number}` }));
    const parts = [
      part(1, { number: "8", title: "Capítulo 8" }),
      part(2, { number: "IX", title: "Nove" })
    ];
    const target = partTarget({ type: "Book", parts, plan, draft: null });
    expect(target.number).toBe("10");
    const rows = workbenchRows({ type: "Book", parts, plan, target });
    expect(labels(rows)).toEqual(["w:8", "w:IX", "p:10"]);
  });

  it("puts a label that is not a number after the numbered parts, then unnumbered by position", () => {
    const parts = [
      part(1, { number: "Prefácio", structurePosition: 0 }),
      part(2, { number: "3" }),
      part(3, { number: null, structurePosition: 5 }),
      part(4, { number: "1" })
    ];
    expect(orderParts(parts, "chapters").map((row) => row.number)).toEqual([
      "1",
      "3",
      "Prefácio",
      null
    ]);
  });

  it("breaks a tie on one number by position, then by creation", () => {
    const parts = [
      part(1, { number: "4", structurePosition: 9, createdAt: at(1) }),
      part(2, { number: "4", structurePosition: 2, createdAt: at(2) }),
      part(3, { number: "4", structurePosition: null, createdAt: at(0) }),
      part(4, { number: "4", structurePosition: null, createdAt: at(5) })
    ];
    expect(orderParts(parts, "chapters").map((row) => row.id)).toEqual([
      uuid(2),
      uuid(1),
      uuid(3),
      uuid(4)
    ]);
  });

  it("orders articles by their first page, then by creation, whatever their number", () => {
    const parts = [
      part(1, { type: "StandaloneArticle", number: "1", firstPage: "40" }),
      part(2, { type: "StandaloneArticle", number: "2", firstPage: null, createdAt: at(0) }),
      part(3, { type: "StandaloneArticle", number: "3", firstPage: "7" })
    ];
    expect(orderParts(parts, "articles").map((row) => row.id)).toEqual([uuid(3), uuid(1), uuid(2)]);
  });
});

describe("the parts model: planned rows", () => {
  it("derives the free plan rows beside the written parts, in the plan's order", () => {
    const { rows, target } = rowsOf({
      parts: [part(1, { title: "Planned 1" }), part(3, { title: "Planned 3" })],
      plan: plan(4)
    });
    expect(labels(rows)).toEqual(["w:1", "p:2", "w:3", "p:4"]);
    expect(target).toMatchObject({ number: "2", title: "Planned 2", draft: null });
    const next = rows.find((row) => row.kind === "planned" && row.next);
    expect(next).toMatchObject({ number: "2", firstPage: "11", lastPage: "19" });
    expect(workbenchCounts(rows, true)).toEqual({
      written: 2,
      total: 4,
      generating: 0,
      drafts: 0,
      hasPlan: true,
      truncated: false
    });
  });

  it("frees a slot when its part is renumbered, and takes the new one", () => {
    const before = rowsOf({ parts: [part(1), part(2, { title: "Moved" })], plan: plan(3) });
    expect(labels(before.rows)).toEqual(["w:1", "w:2", "p:3"]);
    const after = rowsOf({
      parts: [part(1), part(2, { title: "Moved", number: "3" })],
      plan: plan(3)
    });
    expect(labels(after.rows)).toEqual(["w:1", "p:2", "w:3"]);
    expect(after.target.number).toBe("2");
  });

  it("numbers a plan row without its own number by its place in the plan", () => {
    const entries: ContentsPlanEntry[] = [{ title: "Um" }, { title: "Dois" }, { title: "Três" }];
    const { rows } = rowsOf({ parts: [part(1, { title: "Um" })], plan: entries });
    expect(labels(rows)).toEqual(["w:1", "p:2", "p:3"]);
  });

  it("keeps a row saved “sem número” in a numbered plan without a number, in its place (T242 G2)", () => {
    const entries: ContentsPlanEntry[] = [
      { title: "Prefácio" },
      { number: "1", title: "Um" },
      { number: "2", title: "Dois" },
      { title: "Notas" }
    ];
    // Chapter 1 written: "Prefácio" is never hidden by it, nor numbered 1.
    const { rows, target } = rowsOf({ parts: [part(1, { title: "Um" })], plan: entries });
    expect(labels(rows)).toEqual(["p:Prefácio", "w:1", "p:2", "p:Notas"]);
    expect(target.number).toBe("2");
    // "Notas" is never proposed as chapter 3 by its place.
    const all = rowsOf({
      parts: [part(1, { title: "Um" }), part(2, { title: "Dois" })],
      plan: entries
    });
    expect(all.target.number).toBe("3");
    expect(all.target.title).not.toBe("Notas");
  });

  it("gives a draft with no plan row its own row, marked as the target", () => {
    const draft: ContainerDraft = { number: "5", title: "O rascunho", savedAt: at(0) };
    const { rows, target } = rowsOf({ parts: [part(1), part(2)], draft });
    expect(target).toMatchObject({ number: "5", title: "O rascunho" });
    expect(rows.at(-1)).toMatchObject({ kind: "planned", key: "draft", next: true, draft: true });
    // The draft is not part of the plan: no plan, so the total is the written count.
    expect(workbenchCounts(rows, false).total).toBe(2);
  });

  it("puts a written label after every numbered planned row, so the plan is never split", () => {
    const { rows } = rowsOf({
      parts: [
        ...[1, 2, 3, 4, 5, 6, 7].map((n) => part(n, { title: `Planned ${n}` })),
        part(20, { title: "Antes de tudo", number: "Prefácio" })
      ],
      plan: plan(12)
    });
    expect(labels(rows)).toEqual([
      ...["1", "2", "3", "4", "5", "6", "7"].map((n) => `w:${n}`),
      ...["8", "9", "10", "11", "12"].map((n) => `p:${n}`),
      "w:Prefácio"
    ]);
    const seven = partNeighbours(rows, uuid(7));
    expect(seven?.next?.id).toBe(uuid(20));
    expect(seven?.skippedBeforeNext).toEqual(["8", "9", "10", "11", "12"]);
  });

  it("puts an article with no first page after the planned articles that have one", () => {
    const entries: ContentsPlanEntry[] = [
      { title: "Um", pages: { start: "1" } },
      { title: "Dois", pages: { start: "9" } }
    ];
    const { rows } = rowsOf({
      type: "PeriodicalIssue",
      parts: [part(1, { type: "StandaloneArticle", title: "Sem página", number: null })],
      plan: entries
    });
    expect(labels(rows)).toEqual(["p:Um", "p:Dois", "w:Sem página"]);
  });

  it("does not continue a draft whose slot was written since: the next free slot is the target", () => {
    const draft: ContainerDraft = { number: "2", title: "Velho", savedAt: at(0) };
    const { rows, target } = rowsOf({ parts: [part(1), part(2)], plan: plan(4), draft });
    expect(target).toMatchObject({ number: "3", draft: null, staleDraft: draft });
    expect(targetLabel(target, "chapters", pt)).toBe("Escrever capítulo 3");
    expect(rows.some((row) => row.kind === "planned" && row.draft)).toBe(false);
  });

  it("targets a numbered plan slot by its number, with its planned title (two Interlúdios)", () => {
    const entries: ContentsPlanEntry[] = [
      { number: "1", title: "A" },
      { number: "2", title: "Interlúdio" },
      { number: "3", title: "B" },
      { number: "4", title: "Interlúdio" },
      { number: "5", title: "C" }
    ];
    const parts = [
      part(1, { title: "A" }),
      part(2, { title: "Interlúdio" }),
      part(3, { title: "B" })
    ];
    const { target, rows } = rowsOf({ parts, plan: entries });
    expect(target).toMatchObject({ number: "4", title: "Interlúdio" });
    expect(labels(rows)).toEqual(["w:1", "w:2", "w:3", "p:4", "p:5"]);
  });

  it("matches a numbered plan row by its number only: two rows may share a title", () => {
    const entries: ContentsPlanEntry[] = [
      { number: "1", title: "Notas" },
      { number: "2", title: "Notas" }
    ];
    const { rows } = rowsOf({ parts: [part(1, { title: "Notas" })], plan: entries });
    expect(labels(rows)).toEqual(["w:1", "p:2"]);
  });

  it("names no number when the read stopped before the end", () => {
    const { target } = rowsOf({ parts: [part(1)], plan: plan(3), truncated: true });
    expect(target).toEqual({ number: null, title: null, draft: null, staleDraft: null });
    expect(targetLabel(target, "chapters", pt)).toBe(pt("sourcePage.parts.writeNext.chapters"));
  });

  it("matches an article's plan row by its title, without case or accents", () => {
    const entries: ContentsPlanEntry[] = [{ title: "Machado em tradução" }, { title: "Outro" }];
    const { rows } = rowsOf({
      type: "PeriodicalIssue",
      parts: [part(1, { type: "StandaloneArticle", title: "MACHADO EM TRADUCAO", number: null })],
      plan: entries
    });
    expect(labels(rows)).toEqual(["w:MACHADO EM TRADUCAO", "p:Outro"]);
  });
});

describe("the parts model: states, names and neighbours", () => {
  it("maps a run's status to the row's state", () => {
    expect(partStateOf({ processingStatus: "running", noteCount: 2 })).toBe("generating");
    expect(partStateOf({ processingStatus: "pending", noteCount: 0 })).toBe("queued");
    expect(partStateOf({ processingStatus: "failed", noteCount: 0 })).toBe("needsYou");
    expect(partStateOf({ processingStatus: "canceled", noteCount: 0 })).toBe("needsYou");
    expect(partStateOf({ processingStatus: "succeeded", noteCount: 4 })).toBe("ready");
    expect(partStateOf({ processingStatus: "succeeded", noteCount: 0 })).toBe("stored");
  });

  it("counts the parts that are generating", () => {
    const { rows } = rowsOf({ parts: [part(1, { processingStatus: "running" }), part(2)] });
    expect(workbenchCounts(rows, false)).toMatchObject({ written: 2, total: 2, generating: 1 });
  });

  it("names every row in full: number, title and state", () => {
    const { rows } = rowsOf({
      parts: [
        part(1, { title: "O terror", processingStatus: "running" }),
        part(2, { title: "Antes de tudo", number: "Prefácio" }),
        part(3, { title: "Sem número", number: null })
      ],
      plan: [...plan(1), { number: "2", title: "O boticário" }]
    });
    const names = rows.map((row) => rowName(row, "chapters", pt));
    expect(names).toContain("Capítulo 1, O terror, gerando notas");
    expect(names).toContain("Capítulo 2, O boticário, a seguir");
    expect(names).toContain("Prefácio, Antes de tudo, pronta");
    expect(names).toContain("Sem número, pronta");
    const article = rowsOf({
      type: "PeriodicalIssue",
      parts: [part(9, { type: "StandaloneArticle", title: "Machado em tradução", number: null })]
    }).rows[0]!;
    expect(rowName(article, "articles", en)).toBe("Article, Machado em tradução, ready");
  });

  it("finds a part's neighbours among the written parts and the planned numbers skipped", () => {
    const { rows } = rowsOf({ parts: [part(6), part(7), part(9)], plan: plan(10) });
    const seven = partNeighbours(rows, uuid(7));
    expect(seven?.previous?.id).toBe(uuid(6));
    expect(seven?.next?.id).toBe(uuid(9));
    expect(seven?.skippedBeforeNext).toEqual(["8"]);
    expect(seven?.plannedAfter).toBeNull();
    const last = partNeighbours(rows, uuid(9));
    expect(last?.next).toBeNull();
    expect(last?.skippedBeforeNext).toEqual([]);
    // Why "Próximo" is off: the chapter after it is planned, not written yet.
    expect(last?.plannedAfter?.number).toBe("10");
    const alone = rowsOf({ parts: [part(1), part(2)] }).rows;
    expect(partNeighbours(alone, uuid(2))?.plannedAfter).toBeNull();
    expect(partNeighbours(rows, uuid(6))?.previous).toBeNull();
    expect(partNeighbours(rows, uuid(99))).toBeNull();
  });

  it("says why a part needs the person, and what a stored part lacks, in the row's word", () => {
    const { rows } = rowsOf({
      parts: [
        part(1, { processingStatus: "failed", noteCount: 0 }),
        part(2, { processingStatus: "canceled", noteCount: 0 }),
        part(3, { noteCount: 0 })
      ]
    });
    expect(rows.map((row) => rowStateWord(row, pt))).toEqual([
      "precisa de você · parou",
      "precisa de você · interrompida",
      "guardada · sem notas"
    ]);
    expect(rowName(rows[0]!, "chapters", pt)).toBe("Capítulo 1, Part 1, precisa de você · parou");
    expect(stateHelp(rows[0]!, "chapters", pt)).toBe(
      "A geração parou neste capítulo. Abra o capítulo para ver o que falta."
    );
    expect(rows.map((row) => rowStateWord(row, en))).toEqual([
      "needs you · stopped",
      "needs you · interrupted",
      "stored · no notes"
    ]);
  });

  it("explains each state word in a sentence", () => {
    const { rows } = rowsOf({
      parts: [part(1, { noteCount: 4 }), part(2, { noteCount: 0 })],
      plan: plan(4)
    });
    expect(rows.map((row) => stateHelp(row, "chapters", pt))).toEqual([
      "Capítulo lido: as notas estão prontas.",
      "Sem notas por enquanto: abra e use “Gerar notas” quando quiser.",
      "Está no plano do livro e é o próximo a escrever.",
      "Está no plano do livro e ainda não foi escrito."
    ]);
  });

  it("says when the read stopped at its limit", () => {
    const { rows } = rowsOf({ parts: [part(1)], plan: plan(3), truncated: true });
    expect(workbenchCounts(rows, true, true)).toMatchObject({ hasPlan: false, truncated: true });
  });

  it("names the tab by the container's type", () => {
    expect(partsTabLabel("Book", pt)).toBe("Capítulos");
    expect(partsTabLabel("AcademicPaper", pt)).toBe("Seções");
    expect(partsTabLabel("PeriodicalIssue", pt)).toBe("Artigos");
    expect(partsTabLabel("Book", en)).toBe("Chapters");
  });

  it("labels the page's action: write, or continue a draft", () => {
    expect(targetLabel({ number: "6", title: null, draft: null }, "chapters", pt)).toBe(
      "Escrever capítulo 6"
    );
    const draft = { number: "6", title: "x", savedAt: at(0) };
    expect(targetLabel({ number: "6", title: "x", draft }, "chapters", pt)).toBe(
      "Continuar rascunho do capítulo 6"
    );
  });

  it("prints a planned row's page range and a written row's first page", () => {
    const { rows } = rowsOf({ parts: [part(1, { firstPage: "11" })], plan: plan(2) });
    expect(rows.map((row) => pagesText(row, pt))).toEqual(["p. 11", "p. 11–19"]);
  });
});

describe("the plan's reader", () => {
  const storage = (value: unknown) => ({
    getItem: (key: string) => (key === workbenchPlanStorageKey ? JSON.stringify(value) : null)
  });

  it("reads the descriptor's plan first", () => {
    const result = readContainerPlan(uuid(1), { tableOfContents: plan(2) }, storage({}));
    expect(result).toMatchObject({ local: false });
    expect(result?.entries).toHaveLength(2);
  });

  it("falls back to the local key when the descriptor holds none, and reads invalid as none", () => {
    const local = { v: 1, plans: { [uuid(1)]: { entries: plan(3), savedAt: at(0) } } };
    expect(readContainerPlan(uuid(1), {}, storage(local))).toMatchObject({ local: true });
    expect(readContainerPlan(uuid(1), {}, storage(local))?.entries).toHaveLength(3);
    expect(readContainerPlan(uuid(2), {}, storage(local))).toBeNull();
    expect(readContainerPlan(uuid(1), {}, storage({ v: 2 }))).toBeNull();
    expect(readContainerPlan(uuid(1), { tableOfContents: [] }, storage({}))).toBeNull();
  });
});

describe("Ordenar capítulos", () => {
  const rows = rowsOf({ parts: [part(1), part(2), part(3)] }).rows;

  it("saves the rows whose number changed, each with its own updatedAt", () => {
    const { changes, problems } = changedOrder(rows, {
      [uuid(1)]: "1",
      [uuid(2)]: " 3 ",
      [uuid(3)]: ""
    });
    expect(changes).toEqual([
      { id: uuid(2), title: "Part 2", before: "2", after: "3", updatedAt: at(32) }
    ]);
    expect(problems).toEqual({ [uuid(3)]: "empty" });
  });

  it("blocks a field that is not a part number, and a number two rows would share", () => {
    expect(changedOrder(rows, { [uuid(2)]: "dois" }).problems).toEqual({ [uuid(2)]: "invalid" });
    const clash = changedOrder(rows, { [uuid(1)]: "3" });
    expect(clash.changes).toEqual([]);
    expect(clash.problems).toEqual({ [uuid(1)]: "duplicate", [uuid(3)]: "duplicate" });
    // Roman numerals are numbers: "III" and "3" are the same slot.
    expect(changedOrder(rows, { [uuid(1)]: "III" }).problems[uuid(1)]).toBe("duplicate");
    // A swap is two changes and no clash.
    const swap = changedOrder(rows, { [uuid(1)]: "2", [uuid(2)]: "1" });
    expect(swap.problems).toEqual({});
    expect(swap.changes.map((edit) => edit.after)).toEqual(["2", "1"]);
  });

  it("keeps a part that arrived while ordering on its own number", () => {
    const later = rowsOf({ parts: [part(1), part(2), part(3), part(4)] }).rows;
    const { changes, problems } = changedOrder(later, {
      [uuid(1)]: "1",
      [uuid(2)]: "2",
      [uuid(3)]: "5"
    });
    expect(problems).toEqual({});
    expect(changes.map((edit) => edit.id)).toEqual([uuid(3)]);
  });

  it("saves a chain from its free end, so no two parts share a number on the way", () => {
    const chain = changedOrder(rows, { [uuid(1)]: "2", [uuid(2)]: "3", [uuid(3)]: "4" }).changes;
    expect(saveSequence(rows, chain).map((edit) => edit.id)).toEqual([uuid(3), uuid(2), uuid(1)]);
    // A swap has no free end: it starts at its first row.
    const swap = changedOrder(rows, { [uuid(1)]: "2", [uuid(2)]: "1" }).changes;
    expect(saveSequence(rows, swap).map((edit) => edit.id)).toEqual([uuid(1), uuid(2)]);
  });

  it("saves a 3-cycle from its first row; stopped at its second write, two parts share a number", () => {
    const cycle = changedOrder(rows, { [uuid(1)]: "2", [uuid(2)]: "3", [uuid(3)]: "1" }).changes;
    const order = saveSequence(rows, cycle);
    expect(order.map((edit) => `${edit.before}→${edit.after}`)).toEqual(["1→2", "3→1", "2→3"]);
    // The second write (3 → 1) is refused: only 1 → 2 went through, and the re-read says so.
    const after = rowsOf({
      parts: [part(1, { number: "2" }), part(2), part(3)]
    }).rows;
    const shared = sharedNumbers(after);
    expect(shared.map((group) => [group.number, group.rows.map((row) => row.id)])).toEqual([
      ["2", [uuid(1), uuid(2)]]
    ]);
    expect(sharedText(pt, "chapters", shared[0]!, "now")).toBe(
      "Agora há dois capítulos 2: “Part 1” e “Part 2”."
    );
    // What the person typed stays: 2 → 3 and 3 → 1 are still to save, and nothing clashes.
    const resumed = changedOrder(after, { [uuid(1)]: "2", [uuid(2)]: "3", [uuid(3)]: "1" });
    expect(resumed.problems).toEqual({});
    expect(resumed.changes.map((edit) => edit.id)).toEqual([uuid(2), uuid(3)]);
  });

  it("names two parts that already share a number, and holds the save until one changes", () => {
    const shared = rowsOf({ parts: [part(1), part(2), part(3, { number: "2" })] }).rows;
    const open = changedOrder(shared, {});
    expect(open.changes).toEqual([]);
    expect(open.problems).toEqual({ [uuid(2)]: "duplicate", [uuid(3)]: "duplicate" });
    expect(sharedText(pt, "chapters", sharedNumbers(shared)[0]!, "open")).toBe(
      "Dois capítulos com o número 2: “Part 2” e “Part 3”. Mude um deles."
    );
    const fixed = changedOrder(shared, { [uuid(3)]: "3" });
    expect(fixed.problems).toEqual({});
    expect(fixed.changes.map((edit) => edit.after)).toEqual(["3"]);
  });

  it("holds only what was typed: a re-read's numbers are never changes", () => {
    // The editor opened on 1, 2, 3; elsewhere 1 and 2 were swapped; nothing was typed.
    const swapped = rowsOf({
      parts: [part(1, { number: "2" }), part(2, { number: "1" }), part(3)]
    }).rows;
    expect(changedOrder(swapped, {})).toEqual({ changes: [], problems: {} });
    // One field typed (3 → 4), and a re-read moved another row (2 → 7): only the typed row saves.
    const moved = rowsOf({ parts: [part(1), part(2, { number: "7" }), part(3)] }).rows;
    expect(changedOrder(moved, { [uuid(3)]: "4" }).changes.map((edit) => edit.id)).toEqual([
      uuid(3)
    ]);
  });

  it("says where a save stopped and which rows were renumbered before it", () => {
    const moved = (n: number, after: string): OrderEdit => ({
      id: uuid(n),
      title: `Part ${n}`,
      before: String(n),
      after,
      updatedAt: at(0)
    });
    expect(orderOutcomeText(pt, { saved: [moved(3, "4")], stopped: null })).toBe("Ordem salva.");
    expect(
      orderOutcomeText(pt, {
        saved: [moved(3, "4"), moved(2, "3")],
        stopped: { edit: moved(1, "2"), reason: "processing" }
      })
    ).toBe(
      "A ordem parou em “Part 1”: esta parte está gerando notas. Já renumerados: 3 → 4 e 2 → 3."
    );
  });

  function orderApi(refuse: Record<string, string> = {}) {
    const editSource = vi.fn(async (input: { sourceItemId: string }) => {
      const message = refuse[input.sourceItemId];
      if (message) throw new Error(message);
      return {};
    });
    const getSourceDetail = vi.fn(async (id: string) => ({
      id,
      metadata: {
        descriptor: {
          type: "BookChapter",
          title: `Part ${id}`,
          parentSourceItemId: uuid(500),
          chapterNumber: "0",
          pages: { start: "9" }
        }
      }
    }));
    return {
      api: { knowledge: { getSourceDetail }, ingestion: { editSource } } as unknown as Parameters<
        typeof saveOrderEdits
      >[0],
      editSource
    };
  }
  const edits: OrderEdit[] = [1, 2, 3].map((n) => ({
    id: uuid(n),
    title: `Part ${n}`,
    before: String(n),
    after: String(n + 1),
    updatedAt: at(n + 30)
  }));

  it("sends one editSource per changed row, with that row's updatedAt and its new number", async () => {
    const { api, editSource } = orderApi();
    const result = await saveOrderEdits(api, "chapters", edits);
    expect(result).toEqual({ saved: edits, stopped: null });
    expect(editSource.mock.calls.map(([input]) => input)).toEqual(
      edits.map((edit) => ({
        sourceItemId: edit.id,
        expectedUpdatedAt: new Date(edit.updatedAt).toISOString(),
        descriptor: expect.objectContaining({ chapterNumber: edit.after, pages: { start: "9" } })
      }))
    );
  });

  it("stops at the first refused row and says which rows were saved", async () => {
    const { api, editSource } = orderApi({ [uuid(2)]: "sourceWorkspace.conflict: changed" });
    const result = await saveOrderEdits(api, "chapters", edits);
    expect(result.saved.map((edit) => edit.id)).toEqual([uuid(1)]);
    expect(result.stopped).toEqual({ edit: edits[1], reason: "changed" });
    expect(editSource).toHaveBeenCalledTimes(2);
  });

  it("sends the row's updatedAt to the millisecond, as the edit compares it", async () => {
    // `library.parts` writes microseconds; `toISOString` (the edit's side) writes milliseconds.
    const { api, editSource } = orderApi();
    const edit = { ...edits[0]!, updatedAt: "2026-11-22T09:31:06.123417Z" };
    await saveOrderEdits(api, "chapters", [edit]);
    expect(editSource.mock.calls[0]?.[0]).toMatchObject({
      expectedUpdatedAt: "2026-11-22T09:31:06.123Z"
    });
  });

  it("tells a part that changed from one that is generating", () => {
    expect(orderStopOf(new Error("x sourceWorkspace.conflict"))).toBe("changed");
    expect(orderStopOf(new Error("sourceWorkspace.processing"))).toBe("processing");
    expect(orderStopOf(new Error("disk"))).toBe("failed");
  });
});

describe("the summary's roll-up (A2)", () => {
  it("asks the summarization of the container alone, reusing what is valid", () => {
    expect(summaryRefreshRequest(uuid(1))).toEqual({
      plan: {
        preset: "custom",
        requestedStages: ["summarization"],
        scope: "source_only",
        targetSourceItemIds: [uuid(1)],
        forceRegeneration: false,
        previousArtifactPolicy: "reuse_valid"
      },
      runKind: "missing_stages",
      trigger: "library_action"
    });
  });
});

describe("the workbench's reads", () => {
  const container = {
    id: uuid(500),
    type: "Book",
    title: "Livro",
    language: "pt-BR",
    updatedAt: at(0),
    documents: [],
    metadata: { descriptor: {} }
  } as unknown as SourceDetail;

  it("pages past 100 parts until the cursor ends", async () => {
    const all = Array.from({ length: 230 }, (_, index) => part(index + 1));
    const calls: Array<{ cursor?: string; limit?: number }> = [];
    const api = {
      knowledge: { getSourceDetail: vi.fn() },
      library: {
        parts: vi.fn(async (input: { parentId: string; cursor?: string; limit?: number }) => {
          calls.push({
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.limit === undefined ? {} : { limit: input.limit })
          });
          const start = input.cursor ? Number(input.cursor) : 0;
          const end = start + (input.limit ?? 100);
          return {
            parts: all.slice(start, end),
            ...(end < all.length ? { next: String(end) } : {})
          };
        })
      }
    } as unknown as WorkbenchApi;
    const controller = new WorkbenchController({
      api: () => api,
      subscribe: () => () => undefined
    });
    controller.show({ kind: "container", detail: container }, true);
    await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("ready"));
    const read = controller.getSnapshot();
    expect(read.status === "ready" ? read.parts.length : 0).toBe(230);
    expect(read.status === "ready" ? read.truncated : true).toBe(false);
    expect(calls).toEqual([
      { limit: 100 },
      { cursor: "100", limit: 100 },
      { cursor: "200", limit: 100 }
    ]);
    controller.dispose();
  });

  it("reads nothing while hidden, and says the first read failed", async () => {
    const parts = vi.fn(async () => {
      throw new Error("down");
    });
    const api = {
      knowledge: { getSourceDetail: vi.fn() },
      library: { parts }
    } as unknown as WorkbenchApi;
    const controller = new WorkbenchController({
      api: () => api,
      subscribe: () => () => undefined
    });
    controller.show({ kind: "container", detail: container }, false);
    expect(parts).not.toHaveBeenCalled();
    controller.show({ kind: "container", detail: container }, true);
    await vi.waitFor(() => expect(controller.getSnapshot().status).toBe("error"));
    controller.dispose();
  });
  function busController(parentOf: Record<string, string | null> = {}) {
    let emit: (event: unknown) => void = () => undefined;
    const parts = vi.fn(async () => ({ parts: [part(1)] }));
    const getSourceDetail = vi.fn(async (id: string) =>
      id in parentOf ? { id, parentSourceItemId: parentOf[id] } : null
    );
    const api = { knowledge: { getSourceDetail }, library: { parts } } as unknown as WorkbenchApi;
    const controller = new WorkbenchController({
      api: () => api,
      subscribe: ((_type: string, handler: (event: unknown) => void) => {
        emit = handler;
        return () => undefined;
      }) as never
    });
    return { controller, parts, getSourceDetail, emit: (event: unknown) => emit(event) };
  }

  it("reads once when the container changes: its own read moving and the bus's event", async () => {
    vi.useFakeTimers();
    try {
      const { controller, parts, emit } = busController();
      controller.show({ kind: "container", detail: container }, true);
      await vi.advanceTimersByTimeAsync(10);
      expect(parts).toHaveBeenCalledTimes(1);
      emit({
        type: "object.changed",
        refs: [{ kind: "source", id: container.id, change: "updated" }]
      });
      controller.show({ kind: "container", detail: { ...container } }, true);
      await vi.advanceTimersByTimeAsync(400);
      expect(parts).toHaveBeenCalledTimes(2);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads its parts once for a burst of 50 sources created elsewhere, with no read per id", async () => {
    vi.useFakeTimers();
    try {
      const { controller, parts, getSourceDetail, emit } = busController();
      controller.show({ kind: "container", detail: container }, true);
      await vi.advanceTimersByTimeAsync(10);
      expect(parts).toHaveBeenCalledTimes(1);
      const ids = Array.from({ length: 50 }, (_, index) => uuid(700 + index));
      emit({
        type: "object.changed",
        refs: ids.slice(0, 30).map((id) => ({ kind: "source", id, change: "created" }))
      });
      await vi.advanceTimersByTimeAsync(100);
      emit({
        type: "object.changed",
        refs: ids.slice(30).map((id) => ({ kind: "source", id, change: "created" }))
      });
      await vi.advanceTimersByTimeAsync(400);
      expect(parts).toHaveBeenCalledTimes(2);
      expect(getSourceDetail).not.toHaveBeenCalled();
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads within 2 s of a change however fast the creations keep coming", async () => {
    vi.useFakeTimers();
    try {
      const { controller, parts, emit } = busController();
      controller.show({ kind: "container", detail: container }, true);
      await vi.advanceTimersByTimeAsync(10);
      expect(parts).toHaveBeenCalledTimes(1);
      // A creation every 200 ms (a fast import) never leaves the 250 ms quiet window.
      for (let at = 0; at < 25; at += 1) {
        emit({
          type: "object.changed",
          refs: [{ kind: "source", id: uuid(800 + at), change: "created" }]
        });
        await vi.advanceTimersByTimeAsync(200);
      }
      // 5 s of creations: a read at the 2 s ceiling, and another one 2 s later.
      expect(parts.mock.calls.length).toBeGreaterThanOrEqual(3);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
