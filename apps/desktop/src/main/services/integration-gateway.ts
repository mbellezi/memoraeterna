import { obsidianLayoutCapability, obsidianEditorPresenceSchema } from "@app/integration-contracts";
import { createObsidianLayoutRepository } from "@app/db";
import { obsidianEditingCapability, obsidianEditOperationSchema } from "@app/integration-contracts";
import { hasReservedObsidianContent, wikiProjectionCapability } from "@app/integration-contracts";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { networkConfig } from "../config/network.js";

import {
  captureSelectionRequestSchema,
  captureWebPagePictureRequestSchema,
  captureWebPageRequestSchema,
  captureYouTubeVideoRequestSchema,
  integrationCommandResultSchema,
  integrationContractVersion,
  integrationErrorSchema,
  integrationHandshakeResponseSchema,
  integrationHandshakeSchema,
  isIntegrationContractVersionCompatible,
  normalizeIntegrationError,
  importObsidianNoteRequestSchema,
  obsidianFileChangedEventSchema,
  obsidianFileDeletedEventSchema,
  obsidianFileMovedEventSchema,
  obsidianReconciliationRequestSchema,
  type IntegrationCapability,
  type IntegrationCommandResult,
  type IntegrationError,
  type IntegrationEvent,
  type IntegrationJobErrorCode,
  type JobProgressEvent
} from "@app/integration-contracts";
import {
  createIntegrationClientRepository,
  type IntegrationClientRecord,
  type IntegrationClientStatus,
  type PgPool
} from "@app/db";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";

import type { IngestionResult } from "../../shared/ipc.js";
import type { CaptureNotice, IngestionService } from "./ingestion-service.js";
import type { JobSupervisor } from "./job-supervisor.js";
import type { ObsidianSyncService } from "./obsidian-sync-service.js";

export interface IntegrationGatewayStatus {
  state: "stopped" | "starting" | "ready" | "failed";
  host: "127.0.0.1";
  port: number | null;
  baseUrl: string | null;
}

export interface PairingResult {
  clientId: string;
  token: string;
}

export interface IntegrationClientStore {
  create(input: {
    clientType: string;
    displayName: string;
    tokenHash: string;
    scopes: string[];
    capabilities: string[];
    contractVersion: string;
  }): Promise<IntegrationClientRecord>;
  findById(id: string): Promise<IntegrationClientRecord | null>;
  findAuthorizedByTokenHash(tokenHash: string): Promise<IntegrationClientRecord | null>;
  touch(id: string, input: { capabilities: string[]; contractVersion: string }): Promise<void>;
  setStatus(id: string, status: IntegrationClientStatus): Promise<IntegrationClientRecord | null>;
  list(): Promise<IntegrationClientRecord[]>;
}

export interface IntegrationGatewayOptions {
  getPool: () => PgPool | null;
  ingestionService: Pick<
    IngestionService,
    | "captureWebPage"
    | "captureWebPagePicture"
    | "captureSelection"
    | "captureYouTube"
    | "importObsidianNote"
  >;
  obsidianSyncService: Pick<
    ObsidianSyncService,
    "handleChanged" | "handleMoved" | "handleDeleted" | "reconcileSnapshot" | "reconcileVault"
  > &
    Partial<
      Pick<
        ObsidianSyncService,
        | "assertUnmanagedImport"
        | "editorial"
        | "layoutPresence"
        | "setLayoutClientCheck"
        | "isLayoutMigrating"
      >
    >;
  jobSupervisor: Pick<JobSupervisor, "list">;
  preferredPort?: number;
  clientStore?: IntegrationClientStore;
  logger?: Pick<Console, "warn" | "error">;
  /** The gateway's clocks and caps; tests shorten them. Defaults to `networkConfig.gateway`. */
  config?: GatewayConfig;
}

export type GatewayConfig = (typeof networkConfig)["gateway"];

interface Session {
  clientId: string;
  capabilities: Set<IntegrationCapability>;
  createdAt: number;
  expiresAt: number;
  /**
   * The jobs this session's own commands created, with the last progress published for each and the
   * reads in a row that did not find it: a session hears about these jobs only, and a job leaves the
   * map once it has ended or after `followedJobMissesMax` reads that did not find it (a job the job
   * list no longer holds would otherwise keep the reads going forever).
   */
  followedJobs: Map<string, { published: string; misses: number }>;
}

interface SocketClient {
  socket: WebSocket;
  session: Session;
}

