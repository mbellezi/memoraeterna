import { describe, expect, it } from "vitest";

import {
  partDrafts,
  type ComposerDraftValue,
  draftHasContent,
  draftStorageKey,
  draftTotalMaxTextChars,
  holdOpenDraft,
  isManualDraftKey,
  manualDraftKeyOf,
  manualDraftParam,
  manualDrafts,
  newManualDraftKey,
  noParentDraftKey,
  readDraft,
  readDrafts,
  removeAllDrafts,
  removeDraft,
  writeDraft,
  writeDraftWithin
} from "./draft-store";

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    failWrites: false,
    getItem: (key: string) => items.get(key) ?? null,
    setItem(key: string, value: string) {
      if (this.failWrites) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
    removeItem: (key: string) => void items.delete(key)
  };
}

const book = "00000000-0000-4000-8000-0000000000b1";
const otherBook = "00000000-0000-4000-8000-0000000000b2";

const draft: ComposerDraftValue = {
  kind: "WebArticle",
  title: "Memória de trabalho",
  titleEdited: true,
  text: "# Memória de trabalho\n\n- um",
  url: "https://example.org/a",
  fields: { tags: "memória", language: "pt-BR" },
  savedAt: "2026-11-22T14:32:00.000Z"
};

const chapter: ComposerDraftValue = {
  kind: "BookChapter",
  title: "",
  titleEdited: false,
  text: "Hawking começa pela vida de uma estrela.",
  fields: { chapterNumber: "6", parentSourceItemId: book },
  savedAt: "2026-11-21T22:14:00.000Z"
};

