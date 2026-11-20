import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ipcChannels } from "../../../shared/ipc.js";
import type { AiService } from "../ai-service.js";
import { UsageError as FirstRunUsageError } from "../firstrun-e2e/config.js";
import {
  UsageError,
  codexCapabilities,
  codexCredentialPath,
  codexWriterFromFlags,
  credentialLiterals,
  harnessRefreshToken,
  readCodexCredential,
  redactError,
  redactText,
  redactValue,
  redactedMark,
  redactingLogger,
  saveCodexProvider
} from "./codex-writer.js";
import {
  UsageError as TopicsUsageError,
  parseE2eArgs,
  topicsCodexMinimumRemainingMs
} from "./config.js";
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
  const credentialFile = async (
    expiresInMinutes: number | null,
    file = join(home, `codex-${Math.random().toString(36).slice(2)}.json`)
  ) => {
    await writeFile(
      file,
      JSON.stringify({
        access,
        refresh,
        accountId: "acct-fake",
        ...(expiresInMinutes === null ? {} : { expires: Date.now() + minutes(expiresInMinutes) })
      }),
      { mode: 0o600 }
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

  it("wants the token to outlive the light lane's budget plus 120 minutes of heavy work", async () => {
    expect(topicsCodexMinimumRemainingMs(minutes(45))).toBe(minutes(165));
    // The default lane budget (15 minutes): 135 minutes.
    const short = await refusal(recording(await credentialFile(100)));
    expect(short.message).toMatch(/expires in (99|100) minutes.*at least 135/s);
    const config = { ...recording(await credentialFile(150)), laneTimeoutMs: minutes(45) };
    expect((await refusal(config)).message).toMatch(/expires in (149|150) minutes.*at least 165/s);
  });

  it("reads the credential again after the wait for the local-model slot, which has no bound", async () => {
    // A one-file golden library, so the record gets as far as the wait.
    const text = "A made-up source for the credential check.\n";
    const sources = join(root, ".cache", "golden", "sources");
    await mkdir(sources, { recursive: true });
    await writeFile(join(sources, "made-up-note.txt"), text);
    const manifest = join(root, "manifest.json");
    await writeFile(
      manifest,
      JSON.stringify({
        format: "memora-golden-manifest",
        version: 1,
        name: "test",
        description: "test",
        capturedAt: "2026-11-20T00:00:00.000Z",
        sources: [
          {
            key: "made-up-note",
            kind: "document",
            import: "file",
            title: "Made-up note",
            language: "en",
            license: "CC0-1.0",
            attribution: "test",
            format: "text",
            url: "https://example.org/made-up-note.txt",
            sha256: createHash("sha256").update(text).digest("hex"),
            bytes: Buffer.byteLength(text),
            descriptor: {
              type: "StandaloneArticle",
              creators: [{ name: "Test", role: "author" }],
              publicationDate: "2026"
            }
          }
        ]
      })
    );
    const file = await credentialFile(300);
    let waited = false;
    const config = {
      ...recording(file),
      manifestPath: manifest,
      sourceKey: "made-up-note"
    };
    const error = await runTopicsE2e(config, {
      electron: sharedElectronStub(),
      env: {},
      // While the record waits, the token gets close to its end (a file written long before).
      waitForLocalModelSlot: async () => {
        waited = true;
        await credentialFile(30, file);
      }
    }).then(
      () => null,
      (reason: unknown) => reason as Error
    );
    expect(waited).toBe(true);
    expect(error).toBeInstanceOf(UsageError);
    expect(error!.message).toMatch(/expires in (29|30) minutes/);
    expect(existsSync(join(root, "scratch"))).toBe(false);
  });

  it("refuses a missing or malformed credential file without printing what it holds", async () => {
    const missing = await refusal(recording(join(home, "absent.json")));
    expect(missing).toBeInstanceOf(UsageError);
    expect(missing.message).toMatch(/does not exist or cannot be reached/);
    const malformed = await refusal(recording(await credentialFile(null)));
    expect(malformed.message).toMatch(/is not a Codex credential/);
    expect(malformed.message).not.toContain(access);
    expect(await readdir(root)).toEqual([]);
  });
});

/**
 * The credential file of a record (both harnesses), checked as the journeys harness checks its own
 * (`e2e/support/record.ts`): an absolute path whose real path is outside the checkout (its `.cache`
 * excepted), a regular file of this user that no one else may read or write. Temp files, made-up content.
 */
