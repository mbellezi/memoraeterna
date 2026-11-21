import {
  integrationContractVersion,
  integrationGatewayPortRange,
  isLoopbackGatewayUrl,
  parseIntegrationCommandResult,
  parseIntegrationHandshakeResponse,
  type IntegrationCommandResult
} from "@app/integration-contracts";

import { clientDisplayName, gatewayTimeoutMs, sessionRenewMarginMs } from "./config.js";
import { ExtensionError, errorFromGatewayResponse, isTimeoutError } from "./errors.js";

export interface GatewayClientSettings {
  gatewayBaseUrl: string;
  clientId: string;
  pairingToken: string;
}

/** A gateway session kept between worker restarts (`chrome.storage.session`). */
export interface StoredSession {
  /** The origin the session was opened on; a session is never used on another one. */
  endpoint: string;
  clientId: string;
  sessionToken: string;
  /** Epoch milliseconds. */
  expiresAtMs: number;
}

export interface SessionStore {
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

export interface ClientOptions {
  sessionStore?: SessionStore;
  now?: () => number;
  timeouts?: Partial<Record<keyof typeof gatewayTimeoutMs, number>>;
}

const clientCapabilities = [
  "capture-web-page",
  "capture-selection",
  "capture-youtube-video"
] as const;

/**
 * The gateway client. The pairing token goes only to the stored endpoint, only after that endpoint
 * is checked to be a loopback address (before every request), and a redirect is never followed.
 * The session lives in `sessionStore` (the worker backs it with `chrome.storage.session`).
 */
export class ChromeGatewayClient {
  private session: StoredSession | null = null;
  private handshaking: Promise<StoredSession> | null = null;
  private readonly store: SessionStore;
  private readonly now: () => number;
  private readonly timeouts: Record<keyof typeof gatewayTimeoutMs, number>;

  public constructor(
    private readonly getSettings: () => Promise<GatewayClientSettings>,
    options: ClientOptions = {}
  ) {
    this.store = options.sessionStore ?? memorySessionStore();
    this.now = options.now ?? Date.now;
    this.timeouts = { ...gatewayTimeoutMs, ...options.timeouts };
  }

  /** Opens a session now (the pairing check). Throws an `ExtensionError`. */
  public async connect(): Promise<void> {
    await this.handshake(await this.settings());
  }

  /** Sends one capture. A 401 for the session is answered by one new handshake and one retry. */
  public async post(path: string, payload: unknown): Promise<IntegrationCommandResult> {
    const settings = await this.settings();
    let session = await this.activeSession(settings);
    let answer = await this.sendCommand(settings, session, path, payload);
    if (answer.status === 401) {
      // The session ended (a restart, an expiry): one new one, one retry, never recursive.
      await this.forget();
      session = await this.handshake(settings);
      answer = await this.sendCommand(settings, session, path, payload);
    }
    if (answer.status < 200 || answer.status >= 300)
      throw errorFromGatewayResponse(answer.status, answer.body);
    try {
      return parseIntegrationCommandResult(withSyncStatusKey(answer.body));
    } catch (error) {
      throw new ExtensionError("failed", { gatewayCode: "unreadable_result", cause: error });
    }
  }

  /** Forgets the session (memory and store). The saved pairing is the caller's to remove. */
  public disconnect(): void {
    void this.forget();
  }