describe("the composer's drafts", () => {
  it("round-trips the text, title, kind, link and Detalhes under its one key", () => {
    const storage = memoryStorage();
    expect(writeDraft(draft, noParentDraftKey, storage)).toBe(true);
    expect([...storage.items.keys()]).toEqual([draftStorageKey]);
    expect(draftStorageKey).toBe("memora.import.draft");
    expect(readDraft(noParentDraftKey, storage)).toEqual(draft);
    expect(JSON.parse(storage.items.get(draftStorageKey)!)).toMatchObject({
      v: 2,
      entries: [{ key: "none", savedAt: draft.savedAt }]
    });
  });

  it("keeps one draft per key: the no-parent composer's and one per container, with no cap", () => {
    const storage = memoryStorage();
    writeDraft(draft, noParentDraftKey, storage);
    writeDraft(chapter, book, storage);
    writeDraft({ ...chapter, text: "Outro livro" }, otherBook, storage);
    // A kind change in the no-parent composer is the same key: it replaces, never re-keys.
    writeDraft({ ...draft, kind: "PersonalNote" }, noParentDraftKey, storage);
    expect(readDrafts(storage).map((entry) => entry.key)).toEqual([book, otherBook, "none"]);
    expect(readDraft(noParentDraftKey, storage)?.kind).toBe("PersonalNote");
    expect(readDraft(book, storage)?.text).toBe(chapter.text);
    expect([...partDrafts(storage).keys()]).toEqual([book, otherBook]);
    removeDraft(book, storage);
    expect(readDraft(book, storage)).toBeNull();
    expect(readDraft(otherBook, storage)?.text).toBe("Outro livro");
    expect(readDraft(noParentDraftKey, storage)).not.toBeNull();
  });

  it("refuses a kind its key cannot hold", () => {
    const storage = memoryStorage();
    expect(writeDraft(chapter, noParentDraftKey, storage)).toBe(false);
    expect(writeDraft(draft, book, storage)).toBe(false);
    expect(writeDraft(draft, "not-a-key", storage)).toBe(false);
    expect(storage.items.has(draftStorageKey)).toBe(false);
  });

  it("reads T236's one-draft value once, into the no-parent key", () => {
    const { savedAt, ...fields } = draft;
    const older = JSON.stringify({ v: 1, ...fields, savedAt });
    const storage = memoryStorage({ [draftStorageKey]: older });
    expect(readDraft(noParentDraftKey, storage)).toEqual(draft);
    expect(JSON.parse(storage.items.get(draftStorageKey)!)).toEqual({
      v: 2,
      entries: [{ key: "none", draft: fields, savedAt }]
    });
    // The upgrade is written back: a second read finds the v2 value as it is.
    const written = storage.items.get(draftStorageKey);
    expect(readDraft(noParentDraftKey, storage)).toEqual(draft);
    expect(storage.items.get(draftStorageKey)).toBe(written);
  });

  it("drops an invalid or unreadable value", () => {
    const { savedAt, ...fields } = draft;
    for (const raw of [
      "not json",
      JSON.stringify({ v: 3, entries: [] }),
      JSON.stringify({ v: 1, ...fields, kind: "BookChapter", savedAt }),
      JSON.stringify({ v: 2, entries: [{ key: "none", draft: { ...fields, text: 42 }, savedAt }] }),
      JSON.stringify({ v: 2, entries: [{ key: "x", draft: fields, savedAt }] })
    ]) {
      const storage = memoryStorage({ [draftStorageKey]: raw });
      expect(readDraft(noParentDraftKey, storage), raw).toBeNull();
      expect(storage.items.has(draftStorageKey), raw).toBe(false);
    }
    expect(
      readDraft(noParentDraftKey, {
        getItem: () => {
          throw new Error("SecurityError");
        },
        setItem: () => undefined,
        removeItem: () => undefined
      })
    ).toBeNull();
  });

  it("keeps every previous draft when a write fails", () => {
    const storage = memoryStorage();
    writeDraft(draft, noParentDraftKey, storage);
    writeDraft(chapter, book, storage);
    storage.failWrites = true;
    expect(writeDraft({ ...draft, text: "newer" }, noParentDraftKey, storage)).toBe(false);
    removeDraft(book, storage);
    expect(readDraft(noParentDraftKey, storage)?.text).toBe(draft.text);
    expect(readDraft(book, storage)?.text).toBe(chapter.text);
    expect(writeDraft(draft, noParentDraftKey, null)).toBe(false);
  });

  it("is removed on request, one key or all of them", () => {
    const storage = memoryStorage();
    writeDraft(draft, noParentDraftKey, storage);
    removeDraft(noParentDraftKey, storage);
    expect(readDraft(noParentDraftKey, storage)).toBeNull();
    expect(storage.items.has(draftStorageKey)).toBe(false);
    writeDraft(draft, noParentDraftKey, storage);
    writeDraft(chapter, book, storage);
    removeAllDrafts(storage);
    expect(storage.items.has(draftStorageKey)).toBe(false);
  });

  it("holds content only when a person wrote something", () => {
    const empty = { kind: "PersonalNote" as const, title: "", titleEdited: false, text: "" };
    expect(draftHasContent(empty)).toBe(false);
    expect(draftHasContent({ ...empty, fields: { language: "und" } })).toBe(false);
    expect(draftHasContent({ ...empty, text: "a" })).toBe(true);
    expect(draftHasContent({ ...empty, url: "https://example.org" })).toBe(true);
    expect(draftHasContent({ ...empty, fields: { tags: "x" } })).toBe(true);
    // A part's prefilled fields alone are not written by the person.
    const prefilled = { chapterNumber: "6", creators: "author: Stephen Hawking" };
    expect(draftHasContent({ ...empty, fields: prefilled }, prefilled)).toBe(false);
    expect(
      draftHasContent({ ...empty, fields: { ...prefilled, chapterNumber: "7" } }, prefilled)
    ).toBe(true);
  });
});

