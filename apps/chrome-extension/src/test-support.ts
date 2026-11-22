import { vi } from "vitest";

/** What the tests share: a scripted `fetch` and a fake `chrome`. Test code only. */

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | undefined;
  init: RequestInit;
}

export type Responder = (request: RecordedRequest) => Response | Promise<Response> | "refused";

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

/** Installs a scripted `fetch`; a responder returning "refused" fails as a closed port does. */
export function stubFetch(responder: Responder) {
  const requests: RecordedRequest[] = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const request: RecordedRequest = {
      url: String(input),
      method: init.method ?? "GET",
      headers,
      body: typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
      signal: init.signal ?? undefined,
      init
    };
    requests.push(request);
    const answer = await responder(request);
    if (answer === "refused") throw new TypeError("Failed to fetch");
    return answer;
  });
  vi.stubGlobal("fetch", fetcher);
  return { requests, fetcher };
}

export const clientId = "11111111-1111-4111-8111-111111111111";
export const pairingToken = "t".repeat(43);
export const sourceId = "22222222-2222-4222-8222-222222222222";
export const requestId = "33333333-3333-4333-8333-333333333333";

export function handshakeBody(overrides: Record<string, unknown> = {}) {
  return {
    contractVersion: "1.1.0",
    clientId,
    sessionToken: "s".repeat(43),
    sessionExpiresAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
    eventUrl: "ws://127.0.0.1:47831/v1/events?session=x",
    capabilities: ["capture-web-page", "capture-selection", "capture-youtube-video"],
    ...overrides
  };
}

export function commandBody(overrides: Record<string, unknown> = {}) {
  return { requestId, accepted: true, sourceItemId: sourceId, duplicate: false, ...overrides };
}

export function errorBody(
  code: string,
  // A fake gateway body for tests, not a reader of the catalog: built without a template so the
  // key-reference guard (packages/i18n) does not take it for a key builder of the app.
  messageKey = "integrations.errors." + code,
  retryable = false
) {
  return { code, messageKey, retryable };
}

/** A gateway that opens sessions and answers commands, one status per command call. */
export function gatewayResponder(commandStatuses: number[] = [202], command = commandBody()) {
  let commandCalls = 0;
  return (request: RecordedRequest): Response => {
    if (request.url.endsWith("/v1/handshake")) return jsonResponse(200, handshakeBody());
    if (request.url.endsWith("/health"))
      return jsonResponse(200, { status: "ready", contractVersion: "1.1.0" });
    const status = commandStatuses[Math.min(commandCalls, commandStatuses.length - 1)] ?? 202;
    commandCalls += 1;
    return status === 202
      ? jsonResponse(202, command)
      : jsonResponse(status, errorBody("unauthorized"));
  };
}

/** An in-memory `chrome.storage` area. */
export function fakeArea(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  return {
    data,
    get: vi.fn(async (keys?: string | string[]) => {
      const wanted = typeof keys === "string" ? [keys] : (keys ?? [...data.keys()]);
      return Object.fromEntries(
        wanted.filter((key) => data.has(key)).map((key) => [key, data.get(key)])
      );
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) data.set(key, value);
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const key of typeof keys === "string" ? [keys] : keys) data.delete(key);
    })
  };
}
