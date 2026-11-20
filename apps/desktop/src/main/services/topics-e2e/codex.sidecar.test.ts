import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { resolvePostgresSidecarPaths } from "@app/db";
import {
  TopicClusteringRequestSchema,
  checkTopicClusteringResult,
  topicTreeConfigWith
} from "@app/domain/topic-tree";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { clusterTopics } from "../../workers/topic-clustering.worker.js";
import {
  codexWireBasePath,
  codexWireKind,
  devCodexCredential,
  devFakeCodexModelId
} from "../dev/fake-codex-provider.js";
import { FakeProviderServer, fixedLatency, jsonBody } from "../dev/fake-remote-core.js";
import type { FakeProviderKind } from "../dev/fake-remote-core.js";
import { MemoryEventSink } from "../dev/soak-records.js";
import type { ClusterTopics } from "../topic-tree/topic-build.js";
import type { CodexWriter } from "./codex-writer.js";
import { parseE2eArgs } from "./config.js";
import type { E2eConfig } from "./config.js";
import { sharedElectronStub } from "./electron-stub.js";
import { runTopicsE2e } from "./run.js";
import type { PassResult } from "./run.js";
import { syntheticNaming } from "./synthetic.js";

// The services import Electron for its secure storage and dialogs; the harness runs without it.
vi.mock("electron", async () => {
  const { sharedElectronStub: stub } = await import("./electron-stub.js");
  return { ...stub().module, default: stub().module };
});

/**
 * The Hybrid record of `topics:e2e` (F5), end to end on the synthetic library with the real Codex
 * adapter: the writer signs in from a credential file (made-up values, the refresh token dropped) and
 * reaches a Codex-wire fake on loopback, which names the topics as the self-test's stand-in does. The
 * record writes the cassette and its route; the replay then signs in with a placeholder and is served
 * every call from the cassette, 0 misses, without reaching the fake. No token of the file reaches the
 * route, the cassette, the reports or the log.
 */
const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../..");
const sidecarPaths = resolvePostgresSidecarPaths({ cwd: workspaceRoot, env: process.env });
const sidecarAvailable = existsSync(join(sidecarPaths.binDir, "postgres"));

const clusterInProcess: ClusterTopics = async (request) => {
  const parsed = TopicClusteringRequestSchema.parse(request);
  const result = clusterTopics(parsed);
  checkTopicClusteringResult(result, parsed);
  return result;
};

/** The text of a Responses request: its messages' parts, joined. */
function promptOf(body: Record<string, unknown> | null): string {
  const input = body?.input;
  if (!Array.isArray(input)) return "";
  return input
    .flatMap((message) => {
      const content = (message as { content?: unknown })?.content;
      return Array.isArray(content)
        ? content.map((part) =>
            typeof (part as { text?: unknown })?.text === "string"
              ? (part as { text: string }).text
              : ""
          )
        : [];
    })
    .join("\n");
}

/** The Codex-wire fake, answering a naming prompt as the synthetic stand-in does and `{}` otherwise. */
function namingCodexKind(): FakeProviderKind {
  const base = codexWireKind({ seed: 20261120, latency: fixedLatency(2) });
  return {
    ...base,
    reply(request, context) {
      if (request.method === "POST" && request.path.endsWith("/responses"))
        return base.replyWithText(
          request,
          context,
          syntheticNaming(promptOf(jsonBody(request)), "pt", "pt-BR") ?? "{}"
        );
      return base.reply(request, context);
    }
  };
}

async function filesUnder(directory: string): Promise<string[]> {
  if (!existsSync(directory)) return [];
  const names = await readdir(directory, { recursive: true });
  const files: string[] = [];
  for (const name of names) {
    const path = join(directory, name);
    if ((await stat(path)).isFile()) files.push(path);
  }
  return files;
}