describe("the drafts' total (they share the window's storage)", () => {
  const big = (title: string, at: string, kind: ComposerDraftValue["kind"] = "BookChapter") => ({
    kind,
    title,
    titleEdited: true,
    text: "a".repeat(1_100_000),
    savedAt: at
  });

  it("drops the oldest other draft first when the total would pass 3 MB, and names it", () => {
    const storage = memoryStorage();
    expect(draftTotalMaxTextChars).toBe(3 * 1024 * 1024);
    expect(writeDraftWithin(big("Mais antigo", "2026-11-20T10:00:00.000Z"), book, storage)).toEqual(
      {
        ok: true,
        dropped: []
      }
    );
    writeDraftWithin(big("Do meio", "2026-11-21T10:00:00.000Z"), otherBook, storage);
    const third = writeDraftWithin(
      big("Nota de agora", "2026-11-22T10:00:00.000Z", "PersonalNote"),
      noParentDraftKey,
      storage
    );
    expect(third).toEqual({ ok: true, dropped: [{ key: book, title: "Mais antigo" }] });
    expect(
      readDrafts(storage)
        .map((entry) => entry.key)
        .sort()
    ).toEqual([noParentDraftKey, otherBook].sort());
  });

  it("never drops the draft of a composer open now: the next oldest goes instead", () => {
    const storage = memoryStorage();
    writeDraftWithin(big("Aberto", "2026-11-20T10:00:00.000Z"), book, storage);
    writeDraftWithin(big("Fechado", "2026-11-21T10:00:00.000Z"), otherBook, storage);
    const release = holdOpenDraft(book);
    try {
      const third = writeDraftWithin(
        big("Nota de agora", "2026-11-22T10:00:00.000Z", "PersonalNote"),
        noParentDraftKey,
        storage
      );
      expect(third).toEqual({ ok: true, dropped: [{ key: otherBook, title: "Fechado" }] });
      expect(readDrafts(storage).map((entry) => entry.key)).toContain(book);
    } finally {
      release();
    }
  });

  it("drops no open composer's draft at all: two large composers keep each other's text", () => {
    const storage = memoryStorage();
    writeDraftWithin(big("Um", "2026-11-20T10:00:00.000Z"), book, storage);
    writeDraftWithin(big("Dois", "2026-11-21T10:00:00.000Z"), otherBook, storage);
    const releases = [holdOpenDraft(book), holdOpenDraft(otherBook)];
    try {
      expect(
        writeDraftWithin(
          big("Três", "2026-11-22T10:00:00.000Z", "PersonalNote"),
          noParentDraftKey,
          storage
        )
      ).toEqual({ ok: true, dropped: [] });
      expect(readDrafts(storage)).toHaveLength(3);
    } finally {
      for (const release of releases) release();
    }
  });

  it("drops nothing when a draft is rewritten under its own key within the total", () => {
    const storage = memoryStorage();
    writeDraftWithin(big("Um", "2026-11-20T10:00:00.000Z"), book, storage);
    writeDraftWithin(big("Dois", "2026-11-21T10:00:00.000Z"), otherBook, storage);
    expect(writeDraftWithin(big("Um, de novo", "2026-11-22T10:00:00.000Z"), book, storage)).toEqual(
      {
        ok: true,
        dropped: []
      }
    );
  });
});

describe("several manual drafts (F7, the owner's request of 11-29)", () => {
  it("keeps one draft per new manual source, listed newest first, apart from the parts' drafts", () => {
    const storage = memoryStorage();
    const first = newManualDraftKey();
    const second = newManualDraftKey();
    expect(first).not.toBe(second);
    expect(isManualDraftKey(first) && isManualDraftKey(noParentDraftKey)).toBe(true);
    expect(isManualDraftKey(book)).toBe(false);
    expect(writeDraft({ ...draft, title: "Primeiro" }, first, storage)).toBe(true);
    expect(
      writeDraft(
        { ...draft, kind: "Book", title: "Segundo", savedAt: "2026-11-29T15:00:00.000Z" },
        second,
        storage
      )
    ).toBe(true);
    expect(writeDraft(chapter, book, storage)).toBe(true);
    // A manual key never holds a part, and a container's key never a manual source.
    expect(writeDraft(chapter, newManualDraftKey(), storage)).toBe(false);
    expect(manualDrafts(storage)).toEqual([
      { key: second, kind: "Book", title: "Segundo", savedAt: "2026-11-29T15:00:00.000Z" },
      { key: first, kind: "WebArticle", title: "Primeiro", savedAt: draft.savedAt }
    ]);
    expect([...partDrafts(storage).keys()]).toEqual([book]);
    removeDraft(first, storage);
    expect(manualDrafts(storage).map((each) => each.key)).toEqual([second]);
  });

  it("names a manual draft in an address by its uuid, or T236's `none`", () => {
    const key = newManualDraftKey();
    const param = manualDraftParam(key);
    expect(param).toMatch(/^[0-9a-f-]{36}$/u);
    expect(manualDraftKeyOf(param)).toBe(key);
    expect(manualDraftKeyOf(param.toUpperCase())).toBe(key);
    expect(manualDraftParam(noParentDraftKey)).toBe("none");
    expect(manualDraftKeyOf("none")).toBe(noParentDraftKey);
    expect(manualDraftKeyOf("manual:x")).toBeNull();
  });

  it("lists no draft that holds nothing written", () => {
    const storage = memoryStorage();
    writeDraft(
      { ...draft, title: "", titleEdited: false, text: "", url: "", fields: {} },
      newManualDraftKey(),
      storage
    );
    expect(manualDrafts(storage)).toEqual([]);
  });
});
