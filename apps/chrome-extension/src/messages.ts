import {
  integrationCaptureNoticeSchema,
  integrationConnectionCodeMaxLength
} from "@app/integration-contracts";
import { z } from "zod";

import { extensionErrorCodes } from "./errors.js";

/**
 * The messages between the extension's own contexts: the popup asks, the worker answers. Both sides
 * parse what they receive with these schemas (RULES.md: Zod on every boundary); the worker also
 * checks who sent it (`isOwnContext`). The pairing token never travels in an answer.
 */

const strictObject = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

export const requestSchema = z.discriminatedUnion("type", [
  strictObject({ type: z.literal("get-state") }),
  strictObject({ type: z.literal("check-health") }),
  /** One authenticated handshake with the saved pairing: what makes the popup say "Conectado". */
  strictObject({ type: z.literal("confirm-session") }),
  strictObject({
    type: z.literal("pair-code"),
    code: z.string().max(integrationConnectionCodeMaxLength)
  }),
  strictObject({
    type: z.literal("pair-manual"),
    gatewayBaseUrl: z.string().max(200),
    clientId: z.string().max(100),
    /** Absent: keep the saved token (the form never shows it). */
    pairingToken: z.string().max(512).optional()
  }),
  strictObject({ type: z.literal("disconnect") }),
  strictObject({
    type: z.literal("capture"),
    mode: z.enum(["page", "selection"]),
    tabId: z.number().int().nonnegative()
  })
]);
export type ExtensionRequest = z.infer<typeof requestSchema>;
export type ExtensionRequestType = ExtensionRequest["type"];

const errorBody = strictObject({
  code: z.enum(extensionErrorCodes),
  gatewayCode: z.string().max(100).optional(),
  retryable: z.boolean(),
  port: z.number().int().min(1).max(65_535).optional()
});

export const captureOutcomeSchema = strictObject({
  kind: z.enum(["page", "selection", "youtube"]),
  /** The source was already in the Library; nothing was stored again. */
  duplicate: z.boolean(),
  sourceItemId: z.string().uuid().optional(),
  notices: z.array(integrationCaptureNoticeSchema).max(8),
  /** A page sent as text because its HTML was too large. */
  textOnly: z.boolean()
});
export type CaptureOutcome = z.infer<typeof captureOutcomeSchema>;

export const pairingStateSchema = strictObject({
  paired: z.boolean(),
  /** The saved address, for the "port" line; null when unpaired. */
  endpoint: z.string().nullable(),
  port: z.number().int().nullable(),
  clientId: z.string().nullable()
});
export type PairingState = z.infer<typeof pairingStateSchema>;

const failure = strictObject({ ok: z.literal(false), error: errorBody });
const success = <T extends z.ZodRawShape>(shape: T) =>
  strictObject({ ok: z.literal(true), ...shape });

export const responseSchemas = {
  "get-state": z.union([success({ state: pairingStateSchema }), failure]),
  "check-health": z.union([
    success({
      /** What the token-less `/health` of the saved address says (see `LinkState`). */
      link: z.enum(["refused", "answered", "unknown", "other_port"]),
      otherPort: z.number().int().min(1).max(65_535).optional()
    }),
    failure
  ]),
  "pair-code": z.union([success({ state: pairingStateSchema }), failure]),
  "pair-manual": z.union([success({ state: pairingStateSchema }), failure]),
  "confirm-session": z.union([success({}), failure]),
  disconnect: z.union([success({}), failure]),
  capture: z.union([success({ outcome: captureOutcomeSchema }), failure])
} as const satisfies Record<ExtensionRequestType, z.ZodType>;

export type ExtensionResponse<T extends ExtensionRequestType> = z.infer<
  (typeof responseSchemas)[T]
>;

/**
 * Whether a message came from one of this extension's own pages (the popup). Other extensions
 * reach `onMessageExternal` only, which this extension does not declare; a tab (a content script,
 * a web page) has `sender.tab` and is refused too.
 */
export function isOwnContext(
  sender: { id?: string | undefined; url?: string | undefined; tab?: unknown },
  extensionId: string,
  extensionOrigin: string
): boolean {
  return (
    sender.id === extensionId &&
    sender.tab === undefined &&
    typeof sender.url === "string" &&
    sender.url.startsWith(extensionOrigin)
  );
}
