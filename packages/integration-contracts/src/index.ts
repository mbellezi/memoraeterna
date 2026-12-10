import { z } from "zod";

/**
 * The gateway's contract. Compatibility is by major version: a minor release only adds optional
 * response fields, enum values in responses and events, and new routes.
 *
 * Reading rule for clients: request schemas are strict (the gateway refuses unknown keys), while
 * responses and events must be read tolerantly. A client ignores keys it does not know and treats an
 * unknown enum value as the closest documented fallback; it parses with the `parseIntegration*`
 * readers of `./client-readers.js`, never with the strict response schemas, which describe exactly
 * what this gateway version sends. 1.1.0 added `notices` to command results, the error codes
 * `payload_too_large` and `rate_limited`, the job error codes and the connection code.
 */
export const integrationContractVersion = "1.1.0";
export const integrationContractVersionSchema = z.string().regex(/^\d+\.\d+\.\d+$/);
export type IntegrationContractVersion = z.infer<typeof integrationContractVersionSchema>;

export function isIntegrationContractVersionCompatible(
  candidate: string,
  supported = integrationContractVersion
): boolean {
  const candidateVersion = integrationContractVersionSchema.safeParse(candidate);
  const supportedVersion = integrationContractVersionSchema.safeParse(supported);
  if (!candidateVersion.success || !supportedVersion.success) return false;
  return candidateVersion.data.split(".")[0] === supportedVersion.data.split(".")[0];
}

export const integrationClientKindSchema = z.enum(["chrome-extension", "obsidian-plugin"]);
export type IntegrationClientKind = z.infer<typeof integrationClientKindSchema>;

export const integrationCapabilitySchema = z.enum([
  "capture-web-page",
  "capture-selection",
  "capture-youtube-video",
  "import-obsidian-note",
  "watch-obsidian-files",
  "reconcile-obsidian-vault",
  "receive-job-progress",
  "obsidian-wiki-projection-v1",
  "obsidian-editorial-v1",
  "obsidian-layout-v2"
]);
export type IntegrationCapability = z.infer<typeof integrationCapabilitySchema>;

export const integrationClientCapabilitiesSchema = z
  .object({ capabilities: z.array(integrationCapabilitySchema).min(1) })
  .strict();
export type IntegrationClientCapabilities = z.infer<typeof integrationClientCapabilitiesSchema>;

export const integrationClientIdentitySchema = z
  .object({
    kind: integrationClientKindSchema,
    name: z.string().trim().min(1).max(120),
    contractVersion: integrationContractVersionSchema
  })
  .strict();
export type IntegrationClientIdentity = z.infer<typeof integrationClientIdentitySchema>;

export const integrationHandshakeSchema = z
  .object({
    contractVersion: integrationContractVersionSchema,
    clientId: z.string().uuid(),
    client: integrationClientIdentitySchema,
    capabilities: z.array(integrationCapabilitySchema).min(1),
    instanceId: z.string().trim().min(1).max(200).optional()
  })
  .strict();
export type IntegrationHandshake = z.infer<typeof integrationHandshakeSchema>;

export const integrationHandshakeResponseSchema = z
  .object({
    contractVersion: integrationContractVersionSchema,
    clientId: z.string().uuid(),
    sessionToken: z.string().min(32),
    sessionExpiresAt: z.string().datetime(),
    eventUrl: z.string().url(),
    capabilities: z.array(integrationCapabilitySchema)
  })
  .strict();
export type IntegrationHandshakeResponse = z.infer<typeof integrationHandshakeResponseSchema>;

const requestIdSchema = z.string().uuid();
const metadataSchema = z.record(z.string(), z.unknown());
const sha256Schema = z.string().regex(/^(?:sha256:)?[a-f0-9]{64}$/i);
const relativePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine(
    (path) =>
      !path.startsWith("/") && !path.startsWith("\\") && !/(^|[\\/])\.\.([\\/]|$)/.test(path),
    "Path must be relative and cannot traverse parent directories."
  );

const captureBaseShape = {
  requestId: requestIdSchema,
  url: z.string().url(),
  title: z.string().trim().min(1).max(1000),
  capturedAt: z.string().datetime(),
  metadata: metadataSchema.default({})
};

