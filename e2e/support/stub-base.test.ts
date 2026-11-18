import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { BaseJRecord } from "./base-record.js";
import { devCodexCredential } from "./codex-sign-in.js";
import { journeysRun, type JourneysRun } from "./profile.js";
import {
  assertStubTarget,
  makeStubBase,
  stubBaseDir,
  stubWriterKnob,
  stubWriterScript
} from "./stub-base.js";

interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}
const oneShot = createRequire(import.meta.url)(stubWriterScript) as {
  replaceSingleSecret(content: string, encrypted: string): string;
  stubWriterDirectory(
    dir: string,
    safeStorage: SafeStorageLike,
    stub: string | undefined
  ): { stubbed: boolean; message: string };
  stubKnob: string;
};

// Made-up values only: the "real" credential below is a dummy standing for one.
const recordedSecret = "made-up-recorded-credential-0123456789";
const reference = "ai:00000000-0000-4000-8000-00000000abcd";
const fakeStorage = (overrides: Partial<SafeStorageLike> = {}): SafeStorageLike => ({
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(`enc:${plain.split("").reverse().join("")}`),
  decryptString: (encrypted) => encrypted.toString().slice(4).split("").reverse().join(""),
  ...overrides
});
const stub = JSON.stringify(devCodexCredential);
const secretsFile = (secrets: Record<string, string>) =>
  `${JSON.stringify({ version: 1, secrets }, null, 2)}\n`;

let repo: string;
let counter = 0;

beforeAll(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), "journeys-stub-base-")));
});

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

/** A record run's closed base and empty twin, each holding the one recorded credential. */
async function recordRun(
  options: { entries?: Record<string, string>; record?: Partial<BaseJRecord> } = {}
): Promise<JourneysRun> {
  counter += 1;
  const run = journeysRun(
    { MEMORA_JOURNEYS_RUN: `20261119T0100${String(counter).padStart(2, "0")}Z-rec` },
    repo
  );
  const encrypted = fakeStorage().encryptString(recordedSecret).toString("base64");
  for (const name of ["base", "base-empty"]) {
    const dir = join(run.profilesDir, name);
    await mkdir(join(dir, "credentials"), { recursive: true });
    await mkdir(join(dir, "database"), { recursive: true });
    await writeFile(join(dir, "database", "marker.txt"), name);
    await writeFile(
      join(dir, "credentials", "ai-secrets.json"),
      secretsFile(options.entries ?? { [reference]: encrypted }),
      { mode: 0o600 }
    );
  }
  const record: BaseJRecord = {
    run: run.id,
    builtAt: "2026-11-19T02:00:00.000Z",
    from: null,
    writer: { providerConfigId: "00000000-0000-4000-8000-000000000001", modelId: "made-up-model" },
    classTests: [],
    ranker: "ready",
    counts: { sources: 1, notes: 85, topics: 20, relations: 138 },
    misses: { total: 0, byTask: {} },
    cassette: "journeys-f5",
    recording: true,
    ...options.record
  };
  await writeFile(join(run.scratchDir, "base-j.json"), JSON.stringify(record));
  return run;
}

const inProcessOneShot = (dir: string) => {
  oneShot.stubWriterDirectory(dir, fakeStorage(), stub);
  return Promise.resolve();
};

