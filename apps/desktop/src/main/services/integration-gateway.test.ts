import { createHash, randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

import {
  integrationCommandResultSchema,
  integrationContractVersion,
  integrationErrorSchema,
  type IntegrationHandshakeResponse
} from "@app/integration-contracts";
import type { IntegrationClientRecord, IntegrationClientStatus, JobRecord } from "@app/db";

import { networkConfig } from "../config/network.js";
import type { CaptureResult } from "./ingestion-service.js";
import {
  IntegrationGateway,
  gatewayPortCandidates,
  isAllowedClientOrigin,
  jobErrorCode,
  type GatewayConfig,
  type IntegrationClientStore,
  type IntegrationGatewayOptions
} from "./integration-gateway.js";

const gateways: IntegrationGateway[] = [];
const servers: Server[] = [];
/** What the ingestion service returns: the desktop's own shape, with nulls and its own ids. */
const result: CaptureResult = {
  sourceItemId: "967fca99-270a-4309-bff8-cad98f24a670",
  documentId: "83f7509d-71ea-4276-922c-c305eb9f7420",
  ingestionRunId: "1a53c3d9-6bda-4c72-b82c-36dcac71ff13",
  jobId: "7d18118a-6c6d-484a-930c-7d819d33e288",
  batchId: "f03b81bd-3c8b-4d04-a0c1-21bc199ade08",
  structureId: null,
  requiresStructureReview: false,
  duplicate: false,
  notices: []
};
const extensionOrigin = `chrome-extension://${"a".repeat(32)}`;
const chromeCapabilities = [
  "capture-web-page",
  "capture-selection",
  "capture-youtube-video",
  "receive-job-progress"
];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(gateways.splice(0).map((gateway) => gateway.stop()));
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve)))
  );
});