const handshakePath = "/v1/handshake";

/**
 * The Obsidian desktop app's page origin. The plugin calls the gateway with the renderer's `fetch`
 * and `WebSocket`, so its requests carry this Origin and its POSTs are preflighted (CORS).
 */
export const obsidianDesktopOrigin = "app://obsidian.md";

/**
 * Who may call the gateway (CHX-1): a caller from a non-web origin. No Origin (a Chrome extension's
 * service worker with host permission, Node) and any non-web scheme (`chrome-extension:`,
 * `moz-extension:`, the Obsidian app's `app:`, `capacitor:` …) are allowed; a web page (`http:`,
 * `https:`) and a sandboxed, file or data page (`null`) are refused, whatever token they hold. An
 * Origin that names no scheme is not one a browser sends and is refused too.
 */
export function isAllowedClientOrigin(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(origin)?.[1]?.toLowerCase();
  return scheme !== undefined && scheme !== "http" && scheme !== "https";
}

/**
 * The ports the gateway tries in order: the preferred one, then (when it is the default port) the
 * next `fallbackPortCount` ports, so a client can probe that short range, then any free port.
 * A preferred port of 0 asks for a free port at once.
 */
export function gatewayPortCandidates(
  preferred: number,
  config: Pick<GatewayConfig, "defaultPort" | "fallbackPortCount">
): number[] {
  if (preferred === 0) return [0];
  const range =
    preferred === config.defaultPort
      ? Array.from(
          { length: config.fallbackPortCount },
          (_, index) => preferred + index + 1
        ).filter((port) => port <= 65_535)
      : [];
  return [preferred, ...range, 0];
}

/**
 * The code a job's progress event carries when it did not succeed: a fixed code mapped from the
 * stored error, never the error's text (it can hold paths or a provider's message).
 */
export function jobErrorCode(job: {
  status: string;
  error: string | null;
}): IntegrationJobErrorCode | undefined {
  if (job.status === "canceled") return "canceled";
  if (job.status !== "failed") return undefined;
  const error = job.error ?? "";
  if (error === "worker_crashed") return "interrupted";
  if (error.startsWith("errors.conversion.")) return "conversion_failed";
  if (error.startsWith("organization.errors.model")) return "model_unavailable";
  return "processing_failed";
}

const terminalJobStatuses: ReadonlySet<string> = new Set(["succeeded", "failed", "canceled"]);

export class IntegrationGateway {
  private server: Server | null = null;
  private webSockets: WebSocketServer | null = null;
  private readonly sessions = new Map<string, Session>();
  private readonly sockets = new Set<SocketClient>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollPromise: Promise<void> | null = null;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private stopping = false;
  /**
   * Failed handshakes per presented client id: when they happened inside the window, and until when
   * that client id's failing handshakes are refused. A handshake with a valid pairing token is never
   * refused; the map holds at most `authFailureKeysMax` client ids (the oldest go first).
   */
  private readonly handshakeFailures = new Map<string, { at: number[]; lockedUntil: number }>();
  /** Refused requests per origin since that origin's last log line (`logRefusal`). */
  private readonly refusals = new Map<string, { since: number; count: number }>();
  private readonly config: GatewayConfig;
  private status: IntegrationGatewayStatus = {
    state: "stopped",
    host: "127.0.0.1",
    port: null,
    baseUrl: null
  };

  public constructor(private readonly options: IntegrationGatewayOptions) {
    this.config = options.config ?? networkConfig.gateway;
    this.options.obsidianSyncService.setLayoutClientCheck?.(() =>
      [...this.sockets].some(
        (c) =>
          c.socket.readyState === WebSocket.OPEN &&
          c.session.capabilities.has("watch-obsidian-files") &&
          !c.session.capabilities.has(obsidianLayoutCapability)
      )
    );
  }

  public getStatus(): IntegrationGatewayStatus {
    return { ...this.status };
  }

