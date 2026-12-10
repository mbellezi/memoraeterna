// The "Memora desktop" side of the extension proof: the REAL `IntegrationGateway` class (real
// authentication, real Host and Origin rules, real request validation, real error bodies) over an
// in-memory client store and a scripted ingestion service, loaded by path into this Node process
// without Electron (the way `integration-gateway.clients.test.ts` does).
//
// In front of it sits a thin recording proxy on the port the connection code names. The proxy is
// the only thing that is not the product: it copies every request into `log` (so a spec can say
// what the gateway RECEIVED, including token-less probes), can hold an answer back, can replace an
// answer the real gateway cannot produce with this client (`incompatible_contract`), and can be
// stopped and started again to play "Memora is not open". It forwards the request as it came, with
// only the Host header rewritten to the gateway's own authority.
import { randomUUID } from "node:crypto";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from "node:http";

import { encodeIntegrationConnectionCode } from "@app/integration-contracts";

import { networkConfig } from "../../../apps/desktop/src/main/config/network.ts";
import { IntegrationGateway } from "../../../apps/desktop/src/main/services/integration-gateway.ts";

type Notice = "stored_only" | "no_transcript" | "metadata_unavailable";

/** One request the gateway side received, as the proxy saw it. */
export interface LoggedRequest {
  method: string;
  path: string;
  /** The Authorization header, only for specs that assert on its presence (never printed). */
  authorization: string | undefined;
  origin: string | undefined;
  /** The Host header exactly as the BROWSER sent it: recorded before the proxy rewrites it for the gateway. */
  host: string | undefined;
  /** Every header the browser sent (they hold secrets: asserted on, never printed). */
  headers: IncomingHttpHeaders;
  /** The parsed JSON body, when there was one. */
  body: unknown;
  /** What the proxy answered. */
  status: number;
  /** The parsed JSON the gateway answered with, when it did. */
  answer: unknown;
}

/** What a capture does at the stub ingestion service (the part of the desktop behind the gateway). */
export interface CaptureScript {
  /** `duplicate` is answered for an address or video this desktop already stored. */
  notices: Notice[];
  /** Held back before answering (a slow desktop). */
  delayMs: number;
  /** Throws this at the gateway instead of storing (an `Error` message is what the gateway maps). */
  fail: string | null;
}

export interface Override {
  /** Matched against the request path. */
  path: string | RegExp;
  status: number;
  body: unknown;
  /** Answered once, then the real gateway answers again. */
  once: boolean;
}

/** A path whose requests are held back before the gateway sees them (a slow handshake, say). */
export interface Slow {
  path: string;
  ms: number;
}

export interface ExtensionPairing {
  clientId: string;
  token: string;
  /** The text a person pastes into the popup. */
  code: string;
}

export interface Desktop {
  /** The port the extension talks to (the proxy). */
  readonly port: number;
  readonly baseUrl: string;
  readonly log: LoggedRequest[];
  /** What reached the ingestion service, by route. */
  readonly stored: Array<{
    route: "web-page" | "selection" | "youtube";
    input: Record<string, unknown>;
  }>;
  /** The pictures of a page sent before it (F7), as the ingestion service received them. */
  readonly pictures: Array<Record<string, unknown>>;
  readonly script: CaptureScript;
  readonly overrides: Override[];
  readonly slow: Slow[];
  /** A fresh pairing for the Chrome extension (or the Obsidian plugin: a code the extension refuses). */
  pair(kind?: "chrome-extension" | "obsidian-plugin"): Promise<ExtensionPairing>;
  revoke(clientId: string): Promise<boolean>;
  /** Stops the proxy's listener: connections are refused until `open()`. */
  closeListener(): Promise<void>;
  open(): Promise<void>;
  /** Answers every request that is waiting for `script.delayMs` at once. */
  releaseHolds(): void;
  reset(): void;
  stop(): Promise<void>;
}

export interface DesktopOptions {
  /** The gateway's body limit (a small one makes a normal page "too large" for real). */
  bodyMaxBytes?: number;
  /** Failed handshakes of one client id before the gateway pauses it (for the 429 state). */
  authFailureLimit?: number;
}

const gatewayHost = "127.0.0.1";

