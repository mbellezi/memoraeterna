import { z } from "zod";

import {
  integrationCaptureNoticeSchema,
  integrationCapabilitySchema,
  integrationCommandResultSchema,
  integrationErrorCodeSchema,
  integrationErrorSchema,
  integrationHandshakeResponseSchema,
  jobProgressEventSchema,
  type IntegrationCommandResult,
  type IntegrationError,
  type IntegrationEvent,
  type IntegrationHandshakeResponse
} from "./index.js";

/**
 * Tolerant readers of what the gateway sends, for clients (1.1.0). A newer gateway of the same
 * major may add keys and enum values: these readers drop unknown keys, drop unknown values from
 * lists (capabilities, notices), read an unknown error code as `internal_error` and an unknown event
 * as null, so a client keeps working. Known keys are still validated. The schemas are built on first
 * use: this module and `index.ts` import each other.
 */

let readers: ReturnType<typeof buildReaders> | null = null;

function buildReaders() {
  const knownOnly = <T extends z.ZodType>(item: T) =>
    z.preprocess(
      (value) =>
        Array.isArray(value) ? value.filter((entry) => item.safeParse(entry).success) : value,
      z.array(item)
    );
  const handshake = z.object({
    ...integrationHandshakeResponseSchema.shape,
    capabilities: knownOnly(integrationCapabilitySchema)
  });
  const command = z.object({
    ...integrationCommandResultSchema.shape,
    notices: knownOnly(integrationCaptureNoticeSchema).optional(),
    // Optional first: a capture result carries no sync status, and a bare `unknown()` key is required.
    syncStatus: z
      .unknown()
      .optional()
      .transform((value) =>
        integrationCommandResultSchema.shape.syncStatus.safeParse(value).success
          ? (value as IntegrationCommandResult["syncStatus"])
          : undefined
      )
  });
  const error = z.object({
    ...integrationErrorSchema.shape,
    code: z
      .unknown()
      .transform((value) =>
        integrationErrorCodeSchema.safeParse(value).success
          ? (value as IntegrationError["code"])
          : ("internal_error" as const)
      )
  });
  const jobProgress = z.object(jobProgressEventSchema.shape);
  const syncStatus = z.object({
    eventId: z.string().uuid(),
    type: z.literal("sync-status"),
    memoraId: z.string().uuid(),
    status: z.enum(["synced", "conflict", "deleted", "ignored"]),
    emittedAt: z.string().datetime()
  });
  return { handshake, command, error, jobProgress, syncStatus };
}

function current() {
  readers ??= buildReaders();
  return readers;
}

/** The handshake response; throws when a known field is invalid. */
export function parseIntegrationHandshakeResponse(value: unknown): IntegrationHandshakeResponse {
  return current().handshake.parse(value);
}

/** A command result; throws when a known field is invalid. */
export function parseIntegrationCommandResult(value: unknown): IntegrationCommandResult {
  const { syncStatus, notices, ...rest } = current().command.parse(value);
  return {
    ...rest,
    ...(syncStatus ? { syncStatus } : {}),
    ...(notices && notices.length > 0 ? { notices } : {})
  };
}

/** An error body; null when the body is not one (for example an HTML page from another server). */
export function parseIntegrationError(value: unknown): IntegrationError | null {
  const parsed = current().error.safeParse(value);
  if (!parsed.success) return null;
  const { details, ...rest } = parsed.data;
  return { ...rest, ...(details ? { details } : {}) };
}

/** An event; null for an event type or a value this client does not know. */
export function parseIntegrationEvent(value: unknown): IntegrationEvent | null {
  if (typeof value !== "object" || value === null) return null;
  const type = (value as { type?: unknown }).type;
  const reader =
    type === "job-progress"
      ? current().jobProgress
      : type === "sync-status"
        ? current().syncStatus
        : null;
  const parsed = reader?.safeParse(value);
  return parsed?.success ? (parsed.data as IntegrationEvent) : null;
}
