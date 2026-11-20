import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ipcChannels } from "../../../shared/ipc.js";
import type { AiService } from "../ai-service.js";
import { UsageError as FirstRunUsageError } from "../firstrun-e2e/config.js";
import {
  UsageError,
  codexCapabilities,
  codexWriterFromFlags,
  harnessRefreshToken,
  saveCodexProvider
} from "./codex-writer.js";
import { UsageError as TopicsUsageError, parseE2eArgs } from "./config.js";
import type { E2eConfig } from "./config.js";
import { sharedElectronStub } from "./electron-stub.js";
import { runTopicsE2e } from "./run.js";

// The services import Electron for its secure storage and dialogs; the harness runs without it.
vi.mock("electron", async () => {
  const { sharedElectronStub: stub } = await import("./electron-stub.js");
  return { ...stub().module, default: stub().module };
});

const minutes = (n: number) => n * 60_000;
// Made-up values: no real credential is ever read by a test.
const access = "FAKE-ACCESS-TOKEN-ey0000";
const refresh = "FAKE-REFRESH-TOKEN-rt0000";

describe("the Codex writer both end-to-end harnesses record with", () => {
  it("is one route for both command lines: one usage error class, one flag rule", () => {
    expect(TopicsUsageError).toBe(UsageError);
    expect(FirstRunUsageError).toBe(UsageError);
    expect(
      codexWriterFromFlags(
        { credentialFile: "/home/me/c.json", baseUrl: "http://127.0.0.1:9/x" },
        "/repo"
      )
    ).toEqual({
      kind: "codex",
      modelId: "gpt-5.6-luna",
      baseUrl: "http://127.0.0.1:9/x",
      credentialFile: "/home/me/c.json"
    });
    expect(() => codexWriterFromFlags({}, "/repo")).toThrow(/needs --codex-credential-file/);
    expect(() => codexWriterFromFlags({ credentialFile: "/repo/c.json" }, "/repo")).toThrow(
      /outside the repository/
    );
  });

  it("signs the scratch profile in where the browser step leaves the credential, then saves the provider without it", async () => {
    const service = { pendingOpenAiCodexCredential: null } as unknown as AiService;
    const calls: Array<{ channel: string; payload: unknown }> = [];
    const credential = { access, refresh: harnessRefreshToken, expires: 1, accountId: "acct" };
    const provider = await saveCodexProvider({
      ipc: {
        invoke: async <T>(channel: string, payload?: unknown) => {
          // The pending sign-in is in place when the save runs.
          expect(service["pendingOpenAiCodexCredential"]).toBe(credential);
          calls.push({ channel, payload });
          return { id: "p1" } as T;
        }
      },
      service,
      writer: { kind: "codex", modelId: "gpt-5.6-luna", credentialFile: "/home/me/c.json" },
      credential
    });
    expect(provider).toEqual({ id: "p1" });
    expect(calls).toEqual([
      {
        channel: ipcChannels.aiProvidersSave,
        payload: {
          provider: "openai-codex",
          displayName: "ChatGPT / Codex",
          modelId: "gpt-5.6-luna",
          capabilities: codexCapabilities
        }
      }
    ]);
    expect(JSON.stringify(calls)).not.toContain(access);
    expect(JSON.stringify(calls)).not.toContain("/home/me/c.json");
  });
});

/**
 * The record of `topics:e2e` on the Hybrid route reads its credential file before it creates a
 * workspace or a database, and refuses a token that would expire during the run, without printing it.
 */
describe("the Codex record of the topics end-to-end test", () => {
  let root = "";
  let home = "";

  const recording = (credentialFile: string): E2eConfig => {
    const parsed = parseE2eArgs(
      [
        "--workspace-root",
        root,
        "--mode",
        "record",
        "--writer-provider",
        "openai-codex",
        "--codex-credential-file",
        credentialFile,
        "--max-tokens",
        "1000",
        "--embedding-gguf",
        join(root, "embedding.gguf"),
        "--cassette-dir",
        join(root, ".cache", "cassette"),
        "--work-dir",
        join(root, "scratch")
      ],
      { repositoryRoot: root }
    );
    if (parsed === "help") throw new Error("help");
    return parsed;
  };
  const refusal = async (config: E2eConfig): Promise<Error> => {
    try {
      await runTopicsE2e(config, {
        electron: sharedElectronStub(),
        env: {},
        waitForLocalModelSlot: async () => undefined
      });
    } catch (error) {
      return error as Error;
    }
    throw new Error("expected the record to be refused");
  };
  const credentialFile = async (expiresInMinutes: number | null, extra = {}) => {
    const file = join(home, `codex-${Math.random().toString(36).slice(2)}.json`);
    await writeFile(
      file,
      JSON.stringify({
        access,
        refresh,
        accountId: "acct-fake",
        ...(expiresInMinutes === null ? {} : { expires: Date.now() + minutes(expiresInMinutes) }),
        ...extra
      })
    );
    return file;
  };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "memora-e2e-codex-repo-"));
    home = await mkdtemp(join(tmpdir(), "memora-e2e-codex-home-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });

  it("refuses an expired token, or one that would expire during the run, before it creates anything", async () => {
    for (const [expires, message] of [
      [-5, /has expired/],
      [10, /expires in (9|10) minutes.*never refreshes/s]
    ] as const) {
      const error = await refusal(recording(await credentialFile(expires)));
      expect(error).toBeInstanceOf(UsageError);
      expect(error.message).toMatch(message);
      expect(error.message).not.toContain(access);
      expect(error.message).not.toContain(refresh);
    }
    expect(existsSync(join(root, "scratch"))).toBe(false);
    expect(existsSync(join(root, ".cache"))).toBe(false);
  });

  it("refuses a missing or malformed credential file without printing what it holds", async () => {
    const missing = await refusal(recording(join(home, "absent.json")));
    expect(missing).toBeInstanceOf(UsageError);
    expect(missing.message).toMatch(/could not be read/);
    const malformed = await refusal(recording(await credentialFile(null)));
    expect(malformed.message).toMatch(/is not a Codex credential/);
    expect(malformed.message).not.toContain(access);
    expect(await readdir(root)).toEqual([]);
  });
});
