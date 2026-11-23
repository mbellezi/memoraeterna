import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentsPlanSchema, SourceDescriptorSchema } from "@app/domain";

import type { IngestionResult } from "../../../../../shared/ipc";
import { bookDetail, bookParts, workbenchBookId } from "../../source/source-workbench-fixtures";
import type { PartContainer } from "../composer/part-context";
import { draftStorageKey, readDraft, writeDraft } from "../composer/draft-store";
import { bulkRows, bulkTally, saveBulk, type BulkRow, type RowStatus } from "./bulk-model";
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

  it("a heading's own number wins; an unplanned title takes the next free number", () => {
    const rows = rowsOf("# Capítulo 13 — Epílogo\nfim\n\n# Apêndice sobre buracos\ntexto");
    expect(rows.map((row) => [row.number, row.title, row.fromPlan])).toEqual([
      ["13", "Epílogo", false],
      // The lowest plan slot without a part, as the part composer proposes it (T239's rule).
      ["6", "Apêndice sobre buracos", false]
    ]);
  });

  it("numbers given in the paste count: two unplanned rows never take the same free number", () => {
    const rows = rowsOf("# Primeiro extra\na\n# Segundo extra\nb\n# Terceiro extra\nc");
    expect(rows.map((row) => row.number)).toEqual(["6", "8", "10"]);
  });

  it("a title a written part already has is marked and never created again", () => {
    const rows = rowsOf("# Espaço e tempo\nDe novo.\n# Conclusão\nFim.");
    expect(rows[0]?.existing).toEqual({ id: parts[1]!.id });
    expect(rows[1]?.existing).toBeNull();
  });

  it("numbers are frozen at the first attempt: a saved row keeps its number, the others never move (C6)", () => {
    const text = "# Alfa\na\n# Beta\nb\n# Gama\nc";
    const first = rowsOf(text);
    expect(first.map((row) => row.number)).toEqual(["6", "8", "10"]);
    const frozen = Object.fromEntries(first.map((row) => [row.key, row.number!]));
    const alfa = { id: "alfa", title: "Alfa", number: "6", firstPage: null };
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
      ["6", "alfa", null],
      ["8", null, null],
      ["10", null, null]
    ]);
    // Another panel wrote chapter 8 meanwhile: Beta keeps 8 and says it is taken, never renumbered.
    const other = { id: "x", title: "Outro", number: "8", firstPage: null };
    expect(reread([...parts, alfa, other])[1]).toMatchObject({
      number: "8",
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
      ["6", "Apollo 13", null],
      ["8", "Fahrenheit 451", null]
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
    expect(rows.map((row) => row.clash)).toEqual([
      { kind: "written", title: seven.title },
      { kind: "row", title: "Y" },
      { kind: "row", title: "X" }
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

  it("a duplicate in the Library stops on its row, stores nothing, and is sent with the choice made (C2)", async () => {
    const rows = rowsOf(pasted);
    const first = fakeApi({}, { 2: { id: "lib-1", title: "A unificação (outra cópia)" } });
    const stopped = await saveBulk(first.api as never, {
      container,
      parts,
      rows,
      mode: "secondBrain",
      statuses: {}
    });
    expect(first.createManual).toHaveBeenCalledTimes(1);
    expect(stopped.statuses[rows[1]!.key]).toEqual({
      kind: "duplicate",
      candidate: { id: "lib-1", title: "A unificação (outra cópia)" },
      policy: "version"
    });
    expect(stopped.statuses[rows[2]!.key], "the rows after it wait").toBeUndefined();
    expect(bulkTally(rows, stopped.statuses).missing).toEqual([rows[1], rows[2]]);

    // The person keeps the source already there: nothing is created for that row, never counted.
    const answered = {
      ...stopped.statuses,
      [rows[1]!.key]: {
        ...(stopped.statuses[rows[1]!.key] as RowStatus & { kind: "duplicate" }),
        policy: "ignore" as const
      }
    };
    const again = fakeApi();
    again.createManual.mockImplementationOnce(
      async () =>
        ({
          sourceItemId: "lib-1",
          documentId: null,
          ingestionRunId: null,
          jobId: null,
          batchId: null,
          structureId: null,
          requiresStructureReview: false,
          duplicate: true
        }) as unknown as IngestionResult
    );
    const resumed = await saveBulk(again.api as never, {
      container,
      parts,
      rows,
      mode: "secondBrain",
      statuses: answered
    });
    const calls = again.createManual.mock.calls as unknown as Array<[ManualCall]>;
    expect(calls[0]![0].duplicatePolicy).toBe("ignore");
    expect(again.findDuplicate, "an answered row is not checked again").toHaveBeenCalledTimes(1);
    expect(resumed.statuses[rows[1]!.key]).toEqual({ kind: "kept", id: "lib-1" });
    expect(resumed.created).not.toContain("lib-1");
    expect(resumed.created).toHaveLength(1);
    expect(bulkTally(rows, resumed.statuses).saved).toEqual([rows[0], rows[2]]);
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
