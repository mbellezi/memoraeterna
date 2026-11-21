import { describe, expect, it, vi } from "vitest";

import { ipcChannels } from "../shared/ipc.js";
import { objectsIpcChannels } from "../shared/ipc-objects.js";
import { createObjectsApi } from "./objects-api.js";

const note = "memora://note/00000000-0000-4000-8000-000000000001";
const summary = {
  address: note,
  kind: "note",
  title: "A note",
  status: "current",
  preview: "Plain text.",
  updatedAt: "2026-11-11T10:00:00.000Z"
};

describe("objects area channels", () => {
  it("are named by the area and collide with no other channel", () => {
    expect(objectsIpcChannels).toEqual({
      objectsGet: "app:objects:get",
      objectsResolveMany: "app:objects:resolve-many",
      objectsBacklinks: "app:objects:backlinks",
      objectsRelationDetail: "app:objects:relation-detail"
    });
    // `ipcChannels` holds the area's channels (F5 T170): each once, and no value twice.
    const all = Object.values(ipcChannels);
    for (const channel of Object.values(objectsIpcChannels))
      expect(all.filter((value) => value === channel)).toHaveLength(1);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("createObjectsApi", () => {
  const api = (answer: unknown) => {
    const invoke = vi.fn(async () => answer);
    return { api: createObjectsApi({ invoke }), invoke };
  };

  it("validates a request before it leaves and a response before the page sees it", async () => {
    const get = api(summary);
    expect(await get.api.get({ address: note })).toEqual(summary);
    expect(get.invoke).toHaveBeenCalledWith(objectsIpcChannels.objectsGet, { address: note });
    await expect(get.api.get({ address: "nope" })).rejects.toThrow();
    expect(get.invoke).toHaveBeenCalledTimes(1);
    await expect(
      api({ ...summary, preview: "x".repeat(281) }).api.get({ address: note })
    ).rejects.toThrow();
  });

  it("resolves many and pages backlinks through their channels", async () => {
    const many = api({ items: { [note]: summary }, missing: [] });
    expect(await many.api.resolveMany({ addresses: [note], include: { path: true } })).toEqual({
      items: { [note]: summary },
      missing: []
    });
    expect(many.invoke).toHaveBeenCalledWith(objectsIpcChannels.objectsResolveMany, {
      addresses: [note],
      include: { path: true }
    });
    await expect(many.api.resolveMany({ addresses: [note, note] })).rejects.toThrow();

    const links = api({ items: [{ from: note, via: "mention" }], next: "abc" });
    expect(await links.api.backlinks({ address: note })).toEqual({
      items: [{ from: note, via: "mention" }],
      next: "abc"
    });
    expect(links.invoke).toHaveBeenCalledWith(objectsIpcChannels.objectsBacklinks, {
      address: note,
      limit: 50
    });
    await expect(links.api.backlinks({ address: note, limit: 51 })).rejects.toThrow();
    await expect(
      api({ items: [{ from: note, via: "other" }] }).api.backlinks({ address: note })
    ).rejects.toThrow();
  });

  it("reads a note summary that names its successor, and one from before the field existed", async () => {
    const successor = "memora://note/00000000-0000-4000-8000-000000000002";
    const merged = {
      ...summary,
      status: "retired",
      redirectTo: successor,
      mergedAt: "2026-11-09T12:00:00.000Z"
    };
    expect(await api(merged).api.get({ address: note })).toEqual(merged);
    expect(await api(summary).api.get({ address: note })).toEqual(summary);
    await expect(
      api({ ...merged, mergedAt: "9 nov" }).api.get({ address: note })
    ).rejects.toThrow();
  });

  describe("relationDetail", () => {
    const [first, second] = [
      "00000000-0000-4000-8000-0000000000a1",
      "00000000-0000-4000-8000-0000000000a2"
    ];
    const lo = "00000000-0000-4000-8000-000000000001";
    const hi = "00000000-0000-4000-8000-000000000002";
    const detail = {
      id: first,
      kind: "note",
      lo,
      hi,
      direction: "lo_to_hi",
      type: "supports",
      state: "suggested",
      confidence: "high",
      probability: 0.91,
      decider: { key: "decider-key", kind: "model" },
      ownerVerdictAt: null,
      passages: {
        lo: { sourceId: lo, chunkId: hi, excerpt: "A passage.", anchor: `passage=${hi}` },
        hi: null
      },
      explanation: null,
      writer: null,
      directionShown: true,
      otherPath: ["Fermentação", "Ácidos"]
    };

    it("sends the ids and answers the details beside the ids that are no shown relation", async () => {
      const read = api({ relations: [detail], missing: [second] });
      expect(await read.api.relationDetail({ relationIds: [first, second], noteId: lo })).toEqual({
        relations: [detail],
        missing: [second]
      });
      expect(read.invoke).toHaveBeenCalledWith(objectsIpcChannels.objectsRelationDetail, {
        relationIds: [first, second],
        noteId: lo
      });
    });

    it("refuses an empty batch, more than 20, a repeated id and an answer outside the contract", async () => {
      const read = api({ relations: [detail], missing: [] });
      await expect(read.api.relationDetail({ relationIds: [] })).rejects.toThrow();
      const many = Array.from(
        { length: 21 },
        (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
      );
      await expect(read.api.relationDetail({ relationIds: many })).rejects.toThrow();
      await expect(read.api.relationDetail({ relationIds: [first, first] })).rejects.toThrow();
      expect(read.invoke).not.toHaveBeenCalled();
      for (const bad of [
        { ...detail, confidence: "certain" },
        { ...detail, probability: 1.2 },
        { ...detail, probability: undefined },
        { ...detail, direction: "a_to_b" },
        { ...detail, otherPath: Array.from({ length: 8 }, () => "Topic") },
        { ...detail, extra: true }
      ])
        await expect(
          api({ relations: [bad], missing: [] }).api.relationDetail({ relationIds: [first] })
        ).rejects.toThrow();
    });

    it("keeps a null probability, a null writer and an absent explanation as they are", async () => {
      const legacy = {
        ...detail,
        direction: "unknown",
        state: "applied",
        confidence: "unknown",
        probability: null,
        directionShown: false,
        otherPath: null
      };
      expect(
        (
          await api({ relations: [legacy], missing: [] }).api.relationDetail({
            relationIds: [first]
          })
        ).relations[0]
      ).toEqual(legacy);
    });
  });
});
