import { describe, expect, it } from "vitest";

import { libraryConfig, libraryDisplayDefaults } from "./library-config";
import { createDisplayStore, displayIn } from "./library-display";

function memoryStorage(initial: Record<string, string> = {}) {
  const kept = { ...initial };
  return {
    kept,
    getItem: (key: string) => (Object.hasOwn(kept, key) ? kept[key]! : null),
    setItem: (key: string, value: string) => void (kept[key] = value)
  };
}

describe("the display the person left (F7, the owner's request of 2026-12-10)", () => {
  it("reads the defaults until something is kept, then what was kept, under the versioned key", () => {
    const storage = memoryStorage();
    expect(createDisplayStore(storage).read()).toEqual(libraryDisplayDefaults);
    const left = { names: 0.4, noteSize: 1.3, relationStrength: 0.5, arrows: false };
    createDisplayStore(storage).write(left);
    expect(Object.keys(storage.kept)).toEqual([libraryConfig.displayStorageKey]);
    // A new store (the lens opened again, the app started again) reads it back.
    expect(createDisplayStore(storage).read()).toEqual(left);
  });

  it("keeps each stored field that is of its kind and inside its slider, and defaults the rest", () => {
    expect(displayIn({ names: 5, noteSize: "big", relationStrength: 2.5, arrows: 1 })).toEqual({
      ...libraryDisplayDefaults,
      relationStrength: 2.5
    });
    expect(displayIn(null)).toEqual(libraryDisplayDefaults);
    expect(displayIn([1, 2])).toEqual(libraryDisplayDefaults);
    const storage = memoryStorage({ [libraryConfig.displayStorageKey]: "{not json" });
    expect(createDisplayStore(storage).read()).toEqual(libraryDisplayDefaults);
  });

  it("keeps the choice for the visit when the storage refuses or there is none", () => {
    const left = { ...libraryDisplayDefaults, names: 2 };
    const refusing = {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      }
    };
    for (const storage of [refusing, null]) {
      const store = createDisplayStore(storage);
      store.write(left);
      expect(store.read()).toEqual(left);
    }
  });
});
