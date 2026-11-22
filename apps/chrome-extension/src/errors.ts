import { parseIntegrationError } from "@app/integration-contracts";

/**
 * What can go wrong, as the person reads it: one code, one true message (`errorMessageKeys`). The
 * gateway's codes and the local conditions both map here, so the popup never has to guess; the
 * popup says "Memora is not open" only for `desktop_closed`, a refused connection.
 *
 * | code                  | when                                                                  |
 * | --------------------- | --------------------------------------------------------------------- |
 * | `not_paired`          | no connection saved                                                   |
 * | `token_rejected`      | the gateway answered 401 or 403: revoked, wrong client, not granted    |
 * | `desktop_closed`      | the request could not be made: refused, reset (never a timeout)        |
 * | `other_port`          | refused, and a Memora answers `/health` on another port of the range   |
 * | `timeout`             | no answer in time; the capture may or may not have been stored         |
 * | `no_selection`        | selection capture with nothing selected                                |
 * | `no_text`             | the page has nothing to send, or the gateway found no text in it       |
 * | `cannot_capture_page` | the browser refuses to inject (chrome://, the Web Store, a PDF viewer) |
 * | `too_large`           | over the byte budget, or the gateway's 413                             |
 * | `incompatible`        | the contract's major version differs                                   |
 * | `rate_limited`        | too many failed handshakes; wait                                       |
 * | `failed`              | anything else the gateway answered (500, 404, a body it cannot read)   |
 * | `endpoint_refused`    | the saved address is not a loopback address                            |
 * | `invalid_code`        | pasted text is not a connection code                                   |
 * | `wrong_client`        | a code made for another app (the Obsidian plugin)                      |
 * | `missing_fields`      | the advanced form lacks a value                                        |
 * | `connect_timeout`     | the handshake got no answer in time (nothing was sent yet)            |
 * | `page_unreadable`     | the page's structure cannot be read safely (clobbered, malformed)      |
 * | `no_active_tab`       | no tab to capture                                                      |
 * | `selection_unreadable`| the selection may be in a frame the extension cannot reach             |
 */
export const extensionErrorCodes = [
  "not_paired",
  "token_rejected",
  "desktop_closed",
  "other_port",
  "timeout",
  "no_selection",
  "no_text",
  "cannot_capture_page",
  "too_large",
  "incompatible",
  "rate_limited",
  "failed",
  "endpoint_refused",
  "invalid_code",
  "wrong_client",
  "missing_fields",
  "connect_timeout",
  "page_unreadable",
  "no_active_tab",
  "selection_unreadable"
] as const;
export type ExtensionErrorCode = (typeof extensionErrorCodes)[number];

/** The `_locales` message that says each error, in the person's language. */
export const errorMessageKeys: Record<ExtensionErrorCode, string> = {
  not_paired: "errorNotPaired",
  token_rejected: "errorTokenRejected",
  desktop_closed: "errorDesktopClosed",
  other_port: "errorOtherPort",
  timeout: "errorTimeout",
  no_selection: "errorNoSelection",
  no_text: "errorNoText",
  cannot_capture_page: "errorCannotCapturePage",
  too_large: "errorTooLarge",
  incompatible: "errorIncompatible",
  rate_limited: "errorRateLimited",
  failed: "errorFailed",
  endpoint_refused: "errorEndpointRefused",
  invalid_code: "errorInvalidCode",
  wrong_client: "errorWrongClient",
  missing_fields: "errorMissingFields",
  connect_timeout: "errorConnectTimeout",
  page_unreadable: "errorPageUnreadable",
  no_active_tab: "errorNoActiveTab",
  selection_unreadable: "errorSelectionUnreadable"
};

export interface ExtensionErrorOptions {
  /** The gateway's own code, when the gateway answered; it becomes the error's `message`. */
  gatewayCode?: string;
  retryable?: boolean;
  /** For `other_port`: the port a Memora answered on. */
  port?: number;
  cause?: unknown;
}

