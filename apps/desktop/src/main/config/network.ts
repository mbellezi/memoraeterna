// The caps and clocks of what main fetches and serves (F6 D34, T190): metadata enrichment (book and
// cover lookups), the URL preview of a page, the integration gateway, YouTube capture and the
// address that identifies a captured page. No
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
        sessionLifetimeMs: ms,
        /** The port the gateway listens on unless one is configured. */
        defaultPort: positive(65_535),
        /**
         * The ports after the default one tried in order when it is taken, before any free port, so
         * a client can find the gateway by probing this short range.
         */
        fallbackPortCount: positive(100),
        /** How often expired sessions are dropped. */
        sessionSweepIntervalMs: ms,
        /** The live sessions one paired client keeps; a new handshake drops its oldest beyond. */
        sessionsPerClientMax: positive(1_000),
        /**
         * Failed handshakes of one presented client id within the window after which that id's
         * failing handshakes are refused for a pause (a valid pairing token is never refused).
         */
        authFailureLimit: positive(10_000),
        authFailureWindowMs: ms,
        authLockoutMs: ms,
        /**
         * The client ids whose failed handshakes, and the origins whose refused requests, are
         * remembered at most (a bound on memory).
         */
        authFailureKeysMax: positive(100_000),
        /** One log line per origin per this interval for refused requests, with their count. */
        refusedLogIntervalMs: ms,
        /** How often the jobs a client started are read while it listens for their progress. */
        jobPollIntervalMs: ms,
        /** The jobs one session follows; the oldest are dropped beyond. */
        followedJobsPerSessionMax: positive(10_000),
        /** The reads in a row that may not find a followed job before it is no longer followed. */
        followedJobMissesMax: positive(100)
      })
      .strict(),
    youtube: z
      .object({
        /** The bound on reading a video's details. */
        infoTimeoutMs: ms,
        /** The bound on reading its transcript. */
        transcriptTimeoutMs: ms,
        /** The caption tracks of a video recorded at most. */
        captionTracksMax: positive(1_000),
        /** The caption tracks a transcript is chosen from at most (a talk may list dozens). */
        captionTracksScannedMax: positive(1_000),
        /** The caption tracks fetched at most before the capture goes without a transcript. */
        captionFetchesMax: positive(10)
      })
      .strict(),
    captureIdentity: z
      .object({
        /**
         * The query parameters a captured page's address loses before it identifies the page: click
         * and campaign trackers that say nothing about the page itself.
         */
        droppedQueryParameters: z.array(z.string().regex(/^[a-z0-9_]+$/)).max(100),
        /** The prefixes of further such parameters (`utm_source`, `utm_medium` …). */
        droppedQueryPrefixes: z.array(z.string().regex(/^[a-z0-9_]+$/)).max(100)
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
    gateway: {
      bodyMaxBytes: 10 * 1024 * 1024,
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
  })
);
