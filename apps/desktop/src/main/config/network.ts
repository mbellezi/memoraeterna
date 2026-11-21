// The caps and clocks of what main fetches and serves (F6 D34, T190): metadata enrichment (book and
// cover lookups), the URL preview of a page, and the integration gateway. Values unchanged; no
// environment override exists for them (the services' constructor options still override the
// enrichment clocks, as before).
import { z } from "zod";

const positive = (max: number) => z.number().int().min(1).max(max);
const ms = positive(7 * 86_400_000);
const bytes = positive(1024 * 1024 * 1024);

export const NetworkConfigSchema = z
  .object({
    enrichment: z
      .object({
        /** The bound on one lookup request. */
        requestTimeoutMs: ms,
        /** Open Library's bound when the service is given no timeout of its own. */
        openLibraryRequestTimeoutMs: ms,
        /** The pause between two Open Library requests. */
        openLibraryIntervalMs: ms,
        /** How long a lookup or a cover preview is cached. */
        cacheTtlMs: ms,
        /** How long a cover preview that failed is remembered. */
        failedPreviewTtlMs: ms,
        /** The largest cover a person can download, and the largest preview of one. */
        coverMaxBytes: bytes,
        coverPreviewMaxBytes: bytes,
        /** The candidates of a lookup that get a cover preview. */
        coverPreviewCandidates: positive(100)
      })
      .strict(),
    urlPreview: z
      .object({
        /** The bound on fetching a page for its preview. */
        fetchTimeoutMs: ms,
        /** The largest page body read. */
        bodyMaxBytes: bytes
      })
      .strict(),
    codexOAuth: z
      .object({
        /** The bound on a token request to the OAuth server. */
        tokenTimeoutMs: ms,
        /** How long a sign-in waits for the browser's callback. */
        loginTimeoutMs: ms,
        /** The largest token response read. */
        tokenResponseMaxBytes: bytes
      })
      .strict(),
    gateway: z
      .object({
        /** The largest request body the integration gateway reads. */
        bodyMaxBytes: bytes,
        /** How long a gateway session lasts. */
        sessionLifetimeMs: ms
      })
      .strict()
  })
  .strict();
export type NetworkConfig = z.infer<typeof NetworkConfigSchema>;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const networkConfig: Readonly<NetworkConfig> = deepFreeze(
  NetworkConfigSchema.parse({
    enrichment: {
      requestTimeoutMs: 5_000,
      openLibraryRequestTimeoutMs: 15_000,
      openLibraryIntervalMs: 1_000,
      cacheTtlMs: 24 * 60 * 60_000,
      failedPreviewTtlMs: 5 * 60_000,
      coverMaxBytes: 10 * 1024 * 1024,
      coverPreviewMaxBytes: 2 * 1024 * 1024,
      coverPreviewCandidates: 5
    },
    urlPreview: { fetchTimeoutMs: 12_000, bodyMaxBytes: 5 * 1024 * 1024 },
    codexOAuth: {
      tokenTimeoutMs: 30_000,
      loginTimeoutMs: 5 * 60_000,
      tokenResponseMaxBytes: 1024 * 1024
    },
    gateway: { bodyMaxBytes: 10 * 1024 * 1024, sessionLifetimeMs: 24 * 60 * 60 * 1000 }
  })
);