export async function startDesktop(options: DesktopOptions = {}): Promise<Desktop> {
  const store = createMemoryStore();
  const stored: Desktop["stored"] = [];
  const pictures: Desktop["pictures"] = [];
  const script: CaptureScript = { notices: [], delayMs: 0, fail: null };
  const seen = new Map<string, string>();
  const holds = new Set<() => void>();

  const answer = async (
    route: "web-page" | "selection" | "youtube",
    input: Record<string, unknown>
  ) => {
    stored.push({ route, input });
    if (script.delayMs > 0)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, script.delayMs);
        function done(): void {
          clearTimeout(timer);
          holds.delete(done);
          resolve();
        }
        holds.add(done);
      });
    if (script.fail) throw new Error(script.fail);
    // The desktop's rule for "already in the Library": the same address (the video, for YouTube).
    const key = `${route === "selection" ? "selection" : "source"}:${String(input.videoId ?? input.url)}:${String(input.selection ?? "")}`;
    const known = seen.get(key);
    const sourceItemId = known ?? randomUUID();
    seen.set(key, sourceItemId);
    return {
      sourceItemId,
      documentId: randomUUID(),
      ingestionRunId: null,
      jobId: null,
      batchId: randomUUID(),
      structureId: null,
      requiresStructureReview: false,
      duplicate: known !== undefined,
      notices: [...script.notices]
    };
  };

  const gateway = new IntegrationGateway({
    getPool: () => null,
    preferredPort: 0,
    clientStore: store,
    config: {
      ...networkConfig.gateway,
      bodyMaxBytes: options.bodyMaxBytes ?? networkConfig.gateway.bodyMaxBytes,
      ...(options.authFailureLimit ? { authFailureLimit: options.authFailureLimit } : {})
    },
    ingestionService: {
      captureWebPage: (input: Record<string, unknown>) => answer("web-page", input),
      captureWebPagePicture: (input: Record<string, unknown>) => {
        pictures.push(input);
        return { held: true };
      },
      captureSelection: (input: Record<string, unknown>) => answer("selection", input),
      captureYouTube: (input: Record<string, unknown>) => answer("youtube", input),
      importObsidianNote: async () => {
        throw new Error("not used by the Chrome extension");
      }
    } as never,
    obsidianSyncService: {
      handleChanged: async () => ({}),
      handleMoved: async () => ({}),
      handleDeleted: async () => ({}),
      reconcileSnapshot: async () => ({}),
      reconcileVault: async () => ({})
    } as never,
    jobSupervisor: { list: async () => [] } as never
  });
  const status = await gateway.start();
  const gatewayPort = status.port as number;

  const log: LoggedRequest[] = [];
  const overrides: Override[] = [];
  const slow: Slow[] = [];
  let front: Server | null = null;
  let port = 0;

  const forward = (request: IncomingMessage, response: ServerResponse, raw: Buffer): void => {
    const path = request.url ?? "/";
    const entry: LoggedRequest = {
      method: request.method ?? "GET",
      path,
      authorization: request.headers.authorization,
      origin: request.headers.origin,
      host: request.headers.host,
      headers: { ...request.headers },
      body: parseJson(raw),
      status: 0,
      answer: undefined
    };
    log.push(entry);
    const delay = slow.find((item) => item.path === path)?.ms ?? 0;
    if (delay > 0) {
      const go = (): void => {
        clearTimeout(timer);
        holds.delete(go);
        answerRequest(request, response, raw, entry);
      };
      const timer = setTimeout(go, delay);
      holds.add(go);
      return;
    }
    answerRequest(request, response, raw, entry);
  };

  const answerRequest = (
    request: IncomingMessage,
    response: ServerResponse,
    raw: Buffer,
    entry: LoggedRequest
  ): void => {
    const path = entry.path;
    const index = overrides.findIndex((item) =>
      typeof item.path === "string" ? item.path === path : item.path.test(path)
    );
    if (index !== -1) {
      const override = overrides[index] as Override;
      if (override.once) overrides.splice(index, 1);
      entry.status = override.status;
      entry.answer = override.body;
      const text = JSON.stringify(override.body);
      response.writeHead(override.status, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(text)
      });
      response.end(text);
      return;
    }
    const headers: IncomingHttpHeaders = {
      ...request.headers,
      host: `${gatewayHost}:${gatewayPort}`
    };
    const upstream = httpRequest(
      // A new connection each time: the gateway closes the one a 413 was read on.
      { host: gatewayHost, port: gatewayPort, method: request.method, path, headers, agent: false },
      (reply) => {
        entry.status = reply.statusCode ?? 0;
        const chunks: Buffer[] = [];
        reply.on("data", (chunk: Buffer) => chunks.push(chunk));
        reply.on("end", () => {
          entry.answer = parseJson(Buffer.concat(chunks));
        });
        response.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(response);
      }
    );
    upstream.on("error", () => {
      entry.status = 502;
      response.writeHead(502).end();
    });
    upstream.end(raw);
  };

  const listen = (wanted: number): Promise<void> =>
    new Promise((resolve, reject) => {
      const server = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => forward(request, response, Buffer.concat(chunks)));
      });
      server.keepAliveTimeout = 2_000;
      server.once("error", reject);
      server.listen(wanted, gatewayHost, () => {
        front = server;
        port = (server.address() as { port: number }).port;
        resolve();
      });
    });
  await listen(0);

  const desktop: Desktop = {
    get port() {
      return port;
    },
    get baseUrl() {
      return `http://${gatewayHost}:${port}`;
    },
    log,
    stored,
    pictures,
    script,
    overrides,
    slow,
    async pair(kind = "chrome-extension") {
      const pairing = await gateway.createPairing({
        clientType: kind,
        displayName: kind === "chrome-extension" ? "Memora Chrome" : "Memora Obsidian"
      });
      const code = encodeIntegrationConnectionCode({
        kind,
        endpoint: desktop.baseUrl,
        clientId: pairing.clientId,
        token: pairing.token
      });
      return { clientId: pairing.clientId, token: pairing.token, code };
    },
    revoke: (clientId) => gateway.revokeClient(clientId),
    async closeListener() {
      const server = front;
      front = null;
      if (!server) return;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
    open: () => (front ? Promise.resolve() : listen(port)),
    releaseHolds() {
      for (const release of [...holds]) release();
    },
    reset() {
      log.length = 0;
      stored.length = 0;
      pictures.length = 0;
      overrides.length = 0;
      slow.length = 0;
      seen.clear();
      script.notices = [];
      script.delayMs = 0;
      script.fail = null;
    },
    async stop() {
      desktop.releaseHolds();
      await desktop.closeListener();
      await gateway.stop();
    }
  };
  return desktop;
}

