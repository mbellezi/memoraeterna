import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  captureSelectionRequestSchema,
  captureWebPageRequestSchema,
  captureYouTubeVideoRequestSchema,
  integrationCommandResultSchema,
  integrationContractVersion,
  type CaptureSelectionRequest,
  type CaptureWebPageRequest,
  type CaptureYouTubeVideoRequest,
  type IntegrationCommandResult,
  type IntegrationEvent
} from "@app/integration-contracts";
import type { IntegrationClientRecord, IntegrationClientStatus } from "@app/db";

import { networkConfig } from "../config/network.js";
import type { CaptureResult } from "./ingestion-service.js";
import {
  IntegrationGateway,
  obsidianDesktopOrigin,
  type IntegrationClientStore
} from "./integration-gateway.js";

// CHX-1 item 10: the contract test that would have caught the audit's findings. It starts the real
// IntegrationGateway and drives the clients' REAL sources, unbundled: the Chrome extension's
// `ChromeGatewayClient` and capture builders as they are on `refactoring`, and the Obsidian plugin's
// `ObsidianGatewayClient`. They are imported by path at run time (not through a tsconfig reference:
// the extension's sources need the `chrome` types, which the desktop's projects do not load), so
// the types below restate the members the test uses. A minimal `chrome` global stands in for the
// browser, and `fetch` adds the Origin header each client's runtime sends.

interface ChromeGatewayClientLike {
  connect(): Promise<void>;
  post(path: string, payload: unknown): Promise<IntegrationCommandResult>;
  disconnect(): void;
}
interface ExtractedPage {
  url: string;
  title: string;
  html: string;
  textContent: string;
  selection: string;
  surroundingText?: string;
  metadata: Record<string, unknown>;
}
interface ExtensionModule {
  ChromeGatewayClient: new (
    getSettings: () => Promise<{ gatewayBaseUrl: string; clientId: string; pairingToken: string }>,
    onEvent?: (event: IntegrationEvent) => void
  ) => ChromeGatewayClientLike;
  createWebCapture(page: ExtractedPage): CaptureWebPageRequest;
  createSelectionCapture(page: ExtractedPage): CaptureSelectionRequest;
  createYouTubeCapture(page: ExtractedPage, videoId: string): CaptureYouTubeVideoRequest;
  parseYouTubeVideoId(value: string): string | null;
}
interface ObsidianClientLike {
  connect(): Promise<void>;
  importNote(input: unknown): Promise<IntegrationCommandResult>;
  fileChanged(input: unknown): Promise<IntegrationCommandResult>;
  disconnect(): void;
}
interface ObsidianModule {
  ObsidianGatewayClient: new (
    getSettings: () => { gatewayBaseUrl: string; clientId: string; pairingToken: string },
    onStatus: (connected: boolean) => void,
    onEvent?: (event: IntegrationEvent) => void
  ) => ObsidianClientLike;
}

const appsRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const loadExtension = () =>
  import(/* @vite-ignore */ `${appsRoot}chrome-extension/src/index.ts`) as Promise<ExtensionModule>;
const loadObsidian = () =>
  import(
    /* @vite-ignore */ `${appsRoot}obsidian-plugin/src/integration-client.ts`
  ) as Promise<ObsidianModule>;

const extensionId = "abcdefghijklmnopabcdefghijklmnop";
const realFetch = globalThis.fetch;
const gateways: IntegrationGateway[] = [];

/** Every request the clients send carries this Origin (or none), as their runtime does. */
function sendOrigin(origin: string | null, extraHeaders: Record<string, string> = {}): void {
  vi.stubGlobal("fetch", (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (origin) headers.set("origin", origin);
    for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
    return realFetch(input, { ...init, headers });
  });
}

beforeEach(() => {
  vi.stubGlobal("chrome", { runtime: { id: extensionId } });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(gateways.splice(0).map((gateway) => gateway.stop()));
});

const stored = (overrides: Partial<CaptureResult> = {}): CaptureResult => ({
  sourceItemId: randomUUID(),
  documentId: randomUUID(),
  ingestionRunId: randomUUID(),
  jobId: randomUUID(),
  batchId: randomUUID(),
  structureId: null,
  requiresStructureReview: false,
  duplicate: false,
  notices: [],
  ...overrides
});

