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

function fakeApi(fail: Record<number, string> = {}) {
  let call = 0;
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
  return { api: { ingestion: { createManual, process } }, createManual, process };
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
      expect(call.duplicatePolicy).toBe("ignore");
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
      failed: rows[2]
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

  it("a part main finds already stored is saved as existing, and not processed again", async () => {
    const rows = rowsOf(pasted);
    const { api, createManual, process } = fakeApi();
    createManual.mockImplementationOnce(
      async () =>
        ({
          sourceItemId: "existing-id",
          documentId: null,
          ingestionRunId: null,
          jobId: null,
          batchId: null,
          structureId: null,
          requiresStructureReview: false,
          duplicate: true
        }) as unknown as IngestionResult
    );
    const result = await saveBulk(api as never, {
      container,
      parts,
      rows,
      mode: "secondBrain",
      statuses: {}
    });
    expect(result.statuses[rows[0]!.key]).toEqual({
      kind: "saved",
      id: "existing-id",
      existing: true
    });
    expect(process.mock.calls[0]?.[0]).toMatchObject({
      plan: { targetSourceItemIds: result.created }
    });
    expect(result.created).not.toContain("existing-id");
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