/**
 * A stranger on a port of the gateway's range (whatever else listens on this Mac): it records every
 * request raw, so a spec can scan ALL of it for a secret, and answers only `/health`, as a gateway
 * only when `answerReady` says so.
 */
export interface Listener {
  readonly port: number;
  /** Every request as it came, raw: the URL, every header, the body. */
  readonly requests: Array<{
    method: string;
    url: string;
    headers: IncomingHttpHeaders;
    rawHeaders: string[];
    body: string;
  }>;
  stop(): Promise<void>;
}

export async function listenOn(port: number, answerReady: boolean): Promise<Listener> {
  const requests: Listener["requests"] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      requests.push({
        method: request.method ?? "",
        url: request.url ?? "",
        headers: { ...request.headers },
        rawHeaders: [...request.rawHeaders],
        body: Buffer.concat(chunks).toString("utf8")
      });
      if (answerReady && request.method === "GET" && request.url === "/health") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ status: "ready", contractVersion: "1.1.0" }));
        return;
      }
      response.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, gatewayHost, resolve);
  });
  return {
    port,
    requests,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      })
  };
}

/** The ports of the gateway's default range (47831-47840) nothing listens on right now. */
export async function freeRangePorts(): Promise<number[]> {
  const free: number[] = [];
  for (let port = 47_831; port <= 47_840; port += 1) {
    const probe = createServer();
    const ok = await new Promise<boolean>((resolve) => {
      probe.once("error", () => resolve(false));
      probe.listen(port, gatewayHost, () => resolve(true));
    });
    if (ok) await new Promise<void>((resolve) => probe.close(() => resolve()));
    if (ok) free.push(port);
  }
  return free;
}

function parseJson(raw: Buffer): unknown {
  if (raw.length === 0) return undefined;
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return undefined;
  }
}

interface ClientRecord {
  id: string;
  clientType: string;
  displayName: string;
  tokenHash: string;
  scopes: string[];
  capabilities: string[];
  contractVersion: string;
  status: "paired" | "revoked";
  lastSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The same in-memory store the gateway's own client tests use. */
function createMemoryStore(): NonNullable<
  ConstructorParameters<typeof IntegrationGateway>[0]["clientStore"]
> {
  const records = new Map<string, ClientRecord>();
  return {
    async create(
      input: Omit<ClientRecord, "id" | "status" | "lastSeenAt" | "createdAt" | "updatedAt">
    ) {
      const now = new Date();
      const record: ClientRecord = {
        id: randomUUID(),
        ...input,
        status: "paired",
        lastSeenAt: null,
        createdAt: now,
        updatedAt: now
      };
      records.set(record.id, record);
      return record;
    },
    async findById(id: string) {
      return records.get(id) ?? null;
    },
    async findAuthorizedByTokenHash(tokenHash: string) {
      return (
        [...records.values()].find(
          (record) => record.tokenHash === tokenHash && record.status === "paired"
        ) ?? null
      );
    },
    async touch(id: string, input: { capabilities: string[]; contractVersion: string }) {
      const record = records.get(id);
      if (record) records.set(id, { ...record, ...input, lastSeenAt: new Date() });
    },
    async setStatus(id: string, status: "paired" | "revoked") {
      const record = records.get(id);
      if (!record) return null;
      const updated = { ...record, status };
      records.set(id, updated);
      return updated;
    },
    async list() {
      return [...records.values()];
    }
  } as never;
}