  public async start(): Promise<IntegrationGatewayStatus> {
    if (this.server) return this.getStatus();
    this.stopping = false;
    this.status = { ...this.status, state: "starting" };
    const server = createServer((request, response) => {
      void this.handleHttp(request, response);
    });
    const webSockets = new WebSocketServer({ noServer: true });
    server.on("upgrade", (request, socket, head) => {
      const refuse = (status: string) => {
        socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
      };
      if (!this.requestAllowed(request)) return refuse("403 Forbidden");
      // An unknown or expired session is routine after a restart: refused, never counted.
      const session = this.readWebSocketSession(request);
      if (!session) return refuse("401 Unauthorized");
      webSockets.handleUpgrade(request, socket, head, (webSocket) => {
        const client = { socket: webSocket, session };
        this.sockets.add(client);
        webSocket.on("close", () => this.sockets.delete(client));
        webSocket.on("error", () => this.sockets.delete(client));
        this.ensureJobPolling();
      });
    });
    try {
      const preferred = normalizePort(this.options.preferredPort) ?? this.config.defaultPort;
      let port: number | null = null;
      for (const candidate of gatewayPortCandidates(preferred, this.config)) {
        try {
          port = await listen(server, candidate);
          break;
        } catch (error) {
          if (!isAddressInUse(error) || candidate === 0) throw error;
          this.options.logger?.warn("integration_gateway_port_conflict", candidate);
        }
      }
      if (port === null) throw new Error("integration_gateway_address_unavailable");
      this.server = server;
      this.webSockets = webSockets;
      this.status = {
        state: "ready",
        host: "127.0.0.1",
        port,
        baseUrl: `http://127.0.0.1:${port}`
      };
      this.sweepTimer = setInterval(() => this.sweepSessions(), this.config.sessionSweepIntervalMs);
      this.sweepTimer.unref();
      return this.getStatus();
    } catch (error) {
      this.status = { state: "failed", host: "127.0.0.1", port: null, baseUrl: null };
      server.close();
      webSockets.close();
      throw error;
    }
  }

