import { describe, expect, it, vi } from "vitest";

import type { LibraryPart } from "../../../../../shared/ipc-library";
import { partsPageSize, partsReadLimit, previousPart, readPartContext } from "./part-context";

const bookId = "00000000-0000-4000-8000-0000000000b1";
const partId = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;

const part = (n: number, number: string | null, firstPage: string | null = null): LibraryPart => ({
  id: partId(n),
  title: `Capítulo ${n}`,
  type: "BookChapter",
  structurePosition: null,
  number,
  firstPage,
  noteCount: 0,
  processingStatus: "succeeded",
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-20T10:00:00.000Z"
});

const detail = (overrides: Record<string, unknown> = {}) => ({
  id: bookId,
  type: "Book",
  title: "Uma breve história do tempo",
  language: "pt-BR",
  updatedAt: "2026-11-21T10:00:00.000Z",
  metadata: {
    descriptor: {
      type: "Book",
      title: "Uma breve história do tempo",
      language: "pt-BR",
      creators: [{ name: "Stephen Hawking", role: "author" }],
      publicationDate: "2015"
    }
  },
  ...overrides
});

function api(parts: LibraryPart[], details: Record<string, unknown> = {}) {
  return {
    knowledge: {
      getSourceDetail: vi.fn(async (id: string) =>
        id === bookId ? detail() : ((details[id] as never) ?? null)
      )
    },
    library: {
      parts: vi.fn(async (input: { parentId: string; cursor?: string; limit?: number }) => {
        const start = Number(input.cursor ?? 0);
        const page = parts.slice(start, start + (input.limit ?? 50));
        const next = start + page.length < parts.length ? String(start + page.length) : undefined;
        return { parts: page, ...(next ? { next } : {}) };
      })
    }
  };
}

describe("the part context", () => {
  it("prefills the number, the next first page, the inherited fields and their provenance", async () => {
    const fake = api([part(1, "1", "1"), part(2, "2", "15"), part(3, "3", "41")], {
      [partId(3)]: { metadata: { descriptor: { pages: { start: "41", end: "92" } } } }
    });
    const read = await readPartContext(bookId, fake as never);
    expect(read.status).toBe("ready");
    if (read.status !== "ready") return;
    const { context } = read;
    expect(context.kind).toBe("BookChapter");
    expect(context.values).toMatchObject({
      parentSourceItemId: bookId,
      chapterNumber: "4",
      pageStart: "93",
      creators: "author: Stephen Hawking",
      publicationDate: "2015",
      language: "pt-BR"
    });
    expect(context.inherited).toEqual(["creators", "publicationDate", "language"]);
    expect(context.pages).toBe("suggested");
    expect(context.provenance.chapterNumber).toEqual({ source: "extracted" });
    expect(context.provenance.creators).toEqual({ source: "extracted" });
    expect(context.provenance.parentSourceItemId).toBeUndefined();
    // The previous part's own descriptor gave its last page.
    expect(fake.knowledge.getSourceDetail).toHaveBeenCalledWith(partId(3));
  });

  it("reads the parts 100 at a time", async () => {
    const many = Array.from({ length: 230 }, (_, index) => part(index % 100, String(index + 1)));
    const fake = api(many);
    const read = await readPartContext(bookId, fake as never);
    expect(fake.library.parts).toHaveBeenCalledTimes(3);
    expect(fake.library.parts.mock.calls[0]?.[0]).toEqual({
      parentId: bookId,
      limit: partsPageSize
    });
    expect(read.status === "ready" && read.context.values.chapterNumber).toBe("231");
  });

  it("past the 1,000 parts it reads, proposes no number, no plan slot and no first page", async () => {
    const many = Array.from({ length: 1_050 }, (_, index) =>
      part(index % 100, String(index + 1), String(index * 10 + 1))
    );
    const fake = api(many);
    const read = await readPartContext(bookId, fake as never);
    expect(fake.library.parts).toHaveBeenCalledTimes(partsReadLimit / partsPageSize);
    if (read.status !== "ready") throw new Error(read.status);
    expect(read.context.truncated).toBe(true);
    expect(read.context.values.chapterNumber).toBeUndefined();
    expect(read.context.values.pageStart).toBeUndefined();
    expect(read.context.plannedTitle).toBeNull();
    // No part's last page is read for a number that is not proposed.
    expect(fake.knowledge.getSourceDetail).toHaveBeenCalledTimes(1);
  });

  it("is gone when the container is gone or is not a container, and an error when a read fails", async () => {
    const gone = api([]);
    gone.knowledge.getSourceDetail.mockResolvedValueOnce(null as never);
    expect(await readPartContext(bookId, gone as never)).toEqual({ status: "gone" });
    const note = api([]);
    note.knowledge.getSourceDetail.mockResolvedValueOnce(detail({ type: "PersonalNote" }) as never);
    expect(await readPartContext(bookId, note as never)).toEqual({ status: "gone" });
    const failing = api([]);
    failing.library.parts.mockRejectedValueOnce(new Error("offline"));
    expect(await readPartContext(bookId, failing as never)).toEqual({ status: "error" });
  });

  it("takes the previous part's last page from the highest number below the slot", () => {
    const siblings = [
      { id: "a", title: "A", number: "1", firstPage: null },
      { id: "c", title: "C", number: "4", firstPage: null },
      { id: "b", title: "B", number: "2", firstPage: null }
    ];
    expect(previousPart(siblings, { number: "3", plan: null })?.id).toBe("b");
    expect(previousPart(siblings, { number: null, plan: null })?.id).toBe("b");
    expect(previousPart([], { number: "1", plan: null })).toBeNull();
  });
});