describe("the stub writer one-shot", () => {
  it("replaces the single entry, keeping its reference, and never quotes the file", () => {
    const next = JSON.parse(
      oneShot.replaceSingleSecret(secretsFile({ [reference]: "old" }), "new")
    ) as { version: number; secrets: Record<string, string> };
    expect(next).toEqual({ version: 1, secrets: { [reference]: "new" } });
    expect(() => oneShot.replaceSingleSecret(`{"secret":"${recordedSecret}"`, "x")).toThrow(
      "credentials/ai-secrets.json is not valid JSON"
    );
    for (const bad of [
      secretsFile({}),
      secretsFile({ [reference]: recordedSecret, "ai:other": recordedSecret })
    ])
      expect(() => oneShot.replaceSingleSecret(bad, "x")).toThrow(/entries, not the writer's one/);
    expect(() =>
      oneShot.replaceSingleSecret(JSON.stringify({ version: 2, secrets: {} }), "x")
    ).toThrow("credentials/ai-secrets.json is not the product's credential file");
    try {
      oneShot.replaceSingleSecret(secretsFile({ a: recordedSecret, b: recordedSecret }), "x");
    } catch (error) {
      expect(String(error)).not.toContain(recordedSecret);
    }
  });

  it("reads the stub from the knob the harness sets", () => {
    expect(oneShot.stubKnob).toBe(stubWriterKnob);
  });

  it("refuses without safeStorage or without a stub, and writes nothing", async () => {
    const run = await recordRun();
    const dir = join(run.profilesDir, "base");
    const before = await readFile(join(dir, "credentials", "ai-secrets.json"), "utf8");
    expect(() =>
      oneShot.stubWriterDirectory(dir, fakeStorage({ isEncryptionAvailable: () => false }), stub)
    ).toThrow(/safeStorage is not available/);
    expect(() => oneShot.stubWriterDirectory(dir, fakeStorage(), undefined)).toThrow(
      /no stub credential/
    );
    expect(await readFile(join(dir, "credentials", "ai-secrets.json"), "utf8")).toBe(before);
  });
});

describe("the stub base of a record run", () => {
  it("clones the base and its twin under <run>/stub, each with the DEV stub as its one credential", async () => {
    const run = await recordRun();
    const made = await makeStubBase(run, {
      cassette: "journeys-f5",
      runOneShot: inProcessOneShot,
      now: () => new Date("2026-11-19T06:00:00.000Z")
    });
    expect(made.base).toBe(join(stubBaseDir(run), "profiles", "base"));
    for (const name of ["base", "base-empty"]) {
      const dir = join(stubBaseDir(run), "profiles", name);
      expect(await readFile(join(dir, "database", "marker.txt"), "utf8")).toBe(name);
      const path = join(dir, "credentials", "ai-secrets.json");
      const text = await readFile(path, "utf8");
      const file = JSON.parse(text) as { version: number; secrets: Record<string, string> };
      expect(Object.keys(file.secrets)).toEqual([reference]);
      expect(fakeStorage().decryptString(Buffer.from(file.secrets[reference]!, "base64"))).toBe(
        stub
      );
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      // The record run's own profile keeps its credential: the clone is a copy.
      const own = JSON.parse(
        await readFile(join(run.profilesDir, name, "credentials", "ai-secrets.json"), "utf8")
      ) as { secrets: Record<string, string> };
      expect(fakeStorage().decryptString(Buffer.from(own.secrets[reference]!, "base64"))).toBe(
        recordedSecret
      );
    }
    const record = JSON.parse(await readFile(made.record, "utf8")) as BaseJRecord;
    expect(made.record).toBe(join(stubBaseDir(run), "base-j.json"));
    expect(record.recording).toBeUndefined();
    expect(record.cassette).toBe("journeys-f5");
    expect(record.madeFromRecord).toEqual({ run: run.id, madeAt: "2026-11-19T06:00:00.000Z" });
    expect(record.writer.providerConfigId).toBe("00000000-0000-4000-8000-000000000001");
    await expect(
      makeStubBase(run, { cassette: "journeys-f5", runOneShot: inProcessOneShot })
    ).rejects.toThrow(/it exists/);
  });

  it("is made only from a record run's base", async () => {
    const run = await recordRun();
    await writeFile(
      join(run.scratchDir, "base-j.json"),
      JSON.stringify({ run: run.id, cassette: "journeys-f5" })
    );
    await expect(
      makeStubBase(run, { cassette: "journeys-f5", runOneShot: inProcessOneShot })
    ).rejects.toThrow(/is not a record run's/);
    expect(existsSync(stubBaseDir(run))).toBe(false);
  });

  it("writes no record when a credential cannot be replaced", async () => {
    const encrypted = fakeStorage().encryptString(recordedSecret).toString("base64");
    const run = await recordRun({ entries: { [reference]: encrypted, "ai:other": encrypted } });
    await expect(
      makeStubBase(run, { cassette: "journeys-f5", runOneShot: inProcessOneShot })
    ).rejects.toThrow(/entries, not the writer's one/);
    expect(existsSync(join(stubBaseDir(run), "base-j.json"))).toBe(false);
  });

  it("swaps only folders directly inside <run>/stub/profiles", async () => {
    const run = await recordRun();
    await mkdir(join(stubBaseDir(run), "profiles", "base", "deeper"), { recursive: true });
    await expect(assertStubTarget(run, join(stubBaseDir(run), "profiles", "base"))).resolves.toBe(
      join(stubBaseDir(run), "profiles", "base")
    );
    for (const dir of [
      join(run.profilesDir, "base"),
      join(stubBaseDir(run), "profiles", "base", "deeper"),
      join(stubBaseDir(run), "profiles"),
      "relative/stub/profiles/base"
    ])
      await expect(assertStubTarget(run, dir)).rejects.toThrow(/Refusing to stub/);
  });
});
