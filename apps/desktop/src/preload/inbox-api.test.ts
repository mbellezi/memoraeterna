import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { inboxResolvedChannels } from "../shared/ipc-inbox.js";
import { createInboxResolvedApi } from "./inbox-api.js";

const since = "2026-11-20T03:00:00.000Z";

describe("window.app.inbox.resolved (FU-10)", () => {
  it("validates the request before it leaves and sends it on the area's own channel", async () => {
    const invoke = vi.fn(async () => ({ items: [], total: 0 }));
    const api = createInboxResolvedApi(invoke);
    await expect(api.resolved({ since })).resolves.toEqual({
      items: [],
      total: 0,
      omitted: 0
    });
    expect(invoke).toHaveBeenLastCalledWith(inboxResolvedChannels.resolved, { since, limit: 50 });
    await expect(api.resolved({ since: "today" })).rejects.toThrow();
    await expect(api.resolved({ since, limit: 51 })).rejects.toThrow();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("validates the answer before it reaches the page", async () => {
    const item = {
      kind: "duplicate",
      id: randomUUID(),
      resolution: "dismissed",
      by: "owner",
      at: "2026-11-20T23:14:00.123456Z",
      variant: "title",
      params: {},
      objects: [],
      undoable: true
    };
    await expect(
      createInboxResolvedApi(async () => ({ items: [item], total: 1 })).resolved({ since })
    ).resolves.toEqual({ items: [item], total: 1, omitted: 0 });
    await expect(
      createInboxResolvedApi(async () => ({
        items: [{ ...item, resolution: "gone" }],
        total: 1
      })).resolved({
        since
      })
    ).rejects.toThrow();
    await expect(createInboxResolvedApi(async () => null).resolved({ since })).rejects.toThrow();
  });
});
