import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { assertRekeyTarget, rekeyDatabaseCredentials, rekeyScript } from "./rekey.js";
import { journeysRun } from "./profile.js";

interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}
interface ProtectedRoots {
  repoRoot?: string;
  home?: string;
}
type Rekey = (
  cloneDir: string,
  safeStorage: SafeStorageLike,
  now?: Date,
  roots?: ProtectedRoots
) => { rekeyed: boolean; message: string };
const script = createRequire(import.meta.url)(rekeyScript) as {
  rekeyDatabaseDirectory: Rekey;
  assertNotProtectedFolder: (cloneDir: string, repoRoot?: string, home?: string) => void;
  mainCheckoutOf: (repoRoot: string) => string;
};
// The tests never look at the real home: a temporary folder stands in for it (set in beforeAll).
let fakeHome: string;
const rekeyDatabaseDirectory = (cloneDir: string, storage: SafeStorageLike, now?: Date) =>
  script.rekeyDatabaseDirectory(cloneDir, storage, now, { repoRoot: repo, home: fakeHome });

// A made-up password: no real credential is in this file.
const fakePassword = "made-up-password-0123456789abcdef";
const fakeStorage = (overrides: Partial<SafeStorageLike> = {}): SafeStorageLike => ({
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(`enc:${plain.split("").reverse().join("")}`),
  decryptString: (encrypted) => encrypted.toString().slice(4).split("").reverse().join(""),
  ...overrides
});

let repo: string;
const runId = "20261116T120000Z";
let run: ReturnType<typeof journeysRun>;

beforeAll(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), "journeys-rekey-")));
  run = journeysRun({ MEMORA_JOURNEYS_RUN: runId }, repo);
  await mkdir(run.profilesDir, { recursive: true });
  await mkdir(join(repo, ".cache", "profiles", "env-c", "database"), { recursive: true });
  fakeHome = join(repo, "home");
  await mkdir(join(fakeHome, "Library", "Application Support"), { recursive: true });
});

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

async function makeClone(name: string, withDescriptor = true): Promise<string> {
  const clone = join(run.profilesDir, name);
  await mkdir(join(clone, "database"), { recursive: true });
  if (withDescriptor)
    await writeFile(
      join(clone, "database", "dev-connection.json"),
      JSON.stringify({
        version: 1,
        developmentOnly: true,
        host: "127.0.0.1",
        port: 54321,
        database: "memora_app",
        user: "memora_app",
        password: fakePassword
      })
    );
  return clone;
}