describe("the checks of a record's credential file", () => {
  let base = "";
  let root = "";
  let home = "";
  const content = JSON.stringify({
    access,
    refresh,
    expires: Date.now() + minutes(600),
    accountId: "acct-fake"
  });
  const file = async (path: string, mode = 0o600) => {
    await writeFile(path, content, { mode });
    await chmod(path, mode);
    return path;
  };
  const read = (path: string, options: { uid?: number | null } = {}) =>
    readCodexCredential({ credentialFile: path }, Date.now(), { root, ...options });
  const refusedWith = async (path: string, options: { uid?: number | null } = {}) => {
    const error = await read(path, options).then(
      () => null,
      (reason: unknown) => reason as Error
    );
    expect(error).toBeInstanceOf(UsageError);
    expect(error!.message).toContain(path);
    expect(error!.message).not.toContain(access);
    expect(error!.message).not.toContain(refresh);
    return error!.message;
  };

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), "memora-codex-file-")));
    root = join(base, "repo");
    home = join(base, "home");
    await mkdir(join(root, ".cache"), { recursive: true });
    await mkdir(home);
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("reads a private file of this user outside the checkout, or inside its .cache", async () => {
    await expect(read(await file(join(home, "c.json")))).resolves.toMatchObject({
      access,
      refresh: harnessRefreshToken,
      accountId: "acct-fake"
    });
    await expect(read(await file(join(root, ".cache", "c.json")))).resolves.toMatchObject({
      accountId: "acct-fake"
    });
  });

  it("refuses a relative path, at the flags and at the read", async () => {
    expect(() => codexCredentialPath("c.json", root)).toThrow(/must be an absolute path/);
    expect(await refusedWith("c.json")).toMatch(/not an absolute path/);
  });

  it("refuses a file that does not exist or is not a regular file", async () => {
    expect(await refusedWith(join(home, "absent.json"))).toMatch(/does not exist/);
    await mkdir(join(home, "folder.json"));
    expect(await refusedWith(join(home, "folder.json"))).toMatch(/not a regular file/);
  });

  it("refuses a file others may read or write: chmod 600", async () => {
    for (const mode of [0o644, 0o640, 0o620, 0o604])
      expect(await refusedWith(await file(join(home, `c-${mode.toString(8)}.json`), mode))).toMatch(
        /readable or writable by others: chmod 600/
      );
  });

  it("refuses a file another user owns", async () => {
    const path = await file(join(home, "c.json"));
    expect(await refusedWith(path, { uid: (process.getuid?.() ?? 0) + 1 })).toMatch(
      /not owned by this user/
    );
  });

  it("judges the real path: a link outside that leads into the checkout is refused", async () => {
    const inside = await file(join(root, "c.json"));
    expect(() => codexCredentialPath(inside, root)).toThrow(/must be outside the repository/);
    expect(await refusedWith(inside)).toMatch(/must be outside the repository/);
    await symlink(inside, join(home, "link.json"));
    expect(() => codexCredentialPath(join(home, "link.json"), root)).not.toThrow();
    expect(await refusedWith(join(home, "link.json"))).toMatch(/inside the repository/);
  });

  it("counts a repository-root file whose name starts with two dots as inside", async () => {
    const path = await file(join(root, "..cred.json"));
    expect(() => codexCredentialPath(path, root)).toThrow(/must be outside the repository/);
    expect(await refusedWith(path)).toMatch(/must be outside the repository/);
    // A sibling folder whose name only starts like the checkout's is outside it.
    expect(() => codexCredentialPath(join(`${root}-other`, "c.json"), root)).not.toThrow();
  });

  it.runIf(process.platform === "darwin")("ignores case on macOS, whose file system does", () => {
    const shouted = join(root, "c.json").toUpperCase();
    expect(() => codexCredentialPath(shouted, root)).toThrow(/must be outside the repository/);
    expect(codexCredentialPath(join(root.toUpperCase(), ".CACHE", "c.json"), root)).toBe(
      join(root.toUpperCase(), ".CACHE", "c.json")
    );
  });
});

describe("what the harness prints carries no credential value", () => {
  // Made-up values shaped like the real ones.
  const credential = {
    access: "eyJmYWtlIjoidG9rZW4ifQ.made-up-signature",
    refresh: harnessRefreshToken,
    expires: 1,
    accountId: "00000000-made-up-account"
  };
  const literals = credentialLiterals(credential);

  it("names the access token and the account, never the harness's refresh placeholder", () => {
    expect(literals).toEqual([credential.access, credential.accountId]);
    expect(credentialLiterals(null)).toEqual([]);
  });

  it("redacts text, nested values and errors, and keeps the rest", () => {
    expect(redactText(`Bearer ${credential.access} for ${credential.accountId}`, literals)).toBe(
      `Bearer ${redactedMark} for ${redactedMark}`
    );
    const when = new Date(0);
    const value = redactValue(
      { a: [credential.access, 3, { b: `x${credential.accountId}` }], when, n: null },
      literals
    );
    expect(value).toEqual({ a: [redactedMark, 3, { b: `x${redactedMark}` }], when, n: null });
    const error = redactValue(new Error(`failed with ${credential.access}`), literals);
    expect(error.message).toBe(`failed with ${redactedMark}`);
    expect(error.stack).not.toContain(credential.access);
    const thrown = new UsageError(`token ${credential.access}`);
    expect(redactError(thrown, literals)).toBe(thrown);
    expect(thrown.message).toBe(`token ${redactedMark}`);
    expect(redactValue("nothing to hide", [])).toBe("nothing to hide");
  });

  it("logs warnings and errors redacted, reading literals filled in later", () => {
    const later: string[] = [];
    const logger = redactingLogger(later);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      later.push(...literals);
      logger.warn("refused", { token: credential.access });
      logger.error(new Error(`account ${credential.accountId}`));
      logger.info(credential.access);
      const printed = JSON.stringify([
        warn.mock.calls,
        error.mock.calls.map((call) => String(call[0]))
      ]);
      expect(printed).not.toContain(credential.access);
      expect(printed).not.toContain(credential.accountId);
      expect(printed).toContain(redactedMark);
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });
});