  public async stop(): Promise<void> {
    this.stopping = true;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const client of this.sockets) client.socket.close(1001, "gateway_stopping");
    this.sockets.clear();
    this.sessions.clear();
    this.handshakeFailures.clear();
    this.refusals.clear();
    await this.pollPromise;
    this.webSockets?.close();
    this.webSockets = null;
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    this.status = { state: "stopped", host: "127.0.0.1", port: null, baseUrl: null };
  }

  public async createPairing(input: {
    clientType: "chrome-extension" | "obsidian-plugin";
    displayName: string;
  }): Promise<PairingResult> {
    const token = `memora_${randomBytes(32).toString("base64url")}`;
    const capabilities = capabilitiesForClient(input.clientType);
    const client = await this.store().create({
      clientType: input.clientType,
      displayName: input.displayName,
      tokenHash: hashToken(token),
      scopes: capabilities,
      capabilities,
      contractVersion: integrationContractVersion
    });
    return { clientId: client.id, token };
  }

  public async listClients(): Promise<Array<Omit<IntegrationClientRecord, "tokenHash">>> {
    return (await this.store().list()).map(({ tokenHash: _tokenHash, ...client }) => client);
  }

  public async revokeClient(clientId: string): Promise<boolean> {
    const revoked = Boolean(await this.store().setStatus(clientId, "revoked"));
    if (!revoked) return false;
    for (const [tokenHash, session] of this.sessions) {
      if (session.clientId === clientId) this.sessions.delete(tokenHash);
    }
    for (const client of this.sockets) {
      if (client.session.clientId === clientId) client.socket.close(1008, "client_revoked");
    }
    return true;
  }

  /**
   * Sends an event to the open sockets that may hear it: a job's progress only to the sessions whose
   * own command created that job and that hold `receive-job-progress`; a vault file's sync status
   * only to the sessions that hold `watch-obsidian-files` (the Obsidian plugin's).
   */
  public publish(event: IntegrationEvent): void {
    const payload = JSON.stringify(event);
    for (const client of this.sockets) {
      if (client.socket.readyState !== WebSocket.OPEN) continue;
      const { capabilities, followedJobs } = client.session;
      const hears =
        event.type === "job-progress"
          ? capabilities.has("receive-job-progress") && followedJobs.has(event.jobId)
          : capabilities.has("watch-obsidian-files");
      if (hears) client.socket.send(payload);
    }
  }

  /**
   * Whether a request may reach the gateway at all: its Host must be the gateway's own loopback
   * authority (a DNS-rebinding page sends its own host name), its Origin a non-web one
   * (`isAllowedClientOrigin`), and it must not be a browser's no-cors or navigation request, which
   * a web page can send without an Origin (an image, a script, a link). The gateway listens on
   * 127.0.0.1 only, the address its connection code names; `localhost` is accepted as well for a
   * person who typed it into a client's address field (a request that reached this socket through
   * it resolved to 127.0.0.1). `[::1]` is never bound, so no request names it.
   */
  private requestAllowed(request: IncomingMessage): boolean {
    const port = this.status.port;
    const host = request.headers.host?.toLowerCase();
    if (port === null || !host || ![`127.0.0.1:${port}`, `localhost:${port}`].includes(host))
      return false;
    if (!isAllowedClientOrigin(request.headers.origin)) return false;
    const mode = request.headers["sec-fetch-mode"];
    return mode !== "no-cors" && mode !== "navigate" && mode !== "nested-navigate";
  }

  /**
   * A failed handshake for this presented client id: 429 while that id is paused, else counted
   * (too many within the window pause that id's failing handshakes) and answered 401. A handshake
   * with a valid pairing token never reaches here, so a caller failing on purpose cannot lock the
   * real client out; a 256-bit token needs no lock against guessing, this only bounds the work.
   */
  private failedHandshake(clientKey: string): GatewayError {
    const now = Date.now();
    const entry = this.handshakeFailures.get(clientKey) ?? { at: [], lockedUntil: 0 };
    if (entry.lockedUntil > now)
      return new GatewayError("rate_limited", "integrations.errors.rateLimited", true, 429);
    entry.at = entry.at.filter((at) => at > now - this.config.authFailureWindowMs);
    entry.at.push(now);
    if (entry.at.length >= this.config.authFailureLimit) {
      entry.lockedUntil = now + this.config.authLockoutMs;
      entry.at = [];
      this.options.logger?.warn("integration_gateway_handshake_throttled");
    }
    // Re-inserted last: the map's first keys are the oldest, dropped beyond the ceiling.
    this.handshakeFailures.delete(clientKey);
    this.handshakeFailures.set(clientKey, entry);
    for (const oldest of this.handshakeFailures.keys()) {
      if (this.handshakeFailures.size <= this.config.authFailureKeysMax) break;
      this.handshakeFailures.delete(oldest);
    }
    return new GatewayError("unauthorized", "integrations.errors.unauthorized", false, 401);
  }

  /**
   * Logs a refused request once per origin per interval, with how many that origin sent since its
   * last line: a page that keeps calling the gateway cannot flood the log. At most
   * `authFailureKeysMax` origins are remembered (the oldest go first).
   */
  private logRefusal(origin: string | undefined, path: string): void {
    const key = (origin ?? "none").slice(0, 200);
    const now = Date.now();
    const entry = this.refusals.get(key);
    if (entry && now - entry.since < this.config.refusedLogIntervalMs) {
      entry.count += 1;
      return;
    }
    this.options.logger?.warn("integration_gateway_request_refused", {
      origin: key,
      path,
      refusedSinceLastLog: entry?.count ?? 0
    });
    this.refusals.delete(key);
    this.refusals.set(key, { since: now, count: 0 });
    for (const oldest of this.refusals.keys()) {
      if (this.refusals.size <= this.config.authFailureKeysMax) break;
      this.refusals.delete(oldest);
    }
  }

  private async handleHttp(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader("cache-control", "no-store");
    const path = safePath(request.url);
    if (!this.requestAllowed(request)) {
      // No CORS header: a page that sent this cannot read even the refusal.
      this.logRefusal(request.headers.origin, path);
      this.sendJson(
        response,
        403,
        integrationErrorSchema.parse({
          code: "forbidden",
          messageKey: "integrations.errors.originRefused",
          retryable: false
        })
      );
      return;
    }
    const origin = request.headers.origin;
    if (origin) setCorsHeaders(response, origin);
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    try {
      if (request.method === "GET" && path === "/health") {
        this.sendJson(response, 200, {
          status: "ready",
          contractVersion: integrationContractVersion
        });
        return;
      }
      if (request.method === "POST" && path === handshakePath) {
        await this.handleHandshake(request, response);
        return;
      }
      // An unknown or expired session is routine after a restart: 401, never counted or paused.
      const session = this.authenticateSession(request);
      if (!session)
        throw new GatewayError("unauthorized", "integrations.errors.unauthorized", false, 401);
      if (request.method !== "POST")
        throw new GatewayError("not_found", "integrations.errors.notFound", false, 404);
      const body = await readJson(request, this.config.bodyMaxBytes);
      if (path === "/v1/capture/web-page") {
        requireCapability(session, "capture-web-page");
        const input = captureWebPageRequestSchema.parse(body);
        const result = await this.options.ingestionService.captureWebPage(input);
        this.sendJson(response, 202, this.commandResult(session, input.requestId, result));
        return;
      }
      if (path === "/v1/capture/web-page/picture") {
        // A picture of the page about to be captured: part of a web-page capture, no new capability.
        requireCapability(session, "capture-web-page");
        const input = captureWebPagePictureRequestSchema.parse(body);
        const held = this.options.ingestionService.captureWebPagePicture(input);
        this.sendJson(
          response,
          202,
          integrationCommandResultSchema.parse({ requestId: input.requestId, accepted: held.held })
        );
        return;
      }
      if (path === "/v1/capture/selection") {
        requireCapability(session, "capture-selection");
        const input = captureSelectionRequestSchema.parse(body);
        const result = await this.options.ingestionService.captureSelection(input);
        this.sendJson(response, 202, this.commandResult(session, input.requestId, result));
        return;
      }
      if (path === "/v1/capture/youtube") {
        requireCapability(session, "capture-youtube-video");
        const input = captureYouTubeVideoRequestSchema.parse(body);
        const result = await this.options.ingestionService.captureYouTube(input);
        this.sendJson(response, 202, this.commandResult(session, input.requestId, result));
        return;
      }
      if (path === "/v1/obsidian/layout/presence") {
        requireCapability(session, obsidianLayoutCapability);
        const input = obsidianEditorPresenceSchema.parse(body);
        const binding = await this.options.obsidianSyncService.editorial!.bind(
          session.clientId,
          input.vaultId
        );
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.layoutPresence!(
            session.clientId,
            binding.binding,
            input
          )
        );
        return;
      }
      if (path === "/v1/obsidian/editorial/manifest") {
        requireCapability(session, obsidianEditingCapability);
        const input = z
          .object({
            vaultId: z.string().uuid(),
            cursor: z.number().int().min(0).max(10000).default(0),
            pendingOperationIds: z.array(z.string().uuid()).max(1000).optional()
          })
          .strict()
          .parse(body);
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.editorial!.manifest(
            session.clientId,
            input.vaultId,
            input.cursor,
            input.pendingOperationIds,
            session.capabilities.has(obsidianLayoutCapability)
          )
        );
        return;
      }
      if (path === "/v1/obsidian/editorial/compare") {
        requireCapability(session, obsidianEditingCapability);
        const input = z
          .object({ operationId: z.string().uuid(), content: z.string().max(2_000_000) })
          .strict()
          .parse(body);
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.editorial!.compare(
            session.clientId,
            input.operationId,
            input.content
          )
        );
        return;
      }
      if (path === "/v1/obsidian/editorial/acknowledge") {
        requireCapability(session, obsidianEditingCapability);
        const input = z
          .object({ operationId: z.string().uuid(), vaultId: z.string().uuid() })
          .strict()
          .parse(body);
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.editorial!.acknowledge(
            session.clientId,
            input.operationId,
            input.vaultId
          )
        );
        return;
      }
      if (path === "/v1/obsidian/editorial/operation") {
        requireCapability(session, obsidianEditingCapability);
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.editorial!.apply(
            session.clientId,
            obsidianEditOperationSchema.parse(body),
            session.capabilities.has(obsidianLayoutCapability)
          )
        );
        return;
      }
      if (path === "/v1/obsidian/file-changed") {
        requireCapability(session, "watch-obsidian-files");
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.handleChanged(
            obsidianFileChangedEventSchema.parse(body)
          )
        );
        return;
      }
      if (path === "/v1/obsidian/import") {
        requireCapability(session, "import-obsidian-note");
        const input = importObsidianNoteRequestSchema.parse(body);
        if (!input.frontmatter && hasReservedObsidianContent(input.markdown))
          throw new GatewayError("forbidden", "integrations.errors.forbidden", false, 403);
        if (input.frontmatter) {
          this.sendJson(
            response,
            200,
            await this.options.obsidianSyncService.handleChanged({
              eventId: input.requestId,
              kind: "modified",
              occurredAt: new Date().toISOString(),
              note: { ...input, frontmatter: input.frontmatter }
            })
          );
        } else {
          await this.options.obsidianSyncService.assertUnmanagedImport?.(input.relativePath);
          const result = await this.options.ingestionService.importObsidianNote(input);
          this.sendJson(response, 202, this.commandResult(session, input.requestId, result));
        }
        return;
      }
      if (path === "/v1/obsidian/file-moved") {
        requireCapability(session, "watch-obsidian-files");
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.handleMoved(
            obsidianFileMovedEventSchema.parse(body)
          )
        );
        return;
      }
      if (path === "/v1/obsidian/file-deleted") {
        requireCapability(session, "watch-obsidian-files");
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.handleDeleted(
            obsidianFileDeletedEventSchema.parse(body)
          )
        );
        return;
      }
      if (path === "/v1/obsidian/reconcile") {
        requireCapability(session, "reconcile-obsidian-vault");
        this.sendJson(
          response,
          200,
          await this.options.obsidianSyncService.reconcileSnapshot(
            obsidianReconciliationRequestSchema.parse(body)
          )
        );
        return;
      }
      throw new GatewayError("not_found", "integrations.errors.notFound", false, 404);
    } catch (error) {
      const normalized = gatewayError(error);
      this.options.logger?.warn("integration_gateway_request_failed", path, normalized.body.code);
      this.sendJson(response, normalized.status, integrationErrorSchema.parse(normalized.body));
    }
  }

  /**
   * A command's result in the contract's shape: ids only when they exist, `notices` only when there
   * are some, nothing else (the store's batch and structure ids stay in the desktop). A job the
   * command created is followed by this session for its progress events.
   */
  private commandResult(
    session: Session,
    requestId: string,
    result: IngestionResult & { notices?: readonly CaptureNotice[] }
  ): IntegrationCommandResult {
    const value = integrationCommandResultSchema.parse({
      requestId,
      accepted: true,
      ...(result.sourceItemId ? { sourceItemId: result.sourceItemId } : {}),
      ...(result.documentId ? { documentId: result.documentId } : {}),
      ...(result.ingestionRunId ? { ingestionRunId: result.ingestionRunId } : {}),
      ...(result.jobId ? { jobId: result.jobId } : {}),
      duplicate: result.duplicate,
      ...(result.notices && result.notices.length > 0 ? { notices: [...result.notices] } : {})
    });
    if (result.jobId && !result.duplicate) this.followJob(session, result.jobId);
    return value;
  }

  private followJob(session: Session, jobId: string): void {
    session.followedJobs.set(jobId, { published: "", misses: 0 });
    for (const oldest of session.followedJobs.keys()) {
      if (session.followedJobs.size <= this.config.followedJobsPerSessionMax) break;
      session.followedJobs.delete(oldest);
    }
    this.ensureJobPolling();
  }

  private async handleHandshake(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await readJson(request, this.config.bodyMaxBytes);
    const token = readBearerToken(request);
    // The token is looked up first: a valid one is never refused by the throttle.
    const client = token ? await this.store().findAuthorizedByTokenHash(hashToken(token)) : null;
    if (!client) throw this.failedHandshake(presentedClientKey(body));
    const input = integrationHandshakeSchema.parse(body);
    if (client.id !== input.clientId || client.clientType !== input.client.kind) {
      throw new GatewayError("forbidden", "integrations.errors.forbidden", false, 403);
    }
    if (
      !isIntegrationContractVersionCompatible(input.contractVersion) ||
      !isIntegrationContractVersionCompatible(input.client.contractVersion)
    ) {
      throw new GatewayError(
        "incompatible_contract",
        "integrations.errors.incompatibleContract",
        false,
        409
      );
    }
    const allowed = new Set(client.scopes);
    if (client.clientType === "obsidian-plugin") allowed.add(wikiProjectionCapability);
    const capabilities = input.capabilities.filter((capability) => allowed.has(capability));
    if (capabilities.length !== input.capabilities.length) {
      throw new GatewayError("forbidden", "integrations.errors.forbidden", false, 403);
    }
    if (
      client.clientType === "obsidian-plugin" &&
      !capabilities.includes(obsidianLayoutCapability) &&
      (await this.options.obsidianSyncService.isLayoutMigrating?.())
    )
      throw new GatewayError("forbidden", "integrations.errors.forbidden", false, 403);
    await this.store().touch(client.id, { capabilities, contractVersion: input.contractVersion });
    const sessionToken = randomBytes(32).toString("base64url");
    const now = Date.now();
    const expiresAt = now + this.config.sessionLifetimeMs;
    this.sessions.set(hashToken(sessionToken), {
      clientId: client.id,
      capabilities: new Set(capabilities),
      createdAt: now,
      expiresAt,
      followedJobs: new Map()
    });
    this.dropOldestSessions(client.id);
    const baseUrl = this.status.baseUrl;
    if (!baseUrl) throw new Error("integration_gateway_not_ready");
    const eventUrl = `${baseUrl.replace(/^http/, "ws")}/v1/events?session=${encodeURIComponent(sessionToken)}`;
    this.sendJson(
      response,
      200,
      integrationHandshakeResponseSchema.parse({
        contractVersion: integrationContractVersion,
        clientId: client.id,
        sessionToken,
        sessionExpiresAt: new Date(expiresAt).toISOString(),
        eventUrl,
        capabilities
      })
    );
    if (client.clientType === "obsidian-plugin") {
      if (!capabilities.includes(obsidianEditingCapability))
        void this.options.obsidianSyncService.reconcileVault().catch(() => undefined);
    }
  }

  private authenticateSession(request: IncomingMessage): Session | null {
    const token = readBearerToken(request);
    if (!token) return null;
    const key = hashToken(token);
    const session = this.sessions.get(key);
    if (!session || session.expiresAt <= Date.now()) {
      this.sessions.delete(key);
      return null;
    }
    return session;
  }

  private readWebSocketSession(request: IncomingMessage): Session | null {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/v1/events") return null;
    const token = url.searchParams.get("session");
    if (!token) return null;
    const session = this.sessions.get(hashToken(token));
    return session && session.expiresAt > Date.now() ? session : null;
  }

  /** Drops the expired sessions (they were dropped only when looked up) and closes their sockets. */
  private sweepSessions(): void {
    const now = Date.now();
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.dropSession(key, session, "session_expired");
    }
  }

  /** A client keeps its newest sessions: every handshake (each wake of a client) opens one. */
  private dropOldestSessions(clientId: string): void {
    const own = [...this.sessions].filter(([, session]) => session.clientId === clientId);
    const excess = own.length - this.config.sessionsPerClientMax;
    if (excess <= 0) return;
    own.sort(([, left], [, right]) => left.createdAt - right.createdAt);
    for (const [key, session] of own.slice(0, excess))
      this.dropSession(key, session, "session_replaced");
  }

  private dropSession(key: string, session: Session, reason: string): void {
    this.sessions.delete(key);
    for (const client of this.sockets) {
      if (client.session === session) client.socket.close(1008, reason);
    }
  }

  private store(): IntegrationClientStore {
    if (this.options.clientStore) return this.options.clientStore;
    const pool = this.options.getPool();
    if (!pool) throw new Error("errors.database.notReady");
    return createIntegrationClientRepository(pool);
  }

  private sendJson(response: ServerResponse, status: number, value: unknown): void {
    const body = JSON.stringify(value);
    response.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(body)
    });
    response.end(body);
  }

  /** The sessions with an open socket that listen for the progress of a job they started. */
  private progressListeners(): Set<Session> {
    const sessions = new Set<Session>();
    for (const client of this.sockets) {
      if (
        client.socket.readyState === WebSocket.OPEN &&
        client.session.capabilities.has("receive-job-progress") &&
        client.session.followedJobs.size > 0
      )
        sessions.add(client.session);
    }
    return sessions;
  }

  /** Reads the jobs again after a pause, only while some session listens for one of its own. */
  private ensureJobPolling(): void {
    if (!this.server || this.stopping || this.pollTimer || this.pollPromise) return;
    if (this.progressListeners().size === 0) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.pollPromise = this.pollJobs()
        .catch(() => this.options.logger?.warn("integration_gateway_job_poll_failed"))
        .finally(() => {
          this.pollPromise = null;
          this.ensureJobPolling();
        });
    }, this.config.jobPollIntervalMs);
  }

  private async pollJobs(): Promise<void> {
    const listeners = this.progressListeners();
    if (listeners.size === 0) return;
    const jobs = new Map(
      (await this.options.jobSupervisor.list(100)).map((job) => [job.id, job] as const)
    );
    for (const session of listeners) {
      for (const [jobId, followed] of session.followedJobs) {
        const job = jobs.get(jobId);
        if (!job) {
          followed.misses += 1;
          if (followed.misses >= this.config.followedJobMissesMax)
            session.followedJobs.delete(jobId);
          continue;
        }
        followed.misses = 0;
        const errorCode = jobErrorCode(job);
        const signature = `${job.status}:${job.progress}:${errorCode ?? ""}`;
        if (signature !== followed.published) {
          followed.published = signature;
          this.publishToSession(session, {
            eventId: randomUUID(),
            type: "job-progress",
            jobId,
            status: job.status,
            progress: job.progress,
            emittedAt: new Date().toISOString(),
            ...(errorCode ? { errorCode } : {})
          });
        }
        if (terminalJobStatuses.has(job.status)) session.followedJobs.delete(jobId);
      }
    }
  }

  private publishToSession(session: Session, event: JobProgressEvent): void {
    const payload = JSON.stringify(event);
    for (const client of this.sockets) {
      if (client.session === session && client.socket.readyState === WebSocket.OPEN)
        client.socket.send(payload);
    }
  }
}