  /**
   * Whether the stored endpoint answers `GET /health`; no token is sent. The popup shows it as
   * "connected".
   */
  public async isReachable(): Promise<boolean> {
    const settings = await this.settings();
    try {
      const response = await this.fetchGateway(`${settings.gatewayBaseUrl}/health`, {
        method: "GET",
        timeoutMs: this.timeouts.health
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * The port of the range a Memora answers `GET /health` on, other than `except`, or null. The
   * probes carry no token and no credentials: only the person is told ("create a new connection
   * code"); the client never switches to it.
   */
  public async findOtherPort(except: number): Promise<number | null> {
    const { first, last } = integrationGatewayPortRange;
    const ports = [];
    for (let port = first; port <= last; port += 1) if (port !== except) ports.push(port);
    const answers = await Promise.all(
      ports.map(async (port) => {
        try {
          const response = await this.fetchGateway(`http://127.0.0.1:${port}/health`, {
            method: "GET",
            timeoutMs: this.timeouts.probe
          });
          const body: unknown = await response.json();
          const ready =
            response.ok &&
            typeof body === "object" &&
            body !== null &&
            (body as { status?: unknown }).status === "ready";
          return ready ? port : null;
        } catch {
          return null;
        }
      })
    );
    return answers.find((port): port is number => port !== null) ?? null;
  }

  private async settings(): Promise<GatewayClientSettings> {
    const stored = await this.getSettings();
    const gatewayBaseUrl = stored.gatewayBaseUrl.trim().replace(/\/+$/, "");
    const clientId = stored.clientId.trim();
    const pairingToken = stored.pairingToken.trim();
    if (!gatewayBaseUrl || !clientId || !pairingToken) throw new ExtensionError("not_paired");
    if (!isLoopbackGatewayUrl(gatewayBaseUrl)) throw new ExtensionError("endpoint_refused");
    return { gatewayBaseUrl: new URL(gatewayBaseUrl).origin, clientId, pairingToken };
  }

  private async activeSession(settings: GatewayClientSettings): Promise<StoredSession> {
    const session = this.session ?? (await this.store.load());
    if (
      session &&
      session.endpoint === settings.gatewayBaseUrl &&
      session.clientId === settings.clientId &&
      session.expiresAtMs - this.now() > sessionRenewMarginMs
    ) {
      this.session = session;
      return session;
    }
    return this.handshake(settings);
  }

  private handshake(settings: GatewayClientSettings): Promise<StoredSession> {
    // Concurrent commands share one handshake.
    this.handshaking ??= this.openSession(settings).finally(() => {
      this.handshaking = null;
    });
    return this.handshaking;
  }

  private async openSession(settings: GatewayClientSettings): Promise<StoredSession> {
    const response = await this.fetchGateway(`${settings.gatewayBaseUrl}/v1/handshake`, {
      method: "POST",
      token: settings.pairingToken,
      timeoutMs: this.timeouts.handshake,
      body: {
        contractVersion: integrationContractVersion,
        clientId: settings.clientId,
        client: {
          kind: "chrome-extension",
          name: clientDisplayName,
          contractVersion: integrationContractVersion
        },
        capabilities: [...clientCapabilities],
        ...(extensionId() ? { instanceId: extensionId() } : {})
      }
    });
    const body = await readBody(response);
    if (!response.ok) throw errorFromGatewayResponse(response.status, body);
    let session: StoredSession;
    try {
      const handshake = parseIntegrationHandshakeResponse(body);
      session = {
        endpoint: settings.gatewayBaseUrl,
        clientId: settings.clientId,
        sessionToken: handshake.sessionToken,
        expiresAtMs: Date.parse(handshake.sessionExpiresAt)
      };
    } catch (error) {
      throw new ExtensionError("failed", { gatewayCode: "unreadable_handshake", cause: error });
    }
    this.session = session;
    await this.store.save(session).catch(() => undefined);
    return session;
  }

  private async sendCommand(
    settings: GatewayClientSettings,
    session: StoredSession,
    path: string,
    payload: unknown
  ): Promise<{ status: number; body: unknown }> {
    const response = await this.fetchGateway(`${settings.gatewayBaseUrl}${path}`, {
      method: "POST",
      token: session.sessionToken,
      timeoutMs: this.timeouts.capture,
      body: payload
    });
    return { status: response.status, body: await readBody(response) };
  }

  /**
   * The only place a request leaves the extension. The address is checked here, before every
   * request, whatever called; the token header is added only for `token`; a failure to connect is
   * `desktop_closed` (or `other_port` when a Memora answers elsewhere), a timeout is `timeout`.
   */
  private async fetchGateway(
    url: string,
    request: { method: "GET" | "POST"; token?: string; body?: unknown; timeoutMs: number }
  ): Promise<Response> {
    if (!isLoopbackGatewayUrl(new URL(url).origin)) throw new ExtensionError("endpoint_refused");
    const headers: Record<string, string> = {};
    if (request.token) headers.authorization = `Bearer ${request.token}`;
    if (request.body !== undefined) headers["content-type"] = "application/json";
    try {
      return await fetch(url, {
        method: request.method,
        headers,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(request.timeoutMs)
      });
    } catch (error) {
      if (isTimeoutError(error)) throw new ExtensionError("timeout", { cause: error });
      // fetch rejects with a TypeError when the connection is refused or cut.
      const closed = new ExtensionError("desktop_closed", { cause: error });
      if (request.token === undefined && request.method === "GET") throw closed;
      throw await this.explainRefusal(url, closed);
    }
  }

  /** A refused connection to the stored port: say so, or say Memora is on another port. */
  private async explainRefusal(url: string, closed: ExtensionError): Promise<ExtensionError> {
    const port = Number(new URL(url).port);
    const other = await this.findOtherPort(port).catch(() => null);
    return other === null
      ? closed
      : new ExtensionError("other_port", { port: other, cause: closed.cause });
  }

  private async forget(): Promise<void> {
    this.session = null;
    this.handshaking = null;
    await this.store.clear().catch(() => undefined);
  }
}

export function memorySessionStore(): SessionStore {
  let session: StoredSession | null = null;
  return {
    load: async () => session,
    save: async (value) => {
      session = value;
    },
    clear: async () => {
      session = null;
    }
  };
}

function extensionId(): string | undefined {
  return (globalThis as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime?.id;
}

/**
 * `parseIntegrationCommandResult` (contract 1.1.0, `client-readers.ts`) reads `syncStatus` through
 * `z.unknown().transform(...)`, which Zod 4 treats as a required key: a result that leaves the key
 * out, as every capture result does, is refused with "expected nonoptional". Until the reader makes
 * the key optional (CHX-2's report holds the one-line patch), the extension names the key itself,
 * as null, which the reader maps to "absent". It changes nothing once the reader is fixed.
 */
function withSyncStatusKey(body: unknown): unknown {
  return typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    !("syncStatus" in body)
    ? { ...body, syncStatus: null }
    : body;
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}