/**
 * The one error type that leaves the client and the capture builders. `message` is the gateway's
 * code when there is one (`unauthorized`, `payload_too_large`, `forbidden`, ...), else the
 * extension code: the contract test reads failures through it.
 */
export class ExtensionError extends Error {
  public readonly code: ExtensionErrorCode;
  public readonly gatewayCode: string | undefined;
  public readonly retryable: boolean;
  public readonly port: number | undefined;

  public constructor(code: ExtensionErrorCode, options: ExtensionErrorOptions = {}) {
    super(options.gatewayCode ?? code, options.cause === undefined ? {} : { cause: options.cause });
    this.name = "ExtensionError";
    this.code = code;
    this.gatewayCode = options.gatewayCode;
    this.retryable = options.retryable ?? defaultRetryable[code];
    this.port = options.port;
  }
}

const defaultRetryable: Record<ExtensionErrorCode, boolean> = {
  not_paired: false,
  token_rejected: false,
  desktop_closed: true,
  other_port: false,
  timeout: true,
  no_selection: false,
  no_text: false,
  cannot_capture_page: false,
  too_large: false,
  incompatible: false,
  rate_limited: true,
  failed: true,
  endpoint_refused: false,
  invalid_code: false,
  wrong_client: false,
  missing_fields: false,
  connect_timeout: true,
  page_unreadable: false,
  no_active_tab: false,
  selection_unreadable: false
};

/** The error code the gateway's `errors.conversion.emptyResult` message key stands for. */
const emptyResultKey = "errors.conversion.emptyResult";

/**
 * Maps a gateway answer that was not a success. `body` is whatever the response held (parsed JSON,
 * or null): a body that is not a gateway error (an HTML page from another server) is read by its
 * status alone.
 */
export function errorFromGatewayResponse(status: number, body: unknown): ExtensionError {
  const gateway = parseIntegrationError(body);
  const options = (gatewayCode?: string): ExtensionErrorOptions => ({
    ...(gatewayCode ? { gatewayCode } : {}),
    ...(gateway ? { retryable: gateway.retryable } : {})
  });
  if (!gateway) {
    if (status === 401 || status === 403)
      return new ExtensionError("token_rejected", { gatewayCode: `gateway_${status}` });
    if (status === 413)
      return new ExtensionError("too_large", { gatewayCode: "payload_too_large" });
    if (status === 429) return new ExtensionError("rate_limited", { gatewayCode: "rate_limited" });
    return new ExtensionError("failed", { gatewayCode: `gateway_${status}` });
  }
  switch (gateway.code) {
    case "unauthorized":
    case "forbidden":
      return new ExtensionError("token_rejected", options(gateway.code));
    case "payload_too_large":
      return new ExtensionError("too_large", options(gateway.code));
    case "rate_limited":
      return new ExtensionError("rate_limited", options(gateway.code));
    case "incompatible_contract":
      return new ExtensionError("incompatible", options(gateway.code));
    case "invalid_request":
      return new ExtensionError(
        gateway.messageKey === emptyResultKey ? "no_text" : "failed",
        options(gateway.code)
      );
    default:
      return new ExtensionError("failed", options(gateway.code));
  }
}

/** True for what `fetch` throws when a signal's timeout (or an abort) ended the request. */
export function isTimeoutError(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/** Any thrown value as an `ExtensionError`; what is not one is `failed`. */
export function toExtensionError(error: unknown): ExtensionError {
  if (error instanceof ExtensionError) return error;
  if (isTimeoutError(error)) return new ExtensionError("timeout", { cause: error });
  return new ExtensionError("failed", { cause: error });
}

/** The shape that crosses `chrome.runtime.sendMessage` (an Error does not survive it). */
export interface SerializedExtensionError {
  code: ExtensionErrorCode;
  gatewayCode?: string | undefined;
  retryable: boolean;
  port?: number | undefined;
}

export function serializeExtensionError(error: ExtensionError): SerializedExtensionError {
  return {
    code: error.code,
    ...(error.gatewayCode ? { gatewayCode: error.gatewayCode } : {}),
    retryable: error.retryable,
    ...(error.port === undefined ? {} : { port: error.port })
  };
}
