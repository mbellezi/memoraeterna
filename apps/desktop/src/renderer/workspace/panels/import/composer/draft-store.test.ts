import { describe, expect, it } from "vitest";

import {
  draftHasContent,
  draftStorageKey,
  readDraft,
  removeDraft,
  writeDraft,
  type ComposerDraftValue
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

const draft: ComposerDraftValue = {
  v: 1,
  kind: "WebArticle",
  title: "Memória de trabalho",
  titleEdited: true,
  text: "# Memória de trabalho\n\n- um",
  url: "https://example.org/a",
  fields: { tags: "memória", language: "pt-BR" },
  savedAt: "2026-11-22T14:32:00.000Z"
};

describe("the composer's draft", () => {
  it("round-trips the text, title, kind, link and Detalhes under its one key", () => {
    const storage = memoryStorage();
    expect(writeDraft(draft, storage)).toBe(true);
    expect([...storage.items.keys()]).toEqual([draftStorageKey]);
    expect(draftStorageKey).toBe("memora.import.draft.v1");
    expect(readDraft(storage)).toEqual(draft);
  });

  it("drops an invalid or unreadable value", () => {
    for (const raw of [
      "not json",
      JSON.stringify({ ...draft, v: 2 }),
      JSON.stringify({ ...draft, kind: "BookChapter" }),
      JSON.stringify({ ...draft, text: 42 })
    ]) {
      const storage = memoryStorage({ [draftStorageKey]: raw });
      expect(readDraft(storage), raw).toBeNull();
      expect(storage.items.has(draftStorageKey), raw).toBe(false);
    }
    expect(
      readDraft({
        getItem: () => {
          throw new Error("SecurityError");
        },
        setItem: () => undefined,
        removeItem: () => undefined
      })
    ).toBeNull();
  });

  it("keeps the previous draft when a write fails", () => {
    const storage = memoryStorage();
    writeDraft(draft, storage);
    storage.failWrites = true;
    expect(writeDraft({ ...draft, text: "newer" }, storage)).toBe(false);
    expect(readDraft(storage)?.text).toBe(draft.text);
    expect(writeDraft(draft, null)).toBe(false);
  });

  it("is removed on request", () => {
    const storage = memoryStorage();
    writeDraft(draft, storage);
    removeDraft(storage);
    expect(readDraft(storage)).toBeNull();
  });

  it("holds content only when a person wrote something", () => {
    const empty = { kind: "PersonalNote" as const, title: "", titleEdited: false, text: "" };
    expect(draftHasContent(empty)).toBe(false);
    expect(draftHasContent({ ...empty, fields: { language: "und" } })).toBe(false);
    expect(draftHasContent({ ...empty, text: "a" })).toBe(true);
    expect(draftHasContent({ ...empty, url: "https://example.org" })).toBe(true);
    expect(draftHasContent({ ...empty, fields: { tags: "x" } })).toBe(true);
  });
});
