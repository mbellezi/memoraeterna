import { describe, expect, it, vi } from "vitest";

import { relationsLibraryChannels } from "../shared/ipc-relations-library.js";
import { createRelationsLibraryApi } from "./relations-library-api.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const answer = {
  topics: [
    { id: id(1), parentId: null, depth: 1, title: "Sleep", hue: 0, areaId: id(1), notes: 1 }
  ],
  notes: [
    {
      id: id(10),
      title: "Naps",
      topicId: id(1),
      degree: 0,
      createdAt: "2026-11-01T10:01:00.000Z",
      sourceId: id(30)
    }
  ],
  edges: [],
  noteTotal: 1,
  relationTotal: 0,
  truncated: false
};

describe("createRelationsLibraryApi", () => {
  it("sends a request with its bounds filled in and hands the page a validated answer", async () => {
    const invoke = vi.fn(async () => answer);
    const api = createRelationsLibraryApi({ invoke });
    expect(await api.library()).toEqual(answer);
    expect(await api.library({ noteLimit: 50 })).toEqual(answer);
    expect(invoke.mock.calls).toEqual([
      [relationsLibraryChannels.library, { noteLimit: 6000, relationLimit: 24000 }],
      [relationsLibraryChannels.library, { noteLimit: 50, relationLimit: 24000 }]
    ]);
  });

  it("passes null through when the library has no active tree", async () => {
    const api = createRelationsLibraryApi({ invoke: async () => null });
    expect(await api.library()).toBeNull();
  });

  it("refuses a bad request before it leaves and a bad answer before the page sees it", async () => {
    const invoke = vi.fn(async () => answer);
    const api = createRelationsLibraryApi({ invoke });
    await expect(api.library({ noteLimit: 20001 })).rejects.toThrow();
    await expect(api.library({ relationLimit: 0 })).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
    const forged = createRelationsLibraryApi({
      invoke: async () => ({ ...answer, truncated: "no" })
    });
    await expect(forged.library()).rejects.toThrow();
    // A note's creation instant is UTC ("Z") and its source a UUID or null.
    const note = answer.notes[0]!;
    for (const bad of [
      { ...note, createdAt: "2026-11-01 10:01" },
      { ...note, sourceId: 7 }
    ])
      await expect(
        createRelationsLibraryApi({ invoke: async () => ({ ...answer, notes: [bad] }) }).library()
      ).rejects.toThrow();
    const unsourced = { ...answer, notes: [{ ...note, sourceId: null }] };
    expect(await createRelationsLibraryApi({ invoke: async () => unsourced }).library()).toEqual(
      unsourced
    );
  });
});