describe("rekeyDatabaseDirectory (what the one-shot Electron file does)", () => {
  it("writes the product's credentials.json: version 1, database, user, base64 password, createdAt, mode 0600", async () => {
    const clone = await makeClone("shape");
    await writeFile(join(clone, "database", "credentials.json"), "old, unreadable bytes");
    const now = new Date("2026-11-16T12:00:00.000Z");
    const result = rekeyDatabaseDirectory(clone, fakeStorage(), now);
    expect(result.rekeyed).toBe(true);
    const path = join(clone, "database", "credentials.json");
    const text = await readFile(path, "utf8");
    expect(text.endsWith("}\n")).toBe(true);
    const stored = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(stored)).toEqual([
      "version",
      "database",
      "user",
      "encryptedPassword",
      "createdAt"
    ]);
    expect(stored).toMatchObject({
      version: 1,
      database: "memora_app",
      user: "memora_app",
      createdAt: "2026-11-16T12:00:00.000Z"
    });
    const encrypted = Buffer.from(String(stored.encryptedPassword), "base64");
    expect(fakeStorage().decryptString(encrypted)).toBe(fakePassword);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it("is read back by the product's own parser (shape check against database-service)", async () => {
    const clone = await makeClone("parser");
    rekeyDatabaseDirectory(clone, fakeStorage());
    const stored = JSON.parse(
      await readFile(join(clone, "database", "credentials.json"), "utf8")
    ) as Record<string, unknown>;
    // The product's `parseStoredCredentials` accepts exactly these fields and types.
    expect(stored.version).toBe(1);
    for (const key of ["database", "user", "encryptedPassword", "createdAt"])
      expect(typeof stored[key]).toBe("string");
  });

  it("never puts the password in its message or in the file in clear", async () => {
    const clone = await makeClone("secret");
    const result = rekeyDatabaseDirectory(clone, fakeStorage());
    expect(result.message).not.toContain(fakePassword);
    expect(await readFile(join(clone, "database", "credentials.json"), "utf8")).not.toContain(
      fakePassword
    );
  });

  it("does nothing, and says so, when there is no dev-connection.json", async () => {
    const clone = await makeClone("absent", false);
    const result = rekeyDatabaseDirectory(clone, fakeStorage());
    expect(result.rekeyed).toBe(false);
    expect(result.message).toContain("dev-connection.json");
    expect(existsSync(join(clone, "database", "credentials.json"))).toBe(false);
  });

  it("refuses without safeStorage, and when it does not give the password back, writing nothing", async () => {
    const clone = await makeClone("refused");
    expect(() =>
      rekeyDatabaseDirectory(clone, fakeStorage({ isEncryptionAvailable: () => false }))
    ).toThrow(/not available/u);
    expect(() =>
      rekeyDatabaseDirectory(clone, fakeStorage({ decryptString: () => "something else" }))
    ).toThrow(/did not give/u);
    expect(existsSync(join(clone, "database", "credentials.json"))).toBe(false);
  });

  it("reports a damaged descriptor without quoting it", async () => {
    const clone = await makeClone("damaged", false);
    await writeFile(
      join(clone, "database", "dev-connection.json"),
      `{"password": "${fakePassword}`
    );
    let message = "";
    try {
      rekeyDatabaseDirectory(clone, fakeStorage());
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/not valid JSON/u);
    expect(message).not.toContain(fakePassword);
    await writeFile(join(clone, "database", "dev-connection.json"), `{"database":"d","user":"u"}`);
    expect(() => rekeyDatabaseDirectory(clone, fakeStorage())).toThrow(/lacks/u);
  });
});

describe("the re-key refuses the protected roots (FU-25)", () => {
  const refused = /protected root/u;

  it("refuses a folder inside <repo>/.cache/profiles, and writes nothing", async () => {
    const clone = join(repo, ".cache", "profiles", "env-c");
    await writeFile(
      join(clone, "database", "dev-connection.json"),
      JSON.stringify({ database: "d", user: "u", password: fakePassword })
    );
    expect(() => rekeyDatabaseDirectory(clone, fakeStorage())).toThrow(refused);
    expect(existsSync(join(clone, "database", "credentials.json"))).toBe(false);
    expect(() =>
      script.assertNotProtectedFolder(join(clone, "not-made-yet"), repo, fakeHome)
    ).toThrow(refused);
  });

  it("refuses a folder inside ~/Library/Application Support (a temporary folder stands in for the home)", async () => {
    const owner = join(fakeHome, "Library", "Application Support", "@app", "desktop");
    await mkdir(join(owner, "database"), { recursive: true });
    await writeFile(
      join(owner, "database", "dev-connection.json"),
      JSON.stringify({ database: "d", user: "u", password: fakePassword })
    );
    expect(() => rekeyDatabaseDirectory(owner, fakeStorage())).toThrow(refused);
    expect(existsSync(join(owner, "database", "credentials.json"))).toBe(false);
    expect(() =>
      script.assertNotProtectedFolder(
        join(fakeHome, "Library", "Application Support"),
        repo,
        fakeHome
      )
    ).toThrow(refused);
  });

  it("refuses a symbolic link that leads into either root", async () => {
    const intoProfiles = join(repo, "link-to-profiles");
    const intoSupport = join(repo, "link-to-support");
    await symlink(join(repo, ".cache", "profiles", "env-c"), intoProfiles);
    await symlink(join(fakeHome, "Library", "Application Support"), intoSupport);
    expect(() => script.assertNotProtectedFolder(intoProfiles, repo, fakeHome)).toThrow(refused);
    expect(() => script.assertNotProtectedFolder(join(intoSupport, "x"), repo, fakeHome)).toThrow(
      refused
    );
  });

  it("accepts a journeys clone and a sibling whose name only starts like a root", async () => {
    const clone = await makeClone("not-protected");
    expect(() => script.assertNotProtectedFolder(clone, repo, fakeHome)).not.toThrow();
    const sibling = join(repo, ".cache", "profiles-other", "p");
    await mkdir(sibling, { recursive: true });
    expect(() => script.assertNotProtectedFolder(sibling, repo, fakeHome)).not.toThrow();
  });
});

describe("the protected roots by case and from a linked worktree (FU-25)", () => {
  const refused = /protected root/u;

  it("refuses a differently-cased spelling of a protected root; skipped only on a case-sensitive volume", async ({
    skip
  }) => {
    const profiles = join(repo, ".cache", "profiles", "env-c");
    const shouted = join(repo, ".CACHE", "PROFILES", "env-c");
    if (!existsSync(shouted)) skip("the temporary volume is case-sensitive");
    expect(() => script.assertNotProtectedFolder(shouted, repo, fakeHome)).toThrow(refused);
    expect(() =>
      script.assertNotProtectedFolder(join(repo, ".CACHE", "PROFILES", "new", "p"), repo, fakeHome)
    ).toThrow(refused);
    expect(existsSync(profiles)).toBe(true);
    const support = join(fakeHome, "LIBRARY", "APPLICATION SUPPORT", "@app");
    expect(() => script.assertNotProtectedFolder(support, repo, fakeHome)).toThrow(refused);
  });

  async function worktreeLayout(name: string, commondir: string | null) {
    const base = join(repo, name);
    const main = join(base, "main");
    const linked = join(base, "wt");
    const adminDir = join(main, ".git", "worktrees", "wt1");
    await mkdir(adminDir, { recursive: true });
    if (commondir !== null) await writeFile(join(adminDir, "commondir"), `${commondir}\n`);
    await mkdir(join(main, ".cache", "profiles", "env-c"), { recursive: true });
    await mkdir(join(linked, ".cache", "profiles", "env-g"), { recursive: true });
    await mkdir(join(linked, ".cache", "f6", "scratch", "nightly", "r", "base"), {
      recursive: true
    });
    await writeFile(join(linked, ".git"), `gitdir: ${adminDir}\n`);
    return { main, linked };
  }

  it("also protects the main checkout's .cache/profiles when run from a linked worktree", async () => {
    const { main, linked } = await worktreeLayout("worktree-a", "../..");
    expect(script.mainCheckoutOf(linked)).toBe(main);
    expect(() =>
      script.assertNotProtectedFolder(join(main, ".cache", "profiles", "env-c"), linked, fakeHome)
    ).toThrow(refused);
    expect(() =>
      script.assertNotProtectedFolder(join(linked, ".cache", "profiles", "env-g"), linked, fakeHome)
    ).toThrow(refused);
    expect(() =>
      script.assertNotProtectedFolder(
        join(linked, ".cache", "f6", "scratch", "nightly", "r", "base"),
        linked,
        fakeHome
      )
    ).not.toThrow();
  });

  it("finds the main checkout without a commondir file, and keeps the folder itself for a plain checkout", async () => {
    const { main, linked } = await worktreeLayout("worktree-b", null);
    expect(script.mainCheckoutOf(linked)).toBe(main);
    expect(() =>
      script.assertNotProtectedFolder(join(main, ".cache", "profiles", "env-c"), linked, fakeHome)
    ).toThrow(refused);
    // A plain checkout (its .git is a folder), a folder with no .git and an unreadable pointer.
    const plain = join(repo, "plain");
    await mkdir(join(plain, ".git"), { recursive: true });
    expect(script.mainCheckoutOf(plain)).toBe(plain);
    expect(script.mainCheckoutOf(join(repo, "no-such-checkout"))).toBe(
      join(repo, "no-such-checkout")
    );
    const broken = join(repo, "broken");
    await mkdir(broken, { recursive: true });
    await writeFile(join(broken, ".git"), "not a pointer\n");
    expect(script.mainCheckoutOf(broken)).toBe(broken);
  });
});

describe("assertRekeyTarget", () => {
  it("accepts a profile folder directly inside the run's profiles folder", async () => {
    const clone = await makeClone("accepted");
    await expect(assertRekeyTarget(run, clone)).resolves.toBe(clone);
  });

  it.each([
    ["a relative path", () => "profiles/x"],
    ["the profiles folder itself", () => run.profilesDir],
    ["a folder deeper than a profile", () => join(run.profilesDir, "accepted", "database")],
    ["a measurement profile", () => join(repo, ".cache", "profiles", "env-c")],
    [
      "another run's profile",
      () => join(repo, ".cache", "f5", "scratch", "journeys", "20261115T010101Z", "profiles", "p")
    ],
    [
      "a scratch folder that is not a run",
      () => join(repo, ".cache", "f5", "scratch", "gate-m", "env-c")
    ],
    ["the owner's Application Support", () => join(tmpdir(), "Library", "Application Support", "x")]
  ])("refuses %s", async (_case, path) => {
    await expect(assertRekeyTarget(run, path())).rejects.toThrow(/Refusing/u);
  });

  it("refuses a symbolic link out of the run", async () => {
    const outside = join(repo, "outside");
    await mkdir(outside, { recursive: true });
    await symlink(outside, join(run.profilesDir, "escape"));
    await expect(assertRekeyTarget(run, join(run.profilesDir, "escape"))).rejects.toThrow(
      /Refusing/u
    );
  });
});

describe("rekeyDatabaseCredentials", () => {
  it("runs the one-shot on the real folder of a run's profile", async () => {
    const clone = await makeClone("runs");
    const seen: string[] = [];
    const result = await rekeyDatabaseCredentials(run, clone, {
      runOneShot: async (dir) => void seen.push(dir)
    });
    expect(seen).toEqual([clone]);
    expect(result.rekeyed).toBe(true);
  });

  it("is a no-op with a clear message, and never starts Electron, without a dev-connection.json", async () => {
    const clone = await makeClone("noop", false);
    let started = false;
    const result = await rekeyDatabaseCredentials(run, clone, {
      runOneShot: async () => void (started = true)
    });
    expect(started).toBe(false);
    expect(result).toEqual({
      rekeyed: false,
      message: expect.stringContaining("dev-connection.json")
    });
  });

  it("never starts the one-shot on a refused folder", async () => {
    let started = false;
    await expect(
      rekeyDatabaseCredentials(run, join(repo, ".cache", "profiles", "env-c"), {
        runOneShot: async () => void (started = true)
      })
    ).rejects.toThrow(/Refusing/u);
    expect(started).toBe(false);
  });
});
