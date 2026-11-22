import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExtensionError, errorFromGatewayResponse } from "./errors.js";
import {
  ChromeGatewayClient,
  memorySessionStore,
  type GatewayClientSettings,
  type StoredSession
} from "./integration-client.js";
import {
  clientId,
  commandBody,
  errorBody,
  gatewayResponder,
  handshakeBody,
  jsonResponse,
  pairingToken,
  requestId,
  sourceId,
  stubFetch
} from "./test-support.js";

const settings: GatewayClientSettings = {
  gatewayBaseUrl: "http://127.0.0.1:47831",
  clientId,
  pairingToken
};
const capture = "/v1/capture/web-page";

function newClient(overrides: Partial<GatewayClientSettings> = {}, store = memorySessionStore()) {
  return new ChromeGatewayClient(async () => ({ ...settings, ...overrides }), {
    sessionStore: store
  });
}

async function failure(promise: Promise<unknown>): Promise<ExtensionError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ExtensionError);
    return error as ExtensionError;
  }
  throw new Error("expected a failure");
}

beforeEach(() => {
  vi.stubGlobal("chrome", { runtime: { id: "abcdefghijklmnopabcdefghijklmnop" } });
  // The audit's WebSocket is gone: nothing may open one.
  vi.stubGlobal(
    "WebSocket",
    class {
      public constructor() {
        throw new Error("the client must not open a WebSocket");
      }
    }
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("handshake and session", () => {
  it("handshakes once with the three capture capabilities and no progress capability", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const client = newClient();
    await client.post(capture, { x: 1 });
    await client.post(capture, { x: 2 });
    const handshakes = requests.filter((request) => request.url.endsWith("/v1/handshake"));
    expect(handshakes).toHaveLength(1);
    const body = handshakes[0]!.body as { capabilities: string[]; client: { kind: string } };
    expect(body.capabilities).toEqual([
      "capture-web-page",
      "capture-selection",
      "capture-youtube-video"
    ]);
    expect(body.client.kind).toBe("chrome-extension");
    expect(handshakes[0]!.headers.authorization).toBe(`Bearer ${pairingToken}`);
    // Commands carry the session token, never the pairing token.
    const commands = requests.filter((request) => request.url.endsWith(capture));
    expect(commands.map((request) => request.headers.authorization)).toEqual([
      `Bearer ${"s".repeat(43)}`,
      `Bearer ${"s".repeat(43)}`
    ]);
  });

  it("keeps the session in its store and reuses it after a restart of the worker", async () => {
    const store = memorySessionStore();
    const { requests } = stubFetch(gatewayResponder());
    await newClient({}, store).post(capture, {});
    expect((await store.load())?.sessionToken).toBe("s".repeat(43));
    await newClient({}, store).post(capture, {});
    expect(requests.filter((request) => request.url.endsWith("/v1/handshake"))).toHaveLength(1);
  });

  it("does not reuse a session opened for another address or client, or about to expire", async () => {
    const store = memorySessionStore();
    const { requests } = stubFetch(gatewayResponder());
    const stale: StoredSession = {
      endpoint: "http://127.0.0.1:47832",
      clientId,
      sessionToken: "x".repeat(43),
      expiresAtMs: Date.now() + 3_600_000
    };
    await store.save(stale);
    await newClient({}, store).post(capture, {});
    await store.save({
      ...stale,
      endpoint: settings.gatewayBaseUrl,
      expiresAtMs: Date.now() + 30_000
    });
    await newClient({}, store).post(capture, {});
    expect(requests.filter((request) => request.url.endsWith("/v1/handshake"))).toHaveLength(2);
  });

  it("shares one handshake between concurrent commands", async () => {
    const { requests } = stubFetch(gatewayResponder());
    const client = newClient();
    await Promise.all([
      client.post(capture, {}),
      client.post(capture, {}),
      client.post(capture, {})
    ]);
    expect(requests.filter((request) => request.url.endsWith("/v1/handshake"))).toHaveLength(1);
  });

  it("answers a 401 for the session with one new handshake and one retry", async () => {
    const { requests } = stubFetch(gatewayResponder([401, 202]));
    const result = await newClient().post(capture, {});
    expect(result.accepted).toBe(true);
    expect(requests.filter((request) => request.url.endsWith("/v1/handshake"))).toHaveLength(2);
    expect(requests.filter((request) => request.url.endsWith(capture))).toHaveLength(2);
  });

  it("does not loop when the retry is refused too", async () => {
    const { requests } = stubFetch(gatewayResponder([401]));
    const error = await failure(newClient().post(capture, {}));
    expect(error.code).toBe("token_rejected");
    expect(error.message).toBe("unauthorized");
    expect(requests.filter((request) => request.url.endsWith("/v1/handshake"))).toHaveLength(2);
    expect(requests.filter((request) => request.url.endsWith(capture))).toHaveLength(2);
  });

  it("reads a revoked pairing (401 at the handshake) as token_rejected", async () => {
    stubFetch(() => jsonResponse(401, errorBody("unauthorized")));
    expect((await failure(newClient().connect())).code).toBe("token_rejected");
  });

  it("reads a result that leaves syncStatus out, as every capture result does", async () => {
    stubFetch(gatewayResponder([202], commandBody({ notices: ["stored_only"], duplicate: true })));
    const result = await newClient().post(capture, {});
    expect(result).toEqual({
      requestId,
      accepted: true,
      sourceItemId: sourceId,
      duplicate: true,
      notices: ["stored_only"]
    });
  });

  it("reads an unreadable handshake or result as failed", async () => {
    stubFetch(() => jsonResponse(200, { nonsense: true }));
    expect((await failure(newClient().connect())).code).toBe("failed");
    stubFetch((request) =>
      request.url.endsWith("/v1/handshake")
        ? jsonResponse(200, handshakeBody())
        : jsonResponse(202, { accepted: "yes" })
    );
    expect((await failure(newClient().post(capture, {}))).code).toBe("failed");
  });
});

describe("where the token may go", () => {
  it.each([
    "https://127.0.0.1:47831",
    "http://example.com:47831",
    "http://127.0.0.1.evil.example:47831",
    "http://user:pass@127.0.0.1:47831",
    "http://127.0.0.1",
    "http://127.0.0.1:47831/path",
    "http://[::1]:47831",
    "http://127.0.0.1:0",
    "http://127.0.0.1:65536",
    "http://0.0.0.0:47831",
    "ftp://127.0.0.1:47831",
    "not a url"
  ])("refuses %s before any request", async (address) => {
    const { fetcher } = stubFetch(gatewayResponder());
    const client = newClient({ gatewayBaseUrl: address });
    expect((await failure(client.connect())).code).toBe("endpoint_refused");
    expect((await failure(client.post(capture, {}))).code).toBe("endpoint_refused");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rewrites a typed localhost and a trailing slash to 127.0.0.1 and sends there only", async () => {
    const { requests } = stubFetch(gatewayResponder());
    await newClient({ gatewayBaseUrl: "http://localhost:47831/" }).post(capture, {});
    expect(new Set(requests.map((request) => new URL(request.url).origin))).toEqual(
      new Set(["http://127.0.0.1:47831"])
    );
  });

  it("accepts every port from 1 to 65535 on 127.0.0.1", async () => {
    for (const port of [1, 47831, 65535]) {
      const { requests } = stubFetch(gatewayResponder());
      await newClient({ gatewayBaseUrl: `http://127.0.0.1:${port}` }).connect();
      expect(requests[0]!.url).toBe(`http://127.0.0.1:${port}/v1/handshake`);
    }
  });

  it("never follows a redirect (manual) and sends no cookies", async () => {
    const { requests } = stubFetch(gatewayResponder());
    await newClient().post(capture, {});
    for (const request of requests) {
      expect(request.init.redirect).toBe("manual");
      expect(request.init.credentials).toBe("omit");
    }
  });

  it("reads a redirect as a failure that is not 'closed': no token follows it and no port is probed", async () => {
    const { requests } = stubFetch(
      () => new Response(null, { status: 302, headers: { location: "http://evil.example/" } })
    );
    const error = await failure(newClient().connect());
    expect(error.code).toBe("failed");
    expect(error.message).toBe("unexpected_redirect");
    expect(requests).toHaveLength(1);
    // Chrome reports a manual redirect as an opaque response with status 0.
    const opaque = new Response(null, { status: 200 });
    Object.defineProperty(opaque, "type", { value: "opaqueredirect" });
    stubFetch(() => opaque);
    expect((await failure(newClient().connect())).message).toBe("unexpected_redirect");
  });

  it("asks for pairing when a value is missing", async () => {
    const { fetcher } = stubFetch(gatewayResponder());
    expect((await failure(newClient({ pairingToken: " " }).connect())).code).toBe("not_paired");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("when the stored endpoint does not answer", () => {
  it("says the desktop is closed when nothing answers anywhere, probing without the token", async () => {
    const { requests } = stubFetch(() => "refused");
    const error = await failure(newClient().post(capture, {}));
    expect(error.code).toBe("desktop_closed");
    const probes = requests.filter((request) => request.url.endsWith("/health"));
    expect(probes.map((request) => new URL(request.url).port).sort()).toEqual([
      "47832",
      "47833",
      "47834",
      "47835",
      "47836",
      "47837",
      "47838",
      "47839",
      "47840"
    ]);
    for (const probe of probes) {
      expect(probe.method).toBe("GET");
      expect(probe.headers.authorization).toBeUndefined();
      expect(probe.body).toBeUndefined();
    }
  });

  it("tells the person Memora is on another port, and never sends the token there", async () => {
    const { requests } = stubFetch((request) => {
      if (request.url === "http://127.0.0.1:47834/health")
        return jsonResponse(200, { status: "ready", contractVersion: "1.1.0" });
      return "refused";
    });
    const error = await failure(newClient().post(capture, {}));
    expect(error.code).toBe("other_port");
    expect(error.port).toBe(47834);
    for (const request of requests) {
      if (new URL(request.url).port !== "47831")
        expect(request.headers.authorization, request.url).toBeUndefined();
    }
    // It never switched: nothing but the probe went to 47834.
    expect(requests.filter((request) => request.url.includes(":47834"))).toHaveLength(1);
  });

  it("ignores an answer on another port that is not a Memora gateway", async () => {
    stubFetch((request) =>
      request.url.endsWith(":47835/health") ? jsonResponse(200, { hello: "world" }) : "refused"
    );
    expect((await failure(newClient().post(capture, {}))).code).toBe("desktop_closed");
  });

  it("does not probe when the gateway answered, even with an error", async () => {
    const { requests } = stubFetch(() => jsonResponse(500, errorBody("internal_error")));
    const error = await failure(newClient().connect());
    expect(error.code).toBe("failed");
    expect(requests.filter((request) => request.url.endsWith("/health"))).toHaveLength(0);
  });
});

describe("what the token-less health check says", () => {
  it("answers: a gateway says ready, and no token is sent (it says nothing about the pairing)", async () => {
    const { requests } = stubFetch(gatewayResponder());
    expect(await newClient().checkHealth()).toEqual({ link: "answered" });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.headers.authorization).toBeUndefined();
  });

  it("refused: only a refused connection, with nothing on another port", async () => {
    stubFetch(() => "refused");
    expect(await newClient().checkHealth()).toEqual({ link: "refused" });
  });

  it("other_port: refused here, a gateway answers elsewhere", async () => {
    stubFetch((request) =>
      request.url === "http://127.0.0.1:47835/health"
        ? jsonResponse(200, { status: "ready", contractVersion: "1.1.0" })
        : "refused"
    );
    expect(await newClient().checkHealth()).toEqual({
      link: "other_port",
      otherPort: 47835
    });
  });

  it("unknown: a stored port that answers with something that is not Memora is looked at like a silent one, and nothing carries a token", async () => {
    for (const answer of [
      () => jsonResponse(500, errorBody("internal_error")),
      () => jsonResponse(404, errorBody("not_found")),
      () => jsonResponse(200, { status: "starting" }),
      () => new Response("<html>not a gateway</html>", { status: 200 })
    ]) {
      const { requests } = stubFetch(answer);
      expect(await newClient().checkHealth()).toEqual({ link: "unknown" });
      // The stored port, then the other nine ports of the range: every one a token-less GET /health.
      expect(requests).toHaveLength(10);
      for (const request of requests) {
        expect(request.method).toBe("GET");
        expect(request.headers.authorization).toBeUndefined();
      }
    }
  });

  it("other_port: the stored port answers with something else and a Memora answers elsewhere", async () => {
    stubFetch((request) =>
      request.url === "http://127.0.0.1:47836/health"
        ? jsonResponse(200, { status: "ready", contractVersion: "1.1.0" })
        : jsonResponse(200, { hello: "squatter" })
    );
    expect(await newClient().checkHealth()).toEqual({ link: "other_port", otherPort: 47836 });
  });

  it("unknown: a timeout and a redirect make no claim and look nowhere else", async () => {
    const redirected = stubFetch(
      () => new Response(null, { status: 301, headers: { location: "http://x/" } })
    );
    expect((await newClient().checkHealth()).link).toBe("unknown");
    expect(redirected.requests).toHaveLength(1);
    stubFetch(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal?.addEventListener("abort", () => reject(request.signal?.reason));
        })
    );
    const client = new ChromeGatewayClient(async () => settings, {
      sessionStore: memorySessionStore(),
      timeouts: { health: 20 }
    });
    expect((await client.checkHealth()).link).toBe("unknown");
  });

  it("refuses an address that is not accepted instead of probing", async () => {
    const { fetcher } = stubFetch(gatewayResponder());
    expect(
      (await failure(newClient({ gatewayBaseUrl: "http://[::1]:47831" }).checkHealth())).code
    ).toBe("endpoint_refused");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("a pairing the desktop refuses", () => {
  function marking() {
    const marks: string[] = [];
    const client = new ChromeGatewayClient(async () => settings, {
      sessionStore: memorySessionStore(),
      onPairingRejected: async () => {
        marks.push("rejected");
      }
    });
    return { client, marks };
  }

  it("is marked when a handshake made with the pairing token is answered 401 or 403", async () => {
    for (const status of [401, 403]) {
      stubFetch(() =>
        jsonResponse(status, errorBody(status === 401 ? "unauthorized" : "forbidden"))
      );
      const { client, marks } = marking();
      expect((await failure(client.connect())).code).toBe("token_rejected");
      expect(marks, String(status)).toEqual(["rejected"]);
    }
  });

  it("is marked when a capture's 401 is followed by a refused handshake, once", async () => {
    stubFetch((request) =>
      request.url.endsWith("/v1/handshake")
        ? jsonResponse(401, errorBody("unauthorized"))
        : jsonResponse(401, errorBody("unauthorized"))
    );
    const { client, marks } = marking();
    expect((await failure(client.post(capture, {}))).code).toBe("token_rejected");
    expect(marks).toEqual(["rejected"]);
  });

  it("is never marked for a timeout, the throttle, a server error, a closed desktop or a good answer", async () => {
    const cases: Array<() => Response | "refused"> = [
      () => jsonResponse(429, errorBody("rate_limited")),
      () => jsonResponse(500, errorBody("internal_error")),
      () => jsonResponse(409, errorBody("incompatible_contract")),
      () => "refused"
    ];
    for (const answer of cases) {
      stubFetch(answer);
      const { client, marks } = marking();
      await failure(client.connect());
      expect(marks).toEqual([]);
    }
    stubFetch(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal?.addEventListener("abort", () => reject(request.signal?.reason));
        })
    );
    const slow = new ChromeGatewayClient(async () => settings, {
      sessionStore: memorySessionStore(),
      timeouts: { handshake: 20 },
      onPairingRejected: async () => {
        throw new Error("a timeout must not mark the pairing");
      }
    });
    expect((await failure(slow.connect())).code).toBe("connect_timeout");
    stubFetch(gatewayResponder());
    const good = marking();
    await good.client.connect();
    expect(good.marks).toEqual([]);
  });

  it("a failure of the marking itself never changes the answer", async () => {
    stubFetch(() => jsonResponse(401, errorBody("unauthorized")));
    const client = new ChromeGatewayClient(async () => settings, {
      sessionStore: memorySessionStore(),
      onPairingRejected: async () => {
        throw new Error("storage is broken");
      }
    });
    expect((await failure(client.connect())).code).toBe("token_rejected");
  });
});

describe("timeouts", () => {
  it("puts an abort signal with a timeout on every request", async () => {
    const { requests } = stubFetch(gatewayResponder());
    await newClient().post(capture, {});
    await newClient().checkHealth();
    expect(requests.length).toBeGreaterThan(2);
    for (const request of requests) expect(request.signal).toBeInstanceOf(AbortSignal);
  });

  it("gives up with timeout when the gateway does not answer in time", async () => {
    stubFetch(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal?.addEventListener("abort", () => reject(request.signal?.reason));
        })
    );
    const client = new ChromeGatewayClient(async () => settings, {
      sessionStore: memorySessionStore(),
      timeouts: { handshake: 20 }
    });
    const error = await failure(client.connect());
    expect(error.code).toBe("connect_timeout");
  });

  it("says timeout, not connect_timeout, when a capture is the one that got no answer", async () => {
    stubFetch((request) =>
      request.url.endsWith("/v1/handshake")
        ? jsonResponse(200, handshakeBody())
        : new Promise<Response>((_resolve, reject) => {
            request.signal?.addEventListener("abort", () => reject(request.signal?.reason));
          })
    );
    const client = new ChromeGatewayClient(async () => settings, {
      sessionStore: memorySessionStore(),
      timeouts: { capture: 20 }
    });
    expect((await failure(client.post(capture, {}))).code).toBe("timeout");
  });
});

describe("error mapping", () => {
  const cases: Array<[number, unknown, string]> = [
    [401, errorBody("unauthorized"), "token_rejected"],
    [403, errorBody("forbidden"), "token_rejected"],
    [413, errorBody("payload_too_large"), "too_large"],
    [429, errorBody("rate_limited", "integrations.errors.rateLimited", true), "rate_limited"],
    [409, errorBody("incompatible_contract"), "incompatible"],
    [422, errorBody("invalid_request", "errors.conversion.emptyResult"), "no_text"],
    [400, errorBody("invalid_request", "integrations.errors.invalidRequest"), "failed"],
    [500, errorBody("internal_error", "integrations.errors.internal", true), "failed"],
    [404, errorBody("not_found"), "failed"],
    [409, errorBody("conflict"), "failed"],
    [500, errorBody("some_future_code"), "failed"],
    [401, "<html>nope</html>", "token_rejected"],
    [413, null, "too_large"],
    [429, null, "rate_limited"],
    [502, null, "failed"]
  ];
  it.each(cases)("maps %i %j to %s", (status, body, code) => {
    expect(errorFromGatewayResponse(status, body).code).toBe(code);
  });

  it("keeps the gateway's code as the message and its retryable flag", () => {
    const error = errorFromGatewayResponse(
      500,
      errorBody("internal_error", "integrations.errors.internal", true)
    );
    expect(error.message).toBe("internal_error");
    expect(error.retryable).toBe(true);
    expect(errorFromGatewayResponse(413, errorBody("payload_too_large")).retryable).toBe(false);
  });

  it("says desktop_closed only for a refused connection", async () => {
    stubFetch(() => jsonResponse(500, errorBody("internal_error")));
    expect((await failure(newClient().connect())).code).not.toBe("desktop_closed");
    stubFetch(() => "refused");
    expect((await failure(newClient().connect())).code).toBe("desktop_closed");
  });
});

describe("disconnect", () => {
  it("forgets the session", async () => {
    const store = memorySessionStore();
    const { requests } = stubFetch(gatewayResponder());
    const client = newClient({}, store);
    await client.post(capture, {});
    client.disconnect();
    await vi.waitFor(async () => expect(await store.load()).toBeNull());
    await client.post(capture, {});
    expect(requests.filter((request) => request.url.endsWith("/v1/handshake"))).toHaveLength(2);
  });
});
