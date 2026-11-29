import { describe, expect, it } from "vitest";
import { integrationGatewayPortRange } from "@app/integration-contracts";

import { NetworkConfigSchema, networkConfig } from "./network.js";

const mebibyte = 1024 * 1024;

describe("the network caps (F6 D34, T190)", () => {
  it("parses its defaults (the gateway hardening and YouTube bounds added by CHX-1)", () => {
    expect(NetworkConfigSchema.parse(networkConfig)).toEqual({
      enrichment: {
        requestTimeoutMs: 5_000,
        openLibraryRequestTimeoutMs: 15_000,
        openLibraryIntervalMs: 1_000,
        cacheTtlMs: 24 * 60 * 60_000,
        failedPreviewTtlMs: 5 * 60_000,
        coverMaxBytes: 10 * mebibyte,
        coverPreviewMaxBytes: 2 * mebibyte,
        coverPreviewCandidates: 5
      },
      urlPreview: { fetchTimeoutMs: 12_000, bodyMaxBytes: 5 * mebibyte },
      codexOAuth: {
        tokenTimeoutMs: 30_000,
        loginTimeoutMs: 5 * 60_000,
        tokenResponseMaxBytes: mebibyte
      },
      gateway: {
        bodyMaxBytes: 10 * mebibyte,
        sessionLifetimeMs: 24 * 60 * 60 * 1000,
        defaultPort: 47_831,
        fallbackPortCount: 9,
        sessionSweepIntervalMs: 60_000,
        sessionsPerClientMax: 8,
        authFailureLimit: 10,
        authFailureWindowMs: 60_000,
        authLockoutMs: 30_000,
        authFailureKeysMax: 1_000,
        refusedLogIntervalMs: 60_000,
        jobPollIntervalMs: 500,
        followedJobsPerSessionMax: 200,
        followedJobMissesMax: 2
      },
      youtube: {
        infoTimeoutMs: 15_000,
        transcriptTimeoutMs: 15_000,
        captionTracksMax: 20,
        captionTracksScannedMax: 200,
        captionFetchesMax: 3
      },
      captureIdentity: {
        droppedQueryParameters: ["fbclid", "gclid", "mc_cid", "mc_eid"],
        droppedQueryPrefixes: ["utm_"]
      }
    });
    expect(Object.isFrozen(networkConfig)).toBe(true);
  });

  it("tries exactly the port range the contract tells clients to probe", () => {
    const { defaultPort, fallbackPortCount } = networkConfig.gateway;
    expect({ first: defaultPort, last: defaultPort + fallbackPortCount }).toEqual(
      integrationGatewayPortRange
    );
  });

  it("refuses a zero, a fraction and a stray key", () => {
    const withEnrichment = (over: Record<string, number>) => ({
      ...networkConfig,
      enrichment: { ...networkConfig.enrichment, ...over }
    });
    expect(NetworkConfigSchema.safeParse(withEnrichment({ requestTimeoutMs: 0 })).success).toBe(
      false
    );
    expect(NetworkConfigSchema.safeParse(withEnrichment({ cacheTtlMs: 1.5 })).success).toBe(false);
    expect(NetworkConfigSchema.safeParse({ ...networkConfig, extra: 1 }).success).toBe(false);
  });
});