describe("IntegrationGateway", () => {
  it("authorizes a handshake and rejects invalid clients and payloads", async () => {
    const captureWebPage = vi.fn(async () => result);
    const { status, gateway } = await startGateway({ captureWebPage });
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const unauthorized = await fetch(`${status.baseUrl}/v1/handshake`, {
      method: "POST",
      body: "{}"
    });
    expect(unauthorized.status).toBe(401);
    const handshake = await createSession(status.baseUrl!, pairing);
    const invalid = await post(status.baseUrl!, handshake.sessionToken, "/v1/capture/web-page", {
      requestId: randomUUID()
    });
    expect(invalid.status).toBe(400);
    const accepted = await post(status.baseUrl!, handshake.sessionToken, "/v1/capture/web-page", {
      requestId: randomUUID(),
      url: "https://example.com/article",
      title: "Article",
      capturedAt: new Date().toISOString(),
      textContent: "Useful content",
      metadata: {}
    });
    expect(accepted.status).toBe(202);
    expect(captureWebPage).toHaveBeenCalledOnce();
  });

  it("answers in the contract's shape: no null ids, no desktop-only keys, notices only when some", async () => {
    const captureSelection = vi.fn(async () => ({
      ...result,
      ingestionRunId: null,
      jobId: null,
      notices: ["stored_only" as const]
    }));
    const { status, gateway } = await startGateway({ captureSelection });
    const session = await createSession(
      status.baseUrl!,
      await gateway.createPairing({ clientType: "chrome-extension", displayName: "Chrome" })
    );
    const requestId = randomUUID();
    const response = await post(status.baseUrl!, session.sessionToken, "/v1/capture/selection", {
      requestId,
      url: "https://example.com/article",
      title: "Article",
      capturedAt: new Date().toISOString(),
      selection: "An idea.",
      metadata: {}
    });
    const body = await response.json();
    expect(body).toEqual({
      requestId,
      accepted: true,
      sourceItemId: result.sourceItemId,
      documentId: result.documentId,
      duplicate: false,
      notices: ["stored_only"]
    });
    expect(integrationCommandResultSchema.parse(body)).toEqual(body);
    const page = await post(status.baseUrl!, session.sessionToken, "/v1/capture/web-page", {
      requestId,
      url: "https://example.com/article",
      title: "Article",
      capturedAt: new Date().toISOString(),
      textContent: "Body",
      metadata: {}
    });
    expect(await page.json()).not.toHaveProperty("notices");
  });

  it("takes a captured page's picture under the page capture's id, as part of a web-page capture", async () => {
    const captureWebPagePicture = vi.fn(() => ({ held: true }));
    const { status, gateway } = await startGateway({ captureWebPagePicture });
    const session = await createSession(
      status.baseUrl!,
      await gateway.createPairing({ clientType: "chrome-extension", displayName: "Chrome" })
    );
    const requestId = randomUUID();
    const picture = {
      requestId,
      pageUrl: "https://intranet.example.org/wiki/Brakes",
      url: "https://intranet.example.org/media/chart.png",
      aliases: ["https://intranet.example.org/media/chart@2x.png"],
      dataBase64: Buffer.from("not checked here").toString("base64")
    };
    const response = await post(
      status.baseUrl!,
      session.sessionToken,
      "/v1/capture/web-page/picture",
      picture
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ requestId, accepted: true });
    expect(captureWebPagePicture).toHaveBeenCalledWith(picture);
    // Not base64, or no page address: refused before the service sees it.
    for (const invalid of [
      { ...picture, dataBase64: "<svg/>" },
      { ...picture, pageUrl: undefined }
    ]) {
      const refused = await post(
        status.baseUrl!,
        session.sessionToken,
        "/v1/capture/web-page/picture",
        invalid
      );
      expect(refused.status).toBe(400);
    }
    expect(captureWebPagePicture).toHaveBeenCalledOnce();
  });

  it("refuses a capture without text with a non-retryable error", async () => {
    const { status, gateway } = await startGateway({
      captureWebPage: async () => {
        throw new Error("errors.conversion.emptyResult");
      }
    });
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const handshake = await createSession(status.baseUrl!, pairing);
    const refused = await post(status.baseUrl!, handshake.sessionToken, "/v1/capture/web-page", {
      requestId: randomUUID(),
      url: "https://example.com/blank",
      title: "Blank",
      capturedAt: new Date().toISOString(),
      html: "<html><body></body></html>",
      metadata: {}
    });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({
      code: "invalid_request",
      messageKey: "errors.conversion.emptyResult",
      retryable: false
    });
  });

  it("refuses a body larger than it reads with payload_too_large", async () => {
    const { status, gateway } = await startGateway({}, { bodyMaxBytes: 1024 });
    const session = await createSession(
      status.baseUrl!,
      await gateway.createPairing({ clientType: "chrome-extension", displayName: "Chrome" })
    );
    const response = await post(status.baseUrl!, session.sessionToken, "/v1/capture/web-page", {
      textContent: "x".repeat(4096)
    });
    expect(response.status).toBe(413);
    expect(integrationErrorSchema.parse(await response.json()).code).toBe("payload_too_large");
  });

  it("requires an explicit editorial grant rather than upgrading old Obsidian pairings", async () => {
    const store = createMemoryStore();
    const { status, gateway } = await startGateway({}, {}, store);
    const pairing = await gateway.createPairing({
        clientType: "obsidian-plugin",
        displayName: "Obsidian"
      }),
      record = await store.findById(pairing.clientId);
    const request = () =>
      fetch(status.baseUrl + "/v1/handshake", {
        method: "POST",
        headers: { authorization: "Bearer " + pairing.token, "content-type": "application/json" },
        body: JSON.stringify({
          contractVersion: integrationContractVersion,
          clientId: pairing.clientId,
          client: {
            kind: "obsidian-plugin",
            name: "Obsidian",
            contractVersion: integrationContractVersion
          },
          capabilities: ["obsidian-editorial-v1"]
        })
      });
    const granted = [...record!.scopes];
    record!.scopes = granted.filter((scope) => scope !== "obsidian-editorial-v1");
    expect((await request()).status).toBe(403);
    record!.scopes = granted;
    expect((await request()).status).toBe(200);
    await store.setStatus(pairing.clientId, "revoked");
    expect((await request()).status).toBe(401);
  });

  it("rejects the old plugin manual-import fallback before ordinary source ingestion", async () => {
    const { status, gateway } = await startGateway();
    const pairing = await gateway.createPairing({
      clientType: "obsidian-plugin",
      displayName: "Old plugin fixture"
    });
    const handshake = await fetch(`${status.baseUrl}/v1/handshake`, {
      method: "POST",
      headers: { authorization: `Bearer ${pairing.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        contractVersion: "1.0.0",
        clientId: pairing.clientId,
        client: { kind: "obsidian-plugin", name: "M3b plugin", contractVersion: "1.0.0" },
        capabilities: ["import-obsidian-note", "watch-obsidian-files", "reconcile-obsidian-vault"]
      })
    });
    expect(handshake.status).toBe(200);
    const session = (await handshake.json()) as IntegrationHandshakeResponse;
    // The old parser returns null for wiki types and topic maps; its actual fallback shape omits
    // frontmatter entirely, so a topic map an old plugin sends back is refused like a wiki page.
    for (const markdown of [
      `---\nmemora_id: "${randomUUID()}"\nmemora_type: "wiki_page"\nmemora_managed: true\n---\n# My wiki`,
      `---\nmemora_id: "${randomUUID()}"\nmemora_type: "topic"\nmemora_managed: true\naliases: ["Old"]\n---\n# Topic`,
      `---\n"memora_type": "future_wiki"\n---\n# Future page`
    ]) {
      const response = await post(status.baseUrl!, session.sessionToken, "/v1/obsidian/import", {
        requestId: randomUUID(),
        relativePath: "Memora/Wiki/page.md",
        title: "Wiki",
        markdown,
        contentHash: createHash("sha256").update(markdown).digest("hex"),
        mtimeMs: 1
      });
      expect(response.status).toBe(403);
    }
  });
});

