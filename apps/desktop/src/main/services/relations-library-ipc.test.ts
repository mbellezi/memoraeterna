import type { IpcMain } from "electron";
import { describe, expect, it, vi } from "vitest";

import type { RelationLibraryRead } from "@app/db";
import { ipcChannels } from "../../shared/ipc.js";
import {
  relationsLibraryChannels,
  relationsLibraryLimits
} from "../../shared/ipc-relations-library.js";
import {
  readRelationsLibrary,
  registerRelationsLibraryIpc,
  relationsLibraryReader,
  type RelationsLibraryReader
} from "./relations-library-ipc.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const read: RelationLibraryRead = {
  topics: [
    { id: id(1), parentId: null, depth: 1, title: "Sleep", hue: 0, areaId: id(1), notes: 3 },
    { id: id(2), parentId: id(1), depth: 2, title: "", hue: 2, areaId: id(1), notes: 2 }
  ],
  notes: [
    {
      id: id(10),
      title: "Naps",
      topicId: id(2),
      degree: 2,
      createdAt: "2026-11-01T10:01:00.000Z",
      sourceId: id(30)
    },
    {
      id: id(11),
      title: "Dreams",
      topicId: id(2),
      degree: 1,
      createdAt: "2026-11-01T10:02:00.000Z",
      sourceId: id(31)
    },
    {
      id: id(12),
      title: "Waiting",
      topicId: null,
      degree: 1,
      createdAt: "2026-11-01T10:03:00.000Z",
      sourceId: null
    }
  ],
  edges: [
    {
      id: id(20),
      a: id(10),
      b: id(11),
      direction: "symmetric",
      type: "contrasts",
      band: "suggest",
      suggested: true
    },
    {
      id: id(21),
      a: id(10),
      b: id(12),
      direction: "lo_to_hi",
      type: "supports",
      band: null,
      suggested: false
    }
  ],
  noteTotal: 4,
  relationTotal: 3,
  truncated: true
};

describe("relations.library channel", () => {
  it("is named by the area and held once by ipcChannels", () => {
    expect(relationsLibraryChannels).toEqual({ library: "app:relations:library" });
    expect(
      Object.values(ipcChannels).filter((value) => value === relationsLibraryChannels.library)
    ).toHaveLength(1);
  });
});

describe("readRelationsLibrary", () => {
  it("asks for the default bounds when no payload comes, and adds each edge's stance", async () => {
    const reader = vi.fn<RelationsLibraryReader>(async () => read);
    for (const payload of [undefined, {}]) {
      const answer = await readRelationsLibrary(reader, payload);
      expect(answer?.edges.map((edge) => edge.stance)).toEqual(["contradicts", "supports"]);
      expect(answer?.topics).toEqual(read.topics);
      expect(answer?.notes).toEqual(read.notes);
      expect(answer).toMatchObject({ noteTotal: 4, relationTotal: 3, truncated: true });
    }
    expect(reader).toHaveBeenCalledWith({
      noteLimit: relationsLibraryLimits.noteDefault,
      relationLimit: relationsLibraryLimits.relationDefault
    });
  });

  it("keeps the bounds a request gives, up to the maxima", async () => {
    const reader = vi.fn<RelationsLibraryReader>(async () => read);
    await readRelationsLibrary(reader, {
      noteLimit: relationsLibraryLimits.noteMax,
      relationLimit: relationsLibraryLimits.relationMax
    });
    expect(reader).toHaveBeenCalledWith({ noteLimit: 20000, relationLimit: 60000 });
  });

  it("refuses a request out of its bounds before reading", async () => {
    const reader = vi.fn<RelationsLibraryReader>(async () => read);
    for (const bad of [
      { noteLimit: 0 },
      { noteLimit: 20001 },
      { relationLimit: 0 },
      { relationLimit: 60001 },
      { noteLimit: 1.5 },
      { noteLimit: "10" },
      { extra: true },
      "all"
    ])
      await expect(readRelationsLibrary(reader, bad)).rejects.toThrow();
    expect(reader).not.toHaveBeenCalled();
  });

  it("answers null when the library has no active tree", async () => {
    expect(await readRelationsLibrary(async () => null, undefined)).toBeNull();
  });

  it("never lets an answer out of its shape", async () => {
    const edge = read.edges[0]!;
    const note = read.notes[0]!;
    const topic = read.topics[0]!;
    for (const bad of [
      { ...read, topics: [{ ...topic, hue: 6 }] },
      { ...read, topics: [{ ...topic, depth: 0 }] },
      { ...read, topics: [{ ...topic, colourIndex: 1 }] },
      { ...read, notes: [{ ...note, degree: -1 }] },
      { ...read, notes: [{ ...note, createdAt: "2026-11-01T10:01:00.000-03:00" }] },
      { ...read, notes: [{ ...note, createdAt: "yesterday" }] },
      { ...read, notes: [{ ...note, sourceId: "s1" }] },
      { ...read, notes: [{ ...note, sourceId: undefined }] },
      { ...read, edges: [{ ...edge, direction: "a_to_b" }] },
      { ...read, edges: [{ ...edge, type: "" }] },
      { ...read, relationTotal: undefined },
      {
        ...read,
        notes: Array.from({ length: relationsLibraryLimits.noteMax + 1 }, () => note)
      }
    ])
      await expect(
        readRelationsLibrary(async () => bad as unknown as RelationLibraryRead, {})
      ).rejects.toThrow();
  });

  it("fails while the library's database is not ready", () => {
    expect(() => relationsLibraryReader(() => null)({ noteLimit: 1, relationLimit: 1 })).toThrow(
      "objects.errors.unavailable"
    );
  });
});

describe("registerRelationsLibraryIpc", () => {
  it("answers the area's one channel through the handler, validated both ways", async () => {
    const handlers = new Map<string, (event: unknown, payload: unknown) => unknown>();
    const ipc = {
      handle: (channel: string, handler: (event: unknown, payload: unknown) => unknown) =>
        handlers.set(channel, handler)
    } as unknown as IpcMain;
    const reader = vi.fn<RelationsLibraryReader>(async () => read);
    registerRelationsLibraryIpc(ipc, reader);
    expect([...handlers.keys()]).toEqual([relationsLibraryChannels.library]);
    const handle = handlers.get(relationsLibraryChannels.library)!;

    const answer = (await handle({}, { noteLimit: 50 })) as { edges: { stance: string }[] };
    expect(reader).toHaveBeenCalledWith({ noteLimit: 50, relationLimit: 24000 });
    expect(answer.edges[0]?.stance).toBe("contradicts");
    await expect(handle({}, { noteLimit: -1 })).rejects.toThrow();
    expect(reader).toHaveBeenCalledTimes(1);
  });
});
