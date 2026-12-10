import { describe, expect, it } from "vitest";

import { libraryConfig } from "./library-config";
import { createLibraryPinStore, type PinStorage } from "./library-pins";

function memoryStorage(
  initial: Record<string, string> = {}
): PinStorage & { items: Record<string, string> } {
  const items = { ...initial };
  return {
    items,
    getItem: (key) => (Object.hasOwn(items, key) ? items[key]! : null),
    setItem: (key, value) => {
      items[key] = value;
    }
  };
}

describe("the pins of the whole-library views", () => {
  it("keeps each mode's pins apart, by note id, under one versioned key", () => {
    const storage = memoryStorage();
    const store = createLibraryPinStore(storage);
    store.write("flat", { a: [1, 2, 0] });
    store.write("globe", { b: [3, 4, 5] });
    expect(store.read("flat")).toEqual({ a: [1, 2, 0] });
    expect(store.read("globe")).toEqual({ b: [3, 4, 5] });
    expect(Object.keys(storage.items)).toEqual([libraryConfig.pinStorageKey]);
    expect(libraryConfig.pinStorageKey).toMatch(/\.v\d+$/u);
    // A store opened again reads what the last one wrote.
    expect(createLibraryPinStore(storage).read("flat")).toEqual({ a: [1, 2, 0] });
  });

  it("reads garbage as no pins, and drops the entries that are not three finite numbers", () => {
    for (const raw of ["{", "null", "[]", '"x"', '{"flat":7}', '{"flat":[1,2,3]}'])
      expect(
        createLibraryPinStore(memoryStorage({ [libraryConfig.pinStorageKey]: raw })).read("flat")
      ).toEqual({});
    const mixed = JSON.stringify({
      flat: { ok: [1, 2, 3], short: [1, 2], text: ["1", 2, 3], inf: [1, 2, null], "": [0, 0, 0] }
    });
    expect(
      createLibraryPinStore(memoryStorage({ [libraryConfig.pinStorageKey]: mixed })).read("flat")
    ).toEqual({
      ok: [1, 2, 3]
    });
  });

  it("keeps at most the newest pins per mode", () => {
    const storage = memoryStorage();
    const store = createLibraryPinStore(storage, { max: 2 });
    store.write("flat", { a: [0, 0, 0], b: [1, 1, 1], c: [2, 2, 2] });
    expect(Object.keys(store.read("flat"))).toEqual(["b", "c"]);
  });

  it("lives without storage, and loses nothing else when the storage refuses a write", () => {
    const store = createLibraryPinStore(null);
    store.write("globe", { a: [1, 1, 1] });
    expect(store.read("globe")).toEqual({ a: [1, 1, 1] });
    const refusing = createLibraryPinStore({
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      }
    });
    expect(() => refusing.write("flat", { a: [1, 1, 1] })).not.toThrow();
    expect(refusing.read("flat")).toEqual({});
  });
});