describe("the gateway against a hostile web page (CHX-1)", () => {
  const routes = [
    { method: "GET", path: "/health" },
    { method: "OPTIONS", path: "/v1/capture/web-page" },
    { method: "POST", path: "/v1/handshake" },
    { method: "POST", path: "/v1/capture/web-page" },
    { method: "POST", path: "/v1/capture/selection" },
    { method: "POST", path: "/v1/capture/youtube" },
    { method: "POST", path: "/v1/obsidian/import" },
    { method: "POST", path: "/v1/obsidian/editorial/manifest" }
  ];

  it("allows no Origin and any non-web origin, and refuses a web page and a null origin", () => {
    for (const origin of [
      undefined,
      extensionOrigin,
      "app://obsidian.md",
      "moz-extension://4b9e88e3-0abc-40ac-969d-8616bf381ce1",
      "capacitor://localhost",
      "safari-web-extension://abc"
    ])
      expect(isAllowedClientOrigin(origin), origin).toBe(true);
    for (const origin of [
      "https://example.com",
      "http://127.0.0.1:47831",
      "http://localhost",
      "HTTPS://Example.com",
      "null",
      "",
      "example.com"
    ])
      expect(isAllowedClientOrigin(origin), origin).toBe(false);
  });

  it("logs refused requests once per origin per interval, with how many came since", async () => {
    const warn = vi.fn();
    const { status } = await startGateway(
      { logger: { warn } as unknown as IntegrationGatewayOptions["logger"] },
      { refusedLogIntervalMs: 150 }
    );
    const authority = `127.0.0.1:${status.port}`;
    const refused = (origin: string) =>
      raw(status.port!, { method: "GET", path: "/health", headers: { host: authority, origin } });
    for (let index = 0; index < 5; index += 1) await refused("https://evil.example");
    await refused("https://other.example");
    const lines = () =>
      warn.mock.calls.filter(([message]) => message === "integration_gateway_request_refused");
    expect(lines().map(([, detail]) => detail)).toEqual([
      { origin: "https://evil.example", path: "/health", refusedSinceLastLog: 0 },
      { origin: "https://other.example", path: "/health", refusedSinceLastLog: 0 }
    ]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await refused("https://evil.example");
    expect(lines()[2]![1]).toEqual({
      origin: "https://evil.example",
      path: "/health",
      refusedSinceLastLog: 4
    });
  });

  it("refuses a web Origin, a null Origin and a foreign Host on every route, the preflight included", async () => {
    const captureWebPage = vi.fn(async () => result);
    const { status, gateway } = await startGateway({ captureWebPage });
    const session = await createSession(
      status.baseUrl!,
      await gateway.createPairing({ clientType: "chrome-extension", displayName: "Chrome" })
    );
    const authority = `127.0.0.1:${status.port}`;
    for (const headers of [
      { host: authority, origin: "https://evil.example" },
      { host: authority, origin: "http://localhost:3000" },
      { host: authority, origin: "null" },
      { host: `evil.example:${status.port}` },
      { host: "127.0.0.1" },
      // The gateway never listens on ::1, so no request reaching it names that address.
      { host: `[::1]:${status.port}` },
      { host: authority, "sec-fetch-mode": "no-cors" },
      { host: authority, "sec-fetch-mode": "navigate" }
    ]) {
      for (const route of routes) {
        const response = await raw(status.port!, {
          method: route.method,
          path: route.path,
          headers: {
            ...headers,
            authorization: `Bearer ${session.sessionToken}`,
            "content-type": "application/json",
            "access-control-request-method": "POST"
          },
          body: route.method === "POST" ? "{}" : undefined
        });
        expect(response.status, `${JSON.stringify(headers)} ${route.path}`).toBe(403);
        expect(response.headers["access-control-allow-origin"]).toBeUndefined();
        expect(response.body).not.toContain("contractVersion");
      }
    }
    expect(captureWebPage).not.toHaveBeenCalled();
  });

  it("refuses the WebSocket upgrade from a web Origin or a foreign Host", async () => {
    const { status, gateway } = await startGateway();
    const session = await createSession(
      status.baseUrl!,
      await gateway.createPairing({ clientType: "chrome-extension", displayName: "Chrome" })
    );
    expect(await upgradeStatus(session.eventUrl, { origin: "https://evil.example" })).toBe(403);
    expect(
      await upgradeStatus(session.eventUrl, { headers: { host: `evil.example:${status.port}` } })
    ).toBe(403);
    expect(await upgradeStatus(session.eventUrl.replace(/session=[^&]+/, "session=wrong"))).toBe(
      401
    );
    const extension = new WebSocket(session.eventUrl, { origin: extensionOrigin });
    await new Promise<void>((resolve, reject) => {
      extension.once("open", () => resolve());
      extension.once("error", reject);
    });
    extension.close();
  });

  it("echoes an allowed Origin for CORS, never a wildcard, and answers health without one", async () => {
    const { status } = await startGateway();
    const authority = `127.0.0.1:${status.port}`;
    const preflight = await raw(status.port!, {
      method: "OPTIONS",
      path: "/v1/handshake",
      headers: {
        host: authority,
        origin: "app://obsidian.md",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization, content-type"
      }
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe("app://obsidian.md");
    expect(preflight.headers["access-control-allow-headers"]).toBe("authorization, content-type");
    expect(preflight.headers.vary).toBe("Origin");
    for (const host of [authority, `localhost:${status.port}`]) {
      const health = await raw(status.port!, { method: "GET", path: "/health", headers: { host } });
      expect(health.status, host).toBe(200);
      expect(health.headers["access-control-allow-origin"]).toBeUndefined();
    }
    // Any non-web origin is echoed back, only that one.
    for (const origin of ["moz-extension://abc", "capacitor://localhost"]) {
      const health = await raw(status.port!, {
        method: "GET",
        path: "/health",
        headers: { host: authority, origin }
      });
      expect(health.status, origin).toBe(200);
      expect(health.headers["access-control-allow-origin"]).toBe(origin);
    }
  });

  it("sends a vault file's sync status only to the sessions that watch the vault", async () => {
    const { status, gateway } = await startGateway();
    const open = async (clientType: "chrome-extension" | "obsidian-plugin") => {
      const pairing = await gateway.createPairing({ clientType, displayName: clientType });
      const session = await createSession(status.baseUrl!, pairing, clientType);
      const socket = await openSocket(session.eventUrl);
      const events: unknown[] = [];
      socket.on("message", (data) => events.push(JSON.parse(data.toString())));
      return { socket, events };
    };
    const extension = await open("chrome-extension");
    const plugin = await open("obsidian-plugin");
    gateway.publish({
      eventId: randomUUID(),
      type: "sync-status",
      memoraId: randomUUID(),
      status: "synced",
      emittedAt: new Date().toISOString()
    });
    await waitFor(() => plugin.events.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(extension.events).toEqual([]);
    extension.socket.close();
    plugin.socket.close();
  });

  it("keeps the real client working while another caller fails a hundred times", async () => {
    const { status, gateway } = await startGateway({}, { authFailureLimit: 10 });
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const session = await createSession(status.baseUrl!, pairing);
    const forged = (clientId: string) =>
      fetch(`${status.baseUrl}/v1/handshake`, {
        method: "POST",
        headers: { authorization: "Bearer memora_guess", "content-type": "application/json" },
        body: JSON.stringify({ clientId })
      });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 100; attempt += 1) {
      // Guesses naming the real client, and requests on sessions that do not exist.
      statuses.push((await forged(pairing.clientId)).status);
      statuses.push(
        (await post(status.baseUrl!, "no-such-session", "/v1/capture/web-page", {})).status
      );
    }
    // The guesses naming that client id are paused after ten; unknown sessions are only 401.
    expect(statuses.filter((code) => code === 429)).toHaveLength(90);
    expect(statuses.filter((code) => code === 401)).toHaveLength(110);
    // The real client's session and its pairing token are never refused.
    const capture = await post(status.baseUrl!, session.sessionToken, "/v1/capture/web-page", {
      requestId: randomUUID(),
      url: "https://example.com/article",
      title: "Article",
      capturedAt: new Date().toISOString(),
      textContent: "Body",
      metadata: {}
    });
    expect(capture.status).toBe(202);
    await createSession(status.baseUrl!, pairing);
    // Another client id's failing handshakes are not paused by the first one's.
    const other = await forged(randomUUID());
    expect(other.status).toBe(401);
    const paused = await forged(pairing.clientId);
    expect(await paused.json()).toEqual({
      code: "rate_limited",
      messageKey: "integrations.errors.rateLimited",
      retryable: true
    });
  });

  it("ends a restart storm on a stale session with a successful re-handshake", async () => {
    const store = createMemoryStore();
    const first = await startGateway({}, { authFailureLimit: 10 }, store);
    const pairing = await first.gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const stale = await createSession(first.status.baseUrl!, pairing);
    await first.gateway.stop();
    const second = await startGateway({}, { authFailureLimit: 10 }, store, first.status.port!);
    const storm = await Promise.all(
      Array.from({ length: 20 }, () =>
        post(second.status.baseUrl!, stale.sessionToken, "/v1/capture/web-page", {})
      )
    );
    expect(storm.map((response) => response.status)).toEqual(Array(20).fill(401));
    await createSession(second.status.baseUrl!, pairing);
  });

  it("sweeps expired sessions and keeps a client's newest sessions only", async () => {
    const { status, gateway } = await startGateway(
      {},
      { sessionLifetimeMs: 150, sessionSweepIntervalMs: 50, sessionsPerClientMax: 2 }
    );
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const first = await createSession(status.baseUrl!, pairing);
    const socket = await openSocket(first.eventUrl);
    const closed = new Promise<number>((resolve) => socket.once("close", (code) => resolve(code)));
    await createSession(status.baseUrl!, pairing);
    await createSession(status.baseUrl!, pairing);
    // The third handshake dropped the first session, and its socket with it.
    expect(await closed).toBe(1008);
    expect(
      (await post(status.baseUrl!, first.sessionToken, "/v1/capture/web-page", {})).status
    ).toBe(401);
    const late = await createSession(status.baseUrl!, pairing);
    const lateSocket = await openSocket(late.eventUrl);
    const expired = new Promise<number>((resolve) =>
      lateSocket.once("close", (code) => resolve(code))
    );
    // Swept by the timer, without any request looking the session up.
    expect(await expired).toBe(1008);
  });

  it("tries the ports after the default one in order before any free port", async () => {
    expect(gatewayPortCandidates(47_831, { defaultPort: 47_831, fallbackPortCount: 9 })).toEqual([
      47_831, 47_832, 47_833, 47_834, 47_835, 47_836, 47_837, 47_838, 47_839, 47_840, 0
    ]);
    expect(gatewayPortCandidates(50_000, { defaultPort: 47_831, fallbackPortCount: 9 })).toEqual([
      50_000, 0
    ]);
    expect(gatewayPortCandidates(0, networkConfig.gateway)).toEqual([0]);
    const busy = await occupyFreePort();
    const { status } = await startGateway(
      {},
      { defaultPort: busy, fallbackPortCount: 2 },
      undefined,
      busy
    );
    expect(status.port).toBeGreaterThan(busy);
    expect(status.port).toBeLessThanOrEqual(busy + 2);
  });
});

describe("job progress over the WebSocket (CHX-1)", () => {
  const jobsOf = (entries: Array<Partial<JobRecord> & { id: string }>) =>
    entries.map(
      (entry) => ({ status: "running", progress: 0.5, error: null, ...entry }) as JobRecord
    );

  it("tells a session only about the jobs its own commands created, with mapped error codes", async () => {
    const otherJob = randomUUID();
    let jobs = jobsOf([{ id: result.jobId! }, { id: otherJob }]);
    const list = vi.fn(async () => jobs);
    const { status, gateway } = await startGateway({ list }, { jobPollIntervalMs: 20 });
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const session = await createSession(status.baseUrl!, pairing);
    const socket = await openSocket(session.eventUrl);
    const events: Array<Record<string, unknown>> = [];
    socket.on("message", (data) => events.push(JSON.parse(data.toString())));
    await new Promise((resolve) => setTimeout(resolve, 80));
    // Nothing followed yet: nothing is read.
    expect(list).not.toHaveBeenCalled();
    await post(status.baseUrl!, session.sessionToken, "/v1/capture/web-page", {
      requestId: randomUUID(),
      url: "https://example.com/article",
      title: "Article",
      capturedAt: new Date().toISOString(),
      textContent: "Body",
      metadata: {}
    });
    await waitFor(() => events.length >= 1);
    jobs = jobsOf([
      {
        id: result.jobId!,
        status: "failed",
        progress: 1,
        error: "ENOENT /Users/someone/secret/path.pdf at provider X"
      },
      { id: otherJob, status: "failed", error: "other" }
    ]);
    await waitFor(() => events.length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(events.map((event) => event.jobId)).toEqual([result.jobId, result.jobId]);
    expect(events[1]).toMatchObject({ status: "failed", errorCode: "processing_failed" });
    expect(JSON.stringify(events)).not.toContain("secret");
    // The job ended: it is no longer followed, so reading stops.
    const calls = list.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(list.mock.calls.length).toBe(calls);
    socket.close();
  });

  it("stops reading for a followed job the job list no longer holds after two reads", async () => {
    // The job list holds the newest hundred jobs only; this capture's job is never among them.
    const list = vi.fn(async () => jobsOf([{ id: randomUUID() }]));
    const { status, gateway } = await startGateway({ list }, { jobPollIntervalMs: 20 });
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const session = await createSession(status.baseUrl!, pairing);
    const socket = await openSocket(session.eventUrl);
    const events: unknown[] = [];
    socket.on("message", (data) => events.push(JSON.parse(data.toString())));
    await post(status.baseUrl!, session.sessionToken, "/v1/capture/web-page", {
      requestId: randomUUID(),
      url: "https://example.com/article",
      title: "Article",
      capturedAt: new Date().toISOString(),
      textContent: "Body",
      metadata: {}
    });
    await waitFor(() => list.mock.calls.length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(list).toHaveBeenCalledTimes(2);
    expect(events).toEqual([]);
    socket.close();
  });

  it("delivers a followed job's events after a WebSocket reconnect", async () => {
    const { status, gateway } = await startGateway();
    const pairing = await gateway.createPairing({
      clientType: "chrome-extension",
      displayName: "Chrome"
    });
    const handshake = await createSession(status.baseUrl!, pairing);
    await post(status.baseUrl!, handshake.sessionToken, "/v1/capture/web-page", {
      requestId: randomUUID(),
      url: "https://example.com/article",
      title: "Article",
      capturedAt: new Date().toISOString(),
      textContent: "Body",
      metadata: {}
    });
    const first = await openSocket(handshake.eventUrl);
    first.close();
    await new Promise<void>((resolve) => first.once("close", () => resolve()));
    const second = await openSocket(handshake.eventUrl);
    const message = new Promise<string>((resolve) =>
      second.once("message", (data) => resolve(data.toString()))
    );
    gateway.publish({
      eventId: randomUUID(),
      type: "job-progress",
      jobId: randomUUID(),
      status: "running",
      progress: 0.1,
      emittedAt: new Date().toISOString()
    });
    gateway.publish({
      eventId: randomUUID(),
      type: "job-progress",
      jobId: result.jobId!,
      status: "running",
      progress: 0.5,
      emittedAt: new Date().toISOString()
    });
    expect(JSON.parse(await message)).toMatchObject({ jobId: result.jobId, progress: 0.5 });
    second.close();
  });

  it("maps a stored job error to a fixed code", () => {
    expect(jobErrorCode({ status: "running", error: "anything" })).toBeUndefined();
    expect(jobErrorCode({ status: "canceled", error: null })).toBe("canceled");
    expect(jobErrorCode({ status: "failed", error: "worker_crashed" })).toBe("interrupted");
    expect(jobErrorCode({ status: "failed", error: "errors.conversion.emptyResult" })).toBe(
      "conversion_failed"
    );
    expect(jobErrorCode({ status: "failed", error: "organization.errors.model" })).toBe(
      "model_unavailable"
    );
    expect(jobErrorCode({ status: "failed", error: "/private/path" })).toBe("processing_failed");
  });
});

async function startGateway(
  overrides: Partial<{
    captureWebPage: IntegrationGatewayOptions["ingestionService"]["captureWebPage"];
    captureWebPagePicture: IntegrationGatewayOptions["ingestionService"]["captureWebPagePicture"];
    captureSelection: IntegrationGatewayOptions["ingestionService"]["captureSelection"];
    list: IntegrationGatewayOptions["jobSupervisor"]["list"];
    logger: IntegrationGatewayOptions["logger"];
  }> = {},
  config: Partial<GatewayConfig> = {},
  store = createMemoryStore(),
  preferredPort = 0
) {
  const gateway = new IntegrationGateway({
    getPool: () => null,
    preferredPort,
    clientStore: store,
    config: { ...networkConfig.gateway, ...config },
    ingestionService: {
      captureWebPage: overrides.captureWebPage ?? (async () => result),
      captureWebPagePicture: overrides.captureWebPagePicture ?? (() => ({ held: true })),
      captureSelection: overrides.captureSelection ?? (async () => result),
      captureYouTube: async () => result,
      importObsidianNote: async () => result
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
    jobSupervisor: { list: overrides.list ?? (async () => []) },
    ...(overrides.logger ? { logger: overrides.logger } : {})
  });
  gateways.push(gateway);
  const status = await gateway.start();
  return { gateway, status, store };
}

async function createSession(
  baseUrl: string,
  pairing: { clientId: string; token: string },
  kind: "chrome-extension" | "obsidian-plugin" = "chrome-extension"
): Promise<IntegrationHandshakeResponse> {
  const response = await fetch(`${baseUrl}/v1/handshake`, {
    method: "POST",
    headers: { authorization: `Bearer ${pairing.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      contractVersion: integrationContractVersion,
      clientId: pairing.clientId,
      client: { kind, name: kind, contractVersion: integrationContractVersion },
      capabilities: kind === "chrome-extension" ? chromeCapabilities : ["watch-obsidian-files"]
    })
  });
  expect(response.status).toBe(200);
  return (await response.json()) as IntegrationHandshakeResponse;
}

function post(baseUrl: string, sessionToken: string, path: string, body: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${sessionToken}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

/** A request with exactly these headers (fetch would set Host and refuse to send some). */
function raw(
  port: number,
  input: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body?: string | undefined;
  }
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { host: "127.0.0.1", port, method: input.method, path: input.path, headers: input.headers },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8")
          })
        );
      }
    );
    request.on("error", reject);
    request.end(input.body);
  });
}

/** The HTTP status a refused upgrade answers with. */
function upgradeStatus(
  url: string,
  options: { origin?: string; headers?: Record<string, string> } = {}
): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, options);
    socket.once("unexpected-response", (_request, response) => {
      resolve(response.statusCode ?? 0);
      socket.terminate();
    });
    socket.once("open", () => {
      socket.close();
      reject(new Error("upgrade_accepted"));
    });
    socket.once("error", () => undefined);
  });
}

function openSocket(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error("wait_timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** A port another server holds for the test's duration. */
async function occupyFreePort(): Promise<number> {
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no_port");
  return address.port;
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
