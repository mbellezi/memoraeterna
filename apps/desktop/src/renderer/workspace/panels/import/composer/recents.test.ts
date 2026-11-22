import { describe, expect, it } from "vitest";

import {
  clearRecents,
  forgetContainer,
  pruneRecents,
  readRecents,
  recentLimit,
  recentStorageKey,
  rememberContainer
} from "./recents";

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key)
  };
}

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe("the recent containers", () => {
  it("keeps three at most, newest first, under one key", () => {
    const storage = memoryStorage();
    for (const n of [1, 2, 3, 4])
      rememberContainer({ id: id(n), title: `Livro ${n}`, type: "Book" }, storage);
    expect(recentStorageKey).toBe("memora.workbench.recent.v1");
    expect([...storage.items.keys()]).toEqual([recentStorageKey]);
    expect(readRecents(storage).map((item) => item.title)).toEqual([
      "Livro 4",
      "Livro 3",
      "Livro 2"
    ]);
    expect(readRecents(storage)).toHaveLength(recentLimit);
    // A container written again goes first, once.
    rememberContainer({ id: id(2), title: "Livro 2", type: "Book" }, storage);
    expect(readRecents(storage).map((item) => item.id)).toEqual([id(2), id(4), id(3)]);
  });

  it("carries the next part the composer saw", () => {
    const storage = memoryStorage();
    rememberContainer(
      { id: id(1), title: "Livro", type: "Book", next: { number: "6", title: "Buracos negros" } },
      storage
    );
    expect(readRecents(storage)[0]?.next).toEqual({ number: "6", title: "Buracos negros" });
  });

  it("drops an invalid value", () => {
    for (const raw of [
      "nope",
      JSON.stringify({ v: 2, items: [] }),
      JSON.stringify({ v: 1, items: [{ id: "x" }] })
    ]) {
      const storage = memoryStorage({ [recentStorageKey]: raw });
      expect(readRecents(storage), raw).toEqual([]);
      expect(storage.items.has(recentStorageKey), raw).toBe(false);
    }
  });

  it("is pruned on read: a container a read says is gone leaves, a failed read keeps it", async () => {
    const storage = memoryStorage();
    for (const n of [1, 2, 3])
      rememberContainer({ id: id(n), title: `L${n}`, type: "Book" }, storage);
    const left = await pruneRecents(async (each) => {
      if (each === id(2)) return false;
      if (each === id(3)) throw new Error("offline");
      return true;
    }, storage);
    expect(left.map((item) => item.id)).toEqual([id(3), id(1)]);
    forgetContainer(id(1), storage);
    expect(readRecents(storage).map((item) => item.id)).toEqual([id(3)]);
  });

  it("is cleared by the reset", () => {
    const storage = memoryStorage();
    rememberContainer({ id: id(1), title: "L", type: "PeriodicalIssue" }, storage);
    clearRecents(storage);
    expect(storage.items.has(recentStorageKey)).toBe(false);
  });
});
