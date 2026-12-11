import type { IpcMain } from "electron";
import { describe, expect, it, vi } from "vitest";

import {
  ipcChannels,
  structureReadingDescribeInputSchema,
  structureReadingDescriptionSchema,
  structureReadingFailureReasons,
  structureReadingRequestInputSchema,
  structureReadingResultSchema,
  structureReadingUnavailableReasons
} from "../../shared/ipc.js";
import { registerStructureReadingIpc } from "./structure-reading-ipc.js";

const fileToken = "4b1d2f3e-1111-4c2a-9a3b-5c6d7e8f9a0b";
const requestId = "7e1d2f3e-3333-4c2a-9a3b-5c6d7e8f9a0b";
const plan = {
  preset: "full_knowledge",
  requestedStages: [],
  scope: "source_only",
  targetSourceItemIds: [],
  forceRegeneration: false,
  previousArtifactPolicy: "reuse_valid"
};
const origin = { kind: "file", fileToken, sourceType: "Book" };

function wired(service: Parameters<typeof registerStructureReadingIpc>[1]) {
  const handlers = new Map<string, (event: unknown, payload: unknown) => unknown>();
  registerStructureReadingIpc(
    {
      handle: (channel: string, handler: (event: unknown, payload: unknown) => unknown) =>
        handlers.set(channel, handler)
    } as unknown as IpcMain,
    service
  );
  return handlers;
}

describe("the structure reading's IPC contract", () => {
  it("registers its three channels, all in ipcChannels", () => {
    const handlers = wired({ describe: vi.fn(), request: vi.fn(), cancel: vi.fn() });
    expect([...handlers.keys()].sort()).toEqual(
      [
        "app:ingestion:structure-reading:cancel",
        "app:ingestion:structure-reading:describe",
        "app:ingestion:structure-reading:request"
      ].sort()
    );
    for (const channel of handlers.keys()) expect(Object.values(ipcChannels)).toContain(channel);
  });

  it("validates every request before the service and every answer after it", async () => {
    const describe = vi.fn(async () => ({ available: false, reason: "no_writer", reader: null }));
    const request = vi.fn(async () => ({ ok: false, reason: "cancelled", usage: null }));
    const cancel = vi.fn(() => true);
    const handlers = wired({ describe, request, cancel } as never);
    await expect(
      handlers.get(ipcChannels.ingestionStructureReadingDescribe)!(null, { origin, plan })
    ).resolves.toEqual({ available: false, reason: "no_writer", reader: null });
    await expect(
      handlers.get(ipcChannels.ingestionStructureReadingRequest)!(null, { origin, plan, requestId })
    ).resolves.toEqual({ ok: false, reason: "cancelled", usage: null });
    expect(handlers.get(ipcChannels.ingestionStructureReadingCancel)!(null, { requestId })).toBe(
      true
    );
    expect(cancel).toHaveBeenCalledWith(requestId);
    // A request without its id, a path for a token, an unknown origin: refused before the service.
    const call = (channel: string, payload: unknown) =>
      Promise.resolve().then(() => handlers.get(channel)!(null, payload));
    await expect(
      call(ipcChannels.ingestionStructureReadingRequest, { origin, plan })
    ).rejects.toThrow();
    await expect(
      call(ipcChannels.ingestionStructureReadingDescribe, {
        origin: { kind: "file", fileToken: "/Users/someone/book.pdf", sourceType: "Book" },
        plan
      })
    ).rejects.toThrow();
    await expect(
      call(ipcChannels.ingestionStructureReadingDescribe, {
        origin: { kind: "path", path: "/tmp/x" },
        plan
      })
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
    // An answer outside the contract never reaches the renderer.
    describe.mockResolvedValueOnce({ available: true } as never);
    await expect(
      handlers.get(ipcChannels.ingestionStructureReadingDescribe)!(null, { origin, plan })
    ).rejects.toThrow();
  });

  it("states both origins, the reasons and the result shapes the review screen codes against", () => {
    expect(
      structureReadingDescribeInputSchema.safeParse({
        origin: { kind: "stored", structureId: requestId },
        plan
      }).success
    ).toBe(true);
    expect(
      structureReadingRequestInputSchema.safeParse({ origin, plan, requestId, extra: 1 }).success
    ).toBe(false);
    expect([...structureReadingUnavailableReasons]).toEqual([
      "no_writer",
      "plan_without_ai",
      "unsupported_kind",
      "no_evidence",
      "oversized",
      "structure_not_editable"
    ]);
    expect(structureReadingFailureReasons).toEqual(
      expect.arrayContaining([
        ...structureReadingUnavailableReasons,
        "cancelled",
        "call_failed",
        "invalid_answer",
        "prompt_invalid",
        "no_units",
        "invalid_tree"
      ])
    );
    expect(
      structureReadingDescriptionSchema.safeParse({
        available: true,
        reader: {
          model: "gpt-test",
          profileName: null,
          runsOn: "provider",
          providerName: "Work key",
          ownRoute: true
        },
        evidence: { lines: 12, characters: 900, navigation: "pdf-outline", followingChars: 60 },
        tokens: { inputAtMost: 2_000, outputAtMost: 2_336 },
        cost: { billing: "per_token", usdAtMost: 0.01, known: false }
      }).success
    ).toBe(true);
    expect(
      structureReadingResultSchema.safeParse({ ok: false, reason: "unknown", usage: null }).success
    ).toBe(false);
  });
});
