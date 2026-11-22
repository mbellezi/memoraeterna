import {
  integrationContractVersion,
  integrationGatewayPortRange,
  parseIntegrationCommandResult,
  parseIntegrationHandshakeResponse,
  type IntegrationCommandResult
} from "@app/integration-contracts";

import { clientDisplayName, gatewayTimeoutMs, sessionRenewMarginMs } from "./config.js";
import { isGatewayOrigin, normalizeEndpoint } from "./endpoint.js";
import {
  ExtensionError,
  errorFromGatewayResponse,
  isTimeoutError,
  type ExtensionErrorCode
} from "./errors.js";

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

/**
 * What the token-less `GET /health` of the stored address says, as far as it can be known:
 * `refused` (the connection was refused or cut: nothing listens), `answered` (a gateway answered
 * ready), `unknown` (a timeout, a non-2xx, a redirect or any other answer: no claim) and
 * `other_port` (refused, but a gateway answers on another port of the range).
 */
export type LinkState = "refused" | "answered" | "unknown" | "other_port";

export interface HealthReport {
  link: LinkState;
  otherPort?: number;
}

export interface ClientOptions {
  sessionStore?: SessionStore;
  /**
   * Called when a handshake made with the pairing token is answered 401 or 403: the worker marks the
   * pairing as rejected. Never called for a timeout, a 429 or any other failure.
   */
  onPairingRejected?: () => Promise<void>;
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
  private readonly onPairingRejected: () => Promise<void>;
  private readonly now: () => number;
  private readonly timeouts: Record<keyof typeof gatewayTimeoutMs, number>;

  public constructor(
    private readonly getSettings: () => Promise<GatewayClientSettings>,
    options: ClientOptions = {}
  ) {
    this.store = options.sessionStore ?? memorySessionStore();
    this.onPairingRejected = options.onPairingRejected ?? (async () => undefined);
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
      // A session that is refused straight after it was opened is no session: not "connected".
      if (answer.status === 401) await this.forget();
    }
    if (answer.status < 200 || answer.status >= 300)
      throw errorFromGatewayResponse(answer.status, answer.body);
    try {
      return parseIntegrationCommandResult(answer.body);
    } catch (error) {
      throw new ExtensionError("failed", { gatewayCode: "unreadable_result", cause: error });
    }
  }

  /** Forgets the session (memory and store). The saved pairing is the caller's to remove. */
  public disconnect(): void {
    void this.forget();
  }

  /**
   * What the stored address answers to `GET /health` (no token is sent). It says nothing about the
   * pairing: any local process can answer `/health`, and no token is sent to anything on the strength
   * of it. A stored port that answers with something that is not a ready gateway is looked at like a
   * port that does not answer: a Memora elsewhere in the range is reported as `other_port`.
   */
  public async checkHealth(): Promise<HealthReport> {
    const settings = await this.settings();
    const storedPort = Number(new URL(settings.gatewayBaseUrl).port);
    const elsewhere = async (fallback: HealthReport): Promise<HealthReport> => {
      const other = await this.findOtherPort(storedPort).catch(() => null);
      return other === null ? fallback : { link: "other_port", otherPort: other };
    };
    try {
      const response = await this.fetchGateway(`${settings.gatewayBaseUrl}/health`, {
        method: "GET",
        timeoutMs: this.timeouts.health,
        timeoutCode: "timeout"
      });
      const body: unknown = response.ok ? await response.json().catch(() => null) : null;
      const ready =
        typeof body === "object" &&
        body !== null &&
        (body as { status?: unknown }).status === "ready";
      return ready ? { link: "answered" } : await elsewhere({ link: "unknown" });
    } catch (error) {
      if (!(error instanceof ExtensionError)) return { link: "unknown" };
      if (error.code === "endpoint_refused" || error.code === "not_paired") throw error;
      if (error.code !== "desktop_closed") return { link: "unknown" };
      return elsewhere({ link: "refused" });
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
            timeoutMs: this.timeouts.probe,
            timeoutCode: "timeout"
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
    const clientId = stored.clientId.trim();
    const pairingToken = stored.pairingToken.trim();
    if (!stored.gatewayBaseUrl.trim() || !clientId || !pairingToken)
      throw new ExtensionError("not_paired");
    const gatewayBaseUrl = normalizeEndpoint(stored.gatewayBaseUrl);
    if (!gatewayBaseUrl) throw new ExtensionError("endpoint_refused");
    return { gatewayBaseUrl, clientId, pairingToken };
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
      timeoutCode: "connect_timeout",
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
    if (!response.ok) {
      const refusal = errorFromGatewayResponse(response.status, body);
      // The desktop does not accept this pairing token: remembered, so a new opening does not look paired.
      if (refusal.code === "token_rejected") await this.onPairingRejected().catch(() => undefined);
      throw refusal;
    }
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
      timeoutCode: "timeout",
      body: payload
    });
    return { status: response.status, body: await readBody(response) };
  }

  /**
   * The only place a request leaves the extension. The address is checked here, before every
   * request, whatever called: it must be exactly `http://127.0.0.1:<port>`. The token header is
   * added only for `token`. A redirect is never followed (`manual`) and is a failure that is not
   * "closed": the token is not sent on and no other port is probed. Any other failure to make the
   * request is `desktop_closed` (or `other_port` for a request that carried a token, when a gateway
   * answers elsewhere); a timeout is `timeoutCode`.
   */
  private async fetchGateway(
    url: string,
    request: {
      method: "GET" | "POST";
      token?: string;
      body?: unknown;
      timeoutMs: number;
      timeoutCode: ExtensionErrorCode;
    }
  ): Promise<Response> {
    if (!isGatewayOrigin(new URL(url).origin)) throw new ExtensionError("endpoint_refused");
    const headers: Record<string, string> = {};
    if (request.token) headers.authorization = `Bearer ${request.token}`;
    if (request.body !== undefined) headers["content-type"] = "application/json";
    let response: Response;
    try {
      response = await fetch(url, {
        method: request.method,
        headers,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        credentials: "omit",
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(request.timeoutMs)
      });
    } catch (error) {
      if (isTimeoutError(error)) throw new ExtensionError(request.timeoutCode, { cause: error });
      // fetch rejects with a TypeError when the connection is refused or cut.
      const closed = new ExtensionError("desktop_closed", { cause: error });
      if (request.token === undefined && request.method === "GET") throw closed;
      throw await this.explainRefusal(url, closed);
    }
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400))
      throw new ExtensionError("failed", { gatewayCode: "unexpected_redirect" });
    return response;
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

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}