export const captureWebPageRequestSchema = z
  .object({
    ...captureBaseShape,
    html: z.string().min(1).optional(),
    markdown: z.string().min(1).optional(),
    textContent: z.string().min(1).optional(),
    contentHash: sha256Schema.optional()
  })
  .strict()
  .refine((value) => Boolean(value.html || value.markdown || value.textContent), {
    message: "A captured page requires HTML, Markdown, or text content."
  });
export type CaptureWebPageRequest = z.infer<typeof captureWebPageRequestSchema>;

/**
 * A picture of a captured page, read by the client from the page's own site with the browser's
 * session (F7, the owner's request of 12-10): sent before the page under the page capture's
 * `requestId`, held briefly by the desktop, and kept when the page's Markdown links one of its
 * addresses (`url` and `aliases`: its `src`, the source the browser chose and its `srcset`
 * candidates). The desktop reads the format from the bytes; cookies never leave the browser.
 */
export const captureWebPagePictureRequestSchema = z
  .object({
    requestId: requestIdSchema,
    pageUrl: z.string().url().max(8_192),
    url: z.string().url().max(8_192),
    aliases: z.array(z.string().url().max(8_192)).max(16).default([]),
    dataBase64: z
      .string()
      .min(1)
      // A picture of at most 5 MiB, in base64.
      .max(Math.ceil((5 * 1024 * 1024) / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/u)
  })
  .strict();
export type CaptureWebPagePictureRequest = z.infer<typeof captureWebPagePictureRequestSchema>;

export const captureSelectionRequestSchema = z
  .object({
    ...captureBaseShape,
    selection: z.string().trim().min(1),
    surroundingText: z.string().optional(),
    contentHash: sha256Schema.optional()
  })
  .strict();
export type CaptureSelectionRequest = z.infer<typeof captureSelectionRequestSchema>;

export const youtubeVideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
/**
 * A video's transcript as its page shows it (F7, the owner's request of 11-29): the lines of
 * YouTube's own transcript panel, each with when it starts. The client reads it from the page the
 * person has open; the desktop then needs no caption read of its own (which YouTube may refuse).
 */
export const youtubePageTranscriptSchema = z
  .object({
    segments: z
      .array(
        z
          .object({
            startMs: z.number().int().min(0).max(86_400_000),
            text: z.string().trim().min(1).max(2_000)
          })
          .strict()
      )
      .min(1)
      .max(20_000)
  })
  .strict();
export type YouTubePageTranscript = z.infer<typeof youtubePageTranscriptSchema>;

export const captureYouTubeVideoRequestSchema = z
  .object({
    requestId: requestIdSchema,
    url: z.string().url(),
    videoId: youtubeVideoIdSchema,
    title: z.string().trim().min(1).max(1000).optional(),
    capturedAt: z.string().datetime(),
    visibleMetadata: metadataSchema.default({}),
    /** The transcript read from the page; without it the desktop reads the video's captions. */
    transcript: youtubePageTranscriptSchema.optional()
  })
  .strict();
export type CaptureYouTubeVideoRequest = z.infer<typeof captureYouTubeVideoRequestSchema>;

/**
 * What a managed vault file projects. `topic` is a topic's map of content (a folder note): an
 * outward-only projection, so it is never an editorial target (`obsidianEditOperationSchema`).
 */
export const obsidianMemoraTypeSchema = z.enum([
  "source_item",
  "atomic_note",
  "wiki_page",
  "wiki_index",
  "source_reference",
  "source_relation",
  "topic"
]);
export type ObsidianMemoraType = z.infer<typeof obsidianMemoraTypeSchema>;
export const obsidianManagedFrontmatterSchema = z
  .object({
    memoraId: z.string().uuid(),
    memoraType: obsidianMemoraTypeSchema,
    memoraSourceId: z.string().uuid().optional(),
    memoraDocumentId: z.string().uuid().optional(),
    memoraRootSourceId: z.string().uuid().optional(),
    memoraDivisionId: z.string().min(1).optional(),
    memoraDocumentRevisionId: z.string().uuid().optional(),
    memoraWikiSchema: z.union([z.literal(1), z.literal(2)]).optional(),
    memoraLayout: z.literal(2).optional(),
    memoraLinkMap: z
      .array(z.object({ rendered: z.string().max(2000), canonical: z.string().max(2000) }).strict())
      .max(1000)
      .optional(),
    memoraLayoutLanguage: z.enum(["en", "pt-BR", "it", "fr", "es"]).optional(),
    memoraRevisionId: z.string().min(1).optional(),
    memoraManaged: z.literal(true),
    memoraSyncVersion: z.number().int().nonnegative(),
    memoraContentHash: sha256Schema
  })
  .strict();
export type ObsidianManagedFrontmatter = z.infer<typeof obsidianManagedFrontmatterSchema>;

export * from "./obsidian-format.js";

export const importObsidianNoteRequestSchema = z
  .object({
    requestId: requestIdSchema,
    relativePath: relativePathSchema,
    title: z.string().trim().min(1).max(1000).optional(),
    markdown: z.string(),
    frontmatter: obsidianManagedFrontmatterSchema.optional(),
    contentHash: sha256Schema,
    mtimeMs: z.number().int().nonnegative()
  })
  .strict();
export type ImportObsidianNoteRequest = z.infer<typeof importObsidianNoteRequestSchema>;

export const obsidianFileChangedEventSchema = z
  .object({
    eventId: requestIdSchema,
    kind: z.enum(["created", "modified"]),
    occurredAt: z.string().datetime(),
    note: importObsidianNoteRequestSchema.extend({ frontmatter: obsidianManagedFrontmatterSchema })
  })
  .strict();
export type ObsidianFileChangedEvent = z.infer<typeof obsidianFileChangedEventSchema>;

export const obsidianFileMovedEventSchema = z
  .object({
    eventId: requestIdSchema,
    occurredAt: z.string().datetime(),
    memoraId: z.string().uuid(),
    previousRelativePath: relativePathSchema,
    relativePath: relativePathSchema,
    syncVersion: z.number().int().nonnegative(),
    mtimeMs: z.number().int().nonnegative()
  })
  .strict();
export type ObsidianFileMovedEvent = z.infer<typeof obsidianFileMovedEventSchema>;

export const obsidianFileDeletedEventSchema = z
  .object({
    eventId: requestIdSchema,
    occurredAt: z.string().datetime(),
    memoraId: z.string().uuid(),
    relativePath: relativePathSchema,
    syncVersion: z.number().int().nonnegative()
  })
  .strict();
export type ObsidianFileDeletedEvent = z.infer<typeof obsidianFileDeletedEventSchema>;

export const obsidianReconciliationRequestSchema = z
  .object({
    requestId: requestIdSchema,
    scannedAt: z.string().datetime(),
    files: z.array(
      z
        .object({
          relativePath: relativePathSchema,
          frontmatter: obsidianManagedFrontmatterSchema,
          contentHash: sha256Schema,
          mtimeMs: z.number().int().nonnegative(),
          markdown: z.string().optional()
        })
        .strict()
    )
  })
  .strict();
export type ObsidianReconciliationRequest = z.infer<typeof obsidianReconciliationRequestSchema>;

/**
 * Why a job a client started did not succeed (1.1.0). The gateway maps the job's stored error to one
 * of these codes and never sends the error's text, which can hold paths or provider messages.
 */
export const integrationJobErrorCodeSchema = z.enum([
  "processing_failed",
  "conversion_failed",
  "model_unavailable",
  "interrupted",
  "canceled"
]);
export type IntegrationJobErrorCode = z.infer<typeof integrationJobErrorCodeSchema>;

export const jobProgressEventSchema = z
  .object({
    eventId: requestIdSchema,
    type: z.literal("job-progress"),
    jobId: z.string().uuid(),
    status: z.enum(["queued", "running", "succeeded", "failed", "canceled"]),
    progress: z.number().min(0).max(1),
    emittedAt: z.string().datetime(),
    /** One of `integrationJobErrorCodeSchema` since 1.1.0; read as an open string for tolerance. */
    errorCode: z.string().min(1).optional()
  })
  .strict();
export type JobProgressEvent = z.infer<typeof jobProgressEventSchema>;

/**
 * The error codes of the gateway's error body, with the HTTP status each one is sent with. A client
 * maps the code; `messageKey` refines it (for example `errors.conversion.emptyResult` under
 * `invalid_request`) and `retryable` says whether the same request may succeed later.
 */
export const integrationErrorCodeSchema = z.enum([
  /** 400, or 422 for a capture that holds no text. */
  "invalid_request",
  /** 409: the client's contract major is not this gateway's. */
  "incompatible_contract",
  /** 401: no, an unknown, a revoked or an expired token; the client handshakes again. */
  "unauthorized",
  /** 403: the capability is not granted, or the request's Host or Origin is not allowed. */
  "forbidden",
  /** 404. */
  "not_found",
  /** 409. */
  "conflict",
  /** Never sent by the gateway: what a client reports when it cannot reach it. */
  "desktop_unavailable",
  /** 500. */
  "internal_error",
  /** 413 (1.1.0): the body is larger than the gateway reads. */
  "payload_too_large",
  /** 429 (1.1.0): too many failed authentications; retry after a pause. */
  "rate_limited"
]);
export type IntegrationErrorCode = z.infer<typeof integrationErrorCodeSchema>;

export const integrationErrorSchema = z
  .object({
    code: integrationErrorCodeSchema,
    messageKey: z.string().min(1),
    retryable: z.boolean(),
    details: metadataSchema.optional()
  })
  .strict();
export type IntegrationError = z.infer<typeof integrationErrorSchema>;

/**
 * What a capture tells the client beside its ids (1.1.0): `stored_only` (kept but not made
 * searchable: no embedding model is ready), `no_transcript` (a video kept without its transcript),
 * `metadata_unavailable` (the video's details could not be read; it is kept with what the page gave).
 */
export const integrationCaptureNoticeSchema = z.enum([
  "stored_only",
  "no_transcript",
  "metadata_unavailable"
]);
export type IntegrationCaptureNotice = z.infer<typeof integrationCaptureNoticeSchema>;

/**
 * A command's result. `duplicate: true` means the source was already in the Library (same address,
 * same content or same video): nothing was stored again and the ids are the existing source's.
 */
export const integrationCommandResultSchema = z
  .object({
    requestId: requestIdSchema,
    accepted: z.boolean(),
    sourceItemId: z.string().uuid().optional(),
    documentId: z.string().uuid().optional(),
    ingestionRunId: z.string().uuid().optional(),
    jobId: z.string().uuid().optional(),
    duplicate: z.boolean().optional(),
    syncStatus: z.enum(["synced", "conflict", "deleted", "ignored"]).optional(),
    /** Sent only when not empty (1.1.0). */
    notices: z.array(integrationCaptureNoticeSchema).min(1).max(8).optional()
  })
  .strict();
export type IntegrationCommandResult = z.infer<typeof integrationCommandResultSchema>;

export const integrationEventSchema = z.discriminatedUnion("type", [
  jobProgressEventSchema,
  z
    .object({
      eventId: requestIdSchema,
      type: z.literal("sync-status"),
      memoraId: z.string().uuid(),
      status: z.enum(["synced", "conflict", "deleted", "ignored"]),
      emittedAt: z.string().datetime()
    })
    .strict()
]);
export type IntegrationEvent = z.infer<typeof integrationEventSchema>;

export function normalizeIntegrationError(error: unknown): IntegrationError {
  if (error instanceof z.ZodError) {
    return {
      code: "invalid_request",
      messageKey: "integrations.errors.invalidRequest",
      retryable: false,
      details: {
        issues: error.issues.map((issue) => ({ path: issue.path.join("."), code: issue.code }))
      }
    };
  }
  return {
    code: "internal_error",
    messageKey: "integrations.errors.internal",
    retryable: true
  };
}

export * from "./obsidian-editing.js";

export * from "./obsidian-layout.js";

export * from "./connection-code.js";

export * from "./client-readers.js";