class GatewayError extends Error {
  public constructor(
    public readonly code: IntegrationError["code"],
    public readonly messageKey: string,
    public readonly retryable: boolean,
    public readonly status: number
  ) {
    super(code);
  }
}

function gatewayError(error: unknown): { status: number; body: IntegrationError } {
  if (error instanceof GatewayError) {
    return {
      status: error.status,
      body: { code: error.code, messageKey: error.messageKey, retryable: error.retryable }
    };
  }
  if (
    error instanceof Error &&
    [
      "obsidianEditing.paused",
      "obsidianWiki.errors.limit",
      "obsidianWiki.errors.binding",
      "obsidianWiki.errors.conflict",
      "obsidianWiki.errors.format"
    ].includes(error.message)
  )
    return { status: 409, body: { code: "conflict", messageKey: error.message, retryable: false } };
  // The capture itself is valid but holds no text: retrying the same capture cannot succeed.
  if (error instanceof Error && error.message === "errors.conversion.emptyResult")
    return {
      status: 422,
      body: { code: "invalid_request", messageKey: error.message, retryable: false }
    };
  if (error instanceof z.ZodError) return { status: 400, body: normalizeIntegrationError(error) };
  return { status: 500, body: normalizeIntegrationError(error) };
}

function requireCapability(session: Session, capability: IntegrationCapability): void {
  if (!session.capabilities.has(capability)) {
    throw new GatewayError("forbidden", "integrations.errors.forbidden", false, 403);
  }
}