function startGateway(options: { port?: number; store?: IntegrationClientStore } = {}) {
  const calls: Array<{ route: string; input: unknown }> = [];
  const gateway = new IntegrationGateway({
    getPool: () => null,
    preferredPort: options.port ?? 0,
    clientStore: options.store ?? createMemoryStore(),
    config: { ...networkConfig.gateway, bodyMaxBytes: 64 * 1024 },
    ingestionService: {
      captureWebPage: async (input) => {
        calls.push({ route: "web-page", input: captureWebPageRequestSchema.parse(input) });
        return stored();
      },
      captureWebPagePicture: (input) => {
        calls.push({ route: "web-page-picture", input });
        return { held: true };
      },
      captureSelection: async (input) => {
        calls.push({ route: "selection", input: captureSelectionRequestSchema.parse(input) });
        return stored({ ingestionRunId: null, jobId: null, notices: ["stored_only"] });
      },
      captureYouTube: async (input) => {
        calls.push({ route: "youtube", input: captureYouTubeVideoRequestSchema.parse(input) });
        return stored({ notices: ["no_transcript"] });
      },
      importObsidianNote: async (input) => {
        calls.push({ route: "obsidian-import", input });
        // An import's result carries no notices, as the ingestion service returns it.
        return Object.fromEntries(
          Object.entries(stored()).filter(([key]) => key !== "notices")
        ) as Omit<CaptureResult, "notices">;
      }
    },
    obsidianSyncService: {
      handleChanged: async (event) => ({
        requestId: event.eventId,
        accepted: true,
        syncStatus: "synced"
      }),
      handleMoved: async (event) => ({
        requestId: event.eventId,
        accepted: true,
        syncStatus: "synced"
      }),
      handleDeleted: async (event) => ({
        requestId: event.eventId,
        accepted: true,
        syncStatus: "deleted"
      }),
      reconcileSnapshot: async () => ({ synced: 0, conflicts: 0, deleted: 0 }),
      reconcileVault: async () => ({ synced: 0, conflicts: 0, deleted: 0 })
    },
    jobSupervisor: { list: async () => [] }
  });
  gateways.push(gateway);
  return { gateway, calls };
}

const page: ExtractedPage = {
  url: "https://example.com/article",
  title: "An article",
  html: "<html><body><main><h1>An article</h1><p>Body text.</p></main></body></html>",
  textContent: "An article. Body text.",
  selection: "Body text.",
  surroundingText: "An article. Body text.",
  metadata: { language: "en", description: "A page" }
};