describe.skipIf(!sidecarAvailable)(
  "the Hybrid record of the topics end-to-end test against a Codex-wire fake",
  () => {
    let workDir = "";
    let credentialFile = "";
    let server: FakeProviderServer;
    let writer: CodexWriter;
    let config: E2eConfig;
    let record: PassResult;
    let replay: PassResult;
    let servedByRecord = 0;
    let servedByReplay = 0;
    const refreshToken = "FAKE-REFRESH-TOKEN-NEVER-STORED";
    const events: Array<{ event: string; data: Record<string, unknown> | undefined }> = [];

    const deps = () => ({
      electron: sharedElectronStub(),
      env: {},
      log: (event: string, data?: Record<string, unknown>) => void events.push({ event, data }),
      pollIntervalMs: 20,
      quietPolls: 5,
      clusterTopics: clusterInProcess,
      newTreeConfig: () => topicTreeConfigWith({ jobs: { debounceMs: 0, debounceCapMs: 0 } }),
      waitForLocalModelSlot: async () => undefined,
      syntheticCodexWriter: writer
    });

    beforeAll(async () => {
      workDir = await mkdtemp(join(tmpdir(), "memora-topics-e2e-codex-"));
      server = new FakeProviderServer({ kind: namingCodexKind(), sink: new MemoryEventSink() });
      await server.start();
      // The file a person writes for a recording; the real refresh token is in it and must not travel.
      await mkdir(join(workDir, "home"), { recursive: true });
      credentialFile = join(workDir, "home", "codex-credential.json");
      await writeFile(
        credentialFile,
        JSON.stringify({
          access: devCodexCredential.access,
          refresh: refreshToken,
          // Past the record's floor: the lane budget (2 minutes) plus 120.
          expires: Date.now() + 240 * 60_000,
          accountId: devCodexCredential.accountId
        }),
        { mode: 0o600 }
      );
      writer = {
        kind: "codex",
        modelId: devFakeCodexModelId,
        baseUrl: `${server.origin}${codexWireBasePath}`,
        credentialFile
      };
      const parsed = parseE2eArgs(
        [
          "--synthetic",
          "--cassette-dir",
          join(workDir, "cassette"),
          "--work-dir",
          join(workDir, "scratch"),
          "--lane-timeout",
          "2"
        ],
        { repositoryRoot: workspaceRoot }
      );
      if (parsed === "help") throw new Error("help");
      config = parsed;
      record = (
        await runTopicsE2e(
          { ...config, mode: "record", reportDir: join(workDir, "report", "record") },
          deps()
        )
      )[0]!;
      servedByRecord = server.served;
      replay = (
        await runTopicsE2e(
          { ...config, mode: "replay", reportDir: join(workDir, "report", "replay") },
          deps()
        )
      )[0]!;
      servedByReplay = server.served - servedByRecord;
    }, 300_000);

    afterAll(async () => {
      await server?.stop();
      await rm(workDir, { recursive: true, force: true });
    });

    it("records through the Codex adapter and replays with 0 misses, every E6 check passing", () => {
      for (const pass of [record, replay]) {
        expect(
          pass.report.checks.filter((check) => !check.passed),
          pass.markdown
        ).toEqual([]);
        expect(pass.report.passed).toBe(true);
      }
      expect(servedByRecord).toBeGreaterThan(0);
      expect(record.report.reported.cassette.recorded).toBeGreaterThan(0);
      expect(replay.report.reported.cassette).toMatchObject({
        mode: "replay",
        recorded: 0,
        misses: 0,
        served: record.report.reported.cassette.recorded
      });
      expect(record.store.topics.length).toBeGreaterThanOrEqual(2);
      expect(replay.store.topics.length).toBe(record.store.topics.length);
    });

    it("signs the replay in with a placeholder: it never reaches the provider", () => {
      expect(servedByReplay).toBe(0);
      expect(new Set(replay.store.aiCalls.map((call) => call.adapter))).toEqual(
        new Set(["cassette-replay"])
      );
      expect(events.some((entry) => entry.event === "record_retry")).toBe(false);
    });

    it("keeps the Codex route next to the cassette without a credential or a path", async () => {
      const text = await readFile(join(workDir, "cassette", "e2e-route.json"), "utf8");
      expect(JSON.parse(text)).toMatchObject({
        format: "memora-topics-e2e-route",
        source: "synthetic",
        writer: { kind: "codex", modelId: devFakeCodexModelId, baseUrl: writer.baseUrl }
      });
      expect((JSON.parse(text) as { writer: object }).writer).not.toHaveProperty("credentialFile");
      expect(text).not.toContain(credentialFile);
      expect(text).not.toContain(workDir);
    });

    it("leaves no token of the credential file in the cassette, the reports or the log", async () => {
      const files = [
        ...(await filesUnder(join(workDir, "cassette"))),
        ...(await filesUnder(join(workDir, "report")))
      ];
      expect(files.length).toBeGreaterThan(4);
      const secrets = [devCodexCredential.access, refreshToken, devCodexCredential.accountId];
      for (const file of files) {
        const content = await readFile(file, "utf8");
        for (const secret of secrets) expect(content, file).not.toContain(secret);
        expect(content, file).not.toContain(credentialFile);
      }
      const log = JSON.stringify(events);
      for (const secret of secrets) expect(log).not.toContain(secret);
      expect(log).not.toContain(credentialFile);
    });
  }
);