function capabilitiesForClient(
  kind: "chrome-extension" | "obsidian-plugin"
): IntegrationCapability[] {
  return kind === "chrome-extension"
    ? ["capture-web-page", "capture-selection", "capture-youtube-video", "receive-job-progress"]
    : [
        "import-obsidian-note",
        "watch-obsidian-files",
        "reconcile-obsidian-vault",
        "receive-job-progress",
        wikiProjectionCapability,
        obsidianEditingCapability,
        obsidianLayoutCapability
      ];
}

/** The client id a handshake body names, as the key its failures are counted under. */
function presentedClientKey(body: unknown): string {
  const clientId =
    typeof body === "object" && body !== null ? (body as { clientId?: unknown }).clientId : null;
  return typeof clientId === "string" && z.string().uuid().safeParse(clientId).success
    ? clientId.toLowerCase()
    : "unnamed";
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function readBearerToken(request: IncomingMessage): string | null {
  const authorization = request.headers.authorization;
  return authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() || null : null;
}

async function readJson(request: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes)
      throw new GatewayError(
        "payload_too_large",
        "integrations.errors.payloadTooLarge",
        false,
        413
      );
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new GatewayError("invalid_request", "integrations.errors.invalidRequest", false, 400);
  }
}

/**
 * CORS for an allowed client origin only, echoed (never `*`): the Obsidian app's renderer needs it to
 * read responses and pass the POST preflight; an extension with host permission does not.
 */
function setCorsHeaders(response: ServerResponse, origin: string): void {
  response.setHeader("access-control-allow-origin", origin);
  response.setHeader("vary", "Origin");
  response.setHeader("access-control-allow-headers", "authorization, content-type");
  response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
}

function safePath(url: string | undefined): string {
  try {
    return new URL(url ?? "/", "http://127.0.0.1").pathname;
  } catch {
    return "/";
  }
}

function normalizePort(port: number | undefined): number | null {
  return typeof port === "number" && Number.isInteger(port) && port >= 0 && port <= 65535
    ? port
    : null;
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      const address = server.address();
      if (!address || typeof address === "string")
        reject(new Error("integration_gateway_address_unavailable"));
      else resolve(address.port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

function isAddressInUse(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EADDRINUSE";
}