describe("the Chrome extension's real client against the real gateway", () => {
  it("handshakes, sends each capture in the contract's shape and reads results in it", async () => {
    sendOrigin(`chrome-extension://${extensionId}`);
    const extension = await loadExtension();
    const { gateway, calls } = startGateway();
    const status = await gateway.start();
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const client = new extension.ChromeGatewayClient(async () => ({
      gatewayBaseUrl: status.baseUrl!,
      clientId: pairing.clientId,
      pairingToken: pairing.token
    }));
    await client.connect();
    const web = await client.post("/v1/capture/web-page", extension.createWebCapture(page));
    const selection = await client.post(
      "/v1/capture/selection",
      extension.createSelectionCapture(page)
    );
    const videoPage = { ...page, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3" };
    const videoId = extension.parseYouTubeVideoId(videoPage.url)!;
    const video = await client.post(
      "/v1/capture/youtube",
      extension.createYouTubeCapture(videoPage, videoId)
    );
    for (const result of [web, selection, video])
      expect(integrationCommandResultSchema.parse(result)).toEqual(result);
    expect(selection).not.toHaveProperty("jobId");
    expect(selection.notices).toEqual(["stored_only"]);
    expect(video.notices).toEqual(["no_transcript"]);
    expect(web).not.toHaveProperty("notices");
    expect(calls.map((call) => call.route)).toEqual(["web-page", "selection", "youtube"]);
    client.disconnect();
  });

  it("reads a revocation as unauthorized and a restart as a new session", async () => {
    sendOrigin(`chrome-extension://${extensionId}`);
    const extension = await loadExtension();
    const store = createMemoryStore();
    const first = startGateway({ store });
    const status = await first.gateway.start();
    const pairing = await first.gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const settings = async () => ({
      gatewayBaseUrl: status.baseUrl!,
      clientId: pairing.clientId,
      pairingToken: pairing.token
    });
    const client = new extension.ChromeGatewayClient(settings);
    await client.connect();
    // A restart forgets every session: the client's next command handshakes again and succeeds.
    await first.gateway.stop();
    const second = startGateway({ port: status.port!, store });
    expect((await second.gateway.start()).port).toBe(status.port);
    const touches = vi.spyOn(store, "touch");
    const afterRestart = await client.post(
      "/v1/capture/web-page",
      extension.createWebCapture(page)
    );
    expect(afterRestart.accepted).toBe(true);
    expect(touches).toHaveBeenCalledOnce();
    // Revoked: the session ends and the pairing token no longer opens one.
    await second.gateway.revokeClient(pairing.clientId);
    await expect(
      client.post("/v1/capture/web-page", extension.createWebCapture(page))
    ).rejects.toThrow("unauthorized");
    client.disconnect();
  });

  it("reads an oversized body as payload_too_large", async () => {
    sendOrigin(null);
    const extension = await loadExtension();
    const { gateway } = startGateway();
    const status = await gateway.start();
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const client = new extension.ChromeGatewayClient(async () => ({
      gatewayBaseUrl: status.baseUrl!,
      clientId: pairing.clientId,
      pairingToken: pairing.token
    }));
    await expect(
      client.post(
        "/v1/capture/web-page",
        extension.createWebCapture({ ...page, html: "x".repeat(128 * 1024) })
      )
    ).rejects.toThrow("payload_too_large");
    client.disconnect();
  });

  it("is refused from a web Origin and through a foreign Host, whatever token it holds", async () => {
    const extension = await loadExtension();
    const { gateway } = startGateway();
    const status = await gateway.start();
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const client = new extension.ChromeGatewayClient(async () => ({
      gatewayBaseUrl: status.baseUrl!,
      clientId: pairing.clientId,
      pairingToken: pairing.token
    }));
    sendOrigin("https://evil.example");
    await expect(client.connect()).rejects.toThrow("forbidden");
    // fetch cannot send another Host; the request a DNS-rebinding page's browser sends is replayed.
    const rebound = await rawStatus(status.port!, "/v1/handshake", {
      host: `rebind.example:${status.port}`,
      authorization: `Bearer ${pairing.token}`,
      "content-type": "application/json"
    });
    expect(rebound).toBe(403);
    client.disconnect();
  });

  it("keeps a 1.0.0 client working: a 1.0.0 handshake is accepted and 1.0.0 results still parse", async () => {
    const { gateway } = startGateway();
    const status = await gateway.start();
    const pairing = await gateway.createPairing({
      clientType: "obsidian-plugin",
      displayName: "Obsidian 1.0"
    });
    const handshake = await realFetch(`${status.baseUrl}/v1/handshake`, {
      method: "POST",
      headers: { authorization: `Bearer ${pairing.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        contractVersion: "1.0.0",
        clientId: pairing.clientId,
        client: { kind: "obsidian-plugin", name: "Memora Obsidian", contractVersion: "1.0.0" },
        capabilities: ["import-obsidian-note", "receive-job-progress"]
      })
    });
    expect(handshake.status).toBe(200);
    const session = (await handshake.json()) as { sessionToken: string };
    const response = await realFetch(`${status.baseUrl}/v1/obsidian/import`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${session.sessionToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        requestId: randomUUID(),
        relativePath: "Inbox/Note.md",
        title: "Note",
        markdown: "# Note\n\nText.",
        contentHash: "a".repeat(64),
        mtimeMs: 1
      })
    });
    // The strict result schema as contract 1.0.0 shipped it (be11ee07): a bundled 1.0.0 plugin
    // parses the import result with it, so the gateway must send nothing 1.0.0 did not know there.
    expect(commandResultSchema100.parse(await response.json())).toMatchObject({ accepted: true });
  });
});

describe("the Obsidian plugin's real client against the real gateway", () => {
  it("passes the preflight, handshakes, opens its events and imports a note from the app's Origin", async () => {
    sendOrigin(obsidianDesktopOrigin);
    const { ObsidianGatewayClient } = await loadObsidian();
    const { gateway, calls } = startGateway();
    const status = await gateway.start();
    const pairing = await gateway.createPairing({
      clientType: "obsidian-plugin",
      displayName: "Obsidian"
    });
    // What Obsidian's renderer sends before each POST (its fetch is subject to CORS).
    const preflight = await rawResponse(status.port!, "OPTIONS", "/v1/handshake", {
      host: `127.0.0.1:${status.port}`,
      origin: obsidianDesktopOrigin,
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,content-type"
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(obsidianDesktopOrigin);
    const connected = new Promise<void>((resolve) => {
      const client = new ObsidianGatewayClient(
        () => ({
          gatewayBaseUrl: status.baseUrl!,
          clientId: pairing.clientId,
          pairingToken: pairing.token
        }),
        (isConnected) => {
          if (isConnected) resolve();
        }
      );
      clients.push(client);
    });
    const client = clients.at(-1)!;
    await client.connect();
    await connected;
    const imported = await client.importNote({
      requestId: randomUUID(),
      relativePath: "Inbox/Note.md",
      title: "Note",
      markdown: "# Note\n\nWritten in Obsidian.",
      contentHash: "b".repeat(64),
      mtimeMs: 1
    });
    expect(imported).toMatchObject({ accepted: true, duplicate: false });
    expect(calls.map((call) => call.route)).toEqual(["obsidian-import"]);
    client.disconnect();
  });
});

const clients: ObsidianClientLike[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.disconnect();
});

const commandResultSchema100 = z
  .object({
    requestId: z.string().uuid(),
    accepted: z.boolean(),
    sourceItemId: z.string().uuid().optional(),
    documentId: z.string().uuid().optional(),
    ingestionRunId: z.string().uuid().optional(),
    jobId: z.string().uuid().optional(),
    duplicate: z.boolean().optional(),
    syncStatus: z.enum(["synced", "conflict", "deleted", "ignored"]).optional()
  })
  .strict();

function rawResponse(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string
): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (response) => {
      response.resume();
      response.on("end", () =>
        resolve({ status: response.statusCode ?? 0, headers: response.headers })
      );
    });
    request.on("error", reject);
    request.end(body);
  });
}

async function rawStatus(port: number, path: string, headers: Record<string, string>) {
  return (
    await rawResponse(
      port,
      "POST",
      path,
      headers,
      JSON.stringify({ contractVersion: integrationContractVersion })
    )
  ).status;
}

function createMemoryStore(): IntegrationClientStore {
  const records = new Map<string, IntegrationClientRecord>();
  return {
    async create(input) {
      const now = new Date();
      const record: IntegrationClientRecord = {
        id: randomUUID(),
        clientType: input.clientType,
        displayName: input.displayName,
        tokenHash: input.tokenHash,
        scopes: input.scopes,
        capabilities: input.capabilities,
        contractVersion: input.contractVersion,
        status: "paired",
        lastSeenAt: null,
        createdAt: now,
        updatedAt: now
      };
      records.set(record.id, record);
      return record;
    },
    async findById(id) {
      return records.get(id) ?? null;
    },
    async findAuthorizedByTokenHash(tokenHash) {
      return (
        [...records.values()].find(
          (record) => record.tokenHash === tokenHash && record.status === "paired"
        ) ?? null
      );
    },
    async touch(id, input) {
      const record = records.get(id);
      if (record) records.set(id, { ...record, ...input, lastSeenAt: new Date() });
    },
    async setStatus(id, status: IntegrationClientStatus) {
      const record = records.get(id);
      if (!record) return null;
      const updated = { ...record, status };
      records.set(id, updated);
      return updated;
    },
    async list() {
      return [...records.values()];
    }
  };
}
