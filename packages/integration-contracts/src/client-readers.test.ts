import { describe, expect, it } from "vitest";

import {
  integrationCommandResultSchema,
  integrationContractVersion,
  isIntegrationContractVersionCompatible,
  parseIntegrationCommandResult,
  parseIntegrationError,
  parseIntegrationEvent,
  parseIntegrationHandshakeResponse
} from "./index.js";

const id = "4b9e88e3-0abc-40ac-969d-8616bf381ce1";
const at = new Date(0).toISOString();

describe("contract 1.1.0", () => {
  it("is compatible with 1.0.0 clients by major version", () => {
    expect(integrationContractVersion).toBe("1.1.0");
    expect(isIntegrationContractVersionCompatible("1.0.0")).toBe(true);
  });

  it("keeps the command result strict on the gateway side, notices included", () => {
    expect(
      integrationCommandResultSchema.parse({
        requestId: id,
        accepted: true,
        notices: ["stored_only"]
      })
    ).toEqual({ requestId: id, accepted: true, notices: ["stored_only"] });
    for (const extra of [{ batchId: id }, { ingestionRunId: null }, { notices: [] }])
      expect(
        integrationCommandResultSchema.safeParse({ requestId: id, accepted: true, ...extra })
          .success
      ).toBe(false);
  });
});

describe("the tolerant client readers", () => {
  it("drop unknown keys and unknown notices from a command result", () => {
    expect(
      parseIntegrationCommandResult({
        requestId: id,
        accepted: true,
        duplicate: true,
        notices: ["no_transcript", "future_notice"],
        futureKey: 1,
        syncStatus: "future"
      })
    ).toEqual({ requestId: id, accepted: true, duplicate: true, notices: ["no_transcript"] });
    expect(() => parseIntegrationCommandResult({ requestId: "x", accepted: true })).toThrow();
  });

  it("read a capture result that carries no sync status", () => {
    const result = parseIntegrationCommandResult({
      requestId: "00000000-0000-4000-8000-000000000001",
      accepted: true,
      duplicate: false
    });
    expect(result.accepted).toBe(true);
    expect(result.syncStatus).toBeUndefined();
  });

  it("keep known capabilities of a handshake and ignore new ones", () => {
    const parsed = parseIntegrationHandshakeResponse({
      contractVersion: "1.4.0",
      clientId: id,
      sessionToken: "s".repeat(43),
      sessionExpiresAt: at,
      eventUrl: "ws://127.0.0.1:47831/v1/events?session=x",
      capabilities: ["capture-web-page", "capture-pdf-v9"],
      futureKey: true
    });
    expect(parsed.capabilities).toEqual(["capture-web-page"]);
    expect(parsed).not.toHaveProperty("futureKey");
  });

  it("read an unknown error code as internal_error and a non-error body as null", () => {
    expect(
      parseIntegrationError({ code: "future_code", messageKey: "x.y", retryable: true, extra: 1 })
    ).toEqual({ code: "internal_error", messageKey: "x.y", retryable: true });
    expect(
      parseIntegrationError({ code: "rate_limited", messageKey: "a", retryable: true })?.code
    ).toBe("rate_limited");
    expect(parseIntegrationError("<html>")).toBeNull();
  });

  it("read known events with extra keys and ignore unknown event types", () => {
    expect(
      parseIntegrationEvent({
        eventId: id,
        type: "job-progress",
        jobId: id,
        status: "failed",
        progress: 1,
        emittedAt: at,
        errorCode: "conversion_failed",
        stage: "future"
      })
    ).toEqual({
      eventId: id,
      type: "job-progress",
      jobId: id,
      status: "failed",
      progress: 1,
      emittedAt: at,
      errorCode: "conversion_failed"
    });
    expect(parseIntegrationEvent({ eventId: id, type: "future-event", emittedAt: at })).toBeNull();
    expect(parseIntegrationEvent(null)).toBeNull();
  });
});
